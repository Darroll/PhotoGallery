using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace PhotoGallery.Tests;

/// <summary>
/// The app with face search "installed": model files exist (empty stand-ins, so the background scanner cannot run), and
/// tests put face prints straight into the database. That tests every rule without the real models.
/// </summary>
public class FaceFactory() : UserFactory(new() { ["FACE_MODELS_DIR"] = FakeModels() })
{
    static string FakeModels()
    {
        var dir = Path.Combine(Path.GetTempPath(), "pgfaces-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        File.WriteAllBytes(Path.Combine(dir, FaceEngine.DetectorFile), []);
        File.WriteAllBytes(Path.Combine(dir, FaceEngine.RecognizerFile), []);
        return dir;
    }
}

public class FaceSearchTests(FaceFactory app) : IClassFixture<FaceFactory>
{
    static readonly SemaphoreSlim Serial = new(1, 1);   // face search settings are site-wide

    /// <summary>A unit-length print pointing mostly along axis <paramref name="who"/>: same axis = same child, different axis = someone else.</summary>
    static float[] PrintOf(int who, float noise = 0.1f, int seed = 1)
    {
        var rnd = new Random(seed);
        var v = new float[FaceEngine.PrintLength];
        for (int i = 0; i < v.Length; i++) v[i] = (float)(rnd.NextDouble() - 0.5) * noise;
        v[who] += 1;
        return FaceEngine.Normalize(v);
    }

    /// <summary>Marks every photo as scanned and gives the listed photos one face each, of the given child.</summary>
    async Task<Dictionary<int, int>> FacesAsync(params (int Photo, int Who)[] faces)
    {
        return await app.WithDbAsync(async db =>
        {
            foreach (var id in await db.Photos.Where(p => !db.FaceScans.Any(f => f.PhotoId == p.Id)).Select(p => p.Id).ToListAsync())
                db.FaceScans.Add(new FaceScan { PhotoId = id });
            var made = new Dictionary<int, FacePrint>();
            var seed = 1;
            foreach (var (photo, who) in faces)
            {
                var f = new FacePrint { PhotoId = photo, X = .4f, Y = .3f, W = .1f, H = .15f, Score = .9f, Print = FaceEngine.ToBytes(PrintOf(who, seed: seed++)) };
                db.FacePrints.Add(f);
                made[photo] = f;
            }
            await db.SaveChangesAsync();
            return made.ToDictionary(x => x.Key, x => x.Value.Id);
        });
    }

    async Task<(int gid, string slug, int team, int[] photos)> TeamGalleryAsync(HttpClient admin, string title, int photos, int visibility = 0)
    {
        var r = await admin.PostAsJsonAsync("/api/admin/galleries", new { title, folder = app.NewFolder(photos), visibility });
        var g = (await r.ReadAsync()).GetProperty("gallery");
        var gid = g.GetProperty("id").GetInt32();
        var slug = g.GetProperty("slug").GetString()!;
        var team = (await (await admin.PostAsJsonAsync("/api/admin/teams", new { name = title + " FC", colors = "white shirts", roster = "10 Emma\n7 Ava" })).ReadAsync()).GetProperty("id").GetInt32();
        Assert.Equal(HttpStatusCode.NoContent, (await admin.PutAsJsonAsync($"/api/admin/galleries/{gid}/team", new { teamId = team })).StatusCode);
        return (gid, slug, team, await AppFactory.PhotoIdsAsync(admin, slug));
    }

    Task<int> PlayerAsync(int team, string number) => app.WithDbAsync(db => db.Players.Where(p => p.TeamId == team && p.Number == number).Select(p => p.Id).FirstAsync());

    static async Task<JsonElement> SettingsAsync(HttpClient admin, object body)
    {
        var r = await admin.PutAsJsonAsync("/api/admin/faces/settings", body);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return await r.ReadAsync();
    }

    static object Rules(bool enabled = true, string who = "linked", bool requireSignIn = true, int max = 1, bool tagged = true, bool change = false, bool agree = true) =>
        new { enabled, who, requireSignIn, maxChildren = max, requireTaggedPhoto = tagged, parentsCanChange = change, requireAgreement = agree, match = "normal", scope = "team", minFacePx = 28, logSearches = true };

    static async Task AgreeAsync(HttpClient c)
    {
        var v = (await (await c.GetAsync("/api/faces")).ReadAsync()).GetProperty("policy").GetProperty("version").GetString();
        Assert.Equal(HttpStatusCode.OK, (await c.PostAsJsonAsync("/api/faces/agree", new { version = v })).StatusCode);
    }

    static async Task<string?> ProblemAsync(HttpClient c) => (await (await c.GetAsync("/api/faces")).ReadAsync()).GetProperty("problem").GetString();

    [Fact]
    public async Task Off_by_default_and_with_the_strict_rules()
    {
        await Serial.WaitAsync();
        try
        {
            var fresh = new FaceSearchSettings().Sanitized();
            Assert.False(fresh.Enabled);
            Assert.Equal("linked", fresh.Who);
            Assert.True(fresh.RequireSignIn);
            Assert.Equal(1, fresh.MaxChildren);
            Assert.True(fresh.RequireTaggedPhoto);
            Assert.False(fresh.ParentsCanChange);
            Assert.True(fresh.RequireAgreement);
            // sign-in can only be dropped where no email is needed
            Assert.True(new FaceSearchSettings { Who = "linked", RequireSignIn = false }.Sanitized().RequireSignIn);
            Assert.False(new FaceSearchSettings { Who = "everyone", RequireSignIn = false }.Sanitized().RequireSignIn);
            Assert.Equal(10, new FaceSearchSettings { MaxChildren = 99 }.Sanitized().MaxChildren);

            var admin = await app.AdminAsync();
            await SettingsAsync(admin, Rules(enabled: false));
            Assert.Equal("off", await ProblemAsync(app.NewClient()));
            Assert.False((await (await app.AsUser("face-nobody", "nobody@example.test").GetAsync("/api/me")).ReadAsync()).GetProperty("faces").GetBoolean());
        }
        finally { Serial.Release(); }
    }

    [Fact]
    public async Task Only_a_linked_parent_finds_her_child_and_only_in_photos_they_can_open()
    {
        await Serial.WaitAsync();
        try
        {
            var admin = await app.AdminAsync();
            await SettingsAsync(admin, Rules());
            var (_, slug, team, photos) = await TeamGalleryAsync(admin, "Faces Cup " + Guid.NewGuid().ToString("N")[..5], 5);
            var emma = await PlayerAsync(team, "10");
            // a members-only gallery of the same team that this parent is not invited to
            var (pgid, pslug, _, privatePhotos) = await TeamGalleryAsync(admin, "Faces Private " + Guid.NewGuid().ToString("N")[..5], 1, visibility: 3);
            Assert.Equal(HttpStatusCode.NoContent, (await admin.PutAsJsonAsync($"/api/admin/galleries/{pgid}/team", new { teamId = team })).StatusCode);
            // photo 0 and 1: Emma (child 3); photo 2: Ava (child 5); photo 3: Emma, not tagged; private: Emma
            var faces = await FacesAsync((photos[0], 3), (photos[1], 3), (photos[2], 5), (photos[3], 3), (privatePhotos[0], 3));
            await admin.PostAsJsonAsync($"/api/admin/photos/{photos[0]}/players", new { add = new[] { "10" } });
            await admin.PostAsJsonAsync($"/api/admin/photos/{photos[2]}/players", new { add = new[] { "7" } });

            const string mail = "emma-mum@example.test";
            var parent = app.AsUser("face-parent-1", mail);
            var stranger = app.AsUser("face-stranger", "stranger@example.test");

            // signed-out and not-linked visitors are turned away
            Assert.Equal("signin", await ProblemAsync(app.NewClient()));
            Assert.Equal(HttpStatusCode.Unauthorized, (await app.NewClient().GetAsync("/api/faces/children/1/photos")).StatusCode);
            Assert.Equal("notparent", await ProblemAsync(parent));
            Assert.Equal("noemail", await ProblemAsync(app.AsUser("face-unverified", mail, verified: false)));

            var link = await admin.PostAsJsonAsync("/api/admin/faces/parents", new { email = "Emma-Mum@example.test", playerId = emma });
            Assert.Equal(HttpStatusCode.OK, link.StatusCode);
            // one child per sign-in: a second child is refused
            Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsJsonAsync("/api/admin/faces/parents", new { email = mail, playerId = await PlayerAsync(team, "7") })).StatusCode);
            Assert.Equal("notparent", await ProblemAsync(stranger));
            Assert.True((await (await parent.GetAsync("/api/me")).ReadAsync()).GetProperty("faces").GetBoolean());

            // the policy comes first
            var d = await (await parent.GetAsync("/api/faces")).ReadAsync();
            Assert.False(d.GetProperty("agreed").GetBoolean());
            var childId = d.GetProperty("children")[0].GetProperty("id").GetInt32();
            Assert.Equal(HttpStatusCode.Forbidden, (await parent.GetAsync($"/api/faces/children/{childId}/pick")).StatusCode);
            Assert.Equal(HttpStatusCode.Conflict, (await parent.PostAsJsonAsync("/api/faces/agree", new { version = "old" })).StatusCode);
            await AgreeAsync(parent);
            d = await (await parent.GetAsync("/api/faces")).ReadAsync();
            Assert.True(d.GetProperty("agreed").GetBoolean());
            Assert.Single(d.GetProperty("children").EnumerateArray());

            // her face can only be picked in photos tagged with her
            var pick = await (await parent.GetAsync($"/api/faces/children/{childId}/pick")).ReadAsync();
            Assert.True(pick.GetProperty("tagged").GetBoolean());
            Assert.Equal(new[] { photos[0] }, pick.GetProperty("photos").EnumerateArray().Select(p => p.GetProperty("id").GetInt32()).ToArray());
            Assert.Equal(HttpStatusCode.BadRequest, (await parent.PostAsJsonAsync($"/api/faces/children/{childId}/pick", new { faceIds = new[] { faces[photos[3]] } })).StatusCode);
            Assert.Equal(HttpStatusCode.BadRequest, (await parent.PostAsJsonAsync($"/api/faces/children/{childId}/pick", new { faceIds = new[] { faces[photos[2]] } })).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await parent.PostAsJsonAsync($"/api/faces/children/{childId}/pick", new { faceIds = new[] { faces[photos[0]] } })).StatusCode);
            // and not changed afterwards without the admin
            Assert.Equal(HttpStatusCode.BadRequest, (await parent.PostAsJsonAsync($"/api/faces/children/{childId}/pick", new { faceIds = new[] { faces[photos[0]] } })).StatusCode);
            Assert.Equal(HttpStatusCode.BadRequest, (await parent.DeleteAsync($"/api/faces/children/{childId}")).StatusCode);
            // a stranger cannot read someone else's child
            Assert.Equal(HttpStatusCode.Forbidden, (await stranger.GetAsync($"/api/faces/children/{childId}/photos")).StatusCode);

            // her photos: tagged or not, never Ava's, never the gallery the parent is not invited to
            var res = await (await parent.GetAsync($"/api/faces/children/{childId}/photos")).ReadAsync();
            var found = res.GetProperty("galleries").EnumerateArray().SelectMany(g => g.GetProperty("photos").EnumerateArray().Select(p => p.GetProperty("id").GetInt32())).OrderBy(x => x).ToArray();
            Assert.Equal(new[] { photos[0], photos[1], photos[3] }.OrderBy(x => x).ToArray(), found);
            Assert.DoesNotContain(res.GetProperty("galleries").EnumerateArray(), g => g.GetProperty("slug").GetString() == pslug);

            // invited now, the private gallery's photo shows up too
            Assert.Equal(HttpStatusCode.OK, (await admin.PutAsJsonAsync($"/api/admin/galleries/{pgid}/people", new { emails = new[] { mail } })).StatusCode);
            res = await (await parent.GetAsync($"/api/faces/children/{childId}/photos")).ReadAsync();
            Assert.Contains(res.GetProperty("galleries").EnumerateArray(), g => g.GetProperty("slug").GetString() == pslug);

            // the admin sees and can reset; the log has the steps
            var ad = await (await admin.GetAsync("/api/admin/faces")).ReadAsync();
            var row = ad.GetProperty("children").EnumerateArray().Single(c => c.GetProperty("id").GetInt32() == childId);
            Assert.Equal(1, row.GetProperty("picks").GetInt32());
            var log = await (await admin.GetAsync("/api/admin/faces/log")).ReadAsync();
            Assert.Contains(log.EnumerateArray(), e => e.GetProperty("action").GetString() == "search" && e.GetProperty("email").GetString() == mail);
            Assert.Equal(HttpStatusCode.OK, (await admin.DeleteAsync($"/api/admin/faces/children/{childId}")).StatusCode);
            d = await (await parent.GetAsync("/api/faces")).ReadAsync();
            Assert.Equal(0, d.GetProperty("children")[0].GetProperty("picks").GetInt32());

            // unlinking takes it away
            var linkId = (await link.ReadAsync()).GetProperty("id").GetInt32();
            Assert.Equal(HttpStatusCode.OK, (await admin.DeleteAsync($"/api/admin/faces/parents/{linkId}")).StatusCode);
            Assert.Equal("notparent", await ProblemAsync(parent));
        }
        finally { Serial.Release(); }
    }

    [Fact]
    public async Task Turning_it_off_deletes_every_face_print_and_picked_face()
    {
        await Serial.WaitAsync();
        try
        {
            var admin = await app.AdminAsync();
            await SettingsAsync(admin, Rules(who: "everyone", tagged: false, agree: false));
            var (_, _, _, photos) = await TeamGalleryAsync(admin, "Faces Off " + Guid.NewGuid().ToString("N")[..5], 1);
            var faces = await FacesAsync((photos[0], 9));
            var parent = app.AsUser("face-off-parent", "off@example.test");
            var child = await (await parent.PostAsJsonAsync("/api/faces/children", new { label = "Kid" })).ReadAsync();
            Assert.Equal(HttpStatusCode.OK, (await parent.PostAsJsonAsync($"/api/faces/children/{child.GetProperty("id").GetInt32()}/pick", new { faceIds = new[] { faces[photos[0]] } })).StatusCode);

            var off = await SettingsAsync(admin, Rules(enabled: false, who: "everyone"));
            Assert.True(off.GetProperty("deleted").GetProperty("prints").GetInt32() >= 1);
            Assert.Equal(0, await app.WithDbAsync(db => db.FacePrints.CountAsync()));
            Assert.Equal(0, await app.WithDbAsync(db => db.FaceChildren.CountAsync()));
            Assert.Equal(0, await app.WithDbAsync(db => db.FaceScans.CountAsync()));
        }
        finally { Serial.Release(); }
    }

    [Fact]
    public async Task Parents_lists_and_open_modes_keep_the_per_sign_in_limit()
    {
        await Serial.WaitAsync();
        try
        {
            var admin = await app.AdminAsync();
            var (_, _, team, photos) = await TeamGalleryAsync(admin, "Faces Lists " + Guid.NewGuid().ToString("N")[..5], 2);
            const string mail = "list-parent@example.test";
            var group = (await (await admin.PostAsJsonAsync("/api/admin/groups", new { name = "Parents " + Guid.NewGuid().ToString("N")[..5], emails = new[] { mail } })).ReadAsync()).GetProperty("id").GetInt32();
            await app.WithDbAsync(async db => { (await db.Teams.FirstAsync(t => t.Id == team)).MailGroupId = group; return await db.SaveChangesAsync(); });

            await SettingsAsync(admin, Rules(who: "parents", agree: false));
            var parent = app.AsUser("face-list-parent", mail);
            Assert.Equal("notparent", await ProblemAsync(app.AsUser("face-list-other", "other@example.test")));
            var d = await (await parent.GetAsync("/api/faces")).ReadAsync();
            var choices = d.GetProperty("choices").EnumerateArray().Select(c => c.GetProperty("playerId").GetInt32()).ToList();
            Assert.Equal(2, choices.Count);
            // a player from a team whose parents' list they are not on is refused
            var (_, _, otherTeam, _) = await TeamGalleryAsync(admin, "Faces Elsewhere " + Guid.NewGuid().ToString("N")[..5], 1);
            Assert.Equal(HttpStatusCode.BadRequest, (await parent.PostAsJsonAsync("/api/faces/children", new { playerId = await PlayerAsync(otherTeam, "10") })).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await parent.PostAsJsonAsync("/api/faces/children", new { playerId = choices[0] })).StatusCode);
            Assert.Equal(HttpStatusCode.BadRequest, (await parent.PostAsJsonAsync("/api/faces/children", new { playerId = choices[1] })).StatusCode);
            Assert.Empty((await (await parent.GetAsync("/api/faces")).ReadAsync()).GetProperty("choices").EnumerateArray());

            // without sign-in, in the open mode, a browser is one "login"
            await SettingsAsync(admin, Rules(who: "everyone", requireSignIn: false, tagged: false, agree: false));
            var guest = app.NewClient();
            Assert.Null(await ProblemAsync(guest));
            Assert.Equal(HttpStatusCode.OK, (await guest.PostAsJsonAsync("/api/faces/children", new { label = "My girl" })).StatusCode);
            Assert.Equal(HttpStatusCode.BadRequest, (await guest.PostAsJsonAsync("/api/faces/children", new { label = "Another" })).StatusCode);
        }
        finally { Serial.Release(); }
    }

    [Fact]
    public async Task Unlisted_galleries_are_never_searched()
    {
        await Serial.WaitAsync();
        try
        {
            var admin = await app.AdminAsync();
            await SettingsAsync(admin, Rules(who: "everyone", tagged: false, agree: false, change: true));
            var (_, _, _, open) = await TeamGalleryAsync(admin, "Faces Listed " + Guid.NewGuid().ToString("N")[..5], 1);
            var (_, hiddenSlug, _, hidden) = await TeamGalleryAsync(admin, "Faces Unlisted " + Guid.NewGuid().ToString("N")[..5], 1, visibility: 1);
            var faces = await FacesAsync((open[0], 20), (hidden[0], 20));
            var parent = app.AsUser("face-unlisted", "unlisted@example.test");
            var child = (await (await parent.PostAsJsonAsync("/api/faces/children", new { label = "Kid" })).ReadAsync()).GetProperty("id").GetInt32();
            // not offered to pick in, and not in the results
            Assert.Equal(HttpStatusCode.BadRequest, (await parent.PostAsJsonAsync($"/api/faces/children/{child}/pick", new { faceIds = new[] { faces[hidden[0]] } })).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await parent.PostAsJsonAsync($"/api/faces/children/{child}/pick", new { faceIds = new[] { faces[open[0]] } })).StatusCode);
            var res = await (await parent.GetAsync($"/api/faces/children/{child}/photos")).ReadAsync();
            Assert.DoesNotContain(res.GetProperty("galleries").EnumerateArray(), g => g.GetProperty("slug").GetString() == hiddenSlug);
            Assert.Equal(1, res.GetProperty("count").GetInt32());
            // with "parents can change" on, they can remove the child
            Assert.Equal(HttpStatusCode.OK, (await parent.DeleteAsync($"/api/faces/children/{child}")).StatusCode);
        }
        finally { Serial.Release(); }
    }
}

public class FaceEngineMathTests
{
    [Fact]
    public void The_template_aligns_onto_itself()
    {
        var (a, b, tx, ty) = FaceEngine.SimilarityTransform(FaceEngine.Template, FaceEngine.Template);
        Assert.Equal(1, a, 5); Assert.Equal(0, b, 5); Assert.Equal(0, tx, 4); Assert.Equal(0, ty, 4);
    }

    [Fact]
    public void A_face_twice_as_big_and_shifted_is_scaled_back()
    {
        var src = FaceEngine.Template.Select((v, i) => v * 2 + (i % 2 == 0 ? 100 : 50)).ToArray();
        var (a, b, tx, ty) = FaceEngine.SimilarityTransform(src, FaceEngine.Template);
        Assert.Equal(0.5, a, 5); Assert.Equal(0, b, 5); Assert.Equal(-50, tx, 3); Assert.Equal(-25, ty, 3);
    }

    [Fact]
    public void Overlapping_boxes_keep_the_surest()
    {
        var f = (float x, float s) => new FoundFace(x, 0, 10, 10, s, new float[10], []);
        var kept = FaceEngine.Nms([f(0, .7f), f(1, .9f), f(50, .8f)], 0.3f, 10);
        Assert.Equal(new[] { .9f, .8f }, kept.Select(k => k.Score).ToArray());
    }

    [Fact]
    public void Decode_reads_one_face_at_its_cell()
    {
        // 32 x 32 input: stride 8 has 4 x 4 cells; put a sure face at row 1, column 2
        var o = new Dictionary<string, float[]>();
        foreach (var s in FaceEngine.Strides)
        {
            var n = (32 / s) * (32 / s);
            o[$"cls_{s}"] = new float[n]; o[$"obj_{s}"] = new float[n]; o[$"bbox_{s}"] = new float[n * 4]; o[$"kps_{s}"] = new float[n * 10];
        }
        var i = 1 * 4 + 2;
        o["cls_8"][i] = 1; o["obj_8"][i] = 0.81f;
        o["bbox_8"][i * 4] = 0.5f; o["bbox_8"][i * 4 + 1] = 0.5f;   // centre = (2.5 * 8, 1.5 * 8), size exp(0) * 8
        var faces = FaceEngine.Decode(o, 32, 32, 0.6f);
        var face = Assert.Single(faces);
        Assert.Equal(0.9f, face.Score, 3);
        Assert.Equal(16, face.X, 3); Assert.Equal(8, face.Y, 3); Assert.Equal(8, face.W, 3);
        Assert.Equal(16, face.Landmarks[0], 3); Assert.Equal(8, face.Landmarks[1], 3);
    }

    [Fact]
    public void Prints_survive_the_database_round_trip()
    {
        var v = FaceEngine.Normalize(Enumerable.Range(0, 128).Select(i => (float)Math.Sin(i)).ToArray());
        Assert.Equal(v, FaceEngine.FromBytes(FaceEngine.ToBytes(v)));
        Assert.Equal(1f, FaceEngine.Similarity(v, v), 4);
    }
}
