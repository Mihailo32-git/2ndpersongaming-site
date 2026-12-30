// The sheet's Mythic tab: points, the rolls you can make at mythic proficiency, your Calling and your mythic feats.
import { esc, actionGlyph } from './ui.js';
import { signed, SAVES, SKILLS } from './util.js';
import { MYTHIC_MAX, MYTHIC_CHECKS, mythicPoints, mythicNumbers, hasTrait } from './mythic.js';

const $$ = (s, r) => [...r.querySelectorAll(s)];
// Ways to get points back that you tick off yourself, as the rules give them.
const GAINS = [
  { id: 'edict', n: 1, label: 'Acted on your edicts', why: 'When your GM agrees you acted in line with your Calling’s edicts' },
  { id: 'crit', n: 1, label: 'Calling’s critical success', why: 'The first critical success your Calling names each day', daily: true },
  { id: 'slew', n: 2, label: 'You slew a mythic foe', why: 'Your attack, spell or effect defeated a mythic opponent' },
  { id: 'ally', n: 1, label: 'The party slew one', why: 'Someone else in the party defeated a mythic opponent' },
  { id: 'deed', n: 3, label: 'Mythic deed done', why: 'The party completed a mythic deed' },
];

/** The pips row under the character's name: Mythic Points take the place of Hero Points. */
export const mythicPips = (state) => {
  const n = mythicPoints(state);
  return `<div class="pip-row"><span class="pip-label">Mythic</span>${[1, 2, 3].map((i) => `<button type="button" class="pip my ${n >= i ? 'on' : ''}" data-mythic="${i}" aria-label="Mythic Point ${i}" aria-pressed="${n >= i}"></button>`).join('')}</div>`;
};
/** A small button that spends a point, for what costs one. */
export const spendBtn = (what, note = '') => `<button type="button" class="my-spend no-print" data-myspend="${esc(what)}"${note ? ` data-mynote="${esc(note)}"` : ''} title="Spend a Mythic Point">1 MP</button>`;

const chip = (x) => {
  const both = x.dc != null && x.mythic != null;
  const now = both ? `${signed(x.mythic)} · DC ${x.dc}` : x.dc != null ? `DC ${x.dc}` : signed(x.mythic);
  const was = both ? `${signed(x.normal)}, DC ${x.dcNormal}` : x.dc != null ? `DC ${x.dcNormal}` : signed(x.normal);
  return { now, was };
};
const chips = (list, what, free) => list.map((x) => {
  const { now, was } = chip(x);
  return `<button type="button" class="my-chip" ${free ? 'disabled' : `data-myspend="${esc(what)}" data-mynote="${esc(`${x.label} ${now}`)}"`} title="${esc(`Normally ${was}`)}"><span>${esc(x.label)}</span><b class="mono">${esc(now)}</b></button>`;
}).join('');

/** ctx: { ch, state, db, readOnly, change, toast, featEntry, wireShow, wireFavs } */
export function renderMythic(el, ctx) {
  const { ch, state, db, readOnly } = ctx;
  const n = mythicPoints(state), calling = ch.mythic.calling;
  const sources = [...(calling ? [{ rec: calling, ref: '@classfeatures/' + calling.slug }] : []),
    ...ch.feats.filter((f) => MYTHIC_CHECKS[f.rec.slug]).sort((a, b) => (a.slot?.level || 0) - (b.slot?.level || 0)).map((f) => ({ rec: f.rec, ref: '@feats/' + f.rec.slug }))].filter((s) => MYTHIC_CHECKS[s.rec.slug]);
  const rolls = sources.map((s) => `<div class="my-src"><div class="my-src-h"><span class="name" data-show="${esc(s.ref)}">${esc(s.rec.name)}</span> <span class="muted small">${actionGlyph(s.rec)}</span></div>
    ${MYTHIC_CHECKS[s.rec.slug].map((c) => { const list = c.checks.flatMap((k) => mythicNumbers(ch, k)); return `<div class="my-roll"><div class="small">${esc(c.label)}${c.free ? ' <span class="muted">(no point needed)</span>' : ''}</div><div class="my-chips">${chips(list, s.rec.name, c.free) || '<span class="muted small">Nothing to roll yet.</span>'}</div></div>`; }).join('')}</div>`).join('');
  const any = [...Object.keys(SAVES).map((k) => 'save:' + k), ...Object.keys(SKILLS), 'lore'].flatMap((k) => mythicNumbers(ch, k));
  const feats = ch.feats.filter((f) => hasTrait(f.rec, 'mythic')).sort((a, b) => (a.slot?.level || 0) - (b.slot?.level || 0));
  el.innerHTML = `<div class="my-top">
      <div class="my-points" role="group" aria-label="Mythic Points">${[1, 2, 3].map((i) => `<button type="button" class="pip my big ${n >= i ? 'on' : ''}" data-mythic="${i}" aria-label="Mythic Point ${i}" aria-pressed="${n >= i}" ${readOnly ? 'disabled' : ''}></button>`).join('')}<b>${n} of ${MYTHIC_MAX} Mythic Points</b></div>
      ${readOnly ? '' : `<div class="row no-print" style="gap:8px;flex-wrap:wrap"><button type="button" class="btn small primary" data-myspend="Mythic Point" ${n ? '' : 'disabled'}>Spend 1</button><button type="button" class="btn small" data-mysession>New session: back to 3</button></div>`}
    </div>
    ${readOnly ? '' : `<h3 class="sub-head">Get points back</h3><div class="my-gains no-print">${GAINS.map((g) => { const used = g.daily && state.mythicDaily; return `<button type="button" class="chip-btn" data-mygain="${g.id}" title="${esc(g.why)}" ${used || n >= MYTHIC_MAX ? 'disabled' : ''}>+${g.n} ${esc(g.label)}${used ? ' (used today)' : ''}</button>`; }).join('')}<button type="button" class="chip-btn" data-mylose title="Acting against your Calling’s anathema costs you all your Mythic Points" ${n ? '' : 'disabled'}>Broke your anathema: lose all</button></div>`}
    <h3 class="sub-head">Rolls at mythic proficiency <span class="muted small">10 + level in place of your proficiency bonus. Tap one to spend a point on it.</span></h3>
    ${calling ? '' : '<p class="muted small">No Calling yet: choose one in the builder, at level 1.</p>'}${rolls}
    <div class="my-src"><div class="my-src-h"><span class="name" data-show="@actions/rewrite-fate">Rewrite Fate</span> <span class="muted small">after you roll any skill check or save: reroll with this number</span></div>
      <div class="my-chips">${chips(any, 'Rewrite Fate')}</div></div>
    ${calling ? `<h3 class="sub-head">${esc(calling.name)}</h3><div class="my-calling small" data-mytext>Loading…</div>` : ''}
    <h3 class="sub-head">Mythic feats</h3>${feats.map(ctx.featEntry).join('') || '<p class="muted small">None yet: they come at even levels.</p>'}`;
  if (calling) db.text('@classfeatures/' + calling.slug).then((h) => { const t = el.querySelector('[data-mytext]'); if (t) { t.innerHTML = h; ctx.wireShow(t); } }).catch(() => {});
  ctx.wireFavs(el);
  if (readOnly) return;
  const s = el.querySelector('[data-mysession]');
  s.onclick = () => { state.mythic = MYTHIC_MAX; ctx.change(); ctx.toast('New session: 3 Mythic Points', 'ok'); };
  $$('[data-mygain]', el).forEach((b) => (b.onclick = () => {
    const g = GAINS.find((x) => x.id === b.dataset.mygain);
    state.mythic = Math.min(MYTHIC_MAX, n + g.n);
    if (g.daily) state.mythicDaily = true;
    ctx.change(); ctx.toast(`Mythic Points: ${state.mythic} of ${MYTHIC_MAX}`, 'ok');
  }));
  el.querySelector('[data-mylose]').onclick = () => { state.mythic = 0; ctx.change(); ctx.toast('All Mythic Points lost'); };
}
