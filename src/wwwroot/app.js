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
// A list's own rows, without the help notes that may sit between them while help is on.
const kids = (el) => [...el.children].filter(c => !c.classList.contains('help-note'));
function sibling(el, dir) { let s = el; do s = dir < 0 ? s.previousElementSibling : s.nextElementSibling; while (s && s.classList.contains('help-note')); return s; }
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
function setTeamLook(look) { pageTeam = look && (look.logo || look.main || look.second || look.style) ? look : null; paintStyles(); paintLook(); }
// ---------- page looks ----------
// On top of the theme, the site, the team and the gallery can each have a page look (Settings, Site and appearance; the
// team's card on the Teams page; a gallery's Look section): colours, a background picture, fonts, corners, photo spacing,
// and custom CSS. Each is its own stylesheet from this site, loaded in that order so the gallery's wins. The admin pages
// never wear them (a broken custom CSS can always be fixed there), and ?nostyle on any address turns them off.
let pageStyle = null, pageStyleSlug = null;   // the gallery's own look, on a gallery page
const stylePreview = (() => { const v = new URLSearchParams(location.search).get('stylePreview'); return /^(site|team:\d+|gallery:\d+)$/.test(v || '') ? v : null; })();
let previewTick = 0, previewAccent = null;
const styleLevels = ['site', 'team', 'gallery'];
const styleOff = () => location.pathname.split('/')[1] === 'admin' || new URLSearchParams(location.search).has('nostyle');
function setPageStyle(ref, slug) { pageStyle = ref || null; pageStyleSlug = ref ? slug : null; paintStyles(); paintLook(); }
function paintStyles() {
  const want = new Map();
  if (!styleOff()) {
    if (site.style) want.set('site', `/style/site.css?v=${site.style.v}`);
    const ts = pageTeam && pageTeam.style;
    if (ts) want.set('team', `/style/team/${ts.id}.css?v=${ts.v}`);
    if (pageStyle && pageStyleSlug) want.set('gallery', `/style/gallery/${encodeURIComponent(pageStyleSlug)}.css?v=${pageStyle.v}`);
  }
  // the editor's preview frame: the look being edited stands in for its saved layer (or is added, when it had none)
  if (stylePreview) { const [scope, id] = stylePreview.split(':'); want.set(scope, `/style/preview/${scope}/${id || 0}.css?t=${previewTick}`); }
  const have = new Map([...document.querySelectorAll('link[data-pg-style]')].map(l => [l.dataset.pgStyle, l]));
  for (const [level, l] of have) if (!want.has(level)) l.remove();
  for (const level of styleLevels) {
    const href = want.get(level), old = have.get(level);
    if (!href || (old && old.getAttribute('href') === href)) continue;
    const l = h('link', { rel: 'stylesheet', href, 'data-pg-style': level });
    // a changed layer swaps in once the new one has loaded, so the page never flashes without it
    l.addEventListener('load', () => { if (old) old.remove(); paintLook(); });
    l.addEventListener('error', () => { if (old) old.remove(); });
    const after = styleLevels.slice(styleLevels.indexOf(level) + 1).map(x => document.querySelector(`link[data-pg-style="${x}"]`)).find(Boolean);
    if (after) document.head.insertBefore(l, after); else document.head.append(l);
  }
}
if (stylePreview) window.pgPreviewStyle = (draft) => { previewAccent = (draft && draft.accent) || null; previewTick++; paintStyles(); paintLook(); };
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
  // an accent from a page look: the gallery's beats the team's main colour, which beats the site's
  const styled = !styleOff();
  let siteAccent = styled && site.style ? site.style.accent : null, galleryAccent = styled && pageStyle ? pageStyle.accent : null;
  if (stylePreview === 'site') siteAccent = previewAccent;
  if (stylePreview && stylePreview.startsWith('gallery:')) galleryAccent = previewAccent;
  const accent = galleryAccent || (pageTeam && pageTeam.main) || siteAccent || (look && look.main) || null;
  if ((!look && !accent) || root.getAttribute('data-theme') === 'contrast') return;
  const bg = hexRgb(getComputedStyle(root).getPropertyValue('--bg')) || [255, 255, 255];
  const main = hexRgb(accent), second = hexRgb(look && look.second);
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
  if (r.ok) { site.siteTeam = r.data.siteTeam; site.style = r.data.style; paintStyles(); paintLook(); }
}
// a small round logo (or a dot in the team colour) for chips and cards
// A roster's name for headings: the team and its season, without saying the season twice when the team's name already
// has it ("East Ridge Varsity 26/27", "OCSS Clermont U15 · 26/27").
function rosterLabel(name, season) {
  if (!season) return name;
  return name.toLowerCase().includes(season.toLowerCase()) ? name : `${name} · ${season}`;
}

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
// Re-lays out a gallery in columns when the window is resized past a column-count change (set by the gallery page).
let relayout = null;
addEventListener('resize', () => { if (relayout) relayout(); });
let galleryView = null; // slug of the gallery grid currently rendered, so photo URLs can open/close the viewer without re-rendering
async function route(force = false) {
  dirtyGuard = null;
  closeSheet();
  closeShow();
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
  pageStyle = null; pageStyleSlug = null;
  setTeamLook(null);   // pages without a team of their own wear the site's team look, if one is chosen
  if (parts[0] === 'admin') {
    try { await loadAdmin(); }
    catch { return app.append(h('div', { class: 'center' }, h('h1', { text: 'Admin' }), h('p', { class: 'sub', text: 'The admin pages could not be loaded. Check your connection and reload the page.' }))); }
    if (location.pathname.split('/').filter(Boolean)[0] !== 'admin') return;   // the visitor moved on while it loaded
  }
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
  if (parts[0] === 'how-to') return viewHowTo(app);
  if (parts[0] === 'search') return viewSearch(app);
  if (parts[0] === 'likes') return viewLikes(app);
  if (parts[0] === 'players') return viewMyPlayers(app);
  if (parts[0] === 'faces') return viewFaces(app);
  if (parts[0] === 'player' && parts[1]) return viewPlayerPage(app, decodeURIComponent(parts[1]));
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
  if (href === '/' || /^\/(g|admin|expired|license|privacy|how-to|search|likes|player|players|faces)(\/|$)/.test(href)) {
    e.preventDefault();
    if (dirtyGuard && !dirtyGuard()) return;
    go(href);
  }
});
function go(path) { if (path !== location.pathname) history.pushState(null, '', path); route(); window.scrollTo(0, 0); }

function renderFooter() {
  const f = $('#foot'); if (!f) return;
  const ver = h(me && me.admin ? 'a' : 'span', { href: me && me.admin ? 'https://github.com/Darroll/PhotoGallery/blob/main/CHANGELOG.md' : false, target: me && me.admin ? '_blank' : false, rel: 'noopener', text: `v${site.version || '?'}${site.commit && site.commit !== 'dev' ? ' \u00B7 ' + site.commit : ''}`, title: (site.built ? `Built ${site.built}` : 'Development build') + (me && me.admin ? '. Click for what changed.' : '') });
  const right = h('div', { class: 'foot-info' }, ...[h('a', { class: 'foot-link', href: '/how-to', text: 'How to', title: 'How to find your player, heart photos and save them to your phone' }), ' \u00B7 ', license.enabled ? h('a', { class: 'foot-link', href: '/license', text: license.title || 'License' }) : null, license.enabled ? ' \u00B7 ' : null, site.privacy ? h('a', { class: 'foot-link', href: '/privacy', text: site.privacy }) : null, site.privacy ? ' \u00B7 ' : null, ver].filter(Boolean));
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

// ---------- parent how-to ----------
// A short guide for parents: find your player, heart the good ones, save them to the phone. Linked from the footer and from
// the ? help on the home and gallery pages.
function viewHowTo(app) {
  document.title = 'How to - ' + site.title;
  const step = (n, title, ...lines) => h('section', { class: 'howto-step' },
    h('h2', {}, h('span', { class: 'howto-n', text: String(n) }), title), ...lines.map(l => h('p', { text: l })));
  app.append(h('div', { class: 'license-page howto' },
    h('h1', { text: 'How to use this site' }),
    h('p', { class: 'sub', text: 'Three steps to get the photos of your player onto your phone.' }),
    step(1, 'Find your player\'s photos',
      'Open a game from the home page. Under the title, the Players row has a chip for each number: tap your player\'s to see only her photos. Tap Everyone to see them all again. The site remembers your pick for that game.',
      'Once she is picked, "All photos of #…" opens her own page with every photo of her from every game and season. Send that link to family.'),
    step(2, 'Heart the ones you like',
      'Tap the heart on a photo, in the grid or with the photo open, to keep it as a favorite. ♥ Favorites shows only the photos you hearted in that game, and My likes at the top of the page lists them from every game.',
      'Hearts are kept in this browser, so they show on this phone or computer only.'),
    step(3, 'Save them to your phone',
      'With your player picked, "Save all … photos of #…" saves every photo of her in that game. To choose, tap Select, tap the photos you want, then Save to phone. For one photo, open it, tap Download, then Save to phone.',
      'Your phone\'s share menu opens: on an iPhone pick "Save Images" (or "Save Image"), on Android pick your photo app or "Save to device". A big set goes in batches; tap the button once for each batch.',
      'On a computer, Download gives you the photos as files, or one ZIP file for many.'),
    step(4, 'Still stuck?',
      'Tap the round ? at the top of any page. Every button and section gets a short note saying what it does. Tap ? again to hide the notes.'),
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

// ---------- face search ----------
// A parent picks their child's face once, in photos already tagged with her (by default), and then sees every photo with
// her face that they can already open. The admin decides who may use it and how (Settings, Face search); the server
// enforces every rule, this page only explains them.
async function viewFaces(app) {
  document.title = 'Find my child - ' + site.title;
  app.append(h('h1', { text: 'Find my child' }));
  const r = await api('/api/faces');
  if (!r.ok) return app.append(h('p', { class: 'err', text: r.status === 429 ? 'Too many tries. Wait a minute and reload.' : 'Could not load face search.' }));
  const d = r.data;
  if (d.problem) {
    app.append(h('p', { text: d.message }));
    if (d.problem === 'signin' && me && me.sso) app.append(h('p', {}, h('a', { class: 'btn primary', href: '/auth/login?next=/faces', text: 'Sign in' })));
    if (d.policy) app.append(facePolicy(d.policy, false));
    return;
  }
  if (!d.agreed) {
    const ok = h('input', { type: 'checkbox' });
    const msg = h('span', { class: 'muted', role: 'status' });
    const go = h('button', { class: 'primary', text: 'Agree and continue', disabled: true, onclick: async () => {
      go.disabled = true;
      const res = await api('/api/faces/agree', { method: 'POST', body: { version: d.policy.version } });
      if (!res.ok) { msg.textContent = aiErr(res); go.disabled = false; return; }
      app.replaceChildren(); viewFaces(app);
    } });
    ok.addEventListener('change', () => { go.disabled = !ok.checked; });
    app.append(h('p', { class: 'muted', text: 'Face search finds photos of your child by her face. Please read how it works and what is kept first.' }),
      facePolicy(d.policy, true),
      h('div', { class: 'row' }, h('label', {}, ok, ' I am this child\'s parent or guardian, and I agree to this policy')),
      h('div', { class: 'row' }, go, msg));
    return;
  }
  app.append(h('p', { class: 'muted', text: 'Only photos you can already open on this site are searched. ' + (d.canChange ? '' : 'Once you save her face, only the site owner can change it.') }));
  for (const c of d.children) app.append(faceChild(c, d));
  if (!d.children.length && !d.choices.length && !d.canAddOwn) app.append(h('p', { text: 'There is no child to search for yet. Ask the site owner to set this up.' }));
  if (d.choices.length) {
    const sel = h('select', { 'aria-label': 'Your child' }, d.choices.map(c => h('option', { value: c.playerId, text: c.label })));
    const msg = h('span', { class: 'muted', role: 'status' });
    app.append(h('section', { class: 'likes-group face-add' }, h('h2', { text: d.children.length ? 'Add another child' : 'Who is your child?' }),
      h('p', { class: 'muted', text: `You can search for ${d.maxChildren === 1 ? 'one child' : 'up to ' + d.maxChildren + ' children'}.` + (d.canChange ? '' : ' Pick carefully: only the site owner can change it later.') }),
      h('div', { class: 'row' }, sel, h('button', { class: 'primary', text: 'This is my child', onclick: async () => {
        const res = await api('/api/faces/children', { method: 'POST', body: { playerId: Number(sel.value) } });
        if (!res.ok) { msg.textContent = aiErr(res); return; }
        app.replaceChildren(); viewFaces(app);
      } }), msg)));
  }
  if (d.canAddOwn) {
    const name = h('input', { type: 'text', maxlength: 40, placeholder: 'My daughter', 'aria-label': 'What to call her' });
    const msg = h('span', { class: 'muted', role: 'status' });
    app.append(h('section', { class: 'likes-group face-add' }, h('h2', { text: d.children.length ? 'Add another child' : 'Add your child' }),
      h('div', { class: 'row' }, name, h('button', { class: 'primary', text: 'Add', onclick: async () => {
        const res = await api('/api/faces/children', { method: 'POST', body: { label: name.value } });
        if (!res.ok) { msg.textContent = aiErr(res); return; }
        app.replaceChildren(); viewFaces(app);
      } }), msg)));
  }
  app.append(facePolicy(d.policy, false));
}

function facePolicy(p, open) {
  return h('details', { class: 'face-policy', open: open || false, 'data-remember': 'off' }, h('summary', { text: p.title }), h('div', { class: 'license-text', text: p.text }));
}

// One child: pick her face if it is not picked yet, else her photos.
function faceChild(c, d) {
  const box = h('section', { class: 'likes-group face-child' });
  const redraw = (nc) => { Object.assign(c, nc || {}); box.replaceChildren(...faceChildBody(c, d, redraw)); };
  redraw();
  return box;
}

function faceChildBody(c, d, redraw) {
  const head = h('div', { class: 'row likes-head' }, h('h2', { text: c.label }), h('span', { class: 'grow' }),
    d.canChange && c.picks ? h('button', { text: 'Pick her face again', onclick: () => { c.repick = true; redraw(); } }) : null,
    d.canChange ? h('button', { class: 'danger', text: 'Remove', onclick: async () => {
      if (!confirm(`Stop searching for ${c.label}? Her picked face is deleted.`)) return;
      const res = await api('/api/faces/children/' + c.id, { method: 'DELETE' });
      if (!res.ok) { toast(aiErr(res)); return; }
      const app = $('#app'); app.replaceChildren(); viewFaces(app);
    } }) : null);
  if (!c.picks || c.repick) return [head, facePicker(c, d, redraw)];
  const out = h('div', {}, h('p', { class: 'muted', text: 'Looking for her photos…' }));
  api(`/api/faces/children/${c.id}/photos`).then(res => {
    if (!res.ok) { out.replaceChildren(h('p', { class: 'err', text: aiErr(res) })); return; }
    const r = res.data;
    out.replaceChildren(
      h('p', { class: 'muted', text: r.count ? `${plural(r.count, 'photo')} with her face, in ${r.galleries.length === 1 ? '1 gallery' : r.galleries.length + ' galleries'}.` : 'No photos with her face yet.' }),
      r.scanning ? h('p', { class: 'muted', text: 'Some photos are still being looked at. Check back later for more.' }) : null,
      h('p', { class: 'muted face-note', text: 'Face search can miss photos, and now and then shows another child. Tap a photo to open it in its gallery.' }),
      ...r.galleries.map(g => h('section', { class: 'pp-game' },
        h('div', { class: 'row likes-head' }, h('h3', {}, h('a', { href: '/g/' + encodeURIComponent(g.slug), text: g.title })), h('span', { class: 'grow' }), h('span', { class: 'muted', text: plural(g.photos.length, 'photo') })),
        eventLine(g) ? h('p', { class: 'muted pp-when', text: eventLine(g) }) : null,
        h('div', { class: 'likes-grid pp-grid' }, g.photos.map(p =>
          h('a', { class: 'like-ph', href: `/g/${encodeURIComponent(g.slug)}/p/${p.id}`, title: p.name },
            h('img', { src: `/img/${p.id}/thumb`, alt: p.name, loading: 'lazy' })))))));
  });
  return [head, out];
}

// Photos to pick her face in. Tapping a face marks it as hers (one face per photo); several from different photos match better.
function facePicker(c, d, redraw) {
  const chosen = new Map();   // photo id -> face id
  const wrap = h('div', { class: 'face-picker' });
  const grid = h('div', { class: 'face-grid' });
  const count = h('span', { class: 'muted', role: 'status' });
  const save = h('button', { class: 'primary', text: 'Save her face', disabled: true });
  const more = h('button', { text: 'More photos', hidden: true });
  const hint = h('span');
  let before = null;
  const sync = () => {
    save.disabled = chosen.size === 0;
    count.textContent = chosen.size ? `${plural(chosen.size, 'photo')} picked (up to ${d.maxPicks})` : 'Tap her face in one or more photos.';
  };
  const load = async () => {
    more.hidden = true;
    const res = await api(`/api/faces/children/${c.id}/pick` + (before ? '?before=' + before : ''));
    if (!res.ok) { grid.append(h('p', { class: 'err', text: aiErr(res) })); return; }
    const r = res.data;
    hint.textContent = r.tagged ? 'These are photos already tagged with her. ' : '';
    if (!r.photos.length && !before) {
      grid.append(h('p', { text: r.tagged ? 'There are no tagged photos of her with a face to pick yet.' : 'There are no photos with faces to pick from yet.' }),
        r.scanning ? h('p', { class: 'muted', text: 'Photos are still being looked at for faces. Check back later.' }) : null);
      return;
    }
    for (const p of r.photos) {
      const fig = h('div', { class: 'face-photo' }, h('img', { src: `/img/${p.id}/view`, alt: p.name, loading: 'lazy' }));
      fig.style.aspectRatio = `${p.w || 3} / ${p.h || 2}`;   // set through the style object: the site's CSP blocks style attributes
      for (const f of p.faces || []) {
        const b = h('button', { type: 'button', class: 'face-box', 'aria-label': 'This is her', title: 'This is her' });
        Object.assign(b.style, { left: f.x * 100 + '%', top: f.y * 100 + '%', width: f.w * 100 + '%', height: f.h * 100 + '%' });
        b.addEventListener('click', () => {
          if (chosen.get(p.id) === f.id) chosen.delete(p.id);
          else if (chosen.size >= d.maxPicks && !chosen.has(p.id)) { toast(`Pick up to ${d.maxPicks} faces.`); return; }
          else chosen.set(p.id, f.id);
          for (const x of fig.querySelectorAll('.face-box')) x.classList.toggle('on', x === b && chosen.get(p.id) === f.id);
          sync();
        });
        fig.append(b);
      }
      grid.append(h('figure', { class: 'face-fig' }, fig, h('figcaption', { class: 'muted', text: p.gallery })));
    }
    before = r.more; more.hidden = !r.more;
  };
  more.addEventListener('click', load);
  save.addEventListener('click', async () => {
    if (!d.canChange && !confirm('Save these as her face? Only the site owner can change it afterwards.')) return;
    save.disabled = true;
    const res = await api(`/api/faces/children/${c.id}/pick`, { method: 'POST', body: { faceIds: [...chosen.values()] } });
    if (!res.ok) { toast(aiErr(res)); save.disabled = false; return; }
    redraw({ ...res.data, repick: false });
  });
  wrap.append(h('p', {}, c.picks && c.repick ? 'Pick her face again. ' : 'First, show us her face. ',
      hint, 'Tap the box around her face. Picking her in a few different photos finds more.'),
    grid, h('div', { class: 'row' }, more), h('div', { class: 'row face-save' }, save, count));
  sync(); load();
  return wrap;
}

// ---------- a player's photo page ----------
// Every photo of one girl in the site's public galleries, all her games and seasons, newest first. Anyone with the link can
// open it, so a parent can send it to grandparents. Tapping a photo opens it in its gallery, filtered to her.
const playerPages = new Map();   // gallery slug + tag -> her page link (or null), so the chip asks once
function playerPageLink(c) {
  const key = G.slug + '|' + c.tag.toLowerCase();
  const slot = h('span', { class: 'player-page-slot' });
  const draw = (d) => slot.replaceChildren(...(d ? [h('a', { class: 'btn player-page', href: d.path, title: `Every photo of ${c.label} in every game, to see or share`, text: `All ${d.count} photos of ${c.label} →` })] : []));
  if (playerPages.has(key)) draw(playerPages.get(key));
  else api(`/api/g/${encodeURIComponent(G.slug)}/player-page?tag=${encodeURIComponent(c.tag)}`).then(r => { playerPages.set(key, r.ok ? r.data : null); draw(playerPages.get(key)); });
  return slot;
}

async function viewPlayerPage(app, token) {
  const r = await api('/api/player/' + encodeURIComponent(token));
  if (!r.ok) {
    document.title = 'Page unavailable - ' + site.title;
    return app.append(h('div', { class: 'center' }, h('h1', { text: 'Page unavailable' }),
      h('p', { class: 'sub', text: r.status === 404 ? 'This player page was turned off, or its link was changed. Ask for a new link.' : 'Could not load this page. Check your connection and try again.' }),
      h('p', {}, h('a', { class: 'btn', href: '/', text: 'See all galleries' }))));
  }
  const d = r.data;
  setTeamLook(d.team);
  document.title = `Photos of ${d.label} - ${site.title}`;
  const copy = async () => { try { await navigator.clipboard.writeText(d.url); toast('Copied the link'); } catch { prompt('Copy this', d.url); } };
  const share = async () => {
    if (navigator.share) { try { await navigator.share({ title: `Photos of ${d.label}`, text: `Photos of ${d.label}`, url: d.url }); } catch { } }
    else copy();
  };
  const places = d.places.map(p => [`#${p.number}`, p.team, p.season ? `(${p.season})` : ''].filter(Boolean).join(' ')).join(' · ');
  const games = d.seasons.reduce((n, s) => n + s.games.length, 0);
  app.append(h('div', { class: 'pp-head' },
    h('h1', { text: `Photos of ${d.label}` }),
    places ? h('p', { class: 'muted pp-places', text: places }) : null,
    h('p', { class: 'muted', text: d.count ? `${plural(d.count, 'photo')} from ${plural(games, 'game')}` : 'No photos yet.' }),
    h('div', { class: 'row pp-actions' },
      h('button', { class: 'primary', text: navigator.share ? 'Share this page' : 'Copy link', onclick: share }),
      navigator.share ? h('button', { text: 'Copy link', onclick: copy }) : null),
    h('p', { class: 'muted pp-note', text: 'Anyone with this link can see these photos. Tap a game to save or download its photos.' })));
  if (!d.count) return;

  // season chips when there is more than one season; picking one shows only that season
  const body = h('div');
  let only = null;
  const seasonBar = d.seasons.length > 1 ? h('div', { class: 'player-bar', role: 'group', 'aria-label': 'Show one season' }) : null;
  const drawBar = () => seasonBar && seasonBar.replaceChildren(
    h('button', { class: 'player-chip' + (only == null ? ' on' : ''), 'aria-pressed': only == null ? 'true' : 'false', text: 'All seasons', onclick: () => { only = null; draw(); } }),
    ...d.seasons.map(s => h('button', { class: 'player-chip' + (only === s.season ? ' on' : ''), 'aria-pressed': only === s.season ? 'true' : 'false',
      text: `${s.season || 'Other'} (${s.count})`, onclick: () => { only = only === s.season ? null : s.season; draw(); } })));
  const draw = () => {
    drawBar();
    body.replaceChildren(...d.seasons.filter(s => only == null || s.season === only).map(s => h('section', { class: 'pp-season' },
      d.seasons.length > 1 || s.season ? h('h2', { class: 'pp-season-title', text: s.season || 'Other games' }) : null,
      ...s.games.map(g => {
        const base = `/g/${encodeURIComponent(g.slug)}`, q = '?player=' + encodeURIComponent(g.player);
        return h('section', { class: 'likes-group pp-game' },
          h('div', { class: 'row likes-head' },
            h('h3', {}, h('a', { href: base + q, text: g.title })), h('span', { class: 'grow' }),
            h('a', { class: 'btn pp-open', href: base + q, title: `Open ${g.title} showing only ${d.label}, to save or download`, text: `${plural(g.photos.length, 'photo')} →` })),
          gameLine(g.game, 'player'),
          eventLine(g) ? h('p', { class: 'muted pp-when', text: eventLine(g) + (d.places.length > 1 ? ` · #${g.number} ${g.team}` : '') }) : null,
          h('div', { class: 'likes-grid pp-grid' }, g.photos.map(p =>
            h('a', { class: 'like-ph', href: `${base}/p/${p.id}${q}`, title: p.name },
              h('img', { src: `/img/${p.id}/thumb`, alt: p.name, loading: 'lazy' })))));
      }))));
  };
  draw();
  app.append(seasonBar, body);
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
      m.faces ? h('a', { href: '/faces', text: '☺ Find my child' }) : null,
      m.admin || !m.sso ? h('a', { href: '/admin', text: 'Admin' }) : null,
      m.sso && m.signedIn ? h('span', { class: 'who', text: m.name || 'Signed in' }) : null,
      m.sso ? (m.signedIn ? h('a', { href: '/auth/logout', text: 'Sign out' }) : h('a', { href: '/auth/login?next=' + next, text: 'Sign in' })) : null,
      helpButton(),
      themePicker()));
  paintLook();
}

// ---------- help ----------
// The round ? turns on notes under every page, section, setting and button that say what it does (like Unraid's help).
// The texts and the code that places them are in help.js, fetched only when help is turned on. Remembered in this browser.
const helpKey = 'pg-help';
let helpScript = null;
const helpOn = () => { try { return localStorage.getItem(helpKey) === '1'; } catch { return false; } };
function helpButton(cls) {
  const on = helpOn();
  return h('button', { type: 'button', class: 'help-toggle' + (cls ? ' ' + cls : '') + (on ? ' on' : ''), text: '?', 'aria-label': 'Help', 'aria-pressed': on ? 'true' : 'false',
    title: on ? 'Hide the help notes' : 'Show help: what each page, section and button does', onclick: () => setHelp(!helpOn()) });
}
function loadHelp() {
  return helpScript ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = '/help.js' + (assetVersion ? '?v=' + encodeURIComponent(assetVersion) : '');
    s.onload = resolve;
    s.onerror = () => { helpScript = null; s.remove(); reject(new Error('help.js did not load')); };
    document.head.append(s);
  });
}
async function setHelp(on) {
  try { if (on) localStorage.setItem(helpKey, '1'); else localStorage.removeItem(helpKey); } catch { }
  document.documentElement.classList.toggle('help-on', on);
  for (const b of document.querySelectorAll('.help-toggle')) {
    b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.title = on ? 'Hide the help notes' : 'Show help: what each page, section and button does';
  }
  if (!on) { if (window.pgHelp) window.pgHelp.stop(); return; }
  try { await loadHelp(); } catch { toast('The help could not be loaded. Check your connection and try again.'); return; }
  if (helpOn()) window.pgHelp.start();
}

// On gallery cards the game, the date and the location each get their own line.
const eventLines = (g) => [gameLine(g.game, 'card'), ...eventParts(g).map(t => h('span', { class: 'muted', text: t }))];
// The game a gallery or section is of: "vs Lakeside United", the result as a badge ("Won 3–1") and a note ("League"). Null without one.
function gameLine(game, where) {
  if (!game) return null;
  const kind = !game.result ? '' : game.us > game.them ? ' won' : game.us < game.them ? ' lost' : ' tied';
  return h(where === 'card' ? 'span' : 'p', { class: 'game-line game-' + where },
    game.opponent ? h('span', { class: 'game-vs', text: 'vs ' + game.opponent }) : null,
    game.result ? h('span', { class: 'game-result' + kind, text: game.result }) : null,
    game.note ? h('span', { class: 'muted game-note', text: game.note }) : null);
}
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
  const soloBar = !teamBar && teams.length === 1 && all.some(g => g.team && g.count) ? h('div', { class: 'player-bar team-bar' }) : null;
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
      ...teams.map(t => h('button', { class: 'player-chip team-chip' + (team && team.id === t.id ? ' on' : ''), 'aria-pressed': team && team.id === t.id ? 'true' : 'false', onclick: () => pickTeam(t) }, teamBadge(t), h('span', { text: t.name }))),
      team && all.some(g => ofTeam(g, team) && g.count) ? h('button', { class: 'primary team-show', text: '▶ Team slideshow', title: `Play the curated photos of every ${team.name} game, full screen`, onclick: () => openTeamShow(team.name) }) : null);
    // with one team showing, each season can play as its own slideshow (the end-of-season party)
    // with a single team on the site there are no team chips, but its slideshows are still offered
    const only = !teamBar && teams.length === 1 ? teams[0] : null;
    if (soloBar) soloBar.replaceChildren(h('button', { class: 'primary team-show', text: '▶ Team slideshow', title: `Play the curated photos of every ${only.name} game, full screen`, onclick: () => openTeamShow(only.name) }));
    const showTeam = team || only;
    // showing one team's galleries dresses the page in that team's logo and colours
    setTeamLook(team);
    const shown = team ? all.filter(g => ofTeam(g, team)) : all;
    // The server sends the galleries grouped by season, newest season first. Inside a season, each roster (a team's season,
    // set under Settings, Teams) gets its own heading, so the high school team and the club team of the same season are not
    // mixed: "East Ridge Varsity 26/27", "OCSS Clermont U15 · 26/27". Galleries without a team are listed under the season
    // alone. With one team picked, the headings are just its seasons. Rosters appear in the home page order.
    const groups = [], byKey = new Map();
    for (const g of shown) {
      const season = g.season || '', t = !team && season && g.team ? g.team : null;   // seasons off: one list
      const k = (t ? key(t.name) : '') + '|' + season.toLowerCase();
      let x = byKey.get(k);
      if (!x) {
        byKey.set(k, x = { season, team: t, label: t ? rosterLabel(t.name, season) : season, key: k, items: [] });
        groups.push(x);
      }
      x.items.push(g);
    }
    // a heading's slideshow plays that roster (or, with one team picked or on the site, that season of the team)
    const groupShow = (x) => {
      const t = x.team || showTeam;
      return t && x.season && x.items.some(g => g.count)
        ? h('button', { type: 'button', class: 'season-show', text: '▶ Slideshow', title: `Play the curated photos of ${rosterLabel(t.name, x.season)}`,
            onclick: (e) => { e.preventDefault(); e.stopPropagation(); openTeamShow(t.name, x.season); } })
        : null;
    };
    if (!shown.length) return list.replaceChildren(h('p', { class: 'muted', text: 'No public galleries for this team yet.' }));
    if (groups.length === 1 && !groups[0].label) return list.replaceChildren(h('div', { class: 'cards' }, shown.map(card)));
    if (groups.length === 1) return list.replaceChildren(h('h2', { class: 'season-head' }, teamBadge(groups[0].team), groups[0].label, groupShow(groups[0])), h('div', { class: 'cards' }, shown.map(card)));
    // the newest season is open (every roster of it); earlier seasons start folded so the newest games are at the top,
    // and each heading stays as the visitor left it
    const current = groups[0].season.toLowerCase();
    list.replaceChildren(...groups.map((x) => {
      return h('details', { class: 'season', open: x.season.toLowerCase() === current, 'data-remember': (x.team ? 'roster:' : 'season:') + x.key },
        h('summary', {}, teamBadge(x.team), h('span', { class: 'season-name', text: x.label || 'Other galleries' }), h('span', { class: 'muted', text: x.items.length === 1 ? '1 gallery' : `${x.items.length} galleries` }), groupShow(x)),
        h('div', { class: 'cards' }, x.items.map(card)));
    }));
  };
  render();
  app.append(teamBar || soloBar, list);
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
  setPageStyle(r.ok && r.data.style ? r.data.style : null, slug);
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
  if (G.game) app.append(gameLine(G.game, 'head'));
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
  const scheduleBtn = G.schedule ? h('a', { class: 'btn footage-link schedule-link', href: G.schedule, target: '_blank', rel: 'noopener noreferrer', title: 'The team\'s game schedule for this season', text: '📅 Season schedule' }) : null;
  if (buttons.length || scheduleBtn) app.append(h('div', { class: 'footage' }, buttons.map(l =>
    h('a', { class: 'btn footage-link', href: l.url, target: '_blank', rel: 'noopener noreferrer', title: l.note || '', text: '▶ ' + l.label })), scheduleBtn));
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
      player ? playerPageLink(player) : null,
      player && G.allowDownload && G.allowZip && n ? h('button', { class: 'primary player-dl',
        text: phoneSaveSupported() ? `Save all ${n} photos of ${player.label}` : `Download all ${n} photos of ${player.label}`,
        onclick: () => phoneSaveSupported()
          ? quickPhoneSave({ player: player.tag, curated: !!G.curatedOnly }, () => openDownloadSheet({ scope: 'player' }))
          : openDownloadSheet({ scope: 'player' }) }) : null);
  };
  const tiles = new Map();

  const countLabel = h('span', { class: 'muted' });
  // The slideshow plays the whole gallery (every section, in order), curated photos only, of the chosen player if there is one.
  const showPhotos = () => {
    const list = approved.filter(p => p.approved && !hideable(p) && (!player || hasTag(p, player.tag)));
    if (!sections.length) return list.map(p => ({ ...p, card: showCard(G) }));
    const at = new Map(sections.map((x, i) => [x.folder.toLowerCase(), i]));
    const ix = (p) => at.has(secKey(p)) ? at.get(secKey(p)) : sections.length;
    return list.map((p, i) => [p, i]).sort((a, b) => ix(a[0]) - ix(b[0]) || a[1] - b[1]).map(([p]) => {
      const sec = sections[ix(p)];
      return { ...p, card: showCard(sec && sec.game ? { ...G, game: sec.game } : G, sec && sections.length > 1 ? sec.title : '') };
    });
  };
  const slideBtn = h('button', { class: 'primary', text: '▶ Slideshow', title: 'Play the curated photos full screen, over and over',
    onclick: () => openShow({ title: G.title, sub: player ? player.label : '', photos: showPhotos() }) });
  const selectBtn = h('button', { text: 'Select', onclick: () => { selectMode = !selectMode; if (!selectMode) sel.clear(); fill(); } });
  const favBtn = G.allowLikes === false ? h('span') : h('button', { onclick: () => { favOnly = !favOnly; fill(); } });
  const curated = h('input', { type: 'checkbox', checked: G.hideRawOnly !== false });
  const curatedText = h('span');
  const rawBtn = h('label', { class: 'switch', title: 'Curated photos are the edited ones. Turn this off to also see unedited RAW frames.' }, curated, curatedText);
  const dlBtn = h('button', { text: 'Download…', onclick: () => openDownloadSheet() });
  // A gallery split into sections (sub folders, e.g. the games of a tournament): each under its own heading, in the admin's order.
  const sections = G.sections || [];
  const secKey = (p) => (p.section || '').toLowerCase();
  const grid = h('div', { class: sections.length ? 'sections' : 'photos' });
  // The gallery's layout (chosen by the admin): rows (justified, the standard), squares, columns (masonry) or big.
  const layout = ['square', 'masonry', 'big'].includes(G.layout) ? G.layout : 'justified';
  const columnar = layout === 'masonry' || layout === 'big';
  const colsFor = () => {
    const w = app.clientWidth || innerWidth;
    return layout === 'big' ? (w < 700 ? 1 : w < 1700 ? 2 : 3) : (w < 600 ? 2 : w < 1000 ? 3 : w < 1500 ? 4 : 5);
  };
  let shownCols = 0;
  // Columns are filled in photo order, each photo going to the shortest column so far (heights are known from the
  // photos' shapes), so reading across the top of the columns follows the gallery order.
  const tileBox = (list, makeTile) => {
    if (!columnar) return h('div', { class: 'grid' + (layout === 'square' ? ' layout-square' : '') }, list.map(makeTile));
    const n = shownCols = colsFor();
    const cols = Array.from({ length: n }, () => h('div', { class: 'm-col' }));
    const heights = new Array(n).fill(0);
    list.forEach((p, i) => {
      let c = 0;
      for (let k = 1; k < n; k++) if (heights[k] < heights[c] - 0.01) c = k;
      heights[c] += (p.h || 2) / (p.w || 3);
      cols[c].append(makeTile(p, i));
    });
    return h('div', { class: 'grid layout-' + layout }, cols);
  };
  relayout = columnar ? () => { if (!grid.isConnected) { relayout = null; return; } if (colsFor() !== shownCols) fill(); } : null;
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
    slideBtn.disabled = !approved.some(p => p.approved && !hideable(p) && (!player || hasTag(p, player.tag)));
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
        h('img', { loading: 'lazy', src: photoUrl(p, 'thumb'), alt: p.altText || p.description || p.name,
          // big photos would look soft from the small thumbnail on a sharp phone screen, so let the browser pick the larger copy
          ...(layout === 'big' ? { srcset: `${photoUrl(p, 'thumb')} 480w, ${photoUrl(p, 'mid')} 1280w`, sizes: '(max-width: 700px) 100vw, 50vw' } : {}) }),
        p.approved ? null : h('span', { class: 'badge', text: 'pending' }),
        p.rawOnly ? h('span', { class: 'badge', text: 'RAW' }) : null,
        selectMode ? check : null, heart);
      item.style.setProperty('--r', String(ratio));
      tiles.set(p.id, { el: item, heart, check, p });
      if (canPick) holdToPick(item, () => { if (selectMode) return false; selectMode = true; sel.add(p.id); fill(); return true; });
      return item;
    };
    const none = words.length ? `No photos match "${gq.value.trim()}"${player ? ` for ${player.label}` : ''}.` : !player ? 'Nothing to show.' : favOnly ? `None of your favorites are of ${player.label}.` : `No photos of ${player.label} here yet.`;
    if (!sections.length) grid.replaceChildren(photos.length || (!player && !words.length) ? tileBox(photos, makeTile) : h('p', { class: 'muted', text: none }));
    else {
      if (secNav) secNav.replaceChildren(...tabs.map(s => {
        const key = s.folder.toLowerCase(), on = key === activeSec;
        return h('button', { class: 'sec-tab' + (on ? ' on' : ''), role: 'tab', 'aria-selected': on ? 'true' : 'false', title: s.title,
          onclick: () => { activeSec = key; try { history.replaceState(history.state, '', location.pathname + location.search + '#s=' + encodeURIComponent(s.folder)); } catch { } fill(); } },
          s.title, s.game && s.game.result ? h('span', { class: 'sec-result', text: s.game.result }) : null, h('span', { class: 'sec-count', title: tabCountTitle(key), text: tabCount(key) }));
      }));
      if (!openSec) grid.replaceChildren(h('p', { class: 'muted', text: none }));
      else {
        const s = openSec;
        const hiddenRaw = curated.checked ? approved.filter(p => hideable(p) && secKey(p) === activeSec).length : 0;   // unedited RAW frames the Curated filter is hiding here
        const vids = (s.links || []).filter(l => l.videoId), others = (s.links || []).filter(l => !l.videoId);
        const tilesEl = photos.length ? tileBox(photos, makeTile)
          : h('div', { class: 'panel' },
              h('p', { class: 'muted', text: hiddenRaw ? `This section has ${plural(hiddenRaw, 'unedited RAW frame')}, which the Curated filter hides until there is an edited copy.` : 'No photos here yet.' }),
              hiddenRaw ? h('button', { class: 'primary', text: `Show the ${hiddenRaw} RAW frames`, onclick: () => { curated.checked = false; fill(); } }) : null);
        grid.replaceChildren(h('section', { class: 'g-section', 'aria-label': s.title },
          h('div', { class: 'sec-head' },
            h('h2', { text: s.title }),
            h('span', { class: 'muted', text: plural(photos.filter(p => p.approved).length, 'photo') + (hiddenRaw && photos.length ? ` (${hiddenRaw} unedited RAW hidden)` : '') }),
            h('span', { class: 'grow' }),
            G.allowDownload && G.allowZip && photos.length ? h('button', { text: 'Download…', title: 'Download this section as a ZIP', onclick: () => openDownloadSheet({ section: s, scope: 'section' }) }) : null),
          gameLine(s.game, 'section'),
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
    h('div', { class: 'lb-top' }, h('div', { class: 'lb-info' }, title, counter), h('div', { class: 'lb-top-btns' }, helpButton('lb-help'), closeBtn)),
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

// ---------- slideshow ----------
// A full-screen show for a team party on a TV or laptop: one photo after another with a soft cross-fade and a slow drift,
// over and over until it is stopped. It plays curated photos only (edited ones; an unedited RAW frame only where its game has
// nothing edited yet). It keeps the screen awake while it plays. The controls show when the mouse moves or the screen is
// tapped, and hide again after a few seconds. Keys: space pauses, arrows step, S shuffles, F full screen, Esc closes.
// `photos` are { id, rawOnly, ... } plus `card`: the lines shown in the corner while that photo is up (its game, section).
let show = null;
const showPrefs = () => { try { return JSON.parse(localStorage.getItem('pg-show') || '{}') || {}; } catch { return {}; } };
const saveShowPrefs = (p) => { try { localStorage.setItem('pg-show', JSON.stringify(p)); } catch { } };
function openShow({ title, sub, photos }) {
  if (!photos || !photos.length) { toast('No photos to show'); return; }
  closeShow();
  const prefs = Object.assign({ secs: 6, shuffle: false, motion: !matchMedia('(prefers-reduced-motion: reduce)').matches }, showPrefs());
  const root = h('div', { id: 'show', class: 'show', role: 'dialog', 'aria-label': 'Slideshow: ' + title, tabindex: -1 });
  const layers = [h('div', { class: 'show-layer' }), h('div', { class: 'show-layer' })];
  const cardTitle = h('div', { class: 'show-card-title' }), cardSub = h('div', { class: 'show-card-sub' });
  const card = h('div', { class: 'show-card' }, cardTitle, cardSub);
  const counter = h('span', { class: 'show-count' });
  const btn = (text, label, onclick) => h('button', { type: 'button', class: 'show-btn', text, 'aria-label': label, title: label, onclick });
  const playBtn = btn('❚❚', 'Pause', () => s.playing ? pause() : play());
  const speed = h('select', { class: 'show-speed', 'aria-label': 'Time per photo' }, [3, 4, 6, 8, 12, 20].map(n => h('option', { value: n, text: n + ' s', selected: n === Number(prefs.secs) })));
  const shuffleBtn = btn('🔀 Shuffle', 'Shuffle: play the photos in a random order', () => { prefs.shuffle = !prefs.shuffle; saveShowPrefs(prefs); reorder(); paintBtns(); });
  const motionBtn = btn('✦ Motion', 'Motion: a slow zoom on each photo', () => { prefs.motion = !prefs.motion; saveShowPrefs(prefs); paintBtns(); });
  const fsBtn = btn('⛶ Full screen', 'Full screen', () => toggleFs());
  const closeBtn = btn('✕ Close', 'Close the slideshow', () => closeShow());
  const bar = h('div', { class: 'show-bar' },
    h('div', { class: 'show-bar-title' }, h('b', { text: title }), sub ? h('span', { class: 'muted', text: ' · ' + sub }) : null, ' ', counter),
    h('div', { class: 'show-bar-btns' }, btn('‹', 'Previous photo', () => step(-1)), playBtn, btn('›', 'Next photo', () => step(1)), speed, shuffleBtn, motionBtn, fsBtn, closeBtn));
  root.append(...layers, card, bar);
  document.body.append(root);
  document.body.style.overflow = 'hidden';

  const s = show = { root, playing: true, timer: null, idle: null, order: [], pos: 0, front: 0, wake: null, token: 0, fsEntered: false };
  const paintBtns = () => {
    playBtn.textContent = s.playing ? '❚❚' : '▶'; playBtn.title = s.playing ? 'Pause' : 'Play'; playBtn.setAttribute('aria-label', playBtn.title);
    shuffleBtn.classList.toggle('on', !!prefs.shuffle); shuffleBtn.setAttribute('aria-pressed', prefs.shuffle ? 'true' : 'false');
    motionBtn.classList.toggle('on', !!prefs.motion); motionBtn.setAttribute('aria-pressed', prefs.motion ? 'true' : 'false');
    fsBtn.classList.toggle('hidden', !root.requestFullscreen);
  };
  // shuffling keeps the photo on screen where it is and mixes the rest
  const reorder = () => {
    const now = s.order.length ? s.order[s.pos] : 0;
    const idx = photos.map((_, i) => i);
    if (prefs.shuffle) {
      for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
      const k = idx.indexOf(now); if (k > 0) [idx[0], idx[k]] = [idx[k], idx[0]];
      s.order = idx; s.pos = 0;
    } else { s.order = idx; s.pos = now; }
  };
  const at = (pos) => photos[s.order[((pos % s.order.length) + s.order.length) % s.order.length]];
  const src = (p) => photoUrl(p, viewKind());
  const preload = (p) => { const im = new Image(); im.src = src(p); return im; };
  let lastCard = '';
  const showAt = async (pos) => {
    const token = ++s.token;
    clearTimeout(s.timer);
    s.pos = ((pos % s.order.length) + s.order.length) % s.order.length;
    const p = at(s.pos);
    const im = preload(p);
    try { await im.decode(); } catch { /* a photo that will not load is skipped */ if (token === s.token && show === s) { if (s.playing) s.timer = setTimeout(() => showAt(s.pos + 1), 400); } return; }
    if (token !== s.token || show !== s) return;
    const back = layers[1 - s.front], front = layers[s.front];
    const img = h('img', { src: im.src, alt: p.altText || p.description || p.name || '', draggable: 'false' });
    if (prefs.motion) {
      // drift slowly toward a corner, a different one each time
      const ox = [20, 50, 80][Math.floor(Math.random() * 3)], oy = [25, 50, 75][Math.floor(Math.random() * 3)];
      img.style.transformOrigin = `${ox}% ${oy}%`;
      img.style.animationDuration = (Number(prefs.secs) + 1.5) + 's';
      img.classList.add('drift');
    }
    back.replaceChildren(img);
    back.classList.add('on'); front.classList.remove('on');
    s.front = 1 - s.front;
    counter.textContent = `${s.pos + 1} / ${photos.length}`;
    const c = p.card || [];
    const key = c.join('\n');
    if (key !== lastCard) {
      // the corner card shows the game when a new one starts, then fades
      lastCard = key;
      cardTitle.textContent = c[0] || ''; cardSub.textContent = c.slice(1).filter(Boolean).join(' · ');
      card.classList.toggle('hidden', !c[0]);
      card.classList.remove('fade'); void card.offsetWidth; card.classList.add('fade');
    }
    preload(at(s.pos + 1));
    if (s.playing) s.timer = setTimeout(() => showAt(s.pos + 1), Number(prefs.secs) * 1000);
  };
  const step = (d) => { showAt(s.pos + d); wake(); };
  const play = () => { s.playing = true; paintBtns(); showAt(s.pos + 1); lockScreen(); };
  const pause = () => { s.playing = false; clearTimeout(s.timer); paintBtns(); root.classList.remove('idle'); };
  speed.onchange = () => { prefs.secs = Number(speed.value); saveShowPrefs(prefs); if (s.playing) { clearTimeout(s.timer); s.timer = setTimeout(() => showAt(s.pos + 1), prefs.secs * 1000); } };
  const toggleFs = () => { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); else enterFs(); };
  const enterFs = () => { if (root.requestFullscreen) root.requestFullscreen().then(() => { s.fsEntered = true; }).catch(() => {}); };
  // leaving full screen with Esc (which the browser keeps for itself) also closes the show
  s.onFs = () => { if (!document.fullscreenElement && s.fsEntered && show === s) closeShow(); };
  document.addEventListener('fullscreenchange', s.onFs);
  // keep the TV or laptop from going to sleep while the show plays
  const lockScreen = async () => { try { if (!s.wake && navigator.wakeLock && document.visibilityState === 'visible') { s.wake = await navigator.wakeLock.request('screen'); s.wake.addEventListener('release', () => { s.wake = null; }); } } catch { s.wake = null; } };
  s.onVis = () => { if (document.visibilityState === 'visible' && show === s && s.playing) lockScreen(); };
  document.addEventListener('visibilitychange', s.onVis);
  const wake = () => { if (show !== s) return; root.classList.remove('idle'); clearTimeout(s.idle); s.idle = setTimeout(() => { if (s.playing && !bar.matches(':hover') && document.activeElement !== speed) root.classList.add('idle'); }, 2500); };
  root.addEventListener('mousemove', wake);
  root.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.show-bar')) return;
    if (root.classList.contains('idle')) wake();
    else if (e.pointerType !== 'mouse') root.classList.add('idle');   // a tap on a phone shows or hides the controls
  });
  // a swipe on a phone or tablet steps
  let sx = null;
  root.addEventListener('touchstart', (e) => { if (!e.target.closest('.show-bar')) sx = e.touches[0].clientX; }, { passive: true });
  root.addEventListener('touchend', (e) => { if (sx == null) return; const dx = e.changedTouches[0].clientX - sx; sx = null; if (Math.abs(dx) > 50) step(dx < 0 ? 1 : -1); }, { passive: true });
  s.key = (e) => {
    if (show !== s || e.target.tagName === 'SELECT') return;
    if (e.key === 'Escape') { e.preventDefault(); closeShow(); }
    else if (e.key === ' ' || e.key === 'k') { e.preventDefault(); s.playing ? pause() : play(); }
    else if (e.key === 'ArrowRight') step(1);
    else if (e.key === 'ArrowLeft') step(-1);
    else if (e.key === 'f' || e.key === 'F') toggleFs();
    else if (e.key === 's' || e.key === 'S') shuffleBtn.click();
    else return;
    wake();
  };
  document.addEventListener('keydown', s.key);

  reorder(); paintBtns();
  enterFs();
  lockScreen();
  showAt(0);
  wake();
  root.focus();
}
function closeShow() {
  const s = show; if (!s) return;
  show = null;
  clearTimeout(s.timer); clearTimeout(s.idle);
  document.removeEventListener('keydown', s.key);
  document.removeEventListener('fullscreenchange', s.onFs);
  document.removeEventListener('visibilitychange', s.onVis);
  try { s.wake && s.wake.release(); } catch { }
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  s.root.remove();
  document.body.style.overflow = '';
}
// The lines in the corner for a photo of a game: the gallery's title, then its opponent and score, date and section.
function showCard(game, sectionTitle) {
  const g = game || {};
  return [g.title || '', g.game && g.game.line ? g.game.line : '', eventDateText(g), sectionTitle || ''].filter((x, i) => i === 0 || x);
}
// The team slideshow: every public game of a team, or of one of its seasons, oldest game first.
async function openTeamShow(teamName, season) {
  const q = new URLSearchParams({ name: teamName }); if (season) q.set('season', season);
  const r = await api('/api/slideshow/team?' + q);
  if (!r.ok) { toast('Could not load the slideshow'); return; }
  const d = r.data;
  if (!d.photos.length) { toast('No photos to show yet'); return; }
  openShow({ title: d.team, sub: d.season || `${plural(d.games.length, 'game')}`, photos: d.photos.map(p => ({ ...p, card: showCard(d.games[p.g]) })) });
}

// ---------- used by visitor pages and by the admin pages (admin.js) ----------
const visShort = { 0: 'Public', 1: 'Unlisted', 2: 'Protected', 3: 'Specific people' };
const visLabels = { 0: 'Public (listed on home page)', 1: 'Unlisted (anyone with the link)', 2: 'Protected (password or share link)', 3: 'Specific people (listed sign-in emails)' };
const aiErr = (res) => typeof res.data === 'string' && res.data ? res.data : 'That did not work. Try again.';
function section(title, hint, open, ...body) {
  const d = h('details', { class: 'section', open });
  d.append(h('summary', {}, h('span', { class: 'section-title', text: title }), hint ? h('span', { class: 'muted', text: hint }) : null),
    h('div', { class: 'section-body' }, body));
  return d;
}

// The admin pages live in admin.js, fetched the first time an admin page opens, so a visitor's phone never
// downloads them. It is a plain script: its functions share this file's globals (h, api, G, site, ...).
const assetVersion = (document.currentScript && new URL(document.currentScript.src).searchParams.get('v')) || '';
let adminScript = null;
function loadAdmin() {
  return adminScript ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = '/admin.js' + (assetVersion ? '?v=' + encodeURIComponent(assetVersion) : '');
    s.onload = resolve;
    s.onerror = () => { adminScript = null; s.remove(); reject(new Error('admin.js did not load')); };
    document.head.append(s);
  });
}

// ---------- boot ----------
(async function boot() {
  try { const r = await api('/api/site'); if (r.ok) site = r.data; } catch { }
  try { const r = await api('/api/me'); if (r.ok) me = r.data; } catch { }
  try { const r = await api('/api/license'); if (r.ok) license = r.data; } catch { }
  if (new URLSearchParams(location.search).get('signin') === 'failed') { signinFailed = true; history.replaceState(null, '', location.pathname); }
  const qp = new URLSearchParams(location.search);
  if (qp.has('unfollowed')) toast('You no longer follow that player. No more emails about them.');
  if (qp.has('mailstopped')) {
    toast(qp.get('mailstopped') === '1' ? 'Done. You will not get any more emails about new photos or invitations from this site.' : 'That link is not valid.');
    history.replaceState(null, '', location.pathname);
  }
  if (qp.has('subscribed') || qp.has('unsubscribed')) {
    toast(qp.has('unsubscribed') ? 'You have been unsubscribed.' : qp.get('subscribed') === '1' ? 'Subscribed. You will get emails about new galleries and photos.' : 'That link is not valid.');
    history.replaceState(null, '', location.pathname);
  }
  syncAccountTheme();
  applyTheme();
  renderHeader();
  renderFooter();
  route();
  if (helpOn()) setHelp(true);
})();
