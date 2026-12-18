Desmos Arrows & End Dots (Chrome extension, version 0.1)

Install
1. Unzip this folder somewhere it can stay (Chrome loads it from that folder each time).
2. Open chrome://extensions, switch on "Developer mode" (top right), click "Load unpacked"
   and choose the folder that contains manifest.json.
3. Reload any open Desmos calculator tabs.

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
Replace content.js (or the whole folder), then click the reload icon on the
extension's card in chrome://extensions.

The extension only asks for storage (to keep its two settings). It runs only on www.desmos.com/calculator pages.
