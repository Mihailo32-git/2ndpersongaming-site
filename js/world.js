// World: a party's shared pages — people, locations, lore, organizations, session recaps, other files and notes.
// The GM (the party's owner) writes pages that stay hidden until revealed, and can keep GM-only notes on any page.
// Players (owners of the party's characters) read what's revealed and write pages of their own, shared with the
// party or just with the GM. Pictures are shrunk in the browser and stored on the server outside the website.
import { Store, api, ConflictError, OfflineError } from './store.js';
import { mountAccount, openAuth } from './account.js';
import { modal, toast, confirmBox, esc } from './ui.js';
import { uid } from './util.js';
import { pickImage } from './portrait.js';

// Wrapped in an async function instead of top-level await so older tablet browsers (Chrome 80+) can run it.
(async () => {

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const main = $('#main');
const API = window.PF2E_API_URL || 'api/index.php';
const fileUrl = (id) => `${API}?r=world_file&id=${id}`;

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
let editing = null;      // the draft being edited: { id, title, category, body, secret, visible, isNew, version }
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
  return [...pages.values()].filter((p) => (filter.cat === 'all' || p.category === filter.cat)
    && (!q || p.title.toLowerCase().includes(q) || p.body.toLowerCase().includes(q) || (p.secret || '').toLowerCase().includes(q)));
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
  const usage = isGm() && W.usage ? `<div class="wl-usage muted tiny">Pictures: ${(W.usage.bytes / 1048576).toFixed(1)} of ${Math.round(W.usage.limit / 1048576)} MB</div>` : '';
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
  el.innerHTML = `
    <div class="wp-head">
      <button type="button" class="btn small ghost wp-back" data-back>‹ All pages</button>
      <div class="wp-cat">${esc(CAT[p.category]?.one || 'Notes')}${!p.visible ? ` · <span class="wl-hidden">${isGm() && p.author === W.me ? 'Hidden from players' : 'Only you and the GM'}</span>` : ''}</div>
      <h2>${esc(p.title)}</h2>
      <div class="wp-meta muted small">${p.author === W.me ? 'You wrote this' : 'By ' + esc(author(p))} · updated ${esc(ago(p.updated))}</div>
      ${mine && !offline ? `<div class="row wp-actions">
        <button type="button" class="btn small" id="wEdit">Edit</button>
        <button type="button" class="btn small ${p.visible ? '' : 'primary'}" id="wVis">${visLabel(p, !p.visible)}</button>
        <span class="grow"></span>
        <button type="button" class="btn small ghost danger-text" id="wDel">Delete</button></div>` : ''}
    </div>
    <div class="wp-body rules-text">${md(p.body) || '<p class="muted">This page is empty.</p>'}</div>
    ${isGm() && p.secret ? `<div class="wp-secret"><div class="wp-secret-h">GM only · players never see this</div><div class="rules-text">${md(p.secret)}</div></div>` : ''}`;
  wireBack(el);
  wireBody(el);
  const ed = $('#wEdit', el); if (ed) ed.onclick = () => startEdit(p);
  const vis = $('#wVis', el); if (vis) vis.onclick = () => save({ ...p, visible: !p.visible }, visDone(p, !p.visible));
  const del = $('#wDel', el); if (del) del.onclick = async () => {
    if (!(await confirmBox(`Delete “${p.title}”? Its pictures go with it. This can’t be undone.`))) return;
    try { await api('world_delete', { party: partyId, id: p.id }); pages.delete(p.id); toast('Page deleted'); go(null); } catch (e) { toast(e.message, 'error'); }
  };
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
function wireBody(el) {
  $$('[data-newtitle]', el).forEach((b) => (b.onclick = () => { if (!editing && !offline) newPage(b.dataset.newtitle); }));
  $$('.wp-img', el).forEach((b) => (b.onclick = () => {
    const m = modal(b.dataset.cap || 'Picture', { wide: true, cls: 'wp-lightbox' });
    m.body.innerHTML = `<img src="${fileUrl(b.dataset.img)}" alt="${esc(b.dataset.cap || '')}">`;
  }));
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
  editing = { id: (uid() + uid()).replace(/[^A-Za-z0-9_-]/g, '') || ('p' + Date.now()), title: typeof title === 'string' ? title : '', category: cat, body: '', secret: '', visible: !isGm(), isNew: true };
  dirty = false;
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
  editing = { id: p.id, title: p.title, category: p.category, body: p.body, secret: p.secret || '', visible: p.visible, version: p.version, author: p.author };
  dirty = false;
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
        <button type="button" data-fmt="img" title="Add a picture">+ Picture</button>
      </div>
      <textarea id="wBody" class="wp-ta" placeholder="Write here. **bold**, *italic*, # heading, - list, [[Another page]] links to it.">${esc(d.body)}</textarea>
      ${isGm() ? `<div class="wp-secret-ed"><div class="wp-secret-h">GM only · players never see this</div><textarea id="wSecret" class="wp-ta small-ta" placeholder="Secrets, stat notes, what’s really going on…">${esc(d.secret || '')}</textarea></div>` : ''}
    </div>
    <div class="wp-preview" ${tab === 'preview' ? '' : 'hidden'}><h2>${esc(d.title || 'Untitled')}</h2><div class="rules-text">${md(d.body) || '<p class="muted">Nothing written yet.</p>'}</div>
      ${isGm() && d.secret ? `<div class="wp-secret"><div class="wp-secret-h">GM only</div><div class="rules-text">${md(d.secret)}</div></div>` : ''}</div>
    <div class="row wp-save">
      <button type="button" class="btn primary" id="wSave">${d.isNew ? 'Save page' : 'Save'}</button>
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
  $('#wSave', el).onclick = () => { collect(); save(editing); };
  $('#wCancel', el).onclick = async () => {
    if (dirty && !(await confirmBox('Throw away your changes?'))) return;
    const wasNew = editing.isNew; editing = null; dirty = false; tab = 'write';
    if (wasNew) go(null); else { renderMain(); }
    const grid = $('.world-grid'); if (grid) grid.classList.toggle('page-open', !!pageFromHash());
  };
  wireBody(el);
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

/** Shrinks a picture to at most 2000 px on its long side and saves it as a JPEG — that also drops hidden data such as a phone's GPS location. */
async function shrink(file) {
  if (!file || !/^image\//.test(file.type || 'image/')) throw new Error('That file is not a picture.');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('This picture could not be opened. Try a JPG or PNG.')); i.src = url; });
    const iw = img.naturalWidth, ih = img.naturalHeight;
    if (!iw || !ih) throw new Error('This picture could not be opened.');
    const k = Math.min(1, 2000 / Math.max(iw, ih)), w = Math.max(1, Math.round(iw * k)), h = Math.max(1, Math.round(ih * k));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'); g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
    let q = 0.86, data = c.toDataURL('image/jpeg', q);
    while (data.length > 2800000 && q > 0.5) { q -= 0.12; data = c.toDataURL('image/jpeg', q); }
    return data.slice(data.indexOf(',') + 1);
  } finally { URL.revokeObjectURL(url); }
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

async function save(d, msg) {
  if (offline) { toast('You are offline. Save once the connection is back.', 'error'); return; }
  const body = { party: partyId, id: d.id, title: (d.title || '').trim() || 'Untitled', category: d.category, body: d.body || '', visible: !!d.visible };
  if (isGm()) body.secret = d.secret || '';
  if (!d.isNew && d.version) body.version = d.version;
  const btn = $('#wSave'); if (btn) btn.disabled = true;
  try {
    const r = await api('world_save', body);
    pages.set(r.page.id, r.page); markSeen(r.page);
    const wasEditing = editing && editing.id === d.id;
    if (wasEditing) { editing = null; dirty = false; tab = 'write'; }
    toast(msg || (d.isNew ? 'Page saved' + (isGm() && !d.visible ? ' (hidden from players)' : '') : 'Saved'), 'ok');
    if (pageFromHash() !== r.page.id) location.hash = 'p=' + r.page.id; else { render(); toTop(); }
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
