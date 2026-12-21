using System.IO.Compression;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.EntityFrameworkCore;

namespace PhotoGallery;

public static class PublicApi
{
    record UnlockRequest(string? Password);
    record FavInput(bool On);
    record NameInput(string? Name);
    record LicenseAcceptInput(string? Version);
    record PhoneSaveInput(List<int>? Ids, string? Section, string? Player, bool? Curated);

    /// <summary>The photos in the list that carry this tag (a player's, from the player filter). Names compare in any case.</summary>
    static async Task<List<Photo>> WithTagAsync(AppDb db, List<Photo> photos, string tagName)
    {
        var name = Tags.Clean(tagName).ToLower();
        var galleryIds = photos.Select(p => p.GalleryId).Distinct().ToList();
        var tagged = (await db.PhotoTags.AsNoTracking()
            .Join(db.Tags.Where(t => t.Name.ToLower() == name), pt => pt.TagId, t => t.Id, (pt, t) => pt.PhotoId)
            .Join(db.Photos.Where(p => galleryIds.Contains(p.GalleryId)), id => id, p => p.Id, (id, p) => id)
            .ToListAsync()).ToHashSet();
        return photos.Where(p => tagged.Contains(p.Id)).ToList();
    }

    public static void Map(WebApplication app)
    {
        app.MapGet("/api/site", async (AppConfig cfg, ImageService img, SettingsService settings, AppDb db) => new
        {
            title = settings.SiteName,
            version = cfg.Version, commit = cfg.Commit, built = cfg.BuildDate,
            sizes = cfg.Sizes,
            formats = ImageService.LosslessFormats,
            watermark = img.WatermarkAvailable,
            theme = settings.Theme.ForVisitors(),
            // the site's own page look (Settings, Site and appearance): its stylesheet's version, null when none is set
            style = settings.Style.Ref(),
            subscribe = Subscribers.Available(settings),
            privacy = settings.Privacy.Enabled ? settings.Privacy.Title : null,
            // the team whose logo and colours every page without a team of its own wears (Settings, Teams)
            siteTeam = TeamLook.ForVisitors(await db.Teams.AsNoTracking().Where(t => t.SiteLook).OrderByDescending(t => t.CreatedAt).FirstOrDefaultAsync())
        });

        app.MapGet("/api/privacy", (SettingsService settings) => Results.Ok(settings.Privacy.ForVisitors(settings.SiteName)));

        app.MapGet("/api/license", async (HttpContext ctx, AppDb db, SettingsService settings) =>
        {
            var v = settings.License.ForVisitors(settings.SiteName);
            return Results.Ok(new { v.Enabled, v.Require, v.Title, v.Text, v.Version, accepted = await LicenseGate.AcceptedAsync(ctx, db, settings) });
        });

        app.MapPost("/api/license/accept", async (LicenseAcceptInput input, HttpContext ctx, AppDb db, SettingsService settings) =>
        {
            if (ctx.Request.Headers["X-Requested-With"] != "pg") return Results.BadRequest("missing header");
            var v = settings.License.ForVisitors(settings.SiteName);
            if (!v.Enabled) return Results.NoContent();
            if (input.Version != v.Version) return Results.Conflict("The license has changed. Reload the page and read it again.");
            var name = (ctx.User.Identity?.Name ?? "").Trim();
            db.LicenseAcceptances.Add(new LicenseAcceptance
            {
                Sub = AuthApi.Sub(ctx) ?? "", VisitorId = ActivityLog.EnsureVisitorId(ctx),
                Name = name.Length > 120 ? name[..120] : name, Version = v.Version, AcceptedAt = DateTime.UtcNow
            });
            await db.SaveChangesAsync();
            return Results.NoContent();
        });

        // The home page list. Visitors get public, unexpired galleries; the admin gets every gallery whatever its visibility or expiry.
        app.MapGet("/api/galleries", async (HttpContext ctx, AppDb db, SettingsService settings) =>
        {
            var now = DateTime.UtcNow;
            var admin = AccessService.IsAdmin(ctx);
            var rows = await db.Galleries.Where(g => admin || (g.Visibility == Visibility.Public && (g.ExpiresAt == null || g.ExpiresAt > now)))
                .Select(g => new { g, count = g.Photos.Count(p => p.Approved && (g.CoverMode == CoverMode.WithPhotos || g.CoverPhotoId == null || p.Id != g.CoverPhotoId)) }).ToListAsync();
            var counts = rows.ToDictionary(r => r.g.Id, r => r.count);
            var galleryTags = await Tags.NamesByGalleryAsync(db, rows.Select(r => r.g.Id).ToList());
            var teamIds = rows.Select(r => r.g.TeamId).OfType<int>().Distinct().ToList();
            var teams = await db.Teams.AsNoTracking().Where(t => teamIds.Contains(t.Id)).ToDictionaryAsync(t => t.Id);
            // grouped by season (newest season first), each season in the home page order; the page shows a heading where the season changes.
            // A gallery of a team season ("Fall 2026") is listed under that season.
            var home = settings.Home;
            string? TeamSeason(Gallery g) => g.TeamId is { } id && teams.TryGetValue(id, out var t) ? t.Season : null;
            var list = GalleryRules.GroupBySeason(GalleryRules.OrderGalleries(rows.Select(r => r.g), home.Order), home.Seasons, TeamSeason)
                .SelectMany(s => s.Galleries.Select(g => new
                {
                    g.Id, g.Slug, g.Title, g.Description, g.Location, eventDate = g.EventDate, eventEndDate = g.EventEndDate, cover = g.CoverPhotoId, count = counts[g.Id],
                    game = GalleryRules.GameOut(GalleryRules.GameOf(g)),
                    g.Visibility, expired = g.ExpiresAt != null && g.ExpiresAt <= now,
                    tags = galleryTags.TryGetValue(g.Id, out var gt) ? gt : new List<string>(),
                    season = s.Season,
                    // the team chips on the home page go by name, so they cover every season of a team
                    team = g.TeamId is { } tid && teams.TryGetValue(tid, out var tn) ? new { id = tid, name = tn.Name, season = tn.Season, logo = TeamLook.LogoUrl(tn), main = tn.MainColor.Length > 0 ? tn.MainColor : null, second = tn.SecondColor.Length > 0 ? tn.SecondColor : null, style = TeamLook.StyleRef(tn) } : null
                }));
            return Results.Ok(list);
        });

        // The address of a gallery (or one of its sections) as a QR code, for printing or showing on a screen. Only anyone who can open the gallery gets it.
        app.MapGet("/api/g/{slug}/qr", async (string slug, string? section, HttpContext ctx, AppDb db, AccessService access, SettingsService settings) =>
        {
            var g = await db.Galleries.FirstOrDefaultAsync(x => x.Slug == slug);
            if (g == null) return Results.NotFound();
            if (!(await access.CheckAsync(ctx, g)).Allowed) return Results.NotFound();
            var url = GalleryRules.ShareUrl(g, section, settings.Email.SiteUrl, $"{ctx.Request.Scheme}://{ctx.Request.Host}");
            using var data = new QRCoder.QRCodeGenerator().CreateQrCode(url, QRCoder.QRCodeGenerator.ECCLevel.M);
            var svg = new QRCoder.SvgQRCode(data).GetGraphic(8, "#000000", "#ffffff", drawQuietZones: true);
            ctx.Response.Headers.CacheControl = "private, max-age=300";
            return Results.Text(svg, "image/svg+xml");
        }).RequireRateLimiting("viewed");

        app.MapGet("/api/g/{slug}", async (string slug, HttpContext ctx, AppDb db, AccessService access, AppConfig cfg, ActivityLog activity, SettingsService settings) =>
        {
            var g = await db.Galleries.FirstOrDefaultAsync(x => x.Slug == slug);
            if (g == null) return Results.NotFound();
            var a = await access.CheckAsync(ctx, g);
            if (a.Expired) return Results.Json(new { expired = true, title = g.Title }, statusCode: 410);
            if (!a.Allowed)
            {
                if (a.NeedsPassword) return Results.Json(new { needsPassword = true, title = g.Title }, statusCode: 401);
                if (a.NeedsSignIn) return Results.Json(new { needsSignIn = true, title = g.Title }, statusCode: 401);
                return Results.StatusCode(403);
            }

            activity.Record(ctx, "view_gallery", g.Id);
            var admin = a.Admin;
            var vid = ActivityLog.ReadVisitorId(ctx);
            await Likes.AdoptAsync(db, ctx, vid);
            var favoriteIds = await Likes.Mine(db, vid, Likes.IdentityKey(ctx)).AsNoTracking().Where(f => f.GalleryId == g.Id).Select(f => f.PhotoId).Distinct().ToListAsync();
            var favoriteName = vid == "" ? "" : await db.FavoriteOwners.AsNoTracking().Where(o => o.GalleryId == g.Id && o.VisitorId == vid).Select(o => o.Name).FirstOrDefaultAsync() ?? "";
            var hiddenCover = GalleryRules.HiddenCoverId(g);
            var photos = await db.Photos.Where(p => p.GalleryId == g.Id && p.Id != hiddenCover && (p.Approved || (admin && !p.Culled)))
                .Select(p => new { p.Id, p.RelPath, w = p.Width, h = p.Height, p.Name, raw = p.RawRelPath != null, rawOnly = p.RawRelPath != null && p.RawRelPath == p.RelPath, taken = p.TakenAt, added = p.AddedAt, p.Approved, p.Caption, p.AltText, p.CommentsOff, p.Description, p.DescriptionSource, p.DescriptionNotes })
                .ToListAsync();
            photos = GalleryRules.Sort(photos, g, x => x.taken, x => x.Name, x => x.added);

            var tagNames = await Tags.NamesByPhotoAsync(db, photos.Select(x => x.Id).ToList());
            var likeCounts = g.AllowLikes && (g.ShowLikeCounts || admin) ? await Likes.CountsAsync(db, g.Id) : new Dictionary<int, int>();
            var commentCounts = g.AllowComments ? await Comments.CountsAsync(db, g.Id) : new Dictionary<int, int>();
            var layout = GalleryRules.Layout(g, photos.Select(x => GalleryRules.SectionOf(g, x.RelPath)));
            var sectionCounts = photos.GroupBy(x => GalleryRules.SectionOf(g, x.RelPath), StringComparer.OrdinalIgnoreCase).ToDictionary(x => x.Key, x => x.Count(), StringComparer.OrdinalIgnoreCase);
            var shaped = photos.Select(x => new { x.Id, section = layout.Count == 0 ? "" : GalleryRules.SectionOf(g, x.RelPath), x.w, x.h, x.Name, x.raw, x.rawOnly, x.taken, x.added, x.Approved, x.Caption, x.AltText, description = x.Description, descriptionSource = admin ? x.DescriptionSource : null, descriptionNotes = admin ? x.DescriptionNotes : null, likes = likeCounts.GetValueOrDefault(x.Id), comments = commentCounts.GetValueOrDefault(x.Id), commentsOff = x.CommentsOff,
                tags = tagNames.TryGetValue(x.Id, out var t) ? t : new List<string>() }).ToList();

            var gTags = (await Tags.NamesByGalleryAsync(db, new List<int> { g.Id })).GetValueOrDefault(g.Id) ?? new List<string>();
            var tagColors = await Tags.ColorsAsync(db, gTags.Concat(tagNames.Values.SelectMany(v => v)));
            var players = await PlayerTags.ChipsAsync(db, tagNames.Values.SelectMany(v => v));
            object? follow = null;
            var followTeam = g.TeamId == null ? null : await db.Teams.AsNoTracking().Include(t => t.Players).FirstOrDefaultAsync(t => t.Id == g.TeamId);
            if (PlayerFollows.Offered(g, followTeam, settings))
            {
                var followSub = AuthApi.Sub(ctx);
                follow = new { following = followSub == null ? new List<string>() : await PlayerFollows.FollowingAsync(db, followSub, followTeam!) };
            }
            var locked = g.WatermarkDownload && !admin;
            var previews = settings.LinkPreviews.Enabled;
            if (previews) ExternalLinkPreviews.EnsureInBackground(cfg, GalleryRules.Links(g).Where(l => GalleryRules.CategoryOf(l) == "external").Select(l => l.Url));
            return Results.Ok(new
            {
                g.Id, g.Slug, g.Title, g.Description, g.Visibility, cover = g.CoverPhotoId, tags = gTags, tagColors,
                players = players.Select(x => new { tag = x.Tag, label = x.Label, number = x.Number }),
                playerTagging = PhotoPlayersApi.Can(ctx, g),
                follow,
                team = TeamLook.ForVisitors(followTeam),
                game = GalleryRules.GameOut(GalleryRules.GameOf(g)),
                schedule = followTeam is { ScheduleUrl.Length: > 0 } st ? st.ScheduleUrl : null,
                g.Location, eventDate = g.EventDate, eventEndDate = g.EventEndDate, coverMode = g.CoverMode, shareUrl = GalleryRules.ShareUrl(g, null, settings.Email.SiteUrl, $"{ctx.Request.Scheme}://{ctx.Request.Host}"), hideRawOnly = g.HideRawOnly, layout = g.Layout.ToString().ToLowerInvariant(), style = PageStyle.Parse(g.Style).Ref(), allowLikes = g.AllowLikes, allowComments = g.AllowComments, allowFeedback = g.AllowFeedback, showLikeCounts = g.ShowLikeCounts || admin, links = GalleryRules.Links(g).Select(l => new { l.Label, l.Url, videoId = GalleryRules.YouTubeId(l.Url), category = GalleryRules.CategoryOf(l), button = GalleryRules.ButtonOf(l), l.Note, preview = previews && GalleryRules.CategoryOf(l) == "external" ? ExternalLinkPreviews.ForPage(cfg, l.Url) : null }), sections = layout.Select(s => new { folder = s.Folder, s.Title, count = sectionCounts.GetValueOrDefault(s.Folder), links = (s.Links ?? new()).Select(l => new { l.Label, l.Url, videoId = GalleryRules.YouTubeId(l.Url), category = GalleryRules.CategoryOf(l), button = GalleryRules.ButtonOf(l), l.Note }), game = GalleryRules.GameOut(s.Game) }), favorites = favoriteIds, favoriteName, sizes =GalleryRules.Sizes(g, cfg), formats = GalleryRules.Formats(g),
                allowDownload = g.AllowDownload,
                allowOriginal = g.AllowDownload && !locked,
                allowRaw = g.AllowDownload && g.AllowRaw && !locked,
                allowZip = g.AllowDownload && g.AllowZip,
                allowUpload = g.AllowGuestUpload || admin,
                uploadsModerated = !admin,
                watermarkView = g.WatermarkView,
                watermarkDownload = g.WatermarkDownload,
                admin,
                expired = g.ExpiresAt != null && g.ExpiresAt <= DateTime.UtcNow,
                link = a.Link == null ? null : new
                {
                    expires = a.Link.ExpiresAt,
                    remaining = a.Link.MaxDownloads == null ? (int?)null : Math.Max(0, a.Link.MaxDownloads.Value - a.Link.DownloadCount)
                },
                photos = shaped
            });
        });

        app.MapPost("/api/g/{slug}/viewed/{photoId:int}", async (string slug, int photoId, HttpContext ctx, AppDb db, AccessService access, ActivityLog activity) =>
        {
            if (ctx.Request.Headers["X-Requested-With"] != "pg") return Results.BadRequest();
            var g = await db.Galleries.FirstOrDefaultAsync(x => x.Slug == slug);
            if (g == null) return Results.NotFound();
            var a = await access.CheckAsync(ctx, g);
            if (!a.Allowed) return Results.StatusCode(403);
            if (!await db.Photos.AnyAsync(p => p.Id == photoId && p.GalleryId == g.Id && p.Approved)) return Results.NotFound();
            activity.Record(ctx, "view_photo", g.Id, photoId);
            return Results.NoContent();
        }).RequireRateLimiting("viewed");

        app.MapPost("/api/g/{slug}/favorite/{photoId:int}", async (string slug, int photoId, FavInput input, HttpContext ctx, AppDb db, AccessService access, ActivityLog activity) =>
        {
            if (ctx.Request.Headers["X-Requested-With"] != "pg") return Results.BadRequest();
            var g = await db.Galleries.FirstOrDefaultAsync(x => x.Slug == slug);
            if (g == null) return Results.NotFound();
            var a = await access.CheckAsync(ctx, g);
            if (!a.Allowed) return Results.StatusCode(403);
            if (!g.AllowLikes) return Results.StatusCode(403);
            if (!await db.Photos.AnyAsync(p => p.Id == photoId && p.GalleryId == g.Id && p.Approved)) return Results.NotFound();
            var vid = ActivityLog.EnsureVisitorId(ctx);
            await Likes.AdoptAsync(db, ctx, vid);
            var mine = Likes.Mine(db, vid, Likes.IdentityKey(ctx)).Where(f => f.GalleryId == g.Id && f.PhotoId == photoId);
            var existing = await mine.FirstOrDefaultAsync();
            if (input.On && existing == null)
            {
                if (await db.Favorites.CountAsync(f => f.GalleryId == g.Id && f.VisitorId == vid) >= 2000) return Results.StatusCode(429);
                db.Favorites.Add(new Favorite { GalleryId = g.Id, PhotoId = photoId, VisitorId = vid, IdentityKey = Likes.IdentityKey(ctx), Ip = ActivityLog.ClientIp(ctx) });
                activity.Record(ctx, "favorite", g.Id, photoId);
            }
            else if (!input.On && existing != null) db.Favorites.RemoveRange(await mine.ToListAsync());   // from every device of a signed-in person
            await db.SaveChangesAsync();
            return Results.Ok(new { count = await Likes.Mine(db, vid, Likes.IdentityKey(ctx)).Where(f => f.GalleryId == g.Id).Select(f => f.PhotoId).Distinct().CountAsync(), likes = g.ShowLikeCounts || a.Admin ? await Likes.CountAsync(db, photoId) : 0 });
        }).RequireRateLimiting("viewed");

        // everything this visitor hearted, by gallery, limited to galleries they can open right now
        app.MapGet("/api/me/likes", async (HttpContext ctx, AppDb db, AccessService access) =>
        {
            var vid = ActivityLog.ReadVisitorId(ctx);
            var key = Likes.IdentityKey(ctx);
            var rows = await Likes.Mine(db, vid, key).AsNoTracking().Select(f => new { f.GalleryId, f.PhotoId }).Distinct().ToListAsync();
            var groups = new List<object>();
            if (rows.Count > 0)
            {
                var gids = rows.Select(r => r.GalleryId).Distinct().ToList();
                var pids = rows.Select(r => r.PhotoId).Distinct().ToList();
                var galleries = (await db.Galleries.AsNoTracking().Where(g => gids.Contains(g.Id) && g.AllowLikes).ToListAsync()).OrderBy(g => g.Title, StringComparer.OrdinalIgnoreCase);
                var photos = await db.Photos.AsNoTracking().Where(p => p.Approved && gids.Contains(p.GalleryId) && pids.Contains(p.Id)).ToListAsync();
                var pairs = rows.Select(r => (r.GalleryId, r.PhotoId)).ToHashSet();
                foreach (var g in galleries)
                {
                    if (!(await access.CheckAsync(ctx, g)).Allowed) continue;
                    var liked = photos.Where(p => p.GalleryId == g.Id && !p.RawOnly && pairs.Contains((g.Id, p.Id))).ToList();
                    if (liked.Count == 0) continue;
                    liked = GalleryRules.Sort(liked, g, p => p.TakenAt, p => p.Name, p => p.AddedAt);
                    groups.Add(new { g.Slug, g.Title, count = liked.Count, photos = liked.Select(p => new { p.Id, p.Name, w = p.Width, h = p.Height }) });
                }
            }
            return Results.Ok(new { signedIn = AuthApi.Sub(ctx) != null, groups });
        });

        app.MapPut("/api/g/{slug}/favorite-name", async (string slug, NameInput input, HttpContext ctx, AppDb db, AccessService access) =>
        {
            if (ctx.Request.Headers["X-Requested-With"] != "pg") return Results.BadRequest();
            var g = await db.Galleries.FirstOrDefaultAsync(x => x.Slug == slug);
            if (g == null) return Results.NotFound();
            var a = await access.CheckAsync(ctx, g);
            if (!a.Allowed) return Results.StatusCode(403);
            var vid = ActivityLog.EnsureVisitorId(ctx);
            var name = (input.Name ?? "").Trim();
            if (name.Length > 60) name = name[..60];
            var owner = await db.FavoriteOwners.FirstOrDefaultAsync(o => o.GalleryId == g.Id && o.VisitorId == vid);
            if (owner == null) db.FavoriteOwners.Add(new FavoriteOwner { GalleryId = g.Id, VisitorId = vid, Name = name });
            else { owner.Name = name; owner.UpdatedAt = DateTime.UtcNow; }
            await db.SaveChangesAsync();
            return Results.NoContent();
        }).RequireRateLimiting("viewed");

        app.MapPost("/api/g/{slug}/unlock", async (string slug, UnlockRequest req, HttpContext ctx, AppDb db, AccessService access, ActivityLog activity) =>
        {
            var g = await db.Galleries.FirstOrDefaultAsync(x => x.Slug == slug);
            if (g == null || g.Visibility != Visibility.Protected || string.IsNullOrEmpty(g.PasswordHash))
                return Results.StatusCode(401);
            if (!Passwords.Verify(req.Password ?? "", g.PasswordHash)) { activity.Record(ctx, "unlock_fail", g.Id); return Results.StatusCode(401); }
            activity.Record(ctx, "unlock_ok", g.Id);
            access.Issue(ctx, g, null);
            return Results.NoContent();
        }).RequireRateLimiting("unlock");

        app.MapGet("/s/{token}", async (string token, HttpContext ctx, AppDb db, AccessService access, ActivityLog activity) =>
        {
            var link = await db.ShareLinks.Include(l => l.Gallery).FirstOrDefaultAsync(l => l.Token == token);
            if (link?.Gallery == null || !link.IsValid(DateTime.UtcNow)) { activity.Record(ctx, "share_invalid", link?.GalleryId, null, link?.Label ?? ""); return Results.Redirect("/expired"); }
            activity.Record(ctx, "share_open", link.GalleryId, null, link.Label);
            access.Issue(ctx, link.Gallery, link);
            return Results.Redirect($"/g/{Uri.EscapeDataString(link.Gallery.Slug)}");
        });

        app.MapGet("/img/{id:int}/{kind}", async (int id, string kind, HttpContext ctx, AppDb db, AccessService access, ImageService images) =>
        {
            if (kind is not ("thumb" or "mid" or "view")) return Results.NotFound();
            var p = await db.Photos.Include(x => x.Gallery).FirstOrDefaultAsync(x => x.Id == id);
            if (p?.Gallery == null) return Results.NotFound();
            var a = await access.CheckAsync(ctx, p.Gallery);
            if (!a.Allowed || (!p.Approved && !a.Admin)) return Results.NotFound();

            var wm = kind != "thumb" && p.Gallery.WatermarkView && images.WatermarkAvailable;
            var v = await images.GetVariantAsync(p, kind, kind == "thumb" ? 480 : kind == "mid" ? 1280 : 2048, "webp", wm);
            if (v == null) return Results.NotFound();
            ctx.Response.Headers.CacheControl = p.Gallery.Visibility == Visibility.Public ? "public, max-age=86400" : "private, max-age=3600";
            return Results.File(v.Value.path, "image/webp", lastModified: File.GetLastWriteTimeUtc(v.Value.path));
        });

        // single-photo download: ?size=original | <px>  &fmt=png|webp|tif
        // YouTube preview images are fetched by the server and cached, so visitors never contact YouTube until they press play.
        // A cached image older than 12 hours is fetched again, so a thumbnail changed on YouTube shows up here too.
        app.MapGet("/vthumb/{vid}", async (string vid, HttpContext ctx, AppDb db, AppConfig cfg) =>
        {
            if (!System.Text.RegularExpressions.Regex.IsMatch(vid, "^[A-Za-z0-9_-]{11}$")) return Results.NotFound();
            var file = VideoThumbs.PathFor(cfg, vid);
            if (!File.Exists(file))
            {
                if (!await db.Galleries.AnyAsync(x => x.FootageLinks.Contains(vid) || x.Sections.Contains(vid))) return Results.NotFound();
                if (!await VideoThumbs.RefreshAsync(cfg, vid)) return Results.NotFound();
            }
            else if (VideoThumbs.NeedsRefresh(file)) await VideoThumbs.RefreshAsync(cfg, vid);
            ctx.Response.Headers.CacheControl = "public, no-cache"; // browsers re-check, and get a 304 while nothing changed
            return Results.File(file, "image/jpeg", lastModified: File.GetLastWriteTimeUtc(file));
        });

        // cached pictures for External links; the name is a hash of the link's address, so only a known link can be asked for
        app.MapGet("/lp/{file}", (string file, HttpContext ctx, AppConfig cfg) =>
        {
            if (!System.Text.RegularExpressions.Regex.IsMatch(file, "^[0-9a-f]{24}\\.webp$")) return Results.NotFound();
            var path = ExternalLinkPreviews.ImagePath(cfg, file[..24]);
            if (!File.Exists(path)) return Results.NotFound();
            ctx.Response.Headers.CacheControl = "public, max-age=86400";
            return Results.File(path, "image/webp", lastModified: File.GetLastWriteTimeUtc(path));
        });

        app.MapGet("/dl/{id:int}", async (int id, string? size, string? fmt, HttpContext ctx, AppDb db, AccessService access, AppConfig cfg, ImageService images, ActivityLog activity, SettingsService settings) =>
        {
            var p = await db.Photos.Include(x => x.Gallery).FirstOrDefaultAsync(x => x.Id == id);
            if (p?.Gallery == null) return Results.NotFound();
            var g = p.Gallery;
            var a = await access.CheckAsync(ctx, g);
            if (!a.Allowed || (!p.Approved && !a.Admin)) return Results.NotFound();
            if (!g.AllowDownload && !a.Admin) return Results.StatusCode(403);
            if (!await LicenseGate.AcceptedAsync(ctx, db, settings)) return LicenseGate.Required();

            var baseName = Path.GetFileNameWithoutExtension(p.Name);
            var wm = g.WatermarkDownload && !a.Admin && images.WatermarkAvailable;
            if (string.Equals(size, "original", StringComparison.OrdinalIgnoreCase))
            {
                if (p.RawOnly) return Results.BadRequest("Only a RAW exists for this photo");
                if (g.WatermarkDownload && !a.Admin) return Results.StatusCode(403);
                var path = cfg.ResolvePhoto(p, p.RelPath);
                if (path == null || !File.Exists(path)) return Results.NotFound();
                if (!await access.TryConsumeDownloadAsync(a)) return Results.StatusCode(410);
                activity.Record(ctx, "download", g.Id, p.Id, "original");
                return Results.File(path, ImageService.ContentType(Path.GetExtension(path).TrimStart('.')), p.Name);
            }

            if (!int.TryParse(size, out var px) || !GalleryRules.Sizes(g, cfg).Contains(px)) return Results.BadRequest("Unknown size");
            var f = (fmt ?? "png").ToLowerInvariant();
            if (!GalleryRules.Formats(g).Contains(f)) return Results.BadRequest("Unknown format");
            var v = await images.GetVariantAsync(p, "size", px, f, wm);
            if (v == null) return Results.NotFound();
            if (!await access.TryConsumeDownloadAsync(a)) return Results.StatusCode(410);
            activity.Record(ctx, "download", g.Id, p.Id, $"{px}px {f}");
            return Results.File(v.Value.path, ImageService.ContentType(f), $"{baseName}_{px}.{f}");
        }).RequireRateLimiting("download");

        app.MapGet("/api/g/{slug}/photo/{id:int}/info", async (string slug, int id, HttpContext ctx, AppDb db, AccessService access, AppConfig cfg) =>
        {
            var p = await db.Photos.Include(x => x.Gallery).FirstOrDefaultAsync(x => x.Id == id && x.Gallery!.Slug == slug);
            if (p?.Gallery == null) return Results.NotFound();
            var a = await access.CheckAsync(ctx, p.Gallery);
            if (!a.Allowed || (!p.Approved && !a.Admin)) return Results.NotFound();
            var versions = await PhotoInfo.ReadAsync(cfg, p, includeLocation: a.Admin);
            return Results.Ok(new { name = p.Name, width = p.Width, height = p.Height, takenAt = p.TakenAt, versions });
        });

        app.MapGet("/dl/{id:int}/raw", async (int id, HttpContext ctx, AppDb db, AccessService access, AppConfig cfg, ActivityLog activity, SettingsService settings) =>
        {
            var p = await db.Photos.Include(x => x.Gallery).FirstOrDefaultAsync(x => x.Id == id);
            if (p?.Gallery == null || p.RawRelPath == null) return Results.NotFound();
            var g = p.Gallery;
            var a = await access.CheckAsync(ctx, g);
            if (!a.Allowed || (!p.Approved && !a.Admin)) return Results.NotFound();
            if (!a.Admin && (!g.AllowDownload || !g.AllowRaw || g.WatermarkDownload)) return Results.StatusCode(403);
            if (!await LicenseGate.AcceptedAsync(ctx, db, settings)) return LicenseGate.Required();
            var path = cfg.ResolvePhoto(p, p.RawRelPath);
            if (path == null || !File.Exists(path)) return Results.NotFound();
            if (!await access.TryConsumeDownloadAsync(a)) return Results.StatusCode(410);
            activity.Record(ctx, "download", g.Id, p.Id, "raw");
            return Results.File(path, "application/octet-stream", Path.GetFileName(path));
        }).RequireRateLimiting("download");

        // Save to phone: start a save of some photos (one photo, a pick, favorites or a section). It counts as one
        // download, like a ZIP, and returns a ticket plus the photos in gallery order; the browser then fetches each
        // with /dl/{id}/phone?t=ticket and hands them to the phone's share sheet.
        app.MapPost("/api/g/{slug}/phone", async (string slug, PhoneSaveInput input, HttpContext ctx, AppDb db, AccessService access, AppConfig cfg, PhoneSaves saves, SettingsService settings) =>
        {
            var g = await db.Galleries.FirstOrDefaultAsync(x => x.Slug == slug);
            if (g == null) return Results.NotFound();
            var a = await access.CheckAsync(ctx, g);
            if (!a.Allowed) return Results.StatusCode(403);
            if (!g.AllowDownload && !a.Admin) return Results.StatusCode(403);
            if (!await LicenseGate.AcceptedAsync(ctx, db, settings)) return LicenseGate.Required();

            var hiddenCover = GalleryRules.HiddenCoverId(g);
            var photos = await db.Photos.Where(p => p.GalleryId == g.Id && p.Id != hiddenCover && (p.Approved || (a.Admin && !p.Culled))).ToListAsync();
            var all = photos;
            if (input.Ids is { Count: > 0 })
            {
                var wanted = input.Ids.Where(n => n > 0).Take(PhoneSaves.MaxPhotos).ToHashSet();
                photos = photos.Where(p => wanted.Contains(p.Id)).ToList();
            }
            else if (input.Section == null && string.IsNullOrWhiteSpace(input.Player)) return Results.BadRequest("Choose the photos to save");
            if (input.Section != null) photos = photos.Where(p => string.Equals(GalleryRules.SectionOf(g, p.RelPath), input.Section, StringComparison.OrdinalIgnoreCase)).ToList();
            if (!string.IsNullOrWhiteSpace(input.Player)) photos = await WithTagAsync(db, photos, input.Player);
            if (input.Curated == true) photos = GalleryRules.Curated(g, all, photos);   // Curated only: leave out unedited RAW frames where there are edited ones
            if (photos.Count == 0) return Results.NotFound();
            if (photos.Count > PhoneSaves.MaxPhotos) return Results.BadRequest($"Choose {PhoneSaves.MaxPhotos} photos or fewer at a time");
            // more than one photo at once is a bulk download, so it follows the gallery's ZIP switch
            if (photos.Count > 1 && !g.AllowZip && !a.Admin) return Results.StatusCode(403);
            var wmLock = g.WatermarkDownload && !a.Admin;
            if (photos.Any(p => p.RawOnly || wmLock || !PhoneSaves.PhoneReady(p.Name)) && PhoneSaves.PhoneSize(GalleryRules.Sizes(g, cfg)) == null)
                return Results.BadRequest("This gallery offers no size to save");
            if (!await access.TryConsumeDownloadAsync(a)) return Results.StatusCode(410);
            photos = GalleryRules.Sort(photos, g, x => x.TakenAt, x => x.Name, x => x.AddedAt);
            var token = saves.Start(g.Id, photos.Select(p => p.Id));
            return Results.Ok(new { token, photos = photos.Select(p => new { p.Id, p.Name }) });
        });

        // One photo of a save to phone: the untouched file when the phone can save it as it is and the gallery allows
        // originals, otherwise a high-quality JPEG at the largest offered size (watermarked when downloads are).
        app.MapGet("/dl/{id:int}/phone", async (int id, string? t, HttpContext ctx, AppDb db, AccessService access, AppConfig cfg, ImageService images, ActivityLog activity, PhoneSaves saves) =>
        {
            var p = await db.Photos.Include(x => x.Gallery).FirstOrDefaultAsync(x => x.Id == id);
            if (p?.Gallery == null) return Results.NotFound();
            var g = p.Gallery;
            var a = await access.CheckAsync(ctx, g);
            if (!a.Allowed || (!p.Approved && !a.Admin)) return Results.NotFound();
            if (!g.AllowDownload && !a.Admin) return Results.StatusCode(403);
            if (!saves.Covers(t, g.Id, p.Id)) return Results.StatusCode(410);   // ticket expired or not for this photo: start again

            var baseName = Path.GetFileNameWithoutExtension(p.Name);
            var wmLock = g.WatermarkDownload && !a.Admin;
            var px = PhoneSaves.PhoneSize(GalleryRules.Sizes(g, cfg));
            if (!wmLock && !p.RawOnly && PhoneSaves.PhoneReady(p.Name))
            {
                var path = cfg.ResolvePhoto(p, p.RelPath);
                if (path == null || !File.Exists(path)) return Results.NotFound();
                // a very large original goes as a JPEG copy when the gallery offers a size, so the phone can share it
                if (new FileInfo(path).Length <= PhoneSaves.MaxOriginalBytes || px == null)
                {
                    activity.Record(ctx, "download", g.Id, p.Id, "phone original");
                    return Results.File(path, ImageService.ContentType(Path.GetExtension(path).TrimStart('.')), p.Name);
                }
            }
            if (px == null) return Results.BadRequest("This gallery offers no size to save");
            var v = await images.GetVariantAsync(p, "phone", px.Value, "jpg", wmLock && images.WatermarkAvailable);
            if (v == null) return Results.NotFound();
            activity.Record(ctx, "download", g.Id, p.Id, $"phone {px}px jpg");
            return Results.File(v.Value.path, "image/jpeg", $"{baseName}.jpg");
        }).RequireRateLimiting("download");

        app.MapGet("/api/g/{slug}/zip", async (string slug, string? size, string? fmt, bool? raw, string? ids, string? section, string? player, bool? curated, HttpContext ctx, AppDb db, AccessService access, AppConfig cfg, ImageService images, ActivityLog activity, SettingsService settings) =>
        {
            var g = await db.Galleries.FirstOrDefaultAsync(x => x.Slug == slug);
            if (g == null) return Results.NotFound();
            var a = await access.CheckAsync(ctx, g);
            if (!a.Allowed) return Results.StatusCode(403);
            if (!a.Admin && (!g.AllowDownload || !g.AllowZip)) return Results.StatusCode(403);
            if (!await LicenseGate.AcceptedAsync(ctx, db, settings)) return LicenseGate.Required();

            var original = string.Equals(size, "original", StringComparison.OrdinalIgnoreCase);
            int px = 0;
            var f = (fmt ?? "png").ToLowerInvariant();
            if (!original)
            {
                if (!int.TryParse(size, out px) || !GalleryRules.Sizes(g, cfg).Contains(px)) return Results.BadRequest("Unknown size");
                if (!GalleryRules.Formats(g).Contains(f)) return Results.BadRequest("Unknown format");
            }
            var wmLock = g.WatermarkDownload && !a.Admin;
            if (original && wmLock) return Results.StatusCode(403);
            var includeRaw = raw == true && (a.Admin || (g.AllowRaw && !wmLock));

            var hiddenCover = GalleryRules.HiddenCoverId(g);
            var photos = await db.Photos.Where(p => p.GalleryId == g.Id && p.Id != hiddenCover && (p.Approved || (a.Admin && !p.Culled)))
                .ToListAsync();
            var all = photos;
            if (!string.IsNullOrEmpty(ids))
            {
                var wanted = ids.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                    .Select(x => int.TryParse(x, out var n) ? n : 0).Where(n => n > 0).Take(500).ToHashSet();
                photos = photos.Where(p => wanted.Contains(p.Id)).ToList();
            }
            // one section (sub folder) of the gallery, e.g. a single game; "" is the photos outside any sub folder
            if (section != null) photos = photos.Where(p => string.Equals(GalleryRules.SectionOf(g, p.RelPath), section, StringComparison.OrdinalIgnoreCase)).ToList();
            // one player's photos (the player filter's "Download all"): those carrying the player's tag
            if (!string.IsNullOrWhiteSpace(player)) photos = await WithTagAsync(db, photos, player);
            // Curated only (as the visitor sees the gallery): leave out unedited RAW frames. An edited photo's own RAW still comes with raw=true.
            if (curated == true) photos = GalleryRules.Curated(g, all, photos);
            photos = GalleryRules.Sort(photos, g, x => x.TakenAt, x => x.Name, x => x.AddedAt);
            if (photos.Count == 0) return Results.NotFound();
            if (!await access.TryConsumeDownloadAsync(a)) return Results.StatusCode(410);
            activity.Record(ctx, "zip", g.Id, null, (original ? "original" : $"{px}px {f}") + (includeRaw ? " +RAW" : "") + (string.IsNullOrEmpty(ids) ? "" : $" ({photos.Count} selected)") + (section == null ? "" : $" [{new string(section.Where(c => !char.IsControl(c)).Take(40).ToArray())}]") + (string.IsNullOrWhiteSpace(player) ? "" : $" [{Tags.Clean(new string(player.Where(c => !char.IsControl(c)).ToArray()))}]"));

            var body = ctx.Features.Get<IHttpBodyControlFeature>();
            if (body != null) body.AllowSynchronousIO = true;
            ctx.Response.ContentType = "application/zip";
            ctx.Response.Headers.ContentDisposition = $"attachment; filename=\"{g.Slug}{(section == null ? "" : "-" + System.Text.RegularExpressions.Regex.Replace(section, "[^A-Za-z0-9]+", "-").Trim('-'))}{(string.IsNullOrWhiteSpace(player) ? "" : "-" + System.Text.RegularExpressions.Regex.Replace(Tags.Clean(player), "[^A-Za-z0-9]+", "-").Trim('-'))}{(string.IsNullOrEmpty(ids) ? "" : "-selected")}{(original ? "" : "_" + px)}.zip\"";

            var used = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            string Unique(string name)
            {
                if (used.Add(name)) return name;
                var stem = Path.GetFileNameWithoutExtension(name); var ext = Path.GetExtension(name);
                for (int i = 2; ; i++) { var n = $"{stem}_{i}{ext}"; if (used.Add(n)) return n; }
            }

            using var zip = new ZipArchive(ctx.Response.Body, ZipArchiveMode.Create, leaveOpen: true);
            async Task AddFile(string path, string name)
            {
                var entry = zip.CreateEntry(Unique(name), CompressionLevel.NoCompression);
                await using var es = entry.Open();
                await using var fs = File.OpenRead(path);
                await fs.CopyToAsync(es, ctx.RequestAborted);
            }

            foreach (var p in photos)
            {
                ctx.RequestAborted.ThrowIfCancellationRequested();
                var baseName = Path.GetFileNameWithoutExtension(p.Name);
                if (original)
                {
                    if (!p.RawOnly)
                    {
                        var path = cfg.ResolvePhoto(p, p.RelPath);
                        if (path != null && File.Exists(path)) await AddFile(path, p.Name);
                    }
                    else if (await images.GetSourceAsync(p) is { } prev && File.Exists(prev))
                        await AddFile(prev, baseName + ".jpg");   // a RAW frame with no edit yet: the camera's own full-size JPEG inside the RAW
                }
                else
                {
                    var wm = wmLock && images.WatermarkAvailable;
                    var v = await images.GetVariantAsync(p, "size", px, f, wm);
                    if (v != null) await AddFile(v.Value.path, $"{baseName}_{px}.{f}");
                }
                if (includeRaw && p.RawRelPath != null)
                {
                    var rp = cfg.ResolvePhoto(p, p.RawRelPath);
                    if (rp != null && File.Exists(rp)) await AddFile(rp, "RAW/" + Path.GetFileName(rp));
                }
            }
            return Results.Empty;
        }).RequireRateLimiting("zip");

        app.MapPost("/api/g/{slug}/upload", async (string slug, HttpContext ctx, AppDb db, AccessService access, AppConfig cfg, ImageService images, ActivityLog activity) =>
        {
            var g = await db.Galleries.FirstOrDefaultAsync(x => x.Slug == slug);
            if (g == null) return Results.NotFound();
            var a = await access.CheckAsync(ctx, g);
            if (!a.Allowed) return Results.StatusCode(403);
            if (!a.Admin && !g.AllowGuestUpload) return Results.StatusCode(403);
            if (!ctx.Request.HasFormContentType) return Results.BadRequest("multipart form required");
            if (ctx.Request.Headers["X-Requested-With"] != "pg") return Results.BadRequest("missing header");

            var form = await ctx.Request.ReadFormAsync(ctx.RequestAborted);
            if (form.Files.Count != 1) return Results.BadRequest("one file per request");
            var file = form.Files[0];
            if (file.Length == 0 || file.Length > cfg.MaxUploadMb * 1024L * 1024L) return Results.BadRequest("file too large");

            var ext = Path.GetExtension(file.FileName).ToLowerInvariant();
            var isRaw = AppConfig.RawExts.Contains(ext);
            if (!isRaw && !AppConfig.ImageExts.Contains(ext)) return Results.BadRequest("unsupported file type");
            if (isRaw && cfg.ExifTool == null) return Results.BadRequest("RAW uploads are not enabled");

            if (!a.Admin)
            {
                var pending = await db.Photos.CountAsync(p => p.GalleryId == g.Id && !p.Approved && !p.Culled);
                if (pending >= cfg.MaxPendingPerGallery) return Results.StatusCode(429);
            }

            var guestDir = Path.Combine(cfg.GuestRoot, g.Id.ToString());
            Directory.CreateDirectory(guestDir);
            var stored = Guid.NewGuid().ToString("N") + ext;
            var full = Path.Combine(guestDir, stored);
            await using (var fs = File.Create(full)) await file.CopyToAsync(fs, ctx.RequestAborted);

            var safeName = new string(Path.GetFileName(file.FileName).Where(c => char.IsLetterOrDigit(c) || c is '.' or '-' or '_' or ' ').ToArray());
            if (string.IsNullOrWhiteSpace(safeName)) safeName = stored;
            var photo = new Photo
            {
                GalleryId = g.Id, RelPath = $"{g.Id}/{stored}", Name = safeName,
                RawRelPath = isRaw ? $"{g.Id}/{stored}" : null, SizeBytes = file.Length,
                TakenAt = DateTime.UtcNow, IsGuest = true, Approved = a.Admin
            };
            try
            {
                if (!isRaw)
                {
                    var (w, h, taken) = images.ReadMeta(full);
                    photo.Width = w; photo.Height = h; if (taken != null) photo.TakenAt = taken.Value;
                    db.Photos.Add(photo);
                    await db.SaveChangesAsync();
                }
                else
                {
                    db.Photos.Add(photo);
                    await db.SaveChangesAsync();
                    var src = await images.GetSourceAsync(photo);
                    if (src == null) throw new InvalidDataException("no preview in RAW");
                    var (w, h, _) = images.ReadMeta(src);
                    photo.Width = w; photo.Height = h;
                    await db.SaveChangesAsync();
                }
            }
            catch
            {
                if (photo.Id != 0) { db.Photos.Remove(photo); await db.SaveChangesAsync(); }
                File.Delete(full);
                return Results.BadRequest("not a valid image");
            }
            activity.Record(ctx, "upload", g.Id, photo.Id, safeName);
            return Results.Accepted(value: new { pending = !a.Admin });
        }).RequireRateLimiting("upload").DisableAntiforgery();
    }
}
