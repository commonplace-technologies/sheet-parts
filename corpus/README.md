# Model corpus

A batch run of the pipeline over made shapes with known answers and classic test meshes.

```sh
npm run corpus:fetch   # download the models into corpus/models/ (not committed)
npm run corpus         # run all; writes corpus/out/report.md, report.csv and sheets/*.svg
```

Each model is scaled to 200 mm on its longest side and run at *Parts* Auto and 24.
A run fails only on what is always a bug: a throw, a gap that is not a number, or a
flat part that overlaps itself without being flagged. Everything else is reported.
Set `CORPUS_DIR` to run another folder of OBJ or STL files, and `CORPUS_ONLY=spot,cow` to run some of them.

Two more suites measure part counts at a fixed gap (`CORPUS_GAP`, default 4 mm):

```sh
npm run corpus:sweep   # today's pipeline: fewest parts with every gap ≤ 4 mm → out/baseline.md, baseline.json
npm run corpus:charts  # developable charts (src/core/charts.ts) at the same gap, against the baseline → out/charts.md
```

The sweep doubles *Parts* from 8, then bisects, within `CORPUS_BUDGET_S` seconds per model (default 240).

| Model | Source | Tests |
|---|---|---|
| cube, open-tube, cone | made (`shapes.ts`) | developable: no gap |
| torus | made | genus 1: handle splitting |
| mobius | made | one-sided |
| spot, cow | Keenan Crane; common-3d-test-models | clean genus-0 organic |
| stanford-bunny, armadillo, happy, xyzrgb_dragon | Stanford 3D Scanning Repository | scans: holes, thin parts, high genus, size |
| max-planck, igea, nefertiti, ogre | common-3d-test-models | head scans, open borders |
| fandisk, rocker-arm | common-3d-test-models | sharp creases; genus 1 |
| teapot, suzanne, beetle | common-3d-test-models | open and non-manifold input |

Models come from [alecjacobson/common-3d-test-models](https://github.com/alecjacobson/common-3d-test-models), which lists each one's original source and license.
