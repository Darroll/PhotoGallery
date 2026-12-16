using System.Net;
using System.Net.Http.Json;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace PhotoGallery.Tests;

public class ParentMailTests(AppFactory app) : IClassFixture<AppFactory>
{
    static readonly SemaphoreSlim Serial = new(1, 1);   // the email settings are shared by every test in this class

    static string Unique(string prefix) => prefix + " " + Guid.NewGuid().ToString("N")[..6];

    static async Task EmailOnAsync(HttpClient admin)
    {
        var r = await admin.PutAsJsonAsync("/api/admin/settings/email", new { enabled = true, host = "127.0.0.1", port = 25, from = "gallery@example.test", to = "owner@example.test", siteUrl = "http://localhost" });
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
    }

    static async Task<int> GroupAsync(HttpClient admin, string name, params string[] emails)
    {
        var r = await admin.PostAsJsonAsync("/api/admin/groups", new { name, emails });
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return (await r.ReadAsync()).GetProperty("id").GetInt32();
    }

    /// <summary>A team whose parents' list is a new group with these addresses, and a gallery of that team.</summary>
    async Task<(int gid, string slug, string folder, int teamId)> TeamGalleryAsync(HttpClient admin, string title, int photos, int visibility = 0, params string[] parents)
    {
        var folder = app.NewFolder(photos);
        var r = await admin.PostAsJsonAsync("/api/admin/galleries", new { title, folder, visibility, password = visibility == 2 ? "secret-pass-1" : null });
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        var g = (await r.ReadAsync()).GetProperty("gallery");
        var gid = g.GetProperty("id").GetInt32();
        var team = await (await admin.PostAsJsonAsync("/api/admin/teams", new { name = Unique("Mail"), colors = "white shirts, blue numbers", roster = "10" })).ReadAsync();
        var teamId = team.GetProperty("id").GetInt32();
        Assert.Equal(HttpStatusCode.NoContent, (await admin.PutAsJsonAsync($"/api/admin/galleries/{gid}/team", new { teamId })).StatusCode);
        var group = await GroupAsync(admin, Unique("Parents"), parents);
        Assert.Equal(HttpStatusCode.OK, (await admin.PutAsJsonAsync($"/api/admin/teams/{teamId}/maillist", new { groupId = group })).StatusCode);
        return (gid, g.GetProperty("slug").GetString()!, folder, teamId);
    }

    Task SendDueAsync(TimeSpan later) => app.WithDbAsync(async db => { await ParentMail.SendDueAsync(db, app.Services.GetRequiredService<SettingsService>(), DateTime.UtcNow + later); return 0; });

    Task<List<EmailOutbox>> MailToAsync(string address) =>
        app.WithDbAsync(db => db.EmailOutbox.AsNoTracking().Where(e => e.ToAddr == address).OrderBy(e => e.Id).ToListAsync());

    [Fact]
    public async Task The_team_parents_hear_once_the_gallery_is_up_then_about_more_photos_at_most_daily()
    {
        await Serial.WaitAsync();
        try
        {
            var admin = await app.AdminAsync();
            await EmailOnAsync(admin);
            const string mom = "mom-up@example.test", dad = "dad-up@example.test";
            var title = Unique("Game vs Rovers");
            var (gid, slug, folder, _) = await TeamGalleryAsync(admin, title, 3, 0, mom, dad);

            // the photos may still be coming in: nothing yet
            await SendDueAsync(TimeSpan.Zero);
            Assert.Empty(await MailToAsync(mom));

            var status = await (await admin.GetAsync($"/api/admin/galleries/{gid}/parentmail")).ReadAsync();
            Assert.True(status.GetProperty("available").GetBoolean());
            Assert.Equal(2, status.GetProperty("reachable").GetInt32());
            Assert.True(status.GetProperty("emailParents").GetBoolean());

            await SendDueAsync(TimeSpan.FromMinutes(31));
            var m = Assert.Single(await MailToAsync(mom));
            Assert.Single(await MailToAsync(dad));
            Assert.Equal($"Photos are up: {title}", m.Subject);
            Assert.Contains("3 photos from", m.Body);
            Assert.Contains($"http://localhost/g/{slug}", m.Body);
            Assert.Matches(@"/mail/stop/[A-Za-z0-9_-]+", m.Body);

            // once only
            await SendDueAsync(TimeSpan.FromMinutes(40));
            Assert.Single(await MailToAsync(mom));

            // two more photos: one email a day at most, and only once they have stopped coming
            TestImages.Write(Path.Combine(app.Library, folder, "x.jpg"), 500, 300, 90);
            TestImages.Write(Path.Combine(app.Library, folder, "y.jpg"), 520, 300, 120);
            Assert.Equal(HttpStatusCode.OK, (await admin.PostAsync($"/api/admin/galleries/{gid}/scan", null)).StatusCode);
            await SendDueAsync(TimeSpan.FromHours(2));
            Assert.Single(await MailToAsync(mom));
            await SendDueAsync(TimeSpan.FromHours(25));
            var more = (await MailToAsync(mom)).Last();
            Assert.Equal($"2 more photos: {title}", more.Subject);
            await SendDueAsync(TimeSpan.FromHours(50));
            Assert.Equal(2, (await MailToAsync(mom)).Count);

            // the link in the email stops every parents' email to that address, without signing in
            var token = Regex.Match(m.Body, @"/mail/stop/([A-Za-z0-9_-]+)").Groups[1].Value;
            var stop = await app.NewClient().GetAsync($"/mail/stop/{token}");
            Assert.Equal("/?mailstopped=1", stop.Headers.Location?.OriginalString);
            Assert.Equal("/?mailstopped=0", (await app.NewClient().GetAsync("/mail/stop/nope")).Headers.Location?.OriginalString);
            var sent = await (await admin.PostAsync($"/api/admin/galleries/{gid}/parentmail/send", null)).ReadAsync();
            Assert.Equal(1, sent.GetProperty("sent").GetInt32());
            Assert.Equal(2, (await MailToAsync(mom)).Count);
            Assert.Equal(3, (await MailToAsync(dad)).Count);
        }
        finally { Serial.Release(); }
    }

    [Fact]
    public async Task A_gallery_can_opt_out_and_galleries_without_a_list_send_nothing()
    {
        await Serial.WaitAsync();
        try
        {
            var admin = await app.AdminAsync();
            await EmailOnAsync(admin);
            const string mom = "mom-off@example.test";
            var (gid, _, _, teamId) = await TeamGalleryAsync(admin, Unique("Off game"), 1, 0, mom);
            Assert.Equal(HttpStatusCode.OK, (await admin.PutAsJsonAsync($"/api/admin/galleries/{gid}/parentmail", new { emailParents = false })).StatusCode);
            await SendDueAsync(TimeSpan.FromHours(1));
            Assert.Empty(await MailToAsync(mom));

            // back on, but the team has no list any more
            await admin.PutAsJsonAsync($"/api/admin/galleries/{gid}/parentmail", new { emailParents = true });
            Assert.Equal(HttpStatusCode.OK, (await admin.PutAsJsonAsync($"/api/admin/teams/{teamId}/maillist", new { groupId = (int?)null })).StatusCode);
            await SendDueAsync(TimeSpan.FromHours(1));
            Assert.Empty(await MailToAsync(mom));
            Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsync($"/api/admin/galleries/{gid}/parentmail/send", null)).StatusCode);
        }
        finally { Serial.Release(); }
    }

    [Fact]
    public async Task A_password_gallery_is_emailed_with_a_share_link_and_a_specific_people_gallery_only_to_those_invited()
    {
        await Serial.WaitAsync();
        try
        {
            var admin = await app.AdminAsync();
            await EmailOnAsync(admin);
            const string mom = "mom-pw@example.test";
            var (pid, pslug, _, _) = await TeamGalleryAsync(admin, Unique("Password game"), 1, 2, mom);
            await admin.PostAsync($"/api/admin/galleries/{pid}/parentmail/send", null);
            var m = Assert.Single(await MailToAsync(mom));
            var link = Regex.Match(m.Body, @"http://localhost/s/([A-Za-z0-9_-]+)").Groups[1].Value;
            Assert.NotEmpty(link);
            var open = await app.NewClient().GetAsync($"/s/{link}");
            Assert.Equal($"/g/{pslug}", open.Headers.Location?.OriginalString);
            // the same link the next time, not a new one per email
            await admin.PostAsync($"/api/admin/galleries/{pid}/parentmail/send", null);
            Assert.Contains($"/s/{link}", (await MailToAsync(mom)).Last().Body);
            Assert.Equal(1, await app.WithDbAsync(db => db.ShareLinks.CountAsync(l => l.GalleryId == pid && l.Label == ParentMail.LinkLabel)));

            const string invited = "in-r@example.test", outsider = "out-r@example.test";
            var (rid, _, _, _) = await TeamGalleryAsync(admin, Unique("Restricted game"), 1, 3, invited, outsider);
            await admin.PutAsJsonAsync($"/api/admin/galleries/{rid}/people", new { emails = new[] { invited } });
            await admin.PostAsync($"/api/admin/galleries/{rid}/parentmail/send", null);
            Assert.Contains($"Sign in with this email address ({invited})", Assert.Single(await MailToAsync(invited)).Body);
            Assert.Empty(await MailToAsync(outsider));
        }
        finally { Serial.Release(); }
    }

    [Fact]
    public async Task The_admin_invites_people_by_email_with_a_note()
    {
        await Serial.WaitAsync();
        try
        {
            var admin = await app.AdminAsync();
            await EmailOnAsync(admin);
            var r = await admin.PostAsJsonAsync("/api/admin/galleries", new { title = Unique("Invite game"), folder = app.NewFolder(1), visibility = 1 });
            var g = (await r.ReadAsync()).GetProperty("gallery");
            var gid = g.GetProperty("id").GetInt32();
            var slug = g.GetProperty("slug").GetString()!;
            var group = await GroupAsync(admin, Unique("Grandparents"), "grandma-inv@example.test", "typed-inv@example.test");

            Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsJsonAsync($"/api/admin/galleries/{gid}/invite", new { emails = new[] { "not an address" } })).StatusCode);
            Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsJsonAsync($"/api/admin/galleries/{gid}/invite", new { emails = Array.Empty<string>() })).StatusCode);

            var res = await (await admin.PostAsJsonAsync($"/api/admin/galleries/{gid}/invite", new { emails = new[] { "Typed-Inv@example.test" }, groupIds = new[] { group }, note = "Great game today!" })).ReadAsync();
            Assert.Equal(2, res.GetProperty("sent").GetInt32());   // the typed address is also in the group: one email
            var m = Assert.Single(await MailToAsync("typed-inv@example.test"));
            Assert.StartsWith("Great game today!", m.Body);
            Assert.Contains($"http://localhost/g/{slug}", m.Body);
            Assert.Single(await MailToAsync("grandma-inv@example.test"));

            // someone who stopped these emails is skipped
            var token = Regex.Match(m.Body, @"/mail/stop/([A-Za-z0-9_-]+)").Groups[1].Value;
            await app.NewClient().GetAsync($"/mail/stop/{token}");
            res = await (await admin.PostAsJsonAsync($"/api/admin/galleries/{gid}/invite", new { groupIds = new[] { group } })).ReadAsync();
            Assert.Equal(1, res.GetProperty("sent").GetInt32());
            Assert.Equal(1, res.GetProperty("skipped").GetInt32());
            Assert.Single(await MailToAsync("typed-inv@example.test"));
        }
        finally { Serial.Release(); }
    }

    [Fact]
    public async Task Nothing_is_offered_until_email_is_set_up()
    {
        var c = new AppFactory();
        try
        {
            var admin = await c.AdminAsync();
            var r = await admin.PostAsJsonAsync("/api/admin/galleries", new { title = "No mail", folder = c.NewFolder(1), visibility = 0 });
            var gid = (await r.ReadAsync()).GetProperty("gallery").GetProperty("id").GetInt32();
            Assert.False((await (await admin.GetAsync($"/api/admin/galleries/{gid}/parentmail")).ReadAsync()).GetProperty("available").GetBoolean());
            Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsJsonAsync($"/api/admin/galleries/{gid}/invite", new { emails = new[] { "a@example.test" } })).StatusCode);
        }
        finally { c.Dispose(); }
    }
}
