using System.IO.Compression;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace PhotoGallery.Tests;

/// <summary>
/// RAW frames stand in where there is no edited photo yet: a gallery (or section) of only RAW files shows them, even with the
/// Curated filter on, and once the edited export turns up the same photo shows it instead, keeping what was attached to it.
/// </summary>
public class RawFallbackTests(AppFactory app) : IClassFixture<AppFactory>
{
    static readonly byte[] FakeRaw = "pretend camera raw bytes"u8.ToArray();

    /// <summary>Runs the body with RAW previews read by a stand-in for ExifTool that knows only the RAW files in <paramref name="folder"/>.</summary>
    static async Task WithRawPreviewsAsync(string folder, Func<Task> body)
    {
        var tmp = Path.Combine(Path.GetTempPath(), "pg-rawprev-" + Guid.NewGuid().ToString("N") + ".jpg");
        TestImages.Write(tmp, 600, 400, 120);
        var preview = await File.ReadAllBytesAsync(tmp);
        File.Delete(tmp);
        ImageService.RawPreviewOverride = path => path.Contains(folder) ? preview : null;   // other tests scan at the same time
        try { await body(); }
        finally { ImageService.RawPreviewOverride = null; }
    }

    static async Task<List<JsonElement>> PhotosAsync(HttpClient c, string slug) =>
        (await (await c.GetAsync($"/api/g/{slug}")).ReadAsync()).GetProperty("photos").EnumerateArray().ToList();

    static async Task<int> ZipCountAsync(HttpResponseMessage r)
    {
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        using var zip = new ZipArchive(new MemoryStream(await r.Content.ReadAsByteArrayAsync()), ZipArchiveMode.Read);
        return zip.Entries.Count;
    }

    [Fact]
    public async Task A_gallery_of_only_RAW_files_shows_and_downloads_them_with_the_curated_filter_on()
    {
        var folder = app.NewFolder(0);
        foreach (var n in new[] { "x.cr2", "y.cr2" }) await File.WriteAllBytesAsync(Path.Combine(app.Library, folder, n), FakeRaw);
        await WithRawPreviewsAsync(folder, async () =>
        {
            var admin = await app.AdminAsync();
            var slug = await AppFactory.GalleryAsync(admin, "Only RAW", folder);
            var guest = app.NewClient();
            var photos = await PhotosAsync(guest, slug);
            Assert.Equal(2, photos.Count);
            Assert.All(photos, p => Assert.True(p.GetProperty("rawOnly").GetBoolean()));
            Assert.Equal(HttpStatusCode.OK, (await guest.GetAsync($"/img/{photos[0].GetProperty("id").GetInt32()}/thumb")).StatusCode);

            await guest.AcceptLicenseAsync();
            Assert.Equal(2, await ZipCountAsync(await guest.GetAsync($"/api/g/{slug}/zip?size=original&curated=true")));
        });
    }

    [Fact]
    public async Task Where_there_are_edited_photos_the_curated_filter_still_leaves_out_the_RAW_frames()
    {
        var folder = app.NewFolder(1);
        await File.WriteAllBytesAsync(Path.Combine(app.Library, folder, "z.cr2"), FakeRaw);
        await WithRawPreviewsAsync(folder, async () =>
        {
            var admin = await app.AdminAsync();
            var slug = await AppFactory.GalleryAsync(admin, "Mixed RAW", folder);
            var guest = app.NewClient();
            Assert.Equal(2, (await PhotosAsync(guest, slug)).Count);
            await guest.AcceptLicenseAsync();
            Assert.Equal(1, await ZipCountAsync(await guest.GetAsync($"/api/g/{slug}/zip?size=original&curated=true")));
            Assert.Equal(2, await ZipCountAsync(await guest.GetAsync($"/api/g/{slug}/zip?size=original")));
        });
    }

    [Fact]
    public async Task When_the_edited_export_turns_up_the_RAW_photo_shows_it_and_keeps_its_caption()
    {
        var folder = app.NewFolder(0);
        await File.WriteAllBytesAsync(Path.Combine(app.Library, folder, "z.cr2"), FakeRaw);
        await WithRawPreviewsAsync(folder, async () =>
        {
            var admin = await app.AdminAsync();
            var r = await admin.PostAsJsonAsync("/api/admin/galleries", new { title = "RAW Then Edit", folder, visibility = 0 });
            var g = (await r.ReadAsync()).GetProperty("gallery");
            var (slug, gid) = (g.GetProperty("slug").GetString()!, g.GetProperty("id").GetInt32());
            var before = Assert.Single(await PhotosAsync(admin, slug));
            var id = before.GetProperty("id").GetInt32();
            Assert.True(before.GetProperty("rawOnly").GetBoolean());
            await app.WithDbAsync(async db => { (await db.Photos.FindAsync(id))!.Caption = "Goal!"; await db.SaveChangesAsync(); return 0; });

            // the edited export arrives: same photo, now the export with its RAW attached
            TestImages.Write(Path.Combine(app.Library, folder, "z.jpg"), 800, 500, 200);
            Assert.Equal(HttpStatusCode.OK, (await admin.PostAsync($"/api/admin/galleries/{gid}/scan", null)).StatusCode);
            var after = Assert.Single(await PhotosAsync(admin, slug));
            Assert.Equal(id, after.GetProperty("id").GetInt32());
            Assert.Equal("z.jpg", after.GetProperty("name").GetString());
            Assert.True(after.GetProperty("raw").GetBoolean());
            Assert.False(after.GetProperty("rawOnly").GetBoolean());
            Assert.Equal(800, after.GetProperty("w").GetInt32());
            Assert.Equal("Goal!", after.GetProperty("caption").GetString());

            // the export is taken away again: the photo goes back to its RAW
            File.Delete(Path.Combine(app.Library, folder, "z.jpg"));
            Assert.Equal(HttpStatusCode.OK, (await admin.PostAsync($"/api/admin/galleries/{gid}/scan", null)).StatusCode);
            var back = Assert.Single(await PhotosAsync(admin, slug));
            Assert.Equal(id, back.GetProperty("id").GetInt32());
            Assert.True(back.GetProperty("rawOnly").GetBoolean());
            Assert.Equal(600, back.GetProperty("w").GetInt32());
        });
    }
}
