using Microsoft.EntityFrameworkCore;

namespace PhotoGallery;

/// <summary>
/// A player's photo page (/player/&lt;token&gt;): every photo of one girl across her games, seasons and teams, newest season
/// first, for parents to open on a phone and pass on. Anyone with the link can open it, so it shows only what anyone could
/// already see: approved photos in public, unexpired galleries of the team she was tagged for. Password, people-only,
/// unlisted and expired galleries never appear, and neither do teams she has no such photos on. Her name shows only when
/// her team puts names in tags; otherwise she is her jersey numbers. The admin can turn a page off or give it a new link.
/// </summary>
public static class PlayerPages
{
    public record PagePhoto(int Id, int W, int H, string Name, DateTime Taken);
    public record PageGame(Gallery Gallery, Team Team, Player Player, string Season, List<PagePhoto> Photos);
    public record Page(string Label, List<(Team Team, Player Player)> Places, List<PageGame> Games)
    {
        public int Count => Games.Sum(g => g.Photos.Count);
    }

    /// <summary>The roster place behind a page link, or null when the link is unknown or her page is off.</summary>
    public static async Task<Player?> ByTokenAsync(AppDb db, string? token)
    {
        if (string.IsNullOrEmpty(token) || token.Length > 64) return null;
        var p = await db.Players.AsNoTracking().FirstOrDefaultAsync(x => x.PageToken == token);
        if (p == null) return null;
        var same = await PlayerTags.SameGirlAsync(db, new[] { p.Id });
        return await db.Players.AnyAsync(x => same.Contains(x.Id) && x.PageOff) ? null : p;
    }

    /// <summary>Her page link token, made now if this roster place has none yet. Null when her page is off.</summary>
    public static async Task<string?> TokenAsync(AppDb db, int playerId)
    {
        var same = await PlayerTags.SameGirlAsync(db, new[] { playerId });
        var places = await db.Players.Where(x => same.Contains(x.Id)).ToListAsync();
        if (places.Count == 0 || places.Any(x => x.PageOff)) return null;
        var p = places.First(x => x.Id == playerId);
        if (p.PageToken.Length == 0)
        {
            // one link for the girl: reuse the one another of her roster places already has
            p.PageToken = places.Select(x => x.PageToken).FirstOrDefault(t => t.Length > 0) ?? Passwords.NewToken();
            await db.SaveChangesAsync();
        }
        return p.PageToken;
    }

    /// <summary>Turns her page off or on, on every roster place she has.</summary>
    public static async Task SetOffAsync(AppDb db, int playerId, bool off)
    {
        var same = await PlayerTags.SameGirlAsync(db, new[] { playerId });
        foreach (var x in await db.Players.Where(x => same.Contains(x.Id)).ToListAsync()) x.PageOff = off;
        await db.SaveChangesAsync();
    }

    /// <summary>Gives her page a new link: the old one stops working everywhere it was shared.</summary>
    public static async Task<string> NewLinkAsync(AppDb db, int playerId)
    {
        var same = await PlayerTags.SameGirlAsync(db, new[] { playerId });
        var token = Passwords.NewToken();
        foreach (var x in await db.Players.Where(x => same.Contains(x.Id)).ToListAsync()) x.PageToken = token;
        await db.SaveChangesAsync();
        return token;
    }

    /// <summary>Everything on her page, as anyone with the link would see it.</summary>
    public static async Task<Page> BuildAsync(AppDb db, SettingsService settings, int playerId)
    {
        var same = await PlayerTags.SameGirlAsync(db, new[] { playerId });
        var players = await db.Players.AsNoTracking().Where(x => same.Contains(x.Id)).ToListAsync();
        var teamIds = players.Select(x => x.TeamId).Distinct().ToList();
        var teams = await db.Teams.AsNoTracking().Where(t => teamIds.Contains(t.Id)).ToDictionaryAsync(t => t.Id);
        var now = DateTime.UtcNow;
        var galleries = (await db.Galleries.AsNoTracking()
                .Where(g => g.TeamId != null && teamIds.Contains(g.TeamId.Value) && g.Visibility == Visibility.Public).ToListAsync())
            .Where(g => !GalleryRules.IsExpired(g)).ToList();
        var mode = settings.Home.Seasons;
        var games = new List<PageGame>();

        foreach (var player in players)
        {
            var team = teams[player.TeamId];
            var names = PlayerTags.TagNames(team, player).Select(n => n.ToLower()).ToList();
            var tagIds = await db.Tags.AsNoTracking().Where(t => names.Contains(t.Name.ToLower())).Select(t => t.Id).ToListAsync();
            if (tagIds.Count == 0) continue;
            // a tag only means her in her own team's galleries: another team's #10 is someone else
            foreach (var g in galleries.Where(g => g.TeamId == team.Id))
            {
                var hidden = GalleryRules.HiddenCoverId(g);
                var all = await db.Photos.AsNoTracking().Where(p => p.GalleryId == g.Id && p.Approved && p.Id != hidden).ToListAsync();
                var tagged = (await db.PhotoTags.AsNoTracking().Where(pt => tagIds.Contains(pt.TagId) && db.Photos.Any(p => p.Id == pt.PhotoId && p.GalleryId == g.Id))
                    .Select(pt => pt.PhotoId).ToListAsync()).ToHashSet();
                var hers = all.Where(p => tagged.Contains(p.Id)).ToList();
                // unedited RAW frames stay out where the gallery hides them, as its "Curated only" filter does
                if (g.HideRawOnly) hers = GalleryRules.Curated(g, all, hers);
                if (hers.Count == 0) continue;
                games.Add(new PageGame(g, team, player, GalleryRules.SeasonOf(g, mode, team.Season),
                    hers.OrderBy(p => p.TakenAt).ThenBy(p => p.Name, StringComparer.OrdinalIgnoreCase)
                        .Select(p => new PagePhoto(p.Id, p.Width, p.Height, p.Name, p.TakenAt)).ToList()));
            }
        }

        games = games.OrderByDescending(x => GalleryRules.SeasonDate(x.Gallery)).ThenByDescending(x => x.Gallery.Id).ToList();
        // only the roster places with photos here: a team seen only in private galleries is not named
        var places = games.Select(x => (x.Team, x.Player)).DistinctBy(x => x.Player.Id).ToList();
        return new Page(LabelOf(places), places, games);
    }

    /// <summary>
    /// How the page names her: her name when one of her teams puts names in tags, else her numbers ("#42", or "#42 and #11"
    /// when she wears different numbers on different teams).
    /// </summary>
    public static string LabelOf(List<(Team Team, Player Player)> places)
    {
        var named = places.FirstOrDefault(x => x.Team.TagWithNames && x.Player.Name.Length > 0);
        if (named.Player != null) return named.Player.Name;
        var numbers = places.Select(x => "#" + x.Player.Number).Distinct().ToList();
        return numbers.Count == 0 ? "Player" : numbers.Count == 1 ? numbers[0] : string.Join(", ", numbers.Take(numbers.Count - 1)) + " and " + numbers[^1];
    }
}
