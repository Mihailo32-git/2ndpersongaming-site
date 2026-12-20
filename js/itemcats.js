// Shop categories: the kinds the rulebooks sort equipment into (weapons, armor, runes, alchemical items, consumables,
// worn and held items, gear…), each with finer filters underneath (simple / martial, potions / scrolls, cloaks / rings…).
// Every test takes an equipment record. An item can sit in more than one place where players would look for it in
// either (ammunition is under Weapons and Consumables, magic containers under Worn items and Gear).

import { PAGE } from './util.js';

const tr = (r) => r.traits || [];
const has = (r, t) => tr(r).includes(t);
const use = (r) => r.usage || '';
const MAGIC = ['magical', 'arcane', 'divine', 'occult', 'primal'];
const magic = (r) => tr(r).some((t) => MAGIC.includes(t));
const alch = (r) => has(r, 'alchemical');
const rune = (r) => /^etched-onto/.test(use(r));
const spellheart = (r) => has(r, 'spellheart');
const wand = (r) => r.cat === 'wand' || has(r, 'wand');
const staff = (r) => has(r, 'staff');
const bomb = (r) => has(r, 'bomb');
const consumable = (r) => r.type === 'consumable' || r.type === 'ammo' || has(r, 'consumable');
const worn = (r) => /^worn/.test(use(r)) || /^(tattooed|implanted)/.test(use(r)) || has(r, 'tattoo');
const held = (r) => /^held/.test(use(r));
const slot = (...s) => (r) => s.includes(use(r));
const fundamental = (r) => /^(weapon-potency|armor-potency|striking|resilient|reinforcing)/.test(r.slug || '');
// Starfinder: augmentations (implanted cybernetics, biotech, necrografts) and upgrades (installed in a weapon or armor).
const aug = (r) => r.sys === 'sf' && use(r) === 'implanted';
const upgrade = (r) => r.sys === 'sf' && /^installed/.test(use(r));

// Sub-filters with an "Other" at the end: whatever the named ones leave out.
const withOther = (subs) => [...subs, ['other', 'Other', (r) => !subs.some((s) => s[2](r))]];

const WORN_SUBS = [
  ['head', 'Headwear', slot('wornheadwear', 'worncirclet')], ['mask', 'Masks', slot('wornmask')], ['eyes', 'Eyepieces', slot('worneyepiece', 'worneyeglasses')],
  ['cloak', 'Cloaks', slot('worncloak', 'worncape')], ['neck', 'Necklaces & amulets', slot('wornnecklace', 'wornamulet', 'worncollar')],
  ['ring', 'Rings', (r) => use(r) === 'wornring' || (/^worn/.test(use(r)) && /\brings?\b/i.test(r.name))],
  ['bracers', 'Bracers & armbands', slot('wornbracers', 'wornarmbands', 'wornbracelet')], ['gloves', 'Gloves', slot('worngloves')], ['belt', 'Belts', slot('wornbelt')],
  ['feet', 'Footwear', slot('wornshoes', 'wornfootwear', 'wornanklets')], ['clothes', 'Clothing', slot('worngarment', 'wornclothing', 'worn-under-armor', 'wornepaulet')],
  ['tattoo', 'Tattoos', (r) => has(r, 'tattoo') || use(r) === 'tattooed-on-the-body'], ['implant', 'Implants & grafts', (r) => use(r) === 'implanted' || has(r, 'graft')],
  ['aeon', 'Aeon stones', (r) => /\baeon stone\b/i.test(r.name)], ['apex', 'Apex items', (r) => has(r, 'apex')], ['companion', 'Companion items', (r) => has(r, 'companion') || /^worn(horseshoes|saddle)$/.test(use(r))],
];

export const SHOP_CATS = [
  { id: 'weapon', label: 'Weapons', test: (r) => (r.type === 'weapon' && !bomb(r) && !has(r, 'consumable') && !(staff(r) && magic(r))) || r.type === 'ammo',
    sub: [['simple', 'Simple', (r) => r.cat === 'simple'], ['martial', 'Martial', (r) => r.cat === 'martial'], ['advanced', 'Advanced', (r) => r.cat === 'advanced'],
      ['unarmed', 'Unarmed', (r) => r.cat === 'unarmed'], ['melee', 'Melee', (r) => r.type === 'weapon' && !(r.range > 0)], ['ranged', 'Ranged', (r) => r.type === 'weapon' && r.range > 0],
      ['ammo', 'Ammunition', (r) => r.type === 'ammo'], ['magic', 'Magic weapons', (r) => r.type === 'weapon' && magic(r)]] },
  { id: 'armor', label: 'Armor', test: (r) => r.type === 'armor',
    sub: [['light', 'Light', (r) => r.cat === 'light'], ['medium', 'Medium', (r) => r.cat === 'medium'], ['heavy', 'Heavy', (r) => r.cat === 'heavy'],
      ['unarmored', 'Clothing', (r) => r.cat === 'unarmored'], ['barding', 'Barding', (r) => /barding/.test(r.cat || '')], ['magic', 'Magic armor', magic]] },
  { id: 'shield', label: 'Shields', test: (r) => r.type === 'shield', sub: [['plain', 'Plain', (r) => !magic(r)], ['magic', 'Magic shields', magic]] },
  { id: 'rune', label: 'Runes', test: rune,
    sub: [['weapon', 'Weapon runes', (r) => /weapon|dagger/.test(use(r))], ['armor', 'Armor runes', (r) => /armor/.test(use(r))], ['shield', 'Shield runes', (r) => /shield/.test(use(r))],
      ['fundamental', 'Fundamental', fundamental], ['property', 'Property', (r) => !fundamental(r)]] },
  { id: 'spellheart', label: 'Spellhearts', test: spellheart },
  { id: 'alch', label: 'Alchemical', test: (r) => alch(r) && !rune(r),
    sub: withOther([['bomb', 'Bombs', bomb], ['elixir', 'Elixirs', (r) => r.cat === 'elixir'], ['mutagen', 'Mutagens', (r) => r.cat === 'mutagen'],
      ['poison', 'Poisons', (r) => r.cat === 'poison'], ['drug', 'Drugs', (r) => r.cat === 'drug'], ['ammo', 'Ammunition', (r) => r.type === 'ammo'],
      ['tool', 'Tools', (r) => !consumable(r)]]) },
  { id: 'consumable', label: 'Consumables', test: (r) => consumable(r) && !alch(r) && !wand(r),
    sub: withOther([['potion', 'Potions', (r) => has(r, 'potion')], ['scroll', 'Scrolls', (r) => r.cat === 'scroll'],
      ['talisman', 'Talismans', (r) => r.cat === 'talisman' || has(r, 'talisman')], ['oil', 'Oils', (r) => r.cat === 'oil' || has(r, 'oil')],
      ['ammo', 'Ammunition', (r) => r.type === 'ammo'], ['snare', 'Snares', (r) => r.cat === 'snare' || has(r, 'snare')], ['gadget', 'Gadgets', (r) => r.cat === 'gadget' || has(r, 'gadget')],
      ['fulu', 'Fulus', (r) => r.cat === 'fulu' || has(r, 'fulu')], ['catalyst', 'Catalysts', (r) => r.cat === 'catalyst'], ['poison', 'Poisons', (r) => r.cat === 'poison']]) },
  { id: 'wand', label: 'Wands & staves', test: (r) => wand(r) || (staff(r) && (magic(r) || r.type === 'equipment')),
    sub: [['wand', 'Wands', wand], ['staff', 'Staves', staff]] },
  { id: 'aug', label: 'Augmentations', sf: true, test: aug,
    sub: withOther([['cyber', 'Cybernetics', (r) => has(r, 'tech') && !has(r, 'magitech')], ['bio', 'Biotech', (r) => has(r, 'biotech')], ['necro', 'Necrografts', (r) => has(r, 'necrograft')], ['magitech', 'Magitech', (r) => has(r, 'magitech')]]) },
  { id: 'upgrade', label: 'Upgrades', sf: true, test: upgrade,
    sub: withOther([['weapon', 'Weapon upgrades', (r) => /weapon|launcher/.test(use(r))], ['armor', 'Armor upgrades', (r) => /armor/.test(use(r))]]) },
  { id: 'worn', label: 'Worn items', test: (r) => worn(r) && !rune(r) && !aug(r) && (r.type !== 'backpack' || magic(r)), sub: withOther(WORN_SUBS) },
  { id: 'held', label: 'Held items', test: (r) => ['equipment', 'backpack'].includes(r.type) && magic(r) && !worn(r) && !rune(r) && !spellheart(r) && !wand(r) && !staff(r) && !upgrade(r),
    sub: [['one', 'One hand', slot('held-in-one-hand', 'affixed-or-held-in-one-hand')], ['two', 'Two hands', slot('held-in-two-hands', 'held-in-one-plus-hands')],
      ['affixed', 'Affixed & applied', (r) => /^(affixed|applied|attached|sewn)/.test(use(r))], ['other', 'Other', (r) => !held(r) && !/^(affixed|applied|attached|sewn)/.test(use(r))]] },
  { id: 'gear', label: 'Gear', test: (r) => r.type === 'kit' || r.type === 'backpack' || (r.type === 'equipment' && !magic(r) && !alch(r) && !rune(r) && !worn(r) && !has(r, 'tattoo') && !upgrade(r)),
    sub: withOther([['tech', 'Tech gear', (r) => r.sys === 'sf' && has(r, 'tech')], ['kit', 'Kits', (r) => r.type === 'kit'], ['container', 'Containers', (r) => r.type === 'backpack'],
      ['tool', 'Tools', (r) => r.type === 'equipment' && /\b(tools?|toolkit|kit)\b/i.test(r.name)],
      ['material', 'Materials', (r) => has(r, 'precious') || /\b(ingot|chunk)\b/i.test(r.name)]]) },
];

// Drawer chips: "All", then one per category, each with its sub-filters (tests on drawer items, which carry .rec).
/** The categories a game's shop shows (Augmentations and Upgrades only with Starfinder). */
export const shopCats = () => SHOP_CATS.filter((c) => !c.sf || PAGE.game !== 'pf');
export const shopChips = () => [{ id: 'all', label: 'All' },
  ...shopCats().map((c) => ({ id: c.id, label: c.label, test: (x) => c.test(x.rec), sub: (c.sub || []).map(([id, label, t]) => ({ id, label, test: (x) => t(x.rec) })) }))];

// Where an item sits, for its detail line: "Worn items › Cloaks", "Weapons › Martial · Melee".
export const itemKind = (r) => {
  const c = SHOP_CATS.find((x) => x.test(r));
  if (!c) return '';
  const subs = (c.sub || []).filter(([id, , t]) => id !== 'other' && t(r)).map((x) => x[1]);
  return c.label + (subs.length ? ' › ' + subs.join(' · ') : '');
};
