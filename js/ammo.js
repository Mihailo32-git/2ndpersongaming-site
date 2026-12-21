// Starfinder ammunition. A gun loads projectile rounds into its magazine (it.loaded counts them), or runs on one battery or
// chem tank, which stays in the inventory with in: <the gun's id> and keeps its own charges (it.charges; unset = full).
// Each shot spends the gun's expend. A battery can use batteries up to the gun's grade, and can be recharged; a chem tank
// can't, and is used up when it runs dry. (Player Core: Magazine, Expend.)

import { GRADES, gradeOf } from './grades.js';

const POWER = ['battery', 'chem-tank'];
const uid = () => Math.random().toString(36).slice(2, 10);

/** What a weapon loads: { type, cap, expend, power } (cap: rounds it holds; a battery or chem gun holds one). Null for
 *  weapons without a magazine (melee, thrown, built-in ammunition). */
export function ammoOf(rec) {
  if (!rec || rec.type !== 'weapon' || !rec.ammo || rec.ammo.builtIn || !rec.ammo.type) return null;
  return { type: rec.ammo.type, cap: Math.max(1, rec.ammo.cap || 1), expend: Math.max(1, rec.expend || 1), power: POWER.includes(rec.ammo.type) };
}
/** An ammunition item's kind: 'battery', 'chem-tank', 'projectile-ammo'… (null for anything else). */
export const ammoKind = (rec) => (rec && rec.type === 'ammo' && rec.sys === 'sf' ? rec.base || null : null);
export const isPower = (rec) => POWER.includes(ammoKind(rec));
export const rechargeable = (rec) => ammoKind(rec) === 'battery';
/** A battery's or chem tank's grade, from its name (Battery (Tactical)). */
export const powerGrade = (rec) => (/-(commercial|tactical|advanced|superior|elite|ultimate|paragon)$/.exec(rec?.slug || '') || [])[1] || 'commercial';
export const chargesMax = (rec) => Math.max(0, rec?.uses || 0);
export const chargesOf = (it, rec) => Math.max(0, Math.min(it.charges ?? chargesMax(rec), chargesMax(rec)));
const KIND_WORD = { battery: 'charges', 'chem-tank': 'chem', 'projectile-ammo': 'rounds' };
export const unitWord = (type) => KIND_WORD[type] || 'shots';

/** The weapon's magazine now: { type, power, expend, n, max, unit, source (the loaded battery item), sourceRec }. */
export function magazine(inv, it, db) {
  const rec = db.get(it.ref), a = ammoOf(rec);
  if (!a) return null;
  if (!a.power) return { ...a, n: Math.max(0, Math.min(it.loaded || 0, a.cap)), max: a.cap, unit: unitWord(a.type), source: null };
  const source = inv.find((x) => x.in === it.id && isPower(db.get(x.ref))) || null;
  const sourceRec = source && db.get(source.ref);
  return { ...a, n: source ? chargesOf(source, sourceRec) : 0, max: source ? chargesMax(sourceRec) : 0, unit: unitWord(a.type), source, sourceRec };
}

/** Fire once: spend the weapon's expend. Returns { ok, n, msg }. A chem tank that runs dry is used up. */
export function fire(inv, it, db) {
  const m = magazine(inv, it, db);
  if (!m) return { ok: false, inv, msg: "This weapon doesn't use ammunition." };
  if (m.power && !m.source) return { ok: false, inv, msg: `No ${m.type === 'chem-tank' ? 'chem tank' : 'battery'} loaded: reload first.` };
  if (m.n < m.expend) return { ok: false, inv, msg: `Not enough ${m.unit} left (${m.n}, a shot needs ${m.expend}): reload first.` };
  const left = m.n - m.expend;
  if (!m.power) { it.loaded = left; return { ok: true, inv, n: left, max: m.max, unit: m.unit }; }
  m.source.charges = left;
  if (!left && !rechargeable(m.sourceRec)) inv = inv.filter((x) => x !== m.source);
  return { ok: true, inv, n: left, max: m.max, unit: m.unit, usedUp: !left && !rechargeable(m.sourceRec) };
}

/** What you could reload with: your ammunition of the kind the weapon takes (batteries up to its grade), fullest first. */
export function reloadChoices(inv, it, db) {
  const rec = db.get(it.ref), a = ammoOf(rec);
  if (!a) return [];
  const top = GRADES.indexOf(gradeOf(it, rec) || 'commercial');
  return inv.filter((x) => !x.in && x.id !== it.id).map((x) => ({ x, rec: db.get(x.ref) }))
    .filter((c) => ammoKind(c.rec) === a.type && (!a.power || GRADES.indexOf(powerGrade(c.rec)) <= top))
    .map((c) => ({ ...c, n: a.power ? chargesOf(c.x, c.rec) : (c.x.qty || 1), max: a.power ? chargesMax(c.rec) : null }))
    .sort((p, q) => q.n - p.n || (p.rec.name > q.rec.name ? 1 : -1));
}
/** Batteries too strong for this weapon's grade (to say why they aren't offered). */
export function tooStrong(inv, it, db) {
  const rec = db.get(it.ref), a = ammoOf(rec);
  if (!a || !a.power) return [];
  const top = GRADES.indexOf(gradeOf(it, rec) || 'commercial');
  return inv.filter((x) => !x.in).map((x) => db.get(x.ref)).filter((r) => ammoKind(r) === a.type && GRADES.indexOf(powerGrade(r)) > top);
}

/** Put a battery or chem tank back in the inventory: a full one joins a stack of the same kind. */
function stow(inv, b, db) {
  delete b.in;
  const rec = db.get(b.ref);
  if (!rechargeable(rec) && chargesOf(b, rec) === 0) return inv.filter((x) => x !== b);
  if (chargesOf(b, rec) >= chargesMax(rec)) {
    const stack = inv.find((x) => x !== b && x.ref === b.ref && !x.in && x.charges == null);
    if (stack) { stack.qty = (stack.qty || 1) + (b.qty || 1); return inv.filter((x) => x !== b); }
    delete b.charges;
  }
  return inv;
}

/** Reload from one of reloadChoices' items. Rounds: fill the magazine from that stack. A battery or chem tank: swap it
 *  in (taking one from a stack), and the one that was in goes back to the inventory. Returns { inv, msg }. */
export function reload(inv, it, choiceId, db) {
  const rec = db.get(it.ref), a = ammoOf(rec);
  const src = inv.find((x) => x.id === choiceId);
  if (!a || !src) return { inv, msg: '' };
  const srec = db.get(src.ref);
  if (!a.power) {
    const n = Math.min(a.cap - Math.min(it.loaded || 0, a.cap), src.qty || 1);
    it.loaded = Math.min(it.loaded || 0, a.cap) + n;
    src.qty = (src.qty || 1) - n;
    if (src.qty <= 0) inv = inv.filter((x) => x !== src);
    it.ammoRef = src.ref;
    return { inv, msg: `Loaded ${n} ${srec.name.toLowerCase().includes('ammo') ? 'rounds' : srec.name} · ${it.loaded}/${a.cap}` };
  }
  const old = inv.find((x) => x.in === it.id && isPower(db.get(x.ref)));
  let piece = src;
  if ((src.qty || 1) > 1) {
    src.qty -= 1;
    piece = { id: uid(), ref: src.ref, qty: 1, equipped: false, invested: false };
    if (src.charges != null) piece.charges = src.charges;
    inv = [...inv, piece];
  }
  piece.in = it.id;
  if (old) inv = stow(inv, old, db);
  return { inv, msg: `${srec.name} loaded · ${chargesOf(piece, srec)}/${chargesMax(srec)} ${unitWord(a.type)}` };
}
/** Take the battery or chem tank out, or unload the rounds back into the inventory. */
export function unload(inv, it, db) {
  const rec = db.get(it.ref), a = ammoOf(rec);
  if (!a) return inv;
  if (a.power) { const old = inv.find((x) => x.in === it.id && isPower(db.get(x.ref))); return old ? stow(inv, old, db) : inv; }
  const n = Math.min(it.loaded || 0, a.cap);
  it.loaded = 0;
  if (!n) return inv;
  const ref = it.ammoRef || '@equipment/projectile-ammo';
  const stack = inv.find((x) => x.ref === ref && !x.in);
  if (stack) stack.qty = (stack.qty || 1) + n;
  else inv = [...inv, { id: uid(), ref, qty: n, equipped: false, invested: false }];
  return inv;
}
/** Recharge one battery, or every battery you carry (loaded ones too). Chem tanks can't be recharged. */
export function recharge(inv, db, id = null) {
  let n = 0;
  for (const x of inv) {
    if (id && x.id !== id) continue;
    const r = db.get(x.ref);
    if (rechargeable(r) && x.charges != null && x.charges < chargesMax(r)) { delete x.charges; n++; }
  }
  // Full again: loose ones rejoin their stacks.
  for (const x of [...inv]) if (!x.in && x.charges == null && rechargeable(db.get(x.ref))) inv = stow(inv, x, db);
  return { inv, n };
}
/** Batteries that aren't full (for a "Recharge batteries" button). */
export const drained = (inv, db) => inv.filter((x) => x.charges != null && rechargeable(db.get(x.ref)) && x.charges < chargesMax(db.get(x.ref)));
