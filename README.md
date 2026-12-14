# Sheet Parts

Turns a triangle mesh into flat parts you can cut from sheet stock and bend
back into the shape. Open an OBJ or STL file (or pick a sample; set *Up* to Y for
Y-up files such as most scans, and *Units* to what one unit in the file
is), set its size by typing any one side (the others follow), and the page
splits the model into regions, finds a bendable sheet that spans each
region's outline, lays each sheet flat, adds glue flaps, packs the parts onto
sheets, and writes a DXF file for a cutter.

```sh
npm ci
npm run dev     # http://localhost:3320
npm test        # the core's tests
npm run build   # type check, then a static build in dist/
```

Every push to `main` runs the tests, builds, and deploys `dist/` to GitHub
Pages (`.github/workflows/pages.yml`). The build uses a relative base, so it
works at any path. One-time setup: Settings → Pages → Source: GitHub Actions.

The method follows Paul Haeberli's Lamina (2004) and his US patent
6,819,966, which has expired. Nothing from that program is used here: the
code is written from the published description and the papers below. The
name shown on the page comes from one place, `src/core/method.ts`.

## How it works

1. **Regions.** The model is split at edges sharper than the *Split at edges*
   angle by a flood fill over the triangles. Regions too small to cut are
   merged into the neighbor they share the longest border with. If you ask
   for more parts than the sharp edges give, the least flat region is split in
   two by Variational Shape Approximation (Cohen-Steiner, Alliez and Desbrun,
   2004), again until the count is reached.
2. **Outlines.** Each region's border is traced from its half-edges. A region
   with a handle, or with more than one border loop, is cut open along a
   shortest path found with Dijkstra's algorithm. Each border run between two
   corners is thinned with Ramer–Douglas–Peucker simplification, and both
   parts on a seam keep the same points, so their edges match.
3. **Spanning sheet.** The outline is spanned by the triangulation with no
   inside vertices that has the least cost, found with the dynamic program
   for optimal polygon triangulation (Klincsek, 1980) extended to polygons in
   space (Barequet and Sharir, 1995). The cost adds how far each triangle
   leans from the model's normals (fit) to how sharply neighboring triangles
   bend (bend). *Flex* sets the balance: a stiff sheet bends least, a flexible
   one follows the model closest. A triangulation with no inside vertices is
   always developable, so the result lies flat exactly.
4. **Flat part.** The triangles are laid flat in breadth-first order across
   the triangulation, placing each new corner by intersecting two circles, so
   every edge keeps its length. Bends become score lines: valley or mountain
   by the sign of the bend.
5. **Fit check.** The gap column is the largest distance from the model's
   vertices to the spanning sheet (closest point on a triangle, after
   Ericson, 2004). A part whose flat outline crosses itself is split again
   when *Split parts that will not lie flat* is on.
6. **Joins and sheets.** Seams get trapezoid glue flaps on one side,
   alternating by seam. Parts are turned to their smallest bounding box with
   rotating calipers over the convex hull (Andrew's monotone chain), then
   packed onto sheets in shelves.
7. **Fitted parts, cut from the kernel's flat.** With the fitted method each
   part is built as exact Commonplace kernel faces as the pipeline runs
   (`src/core/kernelBridge.ts`, `src/core/kernelParts.ts`): a trimmed-rail
   face on its cylinder or cone, a planar face on its plane; a folded net
   piece by piece, a part past a third of a turn as strips, a cone cap with
   its slit run to the apex. The kernel's `unfold` lays each face flat, and
   every corner of the part's outline and holes is cut where the kernel puts
   it, each face moved rigidly onto where Sheet Parts laid the part.
8. **Sheet files, written by the kernel.** Each sheet is a Commonplace
   kernel page (`src/core/sheetPages.ts`): *Export DXF* is written by
   kernel-dxf (`paperPageDxf`, `writeDxf`; AutoCAD 2000, millimeters),
   *Export SVG* by `paperPageSVG`, *Sheets (PDF)* by `paperPagesPDF`.
   Layers: `cut`, `score` (flap bases), `valley`, `mountain`, `guide` (the
   sheet), `text` (part numbers) and `seam`. Every glued edge is numbered,
   set along the edge just inside the part, and the edge it glues to on the
   other part carries the same number. A run of edges that glue to one run
   of another part shares one number; inside a folded net a number never
   wraps a corner.

9. **Assembly book.** *Assembly book (PDF)* writes the pages a builder
   follows (`src/core/book.ts`): a cover with the totals and the model
   drawn with its part numbers, six views, one step per part in gluing
   order (built so far in gray, the new part in its color, and the seam
   numbers that join it), and a map of each sheet. Gluing order starts at
   the largest part and adds the part sharing the most glued length with
   what is built. The Commonplace kernel draws the views (`viewDrawing`,
   `src/core/bookViews.ts`): each fitted part as the exact kernel faces it
   is cut as, hidden lines and surfaces removed in object space, curved
   silhouettes as their rulings; a part the kernel does not build goes in
   as its triangles with soft edges between them. The kernel's page writer
   (`paperPagesPDF`)
   writes the pages, in a worker so the page stays live.

10. **Material and totals.** *Material* picks what the parts are cut from
   (`src/core/materials.ts`, the Commonplace kernel's `MaterialSpec`, each
   checked by its `readMaterialLibrary`): it sets the sheet, keeps parts two kerfs apart, and
   flags any fitted part that bends tighter than the material takes (the
   stricter of its along- and across-grain radii, since packing turns
   parts; a cone's radius is read where it is tightest). The aluminum and
   plywood entries come from the kernel's starter libraries; the card, chipboard and polypropylene
   radii are starting values to check with a test strip. Above the parts
   table: sheets, the share of stock the parts use, and the length to cut,
   score, fold and glue (`src/core/totals.ts`); the book's cover repeats
   them.

10. **Mirror (fitted parts, off by default).** *Mirror pairs* finds the plane the
   model is most nearly mirror symmetric about (`src/core/symmetry.ts`:
   candidate planes through the centre refined by iterated closest points)
   and, if the model differs from its mirror image by at most 1 mm (95th
   percentile), segments, fits and lays flat one half, then mirrors it: parts
   come in mirror pairs, each pair cut from one pattern turned over, with
   flaps on mirrored sides. A part on the plane may fold onto its twin there,
   making one part that is its own mirror image. A seam left on the plane
   between twins gets no flap: a glue strip (a sheet item numbered with the
   seam, scored down the middle) goes under it, so the twins stay alike.
   `npm run corpus:mirror` measures parts, distinct patterns
   (`src/core/patterns.ts`) and time with and without it.

The steps are in `src/core/`; the page draws them with the house's 3D View
(`vendor/design-system/view3d/`, through `src/view/view.ts`), in the house
style vendored verbatim in `vendor/design-system/`. `src/core/sheetParts.test.ts` checks the dynamic program against
brute force, that unfolding keeps lengths, that a box gives six exact
rectangles, that a tube lies flat with no gap, and that both sides of every
seam have the same length.

## Sample models

The *Sample* menu starts with shapes made in `src/core/samples.ts`: a
twisted box, an egg, a free-form shell (a lobed, twisted closed form in the
spirit of the bent-sheet sculptures made with Lamina), a lampshade (an open
cone cut short, which lies flat as one ring segment), an open tube and a box.
It also includes two classic test models, loaded from `src/models/` and scaled to 200 mm: the
Utah teapot (Martin Newell, 1975) and the Stanford bunny (Stanford 3D Scanning Repository, Greg Turk and
Marc Levoy, 1994). Both copies come from
[alecjacobson/common-3d-test-models](https://github.com/alecjacobson/common-3d-test-models).

## Not yet

Material thickness insets, joins other than glue flaps, and cut lines drawn
by hand on the model.

## References

- E. Klincsek, "Minimal triangulations of polygonal domains," *Annals of
  Discrete Mathematics* 9, 1980.
- G. Barequet and M. Sharir, "Filling gaps in the boundary of a polyhedron,"
  *Computer Aided Geometric Design* 12(2), 1995.
- D. Cohen-Steiner, P. Alliez and M. Desbrun, "Variational shape
  approximation," *ACM SIGGRAPH* 2004.
- P. Haeberli, US patent 6,819,966 B1, granted 2004.
