/** Experiment runner: one model per process. EXP env picks switches (read by src via globalThis). */
import * as fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { DEFAULTS, run } from '../src/core/pipeline';
import { CASES, scaled } from './cases';
(globalThis as any).__fs = fs;
const name = process.argv[2];
(globalThis as any).__milp = (json: string): string => {
    const f = `/home/claude/exp/dump/${name}-${Date.now()}.json`;
    fs.writeFileSync(f, json);
    return execFileSync('python3', ['/home/claude/exp/cover.py', f], { maxBuffer: 1e8 }).toString();
};
const c = CASES.find((x) => x.name === name)!;
const gap = Number(process.env.GAP ?? 2);
const t0 = performance.now();
const r = run(scaled(c), { ...DEFAULTS, method: 'fitted', fitGap: gap, fitKernel: true });
const fitted = r.parts as any[];
const pieces = fitted.filter((p) => !p.leftOff).reduce((s, p) => s + (p.pieces ?? 1), 0);
console.log(JSON.stringify({ model: name, parts: r.drawn.length, pieces, leftOff: fitted.filter((p) => p.leftOff).length, maxDev: Math.max(0, ...fitted.filter((p) => !p.leftOff).map((p) => p.deviation ?? 0)), s: +((performance.now() - t0) / 1000).toFixed(1), ...((globalThis as any).EXP_STATS ?? {}) }));
