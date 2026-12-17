using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace PhotoGallery.Tests;

/// <summary>The New gallery form: which folders it offers, and creating a gallery whose first scan runs in the background.</summary>
public class NewGalleryTests(AppFactory app) : IClassFixture<AppFactory>
{
    string Tournament()
    {
        var folder = "t" + Guid.NewGuid().ToString("N")[..8];
        foreach (var sub in new[] { "Game_1", "Game_2" })
        {
            Directory.CreateDirectory(Path.Combine(app.Library, folder, sub));
            TestImages.Write(Path.Combine(app.Library, folder, sub, "a.jpg"), 400, 300, 90);
        }
        return folder;
    }

    static async Task<List<JsonElement>> FoldersAsync(HttpClient admin) =>
        (await (await admin.GetAsync("/api/admin/folders")).ReadAsync()).EnumerateArray().ToList();

    [Fact]
    public async Task Subfolders_of_a_gallery_are_not_offered_for_a_new_gallery()
    {
        var admin = await app.AdminAsync();
        var folder = Tournament();
        var before = await FoldersAsync(admin);
        Assert.True(before.Single(f => f.GetProperty("path").GetString() == folder + "/Game_1").GetProperty("galleryId").ValueKind == JsonValueKind.Null);

        await AppFactory.GalleryAsync(admin, "Cup " + folder, folder);
        var after = await FoldersAsync(admin);
        var own = after.Single(f => f.GetProperty("path").GetString() == folder);
        Assert.False(own.GetProperty("inside").GetBoolean());
        foreach (var sub in new[] { "Game_1", "Game_2" })
        {
            var f = after.Single(x => x.GetProperty("path").GetString() == folder + "/" + sub);
            Assert.Equal(own.GetProperty("galleryId").GetInt32(), f.GetProperty("galleryId").GetInt32());
            Assert.True(f.GetProperty("inside").GetBoolean());
        }

        var r = await admin.PostAsJsonAsync("/api/admin/galleries", new { title = "Game one " + folder, folder = folder + "/Game_1" });
        Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
        Assert.Contains("Cup " + folder, await r.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task Scan_later_returns_at_once_and_the_scan_finishes_in_the_background()
    {
        var admin = await app.AdminAsync();
        var folder = app.NewFolder(3);
        var r = await admin.PostAsJsonAsync("/api/admin/galleries", new { title = "Later " + folder, folder, visibility = 0, scanLater = true });
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        var body = await r.ReadAsync();
        Assert.True(body.GetProperty("scanning").GetBoolean());
        var id = body.GetProperty("gallery").GetProperty("id").GetInt32();

        JsonElement st = default;
        for (int i = 0; i < 100; i++)
        {
            st = await (await admin.GetAsync($"/api/admin/galleries/{id}/first-scan")).ReadAsync();
            if (!st.GetProperty("running").GetBoolean()) break;
            await Task.Delay(100);
        }
        Assert.False(st.GetProperty("running").GetBoolean());
        Assert.Equal(3, st.GetProperty("result").GetProperty("total").GetInt32());
        Assert.Equal(3, (await AppFactory.PhotoIdsAsync(app.NewClient(), body.GetProperty("gallery").GetProperty("slug").GetString()!)).Length);
    }
}
