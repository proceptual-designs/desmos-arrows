# Arrows & End Dots for Desmos

A browser extension for Chrome and Firefox that adds, per curve, in the
[Desmos graphing calculator](https://www.desmos.com/calculator):

- **arrowheads** where a graph leaves the screen,
- **open or closed dots** where a graph ends (closed if the end point is included, open if not),
  and
- **dots at jumps and holes:** steps such as `floor(x)`, missing points such as (1, 2) on
  `(x² − 1)/(x − 1)`, and single points off the curve.

An independent project, not affiliated with or endorsed by Desmos Studio. Desmos is a trademark
of Desmos Studio PBC.

## Install

### Chrome, Edge or another Chromium browser (version 111 or later)

1. Put this repository's `extension` folder somewhere it can stay (the browser loads it from
   that folder each time).
2. Open `chrome://extensions`, switch on **Developer mode** (top right), click **Load unpacked**
   and choose the `extension` folder (the one that contains `manifest.json`).
3. Reload any open Desmos calculator tabs.

### Firefox (version 140 or later)

1. Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…** and choose
   `manifest.json` in the `extension` folder.
2. Reload any open Desmos calculator tabs.

A temporary add-on is removed when Firefox closes. To keep it installed, it has to be signed by
Mozilla (addons.mozilla.org).

## Use

Open a curve's style menu in desmos.com/calculator. Under the line style:

- **Arrows:** None (default) / Ends / All
  - *Ends:* only where a branch of the graph leaves for good (the ends of a branch, asymptotes).
  - *All:* everywhere the graph leaves the screen.
- **End dots:** on or off. Closed where the end point is included, open where it isn't.
- **Jumps and holes:** with end dots on, jumps, missing points (holes) and single points that sit
  off the curve are marked too, on every kind of curve the extension handles: a closed dot where
  the curve has a value and an open dot where it doesn't. This can be switched off in the popup.

Under the line width:

- **Arrow size** (px) and **dot size**. Leave blank to scale with the line width.

Settings are saved with the graph. The generated arrows and dots live in an
"Arrows & end dots (add-on)" folder.

## Extension settings

Click the extension's icon in the toolbar.

- **Hide the add-on's folder** (on by default): makes the folder a Desmos "secret" folder, so it
  is left out of the expression list. Arrows and dots still draw, and the folder stays hidden in
  saved graphs, even for people without the extension.
- **Mark jumps and holes** (on by default): with end dots on, also put dots at jumps, missing
  points and single points off the curve. Turn it off if redrawing a large graph becomes slow.
- **Redraw delay** (default 50 ms): how often arrows and dots are redrawn while you pan, zoom or
  drag a slider. Raise it if a large graph becomes sluggish.

## Updating

Replace the files in the `extension` folder, then reload the extension: the reload icon on its
card in `chrome://extensions`, or **Reload** in Firefox's `about:debugging` page.

## Privacy

The extension only asks for storage (to keep its three settings) and collects no data. It runs
only on `www.desmos.com/calculator` pages.

## Development

Needs Node.js; run `npm install` once.

| Command         | What it does |
| --------------- | ------------ |
| `npm run lint`  | Checks the extension with Mozilla's add-on linter. |
| `npm run build` | Lints, then makes the store zip in `dist/`. The same zip suits the Chrome Web Store and addons.mozilla.org; it holds only the files in `extension`. |
| `npm test`      | Loads the extension into fresh Chrome and Firefox profiles and checks it on desmos.com (screenshots in `tests/screenshots`). |

Bump `version` in `extension/manifest.json` before each store upload. See [AGENTS.md](AGENTS.md)
for how the extension works and the rules for changing it.

## Licence

MIT. See [LICENSE](LICENSE).
