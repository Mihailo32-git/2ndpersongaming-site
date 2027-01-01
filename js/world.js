// World: a party's shared pages — people, locations, lore, organizations, session recaps, other files and notes.
// The GM (the party's owner) writes pages that stay hidden until revealed, and can keep GM-only notes on any page.
// Players (owners of the party's characters) read what's revealed and write pages of their own, shared with the
// party or just with the GM. Pictures are shrunk in the browser and stored on the server outside the website.
// A page can have a set of pictures (the first is its cover) and PDF documents; the GM can hide single ones from the players.
// Map pages (GM) are a big picture with pins that open World pages or other maps; pins stay hidden until the GM reveals them.
import { Store, api, ConflictError, OfflineError } from './store.js';
import { mountAccount, openAuth } from './account.js';
import { modal, toast, confirmBox, esc } from './ui.js';
import { uid, usePageMoney } from './util.js';
import { giftCard } from './gifts.js';
import { pickImage } from './portrait.js';
import { pdfFacts, openPdf, formatBytes } from './pdfview.js';
import { mountMap, PIN_TYPES, POINT_TYPES, pinType, pinIcon, pointHtml } from './worldmap.js';

// Wrapped in an async function instead of top-level await so older tablet browsers (Chrome 80+) can run it.
(async () => {

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const main = $('#main');
const API = window.PF2E_API_URL || 'api/index.php';
const fileUrl = (id) => `${API}?r=world_file&id=${id}`;
const dlUrl = (id) => fileUrl(id) + '&dl=1';
const PDF_MAX = 40 * 1024 * 1024;

// Types of pages, in this order. The ids stay as first saved (npc, place, handout), the names are what people see.
const CATS = [
  { id: 'map', label: 'Maps', one: 'Map' },
  { id: 'npc', label: 'People', one: 'Person' }, { id: 'place', label: 'Locations', one: 'Location' }, { id: 'event', label: 'Events', one: 'Event' },
  { id: 'lore', label: 'Lore', one: 'Lore' },
  { id: 'org', label: 'Organizations', one: 'Organization' }, { id: 'session', label: 'Sessions', one: 'Session' },
  { id: 'handout', label: 'Other files', one: 'Other files' }, { id: 'note', label: 'Notes', one: 'Notes' },
];
const CAT = Object.fromEntries(CATS.map((c) => [c.id, c]));

const store = await new Store().init();
mountAccount(store);

let parties = [], partyId = null;
let W = null;            // { party, me, people, usage }
let pages = new Map();   // id → page
let lastNow = '';
let offline = false;
let filter = { cat: 'all', q: '' };
let editing = null;      // the draft being edited: { id, title, category, body, secret, visible, media, isNew, version }
let uploads = 0, upMsg = '';  // files being added to the draft right now
let mapCtl = null;          // the map on screen (destroyed before the next render)
let mapEditFor = null;      // the map whose "Edit pins" mode is on
let mapMaxFor = null;       // the map shown full screen (kept while it is drawn again after a save)
let reopenPin = null;       // a pin whose card opens again after the map is drawn again
const mapStates = {};       // map id → how it was zoomed and moved, kept while the World is open
let liveMap = null, liveView = null; // the map being read now and where it's looked at (for the 2nd screen)
let dirty = false;
let pollTimer = null;

const readJson = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || '') || d; } catch (e) { return d; } };
const writeJson = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage full: the page still works online */ } };
const seenKey = () => 'pf2e.world.seen.' + partyId;
const cacheKey = () => 'pf2e.world.cache.' + partyId;
let seen = {};

function shell(html) { main.innerHTML = html; }

// ------------------------------------------------------------------ loading and syncing
async function openParty(id) {
  partyId = id;
  try { localStorage.setItem('pf2e.world.party', id); } catch (e) { /* ignore */ }
  seen = readJson(seenKey(), {});
  editing = null; dirty = false;
  const cached = readJson(cacheKey(), null);
  if (cached) { apply(cached, true); render(); }
  else shell('<p class="muted">Loading…</p>');
  await refresh(true);
  clearInterval(pollTimer);
  pollTimer = setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, 30000);
}

const toldGifts = new Set(); // already announced on this page
function apply(r, full) {
  W = { party: r.party, me: r.me, people: r.people || {}, usage: r.usage || null };
  usePageMoney(r.party?.money); // item prices opened from a page
  for (const g of r.waiting || []) if (!toldGifts.has(g.gift)) { toldGifts.add(g.gift); giftCard({ title: 'Your GM sent something', what: `For ${g.name}`, foot: 'It’s added when you open the sheet', action: 'Open sheet', onAction: () => { location.href = 'sheet.html?id=' + encodeURIComponent(g.id); } }); }
  if (full) pages = new Map();
  for (const p of r.pages || []) pages.set(p.id, p);
  if (r.ids) { const keep = new Set(r.ids); for (const k of [...pages.keys()]) if (!keep.has(k)) pages.delete(k); }
  lastNow = r.now || lastNow;
}

async function refresh(full = false) {
  if (!partyId) return;
  let r;
  try {
    r = await api('world', null, full || !lastNow ? { party: partyId } : { party: partyId, since: lastNow }, 12000);
    offline = false;
  } catch (e) {
    if (e instanceof OfflineError) { offline = true; if (W) render(); else shell(`<div class="card"><p class="bad">${esc(e.message)}. Nothing from this World is saved on this device yet.</p></div>`); return; }
    if (e.status === 403 || e.status === 404) {
      // Left the party, or it was deleted: forget it here.
      try { localStorage.removeItem(cacheKey()); } catch (x) { /* ignore */ }
      parties = parties.filter((p) => p.id !== partyId);
      if (parties.length) return openParty(parties[0].id);
      return shell(`<div class="card"><p class="bad">${esc(e.message)}</p><p class="muted">Join a party from your character sheet to see its World.</p></div>`);
    }
    toast(e.message, 'error'); return;
  }
  const before = editing ? null : JSON.stringify(current() || null);
  apply(r, full || !lastNow);
  // Kept on this device so the World can be read at the table without a connection (if it isn't huge).
  const all = { party: W.party, me: W.me, people: W.people, usage: W.usage, pages: [...pages.values()], now: lastNow };
  const s = JSON.stringify(all);
  if (s.length < 1500000) { try { localStorage.setItem(cacheKey(), s); } catch (e) { /* full */ } }
  if (editing) { renderSide(); return; } // don't pull the editor out from under someone typing
  if (full || before !== JSON.stringify(current() || null)) render(); else renderSide();
}

// ------------------------------------------------------------------ helpers
const isGm = () => !!(W && W.party.isGm);
const gmId = () => Object.keys(W.people).find((k) => W.people[k].gm);
const canEdit = (p) => isGm() || (p && p.author === W.me);
const current = () => { const id = pageFromHash(); return id ? pages.get(id) : null; };
function pageFromHash() { const m = location.hash.match(/^#p=([A-Za-z0-9_-]{6,40})(?:&pin=[a-z0-9]{4,16})?$/); return m ? m[1] : null; }
function pinFromHash() { const m = location.hash.match(/&pin=([a-z0-9]{4,16})$/); return m ? m[1] : null; }
function go(id) { if (id) location.hash = 'p=' + id; else history.pushState('', '', location.pathname + location.search); onHash(); }
function author(p) {
  const who = W.people[p.author];
  if (!who) return 'a former player';
  return who.gm ? 'GM' : who.name;
}
function ago(iso) {
  const t = Date.parse(iso); if (!t) return '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  if (s < 86400 * 30) { const d = Math.round(s / 86400); return d === 1 ? 'yesterday' : d + ' days ago'; }
  return new Date(t).toLocaleDateString();
}
const isNew = (p) => p.author !== W.me && (!seen[p.id] || seen[p.id] < p.updated);
function markSeen(p) { if (p && seen[p.id] !== p.updated) { seen[p.id] = p.updated; writeJson(seenKey(), seen); } }

/** Page text → HTML. Everything is escaped first; only a small, safe set of marks is turned into tags:
 *  # headings, - lists, 1. lists, > quotes, --- lines, **bold**, *italic*, [[Page title]] links,
 *  [text](https://…) links, and pictures on a line of their own: ![caption](img:ID). */
function md(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  let html = '', list = null, para = [];
  const flushP = () => { if (para.length) { html += `<p>${para.map(inline).join('<br>')}</p>`; para = []; } };
  const flushL = () => { if (list) { html += `</${list}>`; list = null; } };
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    let m;
    if (!line.trim()) { flushP(); flushL(); continue; }
    if ((m = line.match(/^\s*!\[([^\]]{0,200})\]\(img:([a-f0-9]{24})\)$/))) {
      flushP(); flushL();
      html += `<figure class="wp-fig"><button type="button" class="wp-img" data-img="${m[2]}" data-cap="${esc(m[1])}"><img src="${fileUrl(m[2])}" alt="${esc(m[1])}" loading="lazy"></button>${m[1] ? `<figcaption>${inline(m[1])}</figcaption>` : ''}</figure>`;
      continue;
    }
    if ((m = line.match(/^(#{1,3})\s+(.+)$/))) { flushP(); flushL(); const n = m[1].length + 1; html += `<h${n}>${inline(m[2])}</h${n}>`; continue; }
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { flushP(); flushL(); html += '<hr>'; continue; }
    if ((m = line.match(/^\s*[-*•]\s+(.*)$/))) { flushP(); if (list !== 'ul') { flushL(); html += '<ul>'; list = 'ul'; } html += `<li>${inline(m[1])}</li>`; continue; }
    if ((m = line.match(/^\s*\d{1,3}[.)]\s+(.*)$/))) { flushP(); if (list !== 'ol') { flushL(); html += '<ol>'; list = 'ol'; } html += `<li>${inline(m[1])}</li>`; continue; }
    if ((m = line.match(/^>\s?(.*)$/))) { flushP(); flushL(); html += `<blockquote>${inline(m[1])}</blockquote>`; continue; }
    flushL(); para.push(line);
  }
  flushP(); flushL();
  return html;
}
function inline(s) {
  let t = esc(s);
  t = t.replace(/\[\[([^\]]{1,150})\]\]/g, (all, name) => {
    const want = name.trim().toLowerCase();
    const p = [...pages.values()].find((x) => esc(x.title).toLowerCase() === want);
    if (p) return `<a href="#p=${p.id}" class="wp-link">${name}</a>`;
    return isGm() ? `<button type="button" class="wp-link missing" data-newtitle="${name}" title="No page with this title yet: tap to write it">${name}</button>` : name;
  });
  t = t.replace(/\[([^\]]{1,200})\]\((https?:\/\/[^\s)"<>]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  t = t.replace(/\*\*([^*]+?)\*\*/g, '<b>$1</b>');
  t = t.replace(/(^|[^*\w])\*([^*\n]+?)\*(?![*\w])/g, '$1<i>$2</i>');
  return t;
}

// ------------------------------------------------------------------ render
function render() {
  if (!W) return;
  const narrowOpen = !!pageFromHash() || !!editing;
  // Saving or a refresh from the server redraws everything: the list keeps its place.
  const wl = $('.wl-list'); listTop = wl ? wl.scrollTop : listTop;
  main.innerHTML = `
    <div class="world-head">
      <div class="grow">
        <h1>World</h1>
        <div class="muted small">${parties.length > 1
          ? `<select id="wParty" aria-label="Party">${parties.map((p) => `<option value="${esc(p.id)}" ${p.id === partyId ? 'selected' : ''}>${esc(p.name)}${p.role === 'gm' ? ' · you are the GM' : p.characters.length ? ' · ' + esc(p.characters.join(', ')) : ''}</option>`).join('')}</select>`
          : `<b>${esc(W.party.name)}</b>`} · ${isGm() ? 'you are the GM' : 'GM: ' + esc(W.party.gm)}</div>
      </div>
      ${offline ? '<span class="world-off">Offline: showing what this device saved</span>' : ''}
    </div>
    <div class="world-grid ${narrowOpen ? 'page-open' : ''}">
      <aside class="world-side card tight" id="wSide"></aside>
      <section class="world-main card" id="wMain"></section>
    </div>`;
  const sel = $('#wParty');
  if (sel) sel.onchange = async () => { if (editing && dirty && !(await confirmBox('Leave this page without saving your changes?'))) { sel.value = partyId; return; } history.replaceState('', '', location.pathname); openParty(sel.value); };
  renderSide(); renderMain();
}
let listTop = 0;

function visibleList() {
  const q = filter.q.trim().toLowerCase();
  const extra = (p) => { const m = media(p); return m.pics.map((x) => x.cap || '').concat(m.docs.map((x) => x.name || ''), m.pins.map((x) => (x.label || '') + ' ' + (x.note || ''))).join(' ').toLowerCase(); };
  return [...pages.values()].filter((p) => (filter.cat === 'all' || p.category === filter.cat)
    && (!q || p.title.toLowerCase().includes(q) || p.body.toLowerCase().includes(q) || (p.secret || '').toLowerCase().includes(q) || extra(p).includes(q)));
}
const byTitle = (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true });
/** The folder of a page, as [folder, part of it]: “Vampires/Clans” is the part Clans of the folder Vampires. */
const folderOf = (p) => { const [a, ...b] = (media(p).grp || '').split('/').map((x) => x.trim()); return [a || '', b.join('/')]; };
const bare = (s) => s.replace(/^the /i, '').toLowerCase();
const byBare = (a, b) => bare(a.title).localeCompare(bare(b.title), undefined, { sensitivity: 'base', numeric: true });
/** Which folders are open on this device. */
const openKey = () => 'pf2e.world.folders.' + partyId;
function openFolders() { try { return new Set(JSON.parse(localStorage.getItem(openKey()) || '[]')); } catch (e) { return new Set(); } }
function toggleFolder(name, on) { const s = openFolders(); if (on) s.add(name); else s.delete(name); try { localStorage.setItem(openKey(), JSON.stringify([...s])); } catch (e) { /* private window */ } }
let shutHere = '';           // the open page's folder, when it was closed by hand
/** Folders first, by name; in each, the page the folder is named after comes first, and its parts come last. */
function foldersHtml(list, row, open) {
  const map = new Map();
  list.forEach((p) => { const f = folderOf(p)[0]; if (f) map.set(f, (map.get(f) || []).concat(p)); });
  const opened = openFolders(), all = !!filter.q.trim();
  return [...map.keys()].sort((a, b) => bare(a).localeCompare(bare(b), undefined, { numeric: true })).map((f) => {
    const items = map.get(f), has = items.some((p) => p.id === open), on = all || opened.has(f) || (has && shutHere !== open);
    const hidden = isGm() && items.every((p) => !p.visible && p.author === W.me), fresh = !on && items.some(isNew);
    const parts = new Map();
    items.sort((a, b) => (bare(b.title) === bare(f)) - (bare(a.title) === bare(f)) || byBare(a, b)).forEach((p) => { const s = folderOf(p)[1]; parts.set(s, (parts.get(s) || []).concat(p)); });
    const body = on ? [...parts.keys()].sort((a, b) => (a ? 1 : 0) - (b ? 1 : 0) || a.localeCompare(b)).map((s) => `${s ? `<div class="wl-part">${esc(s)}</div>` : ''}${parts.get(s).map((p) => row(p, hidden)).join('')}`).join('') : '';
    return `<div class="wl-folder ${on ? 'open' : ''}"><button type="button" class="wl-fold" data-folder="${esc(f)}" aria-expanded="${on}">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg><span class="wl-title">${esc(f)}</span>
        <span class="wl-meta">${hidden ? '<span class="wl-hidden" title="Everything in this folder is hidden from players">Hidden</span>' : ''}${fresh ? '<span class="wl-new">New</span>' : ''}<span class="wl-n">${items.length}</span></span></button>
      ${body ? `<div class="wl-in">${body}</div>` : ''}</div>`;
  }).join('');
}
const byNewest = (a, b) => (a.created < b.created ? 1 : a.created > b.created ? -1 : 0);

/** keep: the list stays scrolled where it was (opening a page); a new search or type starts it from the top. */
function renderSide(keep = true) {
  const el = $('#wSide'); if (!el) return;
  const list = visibleList(), open = pageFromHash();
  const was = $('.wl-list', el), top = !keep ? 0 : was ? was.scrollTop : listTop;
  const row = (p, inHidden) => `<a href="#p=${p.id}" class="wl-row ${p.id === open ? 'on' : ''}">
      <span class="wl-title">${esc(p.title)}</span>
      <span class="wl-meta">${p.author !== gmId() ? `<span class="wl-by">${esc(author(p))}</span>` : ''}
        ${!p.visible && !inHidden ? `<span class="wl-hidden" title="${isGm() && p.author === W.me ? 'Hidden from players' : 'Only its author and the GM can see it'}">${isGm() && p.author === W.me ? 'Hidden' : 'Private'}</span>` : ''}
        ${isNew(p) ? '<span class="wl-new">New</span>' : ''}</span></a>`;
  const folders = foldersHtml(list, row, open);
  const groups = folders + CATS.map((c) => {
    const items = list.filter((p) => p.category === c.id && !folderOf(p)[0]).sort(c.id === 'session' ? byNewest : byTitle);
    return items.length ? `${filter.cat === 'all' || folders ? `<div class="wl-group">${c.label}</div>` : ''}${items.map((p) => row(p)).join('')}` : '';
  }).join('');
  const count = (id) => [...pages.values()].filter((p) => id === 'all' || p.category === id).length;
  const usage = isGm() && W.usage ? `<div class="wl-usage muted tiny">Pictures and documents: ${(W.usage.bytes / 1048576).toFixed(1)} of ${Math.round(W.usage.limit / 1048576)} MB</div>` : '';
  el.innerHTML = `
    <div class="wl-tools">
      <input type="search" id="wQ" placeholder="Search pages…" aria-label="Search pages" value="${esc(filter.q)}">
      <button type="button" class="btn primary" id="wNew" ${offline ? 'disabled title="Offline"' : ''}>+ New page</button>
    </div>
    ${mainMapBanner(open)}
    <div class="wl-chips" role="group" aria-label="Types of pages">${[{ id: 'all', label: 'All' }, ...CATS].map((c) => { const n = count(c.id); return n || c.id === 'all' || c.id === filter.cat ? `<button type="button" class="chip-btn" data-cat="${c.id}" aria-pressed="${filter.cat === c.id}">${c.label} <span class="n">${n}</span></button>` : ''; }).join('')}</div>
    <nav class="wl-list" aria-label="Pages">${groups || `<p class="muted small wl-none">${pages.size ? 'No pages match.' : isGm() ? 'No pages yet. Start with a person, a location, or the recap of your last session. Pages you write stay hidden until you reveal them.' : 'Nothing here yet. Pages your GM reveals show up here, and you can write your own notes with “New page”.'}</p>`}</nav>
    ${usage}`;
  // The list scrolls inside its column on a wide screen: put it back where it was, with the open page in view.
  const nl = $('.wl-list', el), on = nl && $('.wl-row.on', nl);
  if (nl) {
    nl.scrollTop = top;
    if (keep && on && nl.scrollHeight > nl.clientHeight) {
      const r = on.getBoundingClientRect(), b = nl.getBoundingClientRect();
      if (r.top < b.top) nl.scrollTop -= b.top - r.top + 8; else if (r.bottom > b.bottom) nl.scrollTop += r.bottom - b.bottom + 8;
    }
  }
  const q = $('#wQ', el);
  q.oninput = () => { filter.q = q.value; const pos = q.selectionStart; renderSide(false); const n = $('#wQ'); n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) { /* ignore */ } };
  $$('[data-cat]', el).forEach((b) => (b.onclick = () => { filter.cat = b.dataset.cat; renderSide(false); }));
  $$('[data-folder]', el).forEach((b) => (b.onclick = () => {
    const f = b.dataset.folder, on = b.getAttribute('aria-expanded') !== 'true', here = open && pages.get(open);
    toggleFolder(f, on);
    if (here && folderOf(here)[0] === f) shutHere = on ? '' : open;
    renderSide();
    const n = $$('[data-folder]').find((x) => x.dataset.folder === f); if (n) n.focus();
  }));
  $('#wNew', el).onclick = () => newPage();
}

function mainMapBanner(open) {
  const mm = mainMap(); if (!mm) return '';
  const pic = coverOf(mm);
  return `<a href="#p=${esc(mm.id)}" class="wl-mainmap ${mm.id === open ? 'on' : ''}"><img src="${fileUrl(pic.t || pic.id)}" alt="" loading="lazy">
    <span class="wl-mm-t">${pinIcon('map')}<span>${esc(mm.title)}</span></span></a>`;
}
function renderMain() {
  const el = $('#wMain'); if (!el) return;
  if (mapCtl) { mapCtl.destroy(); mapCtl = null; }
  liveMap = null;
  if (editing) return renderEditor(el);
  // With no page open, a wide screen shows the party's main map.
  const landing = !pageFromHash() && window.matchMedia('(min-width: 800px)').matches ? mainMap() : null;
  const p = current() || landing;
  if (!p || p.id !== mapEditFor) mapEditFor = null;
  if (!p || p.id !== mapMaxFor) mapMaxFor = null;
  if (!p) {
    el.innerHTML = `<div class="wp-empty muted">${pages.size ? 'Pick a page to read it.' : ''}</div>`;
    if (pageFromHash() && W) el.innerHTML = '<div class="wp-empty"><p class="muted">This page is gone, or you can’t see it any more.</p><button type="button" class="btn small" data-back>‹ All pages</button></div>';
    wireBack(el); return;
  }
  markSeen(p);
  const mine = canEdit(p);
  el.innerHTML = pageHtml(p, {
    back: !landing,
    meta: `${p.author === W.me ? 'You wrote this' : 'By ' + esc(author(p))} · updated ${esc(ago(p.updated))}`,
    actions: mine && !offline ? `<div class="row wp-actions">
        <button type="button" class="btn small" id="wEdit">Edit</button>
        <button type="button" class="btn small ${p.visible ? '' : 'primary'}" id="wVis">${visLabel(p, !p.visible)}</button>
        <span class="grow"></span>
        <button type="button" class="btn small ghost danger-text" id="wDel">Delete</button></div>` : '',
    quick: canHide(p) && !offline,
    screen: true,
    attach: true,
  });
  wireBack(el);
  wireBody(el, p);
  if (p.category === 'map') mountMapPage(el, p, { live: true });
  const at = $('[data-attach]', el); if (at) at.onclick = () => attachToPin(p);
  const ed = $('#wEdit', el); if (ed) ed.onclick = () => startEdit(p);
  const vis = $('#wVis', el); if (vis) vis.onclick = () => save({ ...p, visible: !p.visible }, visDone(p, !p.visible), { stay: p.category === 'map' });
  const del = $('#wDel', el); if (del) del.onclick = async () => {
    if (!(await confirmBox(`Delete “${p.title}”? Its pictures go with it. This can’t be undone.`))) return;
    try { await api('world_delete', { party: partyId, id: p.id }); pages.delete(p.id); toast('Page deleted'); go(null); } catch (e) { toast(e.message, 'error'); }
  };
}
// ------------------------------------------------------------------ pictures and documents on a page
const media = (p) => {
  const m = (p && p.media) || {};
  return { pics: Array.isArray(m.pics) ? m.pics : [], docs: Array.isArray(m.docs) ? m.docs : [], pins: Array.isArray(m.pins) ? m.pins : [], main: !!m.main, ...(m.grp ? { grp: String(m.grp) } : {}), ...(m.areas && m.areas.geo ? { areas: m.areas } : {}) };
};
/** Whether pictures and documents on this page can be hidden from the players one by one: the GM's own pages. */
const canHide = (p) => isGm() && !!p && (p.isNew || p.author === W.me);
const isWide = (x) => !!(x && x.w && x.h && x.w >= x.h * 1.15);
const pagesLabel = (n) => (n ? n + (n === 1 ? ' page' : ' pages') : '');
const EYE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18M10.6 5.1A10.8 10.8 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6C3.7 8.4 2 12 2 12s3.6 7 10 7c1.8 0 3.4-.5 4.8-1.3"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
/** The "players see it / hidden" switch on one picture or document (GM's own pages), or a "Hidden" label. */
function eyeBtn(kind, i, x, quick) {
  if (quick) return `<button type="button" class="wm-eye ${x.hide ? 'off' : ''}" data-qhide="${kind}:${i}" aria-pressed="${!x.hide}" title="${x.hide ? 'Hidden from players: tap to show it to them' : 'Players can see it: tap to hide it from them'}">${x.hide ? EYE_OFF + '<span>Hidden</span>' : EYE}</button>`;
  return x.hide ? `<span class="wm-eye off static">${EYE_OFF}<span>Hidden</span></span>` : '';
}
/** A page as it is read: cover picture, title, text, its pictures, its documents and (GM) the GM notes.
 *  meta: the "by … · updated …" line; actions: the Edit/Reveal/Delete row; quick: show the GM's hide switches. */
function pageHtml(p, { back = false, meta = '', actions = '', quick = false, screen = false, attach = false } = {}) {
  const m = media(p), cover = p.category === 'map' ? null : m.pics[0];
  const coverBtn = (kind) => `<button type="button" class="wp-cover ${kind}" data-gal="0" aria-label="Open the picture${cover.cap ? ': ' + esc(cover.cap) : ''}"><img src="${fileUrl(cover.id)}" alt="${esc(cover.cap || '')}">${cover.hide ? `<span class="wm-eye off static">${EYE_OFF}<span>Hidden</span></span>` : ''}</button>`;
  const head = `
      <div class="wp-cat">${esc(CAT[p.category]?.one || 'Notes')}${!p.visible ? ` · <span class="wl-hidden">${!isGm() ? 'Only you and the GM' : p.isNew || p.author === W.me ? 'Hidden from players' : 'Only its author and you'}</span>` : ''}</div>
      <h2>${esc(p.title || 'Untitled')}</h2>
      ${meta ? `<div class="wp-meta muted small">${meta}</div>` : ''}
      ${actions}`;
  const gallery = m.pics.length > 1 ? `
    <section class="wm-sec">
      <h3 class="wm-title">Pictures <span class="n">${m.pics.length}</span></h3>
      <div class="wg-grid">${m.pics.map((x, i) => `<figure class="wg-item ${x.hide ? 'hid' : ''}">
        <button type="button" class="wg-btn" data-gal="${i}" aria-label="Open the picture${x.cap ? ': ' + esc(x.cap) : ''}"><img src="${fileUrl(x.t || x.id)}" alt="${esc(x.cap || '')}" loading="lazy"></button>
        ${x.cap ? `<figcaption>${esc(x.cap)}</figcaption>` : ''}${eyeBtn('pics', i, x, quick)}</figure>`).join('')}</div>
    </section>` : '';
  const docs = m.docs.length ? `
    <section class="wm-sec">
      <h3 class="wm-title">Documents <span class="n">${m.docs.length}</span></h3>
      <div class="wd-grid">${m.docs.map((x, i) => `<div class="wd-card ${x.hide ? 'hid' : ''}">
        <button type="button" class="wd-open" data-doc="${i}">
          <span class="wd-thumb">${x.thumb ? `<img src="${fileUrl(x.thumb)}" alt="" loading="lazy">` : '<span class="wd-icon">PDF</span>'}</span>
          <span class="wd-name">${esc(x.name || 'Document')}</span>
          <span class="wd-meta">${esc([pagesLabel(x.pages), formatBytes(x.bytes)].filter(Boolean).join(' · ') || 'PDF')}</span>
        </button>${eyeBtn('docs', i, x, quick)}</div>`).join('')}</div>
    </section>` : '';
  const secret = isGm() && p.secret ? `<div class="wp-secret"><div class="wp-secret-h">GM only · players never see this</div><div class="rules-text">${md(p.secret)}</div></div>` : '';
  const backBtn = back ? '<button type="button" class="btn small ghost wp-back" data-back>‹ All pages</button>' : '';
  if (p.category === 'map') {
    const pic = m.pics[0];
    return `
    <div class="wp-head">${backBtn}${head}</div>
    ${onMapHtml(p, attach)}
    ${pic ? `<div class="wmap-bar">${quick ? `<button type="button" class="btn small" id="wPins" aria-pressed="false">${pinIcon('other')} Edit pins</button><span class="muted tiny wmap-bar-hint">New pins start hidden from the players.</span>` : ''}
        <span class="grow"></span>${screen ? screenButtons() : ''}</div>
      <div class="wmap-host"></div>` : `<div class="wmap-none muted">${pinIcon('map')}<p>No map picture yet.${canEdit(p) && !offline ? ' Edit this page to add one.' : ''}</p></div>`}
    <div class="wmap-arealist"></div>
    <div class="wmap-places"></div>
    ${p.body ? `<div class="wp-body rules-text">${md(p.body)}</div>` : ''}
    ${docs}${secret}`;
  }
  return `
    <div class="wp-head ${cover ? (isWide(cover) ? 'has-banner' : 'has-portrait') : ''}">
      ${backBtn}
      ${cover && isWide(cover) ? coverBtn('banner') + head : cover ? `<div class="wp-hero">${coverBtn('portrait')}<div class="wp-hero-txt">${head}</div></div>` : head}
    </div>
    ${onMapHtml(p, attach)}
    <div class="wp-body rules-text">${md(p.body) || (cover || m.docs.length || hereList(p).length ? '' : '<p class="muted">This page is empty.</p>')}</div>
    ${hereHtml(p)}
    ${gallery}${docs}
    ${secret}`;
}

// ------------------------------------------------------------------ maps
const coverOf = (p) => media(p).pics[0] || null;
/** The party's main map (the one shown when the World opens), if this user can see it. */
const mainMap = () => [...pages.values()].find((p) => p.category === 'map' && media(p).main && coverOf(p)) || null;
/** The maps a page (or another map) is pinned on: [{ map, pin }], one per map. */
function onMaps(id) {
  const out = [];
  for (const m of pages.values()) {
    if (m.category !== 'map' || m.id === id) continue;
    const pin = media(m).pins.find((x) => x.page === id || x.map === id) || media(m).pins.find((x) => (x.pages || []).includes(id));
    if (pin) out.push({ map: m, pin });
    else { const a = areasOf(m), k = a && Object.keys(a.items || {}).find((x) => a.items[x].p === id); if (k) out.push({ map: m, area: k, name: a.items[k].n || k }); }
  }
  return out.sort((a, b) => byTitle(a.map, b.map));
}
function onMapHtml(p, canAttach = false) {
  const list = p.isNew ? [] : onMaps(p.id);
  // The GM can attach a page to a pin from the page itself (a new person to their city, say).
  const attach = canAttach && !p.isNew && p.category !== 'map' && pinMaps().length && !offline ? `<button type="button" class="wp-onmap-a wp-attach" data-attach>${pinIcon('other')}<span>${list.length ? 'Attach to another pin' : 'Attach to a pin'}</span></button>` : '';
  if (!list.length && !attach) return '';
  return `<div class="wp-onmap">${list.length ? `<span class="muted small">${p.category === 'map' ? 'Part of' : 'On the map'}</span>` : ''}
    ${list.map(({ map, pin, area, name }) => area ? `<a class="wp-onmap-a" href="#p=${esc(map.id)}" data-inarea="${esc(map.id)}|${esc(area)}">${pinIcon('map')}<span>${esc(map.title)} · ${esc(name)}</span></a>` : `<a class="wp-onmap-a" href="#p=${esc(map.id)}&pin=${esc(pin.id)}">${pinIcon('map')}<span>${esc(map.title)}${pin.page !== p.id && pin.map !== p.id ? ' · ' + esc(pinName(pin)) : ''}</span></a>`).join('')}${attach}</div>`;
}
/** The GM's maps that have pins (pages can be attached to those pins). */
const pinMaps = () => (isGm() ? [...pages.values()].filter((m) => m.category === 'map' && canHide(m) && media(m).pins.length).sort(byTitle) : []);
/** Pages attached to a pin, as this user can see them, in the order of the page types. */
function attachedOf(pin, skip) {
  const ids = (pin.pages || []).filter((id) => id !== skip && id !== pin.page);
  const list = ids.map((id) => pages.get(id)).filter(Boolean);
  const order = Object.fromEntries(CATS.map((c, i) => [c.id, i]));
  return list.sort((a, b) => (order[a.category] ?? 99) - (order[b.category] ?? 99) || byTitle(a, b));
}
/** Grouped by page type: [{ cat, items }]. */
function groupByCat(list) {
  const out = [];
  for (const q of list) { const c = CAT[q.category] || CAT.note; let g = out.find((x) => x.cat === c); if (!g) out.push((g = { cat: c, items: [] })); g.items.push(q); }
  return out;
}
/** Pages attached to the pins that open this page: the people of note and events of a city, on the city's page. */
function hereList(p) {
  if (p.isNew || p.category === 'map') return [];
  const seen = new Set(), out = [];
  for (const m of pages.values()) {
    if (m.category !== 'map') continue;
    for (const pin of media(m).pins) if (pin.page === p.id) for (const q of attachedOf(pin, p.id)) if (!seen.has(q.id)) { seen.add(q.id); out.push(q); }
  }
  const order = Object.fromEntries(CATS.map((c, i) => [c.id, i]));
  return out.sort((a, b) => (order[a.category] ?? 99) - (order[b.category] ?? 99) || byTitle(a, b));
}
const attRow = (q, tag = 'a') => {
  const pic = coverOf(q);
  const inner = `${pic ? `<img src="${fileUrl(pic.t || pic.id)}" alt="" loading="lazy">` : `<span class="wat-noimg">${pinIcon('page')}</span>`}<span class="wat-t">${esc(q.title)}</span>${!q.visible ? '<span class="wl-hidden">Hidden</span>' : ''}`;
  return tag === 'a' ? `<a class="wat" href="#p=${esc(q.id)}">${inner}</a>` : `<button type="button" class="wat" data-open="${esc(q.id)}">${inner}</button>`;
};
function hereHtml(p) {
  const list = hereList(p);
  if (!list.length) return '';
  return groupByCat(list).map((g) => `<section class="wm-sec wat-sec"><h3 class="wm-title">${esc(g.cat.label)} <span class="n">${g.items.length}</span></h3>
    <div class="wat-grid">${g.items.map((q) => attRow(q)).join('')}</div></section>`).join('');
}
/** GM: attach this page to a pin on one of their maps. */
function attachToPin(p) {
  const maps = pinMaps();
  if (!maps.length) return;
  const m = modal('Attach to a pin', { cls: 'wpin-modal' });
  m.body.innerHTML = `<form class="wpf">
      <p class="muted small" style="margin:0">“${esc(p.title)}” will show on the pin’s card and on the page the pin opens.</p>
      <label class="wpf-row"><span>Pin</span><select name="pin" required><option value="">Choose a pin…</option>
        ${maps.map((mp) => `<optgroup label="${esc(mp.title)}">${media(mp).pins.slice().sort((a, b) => pinName(a).localeCompare(pinName(b))).map((pin) => {
          const has = (pin.pages || []).includes(p.id) || pin.page === p.id;
          return `<option value="${esc(mp.id)}|${esc(pin.id)}" ${has ? 'disabled' : ''}>${esc(pinName(pin))} · ${esc(pinType(pin).label)}${has ? ' (attached)' : ''}</option>`;
        }).join('')}</optgroup>`).join('')}</select></label>
      <div class="row wpf-btns"><span class="grow"></span><button type="button" class="btn" data-cancel>Cancel</button><button type="submit" class="btn primary">Attach</button></div>
    </form>`;
  const f = $('form', m.body);
  $('[data-cancel]', f).onclick = () => m.close();
  f.onsubmit = (e) => {
    e.preventDefault();
    const [mapId, pinId] = f.elements.namedItem('pin').value.split('|');
    if (!mapId || !pinId) return;
    m.close();
    savePins(mapId, (pins) => pins.map((x) => (x.id === pinId ? { ...x, pages: [...new Set([...(x.pages || []), p.id])] } : x)), 'Attached to the pin', null, true);
  };
}
/** A pin's name: its own, or the title of the page or map it opens, or its kind. */
function pinName(pin) {
  const pg = pin.page && pages.get(pin.page), mp = pin.map && pages.get(pin.map);
  return pin.label || (pg && pg.title) || (mp && mp.title) || pinType(pin).label;
}
function pinCard(map, pin) {
  const t = pinType(pin);
  const link = (id, isMap) => {
    const q = id && pages.get(id);
    if (!q) return '';
    const pic = coverOf(q);
    return `<button type="button" class="wmc-link" data-open="${esc(q.id)}">
      ${pic ? `<img src="${fileUrl(pic.t || pic.id)}" alt="" loading="lazy">` : `<span class="wmc-noimg">${pinIcon(isMap ? 'map' : 'page')}</span>`}
      <span class="wmc-lt"><b>${esc(q.title)}</b><span class="muted tiny">${isMap ? 'Open the map' : 'Read the page'}</span></span><span class="wmc-go">›</span></button>`;
  };
  const slot = pin.img ? `<button type="button" class="hud-pic" data-pzoom aria-label="Show the picture larger"><img src="${fileUrl(pin.img)}" alt=""></button>`
    : canHide(map) && !offline ? `<button type="button" class="hud-pic none" data-paddpic>${pinIcon('picture')}<span>Add picture</span></button>` : '';
  const head = areasOf(map) ? pointHtml(pin, pinName(pin), pin.hide, slot) : `<div class="wmc-head"><span class="wmc-ico" style="--c:${t.color}">${pinIcon(t.id)}</span>
      <div class="wmc-ht"><div class="wmc-title">${esc(pinName(pin))}</div><div class="muted tiny">${esc(t.label)}${pin.hide ? ' · <span class="wl-hidden">Hidden from players</span>' : ''}</div></div></div>
    ${pin.note ? `<div class="wmc-note">${esc(pin.note).replace(/\n/g, '<br>')}</div>` : ''}`;
  return `${head}
    ${link(pin.page, false)}${link(pin.map, true)}
    ${groupByCat(attachedOf(pin)).map((g) => `<div class="wmc-att"><div class="wmc-att-h">${esc(g.cat.label)}</div><div class="wmc-att-list">${g.items.map((q) => attRow(q, 'button')).join('')}</div></div>`).join('')}
    ${canHide(map) && !offline ? `<div class="wmc-gm"><button type="button" class="btn small" data-pedit>Edit</button>
      <button type="button" class="btn small ${pin.hide ? 'primary' : ''}" data-phide>${pin.hide ? 'Reveal to players' : 'Hide from players'}</button></div>` : ''}`;
}
// A map's areas (a city's sections and districts): outlines in a file of their own, names and texts from the GM.
const areaFiles = new Map(); // outline file → Promise of its content
const mapAreas = {};         // map id → the area looked at, to come back to after the page is drawn again
document.addEventListener('click', (e) => { const a = e.target.closest && e.target.closest('[data-inarea]'); if (a) { const [m, k] = a.dataset.inarea.split('|'); mapAreas[m] = k; } });
const areasOf = (p) => { const a = media(p).areas, pic = coverOf(p); return a && pic && a.pic === pic.id ? a : null; };
function loadAreaFile(id) {
  if (!areaFiles.has(id)) areaFiles.set(id, fetch(fileUrl(id), { credentials: 'same-origin' }).then((r) => { if (!r.ok) throw new Error('areas: ' + r.status); return r.json(); }).catch((e) => { areaFiles.delete(id); throw e; }));
  return areaFiles.get(id);
}
function areaCard(p, id, info, live) {
  const x = (areasOf(p).items || {})[id] || {}, q = x.p && pages.get(x.p), name = x.n || (id.includes('-') ? id : info.what + ' ' + id);
  const pic = q && coverOf(q);
  return `<div class="wac-head"><b>${esc(name)}</b><span class="muted tiny">${esc([x.n ? (id.includes('-') ? id : info.what + ' ' + id) : '', info.kind].filter(Boolean).join(' · '))}</span></div>
    ${x.t || info.text ? `<div class="wmc-note">${esc(x.t || info.text).replace(/\n/g, '<br>')}</div>` : ''}
    ${info.open && q ? `<button type="button" class="wmc-link" data-open="${esc(q.id)}">${pic ? `<img src="${fileUrl(pic.t || pic.id)}" alt="" loading="lazy">` : `<span class="wmc-noimg">${pinIcon(q.category === 'map' ? 'map' : 'page')}</span>`}
      <span class="wmc-lt"><b>${esc(q.title)}</b><span class="muted tiny">${q.category === 'map' ? 'Open the map' : 'Read the page'}</span></span><span class="wmc-go">›</span></button>` : ''}
    ${info.open && live && canHide(p) && !offline ? '<div class="wmc-gm"><button type="button" class="btn small" data-aedit>Edit</button></div>' : ''}`;
}
/** The GM's window for an area: its nickname, a few words about it, and the page or map it opens. */
async function editArea(map, id) {
  let geo; try { geo = await loadAreaFile(areasOf(map).geo); } catch (e) { toast('The map’s areas could not be loaded. Check the connection.', 'error'); return; }
  const a = geo.top.find((q) => q.id === id), b = geo.sub.find((q) => q.id === id), cur = (areasOf(map).items || {})[id] || {};
  const pageOpts = CATS.map((c) => {
    const list = [...pages.values()].filter((q) => q.category === c.id && q.id !== map.id).sort(byTitle);
    return list.length ? `<optgroup label="${esc(c.label)}">${list.map((q) => `<option value="${esc(q.id)}" ${q.id === cur.p ? 'selected' : ''}>${esc(q.title)}${!q.visible ? ' (hidden)' : ''}</option>`).join('')}</optgroup>` : '';
  }).join('');
  const m = modal((a ? (geo.what || 'Section') + ' ' : '') + id, { cls: 'wpin-modal' });
  m.body.innerHTML = `<form class="wpf">
      <label class="wpf-row"><span>Nickname</span><input type="text" name="n" maxlength="60" value="${esc(cur.n || '')}" placeholder="${esc(id)}"></label>
      <label class="wpf-row"><span>What is there</span><textarea name="t" rows="3" maxlength="600" placeholder="${esc(a ? a.s : b ? b.t : '')}">${esc(cur.t || '')}</textarea></label>
      <label class="wpf-row"><span>Opens a page or a map</span><select name="p"><option value="">Nothing</option>${pageOpts}</select></label>
      <div class="row wpf-btns"><span class="grow"></span><button type="button" class="btn" data-cancel>Cancel</button><button type="submit" class="btn primary">Save</button></div>
    </form>`;
  const f = $('form', m.body), F = (n) => f.elements.namedItem(n);
  $('[data-cancel]', f).onclick = () => m.close();
  f.onsubmit = (e) => {
    e.preventDefault();
    const next = { n: F('n').value.trim(), t: F('t').value.trim(), p: F('p').value };
    m.close();
    pinQueue = pinQueue.then(async () => {
      const now = pages.get(map.id); if (!now || !areasOf(now)) return;
      const md2 = JSON.parse(JSON.stringify(media(now)));
      md2.areas.items[id] = { ...(md2.areas.items[id] || {}), ...next };
      await save({ ...now, media: md2 }, 'Saved', { stay: true });
    }).catch(() => {});
  };
}
/** The areas for mountMap (both here and in the editor's Preview). */
function areaOpts(el, p, live) {
  const a = areasOf(p);
  if (!a) return null;
  const item = (id) => (a.items || {})[id] || {};
  return {
    load: () => loadAreaFile(a.geo), name: (id) => item(id).n || '', close: (id) => (item(id).c ? fileUrl(item(id).c) : ''),
    list: live ? $('.wmap-arealist', el) : null,
    card: (id, info) => areaCard(p, id, info, live),
    wireCard: (c, id) => {
      $$('[data-open]', c).forEach((b) => (b.onclick = () => go(b.dataset.open)));
      const e = $('[data-aedit]', c); if (e) e.onclick = () => editArea(p, id);
    },
    open: live ? mapAreas[p.id] || null : null,
    onArea: live ? (id) => { mapAreas[p.id] = id; if (screenOn && screenFollow) screenPost({ type: 'area', map: p.id, area: id }); } : null,
  };
}
/** The coloured ground over a map (who controls what), for the GM: its name and its shapes. */
function groundOf(p, live) {
  const a = areasOf(p), l = live && a && canHide(p) && Array.isArray(a.lay) && a.lay[0];
  return l && l.f ? { name: l.n || 'Factions', load: () => loadAreaFile(l.f) } : null;
}
/** Draws the map of a map page into its .wmap-host. `live`: the page as read (pins can be edited), not the editor's Preview. */
function mountMapPage(el, p, { live = false } = {}) {
  const host = $('.wmap-host', el), pic = coverOf(p);
  if (!host || !pic) return;
  const m = media(p);
  const focusPin = live ? pinFromHash() : null;
  if (focusPin) history.replaceState('', '', '#p=' + p.id); // centred once, not again on every redraw
  const ctl = mountMap(host, {
    src: fileUrl(pic.id), low: pic.t ? fileUrl(pic.t) : '', w: pic.w, h: pic.h, pins: m.pins,
    label: pinName, hud: !!areasOf(p),
    card: (pin) => pinCard(p, pin),
    wireCard: (c, pin) => {
      $$('[data-open]', c).forEach((b) => (b.onclick = () => go(b.dataset.open)));
      const e = $('[data-pedit]', c); if (e) e.onclick = () => editPin(p, pin);
      const z = $('[data-pzoom]', c); if (z) z.onclick = () => openGallery([{ id: pin.img }], 0, pinName(pin));
      const a = $('[data-paddpic]', c);
      if (a) a.onclick = async () => {
        const busy = (on) => { a.disabled = on; a.lastChild.textContent = on ? 'Adding…' : 'Add picture'; };
        const got = await pinPicture(p.id, busy);
        if (!got) return;
        busy(true);
        const both = await picToPage(pin.page, got.file);
        savePins(p.id, (pins) => pins.map((x) => (x.id === pin.id ? { ...x, img: got.id } : x)), both ? 'Picture added here and to its page' : 'Picture added', pin.id);
      };
      const h = $('[data-phide]', c);
      if (h) h.onclick = () => savePins(p.id, (pins) => pins.map((x) => (x.id === pin.id ? { ...x, hide: !x.hide } : x)),
        pin.hide ? (p.visible ? 'The players can see this pin now' : 'Shown once you reveal the map') : 'Hidden from the players', pin.id);
    },
    state: mapStates[p.id], onState: (st) => { mapStates[p.id] = st; },
    focus: focusPin, open: live ? reopenPin : null,
    list: live ? $('.wmap-places', el) : null,
    areas: areaOpts(el, p, live), ruler: live && canHide(p), ground: groundOf(p, live),
    onPlace: (x, y) => editPin(p, null, x, y),
    onMove: (id, x, y) => savePins(p.id, (pins) => pins.map((q) => (q.id === id ? { ...q, x, y } : q)), 'Pin moved'),
    onEditPin: (pin) => editPin(p, pin),
    onEditToggle: live && canHide(p) && !offline ? () => setEdit(mapEditFor !== p.id) : null,
    onView: live ? (v) => { liveView = v; if (screenOn && screenFollow) screenPost({ type: 'view', map: p.id, view: v }); } : null,
    onCard: live ? (id) => {
      if (!screenOn || !screenFollow) return;
      const pin = id && media(p).pins.find((x) => x.id === id);
      screenPost({ type: 'card', map: p.id, pin: pin && !pin.hide ? id : null });
    } : null,
    max: live && mapMaxFor === p.id, onMax: live ? (on) => { mapMaxFor = on ? p.id : null; } : null,
  });
  mapCtl = ctl;
  const btn = live ? $('#wPins', el) : null;
  function setEdit(on) {
    mapEditFor = on ? p.id : null; ctl.setEdit(on);
    if (btn) { btn.setAttribute('aria-pressed', String(on)); btn.classList.toggle('primary', on); btn.lastChild.textContent = on ? ' Done' : ' Edit pins'; }
  }
  if (btn) btn.onclick = () => setEdit(mapEditFor !== p.id);
  if (live && mapEditFor === p.id) setEdit(true);
  if (live) {
    liveMap = p; liveView = ctl.getView();
    wireScreenButtons(el);
    if (screenOn && screenFollow) sendScreen();
  }
}

// ------------------------------------------------------------------ the 2nd screen
// A window with only the map, as the players see it, for a TV or monitor on the GM's computer (HDMI). This page tells it
// which map to show, where it's looked at and which pin's card is open (BroadcastChannel: same computer, instant).
let screenCh = null, screenChFor = null, screenOn = false;
// The 2nd-screen window itself (from window.open, or its hello after this page reloads): a click here can hand it the
// right to go full screen (Chrome, Edge). screenFull: what it last said; askFullUntil: open it full screen when it's ready.
let screenWin = null, screenFull = false, askFullUntil = 0;
window.addEventListener('message', (e) => {
  if (e.origin === location.origin && e.data && e.data.type === 'mapscreen-hello' && e.data.party === partyId) { screenWin = e.source; refreshScreenButtons(); findTv(); }
});
// ---- the other screen (the TV). Chrome and Edge can open a window on it and go full screen there (the Window Management
// API), once the GM allows "Manage windows on all your displays". tvAt: where the TV is, once known.
let tvAt = null;
const canPlace = () => 'getScreenDetails' in window;
/** 'granted', 'denied', 'prompt' (not asked yet) or 'unsupported' (Firefox, Safari). */
async function placePerm() {
  if (!canPlace()) return 'unsupported';
  if (!navigator.permissions) return 'prompt';
  for (const name of ['window-management', 'window-placement']) { // its older name, Chrome 100–110
    try { return (await navigator.permissions.query({ name })).state; } catch (e) { /* not this name */ }
  }
  return 'prompt';
}
const sameScreen = (a, b) => !!a && !!b && a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height;
/** The screen this page isn't on (an external one before the laptop's own), and how many screens there are. Only once allowed. */
async function otherScreen() {
  const sd = await window.getScreenDetails();
  const others = sd.screens.filter((x) => !sameScreen(x, sd.currentScreen));
  return { other: others.find((x) => x.isInternal === false) || others[0] || null, count: sd.screens.length };
}
async function findTv() {
  try { if (await placePerm() === 'granted') { const o = (await otherScreen()).other; tvAt = o ? { left: o.left, top: o.top } : null; } } catch (e) { /* ignore */ }
}
/** Whether the 2nd-screen window sits on another screen than this one (so full screen there doesn't cover this). */
function screenElsewhere() {
  try {
    const s = window.screen, l = s.availLeft || 0, t = s.availTop || 0;
    const x = screenWin.screenX + screenWin.outerWidth / 2, y = screenWin.screenY + screenWin.outerHeight / 2;
    return x < l || x > l + s.width || y < t || y > t + s.height;
  } catch (e) { return false; }
}
/** Hands full screen to the 2nd-screen window. Needs a click on this page a moment before (or the one that opened it). */
function screenGoFull() {
  if (!screenWin || screenWin.closed) return false;
  // With tvAt the window goes full screen on the TV even if it opened (or was dragged) onto this screen.
  try { screenWin.postMessage({ type: 'mapscreen-full', at: tvAt }, { targetOrigin: location.origin, delegate: 'fullscreen' }); return true; } catch (e) { return false; }
}
let screenFollow = (() => { try { return sessionStorage.getItem('pf2e.screenFollow') !== '0'; } catch (e) { return true; } })();
function screenChannel() {
  if (!('BroadcastChannel' in window) || !partyId) return null;
  if (screenChFor !== partyId) {
    if (screenCh) screenCh.close();
    screenOn = false;
    screenCh = new BroadcastChannel('pf2e-mapscreen-' + partyId); screenChFor = partyId;
    screenCh.onmessage = (e) => {
      const m = e.data || {};
      if (m.type === 'ready') {
        const was = screenOn; screenOn = true; screenFull = !!m.full;
        refreshScreenButtons(); if (screenFollow) sendScreen();
        if (Date.now() < askFullUntil) { askFullUntil = 0; if (!screenGoFull()) toast('It’s on the other screen: press “Full screen there” to fill it.'); }
      } else if (m.type === 'fs') {
        screenFull = !!m.full; refreshScreenButtons();
        if (m.asked && !m.full) toast('The TV window couldn’t go full screen by itself. Click it once (or press F11 there).');
      } else if (m.type === 'bye') { screenOn = false; screenFull = false; refreshScreenButtons(); }
      else if (m.type === 'cantclose') { screenOn = true; refreshScreenButtons(); toast('The browser won’t let the page close that window: click it on the TV and press Alt + F4.'); }
    };
    screenCh.postMessage({ type: 'who' });
  }
  return screenCh;
}
function screenPost(m) { const c = screenChannel(); if (c) c.postMessage(m); }
/** A map as players see it: no hidden pins or pictures, no GM notes. */
function forPlayers(p) {
  const m = media(p), show = (x) => !x.hide;
  return { id: p.id, title: p.title, category: p.category, media: { pics: m.pics.filter(show), pins: m.pins.filter(show), ...(m.areas ? { areas: { ...m.areas, lay: undefined } } : {}) } };
}
function sendScreen() {
  if (!liveMap || !screenOn) return;
  const shared = [...pages.values()].filter((q) => q.visible).map((q) => ({ id: q.id, title: q.title, category: q.category, cover: coverOf(q) }));
  screenPost({ type: 'show', map: forPlayers(liveMap), pages: shared, view: liveView, area: mapAreas[liveMap.id] || null });
}
function screenButtons() {
  if (!('BroadcastChannel' in window)) return '';
  return `<button type="button" class="btn small" id="wScreen" title="Open this map in a window for a TV or second monitor: players' view, no hidden pins">${SCREEN_ICON}<span>${screenOn ? ' Show this map there' : ' Show on 2nd screen'}</span></button>
    <button type="button" class="btn small" id="wScreenFs" title="Make the 2nd-screen window full screen" ${fsBtnShown() ? '' : 'hidden'}>${FS_ICON}<span> Full screen there</span></button>
    <button type="button" class="btn small" id="wScreenClose" title="Close the map window on the TV" ${screenOn ? '' : 'hidden'}>${CLOSE_ICON}<span> Close 2nd screen</span></button>
    <label class="small wmap-follow" ${screenOn ? '' : 'hidden'}><input type="checkbox" id="wFollow" ${screenFollow ? 'checked' : ''}> Follow me</label>`;
}
const fsBtnShown = () => screenOn && !screenFull && !!screenWin && !screenWin.closed;
const FS_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>';
const CLOSE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const SCREEN_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg>';
function refreshScreenButtons() {
  const b = $('#wScreen'), f = $('.wmap-follow');
  if (b) b.lastChild.textContent = screenOn ? ' Show this map there' : ' Show on 2nd screen';
  if (f) f.hidden = !screenOn;
  const fb = $('#wScreenFs'); if (fb) fb.hidden = !fsBtnShown();
  const cb = $('#wScreenClose'); if (cb) cb.hidden = !screenOn;
}
function wireScreenButtons(el) {
  screenChannel();
  const b = $('#wScreen', el), f = $('#wFollow', el);
  if (b) b.onclick = () => {
    // Already open: show this map there, and full screen again if it isn't (the click counts for that too).
    if (screenOn) { sendScreen(); if (!screenFull && (screenElsewhere() || tvAt)) screenGoFull(); toast('Showing it on the 2nd screen'); return; }
    openScreen();
  };
  const fb = $('#wScreenFs', el);
  if (fb) fb.onclick = () => { if (!screenGoFull()) toast('Click the 2nd-screen window once (or press F11 there).'); };
  // Closes the TV window from here: directly when this page opened it, else it's asked to close itself (and says if it can't).
  const cb = $('#wScreenClose', el);
  if (cb) cb.onclick = () => {
    try { if (screenWin && !screenWin.closed) screenWin.close(); } catch (e) { /* not ours to close */ }
    screenPost({ type: 'close' });
    screenOn = false; screenFull = false; screenWin = null;
    refreshScreenButtons();
  };
  if (f) f.onchange = () => {
    screenFollow = f.checked;
    try { sessionStorage.setItem('pf2e.screenFollow', screenFollow ? '1' : '0'); } catch (e) { /* ignore */ }
    if (screenFollow) sendScreen();
  };
}
/** Opens the 2nd-screen window on the TV, full screen, where the browser can (Chrome, Edge, once allowed). The first time,
 * a short window asks for that permission before anything opens, so the browser's question isn't hidden behind the
 * new window. ready: the permission question is settled (answered, or skipped with "Just open a window"). */
async function openScreen(ready = false) {
  if (!liveMap) return;
  const state = await placePerm();
  if (state === 'prompt' && !ready) { screenSetup(); return; }
  let o = null, count = 0;
  if (state === 'granted') { try { ({ other: o, count } = await otherScreen()); } catch (e) { /* ignore */ } }
  tvAt = o ? { left: o.left, top: o.top } : null;
  const url = `mapscreen.html?party=${encodeURIComponent(partyId)}&map=${encodeURIComponent(liveMap.id)}`;
  const w = window.open(url, 'pf2e-mapscreen', o
    ? `popup,left=${o.availLeft},top=${o.availTop},width=${o.availWidth},height=${o.availHeight}` : 'popup,width=1280,height=760');
  if (!w) { toast('The browser blocked the new window. Allow pop-ups for this site, then try again.', 'error'); return; }
  // A window already open from before keeps its place when reused: move it too.
  if (o) { try { w.moveTo(o.availLeft, o.availTop); w.resizeTo(o.availWidth, o.availHeight); } catch (e) { /* ignore */ } }
  screenWin = w; screenFull = false;
  if (o) { askFullUntil = Date.now() + 4500; toast('Opening the map full screen on the TV…'); return; }
  if (state === 'granted') toast(count < 2 ? 'The browser sees only one screen. If the TV shows the same picture as this screen, press Windows + P and pick “Extend”, then try again.'
    : 'Drag the new window onto the TV, then press “Full screen there”.', count < 2 ? 'error' : undefined);
  else if (state === 'denied') toast('This browser is set to block “Window management” for this site, so the window opened here. Allow it in the site settings (the icon left of the address), or drag the window onto the TV.', 'error');
  else if (state === 'unsupported') toast('This browser can’t put windows on another screen (Chrome and Edge can). Drag the window onto the TV, then press “Full screen there”.');
  else toast('Drag the new window onto the TV, then press “Full screen there”.');
}
/** The first time: ask the browser for "Manage windows on all your displays", then open the map on the TV. */
function screenSetup() {
  const m = modal('Show the map on the TV', { cls: 'screen-setup' });
  const ask = () => {
    m.body.innerHTML = `<p>To open the map straight on the TV and fill it, the browser needs your OK to put windows on your other screen.
      It asks once: choose <b>Allow</b> on “Manage windows on all your displays”.</p>
      <div class="row"><button type="button" class="btn ghost" data-here>Just open a window</button><span class="grow"></span><button type="button" class="btn primary" data-allow>Allow and open</button></div>`;
    $('[data-here]', m.body).onclick = () => { m.close(); openScreen(true); };
    $('[data-allow]', m.body).onclick = async (e) => {
      e.currentTarget.disabled = true;
      try { await window.getScreenDetails(); } catch (err) { /* blocked or dismissed: told below */ }
      const st = await placePerm();
      if (st === 'granted') {
        // Still within the click: open now. Otherwise (the answer took a while) one more click, so the browser lets it open.
        if (!navigator.userActivation || navigator.userActivation.isActive) { m.close(); openScreen(true); return; }
        m.body.innerHTML = `<p>Allowed. From now on the map opens on the TV, full screen, straight away.</p>
          <div class="row"><span class="grow"></span><button type="button" class="btn primary" data-open>Open it on the TV</button></div>`;
        $('[data-open]', m.body).onclick = () => { m.close(); openScreen(true); };
      } else if (st === 'denied') {
        m.body.innerHTML = `<p>The browser is blocking it for this site. To allow it: click the icon left of the address bar, then
          <b>Site settings</b> → <b>Window management</b> → <b>Allow</b>, and press “Show on 2nd screen” again.</p>
          <div class="row"><span class="grow"></span><button type="button" class="btn" data-here>Just open a window</button></div>`;
        $('[data-here]', m.body).onclick = () => { m.close(); openScreen(true); };
      } else ask(); // the question was closed without an answer: ask again
    };
  };
  ask();
}
/** Saves a map's pins, one change after another, always on top of the map as it was last saved. */
let pinQueue = Promise.resolve();
function savePins(mapId, change, msg, reopen = null, here = false) {
  pinQueue = pinQueue.then(async () => {
    const cur = pages.get(mapId); if (!cur) return;
    const m = JSON.parse(JSON.stringify(media(cur)));
    m.pins = change(m.pins);
    reopenPin = reopen;
    try { await save({ ...cur, media: m }, msg, { stay: true, here }); } finally { reopenPin = null; }
  }).catch(() => {});
  return pinQueue;
}
/** Lets the GM pick a picture for a pin and adds it to the map's files. Answers {id, file}, or null when nothing was added. */
async function pinPicture(mapId, busy) {
  const file = (await pickFiles('image/*', false))[0];
  if (!file) return null;
  busy(true);
  try {
    const r = await api('world_upload', { party: partyId, page: mapId, data: await shrink(file, 1000) }, {}, 60000);
    if (W.usage) W.usage.bytes += r.bytes || 0;
    return { id: r.id, file };
  } catch (e) { toast(e.message, 'error'); return null; } finally { busy(false); }
}
/** Adds a pin's new picture to the page the pin opens as well, after the pictures it has (the first one is its cover).
 *  Always on top of the page as last saved. Answers whether it was added; the page itself isn't drawn again here. */
async function picToPage(pageId, file) {
  let q = pageId && pages.get(pageId);
  if (!q || q.category === 'map') return false;
  try {
    const im = await shrink(file, 2000, 480);
    const a = await api('world_upload', { party: partyId, page: q.id, data: im.full }, {}, 60000);
    const b = await api('world_upload', { party: partyId, page: q.id, data: im.small }, {}, 60000);
    if (W.usage) W.usage.bytes += (a.bytes || 0) + (b.bytes || 0);
    for (let tries = 0; ; tries++) {
      const m = JSON.parse(JSON.stringify(media(q)));
      m.pics.push({ id: a.id, t: b.id, cap: '', w: a.w || im.w, h: a.h || im.h, hide: false });
      try {
        const r = await api('world_save', { party: partyId, id: q.id, title: q.title, category: q.category, body: q.body || '', secret: q.secret || '', visible: !!q.visible, version: q.version, media: m });
        pages.set(r.page.id, r.page); markSeen(r.page);
        return true;
      } catch (e) {
        if (tries > 2 || !((e instanceof ConflictError || e.status === 409) && e.info && e.info.page)) throw e;
        q = e.info.page; // changed elsewhere since it was loaded: add the picture to that version
      }
    }
  } catch (e) { toast(`The picture was not added to “${q.title}”: ${e.message}`, 'error'); return false; }
}
/** The window for adding or changing a pin. */
function editPin(map, pin, x, y) {
  const isNewPin = !pin;
  const cur = pin ? { ...pin, type: pinType(pin).id } : { id: randHex().slice(0, 8), x, y, type: 'location', label: '', note: '', page: '', map: '', hide: true };
  const opt = (q, sel) => `<option value="${esc(q.id)}" ${q.id === sel ? 'selected' : ''}>${esc(q.title)}${!q.visible ? ' (hidden)' : ''}</option>`;
  const pageOpts = CATS.filter((c) => c.id !== 'map').map((c) => {
    const list = [...pages.values()].filter((q) => q.category === c.id).sort(byTitle);
    return list.length ? `<optgroup label="${esc(c.label)}">${list.map((q) => opt(q, cur.page)).join('')}</optgroup>` : '';
  }).join('');
  const maps = [...pages.values()].filter((q) => q.category === 'map' && q.id !== map.id).sort(byTitle);
  const m = modal(isNewPin ? 'New pin' : 'Pin', { cls: 'wpin-modal' });
  m.body.innerHTML = `<form class="wpf">
      <label class="wpf-row"><span>Name</span><input type="text" name="label" maxlength="80" value="${esc(cur.label)}" placeholder="Or leave empty to use the page’s title"></label>
      <label class="wpf-row"><span>Type</span><span class="wpf-kind"><span class="wpf-ico" style="--c:${pinType(cur).color}">${pinIcon(cur.type)}</span>
        <select name="type">${(areasOf(map) ? POINT_TYPES.concat(cur.type === 'city' ? PIN_TYPES.filter((t) => t.id === 'city') : []) : PIN_TYPES).map((t) => `<option value="${t.id}" ${t.id === cur.type ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}</select></span></label>
      <label class="wpf-row"><span>Opens a page</span><select name="page"><option value="">Nothing</option>${pageOpts}</select></label>
      ${maps.length ? `<label class="wpf-row"><span>Opens a map</span><select name="map"><option value="">Nothing</option>${maps.map((q) => opt(q, cur.map)).join('')}</select></label>` : ''}
      <div class="wpf-row"><span>Attached pages</span><div class="wpf-att"></div>
        <select name="attach" aria-label="Attach a page"></select>
        <span class="muted tiny">People, events and other pages shown on the pin and on the page it opens.</span></div>
      <label class="wpf-row"><span>Note</span><textarea name="note" rows="3" maxlength="600" placeholder="A line or two shown on the pin">${esc(cur.note)}</textarea></label>
      ${areasOf(map) ? '<div class="wpf-row"><span>Picture</span><div class="wpf-pic"></div></div>' : ''}
      <label class="wpf-check"><input type="checkbox" name="hide" ${cur.hide ? 'checked' : ''}> Hidden from players</label>
      <div class="row wpf-btns">${isNewPin ? '' : '<button type="button" class="btn ghost danger-text" data-del>Delete pin</button>'}<span class="grow"></span>
        <button type="button" class="btn" data-cancel>Cancel</button><button type="submit" class="btn primary">${isNewPin ? 'Add pin' : 'Save'}</button></div>
    </form>`;
  const f = $('form', m.body), F = (n) => f.elements.namedItem(n);
  const ico = $('.wpf-ico', f), typeSel = F('type'), mapSel = F('map');
  // Attached pages: chips with × to take one off, and a list to add another.
  let att = (cur.pages || []).filter((id) => pages.has(id));
  const attBox = $('.wpf-att', f), attSel = F('attach');
  const drawAtt = () => {
    attBox.innerHTML = att.length ? att.map((id) => { const q = pages.get(id); return `<span class="wpf-chip"><span class="muted tiny">${esc(CAT[q.category]?.one || 'Page')}</span> ${esc(q.title)}<button type="button" data-unatt="${esc(id)}" aria-label="Take off ${esc(q.title)}">×</button></span>`; }).join('') : '<span class="muted small">None yet</span>';
    $$('[data-unatt]', attBox).forEach((b) => (b.onclick = () => { att = att.filter((x) => x !== b.dataset.unatt); drawAtt(); }));
    attSel.innerHTML = `<option value="">+ Attach a page…</option>${CATS.filter((c) => c.id !== 'map').map((c) => {
      const list = [...pages.values()].filter((q) => q.category === c.id && !att.includes(q.id)).sort(byTitle);
      return list.length ? `<optgroup label="${esc(c.label)}">${list.map((q) => opt(q, '')).join('')}</optgroup>` : '';
    }).join('')}`;
  };
  attSel.onchange = () => { if (attSel.value) { att.push(attSel.value); drawAtt(); } };
  drawAtt();
  // Its picture, shown in the window beside the name and text.
  let img = cur.img || '', fresh = null; // fresh: the file picked just now, for the page it opens
  const picBox = $('.wpf-pic', f), submit = $('[type=submit]', f);
  const drawPic = () => {
    if (!picBox) return;
    picBox.innerHTML = `${img ? `<img src="${fileUrl(img)}" alt="">` : ''}<button type="button" class="btn small" data-pick>${img ? 'Change picture' : 'Add picture'}</button>${img ? '<button type="button" class="btn small ghost" data-nopic>Remove</button>' : ''}`;
    const b = $('[data-pick]', picBox), n = $('[data-nopic]', picBox);
    b.onclick = async () => { const got = await pinPicture(map.id, (on) => { b.disabled = submit.disabled = on; b.textContent = on ? 'Adding…' : 'Add picture'; }); if (got) { img = got.id; fresh = got.file; } drawPic(); };
    if (n) n.onclick = () => { img = ''; fresh = null; drawPic(); };
  };
  drawPic();
  typeSel.onchange = () => { const t = pinType({ type: typeSel.value }); ico.style.setProperty('--c', t.color); ico.innerHTML = pinIcon(t.id); };
  $('[data-cancel]', f).onclick = () => m.close();
  const del = $('[data-del]', f);
  if (del) del.onclick = async () => {
    if (!(await confirmBox(`Delete the pin “${pinName(cur)}”?`))) return;
    m.close();
    savePins(map.id, (pins) => pins.filter((q) => q.id !== cur.id), 'Pin deleted');
  };
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (submit.disabled) return;
    const next = { ...cur, label: F('label').value.trim(), type: typeSel.value, page: F('page').value, map: mapSel ? mapSel.value : '', note: F('note').value.trim(), hide: F('hide').checked };
    // Pages this user can't see (none, for the GM) stay attached.
    next.pages = [...new Set(att.concat((cur.pages || []).filter((id) => !pages.has(id))))];
    if (!next.pages.length) delete next.pages;
    if (img) next.img = img; else delete next.img;
    let both = false;
    if (fresh && next.page) { submit.disabled = true; submit.textContent = 'Adding the picture…'; both = await picToPage(next.page, fresh); }
    m.close();
    savePins(map.id, (pins) => (isNewPin ? pins.concat([next]) : pins.map((q) => (q.id === cur.id ? next : q))), (isNewPin ? 'Pin added' : 'Pin saved') + (both ? ', picture added to its page too' : ''), isNewPin ? null : cur.id);
  };
  setTimeout(() => { if (isNewPin) F('label').focus(); }, 50);
}

/** Pictures in a window over the page: one at a time, with arrows, swiping and the arrow keys. */
function openGallery(list, start, title) {
  let i = Math.max(0, Math.min(list.length - 1, start || 0));
  const onKey = (e) => {
    const all = document.querySelectorAll('.modal-back');
    if (all[all.length - 1] !== m.el) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); } else if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
  };
  const m = modal(title || 'Picture', { wide: true, cls: 'wp-lightbox', onClose: () => document.removeEventListener('keydown', onKey, true) });
  const many = list.length > 1;
  m.body.innerHTML = `<div class="lb">
      <div class="lb-stage"><img alt="">${many ? '<button type="button" class="lb-nav prev" aria-label="Previous picture">‹</button><button type="button" class="lb-nav next" aria-label="Next picture">›</button>' : ''}</div>
      <div class="lb-foot"><span class="lb-cap"></span>${many ? '<span class="lb-n muted small"></span>' : ''}</div></div>`;
  const img = $('img', m.body), cap = $('.lb-cap', m.body), n = $('.lb-n', m.body);
  const show = () => {
    const x = list[i];
    img.src = fileUrl(x.id); img.alt = x.cap || '';
    cap.textContent = x.cap || '';
    if (n) n.textContent = `${i + 1} / ${list.length}`;
    if (many) { const nx = new Image(); nx.src = fileUrl(list[(i + 1) % list.length].id); }
  };
  const step = (d) => { if (!many) return; i = (i + d + list.length) % list.length; show(); };
  if (many) { $('.lb-nav.prev', m.body).onclick = () => step(-1); $('.lb-nav.next', m.body).onclick = () => step(1); }
  let x0 = null, y0 = 0;
  const stage = $('.lb-stage', m.body);
  stage.addEventListener('touchstart', (e) => { if (e.touches.length === 1) { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; } else x0 = null; }, { passive: true });
  stage.addEventListener('touchend', (e) => {
    if (x0 == null) return;
    const t = e.changedTouches[0], dx = t.clientX - x0, dy = t.clientY - y0;
    x0 = null;
    if (Math.abs(dx) > 50 && Math.abs(dy) < 90) step(dx < 0 ? 1 : -1);
  }, { passive: true });
  document.addEventListener('keydown', onKey, true);
  show();
}

/** Clicks on a page's pictures, documents and the GM's hide switches. `p` is the page (or the draft in Preview). */
function wireMedia(el, p) {
  const m = media(p);
  $$('[data-gal]', el).forEach((b) => (b.onclick = () => openGallery(m.pics, Number(b.dataset.gal), p.title)));
  $$('[data-doc]', el).forEach((b) => (b.onclick = () => {
    const x = m.docs[Number(b.dataset.doc)];
    if (x) openPdf({ url: fileUrl(x.id), dl: dlUrl(x.id), name: x.name, pages: x.pages });
  }));
  $$('[data-qhide]', el).forEach((b) => (b.onclick = async () => {
    const [kind, i] = b.dataset.qhide.split(':');
    const next = JSON.parse(JSON.stringify(m));
    const x = next[kind] && next[kind][Number(i)];
    if (!x) return;
    x.hide = !x.hide;
    b.disabled = true;
    await save({ ...p, media: next }, x.hide ? 'Hidden from the players' : (p.visible ? 'The players can see it now' : 'Shown once you reveal the page'), { stay: true });
  }));
}

// The GM's own pages are revealed to / hidden from the players; a player's page is shared with the party or kept between them and the GM.
function visLabel(p, show) {
  if (isGm() && p.author === W.me) return show ? 'Reveal to players' : 'Hide from players';
  if (isGm()) return show ? 'Share with the party' : 'Hide from the party';
  return show ? 'Share with the party' : 'Make private';
}
function visDone(p, show) {
  if (isGm() && p.author === W.me) return show ? 'Revealed to the players' : 'Hidden from the players';
  if (isGm()) return show ? 'Shared with the party' : 'Only its author and you can see it now';
  return show ? 'Shared with the party' : 'Only you and the GM can see it now';
}
function wireBack(el) { $$('[data-back]', el).forEach((b) => (b.onclick = () => go(null))); }
function wireBody(el, p) {
  $$('[data-newtitle]', el).forEach((b) => (b.onclick = () => { if (!editing && !offline) newPage(b.dataset.newtitle); }));
  $$('.wp-img', el).forEach((b) => (b.onclick = () => openGallery([{ id: b.dataset.img, cap: b.dataset.cap || '' }], 0, b.dataset.cap || 'Picture')));
  if (p) wireMedia(el, p);
}

async function onHash() {
  if (editing && dirty) {
    if (!(await confirmBox('Leave this page without saving your changes?'))) { history.pushState('', '', '#p=' + editing.id); return; }
  }
  editing = null; dirty = false;
  const grid = $('.world-grid');
  // On a phone the list and the page take turns on the screen: coming back to the list returns to where you were in it.
  const phone = window.matchMedia('(max-width: 799px)').matches;
  if (grid && phone && !grid.classList.contains('page-open')) listY = window.scrollY;
  if (grid) grid.classList.toggle('page-open', !!pageFromHash());
  renderSide(); renderMain();
  if (pageFromHash()) toTop();
  else if (phone) window.scrollTo(0, listY);
}
let listY = 0;

// ------------------------------------------------------------------ editing
function newPage(title) {
  const cat = filter.cat !== 'all' && (filter.cat !== 'map' || isGm()) ? filter.cat : isGm() ? 'npc' : 'note';
  editing = { id: (uid() + uid()).replace(/[^A-Za-z0-9_-]/g, '') || ('p' + Date.now()), title: typeof title === 'string' ? title : '', category: cat, body: '', secret: '', visible: !isGm(), media: { pics: [], docs: [], pins: [], main: false }, isNew: true };
  dirty = false; uploads = 0; upMsg = '';
  const grid = $('.world-grid'); if (grid) grid.classList.add('page-open');
  renderMain();
  const t = $('#wTitle'); if (t && !t.value) t.focus(); else if ($('#wBody')) $('#wBody').focus();
  toTop();
}
/** Brings the top of the page panel into view (after opening, saving, or starting a page from far down). */
function toTop() {
  const m = $('#wMain'); if (!m) return;
  const y = m.getBoundingClientRect().top + window.scrollY - 70;
  if (window.matchMedia('(max-width: 799px)').matches) window.scrollTo(0, 0);
  else if (m.getBoundingClientRect().top < 0) window.scrollTo(0, Math.max(0, y));
}
function startEdit(p) {
  editing = { id: p.id, title: p.title, category: p.category, body: p.body, secret: p.secret || '', visible: p.visible, media: JSON.parse(JSON.stringify(media(p))), version: p.version, author: p.author };
  dirty = false; uploads = 0; upMsg = '';
  renderMain();
}

let lastTa = null;
let tab = 'write';
function renderEditor(el) {
  const d = editing;
  const mineOrNew = d.isNew || d.author === W.me;
  el.innerHTML = `
    <div class="wp-head">
      <div class="wp-cat">${d.isNew ? 'New page' : 'Editing'}</div>
      <input type="text" id="wTitle" class="wp-title-in" placeholder="Title (a name, a place, “Session 12”…)" maxlength="150" value="${esc(d.title)}" aria-label="Title">
      <div class="row wp-ed-row">
        <label class="small">Type <select id="wCat">${CATS.filter((c) => c.id !== 'map' || isGm() || d.category === 'map').map((c) => `<option value="${c.id}" ${d.category === c.id ? 'selected' : ''}>${c.one}</option>`).join('')}</select></label>
        <label class="small" title="Pages in the same folder are listed together. Write Vampires/Clans for a part of a folder.">Folder <input type="text" id="wGrp" list="wGrps" maxlength="80" placeholder="None" value="${esc((d.media && d.media.grp) || '')}"></label>
        <datalist id="wGrps">${[...new Set([...pages.values()].map((p) => media(p).grp).filter(Boolean))].sort().map((x) => `<option value="${esc(x)}"></option>`).join('')}</datalist>
        ${isGm() && mineOrNew
          ? `<label class="small wp-vis"><input type="checkbox" id="wVisIn" ${d.visible ? 'checked' : ''}> Players can see it</label>`
          : !isGm() ? `<label class="small">Who sees it <select id="wVisSel"><option value="1" ${d.visible ? 'selected' : ''}>The whole party</option><option value="0" ${d.visible ? '' : 'selected'}>Only me and the GM</option></select></label>` : ''}
      </div>
    </div>
    <div class="wp-tabs" role="tablist"><button type="button" role="tab" data-tab="write" aria-selected="${tab === 'write'}">Write</button><button type="button" role="tab" data-tab="preview" aria-selected="${tab === 'preview'}">Preview</button></div>
    <div class="wp-write" ${tab === 'write' ? '' : 'hidden'}>
      <div class="wp-tools" role="toolbar" aria-label="Formatting">
        <button type="button" data-fmt="b" title="Bold"><b>B</b></button><button type="button" data-fmt="i" title="Italic"><i>I</i></button>
        <button type="button" data-fmt="h" title="Heading">H</button><button type="button" data-fmt="ul" title="List">• List</button>
        <button type="button" data-fmt="link" title="Link to another page: [[Page title]]">[[ Page ]]</button>
        <button type="button" data-fmt="img" title="Put a picture inside the text, where the cursor is">+ Picture in text</button>
      </div>
      <textarea id="wBody" class="wp-ta" placeholder="Write here. **bold**, *italic*, # heading, - list, [[Another page]] links to it.">${esc(d.body)}</textarea>
      <div class="wm-ed" id="wMedia"></div>
      <div class="wm-ed" id="wPinsEd"></div>
      ${isGm() ? `<div class="wp-secret-ed"><div class="wp-secret-h">GM only · players never see this</div><textarea id="wSecret" class="wp-ta small-ta" placeholder="Secrets, stat notes, what’s really going on…">${esc(d.secret || '')}</textarea></div>` : ''}
    </div>
    <div class="wp-preview" ${tab === 'preview' ? '' : 'hidden'}>${tab === 'preview' ? pageHtml(d) : ''}</div>
    <div class="row wp-save">
      <button type="button" class="btn primary" id="wSave" ${uploads ? 'disabled' : ''}>${uploads ? 'Adding files…' : d.isNew ? 'Save page' : 'Save'}</button>
      <button type="button" class="btn" id="wCancel">Cancel</button>
      <span class="grow"></span><span class="muted tiny" id="wHint"></span>
    </div>`;
  const ta = $('#wBody', el), sec = $('#wSecret', el);
  lastTa = ta;
  const grow = (x) => { if (!x) return; x.style.height = 'auto'; x.style.height = Math.max(x === sec ? 90 : 220, x.scrollHeight + 4) + 'px'; };
  [ta, sec].forEach((x) => { if (!x) return; grow(x); x.oninput = () => { dirty = true; collect(); grow(x); }; x.onfocus = () => (lastTa = x); });
  $('#wTitle', el).oninput = () => { dirty = true; collect(); };
  $('#wGrp', el).oninput = () => { dirty = true; collect(); };
  $('#wCat', el).onchange = () => { dirty = true; collect(); drawMediaEd(); drawPinsEd(); };
  const vi = $('#wVisIn', el), vs = $('#wVisSel', el);
  if (vi) vi.onchange = () => { dirty = true; collect(); };
  if (vs) vs.onchange = () => { dirty = true; collect(); };
  $$('[data-tab]', el).forEach((b) => (b.onclick = () => { collect(); tab = b.dataset.tab; renderEditor(el); }));
  $$('[data-fmt]', el).forEach((b) => (b.onclick = () => format(b.dataset.fmt)));
  $('#wSave', el).onclick = async () => {
    if (uploads) return;
    collect();
    const d = editing, want = d.category !== 'map' ? d.pinAtt : null;
    if ((await save(d)) && want) applyPinAtt(d.id, want);
  };
  $('#wCancel', el).onclick = async () => {
    if (dirty && !(await confirmBox('Throw away your changes?'))) return;
    const wasNew = editing.isNew; editing = null; dirty = false; tab = 'write'; uploads = 0; upMsg = '';
    if (wasNew) go(null); else { renderMain(); }
    const grid = $('.world-grid'); if (grid) grid.classList.toggle('page-open', !!pageFromHash());
  };
  wireBody(el, tab === 'preview' ? d : null);
  if (tab === 'preview' && d.category === 'map') mountMapPage($('.wp-preview', el), d);
  drawMediaEd();
  drawPinsEd();
}
/** Pins (as "mapId|pinId") that have this page attached. */
function pinKeysOf(id) {
  const out = [];
  for (const m of pinMaps()) for (const pin of media(m).pins) if ((pin.pages || []).includes(id)) out.push(m.id + '|' + pin.id);
  return out;
}
/** GM, in the page editor: the pins this page is attached to (saved with the page). */
function drawPinsEd() {
  const box = $('#wPinsEd'); if (!box || !editing) return;
  const d = editing, maps = pinMaps();
  if (!maps.length || d.category === 'map' || offline) { box.innerHTML = ''; box.hidden = true; return; }
  box.hidden = false;
  if (!d.pinAtt) d.pinAtt = d.isNew ? [] : pinKeysOf(d.id);
  const find = (key) => { const [mi, pi] = key.split('|'); const m = pages.get(mi); const pin = m && media(m).pins.find((x) => x.id === pi); return pin ? { m, pin } : null; };
  d.pinAtt = d.pinAtt.filter(find);
  box.innerHTML = `<div class="wm-h"><b>On the map</b><span class="muted tiny">Attach this page to pins: it shows on their cards and on the pages they open.</span></div>
    <div class="wpf-att">${d.pinAtt.map((key) => { const { m, pin } = find(key);
      return `<span class="wpf-chip">${esc(pinName(pin))} <span class="muted tiny">${esc(m.title)}</span><button type="button" data-unpin="${esc(key)}" aria-label="Take it off ${esc(pinName(pin))}">×</button></span>`; }).join('') || '<span class="muted small">Not on any pin</span>'}</div>
    <select class="wp-pin-add" aria-label="Attach to a pin"><option value="">+ Attach to a pin…</option>
      ${maps.map((m) => { const list = media(m).pins.filter((pin) => !d.pinAtt.includes(m.id + '|' + pin.id) && pin.page !== d.id).sort((a, b) => pinName(a).localeCompare(pinName(b)));
        return list.length ? `<optgroup label="${esc(m.title)}">${list.map((pin) => `<option value="${esc(m.id)}|${esc(pin.id)}">${esc(pinName(pin))} · ${esc(pinType(pin).label)}</option>`).join('')}</optgroup>` : ''; }).join('')}</select>`;
  $$('[data-unpin]', box).forEach((b) => (b.onclick = () => { d.pinAtt = d.pinAtt.filter((k) => k !== b.dataset.unpin); dirty = true; drawPinsEd(); }));
  const sel = $('.wp-pin-add', box);
  sel.onchange = () => { if (sel.value) { d.pinAtt.push(sel.value); dirty = true; drawPinsEd(); } };
}
/** After a page is saved: put it on the pins chosen in the editor, and take it off the others. */
function applyPinAtt(id, want) {
  const set = new Set(want);
  for (const m of pinMaps()) {
    const differs = (pin) => (pin.pages || []).includes(id) !== set.has(m.id + '|' + pin.id);
    if (!media(m).pins.some(differs)) continue;
    savePins(m.id, (pins) => pins.map((pin) => {
      if (!differs(pin)) return pin;
      const list = set.has(m.id + '|' + pin.id) ? [...(pin.pages || []), id] : (pin.pages || []).filter((x) => x !== id);
      const np = { ...pin }; if (list.length) np.pages = list; else delete np.pages;
      return np;
    }), 'Saved, and on the map', null, true);
  }
}
function collect() {
  const d = editing; if (!d) return;
  const v = (s) => { const x = $(s); return x ? x.value : null; };
  if (v('#wTitle') != null) d.title = v('#wTitle');
  if (v('#wCat') != null) d.category = v('#wCat');
  if (v('#wGrp') != null) d.media = { ...(d.media || media(d)), grp: v('#wGrp') };
  if (v('#wBody') != null) d.body = v('#wBody');
  if (v('#wSecret') != null) d.secret = v('#wSecret');
  const vi = $('#wVisIn'), vs = $('#wVisSel');
  if (vi) d.visible = vi.checked;
  if (vs) d.visible = vs.value === '1';
}
function format(kind) {
  const ta = lastTa && document.body.contains(lastTa) ? lastTa : $('#wBody');
  if (!ta) return;
  if (kind === 'img') return addPicture(ta);
  const s = ta.selectionStart, e = ta.selectionEnd, v = ta.value, sel = v.slice(s, e);
  const wrap = (a, b, ph) => { const t = sel || ph; ta.value = v.slice(0, s) + a + t + b + v.slice(e); ta.focus(); ta.selectionStart = s + a.length; ta.selectionEnd = s + a.length + t.length; };
  const lineStart = v.lastIndexOf('\n', s - 1) + 1;
  const prefix = (pre) => { ta.value = v.slice(0, lineStart) + pre + v.slice(lineStart); ta.focus(); ta.selectionStart = ta.selectionEnd = e + pre.length; };
  if (kind === 'b') wrap('**', '**', 'bold text');
  else if (kind === 'i') wrap('*', '*', 'italic text');
  else if (kind === 'h') prefix('## ');
  else if (kind === 'ul') prefix('- ');
  else if (kind === 'link') wrap('[[', ']]', 'Page title');
  dirty = true; collect(); ta.dispatchEvent(new Event('input'));
}

/** Shrinks a picture to at most `max` px on its long side and saves it as a JPEG (base64) — that also drops hidden
 *  data such as a phone's GPS location. With `small`, also a copy of at most `small` px for lists and grids. */
async function shrink(file, max = 2000, small = 0) {
  if (!file || !/^image\//.test(file.type || 'image/')) throw new Error('That file is not a picture.');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('This picture could not be opened. Try a JPG or PNG.')); i.src = url; });
    const iw = img.naturalWidth, ih = img.naturalHeight;
    if (!iw || !ih) throw new Error('This picture could not be opened.');
    const jpeg = (lim, q0) => {
      const k = Math.min(1, lim / Math.max(iw, ih)), w = Math.max(1, Math.round(iw * k)), h = Math.max(1, Math.round(ih * k));
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const g = c.getContext('2d'); g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
      let q = q0, data = c.toDataURL('image/jpeg', q);
      while (data.length > 2800000 && q > 0.5) { q -= 0.12; data = c.toDataURL('image/jpeg', q); }
      c.width = c.height = 0;
      return data.slice(data.indexOf(',') + 1);
    };
    if (!small) return jpeg(max, 0.86);
    return { full: jpeg(max, 0.86), small: jpeg(small, 0.8), w: iw, h: ih };
  } finally { URL.revokeObjectURL(url); }
}
/** Lets the user pick one or more files. */
function pickFiles(accept, multiple = true) {
  return new Promise((resolve) => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = accept; inp.multiple = multiple;
    inp.style.cssText = 'position:fixed;left:-9999px;opacity:0';
    document.body.appendChild(inp);
    inp.onchange = () => { const f = inp.files ? [...inp.files] : []; inp.remove(); resolve(f); };
    inp.click();
  });
}
const niceName = (file) => (file.name || '').replace(/\.[a-z0-9]+$/i, '').replace(/[_]+/g, ' ').replace(/^(img|image|photo|pxl|dsc|screenshot)[\s_-]*\d.*$/i, '').trim().slice(0, 120);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b64Of = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => { const s = String(r.result); res(s.slice(s.indexOf(',') + 1)); }; r.onerror = () => rej(new Error('The file could not be read.')); r.readAsDataURL(blob); });
const randHex = () => { const a = new Uint8Array(12); crypto.getRandomValues(a); return [...a].map((x) => x.toString(16).padStart(2, '0')).join(''); };

// ------------------------------------------------------------------ the editor's Pictures and Documents
function setUp(msg) {
  upMsg = msg || '';
  const u = $('#wUp'); if (u) u.textContent = upMsg;
  const b = $('#wSave');
  if (b && editing) { b.disabled = uploads > 0; b.textContent = uploads ? 'Adding files…' : editing.isNew ? 'Save page' : 'Save'; }
}
function changed() { dirty = true; drawMediaEd(); }
function drawMediaEd() {
  const box = $('#wMedia'); if (!box || !editing) return;
  const d = editing, mm = d.media, hideOk = canHide(d);
  const hideBtn = (kind, i, x) => hideOk ? `<button type="button" class="wm-act wm-hide ${x.hide ? 'off' : ''}" data-hide="${kind}:${i}" aria-pressed="${!x.hide}" title="${x.hide ? 'Hidden from players: tap to show it' : 'Players can see it: tap to hide it'}">${x.hide ? EYE_OFF : EYE}</button>` : '';
  const pic = (x, i) => `<div class="wm-pic ${x.hide ? 'hid' : ''}">
      <button type="button" class="wm-thumb" data-edgal="${i}" aria-label="Open the picture"><img src="${fileUrl(x.t || x.id)}" alt="">${i === 0 ? '<span class="wm-cover-tag">Cover</span>' : ''}</button>
      <input type="text" class="wm-cap" data-cap="${i}" value="${esc(x.cap || '')}" placeholder="Caption" maxlength="300" aria-label="Caption">
      <div class="wm-acts">
        ${i > 0 ? `<button type="button" class="wm-act" data-mv="${i}:-1" aria-label="Move left" title="Move left">‹</button>` : ''}
        ${i < mm.pics.length - 1 ? `<button type="button" class="wm-act" data-mv="${i}:1" aria-label="Move right" title="Move right">›</button>` : ''}
        ${i > 0 ? `<button type="button" class="wm-act" data-cov="${i}" title="Make it the cover">Cover</button>` : ''}
        <span class="grow"></span>${hideBtn('pics', i, x)}
        <button type="button" class="wm-act wm-rm" data-rm="pics:${i}" aria-label="Remove the picture" title="Remove">×</button>
      </div></div>`;
  const doc = (x, i) => `<div class="wm-doc ${x.hide ? 'hid' : ''}">
      <button type="button" class="wm-dthumb" data-eddoc="${i}" aria-label="Open the document">${x.thumb ? `<img src="${fileUrl(x.thumb)}" alt="">` : '<span class="wd-icon">PDF</span>'}</button>
      <div class="wm-dtxt"><input type="text" class="wm-dname" data-dname="${i}" value="${esc(x.name || '')}" placeholder="Name" maxlength="150" aria-label="Document name">
        <span class="muted tiny">${esc([pagesLabel(x.pages), formatBytes(x.bytes)].filter(Boolean).join(' · '))}</span></div>
      <div class="wm-acts">
        ${i > 0 ? `<button type="button" class="wm-act" data-dmv="${i}:-1" aria-label="Move up" title="Move up">↑</button>` : ''}
        ${hideBtn('docs', i, x)}
        <button type="button" class="wm-act wm-rm" data-rm="docs:${i}" aria-label="Remove the document" title="Remove">×</button>
      </div></div>`;
  const isMap = d.category === 'map', mp = mm.pics[0];
  if (!mm.pins) mm.pins = [];
  box.innerHTML = (isMap ? `
    <div class="wm-h"><b>Map picture</b><span class="muted tiny">JPG or PNG. Big maps are fine (kept up to about 16 megapixels).</span>
      <span class="grow"></span><button type="button" class="btn small ${mp ? '' : 'primary'}" id="wMapPic" ${offline ? 'disabled' : ''}>${mp ? 'Replace the picture' : '+ Choose the map picture'}</button></div>
    ${mp ? `<div class="wm-mappic"><img src="${fileUrl(mp.t || mp.id)}" alt=""><div class="muted tiny">${mp.w} × ${mp.h} pixels${mm.pins.length ? ` · ${mm.pins.length} ${mm.pins.length === 1 ? 'pin' : 'pins'} (they stay where they are if the new picture has the same shape)` : ' · add pins on the map after saving'}</div></div>` : ''}
    ${hideOk ? `<label class="small wm-main"><input type="checkbox" id="wMainMap" ${mm.main ? 'checked' : ''}> Show this map first when the World opens</label>` : ''}` : `
    <div class="wm-h"><b>Pictures</b><span class="muted tiny">${mm.pics.length ? 'The first one is the page’s cover.' : 'The first one becomes the page’s cover.'}</span>
      <span class="grow"></span><button type="button" class="btn small" id="wAddPics" ${offline ? 'disabled' : ''}>+ Add pictures</button></div>
    ${mm.pics.length ? `<div class="wm-pics">${mm.pics.map(pic).join('')}</div>` : ''}`) + `
    <div class="wm-h"><b>Documents</b><span class="muted tiny">PDF files, up to ${PDF_MAX / 1048576} MB each.</span>
      <span class="grow"></span><button type="button" class="btn small" id="wAddDocs" ${offline ? 'disabled' : ''}>+ Add PDF</button></div>
    ${mm.docs.length ? `<div class="wm-docs">${mm.docs.map(doc).join('')}</div>` : ''}
    <div class="wm-up small" id="wUp" aria-live="polite">${esc(upMsg)}</div>`;
  if ($('#wAddPics', box)) $('#wAddPics', box).onclick = () => addPics();
  if ($('#wMapPic', box)) $('#wMapPic', box).onclick = () => addMapPic();
  if ($('#wMainMap', box)) $('#wMainMap', box).onchange = (e) => { mm.main = e.target.checked; dirty = true; };
  $('#wAddDocs', box).onclick = () => addDocs();
  $$('[data-cap]', box).forEach((x) => (x.oninput = () => { const it = mm.pics[Number(x.dataset.cap)]; if (it) { it.cap = x.value; dirty = true; } }));
  $$('[data-dname]', box).forEach((x) => (x.oninput = () => { const it = mm.docs[Number(x.dataset.dname)]; if (it) { it.name = x.value; dirty = true; } }));
  $$('[data-mv]', box).forEach((b) => (b.onclick = () => { const [i, dd] = b.dataset.mv.split(':').map(Number); const j = i + dd; [mm.pics[i], mm.pics[j]] = [mm.pics[j], mm.pics[i]]; changed(); }));
  $$('[data-dmv]', box).forEach((b) => (b.onclick = () => { const [i, dd] = b.dataset.dmv.split(':').map(Number); const j = i + dd; [mm.docs[i], mm.docs[j]] = [mm.docs[j], mm.docs[i]]; changed(); }));
  $$('[data-cov]', box).forEach((b) => (b.onclick = () => { const i = Number(b.dataset.cov); mm.pics.unshift(mm.pics.splice(i, 1)[0]); changed(); }));
  $$('[data-hide]', box).forEach((b) => (b.onclick = () => { const [k, i] = b.dataset.hide.split(':'); const it = mm[k][Number(i)]; if (it) { it.hide = !it.hide; changed(); } }));
  $$('[data-rm]', box).forEach((b) => (b.onclick = () => { const [k, i] = b.dataset.rm.split(':'); mm[k].splice(Number(i), 1); changed(); }));
  $$('[data-edgal]', box).forEach((b) => (b.onclick = () => openGallery(mm.pics, Number(b.dataset.edgal), d.title)));
  $$('[data-eddoc]', box).forEach((b) => (b.onclick = () => { const x = mm.docs[Number(b.dataset.eddoc)]; if (x) openPdf({ url: fileUrl(x.id), dl: dlUrl(x.id), name: x.name, pages: x.pages }); }));
}

/** Adds pictures to the draft's Pictures: each saved in two sizes (the picture, and a small copy for the grid). */
async function addPics() {
  const files = (await pickFiles('image/*')).filter(Boolean);
  if (!files.length || !editing) return;
  const draft = editing;
  uploads++; let done = 0, failed = 0;
  for (const file of files) {
    if (editing !== draft) break;
    setUp(files.length > 1 ? `Adding pictures… ${done + 1} of ${files.length}` : 'Adding the picture…');
    try {
      const im = await shrink(file, 2000, 480);
      const a = await api('world_upload', { party: partyId, page: draft.id, data: im.full }, {}, 60000);
      const b = await api('world_upload', { party: partyId, page: draft.id, data: im.small }, {}, 60000);
      if (W.usage) W.usage.bytes += (a.bytes || 0) + (b.bytes || 0);
      if (editing !== draft) break;
      draft.media.pics.push({ id: a.id, t: b.id, cap: niceName(file), w: a.w || im.w, h: a.h || im.h, hide: false });
      dirty = true; drawMediaEd();
    } catch (e) { failed++; toast(`${file.name || 'A picture'}: ${e.message}`, 'error'); }
    done++;
  }
  uploads--;
  if (editing === draft) { setUp(failed ? `${done - failed} of ${files.length} added.` : ''); drawMediaEd(); renderSide(); }
}

/** Sends a file in 1 MB pieces (each tried again if the connection drops); answers the server's last reply. */
async function sendInParts(draft, blob, kind, name, label) {
  const token = randHex(), CH = 1024 * 1024;
  let last = null;
  for (let at = 0; at < blob.size; at += CH) {
    if (editing !== draft) return null;
    setUp(`Uploading ${label}… ${Math.floor((at / blob.size) * 100)}%`);
    const data = await b64Of(blob.slice(at, at + CH));
    for (let tries = 0; ; tries++) {
      try { last = await api('world_upload', { party: partyId, page: draft.id, kind, name, size: blob.size, upload: token, at, data }, {}, 90000); break; } catch (e) {
        if (tries >= 3 || (e.status && e.status < 500)) throw e;
        setUp(`Connection trouble, trying again… (${label})`);
        await sleep(1500 * (tries + 1));
      }
    }
  }
  return last && last.id ? last : null;
}
/** A big JPEG of a picture for a map (at most 8192 px on a side and about 16 megapixels, which tablets can still draw),
 *  and a small copy (base64) for lists. */
async function mapJpeg(file) {
  if (!file || !/^image\//.test(file.type || 'image/')) throw new Error('That file is not a picture.');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('This picture could not be opened. Try a JPG or PNG.')); i.src = url; });
    const iw = img.naturalWidth, ih = img.naturalHeight;
    if (!iw || !ih) throw new Error('This picture could not be opened.');
    const k = Math.min(1, 8192 / Math.max(iw, ih), Math.sqrt(16000000 / (iw * ih)));
    const w = Math.max(1, Math.floor(iw * k)), h = Math.max(1, Math.floor(ih * k));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'); g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
    const blob = await new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('This picture is too big for this device. Try a smaller one.'))), 'image/jpeg', 0.88));
    const ks = Math.min(1, 480 / Math.max(w, h));
    const t = document.createElement('canvas'); t.width = Math.max(1, Math.round(w * ks)); t.height = Math.max(1, Math.round(h * ks));
    const tg = t.getContext('2d'); tg.drawImage(c, 0, 0, t.width, t.height);
    const small = t.toDataURL('image/jpeg', 0.8);
    c.width = c.height = 0; t.width = t.height = 0;
    return { blob, small: small.slice(small.indexOf(',') + 1), w, h };
  } finally { URL.revokeObjectURL(url); }
}
/** Sets (or replaces) a map page's picture. Pins keep their places, measured across the picture. */
async function addMapPic() {
  const [file] = await pickFiles('image/*', false);
  if (!file || !editing) return;
  const draft = editing;
  uploads++;
  try {
    setUp('Preparing the map picture…');
    const im = await mapJpeg(file);
    if (im.blob.size > 25 * 1024 * 1024) throw new Error('The map picture is still too big after shrinking it. Try a smaller one.');
    const t = await api('world_upload', { party: partyId, page: draft.id, data: im.small }, {}, 60000);
    const r = await sendInParts(draft, im.blob, 'map', 'map', 'the map picture');
    if (!r || editing !== draft) return;
    if (W.usage) W.usage.bytes += (t.bytes || 0) + im.blob.size;
    const pic = { id: r.id, t: t.id, cap: '', w: r.w || im.w, h: r.h || im.h, hide: false };
    if (draft.media.pics.length) draft.media.pics[0] = pic; else draft.media.pics.push(pic);
    if (!draft.title.trim()) draft.title = niceName(file);
    dirty = true;
  } catch (e) { toast(e.message, 'error'); } finally {
    uploads--;
    if (editing === draft) { setUp(''); const ti = $('#wTitle'); if (ti && !ti.value && draft.title) ti.value = draft.title; drawMediaEd(); renderSide(); }
  }
}
/** Adds PDFs to the draft's Documents: its page count and a picture of its first page are read here (when this browser
 *  can), then the file is sent in 1 MB pieces, each tried again if the connection drops. */
async function addDocs() {
  const files = (await pickFiles('application/pdf,.pdf')).filter(Boolean);
  if (!files.length || !editing) return;
  const draft = editing;
  uploads++;
  for (const file of files) {
    if (editing !== draft) break;
    const name = (file.name || 'Document').replace(/\.pdf$/i, '').replace(/_+/g, ' ').trim().slice(0, 150) || 'Document';
    try {
      if (file.size > PDF_MAX) throw new Error(`too big (${formatBytes(file.size)}; ${PDF_MAX / 1048576} MB at most)`);
      const head = await b64Of(file.slice(0, 1024));
      if (!atob(head).includes('%PDF-')) throw new Error('not a PDF');
      setUp(`Reading “${name}”…`);
      const facts = await pdfFacts(file);
      let thumb = '';
      if (facts && facts.thumb) {
        try { const t = await api('world_upload', { party: partyId, page: draft.id, data: facts.thumb }, {}, 60000); thumb = t.id; if (W.usage) W.usage.bytes += t.bytes || 0; } catch (e) { /* the document works without its picture */ }
      }
      const r = await sendInParts(draft, file, 'pdf', name, `“${name}”`);
      const id = r ? r.id : '';
      if (!id || editing !== draft) break;
      if (W.usage) W.usage.bytes += file.size;
      draft.media.docs.push({ id, name, pages: (facts && facts.pages) || 0, bytes: file.size, thumb, hide: false });
      dirty = true; drawMediaEd();
    } catch (e) { toast(`${name}: ${e.message}`, 'error'); }
  }
  uploads--;
  if (editing === draft) { setUp(''); drawMediaEd(); renderSide(); }
}
async function addPicture(ta) {
  const file = await pickImage();
  if (!file) return;
  const hint = $('#wHint'); if (hint) hint.textContent = 'Adding the picture…';
  try {
    const data = await shrink(file);
    const r = await api('world_upload', { party: partyId, page: editing.id, data }, {}, 60000);
    if (W.usage && r.bytes) { W.usage.bytes += r.bytes; renderSide(); }
    const cap = (file.name || '').replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ').replace(/^(img|image|photo|pxl|dsc|screenshot)\s*\d.*$/i, '').slice(0, 80);
    const s = ta.selectionStart, v = ta.value;
    const before = v.slice(0, s), after = v.slice(s);
    const ins = (before && !before.endsWith('\n') ? '\n' : '') + `![${cap}](img:${r.id})` + (after.startsWith('\n') ? '' : '\n');
    ta.value = before + ins + after;
    ta.selectionStart = ta.selectionEnd = (before + ins).length;
    dirty = true; collect(); ta.dispatchEvent(new Event('input'));
    if (hint) hint.textContent = 'Picture added. The text in the square brackets is its caption.';
  } catch (e) { if (hint) hint.textContent = ''; toast(e.message, 'error'); }
}

async function save(d, msg, { stay = false, here = false } = {}) {
  if (offline) { toast('You are offline. Save once the connection is back.', 'error'); return; }
  const body = { party: partyId, id: d.id, title: (d.title || '').trim() || 'Untitled', category: d.category, body: d.body || '', visible: !!d.visible };
  if (isGm()) body.secret = d.secret || '';
  if (d.media) body.media = d.media;
  if (!d.isNew && d.version) body.version = d.version;
  const btn = $('#wSave'); if (btn) btn.disabled = true;
  try {
    const r = await api('world_save', body);
    pages.set(r.page.id, r.page); markSeen(r.page);
    const wasEditing = editing && editing.id === d.id;
    if (wasEditing) { editing = null; dirty = false; tab = 'write'; }
    toast(msg || (d.isNew ? 'Page saved' + (isGm() && !d.visible ? ' (hidden from players)' : '') : 'Saved'), 'ok');
    // here: saved from another page (a pin's attachments, from the attached page), which stays open.
    if (here) { const y = window.scrollY; render(); window.scrollTo(0, y); }
    else if (pageFromHash() !== r.page.id) location.hash = 'p=' + r.page.id; else if (stay) { const y = window.scrollY; render(); window.scrollTo(0, y); } else { render(); toTop(); }
    return true;
  } catch (e) {
    if (btn) btn.disabled = false;
    if (e instanceof ConflictError || e.status === 409) {
      const theirs = e.info && e.info.page;
      if (await confirmBox('Someone saved this page while you were editing it. Save yours over theirs? (Cancel keeps theirs and drops your changes.)')) {
        return save({ ...d, version: theirs ? theirs.version : undefined, isNew: false });
      }
      if (theirs) pages.set(theirs.id, theirs);
      editing = null; dirty = false; render(); return false;
    }
    toast(e.message, 'error');
    return false;
  }
}

// ------------------------------------------------------------------ start (after everything above is defined)
if (!store.apiAvailable) return shell(`<div class="card"><h2>World</h2><p class="muted">The World needs accounts, and this copy of the site has none set up.</p></div>`);
if (!store.user) {
  shell(`<div class="card world-empty"><h2>World</h2><p>Your party's shared pages: people, locations, lore, organizations, session recaps and files from your GM, and notes from everyone in the party.</p>
    <p class="muted">Log in to open your party's World.</p><button type="button" class="btn primary" id="wLogin">Log in</button></div>`);
  $('#wLogin').onclick = () => openAuth(store, { onDone: () => location.reload() });
  return;
}
try { parties = (await api('world_parties')).parties || []; offline = false; } catch (e) {
  parties = readJson('pf2e.world.parties', []); offline = e instanceof OfflineError;
  if (!parties.length) return shell(`<div class="card"><p class="bad">${esc(e.message)}</p></div>`);
}
writeJson('pf2e.world.parties', parties);
if (!parties.length) {
  return shell(`<div class="card world-empty"><h2>World</h2><p>Your party's shared pages live here: people, locations, lore, organizations, session recaps and files from your GM, and notes from everyone in the party.</p>
    <p><b>Players:</b> join your GM's party from your character sheet (the <b>Party</b> button at the top), then come back here.</p>
    <p><b>GMs:</b> make a party on the GM screen and give your players its code. Its World is ready as soon as the party exists.</p></div>`);
}
const want = new URLSearchParams(location.search).get('party') || localStorage.getItem('pf2e.world.party');
partyId = (parties.find((p) => p.id === want) || parties[0]).id;
await openParty(partyId);
window.addEventListener('hashchange', onHash);
window.addEventListener('beforeunload', (e) => { if (editing && dirty) { e.preventDefault(); e.returnValue = ''; } });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });

})();
