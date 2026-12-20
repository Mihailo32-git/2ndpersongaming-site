// Starfinder grades. Tech and analog weapons, armor and shields are bought at a grade (commercial … paragon) instead of
// carrying runes: the grade sets their tracking (item bonus to hit) and damage dice, their armor's item bonus and resilient
// bonus, or a shield's extra Hardness and HP. Tables from Foundry's pf2e system (CONFIG.PF2E.*Improvements).
export const GRADES = ['commercial', 'tactical', 'advanced', 'superior', 'elite', 'ultimate', 'paragon'];
export const WEAPON_GRADES = {
  commercial: { level: 0, tracking: 0, dice: 1, credits: 0 },
  tactical: { level: 2, tracking: 1, dice: 1, credits: 350 },
  advanced: { level: 4, tracking: 1, dice: 2, credits: 1000 },
  superior: { level: 10, tracking: 2, dice: 2, credits: 10000 },
  elite: { level: 12, tracking: 2, dice: 3, credits: 20000 },
  ultimate: { level: 16, tracking: 3, dice: 3, credits: 100000 },
  paragon: { level: 19, tracking: 3, dice: 4, credits: 400000 },
};
export const ARMOR_GRADES = {
  commercial: { level: 0, bonus: 0, resilient: 0, credits: 0 },
  tactical: { level: 5, bonus: 1, resilient: 0, credits: 1600 },
  advanced: { level: 8, bonus: 1, resilient: 1, credits: 5000 },
  superior: { level: 11, bonus: 2, resilient: 1, credits: 14000 },
  elite: { level: 14, bonus: 2, resilient: 2, credits: 45000 },
  ultimate: { level: 18, bonus: 3, resilient: 2, credits: 240000 },
  paragon: { level: 20, bonus: 3, resilient: 3, credits: 700000 },
};
export const SHIELD_GRADES = {
  commercial: { level: 0, hardness: 0, hp: 0, credits: 0 },
  tactical: { level: 5, hardness: 3, hp: 46, credits: 750 },
  advanced: { level: 8, hardness: 3, hp: 56, credits: 3000 },
  superior: { level: 11, hardness: 3, hp: 68, credits: 9000 },
  elite: { level: 14, hardness: 5, hp: 80, credits: 25000 },
  ultimate: { level: 18, hardness: 6, hp: 100, credits: 800000 },
  paragon: { level: 20, hardness: 7, hp: 120, credits: 320000 },
};
const TABLE = { weapon: WEAPON_GRADES, armor: ARMOR_GRADES, shield: SHIELD_GRADES };

/** Whether an item is bought at a grade (Starfinder tech and analog gear). */
export const isGraded = (rec) => !!(rec && rec.grade && TABLE[rec.type]);
export const gradeTable = (rec) => (isGraded(rec) ? TABLE[rec.type] : null);
/** The grade an owned item has: its own (it.grade), else the one it was sold at. */
export function gradeOf(it, rec) {
  const t = gradeTable(rec);
  if (!t) return null;
  const g = it && it.grade;
  return t[g] ? g : t[rec.grade] ? rec.grade : 'commercial';
}
/** A grade's price on top of the item's own, in copper (1 credit = 10 cp). Grades below the item's own cost nothing extra. */
export function gradeExtraCp(rec, grade) {
  const t = gradeTable(rec);
  if (!t || !t[grade]) return 0;
  return Math.max(0, (t[grade].credits - (t[rec.grade]?.credits || 0)) * 10);
}
/** The item's level at a grade. */
export const gradeLevel = (rec, grade) => Math.max(rec?.level || 0, gradeTable(rec)?.[grade]?.level || 0);
/** What a grade does, in a few words: "+1 tracking, 2 damage dice". */
export function gradeSummary(rec, grade) {
  const t = gradeTable(rec), g = t && t[grade];
  if (!g) return '';
  if (rec.type === 'weapon') return [g.tracking ? `+${g.tracking} tracking` : '', g.dice > 1 ? `${g.dice} damage dice` : ''].filter(Boolean).join(', ') || 'no bonus';
  if (rec.type === 'armor') return [g.bonus ? `+${g.bonus} AC` : '', g.resilient ? `+${g.resilient} saves` : ''].filter(Boolean).join(', ') || 'no bonus';
  return g.hardness ? `+${g.hardness} Hardness, +${g.hp} HP` : 'no bonus';
}
/** The stats an owned item gets from its grade, in the engine's rune fields: potency (to hit / AC), striking (extra
 * damage dice), resilient (saves), plus a shield's extra Hardness and HP. Runes it also has count when higher. */
export function gradeStats(it, rec) {
  const grade = gradeOf(it, rec);
  if (!grade) return null;
  const name = grade[0].toUpperCase() + grade.slice(1);
  if (rec.type === 'weapon') {
    const g = WEAPON_GRADES[grade];
    return { grade, potency: Math.max(it.potency ?? rec.runes?.potency ?? 0, g.tracking), striking: Math.max(it.striking ?? rec.runes?.striking ?? 0, g.dice - 1),
      potencyLabel: g.tracking ? `Tracking (${name})` : undefined };
  }
  if (rec.type === 'armor') {
    const g = ARMOR_GRADES[grade];
    return { grade, potency: Math.max(it.potency ?? rec.runes?.potency ?? 0, g.bonus), resilient: Math.max(it.resilient ?? rec.runes?.resilient ?? 0, g.resilient), resilientLabel: g.resilient ? `Resilient (${name})` : undefined };
  }
  const g = SHIELD_GRADES[grade];
  return { grade, hardness: (rec.hardness || 0) + g.hardness, maxHp: (rec.hp || 0) + g.hp };
}

// ---------------------------------------------------------------- upgrades
// Starfinder upgrades (usage "installed-in-a-weapon", "installed-in-armor"…) go into one weapon, armor or shield you own:
// the upgrade stays in your inventory with in: <that item's id>, and works while that item is equipped.
/** What an upgrade goes into: 'weapon', 'armor' or 'shield' (null if it isn't an upgrade, or goes elsewhere). */
export function upgradeHostType(rec) {
  const u = String(rec?.usage || '');
  if (!/^installed/.test(u)) return null;
  if (/armor/.test(u)) return 'armor';
  if (/shield/.test(u)) return 'shield';
  if (/weapon|launcher/.test(u)) return 'weapon';
  return null;
}
/** What it needs, in words: "a weapon sight", "two handed weapon", "armor with the exposed trait". */
export const upgradeNeeds = (rec) => String(rec?.usage || '').replace(/^installed-(?:in|on)-/, '').replace(/-/g, ' ');
/** The same, but only when it asks more than "a weapon" or "armor" (a weapon sight, a two-handed weapon…). */
export const upgradeNeedsMore = (rec) => { const n = upgradeNeeds(rec); return /^(a weapon|armor|a shield)$/.test(n) ? '' : n; };
/** Whether an owned item (weapon, armor, shield) can take upgrades: Starfinder gear does. */
export const takesUpgrades = (rec) => !!(rec && rec.sys === 'sf' && ['weapon', 'armor', 'shield'].includes(rec.type));
/** The choices an upgrade asks for (Energy Shielding: which resistance). */
export const upgradeChoices = (rec) => (rec?.rules || []).filter((r) => r.key === 'ChoiceSet' && Array.isArray(r.choices) && r.flag)
  .map((r) => ({ flag: r.flag, prompt: r.prompt || 'Choose', choices: r.choices.map((c) => ({ value: c.value, label: c.label })) }));
/** An installed upgrade's rules, aimed at the item it's in ({item|parentItem.id}-damage → that weapon's damage) and with
 * its choices filled in. Rules this site can't follow (AdjustModifier, unanswered choices) are left out. */
export function upgradeRules(it, rec, hostId) {
  const fill = (v) => {
    if (typeof v === 'string') {
      return v.replace(/\{item\|parentItem\.id\}/g, hostId).replace(/\{item\|flags\.(?:system|pf2e)\.rulesSelections\.(\w+)\}/g, (m, f) => (it.choices && it.choices[f] != null ? String(it.choices[f]) : m));
    }
    if (Array.isArray(v)) return v.map(fill);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x)]));
    return v;
  };
  return (rec.rules || []).filter((r) => r.key !== 'ChoiceSet' && r.key !== 'AdjustModifier').map(fill).filter((r) => !JSON.stringify(r).includes('{item|'));
}
