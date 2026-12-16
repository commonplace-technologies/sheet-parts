/**
 * Chart fits in this thread against a pool of workers, per corpus model at a
 * 4 mm gap: each run's time and its chart-fitting time, and whether the parts
 * came out the same (every cut outline, to the bit). Writes
 * corpus/out/speed.md and speed.json. Run by `npm run corpus:speed`, which
 * bundles this file and corpus/speedWorker.ts first (into corpus/*.bundle.mjs, so paths stay relative to corpus/) (worker threads load
 * plain JavaScript). `SPEED_WORKERS` sets the pool's size (default: one per
 * core but this one); `CORPUS_ONLY` as in the other suites.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { ChartPool } from '../src/core/chartPool';
import { drive } from '../src/core/charts';
import { DEFAULTS, runSteps, type Result } from '../src/core/pipeline';
import { CASES, here, scaled } from './cases';

const size = Number(process.env.SPEED_WORKERS ?? availableParallelism() - 1);
const workerFile = path.join(here, 'speedWorker.bundle.mjs');
const params = { ...DEFAULTS, method: 'fitted' as const, fitGap: 4, fitKernel: true };

/** A run's time, its chart-fitting stage's, and its parts' cut outlines. */
async function timed(go: (onStage: (stage: string) => void) => Promise<Result>): Promise<{ ms: number; chartsMs: number; parts: number; cuts: string }> {
    const t0 = performance.now();
    let chartsAt = 0, chartsMs = 0, last = '';
    const r = await go((stage) => {
        if (stage === last) return;
        if (last === 'Fitting developable charts') chartsMs = performance.now() - chartsAt;
        if (stage === 'Fitting developable charts') chartsAt = performance.now();
        last = stage;
    });
    return { ms: performance.now() - t0, chartsMs, parts: r.drawn.length, cuts: JSON.stringify(r.drawn.map((d) => d.cut)) };
}

const pool = new ChartPool(() => {
    const w = new Worker(workerFile);
    return { post: (m) => w.postMessage(m), listen: (on) => void w.on('message', on), terminate: () => void w.terminate() };
}, size);
const lines: { model: string; parts: number; serialMs: number; poolMs: number; serialChartsMs: number; poolChartsMs: number; same: boolean }[] = [];
for (const c of CASES) {
    const mesh = scaled(c);
    const one = await timed(async (on) => drive(runSteps(mesh, params, undefined, (p) => on(p.stage))));
    const many = await timed((on) => pool.drive(runSteps(mesh, params, undefined, (p) => on(p.stage))));
    const line = { model: c.name, parts: one.parts, serialMs: Math.round(one.ms), poolMs: Math.round(many.ms), serialChartsMs: Math.round(one.chartsMs), poolChartsMs: Math.round(many.chartsMs), same: one.cuts === many.cuts };
    lines.push(line);
    console.log(JSON.stringify(line));
}
pool.terminate();
const sum = (k: 'serialMs' | 'poolMs' | 'serialChartsMs' | 'poolChartsMs'): number => lines.reduce((s, l) => s + l[k], 0);
const s = (ms: number): string => (ms / 1000).toFixed(1);
const md = [
    `# Chart fits: this thread against ${size} workers (+ this thread)`, '',
    `${availableParallelism()} cores, gap 4 mm on 200 mm, fitted with the kernel. Parts the same: ${lines.filter((l) => l.same).length} of ${lines.length}.`, '',
    '| Model | Parts | Run, s | Run with pool, s | Charts, s | Charts with pool, s | Same parts |', '|---|---:|---:|---:|---:|---:|---|',
    ...lines.map((l) => `| ${l.model} | ${l.parts} | ${s(l.serialMs)} | ${s(l.poolMs)} | ${s(l.serialChartsMs)} | ${s(l.poolChartsMs)} | ${l.same ? 'yes' : '**no**'} |`),
    `| **all** | ${lines.reduce((t, l) => t + l.parts, 0)} | ${s(sum('serialMs'))} | ${s(sum('poolMs'))} | ${s(sum('serialChartsMs'))} | ${s(sum('poolChartsMs'))} | |`, '',
];
mkdirSync(path.join(here, 'out'), { recursive: true });
writeFileSync(path.join(here, 'out', 'speed.md'), md.join('\n'));
writeFileSync(path.join(here, 'out', 'speed.json'), JSON.stringify({ size, cores: availableParallelism(), lines }, null, 1));
