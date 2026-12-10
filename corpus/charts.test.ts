/**
 * Phase 2: developable charts (`src/core/charts.ts`) against the baseline
 * (corpus/out/baseline.json from `npm run corpus:sweep`): how many charts
 * each model needs when every chart lies within GAP mm of one plane,
 * cylinder or cone. Writes corpus/out/charts.md and charts.json.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { developableCharts } from '../src/core/charts';
import { developChart } from '../src/core/develop';
import { topology } from '../src/core/mesh';
import { mergeSmall, sharpRegions } from '../src/core/regions';
import { DEFAULTS } from '../src/core/pipeline';
import { CASES, here, scaled } from './cases';

const GAP = Number(process.env.CORPUS_GAP ?? 4);
const outDir = path.join(here, 'out');
mkdirSync(outDir, { recursive: true });
const baseFile = path.join(outDir, 'baseline.json');
const baseline: Record<string, number | null> = {};
if (existsSync(baseFile)) for (const l of JSON.parse(readFileSync(baseFile, 'utf8')).lines) baseline[l.model] = l.hit ? l.hit.parts : null;

interface Row { model: string; triangles: number; charts: number; pieces?: number; seamed?: number; devMs?: number; kinds: string; maxGap: number; small: number; ms: number }
const rows: Row[] = [];

describe.each(CASES)('$name', (c) => {
    it(`charts within ${GAP} mm`, () => {
        const mesh = scaled(c);
        const t0 = performance.now();
        const top = topology(mesh);
        const sharp = mergeSmall(top, sharpRegions(top, DEFAULTS.sharpDeg), 0.004);
        const charts = developableCharts(top, sharp, { gap: GAP });
        const ms = Math.round(performance.now() - t0);
        const kinds: Record<string, number> = {};
        for (const f of charts.fits) kinds[f.surface.kind] = (kinds[f.surface.kind] ?? 0) + 1;
        let total = 0;
        const area = new Float64Array(charts.count);
        for (let t = 0; t < top.nT; t++) { area[charts.of[t]] += top.area[t]; total += top.area[t]; }
        // Phase 3: lay each chart flat on its surface, split where it would overlap.
        const t1 = performance.now();
        const by: number[][] = Array.from({ length: charts.count }, () => []);
        for (let t = 0; t < top.nT; t++) by[charts.of[t]].push(t);
        let pieces = 0, seamed = 0;
        for (let k = 0; k < charts.count; k++) {
            for (const p of developChart(top, by[k], charts.fits[k].surface)) { pieces++; if (p.seams.length) seamed++; }
        }
        const devMs = Math.round(performance.now() - t1);
        rows.push({
            model: c.name, triangles: top.nT, charts: charts.count, pieces, seamed, devMs,
            kinds: Object.entries(kinds).map(([k, n]) => `${n} ${k}`).join(', '),
            maxGap: Math.max(0, ...charts.fits.map((f) => f.gap)), small: [...area].filter((a) => a < 0.002 * total).length, ms,
        });
        for (const f of charts.fits) expect(Number.isFinite(f.gap)).toBe(true);
    }, 900_000);
});

afterAll(() => {
    const file = path.join(outDir, 'charts.json');
    const before: Row[] = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).rows : [];
    const merged = [...before.filter((b) => !rows.some((r) => r.model === b.model)), ...rows].sort((a, b) => a.model.localeCompare(b.model));
    writeFileSync(file, JSON.stringify({ gapMm: GAP, rows: merged }, null, 1));
    const md = [
        `# Developable charts at ${GAP} mm`, '', 'Charts each within the gap of one plane, cylinder or cone, against the fewest parts today\'s pipeline needs for the same gap (baseline).', '',
        'Pieces: the charts laid flat on their surfaces, each split until it does not overlap itself (phase 3). Seamed: pieces that wrap and glue to themselves.', '',
        '| Model | Tris | Baseline parts | Charts | Pieces | Ratio (pieces) | Seamed | Kinds | Largest gap | Charts under 0.2% area | ms |',
        '|---|--:|--:|--:|--:|--:|--:|---|--:|--:|--:|',
        ...merged.map((r) => { const b = baseline[r.model]; const n = r.pieces ?? r.charts; return `| ${r.model} | ${r.triangles} | ${b ?? '–'} | ${r.charts} | ${r.pieces ?? '–'} | ${b ? (b / n).toFixed(2) + '×' : ''} | ${r.seamed ?? '–'} | ${r.kinds} | ${r.maxGap.toFixed(2)} | ${r.small} | ${r.ms + (r.devMs ?? 0)} |`; }),
    ];
    writeFileSync(path.join(outDir, 'charts.md'), md.join('\n') + '\n');
});
