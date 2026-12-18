// Makes a gallery of the extension's behaviours, each a 1280x800 image with a caption, from the
// real extension running in Chrome. Output: store/gallery/*.png
// usage: npm run gallery [-- <scene name> ...]     (CHROME_PATH overrides the Chrome location)
import puppeteer from 'puppeteer-core';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const EXT = fileURLToPath(new URL('../extension', import.meta.url));
const OUT = fileURLToPath(new URL('./gallery', import.meta.url));
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const W = 1280, H = 800, CAP = 92;   // caption band height

const C = { blue: '#2d70b3', green: '#388c46', purple: '#6042a6', red: '#c74440', orange: '#fa7e19', black: '#000000' };
// e: [id, latex, colour, settings, extra expression properties]
const SCENES = [
  {
    name: '01-ends-vs-all',
    title: 'Ends or All',
    sub: 'Ends: arrows only where the graph leaves for good. All: an arrow at every place it leaves the screen.',
    split: [
      { label: 'Ends', e: [['a', 'y=\\frac{x}{2}+4\\sin\\left(x\\right)', C.blue, { arrows: 'ends' }]] },
      { label: 'All', e: [['a', 'y=\\frac{x}{2}+4\\sin\\left(x\\right)', C.blue, { arrows: 'all' }]] },
    ],
    bounds: [-9, 9, -4, 4],
  },
  {
    name: '02-asymptotes',
    title: 'Asymptotes',
    sub: 'Every arm that heads off towards an asymptote gets its own arrow. tan(x)/x also has a hole at (0, 1).',
    e: [
      ['a', 'y=\\frac{3}{x^{2}-4}', C.blue, { arrows: 'ends' }],
      ['b', '\\frac{\\tan\\left(x\\right)}{x}', C.red, { arrows: 'ends', dots: true }],
    ],
    bounds: [-7, 7, -5, 5],
  },
  {
    name: '03-domain-ends',
    title: 'Open and closed end dots',
    sub: 'Closed if the end point is included, open if not. Ends at fractions, multiples of π and roots are found exactly.',
    e: [
      ['a', 'y=2\\sin\\left(x\\right)\\left\\{0\\le x<2\\pi\\right\\}', C.blue, { dots: true }],
      ['b', 'y=\\sqrt{9-x^{2}}-4', C.green, { dots: true }],
      ['c', 'y=\\frac{x}{2}+3\\left\\{-6<x\\le-\\frac{4}{3}\\right\\}', C.purple, { dots: true }],
    ],
    bounds: [-7, 8, -5.5, 5],
  },
  {
    name: '04-jumps-and-holes',
    title: 'Jumps and holes',
    sub: 'At a jump, a closed dot where the point belongs and an open dot where it doesn\u2019t. A missing point gets an open dot.',
    e: [
      ['a', 'y=\\operatorname{floor}\\left(\\frac{x}{2}\\right)+4\\left\\{-6\\le x\\le-1\\right\\}', C.blue, { arrows: 'ends', dots: true }],
      ['b', 'y=\\left\\{x<2:\\frac{x}{2}-4,-\\frac{x}{2}\\right\\}\\left\\{x<7\\right\\}', C.red, { arrows: 'ends', dots: true }],
      ['c', 'y=\\frac{x^{2}-9}{x+3}\\cdot\\frac{1}{2}+1', C.green, { arrows: 'ends', dots: true }],
      ['d', 'y=\\left\\{x=2:5,\\frac{x^{2}}{4}+2\\right\\}\\left\\{0\\le x\\le3\\right\\}', C.purple, { arrows: 'ends', dots: true }],
    ],
    bounds: [-8, 9, -6.5, 8],
  },
  {
    name: '05-curve-types',
    title: 'Not just y = f(x)',
    sub: 'Also x = g(y), polar and parametric curves, with their domains.',
    e: [
      ['a', 'x=\\frac{y^{2}}{3}-4', C.blue, { arrows: 'ends' }],
      ['b', 'r=\\frac{\\theta}{3}', C.purple, { arrows: 'ends', dots: true }, { polarDomain: { min: '0', max: '6\\pi' } }],
      ['c', '\\left(2t+1,t^{2}-4\\right)', C.green, { dots: true }, { parametricDomain: { min: '-1', max: '2' } }],
    ],
    bounds: [-7, 7, -5, 5],
  },
  {
    name: '06-sizes',
    title: 'Sizes that match the line',
    sub: 'Arrows and dots grow with the line width, or set your own sizes in the style menu.',
    e: [
      ['a', 'y=\\frac{x^{2}}{4}-4\\left\\{-5\\le x<3\\right\\}', C.blue, { arrows: 'ends', dots: true }, { lineWidth: '1.5' }],
      ['b', 'y=-\\frac{x^{2}}{4}+1\\left\\{-5\\le x<3\\right\\}', C.green, { arrows: 'ends', dots: true }, { lineWidth: '4' }],
      ['c', 'y=-\\frac{x^{2}}{4}+5\\left\\{-5\\le x<3\\right\\}', C.red, { arrows: 'ends', dots: true }, { lineWidth: '7' }],
    ],
    bounds: [-7, 7, -6, 6],
  },
  {
    name: '07-sliders',
    title: 'Live with sliders',
    sub: 'Arrows and dots follow as you drag a slider, pan or zoom: the same curve at two values of k.',
    split: [0.5, 2].map((k) => ({
      label: `k = ${k}`,
      e: [
        ['k', `k=${k}`, C.black, null],
        ['a', 'y=k\\left(x-1\\right)^{3}-3x+1\\left\\{x\\ge-1\\right\\}', C.blue, { arrows: 'ends', dots: true }],
      ],
    })),
    bounds: [-4, 6, -6, 6],
  },
];

const only = process.argv.slice(2);
const browser = await puppeteer.launch({
  browser: 'chrome', executablePath: CHROME, headless: true, pipe: true, enableExtensions: [EXT],
  defaultViewport: { width: W, height: H - CAP, deviceScaleFactor: 1 },
});
try {
  const page = await browser.newPage();
  await page.goto('https://www.desmos.com/calculator', { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction(() => typeof Calc !== 'undefined' && Calc.controller && window.desmosArrows, { timeout: 60000 });
  await page.addStyleTag({ content: '.dcg-notice-wrapper { display: none !important; }' });

  async function shoot(e, bounds, width, showList) {
    await page.bringToFront();   // a background tab doesn't redraw the graph
    await page.setViewport({ width, height: H - CAP, deviceScaleFactor: 1 });
    await page.evaluate(async (e, bounds, showList) => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      Calc.setBlank();
      desmosArrows.settings.clear();
      Calc.updateSettings({ expressions: showList, expressionsCollapsed: !showList });
      for (const [id, latex, color, , extra] of e) Calc.setExpression({ id, latex, color, ...(extra || {}) });
      Calc.setMathBounds({ left: bounds[0], right: bounds[1], bottom: bounds[2], top: bounds[3] });
      await sleep(1000);
      for (const [id, , , s] of e) if (s) desmosArrows.set(id, s);
      await sleep(3500);
    }, e, bounds, showList);
    await page.mouse.move(width - 5, H - CAP - 5);
    return page.screenshot({ encoding: 'base64' });
  }

  const frame = await browser.newPage();
  await frame.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
  for (const sc of SCENES) {
    if (only.length && !only.includes(sc.name)) continue;
    let body;
    if (sc.split) {
      const halves = [];
      for (const h of sc.split) halves.push({ label: h.label, img: await shoot(h.e, sc.bounds, W / 2 - 1, false) });
      body = `<div style="display:flex;gap:2px;background:#9aa8b8">${halves.map((h) => `
        <div style="position:relative"><img src="data:image/png;base64,${h.img}" style="display:block">
        <div style="position:absolute;left:14px;top:58px;padding:4px 12px;border-radius:6px;background:rgba(31,53,80,.88);color:#fff;font-weight:600">${h.label}</div></div>`).join('')}</div>`;
    } else {
      body = `<img src="data:image/png;base64,${await shoot(sc.e, sc.bounds, W, true)}" style="display:block">`;
    }
    await frame.bringToFront();
    await frame.setContent(`<!DOCTYPE html><html><body style="margin:0;width:${W}px;height:${H}px;overflow:hidden;font:17px/1.4 system-ui,'Segoe UI',sans-serif">
      <div style="height:${CAP}px;box-sizing:border-box;padding:16px 28px;background:linear-gradient(135deg,#1f3550,#2d4f7a);color:#fff">
        <div style="font-size:26px;font-weight:600">${sc.title}</div>
        <div style="opacity:.85;margin-top:2px">${sc.sub}</div></div>${body}</body></html>`);
    await frame.screenshot({ path: `${OUT}/${sc.name}.png` });
    console.log('wrote', sc.name);
  }
} finally {
  await browser.close();
}
