// The dice roller: a round button at the bottom right that opens a small panel. Pick how many of each die
// (5d8 and 10d6 together, say) and a bonus, then roll. The dice picked and the last rolls stay on this device.
import { h, esc } from './ui.js';

const DICE = [4, 6, 8, 10, 12, 20, 100];
const MAX = 99, KEEP = 8, KEY = 'pf2e.dice';
// Each die's outline, so they can be told apart at a glance.
const SHAPE = {
  4: 'M12 3 L22 20.5 L2 20.5Z', 6: 'M4 4 H20 V20 H4Z', 8: 'M12 1.5 L21.5 12 L12 22.5 L2.5 12Z', 10: 'M12 1.5 L22 14 L12 22.5 L2 14Z',
  12: 'M12 1.5 L22.5 9.2 L18.5 21.5 L5.5 21.5 L1.5 9.2Z', 20: 'M12 1.5 L21.5 6.8 L21.5 17.2 L12 22.5 L2.5 17.2 L2.5 6.8Z', 100: 'M12 2 A10 10 0 1 1 11.99 2Z',
};

/** A fair roll from 1 to n. Values that would make low numbers slightly likelier are thrown away. */
export function rollDie(n) {
  const max = Math.floor(0x100000000 / n) * n, buf = new Uint32Array(1);
  do crypto.getRandomValues(buf); while (buf[0] >= max);
  return (buf[0] % n) + 1;
}
const int = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.trunc(Number(v)) || 0));
const tidy = (p) => ({ n: Object.fromEntries(DICE.map((d) => [d, int(p && p.n && p.n[d], 0, MAX)])), mod: int(p && p.mod, -999, 999) });
/** "5d8 + 10d6 + 4" (biggest dice first), or '' with no dice. */
export function formula(p) {
  const s = DICE.slice().reverse().filter((d) => p.n[d]).map((d) => `${p.n[d]}d${d}`).join(' + ');
  return s && p.mod ? `${s} ${p.mod < 0 ? '−' : '+'} ${Math.abs(p.mod)}` : s;
}
/** Rolls a pick: { pick, groups: [{ d, rolls, sum }], total }. */
export function roll(p) {
  const groups = DICE.slice().reverse().filter((d) => p.n[d]).map((d) => {
    const rolls = Array.from({ length: p.n[d] }, () => rollDie(d));
    return { d, rolls, sum: rolls.reduce((a, b) => a + b, 0) };
  });
  return { pick: tidy(p), groups, total: groups.reduce((a, g) => a + g.sum, 0) + p.mod };
}

let pick = tidy(null), past = [];
try {
  const s = JSON.parse(localStorage.getItem(KEY) || '{}');
  pick = tidy(s.pick);
  past = (Array.isArray(s.past) ? s.past : []).map((x) => ({ pick: tidy(x.pick), total: int(x.total, -1e6, 1e6) })).filter((x) => formula(x.pick)).slice(0, KEEP);
} catch (e) { /* storage blocked or damaged: start empty */ }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ pick, past })); } catch (e) { /* ignore */ } };

const shape = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${SHAPE[d]}"/></svg>`;
const cell = (id, face, name) => `<div class="dice-cell" data-die="${id}">
  <button type="button" class="dice-face" data-step="1" tabindex="-1" aria-hidden="true">${face}</button>
  <button type="button" class="dice-step" data-step="-1" aria-label="${name}: one less">−</button>
  <input type="number" inputmode="${id === 'mod' ? 'text' : 'numeric'}" ${id === 'mod' ? 'min="-999" max="999"' : `min="0" max="${MAX}"`} aria-label="${name}">
  <button type="button" class="dice-step" data-step="1" aria-label="${name}: one more">+</button></div>`;

function mount() {
  if (document.getElementById('diceBtn')) return;
  const btn = h(`<button type="button" id="diceBtn" class="dice-fab" aria-label="Dice roller" title="Dice roller" aria-expanded="false" aria-controls="dicePanel">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="${SHAPE[20]}"/><path d="M12 7 L17.2 16 L6.8 16Z M12 7 V1.5 M12 7 L2.5 6.8 M12 7 L21.5 6.8 M6.8 16 L2.5 6.8 M6.8 16 L2.5 17.2 M6.8 16 L12 22.5 M17.2 16 L21.5 6.8 M17.2 16 L21.5 17.2 M17.2 16 L12 22.5"/></svg></button>`);
  const box = h(`<section id="dicePanel" class="dice-panel" aria-label="Dice roller" hidden>
    <header><h3>Dice</h3><button type="button" class="btn small" data-clear>Clear</button><button type="button" class="dice-x" data-close aria-label="Close the dice roller">×</button></header>
    <div class="dice-res"><div class="dice-out" aria-live="polite"></div><div class="dice-past"></div></div>
    <div class="dice-grid">${DICE.map((d) => cell(d, `${shape(d)}<b>d${d}</b>`, `d${d}`)).join('')}${cell('mod', '<b>Bonus</b>', 'Bonus or penalty')}</div>
    <button type="button" class="btn primary dice-roll" data-roll></button></section>`);
  document.body.append(box, btn);
  document.body.classList.add('has-dice');
  const $ = (s) => box.querySelector(s);
  const get = (id) => (id === 'mod' ? pick.mod : pick.n[id]);
  const set = (id, v) => { if (id === 'mod') pick.mod = int(v, -999, 999); else pick.n[id] = int(v, 0, MAX); };

  /** Shows the pick everywhere except the field being typed in. */
  function draw(typing) {
    for (const c of box.querySelectorAll('.dice-cell')) {
      const v = get(c.dataset.die), i = c.querySelector('input');
      if (i !== typing) i.value = v;
      c.classList.toggle('on', !!v);
    }
    const f = formula(pick);
    $('[data-roll]').textContent = f ? `Roll ${f}` : 'Pick some dice';
    $('[data-roll]').disabled = !f;
  }
  function drawPast() {
    $('.dice-past').innerHTML = past.length > 1 ? `<div class="label">Earlier rolls <span class="muted">(tap to roll again)</span></div>${past.slice(1).map((x, i) =>
      `<button type="button" data-again="${i + 1}"><span>${esc(formula(x.pick))}</span><b>${x.total}</b></button>`).join('')}` : '';
  }
  function go() {
    if (!formula(pick)) return;
    const r = roll(pick);
    past = [{ pick: r.pick, total: r.total }, ...past].slice(0, KEEP);
    save();
    const dies = r.groups.reduce((a, g) => a + g.rolls.length, 0);
    $('.dice-out').innerHTML = `<div class="dice-total"><b>${r.total}</b><span class="muted">${esc(formula(r.pick))}</span></div>
      ${dies > 1 || r.pick.mod ? r.groups.map((g) => `<div class="dice-group"><span class="dice-name">${g.rolls.length}d${g.d}</span><span class="dice-vals">${g.rolls.map((v) =>
    `<i class="${v === g.d ? 'top' : v === 1 ? 'low' : ''}">${v}</i>`).join('')}</span><b>${g.sum}</b></div>`).join('') : ''}
      ${r.pick.mod ? `<div class="dice-group"><span class="dice-name">Bonus</span><span class="dice-vals"></span><b>${r.pick.mod > 0 ? '+' : '−'}${Math.abs(r.pick.mod)}</b></div>` : ''}`;
    const t = $('.dice-total'); t.classList.remove('pop'); void t.offsetWidth; t.classList.add('pop'); // plays again on every roll
    $('.dice-res').classList.add('any');
    drawPast();
    $('.dice-res').scrollTop = 0;
  }
  function open(on) {
    box.hidden = !on;
    btn.setAttribute('aria-expanded', String(on));
    btn.classList.toggle('on', on);
    if (on) { draw(); drawPast(); }
  }

  btn.onclick = () => open(box.hidden);
  box.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.step) { const id = t.closest('.dice-cell').dataset.die; set(id, get(id) + Number(t.dataset.step)); save(); draw(); }
    else if ('roll' in t.dataset) go();
    else if ('clear' in t.dataset) { pick = tidy(null); save(); draw(); }
    else if ('close' in t.dataset) { open(false); btn.focus(); }
    else if (t.dataset.again) { pick = tidy(past[t.dataset.again].pick); draw(); go(); }
  });
  box.addEventListener('focusin', (e) => { if (e.target.matches('input')) e.target.select(); });
  box.addEventListener('input', (e) => { set(e.target.closest('.dice-cell').dataset.die, e.target.value); save(); draw(e.target); });
  box.addEventListener('change', () => draw());
  box.addEventListener('keydown', (e) => {
    e.stopPropagation(); // the page's own shortcuts don't react to typing here
    if (e.key === 'Enter' && e.target.matches('input')) { draw(); go(); } else if (e.key === 'Escape') { open(false); btn.focus(); }
  });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
