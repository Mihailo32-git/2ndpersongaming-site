// Light / dark mode, and the fantasy themes ("skins"). Both choices are kept on this device; with no light/dark
// choice saved, the device's own setting decides. Each page sets data-theme and data-skin in <head> before it
// paints (no flash); this adds the light/dark toggle to the top bar. A skin decides light or dark by itself, so
// the toggle is hidden while one is on. Themes are picked in the "App & offline" panel (setSkin), once unlocked there.
const KEY = 'pf2e.theme';
const SKIN_KEY = 'pf2e.skin';
export const SKINS = [
  { id: '', name: 'Default', mode: null, color: null, note: 'The standard look, light or dark' },
  { id: 'tome', name: 'Tome', mode: 'light', color: '#f4ead2', note: 'Old manuscript, notes in the margins' },
  { id: 'grove', name: 'Grove', mode: 'dark', color: '#1a1610', note: 'An old forest at golden hour: leaves, vines and fireflies' },
  { id: 'cosmos', name: 'Cosmos', mode: 'dark', color: '#0d0b1c', note: 'Stars, a ringed world and the void' },
  { id: 'alchemy', name: 'Alchemy', mode: 'dark', color: '#0c181b', note: 'A laboratory: glassware, formulas and medicine' },
  { id: 'steel', name: 'Blood & Steel', mode: 'dark', color: '#111316', note: 'Blades, blood and sharp edges' },
  { id: 'frost', name: 'Frost', mode: 'light', color: '#f1f7fb', note: 'Ice, rime and snow' },
  { id: 'blast', name: 'Blastworks', mode: 'dark', color: '#1a1b1c', note: 'Iron, scrap, junk crafting and explosions' },
  { id: 'mirror', name: 'Mirrorshard', mode: 'dark', color: '#11101a', note: 'Shattered mirrors, glass and fractured reality' },
  { id: 'clockwork', name: 'Clockwork', mode: 'dark', color: '#17110b', note: 'Brass and cogs, and the threads of Fate' },
  { id: 'eclipse', name: 'Eclipse', mode: 'dark', color: '#060608', note: 'A black sun, a white corona and white flame' },
  { id: 'abyss', name: 'Abyssal Depths', mode: 'dark', color: '#051321', note: 'The deep ocean: glowing jellyfish, rising bubbles, light from far above' },
  { id: 'surgeon', name: 'Field Surgeon', mode: 'light', color: '#e6e8ea', note: 'A Victorian army doctor: parchment notes on steel, blood, surgical tools and spent brass' },
];
const saved = () => { try { return localStorage.getItem(KEY); } catch (e) { return null; } };
// The theme picker is hidden until it's unlocked on a device (a secret: tap the "App & offline" title 5 times).
const UNLOCK_KEY = 'pf2e.themesOn';
export const themesUnlocked = () => { try { return localStorage.getItem(UNLOCK_KEY) === '1'; } catch (e) { return false; } };
export function setThemesUnlocked(on) { try { if (on) localStorage.setItem(UNLOCK_KEY, '1'); else localStorage.removeItem(UNLOCK_KEY); } catch (e) { /* ignore */ } }
const savedSkin = () => { try { return localStorage.getItem(SKIN_KEY) || ''; } catch (e) { return ''; } };
const system = () => (window.matchMedia && matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
export const currentSkin = () => SKINS.find((s) => s.id && s.id === (document.documentElement.dataset.skin || savedSkin())) || SKINS[0];
const current = () => document.documentElement.dataset.theme || saved() || system();
function apply(t) {
  const skin = currentSkin();
  const root = document.documentElement;
  if (skin.id) { root.dataset.skin = skin.id; t = skin.mode; } else delete root.dataset.skin;
  root.dataset.theme = t;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', skin.color || (t === 'light' ? '#ffffff' : '#12151b'));
  const b = document.getElementById('themeBtn');
  if (b) {
    b.hidden = !!skin.id;
    b.textContent = t === 'light' ? '☾' : '☀'; b.title = t === 'light' ? 'Switch to dark mode' : 'Switch to light mode'; b.setAttribute('aria-label', b.title);
  }
}
let picks = 0;
/** Each theme has its own stylesheet (css/skin-<id>.css); only the one that's on is loaded, here or in the page's <head>. */
function skinCss(id) {
  const sheets = () => [...document.querySelectorAll('link[href^="css/skin-"]')];
  const only = (keep) => () => { for (const l of sheets()) if (l !== keep) l.remove(); if (keep) keep.id = 'skinCss'; };
  if (!id) return Promise.resolve(only(null));
  const old = document.getElementById('skinCss');
  const href = `css/skin-${id}.css`;
  if (old && old.getAttribute('href') === href) return Promise.resolve(only(old));
  return new Promise((done, fail) => {
    const l = document.createElement('link');
    l.rel = 'stylesheet'; l.href = href;
    l.onload = () => done(only(l));
    l.onerror = () => { l.remove(); fail(new Error('theme not loaded')); };
    const at = old || document.querySelector('link[href="css/app.css"]');
    if (at) at.after(l); else document.head.appendChild(l);
  });
}
/** Switch theme: '' for the default look, or a skin id. Resolves once it shows (false: its stylesheet couldn't be loaded, nothing changed). */
export async function setSkin(id) {
  const pick = ++picks;
  let swap;
  try { swap = await skinCss(id); } catch (e) { return pick !== picks; }
  if (pick !== picks) return true; // another theme was picked while this one loaded: that one wins
  try { if (id) localStorage.setItem(SKIN_KEY, id); else localStorage.removeItem(SKIN_KEY); } catch (e) { /* ignore */ }
  if (id) document.documentElement.dataset.skin = id; else delete document.documentElement.dataset.skin;
  apply(id ? null : saved() || system());
  swap(); // the old theme's stylesheet goes only now, so there's no unstyled moment
  return true;
}
function mount() {
  const bar = document.querySelector('.topbar');
  if (!bar || document.getElementById('themeBtn')) return;
  const b = document.createElement('button');
  b.type = 'button'; b.id = 'themeBtn'; b.className = 'theme-btn';
  b.onclick = () => { const t = current() === 'light' ? 'dark' : 'light'; try { localStorage.setItem(KEY, t); } catch (e) { /* ignore */ } apply(t); };
  const acc = document.getElementById('account');
  if (acc) bar.insertBefore(b, acc); else bar.appendChild(b);
  apply(current());
}
// Follow the device when nothing is saved (e.g. it switches to dark in the evening).
if (window.matchMedia) {
  const mq = matchMedia('(prefers-color-scheme: light)');
  const on = () => { if (!saved() && !currentSkin().id) apply(system()); };
  if (mq.addEventListener) mq.addEventListener('change', on); else if (mq.addListener) mq.addListener(on);
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
