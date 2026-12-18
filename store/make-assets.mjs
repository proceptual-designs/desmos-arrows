// Makes the store images from the real extension running in Chrome:
//   store/screenshot-1-graph.png   1280x800  y = 1/x and y = sqrt(x+1)+1 with arrows and end dots
//   store/screenshot-2-curves.png  1280x800  tan(x)/x (arrows, hole) and a parametric arc (end dots)
//   store/screenshot-3-menu.png    1280x800  a curve's style menu with the add-on's controls
//   store/screenshot-4-popup.png   1280x800  the toolbar popup's settings
// The graphs use Desmos's projector mode: thicker lines and larger text are easier to see.
//   store/promo-small-440x280.png  Chrome Web Store small promo tile
//   store/promo-marquee-1400x560.png  Chrome Web Store marquee promo tile
// usage: npm run store-assets      (CHROME_PATH overrides the Chrome location)
import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const EXT = fileURLToPath(new URL('../extension', import.meta.url));
const OUT = fileURLToPath(new URL('.', import.meta.url));
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const iconData = 'data:image/png;base64,' + readFileSync(`${EXT}/icons/icon128.png`).toString('base64');
const name = JSON.parse(readFileSync(`${EXT}/manifest.json`, 'utf8')).name;

const browser = await puppeteer.launch({
  browser: 'chrome', executablePath: CHROME, headless: true, pipe: true, enableExtensions: [EXT],
  defaultViewport: { width: 1280, height: 800, deviceScaleFactor: 1 },
});
try {
  const page = await browser.newPage();
  await page.goto('https://www.desmos.com/calculator', { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction(() => typeof Calc !== 'undefined' && Calc.controller && window.desmosArrows, { timeout: 60000 });
  // hide Desmos's log-in prompt so it doesn't cover the list
  await page.addStyleTag({ content: '.dcg-notice-wrapper { display: none !important; }' });

  // a graph with two curves, in projector mode (thicker lines, larger text), at equal x and y scales
  async function graph(ex, cx, cy, halfW) {
    await page.evaluate(async (ex, cx, cy, halfW) => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      Calc.setBlank();
      desmosArrows.settings.clear();
      Calc.updateSettings({ projectorMode: true });
      for (const e of ex) Calc.setExpression({ id: e.id, latex: e.latex, color: e.color, ...(e.extra || {}) });
      const px = Calc.graphpaperBounds.pixelCoordinates, halfH = halfW * px.height / px.width;
      Calc.setMathBounds({ left: cx - halfW, right: cx + halfW, bottom: cy - halfH, top: cy + halfH });
      await sleep(1000);
      for (const e of ex) desmosArrows.set(e.id, e.s);
      await sleep(3500);
    }, ex, cx, cy, halfW);
    await page.mouse.move(1270, 790);
  }

  const shot1 = [
    { id: 'a', latex: 'y=\\frac{1}{x}', color: '#2d70b3', s: { arrows: 'ends', dots: true } },
    { id: 'b', latex: 'y=\\sqrt{x+1}+1', color: '#c74440', s: { arrows: 'ends', dots: true } },
  ];
  await graph(shot1, 1, 1.5, 6);
  await page.screenshot({ path: `${OUT}/screenshot-1-graph.png` });

  await graph([
    { id: 'a', latex: '\\frac{\\tan\\left(x\\right)}{x}', color: '#2d70b3', s: { arrows: 'ends', dots: true } },
    { id: 'b', latex: '\\left(\\cos\\left(t\\right),2\\sin\\left(t\\right)-3.2\\right)', color: '#388c46',
      s: { arrows: 'none', dots: true }, extra: { parametricDomain: { min: '0', max: '\\frac{3\\pi}{2}' } } },
  ], 0, -0.4, 6);
  await page.screenshot({ path: `${OUT}/screenshot-2-curves.png` });

  // the same graph as screenshot 1, without the expression list and controls, for the marquee tile
  await graph(shot1, 1, 1.5, 6);
  const GW = 780, GH = 560, TOP = 46;   // TOP: Desmos's header bar, cropped off
  await page.setViewport({ width: GW, height: GH + TOP, deviceScaleFactor: 1 });
  await page.evaluate(async () => {
    Calc.updateSettings({ expressions: false, zoomButtons: false, settingsMenu: false, keypad: false });
    Calc.setMathBounds({ left: -4.5, right: 6.5, bottom: -2.45, top: 5.45 });
    await new Promise((r) => setTimeout(r, 3000));
  });
  await page.mouse.move(GW - 2, GH + TOP - 2);
  const graphPng = await page.screenshot({ encoding: 'base64', clip: { x: 0, y: TOP, width: GW, height: GH } });
  await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
  await page.evaluate(() => Calc.updateSettings({ expressions: true, zoomButtons: true, settingsMenu: true, keypad: true }));
  await graph(shot1, 1, 1.5, 6);

  // style menu for the second curve (long-press its icon)
  const icon = await page.$('.dcg-expressionitem[expr-id="b"] .dcg-expression-icon-container, .dcg-expressionitem[expr-id="b"] .dcg-tab');
  const box = await icon.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down(); await sleep(800); await page.mouse.up();
  await page.waitForSelector('.arw-controls', { timeout: 5000 });
  await sleep(500);
  await page.mouse.move(1270, 790);
  await page.screenshot({ path: `${OUT}/screenshot-3-menu.png` });

  // the toolbar popup, shown on a plain background at its real size
  // opened as a file, with a stand-in for the extension API that supplies the default settings
  const manifest = JSON.parse(readFileSync(`${EXT}/manifest.json`, 'utf8'));
  const pop = await browser.newPage();
  await pop.evaluateOnNewDocument((m) => {
    window.chrome = { runtime: { getManifest: () => m }, storage: { sync: { get: (d, cb) => cb(d), set() {} } } };
  }, manifest);
  await pop.goto(pathToFileURL(`${EXT}/popup.html`).href);
  await sleep(500);
  const popBox = await pop.evaluate(() => { const r = document.body.getBoundingClientRect(); return { w: Math.ceil(r.width), h: Math.ceil(r.height) }; });
  await pop.setViewport({ width: popBox.w, height: popBox.h, deviceScaleFactor: 2 });
  const popPng = (await pop.screenshot({ encoding: 'base64' }));
  await pop.close();

  const frame = await browser.newPage();
  await frame.setContent(`<!DOCTYPE html><html><body style="margin:0;width:1280px;height:800px;display:flex;align-items:center;justify-content:center;gap:72px;
    background:linear-gradient(135deg,#eef3f9,#dfe8f3);font:17px/1.5 system-ui,'Segoe UI',sans-serif;color:#223">
    <div style="max-width:430px"><div style="font-size:30px;font-weight:600;margin-bottom:14px">Three settings</div>
    <p style="margin:0 0 12px">Hide the add-on's folder from the expression list, choose whether jumps and holes get dots, and how often arrows and dots are redrawn while you pan, zoom or drag a slider.</p>
    <p style="margin:0;color:#556">Everything else is set per curve, in its style menu.</p></div>
    <img src="data:image/png;base64,${popPng}" style="width:${popBox.w * Math.min(1.6, 730 / popBox.h)}px;border-radius:10px;box-shadow:0 10px 36px rgba(20,40,80,.25)">
    </body></html>`);
  await frame.screenshot({ path: `${OUT}/screenshot-4-popup.png` });

  // small promo tile 440x280
  await frame.setViewport({ width: 440, height: 280, deviceScaleFactor: 1 });
  await frame.setContent(`<!DOCTYPE html><html><body style="margin:0;width:440px;height:280px;display:flex;align-items:center;gap:22px;padding:0 30px;box-sizing:border-box;
    background:linear-gradient(135deg,#ffffff,#e3ecf7);white-space:nowrap;font:600 29px/1.2 system-ui,'Segoe UI',sans-serif;color:#1f3550">
    <img src="${iconData}" style="width:104px;height:104px">
    <div>${name.replace(' for Desmos', '<div style="font-size:21px;font-weight:500;color:#4a6585;margin-top:6px">for Desmos</div>').replace('&', '&amp;')}</div>
    </body></html>`);
  await frame.screenshot({ path: `${OUT}/promo-small-440x280.png` });

  // marquee promo tile 1400x560: name and tagline on the left, the real graph on the right
  await frame.setViewport({ width: 1400, height: 560, deviceScaleFactor: 1 });
  await frame.setContent(`<!DOCTYPE html><html><body style="margin:0;width:1400px;height:560px;display:flex;overflow:hidden;
    background:linear-gradient(135deg,#ffffff,#e3ecf7);font:18px/1.45 system-ui,'Segoe UI',sans-serif;color:#1f3550">
    <div style="width:620px;box-sizing:border-box;padding:0 56px;display:flex;flex-direction:column;justify-content:center">
      <div style="display:flex;align-items:center;gap:24px;white-space:nowrap">
        <img src="${iconData}" style="width:112px;height:112px">
        <div style="font-size:40px;font-weight:600;line-height:1.15">Arrows &amp; End Dots<div style="font-size:26px;font-weight:500;color:#4a6585;margin-top:6px">for Desmos</div></div>
      </div>
      <p style="margin:34px 0 0;font-size:24px;line-height:1.4">Arrowheads where graphs leave the screen.<br>Open and closed dots where they end.</p>
      <p style="margin:16px 0 0;color:#4a6585">Set per curve in its style menu. Saved with the graph.</p>
    </div>
    <img src="data:image/png;base64,${graphPng}" style="width:${GW}px;height:${GH}px;box-shadow:-8px 0 28px rgba(20,40,80,.12)">
    </body></html>`);
  await frame.screenshot({ path: `${OUT}/promo-marquee-1400x560.png` });
  console.log('store images written to', OUT);
} finally {
  await browser.close();
}
