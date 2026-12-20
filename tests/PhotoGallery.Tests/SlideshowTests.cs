using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace PhotoGallery.Tests;

/// <summary>The team slideshow: the curated photos of a team's public games, oldest game first, all seasons or one.</summary>
public class SlideshowTests(AppFactory app) : IClassFixture<AppFactory>
{
    async Task<int> TeamAsync(HttpClient admin, string name) =>
        (await (await admin.PostAsJsonAsync("/api/admin/teams", new { name, colors = "red", roster = "10" })).ReadAsync()).GetProperty("id").GetInt32();

    async Task<(int gid, int[] photos)> GalleryAsync(HttpClient admin, string title, int teamId, int photos, DateTime date, string season = "", int visibility = 0)
    {
        var r = await admin.PostAsJsonAsync("/api/admin/galleries", new { title, folder = app.NewFolder(photos), visibility });
        var g = (await r.ReadAsync()).GetProperty("gallery");
        var gid = g.GetProperty("id").GetInt32();
        Assert.Equal(HttpStatusCode.NoContent, (await admin.PutAsJsonAsync($"/api/admin/galleries/{gid}/team", new { teamId })).StatusCode);
        await app.WithDbAsync(async db => { var x = await db.Galleries.FirstAsync(y => y.Id == gid); x.EventDate = date; x.Season = season; await db.SaveChangesAsync(); return 0; });
        return (gid, await AppFactory.PhotoIdsAsync(admin, g.GetProperty("slug").GetString()!));
    }

    static int[] Ids(JsonElement show) => show.GetProperty("photos").EnumerateArray().Select(p => p.GetProperty("id").GetInt32()).ToArray();

    [Fact]
    public async Task It_plays_the_public_games_of_the_team_oldest_first_and_one_season_on_its_own()
    {
        var admin = await app.AdminAsync();
        var team = await TeamAsync(admin, "SS Comets");
        var other = await TeamAsync(admin, "SS Rockets");
        var late = await GalleryAsync(admin, "SS late game", team, 2, new DateTime(2026, 10, 20), "Fall 2026");
        var early = await GalleryAsync(admin, "SS early game", team, 1, new DateTime(2026, 4, 2), "Spring 2026");
        var hidden = await GalleryAsync(admin, "SS hidden game", team, 1, new DateTime(2026, 10, 1), "Fall 2026", visibility: 1);
        var gone = await GalleryAsync(admin, "SS old game", team, 1, new DateTime(2026, 9, 1), "Fall 2026");
        await GalleryAsync(admin, "SS rockets game", other, 1, new DateTime(2026, 10, 2), "Fall 2026");
        await app.WithDbAsync(async db => { var g = await db.Galleries.FirstAsync(x => x.Id == gone.gid); g.ExpiresAt = DateTime.UtcNow.AddDays(-1); await db.SaveChangesAsync(); return 0; });

        var visitor = app.NewClient();
        var r = await visitor.GetAsync("/api/slideshow/team?name=ss%20comets");
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        var json = await r.Content.ReadAsStringAsync();
        var show = JsonDocument.Parse(json).RootElement;
        Assert.Equal("SS Comets", show.GetProperty("team").GetString());
        // the spring game first, then the fall one; never the unlisted, the expired or another team's game
        Assert.Equal(early.photos.Concat(late.photos).ToArray(), Ids(show));
        Assert.Equal(new[] { "SS early game", "SS late game" }, show.GetProperty("games").EnumerateArray().Select(g => g.GetProperty("title").GetString()).ToArray());
        Assert.DoesNotContain("SS hidden", json);
        Assert.DoesNotContain("SS old", json);
        Assert.DoesNotContain("rockets", json);

        // one season
        var fall = await (await visitor.GetAsync("/api/slideshow/team?name=SS%20Comets&season=fall%202026")).ReadAsync();
        Assert.Equal(late.photos.ToArray(), Ids(fall));

        // the admin gets the same list: a show on a shared screen never puts up a private gallery
        var asAdmin = await (await admin.GetAsync("/api/slideshow/team?name=SS%20Comets")).ReadAsync();
        Assert.Equal(Ids(show), Ids(asAdmin));

        Assert.Equal(HttpStatusCode.NotFound, (await visitor.GetAsync("/api/slideshow/team?name=Nobody")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await visitor.GetAsync("/api/slideshow/team")).StatusCode);
    }

    [Fact]
    public async Task Unapproved_photos_and_a_cover_shown_only_as_the_cover_stay_out()
    {
        var admin = await app.AdminAsync();
        var team = await TeamAsync(admin, "SS Meteors");
        var g = await GalleryAsync(admin, "SS meteors game", team, 3, new DateTime(2026, 10, 5));
        await app.WithDbAsync(async db =>
        {
            var p = await db.Photos.FirstAsync(x => x.Id == g.photos[0]); p.Approved = false;
            var x = await db.Galleries.FirstAsync(y => y.Id == g.gid); x.CoverPhotoId = g.photos[1]; x.CoverMode = CoverMode.CoverOnly;
            await db.SaveChangesAsync(); return 0;
        });
        var show = await (await app.NewClient().GetAsync("/api/slideshow/team?name=SS%20Meteors")).ReadAsync();
        Assert.Equal(new[] { g.photos[2] }, Ids(show));
    }
}
