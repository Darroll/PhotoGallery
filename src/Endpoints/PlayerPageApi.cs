using Microsoft.EntityFrameworkCore;

namespace PhotoGallery;

/// <summary>
/// A player's photo page: every photo of one girl in public galleries, across games, seasons and teams. Parents reach it from
/// a player chip in a gallery and share its link. See <see cref="PlayerPages"/> for what it may show.
/// </summary>
public static class PlayerPageApi
{
    record OffInput(bool Off);

    static bool Csrf(HttpContext ctx) => ctx.Request.Headers["X-Requested-With"] == "pg";

    static string Origin(HttpContext ctx, SettingsService settings) =>
        (settings.Email.SiteUrl.Length > 0 ? settings.Email.SiteUrl : $"{ctx.Request.Scheme}://{ctx.Request.Host}").TrimEnd('/');

    public static string Path(string token) => "/player/" + Uri.EscapeDataString(token);

    public static void Map(WebApplication app)
    {
        // the page itself; an unknown link and a page that was turned off answer the same
        app.MapGet("/api/player/{token}", async (string token, HttpContext ctx, AppDb db, SettingsService settings, ActivityLog activity) =>
        {
            var player = await PlayerPages.ByTokenAsync(db, token);
            if (player == null) return Results.NotFound();
            var page = await PlayerPages.BuildAsync(db, settings, player.Id);
            activity.Record(ctx, "view_player_page", null, null, PlayerPages.LabelOf(page.Places));
            var latest = page.Games.FirstOrDefault()?.Team;
            return Results.Ok(new
            {
                label = page.Label,
                count = page.Count,
                url = Origin(ctx, settings) + Path(token),
                places = page.Places.Select(x => new { team = x.Team.Name, season = x.Team.Season, number = x.Player.Number, logo = TeamLook.LogoUrl(x.Team) }),
                team = TeamLook.ForVisitors(latest),
                seasons = page.Games.GroupBy(x => x.Season).Select(s => new
                {
                    season = s.Key,
                    count = s.Sum(x => x.Photos.Count),
                    games = s.Select(x => new
                    {
                        slug = x.Gallery.Slug, title = x.Gallery.Title, location = x.Gallery.Location,
                        eventDate = x.Gallery.EventDate, eventEndDate = x.Gallery.EventEndDate,
                        game = GalleryRules.GameOut(GalleryRules.GameOf(x.Gallery)),
                        // the gallery opens filtered to her, where "Save all" and the download options are
                        player = PlayerTags.TagName(x.Team, x.Player),
                        number = x.Player.Number, team = x.Team.Name,
                        photos = x.Photos.Select(p => new { p.Id, w = p.W, h = p.H, name = p.Name }),
                    }),
                }),
            });
        }).RequireRateLimiting("viewed");

        // from a gallery's player chip: the link to her page, made on first use. Only offered when her page has photos.
        app.MapGet("/api/g/{slug}/player-page", async (string slug, string? tag, HttpContext ctx, AppDb db, AccessService access, SettingsService settings) =>
        {
            var g = await db.Galleries.AsNoTracking().FirstOrDefaultAsync(x => x.Slug == slug);
            if (g == null || g.TeamId == null) return Results.NotFound();
            if (!(await access.CheckAsync(ctx, g)).Allowed) return Results.NotFound();
            var team = await db.Teams.AsNoTracking().Include(t => t.Players).FirstOrDefaultAsync(t => t.Id == g.TeamId);
            var player = team == null ? null : PlayerFollows.PlayerOf(team, tag);
            if (player == null) return Results.NotFound();
            var page = await PlayerPages.BuildAsync(db, settings, player.Id);
            if (page.Count == 0) return Results.NotFound();
            var token = await PlayerPages.TokenAsync(db, player.Id);
            if (token == null) return Results.NotFound();
            return Results.Ok(new { url = Origin(ctx, settings) + Path(token), path = Path(token), count = page.Count, label = page.Label });
        }).RequireRateLimiting("viewed");

        var secured = app.MapGroup("/api/admin").RequireAuthorization("Admin");

        // the Teams page: her page's link, whether it is on, and how many photos it shows
        secured.MapGet("/players/{id:int}/page", async (int id, HttpContext ctx, AppDb db, SettingsService settings) =>
        {
            var p = await db.Players.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id);
            if (p == null) return Results.NotFound();
            var same = await PlayerTags.SameGirlAsync(db, new[] { id });
            var off = await db.Players.AnyAsync(x => same.Contains(x.Id) && x.PageOff);
            var page = await PlayerPages.BuildAsync(db, settings, id);
            var token = off ? null : await PlayerPages.TokenAsync(db, id);
            return Results.Ok(new { off, count = page.Count, games = page.Games.Count, label = page.Label, url = token == null ? null : Origin(ctx, settings) + Path(token), path = token == null ? null : Path(token) });
        });

        secured.MapPut("/players/{id:int}/page", async (int id, OffInput input, HttpContext ctx, AppDb db) =>
        {
            if (!Csrf(ctx)) return Results.BadRequest("missing header");
            if (!await db.Players.AnyAsync(x => x.Id == id)) return Results.NotFound();
            await PlayerPages.SetOffAsync(db, id, input.Off);
            return Results.Ok(new { off = input.Off });
        });

        secured.MapPost("/players/{id:int}/page/new-link", async (int id, HttpContext ctx, AppDb db, SettingsService settings) =>
        {
            if (!Csrf(ctx)) return Results.BadRequest("missing header");
            if (!await db.Players.AnyAsync(x => x.Id == id)) return Results.NotFound();
            var token = await PlayerPages.NewLinkAsync(db, id);
            return Results.Ok(new { url = Origin(ctx, settings) + Path(token), path = Path(token) });
        });
    }
}
