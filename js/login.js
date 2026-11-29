// Log in on a page of its own (login.html), for devices where the log-in window doesn't open (old tablet browsers).
// Same form as the window: log in or create an account; afterwards it goes to the Characters page.
import { Store } from './store.js';
import { esc, toast } from './ui.js';
import { field, wireEyes, LOGO } from './account.js';

(async () => {
const main = document.getElementById('main');
const store = await new Store().init();
const st = store.status || {};
let mode = /register/.test(location.hash) ? 'register' : 'login';
const done = (msg) => {
  main.innerHTML = `<div class="card auth-card"><div class="auth-hero"><div class="auth-logo ok">✓</div><h2>${esc(msg)}</h2><p>You're logged in as <b>${esc(store.user.name || store.user.email)}</b>.</p></div><a class="btn primary auth-submit" href="index.html">Go to your characters</a></div>`;
};
if (!store.apiAvailable) {
  main.innerHTML = `<div class="card auth-card"><div class="auth-hero"><div class="auth-logo">${LOGO}</div><h2>Can't reach the server</h2><p>Check the wifi and reload this page.</p></div><button type="button" class="btn primary auth-submit" onclick="location.reload()">Reload</button></div>`;
  return;
}
if (store.user && !store.needsLogin && store.online) { done('Already logged in'); return; }
const draw = (email = '') => {
  const reg = mode === 'register';
  const closed = reg && st.register === false;
  main.innerHTML = `<div class="card auth-card"><div class="auth-hero"><div class="auth-logo">${LOGO}</div><h2>${reg ? 'Create your account' : 'Log in'}</h2>
      <p>${reg ? 'Keep your characters safe and open them on every device you log in on.' : 'Log in to open your characters on any device.'}</p></div>
    ${closed ? '<div class="auth-note">Sign-ups are closed on this site for now. Ask your GM to make an account for you.</div>' : `<form class="auth-form" novalidate>
      ${reg ? field({ name: 'name', label: 'Your name', auto: 'nickname', attrs: 'maxlength="100" placeholder="What your group calls you"' }) : ''}
      ${field({ name: 'email', label: 'Email', type: 'email', auto: 'email', value: email, attrs: 'inputmode="email" required' })}
      ${field({ name: 'password', label: 'Password', type: 'password', auto: reg ? 'new-password' : 'current-password', hint: reg ? 'At least 8 characters.' : '', attrs: 'required minlength="8"' })}
      ${reg && st.invite ? field({ name: 'invite', label: 'Invite code', auto: 'off', hint: 'Your GM gave you this.', attrs: 'required' }) : ''}
      <p class="auth-err" role="alert" hidden></p>
      <button class="btn primary auth-submit" type="submit">${reg ? 'Create account' : 'Log in'}</button>
    </form>`}
    <p class="auth-foot">${reg ? 'Already have an account? <button type="button" class="auth-link" data-mode="login">Log in</button>'
      : 'New here? <button type="button" class="auth-link" data-mode="register">Create an account</button>'}</p></div>`;
  main.querySelectorAll('[data-mode]').forEach((b) => (b.onclick = () => { const em = main.querySelector('input[name=email]'); mode = b.dataset.mode; draw(em ? em.value : email); }));
  wireEyes(main);
  const f = main.querySelector('form');
  if (!f) return;
  f.onsubmit = async (e) => {
    e.preventDefault();
    const err = main.querySelector('.auth-err');
    const btn = f.querySelector('button[type=submit]');
    const show = (t) => { err.textContent = t; err.hidden = false; };
    err.hidden = true;
    const em = String(f.elements.namedItem('email').value || '').trim(), pass = String(f.elements.namedItem('password').value || '');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) { show('Enter a valid email address.'); return; }
    if (pass.length < 8) { show('Passwords are at least 8 characters.'); return; }
    btn.disabled = true;
    try {
      if (mode === 'login') await store.login(em, pass);
      else await store.register(em, String(f.elements.namedItem('name') ? f.elements.namedItem('name').value : ''), pass, String(f.elements.namedItem('invite') ? f.elements.namedItem('invite').value : ''));
      toast(mode === 'login' ? 'Logged in' : 'Account created', 'ok');
      location.href = 'index.html';
    } catch (ex) {
      show(ex.message === 'No connection to the server' ? 'Can\'t reach the server. Check the wifi and try again.' : ex.message);
      btn.disabled = false;
    }
  };
};
draw();
})().catch((e) => { console.error(e); document.getElementById('main').innerHTML = '<p class="bad">Something went wrong: ' + String(e.message || e).replace(/</g, '&lt;') + '</p>'; });
