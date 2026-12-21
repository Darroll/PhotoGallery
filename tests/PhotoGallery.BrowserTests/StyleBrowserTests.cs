using System.Net;
using System.Net.Http.Json;
using Microsoft.Playwright;
using PhotoGallery.Tests;

namespace PhotoGallery.BrowserTests;

/// <summary>Page looks stack site, then team, then gallery; the admin edits them beside a live preview.</summary>
public class StyleBrowserTests(LiveApp app) : IClassFixture<LiveApp>
{
    static async Task Shot(IPage page, string name)
    {
        var dir = Environment.GetEnvironmentVariable("PG_SHOTS");
        if (string.IsNullOrEmpty(dir)) return;
        await page.WaitForTimeoutAsync(1500);
        await page.ScreenshotAsync(new() { Path = Path.Combine(dir, name + ".png") });
    }

    async Task<string> UploadBackgroundAsync(HttpClient admin)
    {
        // PG_STYLE_IMAGE: a real picture for screenshots; otherwise a plain test image
        var path = Environment.GetEnvironmentVariable("PG_STYLE_IMAGE");
        if (string.IsNullOrEmpty(path) || !File.Exists(path)) { path = Path.Combine(app.Root, "bg.jpg"); TestImages.Write(path, 800, 500, 200); }
        using var form = new MultipartFormDataContent();
        form.Add(new ByteArrayContent(await File.ReadAllBytesAsync(path)), "file", "bg.jpg");
        var r = await admin.PostAsync("/api/admin/style/image", form);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return (await r.ReadAsync()).GetProperty("image").GetString()!;
    }

    static Task<string> Var(IPage page, string name) => page.EvaluateAsync<string>($"() => getComputedStyle(document.documentElement).getPropertyValue('{name}').trim()");

    [Fact]
    public async Task Site_team_and_gallery_looks_stack_and_the_gallery_wins()
    {
        var (slug, gid, _) = await app.TeamGalleryAsync("State Cup Champions");
        var (other, otherId, _) = await app.TeamGalleryAsync("Regular game");
        var admin = await app.AdminAsync();
        var teamId = await app.WithDbAsync(async db => (await db.Galleries.FindAsync(gid))!.TeamId!.Value);
        Assert.Equal(HttpStatusCode.NoContent, (await admin.PutAsJsonAsync($"/api/admin/galleries/{otherId}/team", new { teamId })).StatusCode);   // the same team
        Assert.Equal(HttpStatusCode.OK, (await admin.PutAsJsonAsync("/api/admin/style/site/0", new { background = "#f3efe6", font = "clean" })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await admin.PutAsJsonAsync($"/api/admin/style/team/{teamId}", new { header = "#0b1f3a", headingFont = "scoreboard", corners = 14 })).StatusCode);
        var image = await UploadBackgroundAsync(admin);
        Assert.Equal(HttpStatusCode.OK, (await admin.PutAsJsonAsync($"/api/admin/style/gallery/{gid}", new { background = "#101a33", accent = "#ffd23f", image, imageFade = 35, css = "h1 { letter-spacing: .04em; }" })).StatusCode);
        try
        {
            var errors = new List<string>();
            var page = await app.PhoneAsync(errors);
            await page.GotoAsync($"/g/{slug}");
            await Assertions.Expect(page.Locator("link[data-pg-style]")).ToHaveCountAsync(3);
            var order = await page.EvaluateAsync<string[]>("() => [...document.querySelectorAll('link[data-pg-style]')].map(l => l.dataset.pgStyle)");
            Assert.Equal(["site", "team", "gallery"], order);
            await page.WaitForFunctionAsync("() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() === '#101a33'");
            Assert.Equal("#ffd23f", await Var(page, "--accent"));   // the gallery's accent, made readable on its dark background
            Assert.Equal("14px", await Var(page, "--radius"));      // from the team
            Assert.Equal("rgb(11, 31, 58)", await page.EvaluateAsync<string>("() => getComputedStyle(document.querySelector('header#top')).backgroundColor"));
            Assert.Contains("/style-image/" + image, await page.EvaluateAsync<string>("() => getComputedStyle(document.body, '::before').backgroundImage"));
            await Shot(page, "gallery-celebration-phone");

            // another gallery of the same team: the team look, without the champions' background
            await page.GotoAsync($"/g/{other}");
            await Assertions.Expect(page.Locator("link[data-pg-style]")).ToHaveCountAsync(2);
            await page.WaitForFunctionAsync("() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() === '#f3efe6'");
            await Shot(page, "gallery-team-look-phone");

            // ?nostyle shows the plain page, for when a custom CSS went wrong
            await page.GotoAsync($"/g/{slug}?nostyle");
            await page.WaitForSelectorAsync("h1");
            await Assertions.Expect(page.Locator("link[data-pg-style]")).ToHaveCountAsync(0);
            Assert.True(errors.Count == 0, string.Join("\n", errors));
        }
        finally { await admin.PutAsJsonAsync("/api/admin/style/site/0", new { }); }
    }

    [Fact]
    public async Task The_editor_previews_a_change_before_it_is_saved()
    {
        var (slug, gid, _) = await app.TeamGalleryAsync("Tournament win");
        var errors = new List<string>();
        var page = await app.DesktopAsync(errors);
        await page.SetViewportSizeAsync(1400, 1000);
        var cookie = (await app.AdminCookieAsync()).Split('=', 2);
        await page.Context.AddCookiesAsync([new Microsoft.Playwright.Cookie { Name = cookie[0], Value = cookie[1], Url = app.BaseUrl }]);
        await page.GotoAsync($"/admin/galleries/{gid}#look");
        var editor = page.Locator(".style-editor");
        await Assertions.Expect(editor).ToBeVisibleAsync();
        // the admin pages never wear a look
        await Assertions.Expect(page.Locator("link[data-pg-style]")).ToHaveCountAsync(0);
        var frame = page.FrameLocator(".style-frame");
        await Assertions.Expect(frame.Locator("h1")).ToBeVisibleAsync();
        await editor.Locator("input[aria-label='Background colour (hex)']").FillAsync("#2b0a3d");
        await editor.Locator("select[aria-label='Font']").SelectOptionAsync("rounded");
        var f = page.Frames.First(x => x.Url.Contains("stylePreview"));
        await f.WaitForFunctionAsync("() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() === '#2b0a3d'");
        await editor.Locator(".style-preview").ScrollIntoViewIfNeededAsync();
        await Shot(page, "editor-preview");
        // not saved yet: visitors still see the plain gallery
        var g = await (await app.NewClient().GetAsync($"/api/g/{slug}")).ReadAsync();
        Assert.Equal(System.Text.Json.JsonValueKind.Null, g.GetProperty("style").ValueKind);
        await editor.GetByRole(AriaRole.Button, new() { Name = "Save look" }).ClickAsync();
        await Assertions.Expect(editor.GetByRole(AriaRole.Button, new() { Name = "Save look" })).ToBeDisabledAsync();
        g = await (await app.NewClient().GetAsync($"/api/g/{slug}")).ReadAsync();
        Assert.Equal(System.Text.Json.JsonValueKind.Object, g.GetProperty("style").ValueKind);
        Assert.True(errors.Count == 0, string.Join("\n", errors));
    }
}
