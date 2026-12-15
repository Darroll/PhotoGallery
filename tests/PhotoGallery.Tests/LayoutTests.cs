using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace PhotoGallery.Tests;

/// <summary>Each gallery picks how its photos are laid out: rows (the standard), squares, columns or big photos.</summary>
public class LayoutTests(AppFactory app) : IClassFixture<AppFactory>
{
    async Task<(string slug, int id, HttpClient admin)> NewGalleryAsync(string title)
    {
        var admin = await app.AdminAsync();
        var r = await admin.PostAsJsonAsync("/api/admin/galleries", new { title, folder = app.NewFolder(2), visibility = 0 });
        var g = (await r.ReadAsync()).GetProperty("gallery");
        return (g.GetProperty("slug").GetString()!, g.GetProperty("id").GetInt32(), admin);
    }

    static async Task<JsonElement> GalleryAsync(HttpClient c, string slug) => await (await c.GetAsync($"/api/g/{slug}")).ReadAsync();

    [Fact]
    public async Task A_new_gallery_uses_rows()
    {
        var (slug, _, _) = await NewGalleryAsync("Layout default");
        Assert.Equal("justified", (await GalleryAsync(app.NewClient(), slug)).GetProperty("layout").GetString());
    }

    [Theory]
    [InlineData(1, "square")]
    [InlineData(2, "masonry")]
    [InlineData(3, "big")]
    public async Task The_chosen_layout_reaches_visitors(int value, string name)
    {
        var (slug, id, admin) = await NewGalleryAsync("Layout " + name);
        Assert.Equal(HttpStatusCode.OK, (await admin.PutAsJsonAsync($"/api/admin/galleries/{id}", new { layout = value })).StatusCode);
        Assert.Equal(name, (await GalleryAsync(app.NewClient(), slug)).GetProperty("layout").GetString());
        var g = await app.WithDbAsync(db => db.Galleries.FindAsync(id).AsTask());
        Assert.Equal((GalleryLayout)value, g!.Layout);
    }

    [Fact]
    public async Task An_unknown_layout_is_ignored_and_other_settings_still_save()
    {
        var (slug, id, admin) = await NewGalleryAsync("Layout unknown");
        await admin.PutAsJsonAsync($"/api/admin/galleries/{id}", new { layout = 2 });
        Assert.Equal(HttpStatusCode.OK, (await admin.PutAsJsonAsync($"/api/admin/galleries/{id}", new { layout = 99, location = "Field 9" })).StatusCode);
        var g = await GalleryAsync(app.NewClient(), slug);
        Assert.Equal("masonry", g.GetProperty("layout").GetString());
        Assert.Equal("Field 9", g.GetProperty("location").GetString());
    }

    [Fact]
    public async Task Saving_other_settings_keeps_the_layout()
    {
        var (slug, id, admin) = await NewGalleryAsync("Layout kept");
        await admin.PutAsJsonAsync($"/api/admin/galleries/{id}", new { layout = 1 });
        await admin.PutAsJsonAsync($"/api/admin/galleries/{id}", new { location = "Field 2" });
        Assert.Equal("square", (await GalleryAsync(app.NewClient(), slug)).GetProperty("layout").GetString());
    }
}
