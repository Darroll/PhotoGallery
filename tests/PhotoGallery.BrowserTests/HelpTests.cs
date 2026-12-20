using Microsoft.Playwright;
using PhotoGallery.Tests;

namespace PhotoGallery.BrowserTests;

/// <summary>The round ? in the header: help notes under every page, section and button, on for parents and admins alike.</summary>
public class HelpTests(LiveApp app) : IClassFixture<LiveApp>
{
    [Fact]
    public async Task A_parent_turns_help_on_in_a_gallery_and_it_stays_on_until_turned_off()
    {
        var (slug, _, _) = await app.TeamGalleryAsync("Help " + Guid.NewGuid().ToString("N")[..6], ("a.jpg", "10"));
        var errors = new List<string>();
        var page = await app.PhoneAsync(errors);
        await page.GotoAsync($"/g/{slug}");
        await Assertions.Expect(page.Locator(".ph")).ToHaveCountAsync(4);
        Assert.Equal(0, await page.Locator(".help-note").CountAsync());   // off until asked for

        await page.Locator("header .help-toggle").ClickAsync();
        await Assertions.Expect(page.Locator(".help-note.help-page")).ToContainTextAsync("A gallery holds the photos");
        await Assertions.Expect(page.Locator(".help-note", new() { HasText = "Plays the curated (edited) photos full screen" })).ToBeVisibleAsync();
        await Assertions.Expect(page.Locator(".help-note", new() { HasText = "Tap a player's number" })).ToBeVisibleAsync();

        // remembered: on again after a reload, and in the photo viewer
        await page.ReloadAsync();
        await Assertions.Expect(page.Locator(".help-note.help-page")).ToBeVisibleAsync();
        await page.Locator(".ph").First.ClickAsync();
        await Assertions.Expect(page.Locator("#lightbox .help-note", new() { HasText = "Heart this photo" })).ToBeVisibleAsync();

        // the ? in the viewer turns it off everywhere
        await page.Locator("#lightbox .help-toggle").ClickAsync();
        await Assertions.Expect(page.Locator(".help-note")).ToHaveCountAsync(0);
        await page.ReloadAsync();
        await Assertions.Expect(page.Locator("#lightbox .lb-actions")).ToBeVisibleAsync();
        Assert.Equal(0, await page.Locator(".help-note").CountAsync());
        Assert.True(errors.Count == 0, string.Join("\n", errors));
    }

    [Fact]
    public async Task With_help_on_every_admin_page_explains_itself_and_still_works()
    {
        var (_, id, _) = await app.TeamGalleryAsync("Help admin " + Guid.NewGuid().ToString("N")[..6], ("a.jpg", "10"));
        var errors = new List<string>();
        var page = await app.DesktopAsync(errors);
        await page.GotoAsync("/admin");
        await page.EvaluateAsync("() => localStorage.setItem('pg-help', '1')");
        await page.ReloadAsync();
        await page.GetByPlaceholder("Admin password").FillAsync(AppFactory.AdminPassword);
        await page.GetByRole(AriaRole.Button, new() { Name = "Sign in" }).ClickAsync();
        await Assertions.Expect(page.GetByRole(AriaRole.Button, new() { Name = "Sign in" })).ToHaveCountAsync(0);
        var links = await page.Locator("nav a[href^='/admin']").EvaluateAllAsync<string[]>("els => [...new Set(els.map(a => a.getAttribute('href')))]");
        Assert.True(links.Length >= 15);
        foreach (var href in links.Append($"/admin/galleries/{id}"))
        {
            await page.GotoAsync(href);
            await page.WaitForLoadStateAsync(LoadState.NetworkIdle);
            await Assertions.Expect(page.Locator(".admin-main .help-note.help-page")).ToHaveCountAsync(1);
        }
        // the Teams roster reads its rows with notes between them: a new team with two players still saves both
        var team = "Helpers" + Guid.NewGuid().ToString("N")[..4];
        await page.GotoAsync("/admin/settings/teams");
        await page.Locator("input[placeholder='Team name, such as Hurricanes U12']:visible").FillAsync(team);
        await page.Locator("input[placeholder='#']:visible").Last.FillAsync("9");
        await page.Locator("button:visible", new() { HasText = "+ Add player" }).Last.ClickAsync();
        await page.Locator("input[placeholder='#']:visible").Last.FillAsync("23");
        await page.GetByRole(AriaRole.Button, new() { Name = "Add team", Exact = true }).ClickAsync();
        await Assertions.Expect(page.Locator("details.team-card > summary", new() { HasText = team })).ToBeVisibleAsync();
        var teams = await (await (await app.AdminAsync()).GetAsync("/api/admin/teams")).ReadAsync();
        var saved = teams.EnumerateArray().Single(t => t.GetProperty("name").GetString() == team);
        Assert.Equal(["9", "23"], saved.GetProperty("roster").GetString()!.Split('\n').OrderByDescending(n => n == "9").ToArray());
        Assert.True(errors.Count == 0, string.Join("\n", errors));
    }
}
