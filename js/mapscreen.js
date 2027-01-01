// The second screen: one World map, full screen, as the players see it (no hidden pins, no GM notes, no buttons).
// The World page on the same computer drives it through a BroadcastChannel: which map, where it's looked at, which
// pin's card is open. Opened on its own (or with the World page closed) it loads the map from the server and checks
// for changes now and then.
import { api, LoggedOutError } from './store.js';
import { mountMap, pinType, pinIcon, pointHtml } from './worldmap.js';

const API = window.PF2E_API_URL || 'api/index.php';
const fileUrl = (id) => `${API}?r=world_file&id=${id}`;
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const q = new URLSearchParams(location.search);
const partyId = q.get('party');
let mapId = q.get('map');
let page = null;            // the map shown, already cut down to what players see
let pages = new Map();      // id → { id, title, category, cover } of pages players can see (for pin names and cards)
let ctl = null, view = null, cardPin = null, area = null, lastPush = 0;
let nextView;               // for the next drawing: a view, null for the whole map, undefined to stay where it is
const $ = (s) => document.querySelector(s);

/** What players see of a map page: no hidden pins, pictures or documents, no GM notes. */
function forPlayers(p) {
  const m = p.media || {};
  const show = (x) => !x.hide;
  return { id: p.id, title: p.title, category: p.category, media: { pics: (m.pics || []).filter(show), pins: (m.pins || []).filter(show), ...(m.areas && m.areas.geo ? { areas: { ...m.areas, lay: undefined } } : {}) } };
}
const coverOf = (p) => (p && p.media && p.media.pics && p.media.pics[0]) || p.cover || null;
function pinName(pin) {
  const pg = pin.page && pages.get(pin.page), mp = pin.map && pages.get(pin.map);
  return pin.label || (pg && pg.title) || (mp && mp.title) || pinType(pin).label;
}
// Page types in the World's order, for the pages attached to a pin.
const CATS = [['npc', 'People'], ['place', 'Locations'], ['event', 'Events'], ['lore', 'Lore'], ['org', 'Organizations'], ['session', 'Sessions'], ['handout', 'Other files'], ['note', 'Notes']];
function card(pin) {
  const t = pinType(pin);
  const linked = [pin.page, pin.map].map((id) => id && pages.get(id)).filter(Boolean)[0];
  const pic = linked && linked.cover;
  const att = (pin.pages || []).filter((id) => id !== pin.page).map((id) => pages.get(id)).filter(Boolean);
  const groups = CATS.map(([id, label]) => [label, att.filter((q) => q.category === id).sort((a, b) => a.title.localeCompare(b.title))]).filter((g) => g[1].length);
  const head = areaOpts(coverOf(page) || {}) ? pointHtml(pin, pinName(pin), false, pin.img ? `<span class="hud-pic"><img src="${fileUrl(pin.img)}" alt=""></span>` : '') : `<div class="wmc-head"><span class="wmc-ico" style="--c:${t.color}">${pinIcon(t.id)}</span>
      <div class="wmc-ht"><div class="wmc-title">${esc(pinName(pin))}</div><div class="muted tiny">${esc(t.label)}</div></div></div>
    ${pin.note ? `<div class="wmc-note">${esc(pin.note).replace(/\n/g, '<br>')}</div>` : ''}`;
  return `${head}
    ${pic && !pin.img ? `<img class="mscreen-cover" src="${fileUrl(pic.id)}" alt="">` : ''}
    ${groups.map(([label, list]) => `<div class="wmc-att"><div class="wmc-att-h">${esc(label)}</div><div class="wmc-att-list">${list.map((q) => `<span class="wat">${q.cover ? `<img src="${fileUrl(q.cover.t || q.cover.id)}" alt="">` : ''}<span class="wat-t">${esc(q.title)}</span></span>`).join('')}</div></div>`).join('')}`;
}

/** The map's areas (a city's sections and districts), if it has any: names and texts, no links and no buttons. */
function areaOpts(pic) {
  const a = page.media && page.media.areas;
  if (!a || a.pic !== pic.id) return null;
  const item = (id) => (a.items || {})[id] || {};
  return {
    load: () => fetch(fileUrl(a.geo), { credentials: 'same-origin' }).then((r) => r.json()),
    name: (id) => item(id).n || '', close: (id) => (item(id).c ? fileUrl(item(id).c) : ''),
    card: (id, info) => { const x = item(id), code = id.includes('-') ? id : info.what + ' ' + id;
      return `<div class="wac-head"><b>${esc(x.n || code)}</b><span class="muted tiny">${esc([x.n ? code : '', info.kind].filter(Boolean).join(' · '))}</span></div>${x.t || info.text ? `<div class="wmc-note">${esc(x.t || info.text).replace(/\n/g, '<br>')}</div>` : ''}`; },
    open: area, onArea: (id) => { area = id; },
  };
}
function draw() {
  const host = $('.mscreen-map'), msg = $('.mscreen-msg'), title = $('.mscreen-title');
  const pic = page && coverOf(page);
  if (ctl) { view = ctl.getView(); ctl.destroy(); ctl = null; }
  if (nextView !== undefined) { view = nextView; nextView = undefined; }
  if (!pic) {
    host.innerHTML = '';
    msg.hidden = false;
    msg.textContent = page ? 'This map has no picture yet.' : 'Open a map in the World and choose “Show on 2nd screen”.';
    title.hidden = true;
    return;
  }
  msg.hidden = true;
  title.hidden = false; title.textContent = page.title;
  document.title = page.title + ' — 2nd screen';
  ctl = mountMap(host, {
    src: fileUrl(pic.id), low: pic.t ? fileUrl(pic.t) : '', w: pic.w, h: pic.h, pins: page.media.pins,
    label: pinName, card, controls: false, view, areas: areaOpts(pic), hud: !!areaOpts(pic),
  });
  if (cardPin) ctl.openCard(cardPin);
}

/** A map from the World page: shown as given (it's already the players' view). */
function show(m) {
  const changed = !page || page.id !== m.map.id;
  page = m.map;
  if (m.pages) pages = new Map(m.pages.map((x) => [x.id, x]));
  mapId = page.id;
  if (changed) cardPin = null;
  if (m.area !== undefined) area = m.area; else if (changed) area = null;
  nextView = m.view || (changed ? null : undefined);
  draw();
}

/** The map from the server (opened on its own, or to catch changes made elsewhere). */
async function load() {
  if (!partyId || !mapId) { draw(); return; }
  try {
    const r = await api('world', null, { party: partyId }, 15000);
    const all = r.pages || [];
    pages = new Map(all.filter((p) => p.visible).map((p) => [p.id, { id: p.id, title: p.title, category: p.category, cover: coverOf(p) }]));
    const p = all.find((x) => x.id === mapId);
    if (!p) { page = null; draw(); return; }
    const next = forPlayers(p);
    if (JSON.stringify(next) !== JSON.stringify(page)) { page = next; draw(); }
  } catch (e) {
    if (!page) { $('.mscreen-msg').hidden = false; $('.mscreen-msg').textContent = (e instanceof LoggedOutError || e.status === 401) ? 'Sign in on this computer first, then open the 2nd screen again.' : 'The map could not be loaded. Check the connection.'; }
  }
}

// ---- the World page on this computer
const ch = 'BroadcastChannel' in window && partyId ? new BroadcastChannel('pf2e-mapscreen-' + partyId) : null;
if (ch) {
  ch.onmessage = (e) => {
    const m = e.data || {};
    if (m.type === 'who') { ch.postMessage({ type: 'ready', map: mapId, full: isFullNow() }); hello(); }
    else if (m.type === 'show' && m.map) { lastPush = Date.now(); show(m); }
    // "Close 2nd screen" on the World page. A window the browser won't let a page close (opened by hand) says so.
    else if (m.type === 'close') { try { window.close(); } catch (e) { /* ignore */ } setTimeout(() => ch.postMessage({ type: 'cantclose' }), 400); }
    else if (m.type === 'view' && page && m.map === page.id) { lastPush = Date.now(); view = m.view; if (ctl) ctl.setView(m.view); }
    else if (m.type === 'area' && page && m.map === page.id) { lastPush = Date.now(); if (ctl) ctl.showArea(m.area, false); area = m.area; }
    else if (m.type === 'card' && page && m.map === page.id) {
      cardPin = m.pin || null;
      if (ctl) { if (cardPin) ctl.openCard(cardPin); else ctl.closeCard(); }
    }
  };
  ch.postMessage({ type: 'ready', map: mapId, full: false });
  window.addEventListener('pagehide', () => ch.postMessage({ type: 'bye' }));
}
load();
// Changes made on another device (or with the World page closed) still arrive, a little later.
setInterval(() => { if (Date.now() - lastPush > 25000 && document.visibilityState === 'visible') load(); }, 30000);

// ---- full screen: browsers only allow it after a click, in this window or (Chrome, Edge) handed over by the World page
// that opened it: a click there passes the right to go full screen to this window (capability delegation).
const fs = $('.mscreen-fs');
const isFull = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
// Browser full screen with F11 doesn't count as page full screen, so a window as tall as the screen counts too.
function isFullNow() { return isFull() || window.innerHeight >= screen.height - 2; }
let wasFull = null;
const syncFs = () => {
  fs.hidden = isFullNow() || fs.dataset.tried === '1';
  // The World page shows its "Full screen on TV" button while this isn't.
  if (ch && wasFull !== isFullNow()) { wasFull = isFullNow(); ch.postMessage({ type: 'fs', full: wasFull }); }
};
window.addEventListener('resize', syncFs);
// at: where the TV is (from the World page, Chrome and Edge once allowed): full screen goes onto that screen, wherever this
// window sits.
const goFull = async (at) => {
  const el = document.documentElement, req = el.requestFullscreen || el.webkitRequestFullscreen;
  if (!req) return false;
  let opts;
  if (at && 'getScreenDetails' in window) {
    try {
      const sd = await window.getScreenDetails();
      const s = sd.screens.find((x) => x.left === at.left && x.top === at.top);
      if (s && !(isFull() && s.left === sd.currentScreen.left && s.top === sd.currentScreen.top)) opts = { screen: s };
    } catch (e) { /* not allowed: this screen */ }
  }
  if (isFull() && !opts) return true;
  const go = async (o) => { const r = o ? req.call(el, o) : req.call(el); if (r && r.then) await r; return isFull() || !!r; };
  try { return await go(opts); } catch (e) { /* that screen refused: this one, then */ }
  if (!opts) return false;
  try { return await go(); } catch (e) { return false; }
};
// The World page that opened this window learns which window it is, so it can hand full screen over later too
// (after a reload of the World page as well).
function hello() { try { if (window.opener && !window.opener.closed) window.opener.postMessage({ type: 'mapscreen-hello', party: partyId }, location.origin); } catch (e) { /* another site, or gone */ } }
hello();
window.addEventListener('message', (e) => {
  if (e.origin !== location.origin || !e.data || e.data.type !== 'mapscreen-full') return;
  goFull(e.data.at).then((ok) => { if (ch) ch.postMessage({ type: 'fs', full: ok || isFullNow(), asked: true }); syncFs(); });
});
if (document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen) {
  fs.hidden = false; syncFs();
  // After one try the hint goes away either way (F or a click tries again).
  document.addEventListener('click', () => { goFull(); fs.dataset.tried = '1'; setTimeout(syncFs, 300); });
}
document.addEventListener('fullscreenchange', syncFs);
document.addEventListener('webkitfullscreenchange', syncFs);
document.addEventListener('keydown', (e) => { if (e.key === 'f' || e.key === 'F') goFull(); });
// The mouse pointer hides when it stops moving, so it doesn't sit on the TV.
let idle = 0;
const wake = () => { document.body.classList.remove('idle'); clearTimeout(idle); idle = setTimeout(() => document.body.classList.add('idle'), 2500); };
document.addEventListener('mousemove', wake); wake();
