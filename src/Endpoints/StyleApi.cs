using System.Collections.Concurrent;
using Microsoft.EntityFrameworkCore;

namespace PhotoGallery;

/// <summary>
/// Page looks (<see cref="PageStyle"/>) for the site, each team and each gallery: the admin editor's endpoints, the
/// stylesheets visitors' pages load (site, then team, then gallery), their background pictures, and the live preview.
/// A preview is a look being edited and not saved yet: it is kept in memory for the admin, and only the admin's pages
/// opened with ?stylePreview load it.
/// </summary>
public static class StyleApi
{
    static bool Csrf(HttpContext ctx) => ctx.Request.Headers["X-Requested-With"] == "pg";

    /// <summary>Looks being edited, by "site", "team:ID" or "gallery:ID". Lost on restart, which is fine: they are only previews.</summary>
    static readonly ConcurrentDictionary<string, PageStyle> drafts = new();

    public static bool IsScope(string scope) => scope is "site" or "team" or "gallery";

    static IResult Css(HttpContext ctx, PageStyle s, string label, string? v, bool shared = true)
    {
        // the address carries the look's version, so a matching one can be kept for good; any other is checked each time
        var scope = shared ? "public" : "private";
        ctx.Response.Headers.CacheControl = v != null && v == s.Version() ? scope + ", max-age=31536000, immutable" : scope + ", no-cache";
        return Results.Text(s.ToCss(label), "text/css; charset=utf-8");
    }

    static async Task<Gallery?> AllowedGalleryAsync(HttpContext ctx, AppDb db, AccessService access, string slug)
    {
        var g = await db.Galleries.AsNoTracking().FirstOrDefaultAsync(x => x.Slug == slug);
        if (g == null) return null;
        var a = await access.CheckAsync(ctx, g);
        return a.Allowed ? g : null;
    }

    static object Out(PageStyle s) => new
    {
        background = s.Background, header = s.Header, accent = s.Accent, font = s.Font, headingFont = s.HeadingFont,
        corners = s.Corners, spacing = s.Spacing, image = s.Image, imageUrl = s.Image.Length > 0 ? "/style-image/" + s.Image : null, imageFade = s.ImageFade, css = s.Css,
    };

    static object Fonts() => PageStyle.Fonts.Select(f => new { f.Id, f.Label, f.Stack });

    public static void Map(WebApplication app)
    {
        // ---- what visitors' pages load ----
        app.MapGet("/style/site.css", (string? v, HttpContext ctx, SettingsService settings) => Css(ctx, settings.Style, "Site", v));

        // a team's look is as public as its logo and colours
        app.MapGet("/style/team/{id:int}.css", async (int id, string? v, HttpContext ctx, AppDb db) =>
        {
            var t = await db.Teams.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id);
            return t == null ? Results.NotFound() : Css(ctx, PageStyle.Parse(t.Style, allowAccent: false), "Team", v);
        });

        // a gallery's look only for those who may open the gallery: its background picture can be a photo of the team
        app.MapGet("/style/gallery/{slug}.css", async (string slug, string? v, HttpContext ctx, AppDb db, AccessService access) =>
        {
            var g = await AllowedGalleryAsync(ctx, db, access, slug);
            if (g == null) return Results.NotFound();
            return Css(ctx, PageStyle.Parse(g.Style), "Gallery", v, shared: false);
        });

        // background pictures: re-encoded on upload, named at random, never changed in place
        app.MapGet("/style-image/{file}", (string file, HttpContext ctx, AppConfig cfg) =>
        {
            if (!PageStyle.IsImageFile(file)) return Results.NotFound();
            var path = Path.Combine(PageStyle.ImageDir(cfg), file);
            if (!File.Exists(path)) return Results.NotFound();
            ctx.Response.Headers.CacheControl = "public, max-age=31536000, immutable";
            return Results.File(path, "image/jpeg");
        });

        var secured = app.MapGroup("/api/admin").RequireAuthorization("Admin");

        // the look being edited, for the preview frame in the editor
        app.MapGet("/style/preview/{scope}/{id:int}.css", async (string scope, int id, HttpContext ctx, AppDb db, SettingsService settings) =>
        {
            if (!IsScope(scope)) return Results.NotFound();
            ctx.Response.Headers.CacheControl = "no-store";
            if (drafts.TryGetValue(scope == "site" ? "site" : $"{scope}:{id}", out var d)) return Results.Text(d.ToCss("Preview"), "text/css; charset=utf-8");
            var saved = await SavedAsync(db, settings, scope, id);
            return saved == null ? Results.NotFound() : Results.Text(saved.ToCss("Preview"), "text/css; charset=utf-8");
        }).RequireAuthorization("Admin");

        secured.MapGet("/style/{scope}/{id:int}", async (string scope, int id, AppDb db, SettingsService settings) =>
        {
            if (!IsScope(scope)) return Results.NotFound();
            var s = await SavedAsync(db, settings, scope, id);
            if (s == null) return Results.NotFound();
            drafts.TryRemove(scope == "site" ? "site" : $"{scope}:{id}", out _);
            string? previewUrl = null, teamName = null;
            if (scope == "gallery")
            {
                var g = await db.Galleries.AsNoTracking().FirstAsync(x => x.Id == id);
                previewUrl = "/g/" + Uri.EscapeDataString(g.Slug);
                if (g.TeamId is { } tid) teamName = await db.Teams.AsNoTracking().Where(t => t.Id == tid).Select(t => t.Name).FirstOrDefaultAsync();
            }
            else if (scope == "team")
            {
                // a gallery of the team to try the look on: its newest one
                var t = await db.Teams.AsNoTracking().FirstAsync(x => x.Id == id);
                var ids = (await TeamLook.SeasonsAsync(db, t)).Select(x => x.Id).ToList();
                var slug = await db.Galleries.AsNoTracking().Where(g => g.TeamId != null && ids.Contains(g.TeamId.Value))
                    .OrderByDescending(g => g.EventDate ?? g.CreatedAt).Select(g => g.Slug).FirstOrDefaultAsync();
                previewUrl = slug != null ? "/g/" + Uri.EscapeDataString(slug) : "/";
                teamName = t.Name;
            }
            else previewUrl = "/";
            return Results.Ok(new { style = Out(s), fonts = Fonts(), previewUrl, teamName, siteHasLook = !settings.Style.IsEmpty });
        });

        // a look being edited: kept for the preview frame only, until saved or the editor is opened again
        secured.MapPut("/style/{scope}/{id:int}/preview", async (string scope, int id, PageStyle input, HttpContext ctx, AppDb db, SettingsService settings) =>
        {
            if (!Csrf(ctx)) return Results.BadRequest("missing header");
            if (!IsScope(scope) || await SavedAsync(db, settings, scope, id) == null) return Results.NotFound();
            drafts[scope == "site" ? "site" : $"{scope}:{id}"] = input.Sanitized(allowAccent: scope != "team");
            return Results.NoContent();
        });

        secured.MapPut("/style/{scope}/{id:int}", async (string scope, int id, PageStyle input, HttpContext ctx, AppDb db, SettingsService settings, AppConfig cfg) =>
        {
            if (!Csrf(ctx)) return Results.BadRequest("missing header");
            if (!IsScope(scope)) return Results.NotFound();
            if ((input.Css ?? "").Length > PageStyle.MaxCss) return Results.BadRequest($"The custom CSS is too long. Keep it under {PageStyle.MaxCss / 1000} KB.");
            var s = input.Sanitized(allowAccent: scope != "team");
            if (s.Image.Length > 0 && !File.Exists(Path.Combine(PageStyle.ImageDir(cfg), s.Image))) return Results.BadRequest("That background picture is gone. Choose it again.");
            if (scope == "site") settings.SetStyle(s);
            else if (scope == "team")
            {
                var t = await db.Teams.FirstOrDefaultAsync(x => x.Id == id);
                if (t == null) return Results.NotFound();
                foreach (var x in await TeamLook.SeasonsAsync(db, t)) x.Style = s.ToJson();   // every season shares the look
            }
            else
            {
                var g = await db.Galleries.FirstOrDefaultAsync(x => x.Id == id);
                if (g == null) return Results.NotFound();
                g.Style = s.ToJson();
            }
            await db.SaveChangesAsync();
            drafts.TryRemove(scope == "site" ? "site" : $"{scope}:{id}", out _);
            await PageStyle.CleanUpImagesAsync(db, cfg, settings);
            return Results.Ok(new { style = Out(s) });
        });

        // a background picture: any picture works; it is shrunk and saved as a fresh JPEG, and used once a look is saved with it
        secured.MapPost("/style/image", async (HttpContext ctx, AppConfig cfg) =>
        {
            if (!Csrf(ctx)) return Results.BadRequest("missing header");
            if (!ctx.Request.HasFormContentType) return Results.BadRequest("Choose a picture.");
            var form = await ctx.Request.ReadFormAsync();
            var f = form.Files.FirstOrDefault();
            if (f == null || f.Length == 0) return Results.BadRequest("Choose a picture.");
            if (f.Length > PageStyle.ImageMaxBytes) return Results.BadRequest("That picture is too big. Use one under 20 MB.");
            using var ms = new MemoryStream();
            await f.CopyToAsync(ms);
            string file;
            try { file = PageStyle.SaveImage(cfg, ms.ToArray()); }
            catch (NetVips.VipsException) { return Results.BadRequest("That file is not a picture this site can read. Try a JPEG or PNG."); }
            return Results.Ok(new { image = file, imageUrl = "/style-image/" + file });
        }).DisableAntiforgery();
    }

    /// <summary>The saved look of a scope, or null when the team or gallery does not exist.</summary>
    static async Task<PageStyle?> SavedAsync(AppDb db, SettingsService settings, string scope, int id)
    {
        if (scope == "site") return settings.Style;
        if (scope == "team") { var t = await db.Teams.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id); return t == null ? null : PageStyle.Parse(t.Style, allowAccent: false); }
        var g = await db.Galleries.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id);
        return g == null ? null : PageStyle.Parse(g.Style);
    }
}
