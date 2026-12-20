// The Grade window for a Starfinder weapon, armor or shield: pick its grade (commercial … paragon).
import { modal, esc } from './ui.js';
import { formatCredits } from './util.js';
import { GRADES, gradeTable, gradeOf, gradeExtraCp, gradeLevel, gradeSummary } from './grades.js';

const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const cap = (s) => s[0].toUpperCase() + s.slice(1);

/** opts: { db, it (inventory entry, changed in place), level (character level), readOnly, onChange() } */
export function openGradeManager({ db, it, level = 20, readOnly = false, onChange = () => {} }) {
  const rec = db.get(it.ref);
  const table = gradeTable(rec);
  if (!table) return;
  const m = modal(`Grade: ${rec.name}`, { cls: 'grade-modal' });
  const draw = () => {
    const cur = gradeOf(it, rec);
    const base = GRADES.indexOf(rec.grade);
    m.body.innerHTML = `<p class="small muted" style="margin-top:0">Starfinder gear is bought at a grade instead of taking runes. The prices are what each grade adds to the item: take them from your credits when you buy the upgrade. Ask your GM about grades above your level.</p>
      <div class="grade-list" role="radiogroup" aria-label="Grade">${GRADES.filter((g, i) => i >= Math.max(0, base)).map((g) => {
        const lv = gradeLevel(rec, g), extra = gradeExtraCp(rec, g);
        return `<button type="button" role="radio" aria-checked="${g === cur}" class="grade-opt ${g === cur ? 'on' : ''} ${lv > level ? 'high' : ''}" data-g="${g}" ${readOnly ? 'disabled' : ''}>
          <span class="g-name">${esc(cap(g))}</span><span class="g-lvl">Lv ${lv}</span>
          <span class="g-what small">${esc(gradeSummary(rec, g))}</span><span class="g-price small muted">${extra ? '+' + esc(formatCredits(extra)) : ''}</span></button>`;
      }).join('')}</div>
      <div class="row end" style="margin-top:14px"><button type="button" class="btn primary" data-gdone>Done</button></div>`;
    m.body.querySelector('[data-gdone]').onclick = () => m.close();
    if (readOnly) return;
    $$('[data-g]', m.body).forEach((b) => (b.onclick = () => {
      if (b.dataset.g === rec.grade) delete it.grade; else it.grade = b.dataset.g;
      onChange(); draw();
    }));
  };
  draw();
}
