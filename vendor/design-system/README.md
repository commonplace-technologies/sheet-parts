# Commonplace design system

The house style this page uses, copied unedited from the Commonplace design
system release named in `VERSION`, in the release's own layout:

- `tokens/commonplace.css`: the design tokens and base styles (colors, type,
  spacing, the light and dark themes).
- `web/src/house.css`: the component classes (buttons, segmented controls,
  the top nav, the status bar, floating islands) the chrome is built from.
  `web/src/embed.ts` tells 3D View whether the page is in a frame.
- `view3d/`: 3D View, the house's model view: the orbit camera, the house
  navigation and touch, the Technical display style, the grid, the lettered
  world axes, the ground scale bar and the orientation gizmo. `src/view/view.ts`
  hands it what the kernel worker drew.
- `navigation/` and `render/`: the navigation law and the display styles as
  data, which 3D View reads.
- `fonts/`: Commonplace Gothic, a modified version of Routed Gothic, under
  the SIL Open Font License 1.1 (`fonts/OFL.txt`).
- `VERSION`: the release these files come from.

Do not edit these files here: a change to the house style comes as a new copy
of a later release.
