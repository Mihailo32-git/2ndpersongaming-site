// The sorcerer's blood magic: every effect you know, with its numbers at the rank of the spell you just cast.
// You get one of them whenever you cast a sorcerous gift with a spell slot or a bloodline spell with a Focus Point.
import { grantedOf } from './casting.js';

const ELEMENT = { air: 'slashing', earth: 'bludgeoning', fire: 'fire', metal: 'piercing', water: 'bludgeoning', wood: 'bludgeoning' };
const TRAD_DAMAGE = { arcane: 'force', divine: 'spirit', occult: 'mental', primal: 'fire' };
// me: what you get, and the effect that puts it on your sheet (with its choice) · temp: temporary HP · foe: what a target takes
const BLOOD = {
  aberrant: { name: 'Eerie Veil', me: [['+2 status to your Will saves', 'aberrant-blood-magic', { whose: 'mine' }]], foe: () => '−1 status to a target’s Will saves' },
  aesir: { name: 'Call the Storm', me: [['+2 status to your Reflex saves', 'aesir-blood-magic']], foe: (r) => `${r} electricity damage to a target` },
  angelic: { name: 'Divine Aura', me: [['+1 status to all saves, for you or one target', 'angelic-blood-magic']] },
  demonic: { name: 'Corruption of Sin', me: [['+2 status to your Intimidation', 'demonic-blood-magic', { whose: 'mine' }]], foe: () => '−1 status to a target’s AC' },
  diabolic: { name: 'Tongue of Flame', me: [['+2 status to your Deception', 'diabolic-blood-magic-self']], foe: (r) => `${r} fire damage to a target` },
  draconic: { name: 'Scaly Hide', me: [['+1 status to AC, for you or one target', 'draconic-blood-magic']] },
  elemental: { name: 'Elemental Fury', me: [['+2 status to your Intimidation', 'elemental-blood-magic-self']], foe: (r, x) => `${r} ${ELEMENT[x.element] || 'elemental'} damage to a target` },
  fey: { name: 'Cloak of Ribbons', me: [['+2 status to your Performance', 'fey-blood-magic', { ribbons: 'performance' }], ['Concealed (not for Hiding)', 'fey-blood-magic', { ribbons: 'concealed' }]] },
  genie: { name: 'Warped reality', me: [['+1 status to your Deception', 'genie-blood-magic', { whose: 'mine' }]], foe: () => '−1 status to a target’s Perception' },
  hag: { name: 'Retributive Spite', foe: (r, x) => `${4 * r} mental damage (basic Will, DC ${x.dc}) to the first creature that damages you before your next turn ends`, temp: (r) => r, tempNote: 'if nothing damaged you' },
  harrow: { name: 'Possible futures', cond: 'concealed', condText: 'Concealed (not for Hiding)' },
  imperial: { name: 'Imperious Defense', me: [['+1 status to AC', 'imperial-blood-magic', { defense: 'ac' }], ['+1 status to all saves', 'imperial-blood-magic', { defense: 'saving-throw' }]] },
  nymph: { name: 'Nymph grace', me: [['+1 status to your Diplomacy', 'nymph-blood-magic', { whose: 'mine' }]], foe: () => '−1 status to a target’s Will saves' },
  phoenix: { name: 'Fire of life', temp: (r) => r, tempNote: 'for you or a target', foe: (r) => `${r} fire damage to a target` },
  psychopomp: { name: 'Blurred border', me: [['+2 status to your Fortitude saves', 'psychopomp-blood-magic-self']], foe: (r) => `${r} damage to a target: void if it’s living, vitality if it’s undead` },
  shadow: { name: 'Deep shadows', me: [['+1 status to your Stealth', 'shadow-blood-magic', { effectShadowBloodMagic: 'stealth' }]], foe: () => '−1 status to a target’s Perception' },
  undead: { name: 'Stolen Life', temp: (r) => r, tempNote: 'until your next turn starts', foe: (r) => `${r} void damage to a target` },
  wyrmblessed: { name: 'Draconic voice', me: [['+1 status to your Intimidation', 'wyrmblessed-blood-magic', { whose: 'mine' }]], foe: () => '−1 status to a target’s Will saves' },
};
const FEATS = {
  'propelling-sorcery': { foe: () => 'You Step as a free action, or a target moves 5 feet where you choose' },
  'explosion-of-power': { foe: (r, x) => `${r}d6 ${TRAD_DAMAGE[x.trad] || ''} damage within 5 feet of you (basic Reflex, DC ${x.dc})` },
  'terraforming-trickery': { foe: () => 'The spaces next to you become difficult terrain, or stop being it' },
  'reflect-harm': { foe: (r, x) => `The first spell that damages you before your next turn: spell attack (+${x.attack}) to deal the same damage back, double on a critical hit` },
};

/** The sorcerer's blood magic effects: [{ ref, name, from, me: [{text, effect, sel}], foe, temp, tempNote }], at a spell rank. */
export function bloodMagic(ch, rank) {
  const e = ch.spellcasting.entries.find((x) => x.id === 'class');
  if (ch.class?.slug !== 'sorcerer' || !e) return [];
  const out = [];
  const add = (it, d, name, from) => {
    const el = it.sel?.elementalBloodline, x = { dc: e.dc, attack: e.attack, trad: e.trad, element: el && typeof el === 'object' ? el.slug : el };
    out.push({ ref: it.ref, name, from, me: (d.me || []).map(([text, slug, sel]) => ({ text, effect: '@feat-effects/effect-' + slug, sel: sel || {} })), foe: d.foe ? d.foe(rank, x) : '', cond: d.cond || '', condText: d.condText || '', temp: d.temp ? d.temp(rank) : 0, tempNote: d.tempNote || '' });
  };
  for (const it of ch.items) {
    const b = /^bloodline-(\w+)$/.exec(it.rec.slug), d = it.pack === 'classfeatures' && b && BLOOD[b[1]];
    if (d && !out.some((x) => x.ref === it.ref)) add(it, d, d.name, it.rec.name.replace('Bloodline: ', '') + (it.source === 'Crossblooded Evolution' ? ' · Crossblooded Evolution' : ''));
  }
  for (const [slug, d] of Object.entries(FEATS)) { const it = ch.items.find((i) => i.rec.slug === slug); if (it) add(it, d, it.rec.name, 'feat'); }
  return out;
}
/** Is this spell one of your own bloodline's sorcerous gifts (so casting it with a slot sets off blood magic)? */
export function giftRefs(ch) {
  const own = ch.items.find((i) => i.key.startsWith('cf:bloodline>') && /^bloodline-/.test(i.rec.slug));
  return new Set(own ? Object.entries(grantedOf(own) || {}).filter(([k]) => k !== 'r0').map(([, r]) => r) : []);
}
