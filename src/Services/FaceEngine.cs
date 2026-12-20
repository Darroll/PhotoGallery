using Microsoft.Extensions.Configuration;
using Microsoft.ML.OnnxRuntime;
using Microsoft.ML.OnnxRuntime.Tensors;
using NetVips;

namespace PhotoGallery;

/// <summary>
/// One face found in a photo: its box and five landmarks (eyes, nose tip, mouth corners) in pixels of the analysed image,
/// how sure the detector was (0-1), and its face print, a unit-length vector of 128 numbers. Two prints of the same person
/// point the same way (cosine near 1); different people score low.
/// </summary>
public record FoundFace(float X, float Y, float W, float H, float Score, float[] Landmarks, float[] Print);

/// <summary>
/// Finds faces and makes face prints on this server, with two small open models run by ONNX Runtime: YuNet (MIT licence)
/// finds the faces, SFace (Apache 2.0) makes the prints. Nothing leaves the machine. The model files ship inside the
/// container image (FACE_MODELS_DIR, /app/face-models by default); without them face search is unavailable.
/// The maths mirrors OpenCV's FaceDetectorYN and FaceRecognizerSF, so prints match what those make.
/// </summary>
public sealed class FaceEngine : IDisposable
{
    public const string DetectorFile = "face_detection_yunet_2023mar_dynamic.onnx";
    public const string RecognizerFile = "face_recognition_sface_2021dec.onnx";
    public const int PrintLength = 128;

    readonly InferenceSession detector;
    readonly InferenceSession recognizer;
    readonly object gate = new();

    FaceEngine(InferenceSession d, InferenceSession r) { detector = d; recognizer = r; }

    /// <summary>The folder with the model files: FACE_MODELS_DIR, else face-models beside the app.</summary>
    public static string ModelsDir(IConfiguration? c = null) =>
        c?["FACE_MODELS_DIR"] is { Length: > 0 } d ? d : Path.Combine(AppContext.BaseDirectory, "face-models");

    public static bool ModelsPresent(string dir) => File.Exists(Path.Combine(dir, DetectorFile)) && File.Exists(Path.Combine(dir, RecognizerFile));

    /// <summary>Loads both models, or returns null with the reason when they are missing or cannot run here.</summary>
    public static FaceEngine? TryLoad(string dir, out string? error)
    {
        error = null;
        if (!ModelsPresent(dir)) { error = $"The face models are not in {dir}."; return null; }
        try
        {
            // two threads each: face search is background work and must not slow the site down
            var o = new Microsoft.ML.OnnxRuntime.SessionOptions { IntraOpNumThreads = 2, InterOpNumThreads = 1, GraphOptimizationLevel = GraphOptimizationLevel.ORT_ENABLE_ALL, LogSeverityLevel = OrtLoggingLevel.ORT_LOGGING_LEVEL_ERROR };
            var d = new InferenceSession(Path.Combine(dir, DetectorFile), o);
            var r = new InferenceSession(Path.Combine(dir, RecognizerFile), o);
            return new FaceEngine(d, r);
        }
        catch (Exception e)
        {
            error = "The face models could not be loaded: " + e.Message;
            return null;
        }
    }

    public void Dispose() { detector.Dispose(); recognizer.Dispose(); }

    /// <summary>The longest side photos are analysed at. Players far down the pitch have small faces, so this is larger than a thumbnail.</summary>
    public const int AnalyseSize = 1600;

    /// <summary>Finds faces in an image file (any format the app shows) and makes a print of each.</summary>
    public (int Width, int Height, List<FoundFace> Faces) AnalyseFile(string path, float minScore, int minFacePx)
    {
        using var thumb = Image.Thumbnail(path, AnalyseSize, height: AnalyseSize, size: Enums.Size.Down);
        using var srgb = thumb.Interpretation == Enums.Interpretation.Srgb ? thumb.Copy() : thumb.Colourspace(Enums.Interpretation.Srgb);
        using var flat = srgb.HasAlpha() ? srgb.Flatten() : srgb.Copy();
        using var rgb = flat.Bands > 3 ? flat.ExtractBand(0, 3) : flat.Bands == 1 ? flat.Bandjoin(flat, flat) : flat.Copy();
        using var u8 = rgb.Format == Enums.BandFormat.Uchar ? rgb.Copy() : rgb.Cast(Enums.BandFormat.Uchar);
        var bytes = u8.WriteToMemory<byte>();
        return (u8.Width, u8.Height, Analyse(bytes, u8.Width, u8.Height, minScore, minFacePx));
    }

    /// <summary>Finds faces in packed 8-bit RGB pixels and makes a print of each face at least <paramref name="minFacePx"/> wide.</summary>
    public List<FoundFace> Analyse(byte[] rgb, int width, int height, float minScore = 0.6f, int minFacePx = 0)
    {
        var dets = Detect(rgb, width, height, minScore);
        var result = new List<FoundFace>();
        foreach (var d in dets)
        {
            if (d.W < minFacePx) continue;
            var crop = AlignCrop(rgb, width, height, d.Landmarks);
            result.Add(d with { Print = Embed(crop) });
        }
        return result;
    }

    // ---------- detection (YuNet) ----------

    public static readonly int[] Strides = [8, 16, 32];

    List<FoundFace> Detect(byte[] rgb, int width, int height, float minScore)
    {
        // pad to a multiple of 32 like OpenCV; the padding is black
        int pw = (width + 31) / 32 * 32, ph = (height + 31) / 32 * 32;
        var input = new DenseTensor<float>(new[] { 1, 3, ph, pw });
        var buf = input.Buffer.Span;
        int plane = ph * pw;
        for (int y = 0; y < height; y++)
        for (int x = 0; x < width; x++)
        {
            int s = (y * width + x) * 3, o = y * pw + x;
            buf[o] = rgb[s + 2];               // the model was trained on BGR
            buf[plane + o] = rgb[s + 1];
            buf[2 * plane + o] = rgb[s];
        }
        var outputs = new Dictionary<string, float[]>();
        lock (gate)
        {
            using var res = detector.Run(new[] { NamedOnnxValue.CreateFromTensor("input", input) });
            foreach (var r in res) outputs[r.Name] = r.AsTensor<float>().ToArray();
        }
        var all = Decode(outputs, pw, ph, minScore);
        return Nms(all, 0.3f, 5000)
            .Select(f => Clip(f, width, height))
            .Where(f => f.W > 1 && f.H > 1).ToList();
    }

    static FoundFace Clip(FoundFace f, int w, int h)
    {
        float x1 = Math.Clamp(f.X, 0, w), y1 = Math.Clamp(f.Y, 0, h), x2 = Math.Clamp(f.X + f.W, 0, w), y2 = Math.Clamp(f.Y + f.H, 0, h);
        return f with { X = x1, Y = y1, W = x2 - x1, H = y2 - y1 };
    }

    /// <summary>Turns YuNet's raw outputs (cls/obj/bbox/kps for strides 8, 16 and 32) into faces, as OpenCV does.</summary>
    public static List<FoundFace> Decode(IReadOnlyDictionary<string, float[]> o, int padW, int padH, float minScore)
    {
        var list = new List<FoundFace>();
        foreach (var stride in Strides)
        {
            int cols = padW / stride, rows = padH / stride;
            var cls = o[$"cls_{stride}"]; var obj = o[$"obj_{stride}"]; var bbox = o[$"bbox_{stride}"]; var kps = o[$"kps_{stride}"];
            for (int r = 0; r < rows; r++)
            for (int c = 0; c < cols; c++)
            {
                int i = r * cols + c;
                if (i >= cls.Length) break;
                float score = MathF.Sqrt(Math.Clamp(cls[i], 0f, 1f) * Math.Clamp(obj[i], 0f, 1f));
                if (score < minScore) continue;
                float cx = (c + bbox[i * 4]) * stride, cy = (r + bbox[i * 4 + 1]) * stride;
                float w = MathF.Exp(bbox[i * 4 + 2]) * stride, h = MathF.Exp(bbox[i * 4 + 3]) * stride;
                var lm = new float[10];
                for (int n = 0; n < 5; n++)
                {
                    lm[2 * n] = (kps[i * 10 + 2 * n] + c) * stride;
                    lm[2 * n + 1] = (kps[i * 10 + 2 * n + 1] + r) * stride;
                }
                list.Add(new FoundFace(cx - w / 2, cy - h / 2, w, h, score, lm, Array.Empty<float>()));
            }
        }
        return list;
    }

    /// <summary>Keeps the best of overlapping boxes (intersection over union above <paramref name="iou"/>).</summary>
    public static List<FoundFace> Nms(List<FoundFace> faces, float iou, int topK)
    {
        var sorted = faces.OrderByDescending(f => f.Score).ToList();
        var keep = new List<FoundFace>();
        foreach (var f in sorted)
        {
            if (keep.Count >= topK) break;
            if (keep.All(k => Iou(k, f) <= iou)) keep.Add(f);
        }
        return keep;
    }

    public static float Iou(FoundFace a, FoundFace b)
    {
        float x1 = Math.Max(a.X, b.X), y1 = Math.Max(a.Y, b.Y);
        float x2 = Math.Min(a.X + a.W, b.X + b.W), y2 = Math.Min(a.Y + a.H, b.Y + b.H);
        float inter = Math.Max(0, x2 - x1) * Math.Max(0, y2 - y1);
        float union = a.W * a.H + b.W * b.H - inter;
        return union <= 0 ? 0 : inter / union;
    }

    // ---------- alignment and prints (SFace) ----------

    /// <summary>Where the five landmarks sit in the 112 x 112 face SFace expects (OpenCV's template).</summary>
    public static readonly float[] Template = [38.2946f, 51.6963f, 73.5318f, 51.5014f, 56.0252f, 71.7366f, 41.5493f, 92.3655f, 70.7299f, 92.2041f];

    /// <summary>
    /// The rotation, scale and shift (no mirroring) that best moves <paramref name="src"/> landmarks onto <paramref name="dst"/>,
    /// least squares: x' = a x - b y + tx, y' = b x + a y + ty. Returns (a, b, tx, ty).
    /// </summary>
    public static (double A, double B, double Tx, double Ty) SimilarityTransform(float[] src, float[] dst)
    {
        int n = src.Length / 2;
        double sx = 0, sy = 0, dx = 0, dy = 0;
        for (int i = 0; i < n; i++) { sx += src[2 * i]; sy += src[2 * i + 1]; dx += dst[2 * i]; dy += dst[2 * i + 1]; }
        sx /= n; sy /= n; dx /= n; dy /= n;
        double num1 = 0, num2 = 0, den = 0;
        for (int i = 0; i < n; i++)
        {
            double x = src[2 * i] - sx, y = src[2 * i + 1] - sy, u = dst[2 * i] - dx, v = dst[2 * i + 1] - dy;
            num1 += x * u + y * v;
            num2 += x * v - y * u;
            den += x * x + y * y;
        }
        if (den < 1e-9) return (1, 0, dx - sx, dy - sy);
        double a = num1 / den, b = num2 / den;
        return (a, b, dx - (a * sx - b * sy), dy - (b * sx + a * sy));
    }

    /// <summary>Cuts out the face, turned upright and scaled to 112 x 112 RGB, bilinear, black outside the photo.</summary>
    public static byte[] AlignCrop(byte[] rgb, int width, int height, float[] landmarks)
    {
        var (a, b, tx, ty) = SimilarityTransform(landmarks, Template);
        // inverse of [a -b; b a] is [a b; -b a] / (a^2 + b^2)
        double det = a * a + b * b;
        double ia = a / det, ib = b / det;
        var dst = new byte[112 * 112 * 3];
        for (int v = 0; v < 112; v++)
        for (int u = 0; u < 112; u++)
        {
            double px = u - tx, py = v - ty;
            double x = ia * px + ib * py, y = -ib * px + ia * py;
            int x0 = (int)Math.Floor(x), y0 = (int)Math.Floor(y);
            double fx = x - x0, fy = y - y0;
            for (int ch = 0; ch < 3; ch++)
            {
                double P(int xx, int yy) => xx < 0 || yy < 0 || xx >= width || yy >= height ? 0 : rgb[(yy * width + xx) * 3 + ch];
                double val = P(x0, y0) * (1 - fx) * (1 - fy) + P(x0 + 1, y0) * fx * (1 - fy) + P(x0, y0 + 1) * (1 - fx) * fy + P(x0 + 1, y0 + 1) * fx * fy;
                dst[(v * 112 + u) * 3 + ch] = (byte)Math.Clamp((int)Math.Round(val), 0, 255);
            }
        }
        return dst;
    }

    float[] Embed(byte[] crop)
    {
        var input = new DenseTensor<float>(new[] { 1, 3, 112, 112 });
        var buf = input.Buffer.Span;
        const int plane = 112 * 112;
        for (int i = 0; i < plane; i++)
        {
            buf[i] = crop[i * 3];          // RGB, 0-255, as OpenCV feeds it
            buf[plane + i] = crop[i * 3 + 1];
            buf[2 * plane + i] = crop[i * 3 + 2];
        }
        float[] v;
        lock (gate)
        {
            using var res = recognizer.Run(new[] { NamedOnnxValue.CreateFromTensor("data", input) });
            v = res.First().AsTensor<float>().ToArray();
        }
        return Normalize(v);
    }

    public static float[] Normalize(float[] v)
    {
        double n = 0;
        foreach (var x in v) n += x * x;
        n = Math.Sqrt(n);
        if (n < 1e-12) return v;
        return v.Select(x => (float)(x / n)).ToArray();
    }

    /// <summary>Cosine similarity of two unit-length prints: 1 is the same face, around 0 is unrelated.</summary>
    public static float Similarity(ReadOnlySpan<float> a, ReadOnlySpan<float> b)
    {
        float s = 0;
        for (int i = 0; i < a.Length && i < b.Length; i++) s += a[i] * b[i];
        return s;
    }

    public static byte[] ToBytes(float[] v)
    {
        var b = new byte[v.Length * 4];
        Buffer.BlockCopy(v, 0, b, 0, b.Length);
        return b;
    }

    public static float[] FromBytes(byte[] b)
    {
        var v = new float[b.Length / 4];
        Buffer.BlockCopy(b, 0, v, 0, v.Length * 4);
        return v;
    }
}
