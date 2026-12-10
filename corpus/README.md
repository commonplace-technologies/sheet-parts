# Model corpus

A batch run of the pipeline over made shapes with known answers and classic test meshes.

```sh
npm run corpus:fetch   # download the models into corpus/models/ (not committed)
npm run corpus         # run all; writes corpus/out/report.md, report.csv and sheets/*.svg
```

Each model is scaled to 200 mm on its longest side and run at *Parts* Auto and 24.
A run fails only on what is always a bug: a throw, a gap that is not a number, or a
flat part that overlaps itself without being flagged. Everything else is reported.
Set `CORPUS_DIR` to run another folder of OBJ or STL files.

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
