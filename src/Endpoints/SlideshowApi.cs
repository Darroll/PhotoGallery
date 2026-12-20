using Microsoft.EntityFrameworkCore;

namespace PhotoGallery;

/// <summary>
/// The team slideshow: the curated photos of every game of one team (or of one of its seasons), in game order, for a
/// team party on a TV. Teams go by name, as the home page's team chips do, so one show covers all of a team's seasons.
/// It plays only what anyone could already see on the home page: approved photos in public, unexpired galleries. The
/// admin gets the same, so a show on a shared screen never puts a private gallery up by accident.
/// </summary>
public static class SlideshowApi
{
    public const int MaxPhotos = 5000;

    public static void Map(WebApplication app)
    {
        app.MapGet("/api/slideshow/team", async (string? name, string? season, AppDb db, SettingsService settings) =>
        {
            name = (name ?? "").Trim();
            if (name.Length == 0 || name.Length > 200) return Results.NotFound();
            var lower = name.ToLower();
            var teams = await db.Teams.AsNoTracking().Where(t => t.Name.ToLower() == lower).ToDictionaryAsync(t => t.Id);
            if (teams.Count == 0) return Results.NotFound();
            var ids = teams.Keys.ToList();
            var now = DateTime.UtcNow;
            var mode = settings.Home.Seasons;
            var galleries = (await db.Galleries.AsNoTracking()
                    .Where(g => g.TeamId != null && ids.Contains(g.TeamId.Value) && g.Visibility == Visibility.Public && (g.ExpiresAt == null || g.ExpiresAt > now))
                    .ToListAsync())
                .Where(g => string.IsNullOrEmpty(season) || string.Equals(GalleryRules.SeasonOf(g, mode, teams[g.TeamId!.Value].Season), season.Trim(), StringComparison.OrdinalIgnoreCase))
                // the story of the season: oldest game first
                .OrderBy(g => GalleryRules.SeasonDate(g)).ThenBy(g => g.Id).ToList();

            var gIds = galleries.Select(g => g.Id).ToList();
            var byGallery = (await db.Photos.AsNoTracking().Where(p => gIds.Contains(p.GalleryId) && p.Approved).ToListAsync())
                .GroupBy(p => p.GalleryId).ToDictionary(x => x.Key, x => x.ToList());
            var games = new List<object>();
            var photos = new List<object>();
            foreach (var g in galleries)
            {
                if (!byGallery.TryGetValue(g.Id, out var all)) continue;
                var hidden = GalleryRules.HiddenCoverId(g);
                all = all.Where(p => p.Id != hidden).ToList();
                // always curated: unedited RAW frames stay out wherever an edited photo can show instead
                var shown = GalleryRules.Curated(g, all, all);
                if (shown.Count == 0) continue;
                var sections = GalleryRules.Sections(g);
                var order = sections.Select((s, i) => (s.Folder, i)).ToDictionary(x => x.Folder, x => x.i, StringComparer.OrdinalIgnoreCase);
                int SecIndex(Photo p) => sections.Count == 0 ? 0 : order.TryGetValue(GalleryRules.SectionOf(g, p.RelPath), out var i) ? i : int.MaxValue;
                var gi = games.Count;
                games.Add(new { slug = g.Slug, title = g.Title, eventDate = g.EventDate, eventEndDate = g.EventEndDate, location = g.Location,
                    season = GalleryRules.SeasonOf(g, mode, teams[g.TeamId!.Value].Season), game = GalleryRules.GameOut(GalleryRules.GameOf(g)) });
                // in the gallery's own order (as visitors see it), section by section
                foreach (var p in GalleryRules.Sort(shown, g, x => x.TakenAt, x => x.Name, x => x.AddedAt).OrderBy(SecIndex))
                {
                    if (photos.Count >= MaxPhotos) break;
                    photos.Add(new { id = p.Id, w = p.Width, h = p.Height, name = p.Name, rawOnly = p.RawOnly, g = gi });
                }
                if (photos.Count >= MaxPhotos) break;
            }
            var t0 = teams.Values.OrderByDescending(t => t.Id).First();
            return Results.Ok(new { team = t0.Name, season = string.IsNullOrEmpty(season) ? null : season.Trim(), look = TeamLook.ForVisitors(t0), games, photos });
        }).RequireRateLimiting("viewed");
    }
}
