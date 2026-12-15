using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace PhotoGallery.Tests;

/// <summary>A player's photo page: every photo of one girl in public galleries, across her teams and seasons, by a secret link.</summary>
public class PlayerPageTests(AppFactory app) : IClassFixture<AppFactory>
{
    async Task<int> TeamAsync(HttpClient admin, string name, string roster, bool names = false) =>
        (await (await admin.PostAsJsonAsync("/api/admin/teams", new { name, colors = "white shirts, blue numbers", roster, tagWithNames = names })).ReadAsync()).GetProperty("id").GetInt32();

    async Task<(int gid, string slug, int[] photos)> GalleryAsync(HttpClient admin, string title, int teamId, int photos, int visibility = 0)
    {
        var r = await admin.PostAsJsonAsync("/api/admin/galleries", new { title, folder = app.NewFolder(photos), visibility });
        var g = (await r.ReadAsync()).GetProperty("gallery");
        var gid = g.GetProperty("id").GetInt32();
        var slug = g.GetProperty("slug").GetString()!;
        Assert.Equal(HttpStatusCode.NoContent, (await admin.PutAsJsonAsync($"/api/admin/galleries/{gid}/team", new { teamId })).StatusCode);
        return (gid, slug, await AppFactory.PhotoIdsAsync(admin, slug));
    }

    static Task Tag(HttpClient admin, int photo, params string[] numbers) => admin.PostAsJsonAsync($"/api/admin/photos/{photo}/players", new { add = numbers });

    static string TokenOf(JsonElement link) => link.GetProperty("path").GetString()!.Split('/').Last();

    static IEnumerable<int> PhotoIds(JsonElement page) =>
        page.GetProperty("seasons").EnumerateArray().SelectMany(s => s.GetProperty("games").EnumerateArray()).SelectMany(g => g.GetProperty("photos").EnumerateArray()).Select(p => p.GetProperty("id").GetInt32());

    [Fact]
    public async Task The_page_shows_her_public_photos_on_every_team_and_nothing_private()
    {
        var admin = await app.AdminAsync();
        var alpha = await TeamAsync(admin, "PP Alpha", "42 Reagan\n7 Ava");
        var beta = await TeamAsync(admin, "PP Beta", "11 Reagan");
        var gamma = await TeamAsync(admin, "PP Gamma", "42");   // another girl wearing 42

        var pub = await GalleryAsync(admin, "PP Alpha game", alpha, 3);
        var expired = await GalleryAsync(admin, "PP Alpha old", alpha, 1);
        var unlisted = await GalleryAsync(admin, "PP Alpha hidden", alpha, 1, visibility: 1);
        var locked = await GalleryAsync(admin, "PP Beta locked", beta, 1, visibility: 2);
        var betaPub = await GalleryAsync(admin, "PP Beta game", beta, 2);
        var other = await GalleryAsync(admin, "PP Gamma game", gamma, 1);
        await app.WithDbAsync(async db => { var g = await db.Galleries.FirstAsync(x => x.Id == expired.gid); g.ExpiresAt = DateTime.UtcNow.AddDays(-1); await db.SaveChangesAsync(); return 0; });

        await Tag(admin, pub.photos[0], "42");
        await Tag(admin, pub.photos[1], "42");
        await Tag(admin, pub.photos[2], "7");
        await Tag(admin, expired.photos[0], "42");
        await Tag(admin, unlisted.photos[0], "42");
        await Tag(admin, locked.photos[0], "11");
        await Tag(admin, betaPub.photos[0], "11");
        await Tag(admin, other.photos[0], "42");

        // a visitor of the public gallery gets the link from her chip
        var visitor = app.NewClient();
        var link = await (await visitor.GetAsync($"/api/g/{pub.slug}/player-page?tag={Uri.EscapeDataString("PP Alpha 42")}")).ReadAsync();
        Assert.Equal(3, link.GetProperty("count").GetInt32());
        var token = TokenOf(link);
        Assert.True(token.Length >= 20);

        var r = await visitor.GetAsync($"/api/player/{token}");
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        var json = await r.Content.ReadAsStringAsync();
        var page = JsonDocument.Parse(json).RootElement;
        // her two public photos on Alpha and her public one on Beta; never the expired, unlisted or password gallery, nor Gamma's #42
        Assert.Equal(new[] { pub.photos[0], pub.photos[1], betaPub.photos[0] }.OrderBy(x => x), PhotoIds(page).OrderBy(x => x));
        Assert.Equal(3, page.GetProperty("count").GetInt32());
        // her numbers, newest game first (Beta was played last)
        Assert.Equal("#11 and #42", page.GetProperty("label").GetString());
        Assert.DoesNotContain("Reagan", json);   // names stay off: neither team puts names in tags
        Assert.DoesNotContain("PP Alpha old", json);
        Assert.DoesNotContain("PP Alpha hidden", json);
        Assert.DoesNotContain("PP Beta locked", json);
        Assert.DoesNotContain("PP Gamma", json);

        // the Beta chip leads to the same girl's page (one link for her)
        var fromBeta = await (await visitor.GetAsync($"/api/g/{betaPub.slug}/player-page?tag={Uri.EscapeDataString("PP Beta 11")}")).ReadAsync();
        Assert.Equal(token, TokenOf(fromBeta));

        // a gallery the visitor cannot open does not hand out links, and a player without public photos has no page
        Assert.Equal(HttpStatusCode.NotFound, (await visitor.GetAsync($"/api/g/{locked.slug}/player-page?tag={Uri.EscapeDataString("PP Beta 11")}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await visitor.GetAsync($"/api/g/{pub.slug}/player-page?tag={Uri.EscapeDataString("PP Alpha 99")}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await visitor.GetAsync($"/api/player/not-a-real-token")).StatusCode);

        // the shared link previews her newest public photo, with no private gallery named
        var html = await (await visitor.GetAsync($"/player/{token}")).Content.ReadAsStringAsync();
        Assert.Contains("Photos of #11 and #42", html);
        Assert.Contains("3 photos from 2 games", html);
    }

    [Fact]
    public async Task The_admin_turns_a_page_off_and_gives_it_a_new_link()
    {
        var admin = await app.AdminAsync();
        var team = await TeamAsync(admin, "PP Delta", "5 Mia", names: true);
        var g = await GalleryAsync(admin, "PP Delta game", team, 2);
        await Tag(admin, g.photos[0], "5");
        var visitor = app.NewClient();
        var tag = Uri.EscapeDataString("Mia 5");
        var token = TokenOf(await (await visitor.GetAsync($"/api/g/{g.slug}/player-page?tag={tag}")).ReadAsync());
        // her name shows here: the team puts names in tags
        Assert.Equal("Mia", (await (await visitor.GetAsync($"/api/player/{token}")).ReadAsync()).GetProperty("label").GetString());

        var playerId = await app.WithDbAsync(db => db.Players.Where(p => p.Number == "5" && p.TeamId == team).Select(p => p.Id).FirstAsync());
        var info = await (await admin.GetAsync($"/api/admin/players/{playerId}/page")).ReadAsync();
        Assert.False(info.GetProperty("off").GetBoolean());
        Assert.Equal(1, info.GetProperty("count").GetInt32());
        Assert.Equal(token, TokenOf(info));

        Assert.Equal(HttpStatusCode.OK, (await admin.PutAsJsonAsync($"/api/admin/players/{playerId}/page", new { off = true })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await visitor.GetAsync($"/api/player/{token}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await visitor.GetAsync($"/api/g/{g.slug}/player-page?tag={tag}")).StatusCode);
        Assert.DoesNotContain("Mia", await (await visitor.GetAsync($"/player/{token}")).Content.ReadAsStringAsync());

        Assert.Equal(HttpStatusCode.OK, (await admin.PutAsJsonAsync($"/api/admin/players/{playerId}/page", new { off = false })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await visitor.GetAsync($"/api/player/{token}")).StatusCode);

        var fresh = TokenOf(await (await admin.PostAsJsonAsync($"/api/admin/players/{playerId}/page/new-link", new { })).ReadAsync());
        Assert.NotEqual(token, fresh);
        Assert.Equal(HttpStatusCode.NotFound, (await visitor.GetAsync($"/api/player/{token}")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await visitor.GetAsync($"/api/player/{fresh}")).StatusCode);

        // only the admin manages pages
        Assert.NotEqual(HttpStatusCode.OK, (await visitor.PutAsJsonAsync($"/api/admin/players/{playerId}/page", new { off = true })).StatusCode);
    }
}
