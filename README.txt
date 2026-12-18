Desmos Arrows & End Dots (browser extension for Chrome and Firefox, version 0.1)

Install in Chrome, Edge or another Chromium browser (version 111 or later)
1. Unzip this folder somewhere it can stay (the browser loads it from that folder each time).
2. Open chrome://extensions, switch on "Developer mode" (top right), click "Load unpacked"
   and choose the "extension" folder (the one that contains manifest.json).
3. Reload any open Desmos calculator tabs.

Install in Firefox (version 140 or later)
1. Open about:debugging#/runtime/this-firefox, click "Load Temporary Add-on…"
   and choose manifest.json in the "extension" folder.
2. Reload any open Desmos calculator tabs.
A temporary add-on is removed when Firefox closes. To keep it installed, it has to be
signed by Mozilla (addons.mozilla.org).

Use
Open a curve's style menu in desmos.com/calculator. Under the line style:
  - Arrows: None (default) / Ends / All
  - End dots: on or off (closed if the end point is included, open if not)
Under the line width:
  - Arrow size (px) and dot size. Leave blank to scale with the line width.
Settings are saved with the graph. The generated arrows and dots live in an
"Arrows & end dots (add-on)" folder.

Extension settings (click the extension's icon in the toolbar)
  - Hide the add-on's folder (on by default): makes the folder a Desmos "secret"
    folder, so it is left out of the expression list. Arrows and dots still draw,
    and the folder stays hidden in saved graphs, even for people without the extension.
  - Redraw delay (default 50 ms): how often arrows and dots are redrawn while you
    pan, zoom or drag a slider. Raise it if a large graph becomes sluggish.

Updating
Replace the files in the "extension" folder, then reload the extension: the reload icon on
its card in chrome://extensions, or "Reload" in Firefox's about:debugging page.

The extension only asks for storage (to keep its two settings) and collects no data.
It runs only on www.desmos.com/calculator pages.

Development (needs Node.js; run npm install once)
  npm run lint    check the extension with Mozilla's add-on linter
  npm run build   lint, then make the store zip in dist/ (the same zip suits the Chrome Web
                  Store and addons.mozilla.org; it holds only the files in "extension")
  npm test        load the extension into fresh Chrome and Firefox profiles and check it on
                  desmos.com (screenshots in tests/screenshots)
Bump "version" in extension/manifest.json before each store upload.
