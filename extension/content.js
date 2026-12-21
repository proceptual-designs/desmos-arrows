// Arrows & End Dots for Desmos (browser extension content script, runs in the page context)

/* global Calc */

/*
  How it works
  - Desmos only evaluates the curves. Each enabled curve gets a hidden list X_{arw…} and one or two
    helper expressions [expr for x = X]. Changing X makes Desmos evaluate the curve at new points.
  - The JavaScript finds where the curve crosses the screen edge (refined with a second, fine
    sample), finds domain ends by bisection, and builds arrowheads in pixel space (back along
    the tangent, then out to each side), drawn as polygon(A, tip, B, tip).
  - Closed or open dot: the bisected end is snapped to the simplest nearby number (a fraction,
    a fraction of π, or the square root of a fraction). Desmos then evaluates the curve there:
    defined means a closed dot, undefined means an open dot.
  - "Ends": arrows only where a branch of the graph leaves for good. Branches are split at
    undefined points and at asymptotes (an off-screen excursion whose peak keeps growing as it
    is zoomed into). "All": an arrow at every place the graph leaves the screen.
  - All generated expressions live in one folder. Settings are kept in the labels of the hidden
    X_{arw…} lists, so they are saved with the graph. Edits made by the script are kept out of the
    undo history.

  Console: desmosArrows.refresh(), desmosArrows.set(id, {arrows: 'ends', dots: true}), desmosArrows.CFG
*/

(function () {
  'use strict';

  const CFG = {
    coarseScreen: 1500,   // samples across the screen for y = f(x) and x = g(y)
    coarseDomain: 4000,   // samples across the domain for parametric and polar curves
    fine: 200,            // samples inside each edge-crossing interval
    maxFine: 8000,
    bisectPts: 40,        // samples per level when bisecting towards a domain end
    bisectLevels: 4,
    jumpPx: 3,            // a sample-to-sample step this big (and far bigger than its neighbours) may be a jump
    maxJumps: 150,        // more suspected jumps than this in view: none are marked
    maxRoots: 60,         // denominator zeros followed up per curve (more: none, nice numbers only)
    rootPts: 400,         // samples per round when narrowing down a denominator's zero
    nicePts: 250,         // "nice" numbers checked per curve for holes and single points
    zoomPts: 40,          // samples per level when testing an off-screen excursion for an asymptote
    zoomLevels: 3,
    unboundedPx: 0.5,     // still growing by this much at the last zoom level => asymptote
    lenPx: 16,            // arrowhead length along the curve, px (at default thickness)
    halfPx: 8,            // arrowhead half-width, px
    defaultLW: 2.5,
    defaultPointSize: 12, // end-dot size at default thickness (Desmos's own points are 9)
    polarDefault: [0, 12 * Math.PI],
    paramDefault: [0, 1],
    debounceMs: 50,       // redraw delay when the extension's setting is not available
    timeoutMs: 3000,
    chunk: 9000,          // Desmos lists hold at most 10000 entries
    defaults: { arrows: 'none', dots: false, arrowSize: null, dotSize: null },
    hideFolderDefault: true,
  };
  // The extension's popup setting arrives as <html data-arw-hide-folder="1|0">, set by bridge.js
  const hideFolder = () => {
    const v = document.documentElement.dataset.arwHideFolder;
    return v === undefined ? CFG.hideFolderDefault : v === '1';
  };
  // "Mark jumps and holes" arrives as <html data-arw-jumps="1|0">; on unless switched off
  const markJumps = () => document.documentElement.dataset.arwJumps !== '0';
  // automatic sizes follow the curve's line width
  const autoArrow = (lw) => CFG.lenPx * Math.max(0.6, Math.pow(lw / CFG.defaultLW, 0.75));
  const autoDot = (lw) => (lw > CFG.defaultLW ? (CFG.defaultPointSize * lw) / CFG.defaultLW : CFG.defaultPointSize);

  const P = 'arw_';
  const FOLDER = P + 'folder';
  const NOTE = P + 'note';
  const NOTE_TEXT =
    'Arrows & end dots: made by the Arrows & End Dots for Desmos browser extension. ' +
    'Turn them on per curve in its style menu, under the line style: arrows None / Ends / All, and end dots on or off. ' +
    'Everything in this folder is generated and is redrawn whenever you pan, zoom or edit, but only while the add-on is running. ' +
    'Without it, the arrows and dots stay exactly as last drawn, so a shared graph still shows them. ' +
    'Please do not edit these by hand. Each hidden X_arw list stores one curve\'s settings in its label.';

  // ---------- small helpers ----------
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const isOurs = (e) => String(e.id).startsWith(P);
  // Numbers as LaTeX. num is exact, for values Desmos must evaluate at exactly (a domain end such
  // as -4/3 or 2π must stay inside "x <= -4/3"); fmt keeps 15 significant digits, for drawing.
  // Very large and very small numbers become m·10^k: Desmos would read "1e+30" as 1·e + 30.
  const num = (n) => {
    if (!isFinite(n)) return '0';
    const s = String(n);
    const m = /^(-?[\d.]+)e([+-]\d+)$/.exec(s);
    return m ? `${m[1]}\\cdot10^{${+m[2]}}` : s;
  };
  const fmt = (n) => (isFinite(n) ? num(+n.toPrecision(15)) : '0');
  const pt = (p) => `\\left(${fmt(p[0])},${fmt(p[1])}\\right)`;
  const list = (a) => `\\left[${a.join(',')}\\right]`;
  const linspace = (a, b, k) => Array.from({ length: k + 1 }, (_, j) => a + ((b - a) * j) / k);
  const finite = (x, y) => isFinite(x) && isFinite(y);

  function quiet(fn) {   // keep the add-on's edits out of the undo history
    const c = Calc.controller;
    const ok = c && typeof c.pushWithHistoryReplacement === 'function';
    if (ok) c.pushWithHistoryReplacement();
    try { fn(); } finally { if (ok) c.popWithHistoryReplacement(); }
  }

  function idsFor(id) {
    let san = String(id).replace(/[^A-Za-z0-9]/g, '');
    if (!san) san = 'h' + Math.abs([...String(id)].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) | 0, 7));
    return { x: `${P}x_${id}`, a: `${P}a_${id}`, c: `${P}c_${id}`, o: `${P}o_${id}`, v: `X_{arw${san}}` };
  }
  const encode = (s) => `arrows=${s.arrows};dots=${s.dots ? 1 : 0}` +
    (s.arrowSize ? `;as=${s.arrowSize}` : '') + (s.dotSize ? `;ds=${s.dotSize}` : '');
  function decode(label) {
    const g = (re) => re.exec(label || '');
    const m = g(/arrows=(none|ends|all)/), d = g(/dots=(\d)/), as = g(/as=([\d.]+)/), ds = g(/ds=([\d.]+)/);
    return {
      arrows: m ? m[1] : 'none', dots: !!(d && d[1] === '1'),
      arrowSize: as ? +as[1] : null, dotSize: ds ? +ds[1] : null,
    };
  }
  const active = (s) => s && (s.arrows !== 'none' || s.dots);

  // ---------- which expressions are curves, and how to sample them ----------
  function parseCurve(e) {
    if (!e || e.type !== 'expression' || !e.latex) return null;
    const an = Calc.expressionAnalysis && Calc.expressionAnalysis[e.id];
    if (an && (an.isError || !an.isGraphable)) return null;
    const L = e.latex.trim();
    let m;
    if ((m = L.match(/^y=([\s\S]+)$/))) return { kind: 'fx', ex: m[1] };
    if ((m = L.match(/^x=([\s\S]+)$/))) return { kind: 'fy', ex: m[1] };
    if ((m = L.match(/^r=([\s\S]+)$/))) return { kind: 'polar', ex: m[1], dom: e.polarDomain, def: CFG.polarDefault };
    if ((m = L.match(/^([A-Za-z](?:_\{?[A-Za-z0-9]+\}?)?)\\left\(x\\right\)=/)))
      return { kind: 'fx', ex: `${m[1]}\\left(x\\right)` };
    const bare = L.replace(/\\left\\\{[\s\S]*?\\right\\\}/g, '');
    if (/^\\left\(/.test(L) && /\\right\)$/.test(L) && /(^|[^A-Za-z\\])t([^A-Za-z]|$)/.test(L))
      return { kind: 'param', ex: L, dom: e.parametricDomain, def: CFG.paramDefault };
    // a bare expression in x (but not an inequality; "\\le" must not match inside "\\left")
    if (!/=|<|>|\\[lg]e(?![A-Za-z])|\\[lg]eq(?![A-Za-z])/.test(bare) && /(^|[^A-Za-z\\])x([^A-Za-z]|$)/.test(bare)) return { kind: 'fx', ex: L };
    return null;   // implicit curves, inequalities, points, etc.
  }

  // join([body for var = X[2...]], X[1]): X[1] is a fresh number each time, so every
  // evaluation is recognisable and the value always changes.
  const listOf = (body, variable, v) =>
    `\\operatorname{join}\\left(\\left[${body}\\operatorname{for}${variable}=${v}\\left[2...\\right]\\right],${v}\\left[1\\right]\\right)`;
  // the curve's own variable
  const VAR = { fx: 'x', fy: 'y', param: 't', polar: '\\theta' };
  function helperLatex(kind, ex, v) {
    const h = (body, variable) => listOf(body, variable, v);
    const g = `\\left(${ex}\\right)`;
    switch (kind) {
      case 'fx': return { y: h(g, 'x') };
      case 'fy': return { x: h(g, 'y') };
      case 'polar': return {
        x: h(`${g}\\cos\\left(\\theta\\right)`, '\\theta'),
        y: h(`${g}\\sin\\left(\\theta\\right)`, '\\theta'),
      };
      case 'param': return { x: h(`${ex}.x`, 't'), y: h(`${ex}.y`, 't') };
    }
    return {};
  }

  // ---------- evaluation slots ----------
  const slots = new Map();
  let generation = 0, nonce = 0, slotSeq = 0;

  function slotFor(id, curve, dens) {
    const what = `${curve.kind}|${curve.ex}|${dens.map((d) => d.d).join('|')}`, key = `${generation}|${what}`;
    let s = slots.get(id);
    if (s && s.key === key) return s;
    // a rebuild (setState) stops Desmos evaluating the old helpers, so the slot is made again; a
    // curve it already couldn't evaluate stays skipped rather than waiting out the timeout again
    const dead = !!s && s.dead && s.what === what;
    if (s) dropSlot(id);
    const n = idsFor(id);
    // a list variable of its own: Desmos can't remove a HelperExpression, so the old slot's helpers
    // stay in the graph; with their list gone they fail at once instead of re-evaluating every sample
    const v = n.v.replace(/\}$/, `n${++slotSeq}}`);
    const hl = helperLatex(curve.kind, curve.ex, v);
    s = {
      key, what, xId: n.x, v, fails: 0, dead,
      hx: hl.x ? Calc.HelperExpression({ latex: hl.x }) : null,
      hy: hl.y ? Calc.HelperExpression({ latex: hl.y }) : null,
      // each denominator, evaluated at the same points as the curve (for finding holes)
      hd: dens.map((d) => Calc.HelperExpression({ latex: listOf(`\\left(${d.d}\\right)`, VAR[curve.kind], v) })),
    };
    slots.set(id, s);
    return s;
  }
  function dropSlot(id) {
    const s = slots.get(id);
    if (!s) return;
    if (s.hx) s.hx.unobserveAll();
    if (s.hy) s.hy.unobserveAll();
    dropDens(s);
    slots.delete(id);
  }

  function dropDens(s) { s.hd.forEach((h) => h.unobserveAll()); s.hd = []; }

  function sampleRaw(slot, sLatex, n) {
    const tag = ++nonce;
    // after: a denominator helper is given only a moment more than the curve's own helpers (one
    // that Desmos can't evaluate, such as one using a sum's index, must not hold up the redraw)
    const wait = (h, after) => new Promise((resolve) => {
      if (!h) return resolve(null);
      let done = false;
      const ok = () => { const v = h.listValue; return v && v.length === n + 1 && v[n] === tag; };
      const fin = (v) => { if (done) return; done = true; clearTimeout(t); h.unobserve('listValue'); resolve(v); };
      const give = () => fin(ok() ? h.listValue.slice(0, n) : undefined);
      const t = setTimeout(give, CFG.timeoutMs);
      if (after) after.then(() => setTimeout(give, 250));
      h.observe('listValue', () => { if (ok()) fin(h.listValue.slice(0, n)); });
    });
    const main = Promise.all([wait(slot.hx), wait(slot.hy)]);
    const p = Promise.all([main, ...slot.hd.map((h) => wait(h, main))]).then(([xy, ...d]) => [...xy, ...d]);
    quiet(() => Calc.setExpression({
      id: slot.xId,
      latex: `${slot.v}=\\operatorname{join}\\left(\\left[${tag}\\right],${sLatex}\\right)`,
    }));
    return p;
  }

  // the curve at the points s, and its denominators there (d, one array each, or null)
  async function sample(slot, s, coarse) {
    const reqs = [];
    if (coarse) reqs.push([`${num(coarse.a)}+${num(coarse.d)}\\cdot\\left[0...${coarse.N}\\right]`, s]);
    else for (let o = 0; o < s.length; o += CFG.chunk) { const part = s.slice(o, o + CFG.chunk); reqs.push([list(part.map(num)), part]); }
    let X = [], Y = [], D = slot.hd.map(() => []);
    for (const [latex, part] of reqs) {
      const [hx, hy, ...hd] = await sampleRaw(slot, latex, part.length);
      if (hx === undefined || hy === undefined) return null;
      X = X.concat(hx || part); Y = Y.concat(hy || part);
      // a denominator Desmos can't evaluate this way: stop asking for it
      if (hd.some((v) => !v)) { dropDens(slot); D = null; }
      if (D && D.length === hd.length) hd.forEach((v, k) => { D[k] = D[k].concat(v); });
    }
    return { s, x: X, y: Y, d: D && D.length ? D : null };
  }

  async function runJobs(slot, jobs) {
    let act = jobs.filter((j) => !j.done);
    while (act.length) {
      const reqs = act.map((j) => j.request());
      const res = await sample(slot, reqs.flat());
      if (!res) return false;
      let o = 0;
      act.forEach((j, k) => {
        const n = reqs[k].length;
        j.consume(reqs[k], res.x.slice(o, o + n), res.y.slice(o, o + n), res.d && res.d.map((D) => D.slice(o, o + n)));
        o += n;
      });
      act = act.filter((j) => !j.done);
    }
    return true;
  }

  // numeric value of a domain bound such as "2\pi"
  const numHelpers = new Map();
  function evalNum(latex) {
    if (latex == null || String(latex).trim() === '') return Promise.resolve(NaN);
    const v = Number(latex);
    if (isFinite(v)) return Promise.resolve(v);
    let h = numHelpers.get(latex);
    if (!h) { h = Calc.HelperExpression({ latex }); numHelpers.set(latex, h); }
    // once a value has had its first full wait, it isn't waited for again (one that isn't a
    // number would otherwise hold up every redraw by a second)
    return new Promise((res) => {
      if (isFinite(h.numericValue) || h.arwWaited) return res(h.numericValue);
      const t = setTimeout(() => { h.unobserve('numericValue'); h.arwWaited = true; res(h.numericValue); }, 1000);
      h.observe('numericValue', () => { clearTimeout(t); h.unobserve('numericValue'); h.arwWaited = true; res(h.numericValue); });
    });
  }
  async function domainOf(curve) {
    const d = curve.dom || {};
    const [a, b] = await Promise.all([evalNum(d.min), evalNum(d.max)]);
    return [isFinite(a) ? a : curve.def[0], isFinite(b) ? b : curve.def[1]];
  }

  // ---------- "nice" numbers for deciding open vs closed ends ----------
  function simplest(lo, hi, depth) {   // simplest fraction in [lo, hi], 0 < lo <= hi
    const fl = Math.floor(lo);
    if (fl === lo) return [fl, 1];
    if (fl + 1 <= hi) return [fl + 1, 1];
    if (depth > 40) return null;
    const r = simplest(1 / (hi - fl), 1 / (lo - fl), depth + 1);
    return r && [fl * r[0] + r[1], r[0]];
  }
  function simplestIn(lo, hi) {
    if (lo > hi) [lo, hi] = [hi, lo];
    if (lo <= 0 && hi >= 0) return [0, 1];
    if (hi < 0) { const r = simplest(-hi, -lo, 0); return r && [-r[0], r[1]]; }
    return simplest(lo, hi, 0);
  }
  // The numbers in a curve's restrictions and piecewise conditions ({0 <= x <= 7π/6}, {x < 1.37: …}),
  // evaluated by Desmos itself: an end or jump at one of them is tested at exactly that value.
  // Computing 7π/6 here can land one unit in the last place away from Desmos's value, on the
  // wrong side of the end.
  function splitTop(str, re) {   // split at matches of re that are outside brackets
    const out = [];
    let depth = 0, from = 0;
    for (let i = 0; i < str.length; i++) {
      const rest = str.slice(i);
      if (rest.startsWith('\\left')) { depth++; i += 4; continue; }
      if (rest.startsWith('\\right')) { depth--; i += 5; continue; }
      const ch = str[i];
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
      else if (depth === 0) {
        const m = re.exec(rest);
        if (m && m.index === 0) { out.push(str.slice(from, i)); from = i + m[0].length; i = from - 1; }
      }
    }
    out.push(str.slice(from));
    return out;
  }
  const CMP = /^(?:\\le(?:q)?(?![A-Za-z])|\\ge(?:q)?(?![A-Za-z])|\\lt(?![A-Za-z])|\\gt(?![A-Za-z])|<|>|=)/;
  // The names in LaTeX: commands (\\frac, \\theta), \\operatorname{…}, and letters with any subscript
  // (x, x_{1}). Desmos names are single letters, so "kx" is k times x.
  const TOK = /\\operatorname\{[^{}]*\}|\\[A-Za-z]+(?:_\{[^{}]*\}|_[A-Za-z0-9])?|[A-Za-z](?:_\{[^{}]*\}|_[A-Za-z0-9])?/g;
  const usesVar = (latex, v) => (latex.match(TOK) || []).includes(v);
  async function boundsOf(latex, v) {
    const ops = new Set();
    for (const m of latex.matchAll(/\\left\\\{([\s\S]*?)\\right\\\}/g)) {
      for (const part of splitTop(m[1], /^[,:]/)) {
        const sides = splitTop(part, CMP);
        if (sides.length > 1) sides.forEach((t) => { t = t.trim(); if (t && !usesVar(t, v)) ops.add(t); });
      }
    }
    const vals = await Promise.all([...ops].map(evalNum));
    return vals.filter(isFinite);
  }

  function candidates(a, b, bounds) {
    const w = Math.max(Math.abs(b - a), 1e-12 * Math.max(1, Math.abs(a)));
    const lo = Math.min(a, b) - w, hi = Math.max(a, b) + w;
    const exact = (bounds || []).filter((v) => v >= lo && v <= hi);
    if (exact.length) return exact;
    const out = [];
    const r = simplestIn(lo, hi);
    if (r && r[1] <= 1000) out.push(r[0] / r[1]);
    const rp = simplestIn(lo / Math.PI, hi / Math.PI);
    if (rp && rp[0] !== 0 && rp[1] <= 48) out.push((rp[0] / rp[1]) * Math.PI);
    if (lo > 0) {
      const rs = simplestIn(lo * lo, hi * hi);
      if (rs && rs[1] <= 100) out.push(Math.sqrt(rs[0] / rs[1]));
    }
    if (hi < 0) {
      const rs = simplestIn(hi * hi, lo * lo);
      if (rs && rs[1] <= 100) out.push(-Math.sqrt(rs[0] / rs[1]));
    }
    return out;
  }

  // simple numbers in [a, b], where holes and jumps usually are: fractions with small
  // denominators (or round decimals on a wide view) and fractions of π
  const gcd = (p, q) => { while (q) [p, q] = [q, p % q]; return p; };
  function niceNumbers(a, b, max) {
    const out = [], w = b - a;
    // each integer n in [lo, hi], counted with a separate counter: far from 0, n + 1 can round
    // back to n, and n++ would never end; a range with far too many is skipped
    const ints = (lo, hi, fn) => {
      lo = Math.ceil(lo); hi = Math.floor(hi);
      if (!(hi - lo <= 4 * max)) return;
      for (let i = 0; i <= hi - lo; i++) fn(lo + i);
    };
    const q = Math.min(60, Math.floor(Math.sqrt(max / (0.31 * w))));
    if (q >= 1) {
      for (let d = 1; d <= q; d++)
        ints(a * d, b * d, (n) => { if (gcd(Math.abs(n), d) === 1) out.push(n / d); });
    } else {
      const per = Math.pow(10, Math.ceil(Math.log10(w / max)));   // step 10, 100, ...
      ints(a / per, b / per, (n) => out.push(n * per));
    }
    // decimals on the view's own scale (0.73 when zoomed in on it); n / 10^k, not n * 10^-k,
    // so 0.73 is the same number Desmos reads from "0.73"
    const k = Math.ceil(Math.log10((3 * w) / max));
    if (k < 0) {
      const inv = Math.pow(10, -k);
      ints(a * inv, b * inv, (n) => out.push(n / inv));
    }
    for (let n = 2; n <= 200; n++) {   // square roots
      const r = Math.sqrt(n);
      if (r % 1 === 0) continue;
      if (r >= a && r <= b) out.push(r);
      if (-r >= a && -r <= b) out.push(-r);
    }
    for (const d of [1, 2, 3, 4, 6, 12]) {
      if ((w * d) / Math.PI > max / 3) break;
      ints((a * d) / Math.PI, (b * d) / Math.PI, (n) => { if (n !== 0 && gcd(Math.abs(n), d) === 1) out.push((n * Math.PI) / d); });
    }
    return out;
  }

  // The expressions in a curve's LaTeX that make it undefined where they are zero, and that
  // contain its variable: where one is zero, the curve may have a hole.
  //  - the denominator of each \frac{…}{…}
  //  - the base of a negative power, x^{-1} or (…)^{-2}
  //  - the argument of a log: ln(u), log(u), log_b(u) (0·ln 0 is a hole, as in (x − e) ln(|x − e|))
  //  - the hidden denominators of tan and sec (cos), cot and csc (sin), coth and csch (sinh)
  //  - the same inside functions defined in other expressions, f(t) = … or g(a, b) = …, with the
  //    call's arguments put in
  function group(str, i) {   // the {…} group starting at str[i]: [content, index after it]
    if (str[i] !== '{') return null;
    for (let j = i, depth = 0; j < str.length; j++) {
      if (str[j] === '{') depth++;
      else if (str[j] === '}' && --depth === 0) return [str.slice(i + 1, j), j + 1];
    }
    return null;
  }
  // the \left( … \right) (or \left| … \right|) starting at str[i]: [content, index after it]
  function paren(str, i, open = '(') {
    if (!str.startsWith('\\left' + open, i)) return null;
    for (let j = i + 6, depth = 1; j < str.length; j++) {
      if (str.startsWith('\\left', j)) { depth++; j += 4; }
      else if (str.startsWith('\\right', j) && --depth === 0) return [str.slice(i + 6, j), j + 7];
    }
    return null;
  }
  const reEsc = (t) => t.replace(/[\\{}^$.*+?()[\]|]/g, '\\$&');
  const SUB = '(?:_\\{[A-Za-z0-9]+\\}|_[A-Za-z0-9])?';
  const NAME = `[A-Za-z]${SUB}`, PARAM = `(?:[A-Za-z]|\\\\[A-Za-z]+)${SUB}`;   // parameters may be Greek
  const DEF = new RegExp(`^(${NAME})\\\\left\\((${PARAM}(?:,${PARAM})*)\\\\right\\)=([\\s\\S]+)$`);
  // the variables a sum, product or list comprehension introduces (Σ_{n=1}…, for n = …)
  const boundVars = (latex) => [...latex.matchAll(/\\(?:sum|prod)_\{([^{}=]+)=|\\operatorname\{for\}([^=]+)=/g)].map((m) => (m[1] || m[2]).trim());
  function functionDefs() {   // name -> { params, body } for every f(t) = … or g(a, b) = … in the graph
    const defs = new Map();
    for (const e of Calc.getExpressions()) {
      const m = e.type === 'expression' && e.latex && DEF.exec(e.latex.trim());
      if (m) defs.set(m[1], { params: m[2].split(','), body: m[3] });
    }
    return defs;
  }
  // each is { d, cond }: cond when it sits in a piecewise definition, where the branch it is in may
  // not apply
  function denominators(latex, v, defs = functionDefs(), depth = 0, cond = false) {
    const out = new Map(), bound = boundVars(latex);
    cond = cond || latex.includes('\\left\\{');
    const add = (d, c = cond) => {
      const abs = d && paren(d, 0, '|');   // |u| is zero where u is, and u changes sign there
      if (abs && abs[1] === d.length) d = abs[0];
      if (!d || !usesVar(d, v) || bound.some((b) => usesVar(d, b))) return;
      out.set(d, { d, cond: c || (out.get(d) || {}).cond || false });
    };
    // a name as a whole token: not the end of a command (\max) or of \operatorname{…}, not a
    // subscript, and not followed by one (x_{1} is another name); a letter before it is a product
    const at = (name) => new RegExp(name.startsWith('\\') ? `${reEsc(name)}(?![A-Za-z_])`
      : `(?<!\\\\[A-Za-z]*|_\\{?|\\\\operatorname\\{[A-Za-z]*)${reEsc(name)}(?!_)`, 'g');
    for (let i = latex.indexOf('\\frac'); i >= 0; i = latex.indexOf('\\frac', i + 5)) {
      const top = group(latex, i + 5), bottom = top && group(latex, top[1]);
      if (bottom) add(bottom[0]);
    }
    for (let i = latex.indexOf('\\left('); i >= 0; i = latex.indexOf('\\left(', i + 6)) {
      const p = paren(latex, i);
      if (p && latex.startsWith('^{-', p[1])) add(`\\left(${p[0]}\\right)`);
    }
    for (const m of latex.matchAll(at(v))) if (latex.startsWith('^{-', m.index + v.length)) add(v);
    for (const m of latex.matchAll(/\\(?:ln|log(?:_\{[^{}]*\}|_[A-Za-z0-9])?)(?=\\left\()/g)) {
      const p = paren(latex, m.index + m[0].length);
      if (p) add(p[0]);
    }
    const hidden = { tan: 'cos', sec: 'cos', cot: 'sin', csc: 'sin', coth: 'sinh', csch: 'sinh' };
    for (const m of latex.matchAll(/\\(?:operatorname\{)?(tan|sec|cot|csc|coth|csch)\}?(?=\\left\()/g)) {
      const p = paren(latex, m.index + m[0].length);
      if (p) add(`\\${hidden[m[1]]}\\left(${p[0]}\\right)`);
    }
    if (depth < 2) {
      for (const [name, f] of defs) {
        for (const m of latex.matchAll(at(name))) {
          const p = paren(latex, m.index + name.length);
          if (!p) continue;
          const args = splitTop(p[0], /^,/);
          if (args.length !== f.params.length) continue;
          // the definition's own trouble spots, with the call's arguments in place of its
          // parameters (token by token, so k t becomes k(arg) too)
          const body = f.body.replace(TOK, (tk) => {
            const j = f.params.indexOf(tk);
            return j < 0 ? tk : `\\left(${args[j]}\\right)`;
          });
          for (const d of denominators(body, v, defs, depth + 1, cond)) add(d.d, d.cond);
        }
      }
    }
    return [...out.values()].slice(0, 8);
  }
  // the 2m + 1 doubles nearest c (c itself and m either side)
  const F64 = new Float64Array(1), I64 = new BigInt64Array(F64.buffer);
  function doublesAround(c, m) {
    F64[0] = c;
    const bits = I64[0], out = [];
    for (let k = -m; k <= m; k++) { I64[0] = bits + BigInt(k); if (isFinite(F64[0])) out.push(F64[0]); }
    return out;
  }

  // ---------- one curve ----------
  async function computeCurve(en, V) {
    const empty = { en, arrows: [], closed: [], open: [] };
    const e = en.expr, st = en.settings;
    const curve = parseCurve(e);
    if (!curve || e.hidden) return empty;
    const lw = parseFloat(e.lineWidth) || CFG.defaultLW;
    const dens = st.dots ? denominators(e.latex, VAR[curve.kind]) : [];
    const slot = slotFor(en.id, curve, dens);
    const bounds = st.dots ? await boundsOf(e.latex, VAR[curve.kind]) : [];

    let a, b, N;
    if (curve.kind === 'fx') { a = V.L; b = V.R; N = CFG.coarseScreen; }
    else if (curve.kind === 'fy') { a = V.B; b = V.T; N = CFG.coarseScreen; }
    else { [a, b] = await domainOf(curve); N = CFG.coarseDomain; }
    if (!(b > a)) return empty;
    const fa = a, fd = (b - a) / N;   // sent exactly (num), so these are the points Desmos uses
    const s0 = Array.from({ length: N + 1 }, (_, i) => fa + i * fd);
    if (slot.dead) return empty;
    const C = await sample(slot, s0, { a: fa, d: fd, N });
    if (!C) {
      // no answer at all (a list-valued curve such as x + [1,2,3], which the helper can't
      // evaluate): after two tries, stop asking until the expression changes, so the other
      // curves are not held up by the timeout on every redraw
      const h = slot.hx || slot.hy;
      if (h && h.listValue === undefined && ++slot.fails >= 2) slot.dead = true;
      return empty;
    }
    slot.fails = 0;

    // exits are found against a box 0.5 px inside the screen (so a y = f(x) curve sampled from
    // edge to edge still leaves it at both sides); arrow tips then go exactly on the screen edge,
    // so none of the curve shows beyond them
    const box = { x0: V.L + 0.5 / V.sx, x1: V.R - 0.5 / V.sx, y0: V.B + 0.5 / V.sy, y1: V.T - 0.5 / V.sy };
    const edge = { x0: V.L, x1: V.R, y0: V.B, y1: V.T };
    const ins = (x, y) => finite(x, y) && x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1;
    const onScreen = (x, y) => finite(x, y) && x >= V.L && x <= V.R && y >= V.B && y <= V.T;
    const cx = (V.L + V.R) / 2, cy = (V.B + V.T) / 2;
    const dist = (x, y) => Math.hypot((x - cx) * V.sx, (y - cy) * V.sy);
    const fin = (i) => finite(C.x[i], C.y[i]);
    const frac = (i, s) => i + (s - C.s[i]) / (C.s[i + 1] - C.s[i]);
    // how far apart two points of the curve are, in pixels, for finding jumps and holes: for
    // y = f(x) and x = g(y) only the function's value counts; for parametric and polar curves, both
    const isX = curve.kind === 'fx', isY = curve.kind === 'fy';
    const gap = (p, q) => (isX ? Math.abs(p[1] - q[1]) * V.sy : isY ? Math.abs(p[0] - q[0]) * V.sx
      : Math.hypot((p[0] - q[0]) * V.sx, (p[1] - q[1]) * V.sy));

    const crossings = [], breaks = [], closed = [], open = [];
    const addCross = (key, seg) =>
      crossings.push({ key, seg, exit: ins(seg[0], seg[1]) && !ins(seg[2], seg[3]) });

    const jobs = [];
    const nCross = [];
    // a single undefined sample between defined ones (a sample that lands exactly on a hole) is
    // not a domain end: it is left to the hole check below
    // (on a parametric or polar curve, only if the samples either side are close together on the
    // screen: they can be far apart, and a visible gap holding one sample is not a hole)
    const lone = (k) => k > 0 && k < N && !fin(k) && fin(k - 1) && fin(k + 1) &&
      (isX || isY || gap([C.x[k - 1], C.y[k - 1]], [C.x[k + 1], C.y[k + 1]]) < 2);
    const holes = [];
    for (let i = 0; i < N; i++) {
      const f0 = fin(i), f1 = fin(i + 1);
      if (f0 && f1) { if (ins(C.x[i], C.y[i]) !== ins(C.x[i + 1], C.y[i + 1])) nCross.push(i); }
      else if (lone(i + 1)) { breaks.push(i + 1); holes.push(C.s[i + 1]); }
      else if (lone(i)) continue;
      else if (f0 !== f1) jobs.push(endJob(i));
      else breaks.push(i + 0.5);
    }
    const k = Math.max(2, Math.min(CFG.fine, Math.floor(CFG.maxFine / Math.max(1, nCross.length)) - 1));
    for (const i of nCross) jobs.push(crossJob(i, k));

    // is the step from sample j to j+1 a jump: big, and far bigger than the steps either side?
    function fineJump(x, y, j) {
      const g = (q) => (finite(x[q], y[q]) && finite(x[q + 1], y[q + 1]) ? gap([x[q], y[q]], [x[q + 1], y[q + 1]]) : NaN);
      const d = g(j);
      const side = [j - 1, j + 1].filter((q) => q >= 0 && q + 1 < x.length).map(g).filter(isFinite);
      return side.length > 0 && d > CFG.jumpPx && d > 8 * Math.max(...side);
    }

    function crossJob(i, kk) {
      return {
        done: false,
        request: () => linspace(C.s[i], C.s[i + 1], kk),
        consume(s, x, y) {
          let seg = [C.x[i], C.y[i], C.x[i + 1], C.y[i + 1]], key = i + 0.5, at = -1;
          for (let j = 0; j < kk; j++) {
            if (finite(x[j], y[j]) && finite(x[j + 1], y[j + 1]) && ins(x[j], y[j]) !== ins(x[j + 1], y[j + 1])) {
              seg = [x[j], y[j], x[j + 1], y[j + 1]]; key = frac(i, (s[j] + s[j + 1]) / 2); at = j; break;
            }
          }
          // a curve that jumps off the screen doesn't cross the edge: Desmos
          // draws no line across the jump, so there is nothing to put an arrow on
          if (at >= 0 && fineJump(x, y, at)) breaks.push(key);
          else addCross(key, seg);
          this.done = true;
        },
      };
    }

    // walk from the defined side towards the undefined side of a domain end
    function endJob(i) {
      const left = fin(i);
      let sa = C.s[left ? i : i + 1], sb = C.s[left ? i + 1 : i];
      let pa = left ? [C.x[i], C.y[i]] : [C.x[i + 1], C.y[i + 1]];
      let level = 0, stage = 'bisect', cands = [];
      // for the open dot: the curve 100δ, 10δ and δ before the end, on its defined side
      const probes = () => {
        const c = cands[0], d = Math.max(Math.abs(c) * 1e-12, (b - a) * 1e-9) * (left ? -1 : 1);
        return [c + 100 * d, c + 10 * d, c + d];
      };
      const job = {
        done: false,
        request: () => (stage === 'bisect' ? linspace(sa, sb, CFG.bisectPts) : [...cands, ...probes()]),
        consume(s, x, y) {
          if (stage === 'cand') {
            const n = cands.length;
            // an inexact zero counts as undefined: Desmos evaluates just beside the true one
            const j = cands.findIndex((c, jj) => finite(x[jj], y[jj]) && !inexact.has(c));
            if (j >= 0) closed.push([x[j], y[j]]);
            else {
              // an open dot only where the curve settles towards a limit (not in an oscillation
              // such as sin(1/x)), and at that limit
              const q = [n, n + 1, n + 2].map((k) => [x[k], y[k]]);
              const gap = (u, v) => Math.hypot((u[0] - v[0]) * V.sx, (u[1] - v[1]) * V.sy);
              if (q.every((u) => finite(u[0], u[1])) && gap(q[2], q[1]) < 1.5 &&
                  (gap(q[2], q[1]) === 0 || gap(q[1], q[0]) > 3 * gap(q[2], q[1]))) {
                const L = q[2];
                open.push(curve.kind === 'fx' ? [cands[0], L[1]] : curve.kind === 'fy' ? [L[0], cands[0]] : L);
              }
            }
            job.done = true;
            return;
          }
          let q = -1;
          for (let j = 0; j < s.length; j++) if (!finite(x[j], y[j])) { q = j; break; }
          if (q <= 0) { job.done = true; breaks.push(frac(i, sb)); return; }
          for (let j = 0; j < q - 1; j++) {
            if (ins(x[j], y[j]) !== ins(x[j + 1], y[j + 1])) {
              const seg = left ? [x[j], y[j], x[j + 1], y[j + 1]] : [x[j + 1], y[j + 1], x[j], y[j]];
              addCross(frac(i, (s[j] + s[j + 1]) / 2), seg);
            }
          }
          sa = s[q - 1]; sb = s[q]; pa = [x[q - 1], y[q - 1]];
          level++;
          const visible = onScreen(pa[0], pa[1]);
          if (!visible || level >= CFG.bisectLevels) {
            breaks.push(frac(i, (sa + sb) / 2));
            if (!visible || !st.dots) { job.done = true; return; }
            cands = candidates(sa, sb, exact);
            if (!cands.length) { closed.push(pa); job.done = true; return; }
            stage = 'cand';
          }
        },
      };
      return job;
    }

    // where a denominator or a log's argument is zero (a possible hole, or a domain end): Desmos
    // evaluates each alongside the curve; a sign change is narrowed down, then the doubles around
    // it are tried, to find the number where Desmos gets exactly 0 (e, ln 2, 0.73…). If there is
    // none, the closest estimate is used and marked inexact: Desmos draws straight through it,
    // but the curve is undefined there. These are tested as exactly as the bounds are.
    const roots = [], inexact = new Set();
    let rootsOk = true;
    if (C.d) {
      const rjobs = [];
      C.d.forEach((D, k) => {
        const A = (i) => Math.abs(D[i]);
        for (let i = 0; i < N; i++) {
          if (D[i] === 0) roots.push(C.s[i]);
          else if (isFinite(D[i]) && isFinite(D[i + 1]) && D[i] * D[i + 1] < 0)
            rjobs.push(rootJob(k, C.s[i], C.s[i + 1], Math.max(A(i), A(i + 1)), 'sign'));
          // touching zero without changing sign, like (x - e)²: a dip in |D| much deeper than a
          // smooth minimum such as x² + 1's
          else if (i > 0 && [D[i - 1], D[i], D[i + 1]].every(isFinite) && D[i - 1] * D[i + 1] > 0 &&
                   A(i) <= A(i - 1) && A(i) < A(i + 1) && A(i) < 0.5 * Math.max(A(i - 1), A(i + 1)))
            rjobs.push(rootJob(k, C.s[i - 1], C.s[i + 1], Math.max(A(i - 1), A(i + 1)), 'min'));
        }
      });
      if (rjobs.length <= CFG.maxRoots) rootsOk = await runJobs(slot, rjobs);
    }
    function rootJob(k, lo, hi, scale, mode) {
      let round = 0, stage = 'narrow', est = 0, tries = [];
      return {
        done: false,
        request: () => (stage === 'narrow' ? linspace(lo, hi, CFG.rootPts) : tries),
        consume(s, x, y, d) {
          const D = d && d[k];
          if (!D) { this.done = true; return; }
          const z = s.findIndex((_, q) => D[q] === 0);
          if (z >= 0) { roots.push(s[z]); this.done = true; return; }
          if (stage === 'exact') {
            // no double where Desmos gets 0: a hole all the same, unless the curve is defined at
            // every double tried and the denominator is in a piecewise definition, whose branch
            // may not apply here
            if (!dens[k].cond || s.some((_, q) => !finite(x[q], y[q]))) { roots.push(est); inexact.add(est); }
            this.done = true;
            return;
          }
          if (mode === 'min') {
            let j = -1;
            for (let q = 0; q < s.length; q++) if (isFinite(D[q]) && (j < 0 || Math.abs(D[q]) < Math.abs(D[j]))) j = q;
            if (j < 0) { this.done = true; return; }
            lo = s[Math.max(0, j - 1)]; hi = s[Math.min(s.length - 1, j + 1)];
            if (++round < 4 && hi - lo > 1e-7 * Math.max(Math.abs(lo), Math.abs(hi), (b - a) * 1e-6)) return;
            if (Math.abs(D[j]) > 1e-6 * scale) { this.done = true; return; }   // a minimum above zero
            est = s[j];
            tries = doublesAround(est, 64);
            if (Math.abs(est) < (b - a) * 1e-9) tries.push(0);
            stage = 'exact';
            return;
          }
          let j = -1;
          for (let q = 0; q + 1 < s.length; q++) if (isFinite(D[q]) && isFinite(D[q + 1]) && D[q] * D[q + 1] < 0) { j = q; break; }
          if (j < 0) { this.done = true; return; }
          lo = s[j]; hi = s[j + 1];
          const dl = D[j], dh = D[j + 1];
          // through infinity (the denominator's own asymptote), not through zero
          if (Math.min(Math.abs(dl), Math.abs(dh)) > scale) { this.done = true; return; }
          if (++round < 4 && hi - lo > 1e-7 * Math.max(Math.abs(lo), Math.abs(hi), (b - a) * 1e-6)) return;
          if (Math.max(Math.abs(dl), Math.abs(dh)) > 1e-3 * scale) { this.done = true; return; }
          est = lo + ((hi - lo) * dl) / (dl - dh);   // secant
          tries = doublesAround(est, 64);
          if (Math.abs(est) < (b - a) * 1e-9) tries.push(0);
          stage = 'exact';
        },
      };
    }

    const exact = [...bounds, ...roots];
    if (!(await runJobs(slot, jobs))) return empty;
    crossings.sort((p, q) => p.key - q.key);

    // jumps, holes and single points inside the domain (with end dots on)
    if (st.dots && markJumps()) {
      const near = (p, q) => gap(p, q) < 1.5;
      // a dot at parameter c for the curve's point p (on a y = f(x) curve, exactly above c)
      const at = (c, p) => (isX ? [c, p[1]] : isY ? [p[0], c] : p);
      const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
      const pt = (x, y, j) => (finite(x[j], y[j]) ? [x[j], y[j]] : null);
      const cs = new Set();
      const fxy = isX || isY;
      const dOf = (c) => Math.max(Math.abs(c) * 1e-12, (b - a) * 1e-9);   // the step either side of c

      // suspected jumps: a step much bigger than the steps either side; bisect, and if the gap
      // does not shrink it is a jump
      const step = (i) => (fin(i) && fin(i + 1) ? gap([C.x[i], C.y[i]], [C.x[i + 1], C.y[i + 1]]) : 0);
      const sus = [];
      for (let i = 0; i < N; i++) {
        const d = step(i);
        if (d > CFG.jumpPx && d > 4 * Math.max(i > 0 ? step(i - 1) : 0, i + 1 < N ? step(i + 1) : 0)) sus.push(i);
      }
      // too many jumps to follow up: mark none rather than only some (holes are still marked)
      const tooMany = sus.length > CFG.maxJumps;
      const bjobs = (tooMany ? [] : sus).map((i) => {
        let lo = C.s[i], hi = C.s[i + 1], lvl = 0;
        const job = {
          done: false,
          request: () => linspace(lo, hi, CFG.bisectPts),
          consume(s, x, y) {
            let best = -1, bd = 0;
            for (let j = 0; j + 1 < s.length; j++) {
              if (!finite(x[j], y[j]) || !finite(x[j + 1], y[j + 1])) continue;
              const d = gap([x[j], y[j]], [x[j + 1], y[j + 1]]);
              if (d > bd) { bd = d; best = j; }
            }
            if (best < 0 || bd < CFG.jumpPx) { job.done = true; return; }   // smooth after all
            lo = s[best]; hi = s[best + 1];
            if (++lvl >= CFG.bisectLevels) {
              const cands = candidates(lo, hi, exact);
              cs.add(cands.length ? cands[0] : (lo + hi) / 2);
              job.done = true;
            }
          },
        };
        return job;
      });
      // a timeout here costs only the jump and hole dots, not the curve's arrows and end dots
      const ok = rootsOk && (!bjobs.length || (await runJobs(slot, bjobs)));
      if (ok) for (const c of [...niceNumbers(a, b, CFG.nicePts), ...exact, ...holes]) cs.add(c);

      // look at each point and either side of it, at three distances: a one-sided limit is
      // settled if the values agree to within 1.5 px and the differences shrink towards c
      // (they don't at a log asymptote, however flat it looks, or in an oscillation)
      // on a parametric or polar curve, only inside the domain: the helper evaluates past its ends
      const inA = fxy ? a : a + 100 * dOf(a), inB = fxy ? b : b - 100 * dOf(b);
      const pts = [...cs].filter((c) => c >= inA && c <= inB);
      const settled = (f3, f2, f1) => near(f1, f2) && (gap(f1, f2) === 0 || gap(f3, f2) > 3 * gap(f2, f1));
      const pjob = {
        done: false,
        request: () => pts.flatMap((c) => { const d = dOf(c); return [c - 100 * d, c - 10 * d, c - d, c, c + d, c + 10 * d, c + 100 * d]; }),
        consume(s, x, y) {
          pts.forEach((c, k) => {
            const [l3, l2, l1, y0, r1, r2, r3] = [0, 1, 2, 3, 4, 5, 6].map((j) => pt(x, y, 7 * k + j));
            if (![l3, l2, l1, r1, r2, r3].every(Boolean) || !settled(l3, l2, l1) || !settled(r3, r2, r1)) return;
            if (near(l1, r1)) {   // the curve runs through c
              const L = mid(l1, r1);
              if (!y0 || inexact.has(c)) open.push(at(c, L));
              else if (!near(y0, L)) { open.push(at(c, L)); closed.push(at(c, y0)); }
              return;
            }
            // a jump at c
            const i = Math.min(N - 1, Math.max(0, Math.floor(((c - a) / (b - a)) * N)));
            breaks.push(frac(i, c));
            if (tooMany) return;
            if (y0 && near(y0, l1)) { closed.push(at(c, l1)); open.push(at(c, r1)); }
            else if (y0 && near(y0, r1)) { closed.push(at(c, r1)); open.push(at(c, l1)); }
            else { open.push(at(c, l1), at(c, r1)); if (y0) closed.push(at(c, y0)); }
          });
          pjob.done = true;
        },
      };
      if (ok && pts.length) await runJobs(slot, [pjob]);
    }

    // "Ends": find off-screen excursions that are really asymptotes
    if (st.arrows === 'ends') {
      const zjobs = [];
      for (let c = 0; c + 1 < crossings.length; c++) {
        const c1 = crossings[c], c2 = crossings[c + 1];
        if (!c1.exit || c2.exit) continue;
        if (breaks.some((bk) => bk > c1.key && bk < c2.key)) continue;
        const i0 = Math.floor(c1.key) + 1, i1 = Math.floor(c2.key);
        if (i0 > i1) continue;
        let js = i0;
        for (let j = i0; j <= i1; j++) if (dist(C.x[j], C.y[j]) > dist(C.x[js], C.y[js])) js = j;
        zjobs.push(zoomJob(js));
      }
      function zoomJob(js) {
        let lo = C.s[Math.max(js - 1, 0)], hi = C.s[Math.min(js + 1, N)];
        let best = dist(C.x[js], C.y[js]), lvl = 0;
        return {
          done: false,
          request: () => linspace(lo, hi, CFG.zoomPts),
          consume(s, x, y) {
            if (x.some((v, j) => !finite(v, y[j]))) { breaks.push(js); this.done = true; return; }
            let jj = 0;
            for (let j = 1; j < s.length; j++) if (dist(x[j], y[j]) > dist(x[jj], y[jj])) jj = j;
            const nb = dist(x[jj], y[jj]), inc = nb - best;
            best = Math.max(best, nb);
            lo = s[Math.max(jj - 1, 0)]; hi = s[Math.min(jj + 1, s.length - 1)];
            lvl++;
            if (lvl >= CFG.zoomLevels || best > 1e7) {
              if (inc > CFG.unboundedPx || best > 1e7) breaks.push(js);
              this.done = true;
            }
          },
        };
      }
      await runJobs(slot, zjobs);
    }

    // choose which crossings get arrows
    let chosen = [];
    if (st.arrows === 'all') chosen = crossings;
    else if (st.arrows === 'ends') {
      const ev = [...crossings.map((c) => ({ k: c.key, c })), ...breaks.map((kk) => ({ k: kk }))].sort((p, q) => p.k - q.k);
      let br = [];
      const flush = () => {
        if (br.length) {
          if (!br[0].exit) chosen.push(br[0]);
          const l = br[br.length - 1];
          if (l.exit) chosen.push(l);
        }
        br = [];
      };
      for (const e2 of ev) { if (e2.c) br.push(e2.c); else flush(); }
      flush();
    }
    const arrows = chosen.map((c) => arrowAt(c.seg, ins, edge, V, (st.arrowSize || autoArrow(lw)) * V.k)).filter(Boolean);

    // ends of a parametric or polar domain
    if (st.dots && (curve.kind === 'param' || curve.kind === 'polar')) {
      const p0 = [C.x[0], C.y[0]], p1 = [C.x[N], C.y[N]];
      const same = finite(...p0) && finite(...p1) && Math.hypot((p0[0] - p1[0]) * V.sx, (p0[1] - p1[1]) * V.sy) < 1;
      if (!same) { if (onScreen(...p0)) closed.push(p0); if (onScreen(...p1)) closed.push(p1); }
    }
    const dedupe = (pts) => pts.filter((p, j) => onScreen(p[0], p[1]) &&
      pts.findIndex((q) => Math.hypot((p[0] - q[0]) * V.sx, (p[1] - q[1]) * V.sy) < 1) === j);

    return { en, arrows: st.arrows === 'none' ? [] : arrows, closed: st.dots ? dedupe(closed) : [], open: st.dots ? dedupe(open) : [] };
  }

  function arrowAt([xa, ya, xb, yb], ins, box, V, sizePx) {
    const [p, q] = ins(xa, ya) ? [[xa, ya], [xb, yb]] : [[xb, yb], [xa, ya]];
    const d = [q[0] - p[0], q[1] - p[1]];
    // where the ray from p through q leaves the box: the tip goes exactly on the edge
    let t = Infinity;
    if (d[0] > 0) t = Math.min(t, (box.x1 - p[0]) / d[0]);
    if (d[0] < 0) t = Math.min(t, (box.x0 - p[0]) / d[0]);
    if (d[1] > 0) t = Math.min(t, (box.y1 - p[1]) / d[1]);
    if (d[1] < 0) t = Math.min(t, (box.y0 - p[1]) / d[1]);
    if (!(t >= 0 && t < Infinity)) t = 1;
    const tip = [p[0] + t * d[0], p[1] + t * d[1]];
    let ux = d[0] * V.sx, uy = d[1] * V.sy;
    const len = Math.hypot(ux, uy);
    if (!len) return null;
    ux /= len; uy /= len;
    const Lp = sizePx, Hp = (sizePx * CFG.halfPx) / CFG.lenPx;
    const arm = (sg) => [tip[0] + (-Lp * ux - sg * Hp * uy) / V.sx, tip[1] + (-Lp * uy + sg * Hp * ux) / V.sy];
    return { tip, a: arm(1), b: arm(-1) };
  }

  // ---------- settings, structure and drawing ----------
  const cache = new Map();          // curve id -> {arrows, dots}
  let cachePath = location.pathname;
  // a rebuild put off: one the drawing needs (a curve turned on while its menu was open), or one
  // that only moves the folder back to the end
  let pendingStructure = false, pendingOrder = false;
  let pointerDown = false;
  const menuOpen = () => !!document.querySelector('.dcg-expressions-options-menu');
  // someone is typing (Desmos's math fields are textareas, or on touch layouts an element inside
  // the math field), has a style menu open, or is pressing (a pan, a drag, a long-press, or a
  // click that has just taken the focus from a field): setState would take the focus away, close
  // the menu or cut the gesture short
  const busy = () => {
    const a = document.activeElement;
    return menuOpen() || pointerDown || !!a && (a.tagName === 'TEXTAREA' || a.tagName === 'INPUT' ||
      a.isContentEditable || !!(a.closest && a.closest('.dcg-math-field, .dcg-mq-editable-field')));
  };
  // a rebuild put off is retried every 200 ms until it can run. Waiting for events isn't enough:
  // when a tap on a curve ends the editing, Desmos removes the math field, and Firefox sends no
  // focusout for a focused element that is removed
  let retryTimer = 0;
  function retryPending() {
    if (retryTimer) return;
    retryTimer = setTimeout(() => {
      retryTimer = 0;
      if (pendingStructure ? !menuOpen() : pendingOrder && !busy()) {
        pendingStructure = pendingOrder = false;
        refresh();
      } else if (pendingStructure || pendingOrder) retryPending();
    }, 200);
  }
  // a user expression drawn after the add-on's: a visible curve or region. Points and sliders
  // are left where they are (Desmos draws movable points last anyway, and a point the user put
  // after the folder should stay on top of the dots)
  function coversOurs(e) {
    if (e.type !== 'expression' || e.hidden || !e.latex) return false;
    const an = Calc.expressionAnalysis && Calc.expressionAnalysis[e.id];
    if (an && (an.isError || !an.isGraphable)) return false;
    if (parseCurve(e)) return true;
    const L = e.latex.trim().replace(/^[A-Za-z](?:_\{?[A-Za-z0-9]+\}?)?=/, '');
    return !/^\\left(\(|\[\\left\()/.test(L);
  }

  function rebuild(enabled) {
    const st = Calc.getState();
    // what is drawn now stays until it is redrawn, so a rebuild doesn't make it blink
    const had = new Map(st.expressions.list.filter(isOurs).map((e) => [String(e.id), e]));
    const keep = st.expressions.list.filter((e) => !isOurs(e)).map((e) => {
      if (e.folderId !== FOLDER) return e;
      const c = { ...e }; delete c.folderId; return c;   // put in the add-on's folder by hand
    });
    const ours = [
      // a "secret" folder is left out of the expression list, but its contents still draw
      { type: 'folder', id: FOLDER, title: 'Arrows & end dots (add-on)', collapsed: true, secret: hideFolder() },
      { type: 'text', id: NOTE, folderId: FOLDER, text: NOTE_TEXT },
    ];
    for (const en of enabled) {
      const n = idsFor(en.id), color = en.expr.color || '#000000';
      ours.push(
        { type: 'expression', id: n.x, folderId: FOLDER, color, latex: `${n.v}=\\left[\\right]`, hidden: true, label: encode(en.settings) },
        ...[n.a, n.c, n.o].map((id) => ({ color, latex: '', ...had.get(id), type: 'expression', id, folderId: FOLDER })),
      );
    }
    st.expressions.list = keep.concat(enabled.length ? ours : []);
    // setState resets Desmos's place in its colour rotation, which picks the colour of the next
    // expression you add; keep it (an internal field, so only if it is there)
    const lm = Calc.controller && Calc.controller.listModel;
    const colorIdx = lm && typeof lm.colorIdx === 'number' ? lm.colorIdx : null;
    quiet(() => Calc.setState(st, { allowUndo: true }));
    if (colorIdx !== null && Calc.controller.listModel) Calc.controller.listModel.colorIdx = colorIdx;
    generation++;
  }

  function outputsFor(r) {
    const n = idsFor(r.en.id), e = r.en.expr;
    const lw = parseFloat(e.lineWidth) || CFG.defaultLW;
    const ds = r.en.settings.dotSize;
    const ps = fmt(ds || autoDot(lw));
    const color = e.color || '#000000', op = e.lineOpacity || '';
    const A = r.arrows;
    const poly = A.length
      ? `\\operatorname{polygon}\\left(${list(A.map((q) => pt(q.a)))},${list(A.map((q) => pt(q.tip)))},${list(A.map((q) => pt(q.b)))},${list(A.map((q) => pt(q.tip)))}\\right)`
      : '';
    return [
      { id: n.x, label: encode(r.en.settings) },
      { id: n.a, latex: poly, color, lineStyle: 'SOLID', lineWidth: e.lineWidth || '', lineOpacity: op, fillOpacity: '0' },
      { id: n.c, latex: r.closed.length ? list(r.closed.map(pt)) : '', color, pointStyle: 'POINT', pointSize: ps, pointOpacity: op, dragMode: 'NONE' },
      { id: n.o, latex: r.open.length ? list(r.open.map(pt)) : '', color, pointStyle: 'OPEN', pointSize: ps, pointOpacity: op, dragMode: 'NONE' },
    ];
  }

  async function update() {
    if (location.pathname !== cachePath) { cache.clear(); cachePath = location.pathname; }
    let st = Calc.getState().expressions.list;
    // settings saved in the graph
    for (const e of st) {
      if (isOurs(e) && String(e.id).startsWith(P + 'x_') && e.label) {
        const id = String(e.id).slice(P.length + 2);
        if (!cache.has(id)) cache.set(id, decode(e.label));
      }
    }
    const byId = new Map(st.filter((e) => !isOurs(e)).map((e) => [String(e.id), e]));
    const enabled = [...cache]
      .filter(([id, s]) => active(s) && byId.has(id) && byId.get(id).type === 'expression')
      .map(([id, s]) => ({ id, settings: s, expr: byId.get(id) }));

    const expected = enabled.length ? [FOLDER, NOTE, ...enabled.flatMap((en) => { const n = idsFor(en.id); return [n.x, n.a, n.c, n.o]; })] : [];
    const ours = st.filter(isOurs);
    const ok = ours.length === expected.length &&
      ours.every((e, j) => e.id === expected[j] &&
        (e.id === FOLDER ? !!e.secret === hideFolder() : e.folderId === FOLDER));
    // Desmos draws in list order, and fills an open dot with the background: a curve listed after
    // the folder (Desmos adds new expressions at the end) would show through the dots and cover
    // the arrows. So the folder is kept last, moved there at a quiet moment; meanwhile the drawing
    // goes on. (Labels and movable points are drawn after every curve, so they stay on top.)
    // (only when something is drawn, so adding sliders and points never rebuilds)
    const fi = st.findIndex((e) => e.id === FOLDER);
    const drawn = ours.some((e) => e.type === 'expression' && e.latex && !String(e.id).startsWith(P + 'x_'));
    const stray = st.some((e) => !isOurs(e) && e.folderId === FOLDER);
    const move = ok && (stray || drawn && fi >= 0 && st.slice(fi + 1).some((e) => !isOurs(e) && coversOurs(e)));
    if (!ok || move) {
      if (ok ? busy() : menuOpen()) {
        if (ok) pendingOrder = true; else pendingStructure = true;
        retryPending();
        if (!ok) return;          // the drawing needs the structure
      } else {
        rebuild(enabled);
        await sleep(50);
        st = Calc.getState().expressions.list;
      }
    }
    if (!enabled.length) return;

    const V = exportView || screenView();
    const results = await Promise.all(enabled.map((en) => computeCurve(en, V).catch((err) => {
      console.error('[desmos arrows]', err);
      return { en, arrows: [], closed: [], open: [] };
    })));

    const cur = new Map(Calc.getState().expressions.list.filter(isOurs).map((e) => [String(e.id), e]));
    const changed = [{ id: NOTE, type: 'text', text: NOTE_TEXT }, ...results.flatMap(outputsFor)].filter((u) => {
      const c = cur.get(u.id);
      return !c || Object.keys(u).some((key) => String(c[key] ?? '') !== String(u[key] ?? ''));
    });
    if (changed.length) quiet(() => Calc.setExpressions(changed));
  }

  // the view arrows and dots are computed for: k scales line-width-based sizes (1 on screen)
  function screenView() {
    const gp = Calc.graphpaperBounds;
    const { left: L, right: R, bottom: B, top: T } = gp.mathCoordinates;
    return { L, R, B, T, sx: gp.pixelCoordinates.width / (R - L), sy: gp.pixelCoordinates.height / (T - B), k: 1 };
  }

  // ---------- scheduling ----------
  let lastSig = '', timer = null, running = null, again = false;
  function signature() {
    const g = Calc.graphpaperBounds.mathCoordinates;
    const all = Calc.getExpressions();
    const ex = all.filter((e) => !isOurs(e)).map((e) =>
      [e.id, e.type, e.latex, e.color, e.hidden, e.lineWidth, e.lineOpacity, e.parametricDomain, e.polarDomain]);
    const fi = all.findIndex((e) => e.id === FOLDER);   // a curve dragged past the folder
    return JSON.stringify([g.left, g.right, g.bottom, g.top, ex, all.filter(isOurs).map((e) => e.id), fi, [...cache], location.pathname, hideFolder(), markJumps()]);
  }
  function kick() {   // resolves when the graph is up to date
    if (running) { again = true; return running; }
    running = (async () => {
      try { do { again = false; await update(); } while (again); }
      catch (err) { console.error('[desmos arrows]', err); }
      finally { running = null; }
    })();
    return running;
  }

  // Throttle rather than debounce: while you pan or drag a slider the arrows keep up, redrawing
  // at most once per delay (each redraw reads the latest state, so the final view is always drawn).
  function redrawDelay() {
    const v = parseFloat(document.documentElement.dataset.arwDelay);
    return isFinite(v) && v >= 0 ? v : CFG.debounceMs;
  }
  function schedule() {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      const s = signature();
      if (s === lastSig) return;
      lastSig = s;
      kick();
    }, redrawDelay());
  }
  function refresh() { lastSig = ''; schedule(); }

  // ---------- exported images ----------
  // Desmos's Export Image dialog draws the graph through Calc.asyncScreenshot, at its own size,
  // view and line thickness. For each such picture, arrows and dots are redrawn for the image,
  // the picture is taken, and then they are redrawn for the screen. (The dialog does not redraw
  // its preview when the graph changes, so this cannot loop.)
  let exportView = null;
  let shotQueue = Promise.resolve();

  function viewForShot(o) {
    const gp = Calc.graphpaperBounds;
    const w = +o.width || gp.pixelCoordinates.width, h = +o.height || gp.pixelCoordinates.height;
    let { left: L, right: R, bottom: B, top: T } = o.mathBounds || gp.mathCoordinates;
    const cx = (L + R) / 2, cy = (B + T) / 2;
    const mode = o.mode || 'contain';
    if (mode === 'preserveX' || (mode === 'contain' && w / (R - L) <= h / (T - B))) {
      const half = ((R - L) / 2) * (h / w); B = cy - half; T = cy + half;
    } else if (mode === 'preserveY' || mode === 'contain') {
      const half = ((T - B) / 2) * (w / h); L = cx - half; R = cx + half;
    }   // 'stretch': the bounds as given
    const glw = o.settings && +o.settings.graphLineWidth;
    return { L, R, B, T, sx: w / (R - L), sy: h / (T - B), k: glw > 0 ? glw / CFG.defaultLW : 1 };
  }

  function hookScreenshots() {
    const orig = Calc.asyncScreenshot;
    if (typeof orig !== 'function' || orig.arwHooked) return;
    const hooked = function (opts, cb) {
      if (typeof opts === 'function') { cb = opts; opts = {}; }
      const o = opts || {};
      const anyOn = [...cache.values()].some(active);
      if (!anyOn) return orig.call(Calc, opts, cb);
      shotQueue = shotQueue.then(() => new Promise((done) => {
        let back = null;
        const toScreen = () => {   // back to the screen, once
          if (!back) {
            exportView = null;
            lastSig = '';
            back = kick().catch(() => {}).then(done);
          }
          return back;
        };
        // the image is handed over only after the screen's arrows are back, so anything that
        // reads the graph in the callback sees the screen's drawing
        const finish = (data) => { clearTimeout(guard); toScreen().then(() => { if (cb) cb(data); }); };
        // if Desmos never answers, don't leave the export's drawing up or block later exports
        const guard = setTimeout(toScreen, 30000);
        try { exportView = viewForShot(o); } catch (err) { exportView = null; }
        kick().catch(() => {})
          .then(() => sleep(50))   // let Desmos take in the new expressions
          .then(() => {
            try { orig.call(Calc, opts, finish); } catch (err) {
              clearTimeout(guard);
              toScreen();
              console.warn('[desmos arrows] asyncScreenshot failed:', err);
            }
          });
      }));
    };
    hooked.arwHooked = true;
    Calc.asyncScreenshot = hooked;
  }

  // ---------- style-menu controls ----------
  // Icons are built with DOM calls (no innerHTML): each is made once, then cloned for every use.
  const SVG_NS = 'http://www.w3.org/2000/svg';
  function svgIcon(size, view, attrs, shapes) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    const all = { viewBox: view, width: size, height: size, 'aria-hidden': 'true', ...attrs };
    for (const [k, v] of Object.entries(all)) svg.setAttribute(k, v);
    for (const [tag, a] of shapes) {
      const el = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(a)) el.setAttribute(k, v);
      svg.appendChild(el);
    }
    return svg;
  }
  const STROKE = { fill: 'none', stroke: 'currentColor', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
  const btnIcon = (shapes) => svgIcon(20, '0 0 24 24', { ...STROKE, 'stroke-width': '1.8' }, shapes);
  const ARCH = ['path', { d: 'M4.5 20 C 8 2, 16 2, 19.5 20' }];
  const END_HEADS = [['path', { d: 'M2.8 15.5 L4.5 20 L7.8 16.5' }], ['path', { d: 'M16.2 16.5 L19.5 20 L21.2 15.5' }]];
  let icons = null;   // built on first use, when the page's document is ready
  const ICON = (key) => {
    if (!icons) icons = {
      none: btnIcon([ARCH]),
      ends: btnIcon([ARCH, ...END_HEADS]),
      all: btnIcon([
        ['path', { d: 'M2 3.5 H22', 'stroke-width': '1', 'stroke-dasharray': '1.5 2' }],
        ['path', { d: 'M4.5 20 C 6 11, 7.5 7, 9.5 4.5' }], ['path', { d: 'M14.5 4.5 C 16.5 7, 18 11, 19.5 20' }],
        ['path', { d: 'M5.6 5.6 L9.5 4.5 L8.4 8.4' }], ['path', { d: 'M18.4 5.6 L14.5 4.5 L15.6 8.4' }],
        ...END_HEADS,
      ]),
      dots: btnIcon([
        ['path', { d: 'M6 18 L18 6' }],
        ['circle', { cx: '5', cy: '19', r: '2.6', fill: 'currentColor' }],
        ['circle', { cx: '19', cy: '5', r: '2.6', fill: 'white' }],
      ]),
      arrowSize: svgIcon(13, '0 0 14 14', { ...STROKE, 'stroke-width': '1.6' },
        [['path', { d: 'M3 11 L11 3' }], ['path', { d: 'M5 3 H11 V9' }]]),
      dotSize: svgIcon(13, '0 0 14 14', {}, [
        ['circle', { cx: '4', cy: '10', r: '2', fill: 'currentColor' }],
        ['circle', { cx: '9.5', cy: '5', r: '3.6', fill: 'currentColor' }],
      ]),
    };
    return icons[key].cloneNode(true);
  };
  const TITLES = {
    none: 'No arrows (default)',
    ends: 'Arrows at the ends: where the graph leaves the screen for good (ends of a branch, asymptotes)',
    all: 'Arrows everywhere the graph leaves the screen',
    dots: 'End dots: closed if the end point is included, open if not (off by default)',
  };

  function injectStyles() {
    if (document.getElementById('arw-styles-v3')) return;
    const css = document.createElement('style');
    css.id = 'arw-styles-v3';
    css.textContent = `
      .arw-controls { display: flex; gap: 6px; margin-top: 6px; justify-content: flex-end; }
      .arw-controls .dcg-segmented-control-btn { cursor: pointer; }
      .arw-controls .dcg-segmented-control-interior { display: flex; align-items: center; justify-content: center; height: 100%; }
      .arw-controls svg { display: block; }
      .arw-size-row { display: flex; align-items: center; height: 26px; }
      .arw-size-row.arw-off { opacity: 0.45; }
      .arw-size-row .arw-size-icon { width: 18px; display: flex; align-items: center; color: rgb(148, 148, 148); }
      .arw-size-row input {
        width: 40px; border: none; border-bottom: 1px solid #ccc; outline: none; background: transparent;
        font: 14.44px Symbola, "Times New Roman", serif; color: #000; padding: 1px 2px;
      }
      .arw-size-row input:focus { border-bottom-color: #2f72dc; }
      .arw-size-row input::placeholder { color: rgba(0, 0, 0, 0.47); }`;
    document.head.appendChild(css);
  }

  function settingsOf(id) { return cache.get(String(id)) || { ...CFG.defaults }; }

  function button(key, role) {
    const b = document.createElement('div');
    b.className = 'dcg-segmented-control-btn dcg-do-not-blur';
    b.setAttribute('role', role);
    b.setAttribute('aria-label', TITLES[key]);
    b.title = TITLES[key];
    b.dataset.key = key;
    const inner = document.createElement('div');
    inner.className = 'dcg-segmented-control-interior dcg-do-not-blur';
    inner.appendChild(ICON(key));
    b.appendChild(inner);
    return b;
  }

  function buildControls(id) {
    const wrap = document.createElement('div');
    wrap.className = 'arw-controls arw-owned dcg-do-not-blur';
    wrap.dataset.id = String(id);
    const seg = document.createElement('div');
    seg.className = 'dcg-segmented-control-container dcg-theme-mini dcg-do-not-blur';
    seg.setAttribute('role', 'radiogroup');
    seg.setAttribute('aria-label', 'Arrows');
    for (const k of ['none', 'ends', 'all']) seg.appendChild(button(k, 'radio'));
    const dseg = document.createElement('div');
    dseg.className = 'dcg-segmented-control-container dcg-theme-mini dcg-do-not-blur';
    dseg.appendChild(button('dots', 'checkbox'));
    wrap.append(seg, dseg);
    wrap.addEventListener('click', (ev) => {
      const b = ev.target.closest('.dcg-segmented-control-btn');
      if (!b) return;
      ev.stopPropagation();
      const s = { ...settingsOf(id) };
      if (b.dataset.key === 'dots') s.dots = !s.dots; else s.arrows = b.dataset.key;
      cache.set(String(id), s);
      syncControls(wrap);
      document.querySelectorAll('.arw-size-row').forEach(syncSizeRow);
      refresh();
    });
    syncControls(wrap);
    return wrap;
  }

  function syncControls(wrap) {
    const s = settingsOf(wrap.dataset.id);
    wrap.querySelectorAll('.dcg-segmented-control-btn').forEach((b) => {
      const on = b.dataset.key === 'dots' ? s.dots : s.arrows === b.dataset.key;
      if (b.classList.contains('dcg-selected') !== on) b.classList.toggle('dcg-selected', on);
      if (b.getAttribute('aria-checked') !== String(on)) b.setAttribute('aria-checked', String(on));
    });
  }

  // ---------- size inputs (under the line width) ----------
  const SIZE_TITLES = {
    arrowSize: 'Arrow size (px). Leave blank to scale with the line width.',
    dotSize: 'End-dot size. Leave blank to scale with the line width.',
  };

  function curveLW(id) {
    const e = Calc.getExpressions().find((x) => String(x.id) === String(id));
    return (e && parseFloat(e.lineWidth)) || CFG.defaultLW;
  }

  function buildSizeRow(id, key) {
    const row = document.createElement('div');
    row.className = 'dcg-iconed-mathquill-row arw-size-row arw-owned dcg-do-not-blur';
    row.dataset.id = String(id);
    row.dataset.key = key;
    row.title = SIZE_TITLES[key];
    const icon = document.createElement('span');
    icon.className = 'arw-size-icon';
    icon.appendChild(ICON(key));
    row.appendChild(icon);
    const input = document.createElement('input');
    input.type = 'text';
    input.inputMode = 'decimal';
    input.className = 'dcg-do-not-blur';
    input.setAttribute('aria-label', SIZE_TITLES[key]);
    row.appendChild(input);
    let t = null;
    const commit = () => {
      clearTimeout(t);
      const v = parseFloat(input.value);
      const s = { ...settingsOf(id) };
      s[key] = isFinite(v) && v > 0 ? Math.min(v, 200) : null;
      if (s[key] === settingsOf(id)[key]) return;
      cache.set(String(id), s);
      refresh();
    };
    // keep Desmos's keyboard handling out of this box
    ['keydown', 'keypress', 'keyup', 'paste', 'copy', 'cut'].forEach((ev) =>
      input.addEventListener(ev, (e) => {
        e.stopPropagation();
        if (ev === 'keydown' && e.key === 'Enter') { commit(); input.blur(); }
      }));
    input.addEventListener('input', (e) => { e.stopPropagation(); clearTimeout(t); t = setTimeout(commit, 400); });
    input.addEventListener('change', commit);
    ['pointerdown', 'mousedown', 'touchstart'].forEach((ev) => input.addEventListener(ev, (e) => e.stopPropagation()));
    syncSizeRow(row);
    return row;
  }

  function syncSizeRow(row) {
    const s = settingsOf(row.dataset.id), key = row.dataset.key;
    const input = row.querySelector('input');
    const lw = curveLW(row.dataset.id);
    const auto = key === 'arrowSize' ? autoArrow(lw) : autoDot(lw);
    const ph = String(Math.round(auto * 10) / 10);
    if (input.placeholder !== ph) input.placeholder = ph;
    if (document.activeElement !== input) {
      const v = s[key] ? String(s[key]) : '';
      if (input.value !== v) input.value = v;
    }
    const off = key === 'arrowSize' ? s.arrows === 'none' : !s.dots;
    if (row.classList.contains('arw-off') !== off) row.classList.toggle('arw-off', off);
  }

  function injectMenu() {
    const menu = document.querySelector('.dcg-expressions-options-menu');
    if (!menu) return;
    const c = Calc.controller;
    const om = c && typeof c.getOpenItemMenu === 'function' ? c.getOpenItemMenu() : null;
    const id = om && om.type === 'expression' ? om.id : Calc.selectedExpressionId;
    if (id == null) return;
    const owned = [...menu.querySelectorAll('.arw-owned')];
    if (owned.length === 3 && owned.every((el) => el.dataset.id === String(id))) {
      owned.forEach((el) => (el.classList.contains('arw-controls') ? syncControls(el) : syncSizeRow(el)));
      return;
    }
    owned.forEach((el) => el.remove());
    const expr = Calc.getExpressions().find((e) => String(e.id) === String(id));
    if (!expr || isOurs(expr) || !parseCurve(expr)) return;
    const styleSeg = menu.querySelector('.dcg-line-segmented-option');
    const right = styleSeg && styleSeg.closest('.dcg-options-right-side');
    const width = menu.querySelector('.dcg-line-thickness-row');
    if (!right || !width) return;
    right.appendChild(buildControls(id));
    width.after(buildSizeRow(id, 'arrowSize'), buildSizeRow(id, 'dotSize'));
  }

  // ---------- start ----------
  function start() {
    hookScreenshots();
    injectStyles();
    Calc.observe('graphpaperBounds.arwDots', schedule);
    Calc.observeEvent('change.arwDots', schedule);
    new MutationObserver(refresh).observe(document.documentElement, {
      attributes: true, attributeFilter: ['data-arw-hide-folder', 'data-arw-jumps'],
    });
    let raf = 0;
    new MutationObserver(() => {
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; injectMenu(); });
    }).observe(document.body, { childList: true, subtree: true });
    document.addEventListener('pointerdown', () => { pointerDown = true; }, true);
    const up = () => { pointerDown = false; };
    document.addEventListener('pointerup', up, true);
    document.addEventListener('pointercancel', up, true);
    window.addEventListener('blur', up);
    schedule();
  }

  window.desmosArrows = {
    CFG,
    refresh,
    settings: cache,
    set(id, s) { cache.set(String(id), { ...CFG.defaults, ...s }); refresh(); },
  };

  (function wait() {
    if (typeof Calc !== 'undefined' && Calc.graphpaperBounds && Calc.controller) start();
    else setTimeout(wait, 500);
  })();
})();
