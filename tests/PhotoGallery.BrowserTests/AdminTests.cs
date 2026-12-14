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
}
