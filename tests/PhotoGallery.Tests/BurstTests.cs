using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using NetVips;

namespace PhotoGallery.Tests;

/// <summary>
/// The burst culler: shots taken a moment apart that look nearly the same are grouped, the sharpest is kept, and the
/// rest can be set aside (hidden from visitors, files untouched) and brought back.
/// </summary>
public class BurstTests(AppFactory app) : IClassFixture<AppFactory>
{
    static readonly DateTime T0 = BurstImages.T0;
    static void Shot(string path, double blur, bool rising = false, DateTime? at = null) => BurstImages.Shot(path, blur, rising, at);

    string BurstFolder() => BurstImages.Folder(app.Library);

    async Task<HttpClient> FreshSettingsAsync(object? change = null)
    {
        var admin = await app.AdminAsync();
        var body = change ?? new { enabled = true, gapSeconds = 2, similarity = "normal", pick = "sharpest", keep = 1, autoSetAside = false, protectLiked = true };
        Assert.Equal(HttpStatusCode.OK, (await admin.PutAsJsonAsync("/api/admin/settings/bursts", body)).StatusCode);
        return admin;
    }

    async Task<(int id, string slug, Dictionary<string, int> ids)> GalleryAsync(HttpClient admin, string folder)
    {
        var r = await admin.PostAsJsonAsync("/api/admin/galleries", new { title = "Bursts " + folder, folder, visibility = 0 });
        var g = (await r.ReadAsync()).GetProperty("gallery");
        var id = g.GetProperty("id").GetInt32();
        var ids = await app.WithDbAsync(db => db.Photos.Where(p => p.GalleryId == id).ToDictionaryAsync(p => p.Name, p => p.Id));
        return (id, g.GetProperty("slug").GetString()!, ids);
    }

    static async Task<string[]> VisibleNamesAsync(HttpClient c, string slug) =>
        (await (await c.GetAsync($"/api/g/{slug}")).ReadAsync()).GetProperty("photos").EnumerateArray().Select(p => p.GetProperty("name").GetString()!).OrderBy(n => n).ToArray();

    [Fact]
    public async Task Near_identical_shots_a_moment_apart_form_one_burst_and_the_sharpest_is_suggested()
    {
        var admin = await FreshSettingsAsync();
        var (id, _, ids) = await GalleryAsync(admin, BurstFolder());
        var d = await (await admin.GetAsync($"/api/admin/galleries/{id}/bursts")).ReadAsync();
        var bursts = d.GetProperty("bursts").EnumerateArray().ToList();
        Assert.Single(bursts);
        var photos = bursts[0].GetProperty("photos").EnumerateArray().ToList();
        Assert.Equal(["a.jpg", "b.jpg", "c.jpg"], photos.Select(p => p.GetProperty("name").GetString()!).ToArray());
        Assert.Equal(["a.jpg"], photos.Where(p => p.GetProperty("suggested").GetBoolean()).Select(p => p.GetProperty("name").GetString()!).ToArray());
        Assert.True(photos[0].GetProperty("sharpness").GetDouble() > photos[2].GetProperty("sharpness").GetDouble());
        Assert.Equal(2, d.GetProperty("toSetAside").GetInt32());
        Assert.Equal(0, d.GetProperty("unreadable").GetInt32());
    }

    [Fact]
    public async Task Set_aside_shots_are_hidden_from_visitors_and_come_back()
    {
        var admin = await FreshSettingsAsync();
        var (id, slug, ids) = await GalleryAsync(admin, BurstFolder());
        await admin.GetAsync($"/api/admin/galleries/{id}/bursts");
        var r = await admin.PostAsJsonAsync($"/api/admin/galleries/{id}/bursts/apply", new { groups = new[] { new { keep = new[] { ids["a.jpg"] }, setAside = new[] { ids["b.jpg"], ids["c.jpg"] } } } });
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Equal(2, (await r.ReadAsync()).GetProperty("setAside").GetInt32());

        var visitor = app.NewClient();
        Assert.Equal(["a.jpg", "d.jpg", "e.jpg"], await VisibleNamesAsync(visitor, slug));
        Assert.Equal(["a.jpg", "d.jpg", "e.jpg"], await VisibleNamesAsync(admin, slug));   // not shown as pending uploads either
        Assert.Equal(HttpStatusCode.NotFound, (await visitor.GetAsync($"/img/{ids["b.jpg"]}/thumb")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await admin.GetAsync($"/img/{ids["b.jpg"]}/thumb")).StatusCode);   // the admin still sees it to review
        var list = (await (await admin.GetAsync("/api/admin/galleries")).ReadAsync()).EnumerateArray().Single(g => g.GetProperty("id").GetInt32() == id);
        Assert.Equal(3, list.GetProperty("count").GetInt32());
        Assert.Equal(0, list.GetProperty("pending").GetInt32());
        Assert.Equal(2, list.GetProperty("setAside").GetInt32());

        // the review shows the burst as it is now
        var d = await (await admin.GetAsync($"/api/admin/galleries/{id}/bursts")).ReadAsync();
        var b = d.GetProperty("bursts").EnumerateArray().Single();
        Assert.True(b.GetProperty("reviewed").GetBoolean());
        Assert.Equal(0, d.GetProperty("toSetAside").GetInt32());

        var back = await admin.PostAsJsonAsync($"/api/admin/galleries/{id}/bursts/restore", new { ids = new[] { ids["c.jpg"] } });
        Assert.Equal(1, (await back.ReadAsync()).GetProperty("restored").GetInt32());
        Assert.Equal(["a.jpg", "c.jpg", "d.jpg", "e.jpg"], await VisibleNamesAsync(visitor, slug));
        await admin.PostAsJsonAsync($"/api/admin/galleries/{id}/bursts/restore", new { });
        Assert.Equal(5, (await VisibleNamesAsync(visitor, slug)).Length);
        Assert.True(File.Exists(Path.Combine(app.Library, (await app.WithDbAsync(db => db.Galleries.FindAsync(id).AsTask()))!.Folder, "b.jpg")));
    }

    [Fact]
    public async Task A_burst_must_keep_at_least_one_photo_and_the_cover_is_never_set_aside()
    {
        var admin = await FreshSettingsAsync();
        var (id, slug, ids) = await GalleryAsync(admin, BurstFolder());
        var none = await admin.PostAsJsonAsync($"/api/admin/galleries/{id}/bursts/apply", new { groups = new[] { new { keep = Array.Empty<int>(), setAside = new[] { ids["a.jpg"], ids["b.jpg"] } } } });
        Assert.Equal(HttpStatusCode.BadRequest, none.StatusCode);

        await app.WithDbAsync(async db => { (await db.Galleries.FindAsync(id))!.CoverPhotoId = ids["b.jpg"]; return await db.SaveChangesAsync(); });
        await admin.PostAsJsonAsync($"/api/admin/galleries/{id}/bursts/apply", new { groups = new[] { new { keep = new[] { ids["a.jpg"] }, setAside = new[] { ids["b.jpg"], ids["c.jpg"] } } } });
        Assert.Contains("b.jpg", await VisibleNamesAsync(app.NewClient(), slug));
        Assert.DoesNotContain("c.jpg", await VisibleNamesAsync(app.NewClient(), slug));
    }

    [Fact]
    public async Task The_settings_change_which_shots_are_kept()
    {
        var admin = await FreshSettingsAsync(new { enabled = true, gapSeconds = 2, similarity = "normal", pick = "first", keep = 2, autoSetAside = false, protectLiked = true });
        var (id, _, _) = await GalleryAsync(admin, BurstFolder());
        var b = (await (await admin.GetAsync($"/api/admin/galleries/{id}/bursts")).ReadAsync()).GetProperty("bursts").EnumerateArray().Single();
        Assert.Equal(["a.jpg", "b.jpg"], b.GetProperty("photos").EnumerateArray().Where(p => p.GetProperty("suggested").GetBoolean()).Select(p => p.GetProperty("name").GetString()!).ToArray());

        // a gap shorter than the shots' spacing finds no bursts at all
        await FreshSettingsAsync(new { enabled = true, gapSeconds = 0.2, similarity = "normal", pick = "sharpest", keep = 1, autoSetAside = false, protectLiked = true });
        Assert.Empty((await (await admin.GetAsync($"/api/admin/galleries/{id}/bursts")).ReadAsync()).GetProperty("bursts").EnumerateArray());
    }

    [Fact]
    public async Task Settings_out_of_range_are_brought_back_in()
    {
        var admin = await FreshSettingsAsync(new { enabled = true, gapSeconds = 500, similarity = "odd", pick = "best", keep = 40, autoSetAside = false, protectLiked = false });
        var s = await (await admin.GetAsync("/api/admin/settings/bursts")).ReadAsync();
        Assert.Equal(30, s.GetProperty("gapSeconds").GetDouble());
        Assert.Equal("normal", s.GetProperty("similarity").GetString());
        Assert.Equal("sharpest", s.GetProperty("pick").GetString());
        Assert.Equal(5, s.GetProperty("keep").GetInt32());
        Assert.False(s.GetProperty("protectLiked").GetBoolean());
        await FreshSettingsAsync();
        Assert.NotEqual(HttpStatusCode.OK, (await app.NewClient().GetAsync("/api/admin/settings/bursts")).StatusCode);
    }

    [Fact]
    public async Task Automatic_culling_after_a_scan_keeps_hearted_photos_and_ones_you_brought_back()
    {
        var admin = await FreshSettingsAsync(new { enabled = true, gapSeconds = 2, similarity = "normal", pick = "sharpest", keep = 1, autoSetAside = true, protectLiked = true });
        var folder = BurstFolder();
        var (id, slug, ids) = await GalleryAsync(admin, folder);
        // the first scan already set aside b and c
        Assert.Equal(["a.jpg", "d.jpg", "e.jpg"], await VisibleNamesAsync(app.NewClient(), slug));

        // bring c back and heart b's twin: a new burst frame then arrives
        await admin.PostAsJsonAsync($"/api/admin/galleries/{id}/bursts/restore", new { ids = new[] { ids["c.jpg"] } });
        Shot(Path.Combine(app.Library, folder, "f.jpg"), 2, at: T0.AddMilliseconds(600));
        var scan = await admin.PostAsync($"/api/admin/galleries/{id}/scan", null);
        Assert.Equal(HttpStatusCode.OK, scan.StatusCode);
        var names = await VisibleNamesAsync(app.NewClient(), slug);
        Assert.Contains("c.jpg", names);          // you brought it back, so it stays
        Assert.DoesNotContain("f.jpg", names);    // the new blurry frame is set aside
        Assert.DoesNotContain("b.jpg", names);
        await FreshSettingsAsync();
    }

    [Fact]
    public async Task Hearted_photos_are_not_set_aside_automatically()
    {
        var admin = await FreshSettingsAsync();
        var folder = BurstFolder();
        var (id, slug, ids) = await GalleryAsync(admin, folder);
        await app.WithDbAsync(db => { db.Favorites.Add(new Favorite { GalleryId = id, PhotoId = ids["c.jpg"], VisitorId = "v1", IdentityKey = "ip:test" }); return db.SaveChangesAsync(); });
        var b = (await (await admin.GetAsync($"/api/admin/galleries/{id}/bursts")).ReadAsync()).GetProperty("bursts").EnumerateArray().Single();
        var keep = b.GetProperty("photos").EnumerateArray().Where(p => p.GetProperty("suggested").GetBoolean()).Select(p => p.GetProperty("name").GetString()!).ToArray();
        Assert.Equal(["a.jpg", "c.jpg"], keep);
    }

    [Fact]
    public void The_difference_hash_tells_alike_and_different_pictures_apart()
    {
        var dir = Path.Combine(app.Root, "hash");
        Directory.CreateDirectory(dir);
        Shot(Path.Combine(dir, "a.jpg"), 0);
        Shot(Path.Combine(dir, "b.jpg"), 2);
        Shot(Path.Combine(dir, "d.jpg"), 0, rising: true);
        var a = BurstCuller.Measure(Path.Combine(dir, "a.jpg"));
        var b = BurstCuller.Measure(Path.Combine(dir, "b.jpg"));
        var d = BurstCuller.Measure(Path.Combine(dir, "d.jpg"));
        Assert.True(BurstCuller.Distance(a.hash, b.hash) <= 6);
        Assert.True(BurstCuller.Distance(a.hash, d.hash) > 30);
        Assert.True(a.sharpness > b.sharpness);
    }
}

/// <summary>Test pictures for bursts, also used by the browser tests.</summary>
public static class BurstImages
{
    public static readonly DateTime T0 = new(2026, 10, 4, 15, 0, 0, DateTimeKind.Utc);

    /// <summary>A picture that gets darker to the right with a fine checker on top; <paramref name="rising"/> flips the gradient, so the picture looks different.</summary>
    public static void Shot(string path, double blur, bool rising = false, DateTime? at = null)
    {
        using var xy = Image.Xyz(480, 320);
        using var x = xy[0];
        using var y = xy[1];
        using var grad = rising ? x * 0.45 + 10 : 230 - x * 0.45;
        using var checker = ((x / 6).Floor() + (y / 6).Floor()).RemainderConst([2.0]) * 25;
        Image img = grad + checker;
        if (blur > 0) img = img.Gaussblur(blur);
        img.Cast(Enums.BandFormat.Uchar).WriteToFile(path);
        img.Dispose();
        if (at != null) File.SetLastWriteTimeUtc(path, at.Value);
    }

    /// <summary>A new library folder holding one burst (a sharpest, b, c blurrier), a different picture d and a lone e ten seconds later.</summary>
    public static string Folder(string library)
    {
        var name = "burst" + Guid.NewGuid().ToString("N")[..8];
        var dir = Path.Combine(library, name);
        Directory.CreateDirectory(dir);
        Shot(Path.Combine(dir, "a.jpg"), 0, at: T0);
        Shot(Path.Combine(dir, "b.jpg"), 1.5, at: T0.AddMilliseconds(400));
        Shot(Path.Combine(dir, "c.jpg"), 3, at: T0.AddMilliseconds(800));
        Shot(Path.Combine(dir, "d.jpg"), 0, rising: true, at: T0.AddMilliseconds(1200));
        Shot(Path.Combine(dir, "e.jpg"), 0, at: T0.AddSeconds(12));
        return name;
    }
}
