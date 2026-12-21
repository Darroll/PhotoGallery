'use strict';
// Inline help, like Unraid's: the round ? in the header turns it on, and every page, section, setting and button that
// has a help text below gets a note under it explaining what it does. The choice is remembered in the browser.
// This file is only fetched once someone turns help on, so a phone that never does never downloads it.
//
// How it finds things: it reads what is on screen (button and link text, setting labels, section titles, headings)
// and looks each one up in the texts below. Lookups try "<page>:<text>" first, then "<area>:<text>" (header, viewer,
// sheet, footer), then the text alone, so a common word like "Save" can say something different on one page.
// Each text is shown once per area. Things that repeat (a heart on every photo, a row per player) get one note above
// the list. To explain something new, add its on-screen text here; nothing in app.js or admin.js needs to change.
(function () {
  const norm = (s) => String(s || '').toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-z0-9'’ -]+/g, ' ')
    .replace(/(^|\s)\d+(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim();

  // ---------------------------------------------------------------- texts
  // One short intro at the top of each page, by page id (see pageId below).
  const PAGES = {
    home: 'The home page lists the public galleries, newest season first, with a heading for each roster: a team\'s season, as set up under Teams (the high school team and the club team of the same season each get their own). Earlier seasons are folded away: tap a heading to open it. Tap a gallery to see its photos. Use the search box to find photos by what is in them, a player, a place or a date.',
    'how-to': 'A short guide for parents: find your player\'s photos, heart the ones you like and save them to your phone.',
    gallery: 'A gallery holds the photos of one game or event. Tap a photo to see it large. Use the buttons below to play a slideshow, pick favorites, choose a player to see only her photos, or download and save photos to your phone.',
    search: 'Search looks through every gallery you can open: titles, places, dates, tags, player numbers and the short descriptions of each photo ("header in the rain"). Use Filters to narrow it to a place, a month or a tag.',
    likes: 'Every photo you have hearted, across all galleries. Hearts are kept in this browser, so they show on this phone or computer only. Tap a photo to open it in its gallery.',
    players: 'The players you follow. You get an email (at most one a day) when new photos of them are added. Tap a player to stop following her.',
    player: 'Every photo of one player in the public galleries, across all her teams and seasons, newest first. Share this page with family: anyone with the link can see it. Tap a photo to open it in its gallery, where you can save or download it.',
    faces: 'Find photos of your child by her face, including ones where her number cannot be seen. You pick her face once; after that this page shows every photo with her face that you can already open on this site. Faces are compared on this site\'s own server; read the policy at the bottom for what is kept.',
    license: 'The terms for using and sharing the photos on this site.',
    privacy: 'What this site keeps about visitors and how to ask for it or have it removed.',
    expired: 'This link was given an end date or a number of uses by the photographer, and it has run out. Ask them for a new link.',
    'admin-login': 'Sign in with the admin password to manage galleries and settings. The password is set in the container settings (ADMIN_PASSWORD).',
    'admin-overview': 'A health check of the whole site. Each card is a check: green is fine, amber needs a look soon, red needs action, grey is switched off on purpose. Open takes you to the place to fix it. The menu on the left has every admin page; Settings below it change how the whole site works.',
    'admin-galleries': 'Every gallery, including private ones. Make a new gallery from a folder in the photo library, open a gallery to see it as visitors do (View), or change how it works (Settings).',
    'admin-gallery': 'Everything about one gallery, in folding sections. Open a section to change it, then press Save changes at the bottom. Leaving with unsaved changes asks first.',
    'admin-stats': 'Who looked at and downloaded what, for the period and gallery chosen at the top. Database backups are at the bottom.',
    'admin-comments': 'Every comment visitors left on photos. Hide or delete one, read the log of changes, or block someone from commenting.',
    'admin-feedback': 'Messages visitors sent you with the Message button on a gallery (turned on in that gallery\'s settings).',
    'admin-settings': 'Site-wide settings: the site name, look, how the home page is ordered, link checks and update notices. Each box has its own Save button.',
    'admin-settings-watermark': 'The watermark put on photos for galleries that ask for one. Set the style here; switch it on per gallery under Watermark & uploads.',
    'admin-settings-review': 'Changes to captions and descriptions that signed-in visitors suggested. Nothing changes on the site until you approve.',
    'admin-settings-tags': 'Every tag used on the site. Rename, recolour, merge two tags into one, or delete one everywhere at once.',
    'admin-settings-groups': 'Named lists of email addresses (Family, Team parents). Use them to invite people to a Specific people gallery and as a team\'s parents\' email list.',
    'admin-settings-license': 'The license visitors see, and whether they must accept it before downloading.',
    'admin-settings-privacy': 'The privacy notice in the footer, and a tool to find or remove everything held about one person.',
    'admin-settings-visitor-stats': 'Whether visits are recorded for Statistics, what is recorded, and for how long.',
    'admin-settings-email': 'The mail server the site sends through, and which emails it sends: alerts to you, and the new-photo emails readers and parents sign up for.',
    'admin-settings-sso': 'Let family and friends sign in with an account from your own sign-in provider (such as Keycloak). Signing in lets them comment, suggest captions and follow players, and lets you sign in as admin without the shared password.',
    'admin-settings-faces': 'Face search lets a parent find their own child\'s photos by her face. It is off until you turn it on, and the defaults are the strictest: only parents you link here, one child each, her face picked in photos already tagged with her, and the policy agreed first. Faces are found and compared on this server; nothing is sent anywhere. Turning it off deletes every face print.',
    'admin-settings-ai': 'The AI that reads jersey numbers to tag your players and writes a short description of each photo for search. Set up one or more providers; they are tried from the top.',
    'admin-settings-teams': 'Your teams, one card per team. Each team has seasons; each season has its own roster, jerseys, schedule link and parents\' email list. A gallery picks its team and season in its own settings.',
    'admin-settings-presets': 'Saved sets of gallery settings that a new gallery can start with.',
    'admin-settings-bursts': 'How the burst culler finds near-identical shots taken a moment apart, which shot it keeps, and whether it sets the rest aside by itself after a scan.',
    'admin-settings-library': 'Where photos come from, how often the library is checked for new ones, and how often the database is backed up.',
    'admin-settings-cache': 'The smaller copies (thumbnails and download sizes) the site makes of each photo. Clean up or rebuild them here.',
    'admin-setup': 'A short guided setup for a new site. Every step can be skipped and changed later in Settings.',
  };

  // The parent how-to, shown with help on above the home and gallery pages. It is the only note with a link in it.
  const HOWTO_PAGES = new Set(['home', 'gallery']);
  const HOWTO = '<b>New here? Three steps.</b> 1. In a game, tap your player\'s number in the Players row to see only her photos. ' +
    '2. Tap the heart on the ones you like (My likes lists them from every game). 3. Tap Select, pick photos, then Save to phone, ' +
    'or use Save all photos of her. <a href="/how-to">Read the parent how-to</a>';

  // Section titles and headings.
  const SECTIONS = {
    // gallery page and search
    'galleries': 'Galleries that match the search. Tap one to open it.',
    'photos': 'Single photos that match. Tap one to open it in its gallery.',
    'sections': 'Parts of a gallery (one game of a tournament, for example) that match.',
    // viewer details panel
    'description': 'A sentence or two about what is happening in the photo. Search finds photos by these words.',
    'players': 'Which of your team\'s players are in this photo. Tap a player to see all her photos.',
    'tags': 'Labels on this photo. Tap one to search for every photo with it.',
    'caption and alt text': 'The caption shows under the photo in the viewer. Alt text is read aloud by screen readers.',
    // admin overview
    'admin-overview:getting started': 'Steps that are left to set up the site. Hide this once you are done.',
    'admin-overview:storage': 'Whether the photo library and the app data folder can be reached, and how much disk space is left on each of them.',
    'admin-overview:galleries': 'Whether every gallery still finds its folder, which ones expire soon, and whether saved links still open.',
    'admin-overview:waiting for you': 'Guest uploads and caption suggestions that need your approval.',
    'admin-overview:email': 'Whether email alerts are set up and working.',
    'admin-overview:security': 'Wrong password attempts and how the site is reached from the internet.',
    'admin-overview:activity': 'Visits, automatic captions and update checks.',
    // admin galleries
    'new gallery from a library folder': 'Pick a folder from the photo library to turn it into a gallery. Folders that already belong to a gallery, and the subfolders inside them, are not listed. Pick the team for this gallery (it starts with none). Create & scan opens the new gallery\'s settings while its photos are scanned in the background.',
    // gallery settings
    'general': 'The gallery\'s name, address, dates, game, season, tags, videos, sections, photo order, layout, cover and folder.',
    'access sharing': 'Who can open the gallery: everyone, only people with the link, a password, or listed people. Share links let you hand out a link that can expire or run out.',
    'share links': 'Links that open this gallery without the password. Each can have a label, an end date and a download limit, and can be revoked on its own.',
    'email parents': 'Email the team\'s parents when this gallery is up, and invite people by email.',
    'downloads': 'Whether visitors can download photos or the whole gallery as a ZIP, and in which sizes and formats.',
    'watermark uploads': 'Put the site\'s watermark on photos, and let visitors upload their own photos to this gallery.',
    'favorites': 'Hearts on photos, whether like counts show, and the list of visitors who sent favorites.',
    'comments': 'Let visitors send you a message, and let signed-in visitors comment on photos.',
    'raw files': 'How RAW camera files are matched to edited photos, whether visitors can download them, and whether unedited RAW frames are hidden.',
    'bursts': 'Near-identical shots taken a moment apart. Keep the best one of each and hide the rest from visitors; your files are not touched.',
    'find bursts': 'Look through this gallery for bursts. The first time, every photo is measured for sharpness, which can take a little while.',
    'look again': 'Find the bursts again, for example after changing the burst settings.',
    'keep all': 'Keep every shot of this burst visible, and never set any of them aside automatically.',
    'bring back the set-aside photo': 'Show the photo that was set aside from a burst again.',
    'bring back all': 'Show every photo of this gallery that was set aside from a burst again.',
    'save this burst': 'Keep the shots marked Keep and hide the ones marked Set aside.',
    'set aside everything marked': 'Do every burst on this page at once: shots marked Set aside are hidden from visitors.',
    'admin-settings-bursts:burst culler': 'Turn the Bursts section on or off for every gallery.',
    'admin-settings-bursts:time between shots': 'The longest pause between two shots of the same burst.',
    'admin-settings-bursts:how alike': 'How close two shots must look to count as the same burst.',
    'admin-settings-bursts:keep': 'Which shot of each burst is suggested as the one to keep.',
    'admin-settings-bursts:shots to keep': 'How many shots of each burst stay visible.',
    'admin-settings-bursts:hearted photos': 'Photos parents hearted or commented on are never set aside.',
    'admin-settings-bursts:automatic': 'Set aside burst extras by itself after each scan, instead of waiting for you.',
    'save as preset': 'Save this gallery\'s settings so the next new gallery can start with them.',
    // statistics
    'activity per day': 'A bar for each day: views in blue, downloads in orange.',
    'top viewed photos': 'The photos opened most often in this period.',
    'top downloads': 'The photos downloaded most often in this period.',
    'countries': 'Where visits came from. Only known when the site is behind Cloudflare.',
    'what was downloaded': 'Downloads by size and format.',
    'recent activity': 'Every recorded action, newest first. Filter by kind with the menu.',
    'database backups': 'Snapshots of the database (galleries, settings, likes, comments; not the photos). Download one to keep it elsewhere, or restore one.',
    // settings
    'site name': 'The name in the header, on the home page and in the browser tab.',
    'admin password': 'Where the admin password comes from.',
    'appearance': 'The colours and style of the site, and whether visitors can pick their own.',
    'home page': 'How galleries are ordered on the home page, and how they are grouped into seasons.',
    'link previews and checks': 'Whether the server checks saved links and fetches previews of External links.',
    'new versions': 'Whether the site tells you about new versions.',
    'move to another server': 'Save the settings to a file, or load them from one, to move the site.',
    'license agreement': 'The license text and whether visitors must accept it before downloading.',
    'privacy notice': 'The privacy notice text shown in the footer.',
    'data about one person': 'Find everything held about one email address, to answer a request or delete it.',
    'visitor statistics': 'Whether and how visits are recorded.',
    'email alerts': 'Your mail server settings and which emails are sent.',
    'recent alerts': 'The last emails the site sent, and whether they went out.',
    'automatic tagging': 'The AI providers, in the order they are tried.',
    'admin-settings-ai:activity': 'What the AI has checked in the last day.',
    'admin-settings-ai:descriptions': 'Progress of the photo descriptions that search uses.',
    'add a team': 'Make a new team with its first season.',
    'gallery presets': 'The saved presets. Pick one when you make a new gallery.',
    'library and schedule': 'Where photos are read from and how often things run.',
    'thumbnail cache': 'The stored copies and what to do with them.',
    'caption suggestions': 'Suggestions waiting for you. Approve to apply, reject to drop.',
  };

  // Buttons, links, settings and other controls, by their on-screen text.
  const ITEMS = {
    // ---- header and footer
    'header:theme': 'Pick light, dark or another look for the site. Remembered in this browser.',
    'header:my likes': 'Every photo you hearted, in one place.',
    'header:my players': 'The players you follow, and a way to stop.',
    'header:find my child': 'Find photos of your child by her face.',
    'header:admin': 'The photographer\'s pages for managing the site.',
    'header:sign in': 'Sign in with your account to comment, follow players and suggest captions.',
    'header:sign out': 'Signs you out on this browser.',
    'footer:subscribe': 'Get an email when new galleries or photos are added. You confirm from the email first, and every email has a link to stop.',
    'footer:your email address': 'The address the new-photo emails go to.',
    'footer:how to': 'A short guide for parents: find your player, heart photos and save them to your phone.',
    'back to galleries': 'Back to the home page and its list of galleries.',
    'footer:license': 'The terms for using and sharing the photos.',
    'footer:privacy': 'What this site keeps about visitors, and how to ask about it.',
    'sheet:license agree': 'Downloads start once you tick that you agree to the license. Your answer is remembered in this browser.',

    // ---- home and search
    'search photos tags places': 'Type what you are looking for: a player\'s number or name, a place, a team, or what happens in the photo ("goal", "rain").',
    'search': 'Runs the search.',
    'filters': 'Narrow the search to a place, a month or a tag.',
    'from': 'Only galleries on or after this day.',
    'to': 'Only galleries on or before this day.',
    'place or month': 'A place name or a month, such as "Lakeside" or "May 2026".',
    'tag': 'Only photos with this tag.',
    'gallery card': 'A gallery: its cover, title, game, date and number of photos. Tap it to open it.',
    'show the galleries of one team': 'Show only one team\'s galleries. Tap the team again (or All teams) to see them all. The choice is remembered on this device.',
    'show one season': 'Show only the photos from one season.',

    // ---- gallery page
    'slideshow': 'Plays the curated (edited) photos full screen with a soft fade, over and over, and keeps the screen awake. In a gallery it plays every section, or only the player you picked. On the home page it plays that season of the team. Move the mouse or tap for the controls: pause, time per photo, shuffle, motion and close. Space pauses, the arrow keys step, Esc closes.',
    'team slideshow': 'Plays the curated photos of every game of this team, oldest game first, full screen. The game\'s name and score show in the corner as each game starts. Only public galleries are played. Good on a TV at the team party.',
    'select': 'Pick several photos to download or save together. Tap photos to tick them, then use the bar at the bottom.',
    'favorites': 'Show only the photos you hearted. Hearts are kept in this browser.',
    'most liked': 'Show the photos visitors hearted most first.',
    'download': 'Download photos: the whole gallery as a ZIP, or the photos you selected, in the size and format you choose.',
    'share': 'A link and QR code for this gallery, to send to others or show on your phone.',
    'message': 'Send the photographer a message. No account needed.',
    'upload photos': 'Add your own photos to this gallery. The photographer approves them before others see them.',
    'show photos of one player': 'Tap a player\'s number to see only her photos. Everyone shows them all again. The choice is remembered for this gallery. Under the chips, a link opens her own page with every photo of her in every game.',
    'curated': 'Curated shows only the edited photos. Turn it off to also see unedited RAW frames.',
    'search this gallery, like "header in the rain"': 'Find photos in this gallery by what is happening in them.',
    'your name': 'Optional. Lets the photographer know who sent these favorites.',
    'download favorites': 'Download every photo you hearted in this gallery at once.',
    'heart': 'Tap the heart on a photo to add it to your favorites.',
    'select all': 'Tick every photo in the gallery (or in the player you picked).',
    'save to phone': 'Save the selected photos into your phone\'s photo app.',
    'done': 'Leave selecting.',
    'gallery:clear': 'Untick every photo.',
    'gallery:tag': 'Add a tag to every selected photo at once.',
    'season schedule': 'The team\'s game schedule for this season, on the league or team site.',
    'gallery settings': 'Open this gallery\'s settings (only you see this).',
    'settings': 'Open this gallery\'s settings (only you see this).',
    'admin-status': 'Who can see this gallery. Only you see this.',
    'add or change tags': 'Add or change this gallery\'s tags. Visitors can search by them.',
    'gallery:open': 'Opens the gallery with this password.',
    'gallery:password': 'This gallery is protected. Type the password the photographer gave you, or use the share link you were sent.',

    // ---- photo viewer
    'viewer:close': 'Back to the gallery. Swipe down on a phone, or press Esc.',
    'viewer:previous': 'The photo before. Swipe right on a phone, or press the left arrow key.',
    'viewer:next': 'The next photo. Swipe left on a phone, or press the right arrow key. Pinch or double-tap to zoom in.',
    'viewer:favorite': 'Heart this photo. It goes into your favorites and My likes.',
    'viewer:favorited': 'You hearted this photo. Tap again to remove it.',
    'viewer:select': 'Tick this photo to download or save it with others.',
    'viewer:selected': 'This photo is ticked. Tap again to untick it.',
    'viewer:download': 'Download this photo in the size and format you choose.',
    'viewer:save': 'Save this photo straight into your phone\'s photo app.',
    'viewer:details': 'Show the description, players, tags and camera details beside the photo (under it on a phone).',
    'viewer:comments': 'Read and write comments on this photo.',
    'viewer:play': 'Start or stop the slideshow.',
    'viewer:slide time': 'How long each photo shows in the slideshow.',
    'viewer:fullscreen': 'Fill the whole screen with the viewer.',
    'viewer:gallery cover': 'This photo is the gallery\'s cover.',
    'viewer:set as gallery cover': 'Make this photo the gallery\'s cover on the home page.',
    'viewer:unlink raw': 'Detach the RAW file wrongly matched to this photo.',
    'viewer:turn comments off for this photo': 'Hide comments on this photo only.',
    'viewer:comments are off here: turn on': 'Comments are hidden on this photo. Tap to show them again.',
    'viewer:follow': 'Get an email when new photos of this player are added.',
    'viewer:check again': 'Send just this photo through automatic tagging again.',
    'viewer:let the ai write it': 'Clear the description and let the AI write a new one.',

    // ---- sheets
    'sheet:download': 'Starts the download with the choices above.',
    'sheet:close': 'Closes this panel.',
    'sheet:copy link': 'Copies the link so you can paste it into a message.',
    'sheet:copy a message': 'Copies a ready-made message with the link.',
    'sheet:format': 'PNG, WebP and TIFF keep every detail (lossless). The original is the camera\'s own file.',
    'sheet:size': 'The long edge in pixels. Bigger is sharper and a bigger file.',
    'sheet:include the raw files': 'Add the camera\'s RAW files, for editing in Lightroom or similar.',
    'sheet:save to phone': 'Saves the photos into your phone\'s photo app, a few at a time.',
    'sheet:download as a zip instead': 'One ZIP file with all the photos, for a computer.',
    'sheet:sizes and formats': 'Choose a size and format before downloading.',
    'sheet:send': 'Sends your message to the photographer.',
    'sheet:apply': 'Adds the tag to every selected photo.',
    'sheet:approve': 'Confirms the player is in the photo and adds the tag.',
    'sheet:reject': 'The suggestion is wrong; it is dropped.',
    'sheet:save': 'Saves the change.',
    'sheet:type a tag': 'Type a tag and press Enter. Pick one already in use from the list.',
    'sheet:your name': 'Optional, so the photographer knows who wrote.',
    'sheet:email or phone, if you want a reply': 'Optional, so the photographer can answer you.',
    'sheet:your message': 'What you want to tell the photographer.',

    // ---- comments
    'write a comment': 'Your comment, shown under your display name (never your email).',
    'post': 'Posts your comment.',
    'reply': 'Answer this comment.',
    'change name': 'Change the name shown with your comments.',
    'block this person': 'Stop this person from commenting anywhere on the site.',

    // ---- face search (parents)
    'faces:agree and continue': 'Starts face search. You need to tick the box above first.',
    'faces:face search policy': 'How face search works, who can use it, what is kept and for how long.',
    'faces:save her face': 'Keeps the faces you tapped as hers and shows her photos. Unless the site owner allows changes, only they can change it afterwards.',
    'faces:more photos': 'Shows older photos to pick her face in.',
    'faces:this is my child': 'Choose your child from the team list. Pick carefully: you may not be able to change it later.',
    'faces:pick her face again': 'Choose her face again, for example if the photos found are of someone else.',
    'faces:remove': 'Stop searching for this child. Her picked face is deleted.',
    // ---- face search (admin)
    'admin-settings-faces:face search is on': 'Turns face search on or off for the whole site. Off deletes every face print and every face a parent picked, as the policy promises.',
    'admin-settings-faces:who can use it': 'Only parents you link (strictest), anyone on a team season\'s parents\' email list (Teams page) for a player on that roster, or any visitor for a face they pick.',
    'admin-settings-faces:only signed-in visitors': 'Only people signed in with your sign-in provider can use it. Can be turned off only when any visitor may use it; then one browser counts as one sign-in.',
    'admin-settings-faces:children per sign-in': 'How many children one parent can search for. Also limits how many children you can link to one parent.',
    'admin-settings-faces:her face must be picked in a photo already tagged with her': 'A parent can only pick their child\'s face in photos where she is already tagged by number. This stops anyone picking another child.',
    'admin-settings-faces:parents can change the face or child they picked': 'Off: once a parent saves her face, only you can reset it (below). On: they can pick again or remove the child themselves.',
    'admin-settings-faces:parents must agree to the policy first': 'Parents read and agree to the policy before they start, and again each time you change its text.',
    'admin-settings-faces:how alike faces must be': 'Strict shows fewer photos of the wrong child but misses more of hers. Loose finds more, with more mistakes.',
    'admin-settings-faces:galleries to look at': 'Which galleries get face prints. Only galleries with a team keeps faces from other events out.',
    'admin-settings-faces:skip faces smaller than': 'Faces smaller than this (in a copy 1600 pixels across) are too small to tell children apart, so they are skipped.',
    'admin-settings-faces:keep a log of searches and picks': 'Keeps who agreed, picked a face or searched, and when, in the Log at the bottom. The newest 5000 lines are kept.',
    'admin-settings-faces:restore the default policy': 'Puts the original policy text back in the box. Press Save to keep it.',
    'admin-settings-faces:look at every photo again': 'Deletes the face prints and makes them again, for example after changing the smallest face size. Faces parents picked are kept.',
    'admin-settings-faces:link': 'Lets this email address use face search for this child. Use the address the parent signs in with.',
    'admin-settings-faces:unlink': 'Takes face search away from this parent for this child, and deletes the face they picked.',
    'admin-settings-faces:reset': 'Deletes the face this parent picked, so they pick it again.',
    'admin-settings-faces:parents': 'The parents allowed to use face search, each for one child (or more, if you allow it above).',
    'admin-settings-faces:children being searched for': 'Every child a parent searches for, and whether they picked her face yet.',
    'admin-settings-faces:log': 'Who agreed to the policy, picked a face or searched, and when.',
    // ---- player page and my players
    'share this page': 'Send this page to family with your phone\'s share menu.',
    'copy link': 'Copies the link to this page.',

    // ---- page looks (site, team, gallery)
    'site look': 'Colours, a background picture, fonts, corners, photo spacing and custom CSS for the whole site, on top of the theme. A team\'s look and a gallery\'s look win over it.',
    'page look': 'This team\'s own look on its galleries and player pages, over the site look. Every season shares it. A gallery can still have its own.',
    'admin-gallery:look': 'This gallery\'s own look, over the site\'s and its team\'s: a celebratory background for a tournament win, say. It has its own Save look button.',
    'background colour': 'The page colour. Text, cards and lines turn light or dark to suit it. Empty keeps the colour from the look under this one.',
    'background picture': 'A picture behind the page, under the photos. Fade covers it with the page colour so text stays easy to read.',
    'choose picture': 'Pick a picture from this computer or phone. It is shrunk and saved without its location.',
    'change picture': 'Pick another background picture.',
    'remove picture': 'No background picture on this look.',
    'fade': 'How much the page colour covers the picture: more fade, easier reading.',
    'header colour': 'The bar across the top. Its text turns black or white to suit.',
    'accent colour': 'Buttons, links and highlights. Made lighter or darker where needed so it reads well.',
    'font': 'The typeface for text. Only fonts phones and computers already have, so pages stay fast.',
    'heading font': 'The typeface for titles and headings.',
    'corners': 'How round cards, buttons and photos are.',
    'photo spacing': 'The gap between photos in the grid.',
    'custom css': 'Anything the choices above do not cover, as CSS. Loaded after them. Admin pages never use it; add ?nostyle to an address to see a page without it.',
    'save look': 'Visitors see this look from now on.',
    'undo changes': 'Back to the look as it was last saved.',
    'reset': 'Clears every choice and the custom CSS, so this look is the same as the one under it. Save look to keep that.',
    'phone': 'Preview at phone width.',
    'computer': 'Preview at full width.',
    'open the page': 'Opens the page in a new tab as visitors see it now (the saved look).',

    // ---- filled gaps (found with pgHelp.missing())
    'footer:version': 'The version of the photo site running here. The admin can click it to see what changed.',
    'photo card': 'A photo that matches. Tap it to open it in its gallery.',
    'search in': 'Search everything, or only galleries, sections or photos.',
    'cancel selection': 'Stop selecting and untick every photo.',
    'sheet:open qr to print': 'Opens the QR code on its own page, to print and hand out at the field.',
    'viewer:suggest a change': 'Suggest a better caption or description. The photographer approves it first.',
    'viewer:edit': 'Change the caption, alt text and description of this photo.',
    'viewer:players': 'Which of your team\'s players are in this photo.',
    'admin-login:admin password': 'The password from the container settings (ADMIN_PASSWORD).',
    'admin-comments:gallery': 'Only comments in this gallery.',
    'admin-comments:status': 'Only visible, hidden or deleted comments.',
    'restore': 'Put this backup back. Everything since it was taken is lost; the current database is backed up first.',
    'admin-gallery:add a tag': 'Add a tag to the whole gallery.',
    'automatic fall': 'Leave empty to go by the event date.',
    'admin-gallery:automatic': 'Leave empty to go by the event date.',
    'e g field springfield': 'Where it happened.',
    'opponent': 'Who your team played.',
    'game note': 'A short note such as League or Cup final.',
    'how the cover photo is used': 'Whether the cover is also one of the photos, only the cover, or a banner across the top.',
    'invited email addresses': 'One address per line.',
    'jersey worn this gallery': 'Which of the team\'s jerseys was worn, so the AI knows the shirt colours.',
    'team in this gallery': 'The team (and season) these photos are of.',
    'label': 'A name for the link, such as "Grandparents", so you know who has it.',
    'expires in days': 'The link stops working after this many days. Empty means never.',
    'max downloads': 'The link stops allowing downloads after this many. Empty means no limit.',
    'no password': 'The password visitors type to open a Protected gallery.',
    'admin-gallery:1080px': 'Sizes visitors can pick when downloading, by the long edge in pixels.',
    'admin-gallery:png': 'File types visitors can pick. All are lossless.',
    'allow viewers to download photos': 'Shows the Download and Save buttons to visitors.',
    'allow downloading the whole gallery as a zip': 'Lets visitors take the whole gallery (or a section) as one ZIP file.',
    'watermark photos shown in the gallery': 'Visitors see the watermark on screen.',
    'watermark sized downloads': 'Downloads carry the watermark. Originals and RAW files are then not offered.',
    'let visitors upload photos': 'Adds an Upload photos button. You approve uploads first.',
    'let visitors heart photos': 'Shows hearts on the photos.',
    'show how many people liked each photo': 'Shows the number of hearts and a Most liked button.',
    'let visitors send me a message': 'Adds a Message button. Messages arrive under Messages.',
    'let signed-in visitors comment on photos': 'Signed-in visitors can comment. Needs sign-in set up.',
    'signed-in visitors can suggest player tags': 'Parents can say who is in a photo. You approve their suggestions.',
    'let viewers download the raw file': 'Offers the camera\'s RAW file with each photo that has one.',
    'hide raw frames with no edited image until the viewer turns the filter off': 'Only edited photos show at first; visitors can turn the Curated filter off.',
    'open site settings': 'Change the watermark\'s look.',
    'email alerts': 'Set up email first, on the Email alerts page.',
    'automatic tagging': 'Set up the AI that reads jersey numbers.',
    'gallery presets': 'Manage saved presets.',
    'save as': 'Save as a new preset or update an existing one.',
    'preset name': 'A name for the preset, such as Saturday league.',
    'claude api key': 'Your Anthropic API key.',
    'openai api key': 'Your OpenAI API key.',
    'claude model': 'The Claude model to use.',
    'openai model': 'An OpenAI model that can see images.',
    'ollama address': 'Your Ollama server, such as http://192.168.1.10:11434.',
    'ollama model': 'A vision model installed on Ollama, such as qwen3-vl:8b-instruct.',
    'admin-settings-ai:photos': 'Confirms you accept that photos go to this company.',
    'i understand that photos often of children are sent to this company to be read': 'This provider only runs once this is ticked.',
    'admin-settings-ai:seconds': 'How long to wait for one photo.',
    'admin-settings-ai:sure or more': 'Suggestions at least this sure are approved without you. 0 means you approve every one.',
    'switched on': 'Use this provider.',
    'mail server port': 'The mail server\'s port, usually 587 or 465.',
    'a guest uploads photos that need approval': 'Email you when visitor uploads wait for approval.',
    'a share link is nearly or fully used up': 'Email you when a share link reaches its download limit.',
    'visitors have sent you messages': 'Email you when a visitor sends a message.',
    'a gallery expires within': 'Email you before a gallery closes.',
    'every wrong admin sign-in attempt': 'Email you on every wrong admin password.',
    'how often subscribers get email': 'Once a day or week is one email with everything new.',
    'subscribers get new galleries and photos': 'How often subscribers hear about new photos.',
    'new group name': 'A name such as Family or Team parents.',
    'every hours': 'How often a database backup is taken. 0 turns it off.',
    'every minutes': 'How often the library is checked for new files. Set in the container.',
    'daily and weekly backups': 'How many backups are kept; older ones are removed.',
    'acceptance log': 'Who accepted the license and when.',
    'admin-settings-privacy:email address': 'The address the person signed in or subscribed with.',
    'allow an http address': 'Only for a provider on your home network.',
    'how to set up keycloak for this site': 'Step by step setup of Keycloak for this site.',
    'filter tags': 'Show only tags containing these letters.',
    'new tag name': 'The name of the new tag.',
    'sort tags': 'Order the tags by name or use.',
    'admin-settings-teams:groups': 'Make the parents\' email group first, in Groups.',
    'admin-settings-teams:season': 'The season\'s name, such as Fall 2026. Galleries of this season are listed under it on the home page.',
    'admin-settings-teams:main': 'The team\'s main colour: buttons and highlights.',
    'admin-settings-teams:second': 'The second colour: the stripe under the header.',
    'no main colour': 'Clear the main colour.',
    'no second colour': 'Clear the second colour.',
    'admin-settings-teams:shirt': 'The shirt colour of this jersey.',
    'admin-settings-teams:numbers': 'The colour of the numbers on this jersey.',
    'admin-gallery:shirt': 'The shirt colour of this jersey.',
    'admin-gallery:numbers': 'The colour of the numbers on this jersey.',
    'parents can follow a player in every team gallery': 'Turn following on for every team gallery.',
    'parents\' email list': 'The group that gets the parents\' email.',
    'tag photos with the player\'s name': 'Off keeps children\'s names off the site.',
    'team card': 'One team. Tap it to open its logo, colours and seasons.',
    'season card': 'One season of the team. Tap it to change its roster, jerseys, schedule link and parents\' emails.',
    'group card': 'One group. Tap it to see and change who is in it.',
    'tell browsers apart with an anonymous id cookie': 'Separates people who share one internet connection.',
    'group galleries by season': 'How the home page groups galleries into seasons.',
    'order of galleries': 'How galleries are sorted.',
    // ---- admin: overview
    'log out': 'Signs you out of the admin pages.',
    'view site': 'Opens the site as visitors see it.',
    'hide this': 'Hides the getting started list. It comes back if something is left to do.',
    'copy diagnostics': 'Copies a report of these checks, with secrets removed, to paste into a bug report.',
    'refresh': 'Runs the checks again now. They also update every minute.',
    'open': 'Goes to the page where this can be changed.',
    'fix or review': 'Goes to the page where this can be fixed.',
    'getting started': 'The setup guide on GitHub.',
    'troubleshooting': 'Fixes for common problems, on GitHub.',
    'report a problem': 'Open an issue on GitHub. Copy diagnostics first and paste them in.',
    'help': 'Turns these help notes on and off. Your choice is remembered in this browser.',

    // ---- admin: galleries list
    'admin-galleries:view': 'Open the gallery as visitors see it (with your admin buttons added).',
    'admin-galleries:settings': 'Change this gallery: title, who can see it, downloads, players and more.',
    'all teams': 'Show galleries of every team, or pick one team to list only its galleries.',

    // ---- admin: gallery settings
    'all galleries': 'Back to the list of galleries.',
    'view gallery': 'Open this gallery as visitors see it.',
    'statistics': 'Views and downloads for this gallery.',
    'title': 'The gallery\'s name, shown at the top of the gallery, on its card and in emails.',
    'url name': 'The last part of the gallery\'s address. Changing it breaks links already shared.',
    'admin-gallery:description': 'Text shown under the title on the gallery page.',
    'event date': 'When the photos were taken. Sorts the home page and puts the gallery in a season.',
    'location': 'Where it happened. Shown on the gallery and found by search.',
    'game': 'Your team\'s opponent, the score and a note. Shown to parents with a Won/Lost badge.',
    'season': 'The season heading this gallery is listed under on the home page.',
    'admin-gallery:tags': 'Tags on the whole gallery, so search finds it.',
    'videos and links': 'Game film and other links shown with the photos.',
    'add link': 'Add a video or web link to the gallery.',
    'check links': 'Check now that every saved link still opens.',
    'refresh thumbnails and previews': 'Fetch YouTube thumbnails and link previews again.',
    'admin-gallery:sections': 'Split the gallery into parts by subfolder, such as one per tournament game.',
    'find subfolders': 'Add a section for each subfolder of the gallery\'s folder.',
    'refresh thumbnails': 'Fetch the YouTube thumbnails of this section\'s saved videos again, for example after changing a video\'s thumbnail on YouTube.',
    'photo order': 'How photos are sorted on the gallery page.',
    'reverse': 'Newest or Z to A first.',
    'layout': 'How photos are arranged: Rows, Squares, Columns or Big.',
    'cover image': 'The photo shown on the gallery\'s card and when its link is shared.',
    'choose cover': 'Pick the cover from the gallery\'s photos.',
    'library folder': 'The folder in the photo library that this gallery shows.',
    'rescan': 'Look for added, changed and removed photos.',
    'rescan folder now': 'Reads the folder again now instead of waiting for the next automatic scan.',
    'thumbnails': 'The small copies shown in the grid.',
    'generate missing': 'Builds only the thumbnails that do not exist yet.',
    'rebuild all': 'Builds every thumbnail again, for example after editing photos.',
    'delete': 'Remove the gallery from the site.',
    'delete gallery': 'Removes the gallery and its likes, tags and comments. The photo files on disk are not touched.',
    'visibility': 'Public is listed on the home page. Unlisted needs the link. Protected needs a password or share link. Specific people opens only for invited sign-ins.',
    'invited emails': 'The sign-in addresses that may open a Specific people gallery.',
    'invited groups': 'Groups whose members may open a Specific people gallery.',
    'password': 'The password visitors type to open a Protected gallery.',
    'admin-gallery:clear': 'Removes the end date, so the gallery stays open.',
    'admin-gallery:downloads': 'Let visitors download photos at all.',
    'auto-expire': 'The gallery closes for everyone but you after this time. Nothing is deleted.',
    'create link': 'Make a share link that opens this gallery without the password. It can expire or have a download limit.',
    'zip': 'Lets visitors download the whole gallery (or a section) as one ZIP file.',
    'sizes offered': 'The download sizes visitors can choose, by the photo\'s long edge.',
    'formats offered': 'The file types visitors can choose.',
    'on screen': 'Put the watermark on the photos shown in the gallery.',
    'guest uploads': 'Let visitors add their own photos. You approve them first.',
    'hearts': 'Let visitors heart photos.',
    'like counts': 'Show how many people hearted each photo.',
    'messages': 'Add a Message button to the gallery.',
    'admin-gallery:comments': 'Let signed-in visitors comment on photos.',
    'team': 'The team in these photos. Its roster is used to tag players.',
    'jerseys': 'The jersey worn in this gallery, so the AI knows which shirts are your team.',
    'new photos': 'Whether new photos are checked for players automatically.',
    'parents': 'Who gets the parents\' email for this gallery.',
    'follow a player': 'Whether parents can follow a player in this gallery and get emails about new photos of her.',
    'match raw to image by': 'How a RAW file is paired with its edited photo.',
    'raw downloads': 'Let visitors download the RAW file.',
    'curated filter': 'Hide RAW frames that have no edited photo yet.',
    'try on photos': 'Check a few photos first to see how well the AI reads your jerseys.',
    'check photos': 'Let the AI look for your players in every photo not checked yet. Suggestions wait for your review.',
    'start over': 'Remove every player tag and suggestion and check every photo again, for example after fixing the jersey.',
    'preset name, e.g. saturday league': 'A name for the preset, such as Saturday league.',
    'new galleries start with this': 'Make this the preset every new gallery starts with.',
    'save as preset': 'Saves these settings as a preset (or updates the one chosen).',
    'save changes': 'Saves every section of this page.',
    'save': 'Saves the settings in this box.',
    'email parents now': 'Sends the parents\' email now instead of waiting.',
    'send invitations': 'Emails the gallery\'s link to the addresses and groups chosen.',

    // ---- admin: statistics
    'tracking settings': 'Change what is recorded and for how long.',
    'overview': 'Totals and charts for the period.',
    'by visitor': 'Activity grouped by visitor IP address.',
    'visitors': 'Show only people.',
    'bots crawlers': 'Show only search engines and other robots.',
    'all': 'Show people and robots together.',
    'load more': 'Show older activity.',
    'back up now': 'Take a database snapshot now.',
    'restore from a file': 'Replace the database with a backup file. Everything since that backup is lost.',

    // ---- admin: comments and messages
    'all comments': 'Every comment on the site, with filters.',
    'comment log': 'Every change to comments: posted, edited, hidden, deleted.',
    'blocked people': 'People who can no longer comment. Unblock them here.',
    'newer': 'The page of newer comments.',
    'older': 'The page of older comments.',
    'unread only': 'Show only messages you have not read.',
    'mark all read': 'Marks every message as read.',

    // ---- admin: settings
    'default theme': 'The look new visitors see.',
    'let visitors choose their own theme': 'Adds a Theme menu to the header for visitors.',
    'order': 'How galleries are sorted on the home page and in the admin list.',
    'seasons': 'How the home page groups galleries into seasons.',
    'fetch titles and pictures for external links, and check that links still open': 'The server checks links once a day and fetches a title and picture for External links.',
    'tell me when a new version is available': 'Asks GitHub once a day for the newest version number. Nothing about your site is sent.',
    'export settings': 'Download the settings as a file. Passwords and secrets are left out.',
    'load settings from a file': 'Load settings saved with Export settings.',
    // watermark
    'type': 'Text, a PNG image (such as a logo), or None.',
    'text': 'The words of a text watermark.',
    'png image': 'A PNG logo with a clear background works best.',
    'upload png': 'Choose the PNG file to use.',
    'remove': 'Removes the uploaded PNG.',
    'position': 'Which corner (or the centre) the watermark goes in.',
    'opacity': 'How see-through it is.',
    'size': 'How wide it is, as a share of the photo\'s width.',
    // tags
    'create tag': 'Make a new tag with a colour.',
    'list': 'Show tags as a list.',
    'cloud': 'Show tags as a cloud, bigger when used more.',
    'rename': 'Rename this tag everywhere.',
    'color': 'Change the colour of this tag\'s chip.',
    'merge into': 'Move every use of this tag onto another tag, then remove this one.',
    'admin-settings-tags:search': 'Search the site for this tag.',
    'admin-settings-tags:delete': 'Removes the tag from every photo and gallery.',
    // groups
    'create group': 'Make a named list of email addresses.',
    // license and privacy
    'show the license': 'Links the license in the footer.',
    'require acceptance before downloading': 'Visitors tick an agree box before their first download.',
    'copyright holder': 'Your name, filled in where the text says {holder}.',
    'contact for permissions': 'Filled in where the text says {contact}.',
    'reset text to default': 'Put back the default license text.',
    'preview': 'See the page as visitors will.',
    'show the privacy notice in the footer': 'Links the privacy notice in the footer.',
    'contact for data requests': 'Where visitors write to ask about their data.',
    'restore the default text': 'Put back the default privacy text.',
    'look up': 'Find everything held about this email address, with a button to delete it.',
    // visitor tracking
    'record visitor activity': 'Records views and downloads for Statistics.',
    'also record my own visits while signed in as admin': 'Useful for testing; otherwise your own visits are left out.',
    'keep records for': 'Older records are deleted. 0 keeps them forever.',
    'open statistics': 'Go to the Statistics page.',
    'delete all records': 'Deletes every recorded visit.',
    // email
    'send email alerts': 'Turns all email from the site on or off.',
    'email provider': 'Fills in the mail server settings for common providers.',
    'mail server': 'The address and port of the mail server.',
    'use a secure connection': 'Encrypts the connection to the mail server.',
    'user name': 'The account the site signs in to the mail server with.',
    'send from': 'The address emails come from.',
    'send alerts to': 'Your address, for alerts.',
    'site address for links': 'The address people use to reach the site, so links in emails work.',
    'let readers subscribe to emails about new galleries and photos': 'Adds a Subscribe box to the footer.',
    'weekly visitor summary': 'A short weekly email with the visit numbers.',
    'send test email': 'Sends a test email to check the settings.',
    // sso
    'copy': 'Copies the value to paste into your provider.',
    'offer sign-in to visitors': 'Shows Sign in in the header.',
    'provider address': 'Your provider\'s address, such as https://auth.example.com/realms/gallery.',
    'client id': 'The client\'s name in your provider.',
    'client secret': 'The secret from the client\'s Credentials tab.',
    'admin role': 'People with this role are admins.',
    'hide the admin password form': 'Admins then sign in only through the provider.',
    'check the connection': 'Checks that the site can reach your provider.',
    'test sign-in': 'Try signing in through your provider and see what it sends.',
    // ai
    'use it': 'Turn this provider on or off.',
    'address': 'The address of your Ollama server, such as http://192.168.1.10:11434.',
    'model': 'The model this provider uses.',
    'timeout per photo': 'How long to wait for one photo before giving up on it.',
    'api key': 'The key from the provider\'s website. Billed per photo.',
    'test': 'Sends one test photo to check this provider works.',
    'try earlier': 'Ask this provider before the one above.',
    'try later': 'Ask this provider after the one below.',
    'approve automatically': 'Add tags without your review when the AI is this sure. 0 means you review every one.',
    'check new photos automatically': 'Check photos for players as soon as they are added.',
    'describe each photo so parents can search for it': 'The AI writes a sentence about each photo, so search finds "goal" or "rain".',
    'descriptions': 'Whether the AI writes a description of each photo for search.',
    // teams
    'admin-settings-teams:follow a player': 'Signed-in parents can follow a player and get an email when new photos of her are added.',
    'name': 'The team name, used in tags.',
    'roster': 'The players: jersey number and, if you like, a name.',
    'schedule link': 'The address of this season\'s schedule. Galleries of the season get a Season schedule button.',
    'names in tags': 'Whether tags show the player\'s name or only the number.',
    'parents\' emails': 'The group that gets an email when a gallery of this season is up.',
    'logo and colours': 'The team\'s logo and colours, used on its galleries.',
    'choose logo': 'Upload the team\'s logo.',
    'remove logo': 'Removes the logo.',
    'save colours': 'Saves the logo colours.',
    'add jersey': 'Add another jersey (home, away, a special one).',
    'remove this jersey': 'Removes this jersey.',
    'add player': 'Add a row for another player.',
    'remove this player': 'Removes this player from the roster.',
    'page': 'Her photo page: see the link, turn it off or make a new link.',
    'delete team': 'Removes this team season. Galleries stay but lose their team.',
    'new season': 'The name of the next season, such as Spring 2027.',
    'start season': 'Make the new season, starting with this season\'s roster and jerseys.',
    'add team': 'Make the team.',
    'use on every page': 'Use this team\'s look on the home page and search too.',
    // library and cache
    'look for new photos': 'How often the library is checked for new files.',
    'back up the database': 'How often a database backup is taken.',
    'keep': 'How many backups are kept.',
    'clean up stale files': 'Deletes copies no photo uses any more.',
    'generate missing thumbnails': 'Builds only the copies that are missing.',
    'rebuild all thumbnails': 'Builds every copy again.',
    // setup guide
    'skip the guide': 'Leave the guide. You can come back from the menu.',
    'next': 'Save this step and go on.',
    'sign in': 'Sign in with the admin password.',
  };

  // Things with no useful text of their own, found by their place on the page instead.
  const RULES = [
    ['a.card', 'gallery card'],
    ['.tile-fav', 'heart'],
    ['.admin-status', 'admin-status'],
    ['.tag-line', 'add or change tags'],
    ['.license-agree', 'license agree'],
    ['#foot a[href="/license"]', 'license'],
    ['#foot a[href="/privacy"]', 'privacy'],
    ['#foot .foot-info > :last-child', 'version'],
    ['a.photo-card', 'photo card'],
    ['details.team-card > summary', 'team card'],
    ['details.season-card > summary', 'season card'],
    ['details.group-card:not(.team-card):not(.season-card) > summary', 'group card'],
  ];

  // Where a note is put when a control's own place would land it somewhere awkward: [found anchor, put after this].
  const REDIRECT = [
    ['#lightbox .lb-main', '#lightbox .lb-actions'],
    ['#lightbox .lb-top', '#lightbox .lb-actions'],
  ];

  // ---------------------------------------------------------------- engine
  // the tables are looked up by normalized text, so a key may be written with its commas and dots
  const normTable = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => {
    const i = k.indexOf(':'), scoped = i > 0 && !/\s/.test(k.slice(0, i));
    return [scoped ? k.slice(0, i) + ':' + norm(k.slice(i + 1)) : norm(k), v];
  }));
  const T = { SECTIONS: normTable(SECTIONS), ITEMS: normTable(ITEMS) };
  const SKIP = '.help-note, .admin-nav, a.brand, .info-table, .info-version, a.photo-card';
  const CONTROLS = 'button, a[href], label, summary:not(details.section > summary):not(.info-sec > summary), select[aria-label], select[title], input[placeholder]:not(label input), textarea[placeholder]:not(label textarea), [role=group][aria-label]';
  const HEADINGS = 'h2, h3, .section-title, .info-sec > summary';

  function pageId() {
    const p = location.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    if (!p.length) return 'home';
    if (p[0] === 'g') return 'gallery';
    if (p[0] !== 'admin') return p[0];
    if (!document.querySelector('.admin-shell')) return 'admin-login';
    if (!p[1]) return 'admin-overview';
    if (p[1] === 'galleries') return p[2] ? 'admin-gallery' : 'admin-galleries';
    if (p[1] === 'settings') return 'admin-settings' + (p[2] ? '-' + p[2] : '');
    return 'admin-' + p[1];
  }

  // The words on a control, without the text of menus or boxes inside it.
  function ownText(el) {
    let s = '';
    const walk = (n) => {
      for (const c of n.childNodes) {
        if (c.nodeType === 3) s += c.nodeValue + ' ';
        else if (c.nodeType === 1 && !/^(SELECT|TEXTAREA|OPTION|INPUT)$/.test(c.tagName) && !c.classList.contains('help-note')) walk(c);
      }
    };
    walk(el);
    return s;
  }
  function keysOf(el) {
    const out = [];
    for (const v of [ownText(el), el.getAttribute('aria-label'), el.getAttribute('title'), el.getAttribute('placeholder')]) {
      const k = norm(v); if (k && k.length <= 90) out.push(k);
    }
    return out;
  }
  // Exact text first; then a longer label that starts with a known one ("Keep records for 30 days" finds "keep records for").
  function lookup(table, keys, scopes) {
    for (const k of keys) for (const s of scopes) { const t = table[s ? s + ':' + k : k]; if (t) return [k, t]; }
    for (const k of keys) {
      const w = k.split(' ');
      for (let n = w.length - 1; n >= 2; n--) {
        const short = w.slice(0, n).join(' '); if (short.length < 10) break;
        for (const s of scopes) { const t = table[s ? s + ':' + short : short]; if (t) return [short, t]; }
      }
    }
    return null;
  }
  // on screen: not hidden, and not inside a folded section (Chrome keeps a layout box for folded content)
  const visible = (el) => {
    if (!el.getClientRects().length) return false;
    if (el.checkVisibility && !el.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true })) return false;
    for (let d = el.closest('details:not([open])'); d; d = d.parentElement && d.parentElement.closest('details:not([open])')) {
      const sum = [...d.children].find(c => c.tagName === 'SUMMARY');
      if (!sum || !sum.contains(el)) return false;
    }
    return true;
  };
  function rowish(el) {
    if (/^(LABEL|BUTTON|A|SUMMARY|SPAN|B|P|LI|NAV)$/.test(el.tagName)) return true;
    const cs = getComputedStyle(el);
    if (cs.display.startsWith('inline')) return true;
    if (cs.display === 'flex') return !cs.flexDirection.startsWith('column');
    if (cs.display === 'grid') return true;
    // a block that only holds a line of links or buttons, like the footer's: the note goes under the whole line
    return el.children.length > 1 && [...el.children].every(c => c.classList.contains('help-note') || getComputedStyle(c).display.startsWith('inline'));
  }
  // One of several look-alike items in a list (a photo tile, a gallery card, a roster row): siblings of the same kind.
  const NOT_ITEMS = 'details.section, .panel, .section-body, .field, main, .admin-main, .admin-shell, #app, #lightbox';
  function listItem(el, root) {
    let found = null;
    const sig = ownText(el).replace(/\s+/g, ' ').trim();
    const same = (s) => sig ? s.textContent.replace(/\s+/g, ' ').includes(sig) : !!s.querySelector(el.tagName + (el.className ? '.' + el.className.trim().split(/\s+/).map(CSS.escape).join('.') : ''));
    for (let a = el; a && a !== root && a.parentElement; a = a.parentElement) {
      if (a.matches(NOT_ITEMS)) continue;
      const sib = a.parentElement.children;
      if (sib.length < 2) continue;
      let n = 0;
      for (const s of sib) if (s.tagName === a.tagName && s.className === a.className && !s.classList.contains('help-note') && (s === a || same(s))) n++;
      if (n >= 2 && (a.className || /^(LI|TR|A)$/.test(a.tagName))) found = a;
    }
    return found;
  }
  function anchorFor(el, root) {
    let a = el, mode = 'after';
    const item = listItem(el, root);
    if (item) { a = item.parentElement; mode = 'before'; }
    while (a.parentElement && a.parentElement !== root && a !== root && rowish(a.parentElement)) { a = a.parentElement; mode = 'after'; }
    if (a.parentElement === root && rowish(root)) { a = root; mode = 'after'; }   // a bar like the header: the note goes under it
    if (a.matches('.savebar')) mode = 'before';
    for (const [from, to] of REDIRECT) if (a.matches(from)) { const t = root.querySelector(to); if (t) { a = t; mode = 'after'; } }
    return [a, mode];
  }

  function areaOf(root) {
    if (root.id === 'top') return 'header';
    if (root.id === 'foot') return 'footer';
    if (root.id === 'lightbox') return 'viewer';
    if (root.classList.contains('sheet-backdrop')) return 'sheet';
    return '';
  }

  let observer = null, queued = false, running = false;
  const missing = new Set();   // controls on screen with no help text, for finding gaps (pgHelp.missing() in the console)
  const notes = () => document.querySelectorAll('.help-note');

  function pass() {
    queued = false;
    if (!document.documentElement.classList.contains('help-on')) return;
    running = true;
    if (observer) observer.disconnect();
    try {
      const page = pageId();
      missing.clear();
      const plan = new Map();   // anchor element -> { before: [...], after: [...] }
      const put = (anchor, mode, line) => {
        let p = plan.get(anchor); if (!p) plan.set(anchor, p = { before: [], after: [], prepend: [] });
        if (!p[mode].some(l => l.text === line.text)) p[mode].push(line);
      };
      // the page intro sits under the page's main heading
      const app = document.getElementById('app');
      const intro = PAGES[page];
      if (app && intro) {
        const main = app.querySelector('.admin-main') || app;
        const h1 = main.querySelector('h1');
        if (h1 && visible(h1)) { const [a] = anchorFor(h1, main); put(a, 'after', { text: intro, page: true }); }
        else put(main, 'prepend', { text: intro, page: true });
      }
      // the parent how-to in three steps, with a link to the full guide, on the pages parents start from
      if (app && HOWTO_PAGES.has(page)) {
        const main = app.querySelector('h1');
        const line = { html: HOWTO, page: true, text: HOWTO };
        if (main && visible(main)) { const [a] = anchorFor(main, app); put(a, 'after', line); } else put(app, 'prepend', line);
      }
      const roots = [...document.querySelectorAll('#top, #app, #foot, #lightbox:not(.hidden), .sheet-backdrop')];
      for (const root of roots) {
        const area = areaOf(root), scopes = [page, area, ''].filter((s, i) => s || i === 2);
        const shown = new Set();
        const add = (el, key, text, label, heading) => {
          if (shown.has(key)) return;
          shown.add(key);
          let a, mode;
          if (heading && el.matches('.section-title')) { a = el.closest('summary'); mode = 'after'; }
          else if (!heading && el.matches('details > summary')) { a = el.parentElement; mode = 'before'; }
          else if (heading && el.matches('summary')) { a = el; mode = 'after'; }
          else [a, mode] = anchorFor(el, root);
          put(a, mode, { text, label: heading ? '' : label });
        };
        for (const el of root.querySelectorAll(HEADINGS)) {
          if (el.closest(SKIP) || !visible(el)) continue;
          const hit = lookup(T.SECTIONS, keysOf(el), scopes);
          if (hit) add(el, 'h:' + hit[0], hit[1], '', true);
        }
        for (const [sel, key] of RULES) {
          for (const el of root.querySelectorAll(sel)) {
            if (el.closest(SKIP) || !visible(el)) continue;
            const hit = lookup(T.ITEMS, [norm(key)], scopes);
            if (hit) add(el, 'r:' + key, hit[1], '', false);
            break;
          }
        }
        for (const el of root.querySelectorAll(CONTROLS)) {
          if (el.closest(SKIP) || !visible(el) || el.closest('a.card')) continue;
          const keys = keysOf(el);
          if (!keys.length) continue;
          const hit = lookup(T.ITEMS, keys, scopes);
          if (!hit) { missing.add((area || page) + ': ' + keys[0]); continue; }
          const own = norm(ownText(el)) ? ownText(el).replace(/\s+/g, ' ').trim() : '';
          const label = el.matches('.field > label, [role=group]') ? '' : (own || el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('placeholder') || '');
          add(el, 'i:' + hit[0], hit[1], label.replace(/\s*\(\d+\)\s*$/, '').replace(/[…]|\.\.\.$/g, '').trim(), false);
        }
      }
      // replace the notes on the page with the new ones, keeping the ones that did not change
      const keep = new Set();
      for (const [anchor, p] of plan) {
        for (const mode of ['before', 'after', 'prepend']) {
          const lines = p[mode]; if (!lines || !lines.length) continue;
          const html = lines.map(l => l.html || ((l.label && lines.length > 1 ? '<b>' + esc(l.label) + '</b> ' : '') + esc(l.text))).join('<br>');
          const where = mode === 'before' ? anchor.previousElementSibling : mode === 'after' ? anchor.nextElementSibling : anchor.firstElementChild;
          if (where && where.classList.contains('help-note') && where._html === html) { keep.add(where); continue; }
          const n = document.createElement('div');
          n.className = 'help-note' + (lines.some(l => l.page) ? ' help-page' : '');
          n.setAttribute('role', 'note');
          n.innerHTML = html; n._html = html;
          if (mode === 'before') anchor.before(n); else if (mode === 'after') anchor.after(n); else anchor.prepend(n);
          keep.add(n);
        }
      }
      for (const n of notes()) if (!keep.has(n)) n.remove();
    } finally {
      running = false;
      if (observer) observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'hidden', 'open'] });
    }
  }
  const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function queue() { if (!queued && !running) { queued = true; requestAnimationFrame(pass); } }

  window.pgHelp = {
    start() {
      if (!observer) {
        observer = new MutationObserver((list) => { if (list.some(m => !(m.target.classList && m.target.classList.contains('help-note')))) queue(); });
        addEventListener('popstate', queue); addEventListener('resize', queue);
        document.addEventListener('toggle', queue, true);
      }
      queue();
    },
    stop() {
      if (observer) { observer.disconnect(); observer = null; }
      removeEventListener('popstate', queue); removeEventListener('resize', queue);
      document.removeEventListener('toggle', queue, true);
      for (const n of notes()) n.remove();
    },
    pageId,
    missing: () => [...missing],
  };
})();
