// The inventor's innovation: what each weapon and armor modification does to the weapon or suit itself.
// The engine swaps these changed records in for the ones in your inventory, so everything that reads a weapon's traits,
// range or damage die sees the innovation as it really is.
const DIES = ['d4', 'd6', 'd8', 'd10', 'd12'];
const step = (d, n) => { const i = DIES.indexOf(d); return i < 0 ? d : DIES[Math.min(DIES.length - 1, i + n)]; };
const TYPES = { bludgeoning: 'versatile-b', piercing: 'versatile-p', slashing: 'versatile-s' };
const isThrown = (traits) => traits.some((t) => t.startsWith('thrown'));
/** Ranged the way the sheet counts it: a dagger is a melee weapon you can throw, a javelin (dart group) is ranged. */
const isRanged = (rec) => !!rec.range && (!isThrown(rec.traits || []) || rec.group === 'dart');

/** What the modification lists ask about the chosen weapon ("weapon-innovation:melee", "…:trait:agile", "…:usage:hands:1"). */
export function weaponOptions(rec, prefix) {
  // A bow takes one hand to hold and another to shoot, so it's not a one-handed weapon.
  const o = [`category:${rec.cat}`, isRanged(rec) ? 'ranged' : 'melee', 'usage:hands:' + (/two-hands/.test(rec.usage || '') ? 2 : /one-plus/.test(rec.usage || '') ? '1-plus' : 1)];
  // A combination weapon is both: melee modifications go on its melee half (and ask about that half), ranged ones on the other.
  const m = rec.melee, mine = rec.traits || [], all = m ? [...new Set([...mine.filter((t) => !/^versatile-/.test(t)), ...(m.traits || [])])] : mine;
  if (m) o.push('melee');
  if (isThrown(all)) o.push('thrown');
  const type = (m && m.type) || (rec.damage && rec.damage.type);
  if (type) o.push('damage:type:' + type);
  for (const t of all) {
    o.push('trait:' + t);
    const b = t.match(/^(.+?)-d?\d+$/); // deadly-d8 → deadly, two-hand-d10 → two-hand
    if (b) o.push('trait:' + b[1]);
  }
  if (rec.range) o.push('range-increment:' + rec.range);
  return o.map((x) => `${prefix}:${x}`);
}

// Traits a modification simply adds.
const ADD = {
  'aerodynamic-construction': ['sweep', 'versatile-s'], 'attack-refiner': ['backswing', 'forceful'], 'blunt-shot': ['concussive', 'ranged-trip'],
  'entangling-form': ['disarm', 'grapple', 'trip'], 'hampering-spikes': ['hampering', 'trip', 'versatile-p'], 'hefty-composition': ['shove', 'razing', 'versatile-b'],
  'inconspicuous-appearance': ['backstabber', 'versatile-p'], 'integrated-gauntlet': ['free-hand'], 'modular-head': ['modular'], 'segmented-frame': ['modular'],
  'momentum-enhancer': ['agile'], 'pacification-tools': ['disarm', 'hampering', 'nonlethal'], 'razor-prongs': ['tearing', 'trip', 'versatile-s'],
  'rope-shot': ['climbing', 'ranged-trip'], 'tangle-line': ['parry', 'ranged-trip', 'tethered'], 'advanced-rangefinder': ['backstabber'], 'dynamic-weighting': ['versatile-b'],
};

/** The weapon with its modifications. `sel(slug)` gives the choices made for a modification (which versatile trait, which deadly die). */
export function modifiedWeapon(rec, mods, sel) {
  sel = sel || (() => ({}));
  const has = new Set(mods), traits = [...(rec.traits || [])], notes = [], baseDie = rec.damage && rec.damage.die;
  const thrown = isThrown(traits), note = (label, text) => notes.push({ label, text });
  let range = rec.range, dieUp = 0;
  const open = () => Object.keys(TYPES).filter((t) => t !== (rec.damage && rec.damage.type) && !traits.includes(TYPES[t])).map((t) => TYPES[t]);
  const add = (t, from) => {
    if (/^versatile-/.test(t)) {
      // Versatile with a type the weapon already deals: another type instead, the one you picked or the only one left.
      const left = open();
      if (!left.includes(t)) { const pick = sel(from).versatile; t = left.includes(pick) ? pick : left.length === 1 ? left[0] : null; if (!t) { if (left.length) note('Versatile', 'This weapon already deals that type: pick another versatile trait with your GM.'); return; } }
    }
    if (!traits.includes(t)) traits.push(t);
  };
  for (const m of mods) {
    for (const t of ADD[m] || []) add(t, m);
    if (m === 'complex-simplicity') {
      dieUp = 1;
      for (const t of [sel(m).complexSimplicityFirstTrait, sel(m).complexSimplicitySecondTrait]) if (t) add(t, m);
    } else if (m === 'enhanced-damage') dieUp = 1;
    else if (m === 'dynamic-weighting') {
      // A weapon that already has a two-hand die (bastard sword) keeps the bigger of the two.
      const i = traits.findIndex((t) => /^two-hand-d\d+$/.test(t)), up = baseDie && step(baseDie, 1);
      if (up && i < 0) traits.push('two-hand-' + up); else if (up && DIES.indexOf(up) > DIES.indexOf(traits[i].slice(9))) traits[i] = 'two-hand-' + up;
      if (thrown) add('tethered', m);
    }
    else if (m === 'rope-shot') { if (thrown) add('tethered', m); }
    else if (m === 'deadly-strike') {
      const i = traits.findIndex((t) => /^deadly-d\d+$/.test(t)), now = i < 0 ? null : traits[i].slice(7);
      const d = 'deadly-' + (!now || now === 'd4' ? 'd8' : step(now, 2));
      if (i < 0) traits.push(d); else traits[i] = d;
    } else if (m === 'inconspicuous-appearance') { if (Number(rec.bulk) < 1) add('concealable', m); }
    else if (m === 'extensible-weapon') { if (traits.includes('reach')) note('Extensible Weapon', 'Its reach is 10 feet longer than yours, instead of the usual 5.'); else traits.push('reach'); }
    else if (m === 'advanced-rangefinder') { if (range) range += 20; }
    else if (m === 'omnirange-stabilizers') {
      const i = traits.findIndex((t) => /^volley-/.test(t));
      if (i >= 0) traits.splice(i, 1); else if (range) range += Math.max(50, rec.range);
    } else if (m === 'manifold-alloy') note('Manifold Alloy', 'Counts as cold iron and silver.');
    else if (m === 'impossible-alloy') note('Impossible Alloy', 'Counts as all seven skymetals: abysium, adamantine, djezet, inubrix, noqual, orichalcum and siccatite.');
    else if (m === 'pacification-tools') note('Pacification Tools', 'You choose on each attack whether it\u2019s nonlethal.');
    else if (m === 'momentum-enhancer') { if (Number(rec.reload) > 0) note('Momentum Enhancer', 'You can reload once per round as a free action.'); }
  }
  if (has.has('modular-head') || has.has('segmented-frame')) note('Modular', `Bludgeoning, piercing or slashing; an Interact action switches it.${has.has('modular-head') ? ' You can turn nonlethal on or off with the same action.' : ''}`);
  if (has.has('segmented-frame')) note('Segmented Frame', 'Interact to collapse it to light Bulk; collapsed, it\u2019s concealable.');
  return { ...rec, traits, range, innovDieUp: dieUp, innovNotes: notes };
}

/** Modifications on a weapon innovation, in the order they were picked. */
const weaponMods = (ch) => ch.items.filter((i) => i.pack === 'classfeatures' && (i.rec.tags || []).includes('weapon-innovation-modification')).map((i) => i.rec.slug);

// Which half of a combination weapon a modification goes on, when it isn't both.
const MELEE_ONLY = ['aerodynamic-construction', 'dynamic-weighting', 'entangling-form', 'extensible-weapon', 'hampering-spikes', 'hefty-composition', 'inconspicuous-appearance', 'pacification-tools', 'razor-prongs'];
const RANGED_ONLY = ['advanced-rangefinder', 'blunt-shot', 'omnirange-stabilizers', 'rope-shot'];
/** A weapon innovation, both halves of it if it's a combination weapon. */
function innovate(rec, mods, sel) {
  const m = rec.melee;
  if (!m) return modifiedWeapon(rec, mods, sel);
  const not = (list) => mods.filter((x) => !list.includes(x)), thrown = (ts) => (mods.includes('tangle-line') && !isThrown(ts || []) ? ['tangle-line'] : []);
  const gun = modifiedWeapon(rec, not([...MELEE_ONLY, ...thrown(rec.traits)]), sel);
  const half = modifiedWeapon({ name: rec.name, cat: rec.cat, bulk: rec.bulk, traits: m.traits || [], range: null, damage: { dice: 1, die: m.die, type: m.type || (rec.damage && rec.damage.type) } }, not([...RANGED_ONLY, ...thrown(m.traits)]), sel);
  return { ...gun, melee: { ...m, traits: half.traits, innovNotes: half.innovNotes }, innovDieUp: Math.max(gun.innovDieUp, half.innovDieUp) };
}

/** Marks the innovation in the computed inventory and puts its modifications on it. Returns {kind, ref, name, have}. */
export function applyInnovation(inv, ch, db) {
  const feat = (slug) => ch.items.find((i) => i.rec.slug === slug);
  const w = feat('weapon-innovation'), a = feat('armor-innovation');
  const ref = (w && w.sel && w.sel.weaponInnovation) || (a && a.sel && a.sel.armorInnovation) || null;
  if (!ref) return null;
  const rec = db.get(ref);
  if (!rec) return null;
  const mine = inv.filter((x) => x.ref === ref), i = inv.indexOf(mine.find((x) => x.equipped) || mine[0]);
  const out = { kind: w ? 'weapon' : 'armor', ref, name: rec.name, have: i >= 0 };
  if (i < 0) return out;
  const it = { ...inv[i], innovation: true };
  if (feat('rune-capacity')) it.extraRune = 1;
  if (w) {
    it.rec = innovate(it.rec, weaponMods(ch), (s) => (feat(s) || {}).sel || {});
    const dual = feat('dual-form-weapon'), dRec = dual && dual.sel && dual.sel.dualWeapon && db.get(dual.sel.dualWeapon);
    if (dRec) {
      const ms = [dual.sel.dualInitial, dual.sel.dualBreakthrough, dual.sel.dualRevolutionary].filter(Boolean).map((r) => r.split('/')[1]);
      it.secondForm = innovate(dRec, ms);
    }
  } else if (feat('heavy-construction') && it.rec.slug === 'power-suit') {
    it.rec = { ...it.rec, name: it.rec.name, cat: 'heavy', ac: 5, dexCap: 1, checkPen: -2, speedPen: -10, str: 3, bulk: 3, noSpeedPenIfStrong: true, traits: [...new Set([...(it.rec.traits || []), 'bulwark', 'entrench-melee', 'entrench-ranged'])] };
  }
  inv[i] = it;
  return out;
}

/** Puts the innovation in the inventory, worn or wielded (the class gives it to you for free). */
export function addInnovation(build, ch, db) {
  const v = ch.innovation;
  if (!v || v.have) return;
  if (v.kind === 'armor') for (const x of build.inventory) if ((db.get(x.ref) || {}).type === 'armor') x.equipped = false;
  build.inventory.push({ id: Math.random().toString(36).slice(2, 10), ref: v.ref, qty: 1, equipped: true, invested: false });
}

/** Overdrive's extra damage right now, from the effect on the sheet: {n, type} or null. */
export function overdriveDamage(ch) {
  const e = (ch.items || []).find((i) => i.rec.slug === 'effect-overdrive');
  const o = e && e.sel && e.sel.baseDamage;
  if (!o) return null;
  if (o === 'failure') return { n: 1, type: 'fire' };
  const int = (ch.attrs && ch.attrs.int) || 0, L = ch.level;
  return { n: (o === 'critical-success' ? int : Math.floor(int / 2)) + (L >= 15 ? 3 : L >= 7 ? 2 : L >= 3 ? 1 : 0), type: '' };
}

/** The four results of an Overdrive check, with what each does for this character. */
export function overdriveOutcomes(ch) {
  const int = (ch.attrs && ch.attrs.int) || 0, L = ch.level, rank = L >= 15 ? 3 : L >= 7 ? 2 : L >= 3 ? 1 : 0;
  return [
    { id: 'critical-success', label: 'Critical success', text: `+${int + rank} damage for 1 minute, then no Overdrive for 1 minute` },
    { id: 'success', label: 'Success', text: `+${Math.floor(int / 2) + rank} damage for 1 minute` },
    { id: 'failure', label: 'Failure', text: '+1 fire damage for 1 minute' },
    { id: 'critical-failure', label: 'Critical failure', text: `You take ${Math.ceil(L / 2)} fire damage, and no Overdrive for 1d4 rounds` },
  ];
}

/** What the innovation adds to its Strikes and Launches: Overdrive and the offensive boost in use, as text after the dice. */
export function innovationDamage(ch) {
  const od = overdriveDamage(ch), has = (s) => (ch.items || []).some((i) => i.rec.slug === s);
  const boost = has('offensive-boost') ? (ch.flags || {})['inventor.offensiveBoost'] : null, b = typeof boost === 'string' && !boost.includes('{') ? boost : null;
  return { flat: od && !od.type ? od.n : 0, extra: (od && od.type ? ` + ${od.n} ${od.type}` : '') + (b ? ` + 1d6 ${b}` : ''), persistent: b && has('persistent-boost') ? `1d8 persistent ${b}` : '', overdrive: !!od };
}

/** The Munitions Master's light mortar: its defenses and its Launch, by your level, class DC and modifications. */
export function lightMortar(ch) {
  const L = ch.level, int = (ch.attrs && ch.attrs.int) || 0, dc = (ch.classDC && ch.classDC.total) || 10 + L, has = (s) => ch.items.some((i) => i.rec.slug === s);
  const rank = L >= 15 ? 3 : L >= 10 ? 2 : 1, save = int + L + 2 * rank, more = innovationDamage(ch);
  const dice = 2 + Math.floor((L - 1) / 4), die = has('enhanced-damage') ? 'd8' : 'd6', notes = [];
  const note = (slug, label, text) => { if (has(slug)) notes.push({ label, text }); };
  note('contained-shrapnel', 'Contained Shrapnel', 'You choose on each Launch whether it\u2019s nonlethal.');
  note('enhanced-shrapnel', 'Enhanced Shrapnel', 'You can deal piercing or slashing damage instead.');
  note('blanching-chamber', 'Blanching Chamber', 'The ammunition counts as cold iron and silver.');
  note('impossible-alloy', 'Impossible Alloy', 'The ammunition counts as all seven skymetals.');
  note('earthbreaker', 'Earthbreaker', 'You can deal half damage and make the blast area difficult terrain.');
  note('narrow-blast', 'Narrow Blast', 'You can make it a 20-foot cone from the point of impact, straight away from you or 45 degrees to either side.');
  note('precise-blast', 'Precise Blast', `Leave up to ${Math.max(0, int)} squares out of the blast.`);
  if (more.persistent) notes.push({ label: 'Persistent Boost', text: `Also ${more.persistent}.` });
  return { dc, damage: `${dice}${die}${more.flat ? '+' + more.flat : ''} bludgeoning${more.extra}`, shape: '10-foot burst', range: 120, hp: 10 + (2 + int) * L, ac: dc, save, rank,
    hardness: L >= 15 ? 20 : L >= 10 ? 15 : L >= 5 ? 10 : 5, deploy: has('spring-loaded') ? 'free' : '1', notes, overdrive: more.overdrive };
}
