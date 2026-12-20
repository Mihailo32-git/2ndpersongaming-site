// Shared UI pieces: modal dialogs, the rules-text viewer (tap a feat/spell/item to read it), toasts.

import { esc, titleCase, formatPrice, formatBulk, signed, refParts } from './util.js';

export const ACTION_GLYPH = { 1: '◆', 2: '◆◆', 3: '◆◆◆', reaction: '⟲', free: '◇' };

export function actionGlyph(rec) {
  if (!rec) return '';
  if (rec.action === 'reaction') return ACTION_GLYPH.reaction;
  if (rec.action === 'free') return ACTION_GLYPH.free;
  if (rec.action === 'action' && rec.actions) return ACTION_GLYPH[rec.actions] || '';
  if (rec.time) {
    const t = String(rec.time);
    if (/^[123]$/.test(t)) return ACTION_GLYPH[t];
    if (t === 'reaction') return ACTION_GLYPH.reaction;
    if (t === 'free') return ACTION_GLYPH.free;
    if (/^1 to 3$|^1 - 3$/.test(t)) return '◆–◆◆◆';
    if (/^1 or 2$/.test(t)) return '◆/◆◆';
    if (/^2 or 3$/.test(t)) return '◆◆/◆◆◆';
  }
  return '';
}

export function h(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

/** A short message at the bottom. With { action, onAction } it carries a button (Undo) and stays a little longer. */
export function toast(msg, kind = 'info', { action = '', onAction = null } = {}) {
  let box = document.getElementById('toasts');
  if (!box) { box = h('<div id="toasts"></div>'); document.body.appendChild(box); }
  const el = h(`<div class="toast ${kind}${action ? ' has-act' : ''}"><span>${esc(msg)}</span>${action ? `<button type="button" class="toast-act">${esc(action)}</button>` : ''}</div>`);
  box.appendChild(el);
  const close = () => { el.classList.remove('show'); setTimeout(() => el.remove(), 300); };
  if (action) el.querySelector('.toast-act').onclick = () => { close(); if (onAction) onAction(); };
  setTimeout(() => el.classList.add('show'), 10);
  setTimeout(close, action ? 7000 : 2800);
}

/** Opens a modal. Returns {el, body, close}. */
export function modal(title, { wide = false, onClose, cls = '' } = {}) {
  const el = h(`<div class="modal-back"><div class="modal ${wide ? 'wide' : ''} ${esc(cls)}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <header><button class="back" hidden aria-label="Back">‹</button><h2>${esc(title)}</h2><button class="close" aria-label="Close">×</button></header>
    <div class="modal-body"></div></div></div>`);
  // Above whatever is open already (a rules window opened from a drawer stays on top).
  const top = Math.max(0, ...[...document.querySelectorAll('.modal-back, .drawer, .drawer-back')].map((x) => Number(getComputedStyle(x).zIndex) || 0));
  if (top >= 100) el.style.zIndex = String(top + 2);
  document.body.appendChild(el);
  document.body.classList.add('noscroll');
  let closed = false;
  const onKey = (e) => {
    // Only the top-most modal reacts to Escape.
    const all = document.querySelectorAll('.modal-back');
    if (e.key === 'Escape' && all[all.length - 1] === el) { e.stopPropagation(); close(); }
  };
  const close = () => {
    if (closed) return;
    closed = true;
    el.remove();
    document.removeEventListener('keydown', onKey, true);
    if (!document.querySelector('.modal-back, .drawer')) document.body.classList.remove('noscroll');
    onClose && onClose();
  };
  el.querySelector('.close').onclick = close;
  el.addEventListener('click', (e) => { if (e.target === el) close(); });
  document.addEventListener('keydown', onKey, true);
  return { el, body: el.querySelector('.modal-body'), close, setTitle: (t) => (el.querySelector('h2').textContent = t) };
}

/** A trait's entry in traits.json: as written ("agile"), or without its number or die ("deadly-d10" → deadly,
 *  "reload-1" → reload, "versatile-p" → versatile, "thrown-20" → thrown). */
export function traitKey(traits, t) {
  if (!traits || !t) return null;
  t = String(t).toLowerCase();
  if (traits[t]) return t;
  const base = t.replace(/-(?:d\d+|\d+(?:-ft)?|[a-z]{1,2}|[a-z]+-\d+)$/, '');
  return base !== t && traits[base] ? base : null;
}
/** "deadly-d10" → "Deadly d10", "versatile-p" → "Versatile P", "reload-1" → "Reload 1". */
export function traitLabel(t) {
  const m = String(t).match(/^(.*?)-(d\d+|\d+|[a-z]{1,2})$/);
  if (!m) return titleCase(String(t).replace(/-/g, ' '));
  return titleCase(m[1].replace(/-/g, ' ')) + ' ' + (/^d\d+$|^\d+$/.test(m[2]) ? m[2] : m[2].toUpperCase());
}
/** A trait as a link that opens its rules text (lower case, as in stat blocks: "agile, deadly d10"). */
// With the trait list at hand, a trait that has no rules text (an ancestry name like Jotunborn) stays plain text.
export function traitLink(t, cap = false, traits = null) {
  const l = esc(cap ? traitLabel(t) : traitLabel(t).toLowerCase());
  return traits && !traitKey(traits, t) ? l : `<button type="button" class="trait-link" data-trait="${esc(t)}">${l}</button>`;
}
/** The rules text of a trait, in a window like a spell's. */
export async function showTrait(db, t) {
  await db.loadTraits();
  const key = traitKey(db.traits, t);
  const m = modal(traitLabel(t), { cls: 'trait-modal' });
  const val = key && key !== String(t).toLowerCase() ? String(t).slice(key.length + 1) : '';
  m.body.innerHTML = `<p class="muted small">Trait${val ? ` · ${esc(traitLabel(t))}` : ''}</p>`
    + (key ? db.traits[key].split(/\n+/).map((x) => `<p>${esc(x)}</p>`).join('') : '<p class="muted">No rules text for this trait.</p>');
}

export function traitChips(traits, rarity) {
  const list = [];
  if (rarity && rarity !== 'common') list.push(`<span class="trait rarity-${esc(rarity)}" data-trait="${esc(rarity)}">${esc(titleCase(rarity))}</span>`);
  for (const t of traits || []) list.push(`<span class="trait" data-trait="${esc(t)}">${esc(titleCase(t))}</span>`);
  return list.length ? `<div class="traits">${list.join('')}</div>` : '';
}

function metaLines(rec) {
  const p = rec._pack === 'creature-spells' ? 'spells' : rec._pack, rows = [];
  const row = (k, v) => { if (v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length)) rows.push(`<div data-k="${esc(k)}"><b>${esc(k)}</b> ${v}</div>`); };
  if (p === 'feats' || p === 'classfeatures' || p === 'ancestryfeatures') {
    if (rec.prereq?.length) row('Prerequisites', esc(rec.prereq.join('; ')));
    if (rec.freq) row('Frequency', esc(rec.freq.replace('/', ' per ').replace(/PT(\d+)M/, '$1 min').replace('day', 'day')));
    if (rec.arch) row('Archetype', esc(titleCase(rec.arch)));
  }
  if (p === 'spells') {
    row('Traditions', esc((rec.trad || []).map(titleCase).join(', ')));
    row('Cast', esc(/^[123]$/.test(rec.time) ? '' : rec.time) + ' ' + actionGlyph(rec));
    row('Range', esc(rec.range)); row('Area', esc(rec.area)); row('Targets', esc(rec.target));
    if (rec.save) row('Defense', esc(titleCase(rec.save)));
    else if (rec.vs) row('Defense', esc(titleCase(rec.vs)));
    row('Duration', esc(rec.duration) + (rec.sustained ? ' (sustained)' : ''));
    if (rec.cost) row('Cost', esc(rec.cost));
  }
  if (p === 'equipment') {
    row('Price', esc(formatPrice(rec.price, rec)) + (rec.per > 1 ? ` for ${rec.per}` : ''));
    row('Bulk', esc(formatBulk(rec.bulk)));
    if (rec.usage) row('Usage', esc(titleCase(rec.usage.replace(/^worn/, 'worn ').replace(/-/g, ' '))));
    if (rec.damage) row('Damage', esc(`${rec.damage.dice}${rec.damage.die} ${rec.damage.type}`));
    if (rec.cat && rec.type === 'weapon') row('Category', esc(titleCase(rec.cat)) + (rec.group ? ' · ' + esc(titleCase(rec.group)) : ''));
    if (rec.range) row('Range', esc(rec.range + ' ft.'));
    if (rec.type === 'armor') row('Armor', `AC +${rec.ac || 0}, Dex cap ${rec.dexCap ?? '—'}, Str ${rec.str ? '+' + rec.str : '—'}, check ${rec.checkPen || 0}, speed ${rec.speedPen || 0} ft.`);
    if (rec.type === 'shield') row('Shield', `AC +${rec.shieldAc}, Hardness ${rec.hardness}, HP ${rec.hp}`);
  }
  if (p === 'relicgifts') {
    row('Gift', esc(titleCase(rec.tier)) + ' · ' + esc(rec.aspects.map((a) => titleCase(a) + (rec.aspectNotes && rec.aspectNotes[a] ? ` (${rec.aspectNotes[a]})` : '')).join(', ')));
    if (rec.prereq) row('Prerequisites', esc(rec.prereq));
  }
  if (p === 'item-actions') {
    row('Item', `<a class="ref" data-ref="equipment/${esc(rec.item)}">${esc(rec.itemName || rec.item)}</a>`);
    if (rec.cost) row('Activate', esc(rec.cost));
  }
  if (p === 'ancestries') row('Stats', `HP ${rec.hp} · Size ${esc(titleCase(rec.size))} · Speed ${rec.speed} ft.`);
  if (p === 'classes') row('Stats', `HP ${rec.hp} + Con per level · Key ${esc((rec.keyAbility || []).map((a) => a.toUpperCase()).join(' or ') || 'see subclass')}`);
  return rows.join('');
}

export function headerLine(rec) {
  const lvl = rec.level ?? rec.rank;
  const kind = { feats: 'Feat', classfeatures: 'Feature', ancestryfeatures: 'Feature', spells: (rec.traits || []).includes('cantrip') ? 'Cantrip' : (rec.traits || []).includes('focus') ? 'Focus' : 'Spell',
    equipment: 'Item', 'item-actions': 'Item activation', relicgifts: 'Relic gift', actions: 'Action', conditions: 'Condition', heritages: 'Heritage', backgrounds: 'Background', ancestries: 'Ancestry', classes: 'Class' }[rec._pack === 'creature-spells' ? 'spells' : rec._pack] || 'Effect';
  return `${kind}${lvl != null && lvl !== '' && rec._pack !== 'conditions' ? ' ' + lvl : ''}`;
}

/** Shows the rules text of a reference, with clickable links to other entries. */
// extras(ref) → HTML shown after the rules text (the sheet's DC tables and "your feats that mention it"); the window keeps it,
// so links followed inside the window and the back button show the same extras for whatever they open.
export async function showRef(db, ref, { stack = null, extraHtml = '', afterHtml = '', extras = null } = {}) {
  const rec = db.get(ref);
  if (!rec) {
    const [pack] = refParts(ref);
    if (pack && !db.has(pack)) { await db.load([pack]); return showRef(db, ref, { stack, extraHtml, afterHtml, extras }); }
    toast('Not found: ' + ref, 'error');
    return;
  }
  const m = stack || modal(rec.name, { wide: false });
  m.history = m.history || [];
  if (extras) m.extras = extras;
  if (!afterHtml && m.extras) afterHtml = m.extras(ref) || '';
  m.setTitle(rec.name);
  m.body.innerHTML = `<div class="ref-view"><div class="ref-head"><span class="glyph">${actionGlyph(rec)}</span><span class="kind">${esc(headerLine(rec))}</span></div>
    ${traitChips(rec.traits, rec.rarity)}<div class="meta">${metaLines(rec)}</div>${extraHtml}<div class="rules-text"><p class="muted">Loading…</p></div>${afterHtml}
    <div class="source">${esc(rec.src || '')}${rec.lic ? ' · ' + esc(rec.lic) : ''}</div></div>`;
  const html = await db.text(ref);
  m.body.querySelector('.rules-text').innerHTML = html || '<p class="muted">No description.</p>';
  // Most feats repeat their Frequency (and some their Prerequisites) at the top of the rules text: keep the book's line only.
  if (html) m.body.querySelectorAll('.meta [data-k="Frequency"], .meta [data-k="Prerequisites"]').forEach((r) => {
    const k = r.dataset.k.replace(/s$/, '');
    if (new RegExp('<strong>\\s*' + k + 's?\\s*</strong>', 'i').test(html)) r.remove();
  });
  wireRefs(db, m.body, m, ref);
  const back = m.el.querySelector('.back');
  back.hidden = !m.history.length;
  back.onclick = () => { const prev = m.history.pop(); if (prev) showRef(db, prev, { stack: m }); };
  return m;
}

export function wireRefs(db, root, m = null, currentRef = null) {
  root.querySelectorAll('a.ref[data-ref]').forEach((a) => {
    a.href = '#';
    a.onclick = (e) => {
      e.preventDefault();
      const r = '@' + a.dataset.ref;
      if (m) { if (currentRef) m.history.push(currentRef); showRef(db, r, { stack: m }); }
      else showRef(db, r);
    };
  });
  root.querySelectorAll('.trait[data-trait], .trait-link[data-trait]').forEach((t) => {
    t.onclick = (e) => { e.preventDefault(); e.stopPropagation(); showTrait(db, t.dataset.trait); };
  });
}

// Number pad for hit points (GM screen creatures, the sheet's pinned HP strip): big keys, quick +1/+5/+10/+20.
// The number is a text field too: type it on a keyboard, or tap it for a phone's own keyboard. Damage adds up as you go:
// "8+5+3" applies 16.
export function hpPad(target, mode, onApply) {
  const titles = { dmg: 'Damage', heal: 'Heal', temp: 'Temp HP', init: 'Initiative' };
  const go = { dmg: 'Apply damage', heal: 'Heal', temp: 'Set temp HP', init: 'Set initiative' };
  // On a touch screen the phone keyboard would cover the keys: the field waits for a tap there.
  const touch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  let inp, sum;
  const clean = (v) => String(v).replace(/[^0-9+]/g, '').replace(/\+{2,}/g, '+').replace(/^\+/, '').replace(/(^|\+)0+(?=\d)/g, '$1').slice(0, 24);
  const total = () => inp.value.split('+').reduce((a, x) => a + (Number(x) || 0), 0);
  const show = () => { sum.textContent = /\d\+\d/.test(inp.value) ? '= ' + total() : ''; };
  const set = (v) => { inp.value = clean(v); show(); if (!touch) inp.focus(); };
  const apply = () => { const n = total(); m.close(); if (n || mode === 'init') onApply(n); };
  // Keys typed while a pad button has the focus still go to the number.
  const key = (e) => {
    if (e.target === inp || e.ctrlKey || e.metaKey || e.altKey) return;
    if (/^[0-9+]$/.test(e.key)) { e.preventDefault(); set(inp.value + e.key); }
    else if (e.key === 'Backspace') { e.preventDefault(); set(inp.value.slice(0, -1)); }
    else if (e.key === 'Enter') { e.preventDefault(); apply(); }
  };
  const m = modal(`${titles[mode]}: ${target}`, { cls: 'hp-pad', onClose: () => document.removeEventListener('keydown', key) });
  const all = (q) => [...m.body.querySelectorAll(q)];
  m.body.innerHTML = `<div class="pad-top"><input class="pad-val ${mode}" type="text" inputmode="${mode === 'init' ? 'numeric' : 'tel'}" enterkeyhint="done" autocomplete="off" placeholder="0" maxlength="24" aria-label="${titles[mode]}"><span class="pad-sum" aria-live="polite"></span></div>
    <div class="pad-keys">${[7, 8, 9, 4, 5, 6, 1, 2, 3, 'C', 0, '⌫'].map((k) => `<button type="button" class="pad-k" data-k="${k}">${k}</button>`).join('')}</div>
    ${mode === 'init' ? '<div class="pad-quick"></div>' : `<div class="pad-quick">${[1, 5, 10, 20].map((n) => `<button type="button" class="chip-btn" data-q="${n}">+${n}</button>`).join('')}</div>`}
    <button type="button" class="btn ${mode === 'dmg' ? 'danger' : 'primary'} pad-go">${go[mode]}</button>`;
  inp = m.body.querySelector('.pad-val'); sum = m.body.querySelector('.pad-sum');
  inp.oninput = () => { const c = clean(inp.value); if (c !== inp.value) inp.value = c; show(); };
  inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); apply(); } };
  all('.pad-k').forEach((b) => (b.onclick = () => { const k = b.dataset.k; set(k === 'C' ? '' : k === '⌫' ? inp.value.slice(0, -1) : inp.value + k); }));
  all('[data-q]').forEach((b) => (b.onclick = () => set(String(total() + Number(b.dataset.q)))));
  m.body.querySelector('.pad-go').onclick = apply;
  document.addEventListener('keydown', key);
  if (!touch) setTimeout(() => inp.focus(), 0);
  return m;
}

export function confirmBox(text) {
  return new Promise((resolve) => {
    const m = modal('Please confirm', { onClose: () => resolve(false) });
    m.body.innerHTML = `<p>${esc(text)}</p><div class="row end"><button class="btn ghost no">Cancel</button><button class="btn danger yes">Yes</button></div>`;
    m.body.querySelector('.no').onclick = () => { m.close(); };
    m.body.querySelector('.yes').onclick = () => { resolve(true); m.close(); };
  });
}

export function promptBox(title, label, value = '') {
  return new Promise((resolve) => {
    const m = modal(title, { onClose: () => resolve(null) });
    m.body.innerHTML = `<label class="field"><span>${esc(label)}</span><input type="text" value="${esc(value)}"></label><div class="row end"><button class="btn ghost no">Cancel</button><button class="btn ok">OK</button></div>`;
    const inp = m.body.querySelector('input');
    inp.focus();
    const done = () => { const v = inp.value; resolve(v); m.close(); };
    m.body.querySelector('.ok').onclick = done;
    inp.onkeydown = (e) => { if (e.key === 'Enter') done(); };
    m.body.querySelector('.no').onclick = () => m.close();
  });
}

export function rankBadge(rank) {
  const L = ['U', 'T', 'E', 'M', 'L'][rank || 0];
  return `<span class="rank r${rank || 0}" title="${['Untrained', 'Trained', 'Expert', 'Master', 'Legendary'][rank || 0]}">${L}</span>`;
}

export function statPill(label, value, extra = '') {
  return `<div class="pill"><span class="pill-label">${esc(label)}</span><span class="pill-value">${value}</span>${extra}</div>`;
}

export { signed, esc };
