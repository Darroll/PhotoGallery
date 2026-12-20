using Microsoft.EntityFrameworkCore;

namespace PhotoGallery;

/// <summary>
/// Face search: a parent picks their child's face once and then sees every photo with her face that they can already open
/// on the site (/faces). The rules are in <see cref="FaceSearch"/> and <see cref="FaceSearchSettings"/>; the admin sets
/// them, links parents to children and resets picks in Settings, Face search.
/// </summary>
public static class FaceSearchApi
{
    record AgreeInput(string? Version);
    record ClaimInput(int? PlayerId, string? Label);
    record PickInput(List<int>? FaceIds);
    record ParentInput(string? Email, int PlayerId);

    static bool Csrf(HttpContext ctx) => ctx.Request.Headers["X-Requested-With"] == "pg";

    static string Contact(SettingsService settings) => settings.Privacy.Contact;

    static IResult Problem(string code, string message, int status = 403) => Results.Json(new { problem = code, message }, statusCode: status);

    static string ProblemText(string code) => code switch
    {
        "off" => "Face search is not available on this site.",
        "signin" => "Sign in to use face search.",
        "noemail" => "Your sign-in has no verified email address, so the site cannot tell whose parent you are.",
        "notparent" => "Face search is only for parents the site owner has set up. Ask the site owner if you should have it.",
        "agree" => "Please read and agree to the face search policy first.",
        "models" => "Face search is being set up and is not ready yet.",
        _ => "Face search is not available.",
    };

    /// <summary>Who is asking and whether they may go on: null result means yes.</summary>
    static async Task<(FaceSearch.Asker? Who, IResult? Stop)> GateAsync(HttpContext ctx, AppDb db, SettingsService settings, FaceIndexer indexer, bool needAgreement = true)
    {
        var s = settings.FaceSearch;
        var (who, problem) = FaceSearch.WhoIs(ctx, s);
        if (problem != null) return (null, Problem(problem, ProblemText(problem), problem == "signin" ? 401 : 403));
        if (!indexer.ModelsPresent) return (null, Problem("models", ProblemText("models")));
        if (!await FaceSearch.MayUseAsync(db, s, who!)) return (null, Problem("notparent", ProblemText("notparent")));
        if (needAgreement && s.RequireAgreement && !await AgreedAsync(db, s, who!)) return (null, Problem("agree", ProblemText("agree")));
        return (who, null);
    }

    static Task<bool> AgreedAsync(AppDb db, FaceSearchSettings s, FaceSearch.Asker who) =>
        db.FaceAgreements.AnyAsync(a => a.OwnerKey == who.OwnerKey && a.Version == s.PolicyVersion);

    static async Task<object> ChildOut(AppDb db, FaceChild c)
    {
        var p = c.PlayerId == null ? null : await db.Players.AsNoTracking().Include(x => x.Team).FirstOrDefaultAsync(x => x.Id == c.PlayerId);
        return new
        {
            c.Id, label = FaceSearch.LabelOf(c, p), picks = FaceSearch.PrintsOf(c).Count,
            pickedIn = c.PickedIn.Split(',', StringSplitOptions.RemoveEmptyEntries).Select(int.Parse).ToList(),
            pickedAt = c.PickedAt,
        };
    }

    public static void Map(WebApplication app)
    {
        // what the /faces page needs: whether this visitor may use it, the policy, their children and who they can add
        app.MapGet("/api/faces", async (HttpContext ctx, AppDb db, SettingsService settings, FaceIndexer indexer) =>
        {
            var s = settings.FaceSearch;
            var policy = new { title = s.PolicyTitle, text = s.PolicyFor(settings.SiteName, Contact(settings)), version = s.PolicyVersion };
            var (who, problem) = FaceSearch.WhoIs(ctx, s);
            if (problem == null && !indexer.ModelsPresent) problem = "models";
            if (problem == null && !await FaceSearch.MayUseAsync(db, s, who!)) problem = "notparent";
            if (problem != null)
                return Results.Ok(new { enabled = s.Enabled, problem, message = ProblemText(problem), policy = s.Enabled ? policy : null });
            var agreed = !s.RequireAgreement || await AgreedAsync(db, s, who!);
            var children = await FaceSearch.ChildrenAsync(db, s, who!);
            var outChildren = new List<object>();
            foreach (var c in children) outChildren.Add(await ChildOut(db, c));
            // in parents mode the parent adds a child from the rosters of the parents' lists they are on
            var choices = new List<object>();
            if (s.Who == "parents" && children.Count < s.MaxChildren)
            {
                var taken = await PlayerTags.SameGirlAsync(db, children.Where(c => c.PlayerId != null).Select(c => c.PlayerId!.Value));
                foreach (var p in (await FaceSearch.AllowedPlayersAsync(db, s, who!)).Where(p => !taken.Contains(p.Id))
                             .OrderBy(p => p.Team!.Name).ThenBy(p => int.TryParse(p.Number, out var n) ? n : int.MaxValue))
                    choices.Add(new { playerId = p.Id, label = FaceSearch.LabelOf(new FaceChild(), p) });
            }
            return Results.Ok(new
            {
                enabled = true, problem = (string?)null, who = s.Who, signedIn = who!.SignedIn,
                agreed, policy, maxChildren = s.MaxChildren, canChange = s.ParentsCanChange, requireTagged = s.RequireTaggedPhoto,
                children = outChildren, choices,
                canAddOwn = s.Who == "everyone" && children.Count < s.MaxChildren,
                maxPicks = FaceSearch.MaxPicks,
            });
        }).RequireRateLimiting("faces");

        app.MapPost("/api/faces/agree", async (AgreeInput input, HttpContext ctx, AppDb db, SettingsService settings, FaceIndexer indexer) =>
        {
            if (!Csrf(ctx)) return Results.BadRequest("missing header");
            var (who, stop) = await GateAsync(ctx, db, settings, indexer, needAgreement: false);
            if (stop != null) return stop;
            var s = settings.FaceSearch;
            if (input.Version != s.PolicyVersion) return Results.Conflict("The policy changed while you were reading it. Please read it again.");
            var a = await db.FaceAgreements.FirstOrDefaultAsync(x => x.OwnerKey == who!.OwnerKey);
            if (a == null) db.FaceAgreements.Add(a = new FaceAgreement { OwnerKey = who!.OwnerKey });
            a.Email = who!.Email; a.Version = s.PolicyVersion; a.At = DateTime.UtcNow;
            await db.SaveChangesAsync();
            await FaceSearch.LogAsync(db, s, who.OwnerKey, who.Email, null, "agree", "policy " + s.PolicyVersion);
            return Results.Ok(new { agreed = true });
        }).RequireRateLimiting("faces");

        // adds a child: one of the roster players offered (parents mode), or a child by name only (everyone mode)
        app.MapPost("/api/faces/children", async (ClaimInput input, HttpContext ctx, AppDb db, SettingsService settings, FaceIndexer indexer) =>
        {
            if (!Csrf(ctx)) return Results.BadRequest("missing header");
            var (who, stop) = await GateAsync(ctx, db, settings, indexer);
            if (stop != null) return stop;
            var s = settings.FaceSearch;
            var mine = await FaceSearch.ChildrenAsync(db, s, who!);
            if (s.Who == "linked") return Results.BadRequest("Your child was set up by the site owner. Ask them to change it.");
            // without "parents can change", a removed child still counts, so the limit cannot be got round by removing and adding
            var used = s.ParentsCanChange ? mine.Count : await db.FaceChildren.CountAsync(c => c.OwnerKey == who!.OwnerKey);
            if (used >= s.MaxChildren) return Results.BadRequest($"Each sign-in can search for {s.MaxText}.");
            var c = new FaceChild { OwnerKey = who!.OwnerKey, Email = who.Email };
            if (s.Who == "parents")
            {
                if (input.PlayerId == null) return Results.BadRequest("Pick your child.");
                var allowed = await FaceSearch.AllowedPlayersAsync(db, s, who);
                var p = allowed.FirstOrDefault(x => x.Id == input.PlayerId);
                if (p == null) return Results.BadRequest("That player is not on a team you are a parent on.");
                var same = await PlayerTags.SameGirlAsync(db, new[] { p.Id });
                if (mine.Any(x => x.PlayerId != null && same.Contains(x.PlayerId.Value))) return Results.BadRequest("You already search for her.");
                c.PlayerId = p.Id;
            }
            else
            {
                var label = (input.Label ?? "").Trim();
                c.Label = label.Length == 0 ? "My child" : label.Length > 40 ? label[..40] : label;
            }
            db.FaceChildren.Add(c);
            await db.SaveChangesAsync();
            await FaceSearch.LogAsync(db, s, who.OwnerKey, who.Email, c.Id, "add", c.PlayerId?.ToString() ?? c.Label);
            return Results.Ok(await ChildOut(db, c));
        }).RequireRateLimiting("faces");

        // removing a child (and her picked faces) is the parent's to do only when "parents can change" is on
        app.MapDelete("/api/faces/children/{id:int}", async (int id, HttpContext ctx, AppDb db, SettingsService settings, FaceIndexer indexer) =>
        {
            if (!Csrf(ctx)) return Results.BadRequest("missing header");
            var (who, stop) = await GateAsync(ctx, db, settings, indexer);
            if (stop != null) return stop;
            var s = settings.FaceSearch;
            var c = await db.FaceChildren.FirstOrDefaultAsync(x => x.Id == id && x.OwnerKey == who!.OwnerKey);
            if (c == null) return Results.NotFound();
            if (!s.ParentsCanChange) return Results.BadRequest("Only the site owner can change this. Ask them.");
            db.FaceChildren.Remove(c);
            await db.SaveChangesAsync();
            await FaceSearch.LogAsync(db, s, who!.OwnerKey, who.Email, id, "remove");
            return Results.Ok(new { removed = true });
        }).RequireRateLimiting("faces");

        // photos to pick her face in: photos tagged with her when the rule says so, else any photo with faces they can open
        app.MapGet("/api/faces/children/{id:int}/pick", async (int id, int? before, HttpContext ctx, AppDb db, AccessService access, SettingsService settings, FaceIndexer indexer) =>
        {
            var (who, stop) = await GateAsync(ctx, db, settings, indexer);
            if (stop != null) return stop;
            var s = settings.FaceSearch;
            var c = (await FaceSearch.ChildrenAsync(db, s, who!)).FirstOrDefault(x => x.Id == id);
            if (c == null) return Results.NotFound();
            var open = await FaceSearch.OpenGalleriesAsync(db, access, ctx, s);
            var q = db.Photos.AsNoTracking().Where(p => p.Approved && open.Keys.Contains(p.GalleryId) && db.FacePrints.Any(f => f.PhotoId == p.Id));
            var tagged = c.PlayerId != null && s.RequireTaggedPhoto;
            if (tagged)
            {
                var ids = (await FaceSearch.TaggedPhotosAsync(db, c.PlayerId!.Value, open.Keys)).ToList();
                q = q.Where(p => ids.Contains(p.Id));
            }
            if (before != null) q = q.Where(p => p.Id < before);
            var photos = await q.OrderByDescending(p => p.Id).Take(24).ToListAsync();
            var pids = photos.Select(p => p.Id).ToList();
            var faces = (await db.FacePrints.AsNoTracking().Where(f => pids.Contains(f.PhotoId)).Select(f => new { f.Id, f.PhotoId, f.X, f.Y, f.W, f.H }).ToListAsync())
                .GroupBy(f => f.PhotoId).ToDictionary(g => g.Key, g => g.ToList());
            var scanning = await db.Photos.AnyAsync(p => p.Approved && open.Keys.Contains(p.GalleryId) && !db.FaceScans.Any(f => f.PhotoId == p.Id));
            return Results.Ok(new
            {
                tagged, scanning,
                photos = photos.Select(p => new
                {
                    p.Id, w = p.Width, h = p.Height, name = p.Name, gallery = open[p.GalleryId].Title,
                    faces = faces.GetValueOrDefault(p.Id)?.Select(f => new { f.Id, f.X, f.Y, f.W, f.H }),
                }),
                more = photos.Count == 24 ? photos[^1].Id : (int?)null,
            });
        }).RequireRateLimiting("faces");

        // saves the face(s) the parent picked as hers
        app.MapPost("/api/faces/children/{id:int}/pick", async (int id, PickInput input, HttpContext ctx, AppDb db, AccessService access, SettingsService settings, FaceIndexer indexer) =>
        {
            if (!Csrf(ctx)) return Results.BadRequest("missing header");
            var (who, stop) = await GateAsync(ctx, db, settings, indexer);
            if (stop != null) return stop;
            var s = settings.FaceSearch;
            var c = (await FaceSearch.ChildrenAsync(db, s, who!)).FirstOrDefault(x => x.Id == id);
            if (c == null) return Results.NotFound();
            if (c.Prints.Length > 0 && !s.ParentsCanChange) return Results.BadRequest("Her face is already picked. Only the site owner can change it.");
            var ids = (input.FaceIds ?? new()).Distinct().ToList();
            if (ids.Count == 0) return Results.BadRequest("Tap her face in a photo first.");
            if (ids.Count > FaceSearch.MaxPicks) return Results.BadRequest($"Pick up to {FaceSearch.MaxPicks} faces.");
            var faces = await db.FacePrints.AsNoTracking().Where(f => ids.Contains(f.Id)).ToListAsync();
            if (faces.Count != ids.Count) return Results.BadRequest("A photo changed. Reload the page and pick again.");
            // every face must come from a photo this parent may pick in: one they can open, and tagged with her when the rule is on
            var open = await FaceSearch.OpenGalleriesAsync(db, access, ctx, s);
            var photoIds = faces.Select(f => f.PhotoId).Distinct().ToList();
            var okPhotos = (await db.Photos.AsNoTracking().Where(p => photoIds.Contains(p.Id) && p.Approved && open.Keys.Contains(p.GalleryId)).Select(p => p.Id).ToListAsync()).ToHashSet();
            if (c.PlayerId != null && s.RequireTaggedPhoto) okPhotos.IntersectWith(await FaceSearch.TaggedPhotosAsync(db, c.PlayerId.Value, open.Keys));
            if (!photoIds.All(okPhotos.Contains)) return Results.BadRequest("Her face can only be picked in photos tagged with her.");
            // one face per photo: two faces in one photo cannot both be hers
            if (photoIds.Count != faces.Count) return Results.BadRequest("Pick one face per photo.");
            c.Prints = FaceSearch.Join(faces.Select(f => FaceEngine.FromBytes(f.Print)));
            c.PickedIn = string.Join(",", photoIds);
            c.PickedAt = DateTime.UtcNow;
            await db.SaveChangesAsync();
            await FaceSearch.LogAsync(db, s, who!.OwnerKey, who.Email, c.Id, "pick", $"{faces.Count} face(s) in photo(s) {c.PickedIn}");
            return Results.Ok(await ChildOut(db, c));
        }).RequireRateLimiting("faces");

        // her photos: every photo with a face like one she picked, in galleries this parent can open, newest game first
        app.MapGet("/api/faces/children/{id:int}/photos", async (int id, HttpContext ctx, AppDb db, AccessService access, SettingsService settings, FaceIndexer indexer) =>
        {
            var (who, stop) = await GateAsync(ctx, db, settings, indexer);
            if (stop != null) return stop;
            var s = settings.FaceSearch;
            var c = (await FaceSearch.ChildrenAsync(db, s, who!)).FirstOrDefault(x => x.Id == id);
            if (c == null) return Results.NotFound();
            if (c.Prints.Length == 0) return Results.BadRequest("Pick her face first.");
            var open = await FaceSearch.OpenGalleriesAsync(db, access, ctx, s);
            var matches = await FaceSearch.MatchesAsync(db, c, open.Keys, s.Threshold);
            var ids = matches.Keys.ToList();
            var photos = await db.Photos.AsNoTracking().Where(p => ids.Contains(p.Id)).ToListAsync();
            var groups = photos.GroupBy(p => p.GalleryId).Select(g => open[g.Key])
                .OrderByDescending(GalleryRules.SeasonDate).ThenByDescending(g => g.Id)
                .Select(g =>
                {
                    var hidden = GalleryRules.HiddenCoverId(g);
                    return new
                    {
                        slug = g.Slug, title = g.Title, eventDate = g.EventDate, eventEndDate = g.EventEndDate, location = g.Location,
                        photos = photos.Where(p => p.GalleryId == g.Id && p.Id != hidden).OrderBy(p => p.TakenAt).ThenBy(p => p.Name, StringComparer.OrdinalIgnoreCase)
                            .Select(p => new { p.Id, w = p.Width, h = p.Height, name = p.Name }).ToList(),
                    };
                }).Where(g => g.photos.Count > 0).ToList();
            var count = groups.Sum(g => g.photos.Count);
            await FaceSearch.LogAsync(db, s, who!.OwnerKey, who.Email, c.Id, "search", $"{count} photo(s)");
            var scanning = await db.Photos.AnyAsync(p => p.Approved && open.Keys.Contains(p.GalleryId) && !db.FaceScans.Any(f => f.PhotoId == p.Id));
            return Results.Ok(new { count, scanning, galleries = groups });
        }).RequireRateLimiting("faces");

        // ---------- admin ----------
        var secured = app.MapGroup("/api/admin").RequireAuthorization("Admin");

        secured.MapGet("/faces", async (AppDb db, SettingsService settings, FaceIndexer indexer) =>
        {
            var s = settings.FaceSearch;
            var inScope = (await db.Galleries.AsNoTracking().ToListAsync()).Where(g => FaceSearch.InScope(g, s)).Select(g => g.Id).ToList();
            var total = await db.Photos.CountAsync(p => p.Approved && inScope.Contains(p.GalleryId));
            var scanned = await db.FaceScans.CountAsync(f => db.Photos.Any(p => p.Id == f.PhotoId && inScope.Contains(p.GalleryId)));
            var parents = await db.FaceParents.AsNoTracking().OrderBy(p => p.Email).ThenBy(p => p.CreatedAt).ToListAsync();
            var players = await db.Players.AsNoTracking().Include(p => p.Team).ToListAsync();
            var byId = players.ToDictionary(p => p.Id);
            var children = await db.FaceChildren.AsNoTracking().OrderBy(c => c.Email).ThenBy(c => c.CreatedAt).ToListAsync();
            return Results.Ok(new
            {
                settings = s, defaultPolicy = FaceSearchSettings.DefaultPolicy, maxPolicy = FaceSearchSettings.MaxPolicy,
                status = new
                {
                    modelsPresent = indexer.ModelsPresent, modelsDir = indexer.ModelsDir, loadError = indexer.LoadError, lastError = indexer.LastError,
                    busy = indexer.Busy, photos = total, scanned, faces = await db.FacePrints.CountAsync(),
                    unreadable = await db.FaceScans.CountAsync(f => f.Error != ""),
                },
                parents = parents.Select(p => new { p.Id, p.Email, p.PlayerId, label = byId.TryGetValue(p.PlayerId, out var pl) ? FaceSearch.LabelOf(new FaceChild(), pl) : "?", p.CreatedAt }),
                children = children.Select(c => new
                {
                    c.Id, email = c.Email.Length > 0 ? c.Email : "(not signed in)", label = FaceSearch.LabelOf(c, c.PlayerId is { } pid && byId.TryGetValue(pid, out var pl) ? pl : null),
                    picks = c.Prints.Length / (FaceEngine.PrintLength * 4), c.PickedAt, c.CreatedAt,
                }),
                players = players.OrderBy(p => p.Team!.Name, StringComparer.OrdinalIgnoreCase).ThenByDescending(p => p.Team!.CreatedAt)
                    .ThenBy(p => int.TryParse(p.Number, out var n) ? n : int.MaxValue)
                    .Select(p => new { p.Id, label = FaceSearch.LabelOf(new FaceChild(), p) }),
            });
        });

        secured.MapPut("/faces/settings", async (FaceSearchSettings input, HttpContext ctx, AppDb db, SettingsService settings, FaceIndexer indexer) =>
        {
            if (!Csrf(ctx)) return Results.BadRequest("missing header");
            var before = settings.FaceSearch;
            var saved = settings.SetFaceSearch(input);
            object? deleted = null;
            if (before.Enabled && !saved.Enabled)
            {
                // turning it off deletes every face print and every picked face, as the policy promises
                var (prints, children) = await FaceSearch.ForgetAllAsync(db);
                deleted = new { prints, children };
                await FaceSearch.LogAsync(db, before, "admin", "", null, "off", $"deleted {prints} face prints and {children} picked children");
            }
            if (saved.Enabled) indexer.Poke();
            return Results.Ok(new { settings = saved, deleted });
        });

        secured.MapPost("/faces/parents", async (ParentInput input, HttpContext ctx, AppDb db, SettingsService settings) =>
        {
            if (!Csrf(ctx)) return Results.BadRequest("missing header");
            var email = GalleryPeople.Clean(new[] { input.Email ?? "" })?.FirstOrDefault();
            if (email == null) return Results.BadRequest("Type the parent's email address, the one they sign in with.");
            var p = await db.Players.AsNoTracking().Include(x => x.Team).FirstOrDefaultAsync(x => x.Id == input.PlayerId);
            if (p == null) return Results.BadRequest("Pick the child.");
            var s = settings.FaceSearch;
            var theirs = await db.FaceParents.Where(l => l.Email == email).Select(l => l.PlayerId).ToListAsync();
            var same = await PlayerTags.SameGirlAsync(db, new[] { p.Id });
            if (theirs.Any(same.Contains)) return Results.BadRequest("This parent is already linked to her.");
            var girls = 0;
            var seen = new HashSet<int>();
            foreach (var id in theirs) { if (seen.Contains(id)) continue; girls++; seen.UnionWith(await PlayerTags.SameGirlAsync(db, new[] { id })); }
            if (girls >= s.MaxChildren) return Results.BadRequest($"{email} is already linked to {s.MaxText}, the most each sign-in can search for. Change \"Children per sign-in\" above to allow more.");
            var link = new FaceParent { Email = email, PlayerId = p.Id };
            db.FaceParents.Add(link);
            await db.SaveChangesAsync();
            await FaceSearch.LogAsync(db, s, "admin", email, null, "link", FaceSearch.LabelOf(new FaceChild(), p));
            return Results.Ok(new { link.Id, link.Email, link.PlayerId, label = FaceSearch.LabelOf(new FaceChild(), p) });
        });

        // unlinking a parent also deletes the face they picked for her
        secured.MapDelete("/faces/parents/{id:int}", async (int id, HttpContext ctx, AppDb db, SettingsService settings) =>
        {
            if (!Csrf(ctx)) return Results.BadRequest("missing header");
            var link = await db.FaceParents.FirstOrDefaultAsync(x => x.Id == id);
            if (link == null) return Results.NotFound();
            var same = await PlayerTags.SameGirlAsync(db, new[] { link.PlayerId });
            db.FaceParents.Remove(link);
            await db.FaceChildren.Where(c => c.Email == link.Email && c.PlayerId != null && same.Contains(c.PlayerId.Value)).ExecuteDeleteAsync();
            await db.SaveChangesAsync();
            await FaceSearch.LogAsync(db, settings.FaceSearch, "admin", link.Email, null, "unlink", link.PlayerId.ToString());
            return Results.Ok(new { removed = true });
        });

        // resets a parent's child: her picked faces are deleted (in linked mode the parent can pick again)
        secured.MapDelete("/faces/children/{id:int}", async (int id, HttpContext ctx, AppDb db, SettingsService settings) =>
        {
            if (!Csrf(ctx)) return Results.BadRequest("missing header");
            var c = await db.FaceChildren.FirstOrDefaultAsync(x => x.Id == id);
            if (c == null) return Results.NotFound();
            db.FaceChildren.Remove(c);
            await db.SaveChangesAsync();
            await FaceSearch.LogAsync(db, settings.FaceSearch, c.OwnerKey, c.Email, id, "reset", "by the admin");
            return Results.Ok(new { removed = true });
        });

        // looks at every photo again (after changing the smallest face size, for example); parents' picks are kept
        secured.MapPost("/faces/rescan", async (HttpContext ctx, AppDb db, FaceIndexer indexer) =>
        {
            if (!Csrf(ctx)) return Results.BadRequest("missing header");
            await db.FacePrints.ExecuteDeleteAsync();
            await db.FaceScans.ExecuteDeleteAsync();
            indexer.Poke();
            return Results.Ok(new { started = true });
        });

        secured.MapGet("/faces/log", async (AppDb db) => Results.Ok(await db.FaceEvents.AsNoTracking().OrderByDescending(e => e.Id).Take(300)
            .Select(e => new { e.At, e.Email, e.Action, e.Detail, e.ChildId }).ToListAsync()));
    }
}
