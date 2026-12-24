// Shields: Hardness, Hit Points and Broken Threshold with a reinforcing rune (Pathfinder) or a grade (Starfinder), and what
// Shield Block does with them. A shield's current HP is live state: state.shieldHp = { itemId: hp }, full when missing.
import { gradeStats, isGraded } from './grades.js';

// GM Core: what each reinforcing rune adds, up to its maximum. The BT is always half the HP.
export const REINFORCING = [null,
  { name: 'Minor', level: 4, hardness: 3, hp: 44, maxHardness: 8, maxHp: 64 }, { name: 'Lesser', level: 7, hardness: 3, hp: 52, maxHardness: 10, maxHp: 80 },
  { name: 'Moderate', level: 10, hardness: 3, hp: 64, maxHardness: 13, maxHp: 104 }, { name: 'Greater', level: 13, hardness: 5, hp: 80, maxHardness: 15, maxHp: 120 },
  { name: 'Major', level: 16, hardness: 5, hp: 84, maxHardness: 17, maxHp: 136 }, { name: 'Supreme', level: 19, hardness: 7, hp: 108, maxHardness: 20, maxHp: 160 }];

/** The reinforcing rune on a shield (0–6): its own, or the one a magic shield comes with. */
export const reinforcingOf = (it, rec) => (isGraded(rec) || rec?.sys === 'sf' ? 0 : Math.max(0, Math.min(6, Number(it?.reinforcing ?? rec?.runes?.reinforcing) || 0)));
/** An owned shield's own numbers: { hardness, maxHp, bt, rune }. */
export function shieldStats(it, rec) {
  let hardness = Number(rec.hardness) || 0, maxHp = Number(rec.hp) || 0;
  if (isGraded(rec)) { const g = gradeStats(it, rec); hardness = g.hardness; maxHp = g.maxHp; }
  const rune = REINFORCING[reinforcingOf(it, rec)];
  if (rune) {
    hardness = Math.max(hardness, Math.min(rune.maxHardness, hardness + rune.hardness));
    maxHp = Math.max(maxHp, Math.min(rune.maxHp, maxHp + rune.hp));
  }
  return { hardness, maxHp, bt: Math.floor(maxHp / 2), rune: rune ? rune.name : '' };
}
/** The equipped shield as it is now. bonus: Hardness from effects (Shield Ally); block: Hardness only when blocking (Everstand Stance). */
export function shieldNow(shield, state, { bonus = 0, block = 0 } = {}) {
  const s = shieldStats(shield, shield.rec), tough = shield.rec.slug === 'kinetic-solar-shield'; // it can't be broken, only destroyed
  const saved = (state?.shieldHp || {})[shield.id];
  const hp = saved == null ? s.maxHp : Math.max(0, Math.min(s.maxHp, Number(saved) || 0));
  const hardness = s.hardness + bonus;
  return { ...s, id: shield.id, name: shield.rec.name, ac: shield.rec.shieldAc || 2, hardness, blockHardness: hardness + block, hp, tough,
    destroyed: s.maxHp > 0 && hp <= 0, broken: s.maxHp > 0 && hp <= (tough ? 0 : s.bt) };
}
/** Shield Block: the shield stops damage up to its Hardness; you and the shield each take the rest. */
export function shieldBlock(s, damage) {
  const d = Math.max(0, Math.trunc(Number(damage)) || 0), rest = Math.max(0, d - s.blockHardness), hp = Math.max(0, s.hp - rest);
  return { damage: d, stopped: d - rest, rest, hp, breaks: !s.tough && !s.broken && hp <= s.bt && rest > 0, destroys: hp <= 0 && rest > 0 };
}
/** HP that Repair gives back at a Crafting rank (0–4). */
export const repairHp = (rank, crit) => (crit ? 10 + 10 * rank : 5 + 5 * rank);
