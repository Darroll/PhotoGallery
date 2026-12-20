using Microsoft.EntityFrameworkCore;

namespace PhotoGallery;

/// <summary>The burst culler in the admin: its site-wide settings, and per gallery the bursts found, keeping the best shot of each and bringing set-aside photos back.</summary>
public static class BurstApi
{
    public record GroupChoice(List<int>? Keep, List<int>? SetAside);
    public record ApplyInput(List<GroupChoice>? Groups);
    public record RestoreInput(List<int>? Ids);

    static bool Csrf(HttpContext ctx) => ctx.Request.Headers["X-Requested-With"] == "pg";

    public static void Map(WebApplication app)
    {
        var secured = app.MapGroup("/api/admin").RequireAuthorization("Admin");

        secured.MapGet("/settings/bursts", (SettingsService settings) => Results.Ok(settings.Bursts));
        secured.MapPut("/settings/bursts", (BurstSettings input, HttpContext ctx, SettingsService settings) =>
            !Csrf(ctx) ? Results.BadRequest("missing header") : Results.Ok(settings.SetBursts(input)));

        // the bursts of one gallery, measuring photos that have not been looked at yet (a few seconds for a big gallery the first time)
        secured.MapGet("/galleries/{id:int}/bursts", async (int id, AppDb db, ImageService images, SettingsService settings, CancellationToken ct) =>
        {
            var g = await db.Galleries.FindAsync([id], ct);
            if (g == null) return Results.NotFound();
            var s = settings.Bursts;
            var photos = await BurstCuller.Candidates(db, g).ToListAsync(ct);
            var measured = await BurstCuller.MeasureAsync(db, images, photos, ct);
            var prot = await BurstCuller.ProtectedAsync(db, g, s);
            var bursts = BurstCuller.Find(g, photos, s, prot);
            object Shape(Photo p, BurstCuller.Burst? b) => new
            {
                p.Id, p.Name, taken = p.TakenAt, sharpness = p.Sharpness, rawOnly = p.RawOnly, setAside = p.Culled,
                kept = p.BurstKept, @protected = prot.Contains(p.Id), suggested = b != null && b.Keepers.Contains(p.Id)
            };
            var inBursts = bursts.SelectMany(b => b.Photos).Select(p => p.Id).ToHashSet();
            return Results.Ok(new
            {
                settings = s,
                total = photos.Count,
                measured,
                unreadable = photos.Count(p => p.BurstHash == null),
                inBursts = inBursts.Count,
                setAside = photos.Count(p => p.Culled),
                toSetAside = bursts.Sum(b => b.Photos.Count(p => !b.Keepers.Contains(p.Id) && !p.Culled)),
                bursts = bursts.Select(b => new
                {
                    section = b.Section,
                    reviewed = b.Photos.Any(p => p.Culled || p.BurstKept),
                    photos = b.Photos.Select(p => Shape(p, b))
                }),
                // set aside but no longer in a burst (the settings changed): listed so they can be brought back
                strays = photos.Where(p => p.Culled && !inBursts.Contains(p.Id)).OrderBy(p => p.TakenAt).Select(p => Shape(p, null))
            });
        });

        // keep the chosen shots of each burst and set the rest aside
        secured.MapPost("/galleries/{id:int}/bursts/apply", async (int id, ApplyInput input, HttpContext ctx, AppDb db) =>
        {
            if (!Csrf(ctx)) return Results.BadRequest("missing header");
            var g = await db.Galleries.FindAsync(id);
            if (g == null) return Results.NotFound();
            var groups = input.Groups ?? new();
            var ids = groups.SelectMany(x => (x.Keep ?? new()).Concat(x.SetAside ?? new())).ToHashSet();
            if (ids.Count > 20000) return Results.BadRequest("Too many photos at once.");
            var photos = await BurstCuller.Candidates(db, g).Where(p => ids.Contains(p.Id)).ToDictionaryAsync(p => p.Id);
            int aside = 0, kept = 0;
            foreach (var grp in groups)
            {
                var keep = (grp.Keep ?? new()).Where(photos.ContainsKey).ToList();
                var drop = (grp.SetAside ?? new()).Where(photos.ContainsKey).Where(x => !keep.Contains(x)).ToList();
                if (keep.Count == 0 && drop.Count > 0) return Results.BadRequest("Keep at least one photo of each burst.");
                foreach (var k in keep) { var p = photos[k]; BurstCuller.SetAside(p, false); p.BurstKept = true; kept++; }
                foreach (var d in drop)
                {
                    var p = photos[d];
                    if (p.Id == g.CoverPhotoId) continue;   // the cover always stays
                    if (!p.Culled) aside++;
                    BurstCuller.SetAside(p, true);
                }
            }
            await db.SaveChangesAsync();
            return Results.Ok(new { setAside = aside, kept });
        });

        // bring set-aside photos back (all of the gallery's when no ids are given)
        secured.MapPost("/galleries/{id:int}/bursts/restore", async (int id, RestoreInput input, HttpContext ctx, AppDb db) =>
        {
            if (!Csrf(ctx)) return Results.BadRequest("missing header");
            var g = await db.Galleries.FindAsync(id);
            if (g == null) return Results.NotFound();
            var q = db.Photos.Where(p => p.GalleryId == id && p.Culled);
            if (input.Ids is { } list) q = q.Where(p => list.Contains(p.Id));
            var photos = await q.ToListAsync();
            foreach (var p in photos) { BurstCuller.SetAside(p, false); p.BurstKept = true; }
            await db.SaveChangesAsync();
            return Results.Ok(new { restored = photos.Count });
        });
    }
}
