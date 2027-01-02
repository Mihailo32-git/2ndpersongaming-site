// Character sheet (Obsidian layout): header card with HP and points, defence tiles, three columns —
// attributes/conditions on the left, tabbed actions/spells/feats/inventory in the middle, skills on the right.
import { characterValues } from './formula.js';
import { DB, refOf, GAMES, setBuildGame, partyGameOf } from './data.js';
import { Engine, normalizeBuild, asObj, moveOldArch } from './engine.js';
import { Store, api } from './store.js';
import { attachPrefs, isFavFeat, toggleFavFeat, onPrefsChange } from './prefs.js';
import { SKILL_ACTIONS, CORE_BASIC, NEEDS_SPEED, BASIC_ROLLS, modeOf, costOf, originOf, ORIGIN_ORDER, skillActionRec, skillActionKey } from './actions.js';
import { mountAccount, syncLabel, saveWithConflictCheck, askConflict } from './account.js';
import { modal, toast, confirmBox, showRef, wireRefs, traitChips, traitLink, actionGlyph, rankBadge, hpPad, esc } from './ui.js';
import { ATTRS, ATTR_NAMES, SKILLS, SAVES, RANKS, signed, titleCase, formatPrice, formatMoney, formatBulk, walletCoins, PAGE, inCredits, usePageMoney, partyMoneyOf } from './util.js';
import { test, itemOptions } from './predicate.js';
import { slotRows, ordinal, spellList, isCantrip, attrLabel, spellHolder, holderName } from './casting.js';
import { openSpellPicker, rarityBadge } from './pickers.js';
import { openDrawer } from './drawer.js';
import { shopChips, itemKind } from './itemcats.js';
import { openClassGuide } from './class-guide.js';
import { renderCompanions } from './companion-ui.js';
import { addInnovation, overdriveDamage, overdriveOutcomes } from './inventor.js';
import { bloodMagic, giftRefs } from './bloodmagic.js';
import { parseFreq, freqText, effectiveFreq, isActionDup, limitedActionRefs, limitedList, RESET_TIERS, hasAlchemy, alchemyInfo, slotLeft, isAlchemyCraft, formulaFamily, innateUsedCount } from './uses.js';
import { portraitSrc, pickImage, makePortrait } from './portrait.js';
import { loadRunes, runeKind, itemRunes, materialLabel, runeRef } from './runes.js';
import { openRuneManager } from './runes-ui.js';
import { shieldStats, shieldBlock, repairHp } from './shields.js';
import { watchGifts, giftLog } from './gifts.js';
import { gradeOf, upgradeHostType } from './grades.js';
import { isMythic, hasTrait, mythicPoints, atMythic } from './mythic.js';
import { mythicPips, spendBtn, renderMythic } from './mythic-ui.js';
import { ammoKind, isPower, rechargeable, chargesOf, chargesMax, magazine, fire, reloadChoices, tooStrong, reload, unload, recharge, drained } from './ammo.js';

// Wrapped in an async function instead of top-level await so older tablet browsers (Chrome 80+) can run it.
(async () => {

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const main = $('#main');

const db = await new DB({ base: 'data/' }).init();
await Promise.all([db.load(['equipment', 'item-actions']), db.loadTraits()]); // traits: which ones can be tapped for their text
const engine = new Engine(db);
const store = await new Store().init();
attachPrefs(store); // favorite feats, shared by all characters on the account

const params = new URLSearchParams(location.search);
const shareToken = params.get('share');
const gmView = params.get('party') && params.get('member') ? { party: params.get('party'), member: params.get('member') } : null;
let charRec;
try {
  if (shareToken) charRec = await store.getShared(shareToken);
  else if (gmView) {
    // The GM opening a player's sheet from the GM screen: read-only, from the party.
    const r = await api('party', null, { id: gmView.party });
    charRec = r.members.find((m) => m.id === gmView.member);
    if (charRec) charRec.partyMoney = r.party.money;
    if (!charRec) throw new Error('This character isn’t in your party any more.');
  }
  else if (params.get('id')) charRec = await store.get(params.get('id'));
  else throw new Error('No character selected.');
} catch (e) {
  main.innerHTML = `<div class="card"><p class="bad">${esc(e.message)}</p><a class="btn" href="index.html">Back to characters</a></div>`;
  throw e;
}
const readOnly = !!shareToken || !!gmView;
if (!readOnly && charRec.id && store.conflictFor(charRec.id)) {
  const pick = await askConflict(store.conflictFor(charRec.id));
  if (pick === 'theirs') { store.discardLocal(charRec.id); location.reload(); return; }
  if (pick === 'mine') await store.save(charRec, { force: true }).catch((e) => toast(e.message, 'error'));
}
const build = normalizeBuild(charRec.build);
// A party whose GM set the game: the character follows it (saved below, once the page is up).
const followedParty = !readOnly && setBuildGame(build, partyGameOf(charRec));
await db.forBuild(build); // Starfinder's data too when the character plays it
usePageMoney(partyMoneyOf(charRec), build);
PAGE.mythic = isMythic(build);
const state = Object.assign({ hp: null, temp: 0, hero: 1, focus: null, dying: 0, wounded: 0, conditions: [], effects: [], raging: false, unleashed: false, shieldRaised: false,
  shieldHp: {}, used: {}, prep: {}, innateUsed: {}, dailyUsed: {}, notes: '', companions: {}, freqUsed: {}, situational: {}, favEffects: [], favActions: [], favItems: [], alchemy: {}, toggles: {}, staff: null, wandUsed: {} }, charRec.state || {});
// Maps saved by older versions of the server can come back as lists ({} became []): turn them back into maps.
for (const k of ['shieldHp', 'used', 'prep', 'innateUsed', 'dailyUsed', 'companions', 'freqUsed', 'situational', 'alchemy', 'toggles']) state[k] = asObj(state[k]);
moveOldArch(state, build);
for (const k of Object.keys(state.prep)) state.prep[k] = asObj(state.prep[k]);
for (const k of Object.keys(state.used)) state.used[k] = asObj(state.used[k]);
for (const k of Object.keys(state.companions)) state.companions[k] = asObj(state.companions[k]);
state.alchemy.prep = asObj(state.alchemy.prep);
if (!Array.isArray(state.favEffects)) state.favEffects = [];
if (!Array.isArray(state.favActions)) state.favActions = [];
if (!Array.isArray(state.favItems)) state.favItems = [];
if (state.effects.length || state.favEffects.length) await db.load(['spell-effects', 'feat-effects', 'equipment-effects']);
await loadRunes(db);
if ((build.inventory || []).some(isRelic)) await db.load(['relicgifts']);
let ch = null;
db.formulaVars = (p) => characterValues(ch)(p);
let tab = sessionStorage.getItem('pf2e.sheetTab') || 'actions';
document.title = (build.name || 'Character') + ' — PF2e sheet';

if (!readOnly) {
  const edit = 'builder.html?id=' + encodeURIComponent(charRec.id);
  $('#editLink').hidden = false; $('#editLink').href = edit;
  $('#navBuilder').hidden = false; $('#navBuilder').href = edit;
  if (build.level < 20) { $('#levelUpLink').hidden = false; $('#levelUpLink').href = 'levelup.html?id=' + encodeURIComponent(charRec.id); }
  if (store.mode === 'api') { $('#shareBtn').hidden = false; $('#shareBtn').onclick = share; $('#partyBtn').hidden = false; $('#partyBtn').onclick = openParty; }
} else $('#saveState').textContent = gmView ? 'Read-only (GM view)' : 'Read-only (shared sheet)';

let saveTimer = null;
const isLocal = () => store.mode !== 'api' || String(charRec.id || '').startsWith('local-');
function showSaved() {
  if (readOnly) return;
  const el = $('#saveState');
  const st = isLocal() ? { kind: 'local' } : store.syncState();
  el.textContent = syncLabel(st);
  el.className = 'save-state ' + (st.kind === 'saved' || st.kind === 'local' ? 'saved' : st.kind === 'conflict' || st.kind === 'login' ? 'bad' : 'warn');
}
function saveState() {
  if (readOnly) return;
  const el = $('#saveState');
  el.textContent = 'Saving…'; el.className = 'save-state';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try { await store.saveState(charRec.id, state); showSaved(); }
    catch (e) { el.textContent = 'Not saved: ' + e.message; el.className = 'save-state bad'; }
  }, 700);
}
function saveBuild() {
  if (readOnly) return;
  charRec.build = build;
  saveWithConflictCheck(store, charRec).then(showSaved).catch((e) => toast(e.message, 'error'));
}
if (!readOnly) {
  store.onChange(showSaved);
  showSaved();
  mountAccount(store);
  window.addEventListener('beforeunload', () => { if (saveTimer) { clearTimeout(saveTimer); store.saveState(charRec.id, state); } });
}
// Join a GM's party with the code they give you; the GM then sees this sheet live (read-only).
async function openParty() {
  const id = String(charRec.id || '');
  const m = modal('Party', {});
  if (id.startsWith('tmp-') || id.startsWith('local-')) { m.body.innerHTML = '<p>This character isn’t saved to your account yet. Go online and wait for it to sync, then try again.</p>'; return; }
  const draw = async () => {
    let list = [];
    try { list = (await api('character_parties', null, { id })).parties || []; } catch (e) { m.body.innerHTML = `<p class="bad">${esc(e.message)}</p>`; return; }
    m.body.innerHTML = `
      ${list.length ? `<h3 class="inv-h" style="margin-top:0">${esc(build.name || 'This character')} is in</h3>${list.map((p) => `<div class="gm-mem"><span><b>${esc(p.name)}</b> <span class="muted small">GM: ${esc(p.gm || '—')}</span></span><button type="button" class="btn small ghost" data-leave="${esc(p.id)}">Leave</button></div>`).join('')}` : `<p class="muted" style="margin-top:0">Not in a party yet.</p>`}
      <h3 class="inv-h">Join a party</h3>
      <p class="muted small">Ask your GM for the party’s join code. They’ll see this sheet (HP, conditions, spell slots…) but can’t change it.</p>
      <div class="row" style="gap:8px"><input type="text" id="joinCode" class="mono" placeholder="ABC-123" maxlength="8" autocapitalize="characters" autocomplete="off" style="flex:1;text-transform:uppercase;letter-spacing:2px"><button type="button" class="btn primary" id="joinGo">Join</button></div>`;
    const inp = $('#joinCode', m.body);
    const go = async () => {
      try { const r = await api('party_join', { code: inp.value, character_id: id }); toast(`Joined ${r.party.name}`, 'ok'); draw(); }
      catch (e) { toast(e.message, 'error'); }
    };
    $('#joinGo', m.body).onclick = go;
    inp.onkeydown = (e) => { if (e.key === 'Enter') go(); };
    $$('[data-leave]', m.body).forEach((b) => (b.onclick = async () => {
      if (!(await confirmBox('Leave this party? The GM won’t see this sheet any more.'))) return;
      try { await api('party_leave', { party_id: b.dataset.leave, character_id: id }); draw(); } catch (e) { toast(e.message, 'error'); }
    }));
  };
  draw();
}

async function share() {
  try {
    const r = await store.share(charRec.id, true);
    const url = location.origin + location.pathname + '?share=' + r.share_token;
    const m = modal('Share this sheet');
    m.body.innerHTML = `<p>Anyone with this link can view (not edit) the sheet — handy for your GM.</p><input type="text" readonly value="${esc(url)}" style="width:100%" aria-label="Share link"><div class="row end" style="margin-top:10px"><button type="button" class="btn danger stop">Stop sharing</button><button type="button" class="btn primary copy">Copy link</button></div>`;
    $('.copy', m.body).onclick = () => { navigator.clipboard?.writeText(url); toast('Link copied', 'ok'); };
    $('.stop', m.body).onclick = async () => { await store.share(charRec.id, false); m.close(); toast('Sharing stopped'); };
  } catch (e) { toast(e.message, 'error'); }
}

function compute() {
  ch = engine.compute(build, state);
  const fmax = ch.spellcasting.focus.max || ch.focusMax;
  if (state.focus === null || state.focus > fmax) state.focus = fmax;
  if (state.hp === null || state.hp > ch.hp.max) state.hp = ch.hp.max;
}
// Portrait: picked from the device, shrunk to a small picture and kept in the build.
async function choosePortrait(after) {
  const f = await pickImage();
  if (!f) return;
  try { build.portrait = await makePortrait(f); } catch (e) { toast(e.message, 'error'); return; }
  saveBuild(); render(); after && after();
}
function portraitModal() {
  const m = modal(build.name || 'Portrait');
  m.body.innerHTML = `<div class="portrait-big"><img src="${portraitSrc(build.portrait)}" alt="Portrait of ${esc(build.name || 'this character')}"></div>
    ${readOnly ? '' : `<div class="row end" style="margin-top:12px;gap:8px"><button type="button" class="btn danger" data-prm>Remove</button><button type="button" class="btn primary" data-pchg>Change picture</button></div>`}`;
  if (readOnly) return;
  $('[data-pchg]', m.body).onclick = () => choosePortrait(() => m.close());
  $('[data-prm]', m.body).onclick = async () => { if (!(await confirmBox('Remove this portrait?'))) return; delete build.portrait; saveBuild(); render(); m.close(); };
}
function change(rerender = true) { compute(); saveState(); if (rerender) render(); }
// Hit points: used by the header's controls and the pinned HP strip on phones.
function takeDamage(d) {
  if (!d) return;
  const fromTemp = Math.min(state.temp, d); state.temp -= fromTemp; d -= fromTemp;
  state.hp = Math.max(0, state.hp - d);
  if (state.hp === 0 && !state.dying) { setDying(1 + state.wounded); if (state.dying) toast('Down! Dying ' + state.dying, 'error'); }
  change();
}
function healHp(h) {
  if (!h) return;
  const wasDown = state.hp === 0;
  state.hp = Math.min(ch.hp.max, state.hp + h);
  if (wasDown && state.dying) { state.dying = 0; state.wounded = Math.min(3, state.wounded + 1); toast('Back up — wounded ' + state.wounded); }
  change();
}
// Dying this high is death (Diehard: 5), less your doomed value.
const doomedNow = () => (state.conditions.find((c) => c.slug === 'doomed') || {}).value || 0;
const dyingCap = () => (ch.ownedSlugs.has('diehard') ? 5 : 4);
/** A mythic character who would die from dying gets doomed +1 instead and is stable at 0 HP; doomed 4 kills. */
function setDying(n) {
  state.dying = Math.max(0, Math.min(dyingCap(), n));
  if (!ch.mythic || !state.dying || state.dying < dyingCap() - doomedNow() || doomedNow() >= 4) return;
  const d = state.conditions.find((c) => c.slug === 'doomed');
  if (d) d.value = (d.value || 0) + 1; else state.conditions.push({ slug: 'doomed', value: 1 });
  if (doomedNow() >= 4) { state.dying = dyingCap(); toast('Doomed 4: this death is final.', 'error'); return; }
  state.dying = 0; state.wounded = Math.min(3, state.wounded + 1); // you lost the dying condition
  toast(`Mythic: you don\u2019t die. Doomed ${doomedNow()}, stable at 0 HP.`, 'error');
}
/** Spends a Mythic Point on something. note: the number to roll. */
function spendMythic(what, note = '') {
  const n = mythicPoints(state);
  if (!n) { toast('No Mythic Points left', 'error'); return; }
  state.mythic = n - 1;
  change();
  toast(`${what}: 1 Mythic Point spent${note ? `. Roll ${note}` : ''} (${n - 1} left)`, 'ok');
}
const heroPips = () => `<div class="pip-row"><span class="pip-label">Hero</span>${[1, 2, 3].map((i) => `<button type="button" class="pip ${state.hero >= i ? 'on' : ''}" data-hero="${i}" aria-label="Hero point ${i}" aria-pressed="${state.hero >= i}"></button>`).join('')}</div>`;
function setTemp(t) { state.temp = Math.max(state.temp, t); change(); }
// Phones: attributes, speed, languages… fold away under the header so the tabs start higher.
let heroMore = localStorage.getItem('pf2e.heroMore') === '1';
// Unleash Psyche: on for 2 rounds; when it subsides, Stupefied 1 for 2 rounds and no unleashing for 2 rounds.
function toggleUnleash() {
  if (!state.unleashed) {
    if (state.conditions.some((c) => c.slug === 'stupefied')) { toast("You can't Unleash your Psyche while Stupefied"); return; }
    state.unleashed = true;
    toast('Psyche unleashed for 2 rounds: +2 × rank status damage on your damaging psychic spells');
  } else {
    state.unleashed = false;
    const st = state.conditions.find((c) => c.slug === 'stupefied');
    if (st) st.value = Math.max(st.value, 1); else state.conditions.push({ slug: 'stupefied', value: 1 });
    toast("Psyche subsided: Stupefied 1 for 2 rounds, and you can't Unleash again for 2 rounds");
  }
  change();
}

// ------------------------------------------------------------------ rendering helpers
// AC, Perception, a save or a skill up close. Situational modifiers can be ticked on: they then count
// (on the sheet, the Actions tab, the GM screen) until they're ticked off.
function statInfo(key) {
  const base = (st) => st.total - (st.mods || []).reduce((a, m) => a + m.value, 0);
  // tl: what the Timeline panel needs (where the rank came from, and the parts of the number).
  if (key === 'ac') return { title: 'Armor Class', stat: ch.ac, isDC: true, label: `10 + Dex ${signed(ch.ac.dex)}${ch.ac.dexCap != null ? ' (cap ' + ch.ac.dexCap + ')' : ''} + ${RANKS[ch.ac.rank].toLowerCase()} in ${ch.ac.category}`, value: base(ch.ac),
    tl: { log: 'defense:' + ch.ac.category, what: ch.ac.category === 'unarmored' ? 'unarmored defense' : ch.ac.category + ' armor', attr: 'Dexterity' + (ch.ac.dexCap != null && ch.ac.dex < ch.attrs.dex ? ` (capped at ${signed(ch.ac.dexCap)} by armor)` : ''), attrVal: ch.ac.dex } };
  if (key === 'perception') return { title: 'Perception', stat: ch.perception, label: `Wis + ${RANKS[ch.perception.rank].toLowerCase()}`, value: base(ch.perception), tl: { log: 'perception', attr: 'Wisdom', attrVal: ch.attrs.wis } };
  if (ch.saves[key]) { const s = ch.saves[key]; return { title: titleCase(key), stat: s, label: `${ATTR_NAMES[s.attr]} + ${RANKS[s.rank].toLowerCase()}`, value: base(s), tl: { log: 'save:' + key, attr: ATTR_NAMES[s.attr], attrVal: ch.attrs[s.attr] } }; }
  if (key.startsWith('lore:')) {
    const name = key.slice(5), l = ch.lores[name] || { total: 0, rank: 0, mods: [] };
    return { title: /lore$/i.test(name) ? name : name + ' Lore', stat: l, label: `Intelligence + ${RANKS[l.rank].toLowerCase()} proficiency`, value: base(l), tl: { log: key, attr: 'Intelligence', attrVal: ch.attrs.int } };
  }
  const st = ch.skills[key];
  if (st.via) return { title: titleCase(key), stat: st, label: `${ATTR_NAMES[st.attr]} + ${RANKS[st.rank].toLowerCase()} in ${st.via}`, value: base(st), tl: { log: 'skill:crafting', what: 'Crafting (used for Medicine)', attr: ATTR_NAMES[st.attr], attrVal: ch.attrs[st.attr] } };
  return { title: titleCase(key), stat: st, skill: true, label: `${ATTR_NAMES[st.attr]}${st.attr !== st.defaultAttr ? ' (house rule)' : ''} + ${RANKS[st.rank].toLowerCase()} proficiency`, value: base(st),
    tl: { log: 'skill:' + key, attr: ATTR_NAMES[st.attr] + (st.attr !== st.defaultAttr ? ' (house rule)' : ''), attrVal: ch.attrs[st.attr] } };
}
// The Timeline panel at the bottom of a stat window: when the rank went up and what did it, then the number taken apart.
let tlOpen = localStorage.getItem('pf2e.statTimeline') === '1';
function tlHistory(logKey, rank) {
  const ev = (ch.profLog?.[logKey] || []).slice().sort((a, b) => (a.lvl ?? 99) - (b.lvl ?? 99) || a.rank - b.rank);
  const rows = []; let max = 0;
  for (const e of ev) if (e.rank > max) { max = e.rank; rows.push(e); }
  if (rank > max) rows.push({ rank, lvl: null, src: 'something the timeline can\'t trace' });
  if (!rows.length) return `<p class="muted small tl-none">Untrained: nothing has trained this yet.</p>`;
  const lowered = rank < max ? `<p class="small muted tl-note">It's ${esc(RANKS[rank].toLowerCase())} right now: an effect has lowered it.</p>` : '';
  return `<ol class="tl-list">${rows.map((e) => `<li class="tl-row ${e.rank > rank ? 'tl-off' : ''}"><span class="tl-lv">${e.lvl == null ? 'Now' : 'Level ' + e.lvl}</span>${rankBadge(e.rank)}<span class="tl-what"><b>${esc(RANKS[e.rank])}</b> <span class="muted">from</span> ${esc(e.src)}</span></li>`).join('')}</ol>${lowered}`;
}
function tlMath({ base = 0, attr, attrVal, rank, mods = [], total, isDC, extraLabel }) {
  const L = ch.level;
  const rows = [];
  if (base) rows.push(['Base', base, '']);
  if (attr) rows.push([attr, attrVal, 'attribute modifier']);
  rows.push([RANKS[rank] + ' proficiency', rank ? rank * 2 : 0, rank ? 'rank bonus' : 'no bonus']);
  if (rank) rows.push(['Your level', L, 'added when trained or better']);
  for (const m of mods) rows.push([m.label, m.value, (m.type || '') + (m.situational ? ' · situational' : '')]);
  const known = rows.reduce((a, r) => a + r[1], 0);
  if (known !== total) rows.push([extraLabel || 'Other modifiers', total - known, '']);
  return `<table class="stat-table tl-math">${rows.map(([l, v, n]) => `<tr><td>${esc(l)}${n ? ` <span class="muted small">${esc(n)}</span>` : ''}</td><td class="mod">${signed(v)}</td></tr>`).join('')}
    <tr><th>Total</th><th class="mod">${isDC ? total : signed(total)}</th></tr></table>`;
}
function tlPanel(t) {
  return `<div class="tl-panel"><h4>${t.what ? esc(titleCase(t.what)) + ' proficiency' : 'Proficiency'}</h4>${tlHistory(t.log, t.rank)}
    <h4>${t.mathTitle ? esc(t.mathTitle) + ': how' : 'How'} ${t.isDC ? t.total : signed(t.total)} adds up</h4>${tlMath(t)}</div>`;
}
const tlButton = () => `<button type="button" class="linkish small tl-btn" data-tlopen aria-expanded="${tlOpen}">${tlOpen ? 'Hide timeline' : 'Timeline'}</button>`;
function wireTl(root, redraw) {
  const b = $('[data-tlopen]', root);
  if (b) b.onclick = () => { tlOpen = !tlOpen; try { localStorage.setItem('pf2e.statTimeline', tlOpen ? '1' : '0'); } catch (e) { /* private mode */ } redraw(); };
}
function statModal(key) {
  const m = modal(statInfo(key).title);
  let showPick = false; // the alternate ability score picker stays hidden until asked for
  const draw = () => {
    const { stat, isDC, label, value, skill, tl, title } = statInfo(key);
    const notes = stat.notes || [];
    const alt = skill && stat.attr !== stat.defaultAttr;
    // Bottom row: Timeline on the left, the alternate ability score on the right.
    const altBtn = skill && !readOnly && !showPick ? `<button type="button" class="linkish small alt-attr-btn" data-altopen aria-expanded="false">Alternate ability score${alt ? `: ${esc(ATTR_NAMES[stat.attr])}` : ''}</button>` : '';
    const foot = `<div class="stat-foot">${tl ? tlButton() : ''}${altBtn}</div>${tl && tlOpen ? tlPanel({ ...tl, what: tl.what || title, base: isDC ? 10 : 0, rank: stat.rank || 0, mods: stat.mods || [], total: stat.total, isDC }) : ''}`;
    // House rule: another attribute for this skill, when the GM allows it.
    const attrPick = !skill ? '' : readOnly ? (alt ? `<p class="small attr-note">Uses <b>${esc(ATTR_NAMES[stat.attr])}</b> instead of ${esc(ATTR_NAMES[stat.defaultAttr])} (house rule).</p>` : '')
      : !showPick ? ''
      : `<div class="attr-pick-wrap"><div class="small"><b>Alternate ability score</b> <span class="muted">normally ${esc(ATTR_NAMES[stat.defaultAttr])}; pick another only if your GM allows it</span></div>
        <div class="attr-pick" role="radiogroup" aria-label="Ability score for ${esc(titleCase(key))}">${ATTRS.map((a) => `<button type="button" role="radio" aria-checked="${stat.attr === a}" class="chip-btn ${stat.attr === a ? 'on' : ''}" data-attr="${a}" title="${esc(ATTR_NAMES[a])}${a === stat.defaultAttr ? ' (normal)' : ''}">${a.toUpperCase()}${a === stat.defaultAttr ? '<span class="attr-dflt" aria-hidden="true">•</span>' : ''} <span class="muted">${signed(ch.attrs[a])}</span></button>`).join('')}</div></div>`;
    m.body.innerHTML = `<table class="stat-table"><tr><td>${esc(label)}</td><td class="mod">${isDC ? value : signed(value)}</td></tr>
      ${(stat.mods || []).map((x) => `<tr class="${x.situational ? 'sit-mod' : ''}"><td>${esc(x.label)} <span class="muted small">${esc(x.type)}${x.situational ? ' · situational, on' : ''}</span></td><td class="mod">${signed(x.value)}</td></tr>`).join('')}
      <tr><th>Total</th><th class="mod">${isDC ? stat.total : signed(stat.total)}</th></tr></table>
      ${myLine(key, stat, isDC, title)}
      ${(stat.degree || []).length ? `<div class="degree-notes">${stat.degree.map((d) => `<p class="small"><b>${esc(d.label)}.</b> ${esc(d.text)}${d.conditional ? ' <span class="muted">(only in some cases)</span>' : ''}</p>`).join('')}</div>` : ''}
      ${notes.length ? `<h4 style="margin-top:14px">Situational</h4>
        <p class="muted small" style="margin-top:0">${readOnly ? 'Ticked ones are on.' : 'Tick one while it applies: it counts until you untick it.'}</p>
        <div class="sit-list">${notes.map((n) => `<label class="sit-row ${n.on ? 'on' : ''}"><input type="checkbox" data-sit="${esc(n.id)}" ${n.on ? 'checked' : ''} ${readOnly ? 'disabled' : ''}>
          <span><b class="mono">${signed(n.value)}</b> ${esc(n.type)} <span class="muted">from</span> ${esc(n.label)}${n.source && n.source !== n.label ? ` <span class="muted small">(${esc(n.source)})</span>` : ''}</span></label>`).join('')}</div>` : ''}
      ${foot}${attrPick}`;
    wireTl(m.body, draw); wireSpend(m.body);
    const ao = $('[data-altopen]', m.body); if (ao) ao.onclick = () => { showPick = true; draw(); };
    $$('[data-attr]', m.body).forEach((b) => (b.onclick = () => {
      const a = b.dataset.attr;
      build.skillAttrs = Object.assign({}, build.skillAttrs);
      if (a === stat.defaultAttr) delete build.skillAttrs[key]; else build.skillAttrs[key] = a;
      saveBuild(); change(); draw();
    }));
    $$('[data-sit]', m.body).forEach((c) => (c.onchange = () => {
      const on = new Set(state.situational[key] || []);
      if (c.checked) on.add(c.dataset.sit); else on.delete(c.dataset.sit);
      if (on.size) state.situational[key] = [...on]; else delete state.situational[key];
      change(); draw();
    }));
  };
  draw();
}
// A mythic character's line in a stat window: the number at mythic proficiency, and the point it costs.
const myLine = (key, st, isDC, title) => (!ch.mythic || key === 'ac' ? '' : `<div class="my-line"><span>At mythic proficiency <span class="muted small">10 + level</span></span><b class="mono">${signed(atMythic(st, ch.level))}</b>${readOnly ? '' : spendBtn(title, signed(atMythic(st, ch.level)))}</div>`);
const sitOn = (st) => (st?.notes || []).some((n) => n.on);
function breakdown(title, base, stat) {
  const m = modal(title);
  const mods = stat.mods || [];
  const isDC = /AC|DC/.test(title);
  m.body.innerHTML = `<table class="stat-table"><tr><td>${esc(base.label)}</td><td class="mod">${isDC ? base.value : signed(base.value)}</td></tr>
    ${mods.map((x) => `<tr><td>${esc(x.label)} <span class="muted small">${esc(x.type)}</span></td><td class="mod">${signed(x.value)}</td></tr>`).join('')}
    <tr><th>Total</th><th class="mod">${isDC ? stat.total : signed(stat.total)}</th></tr></table>
    ${stat.notes?.length ? `<h4 style="margin-top:12px">Situational</h4><ul>${stat.notes.map((n) => `<li>${signed(n.value)} ${esc(n.type)} from ${esc(n.label)}</li>`).join('')}</ul>` : ''}`;
  return m;
}
// Small line icons for the stat tiles (drawn here, no icon font).
const ICON_PATHS = {
  ac: '<path d="M12 3l7 3v5c0 4.6-3 8.3-7 10-4-1.7-7-5.4-7-10V6z"/>',
  fortitude: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
  reflex: '<path d="M13 3L5 14h6l-1 7 8-11h-6z"/>',
  will: '<path d="M12 3l2.4 5.6L20 9.3l-4.3 3.9 1.3 5.8L12 16l-5 3 1.3-5.8L4 9.3l5.6-.7z"/>',
  perception: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  classdc: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r=".6" fill="currentColor"/>',
  spelldc: '<path d="M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9z"/><path d="M12 8v8M8.5 10l7 4M15.5 10l-7 4"/>',
  spellatk: '<path d="M4 20L15 9"/><path d="M17 3v4M15 5h4M19.5 10.5v3M18 12h3M10 3.5v2M9 4.5h2"/>',
};
const icon = (k) => ICON_PATHS[k] ? `<svg class="tile-ic" viewBox="0 0 24 24" aria-hidden="true">${ICON_PATHS[k]}</svg>` : '';
const tileStat = (key) => (key === 'ac' ? ch.ac : key === 'perception' ? ch.perception : ch.saves?.[key]);
const SHORT_LABEL = { Perception: 'Perc.' }; // phones: four tiles to a row
/** Spell effects whose numbers grow with the rank they're cast at (Heroism +1/+2/+3): the ranks to choose from. */
function effRanks(rec) {
  if (!rec || rec._pack !== 'spell-effects' || !/item\.level/.test(JSON.stringify(rec.rules || []))) return null;
  const spell = db.findSlug(String(rec.slug || '').replace(/^spell-effect-/, ''), ['spells']);
  const lo = Math.max(1, spell?.level || rec.level || 1);
  return Array.from({ length: 11 - lo }, (_, k) => lo + k);
}
// New effects start at the rank you last picked for that spell.
const addEffect = (ref) => { const lvl = (state.effRanks || {})[ref]; state.effects.push({ ref, ...(lvl ? { lvl } : {}) }); };
const tile = (key, label, value, rank, cls = '') => `<button type="button" class="tile ${cls} ${sitOn(tileStat(key)) ? 'sit-on' : ''}" ${key ? `data-bd="${key}"` : ''}><div class="tile-head">${icon(key)}<span class="label"${SHORT_LABEL[label] ? ` data-short="${SHORT_LABEL[label]}"` : ''}>${esc(label)}</span>${sitOn(tileStat(key)) ? '<span class="sit-mark" title="A situational bonus is on">✓</span>' : ''}${rank != null ? rankBadge(rank) : ''}</div><div class="tile-value">${value}</div></button>`;
const initials = (n) => String(n || '').replace(/[^\p{L}\p{N}\s'-]/gu, ' ').split(/\s+/).filter((w) => /^[\p{L}\p{N}]/u.test(w)).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
const mainEntry = () => ch.spellcasting.entries.find((e) => e.id === 'class') || ch.spellcasting.entries[0] || null;
// Resistances, weaknesses and immunities, shown as chips under AC and saves. The same kind and type counts once,
// at its highest value (resistances don't stack); the tooltip says where each comes from.
function defStrip(ch) {
  const seen = new Map();
  for (const d of ch.defensesList || []) {
    const k = d.kind + '|' + d.type + '|' + (d.except || []).join(',');
    const old = seen.get(k);
    if (!old || (d.value ?? 0) > (old.value ?? 0)) seen.set(k, { ...d, sources: [...new Set([...(old?.sources || []), d.source])] });
    else old.sources = [...new Set([...old.sources, d.source])];
  }
  if (!seen.size) return '';
  const order = { Immunity: 0, Resistance: 1, Weakness: 2 };
  const word = { Immunity: 'Immune', Resistance: 'Resist', Weakness: 'Weak' };
  const cls = { Immunity: 'imm', Resistance: 'res', Weakness: 'weak' };
  const chips = [...seen.values()].sort((a, b) => order[a.kind] - order[b.kind] || a.type.localeCompare(b.type))
    .map((d) => `<span class="def-chip ${cls[d.kind]}" title="${esc(d.kind + ' · from ' + d.sources.filter(Boolean).join(', '))}">${word[d.kind]} ${esc(d.type.replace(/-/g, ' '))}${d.value != null ? ` <b class="mono">${esc(String(d.value))}</b>` : ''}${d.except?.length ? ` <span class="def-ex">except ${esc(d.except.join(', '))}</span>` : ''}</span>`);
  return `<div class="def-strip" aria-label="Resistances, weaknesses and immunities">${chips.join('')}</div>`;
}
// How long an effect lasts, from its data: "1 min", "10 min", "1 hour", "until next turn"; none for unlimited ones.
function effDuration(rec) {
  const d = rec?.duration; if (!d || !d.unit || d.unit === 'unlimited' || d.unit === 'encounter') return d?.unit === 'encounter' ? 'this fight' : '';
  const n = Number(d.value);
  if (d.unit === 'rounds') return n <= 1 ? (d.expiry === 'turn-end' ? 'until end of turn' : 'until next turn') : `${n} rounds`;
  return `${n} ${{ minutes: 'min', hours: n === 1 ? 'hour' : 'hours', days: n === 1 ? 'day' : 'days' }[d.unit] || d.unit}`;
}
// Effects a night's rest outlasts: anything of rounds or minutes, or up to 8 hours.
const shortEffect = (rec) => { const d = rec?.duration; return !!d && (d.unit === 'rounds' || d.unit === 'minutes' || (d.unit === 'hours' && Number(d.value) <= 8)); };
const effName = (rec, ref) => (rec?.name || ref).replace(/^(Spell )?Effect: /, '');

function render() {
  if (!TABS().some((t) => t.id === tab) || (tab === 'skills' && !window.matchMedia('(max-width: 769px)').matches)) tab = 'actions';
  const A = ch.attrs, L = ch.level;
  const hpPct = Math.max(0, Math.min(100, (state.hp / ch.hp.max) * 100));
  const tempPct = Math.min(100 - hpPct, (state.temp / ch.hp.max) * 100);
  const e0 = mainEntry();
  const focusMax = ch.spellcasting.focus.max || ch.focusMax;
  const isBarb = ch.class?.slug === 'barbarian' || ch.ownedSlugs.has('rage');
  const sub = ch.items.filter((i) => i.pack === 'classfeatures' && i.key.split('>').length === 2 && i.key.startsWith('cf:')).map((i) => i.rec.name).slice(0, 2);
  const identity = [`${ch.ancestry?.name || ''}${ch.heritage ? ' (' + ch.heritage.name.replace(new RegExp('\\s*' + (ch.ancestry?.name || '###') + '$'), '') + ')' : ''}`, `${ch.class?.name || 'No class'} ${L}`, ch.background?.name, sub.join(' / '), ch.deity?.name].filter(Boolean).join(' · ');
  const pic = portraitSrc(build.portrait);
  const heroBtns = `<div class="row no-print hero-btns">
        <button type="button" class="btn small" id="restBtn" title="Daily preparations: restore HP, slots and focus">☾ Rest</button>
        ${ch.ownedSlugs.has('overdrive') ? (() => { const od = overdriveDamage(ch); return `<button type="button" class="btn small ${od ? 'primary' : ''}" id="overdriveBtn" aria-pressed="${!!od}">Overdrive${od ? ` +${od.n}${od.type ? ' ' + od.type : ''}` : ''}</button>`; })() : ''}
        ${isBarb ? `<button type="button" class="btn small ${state.raging ? 'primary' : ''}" id="rageBtn" aria-pressed="${state.raging}">${state.raging ? 'Raging' : 'Rage'}</button>` : ''}
        ${ch.ownedSlugs.has('unleash-psyche') ? `<button type="button" class="btn small ${state.unleashed ? 'primary' : ''}" id="unleashBtn" aria-pressed="${state.unleashed}" title="Unleash Psyche: 2 rounds; afterwards Stupefied 1 for 2 rounds">${state.unleashed ? 'Psyche unleashed' : 'Unleash Psyche'}</button>` : ''}
        ${ch.shield ? `<button type="button" class="btn small ${!ch.shieldStats.broken && (state.shieldRaised || ch.shieldRaisedBy) ? 'primary' : ''}" id="shieldBtn" ${ch.shieldStats.broken ? 'disabled title="A broken shield gives no bonus: Repair it first"' : ''} aria-pressed="${state.shieldRaised}"${ch.shieldRaisedBy && !state.shieldRaised ? ` title="Kept raised by ${esc(ch.shieldRaisedBy)}"` : ''}>${ch.shieldStats.broken ? (ch.shieldStats.destroyed ? 'Shield destroyed' : 'Shield broken') : state.shieldRaised || ch.shieldRaisedBy ? 'Shield raised' : 'Raise shield'}</button>` : ''}
        ${ch.spellShield ? `<span class="hero-pill" title="A circumstance bonus: it doesn't add to a raised shield's. Use this hardness when you Shield Block with it.">${esc(ch.spellShield.name)}: +${ch.spellShield.ac} AC${ch.spellShield.hardness ? ' · Hardness ' + ch.spellShield.hardness : ''}</span>` : ''}
        ${ch.class ? `<button type="button" class="btn small ghost guide-btn" id="guideBtn" title="How the ${esc(ch.class.name)} plays">${esc(ch.class.name)} guide</button>` : ''}
      </div>`;
  main.innerHTML = `
  <section class="hero-card ${heroMore ? '' : 'hero-less'}">
    <div class="hero-left">
    <div class="hero-top ${pic ? 'has-pic' : ''}">${pic
      ? `<button type="button" class="portrait" id="portraitBtn" aria-label="${readOnly ? 'Show portrait' : 'Portrait: change or remove'}"><img src="${pic}" alt=""></button>`
      : readOnly ? `<div class="avatar" aria-hidden="true">${esc(initials(build.name))}</div>`
        : `<button type="button" class="avatar add-pic" id="portraitBtn" title="Add a portrait" aria-label="Add a portrait">${esc(initials(build.name))}<span class="pic-plus" aria-hidden="true">+</span></button>`}
    <div class="hero-id"><h1>${esc(build.name || 'Unnamed')}</h1><div class="identity">${esc(identity)}</div>${pic ? heroBtns : ''}</div></div>
      ${pic ? '' : heroBtns}
      <div class="tiles checks" aria-label="Perception and DCs">
        ${tile('perception', 'Perception', signed(ch.perception.total), ch.perception.rank)}
        ${ch.classDC ? tile('classdc', 'Class DC', ch.classDC.total, ch.classDC.rank) : ''}
        ${e0 ? tile('spelldc', 'Spell DC', e0.dc, e0.rank) + tile('spellatk', 'Spell atk', signed(e0.attack), e0.rank) : ''}
      </div>
      <div class="attr-row" role="group" aria-label="Attributes">${ATTRS.map((a) => `<div class="pill" title="${ATTR_NAMES[a]}"><span class="pill-label">${a.toUpperCase()}</span><span class="pill-value">${signed(A[a])}</span></div>`).join('')}</div>
    </div>
    <div class="hp-block">
      <div class="hp-head"><span class="label">Hit points</span><span class="hp-num">${state.hp} <span class="max">/ ${ch.hp.max}</span>${state.temp ? ` <span class="temp">+${state.temp} temp</span>` : ''}</span></div>
      <div class="hpbar" role="progressbar" aria-label="Hit points" aria-valuemin="0" aria-valuemax="${ch.hp.max}" aria-valuenow="${state.hp}"><div class="${hpPct <= 25 ? 'crit' : hpPct <= 50 ? 'low' : ''}" style="width:${hpPct}%"></div><div class="temp" style="left:${hpPct}%;width:${tempPct}%"></div></div>
      <div class="row no-print hp-controls" style="margin-top:4px">
        <label><span class="sr-only">Amount</span><input type="number" id="hpAmt" class="num" min="0" placeholder="0" inputmode="numeric" pattern="[0-9]*"></label>
        <span class="hp-quick" aria-label="Add to amount">${[1, 5, 10].map((n) => `<button type="button" class="btn small" data-amt="${n}">+${n}</button>`).join('')}</span>
        <button type="button" class="btn danger" id="dmgBtn">Damage</button><button type="button" class="btn" id="healBtn">Heal</button><button type="button" class="btn" id="tempBtn">Temp</button>
      </div>
      ${ch.shieldStats ? shieldRow(ch.shieldStats) : ''}
      <div class="tiles defs" aria-label="Defenses">
        ${tile('ac', 'AC', ch.ac.total, ch.ac.rank, 'ac')}
        ${Object.keys(SAVES).map((s) => tile(s, { fortitude: 'Fort', reflex: 'Ref', will: 'Will' }[s] || titleCase(s), signed(ch.saves[s].total), ch.saves[s].rank)).join('')}
      </div>
      ${defStrip(ch)}
      <div class="hero-conds">
        <div class="hc-col"><div class="row between"><h2 class="label" style="margin:0">Conditions</h2>${readOnly ? '' : '<button type="button" class="btn small" id="addCond">+ Add</button>'}</div>
        <div class="cond-list">${state.conditions.map((c, i) => { const rec = db.get('@conditions/' + c.slug); const nm = esc(rec?.name || c.slug); return `<div class="cond-row ${rec?.valued && !readOnly ? 'valued' : ''}"><button type="button" class="cond-name" data-cond="${i}">${nm}${rec?.valued ? ` <b class="mono">${c.value}</b>` : ''}</button>${readOnly ? '' : `${rec?.valued ? `<button type="button" class="step" data-cdown="${i}" aria-label="Lower ${nm}">−</button><span class="cond-val mono" aria-hidden="true">${c.value}</span><button type="button" class="step" data-cup="${i}" aria-label="Raise ${nm}">+</button><span class="grow"></span>` : ''}<button type="button" class="step x" data-crm="${i}" aria-label="Remove ${nm}">×</button>`}</div>`; }).join('')}${(ch.impliedConditions || []).map((c) => {
          // Brought by another condition (paralyzed → off-guard): shown, counted in the numbers, gone with the one that brought it.
          const nm = esc(c.note ? c.note : (db.get('@conditions/' + c.slug)?.name || titleCase(c.slug)) + (db.get('@conditions/' + c.slug)?.valued ? ' ' + (c.value || 1) : '')), via = esc(db.get('@conditions/' + c.via)?.name || titleCase(c.via));
          return `<div class="cond-row implied" title="${nm} comes with ${via}: it goes when ${via} does"><button type="button" class="cond-name" data-condref="${esc(c.slug)}">${nm}</button><span class="cond-via small">from ${via}</span></div>`;
        }).join('') || (state.conditions.length ? '' : '<span class="muted small none">None</span>')}</div>
        </div><div class="hc-col"><div class="row between"><h2 class="label" style="margin:0">Effects</h2>${readOnly ? '' : '<button type="button" class="btn small" id="addEff">+ Add</button>'}</div>
        <div class="cond-list">${state.effects.map((e, i) => { const rec = db.get(e.ref); const fav = state.favEffects.includes(e.ref);
          // From an item you used: named after it ("Bravo's Brew (Moderate)"), and its strength needs no picker.
          const org = e.origin ? db.findSlug(e.origin, ['equipment']) : null, en = effName(rec, e.ref);
          const nm = esc(org && org.name.toLowerCase().startsWith(en.toLowerCase()) ? org.name : en);
          const choice0 = (ch.choices || []).find((c) => c.key === 'effect:' + i);
          const choice = choice0 && !(e.origin && choice0.options.filter((o) => o.available !== false).length <= 1) ? choice0 : null;
          const granted = (ch.effectConditions || []).filter((c) => c.effectKey === 'effect:' + i);
          const pick = choice ? (readOnly || !choice.options.length
            ? `<span class="eff-pick muted small">${esc(choice.options.find((o) => o.value === choice.value)?.label || 'no weapon')}</span>`
            : `<select class="eff-pick" data-esel="${i}" data-flag="${esc(choice.flag)}" aria-label="${esc(choice.prompt)}" title="${esc(choice.prompt)}">${choice.value == null ? `<option value="" selected>${esc(choice.prompt.replace(/\.$/, ''))}…</option>` : ''}${choice.options.filter((o) => o.available !== false && !(choice.options.every((x) => ch.skills[x.value]) && !(ch.skills[o.value].rank >= 1 || o.value === choice.value))).map((o) => `<option value="${esc(typeof o.value === 'object' ? JSON.stringify(o.value) : String(o.value))}" ${o.value === choice.value ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`) : '';
          const also = granted.length ? `<span class="eff-pick muted small">Also: ${granted.map((c) => esc(titleCase(c.slug))).join(', ')}</span>` : '';
          const rk = e.origin ? null : effRanks(rec), lvNow = rk && (e.lvl || engine._effectLevel(ch, { rec, key: 'effect:' + i }));
          const rank = !rk ? '' : readOnly ? `<span class="eff-pick muted small">${ordinal(lvNow)} rank</span>`
            : `<select class="eff-pick eff-rank" data-erank="${i}" aria-label="Spell rank" title="The rank it was cast at">${rk.map((r) => `<option value="${r}" ${r === lvNow ? 'selected' : ''}>${ordinal(r)} rank</option>`).join('')}</select>`;
          const dur = effDuration(rec);
          return `<div class="cond-row eff ${choice || also || rank ? 'has-pick' : ''}"><button type="button" class="cond-name" data-show="${esc(e.ref)}">${nm}${dur ? ` <span class="eff-dur muted small">${esc(dur)}</span>` : ''}</button>${rank}${pick}${also}${readOnly ? '' : `<button type="button" class="step fav ${fav ? 'on' : ''}" data-efav="${esc(e.ref)}" aria-pressed="${fav}" aria-label="${fav ? 'Remove from favorites' : 'Add to favorites'}" title="${fav ? 'Favorite: one tap to add it again' : 'Favorite it, to add it again with one tap'}">${fav ? '★' : '☆'}</button><button type="button" class="step x" data-erm="${i}" aria-label="Remove ${nm}">×</button>`}</div>`; }).join('') || '<span class="muted small none">None</span>'}</div>
        ${!readOnly && state.favEffects.some((r) => !state.effects.some((e) => e.ref === r)) ? `<div class="fav-effs">${state.favEffects.filter((r) => !state.effects.some((e) => e.ref === r)).map((r) => `<button type="button" class="chip-btn small" data-efq="${esc(r)}" title="Add ${esc(effName(db.get(r), r))}">★ ${esc(effName(db.get(r), r))}</button>`).join('')}</div>` : ''}
      </div>
      </div>
    </div>
    <div class="hero-right">
    <div class="pip-col">
      ${ch.mythic ? mythicPips(state) : heroPips()}
      ${focusMax ? `<div class="pip-row"><span class="pip-label">Focus</span>${Array.from({ length: focusMax }, (_, i) => `<button type="button" class="pip sq ${state.focus > i ? 'on' : ''}" data-focus="${i + 1}" aria-label="Focus point ${i + 1}" aria-pressed="${state.focus > i}"></button>`).join('')}</div>` : ''}
      ${ch.curse ? curseRow(ch.curse) : ''}
      ${ch.resources?.vitalityNetwork ? vitalityRow(ch.resources.vitalityNetwork) : ''}
      <div class="pip-row"><span class="pip-label">Dying</span>${Array.from({ length: dyingCap() }, (_, i) => i + 1).map((i) => `<button type="button" class="pip dy ${state.dying >= i ? 'on' : ''}" data-dying="${i}" aria-label="Dying ${i}" aria-pressed="${state.dying >= i}"></button>`).join('')}</div>
      <div class="pip-row"><span class="pip-label">Wounded</span>${[1, 2, 3].map((i) => `<button type="button" class="pip dy ${state.wounded >= i ? 'on' : ''}" data-wounded="${i}" aria-label="Wounded ${i}" aria-pressed="${state.wounded >= i}"></button>`).join('')}</div>
    </div>
      <div class="hero-info">
        <div class="info-line"><span>Size</span> ${esc(ch.sizeLabel || 'Medium')}${ch.reach && ch.reach !== 5 ? ` · reach ${ch.reach} ft` : ''}</div>
        <div class="info-line"><span>Speed</span> ${ch.speed.total} ft${ch.speed.other.length ? ' · ' + esc(ch.speed.other.map((o) => titleCase(o.type) + ' ' + o.value + ' ft').join(', ')) : ''}</div>
        <div class="info-line"><span>Initiative</span> Perception ${signed(ch.initiative.total)}${initiativeExtras()}</div>
        ${ch.ownedSlugs.has('chronoskimmer-dedication') ? `<div class="info-line"><span>Chronoskimmer DC</span> ${Math.max(ch.classDC?.total || 0, ...(ch.spellcasting?.entries || []).map((e) => e.dc || 0))}</div>` : ''}
        <div class="info-line"><span>Languages</span> ${esc(ch.languages.map(titleCase).join(', ') || '—')}</div>
        ${ch.senses.length ? `<div class="info-line"><span>Senses</span> ${esc(ch.senses.map((s) => titleCase(s.type) + (s.range ? ' ' + s.range + ' ft' : '')).join(', '))}</div>` : ''}
        <div class="info-line"><span>Bulk</span> ${ch.bulk.total} / ${ch.bulk.encumbered}${ch.bulk.total > ch.bulk.encumbered ? ' <span class="bad">encumbered</span>' : ''}</div>
      </div>
      <button type="button" class="hero-more" id="heroMore" aria-expanded="${heroMore}">${heroMore ? 'Less ▴' : 'Attributes, speed, languages… ▾'}</button>
    </div>
  </section>


  <div class="sheet-cols">
    <section class="col-main" aria-label="Sheet sections">
      <div class="tab-head">
      <div class="hp-strip" role="group" aria-label="Hit points">
        <button type="button" class="hs-hp" id="hsTop" title="Back to the top of the sheet">
          <span class="hs-line"><b class="${hpPct <= 25 ? 'crit' : hpPct <= 50 ? 'low' : ''}">${state.hp}</b><span class="max">/${ch.hp.max}</span>${state.temp ? `<span class="temp">+${state.temp}</span>` : ''}${state.dying ? `<span class="hs-dying">Dying ${state.dying}</span>` : ''}</span>
          <span class="hs-bar" aria-hidden="true"><i class="${hpPct <= 25 ? 'crit' : hpPct <= 50 ? 'low' : ''}" style="width:${hpPct}%"></i><i class="temp" style="left:${hpPct}%;width:${tempPct}%"></i></span>
        </button>
        ${readOnly ? '' : '<button type="button" class="btn small danger" data-pad="dmg">Damage</button><button type="button" class="btn small" data-pad="heal">Heal</button><button type="button" class="btn small ghost" data-pad="temp">Temp</button>'}
      </div>
      <div class="tabs" role="tablist">${TABS().map((t) => `<button type="button" role="tab" data-tab="${t.id}" aria-selected="${tab === t.id}"${t.phone ? ' class="phone-tab"' : ''}>${t.label}</button>`).join('')}</div>
      </div>
      <div class="tab-body" id="tabPanel" role="tabpanel"></div>
    </section>

    <aside class="col-right card tight" style="margin:0">
      <h2 class="label" style="margin-bottom:6px">Skills</h2>
      ${Object.keys(SKILLS).map((s) => { const k = ch.skills[s]; return `<div class="skill-row ${k.rank ? '' : 'untrained'}" data-skill="${s}" role="button" tabindex="0">${rankBadge(k.rank)}<span class="sk-name">${esc(titleCase(s))}${k.via ? ` <span class="attr-tag" title="Uses ${esc(k.via)}">CRA</span>` : k.attr !== k.defaultAttr ? ` <span class="attr-tag" title="Uses ${esc(ATTR_NAMES[k.attr])} (house rule)">${k.attr.toUpperCase()}</span>` : ''}${sitOn(k) ? ' <span class="sit-mark" title="A situational bonus is on">✓</span>' : k.notes.length ? ' <span class="warn" title="Has situational modifiers: tap to tick one on">*</span>' : ''}</span><span class="sk-mod ${sitOn(k) ? 'sit-on' : ''}">${signed(k.total)}</span></div>`; }).join('')}
      ${Object.entries(ch.lores).map(([n, l]) => `<div class="skill-row" data-lore="${esc(n)}" role="button" tabindex="0">${rankBadge(l.rank)}<span class="sk-name">${esc(/lore$/i.test(n) ? n : n + ' Lore')}</span><span class="sk-mod">${signed(l.total)}</span></div>`).join('')}
      <h2 class="label" style="margin:14px 0 6px">Proficiencies</h2>
      <table class="stat-table small">
        ${Object.entries(ch.ranks.defenses).filter(([, r]) => r).map(([k, r]) => `<tr><td style="width:26px">${rankBadge(r)}</td><td>${titleCase(k)} ${k === 'unarmored' ? 'defense' : 'armor'}</td></tr>`).join('')}
        ${Object.entries(ch.ranks.attacks).filter(([, r]) => r).map(([k, r]) => `<tr><td>${rankBadge(r)}</td><td>${esc(titleCase(k.replace(/^weapon-(base|group)-/, '')))} ${k.startsWith('weapon-') ? '' : k === 'unarmed' ? 'attacks' : 'weapons'}</td></tr>`).join('')}
        ${ch.ranks.spellcasting ? `<tr><td>${rankBadge(ch.ranks.spellcasting)}</td><td>Spell attacks &amp; DCs</td></tr>` : ''}
        <tr><td>${rankBadge(ch.ranks.classDC)}</td><td>Class DC</td></tr>
      </table>
    </aside>
  </div>`;
  (TAB_RENDER[tab] || TAB_RENDER.actions)($('#tabPanel'));
  wire();
  // Keep the open tab in view in the (scrolling) tab bar on narrow screens.
  const bar = $('.tab-head > .tabs'), on = bar && $('[aria-selected=true]', bar);
  if (on && bar.scrollWidth > bar.clientWidth) {
    const br = bar.getBoundingClientRect(), r = on.getBoundingClientRect();
    bar.scrollLeft = Math.max(0, r.left - br.left - (bar.clientWidth - r.width) / 2);
  }
}

function TABS() {
  return [
    { id: 'actions', label: 'Actions' },
    { id: 'skills', label: 'Skills', phone: true }, // phones only: the Skills column sits beside the tabs on wider screens
    ...(hasAlchemy(ch) ? [{ id: 'alchemy', label: 'Alchemy' }] : []),
    ...(ch.spellcasting.any ? [{ id: 'spells', label: 'Spells' }] : []),
    ...(ch.mythic ? [{ id: 'mythic', label: 'Mythic' }] : []),
    { id: 'feats', label: 'Feats & features' },
    { id: 'equipment', label: 'Equipment' },
    { id: 'inventory', label: 'Inventory' },
    { id: 'companions', label: 'Companions' },
    { id: 'crafting', label: 'Crafting' },
    { id: 'notes', label: 'Notes' },
    { id: 'favorites', label: 'Favorites' },
  ];
}

const TAB_RENDER = {};
// Below this width the Skills column would land under everything else, so it becomes a tab.
const narrowMQ = window.matchMedia('(max-width: 769px)');
narrowMQ.addListener(() => { if (tab === 'skills' && !narrowMQ.matches) { tab = 'actions'; render(); } });
TAB_RENDER.skills = (el) => {
  const aside = $('.sheet-cols > .col-right');
  el.innerHTML = `<div class="phone-skills">${aside ? aside.innerHTML : ''}</div>`;
};
const ACT_TABS = [{ id: 'basic', label: 'Basic' }, { id: 'skill', label: 'Skill' }, { id: 'special', label: 'Special' }];
const COSTS = [{ id: '1', label: '◆', title: 'One action' }, { id: '2', label: '◆◆', title: 'Two actions' }, { id: '3', label: '◆◆◆', title: 'Three actions' },
  { id: 'reaction', label: '⟲', title: 'Reaction' }, { id: 'free', label: '◇', title: 'Free action' }, { id: 'activity', label: 'Longer', title: 'Activities that take longer' }];
const MODES = [{ id: 'encounter', label: 'Combat' }, { id: 'exploration', label: 'Exploration' }, { id: 'downtime', label: 'Downtime' }];
const actF = Object.assign({ tab: 'basic', cost: '', mode: '', q: '', usable: false }, (() => { try { return JSON.parse(sessionStorage.getItem('pf2e.actFilters') || '{}'); } catch (e) { return {}; } })());
if (actF.tab === 'fav') actF.tab = 'basic'; // favorites have their own tab now
const saveActF = () => { try { sessionStorage.setItem('pf2e.actFilters', JSON.stringify({ ...actF, q: '' })); } catch (e) { /* ignore */ } };

/** Everything the Actions tab lists, sorted into basic / skill / special. */
function actionGroups() {
  const all = db.list('actions');
  const speeds = new Set((ch.speed.other || []).map((x) => x.type));
  const roll = (k) => (k === 'perception' ? { label: 'Perception', total: ch.perception.total, rank: ch.perception.rank } : { label: titleCase(k), total: ch.skills[k].total, rank: ch.skills[k].rank });
  // Basic
  const basic = all.filter((a) => ['basic', 'exploration', 'downtime'].includes(a.grp) && !(NEEDS_SPEED[a.slug] && !speeds.has(NEEDS_SPEED[a.slug])) && !skillActionKey(a))
    .map((rec) => ({ rec, head: rec.grp === 'exploration' ? 'Exploration activities' : rec.grp === 'downtime' ? 'Downtime activities' : CORE_BASIC.includes(rec.slug) ? 'Basic actions' : 'Specialty basic actions',
      rolls: (BASIC_ROLLS[rec.slug] || []).map(roll) }));
  // Skill: one group per skill (lores included), each listing what it can do
  const skill = [];
  const groups = [...Object.keys(ch.skills).map((k) => ({ key: k, ...roll(k) })),
    ...Object.entries(ch.lores || {}).map(([n, l]) => ({ key: 'lore', label: /lore$/i.test(n) ? n : n + ' Lore', total: l.total, rank: l.rank }))];
  for (const g of groups) {
    for (const [slug, info] of Object.entries(SKILL_ACTIONS)) {
      if (!info.skills.includes(g.key)) continue;
      const rec = skillActionRec(all, slug);
      if (!rec) continue;
      const cant = !!info.trained && !g.rank;
      skill.push({ rec, head: g.label, headRank: g.rank, headTotal: g.total, trainedOnly: !!info.trained, cant, total: g.total, attack: (rec.traits || []).includes('attack') });
    }
  }
  // Special: from class features, feats, archetypes, ancestry and items (their own actions, and what equipped gear can be activated for)
  const seen = new Set();
  const aRefs = limitedActionRefs(ch);
  const limited = (rec) => !!effectiveFreq(rec, ch) && !isActionDup(rec, aRefs);
  const special = [...ch.actions.map((a) => ({ rec: a.rec, src: a.source || '' })),
    ...ch.feats.filter((f) => (f.rec.action && f.rec.action !== 'passive') || limited(f.rec)).map((f) => ({ rec: f.rec, slot: f.slot, src: f.slot ? `${f.slot.mythic ? (hasTrait(f.rec, 'mythic') ? 'Mythic' : 'Archetype') : f.slot.label.replace(/ feat$/, '')} ${f.slot.level}` : f.source || 'Feat' })),
    ...ch.features.filter((f) => (f.rec.action && f.rec.action !== 'passive') || limited(f.rec)).map((f) => ({ rec: f.rec, src: f.source && f.source !== f.rec.name ? f.source : 'Class feature' })),
    ...(ch.itemActions || []).map((a) => ({ rec: a.rec, src: a.source && a.source !== a.rec.name ? a.source : 'Activate' }))]
    .filter((x) => !skillActionKey(x.rec) && !['basic', 'exploration', 'downtime'].includes(x.rec.grp) && !seen.has(x.rec.slug) && seen.add(x.rec.slug))
    .map((x) => ({ ...x, head: originOf(x) }));
  return { basic, skill, special };
}

// Under an action's rules text: the Medicine DC table for Treat Wounds and Battle Medicine, and this character's feats,
// features and items whose rules change the action (their text links to it: Mortal Healing → Treat Wounds).
const HEAL_DCS = [[15, 1, 0], [20, 2, 10], [30, 3, 30], [40, 4, 50]];
const MEDIC_BONUS = { 20: 5, 30: 10, 40: 15 }; // Medic Dedication's circumstance bonus to the Hit Points regained
// Psychics: a psi cantrip's window also shows what the conscious mind changes about it and its Amp, plus the
// amps from feats that can be used instead (Warp Space, Mental Balm…).
function psiExtras(ref) {
  const e = ch.spellcasting.entries.find((x) => x.mind && x.psiCantrips);
  const p = e && e.psiCantrips.find((x) => x.ref === ref);
  if (!p) return '';
  // Parallel Breakthrough's cantrip keeps the amp of the mind it comes from.
  const text = ((e.mind.psychic || {}).amps || {})[ref] || p.amp;
  const alts = ch.items.filter((i) => i.rec && i.rec.altAmp);
  let html = `<h4 class="act-x-h">Psi cantrip <span class="muted small">${esc(p.fromMind ? p.fromMind + ' (Parallel Breakthrough)' : e.mind.name)} · amp it by spending 1 Focus Point</span></h4>${text ? `<div class="rules-text psi-amp">${text}</div>` : ''}`;
  if (alts.length) html += `<h4 class="act-x-h">Other amps you know <span class="muted small">use one in place of the normal amp</span></h4>`
    + alts.map((i) => `<div class="rules-text psi-amp"><p><a class="ref" data-ref="${esc(refOf(i.rec).slice(1))}"><b>${esc(i.rec.name)}</b></a></p>${i.rec.altAmp}</div>`).join('');
  return html;
}
// Double Slice: the two Strikes with the weapons in hand, in either order (the second takes −2 unless it's agile).
// Dual Thrower lets thrown and one-handed ranged weapons join in; Flensing Slice's bleed follows the bigger weapon.
function doubleSliceExtras() {
  const thrower = ch.ownedSlugs.has('dual-thrower');
  const ok = (st) => st.item && st.item.equipped && st.rec.type === 'weapon' && st.rec.usage === 'held-in-one-hand'
    && (!st.ranged || (thrower && (st.traits || []).some((t) => /^thrown/.test(t) || st.rec.range)));
  const all = ch.strikes.filter(ok).filter((st, i, a) => a.findIndex((x) => x.item === st.item) === i);
  // The two in hand: melee weapons first, then (Dual Thrower) thrown or one-handed ranged ones.
  const ws = [...all.filter((x) => !x.ranged), ...all.filter((x) => x.ranged)].slice(0, 2);
  let html = '<h4 class="act-x-h">Your Double Slice <span class="muted small">each Strike uses your current multiple attack penalty; it counts as two attacks</span></h4>';
  if (ws.length < 2) return html + `<p class="small muted">Equip two one-handed melee weapons${thrower ? ' (or thrown / one-handed ranged weapons, Dual Thrower)' : ''} to see the numbers here.</p>`;
  const dice = (st) => Number((String(st.damage).match(/^(\d+)d/) || [])[1]) || 1;
  const rows = [];
  for (const [a, b] of [[ws[0], ws[1]], [ws[1], ws[0]]]) {
    const pen = (b.traits || []).includes('agile') ? 0 : -2;
    rows.push({ pen, html: `<td>${esc(a.name)} → ${esc(b.name)}</td><td class="mono">${signed(a.attack)}</td><td class="mono">${signed(b.attack + pen)}${pen ? ' <span class="muted small">(−2, not agile)</span>' : ''}</td>` });
  }
  const better = rows[0].pen !== rows[1].pen;
  html += `<table class="stat-table"><tr><th>Order</th><th>First</th><th>Second</th></tr>${rows.map((r) => `<tr>${r.html.replace('</td>', better && !r.pen ? ' <span class="badge ok-badge">better</span></td>' : '</td>')}</tr>`).join('')}</table>
    <p class="small muted">Both hit: ${ws.map((w) => `${esc(w.damage)}`).join(' + ')}, combined before resistances and weaknesses; precision damage only once.</p>`;
  const rest = all.filter((x) => !ws.includes(x));
  if (thrower && rest.length) html += `<p class="small muted">Dual Thrower: either Strike can be a throw or a one-handed ranged Strike instead (${rest.map((x) => `${esc(x.name)} ${signed(x.attack)}`).join(', ')}).</p>`;
  if (ch.ownedSlugs.has('flensing-slice')) {
    const n = Math.min(4, Math.max(...ws.map(dice)));
    html += `<p class="small"><b>Flensing Slice</b> (after both hit): ${n}d8 persistent bleed, and the target is off-guard with physical resistances −5 until your next turn.</p>`;
  }
  if (ch.ownedSlugs.has('dual-onslaught')) html += '<p class="small"><b>Dual Onslaught:</b> if both miss, apply one weapon\u2019s hit effects (not on a critical failure).</p>';
  return html;
}
function actionExtras(ref) {
  let html = psiExtras(ref);
  if (ref === '@feats/double-slice') html += doubleSliceExtras();
  if (ref === '@actions/treat-wounds' || ref === '@feats/battle-medicine') {
    // Chirurgeon: Crafting proficiency counts for the higher DCs.
    const rank = Math.max(ch.ranks.skills.medicine || 0, ch.skills.medicine.reqRank || 0);
    const medic = ch.ownedSlugs.has('medic-dedication');
    html += `<h4 class="act-x-h">Medicine DCs <span class="muted small">your Medicine ${signed(ch.skills.medicine.total)} (${esc(RANKS[rank].toLowerCase())}${ch.skills.medicine.reqRank > (ch.ranks.skills.medicine || 0) ? ', from Crafting' : ''})</span></h4>
      <table class="stat-table heal-dcs"><tr><th>DC</th><th>Needs</th><th>Success</th><th>Critical success</th></tr>
      ${HEAL_DCS.map(([dc, need, add]) => { const a = add + (medic ? MEDIC_BONUS[dc] || 0 : 0); return `<tr class="${rank >= need ? '' : 'out'}"><td class="mono">${dc}</td><td>${esc(RANKS[need].toLowerCase())}</td><td class="mono">2d8${a ? '+' + a : ''}</td><td class="mono">4d8${a ? '+' + a : ''}</td></tr>`; }).join('')}</table>
      ${medic ? '<p class="small muted">Includes Medic Dedication: +5 HP at DC 20, +10 at DC 30, +15 at DC 40.</p>' : ''}
      <p class="small muted">${ref === '@actions/treat-wounds' ? 'Hit Points regained. Keep treating for a full hour to double them. ' : 'Hit Points restored. '}Critical failure: the target takes 1d8 damage.</p>`;
  }
  const own = new Map();
  for (const i of ch.items || []) if (i.rec && (i.rec.acts || []).includes(ref)) own.set(refOf(i.rec), i.rec);
  for (const it of ch.inventory || []) if ((it.equipped || it.invested) && it.rec && (it.rec.acts || []).includes(ref)) own.set(it.ref, it.rec);
  own.delete(ref);
  if (own.size) html += `<h4 class="act-x-h">Your feats and items that mention it</h4>
    <div class="act-mods">${[...own].map(([r, rec]) => `<a class="ref chip-btn" data-ref="${esc(r.slice(1))}">${esc(rec.name)}</a>`).join('')}</div>`;
  return html ? `<div class="act-extras">${html}</div>` : '';
}

// ---- Action rows: shared by the Actions tab and the Favorites tab.
const actRight = (x) => {
  if (x.total != null) {
    if (x.cant) return '<span class="act-roll muted">Needs trained</span>';
    return x.attack ? `<span class="act-roll mono" title="Multiple attack penalty">${signed(x.total)} <i>${signed(x.total - 5)}</i> <i>${signed(x.total - 10)}</i></span>` : `<span class="act-roll mono">${signed(x.total)}</span>`;
  }
  if (x.rolls && x.rolls.length) return `<span class="act-roll">${x.rolls.map((r) => `${esc(r.label)} <b class="mono">${signed(r.total)}</b>`).join(' · ')}</span>`;
  if (x.src) return `<span class="src">${esc(x.src)}${effectiveFreq(x.rec, ch) && !isActionDup(x.rec, limitedActionRefs(ch)) ? ' · ' + esc(freqText(effectiveFreq(x.rec, ch))) : ''}</span>`;
  return '';
};
const actFavBtn = (x) => { const r = refOf(x.rec), on = state.favActions.includes(r); return readOnly && !on ? '' : `<button type="button" class="act-fav ${on ? 'on' : ''}" data-afav="${esc(r)}" aria-pressed="${on}" aria-label="${on ? 'Remove ' + esc(x.rec.name) + ' from favorites' : 'Add ' + esc(x.rec.name) + ' to favorites'}" ${readOnly ? 'disabled' : ''}>${on ? '★' : '☆'}</button>`; };
const actRow = (x) => `<div class="act-row ${x.cant ? 'cant' : ''}" data-row-show="${esc(refOf(x.rec))}" role="button" tabindex="0">${actFavBtn(x)}
  <span class="glyph" title="${esc(COSTS.find((c) => c.id === costOf(x.rec))?.title || '')}">${actionGlyph(x.rec) || '<span class="muted">—</span>'}</span>
  <span class="name">${esc(x.rec.name)}${x.trainedOnly ? ' <span class="badge">Trained</span>' : ''}${modeOf(x.rec) !== 'encounter' && !/^(Exploration|Downtime) activities$/.test(x.head || '') ? ` <span class="badge mode">${esc(titleCase(modeOf(x.rec)))}</span>` : ''}</span>${actRight(x)}${myCost(x.rec)}${curseBtn(x.rec)}${actUsesPips(x.rec)}</div>`;
// What costs a Mythic Point, for a mythic character: a button that spends it (dashed when the point is optional).
const myCost = (rec) => (ch.mythic && rec.mp && !readOnly ? spendBtn(rec.name).replace('my-spend', rec.mp === 2 ? 'my-spend opt' : 'my-spend') : '');
/** The buttons that spend a Mythic Point, wherever they are. */
function wireSpend(root) {
  $$('[data-myspend]', root).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); if (!readOnly) spendMythic(b.dataset.myspend, b.dataset.mynote || ''); }));
}
// Limited uses: one pip per use; tap to mark one used (tap again when all are used to clear them).
function actUsesPips(rec) {
  const fr = !isActionDup(rec, limitedActionRefs(ch)) && parseFreq(effectiveFreq(rec, ch));
  if (!fr) return '';
  const used = Math.min(fr.max, state.freqUsed[rec.slug] || 0);
  return `<button type="button" class="uses ${used >= fr.max ? 'spent' : ''}" data-uses="${esc(rec.slug)}" data-max="${fr.max}" ${readOnly ? 'disabled' : ''} aria-label="${esc(rec.name)}: ${used} of ${fr.max} used (${esc(freqText(fr))})" title="${esc(freqText(fr))}">${Array.from({ length: fr.max }, (_, i) => `<i class="${i < used ? 'on' : ''}"></i>`).join('')}<span>${used >= fr.max ? 'used' : fr.max - used + ' left'}</span></button>`;
}
/** Actions grouped under their headings. kind ('basic', 'skill', 'special' or 'fav') decides the order. */
function actListHtml(items, kind) {
  const heads = [];
  const byHead = {};
  for (const x of items) { if (!byHead[x.head]) { byHead[x.head] = []; heads.push(x); } byHead[x.head].push(x); }
  if (kind === 'special') heads.sort((a, b) => ORIGIN_ORDER.indexOf(a.head) - ORIGIN_ORDER.indexOf(b.head));
  const BASIC_HEADS = ['Basic actions', 'Specialty basic actions', 'Exploration activities', 'Downtime activities'];
  if (kind === 'basic') heads.sort((a, b) => BASIC_HEADS.indexOf(a.head) - BASIC_HEADS.indexOf(b.head));
  const order = { reaction: 3, free: 2, action: 1 };
  return heads.map((h) => {
    const rows = byHead[h.head].slice();
    if (kind !== 'skill') rows.sort((a, b) => (order[a.rec.action] || 0) - (order[b.rec.action] || 0) || a.rec.name.localeCompare(b.rec.name));
    else rows.sort((a, b) => Number(a.cant) - Number(b.cant) || a.rec.name.localeCompare(b.rec.name));
    const sub = kind === 'skill' ? `<span class="act-head-roll">${rankBadge(h.headRank)}<b class="mono">${signed(h.headTotal)}</b></span>` : '';
    return `<div class="act-group"><h4 class="act-head"><span>${esc(h.head)}</span>${sub}</h4>${rows.map(actRow).join('')}</div>`;
  }).join('');
}
/** Use pips, resets, ☆ and tap-for-details in a list of action rows; redraw() draws that list again. */
function wireActList(list, redraw) {
  $$('[data-uses]', list).forEach((u) => (u.onclick = (e) => {
    e.stopPropagation();
    if (readOnly) return;
    const slug = u.dataset.uses, max = Number(u.dataset.max);
    state.freqUsed[slug] = ((state.freqUsed[slug] || 0) + 1) % (max + 1);
    if (!state.freqUsed[slug]) delete state.freqUsed[slug];
    saveState(); redraw();
  }));
  wireSpend(list);
  $$('[data-curseuse]', list).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); useCursebound(b.dataset.curseuse); }));
  $$('[data-ureset]', list).forEach((b) => (b.onclick = () => {
    const t = Number(b.dataset.ureset);
    for (const x of limitedList(ch, state)) if (x.tier <= t) delete state.freqUsed[x.slug];
    saveState(); redraw();
  }));
  $$('[data-afav]', list).forEach((b) => (b.onclick = (e) => {
    e.stopPropagation();
    if (readOnly) return;
    const r = b.dataset.afav;
    state.favActions = state.favActions.includes(r) ? state.favActions.filter((x) => x !== r) : [...state.favActions, r];
    saveState(); redraw();
  }));
  $$('[data-row-show]', list).forEach((r) => {
    const open = () => showRef(db, r.dataset.rowShow, { extras: actionExtras });
    r.onclick = open;
    r.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } };
  });
}

/** After the initiative bonus: what only counts sometimes (Ten Paces), and a Chronoskimmer's results without a roll. */
function initiativeExtras() {
  const t = ch.initiative.total, own = (ch.initiative.notes || []).filter((n) => (n.pred || []).length === 1 && n.pred[0] === 'ten-paces' && n.value);
  const out = own.map((n) => `${signed(n.value)} with ${n.label}`);
  if (ch.ownedSlugs.has('chronoskimmer-dedication')) out.push(`stabilized ${10 + t}`, `destabilized ${19 + t} or ${1 + t} (DC 11 flat check)`);
  return out.length ? ` <span class="muted small">\u00b7 ${esc(out.join(' \u00b7 '))}</span>` : '';
}

// ---- The shield in hand: its Hardness and HP under yours, Shield Block (what it stops, what you both take) and Repair.
const canBlock = () => ch.ownedSlugs.has('shield-block') || !!ch.shield?.kinetic;
function shieldRow(s) {
  const pct = s.maxHp ? Math.round((s.hp / s.maxHp) * 100) : 0, up = !s.broken && (state.shieldRaised || ch.shieldRaisedBy);
  const tag = s.destroyed ? '<span class="sh-tag bad">Destroyed</span>' : s.broken ? '<span class="sh-tag bad">Broken</span>' : up ? '<span class="sh-tag ok">Raised</span>' : '';
  return `<div class="shield-row ${s.broken ? 'broken' : ''}" role="group" aria-label="Shield">
      <div class="sh-top"><span class="sh-name">${esc(s.name)}</span>${tag}<span class="sh-num">Hardness <b>${s.blockHardness}</b></span><span class="sh-num">HP <b>${s.hp}</b>/${s.maxHp}</span></div>
      ${!s.maxHp ? '' : `<div class="sh-bar" role="progressbar" aria-label="Shield Hit Points" aria-valuemin="0" aria-valuemax="${s.maxHp}" aria-valuenow="${s.hp}"><i style="width:${pct}%"></i>${s.tough ? '' : `<em title="Breaks at ${s.bt}"></em>`}</div>`}
      <div class="sh-foot"><span class="muted small">+${s.ac} AC raised · ${s.tough ? 'can\u2019t break, destroyed at 0' : `breaks at ${s.bt}`}${s.rune ? ` · ${esc(s.rune.toLowerCase())} reinforcing` : ''}${s.blockHardness > s.hardness ? ' · Everstand +2' : ''}</span>
      ${readOnly ? '' : `<span class="sh-acts no-print">${canBlock() ? `<button type="button" class="btn small" id="blockBtn" ${s.broken ? 'disabled' : ''}>Shield Block</button>` : ''}<button type="button" class="btn small" id="repairBtn">${s.hp < s.maxHp && !ch.shield.kinetic ? 'Repair' : 'HP'}</button></span>`}</div></div>`;
}
const setShieldHp = (id, hp, max) => { state.shieldHp = { ...(state.shieldHp || {}) }; if (hp >= max) delete state.shieldHp[id]; else state.shieldHp[id] = hp; };
function blockModal(start) {
  const s = ch.shieldStats, ally = ch.ownedSlugs.has('shield-warden'), up = state.shieldRaised || ch.shieldRaisedBy;
  const md = modal('Shield Block');
  md.body.innerHTML = `${up ? '' : '<p class="notice small" style="margin-top:0">Your shield isn\u2019t raised. You can only block with a raised shield.</p>'}
    <label class="field"><span>Physical damage from the attack</span><input type="number" id="sbDmg" inputmode="numeric" pattern="[0-9]*" min="0" value="${start || ''}" placeholder="0"></label>
    <div class="row hp-quick" style="gap:6px;margin-top:8px">${[1, 5, 10].map((n) => `<button type="button" class="btn small" data-sbq="${n}">+${n}</button>`).join('')}<button type="button" class="btn small" data-sbq="0">Clear</button></div>
    <div class="sb-out" aria-live="polite"></div>
    <div class="row end" style="gap:8px;margin-top:12px">${ally ? '<button type="button" class="btn" data-sbgo="ally">Block for an ally</button>' : ''}<button type="button" class="btn primary" data-sbgo="me">Block</button></div>`;
  const inp = $('#sbDmg', md.body), out = $('.sb-out', md.body);
  const draw = () => {
    const r = shieldBlock(s, inp.value);
    out.innerHTML = `<div class="sb-line"><span>${esc(s.name)} stops</span><b>${r.stopped}</b></div><div class="sb-line"><span>You take</span><b>${r.rest}</b></div>
      <div class="sb-line"><span>The shield takes</span><b>${r.rest}</b><span class="muted small">HP ${s.hp} → ${r.hp}</span></div>
      ${r.destroys ? '<p class="bad small">This destroys the shield.</p>' : r.breaks && ch.shield.kinetic ? '<p class="bad small">This breaks the shield, so it crumbles to rust. Use the impulse again for a new one.</p>' : r.breaks ? '<p class="bad small">This breaks the shield: it gives no AC and can\u2019t block until it\u2019s repaired.</p>' : ''}`;
    $$('[data-sbgo]', md.body).forEach((b) => (b.disabled = !r.damage));
  };
  inp.oninput = draw;
  $$('[data-sbq]', md.body).forEach((b) => (b.onclick = () => { const n = Number(b.dataset.sbq); inp.value = n ? (Number(inp.value) || 0) + n : ''; draw(); }));
  const go = (forAlly) => {
    const r = shieldBlock(s, inp.value);
    if (!r.damage) return;
    setShieldHp(s.id, r.hp, s.maxHp);
    if (r.breaks || r.destroys) {
      state.shieldRaised = false;
      if (s.id === 'kinetic:rusty-shield') { state.kineticShield = false; delete state.shieldHp[s.id]; } // it crumbles
    }
    md.close();
    toast(`Blocked ${r.stopped}. ${forAlly ? `Your ally takes ${r.rest}` : `You take ${r.rest}`}${r.destroys ? '. The shield is destroyed!' : r.breaks ? '. The shield is broken!' : ''}`, r.breaks || r.destroys ? 'error' : 'ok');
    if (r.rest && !forAlly) takeDamage(r.rest); else change();
  };
  $$('[data-sbgo]', md.body).forEach((b) => (b.onclick = () => go(b.dataset.sbgo === 'ally')));
  inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); go(false); } };
  draw(); inp.focus(); inp.select();
}
function repairModal() {
  const s = ch.shieldStats, rank = ch.ranks.skills.crafting || 0, ok = repairHp(rank, false), crit = repairHp(rank, true);
  const md = modal('Shield Hit Points');
  md.body.innerHTML = `<p class="small" style="margin-top:0">${esc(s.name)}: <b>${s.hp}/${s.maxHp}</b> HP${s.tough ? '' : `, breaks at ${s.bt}`}.${s.destroyed && !s.tough ? ' A destroyed shield can\u2019t be Repaired; set its HP by hand if your GM allows it.' : ''}</p>
    <p class="small muted">${s.tough ? 'It gets all its HP back when you rest for 10 minutes and in your daily preparations, even after it was destroyed: press Full.' : ch.shield.kinetic ? 'It crumbles when it breaks. Use the impulse again for a new one.' : 'Repair takes 10 minutes, a repair kit and a Crafting check.'}</p>
    ${ch.shield.kinetic ? '' : `<div class="row" style="gap:8px;flex-wrap:wrap"><button type="button" class="btn" data-rep="${ok}" ${s.destroyed || s.hp >= s.maxHp ? 'disabled' : ''}>Success: +${ok}</button><button type="button" class="btn" data-rep="${crit}" ${s.destroyed || s.hp >= s.maxHp ? 'disabled' : ''}>Critical success: +${crit}</button></div>`}
    <label class="field" style="margin-top:12px"><span>Or set its HP</span><input type="number" id="shHp" inputmode="numeric" pattern="[0-9]*" min="0" max="${s.maxHp}" value="${s.hp}"></label>
    <div class="row end" style="gap:8px;margin-top:12px"><button type="button" class="btn" data-shfull>Full</button><button type="button" class="btn primary" data-shset>Set</button></div>`;
  const set = (hp) => { const n = Math.max(0, Math.min(s.maxHp, Math.trunc(Number(hp)) || 0)); setShieldHp(s.id, n, s.maxHp); md.close(); change(); toast(`${s.name}: ${n}/${s.maxHp} HP`, 'ok'); };
  $$('[data-rep]', md.body).forEach((b) => (b.onclick = () => set(s.hp + Number(b.dataset.rep))));
  $('[data-shfull]', md.body).onclick = () => set(s.maxHp);
  $('[data-shset]', md.body).onclick = () => set($('#shHp', md.body).value);
}

// ---- The oracle's curse: cursebound goes up with each cursebound ability, and only Refocusing brings it down.
function curseRow(c) {
  return `<div class="pip-row curse-row"><span class="pip-label" title="${esc(c.name)}">Curse</span>${Array.from({ length: Math.max(c.max, c.value) }, (_, i) => `<button type="button" class="pip dy ${c.value > i ? 'on' : ''}" data-curse="${i + 1}" aria-label="Cursebound ${i + 1}" aria-pressed="${c.value > i}"></button>`).join('')}
    ${readOnly ? '' : '<button type="button" class="btn small no-print" id="refocusBtn" title="10 minutes: a Focus Point back and cursebound down by 1">Refocus</button>'}</div>`;
}
function setCurse(n) {
  n = Math.max(0, n);
  const c = state.conditions.find((x) => x.slug === 'cursebound');
  if (!n) state.conditions = state.conditions.filter((x) => x !== c);
  else if (c) c.value = n; else state.conditions.push({ slug: 'cursebound', value: n });
}
function useCursebound(name) {
  const c = ch.curse;
  if (!c || readOnly) return;
  if (c.value >= c.max) { toast(`You\u2019re at cursebound ${c.max}, your limit: Refocus before you use ${name}.`, 'error'); return; }
  setCurse(c.value + 1);
  change();
  toast(`${name}: you\u2019re now cursebound ${c.value + 1}.`);
}
function refocus() {
  const max = ch.spellcasting.focus.max || ch.focusMax || 0, was = ch.curse.value, all = ch.ownedSlugs.has('revelations-focus');
  const got = Math.min(max, all ? max : (state.focus || 0) + 1) - (state.focus || 0);
  if (!was && got <= 0) { toast('Nothing to Refocus: your curse is quiet and your Focus Points are full.'); return; }
  if (got > 0) state.focus += got;
  setCurse(was - 1);
  if (state.toggles) delete state.toggles['used-diverse-mystery'];
  change();
  toast(`Refocused (10 minutes): ${[got > 0 ? `${got} Focus Point${got > 1 ? 's' : ''} back` : '', was ? (was > 1 ? `cursebound ${was - 1}` : 'no longer cursebound') : ''].filter(Boolean).join(', ')}.`, 'ok');
}
// A button on every cursebound ability that raises your curse by 1.
const curseBtn = (rec) => (ch.curse && !readOnly && (rec.traits || []).includes('cursebound') ? `<button type="button" class="btn small curse-use" data-curseuse="${esc(rec.name)}" title="Use it: your cursebound value goes up by 1">Curse +1</button>` : '');

// ---- Mystic's vitality network: Hit Points to give away (Transfer Vitality), some back each turn, all of them on Refocus.
const vitalityNow = () => { const v = ch.resources.vitalityNetwork; return Math.max(0, Math.min(state.vitality ?? v.max, v.max)); };
function vitalityRow(v) {
  const n = vitalityNow(), btn = (a, l, t, off) => `<button type="button" class="btn small" data-vn="${a}" title="${esc(t)}" ${off || readOnly ? 'disabled' : ''}>${l}</button>`;
  return `<div class="pip-row vn-row"><span class="pip-label" title="Vitality network">Vitality</span><b class="mono">${n}/${v.max}</b>
    <span class="vn-acts no-print">${btn('transfer', 'Transfer', `Transfer Vitality: up to ${v.transfer} Hit Points to yourself or a bonded creature within 60 feet`, !n)}${btn('turn', '+' + v.regain, `Start of your turn in combat: the network regains ${v.regain}`, n >= v.max)}${btn('full', 'Full', 'Refocus: the network regains all its Hit Points', n >= v.max)}</span></div>`;
}
function vitalityAct(a) {
  const v = ch.resources.vitalityNetwork, n = vitalityNow();
  if (a === 'turn') { state.vitality = Math.min(v.max, n + v.regain); change(); return; }
  if (a === 'full') { state.vitality = v.max; change(); return; }
  const top = Math.min(n, v.transfer);
  const md = modal('Transfer Vitality');
  md.body.innerHTML = `<p class="small" style="margin-top:0">Move up to ${top} Hit Points out of your network (${n}/${v.max}).</p>
    <label class="field"><span>Hit Points</span><input type="number" inputmode="numeric" min="1" max="${top}" value="${top}" data-vnn></label>
    <div class="row end" style="gap:8px;margin-top:10px"><button type="button" class="btn" data-vnself>Heal myself</button><button type="button" class="btn primary" data-vnally>Heal an ally</button></div>`;
  const go = (self) => {
    const k = Math.max(1, Math.min(top, Number($('[data-vnn]', md.body).value) || 0));
    state.vitality = n - k;
    if (self) state.hp = Math.min(ch.hp.max, state.hp + k);
    md.close(); change(); toast(self ? `You regain ${k} HP` : `${k} HP for your ally: tell them`, 'ok');
  };
  $('[data-vnself]', md.body).onclick = () => go(true);
  $('[data-vnally]', md.body).onclick = () => go(false);
}

// ---- Starfinder ammunition: a gun's magazine, or the battery or chem tank in it (ammo.js keeps the rules).
const invItem = (id) => (id ? build.inventory.find((x) => x.id === id) : null);
const hostName = (id) => { const h = invItem(id); return h ? itemName({ ...h, rec: db.get(h.ref) || {} }) : ''; };
/** The magazine bar under a ranged Strike (and its Fire and Reload buttons). */
function ammoLine(item) {
  const it = invItem(item && item.id), m = it && magazine(build.inventory, it, db);
  if (!m) return '';
  const rec = db.get(it.ref);
  const what = m.power ? (m.source ? esc(m.sourceRec.name) : `No ${m.type === 'chem-tank' ? 'chem tank' : 'battery'}`) : 'Magazine';
  const pct = m.max ? Math.round((m.n / m.max) * 100) : 0;
  const low = m.n < m.expend;
  const rl = rec.reload != null && rec.reload !== '' && rec.reload !== '-' ? Number(rec.reload) : null;
  return `<div class="s-ammo ${low ? 'empty' : ''}"><span class="am-what">${what}</span><span class="am-bar" aria-hidden="true"><i style="width:${pct}%"></i></span>
    <span class="am-n">${m.power && !m.source ? '' : `<b>${m.n}</b>/${m.max} ${esc(m.unit)}`}${m.expend > 1 ? `${m.power && !m.source ? '' : ' · '}${m.expend} a shot` : ''}</span>
    ${readOnly ? '' : `<span class="am-acts no-print"><button type="button" class="btn small ${low ? '' : 'primary'}" data-fire="${esc(it.id)}" ${low ? 'disabled' : ''} title="Spend ${m.expend} ${esc(m.unit)}">Fire</button><button type="button" class="btn small ${low ? 'primary' : ''}" data-reload="${esc(it.id)}" title="${rl != null ? `Reload ${rl}: ${rl === 1 ? 'one Interact action' : rl + ' Interact actions'}` : 'Reload'}">Reload${rl ? ' · ' + rl : ''}</button></span>`}</div>`;
}
function wireAmmo(el) {
  if (readOnly) return;
  $$('[data-fire]', el).forEach((b) => (b.onclick = (e) => {
    e.stopPropagation();
    const it = invItem(b.dataset.fire); if (!it) return;
    const before = JSON.stringify(build.inventory);
    const r = fire(build.inventory, it, db);
    if (!r.ok) { toast(r.msg, 'error', { action: 'Reload', onAction: () => openReload(it.id) }); return; }
    build.inventory = r.inv;
    saveBuild(); change();
    const name = itemName({ ...it, rec: db.get(it.ref) });
    // One "shots left" message at a time, so firing several times doesn't stack them up.
    document.querySelectorAll('#toasts .toast.ammo-left').forEach((t) => t.remove());
    toast(`${name}: ${r.n}/${r.max} ${r.unit} left${r.usedUp ? ' · chem tank used up' : ''}`, 'info ammo-left', {
      action: 'Undo', onAction: () => { build.inventory = JSON.parse(before); saveBuild(); change(); },
    });
  }));
  $$('[data-reload]', el).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); openReload(b.dataset.reload); }));
  $$('[data-recharge]', el).forEach((b) => (b.onclick = (e) => {
    e.stopPropagation();
    const id = b.dataset.recharge === 'all' ? null : b.dataset.recharge;
    const before = JSON.stringify(build.inventory);
    const r = recharge(build.inventory, db, id);
    build.inventory = r.inv; saveBuild(); change();
    toast(id ? 'Battery recharged' : `${r.n} ${r.n === 1 ? 'battery' : 'batteries'} recharged`, 'ok', { action: 'Undo', onAction: () => { build.inventory = JSON.parse(before); saveBuild(); change(); } });
  }));
}
/** Reload a gun: pick the rounds, battery or chem tank to load (or take out what's in it). */
function openReload(id) {
  const it = invItem(id); if (!it) return;
  const rec = db.get(it.ref), m = magazine(build.inventory, it, db);
  if (!m) return;
  const name = itemName({ ...it, rec });
  const md = modal('Reload ' + name);
  const draw = () => {
    const cur = magazine(build.inventory, it, db);
    const ch0 = reloadChoices(build.inventory, it, db), strong = tooStrong(build.inventory, it, db);
    const kindName = cur.type === 'battery' ? 'batteries' : cur.type === 'chem-tank' ? 'chem tanks' : 'projectile ammo';
    const rl = rec.reload != null && rec.reload !== '' && rec.reload !== '-' ? Number(rec.reload) : null;
    const now = cur.power ? (cur.source ? `${esc(cur.sourceRec.name)}: <b>${cur.n}</b>/${cur.max} ${cur.unit}` : `No ${cur.type === 'chem-tank' ? 'chem tank' : 'battery'} loaded`) : `Magazine: <b>${cur.n}</b>/${cur.max} rounds`;
    md.body.innerHTML = `<p class="small" style="margin-top:0">${now}${cur.expend > 1 ? ` · each shot spends ${cur.expend}` : ''}${rl != null ? `<br><span class="muted">Reload ${rl}: ${rl === 0 ? 'part of firing' : rl === 1 ? 'one Interact action' : rl + ' Interact actions'}, with a free hand.</span>` : ''}</p>
      ${ch0.length ? `<div class="upg-list">${ch0.map((c) => {
        const fill = cur.power ? `${c.n}/${c.max} ${cur.unit}` : `${c.n} rounds · loads ${Math.min(cur.max - cur.n, c.n)}`;
        const can = cur.power || cur.n < cur.max;
        return `<div class="upg-row" style="align-items:center"><div class="grow"><b>${esc(c.rec.name)}</b>${c.x.qty > 1 && cur.power ? ` <span class="muted small">×${c.x.qty}</span>` : ''}<div class="muted small">${esc(fill)}</div></div>
          <button type="button" class="btn small ${can ? 'primary' : ''}" data-load="${esc(c.x.id)}" ${can ? '' : 'disabled'}>${cur.power ? (cur.source ? 'Swap in' : 'Load') : 'Load'}</button></div>`;
      }).join('')}</div>` : `<p class="muted small">You have no ${kindName}${cur.power ? ` this weapon can use (up to ${esc(gradeOf(it, rec) || 'commercial')} grade)` : ''}.</p>`}
      ${strong.length ? `<p class="muted small">${esc([...new Set(strong.map((r) => r.name))].join(', '))}: above this weapon's grade (${esc(gradeOf(it, rec) || 'commercial')}).</p>` : ''}
      <div class="row end" style="gap:8px;margin-top:10px">${(cur.power ? cur.source : cur.n) ? `<button type="button" class="btn" data-unload>${cur.power ? 'Take it out' : 'Unload'}</button>` : ''}<button type="button" class="btn" data-shopnow>Shop</button></div>`;
    $$('[data-load]', md.body).forEach((b) => (b.onclick = () => {
      const before = JSON.stringify(build.inventory);
      const r = reload(build.inventory, it, b.dataset.load, db);
      build.inventory = r.inv; saveBuild(); change();
      toast(r.msg, 'ok', { action: 'Undo', onAction: () => { build.inventory = JSON.parse(before); saveBuild(); change(); } });
      md.close();
    }));
    const un = $('[data-unload]', md.body);
    if (un) un.onclick = () => { build.inventory = unload(build.inventory, it, db); saveBuild(); change(); draw(); };
    $('[data-shopnow]', md.body).onclick = () => { md.close(); openShop(); };
  };
  draw();
}

// The Munitions Master's light mortar: a Launch has no attack roll, only its area and your class DC.
const mortarRow = (m) => `<div class="strike"><div class="s-name" data-show="@classfeatures/light-mortar-innovation" role="button"><b>Light Mortar: Launch</b><div class="s-traits">${['Range ' + m.range + ' ft', 'attack', 'manipulate'].map(esc).join(' · ')}</div></div>
      <div class="dmg">${esc(m.damage)}</div>
      <div class="s-area"><b>Launch</b> <span class="s-area-dc">DC ${m.dc}</span> basic Reflex · ${esc(m.shape)} · at least 10 ft away</div>
      ${m.notes.length ? `<div class="s-notes s-rune-notes">${m.notes.map((n) => `<div><b>${esc(n.label)}.</b> ${esc(n.text)}</div>`).join('')}</div>` : ''}</div>`;

// Overdrive: roll Crafting, say how it went, and the effect goes on (or off) with its damage counted in your Strikes.
const OVERDRIVE = '@feat-effects/effect-overdrive';
function openOverdrive() {
  const on = state.effects.find((e) => e.ref === OVERDRIVE), now = on && (on.sel || {}).baseDamage, sk = ch.skills.crafting;
  const m = modal('Overdrive', { cls: 'od-modal' });
  m.body.innerHTML = `<p>Roll <b>Crafting ${signed(sk.total)}</b> against <b>DC ${DC_BY_LEVEL[ch.level]}</b>, then pick how it went.</p>
    <div class="od-list">${overdriveOutcomes(ch).map((o) => `<button type="button" class="btn od-opt ${now === o.id ? 'primary' : ''}" data-od="${o.id}"><b>${o.label}</b><span>${esc(o.text)}</span></button>`).join('')}</div>
    ${on ? '<div class="row end" style="margin-top:12px"><button type="button" class="btn" data-od="end">End Overdrive</button></div>' : ''}`;
  $$('[data-od]', m.body).forEach((b) => (b.onclick = async () => {
    const id = b.dataset.od, strong = now === 'success' || now === 'critical-success';
    m.close();
    if (id === 'failure' && strong) { toast('A failure changes nothing: your Overdrive goes on.'); return; }
    if (id === 'success' && now === 'critical-success') { toast('You\u2019re already in critical overdrive.'); return; }
    state.effects = state.effects.filter((e) => e.ref !== OVERDRIVE);
    if (id === 'critical-failure') toast(`Take ${Math.ceil(ch.level / 2)} fire damage. No Overdrive for 1d4 rounds.`, 'error');
    else if (id !== 'end') { await db.load(['spell-effects', 'feat-effects', 'equipment-effects']); state.effects.push({ ref: OVERDRIVE, sel: { baseDamage: id } }); }
    change();
  }));
}

TAB_RENDER.actions = (el) => {
  el.innerHTML = `<h3 class="sub-head">Strikes</h3>${(ch.toggles || []).length ? `<div class="strike-toggles" role="group" aria-label="Strike options">${ch.toggles.map((t) => (t.subs.length
    ? `<label class="st-tog ${t.on ? 'on' : ''}" title="${esc(t.source)}"><span>${t.option === 'bomber-field-vials' ? 'Vial damage' : esc(t.label)}</span><select data-tog="${esc(t.option)}" ${readOnly ? 'disabled' : ''}>${t.always ? '' : `<option value="">${t.option === 'bomber-field-vials' ? 'Acid (normal)' : t.option === 'stellar-attunement' ? 'Unattuned' : t.crystal ? 'Not used' : 'Off'}</option>`}${t.subs.map((x) => `<option value="${esc(x.value)}" ${t.on === x.value ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select></label>`
    : `<label class="st-tog ${t.on ? 'on' : ''}" title="${esc(t.source)}"><input type="checkbox" data-tog="${esc(t.option)}" ${t.on ? 'checked' : ''} ${readOnly ? 'disabled' : ''}><span>${esc(t.label)}</span></label>`)).join('')}</div>` : ''}${ch.strikes.map((s) => `
    <div class="strike"><div class="s-name" ${s.rec._pack ? `data-show="${esc(refOf(s.rec))}" role="button"` : ''}><b>${esc(s.name)}${s.item && s.item.qty > 1 ? ` <span class="muted small">×${s.item.qty}</span>` : ''}</b>${s.item && s.item.left != null ? ` <span class="badge ${s.item.left ? '' : 'warn'}">${s.item.left} left${s.item.infused ? ' · infused' : ''}</span>` : ''}
      <div class="s-traits">${[esc(s.ranged ? 'Ranged' + (s.range ? ' ' + s.range + ' ft' : '') : 'Melee'), ...(s.ranged && s.rec.sys !== 'sf' && Number(s.rec.reload) > 0 ? [`Reload ${Number(s.rec.reload)}`] : []), ...s.traits.filter((t) => t !== 'consumable').map((t) => traitLink(t, true, db.traits))].join(' · ')}</div>
      ${(s.runes || []).length || s.material ? `<div class="s-runes">${(s.runes || []).map((r) => { const ref = runeRef(db, db.runeData?.weapon?.[r.slug]); return `<span class="badge rune-badge" ${ref ? `data-show="${esc(ref)}" role="button"` : ''}>${esc(r.name)}</span>`; }).join(' ')}${s.material ? ` <span class="badge mat-badge">${esc(materialLabel(db, s.material))}</span>` : ''}</div>` : ''}</div>
      <div class="atk" aria-label="Attack bonuses"><span>${signed(s.attack)}</span><span>${signed(s.map[0])}</span><span>${signed(s.map[1])}</span></div>
      <div class="dmg">${esc(s.damage)}${s.persistent ? `<div class="tiny muted">${esc(s.persistent)}</div>` : ''}${s.splash ? `<div class="tiny muted">${s.splash} splash</div>` : ''}</div>
      ${s.area ? `<div class="s-area"><b>${esc(s.area.kind)}</b> <span class="s-area-dc">DC ${s.area.dc}</span> basic Reflex · ${esc(s.area.damage)} · ${esc(s.area.shape)}</div>` : ''}
      ${s.ranged ? ammoLine(s.item) : ''}
      ${s.notes.length || s.dmgNotes.length ? `<div class="s-notes">${[...s.notes, ...s.dmgNotes].map((n) => `${signed(n.value)} ${esc(n.label)} (situational)`).join(' · ')}</div>` : ''}
      ${(s.runeNotes || []).length ? `<div class="s-notes s-rune-notes">${s.runeNotes.map((n) => `<div><b>${esc(n.label)}.</b> ${esc(n.text)}</div>`).join('')}</div>` : ''}</div>`).join('')}${ch.mortar ? mortarRow(ch.mortar) : ''}
    <div class="act-tools">
      <div class="act-seg" role="tablist" aria-label="Kinds of actions">${ACT_TABS.map((t) => `<button type="button" role="tab" data-acttab="${t.id}" aria-selected="${actF.tab === t.id}">${t.label} <span class="n"></span></button>`).join('')}</div>
      <label class="act-search"><span class="sr-only">Search actions</span><input type="search" placeholder="Search actions…" value="${esc(actF.q)}" autocomplete="off" enterkeyhint="search"></label>
    </div>
    <div class="act-chips" role="group" aria-label="Filters">
      ${COSTS.map((c) => `<button type="button" class="chipbtn ${actF.cost === c.id ? 'on' : ''}" data-cost="${c.id}" title="${c.title}" aria-pressed="${actF.cost === c.id}">${c.label}</button>`).join('')}
      <span class="sep"></span>
      ${MODES.map((m) => `<button type="button" class="chipbtn ${actF.mode === m.id ? 'on' : ''}" data-mode="${m.id}" aria-pressed="${actF.mode === m.id}">${m.label}</button>`).join('')}
      <button type="button" class="chipbtn usable ${actF.usable ? 'on' : ''}" data-usable aria-pressed="${actF.usable}" ${actF.tab === 'skill' ? '' : 'hidden'}>Hide untrained</button>
    </div>
    <div class="act-list" aria-live="polite"></div>`;
  wireAmmo(el);
  const groups = actionGroups();
  const list = $('.act-list', el);
  const q = () => actF.q.trim().toLowerCase();
  const pass = (x) => (!actF.cost || costOf(x.rec) === actF.cost) && (!actF.mode || modeOf(x.rec) === actF.mode)
    && (!q() || x.rec.name.toLowerCase().includes(q()) || (x.head || '').toLowerCase().includes(q()))
    && !(actF.tab === 'skill' && actF.usable && x.cant);
  const draw = () => {
    const counts = {};
    for (const t of ACT_TABS) counts[t.id] = groups[t.id].filter(pass).length;
    $$('[data-tog]', el).forEach((i) => (i.onchange = () => { state.toggles[i.dataset.tog] = i.type === 'checkbox' ? i.checked : (i.value || null); change(); }));
    $$('[data-acttab]', el).forEach((b) => { b.querySelector('.n').textContent = counts[b.dataset.acttab]; b.setAttribute('aria-selected', String(actF.tab === b.dataset.acttab)); });
    $('[data-usable]', el).hidden = actF.tab !== 'skill';
    const items = groups[actF.tab].filter(pass);
    if (!items.length) {
      list.innerHTML = `<p class="muted small act-empty">${actF.tab === 'special' && !groups.special.length ? 'No special actions yet — they come from your class, feats, archetypes, ancestry and equipped items.' : 'Nothing matches these filters.'}</p>`;
      return;
    }
    list.innerHTML = actListHtml(items, actF.tab);
    // Special actions: how many limited uses are spent, and resets for the short ones.
    const lim = actF.tab === 'special' ? limitedList(ch, state) : [];
    if (lim.length) {
      const spent = lim.reduce((a, x) => a + x.used, 0), total = lim.reduce((a, x) => a + x.max, 0);
      list.insertAdjacentHTML('afterbegin', `<div class="uses-bar"><span><b>Limited uses</b> <span class="muted">${spent} of ${total} spent · daily ones come back when you Rest</span></span>
        ${readOnly ? '' : RESET_TIERS.filter((r) => lim.some((x) => x.tier <= r.tier && x.used)).map((r) => `<button type="button" class="chipbtn" data-ureset="${r.tier}">↺ ${esc(r.label)}</button>`).join('')}</div>`);
    }
    wireActList(list, draw);
  };
  $$('[data-acttab]', el).forEach((b) => (b.onclick = () => { actF.tab = b.dataset.acttab; saveActF(); draw(); }));
  $$('[data-cost]', el).forEach((b) => (b.onclick = () => { actF.cost = actF.cost === b.dataset.cost ? '' : b.dataset.cost; saveActF(); $$('[data-cost]', el).forEach((x) => { x.classList.toggle('on', x.dataset.cost === actF.cost); x.setAttribute('aria-pressed', String(x.dataset.cost === actF.cost)); }); draw(); }));
  $$('[data-mode]', el).forEach((b) => (b.onclick = () => { actF.mode = actF.mode === b.dataset.mode ? '' : b.dataset.mode; saveActF(); $$('[data-mode]', el).forEach((x) => { x.classList.toggle('on', x.dataset.mode === actF.mode); x.setAttribute('aria-pressed', String(x.dataset.mode === actF.mode)); }); draw(); }));
  $('[data-usable]', el).onclick = (e) => { actF.usable = !actF.usable; saveActF(); e.currentTarget.classList.toggle('on', actF.usable); e.currentTarget.setAttribute('aria-pressed', String(actF.usable)); draw(); };
  const inp = $('.act-search input', el);
  inp.oninput = () => { actF.q = inp.value; draw(); };
  draw();
};

// ---- Feat rows: shared by the Feats tab and the Favorites tab. ☆ marks a favorite feat (kept in the player's account).
const featSelText = (key) => {
  const inst = ch.items.find((i) => i.key === key);
  const vals = inst ? Object.values(inst.selLabel || {}) : [];
  return vals.length ? `<div class="sub">${esc(vals.join(', '))}</div>` : '';
};
const featStar = (f) => {
  if (readOnly) return '';
  const on = isFavFeat(f.rec.slug);
  return `<button type="button" class="feat-fav ${on ? 'on' : ''}" data-ffav="${esc(f.rec.slug)}" aria-pressed="${on}" aria-label="${on ? 'Remove ' + esc(f.rec.name) + ' from favorites' : 'Add ' + esc(f.rec.name) + ' to favorites'}" title="${on ? 'Favorite feat' : 'Add to favorite feats'}">${on ? '★' : '☆'}</button>`;
};
const featEntry = (f) => `<div class="entry"><span class="lvl">${f.slot ? f.slot.level : ''}</span><div class="grow"><span class="name" data-show="${esc(refOf(f.rec))}">${esc(f.rec.name)}</span> <span class="muted small">${actionGlyph(f.rec)}</span>${f.source ? `<div class="sub">from ${esc(f.source)}</div>` : ''}${featSelText(f.key)}</div>${featStar(f)}</div>`;
const featBySlot = (a, b) => (a.slot?.level || 0) - (b.slot?.level || 0);
function wireFeatFavs(el) {
  $$('[data-ffav]', el).forEach((b) => (b.onclick = (e) => {
    e.stopPropagation();
    const on = toggleFavFeat(b.dataset.ffav);
    toast(on ? 'Added to favorite feats' : 'Removed from favorite feats', 'ok'); // the tab redraws itself (onPrefsChange)
  }));
}

// ---- Class, subclass, ancestry and background features: what the character has, by level, with a line on each, and
// what the class brings next.
const FEATURE_KIND = { classfeatures: 'Class feature', ancestryfeatures: 'Ancestry feature', heritages: 'Heritage', ancestries: 'Ancestry', backgrounds: 'Background', deities: 'Deity' };
const featLvl = (i) => (typeof i.lvl === 'number' ? i.lvl : i.rec.level || 0);
const byFeatLvl = (a, b) => featLvl(a) - featLvl(b) || a.rec.name.localeCompare(b.rec.name);
// A kineticist's junctions: which part of the gate's table each one is.
const JUNCTIONS = { critical: 'Critical Blast', resistance: 'Elemental Resistance', impulse: 'Impulse Junction', aura: 'Aura Junction', skill: 'Skill Junction' };
/** What a gate or junction row says: the junction's own text, or for a gate the junctions you have with it. */
function gateSum(i) {
  if (i.rec.slug === 'gate-junction') return JUNCTIONS[i.sel?.junction] && i.sel.element ? { kind: titleCase(i.sel.element), ref: `@classfeatures/${i.sel.element}-gate`, jn: i.sel.junction } : null;
  const el = (i.rec.slug.match(/^(air|earth|fire|metal|water|wood)-gate$/) || [])[1];
  if (!el || i.pack !== 'classfeatures') return null;
  const own = Object.keys(JUNCTIONS).filter((j) => ch.options.has(`junction:${el}:${j}`));
  // A single gate's impulse junction has no row of its own: its text goes here.
  if (own.includes('impulse') && ch.options.has('kinetic-gate:initial:single-gate') && ch.options.has(`kinetic-gate:first-element:${el}-gate`)) return { ref: i.ref, jn: 'impulse', own: true };
  return { text: own.length ? 'Junctions you have: ' + own.map((j) => JUNCTIONS[j].replace(' Junction', '').toLowerCase()).join(', ') + '.' : 'No junctions yet.' };
}
const featureRow = (i, depth = 0, kind = '', g = gateSum(i)) => `<div class="entry cf-row ${depth ? 'cf-child' : ''}" style="${depth > 1 ? `margin-left:${(depth - 1) * 18}px` : ''}"><span class="lvl">${featLvl(i) || ''}</span><div class="grow">
  <span class="name" data-show="${esc(i.ref)}">${esc(i.rec.name)}</span>${kind || g?.kind ? ` <span class="muted tiny">${esc(kind || g.kind)}</span>` : ''}${featSelText(i.key)}
  <div class="cf-sum muted small" ${g?.text ? '' : `data-sum="${esc(g?.ref || i.ref)}"${g?.jn ? ` data-jn="${g.jn}"${g.own ? ' data-own="1"' : ''}` : ''}`}>${esc(g?.text || '')}</div></div></div>`;
function featuresHtml() {
  const items = ch.items.filter((i) => FEATURE_KIND[i.pack]);
  const cfs = items.filter((i) => i.pack === 'classfeatures');
  // Features the class gives directly ("cf:conscious-mind"), each with what its choice brought under it (the mind, gate,
  // bloodline… and what those grant in turn).
  const roots = cfs.filter((i) => i.key.startsWith('cf:') && !i.key.includes('>')).sort(byFeatLvl);
  const tree = (root) => {
    const kids = cfs.filter((i) => i.key.startsWith(root.key + '>')).sort(byFeatLvl);
    return featureRow(root) + kids.map((k) => featureRow(k, k.key.split('>').length - 1)).join('');
  };
  const other = cfs.filter((i) => !(i.key.startsWith('cf:'))).sort(byFeatLvl);
  const anc = items.filter((i) => i.pack !== 'classfeatures').sort((a, b) => Object.keys(FEATURE_KIND).indexOf(b.pack) - Object.keys(FEATURE_KIND).indexOf(a.pack) || byFeatLvl(a, b));
  // Coming up: the class's features at the next two levels that have any.
  const later = (ch.class?.items || []).filter((x) => x.level > ch.level);
  const lvls = [...new Set(later.map((x) => x.level))].sort((a, b) => a - b).slice(0, 2);
  const next = later.filter((x) => lvls.includes(x.level)).sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
  return `<h3 class="sub-head">Class features${ch.class ? ` <span class="muted small">${esc(ch.class.name)}</span>` : ''}</h3>
    ${roots.map(tree).join('') || '<p class="muted small">Choose a class in the builder.</p>'}
    ${next.length ? `<h3 class="sub-head">Coming up</h3>${next.map((x) => `<div class="entry cf-row cf-next"><span class="lvl">${x.level}</span><div class="grow"><span class="name" data-show="${esc(x.ref)}">${esc(x.name)}</span>
      <div class="cf-sum muted small" data-sum="${esc(x.ref)}"></div></div></div>`).join('')}` : ''}
    ${other.length ? `<h3 class="sub-head">From feats &amp; archetypes</h3>${other.map((i) => featureRow(i, 0, i.source ? 'from ' + i.source : '')).join('')}` : ''}
    <h3 class="sub-head">Ancestry &amp; background</h3>${anc.map((i) => featureRow(i, 0, FEATURE_KIND[i.pack])).join('')}`;
}
/** A line on each feature: the first sentence of its text (loaded after the tab draws). */
function fillFeatureSummaries(el) {
  for (const n of $$('[data-sum]', el)) {
    db.text(n.dataset.sum).then((html) => {
      // A feature several classes share (Expert Spellcaster, Weapon Expertise) has a paragraph per class, led by the class
      // names in bold: use this character's.
      let h = String(html || '');
      const cls = ch.class?.name;
      if (cls) {
        const mine = [...h.matchAll(/<p>\s*<strong>([^<]+)<\/strong>([\s\S]*?)<\/p>/g)].find((m) => m[1].split(/,\s*|\s+and\s+/).map((x) => x.trim()).includes(cls));
        if (mine) h = mine[2];
        else if (/^\s*<p>\s*<strong>[A-Z][a-z]+(?:,\s*[A-Z][a-z]+)*<\/strong>/.test(h)) h = h.replace(/^\s*<p>\s*<strong>[^<]+<\/strong>/, '<p>');
      }
      // Tables (a gate's junction options) aren't a summary: the text around them is, if there is any.
      const plain = (x) => x.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      if (n.dataset.jn) {
        const name = JUNCTIONS[n.dataset.jn], cell = plain((h.split(`<strong>${name}</strong>`)[1] || '').split('</td>')[0]);
        if (cell && /-gate$/.test(n.dataset.sum) && n.dataset.own) { n.textContent = `Impulse junction: ${cell}`; return; }
        if (cell) { n.textContent = n.dataset.jn === 'resistance' ? `Resistance equal to your level while your aura is active: ${cell}.` : n.dataset.jn === 'skill' ? `Trained, with the feat: ${cell}. A status bonus while your aura is active.` : cell; return; }
      }
      let t = plain(h.replace(/<table[\s\S]*?<\/table>/g, ' '));
      if (t.length < 20) t = plain(h.replace(/<th[\s\S]*?<\/th>/g, ' '));
      const first = (t.match(/^.{20,}?[.!?](?=\s|$)/) || [t])[0];
      n.textContent = first.length > 170 ? first.slice(0, 165).replace(/\s+\S*$/, '') + '…' : first;
    }).catch(() => {});
  }
}

TAB_RENDER.mythic = (el) => (ch.mythic ? renderMythic(el, { ch, state, db, readOnly, change, toast, featEntry, wireShow, wireFavs: wireFeatFavs }) : TAB_RENDER.actions(el));
TAB_RENDER.feats = (el) => {
  const group = (f) => (!f.slot ? 'Other feats' : { ancestry: 'Ancestry feats', class: 'Class feats', archetype: 'Archetype feats', skill: 'Skill feats', general: 'General feats' }[f.slot.type]);
  const groups = {};
  for (const f of ch.feats) (groups[group(f)] = groups[group(f)] || []).push(f);
  const order = ['Ancestry feats', 'Class feats', 'Archetype feats', 'Skill feats', 'General feats', 'Other feats'];
  const feats = order.filter((g) => groups[g]).map((g) => `<h3 class="sub-head">${g}</h3>${groups[g].sort(featBySlot).map(featEntry).join('')}`).join('');
  el.innerHTML = `<div class="feat-jump no-print"><button type="button" class="chip-btn" data-jump="feat-col">Feats</button><button type="button" class="chip-btn" data-jump="cf-col">Class features</button></div>
    <div class="grid2"><div id="feat-col">${feats || '<p class="muted">No feats yet.</p>'}</div>
    <div id="cf-col">${featuresHtml()}</div></div>`;
  wireFeatFavs(el);
  $$('[data-jump]', el).forEach((b) => (b.onclick = () => document.getElementById(b.dataset.jump)?.scrollIntoView({ behavior: 'smooth', block: 'start' })));
  fillFeatureSummaries(el);
};

// ------------------------------------------------------------------ spells
// ---- Spell row columns: damage at the rank it's cast, the defense it targets, and its range / area.
const DMG_RE = /^(?:(\d+)d(\d+))?\s*(?:([+-])\s*(\d+))?$/;
function parseDice(f) {
  const t = String(f).trim();
  if (/^\d+$/.test(t)) return { n: 0, die: 0, flat: Number(t) };
  const m = t.match(DMG_RE);
  return m && (m[1] || m[4]) ? { n: Number(m[1] || 0), die: Number(m[2] || 0), flat: m[4] ? Number(m[3] + m[4]) : 0 } : null;
}
/** A spell's damage when cast at `rank` ("6d6 fire + 2d6 persistent fire"), or '' when it deals none. */
function spellDamage(rec, rank) {
  const parts = (rec?.damage || []).map((d) => { const i = d.indexOf(' '); const f = i < 0 ? d : d.slice(0, i); return { raw: d, f: parseDice(f), type: i < 0 ? '' : d.slice(i + 1) }; });
  if (!parts.length) return '';
  const h = rec.heighten, base = rec.rank || 1;
  if (h && h.type === 'interval' && h.damage && rank > base) {
    const steps = Math.floor((rank - base) / (h.interval || 1));
    (Array.isArray(h.damage) ? h.damage : Object.values(h.damage)).forEach((a, i) => {
      const p = parts[i], x = parseDice(a);
      if (!p || !p.f || !x || !steps) return;
      if (x.n && (!p.f.n || p.f.die === x.die)) { p.f.n += x.n * steps; p.f.die = x.die; }
      p.f.flat += x.flat * steps;
    });
  } else if (h && h.type === 'fixed' && h.levels) {
    const lv = Object.keys(h.levels).map(Number).filter((l) => l <= rank && h.levels[l]?.damage).sort((a, b) => b - a)[0];
    if (lv) {
      const dm = h.levels[lv].damage;
      (Array.isArray(dm) ? dm : Object.values(dm)).forEach((d, i) => { const x = parseDice(d.formula); if (parts[i] && x) parts[i].f = x; });
    }
  }
  return parts.map((p) => {
    if (!p.f) return p.raw;
    const dice = p.f.n ? `${p.f.n}d${p.f.die}` : '';
    const flat = p.f.flat ? (dice ? (p.f.flat > 0 ? '+' : '') + p.f.flat : String(p.f.flat)) : '';
    return `${dice}${flat}${p.type && p.type !== 'untyped' ? ' ' + p.type : ''}`;
  }).join(' + ');
}
const SAVE_ABBR = { fortitude: 'Fort', reflex: 'Ref', will: 'Will' };
function spellDefense(rec) {
  if (!rec) return '';
  if (rec.save) { const basic = /basic/.test(rec.save); const k = rec.save.replace('basic', '').trim(); return (SAVE_ABBR[k] || titleCase(k)) + (basic ? ' (basic)' : ''); }
  if (rec.vs === 'ac' || (rec.traits || []).includes('attack')) return 'AC';
  if (rec.vs) { const k = rec.vs.replace('-dc', ''); return (SAVE_ABBR[k] || titleCase(k)) + ' DC'; }
  return '';
}
function spellReach(rec) {
  if (!rec) return '';
  const short = (t) => String(t).replace(/(\d+)[- ]f(?:oo|ee)t/g, '$1 ft').replace(/(\d+) ft (burst|cone|line|emanation|cylinder|cube|square|wall)/g, '$1-ft $2');
  const range = rec.range && (/^\d+$/.test(rec.range) ? `${rec.range} ft` : short(rec.range));
  return [range, rec.area && short(rec.area)].filter(Boolean).join(' · ');
}
/** What Heal or Harm rolls at a rank, for the window of a scroll or wand: "3d10 vitality, +24 healing (2 actions) · Healing Hands". */
function fontSpellText(rec, rank) {
  const fs = fontSpell(rec, rank);
  return fs ? `${spellDamageOf(rec, rank)}, +${fs.two} ${fs.note}${fs.d10 ? ` · ${fs.feat}` : ''}` : '';
}
const spellDamageOf = (rec, rank) => { const t = spellDamage(rec, rank), fs = fontSpell(rec, rank); return fs && fs.d10 ? t.replace(/(\d)d8\b/g, '$1d10') : t; };
/** Heal and Harm: Healing Hands / Harming Hands roll d10s, and casting with 2 actions heals 8 more per rank. */
function fontSpell(rec, rank) {
  if (!rec || (rec.slug !== 'heal' && rec.slug !== 'harm')) return null;
  const heal = rec.slug === 'heal', feat = heal ? 'healing-hands' : 'harming-hands';
  return { d10: ch.ownedSlugs.has(feat), feat: heal ? 'Healing Hands' : 'Harming Hands', two: 8 * rank, note: heal ? 'healing (2 actions)' : 'to undead (2 actions)' };
}
function spellRow(s, { extra = '', cast = false, actions = '', rank = null, unleashed = false, potency = false } = {}) {
  const r = s.rec;
  const sc = ch.spellcasting;
  // Cantrips and focus spells heighten to half your level; everything else is cast at the rank it's listed under.
  const rk = rank ?? (r && (isCantrip(r) || (r.traits || []).includes('focus')) ? sc.cantripRank : (s.rank || r?.rank || 1));
  const fs = fontSpell(r, rk);
  const dmg = spellDamageOf(r, rk), def = spellDefense(r), reach = spellReach(r);
  // Unleash Psyche: damaging psychic spells get a status bonus of double the spell's rank to their initial damage.
  // Sorcerous Potency: a sorcerer's slot spells get their rank as a status bonus to their first damage or healing.
  const pot = potency && dmg && !isCantrip(r) && !dmg.split(' + ').every((x) => /persistent/.test(x));
  const plus = unleashed && dmg ? 2 * rk : pot ? rk : 0, plusFrom = pot ? 'Sorcerous Potency' : 'Unleash Psyche';
  // On narrow screens the columns are hidden and the line under the name shows range, area and defense instead.
  const wide = [r?.target && 'Targets ' + r.target, r?.duration].filter(Boolean);
  const narrow = [dmg && dmg + (plus ? ` +${plus}${pot ? '' : ' (unleashed)'}` : ''), fs && `+${fs.two} ${fs.note}`, r?.range && 'Range ' + r.range, r?.area, r?.target && 'Targets ' + r.target, r?.save ? titleCase(r.save) : r?.vs ? 'vs ' + titleCase(r.vs) : '', r?.duration].filter(Boolean);
  return `<div class="spell-line ${cast ? 'cast' : ''}"><span class="glyph">${actionGlyph(r)}</span><span class="sp-name"><span class="name" data-show="${esc(s.ref)}">${esc(r?.name || s.ref)}</span>${fs && fs.d10 ? ` <span class="badge accent" title="${fs.feat}: d10s instead of d8s">${fs.feat}</span>` : ''}${ch.mythic && hasTrait(r, 'mythic') ? ' ' + spendBtn(r.name) : ''}${extra}</span>
    <span class="sp-col sp-dmg" title="${dmg ? `Damage when cast at rank ${rk}${plus ? `, +${plus} status from ${plusFrom}${pot ? ' (first damage or healing only, once per creature)' : ''}` : ''}` : ''}">${dmg ? esc(dmg) + (plus ? ` <span class="sp-plus">+${plus}</span>` : '') + (fs ? `<span class="sp-two">+${fs.two} ${fs.note}</span>` : '') : '<span class="faint">—</span>'}</span><span class="sp-col sp-def">${def ? esc(def) : '<span class="faint">—</span>'}</span><span class="sp-col sp-reach">${reach ? esc(reach) : '<span class="faint">—</span>'}</span><span class="sp-act">${actions}</span>
    ${wide.length ? `<div class="sub sub-wide">${esc(wide.join(' · '))}</div>` : ''}${narrow.length ? `<div class="sub sub-narrow">${esc(narrow.join(' · '))}</div>` : ''}</div>`;
}
/** Column labels for a card of spell rows. */
const spellHead = () => '<div class="spell-line sp-head" aria-hidden="true"><span></span><span></span><span class="sp-col">Damage</span><span class="sp-col">Defense</span><span class="sp-col">Range · area</span><span class="sp-act"></span></div>';
// Staves: spells cast by spending charges. Preparing one at daily preparations gives it charges equal to the
// highest rank of spell you can cast (one staff a day); a spell costs charges equal to its rank, cantrips are free.
// state.staff = { id (inventory item), left, max }.
function staffMaxCharges() {
  const sc = ch.spellcasting;
  const slotRanks = sc.entries.map((e) => e.maxRank || 0);
  return Math.max(0, ...(slotRanks.length ? slotRanks : sc.innate.map((s) => s.rank || 0)));
}
// A personal staff (it.staff: { name, level, spells: [[rank, [refs]]] }) carries its own spell list.
const staffSpellsOf = (it) => (it.staff ? (it.staff.spells || []).map(([r, refs]) => [r, (refs || []).filter(Boolean)]).filter(([, refs]) => refs.length) : it.rec.staffSpells);
const carriedStaves = () => ch.inventory.filter((it) => it.staff || it.rec.staffSpells);
const wieldedStaves = () => carriedStaves().filter((it) => it.equipped && invKind(it.rec).slot === 'hands');
function prepareStaff(it) { const n = staffMaxCharges(); state.staff = it && n ? { id: it.id, left: n, max: n } : null; }
function staffHtml(it) {
  const sc = ch.spellcasting;
  const n0 = staffMaxCharges();
  const prepared = !!(state.staff && state.staff.id === it.id);
  const left = prepared ? Math.max(0, Number(state.staff.left) || 0) : 0;
  const max = prepared ? Math.max(left, Number(state.staff.max) || 0) : 0;
  const trads = new Set(sc.entries.map((e) => e.trad).filter(Boolean));
  const onList = (rec) => !trads.size || (rec.trad || []).some((t) => trads.has(t));
  const spont = sc.entries.find((e) => e.type === 'spontaneous' && Object.keys(e.slots || {}).length);
  let h = `<section class="card staff-card" style="background:transparent;--sp-act:${readOnly ? 0 : 150}px"><div class="sc-head"><h3>${it.staff ? `<span class="name">${esc(itemName(it))}</span>` : `<span class="name" data-show="${esc(refOf(it.rec))}">${esc(it.rec.name)}</span>`}</h3><div class="sc-stats"><span class="sc-stat">${it.staff ? `Personal staff · level ${it.staff.level}` : 'Staff'}</span>${it.staff && !readOnly ? `<button type="button" class="btn small" data-pstaff="${esc(it.id)}">Edit staff</button>` : ''}${prepared ? `<span class="sc-stat">Charges<b>${left}/${max}</b></span>` : ''}</div></div>`;
  if (!prepared) {
    h += `<p class="notice small">${n0 ? `Not prepared today. One staff a day gets charges equal to the highest rank of spell you can cast: <b>${n0}</b>.` : 'You need to be able to cast spells to prepare a staff.'}
      ${n0 && !readOnly ? `<br><button type="button" class="btn small primary" data-staffprep="${esc(it.id)}" style="margin-top:6px">Prepare (${n0} charge${n0 === 1 ? '' : 's'})</button>` : ''}</p>`;
  } else {
    h += `<div class="rank-block"><div class="rank-head"><span class="rk">Charges</span><span class="slot-pips" aria-label="${left} of ${max} charges left">${Array.from({ length: max }, (_, i) => `<button type="button" class="${i < max - left ? 'used' : ''}" data-staffpip="${i}" aria-label="Charge ${i + 1}" ${readOnly ? 'disabled' : ''}></button>`).join('')}</span><span class="small muted">${left}/${max}</span>
      ${readOnly ? '' : `<button type="button" class="btn small" data-staffadd title="${sc.entries.some((e) => e.type === 'prepared') ? 'Prepared casters: expend a spell slot when you prepare the staff to add charges equal to its rank' : 'Add a charge'}">+1</button>`}</div></div>`;
  }
  h += spellHead();
  for (const [rank, refs] of staffSpellsOf(it)) {
    const list = refs.map((r) => ({ ref: r, rec: db.get(r) })).filter((x) => x.rec);
    if (!list.length) continue;
    const slotsLeft = spont && rank ? (spont.slots[rank] || 0) - ((state.used[spont.id] || {})[rank] || 0) : 0;
    h += `<div class="rank-block"><div class="rank-head"><span class="rk">${rank ? ordinal(rank) : 'Cantrips'}</span><span class="small muted">${rank ? `${rank} charge${rank > 1 ? 's' : ''}` : `free · heightened to ${sc.cantripRank}`}</span></div>`;
    h += list.map((x) => spellRow(x, {
      rank: rank || sc.cantripRank,
      extra: onList(x.rec) ? '' : ' <span class="badge" title="You can cast a spell from a staff only if it’s on your spell list">not on your list</span>',
      actions: !rank || readOnly ? '' : `<button type="button" class="btn small" data-staffcast="${rank}" ${prepared && left >= rank ? '' : 'disabled'}>Cast</button>`
        + (spont && spont.slots[rank] ? ` <button type="button" class="btn small" data-staffslot="${rank}" title="Spend 1 charge and one of your ${ordinal(rank)}-rank spell slots" ${prepared && left >= 1 && slotsLeft > 0 ? '' : 'disabled'}>1 + slot</button>` : ''),
    })).join('');
    h += `</div>`;
  }
  if (spont) h += `<p class="small muted">${esc(spont.label)}: you can also cast a staff spell by spending 1 charge and one of your spell slots of the spell’s rank (<b>1 + slot</b>).</p>`;
  return h + `</section>`;
}
// Wands: every wand you carry, with its spell (the one you chose for a Magic Wand; for a specialty wand, the spell its text
// names, when it names just one). Each casts once a day (state.wandUsed, shared with the Equipment tab). After that you can
// overcharge it once: cast again, then a DC 10 flat check: on a success the wand is broken, on a failure it's destroyed
// (state.wandOver: overcharged today; it.broken: broken until repaired).
const isWandRec = (rec) => !!rec && (rec.cat === 'wand' || (rec.traits || []).includes('wand'));
const carriedWands = () => ch.inventory.filter((it) => isWandRec(it.rec));
function wandRank(it) {
  const h = spellHolder(it.rec);
  if (h) return h.rank;
  const m = String(it.rec.name).match(/(\d+)(?:st|nd|rd|th)-rank|rank (\d+)/i);
  return m ? Number(m[1] || m[2]) : null;
}
const wandSpells = new Map(); // specialty wand slug → its spell record (null: none, or more than one)
function wandSpell(it) {
  if (spellHolder(it.rec)) return heldSpell(it);
  const slug = it.rec.slug;
  if (wandSpells.has(slug)) return wandSpells.get(slug);
  wandSpells.set(slug, null);
  db.text(refOf(it.rec)).then((t) => {
    const refs = [...new Set([...String(t || '').matchAll(/data-ref="spells\/([a-z0-9-]+)"/g)].map((m) => m[1]))];
    const rec = refs.length === 1 ? db.get('@spells/' + refs[0]) : null;
    if (rec) { wandSpells.set(slug, rec); if (tab === 'spells') render(); }
  }).catch(() => { /* its row still shows the wand */ });
  return null;
}
function wandsHtml() {
  const sc = ch.spellcasting;
  const trads = new Set(sc.entries.map((e) => e.trad).filter(Boolean));
  const onList = (rec) => !trads.size || (rec.trad || []).some((t) => trads.has(t));
  let h = `<section class="card" style="background:transparent;--sp-act:${readOnly ? 0 : 190}px"><div class="sc-head"><h3>Wands</h3><div class="sc-stats"><span class="sc-stat">Each once a day</span></div></div>
    <p class="small muted">Cast a wand’s spell once a day, holding it. After that you can overcharge it: cast it again, then roll a DC 10 flat check. On a success the wand is broken, on a failure it’s destroyed.</p>`;
  h += spellHead();
  for (const it of carriedWands()) {
    const holder = spellHolder(it.rec), sp = wandSpell(it), rk = wandRank(it);
    const used = !!state.wandUsed?.[it.id], over = !!state.wandOver?.[it.id], broken = !!it.broken;
    const status = broken ? ' <span class="badge warn">broken</span>' : over ? ' <span class="warn-text small">overcharged today</span>' : used ? ' <span class="small muted">used today</span>' : '';
    const id = esc(it.id);
    const acts = readOnly ? '' : broken
      ? `<button type="button" class="btn small" data-wrepair="${id}" title="Repaired (Crafting, Repair): it can be cast again">Repaired</button>`
      : holder && !sp ? `<button type="button" class="btn small primary" data-wspell="${id}">Choose spell</button>`
      : used ? `${over ? '' : `<button type="button" class="btn small" data-wover="${id}" title="Cast it again today: DC 10 flat check">Overcharge</button> `}<button type="button" class="btn small" data-wcast="${id}" aria-pressed="true" title="Used today: tap to undo">Undo</button>`
      : `<button type="button" class="btn small primary" data-wcast="${id}">Cast</button>`;
    const rankBadge = rk ? ` <span class="badge">${ordinal(rk)} rank</span>` : '';
    if (sp) {
      const named = holder && /^Magic Wand$/i.test(holder.base) ? '' : ` <span class="small muted name" data-show="${esc(refOf(it.rec))}">${esc(it.rec.name.replace(/\s*\(.*\)\s*$/, ''))}</span>`;
      h += spellRow({ ref: refOf(sp), rec: sp }, { rank: rk || sp.rank, cast: used || broken, actions: acts,
        extra: rankBadge + named + (onList(sp) ? '' : ' <span class="badge" title="You can cast from a wand only a spell on your spell list">not on your list</span>') + status });
    } else {
      h += spellRow({ ref: refOf(it.rec), rec: { name: itemName(it) } }, { rank: rk || 1, cast: used || broken, actions: acts,
        extra: rankBadge + (holder ? ' <span class="warn-text small">no spell chosen yet</span>' : ' <span class="small muted">tap to read what it casts</span>') + status });
    }
  }
  return h + `</section>`;
}
/** Overcharge: cast it again today, then the flat check decides: broken, or destroyed (taken out of the gear, with Undo). */
function overchargeWand(id) {
  const it = build.inventory.find((x) => x.id === id); if (!it) return;
  const name = itemName({ ...it, rec: db.get(it.ref) });
  const m = modal('Overcharge ' + name);
  m.body.innerHTML = `<p>Cast the spell again, then roll a <b>DC 10 flat check</b>.</p>
    <div class="row" style="gap:8px;flex-wrap:wrap;margin-top:12px"><button type="button" class="btn primary" data-r="ok">Success: it’s broken</button><button type="button" class="btn danger" data-r="bad">Failure: it’s destroyed</button><span class="grow"></span><button type="button" class="btn" data-r="no">Cancel</button></div>`;
  $$('[data-r]', m.body).forEach((b) => (b.onclick = () => {
    const r = b.dataset.r; m.close();
    if (r === 'no') return;
    state.wandOver = state.wandOver || {};
    if (r === 'ok') { state.wandOver[it.id] = true; it.broken = true; saveBuild(); change(); toast(`${name} is broken until it’s repaired`); return; }
    const idx = build.inventory.indexOf(it);
    build.inventory.splice(idx, 1); saveBuild(); change();
    toast(`${name} was destroyed`, 'ok', { action: 'Undo', onAction: () => { build.inventory.splice(Math.min(idx, build.inventory.length), 0, it); saveBuild(); change(); } });
  }));
}
/** Sorcerer: the blood magic you know, with its numbers at the rank of the spell you cast; the buttons put your half on you. */
function bloodMagicHtml(e) {
  const rank = Math.max(1, Math.min(state.bloodRank || e.maxRank, e.slots[10] ? 10 : e.maxRank)), list = bloodMagic(ch, rank);
  if (!list.length) return '';
  const max = e.slots[10] ? 10 : e.maxRank;
  const btn = (o, on, text) => (readOnly ? `<span class="small">${esc(text)}</span>` : `<button type="button" class="btn small ${on ? 'primary' : ''}" aria-pressed="${on}" data-blood='${esc(JSON.stringify(o))}'>${esc(text)}</button>`);
  const isOn = (m) => state.effects.some((x) => x.ref === m.effect && Object.entries(m.sel).every(([k, v]) => (x.sel || {})[k] === v));
  return `<section class="blood"><div class="row between"><b>Blood magic</b><label class="small muted">Spell’s rank <select data-bloodrank ${readOnly ? 'disabled' : ''} aria-label="Rank of the spell you cast">${Array.from({ length: max }, (_, i) => `<option value="${i + 1}" ${rank === i + 1 ? 'selected' : ''}>${ordinal(i + 1)}</option>`).join('')}</select></label></div>
    <p class="small muted">Pick one when you cast a gift with a spell slot, or a bloodline spell with a Focus Point. Most last 1 round: tap again to end it.</p>
    ${list.map((b) => `<div class="blood-row"><div><span class="name" data-show="${esc(b.ref)}">${esc(b.name)}</span> <span class="small muted">${esc(b.from)}</span></div>
      <div class="blood-acts">${b.me.map((m) => btn({ effect: m.effect, sel: m.sel }, isOn(m), m.text)).join('')}${b.cond ? btn({ cond: b.cond }, state.conditions.some((c) => c.slug === b.cond), b.condText) : ''}${b.temp ? btn({ temp: b.temp }, false, `${b.temp} temporary HP`) + `<span class="small muted">${esc(b.tempNote)}</span>` : ''}</div>
      ${b.foe ? `<div class="small">${b.me.length || b.cond || b.temp ? '<span class="muted">or</span> ' : ''}${esc(b.foe)}</div>` : ''}</div>`).join('')}</section>`;
}
/** Arcane and Occult Evolution: today's signature spell, or a spell you have only for today (Rest clears them). */
function evolutionHtml(e) {
  const d = e.daily;
  if (!d) return '';
  const own = Object.entries(e.repertoire).filter(([r]) => r > 0 && r <= 9).flatMap(([r, l]) => l.filter((x) => !x.today).map((x) => ({ ...x, r: Number(r) })));
  const spell = d.spell && `<span class="name" data-show="${esc(d.spell.ref)}">${esc(d.spell.rec.name)}</span> ${readOnly ? ordinal(d.spell.rank) + ' rank' : `<select data-dayrank aria-label="Rank to learn it at">${Array.from({ length: e.maxRank - d.spell.rec.rank + 1 }, (_, i) => d.spell.rec.rank + i).map((r) => `<option value="${r}" ${r === d.spell.rank ? 'selected' : ''}>${ordinal(r)} rank</option>`).join('')}</select> <button type="button" class="btn small" data-dayclear>Clear</button>`}`;
  const row = (name, body) => `<div class="blood-row"><b>${name}</b> <span class="small muted">today</span><div class="blood-acts">${body}</div></div>`;
  if (readOnly && !d.spell && !d.sig) return '';
  return `<section class="blood">${d.arcane ? row('Arcane Evolution', spell || (readOnly ? esc(db.get(d.sig)?.name || '') + ' (signature)' : `<select data-daysig aria-label="Today’s signature spell"><option value="">Signature spell for today…</option>${own.filter((x) => !(e.signature || []).includes(x.ref) || x.ref === d.sig).map((x) => `<option value="${esc(x.ref)}" ${x.ref === d.sig ? 'selected' : ''}>${esc(x.rec.name)} (${ordinal(x.r)})</option>`).join('')}</select> <button type="button" class="btn small" data-daypick="arcane" title="One you added with Learn a Spell but don’t have in your repertoire">or a learned spell</button>`)) : ''}
    ${d.occult ? row('Occult Evolution', spell || (readOnly ? '' : '<button type="button" class="btn small primary" data-daypick="occult">Choose a mental occult spell</button> <span class="small muted">once a day, 1 minute</span>')) : ''}</section>`;
}
let spellTab = (() => { try { return sessionStorage.getItem('pf2e.spellTab') || ''; } catch (e) { return ''; } })();
TAB_RENDER.spells = (el) => {
  const sc = ch.spellcasting;
  // One sub-tab per source of spells (class, each archetype, focus, innate, each staff in hand), like the action tabs.
  const entryHtml = (e) => {
    let html = '';
      const used = state.used[e.id] || {};
      html += `<section class="card" style="background:transparent;--sp-act:${e.type === 'prepared' && !readOnly ? 120 : 0}px"><div class="sc-head"><h3>${esc(e.label)}</h3><div class="sc-stats"><span class="sc-stat">${esc(titleCase(e.trad || '—'))} ${esc(e.type)}</span><span class="sc-stat">Attack<b>${signed(e.attack)}</b></span><span class="sc-stat">DC<b>${e.dc}</b></span>${e.psiCantrips?.length ? `<span class="sc-stat">Focus points<b>${state.focus}/${sc.focus.max || ch.focusMax}</b></span>` : ''}${e.psiCantrips && ch.ownedSlugs.has('unleash-psyche') && !readOnly ? `<button type="button" class="btn small ${state.unleashed ? 'primary' : ''}" data-unleash aria-pressed="${state.unleashed}" title="Unleash Psyche: 2 rounds; afterwards Stupefied 1 for 2 rounds">${state.unleashed ? 'Psyche unleashed' : 'Unleash Psyche'}</button>` : ''}</div></div>`;
      const ul = !!(e.psiCantrips && state.unleashed); // damage columns include Unleash Psyche's bonus
      if (e.note) html += `<p class="small muted">${esc(e.note)}</p>`;
      if (e.psiCantrips && state.unleashed) html += `<p class="notice small"><b>Psyche unleashed.</b> Damaging spells you cast with your psychic spellcasting get a status bonus to their initial damage of double the spell’s rank, included in the Damage column below. Each creature takes it only once per spell.</p>`;
      const sorc = e.classSlug === 'sorcerer', gifts = sorc ? giftRefs(ch) : null;
      if (sorc) html += bloodMagicHtml(e) + evolutionHtml(e);
      html += spellHead();
      if (e.type === 'prepared') {
        const prep = state.prep[e.id] || {};
        const rows = slotRows(e);
        const byRank = {};
        for (const r of rows) (byRank[r.rank] = byRank[r.rank] || []).push(r);
        for (const [rank, list] of Object.entries(byRank)) {
          html += `<div class="rank-block"><div class="rank-head"><span class="rk">${rank === '0' ? 'Cantrips' : ordinal(rank)}</span>${rank === '0' ? `<span class="small muted">heightened to ${sc.cantripRank}</span>` : `<span class="small muted">${list.filter((x) => prep[x.id]?.cast).length} of ${list.length} cast</span>`}</div>`;
          for (const row of list) {
            const p = prep[row.id];
            const rec = p?.ref ? db.get(p.ref) : null;
            const kind = row.kind !== 'normal' ? `<span class="slot-kind">${esc(row.label)}</span>` : '';
            if (rec) {
              html += spellRow({ ref: p.ref, rec }, {
                rank: rank === '0' ? sc.cantripRank : Number(rank), unleashed: ul,
                cast: rank !== '0' && p.cast, extra: kind + (rec.rank < Number(rank) && !isCantrip(rec) ? ` <span class="badge">heightened ${ordinal(rank)}</span>` : ''),
                actions: readOnly ? '' : `${rank !== '0' ? `<button type="button" class="btn small ${p.cast ? '' : 'primary'}" data-cast='${esc(JSON.stringify({ e: e.id, s: row.id }))}'>${p.cast ? 'Undo' : 'Cast'}</button>` : ''}<button type="button" class="icon-btn" data-prep='${esc(JSON.stringify({ e: e.id, s: row.id, rank: row.rank, kind: row.kind }))}' aria-label="Change prepared spell">✎</button>`,
              });
            } else {
              html += `<div class="prep-slot">${kind}<span class="empty">Empty slot</span><span class="grow"></span>${readOnly ? '' : `<button type="button" class="btn small" data-prep='${esc(JSON.stringify({ e: e.id, s: row.id, rank: row.rank, kind: row.kind }))}'>Prepare</button>`}</div>`;
            }
          }
          html += `</div>`;
        }
        if (e.granted?.length) html += `<div class="rank-block"><div class="rank-head"><span class="rk">Granted</span></div>${e.granted.map((g) => spellRow(g, { extra: ` <span class="badge">${g.rank ? ordinal(g.rank) : 'cantrip'} · ${esc(g.source)}</span>` })).join('')}</div>`;
      } else {
        const ranks = new Set([0, ...Object.keys(e.slots).map(Number), ...Object.keys(e.repertoire || {}).map(Number)]);
        if (e.psiCantrips?.length) html += `<div class="rank-block"><div class="rank-head"><span class="rk">Psi</span><span class="small muted">spend 1 Focus Point to amp · tap a cantrip to read its amp</span></div>${e.psiCantrips.map((p) => spellRow(p, { unleashed: ul, extra: p.unique ? ' <span class="badge accent">unique</span>' : p.parallel ? ' <span class="badge">parallel</span>' : '' })).join('')}</div>`;
        for (const rank of [...ranks].sort((a, b) => a - b)) {
          const n = e.slots[rank] || 0;
          const list = (e.repertoire || {})[rank] || [];
          if (!n && !list.length && rank !== 0) continue;
          const u = used[rank] || 0;
          html += `<div class="rank-block"><div class="rank-head"><span class="rk">${rank === 0 ? 'Cantrips' : ordinal(rank)}</span>
            ${rank === 0 ? `<span class="small muted">heightened to ${sc.cantripRank}</span>` : `<span class="slot-pips" aria-label="${n - u} of ${n} slots left">${Array.from({ length: n }, (_, i) => `<button type="button" class="${i < u ? 'used' : ''}" data-slot='${esc(JSON.stringify({ e: e.id, r: rank, i }))}' aria-label="Slot ${i + 1}${i < u ? ' (used)' : ''}" ${readOnly ? 'disabled' : ''}></button>`).join('')}</span><span class="small muted">${n - u}/${n}</span>${(e.bonusSlots || []).filter((x) => x.rank === rank).map((x) => { const bu = used[x.key] || 0; return `<span class="slot-pips bonus-pips" title="${esc(x.label)}">${Array.from({ length: x.count }, (_, i) => `<button type="button" class="${i < bu ? 'used' : ''}" data-slot='${esc(JSON.stringify({ e: e.id, r: x.key, i }))}' aria-label="${esc(x.label)}${i < bu ? ' (used)' : ''}" ${readOnly ? 'disabled' : ''}></button>`).join('')}</span><span class="small muted" title="${esc(x.label)}">+1 ${esc(x.short || 'mind')}</span>`; }).join('')}`}</div>
            ${list.map((s) => spellRow(s, { rank: rank === 0 ? sc.cantripRank : rank, unleashed: ul, potency: sorc && rank > 0, extra: (s.today ? ' <span class="badge accent">today</span>' : sorc && rank > 0 && gifts.has(s.ref) ? ' <span class="badge" title="One of your sorcerous gifts: casting it with a slot sets off your blood magic">gift · blood magic</span>' : s.granted ? ' <span class="badge">granted</span>' : '') + ((e.signature || []).includes(s.ref) ? ' <span class="badge accent">signature</span>' : '') })).join('') || (rank > 0 ? '<p class="small muted" style="padding-left:74px;margin:2px 0">No spells of this rank in your repertoire — signature spells and heightening still use these slots.</p>' : '<p class="small muted" style="padding-left:74px;margin:2px 0">None.</p>')}${(e.bonusSlots || []).filter((x) => x.rank === rank && x.spells).map((x) => x.spells.filter((r) => !list.some((s) => s.ref === r)).map((r) => ({ ref: r, rec: db.get(r) })).filter((s) => s.rec).map((s) => spellRow(s, { rank, potency: sorc, extra: ` <span class="badge" title="${esc(x.label)}">+1 ${esc(x.short)} slot only</span>` })).join('')).join('')}</div>`;
        }
        if (e.bonusSlots?.some((x) => !x.short)) html += `<p class="small muted">The pips marked “+1 mind” are Conscious Spell Specialization’s slots: use them only for spells your conscious mind grants.</p>`;
        for (const x of (e.bonusSlots || []).filter((b) => b.short)) html += `<p class="small muted">“+1 ${esc(x.short)}” is ${esc(x.label)}.</p>`;
        const sigs = (e.signature || []).map((r) => db.get(r)).filter(Boolean);
        if (sigs.length) html += `<p class="small muted">Signature spells: ${sigs.map((s) => esc(s.name)).join(', ')} — cast them with any slot of their rank or higher.</p>`;
      }
      html += `</section>`;
    return html;
  };
  const f = sc.focus;
  const focusHtml = () => {
    let html = '';
    if (f.spells.length || f.cantrips.length) {
      html += `<section class="card" style="background:transparent;--sp-act:${f.spells.length && !readOnly ? 110 : 0}px"><div class="sc-head"><h3>Focus spells</h3><div class="sc-stats"><span class="sc-stat">Focus points<b>${state.focus}/${f.max || ch.focusMax}</b></span></div></div>
        ${spellHead()}
        ${f.cantrips.map((s) => spellRow(s, { extra: ` <span class="badge">cantrip</span> <span class="small muted">${esc(s.source)} · DC ${s.dc} · ${signed(s.attack)}</span>` })).join('')}
        ${f.spells.map((s) => spellRow(s, { extra: ` <span class="small muted">${esc(s.source)} · DC ${s.dc} · ${signed(s.attack)}</span>`, actions: readOnly ? '' : `<button type="button" class="btn small" data-focuscast ${state.focus > 0 ? '' : 'disabled'}>Cast (1 FP)</button>` })).join('')}</section>`;
    }
    return html;
  };
  const innateHtml = (innate, title) => {
    let html = '';
    const unpickedInnate = innate.filter((s) => s.pickFor && !s.rec);
    if (innate.some((s) => s.rec) || unpickedInnate.length) {
      html += `<section class="card" style="background:transparent;--sp-act:${readOnly ? 0 : 130}px"><div class="sc-head"><h3>${esc(title)}</h3></div>
        ${spellHead()}
        ${unpickedInnate.length ? `<p class="notice small">${esc([...new Set(unpickedInnate.map((s) => s.source))].join(', '))}: ${unpickedInnate.map((s) => ordinal(s.rank)).join(', ')}-rank spell${unpickedInnate.length > 1 ? 's' : ''} not chosen yet. ${readOnly ? '' : `<a href="builder.html?id=${encodeURIComponent(charRec.id)}">Pick ${unpickedInnate.length > 1 ? 'them' : 'it'} in the builder</a> (Spells step).`}</p>` : ''}
        ${innate.filter((s) => s.rec).map((s) => {
          const c = isCantrip(s.rec);
          const max = s.perDay || 1;
          const u = Math.min(max, innateUsedCount(state, s.ref));
          const usedToday = u >= max;
          // More than once a day (Captivating Intensity): one pip per cast, like spell slots.
          const acts = c || readOnly ? '' : max > 1
            ? `<span class="slot-pips" aria-label="${max - u} of ${max} left today">${Array.from({ length: max }, (_, i) => `<button type="button" class="${i < u ? 'used' : ''}" data-innatepip='${esc(JSON.stringify({ r: s.ref, i }))}' aria-label="Cast ${i + 1}${i < u ? ' (used)' : ''}"></button>`).join('')}</span><span class="small muted">${max - u}/${max}</span>`
            : `<button type="button" class="btn small" data-innate="${esc(s.ref)}">${usedToday ? 'Undo' : 'Cast'}</button>`;
          return spellRow(s, { rank: c ? sc.cantripRank : s.rank, cast: !c && usedToday, extra: ` <span class="badge">${c ? 'cantrip' : ordinal(s.rank) + ' · ' + max + '/day'}</span> <span class="small muted">${esc(s.source)} · DC ${s.dc}</span>`, actions: acts });
        }).join('')}</section>`;
    }
    return html;
  };
  const tabs = [];
  const entryTab = (e) => {
    const n = e.type === 'prepared'
      ? Object.values(state.prep[e.id] || {}).filter((p) => p && p.ref).length + (e.granted || []).length
      : Object.values(e.repertoire || {}).reduce((a, l) => a + l.length, 0) + (e.psiCantrips || []).length;
    const label = e.source === 'archetype' ? e.label.replace(/ archetype$/i, '') : e.label.replace(/ spells$/i, '');
    tabs.push({ id: 'e:' + e.id, label, n, arch: e.arch || null, html: () => entryHtml(e) });
  };
  // Class first, then focus spells (mostly from the class), then archetypes.
  sc.entries.filter((e) => e.source !== 'archetype').forEach(entryTab);
  if (f.spells.length || f.cantrips.length) tabs.push({ id: 'focus', label: 'Focus', n: f.spells.length + f.cantrips.length, html: focusHtml });
  sc.entries.filter((e) => e.source === 'archetype').forEach(entryTab);
  // Innate spells go with the archetype that grants them (Captivator); the rest share an Innate tab.
  const groups = new Map();
  for (const s of sc.innate) {
    const feat = s.pickFor?.feat ? db.get('@feats/' + s.pickFor.feat) : null;
    const key = feat?.arch || s.srcArch || 'innate'; // Captivator Dedication's cantrips go on the Captivator tab too
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }
  for (const [key, list] of groups) {
    if (!list.some((s) => s.rec || s.pickFor)) continue;
    const name = titleCase(key.replace(/-/g, ' '));
    const n = list.filter((s) => s.rec).length;
    const title = key === 'innate' ? 'Innate spells' : `${name} innate spells`;
    const host = key !== 'innate' && tabs.find((t) => t.arch === key);
    if (host) { const prev = host.html; host.html = () => prev() + innateHtml(list, title); host.n += n; }
    else tabs.push({ id: 'innate:' + key, label: key === 'innate' ? 'Innate' : name, n, html: () => innateHtml(list, title) });
  }
  const staves = wieldedStaves();
  staves.forEach((it, i) => tabs.push({ id: 'staff:' + it.id, label: 'Staff' + (staves.length > 1 ? ' ' + (i + 1) : ''), title: itemName(it),
    n: staffSpellsOf(it).reduce((a, [, refs]) => a + refs.length, 0), html: () => staffHtml(it) }));
  const wands = carriedWands();
  if (wands.length) tabs.push({ id: 'wands', label: 'Wands', n: wands.length, html: wandsHtml });
  if (!tabs.length) { el.innerHTML = '<p class="muted">No spells yet. Pick them in the builder.</p>'; return; }
  const cur = tabs.find((t) => t.id === spellTab) || tabs[0];
  el.innerHTML = (tabs.length > 1 ? `<div class="act-seg spell-seg" role="tablist" aria-label="Sources of spells">${tabs.map((t) => `<button type="button" role="tab" data-spelltab="${esc(t.id)}" aria-selected="${t === cur}"${t.title ? ` title="${esc(t.title)}"` : ''}>${esc(t.label)} <span class="n">${t.n}</span></button>`).join('')}</div>` : '') + cur.html();
  $$('[data-spelltab]', el).forEach((b) => (b.onclick = () => { spellTab = b.dataset.spelltab; try { sessionStorage.setItem('pf2e.spellTab', spellTab); } catch (err) { /* ignore */ } TAB_RENDER.spells(el); wireShow(el); }));
  if (readOnly) return;
  $$('[data-slot]', el).forEach((b) => (b.onclick = () => {
    const o = JSON.parse(b.dataset.slot);
    const u = (state.used[o.e] = state.used[o.e] || {});
    const cur = u[o.r] || 0;
    u[o.r] = o.i < cur ? o.i : o.i + 1;
    change();
  }));
  $$('[data-cast]', el).forEach((b) => (b.onclick = () => {
    const o = JSON.parse(b.dataset.cast);
    const p = state.prep[o.e][o.s];
    p.cast = !p.cast;
    change();
  }));
  $$('[data-prep]', el).forEach((b) => (b.onclick = () => openPrepPicker(JSON.parse(b.dataset.prep))));
  $$('[data-focuscast]', el).forEach((b) => (b.onclick = () => { if (state.focus > 0) { state.focus--; change(); } }));
  $$('[data-bloodrank]', el).forEach((s) => (s.onchange = () => { state.bloodRank = Number(s.value); change(); }));
  $$('[data-blood]', el).forEach((b) => (b.onclick = async () => {
    const o = JSON.parse(b.dataset.blood);
    if (o.cond) { if (state.conditions.some((c) => c.slug === o.cond)) state.conditions = state.conditions.filter((c) => c.slug !== o.cond); else state.conditions.push({ slug: o.cond, value: 1 }); change(); return; }
    if (o.temp) { const had = state.temp; setTemp(o.temp); toast(state.temp > had ? `${o.temp} temporary HP` : `You already have ${had} temporary HP: they don\u2019t add up.`); return; }
    const on = b.getAttribute('aria-pressed') === 'true';
    await db.load(['spell-effects', 'feat-effects', 'equipment-effects']);
    state.effects = state.effects.filter((e) => e.ref !== o.effect);
    if (!on) state.effects.push({ ref: o.effect, sel: o.sel });
    change();
  }));
  $$('[data-daysig]', el).forEach((s) => (s.onchange = () => { if (s.value) state.daySig = s.value; else delete state.daySig; delete state.daySpell; change(); }));
  $$('[data-dayrank]', el).forEach((s) => (s.onchange = () => { state.daySpell = { ...state.daySpell, rank: Number(s.value) }; change(); }));
  $$('[data-dayclear]', el).forEach((b) => (b.onclick = () => { delete state.daySpell; delete state.daySig; change(); }));
  $$('[data-daypick]', el).forEach((b) => (b.onclick = () => {
    const e = sc.entries.find((x) => x.id === 'class'), have = new Set(Object.values(e.repertoire).flat().map((x) => x.ref)), occ = b.dataset.daypick === 'occult';
    openSpellPicker(db, { title: occ ? 'Occult Evolution: a mental occult spell for today' : 'Arcane Evolution: an arcane spell for today', rank: e.maxRank, exactRank: false, showRare: build.options.showRare !== false, exclude: [...have], verb: 'Choose',
      trad: occ ? 'occult' : 'arcane', test: occ ? (s) => (s.traits || []).includes('mental') : null }, (s) => { state.daySpell = { ref: '@spells/' + s.slug, rank: Math.max(s.rank, 1) }; delete state.daySig; change(); });
  }));
  $$('[data-unleash]', el).forEach((b) => (b.onclick = toggleUnleash));
  $$('[data-innate]', el).forEach((b) => (b.onclick = () => { const r = b.dataset.innate; if (state.innateUsed[r]) delete state.innateUsed[r]; else state.innateUsed[r] = 1; change(); }));
  const st = state.staff;
  $$('[data-staffprep]', el).forEach((b) => (b.onclick = () => { prepareStaff(ch.inventory.find((it) => it.id === b.dataset.staffprep)); change(); }));
  $$('[data-pstaff]', el).forEach((b) => (b.onclick = () => openStaffEditor(b.dataset.pstaff)));
  $$('[data-staffpip]', el).forEach((b) => (b.onclick = () => {
    const i = Number(b.dataset.staffpip); const u = st.max - st.left;
    st.left = st.max - (i < u ? i : i + 1); change();
  }));
  $$('[data-staffadd]', el).forEach((b) => (b.onclick = () => { st.max++; st.left++; change(); }));
  $$('[data-staffcast]', el).forEach((b) => (b.onclick = () => { const r = Number(b.dataset.staffcast); if (st.left >= r) { st.left -= r; change(); } }));
  $$('[data-staffslot]', el).forEach((b) => (b.onclick = () => {
    const r = Number(b.dataset.staffslot);
    const e = ch.spellcasting.entries.find((x) => x.type === 'spontaneous' && Object.keys(x.slots || {}).length);
    const u = (state.used[e.id] = state.used[e.id] || {});
    if (st.left < 1 || (u[r] || 0) >= (e.slots[r] || 0)) return;
    st.left -= 1; u[r] = (u[r] || 0) + 1; change();
  }));
  $$('[data-wspell]', el).forEach((b) => (b.onclick = () => pickHeldSpell(b.dataset.wspell)));
  $$('[data-wcast]', el).forEach((b) => (b.onclick = () => {
    const id = b.dataset.wcast; state.wandUsed = state.wandUsed || {};
    if (state.wandUsed[id]) { delete state.wandUsed[id]; if (state.wandOver) delete state.wandOver[id]; } else state.wandUsed[id] = true;
    change();
  }));
  $$('[data-wover]', el).forEach((b) => (b.onclick = () => overchargeWand(b.dataset.wover)));
  $$('[data-wrepair]', el).forEach((b) => (b.onclick = () => { const it = build.inventory.find((x) => x.id === b.dataset.wrepair); if (it) { delete it.broken; saveBuild(); change(); } }));
  $$('[data-innatepip]', el).forEach((b) => (b.onclick = () => {
    const o = JSON.parse(b.dataset.innatepip);
    const cur = innateUsedCount(state, o.r);
    const n = o.i < cur ? o.i : o.i + 1;
    if (n) state.innateUsed[o.r] = n; else delete state.innateUsed[o.r];
    change();
  }));
};

/** Daily preparation: choose the spell for one prepared slot. */
function openPrepPicker(o) {
  const e = ch.spellcasting.entries.find((x) => x.id === o.e);
  if (!e) return;
  const row = slotRows(e).find((r) => r.id === o.s);
  let only = null;
  if (row && row.only) only = row.only.filter((r) => { const s = db.get(r); return s && (o.rank === 0 ? isCantrip(s) : !isCantrip(s) && s.rank <= o.rank); });
  else if (e.book) {
    only = [];
    for (const [r, list] of Object.entries(e.book.spells)) for (const s of list) if (o.rank === 0 ? isCantrip(s.rec) : !isCantrip(s.rec) && s.rec.rank <= o.rank && Number(r) > 0) only.push(s.ref);
    for (const g of e.granted || []) if (o.rank === 0 ? g.rank === 0 : g.rank > 0 && g.rank <= o.rank) only.push(g.ref);
    if (!only.length) { toast(`Add spells to your ${e.book.label.toLowerCase()} in the builder first`, 'error'); return; }
  }
  const title = `Prepare a ${o.rank === 0 ? 'cantrip' : ordinal(o.rank) + '-rank slot'}${row?.label ? ' (' + row.label + ')' : ''}`;
  const prep = (state.prep[o.e] = state.prep[o.e] || {});
  const m = openSpellPicker(db, { title, trad: e.trad, rank: o.rank || null, cantrips: o.rank === 0, only, exactRank: false, showRare: build.options.showRare, verb: 'Prepare' }, (s) => {
    prep[o.s] = { ref: refOf(s), cast: false };
    change();
  });
  if (prep[o.s]) {
    const clear = document.createElement('div');
    clear.className = 'row end';
    clear.innerHTML = '<button type="button" class="btn small ghost">Empty this slot</button>';
    clear.querySelector('button').onclick = () => { delete prep[o.s]; m.close(); change(); };
    m.body.prepend(clear);
  }
}

// ------------------------------------------------------------------ inventory & crafting
// Where an item lives: armor slot, hands, worn, or one of the pack tabs.
const INV_ICONS = {
  armor: '<path d="M8 3l4 2 4-2 4 3-2 5v8l-6 3-6-3v-8L4 6z"/>',
  weapon: '<path d="M14.5 3H21v6.5L10 20.5 3.5 14z"/><path d="M6 15l3 3M4 20l2-2"/>',
  shield: '<path d="M12 3l7 3v5c0 4.6-3 8.3-7 10-4-1.7-7-5.4-7-10V6z"/>',
  held: '<path d="M6 21L17 4"/><circle cx="18" cy="4" r="2"/>',
  worn: '<circle cx="12" cy="14" r="6"/><path d="M9 4h6l-3 4z"/>',
  potion: '<path d="M10 3h4M10 3v5l-5 9a3 3 0 0 0 2.6 4.5h8.8A3 3 0 0 0 19 17l-5-9V3"/><path d="M7.5 15h9"/>',
  magic: '<path d="M7 4h11v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-2h11"/><path d="M7 4a2 2 0 0 0-2 2v10M10 8h5M10 11h5"/>',
  bomb: '<circle cx="11" cy="14" r="6.5"/><path d="M15.5 9.5L18 7M18 7l2-2M18 7l-1-2M18 7l2 1"/>',
  ammo: '<path d="M4 20L18 6M14 4h6v6M4 16v4h4"/>',
  treasure: '<path d="M6 4h12l3 5-9 11L3 9z"/><path d="M3 9h18M9 4l3 5 3-5M12 9v11"/>',
  gear: '<path d="M7 7V5a5 5 0 0 1 10 0v2"/><rect x="4" y="7" width="16" height="14" rx="3"/><path d="M9 13h6"/>',
};
const invIcon = (k) => `<svg class="inv-ic" viewBox="0 0 24 24" aria-hidden="true">${INV_ICONS[k] || INV_ICONS.gear}</svg>`;
const POTION_CATS = ['potion', 'elixir', 'mutagen', 'poison', 'oil', 'drug'];
const MAGIC_CATS = ['scroll', 'talisman', 'wand', 'fulu', 'catalyst'];
const BOMB_CATS = ['snare', 'gadget', 'toolkit'];
// Wands and scrolls hold one spell, picked when you get them (it.spell, a spell slug): see spellHolder in casting.js.
const heldSpell = (it) => (it?.spell ? db.findSlug(it.spell, ['spells']) : null);
const itemName = (it) => it.relic?.name || it.staff?.name || holderName(it.rec, heldSpell(it));
// What a row opens when tapped: the spell inside a wand or scroll, else the item.
const rowRef = (it) => (heldSpell(it) ? refOf(heldSpell(it)) : it.ref);
// Pick a spell for a slot of one rank: spells of that rank, then lower ones (cast heightened to it); rank 0 is cantrips.
// No focus spells or rituals. Opens on your own tradition when you have just one.
function spellPicker({ rank, title, subtitle, selected, fits = () => true, pickLabel, onPick }) {
  const TRADS = ['arcane', 'divine', 'occult', 'primal'];
  const ok = (r) => !(r.traits || []).includes('focus') && !r.ritual
    && (rank === 0 ? isCantrip(r) : !isCantrip(r) && (r.rank || 0) >= 1 && (r.rank || 0) <= rank) && fits(r) && (ch.mythic || !hasTrait(r, 'mythic'));
  const items = db.list('spells').filter(ok).map((r) => ({
    key: r.slug, name: r.name, level: rank === 0 ? 0 : r.rank, rarity: r.rarity, rec: r,
    group: rank === 0 ? 'Cantrips' : r.rank === rank ? `${ordinal(rank)}-rank spells` : `Lower ranks (cast heightened to ${ordinal(rank)})`,
    meta: (r.trad || []).map(titleCase).join(', ') || 'No tradition',
  })).sort((a, b) => (a.level === rank) !== (b.level === rank) ? (a.level === rank ? -1 : 1) : a.name.localeCompare(b.name));
  const mine = [...new Set(ch.spellcasting.entries.map((e) => e.trad).filter(Boolean))];
  openDrawer({
    title, subtitle, db, placeholder: 'Search spells…', items, selected: selected || null,
    chips: [{ id: 'all', label: 'All' }, ...TRADS.map((t) => ({ id: t, label: titleCase(t), test: (x) => (x.rec.trad || []).includes(t) }))],
    chip: mine.length === 1 && TRADS.includes(mine[0]) ? mine[0] : 'all',
    detail: (x) => `<h3>${esc(x.name)}</h3><p class="muted small">${rank === 0 ? 'Cantrip' : ordinal(x.level) + ' rank' + (x.level < rank ? `, heightened to ${ordinal(rank)}` : '')} · ${esc(x.meta)}</p>${traitChips(x.rec.traits, x.rec.rarity)}`,
    textRef: (x) => refOf(x.rec), pickLabel, onPick,
  });
}
function pickHeldSpell(id) {
  const it = build.inventory.find((x) => x.id === id); const rec = it && db.get(it.ref); const h = spellHolder(rec);
  if (!h) return;
  spellPicker({
    rank: h.rank, title: h.kind === 'scroll' ? 'Spell on the scroll' : 'Spell in the wand', selected: it.spell,
    subtitle: `${rec.name}: ${h.kind === 'scroll' ? 'cast once, then the scroll is used up' : 'cast once a day (plus overcharge)'}, at ${ordinal(h.rank)} rank.${h.cyrusian ? ' Arcane illusion spells only.' : h.widening ? ' Spells with a burst, cone or line.' : ''}`,
    fits: (r) => (!h.cyrusian || ((r.trad || []).includes('arcane') && (r.traits || []).includes('illusion'))) && (!h.widening || /burst|cone|line/i.test(r.area || '')),
    pickLabel: (x) => 'Put ' + x.name + (h.kind === 'scroll' ? ' on it' : ' in it'),
    onPick: (x) => {
      // One spell per item: a stack of blank ones gives up one item for the spell.
      if ((it.qty || 1) > 1 && it.spell !== x.key) {
        it.qty -= 1;
        build.inventory.push({ ...it, id: Math.random().toString(36).slice(2, 10), qty: 1, equipped: false, invested: false, spell: x.key });
      } else it.spell = x.key;
      saveBuild(); change(); toast(`${itemName({ rec, spell: x.key })}`, 'ok');
      return true;
    },
  });
}

// ---- Personal relic (relics, Gamemastery Guide): an item of the character's own that grows with them. It.relic: { name,
// aspects: up to two, gifts: one slug per slot }. Slots open with the character's level: minor gifts at 1st and 5th, major
// at 9th and 13th, grand at 17th; a slot also takes a gift of a lower tier. Gifts come from its aspects (and the few that
// fit any relic); the ones you activate show among the Items actions.
const RELIC_REF = '@equipment/personal-relic';
const RELIC_SLOTS = [[1, 'minor'], [5, 'minor'], [9, 'major'], [13, 'major'], [17, 'grand']];
const TIER_RANK = { minor: 1, major: 2, grand: 3 };
// A function (hoisted): the sheet asks it while loading, before the constants above exist.
function isRelic(it) { return !!it && (!!it.relic || it.ref === '@equipment/personal-relic'); }
const relicOf = (it) => ({ name: it.relic?.name || 'Personal relic', aspects: [...(it.relic?.aspects || [])], gifts: [...(it.relic?.gifts || [])] });
const aspectLabel = (a) => titleCase(a);
function giftFits(g, aspects) { return g.aspects.includes('any') || g.aspects.some((a) => aspects.includes(a)); }
/** What keeps a gift out of a slot right now ('' if nothing): taken elsewhere, the level it needs, a gift it needs. */
function giftBlock(g, gifts, i) {
  const others = new Set(gifts.filter((x, j) => x && j !== i));
  if (others.has(g.slug)) return 'Already on the relic';
  if (g.minLevel && ch.level < g.minLevel) return `Needs level ${g.minLevel}`;
  const need = (g.needGift || []).filter((n) => !others.has(n));
  if (need.length) return 'Needs ' + need.map((n) => db.get('@relicgifts/' + n)?.name || n).join(', ');
  return '';
}
async function openRelicEditor(id = null) {
  await db.load(['relicgifts']);
  const it = id && build.inventory.find((x) => x.id === id);
  const d = it ? relicOf(it) : { name: '', aspects: [], gifts: [] };
  if (!it) d.name = '';
  const all = db.list('relicgifts');
  const ASPECTS = [...new Set(all.flatMap((g) => g.aspects))].filter((a) => a !== 'any').sort();
  const m = modal(it ? 'Edit relic' : 'New personal relic', { wide: true, cls: 'relic-modal' });
  const draw = () => {
    m.body.innerHTML = `<div class="ps-form rl-form">
      <label class="field"><span>Name</span><input type="text" id="rlName" maxlength="60" placeholder="Grandmother’s Lantern" value="${esc(d.name || '')}"></label>
      <div class="field"><span>Aspects <span class="muted small">· up to two: its gifts come from these</span></span>
        <div class="rl-aspects">${ASPECTS.map((a) => {
          const on = d.aspects.includes(a), n = all.filter((g) => g.aspects.includes(a)).length;
          return `<button type="button" class="chipbtn sub" data-asp="${esc(a)}" aria-pressed="${on}" ${!on && d.aspects.length >= 2 ? 'disabled' : ''}><span class="sl">${esc(aspectLabel(a))}</span> <span class="sn">${n}</span></button>`;
        }).join('')}</div></div>
      <div class="ps-ranks rl-slots">${RELIC_SLOTS.map(([lvl, tier], i) => {
        const g = d.gifts[i] && db.get('@relicgifts/' + d.gifts[i]);
        const open = ch.level >= lvl;
        const warn = g && open ? giftBlock(g, d.gifts, i) || (!giftFits(g, d.aspects) ? 'Not from its aspects' : '') : '';
        return `<div class="ps-rank ${open ? '' : 'locked'}"><span class="rk">Level ${lvl}<br><span class="rl-tier t-${tier}">${tier}</span></span>
          ${open ? `<div class="ps-slots"><span class="ps-slot ${g ? 'on' : ''}"><button type="button" class="ps-pick" data-rls="${i}" ${d.aspects.length ? '' : 'disabled'}>${g
            ? `${g.action ? `<span class="glyph">${actionGlyph(g)}</span> ` : ''}${esc(g.name)}${TIER_RANK[g.tier] < TIER_RANK[tier] ? ` <span class="muted small">(${g.tier})</span>` : ''}${warn ? ` <span class="warn-text small">· ${esc(warn)}</span>` : ''}`
            : d.aspects.length ? `+ Choose a ${tier} gift` : 'Choose its aspects first'}</button>${g ? `<button type="button" class="ps-x" data-rlx="${i}" aria-label="Clear">×</button>` : ''}</span></div>`
            : `<span class="muted small">${g ? `${esc(g.name)} · ` : ''}Opens at level ${lvl}</span>`}</div>`;
      }).join('')}</div>
      <p class="muted small">A slot can also take a gift of a lower tier. Gifts that need a certain kind of relic (a weapon, armor) say so: your GM decides if yours counts.</p>
      <div class="row end" style="margin-top:12px"><button type="button" class="btn" id="rlCancel">Cancel</button><button type="button" class="btn primary" id="rlSave">${it ? 'Save relic' : 'Make relic'}</button></div>
    </div>`;
    $('#rlName', m.body).oninput = (e) => { d.name = e.target.value; };
    $('#rlCancel', m.body).onclick = m.close;
    $$('[data-asp]', m.body).forEach((b) => (b.onclick = () => {
      const a = b.dataset.asp;
      if (d.aspects.includes(a)) {
        d.aspects = d.aspects.filter((x) => x !== a);
        // Gifts only that aspect gave go with it.
        let gone = 0;
        d.gifts = d.gifts.map((x) => { const g = x && db.get('@relicgifts/' + x); if (g && !giftFits(g, d.aspects)) { gone++; return null; } return x; });
        if (gone) toast(`Took off ${gone} gift${gone > 1 ? 's' : ''} from the ${aspectLabel(a)} aspect`);
      } else if (d.aspects.length < 2) d.aspects.push(a);
      draw();
    }));
    $$('[data-rlx]', m.body).forEach((b) => (b.onclick = () => { d.gifts[Number(b.dataset.rlx)] = null; draw(); }));
    $$('[data-rls]', m.body).forEach((b) => (b.onclick = () => pickGift(Number(b.dataset.rls))));
    $('#rlSave', m.body).onclick = () => {
      const name = (d.name || '').trim() || 'Personal relic';
      const relic = { name, aspects: d.aspects.slice(0, 2), gifts: RELIC_SLOTS.map((_, i) => d.gifts[i] || null) };
      if (it) it.relic = relic;
      else build.inventory.push({ id: Math.random().toString(36).slice(2, 10), ref: RELIC_REF, qty: 1, equipped: false, invested: false, relic });
      saveBuild(); change(); m.close();
      toast(it ? `${name} saved` : `${name} is in your gear. Its gifts you activate are on the Actions tab.`, 'ok');
    };
  };
  const pickGift = (i) => {
    const cap = TIER_RANK[RELIC_SLOTS[i][1]];
    const items = all.filter((g) => TIER_RANK[g.tier] <= cap && giftFits(g, d.aspects))
      .sort((a, b) => TIER_RANK[b.tier] - TIER_RANK[a.tier] || a.name.localeCompare(b.name))
      .map((g) => {
        const why = giftBlock(g, d.gifts, i);
        const kinds = (g.itemTypes || []).map((t) => t.toLowerCase().replace('armor', 'armor').replace('worn item', 'worn item'));
        return { key: refOf(g), name: g.name, rec: g, group: titleCase(g.tier) + ' gifts', disabled: !!why,
          meta: why || [g.aspects.filter((a) => a === 'any' || d.aspects.includes(a)).map((a) => a === 'any' ? 'Any relic' : aspectLabel(a)).join(', '), kinds.length ? `only on a ${kinds.join(' or ')}` : ''].filter(Boolean).join(' · ') };
      });
    openDrawer({
      title: `Level ${RELIC_SLOTS[i][0]} gift`, subtitle: `${esc(d.name || 'Your relic')} · ${RELIC_SLOTS[i][1]} gift or lower`, items, db, placeholder: 'Search gifts…',
      selected: d.gifts[i] ? '@relicgifts/' + d.gifts[i] : null,
      chips: d.aspects.length > 1 ? [{ id: 'all', label: 'All' }, ...d.aspects.map((a) => ({ id: a, label: aspectLabel(a), test: (x) => x.rec.aspects.includes(a) || x.rec.aspects.includes('any') }))] : [],
      detail: (x) => `<h3>${x.rec.action ? `<span class="glyph">${actionGlyph(x.rec)}</span> ` : ''}${esc(x.name)}</h3>
        <p class="muted small">${esc(titleCase(x.rec.tier))} gift · ${esc(x.rec.aspects.map((a) => a === 'any' ? 'any relic' : aspectLabel(a) + (x.rec.aspectNotes?.[a] ? ` (${x.rec.aspectNotes[a]})` : '')).join(', '))} · ${esc(x.rec.src)}</p>
        ${traitChips(x.rec.traits)}${x.rec.prereq ? `<p class="small"><b>Prerequisites</b> ${esc(x.rec.prereq)}</p>` : ''}`,
      textRef: (x) => x.key, canPick: (x) => !x.disabled, pickLabel: (x) => 'Choose ' + x.name,
      onPick: (x) => { d.gifts[i] = x.rec.slug; draw(); return true; },
    });
  };
  draw();
}
/** The relic, read: its aspects and the gifts it has now, each with its rules; the slots still to come. */
async function openRelicView(id) {
  await db.load(['relicgifts']);
  const it = build.inventory.find((x) => x.id === id); if (!it) return;
  const r = relicOf(it);
  const m = modal(r.name, { cls: 'relic-modal' });
  m.body.innerHTML = `<p class="muted small">Personal relic · level ${ch.level}${r.aspects.length ? ' · ' + esc(r.aspects.map(aspectLabel).join(' and ')) + ' aspect' + (r.aspects.length > 1 ? 's' : '') : ''}</p>
    ${RELIC_SLOTS.map(([lvl, tier], i) => {
      const g = r.gifts[i] && db.get('@relicgifts/' + r.gifts[i]);
      if (ch.level < lvl) return `<div class="rl-gift locked"><span class="rl-tier t-${tier}">${tier}</span> <span class="muted small">A ${tier} gift at level ${lvl}</span></div>`;
      if (!g) return `<div class="rl-gift"><span class="rl-tier t-${tier}">${tier}</span> <span class="muted small">Level ${lvl}: no gift chosen yet</span></div>`;
      return `<div class="rl-gift"><h4>${g.action ? `<span class="glyph">${actionGlyph(g)}</span> ` : ''}<a class="ref" data-ref="relicgifts/${esc(g.slug)}">${esc(g.name)}</a> <span class="rl-tier t-${g.tier}">${g.tier}</span></h4>
        ${traitChips(g.traits)}<div class="rules-text small">${g.html}</div></div>`;
    }).join('')}
    ${readOnly ? '' : '<div class="row end" style="margin-top:12px"><button type="button" class="btn primary" data-edit>Edit relic</button></div>'}`;
  wireRefs(db, m.body, m);
  const e = $('[data-edit]', m.body); if (e) e.onclick = () => { m.close(); openRelicEditor(id); };
}

// Personal staff (Secrets of Magic), without the theme-trait rule: name it, pick its level (which sets the price and how
// many spells it holds: one cantrip and two spells of each rank) and any spells. It works like any other staff: wield
// it, prepare it at daily preparations and cast from it on the Spells tab. It's a plain staff to Strike with.
const PSTAFF = [[5, 160, 1], [7, 250, 2], [9, 700, 3], [11, 1400, 4], [13, 3000, 5], [15, 6500, 6], [17, 15000, 7], [19, 40000, 8]];
function openStaffEditor(id = null) {
  const it = id && build.inventory.find((x) => x.id === id);
  const fit = PSTAFF.filter(([l]) => l <= ch.level).pop() || PSTAFF[0];
  const d = it?.staff ? JSON.parse(JSON.stringify(it.staff)) : { name: '', level: fit[0], spells: [] };
  const m = modal(it ? 'Edit personal staff' : 'New personal staff', { wide: true });
  let pay = false;
  const row = () => PSTAFF.find(([l]) => l === Number(d.level)) || PSTAFF[0];
  const slots = (r) => { let e = d.spells.find(([x]) => x === r); if (!e) { e = [r, []]; d.spells.push(e); d.spells.sort((a, b) => a[0] - b[0]); } return e[1]; };
  const draw = () => {
    const [lvl, gp, top] = row();
    d.spells = d.spells.filter(([r]) => r <= top);
    const ranks = [0, ...Array.from({ length: top }, (_, i) => i + 1)];
    m.body.innerHTML = `<div class="ps-form">
      <label class="field"><span>Name</span><input type="text" id="psName" maxlength="60" placeholder="Staff of the Glass Theatre" value="${esc(d.name || '')}"></label>
      <label class="field"><span>Staff level</span><select id="psLevel">${PSTAFF.map(([l, g, t]) => `<option value="${l}" ${l === lvl ? 'selected' : ''}>Level ${l} · up to ${ordinal(t)}-rank spells · ${formatPrice(g * 100)}${l > ch.level ? ' (above your level)' : ''}</option>`).join('')}</select></label>
      <p class="muted small">One cantrip and two spells of each rank. Put a lower-rank spell in a higher slot to cast it heightened, or the same spell at several ranks. You can only cast spells from it that are on your spell list.</p>
      <div class="ps-ranks">${ranks.map((r) => {
        const list = slots(r), n = r === 0 ? 1 : 2;
        return `<div class="ps-rank"><span class="rk">${r === 0 ? 'Cantrip' : ordinal(r)}</span><div class="ps-slots">${Array.from({ length: n }, (_, i) => {
          const sp = list[i] && db.get(list[i]);
          return `<span class="ps-slot ${sp ? 'on' : ''}"><button type="button" class="ps-pick" data-psr="${r}" data-psi="${i}">${sp ? esc(sp.name) + (sp.rank && sp.rank < r ? ` <span class="muted small">(heightened)</span>` : '') : '+ Choose'}</button>${sp ? `<button type="button" class="ps-x" data-psx="${r}:${i}" aria-label="Clear">×</button>` : ''}</span>`;
        }).join('')}</div></div>`;
      }).join('')}</div>
      ${it ? '' : `<label class="check small"><input type="checkbox" id="psPay" ${pay ? 'checked' : ''}> Take the price (${formatPrice(gp * 100)}) from my money</label>`}
      <div class="row end" style="margin-top:12px">${it ? '' : ''}<button type="button" class="btn" id="psCancel">Cancel</button><button type="button" class="btn primary" id="psSave">${it ? 'Save staff' : 'Make staff'}</button></div>
    </div>`;
    $('#psName', m.body).oninput = (e) => { d.name = e.target.value; };
    $('#psLevel', m.body).onchange = (e) => { d.level = Number(e.target.value); draw(); };
    const pp = $('#psPay', m.body); if (pp) pp.onchange = () => { pay = pp.checked; };
    $('#psCancel', m.body).onclick = m.close;
    $$('[data-psx]', m.body).forEach((b) => (b.onclick = () => { const [r, i] = b.dataset.psx.split(':').map(Number); slots(r)[i] = null; draw(); }));
    $$('[data-psr]', m.body).forEach((b) => (b.onclick = () => {
      const r = Number(b.dataset.psr), i = Number(b.dataset.psi), cur = slots(r)[i];
      spellPicker({ rank: r, title: r === 0 ? 'Cantrip for the staff' : `${ordinal(r)}-rank spell for the staff`, selected: cur ? cur.split('/').pop() : null,
        subtitle: d.name ? d.name : 'Your personal staff', pickLabel: (x) => 'Put ' + x.name + ' in the staff',
        onPick: (x) => { slots(r)[i] = refOf(x.rec); draw(); return true; } });
    }));
    $('#psSave', m.body).onclick = () => {
      const name = (d.name || '').trim() || 'Personal staff';
      const staff = { name, level: Number(d.level), spells: d.spells.map(([r, refs]) => [r, refs.slice(0, r === 0 ? 1 : 2).map((x) => x || null)]).filter(([, refs]) => refs.some(Boolean)) };
      if (it) it.staff = staff;
      else {
        const cost = row()[1] * 100;
        if (pay && (build.money ?? 0) < cost) { toast('Not enough money. Untick “Take the price” to make it anyway.', 'error'); return; }
        if (pay) build.money = (build.money ?? 0) - cost;
        const hands = ch.inventory.filter((x) => x.equipped && invKind(x.rec).slot === 'hands').reduce((a, x) => a + (invKind(x.rec).hands || 1), 0);
        build.inventory.push({ id: Math.random().toString(36).slice(2, 10), ref: '@equipment/staff', qty: 1, equipped: hands < 2, invested: false, staff });
        toast(hands < 2 ? `${name} is in your hand. Prepare it on the Spells tab.` : `${name} is in your gear. Wield it to cast from it.`, 'ok');
      }
      saveBuild(); change(); m.close();
    };
  };
  draw();
}
const CONS_TABS = [
  { id: 'all', label: 'All' },
  { id: 'potion', label: 'Potions & elixirs' },
  { id: 'magic', label: 'Scrolls, wands & talismans' },
  { id: 'bomb', label: 'Bombs & snares' },
  { id: 'ammo', label: 'Ammo' },
  { id: 'other', label: 'Other' },
];
function invKind(rec) {
  const tr = rec.traits || [];
  if (rec.type === 'ammo') return { group: 'cons', cons: 'ammo', icon: 'ammo' };
  if (rec.type === 'weapon' && tr.includes('bomb')) return { group: 'cons', cons: 'bomb', icon: 'bomb' };
  if (rec.type === 'consumable') {
    const c = rec.cat || 'other';
    if (POTION_CATS.includes(c)) return { group: 'cons', cons: 'potion', icon: 'potion' };
    if (MAGIC_CATS.includes(c) || tr.includes('talisman') || tr.includes('catalyst') || tr.includes('scroll')) return { group: 'cons', cons: 'magic', icon: 'magic' };
    if (BOMB_CATS.includes(c) || tr.includes('bomb') || tr.includes('snare')) return { group: 'cons', cons: 'bomb', icon: 'bomb' };
    if (tr.includes('elixir') || tr.includes('potion') || tr.includes('poison') || tr.includes('oil')) return { group: 'cons', cons: 'potion', icon: 'potion' };
    return { group: 'cons', cons: 'other', icon: 'potion' };
  }
  if (rec.type === 'treasure') return { group: 'treasure', icon: 'treasure' };
  if (rec.type === 'armor') return { group: 'gear', slot: 'armor', icon: 'armor' };
  const u = rec.usage || '';
  if (rec.type === 'weapon' && rec.cat === 'unarmed' && /^worn/.test(u)) return { group: 'gear', slot: 'worn', icon: 'worn' }; // handwraps
  if (rec.type === 'weapon') return { group: 'gear', slot: 'hands', hands: u === 'held-in-two-hands' ? 2 : 1, icon: 'weapon' };
  if (rec.type === 'shield') return { group: 'gear', slot: 'hands', hands: 1, icon: 'shield' };
  if (/^held-in-two/.test(u)) return { group: 'gear', slot: 'hands', hands: 2, icon: 'held' };
  if (/^held-in-one|^affixed-or-held/.test(u)) return { group: 'gear', slot: 'hands', hands: 1, icon: 'held' };
  if (/^worn|^tattooed|^implanted|^bonded/.test(u)) return { group: 'gear', slot: 'worn', icon: 'worn' };
  return { group: 'gear', icon: 'gear' };
}
// "wornnecklace" → "Necklace", "tattooed-on-the-body" → "Tattoo"
function wornLabel(u) {
  if (!u) return '';
  if (/^tattoo/.test(u)) return 'Tattoo';
  if (/^implant/.test(u)) return 'Implant';
  if (/^bonded/.test(u)) return 'Bonded';
  const m = u.match(/^worn(.*)$/);
  return m ? (m[1] ? titleCase(m[1].replace(/-/g, ' ')) : 'Worn') : '';
}
const invF = Object.assign({ tab: 'cons', cons: 'all' }, (() => { try { return JSON.parse(sessionStorage.getItem('pf2e.invTab') || '{}'); } catch (e) { return {}; } })());
const saveInvF = () => { try { sessionStorage.setItem('pf2e.invTab', JSON.stringify(invF)); } catch (e) { /* ignore */ } };

// Fundamental runes, property runes (only the ones that fit the potency) and special material, as small badges.
function runeBadges(it) {
  const b = (t, cls = '') => `<span class="badge ${cls}">${esc(t)}</span>`;
  const rec = it.rec || db.get(it.ref);
  if (runeKind(rec) === 'grade') {
    const g = gradeOf(it, rec), n = (build.inventory || []).filter((x) => x.in === it.id && upgradeHostType(db.get(x.ref))).length;
    return (g && g !== 'commercial' ? b(g, 'grade-badge') : '') + (n ? ' ' + b(n + (n === 1 ? ' upgrade' : ' upgrades'), 'grade-badge') : '');
  }
  return [it.potency ? b('+' + it.potency) : '', it.striking ? b(['', 'striking', 'greater striking', 'major striking'][it.striking]) : '',
    it.resilient ? b(['', 'resilient', 'greater resilient', 'major resilient'][it.resilient]) : '',
    ...itemRunes(db, it).filter((r) => r.fits).map((r) => b(r.name, 'rune-badge')),
    it.material && it.material.type ? b(materialLabel(db, it.material), 'mat-badge') : ''].filter(Boolean).join(' ');
}
function wireRunesShop(el) {
  $$('[data-runes]', el).forEach((b) => (b.onclick = (e) => {
    e.stopPropagation();
    const it = build.inventory.find((x) => x.id === b.dataset.runes); if (!it) return;
    openRuneManager({ db, it, inventory: build.inventory, level: ch.level, readOnly, giant: ch.ownedSlugs.has('giant-instinct'), extraRune: ch.inventory.find((x) => x.id === it.id)?.extraRune || 0, onChange: () => { saveBuild(); change(); } });
  }));
  $$('[data-shop]', el).forEach((b) => (b.onclick = openShop));
  wireAmmo(el);
  if (!readOnly) $$('[data-money]', el).forEach((b) => (b.onclick = openMoney));
  if (!readOnly) $$('[data-pstaffnew]', el).forEach((b) => (b.onclick = () => openStaffEditor()));
  if (!readOnly) $$('[data-pstaff]', el).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); openStaffEditor(b.dataset.pstaff); }));
  if (!readOnly) $$('[data-prelic]', el).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); openRelicEditor(b.dataset.prelic); }));
}
// Money, without going to the builder: add or spend an amount in gp, sp or cp, quick +gp buttons, or set the exact total.
// Money is kept in copper (build.money); the coins update as you go and the sheet saves each change.
// In credits, 1 credit = 1 sp.
const coinUnits = () => (inCredits() ? { credits: 10 } : { gp: 100, sp: 10, cp: 1 });
let moneyDraw = null; // the open Money window, redrawn when a payment arrives
function openMoney() {
  const m = modal('Money', { cls: 'money-modal', onClose: () => { moneyDraw = null; } });
  const COIN = coinUnits();
  const cr = 'credits' in COIN;
  let unit = cr ? 'credits' : 'gp';
  const draw = () => {
    const cp = build.money || 0;
    const coins = walletCoins(cp);
    m.body.innerHTML = `
      <div class="inv-coins">${coins.map(([c, n]) => `<div class="coin coin-${c}"><span class="coin-n">${n.toLocaleString()}</span><span class="coin-l">${c}</span></div>`).join('')}</div>
      <p class="muted small money-total">Total ${esc(formatMoney(cp))}</p>
      <div class="money-row">
        <input type="number" class="num money-amt" min="0" step="${cr ? 0.1 : 1}" inputmode="${cr ? 'decimal' : 'numeric'}" placeholder="Amount" aria-label="Amount">
        <div class="money-unit" role="group" aria-label="Coin">${Object.keys(COIN).map((u) => `<button type="button" class="chipbtn" data-unit="${u}" aria-pressed="${u === unit}">${u}</button>`).join('')}</div>
      </div>
      <div class="money-actions"><button type="button" class="btn primary" data-madd>+ Add</button><button type="button" class="btn" data-mspend>− Spend</button></div>
      <div class="money-quick"><span class="lbl">Quick add</span>${(cr ? [10, 50, 100, 500, 1000] : [1, 5, 10, 50, 100]).map((n) => `<button type="button" class="chipbtn" data-mq="${n}">+${n} ${cr ? 'cr' : 'gp'}</button>`).join('')}</div>${PAGE.game === 'both' && !PAGE.money ? '<p class="muted small" style="margin:0">Starfinder prices are in credits: 1 credit = 1 sp.</p>' : ''}
      <details class="money-set"><summary>Set the exact amount</summary>
        <div class="money-set-row">${coins.map(([c, n]) => `<label class="field"><span>${c}</span><input type="number" class="num" min="0" step="${cr ? 0.1 : 1}" inputmode="${cr ? 'decimal' : 'numeric'}" data-set="${c}" value="${n}"></label>`).join('')}
          <button type="button" class="btn" data-mset>Save</button></div></details>${giftLog(db, build)}`;
    const amt = $('.money-amt', m.body);
    // Credits can have a tenth (1 cp); coins are whole.
    const inCp = (v, k) => Math.max(0, cr ? Math.round((Number(v) || 0) * k) : Math.floor(Number(v) || 0) * k);
    const amount = () => inCp(amt.value, COIN[unit]);
    $$('[data-unit]', m.body).forEach((b) => (b.onclick = () => { unit = b.dataset.unit; $$('[data-unit]', m.body).forEach((x) => x.setAttribute('aria-pressed', String(x === b))); amt.focus(); }));
    $('[data-madd]', m.body).onclick = () => { const v = amount(); if (v) apply(v, `Added ${formatPrice(v)}`); else amt.focus(); };
    $('[data-mspend]', m.body).onclick = () => { const v = amount(); if (v) apply(-v, `Spent ${formatPrice(v)}`); else amt.focus(); };
    amt.onkeydown = (e) => { if (e.key === 'Enter') $('[data-madd]', m.body).click(); };
    $$('[data-mq]', m.body).forEach((b) => (b.onclick = () => { const v = Number(b.dataset.mq) * (cr ? 10 : 100); apply(v, `Added ${formatPrice(v)}`); }));
    $('[data-mset]', m.body).onclick = () => {
      const v = Object.entries(COIN).reduce((t, [c, k]) => t + inCp($(`[data-set="${c}"]`, m.body).value, k), 0);
      build.money = v; saveBuild(); change(); toast(`Money set to ${formatMoney(v)}`); draw();
    };
  };
  const apply = (delta, msg) => {
    const next = (build.money || 0) + delta;
    if (next < 0) { toast(`Not enough money: you have ${formatMoney(build.money)}.`, 'error'); return; }
    build.money = next; saveBuild(); change(); toast(msg); draw();
  };
  moneyDraw = draw;
  draw();
}
// The shop, in a panel over the sheet: search, filter by category and finer kind (itemcats.js) and by item level (up to the
// character's level to start with, higher on request; anything shown can be bought or added), read an item, then buy it
// (or add it without paying).
function openShop() {
  let free = false;
  const items = db.list('equipment').filter((r) => r.type !== 'treasure' && r.price != null && (build.options.showRare !== false || r.rarity === 'common'))
    .map((r) => ({ key: refOf(r), name: r.name, level: r.level, rarity: r.rarity, rec: r,
      meta: [formatPrice(r.price, r) + (r.per > 1 ? ' for ' + r.per : ''), r.bulk ? formatBulk(r.bulk) + ' bulk' : '', r.level > ch.level ? 'above your level' : ''].filter(Boolean).join(' · ') }))
    .sort((a, b) => a.name.localeCompare(b.name));
  // Made, not bought: a personal relic (no price; its gifts come with your level) and a personal staff (its price is set
  // by its level, in the staff's own window).
  const MAKE = 'Make your own';
  items.unshift({ key: 'make:relic', name: 'Personal relic', level: 1, rec: db.get('@equipment/personal-relic'), group: MAKE, special: 'relic', meta: 'Name it and choose its gifts' },
    { key: 'make:staff', name: 'Personal staff', level: 5, group: MAKE, special: 'staff', meta: `Choose its spells · from ${formatPrice(16000)}`,
      rec: { slug: 'personal-staff', name: 'Personal staff', type: 'equipment', level: 5, traits: ['magical', 'staff'], usage: 'held-in-one-hand', price: 16000 } });
  for (const x of items) if (!x.group) x.group = 'Items';
  const sub = () => `Money <b>${esc(formatMoney(build.money))}</b> · <label class="check small" style="display:inline-flex"><input type="checkbox" data-free ${free ? 'checked' : ''}> Add without paying</label>`;
  const refreshSub = () => { const d = [...document.querySelectorAll('.drawer')].pop(); const s = d && d.querySelector('.dr-sub'); if (s) { s.innerHTML = sub(); const f = s.querySelector('[data-free]'); if (f) f.onchange = () => { free = f.checked; }; } };
  openDrawer({
    title: 'Shop', subtitle: sub(), items, db, placeholder: 'Search items…',
    levelFilter: { from: 0, to: ch.level, max: Math.max(ch.level, ...items.map((x) => x.level || 0)), label: 'Item level' },
    chips: shopChips(),
    detail: (x) => x.special ? `<h3>${esc(x.name)}</h3><p class="muted small">${x.special === 'relic' ? 'Relic · grows with you · no price' : `Staff · level 5 to 19 · ${esc(formatPrice(16000))} and up`}</p>${x.special === 'staff' ? '<p class="small">One cantrip and two spells of each rank it can hold, chosen by you. Prepare it at daily preparations and cast from it on the Spells tab.</p>' : ''}`
      : `<h3>${esc(x.name)}</h3><p class="muted small">Level ${x.level} · ${esc(itemKind(x.rec) || titleCase(x.rec.type))} · ${esc(formatPrice(x.rec.price, x.rec))}${x.rec.per > 1 ? ' for ' + x.rec.per : ''} · ${x.rec.bulk ? esc(formatBulk(x.rec.bulk)) + ' bulk' : 'negligible bulk'}</p>${traitChips(x.rec.traits, x.rec.rarity)}`,
    textRef: (x) => (x.special === 'relic' ? '@equipment/personal-relic' : x.special ? null : x.key), canPick: () => true,
    pickLabel: (x) => (x.special ? `Make a ${x.name.toLowerCase()}…` : (free ? 'Add ' : 'Buy for ' + formatPrice(x.rec.price, x.rec) + ' · ') + x.name),
    onPick: (x) => {
      if (x.special === 'relic') { openRelicEditor(); return false; }
      if (x.special === 'staff') { openStaffEditor(); return false; }
      const r = x.rec;
      if (!free && (build.money ?? 0) < r.price) { toast('Not enough money. Tick “Add without paying” to add it anyway.', 'error'); return false; }
      if (!free) build.money = (build.money ?? 0) - r.price;
      const stack = !['weapon', 'armor', 'shield'].includes(r.type) || (r.traits || []).includes('consumable');
      const existing = stack && build.inventory.find((y) => y.ref === x.key && !y.spell);
      if (existing) existing.qty = (existing.qty || 1) + (r.per > 1 ? r.per : 1);
      else build.inventory.push({ id: Math.random().toString(36).slice(2, 10), ref: x.key, qty: r.per > 1 ? r.per : 1, equipped: false, invested: false });
      saveBuild(); change(); refreshSub();
      toast(`${free ? 'Added' : 'Bought'} ${r.name}${existing ? ` (now ${existing.qty})` : ''}`, 'ok');
      return false;
    },
  });
  refreshSub();
}

// ---- Item rows: shared by the Equipment tab and the Favorites tab. ☆ marks a favorite item (kept per character).
const itemFavOn = (it) => (state.favItems || []).includes(it.id);
const itemFavBtn = (it) => {
  const on = itemFavOn(it), nm = esc(itemName(it));
  return readOnly && !on ? '' : `<button type="button" class="item-fav ${on ? 'on' : ''}" data-ifav="${esc(it.id)}" aria-pressed="${on}" aria-label="${on ? 'Remove ' + nm + ' from favorites' : 'Add ' + nm + ' to favorites'}" title="${on ? 'Favorite item' : 'Add to favorite items'}" ${readOnly ? 'disabled' : ''}>${on ? '★' : '☆'}</button>`;
};
function wireItemFavs(el) {
  $$('[data-ifav]', el).forEach((b) => (b.onclick = (e) => {
    e.stopPropagation();
    if (readOnly) return;
    const id = b.dataset.ifav, fav = state.favItems || [];
    state.favItems = fav.includes(id) ? fav.filter((x) => x !== id) : [...fav, id];
    toast(state.favItems.includes(id) ? 'Added to favorite items' : 'Removed from favorite items', 'ok');
    change();
  }));
}
const eqRuneBtn = (it) => (it.staff && !readOnly ? `<button type="button" class="btn small" data-pstaff="${esc(it.id)}">Edit</button>` : '')
  + (isRelic(it) && !readOnly ? `<button type="button" class="btn small" data-prelic="${esc(it.id)}">Edit relic</button>` : '') + (runeKind(it.rec) ? `<button type="button" class="btn small" data-runes="${esc(it.id)}">${runeKind(it.rec) === 'grade' ? (it.rec.grade ? 'Grade' : 'Upgrades') : 'Runes'}</button>` : '');
const shieldSub = (it) => { const s = shieldStats(it, it.rec), hp = (state.shieldHp || {})[it.id]; return `+${it.rec.shieldAc || 2} AC raised · Hardness ${s.hardness} · HP ${hp ?? s.maxHp}/${s.maxHp}${s.rune ? ` · ${esc(s.rune.toLowerCase())} reinforcing` : ''}`; };
const eqQty = (it) => (it.qty > 1 ? ` <span class="inv-qty">×${it.qty}</span>` : '');
const eqRow = ({ it, k }, sub, actions) => `<div class="inv-item ${itemFavOn(it) ? 'fav' : ''}" data-row-show="${esc(rowRef(it))}" data-holder="${spellHolder(it.rec) && it.spell ? esc(it.id) : ''}" data-pstaffrow="${it.staff ? esc(it.id) : ''}" data-prelicrow="${isRelic(it) ? esc(it.id) : ''}">${invIcon(k.icon)}
  <div class="inv-main"><div class="inv-name">${esc(itemName(it))}${eqQty(it)} ${it.innovation ? '<span class="badge accent">innovation</span> ' : ''}${runeBadges(it)}</div><div class="inv-sub">${sub}</div></div>
  <div class="inv-acts no-print">${actions}</div>${itemFavBtn(it)}</div>`;
const eqBulk = (r) => (r.bulk ? formatBulk(r.bulk) + ' bulk' : 'negligible');
const eqBtn = (attr, id, label, cls = '') => `<button type="button" class="btn small ${cls}" ${attr}="${esc(id)}">${label}</button>`;
const eqInvestBtn = (it) => ((it.rec.traits || []).includes('invested') ? `<button type="button" class="inv-toggle ${it.invested ? 'on' : ''}" data-invest="${esc(it.id)}" aria-pressed="${!!it.invested}">${it.invested ? 'Invested' : 'Invest'}</button>` : '');
const eqConsSub = ({ it, k }) => {
  const h = spellHolder(it.rec);
  const hs = it.broken ? '<span class="warn-text">broken</span>' : h ? (heldSpell(it) ? (h.kind === 'wand' && state.wandUsed?.[it.id] ? '<span class="warn-text">used today</span>' : '') : '<span class="warn-text">no spell chosen yet</span>') : '';
  return [hs, it.rec.level ? 'Level ' + it.rec.level : '', it.rec.cat && it.rec.cat !== 'other' ? titleCase(it.rec.cat) : '', eqBulk(it.rec)].filter(Boolean).join(' · ');
};
// A wand or scroll: choose its spell first; then a wand is cast once a day and a scroll is used up.
const eqConsActs = (x) => {
  const h = spellHolder(x.it.rec);
  if (!h) return eqBtn('data-use', x.it.id, x.k.cons === 'ammo' ? 'Shoot' : 'Use', 'primary');
  if (!x.it.spell) return eqBtn('data-wspell', x.it.id, 'Choose spell', 'primary');
  if (h.kind === 'wand' && x.it.broken) return eqBtn('data-wrepair', x.it.id, 'Repaired');
  const used = h.kind === 'wand' && state.wandUsed?.[x.it.id];
  return eqBtn('data-wspell', x.it.id, 'Change')
    + (h.kind === 'wand'
      ? `<button type="button" class="btn small ${used ? '' : 'primary'}" data-wcast="${esc(x.it.id)}" aria-pressed="${!!used}" title="${used ? 'Used today: tap to undo. Casting again today overcharges it (DC 10 flat check: broken on a success, destroyed on a failure).' : 'Cast the spell (once a day)'}">${used ? 'Used' : 'Cast'}</button>`
      : eqBtn('data-use', x.it.id, 'Cast', 'primary'));
};
// Starfinder ammunition in the inventory: rounds are loaded from the gun's Reload; a battery shows its charges.
const ammoSub = ({ it }) => {
  const r = it.rec;
  if (!isPower(r)) return [`${it.qty || 1} rounds`, 'load them with your gun’s Reload', r.level ? 'Level ' + r.level : ''].filter(Boolean).join(' · ');
  const n = chargesOf(it, r), max = chargesMax(r);
  return [it.in ? `In ${esc(hostName(it.in))}` : '', `${n}/${max} ${r.base === 'chem-tank' ? 'chem' : 'charges'}${(it.qty || 1) > 1 ? ' each' : ''}`, n < max && !rechargeable(r) ? "can't be recharged" : '', eqBulk(r)].filter(Boolean).join(' · ');
};
const magText = (it) => { const m = it.rec?.ammo && magazine(build.inventory, invItem(it.id) || it, db); return m ? (m.power && !m.source ? `no ${m.type === 'chem-tank' ? 'chem tank' : 'battery'}` : `${m.n}/${m.max} ${m.unit}`) : ''; };
const ammoActs = ({ it }) => (rechargeable(it.rec) && chargesOf(it, it.rec) < chargesMax(it.rec) ? eqBtn('data-recharge', it.id, 'Recharge') : '');
/** One item's row with the buttons that fit where it is: worn armor, in your hands, worn, a consumable, treasure or gear. */
function itemRow(x) {
  const { it, k } = x;
  if (it.equipped && k.slot === 'armor') return eqRow(x, `AC +${x.it.rec.ac || 0}${x.it.potency ? ` (+${x.it.potency} rune)` : ''} · Dex cap ${x.it.rec.dexCap ?? '—'}${x.it.rec.checkPen ? ` · check ${x.it.rec.checkPen}` : ''}${x.it.rec.speedPen ? ` · speed ${x.it.rec.speedPen} ft` : ''}`, eqRuneBtn(x.it) + (readOnly ? '' : eqBtn('data-stow', x.it.id, 'Take off')));
  if (it.equipped && k.slot === 'hands') return eqRow(x, [x.k.hands === 2 ? '2 hands' : '1 hand', magText(it), x.it.rec.type === 'weapon' && x.it.rec.damage ? esc(x.it.rec.damage.dice + x.it.rec.damage.die + ' ' + (x.it.rec.damage.type || '')) : x.it.rec.type === 'shield' ? shieldSub(x.it) : '', eqBulk(x.it.rec)].filter(Boolean).join(' · '), eqRuneBtn(x.it) + (readOnly ? '' : eqBtn('data-stow', x.it.id, 'Stow')));
  if (it.equipped && k.slot === 'worn') return eqRow(x, [wornLabel(x.it.rec.usage), eqBulk(x.it.rec)].filter(Boolean).join(' · '), (x.it.rec.type === 'weapon' ? eqRuneBtn(x.it) : '') + eqInvestBtn(x.it) + eqBtn('data-stow', x.it.id, 'Remove'));
  if (ammoKind(it.rec)) return eqRow(x, ammoSub(x), readOnly ? '' : ammoActs(x));
  if (k.group === 'cons') return eqRow(x, eqConsSub(x), readOnly ? '' : eqConsActs(x));
  if (k.group === 'treasure') return eqRow(x, [titleCase(it.rec.cat || 'treasure'), formatPrice(it.rec.price * (it.qty || 1), it.rec)].join(' · '), '');
  const act = x.k.slot === 'armor' ? eqBtn('data-equip', x.it.id, 'Wear') : x.k.slot === 'hands' ? eqBtn('data-equip', x.it.id, 'Wield') : x.k.slot === 'worn' ? eqBtn('data-equip', x.it.id, 'Wear') : '';
  const host = x.it.in && (build.inventory || []).find((h) => h.id === x.it.in);
  const sub = [host ? `Installed in ${itemName({ ...host, rec: db.get(host.ref) || {} })}` : '', x.k.slot === 'hands' ? (x.k.hands === 2 ? '2 hands' : '1 hand') : x.k.slot === 'worn' ? wornLabel(x.it.rec.usage) : x.k.slot === 'armor' ? 'Armor' : titleCase(x.it.rec.type === 'equipment' ? 'gear' : x.it.rec.type), eqBulk(x.it.rec)].filter(Boolean).join(' · ');
  return eqRow(x, sub, eqRuneBtn(x.it) + act);
}

TAB_RENDER.equipment = (el) => {
  const items = ch.inventory.map((it) => ({ it, k: invKind(it.rec) }));
  const armor = items.filter((x) => x.k.slot === 'armor' && x.it.equipped);
  const held = items.filter((x) => x.k.slot === 'hands' && x.it.equipped);
  const worn = items.filter((x) => x.k.slot === 'worn' && x.it.equipped);
  const cons = items.filter((x) => x.k.group === 'cons');
  const gear = items.filter((x) => x.k.group === 'gear' && !x.it.equipped);
  const treasure = items.filter((x) => x.k.group === 'treasure');
  const hands = held.reduce((a, x) => a + (x.k.hands || 1), 0);
  const invested = ch.inventory.filter((x) => x.invested).length;
  const consShown = cons.filter((x) => invF.cons === 'all' || x.k.cons === invF.cons);
  const consCount = (id) => (id === 'all' ? cons.length : cons.filter((x) => x.k.cons === id).length);

  const armorSlot = armor.length
    ? armor.map(itemRow).join('')
    : `<div class="inv-empty">${invIcon('armor')}<span>No armor. ${gear.some((x) => x.k.slot === 'armor') ? 'Wear one from your gear.' : 'Unarmored.'}</span></div>`;
  // Kineticist impulse armor (Metal Carapace, Armor in Earth): worn in place of your armor while the impulse lasts.
  const kWorn = ch.armor?.kinetic ? ch.armor : null;
  const kinRows = (ch.kineticArmor || []).map((k) => {
    const on = state.kineticArmor === k.feat, r = k.rec;
    const stats = [titleCase(r.cat), `AC +${r.ac}${on && kWorn.potency ? ` (+${kWorn.potency} rune)` : ''}`, `Dex cap ${r.dexCap}`, r.checkPen ? `check ${r.checkPen}` : '', r.speedPen ? `speed ${r.speedPen} ft` : '', `Str ${r.str}`, (r.traits || []).join(', '), 'your best armor proficiency'].filter(Boolean).join(' · ');
    let row = `<div class="inv-item kin-item ${on ? 'on' : ''}" data-row-show="${esc(k.ref)}">${invIcon('armor')}<div class="inv-main"><div class="inv-name">${esc(r.name)} <span class="badge">impulse</span>${on ? ' <span class="badge accent">worn</span>' : ''}</div><div class="inv-sub">${esc(stats)}</div></div>
      <div class="inv-acts no-print">${readOnly ? '' : eqBtn('data-kinwear', k.feat, on ? 'Dismiss' : 'Wear', on ? '' : 'primary')}</div></div>`;
    if (on && k.feat === 'metal-carapace') {
      const sh = ch.shield?.rec.slug === 'kinetic-rusty-shield' ? ch.shield.rec : null;
      const hard = sh ? sh.hardness : 5 + Math.max(0, Math.floor((ch.level - 1) / 3)), hp = sh ? sh.hp : 20 + 4 * Math.max(0, Math.floor((ch.level - 1) / 3));
      row += `<div class="inv-item kin-item ${sh ? 'on' : ''}" data-row-show="@equipment/kinetic-rusty-shield">${invIcon('weapon')}<div class="inv-main"><div class="inv-name">Rusty Steel Shield <span class="badge">impulse</span>${sh ? ' <span class="badge accent">in hand</span>' : ''}</div>
        <div class="inv-sub">+2 AC raised · Hardness ${hard} · HP ${hp} (BT ${Math.floor(hp / 2)}) · Shield Block without the feat · its hand stays free for impulses</div></div>
        <div class="inv-acts no-print">${readOnly ? '' : eqBtn('data-kinshield', 'rusty', sh ? 'Drop' : 'Make shield', sh ? '' : 'primary')}</div></div>`;
    }
    return row;
  }).join('') + (ch.shield?.rec.slug === 'kinetic-solar-shield' ? `<div class="inv-item kin-item on" data-row-show="@equipment/kinetic-solar-shield">${invIcon('weapon')}<div class="inv-main"><div class="inv-name">Solar Shield <span class="badge">solar</span></div>
        <div class="inv-sub">+1 AC raised · Hardness ${ch.shield.rec.hardness} · HP ${ch.shield.rec.hp} · can’t be broken · takes no hand · only while attuned</div></div></div>` : '');
  const heldRows = held.length
    ? held.map(itemRow).join('')
    : `<div class="inv-empty">${invIcon('weapon')}<span>Empty hands. Wield a weapon, shield or staff from your gear.</span></div>`;
  const wornRows = worn.length
    ? worn.map(itemRow).join('')
    : `<div class="inv-empty">${invIcon('worn')}<span>Nothing worn. Rings, cloaks, boots, tattoos… go here.</span></div>`;

  let pack = '';
  if (invF.tab === 'cons') {
    pack = `<div class="inv-chips" role="group" aria-label="Kind of consumable">${CONS_TABS.filter((t) => t.id === 'all' || consCount(t.id)).map((t) => `<button type="button" class="chip-btn ${invF.cons === t.id ? 'on' : ''}" data-cons="${t.id}">${t.label} <span class="n">${consCount(t.id)}</span></button>`).join('')}</div>
      ${!readOnly && drained(build.inventory, db).length ? `<div class="row" style="margin:2px 0 8px"><button type="button" class="btn small" data-recharge="all">Recharge all batteries (${drained(build.inventory, db).length})</button></div>` : ''}
      ${consShown.map(itemRow).join('') || '<p class="muted small">No consumables here.</p>'}`;
  } else if (invF.tab === 'gear') {
    pack = gear.map(itemRow).join('') || '<p class="muted small">Everything you own is equipped.</p>';
  } else {
    const cp = build.money || 0;
    const coins = walletCoins(cp);
    const coinHtml = coins.map(([c, n]) => `<div class="coin coin-${c}"><span class="coin-n">${n.toLocaleString()}</span><span class="coin-l">${c}</span></div>`).join('');
    pack = (readOnly ? `<div class="inv-coins">${coinHtml}</div>` : `<button type="button" class="inv-coins coins-btn" data-money aria-label="Add or spend money">${coinHtml}</button>`) + `
      <div class="muted small" style="margin:6px 0 10px">Total ${esc(formatMoney(cp))}${readOnly ? '' : ' · tap the coins to add or spend'}</div>
      ${treasure.map(itemRow).join('') || '<p class="muted small">No gems or art objects.</p>'}`;
  }

  el.innerHTML = `
    <div class="inv-top">
      <div class="inv-stat"><span class="label">Bulk</span><b>${ch.bulk.total}</b><span class="muted">/ ${ch.bulk.encumbered}</span>
        <div class="inv-bar ${ch.bulk.total > ch.bulk.encumbered ? 'over' : ''}"><div style="width:${Math.min(100, (ch.bulk.total / Math.max(1, ch.bulk.encumbered + 5)) * 100)}%"></div><i style="left:${(ch.bulk.encumbered / (ch.bulk.encumbered + 5)) * 100}%"></i></div></div>
      <div class="inv-stat"><span class="label">Hands</span><b class="${hands > 2 ? 'bad' : ''}">${hands}</b><span class="muted">/ 2</span></div>
      <div class="inv-stat"><span class="label">Invested</span><b class="${invested > 10 ? 'bad' : ''}">${invested}</b><span class="muted">/ 10</span></div>
      <div class="inv-stat"><span class="label">Money</span><b>${esc(formatMoney(build.money))}</b></div>
      ${readOnly ? '' : '<button type="button" class="btn small no-print" data-money>± Money</button><button type="button" class="btn small no-print" data-shop>Shop &amp; add items</button><button type="button" class="btn small no-print" data-pstaffnew>+ Personal staff</button>'}
    </div>
    ${ch.bulk.total > ch.bulk.encumbered ? (state.conditions.some((c) => c.slug === 'encumbered')
      ? '<div class="notice warn-note">Over your Bulk limit: Encumbered is applied (clumsy 1, −10 ft Speed).</div>'
      : `<div class="notice warn-note row between"><span>Over your Bulk limit (${ch.bulk.encumbered}): you're Encumbered.</span>${readOnly ? '' : '<button type="button" class="btn small no-print" id="addEncumbered">Apply Encumbered</button>'}</div>`) : ''}
    ${ch.innovation && !ch.innovation.have ? `<div class="notice warn-note row between"><span>Your innovation (${esc(ch.innovation.name)}) isn\u2019t in your inventory yet.</span>${readOnly ? '' : '<button type="button" class="btn small no-print" id="addInnovation">Add it</button>'}</div>` : ''}
    <div class="inv-grid">
      <section class="inv-eq" aria-label="Equipped">
        <h3 class="inv-h">Armor</h3>${kWorn && kWorn.suppressed ? `<p class="muted small kin-note">Suppressed while you wear ${esc(kWorn.rec.name)}: its potency and resilient runes carry over to it.</p>` : ''}${armorSlot}
        ${kinRows ? `<h3 class="inv-h">${(ch.kineticArmor || []).length ? 'Impulse armor' : 'Solar manifestations'}</h3>${kinRows}` : ''}
        <h3 class="inv-h">Wielded <span class="inv-hands" aria-label="${hands} of 2 hands used">${[1, 2].map((i) => `<i class="${hands >= i ? 'on' : ''} ${hands > 2 ? 'over' : ''}"></i>`).join('')}</span></h3>${heldRows}
        ${hands > 2 ? '<p class="bad small">You only have two hands: stow something.</p>' : ''}
        <h3 class="inv-h">Worn</h3>${wornRows}
      </section>
      <section class="inv-pack" aria-label="Pack">
        <div class="inv-tabs" role="tablist">
          ${[['cons', 'Consumables', cons.length], ['gear', 'Gear', gear.length], ['treasure', 'Treasure', treasure.length]].map(([id, l, n]) => `<button type="button" role="tab" data-invtab="${id}" aria-selected="${invF.tab === id}">${l} <span class="n">${n}</span></button>`).join('')}
        </div>
        <div class="inv-pack-body">${pack}</div>
      </section>
    </div>`;

  wireRunesShop(el);
  $$('[data-invtab]', el).forEach((b) => (b.onclick = () => { invF.tab = b.dataset.invtab; saveInvF(); TAB_RENDER.equipment(el); wireInv(el); }));
  $$('[data-cons]', el).forEach((b) => (b.onclick = () => { invF.cons = b.dataset.cons; saveInvF(); TAB_RENDER.equipment(el); wireInv(el); }));
  const inno = $('#addInnovation', el);
  if (inno) inno.onclick = () => { addInnovation(build, ch, db); saveBuild(); change(); toast(`Added ${ch.innovation.name}`, 'ok'); };
  const enc = $('#addEncumbered', el);
  if (enc && !readOnly) enc.onclick = () => { state.conditions.push({ slug: 'encumbered', value: 1 }); change(); toast('Added Encumbered'); };
  wireItems(el);
};

function wireItems(el) {
  wireItemFavs(el);
  if (readOnly) return;
  // Impulse armor: wear or dismiss it; Metal Carapace's rusty shield, made in a free hand or dropped.
  $$('[data-kinwear]', el).forEach((b) => (b.onclick = (e) => {
    e.stopPropagation();
    const f = b.dataset.kinwear, on = state.kineticArmor === f;
    state.kineticArmor = on ? null : f;
    if (state.kineticShield) { state.kineticShield = false; state.shieldRaised = false; }
    change();
    toast(on ? 'Impulse armor dismissed' : `Wearing ${ch.armor?.rec?.name || 'impulse armor'}`, 'ok');
  }));
  $$('[data-kinshield]', el).forEach((b) => (b.onclick = (e) => {
    e.stopPropagation();
    state.kineticShield = !state.kineticShield;
    if (state.shieldHp) delete state.shieldHp['kinetic:rusty-shield']; // a new one each time
    if (!state.kineticShield) state.shieldRaised = false;
    change();
  }));
  const find = (id) => build.inventory.find((x) => x.id === id);
  const commit = () => { saveBuild(); change(); };
  const held = ch.inventory.map((it) => ({ it, k: invKind(it.rec) })).filter((x) => x.k.slot === 'hands' && x.it.equipped);
  $$('[data-equip]', el).forEach((b) => (b.onclick = (e) => {
    e.stopPropagation();
    const it = find(b.dataset.equip); if (!it) return;
    const rec = db.get(it.ref), k = invKind(rec);
    if (k.slot === 'armor') for (const x of build.inventory) if (x !== it && db.get(x.ref)?.type === 'armor') x.equipped = false;
    if (rec.type === 'shield') for (const x of build.inventory) if (x !== it && db.get(x.ref)?.type === 'shield') x.equipped = false;
    it.equipped = true;
    // Worn magic items are invested when you put them on (up to 10).
    if (k.slot === 'worn' && (rec.traits || []).includes('invested') && build.inventory.filter((x) => x.invested).length < 10) it.invested = true;
    if (k.slot === 'hands' && held.reduce((a, x) => a + (x.k.hands || 1), 0) + (k.hands || 1) > 2) toast('Your hands are full: stow something to free them.');
    commit();
  }));
  $$('[data-stow]', el).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); const it = find(b.dataset.stow); if (!it) return; it.equipped = false; it.invested = false; commit(); }));
  $$('[data-invest]', el).forEach((b) => (b.onclick = (e) => {
    e.stopPropagation();
    const it = find(b.dataset.invest); if (!it) return;
    if (!it.invested && build.inventory.filter((x) => x.invested).length >= 10) { toast('You can invest at most 10 items.'); return; }
    it.invested = !it.invested; commit();
  }));
  $$('[data-wspell]', el).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); pickHeldSpell(b.dataset.wspell); }));
  $$('[data-wrepair]', el).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); const it = find(b.dataset.wrepair); if (it) { delete it.broken; commit(); } }));
  $$('[data-wcast]', el).forEach((b) => (b.onclick = (e) => {
    e.stopPropagation();
    const it = find(b.dataset.wcast); if (!it) return;
    state.wandUsed = state.wandUsed || {};
    if (state.wandUsed[it.id]) { delete state.wandUsed[it.id]; if (state.wandOver) delete state.wandOver[it.id]; }
    else { state.wandUsed[it.id] = true; toast(`${itemName({ ...it, rec: db.get(it.ref) })}: used for today`); }
    change();
  }));
  $$('[data-use]', el).forEach((b) => (b.onclick = async (e) => {
    e.stopPropagation();
    const it = find(b.dataset.use); if (!it) return;
    const rec = db.get(it.ref) || { name: 'Item' };
    const before = { qty: it.qty || 1, idx: build.inventory.indexOf(it), item: it };
    it.qty = (it.qty || 1) - 1;
    if (it.qty <= 0) build.inventory = build.inventory.filter((x) => x !== it);
    const used = await useConsumable(rec);
    const name = itemName({ ...it, rec });
    const left = it.qty > 0 ? it.qty + ' left' : 'used up';
    toast(`${name}: ${used.notes.length ? used.notes.join(', ') + ' · ' : ''}${left}`, used.notes.length ? 'ok' : 'info', {
      action: 'Undo', onAction: () => {
        it.qty = before.qty;
        if (!build.inventory.includes(it)) build.inventory.splice(Math.max(0, Math.min(before.idx, build.inventory.length)), 0, it);
        used.undo(); saveBuild(); change();
      },
    });
    commit();
  }));
}

// ------------------------------------------------------------------ inventory: everything the character owns, in one list
const LIST_KINDS = [
  { id: 'all', label: 'All' },
  { id: 'weapons', label: 'Weapons & shields' },
  { id: 'armor', label: 'Armor' },
  { id: 'worn', label: 'Worn items' },
  { id: 'cons', label: 'Consumables' },
  { id: 'gear', label: 'Gear' },
  { id: 'treasure', label: 'Treasure' },
];
const invL = Object.assign({ q: '', kind: 'all', sort: 'name' }, (() => { try { return JSON.parse(sessionStorage.getItem('pf2e.invList') || '{}'); } catch (e) { return {}; } })());
const saveInvL = () => { try { sessionStorage.setItem('pf2e.invList', JSON.stringify({ ...invL, q: '' })); } catch (e) { /* ignore */ } };
function listKind(rec, k) {
  if (k.group === 'cons') return 'cons';
  if (k.group === 'treasure') return 'treasure';
  if (k.slot === 'armor') return 'armor';
  if (rec.type === 'weapon' || rec.type === 'shield') return 'weapons';
  if (k.slot === 'worn') return 'worn';
  return 'gear';
}
TAB_RENDER.inventory = (el) => {
  const per = (r) => (r.per > 1 ? r.per : 1);
  const rows = ch.inventory.map((it) => {
    const k = invKind(it.rec);
    const where = it.in && invItem(it.in) ? 'In ' + hostName(it.in) : it.equipped ? (k.slot === 'armor' ? 'Armor' : k.slot === 'hands' ? 'Wielded' : it.invested ? 'Invested' : 'Worn') : 'Pack';
    return { it, k, kind: listKind(it.rec, k), where, bulk: (Number(it.rec.bulk) || 0) * (it.qty || 1) / per(it.rec), value: (it.rec.price || 0) * (it.qty || 1) / per(it.rec) };
  });
  const count = (id) => (id === 'all' ? rows.length : rows.filter((r) => r.kind === id).length);
  const draw = () => {
    const q = invL.q.trim().toLowerCase();
    let shown = rows.filter((r) => (invL.kind === 'all' || r.kind === invL.kind) && (!q || itemName(r.it).toLowerCase().includes(q)));
    const by = { name: (a, b) => itemName(a.it).localeCompare(itemName(b.it)), bulk: (a, b) => b.bulk - a.bulk, value: (a, b) => b.value - a.value, where: (a, b) => a.where.localeCompare(b.where) || itemName(a.it).localeCompare(itemName(b.it)) }[invL.sort];
    shown = shown.slice().sort(by);
    const tb = shown.reduce((a, r) => a + r.bulk, 0), tv = shown.reduce((a, r) => a + r.value, 0);
    $('.il-body', el).innerHTML = shown.map((r) => `<div class="il-row" data-row-show="${esc(rowRef(r.it))}" data-holder="${spellHolder(r.it.rec) && r.it.spell ? esc(r.it.id) : ''}" data-pstaffrow="${r.it.staff ? esc(r.it.id) : ''}" data-prelicrow="${isRelic(r.it) ? esc(r.it.id) : ''}">
        <div class="il-name">${invIcon(r.k.icon)}<span><b>${esc(itemName(r.it))}</b> ${runeBadges(r.it)}${runeKind(r.it.rec) ? ` <button type="button" class="linkish small no-print" data-runes="${esc(r.it.id)}">${runeKind(r.it.rec) === 'grade' ? (r.it.rec.grade ? 'Grade' : 'Upgrades') : 'Runes'}</button>` : ''}${spellHolder(r.it.rec) ? ` <button type="button" class="linkish small no-print ${r.it.spell ? '' : 'warn-text'}" data-wspell="${esc(r.it.id)}">${r.it.spell ? 'Change spell' : 'Choose spell'}</button>` : ''}${r.it.staff ? ` <button type="button" class="linkish small no-print" data-pstaff="${esc(r.it.id)}">Edit staff</button>` : ''}${isRelic(r.it) ? ` <button type="button" class="linkish small no-print" data-prelic="${esc(r.it.id)}">Edit relic</button>` : ''}<span class="il-lvl">${r.it.rec.level ? 'Level ' + r.it.rec.level : ''}</span></span>${itemFavBtn(r.it)}</div>
        <div class="il-qty">${readOnly ? `<span class="mono">${r.it.qty || 1}</span>` : `<button type="button" class="step" data-qdown="${esc(r.it.id)}" aria-label="One less ${esc(r.it.rec.name)}">${(r.it.qty || 1) > 1 ? '−' : '×'}</button><span class="mono">${r.it.qty || 1}</span><button type="button" class="step" data-qup="${esc(r.it.id)}" aria-label="One more ${esc(r.it.rec.name)}">+</button>`}</div>
        <div class="il-where"><span class="where-tag w-${r.where.toLowerCase()}">${r.where}</span></div>
        <div class="il-num">${r.bulk ? esc(formatBulk(Math.round(r.bulk * 10) / 10)) : '—'}</div>
        <div class="il-num">${r.value ? esc(formatPrice(r.value)) : '—'}</div>
      </div>`).join('') || '<p class="muted small" style="padding:10px">Nothing here.</p>';
    $('.il-foot', el).innerHTML = `<span>${shown.length} item${shown.length === 1 ? '' : 's'}</span><span>Bulk <b>${esc(formatBulk(Math.round(tb * 10) / 10))}</b></span><span>Value <b>${esc(formatPrice(tv))}</b></span><span>Money <b>${esc(formatMoney(build.money))}</b></span>`;
    wireInv(el);
    wireRunesShop(el);
    wireItemFavs(el);
    const find = (id) => build.inventory.find((x) => x.id === id);
    $$('[data-qup]', el).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); const it = find(b.dataset.qup); if (!it) return; it.qty = (it.qty || 1) + 1; saveBuild(); change(); }));
    $$('[data-wspell]', el).forEach((b) => (b.onclick = (e) => { e.stopPropagation(); pickHeldSpell(b.dataset.wspell); }));
    $$('[data-qdown]', el).forEach((b) => (b.onclick = async (e) => {
      e.stopPropagation();
      const it = find(b.dataset.qdown); if (!it) return;
      if ((it.qty || 1) <= 1) {
        if (!(await confirmBox(`Remove ${itemName({ ...it, rec: db.get(it.ref) || { name: 'this item' } })} from the inventory?`))) return;
        build.inventory = build.inventory.filter((x) => x !== it);
      } else it.qty -= 1;
      saveBuild(); change();
    }));
  };
  el.innerHTML = `
    <div class="il-tools">
      <input type="search" class="il-q" placeholder="Search items…" aria-label="Search items" value="${esc(invL.q)}">
      <label class="il-sort"><span class="sr-only">Sort by</span><select aria-label="Sort by">
        ${[['name', 'Name'], ['where', 'Where it is'], ['bulk', 'Bulk'], ['value', 'Value']].map(([v, l]) => `<option value="${v}" ${invL.sort === v ? 'selected' : ''}>Sort: ${l}</option>`).join('')}
      </select></label>
      ${readOnly ? '' : '<button type="button" class="btn small no-print" data-money>± Money</button><button type="button" class="btn small no-print" data-shop>Shop &amp; add items</button><button type="button" class="btn small no-print" data-pstaffnew>+ Personal staff</button>'}
    </div>
    <div class="inv-chips" role="group" aria-label="Kind of item">${LIST_KINDS.filter((t) => t.id === 'all' || count(t.id)).map((t) => `<button type="button" class="chip-btn ${invL.kind === t.id ? 'on' : ''}" data-lkind="${t.id}">${t.label} <span class="n">${count(t.id)}</span></button>`).join('')}</div>
    <div class="il-table">
      <div class="il-row il-head" aria-hidden="true"><div>Item</div><div class="il-qty">Qty</div><div>Where</div><div class="il-num">Bulk</div><div class="il-num">Value</div></div>
      <div class="il-body"></div>
      <div class="il-foot"></div>
    </div>`;
  const qi = $('.il-q', el);
  qi.oninput = () => { invL.q = qi.value; draw(); };
  $('.il-sort select', el).onchange = (e) => { invL.sort = e.target.value; saveInvL(); draw(); };
  $$('[data-lkind]', el).forEach((b) => (b.onclick = () => { invL.kind = b.dataset.lkind; saveInvL(); $$('[data-lkind]', el).forEach((x) => x.classList.toggle('on', x === b)); draw(); }));
  draw();
};

// Re-wires the shared bits (details on tap) after the inventory redraws itself.
function wireInv(el) {
  $$('.inv-item[data-row-show], .il-row[data-row-show]', el).forEach((r) => (r.onclick = (e) => {
    if (e.target.closest('button, a')) return;
    if (r.dataset.pstaffrow) { openStaffEditor(r.dataset.pstaffrow); return; }
    if (r.dataset.prelicrow) { openRelicView(r.dataset.prelicrow); return; }
    const it = r.dataset.holder && build.inventory.find((x) => x.id === r.dataset.holder);
    const h = it && spellHolder(db.get(it.ref));
    if (!h) { showRef(db, r.dataset.rowShow); return; }
    const rec = db.get(it.ref);
    showRef(db, r.dataset.rowShow, { extraHtml: `<p class="notice small">In your <a class="ref" data-ref="${esc(refOf(rec).slice(1))}">${esc(rec.name)}</a>: cast at <b>${ordinal(h.rank)} rank</b>, ${h.kind === 'scroll' ? 'once, then the scroll is used up' : 'once a day; casting again overcharges it'}.${(() => { const t = fontSpellText(db.get(r.dataset.rowShow), h.rank); return t ? ` For you: <b>${esc(t)}</b>.` : ''; })()} You use your own spell attack and DC, and the spell must be on your spell list.</p>` });
  }));
  if (readOnly) $$('.no-print', el).forEach((b) => b.remove());
}

// Level-based DCs (GM Core table) and rarity adjustments
const DC_BY_LEVEL = [14, 15, 16, 18, 19, 20, 22, 23, 24, 26, 27, 28, 30, 31, 32, 34, 35, 36, 38, 39, 40, 42, 44, 46, 48, 50];
const RARITY_DC = { common: 0, uncommon: 2, rare: 5, unique: 10 };
function craftSources() {
  const owned = ch.ownedSlugs;
  const src = [];
  if ((ch.ranks.skills.crafting || 0) < 1) return src;
  src.push({ label: 'Crafting (trained)', test: (r) => !(r.traits || []).some((t) => ['magical', 'alchemical', 'snare'].includes(t)) });
  if (owned.has('alchemical-crafting')) src.push({ label: 'Alchemical Crafting', test: (r) => (r.traits || []).includes('alchemical') });
  if (owned.has('magical-crafting')) src.push({ label: 'Magical Crafting', test: (r) => (r.traits || []).includes('magical') });
  if (owned.has('snare-crafting')) src.push({ label: 'Snare Crafting', test: (r) => (r.traits || []).includes('snare') });
  if (owned.has('junk-tinker')) src.push({ label: 'Junk Tinker (¼ price, shoddy)', test: (r) => r.level === 0 && ['weapon', 'armor', 'shield', 'equipment'].includes(r.type) });
  for (const c of ch.crafting) src.push({ label: c.label + (c.daily ? ' (daily)' : ''), test: (r) => test(c.filter, itemOptions(r, 'equipment')) });
  return src;
}
TAB_RENDER.crafting = (el) => {
  const formulas = (build.formulas || []).map((r) => db.get(r)).filter(Boolean);
  el.innerHTML = `<div class="grid2"><div><div class="row between"><h3 class="sub-head" style="margin:0">Crafting</h3><span>Crafting <b class="mono">${signed(ch.skills.crafting.total)}</b> ${rankBadge(ch.ranks.skills.crafting)}</span></div>
      ${hasAlchemy(ch) ? `<p class="small">Versatile vials, Advanced Alchemy and Quick Alchemy are on the <button type="button" class="linkish" data-goto="alchemy">Alchemy tab</button>.</p>` : ''}
      ${ch.crafting.filter((c) => !isAlchemyCraft(c)).map((c) => { const used = state.dailyUsed[c.slug] || 0; return `<div class="entry"><div class="grow"><b>${esc(c.label)}</b> <span class="muted small">${esc(c.source)}</span>${c.max != null ? `<div class="sub">${c.daily ? 'Daily items' : 'Uses'}: ${c.max - used} of ${c.max} left</div>` : ''}</div>
        ${c.max != null && !readOnly ? `<button type="button" class="btn small" data-daily="${esc(c.slug)}" data-max="${c.max}">Use one</button>` : ''}</div>`; }).join('')}
      <p class="small muted">${ch.ranks.skills.crafting ? '' : 'You need to be trained in Crafting to Craft items.'}</p>
      <button type="button" class="btn primary" id="craftList" ${ch.ranks.skills.crafting ? '' : 'disabled'}>What can I craft?</button></div>
    <div><h3 class="sub-head">Formula book</h3>${formulas.map((r) => `<div class="entry"><div class="grow"><span class="name" data-show="${esc(refOf(r))}">${esc(r.name)}</span><div class="sub">Level ${r.level} · ${esc(formatPrice(r.price, r))} · DC ${DC_BY_LEVEL[r.level] + (RARITY_DC[r.rarity] || 0)}</div></div>${readOnly ? '' : `<button type="button" class="icon-btn" data-rmformula="${esc(refOf(r))}" aria-label="Remove ${esc(r.name)} from your formula book" title="Remove from your formula book">✕</button>`}</div>`).join('') || '<p class="muted small">No formulas. Add them in the builder (Equipment step).</p>'}</div></div>`;
  $$('[data-rmformula]', el).forEach((b) => (b.onclick = () => {
    const r = db.get(b.dataset.rmformula), before = (build.formulas || []).slice();
    build.formulas = before.filter((x) => x !== b.dataset.rmformula);
    saveBuild(); render();
    toast(`${r ? r.name : 'Formula'} removed from your formula book.`, 'ok', { action: 'Undo', onAction: () => { build.formulas = before; saveBuild(); render(); } });
  }));
  $$('[data-daily]', el).forEach((b) => (b.onclick = () => {
    const s = b.dataset.daily;
    state.dailyUsed[s] = Math.min(Number(b.dataset.max), (state.dailyUsed[s] || 0) + 1);
    change();
  }));
  const cl = $('#craftList', el);
  if (cl) cl.onclick = openCraftList;
  $$('[data-goto]', el).forEach((b) => (b.onclick = () => { tab = b.dataset.goto; sessionStorage.setItem('pf2e.sheetTab', tab); render(); }));
};
// ------------------------------------------------------------------ alchemy
// Left: versatile vials and formulas (Quick Alchemy spends a vial). Right: Advanced Alchemy slots, picked at daily preparations.
const ALCH_FILTER = ['item:trait:alchemical', 'item:trait:consumable'];
// Rounds for black powder guns are one item per gun: only the ones for guns you carry are listed.
const myRounds = (r) => !/^rounds-/.test(r.slug) || ch.inventory.some((it) => it.rec && 'rounds-' + (it.rec.base || it.rec.slug) === r.slug);
const alchPool = (filter) => db.list('equipment').filter((r) => r.level <= ch.level && r.type !== 'treasure' && myRounds(r) && test(filter || ALCH_FILTER, itemOptions(r, 'equipment')));
/** What a formula book can hold: everything alchemical with Alchemical Crafting, else only what Quick Alchemy can make. */
const formulaPool = (quick) => (ch.ownedSlugs.has('alchemical-crafting') || !quick ? alchPool(quick ? [{ or: [{ and: ALCH_FILTER }, { and: quick.filter }] }] : null) : alchPool(quick.filter));
const bookFamilies = () => new Set((build.formulas || []).map((r) => db.get(r)).filter(Boolean).map((r) => formulaFamily(r.name)));
/** The formulas you know: your book, and the black powder (doses and rounds) that Munitions Crafter gives. */
const knownFamilies = () => {
  const s = bookFamilies();
  if (ch.ownedSlugs.has('munitions-crafter')) for (const r of db.list('equipment')) if (r.slug === 'black-powder-dose' || (/^rounds-/.test(r.slug) && myRounds(r))) s.add(formulaFamily(r.name));
  return s;
};
const ALCH_KINDS = [['bomb', 'Bombs'], ['ammo', 'Ammunition'], ['elixir', 'Elixirs'], ['mutagen', 'Mutagens'], ['poison', 'Poisons']];
const isKind = (r, t) => (t === 'ammo' ? r.type === 'ammo' || r.slug === 'black-powder-dose' : r.type !== 'ammo' && (r.traits || []).includes(t));
const alchKind = (r) => (ALCH_KINDS.find(([t]) => isKind(r, t)) || [null, 'Other'])[1];
const alchChips = () => [{ id: 'all', label: 'All' }, ...ALCH_KINDS.map(([t, label]) => ({ id: t, label, test: (it) => isKind(it.rec, t) })), { id: 'other', label: 'Other', test: (it) => alchKind(it.rec) === 'Other' }];

/** Mutagenist: using a mutagen gives Int + half your level temporary HP. Returns true when it did. */
// Using a consumable: its effect goes on (an effect it already gave is refreshed; a mutagen replaces the one you're under,
// as polymorph effects don't stack) and temporary HP is given; for healing, the message says what to roll. Returns the notes for the toast and
// an undo.
async function useConsumable(rec) {
  const snap = { effects: JSON.parse(JSON.stringify(state.effects)), hp: state.hp, temp: state.temp, dying: state.dying, wounded: state.wounded };
  const notes = [];
  if (rec.effect) {
    await db.load(['spell-effects', 'feat-effects', 'equipment-effects']);
    const eff = db.get(rec.effect);
    if (eff) {
      const poly = (rec.traits || []).includes('polymorph');
      const isMut = (e) => e.poly || /mutagen/.test(db.get(e.ref)?.slug || '');
      const replaced = state.effects.filter((e) => e.ref !== rec.effect && poly && isMut(e)).map((e) => effName(db.get(e.ref), e.ref));
      state.effects = state.effects.filter((e) => e.ref !== rec.effect && !(poly && isMut(e)));
      state.effects.push({ ref: rec.effect, origin: rec.slug, ...(rec.level ? { lvl: rec.level } : {}), ...(poly ? { poly: true } : {}) });
      const en = effName(eff, rec.effect);
      notes.push(`${rec.name.toLowerCase().startsWith(en.toLowerCase()) ? 'effect' : en} on${replaced.length ? `, replacing ${replaced.join(', ')}` : ''}`);
      mutagenTemp(rec.effect);
    }
  }
  // Healing isn't rolled for you: the message says what to roll, to add with Heal.
  if (rec.heal) notes.push(`roll ${rec.heal} healing and add it with Heal`);
  if (rec.tempHp && rec.tempHp > state.temp) { state.temp = rec.tempHp; notes.push(`${rec.tempHp} temporary HP`); }
  return { notes, undo: () => Object.assign(state, snap) };
}
function mutagenTemp(ref) {
  const rec = db.get(ref);
  if (!rec || !/mutagen/.test(rec.slug) || !ch.ownedSlugs.has('mutagenist')) return false;
  const t = Math.max(0, ch.attrs.int) + Math.floor(ch.level / 2);
  if (t <= state.temp) return false;
  state.temp = t;
  toast(`Mutagenist: ${t} temporary HP for 1 minute`, 'ok');
  return true;
}
/** Rules from the research field and alchemist feats that change how vials and items work, as short lines. */
function alchemyLines(vialStrike) {
  const has = (s) => ch.ownedSlugs.has(s);
  const L = ch.level, int = Math.max(0, ch.attrs.int);
  const il = ch.resources?.versatileVials?.itemLevel || 1;
  const dice = `${il >= 18 ? 4 : il >= 12 ? 3 : il >= 4 ? 2 : 1}d6`;
  const vials = [], other = [];
  if (has('bomber')) {
    vials.push('<b>Field vials:</b> a vial Strike can deal cold, electricity or fire instead of acid (switch above Strikes).');
    if (has('advanced-vials-bomber')) vials.push('<b>Advanced vials:</b> each vial can count as adamantine, cold iron or dawnsilver (or a precious material you wear or wield).');
    other.push('<b>Bomber:</b> splash can hit only your primary target.' + (has('greater-field-discovery-bomber') ? ` Splash can reach ${has('expanded-splash') ? 15 : 10} feet (Greater Field Discovery).` : ''));
  }
  if (has('chirurgeon')) {
    vials.push(`<b>Field vials:</b> a vial heals ${dice} HP (its damage): drink it, or throw it at a willing creature within 20 feet as an Interact action. It has the coagulant and healing traits.${has('advanced-vials-chirurgeon') ? ' Coagulant doesn’t apply to a creature at half its HP or less (Advanced Vials).' : ''}`);
    if (has('soothing-vials')) vials.push('<b>Soothing Vials:</b> a creature under a mental effect healed by a vial can attempt a new Will save (+1 item) to end one.');
    other.push(`<b>Chirurgeon:</b> your Crafting counts as Medicine for prerequisites and checks (Medicine ${signed(ch.skills.medicine.total)}).`);
    if (has('field-discovery-chirurgeon')) other.push(`<b>Field Discovery:</b> healing elixirs you made also give ${int} temporary HP for 1 minute.`);
    if (has('greater-field-discovery-chirurgeon')) other.push('<b>Greater Field Discovery:</b> elixirs of life you make with Quick Alchemy heal the maximum.');
  }
  if (has('mutagenist')) {
    vials.push(`<b>Field vials:</b> drink one to suppress one mutagen drawback for 1 minute.${has('advanced-vials-mutagenist') ? ` You also gain resistance ${Math.floor(L / 2)} to physical damage for that minute (Advanced Vials).` : ''}`);
    other.push(`<b>Mutagenist:</b> using a mutagen gives you ${int + Math.floor(L / 2)} temporary HP for 1 minute (added when you add a mutagen effect here); not again for 1 minute.`);
    if (has('field-discovery-mutagenist')) other.push('<b>Field Discovery:</b> while under a mutagen, you can end it to reroll a Fortitude save (fortune).');
    if (has('greater-field-discovery-mutagenist')) other.push('<b>Greater Field Discovery:</b> two mutagens at once, with both drawbacks.');
  }
  if (has('toxicologist')) {
    vials.push(`<b>Field vials:</b> your vials deal poison. Apply one to a weapon or ammunition as an injury poison: the first hit this turn deals +${dice} poison${has('advanced-vials-toxicologist') && vialStrike ? ` and ${vialStrike.splash} persistent poison (Advanced Vials)` : ''}.`);
    other.push('<b>Toxicologist:</b> Activate an injury poison as one action when applying it to a weapon you hold. Your infused poisons hit creatures immune to poison, as acid.');
    if (has('greater-field-discovery-toxicologist')) other.push('<b>Greater Field Discovery:</b> a failed initial save against your infused injury poison sprays it onto an adjacent creature.');
  }
  // Powerful Alchemy (alchemists) or Alchemical Power (Alchemist Dedication): infused items can use the alchemist class DC.
  const alchDC = has('powerful-alchemy') && ch.class?.slug === 'alchemist' ? ch.classDC
    : has('alchemical-power') ? (ch.otherClassDCs || []).find((o) => o.slug === 'alchemist') : null;
  if (alchDC) other.push(`<b>${has('powerful-alchemy') ? 'Powerful Alchemy' : 'Alchemical Power'}:</b> infused items you make that allow a saving throw can use your class DC <b>${alchDC.total}</b>.`);
  if (has('abundant-vials')) other.push('<b>Abundant Vials:</b> you’re quickened; the extra action can only be Quick Alchemy to make one quick vial.');
  if (has('extend-elixir')) other.push(`<b>Extend Elixir:</b> your infused elixirs of 1 minute or more last twice as long on you${has('eternal-elixir') ? `; Eternal Elixir makes one of level ${Math.floor(L / 2)} or lower last indefinitely` : ''}.`);
  if (has('munitions-crafter')) other.push('<b>Munitions Crafter:</b> bombs, alchemical ammunition and black powder only. Ammunition and black powder doses come 4 to a slot. The feat gives four 1st-level ammunition or bomb formulas, on top of black powder and the four from Alchemical Crafting.');
  if (has('munitions-machinist')) other.push('<b>Munitions Machinist:</b> Quick Alchemy makes only bombs and alchemical ammunition; making ammunition also counts as 1 action toward activating it.');
  if (has('precious-munitions')) other.push(`<b>Precious Munitions:</b> instead of an item, one slot can be one piece of ${L >= 15 ? 'high' : 'standard'}-grade adamantine, cold iron or silver ammunition (leave that slot empty and keep track of it yourself).`);
  const quickN = has('alchemical-alacrity') ? 3 : has('double-brew') ? 2 : 1;
  const additives = ch.items.filter((i) => i.pack === 'feats' && (i.rec.traits || []).some((t) => /^additive/.test(t))).map((i) => i.rec)
    .filter((r, i, a) => a.findIndex((x) => x.slug === r.slug) === i).sort((a, b) => a.name.localeCompare(b.name));
  return { vials, other, quickN, additives };
}
TAB_RENDER.alchemy = (el) => {
  const info = alchemyInfo(ch, state);
  const v = info.vials;
  const fams = knownFamilies(), booked = bookFamilies();
  const best = new Map();
  for (const r of formulaPool(info.quick)) { const f = formulaFamily(r.name); if (!fams.has(f)) continue; const b = best.get(f); if (!b || r.level > b.level) best.set(f, r); }
  const rows = [...best.values()].sort((a, b) => a.name.localeCompare(b.name));
  const canQuick = !!(info.quick && v && !readOnly);
  const quickOk = (r) => canQuick && test(info.quick.filter, itemOptions(r, 'equipment'));
  const vialStrike = ch.strikes.find((x) => x.rec.slug === 'versatile-vial');
  const gather = ch.ownedSlugs.has('alchemical-expertise') ? 3 : 2; // Alchemical Expertise: three vials per 10 minutes
  const lines = alchemyLines(vialStrike);
  el.innerHTML = `<div class="alch-grid">
    <section class="alch-col">
      ${v ? `<div class="alch-card">
        <div class="row between"><h3 class="sub-head">${esc(v.label)}</h3><span class="vial-num"><b>${v.left}</b> / ${v.max}</span></div>
        <div class="vial-pips" role="group" aria-label="${esc(v.label)}">${Array.from({ length: v.max }, (_, i) => `<button type="button" class="vial ${i < v.left ? 'on' : ''}" data-vial="${i}" aria-label="Vial ${i + 1}: ${i < v.left ? 'ready' : 'used'}" ${readOnly ? 'disabled' : ''}></button>`).join('')}</div>
        ${readOnly ? '' : `<div class="row alch-btns"><button type="button" class="btn small" data-vuse ${v.left ? '' : 'disabled'}>Use a vial</button><button type="button" class="btn small" data-vgain ${v.left < v.max ? '' : 'disabled'} title="Every 10 minutes in exploration mode you get ${gather} vials back">+${gather} · 10 min exploring</button></div>`}
        ${vialStrike ? `<p class="small muted alch-note">As a bomb: <b class="mono">${signed(vialStrike.attack)}</b> to hit · ${esc(vialStrike.damage)} · ${vialStrike.splash} splash${vialStrike.range ? ` · ${vialStrike.range} ft` : ''} (also in Strikes). They refill at Rest.</p>` : ''}
        ${lines.vials.length ? `<ul class="alch-rules">${lines.vials.map((x) => `<li>${x}</li>`).join('')}</ul>` : ''}
      </div>` : ''}
      ${lines.other.length || lines.additives.length ? `<div class="alch-card"><h3 class="sub-head">Your field and feats</h3>
        ${lines.other.length ? `<ul class="alch-rules">${lines.other.map((x) => `<li>${x}</li>`).join('')}</ul>` : ''}
        ${lines.additives.length ? `<p class="small muted alch-note">Additives: add one to a consumable you make with Quick Alchemy (one per item, once a round; not quick vials).</p><div class="act-mods">${lines.additives.map((r) => `<a class="ref chip-btn" data-show="${esc(refOf(r))}">${esc(r.name)}</a>`).join('')}</div>` : ''}
      </div>` : ''}
      <div class="alch-card">
        <div class="row between"><h3 class="sub-head">Formulas <span class="muted">${rows.length}</span></h3>${readOnly ? '' : '<button type="button" class="btn small" data-addformula>+ Add formula</button>'}</div>
        ${canQuick ? `<p class="small muted alch-note">Quick Alchemy: spend a vial to make one now; it lasts until the start of your next turn${ch.ownedSlugs.has('enduring-alchemy') ? ' (tools and elixirs: the end of your next turn, Enduring Alchemy)' : ''}.${lines.quickN > 1 ? ` You can make up to ${lines.quickN} at once (one vial each).` : ''}</p>` : ''}
        ${rows.length > 6 ? '<input type="search" class="alch-search" placeholder="Search formulas…" aria-label="Search formulas">' : ''}
        <div class="alch-list">${rows.map((r) => `<div class="alch-row" data-n="${esc(r.name.toLowerCase())}"><button type="button" class="alch-name" data-show="${esc(refOf(r))}">${esc(r.name)}</button><span class="muted small">Lv ${r.level}</span>${quickOk(r) ? `<button type="button" class="btn small" data-quick="${esc(refOf(r))}" ${v.left ? '' : 'disabled'}>Quick</button>` : ''}${readOnly || !booked.has(formulaFamily(r.name)) ? '' : `<button type="button" class="icon-btn alch-rm" data-rmfam="${esc(formulaFamily(r.name))}" aria-label="Remove ${esc(formulaFamily(r.name))} from your formula book" title="Remove from your formula book">✕</button>`}</div>`).join('')
          || `<p class="muted small">No alchemical formulas yet.${readOnly ? '' : ' Add the ones in your formula book; one formula covers every level of an item.'}</p>`}</div>
      </div>
    </section>
    <section class="alch-col">
      ${info.preps.map((p) => `<div class="alch-card">
        <div class="row between"><h3 class="sub-head">${esc(p.label)}</h3><span class="small"><b>${p.left}</b> of ${p.max} left</span></div>
        <p class="small muted alch-note">Up to ${p.max} items from your formulas, made each morning. Rest makes the same picks ready again.</p>
        <div class="pslots">${p.slots.map((x, i) => { const r = x && db.get(x.ref); return r
          ? `<div class="pslot ${slotLeft(x) ? '' : 'used'}"><button type="button" class="alch-name" data-show="${esc(x.ref)}">${esc(r.name)}</button><span class="muted small">${x.n > 1 ? `<b>${slotLeft(x)}</b>/${x.n}` : `Lv ${r.level}`}</span>${readOnly ? '' : `${x.n > 1 && x.used && slotLeft(x) ? `<button type="button" class="icon-btn" data-pback="${i}" data-ps="${esc(p.slug)}" aria-label="Put one ${esc(r.name)} back" title="Put one back">↺</button>` : ''}<button type="button" class="btn small ${slotLeft(x) ? 'primary' : ''}" data-puse="${i}" data-ps="${esc(p.slug)}">${!slotLeft(x) ? 'Undo' : x.n > 1 ? 'Use 1' : 'Use'}</button><button type="button" class="icon-btn" data-pedit="${i}" data-ps="${esc(p.slug)}" aria-label="Change ${esc(r.name)}">✎</button>`}</div>`
          : `<button type="button" class="pslot empty" data-pfill="${i}" data-ps="${esc(p.slug)}" ${readOnly ? 'disabled' : ''}>+ Choose an item</button>`; }).join('')}</div>
        ${readOnly ? '' : `<div class="row alch-btns">${p.filled < p.max ? `<button type="button" class="btn primary" data-pfill="-1" data-ps="${esc(p.slug)}">Fill ${p.max - p.filled} empty slot${p.max - p.filled > 1 ? 's' : ''}</button>` : ''}${p.filled ? `<button type="button" class="btn ghost small" data-pclear="${esc(p.slug)}">Clear all</button>` : ''}</div>`}
      </div>`).join('') || `<div class="alch-card"><h3 class="sub-head">Daily preparations</h3><p class="muted small">Advanced Alchemy comes with the alchemist class, or the Advanced Alchemy archetype feat. Until then, make items with Quick Alchemy.</p></div>`}
    </section></div>`;
  if (readOnly) return;
  const al = state.alchemy;
  const setLeft = (n) => { al.vialsUsed = v.max - Math.max(0, Math.min(v.max, n)); change(); };
  $$('[data-vial]', el).forEach((b) => (b.onclick = () => { const i = Number(b.dataset.vial); setLeft(i < v.left ? i : i + 1); }));
  const vu = $('[data-vuse]', el); if (vu) vu.onclick = () => setLeft(v.left - 1);
  const vg = $('[data-vgain]', el); if (vg) vg.onclick = () => setLeft(v.left + gather);
  $$('[data-quick]', el).forEach((b) => (b.onclick = () => { const r = db.get(b.dataset.quick); setLeft(v.left - 1); toast(`Quick Alchemy: ${r ? r.name : 'item'} made (1 vial). It lasts until the start of your next turn.`, 'ok'); }));
  const search = $('.alch-search', el);
  if (search) search.oninput = () => { const q = search.value.trim().toLowerCase(); $$('.alch-row', el).forEach((r) => (r.hidden = !!q && !r.dataset.n.includes(q))); };
  const slotsOf = (slug) => { const p = info.preps.find((x) => x.slug === slug); const arr = (al.prep[slug] = Array.isArray(al.prep[slug]) ? al.prep[slug] : []); arr.length = Math.max(arr.length, p.max); return { p, arr }; };
  $$('[data-puse]', el).forEach((b) => (b.onclick = () => { const { arr } = slotsOf(b.dataset.ps); const x = arr[Number(b.dataset.puse)]; if (!x) return; if (x.n > 1) x.used = slotLeft(x) ? x.n - slotLeft(x) + 1 : x.n - 1; else x.used = !x.used; change(); }));
  $$('[data-pback]', el).forEach((b) => (b.onclick = () => { const { arr } = slotsOf(b.dataset.ps); const x = arr[Number(b.dataset.pback)]; if (x) { x.used = Math.max(0, x.n - slotLeft(x) - 1); change(); } }));
  $$('[data-pedit]', el).forEach((b) => (b.onclick = () => pickAlchemy(b.dataset.ps, Number(b.dataset.pedit), false)));
  $$('[data-pfill]', el).forEach((b) => (b.onclick = () => pickAlchemy(b.dataset.ps, Number(b.dataset.pfill), true)));
  $$('[data-pclear]', el).forEach((b) => (b.onclick = async () => { if (!(await confirmBox('Empty every slot?'))) return; al.prep[b.dataset.ps] = []; change(); }));
  const af = $('[data-addformula]', el); if (af) af.onclick = addFormula;
  $$('[data-rmfam]', el).forEach((b) => (b.onclick = () => removeFormula(b.dataset.rmfam)));
};
/** Takes a formula out of the formula book: every level of it (one formula covers them all). Undo puts it back. */
function removeFormula(fam) {
  const before = (build.formulas || []).slice();
  build.formulas = before.filter((x) => { const r = db.get(x); return !r || formulaFamily(r.name) !== fam; });
  saveBuild(); render();
  toast(`${fam} removed from your formula book.`, 'ok', { action: 'Undo', onAction: () => { build.formulas = before; saveBuild(); render(); } });
}
const fact = (k, v) => (v ? `<div class="fact"><div class="k">${esc(k)}</div><div class="v">${v}</div></div>` : '');
/** Read before adding: what the item does, its levels (the formula covers each one up to yours), price and Craft DC. */
function formulaDetail(it) {
  const fam = formulaFamily(it.rec.name);
  const levels = db.list('equipment').filter((r) => formulaFamily(r.name) === fam && r.type !== 'treasure').sort((a, b) => a.level - b.level);
  const lv = levels.map((r) => `<span class="${r.level > ch.level ? 'muted' : ''}">${esc(r.name.replace(fam, '').replace(/^\s*\(|\)\s*$/g, '').trim() || 'base')} ${r.level}</span>`).join(' · ');
  return `<h3>${esc(fam)}</h3><div class="facts">${fact('Kind', esc(it.meta || 'Alchemical'))}${fact('Price', esc(formatPrice(it.rec.price, it.rec)))}${fact('Craft DC', String(DC_BY_LEVEL[it.rec.level] + (RARITY_DC[it.rec.rarity] || 0)))}${it.rec.rarity && it.rec.rarity !== 'common' ? fact('Rarity', esc(titleCase(it.rec.rarity))) : ''}</div>
    ${levels.length > 1 ? `<p class="small" style="margin:8px 0 0"><b>Levels:</b> ${lv}</p><p class="small muted" style="margin:2px 0 0">The formula covers each level up to yours (greyed ones once you reach them). The text below is the lowest one.</p>` : ''}`;
}

/** Pick items for Advanced Alchemy slots. fill: keep going into the next empty slot until they are all full. */
function pickAlchemy(slug, start, fill) {
  const info = alchemyInfo(ch, state);
  const p = info.preps.find((x) => x.slug === slug); if (!p) return;
  const al = state.alchemy;
  const arr = (al.prep[slug] = Array.isArray(al.prep[slug]) ? al.prep[slug] : []);
  const empties = () => { const out = []; for (let i = 0; i < p.max; i++) if (!(arr[i] && arr[i].ref)) out.push(i); return out; };
  let at = start >= 0 ? start : empties()[0];
  if (at == null) return;
  const fams = knownFamilies();
  const items = alchPool(p.filter).filter((r) => fams.has(formulaFamily(r.name)) || r.rarity === 'common')
    .map((r) => ({ key: refOf(r), name: r.name, level: r.level, rarity: r.rarity, rec: r, group: fams.has(formulaFamily(r.name)) ? 'Your formulas' : 'Not in your formula book (picking one adds it)', meta: alchKind(r) }))
    .sort((a, b) => (a.group === b.group ? formulaFamily(a.name).localeCompare(formulaFamily(b.name)) || a.level - b.level : a.group === 'Your formulas' ? -1 : 1));
  const sub = () => (fill ? `${empties().length} empty slot${empties().length === 1 ? '' : 's'} left` : `Slot ${at + 1} of ${p.max}`);
  openDrawer({
    title: p.label, subtitle: sub(), items, chips: alchChips(), instant: true, db, placeholder: 'Search items…', selected: fill ? null : arr[at]?.ref,
    onPick: (it) => {
      const n = (p.batch || []).filter((b) => test(b.filter, itemOptions(it.rec, 'equipment'))).reduce((a, b) => Math.max(a, b.n), 1);
      arr[at] = { ref: it.key, used: false, ...(n > 1 ? { n } : {}) };
      if (!fams.has(formulaFamily(it.name))) { build.formulas = [...(build.formulas || []), it.key]; fams.add(formulaFamily(it.name)); saveBuild(); }
      change();
      if (!fill) return true;
      const next = empties();
      if (!next.length) { toast(`${p.label}: all ${p.max} slots filled.`, 'ok'); return true; }
      at = next[0];
      const d = [...document.querySelectorAll('.drawer')].pop(); const sl = d && d.querySelector('.dr-sub'); if (sl) sl.textContent = sub();
      return false;
    },
  });
}

function addFormula() {
  const fams = knownFamilies();
  const seen = new Map();
  for (const r of formulaPool(alchemyInfo(ch, state).quick)) {
    const f = formulaFamily(r.name); if (fams.has(f)) continue;
    const b = seen.get(f); if (!b || r.level < b.level) seen.set(f, r);
  }
  const items = [...seen.values()].map((r) => ({ key: refOf(r), name: formulaFamily(r.name), level: r.level, rarity: r.rarity, rec: r, group: r.rarity === 'common' ? 'Common' : 'Uncommon and rare', meta: alchKind(r) }))
    .sort((a, b) => (a.group === b.group ? a.name.localeCompare(b.name) : a.group === 'Common' ? -1 : 1));
  let added = 0;
  openDrawer({
    title: 'Add formulas', subtitle: 'Tap one to read what it does, then add it. The list stays open for more.', items, chips: alchChips(), db, placeholder: 'Search formulas…',
    detail: formulaDetail, textRef: (it) => it.key, pickLabel: () => 'Add to formula book', canPick: (it) => !it.disabled,
    onPick: (it) => {
      build.formulas = [...(build.formulas || []), it.key]; added++;
      saveBuild(); render();
      it.disabled = true; it.badge = ' <span class="badge ok-badge">added</span>';
      const d = [...document.querySelectorAll('.drawer')].pop();
      const sl = d && d.querySelector('.dr-sub'); if (sl) sl.textContent = `${added} added. Pick more, or close the list when you're done.`;
      const row = d && [...d.querySelectorAll('.dr-item')].find((x) => x.dataset.key === it.key);
      if (row) { row.classList.add('disabled'); const t = row.querySelector('.t'); if (t) t.insertAdjacentHTML('afterend', it.badge); }
      const take = d && d.querySelector('.dr-take .take');
      if (take) { take.disabled = true; take.textContent = '✓ In your formula book'; }
      return false;
    },
  });
}

function openCraftList() {
  const m = modal('What can I craft?', { wide: true });
  const srcs = craftSources();
  const known = new Set(build.formulas || []);
  const rows = [];
  for (const r of db.list('equipment')) {
    if (r.level > ch.level || !r.price || r.type === 'treasure' || (r.traits || []).includes('precious')) continue;
    const by = srcs.filter((s) => s.test(r)).map((s) => s.label);
    if (!by.length) continue;
    rows.push({ r, by, dc: DC_BY_LEVEL[Math.min(25, r.level)] + (RARITY_DC[r.rarity] || 0), formula: known.has(refOf(r)) });
  }
  const crafting = ch.ranks.skills.crafting;
  m.body.innerHTML = `<p class="small muted">Items up to your level that your Crafting training and feats let you make. You need the formula and half the price in materials; level 9+ items need master Crafting and level 16+ need legendary.</p>
    <div class="filters"><input type="search" placeholder="Search…" aria-label="Search items"><label class="check small"><input type="checkbox" class="onlyF"> Only formulas I know</label></div>
    <div style="overflow-x:auto"><table class="stat-table"><thead><tr><th>Item</th><th>Lvl</th><th>DC</th><th>Price</th><th>Materials</th><th>Allowed by</th></tr></thead><tbody></tbody></table></div>`;
  const tb = $('tbody', m.body), q = $('input[type=search]', m.body), only = $('.onlyF', m.body);
  const draw = () => {
    const s = q.value.trim().toLowerCase();
    const list = rows.filter((x) => (!s || x.r.name.toLowerCase().includes(s)) && (!only.checked || x.formula)).sort((a, b) => b.formula - a.formula || a.r.level - b.r.level || a.r.name.localeCompare(b.r.name)).slice(0, 400);
    tb.innerHTML = list.map((x) => {
      const needRank = x.r.level >= 16 ? 4 : x.r.level >= 9 ? 3 : 1;
      return `<tr><td><a class="ref" data-ref="equipment/${esc(x.r.slug)}">${esc(x.r.name)}</a>${x.formula ? ' <span class="badge accent">formula</span>' : ''}${crafting < needRank ? ` <span class="bad tiny">needs ${RANKS[needRank].toLowerCase()}</span>` : ''}</td><td class="mono">${x.r.level}</td><td class="mono">${x.dc}</td><td>${esc(formatPrice(x.r.price, x.r))}</td><td>${esc(formatPrice(Math.ceil(x.r.price / 2), x.r))}</td><td class="small">${esc(x.by.join(', '))}</td></tr>`;
    }).join('') || '<tr><td colspan="6" class="muted">Nothing matches.</td></tr>';
    wireRefs(db, tb);
  };
  q.oninput = draw; only.onchange = draw; draw();
}

TAB_RENDER.companions = (el) => {
  renderCompanions(el, { db, build, state, ch, readOnly, saveBuild, saveState, rerender: () => render() });
};

// ------------------------------------------------------------------ favorites: starred actions, items and feats in one place
const FAV_TABS = [{ id: 'actions', label: 'Actions' }, { id: 'items', label: 'Items' }, { id: 'feats', label: 'Feats' }];
let favTab = (() => { try { return sessionStorage.getItem('pf2e.favTab') || 'actions'; } catch (e) { return 'actions'; } })();
TAB_RENDER.favorites = (el) => {
  // Starred actions from every action list, once each, under their usual headings.
  const groups = actionGroups(), seen = new Set(), acts = [];
  for (const k of ['basic', 'skill', 'special']) for (const x of groups[k]) { const r = refOf(x.rec); if (state.favActions.includes(r) && !seen.has(r)) { seen.add(r); acts.push(x); } }
  const items = ch.inventory.filter(itemFavOn).map((it) => ({ it, k: invKind(it.rec) }));
  const feats = readOnly ? [] : ch.feats.filter((f) => isFavFeat(f.rec.slug)).sort(featBySlot);
  const n = { actions: acts.length, items: items.length, feats: feats.length };
  if (!FAV_TABS.some((t) => t.id === favTab)) favTab = 'actions';
  el.innerHTML = `<div class="act-seg fav-seg" role="tablist" aria-label="Kinds of favorites">${FAV_TABS.map((t) => `<button type="button" role="tab" data-favtab="${t.id}" aria-selected="${favTab === t.id}">${t.label} <span class="n">${n[t.id]}</span></button>`).join('')}</div>
    <div class="fav-body"></div>`;
  const body = $('.fav-body', el);
  const empty = (t) => `<p class="muted small fav-empty">${t}</p>`;
  const draw = () => {
    $$('[data-favtab]', el).forEach((b) => b.setAttribute('aria-selected', String(favTab === b.dataset.favtab)));
    if (favTab === 'actions') {
      body.innerHTML = acts.length ? `<div class="act-list">${actListHtml(acts, 'fav')}</div>`
        : empty('No favorite actions yet. In the Actions tab, tap ☆ in the corner of an action to keep it here.');
      wireActList(body, () => TAB_RENDER.favorites(el));
    } else if (favTab === 'items') {
      body.innerHTML = items.length ? `<div class="fav-items">${items.map(itemRow).join('')}</div>`
        : empty('No favorite items yet. Tap ☆ next to an item in the Equipment or Inventory tab to keep it here, with its Use, Cast or Wield button.');
      wireItems(body);
      wireRunesShop(body);
      wireInv(body);
    } else {
      body.innerHTML = feats.length ? feats.map(featEntry).join('')
        : empty(readOnly ? 'Favorite feats are kept in each player’s own account.' : 'No favorite feats on this character yet. Tap ☆ next to a feat in the Feats tab or the feat picker. Favorite feats follow you to all your characters.');
      wireFeatFavs(body);
      wireShow(body);
    }
  };
  $$('[data-favtab]', el).forEach((b) => (b.onclick = () => { favTab = b.dataset.favtab; try { sessionStorage.setItem('pf2e.favTab', favTab); } catch (e) { /* ignore */ } draw(); }));
  draw();
};
TAB_RENDER.notes = (el) => {
  el.innerHTML = `<h3 class="sub-head">Session notes</h3><textarea id="notesArea" ${readOnly ? 'readonly' : ''} placeholder="Loot, NPCs, quests…" aria-label="Session notes">${esc(state.notes || '')}</textarea>
    ${build.details?.notes ? `<h3 class="sub-head">Character notes</h3><p style="white-space:pre-wrap;color:var(--ink2)">${esc(build.details.notes)}</p>` : ''}`;
  const t = $('#notesArea', el);
  t.oninput = () => { state.notes = t.value; saveState(); };
};

// ------------------------------------------------------------------ events
// Names that open their rules text, and links inside text. Also run on a part that redraws itself (spell sub-tabs).
function wireShow(root) {
  $$('[data-show]', root).forEach((e) => (e.onclick = (ev) => { ev.preventDefault(); ev.stopPropagation(); showRef(db, e.dataset.show, { extras: actionExtras }); }));
  wireRefs(db, root);
  wireSpend(root);
  if (readOnly && root !== main) $$('.no-print', root).forEach((b) => b.remove());
}
function wire() {
  wireShow(main);
  $$('[role=tab][data-tab]', main).forEach((b) => (b.onclick = () => {
    // On phones the tab bar sticks to the top; switching tabs from down the page starts the new tab at its top.
    const head = b.closest('.tab-head'), stuck = window.scrollY > 0 && head.getBoundingClientRect().top <= 1;
    tab = b.dataset.tab; sessionStorage.setItem('pf2e.sheetTab', tab); render();
    const col = stuck && $('.sheet-cols > .col-main');
    if (col) window.scrollTo(0, col.getBoundingClientRect().top + window.scrollY);
  }));
  $$('[data-bd]', main).forEach((p) => (p.onclick = () => {
    const k = p.dataset.bd;
    const base = (st) => st.total - (st.mods || []).reduce((a, m) => a + m.value, 0);
    if (k === 'ac' || k === 'perception') statModal(k);
    else if (k === 'classdc') {
      const bm = breakdown('Class DC', { label: `10 + ${ATTR_NAMES[ch.classDC.attr]} + ${RANKS[ch.classDC.rank].toLowerCase()}`, value: ch.classDC.total }, { total: ch.classDC.total, mods: [] });
      // Archetypes' class DCs (Fighter Dedication, Rogue Dedication…).
      const others = ch.otherClassDCs || [];
      const mb = bm && bm.body;
      if (others.length && mb) mb.insertAdjacentHTML('beforeend', `<h4 style="margin-top:14px">From archetypes</h4><table class="stat-table">${others.map((o) => `<tr><td>${esc(o.name)} class DC <span class="muted small">${esc(ATTR_NAMES[o.attr])} + ${esc(RANKS[o.rank].toLowerCase())}</span></td><td class="mod">${o.total}</td></tr>`).join('')}</table>`);
      if (mb) {
        const tl = { log: 'classDC', what: (ch.class?.name || '') + ' class DC', attr: ATTR_NAMES[ch.classDC.attr], attrVal: ch.attrs[ch.classDC.attr], base: 10, rank: ch.classDC.rank, total: ch.classDC.total, isDC: true };
        const box = document.createElement('div'); mb.appendChild(box);
        const draw = () => { box.innerHTML = `<div class="stat-foot">${tlButton()}</div>${tlOpen ? tlPanel(tl) : ''}`; wireTl(box, draw); };
        draw();
      }
    }
    else if (k === 'spelldc' || k === 'spellatk') {
      const e = mainEntry();
      const m = modal(e.label);
      m.body.innerHTML = `<p>${esc(titleCase(e.trad || ''))} ${esc(e.type)} spellcasting with ${esc(attrLabel(e.attr))}, ${RANKS[e.rank].toLowerCase()} proficiency.</p>
        <table class="stat-table"><tr><td>Spell attack</td><td class="mod">${signed(e.attack)}</td></tr><tr><td>Spell DC</td><td class="mod">${e.dc}</td></tr></table>
        ${ch.spellcasting.entries.length > 1 ? `<h4 style="margin-top:12px">Other spellcasting</h4><table class="stat-table">${ch.spellcasting.entries.filter((x) => x !== e).map((x) => `<tr><td>${esc(x.label)}</td><td class="mod">${signed(x.attack)}</td><td class="mod">${x.dc}</td></tr>`).join('')}</table>` : ''}`;
      if (e.rank === ch.ranks?.spellcasting && ATTR_NAMES[e.attr]) {
        const isDc = k === 'spelldc';
        const tl = { log: 'spellcasting', what: 'spellcasting', attr: ATTR_NAMES[e.attr], attrVal: ch.attrs[e.attr], base: isDc ? 10 : 0, rank: e.rank, total: isDc ? e.dc : e.attack, isDC: isDc, mathTitle: isDc ? 'Spell DC' : 'Spell attack' };
        const box = document.createElement('div'); m.body.appendChild(box);
        const draw = () => { box.innerHTML = `<div class="stat-foot">${tlButton()}</div>${tlOpen ? tlPanel(tl) : ''}`; wireTl(box, draw); };
        draw();
      }
    } else statModal(k);
  }));
  $$('[data-skill]', main).forEach((row) => {
    const open = () => {
      const s = row.dataset.skill, st = ch.skills[s];
      statModal(s);
    };
    row.onclick = open;
    row.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } };
  });
  $$('[data-lore]', main).forEach((row) => {
    const open = () => statModal('lore:' + row.dataset.lore);
    row.onclick = open;
    row.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } };
  });
  $$('[data-cond]', main).forEach((b) => (b.onclick = () => openCondition(Number(b.dataset.cond))));
  $$('[data-condref]', main).forEach((b) => (b.onclick = () => showRef(db, '@conditions/' + b.dataset.condref)));
  $$('.act-row[data-row-show]', main).forEach((r) => (r.onclick = (e) => { if (!e.target.closest('[data-show]')) showRef(db, r.dataset.rowShow, { extras: actionExtras }); }));
  const invPanel = $('#tabPanel'); if (invPanel && (tab === 'equipment' || tab === 'inventory')) wireInv(invPanel);
  const top = $('#hsTop'); if (top) top.onclick = () => window.scrollTo(0, 0);
  const more = $('#heroMore');
  if (more) more.onclick = () => {
    heroMore = !heroMore; localStorage.setItem('pf2e.heroMore', heroMore ? '1' : '0');
    $('.hero-card').classList.toggle('hero-less', !heroMore);
    more.setAttribute('aria-expanded', String(heroMore)); more.textContent = heroMore ? 'Less ▴' : 'Attributes, speed, languages… ▾';
  };
  if (readOnly) { $$('.no-print', main).forEach((b) => b.remove()); $$('.pip', main).forEach((b) => (b.disabled = true)); return; }
  const amt = () => Math.max(0, Number($('#hpAmt').value) || 0);
  $('#dmgBtn').onclick = () => takeDamage(amt());
  $('#healBtn').onclick = () => healHp(amt());
  $('#tempBtn').onclick = () => setTemp(amt());
  $$('[data-pad]', main).forEach((b) => (b.onclick = () => {
    const mode = b.dataset.pad;
    hpPad(build.name || 'Character', mode, (n) => (mode === 'dmg' ? takeDamage(n) : mode === 'heal' ? healHp(n) : setTemp(n)));
  }));
  $$('[data-hero]', main).forEach((b) => (b.onclick = () => { const i = Number(b.dataset.hero); state.hero = state.hero >= i ? i - 1 : i; change(); }));
  $$('[data-vn]', main).forEach((b) => (b.onclick = () => vitalityAct(b.dataset.vn)));
  $$('[data-focus]', main).forEach((b) => (b.onclick = () => { const i = Number(b.dataset.focus); state.focus = state.focus >= i ? i - 1 : i; change(); }));
  $$('[data-dying]', main).forEach((b) => (b.onclick = () => { const i = Number(b.dataset.dying); setDying(state.dying >= i ? i - 1 : i); change(); }));
  $$('[data-mythic]', main).forEach((b) => (b.onclick = () => { const i = Number(b.dataset.mythic), n = mythicPoints(state); state.mythic = n >= i ? i - 1 : i; change(); }));
  $$('[data-wounded]', main).forEach((b) => (b.onclick = () => { const i = Number(b.dataset.wounded); state.wounded = state.wounded >= i ? i - 1 : i; change(); }));
  $$('[data-amt]', main).forEach((b) => (b.onclick = () => { const inp = $('#hpAmt'); inp.value = (Number(inp.value) || 0) + Number(b.dataset.amt); }));
  const rage = $('#rageBtn');
  if (rage) rage.onclick = () => {
    state.raging = !state.raging;
    if (state.raging) { const t = ch.level + ch.attrs.con; state.temp = Math.max(state.temp, t); toast(`Raging: +${t} temporary HP`); }
    change();
  };
  $$('[data-curse]', main).forEach((b) => (b.onclick = () => { if (readOnly) return; const i = Number(b.dataset.curse); setCurse(ch.curse.value >= i ? i - 1 : i); change(); }));
  const rfb = $('#refocusBtn'); if (rfb) rfb.onclick = refocus;
  const odb = $('#overdriveBtn');
  if (odb) { if (readOnly) odb.disabled = true; else odb.onclick = openOverdrive; }
  const unl = $('#unleashBtn');
  if (unl) unl.onclick = toggleUnleash;
  const sh = $('#shieldBtn');
  if (sh) sh.onclick = () => { state.shieldRaised = !state.shieldRaised; change(); };
  const sb = $('#blockBtn'); if (sb) sb.onclick = () => blockModal(Number($('#hpAmt').value) || 0);
  const sr = $('#repairBtn'); if (sr) sr.onclick = repairModal;
  const pBtn = $('#portraitBtn');
  if (pBtn) pBtn.onclick = () => (portraitSrc(build.portrait) ? portraitModal() : choosePortrait());
  const gb = $('#guideBtn'); if (gb) gb.onclick = () => openClassGuide(db, ch.class.slug, ch.ownedSlugs);
  $('#restBtn').onclick = () => {
    state.hp = ch.hp.max; state.temp = 0; state.focus = ch.spellcasting.focus.max || ch.focusMax; state.used = {}; state.vitality = null; state.innateUsed = {}; state.dailyUsed = {}; state.wandUsed = {}; state.wandOver = {}; state.raging = false; delete state.daySpell; delete state.daySig;
  const shortGone = state.effects.filter((e) => shortEffect(db.get(e.ref))).length; state.effects = state.effects.filter((e) => !shortEffect(db.get(e.ref))); state.unleashed = false; state.shieldRaised = false;
    if (state.shieldHp) delete state.shieldHp['kinetic:solar-shield']; // whole again; steel and wood wait for Repair
    // Daily preparations: the staff in hand (or the one carried) is prepared with fresh charges.
    prepareStaff(wieldedStaves()[0] || carriedStaves()[0]);
    // Limited uses come back too, except weekly (and longer) ones.
    const keep = {}; for (const x of limitedList(ch, state)) if (x.tier > 4 && x.used) keep[x.slug] = x.used; state.freqUsed = keep;
    for (const e of Object.values(state.prep)) for (const p of Object.values(e)) if (p) p.cast = false;
    // Alchemy: vials refill; Advanced Alchemy keeps yesterday's picks, ready to use again.
    state.alchemy.vialsUsed = 0;
    for (const arr of Object.values(state.alchemy.prep)) for (const x of Array.isArray(arr) ? arr : []) if (x) x.used = false;
    state.dying = 0; state.wounded = 0;
    state.conditions = state.conditions.filter((c) => !['frightened', 'off-guard', 'sickened', 'stunned', 'slowed', 'quickened', 'fatigued', 'cursebound'].includes(c.slug));
    for (const slug of ['drained', 'doomed']) { const d = state.conditions.find((c) => c.slug === slug); if (d) { d.value -= 1; if (d.value <= 0) state.conditions = state.conditions.filter((c) => c !== d); } }
    delete state.mythicDaily; // the Calling's critical success counts again; Mythic Points themselves come back with a new session
    toast((hasAlchemy(ch) ? 'Rested: HP, vials and focus restored. Your alchemy picks are ready again; change them on the Alchemy tab.' : 'Rested: HP, slots and focus restored. Prepared spells stay — change them on the Spells tab.')
      + (shortGone ? ` ${shortGone} short ${shortGone === 1 ? 'effect' : 'effects'} ended.` : ''), 'ok');
    change();
  };
  $$('[data-cup]', main).forEach((b) => (b.onclick = () => { state.conditions[Number(b.dataset.cup)].value++; change(); }));
  $$('[data-cdown]', main).forEach((b) => (b.onclick = () => { const c = state.conditions[Number(b.dataset.cdown)]; c.value--; if (c.value <= 0) state.conditions.splice(Number(b.dataset.cdown), 1); change(); }));
  $$('[data-crm]', main).forEach((b) => (b.onclick = () => { state.conditions.splice(Number(b.dataset.crm), 1); change(); }));
  $$('[data-erm]', main).forEach((b) => (b.onclick = () => { state.effects.splice(Number(b.dataset.erm), 1); change(); }));
  // An effect's own choice (War Blood Mutagen: which weapon gets the bonus).
  $$('[data-esel]', main).forEach((sel) => (sel.onchange = () => { const e = state.effects[Number(sel.dataset.esel)]; if (!e) return; if (!sel.value) return; e.sel = { ...(e.sel || {}), [sel.dataset.flag]: /^\{.*\}$/.test(sel.value) ? JSON.parse(sel.value) : sel.value }; change(); })); // some choices are objects (Enlarge: size, reach and damage)
  // Favorite effects: star one, then add it again with one tap whenever it comes up (Rage, Heroism…).
  $$('[data-efav]', main).forEach((b) => (b.onclick = () => {
    const r = b.dataset.efav;
    state.favEffects = state.favEffects.includes(r) ? state.favEffects.filter((x) => x !== r) : [...state.favEffects, r];
    saveState(); render();
  }));
  $$('[data-efq]', main).forEach((b) => (b.onclick = () => { addEffect(b.dataset.efq); mutagenTemp(b.dataset.efq); change(); }));
  $$('[data-erank]', main).forEach((sel) => (sel.onchange = () => {
    const e = state.effects[Number(sel.dataset.erank)]; if (!e) return;
    e.lvl = Number(sel.value);
    (state.effRanks || (state.effRanks = {}))[e.ref] = e.lvl;
    change();
  }));
  $('#addCond').onclick = () => {
    const common = ['frightened', 'off-guard', 'prone', 'grabbed', 'sickened', 'clumsy', 'enfeebled', 'stupefied', 'drained', 'slowed', 'stunned', 'quickened', 'concealed', 'hidden', 'fatigued', 'persistent-damage'];
    const items = db.list('conditions').map((c) => ({ key: c.slug, name: c.name, rec: c, group: common.includes(c.slug) ? 'Common in combat' : 'All conditions', meta: c.valued ? 'Has a value' : '' }))
      .sort((a, b) => (a.group === b.group ? (a.group === 'All conditions' ? a.name.localeCompare(b.name) : common.indexOf(a.key) - common.indexOf(b.key)) : a.group === 'Common in combat' ? -1 : 1));
    openDrawer({
      title: 'Add a condition', db, items, placeholder: 'Search conditions…',
      detail: (it) => `<h3>${esc(it.name)}</h3>`, textRef: (it) => '@conditions/' + it.key, pickLabel: (it) => 'Add ' + it.name,
      onPick: (it) => {
        const ex = state.conditions.find((c) => c.slug === it.key);
        if (ex) { if (it.rec.valued) ex.value++; } else state.conditions.push({ slug: it.key, value: 1 });
        change(); toast('Added ' + it.name);
      },
    });
  };
  $('#addEff').onclick = async () => {
    await db.load(['spell-effects', 'feat-effects', 'equipment-effects']);
    const items = [...db.list('spell-effects'), ...db.list('feat-effects'), ...db.list('equipment-effects')].map((e) => ({ key: refOf(e), name: e.name.replace(/^(Spell )?Effect: /, ''), rec: e, meta: esc(titleCase(e._pack.replace('-effects', ''))) }))
      .map((it) => (state.favEffects.length ? { ...it, group: state.favEffects.includes(it.key) ? '★ Favorites' : 'All effects' } : it))
      .sort((a, b) => (a.group === b.group ? 0 : a.group === '★ Favorites' ? -1 : b.group === '★ Favorites' ? 1 : 0) || a.name.localeCompare(b.name));
    openDrawer({
      title: 'Add an effect', db, items, placeholder: 'Search effects (heroism, inspire, mutagen…)', limit: 300,
      chips: [{ id: 'all', label: 'All' }, { id: 'spell', label: 'Spells', test: (i) => i.rec._pack === 'spell-effects' }, { id: 'feat', label: 'Feats', test: (i) => i.rec._pack === 'feat-effects' }, { id: 'eq', label: 'Items', test: (i) => i.rec._pack === 'equipment-effects' }],
      detail: (it) => `<h3>${esc(it.name)}</h3>`, textRef: (it) => it.key, pickLabel: (it) => 'Add ' + it.name,
      onPick: (it) => { addEffect(it.key); if (!mutagenTemp(it.key)) toast('Effect added'); change(); },
    });
  };
}

/** A condition up close: its rules, and a big stepper for its value. */
function openCondition(i) {
  const c = state.conditions[i];
  if (!c) return;
  const rec = db.get('@conditions/' + c.slug);
  openDrawer({
    title: rec?.name || c.slug, narrow: true,
    custom: async (body, api) => {
      const draw = () => {
        const cur = state.conditions[i];
        body.innerHTML = `${rec?.valued && !readOnly ? `<div class="big-stepper"><button type="button" class="step" data-d="-1" aria-label="Lower">−</button><span class="mono" aria-live="polite">${cur ? cur.value : 0}</span><button type="button" class="step" data-d="1" aria-label="Raise">+</button></div>` : ''}
          <div class="rules-text small">Loading…</div>
          ${readOnly ? '' : `<button type="button" class="btn danger block" id="condRemove" style="margin-top:14px">Remove ${esc(rec?.name || c.slug)}</button>`}`;
        $$('[data-d]', body).forEach((b) => (b.onclick = () => {
          const x = state.conditions[i];
          if (!x) return;
          x.value += Number(b.dataset.d);
          if (x.value <= 0) { state.conditions.splice(i, 1); change(); api.close(); return; }
          change(); draw();
        }));
        const rm = $('#condRemove', body);
        if (rm) rm.onclick = () => { state.conditions.splice(i, 1); change(); api.close(); };
        db.text('@conditions/' + c.slug).then((html) => { const rt = $('.rules-text', body); if (rt) { rt.innerHTML = html || ''; wireRefs(db, body); } });
      };
      draw();
    },
  });
}

compute();
render();
if (followedParty) { saveBuild(); toast(`Your party plays ${GAMES[partyGameOf(charRec)]}: ${build.name || 'this character'} now does too.`, 'ok'); }
// Money, items and messages from the GM land on the character while its sheet is open (or when it's next opened).
if (!readOnly && !isLocal() && /^\d+$/.test(String(charRec.id))) {
  watchGifts({ id: () => charRec.id, build, db, 
    // Someone typing on the sheet keeps their place: the page redraws with their next change.
    onNew: () => { change(!(document.activeElement && main.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName))); if (moneyDraw) moneyDraw(); },
    save: async () => { charRec.build = build; const r = await saveWithConflictCheck(store, charRec); showSaved(); return !!r && !r.pending && !charRec.pending; } });
}
// The account's favorite feats can arrive after the first render.
onPrefsChange(() => { if (tab === 'feats' || tab === 'favorites') render(); });
})().catch((e) => { console.error(e); const m = document.getElementById('main') || document.getElementById('list'); if (m && !m.querySelector('.bad')) m.insertAdjacentHTML('afterbegin', '<p class="bad">Something went wrong: ' + String(e.message || e).replace(/</g, '&lt;') + '</p>'); });
