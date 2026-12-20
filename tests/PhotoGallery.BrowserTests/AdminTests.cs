using System.Net.Http.Json;
using System.Text.RegularExpressions;
using Microsoft.Playwright;
using PhotoGallery.Tests;

namespace PhotoGallery.BrowserTests;

/// <summary>The photographer's side: signing in and saving a gallery's settings from the page.</summary>
public class AdminTests(LiveApp app) : IClassFixture<LiveApp>
{
    async Task<IPage> SignedInAsync(List<string>? errors = null)
    {
        var page = await app.DesktopAsync(errors);
        await page.GotoAsync("/admin");
        await page.GetByPlaceholder("Admin password").FillAsync(AppFactory.AdminPassword);
        await page.GetByRole(AriaRole.Button, new() { Name = "Sign in" }).ClickAsync();
        await Assertions.Expect(page.GetByRole(AriaRole.Button, new() { Name = "Sign in" })).ToHaveCountAsync(0);
        return page;
    }

    async Task<string> TitleAsync(string slug) =>
        (await (await (await app.AdminAsync()).GetAsync($"/api/g/{slug}")).ReadAsync()).GetProperty("title").GetString()!;

    [Fact]
    public async Task Saving_a_gallerys_settings_keeps_the_change()
    {
        var (slug, id, _) = await app.TeamGalleryAsync("Before");
        var errors = new List<string>();
        var page = await SignedInAsync(errors);
        await page.GotoAsync($"/admin/galleries/{id}");

        var title = page.Locator(".field").Filter(new() { Has = page.Locator("label", new() { HasTextRegex = new Regex("^Title$") }) }).Locator("input");
        await title.FillAsync("After");
        await page.Locator(".savebar button").ClickAsync();
        await Assertions.Expect(page.GetByText("Saved", new() { Exact = true })).ToBeVisibleAsync();

        Assert.Equal("After", await TitleAsync(slug));
        Assert.True(errors.Count == 0, string.Join("\n", errors));
    }

    [Fact]
    public async Task The_game_typed_in_General_shows_to_parents_with_its_result()
    {
        var (slug, id, _) = await app.TeamGalleryAsync("Game day");
        var errors = new List<string>();
        var page = await SignedInAsync(errors);
        await page.GotoAsync($"/admin/galleries/{id}");
        await page.GetByLabel("Opponent").FillAsync("Lakeside United");
        await page.GetByLabel("Our goals").FillAsync("3");
        await page.GetByLabel("Their goals").FillAsync("1");
        await page.GetByLabel("Game note").FillAsync("League");
        await Shot(page.Locator(".field").Filter(new() { Has = page.Locator("label", new() { HasTextRegex = new Regex("^Game$") }) }), "admin-game");
        await page.Locator(".savebar button").ClickAsync();
        await Assertions.Expect(page.GetByText("Saved", new() { Exact = true })).ToBeVisibleAsync();

        var phone = await app.PhoneAsync(errors);
        await phone.GotoAsync($"/g/{slug}");
        var line = phone.Locator(".game-head");
        await Assertions.Expect(line.Locator(".game-vs")).ToHaveTextAsync("vs Lakeside United");
        await Assertions.Expect(line.Locator(".game-result.won")).ToHaveTextAsync("Won 3–1");
        await Assertions.Expect(line.Locator(".game-note")).ToHaveTextAsync("League");
        await ShotPage(phone, "gallery-game");
        await phone.GotoAsync("/");
        await Assertions.Expect(phone.Locator(".game-card .game-result").First).ToBeVisibleAsync();
        await ShotPage(phone, "home-game");
        Assert.True(errors.Count == 0, string.Join("\n", errors));
    }

    [Fact]
    public async Task Create_and_scan_opens_the_new_gallerys_settings()
    {
        // a gallery whose folder has a game subfolder: that subfolder is not offered
        var cup = app.NewFolder(1);
        Directory.CreateDirectory(Path.Combine(app.Library, cup, "Game_1"));
        TestImages.Write(Path.Combine(app.Library, cup, "Game_1", "x.jpg"), 400, 300, 80);
        await AppFactory.GalleryAsync(await app.AdminAsync(), "Cup " + cup, cup);
        await app.TeamGalleryAsync("Has a team");   // there is a team to choose from

        var folder = app.NewFolder(2);
        var errors = new List<string>();
        var page = await SignedInAsync(errors);
        await page.GotoAsync("/admin/galleries");
        var panel = page.Locator(".panel").Filter(new() { Has = page.GetByRole(AriaRole.Heading, new() { Name = "New gallery from a library folder" }) });
        await Assertions.Expect(panel.Locator("select").First.Locator("option", new() { HasText = folder })).ToHaveCountAsync(1);
        var folders = await panel.Locator("select").First.Locator("option").AllTextContentsAsync();
        Assert.DoesNotContain(cup + "/Game_1", folders);
        Assert.DoesNotContain(cup, folders);
        await Assertions.Expect(panel.GetByLabel("Team in this gallery")).ToHaveValueAsync("");
        await panel.Locator("select").First.SelectOptionAsync(folder);
        await panel.GetByPlaceholder("Gallery title").FillAsync("Made " + folder);
        await panel.GetByRole(AriaRole.Button, new() { Name = "Create & scan" }).ClickAsync();
        await Assertions.Expect(page).ToHaveURLAsync(new Regex(@"/admin/galleries/\d+$"));
        await Assertions.Expect(page.Locator(".savebar button")).ToBeVisibleAsync();
        await Assertions.Expect(page.Locator(".counts")).ToContainTextAsync("2 photos");
        Assert.True(errors.Count == 0, string.Join("\n", errors));
    }

    [Fact]
    public async Task A_section_refreshes_its_own_video_thumbnails()
    {
        var original = VideoThumbs.Fetch;
        try
        {
            var asked = new List<string>();
            VideoThumbs.Fetch = vid => { lock (asked) asked.Add(vid); var p = Path.Combine(app.Data, "thumb-src.jpg"); TestImages.Write(p, 160, 90, 120); return Task.FromResult<byte[]?>(File.ReadAllBytes(p)); };
            var folder = app.NewFolder(1);
            Directory.CreateDirectory(Path.Combine(app.Library, folder, "Game_1"));
            TestImages.Write(Path.Combine(app.Library, folder, "Game_1", "x.jpg"), 400, 300, 80);
            var admin = await app.AdminAsync();
            var made = await (await admin.PostAsJsonAsync("/api/admin/galleries", new { title = "Cup " + folder, folder, visibility = 0 })).ReadAsync();
            var id = made.GetProperty("gallery").GetProperty("id").GetInt32();
            var sections = new[] { new { folder = "Game_1", title = "Game 1", links = new[] { new { label = "", url = "https://youtu.be/sectthumb01" } } } };
            (await admin.PutAsJsonAsync($"/api/admin/galleries/{id}", new { sections })).EnsureSuccessStatusCode();

            var errors = new List<string>();
            var page = await SignedInAsync(errors);
            await page.GotoAsync($"/admin/galleries/{id}");
            var row = page.Locator(".section-row");
            await Assertions.Expect(row.Locator("img.link-thumb")).ToBeVisibleAsync();
            lock (asked) asked.Clear();
            await row.GetByRole(AriaRole.Button, new() { Name = "Refresh thumbnails", Exact = true }).ClickAsync();
            await Assertions.Expect(row.GetByText("Refreshed 1 of 1 video thumbnails")).ToBeVisibleAsync();
            Assert.Contains("sectthumb01", asked);
            Assert.True(errors.Count == 0, string.Join("\n", errors));
        }
        finally { VideoThumbs.Fetch = original; }
    }

    static async Task Shot(ILocator el, string name)
    {
        var dir = Environment.GetEnvironmentVariable("PG_SHOTS");
        if (!string.IsNullOrEmpty(dir)) await el.ScreenshotAsync(new() { Path = Path.Combine(dir, name + ".png") });
    }

    static async Task ShotPage(IPage page, string name)
    {
        var dir = Environment.GetEnvironmentVariable("PG_SHOTS");
        if (string.IsNullOrEmpty(dir)) return;
        await page.WaitForTimeoutAsync(300);
        await page.ScreenshotAsync(new() { Path = Path.Combine(dir, name + ".png") });
    }

    [Fact]
    public async Task Save_still_works_when_a_browser_extension_adds_an_element_to_the_links()
    {
        // 2.12.3 fix: an extension injected an element into the links list and Save broke on it
        var (slug, id, _) = await app.TeamGalleryAsync("Links before");
        var page = await SignedInAsync();
        await page.GotoAsync($"/admin/galleries/{id}");
        await page.GetByRole(AriaRole.Button, new() { Name = "+ Add link" }).ClickAsync();
        await page.EvaluateAsync("document.querySelector('.link-rows').append(Object.assign(document.createElement('div'), { className: 'some-extension' }))");

        var title = page.Locator(".field").Filter(new() { Has = page.Locator("label", new() { HasTextRegex = new Regex("^Title$") }) }).Locator("input");
        await title.FillAsync("Links after");
        await page.Locator(".savebar button").ClickAsync();
        await Assertions.Expect(page.GetByText("Saved", new() { Exact = true })).ToBeVisibleAsync();
        Assert.Equal("Links after", await TitleAsync(slug));
    }

    [Fact]
    public async Task Every_admin_page_opens_without_script_errors()
    {
        var (_, id, _) = await app.TeamGalleryAsync("Any gallery " + Guid.NewGuid().ToString("N")[..6], ("a.jpg", "10"));
        var errors = new List<string>();
        var page = await SignedInAsync(errors);
        // every page in the admin menu, by clicking it (in-app navigation, no reload), then one gallery's settings
        var links = await page.Locator("nav a[href^='/admin']").EvaluateAllAsync<string[]>("els => [...new Set(els.map(a => a.getAttribute('href')))]");
        Assert.True(links.Length >= 15, "admin menu: " + string.Join(", ", links));
        foreach (var href in links)
        {
            await page.Locator($"nav a[href='{href}']").First.ClickAsync();
            await Assertions.Expect(page).ToHaveURLAsync(new Regex(Regex.Escape(href) + "$"));
            await page.WaitForLoadStateAsync(LoadState.NetworkIdle);
        }
        await page.GotoAsync($"/admin/galleries/{id}");
        await Assertions.Expect(page.Locator(".savebar button")).ToBeVisibleAsync();
        await page.WaitForLoadStateAsync(LoadState.NetworkIdle);
        Assert.True(errors.Count == 0, string.Join("\n", errors));
    }

    [Fact]
    public async Task A_visitor_who_goes_to_the_admin_pages_from_a_gallery_gets_them_without_a_reload()
    {
        var (slug, _, _) = await app.TeamGalleryAsync("Hop " + Guid.NewGuid().ToString("N")[..6]);
        var errors = new List<string>();
        var page = await app.DesktopAsync(errors);
        await page.GotoAsync($"/g/{slug}");
        await page.GetByRole(AriaRole.Link, new() { Name = "Admin", Exact = true }).ClickAsync();
        await Assertions.Expect(page.GetByPlaceholder("Admin password")).ToBeVisibleAsync();
        await page.GetByPlaceholder("Admin password").FillAsync(AppFactory.AdminPassword);
        await page.GetByRole(AriaRole.Button, new() { Name = "Sign in" }).ClickAsync();
        await Assertions.Expect(page.GetByRole(AriaRole.Button, new() { Name = "Sign in" })).ToHaveCountAsync(0);
        await page.GoBackAsync();
        await Assertions.Expect(page.Locator(".ph")).ToHaveCountAsync(4);
        Assert.True(errors.Count == 0, string.Join("\n", errors));
    }

    [Fact]
    public async Task The_home_page_opens_without_script_errors()
    {
        await app.TeamGalleryAsync("Home gallery", ("a.jpg", "10"));
        var errors = new List<string>();
        var page = await app.DesktopAsync(errors);
        await page.GotoAsync("/");
        await Assertions.Expect(page.GetByText("Home gallery")).ToBeVisibleAsync();
        Assert.True(errors.Count == 0, string.Join("\n", errors));
    }

    [Fact]
    public async Task Bursts_are_found_and_the_extra_shots_set_aside_from_the_gallery_page()
    {
        var admin = await app.AdminAsync();
        var r = await admin.PostAsJsonAsync("/api/admin/galleries", new { title = "Burst page", folder = BurstImages.Folder(app.Library), visibility = 0 });
        var g = (await r.ReadAsync()).GetProperty("gallery");
        var (id, slug) = (g.GetProperty("id").GetInt32(), g.GetProperty("slug").GetString()!);
        var errors = new List<string>();
        // signed in with the session cookie: the password form allows only 8 sign-ins a minute, and this class already uses them
        var page = await app.DesktopAsync(errors);
        var cookie = (await app.AdminCookieAsync()).Split('=', 2);
        await page.Context.AddCookiesAsync([new Cookie { Name = cookie[0], Value = cookie[1], Url = app.BaseUrl }]);
        await page.GotoAsync($"/admin/galleries/{id}#bursts");
        await page.GetByRole(AriaRole.Button, new() { Name = "Find bursts" }).ClickAsync();
        var burst = page.Locator(".burst").First;
        await Assertions.Expect(burst.Locator(".burst-card")).ToHaveCountAsync(3);
        await Assertions.Expect(burst.Locator(".burst-card.keep")).ToHaveCountAsync(1);
        // keep b too, by clicking it
        await burst.Locator(".burst-card", new() { HasText = "b.jpg" }).ClickAsync();
        await Assertions.Expect(burst.Locator(".burst-card.keep")).ToHaveCountAsync(2);
        if (Environment.GetEnvironmentVariable("PG_SHOTS") is { Length: > 0 } shots)
            await page.Locator("details.section", new() { HasText = "Near-identical shots" }).ScreenshotAsync(new() { Path = Path.Combine(shots, "bursts-review.png") });
        page.Dialog += (_, d) => d.AcceptAsync();
        await page.GetByRole(AriaRole.Button, new() { Name = "Set aside everything marked" }).ClickAsync();
        await Assertions.Expect(page.GetByRole(AriaRole.Button, new() { Name = "Bring back the set-aside photo" })).ToBeVisibleAsync();
        if (Environment.GetEnvironmentVariable("PG_SHOTS") is { Length: > 0 } shots2)
            await page.Locator("details.section", new() { HasText = "Near-identical shots" }).ScreenshotAsync(new() { Path = Path.Combine(shots2, "bursts-after.png") });
        var names = (await (await app.NewClient().GetAsync($"/api/g/{slug}")).ReadAsync()).GetProperty("photos").EnumerateArray().Select(p => p.GetProperty("name").GetString()).ToList();
        Assert.DoesNotContain("c.jpg", names);
        Assert.Contains("b.jpg", names);
        if (Environment.GetEnvironmentVariable("PG_SHOTS") is { Length: > 0 } shots3)
        {
            await page.GotoAsync("/admin/settings/bursts");
            await page.Locator(".admin-main .panel").First.ScreenshotAsync(new() { Path = Path.Combine(shots3, "bursts-settings.png") });
        }
        Assert.True(errors.Count == 0, string.Join("\n", errors));
    }
}
