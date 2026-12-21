# AGENTS.md

Notes for anyone (people or coding agents) changing this repository: how the extension works, why
it is built the way it is, and how to build, test and release it. User-facing documentation is in
[README.md](README.md).

## What it is

A Manifest V3 browser extension for Chrome (111+) and Firefox (140+, Android 142+) that adds
per-curve arrowheads and open/closed end dots to graphs in desmos.com/calculator.

## Layout

```
extension/            everything that ships; this folder is the extension and the zip's contents
  manifest.json       one manifest for both browsers
  bridge.js           isolated-world content script: reads settings from storage, passes them on
  content.js          main-world content script: all the logic (about 1300 lines, one IIFE)
  popup.html/.js      toolbar popup: hide the folder, mark jumps and holes, redraw delay
  icons/              16, 32, 48, 128 px, clear background (made by store/make-icons.mjs)
tests/browser-test.mjs  end-to-end test in real Chrome and Firefox (Puppeteer)
store/                store listing text and form answers (listing.md), images, and the scripts that make
                      them (make-assets.mjs: store images; make-gallery.mjs: gallery/ of behaviours;
                      make-icons.mjs: the extension's icons, drawn as SVG, `npm run icons`)
package.json          dev tooling only: web-ext and puppeteer-core; the extension has no build step
dist/                 build output (git-ignored)
```

The shipped files must stay in `extension/`. Chrome's "Load unpacked" refuses any folder that
contains a file or folder name starting with `_`, and `node_modules` has dozens, so the extension
cannot live at the repository root next to the tooling.

## How it works

### Two content scripts

- `content.js` runs with `"world": "MAIN"` because it needs the page's own `Calc` object (the
  Desmos calculator API). Main-world scripts have no access to extension APIs.
- `bridge.js` runs in the isolated world, reads the three settings with `chrome.storage.sync`, and
  passes them to the page as `data-arw-hide-folder`, `data-arw-jumps` and `data-arw-delay`
  attributes on `<html>`.
  It also listens for changes, so a toggle in the popup reaches open tabs immediately.
  `content.js` watches those attributes with a `MutationObserver`.
- `"world": "MAIN"` sets the minimum browser versions (Chrome 111, Firefox 128). Firefox's
  minimum is 140 (142 on Android) because that is where `data_collection_permissions` is read.

### Desmos does the maths; the extension does the geometry

The extension never parses or evaluates maths itself. For each enabled curve it adds:

- a hidden list `X_{arw<id>n<k>}` that it fills with the sample points it wants, and
- one or two `Calc.HelperExpression`s of the form `[expr for x = X]`, which Desmos evaluates.

Desmos has no way to remove a `HelperExpression`, and one that is only unobserved is still
evaluated, so each new slot (after the curve or a function it uses is edited) gets a list with a
new name (`k`): the old helpers then refer to a list that no longer exists and cost nothing.
Each request is tagged: the list is `join([nonce], samples)` and the helper returns the nonce as
its last element, so a stale result is never mistaken for the current one (`sampleRaw`). Lists are
sent in chunks of 9000 because Desmos lists hold at most 10000 entries.

`parseCurve` recognises `y = f(x)`, `x = g(y)`, `r = f(θ)`, parametric `(x(t), y(t))`, named
functions `f(x) = …` and bare expressions in `x`. Implicit curves, inequalities and points are
skipped.

`computeCurve` then works in pixel space:

- **Edge crossings:** a coarse sample (1500 points across the screen, or 4000 across the domain
  for parametric and polar curves), refined with a fine sample in each crossing interval. On a
  `y = f(x)` or `x = g(y)` curve, a crossing that is really a jump off the screen (a fine step far
  bigger than the steps either side, `fineJump`) gets no arrow: Desmos draws no line across it.
- **Numbers sent to Desmos** are exact (`num`, used for every sample position) or 15 significant
  digits (`fmt`, for drawing), never rounded to a fixed number of decimals, which would move
  samples at deep zoom. Very large and very small numbers are written `m·10^{k}`: Desmos would
  read `1e+30` as 1·e + 30.
- **Curves Desmos can't evaluate this way** (list-valued ones such as `x + [1,2,3]`): after two
  coarse samples get no answer at all, the curve's slot is marked dead and skipped until the
  expression changes, so its timeout doesn't hold up every redraw of the other curves.
- **Arrowheads:** back along the tangent from the crossing, then out to each side, drawn as
  `polygon(A, tip, B, tip)`. The tip goes exactly on the screen edge (the ray through the
  crossing is extended to the edge), so none of the curve shows beyond it. Exits are detected
  against a box 0.5 px inside the screen: a `y = f(x)` curve is sampled from edge to edge, and
  without the inset its end samples would never count as outside. Sizes scale with line width
  unless the user sets one.
- **Ends vs All:** branches are split at undefined points and at asymptotes. An off-screen
  excursion is an asymptote if its peak keeps growing as it is zoomed into (`zoomLevels`,
  `unboundedPx`). "Ends" draws arrows only where a branch leaves for good; "All" draws one at
  every exit.
- **End dots:** each domain end is found by bisection, then snapped to the simplest nearby number
  (a fraction, a fraction of π, or the square root of a fraction). Desmos evaluates the curve
  there: defined means a closed dot, undefined an open dot, put at the curve's limit and only if
  the curve settles towards one (no dot in an oscillation such as sin(1/x)).
  - The numbers in the curve's restrictions and piecewise conditions (`boundsOf`) are evaluated
    by Desmos, and an end near one of them is tested at exactly that value. Computed here, 7π/6
    can be one unit in the last place away from Desmos's own value, on the wrong side of the end.
  - A single undefined sample between defined ones is a hole, not a domain end; it goes to the
    hole check below.
- **Jumps, holes and single points** (every kind of curve, when end dots are on and the popup's
  "Mark jumps and holes" is on). Distances are measured in pixels: for `y = f(x)` and `x = g(y)`
  only in the function's value, for parametric and polar curves between points (`gap`).
  Parametric and polar curves are only checked strictly inside their domain, because the helper
  evaluates past its ends.
  - Jumps: a sample step much bigger than its neighbours (`jumpPx`) is bisected; if the gap
    doesn't shrink, it is a jump, and its position is snapped as above. With more than `maxJumps`
    in view, no jumps are marked (rather than only the first ones).
  - Holes can't be seen in the samples, so the curve is also evaluated at "nice" numbers in view
    (`niceNumbers`: fractions with small denominators, decimals on the view's own scale, square
    roots and fractions of π; about `nicePts` of them), and at the numbers in its conditions.
  - And where a denominator or a log's argument is zero. `denominators` collects, among the
    parts that contain the curve's variable (x, y, t or θ): each `\frac` denominator, the base
    of a negative power, the argument of `ln`, `log` and `log_b` (unwrapped if it is `|u|`), the
    cos hidden in tan and sec, the sin in cot and csc and the sinh in coth and csch, and the same
    inside any function the curve calls that is defined in another expression (`g(t) = …` or
    `h(a, b) = …`, subscripted parameters included, with the call's arguments put in; two levels
    deep). They are evaluated whenever end dots are on, because their zeros are also exact
    candidates for domain ends (the end of `(x − e) ln(x − e)` is at exactly e, and open), so the
    zeros are found before the ends are.
    Names are matched as tokens (`TOK`): Desmos names are single letters or Greek letters with an
    optional subscript, so `kx` contains x, `\pi\theta` contains θ and `x_{1}` does not contain x.
    The same test decides which sides of a condition are bounds (those without the curve's own
    variable). Expressions using a sum's or a list comprehension's index are skipped, and any
    denominator helper Desmos doesn't answer within 250 ms of the curve's is dropped. The slot gets a helper for each (`hd`), so Desmos evaluates them at the same points as
    the curve. In the coarse sample, a sign change, or a dip in |denominator| much deeper than a
    smooth minimum (for (x − e)², which touches zero), is narrowed down (`rootPts` a round). A
    sign change through infinity (the denominator's own asymptote) and a dip that stays above
    zero are dropped. Then the 129 doubles around the estimate are tried for one where Desmos
    gets exactly 0. That finds holes at e, ln 2 or 0.73 at any zoom. If no double gives 0, the
    estimate is used and marked inexact: Desmos draws straight through it, but it still gets an
    open dot, unless the denominator is in a piecewise definition and the curve is defined at
    every double tried (the branch it is in doesn't apply there). At most `maxRoots` per curve.
  - Each such point c is evaluated at c ± δ, 10δ and 100δ. A one-sided limit is settled if the
    values agree to within 1.5 px and the differences shrink towards c. If both limits are
    settled and agree, an undefined c is a hole (open dot) and a c off the limit is a single point
    (closed dot, plus an open dot at the limit). If they disagree, it is a jump: a closed dot on
    the side c belongs to and an open dot on the other, and the branch is split for "Ends".
    Unsettled limits (asymptotes, log singularities, oscillation such as sin(1/x)) give no dots.
  - If this sampling times out, only the jump and hole dots are lost.
  - Not covered: holes from other sources at numbers that aren't "nice" (for example from
    user-defined lists, or a function written without parentheses around its argument).
  - Cost: about 7 × `nicePts` extra evaluations per redraw for each curve with dots on, the
    denominators and log arguments at every sample, and a few more round trips when one has a zero.

All tuning constants are in `CFG` at the top of `content.js`, and are exposed in the console as
`desmosArrows.CFG`.

### What the extension writes into the graph

- Every generated expression has an id starting `arw_`. All live in one folder (`arw_folder`)
  with a text note (`arw_note`) that tells people not to edit them. Per curve: `arw_x_<id>`
  (the hidden sample list, which also stores the settings), `arw_a_<id>` (arrow polygons),
  `arw_c_<id>` (closed dots) and `arw_o_<id>` (open dots).
- **Settings are saved in the graph**, in the label of `arw_x_<id>`:
  `arrows=none|ends|all;dots=0|1[;as=<arrow px>][;ds=<dot size>]`. This is a stored format:
  graphs already saved depend on it, so only ever extend it compatibly.
- **The `arw_` ids and the label format are permanent.** Renaming them would orphan the
  generated expressions in every saved graph.
- The drawings stay in the saved graph as plain expressions, so a shared graph still shows the
  arrows and dots, as last drawn, to people without the extension.
- **"Hide the add-on's folder"** sets the folder's `secret` flag. Desmos leaves secret folders out
  of the expression list, but shows them when its author features are on
  (`Calc.settings.authorFeatures`), which is probably the case for a logged-in user editing their
  own graph. This has not been checked while logged in.
- **The folder is kept last.** Desmos draws curves in list order and fills an open dot with the
  background, so a curve listed after the folder would show through the dots and cover the
  arrows. Desmos adds new expressions at the end, so `update()` moves the folder back to the end
  with a rebuild when a visible curve or region (`coversOurs`) is listed after it and something is
  drawn. Points and sliders don't count: a point the user lists after the folder stays on top of
  the dots. The move waits until nobody is typing (no math field has focus), pressing (no mouse
  button or touch is down: setState would cut a pan or drag short) or in a style menu (`busy`);
  until then the drawing goes on, and the move is retried every 200 ms (`retryPending`). Focus
  events aren't enough: when a tap on a curve ends editing on a phone, Desmos removes the math
  field, and Firefox sends no `focusout` for a focused element that is removed.
  A rebuild keeps what is already drawn, so nothing blinks while it is redrawn.
  Desmos draws labels and movable points after every curve, so they stay on top of the arrows and
  dots. Desmos's folder flag `inFrontOfEverything` (DesModder's "draw on top") is deliberately
  not used: it would draw the add-on's arrows and dots over those too.

### Keeping out of the user's way

- **Undo:** every edit the extension makes goes through `quiet()`, which wraps it in Desmos's
  `controller.pushWithHistoryReplacement()` / `popWithHistoryReplacement()` so it never becomes
  an undo step. Ctrl+Z must only ever undo the user's own edits; `npm test` checks this.
- **Colours:** Desmos gives each new expression the next colour in its rotation. `setState` would
  restart the rotation, so `rebuild` puts it back afterwards.
- **Rebuilds and helpers:** after a `Calc.setState`, Desmos stops evaluating the existing
  `HelperExpression`s, so `rebuild` bumps `generation` and every slot is made again (old helpers
  don't pile up). A slot marked dead stays dead across rebuilds.
- **Structure vs content:** `update()` compares the expected list of `arw_` expressions (ids,
  order, folder membership, secret flag) with the graph, and whether the folder must be moved (see
  above). Only if so does it rebuild the structure with one `Calc.setState` (`rebuild`). Otherwise it
  changes only the expressions whose values changed, with `Calc.setExpressions`.
- **Open menus:** `setState` closes an open style menu, so a rebuild is deferred while one is open
  (`pendingStructure`) and runs once it has closed (checked every 200 ms), even if a field still has focus (the curve
  just turned on needs it). A deferred move of the folder (`pendingOrder`) waits until `busy` is
  over.
- **Redraw throttle:** redraws are throttled, not debounced. While you pan or drag a slider the
  arrows keep up, redrawing at most once per delay (popup setting, default 50 ms). Each redraw
  reads the latest state, and a redraw is skipped when nothing relevant changed (`signature()`).

### Exported images

Desmos's Share → Export Image dialog renders through `Calc.asyncScreenshot(opts, callback)`, with
its own `width`, `height`, `mode` (`preserveX`), `mathBounds` and line thickness
(`settings.graphLineWidth`: Thin 2.5, Medium 3.5, Thick 5). The view of the image differs from the
screen's, so arrows computed for the screen would stop short of, or run past, the image's edges.

`hookScreenshots` wraps `Calc.asyncScreenshot`. For each call it sets `exportView` (the image's view,
from `viewForShot`, with `k = graphLineWidth / 2.5` to scale sizes the way Desmos scales lines),
redraws, takes the picture, then clears `exportView` and redraws for the screen. The callback gets
the image only after that redraw, so code that reads the graph there sees the screen's drawing.
Calls are queued. If Desmos throws, or doesn't answer within 30 s, the screen's drawing is put
back and the queue moves on.
The dialog does not re-render its preview when the graph changes, so redrawing cannot loop.
`npm test` checks both the export and the return to the screen. Share → Print draws correctly
without any of this (checked by hand). Not covered: the synchronous `Calc.screenshot`, which can't
wait for a redraw.

### The style-menu controls

`injectMenu` (run from a `MutationObserver`, throttled to one call per animation frame) finds the
open style menu and adds the controls, reusing Desmos's own classes (`dcg-segmented-control-*`,
`dcg-iconed-mathquill-row`, `dcg-do-not-blur`) so they look and behave like native ones. Every
added element has the class `arw-owned`.

- **Icons are built with DOM calls, never `innerHTML`.** Each icon is described as data, built once
  with `createElementNS` and cloned for each use. addons.mozilla.org flags `innerHTML`
  assignments; this is also faster.
- The size inputs stop key events from reaching Desmos, which would otherwise treat typing as
  calculator input.

### Desmos internals the extension depends on

These are not part of the public Desmos API and can change without notice. When something
breaks after a Desmos update, look here first:

- `Calc.controller.pushWithHistoryReplacement` / `popWithHistoryReplacement` (undo suppression;
  if missing, edits still work but would enter the undo history)
- `Calc.controller.getOpenItemMenu()` (which curve's menu is open)
- `Calc.expressionAnalysis` (skip curves with errors)
- `Calc.controller.listModel.colorIdx` (Desmos's place in its colour rotation: `setState` resets
  it, so `rebuild` restores it; if missing, new expressions may start the rotation again)
- CSS classes: `.dcg-expressions-options-menu`, `.dcg-line-segmented-option`,
  `.dcg-options-right-side`, `.dcg-line-thickness-row`

The public API parts used are `Calc.getState/setState`, `setExpression(s)`, `getExpressions`,
`HelperExpression`, `graphpaperBounds`, `observe`, `observeEvent` and `asyncScreenshot` (wrapped,
see above; the options the Export Image dialog passes are not documented).

## Later

- **More hole detection.** Holes are found at "nice" numbers and where a denominator or a log's
  argument (including hidden ones and those in other functions' definitions) is zero. Still
  missed: undefined points from other sources at numbers that aren't nice, such as functions
  defined by lists or piecewise definitions with conditions in another variable.

## Rules for changes

- **One codebase, one manifest, both browsers.** Use only APIs both support (`chrome.*` works in
  Firefox). Firefox ignores `minimum_chrome_version` and Chrome ignores
  `browser_specific_settings`. Neither shows anything to store users, so don't generate
  per-browser manifests.
- **The Firefox add-on ID `desmos-arrows@proceptual.dev` must never change**: it identifies the
  add-on on addons.mozilla.org and keys its stored settings.
- No `innerHTML` (or `outerHTML`, `insertAdjacentHTML`); `npm run lint` must stay at 0 warnings.
- No new permissions without a strong reason. The extension asks only for `storage` and runs
  only on `https://www.desmos.com/calculator*`. If it ever collects data, update
  `data_collection_permissions` in the manifest and the README's privacy section.
- Keep the extension's edits out of undo (use `quiet()`), and keep the `arw_` ids and label
  format compatible (see above).
- Treat this as a new project: don't add notes about earlier versions or other
  ways of running the code.

## Build

```
npm install        # once
npm run lint       # Mozilla's add-on linter (web-ext lint) on extension/
npm run build      # lint, then dist/arrows_end_dots_for_desmos-<version>.zip
```

The `webExt` key in `package.json` points `web-ext` at `extension/` and `dist/`. The zip contains
exactly the files in `extension/` and is uploaded unchanged to both the Chrome Web Store and
addons.mozilla.org.

## Test

```
npm test                               # both browsers
node tests/browser-test.mjs chrome     # one browser
```

The test starts the installed Chrome and Firefox headless, each with a new temporary profile, and
loads the extension. In Chrome it uses Puppeteer's `enableExtensions`; in Firefox,
`browser.installExtension`. It then opens desmos.com/calculator (so it needs a network connection)
and checks 41 things in each browser:

- the extension runs and its settings arrive
- arrowheads for `y = 1/x` with Ends
- a closed dot at (0, 0) and an open dot at (4, 2) for `√x` with `x < 4`, both size 12
- the folder is secret and not in the expression list
- ends at -4/3 and 2π get the right dots (closed for `≤`, open for `<`)
- dots at the jumps of `floor(x)` and at the hole of `(x²−1)/(x−1)`
- an open dot at the hole of the bare expression `tan(x)/x`, gone when "Mark jumps and holes" is off
- open dots at holes where a denominator is zero, at e and ln 2, from cot, and inside a function
  defined in another expression
- a hole from a log, (x − e) ln|x − e|, and an open end at e for (x − e) ln(x − e)
- a hole inside a function of two variables
- holes and jumps on a parametric curve, and a hole on a polar curve
- a bound set by a slider named t, a hole where kx − ke is zero, and no dot where a piecewise
  branch that doesn't apply has a zero
- new expressions get the same automatic colours with the add-on on as without
- a square wave gets no arrows at its jumps, and an end at `x ≤ 7π/6` gets a closed dot
- a curve added after the folder stays put while a math field has focus, then moves above the
  folder, and an open dot it crosses is filled with the background, on screen in light and dark
  mode as well as in an exported image
- a point added after the folder stays there, and a new curve waits while a mouse button is down
- a movable point on an open dot is drawn over it and can be dragged with the mouse
- arrow tips exactly on the screen edge
- an exported image gets arrows at its own edges, and the screen's arrows are back by the time
  the image is handed over
- the style menu opens (by long-pressing the expression icon) and has the four buttons and two
  size rows, with icons that render
- clicking "All" updates the menu and the label saved in the graph
- two edits are undone by exactly two real Ctrl+Z presses
- no add-on errors in the console

It exits non-zero if any check fails. Screenshots go to `tests/screenshots/` (git-ignored).

- Browser paths default to the standard Windows install locations. Override them with
  `CHROME_PATH` and `FIREFOX_PATH`.
- On Windows, Firefox occasionally fails to start (`spawn EBUSY`); the test retries the launch up
  to three times.
- Desmos ignores undo clicks sent from a script (`element.click()`), so undo must be tested with
  real input (Puppeteer keyboard or mouse).
- The tests run logged out, so they do not cover author mode or saving a graph to an account.

On Firefox for Android (by hand; not part of `npm test`): connect the phone over USB with USB
debugging on, turn on Firefox's Settings → Remote debugging via USB, and run
`npx web-ext run -t firefox-android --android-device <id from adb devices>`. The add-on is
installed as a temporary add-on. Check typing with Desmos's keypad, tapping a curve or panning
straight after, the style menu (long-press the icon), and the popup (Firefox menu → Extensions;
it opens as a full page).

For a quick manual check in the page console: `desmosArrows.set('<expression id>', {arrows:
'ends', dots: true})` turns a curve on, `desmosArrows.refresh()` forces a redraw, and
`desmosArrows.settings` holds the per-curve settings.

## Release

1. Bump `version` in `extension/manifest.json`. Both stores reject a version they have already
   received. Keep `package.json`'s version in step.
2. `npm test`, then `npm run build`.
3. If the UI changed, remake the store images with `npm run store-assets` and `npm run gallery`
   (Chrome, logged out).
   Upload `dist/arrows_end_dots_for_desmos-<version>.zip` to the Chrome Web Store and to
   addons.mozilla.org, with the text and form answers in `store/listing.md`. AMO may ask for
   source code; the extension has no build step, so the zip is the source.
4. Commit and tag the release (`v<version>`).
