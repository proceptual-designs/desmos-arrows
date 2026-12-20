// Makes the extension's icons (extension/icons/icon<size>.png) from the drawing below, with a clear
// background so they suit light and dark browser toolbars alike.
// usage: node store/make-icons.mjs [preview.png]   (with a path: also a preview on light and dark)
// Uses the installed Chrome (CHROME_PATH to override).
import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ICONS = fileURLToPath(new URL('../extension/icons', import.meta.url));
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const SIZES = [16, 32, 48, 128];

// A little ghost, on a 128 grid: a Desmos-blue arch y = f(x) whose arrowheads, V shapes with
// rounded tips, make the hem, and a red closed dot and open dot for eyes. The open dot's hole is
// cut through the whole drawing, so it shows the toolbar's own colour wherever it sits.
// Two versions: the full one, and for 16 px a simpler one (no line between the eyes, bigger eyes
// and hole), as fine detail is lost at that size. The 128 px icon keeps a 16 px clear margin
// (artwork 96 px), as the Chrome Web Store asks; the toolbar sizes use the whole square.
const BLUE = '#2d70b3', RED = '#c74440';
const f = (v) => v.toFixed(2);
const T1 = [24, 110], T2 = [104, 110], C = [64, -50];   // arch: quadratic from tip to tip, top at y 30
function vee(tip, ctrl, len, sw) {     // V arrowhead at tip, its arms back along the curve at ±38°
  const dx = ctrl[0] - tip[0], dy = ctrl[1] - tip[1], l = Math.hypot(dx, dy), ux = dx / l, uy = dy / l;
  const a = (38 * Math.PI) / 180, arm = (s) => [tip[0] + len * (ux * Math.cos(a) - s * uy * Math.sin(a)), tip[1] + len * (s * ux * Math.sin(a) + uy * Math.cos(a))];
  return `<polyline points="${[arm(1), tip, arm(-1)].map((p) => p.map(f).join(',')).join(' ')}" fill="none" stroke="${BLUE}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"/>`;
}
function svg({ simple, margin }) {
  const sw = simple ? 20 : 17;                            // line width of arch and arrowheads
  const E = simple ? { y: 74, cx: 42, ox: 84, cr: 19, or: 16, ring: 11 } : { y: 76, cx: 44, ox: 82, cr: 15, or: 12, ring: 8.5 };
  const hole = E.or - E.ring / 2;
  const art = `<g mask="url(#hole)">
    <path d="M${T1} Q${C} ${T2}" fill="none" stroke="${BLUE}" stroke-width="${sw}"/>
    ${vee(T1, C, simple ? 30 : 34, sw)}${vee(T2, C, simple ? 30 : 34, sw)}
    ${simple ? '' : `<line x1="${E.cx}" y1="${E.y}" x2="${E.ox}" y2="${E.y}" stroke="${RED}" stroke-width="12"/>`}
    <circle cx="${E.cx}" cy="${E.y}" r="${E.cr}" fill="${RED}"/>
    <circle cx="${E.ox}" cy="${E.y}" r="${E.or}" fill="none" stroke="${RED}" stroke-width="${E.ring}"/>
  </g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <mask id="hole" maskUnits="userSpaceOnUse" x="-20" y="-20" width="168" height="168">
    <rect x="-20" y="-20" width="168" height="168" fill="#fff"/><circle cx="${E.ox}" cy="${E.y}" r="${f(hole)}" fill="#000"/>
  </mask>
  ${margin ? `<g transform="translate(16 16) scale(0.75)">${art}</g>` : art}
</svg>`;
}

const browser = await puppeteer.launch({ browser: 'chrome', executablePath: CHROME, headless: true });
try {
  const page = await browser.newPage();
  for (const s of SIZES) {
    const url = 'data:image/svg+xml;base64,' + Buffer.from(svg({ simple: s === 16, margin: s === 128 })).toString('base64');
    await page.setViewport({ width: s, height: s, deviceScaleFactor: 1 });
    await page.setContent(`<html><body style="margin:0;background:transparent"><img src="${url}" width="${s}" height="${s}" style="display:block"></body></html>`);
    await page.screenshot({ path: `${ICONS}/icon${s}.png`, omitBackground: true });
  }
  const preview = process.argv[2];
  if (preview) {   // each size on light and dark toolbar colours, and 16 and 32 px enlarged
    const src = (s) => 'data:image/png;base64,' + readFileSync(`${ICONS}/icon${s}.png`).toString('base64');
    const row = (bg) => `<div style="background:${bg};padding:12px;display:flex;gap:16px;align-items:center">${
      SIZES.map((s) => `<img src="${src(s)}" width="${s}" height="${s}">`).join('')}${
      [16, 32].map((s) => `<img src="${src(s)}" width="${s * 4}" height="${s * 4}" style="image-rendering:pixelated">`).join('')}</div>`;
    await page.setViewport({ width: 520, height: 600, deviceScaleFactor: 1 });
    await page.setContent(`<html><body style="margin:0">${['#ffffff', '#dee1e6', '#35363a', '#1f1f1f'].map(row).join('')}</body></html>`);
    await page.screenshot({ path: preview });
  }
} finally {
  await browser.close();
}
