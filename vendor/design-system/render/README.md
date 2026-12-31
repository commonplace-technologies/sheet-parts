---
title: Commonplace render laws — the shared arithmetic of document views
tags:
  - platform
  - design
  - render
status: adopted        # DR-025 §2.6, 2026-09-25 (corrected same day)
audience: agent
date: 2026-09-25
---

# Render laws — what a document view draws, not how

**This directory holds the parts of HOUSE_STYLE §19 that both editors draw the
same way.** The laws are pure functions with no dependencies. Where both
editors also draw through the same line stack, the material they draw with
lives here too. Consumers
vendor `src/` verbatim and drift-check it, as they do `icons/`. See
[`../DISTRIBUTION.md`](../DISTRIBUTION.md).

| | |
|---|---|
| **Purpose** | The render laws of document views: the four §19 display styles, the scale bar, the 3D wobble, vertex emphasis and color-vision simulation. What a view draws, not how. |
| **Install** | `web` profile: `render/src`. Dependency-free, except `perVertexWidthLine.ts`, which needs the consumer's `three` and `three-stdlib`. |
| **API** | [The set, not the renderer](#the-set-not-the-renderer) |
| **Example** | [Bindings](#bindings) |
| **Limits** | [The law, and the material beside it](#the-law-and-the-material-beside-it) |
| **Adopters** | Drafter, Kernel, Maps, Modeler, Portfolio, Simulator (code search of the org's default branches, 2026-12-24); 3D View draws with it. |

| Module | Law | Contract |
|---|---|---|
| [`src/vertexEmphasis.ts`](src/vertexEmphasis.ts) | Technical's widened line ends: 1.35× at the end, a smoothstep ramp of 6 pen widths, never over 30% of the mark | Display Style Contract §6, §10 item 6 |
| [`src/perVertexWidthLine.ts`](src/perVertexWidthLine.ts) | The shared material that law is drawn with: three-stdlib fat lines with a width multiplier per segment end. Needs `three` and `three-stdlib`, which the consumer supplies; it is not re-exported from `index.ts`, so the law stays dependency-free | Display Style Contract §6 |
| [`src/displayStyles.ts`](src/displayStyles.ts) | The four canonical display styles as data: ids, names, order, the default, and each one's ink policy, pens, wobble calibration, line ends, faces, grid, axes, scale bar and construction, with the House tokens they read. Dependency-free and frozen. Each editor maps it onto its own style type; none writes the four out again | Display Style Contract §3, §4, §5, §9.1, §10 items 1–4 |
| [`src/wobble3d.ts`](src/wobble3d.ts) | Sketching's wobble in a 3D view: one stroke per mark, seeded jitter as a smooth field over model space, a bow and a randomized overshoot, bound to world units. Graduated from Modeler's `SketchyGeometry.ts` and bit-identical to it, on plain `[x, y, z]` triples. `sketchStroke`, `sketchEdge`, `sketchSegments`, `sketchDisplacement` | Display Style Contract §4.2, §5 |
| [`src/scaleBar.ts`](src/scaleBar.ts) | The scale bar's length, segments and lettering: the 1/2/5×10ⁿ length nearest 160 CSS px, metric and imperial ladders, exact-precision labels and the thinning rule. Drafter's law, from Modeler's replica, held to Drafter by the shared fixture. `scaleBarReading`, `pickScaleBar`, `scaleBarLetter`. Where the bar goes and how it is drawn stay each instrument's | Display Style Contract §4.5 items 1–3, 5; §10 item 8 |
| [`src/cvd.ts`](src/cvd.ts) | Color vision, measured: Machado, Oliveira & Fernandes (2009) CVD simulation at severity 1.0 in linear RGB, and the OKLab distance the §19 separation floor (0.08) is taken in. Import `oklabDistance(a, b, vision)`, `separations`, `worstSeparation`, `VISIONS` and `SEPARATION_FLOOR` in an app's own cue-color tests rather than copying the matrices | DR-031 §4, plan 031 |

The 2D wobble engine lives in [`../icons/src/wobble.ts`](../icons/src/wobble.ts),
because the icons came first. The 3D engine is `wobble3d.ts` here (v6.21.0):
Modeler drew Sketching with it alone, and Simulator needed the same strokes.

## The set, not the renderer

`displayStyles.ts` is the §19 table as data. It says what each style shows
(monochrome ink or the mark's own color, paper faces or authored color,
which pen set, whether the grid shows) and names the token for every color,
so the values stay §19's and follow the theme. It does not say how to draw
any of it: Modeler maps it onto lighting, faces and AO, Drafter onto field,
ink and pens, Simulator onto its bodies and world. An app keeps its own style
type, its own persistence, its own §9.2 migrations and its own app-local
presets (§9.3), listed after the four. A consumer that lets the user tune a
style copies one first; the four are frozen.

[`../web/test/displayStyles.test.ts`](../web/test/displayStyles.test.ts)
checks the set against §4's table and the §10 items it can answer alone, and
that every token it names is defined in `tokens/commonplace.css`.

## The law, and the material beside it

Both editors draw their marks through three-stdlib's fat lines: Modeler
directly, and Drafter through drei's `<Line>`, which is `Line2` /
`LineSegments2` underneath. A stock `LineMaterial` has one width per
material, so widened line ends need a material with a width per segment end.
That material is `perVertexWidthLine.ts`, graduated from Modeler. The law
decides the widths, and the material draws them.

*(Correction, 2026-09-25. The first version of this README said Drafter
strokes its marks in Canvas 2D, so only the law could be shared. That was
wrong. Canvas 2D draws only Drafter's text, hatch, dimensions and leaders.
DR-025 §2.7 records the correction.)*

## Bindings

The one thing §6 lets each editor decide is what "6 pen widths" measures
against. Both answers are here, named, so neither editor re-derives the
arithmetic:

- `paperRampLength(penWidth, markLength)` is **Drafter**'s. Pen and mark are
  both paper measures, so the ramp is exactly 6 pen widths.
- `nominalPitchRampLength(penWidthPx, markLength)` is **Modeler**'s. The
  viewport has no paper, so the ramp is a fraction of the mark,
  `min(0.30, 6 × px / 96)`, which is exact when the mark spans one nominal
  screen inch.

Either ramp length goes to `emphasisMultiplierAt(d, markLength, ramp)`, for
one point, or to `emphasizePolyline(points, ramp)`, which gives back the
subdivided points and a width multiplier for each. Points are plain
`number[]`, in 2D or 3D, and no renderer's vector type is used.

## Tests

[`../web/test/accessibility.test.ts`](../web/test/accessibility.test.ts)
holds every pair of functional color tokens to the OKLab floor under normal,
protan, deutan and tritan simulation with `cvd.ts`, in both themes, and
checks the simulation against DR-031 §1's table.

[`../web/test/vertexEmphasis.test.ts`](../web/test/vertexEmphasis.test.ts)
checks the §10 item 6 invariants: the bounds, the 30% cap and determinism. It
also checks both bindings against the numbers each editor ships today, so
adopting this module changes nothing on screen.
