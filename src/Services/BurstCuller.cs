using System.Numerics;
using Microsoft.EntityFrameworkCore;
using NetVips;

namespace PhotoGallery;

/// <summary>
/// How the burst culler finds and thins out bursts: shots taken within <see cref="GapSeconds"/> of each other that look
/// nearly the same. Site-wide; set in Admin, Settings, Bursts.
/// </summary>
public class BurstSettings
{
    /// <summary>Shows the Bursts section on each gallery's settings page. Off hides it and stops automatic culling; photos already set aside stay set aside until brought back.</summary>
    public bool Enabled { get; set; } = true;
    /// <summary>The longest pause between two shots of the same burst, in seconds.</summary>
    public double GapSeconds { get; set; } = 2;
    /// <summary>How alike two shots must look: "strict", "normal" or "loose".</summary>
    public string Similarity { get; set; } = "normal";
    /// <summary>Which shot of a burst is suggested as the keeper: "sharpest", "first" or "middle".</summary>
    public string Pick { get; set; } = "sharpest";
    /// <summary>How many shots of each burst are kept.</summary>
    public int Keep { get; set; } = 1;
    /// <summary>After a scan adds photos, set aside the extra shots of each burst straight away instead of waiting for your review.</summary>
    public bool AutoSetAside { get; set; }
    /// <summary>Never set aside a photo that has hearts or comments (parents already found it).</summary>
    public bool ProtectLiked { get; set; } = true;

    public static readonly string[] Similarities = ["strict", "normal", "loose"];
    public static readonly string[] Picks = ["sharpest", "first", "middle"];

    /// <summary>The most bits two difference hashes may differ in and still count as the same picture.</summary>
    public int MaxDistance => Similarity switch { "strict" => 6, "loose" => 18, _ => 12 };

    public BurstSettings Sanitized() => new()
    {
        Enabled = Enabled,
        GapSeconds = double.IsFinite(GapSeconds) ? Math.Round(Math.Clamp(GapSeconds, 0.2, 30), 1) : 2,
        Similarity = Similarities.Contains(Similarity) ? Similarity : "normal",
        Pick = Picks.Contains(Pick) ? Pick : "sharpest",
        Keep = Math.Clamp(Keep, 1, 5),
        AutoSetAside = AutoSetAside,
        ProtectLiked = ProtectLiked
    };
}

/// <summary>
/// Finds bursts (near-identical shots taken a moment apart) in a gallery and sets aside all but the best of each, so
/// parents see one good frame instead of eight. A set-aside photo is hidden from visitors like an unapproved upload
/// (<see cref="Photo.Approved"/> false, <see cref="Photo.Culled"/> true); the file is never touched, and Bring back
/// shows it again. Nothing about a burst is stored: groups are worked out each time from the shooting time and a
/// small picture fingerprint, so changing the settings simply regroups.
/// </summary>
public static class BurstCuller
{
    public record Burst(string Section, List<Photo> Photos, HashSet<int> Keepers);

    static readonly SemaphoreSlim MeasureGate = new(2, 2);

    /// <summary>Photos the culler deals with: visible ones and ones it set aside. Pending guest uploads stay out.</summary>
    public static IQueryable<Photo> Candidates(AppDb db, Gallery g) =>
        db.Photos.Where(p => p.GalleryId == g.Id && (p.Approved || p.Culled));

    /// <summary>Works out the fingerprint and sharpness of every photo that does not have them yet (or whose file changed). Returns how many were measured.</summary>
    public static async Task<int> MeasureAsync(AppDb db, ImageService images, List<Photo> photos, CancellationToken ct = default)
    {
        var todo = new List<(Photo p, string src, long stamp)>();
        foreach (var p in photos)
        {
            var src = images.PeekSource(p);
            if (src == null || !File.Exists(src)) src = await images.GetSourceAsync(p);
            if (src == null || !File.Exists(src)) continue;
            var stamp = File.GetLastWriteTimeUtc(src).Ticks;
            if (p.BurstHash != null && p.Sharpness != null && p.BurstStamp == stamp) continue;
            todo.Add((p, src, stamp));
        }
        if (todo.Count == 0) return 0;
        await MeasureGate.WaitAsync(ct);
        try
        {
            var results = new (long hash, double sharp)?[todo.Count];
            await Parallel.ForAsync(0, todo.Count, new ParallelOptions { MaxDegreeOfParallelism = Math.Clamp(Environment.ProcessorCount / 2, 1, 4), CancellationToken = ct }, (i, _) =>
            {
                try { results[i] = Measure(todo[i].src); } catch { results[i] = null; }
                return ValueTask.CompletedTask;
            });
            var n = 0;
            for (int i = 0; i < todo.Count; i++)
            {
                if (results[i] is not { } r) continue;
                todo[i].p.BurstHash = r.hash;
                todo[i].p.Sharpness = r.sharp;
                todo[i].p.BurstStamp = todo[i].stamp;
                n++;
            }
            await db.SaveChangesAsync(ct);
            return n;
        }
        finally { MeasureGate.Release(); }
    }

    /// <summary>A 64-bit difference hash (9 x 8 grey picture, each bit says whether a pixel is brighter than the one to its right) and the variance of the Laplacian on a 512 px copy, a common measure of focus and motion blur.</summary>
    public static (long hash, double sharpness) Measure(string path)
    {
        using var small = Image.Thumbnail(path, 512, height: 512, size: Enums.Size.Down);
        using var grey = ToGrey(small).CopyMemory();   // read once: it is used twice below, and the file can only be read front to back
        using var mask = Image.NewFromArray(new[,] { { 0, 1, 0 }, { 1, -4, 1 }, { 0, 1, 0 } });
        using var edges = grey.Conv(mask, precision: Enums.Precision.Float);
        var sd = edges.Deviate();
        using var tiny = grey.ThumbnailImage(9, height: 8, size: Enums.Size.Force);
        var px = tiny.Cast(Enums.BandFormat.Uchar).WriteToMemory();
        long hash = 0;
        int bit = 0;
        for (int y = 0; y < 8; y++)
            for (int x = 0; x < 8; x++, bit++)
                if (px[y * 9 + x] > px[y * 9 + x + 1]) hash |= 1L << bit;
        return (hash, Math.Round(sd * sd, 2));
    }

    static Image ToGrey(Image img)
    {
        var flat = img.HasAlpha() ? img.Flatten() : img;
        var bw = flat.Colourspace(Enums.Interpretation.Bw);
        var one = bw.Bands > 1 ? bw.ExtractBand(0) : bw;
        return one.Cast(Enums.BandFormat.Uchar);
    }

    public static int Distance(long a, long b) => BitOperations.PopCount((ulong)(a ^ b));

    /// <summary>Groups the photos into bursts and picks the keepers of each. <paramref name="protectedIds"/> are always kept (hearted or commented photos, when that setting is on).</summary>
    public static List<Burst> Find(Gallery g, IEnumerable<Photo> photos, BurstSettings s, IReadOnlySet<int> protectedIds)
    {
        var bursts = new List<Burst>();
        var gap = TimeSpan.FromSeconds(s.GapSeconds);
        var max = s.MaxDistance;
        // the cover is always kept; a cover shown only as the cover (not among the photos) is left out altogether
        var hidden = GalleryRules.HiddenCoverId(g);
        var keepAlways = g.CoverPhotoId is { } cover ? new HashSet<int>(protectedIds) { cover } : protectedIds;
        foreach (var sec in photos.Where(p => p.BurstHash != null && p.Id != hidden)
                     .GroupBy(p => GalleryRules.SectionOf(g, p.RelPath), StringComparer.OrdinalIgnoreCase))
        {
            var run = new List<Photo>();
            void Close()
            {
                if (run.Count >= 2) bursts.Add(new Burst(sec.Key, run, PickKeepers(run, s, keepAlways)));
                run = new List<Photo>();
            }
            foreach (var p in sec.OrderBy(p => p.TakenAt).ThenBy(p => p.Name, StringComparer.OrdinalIgnoreCase))
            {
                if (run.Count > 0)
                {
                    var prev = run[^1];
                    if (p.TakenAt - prev.TakenAt > gap || Distance(p.BurstHash!.Value, prev.BurstHash!.Value) > max) Close();
                }
                run.Add(p);
            }
            Close();
        }
        return bursts;
    }

    /// <summary>
    /// The shots to keep: the ones you kept on purpose first, then edited photos over unedited RAW frames, then the
    /// chosen rule (sharpest, first or middle), up to <see cref="BurstSettings.Keep"/>. Protected photos (hearted, commented, the cover) are kept on top of those.
    /// </summary>
    public static HashSet<int> PickKeepers(List<Photo> run, BurstSettings s, IReadOnlySet<int> protectedIds)
    {
        var mid = (run.Count - 1) / 2.0;
        var index = run.Select((p, i) => (p, i)).ToDictionary(x => x.p.Id, x => x.i);
        var ranked = run.OrderByDescending(p => p.BurstKept)
            .ThenBy(p => p.RawOnly);
        ranked = s.Pick switch
        {
            "first" => ranked.ThenBy(p => index[p.Id]),
            "middle" => ranked.ThenBy(p => Math.Abs(index[p.Id] - mid)).ThenBy(p => index[p.Id]),
            _ => ranked.ThenByDescending(p => p.Sharpness ?? 0).ThenBy(p => index[p.Id])
        };
        var keep = ranked.Take(s.Keep).Select(p => p.Id).ToHashSet();
        foreach (var p in run)
            if (p.BurstKept || protectedIds.Contains(p.Id)) keep.Add(p.Id);
        return keep;
    }

    /// <summary>Photos with hearts or comments, which are never set aside while <see cref="BurstSettings.ProtectLiked"/> is on.</summary>
    public static async Task<HashSet<int>> ProtectedAsync(AppDb db, Gallery g, BurstSettings s)
    {
        if (!s.ProtectLiked) return new();
        var liked = await db.Favorites.Where(f => f.GalleryId == g.Id).Select(f => f.PhotoId).Distinct().ToListAsync();
        var commented = await db.Comments.Where(c => c.GalleryId == g.Id).Select(c => c.PhotoId).Distinct().ToListAsync();
        return liked.Concat(commented).ToHashSet();
    }

    /// <summary>Sets a photo aside (hidden from visitors) or shows it again.</summary>
    public static void SetAside(Photo p, bool aside)
    {
        if (aside) { p.Culled = true; p.Approved = false; p.BurstKept = false; }
        else
        {
            if (p.Culled) p.Approved = true;
            p.Culled = false;
        }
    }

    /// <summary>Measures the gallery and sets aside every burst's extra shots, leaving alone photos you kept on purpose. Returns how many were set aside now.</summary>
    public static async Task<int> AutoAsync(AppDb db, ImageService images, Gallery g, BurstSettings s, CancellationToken ct = default)
    {
        if (!s.Enabled) return 0;
        var photos = await Candidates(db, g).ToListAsync(ct);
        await MeasureAsync(db, images, photos, ct);
        var prot = await ProtectedAsync(db, g, s);
        var n = 0;
        foreach (var b in Find(g, photos, s, prot))
            foreach (var p in b.Photos)
                if (!b.Keepers.Contains(p.Id) && !p.Culled && !p.BurstKept) { SetAside(p, true); n++; }
        if (n > 0) await db.SaveChangesAsync(ct);
        return n;
    }
}
