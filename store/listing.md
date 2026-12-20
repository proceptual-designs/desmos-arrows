# Store listings

Text and form answers for the Chrome Web Store and addons.mozilla.org (AMO). Images are in this
folder; remake them with `npm run store-assets` and `npm run gallery`. Upload `dist/arrows_end_dots_for_desmos-<version>.zip`
(from `npm run build`) to both stores.

## Shared text

**Name:** Arrows & End Dots for Desmos

**Summary** (132 characters at most for Chrome; it is the manifest's `description`):

> Per-curve arrowheads where a Desmos graph leaves the screen, open or closed dots where it ends, and dots marking jumps and holes.

**Description:**

```
Add arrowheads, end dots, and dots at jumps and holes to curves in the Desmos graphing calculator (desmos.com/calculator), one curve at a time.

ARROWS
Open a curve's style menu and choose, under the line style:
• None (default)
• Ends: arrows only where a branch of the graph leaves for good, such as the ends of a line or the arms of an asymptote
• All: an arrow everywhere the graph leaves the screen

END DOTS
Switch on end dots to mark where a graph stops: a closed dot if the end point is included, an open dot if it isn't. The extension works this out from the curve itself, so y = √x {x < 4} gets a closed dot at (0, 0) and an open dot at (4, 2).

JUMPS AND HOLES
With end dots on, the extension also finds where a graph jumps, has a missing point, or has a single point off the curve, and marks it the way you would by hand, on every kind of curve:
• Steps and jumps: floor(x) gets a closed dot where each step starts and an open dot where the one before ends.
• Holes: (x² − 1)/(x − 1) gets an open dot at its missing point (1, 2), and so does tan(x)/x at (0, 1).
• Single points: a function defined differently at one point gets a closed dot there and an open dot in the gap.
This can be switched off in the toolbar popup.

SIZES
Arrow size and dot size follow the curve's line width, or you can set them yourself under the line width.

WORKS WITH YOUR GRAPHS
• Handles y = f(x), x = g(y), polar and parametric curves, and restricted domains.
• Arrows and dots redraw as you pan, zoom, edit or drag a slider.
• Settings are saved in the graph. The arrows and dots are ordinary Desmos expressions in one folder, so a saved or shared graph still shows them, as last drawn, to people who don't have the extension.
• The extension's own edits never enter the undo history, so Ctrl+Z only undoes your changes.

SETTINGS
Click the toolbar icon to choose whether the folder of generated expressions is marked as a Desmos "secret" folder, whether jumps and holes get dots, and how often arrows and dots redraw while you pan or zoom.

PRIVACY
The extension collects no data. It only stores its three settings in your browser, and only runs on desmos.com/calculator.

Free and open source (MIT): https://github.com/proceptual-designs/desmos-arrows

An independent project, not affiliated with or endorsed by Desmos Studio. Desmos is a trademark of Desmos Studio PBC.
```

**Homepage / support:** https://github.com/proceptual-designs/desmos-arrows
(issues: https://github.com/proceptual-designs/desmos-arrows/issues)

**Images:**

| File | Size | Use |
| --- | --- | --- |
| `screenshot-1-graph.png` | 1280×800 | Both stores. Caption: Arrows where curves leave the screen, and a closed dot where one ends. |
| `screenshot-2-curves.png` | 1280×800 | Both stores. Caption: Arrows on every arm, an open dot at a missing point, and dots at the ends of a parametric curve. |
| `screenshot-3-menu.png` | 1280×800 | Both stores. Caption: Turn arrows and dots on per curve, in its style menu. |
| `screenshot-4-popup.png` | 1280×800 | Both stores. Caption: Three settings in the toolbar popup. |
| `promo-small-440x280.png` | 440×280 | Chrome only: small promo tile. |
| `promo-marquee-1400x560.png` | 1400×560 | Chrome only: marquee promo tile. |
| `../extension/icons/icon128.png` | 128×128 | Chrome: store icon. |

The four screenshots above are the store's screenshots (graphs in Desmos's projector mode, so the
lines are easy to see). The behaviour gallery (`gallery/`, 1280×800, captions built in;
`npm run gallery`) is for the README or AMO, if wanted.

| File | Shows |
| --- | --- |
| `gallery/01-ends-vs-all.png` | Ends and All side by side |
| `gallery/02-asymptotes.png` | Arrows on every arm of `3/(x²−4)` and `tan(x)/x`, and the hole at (0, 1) |
| `gallery/03-domain-ends.png` | Open and closed dots, including ends at −4/3 and 2π |
| `gallery/04-jumps-and-holes.png` | Dots at jumps, a hole and a single point off the curve |
| `gallery/05-curve-types.png` | `x = g(y)`, polar and parametric curves |
| `gallery/06-sizes.png` | Arrow and dot sizes following the line width |
| `gallery/07-sliders.png` | The same curve at two slider values |

## Chrome Web Store (developer dashboard)

**Store listing**

- Category: Education
- Language: English

**Privacy practices**

- Single purpose: Adds arrowheads, open or closed end dots, and dots at jumps and holes to curves in the Desmos graphing calculator.
- Permission justification, `storage`: Keeps the extension's three settings (whether to hide its folder, whether to mark jumps and holes, and the redraw delay) in browser storage.
- Host permission justification (the content scripts run on `https://www.desmos.com/calculator*`): The extension draws arrows and dots inside the Desmos calculator page, so it must run on that page. It runs on no other site.
- Remote code: No, I am not using remote code.
- Data usage: tick none of the data types. Tick all three certifications (no selling or transfer of user data, no use unrelated to the item's purpose, no use for creditworthiness or lending).
- Privacy policy URL: not needed, as no user data is collected. If the form insists:
  https://github.com/proceptual-designs/desmos-arrows#privacy

**Distribution:** Public, all regions. Free.

## addons.mozilla.org (Developer Hub)

- Distribution: On this site (listed).
- Add-on URL: `arrows-end-dots-for-desmos`
- Summary (250 characters at most): use the shared summary.
- Description: use the shared description.
- Categories (Firefox): Other.
- Support website: https://github.com/proceptual-designs/desmos-arrows/issues
- Licence: MIT License.
- Privacy policy: none (no data collected; declared in the manifest as `data_collection_permissions: none`).
- Source code: not needed. The extension has no build step and no minified or generated code; the zip is the source.

**Release notes** (asked for with each new version):

```
0.1.1
• New icon with a clear background, so it looks right on light and dark toolbars.
• End dots are a little bigger by default (size 12, up from Desmos's 9); you can still set a size per curve.
• A curve added after you turn dots on no longer shows through the open dots: the add-on's drawings are kept after your expressions, while labels and points you can drag stay on top.
```

**Notes to reviewer:**

```
No build step: the uploaded files are the source (also at https://github.com/proceptual-designs/desmos-arrows).
To try it: open https://www.desmos.com/calculator, type y=1/x, open the curve's style menu (long-press the coloured icon next to the expression) and choose "Ends" under the line style. Arrowheads appear where the graph leaves the screen. Turn on the end-dot button and try y=\sqrt{x}\{x<4\} for a closed dot at (0,0) and an open dot at (4,2), or y=floor(x) for dots at each jump.
content.js runs in the page's main world ("world": "MAIN") because it needs the page's Desmos calculator object (window.Calc); bridge.js runs in the isolated world and passes the three settings from storage.sync to the page as data attributes.
```
