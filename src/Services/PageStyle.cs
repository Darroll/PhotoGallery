using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;

namespace PhotoGallery;

public record FontInfo(string Id, string Label, string Stack);

/// <summary>
/// A page look that layers on top of the theme: the site has one, each team has one (shared by all its seasons, like its
/// logo), and each gallery can have one for a special event. They stack site, then team, then gallery: a value left empty
/// keeps the one from the layer under it. Most of it is plain choices (colours, a picture, fonts, corners, spacing); the
/// Custom CSS box is for anything else. Each layer is served as its own stylesheet from this site, so the page's
/// Content-Security-Policy (styles and pictures from this site only, no inline code) still holds.
/// </summary>
public partial class PageStyle
{
    public const int MaxCss = 50_000;
    public const int MaxRadius = 30, MaxSpacing = 30, MaxFade = 95;

    /// <summary>Font choices that need nothing downloaded: each is a list of fonts most phones and computers already have.</summary>
    public static readonly FontInfo[] Fonts =
    [
        new("system", "System (phone default)", "system-ui, -apple-system, \"Segoe UI\", Roboto, sans-serif"),
        new("clean", "Clean (Helvetica, Arial)", "\"Helvetica Neue\", Helvetica, Arial, sans-serif"),
        new("rounded", "Rounded", "ui-rounded, \"SF Pro Rounded\", \"Arial Rounded MT Bold\", Nunito, \"Varela Round\", system-ui, sans-serif"),
        new("bold", "Sporty bold", "\"Arial Black\", \"Helvetica Neue\", Arial, sans-serif"),
        new("scoreboard", "Scoreboard (Impact)", "Impact, Haettenschweiler, \"Arial Narrow Bold\", \"Franklin Gothic Bold\", sans-serif"),
        new("condensed", "Condensed", "\"Arial Narrow\", \"Roboto Condensed\", \"Helvetica Neue Condensed\", \"Sans Serif Condensed\", sans-serif"),
        new("serif", "Book serif (Charter, Georgia)", "Charter, \"Iowan Old Style\", Georgia, serif"),
        new("classic", "Classic serif (Times)", "Georgia, \"Times New Roman\", Times, serif"),
        new("hand", "Handwritten", "\"Segoe Print\", \"Bradley Hand\", \"Marker Felt\", \"Comic Sans MS\", cursive"),
        new("mono", "Typewriter (monospace)", "ui-monospace, \"SF Mono\", Menlo, Consolas, monospace"),
    ];

    /// <summary>Page background colour (#rrggbb). Text, cards and lines are worked out from it so everything stays readable.</summary>
    public string Background { get; set; } = "";
    /// <summary>Header bar colour (#rrggbb); its text turns black or white to suit.</summary>
    public string Header { get; set; } = "";
    /// <summary>Buttons, links and highlights (#rrggbb). Not used on a team's own look: a team has its main colour for that.</summary>
    public string Accent { get; set; } = "";
    /// <summary>A <see cref="Fonts"/> id, or empty.</summary>
    public string Font { get; set; } = "";
    public string HeadingFont { get; set; } = "";
    /// <summary>Corner rounding of cards, buttons and photos, in pixels. Null keeps the layer under it.</summary>
    public int? Corners { get; set; }
    /// <summary>Space between photos in the grid, in pixels.</summary>
    public int? Spacing { get; set; }
    /// <summary>A picture behind the page (a file in DATA_DIR/style-images), for example a trophy or confetti for a tournament win.</summary>
    public string Image { get; set; } = "";
    /// <summary>How much the page colour covers the picture, 0 (the picture as it is) to 95 percent, so text stays readable.</summary>
    public int? ImageFade { get; set; }
    /// <summary>Anything else, as CSS. Loaded after the built-in styles and after the layers under this one.</summary>
    public string Css { get; set; } = "";

    [GeneratedRegex("^[0-9a-f]{32}\\.jpg$")]
    private static partial Regex ImageRx();

    public static bool IsImageFile(string? s) => s != null && ImageRx().IsMatch(s);
    public static string ImageDir(AppConfig cfg) => Path.Combine(cfg.DataDir, "style-images");
    public const int ImageMaxBytes = 20_000_000, ImageSize = 2560;

    public bool IsEmpty => Background == "" && Header == "" && Accent == "" && Font == "" && HeadingFont == "" && Corners == null && Spacing == null && Image == "" && Css.Trim() == "";

    public PageStyle Sanitized(bool allowAccent = true) => new()
    {
        Background = TeamLook.CleanColor(Background),
        Header = TeamLook.CleanColor(Header),
        Accent = allowAccent ? TeamLook.CleanColor(Accent) : "",
        Font = Fonts.Any(f => f.Id == Font) ? Font : "",
        HeadingFont = Fonts.Any(f => f.Id == HeadingFont) ? HeadingFont : "",
        Corners = Corners is { } c ? Math.Clamp(c, 0, MaxRadius) : null,
        Spacing = Spacing is { } s ? Math.Clamp(s, 0, MaxSpacing) : null,
        Image = IsImageFile(Image) ? Image : "",
        ImageFade = IsImageFile(Image) && ImageFade is { } f ? Math.Clamp(f, 0, MaxFade) : null,
        Css = CleanCss(Css),
    };

    /// <summary>
    /// Custom CSS is kept as written, apart from what could never belong in a stylesheet: a length cap, NUL characters, and
    /// a closing style tag. It is served as text/css from this site, and the page's CSP allows no script, no outside
    /// stylesheets and no outside pictures, so it can change how the page looks but cannot run code or load anything else.
    /// </summary>
    public static string CleanCss(string? css)
    {
        css = (css ?? "").Replace("\0", "").Replace("\r\n", "\n");
        if (css.Length > MaxCss) css = css[..MaxCss];
        return Regex.Replace(css, "</\\s*style", "", RegexOptions.IgnoreCase);
    }

    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public static PageStyle Parse(string? json, bool allowAccent = true)
    {
        if (string.IsNullOrWhiteSpace(json)) return new();
        try { return (JsonSerializer.Deserialize<PageStyle>(json, Json) ?? new()).Sanitized(allowAccent); }
        catch (JsonException) { return new(); }
    }

    public string ToJson() => IsEmpty ? "" : JsonSerializer.Serialize(this, Json);

    public PageStyle Clone() => Parse(JsonSerializer.Serialize(this, Json));

    /// <summary>Changes whenever anything in the look changes: it goes on the stylesheet's address so browsers never keep an old one.</summary>
    public string Version()
    {
        var bytes = System.Security.Cryptography.SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(this, Json)));
        return Convert.ToHexString(bytes)[..10].ToLowerInvariant();
    }

    /// <summary>What a visitor's page needs to load this layer: its version, and the accent (the page works the readable shade out itself). Null when empty.</summary>
    public object? Ref(object? id = null) => IsEmpty ? null : new { id, v = Version(), accent = Accent.Length > 0 ? Accent : null };

    /// <summary>The layer as CSS. The plain choices set the theme's own variables, so every part of the page follows them.</summary>
    public string ToCss(string label)
    {
        var sb = new StringBuilder();
        sb.Append("/* ").Append(label.Replace("*/", "")).Append(" look, set in the admin pages */\n");
        var vars = new List<string>();
        if (HexRgb(Background) is { } bg)
        {
            var dark = Luminance(bg) < 0.4;
            var fg = dark ? (236, 236, 234) : (27, 27, 26);
            vars.Add($"--bg: {Background}");
            vars.Add($"--fg: {Hex(fg)}");
            vars.Add($"--muted: {Hex(Mix(fg, bg, 0.42))}");
            vars.Add($"--card: {Hex(dark ? Mix(bg, (255, 255, 255), 0.07) : Mix(bg, (255, 255, 255), 0.65))}");
            vars.Add($"--line: {Hex(dark ? Mix(bg, (255, 255, 255), 0.16) : Mix(bg, (0, 0, 0), 0.12))}");
            vars.Add($"color-scheme: {(dark ? "dark" : "light")}");
        }
        if (HexRgb(Accent) is { } ac)
        {
            vars.Add($"--accent: {Accent}");
            vars.Add($"--accent-fg: {(Contrast(ac, (255, 255, 255)) >= Contrast(ac, (0, 0, 0)) ? "#ffffff" : "#000000")}");
        }
        if (Fonts.FirstOrDefault(f => f.Id == Font) is { } font) { vars.Add($"--font: {font.Stack}"); if (HeadingFont == "") vars.Add("--font-heading: var(--font)"); }
        if (Fonts.FirstOrDefault(f => f.Id == HeadingFont) is { } hf) vars.Add($"--font-heading: {hf.Stack}");
        if (Corners is { } r) { vars.Add($"--radius: {r}px"); vars.Add($"--radius-sm: {Math.Max(0, (int)Math.Round(r * 0.8))}px"); vars.Add($"--radius-photo: {Math.Min(r, 12)}px"); }
        if (Spacing is { } s) vars.Add($"--grid-gap: {s}px");
        // the High contrast theme is for people who need it to see: a look never changes it (Custom CSS is up to the admin)
        const string root = "html:root:not([data-theme=\"contrast\"])";
        if (vars.Count > 0) sb.Append(root).Append(" {\n  ").Append(string.Join(";\n  ", vars)).Append(";\n}\n");
        if (HexRgb(Header) is { } hd)
        {
            var text = Contrast(hd, (255, 255, 255)) >= Contrast(hd, (0, 0, 0)) ? "#ffffff" : "#111111";
            sb.Append(root).Append(" header#top { background: ").Append(Header).Append("; --hdr-fg: ").Append(text).Append("; }\n");
            sb.Append(root).Append(" header#top a.brand, ").Append(root).Append(" header#top nav a, ").Append(root).Append(" header#top button, ").Append(root).Append(" header#top select { color: var(--hdr-fg); }\n");
        }
        if (IsImageFile(Image))
        {
            var fade = (ImageFade ?? 55).ToString(CultureInfo.InvariantCulture);
            sb.Append(root).Append(" body { background: transparent; }\n");
            sb.Append(root).Append(" body::before { content: \"\"; position: fixed; inset: 0; z-index: -1; pointer-events: none; background: ")
              .Append($"linear-gradient(color-mix(in srgb, var(--bg) {fade}%, transparent), color-mix(in srgb, var(--bg) {fade}%, transparent)), ")
              .Append("url(\"/style-image/").Append(Image).Append("\") center / cover no-repeat; }\n");
        }
        if (Css.Trim().Length > 0) sb.Append("\n/* Custom CSS */\n").Append(Css).Append('\n');
        return sb.ToString();
    }

    static (int, int, int)? HexRgb(string s) => s.Length == 7 && s[0] == '#'
        ? (Convert.ToInt32(s[1..3], 16), Convert.ToInt32(s[3..5], 16), Convert.ToInt32(s[5..7], 16)) : null;
    static string Hex((int r, int g, int b) c) => $"#{c.r:x2}{c.g:x2}{c.b:x2}";
    static (int, int, int) Mix((int r, int g, int b) a, (int r, int g, int b) b, double t) =>
        ((int)Math.Round(a.r + (b.r - a.r) * t), (int)Math.Round(a.g + (b.g - a.g) * t), (int)Math.Round(a.b + (b.b - a.b) * t));
    static double Luminance((int r, int g, int b) c)
    {
        static double L(int v) { var x = v / 255.0; return x <= 0.03928 ? x / 12.92 : Math.Pow((x + 0.055) / 1.055, 2.4); }
        return 0.2126 * L(c.r) + 0.7152 * L(c.g) + 0.0722 * L(c.b);
    }
    static double Contrast((int, int, int) a, (int, int, int) b)
    {
        double x = Luminance(a), y = Luminance(b);
        return (Math.Max(x, y) + 0.05) / (Math.Min(x, y) + 0.05);
    }

    /// <summary>Reads an uploaded picture, shrinks it to <see cref="ImageSize"/> on the long side and saves it as a fresh JPEG (no metadata, no GPS). Returns the file name.</summary>
    public static string SaveImage(AppConfig cfg, byte[] bytes)
    {
        using var img = NetVips.Image.ThumbnailBuffer(bytes, ImageSize, height: ImageSize, size: NetVips.Enums.Size.Down);
        using var srgb = img.Interpretation == NetVips.Enums.Interpretation.Srgb ? img.Copy() : img.Colourspace(NetVips.Enums.Interpretation.Srgb);
        using var flat = srgb.HasAlpha() ? srgb.Flatten(background: [255, 255, 255]) : srgb.Copy();
        var jpg = flat.JpegsaveBuffer(q: 85, keep: NetVips.Enums.ForeignKeep.None, interlace: true);
        Directory.CreateDirectory(ImageDir(cfg));
        var name = Guid.NewGuid().ToString("N") + ".jpg";
        File.WriteAllBytes(Path.Combine(ImageDir(cfg), name), jpg);
        return name;
    }

    /// <summary>Deletes background pictures no look uses any more. A picture uploaded in the last day is kept: it may be in a look still being edited.</summary>
    public static async Task CleanUpImagesAsync(AppDb db, AppConfig cfg, SettingsService settings)
    {
        var dir = ImageDir(cfg);
        if (!Directory.Exists(dir)) return;
        var used = new HashSet<string> { settings.Style.Image };
        foreach (var s in await db.Teams.Where(t => t.Style != "").Select(t => t.Style).ToListAsync()) used.Add(Parse(s).Image);
        foreach (var s in await db.Galleries.Where(g => g.Style != "").Select(g => g.Style).ToListAsync()) used.Add(Parse(s).Image);
        foreach (var f in Directory.GetFiles(dir, "*.jpg"))
            if (!used.Contains(Path.GetFileName(f)) && File.GetLastWriteTimeUtc(f) < DateTime.UtcNow.AddDays(-1)) try { File.Delete(f); } catch { }
    }
}
