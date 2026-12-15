---
title: Commonplace 3D View — one camera, one set of controls and one drawing for every 3D view
tags:
  - platform
  - design
  - view
status: adopted        # DR-045, 2026-12-12
audience: agent, developer
date: 2026-12-12
---

# 3D View

**One camera, one set of hand gestures and one drawing for every Commonplace
view of something in three dimensions:** a model, a folded sheet, a kernel
test, a demo in a portfolio page. A person who has learned to orbit, pan and
zoom in one app can do the same in every other, with the same buttons and
the same feel. A developer gets that behavior by handing the stage a display
list instead of writing a camera again.

![A box with its top face selected and a zigzag-folded sheet in 3D View, standalone, on Iso, in the Technical style: valleys dashed, mountains dash-dot; the axes lettered X, Y and Z in their colors over the ground grid, a ground scale bar beside the origin, and the orientation gizmo at top right.](example/standalone-light.png)

*The [example](example/) standalone: a box (top face selected) and a sheet
folded in a zigzag, on Iso, drawn by the three.js stage in the Technical
style. [Dark](example/standalone-dark.png).*

The 2D twin is [`view2d/`](../view2d/README.md) (flat camera, a navigation
controller, no renderer). The two are separate packages on purpose
([DR-045](../../docs/product/decisions/DR-045_3D_VIEW.md),
[DR-046](../../docs/product/decisions/DR-046_2D_VIEW.md)): a 3D view is an
eye, a target and a lens; a flat view is three numbers over a page. They
share [`navigation/`](../navigation/README.md) (which hand moves the camera,
§20) and [`render/`](../render/README.md) (display styles, the scale bar),
and one conversion (`flatFromPlan`) so that a plan seen in 3D and a 2D view
at the same scale agree to the pixel.

It holds no tools and no geometry, and never reads a kernel. Before it the
fleet had about fourteen 3D camera implementations (Modeler's editor and its
read-only `/view`, Simulator, the kernel testbed and the forks of its view,
Patcher's 3D preview, the portfolio's Canvas2D demos), each carrying out the
same law its own way.

## What to expect

### As a person using a view

The default preset is **Middle orbits**, which matches Blender and SolidWorks. A person who
picked another preset (*Middle pans*, *Right orbits*) in any Commonplace app
gets that one here too: the stage reads the per-device choice that
`navigation/` stores.

| Input | Does |
|---|---|
| Left click | Picks: the edge within 6 px of the cursor, else the face under it |
| Left drag | Orbits, on a view-only surface (§20 allows it); nothing in an editor that passes `leftOrbits: false` |
| Middle drag | Orbits about the point pressed (the model under the cursor, else the model's depth there), or about the app's selection (`selectionCenter`); Alt orbits about the point pressed with a selection standing. A dot marks the pivot while it turns |
| Shift + middle drag, Ctrl + middle drag | Pans |
| Right drag (macOS: Ctrl + drag) | Pans |
| Right click, no drag | The browser's menu (an app may supply its own) |
| Mouse wheel | Zooms toward the cursor as Modeler does: 15% of the way a notch, stopping just in front of the surface under the cursor; the next notch passes through it. Parallel: 1.1 a notch about the cursor |
| Trackpad two-finger swipe | On a view-only view, zooms toward the cursor like any scroll (`scrollZooms`, DR-049): a smooth-scrolling mouse reads as a trackpad, so a viewer does not guess. In an editor, or pinned to a trackpad (`commonplace.pointingDevice`), orbits about the point under the cursor, one pivot a swipe. With Shift or ⌘, pans |
| Trackpad pinch | Zooms about the cursor |
| Alt + wheel | Dollies along the cursor ray at a constant step, through anything |
| Double-click on the model | Orbits about that point from then on |
| Middle double-click | Frames the whole model |
| One finger (touch) | A tap picks. A drag orbits on a view-only page standalone; embedded, it scrolls the page past the view (`oneFinger`) |
| Two fingers | Orbit model (default): drag orbits, pinch zooms toward the fingers |
| Three fingers | Orbit model: pan |
| A pen | The primary button, precise: a tap picks; never moves the camera |
| Gizmo: click a ball | Looks from that side (+Z Plan, −Y Front, +X Right …); the ball already facing you flips to the opposite side |
| Gizmo: drag | Orbits |
| Gizmo: click its center | Switches parallel and perspective |
| Gizmo: ↺ ↻ | A quarter turn about +Z (from below, the other way round) |
| Gizmo: the cube | Back to Iso |

The pole is never crossed: an orbit stops a hair short of straight up or
down, so the model never flips. Where the app says the view is **flat**
(`flatView: true`, a plan or an elevation it keeps flat) every orbit
becomes a pan, so no gesture tips the camera off the plane.

**Fingers** follow §20 *Touch*: two fingers or more are always the camera,
read by the person's touch model on this device (`commonplace.touchCamera`;
an app may fix one with `touchCamera`). Every model zooms toward the
fingers' centroid and none rolls the camera; a finger landing or lifting
starts a new reading, so the view never jumps.

| | **Orbit** (default) | **Map** | **One at a time** |
|---|---|---|---|
| Two-finger drag | orbit | pan | orbit |
| Pinch | zoom | zoom | zoom, and never drifts into an orbit |
| Twist | — | turn about up | — |
| Three-finger drag | pan | tilt | pan |

§20 gives one finger to the work. A view-only page standalone has no work
for it, so there it orbits, as a left drag does (`oneFinger: 'orbit'`, the
default when `leftOrbits` is not false). Embedded, it is the page's, so a
reader's thumb scrolls past the view. Long press (the right click) is not
wired: the stage has no menu of its own.

### The views

| Name | Looks from | Projection | Up on screen |
|---|---|---|---|
| Iso | (+1, −1, +1), front right above | as it was | +Z |
| Plan | straight above | parallel | +Y, north |
| Front | −Y, looking toward +Y | parallel | +Z |
| Back, Left, Right | +Y, −X, +X | parallel | +Z |
| Bottom | straight below | parallel | −Y |

Every view frames the model's bounding sphere as Modeler's zoom extents
does: padded 1.15 on the narrower side of the part of the view the app's
islands leave clear (`setInsets`, §18, DR-037), centered there. An empty
view stands 17.3 m from the origin, on Iso, as Modeler boots. The view
starts parallel, as Modeler starts a new person; an app may pass
`projection: 'perspective'`. A switch between perspective and parallel keeps
what a pixel measures at the target, so the model does not jump in size.

### Standalone and embedded

A view runs **standalone** (an app's own page, or the host's "View
standalone →") or **embedded** (in a frame on another page, or inline in a
page that scrolls). It is the same view; the stage tells the two apart with
`isEmbedded()` (`web/src/embed.ts`: the page is in a frame).

| | Light | Dark |
|---|---|---|
| **Standalone** | ![3D View standalone, light](example/standalone-light.png) | ![3D View standalone, dark](example/standalone-dark.png) |
| **Embedded** | ![3D View in a frame on a page, light](example/embedded-light.png) | ![3D View in a frame on a page, dark](example/embedded-dark.png) |

*Embedded, the host page names its theme to the frame (`?theme=` before
load, a `commonplace.theme` message after) and the view follows it.*

| | Standalone | Embedded |
|---|---|---|
| Wheel and trackpad scroll | Always move the camera | Always move the camera, as in Modeler ([DR-049](../../docs/product/decisions/DR-049_ONE_NAVIGATION.md)). `wheel: 'after-press'` is an override that waits for a press |
| Pinch | Zooms the view | Zooms the view, never the page |
| Theme | The app's own (the house toggle on `<html>`, `theme-auto` for the OS) | Follows the embedding page: the app calls `followEmbedder()` (`web/src/theme.ts`), and the stage re-colors when the class on `<html>` changes |
| Settings island (§18c, the app's) | Starts open | Starts folded; `?panel=open` overrides |
| Size | Fills its host element and follows it (`ResizeObserver`) | The same: give the host element a size |
| Left drag | Orbits on a view-only page | Orbits: an embedded view is view-only by nature |
| One finger | A tap picks; a drag orbits (view-only) | A tap picks; a drag scrolls the page (`touch-action: pan-y`) |
| Two or three fingers | The camera, by the touch model | The camera; the browser never pinch-zooms the page over the view |

Every view starts with Modeler's navigation, embedded or not
([DR-049](../../docs/product/decisions/DR-049_ONE_NAVIGATION.md)). An app may
still override it (`wheel`, `leftOrbits`, `oneFinger`), but only when the owner
asks for that app. `view2d/`'s `pageScroll` is the same override for a 2D
view.

A page that embeds a view and wants it to start in a given state passes that
in its own URL (the example reads `?view=plan`). The stage does not read the
URL itself.

## The camera model

The camera is plain data, `OrbitCamera`, and every move is a pure function
from one camera to the next. There is no hidden state and no three.js in it,
so a test, a Canvas2D demo and a three.js app all use the same camera.

| Field | Meaning |
|---|---|
| `eye` | Where the eye stands, `[x, y, z]` |
| `target` | What it looks at and orbits about |
| `fov` | Vertical field of view in degrees (default 45). A parallel view keeps it, to size its frustum |
| `projection` | `'perspective'` or `'parallel'` |
| `poleUp` | Which way is up on screen when looking straight down or up, where Z says nothing. Plan uses +Y |

- **Z is up.** The world is architectural: X east, Y north, Z up. Screen-up
  leans toward +Z everywhere but the poles.
- **A parallel view is sized from the distance.** Half its height is
  `distance × tan(fov / 2)`, the same as the perspective view at the target.
  That is why a switch keeps the scale, and why `worldPerPixel` is one number
  in either projection.
- **Orbit** turns about the target: a drag the view's height is one full
  turn, the azimuth about +Z and the tilt toward or away from the pole. The
  model follows the hand, as OrbitControls and Modeler's pivot orbit turn
  it: a drag right swings the eye to the left around the model, a drag down
  raises it. A trackpad swipe orbits as a drag by (−deltaX, −deltaY), as in
  Modeler; a twist turns the model with the fingers.
- **Pan** moves the eye and the target together so the model follows the
  cursor. **Zoom** moves both toward the point under the cursor, which stays
  under it. **Dolly** moves only the eye.
- **Clip planes** come from the model's size, at a hundredth and a hundred
  times its radius, and are widened as the eye moves out.

The motion matches the kernel testbed's, which Modeler's `/view` also follows, and
the view directions are Modeler's (`src/core/scene/viewPresets.ts`). The tests
hold it to three.js's own cameras.

## Display styles

The four canonical styles are data in
[`render/src/displayStyles.ts`](../render/src/displayStyles.ts) (HOUSE_STYLE
§19). `stage.setDisplayStyle(style)` draws any of them as Modeler's viewport
does; `null` (the default) keeps the stage's own look, below.

```ts
import { DISPLAY_STYLES, SKETCHING } from '…/render/src/displayStyles';
stage.setDisplayStyle(SKETCHING);
```

| Style | Ink | Line | Faces | Grid, axes, scale bar |
|---|---|---|---|---|
| **Technical** | One ink | True pen weight (hair 0.18, object 0.35 mm), each hard mark widened toward its ends to 1.35× (contract §6, Modeler's nominal-pitch ramp) | Paper, whatever the work stores | Shown |
| **Sketching** | One ink | The same pens, each mark stroked whole by hand (`render/`'s `wobble3d`, bound to meters through `metersPerUnit`) and lifted by its roughness so it never sinks behind its face | Paper | Hidden |
| **CAD** | Each body's marks in its categorical color (`--cat-1` … `--cat-8`, by its place in the list) | A one-pixel hairline | Paper | Shown |
| **Diagrammatic** | One ink | The heavier object pen, 0.5 mm | The work's own colors (`colors`, `rgb`), unlit; paper where it has none | Hidden |

A mark is one edge: the run of segments of one `entity` that meet end to end
(a segment with no entity is a mark of its own), so give edges an `entity`
for emphasis and wobble to treat a curve as one stroke. Creases keep their
dashes under every style. `?style=technical|sketching|cad|diagrammatic`
shows each in the example. Not drawn yet: Modeler's screen-space outline
around a selected object (the stage still tints a picked face or edge).

With no style set, the stage draws close to **Technical** (§19, `render/`'s
`TECHNICAL`): ink on paper at true pen weight, but with a face's stored
colors lit and no widened line ends.

| Mark | Drawn as |
|---|---|
| Face | Paper (`--white`) under the paper light (an even floor and a key from the eye, no tone mapping); a back face a step darker, so a sheet's orientation shows |
| Hard edge, wire | Ink (`--black`) at the object pen, 0.35 mm |
| Soft edge | Ink at the hair pen, 0.18 mm; hidden unless `setSoftVisible(true)` |
| Valley crease | Dashed |
| Mountain crease | Dash-dot |
| Selection | `--canvas-selection`: a tint over a face, a heavier line over an edge |
| Ground | Modeler's scale-adaptive grid on z = 0: a cell rung (the finest at least 20 px apart, `--grid-minor` over the field) and the next rung up (`--gray-50`), chosen per pixel so the near and far ground each read at their own scale, cross-fading as the view zooms and thinning out at grazing angles. Metric rungs are decades of the meter; `units: 'imperial'` steps through fractions of the inch, the inch, the foot and decades of the foot. The scale bar holds still while the camera moves and lays out again 150 ms after it rests |
| Axes | X, Y and Z at the hair pen in `--axis-x`, `--axis-y`, `--axis-z`: positive rays solid, negative rays dashed at a fixed size on screen. The grid lines under them are left out |
| Axis letters | X, Y and Z in the House face, bold, 32 px, in the axis's color, 56 px out along each positive ray, which breaks for them. Each lies in a plane through its axis, turned to face the camera, never upside down (as Modeler's `SceneAxes`) |
| Origin | An ink dot, 3.5 px, facing the camera |
| Ground scale bar | On z = 0 in the +X+Y quadrant, 40 px out from both axes, along +X: two majors, the first cut in four, lettered 0, the half and the whole with its unit by `render/`'s scale bar picker; a shorter bar when the far end would leave the view; hidden when the ground is edge-on or the origin is out of view (as Modeler's `GroundScaleBar`) |
| Gizmo | Top right, 96 px: the +X, +Y, +Z balls filled ink with paper letters and a stem, their opposites hollow and named on hover, near balls stronger than far; ↺, Iso, ↻ under it. Ink and paper only (`--black`, `--white`), at half strength until the pointer or focus reaches it (as Modeler's `OrientationGizmo`) |

Every color is a house token read from the page, so light and dark come for
free and nothing is hard-coded. The canvas is transparent: the page paints
the field (`--bg-canvas`) behind it.

## Using it

### Getting it

Every web app that vendors the design system gets 3D View at
`vendor/design-system/view3d/src/` on the release that ships it (v6.22.0),
through the release robot's pin-bump pull request, and drift-checks it like
`render/` and `navigation/`. Do not edit the vendored copy. A change goes to
`platform/design-system/view3d/`, then a release.

- **`view3d/src/index.ts`**: the camera, display list, gestures and pick.
  No dependencies.
- **`view3d/src/stage.ts`**: the three.js stage. Needs `three` and
  `three-stdlib`, which the app supplies. Import it by its own path.

### A three.js view in a dozen lines

```ts
import { View3D } from '../vendor/design-system/view3d/src/stage';
import type { DisplayList } from '../vendor/design-system/view3d/src';

const stage = new View3D(document.getElementById('view')!, {
  onPick: (hit) => { stage.setSelection(hit); showDetails(hit); },
  onHover: (hit) => setCursorHint(hit),
  // leftOrbits: false,   // in an editor whose left button selects
});
stage.setDisplayList(list);   // frames it the first time
stage.setView('plan');        // or 'iso', 'front', …
// later: stage.setDisplayList(next) keeps the camera; { fit: true } reframes
// on teardown: stage.dispose()
```

### Making a display list

A display list is an array of bodies. A body is the unit the app selects:
faces as indexed triangles and edges as segments, each with an optional id
table so a hit comes back in the app's own terms.

```ts
const body: DisplayBody = {
  id: 'part-7',
  faces: { positions, indices, entity, faceIds },   // entity: one face index per triangle
  edges: { positions: segs, kinds, entity: edgeOf, edgeIds }, // kinds: EDGE_KINDS index per segment
};
```

From the kernel, `kernelTessellation(mesh).frame()` gives each face's
triangles and each edge's polyline with its kind (hard, soft, valley,
mountain). Copy them into one body's arrays, as the kernel testbed's
`drawing.ts` does. `checkBody(body)` lists, in sentences, anything that does
not hold together.

### The app's own objects

Some views draw what a display list cannot carry: a sheet animating frame by
frame from a worker, hidden folds dashed behind the paper, edges inked by a
measure. Put those three.js objects in `stage.content`. They draw with the
model, under the same paper light and camera, and the stage leaves them to
the app: it does not pick them, bound them or dispose of them.

```ts
const stage = new View3D(host, {
  spin: 2,                                    // turns a minute; stops at the first touch
  onGrab: () => { following = false; },       // the person took the camera
  onResize: (w, h) => myInk.resolution.set(w, h),
  renderer: new WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true }), // for a PNG export
});
stage.content.add(sheetFront, sheetBack, folds);
// After writing new positions:
stage.setBounds(center, radius);              // frames, grids and clips by this sphere
stage.requestDraw();
// While following a moving model, until onGrab:
stage.camera = fitSphere(stage.camera, center, radius, stage.viewport.width / stage.viewport.height);
// A Spin checkbox:
stage.spinning = checked;
```

`onGrab` fires for every move the person makes (a drag, the wheel,
fingers, a double-click, the gizmo), never for one the app makes, and the
spin stops at the same moment.

### Parts, sheets and millimeters

A view of thin parts cut from sheet (the kernel's Sheet Parts) asks for four
more things, each off by default:

```ts
const stage = new View3D(host, {
  metersPerUnit: 0.001,   // the model is in millimeters: the ground scale bar reads mm
  hiddenEdges: true,      // hard edges and folds behind faces: short fine half-ink dashes
});
stage.setInset(panel.offsetWidth + 2 * margin); // fit and the views center in what the panel leaves clear
// or every island at once: stage.setInsets({ top: header, right: panel, bottom: footer, left: rail })
stage.setDisplayList([{
  id: 'parts',
  faces: { positions, indices, entity, faceIds, colors },  // colors: a token per face, e.g. '--cat-3'
  edges: { positions: segs, kinds },
  edgeLift: gap * 2,      // outlines show through a neighbor's face up to this far in front
}]);
```

A face color is a CSS custom property, read from the page like every other
color the stage draws and read again on a theme change; a face without one
is paper. `edgeLift` is for a body drawn a small gap off another, whose own
outline would otherwise hide behind its neighbor's face at a seam; the
largest in a list applies.

### A document's own colors, and the face's normal

A model whose faces carry their own material colors (Modeler's) gives them
as `rgb`: three numbers per face, linear RGB in 0..1, indexed by `entity`
like `faceIds`. They are the document's, so a theme change leaves them be;
a face with a token in `colors` takes the token, and a face whose red is
negative is paper.

```ts
faces: { positions, indices, entity, faceIds, rgb },  // rgb: Float32Array, 3 per face
```

A face hit carries `normal`, the triangle's unit normal as wound
(counterclockwise from the front), in world axes, for an app that lays a
markup or a work plane on the face it hit.

### A world the app already has

An app whose world is a three.js scene that something else builds (a
simulation's programs add bodies, lights, a background and fog to it) hands
that scene to the stage instead of copying it into a display list:

```ts
const stage = new View3D(host, {
  scene: world,        // the app's THREE.Scene: background, fog, onBeforeRender stay the app's
  up: 'y',             // the scene is Y-up (three.js's own convention); the house stays Z-up
  onDraw: (renderer, camera) => { /* the app's own passes over the view */ },
});
world.traverse(…)      // the stage's own objects are one group, stage.house: spare it in a sweep
stage.setPaperLight(false);                          // the world brings its own lights
stage.setFrame({ grid: true, axes: true, scaleBar: false });  // what the display style shows
stage.setContextFrame({ origin, x, y, z });                   // inside a Context: its axes, gizmo and views; the world frame recedes
stage.setContextFrame(null);                                  // back at the root
```

Under `up: 'y'` the stage turns its own objects and its camera a quarter
about x; the camera, the display list, picks and the views' names stay
Z-up, and so do the axes' and the gizmo's letters: the scene's up axis is
lettered Z, as in every 3D View. `toScene` and `fromScene` convert a point
between the two, and
`threeCamera` is the camera of the last draw, in the scene's axes, for the
app's sprites and read-backs. `renderer` is the stage's WebGL renderer, for
shadow maps, tone mapping and recording the canvas. An app that animates
calls `draw()` from its own loop.

### A view without three.js

A Canvas2D demo uses the same camera, gestures and pick, and draws for
itself:

```ts
import { initialCamera, applyDrag, applyWheel, dragAction, project, pickAt, boundingSphere, boundsOf } from '…/view3d/src';

let cam = initialCamera(center, radius, width / height);
// on a drag step: cam = applyDrag(cam, dragAction(e.button, keys)!, dx, dy, { width, height });
// to draw a point: const { x, y, depth } = project(cam, p, { width, height });  // skip depth <= 0
// on a click: pickAt(list, cam, { width, height }, x, y)
```

### Daylight and shadows

The paper light is for drawings. A scene of the world (a city block, a site)
is lit by the sun:

```ts
import { solarPosition, zonedToUtc } from '../vendor/design-system/view3d/src';

const site = { lat: 40.72915, lon: -73.9906, timeZone: 'America/New_York' };
const at = zonedToUtc('2026-09-30', 10 * 60 + 45, site.timeZone);   // 10:45 am on New York's clock
const { azimuth, elevation } = solarPosition(at, site.lat, site.lon);
stage.setSun({ azimuth, elevation });   // an even floor and a sun casting hard shadows
// stage.setSun(null) goes back to the paper light
```

- The display list's faces cast and take shadows. The app's own objects do
  where it sets `castShadow` and `receiveShadow` on them.
- The shadow map follows the view. It is centered on the target and only as
  wide as the ground in view, so its texels stay small at any zoom and a low
  winter sun's long shadow keeps a hard edge.
- `floor` and `key` set the two lights as fractions of a face's color. The
  defaults (0.69 and 0.54) print a wall in shade at about 217/255 and a
  sunlit one white, as the 2010 Google Maps 3D sheets did.
- Below the horizon there is no sun, and every face takes the floor alone.
- A stage that owns its renderer turns its shadow map on, with hard-edged
  `PCFShadowMap`. An app that passes its own renderer gets `shadowMap.enabled`
  set, and keeps its own type.
- `solar.ts` is pure and has no three.js:
  - `solarPosition` is NOAA's algorithm with refraction, good to about an
    arcminute. `web/test/view3dSolar.test.ts` holds it to NREL's SPA reference
    case.
  - `zonedToUtc` and `zonedNow` read a wall clock in an IANA time zone,
    daylight time included.
  - `sunTimes` gives sunrise, solar noon and sunset.

### A map's ground and a city's buildings

A view of a place puts the map under the model: terrain from a web-map tile
pyramid with a street map painted on it, and a city's buildings from a 3D
Tiles 1.1 tileset, both in the house's world (X east, Y north, Z up, meters)
about an origin the app names.

```ts
import { localFrame } from 'design-system/view3d/src';
import { MapGround } from 'design-system/view3d/src/mapGround';
import { loadTileset } from 'design-system/view3d/src/tilesetLoader';

const frame = localFrame({ lon: -105.998, lat: 38.535, height: 2131 });
const ground = new MapGround({
  frame,
  levels: [{ box: valley, zoom: 11 }, { box: town, zoom: 15 }],
  terrain: { url: '/terrain/{z}/{x}/{y}.webp', maxZoom: 15 },
  basemap: { url: streetsTemplate, maxZoom: 14, rules: STREETS },
  overlays: [{ features: sidewalks, rules: [{ line: '#fff', width: 1.5 }] }],
  style: { background: '#e7e3da' },
});
const edges = stage.lineMaterial({ color: 0xb4aca0, pen: 'hair', lift: 0.05 });
const { group } = await loadTileset('/buildings/tileset.json', { frame, faces: white, lines: edges });
stage.content.add(ground.group, group);
stage.setSun({ azimuth, elevation });
```

- `mapFrame.ts` (pure): `localFrame` lays the ground on the plane tangent to
  the earth at the origin, from the WGS 84 radii there, so a site a few
  kilometers across is true to the centimeter. Tile math (`tilesInBox`,
  `tileBounds`, `tileMeters`, `overzoom`), `groundTiles` for nested levels
  that neither overlap nor leave a hole, and Terrarium decoding.
- `mvt.ts` (pure): a Mapbox Vector Tile 2.1 reader, no dependency.
- `drape.ts` (pure): `DrapeRule`s paint a vector tile and the app's GeoJSON
  into one image per terrain tile, through a canvas context the caller
  supplies. Widths are meters on the ground, with a pixel floor (`minPx`).
- `mapGround.ts` (three.js): `MapGround`, a lit, shadow-casting and
  shadow-taking mesh per tile, with skirts where zooms meet, and `heightAt`.
  The terrain must be in the same height datum as the origin. A `DrapeRule`
  marked `overContours` is painted on a transparent layer of its own that the
  ground's shader lays over the contours, so a road or a lake breaks the lines
  as on a printed quad (`hasOverContours` says whether any rule asks). The
  layer is only made when a rule asks and contours are on. Where even the index
  lines would crowd closer than `minSpacingPx` (a cliff), they fade too.
- `contours.ts` (pure): `ContourStyle` for `MapGround`'s `contours` option.
  Defaults are the US Topo specification (`US_TOPO_CONTOURS`: 0.216 pt and
  0.504 pt, its two browns, index every fifth). The interval comes from a
  ladder by scale (`contourInterval`), read per pixel off the ground's size,
  so a parallel view has one interval and a perspective generalizes with
  distance. `contourSegments` and `boxBlur` serve an app that wants the lines
  as geometry.
- `tiles3d.ts` (pure): `readTileset` reads the root's east-north-up frame
  (from `asset.extras.origin`, else the root transform read back to the
  ellipsoid) and each content's composed transform.
- `tilesetLoader.ts` (three.js): `loadTileset` loads every content (no
  refinement), turns glTF's Y-up to Z-up, gives faces the app's material and
  turns LINES primitives into fat lines in the app's line material.
- `View3D.lineMaterial` gives app content the stage's pens: a width from
  `PEN`, kept at the view's resolution, lifted toward the eye so an edge on a
  face wins the depth test, and disposed with the view.

### Trees

A tree is line art, as a building's edges are, and it is never grown at
runtime. An app's build grows John Bacus's L-system generator
(commonplace-technologies/trees) once per form, trunk class and seed into a
`TreeLibrary` (segments at unit height, z up) and ships it. `buildTrees(lib,
sites, { color })` (`trees.ts`, imported by path) stands an inventory on it:
each `TreeSite` (`x, y, z` where the trunk meets the ground, `dbh` in cm, a
`taxon`) draws as one instance of the pre-grown tree its taxon and trunk call
for, turned about its trunk and scaled to its class's height, one draw call
per pre-grown tree. Its crown is a squashed sphere that only casts shadow.
`placeTrees` (pure) is the sorting, for an app that draws trees its own way.

```ts
import { buildTrees } from '<vendor>/view3d/src/trees';
const trees = buildTrees(library, sites.map((t) => ({ ...t, z: ground.heightAt(t.x, t.y) ?? 0 })), { color: SHEET.tree });
stage.content.add(trees.group);
```

The branches are hairlines (`LineBasicMaterial`), not the stage's fat pens:
the pens' segments are already instances, and a tree is hundreds of them.

### What stays the app's

The stage draws the axis letters, the origin, the ground scale bar
(`ground: false` leaves them out with the grid) and the orientation gizmo
(`gizmo: false` leaves it out; `gizmo: 'top-left'` moves it to the other top corner, for an app with a panel at the top right). The gizmo is the way to the views, so an
app needs no preset buttons of its own. Other chrome is the app's: a screen
scale bar (`worldPerPixel` gives its measure; `render/`'s
`scaleBar` gives its length and lettering), the settings panel and keyboard
shortcuts.

### Files

| Module | What it holds |
|---|---|
| [`src/orbitCamera.ts`](src/orbitCamera.ts) | `OrbitCamera` and its moves: `orbitBy`, `panBy`, `scrollBy`, `zoomAt`, `withProjection`; reading it: `basis`, `distance`, `worldPerPixel`, `rayThrough`, `project`, `clipPlanes`; framing: `VIEW_PRESETS`, `fitSphere`, `viewPreset`, `initialCamera` |
| [`src/displayList.ts`](src/displayList.ts) | `DisplayBody`, `DisplayList`, `DisplayHit`, `EDGE_KINDS`; `boundsOf`, `boundingSphere`, `checkBody` |
| [`src/gestures.ts`](src/gestures.ts) | `dragAction` (which button does what, from `navigation/`'s preset table), `applyDrag`, `applyWheel` (with a `WheelScene` for Modeler's catch and pass-through), `zoomToward`, `dollyBy`, `wheelNotches`, `retarget` |
| [`src/pivotOrbit.ts`](src/pivotOrbit.ts) | Modeler's orbit about a pivot chosen at the press: `resolveOrbitPivot`, `reseatTarget`, `orbitAbout` |
| [`src/wheelZoom.ts`](src/wheelZoom.ts) | Modeler's perspective wheel zoom, ported verbatim: `computeWheelZoom`, `zoomNotches`, `zoomStandoff`, `zoomStepFloor` |
| [`src/touch.ts`](src/touch.ts) | `TouchCamera` (two and three fingers, by the §20 model), `getTouchCameraModel`, `TOUCH_CAMERA_KEY` |
| [`src/pick.ts`](src/pick.ts) | `pickAt` (the edge within 6 px, else the nearest face on the ray), `pickFace`, `pickEdge` |
| [`src/worldFrame.ts`](src/worldFrame.ts) | `WorldFrame` (the axes, their letters, the origin and the ground scale bar, three.js) and its pure layout: `letterBasis`, `groundBarLayout`, `rayPieces`. Imported by the stage only |
| [`src/gizmo.ts`](src/gizmo.ts) | `OrientationGizmo` (DOM and SVG over the canvas) and its pure layout: `gizmoLayout`, `gizmoBallAt`, `gizmoClickPreset`, `turnQuarter`. Imported by the stage only |
| [`src/solar.ts`](src/solar.ts) | `solarPosition` (NOAA, with refraction), `refraction`, `zonedToUtc`, `offsetMs`, `zonedNow`, `sunTimes`: where the sun stands for a place and a wall-clock time |
| [`src/mapFrame.ts`](src/mapFrame.ts) | `localFrame`, tile math (`tilesInBox`, `tileBounds`, `tileMeters`, `overzoom`, `groundTiles`, `tileUrl`), `terrariumHeight`, `decodeTerrarium`, `sampleGrid` |
| [`src/mvt.ts`](src/mvt.ts) | `readMvt`, `decodeGeometry`: a vector tile's layers, properties and geometry |
| [`src/drape.ts`](src/drape.ts) | `DrapeRule`, `drapeFrame`, `paintMvt`, `paintGeoJson`, `matches` |
| [`src/contours.ts`](src/contours.ts) | `ContourStyle`, `ContourStep`, `US_TOPO_CONTOURS`, `contourInterval`, `contourLevels`, `isIndexLevel`, `contourSegments`, `boxBlur` |
| [`src/tiles3d.ts`](src/tiles3d.ts) | `readTileset`, `ecefToLonLatHeight`, `mat4Multiply` |
| [`src/mapGround.ts`](src/mapGround.ts) | `MapGround` (three.js). Not re-exported from `src/index.ts` |
| [`src/tilesetLoader.ts`](src/tilesetLoader.ts) | `loadTileset` (three.js). Not re-exported from `src/index.ts` |
| [`src/treeLibrary.ts`](src/treeLibrary.ts) | `TreeLibrary`, `TreeClass`, `TreeSite`, `TreeBucket`; `placeTrees`, `treeClass`, `treeForm` |
| [`src/trees.ts`](src/trees.ts) | `buildTrees` (three.js). Not re-exported from `src/index.ts` |
| [`src/styledEdges.ts`](src/styledEdges.ts) | How a style inks a body's edges, pure: `edgeMarks`, `styledStrokes`, `edgeStrokes`, `dashSegment`, `wobbleInUnits` |
| [`src/stage.ts`](src/stage.ts) | `View3D`, the three.js stage. Ported from the kernel testbed's `view.ts`. Not re-exported from `src/index.ts` |

## The example

[`example/`](example/) is a box and a folded sheet on the stage, in both
contexts. It is not vendored. From `design-system/` (after `npm ci` in
`web/`, so `three` and `three-stdlib` resolve):

```sh
NODE_PATH=web/node_modules web/node_modules/.bin/esbuild view3d/example/example.ts \
  --bundle --format=esm --outfile=view3d/example/example.js
python3 -m http.server 8000
```

Open `http://localhost:8000/view3d/example/` for standalone and
`.../view3d/example/embed.html` for the same view in a frame on a page that
scrolls. Add `?view=plan` or `?view=front` to start on another view, and
`?theme=dark` to either. The screenshots are these two pages at 960 × 560
and 960 × 720, device scale 2, served from a host that is not `localhost`
(theme-boot tints a dev host).

## What it is not

- **Not tools and not geometry.** No snapping, no editing, no kernel. An
  editor keeps its tools and hands the stage only what it draws.
- **Not Modeler's editor camera, yet.** Modeler's editor keeps its own
  camera (pivot orbit, settle, framing) until after the Modeler launch.
- **Not every display style, yet.** See Display styles and Open.

## How it is checked

`web/test/orbitCamera.test.ts` holds the camera to three.js (its `lookAt`
basis, `Raycaster` and `Vector3.project`) and to the kernel testbed's orbit
and zoom. `view3dGestures.test.ts` covers the preset table, the macOS Ctrl +
click, flat views and the wheel. `view3dPick.test.ts` checks the pick against
three's `Raycaster`, soft and hidden edges, and the crease dashes.
`view3dStage.test.ts` runs the stage in jsdom with a fake renderer: framing,
Plan going parallel, wheel zoom, drag versus click, the embedded wheel rule,
the theme class, and dispose. `view3dTouch.test.ts` holds each touch model
to its row of the table, the flat view, the new reading when a finger lands,
and the stage's one finger, two fingers and pen. `view3dHost.test.ts` covers app content, `setBounds`, the spin and `onGrab`. `view3dParts.test.ts` covers face colors, hidden edges, `edgeLift`, `setInset` and a scale bar in millimeters. `view3dWorld.test.ts` covers the app's scene, a Y-up world, the frame's parts, the paper light and the draw hook. `view3dModel.test.ts` covers a document's own RGB, which wins between it and a token, and a face hit's normal. `view3dFrame.test.ts`
covers the letters' turn, the scale bar's place and when it hides, the
gizmo's layout, clicks, turns and center, and its wiring. `displayList.test.ts` covers bounds and
`checkBody`. `view3dMap.test.ts` covers the local frame, the tile math,
Terrarium, the MVT reader, the drape and `readTileset`;
`view3dMapThree.test.ts` loads a glb tileset into the house's axes and
`MapGround`'s failure path (its drawing is checked in a browser).

## Adoption

One pull request per app, in this order. Each one that changes what a person
sees or does goes to the owner before it merges.

1. **The kernel testbed's view forks**: the portfolio's CrumpledPaper,
   FoldedHypars and PaperCrane, then kernel-chat and sheet-parts. Changes on
   screen: Iso moves from (1, −1.4, 0.9) to (1, −1, 1), the fit is a little
   looser. Fingers keep working: OrbitControls' one-finger orbit and
   two-finger pinch become the stage's (§20's Orbit model).
2. **Modeler's read-only `/view`, Simulator, Patcher's 3D preview.** Patcher
   gains the house navigation.
3. **The portfolio's Canvas2D demos**, through `project` and the gestures,
   without three.js.
4. **Modeler's editor**, after the Modeler launch.

## Open

These are known gaps, roughly in the order a user would meet them:

1. **Long press and touch calibration.** A finger held still (the right
   click) is not wired, and the first-run check that offers a touch model
   by watching the hands is §20's, not built anywhere yet.
2. **The other three display styles.** Sketching (`render/`'s `wobble3d`),
   CAD and Diagrammatic are data in `render/` but the stage draws Technical
   only. A `style` option belongs here.
3. **Keyboard and accessibility (§17).** Arrow keys to orbit, Shift to pan,
   +/− to zoom, focus ring, a text alternative for the view.
4. **Large models.** The pick walks every triangle and segment. That is fine
   for demos and `/view`, but not for a 100k-face model. A bounding-volume index belongs here
   before Modeler's editor moves on.
5. **A Storybook story**, so the catalog shows the stage beside the
   components.
