'use strict';
// DOM append/prepend/replaceChildren print null as the word "null"; skip empty slots instead (`cond ? node : null` is used everywhere).
for (const m of ['append', 'prepend', 'replaceChildren']) {
  for (const proto of [Element.prototype, DocumentFragment.prototype]) {
    const orig = proto[m];
    proto[m] = function (...kids) { return orig.apply(this, kids.filter(k => k !== null && k !== undefined && k !== false)); };
  }
}
// ---------- helpers ----------
const $ = (s) => document.querySelector(s);
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'checked' || k === 'value' || k === 'disabled' || k === 'selected') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(kid));
  return el;
}
async function api(path, opts = {}) {
  const init = { method: opts.method || 'GET', headers: { 'X-Requested-With': 'pg' }, credentials: 'same-origin' };
  if (opts.body !== undefined) { init.body = JSON.stringify(opts.body); init.headers['Content-Type'] = 'application/json'; }
  if (opts.form) init.body = opts.form;
  const r = await fetch(path, init);
  let data = null;
  const ct = r.headers.get('content-type') || '';
  if (ct.includes('json')) data = await r.json().catch(() => null);
  else if (r.status !== 204) data = await r.text().catch(() => null);
  return { ok: r.ok, status: r.status, data };
}
let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), 3500);
}
const fmtBytes = (n) => n <= 0 ? '0 KB' : n >= 1073741824 ? (n / 1073741824).toFixed(2) + ' GB' : n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const fmtLabels = { png: 'PNG (lossless)', webp: 'WebP (lossless)', tif: 'TIFF (lossless)' };
let site = { title: 'Photos', sizes: [], formats: [] };
let me = null, signinFailed = false;
const themeKey = 'pg-theme';
// The theme the visitor sees: their own pick (when the site allows it and it still exists), else the site default.
function currentTheme() {
  const t = site.theme || {}; let c = t.default || 'auto';
  if (t.allowChoice) { try { const s = localStorage.getItem(themeKey); if (s && (t.themes || []).some(x => x.id === s)) c = s; } catch { } }
  return c;
}
function applyTheme() {
  const c = currentTheme(), root = document.documentElement;
  if (c === 'auto') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', c);
  if (typeof paintLook === 'function') paintLook();
}
// Signed-in people (those with an account id) also keep the pick on the server, so it follows them to every device.
const hasAccountPrefs = () => !!(me && me.preferences);
function saveTheme(id) {
  if (!hasAccountPrefs()) return;
  me.preferences.theme = id;
  api('/api/me/preferences', { method: 'PUT', body: { theme: id } }).then(r => { if (!r.ok) toast('Could not save your theme to your account'); });
}
// On load: the account's saved theme wins over this browser's; if the account has none yet, this browser's pick is saved to it.
function syncAccountTheme() {
  const t = site.theme || {};
  if (!hasAccountPrefs() || !t.allowChoice) return;
  const known = (id) => (t.themes || []).some(x => x.id === id);
  const saved = me.preferences.theme;
  if (saved && known(saved)) { try { localStorage.setItem(themeKey, saved); } catch { } return; }
  let local = null; try { local = localStorage.getItem(themeKey); } catch { }
  if (local && known(local)) saveTheme(local);
}
function themePicker() {
  const t = site.theme;
  if (!t || !t.allowChoice || !(t.themes || []).length) return null;
  const sel = h('select', { class: 'theme-pick', 'aria-label': 'Theme', title: 'Theme' }, t.themes.map(x => h('option', { value: x.id, text: x.label, selected: x.id === currentTheme() })));
  sel.addEventListener('change', () => {
    try { localStorage.setItem(themeKey, sel.value); } catch { }
    applyTheme();
    saveTheme(sel.value);
  });
  return sel;
}
// ---------- team look ----------
// A team's logo and colours (Settings, Teams) dress the page: its galleries wear them, and one team can lend them to every
// other page (site.siteTeam). The main colour becomes the accent (buttons, links, highlights), nudged lighter or darker
// until it reads well on the theme's background; the second colour is a stripe under the header. The High contrast theme
// keeps its own colours, for the people who chose it to see better.
let pageTeam;   // the look of the team the current page belongs to; undefined means "not set by this page"
const lookNow = () => pageTeam || site.siteTeam || null;
function setTeamLook(look) { pageTeam = look && (look.logo || look.main || look.second) ? look : null; paintLook(); }
function hexRgb(s) {
  s = String(s || '').trim();
  let m = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(s);
  if (m) return m.slice(1).map(x => parseInt(x + x, 16));
  m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(s);
  if (m) return m.slice(1).map(x => parseInt(x, 16));
  m = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(s);
  return m ? m.slice(1).map(Number) : null;
}
const rgbHex = (c) => '#' + c.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
function luminance(c) { const [r, g, b] = c.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; }
function contrast(a, b) { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
// the team colour, moved toward white on a dark background (or black on a light one) until it stands out at least 3:1
function readableOn(color, bg) {
  const towards = luminance(bg) < 0.4 ? [255, 255, 255] : [0, 0, 0];
  let c = color;
  for (let i = 1; i <= 10 && contrast(c, bg) < 3; i++) c = color.map((v, k) => v + (towards[k] - v) * i / 10);
  return c;
}
function paintLook() {
  const look = lookNow(), root = document.documentElement;
  for (const v of ['--accent', '--accent-fg', '--team-2']) root.style.removeProperty(v);
  root.classList.toggle('team-look', !!look);
  const top = $('#top');
  if (top) top.classList.toggle('team-stripe', !!(look && (look.second || look.main)));
  const brandLogo = top && top.querySelector('.brand-logo');
  if (brandLogo) { if (look && look.logo) { brandLogo.src = look.logo; brandLogo.alt = look.name + ' logo'; brandLogo.hidden = false; } else { brandLogo.hidden = true; brandLogo.removeAttribute('src'); } }
  // the site's own team logo is the browser tab icon too
  const icon = site.siteTeam && site.siteTeam.logo;
  let link = document.querySelector('link[rel="icon"][data-team]');
  if (icon) { if (!link) { link = h('link', { rel: 'icon', type: 'image/png', 'data-team': '1' }); document.head.append(link); } if (link.getAttribute('href') !== icon) link.setAttribute('href', icon); }
  else if (link) link.remove();
  if (!look || root.getAttribute('data-theme') === 'contrast') return;
  const bg = hexRgb(getComputedStyle(root).getPropertyValue('--bg')) || [255, 255, 255];
  const main = hexRgb(look.main), second = hexRgb(look.second);
  if (main) {
    const a = readableOn(main, bg);
    root.style.setProperty('--accent', rgbHex(a));
    root.style.setProperty('--accent-fg', contrast(a, [255, 255, 255]) >= contrast(a, [0, 0, 0]) ? '#ffffff' : '#000000');
  }
  if (second || main) root.style.setProperty('--team-2', rgbHex(second || main));
}
// a device switching between light and dark changes the background under "Auto", so the accent is worked out again
try { matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => paintLook()); } catch { }
// after a team's look changes: the site's own team look may have changed too
async function refreshSite() {
  const r = await api('/api/site');
  if (r.ok) { site.siteTeam = r.data.siteTeam; paintLook(); }
}
// a small round logo (or a dot in the team colour) for chips and cards
function teamBadge(t, cls) {
  if (!t) return null;
  if (t.logo) return h('img', { class: cls || 'team-badge', src: t.logo, alt: '', loading: 'lazy' });
  if (!t.main) return null;
  const dot = h('span', { class: (cls || 'team-badge') + ' team-dot', 'aria-hidden': 'true' });
  dot.style.background = t.second ? `linear-gradient(135deg, ${t.main} 50%, ${t.second} 50%)` : t.main;
  return dot;
}

let license = { enabled: false, require: false };
// Acceptance is recorded on the server (against the account, or the browser's visitor id); the server reports whether this visitor has accepted the current wording.
async function recordLicenseAcceptance() {
  const r = await api('/api/license/accept', { method: 'POST', body: { version: license.version } });
  if (r.ok) { license.accepted = true; return true; }
  toast(r.status === 409 ? 'The license has changed. Reload the page to read it.' : 'Could not record your agreement. Try again.');
  return false;
}
// Tag colours. A tag the admin has not coloured gets one picked from its name, so every tag has a colour and a tag keeps the same one everywhere.
const tagPalette = ['#e5484d', '#f76b15', '#e0a000', '#30a46c', '#12a594', '#0091ff', '#3e63dd', '#8e4ec6', '#d6409f', '#6e7b8b'];
let tagColorMap = {};   // lower-case tag name -> colour the admin chose
// Whether a photo carries this tag (names compare in any case, as on the server).
function hasTag(p, tag) { const t = String(tag).toLowerCase(); return (p.tags || []).some(x => x.toLowerCase() === t); }
// Word search, the same rules as TextSearch on the server: every word that matters, each at the start of a word, in any
// field and any order ("header in the rain" finds "Emma (#10) wins a header as rain pours down"). Small words are left out.
const SMALL_WORDS = new Set('a an the in on at of with and or is are to for by from into her his their its photo photos picture pictures pic pics'.split(' '));
function searchWords(q) {
  return [...new Set(String(q || '').toLowerCase().split(/[^\p{L}\p{N}#]+/u).filter(w => w.replace(/#/g, '') && !SMALL_WORDS.has(w)))].slice(0, 12);
}
function wordsMatch(words, fields) {
  if (!words.length) return true;
  const text = fields.filter(Boolean).join(' \n ').toLowerCase();
  const starts = (w) => new RegExp('(?<![\\p{L}\\p{N}])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'u').test(text);
  return words.every(w => starts(w) || (w.length > 3 && w.endsWith('s') && starts(w.slice(0, -1))));
}
function learnTagColors(map) { if (map && typeof map === 'object') Object.assign(tagColorMap, map); }
function tagColor(name) {
  const key = String(name).toLowerCase();
  if (tagColorMap[key]) return tagColorMap[key];
  let n = 0; for (const c of key) n = (n * 31 + c.charCodeAt(0)) >>> 0;
  return tagPalette[n % tagPalette.length];
}
// A coloured #label. The colour tints the background and border; the text stays the theme's own colour so it is always readable.
function tagPill(name, extra) {
  const el = h('span', { class: 'tag-pill' + (extra ? ' ' + extra : ''), text: '#' + name });
  el.style.setProperty('--tag-c', tagColor(name));
  return el;
}
// A row of tag pills. With `edit` ({ title, url, onSaved }) the admin also gets a + that opens a small editor, so tags can be added
// right where they are shown: on a gallery card, a search result, the gallery page, the photo viewer. url is the PUT endpoint that replaces the tags.
function tagLine(names, edit) {
  const canEdit = !!(edit && ((me && me.admin) || (G && G.admin)));
  const hide = (edit && edit.hide) || (() => false);   // tags shown elsewhere (players); kept on save, never dropped
  let all = [...(names || [])];
  let current = all.filter(n => !hide(n));
  if (!current.length && !canEdit) return null;
  const el = h('div', { class: 'tag-line' });
  // replaceChildren turns a null into the text "null", so the button is only passed when there is one
  const draw = () => el.replaceChildren(...current.map(n => tagPill(n)), ...(canEdit ? [h('button', {
    type: 'button', class: 'tag-add-btn', text: current.length ? '+' : '+ Tag', title: 'Add or change tags', 'aria-label': 'Add or change tags',
    // the + often sits inside a card that is a link, so it must not follow it
    onclick: (e) => {
      e.preventDefault(); e.stopPropagation();
      tagEditSheet(edit.title, current, edit.gallery, async (list) => {
        const r = await api(edit.url, { method: 'PUT', body: { names: [...list, ...all.filter(hide)] } });
        if (!r.ok || !Array.isArray(r.data)) return false;
        all = r.data; current = all.filter(n => !hide(n)); draw(); if (edit.onSaved) edit.onSaved(r.data);
        return true;
      });
    } })] : []));
  draw();
  return el;
}
const galleryTagEdit = (g) => g && g.id != null ? { title: 'Tags for ' + g.title, url: `/api/admin/galleries/${g.id}/tags`, gallery: g.id, onSaved: (t) => { g.tags = t; } } : null;
const photoTagEdit = (p) => ({ title: 'Tags for ' + (p.name || 'this photo'), url: `/api/admin/photos/${p.id}/tags`, gallery: p.galleryId ?? (G && G.photos && G.photos.includes(p) ? G.id : undefined), onSaved: (t) => { p.tags = t; } });

// Admin: a small editor for one gallery's or photo's tags. save(names) returns true when it worked.
function tagEditSheet(title, names, gallery, save) {
  closeSheet();
  const editor = tagEditor(names, null, { open: true, gallery });
  const msg = h('span', { class: 'muted' });
  const submit = async () => {
    if (!await save(editor.names())) { msg.textContent = 'Could not save. Try again.'; return; }
    closeSheet(); toast('Tags saved');
  };
  const sheet = h('div', { id: 'sheet', class: 'sheet-backdrop', onclick: (e) => { if (e.target.id === 'sheet') closeSheet(); } },
    h('div', { class: 'sheet', role: 'dialog', 'aria-label': 'Edit tags' },
      h('div', { class: 'sheet-grab' }), h('h3', { text: title }),
      h('div', { class: 'sheet-field' }, h('span', { text: 'Tags' }), editor),
      h('p', { class: 'muted', text: 'Type a tag and press Enter, or click a suggestion. Click x on a tag to remove it.' }), msg,
      h('div', { class: 'row sheet-actions' }, h('button', { class: 'primary', text: 'Save', onclick: submit }), h('button', { text: 'Close', onclick: closeSheet }))));
  sheet._key = (e) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); closeSheet(); } };
  document.addEventListener('keydown', sheet._key, true);
  document.body.append(sheet);
}
const fmtDate = (s) => s ? new Date(/Z$|[+-]\d\d:\d\d$/.test(s) ? s : s + 'Z').toLocaleString() : '';

// ---------- remembered open/closed sections ----------
// Every <details> section (settings sections, group and team cards, logs, the photo details groups) remembers whether it was
// last left open or closed, in this browser, and comes back that way after a refresh, a save that redraws the page, or Back.
// A section is known by the page it is on (ids folded together, so all gallery settings pages share one memory) and by its
// heading. Give an element data-remember="key" to name it yourself, or data-remember="off" to leave it alone.
const openKey = 'pg-open';
let openState = null;
function openStore() {
  if (openState) return openState;
  try { openState = JSON.parse(localStorage.getItem(openKey) || '{}') || {}; } catch { openState = {}; }
  if (typeof openState !== 'object' || Array.isArray(openState)) openState = {};
  return openState;
}
function openPage(el) {
  if (el && el.closest && el.closest('.lb-details')) return 'viewer';           // the photo details panel, the same for every photo
  const parts = location.pathname.split('/').filter(Boolean);
  if (parts[0] === 'g') return 'gallery';
  return '/' + parts.map(x => /^\d+$/.test(x) ? '*' : x).join('/');
}
function openName(d) {
  const named = d.getAttribute('data-remember');
  if (named) return named === 'off' ? null : named;
  const sum = Array.from(d.children).find(c => c.tagName === 'SUMMARY');
  if (!sum) return null;
  // the heading part of the summary: a section title or bold name, without the counts that change ("Acceptance log (12)")
  const head = sum.querySelector('.section-title, b, strong') || sum;
  const name = head.textContent.replace(/\s*\([^)]*\)\s*$/, '').trim();
  return name ? name.slice(0, 80) : null;
}
const openId = (d) => { const n = openName(d); return n ? openPage(d) + '|' + n : null; };
function rememberedOpen(key, fallback) { const v = openStore()[openPage() + '|' + key]; return typeof v === 'boolean' ? v : fallback; }
function rememberOpen(key, open) {
  const st = openStore();
  if (st[key] === open) return;
  st[key] = open;
  const keys = Object.keys(st);
  if (keys.length > 400) for (const k of keys.slice(0, keys.length - 400)) delete st[k];   // oldest first; keeps the store small
  try { localStorage.setItem(openKey, JSON.stringify(st)); } catch { }
}
// put new sections back the way they were left, before the page is painted
function restoreOpen(root) {
  const list = root.tagName === 'DETAILS' ? [root] : root.querySelectorAll ? root.querySelectorAll('details') : [];
  for (const d of list) {
    if (d._pgOpen) continue;
    d._pgOpen = true;
    const id = openId(d), v = id ? openStore()[id] : undefined;
    if (typeof v === 'boolean' && d.open !== v) d.open = v;
  }
}
new MutationObserver((muts) => { for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) restoreOpen(n); })
  .observe(document.documentElement, { childList: true, subtree: true });
// Only a person opening or closing a section is remembered, not a page drawing one open by default. A click on the
// summary (Enter and Space on it count as a click) marks the section; its 'toggle' event, which does not bubble, follows.
document.addEventListener('click', (e) => {
  const sum = e.target.closest && e.target.closest('summary');
  const d = sum && sum.parentElement;
  if (d && d.tagName === 'DETAILS' && Array.from(d.children).find(c => c.tagName === 'SUMMARY') === sum) d._pgUser = performance.now();
}, true);
document.addEventListener('toggle', (e) => {
  const d = e.target;
  if (!d || d.tagName !== 'DETAILS' || !(performance.now() - (d._pgUser || -1e9) < 1000)) return;
  d._pgUser = 0;
  const id = openId(d);
  if (id) rememberOpen(id, d.open);
}, true);

// ---------- routing ----------
let dirtyGuard = null; // set by pages with unsaved changes: returns true when it is OK to leave
let galleryView = null; // slug of the gallery grid currently rendered, so photo URLs can open/close the viewer without re-rendering
async function route(force = false) {
  dirtyGuard = null;
  closeSheet();
  const parts = location.pathname.split('/').filter(Boolean);
  const app = $('#app');
  if (parts[0] === 'g' && parts[1]) {
    const slug = decodeURIComponent(parts[1]);
    const pid = parts[2] === 'p' && parts[3] ? Number(parts[3]) : null;
    if (!force && galleryView === slug && G && G.slug === slug) { syncViewer(pid); return; }
    closeLightbox(); galleryView = null; app.replaceChildren(); document.title = site.title;
    await viewGallery(app, slug);
    if (galleryView === slug && pid) syncViewer(pid, 'direct');
    return;
  }
  galleryView = null; closeLightbox(); app.replaceChildren();
  document.title = site.title;
  setTeamLook(null);   // pages without a team of their own wear the site's team look, if one is chosen
  if (parts[0] === 'admin' && parts[1] === 'stats') return viewStats(app);
  if (parts[0] === 'admin' && parts[1] === 'comments') return viewComments(app);
  if (parts[0] === 'admin' && parts[1] === 'feedback') return viewFeedback(app);
  if (parts[0] === 'admin' && parts[1] === 'setup') return viewSetup(app);
  if (parts[0] === 'admin' && parts[1] === 'settings') return viewSettings(app, parts[2]);
  if (parts[0] === 'admin' && parts[1] === 'galleries' && parts[2]) return viewGallerySettings(app, Number(parts[2]));
  if (parts[0] === 'admin' && parts[1] === 'galleries') return viewAdmin(app);
  if (parts[0] === 'admin') return viewOverview(app);
  if (parts[0] === 'license') return viewLicense(app);
  if (parts[0] === 'privacy') return viewPrivacy(app);
  if (parts[0] === 'search') return viewSearch(app);
  if (parts[0] === 'likes') return viewLikes(app);
  if (parts[0] === 'players') return viewMyPlayers(app);
  if (parts[0] === 'expired') document.title = 'Link unavailable - ' + site.title;
  if (parts[0] === 'expired') return app.append(h('div', { class: 'center' }, h('h1', { text: 'Link unavailable' }), h('p', { class: 'sub', text: 'This share link has expired or was revoked.' })));
  return viewHome(app);
}
window.addEventListener('popstate', () => route());
window.addEventListener('beforeunload', (e) => { if (dirtyGuard && !dirtyGuard(true)) { e.preventDefault(); e.returnValue = ''; } });
// old bookmarks like /#/g/slug -> /g/slug
if (location.hash.startsWith('#/')) history.replaceState(null, '', location.hash.slice(1));
// in-app links navigate without a page load
document.addEventListener('click', (e) => {
  const a = e.target.closest && e.target.closest('a[href]');
  if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || a.target === '_blank' || a.hasAttribute('download')) return;
  const href = a.getAttribute('href');
  if (href === '/' || /^\/(g|admin|expired|license|privacy|search|likes)(\/|$)/.test(href)) {
    e.preventDefault();
    if (dirtyGuard && !dirtyGuard()) return;
    go(href);
  }
});
function go(path) { if (path !== location.pathname) history.pushState(null, '', path); route(); window.scrollTo(0, 0); }

function renderFooter() {
  const f = $('#foot'); if (!f) return;
  const ver = h(me && me.admin ? 'a' : 'span', { href: me && me.admin ? 'https://github.com/Darroll/PhotoGallery/blob/main/CHANGELOG.md' : false, target: me && me.admin ? '_blank' : false, rel: 'noopener', text: `v${site.version || '?'}${site.commit && site.commit !== 'dev' ? ' \u00B7 ' + site.commit : ''}`, title: (site.built ? `Built ${site.built}` : 'Development build') + (me && me.admin ? '. Click for what changed.' : '') });
  const right = h('div', { class: 'foot-info' }, ...[license.enabled ? h('a', { class: 'foot-link', href: '/license', text: license.title || 'License' }) : null, license.enabled ? ' \u00B7 ' : null, site.privacy ? h('a', { class: 'foot-link', href: '/privacy', text: site.privacy }) : null, site.privacy ? ' \u00B7 ' : null, ver].filter(Boolean));
  f.replaceChildren(...[site.subscribe ? subscribeForm() : null, right].filter(Boolean));
}

async function viewLicense(app) {
  document.title = (license.title || 'License') + ' - ' + site.title;
  if (!license.enabled) return app.append(h('div', { class: 'center' }, h('h1', { text: 'License' }), h('p', { class: 'sub', text: 'There is no license agreement for this site.' })));
  app.append(h('div', { class: 'license-page' }, h('h1', { text: license.title }), h('div', { class: 'license-text', text: license.text }),
    h('p', {}, h('a', { class: 'btn', href: '/', text: 'Back to galleries' }))));
}

async function viewPrivacy(app) {
  document.title = (site.privacy || 'Privacy') + ' - ' + site.title;
  const r = await api('/api/privacy');
  if (!r.ok || !r.data.enabled) return app.append(h('div', { class: 'center' }, h('h1', { text: 'Privacy' }), h('p', { class: 'sub', text: 'There is no privacy notice for this site.' })));
  app.append(h('div', { class: 'license-page' }, h('h1', { text: r.data.title }), h('div', { class: 'license-text', text: r.data.text }),
    h('p', {}, h('a', { class: 'btn', href: '/', text: 'Back to galleries' }))));
}

// ---------- my likes ----------
// Everything this visitor hearted, grouped by gallery, with a download for each gallery's likes.
async function viewLikes(app) {
  document.title = 'My likes - ' + site.title;
  app.append(h('h1', { text: 'My likes' }));
  const r = await api('/api/me/likes');
  if (!r.ok) return app.append(h('p', { class: 'err', text: 'Could not load your likes.' }));
  const where = r.data.signedIn ? 'Everything you hearted while signed in, on any device.' : 'Everything you hearted in this browser.' + (me && me.sso ? ' Sign in to keep your likes on every device.' : '');
  app.append(h('p', { class: 'muted', text: where }));
  if (!r.data.groups.length) return app.append(h('p', { text: 'Nothing here yet. Tap the heart on a photo and it will be kept here.' }));
  for (const grp of r.data.groups) {
    const msg = h('span', { class: 'muted' });
    const dl = h('button', { class: 'primary', text: 'Download…', onclick: async () => {
      msg.textContent = 'Opening…';
      const gr = await api('/api/g/' + encodeURIComponent(grp.slug));
      msg.textContent = '';
      if (!gr.ok || !gr.data.allowDownload) { toast('Downloads are not available for this gallery'); return; }
      G = gr.data; sel = new Set(); favs = new Set(grp.photos.map(p => p.id));   // the likes on this page, from every device
      openDownloadSheet({ scope: 'favorites' });
    } });
    app.append(h('section', { class: 'likes-group' },
      h('div', { class: 'row likes-head' },
        h('h2', {}, h('a', { href: '/g/' + encodeURIComponent(grp.slug), text: grp.title })),
        h('span', { class: 'muted', text: plural(grp.count, 'photo') }), h('span', { class: 'grow' }), msg, dl),
      h('div', { class: 'likes-grid' }, grp.photos.map(p =>
        h('a', { class: 'like-ph', href: `/g/${encodeURIComponent(grp.slug)}/p/${p.id}`, title: p.name },
          h('img', { src: `/img/${p.id}/thumb`, alt: p.name, loading: 'lazy' }))))));
  }
}

// ---------- my players ----------
// The players this person follows, and the others they can follow, team by team. Following a player covers every gallery
// of their team that allows it, so one tap here is enough for the whole season.
async function viewMyPlayers(app) {
  document.title = 'My players - ' + site.title;
  app.append(h('h1', { text: 'My players' }));
  const r = await api('/api/me/players');
  if (!r.ok) return app.append(h('p', { class: 'err', text: 'Could not load the players.' }));
  const d = r.data;
  if (!d.signedIn) return app.append(h('p', {}, 'Sign in to follow a player. ', me && me.sso ? h('a', { class: 'btn primary', href: '/auth/login?next=/players', text: 'Sign in' }) : null));
  if (!d.available) return app.append(h('p', { class: 'muted', text: 'Following players is not available on this site.' }));
  if (d.verified === false) app.append(h('p', { class: 'err', text: 'Your sign-in has no verified email address, so emails cannot be sent to you.' }));
  app.append(h('p', { class: 'muted', text: 'Follow a player and you get an email, at most once a day, when new photos of them are added to any of their team\'s galleries.' }));
  if (!d.teams.length) return app.append(h('p', { text: 'No teams to follow here yet. Open a team gallery and pick a player there.' }));
  for (const t of d.teams) {
    const grid = h('div', { class: 'player-bar', role: 'group', 'aria-label': t.name });
    const draw = () => grid.replaceChildren(...t.players.map(p => h('button', {
      class: 'player-chip' + (p.following ? ' on' : ''), 'aria-pressed': p.following ? 'true' : 'false',
      title: p.following ? `Following ${p.label}. Tap to stop.` : `Follow ${p.label}`, text: (p.following ? '★ ' : '☆ ') + p.label,
      onclick: async () => {
        const res = await api('/api/me/players', { method: 'POST', body: { playerId: p.id, follow: !p.following } });
        if (!res.ok) { toast(aiErr(res)); return; }
        p.following = !p.following;
        toast(p.following ? `Following ${p.label} (${t.name}).` : `You no longer follow ${p.label}.`);
        draw();
      } })));
    draw();
    app.append(h('section', { class: 'likes-group' }, h('h2', { text: t.name }), grid));
  }
}

function renderHeader() {
  const top = $('#top'), m = me || {};
  const next = encodeURIComponent(location.pathname + location.search);
  top.replaceChildren(
    h('a', { class: 'brand', href: '/' }, h('img', { class: 'brand-logo', hidden: true, alt: '' }), h('span', { text: site.title })),
    h('nav', {},
      signinFailed ? h('span', { class: 'chip warn', text: 'Sign-in failed' }) : null,
      m.likes > 0 ? h('a', { href: '/likes', text: '♥ My likes' }) : null,
      m.follow ? h('a', { href: '/players', text: '★ My players' }) : null,
      m.admin || !m.sso ? h('a', { href: '/admin', text: 'Admin' }) : null,
      m.sso && m.signedIn ? h('span', { class: 'who', text: m.name || 'Signed in' }) : null,
      m.sso ? (m.signedIn ? h('a', { href: '/auth/logout', text: 'Sign out' }) : h('a', { href: '/auth/login?next=' + next, text: 'Sign in' })) : null,
      themePicker()));
  paintLook();
}

// On gallery cards the date and the location each get their own line.
const eventLines = (g) => eventParts(g).map(t => h('span', { class: 'muted', text: t }));
function eventLine(g) { return eventParts(g).join(' · '); }
// The date and the place of a gallery as separate pieces (either may be missing).
function eventParts(g) {
  return [eventDateText(g), g.location].filter(Boolean);
}
// One day ("March 14, 2026") or the days of an event that lasts longer ("March 14 – 16, 2026").
function eventDateText(g) {
  if (!g.eventDate) return '';
  const utc = (s) => new Date(/Z$|[+-]\d\d:\d\d$/.test(s) ? s : s + 'Z');
  const a = utc(g.eventDate), b = g.eventEndDate ? utc(g.eventEndDate) : null;
  const fmt = { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' };
  if (!b || b <= a) return a.toLocaleDateString(undefined, fmt);
  const f = new Intl.DateTimeFormat(undefined, fmt);
  return f.formatRange ? f.formatRange(a, b) : f.format(a) + ' – ' + f.format(b);
}

// ---------- home ----------
function subscribeForm() {
  const email = h('input', { type: 'email', placeholder: 'Your email address', 'aria-label': 'Email address', maxlength: 200 });
  const msg = h('span', { class: 'muted' });
  const go = async () => {
    const r = await api('/api/subscribe', { method: 'POST', body: { email: email.value } });
    if (r.ok) { email.value = ''; msg.textContent = 'Check your inbox and click the link to confirm.'; }
    else msg.textContent = typeof r.data === 'string' ? r.data : 'Could not subscribe. Try again.';
  };
  return h('form', { class: 'foot-subscribe', onsubmit: (e) => { e.preventDefault(); go(); } },
    h('label', { class: 'foot-subscribe-label', text: 'Email me about new galleries and photos', title: 'Get an email when new galleries and photos are added' }, ),
    email, h('button', { class: 'primary', type: 'submit', text: 'Subscribe' }), msg);
}

// Search: the form is reused on the home page and the results page; the query lives in the address so results can be shared.
function searchForm(v) {
  const q = h('input', { type: 'search', placeholder: 'Search photos, tags, places', value: v.q || '', 'aria-label': 'Search', maxlength: 80 });
  const where = h('input', { type: 'text', placeholder: 'Place or month', value: v.where || '', 'aria-label': 'Place or month', maxlength: 80 });
  const from = h('input', { type: 'date', value: v.from || '', 'aria-label': 'From date' });
  const to = h('input', { type: 'date', value: v.to || '', 'aria-label': 'To date' });
  const tag = h('input', { type: 'text', placeholder: 'Tag', value: v.tag || '', 'aria-label': 'Tag', maxlength: 40 });
  const scopes = [['all', 'Galleries and photos'], ['galleries', 'Galleries only'], ['photos', 'Photos only']];
  const scope = h('select', { 'aria-label': 'Search in' }, scopes.map(([val, text]) => h('option', { value: val, text, selected: val === (v.scope || 'all') })));
  // the teams that have a public gallery; hidden until there is at least one
  const team = h('select', { 'aria-label': 'Team', hidden: true }, h('option', { value: '', text: 'All teams' }));
  api('/api/teams').then(r => {
    if (!r.ok || !r.data.length) return;
    team.append(...r.data.map(t => h('option', { value: t.name, text: t.name, selected: t.name.toLowerCase() === String(v.team || '').toLowerCase() })));
    team.hidden = false;
  });
  const submit = () => {
    const p = new URLSearchParams();
    if (q.value.trim()) p.set('q', q.value.trim());
    if (where.value.trim()) p.set('where', where.value.trim());
    if (from.value) p.set('from', from.value);
    if (to.value) p.set('to', to.value);
    if (tag.value.trim()) p.set('tag', tag.value.trim());
    if (scope.value !== 'all') p.set('scope', scope.value);
    if (team.value) p.set('team', team.value);
    const qs = p.toString();
    go('/search' + (qs ? '?' + qs : ''));
  };
  // the filters stay folded away until asked for, unless the search already uses one
  const active = [v.where, v.tag, v.from, v.to, v.scope && v.scope !== 'all' ? v.scope : '', v.team].filter(Boolean).length;
  const filters = h('div', { class: 'search-filters', id: 'search-filters' }, scope, team, where, tag, h('label', { class: 'muted' }, 'From ', from), h('label', { class: 'muted' }, 'To ', to));
  const toggle = h('button', { type: 'button', class: 'filters-toggle', 'aria-controls': 'search-filters' });
  const setOpen = (open) => {
    filters.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.textContent = (open ? 'Filters \u25B4' : 'Filters \u25BE') + (active ? ` (${active})` : '');
  };
  toggle.onclick = () => { setOpen(filters.hidden); rememberOpen(openPage() + '|filters', !filters.hidden); };
  setOpen(active > 0 || rememberedOpen('filters', false));
  return h('form', { class: 'search-form', onsubmit: (e) => { e.preventDefault(); submit(); } },
    h('div', { class: 'search-main' }, q, h('button', { class: 'primary', type: 'submit', text: 'Search' }), toggle), filters);
}

async function viewSearch(app) {
  const sp = new URLSearchParams(location.search);
  document.title = 'Search - ' + site.title;
  app.append(h('h1', { text: 'Search' }), searchForm({ q: sp.get('q'), where: sp.get('where'), tag: sp.get('tag'), from: sp.get('from'), to: sp.get('to'), scope: sp.get('scope'), team: sp.get('team') }));
  const [r, colors] = await Promise.all([api('/api/search?' + sp.toString()), api('/api/tag-colors')]);
  if (colors.ok) learnTagColors(colors.data);
  if (!r.ok) return app.append(h('p', { class: 'err', text: 'Search failed. Try again.' }));
  const { galleries, photos } = r.data, sections = r.data.sections || [];
  if (!photos.length && !galleries.length && !sections.length) return app.append(h('p', { class: 'muted', text: 'Nothing matched. Only public galleries are searched.' }));
  if (galleries.length) app.append(h('h2', { text: 'Galleries' }), h('div', { class: 'cards' }, galleries.map(g =>
    h('a', { class: 'card', href: '/g/' + encodeURIComponent(g.slug) },
      g.cover ? h('img', { class: 'cover', loading: 'lazy', src: `/img/${g.cover}/thumb`, alt: '' }) : h('div', { class: 'cover' }),
      h('div', { class: 'meta' }, h('b', { text: g.title }), eventLines(g), tagChips(g))))));
  if (sections.length) app.append(h('h2', { text: 'Sections' }), h('div', { class: 'cards' }, sections.map(x =>
    h('a', { class: 'card', href: '/g/' + encodeURIComponent(x.slug) + '#s=' + encodeURIComponent(x.folder) },
      x.cover ? h('img', { class: 'cover', loading: 'lazy', src: `/img/${x.cover}/thumb`, alt: '' }) : h('div', { class: 'cover' }),
      h('div', { class: 'meta' }, h('b', { text: x.title }), h('span', { class: 'muted', text: x.gallery }), eventLines(x))))));
  if (photos.length) app.append(h('h2', { text: 'Photos' }), h('div', { class: 'photo-cards' }, photos.map(p =>
    h('a', { class: 'photo-card', href: `/g/${encodeURIComponent(p.slug)}/p/${p.id}` },
      h('img', { loading: 'lazy', src: `/img/${p.id}/thumb`, alt: p.altText || p.description || p.name }),
      h('div', { class: 'pc-name', text: p.caption || p.name, title: p.name }),
      p.description ? h('div', { class: 'pc-desc muted', text: p.description, title: p.description }) : null,
      h('div', { class: 'muted', text: [p.gallery, p.takenAt ? new Date(p.takenAt + (/Z$/.test(p.takenAt) ? '' : 'Z')).toLocaleDateString() : ''].filter(Boolean).join(' \u00B7 ') }),
      tagLine(p.tags, photoTagEdit(p))))));
}

async function viewHome(app) {
  const [r, colors] = await Promise.all([api('/api/galleries'), api('/api/tag-colors')]);
  if (colors.ok) learnTagColors(colors.data);
  app.append(h('h1', { text: site.title }), h('p', { class: 'sub', text: me && me.admin ? 'All galleries, including ones visitors cannot see' : 'Public galleries' }));
  app.append(searchForm({}));
  if (!r.ok || !r.data.length) return app.append(h('p', { class: 'muted', text: 'No public galleries yet. Private galleries are reached through their share link.' }));
  const all = r.data;
  // a gallery of a team with a logo shows it in the corner of the cover
  const card = (g) => h('a', { class: 'card', href: '/g/' + encodeURIComponent(g.slug) },
    h('div', { class: 'cover-wrap' },
      g.cover ? h('img', { class: 'cover', loading: 'lazy', src: `/img/${g.cover}/thumb`, alt: '' }) : h('div', { class: 'cover' }),
      g.team && g.team.logo ? h('img', { class: 'card-logo', src: g.team.logo, alt: '', loading: 'lazy' }) : null),
    h('div', { class: 'meta' }, h('b', { text: g.title }), eventLines(g), h('span', { class: 'muted', text: plural(g.count, 'photo') }), adminStatus(g, me && me.admin, true), tagChips(g)));

  // Team filter: the teams set on the galleries (Settings, Teams), by name, so one chip covers all of a team's seasons.
  // Offered only when picking one would leave some galleries out. The choice lives in the address (?team=Hurricanes, so it
  // can be shared) and is remembered on this device.
  const key = (n) => (n || '').toLowerCase();
  const teams = [...new Map(all.filter(g => g.team).map(g => [key(g.team.name), { id: key(g.team.name), name: g.team.name, logo: g.team.logo, main: g.team.main, second: g.team.second }])).values()].sort((a, b) => a.name.localeCompare(b.name));
  const ofTeam = (g, t) => g.team && key(g.team.name) === t.id;
  const filterable = teams.some(t => all.some(g => !ofTeam(g, t)));
  const teamKey = 'pg-home-team';
  const wanted = key(new URLSearchParams(location.search).get('team') ?? (() => { try { return localStorage.getItem(teamKey); } catch { return null; } })());
  let team = filterable ? teams.find(t => t.id === wanted) || null : null;
  const teamBar = filterable ? h('div', { class: 'player-bar team-bar', role: 'group', 'aria-label': 'Show the galleries of one team' }) : null;
  const list = h('div', { class: 'home-list' });
  const pickTeam = (t) => {
    team = t && (!team || team.id !== t.id) ? t : null;   // tapping the chosen team again shows every team
    try { if (team) localStorage.setItem(teamKey, team.name); else localStorage.removeItem(teamKey); } catch { }
    const u = new URL(location.href);
    if (team) u.searchParams.set('team', team.name); else u.searchParams.delete('team');
    history.replaceState(history.state, '', u.pathname + u.search + u.hash);
    render();
  };
  const render = () => {
    if (teamBar) teamBar.replaceChildren(h('span', { class: 'player-lead muted', text: 'Teams' }),
      h('button', { class: 'player-chip' + (team ? '' : ' on'), 'aria-pressed': team ? 'false' : 'true', text: 'All teams', onclick: () => pickTeam(null) }),
      ...teams.map(t => h('button', { class: 'player-chip team-chip' + (team && team.id === t.id ? ' on' : ''), 'aria-pressed': team && team.id === t.id ? 'true' : 'false', onclick: () => pickTeam(t) }, teamBadge(t), h('span', { text: t.name }))));
    // showing one team's galleries dresses the page in that team's logo and colours
    setTeamLook(team);
    const shown = team ? all.filter(g => ofTeam(g, team)) : all;
    // the server sends the galleries grouped by season, newest season first; a heading starts where the season changes
    const groups = [];
    for (const g of shown) {
      const last = groups[groups.length - 1];
      if (last && last.season === (g.season || '')) last.items.push(g); else groups.push({ season: g.season || '', items: [g] });
    }
    if (!shown.length) return list.replaceChildren(h('p', { class: 'muted', text: 'No public galleries for this team yet.' }));
    if (groups.length === 1 && !groups[0].season) return list.replaceChildren(h('div', { class: 'cards' }, shown.map(card)));
    if (groups.length === 1) return list.replaceChildren(h('h2', { class: 'season-head', text: groups[0].season }), h('div', { class: 'cards' }, shown.map(card)));
    // this season is open; earlier seasons start folded so the newest games are at the top, and stay as the visitor left them
    list.replaceChildren(...groups.map((x, i) => {
      return h('details', { class: 'season', open: i === 0, 'data-remember': 'season:' + x.season.toLowerCase() },
        h('summary', {}, h('span', { class: 'season-name', text: x.season }), h('span', { class: 'muted', text: x.items.length === 1 ? '1 gallery' : `${x.items.length} galleries` })),
        h('div', { class: 'cards' }, x.items.map(card)));
    }));
  };
  render();
  app.append(teamBar, list);
}

// Admin only: the gallery's visibility level (and whether it has expired) with a shortcut to its settings.
// On a card, which is itself a link, the shortcut is a button; elsewhere it is an ordinary link.
function adminStatus(g, isAdmin, inCard) {
  if (!isAdmin || g.id == null) return null;
  const href = '/admin/galleries/' + g.id;
  const open = inCard
    ? h('button', { type: 'button', class: 'chip-link', text: '\u2699 Settings', title: 'Open this gallery\'s settings', onclick: (e) => { e.preventDefault(); e.stopPropagation(); go(href); } })
    : h('a', { class: 'chip-link', href, text: '\u2699 Gallery settings', title: 'Open this gallery\'s settings' });
  return h('div', { class: 'chips admin-status' },
    h('span', { class: 'chip v' + g.visibility, text: visShort[g.visibility] || 'Unknown', title: visLabels[g.visibility] || '' }),
    g.expired ? h('span', { class: 'chip warn', text: 'Expired' }) : null, open);
}

// ---------- gallery ----------
let G = null;            // current gallery payload
let sel = new Set();     // photo ids chosen for a download
let favs = new Set();    // this visitor's favorite photo ids
const viewKind = () => (innerWidth <= 700 ? 'mid' : 'view');   // phones get the lighter 1280px image
const photoUrl = (p, kind) => `/img/${p.id}/${kind}` + (p.rawOnly ? '?raw=1' : '');   // a RAW frame's picture has its own address, so browsers fetch the edited one once it turns up

async function toggleFav(p) {
  if (G.allowLikes === false) return;
  const on = !favs.has(p.id);
  on ? favs.add(p.id) : favs.delete(p.id);
  G.refresh && G.refresh();
  const r = await api(`/api/g/${encodeURIComponent(G.slug)}/favorite/${p.id}`, { method: 'POST', body: { on } });
  if (!r.ok) { on ? favs.delete(p.id) : favs.add(p.id); G.refresh && G.refresh(); toast('Could not save that favorite'); return; }
  if (me && typeof me.likes === 'number') { const was = me.likes > 0; me.likes = Math.max(0, me.likes + (on ? 1 : -1)); if (was !== me.likes > 0) renderHeader(); }
  if (typeof r.data.likes === 'number' && G.showLikeCounts) { p.likes = r.data.likes; G.refresh && G.refresh(); }
  if (on && favs.size === 1) toast('Saved to your favorites. The photographer can see them.');
}
function playVideo(l) {
  const close = () => { box.remove(); document.removeEventListener('keydown', onKey, true); };
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  const frame = h('iframe', {
    src: `https://www.youtube-nocookie.com/embed/${l.videoId}?autoplay=1&rel=0`, title: l.label, allowfullscreen: true,
    allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen', referrerpolicy: 'strict-origin-when-cross-origin'
  });
  const box = h('div', { class: 'vid-modal', onclick: (e) => { if (e.target === box) close(); } },
    h('div', { class: 'vid-box' }, frame,
      h('div', { class: 'vid-bar' }, h('span', { text: l.label }), h('a', { href: l.url, target: '_blank', rel: 'noopener noreferrer', text: 'Open on YouTube' }), h('button', { text: 'Close', onclick: close }))));
  document.addEventListener('keydown', onKey, true);
  document.body.append(box);
}
// A long press on a photo (touch screens): runs `onHold`, and when that returns true the tap that follows is swallowed
// and the phone's own long-press menu is kept away, so the press only starts choosing photos.
function holdToPick(el, onHold) {
  let timer = 0, held = false, x = 0, y = 0;
  el.addEventListener('touchstart', (e) => {
    held = false; const t = e.touches[0]; x = t.clientX; y = t.clientY;
    clearTimeout(timer); timer = setTimeout(() => { held = !!onHold(); if (held && navigator.vibrate) navigator.vibrate(20); }, 500);
  }, { passive: true });
  el.addEventListener('touchmove', (e) => { const t = e.touches[0]; if (Math.abs(t.clientX - x) > 10 || Math.abs(t.clientY - y) > 10) clearTimeout(timer); }, { passive: true });
  el.addEventListener('touchend', (e) => { clearTimeout(timer); if (held) e.preventDefault(); });
  el.addEventListener('touchcancel', () => clearTimeout(timer));
  el.addEventListener('contextmenu', (e) => { if (held) e.preventDefault(); });
  el.addEventListener('click', (e) => { if (held) { held = false; e.stopImmediatePropagation(); e.preventDefault(); } }, true);
}
function toggleSel(p) { sel.has(p.id) ? sel.delete(p.id) : sel.add(p.id); G.refresh && G.refresh(); }

// A Specific people gallery: visitors must sign in with an address the photographer listed.
function signInPrompt(app, title) {
  document.title = (title || 'Gallery') + ' - ' + site.title;
  const link = me && me.sso ? h('a', { class: 'btn primary', href: '/auth/login?next=' + encodeURIComponent(location.pathname), text: 'Sign in' }) : null;
  app.append(h('div', { class: 'center' }, h('h1', { text: title || 'Private gallery' }),
    h('p', { class: 'sub', text: 'This gallery is only for invited people. Sign in with the email address you were invited on.' }), link));
}

async function viewGallery(app, slug) {
  const r = await api('/api/g/' + encodeURIComponent(slug));
  if (r.status === 401 && r.data && r.data.needsPassword) return passwordPrompt(app, slug, r.data.title);
  if (r.status === 401 && r.data && r.data.needsSignIn) return signInPrompt(app, r.data.title);
  if (r.status === 410) document.title = ((r.data && r.data.title) || 'Gallery') + ' - Closed';
  if (r.status === 410) return app.append(h('div', { class: 'center' }, h('h1', { text: (r.data && r.data.title) || 'Gallery closed' }), h('p', { class: 'sub', text: 'This gallery is no longer available.' })));
  setTeamLook(r.ok ? r.data.team : null);
  if (!r.ok) document.title = 'Not available - ' + site.title;
  if (!r.ok) return app.append(h('div', { class: 'center' }, h('h1', { text: 'Not available' }), h('p', { class: 'sub', text: 'This gallery does not exist or you do not have access.' })));
  G = r.data;
  learnTagColors(G.tagColors);
  sel = new Set();
  favs = new Set(G.favorites || []);
  document.title = G.title;
  app.append(G.team && G.team.logo
    ? h('div', { class: 'g-head' }, h('img', { class: 'g-logo', src: G.team.logo, alt: G.team.name + ' logo' }), h('h1', { class: 'g-title', text: G.title }))
    : h('h1', { class: 'g-title', text: G.title }));
  const status = adminStatus(G, G.admin, false);
  if (status) app.append(status);
  if (G.eventDate || G.location) app.append(h('p', { class: 'muted', text: eventLine(G) }));
  if (G.coverMode === 2 && G.cover) app.append(h('img', { class: 'g-banner', src: `/img/${G.cover}/view`, alt: '' }));
  const headerTags = tagLine(G.tags, galleryTagEdit(G));
  if (headerTags) app.append(headerTags);
  if (G.description) app.append(h('p', { class: 'sub', text: G.description }));
  const vids = (G.links || []).filter(l => l.category === 'video' && l.videoId), buttons = (G.links || []).filter(l => l.button), external = (G.links || []).filter(l => l.category === 'external');
  const videoCards = (list) => h('div', { class: 'videos' }, list.map(l =>
    h('button', { class: 'vid', title: l.label, onclick: () => playVideo(l) },
      h('span', { class: 'vid-thumb' }, h('img', { src: `/vthumb/${l.videoId}`, alt: '', loading: 'lazy' }), h('span', { class: 'vid-play', text: '\u25B6' })),
      h('span', { class: 'vid-title', text: l.label }),
      l.note ? h('span', { class: 'vid-note muted', text: l.note }) : null)));
  if (vids.length) app.append(h('h2', { class: 'vid-head', text: vids.length === 1 ? 'Video' : 'Videos' }), videoCards(vids));
  if (buttons.length) app.append(h('div', { class: 'footage' }, buttons.map(l =>
    h('a', { class: 'btn footage-link', href: l.url, target: '_blank', rel: 'noopener noreferrer', title: l.note || '', text: '▶ ' + l.label }))));
  if (G.link) {
    const bits = [];
    if (G.link.expires) bits.push('link expires ' + fmtDate(G.link.expires));
    if (G.link.remaining !== null && G.link.remaining !== undefined) bits.push(G.link.remaining + ' downloads remaining');
    if (bits.length) app.append(h('p', { class: 'muted', text: bits.join(' · ') }));
  }

  const approved = G.photos.filter(p => p.approved || G.admin);
  // The Curated filter hides an unedited RAW frame only where an edited photo can show instead: a section (or a gallery without
  // sections) with no edited photos yet shows its RAW frames, so parents always have something to look at.
  const scopeOf = (p) => (p.section || '').toLowerCase();
  const editedIn = new Set(approved.filter(p => p.approved && !p.rawOnly).map(scopeOf));
  const hideable = (p) => p.rawOnly && editedIn.has(scopeOf(p));
  G.hidesRaw = hideable;
  const rawOnlyCount = approved.filter(hideable).length;
  let selectMode = false, favOnly = false, likedFirst = false;

  // Player filter: a chip per player tagged in this gallery; picking one shows only that player's photos. The pick is
  // remembered in this browser for the gallery, so a parent coming back finds their child's photos straight away.
  const players = (G.players || []).filter(c => approved.some(p => hasTag(p, c.tag)));
  const playerKey = 'pg.player.' + G.slug;
  let player = null;
  try { const s = localStorage.getItem(playerKey); player = players.find(c => c.tag.toLowerCase() === (s || '').toLowerCase()) || null; } catch { }
  // a link from a "new photos of #10" email opens the gallery on that player (the tag, or its number when the tag's form changed)
  const linked = new URLSearchParams(location.search).get('player');
  if (linked) {
    const num = (linked.match(/(\d{1,3})$/) || [])[1];
    const c = players.find(c => c.tag.toLowerCase() === linked.toLowerCase()) || (num ? players.find(c => c.number === num) : null);
    if (c) { player = c; try { localStorage.setItem(playerKey, c.tag); } catch { } }
    const u = new URL(location.href); u.searchParams.delete('player'); history.replaceState(history.state, '', u.pathname + u.search + u.hash);
  }
  G.player = player;
  // Search box: finds photos by what is happening in them (the scene descriptions), their caption and their tags.
  let words = [];
  const ofQuery = (list) => words.length ? list.filter(p => wordsMatch(words, [p.description, p.caption, p.altText, ...(p.tags || []), ...playersOn(p).map(c => c.label)])) : list;
  const searchable = approved.some(p => p.description || p.caption);
  const gq = h('input', { type: 'search', placeholder: 'Search this gallery, like "header in the rain"', maxlength: 80, 'aria-label': 'Search this gallery' });
  let gqTimer = null;
  gq.addEventListener('input', () => { clearTimeout(gqTimer); gqTimer = setTimeout(() => { words = searchWords(gq.value); sel.clear(); fill(); }, 200); });
  const searchBar = searchable ? h('div', { class: 'g-search' }, gq) : null;
  const ofPlayer = (list) => ofQuery(player ? list.filter(p => hasTag(p, player.tag)) : list);
  const pickPlayer = (c) => {
    player = c && (!player || player.tag !== c.tag) ? c : null;   // tapping the chosen chip again shows everyone
    G.player = player;
    try { if (player) localStorage.setItem(playerKey, player.tag); else localStorage.removeItem(playerKey); } catch { }
    sel.clear();
    fill();
  };
  const playerBar = players.length ? h('div', { class: 'player-bar', role: 'group', 'aria-label': 'Show photos of one player' }) : null;
  const renderPlayers = () => {
    if (!playerBar) return;
    const n = player ? approved.filter(p => p.approved && hasTag(p, player.tag) && !(curated.checked && hideable(p))).length : 0;
    playerBar.replaceChildren(
      h('span', { class: 'player-lead muted', text: 'Players' }),
      h('button', { class: 'player-chip' + (player ? '' : ' on'), 'aria-pressed': player ? 'false' : 'true', text: 'Everyone', onclick: () => pickPlayer(null) }),
      ...players.map(c => {
        const on = !!player && player.tag === c.tag;
        const el = h('button', { class: 'player-chip' + (on ? ' on' : ''), 'aria-pressed': on ? 'true' : 'false', title: c.tag, text: c.label, onclick: () => pickPlayer(c) });
        el.style.setProperty('--tag-c', tagColor(c.tag));
        return el;
      }),
      player ? followButton(player, renderPlayers) : null,
      player && G.allowDownload && G.allowZip && n ? h('button', { class: 'primary player-dl',
        text: phoneSaveSupported() ? `Save all ${n} photos of ${player.label}` : `Download all ${n} photos of ${player.label}`,
        onclick: () => phoneSaveSupported()
          ? quickPhoneSave({ player: player.tag, curated: !!G.curatedOnly }, () => openDownloadSheet({ scope: 'player' }))
          : openDownloadSheet({ scope: 'player' }) }) : null);
  };
  const tiles = new Map();

  const countLabel = h('span', { class: 'muted' });
  const slideBtn = h('button', { class: 'primary', text: '▶ Slideshow', onclick: () => openLightbox(0, true) });
  const selectBtn = h('button', { text: 'Select', onclick: () => { selectMode = !selectMode; if (!selectMode) sel.clear(); fill(); } });
  const favBtn = G.allowLikes === false ? h('span') : h('button', { onclick: () => { favOnly = !favOnly; fill(); } });
  const curated = h('input', { type: 'checkbox', checked: G.hideRawOnly !== false });
  const curatedText = h('span');
  const rawBtn = h('label', { class: 'switch', title: 'Curated photos are the edited ones. Turn this off to also see unedited RAW frames.' }, curated, curatedText);
  const dlBtn = h('button', { text: 'Download…', onclick: () => openDownloadSheet() });
  // A gallery split into sections (sub folders, e.g. the games of a tournament): each under its own heading, in the admin's order.
  const sections = G.sections || [];
  const secKey = (p) => (p.section || '').toLowerCase();
  const grid = h('div', { class: sections.length ? 'sections' : 'grid' });
  // one tab per section; only the open tab's photos are on the page (#s=<folder> in the address opens a tab directly)
  const secNav = sections.length > 1 ? h('div', { class: 'sec-nav', role: 'tablist', 'aria-label': 'Sections' }) : null;
  const wantedSec = (() => { const m = location.hash.match(/^#s=(.*)$/); try { return m ? decodeURIComponent(m[1]).toLowerCase() : null; } catch { return null; } })();
  let activeSec = sections.some(s => s.folder.toLowerCase() === wantedSec) ? wantedSec : null;

  // most-liked sort and strip (only where the counts are visible and someone has liked something)
  const likesVisible = G.allowLikes !== false && !!G.showLikeCounts;
  const byLikes = (list) => list.map((p, i) => [p, i]).sort((a, b) => (b[0].likes || 0) - (a[0].likes || 0) || a[1] - b[1]).map(x => x[0]);
  const likedBtn = h('button', { class: 'hidden', text: '♥ Most liked', title: 'Show the most liked photos first', onclick: () => { likedFirst = !likedFirst; fill(); } });
  const strip = h('section', { class: 'topliked hidden', 'aria-label': 'Most liked photos' });
  const renderLikes = () => {
    const liked = likesVisible ? approved.filter(p => !hideable(p) && p.likes > 0) : [];
    likedBtn.classList.toggle('hidden', liked.length === 0 || favOnly);
    likedBtn.classList.toggle('on', likedFirst);
    const top = byLikes(liked).slice(0, 6);
    const show = liked.length >= 3 && !favOnly;
    strip.classList.toggle('hidden', !show);
    if (!show) { strip.replaceChildren(); return; }
    strip.replaceChildren(h('h2', { class: 'vid-head', text: 'Most liked' }),
      h('div', { class: 'strip' }, top.map(p =>
        h('button', { class: 'strip-ph', title: `${p.name} · ${plural(p.likes, 'like')}`, onclick: () => { const i = G.list.findIndex(x => x.id === p.id); if (i >= 0) openLightbox(i, false); } },
          h('img', { src: photoUrl(p, 'thumb'), alt: p.altText || p.description || p.name, loading: 'lazy' }),
          h('span', { class: 'strip-n', text: '♥ ' + p.likes })))));
  };

  // selection bar (bottom of the screen while choosing photos)
  const selCount = h('b');
  const selBar = h('div', { class: 'selbar hidden' }, selCount,
    h('button', { text: 'Select all', onclick: () => { G.list.forEach(p => sel.add(p.id)); G.refresh(); } }),
    h('button', { text: 'Clear', onclick: () => { sel.clear(); G.refresh(); } }),
    h('span', { class: 'grow' }),
    G.admin ? h('button', { text: 'Tag…', onclick: () => bulkTagSheet() }) : null,
    phoneSaveSupported() ? h('button', { class: 'primary', text: 'Save to phone', onclick: () => {
      if (!sel.size) { toast('Tap photos to choose them first'); return; }
      if (sel.size > 500) { toast('Choose 500 photos or fewer at a time'); return; }
      const ids = G.photos.filter(p => sel.has(p.id)).map(p => p.id);   // gallery order
      quickPhoneSave({ ids }, () => openDownloadSheet({ scope: 'selected' }), () => { selectMode = false; sel.clear(); fill(); });
    } }) : null,
    h('button', { class: phoneSaveSupported() ? '' : 'primary', text: 'Download…', onclick: () => openDownloadSheet({ scope: 'selected' }) }),
    h('button', { text: 'Done', onclick: () => { selectMode = false; sel.clear(); fill(); } }));

  // favorites bar
  const nameInput = h('input', { type: 'text', value: G.favoriteName || '', placeholder: 'Your name (optional)', maxlength: 60 });
  nameInput.addEventListener('change', () => api(`/api/g/${encodeURIComponent(slug)}/favorite-name`, { method: 'PUT', body: { name: nameInput.value } }));
  const favBar = h('div', { class: 'panel favbar hidden' },
    h('p', { class: 'muted', text: 'Your favorites are saved in this browser and the photographer can see them. Add your name so they know whose list this is.' }),
    h('div', { class: 'row' }, nameInput, h('button', { text: 'Download favorites…', onclick: () => openDownloadSheet({ scope: 'favorites' }) })));

  const updateStates = () => {
    for (const [id, t] of tiles) {
      t.el.classList.toggle('sel', sel.has(id));
      if (!t.heart) continue;
      t.heart.classList.toggle('on', favs.has(id));
      t.heart.textContent = (favs.has(id) ? '♥' : '♡') + (G.showLikeCounts && t.p.likes > 0 ? ' ' + t.p.likes : '');
      t.heart.classList.toggle('counted', !!(G.showLikeCounts && t.p.likes > 0));
      t.heart.title = G.showLikeCounts && t.p.likes > 0 ? plural(t.p.likes, 'like') : 'Favorite';
      t.check.textContent = sel.has(id) ? '✓' : '';
    }
    selCount.textContent = `${sel.size} selected`;
    renderLikes();
    favBtn.textContent = `♥ Favorites (${favs.size})`;
    favBtn.classList.toggle('on', favOnly);
    if (lb && lb.sync) lb.sync();
  };

  // The number on a tab: curated/all (57/305) while the Curated filter hides RAW frames, otherwise just the number of photos.
  // With favorites showing it is the number of favorites in that section.
  const inTab = (key) => ofPlayer(approved.filter(p => p.approved && secKey(p) === key));
  const tabCounts = (key) => {
    if (favOnly) { const n = inTab(key).filter(p => favs.has(p.id)).length; return { n, total: n }; }
    const all = inTab(key);
    return { n: curated.checked ? all.filter(p => !hideable(p)).length : all.length, total: all.length };
  };
  const tabCount = (key) => { const c = tabCounts(key); return curated.checked && !favOnly && c.n !== c.total ? `${c.n}/${c.total}` : String(c.n); };
  const tabCountTitle = (key) => { const c = tabCounts(key); return curated.checked && !favOnly && c.n !== c.total ? `${plural(c.n, 'curated photo')} of ${c.total} (the rest are unedited RAW frames)` : plural(c.n, favOnly ? 'favorite' : 'photo'); };

  function fill() {
    const showRaw = !curated.checked;
    G.curatedOnly = curated.checked && rawOnlyCount > 0;   // downloads of a section, a player or the whole gallery leave out the unedited RAW frames too
    let photos = showRaw ? approved : approved.filter(p => !hideable(p));
    if (favOnly) photos = approved.filter(p => favs.has(p.id));
    photos = ofPlayer(photos);
    if (likedFirst && !favOnly) photos = byLikes(photos);
    // With sections only the open tab's photos are on the page; the viewer, slideshow and Select all work on those.
    let tabs = sections, openSec = null, perSection = new Map();
    if (sections.length) {
      sections.forEach(s => perSection.set(s.folder.toLowerCase(), photos.filter(p => secKey(p) === s.folder.toLowerCase())));
      tabs = favOnly || player || words.length ? sections.filter(s => perSection.get(s.folder.toLowerCase()).length) : sections;   // favorites or one player: only tabs that have photos
      if (!tabs.some(s => s.folder.toLowerCase() === activeSec)) activeSec = tabs.length ? tabs[0].folder.toLowerCase() : null;
      openSec = tabs.find(s => s.folder.toLowerCase() === activeSec) || null;
      photos = openSec ? perSection.get(activeSec) : [];
    }
    G.list = photos;
    countLabel.textContent = (favOnly ? `${photos.length} favorites` : plural(photos.filter(p => p.approved).length, 'photo')) + (player ? ` of ${player.label}` : '') + (words.length ? ' found' : '');
    renderPlayers();
    curatedText.textContent = showRaw ? ' Curated only' : ` Curated only (${rawOnlyCount} unedited RAW hidden)`;
    rawBtn.classList.toggle('hidden', favOnly);
    slideBtn.disabled = !photos.length;
    selectBtn.textContent = selectMode ? 'Cancel selection' : 'Select';
    selBar.classList.toggle('hidden', !selectMode);
    favBar.classList.toggle('hidden', !favOnly);
    document.body.classList.toggle('selecting', selectMode);
    tiles.clear();
    const canPick = G.allowDownload && G.allowZip && matchMedia('(pointer: coarse)').matches;   // a long press on a photo starts choosing photos
    const makeTile = (p, i) => {
      const ratio = (p.w || 3) / (p.h || 2);
      const heart = G.allowLikes === false ? null : h('button', { class: 'tile-fav', 'aria-label': 'Favorite', onclick: (e) => { e.stopPropagation(); toggleFav(p); } });
      const check = h('span', { class: 'tile-check' });
      const item = h('div', { class: 'ph' + (p.approved ? '' : ' pending'), title: p.name, tabindex: 0,
        onclick: () => { if (selectMode) toggleSel(p); else openLightbox(i, false); },
        onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); if (selectMode) toggleSel(p); else openLightbox(i, false); } } },
        h('img', { loading: 'lazy', src: photoUrl(p, 'thumb'), alt: p.altText || p.description || p.name }),
        p.approved ? null : h('span', { class: 'badge', text: 'pending' }),
        p.rawOnly ? h('span', { class: 'badge', text: 'RAW' }) : null,
        selectMode ? check : null, heart);
      item.style.setProperty('--r', String(ratio));
      tiles.set(p.id, { el: item, heart, check, p });
      if (canPick) holdToPick(item, () => { if (selectMode) return false; selectMode = true; sel.add(p.id); fill(); return true; });
      return item;
    };
    const none = words.length ? `No photos match "${gq.value.trim()}"${player ? ` for ${player.label}` : ''}.` : !player ? 'Nothing to show.' : favOnly ? `None of your favorites are of ${player.label}.` : `No photos of ${player.label} here yet.`;
    if (!sections.length) grid.replaceChildren(...(photos.length || (!player && !words.length) ? photos.map(makeTile) : [h('p', { class: 'muted', text: none })]));
    else {
      if (secNav) secNav.replaceChildren(...tabs.map(s => {
        const key = s.folder.toLowerCase(), on = key === activeSec;
        return h('button', { class: 'sec-tab' + (on ? ' on' : ''), role: 'tab', 'aria-selected': on ? 'true' : 'false', title: s.title,
          onclick: () => { activeSec = key; try { history.replaceState(history.state, '', location.pathname + location.search + '#s=' + encodeURIComponent(s.folder)); } catch { } fill(); } },
          s.title, h('span', { class: 'sec-count', title: tabCountTitle(key), text: tabCount(key) }));
      }));
      if (!openSec) grid.replaceChildren(h('p', { class: 'muted', text: none }));
      else {
        const s = openSec;
        const hiddenRaw = curated.checked ? approved.filter(p => hideable(p) && secKey(p) === activeSec).length : 0;   // unedited RAW frames the Curated filter is hiding here
        const vids = (s.links || []).filter(l => l.videoId), others = (s.links || []).filter(l => !l.videoId);
        const tilesEl = photos.length ? h('div', { class: 'grid' }, photos.map(makeTile))
          : h('div', { class: 'panel' },
              h('p', { class: 'muted', text: hiddenRaw ? `This section has ${plural(hiddenRaw, 'unedited RAW frame')}, which the Curated filter hides until there is an edited copy.` : 'No photos here yet.' }),
              hiddenRaw ? h('button', { class: 'primary', text: `Show the ${hiddenRaw} RAW frames`, onclick: () => { curated.checked = false; fill(); } }) : null);
        grid.replaceChildren(h('section', { class: 'g-section', 'aria-label': s.title },
          h('div', { class: 'sec-head' },
            h('h2', { text: s.title }),
            h('span', { class: 'muted', text: plural(photos.filter(p => p.approved).length, 'photo') + (hiddenRaw && photos.length ? ` (${hiddenRaw} unedited RAW hidden)` : '') }),
            h('span', { class: 'grow' }),
            G.allowDownload && G.allowZip && photos.length ? h('button', { text: 'Download…', title: 'Download this section as a ZIP', onclick: () => openDownloadSheet({ section: s, scope: 'section' }) }) : null),
          vids.length ? videoCards(vids) : null,
          others.length ? h('div', { class: 'footage' }, others.map(l => h('a', { class: 'btn footage-link', href: l.url, target: '_blank', rel: 'noopener noreferrer', title: l.note || '', text: '▶ ' + l.label }))) : null,
          tilesEl));
      }
    }
    updateStates();
  }
  G.refresh = () => { if (favOnly) fill(); else updateStates(); };
  curated.addEventListener('change', fill);

  const tb = h('div', { class: 'toolbar gallery-bar' }, countLabel, slideBtn, selectBtn, favBtn, likedBtn);
  if (G.allowDownload) tb.append(dlBtn);
  if (G.allowFeedback) tb.append(h('button', { text: 'Message', title: 'Send a message to the photographer', onclick: () => openFeedbackSheet() }));
  tb.append(h('button', { text: 'Share', title: 'Link and QR code for this gallery', onclick: () => openShareSheet(sections.length > 1 && activeSec ? (sections.find(x => x.folder.toLowerCase() === activeSec) || null) : null) }));
  if (rawOnlyCount > 0) tb.append(rawBtn);
  tb.append(h('span', { class: 'grow' }));
  if (G.allowUpload) tb.append(uploadControl(slug));
  app.append(strip, tb, playerBar, searchBar, secNav, favBar, grid, selBar);
  if (external.length) app.append(h('h2', { class: 'ext-head', text: 'Links' }), h('div', { class: 'ext-links' }, external.map(l =>
    h('a', { class: 'ext-card', href: l.url, target: '_blank', rel: 'noopener noreferrer' },
      l.preview && l.preview.image ? h('img', { class: 'ext-img', src: l.preview.image, alt: '', loading: 'lazy' }) : null,
      h('span', { class: 'ext-text' },
        h('span', { class: 'ext-title', text: (l.label === hostOf(l.url) && l.preview && l.preview.title) || l.label }),
        h('span', { class: 'ext-host muted', text: hostOf(l.url) }),
        l.note ? h('span', { class: 'ext-note', text: l.note }) : null)))));
  fill();
  // Open the photo's own tab first, and lift the Curated filter only if that is not enough.
  G.revealAll = (pid) => {
    const p = pid ? approved.find(x => x.id === pid) : null;
    if (p && sections.length) { activeSec = secKey(p); favOnly = false; fill(); if (G.list.some(x => x.id === pid)) return; }
    curated.checked = false; favOnly = false;
    if (player && p && !hasTag(p, player.tag)) { player = null; G.player = null; }
    fill();
  };
  galleryView = slug;
}

function hostOf(url) { try { return new URL(url).host.replace(/^www\./, ''); } catch { return ''; } }

function passwordPrompt(app, slug, title) {
  document.title = (title || 'Private gallery') + ' - Password';
  const input = h('input', { type: 'password', placeholder: 'Password', autocomplete: 'current-password' });
  const err = h('div', { class: 'err' });
  const go = async () => {
    const r = await api(`/api/g/${encodeURIComponent(slug)}/unlock`, { method: 'POST', body: { password: input.value } });
    if (r.ok) route(); else err.textContent = r.status === 429 ? 'Too many attempts, wait a minute.' : 'Incorrect password.';
  };
  input.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
  app.append(h('div', { class: 'center' }, h('h1', { text: title || 'Private gallery' }), h('p', { class: 'sub', text: 'This gallery is password protected.' }),
    input, h('button', { class: 'primary', text: 'Open', onclick: go }), err));
  input.focus();
}

// ---------- download sheet ----------
function closeSheet() {
  const s = $('#sheet');
  if (!s) return;
  document.removeEventListener('keydown', s._key, true);
  s.remove();
}

// A short message to the photographer. No account needed; the name and a way to reply are optional.
function openFeedbackSheet() {
  closeSheet();
  const name = h('input', { type: 'text', maxlength: 60, autocomplete: 'name', 'aria-label': 'Your name (optional)', placeholder: 'Your name (optional)' });
  const contact = h('input', { type: 'text', maxlength: 120, autocomplete: 'email', 'aria-label': 'How to reply (optional)', placeholder: 'Email or phone, if you want a reply (optional)' });
  const text = h('textarea', { rows: 5, maxlength: 1500, 'aria-label': 'Your message', placeholder: 'Your message' });
  const trap = h('input', { type: 'text', class: 'hp', tabindex: '-1', autocomplete: 'off', 'aria-hidden': 'true' });
  const msg = h('p', { class: 'muted' });
  const send = h('button', { class: 'primary', text: 'Send', onclick: async () => {
    if (text.value.trim().length < 2) { msg.textContent = 'Write a few words first.'; return; }
    send.disabled = true;
    const r = await api(`/api/g/${encodeURIComponent(G.slug)}/feedback`, { method: 'POST', body: { name: name.value, contact: contact.value, text: text.value, website: trap.value } });
    if (r.ok) { closeSheet(); toast('Thank you, your message was sent'); }
    else { send.disabled = false; msg.textContent = typeof r.data === 'string' && r.data ? r.data : r.status === 429 ? 'Too many messages just now. Try again in a minute.' : 'Could not send. Try again.'; }
  } });
  const sheet = h('div', { id: 'sheet', class: 'sheet-backdrop', onclick: (e) => { if (e.target.id === 'sheet') closeSheet(); } },
    h('div', { class: 'sheet', role: 'dialog', 'aria-label': 'Message the photographer' },
      h('div', { class: 'sheet-grab' }),
      h('h3', { text: 'Message the photographer' }),
      h('div', { class: 'form1' }, text, name, contact, trap), msg,
      h('div', { class: 'row sheet-actions' }, send, h('button', { text: 'Close', onclick: closeSheet }))));
  sheet._key = (e) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); closeSheet(); } };
  document.addEventListener('keydown', sheet._key, true);
  document.body.append(sheet);
  text.focus();
}

// Share: the address of the gallery (or of the open section), a message ready to paste, and a QR code to show or print.
function openShareSheet(section) {
  closeSheet();
  let scope = section ? section.folder : '';
  const sections = G.sections || [];
  const urlOf = () => G.shareUrl + (scope ? '#s=' + encodeURIComponent(scope) : '');
  const qrOf = () => `/api/g/${encodeURIComponent(G.slug)}/qr` + (scope ? '?section=' + encodeURIComponent(scope) : '');
  const titleOf = () => { const s = sections.find(x => x.folder === scope); return s ? `${G.title} - ${s.title}` : G.title; };
  const copy = async (text, what) => { try { await navigator.clipboard.writeText(text); toast('Copied ' + what); } catch { prompt('Copy this', text); } };

  const link = h('input', { type: 'text', readonly: true, 'aria-label': 'Link', class: 'share-link' });
  const qr = h('img', { class: 'share-qr', alt: 'QR code for the link', width: 220, height: 220 });
  const printLink = h('a', { class: 'btn', target: '_blank', rel: 'noopener', text: 'Open QR to print' });
  const who = { 0: 'Anyone with the link can open it.', 1: 'Anyone with the link can open it.', 2: 'People will need the password or a share link.', 3: 'Only the people on the list can open it, after signing in.' }[G.visibility];
  const draw = () => { link.value = urlOf(); qr.src = qrOf(); printLink.href = qrOf(); };
  const pick = sections.length > 1 ? h('label', { class: 'share-pick' }, 'Share ',
    h('select', { 'aria-label': 'What to share', onchange: (e) => { scope = e.target.value; draw(); } },
      h('option', { value: '', text: 'The whole gallery', selected: !scope }),
      ...sections.map(s => h('option', { value: s.folder, text: s.title, selected: s.folder === scope })))) : null;
  draw();
  const sheet = h('div', { id: 'sheet', class: 'sheet-backdrop', onclick: (e) => { if (e.target.id === 'sheet') closeSheet(); } },
    h('div', { class: 'sheet', role: 'dialog', 'aria-label': 'Share' },
      h('div', { class: 'sheet-grab' }),
      h('h3', { text: 'Share' }),
      pick,
      h('div', { class: 'row' }, link, h('button', { class: 'primary', text: 'Copy link', onclick: () => copy(urlOf(), 'the link') })),
      h('div', { class: 'share-qr-box' }, qr),
      who ? h('p', { class: 'muted', text: who }) : null,
      h('div', { class: 'row sheet-actions' },
        h('button', { text: 'Copy a message', onclick: () => copy(`${titleOf()}: ${urlOf()}`, 'the message') }), printLink,
        h('button', { text: 'Close', onclick: closeSheet }))));
  sheet._key = (e) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); closeSheet(); } };
  document.addEventListener('keydown', sheet._key, true);
  document.body.append(sheet);
}

// ---------- save to phone ----------
// Phones that can share files (iPhone and Android browsers) can put photos straight into the photo app through the
// share sheet ("Save image"), which is much easier than a ZIP. Only offered on touch devices that support it.
// Android Chrome shares at most 10 files and 50 MB at a time, so a batch stays under both.
const PHONE_BATCH = 10, PHONE_BATCH_BYTES = 45 * 1024 * 1024;
function phoneSaveSupported() {
  try {
    return matchMedia('(pointer: coarse)').matches && !!navigator.canShare &&
      navigator.canShare({ files: [new File([new Uint8Array(1)], 'x.jpg', { type: 'image/jpeg' })] });
  } catch { return false; }
}

// Starts a save (one download on a share link, like a ZIP) and walks the visitor through it in batches: the photos
// of a batch are fetched first, then one tap hands them to the share sheet, because phones only open it from a tap.
async function startPhoneSave(body, box, opts = {}) {
  const r = await api(`/api/g/${encodeURIComponent(G.slug)}/phone`, { method: 'POST', body });
  if (!r.ok) {
    toast(r.status === 410 ? 'No downloads left on your link' : typeof r.data === 'string' && r.data ? r.data : 'Could not start the save. Try again.');
    return false;
  }
  const { token, photos } = r.data;
  let next = 0, files = null, first = true;
  const status = h('p', { 'aria-live': 'polite' });
  const bar = h('progress', { max: photos.length, value: 0, class: 'phone-progress' });
  const saveBtn = h('button', { class: 'primary', disabled: true });
  const zipBtn = G.allowZip && (body.section != null || body.player || (body.ids && body.ids.length > 1)) ? h('button', { text: 'Download as a ZIP instead', onclick: () => {
    const q = new URLSearchParams({ size: G.allowOriginal ? 'original' : String(Math.max(...G.sizes)), fmt: G.formats[0] || 'png' });
    if (body.section != null) q.set('section', body.section);
    else if (body.player) q.set('player', body.player);
    else q.set('ids', body.ids.join(','));
    if (body.curated) q.set('curated', 'true');
    location.href = `/api/g/${encodeURIComponent(G.slug)}/zip?${q}`; closeSheet();
  } }) : null;
  const fileFor = async (p) => {
    const res = await fetch(`/dl/${p.id}/phone?t=${encodeURIComponent(token)}`, { credentials: 'same-origin' });
    if (!res.ok) throw new Error(res.status === 410 ? 'expired' : 'failed');
    const blob = await res.blob();
    const name = blob.type === 'image/jpeg' && !/\.jpe?g$/i.test(p.name) ? p.name.replace(/\.[^.]+$/, '') + '.jpg' : p.name;
    return new File([blob], name, { type: blob.type || 'image/jpeg' });
  };
  // A batch is up to PHONE_BATCH photos and PHONE_BATCH_BYTES; a photo that would go over the size is kept for the next batch.
  let carry = null;
  const range = () => photos.length > 1 ? `Photos ${next + 1} to ${next + files.length} of ${photos.length}` : 'The photo';
  const prepare = async () => {
    saveBtn.disabled = true;
    saveBtn.textContent = 'Getting photos ready…';
    status.textContent = photos.length > 1 ? `Getting photos ready from ${next + 1} of ${photos.length}…` : 'Getting the photo ready…';
    files = [];
    let bytes = 0;
    try {
      for (let i = next; i < photos.length && files.length < PHONE_BATCH; i++) {
        const f = carry || await fileFor(photos[i]);
        carry = null;
        if (files.length && bytes + f.size > PHONE_BATCH_BYTES) { carry = f; break; }
        files.push(f); bytes += f.size; bar.value = next + files.length;
      }
      // the phone has the last word on what it will share: drop photos from the end until it agrees
      while (files.length > 1 && navigator.canShare && !navigator.canShare({ files })) { carry = files.pop(); }
    } catch (e) {
      status.textContent = e.message === 'expired' ? 'This save has expired. Close and start again.' : 'A photo could not be fetched. Check your connection and try again.';
      saveBtn.textContent = 'Try again'; saveBtn.disabled = false; saveBtn.onclick = prepare;
      return;
    }
    status.textContent = photos.length > 1
      ? `${range()} are ready. Tap the button, then choose "Save images" (or "Save to Photos").`
      : 'Ready. Tap the button, then choose "Save image" (or "Save to Photos").';
    saveBtn.textContent = files.length === 1 ? 'Save the photo' : `Save ${files.length} photos`;
    saveBtn.disabled = false;
    saveBtn.onclick = share;
    // When the photos came quickly enough that the tap which started the save still counts, open the share sheet
    // straight away and skip the extra tap. Phones only open it from a fresh tap, so otherwise the button waits.
    if (first && navigator.userActivation && navigator.userActivation.isActive) { first = false; share(); }
    first = false;
  };
  let sharing = false;
  const share = async () => {
    if (sharing) return;   // a second tap while the share sheet is opening would make the phone refuse both
    sharing = true;
    try {
      await navigator.share({ files });
    } catch (e) {
      const name = e && e.name;
      if (name === 'AbortError') status.textContent = 'Not saved yet. Tap the button to try again.';
      else if (name === 'NotAllowedError') status.textContent = 'Tap the button to open the share sheet.';   // the phone wants a fresh tap
      else status.textContent = `Your phone would not open the share sheet for these photos (${name || 'unknown error'}).` + (zipBtn ? ' You can download them as a ZIP instead.' : '');
      return;
    } finally { sharing = false; }
    next += files.length; files = null;
    if (next >= photos.length) { closeSheet(); toast(photos.length === 1 ? 'Saved to your phone' : `${plural(photos.length, 'photo')} saved to your phone`); if (opts.onDone) opts.onDone(); return; }
    prepare();
  };
  box.replaceChildren(h('div', { class: 'sheet-grab' }), h('h3', { text: 'Save to phone' }), bar, status,
    h('div', { class: 'row sheet-actions' }, saveBtn, zipBtn,
      opts.more ? h('button', { text: 'Sizes and formats…', onclick: opts.more }) : null,
      h('button', { text: 'Close', onclick: closeSheet })));
  prepare();
  return true;
}

// One tap on a phone: straight to saving into the photo app, without the download sheet and its choices.
// `more` opens the full download sheet instead (sizes, formats, RAW), which is also used when the license must be agreed first.
async function quickPhoneSave(body, more, onDone) {
  if (license.enabled && license.require && !license.accepted) { more(); return; }
  closeSheet();
  const box = h('div', { class: 'sheet', role: 'dialog', 'aria-label': 'Save to phone' },
    h('div', { class: 'sheet-grab' }), h('h3', { text: 'Save to phone' }), h('p', { class: 'muted', text: 'Starting…' }));
  const sheet = h('div', { id: 'sheet', class: 'sheet-backdrop', onclick: (e) => { if (e.target.id === 'sheet') closeSheet(); } }, box);
  sheet._key = (e) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); closeSheet(); } };
  document.addEventListener('keydown', sheet._key, true);
  document.body.append(sheet);
  if (!(await startPhoneSave(body, box, { more, onDone }))) closeSheet();
}

function openDownloadSheet(opts = {}) {
  closeSheet();
  if (!G.allowDownload) return;
  const photo = opts.photo || null;
  const zipWord = phoneSaveSupported() ? '' : ' (ZIP)';   // on a phone the same choices also save to the photo app
  const scopes = [];
  if (photo) scopes.push(['photo', `This photo – ${photo.name}`]);
  if (opts.section && G.allowZip) scopes.push(['section', `${opts.section.title}${zipWord}`]);
  const pl = G.player, plCount = pl ? G.photos.filter(p => p.approved && hasTag(p, pl.tag) && !(G.curatedOnly && (G.hidesRaw ? G.hidesRaw(p) : p.rawOnly))).length : 0;
  if (pl && plCount && G.allowZip) scopes.push(['player', `All photos of ${pl.label} (${plCount})`]);
  if (G.allowZip && sel.size) scopes.push(['selected', `Selected photos (${sel.size})`]);
  if (G.allowZip && favs.size) scopes.push(['favorites', `My favorites (${favs.size})`]);
  if (G.allowZip) scopes.push(['all', 'Whole gallery' + zipWord]);
  if (!scopes.length) { toast('Nothing to download'); return; }
  let scope = scopes.some(s => s[0] === opts.scope) ? opts.scope : scopes[0][0];

  const scopeBox = h('div', { class: 'sheet-scopes' });
  // The RAW files of the edited photos come along by default wherever the gallery offers them (the admin always may).
  const canRaw = (G.allowRaw || G.admin) && G.photos.some(p => p.raw && !p.rawOnly);
  const size = h('select'), fmt = h('select'), rawBox = h('input', { type: 'checkbox', checked: true });
  const rawRow = h('label', { class: 'sheet-row' }, rawBox, ' Include the RAW files (where they exist)');
  const note = h('p', { class: 'muted' });
  const needAgree = license.enabled && license.require && !license.accepted;
  const agreeBox = h('input', { type: 'checkbox' });
  const agreeRow = needAgree ? h('div', { class: 'license-agree' },
    h('label', { class: 'sheet-row' }, agreeBox, h('span', {}, ' I have read and agree to the ', h('a', { href: '/license', target: '_blank', rel: 'noopener', text: license.title || 'license agreement' }), ': personal, non-commercial use only.'))) : null;
  const agreed = () => !needAgree || agreeBox.checked;
  const rawBtn = photo && photo.raw && G.allowRaw ? h('a', { class: 'btn', href: `/dl/${photo.id}/raw`, text: 'Download the RAW file',
    onclick: async (e) => {
      e.preventDefault();
      if (!agreed()) { toast('Please agree to the license first'); return; }
      if (needAgree && !(await recordLicenseAcceptance())) return;
      location.href = `/dl/${photo.id}/raw`;
    } }) : null;

  const fillSizes = () => {
    const keep = size.value;
    size.replaceChildren();
    if (G.allowOriginal && !(scope === 'photo' && photo.rawOnly)) size.append(h('option', { value: 'original', text: 'Original file (untouched)' }));
    for (const px of G.sizes) size.append(h('option', { value: px, text: `${px}px on the long edge` }));
    if ([...size.options].some(o => o.value === keep)) size.value = keep;
    fmt.disabled = size.value === 'original';
  };
  for (const f of G.formats) fmt.append(h('option', { value: f, text: fmtLabels[f] || f }));
  const sync = () => {
    fillSizes();
    rawRow.classList.toggle('hidden', !(canRaw && scope !== 'photo'));
    note.textContent = (G.watermarkDownload ? 'Downloads carry a watermark, so the original file is not offered. ' : '') + 'Resized copies are lossless.';
  };
  scopeBox.replaceChildren(...scopes.map(([v, t]) => h('label', { class: 'sheet-row' },
    h('input', { type: 'radio', name: 'scope', value: v, checked: v === scope, onchange: () => { scope = v; sync(); } }), ' ' + t)));
  size.addEventListener('change', () => { fmt.disabled = size.value === 'original'; });
  sync();

  const go = async () => {
    if (!agreed()) { toast('Please agree to the license first'); return; }
    if (needAgree && !(await recordLicenseAcceptance())) return;
    const q = new URLSearchParams({ size: size.value, fmt: fmt.value });
    if (scope === 'photo') { location.href = `/dl/${photo.id}?${q}`; closeSheet(); return; }
    if (rawBox.checked && canRaw) q.set('raw', 'true');
    if (G.curatedOnly && (scope === 'section' || scope === 'player' || scope === 'all')) q.set('curated', 'true');
    if (scope === 'section') q.set('section', opts.section.folder);
    else if (scope === 'player') q.set('player', pl.tag);
    else if (scope !== 'all') {
      const ids = scope === 'selected' ? [...sel] : [...favs];
      if (ids.length > 500) { toast('Choose 500 photos or fewer at a time'); return; }
      q.set('ids', ids.join(','));
    }
    location.href = `/api/g/${encodeURIComponent(G.slug)}/zip?${q}`;
    closeSheet();
    toast('Your download is starting…');
  };

  // Save to phone: the same photos, straight into the phone's photo app (sizes and formats do not apply)
  const phoneBody = () => {
    if (scope === 'photo') return { ids: [photo.id] };
    if (scope === 'section') return { section: opts.section.folder, curated: !!G.curatedOnly };
    if (scope === 'player') return { player: pl.tag, curated: !!G.curatedOnly };
    const ids = scope === 'selected' ? [...sel] : scope === 'favorites' ? [...favs] : G.photos.filter(p => p.approved && !(G.curatedOnly && (G.hidesRaw ? G.hidesRaw(p) : p.rawOnly))).map(p => p.id);
    return { ids };
  };
  const phoneOK = phoneSaveSupported();
  const phoneGo = phoneOK ? h('button', { class: 'primary', text: 'Save to phone', onclick: async () => {
    if (!agreed()) { toast('Please agree to the license first'); return; }
    if (needAgree && !(await recordLicenseAcceptance())) return;
    const body = phoneBody();
    if (body.ids && body.ids.length > 500) { toast('Choose 500 photos or fewer at a time'); return; }
    phoneGo.disabled = true;
    if (!(await startPhoneSave(body, sheet.querySelector('.sheet')))) phoneGo.disabled = false;
  } }) : null;
  const dlGo = h('button', { class: phoneOK ? '' : 'primary', text: phoneOK ? 'Download file' : 'Download', onclick: go });
  const sheet = h('div', { id: 'sheet', class: 'sheet-backdrop', onclick: (e) => { if (e.target.id === 'sheet') closeSheet(); } },
    h('div', { class: 'sheet', role: 'dialog', 'aria-label': 'Download' },
      h('div', { class: 'sheet-grab' }),
      h('h3', { text: 'Download' }),
      scopes.length > 1 ? scopeBox : h('p', { text: scopes[0][1] }),
      h('div', { class: 'sheet-fields' }, h('label', {}, 'Size', size), h('label', {}, 'Format', fmt)),
      rawRow, note, agreeRow,
      license.enabled && !needAgree ? h('p', { class: 'muted' }, 'Downloads are for personal, non-commercial use. See the ', h('a', { href: '/license', target: '_blank', rel: 'noopener', text: license.title || 'license' }), '.') : null,
      G.link && G.link.remaining !== null && G.link.remaining !== undefined ? h('p', { class: 'muted', text: `${G.link.remaining} downloads remaining on your link` }) : null,
      phoneOK ? h('p', { class: 'muted', text: 'Save to phone puts the photos in your phone\'s photo app. Download file gives you the size and format chosen above.' }) : null,
      h('div', { class: 'row sheet-actions' }, phoneGo, dlGo, rawBtn, h('button', { text: 'Close', onclick: closeSheet }))));
  const syncGo = () => { dlGo.disabled = !agreed(); if (phoneGo) phoneGo.disabled = !agreed(); };
  agreeBox.addEventListener('change', syncGo); syncGo();
  sheet._key = (e) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); closeSheet(); } };
  document.addEventListener('keydown', sheet._key, true);
  document.body.append(sheet);
}

// Details of a photo: each file behind it (the image and its RAW, if any) with the metadata that file carries.
// Returns the nodes for the panel that sits beside the image in the viewer, or null when they cannot be loaded.
// --- comments in the viewer ---
const cmErr = (r, fallback) => r && r.data && typeof r.data === 'object' && r.data.error ? r.data.error : typeof (r && r.data) === 'string' && r.data ? r.data : fallback;
const cmWhen = (iso) => new Date(iso + (/Z$/.test(iso) ? '' : 'Z')).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

// The comments for one photo, plus the box to write one. Returns the nodes for the side panel; `changed` redraws it after any change.
async function commentsPanel(photo, changed) {
  const base = `/api/g/${encodeURIComponent(G.slug)}/photo/${photo.id}/comments`;
  const r = await api(base);
  if (!r.ok) return [h('p', { class: 'muted', text: 'Comments are not available for this photo.' })];
  const d = r.data, me = d.me;
  if (!d.enabled) return [h('p', { class: 'muted', text: G.admin ? 'Comments are switched off for this photo or its gallery. Use the buttons under the photo to switch them on.' : 'Comments are switched off for this photo.' })];
  photo.comments = d.comments.length;

  const out = [];
  const msg = h('div', { class: 'cm-msg' });
  let replyTo = null;
  const byId = new Map(d.comments.map(c => [c.id, c]));

  const card = (c) => {
    const body = h('div', { class: 'cm-text', text: c.text });
    const head = h('div', { class: 'cm-head' },
      c.isAdmin ? h('span', { class: 'cm-badge', text: 'Photographer' }) : h('strong', { text: c.author }),
      h('span', { class: 'muted', text: ' ' + cmWhen(c.at) + (c.edited ? ' (edited)' : '') }));
    const acts = h('div', { class: 'cm-acts' });
    if (me.canPost) acts.append(h('button', { class: 'linkish', text: 'Reply', onclick: () => { replyTo = c; drawComposer(); box.focus(); } }));
    if (c.mine && c.canChangeUntil && new Date(c.canChangeUntil + (/Z$/.test(c.canChangeUntil) ? '' : 'Z')) > new Date()) {
      acts.append(
        h('button', { class: 'linkish', text: 'Edit', onclick: () => {
          const ta = h('textarea', { rows: 3, maxlength: 1000, 'aria-label': 'Edit your comment' }); ta.value = c.text;
          const err = h('div', { class: 'cm-msg' });
          body.replaceChildren(ta, err, h('div', { class: 'cm-acts' },
            h('button', { class: 'primary', text: 'Save', onclick: async () => {
              const e = await api(`${base}/${c.id}`, { method: 'PUT', body: { text: ta.value } });
              if (e.ok) changed(); else err.textContent = cmErr(e, 'Could not save.');
            } }),
            h('button', { text: 'Cancel', onclick: () => body.replaceChildren(c.text) })));
          ta.focus();
        } }),
        h('button', { class: 'linkish', text: 'Delete', onclick: async () => {
          if (!confirm('Delete this comment?')) return;
          const e = await api(`${base}/${c.id}`, { method: 'DELETE' });
          if (e.ok) changed(); else msg.textContent = cmErr(e, 'Could not delete.');
        } }));
    }
    if (me.admin) {
      acts.append(...[
        h('button', { class: 'linkish', text: c.hidden ? 'Show again' : 'Hide', onclick: async () => {
          const e = await api(`/api/admin/comments/${c.id}/hidden`, { method: 'PUT', body: { hidden: !c.hidden } });
          if (e.ok) changed(); else msg.textContent = cmErr(e, 'Could not change it.');
        } }),
        c.mine && c.canChangeUntil ? null : h('button', { class: 'linkish', text: 'Delete', onclick: async () => {
          if (!confirm('Delete this comment? It stays in the comment log.')) return;
          const e = await api(`/api/admin/comments/${c.id}`, { method: 'DELETE' });
          if (e.ok) changed(); else msg.textContent = cmErr(e, 'Could not delete.');
        } }),
        c.isAdmin ? null : h('button', { class: 'linkish', text: 'Block this person', onclick: async () => {
          const hideAll = confirm('Stop ' + c.author + ' from commenting?\n\nPress OK to also hide all their other comments, or Cancel to go on without that.');
          if (!confirm('Block ' + c.author + ' from commenting on this site?' + (hideAll ? ' Their other comments will be hidden.' : '') + '\nYou can undo this under Comments in the admin menu.')) return;
          const e = await api(`/api/admin/comments/${c.id}/block`, { method: 'POST', body: { reason: '', hideAll } });
          if (e.ok) changed(); else msg.textContent = cmErr(e, 'Could not block.');
        } })].filter(Boolean));
    }
    return h('div', { class: 'cm' + (c.isAdmin ? ' cm-admin' : '') + (c.hidden ? ' cm-hidden' : '') },
      head,
      c.hidden ? h('div', { class: 'cm-reply muted', text: 'Hidden: visitors cannot see this comment.' }) : null,
      c.replyTo ? h('div', { class: 'cm-reply muted', text: '↩ in reply to ' + c.replyTo.author }) : null,
      body, acts);
  };

  const list = h('div', { class: 'cm-list' }, d.comments.length ? d.comments.map(card) : h('p', { class: 'muted', text: 'No comments yet.' }));
  out.push(h('p', { class: 'muted', text: plural(d.comments.length, 'comment') }), list);

  const box = h('textarea', { rows: 3, maxlength: 1000, placeholder: 'Write a comment...', 'aria-label': 'Your comment' });
  const composer = h('div', { class: 'cm-compose' });
  const drawComposer = () => {
    const post = h('button', { class: 'primary', text: 'Post', onclick: async () => {
      post.disabled = true;
      const e = await api(base, { method: 'POST', body: { text: box.value, replyTo: replyTo ? replyTo.id : null } });
      post.disabled = false;
      if (e.ok) changed(); else msg.textContent = cmErr(e, 'Could not post.');
    } });
    composer.replaceChildren(...[
      replyTo ? h('div', { class: 'cm-replying' }, '↩ Replying to ' + replyTo.author + ' ', h('button', { class: 'linkish', text: 'Cancel', onclick: () => { replyTo = null; drawComposer(); } })) : null,
      box, h('div', { class: 'cm-acts' }, post, h('span', { class: 'muted', text: me.admin ? 'Posting as the photographer' : 'Posting as ' + me.name + '. ' }),
        me.admin ? null : h('button', { class: 'linkish', text: 'Change name', onclick: () => { nameForm(); } }))].filter(Boolean));
  };

  const nameForm = () => {
    const input = h('input', { type: 'text', maxlength: 40, value: me.name || me.suggestedName || '', 'aria-label': 'Your display name', placeholder: 'Your name' });
    composer.replaceChildren(
      h('p', { text: 'Choose the name to show on your comments. It is a name, not your email address, and others will see it.' }), input,
      h('div', { class: 'cm-acts' }, h('button', { class: 'primary', text: 'Save name', onclick: async () => {
        const e = await api('/api/me/display-name', { method: 'PUT', body: { name: input.value } });
        if (e.ok) changed(); else msg.textContent = cmErr(e, 'Could not save the name.');
      } }), me.name ? h('button', { text: 'Cancel', onclick: drawComposer }) : null));
    input.focus();
  };

  if (me.canPost) drawComposer();
  else if (me.verified && !me.name) nameForm();
  else if (!me.signedIn) composer.replaceChildren(me.canSignIn
    ? h('p', {}, h('a', { class: 'btn primary', href: '/auth/login?next=' + encodeURIComponent(location.pathname), text: 'Sign in to comment' }))
    : h('p', { class: 'muted', text: 'Only the photographer can write comments here.' }));
  else if (me.blocked) composer.replaceChildren(h('p', { class: 'muted', text: 'You can no longer comment on this site.' }));
  else composer.replaceChildren(h('p', { class: 'muted', text: 'Your email address is not verified by the sign-in provider, so you cannot comment yet.' }));
  out.push(composer, msg);
  return out;
}

let openPlayersOnce = false;
async function photoDetails(photo) {
  const r = await api(`/api/g/${encodeURIComponent(G.slug)}/photo/${photo.id}/info`);
  if (!r.ok) return null;
  const d = r.data;
  const table = (fields) => h('table', { class: 'info-table' }, Object.entries(fields).map(([k, v]) => h('tr', {}, h('th', { text: k }), h('td', { text: String(v) }))));
  const version = (v) => h('div', { class: 'info-version' }, h('h4', { text: `${v.role}: ${v.file}` }),
    Object.entries(v.groups).map(([g, fields]) => h('details', {}, h('summary', { text: g }), table(fields))));
  // every section starts folded; the ones a visitor opens or closes stay that way for the next photo and the next visit
  return [...photoSections(photo),
    ...(d.versions.length ? d.versions.map(version) : [h('p', { class: 'muted', text: 'No details could be read for this photo.' })]),
    h('p', { class: 'muted', text: 'Where the photo was taken is not shown to visitors.' })];
}

// Gallery tags as a line of #labels (empty when the gallery has none).
function tagChips(g) {
  return tagLine(g.tags, galleryTagEdit(g));
}

// Tag chips with a + button. Typing offers the tags already on the site; Enter or a comma adds the typed tag,
// Backspace on an empty box removes the last chip. names() returns the current list.
function tagEditor(initial, onChange, opts = {}) {
  let names = [...new Set(initial)];
  let known = [];
  const clean = (s) => String(s || '').trim().replace(/^#+/, '').replace(/\s+/g, ' ').slice(0, 40).trim();
  const has = (n) => names.some(x => x.toLowerCase() === n.toLowerCase());
  const chips = h('div', { class: 'tag-chips' });
  const addBox = h('input', { type: 'text', maxlength: 40, placeholder: 'Type a tag', 'aria-label': 'New tag', autocomplete: 'off' });
  const list = h('div', { class: 'tag-suggest', role: 'listbox' });
  const addRow = h('div', { class: 'tag-add' }, addBox, list);
  addRow.hidden = true;
  const draw = () => {
    chips.replaceChildren(...names.map(n => {
      const chip = h('span', { class: 'tag-chip' }, '#' + n,
        h('button', { type: 'button', class: 'tag-x', 'aria-label': 'Remove ' + n, text: '×', onclick: () => { names = names.filter(x => x !== n); draw(); emit(); } }));
      chip.style.setProperty('--tag-c', tagColor(n));   // the page's CSP forbids style attributes, so set it through the style object
      return chip;
    }));
  };
  const emit = () => { if (onChange) onChange(); };
  const suggest = () => {
    const q = clean(addBox.value).toLowerCase();
    const pool = [...known].sort((a, b) => (b.photos + b.galleries) - (a.photos + a.galleries) || a.name.localeCompare(b.name)).map(t => t.name).filter(n => !has(n) && (!q || n.toLowerCase().includes(q)));
    list.replaceChildren(...pool.slice(0, 8).map(n => h('button', { type: 'button', class: 'tag-option', text: n,
      // mousedown keeps focus in the box so the list stays open until the tag is picked
      onmousedown: (e) => { e.preventDefault(); add(n); } })));
    list.hidden = pool.length === 0;
  };
  const add = (raw) => {
    const name = clean(raw);
    if (name && !has(name)) {
      names.push(known.find(t => t.name.toLowerCase() === name.toLowerCase())?.name || name);
      draw(); emit();
    }
    addBox.value = '';
    suggest();
    addBox.focus();
  };
  const closeAdd = () => { addRow.hidden = true; addBox.value = ''; };
  const openAdd = async () => {
    addRow.hidden = false;
    addBox.focus();
    const r = await api('/api/admin/tags' + (opts.gallery != null ? '?gallery=' + opts.gallery : ''));   // a gallery's box offers only its own team's player tags
    if (r.ok && Array.isArray(r.data)) { known = r.data; for (const t of known) if (t.color) tagColorMap[t.name.toLowerCase()] = t.color; draw(); }
    suggest();
  };
  addBox.addEventListener('input', suggest);
  addBox.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(addBox.value); }
    else if (e.key === 'Backspace' && !addBox.value && names.length) { names.pop(); draw(); emit(); }
  });
  addBox.addEventListener('blur', () => setTimeout(() => { if (!opts.open && document.activeElement !== addBox) closeAdd(); }, 150));
  draw();
  const wrap = h('div', { class: 'tag-editor' + (opts.open ? ' open' : '') }, chips,
    opts.open ? null : h('button', { type: 'button', class: 'tag-plus', title: 'Add a tag', 'aria-label': 'Add a tag', text: '+', onclick: openAdd }), addRow);
  if (opts.open) openAdd();
  wrap.names = () => {
    const pending = clean(addBox.value);
    return pending && !has(pending) ? [...names, pending] : [...names];
  };
  return wrap;
}

// ---- Players in one photo (the photo viewer) ----
// Follow a player: when the gallery allows it, a signed-in parent gets an email (at most once a day) when new photos of
// the chosen player are tagged. G.follow is null when the gallery does not offer it; following lists jersey numbers.
function followButton(c, redraw) {
  if (!G.follow) return null;
  const on = (G.follow.following || []).includes(c.number);
  const signedIn = me && me.signedIn;
  if (!signedIn) return me && me.sso ? h('a', { class: 'btn player-follow', href: '/auth/login?next=' + encodeURIComponent(location.pathname),
    title: `Sign in to get an email when there are new photos of ${c.label}`, text: `Sign in to follow ${c.label}` }) : null;
  return h('button', { class: 'player-follow' + (on ? ' on' : ''), 'aria-pressed': on ? 'true' : 'false',
    title: on ? `You get an email when there are new photos of ${c.label}. Tap to stop.` : `Get an email when there are new photos of ${c.label}, at most once a day`,
    text: on ? `✓ Following ${c.label}` : `Follow ${c.label}`,
    onclick: () => toggleFollow(c, on, redraw) });
}
async function toggleFollow(c, on, redraw) {
  const r = await api(`/api/g/${encodeURIComponent(G.slug)}/follow`, { method: 'POST', body: { tag: c.tag, follow: !on } });
  if (!r.ok) { toast(r.status === 401 ? 'Sign in to follow a player.' : aiErr(r)); return; }
  G.follow.following = r.data.following || [];
  if (me) me.follow = true;
  toast(on ? `You no longer follow ${c.label}.` : `Following ${c.label} in every gallery of the team. You will get an email when new photos are added, at most once a day.`);
  if (redraw) redraw();
}

// Player tags are ordinary tags; G.players lists the gallery's player chips. They show in their own row, apart from the other tags.
const isPlayerTag = (n) => (G && G.players || []).some(c => c.tag.toLowerCase() === String(n).toLowerCase());
const playersOn = (p) => (G && G.players || []).filter(c => hasTag(p, c.tag));
const playersPath = (p) => `/api/g/${encodeURIComponent(G.slug)}/photo/${p.id}/players`;
const pendingByPhoto = new Map();   // admin: suggestions waiting on each photo, fetched as photos are shown

// a new player tag joins the gallery's chips, labelled like the others
function learnPlayerChips(chips) {
  if (!G) return;
  G.players = G.players || [];
  const short = G.players.every(c => c.label.startsWith('#'));
  for (const c of chips || []) if (!G.players.some(x => x.tag.toLowerCase() === c.tag.toLowerCase()))
    G.players.push({ tag: c.tag, label: short ? '#' + c.number : c.tag, number: c.number });
  G.players.sort((a, b) => (parseInt(a.number, 10) - parseInt(b.number, 10)) || (a.number.length - b.number.length));
}

function playerSourceText(s) {
  if (s.source && s.source.startsWith('parent ')) return 'from ' + s.source.slice(7);
  if (s.source === 'admin') return 'added by hand';
  return `auto ${s.confidence}%` + (s.unsure ? ', partly hidden' : '');
}

// approve or reject waiting suggestions, then refresh the photo's tags
async function reviewPhotoPlayers(p, approve, reject, redraw) {
  const r = await api('/api/admin/players/review', { method: 'POST', body: { approve, reject } });
  if (!r.ok) { toast('Could not save. Try again.'); return false; }
  const d = await api(playersPath(p));
  if (d.ok) { if (d.data.tags) p.tags = d.data.tags; learnPlayerChips(d.data.players); pendingByPhoto.set(p.id, d.data.pending || []); }
  if (redraw) redraw();
  return true;
}

// The row under the photo: every player tagged in it; for the admin also the waiting suggestions (dashed, with ✓ and ×)
// and "+ Tag players"; for a signed-in parent, when the gallery allows it, "Tag a player".
function photoPlayersRow(p, redraw) {
  // a parent can only tag once signed in, so without sign-in set up the button is not offered
  const can = G && (G.playerTagging === 'admin' || (G.playerTagging === 'suggest' && me && (me.sso || me.signedIn))) ? G.playerTagging : null;
  const on = playersOn(p);
  const isAdmin = can === 'admin';
  const pending = isAdmin ? pendingByPhoto.get(p.id) : null;
  if (isAdmin && pending === undefined) {
    pendingByPhoto.set(p.id, []);   // asked once per photo
    api(playersPath(p)).then(d => { if (d.ok && d.data.pending && d.data.pending.length) { pendingByPhoto.set(p.id, d.data.pending); redraw(); } });
  }
  if (!on.length && !can) return null;
  const chip = (c) => {
    const following = G.follow && (G.follow.following || []).includes(c.number);
    const el = G.follow && me && me.signedIn
      ? h('button', { type: 'button', class: 'lb-player lb-follow' + (following ? ' on' : ''), 'aria-pressed': following ? 'true' : 'false',
          title: following ? `Following ${c.label}: you get an email about new photos. Tap to stop.` : `Follow ${c.label}: get an email about new photos, at most once a day`,
          text: (following ? '★ ' : '☆ ') + c.label,
          onclick: (e) => { e.stopPropagation(); toggleFollow(c, following, redraw); } })
      : h('span', { class: 'lb-player', text: c.label, title: c.tag });
    el.style.setProperty('--tag-c', tagColor(c.tag));
    if (!isAdmin) return el;
    // the admin removes a wrong tag right here, one player at a time
    return h('span', { class: 'lb-player-tagged' }, el, h('button', { type: 'button', class: 'lb-player-no', title: `Remove ${c.label}: not in this photo`, 'aria-label': `Remove ${c.label}`, text: '×',
      onclick: async (e) => {
        e.stopPropagation();
        const r = await api(`/api/admin/photos/${p.id}/players`, { method: 'POST', body: { remove: [c.number] } });
        if (!r.ok) { toast(typeof r.data === 'string' ? r.data : 'Could not save. Try again.'); return; }
        p.tags = r.data.tags; learnPlayerChips(r.data.players); redraw(); toast(`Removed ${c.label}`);
      } }));
  };
  const checking = isAdmin && recheckingPhotos.has(p.id) ? h('span', { class: 'muted', text: 'Checking again…' }) : null;
  const waiting = (pending || []).filter(s => !on.some(c => c.number === s.number)).map(s => h('span', { class: 'lb-player waiting', title: playerSourceText(s) },
    h('span', { text: '#' + s.number + (s.source && s.source.startsWith('parent ') ? ' ?' : '') }),
    h('button', { type: 'button', class: 'lb-player-ok', title: 'Approve: #' + s.number + ' is in this photo', 'aria-label': 'Approve #' + s.number, text: '✓',
      onclick: (e) => { e.stopPropagation(); reviewPhotoPlayers(p, [s.id], [], redraw); } }),
    h('button', { type: 'button', class: 'lb-player-no', title: 'Reject', 'aria-label': 'Reject #' + s.number, text: '×',
      onclick: (e) => { e.stopPropagation(); reviewPhotoPlayers(p, [], [s.id], redraw); } })));
  const add = can ? h('button', { type: 'button', class: 'lb-player-add', text: isAdmin ? (on.length ? '+' : '+ Tag players') : 'Tag a player',
    title: isAdmin ? 'Tag or untag players in this photo' : 'Say who is in this photo', onclick: (e) => { e.stopPropagation(); playersSheet(p, redraw); } }) : null;
  return h('div', { class: 'lb-players', role: 'group', 'aria-label': 'Players in this photo' },
    on.length || waiting.length ? h('span', { class: 'lb-players-lead', text: 'Players' }) : null, ...on.map(chip), ...waiting, add, checking);
}

// The admin sent one photo back through automatic tagging: follow it until the check ends, then show the new suggestions.
const recheckingPhotos = new Set();
async function recheckPhoto(p, redraw) {
  const r = await api(`/api/admin/photos/${p.id}/players/recheck`, { method: 'POST' });
  if (!r.ok) { toast(typeof r.data === 'string' ? r.data : 'Could not start the check. Try again.'); return false; }
  recheckingPhotos.add(p.id);
  toast('Checking this photo again');
  if (redraw) redraw();
  const started = Date.now();
  const poll = async () => {
    const d = await api(playersPath(p));
    if (d.ok && d.data.checking && Date.now() - started < 5 * 60000) { setTimeout(poll, 3000); return; }
    recheckingPhotos.delete(p.id);
    if (d.ok) {
      if (d.data.tags) p.tags = d.data.tags;
      learnPlayerChips(d.data.players);
      pendingByPhoto.set(p.id, d.data.pending || []);
      const n = (d.data.pending || []).length;
      toast(n ? `Check done: ${n} suggestion${n === 1 ? '' : 's'} to review` : 'Check done: nothing new found');
    }
    if (redraw) redraw();
  };
  setTimeout(poll, 3000);
  return true;
}

// Tag several players at once. The admin's choice applies straight away (a number not on the roster waits under that number
// until the player is added); a signed-in parent's goes to the photographer for review.
async function playersSheet(p, redraw) {
  closeSheet();
  const d = await api(playersPath(p));
  if (!d.ok || !d.data.roster) { toast('Could not load the players.'); return; }
  const isAdmin = d.data.can === 'admin';
  const tagged = new Set((d.data.players || []).map(x => x.number));
  const waitingNums = new Set((d.data.pending || []).map(x => x.number));
  const picked = new Set(isAdmin ? tagged : []);
  const msg = h('p', { class: 'muted' });
  const grid = h('div', { class: 'player-pick', role: 'group', 'aria-label': 'Players' });
  const draw = () => grid.replaceChildren(...d.data.roster.map(c => {
    const done = !isAdmin && tagged.has(c.number);
    const on = done || picked.has(c.number);
    const el = h('button', { type: 'button', class: 'player-chip' + (on ? ' on' : '') + (!isAdmin && waitingNums.has(c.number) ? ' waiting' : ''), 'aria-pressed': on ? 'true' : 'false', disabled: done,
      title: done ? 'Already tagged' : c.tag, text: c.label,
      onclick: () => { picked.has(c.number) ? picked.delete(c.number) : picked.add(c.number); draw(); } });
    el.style.setProperty('--tag-c', tagColor(c.tag));
    return el;
  }));
  draw();
  const extra = isAdmin ? h('input', { type: 'text', inputmode: 'numeric', placeholder: 'e.g. 44, 18', 'aria-label': 'Numbers not on the roster' }) : null;
  const pendingList = isAdmin && (d.data.pending || []).length ? h('div', { class: 'sheet-field' }, h('span', { text: 'Waiting for review' }),
    ...d.data.pending.map(s => h('div', { class: 'row player-wait-row' },
      h('span', { text: `#${s.number} · ${playerSourceText(s)}` + (s.note ? ` · ${s.note}` : '') }),
      h('button', { text: 'Approve', onclick: async () => { if (await reviewPhotoPlayers(p, [s.id], [], redraw)) playersSheet(p, redraw); } }),
      h('button', { text: 'Reject', onclick: async () => { if (await reviewPhotoPlayers(p, [], [s.id], redraw)) playersSheet(p, redraw); } })))) : null;
  const note = isAdmin ? 'Tap every player in the photo, then Save. Tap a lit chip to untag that player.'
    : !d.data.signedIn ? 'Sign in to tag players. The photographer checks each tag before it appears.'
    : 'Tap every player you can see, then Send. The photographer checks them before they appear.';
  const submit = async () => {
    if (isAdmin) {
      const add = [...picked].filter(n => !tagged.has(n)).concat((extra.value.match(/\d{1,3}/g) || []).filter(n => !picked.has(n)));
      const remove = [...tagged].filter(n => !picked.has(n));
      if (!add.length && !remove.length) { closeSheet(); return; }
      const r = await api(`/api/admin/photos/${p.id}/players`, { method: 'POST', body: { add, remove } });
      if (!r.ok) { msg.textContent = typeof r.data === 'string' ? r.data : 'Could not save. Try again.'; return; }
      p.tags = r.data.tags; learnPlayerChips(r.data.players);
      closeSheet(); redraw();
      toast(r.data.held && r.data.held.length ? `Saved. #${r.data.held.join(', #')} waits in Players until added to the team.` : 'Players saved');
      return;
    }
    if (!picked.size) { msg.textContent = 'Tap a player first.'; return; }
    const r = await api(`${playersPath(p)}/suggest`, { method: 'POST', body: { numbers: [...picked] } });
    if (r.status === 401) { msg.textContent = 'Sign in to tag players.'; return; }
    if (r.status === 429) { msg.textContent = 'That is a lot of tags at once. Try again in a minute.'; return; }
    if (!r.ok) { msg.textContent = 'Could not send. Try again.'; return; }
    closeSheet(); toast(r.data.suggested ? 'Thanks. The photographer will check your tags.' : 'Those players were already suggested.');
  };
  const sheet = h('div', { id: 'sheet', class: 'sheet-backdrop', onclick: (e) => { if (e.target.id === 'sheet') closeSheet(); } },
    h('div', { class: 'sheet', role: 'dialog', 'aria-label': 'Players in this photo' },
      h('div', { class: 'sheet-grab' }), h('h3', { text: isAdmin ? 'Players in this photo' : 'Who is in this photo?' }),
      grid,
      extra ? h('label', { class: 'sheet-field' }, 'Numbers not on the roster yet (they wait until you add the player)', extra) : null,
      pendingList,
      h('p', { class: 'muted', text: note }), msg,
      h('div', { class: 'row sheet-actions' },
        isAdmin || d.data.signedIn ? h('button', { class: 'primary', text: isAdmin ? 'Save' : 'Send', onclick: submit }) : null,
        isAdmin ? h('button', { text: d.data.checking || recheckingPhotos.has(p.id) ? 'Checking…' : '↻ Check again', disabled: !!d.data.checking || recheckingPhotos.has(p.id),
          title: 'Send just this photo through automatic tagging again (and rewrite its AI description). Tags you set stay; earlier AI suggestions still waiting are replaced.',
          onclick: async () => { if (await recheckPhoto(p, redraw)) closeSheet(); } })
          : !d.data.signedIn && me && me.sso ? h('a', { class: 'btn primary', href: '/auth/login?next=' + encodeURIComponent(location.pathname), text: 'Sign in' }) : null,
        h('button', { text: 'Close', onclick: closeSheet }))));
  sheet._key = (e) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); closeSheet(); } else if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') { e.preventDefault(); submit(); } };
  document.addEventListener('keydown', sheet._key, true);
  document.body.append(sheet);
}

// The folded sections at the top of a photo's details: its description (the admin edits it in place), its players
// (tag, follow), its other tags, and its caption and alt text.
function photoSections(photo) {
  const isAdmin = !!(me && me.admin);
  // opened from the gallery's Players review ("open"): the Players section starts unfolded
  const openPl = openPlayersOnce; openPlayersOnce = false;
  const sec = (title, body) => {
    const d = h('details', { class: 'info-sec' }, h('summary', { text: title }), body);
    if (title === 'Players' && openPl) { d.open = true; d._pgOpen = true; }   // not folded back by the remembered state
    return d;
  };

  const descBox = h('div', { class: 'info-desc' });
  const drawDesc = () => {
    const notes = (photo.descriptionNotes || '').trim();
    const who = !isAdmin ? ''
      : photo.descriptionSource === 'admin' ? 'Written by you. If players are tagged later, the AI rewrites it and keeps your facts.'
      : photo.descriptionSource === 'ai' && notes ? 'Rewritten by AI from your notes after a retag, keeping your facts.'
      : photo.descriptionSource === 'ai' ? 'Written by AI. Edit it to add facts the AI should keep (like "warm-ups").' : '';
    if (!isAdmin) { descBox.replaceChildren(h('p', { text: photo.description || 'No description yet.' })); return; }
    const ta = h('textarea', { rows: 4, maxlength: 400, 'aria-label': 'Description' }); ta.value = photo.description || '';
    const msg = h('span', { class: 'muted', role: 'status' });
    const save = async (text) => {
      const r = await api(`/api/g/${encodeURIComponent(G.slug)}/photo/${photo.id}/suggest`, { method: 'POST', body: { description: text } });
      if (!r.ok || !r.data || !r.data.applied) { msg.textContent = 'Could not save. Try again.'; return; }
      photo.description = r.data.description; photo.descriptionSource = r.data.descriptionSource; photo.descriptionNotes = r.data.descriptionNotes;
      drawDesc(); toast(text ? 'Saved' : 'The AI will write a new description shortly');
    };
    descBox.replaceChildren(ta,
      h('div', { class: 'row' },
        h('button', { class: 'primary', text: 'Save', onclick: () => save(ta.value.trim()) }),
        photo.descriptionSource === 'admin' || photo.description ? h('button', { text: 'Let the AI write it', title: 'Clear it and your notes; the AI writes a new one from scratch within a minute or so', onclick: () => save('') }) : null,
        msg),
      who ? h('p', { class: 'muted', text: who }) : null,
      photo.descriptionSource === 'ai' && notes && notes !== photo.description ? h('p', { class: 'muted', text: `Your notes: ${notes}` }) : null);
  };
  drawDesc();

  const playersBox = h('div');
  const drawPlayers = () => { playersBox.replaceChildren(photoPlayersRow(photo, () => { if (playersBox.isConnected) drawPlayers(); }) || h('p', { class: 'muted', text: 'No players tagged.' })); };
  drawPlayers();

  const tagsBox = h('div');
  const drawTags = () => tagsBox.replaceChildren(tagLine(photo.tags, { ...photoTagEdit(photo), hide: isPlayerTag, onSaved: (t) => { photo.tags = t; drawTags(); drawPlayers(); } }) || h('p', { class: 'muted', text: 'No tags.' }));
  drawTags();

  const capBox = h('div', {},
    h('p', { text: photo.caption || 'No caption.' }),
    h('p', { class: 'muted', text: photo.altText ? `Alt text: ${photo.altText}` : 'No alt text.' }),
    h('button', { text: isAdmin ? 'Edit' : 'Suggest a change', onclick: () => captionSheet(photo) }));

  return [sec('Description', descBox), sec('Players', playersBox), sec('Tags', tagsBox), sec('Caption and alt text', capBox)];
}

// Edit (the photographer) or suggest (a signed-in visitor, who the photographer then reviews like a merge).
function captionSheet(photo) {
  closeSheet();
  const isAdmin = !!(me && me.admin), signedIn = !!(me && me.signedIn);
  const caption = h('input', { type: 'text', maxlength: 120, value: photo.caption || '', 'aria-label': 'Caption' });
  const alt = h('textarea', { rows: 3, maxlength: 300, 'aria-label': 'Alt text' });
  alt.value = photo.altText || '';
  const tags = isAdmin ? tagEditor(photo.tags || [], null, { gallery: G && G.id }) : null;
  const desc = null;   // the description is edited in place, in the viewer's Details
  const msg = h('span', { class: 'muted' });
  const note = isAdmin ? 'Your changes apply straight away.'
    : signedIn ? 'Your suggestion goes to the photographer, who approves it before it appears.'
    : me && me.sso ? 'Sign in to suggest a change.' : 'Only the photographer can change this.';
  const submit = async () => {
    const r = await api(`/api/g/${encodeURIComponent(G.slug)}/photo/${photo.id}/suggest`, { method: 'POST', body: { caption: caption.value, alt: alt.value, description: desc ? desc.value : null } });
    if (r.status === 401) { msg.textContent = 'Sign in to suggest a change.'; return; }
    if (!r.ok) { msg.textContent = 'Could not save. Try again.'; return; }
    if (tags) { const tr = await api(`/api/admin/photos/${photo.id}/tags`, { method: 'PUT', body: { names: tags.names() } }); if (tr.ok) photo.tags = tr.data; }
    if (r.data && r.data.applied) { photo.caption = r.data.caption; photo.altText = r.data.alt; closeSheet(); toast('Saved'); if (lb && lb.drawCaption) lb.drawCaption(); if (lb && lb.drawDetails) lb.drawDetails(); return; }
    msg.textContent = r.data && r.data.suggested ? 'Thanks. The photographer will review it.' : 'Nothing new to suggest.';
  };
  const sheet = h('div', { id: 'sheet', class: 'sheet-backdrop', onclick: (e) => { if (e.target.id === 'sheet') closeSheet(); } },
    h('div', { class: 'sheet', role: 'dialog', 'aria-label': 'Caption' },
      h('div', { class: 'sheet-grab' }), h('h3', { text: isAdmin ? 'Edit caption' : 'Suggest a caption' }),
      h('label', { class: 'sheet-field' }, 'Caption', caption),
      h('label', { class: 'sheet-field' }, 'Alt text (describes the photo for screen readers)', alt),
      desc ? h('label', { class: 'sheet-field' }, photo.descriptionSource === 'ai' ? 'Scene description, for search (written by AI; your edit stays as you write it, and clearing it has the AI write a new one)' : 'Scene description, for search (clear it to have the AI write one)', desc) : null,
      tags ? h('div', { class: 'sheet-field' }, h('span', { text: 'Tags' }), tags) : null,
      h('p', { class: 'muted', text: note }), msg,
      h('div', { class: 'row sheet-actions' }, h('button', { class: 'primary', text: isAdmin ? 'Save' : 'Send suggestion', onclick: submit }), h('button', { text: 'Close', onclick: closeSheet }))));
  sheet._key = (e) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); closeSheet(); } };
  document.addEventListener('keydown', sheet._key, true);
  document.body.append(sheet);
}

// Admin: add tags to, or take tags off, every selected photo at once. Other tags on those photos are left alone.
function bulkTagSheet() {
  closeSheet();
  const ids = [...sel];
  if (!ids.length) { toast('Tick some photos first'); return; }
  const add = tagEditor([], null, { open: true, gallery: G && G.id });
  const remove = tagEditor([], null, { open: true });
  const msg = h('span', { class: 'muted' });
  const submit = async () => {
    const a = add.names(), r = remove.names();
    if (!a.length && !r.length) { msg.textContent = 'Pick a tag to add or remove.'; return; }
    const res = await api('/api/admin/photos/tags', { method: 'POST', body: { photoIds: ids, add: a, remove: r } });
    if (!res.ok) { msg.textContent = 'Could not save. Try again.'; return; }
    const lower = (x) => x.toLowerCase();
    for (const p of G.photos) if (ids.includes(p.id)) {
      const cur = (p.tags || []).filter(t => !r.some(x => lower(x) === lower(t)));
      for (const t of a) if (!cur.some(x => lower(x) === lower(t))) cur.push(t);
      p.tags = cur.sort();
    }
    closeSheet(); toast(`Tags updated on ${plural(res.data.photos, 'photo')}`);
  };
  const sheet = h('div', { id: 'sheet', class: 'sheet-backdrop', onclick: (e) => { if (e.target.id === 'sheet') closeSheet(); } },
    h('div', { class: 'sheet', role: 'dialog', 'aria-label': 'Tag photos' },
      h('div', { class: 'sheet-grab' }), h('h3', { text: `Tag ${plural(ids.length, 'photo')}` }),
      h('div', { class: 'sheet-field' }, h('span', { text: 'Add these tags' }), add),
      h('div', { class: 'sheet-field' }, h('span', { text: 'Remove these tags' }), remove),
      h('p', { class: 'muted', text: 'Type a tag and press Enter. A new name creates the tag. Other tags on the photos stay as they are.' }), msg,
      h('div', { class: 'row sheet-actions' }, h('button', { class: 'primary', text: 'Apply', onclick: submit }), h('button', { text: 'Close', onclick: closeSheet }))));
  sheet._key = (e) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); closeSheet(); } };
  document.addEventListener('keydown', sheet._key, true);
  document.body.append(sheet);
}

function uploadControl(slug) {
  const file = h('input', { type: 'file', accept: 'image/*,.cr2,.cr3,.nef,.arw,.dng,.raf,.orf,.rw2', multiple: true, class: 'hidden' });
  const label = h('span', { class: 'muted' });
  file.addEventListener('change', async () => {
    let ok = 0, fail = 0;
    for (const f of file.files) {
      label.textContent = `Uploading ${ok + fail + 1}/${file.files.length}...`;
      const fd = new FormData(); fd.append('file', f);
      const r = await api(`/api/g/${encodeURIComponent(slug)}/upload`, { method: 'POST', form: fd });
      if (r.ok) ok++; else { fail++; toast(`${f.name}: ${typeof r.data === 'string' ? r.data : 'failed (' + r.status + ')'}`); }
    }
    label.textContent = `${ok} uploaded${fail ? ', ' + fail + ' failed' : ''}${G.uploadsModerated && ok ? ' (awaiting approval)' : ''}`;
    file.value = '';
    if (ok && !G.uploadsModerated) route(true);
  });
  return h('div', { class: 'dlbar' }, h('button', { text: 'Upload photos', onclick: () => file.click() }), file, label);
}

// ---------- lightbox / slideshow ----------
// Every photo has its own address (/g/<slug>/p/<id>). Opening the viewer adds one history entry, moving between
// photos only replaces the address, so Back (or the mouse Back button) returns straight to the grid.
const gridPath = () => '/g/' + encodeURIComponent(G.slug);
const photoPath = (p) => gridPath() + '/p/' + p.id;
const photoTitle = (p) => `${p.name}${G.photos.filter(x => x.name === p.name).length > 1 ? ` (#${p.id})` : ''} - ${G.title}`;
function syncViewer(pid, mode = 'sync') {
  if (!pid) { closeLightbox(); return; }
  let i = G.list.findIndex(p => p.id === pid);
  if (i < 0 && G.revealAll) { G.revealAll(pid); i =G.list.findIndex(p => p.id === pid); }
  if (i < 0) { history.replaceState(null, '', gridPath()); closeLightbox(); return; }
  if (lb) lb.show(i, false); else openLightbox(i, false, mode);
}
function requestClose() {
  if (!lb) return;
  if (history.state && history.state.viewer) history.back();      // popstate closes the viewer
  else { history.replaceState(null, '', gridPath()); closeLightbox(); }
}
let lb = null;
function openLightbox(index, play, mode = 'push') {
  const list = G.list; if (!list.length) return;
  if (mode === 'push') history.pushState({ viewer: 1 }, '', photoPath(list[index]));
  const root = $('#lightbox'); root.classList.remove('hidden', 'idle', 'chrome-hidden'); root.replaceChildren();
  document.body.style.overflow = 'hidden';

  const act = (icon, label) => { const i = h('span', { class: 'ic', text: icon }), l = h('span', { class: 'lbl', text: label }); return { el: h('button', { class: 'lb-act' }, i, l), i, l }; };
  const img = h('img', { alt: '', draggable: 'false' });
  const title = h('div', { class: 'lb-title' });
  const captionEl = h('div', { class: 'lb-caption hidden' });
  const counter = h('div', { class: 'lb-count' });
  const closeBtn = h('button', { class: 'lb-close', 'aria-label': 'Close', text: '✕' });
  const prev = h('button', { class: 'nav prev', text: '‹', 'aria-label': 'Previous' });
  const next = h('button', { class: 'nav next', text: '›', 'aria-label': 'Next' });
  const favA = act('♡', 'Favorite'), selA = act('☐', 'Select'), dlA = act('⬇', 'Download'), playA = act('▶', 'Play'), infoA = act('ⓘ', 'Details'), cmtA = act('💬', 'Comments');
  const speed = h('select', { 'aria-label': 'Slide time' }, [3, 5, 8, 12].map(s => h('option', { value: s, text: s + 's', selected: s === 5 })));
  const fsBtn = h('button', { class: 'lb-small', text: 'Fullscreen' });
  const adminRow = h('div', { class: 'lb-admin' });
  const stage = h('div', { class: 'stage' }, prev, img, next);
  const details = h('aside', { class: 'lb-details hidden', 'aria-label': 'Photo details' });
  const actions = h('div', { class: 'lb-actions' }, favA.el, selA.el);
  if (G.allowDownload) actions.append(dlA.el);
  if (G.allowComments) actions.append(cmtA.el);
  actions.append(infoA.el);
  actions.append(playA.el);
  root.append(
    h('div', { class: 'lb-top' }, h('div', { class: 'lb-info' }, title, counter), closeBtn),
    h('div', { class: 'lb-main' }, stage, details),
    h('div', { class: 'lb-bottom' }, captionEl, actions, h('div', { class: 'lb-extra' }, speed, fsBtn), adminRow));
  lb = { i: index, timer: null, idle: null, playing: false, lastSeen: null };

  // zoom / pan state of the current photo
  const z = { s: 1, x: 0, y: 0, hi: false };
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const apply = (animate) => { img.style.transition = animate ? 'transform .2s ease' : 'none'; img.style.transform = `translate(${z.x}px, ${z.y}px) scale(${z.s})`; };
  const clampPan = () => {
    const mx = Math.max(0, (img.clientWidth * z.s - stage.clientWidth) / 2), my = Math.max(0, (img.clientHeight * z.s - stage.clientHeight) / 2);
    z.x = clamp(z.x, -mx, mx); z.y = clamp(z.y, -my, my);
  };
  const resetZoom = () => { z.s = 1; z.x = z.y = 0; z.hi = false; apply(false); };
  const cur = () => list[lb.i];
  const zoomAt = (ns, cx, cy, animate) => {
    ns = clamp(ns, 1, 6);
    const k = ns / z.s;
    z.x = cx - (cx - z.x) * k; z.y = cy - (cy - z.y) * k; z.s = ns;
    if (z.s <= 1.02) { z.s = 1; z.x = z.y = 0; }
    clampPan(); apply(animate);
    if (z.s > 1.6 && !z.hi && viewKind() === 'mid') { z.hi = true; img.src = photoUrl(cur(), 'view'); }   // sharper image once zoomed in
  };
  const centre = (e) => { const r = stage.getBoundingClientRect(); return [e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2]; };

  // only a caption you wrote sits under the photo; the description, players and tags are in Details, to keep the photo clear
  lb.drawCaption = () => {
    const p = cur(); if (!p) return;
    captionEl.replaceChildren(...(p.caption ? [h('div', { text: p.caption })] : []));
    captionEl.classList.toggle('hidden', !p.caption);
  };
  const show = (i, updateUrl = true) => {
    lb.i = (i + list.length) % list.length;
    const p = cur();
    if (updateUrl) history.replaceState(history.state, '', photoPath(p));
    resetZoom();
    img.src = photoUrl(p, viewKind());
    if (p.id !== lb.lastSeen) { lb.lastSeen = p.id; fetch(`/api/g/${encodeURIComponent(G.slug)}/viewed/${p.id}`, { method: 'POST', headers: { 'X-Requested-With': 'pg' }, credentials: 'same-origin', keepalive: true }).catch(() => {}); }
    title.textContent = p.name;
    lb.drawCaption(); img.alt = p.altText || p.description || p.name;
    document.title = photoTitle(p); counter.textContent = `${lb.i + 1} / ${list.length}`;
    lb.sync(); lb.drawDetails();
    const n = list[(lb.i + 1) % list.length]; new Image().src = photoUrl(n, viewKind());   // preload
  };
  lb.sync = () => {
    const p = cur(); if (!p) return;
    const fav = favs.has(p.id), chosen = sel.has(p.id);
    favA.i.textContent = fav ? '♥' : '♡'; favA.l.textContent = (fav ? 'Favorited' : 'Favorite') + (G.showLikeCounts && p.likes > 0 ? ' · ' + p.likes : ''); favA.el.classList.toggle('on', fav);
    favA.el.classList.toggle('hidden', G.allowLikes === false);
    cmtA.l.textContent = 'Comments' + (p.comments > 0 ? ' · ' + p.comments : '');
    cmtA.el.classList.toggle('hidden', !G.allowComments || (p.commentsOff && !G.admin));
    selA.i.textContent = chosen ? '☑' : '☐'; selA.l.textContent = chosen ? 'Selected' : 'Select'; selA.el.classList.toggle('on', chosen);
    const unlink = G.admin && p.raw && !p.rawOnly
      ? h('button', { class: 'danger', text: 'Unlink RAW', onclick: async () => { if (confirm('Unlink the RAW from this photo?')) { await api(`/api/admin/photos/${p.id}/link-raw`, { method: 'DELETE' }); route(true); } } })
      : null;
    const coverBtn = G.admin && p.approved
      ? h('button', { text: G.cover === p.id ? '★ Gallery cover' : 'Set as gallery cover', disabled: G.cover === p.id, onclick: async () => {
          const r = await api(`/api/admin/galleries/${G.id}/cover`, { method: 'PUT', body: { photoId: p.id } });
          if (r.ok) { G.cover = p.id; toast('Gallery cover updated'); lb.sync(); } else toast('Could not set cover');
        } })
      : null;
    const cmtSwitch = G.admin && G.allowComments
      ? h('button', { text: p.commentsOff ? 'Comments are off here: turn on' : 'Turn comments off for this photo', onclick: async () => {
          const r = await api(`/api/admin/photos/${p.id}/comments`, { method: 'PUT', body: { off: !p.commentsOff } });
          if (r.ok) { p.commentsOff = r.data.commentsOff; lb.sync(); lb.drawDetails(); } else toast('Could not change that');
        } })
      : null;
    adminRow.replaceChildren(...[adminStatus(G, G.admin, false), coverBtn, cmtSwitch, unlink].filter(Boolean));
  };
  favA.el.onclick = () => toggleFav(cur());
  selA.el.onclick = () => toggleSel(cur());
  // On a phone the button saves the photo straight into the photo app; "Sizes and formats…" there opens the full sheet.
  const phoneSave = phoneSaveSupported();
  if (phoneSave) { dlA.i.textContent = '⬇'; dlA.l.textContent = 'Save'; dlA.el.title = 'Save to your phone'; }
  dlA.el.onclick = () => {
    const p = cur();
    if (phoneSave) quickPhoneSave({ ids: [p.id] }, () => openDownloadSheet({ photo: p }));
    else openDownloadSheet({ photo: p });
  };
  // The details open in a panel beside the photo (under it on a phone) and follow the photo as you move through the gallery.
  let panelKind = 'info';
  // whether the panel was open (and which one) is remembered, so it opens again on the next photo, gallery or visit
  const setDetails = (open, kind = panelKind) => {
    panelKind = kind;
    try { localStorage.setItem('pg-lb-panel', open ? kind : ''); } catch { }
    details.classList.toggle('hidden', !open); root.classList.toggle('has-details', open);
    infoA.el.classList.toggle('open', open && kind === 'info'); cmtA.el.classList.toggle('open', open && kind === 'comments');
    resetZoom(); lb.drawDetails();
  };
  lb.drawDetails = async () => {
    const p = cur();
    if (!p || details.classList.contains('hidden')) return;
    const head = h('div', { class: 'lb-details-head' }, h('h3', { text: panelKind === 'comments' ? 'Comments' : p.name }), h('button', { text: 'Close', onclick: () => setDetails(false) }));
    details.replaceChildren(head, h('p', { class: 'muted', text: 'Loading...' }));
    const kind = panelKind;
    const body = kind === 'comments' ? await commentsPanel(p, () => { lb.sync(); lb.drawDetails(); }) : await photoDetails(p);
    if (kind !== panelKind) return;
    if (kind === 'comments') lb.sync();   // the count on the button
    if (!lb || cur() !== p || details.classList.contains('hidden')) return;   // moved on while it loaded
    details.replaceChildren(head, ...(body || [h('p', { class: 'muted', text: 'Details are not available for this photo.' })]));
    details.scrollTop = 0;
  };
  infoA.el.onclick = () => setDetails(details.classList.contains('hidden') || panelKind !== 'info', 'info');
  cmtA.el.onclick = () => setDetails(details.classList.contains('hidden') || panelKind !== 'comments', 'comments');

  const stop = () => { lb.playing = false; clearInterval(lb.timer); playA.i.textContent = '▶'; playA.l.textContent = 'Play'; };
  const start = () => { lb.playing = true; playA.i.textContent = '❚❚'; playA.l.textContent = 'Pause'; clearInterval(lb.timer); lb.timer = setInterval(() => show(lb.i + 1), Number(speed.value) * 1000); };
  playA.el.onclick = () => lb.playing ? stop() : start();
  speed.onchange = () => { if (lb.playing) start(); };
  prev.onclick = () => show(lb.i - 1); next.onclick = () => show(lb.i + 1);
  lb.show = show;
  closeBtn.onclick = requestClose;
  fsBtn.onclick = () => document.fullscreenElement ? document.exitFullscreen() : root.requestFullscreen?.();
  const wake = () => { if (!lb) return; root.classList.remove('idle'); clearTimeout(lb.idle); lb.idle = setTimeout(() => lb.playing && root.classList.add('idle'), 3000); };
  root.onmousemove = wake;
  lb.key = (e) => {
    if (!lb) return;
    if (e.target.tagName === 'SELECT' || e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    if (e.key === 'Escape') requestClose();
    else if (e.key === 'ArrowRight') show(lb.i + 1);
    else if (e.key === 'ArrowLeft') show(lb.i - 1);
    else if (e.key === ' ') { e.preventDefault(); lb.playing ? stop() : start(); }
    else if (e.key === 'f') fsBtn.click();
    else if (e.key === 'h' && G.allowLikes !== false) toggleFav(cur());
    else if (e.key === '+' || e.key === '=') zoomAt(z.s * 1.3, 0, 0, true);
    else if (e.key === '-') zoomAt(z.s / 1.3, 0, 0, true);
    else if (e.key === '0') resetZoom();
    wake();
  };
  document.addEventListener('keydown', lb.key);

  // --- touch, pen and mouse gestures: swipe, pinch, double-tap, drag-to-pan, wheel zoom ---
  const ptrs = new Map();
  let g = null, lastTap = 0, tapTimer = null;
  const dist = () => { const [a, b] = [...ptrs.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  stage.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.nav')) return;
    try { stage.setPointerCapture(e.pointerId); } catch { /* synthetic or already released */ }
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, type: e.pointerType });
    if (ptrs.size === 2) g = { kind: 'pinch', d: dist(), moved: true };
    else if (ptrs.size === 1) g = { kind: 'drag', ox: z.x, oy: z.y, moved: false, t: Date.now() };
  });
  stage.addEventListener('pointermove', (e) => {
    const p = ptrs.get(e.pointerId); if (!p || !g) return;
    p.x = e.clientX; p.y = e.clientY;
    if (g.kind === 'pinch' && ptrs.size === 2) {
      const d = dist(), [a, b] = [...ptrs.values()], r = stage.getBoundingClientRect();
      zoomAt(z.s * d / g.d, (a.x + b.x) / 2 - r.left - r.width / 2, (a.y + b.y) / 2 - r.top - r.height / 2, false);
      g.d = d;
    } else if (g.kind === 'drag' && ptrs.size === 1) {
      const dx = p.x - p.sx, dy = p.y - p.sy;
      if (Math.abs(dx) + Math.abs(dy) > 8) g.moved = true;
      if (z.s > 1) { z.x = g.ox + dx; z.y = g.oy + dy; clampPan(); apply(false); }
      else if (g.moved && p.type !== 'mouse') { img.style.transition = 'none'; img.style.transform = `translate(${dx}px, ${Math.max(0, dy) * 0.6}px)`; g.dx = dx; g.dy = dy; }
    }
  });
  const end = (e) => {
    const p = ptrs.get(e.pointerId); if (!p) return;
    ptrs.delete(e.pointerId);
    if (!g) return;
    if (g.kind === 'pinch') { if (ptrs.size < 2) g = ptrs.size === 1 ? { kind: 'drag', ox: z.x, oy: z.y, moved: true } : null; if (g && ptrs.size === 1) { const q = [...ptrs.values()][0]; q.sx = q.x; q.sy = q.y; } return; }
    if (g.kind === 'drag') {
      const moved = g.moved, dx = g.dx || 0, dy = g.dy || 0; g = null;
      if (!moved) {                                    // a tap
        if (p.type === 'mouse') return;
        const now = Date.now();
        if (now - lastTap < 300) { clearTimeout(tapTimer); lastTap = 0; const [cx, cy] = centre(e); zoomAt(z.s > 1 ? 1 : 2.5, cx, cy, true); }
        else { lastTap = now; tapTimer = setTimeout(() => root.classList.toggle('chrome-hidden'), 280); }
        return;
      }
      if (p.type === 'mouse') { apply(true); return; }
      if (z.s === 1) {
        if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.3) show(lb.i + (dx < 0 ? 1 : -1));
        else if (dy > 110 && dy > Math.abs(dx) * 1.3) requestClose();
        else apply(true);
      }
    }
  };
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', (e) => { ptrs.delete(e.pointerId); g = null; apply(true); });
  stage.addEventListener('dblclick', (e) => { if (e.pointerType === 'touch') return; const [cx, cy] = centre(e); zoomAt(z.s > 1 ? 1 : 2.5, cx, cy, true); });
  stage.addEventListener('wheel', (e) => { e.preventDefault(); const [cx, cy] = centre(e); zoomAt(z.s * (e.deltaY < 0 ? 1.18 : 1 / 1.18), cx, cy, false); }, { passive: false });

  show(index, false); if (play) { start(); } wake();
  let remembered = ''; try { remembered = localStorage.getItem('pg-lb-panel') || ''; } catch { }
  // /g/<slug>/p/<id>#players (the "open" link in the gallery's Players review): Details open on the photo's players
  if (location.hash === '#players' && me && me.admin) { openPlayersOnce = true; setDetails(true, 'info'); }
  else if (remembered) setDetails(true, remembered === 'comments' && G.allowComments ? 'comments' : 'info');
}
function closeLightbox() {
  const root = $('#lightbox');
  if (!lb) return;
  clearInterval(lb.timer); clearTimeout(lb.idle);
  document.removeEventListener('keydown', lb.key);
  if (document.fullscreenElement) document.exitFullscreen();
  closeSheet();
  root.classList.add('hidden'); root.replaceChildren(); document.body.style.overflow = ''; lb = null;
  if (galleryView && G) document.title = G.title;
}

// ---------- admin ----------
// Every admin page is drawn inside a shell: a menu on the left, the page in the middle.
const DOCS = 'https://github.com/Darroll/PhotoGallery/blob/main/docs/';
// Where the Troubleshooting page explains each Overview check.
const helpFor = { library: 'permission-denied-or-the-backup-or-uploads-check-is-red', datadir: 'permission-denied-or-the-backup-or-uploads-check-is-red', backup: 'permission-denied-or-the-backup-or-uploads-check-is-red',
  folders: 'the-gallery-is-empty-or-photos-are-missing', thumbs: 'photos-show-grey-boxes-or-load-slowly', proxy: 'every-visitor-shows-the-same-ip-or-rate-limits-hit-everybody',
  reach: 'the-public-address-check-is-red', email: 'emails-are-not-sent', sso: 'sign-in-sso-fails', adminpw: 'i-cannot-sign-in-to-admin' };
const helpHref = (id) => id === 'exposure' ? DOCS + 'GETTING-STARTED.md#5-let-people-outside-your-home-reach-it' : DOCS + 'TROUBLESHOOTING.md' + (helpFor[id] ? '#' + helpFor[id] : '');
const adminNav = [
  { href: '/admin', key: 'overview', label: 'Overview' },
  { href: '/admin/galleries', key: 'galleries', label: 'Galleries' },
  { href: '/admin/stats', key: 'stats', label: 'Statistics' },
  { href: '/admin/comments', key: 'comments', label: 'Comments' },
  { href: '/admin/feedback', key: 'feedback', label: 'Messages' },
  { heading: 'Settings' },
  { href: '/admin/settings', key: 'settings/general', label: 'Site and appearance' },
  { href: '/admin/settings/watermark', key: 'settings/watermark', label: 'Watermark' },
  { href: '/admin/settings/review', key: 'settings/review', label: 'Caption suggestions' },
  { href: '/admin/settings/tags', key: 'settings/tags', label: 'Tags' },
  { href: '/admin/settings/groups', key: 'settings/groups', label: 'Groups' },
  { href: '/admin/settings/license', key: 'settings/license', label: 'License' },
  { href: '/admin/settings/privacy', key: 'settings/privacy', label: 'Privacy' },
  { href: '/admin/settings/visitor-stats', key: 'settings/visitor-stats', label: 'Visitor tracking' },
  { href: '/admin/settings/email', key: 'settings/email', label: 'Email alerts' },
  { href: '/admin/settings/sso', key: 'settings/sso', label: 'Sign-in (SSO)' },
  { href: '/admin/settings/ai', key: 'settings/ai', label: 'Automatic tagging' },
  { href: '/admin/settings/teams', key: 'settings/teams', label: 'Teams' },
  { href: '/admin/settings/presets', key: 'settings/presets', label: 'Gallery presets' },
  { href: '/admin/settings/library', key: 'settings/library', label: 'Library and schedule' },
  { href: '/admin/settings/cache', key: 'settings/cache', label: 'Thumbnail cache' },
  { heading: 'Help' },
  { href: '/admin/setup', key: 'setup', label: 'Setup guide' },
  { external: DOCS + 'GETTING-STARTED.md', label: 'Getting started' },
  { external: DOCS + 'TROUBLESHOOTING.md', label: 'Troubleshooting' },
  { external: 'https://github.com/Darroll/PhotoGallery/issues/new/choose', label: 'Report a problem' }];

// Signs in the admin if needed, then draws the shell and returns the middle column (null when the sign-in page was shown instead).
async function adminPage(app, key, title) {
  const meRes = await api('/api/admin/me');
  if (!meRes.data || !meRes.data.admin) { await adminLogin(app); return null; }
  if (me) me.admin = true;
  const nav = h('nav', { class: 'admin-nav', 'aria-label': 'Admin' },
    adminNav.map(n => n.heading ? h('div', { class: 'nav-heading', text: n.heading })
      : n.external ? h('a', { href: n.external, target: '_blank', rel: 'noopener', text: n.label + ' ↗' })
      : h('a', { href: n.href, class: n.key === key ? 'on' : '', 'aria-current': n.key === key ? 'page' : false, text: n.label })),
    h('div', { class: 'nav-foot' },
      h('a', { href: '/', text: 'View site' }),
      h('button', { text: 'Log out', onclick: async () => { await api('/api/admin/logout', { method: 'POST' }); route(); } })));
  const main = h('div', { class: 'admin-main' }, title ? h('h1', { text: title }) : null);
  app.append(h('div', { class: 'admin-shell' }, nav, main));
  return main;
}

const healthHeadline = { ok: 'Everything looks healthy', warn: 'A few things need your attention', bad: 'Something is wrong and needs action' };
const fmtUptime = (s) => s >= 86400 ? plural(Math.floor(s / 86400), 'day') : s >= 3600 ? plural(Math.floor(s / 3600), 'hour') : plural(Math.max(1, Math.floor(s / 60)), 'minute');

// The landing page: a quick read on whether the app is healthy. Detail lives under Statistics and Settings.
async function viewOverview(app) {
  document.title = 'Admin - ' + site.title;
  const main = await adminPage(app, 'overview', 'Overview');
  if (!main) return;
  const body = h('div');
  const diag = h('div');
  const todo = h('div');
  main.append(todo, body, diag);
  let timer;
  let lastChecks = [];
  // Builds a text block for bug reports (secrets and emails are removed on the server) and offers it to copy.
  const showDiagnostics = async () => {
    diag.replaceChildren(h('p', { class: 'muted', text: 'Gathering...' }));
    const r = await api('/api/admin/diagnostics');
    if (!r.ok) { diag.replaceChildren(h('p', { class: 'err', text: 'Could not build the diagnostics.' })); return; }
    const flagged = lastChecks.filter(c => c.status === 'warn' || c.status === 'bad');
    const text = r.data.text + '\n## Overview checks needing attention\n' +
      (flagged.length ? flagged.map(c => `- [${c.status}] ${c.label}: ${c.value}. ${c.detail}`).join('\n') : '- none') + '\n';
    const area = h('textarea', { class: 'diag-text', readonly: true, rows: 18, 'aria-label': 'Diagnostics text', value: text });
    const note = h('span', { class: 'muted' });
    const copy = async () => {
      area.focus(); area.select();
      try { await navigator.clipboard.writeText(text); note.textContent = 'Copied. Paste it into your bug report.'; }
      catch { note.textContent = 'Select all and copy (Ctrl+C), then paste it into your bug report.'; }
    };
    diag.replaceChildren(h('div', { class: 'panel' }, h('h3', { text: 'Diagnostics for a bug report' }),
      h('p', { class: 'muted', text: 'Passwords, keys, tokens and email addresses are removed. Look it over before you post it publicly.' }),
      area, h('div', { class: 'row' }, h('button', { class: 'primary', text: 'Copy', onclick: copy }), h('button', { text: 'Close', onclick: () => diag.replaceChildren() }), note)));
    area.focus(); area.select();
  };
  // Steps for a new install; gone once the essentials are done, or when the admin hides it.
  const loadChecklist = async () => {
    const r = await api('/api/admin/onboarding');
    if (!todo.isConnected || !r.ok) return;
    const d = r.data;
    if (d.wizardPending) {
      let offered = false;
      try { offered = sessionStorage.getItem('pg-setup-offered') === '1'; sessionStorage.setItem('pg-setup-offered', '1'); } catch { }
      if (!offered) { go('/admin/setup'); return; }
    }
    if (!d.showChecklist) { todo.replaceChildren(); return; }
    const need = d.steps.filter(s => !s.optional), opt = d.steps.filter(s => s.optional);
    const row = (s) => h('div', { class: 'todo-row ' + (s.done ? 'done' : '') },
      h('span', { class: 'todo-mark', 'aria-hidden': 'true', text: s.done ? '\u2713' : '\u25CB' }),
      h('div', { class: 'grow' }, h('strong', { text: s.label }), h('div', { class: 'muted', text: s.detail })),
      s.done ? null : h('a', { class: 'btn', href: s.link, text: s.id === 'gallery' ? 'Setup guide' : 'Open' }));
    todo.replaceChildren(h('div', { class: 'panel' }, h('h3', { text: 'Getting started' }),
      h('p', { class: 'muted', text: need.filter(s => s.done).length + ' of ' + need.length + ' essentials done. This goes away when they are.' }),
      ...need.map(row), h('div', { class: 'muted todo-opt', text: 'Optional' }), ...opt.map(row),
      h('div', { class: 'row' }, h('button', { text: 'Hide this', onclick: async () => { await api('/api/admin/onboarding', { method: 'PUT', body: { checklistHidden: true } }); todo.replaceChildren(); } }))));
  };
  const load = async () => {
    const r = await api('/api/admin/health');
    if (!body.isConnected) return;
    if (!r.ok) { body.replaceChildren(h('p', { class: 'err', text: 'Could not load the health checks.' })); return; }
    const d = r.data;
    lastChecks = d.checks;
    const attention = d.checks.filter(c => c.status === 'warn' || c.status === 'bad').length;
    const tile = (n, label) => h('div', { class: 'tile' }, h('div', { class: 'tile-n', text: String(n) }), h('div', { class: 'muted', text: label }));
    const groups = [...new Set(d.checks.map(c => c.group))];
    body.replaceChildren(
      h('div', { class: 'health-banner ' + d.overall },
        h('span', { class: 'dot big ' + d.overall }),
        h('div', {}, h('strong', { text: healthHeadline[d.overall] }),
          h('div', { class: 'muted', text: attention ? `${plural(attention, 'check')} to look at, ${d.checks.length - attention} fine.` : `All ${d.checks.length} checks passed.` })),
        h('span', { class: 'grow' }),
        h('button', { text: 'Copy diagnostics', title: 'A text block for bug reports, with secrets removed', onclick: showDiagnostics }),
        h('button', { text: 'Refresh', onclick: load })),
      h('div', { class: 'tiles' }, tile(d.counts.galleries, 'Galleries'), tile(d.counts.photos, 'Photos'), tile(d.counts.subscribers, 'Subscribers'),
        tile(fmtUptime(d.uptimeSeconds), 'Running for'), tile('v' + d.version, d.commit && d.commit !== 'dev' ? d.commit : 'Development build')),
      ...groups.map(grp => h('div', {}, h('h2', { text: grp }),
        h('div', { class: 'checks' }, d.checks.filter(c => c.group === grp).map(c => h('div', { class: 'check ' + c.status },
          h('div', { class: 'check-head' }, h('span', { class: 'dot ' + c.status }), h('strong', { text: c.label }), h('span', { class: 'grow' }), h('span', { class: 'check-val ' + c.status, text: c.value })),
          h('div', { class: 'muted', text: c.detail }),
          h('div', { class: 'check-links' },
            c.link ? h('a', { href: c.link, text: c.status === 'ok' || c.status === 'off' ? 'Open' : 'Fix or review' }) : null,
            c.status === 'warn' || c.status === 'bad' ? h('a', { href: helpHref(c.id), target: '_blank', rel: 'noopener', text: 'Help ↗' }) : null)))))),
      h('p', { class: 'muted', text: 'Green is fine, amber needs a look soon, red needs action, grey is switched off on purpose. Updates every minute.' }));
    clearTimeout(timer);
    timer = setTimeout(() => { if (body.isConnected) load(); }, 60000);
  };
  body.append(h('p', { class: 'muted', text: 'Checking...' }));
  loadChecklist();
  load();
}

// The first-run guide: name the site, find the photos, make a gallery, set the address. Every step can be skipped.
async function viewSetup(app) {
  document.title = 'Setup guide - ' + site.title;
  const main = await adminPage(app, 'setup', 'Setup guide');
  if (!main) return;
  const [r, folderRes] = await Promise.all([api('/api/admin/onboarding'), api('/api/admin/folders')]);
  if (!r.ok) return main.append(h('p', { class: 'err', text: 'Could not load the setup guide.' }));
  const st = r.data;
  let free = (folderRes.data || []).filter(f => !f.galleryId);
  let made = null;
  let step = 0;
  const titles = ['Name your site', 'Your photos', 'First gallery', 'Site address', 'All set'];
  const body = h('div');
  const finish = async (to) => { await api('/api/admin/onboarding', { method: 'PUT', body: { wizardDone: true } }); go(to || '/admin'); };
  main.append(h('div', { class: 'row' }, h('p', { class: 'muted grow', text: 'A few quick questions to get a first gallery on screen. Every step can be skipped and changed later.' }),
    h('button', { text: 'Skip the guide', onclick: () => finish('/admin') })), body);

  const nav = (next, opts = {}) => h('div', { class: 'row' },
    step > 0 ? h('button', { text: 'Back', onclick: () => { step--; draw(); } }) : null,
    next ? h('button', { class: 'primary', text: next.label || 'Next', onclick: next.onclick || (() => { step++; draw(); }) }) : null,
    opts.skip ? h('button', { text: 'Skip this step', onclick: () => { step++; draw(); } }) : null,
    opts.msg || null);

  const stepName = () => {
    const name = h('input', { type: 'text', value: st.siteName, maxlength: 80, 'aria-label': 'Site name' });
    const msg = h('span', { class: 'muted' });
    return [h('p', { text: 'This is the name in the page header, the browser tab and email alerts. Something like "The Smith Family Photos".' }), h('div', { class: 'row' }, name),
      nav({ onclick: async () => {
        const res = await api('/api/admin/settings/site', { method: 'PUT', body: { name: name.value } });
        if (!res.ok) { msg.textContent = 'Could not save the name.'; return; }
        st.siteName = res.data.name;
        const s = await api('/api/site'); if (s.ok) { site = s.data; renderFooter(); }
        step++; draw();
      } }, { msg })];
  };

  const stepPhotos = () => {
    const again = h('button', { text: 'Check again', onclick: async () => {
      const f = await api('/api/admin/folders'); free = (f.data || []).filter(x => !x.galleryId);
      st.library.readable = (await api('/api/admin/onboarding')).data.library.readable; draw();
    } });
    const all = folderRes.data || [];
    let info;
    if (!st.library.readable) info = [h('div', { class: 'check bad' }, h('strong', { text: 'The app cannot read your photo folder' }),
      h('div', { class: 'muted', text: 'It looks for photos in ' + st.library.path + ', which is not readable. The container runs as user nobody (uid 99), so that user needs read access to the photo share. ' }),
      h('a', { href: helpHref('library'), target: '_blank', rel: 'noopener', text: 'How to fix this ↗' })), h('div', { class: 'row' }, again)];
    else if (!all.length) info = [h('p', { text: 'No folders found yet in ' + st.library.path + '. Each folder of photos becomes one gallery. Put a folder of photos in the share you mapped to ' + st.library.path + ' on your server, then check again.' }),
      h('div', { class: 'row' }, again)];
    else info = [h('p', { text: 'The app can read ' + st.library.path + ' and found ' + plural(all.length, 'folder') + '. Each folder can become a gallery:' }),
      h('ul', { class: 'folder-list' }, all.slice(0, 15).map(f => h('li', { text: f.path + (f.galleryTitle ? ' (already the gallery "' + f.galleryTitle + '")' : '') }))),
      all.length > 15 ? h('p', { class: 'muted', text: 'and ' + (all.length - 15) + ' more.' }) : null];
    return [...info, nav({ label: free.length ? 'Next' : 'Next' })];
  };

  const stepGallery = () => {
    if (made) return [h('p', { text: 'Created "' + made.title + '" with ' + plural(made.count || 0, 'photo') + '.' }), nav({})];
    if (!free.length) return [h('p', { text: st.galleries.length ? 'Every folder already has a gallery, so there is nothing to create.' : 'There is no folder to make a gallery from yet. Go back, add a folder of photos, and check again.' }), nav({})];
    const folder = h('select', { 'aria-label': 'Folder' }, free.map(f => h('option', { value: f.path, text: f.path })));
    const nice = (p) => p.split('/').pop().replace(/[-_]+/g, ' ').trim();
    const title = h('input', { type: 'text', value: nice(free[0].path), maxlength: 100, 'aria-label': 'Gallery title' });
    folder.addEventListener('change', () => { title.value = nice(folder.value); });
    const opts = [['2', 'Private', 'only people I give the link or password to'], ['1', 'Anyone with the link', 'not listed on the home page'], ['0', 'Public', 'listed on the home page for everyone']];
    const radios = opts.map(([v, a, b]) => ({ v, el: h('input', { type: 'radio', name: 'setup-vis', value: v, checked: v === '2' }), label: a + ': ' + b }));
    const msg = h('span', { class: 'muted' });
    return [h('p', { text: 'Turn one folder into a gallery. You can change everything about it afterwards.' }),
      h('div', { class: 'row' }, h('label', {}, 'Folder ', folder)), h('div', { class: 'row' }, h('label', {}, 'Title ', title)),
      h('p', { text: 'Who can see it?' }),
      ...radios.map(x => h('div', { class: 'row' }, h('label', {}, x.el, ' ' + x.label))),
      nav({ label: 'Create gallery', onclick: async () => {
        msg.textContent = 'Reading the photos... this can take a moment.';
        const res = await api('/api/admin/galleries', { method: 'POST', body: { title: title.value, folder: folder.value, visibility: Number(radios.find(x => x.el.checked).v) } });
        if (!res.ok) { msg.textContent = typeof res.data === 'string' ? res.data : 'Could not create the gallery.'; return; }
        made = { id: res.data.gallery.id, title: res.data.gallery.title, count: res.data.gallery.count };
        step++; draw();
      } }, { skip: true, msg })];
  };

  const stepAddress = () => {
    const url = h('input', { type: 'text', value: st.siteUrl, placeholder: 'https://photos.example.com', maxlength: 200, 'aria-label': 'Site address' });
    const out = h('div');
    const msg = h('span', { class: 'muted' });
    const test = async () => {
      out.replaceChildren(h('p', { class: 'muted', text: 'Trying it...' }));
      const res = await api('/api/admin/onboarding/test', { method: 'POST', body: { url: url.value } });
      if (!res.ok) { out.replaceChildren(h('p', { class: 'err', text: typeof res.data === 'string' ? res.data : 'Could not test that address.' })); return; }
      const d = res.data;
      out.replaceChildren(h('div', { class: 'check ' + d.status },
        h('div', { class: 'check-head' }, h('span', { class: 'dot ' + d.status }), h('strong', { text: d.value })), h('div', { class: 'muted', text: d.detail })));
    };
    return [h('p', { text: 'If friends and family will open the site from outside your home, this is the address you give them, for example https://photos.example.com. It is used for links in emails, and the Overview page tests that it works. Leave it empty if you only use the site at home.' }),
      h('div', { class: 'row' }, url, h('button', { text: 'Test it', onclick: test })), out,
      nav({ label: 'Save and continue', onclick: async () => {
        const res = await api('/api/admin/onboarding/address', { method: 'PUT', body: { url: url.value } });
        if (!res.ok) { msg.textContent = typeof res.data === 'string' ? res.data : 'Could not save the address.'; return; }
        st.siteUrl = res.data.url; step++; draw();
      } }, { skip: true, msg }),
      h('p', { class: 'muted' }, 'Not sure how to make the site reachable from outside? See ', h('a', { href: DOCS + 'PROXY.md', target: '_blank', rel: 'noopener', text: 'the proxy guide ↗' }), '.')];
  };

  const stepDone = () => [
    h('p', { text: made ? 'Your site is ready. "' + made.title + '" is the first gallery.' : 'You are set up. Make a gallery whenever you are ready.' }),
    h('p', { text: 'A few things you may want next:' }),
    h('ul', {},
      made ? h('li', {}, h('a', { href: '/admin/galleries/' + made.id, text: 'Open the gallery settings' }), ' to choose who can see it and share the link.') : h('li', {}, h('a', { href: '/admin/galleries', text: 'Make a gallery' }), '.'),
      h('li', {}, h('a', { href: '/admin/settings/email', text: 'Email alerts' }), ' for new comments and guest uploads.'),
      h('li', {}, h('a', { href: '/admin/settings/sso', text: 'Visitor sign-in' }), ' for likes, comments and galleries for specific people.'),
      h('li', {}, 'The ', h('a', { href: '/admin', text: 'Overview' }), ' shows what else needs attention, with a checklist.')),
    h('div', { class: 'row' }, h('button', { class: 'primary', text: 'Finish', onclick: () => finish(made ? '/admin/galleries/' + made.id : '/admin') }))];

  const draw = () => {
    const content = [stepName, stepPhotos, stepGallery, stepAddress, stepDone][step]();
    body.replaceChildren(h('div', { class: 'panel' }, h('p', { class: 'muted', text: 'Step ' + (step + 1) + ' of ' + titles.length }), h('h3', { text: titles[step] }), ...content));
  };
  draw();
}

async function viewAdmin(app) {
  document.title = 'Galleries - ' + site.title;
  const main = await adminPage(app, 'galleries', 'Galleries');
  if (!main) return;
  const [gals, folders, homeOrder, presets, teamRes] = await Promise.all([api('/api/admin/galleries'), api('/api/admin/folders'), api('/api/admin/settings/home'), api('/api/admin/presets'), api('/api/admin/teams')]);
  main.append(newGalleryPanel((folders.data || []).filter(f => !f.galleryId).map(f => f.path), presets.ok ? presets.data : null, teamRes.ok ? teamRes.data : []));
  const list = gals.data || [];
  const heading = h('h2', { text: `Galleries (${list.length})` });
  main.append(heading);
  if (!list.length) return main.append(h('p', { class: 'muted', text: 'No galleries yet. Create one from a folder above.' }));
  const manual = (homeOrder.data && homeOrder.data.order) === 'manual';
  const teamById = new Map((teamRes.ok ? teamRes.data : []).map(t => [t.id, t]));
  list.forEach(g => { const t = g.teamId != null ? teamById.get(g.teamId) : null; g.teamName = t ? t.fullName : ''; g.teamKey = t ? t.name.toLowerCase() : ''; });
  // filters by team (all its seasons) and season, shown when there is something to choose between
  const usedTeams = [...new Map(list.filter(g => g.teamKey).map(g => [g.teamKey, teamById.get(g.teamId).name])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const usedSeasons = [...new Set(list.map(g => g.seasonShown).filter(Boolean))];
  const teamSel = usedTeams.length ? h('select', { 'aria-label': 'Team' }, h('option', { value: '', text: 'All teams' }),
    usedTeams.map(([k, n]) => h('option', { value: k, text: n })), h('option', { value: 'none', text: 'No team' })) : null;
  const seasonSel = usedSeasons.length > 1 ? h('select', { 'aria-label': 'Season' }, h('option', { value: '', text: 'All seasons' }),
    usedSeasons.map(x => h('option', { value: x, text: x }))) : null;
  const rows = h('div', { class: 'gal-list' });
  const fill = () => {
    const t = teamSel ? teamSel.value : '', se = seasonSel ? seasonSel.value : '';
    const shown = list.filter(g => (!t || (t === 'none' ? !g.teamKey : g.teamKey === t)) && (!se || g.seasonShown === se));
    heading.textContent = shown.length === list.length ? `Galleries (${list.length})` : `Galleries (${shown.length} of ${list.length})`;
    // moving up and down only makes sense in the full list
    const canMove = manual && shown.length === list.length;
    rows.replaceChildren(...shown.map((g, i) => galleryRow(g, canMove ? { first: i === 0, last: i === shown.length - 1 } : null)));
  };
  if (teamSel || seasonSel) {
    [teamSel, seasonSel].forEach(x => x && x.addEventListener('change', fill));
    main.append(h('div', { class: 'row gal-filters' }, teamSel, seasonSel));
  }
  fill();
  main.append(rows);
}

const visShort = { 0: 'Public', 1: 'Unlisted', 2: 'Protected', 3: 'Specific people' };
function galleryRow(g, move) {
  const settingsHref = '/admin/galleries/' + g.id;
  const expired = g.expiresAt && new Date(/Z$/.test(g.expiresAt) ? g.expiresAt : g.expiresAt + 'Z') <= new Date();
  const moveBtns = move ? h('div', { class: 'gal-move' },
    h('button', { text: '\u25B2', title: 'Move up', disabled: move.first, onclick: async () => { await api(`/api/admin/galleries/${g.id}/move`, { method: 'POST', body: { direction: 'up' } }); route(); } }),
    h('button', { text: '\u25BC', title: 'Move down', disabled: move.last, onclick: async () => { await api(`/api/admin/galleries/${g.id}/move`, { method: 'POST', body: { direction: 'down' } }); route(); } })) : null;
  return h('div', { class: 'gal-row' },
    moveBtns,
    h('a', { href: settingsHref, class: 'gal-thumb' }, g.cover ? h('img', { src: `/img/${g.cover}/thumb`, alt: '', loading: 'lazy' }) : h('span', { class: 'muted', text: 'No cover' })),
    h('div', { class: 'gal-info' },
      h('a', { href: settingsHref, class: 'gal-name', text: g.title }),
      h('div', { class: 'chips' },
        h('span', { class: 'chip v' + g.visibility, text: visShort[g.visibility] }),
        h('span', { class: 'chip', text: plural(g.count, 'photo') }),
        g.eventDate ? h('span', { class: 'chip', text: eventDateText(g) }) : null,
        g.seasonShown ? h('span', { class: 'chip', text: g.seasonShown, title: g.season ? 'Season typed on this gallery' : 'Season worked out from the date' }) : null,
        g.teamName ? h('span', { class: 'chip', text: g.teamName, title: 'Team' }) : null,
        g.pending ? h('span', { class: 'chip warn', text: `${g.pending} pending` }) : null,
        expired ? h('span', { class: 'chip warn', text: 'Expired' }) : null,
        g.hasPassword ? h('span', { class: 'chip', text: 'Password' }) : null),
      h('div', { class: 'muted', text: '/g/' + g.slug })),
    h('div', { class: 'gal-actions' },
      h('a', { class: 'btn', href: '/g/' + encodeURIComponent(g.slug), text: 'View' }),
      h('a', { class: 'btn primary', href: settingsHref, text: 'Settings' })));
}

async function adminLogin(app) {
  document.title = 'Admin sign in - ' + site.title;
  const meRes = await api('/api/admin/me');
  if (me) me.admin = false;
  const info = meRes.data || {};
  const sso = h('a', { class: 'btn primary', href: '/auth/login?next=' + encodeURIComponent('/admin'), text: 'Sign in with SSO' });
  const note = info.signedInAs ? h('p', { class: 'muted', text: `You are signed in as ${info.signedInAs}, but this account is not an admin.` }) : null;
  if (info.passwordLogin === false) {
    app.append(h('div', { class: 'center' }, h('h1', { text: 'Admin' }), note, info.sso ? sso : h('p', { class: 'muted', text: 'Admin sign-in is not available.' })));
    return;
  }
  if (info.setupRequired) return adminSetup(app, info, note);
  const needUser = !!info.userRequired;
  const user = needUser ? h('input', { type: 'text', placeholder: 'Username', autocomplete: 'username' }) : null;
  const input = h('input', { type: 'password', placeholder: 'Admin password', autocomplete: 'current-password' });
  const err = h('div', { class: 'err' });
  const go = async () => {
    const r = await api('/api/admin/login', { method: 'POST', body: { username: user ? user.value : '', password: input.value } });
    if (r.ok) route(); else err.textContent = r.status === 429 ? 'Too many attempts, wait a minute.' : needUser ? 'Incorrect username or password.' : 'Incorrect password.';
  };
  if (user) user.addEventListener('keydown', e => { if (e.key === 'Enter') input.focus(); });
  input.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
  app.append(h('div', { class: 'center' }, h('h1', { text: 'Admin' }), note, user, input, h('button', { class: 'primary', text: 'Sign in', onclick: go }), err, info.sso ? sso : null));
  (user || input).focus();
}

// First visit with no ADMIN_PASSWORD in the container: the admin chooses one here.
function adminSetup(app, info, note) {
  document.title = 'Set up - ' + site.title;
  const pw = h('input', { type: 'password', placeholder: 'Choose an admin password (10+ characters)', autocomplete: 'new-password' });
  const pw2 = h('input', { type: 'password', placeholder: 'Type it again', autocomplete: 'new-password' });
  const code = info.setupNeedsCode ? h('input', { type: 'text', placeholder: 'Setup code from the container log', autocomplete: 'off' }) : null;
  const err = h('div', { class: 'err' });
  const go = async () => {
    if (pw.value !== pw2.value) { err.textContent = 'The two passwords are not the same.'; return; }
    const r = await api('/api/admin/setup', { method: 'POST', body: { password: pw.value, code: code ? code.value : '' } });
    if (r.ok) route();
    else err.textContent = r.status === 429 ? 'Too many attempts, wait a minute.' : (r.data && r.data.message) || 'Could not save the password.';
  };
  pw2.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
  app.append(h('div', { class: 'center' }, h('h1', { text: 'Welcome' }), note,
    h('p', { class: 'muted', text: 'Choose the password for this site’s admin. You will use it to sign in at /admin. It is stored scrambled on this server and never shown again.' }),
    info.setupNeedsCode ? h('p', { class: 'muted', text: 'You are not on your home network, so also enter the setup code printed in the container log (Docker tab, then Logs).' }) : null,
    pw, pw2, code, h('button', { class: 'primary', text: 'Save and sign in', onclick: go }), err));
  pw.focus();
}

const visLabels = { 0: 'Public (listed on home page)', 1: 'Unlisted (anyone with the link)', 2: 'Protected (password or share link)', 3: 'Specific people (listed sign-in emails)' };

function checkRow(label, checked) {
  const box = h('input', { type: 'checkbox', checked });
  return { box, el: h('label', {}, box, ' ' + label) };
}

function newGalleryPanel(folders, presets, teams = []) {
  if (!folders.length) return h('div', { class: 'panel' }, h('h3', { text: 'New gallery from a library folder' }), h('p', { class: 'muted', text: 'Every folder in the photo library already has a gallery. Add a new folder to the library, then reload this page.' }));
  const title = h('input', { type: 'text', placeholder: 'Gallery title' });
  const folder = h('select', {}, folders.map(f => h('option', { value: f, text: f })));
  // the title starts as the folder's name (2026-11-29_Game -> 2026-11-29 Game) until the admin types their own
  const nice = (p) => p.split('/').pop().replace(/_+/g, ' ').replace(/(\D)-+|-+(?=\D)/g, '$1 ').replace(/\s+/g, ' ').trim();
  let typed = false;
  title.addEventListener('input', () => { typed = title.value.trim().length > 0; });
  const fillTitle = () => { if (!typed) title.value = nice(folder.value); };
  folder.addEventListener('change', fillTitle);
  fillTitle();
  const vis = h('select', { 'aria-label': 'Who can open it' }, Object.entries(visLabels).map(([v, t]) => h('option', { value: v, text: t, selected: v === '2' })));
  const out = h('span', { class: 'muted' });
  // a preset fills in the rest of the settings: team, player checks, follow, downloads, curated only, tags...
  const items = (presets && presets.items) || [];
  const preset = items.length ? h('select', { 'aria-label': 'Start with the settings of' },
    items.map(p => h('option', { value: p.id, text: 'Preset: ' + p.name, selected: p.isDefault })),
    h('option', { value: '', text: 'No preset (standard settings)', selected: !presets.defaultId })) : null;
  const summary = h('div', { class: 'muted' });
  // the team in the photos and the jersey it wore, so automatic player tagging reads the right colours from the first check
  const teamSel = teams.length ? h('select', { 'aria-label': 'Team in this gallery' },
    h('option', { value: '', text: 'No team (players not tagged)' }), teams.map(t => h('option', { value: t.id, text: t.fullName || t.name }))) : null;
  const kitSel = h('select', { 'aria-label': 'Jersey the team wore', hidden: true });
  const kitLabel = k => k.name === k.description ? k.name : `${k.name}: ${k.description}`;
  const fillKits = (want) => {
    const t = teamSel && teams.find(x => String(x.id) === teamSel.value);
    const kits = t ? t.kits || [] : [];
    const cur = (want || '').trim();
    const named = kits.find(k => k.name.toLowerCase() === cur.toLowerCase());
    kitSel.replaceChildren(
      h('option', { value: '', text: kits.length > 1 ? 'Jersey: any of the team\'s (not sure)' : kits.length ? 'Jersey: ' + kitLabel(kits[0]) : 'Jersey: not set (add jerseys on the Teams page)', selected: !cur }),
      ...(kits.length > 1 ? kits.map(k => h('option', { value: k.name, text: 'Jersey: ' + kitLabel(k), selected: named === k })) : []),
      cur && !named ? h('option', { value: cur, text: 'Jersey: ' + cur.split(/[:\n]/)[0].trim(), selected: true }) : null);
    kitSel.hidden = !t;
  };
  if (teamSel) teamSel.addEventListener('change', () => fillKits(''));
  const syncPreset = () => {
    const p = preset && items.find(x => x.id === preset.value);
    if (p) vis.value = String(p.visibility);
    if (teamSel) { teamSel.value = p && p.teamId != null && teams.some(t => t.id === p.teamId) ? String(p.teamId) : ''; fillKits(p && teamSel.value ? p.teamKit : ''); }
    summary.textContent = p ? presetSummary(p) : '';
  };
  if (preset) { preset.addEventListener('change', syncPreset); syncPreset(); }
  const body = () => ({ title: title.value, folder: folder.value, visibility: Number(vis.value), presetId: preset ? preset.value : '',
    team: teamSel ? { id: teamSel.value ? Number(teamSel.value) : null, kit: teamSel.value ? kitSel.value : '' } : null });
  return h('div', { class: 'panel' }, h('h3', { text: 'New gallery from a library folder' }),
    h('div', { class: 'row' }, title, folder, preset, teamSel, kitSel, vis,
      h('button', { class: 'primary', text: 'Create & scan', onclick: async () => {
        out.textContent = 'Scanning...';
        const r = await api('/api/admin/galleries', { method: 'POST', body: body() });
        if (r.ok) go('/admin/galleries/' + r.data.gallery.id); else out.textContent = typeof r.data === 'string' ? r.data : 'Failed';
      } }), out),
    summary,
    items.length ? null : h('p', { class: 'muted' }, 'Tip: set up one gallery the way you like (team, downloads, player checks...), then use Save as preset at the bottom of its settings. New galleries can then start with those settings.'));
}

// one line saying what a preset sets, so the admin can tell presets apart
function presetSummary(p) {
  const bits = [];
  if (p.team) bits.push('team ' + p.team + (p.teamKit ? ' (' + p.teamKit.split(/[:\n]/)[0].trim() + ')' : ''));
  if (p.season) bits.push('season ' + p.season);
  if (p.autoTag === true) bits.push('checks new photos for players');
  if (p.autoTag === false) bits.push('waits before checking for players');
  if (p.followPlayers === true) bits.push('follow a player on');
  if (p.followPlayers === false) bits.push('follow a player off');
  if (p.allowPlayerTags) bits.push('parents suggest players');
  bits.push(p.allowDownload ? (p.allowRaw ? 'downloads with RAW' : 'downloads') : 'no downloads');
  if (p.hideRawOnly) bits.push('curated only');
  if (p.hasPassword) bits.push('password');
  if (p.groups) bits.push(plural(p.groups, 'invited group'));
  if (p.allowComments) bits.push('comments');
  if (p.watermarkView || p.watermarkDownload) bits.push('watermark');
  if (p.tags && p.tags.length) bits.push('tags: ' + p.tags.join(', '));
  if (p.location) bits.push(p.location);
  return 'Starts with: ' + bits.join(', ') + '.';
}

// Site settings: the saved presets, which one new galleries start with, rename and delete
async function presetsPanel() {
  const box = h('div');
  const draw = (data) => {
    const items = data.items || [];
    box.replaceChildren(
      h('p', { class: 'muted', text: 'A preset is a set of gallery settings that a new gallery starts with, so a weekly game gallery needs only a folder and a title. To make one, open a gallery that is set up the way you like and press Save as preset at the bottom of its settings. Title, dates, cover, links and sections are never part of a preset. Changing a preset does not change galleries already made with it.' }),
      items.length ? null : h('p', { text: 'No presets yet.' }),
      ...items.map(p => {
        const msg = h('span', { class: 'muted', role: 'status' });
        const name = h('input', { type: 'text', value: p.name, maxlength: 60, 'aria-label': 'Preset name' });
        const call = async (path, opts) => { const r = await api(path, opts); if (r.ok) draw(r.data); else msg.textContent = typeof r.data === 'string' ? r.data : 'Could not save'; };
        return h('div', { class: 'panel' },
          h('div', { class: 'row' }, name,
            h('button', { text: 'Rename', onclick: () => call('/api/admin/presets/' + p.id, { method: 'PUT', body: { name: name.value } }) }),
            h('label', {}, h('input', { type: 'checkbox', checked: p.isDefault, onchange: (e) => call('/api/admin/presets/' + p.id, { method: 'PUT', body: { isDefault: e.target.checked } }) }), ' New galleries start with this'),
            h('span', { class: 'grow' }),
            h('button', { class: 'danger', text: 'Delete', onclick: () => { if (confirm('Delete the preset "' + p.name + '"? Galleries made with it keep their settings.')) call('/api/admin/presets/' + p.id, { method: 'DELETE' }); } })),
          h('div', { class: 'muted', text: presetSummary(p) }),
          h('div', { class: 'muted', text: (p.fromGallery ? 'Saved from "' + p.fromGallery + '"' : 'Saved') + ' on ' + new Date(p.createdAt).toLocaleDateString() + '.' }),
          msg);
      }));
  };
  const r = await api('/api/admin/presets');
  if (r.ok) draw(r.data); else box.append(h('p', { text: 'Could not load the presets.' }));
  return h('div', { class: 'panel' }, h('h3', { text: 'Gallery presets' }), box);
}

async function viewSettings(app, section) {
  document.title = 'Site settings - ' + site.title;
  const titles = { general: 'Site and appearance', watermark: 'Watermark', review: 'Caption suggestions', tags: 'Tags', groups: 'Groups', license: 'License', privacy: 'Privacy', 'visitor-stats': 'Visitor tracking', email: 'Email alerts', sso: 'Sign-in (SSO)', cache: 'Thumbnail cache', library: 'Library and schedule', ai: 'Automatic tagging', teams: 'Teams', presets: 'Gallery presets' };
  if (!titles[section]) section = 'general';
  const main = await adminPage(app, 'settings/' + section, titles[section]);
  if (!main) return;
  if (section === 'watermark') return watermarkSection(main);
  if (section === 'general') { main.append(siteNamePanel(), await adminPasswordPanel(), await themePanel(), homePanel(), await linkPreviewPanel(), await updatesPanel(), moveSettingsPanel()); return; }
  if (section === 'review') return main.append(await captionReviewPanel());
  if (section === 'tags') return main.append(await tagPanel());
  if (section === 'groups') return main.append(await groupsPanel());
  if (section === 'license') return main.append(await licensePanel());
  if (section === 'privacy') return main.append(await privacyNoticePanel(), personDataPanel());
  if (section === 'visitor-stats') return main.append(statsSettingsPanel());
  if (section === 'email') return main.append(emailPanel());
  if (section === 'sso') return main.append(await ssoPanel());
  if (section === 'library') return main.append(await libraryPanel());
  if (section === 'ai') return main.append(await visionPanel());
  if (section === 'teams') return main.append(await teamsPanel());
  if (section === 'presets') return main.append(await presetsPanel());
  main.append(cachePanel());
}

// Moves site settings to another server: a file without passwords, and loading one back.
function moveSettingsPanel() {
  const msg = h('p', { class: 'muted', role: 'status' });
  const pick = h('input', { type: 'file', accept: '.json,application/json', class: 'hidden' });
  pick.addEventListener('change', async () => {
    const f = pick.files[0]; if (!f) return;
    if (!confirm(`Load the settings from "${f.name}"?

The settings in the file replace the ones here. Passwords are not in the file, so email and sign-in keep the passwords already saved on this server.`)) { pick.value = ''; return; }
    const res = await fetch('/api/admin/onboarding/import', { method: 'POST', credentials: 'same-origin', headers: { 'X-Requested-With': 'pg', 'Content-Type': 'application/json' }, body: f });
    if (res.ok) { alert('Settings loaded. The page will reload.'); location.reload(); return; }
    const t = await res.text(); msg.className = 'err'; msg.textContent = t.replace(/^"|"$/g, '') || 'That file could not be loaded.'; pick.value = '';
  });
  return h('div', { class: 'panel' }, h('h3', { text: 'Move to another server' }),
    h('p', { class: 'muted', text: 'Saves the site name, theme, watermark text, email and sign-in settings to a file. Passwords and secrets are left out. Galleries, likes and comments are in the database, so copy the app data folder or use a database backup for those.' }),
    h('p', {}, h('a', { class: 'btn', href: '/api/admin/onboarding/export', download: 'photogallery-settings.json', text: 'Export settings' }), ' ',
      h('button', { text: 'Load settings from a file...', onclick: () => pick.click() }), pick), msg);
}

async function watermarkSection(app) {
  const r = await api('/api/admin/settings');
  const w = r.data.watermark;
  let hasPng = r.data.hasPng;
  const modeSel = h('select', {}, [['none', 'None'], ['text', 'Text'], ['png', 'PNG image']].map(([v, t]) => h('option', { value: v, text: t, selected: v === w.mode })));
  const text = h('input', { type: 'text', value: w.text || '', placeholder: '(c) Your Name', maxlength: 80 });
  const pos = h('select', {}, ['top-left', 'top-right', 'bottom-left', 'bottom-right', 'center'].map(v => h('option', { value: v, text: v, selected: v === w.position })));
  const op = h('input', { type: 'range', min: 10, max: 100, value: w.opacity });
  const sz = h('input', { type: 'range', min: 5, max: 80, value: w.sizePercent });
  const opL = h('span', { class: 'muted', text: w.opacity + '%' }), szL = h('span', { class: 'muted', text: w.sizePercent + '% of width' });
  const pngState = h('span', { class: 'muted' });
  const file = h('input', { type: 'file', accept: 'image/png', class: 'hidden' });
  const preview = h('img', { alt: 'Watermark preview', class: 'wm-preview' });
  const msg = h('span', { class: 'muted' });
  const current = () => ({ mode: modeSel.value, text: text.value, position: pos.value, opacity: Number(op.value), sizePercent: Number(sz.value) });
  const syncUi = () => {
    text.disabled = modeSel.value !== 'text';
    pngState.textContent = hasPng ? 'PNG uploaded' : 'No PNG uploaded';
    opL.textContent = op.value + '%'; szL.textContent = sz.value + '% of width';
  };
  let timer;
  const refresh = () => {
    syncUi(); clearTimeout(timer);
    timer = setTimeout(async () => {
      const pr = await fetch('/api/admin/settings/watermark/preview', { method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'pg' }, body: JSON.stringify(current()) });
      if (pr.ok) { const url = URL.createObjectURL(await pr.blob()); if (preview.src.startsWith('blob:')) URL.revokeObjectURL(preview.src); preview.src = url; msg.textContent = ''; }
      else msg.textContent = 'Preview needs a gallery with photos.';
    }, 250);
  };
  [modeSel, text, pos, op, sz].forEach(el => el.addEventListener('input', refresh));
  file.addEventListener('change', async () => {
    const fd = new FormData(); fd.append('file', file.files[0]);
    const up = await api('/api/admin/settings/watermark/png', { method: 'POST', form: fd });
    if (up.ok) { hasPng = true; toast('PNG saved'); refresh(); } else toast(typeof up.data === 'string' ? up.data : 'Upload failed');
    file.value = '';
  });
  app.append(h('div', { class: 'panel' }, h('h3', { text: 'Watermark' }),
    h('p', { class: 'muted', text: 'Used by galleries that have "Watermark on screen" or "Watermark downloads" enabled. Choose None to disable it everywhere.' }),
    h('div', { class: 'form' },
      h('label', { text: 'Type' }), modeSel,
      h('label', { text: 'Text' }), text,
      h('label', { text: 'PNG image' }), h('div', { class: 'row' }, h('button', { text: 'Upload PNG', onclick: () => file.click() }), file,
        h('button', { class: 'danger', text: 'Remove', onclick: async () => { await api('/api/admin/settings/watermark/png', { method: 'DELETE' }); hasPng = false; refresh(); } }), pngState),
      h('label', { text: 'Position' }), pos,
      h('label', { text: 'Opacity' }), h('div', { class: 'row' }, op, opL),
      h('label', { text: 'Size' }), h('div', { class: 'row' }, sz, szL)),
    h('div', { class: 'row' }, h('button', { class: 'primary', text: 'Save', onclick: async () => {
      const sv = await api('/api/admin/settings/watermark', { method: 'PUT', body: current() });
      toast(sv.ok ? 'Saved' : 'Save failed');
    } }), msg),
    h('p', { class: 'muted', text: 'Preview (not saved until you click Save):' }), preview));
  refresh();
}

const orderLabels = [
  ['event-desc', 'Event date, newest first'], ['event-asc', 'Event date, oldest first'],
  ['name-asc', 'Name, A to Z'], ['name-desc', 'Name, Z to A'],
  ['created-desc', 'Date created, newest first'], ['created-asc', 'Date created, oldest first'],
  ['manual', 'Manual (use the arrows on the admin list)']];

// Suggestions from signed-in visitors, reviewed like merge requests: approve applies, reject drops, and a conflict needs a deliberate "apply anyway".
async function captionReviewPanel() {
  const r = await api('/api/admin/caption-edits');
  if (!r.ok) return h('div', { class: 'panel' }, h('h3', { text: 'Caption suggestions' }), h('p', { class: 'err', text: 'Could not load suggestions.' }));
  const rows = r.data;
  const items = rows.map(e => {
    const msg = h('span', { class: 'muted' });
    const row = h('div', { class: 'review-row' });
    const decide = async (path, force) => {
      const res = await api(`/api/admin/caption-edits/${e.id}/${path}`, { method: 'POST', body: force ? { force: true } : {} });
      if (res.status === 409) { msg.textContent = 'The text changed after it was suggested. Apply anyway to replace it, or reject.'; return; }
      if (!res.ok) { msg.textContent = 'Failed. Try again.'; return; }
      row.remove();
    };
    row.append(
      h('strong', { text: `${e.photoName} \u00B7 ${e.field === 'alt' ? 'alt text' : 'caption'}` }),
      h('div', { class: 'muted', text: `Suggested by ${e.name || 'a signed-in visitor'} on ${new Date(e.createdAt + (/Z$/.test(e.createdAt) ? '' : 'Z')).toLocaleString()}` }),
      h('div', { class: 'diff-old', text: `Now: ${e.current || '(empty)'}` }),
      h('div', { class: 'diff-new', text: `Suggested: ${e.proposed || '(empty)'}` }),
      e.conflict ? h('div', { class: 'err', text: 'Conflict: the text changed after this was suggested.' }) : null,
      h('div', { class: 'row' },
        h('button', { class: 'primary', text: 'Approve', onclick: () => decide('approve', false) }),
        e.conflict ? h('button', { text: 'Apply anyway', onclick: () => decide('approve', true) }) : null,
        h('button', { text: 'Reject', onclick: () => decide('reject', false) }), msg));
    return row;
  });
  return h('div', { class: 'panel' }, h('h3', { text: `Caption suggestions (${rows.length})` }),
    h('p', { class: 'muted', text: 'Suggestions from signed-in visitors. Approve to apply, reject to drop. A conflict means the text changed after the suggestion was made.' }),
    items.length ? items : h('p', { class: 'muted', text: 'Nothing waiting for review.' }));
}

// Global tags: any label you choose. Visitors see them and can search them. Create, rename, merge and delete them here;
// put them on photos from the viewer's Edit sheet, or on many photos at once with Select in a gallery.
async function tagPanel() {
  const msg = h('span', { class: 'muted' });
  const listBox = h('div');
  let tags = [], view = 'list', sort = 'name', filter = '';
  const used = (t) => t.photos + t.galleries;
  const counts = (t) => [t.photos ? plural(t.photos, 'photo') : null, t.galleries ? (t.galleries === 1 ? '1 gallery' : t.galleries + ' galleries') : null].filter(Boolean).join(' \u00B7 ') || 'not used yet';
  const errText = (res) => typeof res.data === 'string' && res.data ? res.data : 'That did not work. Try again.';

  const load = async () => {
    const r = await api('/api/admin/tags');
    if (!r.ok) { listBox.replaceChildren(h('p', { class: 'err', text: 'Could not load tags.' })); return; }
    tags = r.data;
    tagColorMap = {};
    for (const t of tags) if (t.color) tagColorMap[t.name.toLowerCase()] = t.color;
    draw();
  };

  const newBox = h('input', { type: 'text', maxlength: 40, placeholder: 'New tag, e.g. Sunset', 'aria-label': 'New tag name' });
  const create = async () => {
    const r = await api('/api/admin/tags', { method: 'POST', body: { name: newBox.value } });
    if (!r.ok) { msg.textContent = errText(r); return; }
    msg.textContent = r.data.created ? `Created #${r.data.name}` : `#${r.data.name} already exists`;
    newBox.value = ''; newBox.focus(); load();
  };
  newBox.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); create(); } });

  const search = h('input', { type: 'search', placeholder: 'Filter tags', 'aria-label': 'Filter tags' });
  search.addEventListener('input', () => { filter = search.value.trim().toLowerCase(); draw(); });
  const sortSel = h('select', { 'aria-label': 'Sort tags' }, [['name', 'A to Z'], ['used', 'Most used'], ['unused', 'Unused first']].map(([v, t]) => h('option', { value: v, text: t })));
  sortSel.onchange = () => { sort = sortSel.value; draw(); };
  const viewBtns = h('div', { class: 'tabs tight' });
  const drawViewBtns = () => viewBtns.replaceChildren(...[['list', 'List'], ['cloud', 'Cloud']].map(([v, t]) =>
    h('button', { class: 'tab' + (view === v ? ' on' : ''), text: t, onclick: () => { view = v; draw(); } })));

  const row = (t) => {
    const actions = h('div', { class: 'row tag-actions' });
    const nameEl = tagPill(t.name, 'tag-name');
    const reset = () => { nameEl.hidden = false; showButtons(); };
    const showButtons = () => actions.replaceChildren(
      h('button', { text: 'Rename', onclick: () => {
        const input = h('input', { type: 'text', maxlength: 40, value: t.name, 'aria-label': 'New name' });
        nameEl.hidden = true;
        const save = async () => {
          const r = await api(`/api/admin/tags/${t.id}`, { method: 'PUT', body: { name: input.value } });
          if (!r.ok) { msg.textContent = errText(r); return; }
          msg.textContent = `Renamed to #${r.data.name}`; load();
        };
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); else if (e.key === 'Escape') reset(); });
        actions.replaceChildren(input, h('button', { class: 'primary', text: 'Save', onclick: save }), h('button', { text: 'Cancel', onclick: reset }));
        input.focus(); input.select();
      } }),
      h('button', { text: 'Color', onclick: () => {
        const setColor = async (color) => {
          const r = await api(`/api/admin/tags/${t.id}/color`, { method: 'PUT', body: { color } });
          if (!r.ok) { msg.textContent = errText(r); return; }
          msg.textContent = color ? `#${t.name} is now ${color}` : `#${t.name} picks its own colour again`; load();
        };
        const custom = h('input', { type: 'color', value: tagColor(t.name), 'aria-label': 'Custom colour' });
        custom.addEventListener('change', () => setColor(custom.value));
        actions.replaceChildren(
          ...tagPalette.map(c => { const b = h('button', { type: 'button', class: 'swatch' + (c === tagColor(t.name) ? ' on' : ''), title: c, 'aria-label': 'Use ' + c, onclick: () => setColor(c) }); b.style.background = c; return b; }),
          custom, h('button', { text: 'Auto', title: 'Pick a colour from the name', onclick: () => setColor('') }), h('button', { text: 'Cancel', onclick: reset }));
      } }),
      tags.length > 1 ? h('button', { text: 'Merge into...', onclick: () => {
        const sel = h('select', { 'aria-label': 'Merge into' }, tags.filter(x => x.id !== t.id).map(x => h('option', { value: x.id, text: '#' + x.name })));
        actions.replaceChildren(h('span', { class: 'muted', text: `Move everything tagged #${t.name} onto` }), sel,
          h('button', { class: 'primary', text: 'Merge', onclick: async () => {
            const r = await api(`/api/admin/tags/${t.id}/merge`, { method: 'POST', body: { intoId: Number(sel.value) } });
            if (!r.ok) { msg.textContent = errText(r); return; }
            msg.textContent = `Merged #${t.name} into #${r.data.into}`; load();
          } }), h('button', { text: 'Cancel', onclick: reset }));
      } }) : null,
      h('a', { class: 'btn', href: '/search?tag=' + encodeURIComponent(t.name), title: 'Search for this tag (public galleries only)', text: 'Search' }),
      h('button', { class: 'danger', text: 'Delete', onclick: async () => {
        if (!confirm(used(t) ? `Delete the tag "${t.name}"? It is removed from ${counts(t)}.` : `Delete the tag "${t.name}"?`)) return;
        const r = await api(`/api/admin/tags/${t.id}`, { method: 'DELETE' });
        if (r.ok) { msg.textContent = `Deleted #${t.name}`; load(); }
      } }));
    showButtons();
    return h('div', { class: 'tag-row' }, nameEl, h('span', { class: 'muted tag-count', text: counts(t) }), used(t) ? null : h('span', { class: 'chip warn', text: 'unused' }), h('span', { class: 'grow' }), actions);
  };

  function draw() {
    drawViewBtns();
    let shown = tags.filter(t => !filter || t.name.toLowerCase().includes(filter));
    shown = [...shown].sort(sort === 'used' ? (a, b) => used(b) - used(a) || a.name.localeCompare(b.name)
      : sort === 'unused' ? (a, b) => (used(a) === 0 ? 0 : 1) - (used(b) === 0 ? 0 : 1) || a.name.localeCompare(b.name)
      : (a, b) => a.name.localeCompare(b.name));
    if (!tags.length) { listBox.replaceChildren(h('p', { class: 'muted', text: 'No tags yet. Create one above, or add tags from a photo\'s Edit sheet.' })); return; }
    if (!shown.length) { listBox.replaceChildren(h('p', { class: 'muted', text: 'No tag matches that filter.' })); return; }
    if (view === 'cloud') {
      const max = Math.max(1, ...tags.map(used));
      listBox.replaceChildren(h('div', { class: 'tag-cloud' }, shown.map(t => {
        const b = h('button', { class: 'cloud-tag' + (used(t) ? '' : ' unused'), text: '#' + t.name, title: counts(t),
          onclick: () => { view = 'list'; search.value = t.name; filter = t.name.toLowerCase(); draw(); } });
        b.style.fontSize = (13 + Math.round(17 * used(t) / max)) + 'px';
        b.style.setProperty('--tag-c', tagColor(t.name));
        return b;
      })), h('p', { class: 'muted', text: 'Bigger means used on more photos and galleries. Click a tag to manage it.' }));
    } else listBox.replaceChildren(...shown.map(row));
  }

  load();
  return h('div', { class: 'panel' }, h('h3', { text: 'Tags' }),
    h('p', { class: 'muted', text: 'Tags are labels you choose, about anything. Visitors see them under photos and galleries and can search by them. Put them on one photo from its Edit sheet in the viewer, on a whole gallery from its settings, or on many photos at once: open a gallery, click Select, tick photos and click Tag.' }),
    h('div', { class: 'row' }, newBox, h('button', { class: 'primary', text: 'Create tag', onclick: create }), msg),
    h('div', { class: 'row tag-tools' }, search, sortSel, h('span', { class: 'grow' }), viewBtns),
    listBox);
}

// Groups: named lists of email addresses kept here, not in the identity provider. Invite a group to a Specific people gallery
// from that gallery's settings. A person can be in several groups, and changes apply to access right away.
async function groupsPanel() {
  const body = h('div');
  const panel = h('div', { class: 'panel' }, h('h3', { text: 'Groups' }),
    h('p', { class: 'muted', text: 'A group is a named list of email addresses, such as Family or Team parents. Invite a group to a Specific people gallery from that gallery\'s settings. A person can be in several groups, and changes apply right away.' }), body);
  const errText = (res) => typeof res.data === 'string' && res.data ? res.data : 'That did not work. Try again.';
  const emailsOf = (text) => text.split(/[\s,;]+/).filter(Boolean);

  const render = async () => {
    const [gr, pr] = await Promise.all([api('/api/admin/groups'), api('/api/admin/people')]);
    if (!gr.ok || !pr.ok) { body.replaceChildren(h('p', { class: 'err', text: 'Could not load groups.' })); return; }
    const groups = gr.data, people = pr.data;
    const nameOf = new Map(groups.map(g => [g.id, g.name]));
    const groupsOf = new Map(people.map(p => [p.email, p.groupIds]));

    const createMsg = h('span', { class: 'muted' });
    const newName = h('input', { type: 'text', maxlength: 60, placeholder: 'New group name', 'aria-label': 'New group name' });
    const create = async () => {
      const res = await api('/api/admin/groups', { method: 'POST', body: { name: newName.value, emails: [] } });
      if (res.ok) render(); else createMsg.textContent = errText(res);
    };
    newName.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); create(); } });

    const cards = groups.map(g => {
      const msg = h('span', { class: 'muted' });
      const name = h('input', { type: 'text', maxlength: 60, value: g.name, 'aria-label': 'Group name' });
      const members = h('textarea', { rows: 5, placeholder: 'name@example.com, one per line', 'aria-label': 'Members of ' + g.name });
      let ready = false;   // the member list is fetched when the card is first opened; never save an unloaded (empty) list
      const count = `${g.members} member${g.members === 1 ? '' : 's'}, ${g.galleries} galler${g.galleries === 1 ? 'y' : 'ies'}`;
      const card = h('details', { class: 'group-card' }, h('summary', {}, h('b', { text: g.name }), h('span', { class: 'muted', text: ' ' + count })));
      card.addEventListener('toggle', async () => {
        if (!card.open || ready) return;
        const res = await api(`/api/admin/groups/${g.id}`);
        if (res.ok) { members.value = res.data.emails.join('\n'); ready = true; }
      });
      card.append(h('div', { class: 'form1' },
        field('Name', name),
        field('Members', members, 'One email address per line. A person can also be in other groups.'),
        h('div', { class: 'row' },
          h('button', { class: 'primary', type: 'button', text: 'Save group', onclick: async () => {
            const payload = ready ? { name: name.value, emails: emailsOf(members.value) } : { name: name.value };
            const res = await api(`/api/admin/groups/${g.id}`, { method: 'PUT', body: payload });
            if (res.ok) render(); else msg.textContent = errText(res);
          } }),
          h('button', { class: 'danger', type: 'button', text: 'Delete group...', onclick: async () => {
            if (!confirm(`Delete the group "${g.name}"? It is removed from every gallery it was invited to. The people stay in their other groups.`)) return;
            const res = await api(`/api/admin/groups/${g.id}`, { method: 'DELETE' });
            if (res.ok) render(); else msg.textContent = errText(res);
          } }), msg)));
      return card;
    });

    // one person, any number of groups
    const personMsg = h('span', { class: 'muted' });
    const email = h('input', { type: 'email', maxlength: 200, placeholder: 'person@example.com', 'aria-label': 'Email address' });
    const boxes = groups.map(g => ({ id: g.id, name: g.name, box: h('input', { type: 'checkbox' }) }));
    const setChecks = (ids) => boxes.forEach(b => { b.box.checked = ids.includes(b.id); });
    email.addEventListener('input', () => { const ids = groupsOf.get(email.value.trim().toLowerCase()); if (ids) setChecks(ids); });
    const savePerson = async () => {
      const res = await api('/api/admin/people/groups', { method: 'PUT', body: { email: email.value, groupIds: boxes.filter(b => b.box.checked).map(b => b.id) } });
      if (res.ok) render(); else personMsg.textContent = errText(res);
    };
    const rows = people.map(p => h('div', { class: 'row group-person' },
      h('span', { text: p.email }),
      h('span', { class: 'muted', text: p.groupIds.map(i => nameOf.get(i)).filter(Boolean).join(', ') }),
      h('button', { type: 'button', text: 'Edit', onclick: () => { email.value = p.email; setChecks(p.groupIds); email.focus(); } })));

    body.replaceChildren(h('div', {},
      h('div', { class: 'row' }, newName, h('button', { class: 'primary', type: 'button', text: 'Create group', onclick: create }), createMsg),
      cards.length ? cards : h('p', { class: 'muted', text: 'No groups yet.' }),
      h('h4', { text: 'People' }),
      h('p', { class: 'muted', text: 'Put one person in as many groups as you like: tick every group they belong to. Type an address that is already listed to see and change its groups.' }),
      groups.length
        ? h('div', { class: 'form1' }, field('Email', email),
            field('Groups', h('div', {}, boxes.map(b => h('label', { class: 'group-pick' }, b.box, ' ' + b.name)))),
            h('div', { class: 'row' }, h('button', { class: 'primary', type: 'button', text: 'Save person', onclick: savePerson }), personMsg))
        : h('p', { class: 'muted', text: 'Create a group first.' }),
      rows.length ? rows : h('p', { class: 'muted', text: 'Nobody is in a group yet.' })));
  };
  await render();
  return panel;
}

async function themePanel() {
  const r = await api('/api/admin/settings/theme');
  if (!r.ok) return h('div', { class: 'panel' }, h('h3', { text: 'Appearance' }), h('p', { class: 'err', text: 'Could not load the theme settings.' }));
  const t = r.data;
  const def = h('select', {}, t.themes.map(x => h('option', { value: x.id, text: x.label, selected: x.id === t.default })));
  const allow = h('input', { type: 'checkbox', checked: !!t.allowChoice });
  const msg = h('span', { class: 'muted' });
  return h('div', { class: 'panel' }, h('h3', { text: 'Appearance' }),
    h('p', { class: 'muted', text: 'The theme new visitors see. When visitors may choose, a Theme menu appears in the header and each visitor’s pick is remembered in their own browser. Photos in the full-screen viewer always sit on black.' }),
    h('div', { class: 'row' }, h('label', {}, 'Default theme ', def)),
    h('div', { class: 'row' }, h('label', {}, allow, ' Let visitors choose their own theme')),
    h('div', { class: 'row' }, h('button', { class: 'primary', text: 'Save', onclick: async () => {
      const res = await api('/api/admin/settings/theme', { method: 'PUT', body: { default: def.value, allowVisitorChoice: allow.checked } });
      if (!res.ok) { msg.textContent = 'Could not save'; return; }
      site.theme = res.data; applyTheme(); renderHeader(); msg.textContent = 'Saved';
    } }), msg));
}

async function licensePanel() {
  const r = await api('/api/admin/settings/license');
  if (!r.ok) return h('div', { class: 'panel' }, h('h3', { text: 'License agreement' }), h('p', { class: 'err', text: 'Could not load the license settings.' }));
  const l = r.data.license, def = r.data.defaultText;
  const cb = (v) => h('input', { type: 'checkbox', checked: !!v });
  const enabled = cb(l.enabled), require = cb(l.requireAcceptance);
  const title = h('input', { type: 'text', value: l.title, maxlength: 100 });
  const holder = h('input', { type: 'text', value: l.holder || '', maxlength: 100, placeholder: site.title });
  const contact = h('input', { type: 'text', value: l.contact || '', maxlength: 200, placeholder: 'you@example.com or https://example.com/contact' });
  const text = h('textarea', { rows: 16, maxlength: r.data.maxText, class: 'license-edit' }); text.value = l.text;
  const msg = h('span', { class: 'muted' });
  const refresh = async () => { const v = await api('/api/license'); if (v.ok) { license = v.data; renderFooter(); } };
  const log = await api('/api/admin/license/acceptances');
  const acceptLog = !log.ok ? null : h('details', { class: 'accept-log' }, h('summary', { text: `Acceptance log (${log.data.total})` }),
    log.data.total ? h('table', {}, h('tr', {}, ['When', 'Who', 'Current wording'].map(x => h('th', { text: x }))),
      log.data.recent.map(a => h('tr', {}, h('td', { text: new Date(a.time).toLocaleString() }),
        h('td', { text: a.signedIn ? (a.name || 'Signed-in account') : 'Anonymous browser' }),
        h('td', { text: a.current ? 'Yes' : 'No, accepted an earlier wording' })))) : h('p', { class: 'muted', text: 'Nobody has accepted yet.' }));
  return h('div', { class: 'panel' }, h('h3', { text: 'License agreement' }),
    h('p', { class: 'muted', text: 'Shown at /license and in the footer. When "require acceptance" is on, visitors must tick an agree box before any download. Acceptance is remembered in their browser until you change the wording. The default is a general-purpose example, not legal advice: have it reviewed for your country before relying on it.' }),
    h('div', { class: 'row' }, h('label', {}, enabled, ' Show the license')),
    h('div', { class: 'row' }, h('label', {}, require, ' Require acceptance before downloading')),
    h('div', { class: 'row' }, h('label', {}, 'Title ', title)),
    h('div', { class: 'row' }, h('label', {}, 'Copyright holder ', holder)),
    h('div', { class: 'row' }, h('label', {}, 'Contact for permissions ', contact)),
    h('p', { class: 'muted', text: 'In the text, {holder}, {site}, {year} and {contact} are filled in automatically.' }),
    text,
    h('div', { class: 'row' },
      h('button', { class: 'primary', text: 'Save', onclick: async () => {
        const res = await api('/api/admin/settings/license', { method: 'PUT', body: { enabled: enabled.checked, requireAcceptance: require.checked, title: title.value, holder: holder.value, contact: contact.value, text: text.value } });
        if (!res.ok) { msg.textContent = 'Could not save'; return; }
        text.value = res.data.text; title.value = res.data.title; msg.textContent = 'Saved'; await refresh();
      } }),
      h('button', { text: 'Reset text to default', onclick: () => { if (confirm('Replace the text with the built-in default? Save to apply.')) text.value = def; } }),
      h('a', { class: 'btn', href: '/license', target: '_blank', rel: 'noopener', text: 'Preview' }), msg), acceptLog);
}

async function linkPreviewPanel() {
  const r = await api('/api/admin/settings/link-previews');
  if (!r.ok) return h('div', { class: 'panel' }, h('h3', { text: 'Link previews' }), h('p', { class: 'err', text: 'Could not load this setting.' }));
  const on = h('input', { type: 'checkbox', checked: !!r.data.enabled });
  const msg = h('span', { class: 'muted' });
  return h('div', { class: 'panel' }, h('h3', { text: 'Link previews and checks' }),
    h('p', { class: 'muted', text: 'Once a day the server also asks each saved link whether it still opens, and tells you on the Overview page and in the gallery settings when one does not. For External links on a gallery, the server looks up the page once to get its title and picture, and keeps a small copy. Visitors only load that copy from your site; they never contact the other site until they click the link. Addresses on your own network are never contacted. Turn this off and External links show as plain cards, and nothing is fetched from those sites.' }),
    h('div', { class: 'row' }, h('label', {}, on, ' Fetch titles and pictures for External links, and check that links still open')),
    h('div', { class: 'row' }, h('button', { class: 'primary', text: 'Save', onclick: async () => {
      const res = await api('/api/admin/settings/link-previews', { method: 'PUT', body: { enabled: on.checked } });
      msg.textContent = res.ok ? 'Saved' : 'Could not save';
    } }), msg));
}

async function privacyNoticePanel() {
  const r = await api('/api/admin/settings/privacy');
  if (!r.ok) return h('div', { class: 'panel' }, h('h3', { text: 'Privacy notice' }), h('p', { class: 'err', text: 'Could not load this setting.' }));
  const p = r.data.privacy;
  const enabled = h('input', { type: 'checkbox', checked: !!p.enabled });
  const title = h('input', { type: 'text', value: p.title, maxlength: 100 });
  const contact = h('input', { type: 'text', value: p.contact, maxlength: 200, placeholder: 'you@example.com' });
  const text = h('textarea', { rows: 16, maxlength: r.data.maxText, value: p.text });
  const msg = h('span', { class: 'muted' });
  return h('div', { class: 'panel' }, h('h3', { text: 'Privacy notice' }),
    h('p', { class: 'muted', text: 'Shown at /privacy and linked from the footer, next to the license. The default describes what this app keeps (likes, comments, sign-in, statistics, email alerts) in plain words; read it and change anything that is not true for your site. {site}, {contact} and {year} are filled in when it is shown.' }),
    h('div', { class: 'row' }, h('label', {}, enabled, ' Show the privacy notice in the footer')),
    h('div', { class: 'row' }, h('label', {}, 'Title ', title)),
    h('div', { class: 'row' }, h('label', {}, 'Contact for data requests (email or web address) ', contact)),
    text,
    h('div', { class: 'row' },
      h('button', { class: 'primary', text: 'Save', onclick: async () => {
        const res = await api('/api/admin/settings/privacy', { method: 'PUT', body: { enabled: enabled.checked, title: title.value, contact: contact.value, text: text.value } });
        msg.textContent = res.ok ? 'Saved' : 'Could not save';
        if (res.ok) { const s = await api('/api/site'); if (s.ok) site = s.data; renderFooter(); }
      } }),
      h('button', { text: 'Restore the default text', onclick: () => { text.value = r.data.defaultText; msg.textContent = 'Default text loaded. Click Save to keep it.'; } }),
      h('a', { class: 'btn', href: '/privacy', target: '_blank', rel: 'noopener', text: 'Preview' }), msg));
}

// Export or delete everything held about one person (their likes, comments, sign-in record, subscription and statistics tied to their browser).
function personDataPanel() {
  const email = h('input', { type: 'email', placeholder: 'person@example.com', 'aria-label': 'Email address', list: 'privacy-people' });
  const list = h('datalist', { id: 'privacy-people' });
  const out = h('div');
  const msg = h('span', { class: 'muted' });
  api('/api/admin/privacy/people').then(r => { if (r.ok) list.replaceChildren(...r.data.map(x => h('option', { value: x.email, label: (x.name ? x.name + ' - ' : '') + x.where.join(', ') }))); });
  const summary = (d) => {
    const rows = [['Accounts', d.accounts.length], ['Comments', d.comments.length], ['Comment log entries', d.commentLog.length], ['Likes', d.likes.length], ['Caption suggestions', d.captionSuggestions.length],
      ['License acceptances', d.licenseAcceptances.length], ['Subscription', d.subscription.length], ['Group memberships', d.groupMemberships.length], ['Gallery invitations', d.galleryInvitations.length],
      ['Queued emails', d.queuedEmails.length], ['Visits tied to their browser', d.visits.length]];
    return h('table', { class: 'data' }, h('tbody', {}, rows.map(([k, n]) => h('tr', {}, h('td', { text: k }), h('td', { text: String(n) })))));
  };
  const look = async () => {
    msg.textContent = ''; out.replaceChildren();
    const r = await api('/api/admin/privacy/person?email=' + encodeURIComponent(email.value.trim()));
    if (!r.ok) { msg.textContent = typeof r.data === 'string' ? r.data : 'Could not look that person up.'; return; }
    const removeBlock = h('input', { type: 'checkbox' });
    const hasBlock = r.data.commentBlock.length > 0;
    const total = ['accounts', 'comments', 'commentLog', 'likes', 'captionSuggestions', 'licenseAcceptances', 'subscription', 'groupMemberships', 'galleryInvitations', 'queuedEmails', 'visits'].reduce((n, k) => n + r.data[k].length, 0);
    out.replaceChildren(...[h('h4', { text: 'Held about ' + r.data.email }), total ? summary(r.data) : h('p', { text: 'Nothing is held about this address.' }),
      h('p', { class: 'muted', text: r.data.note }),
      total ? h('div', { class: 'row' },
        h('a', { class: 'btn', href: '/api/admin/privacy/person?download=true&email=' + encodeURIComponent(r.data.email), download: 'data.json', text: 'Download everything (JSON)' })) : null,
      total ? h('div', { class: 'danger-zone' },
        hasBlock ? h('label', {}, removeBlock, ' Also remove their comment block (otherwise it is kept so they stay blocked)') : null,
        h('button', { class: 'danger', text: 'Delete everything about this person', onclick: async () => {
          if (!confirm('Delete everything held about ' + r.data.email + '? Their comments, likes, sign-in record, subscription and statistics tied to their browser are removed for good. This cannot be undone.')) return;
          const d = await api('/api/admin/privacy/delete', { method: 'POST', body: { email: r.data.email, removeBlock: removeBlock.checked } });
          if (!d.ok) { msg.textContent = 'Could not delete.'; return; }
          out.replaceChildren(h('p', { text: `Deleted: ${plural(d.data.comments, 'comment')}, ${plural(d.data.likes, 'like')}, ${plural(d.data.accounts, 'sign-in record')}, ${plural(d.data.commentLog, 'log entry')}, ${plural(d.data.visits, 'visit')} and ${plural(d.data.other, 'other item')}.` + (d.data.blockKept ? ' Their comment block was kept.' : '') }));
        } })) : null].filter(Boolean));
  };
  return h('div', { class: 'panel' }, h('h3', { text: 'Data about one person' }),
    h('p', { class: 'muted', text: 'Answer a request for "everything you hold about me", or a request to be forgotten. Enter the email address they signed in or subscribed with. Likes given while not signed in are tied only to a network address, so they cannot be matched to a person here.' }),
    h('div', { class: 'row' }, email, list, h('button', { class: 'primary', text: 'Look up', onclick: look }), msg), out);
}

async function updatesPanel() {
  const r = await api('/api/admin/settings/updates');
  if (!r.ok) return h('div', { class: 'panel' }, h('h3', { text: 'New versions' }), h('p', { class: 'err', text: 'Could not load this setting.' }));
  const on = h('input', { type: 'checkbox', checked: !!r.data.enabled });
  const msg = h('span', { class: 'muted' });
  return h('div', { class: 'panel' }, h('h3', { text: 'New versions' }),
    h('p', { class: 'muted', text: 'Off by default: the app contacts no one. When on, the server asks GitHub once a day for the newest version number (nothing about your site or visitors is sent) and the Overview page tells you when an update is available.' }),
    h('div', { class: 'row' }, h('label', {}, on, ' Tell me when a new version is available')),
    h('div', { class: 'row' }, h('button', { class: 'primary', text: 'Save', onclick: async () => {
      msg.textContent = 'Saving...';
      const res = await api('/api/admin/settings/updates', { method: 'PUT', body: { enabled: on.checked } });
      msg.textContent = !res.ok ? 'Could not save' : res.data.error ? 'Saved, but the version list could not be fetched.' : res.data.latest ? 'Saved. Newest version: v' + res.data.latest : 'Saved';
    } }), msg));
}

function siteNamePanel() {
  const name = h('input', { type: 'text', value: site.title, maxlength: 80 });
  const msg = h('span', { class: 'muted' });
  return h('div', { class: 'panel' }, h('h3', { text: 'Site name' }),
    h('p', { class: 'muted', text: 'Shown in the page header, as the home page heading and as the browser tab title on the home page.' }),
    h('div', { class: 'row' }, name, h('button', { class: 'primary', text: 'Save', onclick: async () => {
      const r = await api('/api/admin/settings/site', { method: 'PUT', body: { name: name.value } });
      if (!r.ok) { msg.textContent = 'Save failed'; return; }
      site.title = r.data.name; name.value = site.title; renderHeader(); document.title = 'Site settings - ' + site.title; msg.textContent = 'Saved';
    } }), msg));
}

async function adminPasswordPanel() {
  const me = (await api('/api/admin/me')).data || {};
  if (me.passwordFromContainer) return h('div', { class: 'panel' }, h('h3', { text: 'Admin password' }),
    h('p', { class: 'muted', text: 'The password is set by ADMIN_PASSWORD in the container settings. Change it there and apply.' }));
  if (me.passwordLogin === false) return h('div', { class: 'panel' }, h('h3', { text: 'Admin password' }),
    h('p', { class: 'muted', text: 'Password sign-in is turned off (single sign-on is used).' }));
  const cur = h('input', { type: 'password', placeholder: 'Current password', autocomplete: 'current-password' });
  const n1 = h('input', { type: 'password', placeholder: 'New password (10+ characters)', autocomplete: 'new-password' });
  const n2 = h('input', { type: 'password', placeholder: 'New password again', autocomplete: 'new-password' });
  const msg = h('span', { class: 'muted' });
  return h('div', { class: 'panel' }, h('h3', { text: 'Admin password' }),
    h('p', { class: 'muted', text: 'Forgotten it? Stop the container, delete the file admin-password in the app data folder, start it, and open /admin to choose a new one.' }),
    h('div', { class: 'row' }, cur, n1, n2, h('button', { class: 'primary', text: 'Change password', onclick: async () => {
      if (n1.value !== n2.value) { msg.textContent = 'The two new passwords are not the same.'; return; }
      const r = await api('/api/admin/password', { method: 'POST', body: { current: cur.value, new: n1.value } });
      if (r.ok) { cur.value = n1.value = n2.value = ''; msg.textContent = 'Password changed.'; }
      else msg.textContent = r.status === 429 ? 'Too many attempts, wait a minute.' : (r.data && r.data.message) || 'Could not change it.';
    } }), msg));
}

const seasonLabels = [['fall-spring', 'Fall and Spring (Fall is August to December)'], ['school-year', 'August to July ("2026-27 season")'], ['year', 'Calendar year'], ['off', 'Off (one list)']];
function homePanel() {
  const sel = h('select', { 'aria-label': 'Order of galleries' }, orderLabels.map(([v, t]) => h('option', { value: v, text: t })));
  const seasons = h('select', { 'aria-label': 'Group galleries by season' }, seasonLabels.map(([v, t]) => h('option', { value: v, text: t })));
  api('/api/admin/settings/home').then(r => { if (r.ok) { sel.value = r.data.order; seasons.value = r.data.seasons || 'fall-spring'; } });
  return h('div', { class: 'panel' }, h('h3', { text: 'Home page' }),
    h('p', { class: 'muted', text: 'The order of galleries on the public home page and in the admin list. Galleries without an event date come last when sorting by event date.' }),
    h('div', { class: 'row' }, h('label', {}, 'Order ', sel)),
    h('p', { class: 'muted', text: 'Seasons: the home page shows the newest season first and folds earlier seasons away, so parents find this season\'s games straight away. A gallery goes in the season of its event date (or the day it was made). To name a season yourself, such as "Fall 2026 travel", type it in the gallery\'s Season box.' }),
    h('div', { class: 'row' }, h('label', {}, 'Seasons ', seasons)),
    h('div', { class: 'row' }, h('button', { class: 'primary', text: 'Save', onclick: async () => {
      const r = await api('/api/admin/settings/home', { method: 'PUT', body: { order: sel.value, seasons: seasons.value } });
      toast(r.ok ? 'Saved' : 'Save failed');
    } })));
}

function statsSettingsPanel() {
  const enabled = h('input', { type: 'checkbox', checked: true });
  const includeAdmin = h('input', { type: 'checkbox' });
  const useCookie = h('input', { type: 'checkbox', checked: true });
  const days = h('input', { type: 'number', min: 0, max: 3650, value: 180 });
  days.style.width = '110px';
  const msg = h('span', { class: 'muted' });
  api('/api/admin/stats/settings').then(r => { if (r.ok) { enabled.checked = r.data.enabled; days.value = r.data.retentionDays; includeAdmin.checked = !!r.data.includeAdmin; useCookie.checked = r.data.useCookie !== false; } });
  return h('div', { class: 'panel' }, h('h3', { text: 'Visitor statistics' }),
    h('p', { class: 'muted', text: 'Records gallery views, photo views, downloads, password attempts and uploads with the visitor IP address, country (when available) and browser. Visits you make while signed in as admin are not recorded unless you switch that on below (useful for testing). IP addresses are personal data, so keep only what you need.' }),
    h('div', { class: 'row' }, h('label', {}, enabled, ' Record visitor activity')),
    h('div', { class: 'row' }, h('label', {}, includeAdmin, ' Also record my own visits while signed in as admin')),
    h('div', { class: 'row' }, h('label', {}, useCookie, ' Tell browsers apart with an anonymous id cookie (separates people who share an IP address)')),
    h('div', { class: 'row' }, h('label', {}, 'Keep records for ', days, ' days (0 = forever)')),
    h('div', { class: 'row' },
      h('button', { class: 'primary', text: 'Save', onclick: async () => {
        const r = await api('/api/admin/stats/settings', { method: 'PUT', body: { enabled: enabled.checked, retentionDays: Number(days.value) || 0, includeAdmin: includeAdmin.checked, useCookie: useCookie.checked } });
        msg.textContent = r.ok ? 'Saved' : 'Save failed';
      } }),
      h('a', { class: 'btn', href: '/admin/stats', text: 'Open statistics' }),
      h('button', { class: 'danger', text: 'Delete all records...', onclick: async () => {
        if (!confirm('Permanently delete ALL recorded visitor activity?')) return;
        const r = await api('/api/admin/stats', { method: 'DELETE' });
        msg.textContent = r.ok ? `Deleted ${r.data.removed} records` : 'Failed';
      } }), msg));
}

async function ssoPanel() {
  const r = await api('/api/admin/settings/sso');
  if (!r.ok) return h('div', { class: 'panel' }, h('p', { class: 'err', text: 'Could not load the sign-in settings.' }));
  let d = r.data;
  const locked = d.fromContainer;
  const cb = (checked) => h('input', { type: 'checkbox', checked });
  const enabled = cb(d.enabled), allowHttp = cb(d.allowHttp), hidePw = cb(d.hidePasswordLogin);
  const authority = h('input', { type: 'text', value: d.authority, placeholder: 'https://auth.example.com/realms/gallery', disabled: locked });
  authority.style.width = 'min(34em, 100%)';
  const clientId = h('input', { type: 'text', value: d.clientId, placeholder: 'photogallery', disabled: locked });
  const secret = h('input', { type: 'password', autocomplete: 'new-password', placeholder: d.secretSet ? 'Saved (leave empty to keep it)' : '', disabled: locked });
  const role = h('input', { type: 'text', value: d.adminRole, disabled: locked });
  for (const x of [enabled, allowHttp]) x.disabled = locked;
  const msg = h('span', { class: 'muted' });
  const checkOut = h('div', {});
  const testOut = h('div', {});
  const current = () => ({ enabled: enabled.checked, authority: authority.value, clientId: clientId.value, clientSecret: secret.value, adminRole: role.value, allowHttp: allowHttp.checked, hidePasswordLogin: hidePw.checked });
  const refreshHide = () => {
    hidePw.disabled = locked || !d.testedAt || !enabled.checked;
    if (hidePw.disabled && !locked) hidePw.checked = false;
  };
  refreshHide();
  enabled.addEventListener('change', refreshHide);

  const copy = (label, value) => h('div', { class: 'row' }, h('span', { text: label + ' ' }), h('code', { text: value }), ' ',
    h('button', { text: 'Copy', onclick: async (e) => { try { await navigator.clipboard.writeText(value); e.target.textContent = 'Copied'; } catch { e.target.textContent = 'Select and copy'; } } }));

  const save = async () => {
    msg.textContent = 'Saving...';
    const res = await api('/api/admin/settings/sso', { method: 'PUT', body: current() });
    if (res.ok) { d = res.data; secret.value = ''; secret.placeholder = d.secretSet ? 'Saved (leave empty to keep it)' : ''; refreshHide(); msg.textContent = 'Saved'; }
    else msg.textContent = typeof res.data === 'string' ? res.data : 'Save failed';
    return res.ok;
  };
  const stepRow = (s) => h('div', { class: 'row' }, h('strong', { text: s.status === 'ok' ? 'OK  ' : s.status === 'warn' ? 'Check  ' : 'Problem  ' }), s.text);
  const check = async () => {
    checkOut.replaceChildren(h('p', { class: 'muted', text: 'Checking...' }));
    const res = await api('/api/admin/settings/sso/check', { method: 'POST', body: current() });
    checkOut.replaceChildren(...(res.ok ? res.data.steps.map(stepRow) : [h('p', { class: 'err', text: 'The check failed to run.' })]));
  };

  const showTest = async (id) => {
    const res = await api('/api/admin/settings/sso/test-result?id=' + encodeURIComponent(id));
    if (!res.ok) { testOut.replaceChildren(h('p', { class: 'muted', text: 'That test result has expired. Run the test sign-in again.' })); return; }
    const t = res.data;
    const rows = [];
    if (!t.ok) rows.push(h('p', { class: 'err', text: t.error || 'Sign-in failed.' }));
    else {
      rows.push(h('p', {}, h('strong', { text: 'Signed in as ' + t.name }), t.email ? ' (' + t.email + ')' : ''));
      rows.push(h('div', { class: 'row' }, h('strong', { text: t.emailVerified ? 'OK  ' : 'Problem  ' }),
        t.emailVerified ? 'The provider says this email address is verified.' : 'The provider says this email address is not verified. Open the user in Keycloak and switch on "Email verified". Without it this account cannot be an admin, and later cannot comment.'));
      rows.push(h('div', { class: 'row' }, h('strong', { text: t.adminRoleFound ? 'OK  ' : 'Problem  ' }),
        t.adminRoleFound ? `The admin role "${t.adminRole}" came with the sign-in.`
          : `The role "${t.adminRole}" did not come with the sign-in. In Keycloak, create a realm role with that name (Realm roles, Create role) and give it to this user (Users, the user, Role mapping, Assign role). Roles that did come: ${t.roles.length ? t.roles.join(', ') : 'none'}.`));
      rows.push(t.isAdmin
        ? h('p', {}, h('strong', { text: 'Everything works. ' }), 'This account would be an admin. You can now turn sign-in on and, if you like, hide the password form.')
        : h('p', { class: 'muted', text: 'Fix the problems above and test again.' }));
    }
    testOut.replaceChildren(...rows);
  };
  const testId = new URLSearchParams(location.search).get('test');
  if (testId) showTest(testId);

  const o = d.origin;
  const howTo = h('details', { open: !d.configured && !locked },
    h('summary', { text: 'How to set up Keycloak for this site' }),
    h('p', { class: 'muted', text: 'Keycloak is the program that holds your family\'s sign-ins. If you do not have one yet, install it first (the Keycloak project has a short guide for Docker); then do the following once.' }),
    h('ol', {},
      h('li', { text: 'Open the Keycloak admin console. Pick the realm for your family (or create one, for example "gallery"). The provider address below is your Keycloak address plus /realms/ and the realm name.' }),
      h('li', {}, 'Go to Clients, then Create client. Type "OpenID Connect", Client ID "photogallery". Turn Client authentication ON and keep Standard flow ticked (untick Direct access grants). On the last page enter:',
        copy('Valid redirect URI', d.redirectUri), copy('Valid post logout redirect URI', d.logoutUri), copy('Web origin', o)),
      h('li', { text: 'Open the new client, then its Credentials tab, and copy the Client secret.' }),
      h('li', {}, 'Go to Realm roles, Create role, and name it ', h('code', { text: d.defaultRole }), ' (or another name, entered below). Then Users, your own user, Role mapping, Assign role, and give it to yourself. Only people with this role can manage the site.'),
      h('li', { text: 'While you are on your user, check that it has an email address and that "Email verified" is switched on. Family members need this too, to comment later.' }),
      h('li', { text: 'Fill in the form below, press Save, then Check the connection, then Test sign-in.' })));

  return h('div', { class: 'panel' }, h('h3', { text: 'Sign-in with your own account provider (single sign-on)' }),
    h('p', { class: 'muted', text: 'Lets family and friends sign in with an account, so they can suggest changes to captions and, later, comment, and lets you sign in as the admin without a shared password. It works with Keycloak, or any provider that speaks OpenID Connect.' }),
    locked ? h('p', {}, h('strong', { text: 'Set in the container. ' }), 'These details come from the container\'s settings (OIDC_AUTHORITY, OIDC_CLIENT_ID and friends), so they cannot be changed here. You can still check the connection and test a sign-in.') : howTo,
    h('div', { class: 'row' }, h('label', {}, enabled, ' Offer sign-in to visitors')),
    h('div', { class: 'row' }, h('label', {}, 'Provider address ', authority)),
    h('div', { class: 'row' }, h('label', {}, allowHttp, ' Allow an http:// address (only for a provider on your home network)')),
    h('div', { class: 'row' }, h('label', {}, 'Client ID ', clientId), ' ', h('label', {}, 'Client secret ', secret)),
    h('div', { class: 'row' }, h('label', {}, 'Admin role ', role), h('span', { class: 'muted', text: ' People with this role in the provider are admins (they also need a verified email).' })),
    h('div', { class: 'row' }, h('label', {}, hidePw, ' Hide the admin password form'),
      h('span', { class: 'muted', text: locked ? ' (set by ADMIN_PASSWORD_LOGIN in the container)' : d.testedAt ? ' (only do this once you are sure you can sign in through your provider)' : ' (available after a test sign-in as an admin works)' })),
    h('div', { class: 'row' },
      locked ? null : h('button', { class: 'primary', text: 'Save', onclick: save }),
      h('button', { text: 'Check the connection', onclick: check }),
      h('button', { text: 'Test sign-in', title: 'Signs in through your provider in this window and shows what it sent; it does not change your session', onclick: async () => {
        if (!locked && !(await save())) return;
        location.href = '/auth/test-login';
      } }), msg),
    checkOut, testOut,
    d.testedAt ? h('p', { class: 'muted', text: 'Last successful test sign-in as an admin: ' + new Date(d.testedAt + (/Z$/.test(d.testedAt) ? '' : 'Z')).toLocaleString() }) : null);
}

function emailPanel() {
  const cb = (checked) => h('input', { type: 'checkbox', checked });
  const loginAlerts = cb(true), enabled = cb(false), uploads = cb(true), linkAlerts = cb(true), feedbackAlerts = cb(true), expiring = cb(true), weekly = cb(false), subscribers = cb(true);
  const subMail = h('select', { 'aria-label': 'How often subscribers get email' }, [['daily', 'once a day'], ['weekly', 'once a week'], ['now', 'straight away, one email for each']].map(([v, t]) => h('option', { value: v, text: t })));
  const subCount = h('span', { class: 'muted' });
  api('/api/admin/subscribers/count').then(r => { if (r.ok) subCount.textContent = `${r.data.confirmed} confirmed, ${r.data.pending} waiting to confirm`; });
  const host = h('input', { type: 'text', placeholder: 'smtp.example.com' });
  const port = h('input', { type: 'number', min: 1, max: 65535, value: 25 });
  port.style.width = '90px';
  const secure = cb(false);
  const user = h('input', { type: 'text', placeholder: 'you@example.com', autocomplete: 'off' });
  const pass = h('input', { type: 'password', autocomplete: 'new-password' });
  let passwordSet = false, presets = [], preset = '';
  const presetPick = h('select', { 'aria-label': 'Email provider' }, h('option', { value: '', text: 'Choose your email provider...' }));
  const steps = h('p', { class: 'muted' });
  const showSteps = () => {
    const p = presets.find(x => x.id === preset);
    steps.replaceChildren(...(p ? [p.steps, p.link ? ' ' : '', p.link ? h('a', { href: p.link, target: '_blank', rel: 'noopener', text: 'Open the page for this' }) : ''] : []));
  };
  presetPick.onchange = () => {
    preset = presetPick.value;
    const p = presets.find(x => x.id === preset);
    if (p) {
      if (p.host || preset !== 'custom') host.value = p.host;
      port.value = p.port; secure.checked = p.security === 'starttls';
      if (!p.needsLogin) { user.value = ''; pass.value = ''; passwordSet = false; pass.placeholder = ''; }
      else if (user.value && !from.value) from.value = user.value;
    }
    showSteps();
  };
  user.addEventListener('change', () => { if (user.value.includes('@') && (!from.value || from.value === lastAutoFrom)) { from.value = user.value; lastAutoFrom = user.value; } });
  let lastAutoFrom = '';
  api('/api/admin/settings/email/presets').then(r => {
    if (!r.ok) return;
    presets = r.data;
    presets.forEach(x => presetPick.append(h('option', { value: x.id, text: x.label, selected: x.id === preset })));
    showSteps();
  });
  const from = h('input', { type: 'text', placeholder: 'gallery@example.com' });
  const to = h('input', { type: 'text', placeholder: 'you@example.com' });
  const url = h('input', { type: 'text', placeholder: location.origin });
  const days = h('input', { type: 'number', min: 1, max: 30, value: 3 });
  days.style.width = '70px';
  const msg = h('span', { class: 'muted' });
  const outbox = h('div', { class: 'muted' });
  const current = () => ({
    enabled: enabled.checked, host: host.value, port: Number(port.value) || 25, security: secure.checked ? 'starttls' : 'none',
    username: user.value, password: pass.value, preset, from: from.value, to: to.value,
    siteUrl: url.value || location.origin, guestUploads: uploads.checked, linkAlerts: linkAlerts.checked, feedbackAlerts: feedbackAlerts.checked,
    galleryExpiring: expiring.checked, expiryDays: Number(days.value) || 3, weeklySummary: weekly.checked, loginAlerts: loginAlerts.checked,
    subscribers: subscribers.checked, subscriberMail: subMail.value
  });
  const loadOutbox = async () => {
    const r = await api('/api/admin/settings/email/outbox');
    if (!r.ok) return;
    outbox.replaceChildren(r.data.length ? h('table', {}, h('tr', {}, ['When', 'Subject', 'Status'].map(x => h('th', { text: x }))),
      r.data.map(m => h('tr', {}, h('td', { text: new Date(m.createdAt + (/Z$/.test(m.createdAt) ? '' : 'Z')).toLocaleString() }), h('td', { text: m.subject }),
        h('td', { text: m.sentAt ? 'Sent' : m.failed ? 'Gave up: ' + m.error : m.attempts ? `Retrying (${m.error})` : 'Waiting to send' })))) : 'No alerts sent yet.');
  };
  api('/api/admin/settings/email').then(r => {
    if (!r.ok) return;
    const d = r.data;
    enabled.checked = d.enabled; host.value = d.host; port.value = d.port; secure.checked = d.security === 'starttls';
    user.value = d.username || ''; passwordSet = !!d.passwordSet; pass.placeholder = passwordSet ? 'Saved (leave empty to keep it)' : ''; preset = d.preset || '';
    presetPick.value = preset; showSteps(); lastAutoFrom = '';
    from.value = d.from; to.value = d.to; url.value = d.siteUrl || '';
    uploads.checked = d.guestUploads; linkAlerts.checked = d.linkAlerts; feedbackAlerts.checked = d.feedbackAlerts !== false; expiring.checked = d.galleryExpiring; days.value = d.expiryDays; weekly.checked = d.weeklySummary; loginAlerts.checked = d.loginAlerts !== false; subscribers.checked = d.subscribers !== false; subMail.value = d.subscriberMail || 'daily';
  });
  loadOutbox();
  return h('div', { class: 'panel' }, h('h3', { text: 'Email alerts' }),
    h('p', { class: 'muted', text: 'Sends you a short email through your mail relay. Mail is queued and retried if the relay is unavailable.' }),
    h('div', { class: 'row' }, h('label', {}, enabled, ' Send email alerts')),
    h('div', { class: 'row' }, h('label', {}, 'Email provider ', presetPick)),
    steps,
    h('div', { class: 'row' }, h('label', {}, 'Mail server ', host, ' port ', port)),
    h('div', { class: 'row' }, h('label', {}, secure, ' Use a secure connection (most providers need this)')),
    h('div', { class: 'row' }, h('label', {}, 'User name ', user), ' ', h('label', {}, 'Password ', pass), h('span', { class: 'muted', text: ' (leave both empty for a relay that needs no sign-in)' })),
    h('div', { class: 'row' }, h('label', {}, 'Send from ', from)),
    h('div', { class: 'row' }, h('label', {}, 'Send alerts to ', to)),
    h('div', { class: 'row' }, h('label', {}, 'Site address for links ', url)),
    h('div', { class: 'row' }, h('label', {}, uploads, ' A guest uploads photos that need approval')),
    h('div', { class: 'row' }, h('label', {}, linkAlerts, ' A share link is nearly or fully used up')),
    h('div', { class: 'row' }, h('label', {}, feedbackAlerts, ' Visitors have sent you messages')),
    h('div', { class: 'row' }, h('label', {}, expiring, ' A gallery expires within ', days, ' days')),
    h('div', { class: 'row' }, h('label', {}, loginAlerts, ' Every wrong admin sign-in attempt')),
    h('div', { class: 'row' }, h('label', {}, subscribers, ' Let readers subscribe to emails about new galleries and photos'), subCount),
    h('div', { class: 'row' }, h('label', {}, 'Subscribers get new galleries and photos ', subMail), h('span', { class: 'muted', text: ' (once a day or a week is one email with everything new, and none when nothing is)' })),
    h('div', { class: 'row' }, h('label', {}, weekly, ' Weekly visitor summary (Mondays, after 08:00 server time)')),
    h('div', { class: 'row' },
      h('button', { class: 'primary', text: 'Save', onclick: async () => {
        const r = await api('/api/admin/settings/email', { method: 'PUT', body: current() });
        msg.textContent = r.ok ? 'Saved' : (r.data || 'Save failed');
        if (r.ok) { passwordSet = !!r.data.passwordSet; pass.value = ''; pass.placeholder = passwordSet ? 'Saved (leave empty to keep it)' : ''; }
      } }),
      h('button', { text: 'Send test email', onclick: async () => {
        msg.textContent = 'Sending...';
        const r = await api('/api/admin/settings/email/test', { method: 'POST', body: current() });
        msg.textContent = r.ok ? 'Test email sent. Check your inbox.' : (r.data || 'Failed');
        loadOutbox();
      } }), msg),
    h('h4', { text: 'Recent alerts' }), outbox);
}

// photo name linking to the full-size image (or, with viewer=true, to the photo page), plus its gallery
function photoLink(p, viewer = false) {
  const page = p.slug ? `/g/${encodeURIComponent(p.slug)}/p/${p.id}` : null;
  const main = viewer && page
    ? h('a', { href: page, text: p.name, title: 'Open in the gallery viewer' })
    : h('a', { href: `/api/admin/photos/${p.id}/full`, target: '_blank', rel: 'noopener', text: p.name, title: 'Open the full-size photo' });
  const gal = !p.gallery ? null : p.slug
    ? h('a', { href: viewer ? `/g/${encodeURIComponent(p.slug)}` : page, text: p.gallery, title: viewer ? 'Open the gallery' : 'Open in the gallery viewer' })
    : p.gallery;
  return h('span', {}, main, gal ? h('span', { class: 'muted' }, ' (', gal, ')') : null);
}

// ---------- automatic tagging ----------
const aiErr = (res) => typeof res.data === 'string' && res.data ? res.data : 'That did not work. Try again.';

// The AI providers that read jersey numbers, in the order they are tried. Only providers that are switched on and fully
// set up are tried, so with one set up there is no fallback. Keys are never shown again after saving.
async function visionPanel() {
  const r = await api('/api/admin/settings/vision');
  if (!r.ok) return h('p', { class: 'err', text: 'Could not load these settings.' });
  let rows = r.data.providers.map(p => ({ ...p, apiKey: '' }));
  const list = h('div', { class: 'vision-list' });
  const auto = h('input', { type: 'number', min: 0, max: 100, value: r.data.autoApproveAt, 'aria-label': 'Approve automatically at this confidence' });
  const autoNew = h('input', { type: 'checkbox', checked: !!r.data.autoCheckNew });
  const describe = h('input', { type: 'checkbox', checked: !!r.data.describePhotos });
  const descStatus = h('span', { class: 'muted', role: 'status' });
  const loadDescStatus = async () => {
    const c = await api('/api/admin/settings/vision/descriptions');
    if (!c.ok) return;
    const d = c.data;
    descStatus.replaceChildren(`${d.described} of ${d.total} photos have a description` + (d.byHand ? ` (${d.byHand} written by you)` : '') + '.',
      d.failed ? h('span', {}, ` ${plural(d.failed, 'photo')} failed three times. `, h('button', { text: 'Try them again', onclick: async () => { await api('/api/admin/settings/vision/descriptions/retry', { method: 'POST' }); loadDescStatus(); } })) : '');
  };
  loadDescStatus();
  const msg = h('span', { class: 'muted', role: 'status' });
  const hints = {
    ollama: 'Runs on your own computer, so photos stay on your network. Install a vision model first, for example: ollama pull qwen3-vl:8b-instruct (needs about 8 GB of graphics memory; qwen3-vl:4b-instruct for less). Use an instruct model: the thinking versions (plain qwen3-vl:8b) spend their answer reasoning and leave no room for the numbers.',
    anthropic: 'Needs an API key from console.anthropic.com, billed per photo. A Claude Pro or Max subscription cannot be used here: Anthropic only allows API keys in other apps.',
    openai: 'Needs an API key from platform.openai.com, billed per photo. A ChatGPT subscription cannot be used here yet. Type a model that can see images.',
  };
  const collect = () => ({ autoApproveAt: Number(auto.value) || 0, autoCheckNew: autoNew.checked, describePhotos: describe.checked, providers: rows.map(p => ({ kind: p.kind, enabled: p.enabled, url: p.url, model: p.model, apiKey: p.apiKey, sendPhotosAgreed: p.sendPhotosAgreed, timeoutSeconds: p.timeoutSeconds })) });
  const draw = () => {
    list.replaceChildren(...rows.map((p, i) => {
      const on = h('input', { type: 'checkbox', checked: p.enabled, onchange: (e) => { p.enabled = e.target.checked; } });
      const model = h('input', { type: 'text', value: p.model, maxlength: 100, placeholder: p.kind === 'openai' ? 'a vision model name' : '', 'aria-label': p.label + ' model', oninput: (e) => { p.model = e.target.value; } });
      const url = p.cloud ? null : h('input', { type: 'url', value: p.url, maxlength: 200, placeholder: 'http://192.168.1.20:11434', 'aria-label': 'Ollama address', oninput: (e) => { p.url = e.target.value; } });
      const key = p.cloud ? h('input', { type: 'password', autocomplete: 'off', maxlength: 300, placeholder: p.keySet ? 'Saved. Paste a new key to replace it.' : 'Paste the API key', 'aria-label': p.label + ' API key', oninput: (e) => { p.apiKey = e.target.value; } }) : null;
      const agree = p.cloud ? h('label', { class: 'sheet-row' }, h('input', { type: 'checkbox', checked: p.sendPhotosAgreed, onchange: (e) => { p.sendPhotosAgreed = e.target.checked; } }),
        ' I understand that photos, often of children, are sent to this company to be read.') : null;
      const limit = h('input', { type: 'number', min: 0, max: 86400, step: 1, value: p.timeoutSeconds, 'aria-label': p.label + ' timeout per photo in seconds', oninput: (e) => { p.timeoutSeconds = Math.max(0, Math.round(Number(e.target.value) || 0)); } });
      const result = h('div', { class: 'muted', role: 'status' });
      const test = h('button', { text: 'Test', onclick: async () => {
        test.disabled = true; result.className = 'muted'; result.textContent = 'Asking… a local model can take a minute the first time.';
        const t = await api('/api/admin/settings/vision/test', { method: 'POST', body: { kind: p.kind, settings: collect() } });
        test.disabled = false;
        if (!t.ok) { result.className = 'err'; result.textContent = aiErr(t); return; }
        if (t.data.ok) { result.className = 'ok'; result.textContent = `It answered in ${(t.data.ms / 1000).toFixed(1)} s` + (t.data.photo ? ` and read ${t.data.numbers.length ? t.data.numbers.join(', ') : 'no numbers'} on ${t.data.photo}.` : '.'); }
        else { result.className = 'err'; result.textContent = 'It did not work: ' + t.data.error; }
      } });
      const move = (d) => { const j = i + d; if (j < 0 || j >= rows.length) return; [rows[i], rows[j]] = [rows[j], rows[i]]; draw(); };
      return h('div', { class: 'group-card vision-card' },
        h('div', { class: 'row' }, h('b', { text: `${i + 1}. ${p.label}` }), h('span', { class: 'grow' }),
          h('button', { text: '↑', title: 'Try earlier', 'aria-label': 'Move ' + p.label + ' up', disabled: i === 0, onclick: () => move(-1) }),
          h('button', { text: '↓', title: 'Try later', 'aria-label': 'Move ' + p.label + ' down', disabled: i === rows.length - 1, onclick: () => move(1) })),
        h('div', { class: 'form1' },
          field('Use it', h('label', {}, on, ' Switched on')),
          url ? field('Address', url) : null,
          key ? field('API key', key) : null,
          field('Model', model),
          field('Timeout per photo', h('label', {}, limit, ' seconds'), '0 means no limit: a stalled server then waits until you press Stop. When the time runs out the photo counts as a failed try, and the next provider is asked if one is set up.'),
          agree ? field('Photos', agree) : null),
        h('p', { class: 'muted', text: hints[p.kind] }),
        h('div', { class: 'row' }, test), result);
    }));
  };
  draw();
  const save = h('button', { class: 'primary', text: 'Save', onclick: async () => {
    const s = await api('/api/admin/settings/vision', { method: 'PUT', body: collect() });
    if (!s.ok) { msg.textContent = aiErr(s); return; }
    rows = s.data.providers.map(p => ({ ...p, apiKey: '' })); draw(); loadDescStatus();
    const ready = rows.filter(p => p.ready).map(p => p.label);
    msg.textContent = ready.length === 0 ? 'Saved. No provider is ready yet, so nothing will be checked.' : ready.length === 1 ? `Saved. Only ${ready[0]} will be used; there is no fallback.` : `Saved. Tried in this order: ${ready.join(', then ')}.`;
  } });
  return h('div', {}, taggingActivity(), descriptionActivity(), h('div', { class: 'panel' }, h('h3', { text: 'Automatic tagging' }),
    h('p', { class: 'muted', text: 'An AI model looks at each photo and reads the jersey numbers of your team\'s players, so parents can find their child. Providers are tried from the top. Only providers that are switched on and fully set up are used, so if you set up just one, nothing else is ever tried. Photos are checked when you press a button in a gallery\'s Players section, or by themselves when new photos arrive if you switch that on below.' }),
    list,
    h('div', { class: 'form1' }, field('Approve automatically', h('label', {}, auto, ' % sure or more'), '0 (recommended) means every suggestion waits for you to check it. Tags are only added after you approve them.'),
      field('New photos', h('label', {}, autoNew, ' Check new photos automatically'), 'When a scan or upload adds photos to a gallery that has a team, they are checked in the background. Each gallery can change this in its Players section; galleries left on "Use the main setting" follow this box. Suggestions still wait for your review unless you approve automatically above.'),
      field('Descriptions', h('div', {}, h('label', {}, describe, ' Describe each photo so parents can search for it'), h('div', {}, descStatus)),
        'The first ready provider writes a sentence or two about what is happening (a header in the rain, a save, a celebration), so a search finds it. It names your own team\'s players: tagged players, and untagged ones whose number it can read on your jersey, by their roster name (or #number when the roster has no name), calls the teams by their names (the opponent from a title like \"Hurricanes vs Rovers\"), and describes opponents only in general words. When a photo\'s players change, its description is written again. Descriptions you write or edit yourself are never replaced. A cloud provider bills for each photo.')),
    h('div', { class: 'row' }, save, msg)));
}

// Every gallery's player check: running, waiting, or ended in the last day. Refreshes every 2 seconds while one runs.
function taggingActivity() {
  const box = h('div', { 'aria-live': 'polite' });
  const panel = h('div', { class: 'panel' }, h('h3', { text: 'Activity' }), box);
  let timer = null, started = false;
  const load = async () => {
    clearTimeout(timer);
    if (started && !panel.isConnected) return;
    started = true;
    const r = await api('/api/admin/players/jobs');
    if (!r.ok) { box.replaceChildren(h('p', { class: 'err', text: 'Could not load the activity.' })); return; }
    if (!r.data.length) box.replaceChildren(h('p', { class: 'muted', text: 'No checks in the last day. Start one from a gallery\'s settings, in its Players section.' }));
    else box.replaceChildren(...r.data.map(({ job, pending }) => h('div', { class: 'job-gallery' },
      h('h4', {}, h('a', { href: `/admin/galleries/${job.galleryId}#players`, text: job.gallery || `Gallery ${job.galleryId}` }),
        h('span', { class: 'muted', text: job.running ? (job.waiting ? ' · waiting' : ' · running') : ' · finished' }),
        pending ? h('span', {}, ' · ', h('a', { href: `/admin/galleries/${job.galleryId}#players`, text: `${pending} waiting for review` })) : null),
      playerJobView(job, async () => { await api(`/api/admin/galleries/${job.galleryId}/players/stop`, { method: 'POST' }); load(); }, { recentCount: 5 }))));
    if (r.data.some(x => x.job.running)) timer = setTimeout(load, 2000);
    else timer = setTimeout(load, 15000);
  };
  load();
  return panel;
}

// Photo descriptions as they are written: the photo being described, how many wait, and the latest results with their
// text (or why they failed). Refreshes every 3 seconds while something is being written, otherwise every 15.
function descriptionActivity() {
  const box = h('div', { 'aria-live': 'polite' });
  const panel = h('div', { class: 'panel' }, h('h3', { text: 'Descriptions' }), box);
  let timer = null, started = false;
  const when = (t) => new Date(t + (/Z$/.test(t) ? '' : 'Z')).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
  const load = async () => {
    clearTimeout(timer);
    if (started && !panel.isConnected) return;
    started = true;
    const r = await api('/api/admin/settings/vision/descriptions/activity');
    if (!r.ok) { box.replaceChildren(h('p', { class: 'err', text: 'Could not load the descriptions activity.' })); timer = setTimeout(load, 15000); return; }
    const d = r.data, c = d.counts;
    const state = !d.on ? 'Switched off. Tick "Describe each photo" below and save to start.'
      : !d.ready ? 'No provider is ready, so nothing is being described.'
      : d.current ? `Describing ${d.current.name} (${d.current.gallery})…`
      : d.playerCheckRunning ? 'Waiting: a player check is running, and it goes first.'
      : d.waiting && d.backingOff ? `The last tries failed, so it waits before trying again${d.nextRoundAt ? ' (next at ' + when(d.nextRoundAt) + ')' : ''}. Saving these settings tries again straight away.`
      : d.waiting ? `${plural(d.waiting, 'photo')} waiting${d.nextRoundAt ? ', next round at ' + when(d.nextRoundAt) : ''}.`
      : c.total - c.described - (c.missingFailed || 0) > 0 ? `${plural(c.total - c.described - (c.missingFailed || 0), 'photo')} without a description and none waiting. Saving these settings looks again.`
      : 'All caught up.';
    box.replaceChildren(
      h('p', { text: state }),
      h('p', { class: 'muted', text: `${c.described} of ${c.total} photos have a description` + (c.byHand ? `, ${c.byHand} written by you` : '') + (d.on && d.waiting ? `; ${d.waiting} waiting` : '') + (c.failed ? `; ${c.failed} failed three times` : '') + '.' }),
      c.withRaw ? h('p', { class: 'muted', text: `A RAW file and the picture exported from it (IMG_1234.CR3 and IMG_1234.png) are one photo: counted once, with one description and one set of tags. ${c.withRaw} photos have both.` }) : '',
      d.recent.length ? h('ul', { class: 'desc-log' }, d.recent.slice(0, 20).map(e => h('li', { class: e.ok ? '' : 'failed' },
        h('img', { src: `/img/${e.photoId}/thumb`, alt: '', loading: 'lazy' }),
        h('div', {},
          h('div', {}, e.slug ? h('a', { href: `/g/${encodeURIComponent(e.slug)}/p/${e.photoId}`, text: e.photo }) : e.photo,
            h('span', { class: 'muted', text: ` · ${e.gallery || ''} · ${when(e.at)}` + (e.retag ? ' · rewritten after a retag' : '') + (e.ok && e.ms ? ` · ${(e.ms / 1000).toFixed(1)} s` : '') })),
          h('div', { text: e.text }))))) : h('p', { class: 'muted', text: d.on ? 'Nothing written since the app started.' : '' }));
    timer = setTimeout(load, d.current || (d.on && d.ready && d.waiting && !d.backingOff) ? 3000 : 15000);
  };
  load();
  return panel;
}

// Teams with their jersey colours and roster. The model only reads numbers on players in these colours, and only
// numbers on the roster become suggestions, because the other team can wear the same numbers.
// Jersey colours: common names offered as suggestions (any colour can be typed), and the plain words the AI model is given.
const JERSEY_COLOURS = ['white', 'black', 'red', 'maroon', 'orange', 'yellow', 'gold', 'green', 'dark green', 'light blue', 'blue', 'royal blue', 'navy', 'purple', 'pink', 'grey', 'silver', 'teal'];
const jerseyText = (shirt, number) => {
  shirt = (shirt || '').trim(); number = (number || '').trim();
  return shirt && number ? `${shirt} shirts with ${number} numbers` : shirt ? `${shirt} shirts` : number ? `${number} numbers` : '';
};
function colourInput(value, label, placeholder) {
  const sw = h('span', { class: 'swatch', 'aria-hidden': 'true' });
  const input = h('input', { type: 'text', maxlength: 60, value: value || '', placeholder, list: 'jersey-colours', 'aria-label': label, class: 'kit-colour', oninput: () => paint() });
  const paint = () => { const v = input.value.trim().replace(/\s+/g, ''); sw.style.background = v && CSS.supports('color', v) ? v : 'transparent'; };
  paint();
  const wrap = h('span', { class: 'colour-input' }, sw, input);
  Object.defineProperty(wrap, 'value', { get: () => input.value });
  return wrap;
}

// The team's logo and colours, for its galleries (and every page when "Use on every page" is on). They belong to the team,
// not a season, so they are set once on the team's card. For a team being added (t is null) nothing is saved until the
// team exists: the form's Add button calls el.saveFor(id) after it is created.
function teamLookEditor(t, onSaved) {
  let logo = t ? t.logo : null, file = null, fileUrl = null;
  const msg = h('span', { class: 'muted', role: 'status' });
  const logoBox = h('div', { class: 'look-logo' });
  const fileIn = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', hidden: true });
  const pickBtn = h('button', { type: 'button', onclick: () => fileIn.click() });
  const removeBtn = h('button', { type: 'button', class: 'danger', text: 'Remove logo' });
  const suggest = h('span', { class: 'look-suggest' });
  const colour = (value, label) => {
    const text = h('input', { type: 'text', maxlength: 7, value: value || '', placeholder: 'none', 'aria-label': label + ' (hex)' });
    const pick = h('input', { type: 'color', value: value || '#888888', 'aria-label': label });
    pick.addEventListener('input', () => { text.value = pick.value; draw(); });
    text.addEventListener('input', () => { const v = cleanHex(text.value); if (v) pick.value = v; draw(); });
    const clear = h('button', { type: 'button', class: 'kit-x', text: '×', title: 'No ' + label.toLowerCase(), 'aria-label': 'No ' + label.toLowerCase(), onclick: () => { text.value = ''; draw(); } });
    const wrap = h('span', { class: 'look-colour' }, pick, text, clear);
    wrap.get = () => text.value.trim();
    wrap.set = (v) => { text.value = v; pick.value = v; draw(); };
    return wrap;
  };
  const cleanHex = (v) => { v = String(v || '').trim().toLowerCase(); if (v && v[0] !== '#') v = '#' + v; if (/^#[0-9a-f]{3}$/.test(v)) v = '#' + [...v.slice(1)].map(c => c + c).join(''); return /^#[0-9a-f]{6}$/.test(v) ? v : ''; };
  const main = colour(t ? t.mainColor : '', 'Main colour'), second = colour(t ? t.secondColor : '', 'Second colour');
  const siteWide = h('input', { type: 'checkbox', checked: !!(t && t.siteLook) });
  const preview = h('div', { class: 'look-preview', 'aria-hidden': 'true' });
  const draw = () => {
    const src = fileUrl || logo;
    logoBox.replaceChildren(src ? h('img', { src, alt: 'Logo' }) : h('span', { class: 'muted', text: 'No logo' }));
    pickBtn.textContent = src ? 'Change logo' : 'Choose logo';
    removeBtn.hidden = !src;
    const m = cleanHex(main.get()), sc = cleanHex(second.get());
    const btn = h('span', { class: 'btn primary', text: 'Download' });
    if (m) { const c = hexRgb(m); btn.style.background = m; btn.style.borderColor = m; btn.style.color = contrast(c, [255, 255, 255]) >= contrast(c, [0, 0, 0]) ? '#fff' : '#000'; }
    preview.style.borderBottomColor = sc || m || 'var(--line)';
    preview.replaceChildren(...[src ? h('img', { src, alt: '' }) : null, h('b', { text: (t && t.name) || 'Your team' }), h('span', { class: 'grow' }), btn].filter(Boolean));
  };
  // the logo's own colours, offered with one tap: the most common strong colours, skipping white, black and grey
  const logoColours = (src) => {
    const img = new Image();
    img.onload = () => {
      try {
        const cv = document.createElement('canvas'), n = 48; cv.width = n; cv.height = n;
        const cx = cv.getContext('2d'); cx.drawImage(img, 0, 0, n, n);
        const d = cx.getImageData(0, 0, n, n).data, bins = new Map();
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] < 200) continue;
          const r = d[i], g = d[i + 1], b = d[i + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b);
          if (mx - mn < 40 && (mx > 200 || mx < 60)) continue;   // white, black
          const k = (r >> 5) + ',' + (g >> 5) + ',' + (b >> 5);
          const e = bins.get(k) || { n: 0, r: 0, g: 0, b: 0 }; e.n++; e.r += r; e.g += g; e.b += b; bins.set(k, e);
        }
        const top = [...bins.values()].sort((a, b) => b.n - a.n).map(e => [e.r / e.n, e.g / e.n, e.b / e.n]);
        const picked = [];
        for (const c of top) { if (picked.every(p => contrast(p, c) > 1.6)) picked.push(c); if (picked.length === 4) break; }
        suggest.replaceChildren(...(picked.length ? [h('span', { class: 'muted', text: 'From the logo: ' }), ...picked.map(c => {
          const hex = rgbHex(c);
          const b = h('button', { type: 'button', class: 'swatch', title: `${hex}: tap for the main colour, again for the second`, 'aria-label': 'Use ' + hex });
          b.style.background = hex;
          b.onclick = () => { if (cleanHex(main.get()) && cleanHex(main.get()) !== hex && !cleanHex(second.get())) second.set(hex); else main.set(hex); };
          return b;
        })] : []));
      } catch { suggest.replaceChildren(); }
    };
    img.src = src;
  };
  const upload = async (id) => {
    if (!file) return true;
    const fd = new FormData(); fd.append('file', file);
    const res = await api(`/api/admin/teams/${id}/logo`, { method: 'POST', form: fd });
    if (!res.ok) { msg.textContent = aiErr(res); return false; }
    logo = res.data.logo; file = null; if (fileUrl) URL.revokeObjectURL(fileUrl); fileUrl = null;
    return true;
  };
  const saveLook = async (id) => {
    const res = await api(`/api/admin/teams/${id}/look`, { method: 'PUT', body: { mainColor: main.get(), secondColor: second.get(), siteLook: siteWide.checked } });
    if (!res.ok) { msg.textContent = aiErr(res); return false; }
    return true;
  };
  fileIn.addEventListener('change', async () => {
    const f = fileIn.files[0]; fileIn.value = '';
    if (!f) return;
    if (f.size > 5e6) { msg.textContent = 'That picture is too big. Use one under 5 MB.'; return; }
    file = f; if (fileUrl) URL.revokeObjectURL(fileUrl); fileUrl = URL.createObjectURL(f);
    draw(); logoColours(fileUrl);
    if (t) { msg.textContent = 'Uploading...'; if (await upload(t.id)) { msg.textContent = 'Logo saved.'; onSaved && onSaved(); } }
  });
  removeBtn.addEventListener('click', async () => {
    if (file) { file = null; URL.revokeObjectURL(fileUrl); fileUrl = null; draw(); if (!t || !logo) return; }
    if (!t) return;
    const res = await api(`/api/admin/teams/${t.id}/logo`, { method: 'DELETE' });
    if (res.ok) { logo = null; draw(); suggest.replaceChildren(); msg.textContent = 'Logo removed.'; onSaved && onSaved(); } else msg.textContent = aiErr(res);
  });
  const save = t ? h('button', { type: 'button', class: 'primary', text: 'Save colours', onclick: async () => {
    if (await saveLook(t.id)) { msg.textContent = ''; toast(`${t.name}'s colours saved`); onSaved && onSaved(true); }
  } }) : null;
  draw();
  if (logo) logoColours(logo);
  const el = h('div', { class: 'team-look-editor' },
    h('div', { class: 'look-row' }, logoBox, h('div', {}, h('div', { class: 'row' }, pickBtn, removeBtn, fileIn), h('div', { class: 'muted', text: 'PNG with a clear background looks best. Shown on this team\'s galleries and in the header.' }))),
    h('div', { class: 'look-row' }, h('label', {}, h('span', { class: 'muted', text: 'Main ' }), main), h('label', {}, h('span', { class: 'muted', text: 'Second ' }), second), suggest),
    h('label', {}, siteWide, ' Use on every page (the home page, search, and galleries without a team)'),
    preview,
    h('div', { class: 'row' }, save, msg));
  el.saveFor = async (id) => (await upload(id)) && (main.get() || second.get() || siteWide.checked ? await saveLook(id) : true);
  return el;
}

async function teamsPanel() {
  const box = h('div');
  const render = async () => {
    const r = await api('/api/admin/teams');
    if (!r.ok) { box.replaceChildren(h('p', { class: 'err', text: 'Could not load the teams.' })); return; }
    // every roster place of each name: players with the same name are the same girl (the server links them the same way),
    // so a roster row can say where else she plays, even while the name is being typed
    const placesOf = new Map();
    for (const t of r.data) for (const p of t.players) {
      const k = (p.name || '').trim().toLowerCase();
      if (!k) continue;
      if (!placesOf.has(k)) placesOf.set(k, []);
      placesOf.get(k).push({ team: t, number: p.number });
    }
    // "also #11 on East Ridge (Fall 2026)": only teams with another name, not this team's other seasons
    const alsoOnText = (teamName, playerName) => {
      const other = (placesOf.get((playerName || '').trim().toLowerCase()) || []).filter(x => x.team.name.toLowerCase() !== (teamName || '').trim().toLowerCase());
      return other.length ? 'also ' + other.map((x, i) => (i ? (i === other.length - 1 ? ' and ' : ', ') : '') + `#${x.number} on ${x.team.fullName || x.team.name}`).join('') : '';
    };
    const editor = (t) => {
      const msg = h('span', { class: 'muted', role: 'status' });
      const name = h('input', { type: 'text', maxlength: 30, value: t ? t.name : '', placeholder: 'Team name, such as Hurricanes U12', 'aria-label': 'Team name' });
      const season = h('input', { type: 'text', maxlength: 40, value: t ? t.season || '' : '', placeholder: 'Fall 2026', 'aria-label': 'Season' });
      // jerseys: one row each with a name (Home, Away), the shirt colour and the number colour; saved as "Home: white shirts with black numbers"
      const kitList = h('div', { class: 'kit-list' });
      const kitRow = (k) => {
        const kname = h('input', { type: 'text', maxlength: 30, value: k ? k.name : '', placeholder: 'Home', 'aria-label': 'Jersey name', class: 'kit-name' });
        const shirt = colourInput(k ? k.shirt : '', 'Shirt colour', 'white');
        const num = colourInput(k ? k.number : '', 'Number colour', 'black');
        const row = h('div', { class: 'kit-row' },
          h('label', { class: 'kit-cell' }, h('span', { class: 'muted', text: 'Name' }), kname),
          h('label', { class: 'kit-cell' }, h('span', { class: 'muted', text: 'Shirt' }), shirt),
          h('label', { class: 'kit-cell' }, h('span', { class: 'muted', text: 'Numbers' }), num),
          h('button', { text: '×', class: 'kit-x', title: 'Remove this jersey', 'aria-label': 'Remove this jersey', onclick: () => { row.remove(); if (!kitList.children.length) kitList.append(kitRow(null)); } }));
        row.read = () => {
          const n = kname.value.trim().replace(/:/g, ' '), d = jerseyText(shirt.value, num.value);
          return d ? (n ? `${n}: ${d}` : d) : '';
        };
        return row;
      };
      const kits0 = t && t.kits.length ? t.kits.map(k => ({ name: k.name === k.description ? '' : k.name, shirt: k.shirt, number: k.number })) : [null];
      kitList.append(...kits0.map(kitRow));
      const colors = h('div', {}, h('datalist', { id: 'jersey-colours' }, JERSEY_COLOURS.map(c => h('option', { value: c }))),
        kitList, h('button', { text: '+ Add jersey', onclick: () => { const r = kitRow(null); kitList.append(r); r.querySelector('input').focus(); } }));
      colors.read = () => [...kitList.children].map(r => r.read()).filter(Boolean).join('\n');
      const names = h('input', { type: 'checkbox', checked: t ? t.tagWithNames : false });
      // roster: one row per player, the jersey number (typed, or picked from the numbers found in this team's photos), the name,
      // and on the right the other teams a player with this name is on
      const found = (t && t.found) || [];
      const foundId = 'found-numbers-' + (t ? t.id : 'new');
      const foundList = h('datalist', { id: foundId }, found.map(f => h('option', { value: f.number, label: `found in ${f.photos} photo${f.photos === 1 ? '' : 's'}` })));
      const rosterList = h('div', { class: 'roster-list' });
      const rosterRow = (p) => {
        const num = h('input', { type: 'text', inputmode: 'numeric', maxlength: 3, value: p ? p.number : '', placeholder: '#', list: foundId, 'aria-label': 'Jersey number', class: 'roster-num', oninput: () => { num.value = num.value.replace(/[^0-9]/g, ''); check(); } });
        const pname = h('input', { type: 'text', maxlength: 30, value: p ? p.name : '', placeholder: 'Name (optional)', 'aria-label': 'Player name', class: 'roster-name', oninput: () => note() });
        const also = h('span', { class: 'roster-also muted' });
        const note = () => { also.textContent = alsoOnText(name.value, pname.value); };
        pname.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addRow(); } });
        // pasting a whole roster ("10 Emma" per line) into a number box fills one row per line
        num.addEventListener('paste', e => {
          const text = (e.clipboardData || window.clipboardData).getData('text');
          if (!/\n/.test(text.trim())) return;
          e.preventDefault();
          const lines = text.split(/\r?\n/).map(l => /^#?\s*([0-9]{1,3})\b[\s\-:.,]*(.*)$/.exec(l.trim())).filter(Boolean);
          lines.forEach((m, i) => { const r = i === 0 ? row : rosterRow(null); r.num.value = m[1]; r.pname.value = m[2].trim().slice(0, 30); r.note(); if (i) rosterList.append(r); });
          check(); drawFound();
        });
        const row = h('div', { class: 'roster-row' }, num, pname,
          h('button', { text: '×', class: 'kit-x', title: 'Remove this player', 'aria-label': 'Remove this player', onclick: () => { row.remove(); if (!rosterList.children.length) rosterList.append(rosterRow(null)); check(); } }), also);
        row.num = num; row.pname = pname; row.note = note;
        note();
        return row;
      };
      const addRow = () => { const r = rosterRow(null); rosterList.append(r); r.num.focus(); };
      const rosterMsg = h('div', { class: 'err', role: 'status' });
      // flags a number used twice or a name without a number; returns false when the roster cannot be saved
      const check = () => {
        const rows = [...rosterList.children], seen = new Map();
        let ok = true, problem = '';
        for (const row of rows) {
          const n = row.num.value.trim();
          row.num.classList.remove('bad');
          if (!n && row.pname.value.trim()) { row.num.classList.add('bad'); ok = false; problem ||= `${row.pname.value.trim()} needs a jersey number.`; }
          if (n) { if (seen.has(n)) { row.num.classList.add('bad'); seen.get(n).num.classList.add('bad'); ok = false; problem ||= `#${n} is on the roster twice.`; } else seen.set(n, row); }
        }
        rosterMsg.textContent = problem;
        return ok;
      };
      rosterList.append(...(t && t.players.length ? t.players : [null]).map(rosterRow));
      name.addEventListener('input', () => [...rosterList.children].forEach(r => r.note()));
      const onRoster = () => new Set([...rosterList.children].map(r => r.num.value.trim()).filter(Boolean));
      // numbers found in photos that are not on the roster yet: one tap adds a row with that number
      const foundChips = h('div', { class: 'found-chips' });
      const drawFound = () => {
        const have = onRoster(), left = found.filter(f => !have.has(f.number));
        foundChips.replaceChildren(...(left.length ? [h('span', { class: 'muted', text: 'Found in photos: ' }), ...left.slice(0, 20).map(f => h('button', { class: 'num-chip', text: `#${f.number}`, title: `Found in ${f.photos} photo${f.photos === 1 ? '' : 's'}. Add to the roster.`, onclick: () => {
          const empty = [...rosterList.children].find(r => !r.num.value.trim() && !r.pname.value.trim());
          const r = empty || rosterRow(null); if (!empty) rosterList.append(r);
          r.num.value = f.number; check(); drawFound(); r.pname.focus();
        } }))] : []));
      };
      rosterList.addEventListener('input', drawFound);
      rosterList.addEventListener('click', () => setTimeout(drawFound));
      drawFound();
      const roster = h('div', {}, foundList, rosterList, rosterMsg,
        h('div', { class: 'row' }, h('button', { text: '+ Add player', onclick: addRow })), foundChips);
      roster.read = () => [...rosterList.children].map(r => { const n = r.num.value.trim(), nm = r.pname.value.trim(); return n ? (nm ? `${n} ${nm}` : n) : ''; }).filter(Boolean).join('\n');
      const look = t ? null : teamLookEditor(null);
      const save = h('button', { class: 'primary', text: t ? 'Save' : 'Add team', onclick: async () => {
        if (!check()) { msg.textContent = 'Fix the roster first.'; return; }
        const body = { name: name.value, season: season.value, colors: colors.read(), tagWithNames: names.checked, roster: roster.read() };
        const res = await api(t ? `/api/admin/teams/${t.id}` : '/api/admin/teams', { method: t ? 'PUT' : 'POST', body });
        if (!res.ok) { msg.textContent = aiErr(res); return; }
        // a new team's logo and colours are saved once it exists (a new season of a known team already has that team's)
        if (look && !res.data.logo && !res.data.mainColor && !(await look.saveFor(res.data.id))) toast('Team added, but its logo or colours were not saved. Set them on the team\'s card.');
        else toast(t ? 'Team saved' : 'Team added');
        render(); if (!t) refreshSite();
      } });
      const del = t ? h('button', { class: 'danger', text: t.season ? 'Delete this season' : 'Delete team', onclick: async () => {
        if (!confirm(`Delete ${t.fullName || t.name} and its roster? Tags already on photos stay. Suggestions still waiting are removed.`)) return;
        const res = await api(`/api/admin/teams/${t.id}`, { method: 'DELETE' });
        if (res.ok) render(); else msg.textContent = aiErr(res);
      } }) : null;
      const body = h('div', { class: 'form1' },
        field('Name', name, 'Used in tags, such as "Hurricanes U12 10". Every season of a team has the same name.'),
        field('Season', season, 'Such as Fall 2026. Each season has its own roster and jerseys. A gallery of this season is listed under it on the home page.'),
        field('Jerseys', colors, 'Each jersey the team wears: a name (Home, Away), the shirt colour and the number colour. Each gallery picks the jersey worn that day. Other teams may use the same colours.'),
        field('Roster', roster, 'One player per row: the jersey number (type it, or pick one the AI found in this team\'s photos), then a name if you like. Only these numbers are tagged. On the right you see the other teams a player with that name is on. Type a girl\'s name the same way on every roster she is on (#42 on one team, #11 on another, or a new season) so she is one player: a parent who follows her gets her photos from all of them. Two different girls with the same name need names that differ, such as Emma S. and Emma K. Names stay off the site unless names in tags is on.'),
        field('Names in tags', h('label', {}, names, ' Tag photos with the player\'s name ("Emma 10")'), 'Off keeps children\'s names off the site: tags use the team and number.'),
        look ? field('Logo and colours', look, 'The team\'s logo and colours dress its galleries: the main colour for buttons and highlights, the second for the stripe under the header. Every season shares them.') : null);
      const actions = h('div', { class: 'row' }, save, del, msg);
      if (!t) return h('div', { class: 'group-card' }, h('b', { text: 'Add a team' }), body, actions);
      const count = `${t.players.length} player${t.players.length === 1 ? '' : 's'}, ${t.galleries} galler${t.galleries === 1 ? 'y' : 'ies'}`;
      return h('details', { class: 'group-card season-card', 'data-remember': 'team-season:' + t.id },
        h('summary', {}, h('b', { text: t.season || 'No season' }), h('span', { class: 'muted', text: ' ' + count })), body, actions);
    };
    // one card per team (by name) holding its seasons, newest first, and a way to start the next season from the last one
    const groups = new Map();
    for (const t of r.data) { const k = t.name.toLowerCase(); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(t); }
    // newest season first by its year and part of the year ("Spring 2026" before "Fall 2026"), then by when it was set up
    const when = (t) => {
      const y = /(\d{4})/.exec(t.season || ''), term = (t.season || '').toLowerCase();
      const part = /spring/.test(term) ? 1 : /summer/.test(term) ? 2 : /fall|autumn/.test(term) ? 3 : /winter/.test(term) ? 4 : 0;
      return [y ? Number(y[1]) : 0, part, t.createdAt || ''];
    };
    const newerFirst = (a, b) => { const x = when(a), y = when(b); return (y[0] - x[0]) || (y[1] - x[1]) || String(y[2]).localeCompare(String(x[2])); };
    for (const list of groups.values()) list.sort(newerFirst);
    const teamCard = (seasons) => {
      const last = seasons[0];
      const msg = h('span', { class: 'muted', role: 'status' });
      const next = h('input', { type: 'text', maxlength: 40, placeholder: 'Spring 2027', 'aria-label': `New season of ${last.name}` });
      const start = async () => {
        const res = await api(`/api/admin/teams/${last.id}/copy`, { method: 'POST', body: { season: next.value } });
        if (res.ok) { toast(`Started ${res.data.fullName}. Edit its roster and jerseys, then choose it in the new season's galleries.`); render(); } else msg.textContent = aiErr(res);
      };
      next.addEventListener('keydown', e => { if (e.key === 'Enter') start(); });
      const players = seasons.reduce((n, x) => n + x.players.length, 0);
      return h('details', { class: 'group-card team-card', 'data-remember': 'team:' + last.name.toLowerCase() },
        h('summary', {}, teamBadge({ logo: last.logo, main: last.mainColor, second: last.secondColor }), h('b', { text: last.name }), h('span', { class: 'muted', text: ` ${seasons.length} season${seasons.length === 1 ? '' : 's'}` + (seasons[0].season ? `, latest ${seasons[0].season}` : '') }),
          last.siteLook ? h('span', { class: 'chip', text: 'Every page' }) : null),
        h('details', { class: 'group-card season-card', 'data-remember': 'team-look:' + last.name.toLowerCase() },
          h('summary', {}, h('b', { text: 'Logo and colours' }), h('span', { class: 'muted', text: last.logo || last.mainColor ? ' for every season' : ' not set' })),
          field('', teamLookEditor(last, () => { refreshSite(); render(); }), 'The main colour is used for buttons, links and highlights on this team\'s galleries, made lighter or darker where needed so it reads well in every theme. The second colour is the stripe under the header. Every season of the team shares them.')),
        ...seasons.map(editor),
        h('div', { class: 'row new-season' }, h('label', {}, 'New season ', next), h('button', { class: 'primary', text: 'Start season', onclick: start }),
          h('span', { class: 'muted', text: `Starts with the roster and jerseys of ${last.season || 'the latest season'}.` }), msg));
    };
    box.replaceChildren(...[...groups.values()].map(teamCard), editor(null));
  };
  await render();
  const fr = await api('/api/admin/settings/follow');
  const fmsg = h('span', { class: 'muted', role: 'status' });
  const followBox = fr.ok ? h('div', { class: 'group-card' }, field('Follow a player', h('label', {}, h('input', { type: 'checkbox', checked: !!fr.data.enabled, onchange: async (e) => {
    const res = await api('/api/admin/settings/follow', { method: 'PUT', body: { enabled: e.target.checked } });
    fmsg.textContent = res.ok ? 'Saved.' : aiErr(res);
  } }), ' Parents can follow a player in every team gallery'),
    'A signed-in parent taps Follow on a player in any gallery, in the photo viewer or on their My players page, and gets an email, at most once a day, when new photos of that player are approved in any gallery of her teams and seasons they can open. A gallery can turn it off (or on) for itself in its Players section. Players are named by number unless the team puts names in tags.'
    + (fr.data.mail ? '' : ' Needs email set up first (Settings, Email alerts), including the site address.')), fmsg) : null;
  return h('div', { class: 'panel' }, h('h3', { text: 'Teams' }), followBox,
    h('p', { class: 'muted' }, 'Choose a team in a gallery\'s Players section, then let the AI model find your players. Set up the model in ', h('a', { href: '/admin/settings/ai', text: 'Automatic tagging' }), '.'),
    h('p', { class: 'muted', text: 'Each team has seasons, and each season has its own roster and jerseys. Start a new season from the team\'s card: it begins with the last season\'s roster and jerseys. A girl is one player across all her teams and seasons when her name is typed the same on each roster.' }),
    box);
}

// Schedule settings. A value fixed by a variable in the container shows locked, with the variable's name.
async function libraryPanel() {
  const r = await api('/api/admin/settings/library');
  if (!r.ok) return h('p', { class: 'err', text: 'Could not load these settings.' });
  const d = r.data, locked = new Set(d.locked);
  const envName = { rescanMinutes: 'RESCAN_MINUTES', backupHours: 'BACKUP_HOURS', backupDaily: 'BACKUP_DAILY', backupWeekly: 'BACKUP_WEEKLY' };
  const num = (key, min, max) => {
    const el = h('input', { type: 'number', min, max, value: d[key], disabled: locked.has(key), 'aria-label': key });
    return { el, key, note: locked.has(key) ? h('span', { class: 'muted', text: ' Set in the container (' + envName[key] + '); change it there.' }) : null };
  };
  const rescan = num('rescanMinutes', 0, 1440), hours = num('backupHours', 0, 720), daily = num('backupDaily', 1, 60), weekly = num('backupWeekly', 0, 52);
  const msg = h('span', { class: 'muted' });
  const save = h('button', { class: 'primary', text: 'Save', onclick: async () => {
    const body = {};
    for (const f of [rescan, hours, daily, weekly]) if (!locked.has(f.key)) body[f.key] = Number(f.el.value);
    const s = await api('/api/admin/settings/library', { method: 'PUT', body });
    msg.textContent = s.ok ? 'Saved. It applies now.' : 'Could not save.';
  } });
  return h('div', { class: 'panel' }, h('h3', { text: 'Library and schedule' }),
    h('p', { class: 'muted' }, 'Photos are read from ', h('code', { text: d.libraryRoot }), '. That folder is chosen when the container is set up (the photo path in the Docker template); a gallery is one folder inside it.'),
    h('div', { class: 'form1' },
      field('Look for new photos', h('label', {}, 'every ', rescan.el, ' minutes', rescan.note), 'New files are found without pressing Rescan. 0 turns it off.'),
      field('Back up the database', h('label', {}, 'every ', hours.el, ' hours', hours.note), 'Galleries, settings and likes are in the database; the photos are not copied. 0 turns backups off.'),
      field('Keep', h('label', {}, daily.el, ' daily and ', weekly.el, ' weekly backups', daily.note, weekly.note), 'Older backups are removed.')),
    h('div', { class: 'row' }, save, msg));
}

function cachePanel() {
  const info = h('p', { class: 'muted', text: 'Loading...' });
  const msg = h('span', { class: 'muted' });
  let timer;
  const load = async () => {
    clearTimeout(timer);
    const r = await api('/api/admin/cache');
    if (!r.ok) { info.textContent = 'Could not read the cache.'; return; }
    const c = r.data;
    info.textContent = `${fmtBytes(c.bytes)} in ${c.files} files. Stale: ${c.staleFiles} files (${fmtBytes(c.staleBytes)}). Photos missing thumbnails: ${c.missing}. ` +
      (c.busyGalleries ? `${c.busyGalleries} galleries are building thumbnails now.` : 'No thumbnail jobs running.');
    if (c.busyGalleries) timer = setTimeout(() => { if (info.isConnected) load(); }, 3000);
  };
  load();
  return h('div', { class: 'panel' }, h('h3', { text: 'Thumbnail cache' }),
    h('p', { class: 'muted', text: 'Thumbnails and download sizes are built once and stored. Stale files come from replaced photos, deleted photos and old watermark settings.' }), info,
    h('div', { class: 'row' },
      h('button', { text: 'Clean up stale files', onclick: async () => {
        const r = await api('/api/admin/cache/clean', { method: 'POST' });
        msg.textContent = r.ok ? `Removed ${r.data.files} files, freed ${fmtBytes(r.data.bytes)}` : 'Failed'; load();
      } }),
      h('button', { text: 'Generate missing thumbnails', onclick: async () => {
        const r = await api('/api/admin/cache/generate-all', { method: 'POST' });
        msg.textContent = r.ok ? `Checking ${r.data.galleries} galleries in the background` : 'Failed'; setTimeout(load, 800);
      } }),
      h('button', { text: 'Rebuild all thumbnails', onclick: async () => {
        if (!confirm('Delete and rebuild thumbnails for every gallery? This can take a while on big galleries.')) return;
        const r = await api('/api/admin/cache/rebuild-all', { method: 'POST' });
        msg.textContent = r.ok ? `Rebuilding ${r.data.galleries} galleries in the background` : 'Failed'; setTimeout(load, 800);
      } }), msg));
}

function expiredNote(g, text) {
  const past = g.expiresAt && new Date(/Z$/.test(g.expiresAt) ? g.expiresAt : g.expiresAt + 'Z') <= new Date();
  return past ? 'This gallery has EXPIRED, so visitors cannot see it or find it on the home page. Clear the date and save to reopen it.' : text;
}
function countsLine(g) {
  const bits = [`${g.count} photo${g.count === 1 ? '' : 's'}`];
  if (g.rawOnly) bits.push(`${g.count - g.rawOnly} edited, ${g.rawOnly} RAW-only`);
  if (g.pending) bits.push(`${g.pending} awaiting approval`);
  return bits.join(' \u00B7 ');
}
function section(title, hint, open, ...body) {
  const d = h('details', { class: 'section', open });
  d.append(h('summary', {}, h('span', { class: 'section-title', text: title }), hint ? h('span', { class: 'muted', text: hint }) : null),
    h('div', { class: 'section-body' }, body));
  return d;
}
function field(label, el, hint) {
  return h('div', { class: 'field' }, h('label', { text: label }), h('div', {}, el, hint ? h('div', { class: 'muted', text: hint }) : null));
}
const toLocalInput = (iso) => {
  if (!iso) return '';
  const d = new Date(/Z$/.test(iso) ? iso : iso + 'Z'); const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

// Save this gallery's settings as a preset that new galleries can start with
async function presetSection(g, isDirty) {
  const r = await api('/api/admin/presets');
  const items = r.ok ? r.data.items : [];
  const name = h('input', { type: 'text', maxlength: 60, placeholder: 'Preset name, e.g. Saturday league game', 'aria-label': 'Preset name' });
  const target = h('select', { 'aria-label': 'Save as' }, h('option', { value: '', text: 'as a new preset' }), items.map(p => h('option', { value: p.id, text: 'over "' + p.name + '"' })));
  const makeDefault = h('input', { type: 'checkbox', checked: !items.length || items.some(p => p.isDefault && p.fromGallery === g.title) });
  const msg = h('span', { class: 'muted', role: 'status' });
  target.addEventListener('change', () => { const p = items.find(x => x.id === target.value); name.placeholder = p ? p.name : 'Preset name, e.g. Saturday league game'; makeDefault.checked = p ? p.isDefault : makeDefault.checked; });
  const save = h('button', { class: 'primary', text: 'Save as preset', onclick: async () => {
    if (isDirty()) { msg.textContent = 'Save your changes first. The preset takes the settings as last saved.'; return; }
    const replaceId = target.value || null;
    const res = await api('/api/admin/presets', { method: 'POST', body: { galleryId: g.id, name: name.value, replaceId, makeDefault: makeDefault.checked } });
    if (!res.ok) { msg.textContent = typeof res.data === 'string' ? res.data : 'Could not save the preset'; return; }
    toast('Preset saved');
    const fresh = await presetSection(g, isDirty); sec.replaceWith(fresh);
  } });
  const sec = section('Save as preset', 'Start new galleries with these settings', false,
    h('p', { class: 'muted', text: 'Saves this gallery\'s settings, as last saved, so a new gallery can start with them: who can open it and its password, invited groups, tags, location, downloads, RAW and curated only, likes and comments, watermark, the team and jersey, automatic player checks, parent suggestions and follow a player. The title, dates, cover, links and sections stay with this gallery. Manage presets in ' }, h('a', { href: '/admin/settings/presets', text: 'Gallery presets' }), '.'),
    h('div', { class: 'row' }, name, target, h('label', {}, makeDefault, ' New galleries start with this'), save), msg);
  return sec;
}

async function viewGallerySettings(app, id) {
  app = await adminPage(app, 'galleries');
  if (!app) return;
  const gals = await api('/api/admin/galleries');
  const g = (gals.data || []).find(x => x.id === id);
  if (g) { const gt = await api(`/api/admin/galleries/${id}/tags`); if (gt.ok) g.tags = gt.data; }
  if (g) { const pp = await api(`/api/admin/galleries/${id}/people`); g.people = pp.ok ? pp.data : []; }
  if (g) {
    const [allGroups, invited] = await Promise.all([api('/api/admin/groups'), api(`/api/admin/galleries/${id}/groups`)]);
    g.allGroups = allGroups.ok ? allGroups.data : [];
    g.groupIds = invited.ok ? invited.data : [];
  }
  if (!g) document.title = 'Gallery not found - ' + site.title;
  if (!g) return app.append(h('div', { class: 'center' }, h('h1', { text: 'Gallery not found' }), h('a', { class: 'btn', href: '/admin/galleries', text: 'Back to galleries' })));
  document.title = g.title + ' settings - ' + site.title;

  let dirty = false;
  const status = h('span', { class: 'muted' });
  const saveBtn = h('button', { class: 'primary', text: 'Save changes', disabled: true });
  const touch = () => { dirty = true; saveBtn.disabled = false; status.textContent = 'Unsaved changes'; };
  dirtyGuard = (silent) => !dirty || (silent ? false : confirm('You have unsaved changes. Leave this page and discard them?'));
  const track = (el) => { el.addEventListener('input', touch); el.addEventListener('change', touch); return el; };

  // --- General ---
  const title = track(h('input', { type: 'text', value: g.title }));
  const slug = track(h('input', { type: 'text', value: g.slug }));
  const desc = track(h('textarea', { value: g.description || '' }));
  const eventDate = track(h('input', { type: 'date', value: g.eventDate ? g.eventDate.slice(0, 10) : '', 'aria-label': 'First day' }));
  const eventEnd = track(h('input', { type: 'date', value: g.eventEndDate ? g.eventEndDate.slice(0, 10) : '', 'aria-label': 'Last day' }));
  const coverMode = track(h('select', { 'aria-label': 'How the cover photo is used' }, [[0, 'Also one of the photos'], [1, 'Only the cover (not in the photos)'], [2, 'Only the cover, shown as a banner at the top']].map(([v, t]) => h('option', { value: v, text: t, selected: v === (g.coverMode || 0) }))));
  const location_ = track(h('input', { type: 'text', value: g.location || '', placeholder: 'e.g. Field 3, Springfield' }));
  const season = track(h('input', { type: 'text', value: g.season || '', maxlength: 40, placeholder: g.autoSeason ? 'Automatic: ' + g.autoSeason : 'Seasons are off on the home page' }));
  const sortMode = track(h('select', {}, [[0, 'Capture time'], [1, 'File name'], [2, 'Date added']].map(([v, t]) => h('option', { value: v, text: t, selected: v === g.sortMode }))));
  const sortDesc = track(h('input', { type: 'checkbox', checked: g.sortDesc }));
  const coverImg = h('img', { class: 'cover-prev', alt: '' });
  const setCover = (cid) => { coverImg.style.display = cid ? '' : 'none'; if (cid) coverImg.src = `/img/${cid}/thumb`; };
  setCover(g.cover);
  const pickerBox = h('div');
  const coverBtn = h('button', { text: 'Choose cover...', onclick: async () => {
    if (pickerBox.childNodes.length) { pickerBox.replaceChildren(); return; }
    const r = await api('/api/g/' + encodeURIComponent(g.slug));
    const photos = ((r.data && r.data.photos) || []).filter(p => p.approved && !p.rawOnly);
    pickerBox.append(h('p', { class: 'muted', text: 'Click a photo to make it the gallery cover.' }),
      h('div', { class: 'picker' }, photos.map(p => h('img', { src: `/img/${p.id}/thumb`, alt: p.name, title: p.name, loading: 'lazy', onclick: async () => {
        const cr = await api(`/api/admin/galleries/${g.id}/cover`, { method: 'PUT', body: { photoId: p.id } });
        if (cr.ok) { setCover(p.id); toast('Cover updated'); pickerBox.replaceChildren(); }
      } }))));
  } });
  const scanMsg = h('span', { class: 'muted' });
  const folderSelect = track(h('select', {}, h('option', { value: g.folder, text: g.folder, selected: true })));
  let folderPicked = false;   // only a folder you picked yourself asks before saving (and moves the gallery)
  folderSelect.addEventListener('change', () => { folderPicked = true; });
  api('/api/admin/folders').then(fr => {
    const free = (fr.data || []).filter(f => !f.galleryId && f.path !== g.folder).map(f => f.path);
    folderSelect.append(...free.map(p => h('option', { value: p, text: p })));
  });
  // The rows we made, and nothing else: a browser extension can slip its own element in beside a YouTube link (a download
  // button, say), and reading that as a link row broke Save.
  const rowsOf = (el) => [...el.children].filter(r => typeof r.get === 'function');
  const linkRows = h('div', { class: 'link-rows' });
  const addLinkRow = (l = { label: '', url: '' }) => {
    const label = track(h('input', { type: 'text', placeholder: 'Title (optional for YouTube)', value: l.label || '', maxlength: 60 }));
    const url = track(h('input', { type: 'text', placeholder: 'https://www.youtube.com/watch?v=...', value: l.url || '' }));
    // the cached YouTube preview image, for saved links only (a new link has none until the gallery is saved)
    const thumb = h('img', { class: 'link-thumb', alt: '', hidden: true });
    thumb.onload = () => { thumb.hidden = false; };
    thumb.onerror = () => { thumb.hidden = true; };
    const showThumb = (bust) => {
      const m = url.value.match(/(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/|v\/))([A-Za-z0-9_-]{11})/);
      if (!m || url.value.trim() !== (l.url || '').trim()) { thumb.hidden = true; return; }   // a link not saved yet has no preview to ask for
      thumb.src = `/vthumb/${m[1]}` + (bust ? `?t=${Date.now()}` : '');
    };
    url.addEventListener('change', () => showThumb(false));
    const isYt = () => /(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/)/.test(url.value);
    const category = track(h('select', { title: 'Video links show in the Videos grid above the photos. External links show below the gallery.' },
      h('option', { value: 'video', text: 'Video' }), h('option', { value: 'external', text: 'External' })));
    category.value = l.category || (isYt() ? 'video' : 'external');
    const button = track(h('input', { type: 'checkbox', checked: !!l.button }));
    const note = track(h('input', { type: 'text', class: 'link-note', placeholder: 'Note (optional), shown with the link', value: l.note || '', maxlength: 200 }));
    const badge = h('span', { class: 'link-health hidden' });
    const move = (dir) => { const sib = dir < 0 ? row.previousElementSibling : row.nextElementSibling; if (!sib) return; dir < 0 ? row.parentNode.insertBefore(row, sib) : row.parentNode.insertBefore(sib, row); touch(); };
    const row = h('div', { class: 'link-row' }, label, url, category,
      h('label', { class: 'link-opt', title: 'Also show this link as a button under the gallery title' }, button, h('span', { text: 'Button under title' })),
      h('button', { title: 'Move up', 'aria-label': 'Move up', text: '↑', onclick: () => move(-1) }),
      h('button', { title: 'Move down', 'aria-label': 'Move down', text: '↓', onclick: () => move(1) }),
      h('button', { class: 'danger', text: 'Remove', onclick: () => { row.remove(); touch(); } }), badge, thumb, note);
    row.get = () => ({ label: label.value.trim(), url: url.value.trim(), category: category.value, button: button.checked, note: note.value.trim() });
    // what the last check found; only for the address that was saved
    row.setHealth = (items) => {
      const u = url.value.trim();
      const it = (items || []).find(x => x.url === u || x.url === u + '/');
      const show = it && (it.status === 'broken' || it.status === 'ok');
      badge.className = 'link-health ' + (show ? (it.status === 'broken' ? 'bad' : 'good') : 'hidden');
      if (!show) return;
      badge.textContent = it.status === 'broken' ? 'Not opening' : 'Opens';
      badge.title = (it.status === 'broken' ? 'This link did not open when last checked' : 'This link opened when last checked') + (it.lastChecked ? ' (' + new Date(it.lastChecked).toLocaleString() + ')' : '');
    };
    // a YouTube link defaults to Video, anything else to External, until the admin chooses
    url.addEventListener('change', () => { if (!l.category) category.value = isYt() ? 'video' : 'external'; });
    row.showThumb = showThumb;
    showThumb(false);
    linkRows.append(row);
  };
  (g.footageLinks || []).forEach(addLinkRow);
  const videoMsg = h('span', { class: 'muted' });
  const showHealth = (items) => rowsOf(linkRows).forEach(row => row.setHealth(items));
  api(`/api/admin/galleries/${g.id}/links/health`).then(r => { if (r.ok) showHealth(r.data.items); });
  const footage = h('div', {}, linkRows, h('div', { class: 'row' },
    h('button', { text: '+ Add link', onclick: () => { addLinkRow(); touch(); } }),
    h('button', { text: 'Check links', title: 'Ask every saved link whether it still opens. This also happens automatically about once a day.', onclick: async () => {
      videoMsg.textContent = 'Checking...';
      const r = await api(`/api/admin/galleries/${g.id}/links/check`, { method: 'POST' });
      if (!r.ok) { videoMsg.textContent = 'Could not check'; return; }
      if (!r.data.enabled) { videoMsg.textContent = 'Link checks are switched off in Site and appearance'; return; }
      showHealth(r.data.items);
      const bad = r.data.items.filter(x => x.status === 'broken').length;
      videoMsg.textContent = r.data.items.length === 0 ? 'No links saved in this gallery' : bad ? `${bad} of ${r.data.items.length} links did not open` : 'Every link that could be checked opens';
    } }),
    h('button', { text: 'Refresh thumbnails and previews', title: 'Fetch the current YouTube thumbnails, and the title and picture of External links, again for everything saved in this gallery', onclick: async () => {
      videoMsg.textContent = 'Refreshing...';
      const r = await api(`/api/admin/galleries/${g.id}/video-thumbnails/refresh`, { method: 'POST' });
      if (r.ok) rowsOf(linkRows).forEach(row => row.showThumb(true));
      videoMsg.textContent = !r.ok ? 'Could not refresh' : r.data.videos + r.data.links === 0 ? 'No videos or External links saved in this gallery' : `Refreshed ${r.data.refreshed} of ${r.data.videos} video thumbnails and ${r.data.linksRefreshed} of ${r.data.links} link previews. Reload the gallery page to see them there.`;
    } }), videoMsg));
  const collectLinks = () => rowsOf(linkRows).map(r => r.get()).filter(l => l.url);

  // Sections: sub folders of the library folder, each under its own heading with its own videos (e.g. one game of a tournament)
  const sectionRows = h('div', { class: 'section-rows' });
  const sectionMsg = h('span', { class: 'muted' });
  const addSectionRow = (s, count) => {
    const links = h('div', { class: 'link-rows' });
    const addSLink = (l = { label: '', url: '' }) => {
      const label = track(h('input', { type: 'text', placeholder: 'Title (optional for YouTube)', value: l.label || '', maxlength: 60 }));
      const url = track(h('input', { type: 'text', placeholder: 'https://www.youtube.com/watch?v=...', value: l.url || '' }));
      const lrow = h('div', { class: 'link-row' }, label, url, h('button', { class: 'danger', text: 'Remove', onclick: () => { lrow.remove(); touch(); } }));
      lrow.get = () => ({ label: label.value.trim(), url: url.value.trim() });
      links.append(lrow);
    };
    (s.links || []).forEach(addSLink);
    const title = track(h('input', { type: 'text', value: s.title || '', placeholder: 'Heading, e.g. Game 1 vs Team X', maxlength: 80, 'aria-label': 'Section heading' }));
    const move = (dir) => { const sib = dir < 0 ? row.previousElementSibling : row.nextElementSibling; if (!sib) return; dir < 0 ? row.parentNode.insertBefore(row, sib) : row.parentNode.insertBefore(sib, row); touch(); };
    const row = h('div', { class: 'section-row' },
      h('div', { class: 'row' },
        h('b', { text: s.folder }), h('span', { class: 'muted', text: count === undefined ? 'folder' : plural(count, 'photo') }), h('span', { class: 'grow' }),
        h('button', { title: 'Move up', 'aria-label': 'Move section up', text: '↑', onclick: () => move(-1) }),
        h('button', { title: 'Move down', 'aria-label': 'Move section down', text: '↓', onclick: () => move(1) }),
        h('button', { class: 'danger', text: 'Remove', title: 'Stop showing this folder as its own section', onclick: () => { row.remove(); touch(); } })),
      title, links, h('button', { text: '+ Add video or link', onclick: () => { addSLink(); touch(); } }));
    row.get = () => ({ folder: s.folder, title: title.value.trim(), links: rowsOf(links).map(r => r.get()).filter(l => l.url) });
    sectionRows.append(row);
  };
  (g.sections || []).forEach(s => addSectionRow(s));
  const sectionsBox = h('div', {}, sectionRows, h('div', { class: 'row' },
    h('button', { text: 'Find subfolders', title: 'List the folders inside this gallery\'s folder and add the ones that are not set up yet', onclick: async () => {
      sectionMsg.textContent = 'Looking...';
      const r = await api(`/api/admin/galleries/${g.id}/subfolders`);
      if (!r.ok) { sectionMsg.textContent = 'Could not look'; return; }
      const have = new Set(rowsOf(sectionRows).map(x => x.get().folder.toLowerCase()));
      const fresh = r.data.folders.filter(f => !have.has(f.folder.toLowerCase()));
      fresh.forEach(f => addSectionRow({ folder: f.folder, title: f.folder.replace(/_/g, ' ') }, f.count));
      if (fresh.length) touch();
      sectionMsg.textContent = !r.data.folders.length ? 'No subfolders with photos in this gallery folder' : fresh.length ? `Added ${plural(fresh.length, 'section')}. Save to apply.` : 'Every subfolder is already a section';
    } }), sectionMsg));
  const collectSections = () => rowsOf(sectionRows).map(r => r.get());
  const tagsInput = tagEditor(g.tags || [], touch);
  const general = section('General', 'Name, date, order, cover', true,
    h('div', { class: 'form1' },
      field('Title', title), field('URL name', slug, `Gallery address: /g/${g.slug}`), field('Description', desc),
      field('Event date', h('div', { class: 'row' }, eventDate, h('span', { class: 'muted', text: 'to' }), eventEnd), 'The first day, and the last day if the event lasts longer (a weekend, a week). Leave the last day empty for a one-day event. Search finds the gallery on any of its days.'),
      field('Location', location_),
      field('Season', season, 'The heading this gallery is listed under on the home page. Leave it empty to go by the event date' + (g.autoSeason ? ` (now ${g.autoSeason})` : '') + '. Galleries with the same season are listed together. How seasons are worked out is in Settings, Site and appearance.'),
      field('Tags', tagsInput, 'Click + to add a label that helps visitors find this gallery in search. Start typing to pick one already in use.'),
      field('Videos and links', footage, 'Paste YouTube links to show the recordings together on the gallery page (leave the title empty to use the video\'s own title). Preview images are re-checked on YouTube every 12 hours; use Refresh thumbnails and previews to update them now. Choose a category for each link: Video links show in a grid above the photos, External links show below the gallery. Tick Button under title to also show a link as a button beside the title. Only http and https links are kept, up to 30.'),
      field('Sections', sectionsBox, 'For a gallery that holds several events, such as the games of a tournament, keep each in its own folder inside the gallery folder. Press Find subfolders, give each section a heading, and add its YouTube link. Visitors then see each folder under its own heading, with its video above the photos and its own ZIP download. Photos outside any subfolder show last. Remove every section to go back to one grid.'),
      field('Photo order', h('div', { class: 'row' }, sortMode, h('label', {}, sortDesc, ' Reverse (newest / Z-A first)'))),
      field('Cover image', h('div', {}, h('div', { class: 'row' }, coverImg, coverBtn), pickerBox, h('div', { class: 'row' }, coverMode)), 'Choose any photo of the gallery. Use "Only the cover" for a logo or title picture that should not appear among the photos, in the slideshow, the counts or the ZIP downloads. Choosing a different cover puts the old one back among the photos.'),
      field('Library folder', folderSelect, 'Which library folder this gallery shows. Changing it rescans the gallery and resets the cover.'),
      field('Rescan', h('div', { class: 'row' }, h('button', { text: 'Rescan folder now', onclick: async () => {
        scanMsg.textContent = 'Scanning...';
        const r = await api(`/api/admin/galleries/${g.id}/scan`, { method: 'POST' });
        scanMsg.textContent = r.ok ? `Added ${r.data.added}, removed ${r.data.removed}; ${r.data.paired} paired with RAW, ${r.data.rawOnly} RAW-only` + (r.data.swapped ? `; ${r.data.swapped} RAW-only photos now show their edited copy` : "") + (r.data.retimed ? `; read the shooting time of ${r.data.retimed} photos from their RAW files` : '') + (r.data.seconds >= 1 ? ` (took ${r.data.seconds} s)` : '') : (typeof r.data === 'string' ? r.data : 'Failed');
      } }), scanMsg), 'Folders are also rescanned automatically.'),
      field('Thumbnails', thumbControl(g), 'Built automatically in the background after each scan. Rebuild after fixing or replacing photos.'),
      field('Delete', h('button', { class: 'danger', text: 'Delete gallery...', onclick: async () => {
        if (!confirm('Remove this gallery from the site? Its likes, comments and comment log are deleted with it. Your original photo files are NOT deleted.')) return;
        dirty = false; await api('/api/admin/galleries/' + g.id, { method: 'DELETE' }); go('/admin/galleries');
      } }))));

  // --- Access & sharing ---
  const vis = track(h('select', {}, Object.entries(visLabels).map(([v, t]) => h('option', { value: v, text: t, selected: Number(v) === g.visibility }))));
  const pw = track(h('input', { type: 'password', placeholder: g.hasPassword ? 'Password set (type to change, - to remove)' : 'No password', autocomplete: 'new-password' }));
  const expires = track(h('input', { type: 'datetime-local', value: toLocalInput(g.expiresAt) }));
  const peopleBox = track(h('textarea', { rows: 4, placeholder: 'name@example.com, one per line', 'aria-label': 'Invited email addresses' }));
  peopleBox.value = (g.people || []).join('\n');
  const groupBoxes = (g.allGroups || []).map(gr => ({ id: gr.id, name: gr.name, box: track(h('input', { type: 'checkbox', checked: (g.groupIds || []).includes(gr.id) })) }));
  const groupsPick = groupBoxes.length
    ? h('div', {}, groupBoxes.map(b => h('label', { class: 'group-pick' }, b.box, ' ' + b.name)))
    : h('span', { class: 'muted', text: 'No groups yet. Create them in the Groups section of the admin settings.' });
  const access = section('Access & sharing', 'Who can open it, passwords, links', true,
    h('div', { class: 'form1' },
      field('Visibility', vis, 'Public shows on the home page. Unlisted needs the link. Protected needs a password or a share link. Specific people opens only for the invited addresses below.'),
      field('Invited emails', peopleBox, 'Used with Specific people. Add addresses before those people have signed in. They sign in with this address, and their provider must have verified it. Needs single sign-on to be set up.'),
      field('Invited groups', groupsPick, 'Everyone in a ticked group can open this gallery when Specific people is selected. Manage groups in the Groups section of the admin settings.'),
      field('Password', pw),
      field('Auto-expire', h('div', { class: 'row' }, expires, h('button', { text: 'Clear', title: 'Keep the gallery open indefinitely', onclick: () => { expires.value = ''; touch(); } })), expiredNote(g, 'After this time the gallery closes for everyone but you. Nothing is deleted. Clear it to keep the gallery open.'))),
    h('h3', { text: 'Share links' }), linksManager(g));

  // --- Downloads ---
  const allowDl = track(h('input', { type: 'checkbox', checked: g.allowDownload }));
  const allowZip = track(h('input', { type: 'checkbox', checked: g.allowZip }));
  const selSizes = (g.allowedSizes || '').split(',').filter(Boolean).map(Number);
  const sizeBoxes = site.sizes.map(px => ({ px, box: track(h('input', { type: 'checkbox', checked: selSizes.length === 0 || selSizes.includes(px) })) }));
  const selFmts = (g.allowedFormats || '').split(',').filter(Boolean);
  const fmtBoxes = site.formats.map(f => ({ f, box: track(h('input', { type: 'checkbox', checked: selFmts.length === 0 || selFmts.includes(f) })) }));
  const downloads = section('Downloads', 'What viewers can take', true,
    h('div', { class: 'form1' },
      field('Downloads', h('label', {}, allowDl, ' Allow viewers to download photos')),
      field('ZIP', h('label', {}, allowZip, ' Allow downloading the whole gallery as a ZIP')),
      field('Sizes offered', h('div', { class: 'row' }, sizeBoxes.map(x => h('label', {}, x.box, ` ${x.px}px`))), 'Long edge. The original file is always available unless watermarking downloads.'),
      field('Formats offered', h('div', { class: 'row' }, fmtBoxes.map(x => h('label', {}, x.box, ' ' + (fmtLabels[x.f] || x.f)))), 'All sized downloads are lossless.')));

  // --- Watermark & uploads ---
  const wmView = track(h('input', { type: 'checkbox', checked: g.watermarkView }));
  const wmDl = track(h('input', { type: 'checkbox', checked: g.watermarkDownload }));
  const guestUp = track(h('input', { type: 'checkbox', checked: g.allowGuestUpload }));
  const allowLikes = track(h('input', { type: 'checkbox', checked: g.allowLikes !== false }));
  const showLikes = track(h('input', { type: 'checkbox', checked: g.showLikeCounts !== false }));
  const allowComments = track(h('input', { type: 'checkbox', checked: g.allowComments === true }));
  const allowFeedback = track(h('input', { type: 'checkbox', checked: g.allowFeedback === true }));
  const wmUp = section('Watermark & uploads', 'Branding and guest photos', true,
    h('div', { class: 'form1' },
      field('On screen', h('label', {}, wmView, ' Watermark photos shown in the gallery'), 'Style is set in Site settings.'),
      field('Downloads', h('label', {}, wmDl, ' Watermark sized downloads'), 'This also blocks original and RAW downloads, which cannot carry a watermark.'),
      field('Guest uploads', h('label', {}, guestUp, ' Let visitors upload photos'), 'Uploads stay hidden until you approve them.')),
    h('p', {}, h('a', { href: '/admin/settings/watermark', text: 'Open site settings (watermark style)' })), pendingManager(g));

  const favSection = section('Favorites', 'Hearts, like counts and visitor lists', false,
    h('div', { class: 'form1' },
      field('Hearts', h('label', {}, allowLikes, ' Let visitors heart photos'), 'A heart is a like and is also saved to the visitor’s favorites list.'),
      field('Like counts', h('label', {}, showLikes, ' Show how many people liked each photo'), 'One like counts per signed-in person, or per network address for visitors who are not signed in. You always see the counts.')),
    favoritesManager(g));

  const commentSection = section('Comments', 'Let signed-in visitors comment', false,
    h('div', { class: 'form1' },
      field('Messages', h('label', {}, allowFeedback, ' Let visitors send me a message'), 'Adds a Message button to the gallery. No account needed; you read the messages under Messages in the admin menu.'),
      field('Comments', h('label', {}, allowComments, ' Let signed-in visitors comment on photos'),
        'Only people who sign in through your sign-in provider with a verified email can comment, under a display name they choose (never their email). You can always reply, marked as the photographer, and switch comments off for a single photo while viewing it. Needs sign-in set up in Settings, Sign-in (SSO).')));

  const playersSection = section('Players', 'Tag your team\'s players automatically', location.hash === '#players', playersManager(g));
  if (location.hash === '#players') setTimeout(() => playersSection.scrollIntoView({ block: 'start' }), 300);

  // --- RAW files (collapsed) ---
  const rawMode = track(h('select', {}, [[0, 'Same folder, same file name'], [1, 'Same file name, any folder'], [2, 'Name starts with the RAW name (IMG_1234-Edit.png)']].map(([v, t]) => h('option', { value: v, text: t, selected: v === g.rawMatchMode }))));
  const allowRaw = track(h('input', { type: 'checkbox', checked: g.allowRaw }));
  const hideRaw = track(h('input', { type: 'checkbox', checked: g.hideRawOnly }));
  const raw = section('RAW files', 'Matching, filter and downloads', false,
    h('div', { class: 'form1' },
      field('Match RAW to image by', rawMode, 'Used on rescan. Rescan the folder after changing this.'),
      field('RAW downloads', h('label', {}, allowRaw, ' Let viewers download the RAW file'), 'Blocked while downloads are watermarked.'),
      field('Curated filter', h('label', {}, hideRaw, ' Hide RAW frames with no edited image until the viewer turns the filter off'), 'A section (or a gallery without sections) with no edited photos yet shows its RAW frames anyway.')),
    rawLinker(g));

  // Save says what it is doing and never fails silently: a dropped connection or a script error shows in the bar, not nowhere.
  saveBtn.onclick = async () => {
    saveBtn.disabled = true;
    status.textContent = 'Saving...';
    try { await save(); }
    catch (e) { status.textContent = 'Could not save: ' + (e && e.message ? e.message : e) + '. Your changes are still here; try again.'; }
    finally { if (dirty) saveBtn.disabled = false; }
  };
  const save = async () => {
    if (folderPicked && folderSelect.value !== g.folder && !confirm(`Point this gallery at "${folderSelect.value}"? It will rescan, the cover resets, and hand-made RAW links are lost. Your files are not touched.`)) { status.textContent = 'Not saved: you kept the current folder. Put the folder back to save the rest.'; return; }
    const body = {
      folder: folderPicked ? folderSelect.value : g.folder, title: title.value, slug: slug.value, description: desc.value, location: location_.value, season: season.value,
      eventDate: eventDate.value || '', eventEndDate: eventEnd.value || '', coverMode: Number(coverMode.value), sortMode: Number(sortMode.value), sortDesc: sortDesc.checked,
      visibility: Number(vis.value), expiresAt: expires.value ? new Date(expires.value).toISOString() : '',
      allowDownload: allowDl.checked, allowZip: allowZip.checked,
      allowedSizes: sizeBoxes.every(x => x.box.checked) ? '' : sizeBoxes.filter(x => x.box.checked).map(x => x.px).join(','),
      allowedFormats: fmtBoxes.every(x => x.box.checked) ? '' : fmtBoxes.filter(x => x.box.checked).map(x => x.f).join(','),
      watermarkView: wmView.checked, watermarkDownload: wmDl.checked, allowGuestUpload: guestUp.checked, allowLikes: allowLikes.checked, showLikeCounts: showLikes.checked, allowComments: allowComments.checked, allowFeedback: allowFeedback.checked,
      rawMatchMode: Number(rawMode.value), allowRaw: allowRaw.checked, hideRawOnly: hideRaw.checked, footageLinks: collectLinks(), sections: collectSections()
    };
    if (pw.value) body.password = pw.value === '-' ? '' : pw.value;
    const r = await api('/api/admin/galleries/' + g.id, { method: 'PUT', body });
    if (r.ok) await api(`/api/admin/galleries/${g.id}/tags`, { method: 'PUT', body: { names: tagsInput.names() } });
    if (r.ok) {
      const pr = await api(`/api/admin/galleries/${g.id}/people`, { method: 'PUT', body: { emails: peopleBox.value.split(/[\n,]+/) } });
      if (!pr.ok) toast(typeof pr.data === 'string' ? pr.data : 'Could not save the invited emails');
      if (groupBoxes.length) await api(`/api/admin/galleries/${g.id}/groups`, { method: 'PUT', body: { ids: groupBoxes.filter(b => b.box.checked).map(b => b.id) } });
    }
    if (r.ok) { dirty = false; toast('Saved'); route(); }
    else status.textContent = (typeof r.data === 'string' && r.data && r.data.length < 300 ? r.data : (r.data && r.data.title) || `Save failed (error ${r.status})`);
  };

  app.append(
    h('div', { class: 'toolbar' }, h('a', { class: 'btn', href: '/admin/galleries', text: '\u2190 All galleries' }), h('h1', { text: g.title }), h('span', { class: 'grow' }),
      h('a', { class: 'btn', href: '/admin/stats?gallery=' + g.id, text: 'Statistics' }),
      h('a', { class: 'btn', href: '/g/' + encodeURIComponent(g.slug), text: 'View gallery' })),
    h('p', { class: 'muted counts', text: countsLine(g) }),
    general, access, downloads, wmUp, favSection, commentSection, playersSection, raw, await presetSection(g, () => dirty),
    h('div', { class: 'savebar' }, saveBtn, status));
}

// A large preview of a photo while the pointer is over its thumbnail (or a long press on a phone), so a face or a
// number can be checked without opening the photo. The thumbnail shows at once, the 2048 px version replaces it when loaded.
const photoPreview = (() => {
  let box = null, img = null, cap = null, showTimer = 0, current = 0, pointer = { x: 0, y: 0 };
  const cache = new Map();   // photo id -> Image being loaded, so moving back and forth is instant
  const load = (id) => { if (!cache.has(id)) { const im = new Image(); im.decoding = 'async'; im.src = `/img/${id}/view`; cache.set(id, im); if (cache.size > 60) cache.delete(cache.keys().next().value); } return cache.get(id); };
  const ensure = () => {
    if (box) return;
    img = h('img', { alt: '' });
    cap = h('div', { class: 'pp-cap' });
    box = h('div', { class: 'photo-preview', hidden: true, 'aria-hidden': 'true' }, img, cap);
    box.addEventListener('click', hide);
    document.body.append(box);
    document.addEventListener('keydown', e => { if (e.key === 'Escape') hide(); });
    window.addEventListener('scroll', () => { if (!box.hidden && !touchOpen) hide(); }, { passive: true });
  };
  let touchOpen = false;
  const place = () => {
    if (!box || box.hidden) return;
    const vw = window.innerWidth, vh = window.innerHeight, gap = 24;
    const w = box.offsetWidth, hh = box.offsetHeight;
    if (touchOpen) { box.style.left = `${Math.max(8, (vw - w) / 2)}px`; box.style.top = `${Math.max(8, (vh - hh) / 2)}px`; return; }
    // beside the pointer, on the side with more room, kept on screen
    let x = pointer.x > vw / 2 ? pointer.x - gap - w : pointer.x + gap;
    x = Math.min(Math.max(8, x), vw - w - 8);
    const y = Math.min(Math.max(8, pointer.y - hh / 2), vh - hh - 8);
    box.style.left = `${x}px`; box.style.top = `${y}px`;
  };
  function show(id, label, touch) {
    ensure();
    current = id; touchOpen = !!touch;
    const big = load(id);
    img.onload = place;
    img.src = big.complete && big.naturalWidth ? big.src : `/img/${id}/thumb`;
    img.classList.toggle('pp-loading', !(big.complete && big.naturalWidth));
    if (!big.complete) big.addEventListener('load', () => { if (current === id) { img.src = big.src; img.classList.remove('pp-loading'); } }, { once: true });
    cap.textContent = label || '';
    box.hidden = false;
    place();
  }
  function hide() { clearTimeout(showTimer); current = 0; touchOpen = false; if (box) box.hidden = true; }
  // wires a thumbnail: hover (after a short pause), keyboard focus, or a long press on a touch screen
  function attach(el, id, label) {
    el.addEventListener('pointerenter', e => {
      if (e.pointerType === 'touch') return;
      pointer = { x: e.clientX, y: e.clientY };
      load(id);   // start the download while the pointer settles
      clearTimeout(showTimer); showTimer = setTimeout(() => show(id, label), 120);
    });
    el.addEventListener('pointermove', e => { if (e.pointerType === 'touch') return; pointer = { x: e.clientX, y: e.clientY }; if (current === id) place(); });
    el.addEventListener('pointerleave', e => { if (e.pointerType !== 'touch') hide(); });
    el.addEventListener('focus', () => { const r = el.getBoundingClientRect(); pointer = { x: r.right, y: r.top + r.height / 2 }; show(id, label); });
    el.addEventListener('blur', hide);
    let press = 0, pressed = false;
    el.addEventListener('touchstart', () => { pressed = false; load(id); press = setTimeout(() => { pressed = true; show(id, label, true); }, 400); }, { passive: true });
    el.addEventListener('touchmove', () => clearTimeout(press), { passive: true });
    el.addEventListener('touchend', e => { clearTimeout(press); if (pressed) e.preventDefault(); });   // a long press only previews
    el.addEventListener('contextmenu', e => { if (pressed) e.preventDefault(); });
    return el;
  }
  return { attach, hide };
})();

// Gallery settings: which team plays in this gallery, checking photos for its players, and the suggestions to review.
// What a gallery's player check is doing right now: the photo being read (with its thumbnail), which AI is reading it,
// progress, and the latest results. Used in the gallery's Players section and in the activity list.
const secsSince = (iso) => iso ? Math.max(0, Math.round((Date.now() - new Date(/Z$|[+-]\d\d:\d\d$/.test(iso) ? iso : iso + 'Z').getTime()) / 1000)) : 0;
function playerJobView(job, onStop, { recentCount = 8 } = {}) {
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const out = h('div', { class: 'job-view' });
  if (job.automatic && (job.running || job.finishedAt)) out.append(h('p', { class: 'muted', text: 'Started automatically for new photos.' }));
  if (job.running && job.waiting) {
    out.append(h('p', { class: 'muted' }, 'Waiting for another gallery\'s check to finish (one gallery is checked at a time). ',
      onStop ? h('button', { text: 'Cancel', onclick: onStop }) : null));
  } else if (job.running) {
    const secs = secsSince(job.currentSince);
    out.append(
      h('p', {}, h('progress', { class: 'phone-progress', max: Math.max(job.total, 1), value: job.done }),
        ` Checked ${job.done} of ${job.total}, ${plural(job.found, 'new suggestion')}` + (job.failed ? `, ${job.failed} failed` : '') + '. ',
        onStop ? h('button', { text: job.stopRequested ? 'Stopping…' : 'Stop', disabled: job.stopRequested, title: 'Stop after cancelling the photo being read. Photos not checked yet stay unchecked.', onclick: onStop }) : null),
      job.currentPhotoId ? h('div', { class: 'player-row now' },
        photoPreview.attach(h('a', { href: `/img/${job.currentPhotoId}/view`, target: '_blank', rel: 'noopener' }, h('img', { src: `/img/${job.currentPhotoId}/thumb`, alt: job.currentPhoto, width: 96, height: 72 })), job.currentPhotoId, job.currentPhoto),
        h('div', {}, h('div', {}, h('strong', { text: 'Now reading: ' }), job.currentPhoto),
          h('div', { class: 'muted', text: (job.currentProvider ? `Asking ${job.currentProvider}` : 'Preparing the photo') + (secs >= 2 ? `, ${secs} s so far` : '') }))) : null);
  } else if (job.finishedAt) {
    out.append(h('p', { class: job.failed || job.stopRequested ? 'err' : 'muted', text: `Last check, finished ${fmtDate(job.finishedAt)}: ${plural(job.done, 'photo')}, ${plural(job.found, 'new suggestion')}` + (job.failed ? `, ${job.failed} failed` : '') + '.' + (job.lastError ? ' ' + job.lastError : '') }));
  }
  const recent = (job.recent || []).slice(0, recentCount);
  if (recent.length) out.append(h('details', { class: 'job-recent', open: job.running },
    h('summary', { text: `Latest photos (${recent.length}${(job.recent || []).length > recent.length ? ' of ' + job.recent.length : ''})` }),
    h('ul', {}, recent.map(e => h('li', { class: e.ok ? '' : 'failed' },
      h('a', { href: `/img/${e.photoId}/view`, target: '_blank', rel: 'noopener', text: e.photo }), ': ', e.result,
      h('span', { class: 'muted', text: ` (${e.provider || 'no provider'}, ${(e.ms / 1000).toFixed(1)} s)` }))))));
  return out;
}

function playersManager(g) {
  const box = h('div', { 'aria-live': 'polite' });
  let timer = null;
  const load = async () => {
    clearTimeout(timer);
    if (box.dataset.started && !box.isConnected) return;
    box.dataset.started = '1';
    const [st, teams] = await Promise.all([api(`/api/admin/galleries/${g.id}/players`), api('/api/admin/teams')]);
    if (!st.ok || !teams.ok) { box.replaceChildren(h('p', { class: 'err', text: 'Could not load the players.' })); return; }
    const d = st.data;
    const msg = h('span', { class: 'muted', role: 'status' });
    const teamSel = h('select', { 'aria-label': 'Team in this gallery', onchange: async () => {
      const res = await api(`/api/admin/galleries/${g.id}/team`, { method: 'PUT', body: { teamId: teamSel.value ? Number(teamSel.value) : null } });
      if (res.ok) load(); else msg.textContent = aiErr(res);
    } }, h('option', { value: '', text: 'No team (not tagged)' }), ...teams.data.map(t => h('option', { value: t.id, text: t.fullName || t.name, selected: t.id === d.teamId })));
    const team = teams.data.find(t => t.id === d.teamId);
    const kits = team ? team.kits : [];
    // what the team wears: one of its jersey sets, colours typed here alone, or (empty) the default
    const kitText = k => k.name === k.description ? k.name : `${k.name}: ${k.description}`;
    const kitPicker = (current, label, defaultText, save) => {
      const cur = (current || '').trim();
      const named = kits.find(k => k.name.toLowerCase() === cur.toLowerCase());
      const m = /^(.*?) shirts(?: with (.*) numbers)?$/.exec(cur && !named ? cur : '') || [];
      const cShirt = colourInput(m[1] || (cur && !named && !m.length ? cur : ''), `Shirt colour, ${label}`, 'white');
      const cNum = colourInput(m[2] || '', `Number colour, ${label}`, 'black');
      const customRow = h('div', { class: 'kit-row', hidden: !(cur && !named) },
        h('label', { class: 'kit-cell' }, h('span', { class: 'muted', text: 'Shirt' }), cShirt),
        h('label', { class: 'kit-cell' }, h('span', { class: 'muted', text: 'Numbers' }), cNum),
        h('button', { text: 'Save', onclick: () => { const t = jerseyText(cShirt.value, cNum.value); if (t) save(t); } }));
      const sel = h('select', { 'aria-label': `Jersey worn, ${label}`, onchange: () => {
        if (sel.value === '\u0000other') { customRow.hidden = false; customRow.querySelector('input').focus(); return; }
        customRow.hidden = true; save(sel.value);
      } }, h('option', { value: '', text: defaultText, selected: !cur }),
        ...kits.filter(k => defaultText !== kitText(k)).map(k => h('option', { value: k.name, text: kitText(k), selected: named === k })),
        h('option', { value: '\u0000other', text: 'Other colours…', selected: !!cur && !named }));
      return h('div', {}, sel, customRow);
    };
    const saveKit = async (body, note) => {
      const res = await api(`/api/admin/galleries/${g.id}/team`, { method: 'PUT', body: { teamId: d.teamId, ...body } });
      note.textContent = res.ok ? 'Saved.' : aiErr(res);
      return res.ok;
    };
    const galleryKitName = () => { const c = (d.teamKit || '').trim(); const k = kits.find(k => k.name.toLowerCase() === c.toLowerCase()); return c ? (k ? k.name : c) : (kits.length === 1 ? kits[0].name : 'any jersey'); };
    const kitSel = d.teamId ? kitPicker(d.teamKit, 'this gallery', kits.length > 1 ? 'Any of the team\'s jerseys (not sure)' : kits.length ? kitText(kits[0]) : 'Not set',
      async kit => { if (await saveKit({ kit }, msg)) { d.teamKit = kit; folderDefaults.forEach(o => { o.textContent = `Same as the gallery (${galleryKitName()})`; }); } }) : null;
    // a tournament: each sub folder (game) can have its own jersey
    const folderDefaults = [];
    const folderRows = d.teamId && (d.folders || []).length > 1 ? h('div', { class: 'kit-list' }, d.folders.map(f => {
      const note = h('span', { class: 'muted', role: 'status' });
      const picker = kitPicker(f.kit, f.title, `Same as the gallery (${galleryKitName()})`, kit => saveKit({ folder: f.folder, kit }, note));
      folderDefaults.push(picker.querySelector('option'));
      return h('div', { class: 'folder-kit' }, h('span', { class: 'folder-kit-name', text: f.title, title: `${f.folder}, ${f.photos} photo${f.photos === 1 ? '' : 's'}` }), picker, note);
    })) : null;
    // fixing one photo by hand: tap the right roster number (or type one), or say it is not a player
    const roster = team ? team.players : [];
    const fixPicker = (photoId, replace, label) => {
      const note = h('span', { class: 'muted', role: 'status' });
      const typed = h('input', { type: 'text', inputmode: 'numeric', maxlength: 3, placeholder: '#', 'aria-label': 'Jersey number', class: 'fix-num' });
      const send = async (number) => {
        const res = await api(`/api/admin/galleries/${g.id}/photos/${photoId}/player`, { method: 'POST', body: { number, ...replace } });
        if (res.ok) { if (res.data.tag) toast(`Tagged ${res.data.tag}`); else if (res.data.number) toast(`Listed under #${res.data.number} until you add the player`); load(); } else note.textContent = aiErr(res);
      };
      typed.addEventListener('keydown', e => { if (e.key === 'Enter' && typed.value.trim()) send(typed.value.trim()); });
      return h('div', { class: 'fix-picker', hidden: true },
        h('span', { class: 'muted', text: label }),
        ...roster.map(p => h('button', { class: 'num-chip', text: `#${p.number}`, title: p.name || `#${p.number}`, onclick: () => send(p.number) })),
        typed, h('button', { text: 'OK', onclick: () => { if (typed.value.trim()) send(typed.value.trim()); } }),
        replace ? h('button', { text: 'Not a player', title: 'Nobody on the team: remove this reading from this photo only', onclick: () => send('') }) : null,
        note);
    };
    // right-click menu on a photo: the roster as buttons (or type a number and press Enter), Not a player, and for a
    // suggestion Approve and Reject. The photo is marked as done in place, so a handful in a long list go quickly.
    // Shift + right-click keeps the browser's own menu.
    let menu = null;
    const closeMenu = () => { if (menu) { menu.remove(); menu = null; document.removeEventListener('pointerdown', outside, true); } };
    const outside = (e) => { if (menu && !menu.contains(e.target)) closeMenu(); };
    const fixMenu = (e, photoId, { title, read, replace, approve, reject, done }) => {
      if (e.shiftKey) return;
      e.preventDefault();
      photoPreview.hide();
      closeMenu();
      const note = h('div', { class: 'muted', role: 'status' });
      const typed = h('input', { type: 'text', inputmode: 'numeric', maxlength: 3, placeholder: 'Other number, Enter', 'aria-label': 'Jersey number' });
      const send = async (number) => {
        const res = await api(`/api/admin/galleries/${g.id}/photos/${photoId}/player`, { method: 'POST', body: { number, ...replace } });
        if (!res.ok) { note.textContent = aiErr(res); return; }
        closeMenu();
        done(res.data.tag ? `→ ${res.data.tag}` : res.data.number ? `→ #${res.data.number}, not on the roster yet` : 'Not a player');
      };
      typed.addEventListener('keydown', ev => {
        if (ev.key === 'Enter' && typed.value.trim()) send(typed.value.trim().replace(/^#/, ''));
        if (ev.key === 'Escape') closeMenu();
      });
      // the roster in number order, without the number that was read (that is the one being corrected)
      const nums = roster.filter(p => p.number !== read).sort((a, b) => Number(a.number) - Number(b.number) || a.number.length - b.number.length);
      menu = h('div', { class: 'fix-menu', role: 'menu' },
        h('div', { class: 'fix-menu-title', text: title }),
        h('div', { class: 'fix-menu-nums' }, nums.map(p => h('button', { class: 'num-chip', role: 'menuitem', text: `#${p.number}`, title: p.name || `#${p.number}`, onclick: () => send(p.number) }))),
        // numbers seen that are not on the roster yet: the photo waits under that number until the player is added
        (d.unknown || []).some(x => x.number !== read) ? h('div', { class: 'fix-menu-nums' }, h('span', { class: 'muted', text: 'Not on the roster yet:' }),
          (d.unknown || []).filter(x => x.number !== read).map(x => h('button', { class: 'num-chip new', role: 'menuitem', text: `#${x.number}`, title: `Put this photo with the other #${x.number} photos until you add the player`, onclick: () => send(x.number) }))) : null,
        typed,
        h('div', { class: 'row' },
          approve ? h('button', { class: 'primary', role: 'menuitem', text: 'Approve', onclick: async () => { closeMenu(); await approve(); } }) : null,
          reject ? h('button', { role: 'menuitem', text: 'Reject', onclick: async () => { closeMenu(); await reject(); } }) : null,
          replace ? h('button', { role: 'menuitem', text: 'Not a player', title: 'Nobody on the team: remove this reading from this photo only', onclick: () => send('') }) : null,
          h('a', { class: 'btn', role: 'menuitem', href: `/g/${encodeURIComponent(g.slug)}/p/${photoId}#players`, target: '_blank', rel: 'noopener', text: 'Open', title: 'Open this photo in the gallery in a new tab, with its details and players', onclick: closeMenu })),
        note);
      menu.addEventListener('keydown', ev => { if (ev.key === 'Escape') closeMenu(); });
      document.body.append(menu);
      menuY = window.scrollY;
      const r = menu.getBoundingClientRect();
      menu.style.left = `${Math.max(8, Math.min(e.clientX, window.innerWidth - r.width - 8))}px`;
      menu.style.top = `${Math.max(8, Math.min(e.clientY, window.innerHeight - r.height - 8))}px`;
      typed.focus();
      setTimeout(() => document.addEventListener('pointerdown', outside, true));
    };
    // closes when the page is really scrolled away, not on the small shifts from images loading or the list redrawing
    let menuY = 0;
    window.addEventListener('scroll', () => { if (menu && Math.abs(window.scrollY - menuY) > 80) closeMenu(); }, { passive: true });
    const markDone = (el, text) => { el.classList.add('fixed'); el.querySelector('.fixed-label')?.remove(); el.append(h('span', { class: 'fixed-label', text })); };
    const toggle = (picker) => { const open = picker.hidden; box.querySelectorAll('.fix-picker').forEach(x => { x.hidden = true; }); picker.hidden = !open; if (open) picker.querySelector('.num-chip, input')?.focus(); };
    // numbers read on players in our colours that are not on the roster: add the player, or say it is not ours
    const unknownRows = (d.unknown || []).map(u => {
      const pname = h('input', { type: 'text', maxlength: 30, placeholder: 'Name (optional)', 'aria-label': `Name for #${u.number}` });
      const note = h('span', { class: 'muted', role: 'status' });
      // each photo: untick it to leave it out, or tap it to say who it really is
      const thumbs = u.photoIds.map(pid => {
        const tick = h('input', { type: 'checkbox', checked: true, 'aria-label': `Photo ${pid} shows #${u.number}` });
        const picker = fixPicker(pid, { sighting: u.number }, `Not #${u.number}? This photo is:`);
        const img = photoPreview.attach(h('button', { class: 'thumb-btn', title: 'Click or right-click to tag this photo as someone else', onclick: () => { photoPreview.hide(); toggle(picker); } },
          h('img', { src: `/img/${pid}/thumb`, alt: `Photo with #${u.number}`, loading: 'lazy', width: 96, height: 72 })), pid, `Read as #${u.number}`);
        const el = h('div', { class: 'unknown-thumb' }, img, h('label', { class: 'muted' }, tick, ' this one'));
        img.addEventListener('contextmenu', e => fixMenu(e, pid, { title: `Read as #${u.number}. It is really:`, read: u.number, replace: { sighting: u.number },
          done: (text) => { tick.checked = false; tick.disabled = true; markDone(el, text); } }));
        return { pid, tick, picker, el };
      });
      const add = h('button', { class: 'primary', text: `Add #${u.number} to ${team ? team.name : 'the team'}`, title: 'Adds the player and tags the ticked photos for review', onclick: async () => {
        add.disabled = true;
        const skip = thumbs.filter(t => !t.tick.checked).map(t => t.pid);
        const res = await api(`/api/admin/teams/${d.teamId}/players`, { method: 'POST', body: { number: u.number, name: pname.value, skip } });
        if (res.ok) { toast(`#${res.data.number} added, ${res.data.suggestions} photo${res.data.suggestions === 1 ? '' : 's'} to review`); load(); } else { add.disabled = false; note.textContent = aiErr(res); }
      } });
      // a misread number (2 for 12): move the ticked photos to the right player in one go
      const moveTo = h('input', { type: 'text', inputmode: 'numeric', maxlength: 3, placeholder: '#', class: 'fix-num', 'aria-label': `Really which number instead of #${u.number}` });
      const move = h('button', { text: 'Change ticked photos to', title: `The model misread these: tag the ticked photos as this roster number instead of #${u.number}`, onclick: async () => {
        const to = moveTo.value.trim().replace(/^#/, '');
        const picked = thumbs.filter(t => t.tick.checked && !t.tick.disabled);
        if (!to || !picked.length) { note.textContent = !to ? 'Type the right number first.' : 'Tick the photos to change.'; return; }
        move.disabled = true;
        for (const t of picked) {
          const res = await api(`/api/admin/galleries/${g.id}/photos/${t.pid}/player`, { method: 'POST', body: { number: to, sighting: u.number } });
          if (!res.ok) { note.textContent = aiErr(res); move.disabled = false; return; }
        }
        toast(`${picked.length} photo${picked.length === 1 ? '' : 's'} moved to #${to}`); load();
      } });
      moveTo.addEventListener('keydown', e => { if (e.key === 'Enter') move.click(); });
      const no = h('button', { text: 'Not ours', title: 'The other team, or a misreading. This number is not offered again for this team.', onclick: async () => {
        const res = await api(`/api/admin/teams/${d.teamId}/numbers/dismiss`, { method: 'POST', body: { number: u.number } });
        if (res.ok) load(); else note.textContent = aiErr(res);
      } });
      return h('div', { class: 'player-row' },
        h('div', {}, h('div', {}, h('strong', { text: `#${u.number}` }), h('span', { class: 'muted', text: ` read on ${u.photos} photo${u.photos === 1 ? '' : 's'}, up to ${u.confidence}% sure` + (u.photos > thumbs.length ? ` (the ${thumbs.length} surest shown)` : '') })),
          h('div', { class: 'unknown-thumbs' }, thumbs.map(t => t.el)),
          ...thumbs.map(t => t.picker),
          h('div', { class: 'row' }, pname, add, no),
          h('div', { class: 'row' }, h('span', { class: 'muted', text: 'Misread?' }), move, moveTo, h('span', { class: 'muted', text: 'Or right-click a photo to fix just that one.' })),
          note));
    });
    const autoSel = h('select', { 'aria-label': 'Check new photos automatically', onchange: async () => {
      const v = autoSel.value === '' ? null : autoSel.value === 'on';
      const res = await api(`/api/admin/galleries/${g.id}/autotag`, { method: 'PUT', body: { autoTag: v } });
      msg.textContent = res.ok ? (res.data.on ? 'Saved. New photos are checked automatically.' : 'Saved. New photos wait for you to press Check.') : aiErr(res);
    } }, h('option', { value: '', text: `Use the main setting (${d.autoTagDefault ? 'check automatically' : 'wait for me'})`, selected: d.autoTag == null }),
      h('option', { value: 'on', text: 'Check automatically', selected: d.autoTag === true }),
      h('option', { value: 'off', text: 'Wait for me to press Check', selected: d.autoTag === false }));
    const start = async (body) => {
      const res = await api(`/api/admin/galleries/${g.id}/players/check`, { method: 'POST', body });
      if (res.ok) load(); else msg.textContent = aiErr(res);
    };
    const job = d.job, running = job.running;
    const ready = d.providers.length > 0 && d.teamId && d.teamPlayers > 0;
    const left = d.photos - d.checked;
    const stop = async () => {
      const res = await api(`/api/admin/galleries/${g.id}/players/stop`, { method: 'POST' });
      if (res.ok) load(); else msg.textContent = aiErr(res);
    };
    const progress = playerJobView(job, stop, { recentCount: 30 });
    const setupHint = !d.providers.length ? h('p', { class: 'muted' }, 'Set up an AI model first in ', h('a', { href: '/admin/settings/ai', text: 'Automatic tagging' }), '.')
      : !teams.data.length ? h('p', { class: 'muted' }, 'Add your team and its roster in ', h('a', { href: '/admin/settings/teams', text: 'Teams' }), '.')
      : d.teamId && !d.teamPlayers ? h('p', { class: 'muted' }, 'This team has no players yet. Add the roster in ', h('a', { href: '/admin/settings/teams', text: 'Teams' }), '.') : null;

    // suggestions, grouped by photo, each a chip to approve or reject
    const byPhoto = new Map();
    for (const s of d.pending) { if (!byPhoto.has(s.photoId)) byPhoto.set(s.photoId, []); byPhoto.get(s.photoId).push(s); }
    const decided = new Map();   // suggestion id -> true (approve) / false (reject)
    const review = async (ids, approve) => {
      const res = await api('/api/admin/players/review', { method: 'POST', body: approve ? { approve: ids } : { reject: ids } });
      if (res.ok) load(); else msg.textContent = aiErr(res);
    };
    // the review grid: a large card per photo with every tag already on it and the suggestions waiting. Click cards to select them
    // (Shift-click selects a run), then approve, reject or tag all the selected photos at once.
    const selected = new Set();
    let lastClicked = -1;
    const pids = [...byPhoto.keys()];
    const cards = new Map();
    const selInfo = h('strong', { role: 'status' });
    const syncSel = () => {
      for (const [pid, c] of cards) { const on = selected.has(pid); c.classList.toggle('selected', on); c.querySelector('.review-tick').checked = on; }
      selInfo.textContent = selected.size ? `${selected.size} selected` : 'Click photos to select them';
      selBar.querySelectorAll('[data-needs-sel]').forEach(b => { b.disabled = !selected.size; });
    };
    const pick = (pid, e) => {
      const i = pids.indexOf(pid);
      if (e && e.shiftKey && lastClicked >= 0) {
        const [a, b] = [Math.min(i, lastClicked), Math.max(i, lastClicked)];
        for (let k = a; k <= b; k++) if (!cards.get(pids[k]).classList.contains('fixed')) selected.add(pids[k]);
      } else if (selected.has(pid)) selected.delete(pid); else selected.add(pid);
      lastClicked = i; syncSel();
    };
    const sourceText = (s) => s.source && s.source.startsWith('parent ') ? `from ${s.source.slice(7)}` : s.source === 'admin' ? 'by hand' : `${s.confidence}%`;
    const reviewCards = [...byPhoto.entries()].map(([pid, list]) => {
      const addPicker = fixPicker(pid, null, 'Add a player:');
      const fixers = list.map(s => fixPicker(pid, { suggestion: s.id }, `Not ${s.tag}? It is:`));
      const one = list.length === 1 ? list[0] : null;
      // each suggestion is settled on its own: its chip fades with what happened, and the card only fades once none are left
      const open = new Set(list.map(s => s.id));
      const settle = (sg, text) => {
        if (!open.delete(sg.id)) return;
        const chip = chipEls.get(sg.id);
        if (chip) { chip.classList.add('settled'); chip.querySelectorAll('button').forEach(b => { b.disabled = true; }); chip.append(h('span', { class: 'chip-result', text })); }
        if (!open.size) { markDone(card, 'Done'); selected.delete(pid); syncSel(); }
      };
      const quick = async (sg, ok) => {
        const res = await api('/api/admin/players/review', { method: 'POST', body: ok ? { approve: [sg.id] } : { reject: [sg.id] } });
        if (!res.ok) { msg.textContent = aiErr(res); return; }
        settle(sg, ok ? 'approved' : 'rejected');
        // one partly hidden number is one player: approving it rejects the other players it could have been
        if (ok && sg.unsure) list.filter(o => o.unsure && o.readAs === sg.readAs && o.id !== sg.id).forEach(o => settle(o, 'rejected'));
      };
      const menuFor = (sg) => ({ title: `${sg.unsure ? 'Maybe ' : ''}${sg.tag}. It is really:`, read: sg.number, replace: { suggestion: sg.id }, approve: () => quick(sg, true), reject: () => quick(sg, false), done: (t) => settle(sg, t) });
      const pendingTags = new Set(list.map(s => s.tag.toLowerCase()));
      const tagsHere = ((d.photoTags || {})[pid] || []).filter(t => !pendingTags.has(t.toLowerCase()));
      // players already tagged (by you, or approved automatically) get an × to untag them; other tags stay plain
      const tagNamesOf = (p) => [`${team.name} ${p.number}`, p.name ? `${p.name} ${p.number}` : ''].filter(Boolean).map(x => x.toLowerCase());
      const taggedPlayers = team ? roster.filter(p => tagNamesOf(p).some(n => tagsHere.some(t => t.toLowerCase() === n))) : [];
      const playerTagSet = new Set(taggedPlayers.flatMap(tagNamesOf));
      const onPhoto = tagsHere.filter(t => !playerTagSet.has(t.toLowerCase()));
      const untag = async (p, el) => {
        const res = await api(`/api/admin/photos/${pid}/players`, { method: 'POST', body: { remove: [p.number] } });
        if (!res.ok) { msg.textContent = aiErr(res); return; }
        el.classList.add('settled'); el.querySelectorAll('button').forEach(b => { b.disabled = true; }); el.append(h('span', { class: 'chip-result', text: 'removed' }));
      };
      const taggedChips = taggedPlayers.map(p => {
        const el = h('span', { class: 'tag-chip tagged', title: p.name ? `#${p.number} ${p.name}: tagged` : `#${p.number}: tagged` }, `✓ #${p.number}${p.name ? ' ' + p.name : ''}`);
        el.style.setProperty('--tag-c', tagColor(tagsHere.find(t => tagNamesOf(p).includes(t.toLowerCase())) || ''));
        el.append(h('button', { class: 'chip-x', 'aria-label': `Remove #${p.number} from ${list[0].photo}`, title: 'Not in this photo: remove the tag', text: '×', onclick: () => untag(p, el) }));
        return el;
      });
      const chipEls = new Map();
      const rerun = h('button', { class: 'chip-rerun', text: '↻ Check again', title: 'Send just this photo through automatic tagging again (and rewrite its AI description). Tags you set stay.', onclick: async () => {
        rerun.disabled = true;
        const res = await api(`/api/admin/photos/${pid}/players/recheck`, { method: 'POST' });
        if (res.ok) { toast('Checking this photo again'); load(); } else { rerun.disabled = false; msg.textContent = aiErr(res); }
      } });
      const img = photoPreview.attach(h('button', { class: 'review-img', title: 'Click to select, Shift-click to select a run, right-click to fix', 'aria-label': `Select ${list[0].photo}`,
        onclick: (e) => { photoPreview.hide(); pick(pid, e); } },
        h('img', { src: `/img/${pid}/thumb`, alt: list[0].photo, loading: 'lazy' }),
        h('input', { type: 'checkbox', class: 'review-tick', tabindex: '-1', 'aria-hidden': 'true' })), pid, `${list[0].photo}: ${list.map(s => (s.unsure ? 'maybe ' : '') + s.tag).join(', ')}`);
      // with one suggestion the menu fixes it; with several it adds a player (right-click a chip to fix that one)
      img.addEventListener('contextmenu', e => fixMenu(e, pid, one ? menuFor(one) : { title: 'Add a player to this photo:', replace: null, done: (t) => toast(`Added ${t.replace(/^→ /, '')}`) }));
      const card = h('div', { class: 'review-card' }, img,
        h('div', { class: 'review-body' },
          h('div', { class: 'muted review-name' }, list[0].photo, ' ', h('a', { href: `/g/${encodeURIComponent(g.slug)}/p/${pid}#players`, target: '_blank', rel: 'noopener', text: 'open', title: 'Open this photo in the gallery in a new tab, with its details and players' })),
          taggedChips.length ? h('div', { class: 'chips', 'aria-label': 'Players tagged' }, taggedChips) : null,
          onPhoto.length ? h('div', { class: 'review-tags', title: 'Other tags' }, onPhoto.map(t => tagPill(t))) : null,
          list.filter(s => s.unsure).map(s => s.note).filter((n, i, a) => a.indexOf(n) === i).map(n => h('div', { class: 'muted unsure-note', text: `Not sure: ${n}.` + (list.filter(s => s.unsure).length > 1 ? ' Approve the right player; the others are rejected.' : '') })),
          h('div', { class: 'chips' }, list.map((s, i) => h('span', { class: 'tag-chip' + (s.unsure ? ' unsure' : '') + (s.source && s.source.startsWith('parent ') ? ' parent' : ''), title: `${s.confidence}% sure, ${s.source && s.source.startsWith('parent ') ? 'suggested ' + sourceText(s) : 'read by ' + s.source}` + (s.note ? ` (${s.note})` : '') },
            `${s.unsure ? 'maybe ' : ''}${s.tag} · ${sourceText(s)}`,
            h('button', { class: 'chip-ok', 'aria-label': `Approve ${s.tag} on ${s.photo}`, title: 'Approve', text: '✓', onclick: () => quick(s, true) }),
            h('button', { class: 'chip-fix', 'aria-label': `Change ${s.tag} on ${s.photo}`, title: 'Wrong number: pick the right player', text: '✎', onclick: () => toggle(fixers[i]) }),
            h('button', { class: 'chip-x', 'aria-label': `Reject ${s.tag} on ${s.photo}`, title: 'Reject just this one', text: '×', onclick: () => quick(s, false) }))),
            h('button', { class: 'chip-add', title: 'Add a player the model missed', 'aria-label': `Add a player to ${list[0].photo}`, text: '+', onclick: () => toggle(addPicker) })),
          h('div', { class: 'row review-actions' },
            list.length > 1 ? h('button', { text: 'Reject all on this photo', onclick: async () => {
              const ids = list.filter(s => open.has(s.id)).map(s => s.id);
              if (!ids.length) return;
              const res = await api('/api/admin/players/review', { method: 'POST', body: { reject: ids } });
              if (res.ok) list.filter(s => ids.includes(s.id)).forEach(s => settle(s, 'rejected')); else msg.textContent = aiErr(res);
            } }) : null,
            rerun),
          addPicker, ...fixers));
      card.querySelectorAll('.tag-chip:not(.tagged)').forEach((chip, i) => { chipEls.set(list[i].id, chip); chip.addEventListener('contextmenu', e => fixMenu(e, pid, menuFor(list[i]))); });
      cards.set(pid, card);
      return card;
    });
    // the selected photos at once
    const selIds = () => [...selected].flatMap(pid => byPhoto.get(pid).map(s => s.id));
    const bulkNum = h('input', { type: 'text', inputmode: 'numeric', maxlength: 3, placeholder: '#', class: 'fix-num', 'aria-label': 'Number for the selected photos' });
    const bulk = async (label, fn) => {
      const num = bulkNum.value.trim().replace(/^#/, '');
      if (!/^\d{1,3}$/.test(num)) { msg.textContent = 'Type a number first.'; bulkNum.focus(); return; }
      let done = 0, skipped = 0;
      for (const pid of selected) { const r = await fn(pid, num); if (r === null) skipped++; else if (r.ok) done++; else { msg.textContent = aiErr(r); break; } }
      toast(`${label} #${num} on ${done} photo${done === 1 ? '' : 's'}` + (skipped ? `, ${skipped} skipped (more than one suggestion: fix those one at a time)` : ''));
      load();
    };
    const selBar = h('div', { class: 'review-bar' }, selInfo,
      h('button', { text: 'Select all', onclick: () => { pids.forEach(pid => { if (!cards.get(pid).classList.contains('fixed')) selected.add(pid); }); syncSel(); } }),
      h('button', { text: 'Clear', 'data-needs-sel': '', onclick: () => { selected.clear(); syncSel(); } }),
      h('button', { class: 'primary', text: 'Approve selected', 'data-needs-sel': '', onclick: () => review(selIds(), true) }),
      h('button', { text: 'Reject selected', 'data-needs-sel': '', onclick: () => review(selIds(), false) }),
      h('span', { class: 'review-bar-num' },
        bulkNum,
        h('button', { text: 'Add to selected', 'data-needs-sel': '', title: 'Tag this player on every selected photo too (other tags stay)', onclick: () => bulk('Added', (pid, num) => api(`/api/admin/photos/${pid}/players`, { method: 'POST', body: { add: [num] } })) }),
        h('button', { text: 'Change to', 'data-needs-sel': '', title: 'The model misread these: the suggestion on each selected photo becomes this number instead', onclick: () => bulk('Changed to', (pid, num) => {
          const list = byPhoto.get(pid);
          return list.length !== 1 ? Promise.resolve(null) : api(`/api/admin/galleries/${g.id}/photos/${pid}/player`, { method: 'POST', body: { number: num, suggestion: list[0].id } });
        }) })));
    syncSel();
    const allIds = d.pending.map(s => s.id);
    box.replaceChildren(
      h('div', { class: 'form1' }, field('Team', teamSel, 'The team and season in these photos. Only that season\'s players are looked for, in its jersey colours, and the gallery is listed under that season on the home page.'),
        kitSel ? field('Jerseys', h('div', {}, h('datalist', { id: 'jersey-colours' }, JERSEY_COLOURS.map(c => h('option', { value: c }))), kitSel), 'The jersey the team wears in this gallery, from its list on the Teams page. Only players in that jersey are read, so the other team can wear the same numbers.') : null,
        folderRows ? field('Jersey per folder', folderRows, 'For a tournament: the jersey worn in each game. A folder left on "Same as the gallery" uses the jersey above.') : null,
        field('New photos', autoSel, 'Check photos for players by themselves when a scan or upload adds them. Needs a team with players.'),
        field('Parents', h('label', {}, h('input', { type: 'checkbox', checked: !!d.allowPlayerTags, onchange: async (e) => {
          const res = await api(`/api/admin/galleries/${g.id}/playertags`, { method: 'PUT', body: { allow: e.target.checked } });
          msg.textContent = res.ok ? (res.data.allow ? 'Saved. Signed-in visitors can say who is in a photo; you approve each tag here.' : 'Saved. Only you tag players.') : aiErr(res);
        } }), ' Signed-in visitors can suggest player tags'), 'They tap "Tag a player" under a photo. Nothing is tagged until you approve it below. They see jersey numbers only, unless the team puts names in tags.'),
        field('Follow a player', h('select', { 'aria-label': 'Follow a player', onchange: async (e) => {
          const allow = e.target.value === '' ? null : e.target.value === 'on';
          const res = await api(`/api/admin/galleries/${g.id}/follow`, { method: 'PUT', body: { allow } });
          msg.textContent = res.ok ? 'Saved.' : aiErr(res);
        } },
          h('option', { value: '', selected: d.allowFollow == null, text: `Same as the site setting (${d.followDefault ? 'on' : 'off'})` }),
          h('option', { value: 'on', selected: d.allowFollow === true, text: 'On in this gallery' }),
          h('option', { value: 'off', selected: d.allowFollow === false, text: 'Off in this gallery' })),
          (d.followMail ? 'Parents follow a player (team and number) once and get an email, at most once a day, about new photos of them in every gallery where this is on. The site setting is on the Teams page.'
            : 'Needs email set up first (Settings, Email alerts), including the site address, because every email links back here.')
          + (d.followers ? ` ${d.followers} ${d.followers === 1 ? 'person follows' : 'people follow'} players on this team.` : ''))),
      setupHint,
      h('p', { class: 'muted', text: `${d.checked} of ${d.photos} photos checked, ${d.approved} tag${d.approved === 1 ? '' : 's'} approved.` + (d.providers.length ? ` Uses ${d.providers.join(', then ')}.` : '') }),
      h('div', { class: 'row' },
        h('button', { text: 'Try on 10 photos', disabled: !ready || running || left === 0, title: 'Check the first 10 photos not checked yet, to see how well it reads your jerseys', onclick: () => start({ limit: 10 }) }),
        h('button', { class: 'primary', text: left > 0 ? `Check ${left} photo${left === 1 ? '' : 's'}` : 'All photos checked', disabled: !ready || running || left === 0, onclick: () => start({}) }),
        d.checked > 0 ? h('button', { text: 'Check all again', disabled: !ready || running, title: 'Look at every photo again, for example after adding players. Rejected suggestions do not come back.', onclick: () => { if (confirm(`Check all ${d.photos} photos again?` + (d.providers.some(p => !/Ollama/.test(p)) ? ' Cloud providers bill each photo.' : ''))) start({ recheck: true }); } }) : null,
        h('button', { class: 'danger', text: 'Start over…', disabled: running,
          title: 'Remove every player tag and suggestion in this gallery and check every photo again, for example after fixing the jersey',
          onclick: async () => {
            const kit = (d.teamKit || '').trim();
            if (!confirm(`Start this gallery's player tagging over?\n\nEvery player tag on its ${d.photos} photos is removed, including ones you tagged by hand or approved, along with every suggestion waiting (yours, the model's and parents') and the numbers not on the roster. Other tags stay.`
              + (ready ? `\n\nThen every photo is checked again${d.teamId ? ' with the jersey set above (' + (kit ? kit.split(/[:\n]/)[0].trim() : 'any of the team\'s') + ')' : ''}.` + (d.providers.some(p => !/Ollama/.test(p)) ? ' Cloud providers bill each photo.' : '') : '\n\nThe photos then wait for Check.')
              + '\n\nThis cannot be undone.')) return;
            const res = await api(`/api/admin/galleries/${g.id}/players/reset`, { method: 'POST' });
            if (!res.ok) { msg.textContent = aiErr(res); return; }
            toast(`Removed ${res.data.tags} tag${res.data.tags === 1 ? '' : 's'} and ${res.data.suggestions} suggestion${res.data.suggestions === 1 ? '' : 's'}.` + (res.data.started ? ' Checking every photo again.' : ' ' + (res.data.notStarted || '')));
            load();
          } }),
        msg),
      progress,
      unknownRows.length ? h('div', {},
        h('h4', { text: `Numbers not on the roster (${unknownRows.length})` }),
        h('p', { class: 'muted', text: 'Read on players in your colours. Add a new player and the photos already read become suggestions below, without checking again.' }),
        h('div', { class: 'player-list' }, unknownRows)) : null,
      d.pending.length ? h('div', {},
        h('h4', { text: `Waiting for you (${d.pending.length})` }),
        h('p', { class: 'muted', text: 'Nothing is tagged until you approve it. Check a few photos before approving them all.' }),
        h('div', { class: 'row' },
          h('button', { class: 'primary', text: `Approve all ${d.pending.length}`, onclick: () => { if (confirm(`Tag ${byPhoto.size} photo${byPhoto.size === 1 ? '' : 's'} with all ${d.pending.length} suggestions?`)) review(allIds, true); } }),
          h('button', { text: 'Reject all', onclick: () => { if (confirm('Reject every suggestion waiting here?')) review(allIds, false); } })),
        selBar,
        h('div', { class: 'review-grid' }, reviewCards)) : null);
    if (running) timer = setTimeout(load, 2000);
  };
  load();
  return box;
}

function thumbControl(g) {
  const label = h('span', { class: 'muted' });
  const genBtn = h('button', { text: 'Generate missing', title: 'Build only the thumbnails that do not exist yet', onclick: async () => {
    await api(`/api/admin/galleries/${g.id}/thumbnails/generate`, { method: 'POST' });
    poll();
  } });
  const btn = h('button', { text: 'Rebuild all', onclick: async () => {
    if (!confirm('Delete and rebuild all thumbnails for this gallery? Photos stay slow to open until they are rebuilt.')) return;
    await api(`/api/admin/galleries/${g.id}/thumbnails/rebuild`, { method: 'POST' });
    poll();
  } });
  let timer, started = false;
  const poll = async () => {
    clearTimeout(timer);
    if (started && !label.isConnected) return;
    started = true;
    const r = await api(`/api/admin/galleries/${g.id}/thumbnails`);
    const t = r.data || {};
    if (t.running) label.textContent = `Building ${t.done} / ${t.total}...`;
    else if (t.queued) label.textContent = 'Queued...';
    else label.textContent = t.missing ? `${t.missing} photos are missing thumbnails` : 'All thumbnails built';
    genBtn.disabled = !!(t.running || t.queued) || !t.missing;
    if (t.running || t.queued) timer = setTimeout(poll, 2000);
  };
  setTimeout(poll, 200);
  return h('div', { class: 'row' }, genBtn, btn, label);
}

function favoritesManager(g) {
  const box = h('div', {}, h('p', { class: 'muted', text: 'Loading...' }));
  const copy = async (text, what) => { try { await navigator.clipboard.writeText(text); toast(`Copied ${what}`); } catch { prompt('Copy', text); } };
  (async () => {
    const r = await api(`/api/admin/galleries/${g.id}/favorites`);
    if (!r.ok) { box.replaceChildren(h('p', { class: 'err', text: 'Could not load favorites.' })); return; }
    const { lists, top } = r.data;
    if (!lists.length) { box.replaceChildren(h('p', { class: 'muted', text: 'Nobody has hearted a photo in this gallery yet.' })); return; }
    const all = new Map();
    lists.forEach(l => l.photos.forEach(p => all.set(p.id, p)));
    const allPhotos = [...all.values()];
    const zipHref = (ids) => `/api/g/${encodeURIComponent(g.slug)}/zip?size=original&raw=true&ids=${ids.join(',')}`;
    const actions = (photos) => h('div', { class: 'row' },
      h('button', { text: 'Copy file names', onclick: () => copy(photos.map(p => p.name).join('\n'), `${photos.length} file names`) }),
      h('button', { text: 'Copy RAW names', onclick: () => copy(photos.filter(p => p.raw).map(p => p.raw).join('\n'), 'RAW file names') }),
      h('a', { class: 'btn', href: zipHref(photos.slice(0, 500).map(p => p.id)), text: 'Download ZIP (originals + RAW)' }));
    box.replaceChildren(
      h('p', { class: 'muted', text: `${lists.length} visitor${lists.length === 1 ? '' : 's'} chose ${allPhotos.length} different photos.` }),
      h('div', { class: 'panel inner' }, h('b', { text: 'All favorites combined' }), actions(allPhotos)),
      top.length ? h('details', {}, h('summary', { text: 'Most favorited photos' }), h('table', {}, h('tr', {}, ['Photo', 'Hearts'].map(x => h('th', { text: x }))), top.map(t => h('tr', {}, h('td', { text: t.name }), h('td', { text: t.count }))))) : null,
      lists.map(l => {
        const grid = h('div', { class: 'photo-cards hidden' }, l.photos.map(p => h('div', { class: 'photo-card' }, h('img', { src: `/img/${p.id}/thumb`, alt: p.name, loading: 'lazy' }), h('div', { class: 'pc-name', text: p.name, title: p.name }))));
        const who = l.name || 'Anonymous visitor';
        return h('div', { class: 'panel inner' },
          h('div', { class: 'row' }, h('b', { text: who }), h('span', { class: 'muted', text: `${l.count} photos \u00B7 updated ${new Date(l.updated).toLocaleString()}${l.ip ? ' \u00B7 ' + l.ip : ''}${l.country ? ' (' + l.country + ')' : ''}` })),
          actions(l.photos), h('button', { text: 'Show photos', onclick: (e) => { grid.classList.toggle('hidden'); e.target.textContent = grid.classList.contains('hidden') ? 'Show photos' : 'Hide photos'; } }), grid);
      }));
  })();
  return box;
}

function linksManager(g) {
  const box = h('div');
  const load = async () => {
    const r = await api(`/api/admin/galleries/${g.id}/links`);
    box.replaceChildren(h('table', {},
      h('tr', {}, ['Label', 'Link', 'Expires', 'Downloads', ''].map(t => h('th', { text: t }))),
      (r.data || []).map(l => {
        const url = `${location.origin}/s/${l.token}`;
        const state = l.revoked ? 'revoked' : (l.expiresAt && new Date(l.expiresAt.endsWith('Z') ? l.expiresAt : l.expiresAt + 'Z') < new Date() ? 'expired' : '');
        return h('tr', {},
          h('td', { text: l.label || '-' }),
          h('td', {}, h('a', { href: url, text: '/s/' + l.token.slice(0, 8) + '...', target: '_blank' }), ' ',
            h('button', { text: 'Copy', onclick: async () => { try { await navigator.clipboard.writeText(url); toast('Copied'); } catch { prompt('Copy link', url); } } })),
          h('td', { text: (l.expiresAt ? fmtDate(l.expiresAt) : 'never') + (state ? ` (${state})` : '') }),
          h('td', { text: `${l.downloadCount}${l.maxDownloads ? ' / ' + l.maxDownloads : ''}` }),
          h('td', {}, l.revoked ? '' : h('button', { class: 'danger', text: 'Revoke', onclick: async () => { await api('/api/admin/links/' + l.id, { method: 'DELETE' }); load(); } })));
      })));
  };
  const label = h('input', { type: 'text', placeholder: 'Label (e.g. Team parents)' });
  const days = h('input', { type: 'number', placeholder: 'Expires in days', min: 1 });
  const max = h('input', { type: 'number', placeholder: 'Max downloads', min: 1 });
  days.style.width = '150px'; max.style.width = '150px';
  load();
  return h('div', {}, h('div', { class: 'row' }, label, days, max,
    h('button', { text: 'Create link', onclick: async () => {
      const r = await api(`/api/admin/galleries/${g.id}/links`, { method: 'POST', body: { label: label.value, expiresInDays: Number(days.value) || null, maxDownloads: Number(max.value) || null } });
      if (r.ok) { label.value = ''; days.value = ''; max.value = ''; load(); }
    } })), box);
}

function pendingManager(g) {
  const box = h('div');
  (async () => {
    const r = await api('/api/g/' + encodeURIComponent(g.slug));
    const pend = ((r.data && r.data.photos) || []).filter(p => !p.approved);
    if (!pend.length) return;
    box.append(h('h3', { text: `Pending guest uploads (${pend.length})` }),
      h('div', { class: 'grid' }, pend.map(p => {
        const it = h('div', { class: 'ph pending' }, h('img', { src: `/img/${p.id}/thumb`, alt: p.name }));
        it.style.width = '180px'; it.style.height = '140px'; it.style.cursor = 'default';
        return h('div', {}, it, h('div', { class: 'row' },
          h('button', { class: 'primary', text: 'Approve', onclick: async () => { await api(`/api/admin/photos/${p.id}/approve`, { method: 'POST' }); route(); } }),
          h('button', { class: 'danger', text: 'Reject', onclick: async () => { await api(`/api/admin/photos/${p.id}`, { method: 'DELETE' }); route(); } })));
      })));
  })();
  return box;
}

function rawLinker(g) {
  const box = h('div');
  const load = async () => {
    box.replaceChildren();
    const r = await api('/api/g/' + encodeURIComponent(g.slug));
    const photos = (r.data && r.data.photos) || [];
    const rawOnly = photos.filter(p => p.rawOnly);
    const candidates = photos.filter(p => !p.raw && !p.rawOnly);
    box.append(h('p', { class: 'muted', text: `${photos.filter(p => p.raw && !p.rawOnly).length} photos have a RAW attached. ${rawOnly.length} RAW files have no edited image.` }));
    if (!rawOnly.length) return;
    const listId = 'dl-' + g.id;
    box.append(h('h3', { text: 'Link a RAW to an edited image by name' }), h('datalist', { id: listId }, candidates.map(p => h('option', { value: p.name }))),
      h('table', {}, rawOnly.map(p => {
        const input = h('input', { type: 'text', placeholder: 'Edited image file name', list: listId });
        return h('tr', {}, h('td', {}, h('img', { src: `/img/${p.id}/thumb`, alt: '', class: 'tiny' })), h('td', { text: p.name }),
          h('td', {}, input, ' ', h('button', { text: 'Link', onclick: async () => {
            const target = candidates.find(c => c.name.toLowerCase() === input.value.trim().toLowerCase());
            if (!target) { toast('No matching image name'); return; }
            const lr = await api(`/api/admin/photos/${target.id}/link-raw`, { method: 'POST', body: { rawPhotoId: p.id } });
            if (lr.ok) { toast('Linked'); load(); } else toast(typeof lr.data === 'string' ? lr.data : 'Failed');
          } })));
      })));
  };
  load();
  return box;
}

// ---------- statistics ----------
// --- admin: comments, the comment log and blocked people ---
const eventLabels = { post: 'Posted', edit: 'Edited', delete: 'Deleted', hide: 'Hidden', unhide: 'Shown again', block: 'Blocked a person', unblock: 'Unblocked a person' };

async function viewFeedback(app) {
  document.title = 'Messages - ' + site.title;
  const main = await adminPage(app, 'feedback', 'Messages');
  if (!main) return;
  const list = h('div', { class: 'fb-list' });
  let onlyUnread = false;
  const load = async () => {
    const r = await api('/api/admin/feedback' + (onlyUnread ? '?unread=true' : ''));
    if (!r.ok) { list.replaceChildren(h('p', { class: 'err', text: 'Could not load the messages.' })); return; }
    const { messages, unread } = r.data;
    head.replaceChildren(h('h1', { text: 'Messages' }), h('span', { class: 'grow' }),
      h('label', {}, h('input', { type: 'checkbox', checked: onlyUnread, onchange: (e) => { onlyUnread = e.target.checked; load(); } }), ' Unread only'),
      h('button', { text: 'Mark all read', disabled: !unread, onclick: async () => { await api('/api/admin/feedback/read-all', { method: 'POST' }); load(); } }));
    if (!messages.length) { list.replaceChildren(h('p', { class: 'muted', text: onlyUnread ? 'Nothing unread.' : 'No messages yet. Turn on Messages in a gallery\u2019s settings to let visitors write to you.' })); return; }
    list.replaceChildren(...messages.map(m => h('div', { class: 'fb-item' + (m.read ? '' : ' unread') },
      h('div', { class: 'muted' }, h('b', { text: m.name || 'Anonymous' }), ' \u00B7 ', h('a', { href: '/g/' + encodeURIComponent(m.slug), text: m.gallery }), ' \u00B7 ' + new Date(m.at + (/Z$/.test(m.at) ? '' : 'Z')).toLocaleString(),
        m.contact ? ' \u00B7 reply to: ' : null, m.contact ? h('span', { text: m.contact }) : null),
      h('p', { class: 'fb-text', text: m.text }),
      h('div', { class: 'row' },
        h('button', { text: m.read ? 'Mark unread' : 'Mark read', onclick: async () => { await api(`/api/admin/feedback/${m.id}/read?read=${m.read ? 'false' : 'true'}`, { method: 'PUT' }); load(); } }),
        h('button', { class: 'danger', text: 'Delete', onclick: async () => { if (confirm('Delete this message?')) { await api(`/api/admin/feedback/${m.id}`, { method: 'DELETE' }); load(); } } })))));
  };
  const head = h('div', { class: 'toolbar' });
  main.append(head, list);
  await load();
}

async function viewComments(app) {
  document.title = 'Comments - ' + site.title;
  const main = await adminPage(app, 'comments', 'Comments');
  if (!main) return;
  const qs = new URLSearchParams(location.search);
  const state = { tab: qs.get('tab') || 'comments', q: '', status: '', gallery: '', kind: '', skip: 0 };
  const galleries = (await api('/api/admin/galleries')).data || [];
  const body = h('div', { class: 'cm-admin-body' });
  const tabs = h('div', { class: 'toolbar' });

  const draw = () => {
    tabs.replaceChildren(h('h1', { text: 'Comments' }), h('span', { class: 'grow' }),
      ...[['comments', 'All comments'], ['log', 'Comment log'], ['blocked', 'Blocked people']].map(([k, label]) =>
        h('button', { class: state.tab === k ? 'primary' : '', text: label, onclick: () => { state.tab = k; state.skip = 0; draw(); } })));
    if (state.tab === 'blocked') return blocked();
    list();
  };

  const filters = (withStatus) => {
    const q = h('input', { type: 'search', placeholder: 'Search text, name or email', value: state.q, 'aria-label': 'Search', onkeydown: (e) => { if (e.key === 'Enter') { state.q = q.value; state.skip = 0; list(); } } });
    const gal = h('select', { 'aria-label': 'Gallery', onchange: () => { state.gallery = gal.value; state.skip = 0; list(); } },
      h('option', { value: '', text: 'All galleries' }), galleries.map(g => h('option', { value: g.id, text: g.title, selected: String(g.id) === String(state.gallery) })));
    const sel = withStatus
      ? h('select', { 'aria-label': 'Status', onchange: () => { state.status = sel.value; state.skip = 0; list(); } },
        [['', 'Any status'], ['visible', 'Visible'], ['hidden', 'Hidden'], ['deleted', 'Deleted']].map(([v, t]) => h('option', { value: v, text: t, selected: v === state.status })))
      : h('select', { 'aria-label': 'What happened', onchange: () => { state.kind = sel.value; state.skip = 0; list(); } },
        h('option', { value: '', text: 'Anything' }), Object.entries(eventLabels).map(([v, t]) => h('option', { value: v, text: t, selected: v === state.kind })));
    return h('div', { class: 'toolbar' }, q, gal, sel, h('button', { text: 'Search', onclick: () => { state.q = q.value; state.skip = 0; list(); } }));
  };

  const pager = (total, shown) => h('div', { class: 'toolbar' },
    h('span', { class: 'muted', text: total ? `${state.skip + 1} to ${state.skip + shown} of ${total}` : 'Nothing found.' }), h('span', { class: 'grow' }),
    h('button', { text: 'Newer', disabled: state.skip === 0, onclick: () => { state.skip = Math.max(0, state.skip - 50); list(); } }),
    h('button', { text: 'Older', disabled: state.skip + shown >= total, onclick: () => { state.skip += 50; list(); } }));

  const list = async () => {
    const p = new URLSearchParams({ q: state.q, gallery: state.gallery, skip: state.skip });
    if (state.tab === 'comments') p.set('status', state.status); else p.set('kind', state.kind);
    const r = await api('/api/admin/' + (state.tab === 'comments' ? 'comments' : 'comments/log') + '?' + p);
    if (!r.ok) return body.replaceChildren(filters(state.tab === 'comments'), h('p', { class: 'error', text: 'Could not load.' }));
    const d = r.data;
    const rows = state.tab === 'comments' ? d.items.map(c => h('tr', { class: c.status !== 'visible' ? 'cm-row-' + c.status : '' },
      h('td', { text: cmWhen(c.at) }),
      h('td', {}, h('strong', { text: c.isAdmin ? 'Photographer' : c.author }), c.email ? h('div', { class: 'muted', text: c.email }) : null, c.blocked ? h('div', { class: 'error', text: 'Blocked' }) : null),
      h('td', {}, c.slug ? h('a', { href: `/g/${encodeURIComponent(c.slug)}`, text: c.gallery }) : c.gallery, h('div', { class: 'muted', text: c.photo })),
      h('td', { class: 'cm-text', text: c.text }),
      h('td', { text: c.status + (c.edited ? ' (edited)' : '') }),
      h('td', { class: 'cm-acts' },
        c.status === 'deleted' ? null : h('button', { text: c.status === 'hidden' ? 'Show' : 'Hide', onclick: async () => { await api(`/api/admin/comments/${c.id}/hidden`, { method: 'PUT', body: { hidden: c.status !== 'hidden' } }); list(); } }),
        c.status === 'deleted' ? null : h('button', { class: 'danger', text: 'Delete', onclick: async () => { if (confirm('Delete this comment? It stays in the log.')) { await api(`/api/admin/comments/${c.id}`, { method: 'DELETE' }); list(); } } }),
        c.isAdmin || c.blocked ? null : h('button', { text: 'Block person', onclick: async () => {
          if (!confirm('Block ' + c.author + ' (' + c.email + ') from commenting?')) return;
          const hideAll = confirm('Also hide all their other comments?\n\nOK = hide them, Cancel = leave them.');
          await api(`/api/admin/comments/${c.id}/block`, { method: 'POST', body: { reason: '', hideAll } }); list();
        } }))))
      : d.items.map(e => h('tr', {},
        h('td', { text: cmWhen(e.at) }),
        h('td', { text: eventLabels[e.kind] || e.kind }),
        h('td', {}, h('strong', { text: e.who }), e.email ? h('div', { class: 'muted', text: e.email }) : null),
        h('td', {}, e.gallery, h('div', { class: 'muted', text: e.photo })),
        h('td', { class: 'cm-text', text: e.text }),
        h('td', { class: 'muted', text: e.browser })));
    const head = state.tab === 'comments' ? ['When', 'Who', 'Where', 'Comment', 'Status', ''] : ['When', 'What', 'Who', 'Where', 'Text', 'Browser'];
    body.replaceChildren(
      h('p', { class: 'muted', text: state.tab === 'comments'
        ? 'Every comment on the site. Hiding keeps a comment but takes it off the page; deleting removes it from the page and keeps it in the log.'
        : 'Everything that happened to comments: posts, edits (with the earlier text), hides, deletes and blocks. The address each came from is stored but never shown.' }),
      filters(state.tab === 'comments'),
      h('table', { class: 'info-table cm-table' }, h('tr', {}, head.map(t => h('th', { text: t }))), rows),
      pager(d.total, d.items.length));
  };

  const blocked = async () => {
    const r = await api('/api/admin/comments/blocks');
    const items = r.data || [];
    body.replaceChildren(
      h('p', { class: 'muted', text: 'People who cannot comment. They can still look at galleries. Block someone from the comment list.' }),
      items.length ? h('table', { class: 'info-table cm-table' }, h('tr', {}, ['Since', 'Name', 'Email', 'Note', ''].map(t => h('th', { text: t }))),
        items.map(b => h('tr', {}, h('td', { text: cmWhen(b.at) }), h('td', { text: b.name }), h('td', { text: b.email }), h('td', { text: b.reason }),
          h('td', {}, h('button', { text: 'Unblock', onclick: async () => { await api(`/api/admin/comments/blocks/${b.id}`, { method: 'DELETE' }); blocked(); } }))))) : h('p', { text: 'Nobody is blocked.' }));
  };

  main.append(tabs, body);
  draw();
}

const kindLabels = { view_gallery: 'Viewed gallery', view_photo: 'Viewed photo', download: 'Downloaded', zip: 'Downloaded ZIP', favorite: 'Favorited a photo', unlock_ok: 'Unlocked (password)', unlock_fail: 'Wrong password', share_open: 'Opened share link', share_invalid: 'Bad/expired link', upload: 'Uploaded' };

async function viewStats(app) {
  document.title = 'Statistics - ' + site.title;
  app = await adminPage(app, 'stats');
  if (!app) return;
  const qs = new URLSearchParams(location.search);
  const state = { days: Number(qs.get('days') ?? 30), gallery: qs.get('gallery') || '', who: qs.get('who') || 'visitors', kind: '', skip: 0, view: qs.get('view') || 'overview', ip: qs.get('visitor') || (qs.get('ip') ? 'ip:' + qs.get('ip') : ''), group: qs.get('group') || 'cookie', sort: qs.get('sort') || 'recent' };
  const galleries = (await api('/api/admin/galleries')).data || [];

  const body = h('div');
  const rangeSel = h('select', {}, [[7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days'], [365, 'Last year'], [0, 'All time']].map(([v, t]) => h('option', { value: v, text: t, selected: v === state.days })));
  const galSel = h('select', {}, [h('option', { value: '', text: 'All galleries' }), ...galleries.map(g => h('option', { value: g.id, text: g.title, selected: String(g.id) === state.gallery }))]);
  const tabs = h('div', { class: 'tabs' });
  const sync = () => { const q = new URLSearchParams(); if (state.days !== 30) q.set('days', state.days); if (state.gallery) q.set('gallery', state.gallery); if (state.who !== 'visitors') q.set('who', state.who); if (state.ip) q.set('visitor', state.ip); else if (state.view === 'visitors') q.set('view', 'visitors'); if (state.group !== 'cookie') q.set('group', state.group); if (state.view === 'visitors' && state.sort !== 'recent') q.set('sort', state.sort); history.replaceState(history.state, '', '/admin/stats' + (q.toString() ? '?' + q : '')); };
  const q = () => { const p = new URLSearchParams({ days: state.days, who: state.who }); if (state.gallery) p.set('gallery', state.gallery); return p; };

  const load = async () => {
    sync();
    syncViewTabs();
    if (state.ip) return loadVisitor();
    if (state.view === 'visitors') return loadVisitors();
    return loadOverview();
  };

  const whoTabs = (d) => tabs.replaceChildren(...[['visitors', `Visitors (${d.visitorEvents})`], ['bots', `Bots & crawlers (${d.botEvents})`], ['all', 'All']].map(([v, t]) =>
    h('button', { class: 'tab' + (state.who === v ? ' on' : ''), text: t, onclick: () => { state.who = v; state.skip = 0; load(); } })));

  const viewTabs = h('div', { class: 'tabs' });
  const syncViewTabs = () => viewTabs.replaceChildren(...[['overview', 'Overview'], ['visitors', 'By visitor (IP)']].map(([v, t]) =>
    h('button', { class: 'tab' + (!state.ip && state.view === v ? ' on' : ''), text: t, onclick: () => { state.view = v; state.ip = ''; load(); } })));

  const loadOverview = async () => {
    { const gn = (galleries.find(x => String(x.id) === state.gallery) || {}).title; document.title = (gn ? 'Statistics: ' + gn : 'Statistics') + ' - ' + site.title; }
    const r = await api('/api/admin/stats?' + q());
    if (!r.ok) { body.replaceChildren(h('p', { class: 'err', text: 'Could not load statistics.' })); return; }
    const d = r.data;
    whoTabs(d);
    const t = d.totals;
    const tile = (n, label) => h('div', { class: 'tile' }, h('div', { class: 'tile-n', text: String(n) }), h('div', { class: 'muted', text: label }));
    const max = Math.max(1, ...d.byDay.map(x => x.views + x.downloads));
    const chart = d.byDay.length ? h('div', { class: 'bars' }, d.byDay.map(x => {
      const col = h('div', { class: 'bar-col', title: `${x.date}: ${x.views} views, ${x.downloads} downloads` });
      const v = h('div', { class: 'bar views' }), dl = h('div', { class: 'bar dls' });
      v.style.height = (x.views / max * 100) + '%'; dl.style.height = (x.downloads / max * 100) + '%';
      col.append(dl, v); return col;
    })) : h('p', { class: 'muted', text: 'No activity in this period.' });
    body.replaceChildren(
      h('div', { class: 'tiles' }, tile(t.uniqueVisitors, 'Unique IP addresses'), tile(t.galleryViews, 'Gallery views'), tile(t.photoViews, 'Photo views'),
        tile(t.downloads, 'Photo downloads'), tile(t.zips, 'ZIP downloads'), tile(t.shareOpens, 'Share link opens'), tile(t.uploads, 'Guest uploads'), tile(t.unlockFails, 'Wrong passwords')),
      h('div', { class: 'panel' }, h('h3', { text: 'Activity per day' }), chart, h('div', { class: 'muted', text: 'Blue = views, orange = downloads' })),
      h('div', { class: 'panel' }, h('h3', { text: 'Galleries' }), d.topGalleries.length ? h('table', {},
        h('tr', {}, ['Gallery', 'Views', 'Photo views', 'Downloads', 'IPs'].map(x => h('th', { text: x }))),
        d.topGalleries.map(g => h('tr', {}, h('td', {}, h('a', { href: '/admin/stats?gallery=' + g.id, text: g.title })), h('td', { text: g.views }), h('td', { text: g.photoViews }), h('td', { text: g.downloads }), h('td', { text: g.visitors })))) : h('p', { class: 'muted', text: 'Nothing yet.' })),
      h('div', { class: 'two' },
        h('div', { class: 'panel' }, h('h3', { text: 'Top viewed photos' }), d.topPhotos.length ? h('table', {},
          h('tr', {}, ['', 'Photo', 'Views', 'Downloads'].map(x => h('th', { text: x }))),
          d.topPhotos.map(p => h('tr', {}, h('td', {}, h('img', { src: `/img/${p.id}/thumb`, alt: '', class: 'tiny' })), h('td', {}, photoLink(p, true)), h('td', { text: p.views }), h('td', { text: p.downloads })))) : h('p', { class: 'muted', text: 'Nothing yet.' })),
        h('div', { class: 'panel' }, h('h3', { text: 'Top downloads' }), d.topDownloads.length ? h('table', {},
          h('tr', {}, ['', 'Photo', 'Downloads', 'IPs'].map(x => h('th', { text: x }))),
          d.topDownloads.map(p => h('tr', {}, h('td', {}, h('img', { src: `/img/${p.id}/thumb`, alt: '', class: 'tiny' })), h('td', {}, photoLink(p, true)), h('td', { text: p.downloads }), h('td', { text: p.visitors })))) : h('p', { class: 'muted', text: 'No downloads yet.' }))),
      h('div', { class: 'two' },
        h('div', { class: 'panel' }, h('h3', { text: 'Countries' }), d.countries.length ? h('table', {}, h('tr', {}, ['Country', 'IPs', 'Events'].map(x => h('th', { text: x }))),
          d.countries.map(c => h('tr', {}, h('td', { text: c.country }), h('td', { text: c.visitors }), h('td', { text: c.events })))) : h('p', { class: 'muted', text: 'Country is only known while Cloudflare proxies the site.' })),
        h('div', { class: 'panel' }, h('h3', { text: 'What was downloaded' }), d.downloadsBy.length ? h('table', {}, h('tr', {}, ['Type', 'Count'].map(x => h('th', { text: x }))),
          d.downloadsBy.map(x => h('tr', {}, h('td', { text: x.detail || '-' }), h('td', { text: x.count })))) : h('p', { class: 'muted', text: 'No downloads yet.' }))),
      activityPanel(),
      backupPanel());
  };

  const uaLabel = (ua) => {
    if (!ua) return 'Unknown browser';
    const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /curl|wget|python|bot|crawl|spider/i.test(ua) ? 'Bot' : 'Browser';
    const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /CrOS/.test(ua) ? 'Chromebook' : /Linux/.test(ua) ? 'Linux' : '';
    return os ? `${browser} on ${os}` : browser;
  };
  const ago = (iso) => { const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };
  const visitorHref = (key) => '/admin/stats?visitor=' + encodeURIComponent(key) + '&group=' + state.group + '&days=' + state.days + (state.gallery ? '&gallery=' + state.gallery : '');

  const loadVisitors = async () => {
    document.title = 'Statistics by visitor - ' + site.title;
    const p = q(); p.set('sort', state.sort); p.set('group', state.group); p.set('take', 100);
    const r = await api('/api/admin/stats/visitors?' + p);
    if (!r.ok) { body.replaceChildren(h('p', { class: 'err', text: 'Could not load visitors.' })); return; }
    whoTabs(r.data);
    const sortSel = h('select', {}, [['recent', 'Most recent'], ['events', 'Most active'], ['photos', 'Most photo views'], ['downloads', 'Most downloads']].map(([v, t]) => h('option', { value: v, text: t, selected: v === state.sort })));
    sortSel.onchange = () => { state.sort = sortSel.value; load(); };
    const groupSel = h('select', {}, [['cookie', 'Visitor (cookie, else IP + browser)'], ['browser', 'IP + browser'], ['ip', 'IP address only']].map(([v, t]) => h('option', { value: v, text: t, selected: v === state.group })));
    groupSel.onchange = () => { state.group = groupSel.value; load(); };
    const rows = r.data.items;
    body.replaceChildren(h('div', { class: 'panel' },
      h('div', { class: 'row' }, h('h3', { text: `${r.data.total} visitors` }), h('span', { class: 'grow' }), h('label', {}, 'Group by ', groupSel), sortSel),
      h('p', { class: 'muted', text: state.group === 'cookie' ? 'Each browser gets an anonymous id cookie, so people sharing an IP address are told apart. Older records without a cookie are grouped by IP + browser.' : state.group === 'browser' ? 'Same IP address, different browsers or devices are shown as different visitors.' : 'Everything from one IP address is one visitor.' }),
      rows.length ? h('div', { class: 'scroll' }, h('table', {},
        h('tr', {}, ['Visitor', 'Country', 'Last seen', 'First seen', 'Events', 'Photo views', 'Downloads', 'Galleries'].map(x => h('th', { text: x }))),
        rows.map(v => h('tr', {}, h('td', {}, h('a', { href: visitorHref(v.key), text: state.group === 'ip' ? v.ip : uaLabel(v.userAgent) + (v.isBot ? ' (bot)' : '') }), h('div', { class: 'muted', title: v.userAgent, text: v.ips.join(', ') + (v.ipCount > v.ips.length ? ` +${v.ipCount - v.ips.length}` : '') + (state.group === 'ip' && v.browserCount > 1 ? ` \u00B7 ${v.browserCount} browsers` : '') + (state.group === 'cookie' && !v.cookie ? ' \u00B7 no cookie' : '') })), h('td', { text: v.country || '-' }),
          h('td', { text: ago(v.last), title: new Date(v.last).toLocaleString() }), h('td', { text: new Date(v.first).toLocaleDateString() }),
          h('td', { text: v.events }), h('td', { text: v.photoViews }), h('td', { text: v.downloads }),
          h('td', { text: v.galleries.join(', ') }))))) : h('p', { class: 'muted', text: 'No visitors in this period.' })));
  };

  const loadVisitor = async () => {
    tabs.replaceChildren();
    document.title = 'Visitor ' + state.ip.replace(/^[a-z]+:/, '').split('|')[0] + ' - ' + site.title;
    const p = new URLSearchParams({ key: state.ip, group: state.group, days: state.days }); if (state.gallery) p.set('gallery', state.gallery);
    const r = await api('/api/admin/stats/visitor?' + p);
    const back = h('button', { text: '\u2190 All visitors', onclick: () => { state.ip = ''; state.view = 'visitors'; load(); } });
    if (!r.ok) { body.replaceChildren(back, h('p', { class: 'muted', text: 'No activity from this IP address in the selected period.' })); return; }
    const d = r.data, s = d.summary;
    const tile = (n, label) => h('div', { class: 'tile' }, h('div', { class: 'tile-n', text: String(n) }), h('div', { class: 'muted', text: label }));
    const when = (a, b) => { const x = new Date(a), y = new Date(b); const day = x.toLocaleDateString() === y.toLocaleDateString(); return `${x.toLocaleString()} \u2013 ${day ? y.toLocaleTimeString() : y.toLocaleString()}`; };
    body.replaceChildren(
      h('div', { class: 'toolbar' }, back, h('h2', { text: uaLabel(d.browsers[0] && d.browsers[0].userAgent) + ' \u00B7 ' + s.ip }), s.isBot ? h('span', { class: 'chip warn', text: 'bot / crawler' }) : null, s.country ? h('span', { class: 'chip', text: s.country }) : null, h('span', { class: 'muted', text: `First seen ${new Date(s.first).toLocaleString()} \u00B7 last seen ${new Date(s.last).toLocaleString()}` })),
      d.neighbours.length ? h('div', { class: 'panel' }, h('h3', { text: 'Others on the same IP address' }), h('p', { class: 'muted', text: 'Other visitors seen from the same address, for example the rest of the household.' }),
        h('table', {}, h('tr', {}, ['Visitor', 'IP', 'Events', 'Last seen'].map(x => h('th', { text: x }))), d.neighbours.map(n => h('tr', {}, h('td', {}, h('a', { href: visitorHref(n.key), text: uaLabel(n.userAgent) + (n.cookie ? '' : ' (no cookie)') })), h('td', { text: n.ip }), h('td', { text: n.events }), h('td', { text: new Date(n.last).toLocaleString() }))))) : '',
      h('div', { class: 'tiles' }, tile(s.events, 'Events'), tile(s.galleryViews, 'Gallery views'), tile(s.photoViews, 'Photo views'), tile(s.downloads, 'Photo downloads'), tile(s.zips, 'ZIP downloads'), tile(s.unlockFails, 'Wrong passwords'), tile(s.uploads, 'Uploads')),
      h('div', { class: 'panel' }, h('h3', { text: `Visits (${d.sessions.length}${d.sessions.length === 30 ? '+' : ''})` }),
        h('p', { class: 'muted', text: 'A new visit starts after 30 minutes without activity.' }),
        d.sessions.map(v => h('div', { class: 'session' },
          h('div', { class: 'session-head' }, h('b', { text: when(v.start, v.end) }), h('span', { class: 'muted', text: ` \u00B7 ${v.events} events \u00B7 ${v.photoViews} photo views \u00B7 ${v.downloads} downloads` })),
          h('div', { class: 'muted', text: v.galleries.length ? 'Galleries: ' + v.galleries.join(', ') : '' }),
          v.photoIds.length ? h('div', { class: 'thumbs' }, v.photoIds.map(id => h('img', { src: `/img/${id}/thumb`, alt: '', class: 'tiny', loading: 'lazy' }))) : null))),
      h('div', { class: 'two' },
        h('div', { class: 'panel' }, h('h3', { text: 'Galleries visited' }), d.galleries.length ? h('table', {},
          h('tr', {}, ['Gallery', 'Views', 'Photo views', 'Downloads', 'Last'].map(x => h('th', { text: x }))),
          d.galleries.map(g => h('tr', {}, h('td', { text: g.title }), h('td', { text: g.views }), h('td', { text: g.photoViews }), h('td', { text: g.downloads }), h('td', { text: new Date(g.last).toLocaleString() })))) : h('p', { class: 'muted', text: 'None.' })),
        h('div', { class: 'panel' }, h('h3', { text: 'Browsers and IP addresses' }), h('table', {}, h('tr', {}, ['Browser', 'Events'].map(x => h('th', { text: x }))),
          d.browsers.map(b => h('tr', {}, h('td', { class: 'ua2', text: b.userAgent || '(none)' }), h('td', { text: b.events })))),
          h('table', {}, h('tr', {}, ['IP address', 'Events', 'Last'].map(x => h('th', { text: x }))),
          d.ips.map(i => h('tr', {}, h('td', { text: i.ip + (i.country ? ' (' + i.country + ')' : '') }), h('td', { text: i.events }), h('td', { text: new Date(i.last).toLocaleString() })))))),
      h('div', { class: 'panel' }, h('h3', { text: `Photos looked at (${d.photos.length})` }), d.photos.length ? h('div', { class: 'photo-cards' }, d.photos.map(ph =>
        h('div', { class: 'photo-card' }, h('img', { src: `/img/${ph.id}/thumb`, alt: ph.name, loading: 'lazy' }),
          h('div', { class: 'pc-name', text: ph.name, title: ph.name }),
          h('div', { class: 'muted', text: ph.gallery }),
          h('div', { class: 'muted', text: `${ph.views} view${ph.views === 1 ? '' : 's'}${ph.downloads ? ` \u00B7 ${ph.downloads} download${ph.downloads === 1 ? '' : 's'} (${ph.downloaded.join(', ')})` : ''}` })))) : h('p', { class: 'muted', text: 'No photo views.' })),
      h('details', { class: 'section' }, h('summary', {}, h('span', { class: 'section-title', text: 'Full timeline' }), h('span', { class: 'muted', text: `latest ${d.timeline.length} events` })),
        h('div', { class: 'section-body scroll' }, h('table', {}, h('tr', {}, ['Time', 'Action', 'Gallery', 'Photo / detail'].map(x => h('th', { text: x }))),
          d.timeline.map(e => h('tr', {}, h('td', { text: new Date(e.time).toLocaleString() }), h('td', { text: kindLabels[e.kind] || e.kind }), h('td', { text: e.gallery }), h('td', { text: [e.photo, e.detail].filter(Boolean).join(' - ') })))))));
  };

  const backupPanel = () => {
    const box = h('div', { class: 'panel' });
    const load = async () => {
      const r = await api('/api/admin/backups');
      const title = h('h3', { text: 'Database backups' });
      if (!r.ok) { box.replaceChildren(title, h('p', { class: 'err', text: 'Could not load the backup list.' })); return; }
      const b = r.data;
      const newest = b.snapshots[0];
      const stale = newest && (Date.now() - new Date(newest.time).getTime()) > b.everyHours * 1.5 * 3600000;
      const msg = h('span', { class: 'muted' });
      const btn = h('button', { text: 'Back up now' });
      btn.addEventListener('click', async () => {
        btn.disabled = true; msg.textContent = 'Working...';
        const x = await api('/api/admin/backups/run', { method: 'POST' });
        if (x.ok) load(); else { btn.disabled = false; msg.textContent = typeof x.data === 'object' && x.data ? x.data.detail || 'Backup failed.' : 'Backup failed.'; }
      });
      const summary = !b.enabled ? 'Automatic backups are off (BACKUP_HOURS=0).'
        : !newest ? 'No backup has been made yet. The first one is taken a few minutes after the app starts.'
        : `Last backup ${ago(newest.time)} (${fmtBytes(newest.bytes)}). A snapshot is taken every ${b.everyHours} h; the last ${b.keepDaily} days and ${b.keepWeekly} older weeks are kept.`;
      const done = (x, what) => { if (x.ok) { alert(`${what} The previous state was saved as ${x.data.safetyCopy}. The page will reload.`); location.reload(); } else { msg.textContent = typeof x.data === 'object' && x.data ? x.data.detail || 'Restore failed.' : 'Restore failed.'; } };
      const restore = async (x) => {
        if (!confirm(`Restore the backup from ${new Date(x.time).toLocaleString()}?\n\nGalleries, settings, likes and statistics go back to how they were then. Anything changed since is replaced, but the current state is saved first so this can be undone.`)) return;
        msg.textContent = 'Restoring...';
        done(await api('/api/admin/backups/restore', { method: 'POST', body: { name: x.name } }), 'Restored.');
      };
      const rows = (list) => list.map(x => h('tr', {}, h('td', { text: new Date(x.time).toLocaleString() }), h('td', { text: fmtBytes(x.bytes) }),
        h('td', {}, h('a', { href: `/api/admin/backups/${encodeURIComponent(x.name)}/download`, download: x.name, text: 'Download' }), ' ',
          h('button', { text: 'Restore', onclick: () => restore(x) }))));
      const head = h('tr', {}, ['Taken', 'Size', ''].map(x => h('th', { text: x })));
      const pick = h('input', { type: 'file', accept: '.db', class: 'hidden' });
      pick.addEventListener('change', async () => {
        const f = pick.files[0]; if (!f) return;
        if (!confirm(`Restore from the file "${f.name}"?\n\nEverything in the gallery is replaced by what is in this file. The current state is saved first so this can be undone.`)) { pick.value = ''; return; }
        msg.textContent = 'Uploading and restoring...';
        const res = await fetch('/api/admin/backups/restore-upload', { method: 'POST', headers: { 'X-Requested-With': 'pg', 'Content-Type': 'application/octet-stream' }, body: f });
        let data = null; try { data = await res.json(); } catch { }
        done({ ok: res.ok, data }, 'Restored.');
      });
      box.replaceChildren(title,
        h('p', { class: stale || b.lastError ? 'err' : 'muted', text: b.lastError ? `The last attempt failed: ${b.lastError}` : summary }),
        h('p', { class: b.copyError ? 'err' : 'muted', text: b.copyError ? `Copying to ${b.copyDir} failed: ${b.copyError}` : b.copyDir ? `Every backup is also copied to ${b.copyDir}.` : 'To keep a copy off this server, download one below, or set BACKUP_COPY_DIR to another disk or share.' }),
        b.snapshots.length ? h('table', {}, head, rows(b.snapshots)) : null,
        b.safety.length ? h('details', {}, h('summary', { text: `Saved before a restore (${b.safety.length})` }), h('table', {}, head.cloneNode(true), rows(b.safety))) : null,
        h('p', {}, btn, ' ', h('button', { text: 'Restore from a file...', onclick: () => pick.click() }), pick, ' ', msg));
    };
    box.append(h('h3', { text: 'Database backups' }), h('p', { class: 'muted', text: 'Loading...' }));
    load();
    return box;
  };
  const activityPanel = () => {
    const box = h('div', { class: 'panel' }, h('h3', { text: 'Recent activity' }));
    const kindSel = h('select', {}, [h('option', { value: '', text: 'All actions' }), ...Object.entries(kindLabels).map(([v, t]) => h('option', { value: v, text: t, selected: v === state.kind }))]);
    const table = h('table', {});
    const more = h('button', { text: 'Load more' });
    const info = h('span', { class: 'muted' });
    let skip = 0;
    const fetchPage = async (reset) => {
      if (reset) { skip = 0; table.replaceChildren(h('tr', {}, ['Time', 'IP address', 'Country', 'Action', 'Gallery', 'Photo / detail', 'Browser'].map(x => h('th', { text: x })))); }
      const p = q(); p.set('skip', skip); p.set('take', 50); if (state.kind) p.set('kind', state.kind);
      const r = await api('/api/admin/stats/activity?' + p);
      if (!r.ok) return;
      for (const it of r.data.items) {
        table.append(h('tr', {}, h('td', { text: new Date(it.time).toLocaleString() }), h('td', {}, it.ip ? h('a', { href: '/admin/stats?visitor=' + encodeURIComponent(it.visitorId ? 'c:' + it.visitorId : 'ip:' + it.ip) + '&group=' + (it.visitorId ? 'cookie' : 'ip') + '&days=' + state.days, text: it.ip }) : '-'), h('td', { text: it.country || '-' }),
          h('td', { text: kindLabels[it.kind] || it.kind }), h('td', { text: it.gallery }), h('td', { text: [it.photo, it.detail].filter(Boolean).join(' - ') }),
          h('td', { class: 'ua', title: it.userAgent, text: (it.isBot ? '[bot] ' : '') + it.userAgent })));
      }
      skip += r.data.items.length;
      info.textContent = `Showing ${Math.min(skip, r.data.total)} of ${r.data.total}`;
      more.style.display = skip < r.data.total ? '' : 'none';
    };
    kindSel.onchange = () => { state.kind = kindSel.value; fetchPage(true); };
    more.onclick = () => fetchPage(false);
    box.append(h('div', { class: 'row' }, kindSel, info), h('div', { class: 'scroll' }, table), more);
    fetchPage(true);
    return box;
  };

  rangeSel.onchange = () => { state.days = Number(rangeSel.value); load(); };
  galSel.onchange = () => { state.gallery = galSel.value; load(); };
  app.append(h('div', { class: 'toolbar' }, h('h1', { text: 'Statistics' }), h('span', { class: 'grow' }), rangeSel, galSel, h('a', { class: 'btn', href: '/admin/settings/visitor-stats', text: 'Tracking settings' })),
    viewTabs, tabs, body);
  load();
}

// ---------- boot ----------
(async function boot() {
  try { const r = await api('/api/site'); if (r.ok) site = r.data; } catch { }
  try { const r = await api('/api/me'); if (r.ok) me = r.data; } catch { }
  try { const r = await api('/api/license'); if (r.ok) license = r.data; } catch { }
  if (new URLSearchParams(location.search).get('signin') === 'failed') { signinFailed = true; history.replaceState(null, '', location.pathname); }
  const qp = new URLSearchParams(location.search);
  if (qp.has('unfollowed')) toast('You no longer follow that player. No more emails about them.');
  if (qp.has('subscribed') || qp.has('unsubscribed')) {
    toast(qp.has('unsubscribed') ? 'You have been unsubscribed.' : qp.get('subscribed') === '1' ? 'Subscribed. You will get emails about new galleries and photos.' : 'That link is not valid.');
    history.replaceState(null, '', location.pathname);
  }
  syncAccountTheme();
  applyTheme();
  renderHeader();
  renderFooter();
  route();
})();
