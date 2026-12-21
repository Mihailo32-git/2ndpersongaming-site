// The Grade & upgrades window for a Starfinder weapon, armor or shield: pick its grade (commercial … paragon), and install
// upgrades you carry (an upgrade stays in your inventory with in: <this item's id>).
import { modal, esc, showRef } from './ui.js';
import { formatCredits } from './util.js';
import { GRADES, gradeTable, gradeOf, gradeExtraCp, gradeLevel, gradeSummary, upgradeHostType, upgradeNeedsMore, upgradeChoices, takesUpgrades, upgradeSlots, upgradeMisfit, hostKind } from './grades.js';

/** Install an upgrade from your inventory into a host: one from a stack of several is split off first. */
export function installUpgrade(inventory, x, hostId) {
  if ((x.qty || 1) > 1) {
    x.qty -= 1;
    const one = { id: Math.random().toString(36).slice(2, 10), ref: x.ref, qty: 1, equipped: false, invested: false, in: hostId };
    inventory.push(one);
    return one;
  }
  x.in = hostId;
  return x;
}

const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const cap = (s) => s[0].toUpperCase() + s.slice(1);

/** opts: { db, it (inventory entry, changed in place), inventory (all of it, for upgrades), level (character level),
 *  readOnly, onChange() } */
export function openGradeManager({ db, it, inventory = [], level = 20, readOnly = false, onChange = () => {} }) {
  const rec = db.get(it.ref);
  const table = gradeTable(rec);
  const upg = takesUpgrades(rec);
  if (!table && !upg) return;
  const m = modal(`${table ? 'Grade' : 'Upgrades'}${table && upg ? ' & upgrades' : ''}: ${rec.name}`, { cls: 'grade-modal' });
  const draw = () => {
    const cur = table ? gradeOf(it, rec) : null;
    const base = table ? GRADES.indexOf(rec.grade) : -1;
    // Upgrades in this item, and the ones you carry that could go in.
    const mine = inventory.filter((x) => x.in === it.id).map((x) => ({ x, r: db.get(x.ref) })).filter((u) => u.r && upgradeHostType(u.r));
    const free = inventory.filter((x) => !inventory.some((h) => h.id === x.in)).map((x) => ({ x, r: db.get(x.ref) }))
      .filter((u) => u.r && upgradeHostType(u.r) === hostKind(rec)).map((u) => ({ ...u, why: upgradeMisfit(u.r, rec) }));
    const slots = upgradeSlots(it, rec), full = slots != null && mine.length >= slots;
    const gradeHtml = table ? `<p class="small muted" style="margin-top:0">Starfinder gear is bought at a grade instead of taking runes. The prices are what each grade adds to the item: take them from your credits when you buy the upgrade. Ask your GM about grades above your level.</p>
      <div class="grade-list" role="radiogroup" aria-label="Grade">${GRADES.filter((g, i) => i >= Math.max(0, base)).map((g) => {
        const lv = gradeLevel(rec, g), extra = gradeExtraCp(rec, g);
        return `<button type="button" role="radio" aria-checked="${g === cur}" class="grade-opt ${g === cur ? 'on' : ''} ${lv > level ? 'high' : ''}" data-g="${g}" ${readOnly ? 'disabled' : ''}>
          <span class="g-name">${esc(cap(g))}</span><span class="g-lvl">Lv ${lv}</span>
          <span class="g-what small">${esc(gradeSummary(rec, g))}</span><span class="g-price small muted">${extra ? '+' + esc(formatCredits(extra)) : ''}</span></button>`;
      }).join('')}</div>` : '';
    const where = rec.type === 'weapon' ? 'They work while this weapon is wielded.' : rec.type === 'armor' ? 'They work while this armor is worn.' : '';
    const slotTxt = slots == null ? `${mine.length} installed` : `${mine.length} of ${slots} slot${slots === 1 ? '' : 's'} used`;
    const upgHtml = upg ? `<h3 class="grade-h">Upgrades <span class="muted small ${slots != null && mine.length > slots ? 'bad' : ''}">${slotTxt}</span></h3>
      <p class="small muted" style="margin-top:0">${where} ${slots == null ? "This item doesn't list how many upgrades it takes: check with your GM." : `Slots: ${rec.slots} of its own${slots !== rec.slots ? `, ${slots > rec.slots ? '+' : ''}${slots - rec.slots} from its grade` : ''}.`}${slots != null && mine.length > slots ? ' <b class="bad">More upgrades than slots: remove one.</b>' : ''}</p>
      <div class="upg-list">${mine.map(({ x, r }) => {
        const chs = upgradeChoices(r);
        return `<div class="upg-row"><div class="grow"><button type="button" class="linkish" data-upgshow="${esc(x.ref)}">${esc(r.name)}</button>
          <div class="small muted">${[upgradeNeedsMore(r) ? 'needs ' + upgradeNeedsMore(r) : '', (r.rules || []).length ? '' : 'its effect is in its description'].filter(Boolean).map(esc).join(' · ')}</div>
          ${chs.map((c) => `<label class="field upg-choice"><span>${esc(c.prompt)}</span><select data-upgchoice="${esc(x.id)}" data-flag="${esc(c.flag)}" ${readOnly ? 'disabled' : ''}><option value="">Choose…</option>${c.choices.map((o) => `<option value="${esc(o.value)}" ${x.choices?.[c.flag] === o.value ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select></label>`).join('')}</div>
          ${readOnly ? '' : `<button type="button" class="btn small" data-upgout="${esc(x.id)}">Remove</button>`}</div>`;
      }).join('') || '<p class="muted small" style="margin:4px 0">None installed.</p>'}</div>
      ${readOnly ? '' : full ? `<p class="muted small">All its slots are used: remove an upgrade${table ? ' or raise its grade' : ''} to install another.</p>`
        : free.length ? `<label class="field" style="margin-top:8px"><span>Install an upgrade you carry</span><select data-upgin><option value="">Choose…</option>${free.map(({ x, r, why }) => `<option value="${esc(x.id)}" ${why ? 'disabled' : ''}>${esc(r.name)}${x.qty > 1 ? ` (×${x.qty})` : ''}${why ? ` (${esc(why)})` : ''}</option>`).join('')}</select></label>`
        : `<p class="muted small">You carry no ${hostKind(rec) === 'datapad' ? 'datapad' : rec.type} upgrades that aren't installed. Buy them in the shop (Upgrades).</p>`}` : '';
    m.body.innerHTML = `${gradeHtml}${upgHtml}<div class="row end" style="margin-top:14px"><button type="button" class="btn primary" data-gdone>Done</button></div>`;
    m.body.querySelector('[data-gdone]').onclick = () => m.close();
    $$('[data-upgshow]', m.body).forEach((b) => (b.onclick = () => showRef(db, b.dataset.upgshow)));
    if (readOnly) return;
    $$('[data-g]', m.body).forEach((b) => (b.onclick = () => {
      if (b.dataset.g === rec.grade) delete it.grade; else it.grade = b.dataset.g;
      onChange(); draw();
    }));
    const sel = m.body.querySelector('[data-upgin]');
    if (sel) sel.onchange = () => { const x = inventory.find((y) => y.id === sel.value); if (x) { installUpgrade(inventory, x, it.id); onChange(); draw(); } };
    $$('[data-upgout]', m.body).forEach((b) => (b.onclick = () => { const x = inventory.find((y) => y.id === b.dataset.upgout); if (x) { delete x.in; delete x.choices; onChange(); draw(); } }));
    $$('[data-upgchoice]', m.body).forEach((s) => (s.onchange = () => {
      const x = inventory.find((y) => y.id === s.dataset.upgchoice);
      if (!x) return;
      x.choices = Object.assign({}, x.choices);
      if (s.value) x.choices[s.dataset.flag] = s.value; else delete x.choices[s.dataset.flag];
      onChange();
    }));
  };
  draw();
}
