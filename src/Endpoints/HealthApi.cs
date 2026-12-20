using System.Diagnostics;
using Microsoft.EntityFrameworkCore;

namespace PhotoGallery;

/// <summary>The admin overview: a short list of checks that say whether the app is healthy, each with a status colour.</summary>
public static class HealthApi
{
    // ok = green, warn = amber, bad = red, off = grey (switched off on purpose)
    record Check(string Id, string Group, string Label, string Status, string Value, string Detail, string? Link = null);

    static Check DiskCheck(string id, string label, string path, string what)
    {
        try
        {
            // On Linux the path root of a folder is "/", which is the container's own disk (on Unraid the
            // Docker vDisk), not the mapped folder. DriveInfo with the folder itself asks that folder's
            // filesystem (statvfs), which is what we want to report.
            var drive = new DriveInfo(OperatingSystem.IsWindows() ? Path.GetPathRoot(path) ?? path : path);
            var free = drive.AvailableFreeSpace; var total = drive.TotalSize;
            var pct = total > 0 ? (double)free / total * 100 : 100;
            var status = free < 1L << 30 || pct < 3 ? "bad" : free < 5L << 30 || pct < 10 ? "warn" : "ok";
            return new Check(id, "Storage", label, status, $"{fmt(free)} free", $"{pct:0}% of {fmt(total)} is free on the disk that holds {path} ({what}).");
        }
        catch { return new Check(id, "Storage", label, "off", "Unknown", $"The free space of {path} could not be read."); }
    }

    static int Rank(string status) => status switch { "bad" => 3, "warn" => 2, "ok" => 1, _ => 0 };

    public static void Map(WebApplication app)
    {
        var g = app.MapGroup("/api/admin/health").RequireAuthorization("Admin");

        g.MapGet("", async (AppDb db, AppConfig cfg, SsoConfig sso, SettingsService settings, CacheService cache, ThumbnailService thumbs, BackupService backups, AdminCredentials creds, ProxyWatch proxyWatch, UpdateChecker updates, Reachability reach) =>
        {
            var checks = new List<Check>();
            var now = DateTime.UtcNow;

            // --- storage ---
            const string fixCmd = "In the Unraid terminal run: chown -R 99:100 /mnt/user/appdata/photogallery (and make sure the photo share is readable by user nobody, uid 99).";
            var access = FolderAccess.Probe(cfg);
            var libraryOk = access.LibraryReadable;
            checks.Add(libraryOk
                ? new Check("library", "Storage", "Photo library", "ok", "Reachable", cfg.LibraryRoot)
                : Directory.Exists(cfg.LibraryRoot)
                    ? new Check("library", "Storage", "Photo library", "bad", "Cannot read", $"The app is not allowed to read {cfg.LibraryRoot}. It runs as user nobody (uid 99, group users), so that user needs read access to the photo share. See Troubleshooting -> Permissions.")
                    : new Check("library", "Storage", "Photo library", "bad", "Not found", $"The folder {cfg.LibraryRoot} cannot be read. Is the share mounted?"));
            checks.Add(access.DataWritable
                ? new Check("datadir", "Storage", "App data folder", "ok", "Writable", cfg.DataDir)
                : new Check("datadir", "Storage", "App data folder", "bad", "Cannot write", $"The app cannot write to {cfg.DataDir}, so the database, thumbnails and settings cannot be saved. {fixCmd}"));

            // One check per mapped folder: /data (database, thumbnails) and the photo library are usually
            // separate mounts, so each gets its own free-space reading.
            checks.Add(DiskCheck("disk", "Disk space for data and thumbnails", cfg.DataDir, "the database and thumbnail cache"));
            checks.Add(DiskCheck("disk-photos", "Disk space for photos", cfg.LibraryRoot, "your photos"));

            if (!backups.Enabled) checks.Add(new Check("backup", "Storage", "Database backup", "off", "Off", "BACKUP_HOURS is 0, so no snapshots are made.", "/admin/stats"));
            else
            {
                var newest = backups.List().FirstOrDefault();
                var limit = TimeSpan.FromHours(cfg.BackupHours * 1.5);
                if (newest == null)
                    checks.Add(backups.LastError != null
                        ? new Check("backup", "Storage", "Database backup", "bad", "Failed", "No backup exists and the last attempt failed: " + backups.LastError, "/admin/stats")
                        : new Check("backup", "Storage", "Database backup", "warn", "None yet", "The first backup is made a few minutes after the app starts.", "/admin/stats"));
                else
                {
                    var age = now - newest.Time;
                    var status = age <= limit ? "ok" : backups.LastError != null || age > limit * 2 ? "bad" : "warn";
                    var detail = $"Newest snapshot {newest.Time.ToLocalTime():g}, {fmt(newest.Bytes)}." + (status == "ok" ? "" : backups.LastError != null ? " The last attempt failed: " + backups.LastError : " Backups are overdue.");
                    checks.Add(new Check("backup", "Storage", "Database backup", status, Ago(age), detail, "/admin/stats"));
                }
            }

            int missing = 0;
            try { missing = await cache.MissingAsync(null); } catch { }
            var busy = thumbs.BusyGalleries;
            checks.Add(busy > 0
                ? new Check("thumbs", "Storage", "Thumbnails", "warn", "Building", $"{busy} {(busy == 1 ? "gallery is" : "galleries are")} building thumbnails now; {missing} photos still need them.", "/admin/settings/cache")
                : missing > 0
                    ? new Check("thumbs", "Storage", "Thumbnails", "warn", $"{missing} missing", "Some photos have no thumbnail yet and will load slowly the first time.", "/admin/settings/cache")
                    : new Check("thumbs", "Storage", "Thumbnails", "ok", "Complete", "Every approved photo has its thumbnails."));

            // --- galleries ---
            var galleries = await db.Galleries.AsNoTracking().Select(x => new { x.Id, x.Title, x.Folder, x.ExpiresAt }).ToListAsync();
            var expired = galleries.Count(x => x.ExpiresAt != null && x.ExpiresAt <= now);
            var soon = galleries.Count(x => x.ExpiresAt != null && x.ExpiresAt > now && x.ExpiresAt <= now.AddDays(7));
            var lost = libraryOk ? galleries.Where(x => !Directory.Exists(Path.Combine(cfg.LibraryRoot, x.Folder))).Select(x => x.Title).ToList() : new List<string>();
            checks.Add(lost.Count > 0
                ? new Check("folders", "Galleries", "Gallery folders", "bad", $"{lost.Count} missing", "No folder on disk for: " + string.Join(", ", lost.Take(5)) + (lost.Count > 5 ? ", ..." : ""), "/admin/galleries")
                : new Check("folders", "Galleries", "Gallery folders", "ok", "All found", $"{galleries.Count} {(galleries.Count == 1 ? "gallery" : "galleries")}, each with its folder on disk."));
            checks.Add(expired > 0 || soon > 0
                ? new Check("expiry", "Galleries", "Expiry", "warn", expired > 0 ? $"{expired} expired" : $"{soon} expiring", $"{expired} expired and {soon} expiring within 7 days.", "/admin/galleries")
                : new Check("expiry", "Galleries", "Expiry", "ok", "None due", "No gallery has expired or expires within 7 days."));

            var unprinted = await db.Photos.CountAsync(x => x.Fingerprint == "" && !x.IsGuest);
            var held = await db.PhotosRetired.CountAsync();
            checks.Add(unprinted > 0
                ? new Check("fileid", "Galleries", "Renamed and moved files", "warn", $"{unprinted} not tracked yet", "Some photos have not been scanned since file tracking began, so renaming them would lose their likes and tags. A rescan fixes this.", "/admin/galleries")
                : new Check("fileid", "Galleries", "Renamed and moved files", "ok", "Tracked", $"Renaming or moving a photo file keeps its likes, tags and caption. {held} removed {(held == 1 ? "photo's" : "photos'")} details are held for {FileIdentity.KeepDays} days in case the file comes back."));

            // --- links ---
            if (!settings.LinkPreviews.Enabled) checks.Add(new Check("links", "Galleries", "Links", "off", "Not checked", "Link previews and checks are switched off.", "/admin/settings"));
            else
            {
                var broken = new List<string>();
                var all = await db.Galleries.AsNoTracking().Where(x => x.ExpiresAt == null || x.ExpiresAt > now).ToListAsync();
                foreach (var gal in all)
                    foreach (var l in GalleryRules.AllLinks(gal))
                        if (LinkHealth.Get(cfg, l.Url) is { Status: "broken" }) broken.Add($"{l.Label} ({gal.Title})");
                checks.Add(broken.Count > 0
                    ? new Check("links", "Galleries", "Links", "warn", $"{broken.Count} not opening", "These links did not open at the last check: " + string.Join(", ", broken.Take(5)) + (broken.Count > 5 ? ", ..." : ""), "/admin/galleries")
                    : new Check("links", "Galleries", "Links", "ok", "All open", "No saved link has failed its check. Links are checked about once a day."));
            }

            // --- waiting for you ---
            var pendingPhotos = await db.Photos.CountAsync(p => !p.Approved && !p.Culled);
            checks.Add(pendingPhotos > 0
                ? new Check("uploads", "Waiting for you", "Guest uploads", "warn", $"{pendingPhotos} to approve", "Photos uploaded by guests wait for your approval before anyone sees them.", "/admin/galleries")
                : new Check("uploads", "Waiting for you", "Guest uploads", "ok", "None waiting", "No guest photos need approval."));
            var pendingCaptions = await db.CaptionEdits.CountAsync(e => e.Status == "pending");
            checks.Add(pendingCaptions > 0
                ? new Check("captions", "Waiting for you", "Caption suggestions", "warn", $"{pendingCaptions} to review", "Signed-in visitors suggested changes.", "/admin/settings/review")
                : new Check("captions", "Waiting for you", "Caption suggestions", "ok", "None waiting", "No suggestions need review."));

            // --- email ---
            var email = settings.Email;
            if (!email.Enabled) checks.Add(new Check("email", "Email", "Email alerts", "off", "Off", "Alerts are switched off.", "/admin/settings/email"));
            else if (!email.Ready) checks.Add(new Check("email", "Email", "Email alerts", "warn", "Incomplete", "Alerts are switched on but the mail server or the From address is empty, so nothing is sent. Fill both in, or switch alerts off.", "/admin/settings/email"));
            else
            {
                var failed = await db.EmailOutbox.CountAsync(m => m.Failed && m.CreatedAt >= now.AddDays(-7));
                var stuck = await db.EmailOutbox.CountAsync(m => !m.Failed && m.SentAt == null && m.Attempts > 0);
                checks.Add(failed > 0
                    ? new Check("email", "Email", "Email alerts", "bad", $"{failed} failed", "Alerts were given up on in the last 7 days. Check the mail relay.", "/admin/settings/email")
                    : stuck > 0
                        ? new Check("email", "Email", "Email alerts", "warn", $"{stuck} retrying", "The mail relay is not accepting mail right now; alerts are queued and retried.", "/admin/settings/email")
                        : new Check("email", "Email", "Email alerts", "ok", "Working", "No failed or stuck alerts."));
            }

            // --- security ---
            var stats = settings.Stats;
            if (!stats.Enabled) checks.Add(new Check("signin", "Security", "Wrong passwords (24 h)", "off", "Not recorded", "Visitor statistics are off, so failed attempts are not counted.", "/admin/settings/visitor-stats"));
            else
            {
                var since = now.AddHours(-24);
                var fails = await db.Visits.CountAsync(v => v.Kind == "unlock_fail" && v.Time >= since && !v.IsBot);
                checks.Add(new Check("signin", "Security", "Wrong passwords (24 h)", fails >= 50 ? "bad" : fails >= 10 ? "warn" : "ok", fails.ToString(),
                    fails >= 10 ? "Many wrong gallery passwords were entered. Someone may be guessing." : "Wrong gallery passwords entered in the last 24 hours.", "/admin/stats"));
            }
            checks.Add(cfg.AdminPasswordSet
                ? new Check("adminpw", "Security", "Admin password", "ok", "Set", sso.Enabled ? "Set in the container settings. Single sign-on is also available." : "Set in the container settings.")
                : creds.SetupRequired
                    ? new Check("adminpw", "Security", "Admin password", "warn", "Not set", "No admin password has been chosen yet; the first visitor from your home network can set one. Open /admin without signing in, or set ADMIN_PASSWORD in the container.")
                    : new Check("adminpw", "Security", "Admin password", "ok", "Set", "Chosen in the app. Change it under Settings -> Site and appearance."));

            if (reach.Saved == null)
                checks.Add(new Check("reach", "Security", "Public address", "off", "Not set", "No site address is saved, so nothing tests whether people can reach the site. Add the address you give to friends (for example https://photos.example.com) and this check will try it.", "/admin/setup"));
            else if (reach.Cached() is { } rc)
                checks.Add(new Check("reach", "Security", "Public address", rc.Status, rc.Value, rc.Detail, "/admin/setup"));
            else
                checks.Add(new Check("reach", "Security", "Public address", "ok", "Checking", "Trying " + reach.Saved + ". Refresh in a moment."));

            if (proxyWatch.Recent(now) is { } px)
                checks.Add(new Check("proxy", "Security", "Reverse proxy", "warn", "Headers ignored",
                    $"Requests from {px.Peer} carried proxy headers (X-Forwarded-For or CF-Connecting-IP) but that address is not trusted" + (cfg.TrustProxy ? "" : " (TRUST_PROXY is false)") +
                    $", so every visitor looks like the proxy: statistics and rate limits are wrong. If {px.Peer} is your proxy, add it to TRUSTED_PROXIES in the container (for example {px.Peer}/32). {px.Count} such requests, last at {px.Time.ToLocalTime():g}."));
            else
                checks.Add(new Check("proxy", "Security", "Reverse proxy", "ok", "No problem seen", "No requests with ignored proxy headers have been seen in the last 24 hours."));

            checks.Add(proxyWatch.RecentDirect(now) is { } direct
                ? new Check("exposure", "Security", "Port exposure", "warn", "Reachable from the internet",
                    $"A connection came straight from the internet address {direct.Peer} ({direct.Count} in the last 24 hours), not through a proxy on your network. The app's port looks published to the internet. Remove the port forward on your router and put a reverse proxy (SWAG, Nginx Proxy Manager) or a Cloudflare Tunnel in front instead; see Getting started, step 5.")
                : new Check("exposure", "Security", "Port exposure", "ok", "Not seen", "No connection has come straight from an internet address in the last 24 hours. Visitors from outside should arrive through a proxy or tunnel, never a forwarded port."));

            checks.Add(!sso.Enabled
                ? new Check("sso", "Security", "Visitor sign-in", "off", "Off", "Visitors cannot sign in, so they cannot suggest changes (and, later, comment).", "/admin/settings/sso")
                : sso.FromContainer || settings.Sso.TestedAt != null
                    ? new Check("sso", "Security", "Visitor sign-in", "ok", "On", "Single sign-on is on.", "/admin/settings/sso")
                    : new Check("sso", "Security", "Visitor sign-in", "warn", "Not tested", "Sign-in is on, but no test sign-in as an admin has worked yet, so nobody may be able to manage the site through it.", "/admin/settings/sso"));

            // --- visitor activity ---
            if (!stats.Enabled) checks.Add(new Check("activity", "Activity", "Visitor activity (24 h)", "off", "Off", "Visitor statistics are switched off.", "/admin/settings/visitor-stats"));
            else
            {
                var since = now.AddHours(-24);
                var events = await db.Visits.CountAsync(v => v.Time >= since && !v.IsBot);
                checks.Add(new Check("activity", "Activity", "Visitor activity (24 h)", "ok", events.ToString(), events == 0 ? "No visits recorded in the last 24 hours." : "Visits, views and downloads recorded in the last 24 hours.", "/admin/stats"));
            }

            // --- automatic captions ---
            if (cfg.CaptionUrl == null) checks.Add(new Check("autocap", "Activity", "Automatic captions", "off", "Off", "No caption server is configured."));
            else
            {
                var gaveUp = await db.Photos.CountAsync(p => p.Approved && p.Caption == "" && p.AltText == "" && p.CaptionAttempts >= CaptionService.MaxAttempts);
                var queued = await db.Photos.CountAsync(p => p.Approved && p.Caption == "" && p.AltText == "" && p.CaptionAttempts < CaptionService.MaxAttempts);
                checks.Add(gaveUp > 0
                    ? new Check("autocap", "Activity", "Automatic captions", "warn", $"{gaveUp} failed", $"{gaveUp} photos could not be captioned after {CaptionService.MaxAttempts} tries. Is the caption server up?")
                    : new Check("autocap", "Activity", "Automatic captions", "ok", queued > 0 ? $"{queued} queued" : "Up to date", queued > 0 ? "Photos are waiting to be captioned." : "Every photo has a caption."));
            }

            // --- updates (opt-in; nothing is contacted while this is off) ---
            if (!settings.Updates.Enabled)
                checks.Add(new Check("updates", "Activity", "New versions", "off", "Not checking", "The app never contacts anyone to look for updates. To be told about new versions, turn on the notice under Settings -> Site and appearance: it asks GitHub once a day for the newest version number and sends nothing about your site.", "/admin/settings"));
            else
            {
                updates.RefreshIfDue();
                var u = updates.Last;
                checks.Add(u == null
                    ? new Check("updates", "Activity", "New versions", "ok", "Checking", "Looking for the newest version. Refresh in a moment.")
                    : u.Error != null
                        ? new Check("updates", "Activity", "New versions", "warn", "Could not check", u.Error + " The server may have no internet access; it will try again.", "/admin/settings")
                        : u.Latest != null && updates.IsNewer(u.Latest)
                            ? new Check("updates", "Activity", "New versions", "warn", "v" + u.Latest + " available", $"You run v{cfg.Version}. In the Unraid Docker tab, click Check for updates, then Apply update. What changed: {UpdateChecker.ReleasesPage}")
                            : new Check("updates", "Activity", "New versions", "ok", "Up to date", $"You run v{cfg.Version}, the newest released version. Last checked {u.CheckedAt.ToLocalTime():g}."));
            }

            var worst = checks.Max(c => Rank(c.Status));
            var overall = worst >= 3 ? "bad" : worst == 2 ? "warn" : "ok";
            var up = DateTime.Now - Process.GetCurrentProcess().StartTime;
            return Results.Ok(new
            {
                overall,
                version = cfg.Version, commit = cfg.Commit, built = cfg.BuildDate,
                uptimeSeconds = (long)up.TotalSeconds,
                counts = new
                {
                    galleries = galleries.Count,
                    photos = await db.Photos.CountAsync(p => p.Approved),
                    subscribers = await db.Subscribers.CountAsync()
                },
                checks
            });
        });
    }

    /// <summary>The text block behind the Overview's "Copy diagnostics" button, safe to paste into a bug report.</summary>
    public static void MapDiagnostics(WebApplication app)
    {
        app.MapGet("/api/admin/diagnostics", async (AppDb db, AppConfig cfg, SettingsService settings, SsoConfig sso, RecentLog log) =>
        {
            var up = DateTime.Now - Process.GetCurrentProcess().StartTime;
            var text = Diagnostics.Build(cfg, settings, sso, log, (long)up.TotalSeconds,
                await db.Galleries.CountAsync(), await db.Photos.CountAsync(p => p.Approved));
            return Results.Ok(new { text });
        }).RequireAuthorization("Admin");
    }

    static string Ago(TimeSpan t) => t.TotalMinutes < 1 ? "Just now" : t.TotalHours < 1 ? $"{(int)t.TotalMinutes} min ago" : t.TotalHours < 48 ? $"{(int)t.TotalHours} h ago" : $"{(int)t.TotalDays} days ago";

    static string fmt(long n) => n >= 1L << 40 ? $"{n / (double)(1L << 40):0.0} TB" : n >= 1L << 30 ? $"{n / (double)(1L << 30):0.0} GB" : $"{n / (double)(1L << 20):0} MB";
}
