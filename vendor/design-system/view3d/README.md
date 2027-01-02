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

| | |
|---|---|
| **Purpose** | 3D View (DR-045): one orbit camera with Modeler's navigation (DR-049), and a three.js stage that draws a display list with the house ground, axes, the view's name, the origin marker, styles, daylight and map ground. |
| **Install** | `web` profile: `view3d/src`. The stage needs the consumer's `three` and `three-stdlib`; the camera does not. |
| **API** | [The stage at a glance](#the-stage-at-a-glance) |
| **Example** | [The example](#the-example) |
| **Limits** | [What it is not](#what-it-is-not), [Open](#open) |
| **Adopters** | See [Adoption](#adoption): Portfolio, Kernel Chat, Sheet Parts, Modeler, Simulator, Patcher, Maps, City. |

![A box with a column through its top, and a zigzag-folded sheet, in their own colors in 3D View, standalone, on Iso, in the Technical style: the column's profile and the ring where it meets the box inked; valleys dashed, mountains dash-dot; the axes lettered X, Y and Z in their colors over the ground grid, a ground scale bar beside the origin, the origin marker, and the view's name, Iso, at top right.](example/standalone-light.png)

*The [example](example/) standalone: a box with a column through it and a
sheet folded in a zigzag, on Iso, drawn by the three.js stage in the Technical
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
| Mouse wheel | Zooms toward the cursor, 1.1× a notch in every projection and in 2D View (V13): in perspective 1 − 1/1.1 of the way, stopping just in front of the surface under the cursor, and the next notch passes through it; in parallel about the cursor |
| Trackpad two-finger swipe | On a view-only view, zooms toward the cursor like any scroll (`scrollZooms`, DR-049): a smooth-scrolling mouse reads as a trackpad, so a viewer does not guess. In an editor, or pinned to a trackpad (`commonplace.pointingDevice`), orbits about the point under the cursor, one pivot a swipe. With Shift or ⌘, pans |
| Trackpad pinch | Zooms about the cursor |
| Alt + wheel | Dollies along the cursor ray at a constant step, through anything |
| Double-click on the model | Orbits about that point from then on |
| Middle double-click | Frames the whole model |
| One finger (touch) | A tap picks. A drag orbits on a view-only page standalone; embedded, it scrolls the page past the view (`oneFinger`) |
| Two fingers | Orbit model (default): drag orbits, pinch zooms toward the fingers |
| Three fingers | Orbit model: pan |
| A pen | The primary button, precise: a tap picks; never moves the camera |
| The view's name, top right | Opens Front, Right, Top and Iso, and the switch between parallel and perspective; Escape or a press elsewhere closes it |
| The origin marker | Where the origin is; off screen it stops at the edge, pointing toward it |

The pole is never crossed: an orbit stops a hair short of straight up or
down, so the model never flips. Where the app says the view is **flat**
(`flatView: true`, a plan or an elevation it keeps flat) every orbit
becomes a pan, so no gesture tips the camera off the plane.

**Fingers** follow §20 *Touch*: two fingers or more are always the camera,
read by the person's touch model on this device (`commonplace.touchCamera`;
an app may fix one with `touchCamera`). Every model zooms toward the
fingers' centroid and none rolls the camera; a finger landing or lifting
starts a new reading, so the view never jumps. The reading is Modeler's own
gesture (`touchGesture.ts`): an orbit turns about what is under the fingers
when it starts, a pinch is the wheel's zoom at 1.1× a notch, One at a time
decides after 12 px of travel or spread, and Map's twist turns as Modeler's
does.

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
islands leave clear (`setInsets`, DR-037), centered there. An empty
view stands 17.3 m from the origin, on Iso, as Modeler boots. The view
starts parallel, as Modeler starts a new person; an app may pass
`projection: 'perspective'`. A switch between perspective and parallel keeps
what a pixel measures at the target, so the model does not jump in size.

**Orientation (V4).** The lettered axes carry the scene's orientation, the
origin marker keeps the origin's direction once it leaves the screen, and
the corner names the view. The Blender-style gizmo is retired (John,
2026-12-24); `gizmo: true` still draws it.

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
  Modeler; a Map twist turns as Modeler's does.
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
| Face | Paper (`--white`) under the paper light (an even floor and a key 30° left of and 45° above the line of sight that turns with the camera, so an iso box's top, left and right take three tones; no tone mapping); a back face a step darker, so a sheet's orientation shows |
| Hard edge, wire | Ink (`--black`) at the object pen, 0.35 mm |
| Soft edge | Ink at the hair pen, 0.18 mm; hidden unless `setSoftVisible(true)` |
| Valley crease | Dashed |
| Mountain crease | Dash-dot |
| Selection | `--canvas-selection`: a tint over a face, a heavier line over an edge |
| Ground | Modeler's scale-adaptive grid on z = 0: a cell rung (the finest at least 20 px apart, `--grid-minor` over the field) and the next rung up (`--gray-50`), chosen per pixel so the near and far ground each read at their own scale, cross-fading as the view zooms and thinning out at grazing angles. Metric rungs are decades of the meter; `units: 'imperial'` steps through fractions of the inch, the inch, the foot and decades of the foot. The scale bar holds still while the camera moves and lays out again 150 ms after it rests |
| Axes | Modeler's `SceneAxes`, drawn by its own code (`modelerFrame.ts`): X, Y and Z as 1 px lines in `--axis-x`, `--axis-y`, `--axis-z`, positive rays solid, negative rays dashed at a fixed size on screen. The grid lines under them are left out |
| Axis letters | X, Y and Z in the axis's color along each positive ray, each in a plane through its axis, turned to face the camera, never upside down |
| Origin | An ink dot facing the camera |
| Ground scale bar | Modeler's `GroundScaleBar`, drawn by its own code: on z = 0 beside the origin in the +X−Y quadrant, along +X, laid out by Modeler's `groundScaleBarLayout` in the app's units (meters, millimeters or feet, from `metersPerUnit` and `units`), held still while the camera moves and cross-faded to its new layout 150 ms after it rests |
| The view's name | `ViewNameHud` (`viewName.ts`), in the top-right corner: the named view in small capitals ("Iso", "Top"), "View" on a free orbit, "· Perspective" when it is; a button that opens the four views and the projection switch, each a 24 px target |
| Origin marker | `originCatch.ts`: a ring and dot on the world origin; once the origin leaves the clear region it stops at the region's edge with a chevron toward it |
| Gizmo (retired) | Modeler's `OrientationGizmo` (`orientationGizmoHud.ts`), drawn only on `gizmo: true` for an app that has not moved yet |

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

### Profiles and intersections

Two lines come from the faces, not from the app, and the stage draws both
by default:

- **The profile** of a curved surface: where a cylinder, a sphere or a
  fillet turns away from the eye. Any edge between two triangles that turn
  60° or less at it (and that the app does not already draw) is a
  candidate. The candidates and their two face normals are found once per
  display list; whether each is on the profile is decided per frame on the
  GPU, in the line's vertex shader. It costs no CPU while the camera moves,
  so the profile holds through an orbit, a pan and a zoom.
- **Intersections**: where two faces that share no corner pass through
  each other (a wall through a slab, a column through a floor), in one body
  or across bodies. Faces that only touch or lie on each other are not
  inked. These do not depend on the eye, so they are found once per display
  list, after it is set, in slices of 8 ms (a bounding-volume tree over the
  triangles), and appear a moment after the model while the view keeps
  moving. Past 200,000 triangles they are not looked for.

Both are inked at the object pen in the display style (an intersection is a
hard mark, so Sketching and Technical stroke it as they stroke any hard
edge; a profile is drawn plain). `profileEdges: false` and
`intersectionEdges: false` turn either off. A seam the app sends as a hard
edge stays a hard line: send a curved surface's seams as `soft`, or not at
all, and the profile takes their place where it falls.

Measured on a model of 105,600 triangles (400 columns of 64 facets, each
through a slab, Node on one core): finding the profile candidates adds 0.1
to 0.15 s to `setDisplayList`, and the intersection search takes about
0.5 s, spread over slices. Drawing the candidates adds one instanced line draw per body.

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
stage.setContextFrame({ origin, x, y, z });                   // inside a Context: its axes and views; the world frame recedes
stage.setContextFrame(null);                                  // back at the root
```

Under `up: 'y'` the stage turns its own objects and its camera a quarter
about x; the camera, the display list, picks and the views' names stay
Z-up, and so do the axes' letters: the scene's up axis is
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

### The paper light's key

The person chooses it in the settings island's Light row: the web library's
`LightSettingsFields` over `LIGHT_SETTINGS` (`lightSetting.ts`), Studio by
default, Headlight, Sun where the view knows a place and a time, and two
sliders for a custom key, hidden under Sun. Per device under
`commonplace.light`, never in the document. `applyLightSetting(stage,
setting, sun)` lights a view by it.

The paper light's key turns with the camera at an offset from the line of
sight: by default `DEFAULT_PAPER_KEY`, 30° left and 45° up, the draftsman's
light over the viewer's shoulder. A key at the eye gives faces equally oblique
to the view one tone, so an isometric box reads as a wireframe that can flip;
offset, its top, left and right read about 0.99, 0.92 and 0.88 of paper.

```ts
stage.setPaperKey({ azimuth: 20, elevation: 60 });   // or new View3D(host, { paperKey })
stage.setPaperKey(HEADLIGHT_PAPER_KEY);              // the key back at the eye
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
  The terrain must be in the same height datum as the origin; without a
  `terrain` the ground is flat at the origin's height (a city sheet on level
  ground). A `DrapeRule` marked `overContours` is painted last on the tile's
  image and marks where it lies in the image's alpha (`OVER_ALPHA`), and the
  ground's shader leaves the contours out there, so a road or a lake breaks the
  lines as on a printed quad (`hasOverContours` says whether any rule asks).
  One texture a tile either way: the rules cost no GPU memory. Where even the
  index lines would crowd closer than `minSpacingPx` (a cliff), they fade too.
- `groundLod.ts` (pure): `MapGround`'s `lod` option. Each tile's image is
  sized to the pixels its longest side covers on screen (`texelsFor`, a power
  of two between `lod.min` and its `textureSize`), and `planLod` picks which
  tiles to repaint within a texel budget: off-screen tiles fall back to `min`
  when the room is needed, the tiles most short of their want grow first.
  Every tile is first painted at `min`, so the first frame comes sooner; pass
  `onChange` (usually `stage.requestDraw`) so the repaints are drawn.
- `groundFloor.ts` (pure) and `View3D.setFloor`: keeps the person's camera
  above the ground. `setFloor({ heightAt })` (usually `ground.heightAt` once
  `ground.ready` resolves) refuses a move that would tilt past `maxTiltDeg`
  (85, just short of level) or put a perspective eye under the ground plus
  `clearance` (2 m); an orbit that would cross either keeps its yaw and stops
  its pitch at the limit. With a floor the near plane comes in with the eye's
  height above the ground, so a low eye does not clip the ground in front of
  it. Moves the app makes (`stage.camera = ...`) are not constrained.
- `haze.ts` (pure) and `View3D.setHaze`: distance haze. `setHaze({ color })`
  (usually the page's background) fades the world to that color from
  `start` (1.2) to `end` (4) times the eye's distance from its target, as
  the scene's linear fog, so a low view's far ground and horizon fade out
  and a view from overhead stays clear. App inks take it too. `null` turns
  it off.
- `streetLabels.ts` (pure): `placeStreetLabels` sets each street's name on
  its longest straight runs (`joinRuns` rejoins a street cut at every
  intersection), no closer than `spacing` to itself.
- `streetLabelMeshes.ts` (three.js): `buildStreetLabels`, the names as flat
  planes on the ground (`heightAt` stands them on a `MapGround`), one texture
  a name.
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
(`ground: false` leaves them out with the grid) the view's name
(`gizmo: false` leaves the corner out; `gizmo: 'top-left'` moves it to the other top corner, for an app with a panel at the top right) and the origin marker (`originCatch: false`). The name is the way to the views, so an
app needs no preset buttons of its own. Other chrome is the app's: a screen
scale bar (`worldPerPixel` gives its measure; `render/`'s
`scaleBar` gives its length and lettering), the settings panel and keyboard
shortcuts.

### The stage at a glance

`new View3D(host, options)` fills `host` and follows its size. Every option
is optional; the defaults are a view-only view with Modeler's navigation.

| Option | Default | What it does |
|---|---|---|
| `onPick(hit)` | — | A plain primary click: what it landed on, or null |
| `onHover(hit)` | — | What is under the cursor changed |
| `onCamera(camera)` | — | After every camera move, with the new `OrbitCamera` |
| `onGrab()` | — | The person moved the camera (not the app); the spin stops |
| `onResize(w, h)` | — | The view's size changed, in CSS px |
| `onDraw(renderer, camera)` | — | After each draw, for the app's own passes |
| `selectionCenter()` | — | Where the app's selection is; an orbit turns about it |
| `leftOrbits` | `true` | A left drag orbits (view-only). An editor whose left button selects passes `false` |
| `flatView` | `false` | A plan or elevation the app keeps flat: every orbit becomes a pan |
| `preset`, `wheelDirection`, `mac` | the person's own | Override §20's per-device choices from `navigation/` |
| `wheel` | `'always'` | `'after-press'`: a scroll moves the camera only once the view was pressed (DR-049: an override, off unless the owner asks) |
| `scrollZooms` | `true` view-only, `false` in an editor | Every plain scroll zooms; a swipe never orbits (DR-049) |
| `touchCamera` | `commonplace.touchCamera`, else Orbit | The two- and three-finger model (§20 *Touch*) |
| `oneFinger` | `'orbit'` standalone, `'none'` embedded | What one finger dragging does |
| `projection` | `'parallel'` | The projection the view starts in |
| `units` | `'metric'` | `'imperial'`: grid in inches and feet, the bar in feet |
| `metersPerUnit` | `1` | How long a world unit is; `0.001` letters millimeters |
| `ground` | `true` | The grid, lettered axes, origin and ground scale bar |
| `gizmo` | — | The corner: the view's name, top right; `'top-left'` moves it; `false` leaves it out; `true` draws the retired gizmo instead |
| `originCatch` | `true` | The origin marker that stops at the edge |
| `hiddenEdges` | `false` | Hard edges and folds behind faces as fine dashes |
| `profileEdges` | `true` | The profile of curved surfaces, found per frame on the GPU ([Profiles and intersections](#profiles-and-intersections)) |
| `intersectionEdges` | `true` | Lines where faces pass through each other, found once per list, up to 200,000 triangles |
| `spin` | `0` | Turns a minute about the vertical, until the first move |
| `scene` | the stage's | Draw into the app's own `Scene` (its background, fog, environment) |
| `up` | `'z'` | `'y'` for a three.js world; see `toScene` / `fromScene` |
| `renderer` | a `WebGLRenderer` it owns | Draw with the app's renderer |
| `label` | `'3D view'` | The canvas's `aria-label`; the canvas is focusable, `role="application"` |
| `keyboard` | `true` | The focused view's own keys (§20 *Keyboard*): arrows orbit 15°, Shift+arrows pan a tenth, `+` / `−` zoom a notch, Shift+Z fits. `false` for an app that dispatches `VIEW_KEY_ACTIONS` through its registry and calls `command` |
| `paperKey` | `DEFAULT_PAPER_KEY` (30° left, 45° up) | Where the paper light's key stands off the line of sight; `HEADLIGHT_PAPER_KEY` puts it at the eye |

| Member | What it does |
|---|---|
| `setDisplayList(list, { fit })`, `displayList` | What to draw; the first list frames itself |
| `setBounds(center, radius, { fit })`, `bounds` | Frame what `content` holds when there is no display list |
| `content` | A `Group` for the app's own three.js objects, drawn with the model |
| `house` | The stage's own objects (grid, axes, scale bar), as one group |
| `camera` (get, set), `threeCamera`, `viewport`, `worldPerPixel` | Read or set the `OrbitCamera`; the three camera it drew with; size; measure of a pixel at the target |
| `fit()`, `setView(name)`, `setProjection(p)` | Frame the model; look from a named view; switch projection keeping the scale |
| `setInsets({ top, right, bottom, left })`, `setInset(right)` | The part of the view the app's islands cover (DR-037); framing centers in what is left |
| `setSelection(hit)`, `setSoftVisible(on)` | Tint the picked face or edge; show soft edges |
| `pick(x, y)` | What is at a point, in CSS px from the view's top left |
| `setDisplayStyle(style)`, `displayStyle` | One of `render/`'s four §19 styles, or `null` for the stage's own look |
| `setFrame({ grid, axes, scaleBar })` | Show or hide the frame's parts one by one |
| `command(cmd)` | Run a view key's command (`navigation/`'s `ViewKeyCommand`), from the view's keys or an app's action |
| `setPaperLight(on)`, `setPaperKey(offset)`, `setSun(sun)`, `daylightSun` | The even paper light and where its key stands off the line of sight; daylight with hard shadows |
| `setContextFrame(frame)` | A Context's local frame, as Modeler shows it |
| `toScene(v)`, `fromScene(v)` | Convert a house Z-up point to and from the app's scene under `up: 'y'` |
| `lineMaterial({ color, pen, lift, opacity })` | A fat-line material at a house pen, for the app's own lines |
| `spinning` (get, set) | Start or stop the spin |
| `recolor()`, `requestDraw()`, `draw()` | Re-read the tokens; draw on the next frame; draw now |
| `dispose()` | Remove the canvas, listeners and GPU resources |

### Files

| Module | What it holds |
|---|---|
| [`src/orbitCamera.ts`](src/orbitCamera.ts) | `OrbitCamera` and its moves: `orbitBy`, `panBy`, `scrollBy`, `zoomAt`, `withProjection`; reading it: `basis`, `distance`, `worldPerPixel`, `rayThrough`, `project`, `clipPlanes`; framing: `VIEW_PRESETS`, `fitSphere`, `viewPreset`, `initialCamera` |
| [`src/displayList.ts`](src/displayList.ts) | `DisplayBody`, `DisplayList`, `DisplayHit`, `EDGE_KINDS`; `boundsOf`, `boundingSphere`, `checkBody` |
| [`src/gestures.ts`](src/gestures.ts) | `dragAction` (which button does what, from `navigation/`'s preset table), `applyDrag`, `applyWheel` (with a `WheelScene` for Modeler's catch and pass-through), `zoomToward`, `dollyBy`, `wheelNotches`, `retarget` |
| [`src/pivotOrbit.ts`](src/pivotOrbit.ts) | Modeler's orbit about a pivot chosen at the press: `resolveOrbitPivot`, `reseatTarget`, `orbitAbout` |
| [`src/wheelZoom.ts`](src/wheelZoom.ts) | Modeler's perspective wheel zoom, ported verbatim: `computeWheelZoom`, `zoomNotches`, `zoomStandoff`, `zoomStepFloor` |
| [`src/touch.ts`](src/touch.ts) | `TouchCamera` (two and three fingers, by the §20 model), `getTouchCameraModel`, `TOUCH_CAMERA_KEY` |
| [`src/touchGesture.ts`](src/touchGesture.ts) | Modeler's finger gesture, ported verbatim: `createTouchCameraGesture` (steps in screen pixels for any camera), `pinchNotches`, `CLASSIFY_PX` |
| [`src/pivotOrbitCamera.ts`](src/pivotOrbitCamera.ts) | Modeler's pivot orbit for a three.js camera and OrbitControls, ported verbatim (Modeler's editor imports it): `resolveOrbitPivot`, `applyPivotOrbit`, `createPivotOrbit`. Not re-exported from `src/index.ts` |
| [`src/groundGrid.ts`](src/groundGrid.ts), [`src/groundGridMaterial.ts`](src/groundGridMaterial.ts) | Modeler's ground grid material (three.js; `groundGridMaterial.ts` alone needs no camera model): `createGroundGridMaterial`, `setGroundGridUnits`, `updateGroundGridView` (an `OrbitCamera`), `updateGroundGridViewForCamera` (a three.js camera), `setGroundGridHideAxes`, `setGroundGridOpacity`. Imported by the stage |
| [`src/sceneAxes.ts`](src/sceneAxes.ts), [`src/groundScaleBar.ts`](src/groundScaleBar.ts) | Modeler's world axes and ground scale bar (three.js), ported verbatim without their React components; with [`groundScaleBarLayout.ts`](src/groundScaleBarLayout.ts), [`scaleBarPick.ts`](src/scaleBarPick.ts), [`cameraSettle.ts`](src/cameraSettle.ts), [`axisDash.ts`](src/axisDash.ts), [`displayUnits.ts`](src/displayUnits.ts). Modeler's editor imports them. Not re-exported from `src/index.ts` |
| [`src/pick.ts`](src/pick.ts) | `pickAt` (the edge within 6 px, else the nearest face on the ray), `pickFace`, `pickEdge` |
| [`src/worldFrame.ts`](src/worldFrame.ts) | `WorldFrame`: Modeler's axes and scale bar in the app's units and up axis (a meters group scaled by `1 / metersPerUnit`, the camera carried into it by `cameraInSpace`); `displayUnitsFor`. Imported by the stage only |
| [`src/modelerFrame.ts`](src/modelerFrame.ts) | `AxesFigure` and `GroundScaleBarFigure`: Modeler's `AxesFigure` and `GroundScaleBarRuler` as plain three.js objects with an `update()` per frame. Not re-exported from `src/index.ts` |
| [`src/orientationGizmoHud.ts`](src/orientationGizmoHud.ts) | `OrientationGizmoHud`: Modeler's orientation gizmo (DOM and SVG) over any camera, through an `OrientationGizmoHost`. Not re-exported from `src/index.ts` |
| [`src/viewPresets.ts`](src/viewPresets.ts), [`src/orientationGizmoLayout.ts`](src/orientationGizmoLayout.ts), [`src/cameraFraming.ts`](src/cameraFraming.ts) | Modeler's view presets, gizmo layout and camera framing (the part without its scene graph), ported verbatim for three.js cameras. Not re-exported from `src/index.ts` |
| [`src/gizmo.ts`](src/gizmo.ts) | The gizmo's placement constants and its pure layout for an `OrbitCamera`: `gizmoLayout`, `gizmoBallAt`, `gizmoClickPreset`, `turnQuarter` |
| [`src/solar.ts`](src/solar.ts) | `solarPosition` (NOAA, with refraction), `refraction`, `zonedToUtc`, `offsetMs`, `zonedNow`, `sunTimes`: where the sun stands for a place and a wall-clock time |
| [`src/mapFrame.ts`](src/mapFrame.ts) | `localFrame`, tile math (`tilesInBox`, `tileBounds`, `tileMeters`, `overzoom`, `groundTiles`, `tileUrl`), `terrariumHeight`, `decodeTerrarium`, `sampleGrid` |
| [`src/mvt.ts`](src/mvt.ts) | `readMvt`, `decodeGeometry`: a vector tile's layers, properties and geometry |
| [`src/drape.ts`](src/drape.ts) | `DrapeRule`, `drapeFrame`, `paintMvt`, `paintGeoJson`, `matches` |
| [`src/contours.ts`](src/contours.ts) | `ContourStyle`, `ContourStep`, `US_TOPO_CONTOURS`, `contourInterval`, `contourLevels`, `isIndexLevel`, `contourSegments`, `boxBlur` |
| [`src/tiles3d.ts`](src/tiles3d.ts) | `readTileset`, `ecefToLonLatHeight`, `mat4Multiply` |
| [`src/mapGround.ts`](src/mapGround.ts) | `MapGround` (three.js). Not re-exported from `src/index.ts` |
| [`src/groundLod.ts`](src/groundLod.ts) | `texelsFor`, `planLod`, `GroundLod` (pure) |
| [`src/groundFloor.ts`](src/groundFloor.ts) | `GroundFloor`, `tiltDeg`, `keepsFloor`, `constrainToFloor` (pure) |
| [`src/haze.ts`](src/haze.ts) | `HazeOptions`, `hazeRange`, `HAZE_START`, `HAZE_END` (pure) |
| [`src/streetLabels.ts`](src/streetLabels.ts) | `placeStreetLabels`, `joinRuns` (pure) |
| [`src/streetLabelMeshes.ts`](src/streetLabelMeshes.ts) | `buildStreetLabels` (three.js). Not re-exported from `src/index.ts` |
| [`src/tilesetLoader.ts`](src/tilesetLoader.ts) | `loadTileset` (three.js). Not re-exported from `src/index.ts` |
| [`src/treeLibrary.ts`](src/treeLibrary.ts) | `TreeLibrary`, `TreeClass`, `TreeSite`, `TreeBucket`; `placeTrees`, `treeClass`, `treeForm` |
| [`src/trees.ts`](src/trees.ts) | `buildTrees` (three.js). Not re-exported from `src/index.ts` |
| [`src/styledEdges.ts`](src/styledEdges.ts) | How a style inks a body's edges, pure: `edgeMarks`, `styledStrokes`, `edgeStrokes`, `dashSegment`, `wobbleInUnits` |
| [`src/derivedEdges.ts`](src/derivedEdges.ts) | The lines the stage finds in the faces, pure: `profileCandidates`, `isProfile`, `intersectionLines`, `intersectionSearch`, `triangleIntersection`, `chain`, `weld` |
| [`src/stage.ts`](src/stage.ts) | `View3D`, the three.js stage. Ported from the kernel testbed's `view.ts`. Not re-exported from `src/index.ts` |

## The example

[`example/`](example/) is a box, a column through it and a folded sheet on
the stage, in both contexts. It is not vendored. From `design-system/` (after `npm ci` in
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

The catalog shows the same box and sheet live: `npm run storybook` in
`web/`, then **Views / 2D and 3D View → 3D View**, with a control for each
display style. It runs in the story tests in light and dark like every
component.

## What it is not

- **Not tools and not geometry.** No snapping, no editing, no kernel. An
  editor keeps its tools and hands the stage only what it draws.
- **Not Modeler's editor.** Modeler's editor takes its camera pieces,
  axes, scale bar and gizmo from here (the ports not re-exported from
  `src/index.ts`), but keeps its own React wiring, tools and display.
- **Not Modeler's whole look, yet.** All four §19 styles draw, but the
  selection outline and the other gaps under Open are still Modeler's alone.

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
and the stage's one finger, two fingers and pen. `view3dHost.test.ts` covers app content, `setBounds`, the spin and `onGrab`. `view3dParts.test.ts` covers face colors, hidden edges, `edgeLift`, `setInset` and a scale bar in millimeters. `view3dWorld.test.ts` covers the app's scene, a Y-up world, the frame's parts, the paper light and the draw hook. `view3dModel.test.ts` covers a document's own RGB, which wins between it and a token, and a face hit's normal. `view3dDerivedEdges.test.ts` covers profile candidates and the facing test (parallel and perspective), triangle crossings, a wall through a box and a column through a slab, and boxes that only touch. `view3dFrame.test.ts`
covers the world frame as Modeler draws it (its units, the camera carried
into meters, the scale bar's settle), and the gizmo's layout, clicks, turns
and center, and its wiring. `view3dViewPresets.test.ts`,
`view3dOrientationGizmoLayout.test.ts` and `view3dCameraFraming.test.ts`
carry Modeler's own tests for those ports. `displayList.test.ts` covers bounds and
`checkBody`. `view3dMap.test.ts` covers the local frame, the tile math,
Terrarium, the MVT reader, the drape and `readTileset`;
`view3dStreetLabels.test.ts` covers label placement; `view3dGroundLod.test.ts` the texture plan;
`view3dMapThree.test.ts` loads a glb tileset into the house's axes and
`MapGround`'s failure path (its drawing is checked in a browser).

## Adoption

Every 3D view the fleet had is on 3D View or has its pull request merged,
except the portfolio's Canvas2D demos and the native apps. As of
2026-12-17:

| App | View | Pull request | Status |
|---|---|---|---|
| Portfolio | Paper Crane, Folded Hypars, Crumpled Paper, Gum Wrapper | portfolio#268, #286 | Done |
| Kernel Chat | The model view | kernel-chat#5, #6 | Done |
| Sheet Parts | The model and parts views | sheet-parts#27, #29, #36; #35 put back its own Fit/Top/Front/Iso toolbar | Done |
| Modeler | Read-only `/view` (Limina's view of a model) | modeler#4090 | Done |
| Modeler | The editor: wheel zoom, pivot orbit, touch, grid, axes, scale bar, gizmo, framing | modeler#4104, #4106; #4108 deleted the `src/core` copies | Done. The editor keeps its R3F canvas, renderer, tools and Contexts and imports the ports, not the stage |
| Simulator | The viewport, in the programs' own Y-up scene | simulator#315 | Done |
| Patcher | The 3D preview beside a `.paramgraph` | patcher#132 | Done |
| Maps | `/salida`, `/rmnp`, `/boulder` on `MapGround`, 3D Tiles, sun and trees | maps#110, #111, #114, #116, #129 | Done |
| City | The NYC city view | city#5 to #8 | Done |
| Portfolio | NYC, Salida, RMNP and Boulder pages (built from Maps and City) | portfolio#271, #274, #275, #277, #279 | Done |
| Portfolio | The Canvas2D demos, through `project` and the gestures, without three.js | — | Not started |

Drafter, Limina and Editor have no 3D view. Auxin and the native apps
(Swift, JUCE) are out of scope: the package is TypeScript (DR-045 §4).

The decisions behind it: [DR-045](../../docs/product/decisions/DR-045_3D_VIEW.md)
(one camera for the views that opt in), [DR-049](../../docs/product/decisions/DR-049_ONE_NAVIGATION.md)
(Modeler's navigation is every view's default), [DR-047](../../docs/product/decisions/DR-047_BASEMAP.md)
and [DR-048](../../docs/product/decisions/DR-048_3D_CITY.md) (the map ground
and 3D Tiles; DR-048 is still Proposed). The release notes for each version
are in [`RECONCILIATION.md`](../RECONCILIATION.md).

## Open

These are known gaps, roughly in the order a user would meet them:

1. **Long press and touch calibration.** A finger held still (the right
   click) is not wired, and the first-run check that offers a touch model
   by watching the hands is §20's, not built anywhere yet.
2. **No Fit in the view's menu.** The name turns to a named view and back to
   Iso, but fitting is a middle double-click or the app's own button. Sheet
   Parts put its toolbar back for this (sheet-parts#35).
3. **A text alternative for what the view shows.** The keys (§20
   *Keyboard*) and the canvas's name (`label`) are in; a screen reader still
   hears nothing of the model itself.
4. **The selection outline.** Modeler draws a screen-space outline around a
   selected object; the stage still tints a picked face or edge.
5. **Large models.** The pick walks every triangle and segment. That is fine
   for demos, `/view` and the map scenes, but not for a 100k-face model. A
   bounding-volume index belongs here before Modeler's editor takes the
   stage itself rather than its ports.
6. **The portfolio's Canvas2D demos** (Adoption, last row).
