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

    [Theory]
    [InlineData("/admin")]
    [InlineData("/admin/galleries")]
    [InlineData("/admin/settings")]
    [InlineData("/admin/stats")]
    public async Task Admin_pages_open_without_script_errors(string path)
    {
        await app.TeamGalleryAsync("Any gallery " + Guid.NewGuid().ToString("N")[..6], ("a.jpg", "10"));
        var errors = new List<string>();
        var page = await SignedInAsync(errors);
        await page.GotoAsync(path);
        await page.WaitForLoadStateAsync(LoadState.NetworkIdle);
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
