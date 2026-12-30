// What's left to choose in a build (shown in yellow), and what breaks the rules (shown in red), level by level.
// Shared by the builder and the GM screen so both say the same thing.
import { refParts } from './util.js';

const featureLevel = (ch, slug) => (ch.class?.items || []).find((i) => refParts(i.ref)[1] === slug)?.level || 1;

/** The level a pending choice belongs to: its class feature's or its feat slot's. */
export function keyLevel(ch, key) {
  const root = key.split('>')[0].split('#')[0];
  if (root.startsWith('cf:')) return featureLevel(ch, root.slice(3));
  if (root.startsWith('feat:')) return ch.slots.find((s) => s.id === root.slice(5))?.level || 1;
  return 1;
}

export function boostDone(build, slot) {
  const b = build.boosts;
  if (slot.id === 'ancestry') return slot.options.every((_, i) => b.ancestry[i]);
  if (slot.id === 'ancestryAlt') return (b.ancestryAlt || []).filter(Boolean).length >= 2;
  if (slot.id === 'background') return slot.options.every((o, i) => o.length <= 1 || b.background[i]);
  if (slot.id === 'class') return (slot.options[0] || []).length <= 1 || !!b.class;
  return (b[slot.id] || []).filter(Boolean).length >= 4;
}
export const boostSlotsAt = (ch, lv) => ch.boostSlots.filter((x) => (lv === 1 ? (!/^\d+$/.test(x.id) || x.id === '1') : x.id === String(lv)));
export const classSkillsLeft = (ch, build) => Math.max(0, ch.classSkillPicks - (build.skills.class || []).filter(Boolean).length);
export const intLeft = (ch, build, lv) => Math.max(0, (ch.intPicks[lv] || 0) - (build.skills.int[lv] || []).filter(Boolean).length);
export const langsLeft = (ch, build) => Math.max(0, ch.languageSlots - (build.languages || []).filter(Boolean).length);

/** Choices not made yet at level n. */
export function todosAt(ch, build, n) {
  const t = [];
  if (n === 1) {
    if (!build.ancestry) t.push('Ancestry');
    if (build.ancestry && !build.heritage) t.push('Heritage');
    if (!build.background) t.push('Background');
    if (!build.class) t.push('Class');
    if (ch.class && classSkillsLeft(ch, build)) t.push('Class skills');
    if (langsLeft(ch, build)) t.push('Languages');
    if (ch.mythic && !ch.mythic.calling) t.push('Mythic Calling');
  }
  for (const s of boostSlotsAt(ch, n)) if (!boostDone(build, s)) t.push(s.label);
  if (intLeft(ch, build, n)) t.push('Intelligence skills');
  if (ch.increaseLevels.includes(n) && !build.skills.inc[n]) t.push('Skill increase');
  if (ch.increaseLevels.includes(n + 0.5) && !build.skills.inc[n + 0.5]) t.push('Mechanic\u2019s Ingenuity increase');
  for (const s of ch.slots.filter((x) => x.level === n)) if (!build.feats[s.id]) t.push(s.label);
  for (const c of ch.pending) if (keyLevel(ch, c.key) === n) t.push(c.prompt);
  return t;
}

/** Rule problems at level n: a dedication taken too soon, a feat whose prerequisites aren't met. */
export function problemsAt(ch, n) {
  const t = [];
  for (const d of ch.dedicationProblems || []) if (d.level === n) t.push(`${d.name}: too soon, take two more ${d.prevName} feats first (you have ${d.have})`);
  for (const p of ch.prereqProblems || []) if (p.slot.level === n) t.push(`${p.feat}: prerequisites not met${p.results.some((r) => r.ok === false) ? ' — ' + p.results.filter((r) => r.ok === false).map((r) => r.text).join('; ') : ''}`);
  return t;
}

/** Spells still to pick (repertoire, spellbook, choices). */
export function spellTodo(ch) {
  const s = ch.spellcasting;
  return s.entries.reduce((n, e) => n + e.warnings.length, 0) + s.picks.filter((p) => !p.value).length;
}

/** Everything left to choose, as lines ("Level 4: Class feat"). */
export function allTodos(ch, build) {
  const out = [];
  for (let n = 1; n <= ch.level; n++) for (const t of todosAt(ch, build, n)) out.push(`Level ${n}: ${t}`);
  const st = spellTodo(ch);
  if (st) out.push(`Spells: ${st} to choose`);
  return out;
}

/** Every rule problem, as lines; a feat taken more often than allowed counts too. */
export function allProblems(ch) {
  const out = [];
  for (let n = 1; n <= ch.level; n++) for (const t of problemsAt(ch, n)) out.push(`Level ${n}: ${t}`);
  for (const w of ch.warnings || []) if (/ is taken \d+ times/.test(w)) out.push(w);
  return out;
}
