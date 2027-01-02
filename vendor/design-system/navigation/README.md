---
title: Commonplace navigation — the §20 preset table, store, calibration, wheel classifier and right-press arbiter
tags:
  - platform
  - design
  - navigation
status: adopted        # DR-029 §2.3, 2026-09-26
audience: agent
date: 2026-09-26
---

# Navigation — which button moves the camera, not how

**This directory holds the parts of HOUSE_STYLE §20 that every app with a
canvas reads the same way**: the three presets as data, the per-device
preference, the onboarding's scoring, the wheel classifier that tells a
mouse wheel from a trackpad swipe and a pinch, and the right-press arbiter
that tells a right click from a right drag. Everything is plain TypeScript with
no dependencies: no React, no three.js, and no DOM beyond a guarded
`localStorage`. Consumers vendor `src/` verbatim and drift-check it, as they
do `render/` and `icons/`. See [`../DISTRIBUTION.md`](../DISTRIBUTION.md).

| | |
|---|---|
| **Purpose** | HOUSE_STYLE §20 as data: the three presets, the per-device preference store, calibration, the wheel classifier and the right-press arbiter. Which button moves the camera, not how. |
| **Install** | `web` profile: `navigation/src`. No dependencies beyond a guarded `localStorage`. |
| **API** | [The right-press arbiter (§20 invariants 5 and 6, and the macOS paragraph)](#the-right-press-arbiter-20-invariants-5-and-6-and-the-macos-paragraph) |
| **Example** | [Adopting it — what stays in each app](#adopting-it--what-stays-in-each-app) |
| **Limits** | [What stays in the app](#what-stays-in-the-app) |
| **Adopters** | Drafter, Editor, Kernel, Limina, Maps, Modeler, Patcher, Simulator, Sona (code search of the org's default branches, 2026-12-24); 2D View and 3D View read it. |

The law is [§20](../HOUSE_STYLE.md), ratified by
[DR-029](../../docs/product/decisions/DR-029_NAVIGATION.md). Modeler built
these modules first (its plan 093, Phases 3 and 4) and they move here
unchanged in behavior, so two apps cannot disagree about what a preset means.

| Module | What it holds | §20 |
|---|---|---|
| [`src/navigationPresets.ts`](src/navigationPresets.ts) | `NAVIGATION_PRESETS`, the table in the law's order with the default first. `resolveDragAction(preset, button, keys, { flatView })` gives the camera action for a drag. `rightClickDuringGesture(preset)` gives `'cancel'` or `'finish'`. `applyWheelDirection(deltaY, direction)` applies the Reverse wheel switch. `describeNavigationPreset` generates Help and result-card lines from the table, so the words cannot drift from the behavior | The presets table; invariants 1, 4 and 5; the switch |
| the same file, lower half | The preference store: `getNavigationPreset` / `setNavigationPreset`, `getWheelDirection` / `setWheelDirection`, `hasChosenNavigation` and `subscribeNavigation` (shaped for `useSyncExternalStore`). Keys: `commonplace.navigation` and `commonplace.wheel`, per device, never per document. Keeping the default is written too, so "never asked" and "kept the default" stay distinct | The preference |
| [`src/navigationCalibration.ts`](src/navigationCalibration.ts) | The onboarding's pure scoring. `CALIBRATION_VOTES` records which chord votes for which preset on the orbit and pan probes. `scoreCalibration` recommends the winner or winners, reads the wheel direction from a mouse zoom, and notes the Maya reflex, a trackpad, or no signal | The first-run chooser (three cards, this order, these names), and invariants 1 and 7 as the probe reads them |
| [`src/wheelSource.ts`](src/wheelSource.ts) | Which device sent a `wheel` event, and what it does. `classifyWheel(e, now, stream, pointingDevice)` groups events into streams (`createWheelStream`, `STREAM_GAP_MS`) and calls each a `'mouse'`, `'trackpad'` or `'pinch'`; a pinned `PointingDevice` overrides the guess, but a pinch stays a pinch. `resolveWheelAction(source, e, { flatView })` gives `'zoom'`, `'dolly'`, `'orbit'` or `'pan'`. `wheelZoomDelta(source, e, direction)` applies Reverse wheel to a mouse only. `wheelPixelDelta` converts line and page delta modes for a pan. It reads a structural `WheelLike`, which a `WheelEvent` satisfies | Invariant 7; the switch reaching a mouse only |
| [`src/rightPressArbiter.ts`](src/rightPressArbiter.ts) | What a right press means. `RightPressArbiter` takes a press's facts (`button`, `ctrlKey`, `x`, `y`, `now`, `live`, `mac`, `gestureRightClick`) and answers `'pass'`, `'cancel'`, `'drag'` or `'suppress'`; the release answers `'finish'` or `'openMenu'`, and the `contextmenu` whether the browser may have it. The app picks its idle click (`idleClick`: its own menu, the browser's, or nothing). `isSecondaryPress` is Ctrl + primary on macOS; `rightPressKeys` reads that press as a plain right drag. Pure: no DOM, no callbacks, no clock | Invariants 5 and 6; the macOS paragraph |
| [`src/navigationCheck.ts`](src/navigationCheck.ts) | The navigation check's probe as a pure reducer, its result and heading, and the two store writes (below) | The first-run chooser |
| [`src/viewKeys.ts`](src/viewKeys.ts) | The keys that move a view: `viewKeyCommand(e, flat)` (arrows pan flat, orbit in 3D, Shift+arrows pan; `+` / `−` zoom; Shift+Z fits; never a key with Ctrl, ⌘ or Alt), and `VIEW_KEY_ACTIONS`, the same table as `view.*` action rows for an app's registry (DR-044) | *Keyboard* |
| [`src/index.ts`](src/index.ts) | Re-exports all six | |

## What stays in the app

**Camera motion is the engine's (DR-019).** Orbit pivots, pan planes, zoom
curves and the wheel's zoom-about-cursor (invariant 2) stay in each app. This
module decides **which** button does what. It never moves a camera. The app
passes `flatView` because only the app knows when its view is a plan,
elevation, sheet or graph (a 2D app passes `true` always).

**Trackpads stay outside the presets (invariant 7).** A trackpad handler
never reads the preset table. Telling a trackpad from a mouse is shared, since
every app needs the same guess: `wheelSource.ts` classifies the event, and
`wheelZoomDelta` applies `applyWheelDirection` to a **mouse** wheel only. How
far a zoom goes, where it is anchored, and how a pan's pixels map to world
units stay in each app, as camera math (DR-019). Modeler's `worldPerPixel`
and `scrollView` are the reference. So does storing the pointing-device
preference: Modeler keeps it per device in `localStorage`, and passes it to
`classifyWheel`.

The classifier was Modeler's `src/components/trackpadNavigation.ts`, ported
by Drafter (`src/core/wheelSource.ts`, without the pointing-device override)
and Editor (`src/graph/wheelSource.ts`, with a graph `wheelIntent`). The three
agreed on every classification rule. This copy keeps Modeler's behavior,
with two changes of shape: the pointing device is the last argument and
defaults to `'auto'`, and `flatView` is an option, as in
`resolveDragAction`. Editor's line and page conversion for a pan is kept as
`wheelPixelDelta`.

**The navigation check and the settings dialog ship once (v6.16.0).**
Modeler built the check (plan 093 Phase 4), Drafter ported it, and Drafter,
Editor and Simulator each grew the same settings dialog. They now come from
here and from the web library:

| Piece | Where | What |
|---|---|---|
| The probe, as a reducer | [`src/navigationCheck.ts`](src/navigationCheck.ts) | `probeReducer` over pointer- and wheel-shaped events (Drafter's shape, Modeler's behavior), `probeResult`, `shownWheel`, the cube (`projectCube`), the heading, and the two store writes, `chooseNavigation` and `skipNavigation`. `NAVIGATION_CHECK` bundles what the drawing reads |
| The settings store as one object | `NAVIGATION_SETTINGS` in [`src/navigationPresets.ts`](src/navigationPresets.ts) | get, set and subscribe for the preset and the wheel |
| A preset on a flat view | `describeNavigationPreset(preset, wheel, { flatView: true })` | Every orbit reads as the pan it becomes, so a 2D app's lines never promise an orbit |
| The drawing | `web/src/NavigationCheck.tsx`, `web/src/NavigationSettings.tsx` | `useNavigationCheck({ kit: NAVIGATION_CHECK, … })` returns a title, a body and the verbs; `NavigationSettingsFields` / `NavigationSettingsDialog` take `store: NAVIGATION_SETTINGS`. The web library declares the shapes it reads rather than importing this module, so the two vendor apart |

**What stays in the app** is its shell and its words. The check sits in the
app's own surface (Drafter: a modal dialog, so the drawing's keys stand
down; Modeler: its tour card, below every modal), with the app's own Skip or
Close, and the app decides when it appears (first run, a returning user's
invitation, Help). The app passes `mac` (its platform test), `flatView`, its
pinned pointing device if it keeps one, and may reword the notes about its
left button and Alt (`copy`). The settings dialog takes the app's sentence
for what each preset does on its canvas (`describe`) and the hints under the
two fields.

## The right-press arbiter (§20 invariants 5 and 6, and the macOS paragraph)

`src/rightPressArbiter.ts` decides what a right press means: a camera drag,
a click that opens a menu, or a click that ends a live gesture. Four apps had
grown their own copy: Modeler's `src/components/rightClickCancel.ts`,
Drafter's `src/core/rightClickCancel.ts`, Editor's
`src/graph/rightClickArbiter.ts` and Simulator's `src/viewport/rightPress.js`.
Invariant 6 is only right if every app handles the platforms' event orders
the same way, and DR-029 §2.3 says these mechanics ship once. The last thing
in the way, what an idle macOS Ctrl+click means, was settled by the owner on
2026-09-27 (§20's macOS paragraph, platform#186).

### Shape

It has **Drafter's shape**: facts in, a verdict out. No callbacks, no DOM
objects, and no clock: the caller passes `now`. It carries **Modeler's
states**: the 4 px click-versus-drag test, the *Right orbits* wait, the
swallowed late press, and a release matched by the button that pressed.

```ts
const arbiter = new RightPressArbiter({ idleClick: 'appMenu' }); // or 'browser' | 'nothing'

arbiter.onPress({ button, ctrlKey, x, y, now, live, mac, gestureRightClick })
    // → 'pass' | 'cancel' | 'drag' | 'suppress'
arbiter.onMove(x, y)                       // → true once it is a drag (camera may move)
arbiter.onRelease({ button, now, live })   // → 'pass' | 'none' | 'finish' | 'openMenu'
arbiter.onContextMenu({ now, live, gestureRightClick })
    // → 'suppress' | 'browser' | 'openMenu' | 'cancel' | 'finish'
arbiter.onStrayContextMenu(now)            // a menu event off the canvas → 'suppress' | 'browser'
arbiter.markKeyboardMenu(now)              // the app opened its menu on the Menu key itself
arbiter.abort()                            // pointercancel, lost capture, unmount
arbiter.pending / arbiter.dragging

isSecondaryPress(button, ctrlKey, mac)     // button 2, or Ctrl + primary on macOS
rightPressKeys(button, keys)               // a macOS Ctrl + primary drag reads as a plain right drag
```

`gestureRightClick` is `rightClickDuringGesture(preset)`. `live` is the app's
answer to "is a gesture in flight right now?". `mac` is the app's platform
test: detection stays in the app, beside its keyboard chords.

### How the four differed, and what was kept

"Kept" follows §20 where §20 speaks. Where it is silent, it follows the most
recent owner-tested behavior, Modeler #1857 and Drafter #732, both
live-tested on 2026-09-27.

| | Modeler | Drafter | Editor | Simulator | **Canonical** | Why |
|---|---|---|---|---|---|---|
| Shape | Controller with injected callbacks and clock; performs the cancel and finish itself | Class, facts in, verdict out; caller acts | Drafter's shape | Controller with an injected clock; JS | **Drafter's** | Pure, testable without a DOM, and each app keeps who-handles-a-finish |
| What a right press is | Button 2, or Ctrl + primary on macOS | Same | Same | Button 2 only | **Button 2, or Ctrl + primary on macOS**, idle or live | §20 macOS paragraph |
| Click-versus-drag test | 4 CSS px, Euclidean, strictly more than | Same | Same | Same | **Same** | Invariant 6 (the four agreed) |
| An idle click | The app menu | The app menu (a view-only viewport: the browser's) | Nothing; browser menu kept away | Nothing; browser menu kept away on the canvas | **The app chooses**: `idleClick: 'appMenu' \| 'browser' \| 'nothing'` | The one place apps may differ; §20 says "menu" but Editor and Simulator have none |
| When the app menu opens, Windows order | On the `contextmenu` after the release (so the native event cannot land on the new menu) | At the release; the native event that follows is swallowed wherever it lands (`consumeMark`) | — | — | **At the release, both orders**, plus `onStrayContextMenu` | Drafter #732 and the owner ruling of 2026-09-26 put the menu at the release. One moment on every platform. Needs the stray swallow (below) |
| An idle right drag's menu | Kept away in both orders | Same | Same | Same | **Same** | Invariant 6 |
| Keyboard Menu key / Shift+F10, idle | `contextmenu` opens the app menu at once | Opened on the key (`onMenuKey`), key's `contextmenu` swallowed (`markKeyboardMenu`); a bare `contextmenu` goes to the browser | Kept away | Kept away | **The idle outcome at once** (`openMenu` / `browser` / `suppress`), and `markKeyboardMenu` for an app that opens on the key | Both apps' ways work; `idleClick` gives the rest |
| Menu event, gesture live, no press seen | Ends it (finish under *Right orbits*) | Ends it, the caller picks by preset | Same | — | **`cancel` or `finish` by `gestureRightClick`** | Invariant 5 |
| The late press after a menu that came first | Swallowed (500 ms) | Not remembered: read as a fresh idle press, so its release opened the canvas menu | Not remembered | — | **Swallowed (`'suppress'`), release kept from the tool, 500 ms** | Invariant 5: "either way it opens no menu for that press" |
| Live, *Middle orbits* / *Middle pans* | Cancels at the press | Same | Same | — | **Same**; a canceling press does not drag | Invariant 5 |
| Live, *Right orbits* | Waits: click finishes, drag orbits | Same | Same | — | **Same** | Invariant 5 |
| Live macOS Ctrl + primary, *Right orbits* | Waits (#1857) | Waits (#732) | **Finishes at the press** ("never drags") | — | **Waits** | §20: "idle or live, click or drag" |
| A *Right orbits* click whose gesture ended meanwhile | Finishes nothing | Caller checks | Caller checks | — | **`'none'`** when `live: false` is passed at the release | Nothing to finish |
| How long a mark lasts | 500 ms from the press's last activity (press, or release) | A `held` flag with no time bound, then 500 ms from the release | Same as Drafter | 500 ms from the release | **Modeler's**: time-bounded, refreshed at the release | "No leak": a lost `mouseup` must not swallow menus until the next press |
| Mark after a macOS-order press | None (its menu was consumed) | Set at the release anyway | Same as Drafter | None | **None** | A keyboard menu straight after a right click is the user's |
| Release matching | By the pressing button (Ctrl may be up) | Same | Same, except a canceling press's release is matched to button 2 only | Button 2 | **By the pressing button** | §20 macOS: a Ctrl+click is released as button 0 |
| Another press while a right press is held | Supersedes it | Same | Leaves it (a camera press) | Supersedes it | **Supersedes it** | Modeler and Drafter, owner-tested |
| A second release report (canvas, then window) | Idempotent | Idempotent | Idempotent | Idempotent | **`'none'`**; a button-2 release is never the tool's | — |
| Windows stray menu (off the canvas, or on the new app menu) | — | `consumeMark` | `consumeMark`, also while held | Listener only on the canvas | **`onStrayContextMenu`**, `'suppress'` while held too | Needed once the menu opens at the release |
| A macOS Ctrl + primary drag's modifiers | Mapped by the caller (`middleDragNavigation`) | Ctrl stripped by the caller | — | — | **`rightPressKeys`** | §20: "a plain right press, never as Ctrl + right" |
| macOS detection | `navigator.platform.includes('Mac')` | `/mac\|iphone\|ipad\|ipod/i` on platform + UA | `/Mac\|iPhone\|iPad/` | — | **The caller's `mac` fact** | Detection is shared with each app's keyboard layer; not this module's |
| Forgetting a press | — | `abort()` in the caller | `abort()` | — | **`abort()`** | A pointercancel or unmount |

### Adopting it — what stays in each app

The arbiter decides; each app still acts. What stays is the app's own
wiring: which listeners it binds, what "live" means for it, what a finish
does, and how the camera moves (DR-019).

- **Modeler.** Replace `RightClickCancelController` with the vendored
  arbiter, `idleClick: 'appMenu'`. `SceneController` keeps binding the DOM
  events and now acts on verdicts: `'cancel'` → its cancel, `'finish'` →
  **`finishLiveGestureOrCancel`, which stays in Modeler** (the order in which
  placement, Sweep-along-path pick, gizmo and tool claim a right-click, and the
  fall-back to cancel for a gesture with no finish). `hasLiveGesture()`
  becomes the `live` fact. One behavioral change, on Windows only: the idle
  app menu opens at the release instead of on the `contextmenu` after it, so
  the canvas menu must route a `contextmenu` that lands on it to
  `onStrayContextMenu`. Live-test that on Windows. `middleDragNavigation`'s
  mapping of a macOS Ctrl + primary drag can read `rightPressKeys`.
- **Drafter.** Replace `RightClickCancel` in `canvasNavigation.ts`,
  `idleClick: 'appMenu'` (the view-only viewport: `'browser'`, which replaces
  `allowMenu`). `consumeMark` becomes `onStrayContextMenu`, and
  `markKeyboardMenu` keeps its name. `CanvasNavigation` keeps the camera drag,
  the drag-zoom, `finishOrCancel` and `onMenuKey`, and can drop its own
  `secondaryHeld` (the release verdict says whose a release is) and its Ctrl
  stripping (`rightPressKeys`). Two changes: the late press after a
  menu-first `contextmenu` is now swallowed, so no canvas menu opens over a
  gesture that menu just canceled; and a `contextmenu` on the canvas with no
  press and nothing live now opens the canvas menu, where it went to the
  browser.
- **Editor.** Replace `RightClickArbiter`, `idleClick: 'nothing'`.
  `graphNavigation.ts` keeps its pan and its gesture handling. One change: a
  live macOS Ctrl + primary press under *Right orbits* waits for its release
  like button 2 (a drag pans, a click finishes), where it finished at the
  press.
- **Simulator.** Replace `RightPressController`, `idleClick: 'nothing'`, and
  pass `live: false` (it is a viewer). `attachRightPress` keeps its listeners
  and its canvas-only scope, so the rest of the page keeps its menu. One
  change: a macOS Ctrl + primary press is a right press, so its drag follows
  the preset's right row (`rightPressKeys`) instead of the view-only left
  orbit.

## Tests

[`../web/test/navigationPresets.test.ts`](../web/test/navigationPresets.test.ts)
and
[`../web/test/navigationCalibration.test.ts`](../web/test/navigationCalibration.test.ts)
are Modeler's suites, ported unchanged. They cover every cell of the table,
invariants 4 and 5, the store's persistence and its behavior when
`localStorage` throws, and every chord in the calibration table.
[`../web/test/wheelSource.test.ts`](../web/test/wheelSource.test.ts) merges
the three apps' classifier suites: every classification rule, stream
promotion and the gap reset, the pinned device (a pinch stays a pinch),
`resolveWheelAction` in 3D and on a flat view with each modifier, and Reverse
wheel on a mouse only.
[`../web/test/rightPressArbiter.test.ts`](../web/test/rightPressArbiter.test.ts)
merges the four apps' arbiter suites, each case with the canonical answer:
both event orders, the threshold and jitter, cancel and finish per preset,
the *Right orbits* wait, the swallowed late press, the macOS Ctrl press idle
and live, click and drag, and off macOS, the keyboard menu with no press, the
bounded marks, stray menus, and each `idleClick`. The cases that drive a real
tool or a DOM listener stay in the apps.
[`../web/test/navigationModule.test.ts`](../web/test/navigationModule.test.ts)
checks the entry point re-exports the modules.
