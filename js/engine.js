// Rules engine: turns a saved "build" (the player's choices) into a full character with
// attributes, proficiencies, feats, HP, AC, saves, skills, strikes, spells and so on.
//
// It reads the Foundry PF2e data model: class/feature "subfeatures.proficiencies", and the rule
// elements ChoiceSet, GrantItem, ActiveEffectLike, FlatModifier, Sense, Strike, CraftingAbility...

import { isGraded, gradeStats, upgradeHostType, upgradeRules } from './grades.js';
import { shieldNow } from './shields.js';
import { ATTRS, SAVES, skillsFor, gameOf, ownedSlugsOf, rankBonus, stackMods, camelCase, sluggify, titleCase, refParts, loreName } from './util.js';
import { test, itemOptions } from './predicate.js';
import { evaluate } from './expr.js';
import { checkAll } from './prereq.js';
import { refOf, kineticGear } from './data.js';
import { CASTERS, buildSpellcasting } from './casting.js';
import { runeSlots, runeKind, runeRef } from './runes.js';
import { isMythic, hasTrait, mythicProblem } from './mythic.js';
import { applyInnovation, weaponOptions, lightMortar } from './inventor.js';

export const BOOST_LEVELS = [5, 10, 15, 20];
const FEAT_PACKS = ['feats', 'classfeatures', 'ancestryfeatures'];
/**
 * Proficiency-type modifiers (Untrained Improvisation, Martial Experience) don't add to your proficiency bonus:
 * the higher of the two counts. Returns the stacked total to add on top of the rank bonus, and the modifiers that apply.
 */
function profAdjust(s, rb) {
  const p = s.used.filter((m) => m.type === 'proficiency');
  if (!p.length) return s;
  const pv = Math.max(...p.map((m) => m.value));
  const rest = s.total - p.reduce((a, m) => a + m.value, 0);
  if (pv <= rb) return { ...s, total: rest, used: s.used.filter((m) => m.type !== 'proficiency') };
  // Higher than the rank bonus: it replaces it (shown as the difference).
  return { ...s, total: rest + pv - rb, used: s.used.map((m) => (m.type === 'proficiency' ? { ...m, value: pv - rb } : m)) };
}
const AEL_PRIORITY = { multiply: 10, add: 20, subtract: 20, remove: 20, downgrade: 30, upgrade: 40, override: 50 };
const WEAPON_GROUPS = ['axe', 'bomb', 'bow', 'brawling', 'club', 'crossbow', 'dart', 'firearm', 'flail', 'hammer', 'knife', 'pick', 'polearm', 'shield', 'sling', 'spear', 'sword'];

// Spellcasting tables live in casting.js. SPELLCASTING is kept as an alias for older code.
export const SPELLCASTING = CASTERS;

export function newBuild() {
  return {
    v: 1, name: '', player: '', level: 1,
    ancestry: null, heritage: null, background: null, class: null,
    options: { freeArchetype: false, ancestryParagon: false, ignorePrereqs: false, altAncestryBoosts: false, gradualBoosts: false, showRare: true, legacyStickyBomb: true },
    boosts: { ancestry: [], ancestryAlt: [], background: [], class: null, 1: [], 5: [], 10: [], 15: [], 20: [] },
    skills: { class: [], int: {}, inc: {} },
    languages: [],
    customLanguages: [], // campaign or homebrew languages added by hand
    feats: {},
    choices: {},
    // rep/sig: class repertoire + signature spells; book: spellbook/familiar; arch: per-archetype {rep, book};
    // pick: choose-one focus spells; focusExtra/innateExtra: spells added by hand; innate: archetype innate picks.
    spells: { rep: {}, sig: {}, book: {}, arch: {}, pick: {}, focusExtra: [], innate: {}, innateExtra: [], advDomain: null },
    formulas: [],
    skillAttrs: {}, // house rules: {medicine: 'int'}
    inventory: [],
    money: 1500,
    details: { deity: '', age: '', notes: '', appearance: '' },
  };
}

/** Fills in fields added in newer versions, so old saved characters keep working. */
/** A map that may have come back from the server as a list ({} saved as [], {"0":…} as […]). */
export const asObj = (v) => (v && typeof v === 'object' ? (Array.isArray(v) ? Object.assign({}, v) : v) : {});

export function normalizeBuild(b0) {
  const d = newBuild();
  const b = Object.assign(newBuild(), b0 || {});
  b.options = Object.assign(d.options, asObj(b.options));
  b.boosts = Object.assign(d.boosts, asObj(b.boosts));
  b.skills = Object.assign(d.skills, asObj(b.skills));
  b.skills.int = asObj(b.skills.int); b.skills.inc = asObj(b.skills.inc);
  b.spells = Object.assign(d.spells, asObj(b.spells));
  for (const k of ['rep', 'sig', 'book', 'arch', 'pick', 'innate']) b.spells[k] = asObj(b.spells[k]);
  { const to = b.spells.arch[OLD_ARCH] && oldArchName(b); if (to) { if (!b.spells.arch[to]) b.spells.arch[to] = b.spells.arch[OLD_ARCH]; delete b.spells.arch[OLD_ARCH]; } }
  for (const a of Object.values(b.spells.arch)) if (a && typeof a === 'object') { if ('rep' in a) a.rep = asObj(a.rep); if ('book' in a) a.book = asObj(a.book); }
  b.details = Object.assign(d.details, asObj(b.details));
  b.feats = asObj(b.feats); b.choices = asObj(b.choices); b.skillAttrs = asObj(b.skillAttrs);
  for (const [k, v] of Object.entries(b.choices)) if (Array.isArray(v) && !v.length) b.choices[k] = {}; b.inventory = b.inventory || []; b.formulas = b.formulas || [];
  // Pathbuilder exports an unpicked language slot as "None selected"; older imports saved it as a language.
  b.languages = (b.languages || []).filter((l) => l && !/^none[- ]selected$/i.test(l));
  b.companions = Array.isArray(b.companions) ? b.companions : [];
  b.customLanguages = Array.isArray(b.customLanguages) ? b.customLanguages.filter((l) => typeof l === 'string' && l.trim()) : [];
  return b;
}

// Until 24 Dec 2026 every Starfinder multiclass archetype was filed under one name, and so were the spells picked and the
// slots used with it: they move to the archetype the character has.
const OLD_ARCH = 'multiclass-archetypes';
const oldArchName = (b) => (/\b(mystic|witchwarper|technomancer)-dedication\b/.exec(JSON.stringify([b.feats, b.choices])) || [])[1] || null;
/** The same for a sheet's state (slots used, spells prepared). */
export function moveOldArch(state, build) {
  const to = oldArchName(build), old = 'arch:' + OLD_ARCH;
  if (to) for (const k of ['used', 'prep']) { const m = state[k]; if (m && m[old]) { if (!m['arch:' + to]) m['arch:' + to] = m[old]; delete m[old]; } }
  return state;
}

/** A situational modifier's id, the same from level to level: "label|type|source". */
export const noteId = (n) => `${n.label}|${n.type}|${n.source || ''}`;

/** Option set that checks two sets (actor + item options) without copying. */
class UnionSet {
  constructor(a, b) { this.a = a; this.b = b; }
  has(x) { return this.a.has(x) || this.b.has(x); }
  *[Symbol.iterator]() { yield* this.a; yield* this.b; }
}

const MAGIC = ['magical', 'arcane', 'divine', 'occult', 'primal'];
// Rules a worn item may add to the character (no choices, nothing that changes proficiency).
const WORN_RULES = ['FlatModifier', 'BaseSpeed', 'Sense', 'Resistance', 'Immunity', 'Weakness', 'Strike'];
// Attacks that gear gives (claws, jaws, horns), where the item's text says more than its data: damage, group, the potency
// and striking runes it counts as having, and what a critical hit adds.
const CRIT_SPEC = { text: 'Critical hit: you get its critical specialization effect.', crit: true };
const GEAR_STRIKES = {
  'claws-commercial': { type: 'slashing' }, 'claws-tactical': { type: 'slashing', note: CRIT_SPEC },
  'bone-blade-tactical': { note: CRIT_SPEC }, 'predator-teeth-tactical': { note: CRIT_SPEC }, 'vampiric-teeth-tactical': { note: CRIT_SPEC },
  'laser-eye': { group: 'laser' },
  'venom-glands': { note: { text: 'Critical hit: the target is also sickened 1.', crit: true } },
  'phantom-shroud': { dice: 3, potency: 2 },
  'berserkers-cloak': { potency: 1, striking: 1 }, 'berserkers-cloak-greater': { potency: 2, striking: 2 },
  'ring-of-the-tiger': { always: true, note: { text: 'Only for the Strike you make when you activate the ring.' } },
  'ring-of-the-tiger-greater': { always: true, note: { text: 'Only for the Strike you make when you activate the ring.' } },
  'lions-shield': { dice: 2, type: 'piercing', traits: ['deadly-d6'], potency: 1, note: { text: 'After you activate Lion\u2019s Bite (once per day, for 1 minute).' } },
  'rod-of-razors': { dice: 3, potency: 2, note: { text: 'Six times per day (1 action).' } },
  'unholy-plate': { potency: 2, note: { text: 'Critical hit: DC 30 Fortitude save or drained 1 (drained 2 on a critical failure).', crit: true } },
};
// Handwraps (of mighty blows, hardlight…) have no attack of their own: their runes, tracking and upgrades work on every
// unarmed attack. A property rune only where it could be etched: on what damage type, melee or not (its usage).
const isHandwraps = (rec) => !!rec && rec.type === 'weapon' && rec.cat === 'unarmed' && /^worn/.test(rec.usage || '');
const RUNE_NEEDS = [
  [/^(wounding|keen|bloodthirsty)$/, (d, ranged) => !ranged && /piercing|slashing/.test(d)], [/^vorpal$/, (d, ranged) => !ranged && d === 'slashing'],
  [/^(greaterCrushing|crushing|shockwave)$/, (d) => d === 'bludgeoning'], [/^cunning$/, (d) => /piercing|slashing/.test(d)], [/^(returning|swarming)$/, () => false],
  [/^(animated|deflecting|shifting|hooked|spellReservoir|flurrying|(greater)?[eE]xtending|(greater|major)?[fF]anged|(greater|major|true)?[rR]ooting)$/, (d, ranged) => !ranged],
];
const runeFits = (slug, dmgType, ranged) => RUNE_NEEDS.every(([re, ok]) => !re.test(slug) || ok(dmgType || '', ranged));
/** The rules an equipped item gives the character: a worn item's bonuses, and any attack of its own. */
function gearRules(rec) {
  const worn = ['equipment', 'backpack'].includes(rec.type) && /^(worn|tattooed|implanted|bonded)/.test(rec.usage || '');
  if (!worn && !['armor', 'shield', 'weapon'].includes(rec.type)) return [];
  const own = (r) => /\{item\|_?id\}-damage/.test(JSON.stringify(r.selector || ''));
  return (rec.rules || []).filter((r) => (worn ? WORN_RULES.includes(r.key) || (r.key === 'DamageDice' && own(r)) : r.key === 'Strike') && !/\{item\|flags/.test(JSON.stringify(r))).map((r) => {
    if (r.key === 'Strike') {
      const fix = GEAR_STRIKES[rec.slug];
      if (!fix) return r;
      const base = r.damage?.base || {};
      return { ...r, group: fix.group || r.group, traits: fix.traits || r.traits, predicate: fix.always ? undefined : r.predicate, gear: fix,
        damage: { base: { ...base, dice: fix.dice || base.dice, damageType: fix.type || base.damageType } } };
    }
    // Extra damage of the item's own attack (Venom Spur's poison, Bleeding Canines' bleed): on that attack only.
    if (own(r)) return { ...r, selector: '{item|_id}-damage', ...(r.key === 'FlatModifier' ? { predicate: [...[].concat(r.predicate || []), 'strike-source:' + rec.slug] } : {}) };
    // Hook Claws ask whether you already climb; the sheet knows (see the Speeds in _derive).
    if (/^hook-claws-/.test(rec.slug)) return r.key === 'BaseSpeed' && JSON.stringify(r.predicate).includes('no-climb-speed') ? { ...r, predicate: undefined, hookClaws: rec.slug } : null;
    return r;
  }).filter(Boolean);
}
// Conditions whose numbers the engine works out itself (_conditionMods).
// Kineticist impulses that make armor: the feat, and the armor it makes (data.js SYNTH, kineticGear for its level).
const SOLAR_CRYSTAL = /^(?:[123]-weapon-potency|striking|gluon|graviton|photon|quasar|cycling)-crystal/;
// Feats whose extra dice are for a melee Strike only, though their rule doesn't say so.
const MELEE_FEATS = new Set(['proud-nail', 'demolish-defenses', 'grudge-strike', 'dazing-blow', 'death-from-above-eternal-legend']);
// Features that make your fist deal 1d6 instead of 1d4, and ones that take away its nonlethal trait.
const FIST_D6 = ['powerful-fist', 'martial-artist-dedication', 'spirit-warrior-dedication', 'mummy-dedication', 'hand-of-the-lich', 'ferrousoul', 'arcane-fists', 'warrior-automaton', 'warrior-jotunborn'];
const FIST_LETHAL = ['iron-fists', 'mummy-dedication', 'zombie-dedication', 'hand-of-the-lich', 'ferrousoul'];
// Elemental Blast by element: die, damage types, range, Versatile Blasts' extra type, and the critical blast junction.
const BLASTS = {
  air: { die: 'd6', types: ['electricity', 'slashing'], range: 60, extra: 'cold', crit: () => 'push the target up to 10 feet.' },
  earth: { die: 'd8', types: ['bludgeoning', 'piercing'], range: 30, extra: 'poison', crit: () => 'the target falls prone; one that isn\u2019t on the ground descends up to 20 feet.' },
  fire: { die: 'd6', types: ['fire'], range: 60, extra: 'cold', crit: (n, i) => `also 1d6${i ? '+' + i : ''} persistent fire.` },
  metal: { die: 'd8', types: ['piercing', 'slashing'], range: 30, extra: 'electricity', crit: (n, i) => `also 1d6${i ? '+' + i : ''} persistent bleed (untyped against metal).` },
  water: { die: 'd8', types: ['bludgeoning', 'cold'], range: 30, extra: 'acid', crit: (n) => `also ${2 * n} splash of the same type.` },
  wood: { die: 'd8', types: ['bludgeoning', 'vitality'], range: 30, extra: 'poison', crit: () => 'if the target is next to a surface, it\u2019s immobilized until it frees itself (Interact, DC 10 Athletics).' },
};
const KINETIC_ARMOR = [{ feat: 'metal-carapace', ref: '@equipment/kinetic-metal-carapace' }, { feat: 'armor-in-earth', ref: '@equipment/kinetic-armor-in-earth' }];
const SHEET_CONDITIONS = ['frightened', 'sickened', 'clumsy', 'enfeebled', 'drained', 'stupefied', 'off-guard', 'fatigued', 'prone', 'encumbered'];
// Conditions that bring others with them (their GrantItem rules; used if the conditions data isn't loaded).
const IMPLIED_CONDITIONS = { paralyzed: ['off-guard'], grabbed: ['off-guard', 'immobilized'], restrained: ['off-guard', 'immobilized'], prone: ['off-guard'],
  confused: ['off-guard'], unconscious: ['blinded', 'off-guard', 'prone'], dying: ['unconscious'], encumbered: ['clumsy'] };

/** Reads "cleric.firstDoctrine" from flags stored either flat ("cleric.firstDoctrine") or nested ({cleric:{…}}). */
function flagValue(flags, path) {
  if (!flags) return undefined;
  if (path in flags) return flags[path];
  const parts = path.split('.');
  for (let i = parts.length - 1; i > 0; i--) {
    const k = parts.slice(0, i).join('.');
    if (!(k in flags)) continue;
    let v = flags[k];
    for (const p of parts.slice(i)) { if (typeof v === 'string' && v.startsWith('{')) { try { v = JSON.parse(v); } catch { return undefined; } } v = v && typeof v === 'object' ? v[p] : undefined; }
    return v;
  }
  return undefined;
}

function sameValue(a, b) {
  if (a === b) return true;
  // An option that has gained a detail since it was saved (Child of Notoriety's options now also name their Lore):
  // a saved object still matches the option whose fields it has.
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    const kb = Object.keys(b);
    return kb.length > 0 && kb.every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));
  }
  return JSON.stringify(a) === JSON.stringify(b);
}

// Skill feats tied only to Strength- or Dexterity-based skills (from their prerequisites) don't fit Skillful Lessons.
// Feats with no skill prerequisite (Assurance, Additional Lore…) are allowed.
const PHYSICAL_SKILLS = ['acrobatics', 'athletics', 'stealth', 'thievery'];
function mentalSkillFeat(rec) {
  const skills = [];
  for (const p of rec.prereq || []) {
    const re = /\b(?:trained|expert|master|legendary) in ([a-z]+(?: lore)?)/gi;
    let m;
    while ((m = re.exec(p))) skills.push(m[1].toLowerCase());
  }
  return !skills.length || skills.some((k) => !PHYSICAL_SKILLS.includes(k));
}

/** Table option "Starfinder guns count as firearms": a Starfinder gun (a ranged weapon with the analog or tech trait that isn't
 *  thrown, a crossbow or a grenade) also counts as the firearm group, for Pathfinder abilities that work with firearms
 *  (Gunslinger proficiency, Slinger's Precision, feats). It keeps its own group too. */
export function gunAsFirearm(rec, build) {
  if (!build?.options?.gunsAsFirearms || rec.sys !== 'sf' || !rec.range) return false;
  const t = rec.traits || [];
  return (t.includes('analog') || t.includes('tech')) && !t.some((x) => x.startsWith('thrown')) && !['firearm', 'crossbow', 'grenade', 'bomb'].includes(rec.group);
}

export class Engine {
  constructor(db) { this.db = db; }

  // -------------------------------------------------------------------------------- public
  compute(build, state = null) {
    this._choiceCache = new Map();
    let ch = this._pass(build, state, new Set());
    // Second pass: predicates in early items can now see options added by later ones (and flags they set).
    let lists = JSON.stringify(ch.flagLists);
    ch = this._pass(build, state, ch.options, ch.flags, ch.flagLists);
    // Choices from a list other features fill (a kineticist's elements, a thaumaturge's adept benefits) can add to a list
    // themselves: again until nothing changes.
    for (let i = 0; i < 3 && JSON.stringify(ch.flagLists) !== lists; i++) {
      lists = JSON.stringify(ch.flagLists);
      ch = this._pass(build, state, ch.options, ch.flags, ch.flagLists);
    }
    this._derive(ch, state);
    return ch;
  }

  /** Feat slots available up to the build's level. */
  featSlots(build, cls) {
    const L = build.level, slots = [];
    if (!cls) return slots;
    for (let l = 1; l <= L; l++) {
      if (cls.ancestryFeatLevels.includes(l)) slots.push({ id: 'ancestry-' + l, type: 'ancestry', level: l, label: 'Ancestry feat' });
      // Ancestry Paragon (optional rule): a second ancestry feat at 1st, then one at every odd level the class doesn't already give one.
      if (build.options?.ancestryParagon && [1, 3, 7, 11, 15, 19].includes(l)) slots.push({ id: 'paragon-' + l, type: 'ancestry', level: l, label: 'Ancestry feat (paragon)' });
      if (cls.classFeatLevels.includes(l)) slots.push({ id: 'class-' + l, type: 'class', level: l, label: 'Class feat' });
      // Free Archetype and mythic progression both give a feat at every even level: a mythic character has one slot for the
      // two, for an archetype feat or a mythic feat (only mythic ones without Free Archetype).
      const fa = !!build.options?.freeArchetype, my = isMythic(build);
      if ((fa || my) && l % 2 === 0) slots.push({ id: 'archetype-' + l, type: 'archetype', level: l, label: fa && my ? 'Archetype or mythic feat' : my ? 'Mythic feat' : 'Archetype feat', ...(my ? { mythic: true, fa } : {}) });
      if (cls.skillFeatLevels.includes(l)) {
        // Investigator's Skillful Lessons (odd levels from 3rd): a feat for an Intelligence-, Wisdom- or Charisma-based skill.
        const lessons = cls.slug === 'investigator' && l >= 3 && l % 2 === 1;
        const ingenuity = cls.slug === 'mechanic' && l % 2 === 1;
        slots.push({ id: 'skill-' + l, type: 'skill', level: l, label: lessons ? 'Skill feat (Skillful Lessons)' : ingenuity ? 'Skill feat (Computers or Crafting)' : 'Skill feat', ...(lessons ? { mentalSkill: true } : {}) });
      }
      if (cls.generalFeatLevels.includes(l)) slots.push({ id: 'general-' + l, type: 'general', level: l, label: 'General feat' });
    }
    return slots;
  }

  /** Candidate feats for a slot, with availability info. Uses the character as it is at the slot's level. */
  featOptions(build, slot, { search = '' } = {}) {
    const db = this.db;
    const b2 = JSON.parse(JSON.stringify(build));
    b2.level = slot.level;
    delete b2.feats[slot.id];
    // Remove later feats so prerequisites are judged at this point in the build.
    for (const id of Object.keys(b2.feats)) if (Number(id.split('-').pop()) > slot.level) delete b2.feats[id];
    const ch = this.compute(b2);
    const q = search.trim().toLowerCase();
    const taken = new Map();
    for (const f of this.compute(build).feats) taken.set(f.rec.slug, (taken.get(f.rec.slug) || 0) + 1);
    const out = [];
    for (const rec of db.list('feats')) {
      if (!this._fitsSlot(rec, slot, ch)) continue;
      if (q && !rec.name.toLowerCase().includes(q)) continue;
      let pre = checkAll(rec.prereq, ch, db, rec);
      // Artifact archetypes (Gelid Shard, Splinter of Finality, Ursine Avenger Hood) have no dedication: their feats
      // are open only to whoever carries the artifact.
      const art = this._artifactArch(rec);
      if (art) {
        const has = (build.inventory || []).some((it) => it.ref === art.ref);
        pre = { ...pre, ok: pre.ok && has, results: [{ text: `The ${art.name} invested (an artifact your GM gives you)`, ok: has }, ...pre.results] };
      }
      const max = rec.max ?? 1;
      const already = (taken.get(rec.slug) || 0) - (build.feats[slot.id] === rec.slug ? 1 : 0);
      const reasons = [];
      if (!pre.ok) reasons.push('Prerequisites not met');
      if (already >= max) reasons.push('Already taken');
      if (rec.onlyL1 && slot.level > 1) reasons.push('Only at 1st level');
      if ((rec.traits || []).includes('dedication') && rec.arch) {
        // Judge the whole build with this dedication in the slot, so a dedication already taken at a later level counts too.
        const issues = this._dedicationIssues({ ...build.feats, [slot.id]: rec.slug }).filter((i) => i.id === slot.id || i.prev === slot.id);
        for (const i of issues) {
          const other = i.id === slot.id ? { name: i.prevName + ' Dedication', level: i.prevLevel } : { name: i.name, level: i.level };
          reasons.push(other.level === slot.level ? `${other.name} is already taken at level ${slot.level}`
            : i.id === slot.id ? `Take two more ${i.prevName} feats before another dedication`
            : `Your ${i.name} at level ${i.level} needs two ${rec.name.replace(/ Dedication$/, '')} feats before it`);
        }
      }
      const myth = pre.ok || hasTrait(rec, 'destiny') ? mythicProblem(rec, slot, build, { ...build.feats, [slot.id]: rec.slug }, db) : null;
      if (myth) reasons.push(myth);
      if (slot.mentalSkill && !mentalSkillFeat(rec)) reasons.push('Skillful Lessons: needs an Int, Wis or Cha skill');
      const via = this._viaArchetype(rec, slot, ch);
      if (via && !(rec.traits || []).includes(ch.class?.slug)) {
        const ded = db.listAll('feats').find((r) => r.arch === via && (r.traits || []).includes('dedication'));
        pre = { ...pre, results: [{ text: (ded?.name || via) + ' (an additional feat for this archetype)', ok: true }, ...pre.results] };
      }
      out.push({ rec, pre, ok: reasons.length === 0, reasons, via });
    }
    // Class slots: your class feats first, then archetype feats. Archetype slots: grouped by archetype, dedication first.
    const cls = ch.class?.slug;
    // An additional feat taken through an archetype sits with that archetype (unless it's one of your own class feats).
    const isArch = (x) => ((x.rec.traits || []).includes('archetype') || (x.via && !(x.rec.traits || []).includes(cls)) ? 1 : 0);
    const isDed = (r) => (r.traits || []).includes('dedication') ? 0 : 1;
    out.sort((a, b) => (b.ok - a.ok)
      || (slot.type === 'class' ? isArch(a) - isArch(b) : 0)
      || (slot.type === 'archetype' || (slot.type === 'class' && isArch(a)) ? (a.via || a.rec.arch || '').localeCompare(b.via || b.rec.arch || '') || isDed(a.rec) - isDed(b.rec) : 0)
      || (b.rec.level - a.rec.level) || a.rec.name.localeCompare(b.rec.name));
    return out;
  }

  // -------------------------------------------------------------------------------- internals
  _fitsSlot(rec, slot, ch) {
    const t = rec.traits || [];
    const via = this._viaArchetype(rec, slot, ch);
    if (rec.level > slot.level && !via) return false;
    if (t.includes('mythic') && !ch.mythic) return false;
    switch (slot.type) {
      case 'ancestry':
        return rec.cat === 'ancestry' && t.some((x) => ch.ancestryTraits.has(x));
      case 'class':
        return (rec.level <= slot.level && rec.cat === 'class' && (t.includes(ch.class?.slug) || t.includes('archetype'))) || !!via;
      case 'archetype':
        if (slot.mythic && t.includes('mythic')) return true;
        if (slot.mythic && !slot.fa) return false;
        return (rec.level <= slot.level && t.includes('archetype')) || !!via;
      case 'skill':
        return rec.cat === 'skill';
      case 'general':
        return rec.cat === 'general' || rec.cat === 'skill';
      default:
        return false;
    }
  }

  /** An archetype's "additional feat" (Quick Draw for a dual-weapon warrior, at 4th) that this slot can take: the
   *  archetype it comes through, once you have that archetype's dedication and the slot is at its level. */
  _viaArchetype(rec, slot, ch) {
    if (!rec.addArch || (slot.type !== 'archetype' && slot.type !== 'class') || (slot.mythic && !slot.fa)) return null;
    if (!this._dedSets) this._dedSets = new WeakMap();
    let have = this._dedSets.get(ch);
    if (!have) {
      have = new Set((ch.feats || []).filter((f) => (f.rec.traits || []).includes('dedication') && f.rec.arch).map((f) => f.rec.arch));
      this._dedSets.set(ch, have);
    }
    return rec.addArch.find((x) => x.l <= slot.level && have.has(x.a))?.a || null;
  }

  /** The artifact an archetype feat needs, for archetypes entered by investing an artifact rather than by a
   *  dedication: no dedication feat, and none of its feats asks for one. { ref, name } or null. */
  _artifactArch(rec) {
    if (!rec.arch || rec.arch === 'shared-archetype-feats' || !(rec.traits || []).includes('archetype')) return null;
    if (!this._artifactArchs) {
      const feats = this.db.listAll('feats');
      const withDed = new Set(feats.filter((r) => (r.traits || []).includes('dedication') && r.arch).map((r) => r.arch));
      const asksDed = new Set(feats.filter((r) => r.arch && (r.prereq || []).some((p) => /\bDedication\b/.test(String(p)))).map((r) => r.arch));
      const small = new Set(['of', 'the', 'and', 'a', 'an']);
      this._artifactArchs = new Map();
      for (const r of feats) {
        if (!r.arch || r.arch === 'shared-archetype-feats' || withDed.has(r.arch) || asksDed.has(r.arch) || this._artifactArchs.has(r.arch)) continue;
        const name = r.arch.split('-').map((w, i) => (i && small.has(w) ? w : w[0].toUpperCase() + w.slice(1))).join(' ');
        this._artifactArchs.set(r.arch, { ref: '@equipment/' + r.arch, name });
      }
    }
    return this._artifactArchs.get(rec.arch) || null;
  }

  /** Archetypes a feat counts toward: its own, plus each one whose dedication its prerequisites name
   *  (shared feats such as Evasiveness: "Rogue Dedication or Swashbuckler Dedication"). */
  _featArchs(rec) {
    if (!this._archCache) this._archCache = new Map();
    if (this._archCache.has(rec.slug)) return this._archCache.get(rec.slug);
    if (!this._dedArch) {
      this._dedArch = new Map();
      for (const r of this.db.listAll('feats')) if ((r.traits || []).includes('dedication') && r.arch) this._dedArch.set(r.name.toLowerCase().replace(/ dedication$/, ''), r.arch);
    }
    const out = new Set((rec.addArch || []).map((x) => x.a));
    if (rec.arch && rec.arch !== 'shared-archetype-feats') out.add(rec.arch);
    for (const p of rec.prereq || []) {
      const parts = String(p).split(/\bDedication\b/);
      // Every piece before a "Dedication" ends in one or more names: "Acrobat, Celebrity, Dandy, or Gladiator".
      for (const part of parts.slice(0, -1)) {
        for (const chunk of part.split(/,|\bor\b|\band\b/)) {
          const words = chunk.trim().split(/\s+/).filter(Boolean);
          for (let n = Math.min(4, words.length); n >= 1; n--) {
            const a = this._dedArch.get(words.slice(-n).join(' ').toLowerCase());
            if (a) { out.add(a); break; }
          }
        }
      }
    }
    this._archCache.set(rec.slug, out);
    return out;
  }

  /** "You can't select another dedication feat until you have gained two other feats from your current archetype."
   *  Each dedication after the first is checked against the one before it: [{ id, prev, name, prevName, level, have }]. */
  _dedicationIssues(feats) {
    const list = Object.entries(feats || {})
      .map(([id, slug]) => ({ id, level: Number(id.split('-').pop()), rec: slug ? this.db.get('@feats/' + slug) : null }))
      .filter((f) => f.rec);
    const isDed = (f) => !!((f.rec.traits || []).includes('dedication') && f.rec.arch);
    // Within a level, the other feats come first: one of them can be the second feat the earlier archetype needs.
    list.sort((a, b) => a.level - b.level || isDed(a) - isDed(b));
    const out = [];
    let cur = null;
    for (const f of list) {
      if (!isDed(f)) continue;
      if (cur) {
        const have = list.filter((g) => !isDed(g) && g.level >= cur.level && g.level <= f.level && this._featArchs(g.rec).has(cur.rec.arch)).length;
        if (have < 2) out.push({ id: f.id, prev: cur.id, name: f.rec.name, prevName: cur.rec.name.replace(/ Dedication$/, ''), level: f.level, prevLevel: cur.level, have });
      }
      cur = f;
    }
    return out;
  }

  _pass(build, state, seedOptions, prevFlags = null, prevLists = null) {
    const db = this.db;
    const L = Math.max(1, Math.min(20, Number(build.level) || 1));
    const ch = {
      level: L, build, game: gameOf(build), skillTable: skillsFor(gameOf(build)),
      ancestry: db.get('@ancestries/' + build.ancestry),
      heritage: db.get('@heritages/' + build.heritage),
      background: db.get('@backgrounds/' + build.background),
      class: db.get('@classes/' + build.class),
      items: [], rules: [], choices: [], profUps: [], senses: [], grantedLanguages: [], keyOptions: null,
      options: new Set(seedOptions), seen: new Set(), warnings: [], feats: [], flags: {}, prevFlags: prevFlags || {}, flagLists: {}, prevLists: prevLists || {},
      ancestryTraits: new Set(), traits: new Set(),
    };
    const o = ch.options;
    o.add('self:level:' + L);
    // Foundry's effects check these: the Shield spell only works on a character or NPC, Raise a Shield needs one equipped.
    o.add('self:type:character');
    if ((build.inventory || []).some((it) => it.equipped && db.get(it.ref)?.type === 'shield')) o.add('self:shield:equipped');
    if (ch.class) o.add('class:' + ch.class.slug);
    if (ch.ancestry) { o.add('ancestry:' + ch.ancestry.slug); ch.ancestryTraits.add(ch.ancestry.slug); for (const t of ch.ancestry.traits) { ch.traits.add(t); o.add('self:trait:' + t); } }
    // Starfinder's version of a Pathfinder ancestry (android-sf): its feats and rules use the ancestry's own trait (android).
    if (ch.ancestry && ch.ancestry.sys === 'sf' && /-sf$/.test(ch.ancestry.slug)) { const base = ch.ancestry.slug.slice(0, -3); o.add('ancestry:' + base); o.add('self:ancestry:' + base); ch.ancestryTraits.add(base); }
    if (ch.ancestry?.vision === 'low-light-vision') o.add('self:low-light-vision:from-ancestry');
    if (ch.ancestry) o.add('self:ancestry:' + ch.ancestry.slug);
    if (ch.heritage) { o.add('heritage:' + ch.heritage.slug); o.add('self:heritage:' + ch.heritage.slug); for (const t of ch.heritage.traits) { ch.ancestryTraits.add(t); ch.traits.add(t); o.add('self:trait:' + t); } }
    // A versatile heritage that isn't tied to an ancestry (Starfinder's Xenometric Android): its own feats carry its slug as a trait.
    if (ch.heritage && !ch.heritage.ancestry && ch.heritage.sys === 'sf') ch.ancestryTraits.add(ch.heritage.slug);
    if (ch.background) o.add('background:' + ch.background.slug);

    if (ch.ancestry) {
      this._item(ch, ch.ancestry, 'ancestry', null, 0);
      for (const it of ch.ancestry.items || []) if (it.level <= L) { ch._lvl = it.level || 1; this._grant(ch, it.ref, 'ancestry', ch.ancestry.name, 1); }
      ch._lvl = undefined;
    }
    if (ch.heritage) this._item(ch, ch.heritage, 'heritage', null, 0);
    if (ch.background) {
      this._item(ch, ch.background, 'background', null, 0);
      for (const it of ch.background.items || []) this._grant(ch, it.ref, 'background', ch.background.name, 1);
    }
    if (ch.class) {
      this._item(ch, ch.class, 'class', null, 0);
      // A class archetype that takes features away (Battle Creed: no Miraculous Spell): known from the pass before.
      for (const it of ch.class.items || []) if (it.level <= L && !ch.options.has('suppressed:' + refParts(it.ref)[1])) { ch._lvl = it.level || 1; this._grant(ch, it.ref, 'class', ch.class.name, 1, 'cf:' + refParts(it.ref)[1]); }
      ch._lvl = undefined;
    }
    // A mythic character's Calling, and Rewrite Fate (three Callings don't list it, but every mythic character has it).
    ch.mythic = null;
    if (isMythic(build)) {
      const calling = db.get('@classfeatures/' + build.calling);
      ch.mythic = { calling: calling && calling.cat === 'calling' ? calling : null, prof: 10 + L };
      if (ch.mythic.calling) this._item(ch, calling, 'calling', null, 0);
      if (!ch.items.some((i) => i.rec.slug === 'rewrite-fate')) this._grant(ch, '@actions/rewrite-fate', 'mythic', 'Mythic', 1);
    }
    // Feats in slots
    ch.slots = this.featSlots(build, ch.class);
    const slotIds = new Set(ch.slots.map((s) => s.id));
    for (const s of ch.slots) {
      const slug = build.feats?.[s.id];
      if (!slug) continue;
      const rec = db.get('@feats/' + slug);
      if (!rec) { ch.warnings.push(`Unknown feat "${slug}" in ${s.label} (${s.level})`); continue; }
      const inst = this._item(ch, rec, 'feat:' + s.id, null, 0, s);
      if (inst) ch.feats.push({ rec, slot: s, key: inst.key, granted: false });
    }
    for (const id of Object.keys(build.feats || {})) if (!slotIds.has(id) && build.feats[id] && Number(id.split('-').pop()) <= L) ch.warnings.push(`Feat in slot ${id} no longer has a slot (check the free archetype, mythic and ancestry paragon settings)`);

    // Gear and effects: no level of their own (the proficiency timeline shows them as "now").
    ch._lvl = null;
    // Worn items (rings, cloaks, boots, tattoos…) give their bonuses while worn — and invested, if they need it.
    for (const it of build.inventory || []) {
      if (!it.equipped) continue;
      const rec = db.get(it.ref);
      if (!rec || ((rec.traits || []).includes('invested') && !it.invested)) continue;
      const rules = gearRules(rec);
      if (rules.length) this._item(ch, { ...rec, rules }, 'inv:' + it.id, rec.name, 1);
    }
    // Starfinder upgrades installed in a weapon, armor or shield you have equipped: an Acid Module's 1d6 acid on that
    // weapon's damage, Active Camouflage's Stealth bonus, Energy Shielding's resistance (the choice kept with the upgrade).
    {
      const byId = new Map((build.inventory || []).map((x) => [x.id, x]));
      for (const it of build.inventory || []) {
        if (!it.in) continue;
        const host = byId.get(it.in);
        if (!host || !host.equipped) continue;
        const rec = db.get(it.ref), hrec = db.get(host.ref);
        if (!rec || !hrec || upgradeHostType(rec) !== hrec.type) continue;
        const rules = upgradeRules(it, rec, host.id);
        if (rules.length) this._item(ch, { ...rec, rules }, 'upg:' + it.id, hrec.name, 1);
      }
    }
    // Worn armor's property runes with plain effects: Shadow (Stealth), Slick (Escape and Squeeze), energy-resistant runes.
    for (const it of build.inventory || []) {
      if (!it.equipped || !Array.isArray(it.runes) || !it.runes.length) continue;
      const rec = db.get(it.ref);
      if (!rec || rec.type !== 'armor') continue;
      const rules = [], extraRune = /^(power|subterfuge)-suit$/.test(rec.slug) && ch.items.some((i) => i.rec.slug === 'rune-capacity') ? 1 : 0;
      for (const slug of it.runes.slice(0, runeSlots({ ...it, extraRune }))) {
        const tier = /^major/.test(slug) ? 3 : /^greater/.test(slug) ? 2 : 1;
        const base = slug.replace(/^(major|greater)/, '').replace(/^\w/, (c) => c.toLowerCase());
        const label = db.runeData?.armor?.[slug]?.name || slug;
        let m;
        if (base === 'shadow') rules.push({ key: 'FlatModifier', selector: 'stealth', type: 'item', value: tier, label });
        else if (base === 'slick') rules.push({ key: 'FlatModifier', selector: 'acrobatics', type: 'item', value: tier, label: label + ' (Escape, Squeeze)', predicate: [{ or: ['action:escape', 'action:squeeze'] }] });
        else if ((m = base.match(/^(acid|cold|electricity|fire|sonic)Resistant$/))) rules.push({ key: 'Resistance', type: m[1], value: tier >= 2 ? 10 : 5 });
      }
      if (rules.length) this._item(ch, { ...rec, name: rec.name + ' runes', slug: rec.slug + '-runes', rules }, 'runes:' + it.id, rec.name, 1);
    }
    // Effects on the character (mutagens, spells, feats' effects) work like items: their choices (kept with the effect on
    // the sheet), granted actions and conditions, extra Strikes, senses, resistances, weaknesses and size all apply.
    ch.effectSel = {}; ch.effectOrigin = {}; ch.effectLvl = {};
    (state?.effects || []).forEach((e, i) => {
      const rec = db.get(e.ref);
      if (!rec) return;
      ch.effectSel['effect:' + i] = e.sel || {};
      // From an item you used: which one (Bravo's Brew (Greater) picks the greater brew's numbers) and its level.
      if (e.origin) ch.effectOrigin['effect:' + i] = e.origin;
      if (e.lvl) ch.effectLvl['effect:' + i] = e.lvl;
      this._item(ch, rec, 'effect:' + i, rec.name.replace(/^(Spell )?Effect: /, ''), 1);
    });
    ch._lvl = undefined;

    this._attributes(ch);
    this._proficiencies(ch);
    return ch;
  }

  /** What equipped gear lets you do (Activate—Inked Safeguard…): worn items (invested, if they need it), wielded weapons,
   *  shields and held items, worn armor, and the property runes etched on them. [{rec, source}]; empty until the sheet has
   *  loaded the item-actions data. */
  _itemActions(ch) {
    const db = this.db, out = [], seen = new Set();
    if (!db.has('item-actions')) return out;
    const add = (rec, source) => {
      for (const slug of (rec && rec.iacts) || []) {
        const a = db.get('@item-actions/' + slug);
        if (a && !seen.has(a.slug)) { seen.add(a.slug); out.push({ rec: a, source }); }
      }
    };
    for (const it of ch.inventory || []) {
      // A personal relic's gifts that are activated, whenever the relic is on you (sheet: Edit relic). Its gifts data is
      // loaded by the sheet when the character has one.
      if (it.relic && db.has('relicgifts')) {
        // Slots open at levels 1, 5, 9, 13 and 17; a gift in a slot the character hasn't reached yet waits.
        for (const [i, s] of (it.relic.gifts || []).entries()) {
          if ((ch.level || 1) < [1, 5, 9, 13, 17][i]) continue;
          const g = s && db.get('@relicgifts/' + s);
          if (g && g.activates && !seen.has(g.slug)) { seen.add(g.slug); out.push({ rec: g, source: it.relic.name || 'Personal relic' }); }
        }
      }
      if (!it.equipped || !it.rec) continue;
      if ((it.rec.traits || []).includes('invested') && !it.invested) continue;
      add(it.rec, it.rec.name);
      const kind = runeKind(it.rec), table = kind && db.runeData ? db.runeData[kind] : null;
      if (!table || !Array.isArray(it.runes)) continue;
      for (const slug of it.runes.slice(0, runeSlots(it))) {
        const ref = table[slug] && runeRef(db, table[slug]);
        if (ref) add(db.get(ref), `${table[slug].name} rune · ${it.rec.name}`);
      }
    }
    return out;
  }

  _grant(ch, ref, parentKey, sourceName, depth, keyOverride) {
    const rec = this._resolve(ref);
    if (!rec) return null;
    const key = keyOverride || parentKey + '>' + rec.slug;
    return this._item(ch, rec, key, sourceName, depth);
  }

  _resolve(ref) {
    if (!ref || typeof ref !== 'string') return null;
    if (ref.startsWith('@')) return this.db.get(ref);
    if (ref.includes('{')) return null;
    return this.db.findSlug(ref, [...FEAT_PACKS, 'spells', 'actions', 'equipment', 'conditions']);
  }

  _item(ch, rec, key, sourceName, depth, slot = null, preset = null) {
    if (depth > 6 || ch.seen.has(key)) return null;
    ch.seen.add(key);
    const pack = rec._pack;
    // lvl: the character level it came at (feat slot, class feature level; granted items share their parent's).
    const inst = { key, rec, pack, ref: refOf(rec), source: sourceName, sel: {}, selLabel: {}, slot, lvl: slot ? slot.level : ch._lvl === undefined ? 1 : ch._lvl };
    if (preset) inst.preset = preset;
    ch.items.push(inst);
    // Starfinder's "-sf" slugs (same name as a Pathfinder one): rules ask for them by their plain name.
    for (const slug of rec.sys === 'sf' && /-sf$/.test(rec.slug) ? [rec.slug, rec.slug.slice(0, -3)] : [rec.slug]) {
      if (pack === 'feats' || pack === 'classfeatures' || pack === 'ancestryfeatures') ch.options.add('feat:' + slug);
      if (pack === 'classfeatures') ch.options.add('feature:' + slug);
    }
    if (pack === 'deities' && !ch.deity) {
      ch.deity = rec; ch.deityInst = inst;
      const o = ch.options;
      o.add('deity:primary:' + rec.slug);
      for (const f of rec.font || []) o.add('deity:primary:font:' + f);
      for (const x of rec.sanct || []) o.add(`deity:primary:sanctification:${rec.sanctModal || 'can'}:${x}`);
      for (const d of rec.domains || []) o.add('deity:primary:domain:' + d);
      for (const w of rec.weapons || []) o.add('deity:primary:favored-weapon:' + w);
    }
    if (pack === 'feats' && sourceName && !slot) ch.feats.push({ rec, slot: null, key, granted: true, source: sourceName });

    const sub = rec.sub || rec.subfeatures;
    if (sub) {
      for (const s of sub.suppressedFeatures || []) ch.options.add('suppressed:' + sluggify(String(s).split('.Item.').pop()));
      for (const [k, v] of Object.entries(sub.proficiencies || {})) if (v && v.rank) ch.profUps.push({ target: k, rank: v.rank, inst });
      for (const [type, v] of Object.entries(sub.senses || {})) ch.senses.push({ type, acuity: v.acuity, range: v.range, source: rec.name });
      for (const l of sub.languages?.granted || []) ch.grantedLanguages.push(l);
      if (sub.keyOptions?.length) ch.keyOptions = sub.keyOptions;
    }
    const prevLvl = ch._lvl; ch._lvl = inst.lvl;
    // Crossblooded Evolution's second bloodline gives its blood magic only: no skills, and not its tradition.
    const rules = sourceName === 'Crossblooded Evolution' && pack === 'classfeatures'
      ? (rec.rules || []).filter((r) => !JSON.stringify(r.predicate || '').includes('granter:slug:crossblooded-evolution')) : rec.rules || [];
    for (const r of rules) this._rule(ch, r, inst, depth);
    ch._lvl = prevLvl;
    return inst;
  }

  _subst(v, ch, inst, extra = {}) {
    if (typeof v === 'string') {
      if (!v.includes('{')) return v;
      return v.replace(/\{(item|actor|choice)\|([^}]+)\}/g, (m, scope, path) => {
        if (scope === 'item') {
          const sm = path.match(/^flags\.(?:system|pf2e)\.rulesSelections\.(\w+)((?:\.\w+)*)$/);
          if (sm) {
            let s = inst.sel[sm[1]];
            // Object choices ("spriteSpark.damageType"): walk into the chosen value.
            for (const k of (sm[2] || '').split('.').filter(Boolean)) {
              if (typeof s === 'string' && s.startsWith('{')) { try { s = JSON.parse(s); } catch { s = undefined; } }
              s = s && typeof s === 'object' ? s[k] : undefined;
            }
            return s === undefined || s === null ? m : (typeof s === 'object' ? JSON.stringify(s) : String(s));
          }
          if (path === 'id' || path === 'slug') return inst.rec.slug;
          if (path === 'name') return inst.rec.name;
          if (path === 'level') return String(inst.rec.level ?? 0);
          return m;
        }
        if (scope === 'actor') {
          if (/^(system\.details\.class\.trait|class\.slug)$/.test(path)) return ch.class?.slug || '';
          if (/^(system\.details\.ancestry\.trait|ancestry\.slug)$/.test(path)) return ch.ancestry?.slug || '';
          if (path === 'level' || path === 'system.details.level.value') return String(ch.level);
          if (path === 'halfLevel') return String(Math.floor(ch.level / 2));
          // Adopted Ancestry / versatile heritages (Aiuvarin counts as elf): known from this pass or the one before.
          const dm = path.match(/^system\.details\.ancestry\.(adopted|versatile)$/);
          if (dm) {
            if (dm[1] === 'adopted') {
              const ad = ch.items.find((x) => x.rec.slug === 'adopted-ancestry' && typeof x.sel?.ancestry === 'string');
              if (ad) return ad.sel.ancestry;
            }
            const o = [...ch.options].find((x) => x.startsWith(`actor-detail:${dm[1]}:`));
            return o ? o.split(':')[2] : m;
          }
          if (path === 'system.details.heritage.trait') return ch.heritage?.slug || m;
          // Flags set by other features (a cleric's doctrine, a kineticist's gates): this pass first, else the one before.
          const fm = path.match(/^flags\.(?:system|pf2e)\.(.+)$/);
          if (fm) {
            const fv = flagValue(ch.flags, fm[1]) ?? flagValue(ch.prevFlags, fm[1]);
            return fv === undefined || fv === null ? m : (typeof fv === 'object' ? JSON.stringify(fv) : String(fv));
          }
          return m;
        }
        if (scope === 'choice') return extra.choice ?? m;
        return m;
      });
    }
    if (Array.isArray(v)) return v.map((x) => this._subst(x, ch, inst, extra));
    if (v && typeof v === 'object') {
      const o = {};
      for (const [k, x] of Object.entries(v)) o[k] = this._subst(x, ch, inst, extra);
      return o;
    }
    return v;
  }

  _rule(ch, r, inst, depth) {
    const build = ch.build;
    if (r.key === 'ChoiceSet') {
      if (r.predicate && !test(this._subst(r.predicate, ch, inst), ch.options)) return;
      // Two unnamed choices on one feature are two questions: the second one is kept under its own name.
      const nth = r.flag ? 0 : (inst.rec.rules || []).filter((x) => x.key === 'ChoiceSet' && !x.flag).indexOf(r);
      const flag = (r.flag || camelCase(inst.rec.slug)) + (nth > 0 ? nth + 1 : '');
      const isEffect = inst.key.startsWith('effect:');
      // An effect from an item you used offers the choice for that item ("parent:origin:item:slug:bravos-brew-greater").
      const origin = isEffect ? ch.effectOrigin?.[inst.key] : null;
      // The level the choosing item came at, as Foundry's filters ask for it ({lte: ["item:level", "parent:granter:level"]}: a
      // kineticist gate's impulse feat is one of the gate's level or lower; a gate opened at 5th offers up to 5th-level ones).
      const optionsAt = (lv) => {
        const tmp = [...(origin ? ['parent:origin:item', 'parent:origin:item:slug:' + origin] : []), 'parent:level:' + lv, 'parent:granter:level:' + lv].filter((o) => !ch.options.has(o));
        tmp.forEach((o) => ch.options.add(o));
        const list = this._choiceOptions(ch, r, inst);
        tmp.forEach((o) => ch.options.delete(o));
        return list;
      };
      const effLv = isEffect ? this._effectLevel(ch, inst) : inst.lvl;
      const opts = optionsAt(effLv);
      if (!opts) return;
      // A spell effect's choices may depend on the rank it was cast at (Enlarge: huge from 4th). That isn't known here, so
      // every rank this character could cast is offered, starting at the spell's own.
      const first = opts.find((x) => x.available !== false);
      if (isEffect && inst.rec._pack === 'spell-effects' && !ch.effectLvl?.[inst.key] && Array.isArray(r.choices) && /parent:level/.test(JSON.stringify(r.choices))) {
        for (let lv = (effLv || 0) + 1; lv <= Math.ceil((ch.level || 1) / 2); lv++) (optionsAt(lv) || []).forEach((x) => { if (x.available !== false) { const o = opts.find((y) => sameValue(y.value, x.value)); if (o) o.available = true; } });
      }
      // The junction expands the element picked just above it, so that isn't asked twice.
      if (inst.rec.slug === 'gate-junction' && flag === 'element') { if (opts.some((x) => x.value === inst.preset?.element)) inst.sel.element = inst.preset.element; return; }
      let saved = isEffect ? ch.effectSel?.[inst.key]?.[flag] : build.choices?.[inst.key]?.[flag];
      // Saved before the second choice had its own name: an answer that only fits this one still counts.
      if (saved === undefined && nth > 0) { const base = flag.slice(0, -1), old = isEffect ? ch.effectSel?.[inst.key]?.[base] : build.choices?.[inst.key]?.[base]; if (old !== undefined && inst.sel[base] === undefined && opts.some((x) => sameValue(x.value, old))) saved = old; }
      // The feature that grants it already made the choice (From the Shadows: Assurance in Stealth).
      if (saved === undefined && inst.preset && inst.preset[flag] !== undefined && opts.some((x) => sameValue(x.value, inst.preset[flag]))) saved = inst.preset[flag];
      // Only one option fits this character (Sprite's Spark follows your heritage): it's chosen for you.
      const avail = opts.filter((x) => x.available !== false);
      if (saved === undefined && Array.isArray(r.choices) && avail.length === 1 && opts.length > 1) saved = avail[0].value;
      if (saved === undefined && r.choices === 'flags.system.kineticist.elements' && opts.length === 1) saved = opts[0].value;
      // An effect works straight away: its weapon is the first one equipped, a list (Energy Mutagen's energy) its first entry.
      if (isEffect && (saved === undefined || !opts.some((x) => sameValue(x.value, saved))) && (r.choices?.ownedItems || Array.isArray(r.choices)) && avail.length)
        saved = (r.choices?.ownedItems && avail.find((x) => x.equipped)) ? avail.find((x) => x.equipped).value : (first && avail.includes(first) ? first : avail[0]).value;
      const match = saved !== undefined ? opts.find((x) => sameValue(x.value, saved)) : null;
      // What you picked isn't "already taken" just because you have it from here (a modification's list leaves out the ones you own).
      if (match && match.available === false && typeof saved === 'string' && Array.isArray(r.choices) && !ch.choices.some((x) => x.value === saved && (saved.startsWith('@') || x.rollOption === r.rollOption))) {
        const raw = r.choices.find((x) => x && x.value === saved), slug = saved.startsWith('@') ? refParts(saved)[1] : saved;
        const without = new Set([...ch.options].filter((o) => o !== 'feature:' + slug && o !== 'feat:' + slug && o !== r.rollOption + ':' + slug));
        if (raw && raw.predicate && test(this._subst(raw.predicate, ch, inst), without)) match.available = true;
      }
      // An object option is used as it is now, with any detail it gained since it was saved.
      if (match && match.value && typeof match.value === 'object') saved = match.value;
      const choice = { key: inst.key, flag, prompt: r.prompt || 'Make a choice', options: opts, value: match ? saved : null, rollOption: r.rollOption, item: inst, domainChoice: r.choices === 'system.details.deities.domains', deityChoice: r.choices?.itemType === 'deity' };
      ch.choices.push(choice);
      if (match) {
        inst.sel[flag] = saved;
        inst.selLabel[flag] = match.label;
        if (r.rollOption) ch.options.add(r.rollOption + ':' + (typeof saved === 'string' ? refParts(saved)[1] : 'x'));
        // An inventor's weapon: its modifications ask what it is (melee, one-handed, agile, already versatile S…).
        if (flag === 'weaponInnovation' || flag === 'dualWeapon') {
          const w = this.db.get(saved), pre = flag === 'dualWeapon' ? 'dual-form' : 'weapon-innovation';
          if (w) { ch.options.add(pre + ':picked'); for (const o of weaponOptions(w, pre)) ch.options.add(o); }
        }
      }
      return;
    }
    if (r.key === 'GrantItem') {
      // Mystic Dedication: the connection's skill and spells, none of its other abilities (Elemental's Shield Block).
      if (/>connection>/.test(inst.key) && inst.key.startsWith('feat:') && ch.class?.slug !== 'mystic') return;
      if (r.predicate && !test(this._subst(r.predicate, ch, inst), ch.options)) return;
      const uuid = this._subst(r.uuid, ch, inst);
      if (!uuid || uuid.includes('{')) return;
      const child = this._resolve(uuid);
      // A condition an effect brings (encumbered, clumsy) is applied like the player's own conditions on the sheet; only the
      // ones that has no rule for (blinded: −4 Perception) keep their own rules.
      if (child && child._pack === 'conditions' && inst.key.startsWith('effect:') && SHEET_CONDITIONS.includes(child.slug)) {
        this._item(ch, { ...child, rules: [] }, inst.key + '>' + child.slug, inst.rec.name, depth + 1);
        return;
      }
      if (child) this._item(ch, child, inst.key + '>' + child.slug + (r.keySuffix ? ':' + r.keySuffix : ''), inst.rec.name, depth + 1, null, inst.rec.sys === 'sf' || child.slug === 'gate-junction' ? this._subst(r.preselectChoices || null, ch, inst) : null);
      return;
    }
    if (r.key === 'ActorTraits') {
      if (r.predicate && !test(this._subst(r.predicate, ch, inst), ch.options)) return;
      for (const t of this._subst(r.add || [], ch, inst)) if (!t.includes('{')) { ch.traits.add(t); ch.options.add('self:trait:' + t); }
      return;
    }
    // A list of options for someone's choice ("flags.system.kineticist.elements": every gate adds its element).
    if (r.key === 'ActiveEffectLike' && typeof r.path === 'string' && /^flags\.system\./.test(r.path) && r.mode === 'add' && r.value && typeof r.value === 'object') {
      if (!r.predicate || test(this._subst(r.predicate, ch, inst), ch.options)) {
        const l = (ch.flagLists[r.path] = ch.flagLists[r.path] || []);
        for (const v of [].concat(this._subst(r.value, ch, inst))) if (v && v.value !== undefined && !l.some((x) => sameValue(x.value, v.value))) l.push(v);
      }
      return;
    }
    if (r.key === 'ActiveEffectLike' && typeof r.path === 'string' && /^flags\.system\./.test(r.path) && (r.mode === 'override' || r.mode === 'upgrade')
      && r.value && (typeof r.value === 'object' || (typeof r.value === 'string' && r.value.startsWith('@')))
      && (!r.predicate || test(this._subst(r.predicate, ch, inst), ch.options))) {
      // Set now so GrantItems later in this pass can follow it ({actor|flags.system.cleric.firstDoctrine}).
      const v = this._subst(r.value, ch, inst);
      if (!JSON.stringify(v).includes('{item|')) ch.flags[r.path.slice('flags.system.'.length)] = v;
    }
    if (r.key === 'RollOption') {
      if (r.option && !r.toggleable && test(this._subst(r.predicate || [], ch, inst), ch.options)) ch.options.add(this._subst(r.option, ch, inst));
      if (!r.strikeToggle) return; // strike switches are kept: the sheet shows them above Strikes
    }
    ch.rules.push({ r, inst });
  }

  _choiceOptions(ch, r, inst) {
    const db = this.db;
    const c = r.choices;
    const annotate = (list) => list;
    if (Array.isArray(c)) {
      if (!db.has('equipment') && c.some((x) => x && typeof x.value === 'string' && x.value.startsWith('@equipment/'))) ch.needsEquipment = true;
      return annotate(c.map((x) => {
        if (x && typeof x === 'object' && 'value' in x) {
          const rec = typeof x.value === 'string' && x.value.startsWith('@') ? db.get(x.value) : null;
          const objLabel = x.value && typeof x.value === 'object' ? Object.values(x.value).filter((v) => typeof v === 'string' && !/^PF2E\./.test(v)).map(titleCase).join(' · ') : '';
          return { value: x.value, label: x.label && !/^PF2E\./.test(x.label) ? x.label : rec?.name || objLabel || titleCase(String(x.value)), available: !x.predicate || test(this._subst(x.predicate, ch, inst), ch.options) };
        }
        return { value: x, label: String(x), available: true };
      }));
    }
    if (typeof c === 'string') {
      if (c === 'weaponGroups') return WEAPON_GROUPS.map((g) => ({ value: g, label: titleCase(g), available: true }));
      if (/^flags\.system\./.test(c)) {
        const list = [...(ch.prevLists[c] || []), ...(ch.flagLists[c] || [])].filter((x, i, a) => a.findIndex((y) => sameValue(x.value, y.value)) === i);
        return list.length ? list.map((x) => {
          const rec = typeof x.value === 'string' && x.value.startsWith('@') ? db.get(x.value) : null;
          return { value: x.value, label: x.label && !/^PF2E\.|\{/.test(x.label) ? x.label : rec?.name || titleCase(refParts(String(x.value))?.[1] || String(x.value)), available: !x.predicate || test(x.predicate, ch.options) };
        }) : null;
      }
      if (c === 'mystery.deities') { // Divine Access
        const doms = new Set(ch.items.find((i) => i.rec.relDomains)?.rec.relDomains || []);
        return db.list('deities').filter((d) => d.spells && Object.keys(d.spells).length && (d.domains || []).some((x) => doms.has(x)))
          .map((d) => ({ value: '@deities/' + d.slug, label: d.name, rarity: d.rarity, available: true })).sort((a, b) => a.label.localeCompare(b.label));
      }
      if (c === 'system.details.deities.domains') {
        if (r.flag === 'mysteryDomain') return (ch.items.find((i) => i.rec.relDomains)?.rec.relDomains || []).map((d) => ({ value: d, label: db.get('@domains/' + d)?.name || titleCase(d), available: true }));
        if (!ch.deity) return [];
        const list = r.flag === 'expandedDomain' ? ch.deity.altDomains || [] : [...(ch.deity.domains || []), ...((r.flag || '').match(/alternate|apocryphal/i) ? ch.deity.altDomains || [] : [])];
        return list.map((d) => ({ value: d, label: db.get('@domains/' + d)?.name || titleCase(d), available: true }));
      }
      return null;
    }
    if (c && typeof c === 'object') {
      if (c.config === 'skills') {
        return Object.keys(ch.skillTable).map((s) => ({ value: s, label: titleCase(s), available: true }));
      }
      if (c.config === 'creatureTraits') return ['aberration', 'angel', 'celestial', 'daemon', 'demon', 'devil', 'dragon', 'elemental', 'air', 'earth', 'fire', 'metal', 'water', 'wood', 'fey', 'fiend', 'genie', 'ghost', 'hag', 'humanoid', 'monitor', 'nymph', 'phoenix', 'psychopomp', 'shadow', 'spirit', 'undead', 'vampire', 'velstrac'].map((t) => ({ value: t, label: titleCase(t), available: true }));
      if (c.config === 'weaponGroups') return WEAPON_GROUPS.map((g) => ({ value: g, label: titleCase(g), available: true }));
      // "Select a weapon" (War Blood Mutagen): one of the character's own weapons, by its id in the inventory. Effects only.
      if (c.ownedItems) {
        if (!inst.key.startsWith('effect:')) return null;
        const types = c.types || ['weapon'];
        return (ch.build.inventory || []).map((it) => ({ it, rec: db.get(it.ref) }))
          .filter((x) => x.rec && types.includes(x.rec.type) && !(x.rec.traits || []).includes('bomb'))
          .map((x) => ({ value: x.it.id, label: x.it.name || x.rec.name, equipped: !!x.it.equipped, available: true }));
      }
      if (c.filter || c.itemType) {
        const type = c.itemType || 'feat';
        const packs = type === 'feat' ? FEAT_PACKS : type === 'spell' ? ['spells'] : type === 'ancestry' ? ['ancestries']
          : type === 'heritage' ? ['heritages'] : type === 'background' ? ['backgrounds'] : type === 'action' ? ['actions'] : type === 'deity' ? ['deities']
          : ['weapon', 'armor', 'shield', 'equipment', 'consumable'].includes(type) ? ['equipment'] : [];
        // Weapons, armor and shields load later than the rest: the page is told to fetch them for this list.
        if (packs[0] === 'equipment' && !db.has('equipment')) { ch.needsEquipment = true; return []; }
        const filter = this._subst(c.filter || [], ch, inst);
        const cacheKey = type + '|' + (c.slugsAsValues ? 's' : 'r') + '|' + JSON.stringify(filter);
        if (this._choiceCache && this._choiceCache.has(cacheKey)) return this._choiceCache.get(cacheKey);
        const out = [];
        // Plain facts ("item:trait:impulse") before comparisons ("item:level" at most 5): every one has to hold, so the order
        // doesn't change the answer, and they rule out nearly all of the 6,000 feats cheaply.
        const quick = Array.isArray(filter) ? [...filter.filter((x) => typeof x === 'string'), ...filter.filter((x) => typeof x !== 'string')] : filter;
        for (const p of packs) {
          if (!db.has(p)) continue;
          for (const rec of db.list(p)) {
            if (p === 'equipment' && rec.type !== type) continue;
            const magical = p === 'equipment' && (MAGIC.some((t) => (rec.traits || []).includes(t)) || Number(rec.runes?.potency) > 0 || Number(rec.runes?.resilient) > 0) ? ['item:magical'] : [];
            const facts = p === 'equipment' ? new UnionSet(itemOptions(rec, p), new Set([...(type === 'weapon' ? weaponOptions(rec, 'item') : []), ...magical])) : itemOptions(rec, p);
            if (!test(quick, new UnionSet(facts, ch.options))) continue;
            out.push({ value: c.slugsAsValues ? rec.slug : refOf(rec), label: rec.name, level: rec.level ?? rec.rank, rarity: rec.rarity, ref: refOf(rec), available: true });
          }
        }
        out.sort((a, b) => (a.level ?? 0) - (b.level ?? 0) || a.label.localeCompare(b.label));
        if (this._choiceCache) this._choiceCache.set(cacheKey, out);
        return out;
      }
    }
    return null;
  }

  // -------------------------------------------------------------------------------- attributes
  _attributes(ch) {
    const b = ch.build.boosts || {};
    const mods = { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 };
    const partial = { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 };
    const sources = [];
    const timeline = {};
    ch.boostSlots = [];
    const apply = (attr, label) => {
      if (!ATTRS.includes(attr)) return;
      if (mods[attr] >= 4) {
        partial[attr]++;
        if (partial[attr] >= 2) { partial[attr] = 0; mods[attr]++; }
      } else mods[attr]++;
      sources.push({ attr, label, v: 1 });
    };
    const flaw = (attr, label) => { if (ATTRS.includes(attr)) { mods[attr]--; sources.push({ attr, label, v: -1 }); } };
    const pending = (n, label) => { if (n > 0) ch.warnings.push(`${label}: ${n} attribute boost${n > 1 ? 's' : ''} not chosen`); };
    const checkDupes = (list, label) => { if (new Set(list.filter(Boolean)).size !== list.filter(Boolean).length) ch.warnings.push(`${label}: each boost must go to a different attribute`); };

    // Ancestry
    const a = ch.ancestry;
    if (a) {
      if (ch.build.options?.altAncestryBoosts) {
        const chosen = (b.ancestryAlt || []).slice(0, 2);
        checkDupes(chosen, 'Ancestry');
        chosen.forEach((x) => apply(x, 'Ancestry'));
        pending(2 - chosen.filter(Boolean).length, 'Ancestry');
        ch.boostSlots.push({ id: 'ancestryAlt', label: 'Ancestry (2 free boosts)', options: [ATTRS, ATTRS] });
      } else {
        const entries = a.boosts.filter((e) => e.length);
        const chosenList = [];
        let choiceIdx = 0;
        const slotOpts = [];
        for (const e of entries) {
          if (e.length === 1) { apply(e[0], 'Ancestry'); chosenList.push(e[0]); }
          else {
            slotOpts.push(e);
            const v = (b.ancestry || [])[choiceIdx++];
            if (v && e.includes(v)) { apply(v, 'Ancestry'); chosenList.push(v); } else pending(1, 'Ancestry');
          }
        }
        checkDupes(chosenList, 'Ancestry');
        for (const e of a.flaws.filter((e) => e.length === 1)) flaw(e[0], 'Ancestry flaw');
        if (slotOpts.length) ch.boostSlots.push({ id: 'ancestry', label: 'Ancestry', options: slotOpts, fixed: entries.filter((e) => e.length === 1).map((e) => e[0]), flaws: a.flaws.filter((e) => e.length === 1).map((e) => e[0]) });
      }
    }
    // Background
    const bg = ch.background;
    if (bg) {
      const entries = bg.boosts.filter((e) => e.length);
      const chosen = [];
      entries.forEach((e, i) => {
        const v = e.length === 1 ? e[0] : (b.background || [])[i];
        if (v && e.includes(v)) { apply(v, 'Background'); chosen.push(v); } else pending(1, 'Background');
      });
      checkDupes(chosen, 'Background');
      ch.boostSlots.push({ id: 'background', label: 'Background', options: entries });
    }
    // Class key attribute
    const cls = ch.class;
    if (cls) {
      let keyOpts = cls.keyAbility.length ? cls.keyAbility : (ch.keyOptions || []);
      let key = keyOpts.length === 1 ? keyOpts[0] : (keyOpts.includes(b.class) ? b.class : null);
      if (!keyOpts.length) ch.warnings.push('Key attribute: make your class choice first (e.g. subconscious mind)');
      else if (!key) pending(1, 'Class key attribute');
      if (key) apply(key, 'Class');
      ch.keyAttr = key;
      ch.boostSlots.push({ id: 'class', label: 'Class key attribute', options: [keyOpts] });
    }
    // Level 1 free boosts
    const free1 = (b[1] || []).slice(0, 4);
    checkDupes(free1, '1st-level boosts');
    free1.forEach((x) => apply(x, 'Level 1'));
    pending(4 - free1.filter(Boolean).length, '1st-level boosts');
    ch.boostSlots.push({ id: '1', label: '1st level (4 free boosts)', options: [ATTRS, ATTRS, ATTRS, ATTRS] });
    timeline[1] = { ...mods };
    // Gradual attribute boosts (GM Core variant): the four boosts of each set come one per level (2–5, 7–10, …).
    const gradual = !!ch.build.options?.gradualBoosts;
    for (const lv of BOOST_LEVELS) {
      if (ch.level < (gradual ? lv - 3 : lv)) break;
      const n = gradual ? Math.min(4, ch.level - (lv - 4)) : 4;
      const list = (b[lv] || []).slice(0, n);
      checkDupes(list, `Level ${lv} boosts`);
      list.forEach((x) => apply(x, 'Level ' + lv));
      pending(n - list.filter(Boolean).length, `Level ${lv} boosts`);
      ch.boostSlots.push({ id: String(lv), label: `Level ${lv} (4 free boosts)`, options: [ATTRS, ATTRS, ATTRS, ATTRS] });
      timeline[lv] = { ...mods };
    }
    ch.attrs = mods;
    ch.partialBoosts = partial;
    ch.attrTimeline = timeline;
    ch.attrSources = sources;
  }

  // -------------------------------------------------------------------------------- proficiencies
  /** An item's level for its formulas. A spell effect you put on yourself from one of your cantrips or focus spells
   *  (Ghostly Shift: resistance "ceil(@item.level/2)") takes the rank those are heightened to: half your level, rounded up. */
  _effectLevel(ch, inst) {
    const rec = inst?.rec, lv = rec?.level ?? 0;
    if (ch.effectLvl?.[inst?.key]) return ch.effectLvl[inst.key];
    if (!String(inst?.key || '').startsWith('effect:') || rec?._pack !== 'spell-effects') return lv;
    const spell = this.db.findSlug?.(String(rec.slug || '').replace(/^spell-effect-/, ''), ['spells']);
    const t = spell?.traits || [];
    return t.includes('cantrip') || t.includes('focus') ? Math.max(lv, Math.ceil((ch.level || 1) / 2)) : lv;
  }

  _resolver(ch, inst) {
    return (path) => {
      if (path === 'actor.level' || path === 'actor.system.details.level.value') return ch.level;
      let m = path.match(/^actor\.(?:system\.)?abilities\.(\w+)\.mod$/);
      if (m) return ch.attrs?.[m[1]] ?? 0;
      m = path.match(/^actor\.(?:system\.)?attributes\.(\w+)\.mod$/);
      if (m) return ch.attrs?.[m[1]] ?? 0;
      if (path === 'item.level') return this._effectLevel(ch, inst);
      // Whoever the effect comes from (Conductive Sphere, a champion's reaction): you, or an ally taken to be your level.
      if (path === 'item.origin.level') return ch.level;
      m = path.match(/^item\.origin\.system\.skills\.([\w-]+)\.rank$/);
      if (m) return ch.ranks?.skills?.[m[1]] ?? 0;
      m = path.match(/^item\.origin\.abilities\.(\w+)\.mod$/);
      if (m) { const from = String(inst?.rec?.slug || '').replace(/^(?:effect|stance)-/, ''); return (ch.items || []).some((i) => i.rec?.slug === from) ? ch.attrs?.[m[1]] ?? 0 : 0; }
      // A value picked in one of the item's choices (Aldori Duelist Dedication: "@item.flags.system.rulesSelections.skill.rank",
      // 2 when the skill was already trained), walking into an object choice.
      m = path.match(/^item\.flags\.(?:system|pf2e)\.rulesSelections\.(\w+)((?:\.\w+)*)$/);
      if (m) {
        let s = inst?.sel?.[m[1]];
        for (const k of (m[2] || '').split('.').filter(Boolean)) {
          if (typeof s === 'string' && s.startsWith('{')) { try { s = JSON.parse(s); } catch { s = undefined; } }
          s = s && typeof s === 'object' ? s[k] : undefined;
        }
        const n = Number(s);
        return Number.isFinite(n) ? n : 0;
      }
      // Feats taken more than once (Voluminous Vials: 4 + times taken).
      if (path === 'item.timesTaken') return Math.max(1, (ch.items || []).filter((i) => i.pack === inst?.pack && i.rec.slug === inst?.rec?.slug).length);
      // Proficiency ranks and feat flags (Alchemical Discoveries: "@actor.system.skills.crafting.rank - 1").
      const R = ch.ranks;
      if (R) {
        m = path.match(/^actor\.(?:system\.)?skills\.([\w-]+)\.rank$/);
        if (m) return R.skills?.[m[1]] ?? R.lores?.[m[1]] ?? 0;
        m = path.match(/^actor\.system\.proficiencies\.(attacks|defenses)\.([\w-]+?)(?:\.rank)?$/);
        if (m) return R[m[1]]?.[m[2]] ?? 0;
        if (path === 'actor.system.proficiencies.spellcasting.rank') return R.spellcasting || 0;
        if (path === 'actor.system.perception.rank') return R.perception || 0;
        m = path.match(/^actor\.system\.saves\.(\w+)\.rank$/);
        if (m) return R.saves?.[m[1]] ?? 0;
      }
      m = path.match(/^actor\.flags\.system\.(.+)$/);
      if (m && ch.flags && typeof ch.flags[m[1]] === 'number') return ch.flags[m[1]];
      if (ch.speed && path === 'actor.system.movement.speeds.land.value') return ch.speed.landFor ?? ch.speed.total;
      // Worn armor, held shield, a condition's value, the class DC.
      if (path === 'armor.system.runes.potency' || path === 'actor.wornArmor.system.runes.potency') return ch.armor ? (ch.armor.potency || ch.armor.rec.runes?.potency || 0) : 0;
      if (/^actor\.(?:system\.)?attributes\.shield\.ac$/.test(path) || path === 'actor.heldShield.acBonus') return ch.shield ? (ch.shield.rec.shieldAc || 2) : 0;
      m = path.match(/^actor\.conditions\.([\w-]+)\.(?:badge\.)?value$/);
      if (m) return Number((ch.condAll || []).find((c) => c.slug === m[1])?.value) || 0;
      if (ch.classDC && (path === 'actor.system.attributes.classDC.totalModifier' || path === `actor.classDCs.${ch.class?.slug}.mod`)) return ch.classDC.total - 10;
      const w = this._weaponCtx;
      if (w) {
        if (path === 'weapon.system.runes.striking') return w.striking || 0;
        if (path === 'weapon.level' || path === 'weapon.system.level.value') return w.level;
        if (path === 'weapon.system.damage.dice') return w.dice;
        if (path === 'weapon.system.runes.potency') return w.potency;
        if (path === 'weapon.system.splashDamage.value') return w.splash;
      }
      if (path === 'item.badge.value') return 1;
      return 0;
    };
  }

  _value(ch, inst, v) {
    const f = this._subst(v, ch, inst);
    try { return evaluate(f, this._resolver(ch, inst)); }
    catch (e) {
      // A formula that still has an unresolved placeholder ({item|flags…}) counts as 0 instead of breaking the sheet.
      if (!this._badFormula) this._badFormula = new Set();
      const k = (inst?.rec?.name || '?') + ': ' + String(f);
      if (!this._badFormula.has(k)) { this._badFormula.add(k); if (typeof console !== 'undefined') console.warn('Formula skipped', k); }
      return 0;
    }
  }

  _proficiencies(ch) {
    const cls = ch.class, L = ch.level, build = ch.build;
    const R = {
      perception: cls?.perception || 0,
      saves: { fortitude: cls?.saves.fortitude || 0, reflex: cls?.saves.reflex || 0, will: cls?.saves.will || 0 },
      skills: Object.fromEntries(Object.keys(ch.skillTable).map((s) => [s, 0])),
      lores: {},
      attacks: { simple: cls?.attacks.simple || 0, martial: cls?.attacks.martial || 0, advanced: cls?.attacks.advanced || 0, unarmed: cls?.attacks.unarmed || 0 },
      defenses: { unarmored: cls?.defenses.unarmored || 0, light: cls?.defenses.light || 0, medium: cls?.defenses.medium || 0, heavy: cls?.defenses.heavy || 0 },
      spellcasting: cls?.spellcasting || 0,
      classDC: cls ? 1 : 0, otherDCs: {},
    };
    ch.ranks = R;
    ch.skillSources = {};
    // Proficiency timeline: what raised each rank, and at which level ({rank, lvl, src}; lvl null = gear or an effect, now).
    // Keys: skill:<slug>, lore:<name>, perception, save:<save>, defense:<category>, attack:<category>, spellcasting, classDC.
    const plog = (ch.profLog = {});
    const log = (key, rank, lvl, src) => { if (rank > 0) (plog[key] || (plog[key] = [])).push({ rank, lvl: lvl === undefined ? 1 : lvl, src }); };
    const KIND = { backgrounds: 'background', heritages: 'heritage', ancestries: 'ancestry' };
    // A rank that grows with your level ("ternary(gte(@actor.level,5),2,1)", Skilled Human, ancestry Lores): the level each
    // step arrived at, for the timeline. null for a plain number.
    const stepsOf = (inst, expr) => {
      if (typeof expr !== 'string' || !/@actor\.level/.test(expr) || inst.lvl == null) return null;
      const out = [], keep = ch.level; let prev = 0;
      try {
        for (let lv = inst.lvl; lv <= keep; lv++) { ch.level = lv; const v = Number(this._value(ch, inst, expr)) || 0; if (v > prev) { out.push({ lvl: lv, rank: Math.min(4, v) }); prev = v; } }
      } finally { ch.level = keep; }
      return out.length ? out : null;
    };
    const logSteps = (key, inst, expr, rank) => { const st = stepsOf(inst, expr); if (st) for (const x of st) log(key, x.rank, x.lvl, srcOf(inst)); else log(key, rank, inst.lvl, srcOf(inst)); };
    const srcOf = (inst) => inst.rec.name + (KIND[inst.pack] ? ` (${KIND[inst.pack]})` : '');
    if (cls) {
      const cn = cls.name;
      log('perception', R.perception, 1, cn);
      for (const [k, v] of Object.entries(R.saves)) log('save:' + k, v, 1, cn);
      for (const [k, v] of Object.entries(R.defenses)) log('defense:' + k, v, 1, cn);
      for (const [k, v] of Object.entries(R.attacks)) log('attack:' + k, v, 1, cn);
      log('spellcasting', R.spellcasting, 1, cn);
      log('classDC', R.classDC, 1, cn);
    }
    // One name per Lore (loreName): a pick saved as "lore:Underworld" is the background's "Underworld Lore".
    const train = (skill, src, lvl = 1, logSrc = src) => {
      if (skill.startsWith('lore:')) { const n = loreName(skill.slice(5)); if (R.lores[n] >= 1) return false; R.lores[n] = 1; log('lore:' + n, 1, lvl, logSrc); return true; }
      if (R.skills[skill] === undefined) return false;
      if (R.skills[skill] >= 1) return false;
      R.skills[skill] = 1; ch.skillSources[skill] = src; log('skill:' + skill, 1, lvl, logSrc); return true;
    };

    // Fixed training
    let extraPicks = 0;
    const bgName = ch.background ? ch.background.name + ' (background)' : 'Background';
    for (const s of ch.background?.skills || []) train(s, 'Background', 1, bgName);
    for (const l of ch.background?.lore || []) { const n = loreName(l); if (!(R.lores[n] >= 1)) log('lore:' + n, 1, 1, bgName); R.lores[n] = Math.max(R.lores[n] || 0, 1); }
    for (const s of cls?.trainedSkills || []) if (train(s, 'Class', 1, cls.name + ' (class)') === false && R.skills[s] !== undefined) extraPicks++;
    // Clerics and champions are trained in their deity's divine skill.
    if (ch.deity && ch.deityInst?.key.startsWith('cf:')) for (const s of ch.deity.skill || []) train(s, ch.deity.name, ch.deityInst.lvl ?? 1);

    // Training from rules (upgrade to trained) before choices, so overlaps can be spotted.
    const aels = ch.rules.filter((x) => x.r.key === 'ActiveEffectLike')
      .filter((x) => test(this._subst(x.r.predicate || [], ch, x.inst), ch.options))
      .sort((a, b) => (a.r.priority ?? AEL_PRIORITY[a.r.mode] ?? 50) - (b.r.priority ?? AEL_PRIORITY[b.r.mode] ?? 50));
    const skillUps = [];
    const dupSeen = new Set();
    for (const { r, inst } of aels) {
      const path = this._subst(r.path || '', ch, inst);
      // A Lore skill added whole (Dwarven Lore, Athamaru Lore…): {label, rank} where rank may grow with level.
      const lm = path.match(/^system\.skills\.([\w-]+)$/);
      if (lm && r.value && typeof r.value === 'object' && !Array.isArray(r.value) && r.value.rank !== undefined) {
        let label = this._subst(r.value.label || '', ch, inst);
        if (!label || label.includes('{')) label = titleCase(lm[1].replace(/-/g, ' '));
        if (!/lore$/i.test(label)) label += ' Lore';
        const rank = Math.max(1, Math.min(4, Number(this._value(ch, inst, r.value.rank)) || 1));
        if (rank > (R.lores[label] || 0)) logSteps('lore:' + label, inst, r.value.rank, rank);
        R.lores[label] = Math.max(R.lores[label] || 0, rank);
        continue;
      }
      const m = path.match(/^system\.skills\.([\w-]+)\.rank$/);
      if (m) {
        const val = this._value(ch, inst, r.value);
        // Losing a skill for a while (Silvertongue Mutagen: the skill you chose drops to untrained).
        if ((r.mode === 'override' || r.mode === 'downgrade') && val === 0 && inst.key.startsWith('effect:')) { (ch.skillDowns || (ch.skillDowns = [])).push({ skill: m[1], src: inst.rec.name }); continue; }
        if (r.mode === 'upgrade' || r.mode === 'override') {
          if (val <= 1) {
            const t = train(m[1], inst.rec.name, inst.lvl, srcOf(inst));
            if (t === false && R.skills[m[1]] === undefined) {
              const n = titleCase(m[1]), nr = Math.max(R.lores[n] || 0, R.lores[n] && r.dupRank ? r.dupRank : 1);
              if (nr > (R.lores[n] || 0)) log('lore:' + n, nr, inst.lvl, srcOf(inst));
              R.lores[n] = nr;
            }
            // Already trained: some feats make you an expert in it instead (dupRank, e.g. Rose Warden Dedication);
            // otherwise (e.g. Dwarven Lore's Crafting for an alchemist) you become trained in another skill instead.
            else if (t === false && r.dupRank) skillUps.push({ skill: m[1], rank: r.dupRank, src: inst.rec.name, lvl: inst.lvl, lsrc: srcOf(inst) });
            else if (t === false && !dupSeen.has(m[1] + '|' + inst.key)) { dupSeen.add(m[1] + '|' + inst.key); extraPicks++; }
          }
          else skillUps.push({ skill: m[1], rank: val, src: inst.rec.name, lvl: inst.lvl, lsrc: srcOf(inst), steps: stepsOf(inst, r.value) });
        }
      }
    }

    // Class skill picks + Intelligence picks
    const classPicks = (cls?.additionalSkills || 0) + extraPicks;
    ch.classSkillPicks = classPicks;
    const picks = (build.skills?.class || []).slice(0, classPicks);
    for (const s of picks) if (s && train(s, 'Class skill choice', 1) === false) ch.warnings.push(`Class skill choice "${s.startsWith('lore:') ? loreName(s.slice(5)) : titleCase(s)}" is already trained — pick another`);
    if (picks.filter(Boolean).length < classPicks) ch.warnings.push(`Choose ${classPicks - picks.filter(Boolean).length} more class skill${classPicks - picks.filter(Boolean).length > 1 ? 's' : ''}`);
    ch.intPicks = {};
    let prevInt = 0;
    for (const lv of [1, ...BOOST_LEVELS]) {
      if (lv > L || !ch.attrTimeline[lv]) continue;
      const cur = Math.max(0, ch.attrTimeline[lv].int);
      const n = lv === 1 ? cur : Math.max(0, cur - prevInt);
      prevInt = Math.max(prevInt, cur);
      if (n > 0) ch.intPicks[lv] = n;
    }
    for (const [lv, n] of Object.entries(ch.intPicks)) {
      const list = (build.skills?.int?.[lv] || []).slice(0, n);
      for (const s of list) if (s && train(s, 'Intelligence', +lv, +lv === 1 ? 'Intelligence modifier' : 'Intelligence increase') === false) ch.warnings.push(`Intelligence skill "${s.startsWith('lore:') ? loreName(s.slice(5)) : titleCase(s)}" is already trained — pick another`);
      if (list.filter(Boolean).length < n) ch.warnings.push(`Level ${lv}: choose ${n - list.filter(Boolean).length} skill(s) from Intelligence`);
    }

    // Automatic upgrades from features (Skilled Human's expert at 5th…) count first, so increases build on them.
    for (const u of skillUps) {
      if (R.skills[u.skill] !== undefined) { if (u.steps) for (const x of u.steps) log('skill:' + u.skill, x.rank, x.lvl, u.lsrc); else log('skill:' + u.skill, u.rank, u.lvl, u.lsrc || u.src); R.skills[u.skill] = Math.max(R.skills[u.skill], u.rank); }
    }
    // Skill increases, in level order, with level limits (master at 7, legendary at 15).
    // Mechanic's Ingenuity: a second increase at 3rd, 7th and 15th, for Computers or Crafting (kept as 3.5, 7.5 and 15.5).
    ch.increaseLevels = [...(cls?.skillIncreaseLevels || []), ...(cls?.slug === 'mechanic' ? [3.5, 7.5, 15.5] : [])].sort((a, b) => a - b).filter((l) => Math.floor(l) <= L);
    for (const lv of ch.increaseLevels) {
      const s = build.skills?.inc?.[lv];
      if (!s) { ch.warnings.push(`Level ${Math.floor(lv)}: ${lv % 1 ? 'Mechanic\u2019s Ingenuity' : 'skill'} increase not chosen`); continue; }
      const isLore = s.startsWith('lore:');
      const cur = isLore ? (R.lores[loreName(s.slice(5))] || 0) : (R.skills[s] ?? 0);
      const next = cur + 1;
      const limit = lv >= 15 ? 4 : lv >= 7 ? 3 : 2;
      if (next > limit) { ch.warnings.push(`Level ${Math.floor(lv)}: ${titleCase(isLore ? s.slice(5) : s)} can't go above ${['', 'trained', 'expert', 'master', 'legendary'][limit]} yet`); continue; }
      if (isLore) R.lores[loreName(s.slice(5))] = next; else R.skills[s] = next;
      log(isLore ? 'lore:' + loreName(s.slice(5)) : 'skill:' + s, next, Math.floor(lv), lv % 1 ? 'Mechanic\u2019s Ingenuity' : 'Skill increase');
    }
    for (const u of skillUps) {
      if (R.skills[u.skill] !== undefined) R.skills[u.skill] = Math.max(R.skills[u.skill], u.rank);
    }

    // Class features / feats: subfeatures.proficiencies
    const classSlug = cls?.slug;
    const classSet = new Set(this.db.listAll('classes').map((c) => c.slug));
    const pkey = (k) => (k in R.saves ? 'save:' + k : k === 'perception' ? 'perception' : k in R.defenses ? 'defense:' + k : k in R.attacks ? 'attack:' + k
      : k === 'spellcasting' ? 'spellcasting' : k === classSlug ? 'classDC' : null);
    for (const u of ch.profUps) {
      const k = u.target, rank = u.rank;
      if (pkey(k)) log(pkey(k), rank, u.inst.lvl, srcOf(u.inst));
      if (k in R.saves) R.saves[k] = Math.max(R.saves[k], rank);
      else if (k === 'perception') R.perception = Math.max(R.perception, rank);
      else if (k in R.defenses) R.defenses[k] = Math.max(R.defenses[k], rank);
      else if (k in R.attacks) R.attacks[k] = Math.max(R.attacks[k], rank);
      else if (k === 'spellcasting') R.spellcasting = Math.max(R.spellcasting, rank);
      else if (k === classSlug) R.classDC = Math.max(R.classDC, rank);
      else if (classSet.has(k)) {
        // An archetype's class DC (Fighter Dedication: trained in fighter class DC).
        const o = (R.otherDCs[k] = R.otherDCs[k] || { rank: 0, attr: null });
        o.rank = Math.max(o.rank, rank);
        const a = (u.inst.rec.sub?.proficiencies?.[k] || {}).attribute;
        if (a) o.attr = a;
      }
    }
    // Remaining ActiveEffectLike rules
    ch.focusMax = 0;
    ch.ancestryHp = null;
    // A weapon group of the class's own (Operative: simple and martial guns): its rank starts at the rule's, then goes up.
    for (const { r, inst } of ch.rules) {
      if (r.key !== 'MartialProficiency' || !r.slug || r.sameAs || typeof r.value !== 'number' || !aels.some((x) => x.r.path === `system.proficiencies.attacks.${r.slug}.rank`)) continue;
      if (r.predicate && !test(this._subst(r.predicate, ch, inst), ch.options)) continue;
      R.attacks[r.slug] = Math.max(R.attacks[r.slug] || 0, r.value);
    }
    ch.familiarAbilities = 0; // abilities a familiar gets each day (Enhanced Familiar, witch's familiar…)
    const resMods = [];
    for (const { r, inst } of aels) {
      const path = this._subst(r.path || '', ch, inst);
      if (/^system\.skills\./.test(path)) continue;
      const val = r.value;
      // "Whenever light armor goes up, medium does too" (sameAs: the rank another category has).
      const num = () => (r.sameAs ? R.defenses[r.sameAs] ?? R.attacks[r.sameAs] ?? 0 : this._value(ch, inst, val));
      const up = (cur) => {
        const v = num();
        switch (r.mode) {
          case 'upgrade': return Math.max(cur, v);
          case 'downgrade': return Math.min(cur, v);
          case 'override': return v;
          case 'add': return cur + v;
          case 'subtract': return cur - v;
          default: return cur;
        }
      };
      let m;
      // A rank going up goes into the proficiency timeline.
      const upL = (key, cur) => { const v = up(cur); if (v > cur) { if (r.mode === 'upgrade' || r.mode === 'override') logSteps(key, inst, val, v); else log(key, v, inst.lvl, srcOf(inst)); } return v; };
      if ((m = path.match(/^system\.saves\.(\w+)\.rank$/)) && m[1] in R.saves) R.saves[m[1]] = upL('save:' + m[1], R.saves[m[1]]);
      else if (path === 'system.perception.rank' || path === 'system.attributes.perception.rank') R.perception = upL('perception', R.perception);
      else if ((m = path.match(/^system\.proficiencies\.defenses\.([\w-]+)\.rank$/))) R.defenses[m[1]] = upL('defense:' + m[1], R.defenses[m[1]] || 0);
      else if ((m = path.match(/^system\.proficiencies\.attacks\.([\w-]+)\.rank$/))) R.attacks[m[1]] = upL('attack:' + m[1], R.attacks[m[1]] || 0);
      else if (path === 'system.proficiencies.spellcasting.rank') R.spellcasting = upL('spellcasting', R.spellcasting);
      else if ((m = path.match(/^system\.proficiencies\.classDCs\.([\w-]+)\.rank$/)) && m[1] === classSlug) R.classDC = upL('classDC', R.classDC);
      else if ((m = path.match(/^system\.proficiencies\.classDCs\.([\w-]+)\.attribute$/)) && m[1] !== classSlug) {
        const v = this._subst(val, ch, inst);
        if (typeof v === 'string' && ATTRS.includes(v)) (R.otherDCs[m[1]] = R.otherDCs[m[1]] || { rank: 0, attr: null }).attr = v;
      }
      // The Shield spell (and Fire Shield, Glass Shield…) puts up a raised magic shield: +1 circumstance to AC. Raise a Shield,
      // Paragon's Guard and Buckler Dance keep the equipped shield raised; Shield Ally adds hardness.
      else if (path === 'system.attributes.shield' && val && typeof val === 'object' && r.mode === 'override') {
        ch.spellShield = { ac: Number(val.ac) || 1, raised: val.raised !== false, hardness: Number(val.hardness) || 0, hp: Number(val.hp?.max) || 0, name: inst.source || inst.rec.name };
      }
      else if (path === 'system.attributes.shield.hardness') {
        if (ch.spellShield && r.mode === 'override') ch.spellShield.hardness = Number(num()) || 0;
        else if (r.mode === 'add') ch.shieldHardnessBonus = (ch.shieldHardnessBonus || 0) + (Number(num()) || 0);
      }
      else if (path === 'system.attributes.shield.hp.max' && ch.spellShield && r.mode === 'override') ch.spellShield.hp = Number(num()) || 0;
      else if (path === 'system.attributes.shield.raised' && val === true) ch.shieldRaisedBy = inst.source || inst.rec.name;
      else if (path === 'system.resources.focus.max') ch.focusMax = up(ch.focusMax);
      else if (path === 'system.attributes.familiarAbilities.value') ch.familiarAbilities = up(ch.familiarAbilities);
      else if ((m = path.match(/^system\.resources\.(\w+)\.max$/))) resMods.push({ key: m[1], up });
      // Heritages that change the ancestry's Hit Points (Sturdy Skeleton, Great Kholo: 10 instead of 6/8).
      else if (path === 'system.attributes.ancestryhp') ch.ancestryHp = up(ch.ancestryHp ?? ch.ancestry?.hp ?? 0);
      else if ((m = path.match(/^system\.details\.ancestry\.(adopted|versatile)$/))) { const v = this._subst(val, ch, inst); if (typeof v === 'string' && !v.includes('{')) ch.options.add(`actor-detail:${m[1]}:${v}`); }
      else if (path === 'system.details.ancestry.countsAs' && r.mode === 'add') { const v = this._subst(val, ch, inst); if (typeof v === 'string' && !v.includes('{')) ch.ancestryTraits.add(v); }
      else if (path === 'flags.system.innovationId') ch.flags.innovationId = 'innovation'; // the innovation weapon or armor: _strikes and the armor facts give it this id
      else if ((m = path.match(/^flags\.system\.(.+)$/))) {
        const v = typeof val === 'string' && /[@(]|^\d/.test(val) ? num() : this._subst(val, ch, inst);
        // Counters add up (Fighter Resiliency: one for each fighter archetype feat).
        ch.flags[m[1]] = r.mode === 'upgrade' && typeof v === 'number' ? Math.max(ch.flags[m[1]] ?? -Infinity, v)
          : r.mode === 'add' && typeof v === 'number' ? (Number(ch.flags[m[1]]) || 0) + v : v;
      }
    }
    ch.focusMax = Math.max(0, Math.min(3, ch.focusMax));
    // Special resources: pools with a maximum such as versatile vials (alchemist, Alchemist Dedication, investigators).
    ch.resources = {};
    for (const { r, inst } of ch.rules.filter((x) => x.r.key === 'SpecialResource')) {
      if (!r.slug || (r.predicate && !test(this._subst(r.predicate, ch, inst), ch.options))) continue;
      const ev = (v) => (typeof v === 'number' ? v : this._value(ch, inst, String(v).replace(/@actor\.system\.abilities/g, '@actor.abilities')));
      const max = Math.max(0, Number(ev(r.max ?? 0)) || 0);
      const key = camelCase(r.slug);
      const label = r.label && !/^PF2E\./.test(r.label) ? r.label : titleCase(r.slug.replace(/-/g, ' '));
      const prev = ch.resources[key];
      if (!prev || max > prev.max) ch.resources[key] = { slug: r.slug, key, label, max, itemLevel: r.level != null ? Number(ev(r.level)) || 1 : null, source: inst.rec.name };
    }
    for (const { key, up } of resMods) if (ch.resources[key]) ch.resources[key].max = Math.max(0, up(ch.resources[key].max));
    if (ch.resources.vitalityNetwork) {
      const v = ch.resources.vitalityNetwork, big = ch.items.some((i) => i.rec.slug === 'enlightenment');
      if (big) v.max = 200; // Enlightenment
      Object.assign(v, { regain: big ? 20 : R.spellcasting >= 4 ? 8 : R.spellcasting >= 3 ? 6 : 4, transfer: v.source === 'Vitality Network' && ch.class?.slug !== 'mystic' ? 10 + 5 * Math.floor(ch.level / 5) : 10 * (1 + Math.floor(ch.level / 5)) }); // the archetype's grows by 5
    }
    // Roll options for ranks (used by predicates on the second pass).
    for (const [s, r] of Object.entries(R.skills)) ch.options.add(`skill:${s}:rank:${r}`);
    for (const [d, r] of Object.entries(R.defenses)) ch.options.add(`defense:${d}:rank:${r}`);
    for (const [s, r] of Object.entries(R.saves)) ch.options.add(`${s}:rank:${r}`);
    const cc = ch.class && CASTERS[ch.class.slug];
    if (cc && ['arcane', 'divine', 'occult', 'primal'].includes(cc.trad)) ch.options.add('spellcasting:tradition:' + cc.trad);
  }

  // -------------------------------------------------------------------------------- derived numbers
  _mods(ch, selectors, state, extraOptions = null, skipSlugs = null) {
    // Collect FlatModifiers whose selector matches any of `selectors`.
    const out = [], notes = [];
    // A bonus for another answer to the item's own choice (Overdrive: a critical success when yours was a success) isn't
    // situational; it just isn't yours.
    const answered = (r, inst) => (inst.rec.rules || []).some((c) => c.key === 'ChoiceSet' && c.rollOption && c.flag && inst.sel?.[c.flag] !== undefined
      && (JSON.stringify(r.predicate).match(/"[^"]+"/g) || []).every((x) => x.startsWith(`"${c.rollOption}:`) || ['"or"', '"and"'].includes(x)));
    const opts = new Set(ch.options);
    for (const o of ch.stateOptions || []) opts.add(o);
    if (extraOptions) for (const o of extraOptions) opts.add(o);
    for (const { r, inst } of [...ch.rules, ...(ch.effectRules || [])]) {
      if (r.key !== 'FlatModifier') continue;
      if (r.type === 'ability') continue; // "use Intelligence instead" (Devise a Stratagem): strikes swap the attribute
      if (skipSlugs && r.slug && skipSlugs.includes(r.slug)) continue;
      let sel = this._subst(r.selector, ch, inst);
      sel = Array.isArray(sel) ? sel : [sel];
      if (!sel.some((s) => selectors.includes(s))) continue;
      let value = this._value(ch, inst, r.value);
      let adjType = null;
      // AdjustModifier rules can raise/override a modifier with the same slug (Furious Footfalls while raging; an
      // instinct raising Rage damage). They match the roll's selectors; "{item|_id}-damage" ones only the Strikes that
      // item grants (Animal instinct's jaws). Applied by priority, so Rage's "half with agile" comes last.
      if (r.slug) {
        const adj = ch.rules.filter(({ r: a }) => a.key === 'AdjustModifier' && a.slug === r.slug)
          .sort((x, y) => (x.r.priority ?? 50) - (y.r.priority ?? 50));
        for (const { r: a, inst: ai } of adj) {
          const asel = [].concat(this._subst(a.selector, ch, ai) || [], this._subst(a.selectors, ch, ai) || []);
          if (!asel.some((x) => sel.includes(x) || selectors.includes(x))) continue;
          if (asel.some((x) => /\{item\|/.test(x)) && !opts.has('strike-source:' + ai.rec.slug)) continue;
          if (a.predicate && a.predicate.length && !test(this._subst(a.predicate, ch, ai), opts)) continue;
          const av = this._value(ch, ai, a.value);
          const before = value;
          if (a.mode === 'upgrade') value = Math.max(value, av);
          else if (a.mode === 'downgrade') value = Math.min(value, av);
          else if (a.mode === 'override') value = av;
          else if (a.mode === 'add') value += av;
          else if (a.mode === 'multiply') value = Math.trunc(value * av);
          const dt = a.damageType ? this._subst(a.damageType, ch, ai) : null;
          if (dt && typeof dt === 'string' && !dt.includes('{') && (value !== before || a.mode !== 'multiply')) adjType = dt;
        }
      }
      if (!value) continue;
      const nm = inst.rec.name.replace(/^(Spell )?Effect: /, '');
      const mod = { label: r.label && !/^PF2E\.|\{item\}/.test(r.label) ? r.label : nm, value, type: r.type || 'untyped', source: nm };
      if (r.damageType && typeof r.damageType === 'string' && !r.damageType.includes('{')) mod.damageType = r.damageType;
      if (adjType) mod.damageType = adjType;
      if (r.damageCategory) mod.category = r.damageCategory;
      if (r.slug) mod.slug = r.slug;
      if (r.critical === true) mod.critical = true;
      if (r.predicate && r.predicate.length) {
        if (test(this._subst(r.predicate, ch, inst), opts)) out.push(mod);
        else if (!answered(r, inst)) notes.push({ ...mod, conditional: true, pred: r.predicate });
      } else out.push(mod);
    }
    return { mods: out, notes };
  }

  _derive(ch, state) {
    const L = ch.level, A = ch.attrs, R = ch.ranks, db = this.db;
    state = state || {};
    // Conditions an effect brings with it (Deadweight Mutagen: encumbered; Hydra Mutagen: clumsy 1) count like the player's own.
    ch.effectConditions = ch.items.filter((i) => i.pack === 'conditions' && i.key.startsWith('effect:'))
      .map((i) => ({ slug: i.rec.slug, value: 1, source: i.source, effectKey: i.key.split('>')[0] }));
    const extra = ch.effectConditions.filter((c) => !(state.conditions || []).some((x) => x.slug === c.slug));
    if (extra.length) state = { ...state, conditions: [...(state.conditions || []), ...extra.map(({ slug, value }) => ({ slug, value }))] };
    ch.state = state;
    // Conditions the ones on the sheet bring with them (paralyzed → off-guard; dying → unconscious → blinded, off-guard,
    // prone…), shown on the sheet under the player's own and counted in the numbers.
    const condAll = this._expandConditions([...(state.conditions || []), ...(state.dying ? [{ slug: 'dying', value: state.dying }] : [])]);
    // An oracular curse brings conditions of its own while you're cursebound: Clumsy as high as the curse, persistent fire…
    for (const b of this._cursedWith(ch, condAll, state)) {
      const had = b.slug !== 'persistent-damage' && condAll.find((c) => c.slug === b.slug);
      if (had) had.value = Math.max(Number(had.value) || 1, b.value); else condAll.push(b);
    }
    ch.impliedConditions = condAll.filter((c) => c.via);
    ch.condAll = condAll;
    // Options from live state (conditions, toggles) so situational modifiers can apply on the sheet.
    ch.stateOptions = [];
    for (const c of condAll) ch.stateOptions.push('self:condition:' + c.slug, `self:condition:${c.slug}:${Number(c.value) || 1}`);
    ch.curse = this._curse(ch, condAll);
    // Inventory
    // Starfinder gear at a grade: its tracking, extra dice, armor bonus or resilient bonus go in the rune fields.
    const inv = (ch.build.inventory || []).map((it) => { const rec = db.get(it.ref); return { ...it, rec, ...(isGraded(rec) ? gradeStats(it, rec) : null) }; }).filter((x) => x.rec);
    ch.innovation = applyInnovation(inv, ch, db); // an inventor's weapon or suit, with its modifications
    ch.inventory = inv;
    let armor = inv.find((x) => x.rec.type === 'armor' && x.equipped) || null;
    let shield = inv.find((x) => x.rec.type === 'shield' && x.equipped) || null;
    // Kineticist impulses that make armor (Metal Carapace, Armor in Earth): worn from the sheet (state.kineticArmor) in
    // place of your armor, whose potency and resilient runes carry over; Metal Carapace's rusty shield (state.kineticShield).
    ch.kineticArmor = KINETIC_ARMOR.filter((k) => ch.options.has('feat:' + k.feat)).map((k) => ({ ...k, rec: kineticGear(db.get(k.ref), L) })).filter((k) => k.rec);
    const kWorn = state.kineticArmor && ch.kineticArmor.find((k) => k.feat === state.kineticArmor);
    if (kWorn) {
      armor = { id: 'kinetic:' + kWorn.feat, ref: kWorn.ref, qty: 1, equipped: true, kinetic: true, rec: kWorn.rec, suppressed: armor,
        potency: armor ? (armor.potency || armor.rec.runes?.potency || 0) : 0, resilient: armor ? (armor.resilient || armor.rec.runes?.resilient || 0) : 0, resilientLabel: armor?.resilientLabel };
      if (kWorn.feat === 'metal-carapace' && state.kineticShield) {
        const sr = kineticGear(db.get('@equipment/kinetic-rusty-shield'), L);
        if (sr) shield = { id: 'kinetic:rusty-shield', ref: '@equipment/kinetic-rusty-shield', qty: 1, equipped: true, kinetic: true, rec: sr };
      }
    }
    // Solarian's Solar Shield: takes no hand, so it's there whenever no real shield is held.
    if (!shield && ch.options.has('feat:solar-shield')) {
      const sr = kineticGear(db.get('@equipment/kinetic-solar-shield'), L);
      if (sr) shield = { id: 'kinetic:solar-shield', ref: '@equipment/kinetic-solar-shield', qty: 1, equipped: true, kinetic: true, rec: sr };
    }
    ch.armor = armor; ch.shield = shield;
    // Its Hardness and HP now: a broken shield can't be raised for its bonus. (Everstand Stance's Hardness is added with the switch, below.)
    ch.shieldStats = shield ? shieldNow(shield, state, { bonus: ch.shieldHardnessBonus || 0 }) : null;
    const shieldUp = !!shield && !ch.shieldStats.broken && !!(state.shieldRaised || ch.shieldRaisedBy);
    // What you wear and whether your shield is up, as the rules ask for it (Guardian's Armor: "armor:category:heavy";
    // Reflexive Shield: "self:effect:raise-a-shield"; Incredible Movement: not "self:armored").
    {
      const so = ch.stateOptions, cat = armor ? armor.rec.cat : 'unarmored';
      so.push('armor:category:' + cat);
      if (armor) {
        so.push('armor:equipped', 'armor:slug:' + armor.rec.slug, 'armor:strength:' + (armor.rec.str || 0));
        if (cat !== 'unarmored') so.push('self:armored');
        if (armor.rec.group) so.push('armor:group:' + armor.rec.group);
        for (const t of armor.rec.traits || []) so.push('armor:trait:' + t);
        // An armor innovation's rules ask for "the armor with your innovation's id".
        if (armor.innovation) so.push('armor:id:innovation');
      }
      for (const [k, v] of Object.entries(R.defenses)) so.push(`defense:${k}:rank:${v || 0}`);
      if (shieldUp) so.push('self:shield:raised', 'self:effect:raise-a-shield');
    }
    if (state.raging) ch.stateOptions.push('self:effect:rage');
    if (state.unleashed) ch.stateOptions.push('self:effect:unleash-psyche');
    // Strike switches the player flips (Expanded Splash, Sticky Bomb, Bomber field vials: cold/electricity/fire).
    ch.toggles = [];
    for (const { r, inst } of ch.rules) {
      if (r.key !== 'RollOption' || !r.strikeToggle || !r.option || ch.toggles.some((t) => t.option === r.option)) continue;
      const tOpts = new Set([...ch.options, ...ch.stateOptions]);
      if (r.predicate && !test(this._subst(r.predicate, ch, inst), tOpts)) continue;
      if (r.disabledIf && test(this._subst(r.disabledIf, ch, inst), tOpts)) continue; // e.g. not raging
      const label = r.label && !/^PF2E\./.test(r.label) ? r.label : inst.rec.name;
      const subs = Array.isArray(r.suboptions) ? r.suboptions.filter((x) => x && x.value).map((x) => ({ value: x.value, label: x.label && !/^PF2E\./.test(x.label) ? x.label : titleCase(x.value) })) : [];
      const v = (state.toggles || {})[r.option];
      const on = subs.length ? (subs.some((x) => x.value === v) ? v : null) : (v == null ? !!r.value : !!v);
      ch.toggles.push({ option: r.option, label, source: inst.rec.name, subs, on });
      if (on) { ch.stateOptions.push(r.option); if (typeof on === 'string') ch.stateOptions.push(`${r.option}:${on}`); }
      if (on && r.option === 'target:mark:devise-a-stratagem') ch.stateOptions.push('devise-a-stratagem:attack');
    }
    ch.effectRules = [];
    for (const e of state.effects || []) { const rec = db.get(e.ref); if (rec) ch.stateOptions.push('self:effect:' + rec.slug.replace(/^(spell-|feat-|equipment-)?effect-/, '')); }
    // Pistolero's Challenge is on the foe you're fighting for as long as the effect is on.
    if (ch.stateOptions.includes('self:effect:pistoleros-challenge')) ch.stateOptions.push('target:mark:pistoleros-challenge');
    // A kineticist's aura: its junctions' resistances and skill bonuses only count while it's active.
    if (Object.keys(BLASTS).some((el) => ch.options.has('kinetic-gate:' + el)) && ch.rules.some(({ r }) => JSON.stringify(r.predicate || []).includes('"self:effect:kinetic-aura"') && ['Resistance', 'FlatModifier', 'Immunity'].includes(r.key))) {
      const KA = 'self:effect:kinetic-aura', on = !!(state.toggles || {})[KA];
      ch.toggles.push({ option: KA, label: 'Kinetic aura active', source: 'Channel Elements: your junctions\u2019 resistances and skill bonuses', subs: [], on });
      if (on) ch.stateOptions.push(KA);
    }
    // "Target is your hunted prey": Flurry's smaller multiple attack penalty, Precision's extra dice.
    {
      const HP = 'target:mark:hunt-prey';
      if (ch.items.some((i) => ['flurry', 'precision', 'vindicator'].includes(i.rec.slug) && i.pack === 'classfeatures')
        || ch.rules.some(({ r }) => r.key === 'DamageDice' && /target:mark:hunt(ed)?-prey/.test(JSON.stringify(r.predicate || [])))) {
        const on = !!(state.toggles || {})[HP];
        const prec = ch.items.some((i) => i.rec.slug === 'precision' && i.pack === 'classfeatures'); // once a round: the first hit
        ch.toggles.push({ option: HP, label: prec ? 'First hit on your hunted prey' : 'Target is your hunted prey', source: prec ? 'Precision: once per round' : 'Your hunter\u2019s edge', subs: [], on });
        if (on) ch.stateOptions.push(HP, 'target:mark:hunted-prey', ...(prec ? ['precision-hunters-edge'] : []));
      }
    }
    // "Target is off-guard": offered when something adds damage against off-guard targets (Sneak Attack, Martial Mayhem
    // Mutagen). Turned on, that damage goes into the Strikes' damage instead of a note under them.
    {
      const OG = 'target:condition:off-guard';
      if (ch.rules.some(({ r }) => (r.key === 'DamageDice' || r.key === 'FlatModifier') && JSON.stringify(r.predicate || []).includes(OG))) {
        const on = !!(state.toggles || {})[OG];
        ch.toggles.push({ option: OG, label: 'Target is off-guard', source: 'Adds the damage that needs an off-guard target', subs: [], on });
        if (on) ch.stateOptions.push(OG);
      }
    }
    {
      const has = (slug) => ch.items.some((i) => i.rec.slug === slug);
      const sw = (option, label, source, subs = []) => {
        const v = (state.toggles || {})[option], on = subs.length ? (subs.some((x) => x.value === v) ? v : null) : !!v;
        ch.toggles.push({ option, label, source, subs, on });
        if (on) { ch.stateOptions.push(option); if (typeof on === 'string') ch.stateOptions.push(`${option}:${on}`); }
      };
      // Change Shape: the form you're in now decides some attacks and Speeds (an anadi's Fangs, a beastkin's Jaws, Strand
      // Strider's climbing). It starts at the natural form.
      const forms = [];
      const form = (value, label) => { if (!forms.some((x) => x.value === value)) forms.push({ value, label }); };
      if (ch.ancestry?.slug === 'anadi') { form('spider', 'Spider'); form(...(has('adaptive-anadi') ? ['humanoid', 'Humanoid'] : ['human', 'Human'])); if (has('hybrid-shape')) form('hybrid', 'Hybrid'); }
      if (ch.ancestry?.slug === 'yaoguai') { form('yaoguai', 'Yaoguai'); form('humanoid', 'Humanoid'); }
      if (ch.heritage?.slug === 'beastkin') { form('hybrid', 'Hybrid'); form('humanoid', 'Humanoid'); }
      if (has('werecreature-dedication')) { form('humanoid', 'Humanoid'); form('animal', 'Animal'); form('hybrid', 'Hybrid'); }
      if (forms.length) {
        // The werecreature's Change Shape effect, if it's on, says which form.
        const eff = ch.items.find((i) => i.rec.slug === 'effect-change-shape-werecreature'), effForm = eff && Object.values(eff.sel || {}).find((x) => typeof x === 'string');
        const v = effForm || (state.toggles || {})['change-shape'], on = forms.some((x) => x.value === v) ? v : forms[0].value;
        ch.toggles.push({ option: 'change-shape', label: 'Shape', source: 'Change Shape: the form you\u2019re in now', subs: forms, on, always: true });
        ch.stateOptions.push('change-shape', 'change-shape:' + on);
      }
      if (has('weapon-innovation') && ch.items.some((i) => i.rec.slug === 'effect-overdrive')) sw('overdrive-fire-damage', 'Overdrive deals fire', 'Weapon Innovation: your Overdrive damage can be fire instead');
      if (has('offensive-boost')) {
        // Boost Modulation: the boost in use, out of your three. An armor inventor also picks a melee weapon each morning.
        const kinds = ['offensive-boost', 'boost-modulation'].flatMap((x) => Object.values((ch.items.find((i) => i.rec.slug === x) || {}).sel || {})).filter((x, i, a) => typeof x === 'string' && a.indexOf(x) === i);
        if (kinds.length > 1) {
          const v = (state.toggles || {})['offensive-boost-now'], on = kinds.includes(v) ? v : kinds[0];
          ch.toggles.push({ option: 'offensive-boost-now', label: 'Offensive boost', source: 'Boost Modulation: an Interact action switches it', subs: kinds.map((x) => ({ value: x, label: titleCase(x) })), on, always: true });
          ch.flags['inventor.offensiveBoost'] = on;
        }
        if (has('armor-innovation')) {
          const ws = inv.filter((x) => x.rec.type === 'weapon' && x.equipped && !isHandwraps(x.rec) && (!x.rec.range || x.rec.melee || ((x.rec.traits || []).some((t) => t.startsWith('thrown')) && x.rec.group !== 'dart')));
          if (ws.length) sw('offensive-boost-weapon', 'Boosted weapon', 'Offensive Boost: one melee weapon you choose during daily preparations, besides your unarmed attacks', ws.map((x) => ({ value: x.id, label: x.name || x.rec.name })));
        }
      }
      if (has('diverse-mystery') && ch.curse) sw('used-diverse-mystery', 'Diverse Mystery used', 'You also have the cursebound 1 effects of the other mystery until you Refocus');
      if (has('everstand-stance') && ch.shield && !ch.shield.kinetic) {
        sw('everstand-stance', 'Everstand Stance', 'Everstand Stance: your shield in both hands. +2 Hardness when you Shield Block, and a bigger damage die for its boss or spikes');
        if (ch.stateOptions.includes('everstand-stance')) ch.shieldStats = shieldNow(ch.shield, state, { bonus: ch.shieldHardnessBonus || 0, block: 2 });
      }
      if (has('aim')) sw('target:mark:aim', 'Aimed at the target', `Aim: extra precision damage against your mark, within ${['your first', 'your first', 'two', 'three', 'four'][ch.flags['operative.aim.rangeIncrement'] || 1] || 'your first'} range increment${(ch.flags['operative.aim.rangeIncrement'] || 1) > 1 ? 's' : ''}`);
      if (has('get-em')) sw('target:mark:get-em', 'Get \u2019Em! target', 'Get \u2019Em!: +1 status bonus to attacks; led by example (2 actions), also to damage', [{ value: 'attack', label: '1 action' }, { value: 'lead', label: '2 actions' }]);
      if (has('overwhelming-assault')) sw('target:condition:suppressed', 'Target is suppressed', 'Overwhelming Assault: a smaller multiple attack penalty');
      if (has('dps') && has('overclock-gear')) sw('overclock-weapon', 'Overclock Weapon', 'The pulse\u2019s Strike with an overclocked tech weapon: +1 status to hit, half your level to damage');
      // Solarian crystals you carry: each works on one manifestation.
      if (has('solar-manifestations')) for (const it of ch.build.inventory || []) {
        const rec = db.get(it.ref);
        if (!rec || !SOLAR_CRYSTAL.test(rec.slug)) continue;
        for (let n = 0; n < Math.min(3, it.qty || 1); n++) {
          const option = `crystal:${it.id}${n ? ':' + n : ''}`, subs = [{ value: 'solar-weapon', label: 'Solar weapon' }, { value: 'solar-flare', label: 'Solar flare' }, ...(has('twin-weapons') ? [{ value: 'twin-solar-weapon', label: 'Second solar weapon' }] : [])];
          const v = (state.toggles || {})[option];
          ch.toggles.push({ option, label: rec.name, source: 'The manifestation this crystal is on', subs, on: v === undefined ? (['solar-weapon', 'solar-flare', 'twin-solar-weapon'][n]) : v || null, crystal: rec.slug });
        }
      }
    }
    // A Bipod installed in a weapon you wield: "deployed" is a switch above the Strikes (no kickback penalty while it is).
    for (const it of ch.build.inventory || []) {
      const rec = it.in && db.get(it.ref);
      if (!rec || !/^bipod/.test(rec.slug)) continue;
      const host = (ch.build.inventory || []).find((h) => h.id === it.in);
      if (!host || !host.equipped) continue;
      const opt = `${host.id}-bipod`, on = !!(state.toggles || {})[opt];
      ch.toggles.push({ option: opt, label: `Bipod deployed (${db.get(host.ref)?.name || 'weapon'})`, source: rec.name, subs: [], on });
      if (on) ch.stateOptions.push(opt);
    }
    const cond = this._conditionMods(condAll, { sureFooted: ch.options.has('feat:sure-footed') && !!armor && ['medium', 'heavy'].includes(armor.rec.cat) });
    // Situational modifiers the player ticked on the sheet (state.situational[stat] = [note ids]) count as applied.
    const ticked = state.situational || {};
    const statMods = (stat, attr, extraSel = []) => {
      const sel = [stat, ...extraSel, 'all', attr ? attr + '-based' : null].filter(Boolean);
      const { mods, notes } = this._mods(ch, sel, state);
      // "Use Constitution instead of Charisma to Demoralize" (Fearsome Bulwark): the difference, as a situational bonus.
      if (attr && ch.skillTable[stat]) for (const { r, inst } of ch.rules) {
        if (r.key !== 'FlatModifier' || r.type !== 'ability' || inst.rec.sys !== 'sf' || !(A[r.ability] > A[attr]) || !r.predicate?.length || ![].concat(r.selector || []).includes(stat)) continue;
        notes.push({ label: `${inst.rec.name} (${titleCase(r.ability)} instead of ${titleCase(attr)})`, value: A[r.ability] - A[attr], type: 'untyped', source: inst.rec.name, conditional: true, pred: r.predicate });
      }
      const out = [...mods, ...cond(stat, attr, extraSel)];
      const on = ticked[stat] || [];
      for (const n of notes) {
        n.id = noteId(n);
        if (on.includes(n.id)) { n.on = true; out.push({ label: n.label, value: n.value, type: n.type, source: n.source, situational: true }); }
      }
      return { mods: out, notes };
    };

    // A bonus the player ticks when it applies, added by the sheet itself rather than by a rule.
    const situational = (stat, mods, notes, n) => {
      const note = { ...n, conditional: true }; note.id = noteId(note); notes.push(note);
      if ((ticked[stat] || []).includes(note.id)) { note.on = true; mods.push({ label: n.label, value: n.value, type: n.type, source: n.source, situational: true }); }
    };
    const walking = ch.items.some((i) => i.rec.slug === 'walking-armory');
    const armorStrOk = !armor || Math.max(A.str, walking ? A.con : -9) >= (armor.rec.str || 0);

    // HP
    const hpMods = this._mods(ch, ['hp'], state).mods;
    const hpPer = this._mods(ch, ['hp-per-level'], state).mods;
    const drained = (state.conditions || []).find((c) => c.slug === 'drained')?.value || 0;
    const hpBase = (ch.ancestryHp ?? ch.ancestry?.hp ?? 0) + ((ch.class?.hp || 0) + A.con) * L;
    ch.hp = { max: Math.max(1, hpBase + stackMods(hpMods).total + stackMods(hpPer).total * L - drained * L), base: hpBase, mods: hpMods };

    // AC
    {
      const cat = armor ? armor.rec.cat : 'unarmored';
      // Impulse armor uses your highest armor proficiency.
      const rank = armor?.kinetic ? Math.max(...['unarmored', 'light', 'medium', 'heavy'].map((k) => R.defenses[k] || 0))
        : armor?.innovation && cat === 'heavy' ? Math.max(R.defenses.heavy || 0, R.defenses.medium || 0) : R.defenses[cat] || 0; // Heavy Construction: as good as your medium armor
      let dexCap = armor?.rec.dexCap ?? 99;
      for (const { r, inst } of ch.rules) {
        if (r.key !== 'DexterityModifierCap' || (r.predicate && !test(this._subst(r.predicate, ch, inst), new Set([...ch.options, ...(ch.stateOptions || [])])))) continue;
        const v = Number(this._value(ch, inst, r.value));
        if (Number.isFinite(v)) dexCap = Math.min(dexCap, v);
      }
      const dex = Math.min(A.dex, dexCap);
      const item = armor ? (armor.rec.ac || 0) + (armor.potency || armor.rec.runes?.potency || 0) : 0;
      const { mods, notes } = statMods('ac', 'dex');
      if (item) mods.push({ label: armor.rec.name + (armor.grade && armor.grade !== 'commercial' ? ` (${armor.grade})` : ''), value: item, type: 'item' });
      // Parry: an action, so it's a tick on AC. Raise Haft, Defensive Armaments and Defensive Gunner give the trait, or +2 if the weapon has it.
      {
        const has = (f) => ch.items.some((i) => i.rec.slug === f);
        let best = 0, name = '';
        for (const w of inv) {
          if (w.rec.type !== 'weapon' || !w.equipped) continue;
          const own = (w.rec.traits || []).includes('parry') || (w.rec.melee?.traits || []).includes('parry');
          const two = /two-hands/.test(w.rec.usage || ''), gun = /^(firearm|crossbow)$/.test(w.rec.group || '');
          const sfGun = w.rec.sys === 'sf' && !!w.rec.range && !(w.rec.traits || []).some((t) => /^thrown/.test(t));
          const up = (has('raise-haft') && two) || (has('defensive-armaments') && two && (gun || gunAsFirearm(w.rec, ch.build))) || (has('defensive-gunner') && sfGun);
          const v = own && up ? 2 : own || up ? 1 : 0;
          if (v > best) { best = v; name = w.rec.name; }
        }
        if (best) situational('ac', mods, notes, { label: `Parry with ${name}`, value: best, type: 'circumstance', source: name, pred: ['parry'] });
      }
      // Rage gives no AC penalty: that was the Core Rulebook barbarian; Player Core 2's Rage (Foundry's effect) has none.
      if (shieldUp) mods.push({ label: shield.rec.name + ' (raised' + (ch.shieldRaisedBy && !state.shieldRaised ? ', ' + ch.shieldRaisedBy : '') + ')', value: shield.rec.shieldAc || 2, type: 'circumstance' });
      // A magic shield is a circumstance bonus too, so it doesn't add to a raised shield: the higher one counts.
      if (ch.spellShield && ch.spellShield.raised) mods.push({ label: ch.spellShield.name + ' (spell)', value: ch.spellShield.ac, type: 'circumstance' });
      const s = stackMods(mods);
      ch.ac = { total: 10 + dex + rankBonus(rank, L) + s.total, rank, dex, dexCap: armor ? dexCap : null, mods: s.used, notes, category: cat };
    }
    // Better (or worse) results on a save: Juggernaut, Evasion, Dogged Will ("a success becomes a critical success").
    const DEG = { criticalSuccess: 'critical success', success: 'success', failure: 'failure', criticalFailure: 'critical failure' };
    const ORDER = ['criticalFailure', 'failure', 'success', 'criticalSuccess'];
    const degreeNotes = (selectors) => {
      const out = [];
      const o = new Set([...ch.options, ...(ch.stateOptions || [])]);
      for (const { r, inst } of ch.rules) {
        if (r.key !== 'AdjustDegreeOfSuccess' || !selectors.includes(r.selector)) continue;
        const pred = this._subst(r.predicate || [], ch, inst);
        const known = !pred.length || test(pred, o);
        const parts = Object.entries(r.adjustment || {}).map(([from, how]) => {
          const i = ORDER.indexOf(from);
          const to = how === 'one-degree-better' ? ORDER[Math.min(3, i + 1)] : how === 'one-degree-worse' ? ORDER[Math.max(0, i - 1)]
            : how === 'two-degrees-better' ? ORDER[Math.min(3, i + 2)] : ({ 'to-critical-success': 'criticalSuccess', 'to-success': 'success', 'to-failure': 'failure', 'to-critical-failure': 'criticalFailure' })[how];
          return DEG[from] && DEG[to] ? `${DEG[from][0].toUpperCase() + DEG[from].slice(1)} → ${DEG[to]}` : null;
        }).filter(Boolean);
        if (parts.length) out.push({ label: inst.rec.name, text: parts.join('; '), conditional: !known });
      }
      return out;
    };
    ch.saves = {};
    for (const [save, attr] of Object.entries(SAVES)) {
      const { mods, notes } = statMods(save, attr, ['saving-throw']);
      if (save === 'reflex' && armor && (armor.rec.traits || []).includes('bulwark')) {
        // Bulwark: +3 instead of Dexterity against damaging effects. Mighty Bulwark: +4, on every Reflex save. Guardian
        // Mastery: the armor's item bonus to AC (and 1 more for bulwark) against damaging effects.
        for (const list of [mods, notes]) for (let i = list.length - 1; i >= 0; i--) if (list[i].slug === 'bulwark' || list[i].slug === 'guardian-mastery') list.splice(i, 1);
        const has = (f) => ch.items.some((i) => i.rec.slug === f);
        let now = A.dex;
        if (has('mighty-bulwark') && now < 4) { mods.push({ label: 'Bulwark (instead of Dexterity)', value: 4 - now, type: 'untyped', source: 'Mighty Bulwark' }); now = 4; }
        const gm = has('guardian-mastery');
        const dmg = gm ? (armor.rec.ac || 0) + (armor.potency || armor.rec.runes?.potency || 0) + 1 : 3;
        if (dmg > now) situational('reflex', mods, notes, { label: `${gm ? 'Guardian Mastery' : 'Bulwark'} against damaging effects, instead of Dexterity`, value: dmg - now, type: 'untyped', source: gm ? 'Guardian Mastery' : armor.rec.name, text: 'against damaging effects', pred: ['damaging-effect'] });
      }
      const res = armor ? (armor.resilient || armor.rec.runes?.resilient || 0) : 0;
      if (res) mods.push({ label: armor.resilientLabel || 'Resilient rune', value: res, type: 'item' });
      const s = stackMods(mods);
      ch.saves[save] = { total: A[attr] + rankBonus(R.saves[save], L) + s.total, rank: R.saves[save], attr, mods: s.used, notes, degree: degreeNotes([save, 'saving-throw']) };
    }
    // Perception & initiative
    {
      const { mods, notes } = statMods('perception', 'wis');
      const s = stackMods(mods);
      ch.perception = { total: A.wis + rankBonus(R.perception, L) + s.total, rank: R.perception, mods: s.used, notes, degree: degreeNotes(['perception']) };
      const ini = this._mods(ch, ['initiative'], state);
      const si = stackMods([...mods, ...ini.mods]);
      ch.initiative = { total: A.wis + rankBonus(R.perception, L) + si.total, notes: ini.notes };
    }
    // Skills
    const checkPen = armor && !armorStrOk ? (armor.rec.checkPen || 0) : 0;
    ch.skills = {};
    // House rules: a skill can use another attribute when the GM allows it (build.skillAttrs, e.g. {medicine: 'int'}).
    const altAttr = (ch.build && ch.build.skillAttrs) || {};
    for (const d of ch.skillDowns || []) if (R.skills[d.skill] !== undefined) R.skills[d.skill] = 0;
    for (const [skill, defaultAttr] of Object.entries(ch.skillTable)) {
      const attr = ATTRS.includes(altAttr[skill]) ? altAttr[skill] : defaultAttr;
      // Foundry's skill selectors: the skill, "<attribute>-skill-check" (Hydra Mutagen: Int and Wis skills), "skill-check", "check".
      const { mods, notes } = statMods(skill, attr, ['skill-check', `${attr}-skill-check`, 'check']);
      // Noisy armor (chain mail, Metal Carapace): the penalty applies to Stealth even with enough Strength.
      if (!checkPen && skill === 'stealth' && armor?.rec.checkPen && (armor.rec.traits || []).includes('noisy')) mods.push({ label: 'Armor check penalty (noisy)', value: armor.rec.checkPen, type: 'untyped' });
      if (checkPen && (attr === 'str' || attr === 'dex') && !((armor.rec.traits || []).includes('flexible') && (skill === 'acrobatics' || skill === 'athletics'))) mods.push({ label: 'Armor check penalty', value: checkPen, type: 'untyped' });
      const s = profAdjust(stackMods(mods), rankBonus(R.skills[skill], L));
      ch.skills[skill] = { total: A[attr] + rankBonus(R.skills[skill], L) + s.total, rank: R.skills[skill], attr, defaultAttr, mods: s.used, notes, source: ch.skillSources[skill] };
    }
    // Chirurgeon: use your Crafting proficiency for anything that needs a Medicine rank, and your Crafting modifier
    // for Medicine checks (when that's better).
    if (ch.items.some((i) => i.rec.slug === 'chirurgeon') && ch.skills.medicine && ch.skills.crafting) {
      const med = ch.skills.medicine, cAttr = ch.skills.crafting.attr;
      const { mods, notes } = statMods('medicine', cAttr, ['skill-check', `${cAttr}-skill-check`, 'check']);
      if (checkPen && (cAttr === 'str' || cAttr === 'dex')) mods.push({ label: 'Armor check penalty', value: checkPen, type: 'untyped' });
      const s = profAdjust(stackMods(mods), rankBonus(R.skills.crafting, L));
      const total = A[cAttr] + rankBonus(R.skills.crafting, L) + s.total;
      const reqRank = Math.max(R.skills.medicine || 0, R.skills.crafting || 0);
      if (total > med.total) ch.skills.medicine = { ...med, total, rank: R.skills.crafting, attr: cAttr, defaultAttr: cAttr, mods: s.used, notes, via: 'Crafting (Chirurgeon)', reqRank };
      else med.reqRank = reqRank;
    }
    ch.lores = {};
    for (const [name, rank] of Object.entries(R.lores)) {
      const { mods } = statMods('lore', 'int', ['skill-check', 'lore-skill-check', 'int-skill-check', 'check', sluggify(name)]);
      const s = profAdjust(stackMods(mods), rankBonus(rank, L));
      ch.lores[name] = { total: A.int + rankBonus(rank, L) + s.total, rank, mods: s.used };
    }
    // Class DC
    if (ch.class) {
      const ka = ch.keyAttr || 'str';
      const { mods } = statMods('class', ka, [ch.class.slug, 'class-dc']);
      const s = stackMods(mods);
      ch.classDC = { total: 10 + A[ka] + rankBonus(R.classDC, L) + s.total, rank: R.classDC, attr: ka };
    }
    // Archetypes' class DCs (fighter, rogue, alchemist…): the attribute the dedication names, else the class's key one.
    ch.otherClassDCs = Object.entries(R.otherDCs || {}).filter(([k, o]) => o.rank > 0 && k !== ch.class?.slug).map(([k, o]) => {
      const crec = this.db.listAll('classes').find((c) => c.slug === k);
      const keys = [].concat(crec?.keyAttr || crec?.keyAbility || []).filter((a) => ATTRS.includes(a));
      const attr = o.attr || (keys.length ? keys.reduce((b, a) => (A[a] > A[b] ? a : b)) : 'str');
      const { mods } = statMods('class', attr, [k, 'class-dc']);
      const st = stackMods(mods);
      return { slug: k, name: crec?.name || titleCase(k), rank: o.rank, attr, total: 10 + A[attr] + rankBonus(o.rank, L) + st.total };
    });
    // Speed
    {
      const { mods, notes } = statMods('land-speed', null, ['speed', 'all-speeds']);
      let pen = armor ? (armor.rec.speedPen || 0) : 0;
      if (armor && armorStrOk && pen) pen = armor.rec.noSpeedPenIfStrong ? 0 : Math.min(0, pen + 5);
      if (pen) mods.push({ label: 'Armor', value: pen, type: 'untyped' });
      const s = stackMods(mods);
      const bonus = s.total;
      ch.speed = { total: Math.max(5, (ch.ancestry?.speed || 25) + bonus), mods: s.used, notes, other: [] };
      const lands = [];
      // A Speed "equal to your land Speed" gets the bonuses to all your Speeds (and the armor penalty) once, not twice.
      const typeMods = (type) => {
        const m = this._mods(ch, [type + '-speed', 'all-speeds', 'speed'], state).mods;
        if (pen) m.push({ label: 'Armor', value: pen, type: 'untyped' });
        return m;
      };
      const landFor = (type) => { const shared = new Set(typeMods(type).map((m) => m.label)); return Math.max(5, ch.speed.total - s.used.filter((m) => shared.has(m.label)).reduce((n, m) => n + m.value, 0)); };
      for (const { r, inst } of ch.rules.filter((x) => x.r.key === 'BaseSpeed')) {
        // Raging Athlete climbs and swims only while raging; Defy Gravity flies only while graviton-attuned.
        if (r.predicate && !test(this._subst(r.predicate, ch, inst), new Set([...ch.options, ...(ch.stateOptions || [])]))) continue;
        if (typeof r.value !== 'number' && !/^land/.test(r.selector)) ch.speed.landFor = landFor(String(this._subst(r.selector, ch, inst)).replace(/-speed$/, ''));
        const v = typeof r.value === 'number' ? r.value : this._value(ch, inst, r.value);
        delete ch.speed.landFor;
        // A land Speed (Running Animal's 30 feet, a werewolf's shape) is your Speed itself: the faster one counts, or this one if it's forced.
        if (/^land(-speed)?$/.test(r.selector)) { if (typeof v === 'number' && (v || r.force)) lands.push({ v, force: !!r.force, source: inst.rec.name }); continue; }
        if (r.selector && v) ch.speed.other.push({ type: String(r.selector).replace(/-speed$/, ''), value: v, ...(r.hookClaws ? { hookClaws: r.hookClaws } : {}) });
      }
      if (lands.length) {
        const forced = lands.filter((x) => x.force), best = Math.max(...(forced.length ? forced : lands).map((x) => x.v));
        const base = forced.length ? best : Math.max(ch.ancestry?.speed || 25, best);
        ch.speed.total = base ? Math.max(5, base + bonus) : 0;
      }
      // Hook Claws, with a climb Speed at least as fast already: +5 feet (Commercial), or your land Speed if that's faster (Tactical).
      let climbItem = 0;
      for (const o of ch.speed.other.filter((x) => x.hookClaws)) {
        const had = Math.max(0, ...ch.speed.other.filter((x) => x.type === 'climb' && !x.hookClaws).map((x) => x.value));
        if (had >= o.value) { if (/tactical/.test(o.hookClaws)) o.value = Math.max(had, ch.speed.total - pen); else climbItem = 5; }
        delete o.hookClaws;
      }
      // Other Speeds: keep the best of each type, then add their own modifiers (Constant Levitation: +10 status
      // to the fly Speed while the psyche is unleashed) and the armor penalty, which reduces all Speeds.
      const best = new Map();
      for (const o of ch.speed.other) if (!best.has(o.type) || best.get(o.type).value < o.value) best.set(o.type, o);
      ch.speed.other = [...best.values()].map((o) => {
        const m = typeMods(o.type);
        if (climbItem && o.type === 'climb') m.push({ label: 'Hook Claws', value: climbItem, type: 'item' });
        const st = stackMods(m);
        return st.total ? { ...o, base: o.value, value: Math.max(5, o.value + st.total), mods: st.used } : o;
      });
    }
    // Senses
    const senses = [];
    if (ch.ancestry?.vision && ch.ancestry.vision !== 'normal') senses.push({ type: ch.ancestry.vision, source: ch.ancestry.name });
    // Live state (raging, switches) counts too: Acute Vision's darkvision, raging resistance, Animal instinct attacks.
    const live = new Set([...ch.options, ...(ch.stateOptions || [])]);
    ch.liveOptions = live;
    for (const { r, inst } of ch.rules.filter((x) => x.r.key === 'Sense')) {
      if (r.predicate && !test(this._subst(r.predicate, ch, inst), live)) continue;
      senses.push({ type: r.selector, acuity: r.acuity, range: r.range, source: inst.rec.name });
    }
    senses.push(...ch.senses);
    // darkvision replaces low-light vision
    const types = new Set(senses.map((s) => s.type));
    ch.senses = senses.filter((s, i) => !(s.type === 'low-light-vision' && types.has('darkvision')) && senses.findIndex((x) => x.type === s.type) === i);
    // Size and reach: the ancestry's, then heritages and feats that change it (Automaton: pick Medium or Small).
    {
      const norm = (v) => ({ tiny: 'tiny', sm: 'sm', small: 'sm', med: 'med', medium: 'med', lg: 'lg', large: 'lg', huge: 'huge', grg: 'grg', gargantuan: 'grg' })[String(v || '').toLowerCase()] || null;
      let size = norm(ch.ancestry?.size) || 'med', reach = ch.ancestry?.reach || 5, from = ch.ancestry?.name || null;
      for (const { r, inst } of ch.rules.filter((x) => x.r.key === 'CreatureSize')) {
        if (r.predicate && !test(this._subst(r.predicate, ch, inst), live)) continue;
        const raw = this._subst(r.value, ch, inst);
        const SIZES = ['tiny', 'sm', 'med', 'lg', 'huge', 'grg'];
        // A number grows or shrinks you that many sizes (Applereed Mutagen: one size larger).
        const v = typeof raw === 'number' ? SIZES[Math.max(0, Math.min(5, SIZES.indexOf(size) + raw))] : norm(raw);
        if (!v) continue;
        size = v; from = inst.rec.name;
        const rr = r.reach || {};
        if (rr.override != null) reach = Number(rr.override) || reach;
        if (rr.upgrade != null) reach = Math.max(reach, Number(rr.upgrade) || 0);
        if (rr.add) reach += Number(rr.add) || 0;
      }
      // Longer arms (Bendy-Arm Mutagen: +5 feet of reach).
      for (const { r, inst } of ch.rules.filter((x) => x.r.key === 'ActiveEffectLike' && x.r.path === 'system.attributes.reach.base')) {
        if (r.predicate && !test(this._subst(r.predicate, ch, inst), ch.options)) continue;
        const n = Number(this._value(ch, inst, r.value)) || 0;
        if (r.mode === 'add') reach += n; else if (r.mode === 'upgrade') reach = Math.max(reach, n); else if (r.mode === 'override') reach = n;
      }
      ch.size = size; ch.sizeFrom = from; ch.reach = reach;
      ch.sizeLabel = { tiny: 'Tiny', sm: 'Small', med: 'Medium', lg: 'Large', huge: 'Huge', grg: 'Gargantuan' }[size];
      ch.options.add('self:size:' + ({ sm: 'small', med: 'medium', lg: 'large', grg: 'gargantuan' }[size] || size));
    }
    // Resistances etc.
    const defRules = ch.rules.filter((x) => ['Resistance', 'Weakness', 'Immunity'].includes(x.r.key))
      .filter((x) => !x.r.predicate || test(this._subst(x.r.predicate, ch, x.inst), live));
    // Rules that take one away ("any immunity or resistance you have to fire is suppressed").
    const gone = defRules.filter((x) => x.r.mode === 'remove').flatMap((x) => [].concat(x.r.type || []).map((t) => x.r.key + '|' + t));
    ch.suppressed = [...new Set(gone.map((g) => g.split('|')[1]))];
    ch.defensesList = defRules.filter((x) => x.r.mode !== 'remove')
      .map((x) => {
        // Types still waiting on a choice ("{item|…dragon.damageType}") are left out until it's made.
        let types = [].concat(this._subst(x.r.type || [], ch, x.inst)).filter((t) => typeof t === 'string' && !t.includes('{'));
        if (types.includes('custom')) {
          let label = this._subst(x.r.label || '', ch, x.inst);
          if (!label || /^PF2E\.|\{/.test(label)) {
            // Superstition: "divine and primal spells", from the choice the label stands for.
            const tr = (JSON.stringify(this._subst(x.r.definition || [], ch, x.inst)).match(/item:trait:([a-z-]+)/g) || []).map((t) => t.slice(11));
            label = tr.length ? `${tr.join(' and ')} ${JSON.stringify(x.r.definition || []).includes('item:type:spell') ? 'spells' : ''}`.trim() : '';
          }
          types = types.map((t) => (t === 'custom' ? label : t)).filter(Boolean);
        }
        // Exceptions: "except adamantine", "except force, vitality, ghost touch"; a custom one by its label.
        const except = [].concat(x.r.exceptions || []).map((e) => (typeof e === 'string' ? e : /NonWeapons$/.test(e?.label || '') ? 'non-weapons' : /^PF2E\./.test(e?.label || '') ? '' : e?.label || ''))
          .filter((e) => e && !String(e).includes('{')).map((e) => String(e).replace(/-/g, ' '));
        return types.length ? { kind: x.r.key, type: types.join(', '), value: x.r.value != null ? this._value(ch, x.inst, x.r.value) : null, source: x.inst.rec.name, except } : null;
      }).filter(Boolean)
      // The same resistance (or weakness) twice doesn't stack: only the highest counts (Mental Buffer: half your
      // level, or your level while your psyche is unleashed).
      // Armor in Earth grants its armor specialization effect: plate, resistance to slashing of 1 + its potency.
      .concat(armor?.kinetic && armor.rec.slug === 'kinetic-armor-in-earth' ? [{ kind: 'Resistance', type: 'slashing', value: 1 + (armor.potency || 0), source: 'Armor in Earth (plate specialization)', except: [] }] : [])
      // An inventor's own suit grants its armor specialization effect from 11th level: composite, resistance to piercing.
      .concat(armor?.innovation && ch.class?.slug === 'inventor' && ch.items.some((i) => i.rec.slug === 'medium-armor-expertise')
        ? [{ kind: 'Resistance', type: 'piercing', value: (armor.rec.cat === 'heavy' ? 2 : 1) + (armor.potency || 0), source: `${armor.rec.name} (composite specialization)`, except: [] }] : [])
      .map((d) => (gone.length ? { ...d, type: d.type.split(', ').filter((t) => !gone.includes(d.kind + '|' + t)).join(', ') } : d)).filter((d) => d.type)
      .filter((d, i, all) => !all.some((o, j) => j !== i && o.kind === d.kind && o.type === d.type && ((Number(o.value) || 0) > (Number(d.value) || 0) || ((Number(o.value) || 0) === (Number(d.value) || 0) && j < i))));
    // Languages
    // Languages from feats, heritages and gear (Voice of Elements: Sussuran for air, Talican for metal).
    for (const { r, inst } of ch.rules) {
      if (r.key !== 'ActiveEffectLike' || r.path !== 'system.build.languages.granted' || r.mode !== 'add' || !r.value) continue;
      if (r.predicate && !test(this._subst(r.predicate, ch, inst), live)) continue;
      const l = String(this._subst(r.value.slug ?? r.value, ch, inst));
      if (/^[\w-]+$/.test(l) && !ch.grantedLanguages.includes(l)) ch.grantedLanguages.push(l);
    }
    const langs = new Set([...(ch.ancestry?.languages || []), ...ch.grantedLanguages]);
    ch.languageSlots = (ch.ancestry?.addLanguageCount || 0) + Math.max(0, A.int);
    ch.languages = [...langs, ...(ch.build.languages || []).slice(0, ch.languageSlots).filter((l) => l && !langs.has(l))];
    // Strikes
    ch.strikes = [...this._blasts(ch, state), ...this._strikes(ch, inv, state, statMods)];
    ch.mortar = ch.items.some((i) => i.rec.slug === 'light-mortar-innovation') ? lightMortar(ch) : null;
    // Spellcasting
    ch.spellcasting = this._spellcasting(ch, statMods);
    // Crafting
    const seenCraft = new Set();
    ch.crafting = ch.rules.filter((x) => x.r.key === 'CraftingAbility' && Array.isArray(x.r.craftableItems) && x.r.craftableItems.length)
      .filter((x) => { const k = x.r.slug || x.inst.rec.slug; if (seenCraft.has(k)) return false; seenCraft.add(k); return true; })
      .map(({ r, inst }) => ({
      label: r.label || inst.rec.name, slug: r.slug, daily: !!r.isDailyPrep,
      max: r.maxSlots != null ? this._value(ch, inst, String(r.maxSlots).replace('@actor.system.abilities', '@actor.abilities')) : null,
      filter: r.craftableItems, source: inst.rec.name,
      // Made several at a time for one of the day's items (Munitions Crafter: ammunition and black powder by fours).
      ...(r.batchSizes?.other ? { batch: r.batchSizes.other.map((b) => ({ filter: b.definition, n: b.quantity })) } : {}),
    }));
    // Feats that raise a crafting entry's daily items (Efficient Alchemy: 6 + Int, Advanced Efficient Alchemy: 8/10 + Int).
    for (const c of ch.crafting) {
      if (c.max == null || !c.slug) continue;
      const path = `system.crafting.entries.${camelCase(c.slug)}.maxSlots`;
      for (const { r, inst } of ch.rules) {
        if (r.key !== 'ActiveEffectLike' || r.path !== path) continue;
        if (r.predicate && !test(this._subst(r.predicate, ch, inst), ch.options)) continue;
        const v = this._value(ch, inst, String(r.value).replace(/@actor\.system\.abilities/g, '@actor.abilities'));
        if (typeof v !== 'number' || Number.isNaN(v)) continue;
        if (r.mode === 'upgrade') c.max = Math.max(c.max, v); else if (r.mode === 'add') c.max += v; else if (r.mode === 'override') c.max = v;
      }
    }
    // Bulk
    let bulk = 0;
    for (const it of inv) bulk += (Number(it.rec.bulk) || 0) * (it.qty || 1) / (it.rec.per > 1 ? it.rec.per : 1);
    // Walking Armory (when you're strong enough for it already) and Solar Rampart: worn armor is 1 Bulk lighter, minimum 1.
    if (armor && !armor.kinetic) {
      const ab = Number(armor.rec.bulk) || 0;
      const less = (walking && A.str >= (armor.rec.str || 0) ? 1 : 0) + (ab >= 2 && ch.items.some((i) => i.rec.slug === 'solar-rampart') ? 1 : 0);
      if (ab > 1) bulk -= Math.min(less, ab - 1);
    }
    if (armor?.kinetic) bulk += Number(armor.rec.bulk) || 0; // impulse armor you're wearing
    // More Bulk before you're encumbered, or in all (a Load Lifter upgrade, Hefty Hauler).
    let encAdd = 0, maxAdd = 0;
    for (const { r, inst } of ch.rules) {
      if (r.key !== 'ActiveEffectLike' || r.mode !== 'add' || !/^inventory\.bulk\.(encumberedAfterAddend|maxAddend)$/.test(r.path || '')) continue;
      if (r.predicate && !test(this._subst(r.predicate, ch, inst), ch.options)) continue;
      const v = Number(this._value(ch, inst, r.value));
      if (!Number.isFinite(v)) continue;
      if (/encumbered/.test(r.path)) encAdd += v; else maxAdd += v;
    }
    ch.bulk = { total: Math.round(bulk * 10) / 10, encumbered: 5 + A.str + encAdd, max: 10 + A.str + maxAdd };
    // Items for display
    ch.features = ch.items.filter((i) => i.pack === 'classfeatures' || i.pack === 'ancestryfeatures');
    ch.actions = ch.items.filter((i) => i.pack === 'actions');
    // Metal Carapace's rusty shield: you can Shield Block with it even without the feat.
    if (ch.shield?.kinetic && !ch.items.some((i) => i.rec?.slug === 'shield-block')) {
      const sb = this.db.get('@feats/shield-block');
      if (sb) ch.actions.push({ rec: sb, source: 'Metal Carapace', pack: 'feats' });
    }
    ch.itemActions = this._itemActions(ch);
    ch.pending = ch.choices.filter((c) => c.value === null && !c.key.startsWith('effect:'));
    ch.ownedSlugs = ownedSlugsOf(ch.items);
    ch.ownedNames = new Set(ch.items.map((i) => i.rec.name.toLowerCase()));
    // Duplicate feats and untrained armor
    const featCount = new Map();
    for (const f of ch.feats) featCount.set(f.rec.slug, (featCount.get(f.rec.slug) || 0) + 1);
    for (const [slug, n] of featCount) {
      const rec = db.get('@feats/' + slug);
      if (rec && n > (rec.max ?? 1)) ch.warnings.push(`${rec.name} is taken ${n} times (allowed ${rec.max ?? 1})`);
    }
    if (armor && !armor.kinetic && !(R.defenses[armor.innovation && armor.rec.cat === 'heavy' ? 'medium' : armor.rec.cat] > 0)) ch.warnings.push(`Not trained in ${armor.rec.cat} armor — no proficiency bonus to AC while wearing ${armor.rec.name}`);
    // Dedications taken too soon after the last one (an import, or one picked before an earlier level was filled in).
    const inBuild = Object.fromEntries(Object.entries(ch.build.feats || {}).filter(([id]) => Number(id.split('-').pop()) <= L));
    ch.dedicationProblems = this._dedicationIssues(inBuild).map((i) => ({ ...i, text: `${i.name} (level ${i.level}): take two more ${i.prevName} feats first — you have ${i.have}` }));
    for (const p of ch.dedicationProblems) ch.warnings.push(p.text);
    ch.prereqProblems = [];
    if (!ch.build.options?.ignorePrereqs) {
      for (const f of ch.feats.filter((f) => f.slot)) {
        let res = checkAll(f.rec.prereq, ch, db, f.rec);
        const art = this._artifactArch(f.rec);
        if (art && !(ch.build.inventory || []).some((it) => it.ref === art.ref)) res = { ...res, ok: false, results: [{ text: `The ${art.name} invested`, ok: false }, ...res.results] };
        const myth = mythicProblem(f.rec, f.slot, ch.build, inBuild, db);
        if (myth) res = { ...res, ok: false, results: [{ text: myth, ok: false }, ...res.results] };
        if (!res.ok) ch.prereqProblems.push({ feat: f.rec.name, slot: f.slot, results: res.results });
      }
    }
  }

  /** The conditions with the ones they bring along added (from the conditions' GrantItem rules), each added one marked
   * via: the condition it came from. One the character already has keeps its own value. */
  _expandConditions(conditions) {
    const out = conditions.map((c) => ({ ...c }));
    const grants = (slug) => {
      const rec = this.db.has('conditions') ? this.db.get('@conditions/' + slug) : null;
      if (!rec) return IMPLIED_CONDITIONS[slug] || [];
      return (rec.rules || []).filter((r) => r.key === 'GrantItem' && typeof r.uuid === 'string' && r.uuid.startsWith('@conditions/')).map((r) => r.uuid.slice(12));
    };
    const walk = (slug, via, depth) => {
      if (depth > 4) return;
      for (const g of grants(slug)) {
        if (out.some((c) => c.slug === g)) continue;
        out.push({ slug: g, value: 1, via });
        walk(g, via, depth + 1);
      }
    };
    for (const c of conditions) walk(c.slug, c.slug, 0);
    return out;
  }

  /** Conditions a feature or feat gives you because of another one you have (the oracle's curses). */
  _cursedWith(ch, conditions, state) {
    const rules = ch.items.flatMap((inst) => (inst.rec.rules || []).map((r) => ({ r, inst }))).filter(({ r, inst }) => r.key === 'GrantItem' && typeof r.uuid === 'string' && r.uuid.startsWith('@conditions/') && inst.pack !== 'conditions'
      && JSON.stringify(r.predicate || '').includes('"self:condition:'));
    if (!rules.length) return [];
    const opts = new Set(ch.options);
    for (const c of conditions) { opts.add('self:condition:' + c.slug); opts.add(`self:condition:${c.slug}:${Number(c.value) || 1}`); }
    for (const [o, on] of Object.entries(state.toggles || {})) if (on) opts.add(o);
    return rules.filter(({ r, inst }) => test(this._subst(r.predicate, ch, inst), opts)).map(({ r, inst }) => {
      const alt = (p) => (r.alterations || []).find((a) => a.property === p)?.value;
      const m = String(alt('badge-value') ?? '').match(/^@actor\.conditions\.([\w-]+)\.value$/), pd = alt('persistent-damage');
      const slug = r.uuid.slice(12), via = (JSON.stringify(r.predicate).match(/"self:condition:([a-z-]+)/) || [])[1];
      const value = m ? Number(conditions.find((c) => c.slug === m[1])?.value) || 1 : Number(alt('badge-value')) || 1;
      return { slug, value, via, ...(pd ? { note: `${pd.formula} persistent ${pd.damageType}` } : {}) };
    });
  }

  /** An oracle's curse: how far it can go (2; a full oracle 3 at 11th and 4 at 17th) and how far it is. */
  _curse(ch, conditions) {
    const it = ch.items.find((i) => i.pack === 'classfeatures' && i.rec.slug.startsWith('curse-of-'));
    if (!it) return null;
    const has = (s) => ch.items.some((i) => i.rec.slug === s);
    return { name: it.rec.name, slug: it.rec.slug, max: has('extreme-curse') ? 4 : has('major-curse') ? 3 : 2, value: Number(conditions.find((c) => c.slug === 'cursebound')?.value) || 0 };
  }

  _conditionMods(conditions, opts = {}) {
    conditions = conditions.some((c) => c.via) ? conditions : this._expandConditions(conditions);
    const v = (slug) => conditions.find((c) => c.slug === slug)?.value || (conditions.some((c) => c.slug === slug) ? 1 : 0);
    // "Off-guard (from Paralyzed)": where a condition came from, when another one brought it.
    const named = (slug, name) => { const c = conditions.find((x) => x.slug === slug); return c && c.via ? `${name} (from ${titleCase(c.via)})` : name; };
    const frightened = v('frightened'), sickened = v('sickened'), clumsy = v('clumsy'), enfeebled = v('enfeebled'),
      drained = v('drained'), stupefied = v('stupefied'), offGuard = v('off-guard'), fatigued = v('fatigued'), prone = v('prone'), encumbered = v('encumbered'),
      unconscious = v('unconscious'), blinded = v('blinded'), fascinated = v('fascinated');
    return (stat, attr, sel = []) => {
      // Speed: only encumbered changes it (−10 feet); the other conditions don't touch Speed.
      if (stat === 'land-speed') return encumbered ? [{ label: 'Encumbered', value: -10, type: 'untyped' }] : [];
      const m = [];
      const status = Math.max(frightened, sickened);
      if (status) m.push({ label: frightened >= sickened ? 'Frightened' : 'Sickened', value: -status, type: 'status' });
      if (clumsy && attr === 'dex' && !(stat === 'ac' && opts.sureFooted)) m.push({ label: named('clumsy', 'Clumsy'), value: -clumsy, type: 'status' });
      if (enfeebled && attr === 'str') m.push({ label: 'Enfeebled', value: -enfeebled, type: 'status' });
      if (drained && attr === 'con') m.push({ label: 'Drained', value: -drained, type: 'status' });
      if (stupefied && ['int', 'wis', 'cha'].includes(attr)) m.push({ label: 'Stupefied', value: -stupefied, type: 'status' });
      if (offGuard && stat === 'ac') m.push({ label: named('off-guard', 'Off-guard'), value: -2, type: 'circumstance' });
      if (fatigued && (stat === 'ac' || stat in SAVES)) m.push({ label: 'Fatigued', value: -1, type: 'status' });
      if (prone && stat === 'attack') m.push({ label: named('prone', 'Prone'), value: -2, type: 'circumstance' });
      // Unconscious: −4 status to AC, Perception and Reflex. Blinded: −4 status to Perception. Fascinated: −2 status to
      // Perception and skill checks.
      if (unconscious && (stat === 'ac' || stat === 'perception' || stat === 'reflex')) m.push({ label: named('unconscious', 'Unconscious'), value: -4, type: 'status' });
      if (blinded && stat === 'perception') m.push({ label: named('blinded', 'Blinded'), value: -4, type: 'status' });
      if (fascinated && (stat === 'perception' || sel.includes('skill-check'))) m.push({ label: 'Fascinated', value: -2, type: 'status' });
      return m;
    };
  }

  /** Elemental Blasts: an impulse attack (class DC proficiency + Constitution) with each kinetic element. */
  _blasts(ch, state) {
    const A = ch.attrs, L = ch.level, has = (f) => ch.items.some((i) => i.rec.slug === f);
    const els = Object.keys(BLASTS).filter((el) => ch.options.has('kinetic-gate:' + el));
    if (!els.length) return [];
    const own = ch.class?.slug === 'kineticist';
    const rank = own ? ch.ranks.classDC : Math.max(1, ch.ranks.otherDCs?.kineticist?.rank || 0);
    // Extra dice at 5th, 9th, 13th and 17th; from the dedication, only with Improved Elemental Blast.
    const dice = own ? 1 + Math.floor((L - 1) / 4) : 1 + ch.items.filter((i) => i.rec.slug === 'improved-elemental-blast').length;
    const signed = (n) => (n ? (n > 0 ? '+' : '') + n : '');
    return els.map((el) => {
      const b = BLASTS[el];
      const types = [...b.types, ...(has('versatile-blasts') ? [b.extra] : [])];
      const opts = new Set(['item:trait:' + el, 'item:trait:impulse', 'item:trait:kineticist', 'item:elemental-blast', 'action:elemental-blast']);
      const am = this._mods(ch, ['impulse-attack-roll', 'attack-roll', 'attack', 'con-attack', 'con-based'], state, opts);
      const s = profAdjust(stackMods([...am.mods, ...this._conditionMods(ch.condAll || [])('attack', 'con')]), rankBonus(rank, L));
      const attack = A.con + rankBonus(rank, L) + s.total;
      const itemBonus = Math.max(0, ...s.used.filter((m) => m.type === 'item').map((m) => m.value));
      const dSel = ['elemental-blast-damage', 'impulse-damage', 'damage'];
      const dm = this._mods(ch, dSel, state, opts).mods.filter((m) => !m.critical && !m.category);
      const flat = (con, str) => stackMods([...dm, ...(con && A.con > 0 ? [{ label: 'Constitution', value: A.con, type: 'status' }] : [])]).total + (str ? A.str : 0);
      let n = dice; const extra = [], notes = [];
      const oAll = new Set([...ch.options, ...(ch.stateOptions || []), ...opts]);
      for (const { r, inst } of [...ch.rules, ...(ch.effectRules || [])]) {
        if (r.key !== 'DamageDice' || r.critical === true || ![].concat(r.selector || []).some((x) => dSel.includes(x))) continue;
        if (r.predicate && !test(this._subst(r.predicate, ch, inst), oAll)) continue;
        if (r.dieSize) extra.push(` + ${r.diceNumber || 1}${r.dieSize} ${r.damageType || b.types[0]}`); else n += Number(r.diceNumber) || 0;
      }
      const dmg = (con, str, ty = '') => `${n}${b.die}${signed(flat(con, str))}${ty}${extra.join('')}`;
      notes.push({ label: 'Melee', text: `${dmg(false, true)} (adds Strength).` });
      notes.push({ label: 'With 2 actions', text: `${dmg(true, false)} ranged, ${dmg(true, true)} melee (adds Constitution).` });
      if (ch.options.has(`junction:${el}:critical`)) notes.push({ label: 'Critical blast', text: b.crit(n, itemBonus).replace(/^[a-z]/, (x) => x.toUpperCase()), crit: true });
      return {
        name: `Elemental Blast (${titleCase(el)})`, rec: { slug: 'elemental-blast', name: 'Elemental Blast', _pack: 'actions', cat: 'impulse' }, item: null, source: 'Kinetic Gate', attack, rank, attr: 'con',
        traits: [el, 'impulse', 'attack', 'primal'], ranged: true, blast: el, map: [attack - 5, attack - 10], area: null,
        damage: dmg(false, false, ' ' + types.join(' or ')), stratagem: false, extraDice: [], runes: [], runeNotes: notes, material: null,
        persistent: '', splash: 0, range: b.range, mods: s.used, notes: am.notes, dmgNotes: [], dmgParts: [],
      };
    });
  }

  _strikes(ch, inv, state, statMods) {
    const stepDie = (d, n) => { const D = ['d4', 'd6', 'd8', 'd10', 'd12'], i = D.indexOf(d); return i < 0 ? d || '' : D[Math.min(4, i + n)]; };
    const L = ch.level, A = ch.attrs, R = ch.ranks;
    const feats = ch.ownedSlugs || ownedSlugsOf(ch.items);
    const spec = feats.has('greater-weapon-specialization') || feats.has('greater-weapon-specialization-barbarian') ? [0, 0, 4, 6, 8]
      : (feats.has('weapon-specialization') || feats.has('psychic-weapon-specialization')) ? [0, 0, 2, 3, 4] : [0, 0, 0, 0, 0];
    const weapons = [];
    // Dual-Form Weapon: the innovation's other shape too, with its own modifications and the same runes.
    const forms = inv.filter((x) => x.secondForm && x.equipped).map((x) => ({ ...x, rec: { ...x.secondForm, name: x.secondForm.name + ' (second form)' } }));
    for (const it of [...inv, ...forms]) {
      if (!(it.rec.type === 'weapon' && (it.equipped || (it.rec.traits || []).includes('bomb'))) || isHandwraps(it.rec)) continue;
      const m = it.rec.melee;
      if (!m) { weapons.push({ rec: it.staff?.name ? { ...it.rec, name: it.staff.name } : it.rec, item: it }); continue; }
      // A combination weapon (Piercing Wind, Axe Musket…): its melee half has its own damage die and type, group and
      // traits; runes and potency are shared. Melee first, so Double Slice picks it.
      const th = (m.traits || []).find((t) => /^thrown-\d+$/.test(t));
      weapons.push({ rec: { ...it.rec, name: it.rec.name + ' (melee)', group: m.group || it.rec.group, traits: [...new Set(['combination', ...(m.traits || [])])],
        damage: { dice: it.rec.damage?.dice || 1, die: m.die, type: m.type || it.rec.damage?.type }, range: th ? Number(th.split('-')[1]) : null, reload: null, melee: null, ...(m.innovNotes ? { innovNotes: m.innovNotes } : {}), rangedUse: { group: it.rec.group, traits: ['combination', ...(it.rec.traits || [])] } }, item: it });
      weapons.push({ rec: { ...it.rec, name: it.rec.name + ' (ranged)' }, item: it });
    }
    // Versatile vials thrown as bombs, and bombs made with Advanced Alchemy this morning.
    const al = state.alchemy || {};
    const vials = ch.resources?.versatileVials;
    const vialRec = vials && this.db.get('@equipment/versatile-vial');
    if (vialRec) {
      const il = vials.itemLevel || 1, n = il >= 18 ? 4 : il >= 12 ? 3 : il >= 4 ? 2 : 1;
      const fv = (ch.toggles || []).find((t) => t.option === 'bomber-field-vials' && typeof t.on === 'string');
      // Toxicologist field vials have the poison trait and deal poison damage instead of acid.
      const tox = (ch.ownedSlugs || new Set()).has('toxicologist') || ch.items.some((i) => i.rec.slug === 'toxicologist');
      const vType = fv ? fv.on : tox ? 'poison' : vialRec.damage.type;
      const vTraits = vType !== vialRec.damage.type ? [...(vialRec.traits || []).filter((t) => t !== vialRec.damage.type), vType] : vialRec.traits;
      weapons.push({ rec: { ...vialRec, level: il, damage: { ...vialRec.damage, dice: n, type: vType }, traits: vTraits, splash: n, rules: [] }, source: vials.source,
        item: { potency: n - 1, potencyLabel: 'Vial item bonus', left: Math.max(0, vials.max - (Number(al.vialsUsed) || 0)) } });
    }
    const infusedLeft = new Map();
    for (const arr of Object.values(al.prep || {})) for (const x of Array.isArray(arr) ? arr : []) if (x && x.ref && !x.used) infusedLeft.set(x.ref, (infusedLeft.get(x.ref) || 0) + 1);
    for (const [ref, n] of infusedLeft) {
      const rec = this.db.get(ref);
      if (rec && rec.type === 'weapon' && (rec.traits || []).includes('bomb')) weapons.push({ rec, item: { left: n, infused: true }, source: 'Advanced Alchemy' });
    }
    // Every held shield can bash.
    for (const it of inv) if (it.rec.type === 'shield' && it.equipped) weapons.push({ rec: { name: `Shield Bash (${it.rec.name})`, slug: 'shield-bash', base: 'shield-bash', cat: 'martial', group: 'shield', damage: { dice: 1, die: 'd4', type: 'bludgeoning' }, traits: [] } });
    weapons.push({ rec: { name: 'Fist', slug: 'fist', cat: 'unarmed', group: 'brawling', damage: { dice: 1, die: FIST_D6.some((f) => feats.has(f)) ? 'd6' : 'd4', type: feats.has('hand-of-the-lich') ? 'void' : 'bludgeoning' },
      traits: ['agile', 'finesse', ...(FIST_LETHAL.some((f) => feats.has(f)) ? [] : ['nonlethal']), ...(feats.has('spirit-warrior-dedication') ? ['parry'] : []), ...(feats.has('iron-fists') ? ['shove'] : []), 'unarmed'] } });
    // Effects that repeat the attacks the shape switch already gives.
    const again = (slug) => ch.toggles.some((t) => t.option === 'change-shape') && ((slug === 'effect-change-shape-werecreature' && feats.has('werecreature-dedication')) || (slug === 'effect-hybrid-shape-beastkin' && ch.heritage?.slug === 'beastkin'));
    for (const { r, inst } of ch.rules.filter((x) => x.r.key === 'Strike' && !x.r.fist)) { // fist: the fist above, not another attack
      if (again(inst.rec.slug)) continue;
      if (r.predicate && !test(this._subst(r.predicate, ch, inst), ch.liveOptions || ch.options)) continue;
      const base = r.damage?.base || {};
      const open = (v) => typeof v === 'string' && /\{(item|actor)\|/.test(v);
      let label = this._subst(r.label || '', ch, inst);
      // Localisation keys like "PF2E.SpecificRule.Sprite.SpritesSpark.Firefly": keep the last part.
      if (/^PF2E\./.test(label)) label = open(label) ? '' : `${inst.rec.name} (${label.split('.').pop()})`;
      if (open(label)) label = '';
      const dtype = this._subst(base.damageType || 'bludgeoning', ch, inst);
      const name = label || inst.rec.name;
      weapons.push({ rec: { name, srcSlug: inst.rec.slug, slug: r.slug || sluggify(name), cat: r.category || 'unarmed', group: r.group || 'brawling',
        damage: { dice: (typeof base.dice === 'string' ? Number(this._value(ch, inst, base.dice)) : base.dice) || 1, die: base.die || 'd4', type: open(dtype) ? 'untyped (choose it)' : dtype }, tags: r.tags, traits: (this._subst(r.traits || [], ch, inst) || []).filter((t) => !String(t).includes('{')), range: typeof r.range === 'number' ? r.range : (r.range?.increment ?? r.range?.max ?? null) }, source: inst.rec.name,
        ...(r.gear?.potency ? { item: { potency: r.gear.potency, striking: r.gear.striking || 0, potencyLabel: inst.rec.name } } : {}), gearNote: r.gear?.note });
    }
    // Solarian crystals on a manifestation: potency and striking like runes; the others add dice.
    const crystals = (ch.toggles || []).filter((t) => t.crystal && t.on);
    for (const w of weapons) {
      if (!(w.rec.tags || []).some((t) => t === 'solar-weapon' || t === 'solar-flare')) continue;
      const mine = crystals.filter((t) => t.on === w.rec.slug).map((t) => t.crystal);
      const pot = Math.max(0, ...mine.map((c) => Number((/^([123])-weapon-potency/.exec(c) || [])[1]) || 0));
      const str = Math.max(0, ...mine.map((c) => (/^striking/.test(c) ? (/advanced/.test(c) ? 3 : /tactical/.test(c) ? 2 : 1) : 0)));
      if (w.rec.slug === 'solar-flare' && w.rec.range) {
        if (feats.has('distant-flare')) w.rec.range += 15;
        if (feats.has('homing-mote')) w.rec.range *= 3;
      }
      w.item = { potency: pot, striking: str, potencyLabel: 'Potency crystal' };
      w.crystals = mine.filter((c) => /^(gluon|graviton|photon|quasar)/.test(c));
    }
    if (ch.stateOptions.includes('everstand-stance')) {
      const up = { d4: 'd6', d6: 'd8', d8: 'd10', d10: 'd12' };
      for (const w of weapons) if (/^shield-(boss|spikes)$/.test(w.rec.base || w.rec.slug || '') && up[w.rec.damage?.die]) w.rec = { ...w.rec, damage: { ...w.rec.damage, die: up[w.rec.damage.die] } };
    }
    if (ch.ancestry?.slug === 'anadi') {
      for (const w of weapons) {
        if (w.rec.srcSlug === 'fangs' && w.rec.slug === 'fangs') {
          w.rec.tags = [...(w.rec.tags || []), 'anadi-fangs'];
          if (ch.heritage?.slug === 'snaring-anadi') w.rec.traits = [...w.rec.traits, 'grapple', 'trip'];
          if (feats.has('hunters-fangs')) { w.source = 'Hunter\u2019s Fangs'; w.gearNote = CRIT_SPEC; }
        } else if (w.item?.id && w.rec.cat !== 'unarmed' && ch.stateOptions.includes('change-shape:spider')) { w.source = 'Spider shape'; w.gearNote = { text: 'You can\u2019t wield weapons in this shape.' }; }
      }
    }
    // Handwraps: the best pair you have invested, on every unarmed attack.
    {
      const pot = (it) => it.potency ?? it.rec.runes?.potency ?? 0, str = (it) => it.striking ?? it.rec.runes?.striking ?? 0;
      const worn = inv.filter((it) => isHandwraps(it.rec) && it.equipped).sort((a, b) => (pot(b) + str(b)) - (pot(a) + str(a)));
      const wraps = worn.find((it) => it.invested || !(it.rec.traits || []).includes('invested'));
      if (!wraps && worn.length) { const f = weapons.find((w) => w.rec.slug === 'fist'); if (f) f.gearNote = { text: 'Invest them (Equipment tab) to use their bonuses on your unarmed attacks.' }, f.source = worn[0].rec.name; }
      if (wraps) for (const w of weapons) {
        if (w.rec.cat !== 'unarmed' || w.item?.id || (w.rec.tags || []).some((t) => /^solar-/.test(t))) continue;
        const own = w.item || {}, ranged = !!w.rec.range && !(w.rec.traits || []).some((t) => t.startsWith('thrown'));
        // "Two dice instead of one": the most dice of the attack's own (a mutagen's claws) and the runes', not both.
        const dice = Math.max((w.rec.damage?.dice || 1) * (1 + (own.striking || 0)), 1 + str(wraps));
        const mine = (own.potency || 0) > pot(wraps);
        w.rec = { ...w.rec, damage: { ...w.rec.damage, dice: 1 } };
        if (wraps.rec.slug === 'amphisbaena-handwraps' && w.rec.damage.type !== 'piercing') w.rec.traits = [...new Set([...(w.rec.traits || []), 'versatile-p'])];
        w.item = { ...wraps, qty: 1, wraps: true, potency: mine ? own.potency : pot(wraps), striking: dice - 1, potencyLabel: mine ? own.potencyLabel : wraps.potencyLabel || wraps.rec.name,
          runes: (Array.isArray(wraps.runes) ? wraps.runes : (wraps.rec.runes?.property || []).filter(Boolean)).slice(0, runeSlots({ potency: pot(wraps), material: wraps.material })).filter((x) => runeFits(x, w.rec.damage.type, ranged)) };
      }
    }
    // Weapon familiarity and similar: "for proficiency, these weapons count as simple/martial" (MartialProficiency rules).
    const familiar = [];
    for (const { r, inst } of ch.rules.filter((x) => x.r.key === 'MartialProficiency')) {
      if (r.predicate && !test(this._subst(r.predicate, ch, inst), ch.options)) continue;
      const def = this._subst(r.definition || [], ch, inst);
      if (/\{(item|actor)\|/.test(JSON.stringify(def))) continue;
      familiar.push({ def, sameAs: r.sameAs || (typeof r.value === 'string' ? (/^@actor\.system\.proficiencies\.attacks\.([\w-]+)\.rank$/.exec(r.value) || [])[1] : null), value: typeof r.value === 'number' ? r.value : typeof r.value === 'string' ? Number(this._value(ch, inst, r.value)) || 0 : null, slug: r.slug });
    }
    // A class's own weapon group before a feature raises it (a gunslinger's guns at levels 1 to 4): the rank its rule starts at.
    const groupRank = (slug) => Math.max(0, ...familiar.filter((f) => f.slug === slug && !f.sameAs).map((f) => Number(f.value) || 0));
    // ranged: the Strike's own reading (thrown weapons are melee). Mauler Dedication asks for "item:melee" and
    // "item:usage:hands:2" (melee weapons that need two hands), Aristocratic Arms for one-handed weapons and shields.
    const familiarRank = (rec, ranged = false) => {
      if (!familiar.length) return 0;
      const o = new Set([`item:category:${rec.cat}`, `item:slug:${rec.slug}`, ...(rec.traits || []).map((t) => 'item:trait:' + t),
        ranged ? 'item:ranged' : 'item:melee']);
      if (rec.type) o.add('item:type:' + rec.type);
      if (rec.usage) o.add('item:usage:hands:' + (/two-hands/.test(rec.usage) ? 2 : 1));
      if (rec.base) o.add('item:base:' + rec.base);
      if (rec.group) o.add('item:group:' + rec.group);
      for (const t of rec.tags || []) o.add('item:tag:' + t);
      if (gunAsFirearm(rec, ch.build)) o.add('item:group:firearm');
      // The melee half of a combination weapon knows what its ranged half is (Slinger's Precision).
      if (rec.rangedUse) { o.add('item:ranged-usage:group:' + rec.rangedUse.group); for (const t of rec.rangedUse.traits) o.add('item:ranged-usage:trait:' + t); }
      if (!rec.base && rec.slug) o.add('item:base:' + rec.slug);
      let best = 0;
      for (const f of familiar) {
        if (!test(f.def, o)) continue;
        // A group with its own tracked rank uses that (a Striker's martial guns stay trained); others the rule's value.
        best = Math.max(best, f.sameAs ? (R.attacks[f.sameAs] ?? groupRank(f.sameAs)) : f.slug && R.attacks[f.slug] !== undefined ? R.attacks[f.slug] : (f.value || 0));
      }
      return best;
    };
    // Your deity's favored weapon: a cleric's own proficiency with it (flags.favoredWeaponRank), Deadly Simplicity's bigger die.
    const favored = (rec) => !!ch.deity && [rec.slug, rec.base].some((x) => x && (ch.deity.weapons || []).includes(x));
    return weapons.map(({ rec: rec0, item, source, crystals: cryst, gearNote }) => {
      const rec = rec0;
      const traits = rec.traits || [];
      // Thrown weapons of the dart group (javelin, dart, shuriken) are ranged attacks; a dagger is a melee weapon you can throw.
      const ranged = !!rec.range && !traits.some((t) => t.startsWith('thrown')) || traits.includes('bomb') || (!!rec.range && rec.group === 'dart');
      const thrown = traits.some((t) => t.startsWith('thrown')) || traits.includes('bomb');
      const finesse = traits.includes('finesse');
      const swOn = (o) => (ch.toggles || []).find((t) => t.option === o)?.on || null;
      const innovation = !!item?.innovation && rec.type === 'weapon';
      let attr = ranged ? 'dex' : (finesse && A.dex > A.str ? 'dex' : 'str');
      const asFirearm = gunAsFirearm(rec, ch.build);
      const rank = Math.max(R.attacks[rec.cat] || 0, rec.base ? (R.attacks['weapon-base-' + rec.base] || 0) : 0, rec.group ? (R.attacks['weapon-group-' + rec.group] || 0) : 0,
        asFirearm ? (R.attacks['weapon-group-firearm'] || 0) : 0, familiarRank(rec, ranged),
        favored(rec) ? Math.max(Number(ch.flags?.favoredWeaponRank) || 0, rec.cat === 'advanced' && (feats.has('vindicator') || feats.has('deific-weapon')) ? R.attacks.martial || 0 : 0) : 0,
        innovation && rec.cat === 'advanced' ? R.attacks.martial || 0 : 0); // Advanced Design: a martial weapon to you
      const potency = item ? (item.potency ?? rec.runes?.potency ?? 0) : 0;
      const striking = item ? (item.striking ?? rec.runes?.striking ?? 0) : 0;
      const wOpts = new Set(itemOptions({ ...rec, cat: rec.cat }, 'equipment'));
      // The roll's selectors, as Foundry builds them: this weapon (by its id in the inventory and by slug), its base type and
      // group, unarmed or weapon, melee or ranged ("melee-strike-damage": Martial Mayhem Mutagen), its proficiency rank.
      const mr = ranged ? 'ranged' : 'melee';
      const uw = rec.cat === 'unarmed' ? 'unarmed' : 'weapon';
      const RANKS = ['untrained', 'trained', 'expert', 'master', 'legendary'];
      const atkSel = [rec.base && `${rec.base}-base-attack-roll`, rec.group && `${rec.group}-group-attack-roll`, asFirearm && 'firearm-group-attack-roll', item?.id && `${item.id}-attack`,
        `${rec.slug}-attack`, `${rec.slug}-attack-roll`, `${uw}-attack-roll`, `${mr}-attack-roll`, `${mr}-strike-attack-roll`,
        'strike-attack-roll', 'attack-roll', 'attack', `${RANKS[rank] || 'untrained'}-attack`].filter(Boolean);
      wOpts.add(ranged ? 'item:ranged' : 'item:melee');
      if (asFirearm) wOpts.add('item:group:firearm');
      if (thrown) wOpts.add('item:thrown');
      if (rec.usage) wOpts.add('item:hands-held:' + (/two-hands/.test(rec.usage) ? 2 : 1));
      if (rec.damage?.type) wOpts.add('item:damage:type:' + rec.damage.type);
      if (rec.srcSlug) wOpts.add('strike-source:' + rec.srcSlug);
      if (item && item.oversized) wOpts.add('item:oversized');
      if (innovation) wOpts.add('item:id:innovation');
      wOpts.add(uw); // "unarmed" (Flame Dancer, Fiery Body), "weapon" (Discordant Voice)
      if (traits.includes('monk')) wOpts.add('monk'); // Heaven's Thunder
      if (item?.id && !ranged && swOn('offensive-boost-weapon') === item.id) wOpts.add('offensive-boost-weapon');
      // "Use your Intelligence modifier instead" (Devise a Stratagem with an agile, finesse or ranged weapon; Takedown
      // Expert with a club): the higher attribute is used. A Strike that adds Int this way counts as a stratagem Strike
      // (strategic strike damage, Scalpel's Point, Certain Stratagem…).
      {
        const aOpts = new Set([...ch.options, ...(ch.stateOptions || []), ...wOpts]);
        const aSel = atkSel;
        for (const { r, inst } of ch.rules) {
          if (r.key !== 'FlatModifier' || r.type !== 'ability' || !ATTRS.includes(r.ability)) continue;
          if (![].concat(this._subst(r.selector, ch, inst) || []).some((x) => aSel.includes(x))) continue;
          if (r.predicate && !test(this._subst(r.predicate, ch, inst), aOpts)) continue;
          if (A[r.ability] > A[attr]) attr = r.ability;
          if (attr === r.ability && JSON.stringify(r.predicate || []).includes('devise-a-stratagem')) wOpts.add('check:substitution:devise-a-stratagem');
        }
      }
      // the weapon's damage dice, striking runes included (Serene Mutagen: a damage penalty equal to them)
      this._weaponCtx = { level: rec.level || 0, dice: (rec.damage?.dice || 1) * (1 + striking), striking, potency, splash: rec.splash || 0 };
      const am = this._mods(ch, [...atkSel, `${attr}-attack`, `${attr}-based`], state, wOpts);
      const mods = [...am.mods, ...this._conditionMods(ch.condAll || state.conditions || [])('attack', attr)];
      // A bonus that depends only on the weapon itself (Burn It!: alchemical items that deal fire) either applies or doesn't;
      // only ones that depend on the situation (the target, a stance…) are shown as situational.
      const onlyItem = (n) => { const t = (JSON.stringify(n.pred || []).match(/"([^"]+)"/g) || []).map((x) => x.slice(1, -1)).filter((x) => !['or', 'and', 'not', 'nor', 'gte', 'lte', 'gt', 'lt', 'eq'].includes(x)); return t.length > 0 && t.every((x) => /^item:/.test(x)); };
      const notes = am.notes.filter((n) => !onlyItem(n));
      if (potency) mods.push({ label: item?.potencyLabel || 'Potency rune', value: potency, type: 'item' });
      if (rec.bonusAtk) mods.push({ label: 'Item bonus', value: rec.bonusAtk, type: 'item' }); // alchemical bombs (+1 moderate, +2 greater…)
      // Kickback: a –2 circumstance penalty to hit unless your Strength modifier is +2 or more (a deployed Bipod switches
      // it off), and 1 more damage (below).
      const kickback = traits.includes('kickback');
      const getEm = swOn('target:mark:get-em');
      if (getEm) mods.push({ label: 'Get \u2019Em!', value: 1, type: 'status' });
      const overclocked = swOn('overclock-weapon') && uw === 'weapon' && traits.includes('tech');
      if (overclocked) mods.push({ label: 'Overclock Weapon', value: 1, type: 'status' });
      if (kickback && A.str < 2) {
        const kOpts = new Set([...ch.options, ...(ch.stateOptions || []), ...wOpts]);
        const off = ch.rules.some(({ r: a, inst }) => a.key === 'AdjustModifier' && a.slug === 'kickback' && a.suppress
          && [].concat(this._subst(a.selector, ch, inst) || [], a.selectors || []).some((x) => atkSel.includes(x))
          && (!a.predicate || test(this._subst(a.predicate, ch, inst), kOpts)));
        if (!off) mods.push({ label: 'Kickback', value: -2, type: 'circumstance', slug: 'kickback' });
      }
      const s = profAdjust(stackMods(mods), rankBonus(rank, L));
      const attack = A[attr] + rankBonus(rank, L) + s.total;
      const agile = traits.includes('agile');
      const dice = (rec.damage?.dice || 1) * (1 + striking);
      let dmgMod = 0;
      const dmgParts = [];
      if (!ranged || (thrown && !traits.includes('bomb'))) { if (A.str) { dmgMod += A.str; dmgParts.push('Str'); } }
      else if (traits.includes('propulsive') && A.str > 0) { dmgMod += Math.floor(A.str / 2); dmgParts.push('½ Str'); }
      if (spec[rank] && !traits.includes('bomb')) { dmgMod += spec[rank]; dmgParts.push('Weapon spec.'); }
      if (kickback) { dmgMod += 1; dmgParts.push('Kickback'); }
      const isAlchBomb = traits.includes('bomb') && traits.includes('alchemical');
      const uwd = traits.includes('unarmed') ? 'unarmed' : 'weapon';
      const dSel = [item?.id && `${item.id}-damage`, item?.id && `${item.id}-${mr}-damage`, `${rec.slug}-damage`, `${rec.slug}-${mr}-damage`,
        `${mr}-strike-damage`, `${mr}-damage`, `${uwd}-damage`, rec.group && `${rec.group}-weapon-group-damage`, asFirearm && 'firearm-weapon-group-damage', rec.base && `${rec.base}-base-damage`,
        'attack-damage', 'strike-damage', 'damage', `${RANKS[rank] || 'untrained'}-damage`].filter(Boolean);
      if (rec.base) dSel.push(rec.base + '-base-type-damage', rec.base + '-damage');
      if (isAlchBomb) dSel.push('alchemical-bomb-damage');
      if (rec.srcSlug) dSel.push('{item|_id}-damage');
      const dm = this._mods(ch, dSel, state, wOpts, ['weapon-specialization']); // specialization is added above, by rank
      // Enfeebled: Strength-based damage too, not just the attack roll.
      const weak = (ch.condAll || []).find((c) => c.slug === 'enfeebled');
      if (weak && (!ranged || (thrown && !traits.includes('bomb')))) dm.mods.push({ label: 'Enfeebled', value: -(Number(weak.value) || 1), type: 'status' });
      if (getEm === 'lead') dm.mods.push({ label: 'Get \u2019Em!', value: 1 + Math.floor(L / 5), type: 'status' });
      if (overclocked) dm.mods.push({ label: 'Overclock Weapon', value: Math.ceil(L / 2), type: 'status' });
      const critFlat = dm.mods.filter((m) => m.critical);
      if (critFlat.length) dm.mods = dm.mods.filter((m) => !m.critical);
      // Extra damage dice (Strategic Strike: +3d6 precision while Devising a Stratagem). Only ones whose conditions
      // are all known here; ones that depend on the target (sneak attack) stay out, as before.
      const extraDice = [], diceNotes = [...(gearNote ? [{ label: source, ...gearNote }] : []), ...(rec.innovNotes || [])];
      let dieUp = 0, dieSet = null;
      const baseDie = rec.damage?.die || '', equippedWeapon = !!item && uw === 'weapon';
      if (feats.has('shield-warfare') && rec.group === 'shield' && !ranged) dieUp++;
      if ((feats.has('deadly-simplicity') || feats.has('deific-weapon')) && favored(rec) && (rec.cat === 'simple' || (rec.cat === 'unarmed' && baseDie === 'd4' && !FIST_D6.some((f) => feats.has(f))))) dieUp++;
      if (rec.innovDieUp) dieUp++; // Complex Simplicity and Enhanced Damage aren't cumulative
      if (feats.has('humble-strikes') && equippedWeapon && rec.cat === 'simple') dieUp++;
      if (feats.has('twisting-tree') && rec.base === 'staff' && baseDie === 'd4') dieUp++;
      if (feats.has('crunch') && rec.slug === 'jaws') dieUp++;
      if (feats.has('crown-of-bone') && rec.srcSlug === 'sarangay' && /horn/.test(rec.slug)) dieUp++;
      {
        const dOpts = new Set([...ch.options, ...(ch.stateOptions || []), ...wOpts]);
        // Sneak Attack works with agile or finesse melee Strikes and ranged ones.
        if (ranged || traits.includes('agile') || traits.includes('finesse')) dOpts.add('item:tag:sneak-attack');
        const against = (t) => {
          const w = t.map((x) => { let m;
            if ((m = x.match(/^target:condition:([\w-]+)$/))) return `${m[1]} targets`;
            if (/^target:mark:hunt(ed)?-prey$/.test(x)) return 'your hunted prey';
            if ((m = x.match(/^target:trait:([\w-]+)$/))) return `${m[1]} creatures`;
            return null; });
          return w.every(Boolean) ? w.join(' and ') : 'some targets';
        };
        for (const { r: r0, inst } of [...ch.rules, ...(ch.effectRules || [])]) {
          let r = r0;
          if (r.key !== 'DamageDice' || r.brackets) continue;
          // Fatal Bullet: one more die of the fatal trait's size, with a gun aimed in two hands (fatal aim) too.
          if (inst.rec.slug === 'fatal-bullet') {
            const fatal = (traits.join(' ').match(/\bfatal-(?:aim-)?(d\d+)\b/) || [])[1];
            if (fatal && (asFirearm || rec.group === 'firearm')) diceNotes.push({ label: inst.rec.name, text: `Critical hit: also 1${fatal} ${rec.damage?.type || ''}, not doubled.`, crit: true });
            continue;
          }
          const dsel = [].concat(this._subst(r.selector, ch, inst) || [], r.selectors || []);
          if (!dsel.some((x) => dSel.includes(x))) continue;
          const own = dsel.some((x) => /\{item\|/.test(x));
          if (own && rec.srcSlug !== inst.rec.slug) continue;
          const pred = this._subst(r.predicate || [], ch, inst);
          if (/\{(item|actor)\|/.test(JSON.stringify(pred))) continue;
          // Dice that depend on the target (Sneak Attack against off-guard targets) are shown as a note.
          const tgt0 = Array.isArray(pred) ? pred.filter((x) => typeof x === 'string' && /^target:/.test(x)) : [];
          const rest = tgt0.length ? pred.filter((x) => !tgt0.includes(x)) : pred;
          // Target conditions the player has said are true ("Target is off-guard") count as met.
          const tgt = tgt0.filter((x) => !dOpts.has(x));
          if (rest.length && !test(rest, dOpts)) {
            // Dice a feat adds to the Strike it's used for (Vicious Swing, Proud Nail, Clobber): a note under the Strikes it fits.
            const me = inst.rec.slug;
            if (r.override || !['feats', 'actions'].includes(inst.pack) || (ranged && MELEE_FEATS.has(me)) || (ch.toggles || []).some((t) => t.option === me)) continue;
            if (!new RegExp(`"${me}(-damage)?"`).test(JSON.stringify(rest)) || !test(rest, new Set([...dOpts, me, me + '-damage']))) continue;
            const n = Number(this._value(ch, inst, r.diceNumber ?? 1)) || 0, die = (r.dieSize ? String(this._subst(r.dieSize, ch, inst)) : '') || stepDie(rec.damage?.die, dieUp);
            const ty = r.damageType ? String(this._subst(r.damageType, ch, inst)) : r.category === 'precision' ? 'precision' : rec.damage?.type || '';
            if (n > 0 && /^d\d+$/.test(die) && !ty.includes('{')) diceNotes.push({ label: inst.rec.name, text: `+${n}${die} ${r.category === 'persistent' || ty === 'bleed' ? 'persistent ' : ''}${ty}${tgt.length ? ` against ${against(tgt)}` : ''} ${me === 'one-shot-one-kill' ? 'on your first hit of the fight, if you rolled Stealth for initiative' : 'when you use it'}.`, use: true });
            continue;
          }
          if (tgt.length && (r.override || r.critical === true)) continue;
          // A bigger die for an item's own Strikes (Animal instinct at 7th: d10 → d12). Other overrides are left out.
          if (r.override) {
            if (own && r.override.upgrade) dieUp++;
            else if (own && /^d\d+$/.test(r.override.dieSize || '')) dieSet = r.override.dieSize;
            continue;
          }
          const n = Number(this._value(ch, inst, r.diceNumber ?? 1)) || 0;
          const dieSize = (r.dieSize ? String(this._subst(r.dieSize, ch, inst)) : '') || (r.critical === true ? (rec.damage?.die || '') : '');
          if (n <= 0 || !/^d\d+$/.test(dieSize)) continue;
          r = { ...r, dieSize };
          const dType = r.damageType ? String(this._subst(r.damageType, ch, inst)) : '';
          if (/\{(item|actor)\|/.test(dType)) continue; // a type still to be chosen
          const what = `${n}${r.dieSize} ${dType || (r.category === 'precision' ? 'precision' : rec.damage?.type || '')}`.trim();
          const src = inst.rec.name.replace(/^(Spell )?Effect: /, '');
          if (tgt.length) diceNotes.push({ label: src, text: `+${what} against ${against(tgt)}.` });
          else if (r.critical === true) diceNotes.push({ label: src, text: `Critical hit: also ${r.category === 'persistent' ? what.replace(' ', ' persistent ') : what}.`, crit: true });
          else extraDice.push({ text: ` + ${r.category === 'persistent' ? what.replace(' ', ' persistent ') : what}`, source: src });
        }
        // Notes for stratagem Strikes (Certain Stratagem: on a miss, half your strategic strike damage).
        const OUT = { success: 'Hit', criticalSuccess: 'Critical hit', failure: 'Miss', criticalFailure: 'Critical miss' };
        for (const { r, inst } of ch.rules) {
          if (r.key !== 'Note' || !['strike-attack-roll', 'strike-damage'].includes(r.selector)) continue;
          // Certain Stratagem is for Strikes that add your Intelligence modifier; the others for any substituted Strike.
          if (inst.rec.slug === 'certain-stratagem' && !wOpts.has('check:substitution:devise-a-stratagem')) continue;
          if (r.predicate && r.predicate.length && !test(this._subst(r.predicate, ch, inst), dOpts)) continue;
          const o = (r.outcome || []).map((x) => OUT[x]).filter(Boolean);
          const head = o.includes('Hit') ? 'Hit' : o.includes('Miss') ? 'Miss' : o.join(' or ');
          diceNotes.push({ label: inst.rec.name, text: (head ? head + ': ' : '') + r.text, crit: o.length === 1 && o[0] === 'Critical hit' });
        }
      }
      this._weaponCtx = null;
      const dmgType = rec.damage?.type || '';
      for (const m of critFlat) diceNotes.push({ label: m.label, text: `Critical hit: also ${m.value} ${m.damageType ? (m.damageType === 'bleed' ? 'persistent bleed' : m.damageType) : dmgType}.`, crit: true });
      const areaTrait = traits.find((t) => /^area-/.test(t));
      // Aim (operative): precision damage against the mark, with a ranged weapon that isn't an area weapon; a Striker's with
      // one-handed agile or finesse melee weapons and unarmed attacks too.
      const lightMelee = !ranged && (traits.includes('agile') || traits.includes('finesse')) && !/two-hands/.test(rec.usage || '');
      const aimed = swOn('target:mark:aim') && ((ranged && !areaTrait && !traits.includes('bomb')) || (lightMelee && feats.has('striker')));
      const plainDice = extraDice.slice();
      if (aimed) extraDice.push({ text: ` + ${ch.flags['operative.aim.diceNumber'] || 1}d${ch.flags['operative.aim.dieSize'] || 4} precision`, source: 'Aim' });
      for (const c of cryst || []) {
        const att = swOn('stellar-attunement');
        if (/^gluon/.test(c)) extraDice.push({ text: ` + 1${/superior/.test(c) ? 'd10' : /advanced/.test(c) ? 'd8' : /tactical/.test(c) ? 'd6' : 'd4'} persistent bleed`, source: 'Gluon crystal' });
        else if (/^graviton/.test(c) && att === 'graviton') extraDice.push({ text: ` + 1d6 ${dmgType}`, source: 'Graviton crystal' });
        else if (/^photon/.test(c) && att === 'photon') extraDice.push({ text: ' + 1d6 fire', source: 'Photon crystal' });
        else if (/^quasar/.test(c)) diceNotes.push({ label: 'Quasar crystal', text: 'A 19 on the die is a critical hit if it\u2019s a success.' });
      }
      // Persistent and splash bonuses (Burn It!: +1 persistent fire) don't add to the hit itself.
      const ds = stackMods(dm.mods.filter((m) => !m.category || m.category === 'precision'));
      const extras = {};
      for (const m of ds.used) {
        if (m.damageType && dmgType && m.damageType !== dmgType) extras[m.damageType] = (extras[m.damageType] || 0) + m.value;
        // Precision damage shows on its own (Slinger's Precision: "+ 2 precision"), like precision dice do, since some
        // creatures ignore it.
        else if (m.category === 'precision' && m.value > 0) { extras.precision = (extras.precision || 0) + m.value; if (m.label && !dmgParts.includes(m.label)) dmgParts.push(m.label); }
        else { dmgMod += m.value; if (m.label && !dmgParts.includes(m.label)) dmgParts.push(m.label); }
      }
      const splashBonus = stackMods(dm.mods.filter((m) => m.category === 'splash')).total;
      let splashBase = rec.splash || 0;
      if (splashBase && isAlchBomb) {
        const sOpts = new Set([...ch.options, ...(ch.stateOptions || []), ...wOpts]);
        for (const { r: a, inst: ai } of ch.rules) {
          if (a.key !== 'AdjustModifier' || a.slug !== 'splash' || ![].concat(a.selector || [], a.selectors || []).some((x) => dSel.includes(x))) continue;
          if (a.predicate && a.predicate.length && !test(this._subst(a.predicate, ch, ai), sOpts)) continue;
          const v = this._value(ch, ai, a.value);
          if (a.mode === 'upgrade') splashBase = Math.max(splashBase, v); else if (a.mode === 'override') splashBase = v;
        }
      }
      const per = rec.damage?.persist;
      let persistent = '';
      const pType = (per && per.n && per.type) || dmgType;
      // Typed bonuses (Burn It!: +1 persistent fire) only add to persistent damage the bomb already deals;
      // untyped ones (Sticky Bomb: persistent equal to the splash) take the bomb's damage type.
      // Pre-remaster Sticky Bomb (table option, on by default): persistent damage equal to the splash actually dealt, not the listed splash.
      const finalSplash = splashBase ? splashBase + splashBonus : 0;
      const legacySticky = ch.build?.options?.legacyStickyBomb !== false; // on unless turned off
      const pMods = dm.mods.filter((m) => m.category === 'persistent' && (m.damageType ? m.damageType === pType : true))
        .map((m) => (legacySticky && m.slug === 'sticky-bomb' ? { ...m, value: finalSplash } : m));
      const pb = stackMods(pMods).total;
      if (per && per.n) {
        const base = per.faces ? `${per.n}d${per.faces}${pb ? (pb > 0 ? '+' : '') + pb : ''}` : String(per.n + pb);
        persistent = `${base} persistent ${pType}`.trim();
      } else {
        const own = stackMods(pMods.filter((m) => !m.damageType)).total;
        if (own > 0) persistent = `${pb} persistent ${pType}`.trim();
      }
      // Property runes (Flaming: +1d6 fire, and 1d10 persistent fire on a critical hit…), one per point of potency.
      const runeDice = [], runeNotes = [], runeTags = [], persistExtra = [];
      const RD = this.db.runeData;
      if (item && RD && Array.isArray(item.runes) && item.runes.length && (rec.type === 'weapon' || item.wraps)) {
        const rOpts = new Set([...ch.options, ...(ch.stateOptions || []), ...wOpts, 'item:damage:type:' + dmgType]);
        // null: the rune's extra damage depends on the target (Holy: 2d4 instead of 1d4 against unholy creatures).
        const okPred = (p) => (!p || !p.length ? true : JSON.stringify(p).includes('target:') ? null : test(p, rOpts));
        const against = (p) => { const m = JSON.stringify(p).match(/target:trait:([\w-]+)/); return m ? `${m[1]} creatures` : 'some targets'; };
        for (const slug of item.runes.slice(0, runeSlots({ potency, material: item.material, extraRune: item.extraRune }))) {
          const r = RD.weapon[slug];
          if (!r) continue;
          runeTags.push({ slug, name: r.name });
          for (const x of r.extra || []) {
            const ok = okPred(x.pred);
            const dice = `${x.n ? x.n + (x.die || '') : ''}${x.mod ? (x.n && x.mod > 0 ? '+' : '') + x.mod : ''}` || '1';
            const pers = x.cat === 'persistent' || x.type === 'bleed';
            const what = `${dice} ${pers ? 'persistent ' : ''}${x.type}`;
            if (ok === null) {
              if (JSON.stringify(x.pred).includes('"not"')) runeDice.push(` + ${dice} ${x.type}`);
              else runeNotes.push({ label: r.name, text: `${what} instead against ${against(x.pred)}.` });
            } else if (!ok) continue;
            else if (x.crit) runeNotes.push({ label: r.name, text: `Critical hit: also ${what}.`, crit: true });
            else if (pers) persistExtra.push(what);
            else runeDice.push(` + ${dice} ${x.type}`);
          }
          for (const n of [...(r.notes || []), ...(r.attackNotes || [])]) {
            if (okPred(n.pred) === false) continue;
            runeNotes.push({ label: r.name, text: n.text, crit: (n.outcome || []).includes('criticalSuccess') });
          }
        }
      }
      if (persistExtra.length) persistent = [persistent, ...persistExtra].filter(Boolean).join(', ');
      if (item && item.oversized) runeNotes.push({ label: 'Large weapon', text: 'You\u2019re clumsy 1 while wielding it (Titan Mauler).' });
      // Far Lobber: alchemical bombs (versatile vials too) have a 30-foot range increment; Uncanny Bombs: 60 feet,
      // less cover and no flat check against concealed targets.
      if (ranged && feats.has('no-hard-feelings') && !traits.includes('nonlethal')) runeNotes.push({ label: 'No Hard Feelings', text: 'You can make this Strike nonlethal (choose before each Strike).' });
      let bombRange = null;
      if (isAlchBomb && feats.has('uncanny-bombs')) {
        bombRange = 60;
        runeNotes.push({ label: 'Uncanny Bombs', text: 'Reduce the circumstance bonus to AC from cover by 1, and automatically succeed at the flat check against a concealed target.' });
      } else if (isAlchBomb && feats.has('far-lobber')) bombRange = 30;
      // Flat damage (die "") such as Acid Flask's 1 acid.
      const DIES = ['d4', 'd6', 'd8', 'd10', 'd12'];
      let die = rec.damage ? (rec.damage.die || '') : 'd4';
      if (die && dieSet) die = dieSet;
      if (die && dieUp && DIES.includes(die)) die = DIES[Math.min(DIES.length - 1, DIES.indexOf(die) + dieUp)];
      // Multiple attack penalty: smaller against an operative's mark (Tactical Barrage) and suppressed targets (Overwhelming Assault).
      let mapBy = agile ? 4 : 5;
      if (agile && feats.has('agile-grace')) mapBy = 3;
      if (swOn('target:mark:hunt-prey') && feats.has('flurry')) mapBy = Math.min(mapBy, feats.has('masterful-hunter') && rank >= 3 ? (agile ? 1 : 2) : agile ? 2 : 3);
      if (swOn('target:condition:suppressed') && feats.has('overwhelming-assault')) mapBy = Math.min(mapBy, agile ? 3 : 4);
      if (swOn('target:mark:aim') && feats.has('tactical-barrage')) mapBy = Math.min(mapBy, agile ? 2 : 3);
      const map = [attack - mapBy, attack - 2 * mapBy];
      const hitDmg = `${die ? `${dice}${die}${dmgMod ? (dmgMod > 0 ? '+' : '') + dmgMod : ''}` : Math.max(1, dice + dmgMod)} ${dmgType}`.trim()
          + Object.entries(extras).map(([t, v]) => ` + ${v} ${t}`).join('') + runeDice.join('');
      // Area Fire and Auto-Fire: no attack roll, a basic Reflex save against your class DC + tracking, for the weapon's damage.
      let area = null;
      const twoH = /two-hands/.test(rec.usage || '');
      if (ch.classDC && item && !traits.includes('bomb')) {
        const rng = rec.range || 0, five = (n) => Math.max(5, Math.floor(n / 5) * 5);
        const m = areaTrait && /^area-(burst|cone|line)(?:-(\d+))?$/.exec(areaTrait);
        if (m) area = { kind: 'Area Fire', shape: m[1] === 'burst' ? `${m[2] || 5}-foot burst within ${rng} ft` : `${m[2] || rng}-foot ${m[1]}` };
        else if (traits.includes('automatic')) area = { kind: 'Auto-Fire', shape: `${five(feats.has('action-hero') ? rng : rng / 2)}-foot cone` };
        else if (!ranged && twoH && rec.cat !== 'unarmed' && feats.has('whirling-swipe')) area = { kind: 'Whirling Swipe', shape: `${traits.includes('reach') ? 10 : 5}-foot burst around you`, dc: traits.includes('sweep') || traits.includes('backswing') ? 1 : 0 };
        if (area) area = { ...area, dc: ch.classDC.total + potency + (area.dc || 0), damage: hitDmg + plainDice.map((x) => x.text).join('') };
      }
      return {
        name: rec.name, rec, item, source, attack, rank, attr, traits, ranged, map, area,
        damage: `${die ? `${dice}${die}${dmgMod ? (dmgMod > 0 ? '+' : '') + dmgMod : ''}` : Math.max(1, dice + dmgMod)} ${dmgType}`.trim()
          + Object.entries(extras).map(([t, v]) => ` + ${v} ${t}`).join('') + runeDice.join('') + extraDice.map((x) => x.text).join(''),
        stratagem: wOpts.has('check:substitution:devise-a-stratagem'), extraDice,
        runes: runeTags, runeNotes: [...diceNotes, ...runeNotes], material: item && item.material && item.material.type ? item.material : null,
        persistent, splash: splashBase ? splashBase + splashBonus : 0, range: bombRange || (rec.range ? (rec.range + (feats.has('strong-arm') && thrown && !traits.includes('bomb') ? 10 : 0)) * (feats.has('far-shot') && ranged ? 2 : 1) : null), mods: s.used, notes, dmgNotes: dm.notes.filter((n) => (!n.category || n.category === 'precision') && !onlyItem(n)), dmgParts,
      };
    });
  }

  _spellcasting(ch, statMods) {
    return buildSpellcasting(this, ch, statMods);
  }
}
