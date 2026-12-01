// Class guides: a short, plain-words explanation of how each class plays, in a panel that slides in from the right.
// The text lives in data/class-guides.json (written for this site, not copied from the books); the "at a glance"
// numbers come straight from the class data so they always match the rules the builder uses.
// Names written as {pack/slug|Label} in the text become links that open the official rules text, and
// {trait:slug|Label} opens a trait's official definition.
import { openDrawer } from './drawer.js';
import { esc, wireRefs } from './ui.js';
import { RANKS } from './util.js';
import { CASTERS } from './casting.js';

let guides = null;
async function load() {
  if (!guides) {
    const r = await fetch('data/class-guides.json', { cache: 'no-cache' });
    if (!r.ok) throw new Error('The class guides could not be loaded');
    guides = await r.json();
  }
  return guides;
}

const ATTR = { str: 'Strength', dex: 'Dexterity', con: 'Constitution', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma' };
const rank = (n) => (RANKS[n] || 'Untrained').toLowerCase();

/** Guide text → HTML: escaped, then **bold**, {pack/slug|Label} rule links and {trait:slug|Label} trait links. */
function txt(s) {
  return esc(s)
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/\{trait:([a-z0-9-]+)\|([^}]+)\}/g, '<button type="button" class="trait-link" data-trait="$1">$2</button>')
    .replace(/\{([a-z-]+\/[a-z0-9-]+)\|([^}]+)\}/g, '<a class="ref" data-ref="$1">$2</a>');
}

/** A heading with optional text and a list under it (How it works, the basics). */
function sec(s, tag = 'h4') {
  return `<${tag}>${txt(s.h)}</${tag}>${s.t ? `<p>${txt(s.t)}</p>` : ''}${s.list ? `<ul>${s.list.map((x) => `<li>${txt(x)}</li>`).join('')}</ul>` : ''}`;
}

/** Key terms: the class's own words and traits, each with a one-line literal meaning. A "trait" chip opens the official text. */
function terms(arr) {
  if (!arr || !arr.length) return '';
  return `<h3>Key terms</h3><dl class="cg-terms">${arr.map((x) => `<div class="cg-term"><dt>${esc(x.n)}${x.tr
    ? ` <button type="button" class="trait cg-trait" data-trait="${esc(x.tr)}" title="Official text of the ${esc(x.tr)} trait">trait</button>` : ''}</dt><dd>${txt(x.t)}</dd></div>`).join('')}</dl>`;
}

function glance(rec, g) {
  const fact = (k, v) => `<div class="cg-fact"><span>${k}</span><b>${v}</b></div>`;
  const key = g.key || rec.keyAbility.map((a) => ATTR[a]).join(' or ') || 'Set by your subclass';
  const armor = rec.defenses.heavy ? 'All armor' : rec.defenses.medium ? 'Light and medium' : rec.defenses.light ? 'Light armor' : 'None (unarmored)';
  const a = rec.attacks;
  const weapons = [a.simple ? `simple (${rank(a.simple)})` : '', a.martial ? `martial (${rank(a.martial)})` : '', a.advanced ? `advanced (${rank(a.advanced)})` : '', a.other && a.other.rank ? `${a.other.name.toLowerCase()} (${rank(a.other.rank)})` : '']
    .filter(Boolean).join(', ');
  const saves = ['fortitude', 'reflex', 'will'].map((s) => `${s[0].toUpperCase() + s.slice(1)} ${rank(rec.saves[s])}`).join(' · ');
  const c = CASTERS[rec.slug];
  return `<div class="cg-glance">
    ${fact('Hit points', `${rec.hp} + Con each level`)}${fact('Key attribute', esc(key))}
    ${fact('Perception', rank(rec.perception))}${fact('Saves', esc(saves))}
    ${fact('Armor', esc(armor))}${fact('Weapons', esc(weapons.charAt(0).toUpperCase() + weapons.slice(1)))}
    ${fact('Skills', esc(g.skills || `${rec.trainedSkills.length ? rec.trainedSkills.map((s) => s[0].toUpperCase() + s.slice(1)).join(', ') + ', plus ' : ''}${rec.additionalSkills} more + Int`))}
    ${c ? fact('Spells', esc(g.spells || `${c.trad[0].toUpperCase() + c.trad.slice(1)}, ${c.type}`)) : ''}
  </div>`;
}

function body(rec, g, owned) {
  const list = (arr) => `<ul>${arr.map((x) => `<li>${txt(x)}</li>`).join('')}</ul>`;
  return `<div class="cg">
    <p class="cg-pitch">${txt(g.pitch)}</p>
    <button type="button" class="cg-basics" data-basics>New to Pathfinder 2e? Read the basics first ›</button>
    ${glance(rec, g)}
    <h3>In the party</h3><p>${txt(g.role)}</p>
    <div class="cg-two"><div class="cg-good"><h4>Good at</h4>${list(g.good)}</div><div class="cg-watch"><h4>Watch out for</h4>${list(g.watch)}</div></div>
    ${terms(g.terms)}
    <h3>How it works</h3>
    ${g.how.map((s) => `<div class="cg-sec">${sec(s)}</div>`).join('')}
    <h3>A typical turn</h3>${list(g.turn)}
    ${(g.choices || []).map((c) => `<h3>${txt(c.h)}</h3>${c.t ? `<p>${txt(c.t)}</p>` : ''}<div class="cg-opts">${c.opts.map((o) => {
      const mine = o.slug && owned.has(o.slug);
      return `<div class="cg-opt ${mine ? 'mine' : ''}">${mine ? '<span class="cg-yours">Yours</span>' : ''}<b>${txt(o.name)}</b> ${txt(o.t)}</div>`;
    }).join('')}</div>`).join('')}
    ${g.start ? `<h3>Your first character</h3>${list(g.start)}` : ''}
    ${g.levels ? `<h3>As you level up</h3>${list(g.levels)}` : ''}
    <h3>Tips</h3>${list(g.tips)}
    ${g.feats && g.feats.length ? `<h3>Good early feats</h3><ul class="cg-feats">${g.feats.map((f) => `<li>${txt(f)}</li>`).join('')}</ul>` : ''}
    <p class="muted tiny cg-foot">A plain-words summary written for this site. Underlined names and “trait” tags open the official rules text.</p>
  </div>`;
}

/** Opens the guide for a class. `owned` holds the slugs of the character's class features, so their own subclass stands out. */
export async function openClassGuide(db, slug, owned = new Set()) {
  const rec = db.get('@classes/' + slug) || db.list('classes').find((c) => c.slug === slug);
  let all;
  try { all = await load(); } catch (e) { all = {}; }
  const g = all[slug];
  openDrawer({
    title: `${rec ? rec.name : 'Class'} guide`, subtitle: 'How the class plays', narrow: true, custom: (el) => {
      el.classList.add('cg-wrap');
      if (!rec || !g) {
        el.innerHTML = `<div class="cg"><p class="muted">There's no guide for ${esc(rec ? rec.name : 'this class')} yet.</p></div>`;
        return;
      }
      el.innerHTML = body(rec, g, owned);
      wireRefs(db, el);
      el.querySelectorAll('[data-basics]').forEach((b) => (b.onclick = () => openBasics(db)));
    },
  });
}

/** The rules every class shares, for players who are new to Pathfinder 2e. */
export async function openBasics(db) {
  let all;
  try { all = await load(); } catch (e) { all = {}; }
  const b = all._basics;
  openDrawer({
    title: 'Pathfinder basics', subtitle: 'What every class guide assumes you know', narrow: true, custom: (el) => {
      el.classList.add('cg-wrap');
      el.innerHTML = !b ? '<div class="cg"><p class="muted">The basics could not be loaded.</p></div>' : `<div class="cg">
        <p class="cg-pitch">${txt(b.pitch)}</p>
        ${b.sections.map((s) => sec(s, 'h3')).join('')}
        <p class="muted tiny cg-foot">A plain-words summary written for this site. Underlined names open the official rules text.</p></div>`;
      wireRefs(db, el);
    },
  });
}

/** Which classes have a guide (for showing the button only where there is one). */
export async function hasGuide(slug) {
  try { return !!(await load())[slug]; } catch (e) { return false; }
}
