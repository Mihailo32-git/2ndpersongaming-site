// World: a party's shared pages — people, locations, lore, organizations, session recaps, other files and notes.
// The GM (the party's owner) writes pages that stay hidden until revealed, and can keep GM-only notes on any page.
// Players (owners of the party's characters) read what's revealed and write pages of their own, shared with the
// party or just with the GM. Pictures are shrunk in the browser and stored on the server outside the website.
// A page can have a set of pictures (the first is its cover) and PDF documents; the GM can hide single ones from the players.
import { Store, api, ConflictError, OfflineError } from './store.js';
import { mountAccount, openAuth } from './account.js';
import { modal, toast, confirmBox, esc } from './ui.js';
import { uid } from './util.js';
import { pickImage } from './portrait.js';
import { pdfFacts, openPdf, formatBytes } from './pdfview.js';

// Wrapped in an async function instead of top-level await so older tablet browsers (Chrome 80+) can run it.
(async () => {

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const main = $('#main');
const API = window.PF2E_API_URL || 'api/index.php';
const fileUrl = (id) => `${API}?r=world_file&id=${id}`;
const dlUrl = (id) => fileUrl(id) + '&dl=1';
const PDF_MAX = 40 * 1024 * 1024;

// Kinds of pages, in this order. The ids stay as first saved (npc, place, handout), the names are what people see.
const CATS = [
  { id: 'npc', label: 'People', one: 'Person' }, { id: 'place', label: 'Locations', one: 'Location' }, { id: 'lore', label: 'Lore', one: 'Lore' },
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

function apply(r, full) {
  W = { party: r.party, me: r.me, people: r.people || {}, usage: r.usage || null };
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
function pageFromHash() { const m = location.hash.match(/^#p=([A-Za-z0-9_-]{6,40})$/); return m ? m[1] : null; }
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

function visibleList() {
  const q = filter.q.trim().toLowerCase();
  const extra = (p) => { const m = media(p); return m.pics.map((x) => x.cap || '').concat(m.docs.map((x) => x.name || '')).join(' ').toLowerCase(); };
  return [...pages.values()].filter((p) => (filter.cat === 'all' || p.category === filter.cat)
    && (!q || p.title.toLowerCase().includes(q) || p.body.toLowerCase().includes(q) || (p.secret || '').toLowerCase().includes(q) || extra(p).includes(q)));
}
const byTitle = (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true });
const byNewest = (a, b) => (a.created < b.created ? 1 : a.created > b.created ? -1 : 0);

function renderSide() {
  const el = $('#wSide'); if (!el) return;
  const list = visibleList(), open = pageFromHash();
  const row = (p) => `<a href="#p=${p.id}" class="wl-row ${p.id === open ? 'on' : ''}">
      <span class="wl-title">${esc(p.title)}</span>
      <span class="wl-meta">${p.author !== gmId() ? `<span class="wl-by">${esc(author(p))}</span>` : ''}
        ${!p.visible ? `<span class="wl-hidden" title="${isGm() && p.author === W.me ? 'Hidden from players' : 'Only its author and the GM can see it'}">${isGm() && p.author === W.me ? 'Hidden' : 'Private'}</span>` : ''}
        ${isNew(p) ? '<span class="wl-new">New</span>' : ''}</span></a>`;
  const groups = CATS.map((c) => {
    const items = list.filter((p) => p.category === c.id).sort(c.id === 'session' ? byNewest : byTitle);
    return items.length ? `${filter.cat === 'all' ? `<div class="wl-group">${c.label}</div>` : ''}${items.map(row).join('')}` : '';
  }).join('');
  const count = (id) => [...pages.values()].filter((p) => id === 'all' || p.category === id).length;
  const usage = isGm() && W.usage ? `<div class="wl-usage muted tiny">Pictures and documents: ${(W.usage.bytes / 1048576).toFixed(1)} of ${Math.round(W.usage.limit / 1048576)} MB</div>` : '';
  el.innerHTML = `
    <div class="wl-tools">
      <input type="search" id="wQ" placeholder="Search pages…" aria-label="Search pages" value="${esc(filter.q)}">
      <button type="button" class="btn primary" id="wNew" ${offline ? 'disabled title="Offline"' : ''}>+ New page</button>
    </div>
    <div class="wl-chips" role="group" aria-label="Kinds of pages">${[{ id: 'all', label: 'All' }, ...CATS].map((c) => { const n = count(c.id); return n || c.id === 'all' || c.id === filter.cat ? `<button type="button" class="chip-btn" data-cat="${c.id}" aria-pressed="${filter.cat === c.id}">${c.label} <span class="n">${n}</span></button>` : ''; }).join('')}</div>
    <nav class="wl-list" aria-label="Pages">${groups || `<p class="muted small wl-none">${pages.size ? 'No pages match.' : isGm() ? 'No pages yet. Start with a person, a location, or the recap of your last session. Pages you write stay hidden until you reveal them.' : 'Nothing here yet. Pages your GM reveals show up here, and you can write your own notes with “New page”.'}</p>`}</nav>
    ${usage}`;
  const q = $('#wQ', el);
  q.oninput = () => { filter.q = q.value; const pos = q.selectionStart; renderSide(); const n = $('#wQ'); n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) { /* ignore */ } };
  $$('[data-cat]', el).forEach((b) => (b.onclick = () => { filter.cat = b.dataset.cat; renderSide(); }));
  $('#wNew', el).onclick = () => newPage();
}

function renderMain() {
  const el = $('#wMain'); if (!el) return;
  if (editing) return renderEditor(el);
  const p = current();
  if (!p) {
    el.innerHTML = `<div class="wp-empty muted">${pages.size ? 'Pick a page to read it.' : ''}</div>`;
    if (pageFromHash() && W) el.innerHTML = '<div class="wp-empty"><p class="muted">This page is gone, or you can’t see it any more.</p><button type="button" class="btn small" data-back>‹ All pages</button></div>';
    wireBack(el); return;
  }
  markSeen(p);
  const mine = canEdit(p);
  el.innerHTML = pageHtml(p, {
    back: true,
    meta: `${p.author === W.me ? 'You wrote this' : 'By ' + esc(author(p))} · updated ${esc(ago(p.updated))}`,
    actions: mine && !offline ? `<div class="row wp-actions">
        <button type="button" class="btn small" id="wEdit">Edit</button>
        <button type="button" class="btn small ${p.visible ? '' : 'primary'}" id="wVis">${visLabel(p, !p.visible)}</button>
        <span class="grow"></span>
        <button type="button" class="btn small ghost danger-text" id="wDel">Delete</button></div>` : '',
    quick: canHide(p) && !offline,
  });
  wireBack(el);
  wireBody(el, p);
  const ed = $('#wEdit', el); if (ed) ed.onclick = () => startEdit(p);
  const vis = $('#wVis', el); if (vis) vis.onclick = () => save({ ...p, visible: !p.visible }, visDone(p, !p.visible));
  const del = $('#wDel', el); if (del) del.onclick = async () => {
    if (!(await confirmBox(`Delete “${p.title}”? Its pictures go with it. This can’t be undone.`))) return;
    try { await api('world_delete', { party: partyId, id: p.id }); pages.delete(p.id); toast('Page deleted'); go(null); } catch (e) { toast(e.message, 'error'); }
  };
}
// ------------------------------------------------------------------ pictures and documents on a page
const media = (p) => ({ pics: (p && p.media && Array.isArray(p.media.pics) && p.media.pics) || [], docs: (p && p.media && Array.isArray(p.media.docs) && p.media.docs) || [] });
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
function pageHtml(p, { back = false, meta = '', actions = '', quick = false } = {}) {
  const m = media(p), cover = m.pics[0];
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
  return `
    <div class="wp-head ${cover ? (isWide(cover) ? 'has-banner' : 'has-portrait') : ''}">
      ${back ? '<button type="button" class="btn small ghost wp-back" data-back>‹ All pages</button>' : ''}
      ${cover && isWide(cover) ? coverBtn('banner') + head : cover ? `<div class="wp-hero">${coverBtn('portrait')}<div class="wp-hero-txt">${head}</div></div>` : head}
    </div>
    <div class="wp-body rules-text">${md(p.body) || (cover || m.docs.length ? '' : '<p class="muted">This page is empty.</p>')}</div>
    ${gallery}${docs}
    ${isGm() && p.secret ? `<div class="wp-secret"><div class="wp-secret-h">GM only · players never see this</div><div class="rules-text">${md(p.secret)}</div></div>` : ''}`;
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
  if (grid) grid.classList.toggle('page-open', !!pageFromHash());
  renderSide(); renderMain();
  if (pageFromHash()) toTop();
}

// ------------------------------------------------------------------ editing
function newPage(title) {
  const cat = filter.cat !== 'all' ? filter.cat : isGm() ? 'npc' : 'note';
  editing = { id: (uid() + uid()).replace(/[^A-Za-z0-9_-]/g, '') || ('p' + Date.now()), title: typeof title === 'string' ? title : '', category: cat, body: '', secret: '', visible: !isGm(), media: { pics: [], docs: [] }, isNew: true };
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
        <label class="small">Kind <select id="wCat">${CATS.map((c) => `<option value="${c.id}" ${d.category === c.id ? 'selected' : ''}>${c.one}</option>`).join('')}</select></label>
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
  $('#wCat', el).onchange = () => { dirty = true; collect(); };
  const vi = $('#wVisIn', el), vs = $('#wVisSel', el);
  if (vi) vi.onchange = () => { dirty = true; collect(); };
  if (vs) vs.onchange = () => { dirty = true; collect(); };
  $$('[data-tab]', el).forEach((b) => (b.onclick = () => { collect(); tab = b.dataset.tab; renderEditor(el); }));
  $$('[data-fmt]', el).forEach((b) => (b.onclick = () => format(b.dataset.fmt)));
  $('#wSave', el).onclick = () => { if (uploads) return; collect(); save(editing); };
  $('#wCancel', el).onclick = async () => {
    if (dirty && !(await confirmBox('Throw away your changes?'))) return;
    const wasNew = editing.isNew; editing = null; dirty = false; tab = 'write'; uploads = 0; upMsg = '';
    if (wasNew) go(null); else { renderMain(); }
    const grid = $('.world-grid'); if (grid) grid.classList.toggle('page-open', !!pageFromHash());
  };
  wireBody(el, tab === 'preview' ? d : null);
  drawMediaEd();
}
function collect() {
  const d = editing; if (!d) return;
  const v = (s) => { const x = $(s); return x ? x.value : null; };
  if (v('#wTitle') != null) d.title = v('#wTitle');
  if (v('#wCat') != null) d.category = v('#wCat');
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
  box.innerHTML = `
    <div class="wm-h"><b>Pictures</b><span class="muted tiny">${mm.pics.length ? 'The first one is the page’s cover.' : 'The first one becomes the page’s cover.'}</span>
      <span class="grow"></span><button type="button" class="btn small" id="wAddPics" ${offline ? 'disabled' : ''}>+ Add pictures</button></div>
    ${mm.pics.length ? `<div class="wm-pics">${mm.pics.map(pic).join('')}</div>` : ''}
    <div class="wm-h"><b>Documents</b><span class="muted tiny">PDF files, up to ${PDF_MAX / 1048576} MB each.</span>
      <span class="grow"></span><button type="button" class="btn small" id="wAddDocs" ${offline ? 'disabled' : ''}>+ Add PDF</button></div>
    ${mm.docs.length ? `<div class="wm-docs">${mm.docs.map(doc).join('')}</div>` : ''}
    <div class="wm-up small" id="wUp" aria-live="polite">${esc(upMsg)}</div>`;
  $('#wAddPics', box).onclick = () => addPics();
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
      const token = randHex(), CH = 1024 * 1024;
      let id = '';
      for (let at = 0; at < file.size; at += CH) {
        if (editing !== draft) break;
        setUp(`Uploading “${name}”… ${Math.floor((at / file.size) * 100)}%`);
        const data = await b64Of(file.slice(at, at + CH));
        let r = null;
        for (let tries = 0; ; tries++) {
          try { r = await api('world_upload', { party: partyId, page: draft.id, kind: 'pdf', name, size: file.size, upload: token, at, data }, {}, 90000); break; } catch (e) {
            if (tries >= 3 || (e.status && e.status < 500)) throw e;
            setUp(`Connection trouble, trying again… (“${name}”)`);
            await sleep(1500 * (tries + 1));
          }
        }
        if (r && r.id) id = r.id;
      }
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

async function save(d, msg, { stay = false } = {}) {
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
    if (pageFromHash() !== r.page.id) location.hash = 'p=' + r.page.id; else if (stay) { const y = window.scrollY; render(); window.scrollTo(0, y); } else { render(); toTop(); }
  } catch (e) {
    if (btn) btn.disabled = false;
    if (e instanceof ConflictError || e.status === 409) {
      const theirs = e.info && e.info.page;
      if (await confirmBox('Someone saved this page while you were editing it. Save yours over theirs? (Cancel keeps theirs and drops your changes.)')) {
        return save({ ...d, version: theirs ? theirs.version : undefined, isNew: false });
      }
      if (theirs) pages.set(theirs.id, theirs);
      editing = null; dirty = false; render(); return;
    }
    toast(e.message, 'error');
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
