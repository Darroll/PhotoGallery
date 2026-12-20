using Microsoft.Playwright;

namespace PhotoGallery.BrowserTests;

/// <summary>The full-screen slideshow, from a gallery and for a whole team from the home page.</summary>
public class SlideshowBrowserTests(LiveApp app) : IClassFixture<LiveApp>
{
    static async Task Shot(IPage page, string name)
    {
        var dir = Environment.GetEnvironmentVariable("PG_SHOTS");
        if (string.IsNullOrEmpty(dir)) return;
        await page.WaitForTimeoutAsync(1500);
        await page.ScreenshotAsync(new() { Path = Path.Combine(dir, name + ".png") });
    }

    [Fact]
    public async Task The_gallery_slideshow_plays_steps_pauses_and_closes()
    {
        var (slug, _, ids) = await app.TeamGalleryAsync("Slideshow game", ("a.jpg", "10"));
        var errors = new List<string>();
        var page = await app.DesktopAsync(errors);
        await page.GotoAsync($"/g/{slug}");
        await page.GetByRole(AriaRole.Button, new() { Name = "▶ Slideshow" }).ClickAsync();
        var show = page.Locator("#show");
        await Assertions.Expect(show).ToBeVisibleAsync();
        await Assertions.Expect(show.Locator(".show-count")).ToHaveTextAsync("1 / 4");
        await Assertions.Expect(show.Locator(".show-layer.on img")).ToHaveAttributeAsync("src", new System.Text.RegularExpressions.Regex($"/img/{ids["a.jpg"]}/view$"));
        await Assertions.Expect(show.Locator(".show-card-title")).ToHaveTextAsync("Slideshow game");
        await page.Mouse.MoveAsync(300, 300);
        await Shot(page, "gallery-show");

        await page.Keyboard.PressAsync("ArrowRight");
        await Assertions.Expect(show.Locator(".show-count")).ToHaveTextAsync("2 / 4");
        await page.Keyboard.PressAsync(" ");
        await Assertions.Expect(show.GetByRole(AriaRole.Button, new() { Name = "Play", Exact = true })).ToBeVisibleAsync();
        await page.Keyboard.PressAsync("ArrowLeft");
        await Assertions.Expect(show.Locator(".show-count")).ToHaveTextAsync("1 / 4");
        await page.Keyboard.PressAsync("Escape");
        await Assertions.Expect(show).ToHaveCountAsync(0);
        Assert.True(errors.Count == 0, string.Join("\n", errors));
    }

    [Fact]
    public async Task A_team_slideshow_plays_every_game_of_the_team_from_the_home_page()
    {
        var (_, _, _) = await app.TeamGalleryAsync("Team show game one");
        var (_, _, _) = await app.TeamGalleryAsync("Team show other team");   // a second team, so the home page has team chips
        var admin = await app.AdminAsync();
        var errors = new List<string>();
        var page = await app.DesktopAsync(errors);
        await page.GotoAsync("/");
        // the first gallery's team chip
        var card = page.Locator(".card", new() { HasText = "Team show game one" });
        await Assertions.Expect(card).ToBeVisibleAsync();
        var teams = page.Locator(".team-bar .team-chip");
        Assert.True(await teams.CountAsync() >= 2);
        for (var i = 0; i < await teams.CountAsync(); i++)
        {
            await teams.Nth(i).ClickAsync();
            if (await page.Locator(".card", new() { HasText = "Team show game one" }).CountAsync() == 1 && await page.Locator(".card").CountAsync() == 1) break;
        }
        await page.GetByRole(AriaRole.Button, new() { Name = "▶ Team slideshow" }).ClickAsync();
        var show = page.Locator("#show");
        await Assertions.Expect(show.Locator(".show-count")).ToHaveTextAsync("1 / 4");
        await Assertions.Expect(show.Locator(".show-card-title")).ToHaveTextAsync("Team show game one");
        await page.Mouse.MoveAsync(300, 300);
        await Shot(page, "team-show");
        await show.GetByRole(AriaRole.Button, new() { Name = "Close the slideshow" }).ClickAsync();
        await Assertions.Expect(show).ToHaveCountAsync(0);
        Assert.True(errors.Count == 0, string.Join("\n", errors));
    }
}
