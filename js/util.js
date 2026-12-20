// Small shared helpers.

export const ATTRS = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
export const ATTR_NAMES = { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' };
export const SKILLS = {
  acrobatics: 'dex', arcana: 'int', athletics: 'str', crafting: 'int', deception: 'cha', diplomacy: 'cha',
  intimidation: 'cha', medicine: 'wis', nature: 'wis', occultism: 'int', performance: 'cha', religion: 'wis',
  society: 'int', stealth: 'dex', survival: 'wis', thievery: 'dex',
};
// Starfinder's two extra skills. SKILLS gains them (in alphabetical order) while a Starfinder or mixed game is on
// (DB.setGame), so every list of skills on the page includes them; Pathfinder-only pages never see them.
export const SF_SKILLS = { computers: 'int', piloting: 'dex' };
// Games: Pathfinder (pf, the default), Starfinder (sf) or both mixed. A character's game is build.game.
export const GAMES = { pf: 'Pathfinder', sf: 'Starfinder', both: 'Pathfinder & Starfinder' };
export const gameOf = (build) => (build && (build.game === 'sf' || build.game === 'both') ? build.game : 'pf');
export const hasSf = (game) => game === 'sf' || game === 'both';
/** Set a character's game (Pathfinder is the default, so it isn't stored). Returns whether it changed. */
export function setBuildGame(build, game) {
  if (!GAMES[game] || game === gameOf(build)) return false;
  if (game === 'pf') delete build.game; else build.game = game;
  if (hasSf(game)) build.sfUsed = true;
  return true;
}
/** The game a character's party set (the server sends it with the character), if any. */
export const partyGameOf = (rec) => (rec && GAMES[rec.partyGame] ? rec.partyGame : null);
/** The slugs of a character's items; Starfinder's own version of a Pathfinder feature or feat ("signature-spells-sf")
 * also counts as the Pathfinder slug, so rules keyed to it (Signature Spells, Cantrip Expansion…) work for both. */
export const ownedSlugsOf = (items) => new Set((items || []).flatMap((i) => (i.rec.sys === 'sf' && /-sf$/.test(i.rec.slug) ? [i.rec.slug, i.rec.slug.slice(0, -3)] : [i.rec.slug])));
/** The game the page's lists offer (set by DB.setGame): in a mixed game, Starfinder options get a badge. */
export const PAGE = { game: 'pf' };
const PF_SKILL_TABLE = {};
/** A character's skills (with Starfinder's when its game has them), alphabetical. */
export function skillsFor(game) {
  if (!Object.keys(PF_SKILL_TABLE).length) for (const k of Object.keys(SKILLS)) if (!(k in SF_SKILLS)) PF_SKILL_TABLE[k] = SKILLS[k];
  if (!hasSf(game)) return PF_SKILL_TABLE;
  const all = { ...PF_SKILL_TABLE, ...SF_SKILLS }, out = {};
  for (const k of Object.keys(all).sort()) out[k] = all[k];
  return out;
}
export function useSfSkills(on) {
  const all = { ...SKILLS, ...SF_SKILLS };
  for (const k of Object.keys(SKILLS)) delete SKILLS[k];
  for (const k of Object.keys(all).sort()) if (on || !(k in SF_SKILLS)) SKILLS[k] = all[k];
}
export const SAVES = { fortitude: 'con', reflex: 'dex', will: 'wis' };
export const RANKS = ['Untrained', 'Trained', 'Expert', 'Master', 'Legendary'];
export const RANK_LETTER = ['U', 'T', 'E', 'M', 'L'];

export function sluggify(s) {
  return String(s).toLowerCase().replace(/['’‘`]/g, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
}
export function camelCase(slug) {
  return String(slug).replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase());
}
export function titleCase(s) {
  return String(s).replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}
export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
export function signed(n) {
  n = Number(n) || 0;
  return (n >= 0 ? '+' : '') + n;
}
export function rankBonus(rank, level) {
  return rank > 0 ? rank * 2 + level : 0;
}
/** A price (in copper) as coins, or in credits (1 credit = 1 sp) in a Starfinder game and for Starfinder items in a mixed
 * one. rec: the item, when it is an item's price. */
export function formatPrice(cp, rec) {
  if (PAGE.game === 'sf' || (PAGE.game === 'both' && rec && rec.sys === 'sf')) return formatCredits(cp);
  cp = Math.round(cp || 0);
  if (cp === 0) return '—';
  const gp = Math.floor(cp / 100), sp = Math.floor((cp % 100) / 10), c = cp % 10;
  const parts = [];
  if (gp) parts.push(gp.toLocaleString() + ' gp');
  if (sp) parts.push(sp + ' sp');
  if (c) parts.push(c + ' cp');
  return parts.join(' ');
}
export function formatCredits(cp) {
  cp = Math.round(cp || 0);
  if (cp === 0) return '—';
  const c = cp / 10;
  return (Number.isInteger(c) ? c.toLocaleString() : c.toLocaleString(undefined, { maximumFractionDigits: 1 })) + (c === 1 ? ' credit' : ' credits');
}
/** Money as the wallet shows it: credits in a Starfinder game, else gold, silver and copper. */
export const walletCoins = (cp) => (PAGE.game === 'sf' ? [['credits', Math.floor((cp || 0) / 10)]] : [['gp', Math.floor((cp || 0) / 100)], ['sp', Math.floor(((cp || 0) % 100) / 10)], ['cp', (cp || 0) % 10]]);
/** What one unit of each wallet coin is worth, in copper. */
export const COIN_CP = { gp: 100, sp: 10, cp: 1, credits: 10 };
export function formatBulk(b) {
  if (!b) return '—';
  const whole = Math.floor(b + 1e-9), light = Math.round((b - whole) * 10);
  if (!whole) return light + 'L';
  return whole + (light ? ` ${light}L` : '');
}
export function uid() {
  return Math.random().toString(36).slice(2, 10);
}
export function deepClone(o) {
  return JSON.parse(JSON.stringify(o));
}
export function refParts(ref) {
  const r = String(ref || '').replace(/^@/, '');
  const i = r.indexOf('/');
  return i < 0 ? [null, r] : [r.slice(0, i), r.slice(i + 1)];
}

/**
 * Combine modifiers the PF2e way: bonuses of the same type don't stack (highest wins),
 * penalties of the same type don't stack (worst wins), untyped always stack.
 * mods: [{label, value, type}] -> {total, used:[...]}
 */
export function stackMods(mods) {
  const best = {}, worst = {};
  const used = [];
  for (const m of mods) {
    if (!m || !m.value) continue;
    const t = m.type || 'untyped';
    if (t === 'untyped') { used.push(m); continue; }
    if (m.value > 0) { if (!best[t] || m.value > best[t].value) best[t] = m; }
    else if (!worst[t] || m.value < worst[t].value) worst[t] = m;
  }
  used.push(...Object.values(best), ...Object.values(worst));
  return { total: used.reduce((s, m) => s + m.value, 0), used };
}

/** One name per Lore skill: "Underworld" (a saved pick, "lore:Underworld") and "Underworld Lore" are the same skill. */
export const loreName = (n) => (/\blore$/i.test(String(n).trim()) ? String(n).trim() : String(n).trim() + ' Lore');
