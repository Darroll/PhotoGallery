using System.Net.Http.Json;

namespace PhotoGallery.Tests;

public class VideoThumbTests(AppFactory app) : IClassFixture<AppFactory>
{
    const string Vid = "abcdefghijk";

    [Fact]
    public async Task A_changed_YouTube_thumbnail_is_picked_up_when_refreshed_by_the_admin()
    {
        var original = VideoThumbs.Fetch;
        try
        {
            var current = new byte[] { 1, 1, 1 };
            VideoThumbs.Fetch = _ => Task.FromResult<byte[]?>(current);

            var admin = await app.AdminAsync();
            var links = new[] { new { label = "Game", url = "https://www.youtube.com/watch?v=" + Vid } };
            var r = await admin.PostAsJsonAsync("/api/admin/galleries", new { title = "Video Thumbs", folder = app.NewFolder(1), visibility = 0, footageLinks = links });
            var id = (await r.ReadAsync()).GetProperty("gallery").GetProperty("id").GetInt32();
            await admin.PutAsJsonAsync($"/api/admin/galleries/{id}", new { footageLinks = links });

            var visitor = app.NewClient();
            Assert.Equal(new byte[] { 1, 1, 1 }, await visitor.GetByteArrayAsync("/vthumb/" + Vid));

            // YouTube now serves a new image; the cached one is still fresh, so visitors still get the old one
            current = [2, 2, 2];
            Assert.Equal(new byte[] { 1, 1, 1 }, await visitor.GetByteArrayAsync("/vthumb/" + Vid));

            // the admin button fetches it again
            var body = await (await admin.PostAsync($"/api/admin/galleries/{id}/video-thumbnails/refresh", null)).ReadAsync();
            Assert.Equal(1, body.GetProperty("videos").GetInt32());
            Assert.Equal(1, body.GetProperty("refreshed").GetInt32());
            Assert.Equal(new byte[] { 2, 2, 2 }, await visitor.GetByteArrayAsync("/vthumb/" + Vid));

            // a failed fetch keeps the image we have
            VideoThumbs.Fetch = _ => Task.FromResult<byte[]?>(null);
            var failed = await (await admin.PostAsync($"/api/admin/galleries/{id}/video-thumbnails/refresh", null)).ReadAsync();
            Assert.Equal(0, failed.GetProperty("refreshed").GetInt32());
            Assert.Equal(new byte[] { 2, 2, 2 }, await visitor.GetByteArrayAsync("/vthumb/" + Vid));
        }
        finally { VideoThumbs.Fetch = original; }
    }
    [Fact]
    public async Task A_sections_video_thumbnails_refresh_on_their_own()
    {
        const string SectionVid = "sectionvid1", OtherVid = "sectionvid2";
        var original = VideoThumbs.Fetch;
        try
        {
            var current = new byte[] { 1 };
            var asked = new List<string>();
            VideoThumbs.Fetch = vid => { lock (asked) asked.Add(vid); return Task.FromResult<byte[]?>(current); };

            var admin = await app.AdminAsync();
            var folder = app.NewFolder(1);
            foreach (var sub in new[] { "Game_1", "Game_2" })
            {
                Directory.CreateDirectory(Path.Combine(app.Library, folder, sub));
                TestImages.Write(Path.Combine(app.Library, folder, sub, "x.jpg"), 400, 300, 90);
            }
            var r = await admin.PostAsJsonAsync("/api/admin/galleries", new { title = "Section Thumbs", folder, visibility = 0 });
            var id = (await r.ReadAsync()).GetProperty("gallery").GetProperty("id").GetInt32();
            var sections = new[]
            {
                new { folder = "Game_1", title = "Game 1", links = new[] { new { label = "", url = "https://youtu.be/" + SectionVid } } },
                new { folder = "Game_2", title = "Game 2", links = new[] { new { label = "", url = "https://youtu.be/" + OtherVid } } },
            };
            (await admin.PutAsJsonAsync($"/api/admin/galleries/{id}", new { sections })).EnsureSuccessStatusCode();

            var visitor = app.NewClient();
            Assert.Equal(new byte[] { 1 }, await visitor.GetByteArrayAsync("/vthumb/" + SectionVid));
            current = [2];
            lock (asked) asked.Clear();

            // the section's own button refreshes only that section's videos
            var body = await (await admin.PostAsync($"/api/admin/galleries/{id}/video-thumbnails/refresh?folder=Game_1", null)).ReadAsync();
            Assert.Equal(1, body.GetProperty("videos").GetInt32());
            Assert.Equal(1, body.GetProperty("refreshed").GetInt32());
            Assert.Equal([SectionVid], asked);
            Assert.Equal(new byte[] { 2 }, await visitor.GetByteArrayAsync("/vthumb/" + SectionVid));

            // the gallery's button refreshes the sections' videos too
            var all = await (await admin.PostAsync($"/api/admin/galleries/{id}/video-thumbnails/refresh", null)).ReadAsync();
            Assert.Equal(2, all.GetProperty("videos").GetInt32());
        }
        finally { VideoThumbs.Fetch = original; }
    }
}
