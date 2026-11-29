// Works out the damage formulas in rules text that need the character ("(half level)d6 void" → "6d6 void").
// The data build (tools/formula.php) fills in everything it can and leaves the rest in data-f, in the same syntax.

function tokens(s) {
  const t = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    let m;
    if ((m = /^\d*\.?\d+/.exec(s.slice(i)))) { t.push(['n', Number(m[0])]); i += m[0].length; continue; }
    if (c === '@') {
      if (!(m = /^@[A-Za-z_][\w.]*/.exec(s.slice(i)))) return null;
      t.push(['v', m[0].slice(1).replace(/\.$/, '')]); i += m[0].length; continue;
    }
    if (c === '[') {
      const j = s.indexOf(']', i); if (j < 0) return null;
      t.push(['f', s.slice(i + 1, j)]); i = j + 1; continue;
    }
    if ((m = /^[A-Za-z]+/.exec(s.slice(i)))) {
      const w = m[0], prev = t.length ? t[t.length - 1][0] : null;
      if (w === 'd' && ['n', ')', 'v'].includes(prev)) { t.push(['d']); i++; continue; }
      if (/^\s*\(/.test(s.slice(i + w.length))) { t.push(['fn', w.toLowerCase()]); i += w.length; continue; }
      return null;
    }
    if ('+-*/%(),'.includes(c)) { t.push([c]); i++; continue; }
    return null;
  }
  return t;
}

function parse(t) {
  let p = 0;
  const peek = () => t[p]?.[0];
  const take = (k) => { if (peek() !== k) throw new Error('want ' + k); return t[p++]; };
  const expr = () => { let a = term(); while (peek() === '+' || peek() === '-') { const o = t[p++][0]; a = ['op', o, a, term()]; } return a; };
  const term = () => { let a = unary(); while (['*', '/', '%'].includes(peek())) { const o = t[p++][0]; a = ['op', o, a, unary()]; } return a; };
  const unary = () => { if (peek() === '-') { p++; return ['neg', unary()]; } if (peek() === '+') { p++; return unary(); } return dice(); };
  const dice = () => {
    let a = atom();
    while (peek() === 'd') { p++; a = ['dice', a, atom()]; }
    while (peek() === 'f') a = ['fl', a, t[p++][1]];
    return a;
  };
  const atom = () => {
    const k = peek();
    if (k === 'n') return ['num', t[p++][1]];
    if (k === 'v') return ['var', t[p++][1]];
    if (k === 'fn') {
      const name = t[p++][1]; take('(');
      const args = [];
      if (peek() !== ')') { args.push(expr()); while (peek() === ',') { p++; args.push(expr()); } }
      take(')');
      return ['fn', name, args];
    }
    if (k === '(') { p++; const a = expr(); take(')'); return a; }
    throw new Error('atom');
  };
  const list = [expr()];
  while (peek() === ',') { p++; list.push(expr()); }
  if (peek() !== undefined) throw new Error('trailing');
  return list;
}

const FNS = {
  max: (...a) => Math.max(...a), min: (...a) => Math.min(...a), floor: Math.floor, ceil: Math.ceil, round: Math.round, abs: Math.abs,
  trunc: Math.trunc, sign: Math.sign, gte: (a, b) => +(a >= b), gt: (a, b) => +(a > b), lte: (a, b) => +(a <= b), lt: (a, b) => +(a < b),
  eq: (a, b) => +(a === b), ne: (a, b) => +(a !== b),
};

// Everything left after the character's values go in is numbers and dice; anything still unknown throws.
function evalNode(n, get) {
  switch (n[0]) {
    case 'num': return n;
    case 'var': { const v = get(n[1]); if (typeof v !== 'number' || !isFinite(v)) throw new Error('unknown ' + n[1]); return ['num', v]; }
    case 'neg': { const a = evalNode(n[1], get); return a[0] === 'num' ? ['num', -a[1]] : ['neg', a]; }
    case 'dice': return ['dice', evalNode(n[1], get), evalNode(n[2], get)];
    case 'fl': {
      // A type the character picked that we don't track ("@actor.flags…damageType") reads "(chosen type)".
      return ['fl', evalNode(n[1], get), n[2].split(',').map((w) => (w.trim().startsWith('@') ? '(chosen type)' : w)).join(',')];
    }
    case 'op': {
      const a = evalNode(n[2], get), b = evalNode(n[3], get);
      if (a[0] === 'num' && b[0] === 'num') {
        const x = a[1], y = b[1];
        return ['num', { '+': x + y, '-': x - y, '*': x * y, '/': x / y, '%': x % y }[n[1]]];
      }
      return n[1] === '+' || n[1] === '-' ? sum(['op', n[1], a, b]) : ['op', n[1], a, b];
    }
    case 'fn': {
      if (n[1] === 'ternary') { const c = evalNode(n[2][0], get); if (c[0] !== 'num') throw new Error('cond'); return evalNode(n[2][c[1] ? 1 : 2], get); }
      const args = n[2].map((x) => evalNode(x, get));
      if (!FNS[n[1]] || args.some((x) => x[0] !== 'num')) throw new Error('fn');
      return ['num', FNS[n[1]](...args.map((x) => x[1]))];
    }
  }
  throw new Error('node');
}

// "1d8 + 6 - 4" → "1d8+2"
function sum(n) {
  const terms = []; let k = 0;
  const walk = (x, sign) => {
    if (x[0] === 'op' && (x[1] === '+' || x[1] === '-')) { walk(x[2], sign); walk(x[3], x[1] === '-' ? -sign : sign); return; }
    if (x[0] === 'num') { k += sign * x[1]; return; }
    terms.push([sign, x]);
  };
  walk(n, 1);
  if (!terms.length) return ['num', k];
  let out = terms[0][0] < 0 ? ['neg', terms[0][1]] : terms[0][1];
  for (const [sg, x] of terms.slice(1)) out = ['op', sg < 0 ? '-' : '+', out, x];
  if (Math.abs(k) > 1e-9) out = ['op', k < 0 ? '-' : '+', out, ['num', Math.abs(k)]];
  return out;
}

const fmt = (v) => (Math.abs(v - Math.round(v)) < 1e-9 ? String(Math.round(v)) : String(+v.toFixed(2)));
const CATS = ['persistent', 'precision', 'splash'];

function render(n, prec = 0) {
  const wrap = (s, p) => (p < prec ? `(${s})` : s);
  switch (n[0]) {
    case 'num': return fmt(n[1]);
    case 'neg': return wrap('-' + render(n[1], 3), 3);
    case 'dice': return (n[1][0] === 'num' ? fmt(Math.max(0, n[1][1])) : `(${render(n[1])})`) + 'd' + (n[2][0] === 'num' ? fmt(n[2][1]) : `(${render(n[2])})`);
    case 'fl': {
      const w = n[2].split(',').map((x) => x.trim()).filter(Boolean);
      const fl = [...w.filter((x) => CATS.includes(x)), ...w.filter((x) => !CATS.includes(x))].join(' ');
      return fl ? `${render(n[1], 1)} ${fl}` : render(n[1], 1);
    }
    case 'op': { const p = n[1] === '+' || n[1] === '-' ? 1 : 2; return wrap(render(n[2], p) + n[1] + render(n[3], p + 1), p); }
  }
  return '';
}

/** The formula worked out with the character's values, or null if it still needs something we don't know. */
export function workOut(code, get) {
  try {
    const t = tokens(code);
    if (!t) return null;
    return parse(t).map((x) => render(evalNode(x, get))).join(' plus ');
  } catch { return null; }
}

/** The character's values a formula can use. */
export function characterValues(ch) {
  return (path) => {
    if (!ch) return undefined;
    const p = path.replace(/^actor\.system\./, 'actor.');
    if (p === 'actor.level' || p === 'actor.details.level.value') return ch.level;
    let m = p.match(/^actor\.(?:abilities|attributes)\.(\w+)\.mod$/);
    if (m) return ch.attrs?.[m[1]];
    m = p.match(/^actor\.skills\.([\w-]+)\.rank$/);
    if (m) return ch.ranks?.skills?.[m[1]] ?? 0;
    if (p === 'actor.resources.focus.max') return ch.focusMax;
    return undefined;
  };
}

/** Rules text with each data-f formula worked out for the character; ones it can't work out keep their wording. */
export function fillFormulas(html, get) {
  if (!get || !html || !html.includes('data-f="')) return html;
  const unesc = (s) => s.replace(/&quot;/g, '"').replace(/&#039;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  return html.replace(/<b class="(damage|roll)" data-f="([^"]*)">([^<]*)<\/b>/g, (all, cls, f, txt) => {
    const out = workOut(unesc(f), get);
    return out == null ? all : `<b class="${cls}" data-f="${f}" title="${txt.replace(/"/g, '&quot;')}">${out.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</b>`;
  });
}
