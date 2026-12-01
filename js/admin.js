// Admin panel: accounts, parties, password-reset links and who can sign up. Only for site admins
// (users.is_admin, or an email listed in config 'admin_emails'); the server checks every request.
import { Store, api } from './store.js';
import { mountAccount, openAuth } from './account.js';
import { modal, toast, confirmBox, esc } from './ui.js';

// Wrapped in an async function instead of top-level await so older tablet browsers (Chrome 80+) can run it.
(async () => {

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const main = $('#main');
const TABS = [{ id: 'overview', label: 'Overview' }, { id: 'accounts', label: 'Accounts' }, { id: 'parties', label: 'Parties' }, { id: 'signups', label: 'Sign-ups' }];
let tab = sessionStorage.getItem('pf2e.admin.tab') || 'overview';
let overview = null, users = null, parties = null;
let q = '';

const mb = (n) => (n / 1048576).toFixed(n < 10485760 ? 1 : 0) + ' MB';
function ago(iso) {
  if (!iso) return 'never';
  const t = Date.parse(iso); if (!t) return '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 3600) return 'within the hour';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  if (s < 86400 * 2) return 'yesterday';
  if (s < 86400 * 30) return Math.round(s / 86400) + ' days ago';
  return new Date(t).toLocaleDateString();
}
const day = (iso) => (iso ? new Date(Date.parse(iso)).toLocaleDateString() : '');

function shell(html) { main.innerHTML = html; }

// ------------------------------------------------------------------ render
function render() {
  main.innerHTML = `
    <div class="admin-head"><h1>Admin</h1><span class="muted small">Only site admins see this page.</span></div>
    <div class="act-seg admin-tabs" role="tablist" aria-label="Admin sections">${TABS.map((t) => `<button type="button" role="tab" data-tab="${t.id}" aria-selected="${tab === t.id}">${t.label}${t.id === 'accounts' && users ? ` <span class="n">${users.length}</span>` : t.id === 'parties' && parties ? ` <span class="n">${parties.length}</span>` : ''}</button>`).join('')}</div>
    <section id="aBody" class="admin-body"><p class="muted">Loading…</p></section>`;
  $$('[data-tab]').forEach((b) => (b.onclick = () => { tab = b.dataset.tab; sessionStorage.setItem('pf2e.admin.tab', tab); render(); }));
  ({ overview: drawOverview, accounts: drawAccounts, parties: drawParties, signups: drawSignups }[tab] || drawOverview)($('#aBody'));
}

async function load(what, force) {
  try {
    if (what === 'overview' && (force || !overview)) overview = await api('admin_overview');
    if (what === 'users' && (force || !users)) users = (await api('admin_users')).users;
    if (what === 'parties' && (force || !parties)) parties = (await api('admin_parties')).parties;
    return true;
  } catch (e) { toast(e.message, 'error'); return false; }
}

async function drawOverview(el) {
  if (!(await load('overview'))) return;
  const s = overview.stats;
  const tile = (n, label, sub = '') => `<div class="admin-stat"><div class="admin-n">${n}</div><div class="admin-l">${label}</div>${sub ? `<div class="muted tiny">${sub}</div>` : ''}</div>`;
  const mode = { open: 'Open: anyone can make an account', invite: 'Invite code needed', closed: 'Closed' }[overview.signups.mode];
  el.innerHTML = `
    <div class="admin-stats">
      ${tile(s.users, 'Accounts', `${s.new7} new this week · ${s.new30} this month`)}
      ${tile(s.active7, 'Active this week', `${s.active30} in the last 30 days`)}
      ${tile(s.characters, 'Characters')}
      ${tile(s.parties, 'Parties', `${s.members} characters in parties`)}
      ${tile(s.pages, 'World pages', `${s.pictures} pictures · ${mb(s.pictureBytes)}`)}
      ${tile(s.encounters, 'Saved encounters', `${s.homebrew} homebrew creatures`)}
    </div>
    <div class="card tight admin-note">
      <div><b>Sign-ups:</b> ${esc(mode)}${overview.signups.fromConfig ? ' <span class="muted small">(from the config file)</span>' : ''} · <button type="button" class="linkish" data-go="signups">change</button></div>
      <div><b>Reset emails:</b> ${overview.mail ? 'set up, players can reset their own password' : 'not set up, so make reset links for players on the Accounts tab'}</div>
    </div>`;
  $$('[data-go]', el).forEach((b) => (b.onclick = () => { tab = b.dataset.go; render(); }));
}

async function drawAccounts(el) {
  if (!(await load('users'))) return;
  const list = users.filter((u) => !q || (u.name + ' ' + u.email).toLowerCase().includes(q.toLowerCase()));
  el.innerHTML = `
    <div class="admin-tools"><input type="search" id="aQ" placeholder="Search by name or email…" aria-label="Search accounts" value="${esc(q)}"><span class="muted small">${list.length} of ${users.length}</span></div>
    <div class="admin-list">${list.map((u) => `
      <button type="button" class="admin-row" data-user="${u.id}">
        <span class="admin-av">${esc((u.name || u.email).trim().charAt(0).toUpperCase())}</span>
        <span class="admin-main"><span class="admin-name">${esc(u.name || '(no name)')}${u.you ? ' <span class="admin-tag">you</span>' : ''}${u.admin ? ' <span class="admin-tag adm">admin</span>' : ''}</span>
          <span class="muted small admin-email">${esc(u.email)}</span></span>
        <span class="admin-side small"><span>${u.characters} character${u.characters === 1 ? '' : 's'}${u.gm ? ` · GM of ${u.gm}` : ''}${u.plays ? ` · plays in ${u.plays}` : ''}</span>
          <span class="muted tiny">joined ${esc(day(u.joined))} · seen ${esc(ago(u.seen))}</span></span>
      </button>`).join('') || '<p class="muted">No account matches.</p>'}</div>`;
  const inp = $('#aQ', el);
  inp.oninput = () => { q = inp.value; const pos = inp.selectionStart; drawAccounts(el).then(() => { const n = $('#aQ'); n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) { /* ignore */ } }); };
  $$('[data-user]', el).forEach((b) => (b.onclick = () => openUser(users.find((u) => u.id === b.dataset.user))));
}

async function openUser(u) {
  const m = modal(u.name || u.email, { cls: 'admin-modal' });
  m.body.innerHTML = '<p class="muted">Loading…</p>';
  let d;
  try { d = await api('admin_user', null, { id: u.id }); } catch (e) { m.body.innerHTML = `<p class="bad">${esc(e.message)}</p>`; return; }
  m.body.innerHTML = `
    <div class="admin-who"><b>${esc(u.email)}</b><span class="muted small">Joined ${esc(day(u.joined))} · last seen ${esc(ago(u.seen))}${u.admin ? ' · <b>admin</b>' : ''}</span></div>
    <div class="admin-acts">
      <button type="button" class="btn primary" id="aReset">Make a password reset link</button>
      ${u.you ? '' : u.adminByConfig ? '<span class="muted small">Admin through the config file</span>' : `<button type="button" class="btn" id="aAdmin">${u.admin ? 'Remove admin' : 'Make admin'}</button>`}
    </div>
    <h3 class="admin-h">Characters (${d.characters.length})</h3>
    ${d.characters.map((c) => `<div class="admin-li"><b>${esc(c.name)}</b> <span class="muted small">Level ${c.level} ${esc([c.ancestry, c.class].filter(Boolean).join(' '))} · saved ${esc(ago(c.updated))}</span></div>`).join('') || '<p class="muted small">None.</p>'}
    <h3 class="admin-h">GM of (${d.gm.length})</h3>
    ${d.gm.map((p) => `<div class="admin-li"><b>${esc(p.name)}</b> <span class="muted small">code <span class="mono">${esc(p.code)}</span> · ${p.members} character${p.members === 1 ? '' : 's'}</span></div>`).join('') || '<p class="muted small">No parties.</p>'}
    <h3 class="admin-h">Plays in (${d.plays.length})</h3>
    ${d.plays.map((p) => `<div class="admin-li"><b>${esc(p.name)}</b> <span class="muted small">as ${esc(p.character)} · GM ${esc(p.gm)}</span></div>`).join('') || '<p class="muted small">No parties.</p>'}
    ${u.you || u.admin ? '' : `<div class="admin-danger"><button type="button" class="btn ghost danger-text" id="aDel">Delete this account…</button></div>`}`;
  $('#aReset', m.body).onclick = () => resetLink(u);
  const ad = $('#aAdmin', m.body);
  if (ad) ad.onclick = async () => {
    const on = !u.admin;
    if (!(await confirmBox(on ? `Make ${u.name || u.email} a site admin? They will see this page and can do everything you can here.` : `Remove admin rights from ${u.name || u.email}?`))) return;
    try { await api('admin_set_admin', { id: u.id, on }); toast(on ? 'Now an admin' : 'No longer an admin', 'ok'); m.close(); await load('users', true); render(); } catch (e) { toast(e.message, 'error'); }
  };
  const del = $('#aDel', m.body);
  if (del) del.onclick = () => { m.close(); deleteUser(u, d); };
}

async function resetLink(u) {
  let r;
  try { r = await api('admin_reset_link', { id: u.id }); } catch (e) { toast(e.message, 'error'); return; }
  const m = modal('Password reset link', { cls: 'admin-modal' });
  m.body.innerHTML = `
    <p>Send this link to <b>${esc(u.name || u.email)}</b>. It lets them choose a new password and logs them in. It works once, for 24 hours. Making a new link cancels this one.</p>
    <input type="text" class="mono admin-link" readonly value="${esc(r.link)}" aria-label="Reset link">
    <div class="row admin-acts"><button type="button" class="btn primary" id="aCopy">Copy link</button>${navigator.share ? '<button type="button" class="btn" id="aShare">Share…</button>' : ''}</div>
    <p class="muted small">Their old password keeps working until they set a new one.</p>`;
  const inp = $('.admin-link', m.body);
  inp.onclick = () => inp.select();
  $('#aCopy', m.body).onclick = async () => {
    try { await navigator.clipboard.writeText(r.link); toast('Link copied', 'ok'); }
    catch (e) { inp.focus(); inp.select(); try { document.execCommand('copy'); toast('Link copied', 'ok'); } catch (x) { toast('Select the link and copy it', 'info'); } }
  };
  const sh = $('#aShare', m.body);
  if (sh) sh.onclick = () => navigator.share({ title: '2nd Person Gaming password reset', text: `Set a new password for your 2nd Person Gaming account here (works once, for 24 hours):`, url: r.link }).catch(() => {});
}

function deleteUser(u, d) {
  const m = modal('Delete account', { cls: 'admin-modal' });
  m.body.innerHTML = `
    <p>This deletes <b>${esc(u.name || u.email)}</b>’s account for good: ${d.characters.length} character${d.characters.length === 1 ? '' : 's'}${d.gm.length ? `, ${d.gm.length} part${d.gm.length === 1 ? 'y' : 'ies'} they run and those parties’ Worlds` : ''}, their encounters and homebrew. Pages they wrote in other GMs’ Worlds stay. It can’t be undone.</p>
    <label class="field"><span>Type their email to confirm</span><input type="text" id="aDelEmail" autocomplete="off" autocapitalize="none" placeholder="${esc(u.email)}"></label>
    <div class="row end"><button type="button" class="btn ghost" id="aNo">Cancel</button><button type="button" class="btn danger" id="aYes" disabled>Delete account</button></div>`;
  const inp = $('#aDelEmail', m.body), yes = $('#aYes', m.body);
  inp.oninput = () => (yes.disabled = inp.value.trim().toLowerCase() !== u.email.toLowerCase());
  $('#aNo', m.body).onclick = () => m.close();
  yes.onclick = async () => {
    yes.disabled = true;
    try { await api('admin_delete_user', { id: u.id, email: inp.value.trim() }); toast('Account deleted', 'ok'); m.close(); overview = null; parties = null; await load('users', true); render(); }
    catch (e) { yes.disabled = false; toast(e.message, 'error'); }
  };
  setTimeout(() => inp.focus(), 50);
}

async function drawParties(el) {
  if (!(await load('parties'))) return;
  el.innerHTML = `<div class="admin-list">${parties.map((p) => `
    <div class="admin-party card tight">
      <div class="row between"><b class="admin-name">${esc(p.name)}</b><span class="muted small">code <span class="mono">${esc(p.code)}</span>${p.locked ? ' · locked' : ''}</span></div>
      <div class="muted small">GM ${esc(p.gm)} (${esc(p.gmEmail)}) · made ${esc(day(p.created))} · active ${esc(ago(p.updated))}</div>
      <div class="admin-members">${p.members.map((x) => `<span class="admin-chip"><b>${esc(x.character)}</b> <span class="muted">${x.level ? 'L' + x.level + ' ' : ''}${esc(x.class || '')} · ${esc(x.player)}</span></span>`).join('') || '<span class="muted small">No characters yet</span>'}</div>
      <div class="muted tiny">World: ${p.pages} page${p.pages === 1 ? '' : 's'} · pictures ${mb(p.bytes)}</div>
    </div>`).join('') || '<p class="muted">No parties yet.</p>'}</div>`;
}

async function drawSignups(el) {
  if (!(await load('overview'))) return;
  const sg = overview.signups;
  el.innerHTML = `
    <div class="card admin-signups">
      <h2 class="label">Who can make an account</h2>
      ${[['open', 'Anyone', 'Anyone with the link can sign up.'], ['invite', 'People with the invite code', 'The sign-up form asks for a code you give your players.'], ['closed', 'Nobody', 'No new accounts. Existing ones keep working.']]
        .map(([v, t, d]) => `<label class="admin-opt"><input type="radio" name="mode" value="${v}" ${sg.mode === v ? 'checked' : ''}><span><b>${t}</b><span class="muted small">${d}</span></span></label>`).join('')}
      <label class="field admin-invite" ${sg.mode === 'invite' ? '' : 'hidden'}><span>Invite code</span><input type="text" id="aInvite" value="${esc(sg.invite || '')}" maxlength="60" autocomplete="off" placeholder="e.g. vaults-2026"></label>
      <div class="row"><button type="button" class="btn primary" id="aSave">Save</button>${sg.fromConfig ? '<span class="muted small">Right now this comes from the config file; saving here takes over.</span>' : ''}</div>
    </div>`;
  const inv = $('.admin-invite', el);
  $$('input[name=mode]', el).forEach((r) => (r.onchange = () => { inv.hidden = $('input[name=mode]:checked', el).value !== 'invite'; }));
  $('#aSave', el).onclick = async () => {
    const mode = $('input[name=mode]:checked', el).value;
    try { const r = await api('admin_signups', { mode, invite: $('#aInvite', el).value }); overview.signups = { mode: r.mode, invite: r.invite, fromConfig: false }; toast('Saved', 'ok'); drawSignups(el); }
    catch (e) { toast(e.message, 'error'); }
  };
}

// ------------------------------------------------------------------ start
const store = await new Store().init();
mountAccount(store);
if (!store.apiAvailable) return shell('<div class="card"><p class="muted">Accounts are not set up on this copy of the site.</p></div>');
if (!store.user) {
  shell('<div class="card"><h2>Admin</h2><p class="muted">Log in with an admin account.</p><button type="button" class="btn primary" id="aLogin">Log in</button></div>');
  $('#aLogin').onclick = () => openAuth(store, { onDone: () => location.reload() });
  return;
}
if (!store.user.admin) return shell('<div class="card"><h2>Admin</h2><p class="muted">This page is only for site admins.</p><a class="btn" href="index.html">Back to your characters</a></div>');
render();

})();
