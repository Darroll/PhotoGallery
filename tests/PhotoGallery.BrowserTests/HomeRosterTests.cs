using System.Net;
using System.Net.Http.Json;
using Microsoft.Playwright;
using PhotoGallery.Tests;

namespace PhotoGallery.BrowserTests;

/// <summary>The home page groups galleries by roster (a team's season), and the parent how-to.</summary>
public class HomeRosterTests(LiveApp app) : IClassFixture<LiveApp>
{
    static async Task Shot(IPage page, string name)
    {
        var dir = Environment.GetEnvironmentVariable("PG_SHOTS");
        if (string.IsNullOrEmpty(dir)) return;
        await page.WaitForTimeoutAsync(800);
        await page.ScreenshotAsync(new() { Path = Path.Combine(dir, name + ".png"), FullPage = true });
    }

    async Task<string> RosterGalleryAsync(string title, string team, string season)
    {
        var admin = await app.AdminAsync();
        var slug = await AppFactory.GalleryAsync(admin, title, app.NewFolder(2));
        var gid = (await (await admin.GetAsync($"/api/g/{slug}")).ReadAsync()).GetProperty("id").GetInt32();
        var t = await (await admin.PostAsJsonAsync("/api/admin/teams", new { name = team, season, colors = "white shirts", roster = "10 Emma", tagWithNames = false })).ReadAsync();
        Assert.Equal(HttpStatusCode.NoContent, (await admin.PutAsJsonAsync($"/api/admin/galleries/{gid}/team", new { teamId = t.GetProperty("id").GetInt32() })).StatusCode);
        return slug;
    }

    [Fact]
    public async Task Two_rosters_of_the_same_season_get_their_own_headings()
    {
        var id = Guid.NewGuid().ToString("N")[..5];
        var season = "S" + id;
        await RosterGalleryAsync("High school game " + id, "Varsity " + id + " " + season, season);
        await RosterGalleryAsync("Club game " + id, "Club " + id, season);
        var errors = new List<string>();
        var page = await app.DesktopAsync(errors);
        await page.GotoAsync("/");
        // the team's name already has the season in it, so it is not said twice; the club's heading adds it
        var varsity = page.Locator("details.season", new() { Has = page.Locator(".season-name", new() { HasTextString = $"Varsity {id} {season}" }) });
        var club = page.Locator("details.season", new() { Has = page.Locator(".season-name", new() { HasTextString = $"Club {id} · {season}" }) });
        await Assertions.Expect(varsity).ToHaveCountAsync(1);
        await Assertions.Expect(club).ToHaveCountAsync(1);
        await Assertions.Expect(varsity.Locator(".season-name")).ToHaveTextAsync($"Varsity {id} {season}");
        await Assertions.Expect(varsity.Locator(".card")).ToHaveCountAsync(1);
        await Assertions.Expect(club.Locator(".card", new() { HasText = "Club game " + id })).ToBeVisibleAsync();
        await Shot(page, "home-rosters");

        // picking one team: its headings are just its seasons
        await page.Locator(".team-bar .team-chip", new() { HasText = "Club " + id }).ClickAsync();
        await Assertions.Expect(page.Locator(".card")).ToHaveCountAsync(1);
        await Assertions.Expect(page.Locator(".season-head")).ToContainTextAsync(season);
        await Assertions.Expect(page.Locator(".season-head")).Not.ToContainTextAsync("Club");
        await page.Locator(".team-bar .team-chip", new() { HasText = "Club " + id }).ClickAsync();   // back to every team
        Assert.True(errors.Count == 0, string.Join("\n", errors));
    }

    [Fact]
    public async Task The_parent_how_to_is_in_the_footer_and_in_the_help()
    {
        var (slug, _, _) = await app.TeamGalleryAsync("How-to game " + Guid.NewGuid().ToString("N")[..6], ("a.jpg", "10"));
        var errors = new List<string>();
        var page = await app.PhoneAsync(errors);
        await page.GotoAsync("/");
        await page.Locator("#foot").GetByRole(AriaRole.Link, new() { Name = "How to" }).ClickAsync();
        await Assertions.Expect(page).ToHaveURLAsync(new System.Text.RegularExpressions.Regex("/how-to$"));
        await Assertions.Expect(page.Locator("h1")).ToHaveTextAsync("How to use this site");
        await Assertions.Expect(page.Locator(".howto-step")).ToHaveCountAsync(4);
        await Shot(page, "how-to-phone");

        // with help on, the gallery page starts with the three steps and a link to the guide
        await page.GotoAsync($"/g/{slug}");
        await page.Locator("header#top .help-toggle").ClickAsync();
        var note = page.Locator(".help-note", new() { HasText = "New here? Three steps." });
        await Assertions.Expect(note).ToBeVisibleAsync();
        await Shot(page, "gallery-howto-help");
        await note.GetByRole(AriaRole.Link, new() { Name = "Read the parent how-to" }).ClickAsync();
        await Assertions.Expect(page.Locator("h1")).ToHaveTextAsync("How to use this site");
        await page.Locator("header#top .help-toggle").ClickAsync();   // leave help off for the other tests
        Assert.True(errors.Count == 0, string.Join("\n", errors));
    }
}
