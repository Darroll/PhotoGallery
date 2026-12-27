# Changelog

Newest first. "Needs attention" marks anything an existing user must do when updating.

## 2.22.0

- **Page looks for the site, each team and each gallery.** On top of the theme, you can now set a background colour, a background picture (with a fade so text stays readable), a header colour, an accent colour, a font and a heading font, how round the corners are, and the spacing between photos. Every choice can be left empty to keep the one under it, and they stack: the **site look** (Settings, Site and appearance), then a **team's look** (Settings, Teams, the team's card, **Page look**; every season shares it), then a **gallery's own look** (its new **Look** section), so a tournament win can get a celebratory background without touching the rest of the team's galleries. The accent goes gallery, then the team's main colour, then the site. High contrast keeps its own colours.
- **Custom CSS** at each level, for anything the choices do not cover. It loads after them and after the layers under it. It is served as its own stylesheet from this site, so the page's security rules still hold: no scripts, and fonts and pictures only from this site.
- **Live preview.** The editor shows the real page beside it, at phone or computer width, with your unsaved changes; **Save look** puts it live, **Undo changes** goes back to the saved look, **Reset** clears the look. The admin pages never wear a look, and adding `?nostyle` to any address shows the page without one, in case a custom CSS goes wrong.
- Background pictures are shrunk to 2560 pixels and saved as a new JPEG without location data, in `DATA_DIR/style-images`. A gallery's look is only served to people who may open the gallery.
- **Needs attention:** nothing. The database gets a new column on galleries and teams when the container starts (backed up first, as usual).

## 2.21.0

- **The home page groups galleries by roster.** Each team season (as set up under **Settings, Teams**) gets its own heading, with the team's logo and its own **▶ Slideshow**, so the high school team and the club team of the same season are no longer mixed in one list. A team name that already has the season in it ("East Ridge Varsity 26/27") is not repeated; otherwise the season follows ("OCSS Clermont U15 · 26/27"). Every roster of the newest season is open; older seasons start folded. Galleries without a team are listed under the season alone, as before. With one team picked, the headings are just its seasons. With seasons turned off, the home page is still one list.
- **Parent how-to.** A new **How to** link in the footer opens a short guide for parents: find your player's photos, heart the ones you like, and save them to your phone (iPhone and Android), plus where the **?** help is. With help turned on, the home and gallery pages start with the three steps and a link to the guide.
- **Needs attention:** nothing.

## 2.20.0

- **New slideshow, made for the team party.** **▶ Slideshow** in a gallery now plays full screen with a soft fade between photos and a slow drift on each one, over and over until you close it, and keeps the TV or laptop from going to sleep. It plays the gallery's **curated photos** (the edited ones; an unedited RAW frame only where a game has nothing edited yet), every section in order, or only the player you picked. The game's name, opponent, score, date and section show in the corner as each game starts, then fade. Move the mouse or tap for the controls: previous, pause, next, time per photo (3 to 20 seconds), **Shuffle**, **Motion** and **Close**. Keys: space pauses, the arrows step, S shuffles, F full screen, Esc closes. Your choices are remembered on that device. The Play button inside the photo viewer still works as before.
- **Team slideshow.** On the home page, pick a team and press **▶ Team slideshow** to play the curated photos of every game of that team, oldest game first. Each season heading has its own **▶ Slideshow** for just that season (the end-of-season party). With only one team on the site the button shows without picking. Only public, unexpired galleries are played, even when you are signed in as the admin, so a show on a shared screen never puts a private gallery up.

## 2.19.0

Includes 2.18.0 (burst culler).

- **Face search: a parent finds their own child's photos by her face,** including photos where her number cannot be seen. A new **Find my child** page (header link, only for people allowed to use it) asks the parent to read and agree to the face search policy, then to tap her face in a few photos already tagged with her. After that it lists every photo with her face, gallery by gallery, that the parent can already open. Tapping a photo opens it in its gallery to save or download.
- **Everything runs on your server.** Two small open models (YuNet, MIT licence, finds faces; SFace, Apache 2.0, makes a 128-number "face print") run inside the container with ONNX Runtime. No photo or face print is sent anywhere. Face prints are made in the background for galleries in scope and deleted with their photo.
- **Off by default, strict by default, every rule adjustable** in **Settings, Face search**: who can use it (only parents you link to their child, the default; anyone on a team season's parents' list; or any visitor), only signed-in visitors (on), children per sign-in (1), her face must be picked in photos already tagged with her (on), parents can change what they picked (off: only you can reset it), agree to the policy first (on, and again when its text changes), how alike faces must be, which galleries are looked at (team galleries), smallest face size, and a log of who searched. The policy text is editable and a default is provided.
- **Turning face search off deletes every face print and every face parents picked** straight away. Results never include unlisted galleries, galleries the parent is not invited to, or expired ones. Privacy, find or delete a person now covers face search too.
- **Needs attention:** nothing, unless you want it: face search stays off until you turn it on. Before turning it on, link each parent (Settings, Face search, Parents) with the email they sign in with, and read the policy. Visitors need single sign-on (Settings, Sign-in) for the default rules. The container image is about 60 MB larger (the face models and ONNX Runtime).

## 2.18.0

- **Burst culler: keep the best shot of each burst.** Each gallery's settings have a new **Bursts** section. **Find bursts** groups shots taken a moment apart that look nearly the same, suggests the sharpest one to keep, and lets you click any photo to switch it between Keep and Set aside before you save. Set-aside photos are hidden from visitors everywhere (gallery, slideshow, ZIPs, counts, player pages and emails), skipped by the player check and descriptions, and can be brought back one by one or all at once. Your files are never touched.
- **Settings, Bursts** sets how it works for the whole site: the longest pause between shots of one burst (2 seconds), how alike shots must look (strict, normal, loose), which shot to keep (sharpest, first or middle), how many to keep (1 to 5), whether photos with hearts or comments are always kept (on), and whether to set burst extras aside by itself after each scan (off, so nothing is hidden until you review it). The section can be switched off.
- Edited photos always win over unedited RAW frames of the same burst, the gallery's cover is always kept, and a photo you brought back or chose to keep is never set aside automatically.

## 2.17.4

- **The image is now on Docker Hub as `darrollwalsh/photogallery`,** and the Unraid template installs it from there, so the Docker tab's **Check for Updates** can tell when a new version is out instead of showing the update status as unknown. Releases publish `:X.Y.Z`, `:X.Y`, `:latest` and `:test` to Docker Hub and, as before, to `ghcr.io/darroll/photogallery`. A test build (Publish image run by hand) publishes `:sha-<commit>` and `:test`, so a container set to `darrollwalsh/photogallery:test` gets test builds and releases as normal Unraid updates.
- **Needs attention (only if you installed from a local registry or ghcr):** to get update checks, edit the container and set **Repository** to `darrollwalsh/photogallery:latest` (or `:test`), then Apply. Your settings and data are kept.

## 2.17.3

- **Refresh thumbnails for a section's videos.** In a gallery split into sections (the games of a tournament), each section now has its own **Refresh thumbnails** button next to **+ Add video or link**, and each saved YouTube link in a section shows its thumbnail, as the gallery's own links do. The gallery's **Refresh thumbnails and previews** button now also refreshes the previews of External links inside sections.

## 2.17.2

- **Fixed: subfolders of a gallery were offered as new galleries.** The New gallery list (and the first-run setup) now leaves out every folder inside a gallery's folder, such as the game folders of a tournament gallery, since their photos already show in that gallery. Making a gallery from one of them is refused with the name of the gallery it belongs to.
- **Create & scan opens the new gallery's settings right away.** The photos are scanned in the background, and the settings page shows "Scanning the folder for photos" until it is done, then the number of photos found. Before, the button waited for the whole scan (or for an automatic rescan that was already running) before going anywhere.
- **The team in the New gallery form starts as "none selected yet",** even when the preset has a team, so each gallery's team is picked on purpose. Picking the preset's team still uses the preset's jersey.

## 2.17.1

- **Fixed: the "Disk space for data and thumbnails" check measured the wrong disk.** It read the free space of the container's own disk (on Unraid, the Docker vDisk) instead of the app data folder mapped to `/data` (for example `/mnt/user/appdata/photogallery`). It now measures the disk that really holds the database and thumbnails, and names the folder.
- **New: Disk space for photos.** The admin overview now has a second check for the photo library folder (`/photos`), since it is usually on a different disk than the app data. Each check names the folder it measured.

## 2.17.0

- **Help on every page, like Unraid's.** A round **?** in the header turns on notes that explain what each page, section, setting and button does: a short intro under each page's heading, a note under each setting, and one note under each row of buttons. It covers everything parents see (home page, search, gallery, photo viewer, download and share sheets, player pages) and every admin page. Tap **?** again to hide them. The choice is remembered in the browser, and the photo viewer has its own **?** next to the close button.
- The help texts are downloaded only when someone turns help on, so the gallery stays as light as before for everyone else.

## 2.16.0

- **Parents get an email when a game's photos are up.** On the Teams page, each season can pick a group from Groups as its **Parents' emails** list. When a gallery of that season is up (it has photos and none have arrived for 30 minutes, so a long import finishes first), everyone on the list gets one email with the link. Photos added later bring at most one "N more photos" email a day.
- In a gallery's settings, the new **Email parents** section shows who will get it, when it was last sent, a switch to turn it off for that gallery, and **Email parents now** to send without waiting.
- **Invite by email.** In the same section, type addresses or tick groups, add a note ("Great game on Saturday!"), and **Send invitations**: each person gets the gallery's link.
- The link in these emails opens the gallery straight away. For a password gallery it is a share link named "Emailed to parents" (one per gallery, revoke it under Share links to close it). A *Specific people* gallery is only emailed to people invited to it, who sign in to open it.
- Every email has a link to stop them; that address then gets no more parents' emails or invitations. The gallery's settings list who stopped.
- Needs email set up (Settings, Email alerts) with the site address filled in. Galleries that existed before this update count as already announced, so picking a list later does not email parents about old games.

## 2.15.0

- **Game details on a gallery.** In a gallery's General settings, **Game** takes who your team played, the score (your team's goals first) and a short note such as League or Cup final. Parents see "vs Lakeside United", a **Won 3–1** badge and the note under the title, on the gallery's card on the home page and in search, and on each player's photo page. Fill in the opponent before the game and add the score later; empty boxes show nothing.
- **Tournaments:** each section (one game) has its own opponent, score and note, shown under its heading, with the result on its tab.
- **Season schedule link:** on the Teams page, **Schedule link** takes the address of a season's schedule (the league site, TeamSnap, a shared calendar). Every gallery of that season gets a **📅 Season schedule** button. A new season starts without one.
- Searching for the other team's name finds its games, and a shared gallery link previews the game in chat apps ("vs Lakeside United · Won 3–1 · League").

## 2.14.0

- **A photo page for each player.** In a gallery, pick a player's chip and tap **All 12 photos of #10 →**: one page with every photo of her in every game, on every team and season she plays (a girl typed by the same name on several rosters is one player), newest season first, with season chips when there are several. Parents share it with **Share this page** or **Copy link**; tapping a photo opens it in its gallery, showing only her photos, where Save and Download work as usual.
- The page shows only what anyone could already see: approved photos in public galleries that have not expired. Password, *Specific people*, unlisted and expired galleries never appear, and teams she has photos on only in such galleries are not named. Her name shows only when her team puts names in tags; otherwise she is her numbers ("#42 and #11").
- Its link is unguessable, and the same for all her rosters. On the Teams page, **Page** next to a saved player shows the link and how many photos it holds, and can **Turn page off** or give it a **New link** (the old one stops working).
- A shared link previews her newest photo and "N photos from M games" in chat apps.

## 2.13.0

- **Layout choices per gallery.** In a gallery's General settings (and in presets), pick **Rows** (whole photos in even rows, the standard), **Squares** (cropped squares, three across on a phone), **Columns** (masonry of whole photos, filled in gallery order) or **Big** (one photo per row on a phone, two across on a computer, using the 1280px copy so it stays sharp). Spacing stays with the theme.
- Includes 2.12.5.

## 2.12.5

- **Security update:** a library used for single sign-on (Microsoft.Bcl.Cryptography, brought in by Microsoft.IdentityModel.Tokens) is pinned to 11.0.1, because the 10.0.2 it came with has a high-severity advisory (GHSA-jhxf-6qff-p2jg).
- Behind a reverse proxy, the trusted networks now use .NET's current setting (`KnownIPNetworks`). Nothing changes in how it works; the build no longer warns about it.

## 2.12.4

- **Galleries load less on a phone.** The admin pages are now a separate file (`admin.js`) that is only fetched when you open an admin page. A visitor's browser downloads about 145 KB of script instead of 400 KB. Nothing looks or works differently.
- **Fixed: the Comments page in the admin showed "Could not load."** With "All galleries" chosen it asked the server for an empty gallery number, which the server refused. Found by the new browser tests.

## 2.12.3

- **Fixed: Save changes did nothing after adding a YouTube link** when a browser extension put its own button next to the link (the page read that button as a link and stopped). Save now reads only its own link and section rows.

## 2.12.2

- **Save changes on a gallery's settings never fails silently.** Pressing it now shows **Saving...**, and if the save can't go through (a dropped connection, a page error, or the server turning it down), the bar says why and keeps your changes, instead of staying on **Unsaved changes** with nothing happening.
- The "Point this gallery at another folder?" question only comes up when you actually picked another folder. A blocked or dismissed dialog can no longer stop an unrelated save, such as adding a YouTube link.

## 2.12.1

- **Start over** in a gallery's **Players** section now always shows, even before any check has run. It is greyed out only while a check is running.

## 2.12.0

- **Galleries with no edited photos yet show the RAW files.** Until you export edited pictures, a gallery (or a section of one, like a single game) now shows its RAW frames instead of "Nothing to show", even with **Curated only** on. They show the full-size JPEG the camera stores inside each RAW, with a small **RAW** badge. Where a section has edited photos, **Curated only** still hides its unedited frames as before.
- **The edited export takes over the same photo.** When IMG_1234.png turns up next to IMG_1234.CR3 that was showing on its own, the next scan switches that photo to the export instead of making a new one, so its likes, favorites, player tags, caption and description stay. Browsers fetch the new picture straight away. If the export is removed again, the photo goes back to its RAW. The scan message says how many switched.
- Downloading a whole gallery or section as **Original files** now includes the camera JPEG of each RAW frame that has no edit yet (before, those frames were left out of the ZIP).

## 2.11.0

- **Pick the team and its jersey when you create a gallery.** The **New gallery from a library folder** form now has a team list and, once a team is picked, the jersey it wore (one of the team's jersey sets from the Teams page, or "any of the team's" when you are not sure). Automatic player tagging uses that jersey from the very first check. A preset with a team fills both in, and you can still change them in the gallery's **Players** section.
- **Start a gallery's player tagging over.** In a gallery's **Players** section, **Start over…** removes every player tag on its photos (including ones you tagged by hand or approved), every suggestion waiting (yours, the model's and parents') and the numbers read that are not on the roster, then checks every photo again with the jersey set now. Use it when a gallery was tagged with the wrong jersey. It asks first, and it cannot be undone.
  - Tags that are not players' (like "Goal") stay. Numbers you said are not ours stay dismissed.
  - It waits while a check is running (stop it first). With no AI provider set up, it only clears the tags and the photos wait for **Check**.
  - Parents who follow a player may get one email listing the photos tagged again, as after any check.

## 2.10.1

- **Descriptions no longer skip older photos.** In a gallery that checks new photos for players automatically, a photo that was never checked waited for a player check before getting its description. Checks only run on photos a scan has just added (or when you press **Check**), so older photos waited forever: they had no description, yet Settings said **All caught up** because they were not counted as waiting either. Now only a photo added in the last 30 minutes waits for its check; older ones are described straight away (and rewritten with the players' names if a check tags them later).
- **The description count is accurate.** A gallery cover kept off the page (cover only, or banner) is no longer counted, since it is never described. If photos are ever left without a description and none are waiting, the panel says so instead of **All caught up**.
- The panel now says how a RAW file and its exported picture are counted: IMG_1234.CR3 and IMG_1234.png are one photo, with one description and one set of tags.

## 2.10.0

- **Fix every player tag on a photo, one at a time.** In a gallery's **Players** review, each photo card now shows the players already tagged on it (by you, or approved automatically) with an **×** to remove just that one, next to the suggestions waiting.
  - **× on a suggestion rejects only that suggestion.** Before, the whole card faded and read "Rejected", so it looked as if every suggestion on the photo was gone. Now only that chip fades; the card is done once nothing on it is left to decide. **Reject all** (and a new **Reject all on this photo**) are still there.
  - **open** (and **Open** in the right-click menu) now opens the photo in the gallery in a new tab with **Details** and its **Players** section open, so you can tag, untag and see the description there.
  - In the viewer's **Details**, **Players**, each tagged player also has an **×** to remove it straight away.
- **Check one photo again.** **↻ Check again** on a review card, or in the viewer's **Players** sheet, sends just that photo back through automatic tagging. Its earlier AI suggestions still waiting are replaced by the new reading; tags you set, players you rejected and parents' suggestions stay. When descriptions are on, an AI-written description is written again afterwards. A description you wrote stays yours (it is only rewritten from your notes if the players change, as before).

## 2.9.0

- **Team logo and colors.** On Settings, **Teams**, each team's card has a **Logo and colours** section (and the **Add a team** form has one too): choose a logo picture and pick a main and a second color, or tap one of the colors taken from the logo. They belong to the team, so every season shares them, and a new season starts with them. No CSS editing.
  - **On the team's galleries:** the main color is used for buttons, links, selected chips and highlights, made lighter or darker where needed so it stays readable in every theme (High contrast keeps its own colors). The second color is a stripe under the header. The logo shows in the header and next to the gallery title.
  - **On the home page:** a gallery of a team with a logo shows it in the corner of its cover, the team chips show each team's logo (or a dot in its colors), and choosing a team dresses the page in that team's look.
  - **Use on every page:** tick it for one team (your main team) and its logo and colors are used on the home page, search and every gallery without a team, and its logo becomes the browser tab icon.
  - Logos can be PNG, JPEG, WebP or GIF up to 5 MB. They are shrunk to 512 pixels and saved as a new PNG in the data folder (`team-logos`), keeping a transparent background.

## 2.8.1

- **The viewer remembers the Details panel.** If you had Details (or Comments) open, it stays open as you move between photos and opens again the next time you view a photo, in any gallery, until you close it with its **Close** button.

## 2.8.0 (released in 2.8.1)

- **A cleaner photo viewer.** The description no longer sits over the photo: it, the players, the tags, and the caption and alt text each have their own section in the viewer's **Details**, folded by default. The viewer remembers which sections you opened, so they are open again next time. Only a caption you wrote shows over the photo.
- **Edit the description from the photo.** As the photographer, open **Details**, **Description** to change the text and **Save**, or **Let the AI write it** to clear it and have the AI write a new one.
- **Your edits are kept as facts.** What you write becomes notes for the AI. It stays exactly as written until the players on the photo change; then the AI writes it again from your notes, keeping your facts ("warm-ups", "pre-match gathering") and only changing who is named, so it won't turn warm-ups into "the game is paused". **Let the AI write it** drops your notes too.

## 2.7.3 (released in 2.8.1)

- **Known players are named, others keep their number.** A player in a description is called by her roster name when the roster has one ("Lilly did a thing") and by her number when it does not ("#3 did a thing"), whether or not the team uses names in tags. Players tagged on the photo are always named this way. The AI also gets the gallery team's roster, so a player in our jersey whose number it reads clearly is named the same way even before she is tagged; a number not on the roster, and any player in the other team's colors, is never named or numbered. Adding or changing a name on the roster rewrites the descriptions.

## 2.7.2 (released in 2.8.1)

- **Descriptions use team and player names.** The AI is told our team's name and calls it that ("Hurricanes"), never "the yellow team". The other team's name comes from the section or gallery title ("Hurricanes vs Rovers", "vs. Rovers", "against Rovers"); without one it is "the opponents". When the team uses names in tags, tagged players are named ("Reagan heads the ball"); otherwise by number ("#11"). A "Player 11" the AI reads off an untagged jersey is taken out. Descriptions written before this update are written again with the new wording.

## 2.7.1 (released in 2.8.1)

- **Descriptions show as captions.** A photo without a caption of its own shows its scene description under it in the viewer, and uses it as alt text when it has none. Captions you write still come first, and descriptions are kept apart from them so a retag can rewrite the AI's text without touching yours.
- **Watch descriptions being written.** Settings, **Automatic tagging** has a **Descriptions** panel: the photo being described now, how many are waiting (or why it is waiting: switched off, no provider, a player check running, backing off after failures), and the latest 20 results with their text, time, whether a retag caused them, and any errors. It refreshes every few seconds while it works.

## 2.7.0 (released in 2.8.1)

- **Search by what is happening in a photo.** Switch on **Describe each photo so parents can search for it** in Settings, **Automatic tagging**, and the AI writes a sentence or two about each photo's scene: the action (a header, a save, a corner kick, a celebration), the weather and light, and the setting. Parents then find photos in their own words: "header in the rain" finds "#10 wins a header as rain pours down". Every word that matters must appear, in any order (small words like "the" are left out), and "headers" also finds "header". Site search covers descriptions, results show them under the photo, and each gallery with descriptions or captions has a **Search this gallery** box that works together with the player chips.
- **Only our own players are named.** The AI is told which of the gallery team's players are tagged on the photo and may name only them, the way parents already see them: by number ("#10"), or by name and number ("Emma (#10)") when the team uses names in tags. Other players in our jersey are "a teammate", and opponents are described only in general words ("a defender in red"), never by number or name; a number the AI reads anyway that is not one of our tagged players is taken out. In a gallery that checks new photos for players, a photo is described after its player check, so it is written once with the players.
- **Retagging rewrites the description.** When a photo's players change (a player identified, a number corrected, a tag removed, the gallery's team changed, or the team switched to or from names), the AI's description is written again with the new players, usually within a minute. A description you write or edit yourself (**Edit** in the photo's info panel) is never replaced; clear it to have the AI write a new one. The settings page shows how many photos have a description and can retry photos that failed three times. Descriptions use the same providers, in the same order, as player tagging, one photo at a time and never while a player check runs. A cloud provider bills for each photo.
- Updating adds five columns to the photos table; a copy of the database is saved first. Descriptions are off until you switch them on.

## 2.6.2 (released in 2.8.1)

- **The roster is one row per player.** On Settings, **Teams**, each season's roster is a list of rows: the jersey number, the name, and on the right the other teams a player with that name is on, such as "also #11 on East Ridge (Fall 2026)" (seasons of the same team are not listed; to unlink two girls, change the name on one roster). The number box takes any number, or offers the numbers the AI found in this team's photos, with how many photos each was found in. Numbers found but not on the roster yet are shown as buttons under the roster that add a row with that number. A number used twice, or a name without a number, is marked before saving. Pasting a whole roster ("10 Emma" per line) into a number box still fills one row per line.

## 2.6.0 (released in 2.8.1)

- **Teams have seasons.** Each season of a team (Fall 2026, Spring 2027) has its own roster and its own jerseys, for a year with special pink jerseys. Settings, **Teams** shows one card per team with its seasons inside, newest first. **Start season** on a team's card begins the next season with the last season's roster and jerseys, so only the players who left or joined change. A gallery picks the team season in its Players section: the AI looks for that season's numbers in that season's jerseys, and the home page lists the gallery under that season (the gallery's own Season box still wins, and galleries without a team still go by the event date). The home page's team chips, the search team filter and the admin list's team filter cover every season of a team.
- **A girl is one player across teams and seasons.** Type her name the same way on every roster she is on (Reagan as #42 on OCSS and #11 on East Ridge, or a new season), and she is one player: a parent who follows her on any team gets her new photos from all of them in one email, and stopping on any team stops all of them. In each gallery her chip shows that roster's number. Names still stay off the site unless the team puts names in tags; two different girls with the same name need names that differ ("Emma S." and "Emma K."). Players without a name stay separate.
- Updating adds a season to each team (empty for the teams you have now; type one in to start using seasons) and links players with the same name on different rosters. A copy of the database is saved first. Photo tags do not change.

## 2.5.0 (released in 2.8.1)

- **Galleries are grouped by season on the home page.** This season's galleries come first and open; earlier seasons are folded under their heading ("Spring 2026, 4 galleries") and open with a tap, so parents find this season's games straight away. A gallery's season comes from its event date (or the day it was made): Fall is August to December and Spring January to July. Settings, **Site and appearance** can switch to August-to-July seasons ("2026-27 season"), calendar years, or off (one list as before). To name a season yourself, such as "Indoor 2027", type it in the gallery's new **Season** box; galleries with the same season are listed together. A preset carries the Season box too. Inside each season the galleries keep the home page order.
- **Team filter.** When the home page has team galleries (the team set in a gallery's Players section) next to galleries of another team or of none, a row of team chips shows only that team's galleries. The choice is kept in the address (`/?team=3`, so it can be shared) and remembered on that device. Search has a team filter under Filters, and the admin Galleries list filters by team and season and shows both on each row.
- Updating adds one column to the database; a copy of the database is saved first.

## 2.4.0 (released in 2.4.0)

- **Gallery presets.** Set up one gallery the way you like, then press **Save as preset** at the bottom of its settings. New galleries can start with those settings: who can open it and its password, invited groups, tags, location, downloads, RAW and curated only, likes and comments, watermark, the team and its jersey, automatic player checks, parent suggestions and follow a player. The new gallery box on the Galleries page has a preset picker and says what the preset sets, so a weekly game gallery needs only a folder (the title starts as the folder name), and its new photos are checked for players straight away when the preset says so. One preset can be the one new galleries start with; manage them in Settings, **Gallery presets**. Title, dates, cover, links and sections are never part of a preset, and changing a preset does not change galleries already made with it.
- Presets are kept with the other site settings (and in a settings export). The database does not change.

## 2.3.2 (released in 2.3.2)

- **The right-click fix menu in a gallery's Players section stays open.** It closed at the slightest scroll, including the page settling as photos load, so it could vanish as soon as it opened. It now closes only when you really scroll away (or click elsewhere, or press Escape). The database does not change.

## 2.3.1 (released in 2.3.2)

- **Follow a player is one site-wide switch.** Turn it on once at the top of Settings, **Teams**, and every team gallery offers it. A gallery's Players section can still turn it off (or on) for that gallery alone. A follow is for the player (team and number), so one follow covers every gallery of the team.
- **Follow from more places.** In the photo viewer, the players under a photo have a ☆ to follow them. Signed-in visitors get a **★ My players** page (in the header) listing the teams they can follow, with a tap to follow or stop. Every email links to it.

## 2.3.0 (released in 2.3.2)

- **Parents can follow a player.** A new switch in each gallery's Players section, off by default, lets signed-in visitors pick a player's chip and tap **Follow #10**. They then get an email, once a day at most, listing the new photos of each player they follow, with a link that opens the gallery on that player. Only approved tags count, after they have stood for 30 minutes, and only in the team's galleries that allow following and that the visitor can open. Players are named by number unless the team uses names in tags. Every email has a stop link, and the privacy tools export and delete follows. Needs sign-in (SSO) and email alerts with the site address.
- Updating adds a table and two columns to the database; a copy of the database is saved first. Tags already on photos count as old, so nobody is emailed about them.

## 2.2.4 (released in 2.2.4)

- **Tag suggestions stay with the gallery's team.** The + tag box on a gallery or a photo now suggests ordinary tags plus the player tags of that gallery's team only. A gallery without a team suggests no player tags. Tags already on a photo stay as they are, and the Tags settings page still lists every tag. The database does not change.

## 2.2.3 (released in 2.2.4)

- **Tag players while looking at a photo.** The photo viewer shows a **Players** row under each photo with everyone tagged in it, apart from the other tags. The admin sees suggestions still waiting (dashed, with ✓ and ×) and **+ Tag players**, which opens the roster: tap every player in the photo, tap a lit one to untag it, and **Save**. Numbers not on the roster can be typed there too and wait until the player is added.
- **Review grid.** The suggestions waiting in a gallery's Players section are now large photo cards that show the tags each photo already has. Click photos to select them (Shift-click for a run, or **Select all**), then **Approve selected**, **Reject selected**, **Add to selected** (tag one more player on all of them) or **Change to** (the same misread number on several photos). The right-click fix menu still works on each card.
- **Parents can suggest player tags.** A new switch in each gallery's Players section, off by default, lets signed-in visitors tap **Tag a player** under a photo and pick the players they see. Their suggestions wait in the review grid marked *from* their name, and nothing is tagged until you approve it. They see jersey numbers only, unless the team uses names in tags. Needs sign-in (SSO) set up.
- Updating adds one column to the database; a copy of the database is saved first.

## 2.2.2 (released in 2.2.4)

- **Fixing misread numbers is quicker.** In a gallery's Players section, right-click a photo (in the review list or under *Numbers not on the roster*) for a menu with your roster numbers: click the right one, or type another and press Enter, or choose **Not a player**; suggestions also have **Approve** and **Reject** there. The photo is marked as fixed in place, so the list stays put while you fix a handful. A number read wrongly on several photos (2 for 12) can be moved in one go: tick those photos and use **Change ticked photos to** with the right number. A photo can also be moved to a number that is not on the roster yet (for example when you do not know the player's name): it waits with that number's other photos under *Numbers not on the roster*, and is tagged as soon as you add the player. Up to 60 photos are shown for each number not on the roster. Shift and right-click still opens the browser's own menu. The database does not change.

## 2.2.1 (released in 2.2.4)

- **Save to phone works on Android.** Android's Chrome shares at most 10 files and 50 MB at a time, so it refused larger batches and big edited photos ("Your phone would not open the share sheet"). Photos now go 10 at a time and under 50 MB per batch. Edited photos saved as PNG, and any original over 20 MB, are sent to the phone as a high-quality JPEG (up to 4096 px) instead of the full file. If the phone still refuses, the message now says why.

## 2.2.0

- **Saving to a phone takes fewer taps.** On a phone that can save to its photo app (iPhone and Android browsers), the photo viewer's **Download** button is now **Save**: one tap puts that photo in the photo app, with **Sizes and formats…** there for the full choices. When choosing photos, a **long press** on a photo starts choosing (no need to find **Select** first), and the bar at the bottom has **Save to phone** straight away. A player's button reads **Save all N photos of #10** and goes straight to saving. When the photos are ready quickly, the phone's share sheet opens without the extra "Save the photo" tap. After the chosen photos are saved, the choice is cleared. Where the license must be agreed first, the download sheet opens as before. The database does not change.

## 2.1.2 (released in 2.2.4)

- **RAW files come along by default.** In a gallery that allows RAW downloads, *Include the RAW files* in the download sheet is now ticked by default, so a ZIP of a player, a section, picked photos or the whole gallery holds each edited photo plus its RAW file (in a RAW folder) unless the visitor unticks it. The admin sees the option in every gallery. The database does not change.

## 2.1.1

- **Automatic player tagging.** A vision model reads the jersey numbers in a gallery's photos and suggests a tag for each player on your roster. Use your own Ollama server, Claude or OpenAI (with an API key), in the order you choose; a later one is tried only when an earlier one fails, and only if it is set up. Add teams with their jersey colours and rosters under **Teams**, choose a gallery's team and start a check under **Players** in the gallery's settings, then approve or reject what it found. Only players in your team's colours are read, because the other team can wear the same numbers. Checks run when you press a button, or by themselves for new photos if you switch on **Check new photos automatically** (in Settings, or per gallery, where each gallery can follow the main setting or override it). Nothing is tagged without your approval unless you set a confidence for that. You can watch a check as it runs (the photo being read, which AI is reading it, the latest results), stop it, and see every gallery's checks in one Activity list. A team can have several jersey colour sets (Home, Away, Third) and each gallery picks the one worn, or one per folder in a tournament gallery. Numbers read on players in your colours that are not on the roster are listed so you can add the player in one click, which turns those photos into suggestions without checking them again. Numbers are matched exactly as written (0 and 00 are different players). When the model says part of a number may be hidden, the suggestion is marked "maybe" and never approved automatically; a number written with a hidden digit ("1?") offers each roster number it fits for you to pick one. Each photo can be fixed by hand: tap a suggestion's pencil, or a photo, then tap the right roster number, or "Not a player"; the wrong reading does not come back. Before adding a new number to the roster you can untick the photos that are not that player. Numbers not on the roster are listed in number order. Each provider has a timeout per photo (default 5 minutes, 0 for no limit). See *Automatic player tagging* in the README.
- **Player filter.** A gallery whose photos carry player tags shows a row of player chips above the photos (`#10`, or the player's name when the team uses names in tags). Tap one to see only that player's photos, and **Download all** to get them as one ZIP or, on a phone, saved to the photo app. The choice is remembered in the browser for that gallery. Downloads follow **Curated only**: while it is on, the unedited RAW frames are left out of a player's, a section's or the whole gallery's download, and each edited photo still brings its own RAW file when *Include the RAW files* is ticked. Works in every visibility, including unlisted and password-protected galleries. The database does not change for this.
- Updating adds four tables and ten columns to the database; a copy of the database is saved first.

## 2.0.0

- **Save to phone.** On a phone, the download sheet now has a **Save to phone** button. It puts the photos (one, the ticked ones, favorites, a game's section or the whole gallery) straight into the phone's photo app through the share sheet, 15 at a time, instead of a ZIP that phones handle badly. Originals are sent untouched when they are JPEG, HEIC or PNG and the gallery offers originals; otherwise a high-quality JPEG at the largest offered size (up to 4096 px, watermarked when downloads are). A save counts as one download on a share link, like a ZIP. The database does not change.
- **Runs on .NET 11.** The app and its container image move from .NET 9, which Microsoft stopped supporting on 10 November 2026, to .NET 11, supported until November 2028. The container image is now based on Ubuntu instead of Debian. Nothing changes in how the app looks or works, and the database does not change. Updating downloads a whole new image once, so it takes a little longer than usual.
- **QR codes** come from QRCoder 1.8 (was 1.6).
- The automated checks now build the container image and make sure the app starts inside it.

## 1.7.0

- **Messages from visitors.** Turn on **Let visitors send me a message** in a gallery's settings and the gallery gets a **Message** button. Visitors write a few words, with an optional name and a way to reply; no account is needed. You read, mark and delete them under **Messages** in the admin menu, and the optional email alert tells you when new ones arrive (**Email alerts** -> *Visitors have sent you messages*). A hidden trap field and a limit of 10 messages a minute per address keep spam out.
- **Subscriber emails as a daily or weekly digest.** Subscribers no longer get one email for every new gallery or batch of photos. By default they get **one email a day** with everything new, and none on days with nothing new; choose **once a week** or **straight away** under **Email alerts** -> *Subscribers get new galleries and photos*. **Needs attention:** if you relied on the old immediate emails, choose *straight away* there.
- **Library and schedule settings in the app.** New page **Library and schedule** (site settings): how often to look for new photos, how often to back up the database and how many daily and weekly backups to keep. A value set by a variable in the container (for example `RESCAN_MINUTES`) wins and shows as locked with the variable's name. Changes apply at once, without restarting. The page also shows which folder the photos are read from.
- Updating adds a table and a column to the database; a copy of the database is saved first.

## 1.6.0

- **Share button.** Every gallery has a **Share** button: the link (with Copy link), a QR code to show or print, a message ready to paste, and for a gallery with sections a choice of sharing the whole gallery or just one game, which opens straight on that tab. The link uses the address set in Setup when there is one. The QR code is only given to people who can open the gallery.
- **Sections show up in search.** Searching for a game's title (for example "Cooper City") finds that section as its own result, with a picture from it, and opens the gallery on that tab.
- **Scan time.** The rescan message and the log now say how long a scan took, so you can tell whether a big library needs patience.
- **Upgrade test.** An automated test now upgrades a database from the very first release to the current one and checks that galleries, photos, users, tags and likes are all kept and that a backup copy is made.
- Adds one library (QRCoder) to the image; the database does not change.

## 1.5.0

- **Photos are ordered by when they were taken, from the RAW file.** Every photo that has a RAW partner, the edited export as well as the RAW-only frame, now takes its shooting time from the RAW file's own metadata, including the hundredths of a second, so the frames of a burst keep their order and an edited PNG sits where it was shot instead of where it was saved. Photos without a RAW file keep the time in their own metadata, or the file date. This needs ExifTool, which the container already includes.
- **Needs attention:** after updating, press **Rescan folder now** on each gallery (or wait for the automatic rescan). The first scan reads the shooting time of every RAW file once (about 40 seconds for 2,500 photos) and says "read the shooting time of N photos from their RAW files". Later scans only read new files. If the order still looks wrong, check **Photo order** in the gallery settings is **Capture time**.
- Updating adds one column to the database; a copy of the database is saved first.

## 1.4.1

- **Bolder section tabs**, with an accent underline and a clearly highlighted open tab.
- **Counts on the tabs.** While the Curated filter is on, each tab shows curated/all (for example 57/305: 57 edited photos of 305 frames); with the filter off, or when a section has no RAW-only frames, just the number of photos. With Favorites showing, the tab shows its favorites. Hover a tab to see what the number means.

## 1.4.0

- **Sections are tabs now.** A gallery split into sections shows one tab per section (with its photo count) and only the open tab's photos on the page, so a tournament with thousands of frames opens fast. The open tab is in the address (`/g/my-gallery#s=Game_2`), so a link can open a given game, and a photo's own link opens the tab it is in. Slideshow, Select all and the viewer work on the open tab; the ZIP button in the tab downloads just that section.
- **Unedited RAW frames in a section.** A tab whose folder holds only RAW files (no edited copy next to them) used to look empty because the Curated filter hides those. It now says how many RAW frames are hidden and has a **Show the N RAW frames** button. To show them for everyone by default, untick **Curated filter** under RAW files in the gallery settings.
- **A cover that is not one of the photos.** Gallery settings -> Cover image has a new choice under the cover picker: **Also one of the photos** (as before), **Only the cover**, or **Only the cover, shown as a banner at the top**. A cover-only picture (a tournament logo, say) stays out of the photo grid, the slideshow, the photo counts, search and the ZIP downloads, but is still the picture on the home page card. Choosing a different cover puts the old one back among the photos.
- **Events that last several days.** Event date takes a first and a last day (the weekend of a tournament, a week away). It reads "May 8 - 10, 2026" everywhere the date shows. Search and the From / To filter find the gallery on any one of its days, combine the day filter with a text, place or tag search, and a month search ("August 2026") finds an event that runs into that month. Photos are still filtered by the day they were taken.
- **Needs attention:** nothing to do. Updating adds two columns to the database; a copy of the database is saved first.
- **Fixed:** an error in the browser console after closing the photo viewer and moving the mouse.

## 1.3.0

- **Sections: one gallery, several events.** For a gallery that holds, say, the four games of a tournament, keep each game in its own folder inside the gallery folder. In the gallery settings, **Sections** has **Find subfolders**; give each section a heading (for example "Game 1 vs Eagles"), put its YouTube link under it, and order them with the arrows. Visitors see each folder under its own heading with its video above its photos, a jump bar at the top, and a **Download** button for just that section (a ZIP of that game). Photos that sit outside any subfolder show last under "Other photos". Remove every section to go back to one grid. A gallery with no sections looks and works exactly as before.
- **Needs attention:** nothing to do. Updating adds one column to the database; a copy of the database is saved first, as for every schema change.
- **Fixed:** the word "null" no longer shows up in the admin pages (under the photographer's comments and under Database backups), and the file pickers on Settings and Statistics stay hidden under the content security policy.
- **Statistics:** Top viewed photos and Top downloads leave out photos that were removed, so they no longer take a spot with a broken thumbnail.

## 1.2.0

- **Template changes:** the example address in the `CAPTION_URL` description is generic now. Nothing to do.
- **Move your settings to another server.** Settings -> Site and appearance has **Export settings** (a file with the site name, theme, watermark, email and sign-in settings, no passwords) and **Load settings from a file**. Saved passwords on the new server are kept, and the sign-in test and "hide the password form" must be done again there.
- **No email until it is set up.** Nothing is queued or sent, and visitors are not offered the subscribe form, until alerts are on and both a mail server and a From address are filled in. The Overview shows "Incomplete" when alerts are on but not finished.
- **Email settings start empty.** The mail server and From address no longer default to the author's own; the test button says plainly when either is missing. Saved settings are unchanged.
- **Permission self-check.** The Overview now reports plainly when the app cannot read the photo library or cannot write its data folder, with the exact `chown -R 99:100 ...` command.
- **Reverse-proxy check.** The Overview warns when requests arrive with proxy headers from an address outside `TRUSTED_PROXIES` (the headers are ignored, so statistics and rate limits are wrong) and names the address to add.

- **Port-exposure check.** The Overview warns when a connection arrives straight from an internet address instead of through a proxy on your network, which means port 8080 is forwarded from your router. The README and Getting started now say near the top that a fresh install is private (no galleries, new galleries start Protected) and that the port is for your home network only.

- **Project housekeeping.** GitHub issue forms for bugs and feature requests, and a `SECURITY.md` describing private vulnerability reporting.

- **Copy diagnostics.** A button on the Overview that gathers version, environment, settings and recent warnings and errors into one block for bug reports, with secrets and email addresses removed.
- **Built-in help.** An admin **Help** menu (Getting started, Troubleshooting, report a problem) and a Help link on every amber or red Overview check that opens the matching Troubleshooting section.
- **New-version notice (off by default).** Settings -> Site and appearance -> New versions. When on, the server asks GitHub once a day for the newest release number (nothing about your site is sent) and the Overview turns amber when you are behind. The version in the footer links to this changelog for admins.
- **Proxy and tunnel guide** ([docs/PROXY.md](docs/PROXY.md)): step-by-step settings for SWAG, Nginx Proxy Manager and Cloudflare Tunnel, which address goes in `TRUSTED_PROXIES`, and how to check it worked.
- **Privacy tools.** Admin -> Settings -> Privacy: an editable privacy notice (shown at `/privacy`, linked from the footer), and a lookup by email address that exports everything held about a person as JSON or deletes it (comments, comment log, likes, sign-in record, subscription, group and gallery invitations, queued mail, statistics tied to their browser). A comment block is kept unless you choose to remove it. The delete-gallery confirmation now says its likes and comments go with it.
- **Setup guide.** A first-run guide (also under Help -> Setup guide) that names the site, checks the photo folder is readable, turns a folder into the first gallery (Private, Anyone with the link, or Public) and tests the public address. Every step can be skipped. It opens once, the first time an admin lands on the Overview of an install with no galleries.
- **Getting-started checklist** on the Overview: make a gallery, share it, have a backup (essentials), plus the optional address, email alerts and visitor sign-in. It goes away when the essentials are done, or when you hide it.
- **"Public address" check** on the Overview. It tries the saved site address from the server and says in plain words what is wrong: name not found, nothing listening, no answer, bad certificate, the proxy cannot reach the app, another site answering, a home-only address, or plain http. `/healthz` now sends an `X-PhotoGallery` header so the check can tell this app from another site.
- **Screenshots** in the README (in `docs/screenshots/`).

## 1.1.0

- **First-run setup.** With no `ADMIN_PASSWORD`, the first visit to `/admin` asks you to choose a password instead of printing a random one in the log on every start. It is stored hashed in `/data/admin-password`, can be changed under Settings -> Site and appearance, and is reset by deleting that file. From outside the home network the page needs the setup code printed in the container log. **Needs attention:** if you relied on the random password, open `/admin` once after updating and choose a password. If `ADMIN_PASSWORD` is set, nothing changes.

## 1.0.0

- Published to Unraid Community Apps. The public image is `ghcr.io/darroll/photogallery`. Pushes to `main` publish only `:edge`; `:latest` and the version tags (`:1.0.0`, `:1.0`) move only on a tagged release, and only after the tests pass.
- New documentation: [Getting started](docs/GETTING-STARTED.md) and [Troubleshooting](docs/TROUBLESHOOTING.md).
- Template changes: it now pulls from GitHub's container registry, uses the default bridge network, and `ADMIN_PASSWORD` is optional. **Needs attention:** if you installed from the author's earlier private template, edit the container and set Repository to `ghcr.io/darroll/photogallery:latest` to follow public updates.
- Earlier work (galleries, downloads, RAW, ZIP, watermarks, share links, guest uploads, likes, comments, SSO, email alerts, backups) is described in the [README](README.md).
