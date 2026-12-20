using System.Security.Claims;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.EntityFrameworkCore;

namespace PhotoGallery;

public static class AdminApi
{
    record LoginRequest(string? Password, string? Username = null);
    record SetupRequest(string? Password, string? Code = null);
    record ChangePasswordRequest(string? Current, string? New);

    static string Clip(string? s) => new string((s ?? "").Where(c => !char.IsControl(c)).Take(40).ToArray());
    record PeopleInput(List<string>? Emails);
    record PrivacyDeleteInput(string Email, bool RemoveBlock);
    record GalleryInput(string? Title, string? Description, string? Folder, string? Slug, Visibility? Visibility,
        string? Password, bool? AllowDownload, bool? AllowRaw, bool? AllowZip, bool? AllowGuestUpload, bool? AllowLikes, bool? ShowLikeCounts, bool? AllowComments, bool? AllowFeedback,
        bool? WatermarkView, bool? WatermarkDownload, RawMatch? RawMatchMode,
        bool? HideRawOnly, GallerySort? SortMode, bool? SortDesc, string? EventDate, string? Location,
        string? AllowedSizes, string? AllowedFormats, string? ExpiresAt, List<LinkItem>? FootageLinks, List<SectionItem>? Sections, string? EventEndDate, CoverMode? CoverMode, string? PresetId = null, string? Season = null, GalleryTeamChoice? Team = null, GalleryLayout? Layout = null, GalleryRules.GameInfo? Game = null, bool? ScanLater = null);
    /// <summary>The team in a new gallery and the jersey it wore (a jersey set's name, or empty for any of them). Id null means no team.</summary>
    record GalleryTeamChoice(int? Id, string? Kit);
    record SectionItem(string? Folder, string? Title, List<LinkItem>? Links, GalleryRules.GameInfo? Game = null);
    record LinkRawInput(int RawPhotoId);
    record CommentSwitch(bool Off);
    record MoveInput(string? Direction);
    record LinkItem(string? Label, string? Url, string? Category, bool? Button, string? Note);
    record SiteInput(string? Name);
    record LinkInput(string? Label, int? ExpiresInDays, int? MaxDownloads);
    record CoverInput(int PhotoId);

    static string Slugify(string s)
    {
        var slug = Regex.Replace(s.ToLowerInvariant(), "[^a-z0-9]+", "-").Trim('-');
        return slug.Length == 0 ? "gallery" : slug;
    }

    static async Task<string?> YouTubeTitle(string vid)
    {
        try
        {
            using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(5) };
            var json = await http.GetStringAsync($"https://www.youtube.com/oembed?format=json&url={Uri.EscapeDataString("https://www.youtube.com/watch?v=" + vid)}");
            using var doc = System.Text.Json.JsonDocument.Parse(json);
            return doc.RootElement.TryGetProperty("title", out var t) ? t.GetString() : null;
        }
        catch { return null; }
    }

    static object Dto(Gallery g, int count, int pending, int rawOnly = 0, string seasons = "fall-spring", string? teamSeason = null, int setAside = 0) => new
    {
        g.Id, g.Slug, g.Title, g.Description, g.Folder, g.Visibility,
        hasPassword = !string.IsNullOrEmpty(g.PasswordHash),
        g.AllowDownload, g.AllowRaw, g.AllowZip, g.AllowGuestUpload, g.AllowLikes, g.ShowLikeCounts, g.AllowComments, g.AllowFeedback, g.WatermarkView, g.WatermarkDownload,
        rawMatchMode = g.RawMatchMode, hideRawOnly = g.HideRawOnly, sortMode = g.SortMode, sortDesc = g.SortDesc, layout = g.Layout,
        eventDate = g.EventDate, eventEndDate = g.EventEndDate, coverMode = g.CoverMode, g.Location, game = GalleryRules.GameOut(GalleryRules.GameOf(g)), season = g.Season, autoSeason = GalleryRules.DefaultSeason(g, seasons, teamSeason), seasonShown = GalleryRules.SeasonOf(g, seasons, teamSeason), teamId = g.TeamId, g.AllowedSizes, g.AllowedFormats, expiresAt = g.ExpiresAt,
        footageLinks = GalleryRules.Links(g).Select(l => new { l.Label, l.Url, category = GalleryRules.CategoryOf(l), button = GalleryRules.ButtonOf(l), l.Note }), cover = g.CoverPhotoId, count, pending, rawOnly, setAside,
        sections = GalleryRules.Sections(g).Select(s => new { s.Folder, s.Title, links = (s.Links ?? new()).Select(l => new { l.Label, l.Url, category = GalleryRules.CategoryOf(l), button = GalleryRules.ButtonOf(l), l.Note }), game = GalleryRules.GameOut(s.Game) })
    };

    static async Task<string?> TeamSeasonAsync(AppDb db, Gallery g) =>
        g.TeamId == null ? null : await db.Teams.AsNoTracking().Where(t => t.Id == g.TeamId).Select(t => t.Season).FirstOrDefaultAsync();

    public static void Map(WebApplication app)
    {
        var admin = app.MapGroup("/api/admin");

        // CSRF defence in depth on top of SameSite=Strict: state-changing calls must carry a custom header.
        admin.AddEndpointFilter(async (ctx, next) =>
        {
            var m = ctx.HttpContext.Request.Method;
            if (m is "POST" or "PUT" or "DELETE" && ctx.HttpContext.Request.Headers["X-Requested-With"] != "pg")
                return Results.BadRequest("missing header");
            return await next(ctx);
        });

        admin.MapPost("/login", async (LoginRequest req, HttpContext ctx, AppConfig cfg, SsoConfig sso, AppDb db, SettingsService settings, AdminCredentials creds) =>
        {
            var ip = ActivityLog.ClientIp(ctx);
            if (!sso.PasswordLogin) return Results.NotFound();
            // both checks always run so the response time does not reveal which one was wrong
            var userOk = cfg.AdminUsername == null || Passwords.FixedEquals(req.Username?.Trim() ?? "", cfg.AdminUsername);
            var passOk = creds.Verify(req.Password) && !creds.SetupRequired;
            if (!(userOk && passOk))
            {
                var recent = await LoginGuard.FailedAsync(ip);
                var mail = settings.Email;
                if (mail.Ready && mail.LoginAlerts)
                {
                    var who = cfg.AdminUsername == null ? "" : $" Username tried: \"{Clip(req.Username)}\".";
                    var country = ctx.Request.Headers["CF-IPCountry"].ToString();
                    await EmailService.QueueAsync(db, mail, "Admin login: wrong " + (cfg.AdminUsername != null && !userOk ? "username or password" : "password"),
                        $"A failed admin sign-in from {ip}{(country.Length > 0 ? " (" + country + ")" : "")} at {DateTime.UtcNow:yyyy-MM-dd HH:mm:ss} UTC.{who} {recent} failed attempt(s) in the last 15 minutes. If this was not you, consider limiting /admin to your own network.");
                }
                return Results.StatusCode(401);
            }
            LoginGuard.Succeeded(ip);
            var id = new ClaimsIdentity([new Claim(ClaimTypes.Name, "admin"), new Claim(ClaimTypes.Role, AccessService.AdminRole)], CookieAuthenticationDefaults.AuthenticationScheme);
            await ctx.SignInAsync(CookieAuthenticationDefaults.AuthenticationScheme, new ClaimsPrincipal(id));
            return Results.NoContent();
        }).RequireRateLimiting("login");

        // First visit: the admin chooses a password. Only from the home network, or with the code from the container log.
        admin.MapPost("/setup", async (SetupRequest req, HttpContext ctx, AdminCredentials creds, SsoConfig sso) =>
        {
            if (!creds.SetupRequired || !sso.PasswordLogin) return Results.NotFound();
            if (!AdminCredentials.IsLocalRequest(ctx) && !Passwords.FixedEquals(req.Code?.Trim() ?? "", creds.SetupCode))
                return Results.Json(new { error = "code", message = "Enter the setup code shown in the container log (Docker tab -> Logs)." }, statusCode: 403);
            if (AdminCredentials.Problem(req.Password) is { } why) return Results.Json(new { error = "weak", message = why }, statusCode: 400);
            creds.Set(req.Password!);
            var id = new ClaimsIdentity([new Claim(ClaimTypes.Name, "admin"), new Claim(ClaimTypes.Role, AccessService.AdminRole)], CookieAuthenticationDefaults.AuthenticationScheme);
            await ctx.SignInAsync(CookieAuthenticationDefaults.AuthenticationScheme, new ClaimsPrincipal(id));
            return Results.NoContent();
        }).RequireRateLimiting("login");

        admin.MapPost("/logout", async (HttpContext ctx) =>
        {
            await ctx.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
            return Results.NoContent();
        });

        admin.MapGet("/me", (HttpContext ctx, AppConfig cfg, SsoConfig sso, AdminCredentials creds) => new
        {
            admin = AccessService.IsAdmin(ctx), userRequired = cfg.AdminUsername != null,
            setupRequired = creds.SetupRequired && sso.PasswordLogin, setupNeedsCode = creds.SetupRequired && !AdminCredentials.IsLocalRequest(ctx),
            passwordFromContainer = creds.FromContainer,
            passwordLogin = sso.PasswordLogin, sso = sso.Enabled,
            signedInAs = ctx.User.Identity?.IsAuthenticated == true && !AccessService.IsAdmin(ctx) ? ctx.User.Identity?.Name : null
        });

        var secured = admin.MapGroup("").RequireAuthorization("Admin");

        secured.MapPost("/password", (ChangePasswordRequest req, AdminCredentials creds) =>
        {
            if (creds.FromContainer) return Results.Json(new { error = "container", message = "The password is set by ADMIN_PASSWORD in the container settings; change it there." }, statusCode: 409);
            if (!creds.Verify(req.Current)) return Results.Json(new { error = "current", message = "The current password is not right." }, statusCode: 403);
            if (AdminCredentials.Problem(req.New) is { } why) return Results.Json(new { error = "weak", message = why }, statusCode: 400);
            creds.Set(req.New!);
            return Results.NoContent();
        }).RequireRateLimiting("login");

        secured.MapGet("/folders", async (AppConfig cfg, AppDb db) =>
        {
            var galleries = await db.Galleries.Select(x => new { x.Id, x.Title, x.Folder }).ToListAsync();
            var taken = galleries.GroupBy(x => x.Folder, StringComparer.OrdinalIgnoreCase)
                .ToDictionary(x => x.Key, x => (x.First().Id, x.First().Title), StringComparer.OrdinalIgnoreCase);
            ((int Id, string Title)? owner, bool inside) OwnerOf(string rel)
            {
                if (taken.TryGetValue(rel, out var own)) return (own, false);
                for (var cut = rel.LastIndexOf('/'); cut > 0; cut = rel.LastIndexOf('/', cut - 1))
                    if (taken.TryGetValue(rel[..cut], out var up)) return (up, true);
                return (null, false);
            }
            var result = new List<object>();
            if (!Directory.Exists(cfg.LibraryRoot)) return Results.Ok(result);
            void Walk(string dir, int depth)
            {
                foreach (var d in Directory.EnumerateDirectories(dir).OrderBy(x => x))
                {
                    if (Scanner.IsHidden(Path.GetFileName(d))) continue;
                    var rel = cfg.Rel(d);
                    // a subfolder of a gallery's folder is already part of that gallery (its photos and sections), so it is not free either
                    var (owner, inside) = OwnerOf(rel);
                    result.Add(new { path = rel, galleryId = owner?.Id, galleryTitle = owner?.Title, inside });
                    if (depth < 2) Walk(d, depth + 1);
                }
            }
            Walk(cfg.LibraryRoot, 0);
            return Results.Ok(result);
        });

        secured.MapGet("/galleries", async (AppDb db, SettingsService settings) =>
        {
            var rows = await db.Galleries.Select(g => new
            {
                g,
                count = g.Photos.Count(p => p.Approved),
                pending = g.Photos.Count(p => !p.Approved && !p.Culled),
                setAside = g.Photos.Count(p => p.Culled),
                rawOnly = g.Photos.Count(p => p.Approved && p.RawRelPath != null && p.RawRelPath == p.RelPath)
            }).ToListAsync();
            var byId = rows.ToDictionary(r => r.g.Id);
            var teamSeasons = await db.Teams.AsNoTracking().ToDictionaryAsync(t => t.Id, t => t.Season);
            return Results.Ok(GalleryRules.OrderGalleries(rows.Select(r => r.g), settings.Home.Order)
                .Select(g => Dto(g, byId[g.Id].count, byId[g.Id].pending, byId[g.Id].rawOnly, settings.Home.Seasons, g.TeamId is { } t ? teamSeasons.GetValueOrDefault(t) : null, byId[g.Id].setAside)));
        });

        // manual gallery order: swap a gallery with its neighbour
        secured.MapPost("/galleries/{id:int}/move", async (int id, MoveInput input, AppDb db, SettingsService settings) =>
        {
            var all = GalleryRules.OrderGalleries(await db.Galleries.ToListAsync(), "manual");
            var idx = all.FindIndex(x => x.Id == id);
            if (idx < 0) return Results.NotFound();
            var to = input.Direction == "up" ? idx - 1 : idx + 1;
            if (to < 0 || to >= all.Count) return Results.NoContent();
            (all[idx], all[to]) = (all[to], all[idx]);
            for (int i = 0; i < all.Count; i++) all[i].SortOrder = i;
            await db.SaveChangesAsync();
            return Results.NoContent();
        });

        // full-size photo shown in the browser (not counted as a download); RAW-only photos show their embedded preview
        secured.MapGet("/photos/{id:int}/full", async (int id, AppDb db, ImageService images) =>
        {
            var p = await db.Photos.FirstOrDefaultAsync(x => x.Id == id);
            if (p == null) return Results.NotFound();
            var path = await images.GetSourceAsync(p);
            if (path == null || !File.Exists(path)) return Results.NotFound();
            return Results.File(path, ImageService.ContentType(Path.GetExtension(path).TrimStart('.')));
        });
        secured.MapGet("/settings/link-previews", (SettingsService settings) => Results.Ok(settings.LinkPreviews));
        // Schedule settings (rescan, backups): editable here unless the container variable fixes them
        secured.MapGet("/settings/library", (SettingsService settings, AppConfig cfg) => Results.Ok(new
        {
            rescanMinutes = cfg.RescanMinutes, backupHours = cfg.BackupHours, backupDaily = cfg.BackupDaily, backupWeekly = cfg.BackupWeekly,
            locked = cfg.Locked.ToArray(), libraryRoot = cfg.LibraryRoot
        }));
        secured.MapPut("/settings/library", (TuningSettings input, SettingsService settings, AppConfig cfg) =>
        {
            settings.SetTuning(input);
            return Results.Ok(new { rescanMinutes = cfg.RescanMinutes, backupHours = cfg.BackupHours, backupDaily = cfg.BackupDaily, backupWeekly = cfg.BackupWeekly, locked = cfg.Locked.ToArray(), libraryRoot = cfg.LibraryRoot });
        });
        secured.MapGet("/settings/privacy", (SettingsService settings) => Results.Ok(new { privacy = settings.Privacy, defaultText = PrivacySettings.DefaultText, maxText = PrivacySettings.MaxText }));
        secured.MapPut("/settings/privacy", (PrivacySettings input, SettingsService settings) => Results.Ok(settings.SetPrivacy(input)));
        secured.MapGet("/privacy/people", async (string? q, AppDb db) => Results.Ok(await Privacy.SearchAsync(db, q ?? "")));
        secured.MapGet("/privacy/person", async (string email, bool? download, AppDb db, HttpContext ctx) =>
        {
            if (!Subscribers.ValidAddress(Privacy.Norm(email))) return Results.BadRequest("Enter a valid email address.");
            var data = await Privacy.ExportAsync(db, email);
            if (download == true)
                ctx.Response.Headers.ContentDisposition = "attachment; filename=\"data-" + Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(Privacy.Norm(email))))[..8].ToLowerInvariant() + ".json\"";
            return Results.Json(data, new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web) { WriteIndented = true });
        });
        secured.MapPost("/privacy/delete", async (PrivacyDeleteInput input, AppDb db, ILogger<Program> log) =>
        {
            if (!Subscribers.ValidAddress(Privacy.Norm(input.Email))) return Results.BadRequest("Enter a valid email address.");
            var r = await Privacy.DeleteAsync(db, input.Email, input.RemoveBlock);
            log.LogInformation("Privacy: removed one person's data ({Comments} comments, {Likes} likes, {Accounts} accounts, {Visits} visits)", r.Comments, r.Likes, r.Accounts, r.Visits);
            return Results.Ok(r);
        });
        secured.MapGet("/settings/updates", (SettingsService settings, UpdateChecker updates) => Results.Ok(new { enabled = settings.Updates.Enabled, latest = updates.Last?.Latest, checkedAt = updates.Last?.CheckedAt, error = updates.Last?.Error }));
        secured.MapPut("/settings/updates", async (UpdateSettings input, SettingsService settings, UpdateChecker updates) =>
        {
            var s = settings.SetUpdates(input);
            if (s.Enabled) await updates.CheckAsync();
            return Results.Ok(new { enabled = s.Enabled, latest = updates.Last?.Latest, checkedAt = updates.Last?.CheckedAt, error = updates.Last?.Error });
        });
        secured.MapPut("/settings/link-previews", (LinkPreviewSettings input, SettingsService settings) => Results.Ok(settings.SetLinkPreviews(input)));
        secured.MapGet("/settings/site", (SettingsService settings) => Results.Ok(new { name = settings.SiteName }));
        secured.MapPut("/settings/site", (SiteInput input, SettingsService settings) => Results.Ok(new { name = settings.SetSiteName(input.Name) }));
        secured.MapGet("/subscribers/count", async (AppDb db) => new
        {
            confirmed = await db.Subscribers.CountAsync(x => x.ConfirmedAt != null && !x.Unsubscribed),
            pending = await db.Subscribers.CountAsync(x => x.ConfirmedAt == null)
        });
        secured.MapGet("/license/acceptances", async (AppDb db, SettingsService settings) =>
        {
            var current = settings.License.ForVisitors(settings.SiteName).Version;
            var total = await db.LicenseAcceptances.CountAsync();
            var recent = await db.LicenseAcceptances.OrderByDescending(a => a.Id).Take(200)
                .Select(a => new { time = a.AcceptedAt, name = a.Name, signedIn = a.Sub != "", current = a.Version == current })
                .ToListAsync();
            return Results.Ok(new { total, recent });
        });
        secured.MapGet("/settings/license", (SettingsService settings) => Results.Ok(new { license = settings.License, defaultText = LicenseSettings.DefaultText, maxText = LicenseSettings.MaxText }));
        secured.MapPut("/settings/license", (LicenseSettings input, SettingsService settings) => Results.Ok(settings.SetLicense(input)));
        secured.MapGet("/settings/theme", (SettingsService settings) => Results.Ok(settings.Theme.ForVisitors()));
        secured.MapPut("/settings/theme", (ThemeSettings input, SettingsService settings) =>
        {
            if (!ThemeSettings.IsValid(input.Default)) return Results.BadRequest("Unknown theme");
            settings.SetTheme(input);
            return Results.Ok(settings.Theme.ForVisitors());
        });
        secured.MapGet("/settings/email", (SettingsService settings) => Results.Ok(settings.Email.ForAdmin()));
        secured.MapGet("/settings/email/presets", () => Results.Ok(EmailHelp.Presets));
        secured.MapPut("/settings/email", (EmailSettings input, SettingsService settings) =>
        {
            var s = input.WithStoredPassword(settings.Email);
            if (s.To.Length > 0 && !EmailHelp.Valid(s.To)) return Results.BadRequest("That recipient address does not look right.");
            if (!EmailHelp.Valid(s.From)) return Results.BadRequest("That sender address does not look right.");
            return Results.Ok(settings.SetEmail(s).ForAdmin());
        });
        secured.MapPost("/settings/email/test", async (EmailSettings input, SettingsService settings) =>
        {
            var s = input.WithStoredPassword(settings.Email);
            if (s.Host.Length == 0) return Results.BadRequest("No mail server is set yet. Pick your email provider, or type the server name.");
            if (!EmailHelp.Valid(s.To)) return Results.BadRequest("Enter the address that should receive alerts first.");
            if (!EmailHelp.Valid(s.From)) return Results.BadRequest("The \"Send from\" address does not look right.");
            if (s.Username.Length > 0 && s.Password.Length == 0) return Results.BadRequest("Enter the password for " + s.Username + ".");
            var err = await EmailService.SendAsync(s, s.To, "Test email from your photo gallery", "If you can read this, the email settings work.");
            return err == null ? Results.Ok(new { sent = true }) : Results.BadRequest(err);
        });
        secured.MapGet("/settings/email/outbox", async (AppDb db) =>
        {
            var rows = await db.EmailOutbox.OrderByDescending(m => m.Id).Take(15).ToListAsync();
            return Results.Ok(rows.Select(m => new { m.Id, m.CreatedAt, m.Subject, m.Attempts, m.SentAt, m.Failed, m.Error }));
        });
        secured.MapGet("/settings/home",(SettingsService settings) => Results.Ok(settings.Home));
        secured.MapPut("/settings/home", (HomeSettings input, SettingsService settings) => Results.Ok(settings.SetHome(input)));

        secured.MapPost("/galleries", async (GalleryInput input, AppDb db, AppConfig cfg, Scanner scanner, SettingsService settings, PlayerTagJobs players, GalleryScans firstScans) =>
        {
            if (string.IsNullOrWhiteSpace(input.Title)) return Results.BadRequest("Title required");
            var wanted = input.Title.Trim().ToLower();
            if (await db.Galleries.AnyAsync(x => x.Title.ToLower() == wanted)) return Results.BadRequest("A gallery with that name already exists");
            var dir = cfg.Resolve(input.Folder ?? "");
            if (dir == null || !Directory.Exists(dir)) return Results.BadRequest("Folder not found in library");
            var newFolder = cfg.Rel(dir);
            var owner = await db.Galleries.Where(x => x.Folder.ToLower() == newFolder.ToLower()).Select(x => x.Title).FirstOrDefaultAsync();
            if (owner != null) return Results.BadRequest($"That folder already belongs to the gallery \"{owner}\"");
            // a folder inside another gallery's folder: its photos already show in that gallery
            var parentOwner = (await db.Galleries.Select(x => new { x.Title, x.Folder }).ToListAsync())
                .FirstOrDefault(x => x.Folder.Length > 0 && newFolder.StartsWith(x.Folder + "/", StringComparison.OrdinalIgnoreCase));
            if (parentOwner != null) return Results.BadRequest($"That folder is inside the folder of the gallery \"{parentOwner.Title}\", so its photos already show there");

            var baseSlug = Slugify(string.IsNullOrWhiteSpace(input.Slug) ? input.Title : input.Slug);
            var slug = baseSlug;
            for (int i = 2; await db.Galleries.AnyAsync(g => g.Slug == slug); i++) slug = $"{baseSlug}-{i}";

            // a preset fills in the settings first (null: the default preset, "": none); anything sent with the request wins
            var presets = settings.Presets;
            var presetId = input.PresetId ?? presets.DefaultId;
            var preset = string.IsNullOrEmpty(presetId) ? null : presets.Items.FirstOrDefault(p => p.Id == presetId);
            if (preset == null && !string.IsNullOrEmpty(input.PresetId)) return Results.BadRequest("That preset no longer exists. Reload the page.");

            var maxOrder = await db.Galleries.AnyAsync() ? await db.Galleries.MaxAsync(x => x.SortOrder) : -1;
            var g = new Gallery { SortOrder = maxOrder + 1, Title = input.Title.Trim(), Slug = slug, Folder = cfg.Rel(dir), Description = input.Description ?? "" };
            if (preset != null) await GalleryPresets.ApplyAsync(db, preset, g);
            // the team and jersey chosen in the New gallery form win over the preset's, so the first check reads the right colours
            if (input.Team != null)
            {
                if (input.Team.Id != null && !await db.Teams.AnyAsync(t => t.Id == input.Team.Id)) return Results.BadRequest("That team no longer exists. Reload the page.");
                g.TeamId = input.Team.Id;
                var kit = (input.Team.Kit ?? "").Trim();
                g.TeamKit = g.TeamId == null ? "" : kit.Length > 200 ? kit[..200] : kit;
            }
            if (input.Visibility != null) g.Visibility = input.Visibility.Value;
            if (input.AllowDownload != null) g.AllowDownload = input.AllowDownload.Value;
            if (input.AllowRaw != null) g.AllowRaw = input.AllowRaw.Value;
            if (input.AllowZip != null) g.AllowZip = input.AllowZip.Value;
            if (input.AllowGuestUpload != null) g.AllowGuestUpload = input.AllowGuestUpload.Value;
            if (input.WatermarkView != null) g.WatermarkView = input.WatermarkView.Value;
            if (input.WatermarkDownload != null) g.WatermarkDownload = input.WatermarkDownload.Value;
            if (input.RawMatchMode != null) g.RawMatchMode = input.RawMatchMode.Value;
            if (!string.IsNullOrEmpty(input.Password)) g.PasswordHash = Passwords.Hash(input.Password);
            db.Galleries.Add(g);
            await db.SaveChangesAsync();
            if (preset != null) await GalleryPresets.ApplyLinksAsync(db, preset, g);
            // the New gallery form opens the settings straight away and the scan runs behind it (its page shows the progress)
            if (input.ScanLater == true)
            {
                firstScans.StartFirstScan(g.Id);
                return Results.Ok(new { gallery = Dto(g, 0, 0, 0, settings.Home.Seasons, await TeamSeasonAsync(db, g)), scanning = true });
            }
            var scan = await scanner.ScanAsync(db, g);
            await Subscribers.NewGalleryAsync(db, settings, g);
            if (g.TeamId != null) await players.AutoStartAsync(db, g, settings.Vision);
            return Results.Ok(new { gallery = Dto(g, scan.Total, 0, scan.RawOnly, settings.Home.Seasons, await TeamSeasonAsync(db, g)), scan });
        });

        secured.MapPut("/galleries/{id:int}", async (int id, GalleryInput input, AppDb db, AppConfig cfg, Scanner scanner, ThumbnailService thumbs, SettingsService settings) =>
        {
            var g = await db.Galleries.FindAsync(id);
            if (g == null) return Results.NotFound();
            var folderChanged = false;
            if (!string.IsNullOrWhiteSpace(input.Folder))
            {
                var dir = cfg.Resolve(input.Folder);
                if (dir == null || !Directory.Exists(dir)) return Results.BadRequest("Folder not found in library");
                var rel = cfg.Rel(dir);
                if (!string.Equals(rel, g.Folder, StringComparison.OrdinalIgnoreCase))
                {
                    var owner = await db.Galleries.Where(x => x.Id != g.Id && x.Folder.ToLower() == rel.ToLower()).Select(x => x.Title).FirstOrDefaultAsync();
                    if (owner != null) return Results.BadRequest($"That folder already belongs to the gallery \"{owner}\"");
                    var parentOwner = (await db.Galleries.Where(x => x.Id != g.Id).Select(x => new { x.Title, x.Folder }).ToListAsync())
                        .FirstOrDefault(x => x.Folder.Length > 0 && rel.StartsWith(x.Folder + "/", StringComparison.OrdinalIgnoreCase));
                    if (parentOwner != null) return Results.BadRequest($"That folder is inside the folder of the gallery \"{parentOwner.Title}\", so its photos already show there");
                    g.Folder = rel;
                    folderChanged = true;
                }
            }
            if (input.Title != null)
            {
                var newTitle = input.Title.Trim();
                if (newTitle.Length == 0) return Results.BadRequest("Title required");
                var lowered = newTitle.ToLower();
                if (await db.Galleries.AnyAsync(x => x.Id != g.Id && x.Title.ToLower() == lowered)) return Results.BadRequest("A gallery with that name already exists");
                g.Title = newTitle;
            }
            if (input.Description != null) g.Description = input.Description;
            if (!string.IsNullOrWhiteSpace(input.Slug))
            {
                var s = Slugify(input.Slug);
                if (s != g.Slug && await db.Galleries.AnyAsync(x => x.Slug == s)) return Results.BadRequest("Slug in use");
                g.Slug = s;
            }
            if (input.Visibility != null && input.Visibility != g.Visibility) { g.Visibility = input.Visibility.Value; g.AccessStamp = Guid.NewGuid().ToString("N"); }
            if (input.Password != null)
            {
                g.PasswordHash = input.Password == "" ? null : Passwords.Hash(input.Password);
                g.AccessStamp = Guid.NewGuid().ToString("N");
            }
            if (input.AllowDownload != null) g.AllowDownload = input.AllowDownload.Value;
            if (input.AllowRaw != null) g.AllowRaw = input.AllowRaw.Value;
            if (input.AllowZip != null) g.AllowZip = input.AllowZip.Value;
            if (input.AllowGuestUpload != null) g.AllowGuestUpload = input.AllowGuestUpload.Value;
            if (input.AllowLikes != null) g.AllowLikes = input.AllowLikes.Value;
            if (input.AllowComments != null) g.AllowComments = input.AllowComments.Value;
            if (input.AllowFeedback != null) g.AllowFeedback = input.AllowFeedback.Value;
            if (input.ShowLikeCounts != null) g.ShowLikeCounts = input.ShowLikeCounts.Value;
            if (input.WatermarkView != null) g.WatermarkView = input.WatermarkView.Value;
            if (input.WatermarkDownload != null) g.WatermarkDownload = input.WatermarkDownload.Value;
            if (input.RawMatchMode != null) g.RawMatchMode = input.RawMatchMode.Value;
            if (input.HideRawOnly != null) g.HideRawOnly = input.HideRawOnly.Value;
            if (input.SortMode != null) g.SortMode = input.SortMode.Value;
            if (input.SortDesc != null) g.SortDesc = input.SortDesc.Value;
            if (input.Layout is { } lay && Enum.IsDefined(lay)) g.Layout = lay;
            if (input.Location != null) g.Location = input.Location.Trim();
            if (input.Season != null) g.Season = GalleryRules.CleanSeason(input.Season);
            if (input.Game != null) g.Game = GalleryRules.SaveGame(input.Game);
            async Task<List<GalleryRules.FootageLink>> ToLinks(IEnumerable<LinkItem>? links)
            {
                var items = new List<GalleryRules.FootageLink>();
                foreach (var l in links ?? [])
                {
                    var label = l.Label ?? "";
                    // an empty label on a YouTube link is filled with the video's own title
                    if (label.Trim().Length == 0 && GalleryRules.YouTubeId(l.Url) is { } vid) label = await YouTubeTitle(vid) ?? "";
                    items.Add(new GalleryRules.FootageLink(label, l.Url ?? "", l.Category, l.Button, l.Note));
                }
                return items;
            }
            if (input.FootageLinks != null)
            {
                g.FootageLinks = GalleryRules.CleanLinks(await ToLinks(input.FootageLinks));
                if (settings.LinkPreviews.Enabled)
                    ExternalLinkPreviews.EnsureInBackground(cfg, GalleryRules.Links(g).Where(l => GalleryRules.CategoryOf(l) == "external").Select(l => l.Url));
            }
            if (input.Sections != null)
            {
                var sections = new List<GalleryRules.GallerySection>();
                foreach (var s in input.Sections)
                    sections.Add(new GalleryRules.GallerySection(s.Folder ?? "", s.Title ?? "", await ToLinks(s.Links), s.Game));
                g.Sections = GalleryRules.CleanSections(sections);
            }
            if (input.EventDate != null) g.EventDate = DateTime.TryParse(input.EventDate, null, System.Globalization.DateTimeStyles.AdjustToUniversal | System.Globalization.DateTimeStyles.AssumeUniversal, out var ed) ? ed : null;
            if (input.ExpiresAt != null) g.ExpiresAt = DateTime.TryParse(input.ExpiresAt, null, System.Globalization.DateTimeStyles.AdjustToUniversal | System.Globalization.DateTimeStyles.AssumeUniversal, out var ex) ? ex : null;
            if (input.EventEndDate != null) g.EventEndDate = DateTime.TryParse(input.EventEndDate, null, System.Globalization.DateTimeStyles.AdjustToUniversal | System.Globalization.DateTimeStyles.AssumeUniversal, out var ee) ? ee : null;
            // the last day only means something after the first day
            if (g.EventEndDate != null && (g.EventDate == null || g.EventEndDate.Value.Date <= g.EventDate.Value.Date)) g.EventEndDate = null;
            if (input.CoverMode != null && Enum.IsDefined(input.CoverMode.Value)) g.CoverMode = input.CoverMode.Value;
            if (input.AllowedSizes != null) g.AllowedSizes = string.Join(',', input.AllowedSizes.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Where(s => int.TryParse(s, out _)));
            if (input.AllowedFormats != null) g.AllowedFormats = string.Join(',', input.AllowedFormats.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Select(s => s.ToLowerInvariant()).Where(s => ImageService.LosslessFormats.Contains(s)));
            await db.SaveChangesAsync();
            if (input.WatermarkView == true) thumbs.Enqueue(g.Id);
            if (folderChanged)
            {
                g.CoverPhotoId = null; // old cover belonged to the previous folder
                g.CoverMode = CoverMode.WithPhotos;
                await db.SaveChangesAsync();
                await scanner.ScanAsync(db, g);
            }
            return Results.Ok(Dto(g, await db.Photos.CountAsync(p => p.GalleryId == id && p.Approved), await db.Photos.CountAsync(p => p.GalleryId == id && !p.Approved && !p.Culled), await db.Photos.CountAsync(p => p.GalleryId == id && p.Approved && p.RawRelPath != null && p.RawRelPath == p.RelPath), settings.Home.Seasons, await TeamSeasonAsync(db, g), await db.Photos.CountAsync(p => p.GalleryId == id && p.Culled)));
        });

        // Removes the gallery and cached derivatives. Original files in the library are never touched.
        secured.MapDelete("/galleries/{id:int}", async (int id, AppDb db, AppConfig cfg) =>
        {
            var g = await db.Galleries.Include(x => x.Photos).FirstOrDefaultAsync(x => x.Id == id);
            if (g == null) return Results.NotFound();
            foreach (var p in g.Photos)
            {
                var d = Path.Combine(cfg.CacheDir, "variants", p.Id.ToString());
                if (Directory.Exists(d)) try { Directory.Delete(d, true); } catch { }   // cache only; a thumbnail may be mid-write
            }
            await db.Favorites.Where(f => f.GalleryId == id).ExecuteDeleteAsync();
            await db.FavoriteOwners.Where(o => o.GalleryId == id).ExecuteDeleteAsync();
            await db.GalleryTags.Where(t => t.GalleryId == id).ExecuteDeleteAsync();
            await db.GalleryGroups.Where(x => x.GalleryId == id).ExecuteDeleteAsync();
            await db.CommentEvents.Where(e => e.GalleryId == id).ExecuteDeleteAsync();   // the log goes with the gallery
            await db.Comments.Where(c => c.GalleryId == id).ExecuteDeleteAsync();
            db.Galleries.Remove(g);
            await db.SaveChangesAsync();
            return Results.NoContent();
        });

        secured.MapPost("/galleries/{id:int}/scan", async (int id, AppDb db, Scanner scanner, SettingsService settings) =>
        {
            var g = await db.Galleries.FindAsync(id);
            if (g == null) return Results.NotFound();
            try { var r = await scanner.ScanAsync(db, g); await Subscribers.NewPhotosAsync(db, settings, g, r.Added); return Results.Ok(r); }
            catch (DirectoryNotFoundException e) { return Results.BadRequest(e.Message); }
        });

        // How the first scan of a gallery made with "scan later" is going: running, done (with what it found) or failed.
        // Not running and no result: no such scan since the app started.
        secured.MapGet("/galleries/{id:int}/first-scan", (int id, GalleryScans firstScans) =>
        {
            var st = firstScans.Get(id);
            return Results.Ok(new { running = st?.Running ?? false, result = st?.Result, error = st?.Error });
        });

        // The sub folders of the gallery folder that hold photos, in natural order (Game 2 before Game 10), for setting up sections.
        secured.MapGet("/galleries/{id:int}/subfolders", async (int id, AppDb db) =>
        {
            var g = await db.Galleries.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id);
            if (g == null) return Results.NotFound();
            var paths = await db.Photos.AsNoTracking().Where(p => p.GalleryId == id && !p.IsGuest).Select(p => p.RelPath).ToListAsync();
            var groups = paths.GroupBy(p => GalleryRules.SectionOf(g, p), StringComparer.OrdinalIgnoreCase)
                .Where(x => x.Key.Length > 0).OrderBy(x => x.Key, new GalleryRules.NaturalComparer())
                .Select(x => new { folder = x.Key, count = x.Count() }).ToList();
            return Results.Ok(new { folders = groups, loose = paths.Count(p => GalleryRules.SectionOf(g, p).Length == 0) });
        });

        secured.MapPut("/galleries/{id:int}/cover", async (int id, CoverInput input, AppDb db) =>
        {
            var g = await db.Galleries.FindAsync(id);
            if (g == null || !await db.Photos.AnyAsync(p => p.Id == input.PhotoId && p.GalleryId == id && p.Approved)) return Results.NotFound();
            g.CoverPhotoId = input.PhotoId;
            g.CoverMode = CoverMode.WithPhotos;   // a newly chosen cover is a normal photo until the admin sets it to cover only
            await db.SaveChangesAsync();
            return Results.NoContent();
        });

        // --- people allowed into a Restricted gallery (email addresses, which may not have signed in yet) ---
        secured.MapGet("/galleries/{id:int}/people", async (int id, AppDb db) =>
        {
            var g = await db.Galleries.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id);
            return g == null ? Results.NotFound() : Results.Ok(GalleryPeople.Parse(g.AllowedEmails));
        });

        // replaces the whole list
        secured.MapPut("/galleries/{id:int}/people", async (int id, PeopleInput input, HttpContext ctx, AppDb db) =>
        {
            if (ctx.Request.Headers["X-Requested-With"] != "pg") return Results.BadRequest("missing header");
            var g = await db.Galleries.FirstOrDefaultAsync(x => x.Id == id);
            if (g == null) return Results.NotFound();
            var list = GalleryPeople.Clean(input.Emails);
            if (list == null) return Results.BadRequest("One of the addresses is not a valid email address.");
            if (list.Count > GalleryPeople.Max) return Results.BadRequest($"Up to {GalleryPeople.Max} addresses.");
            g.AllowedEmails = string.Join('\n', list);
            await db.SaveChangesAsync();
            return Results.Ok(list);
        });

        // --- share links ---
        secured.MapGet("/galleries/{id:int}/links", async (int id, AppDb db) =>
            Results.Ok(await db.ShareLinks.Where(l => l.GalleryId == id).OrderByDescending(l => l.CreatedAt)
                .Select(l => new { l.Id, l.Token, l.Label, l.ExpiresAt, l.MaxDownloads, l.DownloadCount, l.Revoked, l.CreatedAt }).ToListAsync()));

        secured.MapPost("/galleries/{id:int}/links", async (int id, LinkInput input, AppDb db) =>
        {
            if (!await db.Galleries.AnyAsync(g => g.Id == id)) return Results.NotFound();
            var link = new ShareLink
            {
                GalleryId = id, Token = Passwords.NewToken(), Label = input.Label ?? "",
                ExpiresAt = input.ExpiresInDays is > 0 ? DateTime.UtcNow.AddDays(input.ExpiresInDays.Value) : null,
                MaxDownloads = input.MaxDownloads is > 0 ? input.MaxDownloads : null
            };
            db.ShareLinks.Add(link);
            await db.SaveChangesAsync();
            return Results.Ok(new { link.Id, link.Token, link.Label, link.ExpiresAt, link.MaxDownloads, link.DownloadCount, link.Revoked, link.CreatedAt });
        });

        secured.MapDelete("/links/{id:int}", async (int id, AppDb db) =>
        {
            var l = await db.ShareLinks.FindAsync(id);
            if (l == null) return Results.NotFound();
            l.Revoked = true;
            await db.SaveChangesAsync();
            return Results.NoContent();
        });

        // --- favorites chosen by visitors ---
        secured.MapGet("/galleries/{id:int}/favorites", async (int id, AppDb db) =>
        {
            var favs = await db.Favorites.AsNoTracking().Where(f => f.GalleryId == id).ToListAsync();
            var photoIds = favs.Select(f => f.PhotoId).Distinct().ToList();
            var photos = await db.Photos.AsNoTracking().Where(p => photoIds.Contains(p.Id)).Select(p => new { p.Id, p.Name, p.RawRelPath }).ToDictionaryAsync(p => p.Id);
            var owners = await db.FavoriteOwners.AsNoTracking().Where(o => o.GalleryId == id).ToDictionaryAsync(o => o.VisitorId, o => o.Name);
            var vids = favs.Select(f => f.VisitorId).Distinct().ToList();
            var seen = (await db.Visits.AsNoTracking().Where(v => v.GalleryId == id && vids.Contains(v.VisitorId)).Select(v => new { v.VisitorId, v.Ip, v.Country, v.UserAgent, v.Time }).ToListAsync())
                .GroupBy(v => v.VisitorId).ToDictionary(grp => grp.Key, grp => grp.OrderByDescending(v => v.Time).First());
            DateTime Utc(DateTime d) => DateTime.SpecifyKind(d, DateTimeKind.Utc);

            var lists = favs.GroupBy(f => f.VisitorId).Select(grp =>
            {
                seen.TryGetValue(grp.Key, out var s);
                return new
                {
                    visitorId = grp.Key, name = owners.TryGetValue(grp.Key, out var n) ? n : "",
                    count = grp.Count(), updated = Utc(grp.Max(f => f.CreatedAt)),
                    ip = s?.Ip ?? "", country = s?.Country ?? "", userAgent = s?.UserAgent ?? "",
                    photos = grp.OrderBy(f => f.CreatedAt).Where(f => photos.ContainsKey(f.PhotoId)).Select(f => new
                    {
                        id = f.PhotoId, name = photos[f.PhotoId].Name,
                        raw = photos[f.PhotoId].RawRelPath != null ? Path.GetFileName(photos[f.PhotoId].RawRelPath!) : ""
                    }).ToList()
                };
            }).OrderByDescending(x => x.updated).ToList();

            var top = favs.GroupBy(f => f.PhotoId).Where(grp => photos.ContainsKey(grp.Key))
                .Select(grp => new { photoId = grp.Key, name = photos[grp.Key].Name, count = grp.Count() })
                .OrderByDescending(x => x.count).ThenBy(x => x.name).Take(30).ToList();
            return Results.Ok(new { lists, top });
        });

        // comments can be switched off for a single photo, whatever the gallery says
        secured.MapPut("/photos/{id:int}/comments", async (int id, CommentSwitch input, AppDb db) =>
        {
            var p = await db.Photos.FindAsync(id);
            if (p == null) return Results.NotFound();
            p.CommentsOff = input.Off;
            await db.SaveChangesAsync();
            return Results.Ok(new { commentsOff = p.CommentsOff });
        });

        // --- guest upload moderation ---
        secured.MapPost("/photos/{id:int}/approve", async (int id, AppDb db, PlayerTagJobs players, SettingsService settings) =>
        {
            var p = await db.Photos.FindAsync(id);
            if (p == null) return Results.NotFound();
            p.Approved = true;
            p.Culled = false;
            await db.SaveChangesAsync();
            if (await db.Galleries.FindAsync(p.GalleryId) is { } pg) await players.AutoStartAsync(db, pg, settings.Vision);
            return Results.NoContent();
        });

        secured.MapDelete("/photos/{id:int}", async (int id, AppDb db, AppConfig cfg) =>
        {
            var p = await db.Photos.FindAsync(id);
            if (p == null) return Results.NotFound();
            if (!p.IsGuest) return Results.BadRequest("Only guest uploads can be deleted here; originals are never removed.");
            var path = cfg.ResolvePhoto(p, p.RelPath);
            if (path != null && File.Exists(path)) File.Delete(path);
            var d = Path.Combine(cfg.CacheDir, "variants", p.Id.ToString());
            if (Directory.Exists(d)) try { Directory.Delete(d, true); } catch { }
            db.Photos.Remove(p);
            await db.SaveChangesAsync();
            return Results.NoContent();
        });

        // --- RAW linking (for RAW files whose name does not match automatically) ---
        secured.MapPost("/photos/{id:int}/link-raw", async (int id, LinkRawInput input, AppDb db, AppConfig cfg) =>
        {
            var target = await db.Photos.FindAsync(id);
            var raw = await db.Photos.FindAsync(input.RawPhotoId);
            if (target == null || raw == null || target.GalleryId != raw.GalleryId || target.IsGuest) return Results.NotFound();
            if (!raw.RawOnly) return Results.BadRequest("Selected item is not a RAW-only photo");
            if (target.RawOnly) return Results.BadRequest("Pick a processed image (PNG/JPEG) as the target");
            target.RawRelPath = raw.RelPath;
            target.TakenFromRaw = false;   // its shooting time now comes from the newly linked RAW
            target.RawLocked = true;
            var d = Path.Combine(cfg.CacheDir, "variants", raw.Id.ToString());
            if (Directory.Exists(d)) try { Directory.Delete(d, true); } catch { }
            db.Photos.Remove(raw);
            await db.SaveChangesAsync();
            return Results.NoContent();
        });

        secured.MapDelete("/photos/{id:int}/link-raw", async (int id, AppDb db, Scanner scanner) =>
        {
            var p = await db.Photos.Include(x => x.Gallery).FirstOrDefaultAsync(x => x.Id == id);
            if (p?.Gallery == null || p.RawRelPath == null || p.RawOnly) return Results.NotFound();
            p.RawRelPath = null;
            p.RawLocked = true; // stays unlinked on later scans
            await db.SaveChangesAsync();
            await scanner.ScanAsync(db, p.Gallery); // brings the freed RAW back as a RAW-only photo
            return Results.NoContent();
        });

        // --- settings ---
        secured.MapGet("/settings", (SettingsService settings, ImageService images) =>
            Results.Ok(new { watermark = settings.Watermark, hasPng = images.HasWatermarkPng }));

        secured.MapPut("/settings/watermark", async (WatermarkSettings input, SettingsService settings, AppDb db, ThumbnailService thumbs) =>
        {
            var saved = settings.SetWatermark(input);
            foreach (var gid in await db.Galleries.Where(g => g.WatermarkView).Select(g => g.Id).ToListAsync()) thumbs.Enqueue(gid);
            return Results.Ok(saved);
        });

        // --- thumbnail cache ---
        secured.MapGet("/cache", async (CacheService cache, ThumbnailService thumbs) =>
        {
            var s = await cache.StatsAsync();
            return Results.Ok(new { bytes = s.Bytes, files = s.Files, staleFiles = s.StaleFiles, staleBytes = s.StaleBytes, busyGalleries = thumbs.BusyGalleries, missing = s.Missing });
        });

        secured.MapPost("/cache/clean", async (CacheService cache) => Results.Ok(await cache.CleanAsync()));

        secured.MapPost("/cache/rebuild-all", async (AppDb db, ThumbnailService thumbs) =>
        {
            var ids = await db.Galleries.Select(g => g.Id).ToListAsync();
            foreach (var gid in ids) thumbs.Enqueue(gid, force: true);
            return Results.Ok(new { galleries = ids.Count });
        });

        // fetch the current YouTube preview image again for every video in the gallery
        // ?folder= refreshes one section's links only; without it, every link of the gallery and its sections
        secured.MapPost("/galleries/{id:int}/video-thumbnails/refresh", async (int id, string? folder, AppDb db, AppConfig cfg, SettingsService settings) =>
        {
            var g = await db.Galleries.FirstOrDefaultAsync(x => x.Id == id);
            if (g == null) return Results.NotFound();
            var all = folder == null ? GalleryRules.AllLinks(g)
                : GalleryRules.Sections(g).Where(s => string.Equals(s.Folder, folder, StringComparison.OrdinalIgnoreCase)).SelectMany(s => s.Links ?? new()).ToList();
            var ids = all.Select(l => GalleryRules.YouTubeId(l.Url)).Where(v => v != null).Select(v => v!).Distinct().ToList();
            var refreshed = 0;
            foreach (var vid in ids) if (await VideoThumbs.RefreshAsync(cfg, vid)) refreshed++;
            // External links get their title and picture fetched again as well
            var urls = settings.LinkPreviews.Enabled
                ? all.Where(l => GalleryRules.CategoryOf(l) == "external").Select(l => l.Url).Distinct().ToList()
                : new List<string>();
            var previewsRefreshed = 0;
            foreach (var u in urls) if (await ExternalLinkPreviews.RefreshAsync(cfg, u)) previewsRefreshed++;
            return Results.Ok(new { videos = ids.Count, refreshed, links = urls.Count, linksRefreshed = previewsRefreshed });
        });

        // does each link on the gallery still open?
        secured.MapGet("/galleries/{id:int}/links/health", async (int id, AppDb db, AppConfig cfg, SettingsService settings) =>
        {
            var g = await db.Galleries.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id);
            return g == null ? Results.NotFound() : Results.Ok(new { enabled = settings.LinkPreviews.Enabled, items = LinkHealth.Report(cfg, g) });
        });
        secured.MapPost("/galleries/{id:int}/links/check", async (int id, AppDb db, AppConfig cfg, SettingsService settings) =>
        {
            var g = await db.Galleries.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id);
            if (g == null) return Results.NotFound();
            var enabled = settings.LinkPreviews.Enabled;
            if (enabled) foreach (var url in GalleryRules.AllLinks(g).Select(l => l.Url).Distinct()) await LinkHealth.CheckAsync(cfg, url, manual: true);
            return Results.Ok(new { enabled, items = LinkHealth.Report(cfg, g) });
        });

        secured.MapGet("/galleries/{id:int}/thumbnails", async (int id, ThumbnailService thumbs, CacheService cache) =>
        {
            var s = thumbs.Status(id);
            return Results.Ok(new { s.Total, s.Done, s.Running, s.Queued, missing = await cache.MissingAsync(id) });
        });

        // builds only what is not cached yet (rebuild deletes first)
        secured.MapPost("/galleries/{id:int}/thumbnails/generate", async (int id, AppDb db, ThumbnailService thumbs) =>
        {
            if (!await db.Galleries.AnyAsync(g => g.Id == id)) return Results.NotFound();
            thumbs.Enqueue(id);
            return Results.Accepted();
        });

        secured.MapPost("/cache/generate-all", async (AppDb db, ThumbnailService thumbs) =>
        {
            var ids = await db.Galleries.Select(g => g.Id).ToListAsync();
            foreach (var gid in ids) thumbs.Enqueue(gid);
            return Results.Ok(new { galleries = ids.Count });
        });

        secured.MapPost("/galleries/{id:int}/thumbnails/rebuild", async (int id, AppDb db, ThumbnailService thumbs) =>
        {
            if (!await db.Galleries.AnyAsync(g => g.Id == id)) return Results.NotFound();
            thumbs.Enqueue(id, force: true);
            return Results.Accepted();
        });

        // renders a sample photo with unsaved settings so the admin can tune them
        secured.MapPost("/settings/watermark/preview", async (WatermarkSettings input, AppDb db, ImageService images) =>
        {
            var p = await db.Photos.Where(x => x.Approved && !x.IsGuest && (x.RawRelPath == null || x.RawRelPath != x.RelPath))
                .OrderBy(x => x.Id).FirstOrDefaultAsync();
            p ??= await db.Photos.OrderBy(x => x.Id).FirstOrDefaultAsync();
            if (p == null) return Results.NotFound("Add a gallery with photos first");
            var bytes = await images.PreviewWatermarkAsync(p, input);
            return bytes == null ? Results.NotFound() : Results.File(bytes, "image/webp");
        });

        secured.MapPost("/settings/watermark/png", async (HttpContext ctx, AppConfig cfg) =>
        {
            var form = await ctx.Request.ReadFormAsync();
            var f = form.Files.FirstOrDefault();
            if (f == null || f.Length > 2_000_000) return Results.BadRequest("PNG up to 2 MB required");
            await using var ms = new MemoryStream();
            await f.CopyToAsync(ms);
            var b = ms.ToArray();
            if (b.Length < 8 || b[0] != 0x89 || b[1] != 0x50 || b[2] != 0x4E || b[3] != 0x47) return Results.BadRequest("Not a PNG file");
            await File.WriteAllBytesAsync(cfg.WatermarkImagePath, b);
            return Results.NoContent();
        }).DisableAntiforgery();

        secured.MapDelete("/settings/watermark/png", (AppConfig cfg) =>
        {
            if (File.Exists(cfg.WatermarkImagePath)) File.Delete(cfg.WatermarkImagePath);
            return Results.NoContent();
        });
    }
}
