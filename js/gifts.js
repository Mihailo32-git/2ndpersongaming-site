// What a GM sends to the party's characters: money, items, a message. It waits on the server until the character's sheet has
// taken it. The sheet keeps the ids it took in build.gifts, saved together with the money and items, so nothing is lost or
// added twice when a connection drops halfway.
import { api } from './store.js';
import { modal, toast, h, esc } from './ui.js';
import { openDrawer } from './drawer.js';
import { formatPrice, formatMoney, inCredits, PAGE, titleCase } from './util.js';
import { refOf } from './data.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const itemName = (db, i) => `${i.qty > 1 ? i.qty + ' × ' : ''}${db.get(i.ref)?.name || titleCase(String(i.ref).split('/').pop())}`;
export const giftTitle = (g) => (g.cp ? 'Payment received' : g.items.length ? (g.items.length > 1 || g.items[0].qty > 1 ? 'Items received' : 'Item received') : 'Message');
/** "30,000 credits, 2 × Minor Healing Potion" */
export const giftWhat = (db, g) => [g.cp ? formatPrice(g.cp) : '', ...g.items.map((i) => itemName(db, i))].filter(Boolean).join(', ');

/** Puts gifts on a character. Returns the ones that weren't on it yet. */
export function applyGifts(build, gifts, db) {
  const had = new Set((build.gifts || []).map((g) => g.id)), fresh = gifts.filter((g) => !had.has(g.id));
  for (const g of fresh) {
    if (g.cp) build.money = (build.money || 0) + g.cp;
    for (const i of g.items) {
      const rec = db.get(i.ref), single = rec && ['weapon', 'armor', 'shield'].includes(rec.type) && !(rec.traits || []).includes('consumable');
      const same = !single && build.inventory.find((x) => x.ref === i.ref && !x.spell && !x.in);
      if (same) same.qty = (same.qty || 1) + i.qty;
      else for (let n = single ? Math.min(i.qty, 20) : 1; n > 0; n--) build.inventory.push({ id: Math.random().toString(36).slice(2, 10), ref: i.ref, qty: single ? 1 : i.qty, equipped: false, invested: false });
    }
  }
  if (fresh.length) build.gifts = [...(build.gifts || []), ...fresh].slice(-40);
  return fresh;
}
/** The notification: stays until it's closed. */
export function giftCard({ title, what = '', from = '', note = '', foot = '', action = '', onAction = null }) {
  let box = $('#gifts');
  if (!box) { box = h('<div id="gifts" role="status" aria-live="polite"></div>'); document.body.appendChild(box); }
  const el = h(`<div class="gift"><div class="gift-k">${esc(title)}</div>${what ? `<div class="gift-what">${esc(what)}</div>` : ''}${from ? `<div class="gift-from">From ${esc(from)}</div>` : ''}${note ? `<div class="gift-note">${esc(note)}</div>` : ''}
    <div class="gift-foot"><span class="muted small">${esc(foot)}</span><button type="button" class="btn small primary">${esc(action || 'OK')}</button></div></div>`);
  $('button', el).onclick = () => { el.remove(); if (onAction) onAction(); };
  box.appendChild(el);
  try { if (navigator.vibrate) navigator.vibrate([120, 60, 120]); } catch (e) { /* not allowed */ }
}
/** The sheet: looks for gifts every few seconds while it's open, and when it comes back into view.
 *  save(): saves the build, resolving to true once the server has it. */
export function watchGifts({ id, build, db, save, onNew }) {
  let busy = false;
  const look = async () => {
    if (busy || document.hidden) return;
    busy = true;
    try {
      const gifts = (await api('gifts', null, { id: id() })).gifts || [];
      if (!gifts.length) return;
      const fresh = applyGifts(build, gifts, db);
      if (fresh.length) {
        onNew(fresh);
        for (const g of fresh) giftCard({ title: giftTitle(g), what: giftWhat(db, g), from: g.from, note: g.note, foot: g.cp ? `You now have ${formatMoney(build.money)}` : g.items.length ? 'Added to your inventory' : '' });
      }
      // Only told "received" when it is safely saved; until then the server keeps it, and build.gifts stops a second one.
      if (await save()) await api('gift_ack', { character_id: id(), ids: gifts.map((g) => g.id) });
    } catch (e) { /* offline or logged out: the next look tries again */ } finally { busy = false; }
  };
  setInterval(look, 8000);
  document.addEventListener('visibilitychange', look);
  look();
}
/** What this character was sent, newest first, for the Money window. */
export const giftLog = (db, build) => (!(build.gifts || []).length ? '' : `<details class="money-set gift-log"><summary>Received from your GM</summary>${[...build.gifts].reverse().map((g) => `<div class="gift-row"><b>${esc(giftWhat(db, g) || 'Message')}</b><span class="muted small">${[g.from && 'From ' + esc(g.from), esc(g.note), g.at ? esc(new Date(g.at).toLocaleDateString()) : ''].filter(Boolean).join(' · ')}</span></div>`).join('')}</details>`);

/** The GM's window. members: [{id, name}] */
export function openSendGift({ db, party, members }) {
  const UNIT = PAGE.money === 'credits' || (!PAGE.money && PAGE.game === 'sf') ? { credits: 10 } : PAGE.money === 'gold' || PAGE.game === 'pf' ? { gp: 100, sp: 10, cp: 1 } : { gp: 100, sp: 10, cp: 1, credits: 10 };
  const f = { to: new Set(members.map((m) => m.id)), amount: '', unit: inCredits() ? 'credits' : 'gp', split: false, items: [], from: '', note: '' };
  let sent = [], timer = null;
  const m = modal('Send to players', { wide: true, onClose: () => clearInterval(timer) });
  const total = () => Math.max(0, Math.round((Number(f.amount) || 0) * UNIT[f.unit]));
  const each = () => (f.split && f.to.size ? Math.floor(total() / f.to.size) : total());
  const ready = () => f.to.size && (each() || f.items.length || f.note.trim());
  const label = () => {
    if (!f.to.size) return 'Choose who gets it';
    const what = giftWhat(db, { cp: each(), items: f.items }) || (f.note.trim() ? 'the message' : '');
    const who = f.to.size === members.length && members.length > 1 ? 'everyone' : f.to.size === 1 ? members.find((x) => f.to.has(x.id)).name : `${f.to.size} players`;
    return what ? `Send ${what}${f.to.size > 1 && (each() || f.items.length) ? ' each' : ''} to ${who}` : 'Add money, an item or a message';
  };
  const btn = () => { const b = $('#gSend', m.body); b.textContent = label(); b.disabled = !ready(); };
  const drawSent = () => {
    const el = $('#gSent', m.body); if (!el) return;
    el.innerHTML = sent.length ? `<h3 class="inv-h">Sent</h3>${sent.map((g) => `<div class="gm-mem"><span><b>${esc(giftWhat(db, g) || 'Message')}</b> <span class="muted small">to ${esc(g.name)}${g.from ? ' · from ' + esc(g.from) : ''}${g.note ? ' · ' + esc(g.note.length > 60 ? g.note.slice(0, 60) + '…' : g.note) : ''}</span></span>${g.got ? '<span class="small gift-got">Received</span>' : `<span class="row" style="gap:8px;flex:none"><span class="small muted">Waiting</span><button type="button" class="btn small" data-gback="${esc(g.id)}">Take back</button></span>`}</div>`).join('')}` : '';
    $$('[data-gback]', el).forEach((b) => (b.onclick = async () => {
      try { await api('gift_cancel', { party: party.id, id: b.dataset.gback }); toast('Taken back', 'ok'); } catch (e) { toast(e.message, 'error'); }
      loadSent();
    }));
  };
  const loadSent = async () => { try { sent = (await api('party_gifts', null, { id: party.id })).gifts || []; drawSent(); } catch (e) { /* offline */ } };
  const draw = () => {
    m.body.innerHTML = `
      <div class="gift-to" role="group" aria-label="Who gets it">${members.map((x) => `<button type="button" class="chip-btn ${f.to.has(x.id) ? 'on' : ''}" aria-pressed="${f.to.has(x.id)}" data-gto="${esc(x.id)}">${esc(x.name)}</button>`).join('')}</div>
      <div class="row gift-money"><label class="field"><span>Money</span><input type="number" id="gAmt" min="0" step="any" inputmode="decimal" placeholder="0" value="${esc(f.amount)}"></label>
        ${Object.keys(UNIT).length > 1 ? `<label class="field"><span>In</span><select id="gUnit">${Object.keys(UNIT).map((u) => `<option ${u === f.unit ? 'selected' : ''}>${u}</option>`).join('')}</select></label>` : `<span class="gift-unit">${Object.keys(UNIT)[0]}</span>`}</div>
      <label class="check small"><input type="checkbox" id="gSplit" ${f.split ? 'checked' : ''}> Split the money between them (otherwise each gets this much)</label>
      ${f.items.map((i, n) => `<div class="gm-mem"><span><b>${esc(db.get(i.ref)?.name || i.ref)}</b></span><span class="row" style="gap:8px;flex:none"><input type="number" min="1" max="999" value="${i.qty}" data-gqty="${n}" aria-label="How many" style="width:70px"><button type="button" class="btn small" data-gdel="${n}">Remove</button></span></div>`).join('')}
      <button type="button" class="btn small" id="gItem" style="margin:10px 0">+ Add an item</button>
      <label class="field"><span>From (optional)</span><input type="text" id="gFrom" maxlength="80" placeholder="e.g. AbadarCorp" value="${esc(f.from)}"></label>
      <label class="field"><span>Message (optional)</span><textarea id="gNote" maxlength="500" rows="2">${esc(f.note)}</textarea></label>
      <button type="button" class="btn primary block" id="gSend"></button>
      <div id="gSent"></div>`;
    $$('[data-gto]', m.body).forEach((b) => (b.onclick = () => { const id = b.dataset.gto; if (f.to.has(id)) f.to.delete(id); else f.to.add(id); b.classList.toggle('on', f.to.has(id)); b.setAttribute('aria-pressed', String(f.to.has(id))); btn(); }));
    const on = (sel, ev, fn) => { const el = $(sel, m.body); if (el) el[ev] = (e) => { fn(e.target); btn(); }; };
    on('#gAmt', 'oninput', (t) => { f.amount = t.value; }); on('#gUnit', 'onchange', (t) => { f.unit = t.value; }); on('#gSplit', 'onchange', (t) => { f.split = t.checked; });
    on('#gFrom', 'oninput', (t) => { f.from = t.value; }); on('#gNote', 'oninput', (t) => { f.note = t.value; });
    $$('[data-gqty]', m.body).forEach((i) => (i.oninput = () => { f.items[Number(i.dataset.gqty)].qty = Math.max(1, Math.min(999, Math.floor(Number(i.value) || 1))); btn(); }));
    $$('[data-gdel]', m.body).forEach((b) => (b.onclick = () => { f.items.splice(Number(b.dataset.gdel), 1); draw(); }));
    $('#gItem', m.body).onclick = () => openDrawer({
      title: 'Add an item', db, placeholder: 'Search items…',
      items: db.list('equipment').map((r) => ({ key: refOf(r), name: r.name, level: r.level, rarity: r.rarity, rec: r, meta: [titleCase(r.type), r.price ? formatPrice(r.price, r) : ''].filter(Boolean).join(' · ') })).sort((a, b) => a.name.localeCompare(b.name)),
      detail: (x) => `<h3>${esc(x.name)}</h3><p class="muted small">Level ${x.level || 0} · ${esc(x.meta)}</p>`, textRef: (x) => x.key, pickLabel: (x) => 'Add ' + x.name,
      onPick: (x) => { const had = f.items.find((i) => i.ref === x.key); if (had) had.qty++; else if (f.items.length < 20) f.items.push({ ref: x.key, qty: x.rec.per > 1 ? x.rec.per : 1 }); draw(); },
    });
    $('#gSend', m.body).onclick = async (e) => {
      const what = label().replace(/^Send /, '');
      e.target.disabled = true;
      try {
        await api('gift_send', { party: party.id, to: [...f.to], cp: each(), items: f.items, from: f.from.trim(), note: f.note.trim() });
        toast('Sent ' + what, 'ok'); f.amount = ''; f.items = []; f.note = ''; draw(); await loadSent();
      } catch (err) { toast(err.message, 'error'); btn(); }
    };
    btn(); drawSent();
  };
  draw(); loadSent(); timer = setInterval(loadSent, 5000);
}
