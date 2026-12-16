using Microsoft.EntityFrameworkCore;

namespace PhotoGallery;

/// <summary>
/// Parents' emails (see <see cref="ParentMail"/>): a team season's parents' list, a gallery's "email parents when photos are up"
/// switch and send-now button, inviting people to a gallery by email, and the "stop these emails" link in every one.
/// </summary>
public static class ParentMailApi
{
    record TeamListInput(int? GroupId);
    record GallerySwitchInput(bool EmailParents);
    record InviteInput(List<string>? Emails, List<int>? GroupIds, string? Note);

    static bool Csrf(HttpContext ctx) => ctx.Request.Headers["X-Requested-With"] == "pg";

    public static void Map(WebApplication app)
    {
        app.MapGet("/mail/stop/{token}", async (string token, AppDb db) =>
            Results.Redirect(await ParentMail.StopAsync(db, token) ? "/?mailstopped=1" : "/?mailstopped=0"));

        var secured = app.MapGroup("/api/admin").RequireAuthorization("Admin");

        // a team season's parents' list: one of the People groups, or none
        secured.MapPut("/teams/{id:int}/maillist", async (int id, TeamListInput input, HttpContext ctx, AppDb db) =>
        {
            if (!Csrf(ctx)) return Results.BadRequest("missing header");
            var t = await db.Teams.FindAsync(id);
            if (t == null) return Results.NotFound();
            if (input.GroupId is { } gid && !await db.PeopleGroups.AnyAsync(g => g.Id == gid)) return Results.BadRequest("That group no longer exists. Reload the page.");
            t.MailGroupId = input.GroupId;
            await db.SaveChangesAsync();
            return Results.Ok(new { groupId = t.MailGroupId });
        });

        // what the gallery's Email parents section shows
        secured.MapGet("/galleries/{id:int}/parentmail", async (int id, AppDb db, SettingsService settings) =>
        {
            var g = await db.Galleries.AsNoTracking().FirstOrDefaultAsync(x => x.Id == id);
            if (g == null) return Results.NotFound();
            var team = g.TeamId is { } tid ? await db.Teams.AsNoTracking().FirstOrDefaultAsync(t => t.Id == tid) : null;
            var group = team?.MailGroupId is { } gid ? await db.PeopleGroups.AsNoTracking().FirstOrDefaultAsync(x => x.Id == gid) : null;
            var list = await ParentMail.ListAsync(db, team);
            var reach = await ParentMail.ReachableAsync(db, g, list);
            var stopped = await db.MailRecipients.AsNoTracking().Where(r => r.StoppedAt != null).Select(r => r.Email).OrderBy(e => e).ToListAsync();
            return Results.Ok(new
            {
                available = ParentMail.Available(settings),
                team = team == null ? null : new { team.Id, name = team.FullName },
                group = group == null ? null : new { group.Id, group.Name },
                listed = list.Count, reachable = reach.Count,
                stoppedOnList = list.Count(stopped.Contains),
                stopped,
                emailParents = g.EmailParents, announcedAt = g.AnnouncedAt, announcedPhotos = g.AnnouncedPhotos,
                photos = await ParentMail.PhotoCountAsync(db, g),
                visibility = g.Visibility,
                settleMinutes = (int)ParentMail.Settle.TotalMinutes,
            });
        });

        secured.MapPut("/galleries/{id:int}/parentmail", async (int id, GallerySwitchInput input, HttpContext ctx, AppDb db) =>
        {
            if (!Csrf(ctx)) return Results.BadRequest("missing header");
            var g = await db.Galleries.FindAsync(id);
            if (g == null) return Results.NotFound();
            g.EmailParents = input.EmailParents;
            await db.SaveChangesAsync();
            return Results.Ok(new { emailParents = g.EmailParents });
        });

        // email the team's parents now, without waiting
        secured.MapPost("/galleries/{id:int}/parentmail/send", async (int id, HttpContext ctx, AppDb db, SettingsService settings) =>
        {
            if (!Csrf(ctx)) return Results.BadRequest("missing header");
            if (!ParentMail.Available(settings)) return Results.BadRequest("Set up email first (Settings, Email alerts), including the site address.");
            var g = await db.Galleries.FindAsync(id);
            if (g == null) return Results.NotFound();
            if (GalleryRules.IsExpired(g)) return Results.BadRequest("This gallery has expired, so parents could not open it.");
            var team = g.TeamId is { } tid ? await db.Teams.FindAsync(tid) : null;
            if (team?.MailGroupId == null) return Results.BadRequest("Choose the team's parents' list first, on the Teams page.");
            if (await ParentMail.PhotoCountAsync(db, g) == 0) return Results.BadRequest("This gallery has no photos yet.");
            var n = await ParentMail.AnnounceAsync(db, settings, g, team);
            return Results.Ok(new { sent = n });
        });

        // a personal invitation by email: typed addresses and whole groups, with an optional note
        secured.MapPost("/galleries/{id:int}/invite", async (int id, InviteInput input, HttpContext ctx, AppDb db, SettingsService settings) =>
        {
            if (!Csrf(ctx)) return Results.BadRequest("missing header");
            if (!ParentMail.Available(settings)) return Results.BadRequest("Set up email first (Settings, Email alerts), including the site address.");
            var g = await db.Galleries.FindAsync(id);
            if (g == null) return Results.NotFound();
            if (GalleryRules.IsExpired(g)) return Results.BadRequest("This gallery has expired, so they could not open it.");
            var typed = GalleryPeople.Clean(input.Emails);
            if (typed == null) return Results.BadRequest("One of the addresses is not an email address.");
            var ids = input.GroupIds ?? [];
            var fromGroups = ids.Count == 0 ? [] : await db.GroupMembers.Where(m => ids.Contains(m.GroupId)).Select(m => m.Email).ToListAsync();
            var all = typed.Concat(fromGroups).Select(e => e.ToLowerInvariant()).Distinct().ToList();
            if (all.Count == 0) return Results.BadRequest("Type an email address or pick a group.");
            if (all.Count > ParentMail.MaxInvite) return Results.BadRequest($"That is {all.Count} people. Send to at most {ParentMail.MaxInvite} at a time.");
            var (sent, skipped) = await ParentMail.InviteAsync(db, settings, g, all, input.Note ?? "");
            return Results.Ok(new { sent, skipped });
        });
    }
}
