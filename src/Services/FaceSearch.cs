using Microsoft.EntityFrameworkCore;

namespace PhotoGallery;

/// <summary>
/// Face search rules, set by the admin in Settings, Face search. Off by default. The defaults are the tight ones: only a
/// signed-in parent the admin linked to a child, one child per sign-in, her face picked from photos already tagged with
/// her, no changing it without the admin, and agreeing to the face search policy first. Everything here can be loosened.
/// </summary>
public class FaceSearchSettings
{
    public bool Enabled { get; set; }

    /// <summary>
    /// Who may use it. linked: parents the admin linked to a child on the Face search page (the tight default).
    /// parents: anyone on a team season's parents list (Teams, Parents' list), for a player on that roster.
    /// everyone: any signed-in visitor (or any visitor at all, when <see cref="RequireSignIn"/> is off), for one face they pick.
    /// </summary>
    public string Who { get; set; } = "linked";
    public static readonly string[] WhoModes = ["linked", "parents", "everyone"];

    /// <summary>Only signed-in visitors. Can be turned off only with Who = everyone; the other two need a verified email.</summary>
    public bool RequireSignIn { get; set; } = true;

    /// <summary>How many children one sign-in (or one browser, without sign-in) can search for.</summary>
    public int MaxChildren { get; set; } = 1;

    /// <summary>Her face must be picked in a photo already tagged with her. Stops a parent picking another child's face. Only applies to a child on a roster.</summary>
    public bool RequireTaggedPhoto { get; set; } = true;

    /// <summary>A parent may change the face they picked, or remove the child and pick another. Off: once picked, only the admin can reset it.</summary>
    public bool ParentsCanChange { get; set; }

    /// <summary>A parent must agree to the face search policy before using it, again whenever its text changes.</summary>
    public bool RequireAgreement { get; set; } = true;

    /// <summary>strict, normal or loose: how alike two faces must be to count as her. Strict misses more; loose shows more of the wrong child.</summary>
    public string Match { get; set; } = "normal";
    public static readonly string[] MatchModes = ["strict", "normal", "loose"];

    /// <summary>team: only galleries with a team are scanned for faces. all: every gallery.</summary>
    public string Scope { get; set; } = "team";
    public static readonly string[] Scopes = ["team", "all"];

    /// <summary>Faces smaller than this many pixels across (at 1600 pixels on the long side) are skipped: too small to tell children apart.</summary>
    public int MinFacePx { get; set; } = 28;

    /// <summary>Keep a log of who searched, picked a face or was reset, for the admin.</summary>
    public bool LogSearches { get; set; } = true;

    public string PolicyTitle { get; set; } = "Face search policy";
    /// <summary>{site}, {contact}, {max} and {year} are replaced when it is shown.</summary>
    public string Policy { get; set; } = DefaultPolicy;
    /// <summary>Changes whenever the policy text changes, so parents agree to the new text.</summary>
    public string PolicyVersion { get; set; } = "";

    public const int MaxPolicy = 20000;

    public const string DefaultPolicy = """
        Face search lets a parent find photos of their own child on {site} by her face, including photos where her jersey number cannot be seen. It is built to protect children first.

        Who can use it
        - Only a parent or guardian, signed in, whom the site owner has linked to their child.
        - Each sign-in can search for {max}. A parent cannot pick a different child; only the site owner can change that.
        - The child's face must be picked from photos already tagged with her, so nobody can choose another child's face.
        - Results only ever show photos the parent could already open on this site. Face search never opens a private gallery.

        What is stored, and where
        - When face search is on, this site works out a "face print" for each face in its team photos: a list of 128 numbers that describes the face. It is not a picture, and the face cannot be rebuilt from it.
        - It is worked out on this server, by software running here. No photo or face print is sent to any other company or online service, and nothing is used to train anyone's software.
        - For each parent: which child they search for, the face(s) they picked, when they agreed to this policy, and (if the site owner keeps one) a log of their searches.
        - Face prints are never shown to anyone, sold or shared.

        How long it is kept
        - A photo's face prints are deleted when the photo is deleted.
        - When the site owner turns face search off, every face print and every parent's picked face is deleted at once.
        - A parent's choice is deleted when the site owner removes it, or when they ask for their data to be deleted.

        Your choices
        Face search is optional. To have your child's face, or your own, left out of face search, or for a copy or deletion of what is held about you, write to {contact}.

        Copyright (c) {year} {site}.
        """;

    public float Threshold => Match switch { "strict" => 0.45f, "loose" => 0.363f, _ => 0.40f };

    /// <summary>A child slot reads as "1 child" or "up to 3 children".</summary>
    public string MaxText => MaxChildren == 1 ? "one child" : $"up to {MaxChildren} children";

    public FaceSearchSettings Sanitized()
    {
        static string Clip(string? s, int max) { s = (s ?? "").Trim(); return s.Length > max ? s[..max] : s; }
        var policy = (Policy ?? "").Replace("\r\n", "\n").Trim();
        if (policy.Length > MaxPolicy) policy = policy[..MaxPolicy];
        if (policy.Length == 0) policy = DefaultPolicy;
        var who = WhoModes.Contains(Who) ? Who : "linked";
        return new FaceSearchSettings
        {
            Enabled = Enabled,
            Who = who,
            // the other modes need a verified email to know who the parent is
            RequireSignIn = who != "everyone" || RequireSignIn,
            MaxChildren = Math.Clamp(MaxChildren, 1, 10),
            RequireTaggedPhoto = RequireTaggedPhoto,
            ParentsCanChange = ParentsCanChange,
            RequireAgreement = RequireAgreement,
            Match = MatchModes.Contains(Match) ? Match : "normal",
            Scope = Scopes.Contains(Scope) ? Scope : "team",
            MinFacePx = Math.Clamp(MinFacePx, 12, 200),
            LogSearches = LogSearches,
            PolicyTitle = Clip(PolicyTitle, 100) is { Length: > 0 } t ? t : "Face search policy",
            Policy = policy,
            PolicyVersion = PolicyVersionOf(policy),
        };
    }

    public static string PolicyVersionOf(string policy) =>
        Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(policy)))[..12].ToLowerInvariant();

    public string PolicyFor(string site, string contact) => Policy
        .Replace("{site}", site).Replace("{contact}", contact.Length > 0 ? contact : "the site owner")
        .Replace("{max}", MaxText).Replace("{year}", DateTime.UtcNow.Year.ToString());
}

/// <summary>One face found in a photo: where it is, as fractions of the photo's width and height, and its face print.</summary>
public class FacePrint
{
    public int Id { get; set; }
    public int PhotoId { get; set; }
    public float X { get; set; }
    public float Y { get; set; }
    public float W { get; set; }
    public float H { get; set; }
    public float Score { get; set; }
    /// <summary>128 floats, little-endian: <see cref="FaceEngine.ToBytes"/>.</summary>
    public byte[] Print { get; set; } = [];
}

/// <summary>A photo was looked at for faces (found some or none), so it is not looked at again.</summary>
public class FaceScan
{
    public int PhotoId { get; set; }
    public DateTime At { get; set; } = DateTime.UtcNow;
    public int Faces { get; set; }
    /// <summary>Why the photo could not be read, or empty.</summary>
    public string Error { get; set; } = "";
}

/// <summary>The admin's say-so: this email address belongs to a parent of this player (Who = linked).</summary>
public class FaceParent
{
    public int Id { get; set; }
    /// <summary>Lower case, as the parent's sign-in reports it.</summary>
    public string Email { get; set; } = "";
    public int PlayerId { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}

/// <summary>One child a parent searches for: who she is and the face(s) the parent picked as hers.</summary>
public class FaceChild
{
    public int Id { get; set; }
    /// <summary>"u:" + sign-in id, or "v:" + browser id when sign-in is not required.</summary>
    public string OwnerKey { get; set; } = "";
    /// <summary>The parent's verified email, lower case, or empty without sign-in.</summary>
    public string Email { get; set; } = "";
    /// <summary>Her roster place, or null in "everyone" mode.</summary>
    public int? PlayerId { get; set; }
    /// <summary>What the parent calls her when she is not on a roster ("My daughter").</summary>
    public string Label { get; set; } = "";
    /// <summary>The picked faces' prints, each 128 floats, one after another. Copied, so a rescan cannot change them.</summary>
    public byte[] Prints { get; set; } = [];
    /// <summary>Photo ids the faces were picked in, comma separated, for the admin and to show the parent.</summary>
    public string PickedIn { get; set; } = "";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? PickedAt { get; set; }
}

/// <summary>A parent agreed to a version of the face search policy.</summary>
public class FaceAgreement
{
    public string OwnerKey { get; set; } = "";
    public string Email { get; set; } = "";
    public string Version { get; set; } = "";
    public DateTime At { get; set; } = DateTime.UtcNow;
}

/// <summary>A face search log line for the admin: who did what, when.</summary>
public class FaceEvent
{
    public long Id { get; set; }
    public DateTime At { get; set; } = DateTime.UtcNow;
    public string Email { get; set; } = "";
    public string OwnerKey { get; set; } = "";
    public int? ChildId { get; set; }
    /// <summary>agree, pick, search, remove, reset (by the admin), link, unlink, off.</summary>
    public string Action { get; set; } = "";
    public string Detail { get; set; } = "";
}

/// <summary>
/// The rules of face search, kept in one place so the API and the tests use the same ones. A parent sees only photos
/// they can already open; prints are made only for galleries in scope; one sign-in gets <see cref="FaceSearchSettings.MaxChildren"/>.
/// </summary>
public static class FaceSearch
{
    public const int MaxPicks = 5;

    /// <summary>Who is asking, as far as face search cares.</summary>
    public record Asker(string OwnerKey, string Email, bool SignedIn);

    /// <summary>Who is asking, or why they cannot use face search: "off", "signin", "noemail".</summary>
    public static (Asker? Who, string? Problem) WhoIs(HttpContext ctx, FaceSearchSettings s)
    {
        if (!s.Enabled) return (null, "off");
        var sub = AuthApi.Sub(ctx);
        if (sub == null)
        {
            if (s.RequireSignIn) return (null, "signin");
            var vid = ActivityLog.EnsureVisitorId(ctx);
            return (new Asker("v:" + vid, "", false), null);
        }
        var email = GalleryPeople.VerifiedEmail(ctx.User) ?? "";
        if (s.Who != "everyone" && email.Length == 0) return (null, "noemail");
        return (new Asker("u:" + sub, email, true), null);
    }

    /// <summary>A gallery's photos are scanned for faces and can be searched.</summary>
    public static bool InScope(Gallery g, FaceSearchSettings s) => s.Scope == "all" || g.TeamId != null;

    /// <summary>The players this asker may search for, before the per-sign-in limit: their linked children, or the rosters of the parents' lists they are on.</summary>
    public static async Task<List<Player>> AllowedPlayersAsync(AppDb db, FaceSearchSettings s, Asker who)
    {
        if (who.Email.Length == 0) return new();
        if (s.Who == "linked")
        {
            var ids = await db.FaceParents.AsNoTracking().Where(l => l.Email == who.Email).OrderBy(l => l.CreatedAt).Select(l => l.PlayerId).ToListAsync();
            var players = await db.Players.AsNoTracking().Include(p => p.Team).Where(p => ids.Contains(p.Id)).ToListAsync();
            return ids.Select(id => players.FirstOrDefault(p => p.Id == id)).Where(p => p != null).Select(p => p!).ToList();
        }
        if (s.Who == "parents")
        {
            var groups = await db.GroupMembers.AsNoTracking().Where(m => m.Email == who.Email).Select(m => m.GroupId).ToListAsync();
            if (groups.Count == 0) return new();
            return await db.Players.AsNoTracking().Include(p => p.Team)
                .Where(p => p.Team!.MailGroupId != null && groups.Contains(p.Team.MailGroupId.Value)).ToListAsync();
        }
        return new();
    }

    /// <summary>The asker may use face search at all: in linked and parents modes, only with a child to search for.</summary>
    public static async Task<bool> MayUseAsync(AppDb db, FaceSearchSettings s, Asker who) =>
        s.Who == "everyone" || (await AllowedPlayersAsync(db, s, who)).Count > 0 || await db.FaceChildren.AnyAsync(c => c.OwnerKey == who.OwnerKey);

    /// <summary>
    /// This asker's children. In linked mode the admin's links make them (up to the limit, oldest link first), and a child
    /// whose link was removed is dropped along with her picked face. In parents mode a child whose roster is no longer on a
    /// parents' list the asker is on is dropped too.
    /// </summary>
    public static async Task<List<FaceChild>> ChildrenAsync(AppDb db, FaceSearchSettings s, Asker who)
    {
        var mine = await db.FaceChildren.Where(c => c.OwnerKey == who.OwnerKey).OrderBy(c => c.CreatedAt).ToListAsync();
        if (s.Who == "everyone") return mine.Take(s.MaxChildren).ToList();
        var allowed = await AllowedPlayersAsync(db, s, who);
        var allowedGirls = await PlayerTags.SameGirlAsync(db, allowed.Select(p => p.Id));
        var stale = mine.Where(c => c.PlayerId == null || !allowedGirls.Contains(c.PlayerId.Value)).ToList();
        if (stale.Count > 0)
        {
            db.FaceChildren.RemoveRange(stale);
            await db.SaveChangesAsync();
            mine = mine.Except(stale).ToList();
        }
        if (s.Who == "linked")
        {
            // one slot per girl the admin linked, made the first time the parent comes
            foreach (var p in allowed)
            {
                if (mine.Count >= s.MaxChildren) break;
                var same = await PlayerTags.SameGirlAsync(db, new[] { p.Id });
                if (mine.Any(c => c.PlayerId != null && same.Contains(c.PlayerId.Value))) continue;
                var c = new FaceChild { OwnerKey = who.OwnerKey, Email = who.Email, PlayerId = p.Id };
                db.FaceChildren.Add(c);
                mine.Add(c);
            }
            await db.SaveChangesAsync();
        }
        return mine.Take(s.MaxChildren).ToList();
    }

    /// <summary>Galleries this visitor can open right now that face search covers, by id.</summary>
    public static async Task<Dictionary<int, Gallery>> OpenGalleriesAsync(AppDb db, AccessService access, HttpContext ctx, FaceSearchSettings s)
    {
        var all = await db.Galleries.AsNoTracking().ToListAsync();
        var open = new Dictionary<int, Gallery>();
        foreach (var g in all.Where(g => InScope(g, s) && !GalleryRules.IsExpired(g)))
        {
            // unlisted galleries open with their address, but face search must not reveal them to someone who never had it
            if (g.Visibility == Visibility.Unlisted && !AccessService.IsAdmin(ctx)) continue;
            if ((await access.CheckAsync(ctx, g)).Allowed) open[g.Id] = g;
        }
        return open;
    }

    /// <summary>Photos tagged with her, in the given galleries: the only photos her face may be picked from when the rule is on.</summary>
    public static async Task<HashSet<int>> TaggedPhotosAsync(AppDb db, int playerId, IEnumerable<int> galleryIds)
    {
        var same = await PlayerTags.SameGirlAsync(db, new[] { playerId });
        var places = await db.Players.AsNoTracking().Include(p => p.Team).Where(p => same.Contains(p.Id)).ToListAsync();
        var gids = galleryIds.ToList();
        var result = new HashSet<int>();
        foreach (var p in places)
        {
            var names = PlayerTags.TagNames(p.Team!, p).Select(n => n.ToLower()).ToList();
            var tagIds = await db.Tags.AsNoTracking().Where(t => names.Contains(t.Name.ToLower())).Select(t => t.Id).ToListAsync();
            if (tagIds.Count == 0) continue;
            // a tag means her only in her own team's galleries: another team's #10 is someone else
            var ids = await db.PhotoTags.AsNoTracking()
                .Where(pt => tagIds.Contains(pt.TagId) && db.Photos.Any(ph => ph.Id == pt.PhotoId && ph.Approved && gids.Contains(ph.GalleryId) && db.Galleries.Any(g => g.Id == ph.GalleryId && g.TeamId == p.TeamId)))
                .Select(pt => pt.PhotoId).ToListAsync();
            result.UnionWith(ids);
        }
        return result;
    }

    public static List<float[]> PrintsOf(FaceChild c)
    {
        var list = new List<float[]>();
        const int size = FaceEngine.PrintLength * 4;
        for (int i = 0; i + size <= c.Prints.Length; i += size) list.Add(FaceEngine.FromBytes(c.Prints[i..(i + size)]));
        return list;
    }

    public static byte[] Join(IEnumerable<float[]> prints) => prints.SelectMany(FaceEngine.ToBytes).ToArray();

    /// <summary>The best likeness of a face print to any of her picked faces.</summary>
    public static float Likeness(List<float[]> picked, float[] print)
    {
        float best = -1;
        foreach (var p in picked) best = Math.Max(best, FaceEngine.Similarity(p, print));
        return best;
    }

    /// <summary>Photos in these galleries with a face like hers, best likeness per photo.</summary>
    public static async Task<Dictionary<int, float>> MatchesAsync(AppDb db, FaceChild child, IEnumerable<int> galleryIds, float threshold)
    {
        var picked = PrintsOf(child);
        var result = new Dictionary<int, float>();
        if (picked.Count == 0) return result;
        var gids = galleryIds.ToList();
        var rows = await db.FacePrints.AsNoTracking()
            .Where(f => db.Photos.Any(p => p.Id == f.PhotoId && p.Approved && gids.Contains(p.GalleryId)))
            .Select(f => new { f.PhotoId, f.Print }).ToListAsync();
        foreach (var r in rows)
        {
            var score = Likeness(picked, FaceEngine.FromBytes(r.Print));
            if (score < threshold) continue;
            if (!result.TryGetValue(r.PhotoId, out var old) || score > old) result[r.PhotoId] = score;
        }
        return result;
    }

    public static async Task LogAsync(AppDb db, FaceSearchSettings s, string ownerKey, string email, int? childId, string action, string detail = "")
    {
        if (!s.LogSearches) return;
        db.FaceEvents.Add(new FaceEvent { OwnerKey = ownerKey, Email = email, ChildId = childId, Action = action, Detail = detail.Length > 300 ? detail[..300] : detail });
        await db.SaveChangesAsync();
        // keep the log small: the newest 5000 lines
        var cut = await db.FaceEvents.OrderByDescending(e => e.Id).Skip(5000).Select(e => (long?)e.Id).FirstOrDefaultAsync();
        if (cut != null) await db.FaceEvents.Where(e => e.Id <= cut).ExecuteDeleteAsync();
    }

    /// <summary>Deletes every face print and every parent's picked faces: face search was turned off.</summary>
    public static async Task<(int Prints, int Children)> ForgetAllAsync(AppDb db)
    {
        var prints = await db.FacePrints.ExecuteDeleteAsync();
        await db.FaceScans.ExecuteDeleteAsync();
        var children = await db.FaceChildren.ExecuteDeleteAsync();
        return (prints, children);
    }

    /// <summary>How a child is named to her parent and the admin: her name or number on her team, or what the parent called her.</summary>
    public static string LabelOf(FaceChild c, Player? p) =>
        p == null ? (c.Label.Length > 0 ? c.Label : "My child") :
        p.Team != null && p.Name.Length > 0 ? $"{p.Name} (#{p.Number}, {p.Team.FullName})" :
        p.Team != null ? $"#{p.Number}, {p.Team.FullName}" : "#" + p.Number;
}

/// <summary>
/// Looks for faces in new photos in the background while face search is on, two at a time on two CPU threads, and keeps
/// prints only for galleries in scope. Turning face search off stops it (the API deletes the data).
/// </summary>
public class FaceIndexer(IServiceScopeFactory scopes, SettingsService settings, ImageService images, IConfiguration config, ILogger<FaceIndexer> log) : BackgroundService
{
    FaceEngine? engine;
    readonly object gate = new();
    readonly SemaphoreSlim wake = new(0);

    public string ModelsDir => FaceEngine.ModelsDir(config);
    public bool ModelsPresent => FaceEngine.ModelsPresent(ModelsDir);
    public string? LoadError { get; private set; }
    public string? LastError { get; private set; }
    public bool Busy { get; private set; }

    /// <summary>Starts work now instead of at the next check (face search was turned on, or a rescan was asked for).</summary>
    public void Poke() { if (wake.CurrentCount == 0) wake.Release(); }

    public FaceEngine? Engine()
    {
        lock (gate)
        {
            if (engine != null) return engine;
            engine = FaceEngine.TryLoad(ModelsDir, out var err);
            LoadError = err;
            if (err != null) log.LogWarning("Face search: {Error}", err);
            return engine;
        }
    }

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        try { await Task.Delay(TimeSpan.FromSeconds(20), ct); } catch (OperationCanceledException) { return; }
        while (!ct.IsCancellationRequested)
        {
            var more = false;
            try { more = await RunOnceAsync(ct); }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { return; }
            catch (Exception e) { LastError = e.Message; log.LogWarning(e, "Face search scan failed"); }
            finally { Busy = false; }
            try { await wake.WaitAsync(more ? TimeSpan.FromSeconds(1) : TimeSpan.FromMinutes(2), ct); }
            catch (OperationCanceledException) { return; }
        }
    }

    /// <summary>Scans one batch of photos. Returns true when there may be more to do.</summary>
    public async Task<bool> RunOnceAsync(CancellationToken ct)
    {
        var s = settings.FaceSearch;
        if (!s.Enabled) return false;
        using var scope = scopes.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDb>();

        // galleries that left the scope (lost their team) lose their prints
        var outOfScope = (await db.Galleries.AsNoTracking().ToListAsync()).Where(g => !FaceSearch.InScope(g, s)).Select(g => g.Id).ToList();
        if (outOfScope.Count > 0)
        {
            var photoIds = db.Photos.Where(p => outOfScope.Contains(p.GalleryId)).Select(p => p.Id);
            await db.FacePrints.Where(f => photoIds.Contains(f.PhotoId)).ExecuteDeleteAsync(ct);
            await db.FaceScans.Where(f => photoIds.Contains(f.PhotoId)).ExecuteDeleteAsync(ct);
        }

        var inScope = (await db.Galleries.AsNoTracking().ToListAsync()).Where(g => FaceSearch.InScope(g, s)).Select(g => g.Id).ToList();
        var batch = await db.Photos.AsNoTracking()
            .Where(p => inScope.Contains(p.GalleryId) && p.Approved && !db.FaceScans.Any(f => f.PhotoId == p.Id))
            .OrderByDescending(p => p.Id).Take(8).ToListAsync(ct);
        if (batch.Count == 0) return false;
        var eng = Engine();
        if (eng == null) return false;
        Busy = true;
        foreach (var p in batch)
        {
            ct.ThrowIfCancellationRequested();
            if (!settings.FaceSearch.Enabled) return false;   // turned off mid-batch: stop, the data is being deleted
            var scan = new FaceScan { PhotoId = p.Id };
            try
            {
                var src = await images.GetSourceAsync(p);
                if (src == null || !File.Exists(src)) scan.Error = "file not found";
                else
                {
                    var (w, h, faces) = await Task.Run(() => eng.AnalyseFile(src, 0.6f, s.MinFacePx), ct);
                    foreach (var f in faces)
                        db.FacePrints.Add(new FacePrint { PhotoId = p.Id, X = f.X / w, Y = f.Y / h, W = f.W / w, H = f.H / h, Score = f.Score, Print = FaceEngine.ToBytes(f.Print) });
                    scan.Faces = faces.Count;
                }
            }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                scan.Error = e.Message.Length > 200 ? e.Message[..200] : e.Message;
            }
            db.FaceScans.Add(scan);
            try { await db.SaveChangesAsync(ct); }
            catch (DbUpdateException) { db.ChangeTracker.Clear(); }   // the photo was deleted while it was being read
        }
        return true;
    }
}
