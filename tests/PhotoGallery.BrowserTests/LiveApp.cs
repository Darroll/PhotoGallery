using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Playwright;
using PhotoGallery.Tests;

namespace PhotoGallery.BrowserTests;

/// <summary>
/// The real app on a real port (Kestrel instead of the in-memory test server), with a headless Chromium to drive it.
/// One per test class. Set PG_CHROMIUM to a Chrome or Chromium binary to use that instead of Playwright's own download.
/// </summary>
public class LiveApp : AppFactory, IAsyncLifetime
{
    public string BaseUrl { get; private set; } = "";
    public IBrowser Browser { get; private set; } = null!;
    IPlaywright? playwright;

    public async Task InitializeAsync()
    {
        UseKestrel(0);   // any free port
        StartServer();
        BaseUrl = Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.First().Replace("[::]", "localhost").Replace("0.0.0.0", "localhost").TrimEnd('/');
        ClientOptions.BaseAddress = new Uri(BaseUrl + "/");   // the API helpers talk to the same server
        playwright = await Playwright.CreateAsync();
        var exe = Environment.GetEnvironmentVariable("PG_CHROMIUM");
        Browser = await playwright.Chromium.LaunchAsync(new() { ExecutablePath = string.IsNullOrEmpty(exe) ? null : exe });
    }

    async Task IAsyncLifetime.DisposeAsync()
    {
        if (Browser != null) await Browser.CloseAsync();
        playwright?.Dispose();   // the app itself is disposed by xunit (IDisposable)
    }

    /// <summary>A desktop browser window. Uncaught script errors and console errors are collected in <paramref name="errors"/>.</summary>
    public async Task<IPage> DesktopAsync(List<string>? errors = null) =>
        Watch(await (await Browser.NewContextAsync(new() { BaseURL = BaseUrl, ViewportSize = new() { Width = 1280, Height = 900 } })).NewPageAsync(), errors);

    /// <summary>
    /// A phone: touch screen, small window, and a share sheet that accepts files. The share sheet is a stand-in that
    /// records the names of the files handed to it in <c>window.__shared</c>, since a headless browser has none.
    /// </summary>
    public async Task<IPage> PhoneAsync(List<string>? errors = null)
    {
        var ctx = await Browser.NewContextAsync(new()
        {
            BaseURL = BaseUrl, ViewportSize = new() { Width = 412, Height = 915 }, IsMobile = true, HasTouch = true, DeviceScaleFactor = 1,
            UserAgent = "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
        });
        await ctx.AddInitScriptAsync("""
            window.__shared = [];
            navigator.canShare = (d) => !!(d && d.files && d.files.length);
            navigator.share = async (d) => { window.__shared.push(...d.files.map(f => f.name)); };
            """);
        return Watch(await ctx.NewPageAsync(), errors);
    }

    static IPage Watch(IPage page, List<string>? errors)
    {
        if (errors == null) return page;
        page.PageError += (_, e) => { lock (errors) errors.Add("script error: " + e); };
        // the browser asks for /favicon.ico on its own; the site has none unless a team's logo is used on every page
        page.Console += (_, m) => { if (m.Type == "error" && !m.Location.Contains("/favicon.ico")) lock (errors) errors.Add($"console: {m.Text} ({m.Location})"); };
        return page;
    }

    /// <summary>
    /// A public gallery of four photos (a.jpg to d.jpg) for a new team with players 10 Emma and 7 Ava, with the given
    /// photos tagged by hand. Returns its address, id and photo ids by file name.
    /// </summary>
    public async Task<(string slug, int id, Dictionary<string, int> photos)> TeamGalleryAsync(string title, params (string photo, string number)[] tags)
    {
        var admin = await AdminAsync();
        var slug = await GalleryAsync(admin, title, NewFolder(4));
        var g = await (await admin.GetAsync($"/api/g/{slug}")).ReadAsync();
        var gid = g.GetProperty("id").GetInt32();
        var ids = g.GetProperty("photos").EnumerateArray().ToDictionary(p => p.GetProperty("name").GetString()!, p => p.GetProperty("id").GetInt32());
        var team = "Team" + Guid.NewGuid().ToString("N")[..6];
        var t = await (await admin.PostAsJsonAsync("/api/admin/teams", new { name = team, colors = "white shirts", roster = "10 Emma\n7 Ava", tagWithNames = false })).ReadAsync();
        Assert.Equal(HttpStatusCode.NoContent, (await admin.PutAsJsonAsync($"/api/admin/galleries/{gid}/team", new { teamId = t.GetProperty("id").GetInt32() })).StatusCode);
        foreach (var (photo, number) in tags)
            Assert.Equal(HttpStatusCode.OK, (await admin.PostAsJsonAsync($"/api/admin/galleries/{gid}/photos/{ids[photo]}/player", new { number })).StatusCode);
        return (slug, gid, ids);
    }
}
