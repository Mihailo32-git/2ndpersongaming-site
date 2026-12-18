// The drawer: one picker for everything (ancestries, feats, spells, choices, skills…).
// A glass panel slides in from the right with search, filter chips, a list and a detail pane.
// On phones it fills the screen and the detail opens over the list with a back button.
import { esc, wireRefs } from './ui.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

/**
 * opts:
 *  title, subtitle, narrow
 *  items: [{ key, name, level, rarity, group, meta, metaClass, disabled, rec }]
 *  selected: key of the current value
 *  chips: [{ id, label, test(item), sub }] — single-select filters, the first is active (or the one named by chip: id);
 *    while searching, matches in the other chips get a button to switch to them. A chip with sub: [{ id, label, test }]
 *    gets a second row of finer filters while it is active (All + each, with how many items each one has right now)
 *  hideDisabled: hide disabled items behind a "Show unavailable" chip
 *  levelFilter: { from, to, max, label } — a row under the chips: "Item level from [A] to [B]"; items outside it are hidden.
 *  search (default true), placeholder
 *  detail(item) → HTML for the detail pane; textRef(item) → rules-text ref loaded below it
 *  instant: pick on click (no detail pane)
 *  pickLabel(item), canPick(item), onPick(item) — return false from onPick to keep the drawer open
 *  fav: { has(key), toggle(key) → on } — a ☆ on every row and in the detail pane (favorite feats); chips can
 *    have a count(items) for a live number in their label, and empty: text for when that chip shows nothing
 *  query: text to start the search with
 *  hidden: { items: [{ name }], what, onShow(query) } — options left out of the list (uncommon and rare ones): a line at the
 *    end says how many (that match the search) with a button to show them
 *  custom(body, api) — render custom content instead of a list
 *  db (for rules text), onClose
 */
export function openDrawer(opts) {
  const o = Object.assign({ search: true, placeholder: 'Search…', chips: [], items: [], hideDisabled: false, limit: 600 }, opts);
  // Drawers stack: a spell picker opened from inside the spell editor sits on top and returns to it.
  const depth = document.querySelectorAll('.drawer').length;
  const back = document.createElement('div');
  back.className = 'drawer-back';
  // Above whatever is open already (a drawer opened from a window, such as the rune picker from the Runes window).
  const top = Math.max(94, ...[...document.querySelectorAll('.modal-back, .drawer, .drawer-back')].map((x) => Number(getComputedStyle(x).zIndex) || 0));
  back.style.zIndex = String(Math.max(95 + depth * 2, top + 1));
  const el = document.createElement('aside');
  el.className = 'drawer' + (o.narrow || o.instant ? ' narrow' : '');
  el.style.zIndex = String(Math.max(96 + depth * 2, top + 2));
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', o.title || 'Choose');
  el.innerHTML = `<header><button type="button" class="dr-back" aria-label="Back to list">‹</button>
      <div class="dr-titles"><h2>${esc(o.title || '')}</h2>${o.subtitle ? `<div class="dr-sub">${o.subtitle}</div>` : ''}</div>
      <button type="button" class="dr-close" aria-label="Close">×</button></header>
    ${o.custom ? '<div class="dr-custom"></div>' : `
    <div class="dr-filters">${o.search ? `<input type="search" placeholder="${esc(o.placeholder)}" aria-label="Search">` : ''}
      ${o.chips.length || o.hideDisabled ? `<div class="dr-chips${o.chips.length > 7 ? ' many' : ''}">${o.chips.map((c, i) => `<button type="button" class="chipbtn ${c.cls || ''}" data-chip="${esc(c.id)}" aria-pressed="${o.chip ? c.id === o.chip : i === 0}">${esc(c.label)}</button>`).join('')}
        ${o.hideDisabled ? '<button type="button" class="chipbtn" data-unavail aria-pressed="false">Show unavailable</button>' : ''}</div>` : ''}
      ${o.chips.some((c) => c.sub && c.sub.length) ? '<div class="dr-chips dr-subchips many" role="group" aria-label="Narrow it down" hidden></div>' : ''}
      ${o.levelFilter ? (() => { const n = Array.from({ length: o.levelFilter.max + 1 }, (_, i) => i);
        return `<div class="dr-level" role="group" aria-label="${esc(o.levelFilter.label || 'Item level')}"><span class="lbl">${esc(o.levelFilter.label || 'Item level')}</span>
        <label>from <select data-lv="from" aria-label="Lowest level">${n.map((i) => `<option value="${i}">${i}</option>`).join('')}</select></label>
        <label>to <select data-lv="to" aria-label="Highest level">${n.map((i) => `<option value="${i}">${i}</option>`).join('')}</select></label></div>`; })() : ''}</div>
    <div class="dr-body"><div class="dr-list" role="listbox" aria-label="${esc(o.title || 'Options')}"></div><div class="dr-detail" aria-live="polite"></div></div>`}`;
  document.body.appendChild(back);
  document.body.appendChild(el);
  document.body.classList.add('noscroll');
  requestAnimationFrame(() => { back.classList.add('open'); el.classList.add('open'); });

  let closed = false;
  const onKey = (e) => {
    if (document.querySelector('.modal-back')) return;
    const all = document.querySelectorAll('.drawer');
    if (all[all.length - 1] !== el) return; // only the top drawer reacts
    if (e.key === 'Escape') { e.preventDefault(); close(); }
  };
  function close() {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey);
    el.remove(); back.remove();
    if (!document.querySelector('.modal-back, .drawer')) document.body.classList.remove('noscroll');
    o.onClose && o.onClose();
  }
  el._close = close;
  back.onclick = close;
  $('.dr-close', el).onclick = close;
  $('.dr-back', el).onclick = () => el.classList.remove('show-detail');
  document.addEventListener('keydown', onKey);
  const api = { close, el };

  if (o.custom) { o.custom($('.dr-custom', el), api); return api; }

  const listEl = $('.dr-list', el), detailEl = $('.dr-detail', el), search = $('input[type=search]', el);
  const lf = o.levelFilter;
  const st = { q: '', chip: (o.chip && o.chips.some((c) => c.id === o.chip) ? o.chip : o.chips[0]?.id) || null, sub: null, unavail: false, focus: o.selected ?? null, minLvl: lf ? (lf.from ?? 0) : 0, maxLvl: lf ? (lf.to ?? lf.max) : null };
  // Everything but the finer filter: search, chip, unavailable, level.
  const passes = (it, q, chip) => (!q || it.name.toLowerCase().includes(q)) && (!chip || !chip.test || chip.test(it))
    && (!o.hideDisabled || st.unavail || !it.disabled || it.key === o.selected)
    && (!lf || it.level == null || (it.level >= st.minLvl && it.level <= st.maxLvl));
  const subOf = (chip) => (chip && chip.sub && st.sub ? chip.sub.find((s) => s.id === st.sub) : null);
  const visible = () => {
    const q = st.q.trim().toLowerCase();
    const chip = o.chips.find((c) => c.id === st.chip), sub = subOf(chip);
    const out = o.items.filter((it) => passes(it, q, chip) && (!sub || sub.test(it)));
    if (!q) return out;
    // Best matches first within each group: "rage" puts Rage before Armored Courage.
    const groupAt = new Map();
    out.forEach((it) => { if (!groupAt.has(it.group)) groupAt.set(it.group, groupAt.size); });
    const rank = (n) => { n = n.toLowerCase(); return n === q ? 0 : n.startsWith(q) ? 1 : n.split(/[\s(:,-]+/).some((w) => w.startsWith(q)) ? 2 : 3; };
    return out.map((it, i) => ({ it, i, g: groupAt.get(it.group), r: rank(it.name) }))
      .sort((a, b) => a.g - b.g || a.r - b.r || a.i - b.i).map((x) => x.it);
  };
  const favBtn = (it) => {
    const on = o.fav.has(it.key);
    return `<button type="button" class="dr-fav ${on ? 'on' : ''}" data-fav="${esc(String(it.key))}" aria-pressed="${on}" aria-label="${on ? 'Remove ' + esc(it.name) + ' from favorites' : 'Add ' + esc(it.name) + ' to favorites'}" title="${on ? 'Favorite' : 'Add to favorites'}">${on ? '★' : '☆'}</button>`;
  };
  // Chips with a count show a live number (favorites change while the drawer is open).
  const chipLabels = () => o.chips.forEach((c) => {
    if (!c.count) return;
    const b = $(`[data-chip="${c.id}"]`, el);
    if (b) b.textContent = `${c.label} · ${c.count(o.items)}`;
  });
  // The finer filters of the active chip: built when the chip changes, their counts kept up to date on every redraw.
  const subRow = $('.dr-subchips', el);
  const buildSubs = () => {
    if (!subRow) return;
    const chip = o.chips.find((c) => c.id === st.chip);
    if (!chip || !chip.sub || !chip.sub.length) { subRow.hidden = true; subRow.innerHTML = ''; return; }
    subRow.hidden = false;
    subRow.innerHTML = [{ id: '', label: 'All ' + chip.label.toLowerCase() }, ...chip.sub].map((s) => `<button type="button" class="chipbtn sub" data-sub="${esc(s.id)}" aria-pressed="${(st.sub || '') === s.id}"><span class="sl">${esc(s.label)}</span> <span class="sn"></span></button>`).join('');
    subRow.scrollLeft = 0;
    $$('[data-sub]', subRow).forEach((b) => (b.onclick = () => {
      st.sub = b.dataset.sub || null;
      $$('[data-sub]', subRow).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      listEl.scrollTop = 0;
      draw();
    }));
  };
  const subCounts = () => {
    if (!subRow || subRow.hidden) return;
    const chip = o.chips.find((c) => c.id === st.chip);
    const q = st.q.trim().toLowerCase();
    const base = o.items.filter((it) => passes(it, q, chip));
    $$('[data-sub]', subRow).forEach((b) => {
      const s = chip.sub.find((x) => x.id === b.dataset.sub);
      const n = s ? base.filter(s.test).length : base.length;
      $('.sn', b).textContent = String(n);
      b.classList.toggle('zero', !n);
    });
  };
  const draw = () => {
    const items = visible();
    let html = '', last = null;
    chipLabels();
    subCounts();
    for (const it of items.slice(0, o.limit)) {
      if (it.group && it.group !== last) { html += `<div class="dr-group">${esc(it.group)}</div>`; last = it.group; }
      const sel = it.key === o.selected;
      if (o.fav) html += '<div class="dr-row">';
      html += `<button type="button" role="option" aria-selected="${sel}" class="dr-item ${sel ? 'selected' : ''} ${it.key === st.focus && !sel ? 'focused' : ''} ${it.disabled ? 'disabled' : ''}" data-key="${esc(String(it.key))}">
        ${it.level != null ? `<span class="lvl">${esc(it.level)}</span>` : ''}<span class="nm"><span class="t">${esc(it.name)}</span>${it.badge || ''}${it.meta ? `<br><span class="m ${it.metaClass || ''}">${it.meta}</span>` : ''}</span>${sel ? '<span class="ok">✓</span>' : ''}</button>`;
      if (o.fav) html += favBtn(it) + '</div>';
    }
    if (items.length > o.limit) html += `<p class="empty-note">Showing the first ${o.limit} — search to narrow it down.</p>`;
    // Matches hidden only by the level filter get a way to show them.
    let above = 0;
    if (lf && st.maxLvl < lf.max) { const keep = st.maxLvl; st.maxLvl = lf.max; above = visible().length - items.length; st.maxLvl = keep; }
    if (above > 0) html += `<button type="button" class="dr-more">${above} more above level ${st.maxLvl} — show ${above === 1 ? 'it' : 'them'}</button>`;
    // Searching inside one tab: say what the other tabs have ("2 in Dedications — show").
    // Only matches you can't already see count, and a tab that shows everything ("All") needs no hints.
    if (st.q.trim() && o.chips.find((c) => c.id === st.chip)?.test) {
      const here = st.chip;
      const seen = new Set(visible().map((x) => x.key));
      for (const c of o.chips) {
        if (c.id === here || !c.test) continue;
        const sub = st.sub;
        st.chip = c.id; st.sub = null; const n = visible().filter((x) => !seen.has(x.key)).length; st.chip = here; st.sub = sub;
        if (n) html += `<button type="button" class="dr-more" data-goto="${esc(c.id)}">${n} in ${esc(c.label.replace(/ · \d+$/, ''))} — show</button>`;
      }
    }
    // Uncommon and rare options the builder leaves out: say so, so nobody thinks the list is all there is.
    if (o.hidden && o.hidden.items.length) {
      const q = st.q.trim().toLowerCase();
      const n = o.hidden.items.filter((x) => !q || x.name.toLowerCase().includes(q)).length;
      if (n) html += `<div class="dr-rare"><span>${q ? `${n} uncommon or rare ${n === 1 ? 'match' : 'matches'} hidden` : `${n} uncommon and rare ${esc(o.hidden.what || 'options')} hidden`}<br><span class="muted small">Ask your GM before taking one.</span></span>
        <button type="button" class="btn small" data-showrare>Show them</button></div>`;
    }
    const chipNow = o.chips.find((c) => c.id === st.chip);
    const emptyTxt = chipNow && chipNow.empty && !st.q.trim() ? (typeof chipNow.empty === 'function' ? chipNow.empty(o.items, st.unavail) : chipNow.empty) : '';
    listEl.innerHTML = html || (emptyTxt ? `<p class="empty-note">${esc(emptyTxt)}</p>`
      : `<p class="empty-note">Nothing matches.${o.hideDisabled && !st.unavail ? ' Try “Show unavailable”.' : ''}</p>`);
    $$('[data-fav]', listEl).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); toggleFav(b.dataset.fav); }));
    const more = $('.dr-more:not([data-goto])', listEl);
    if (more) more.onclick = () => setLvl(st.minLvl, lf.max);
    $$('[data-goto]', listEl).forEach((b) => (b.onclick = () => setChip(b.dataset.goto)));
    const sr = $('[data-showrare]', listEl);
    if (sr) sr.onclick = () => { const q = st.q; close(); o.hidden.onShow(q); };
    $$('.dr-item', listEl).forEach((b) => (b.onclick = () => {
      const it = o.items.find((x) => String(x.key) === b.dataset.key);
      if (!it) return;
      if (o.instant) { if (!it.disabled || o.allowDisabled) pick(it); return; }
      st.focus = it.key;
      $$('.dr-item.focused', listEl).forEach((x) => x.classList.remove('focused'));
      if (!b.classList.contains('selected')) b.classList.add('focused');
      showDetail(it);
      el.classList.add('show-detail');
    }));
  };
  // Starring keeps the list where it is (the row stays put even in the Favorites tab until the next redraw there).
  function toggleFav(key) {
    const it = o.items.find((x) => String(x.key) === key);
    if (!it) return;
    o.fav.toggle(it.key);
    const top = listEl.scrollTop;
    draw();
    listEl.scrollTop = top;
    const d = $('[data-dfav]', detailEl);
    if (d && d.dataset.dfav === key) setDetailFav(d, it);
  }
  function setDetailFav(b, it) {
    const on = o.fav.has(it.key);
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
    b.textContent = on ? '★' : '☆';
    b.setAttribute('aria-label', on ? `Remove ${it.name} from favorites` : `Add ${it.name} to favorites`);
    b.title = on ? 'Favorite: tap to remove' : 'Add to favorites';
  }
  const pick = (it) => {
    const r = o.onPick(it);
    if (r !== false) close();
  };
  const showDetail = async (it) => {
    if (!it) { detailEl.innerHTML = `<p class="muted small">Pick something from the list to read it.</p>`; return; }
    const can = o.canPick ? o.canPick(it) : !it.disabled;
    const sel = it.key === o.selected;
    detailEl.innerHTML = `${o.detail ? o.detail(it) : `<h3>${esc(it.name)}</h3>`}
      ${o.textRef ? '<div class="rules-text small" style="margin-top:8px">Loading…</div>' : ''}
      <div class="dr-take">${sel ? '<p class="ok small" style="margin:0 0 8px">✓ Current choice</p>' : ''}
        <div class="dr-take-btns">${sel && !o.repickSelected ? '' : `<button type="button" class="btn primary block take" ${can ? '' : 'disabled'}>${esc(o.pickLabel ? o.pickLabel(it) : 'Choose ' + it.name)}</button>`}${o.fav ? `<button type="button" class="btn dr-dfav" data-dfav="${esc(String(it.key))}" aria-pressed="false"></button>` : ''}</div></div>`;
    const take = $('.take', detailEl);
    if (take) take.onclick = () => pick(it);
    const df = $('[data-dfav]', detailEl);
    if (df) { setDetailFav(df, it); df.onclick = () => toggleFav(String(it.key)); }
    if (o.textRef && o.db) {
      const ref = o.textRef(it);
      const html = ref ? await o.db.text(ref) : '';
      if (st.focus !== it.key && !(st.focus === null && it.key === o.selected)) return;
      const rt = $('.rules-text', detailEl);
      if (rt) { rt.innerHTML = html || '<p class="muted">No description.</p>'; wireRefs(o.db, detailEl); }
    }
    detailEl.scrollTop = 0;
  };
  if (search) search.oninput = () => { st.q = search.value; draw(); };
  // Opened again with the search it had (after turning on uncommon and rare options).
  if (search && typeof o.query === 'string' && o.query) { search.value = o.query; st.q = o.query; }
  function setChip(id) {
    st.chip = id;
    st.sub = null;
    $$('[data-chip]', el).forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.chip === id)));
    buildSubs();
    listEl.scrollTop = 0;
    draw();
  }
  buildSubs();
  $$('[data-chip]', el).forEach((b) => (b.onclick = () => setChip(b.dataset.chip)));
  // The level filter: from A to B. Moving one past the other moves both, so the range is never empty.
  const lvFrom = $('[data-lv="from"]', el), lvTo = $('[data-lv="to"]', el);
  function setLvl(a, b) {
    if (!lf) return;
    st.minLvl = Math.max(0, Math.min(lf.max, a));
    st.maxLvl = Math.max(0, Math.min(lf.max, b));
    lvFrom.value = String(st.minLvl); lvTo.value = String(st.maxLvl);
    draw();
  }
  if (lf) {
    lvFrom.onchange = () => { const a = Number(lvFrom.value); setLvl(a, Math.max(a, st.maxLvl)); };
    lvTo.onchange = () => { const b = Number(lvTo.value); setLvl(Math.min(b, st.minLvl), b); };
  }
  const un = $('[data-unavail]', el);
  if (un) un.onclick = () => { st.unavail = !st.unavail; un.setAttribute('aria-pressed', String(st.unavail)); draw(); };
  if (lf) setLvl(st.minLvl, st.maxLvl); else draw();
  if (!o.instant) {
    const first = o.items.find((x) => x.key === o.selected);
    showDetail(first || null);
  }
  // Focus the search box only with a mouse and keyboard: on a tablet it would pop the on-screen keyboard over the list.
  const finePointer = window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  if (search && finePointer && window.innerWidth >= 900) setTimeout(() => search.focus(), 60);
  else { const s = listEl.querySelector('.selected'); if (s) s.scrollIntoView({ block: 'center' }); }
  api.redraw = draw;
  api.setItems = (items) => { o.items = items; draw(); };
  return api;
}

export function closeAll() {
  $$('.drawer').forEach((d) => (d._close ? d._close() : d.remove()));
  $$('.drawer-back').forEach((d) => d.remove());
}
