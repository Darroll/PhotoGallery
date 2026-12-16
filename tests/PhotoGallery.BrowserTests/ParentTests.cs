using System.Net.Http.Json;
using System.Text.RegularExpressions;
using Microsoft.Playwright;

namespace PhotoGallery.BrowserTests;

/// <summary>What a parent does with a shared link: open it, find their daughter, save her photos.</summary>
public class ParentTests(LiveApp app) : IClassFixture<LiveApp>
{
    static readonly PageAssertionsToHaveURLOptions Wait = new() { Timeout = 10_000 };

    [Fact]
    public async Task On_a_phone_a_parent_opens_all_her_photos_from_her_chip_and_shares_the_page()
    {
        var (slug, _, ids) = await app.TeamGalleryAsync("Photo page game", ("a.jpg", "10"), ("c.jpg", "10"), ("d.jpg", "10"), ("b.jpg", "7"));
        var errors = new List<string>();
        var page = await app.PhoneAsync(errors);
        await page.GotoAsync($"/g/{slug}");
        await page.Locator(".player-bar").GetByRole(AriaRole.Button, new() { Name = "#10", Exact = true }).ClickAsync();
        var link = page.GetByRole(AriaRole.Link, new() { Name = "All 3 photos of #10 →" });
        await Assertions.Expect(link).ToBeVisibleAsync();
        await Shot(page, "gallery-chip");

        await link.ClickAsync();
        await Assertions.Expect(page.GetByRole(AriaRole.Heading, new() { Name = "Photos of #10" })).ToBeVisibleAsync();
        await Assertions.Expect(page.Locator(".pp-grid .like-ph")).ToHaveCountAsync(3);
        await Assertions.Expect(page.GetByText("3 photos from 1 game")).ToBeVisibleAsync();
        Assert.StartsWith("/player/", new Uri(page.Url).AbsolutePath);
        await Shot(page, "player-page");

        // a photo opens in its gallery's viewer, showing only her photos
        await page.Locator(".pp-grid .like-ph").First.ClickAsync();
        await page.WaitForURLAsync($"**/g/{slug}/p/{ids["a.jpg"]}**");
        await Assertions.Expect(page.Locator("#lightbox")).ToBeVisibleAsync();
        Assert.True(errors.Count == 0, string.Join("\n", errors));
    }

    /// <summary>Saves a screenshot when PG_SHOTS names a folder (for a review), otherwise does nothing.</summary>
    static async Task Shot(IPage page, string name)
    {
        var dir = Environment.GetEnvironmentVariable("PG_SHOTS");
        if (string.IsNullOrEmpty(dir)) return;
        await page.WaitForTimeoutAsync(300);
        await page.ScreenshotAsync(new() { Path = Path.Combine(dir, name + ".png"), FullPage = true });
    }

    [Fact]
    public async Task On_a_phone_a_parent_picks_her_player_and_saves_only_her_photos()
    {
        var (slug, _, _) = await app.TeamGalleryAsync("Saturday game", ("a.jpg", "10"), ("c.jpg", "10"), ("b.jpg", "7"));
        var errors = new List<string>();
        var page = await app.PhoneAsync(errors);
        var scripts = new List<string>();
        page.Request += (_, r) => { if (r.ResourceType == "script") lock (scripts) scripts.Add(new Uri(r.Url).AbsolutePath); };
        await page.GotoAsync($"/g/{slug}");

        var bar = page.Locator(".player-bar");
        await Assertions.Expect(bar.GetByRole(AriaRole.Button, new() { Name = "#10", Exact = true })).ToBeVisibleAsync();
        await Assertions.Expect(page.Locator(".ph")).ToHaveCountAsync(4);

        await bar.GetByRole(AriaRole.Button, new() { Name = "#10", Exact = true }).ClickAsync();
        await Assertions.Expect(page.Locator(".ph")).ToHaveCountAsync(2);

        // first save: the license has to be agreed to, so the full sheet opens with the tick box
        await page.GetByRole(AriaRole.Button, new() { Name = "Save all 2 photos of #10" }).ClickAsync();
        var sheet = page.Locator("#sheet");
        await sheet.GetByRole(AriaRole.Checkbox).CheckAsync();
        await sheet.GetByRole(AriaRole.Button, new() { Name = "Save to phone" }).ClickAsync();

        // the photos are fetched, then handed to the share sheet: straight away, or after one more tap
        await page.WaitForFunctionAsync("() => window.__shared.length > 0 || [...document.querySelectorAll('#sheet button')].some(b => b.textContent === 'Save 2 photos' && !b.disabled)");
        if (await page.EvaluateAsync<int>("window.__shared.length") == 0) await sheet.GetByRole(AriaRole.Button, new() { Name = "Save 2 photos" }).ClickAsync();
        await Assertions.Expect(page.Locator("#toast")).ToHaveTextAsync("2 photos saved to your phone");
        await Assertions.Expect(sheet).ToHaveCountAsync(0);

        var shared = await page.EvaluateAsync<string[]>("window.__shared");
        Assert.Equal(new[] { "a.jpg", "c.jpg" }, shared.Order().ToArray());
        Assert.DoesNotContain("/admin.js", scripts);   // a parent's phone never downloads the admin pages
        Assert.DoesNotContain("/help.js", scripts);    // nor the help texts, until help is turned on
        Assert.True(errors.Count == 0, string.Join("\n", errors));
    }

    [Theory]
    [InlineData(1, ".grid.layout-square", 0)]
    [InlineData(2, ".grid.layout-masonry", 2)]
    [InlineData(3, ".grid.layout-big", 1)]
    public async Task On_a_phone_the_gallery_shows_in_the_layout_the_photographer_chose(int layout, string grid, int columns)
    {
        var (slug, id, _) = await app.TeamGalleryAsync("Layout " + layout);
        var admin = await app.AdminAsync();
        Assert.Equal(System.Net.HttpStatusCode.OK, (await admin.PutAsJsonAsync($"/api/admin/galleries/{id}", new { layout })).StatusCode);
        var errors = new List<string>();
        var page = await app.PhoneAsync(errors);
        await page.GotoAsync($"/g/{slug}");

        await Assertions.Expect(page.Locator(grid + " .ph")).ToHaveCountAsync(4);
        await Assertions.Expect(page.Locator(grid + " .m-col")).ToHaveCountAsync(columns);
        var box = await page.Locator(".ph").First.BoundingBoxAsync();
        if (layout == 1) Assert.InRange(box!.Width / box.Height, 0.98, 1.02);   // squares, three across
        if (layout == 3) Assert.True(box!.Width > 350, $"a big photo fills the phone's width, was {box.Width}px");
        await page.Locator(".ph").First.ClickAsync();   // the viewer opens the same way in every layout
        await Assertions.Expect(page).ToHaveURLAsync(new Regex("/p/\\d+$"), Wait);
        Assert.True(errors.Count == 0, string.Join("\n", errors));
    }

    [Fact]
    public async Task The_chosen_player_is_remembered_when_the_parent_comes_back()
    {
        var (slug, _, _) = await app.TeamGalleryAsync("Sunday game", ("a.jpg", "10"), ("b.jpg", "7"));
        var page = await app.PhoneAsync();
        await page.GotoAsync($"/g/{slug}");
        await page.Locator(".player-bar").GetByRole(AriaRole.Button, new() { Name = "#7", Exact = true }).ClickAsync();
        await Assertions.Expect(page.Locator(".ph")).ToHaveCountAsync(1);

        await page.ReloadAsync();
        await Assertions.Expect(page.Locator(".player-bar").GetByRole(AriaRole.Button, new() { Name = "#7", Exact = true })).ToHaveAttributeAsync("aria-pressed", "true");
        await Assertions.Expect(page.Locator(".ph")).ToHaveCountAsync(1);
    }

    [Fact]
    public async Task A_photo_opens_in_the_viewer_with_its_own_address_and_closes_back_to_the_gallery()
    {
        var (slug, _, _) = await app.TeamGalleryAsync("Viewer game");
        var errors = new List<string>();
        var page = await app.DesktopAsync(errors);
        await page.GotoAsync($"/g/{slug}");
        await page.Locator(".ph").First.ClickAsync();
        await Assertions.Expect(page).ToHaveURLAsync(new Regex($"/g/{slug}/p/\\d+$"), Wait);

        await page.Keyboard.PressAsync("ArrowRight");
        await page.Keyboard.PressAsync("Escape");
        await Assertions.Expect(page).ToHaveURLAsync(new Regex($"/g/{slug}$"), Wait);
        Assert.True(errors.Count == 0, string.Join("\n", errors));
    }
}
