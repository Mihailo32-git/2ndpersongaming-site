// Account-wide preferences that follow a player to every character and device. For now: favorite feats.
// Logged in, they live in the account (api 'prefs') with a copy on this device, so starring works offline and is
// sent when the connection is back. Logged out, they're kept in this browser only (and join the account on login).
// Syncing merges instead of overwriting: this device sends what it starred and unstarred since it last saw the
// account's list, so two devices (or a device that was offline) don't undo each other.
import { api } from './store.js';

const LOCAL = 'pf2e.prefs.v1.local';
let store = null;
let key = LOCAL;
let data = read(LOCAL);   // { favFeats: [...], base: [...] last list seen in the account, dirty: changes not sent yet }
let rev = 0;              // bumps on every change here, so a sync that finishes late doesn't undo a newer star
let timer = null;
let busy = null;
const listeners = new Set();

function read(k) {
  try { const v = JSON.parse(localStorage.getItem(k) || ''); return v && typeof v === 'object' ? v : {}; } catch (e) { return {}; }
}
function write() {
  try { localStorage.setItem(key, JSON.stringify(data)); } catch (e) { /* storage full or blocked: still works for this visit */ }
}
const arr = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
const list = () => arr(data.favFeats);
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const emit = () => { for (const fn of listeners) { try { fn(); } catch (e) { console.error(e); } } };
const synced = () => !!(store && store.mode === 'api' && store.user);

/** Call once the page's Store is ready: switches to the account's favorites and syncs them. */
export async function attachPrefs(s) {
  store = s;
  if (!synced()) return;
  key = 'pf2e.prefs.v1.u' + s.user.id;
  data = read(key);
  // Feats starred on this device before logging in join the account's favorites.
  const anon = arr(read(LOCAL).favFeats);
  if (anon.length) {
    data.favFeats = [...new Set([...list(), ...anon])];
    data.dirty = true;
    write();
    try { localStorage.removeItem(LOCAL); } catch (e) { /* ignore */ }
  }
  emit();
  window.addEventListener('online', () => { if (data.dirty) sync(); });
  if (s.online) await sync();
}

/** Merges this device's changes into the account's list and saves the result in both places. */
function sync() {
  clearTimeout(timer); timer = null;
  if (busy) { busy.then(() => { if (data.dirty) sync(); }); return busy; }
  busy = (async () => {
    const start = rev, startList = list();
    try {
      const r = await api('prefs');
      const server = arr(r.prefs && r.prefs.favFeats);
      let result = server;
      if (data.dirty) {
        const mine = list(), base = arr(data.base);
        const added = mine.filter((x) => !base.includes(x)), removed = base.filter((x) => !mine.includes(x));
        result = [...new Set([...server, ...added])].filter((x) => !removed.includes(x));
        if (!same(result, server)) await api('prefs', { favFeats: result });
      }
      if (rev === start) {
        const changed = !same(result, list());
        data = { favFeats: result, base: result };
        write();
        if (changed) emit();
      } else {
        // Starred or unstarred something while this ran: keep those changes on top of the account's list, send them next.
        const now = list();
        const added = now.filter((x) => !startList.includes(x)), removed = startList.filter((x) => !now.includes(x));
        data = { favFeats: [...new Set([...result, ...added])].filter((x) => !removed.includes(x)), base: result, dirty: true };
        write();
        emit();
      }
    } catch (e) { /* offline or logged out: stays marked, sent on the next visit or when the connection is back */ }
    busy = null;
  })();
  return busy;
}

export const isFavFeat = (slug) => list().includes(slug);
export const favFeats = () => list().slice();
/** Stars or unstars a feat (by slug); returns whether it's a favorite now. */
export function toggleFavFeat(slug) {
  const on = !isFavFeat(slug);
  data.favFeats = on ? [...list(), slug] : list().filter((x) => x !== slug);
  rev++;
  if (synced()) { data.dirty = true; clearTimeout(timer); timer = setTimeout(sync, 500); }
  write();
  emit();
  return on;
}
/** Runs fn whenever the favorites change (here, or when the account's copy arrives). */
export function onPrefsChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
