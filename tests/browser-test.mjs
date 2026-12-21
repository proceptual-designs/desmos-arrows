// Loads the extension into a fresh, temporary profile of Chrome and/or Firefox and checks it on
// desmos.com/calculator: arrows, end dots, the secret folder, the style-menu controls and undo.
// usage: npm test                      (both browsers)
//        node tests/browser-test.mjs chrome|firefox
// Browser paths can be set with CHROME_PATH and FIREFOX_PATH. Screenshots go to tests/screenshots.
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const EXT = fileURLToPath(new URL('../extension', import.meta.url));
const OUT = fileURLToPath(new URL('./screenshots', import.meta.url));
mkdirSync(OUT, { recursive: true });
const PATHS = {
  chrome: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  firefox: process.env.FIREFOX_PATH || 'C:/Program Files/Mozilla Firefox/firefox.exe',
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run(which) {
const EXE = PATHS[which];
const results = [];
const check = (name, ok, info = '') => results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  (' + info + ')' : ''}`);

const opts = { browser: which, executablePath: EXE, headless: true, defaultViewport: { width: 1400, height: 900 } };
if (which === 'firefox') opts.args = ['--new-instance'];
if (which === 'chrome') Object.assign(opts, { pipe: true, enableExtensions: [EXT] });
// Windows sometimes refuses to start a browser for a moment (spawn EBUSY), so retry the launch
let browser;
for (let i = 1; !browser; i++) {
  try { browser = await puppeteer.launch(opts); }
  catch (e) { if (i === 3) throw e; console.warn(`${which}: launch failed (${e.code || e.message.split('\n')[0]}), retrying`); await sleep(3000); }
}
try {
  if (which === 'firefox') await browser.installExtension(EXT);
  const page = await browser.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error' && /arrow|arw/i.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('https://www.desmos.com/calculator', { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction(() => typeof Calc !== 'undefined' && Calc.controller, { timeout: 60000 });
  const loaded = await page.waitForFunction(() => window.desmosArrows, { timeout: 15000 }).then(() => true, () => false);
  check('extension content script runs on the page', loaded);
  if (!loaded) throw new Error('extension not loaded');
  const attrs = await page.evaluate(() => ({ ...document.documentElement.dataset }));
  check('settings reach the page from storage', attrs.arwHideFolder === '1' && attrs.arwDelay === '50', JSON.stringify(attrs));

  // arrows and dots
  const r = await page.evaluate(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    Calc.setBlank();
    Calc.setExpression({ id: 't1', latex: 'y=\\frac{1}{x}' });
    Calc.setExpression({ id: 't2', latex: 'y=\\sqrt{x}\\left\\{x<4\\right\\}' });
    await sleep(500);
    desmosArrows.set('t1', { arrows: 'ends', dots: false });
    desmosArrows.set('t2', { arrows: 'none', dots: true });
    await sleep(2500);
    const l = Calc.getState().expressions.list, get = (id) => l.find((e) => e.id === id) || {};
    return {
      arrowsT1: (get('arw_a_t1').latex || '').includes('polygon'),
      dotsT2: [get('arw_c_t2').latex || '', get('arw_o_t2').latex || ''],
      dotSizeT2: `${get('arw_c_t2').pointSize} ${get('arw_o_t2').pointSize}`,
      folderSecret: get('arw_folder').secret === true,
      foldersInList: document.querySelectorAll('.dcg-expressionfolder').length,
    };
  });
  check('arrowheads generated for y = 1/x (Ends)', r.arrowsT1);
  check('end dots generated for sqrt(x), x < 4', !!(r.dotsT2[0] || r.dotsT2[1]), 'closed: ' + (r.dotsT2[0] ? 'yes' : 'no') + ', open: ' + (r.dotsT2[1] ? 'yes' : 'no'));
  check('end dots are size 12 at the default line width', r.dotSizeT2 === '12 12', r.dotSizeT2);
  check('folder is secret and left out of the list', r.folderSecret && r.foldersInList === 0);

  // ends at numbers without a finite decimal: x <= -4/3 is included (closed), -6 < x is not (open);
  // 0 <= x <= 2π is closed at both ends
  const ends = await page.evaluate(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    Calc.setExpression({ id: 't5', latex: 'y=\\frac{x}{2}+3\\left\\{-6<x\\le-\\frac{4}{3}\\right\\}' });
    Calc.setExpression({ id: 't6', latex: 'y=\\sin\\left(x\\right)\\left\\{0\\le x\\le2\\pi\\right\\}' });
    await sleep(500);
    desmosArrows.set('t5', { dots: true });
    desmosArrows.set('t6', { dots: true });
    await sleep(3000);
    const l = Calc.getState().expressions.list, lat = (id) => (l.find((e) => e.id === id) || {}).latex || '';
    const count = (s) => (s.match(/\\left\(/g) || []).length;   // points in a list of (x, y)
    const xs = (s) => [...s.matchAll(/\\left\((-?[\d.]+),/g)].map((m) => +(+m[1]).toFixed(4));
    return { c5: xs(lat('arw_c_t5')), o5: xs(lat('arw_o_t5')), c6: count(lat('arw_c_t6')), o6: count(lat('arw_o_t6')) };
  });
  check('x <= -4/3 gets a closed dot, -6 < x an open one', ends.c5.join() === '-1.3333' && ends.o5.join() === '-6', JSON.stringify({ closed: ends.c5, open: ends.o5 }));
  check('0 <= x <= 2π gets closed dots at both ends', ends.c6 === 2 && ends.o6 === 0, `closed ${ends.c6}, open ${ends.o6}`);
  await page.evaluate(() => { Calc.removeExpression({ id: 't5' }); Calc.removeExpression({ id: 't6' }); });

  // jumps and holes: floor(x) on [-2, 1) has closed dots where each step starts and open dots
  // where the one before ends; (x²-1)/(x-1) has a hole at (1, 2)
  const jh = await page.evaluate(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    Calc.setExpression({ id: 't7', latex: 'y=\\operatorname{floor}\\left(x\\right)\\left\\{-2\\le x<1\\right\\}' });
    Calc.setExpression({ id: 't8', latex: 'y=\\frac{x^{2}-1}{x-1}' });
    await sleep(500);
    desmosArrows.set('t7', { dots: true });
    desmosArrows.set('t8', { dots: true });
    await sleep(3500);
    const l = Calc.getState().expressions.list, lat = (id) => (l.find((e) => e.id === id) || {}).latex || '';
    const pts = (s) => [...s.matchAll(/\\left\((-?[\d.]+),(-?[\d.]+)\\right\)/g)].map((m) => `${+(+m[1]).toFixed(3)},${+(+m[2]).toFixed(3)}`).sort();
    const r = { c7: pts(lat('arw_c_t7')), o7: pts(lat('arw_o_t7')), c8: pts(lat('arw_c_t8')), o8: pts(lat('arw_o_t8')) };
    Calc.removeExpression({ id: 't7' }); Calc.removeExpression({ id: 't8' });
    return r;
  });
  check('jumps: floor(x) gets closed and open dots at each step', jh.c7.join(' ') === '-1,-1 -2,-2 0,0' && jh.o7.join(' ') === '-1,-2 0,-1 1,0',
    `closed ${jh.c7.join(' ')}; open ${jh.o7.join(' ')}`);
  check('holes: (x²-1)/(x-1) gets an open dot at (1, 2)', jh.c8.length === 0 && jh.o8.join(' ') === '1,2', `closed ${jh.c8.join(' ')}; open ${jh.o8.join(' ')}`);

  // a bare expression gets its hole too, and "Mark jumps and holes" off (the attribute bridge.js
  // sets from the popup) removes it again
  const bare = await page.evaluate(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const open = () => {
      const l = Calc.getState().expressions.list, lat = (l.find((e) => e.id === 'arw_o_t9') || {}).latex || '';
      return [...lat.matchAll(/\\left\((-?[\d.]+),(-?[\d.]+)\\right\)/g)].map((m) => `${+(+m[1]).toFixed(3)},${+(+m[2]).toFixed(3)}`).join(' ');
    };
    Calc.setExpression({ id: 't9', latex: '\\frac{\\tan\\left(x\\right)}{x}' });
    await sleep(500);
    desmosArrows.set('t9', { dots: true });
    await sleep(3000);
    const on = open();
    document.documentElement.dataset.arwJumps = '0';
    await sleep(2500);
    const off = open();
    document.documentElement.dataset.arwJumps = '1';
    Calc.removeExpression({ id: 't9' });
    return { on, off };
  });
  check('bare expression tan(x)/x gets an open dot at (0, 1)', bare.on === '0,1', bare.on);
  check('"Mark jumps and holes" off removes it', bare.off === '', bare.off);

  // holes where a denominator is zero, at numbers that aren't "nice": e and ln 2
  const dh = await page.evaluate(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const lat = (id) => (Calc.getState().expressions.list.find((e) => e.id === id) || {}).latex || '';
    const pts = (s) => [...s.matchAll(/\\left\((-?[\d.]+),(-?[\d.]+)\\right\)/g)].map((m) => `${+(+m[1]).toFixed(4)},${+(+m[2]).toFixed(4)}`).join(' ');
    Calc.setMathBounds({ left: -10, right: 10, bottom: -5, top: 8 });
    Calc.setExpression({ id: 'h1', latex: 'y=\\frac{x^{2}-e^{2}}{x-e}' });
    Calc.setExpression({ id: 'h2', latex: 'y=\\frac{\\sin\\left(x-\\ln2\\right)}{x-\\ln2}' });
    // hidden denominators: cot's sin, and one inside a function defined in another expression
    Calc.setExpression({ id: 'h3', latex: 'y=\\left(x+e\\right)\\cot\\left(x+e\\right)' });
    Calc.setExpression({ id: 'h4d', latex: 'g\\left(t\\right)=\\frac{t^{2}-1}{t-1}' });
    Calc.setExpression({ id: 'h4', latex: 'y=g\\left(x-\\ln5\\right)' });
    await sleep(500);
    for (const id of ['h1', 'h2', 'h3', 'h4']) desmosArrows.set(id, { dots: true });
    await sleep(4500);
    const r = { e: pts(lat('arw_o_h1')), l: pts(lat('arw_o_h2')), c: pts(lat('arw_o_h3')), g: pts(lat('arw_o_h4')) };
    for (const id of ['h1', 'h2', 'h3', 'h4', 'h4d']) Calc.removeExpression({ id });
    return r;
  });
  check('holes at zeros of a denominator: (e, 2e) and (ln 2, 1)', dh.e === '2.7183,5.4366' && dh.l === '0.6931,1', `${dh.e} / ${dh.l}`);
  check('holes from cot and from a function defined elsewhere', dh.c === '-2.7183,1' && dh.g === '2.6094,2', `${dh.c} / ${dh.g}`);

  // logs (0·ln 0 is undefined in Desmos), a function of two variables, and parametric and polar curves
  const lp = await page.evaluate(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const lat = (id) => (Calc.getState().expressions.list.find((e) => e.id === id) || {}).latex || '';
    const pts = (s) => [...s.matchAll(/\\left\((-?[\d.]+),(-?[\d.]+)\\right\)/g)].map((m) => `${+(+m[1]).toFixed(4)},${+(+m[2]).toFixed(4)}`).sort().join(' ');
    Calc.setMathBounds({ left: -10, right: 10, bottom: -8, top: 8 });
    const E = {
      l1: { latex: 'y=\\left(x-e\\right)\\ln\\left(\\left|x-e\\right|\\right)+3' },
      l2: { latex: 'y=\\left(x-e\\right)\\ln\\left(x-e\\right)+2' },
      m1: { latex: 'y=h\\left(x,\\ln7\\right)-2' },
      p1: { latex: '\\left(t,\\frac{\\sin\\left(t-e\\right)}{t-e}+5\\right)', parametricDomain: { min: '-8', max: '8' } },
      p2: { latex: '\\left(t+0.5,\\operatorname{floor}\\left(t\\right)-3\\right)', parametricDomain: { min: '-2.5', max: '2.5' } },
      p3: { latex: 'r=\\frac{\\sin\\left(\\theta-1\\right)}{\\theta-1}+2' },
    };
    Calc.setExpression({ id: 'm1d', latex: 'h\\left(a,b\\right)=\\frac{\\sin\\left(a-b\\right)}{a-b}' });
    for (const [id, e] of Object.entries(E)) Calc.setExpression({ id, ...e });
    await sleep(500);
    for (const id of Object.keys(E)) desmosArrows.set(id, { dots: true });
    await sleep(5000);
    const r = {};
    for (const id of Object.keys(E)) r[id] = { o: pts(lat('arw_o_' + id)), c: pts(lat('arw_c_' + id)) };
    for (const id of [...Object.keys(E), 'm1d']) Calc.removeExpression({ id });
    return r;
  });
  check('holes from logs: (x−e) ln|x−e| at e, and an open end for (x−e) ln(x−e)',
    lp.l1.o === '2.7183,3' && !lp.l1.c && lp.l2.o === '2.7183,2' && !lp.l2.c, JSON.stringify([lp.l1, lp.l2]));
  check('a hole inside a function of two variables', lp.m1.o === '1.9459,-1', lp.m1.o);
  check('parametric curves get holes and jumps', lp.p1.o === '2.7183,6' && lp.p2.o === '-0.5,-5 -1.5,-6 0.5,-4 1.5,-3 2.5,-2' &&
    lp.p2.c === '-0.5,-4 -1.5,-5 -2,-6 0.5,-3 1.5,-2 2.5,-1 3,-1', JSON.stringify([lp.p1, lp.p2]));
  check('a polar curve gets its hole', lp.p3.o === '1.6209,2.5244', lp.p3.o);

  // names: a bound set by a slider called t, a product kx, and a denominator in a branch that
  // doesn't apply where it is zero
  const nm = await page.evaluate(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const lat = (id) => (Calc.getState().expressions.list.find((e) => e.id === id) || {}).latex || '';
    const pts = (s) => [...s.matchAll(/\\left\((-?[\d.]+),(-?[\d.]+)\\right\)/g)].map((m) => `${+(+m[1]).toFixed(4)},${+(+m[2]).toFixed(4)}`).sort().join(' ');
    Calc.setMathBounds({ left: -10, right: 10, bottom: -8, top: 8 });
    Calc.setExpression({ id: 'nt', latex: 't=1.2345' });
    Calc.setExpression({ id: 'nk', latex: 'k=2' });
    Calc.setExpression({ id: 'n1', latex: 'y=x^{2}\\left\\{x<t\\right\\}' });
    Calc.setExpression({ id: 'n2', latex: 'y=\\frac{\\sin\\left(kx-ke\\right)}{kx-ke}' });
    Calc.setExpression({ id: 'n3', latex: 'y=\\left\\{x<0:\\frac{1}{x^{2}-2},x\\right\\}' });
    await sleep(500);
    for (const id of ['n1', 'n2', 'n3']) desmosArrows.set(id, { dots: true });
    await sleep(4000);
    const r = { t: pts(lat('arw_o_n1')), tc: pts(lat('arw_c_n1')), k: pts(lat('arw_o_n2')), p: pts(lat('arw_o_n3')) };
    for (const id of ['n1', 'n2', 'n3', 'nt', 'nk']) Calc.removeExpression({ id });
    return r;
  });
  check('a bound set by a slider t gets Desmos\'s value (x < t: open)', nm.t === '1.2345,1.524' && !nm.tc, `open ${nm.t}; closed ${nm.tc}`);
  check('a hole where kx − ke is zero', nm.k === '2.7183,1', nm.k);
  check('no stray dot where a branch that doesn\'t apply has a zero (√2)', !/1\.4142/.test(nm.p), nm.p);

  // a square wave with Ends: Desmos draws no line across its jumps, so they get no arrows; only
  // the left end, where y = 0 leaves the screen, gets one. And an end at 7π/6 is tested at
  // exactly Desmos's value of 7π/6, so "x ≤ 7π/6" gets a closed dot.
  const sq = await page.evaluate(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const lat = (id) => (Calc.getState().expressions.list.find((e) => e.id === id) || {}).latex || '';
    Calc.setMathBounds({ left: -10, right: 10, bottom: -5, top: 5 });
    Calc.setExpression({ id: 'u1', latex: 'y=10\\operatorname{mod}\\left(\\operatorname{floor}\\left(x\\right),2\\right)' });
    Calc.setExpression({ id: 'u2', latex: 'y=\\sin\\left(x\\right)\\left\\{0\\le x\\le\\frac{7\\pi}{6}\\right\\}' });
    await sleep(500);
    desmosArrows.set('u1', { arrows: 'ends', dots: true });
    desmosArrows.set('u2', { dots: true });
    await sleep(4000);
    const tips = [...lat('arw_a_u1').matchAll(/\\left\[(.*?)\\right\]/g)].map((m) => (m[1].match(/\\left\(/g) || []).length);
    const r = { arrows: tips[0] || 0, closed: (lat('arw_c_u2').match(/\\left\(/g) || []).length, open: (lat('arw_o_u2').match(/\\left\(/g) || []).length };
    Calc.removeExpression({ id: 'u1' }); Calc.removeExpression({ id: 'u2' });
    return r;
  });
  check('a square wave gets no arrows at its jumps', sq.arrows === 1, `${sq.arrows} arrows`);
  check('an end at x ≤ 7π/6 gets a closed dot', sq.closed === 2 && sq.open === 0, `closed ${sq.closed}, open ${sq.open}`);

  // Desmos fills an open dot with the background, but draws in list order: a curve added after the
  // add-on's folder would show through its dots, so the folder is moved back to the end, but not
  // while someone is typing
  const fill = await page.evaluate(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const bounds = { left: -3, right: 3, bottom: -3, top: 4 };
    Calc.setMathBounds(bounds);
    Calc.setExpression({ id: 'w1', latex: 'y=x\\left\\{x<2\\right\\}', lineWidth: '5' });
    await sleep(500);
    desmosArrows.set('w1', { dots: true });
    await sleep(3000);
    const order = () => { const ids = Calc.getExpressions().map((e) => e.id); return ids.indexOf('w2') < ids.indexOf('arw_folder'); };
    const field = document.querySelector('.dcg-expressionitem textarea') || document.querySelector('textarea');
    field.focus();
    Calc.setExpression({ id: 'w2', latex: 'y=2', lineWidth: '5' });   // after the folder
    await sleep(1000);
    const whileTyping = order();
    field.blur();
    await sleep(1000);
    const before = order();
    const url = await new Promise((r) => Calc.asyncScreenshot({ width: 600, height: 700, targetPixelRatio: 1, mathBounds: bounds }, r));
    const img = new Image(); img.src = url; await img.decode();
    const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height;
    const g = cv.getContext('2d'); g.drawImage(img, 0, 0);
    const px = [...g.getImageData(Math.round((2 + 3) / 6 * img.width), Math.round((4 - 2) / 7 * img.height), 1, 1).data];
    const dot = Calc.mathToPixels({ x: 2, y: 2 }), box = document.querySelector('.dcg-container').getBoundingClientRect();
    return { focused: field.tagName, whileTyping, before, px: px.join(), x: Math.round(box.left + dot.x), y: Math.round(box.top + dot.y) };
  });
  check('a new curve stays put while typing, then moves above the folder', fill.focused === 'TEXTAREA' && !fill.whileTyping && fill.before,
    `while typing: ${fill.whileTyping ? 'above' : 'below'}, after: ${fill.before ? 'above' : 'below'}`);
  check('open dots are drawn over that curve', fill.px === '255,255,255,255', `dot centre ${fill.px}`);

  // a point added after the folder stays there (on top of the dots), and the folder isn't moved
  // while a mouse button is down (setState would cut a pan or a drag short)
  const above = (id) => page.evaluate((id) => {
    const ids = Calc.getExpressions().map((e) => e.id);
    return ids.indexOf(id) < ids.indexOf('arw_folder');
  }, id);
  await page.evaluate(() => Calc.setExpression({ id: 'w3', latex: '\\left(2,2\\right)' }));
  await sleep(1000);
  const pointStays = !(await above('w3'));
  const gp = await page.evaluate(() => { const b = document.querySelector('.dcg-graph-outer, .dcg-grapher').getBoundingClientRect(); return { x: b.left + b.width * 0.8, y: b.top + b.height * 0.8 }; });
  await page.mouse.move(gp.x, gp.y);
  await page.mouse.down();
  await page.evaluate(() => Calc.setExpression({ id: 'w4', latex: 'y=-2' }));
  await sleep(1000);
  const whilePressed = await above('w4');
  await page.mouse.up();
  await sleep(1000);
  const afterRelease = await above('w4');
  await page.evaluate(() => { Calc.removeExpression({ id: 'w3' }); Calc.removeExpression({ id: 'w4' }); });
  check('a point added after the folder stays after it', pointStays);
  check('a new curve stays put while the mouse is down, then moves above the folder', !whilePressed && afterRelease,
    `while pressed: ${whilePressed ? 'above' : 'below'}, after: ${afterRelease ? 'above' : 'below'}`);

  // the same on screen, in light and in dark mode (reversed colours): the dot's centre is the
  // background, not the line crossing it
  const screenPx = async (x, y) => {
    await page.mouse.move(5, 5);
    await sleep(300);
    const b64 = await page.screenshot({ clip: { x, y, width: 1, height: 1 }, encoding: 'base64' });
    return page.evaluate(async (b) => {
      const img = new Image(); img.src = 'data:image/png;base64,' + b; await img.decode();
      const cv = document.createElement('canvas'); cv.width = cv.height = 1;
      const g = cv.getContext('2d'); g.drawImage(img, 0, 0);
      return [...g.getImageData(0, 0, 1, 1).data].slice(0, 3);
    }, b64);
  };
  const light = await screenPx(fill.x, fill.y);
  await page.evaluate(async () => { Calc.updateSettings({ invertedColors: true }); await new Promise((r) => setTimeout(r, 1000)); });
  const dark = await screenPx(fill.x, fill.y);
  await page.evaluate(() => Calc.updateSettings({ invertedColors: false }));
  check('on screen, the open dot is filled with the background (light and dark)',
    light.every((c) => c > 245) && dark.every((c) => c < 60), `light ${light}, dark ${dark}`);

  // a movable point on the dot is drawn over it (Desmos draws movable points after every curve)
  // and can be dragged with the mouse
  await page.evaluate(async () => {
    Calc.setExpression({ id: 'wa', latex: 'a=2' }); Calc.setExpression({ id: 'wb', latex: 'b=2' });
    Calc.setExpression({ id: 'wp', latex: '\\left(a,b\\right)', color: '#c74440' });
    await new Promise((r) => setTimeout(r, 1000));
  });
  const onTop = await screenPx(fill.x, fill.y);
  check('a movable point on an open dot is drawn over it', onTop[0] > 150 && onTop[1] < 120 && onTop[2] < 120, `centre ${onTop}`);
  await page.mouse.move(fill.x, fill.y);
  await page.mouse.down();
  await page.mouse.move(fill.x - 60, fill.y + 60, { steps: 10 });
  await page.mouse.up();
  await sleep(500);
  const dragged = await page.evaluate(() => {
    const get = (id) => Calc.getExpressions().find((e) => e.id === id).latex;
    const r = `${get('wa')} ${get('wb')}`;
    for (const id of ['w1', 'w2', 'wa', 'wb', 'wp']) Calc.removeExpression({ id });
    return r;
  });
  check('a point on an open dot can be dragged', dragged !== 'a=2 b=2', dragged);

  // rebuilding the add-on's folder must not reset Desmos's colour rotation for new expressions
  const colours = await page.evaluate(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const run = async (withAddOn) => {
      Calc.setExpression({ id: 'k1', latex: 'y=x^{2}+20' });
      await sleep(300);
      if (withAddOn) { desmosArrows.set('k1', { arrows: 'ends' }); await sleep(2000); }
      for (const i of [2, 3, 4]) { Calc.setExpression({ id: 'k' + i, latex: `y=${i}x+20` }); await sleep(600); }
      const c = Calc.getExpressions().filter((e) => /^k\d$/.test(e.id)).map((e) => e.color).join(' ');
      for (const i of [1, 2, 3, 4]) Calc.removeExpression({ id: 'k' + i });
      await sleep(1500);
      return c;
    };
    const idx = Calc.controller.listModel.colorIdx;
    const plain = await run(false);
    Calc.controller.listModel.colorIdx = idx;
    const added = await run(true);
    return { plain, added };
  });
  check('new expressions get the same colours with the add-on on', colours.plain === colours.added, `${colours.plain} / ${colours.added}`);

  // arrow tips sit exactly on the screen edge, so the curve doesn't show beyond them
  const tip = await page.evaluate(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    Calc.setMathBounds({ left: -10, right: 10, bottom: -5, top: 5 });
    await sleep(2500);
    const lat = (Calc.getState().expressions.list.find((e) => e.id === 'arw_a_t1') || {}).latex || '';
    const lists = [...lat.matchAll(/\\left\[(.*?)\\right\]/g)].map((m) => [...m[1].matchAll(/\\left\((-?[\d.]+),(-?[\d.]+)\\right\)/g)].map((q) => [+q[1], +q[2]]));
    const tips = lists[1] || [];
    return tips.map(([x, y]) => Math.min(Math.abs(x - 10), Math.abs(x + 10), Math.abs(y - 5), Math.abs(y + 5)));
  });
  check('arrow tips are on the screen edge', tip.length === 4 && tip.every((d) => d < 1e-6), tip.map((d) => d.toExponential(1)).join(' '));

  // Export Image: a square export of a wide screen shows more y, so y = 1/x's vertical arrows must
  // reach the image's edges (y near ±10), not the screen's (watched while the export runs); the
  // screen's arrows are back by the time the image is handed over, and stay
  const ex = await page.evaluate(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const ys = () => [...((Calc.getState().expressions.list.find((e) => e.id === 'arw_a_t1') || {}).latex || '')
      .matchAll(/\\left\((-?[\d.]+),(-?[\d.]+)\\right\)/g)].map((m) => +m[2]);
    const drawn = () => JSON.stringify(Calc.getState().expressions.list.filter((e) => /^arw_[aco]_/.test(e.id)).map((e) => e.latex));
    Calc.setMathBounds({ left: -10, right: 10, bottom: -5, top: 5 });
    await sleep(2500);
    const screenTop = Math.max(...ys()), before = drawn();
    let inShot = -Infinity;
    const watch = setInterval(() => { inShot = Math.max(inShot, ...ys()); }, 5);
    const inCallback = await new Promise((res) => Calc.asyncScreenshot({
      width: 500, height: 500, mode: 'preserveX', targetPixelRatio: 1, format: 'png',
      mathBounds: { left: -10, right: 10, bottom: -5, top: 5 },
      settings: { graphLineWidth: 2.5, pointLineWidth: 7.5 },
    }, () => res(drawn())));
    clearInterval(watch);
    await sleep(2500);
    return { screenTop, inShot, restored: inCallback === before && drawn() === before };
  });
  check('exported image gets arrows at its own edges', ex.screenTop < 5.1 && ex.inShot > 9.5, `screen top arrow y ${ex.screenTop.toFixed(2)}, in export ${ex.inShot.toFixed(2)}`);
  check('screen arrows are back when the exported image is handed over', ex.restored);
  await page.mouse.move(5, 5);
  await page.screenshot({ path: `${OUT}/${which}-graph.png` });

  // style menu: open it for t1, check the injected controls and their icons
  const icon = await page.$('.dcg-expressionitem[expr-id="t1"] .dcg-expression-icon-container, .dcg-expressionitem[expr-id="t1"] .dcg-tab');
  let menu = false;
  if (icon) {
    const box = await icon.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down(); await sleep(800); await page.mouse.up();   // long-press opens the style menu
    menu = await page.waitForSelector('.arw-controls', { timeout: 4000 }).then(() => true, () => false);
  }
  check('style menu opens and gets the add-on controls', menu, icon ? '' : 'expression icon not found');
  if (menu) {
    await sleep(300);
    const m = await page.evaluate(() => {
      const btns = [...document.querySelectorAll('.arw-controls .dcg-segmented-control-btn')];
      const rows = [...document.querySelectorAll('.arw-size-row')];
      const iconOk = (el) => { const s = el.querySelector('svg'); const b = s && s.getBBox(); return !!s && s.namespaceURI.endsWith('svg') && b.width > 0 && b.height > 0; };
      return {
        buttons: btns.map((b) => b.dataset.key + (b.classList.contains('dcg-selected') ? '*' : '')).join(' '),
        buttonIcons: btns.every(iconOk), rows: rows.length, rowIcons: rows.every(iconOk),
      };
    });
    check('four buttons, "ends" selected', m.buttons === 'none ends* all dots', m.buttons);
    check('button icons are real SVG and draw', m.buttonIcons);
    check('two size rows with icons that draw', m.rows === 2 && m.rowIcons);
    const menuEl = await page.$('.dcg-expressions-options-menu');
    await menuEl.screenshot({ path: `${OUT}/${which}-menu.png` });
    await page.click('.arw-controls .dcg-segmented-control-btn[data-key="all"]');
    await sleep(1500);
    const after = await page.evaluate(() => ({
      sel: [...document.querySelectorAll('.arw-controls .dcg-selected')].map((b) => b.dataset.key).join(' '),
      label: (Calc.getState().expressions.list.find((e) => e.id === 'arw_x_t1') || {}).label,
    }));
    check('clicking "All" updates the menu and the saved setting', after.sel === 'all' && /arrows=all/.test(after.label || ''), after.sel);
    await page.keyboard.press('Escape');
    await page.mouse.click(1000, 450);
    await sleep(500);
  }

  // undo: two edits, two undos, the add-on's own edits must not get in the way
  await page.evaluate(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    Calc.setState(Calc.getState()); await sleep(1500);            // clear undo history
    Calc.setExpression({ id: 't3', latex: 'y=x^2' }); await sleep(800);
    Calc.setExpression({ id: 't4', latex: 'y=x^3' }); await sleep(800);
  });
  const mod = 'Control';
  const ids = () => page.evaluate(() => Calc.getState().expressions.list.filter((e) => /^t\d$/.test(e.id)).map((e) => e.id).join(' '));
  const before = await ids();
  await page.mouse.click(1000, 450);
  for (let i = 0; i < 2; i++) { await page.keyboard.down(mod); await page.keyboard.press('z'); await page.keyboard.up(mod); await sleep(1200); }
  const afterUndo = await ids();
  check('Ctrl+Z undoes the two edits, with arrows on', before === 't1 t2 t3 t4' && afterUndo === 't1 t2', `${before} -> ${afterUndo}`);

  check('no errors from the add-on in the console', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  results.push('ERROR ' + (e && e.message));
} finally {
  await browser.close();
}
console.log(`\n${which}`);
console.log(results.join('\n'));
return results.every((r) => r.startsWith('PASS'));
}

const browsers = process.argv.length > 2 ? process.argv.slice(2) : ['chrome', 'firefox'];
let ok = true;
for (const b of browsers) {
  if (!PATHS[b]) { console.error(`unknown browser: ${b}`); process.exit(2); }
  ok = (await run(b)) && ok;
}
process.exit(ok ? 0 : 1);
