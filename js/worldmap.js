// The World's maps: a big picture you drag and zoom (mouse, wheel, pinch, keys), with pins that open World pages
// or other maps. The GM's "Edit pins" mode adds pins with a tap and moves them by dragging.
// Pin positions are fractions of the picture (0–1), so they stay put however the map is zoomed.

const ICONS = {
  landmark: '<path d="M6 21V4"/><path d="M6 4h11l-2.5 4L17 12H6"/>',
  location: '<path d="M2 20l7-12 4 7 2.5-3.5L22 20z"/>',
  city: '<path d="M3 21h18"/><path d="M5 21V10l4-3v14"/><path d="M9 21V4h6v17"/><path d="M15 21v-10h4v10"/>',
  event: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
  person: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  map: '<path d="M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3z"/><path d="M9 3v15M15 6v15"/>',
  other: '<circle cx="12" cy="12" r="3.5"/>',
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
export const PIN = Object.fromEntries(PIN_TYPES.map((t) => [t.id, t]));
// Pins saved with the first set of types show as the nearest new one (the server converts them when the map is saved).
const OLD = { town: 'city', dungeon: 'location', danger: 'event', quest: 'event', shop: 'location', camp: 'location', map: 'location', other: 'location' };
export const pinType = (p) => PIN[p && p.type] || PIN[OLD[p && p.type]] || PIN.location;
export const pinIcon = (type, cls = '') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[type] || ICONS.other}</svg>`;
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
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
 *   onCard(pin id or null), controls (false: no buttons, for the second screen).
 * Returns { setEdit(on), focus(id), openCard(id), closeCard(), setView(v), getView(), destroy() }.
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
        <div class="wmap-pins"></div>
        <div class="wmap-card" hidden></div>
        <div class="wmap-hint" hidden></div>
      </div>
      <div class="wmap-ctl" ${opts.controls === false ? 'hidden' : ''}>
        <button type="button" data-act="in" aria-label="Zoom in" title="Zoom in">+</button>
        <button type="button" data-act="out" aria-label="Zoom out" title="Zoom out">−</button>
        <button type="button" data-act="fit" aria-label="Show the whole map" title="Show the whole map"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/></svg></button>
        <button type="button" data-act="labels" aria-pressed="${labels}" title="Names on pins">Aa</button>
        ${opts.onEditToggle ? '<button type="button" data-act="edit" aria-pressed="false" title="Edit pins"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/></svg></button>' : ''}
        <button type="button" data-act="max" aria-pressed="false" title="Full screen"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3h7v7M10 21H3v-7M21 3l-7 7M3 21l7-7"/></svg></button>
      </div>
    </div>`;
  const root = host.querySelector('.wmap'), view = root.querySelector('.wmap-view');
  const imgs = [...root.querySelectorAll('.wmap-img')], full = root.querySelector('.wmap-img.full');
  const layer = root.querySelector('.wmap-pins'), card = root.querySelector('.wmap-card'), hint = root.querySelector('.wmap-hint');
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
  let stateTimer = 0;
  function apply() {
    clamp();
    const t = `translate(${tx}px, ${ty}px) scale(${s})`;
    imgs.forEach((im) => (im.style.transform = t));
    for (const el of layer.children) {
      const p = pins.find((x) => x.id === el.dataset.pin);
      if (p) el.style.transform = `translate(${tx + p.x * W * s}px, ${ty + p.y * H * s}px)`;
    }
    placeCard();
    clearTimeout(stateTimer);
    stateTimer = setTimeout(() => opts.onState && opts.onState({ s, tx, ty, vw, vh }), 200);
    if (opts.onView && ready && !viewRaf) viewRaf = requestAnimationFrame(() => { viewRaf = 0; opts.onView(getView()); });
  }
  let viewRaf = 0;
  /** Where the map is looked at, independent of the window's size: centre (0–1 across the picture) and zoom (1 = whole map). */
  function getView() { return { cx: (vw / 2 - tx) / (W * s), cy: (vh / 2 - ty) / (H * s), z: s / fit }; }
  function setView(v) {
    if (!v || !isFinite(v.cx) || !isFinite(v.cy) || !isFinite(v.z)) return;
    s = Math.max(minS(), Math.min(maxS(), fit * v.z));
    tx = vw / 2 - v.cx * W * s; ty = vh / 2 - v.cy * H * s;
    apply();
  }
  function zoomAt(px, py, ns) {
    const ix = (px - tx) / s, iy = (py - ty) / s;
    s = Math.max(minS(), Math.min(maxS(), ns));
    tx = px - ix * s; ty = py - iy * s;
    apply();
  }
  function showAll() { s = fit; tx = (vw - W * s) / 2; ty = (vh - H * s) / 2; apply(); }
  function centerOn(p, scale) {
    s = Math.max(minS(), Math.min(maxS(), scale || s));
    tx = vw / 2 - p.x * W * s; ty = vh / 2 - p.y * H * s;
    apply();
  }

  // ---- pins
  const nameOf = (p) => (opts.label ? opts.label(p) : p.label) || pinType(p).label;
  function drawPins() {
    layer.innerHTML = pins.map((p) => {
      const t = pinType(p);
      return `<button type="button" class="wpin ${p.hide ? 'hid' : ''}" data-pin="${esc(p.id)}" style="--c:${t.color}" aria-label="${esc(nameOf(p))}${p.hide ? ' (hidden from players)' : ''}">
        ${MARKER}${pinIcon(t.id, 'wpin-ico')}<span class="wpin-label">${esc(nameOf(p))}</span></button>`;
    }).join('');
    if (opts.list) drawList();
    apply();
  }
  function drawList() {
    const order = (p) => PIN_TYPES.findIndex((t) => t.id === pinType(p).id);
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
  function openCard(id) {
    const p = pins.find((x) => x.id === id);
    if (!p || !opts.card) return;
    cardFor = id;
    card.innerHTML = `<button type="button" class="wmap-card-x" aria-label="Close">×</button>${opts.card(p)}`;
    card.hidden = false;
    card.querySelector('.wmap-card-x').onclick = closeCard;
    if (opts.wireCard) opts.wireCard(card, p, api);
    layer.querySelectorAll('.wpin.on').forEach((e) => e.classList.remove('on'));
    const el = layer.querySelector(`[data-pin="${CSS.escape(id)}"]`); if (el) el.classList.add('on');
    placeCard();
    if (opts.onCard) opts.onCard(id);
  }
  function closeCard() {
    const was = cardFor;
    cardFor = null; card.hidden = true; card.innerHTML = '';
    layer.querySelectorAll('.wpin.on').forEach((e) => e.classList.remove('on'));
    if (was && opts.onCard) opts.onCard(null);
  }
  function placeCard() {
    if (!cardFor || card.hidden) return;
    const p = pins.find((x) => x.id === cardFor);
    if (!p) return closeCard();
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
  function startPinch() {
    const [a, b] = [...pts.values()];
    g = { type: 'pinch', d0: Math.max(10, dist(a, b)), s0: s, m0: mid(a, b), tx0: tx, ty0: ty };
  }
  view.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target.closest('.wmap-card')) return;
    const q = at(e);
    pts.set(e.pointerId, q);
    try { view.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ }
    const pinEl = e.target.closest('.wpin');
    if (pts.size === 1) g = { type: pinEl && edit ? 'pin' : 'pan', pin: pinEl ? pinEl.dataset.pin : null, q0: q, tx0: tx, ty0: ty, moved: false, t0: Date.now() };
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
      apply(); return;
    }
    const dx = q.x - g.q0.x, dy = q.y - g.q0.y;
    if (!g.moved && Math.hypot(dx, dy) > 6) { g.moved = true; root.classList.add('dragging'); }
    if (!g.moved) return;
    if (g.type === 'pan') { tx = g.tx0 + dx; ty = g.ty0 + dy; apply(); }
    else if (g.type === 'pin') {
      const p = pins.find((x) => x.id === g.pin);
      if (p) { const f = frac(q); p.x = f.x; p.y = f.y; apply(); }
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
    if (done.pin) { if (cardFor === done.pin) closeCard(); else openCard(done.pin); lastTap = null; return; }
    const q = done.q0;
    if (edit) { if (opts.onPlace) { const f = frac(q); if (q.x >= tx && q.y >= ty && q.x <= tx + W * s && q.y <= ty + H * s) opts.onPlace(f.x, f.y); } return; }
    if (cardFor) { closeCard(); lastTap = null; return; }
    if (lastTap && Date.now() - lastTap.t < 320 && dist(lastTap.q, q) < 30) { zoomAt(q.x, q.y, s * 2); lastTap = null; return; }
    lastTap = { t: Date.now(), q };
  }
  view.addEventListener('pointerup', end);
  view.addEventListener('pointercancel', end);
  view.addEventListener('wheel', (e) => {
    e.preventDefault();
    const q = at(e), d = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
    zoomAt(q.x, q.y, s * Math.exp(-d * 0.0016));
  }, { passive: false });
  view.addEventListener('keydown', (e) => {
    const k = e.key;
    if (k === '+' || k === '=') zoomAt(vw / 2, vh / 2, s * 1.4);
    else if (k === '-' || k === '_') zoomAt(vw / 2, vh / 2, s / 1.4);
    else if (k === '0') showAll();
    else if (k === 'ArrowLeft') { tx += 80; apply(); } else if (k === 'ArrowRight') { tx -= 80; apply(); }
    else if (k === 'ArrowUp') { ty += 80; apply(); } else if (k === 'ArrowDown') { ty -= 80; apply(); }
    else if (k === 'Escape' && root.classList.contains('max')) setMax(false);
    else if (k === 'Escape' && cardFor) closeCard();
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
    if (a === 'in') zoomAt(vw / 2, vh / 2, s * 1.5);
    else if (a === 'out') zoomAt(vw / 2, vh / 2, s / 1.5);
    else if (a === 'fit') showAll();
    else if (a === 'labels') {
      labels = !labels; root.classList.toggle('no-labels', !labels); b.setAttribute('aria-pressed', String(labels));
      try { localStorage.setItem('pf2e.map.labels', labels ? '1' : '0'); } catch (e) { /* ignore */ }
    } else if (a === 'max') setMax(!root.classList.contains('max'));
    else if (a === 'edit' && opts.onEditToggle) opts.onEditToggle();
  }));
  const onEsc = (e) => { if (e.key === 'Escape' && root.classList.contains('max') && !document.querySelector('.modal-back')) setMax(false); };
  document.addEventListener('keydown', onEsc);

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
    if (wasFit) return showAll();
    tx = vw / 2 - cx * s; ty = vh / 2 - cy * s; apply();
  }
  const api = {
    setEdit(on) {
      edit = !!on; root.classList.toggle('editing', edit);
      const eb = root.querySelector('[data-act="edit"]'); if (eb) eb.setAttribute('aria-pressed', String(edit));
      hint.hidden = !edit;
      hint.textContent = 'Tap the map to add a pin. Drag a pin to move it, tap it to change it.';
      if (edit) closeCard();
    },
    focus, openCard, closeCard, setView, getView,
    destroy() {
      // Out of full screen without telling the page (it is being drawn again, maybe still in full screen).
      if (root.classList.contains('max')) { const cb = opts.onMax; opts.onMax = null; setMax(false); opts.onMax = cb; }
      if (ro) ro.disconnect(); else window.removeEventListener('resize', resized);
      document.removeEventListener('keydown', onEsc);
      document.documentElement.classList.remove('wmap-max-open');
      clearTimeout(stateTimer);
      if (viewRaf) cancelAnimationFrame(viewRaf);
      opts.onView = null; opts.onCard = null;
    },
  };
  drawPins();
  if (opts.max) setMax(true);
  if (window.ResizeObserver) { ro = new ResizeObserver(() => resized()); ro.observe(view); } else { window.addEventListener('resize', resized); }
  resized();
  return api;
}
