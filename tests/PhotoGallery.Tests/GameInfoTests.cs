using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace PhotoGallery.Tests;

/// <summary>A gallery (or one game of a tournament) shows the game it is of: opponent, score and a note, plus the season's schedule link.</summary>
public class GameInfoTests(AppFactory app) : IClassFixture<AppFactory>
{
    [Theory]
    [InlineData(3, 1, "Won 3–1")]
    [InlineData(0, 2, "Lost 0–2")]
    [InlineData(1, 1, "Tied 1–1")]
    public void The_result_reads_from_our_side(int us, int them, string expected) =>
        Assert.Equal(expected, GalleryRules.ResultText(new GalleryRules.GameInfo("Lakeside", us, them)));

    [Fact]
    public void A_game_is_cleaned_and_a_lone_score_is_dropped()
    {
        Assert.Null(GalleryRules.CleanGame(new GalleryRules.GameInfo("  ", null, null, "")));
        var g = GalleryRules.CleanGame(new GalleryRules.GameInfo(" vs Lakeside United ", 2, null, " League "))!;
        Assert.Equal("Lakeside United", g.Opponent);
        Assert.Null(g.Us);
        Assert.Null(g.Them);
        Assert.Equal("League", g.Note);
        Assert.Null(GalleryRules.CleanGame(new GalleryRules.GameInfo(null, -1, 120)));
        Assert.Equal("vs Lakeside United · League", GalleryRules.GameLine(g));
        Assert.Equal("vs Ridge · Won 2–0", GalleryRules.GameLine(new GalleryRules.GameInfo("Ridge", 2, 0)));
        Assert.Equal("", GalleryRules.SaveGame(new GalleryRules.GameInfo()));
    }

    static JsonElement? Game(JsonElement e) => e.GetProperty("game").ValueKind == JsonValueKind.Null ? null : e.GetProperty("game");

    [Fact]
    public async Task Parents_see_the_game_on_the_gallery_the_home_page_search_and_the_link_preview()
    {
        var admin = await app.AdminAsync();
        var r = await admin.PostAsJsonAsync("/api/admin/galleries", new { title = "Saturday game", folder = app.NewFolder(2), visibility = 0 });
        var g = (await r.ReadAsync()).GetProperty("gallery");
        var id = g.GetProperty("id").GetInt32();
        var slug = g.GetProperty("slug").GetString()!;
        Assert.Null(Game(g));

        var put = await admin.PutAsJsonAsync($"/api/admin/galleries/{id}", new { game = new { opponent = "Lakeside Thunderbolts", us = 3, them = 1, note = "League" } });
        Assert.True(put.IsSuccessStatusCode);

        var anon = app.NewClient();
        var page = await (await anon.GetAsync($"/api/g/{slug}")).ReadAsync();
        var game = Game(page)!.Value;
        Assert.Equal("Lakeside Thunderbolts", game.GetProperty("opponent").GetString());
        Assert.Equal("Won 3–1", game.GetProperty("result").GetString());
        Assert.Equal("vs Lakeside Thunderbolts · Won 3–1 · League", game.GetProperty("line").GetString());

        var home = (await (await anon.GetAsync("/api/galleries")).ReadAsync()).EnumerateArray().First(x => x.GetProperty("slug").GetString() == slug);
        Assert.Equal("Won 3–1", Game(home)!.Value.GetProperty("result").GetString());

        // the opponent's name finds the gallery
        var found = (await (await anon.GetAsync("/api/search?q=thunderbolts")).ReadAsync()).GetProperty("galleries").EnumerateArray();
        Assert.Contains(found, x => x.GetProperty("slug").GetString() == slug);

        var html = await anon.GetStringAsync($"/g/{slug}");
        Assert.Contains("vs Lakeside Thunderbolts · Won 3–1 · League", System.Net.WebUtility.HtmlDecode(html));

        // emptying every box takes the game off
        await admin.PutAsJsonAsync($"/api/admin/galleries/{id}", new { game = new { opponent = "", note = "" } });
        Assert.Null(Game(await (await anon.GetAsync($"/api/g/{slug}")).ReadAsync()));
    }

    [Fact]
    public async Task Each_game_of_a_tournament_keeps_its_own_result()
    {
        var folder = "gt" + Guid.NewGuid().ToString("N")[..8];
        foreach (var sub in new[] { "Game_1", "Game_2" })
        {
            Directory.CreateDirectory(Path.Combine(app.Library, folder, sub));
            TestImages.Write(Path.Combine(app.Library, folder, sub, "a.jpg"), 400, 300, 80);
        }
        var admin = await app.AdminAsync();
        var g = (await (await admin.PostAsJsonAsync("/api/admin/galleries", new { title = "Cup weekend", folder, visibility = 0 })).ReadAsync()).GetProperty("gallery");
        var id = g.GetProperty("id").GetInt32();
        await admin.PutAsJsonAsync($"/api/admin/galleries/{id}", new
        {
            sections = new object[]
            {
                new { folder = "Game_1", title = "Game 1", game = new { opponent = "Ridge", us = 2, them = 0 } },
                new { folder = "Game_2", title = "Game 2", game = new { opponent = "Harbor", us = 1, them = 2, note = "Final" } },
            }
        });
        var page = await (await app.NewClient().GetAsync($"/api/g/{g.GetProperty("slug").GetString()}")).ReadAsync();
        var sections = page.GetProperty("sections").EnumerateArray().ToList();
        Assert.Equal("Won 2–0", sections[0].GetProperty("game").GetProperty("result").GetString());
        Assert.Equal("vs Harbor · Lost 1–2 · Final", sections[1].GetProperty("game").GetProperty("line").GetString());

        var list = (await (await admin.GetAsync("/api/admin/galleries")).ReadAsync()).EnumerateArray().First(x => x.GetProperty("id").GetInt32() == id);
        Assert.Equal("Harbor", list.GetProperty("sections")[1].GetProperty("game").GetProperty("opponent").GetString());
    }

    [Fact]
    public async Task A_team_season_schedule_link_shows_on_its_galleries()
    {
        var admin = await app.AdminAsync();
        var bad = await admin.PostAsJsonAsync("/api/admin/teams", new { name = "Sched FC", season = "Fall 2026", colors = "red", roster = "9", scheduleUrl = "javascript:alert(1)" });
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
        var team = await (await admin.PostAsJsonAsync("/api/admin/teams", new { name = "Sched FC", season = "Fall 2026", colors = "red", roster = "9", scheduleUrl = "https://league.example/sched-fc" })).ReadAsync();
        Assert.Equal("https://league.example/sched-fc", team.GetProperty("scheduleUrl").GetString());
        var teamId = team.GetProperty("id").GetInt32();

        var g = (await (await admin.PostAsJsonAsync("/api/admin/galleries", new { title = "Sched game", folder = app.NewFolder(1), visibility = 0 })).ReadAsync()).GetProperty("gallery");
        var slug = g.GetProperty("slug").GetString()!;
        var anon = app.NewClient();
        Assert.Equal(JsonValueKind.Null, (await (await anon.GetAsync($"/api/g/{slug}")).ReadAsync()).GetProperty("schedule").ValueKind);
        await admin.PutAsJsonAsync($"/api/admin/galleries/{g.GetProperty("id").GetInt32()}/team", new { teamId });
        Assert.Equal("https://league.example/sched-fc", (await (await anon.GetAsync($"/api/g/{slug}")).ReadAsync()).GetProperty("schedule").GetString());

        // a new season starts without last season's schedule
        var next = await (await admin.PostAsJsonAsync($"/api/admin/teams/{teamId}/copy", new { season = "Spring 2027" })).ReadAsync();
        Assert.Equal("", next.GetProperty("scheduleUrl").GetString());
    }
}
