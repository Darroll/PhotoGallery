using Microsoft.EntityFrameworkCore;

namespace PhotoGallery;

/// <summary>
/// An address the parents' emails went to: the secret in its "stop these emails" link, and whether the person used it.
/// Kept by address, so stopping covers every team list and every invite.
/// </summary>
public class MailRecipient
{
    /// <summary>Lower case.</summary>
    public string Email { get; set; } = "";
    public string Token { get; set; } = "";
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    /// <summary>The person asked for no more parents' emails or invites. Nothing more is sent to this address.</summary>
    public DateTime? StoppedAt { get; set; }
}

/// <summary>
/// Emails to a team's parents. A team season can name a People group as its parents' list. When one of its galleries is up
/// (it has photos and nothing new has arrived for a while) everyone on the list who can open it gets one email with the link;
/// photos added later bring at most one "more photos" email a day. The admin can also invite anyone to a gallery by email
/// with a personal note. Every email has a link to stop them.
/// </summary>
public static class ParentMail
{
    /// <summary>How long a gallery must be quiet (no new photos, and not just made) before its parents are told: the import may still be running.</summary>
    public static readonly TimeSpan Settle = TimeSpan.FromMinutes(30);
    /// <summary>At most one "more photos" email per gallery in this time.</summary>
    public static readonly TimeSpan Gap = TimeSpan.FromHours(23);
    /// <summary>Most addresses one invite goes to.</summary>
    public const int MaxInvite = 300;
    public const int MaxNote = 1000;
    /// <summary>The label of the share link that emails use to open a password gallery without the password.</summary>
    public const string LinkLabel = "Emailed to parents";

    /// <summary>Emails can be sent: a mail server and the site address (every email links back) are set up.</summary>
    public static bool Available(SettingsService settings) => settings.Email.Ready && settings.Email.SiteUrl.Length > 0;

    /// <summary>The addresses on the team's parents' list, lower case, or none.</summary>
    public static async Task<List<string>> ListAsync(AppDb db, Team? team)
    {
        if (team?.MailGroupId is not { } gid) return [];
        return await db.GroupMembers.Where(m => m.GroupId == gid).Select(m => m.Email).OrderBy(e => e).ToListAsync();
    }

    /// <summary>The photos a visitor sees: approved, without a cover kept out of the grid.</summary>
    public static async Task<int> PhotoCountAsync(AppDb db, Gallery g)
    {
        var hidden = GalleryRules.HiddenCoverId(g);
        return await db.Photos.CountAsync(p => p.GalleryId == g.Id && p.Approved && p.Id != hidden);
    }

    /// <summary>Who on this list can be emailed about this gallery: not stopped, and for a Specific people gallery only those invited.</summary>
    public static async Task<List<string>> ReachableAsync(AppDb db, Gallery g, IEnumerable<string> emails)
    {
        var list = emails.Select(e => e.Trim().ToLowerInvariant()).Where(e => e.Length > 0).Distinct().ToList();
        var stopped = (await db.MailRecipients.Where(r => r.StoppedAt != null && list.Contains(r.Email)).Select(r => r.Email).ToListAsync()).ToHashSet();
        var result = new List<string>();
        foreach (var e in list)
        {
            if (stopped.Contains(e)) continue;
            if (g.Visibility == Visibility.Restricted && !await GalleryPeople.AllowsEmailAsync(db, g, e)) continue;
            result.Add(e);
        }
        return result;
    }

    /// <summary>
    /// The address that opens the gallery from an email. A password gallery gets a share link (made once, labelled
    /// <see cref="LinkLabel"/>, revocable in its Share links) so parents need no password.
    /// </summary>
    public static async Task<string> LinkAsync(AppDb db, SettingsService settings, Gallery g)
    {
        var url = settings.Email.SiteUrl;
        if (g.Visibility != Visibility.Protected) return $"{url}/g/{Uri.EscapeDataString(g.Slug)}";
        var now = DateTime.UtcNow;
        var link = (await db.ShareLinks.Where(l => l.GalleryId == g.Id && l.Label == LinkLabel && !l.Revoked).ToListAsync())
            .FirstOrDefault(l => l.IsValid(now) && !l.DownloadsExhausted);
        if (link == null)
        {
            link = new ShareLink { GalleryId = g.Id, Label = LinkLabel, Token = Passwords.NewToken() };
            db.ShareLinks.Add(link);
            await db.SaveChangesAsync();
        }
        return $"{url}/s/{link.Token}";
    }

    static async Task<MailRecipient> RecipientAsync(AppDb db, string email)
    {
        var r = await db.MailRecipients.FirstOrDefaultAsync(x => x.Email == email)
                ?? db.MailRecipients.Local.FirstOrDefault(x => x.Email == email);
        if (r == null) { r = new MailRecipient { Email = email, Token = Passwords.NewToken() }; db.MailRecipients.Add(r); }
        return r;
    }

    /// <summary>"Saturday, December 13 at Field 3": the day and place of the gallery, or empty.</summary>
    static string When(Gallery g)
    {
        var day = g.EventDate is { } d ? d.ToString("dddd, MMMM d", System.Globalization.CultureInfo.InvariantCulture) : "";
        return string.Join(" at ", new[] { day, g.Location.Trim() }.Where(s => s.Length > 0));
    }

    static string Plural(int n, string one) => n == 1 ? $"1 {one}" : $"{n} {one}s";

    /// <summary>Queues one email per address. Returns how many were queued.</summary>
    static async Task<int> QueueAsync(AppDb db, SettingsService settings, Gallery g, List<string> to, string subject, string body, string why)
    {
        var url = settings.Email.SiteUrl;
        foreach (var e in to)
        {
            var r = await RecipientAsync(db, e);
            var signIn = g.Visibility == Visibility.Restricted ? $"\n\nSign in with this email address ({e}) to open it." : "";
            db.EmailOutbox.Add(new EmailOutbox
            {
                ToAddr = e, Subject = subject,
                Body = body + signIn + $"\n\n---\n{why} To stop these emails, open:\n{url}/mail/stop/{r.Token}"
            });
        }
        await db.SaveChangesAsync();
        return to.Count;
    }

    /// <summary>
    /// Emails the team's parents that the gallery is up (or, once it was, that more photos were added) and notes it on the
    /// gallery. Returns how many emails were queued. Does not look at the waiting time; <see cref="SendDueAsync"/> does.
    /// </summary>
    public static async Task<int> AnnounceAsync(AppDb db, SettingsService settings, Gallery g, Team team, DateTime? nowOverride = null)
    {
        var now = nowOverride ?? DateTime.UtcNow;
        var photos = await PhotoCountAsync(db, g);
        var to = await ReachableAsync(db, g, await ListAsync(db, team));
        var link = await LinkAsync(db, settings, g);
        var site = settings.SiteName;
        var when = When(g);
        string subject, body;
        if (g.AnnouncedAt == null)
        {
            subject = $"Photos are up: {g.Title}";
            body = $"{Plural(photos, "photo")} from {g.Title}{(when.Length > 0 ? $" ({when})" : "")} {(photos == 1 ? "is" : "are")} up on {site}:\n\n{link}";
        }
        else
        {
            var more = Math.Max(1, photos - g.AnnouncedPhotos);
            subject = $"{Plural(more, "more photo")}: {g.Title}";
            body = $"{Plural(more, "more photo")} {(more == 1 ? "has" : "have")} been added to {g.Title} on {site}:\n\n{link}";
        }
        var n = to.Count == 0 ? 0 : await QueueAsync(db, settings, g, to, subject, body, $"You get this because you are on the {team.FullName} parents' list on {site}.");
        g.AnnouncedAt = now;
        g.AnnouncedPhotos = photos;
        await db.SaveChangesAsync();
        return n;
    }

    /// <summary>
    /// Sends what is due: galleries of teams with a parents' list that are up and quiet, never announced, or with more photos
    /// since the last email a day or more ago. Called from the email loop.
    /// </summary>
    public static async Task SendDueAsync(AppDb db, SettingsService settings, DateTime? nowOverride = null)
    {
        if (!Available(settings)) return;
        var now = nowOverride ?? DateTime.UtcNow;
        var teams = await db.Teams.AsNoTracking().Where(t => t.MailGroupId != null).ToDictionaryAsync(t => t.Id);
        if (teams.Count == 0) return;
        var ids = teams.Keys.ToList();
        var quiet = now - Settle;
        var galleries = await db.Galleries.Where(g => g.TeamId != null && ids.Contains(g.TeamId.Value) && g.EmailParents && g.CreatedAt <= quiet).ToListAsync();
        foreach (var g in galleries)
        {
            if (GalleryRules.IsExpired(g)) continue;
            if (g.AnnouncedAt is { } last && now - last < Gap) continue;
            var photos = await PhotoCountAsync(db, g);
            if (photos == 0 || photos <= g.AnnouncedPhotos) continue;
            var newest = await db.Photos.Where(p => p.GalleryId == g.Id && p.Approved).MaxAsync(p => (DateTime?)p.AddedAt);
            if (newest > quiet) continue;   // still coming in
            await AnnounceAsync(db, settings, g, teams[g.TeamId!.Value], now);
        }
    }

    /// <summary>Emails a personal invitation to a gallery. Returns (queued, skipped because they stopped these emails or are not invited to a Specific people gallery).</summary>
    public static async Task<(int Sent, int Skipped)> InviteAsync(AppDb db, SettingsService settings, Gallery g, List<string> emails, string note)
    {
        var to = await ReachableAsync(db, g, emails);
        if (to.Count == 0) return (0, emails.Count);
        var link = await LinkAsync(db, settings, g);
        var site = settings.SiteName;
        var when = When(g);
        note = note.Trim();
        if (note.Length > MaxNote) note = note[..MaxNote];
        var body = (note.Length > 0 ? note + "\n\n" : "") +
                   $"Photos from {g.Title}{(when.Length > 0 ? $" ({when})" : "")} are on {site}:\n\n{link}";
        var n = await QueueAsync(db, settings, g, to, $"Photos from {g.Title}", body, $"You get this because you were invited to {site}.");
        return (n, emails.Count - n);
    }

    /// <summary>A person's "stop these emails" link. Returns false for an unknown link.</summary>
    public static async Task<bool> StopAsync(AppDb db, string token)
    {
        var r = await db.MailRecipients.FirstOrDefaultAsync(x => x.Token == token);
        if (r == null) return false;
        r.StoppedAt ??= DateTime.UtcNow;
        await db.SaveChangesAsync();
        return true;
    }
}
