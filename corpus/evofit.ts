/** Fit each EvoDevelop patch with our plane/cylinder/cone fitter (kernel on) and print its gap, mm. */
import * as fs from 'node:fs';
import { readMeshFile } from '../src/core/obj';
import { topology } from '../src/core/mesh';
import { chartFitter } from '../src/core/chartFit';
import { KERNEL_FIT, MINIMAX } from '../src/core/developable';
const [objPath, segPath] = process.argv.slice(2);
const b = fs.readFileSync(objPath);
const mesh = readMeshFile('m.obj', b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
const top = topology(mesh);
const seg = fs.readFileSync(segPath, 'utf8').trim().split(/\s+/).map(Number);
const by = new Map<number, number[]>();
seg.forEach((l, t) => { if (t < top.nT) { const a = by.get(l) ?? []; a.push(t); by.set(l, a); } });
const { fitChart } = chartFitter({ id: 1, top, gap: 1e9, maxSample: 1e9, misfacing: 1, kernelFit: true, minimax: true });
KERNEL_FIT.on = true; MINIMAX.on = true;
const gaps = [...by.values()].map((ts) => { const f = fitChart(ts); return { n: ts.length, gap: f.gap, kind: f.surface.kind }; });
gaps.sort((x, y) => y.gap - x.gap);
console.log(JSON.stringify({ patches: gaps.length, gaps: gaps.map((g) => `${g.kind[0]}${g.n}:${g.gap.toFixed(1)}`) }));
