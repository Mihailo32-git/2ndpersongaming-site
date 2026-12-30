// Mythic characters (War of Immortals): on or off per character (build.options.mythic), with a Calling (build.calling).
// Shared by the engine, the builder, the sheet and the GM screen.
import { rankBonus } from './util.js';

export const MYTHIC_MAX = 3;
export const isMythic = (build) => !!(build && build.options && build.options.mythic);
/** Mythic Points left: a session starts with three. */
export const mythicPoints = (state) => (state && state.mythic != null ? Math.max(0, Math.min(MYTHIC_MAX, Number(state.mythic) || 0)) : MYTHIC_MAX);
export const hasTrait = (rec, t) => ((rec && rec.traits) || []).includes(t);
/** What a number becomes at mythic proficiency: 10 + level in place of the proficiency bonus, everything else the same.
 *  st: { total, rank, mods }. */
export function atMythic(st, level) {
  const prof = (st.mods || []).filter((m) => m.type === 'proficiency').reduce((a, m) => a + m.value, 0);
  return st.total - rankBonus(st.rank, level) - prof + 10 + level;
}

// Which checks each Calling and feat lets you make at mythic proficiency for a point, as their texts say. checks: skills,
// 'lore' (each of your Lores), 'perception', 'initiative', 'save:reflex', 'strike' (a Strike), 'spell' (spell attack and DC),
// 'dc' (class DC or spell DC, whichever is higher). free: no point needed.
const MAGIC = ['arcana', 'nature', 'occultism', 'religion'];
const KNOW = ['arcana', 'crafting', 'medicine', 'nature', 'occultism', 'religion', 'society', 'lore'];
const strike = [{ label: 'The Strike', checks: ['strike'] }];
const dc = (label) => [{ label, checks: ['dc'] }];
export const MYTHIC_CHECKS = {
  'acrobats-calling': [{ label: 'Balance, Maneuver in Flight, Tumble Through', checks: ['acrobatics'] }, { label: 'Long Jump', checks: ['athletics'] }],
  'artisans-calling': [{ label: 'Craft, Repair', checks: ['crafting'] }],
  'bookkeepers-calling': [{ label: 'Recall Knowledge or Earn Income with a Lore you’re trained in', checks: ['lore'] }],
  'caretakers-calling': [{ label: 'Battle Medicine, Treat Disease, Treat Poison, Treat Wounds', checks: ['medicine'] }],
  'demagogues-calling': [{ label: 'Coerce', checks: ['intimidation'] }, { label: 'Make an Impression', checks: ['diplomacy'] }],
  'doomsayers-calling': [{ label: 'Repair', checks: ['crafting'] }, { label: 'Administer First Aid, Treat Wounds', checks: ['medicine'] }],
  'dreamers-calling': [{ label: 'Recall Knowledge', checks: MAGIC }, { label: 'Craft a work of art', checks: ['crafting'] }],
  'echoes-of-the-scrolls': [{ label: 'Decipher Writing', checks: ['arcana', 'occultism', 'religion', 'society'] }, { label: 'Gather Information', checks: ['diplomacy'] }, { label: 'Recall Knowledge', checks: KNOW }],
  'echoes-of-the-spells': [{ label: 'Identify Magic, Trick Magic Item', checks: MAGIC }, { label: 'Recall Knowledge', checks: KNOW }],
  'echoes-of-the-swords': [{ label: 'Climb, Force Open, High Jump, Long Jump, Swim', checks: ['athletics'] }],
  'guardians-calling': [{ label: 'Disarm, Reposition, Shove (a creature of any size)', checks: ['athletics'] }],
  'handlers-calling': [{ label: 'Command an Animal', checks: ['nature'] }],
  'hunters-calling': [{ label: 'Seek', checks: ['perception'] }, { label: 'Track', checks: ['survival'] }],
  'runelords-calling': [{ label: 'Identify Magic, Learn a Spell, cast a ritual', checks: MAGIC }],
  'sagas-calling': [{ label: 'Any Performance check', checks: ['performance'] }, { label: 'Gather Information', checks: ['diplomacy'] }],
  'sages-calling': [{ label: 'Recall Knowledge', checks: KNOW }],
  'thespians-calling': [{ label: 'Perform, Earn Income', checks: ['performance'] }],
  'thiefs-calling': [{ label: 'Pick a Lock, Steal', checks: ['thievery'] }],
  // Mythic feats
  'arms-that-cut-the-waves': [{ label: 'Swim', checks: ['athletics'] }],
  'binds-that-tie': [{ label: 'Grapple a creature an ally has grabbed', checks: ['athletics'] }],
  'ears-that-hear-the-truth': [{ label: 'Sense Motive', checks: ['perception'] }, { label: 'Initiative (Perception)', checks: ['initiative'] }],
  'feet-that-stride-the-sky': [{ label: 'High Jump, Long Jump', checks: ['athletics'] }],
  'hands-that-unweave-disaster': [{ label: 'Grab an Edge', checks: ['acrobatics'] }, { label: 'Disable a Device', checks: ['thievery'] }],
  'become-shadow': [{ label: 'Hide, Sneak, initiative with Stealth', checks: ['stealth'] }],
  'cutting-rebuke': [{ label: 'Bon Mot', checks: ['diplomacy'] }],
  prescience: [{ label: 'Initiative', checks: ['initiative'] }],
  'unbelievably-believable': [{ label: 'Gather Information, Make an Impression, Request', checks: ['diplomacy'] }, { label: 'Lie', checks: ['deception'] }],
  'unending-subsistence': [{ label: 'Subsist', checks: ['society', 'survival'] }],
  'fling-into-action': [{ label: 'A Reflex save', checks: ['save:reflex'] }],
  'mythic-counterspell': [{ label: 'The counteract check', checks: ['spell'] }],
  'repel-assault': strike, 'arc-of-destruction': strike, 'mythic-strike': strike, 'unbelievable-interception': strike, 'unbreaking-castle': strike,
  'unrivaled-retort': [{ label: 'The Fortitude or Reflex save', checks: ['save:fortitude', 'save:reflex'] }],
  'mythic-magic': [{ label: 'A spell you chose', checks: ['spell'] }],
  'mythic-casting': [{ label: 'Your next spell', checks: ['spell'] }],
  'read-the-wind': [{ label: 'Recall Knowledge about what you Track, after a success at mythic proficiency', checks: KNOW, free: true }],
  'weve-met-before': [{ label: 'A Lore about that creature, for 24 hours', checks: ['new-lore'] }],
  'windborne-shove': [{ label: 'The Shove', checks: ['athletics'] }],
  'eyes-that-see-eternity': [{ label: 'Perception checks for 1 minute', checks: ['perception'] }],
  'mythic-containment': [{ label: 'The check against Will DC', checks: ['deception', 'diplomacy', 'intimidation'] }],
  'stages-of-fate': [{ label: 'The Religion check', checks: ['religion'] }],
  // Destinies
  'a-thousand-cries-for-help': [{ label: 'Make an Impression, Request', checks: ['diplomacy'] }],
  'abjure-harm': [{ label: 'Demoralize the creature on your next turn', checks: ['intimidation'] }],
  'athletes-ally': [{ label: 'Disarm, Grapple, Reposition, Shove, Trip with your warshard weapon, for 1 minute', checks: ['athletics'] }],
  'broken-chain-dedication': [{ label: 'Force Open', checks: ['athletics'] }, { label: 'Escape', checks: ['acrobatics', 'athletics'] }],
  'break-the-cycle': [{ label: 'Any Diplomacy check', checks: ['diplomacy'] }],
  'consult-celestial-advisor': [{ label: 'Recall Knowledge (one topic free; three for a point)', checks: KNOW, free: true }],
  'lord-of-the-fiends': [{ label: 'Recall Knowledge about each fiend', checks: KNOW }],
  'second-sight': [{ label: 'Recall Knowledge', checks: KNOW }],
  'myth-of-quick-thinking': [{ label: 'Any Deception check', checks: ['deception'] }],
  putrefaction: [{ label: 'The counteract check', checks: ['occultism', 'religion'] }],
  'timewracked-dedication': [{ label: 'Initiative', checks: ['initiative'] }],
  'fated-duel': [{ label: 'Demoralize, if they refuse', checks: ['intimidation'], free: true }],
  'demolishing-knockback': strike, 'divide-and-conquer': [{ label: 'Both Strikes', checks: ['strike'] }], 'faultless-defense': strike, 'final-shot-knows-the-way': strike,
  'finish-their-story': strike, 'leaping-hedgehog-strike': strike, 'liberty-or-death': strike, 'telling-blow': strike, 'temporal-fury': [{ label: 'The second Strike', checks: ['strike'] }],
  'throw-and-catch': [{ label: 'The ranged Strike', checks: ['strike'] }], 'exaltation-overwhelming': [{ label: 'These Strikes', checks: ['strike'] }], 'writhing-runelord-weapon': strike,
  'mythic-heightening': [{ label: 'The spell', checks: ['spell'] }], 'mythic-counter': [{ label: 'The counteract check', checks: ['spell'] }], 'reliable-magic': [{ label: 'The spell', checks: ['spell'] }],
  'daunting-spell': [{ label: 'Spells at your nemesis or its allies', checks: ['spell'], free: true }],
  'vigorous-victor': [{ label: 'A save against being drained, enfeebled, fatigued, sickened or slowed', checks: ['save:fortitude', 'save:reflex', 'save:will'] }],
  'my-reputation-precedes-me': [{ label: 'Gather Information, Make an Impression', checks: ['diplomacy'] }, { label: 'Coerce', checks: ['intimidation'] }],
  'burning-surge': dc('Its DC, for a point'), 'indomitable-shot': dc('Its DC'), 'memory-of-nothing': dc('Its DC'), 'not-this-time': dc('Its DC'), 'apocalyptic-visions': dc('Its DC'),
  'vindictive-thoughts': [{ label: 'Your save', checks: ['save:will'] }],
};

const cap = (s) => s.replace(/\b\w/g, (c) => c.toUpperCase());
/** The numbers behind a check at mythic proficiency: [{ key, label, normal, mythic, dc? }]. */
export function mythicNumbers(ch, check) {
  const L = ch.level, one = (key, label, st, extra = {}) => ({ key, label, normal: st.total, mythic: atMythic(st, L), ...extra });
  if (check === 'lore') return Object.entries(ch.lores || {}).map(([n, l]) => one('lore:' + n, /lore$/i.test(n) ? n : n + ' Lore', l));
  if (check === 'new-lore') return [one('new-lore', 'New Lore', { total: ch.attrs.int, rank: 0 })];
  if (check === 'perception') return [one('perception', 'Perception', ch.perception)];
  if (check === 'initiative') return [one('perception', 'Initiative (Perception)', { total: ch.initiative.total, rank: ch.perception.rank, mods: ch.perception.mods })];
  if (check.startsWith('save:')) { const k = check.slice(5); return [one(k, cap(k), ch.saves[k])]; }
  if (check === 'strike') return (ch.strikes || []).filter((s) => !s.area && s.attack != null).map((s) => one('strike:' + s.name, s.name, { total: s.attack, rank: s.rank, mods: s.mods }));
  const casters = () => (ch.spellcasting?.entries || []).filter((e) => e.dc);
  if (check === 'spell') return casters().map((e) => ({ key: 'spell:' + e.id, label: e.label, normal: e.attack, mythic: atMythic({ total: e.attack, rank: e.rank }, L), dcNormal: e.dc, dc: atMythic({ total: e.dc, rank: e.rank }, L) }));
  if (check === 'dc') {
    const all = [{ label: 'Class DC', total: ch.classDC?.total || 0, rank: ch.classDC?.rank || 0 }, ...casters().map((e) => ({ label: 'Spell DC', total: e.dc, rank: e.rank }))]
      .map((x) => ({ key: 'dc', label: x.label, dcNormal: x.total, dc: atMythic(x, L) }));
    return [all.sort((a, b) => b.dc - a.dc)[0]];
  }
  const s = ch.skills && ch.skills[check];
  return s ? [one(check, cap(check), s)] : [];
}

const destinyCache = new WeakMap();
/** The first feat of the destiny a feat belongs to. */
function destinyOf(db, arch) {
  const all = db.listAll('feats');
  if (!destinyCache.has(all)) destinyCache.set(all, new Map(all.filter((r) => hasTrait(r, 'destiny')).map((r) => [r.arch, r])));
  return destinyCache.get(all).get(arch) || null;
}
/** Why a feat can't be where it is (or go there): the mythic rules, with the shared slot. null: fine.
 *  feats: slot id → slug, with this feat in its slot. */
export function mythicProblem(rec, slot, build, feats, db) {
  const my = isMythic(build), mythic = hasTrait(rec, 'mythic');
  if (!mythic) return slot.mythic && !slot.fa ? 'This slot takes only mythic feats (Free archetype is off)' : null;
  if (!my) return 'Only for mythic characters';
  const own = hasTrait(rec, 'archetype'); // Mortal Herald: an ordinary archetype with a few mythic feats
  if (!own && !slot.mythic) return 'Mythic feats go in the mythic slots';
  const others = Object.entries(feats || {}).filter(([id, slug]) => slug && id !== slot.id).map(([id, slug]) => ({ lv: Number(id.split('-').pop()), rec: db.get('@feats/' + slug) })).filter((x) => x.rec && x.lv <= build.level);
  const destiny = hasTrait(rec, 'destiny');
  if (destiny) {
    const other = others.find((x) => hasTrait(x.rec, 'destiny'));
    return other ? `You can have only one destiny: you have ${other.rec.name.replace(/ Dedication$/, '')} (level ${other.lv})` : null;
  }
  if (!own && rec.arch) {
    const need = destinyOf(db, rec.arch);
    if (need && !others.some((x) => x.rec.slug === need.slug && x.lv <= slot.level)) return `Needs ${need.name} first`;
  }
  if (!own && slot.level === 12) return 'At level 12 the mythic feat is your destiny’s first feat';
  return null;
}
