// Loads the generated JSON data (public/data) and gives lookups by reference.
// A reference looks like "@feats/toughness" or "feats/toughness".

import { refParts, useSfSkills, GAMES, gameOf, hasSf, PAGE, setBuildGame, partyGameOf } from './util.js';
import { fillFormulas } from './formula.js';

export const CORE_KEYS = ['ancestries', 'heritages', 'backgrounds', 'classes', 'classfeatures', 'ancestryfeatures', 'feats', 'spells', 'actions', 'conditions', 'deities', 'domains'];
export const EXTRA_KEYS = ['equipment', 'feat-effects', 'spell-effects', 'equipment-effects'];

export { GAMES, gameOf, hasSf, setBuildGame, partyGameOf };
/** Whether a record is part of a game: Pathfinder's own; Starfinder's own and the Pathfinder ones its books reprint; or all. */
export function inGame(rec, game) {
  if (!rec) return false;
  if (game === 'both') return true;
  if (game === 'sf') return rec.sys === 'sf' || !!rec.sfShared;
  return rec.sys !== 'sf';
}

export function bucketOf(slug, n) {
  // Must match bucketOf() in tools/build-data.php (hash over UTF-8 bytes).
  const bytes = new TextEncoder().encode(slug);
  let h = 0;
  for (const b of bytes) h = (h * 31 + b) & 0x7fffffff;
  return h % n;
}

export class DB {
  constructor({ base = 'data/', fetchJson } = {}) {
    this.base = base;
    this.fetchJson = fetchJson || (async (path) => {
      const r = await fetch(this.base + path, { cache: 'default' });
      if (!r.ok) throw new Error('Could not load ' + path + ' (' + r.status + ')');
      return r.json();
    });
    this.lists = {};
    this.maps = {};
    this.textCache = {};
    this.loading = {};
    this.meta = null;
    this.traits = {};
    // Starfinder (data/sf/): loaded on top of Pathfinder when a character plays it (useStarfinder). game: what list()
    // offers ('pf' until setGame); get() always finds any loaded record, so a character keeps whatever it already has.
    this.sf = null;
    this.sfMerged = {};
    this.game = 'pf';
    this.gameLists = {};
  }

  /** The game the page's lists offer; Starfinder's data is loaded first when the game includes it. */
  async setGame(game) {
    if (hasSf(game)) await this.useStarfinder();
    this.game = game;
    this.gameLists = {};
    PAGE.game = game;
    useSfSkills(hasSf(game));
    return this;
  }

  /** Starfinder's records, added to every pack loaded so far and to every pack loaded from now on. */
  async useStarfinder() {
    if (!this._sfLoading) {
      this._sfLoading = (async () => {
        this.sf = await this.fetchJson('sf/meta.json');
        await Promise.all(Object.keys(this.lists).map((k) => this._mergeSf(k)));
      })();
    }
    await this._sfLoading;
    return this;
  }

  async _mergeSf(k) {
    if (!this.sf || this.sfMerged[k]) return;
    this.sfMerged[k] = true;
    const extra = k in (this.sf.counts || {}) ? await this.fetchJson('sf/' + k + '.json').catch(() => []) : [];
    for (const r of extra) { r._pack = k; r.sys = 'sf'; this.maps[k].set(r.slug, r); }
    if (extra.length) this.lists[k] = [...this.lists[k], ...extra];
    for (const slug of this.sf.shared?.[k] || []) { const r = this.maps[k].get(slug); if (r) r.sfShared = true; }
    if (this.nameIndex) delete this.nameIndex[k];
    this.gameLists = {};
  }

  /** A character's data: Starfinder too when its game has it, or when it once had it (build.sfUsed: it may still hold
   * Starfinder picks after switching back to Pathfinder). */
  async forBuild(build) {
    const game = gameOf(build);
    if (build && build.sfUsed) await this.useStarfinder();
    return this.setGame(game);
  }

  async init() {
    this.meta = await this.fetchJson('meta.json');
    await this.load(CORE_KEYS);
    return this;
  }

  async load(keys) {
    await Promise.all(keys.map((k) => {
      if (this.lists[k]) return null;
      if (!this.loading[k]) {
        this.loading[k] = this.fetchJson(k + '.json').then((list) => {
          if (SYNTH[k]) list = [...list, ...SYNTH[k].map((r) => ({ ...r }))];
          const map = new Map();
          for (const r of list) { r._pack = k; map.set(r.slug, r); }
          this.lists[k] = list;
          this.maps[k] = map;
          this.gameLists = {};
          return this.sf ? this._mergeSf(k) : null;
        });
      }
      return this.loading[k];
    }));
  }

  async loadTraits() {
    if (!this._traits) this._traits = this.fetchJson('traits.json').then((t) => (this.traits = t));
    return this._traits;
  }

  has(key) { return !!this.lists[key]; }
  /** The records of a pack the page's game offers (all of them for a Pathfinder game with no Starfinder loaded). */
  list(key) {
    const all = this.lists[key] || [];
    // Packs Starfinder has nothing of its own for (creatures, domains, relic gifts…) are the same in every game.
    if (!this.sf || this.game === 'both' || !(key in (this.sf.counts || {}))) return all;
    return this.gameLists[key] || (this.gameLists[key] = all.filter((r) => inGame(r, this.game)));
  }
  /** Every record of a pack, whatever the game. */
  listAll(key) { return this.lists[key] || []; }

  get(ref) {
    if (!ref) return null;
    const [pack, slug] = refParts(ref);
    if (!pack) return null;
    return this.maps[pack]?.get(slug) || null;
  }

  /** Find by slug in several packs (used for "slugsAsValues" choices). */
  findSlug(slug, packs) {
    for (const p of packs) {
      const r = this.maps[p]?.get(slug);
      if (r) return r;
    }
    return null;
  }

  /** Find by display name (case-insensitive) in several packs. */
  findName(name, packs) {
    const n = String(name).toLowerCase();
    this.nameIndex = this.nameIndex || {};
    for (const p of packs) {
      if (!this.lists[p]) continue;
      if (!this.nameIndex[p]) { const m = new Map(); for (const r of this.lists[p]) if (!m.has(r.name.toLowerCase())) m.set(r.name.toLowerCase(), r); this.nameIndex[p] = m; }
      const r = this.nameIndex[p].get(n);
      if (r) return r;
    }
    return null;
  }

  async text(ref) {
    const [pack, slug] = refParts(ref);
    if (!pack) return '';
    // Records that carry their own text (relic gifts, the site's own items).
    const own = this.maps[pack]?.get(slug);
    if (own && own.html) return fillFormulas(own.html, this.formulaVars);
    // A Starfinder record's text is in data/sf/text/.
    const sf = own && own.sys === 'sf' ? 'sf/' : '';
    const n = (sf ? this.sf : this.meta)?.textBuckets?.[pack] || 4;
    const b = bucketOf(slug, n);
    const key = sf + pack + '/' + b;
    if (!this.textCache[key]) {
      this.textCache[key] = this.fetchJson(sf + 'text/' + pack + '/' + b + '.json').catch(() => ({}));
    }
    const m = await this.textCache[key];
    // On a character's pages, formulas that need the character ("half level d6") come back worked out.
    return fillFormulas(m[slug] || '', this.formulaVars);
  }
}

// The site's own items, added to the Foundry ones: the personal relic (a relic of the character's own: its name, aspects and
// gifts are kept on the item in the inventory, it.relic). No price: it's made in the shop, not bought (_synth keeps it out
// of plain item lists).
const SYNTH = {
  equipment: [{ slug: 'personal-relic', name: 'Personal Relic', type: 'equipment', level: 1, price: null, bulk: 'L', rarity: 'unique', traits: ['magical', 'relic'],
    usage: 'held-in-one-hand', _synth: true, src: '2nd Person Gaming', lic: '',
    html: '<p>A relic of your own: an heirloom, a holy symbol, a blade from a fallen friend. It grows with you, gaining gifts from up to two aspects as you level: a minor gift at 1st and 5th level, a major gift at 9th and 13th, and a grand gift at 17th.</p><p>Name it and choose its gifts with <b>Edit relic</b> in your Equipment. Gifts you activate appear among your Items actions.</p>' },
    // Armor a kineticist's impulse makes (kinetic: the feat). Never sold: worn from the sheet's Equipment while the impulse lasts.
    { slug: 'kinetic-metal-carapace', name: 'Metal Carapace', type: 'armor', kinetic: 'metal-carapace', level: 1, price: null, bulk: 2, cat: 'medium', group: 'plate',
      runes: { potency: 0, property: [], resilient: 0 }, ac: 3, dexCap: 2, str: 2, checkPen: -2, speedPen: -5, traits: ['noisy'], rarity: 'common', _synth: true, src: 'Metal Carapace impulse', lic: '',
      html: '<p>Armor made by the <b>Metal Carapace</b> impulse: medium armor that uses your highest armor proficiency. Your own armor\'s bonuses and magic are suppressed; its potency and resilient runes carry over to the carapace.</p><p>It lasts 10 minutes, and shatters if a critical hit damages you. Wear it, and take its rusty steel shield, from <b>Impulse armor</b> in your Equipment.</p>' },
    { slug: 'kinetic-armor-in-earth', name: 'Armor in Earth', type: 'armor', kinetic: 'armor-in-earth', level: 1, price: null, bulk: 1, cat: 'medium', group: 'plate',
      runes: { potency: 0, property: [], resilient: 0 }, ac: 4, dexCap: 1, str: 3, checkPen: -2, speedPen: -10, traits: [], rarity: 'common', _synth: true, src: 'Armor in Earth impulse', lic: '',
      html: '<p>Stone armor made by the <b>Armor in Earth</b> impulse: medium armor that uses your highest armor proficiency, with its armor specialization effect (plate: resistance to slashing). From 3rd level it is heavy armor with AC +5 and the bulwark trait.</p><p>Your own armor\'s bonuses and magic are suppressed; its potency and resilient runes carry over. It lasts 10 minutes. Wear it from <b>Impulse armor</b> in your Equipment.</p>' },
    { slug: 'kinetic-rusty-shield', name: 'Rusty Steel Shield', type: 'shield', kinetic: 'metal-carapace', level: 1, price: null, bulk: 0, ac: 2, shieldAc: 2, hardness: 5, hp: 20,
      runes: { reinforcing: 0 }, traits: [], rarity: 'common', _synth: true, src: 'Metal Carapace impulse', lic: '',
      html: '<p>The steel shield <b>Metal Carapace</b> can make in a free hand. You can Shield Block with it even without the feat, and its hand still counts as free for impulses. It crumbles if it breaks or leaves your grasp. Every 3 levels after 1st its Hardness rises by 1 and its HP by 4.</p>' },
    // Solarian's Solar Shield feat (Starfinder): there whenever no other shield is held.
    { slug: 'kinetic-solar-shield', name: 'Solar Shield', type: 'shield', kinetic: 'solar-shield', level: 1, price: null, bulk: 0, ac: 1, shieldAc: 1, hardness: 1, hp: 7,
      runes: { reinforcing: 0 }, traits: [], rarity: 'common', _synth: true, src: 'Solar Shield feat', lic: '',
      html: '<p>The small shield of stellar energy from <b>Solar Shield</b>. It needs no hand. Raise it for +1 AC, and Shield Block with it while it is raised.</p><p>Hardness: half your level, rounded up. HP: 5 plus twice your level. It can\'t be broken, but once destroyed you can\'t make a new one for 10 minutes. It vanishes while you are unattuned.</p>' }],
};
/** A kineticist impulse's armor or shield at a character level (Armor in Earth turns heavy at 3rd; the rusty shield toughens every 3 levels). */
export function kineticGear(rec, level) {
  if (!rec || !rec.kinetic) return rec;
  if (rec.slug === 'kinetic-armor-in-earth' && level >= 3) return { ...rec, cat: 'heavy', ac: 5, traits: ['bulwark'] };
  if (rec.slug === 'kinetic-solar-shield') return { ...rec, hardness: Math.ceil(level / 2), hp: 5 + 2 * level };
  if (rec.slug === 'kinetic-rusty-shield') { const n = Math.max(0, Math.floor((level - 1) / 3)); return { ...rec, hardness: 5 + n, hp: 20 + 4 * n }; }
  return rec;
}

export function refOf(rec) {
  return rec ? '@' + rec._pack + '/' + rec.slug : null;
}
