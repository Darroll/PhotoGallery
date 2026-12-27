using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.EntityFrameworkCore;
using PhotoGallery;

var builder = WebApplication.CreateBuilder(args);
var cfg = new AppConfig(builder.Configuration);
Directory.CreateDirectory(cfg.DataDir);

builder.Services.AddSingleton(cfg);
builder.Services.AddDbContext<AppDb>(o => o.UseSqlite($"Data Source={Path.Combine(cfg.DataDir, "photogallery.db")}"));
builder.Services.AddSingleton<SettingsService>();
builder.Services.AddSingleton<AdminCredentials>();
builder.Services.AddSingleton<SsoConfig>();
builder.Services.AddSingleton<ProxyWatch>();
builder.Services.AddSingleton<UpdateChecker>();
builder.Services.AddSingleton<Reachability>();
var recentLog = new RecentLog();
builder.Logging.AddProvider(recentLog);
builder.Services.AddSingleton(recentLog);
builder.Services.AddSingleton<ImageService>();
builder.Services.AddSingleton<ThumbnailService>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<ThumbnailService>());
builder.Services.AddSingleton<CacheService>();
builder.Services.AddSingleton<ActivityLog>();
builder.Services.AddSingleton<PhoneSaves>();
builder.Services.AddSingleton<IVisionReader, VisionReader>();
builder.Services.AddSingleton<PlayerTagJobs>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<PlayerTagJobs>());
builder.Services.AddHostedService(sp => sp.GetRequiredService<ActivityLog>());
builder.Services.AddHostedService<EmailService>();
builder.Services.AddHostedService<CaptionService>();
builder.Services.AddSingleton<DescriptionService>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<DescriptionService>());
builder.Services.AddScoped<AccessService>();
builder.Services.AddScoped<Scanner>();
builder.Services.AddSingleton<GalleryScans>();
builder.Services.AddSingleton<FaceIndexer>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<FaceIndexer>());
builder.Services.AddHostedService<RescanService>();
builder.Services.AddHostedService<LinkHealthService>();
builder.Services.AddSingleton<BackupService>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<BackupService>());

builder.Services.AddDataProtection()
    .SetApplicationName("PhotoGallery")
    .PersistKeysToFileSystem(new DirectoryInfo(Path.Combine(cfg.DataDir, "keys")));

builder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme)
    .AddCookie(o =>
    {
        o.Cookie.Name = "pg_session";
        o.Cookie.HttpOnly = true;
        o.Cookie.SameSite = SameSiteMode.Strict;
        o.Cookie.SecurePolicy = CookieSecurePolicy.SameAsRequest;
        o.ExpireTimeSpan = TimeSpan.FromHours(12);
        o.SlidingExpiration = true;
        o.Events.OnRedirectToLogin = c => { c.Response.StatusCode = 401; return Task.CompletedTask; };
        o.Events.OnRedirectToAccessDenied = c => { c.Response.StatusCode = 403; return Task.CompletedTask; };
    })
    .AddSso();
builder.Services.AddAuthorization(o => o.AddPolicy("Admin", p => p.RequireRole(AccessService.AdminRole)));

builder.WebHost.ConfigureKestrel(k => k.Limits.MaxRequestBodySize = (cfg.MaxUploadMb + 1L) * 1024 * 1024);

builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = 429;
    RateLimitPartition<string> Per(HttpContext c, int permits) =>
        RateLimitPartition.GetFixedWindowLimiter(c.Connection.RemoteIpAddress?.ToString() ?? "?",
            _ => new FixedWindowRateLimiterOptions { PermitLimit = permits, Window = TimeSpan.FromMinutes(1) });
    o.AddPolicy("login", c => Per(c, 8));
    o.AddPolicy("unlock", c => Per(c, 10));
    o.AddPolicy("subscribe", c => Per(c, 5));
    o.AddPolicy("suggest", c => Per(c, 10));
    o.AddPolicy("follow", c => Per(c, 60));
    o.AddPolicy("faces", c => Per(c, 90));
    o.AddPolicy("feedback", c => Per(c, 10));
    o.AddPolicy("upload", c => Per(c, 90));
    o.AddPolicy("viewed", c => Per(c, 240));
    o.AddPolicy("comment", c => Per(c, 150));   // a flood guard per address; the per-person limit is in CommentApi
    // one ZIP at a time per visitor, and a few concurrent single downloads
    o.AddPolicy("zip", c => RateLimitPartition.GetConcurrencyLimiter(c.Connection.RemoteIpAddress?.ToString() ?? "?",
        _ => new ConcurrencyLimiterOptions { PermitLimit = 1, QueueLimit = 0 }));
    o.AddPolicy("download", c => RateLimitPartition.GetConcurrencyLimiter(c.Connection.RemoteIpAddress?.ToString() ?? "?",
        _ => new ConcurrencyLimiterOptions { PermitLimit = 6, QueueLimit = 0 }));
});

if (cfg.TrustProxy)
{
    builder.Services.Configure<ForwardedHeadersOptions>(o =>
    {
        o.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
        o.KnownIPNetworks.Clear();
        o.KnownProxies.Clear();
        foreach (var (net, prefix) in cfg.TrustedNetworks) o.KnownIPNetworks.Add(new System.Net.IPNetwork(net, prefix));
    });
}

var app = builder.Build();

using (var scope = app.Services.CreateScope())
{
    var startDb = scope.ServiceProvider.GetRequiredService<AppDb>();
    Schema.Migrate(startDb);
}
if (cfg.TrustProxy)
    app.Logger.LogInformation("Trusting proxy headers only from: {Nets}", string.Join(", ", cfg.TrustedNetworks.Select(n => n.Net + "/" + n.Prefix)));
var proxyWatch = app.Services.GetRequiredService<ProxyWatch>();
var adminCreds = app.Services.GetRequiredService<AdminCredentials>();
if (adminCreds.SetupRequired)
    app.Logger.LogWarning("No admin password yet. Open /admin in a browser on your home network and choose one. If you are not on your home network, the setup code is: {Code}", adminCreds.SetupCode);
if (!Directory.Exists(cfg.LibraryRoot))
    app.Logger.LogWarning("Photo library {Root} does not exist", cfg.LibraryRoot);
if (cfg.ExifTool == null)
    app.Logger.LogInformation("exiftool not found: RAW-only files will be skipped (RAW files paired with a JPEG still work)");

// remember who actually connected (before forwarded headers are applied) so spoofed proxy headers can be ignored
app.Use(async (ctx, next) =>
{
    var trusted = cfg.TrustProxy && cfg.IsTrustedProxy(ctx.Connection.RemoteIpAddress);
    ctx.Items[ActivityLog.TrustedPeerKey] = trusted;
    proxyWatch.Note(ctx, trusted);
    proxyWatch.NoteDirect(ctx);
    await next();
});
if (cfg.TrustProxy) app.UseForwardedHeaders();

app.Use(async (ctx, next) =>
{
    var h = ctx.Response.Headers;
    h["X-Content-Type-Options"] = "nosniff";
    // the page look editor shows the page it is styling in a frame: only those pages, only from this site
    var framed = ctx.Request.Query.ContainsKey("stylePreview");
    h["X-Frame-Options"] = framed ? "SAMEORIGIN" : "DENY";
    h["Referrer-Policy"] = "strict-origin-when-cross-origin";
    h["Permissions-Policy"] = "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()";
    h["Cross-Origin-Opener-Policy"] = "same-origin";
    if (ctx.Request.IsHttps) h["Strict-Transport-Security"] = "max-age=31536000";
    h["Content-Security-Policy"] =
        "default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; frame-src 'self' https://www.youtube-nocookie.com; " + (framed ? "frame-ancestors 'self'" : "frame-ancestors 'none'") + "; base-uri 'none'; form-action 'self'";
    await next();
});

app.UseRateLimiter();
app.UseAuthentication();
app.UseAuthorization();
// an admin change may have retagged photos (players identified, numbers corrected): have their descriptions looked at soon
app.Use(async (ctx, next) =>
{
    await next();
    if (!HttpMethods.IsGet(ctx.Request.Method) && ctx.Request.Path.StartsWithSegments("/api/admin") && ctx.Response.StatusCode < 400)
        ctx.RequestServices.GetRequiredService<DescriptionService>().Nudge();
});
// The page is served with a content hash on its asset URLs, so CDNs/browsers can never keep a stale app.js.
var webRoot = app.Environment.WebRootPath ?? Path.Combine(app.Environment.ContentRootPath, "wwwroot");
string AssetVersion()
{
    using var sha = System.Security.Cryptography.SHA256.Create();
    foreach (var f in new[] { "app.js", "admin.js", "help.js", "style.css", "theme.js" })
        sha.TransformBlock(File.ReadAllBytes(Path.Combine(webRoot, f)), 0, (int)new FileInfo(Path.Combine(webRoot, f)).Length, null, 0);
    sha.TransformFinalBlock([], 0, 0);
    return Convert.ToHexString(sha.Hash!)[..10].ToLowerInvariant();
}
static bool IsAppRoute(PathString p) =>
    p.Value is "/" or "/index.html" or "/admin" or "/expired" or "/license" or "/privacy" or "/how-to" or "/search" or "/likes" or "/players" or "/faces" || p.StartsWithSegments("/g") || p.StartsWithSegments("/player") || p.StartsWithSegments("/admin");
var indexHtml = File.ReadAllText(Path.Combine(webRoot, "index.html")).Replace("__V__", AssetVersion());
app.Use(async (ctx, next) =>
{
    if (HttpMethods.IsGet(ctx.Request.Method) && IsAppRoute(ctx.Request.Path))
    {
        ctx.Response.Headers.CacheControl = "no-store";
        ctx.Response.ContentType = "text/html; charset=utf-8";
        var st = ctx.RequestServices.GetRequiredService<SettingsService>();
        var theme = st.Theme;   // the default goes into the page so theme.js can apply it before the first paint
        var meta = await LinkPreview.BuildAsync(ctx, ctx.RequestServices.GetRequiredService<AppDb>(), st);
        await ctx.Response.WriteAsync(indexHtml.Replace("__TITLE__", System.Net.WebUtility.HtmlEncode(st.SiteName))
            .Replace("__META__", meta).Replace("__THEME__", theme.Default).Replace("__THEME_CHOICE__", theme.AllowVisitorChoice ? "1" : "0"));
        return;
    }
    await next();
});
app.UseStaticFiles(new StaticFileOptions
{
    // always revalidate the app shell so a new release is picked up without a hard refresh
    OnPrepareResponse = ctx => ctx.Context.Response.Headers.CacheControl = "no-cache"
});

app.MapGet("/healthz", (HttpContext ctx) =>
{
    ctx.Response.Headers[Reachability.Header] = "1";   // lets the address test tell this app from another site
    return Results.Ok("ok");
});
PublicApi.Map(app);
AdminApi.Map(app);
StatsApi.Map(app);
HealthApi.Map(app);
HealthApi.MapDiagnostics(app);
OnboardingApi.Map(app);
BackupApi.Map(app);
FeedbackApi.Map(app);
AuthApi.Map(app);
SsoApi.Map(app);
CommentApi.Map(app);
ModerationApi.Map(app);
SsoApi.MapTestLogin(app);
SubscribeApi.Map(app);
CaptionApi.Map(app);
SearchApi.Map(app);
PlayerApi.Map(app);
PhotoPlayersApi.Map(app);
FollowApi.Map(app);
PlayerPageApi.Map(app);
FaceSearchApi.Map(app);
PresetApi.Map(app);
GroupApi.Map(app);
ParentMailApi.Map(app);
BurstApi.Map(app);
SlideshowApi.Map(app);
StyleApi.Map(app);

app.Run();

public partial class Program { }
