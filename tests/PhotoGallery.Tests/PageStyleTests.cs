using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace PhotoGallery.Tests;

/// <summary>
/// Page looks: the site, a team and a gallery each have one, loaded in that order. Plain choices become the theme's own
/// variables; custom CSS is passed through; a gallery's look is only for those who may open the gallery.
/// </summary>
public class PageStyleTests(AppFactory app) : IClassFixture<AppFactory>
{
    async Task<(string slug, int id, HttpClient admin)> NewGalleryAsync(string title, int visibility = 0)
    {
        var admin = await app.AdminAsync();
        var r = await admin.PostAsJsonAsync("/api/admin/galleries", new { title, folder = app.NewFolder(1), visibility });
        var g = (await r.ReadAsync()).GetProperty("gallery");
        return (g.GetProperty("slug").GetString()!, g.GetProperty("id").GetInt32(), admin);
    }

    [Fact]
    public void Choices_become_theme_variables_and_bad_values_are_dropped()
    {
        var s = new PageStyle { Background = "#0B1F3A", Accent = "ffd700", Font = "scoreboard", Corners = 99, Spacing = -4, Image = "../../etc/passwd", Header = "red", Css = "h1 { color: gold; }</style><script>x</script>" }.Sanitized();
        Assert.Equal("#0b1f3a", s.Background);
        Assert.Equal("#ffd700", s.Accent);
        Assert.Equal("", s.Header);   // only #rrggbb colours
        Assert.Equal(PageStyle.MaxRadius, s.Corners);
        Assert.Equal(0, s.Spacing);
        Assert.Equal("", s.Image);
        Assert.DoesNotContain("</style", s.Css, StringComparison.OrdinalIgnoreCase);
        var css = s.ToCss("Test");
        Assert.Contains("--bg: #0b1f3a", css);
        Assert.Contains("color-scheme: dark", css);   // a dark background gets light text
        Assert.Contains("--fg: #ececea", css);
        Assert.Contains("--accent: #ffd700", css);
        Assert.Contains("--accent-fg: #000000", css);   // gold needs black text
        Assert.Contains("Impact", css);
        Assert.Contains("--radius: 30px", css);
        Assert.Contains(":not([data-theme=\"contrast\"])", css);   // High contrast keeps its own colours
        Assert.Contains("h1 { color: gold; }", css);
    }

    [Fact]
    public void An_unknown_font_is_ignored_and_an_empty_look_is_empty()
    {
        var s = new PageStyle { Font = "comic-sans-from-the-web", Css = "   " }.Sanitized();
        Assert.Equal("", s.Font);
        Assert.True(s.IsEmpty);
        Assert.Null(s.Ref());
        Assert.Equal("", s.ToJson());
    }

    [Fact]
    public async Task The_site_look_is_served_and_announced_to_visitors()
    {
        var admin = await app.AdminAsync();
        var r = await admin.PutAsJsonAsync("/api/admin/style/site/0", new { background = "#fdf6e3", corners = 0, css = ".brand { letter-spacing: 2px; }" });
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        var site = await (await app.NewClient().GetAsync("/api/site")).ReadAsync();
        var v = site.GetProperty("style").GetProperty("v").GetString();
        Assert.False(string.IsNullOrEmpty(v));
        var css = await app.NewClient().GetAsync($"/style/site.css?v={v}");
        Assert.Equal("text/css", css.Content.Headers.ContentType!.MediaType);
        Assert.Contains("immutable", css.Headers.CacheControl!.ToString());
        var text = await css.Content.ReadAsStringAsync();
        Assert.Contains("--bg: #fdf6e3", text);
        Assert.Contains("--radius: 0px", text);
        Assert.Contains(".brand { letter-spacing: 2px; }", text);
        // cleared again so other tests see no site look
        Assert.Equal(HttpStatusCode.OK, (await admin.PutAsJsonAsync("/api/admin/style/site/0", new { })).StatusCode);
        Assert.Equal(JsonValueKind.Null, (await (await app.NewClient().GetAsync("/api/site")).ReadAsync()).GetProperty("style").ValueKind);
    }

    [Fact]
    public async Task A_team_look_is_shared_by_every_season_and_never_takes_an_accent()
    {
        var admin = await app.AdminAsync();
        var id = (await (await admin.PostAsJsonAsync("/api/admin/teams", new { name = "Style FC", season = "Fall 2026", colors = "red", roster = "1 Ann" })).ReadAsync()).GetProperty("id").GetInt32();
        var id2 = (await (await admin.PostAsJsonAsync($"/api/admin/teams/{id}/copy", new { season = "Spring 2027" })).ReadAsync()).GetProperty("id").GetInt32();
        Assert.Equal(HttpStatusCode.OK, (await admin.PutAsJsonAsync($"/api/admin/style/team/{id}", new { header = "#b00020", accent = "#00ff00", font = "bold" })).StatusCode);
        var css = await (await app.NewClient().GetAsync($"/style/team/{id2}.css")).Content.ReadAsStringAsync();
        Assert.Contains("header#top { background: #b00020", css);
        Assert.DoesNotContain("--accent:", css);   // a team's accent is its main colour
        Assert.Contains("Arial Black", css);
    }

    [Fact]
    public async Task A_gallery_look_reaches_its_page_and_wins_over_the_others_by_loading_last()
    {
        var (slug, id, admin) = await NewGalleryAsync("Champions");
        Assert.Equal(HttpStatusCode.OK, (await admin.PutAsJsonAsync($"/api/admin/style/gallery/{id}", new { accent = "#d4af37", css = "body { --party: 1; }" })).StatusCode);
        var g = await (await app.NewClient().GetAsync($"/api/g/{slug}")).ReadAsync();
        var style = g.GetProperty("style");
        Assert.Equal("#d4af37", style.GetProperty("accent").GetString());
        var css = await (await app.NewClient().GetAsync($"/style/gallery/{slug}.css?v={style.GetProperty("v").GetString()}")).Content.ReadAsStringAsync();
        Assert.Contains("--party: 1", css);
        var saved = await app.WithDbAsync(db => db.Galleries.FindAsync(id).AsTask());
        Assert.Contains("d4af37", saved!.Style);
    }

    [Fact]
    public async Task A_private_gallery_look_is_not_served_to_strangers()
    {
        var (slug, id, admin) = await NewGalleryAsync("Private look", visibility: 2);
        await admin.PutAsJsonAsync($"/api/admin/style/gallery/{id}", new { background = "#000000" });
        Assert.Equal(HttpStatusCode.NotFound, (await app.NewClient().GetAsync($"/style/gallery/{slug}.css")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await admin.GetAsync($"/style/gallery/{slug}.css")).StatusCode);
    }

    [Fact]
    public async Task Only_the_admin_edits_looks_and_sees_previews()
    {
        var (_, id, admin) = await NewGalleryAsync("Preview look");
        var stranger = app.NewClient();
        Assert.NotEqual(HttpStatusCode.OK, (await stranger.PutAsJsonAsync($"/api/admin/style/gallery/{id}", new { background = "#ff0000" })).StatusCode);
        Assert.NotEqual(HttpStatusCode.OK, (await stranger.GetAsync($"/style/preview/gallery/{id}.css")).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await admin.PutAsJsonAsync($"/api/admin/style/gallery/{id}/preview", new { background = "#123456" })).StatusCode);
        Assert.Contains("--bg: #123456", await (await admin.GetAsync($"/style/preview/gallery/{id}.css")).Content.ReadAsStringAsync());
        // the preview is not the saved look
        var saved = await app.WithDbAsync(db => db.Galleries.FindAsync(id).AsTask());
        Assert.Equal("", saved!.Style);
    }

    [Fact]
    public async Task A_background_picture_is_reencoded_and_served()
    {
        var admin = await app.AdminAsync();
        var path = Path.Combine(app.Root, "bg-src.jpg");
        TestImages.Write(path, 800, 600, 120);
        using var form = new MultipartFormDataContent();
        form.Add(new ByteArrayContent(await File.ReadAllBytesAsync(path)), "file", "trophy.jpg");
        var r = await admin.PostAsync("/api/admin/style/image", form);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        var url = (await r.ReadAsync()).GetProperty("imageUrl").GetString()!;
        var img = await app.NewClient().GetAsync(url);
        Assert.Equal("image/jpeg", img.Content.Headers.ContentType!.MediaType);
        var (_, id, _) = await NewGalleryAsync("Picture look");
        var file = url.Split('/').Last();
        Assert.Equal(HttpStatusCode.OK, (await admin.PutAsJsonAsync($"/api/admin/style/gallery/{id}", new { image = file, imageFade = 40 })).StatusCode);
        var css = await (await admin.GetAsync($"/style/preview/gallery/{id}.css")).Content.ReadAsStringAsync();
        Assert.Contains("/style-image/" + file, css);
        Assert.Contains("var(--bg) 40%", css);
    }

    [Fact]
    public async Task Only_preview_pages_may_be_framed_and_only_by_this_site()
    {
        var c = app.NewClient();
        var plain = await c.GetAsync("/");
        Assert.Contains("frame-ancestors 'none'", plain.Headers.GetValues("Content-Security-Policy").First());
        var framed = await c.GetAsync("/?stylePreview=site");
        Assert.Contains("frame-ancestors 'self'", framed.Headers.GetValues("Content-Security-Policy").First());
        Assert.Equal("SAMEORIGIN", framed.Headers.GetValues("X-Frame-Options").First());
    }
}
