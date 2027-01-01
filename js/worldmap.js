// The World's maps: a big picture you drag and zoom (mouse, wheel, pinch, keys), with pins that open World pages
// or other maps. The GM's "Edit pins" mode adds pins with a tap and moves them by dragging.
// Pin positions are fractions of the picture (0–1), so they stay put however the map is zoomed.

const ICONS = {
  landmark: '<path d="M6 21V4"/><path d="M6 4h11l-2.5 4L17 12H6"/>',
  location: '<path d="M2 20l7-12 4 7 2.5-3.5L22 20z"/>',
  city: '<path d="M3 21h18"/><path d="M5 21V10l4-3v14"/><path d="M9 21V4h6v17"/><path d="M15 21v-10h4v10"/>',
  event: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
  person: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  club: '<path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>',
  casino: '<path d="M12 3l7 9-7 9-7-9z"/>',
  food: '<path d="M4 11h16a8 8 0 0 1-16 0z"/><path d="M9 7V4M13 7V3"/>',
  market: '<path d="M4 9l2-5h12l2 5"/><path d="M5 9v11h14V9"/><path d="M4 9h16"/>',
  home: '<path d="M4 11l8-7 8 7"/><path d="M6 10v10h12V10"/>',
  hotel: '<path d="M3 19V6"/><path d="M3 15h18v4"/><path d="M7 15v-4h10a4 4 0 0 1 4 4"/>',
  church: '<path d="M12 3v18"/><path d="M7 8h10"/>',
  fight: '<path d="M5 5l14 14M19 5L5 19"/>',
  clinic: '<path d="M12 5v14M5 12h14"/>',
  crime: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17v.1"/>',
  work: '<rect x="4" y="8" width="16" height="11"/><path d="M9 8V5h6v3"/>',
  transport: '<rect x="6" y="4" width="12" height="13" rx="3"/><path d="M6 11h12M9 17l-2 4M15 17l2 4"/>',
  map: '<path d="M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3z"/><path d="M9 3v15M15 6v15"/>',
  other: '<circle cx="12" cy="12" r="3.5"/>',
  picture: '<rect x="3" y="5" width="18" height="14"/><circle cx="8.5" cy="10" r="1.5"/><path d="M4 18l5-5 3 3 4-5 4 5"/>',
  page: '<path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4"/><path d="M10 12h5M10 16h5"/>',
};
/** Types of pins, in the order they're offered. */
export const PIN_TYPES = [
  { id: 'landmark', label: 'Landmark', color: '#1f9f9f' },
  { id: 'location', label: 'Location', color: '#2f9e6e' },
  { id: 'city', label: 'City', color: '#d9a62e' },
  { id: 'event', label: 'Event', color: '#d9453d' },
  { id: 'person', label: 'Person', color: '#cf5b93' },
];
/** More kinds of places, offered on maps with areas (a city), where pins are glowing points. */
export const POINT_TYPES = [
  { id: 'club', label: 'Club', color: '#a855c8' },
  { id: 'casino', label: 'Casino', color: '#b98a1e' },
  { id: 'food', label: 'Food', color: '#4f9a3a' },
  { id: 'market', label: 'Market', color: '#1f9f86' },
  { id: 'home', label: 'Home', color: '#4a7fc1' },
  { id: 'hotel', label: 'Hotel', color: '#c14a6e' },
  { id: 'church', label: 'Church', color: '#7a63c9' },
  { id: 'fight', label: 'Fights', color: '#d9453d' },
  { id: 'clinic', label: 'Clinic', color: '#2a8fc4' },
  { id: 'crime', label: 'Crime', color: '#c2602a' },
  { id: 'work', label: 'Company', color: '#64748b' },
  { id: 'transport', label: 'Transport', color: '#1f9f9f' },
].concat(PIN_TYPES.filter((t) => t.id !== 'city'));
export const PIN = Object.fromEntries(PIN_TYPES.concat(POINT_TYPES).map((t) => [t.id, t]));
// Pins saved with the first set of types show as the nearest new one (the server converts them when the map is saved).
const OLD = { town: 'city', dungeon: 'location', danger: 'event', quest: 'event', shop: 'location', camp: 'location', map: 'location', other: 'location' };
export const pinType = (p) => PIN[p && p.type] || PIN[OLD[p && p.type]] || PIN.location;
export const pinIcon = (type, cls = '') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[type] || ICONS.other}</svg>`;
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// The same types as glowing points.
const NEON = {
  club: '#ffd35a', casino: '#ffb02e', food: '#5dff9b', market: '#4df0c0', home: '#8fc4ff', hotel: '#ff7d9c', church: '#b99bff', fight: '#ff5a4d', clinic: '#4fd8ff', crime: '#ff8c3b', work: '#dbe6ff', transport: '#5ff4ff',
  landmark: '#5ff4ff', location: '#5dff9b', city: '#ffd35a', event: '#ff5a4d', person: '#ff5fb4',
};
/** What stands in a glowing point's window: its name and a short text, with its picture beside them.
 *  pic: HTML for the picture's place ('' when there is none). */
export function pointHtml(p, name, hidden = false, pic = '') {
  const note = String(p.note || '').trim();
  return `<div class="hud-main ${pic ? 'has-pic' : ''}">${pic}<div class="hud-tx">
    <div class="hud-t">${esc(name)}</div>${hidden ? '<div><span class="wl-hidden">Hidden from players</span></div>' : ''}
    ${note ? `<div class="hud-n">${esc(note).replace(/\n/g, '<br>')}</div>` : ''}</div></div>`;
}
const MARKER = '<svg class="wpin-shape" viewBox="0 0 34 44" aria-hidden="true"><path d="M17 43C15.6 37 2 28 2 17a15 15 0 0 1 30 0c0 11-13.6 20-15 26z"/></svg>';

/**
 * Puts an interactive map into `host`.
 * opts: src, low (small copy shown while the big one loads), w, h (picture size), pins,
 *   label(pin) → the pin's name, card(pin) → HTML for the pin's card, wireCard(el, pin, api),
 *   state ({s,tx,ty,vw,vh} to come back to), onState(state), focus (pin id to centre and open), open (pin id to open),
 *   list (an element for the "Places on this map" list), gm (shows hidden pins as such),
 *   onPlace(x, y) and onMove(id, x, y) and onEditPin(pin) — used in edit mode,
 *   onEditToggle() (shows an "Edit pins" button on the map, for full screen), max (start in full screen), onMax(on),
 *   view ({cx,cy,z} to start at), onView({cx,cy,z}) (centre as fractions of the picture, zoom relative to "whole map"),
 *   onCard(pin id or null), controls (false: no buttons, for the second screen),
 *   hud (true: pins are glowing points; the mouse over one opens its window, tied to it by a line; a click keeps it open),
 *   areas (parts of the map that light up and open, like a city's sections and, inside them, districts):
 *     { load() → Promise of the outlines, name(id) → the GM's name for it or '', close(id) → address of its close-up picture or '',
 *       list (an element for buttons to the big areas), card(id, info) → HTML for its card, wireCard(el, id), onArea(id or null), open (id to start in) }.
 *     km (in the outlines, optional): how many kilometres the picture is wide; roads (optional): its main roads, see roadNet.
 *     The outlines: { size, what, top:[{id,c,w,s,d,x,y,b}], sub:[{id,s,t,d,x,y,b}], marks:[{t,x,y}] }: size: the width the outlines
 *     are drawn in; d: outline; x,y: where its name goes; b: its box; c: colour; w, s, t: where it is, about it, its kind;
 *     sub.s: the section it's in.
 *   ruler (true: a ruler button, on maps whose outlines say how wide they are in km: tap places to measure between them).
 *   ground ({ name, load() → its shapes }: a button that colours the map by who holds what, with a legend. The shapes:
 *     { size, f:[{n,c,t,d,at:[[x,y]]}], con:[{a,b,d}] }: who (name, colour, about, outline, where the name goes) and the contested
 *     parts, striped in the colours of a and b).
 * Returns { setEdit(on), focus(id), openCard(id), closeCard(), setView(v), getView(), showArea(id, fly), getArea(), destroy() }.
 */
export function mountMap(host, opts) {
  const W = Math.max(1, opts.w || 1), H = Math.max(1, opts.h || 1);
  const pins = (opts.pins || []).map((p) => ({ ...p }));
  let s = 1, tx = 0, ty = 0, fit = 1, vw = 1, vh = 1, edit = false, labels = true, ready = false, cardFor = null;
  try { labels = localStorage.getItem('pf2e.map.labels') !== '0'; } catch (e) { /* ignore */ }
  host.innerHTML = `
    <div class="wmap ${labels ? '' : 'no-labels'}">
      <div class="wmap-view" tabindex="0" role="application" aria-label="Map. Drag to move, pinch or use + and − to zoom.">
        ${opts.low ? `<img class="wmap-img low" src="${esc(opts.low)}" alt="" draggable="false">` : ''}
        <img class="wmap-img full" src="${esc(opts.src)}" alt="" draggable="false">
        ${opts.ground ? '<svg class="wmap-ground" aria-hidden="true"></svg>' : ''}
        ${opts.areas ? '<svg class="wmap-areas" aria-hidden="true"></svg>' : ''}
        ${opts.hud ? '<svg class="wmap-lead" aria-hidden="true"><path class="ld-g"/><path class="ld"/><circle r="3.5"/></svg>' : ''}
        ${opts.ruler ? '<svg class="wmap-rule" aria-hidden="true"><path class="rl-g"/><path class="rl"/><path class="rl next"/><g></g><text></text></svg>' : ''}
        <div class="wmap-pins"></div>
        <div class="wmap-card" hidden></div>
        <div class="wmap-hint" hidden></div>
      </div>
      ${opts.areas ? '<div class="wmap-abar" hidden><button type="button" class="wmap-aback"></button><b></b></div><div class="wmap-acard" hidden></div>' : ''}
      ${opts.ruler ? '<div class="wmap-dist" role="status" hidden></div>' : ''}
      ${opts.ground ? '<div class="wmap-legend" hidden></div>' : ''}
      <div class="wmap-ctl" ${opts.controls === false ? 'hidden' : ''}>
        <button type="button" data-act="in" aria-label="Zoom in" title="Zoom in">+</button>
        <button type="button" data-act="out" aria-label="Zoom out" title="Zoom out">−</button>
        <button type="button" data-act="fit" aria-label="Show the whole map" title="Show the whole map"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/></svg></button>
        ${opts.ruler ? '<button type="button" data-act="ruler" aria-pressed="false" title="Measure a distance" aria-label="Measure a distance" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 16.5L16.5 3 21 7.5 7.5 21z"/><path d="M7 12.5l2 2M10 9.5l3 3M13 6.5l2 2"/></svg></button>' : ''}
        ${opts.ground ? `<button type="button" data-act="ground" aria-pressed="false" title="${esc(opts.ground.name)}" aria-label="${esc(opts.ground.name)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l9 5-9 5-9-5z"/><path d="M3 12.5l9 5 9-5"/><path d="M3 17l9 5 9-5"/></svg></button>` : ''}
        <button type="button" data-act="labels" aria-pressed="${labels}" title="Names on pins">Aa</button>
        ${opts.onEditToggle ? '<button type="button" data-act="edit" aria-pressed="false" title="Edit pins"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/></svg></button>' : ''}
        <button type="button" data-act="max" aria-pressed="false" title="Full screen"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3h7v7M10 21H3v-7M21 3l-7 7M3 21l7-7"/></svg></button>
      </div>
    </div>`;
  const root = host.querySelector('.wmap'), view = root.querySelector('.wmap-view');
  const imgs = [...root.querySelectorAll('.wmap-img')], full = root.querySelector('.wmap-img.full');
  const layer = root.querySelector('.wmap-pins'), card = root.querySelector('.wmap-card'), hint = root.querySelector('.wmap-hint');
  const lead = root.querySelector('.wmap-lead');
  if (opts.hud) root.classList.add('hud');
  // The frosted glass of the box around the map would be worked out again on every frame while anything on the map moves.
  const glass = host.closest ? host.closest('.card') : null;
  if (glass) glass.classList.add('no-glass');
  imgs.forEach((im) => { im.style.width = W + 'px'; im.style.height = H + 'px'; });
  const markLoaded = () => { root.classList.add('loaded'); };
  if (full.complete && full.naturalWidth) markLoaded(); else full.addEventListener('load', markLoaded);
  full.addEventListener('error', () => { root.classList.add('failed'); });

  // ---- view transform
  const minS = () => fit * 0.8;
  const maxS = () => Math.max(fit * 10, 3);
  function measure() {
    const r = view.getBoundingClientRect();
    vw = Math.max(1, r.width); vh = Math.max(1, r.height);
    fit = Math.min(vw / W, vh / H);
  }
  function clamp() {
    s = Math.max(minS(), Math.min(maxS(), s));
    const w2 = W * s, h2 = H * s;
    tx = w2 <= vw ? (vw - w2) / 2 : Math.min(vw * 0.25, Math.max(vw * 0.75 - w2, tx));
    ty = h2 <= vh ? (vh - h2) / 2 : Math.min(vh * 0.25, Math.max(vh * 0.75 - h2, ty));
  }
  let stateTimer = 0, rule = null, km = 0, roads = null, direct = false, areas = null, ground = null, groundOn = false, flyRaf = 0, soonRaf = 0, moving = false, stillTimer = 0;
  // A mouse reports many moves between two frames: the map is drawn once for each frame.
  const applySoon = () => { if (!soonRaf) soonRaf = requestAnimationFrame(apply); };
  /** While the map moves, the points stop pulsing and sizes are only corrected now and then; once it is still it is drawn once more, exactly. */
  function nowMoving() {
    if (!moving) { moving = true; root.classList.add('moving'); }
    clearTimeout(stillTimer);
    stillTimer = setTimeout(() => { if (flyRaf || pts.size) { nowMoving(); return; } moving = false; root.classList.remove('moving'); apply(); }, 180);
  }
  function apply() {
    if (soonRaf) { cancelAnimationFrame(soonRaf); soonRaf = 0; nowMoving(); }
    clamp();
    const t = `translate(${tx}px, ${ty}px) scale(${s})`;
    imgs.forEach((im) => (im.style.transform = t));
    if (areas) areas.moved(t);
    if (ground) ground.moved(t);
    const byId = new Map(pins.map((p) => [p.id, p]));
    for (const el of layer.children) {
      const p = byId.get(el.dataset.pin);
      if (p) el.style.transform = `translate(${tx + p.x * W * s}px, ${ty + p.y * H * s}px)`;
    }
    placeCard();
    if (rule) drawRule();
    clearTimeout(stateTimer);
    stateTimer = setTimeout(() => opts.onState && opts.onState({ s, tx, ty, vw, vh }), 200);
    if (opts.onView && ready && !viewRaf) viewRaf = requestAnimationFrame(() => { viewRaf = 0; opts.onView(getView()); });
  }
  let viewRaf = 0;
  /** Where the map is looked at, independent of the window's size: centre (0–1 across the picture) and zoom (1 = whole map). */
  function getView() { return { cx: (vw / 2 - tx) / (W * s), cy: (vh / 2 - ty) / (H * s), z: s / fit }; }
  function setView(v) {
    stopFly();
    if (!v || !isFinite(v.cx) || !isFinite(v.cy) || !isFinite(v.z)) return;
    s = Math.max(minS(), Math.min(maxS(), fit * v.z));
    tx = vw / 2 - v.cx * W * s; ty = vh / 2 - v.cy * H * s;
    apply();
  }
  function zoomAt(px, py, ns) {
    const ix = (px - tx) / s, iy = (py - ty) / s;
    s = Math.max(minS(), Math.min(maxS(), ns));
    tx = px - ix * s; ty = py - iy * s;
    clamp(); applySoon();
  }
  const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const stopFly = () => { if (flyRaf) cancelAnimationFrame(flyRaf); flyRaf = 0; };
  /** Glides to a view: s2 the scale, cx, cy the point of the picture (in its pixels) that ends up at px, py in the window. */
  function flyTo(s2, cx, cy, px, py, now) {
    stopFly();
    s2 = Math.max(minS(), Math.min(maxS(), s2));
    if (now || calm) { s = s2; tx = px - cx * s; ty = py - cy * s; apply(); return; }
    // The point moves in a straight line in the window while the scale changes evenly to the eye.
    const s1 = s, x1 = tx + cx * s, y1 = ty + cy * s, t0 = performance.now(), k = Math.log(s2 / s1);
    const step = (n) => {
      const u = Math.min(1, (n - t0) / 520), e = 1 - Math.pow(1 - u, 3);
      s = s1 * Math.exp(k * e); tx = x1 + (px - x1) * e - cx * s; ty = y1 + (py - y1) * e - cy * s;
      flyRaf = u < 1 ? requestAnimationFrame(step) : 0;
      nowMoving(); apply();
    };
    flyRaf = requestAnimationFrame(step);
  }
  function showAll() { stopFly(); s = fit; tx = (vw - W * s) / 2; ty = (vh - H * s) / 2; apply(); }
  function centerOn(p, scale) {
    stopFly();
    s = Math.max(minS(), Math.min(maxS(), scale || s));
    tx = vw / 2 - p.x * W * s; ty = vh / 2 - p.y * H * s;
    apply();
  }

  // ---- pins
  const nameOf = (p) => (opts.label ? opts.label(p) : p.label) || pinType(p).label;
  function drawPins() {
    layer.innerHTML = pins.map((p) => {
      const t = pinType(p);
      return `<button type="button" class="wpin ${p.hide ? 'hid' : ''}" data-pin="${esc(p.id)}" style="--c:${opts.hud ? NEON[t.id] : t.color}" aria-label="${esc(nameOf(p))}${p.hide ? ' (hidden from players)' : ''}">
        ${opts.hud ? '<span class="wpd"></span>' : MARKER + pinIcon(t.id, 'wpin-ico')}<span class="wpin-label">${esc(nameOf(p))}</span></button>`;
    }).join('');
    if (opts.list) drawList();
    apply();
  }
  function drawList() {
    const kinds = opts.hud ? POINT_TYPES : PIN_TYPES;
    const order = (p) => kinds.findIndex((t) => t.id === pinType(p).id);
    const sorted = pins.slice().sort((a, b) => order(a) - order(b) || nameOf(a).localeCompare(nameOf(b), undefined, { numeric: true, sensitivity: 'base' }));
    opts.list.innerHTML = sorted.length ? `<h3 class="wm-title">Places on this map <span class="n">${sorted.length}</span></h3>
      <div class="wpl">${sorted.map((p) => `<button type="button" class="wpl-item ${p.hide ? 'hid' : ''}" data-goto="${esc(p.id)}" style="--c:${pinType(p).color}">
        <span class="wpl-ico">${pinIcon(pinType(p).id)}</span><span class="wpl-name">${esc(nameOf(p))}</span>${p.hide ? '<span class="wpl-hid">Hidden</span>' : ''}</button>`).join('')}</div>` : '';
    opts.list.querySelectorAll('[data-goto]').forEach((b) => (b.onclick = () => {
      host.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      focus(b.dataset.goto);
    }));
  }
  function pulse(id) {
    const el = layer.querySelector(`[data-pin="${CSS.escape(id)}"]`);
    if (!el) return;
    el.classList.remove('pulse'); void el.offsetWidth; el.classList.add('pulse');
  }

  // ---- the pin's card
  let soft = false, softTimer = 0; // soft: opened by the mouse passing over (hud), closes when it leaves
  function openCard(id, passing) {
    const p = pins.find((x) => x.id === id);
    if (!p || !opts.card) return;
    const wasSoft = soft && cardFor === id;
    clearTimeout(softTimer); soft = passing === true; root.classList.toggle('soft', soft);
    if (opts.hud && cardFor === id) { if (wasSoft && !soft) { placeCard(); if (opts.onCard) opts.onCard(id); } return; }
    if (opts.hud) { card.style.setProperty('--c', NEON[pinType(p).id]); lead.style.setProperty('--c', NEON[pinType(p).id]); [card, lead].forEach((e) => { e.classList.remove('in'); void e.getBoundingClientRect(); e.classList.add('in'); }); }
    cardFor = id; root.classList.add('has-card');
    card.innerHTML = `<button type="button" class="wmap-card-x" aria-label="Close">×</button>${opts.hud ? `<div class="hud-in">${opts.card(p)}</div>` : opts.card(p)}`;
    card.hidden = false;
    card.querySelector('.wmap-card-x').onclick = closeCard;
    if (opts.wireCard) opts.wireCard(card, p, api);
    layer.querySelectorAll('.wpin.on').forEach((e) => e.classList.remove('on'));
    const el = layer.querySelector(`[data-pin="${CSS.escape(id)}"]`); if (el) el.classList.add('on');
    placeCard();
    if (opts.onCard && !soft) opts.onCard(id);
  }
  function closeCard() {
    const was = cardFor && !soft;
    soft = false; clearTimeout(softTimer); if (lead) lead.classList.remove('in');
    cardFor = null; root.classList.remove('has-card', 'soft'); card.hidden = true; card.innerHTML = '';
    layer.querySelectorAll('.wpin.on').forEach((e) => e.classList.remove('on'));
    if (was && opts.onCard) opts.onCard(null);
  }
  function placeCard() {
    if (!cardFor || card.hidden) return;
    const p = pins.find((x) => x.id === cardFor);
    if (!p) return closeCard();
    if (opts.hud) return placeHud(p);
    if (vw < 560) { card.classList.add('sheet'); card.style.transform = ''; return; }
    card.classList.remove('sheet');
    const cw = card.offsetWidth || 280, ch = card.offsetHeight || 120;
    const px = tx + p.x * W * s, py = ty + p.y * H * s;
    let x = px - cw / 2, y = py - 52 - ch;
    if (y < 8) y = py + 14;
    x = Math.max(8, Math.min(vw - cw - 8, x));
    y = Math.max(8, Math.min(vh - ch - 8, y));
    card.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }
  /** The window stands beside its point, on the side with room, and a line runs from the point to it. */
  let cardSize = null;
  function placeHud(p) {
    const px = tx + p.x * W * s, py = ty + p.y * H * s, low = vw < 560;
    card.classList.toggle('sheet', low);
    // Its size is read when it opens and when the map is still, not on every frame.
    if (!moving || !cardSize || cardSize.id !== p.id || cardSize.low !== low) cardSize = { id: p.id, low, w: card.offsetWidth || 370, h: card.offsetHeight || 150 };
    const cw = cardSize.w, ch = cardSize.h;
    let line, end;
    if (low) {
      card.style.transform = '';
      const top = vh - 8 - ch; end = [Math.max(30, Math.min(vw - 30, px)), top];
      line = py < top - 12 ? `M${px} ${py}V${(py + top) / 2}L${end[0]} ${(py + top) / 2 + Math.abs(end[0] - px)}V${top}` : '';
    } else {
      const right = px + 64 + cw + 60 < vw || px < vw / 2, x = Math.max(8, Math.min(vw - cw - 8, right ? px + 64 : px - 64 - cw));
      let y = py - 46 - ch * 0.4; y = Math.max(8, Math.min(vh - ch - 8, y));
      const hy = y + 25, edge = right ? x : x + cw, dir = right ? 1 : -1, room = Math.max(0, (edge - px) * dir), bend = Math.min(Math.abs(hy - py), room * 0.7);
      card.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      end = [edge, hy];
      line = `M${px} ${py}L${px + bend * dir} ${hy}H${edge}`;
    }
    const out = px < 0 || py < 0 || px > vw || py > vh;
    lead.style.display = line && !out ? '' : 'none';
    lead.querySelectorAll('path').forEach((e) => e.setAttribute('d', line || 'M0 0'));
    const c = lead.querySelector('circle'); c.setAttribute('cx', end[0]); c.setAttribute('cy', end[1]);
  }
  if (opts.hud) {
    const leave = () => { if (soft) { clearTimeout(softTimer); softTimer = setTimeout(() => { if (soft) closeCard(); }, 180); } };
    layer.addEventListener('pointerover', (e) => { const el = e.target.closest('.wpin'); if (!el || e.pointerType !== 'mouse' || edit || rule || pts.size || (cardFor && !soft)) return; openCard(el.dataset.pin, true); });
    layer.addEventListener('pointerout', (e) => { if (e.pointerType === 'mouse') leave(); });
    layer.addEventListener('focusin', (e) => { const el = e.target.closest('.wpin'); if (el && el.matches(':focus-visible') && !edit && !rule) openCard(el.dataset.pin); });
  }
  function focus(id, { zoom = true } = {}) {
    const p = pins.find((x) => x.id === id);
    if (!p) return;
    centerOn(p, zoom ? Math.max(s, Math.min(maxS(), fit * 3)) : s);
    openCard(id); pulse(id);
  }

  // ---- pointer: drag to move, two fingers to zoom, tap a pin, double-tap to zoom in; in edit mode tap adds, drag moves a pin
  const pts = new Map();
  let g = null, lastTap = null;
  const at = (e) => { const r = view.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const frac = (q) => ({ x: Math.max(0, Math.min(1, (q.x - tx) / (W * s))), y: Math.max(0, Math.min(1, (q.y - ty) / (H * s))) });
  const areaAt = (e) => { const el = areas && !edit && e.target.closest ? e.target.closest('.wa-hit') : null; return el ? el.getAttribute('data-area') : null; };
  function startPinch() {
    const [a, b] = [...pts.values()];
    g = { type: 'pinch', d0: Math.max(10, dist(a, b)), s0: s, m0: mid(a, b), tx0: tx, ty0: ty };
  }
  view.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target.closest('.wmap-card')) return;
    stopFly();
    const q = at(e);
    pts.set(e.pointerId, q);
    try { view.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ }
    const pinEl = e.target.closest('.wpin');
    if (pts.size === 1) g = { type: pinEl && edit ? 'pin' : 'pan', pin: pinEl ? pinEl.dataset.pin : null, area: areaAt(e), q0: q, tx0: tx, ty0: ty, moved: false, t0: Date.now() };
    else if (pts.size === 2) startPinch();
    if (e.pointerType === 'mouse') e.preventDefault();
  });
  view.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId) || !g) return;
    const q = at(e);
    pts.set(e.pointerId, q);
    if (g.type === 'pinch' && pts.size >= 2) {
      const [a, b] = [...pts.values()], m = mid(a, b);
      const ns = Math.max(minS(), Math.min(maxS(), g.s0 * (dist(a, b) / g.d0)));
      const ix = (g.m0.x - g.tx0) / g.s0, iy = (g.m0.y - g.ty0) / g.s0;
      s = ns; tx = m.x - ix * s; ty = m.y - iy * s;
      applySoon(); return;
    }
    const dx = q.x - g.q0.x, dy = q.y - g.q0.y;
    if (!g.moved && Math.hypot(dx, dy) > 6) { g.moved = true; root.classList.add('dragging'); }
    if (!g.moved) return;
    if (g.type === 'pan') { tx = g.tx0 + dx; ty = g.ty0 + dy; applySoon(); }
    else if (g.type === 'pin') {
      const p = pins.find((x) => x.id === g.pin);
      if (p) { const f = frac(q); p.x = f.x; p.y = f.y; applySoon(); }
    }
  });
  function end(e) {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    root.classList.remove('dragging');
    if (!g) return;
    if (g.type === 'pinch') {
      if (pts.size === 1) { const q = [...pts.values()][0]; g = { type: 'pan', q0: q, tx0: tx, ty0: ty, moved: true, t0: 0 }; } else g = null;
      return;
    }
    if (pts.size) return;
    const done = g; g = null;
    if (done.type === 'pin') {
      const p = pins.find((x) => x.id === done.pin);
      if (!p) return;
      if (done.moved) { if (opts.onMove) opts.onMove(p.id, p.x, p.y); } else if (opts.onEditPin) opts.onEditPin(p);
      return;
    }
    if (done.moved || e.type === 'pointercancel' || Date.now() - done.t0 > 500) return;
    // a tap
    if (rule) { rulePoint(done.q0); return; }
    if (done.pin) { if (cardFor === done.pin && !soft) closeCard(); else openCard(done.pin); lastTap = null; return; }
    const q = done.q0;
    if (edit) { if (opts.onPlace) { const f = frac(q); if (q.x >= tx && q.y >= ty && q.x <= tx + W * s && q.y <= ty + H * s) opts.onPlace(f.x, f.y); } return; }
    if (cardFor && !soft) { closeCard(); lastTap = null; return; }
    if (areas && done.area && done.area !== areas.current()) { areas.go(done.area); lastTap = null; return; }
    if (lastTap && Date.now() - lastTap.t < 320 && dist(lastTap.q, q) < 30) { zoomAt(q.x, q.y, s * 2); lastTap = null; return; }
    lastTap = { t: Date.now(), q };
  }
  view.addEventListener('pointerup', end);
  view.addEventListener('pointercancel', end);
  view.addEventListener('wheel', (e) => {
    e.preventDefault(); stopFly();
    const q = at(e), d = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
    zoomAt(q.x, q.y, s * Math.exp(-d * 0.0016));
  }, { passive: false });
  view.addEventListener('keydown', (e) => {
    const k = e.key;
    stopFly();
    if (k === '+' || k === '=') zoomAt(vw / 2, vh / 2, s * 1.4);
    else if (k === '-' || k === '_') zoomAt(vw / 2, vh / 2, s / 1.4);
    else if (k === '0') showAll();
    else if (k === 'ArrowLeft') { tx += 80; apply(); } else if (k === 'ArrowRight') { tx -= 80; apply(); }
    else if (k === 'ArrowUp') { ty += 80; apply(); } else if (k === 'ArrowDown') { ty -= 80; apply(); }
    else if (k === 'Escape' && rule) { setRuler(false); e.stopPropagation(); }
    else if (k === 'Escape' && root.classList.contains('max')) setMax(false);
    else if (k === 'Escape' && cardFor) closeCard();
    else if (k === 'Escape' && areas && areas.current()) areas.up();
    else return;
    e.preventDefault();
  });

  // ---- buttons
  // Full screen moves the map to the end of the page (outside any card whose blur would keep it in the card) and back.
  let spot = null;
  function setMax(on) {
    if (on === root.classList.contains('max')) return;
    if (on) {
      spot = document.createComment('map');
      root.parentNode.insertBefore(spot, root);
      document.body.appendChild(root);
    } else if (spot && spot.parentNode) { spot.parentNode.replaceChild(root, spot); spot = null; }
    root.classList.toggle('max', on);
    document.documentElement.classList.toggle('wmap-max-open', on);
    const mb = root.querySelector('[data-act="max"]');
    mb.setAttribute('aria-pressed', String(on)); mb.title = on ? 'Leave full screen' : 'Full screen';
    mb.innerHTML = on ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/></svg>' : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3h7v7M10 21H3v-7M21 3l-7 7M3 21l7-7"/></svg>';
    if (opts.onMax) opts.onMax(on);
    view.focus({ preventScroll: true });
  }
  root.querySelectorAll('.wmap-ctl [data-act]').forEach((b) => (b.onclick = () => {
    const a = b.dataset.act;
    stopFly();
    if (a === 'in') zoomAt(vw / 2, vh / 2, s * 1.5);
    else if (a === 'out') zoomAt(vw / 2, vh / 2, s / 1.5);
    else if (a === 'fit') { if (areas && areas.current()) areas.go(null); else showAll(); }
    else if (a === 'labels') {
      labels = !labels; root.classList.toggle('no-labels', !labels); b.setAttribute('aria-pressed', String(labels));
      try { localStorage.setItem('pf2e.map.labels', labels ? '1' : '0'); } catch (e) { /* ignore */ }
    } else if (a === 'max') setMax(!root.classList.contains('max'));
    else if (a === 'ruler') setRuler(!rule);
    else if (a === 'ground') setGround(!groundOn);
    else if (a === 'edit' && opts.onEditToggle) opts.onEditToggle();
  }));
  const onEsc = (e) => { if (e.key === 'Escape' && rule) { setRuler(false); return; } if (e.key === 'Escape' && root.classList.contains('max') && !document.querySelector('.modal-back')) setMax(false); };
  document.addEventListener('keydown', onEsc);

  // ---- the ruler: each tap adds a place (one on a point takes that point), and the way between them is measured
  const ruleSvg = root.querySelector('.wmap-rule'), distBox = root.querySelector('.wmap-dist');
  const kmBetween = (a, b) => Math.hypot((a.x - b.x) * W, (a.y - b.y) * H) * km / W;
  const kmText = (d) => (d < 0.995 ? Math.round(d * 100) * 10 + ' m' : d < 9.95 ? d.toFixed(1) + ' km' : Math.round(d) + ' km');
  const timeText = (h) => { let m = Math.max(1, Math.round(h * 60)); if (m > 60) m = Math.round(m / 5) * 5; return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : ''); };
  /** The ways to get there: 5 km/h on foot (through the side streets, so a third longer than a straight line), the drive from roadTrip,
   *  and by air 400 km/h plus ten minutes to get up and down. */
  function ways(d, h) {
    const o = [];
    if (direct) return d >= 40 ? `<span>By air <b>${timeText(1 / 6 + d / 400)}</b></span>` : '';
    if (d <= 12) o.push(['On foot', d * 1.35 / 5]);
    o.push(['By car', h]);
    if (d >= 40) o.push(['By air', 1 / 6 + d / 400]);
    return o.map(([n, x]) => `<span>${n} <b>${timeText(x)}</b></span>`).join('');
  }
  /** The main roads as points and the ways between them. geo.roads: { side: speed in the small streets, sp: [speed per kind of road],
   *  j: [kinds that can only be entered where they meet another road], l: [[kind, x, y, x, y, …], …] }; roads that meet share a point. */
  function roadNet(geo) {
    const R = geo.roads, Z = geo.size || W, k1 = km / Z, ids = {}, net = { v: [], to: [], open: [], side: R.side };
    const node = (x, y) => { const k = x + ' ' + y; if (!(k in ids)) { ids[k] = net.v.length; net.v.push({ x: x / Z, y: y / (Z * H / W) }); net.to.push([]); net.open.push(false); } return ids[k]; };
    R.l.forEach((l) => {
      const v = R.sp[l[0]], open = (R.j || []).indexOf(l[0]) < 0;
      for (let i = 1, a = -1; i < l.length - 1; i += 2) {
        const b = node(l[i], l[i + 1]);
        if (open) net.open[b] = true;
        if (a >= 0 && a !== b) { const d = Math.hypot(l[i] - l[i - 2], l[i + 1] - l[i - 1]) * k1; net.to[a].push([b, d, d / v]); net.to[b].push([a, d, d / v]); }
        a = b;
      }
    });
    return net;
  }
  /** The quickest drive: { d (km), h (hours), p (points on the way) }. Small streets to a main road, along the main roads, and small streets
   *  again; or small streets all the way. A map without roads gets an estimate: slow for the first 15 km, faster after that. */
  function roadTrip(a, b) {
    const f = 1.35, w = kmBetween(a, b) * f;
    if (!roads) return { d: w, h: Math.min(w, 15) / 25 + Math.max(0, w - 15) / 50, p: [] };
    const n = roads.v.length, T = new Float64Array(n), D = new Float64Array(n), from = new Int32Array(n).fill(-1), done = new Uint8Array(n);
    for (let i = 0; i < n; i++) { D[i] = kmBetween(a, roads.v[i]) * f; T[i] = roads.open[i] ? D[i] / roads.side : Infinity; }
    let best = w / roads.side, bd = w, end = -1;
    for (;;) {
      let u = -1;
      for (let i = 0; i < n; i++) if (!done[i] && (u < 0 || T[i] < T[u])) u = i;
      if (u < 0 || T[u] >= best) break;
      done[u] = 1;
      if (roads.open[u]) { const e = kmBetween(roads.v[u], b) * f; if (T[u] + e / roads.side < best) { best = T[u] + e / roads.side; bd = D[u] + e; end = u; } }
      roads.to[u].forEach(([j, d, h]) => { if (T[u] + h < T[j]) { T[j] = T[u] + h; D[j] = D[u] + d; from[j] = u; } });
    }
    const p = [];
    for (let u = end; u >= 0; u = from[u]) p.unshift(roads.v[u]);
    return { d: bd, h: best, p };
  }
  function setRuler(on) {
    if (!ruleSvg || !!rule === on || (on && !km)) return;
    if (on && edit && opts.onEditToggle) opts.onEditToggle();
    if (on) closeCard();
    rule = on ? { at: [], next: null } : null;
    root.classList.toggle('ruling', on);
    root.querySelector('[data-act="ruler"]').setAttribute('aria-pressed', String(on));
    ruleSvg.style.display = on ? 'block' : '';
    ruleBox(); if (on) drawRule();
  }
  const ruleSnap = (q) => {
    let best = null, bd = 24;
    pins.forEach((p) => { const d = Math.hypot(tx + p.x * W * s - q.x, ty + p.y * H * s - q.y); if (d < bd) { bd = d; best = p; } });
    return best ? { x: best.x, y: best.y, n: nameOf(best) } : { ...frac(q), n: '' };
  };
  function rulePoint(q) {
    if (q.x < tx || q.y < ty || q.x > tx + W * s || q.y > ty + H * s) return;
    const p = ruleSnap(q), last = rule.at[rule.at.length - 1];
    if (last && kmBetween(last, p) * W / km * s < 6) return;
    if (last) p.trip = roadTrip(last, p);
    rule.at.push(p); rule.next = null;
    ruleBox(); drawRule();
  }
  try { direct = localStorage.getItem('pf2e.map.ruler') === 'direct'; } catch (e) { /* ignore */ }
  const ruleSum = (l) => l.slice(1).reduce((n, p, i) => n + kmBetween(l[i], p), 0);
  function ruleBox() {
    distBox.hidden = !rule;
    if (!rule) { distBox.innerHTML = ''; return; }
    const l = rule.at, d = ruleSum(l), a = l[0], b = l[l.length - 1], go = (k) => l.slice(1).reduce((n, p) => n + p.trip[k], 0);
    const tabs = `<div class="wd-m" role="group" aria-label="How to measure">${[['1', 'Direct'], ['', 'By road']].map(([v, n]) => `<button type="button" data-m="${v}" aria-pressed="${!!v === direct}">${n}</button>`).join('')}</div>`;
    distBox.innerHTML = tabs + (l.length < 2 ? `<div class="wd-hint">${l.length ? `${a.n ? 'From ' + esc(a.n) + '. ' : ''}Tap where it goes` : 'Tap the first place'}</div>`
      : `<div class="wd-km">${kmText(direct ? d : go('d'))}</div><div class="wd-ft">${direct ? `in a straight line, ${kmText(go('d'))} by road` : `by road, ${kmText(d)} in a straight line`}</div>${a.n || b.n ? `<div class="wd-ft">${esc(a.n || 'a place')} → ${esc(b.n || 'a place')}${l.length > 2 ? `, ${l.length - 2} ${l.length > 3 ? 'stops' : 'stop'}` : ''}</div>` : ''}<div class="wd-w">${ways(d, go('h'))}</div>`);
    distBox.querySelectorAll('[data-m]').forEach((x) => (x.onclick = () => {
      if (!rule || direct === !!x.dataset.m) return;
      direct = !!x.dataset.m;
      try { localStorage.setItem('pf2e.map.ruler', direct ? 'direct' : 'road'); } catch (e) { /* ignore */ }
      ruleBox(); drawRule(); distBox.querySelector(`[data-m="${x.dataset.m}"]`).focus({ preventScroll: true });
    }));
    if (l.length) {
      distBox.insertAdjacentHTML('beforeend', `<div class="wd-b">${l.length > 1 ? '<button type="button" data-r="back">Undo</button>' : ''}<button type="button" data-r="new">New</button></div>`);
      distBox.querySelectorAll('[data-r]').forEach((x) => (x.onclick = () => { if (!rule) return; if (x.dataset.r === 'back') rule.at.pop(); else rule.at = []; rule.next = null; ruleBox(); drawRule(); }));
    }
  }
  function drawRule() {
    const on = (p) => [tx + p.x * W * s, ty + p.y * H * s], l = rule.at.map(on), P = ruleSvg.querySelectorAll('path'), tt = ruleSvg.querySelector('text');
    const d = l.map((q, i) => (i ? (direct ? [] : rule.at[i].trip.p).map(on).concat([q]).map((c) => 'L' + c[0].toFixed(1) + ' ' + c[1].toFixed(1)).join('') : 'M' + q[0].toFixed(1) + ' ' + q[1].toFixed(1))).join('');
    P[0].setAttribute('d', d || 'M0 0'); P[1].setAttribute('d', d || 'M0 0');
    const nx = rule.next && l.length ? on(rule.next) : null, z = l[l.length - 1];
    P[2].setAttribute('d', nx ? `M${z[0]} ${z[1]}L${nx[0]} ${nx[1]}` : 'M0 0');
    ruleSvg.querySelector('g').innerHTML = l.map((q) => `<circle cx="${q[0].toFixed(1)}" cy="${q[1].toFixed(1)}" r="5"/>`).join('');
    tt.textContent = nx ? kmText(ruleSum(rule.at.concat(rule.next))) : '';
    if (nx) { const left = nx[0] > vw - 90; tt.setAttribute('x', nx[0] + (left ? -14 : 14)); tt.setAttribute('y', nx[1] - 12); tt.setAttribute('text-anchor', left ? 'end' : 'start'); }
  }
  if (ruleSvg) {
    view.addEventListener('pointermove', (e) => { if (!rule || e.pointerType !== 'mouse' || pts.size || !rule.at.length) return; rule.next = ruleSnap(at(e)); drawRule(); });
    view.addEventListener('pointerleave', () => { if (rule && rule.next) { rule.next = null; drawRule(); } });
  }

  // ---- areas: a section glows under the mouse; a tap flies in and shows its districts; a tap on one of those flies closer
  function mountAreas(geo) {
    const NS = 'http://www.w3.org/2000/svg', svg = root.querySelector('.wmap-areas');
    const bar = root.querySelector('.wmap-abar'), box = root.querySelector('.wmap-acard'), Z = geo.size || W, ZH = Math.round(Z * H / W), uid = 'wa' + Math.random().toString(36).slice(2, 8);
    const el = (n, a, into) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); if (into) into.appendChild(e); return e; };
    const g = (cls) => el('g', { class: cls }, svg);
    const all = {}; let cur = null, sub = null, over = null, lastK = 0;
    geo.top.forEach((a) => { all[a.id] = a; a.kids = []; });
    geo.sub.forEach((a) => { all[a.id] = a; a.up = all[a.s]; if (a.up) a.up.kids.push(a); });
    svg.setAttribute('viewBox', `0 0 ${Z} ${ZH}`); svg.style.width = W + 'px'; svg.style.height = H + 'px';
    const clip = el('path', {}, el('clipPath', { id: uid }, el('defs', {}, svg)));
    const near = el('g', { class: 'wa-near', 'clip-path': `url(#${uid})` }, svg);
    const veil = el('path', { class: 'wa-veil', 'fill-rule': 'evenodd' }, svg);
    const lines = g('wa-lines'), subLines = g('wa-lines sub'), chosen = g('wa-glow chosen'), hover = g('wa-glow hover');
    const hits = g('wa-hits'), subHits = g('wa-hits'), names = g('wa-names'), subNames = g('wa-names sub'), marks = g('wa-names marks');
    const nick = (a) => (opts.areas.name ? opts.areas.name(a.id) : '') || '';
    const colour = (a) => (a.up || a).c || '#7df4ff';
    function name(a, into) {
      const n = nick(a), t = el('text', { x: a.x, y: a.y }, into);
      if (!n) { t.textContent = a.id; return; }
      el('tspan', { x: a.x, dy: '-.1em', class: 'wa-nick' }, t).textContent = n;
      el('tspan', { x: a.x, dy: '1.35em', class: 'wa-code' }, t).textContent = a.id;
    }
    function glow(into, a) {
      into.textContent = '';
      if (!a) return;
      into.style.setProperty('--n', colour(a));
      ['g1', 'g2', 'g3', 'g4'].forEach((k) => el('path', { class: k, d: a.d }, into));
    }
    const dim = (a, v) => { if (a) veil.setAttribute('d', `M0 0H${Z}V${ZH}H0Z${a.d}`); veil.style.fillOpacity = a ? v : 0; };
    geo.top.forEach((a) => { el('path', { d: a.d }, lines); el('path', { class: 'wa-hit', d: a.d, 'data-area': a.id }, hits); name(a, names); });
    (geo.marks || []).forEach((m) => { el('text', { x: m.x, y: m.y }, marks).textContent = m.t; });
    function draw() {
      const a = sub || cur;
      root.classList.toggle('in-area', !!cur);
      [subLines, subHits, subNames, near].forEach((x) => { x.textContent = ''; });
      hover.textContent = ''; over = null;
      if (cur) cur.kids.forEach((k) => { el('path', { d: k.d }, subLines); el('path', { class: 'wa-hit', d: k.d, 'data-area': k.id }, subHits); name(k, subNames); });
      glow(chosen, a); chosen.classList.toggle('close', !!sub);
      dim(a, sub ? 0.72 : 0.62);
      if (sub) {
        const src = opts.areas.close ? opts.areas.close(sub.id) : '';
        if (src) {
          const [x0, y0, x1, y1] = sub.b;
          clip.setAttribute('d', sub.d); near.classList.remove('on');
          const im = el('image', { x: x0, y: y0, width: x1 - x0, height: y1 - y0, preserveAspectRatio: 'none' }, near);
          im.addEventListener('load', () => near.classList.add('on')); im.setAttribute('href', src);
        }
      }
      bar.hidden = !a;
      if (a) {
        bar.querySelector('button').textContent = '‹ ' + (sub ? nick(cur) || (geo.what || 'Section') + ' ' + cur.id : 'Whole map');
        bar.querySelector('b').textContent = nick(a) || (sub ? a.id : (geo.what || 'Section') + ' ' + a.id);
      }
      info(a);
      lastK = 0;
    }
    function info(a) {
      const shown = a || over;
      root.classList.toggle('has-area', !!a);
      box.hidden = !shown || !opts.areas.card;
      if (box.hidden) { box.innerHTML = ''; return; }
      const top = !shown.up;
      box.style.setProperty('--n', colour(shown));
      box.innerHTML = opts.areas.card(shown.id, { what: geo.what || 'Section', kind: top ? `${shown.w}${shown.kids.length ? ` · ${shown.kids.length} districts` : ''}` : `${geo.what || 'Section'} ${shown.s}`, text: top ? shown.s : shown.t, open: shown === (sub || cur) });
      if (shown === (sub || cur) && opts.areas.wireCard) opts.areas.wireCard(box, shown.id);
    }
    function frame(now) {
      const a = sub || cur;
      if (!a) { flyTo(fit, W / 2, H / 2, vw / 2, vh / 2, now); return; }
      const [x0, y0, x1, y1] = a.b, k = W / Z, low = vw < 560, top = 56, foot = low ? Math.min(vh * 0.4, (box.offsetHeight || 0) + 16) : 14, side = low ? 10 : 24;
      const s2 = Math.min((vw - side * 2) / ((x1 - x0) * k), Math.max(80, vh - top - foot) / ((y1 - y0) * k));
      flyTo(s2, (x0 + x1) / 2 * k, (y0 + y1) / 2 * k, vw / 2, top + (vh - top - foot) / 2, now);
    }
    /** Goes into an area (null: back to the whole map). now: without gliding; stay: leave the view where it is. */
    function go(id, now, stay) {
      const a = id && all[id] ? all[id] : null;
      if (cardFor) closeCard();
      sub = a && a.up ? a : null; cur = a ? a.up || a : null;
      draw();
      if (!stay) frame(now); else apply();
      if (opts.areas.onArea) opts.areas.onArea(a ? a.id : null);
    }
    const list = opts.areas.list;
    if (list) {
      list.innerHTML = `<h3 class="wm-title">${esc(geo.what || 'Section')}s <span class="n">${geo.top.length}</span></h3><div class="wal">${geo.top.map((a) => `<button type="button" class="wal-item" data-goarea="${esc(a.id)}" style="--n:${esc(a.c)}"><b>${esc(a.id)}</b><span>${esc(nick(a) || a.w)}</span></button>`).join('')}</div>`;
      list.querySelectorAll('[data-goarea]').forEach((b) => (b.onclick = () => { host.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); go(b.dataset.goarea); }));
    }
    const current = () => { const a = sub || cur; return a ? a.id : null; };
    const up = () => go(sub ? cur.id : null);
    bar.querySelector('button').onclick = up;
    // The mouse only: a finger's tap goes straight in.
    svg.addEventListener('pointerover', (e) => {
      if (e.pointerType !== 'mouse' || edit || rule || pts.size) return;
      const id = areaAt(e), a = id && id !== current() ? all[id] : null;
      if (a === over) return;
      over = a; glow(hover, a);
      if (!cur) { dim(a, 0.42); info(null); }
    });
    svg.addEventListener('pointerleave', () => { if (!over) return; over = null; hover.textContent = ''; if (!cur) { dim(null); info(null); } });
    return {
      go, up, current, frame,
      moved(t) {
        svg.style.transform = t;
        svg.classList.toggle('tight', vw < 560 && s < fit * 1.7); // a phone's whole map: codes only, names would run into each other
        const k = Z / (W * s);
        // Names and lines keep their size on the screen; during a move they are allowed to be a little off.
        if (Math.abs(k / (lastK || 1e9) - 1) > (moving ? 0.14 : 0.002)) {
          lastK = k; svg.style.setProperty('--k', k);
          names.style.fontSize = (vw < 560 ? 22 : 32) * k + 'px'; subNames.style.fontSize = (vw < 560 ? 12 : 14) * k + 'px'; marks.style.fontSize = (vw < 560 ? 10.5 : 13) * k + 'px';
        }
        if (cur && !flyRaf && s < fit * 0.98) { cur = sub = null; draw(); if (opts.areas.onArea) opts.areas.onArea(null); }
      },
    };
  }
  // ---- the ground: who holds what, in colours, with a legend (the GM's)
  function setGround(on) {
    if (!opts.ground) return;
    groundOn = on;
    try { localStorage.setItem('pf2e.map.ground', on ? '1' : '0'); } catch (e) { /* ignore */ }
    const b = root.querySelector('[data-act="ground"]'), box = root.querySelector('.wmap-legend');
    b.setAttribute('aria-pressed', String(on)); box.hidden = !on || !ground; root.classList.toggle('grounded', on && !!ground);
    if (!on || ground) { if (ground) apply(); return; }
    opts.ground.load().then((geo) => {
      if (gone || ground || !geo || !Array.isArray(geo.f)) return;
      ground = mountGround(geo); setGround(groundOn);
    }).catch(() => { if (!gone) setGround(false); });
  }
  function mountGround(geo) {
    const svg = root.querySelector('.wmap-ground'), box = root.querySelector('.wmap-legend'), Z = geo.size || W, ZH = Math.round(Z * H / W), uid = 'wg' + Math.random().toString(36).slice(2, 8);
    const con = geo.con || [], c = (i) => esc(geo.f[i].c);
    svg.setAttribute('viewBox', `0 0 ${Z} ${ZH}`); svg.style.width = W + 'px'; svg.style.height = H + 'px';
    svg.innerHTML = `<defs>${con.map((x, i) => `<pattern id="${uid}${i}" width="22" height="22" patternUnits="userSpaceOnUse"><rect width="11" height="22" fill="${c(x.a)}"/><rect x="11" width="11" height="22" fill="${c(x.b)}"/></pattern>`).join('')}</defs>
      <rect class="wg-dim" width="${Z}" height="${ZH}"/>
      ${geo.f.map((x) => `<path class="wg-f" d="${esc(x.d)}" style="fill:${esc(x.c)};stroke:${esc(x.c)}"/>`).join('')}
      ${con.map((x, i) => `<path class="wg-c" d="${esc(x.d)}" fill="url(#${uid}${i})"/>`).join('')}
      <g class="wg-names">${geo.f.map((x) => (x.at || []).map((q) => `<text x="${+q[0]}" y="${+q[1]}" dy="1.9em">${esc(x.n)}</text>`).join('')).join('')}</g>`;
    const two = con.length ? `background:repeating-linear-gradient(135deg,${c(con[0].a)} 0 4px,${c(con[0].b)} 4px 8px)` : '';
    box.innerHTML = `<div class="wg-h"><b>${esc(opts.ground.name)}</b><button type="button" aria-label="Close">×</button></div><ul>${geo.f.map((x) => `<li><i style="background:${esc(x.c)}"></i><span><b>${esc(x.n)}</b><small>${esc(x.t)}</small></span></li>`).join('')}${two ? `<li><i style="${two}"></i><span><b>Contested</b><small>striped in the colours of both sides</small></span></li>` : ''}</ul>`;
    box.querySelector('button').onclick = () => setGround(false);
    const names = svg.querySelector('.wg-names'), pats = [...svg.querySelectorAll('pattern')];
    let last = 0;
    return { moved(t) {
      svg.style.transform = t;
      const k = Z / (W * s);
      if (!groundOn || Math.abs(k / (last || 1e9) - 1) <= (moving ? 0.14 : 0.002)) return;
      last = k; svg.style.setProperty('--k', k); names.style.fontSize = (vw < 560 ? 9 : 13) * k + 'px';
      pats.forEach((p) => p.setAttribute('patternTransform', `rotate(45) scale(${k})`));
    } };
  }
  let gone = false, areaWanted = opts.areas ? opts.areas.open || null : null;
  function loadAreas() {
    if (!opts.areas) return;
    opts.areas.load().then((geo) => {
      if (gone || !geo || !Array.isArray(geo.top)) return;
      areas = mountAreas(geo);
      km = Number(geo.km) > 0 ? Number(geo.km) : 0;
      roads = opts.ruler && km && geo.roads && geo.roads.l ? roadNet(geo) : null;
      const rb = root.querySelector('[data-act="ruler"]'); if (rb) rb.hidden = !km;
      apply();
      if (areaWanted) areas.go(areaWanted, true, true);
    }).catch(() => { /* the map still works without them */ });
  }

  // ---- size
  let ro = null;
  function resized() {
    const cx = (vw / 2 - tx) / s, cy = (vh / 2 - ty) / s, wasFit = Math.abs(s - fit) < 1e-6;
    measure();
    if (!ready) {
      ready = true;
      const st = opts.state;
      if (opts.view) setView(opts.view);
      else if (st && st.vw && Math.abs(st.vw - vw) < 40 && Math.abs(st.vh - vh) < 40) { s = st.s; tx = st.tx; ty = st.ty; apply(); }
      else showAll();
      if (opts.focus) focus(opts.focus); else if (opts.open) openCard(opts.open);
      return;
    }
    if (flyRaf) { stopFly(); if (areas) return areas.go(areas.current(), true); }
    if (wasFit) return showAll();
    tx = vw / 2 - cx * s; ty = vh / 2 - cy * s; apply();
  }
  const api = {
    setEdit(on) {
      if (on && rule) setRuler(false);
      edit = !!on; root.classList.toggle('editing', edit);
      const eb = root.querySelector('[data-act="edit"]'); if (eb) eb.setAttribute('aria-pressed', String(edit));
      hint.hidden = !edit;
      hint.textContent = 'Tap the map to add a pin. Drag a pin to move it, tap it to change it.';
      if (edit) closeCard();
    },
    focus, openCard, closeCard, setView, getView,
    showArea(id, fly = true) { if (areas) { if (areas.current() !== (id || null)) areas.go(id || null, false, !fly); } else areaWanted = id || null; },
    getArea: () => (areas ? areas.current() : areaWanted),
    destroy() {
      // Out of full screen without telling the page (it is being drawn again, maybe still in full screen).
      if (root.classList.contains('max')) { const cb = opts.onMax; opts.onMax = null; setMax(false); opts.onMax = cb; }
      if (ro) ro.disconnect(); else window.removeEventListener('resize', resized);
      document.removeEventListener('keydown', onEsc);
      document.documentElement.classList.remove('wmap-max-open');
      clearTimeout(stateTimer); clearTimeout(stillTimer);
      if (soonRaf) cancelAnimationFrame(soonRaf);
      if (viewRaf) cancelAnimationFrame(viewRaf);
      if (glass) glass.classList.remove('no-glass');
      stopFly(); gone = true; if (opts.areas) opts.areas.onArea = null;
      opts.onView = null; opts.onCard = null;
    },
  };
  drawPins();
  if (opts.max) setMax(true);
  if (window.ResizeObserver) { ro = new ResizeObserver(() => resized()); ro.observe(view); } else { window.addEventListener('resize', resized); }
  resized();
  loadAreas();
  if (opts.ground) { let on = false; try { on = localStorage.getItem('pf2e.map.ground') === '1'; } catch (e) { /* ignore */ } if (on) setGround(true); }
  return api;
}
