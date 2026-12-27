# PhotoGallery

Self-hosted photo galleries for Unraid, written in ASP.NET Core on .NET 11 (SQLite + libvips). Built first for sharing a youth team's game photos with the other parents: player tagging, a player filter and per-player pages, game details, and emails when new photos are up. No viewer accounts needed; one admin.

**New here?** Read [Getting started](docs/GETTING-STARTED.md) (about ten minutes, nothing but the container). Sharing outside your home (SWAG, Nginx Proxy Manager, Cloudflare Tunnel)? See [Proxy and tunnel setups](docs/PROXY.md). Something not working? See [Troubleshooting](docs/TROUBLESHOOTING.md). What changed between versions is in [CHANGELOG.md](CHANGELOG.md), and what is planned next, and the principles behind it, is in [ROADMAP.md](ROADMAP.md).

**Found a bug or a vulnerability?** Open a [GitHub issue](https://github.com/Darroll/PhotoGallery/issues/new/choose) for bugs and ideas; report security problems privately as described in [SECURITY.md](SECURITY.md).

**Private by default.** A fresh install shows nothing: no gallery exists until you create one, and a new gallery starts as **Protected** (password or share link), never public. Nobody can open `/admin` without the password you choose on first visit. The app's port (8080) is meant for your home network only: to share outside it, put a reverse proxy with HTTPS or a Cloudflare Tunnel in front, and never forward the port from your router. The Overview page warns if it ever sees a connection coming straight from the internet.

**Requirements:** Unraid (or any Docker host), a folder of photos, and free space on the app data share for the thumbnail cache (it grows with the size of your library). It runs on `linux/amd64`. No account anywhere, no cloud service, and the app sends nothing home: link previews, captions and email only reach the addresses you configure, and the optional **New versions** notice (Settings -> Site and appearance, off by default) only asks GitHub once a day for the newest version number.

**Supported files:** JPG, PNG, TIFF, WebP, HEIC and AVIF pictures; CR2, CR3, NEF, ARW, DNG, RAF, ORF, RW2, PEF and SRW RAW files. Video files are not supported; add YouTube links to a gallery instead.

## Screenshots

The galleries below are sample pictures (coloured circles), not real photos.

| Home page | A gallery |
|---|---|
| ![Home page listing three public galleries](docs/screenshots/home.png) | ![A gallery grid with Slideshow, Select, Favorites and Download buttons](docs/screenshots/gallery.png) |

| Viewer | On a phone |
|---|---|
| ![Full-screen viewer with Favorite, Select, Download, Details and Play](docs/screenshots/viewer.png) | <img src="docs/screenshots/gallery-phone.png" alt="A gallery on a phone" width="260"> |

| Admin overview | Admin galleries |
|---|---|
| ![Admin overview with colour-coded health checks](docs/screenshots/admin-overview.png) | ![Admin galleries list with visibility and photo counts](docs/screenshots/admin-galleries.png) |

## Features

| Need | How it works |
|---|---|
| Multiple galleries | Each gallery points at a folder under the photo library (read-only mount). Rescan any time. |
| Seasons and teams | Teams have seasons (Settings -> Teams), each with its own roster and jerseys; a girl typed by the same name on several rosters is one player, so following her covers every team and season she plays. The home page lists galleries by season, newest first, with earlier seasons folded away; within a season each roster (team season) gets its own heading with its logo and slideshow, so a school team and a club team of the same season are not mixed. A gallery's season is its team season, else it comes from the event date (Fall and Spring, August to July, or calendar year: Settings -> Site and appearance) unless a gallery names its own in its **Season** box. When galleries belong to different teams (or some to none), team chips show one team's galleries; search and the admin gallery list filter by team too. |
| Team logo and colors | Each team gets a logo and a main and second color on Settings -> Teams (shared by all its seasons, no CSS). Its galleries use the main color for buttons and highlights (kept readable in every theme), the second as a stripe under the header, and show the logo in the header and by the title. The home page shows logos on gallery cards and team chips. Tick **Use on every page** for one team to dress the home page, search, galleries without a team and the browser tab icon. |
| Search by description | Settings -> Automatic tagging -> **Describe each photo**: the AI writes a sentence about each photo's scene (a header in the rain, a save, a celebration) so parents can search in their own words, on the search page or in a gallery's **Search this gallery** box. It names only the gallery team's players tagged on the photo (by roster name, or #number when the roster has no name) and describes opponents only in general words. When a photo is retagged its description is written again. Edit one in the viewer's Details -> Description: your text stays as written, and if the players change later the AI rewrites it from your text, keeping your facts (warm-ups, a pre-match gathering) and changing only who is named. Off by default. |
| Player photo pages | Pick a player chip in a gallery and tap **All N photos of #10 →**: one page with every photo of her in public galleries, across every game, team and season, newest first, with a link parents can share (`/player/<link>`). Private, unlisted and expired galleries never appear. Settings -> Teams -> **Page** turns a page off or gives it a new link. Details under Automatic player tagging, step 10. |
| Player tagging and filter | A vision model (Ollama on your own network, or a Claude or OpenAI API key) reads jersey numbers and suggests a tag for each of your players; you approve them, or let confident ones through. Parents tap a player chip to see only her photos and save them all to the phone in one go. See *Automatic player tagging* below. |
| Follow a player | A signed-in parent follows a player and gets at most one email a day about new photos of her, in every team and season. |
| Face search (parents) | Off by default. A parent picks their child's face once, in photos already tagged with her, and sees every photo with her face that they can already open. Faces are found and compared on your server (no cloud). Who may use it, children per sign-in, the policy and the rest are set in Settings, Face search. |
| Game details and schedule | Each gallery (or each game of a tournament) can show who the team played, the score and a note; each season can link its schedule. |
| Email parents | Each team season can name a group as its parents' list: they get one email when a game's gallery is up and at most one a day about more photos. Any gallery can also be sent to anyone by email with a note. |
| Page looks | On top of the theme: background colour or picture (with a fade), header and accent colours, fonts, corners, photo spacing and custom CSS. Set for the whole site, per team (all its seasons) and per gallery (a tournament win's celebratory background); each layer wins over the one before it, with a live preview in the editor. `?nostyle` on any address shows the page without them. |
| Layouts | Per gallery: Rows (whole photos in even rows), Squares, Columns (masonry) or Big (one photo per row on a phone). |
| Burst culler | Groups near-identical shots taken a moment apart and keeps the sharpest; the rest are hidden from visitors (files untouched) until you bring them back. Timing, similarity, which shot and how many to keep, and automatic culling after a scan are set in Settings, Bursts. |
| Help on every page | A round **?** in the header (and in the photo viewer) turns on notes, like Unraid's help, under every page, section, setting and button saying what it does, for parents and admins alike. Remembered in the browser. The texts live in `wwwroot/help.js`, which is only downloaded once someone turns help on. |
| Public / private | **Public** (listed on home page), **Unlisted** (anyone with the URL), **Protected** (password and/or share link), **Specific people** (only the invited email addresses, after single sign-on). |
| Slideshow | Full-screen show of a gallery's curated photos (all sections, or one player): cross-fade, slow drift, shuffle, 3-20 s per photo, game card in the corner, keeps the screen awake. Keys: space, arrows, S, F, Esc; swipe on a phone. |
| Parent how-to | **How to** in the footer (`/how-to`): a short guide for parents on picking their player, hearting photos and saving them to the phone. With the **?** help on, the home and gallery pages show the three steps with a link to it. |
| Team slideshow | On the home page, every public game of a team (or one season) as one slideshow, oldest game first. For the team party. |
| Resolutions, no quality loss | Downloads at configured long-edge sizes (`SIZES`) as **lossless PNG, lossless WebP or LZW TIFF**, or the **byte-identical original**. On-screen viewing uses WebP q88. |
| RAW download | RAW files are paired with the processed image by name (per-gallery: same folder, any folder, or `IMG_1234-Edit.png` style prefix), or linked by hand in the admin page. RAW-only frames are hidden by the *Curated only* filter where there are edited photos to show instead; a gallery (or section) with no edited photos yet shows its RAW frames, from the camera's preview inside the RAW. When the edited export turns up, the same photo switches to it and keeps its likes, tags, caption and description. Per-gallery switch `Allow RAW download`. RAW-only files are supported when `exiftool` is present (it is in the Docker image). |
| ZIP | Whole gallery as ZIP (original or chosen size, optional RAW folder), streamed. |
| Watermarks | Configured in Admin -> Settings -> Watermark: none, text or transparent PNG, with position, opacity, size and live preview. Per gallery: on screen and/or on downloads. |
| Expiring links, download limits | Share links with expiry date and max downloads; revocable. A ZIP counts as one download. |
| Guest uploads | Per gallery. Always moderated: nothing shows until you approve it. Stored in `/data`, never in your library. |

### Admin pages

The admin area has a menu on the left and the page in the middle (a scrolling strip across the top on a phone).

- `/admin` **Overview**: the landing page. A banner shows overall health (green, amber or red) above colour-coded checks: photo library readable (red, with what to fix, if the app is not allowed to read it), app data folder writable (red with the exact `chown -R 99:100 /mnt/user/appdata/photogallery` command if not), free disk space for app data and for photos (two separate checks, each naming its folder), thumbnails, gallery folders present, galleries expired or expiring within 7 days, guest uploads and caption suggestions waiting for you, email alert delivery (failed or stuck mail), wrong gallery passwords in the last 24 hours, a port-exposure check (amber if a connection in the last 24 hours came straight from an internet address instead of through your proxy, meaning port 8080 is forwarded from your router), a reverse-proxy check (amber when requests in the last 24 hours carried `X-Forwarded-For` or `CF-Connecting-IP` from an address that is not in `TRUSTED_PROXIES`, so the headers were ignored and every visitor looked like the proxy; it names the address to add), whether `ADMIN_PASSWORD` is set, visitor activity and automatic captions. Green is fine, amber needs a look soon, red needs action, grey is switched off on purpose. The **New versions** check is grey until you switch the notice on; then it turns amber when a newer release exists. Each check links to the page where you fix it, and amber or red checks also link to the matching Troubleshooting section. **Copy diagnostics** (next to Refresh) builds a text block for bug reports: version, environment, settings and recent warnings and errors, with passwords, keys, tokens and email addresses removed (`GET /api/admin/diagnostics`). The admin menu has a **Help** section linking Getting started, Troubleshooting and the issue form. It refreshes every minute (`GET /api/admin/health`). Full statistics are not shown here.
- `/admin/galleries`: create galleries from library folders; list of galleries with cover, status chips and a Settings link.
- **Gallery presets** (Admin -> Settings -> **Gallery presets**): set up one gallery the way you like, then press **Save as preset** at the bottom of its settings (save your changes first; the preset takes the settings as last saved). A preset holds who can open the gallery and its password, invited groups, tags, location, downloads (sizes, formats, ZIP, RAW, curated only), likes, comments, feedback, guest uploads, watermark, the team and its jersey, automatic player checks, parent suggestions and follow a player. The new gallery box on `/admin/galleries` picks a preset and says what it sets; one preset can be the default for new galleries (the setup guide and the API use it too). A new gallery with a team and automatic checks on starts checking its photos for players straight away. Title, dates, cover, links and sections are never part of a preset, and changing a preset does not change galleries already made with it. A team or group deleted since is left out. Presets are kept in the site settings file, so a settings export carries them.
- `/admin/galleries/<id>`: per-gallery settings in collapsible sections (General, Access & sharing, Email parents, Downloads, Watermark & uploads, Favorites, Comments, Players, RAW files, Save as preset) with a single Save button and an unsaved-changes warning. Email parents, Players and a few buttons (Rescan, Share links, Check) act straight away rather than waiting for Save.
- **Capture time** comes from the RAW file when a photo has one (edited exports and RAW-only frames alike, to the hundredth of a second, so bursts keep their order); otherwise from the picture's own metadata, then the file date.
- Per-gallery options include game details (opponent, score, note; per section in a tournament), photo order (capture time / name / date added, reversible), layout (Rows: whole photos in even rows; Squares: three across on a phone; Columns: masonry of whole photos; Big: one photo per row on a phone, two across on a computer), event date and location, auto-expire date, offered download sizes and formats, and the curated-only default.
- `/admin/stats`: visitor statistics (see below).
- `/admin/settings/...`: one page per topic: *Site and appearance* (site name, theme, site look, the order of galleries on the home page and how they are grouped into seasons, export and import of settings), *Library and schedule* (rescan interval, backup schedule), *Teams* (seasons, rosters, jerseys, logo and colors, page look, schedule link, parents' email list, follow a player), *Automatic tagging* (AI providers, scene descriptions, activity), *Face search* (who may use it, parents linked to their child, policy, log), *Gallery presets*, *Bursts* (burst culler: timing, similarity, which shot to keep, automatic culling), *Watermark* (none / text / PNG with live preview), *Caption suggestions*, *Tags*, *Groups*, *Privacy*, *License*, *Visitor tracking*, *Email alerts*, *Sign-in (SSO)*, *Thumbnail cache* and the *Setup guide* (the first-run steps, any time).
- **Messages** and **Comments** have their own entries in the admin menu.

### Photo pages and browser history

Each photo has its own address, `/g/<gallery>/p/<id>`, which can be shared (protected galleries still ask for the password or link first). Opening the viewer adds one history entry; moving between photos or running the slideshow only replaces the address. The mouse Back button, Esc and the Close button return to the grid at the same scroll position, and Forward reopens the photo. A player photo page (`/player/<link>`) links each photo to `/g/<gallery>/p/<id>?player=<tag>`, which opens it in its gallery showing only that player.

### Visitor statistics

`/admin/stats` (and a Statistics button on every gallery's settings page) shows unique IPs, gallery and photo views, downloads by size/format, ZIPs, share-link opens, wrong passwords, guest uploads, top galleries and photos, countries and a recent-activity table with each visitor's full IP address and browser. Bots and crawlers (detected from the user agent) are kept on a separate tab. **By visitor** groups the log by a visitor id cookie (anonymous, per browser, issued only to non-bots; falls back to IP + browser for older records), by IP + browser string, or by IP alone, so people who share an IP address (a household) can be told apart, and the visitor page lists others seen on the same IP. The cookie can be switched off in Site settings. Within the visitor view, click an IP to see that visitor's visits (new visit after 30 minutes idle), galleries, the photos they looked at or downloaded (with thumbnails and sizes), their browsers and a full timeline. Your own admin visits are not recorded. Retention (default 180 days) and a delete-all button are in Site settings.

The visitor IP comes from `CF-Connecting-IP` when Cloudflare proxies the site, otherwise from the address SWAG forwards. Country is only known while Cloudflare proxies the site. IP addresses are personal data: keep only what you need and tell visitors if your local rules require it.

### Page titles

Every page has its own browser tab title: the site name (Admin -> Site settings) on the home page, the gallery name on a gallery (gallery names must be unique), `<photo name> - <gallery name>` on a photo page, `Photos of #10 - <site>` on a player photo page, and descriptive titles for the password, closed, expired-link, not-found and admin pages.

### Choosing photos, favorites and the mobile view

- **Select** on a gallery lets viewers tick photos and download just those as a ZIP (size, format and RAW chosen in a download sheet). The same sheet downloads a single photo, favorites, or the whole gallery.
- **Save to phone**: on a phone (iPhone or Android), the download sheet has a **Save to phone** button that puts the chosen photos (one photo, the ticked ones, favorites, a section or the whole gallery) straight into the phone's photo app through the share sheet ("Save images" / "Save to Photos"), with no ZIP to unpack. Photos come 15 at a time with one tap each, because phones only open the share sheet from a tap. Each photo is the untouched original when it is a JPEG, HEIC or PNG and the gallery offers originals; otherwise it is a high-quality JPEG at the largest offered size up to 4096 px (watermarked when the gallery watermarks downloads). Starting a save counts as one download on a share link, like a ZIP, and more than one photo at a time follows the gallery's ZIP switch. Computers and browsers without file sharing see the usual Download button only.
- **Favorites and likes**: a heart on every photo; the heart is the like, and its count shows beside it (see *Likes* below). Favorites are stored per anonymous browser id; viewers can add their name, and the photographer reviews every list in the gallery settings (Favorites section: per-visitor lists, most favorited photos, copy file names or RAW names for Lightroom, download originals + RAW as a ZIP).
- **Sections**: a gallery that holds several events (the games of a tournament, the days of a trip) can show each subfolder under its own heading. In the gallery settings, **Sections** -> **Find subfolders** lists the folders inside the gallery folder; give each a heading and its own YouTube links, and order them. Visitors get one tab per section, with that section's videos above its photos and a ZIP download for just that section. Photos outside any subfolder show last. No sections means one flat grid, as before. Searching for a section's title finds it as its own result and opens its tab.
- **Messages**: with **Let visitors send me a message** on in a gallery's settings, visitors get a **Message** button and can write to you without an account. Messages are under **Messages** in the admin menu (mark read, delete), with an optional email alert.
- **Subscriber digest**: subscribers get one email a day (or a week) with everything new, or an email for each change if you choose *straight away*, under **Email alerts**.
- **Library and schedule** (site settings): the rescan interval and the backup schedule can be set in the app; a container variable wins and shows as locked.
- **Share button**: every gallery has a **Share** button with the link, a QR code (also as a page to print), a message ready to paste, and, for a gallery with sections, the choice of sharing one section.
- **Cover that is not a photo**: under Cover image choose **Only the cover** (or **Only the cover, shown as a banner at the top**) to keep a logo or title picture out of the photo grid, slideshow, counts, search and ZIPs.
- **Event dates**: an event can have a first and a last day (a weekend, a week). Search and the From / To filter find it on any of its days, and a month search finds an event that runs into that month.
- **Footage links**: each link on a gallery has a category. **Video** links (YouTube) show in the Videos grid above the photos; **External** links show as cards in a Links section below the gallery, with the page's own title and picture when it has them (see *Link previews* below). Tick **Button under title** on any link to also show it as a button beside the title. Links saved before categories existed keep their old look: YouTube links are videos, other links are external with a button. Only http/https links are kept.
- **Mobile**: responsive layout on every page, a bottom-sheet download dialog, and a full-screen viewer with swipe, double-tap and pinch zoom, swipe-down to close and a lighter 1280px image (a sharper one loads when zoomed).

### Likes

The heart on a photo is the like, and the number of people who liked a photo shows beside the heart on the grid and in the viewer (nothing is shown for a photo nobody liked, and there is no dislike, ever). Every heart is also saved to the visitor's own favorites list, as before.

**One like per person.** Signed-in visitors count once per account, whatever network they use. Visitors who are not signed in count once per network address, so clearing cookies or opening a second browser does not add another like (an IPv6 address counts as its /64 network). People who share one address, such as a household, share one anonymous like; signing in gives each person their own. A visitor who signs in after liking as a guest keeps those likes, now counted under their account and not twice. The address a heart was given from is stored with it and never shown on any page.

**Most liked.** Once photos have likes, the gallery toolbar gets a **Most liked** button that puts the most liked photos first (equal counts keep the gallery's own order; press it again to go back). When at least three photos have likes, a **Most liked** strip of the top six sits above the toolbar, each with its count; clicking one opens it in the viewer. Both appear only where the counts are shown, so switching the counts off in the gallery settings hides them too.

**My likes.** Once a visitor has hearted something, a **♥ My likes** link appears in the header. The page (`/likes`) shows their liked photos grouped by gallery, each photo opening in the viewer, and a **Download…** button per gallery that opens the usual download sheet with *My favorites* chosen, so they can take their picks as a ZIP in the size and format they want (RAW files too where the gallery allows them). Every gallery's own download rules still apply: license acceptance, watermarks, share-link limits, sizes and formats. Only galleries the visitor can open right now are listed. A signed-in visitor sees their likes from every browser and device, and taking a heart back removes it everywhere; a guest sees the likes given from this browser only (not those of other people on the same network address). A single ZIP across several galleries is not offered, since each gallery has its own rules.

**Renaming and moving files.** You can rename a photo file, move it to another folder, or even move it to another gallery's folder, and its likes, tags, caption and alt text stay with it. Each photo is recognised by its contents (file size plus a fingerprint of the first and last 64 KB), not by its name or place. On the next scan (automatic, or **Rescan**), a file that disappeared while an identical one appeared is treated as the same photo: it keeps its address, thumbnails, hearts, tags and captions. If the file moved to another gallery, the details move with it, whichever gallery is scanned first. If a file vanishes with nothing to match, its details are held for 90 days and come back if the file reappears. Editing a file in place changes its contents, so it counts as a new photo; save edits under a new name if you want the old details kept. The Overview page shows whether every photo is tracked. Photos from before this feature are fingerprinted at their next scan, so rescan once before you start reorganising folders.

**Per gallery** (gallery settings, *Favorites*): *Let visitors heart photos* (off hides the heart everywhere) and *Show how many people liked each photo* (off hides the counts from visitors; you always see them). Hearts given before likes were counted each count once. The count is shown in the gallery's JSON as `likes` on every photo, and the heart call returns the photo's new count.

### Comments

Comments are off until you switch them on per gallery (gallery settings, **Comments**: *Let signed-in visitors comment on photos*). They need [single sign-on](#single-sign-on) to be set up and on.

- **Who can comment.** Only people signed in through your provider whose email address the provider reports as verified (`email_verified`). Everyone else can read the comments, and is offered **Sign in to comment**. You can always reply, with or without SSO, and your comments are marked **Photographer**.
- **A display name, never the email.** The first time, a person chooses the name shown on their comments (2 to 40 characters; not an email or web address, not "Photographer" or "Admin", and not a name someone else already uses). They can change it later and their earlier comments follow. The email address is kept with the comment for the log and is never sent to a browser.
- **Flat and simple.** Comments appear at once, with no approval step, in time order. **Reply** only adds an "in reply to" line; there are no threads and no reactions other than the heart. Text only, up to 1000 characters and two links.
- **Change your mind for 15 minutes.** The author can edit or delete their own comment for 15 minutes after posting. A deleted comment disappears from the page; its row, and every earlier version of an edited one, stays in the comment log (`CommentEvents` table) with who wrote it, when, and from which address and browser (the address is stored and never shown).
- **Switches.** Per gallery (above) and per photo: while viewing a photo as admin, **Turn comments off for this photo**. Turning comments off hides them without deleting them.
- **Limits.** At most 3 comments a minute and 40 an hour per person, no repeat of the same text within 10 minutes, and a flood guard per network address.
- **They follow the file.** A comment belongs to the photo, so renaming or moving the file keeps it (see *Renaming and moving files*), including a move to another gallery. Deleting a gallery deletes its comments and log.
- **Where to find them.** In the viewer, the **Comments** button opens a panel beside the photo (under it on a phone) with a count on the button.

#### Moderating comments

Open **Comments** in the admin menu. It has three tabs:

- **All comments.** Every comment on the site, newest first, with who wrote it (name and verified email), the gallery and photo, and its status. Search the text, name or email, and filter by gallery or by visible, hidden or deleted.
- **Comment log.** Everything that happened: posted, edited (with the earlier text), deleted, hidden, shown again, blocked and unblocked. Each line has the time, who, the gallery and photo, the text and the browser. The network address of each is stored with it but is never shown on any page or sent to a browser. A deleted comment leaves the page but stays in the log until its gallery is deleted.
- **Blocked people.** Who cannot comment, with an **Unblock** button.

Actions, here and in the viewer's Comments panel (which shows them to you only):

- **Hide** takes a comment off the page for visitors (you still see it, dimmed) and **Show again** brings it back. A hidden comment is not counted and its author can no longer edit it.
- **Delete** removes any comment from the page. It stays in the log.
- **Block this person** stops them posting or editing, matched by their sign-in and by their verified email, so a new account with the same email is stopped too. You can choose to hide all their other comments at the same time. Blocked people can still look at galleries and see "You can no longer comment on this site." You cannot block yourself.


### Email alerts

Site settings has an **Email alerts** panel. Start by choosing your **email provider** (Gmail, Outlook.com or Microsoft 365, Yahoo, a mail relay on your own network, or something else): the server name, port and secure-connection choice are filled in, and the exact steps for that provider are shown, such as creating the app password Gmail requires. Then enter your user name and password if the provider needs them, the address mail is sent from and the address alerts go to, and pick which alerts you want. The password is stored in `settings.json` in the data folder and is never sent back to the browser (the page only says whether one is saved; leave the box empty to keep it, and changing the user name clears it). Secure connections use STARTTLS (port 587); port 465 is not supported. No extra services: messages are saved in an outbox table and a built-in background loop sends them through your SMTP relay, retrying with a growing pause (1 min up to 6 h) if the relay is down. Alerts to you: guest photos waiting for approval, new messages from visitors, a share link nearly (20% left) or fully used up, a gallery expiring within N days, repeated wrong admin passwords, and an optional Monday weekly summary. Each alert goes out once. The same mail server also sends what visitors and parents asked for: subscriber digests, follow-a-player emails, and the parents' "photos are up" emails and invitations (see *Automatic player tagging*, steps 9 and 12). None of those go out until email is set up and the site address is filled in, because every one links back to the site. **Send test email** signs in and sends a real message with the settings as they are on screen, without saving them first, and explains any failure in plain words (server not found, port closed, secure connection needed, wrong password or Gmail app password missing, sender address not allowed, certificate not trusted) instead of showing the raw server reply. The Overview page flags alerts that could not be sent.

### Videos

In a gallery's settings, **Videos and links** takes YouTube links (watch, youtu.be, shorts, live). They show as a **Videos** grid above the photos so all recordings of an event sit in one place. Leave the title empty and the video's own title is used. Preview images are fetched by the server and cached, so visitors do not contact YouTube until they press play. A cached image is checked on YouTube again after 12 hours (the old one stays if YouTube cannot be reached), and **Refresh video thumbnails** under the links list fetches the current ones straight away, for example after you change a video's thumbnail on YouTube. Each saved YouTube link in the settings shows its current thumbnail beside it; playback uses the privacy-enhanced youtube-nocookie player in a pop-up. Other links stay as buttons.

### Link previews

For External links the server looks up the page once and keeps its title and share picture (Open Graph / Twitter tags, or the page title) in `/data/cache/lpreview`. The picture is shrunk to a small WebP and served from the gallery's own address, so visitors never contact the other site until they click. A link whose label is left as its web address takes the page's title. Previews are re-checked after 7 days (a failed lookup is retried after 6 hours), and **Refresh thumbnails and previews** in a gallery's settings fetches them straight away.

The lookup is made safe: the server only connects to public internet addresses, so a link to your router, the Unraid server or any other address on your own network is refused (and so are `localhost` and cloud metadata addresses); only ports 80 and 443, at most three redirects, 8 seconds, 512 KB of page and 3 MB of picture; the picture is re-encoded, so anything that is not really an image is dropped. Turn it off under **Admin -> Settings -> Site and appearance -> Link previews and checks**; then nothing is fetched from those sites, link checks stop, and External links show as plain cards.

### Link order, notes and link checks

In a gallery's settings, the links list has **up and down arrows** to set the order (the Videos grid, the title buttons and the Links section all follow it) and a **Note** for each link, shown with the link (under the video title, on the card, and as the hover text of a title button). Links open in a new tab.

**Check links** asks every saved link whether it still opens, and the server does the same by itself about once a day, one link at a time, a few minutes after start-up. A link shows **Opens** or **Not opening** beside it in the settings, and the Overview page gets a **Links** check (amber when something does not open). A link is only called not opening after two failed checks in a row (the second an hour after the first), or straight away when you press **Check links**, so one bad moment at the other site raises no alarm. Only a "not found" answer or no connection at all counts. Sites that turn robots away (403, 429, errors) are never called broken, a YouTube link is checked through YouTube's own answer for that video, and addresses on your own network are not contacted. Visitors never see any of this. It is switched on and off together with link previews.

### Thumbnails

Grid thumbnails and viewing images are built in the background after every scan (and shortly after start-up), then cached in `/data/cache`. A gallery's settings page has **Generate missing** (builds only what is absent) and **Rebuild all**; Site settings shows the cache size, can **clean up stale files** (deleted or replaced photos, old watermark variants) and **generate missing** / **rebuild all** for every gallery.

### Design notes you should know

- **"Lossless" and resizing:** shrinking an image always discards pixels. The sized exports add *no extra compression loss* on top of the downscale. For zero change, use *Original*.
- **Watermark on downloads blocks originals and RAW** (they would bypass the watermark). Only sized exports are offered.
- **RAW-only files** use the preview JPEG embedded in the RAW for viewing and sized exports. Sized exports are not a RAW develop.
- Your originals are never modified or deleted. "Delete gallery" only removes the gallery record and cached files.
- Download limits and expiry apply to people arriving through a share link. Password users and public galleries are not limited.

## Security model

- Admin: one password (`ADMIN_PASSWORD`, or chosen on first visit and stored as a PBKDF2 hash; the first-visit page works only from your home network or with the setup code from the container log, so a server exposed to the internet cannot be claimed by a stranger), HttpOnly SameSite=Strict cookie, rate-limited login, custom header required on all write calls.
- Viewers: gallery access is an encrypted, expiring cookie (ASP.NET Data Protection, keys persisted in `/data/keys`). Changing a gallery's password or visibility invalidates existing cookies.
- Protected photos are never served without a valid grant (images, downloads and ZIPs all check). Specific-people galleries are checked on every request against the signed-in, verified email address, so removing someone takes effect at once.
- Upload: extension allow-list, size limit, content verified by libvips before acceptance, per-IP rate limit, pending cap.
- Strict CSP, `nosniff`, no framing. Use it on your own network as is (plain `http://server:8080` works, cookies are only marked secure when the request is HTTPS). To reach it from the internet, put it behind an HTTPS reverse proxy (SWAG, Nginx Proxy Manager, Cloudflare Tunnel) and never forward the container port itself; see [Getting started](docs/GETTING-STARTED.md#5-let-people-outside-your-home-reach-it).

## Hardening checklist

Built in: PBKDF2 gallery passwords, constant-time admin check, rate limits (login, unlock, upload), slow-down after wrong admin passwords plus an email alert, per-visitor limit of one ZIP at a time, strict CSP, HSTS over HTTPS, 150 MP image cap, 60 s exiftool limit, and proxy headers (`X-Forwarded-*`, `CF-Connecting-IP`) believed only from `TRUSTED_PROXIES` (default: Docker's 172.16.0.0/12 and loopback).

Do on your side:
1. Once a reverse proxy works, remove the WebUI port mapping from the container (the proxy reaches it by name on a shared custom Docker network such as `proxynet`) so nothing on the LAN can talk to it directly. Skip this step if you use the app only on your LAN.
2. Protect `/admin` and `/api/admin` with Cloudflare Access (free) or a SWAG allow-list.
3. Keep the Cloudflare proxy on (not paused); restrict SWAG to Cloudflare's IP ranges; add a Cloudflare rate-limit rule for `/api/admin/login` and `/api/g/*/unlock`.
4. Use a long random `ADMIN_PASSWORD`.
5. Template extra parameters: `--security-opt no-new-privileges --cap-drop ALL --read-only --tmpfs /tmp`.
6. Rebuild the image regularly (runtime, libvips and exiftool fixes); Dependabot is configured for NuGet and Docker.

## Deploy on Unraid

### From Community Apps

Once the template is listed, search **PhotoGallery** in the Apps tab and click Install. Until then (or to try it first), install it by hand:

1. Copy `templates/photogallery.xml` to `/boot/config/plugins/dockerMan/templates-user/`, then Docker tab -> **Add Container** -> select **photogallery**.
2. Set **Photo library** (read-only) to the folder that holds your photo folders and choose the admin password: either set `ADMIN_PASSWORD`, or leave it empty and open `/admin` to be asked for one on first visit.
3. Apply. The image is pulled from Docker Hub, `darrollwalsh/photogallery:latest`, which moves only when a release is published (see *Releasing*). The same images are on `ghcr.io/darroll/photogallery`. Updates arrive through Unraid's normal **Check for Updates** on the Docker tab. To also get test builds as updates, set **Repository** to `darrollwalsh/photogallery:test`. Unraid can't check a private registry of your own (such as `192.168.x.x:5000/...`) and shows the update status as unknown there. To pull an image again on demand, switch the Docker tab to **Advanced View** (top right), click the container's icon and choose **Force Update**; or choose **Edit** and press **Apply** without changing anything. The version in the page footer tells you which build is running.
4. Open `http://SERVER-IP:8080/admin`, create galleries from folders. [Getting started](docs/GETTING-STARTED.md) walks through this, including permissions and folder layout.
5. To expose it to the internet put it behind a reverse proxy (SWAG, Nginx Proxy Manager, Cloudflare Tunnel); never forward the port directly. `unraid/gallery.subdomain.conf` is a ready SWAG config; put the container on SWAG's custom network and keep `TRUST_PROXY=true`.

### Publishing the template to Community Apps (maintainer notes)

Files used: `templates/photogallery.xml` (template), `unraid/icon.png`, `ca_profile.xml` (repository root). Checklist:

1. Push to `main`; the **Publish image** workflow tests and builds `:edge`. Public users get `:latest` only from a release tag (see Releasing). In GitHub -> Packages -> photogallery -> Package settings, set visibility to **Public** (first time only).
2. Open a support thread on the Unraid forum (Docker Containers) and put its URL in `<Support>` of the template.
3. The repository is MIT-licensed (`LICENSE`).
4. Submit the template repository on the Unraid forum's Community Applications thread (or via the "Add an app" form), pointing at `https://github.com/Darroll/PhotoGallery`. Moderators review it before it appears.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `ADMIN_USERNAME` | empty (password only) | Admin user name; when set, the sign-in form asks for it. Only settable here, not in the app |
| `ADMIN_PASSWORD` | empty (choose in the app) | Admin login. Leave it empty and the first visit to `/admin` asks you to choose a password (stored scrambled in `/data/admin-password`; change it under Settings -> Site and appearance). When set, the container value always wins |
| `ADMIN_PASSWORD_LOGIN` | `true` without SSO, `false` once SSO is configured | Set `true` to keep the password form alongside SSO, or `false` to turn it off |
| `OIDC_AUTHORITY` | empty (sign-in off) | Issuer URL of the OpenID Connect provider, e.g. `https://auth.example.com/realms/gallery` |
| `OIDC_CLIENT_ID` / `OIDC_CLIENT_SECRET` | empty | Client of the gallery in the provider |
| `OIDC_ADMIN_ROLE` | `gallery-admin` | Provider role or group that makes a user an admin (email must be verified) |
| `OIDC_ALLOW_HTTP` | `false` | `true` allows an `http://` provider, for local tests only |
| `PHOTO_LIBRARY` | `/photos` | Library root |
| `DATA_DIR` | `/data` | DB, cache, keys, guest uploads |
| `SIZES` | `1080,1920,2560,4096` | Offered long-edge sizes |
| `RESCAN_MINUTES` | `15` | Auto-rescan interval (0 = off) |
| `BACKUP_HOURS` | `24` | Hours between automatic database backups (0 = off) |
| `BACKUP_DAILY` | `7` | Days of backups kept (the newest snapshot of each day) |
| `BACKUP_WEEKLY` | `4` | Older weeks kept after that (the newest snapshot of each week) |
| `BACKUP_COPY_DIR` | _(off)_ | A second folder (another disk, a share, a USB drive) that every snapshot is also copied to, and kept the same way |
| `SITE_TITLE` | `Photos` | Initial site name; afterwards edit it in Admin -> Site settings |
| `MAX_UPLOAD_MB` | `100` | Per-file guest upload limit |
| `MAX_PENDING_PER_GALLERY` | `200` | Pending upload cap |
| `TRUST_PROXY` | `true` | Honour `X-Forwarded-*` |
| `TRUSTED_PROXIES` | `172.16.0.0/12,127.0.0.0/8,::1/128` | Networks whose `X-Forwarded-For` / `CF-Connecting-IP` headers are believed |
| `CAPTION_URL` | empty (off) | Ollama server for automatic captions, such as `http://192.168.1.20:11434` |
| `CAPTION_MODEL` | `llava` | Model used for automatic captions |
| `FACE_MODELS_DIR` | `/app/face-models` | Folder with the face search models (both ship in the image; only needed outside the container) |

## Sharing, search and details

**Link previews.** A shared gallery link shows its name and cover in chat apps and social feeds. Public and unlisted galleries reveal their name and a picture; a protected gallery shows only the site name, so its title and photos stay private. Expired galleries show only the site name.

**Subscriptions.** Visitors can subscribe from the footer (left side, on every page) to emails about new public galleries and new photos. Each subscriber confirms by a link first (double opt-in), and every email has an unsubscribe link. Unlisted, protected and specific-people galleries are never announced. Subscriptions need the site address (Admin -> Settings -> Email alerts) and can be turned off there, where you also see how many people are confirmed.

**Details.** The ⓘ Details button in the viewer opens a panel beside the photo (under it on a phone) that follows you from photo to photo until you click Details again or Close. It lists the metadata of every file behind a photo: the processed image and its RAW, if it has one. With exiftool installed on the server you get the full set (camera, lens, settings, dates); without it, the image library's own fields are shown. Where a photo was taken (GPS) is shown only to the admin.

**Captions and alt text.** Each photo can have a short caption and an alt text (a description for screen readers, which is also used as the image's alt attribute). Visitors who sign in can suggest changes from Details. Suggestions are reviewed in Admin -> Settings -> Caption suggestions, like a merge request: approving applies the text, rejecting drops it, and if the text has changed since the suggestion was made it is marked as a conflict and needs an explicit "Apply anyway". The admin's own edits apply straight away.

*Automatic captions* need a vision model you run yourself. Set `CAPTION_URL` to an Ollama server (for example `http://your-server:11434`) and optionally `CAPTION_MODEL` (default `llava`). The server writes captions for photos that have none, a few at a time in the background, and gives up on a photo after three tries. Photos are sent only to that address. Leave `CAPTION_URL` empty and nothing leaves the server. Run the model on a machine with enough memory: a vision model on the Unraid server itself can exhaust its RAM.

**Automatic player tagging.** A vision model can read the jersey numbers in a gallery and suggest a tag for each of your players it finds, so parents can search for "Hurricanes 10" without you tagging hundreds of photos by hand. Checks run when you press a button, or automatically for new photos if you switch that on, and suggestions wait for you to approve them.

1. *Pick the AI.* Admin -> Settings -> **Automatic tagging** lists three providers: **Ollama** (a model you run yourself, so photos stay on your network), **Claude** (Anthropic API key) and **OpenAI** (API key). Switch on the ones you want and order them with the arrows. Each photo goes to the first one that is set up; the next one is tried only if that one fails, and with only one set up there is no fallback. **Test** sends one photo with the settings as typed, without saving. Each provider has a **Timeout per photo** (300 seconds unless you change it); when it runs out the photo counts as a failed try and the next provider, if any, is asked. 0 means no limit, so a stalled server waits until you press Stop. Cloud providers need the box ticked that photos may be sent to that company, because these are often photos of children. Consumer subscriptions such as Claude Pro or Max or ChatGPT Plus cannot be used: the providers' terms only allow API keys in other apps. API keys are kept in `settings.json`, never shown in the browser and left out of settings exports.
2. *Pull a model for Ollama.* `ollama pull qwen3-vl:8b-instruct` (about 8 GB of GPU memory), or `qwen3-vl:4b-instruct` for smaller cards. Use an *instruct* model: the plain `qwen3-vl:8b` tag is a thinking model, which reasons at length before answering, ignores the request not to, and runs out of room before it writes the numbers. Enter the server address, such as `http://192.168.1.20:11434`.
3. *Add the team.* Admin -> Settings -> **Teams**: a name, each jersey the team wears as a row of name (Home, Away), shirt colour and number colour (**+ Add jersey** for more; common colours are suggested and any can be typed), and the roster, one player per line (`10 Emma`, `#10`, or just `10`). The model is told to read numbers only on players in those colours, because the other team can wear the same numbers, and numbers not on the roster are ignored. Numbers are kept exactly as typed, so 0 and 00 (or 7 and 07) are different players. When the model says a number may be partly hidden, its suggestion is marked "maybe" and is never approved automatically. Tags are "Team 10" by default; tick **Names in tags** to use "Emma 10" instead, which puts the children's names on the site.
4. *Check a gallery.* When you create a gallery, the **New gallery** form lets you pick the team and the jersey it wore, so the first check already reads the right colours. Later, in a gallery's settings, under **Players**, choose the team and, under **Jerseys**, the jersey worn in that gallery by name, or **Other colours…** to enter its colours there ("Any of the team's jerseys" describes them all to the model). Other teams may use the same colours. In a tournament gallery with a folder per game, **Jersey per folder** picks the jersey for each game; a folder left on **Same as the gallery** uses the gallery's jersey. Press **Try on 10 photos** to see how well it reads, then **Check N photos** for the rest. Photos are checked one at a time in the background, and the check stops if every provider fails three photos in a row. A photo that failed stays unchecked, so the next check tries it again. **Check all again** re-reads photos already checked; rejected suggestions do not come back. **Start over…** (for a gallery tagged with the wrong jersey) asks first, then removes every player tag and suggestion on the gallery's photos, approved, hand-made and rejected ones included, and checks every photo again with the jersey set now; other tags stay. While it runs, the section shows the photo being read right now (with its thumbnail and which AI is reading it), the progress, and the latest photos with what was read or why one failed. **Stop** ends the check; photos not reached stay unchecked for next time. Admin -> Settings -> **Automatic tagging** has an **Activity** list of every gallery's check, running, waiting or finished in the last day, with links to each gallery's review list. Each photo is also written to the container log. To have new photos checked without pressing anything, tick **Check new photos automatically** in Settings -> **Automatic tagging**; after each scan or approved guest upload, galleries with a team then check their new photos in the background. Each gallery's Players section has **New photos**: follow the main setting (the default for every gallery), always check automatically, or wait for you. Photos that failed three times are left for you to retry by hand.
5. *New players.* A number read on a player in your colours that is not on the roster is listed under **Numbers not on the roster**, with how many photos it was read on and a few of them. **Add to the team** (with an optional name) puts the player on the roster and turns those photos into suggestions straight away, without checking them again; **Not ours** stops offering that number for the team (the other team, or a misreading). Numbers added to the roster on the Teams page are picked up the same way. Untick a photo before **Add to the team** to leave it out, or tap it to tag it as the right player (tap a roster number, or type one) or mark it **Not a player**. In the review list, the pencil on a suggestion does the same for a wrong number, and tapping a photo adds a player the model missed. A photo fixed by hand keeps the fix when it is checked again. Hover over any photo in these lists (or press and hold on a phone) to see it large, so you can tell who it is.
6. *Review.* The suggestions appear as a grid of large photos, each showing the tags it already has and what is waiting, with the model's confidence: ✓ approves (adds the tag), × rejects, or use Approve all and Reject all. Click photos to select them (Shift-click selects a run, **Select all** takes every one), then **Approve selected**, **Reject selected**, type a number and **Add to selected** to tag that player on all of them too, or **Change to** when the model misread the same number on several. Right-click a photo for the fix menu. You can also tag players while looking at a photo: under each photo in the viewer, a **Players** row shows everyone tagged in it, with suggestions still waiting shown dashed with ✓ and ×; **+ Tag players** opens the roster, where you tap every player in the photo (or tap a lit one to untag it) and **Save**. A number not on the roster yet waits under *Numbers not on the roster* until you add the player. Under Automatic tagging you can set a confidence at which suggestions are tagged straight away (0, the default, means everything waits for you).
7. *Parents help tag.* Tick **Parents: Signed-in visitors can suggest player tags** in a gallery's Players section (off by default; needs sign-in set up). Signed-in visitors then get **Tag a player** under each photo, tap the players they see and **Send**. Nothing is tagged until you approve it: their suggestions wait in the review grid marked *from* their name. They see jersey numbers only, or names if the team uses names in tags.
8. *Parents find their player.* Once photos carry player tags, the gallery shows a **Players** row of chips above the photos, one per tagged player (`#10`, or `Emma 10` with names in tags), in jersey order. Tapping a chip shows only that player's photos (in a gallery with sections, only the games that player is in); **Everyone** or tapping the chip again shows all. The choice is remembered in that browser, so a parent coming back sees their child's photos straight away. **Download all N photos of #10** downloads them as one ZIP, or on a phone saves them to the photo app. It works the same in public, unlisted and password-protected galleries, follows the gallery's download and ZIP switches, and counts as one download on a share link. Only approved photos and approved tags count.
9. *Parents follow their player.* Turn on **Follow a player: Parents can follow a player in every team gallery** at the top of Admin -> Settings -> **Teams** (off by default; needs sign-in and email alerts with the site address set up). A gallery can differ in its Players section: *Same as the site setting*, *On in this gallery* or *Off in this gallery*. A signed-in visitor follows a player (team and number) once: from the gallery's player chips (**Follow #10**), from the ☆ next to a player under a photo in the viewer, or on their **★ My players** page, which lists the teams they can follow (teams with a public gallery or one they are invited to). Once a day at most, they get one email listing the new photos of each player they follow across all of that team's galleries where following is on, with a link that opens the gallery on that player. Only photos you have approved count, only after the tag has stood for 30 minutes (so a review session finishes first), and only in galleries the visitor can open (a *Specific people* gallery only if they are invited). Photos tagged before they followed are not news. Players are named by number ("#10 (Hurricanes)"), or by name if the team uses names in tags. Every email has a link to stop and a link to My players. The gallery's Players section shows how many people follow players on the team; following is included in the privacy export and delete.
10. *A photo page for each player.* When a parent picks a player chip in a gallery, **All N photos of #10 →** opens her page: every approved photo of her in public, unexpired galleries, across every team and season she is on (same-named roster players are one girl), newest season first. Parents share it with **Share this page** or **Copy link**; a photo opens in its gallery filtered to her, where Save and Download work as usual. Password, *Specific people*, unlisted and expired galleries never appear on it, and she is named by number unless her team uses names in tags. On the Teams page, **Page** next to a saved player shows her link and photo count, and can turn the page off or give it a new link (the old one stops working).
11. *Game details.* In a gallery's General settings, **Game** holds who the team played, the score (our goals first) and a note such as League. Parents see "vs Lakeside United", a **Won 3–1** badge and the note under the title, on the gallery's card, in search and on player pages. In a tournament each section has its own game. On the Teams page, **Schedule link** gives every gallery of that season a **📅 Season schedule** button.
12. *Email parents when photos are up.* Make a group of the team's parents (Admin -> Settings -> **Groups**), then on the **Teams** page pick it as the season's **Parents' emails**. When a gallery of that season is up (it has photos and none have arrived for 30 minutes), everyone in the group gets one email with its link; photos added later bring at most one "N more photos" email a day. A gallery's **Email parents** section (in its settings) shows who will get it and when it was last sent, can turn it off for that gallery, has **Email parents now**, and has **Invite by email**: type addresses or tick groups, add a note, and send the link to anyone. The link opens the gallery with no account: a password gallery gets one share link named "Emailed to parents" (revoke it under Share links), and a *Specific people* gallery is only emailed to people invited to it, who sign in. Every email has a link to stop them for good; the gallery's settings list who stopped. Needs email alerts with the site address set up. Galleries made before 2.16.0 count as already announced.
13. *Parents find their child by face.* Admin -> Settings -> **Face search** (off by default). Turn it on, read and adjust the **Policy** parents must agree to, and under **Parents** link each parent's sign-in email to their child (a roster player). The parent then sees **☺ Find my child** in the header: they agree to the policy, tap her face in a few photos already tagged with her, and get every photo with her face in galleries they can open (never unlisted, uninvited or expired ones). The defaults are the strictest: only linked parents, signed in, one child each, her face only from her tagged photos, no changing it without you (**Reset** under *Children being searched for*). Every rule can be changed: who can use it (linked parents, anyone on a team's parents' email list, or any visitor), sign-in (only for "any visitor"), children per sign-in, the tagged-photo rule, changes by parents, agreeing first, how alike faces must be, which galleries are looked at, the smallest face, and a log. Faces are found by YuNet and compared by SFace (both small open models, MIT and Apache 2.0) running in the container with ONNX Runtime: no photo or face print leaves the server. Turning face search off deletes every face print and every picked face at once; Privacy's find and delete covers face search too. The models are in the image (`/app/face-models`, or `FACE_MODELS_DIR`); see `src/face-models/README.md`.

**Home page for the admin.** Visitors see only public galleries that have not expired. Signed in as admin, the home page lists every gallery whatever its visibility (unlisted, protected, specific people) or expiry, and every gallery card, the top of every gallery page and the admin row in the photo viewer show its visibility level (Public, Unlisted, Protected or Specific people, plus Expired when it is) with a **Settings** link straight to that gallery's settings. Visitors see none of this. Search still shows only what visitors can find.

**Search and tags.** The search is one compact row: a box, **Search** and a **Filters** button. Filters (galleries or photos, place or month, tag, from and to dates) fold away until opened, and open by themselves, with a count on the button, when a search already uses one. The search box on the home page (and `/search`) finds public photos by file name, caption, alt text, tags, scene description, gallery title, section title, the other team's name, place, and date taken. A gallery has its own **Search this gallery** box too. Protected, specific-people, unlisted and expired galleries are never searched. The search box has a "Search in" choice: galleries and photos (the default), galleries only, or photos only.
Tags are labels you choose, about anything (Admin -> Settings -> Tags). Add them to a photo from its Edit sheet in the viewer, or to a whole gallery from its Tags field in gallery settings. In either place, click **+** and type: the box suggests tags already in use (most used first), Enter or a comma adds the tag, and the **×** on a chip removes it. As admin you also get a **+** (or **+ Tag**) next to the tags wherever they show: on gallery cards on the home page and in search, under a gallery's title, on photo cards in search, under the photo in the viewer, and in Details. It opens a small editor for that gallery or photo and saves straight away, without leaving the page. Visitors never see it. To tag many photos at once, open a gallery as admin, click **Select**, tick the photos (or **Select all**) and click **Tag...**: add some tags and/or remove some from every selected photo, leaving their other tags alone (`POST /api/admin/photos/tags`). The **Tags** page also lets you create a tag without using it yet, rename it everywhere, merge it into another tag (photos and galleries move across without duplicates), delete it, filter and sort the list (A to Z, most used, unused first), and switch to a **Cloud** view where size shows how much each tag is used. Tags are coloured everywhere they show (home page cards, gallery header, search, the viewer and its Details, and the editors). A tag you have not coloured gets a colour from a fixed palette based on its name, so it looks the same on every page; on the **Tags** page, **Color** lets you pick one of the palette colours, a custom colour, or **Auto** to go back to the automatic one. Colours tint the chip's background and border while the text keeps the theme's own colour, so they stay readable in every theme. The public colour list (`GET /api/tag-colors`) only includes tags that are on public, listed galleries, so tag names from private galleries are not revealed. Visitors see tags under photos and galleries (and on the home page), and can search by them. A gallery tag counts for every photo in that gallery, and the search page has a tag filter.

**Specific people and groups.** Set a gallery's visibility to *Specific people* (Access & sharing) to open it only for invited email addresses. Type addresses into *Invited emails* (people who have not signed in yet are fine), and/or tick *Invited groups*. A visitor gets in when they sign in through single sign-on with a listed address that the provider has verified; anonymous visitors are asked to sign in, and the admin always gets in. Groups are kept in the app, not in your identity provider: under Admin -> Settings -> Groups, create a group (for example Family), add its members' email addresses, and use the People section to put one person in as many groups as you like. Changes to a group or a person's groups apply to access at once. Deleting a group removes it from every gallery it was invited to. Specific-people galleries are never listed on the home page, searched, announced to subscribers, or shown in link previews.

## Help notes

The round **?** in the header turns help on and off, like the help button in Unraid. With help on, every page gets a short intro under its heading, and each section, setting, button and menu gets a note under it (or one note under a row of buttons) saying what it does. It works the same on the gallery, the photo viewer, the download and share sheets, the home and search pages, and every admin page. The choice is remembered in the browser; there is a second **?** in the photo viewer, where the header is covered.

The texts and the code that places them are in `src/wwwroot/help.js`. It reads what is on the screen (button and link text, setting labels, section titles, headings) and looks each up in its tables, so new buttons need no change in `app.js` or `admin.js`: add the button's text to `ITEMS` in `help.js` (with a page prefix such as `admin-gallery:` when the same word means something else elsewhere). With help on, `pgHelp.missing()` in the browser console lists what is on screen with no help text yet. The file is fetched only when someone turns help on, so phones that never use it never download it.

## Themes

Visitors can pick a theme from the **Theme** menu in the header. The choice is remembered in their own browser (no account needed) and applies to every page. Visitors who sign in with single sign-on also have it saved to their account, so it follows them to every device and browser: the account's theme wins over the browser's, and the first time someone signs in, the theme already chosen in that browser is saved to the account. (The password-only admin has no account, so the admin's choice stays in the browser.) Preferences are stored as JSON in the `Users` table (`UserPreferences`), so more can be added later. Themes change colors, fonts, corner rounding, shadows and photo-grid spacing, but never the layout. Photos in the full-screen viewer always sit on black.

| Theme | Look |
|---|---|
| Auto (device) | Light or dark, following the visitor's device setting |
| Light / Dark | The standard light and dark palettes |
| Midnight | Near-black, cool blue accent, rounded corners, soft shadows |
| Gallery White | Pure white, square corners, tight grid, black accent |
| Warm | Paper tones with a serif typeface |
| High contrast | Black and white with a yellow accent and strong borders |

In **Admin -> Settings -> Site and appearance** you set the default theme for new visitors, and can switch the menu off so everyone gets the default. To add a theme, add its `{ id, label }` to `ThemeSettings.All` and a matching `html[data-theme="id"]` block (all tokens) in `style.css`; a test fails if a theme is missing from the stylesheet or incomplete. Only system fonts are used, because the site's content security policy blocks remote fonts.

## Privacy and data requests

The app holds personal data once people sign in: email addresses and display names, likes, comments with the address and browser they came from (a private log), subscriptions, players followed, group memberships and the parents' email list (including who asked to stop those emails), and, if visitor statistics are on, network addresses. Two tools help you handle that responsibly.

**Privacy notice.** Admin -> Settings -> **Privacy** has a short notice in plain words, shown at `/privacy` and linked from the footer next to the license. The default text describes what this app really keeps (likes, comments, sign-in, statistics, email alerts, cookies); read it and change anything that is not true for your site. Set a contact address so people know whom to write to. `{site}`, `{contact}` and `{year}` are filled in when it is shown. You can hide it or restore the default text.

**Data about one person.** The same page has a lookup by email address (the box suggests addresses the app knows). It lists how much is held: sign-in record, comments and their log entries, likes, caption suggestions, license acceptances, subscription, players followed, parents' emails (and whether they stopped them), group memberships, gallery invitations, queued emails, and visits tied to the person's browser. Then you can:

- **Download everything (JSON)** to answer "what do you hold about me" (`GET /api/admin/privacy/person?email=...`).
- **Delete everything about this person** for a "forget me" request (`POST /api/admin/privacy/delete`). It removes all of the above in one step (a "stop these emails" record stays, so the address is never emailed again), takes the address off every gallery invitation and group, and scrubs the person's likes from the details held for removed photos. The photographer's own replies stay, but no longer point at a deleted comment. A **comment block** is kept by default so a blocked person stays blocked; tick the box to remove it too.

Limits: a like given while not signed in is tied only to a network address, so it cannot be matched to a person by email. It is found only if that browser was also used to sign in. Deleting a gallery already deletes its likes, comments and comment log, and the confirmation says so.

## License agreement

The gallery ships with a general-purpose photo license (personal, non-commercial use only; no resale, no advertising or stock use, no AI training, watermarks and credits must stay). It is an example, not legal advice, so have it reviewed for your country.

- Visitors see it at `/license` and through a footer link.
- By default they must tick an agree box in the download dialog before any download. Acceptance is recorded on the server (see below), and downloads are refused until the visitor has accepted the current wording, so the tick box cannot be skipped by calling the download links directly. Admins are not asked. Changing the wording asks everyone to accept again. Saving a copy of what is shown on screen is still possible, so watermarks (Admin -> Settings) remain the deterrent for reuse.
- Edit it in **Admin -> Settings -> License agreement**: turn it off, turn the required tick-box off, set the title, copyright holder, contact address and the full text. `{holder}`, `{site}`, `{year}` and `{contact}` are filled in automatically. **Reset text to default** restores the built-in wording.
- It is stored in `settings.json` in `DATA_DIR`, so it survives updates.
- **Records:** each accept is saved in the `LicenseAcceptances` table with the wording version and time. Signed-in people are recorded against their account; everyone is also tied to their browser's visitor cookie. IP addresses are not stored with acceptances. Admin -> Settings -> License agreement shows the log (who, when, and whether they accepted the current wording).
- **Enforcement:** single-photo downloads, RAW downloads and ZIPs return 403 with `licenseRequired` until the visitor has accepted the current wording. Admins are exempt.

## Versioning

The version shown at the bottom right of every page is `<Version>` in `src/PhotoGallery.csproj` plus the git commit it was built from (hover for the build time). Bump `<Version>` for a release; the image build passes the commit and build time in.

**Public releases.** Images go to Docker Hub (`darrollwalsh/photogallery`, which the template installs) and to `ghcr.io/darroll/photogallery`, with the same tags. Pushing to `main` publishes only `:edge` (and `:sha-<commit>`), after the tests pass. Running **Publish image** by hand on a branch makes a test build: `:sha-<commit>` and `:test`. The `:latest` tag, which the Community Apps template installs and Unraid's "check for updates" follows, moves only when you publish a release (see **Releasing** below). A release publishes `:X.Y.Z`, `:X.Y`, `:latest` and `:test`. Users can pin `:1.1` in the container to stay on one minor version.

**Docker Hub setup (once).** On hub.docker.com: create the public repository `photogallery`, then Account settings -> Personal access tokens -> Generate, with *Read & Write* access. In GitHub -> Settings -> Secrets and variables -> Actions: add the secrets `DOCKERHUB_USERNAME` (your Docker Hub user name) and `DOCKERHUB_TOKEN` (the token), and on the Variables tab the variable `DOCKERHUB_IMAGE` (`<user>/photogallery`). Without them the workflows publish to ghcr only and say so in a warning.

## Development

```bash
cd src
PHOTO_LIBRARY=/path/to/photos DATA_DIR=./data ADMIN_PASSWORD=dev dotnet run
```

## Tests

```bash
dotnet test tests/PhotoGallery.Tests
```

The suite (about 500 tests) covers password hashing, configuration rules (including the SSO / admin password behaviour), the license settings and their placeholders, settings persistence, gallery rules, and the running app end to end: admin sign-in and sign-out, SSO mode, the license API, creating and scanning galleries, protected galleries and unlock, share links and download limits, per-gallery download switches, guest-upload moderation and the security headers. The integration tests start the real app against a throw-away library and data folder, so nothing on your machine is touched. GitHub Actions runs them (plus a syntax check of `app.js` and `admin.js`) on every push and pull request.

**Browser tests** (`tests/PhotoGallery.BrowserTests`) open the real pages in a headless Chromium, for what the API tests can't see: a parent on a phone picking a player and saving her photos, the photo viewer, the admin signing in and saving a gallery, and pages loading without script errors. Install the browser once, then run them:

```bash
dotnet build tests/PhotoGallery.BrowserTests
pwsh tests/PhotoGallery.BrowserTests/bin/Debug/net11.0/playwright.ps1 install chromium
dotnet test tests/PhotoGallery.BrowserTests
```

Set `PG_CHROMIUM` to a Chrome or Chromium binary to use that instead. GitHub Actions runs them on every push and pull request too.

Add a test whenever you add or fix a feature. `AppFactory` in `tests/PhotoGallery.Tests` boots the app; pass extra environment-style settings to a subclass to test other configurations (see `SsoFactory`).

## Releasing

No command line needed:

1. Bump `<Version>` in `src/PhotoGallery.csproj` and add a `CHANGELOG.md` entry, in the pull request that makes the change. Merge it to `main`.
2. On GitHub, open **Actions -> Release -> Run workflow** on `main`.

The workflow reads `<Version>`, stops if that version was already released, runs the tests, tags the commit `vX.Y.Z` and publishes the image. Then use "check for updates" / "apply update" on the container in Unraid.

To try a branch before it is merged, run **Actions -> Publish image -> Run workflow** on that branch. It publishes only `:sha-<commit>`, never `:latest`. Pushing a `vX.Y.Z` tag by hand still works too: the **Publish image** workflow refuses a tag that does not match `<Version>`.

### Database backups

The app snapshots its own database into `/data/backup` (`photogallery-<UTC date>-<time>.db`). The first snapshot is made a couple of minutes after start, then whenever the newest is older than `BACKUP_HOURS`. A snapshot is a consistent copy taken while the app runs and is integrity-checked before it is kept; the last `BACKUP_DAILY` days and `BACKUP_WEEKLY` older weeks are retained.

The admin overview has a "Database backup" check (amber when overdue, red when attempts fail), and **Statistics** lists the snapshots with a "Back up now" button.

The folder must be writable by the container user (`nobody`, uid 99 on Unraid). If you created it by hand as root, run `chown 99:users /mnt/user/appdata/photogallery/backup`; otherwise the overview shows the backup check in red with the error.

Only the database is covered: galleries, tags, groups, statistics and settings in the database. Photos are never touched, and thumbnails are rebuilt on demand. The snapshots live on the same disk as the database, so keep a copy somewhere else too (below).

**A copy off the server.** Two easy ways, both in **Statistics -> Database backups**:

- **Download** any snapshot to your own computer (it is an ordinary SQLite file, a few MB).
- Set `BACKUP_COPY_DIR` on the container to another disk, a network share or a USB drive (mount it into the container and give the mounted path). Each new snapshot is copied there right after it is made, and old ones are removed the same way as in `/data/backup`. If the copy fails (drive missing, folder not writable) the backup itself still succeeds and the panel shows the error in red.

**Restoring.** In **Statistics -> Database backups** press **Restore** beside a snapshot, or **Restore from a file...** to pick one you downloaded earlier. You are asked to confirm; then the app

1. checks the file (integrity, that it is a gallery database, and that it was not made by a newer version of the app, which is refused),
2. saves the current state as a `before-restore-...` copy in `/data/backup` (listed under *Saved before a restore*, kept for the last five restores, and itself restorable, so a restore can always be undone),
3. replaces the database, brings an older one up to date with the migrations, and reloads the page.

It works while the app runs; nobody has to stop the container. Only the database is restored (galleries, links, likes, tags, groups, statistics, sign-in records). Photos and the `settings.json` file are not touched. If the app will not start at all, the manual way still works: stop the container, then

```bash
cd /mnt/user/appdata/photogallery
cp backup/photogallery-<stamp>.db photogallery.db
rm -f photogallery.db-wal photogallery.db-shm
```

and start it again.

### Database schema and migrations

The SQLite schema is managed with EF Core migrations (`src/Migrations`), applied automatically at startup (`Schema.Migrate`):

- A new database is built by the migrations.
- A database from before migrations existed is caught up once, then adopted into the migration history at the `InitialCreate` baseline. No data is touched.
- Before an existing database is changed (the adoption, or any later pending migration), `photogallery.db` is copied to `photogallery.db.bak-<UTC timestamp>` beside it. The three most recent copies are kept.

To change the schema, edit the model in `src/Models.cs`, then from `src/`:

```bash
dotnet ef migrations add <Name>
```

Commit the generated files with the change. A test fails if the model and the migrations disagree. Do not add to `Schema.Upgrade`: it is frozen and exists only to bring pre-migration databases up to the baseline. Install the tool once with `dotnet tool install -g dotnet-ef`.


## Single sign-on

The gallery can sign visitors and the admin in through any OpenID Connect provider; Keycloak is the one this is written and tested for. Signed-in visitors can suggest caption changes and, later, comment; the admin can sign in without the shared password.

### Set up from the admin page

**Admin -> Settings -> Sign-in (SSO)** walks you through it, with no files to edit and no restart:

1. The page shows what to create in Keycloak, with the exact addresses for *this* site to copy: a client named `photogallery` with client authentication on, the valid redirect URI `https://<your site>/signin-oidc`, the post-logout redirect URI `https://<your site>/signout-callback-oidc`, and a realm role (`gallery-admin` by default) given to your own user. Make sure your user has an email address with **Email verified** switched on.
2. Enter the provider address (your Keycloak address plus `/realms/<realm>`), the client ID and the client secret (from the client's Credentials tab), and the admin role name. The secret is stored in `settings.json` in the data folder and is never sent back to the browser (leave the box empty to keep it; changing the provider or client ID clears it). An `http://` address is refused unless you tick the box for a provider on your home network.
3. **Check the connection** looks at the provider without signing anyone in and says in plain words what is wrong: the address does not answer, there is no realm there, the provider calls itself something else, or the client ID or secret is not accepted.
4. **Test sign-in** saves, sends you to your provider and back, and shows who signed in, whether the email counts as verified, which roles came with it, and whether you would be an admin, with the fix for each problem. A test does not change your current session or create an account.
5. Tick **Offer sign-in to visitors** and Save. Sign-in is available at once.

The admin password form stays available, so you cannot lock yourself out. **Hide the admin password form** unlocks only after a test sign-in has worked as an admin with a verified email, and changing the provider, client or admin role locks it again. If you do hide it and later need it back, set `ADMIN_PASSWORD_LOGIN=true` in the container. The Overview page shows whether sign-in is off, on, or on but never tested.

If `OIDC_AUTHORITY` and `OIDC_CLIENT_ID` are set in the container (below), they win: the page shows them read-only, and you can still check and test.

## Single sign-on (container setup)

The same settings can be given as environment variables instead. SSO from the container is on when `OIDC_AUTHORITY` and `OIDC_CLIENT_ID` are both set; they then override the admin page. Setting up the provider itself (realm, users, client) is covered above.

You need these from your provider:

| What | Value |
|---|---|
| Issuer URL | e.g. `https://auth.example.com/realms/gallery` (must be reachable from the container) |
| Client ID and secret | A confidential client using the authorization code flow with PKCE (`S256`) |
| Redirect URI registered at the provider | `https://<gallery host>/signin-oidc` |
| Admin role or group | Name of the role or group whose members should be gallery admins (default `gallery-admin`) |

### Unraid

1. Open the **photogallery** container, Edit, and click **Show more settings** so the advanced variables appear.
2. Fill in:
   - `OIDC_AUTHORITY`: the issuer URL, with no trailing slash
   - `OIDC_CLIENT_ID`: the client id
   - `OIDC_CLIENT_SECRET`: the client secret
   - `OIDC_ADMIN_ROLE`: only if your admin role is not named `gallery-admin`
3. Leave `ADMIN_PASSWORD_LOGIN` empty. Click **Apply**.

### Docker run / compose

```yaml
environment:
  OIDC_AUTHORITY: https://auth.example.com/realms/gallery
  OIDC_CLIENT_ID: photogallery
  OIDC_CLIENT_SECRET: change-me
  OIDC_ADMIN_ROLE: gallery-admin   # optional
```

### Behind SWAG (nginx)

The SSO session cookie is large, so the proxy needs a bigger header buffer. `unraid/gallery.subdomain.conf` already sets `proxy_buffer_size 16k`; if you use your own proxy config, add it there too. The container must also trust the proxy's forwarded headers (`TRUST_PROXY=true`, the default), otherwise the redirect URI is built with `http://` and the provider rejects it.

### What changes once it is on

- The header shows **Sign in** / **Sign out**, and `/admin` offers **Sign in with SSO**.
- Users who have the admin role and a verified email become admins.
- The admin password form is hidden and `/api/admin/login` returns 404. Set `ADMIN_PASSWORD_LOGIN=true` to keep it as a fallback (for example while testing SSO, or if the provider is down).
- `OIDC_ALLOW_HTTP=true` permits an `http://` provider, for local testing only.

### Troubleshooting

- **"Sign-in failed" chip after returning from the provider**: check the container log. Common causes are a wrong client secret, a redirect URI that does not match exactly, or the container being unable to reach `OIDC_AUTHORITY`.
- **Signed in but not admin**: the user lacks the admin role or group, or their email is not verified. The admin page says you are signed in as a non-admin account.
- **Locked out**: set `ADMIN_PASSWORD_LOGIN=true` and `ADMIN_PASSWORD`, restart, sign in with the password.

## License

MIT, see [LICENSE](LICENSE).
