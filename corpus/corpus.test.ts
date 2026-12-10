/**
 * The model corpus: every made shape (corpus/shapes.ts) and every OBJ or STL in
 * corpus/models/ (`npm run corpus:fetch`), each scaled so its longest side is
 * 200 mm and run at Auto and at 24 parts. Fails only on what is always a bug
 * (a throw, a gap that is not a number, a flat part that crosses itself
 * without saying so); the rest goes to corpus/out/report.csv and report.md,
 * with each run's first sheet as SVG.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { sheetSvg } from '../src/core/export';
import { bounds, type TriMesh } from '../src/core/mesh';
import { readMeshFile } from '../src/core/obj';
import { DEFAULTS, run, scaleMesh } from '../src/core/pipeline';
import { SHAPES } from './shapes';

const here = path.dirname(new URL(import.meta.url).pathname);
const modelsDir = process.env.CORPUS_DIR ?? path.join(here, 'models');
const outDir = path.join(here, 'out');
mkdirSync(path.join(outDir, 'sheets'), { recursive: true });

const SIZE = 200;
const RUNS = [{ label: 'auto', parts: 0 }, { label: '24', parts: 24 }];

const files = existsSync(modelsDir) ? readdirSync(modelsDir).filter((f) => /\.(obj|stl)$/i.test(f)).sort() : [];
const cases: { name: string; kind: string; load: () => TriMesh }[] = [
    ...SHAPES.map((s) => ({ name: s.name, kind: `made: ${s.note}`, load: s.make })),
    ...files.map((f) => ({ name: f.replace(/\.[^.]+$/, ''), kind: 'file', load: () => { const b = readFileSync(path.join(modelsDir, f)); return readMeshFile(f, b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); } })),
];

interface Row {
    model: string; kind: string; run: string; triangles: number; open: number; flipped: number; nonManifold: number;
    regions: number; parts: number; failed: number; reasons: string; largestGapMm: number; medianGapMm: number;
    sheets: number; ms: number;
}
const rows: Row[] = [];

describe.each(cases)('$name', ({ name, kind, load }) => {
    const raw = load();
    const longest = Math.max(...bounds(raw).size);
    const mesh = scaleMesh(raw, SIZE / longest);
    it.each(RUNS)('runs at $label parts', ({ label, parts }) => {
        const r = run(mesh, { ...DEFAULTS, targetParts: parts });
        const failed = r.parts.filter((q) => q.problem);
        const gaps = r.parts.filter((q) => q.flat).map((q) => q.deviation).sort((a, b) => a - b);
        rows.push({
            model: name, kind, run: label, triangles: r.top.nT, open: r.top.open, flipped: r.top.flipped, nonManifold: r.top.nonManifold.length,
            regions: r.regions.count, parts: r.drawn.length, failed: failed.length,
            reasons: [...new Set(failed.map((q) => q.problem))].join(' / '),
            largestGapMm: gaps.length ? gaps[gaps.length - 1] : 0, medianGapMm: gaps.length ? gaps[gaps.length >> 1] : 0,
            sheets: r.sheets.count, ms: Math.round(r.timeMs),
        });
        if (r.sheets.count) writeFileSync(path.join(outDir, 'sheets', `${name}-${label}.svg`), sheetSvg(r.drawn, r.sheets, 0, true));
        for (const q of r.parts) {
            expect(Number.isFinite(q.deviation), `part ${q.region} gap`).toBe(true);
            if (q.flat && q.crossings > 0) expect(q.problem, `part ${q.region} overlaps itself unflagged`).toBeTruthy();
        }
    }, 600_000);
});

afterAll(() => {
    const cols = Object.keys(rows[0] ?? {}) as (keyof Row)[];
    const cell = (v: unknown): string => (typeof v === 'number' && !Number.isInteger(v) ? v.toFixed(2) : String(v));
    const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => { const s = cell(r[c]); return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(','))];
    writeFileSync(path.join(outDir, 'report.csv'), csv.join('\n') + '\n');
    const md = [
        `# Corpus report`, '', `Each model scaled to ${SIZE} mm on its longest side. Gaps in mm.`, '',
        '| Model | Run | Tris | Open / flipped / non-manifold | Parts | Failed | Largest gap | Median gap | Sheets | ms | Failures |',
        '|---|---|--:|---|--:|--:|--:|--:|--:|--:|---|',
        ...rows.map((r) => `| ${r.model} | ${r.run} | ${r.triangles} | ${r.open} / ${r.flipped} / ${r.nonManifold} | ${r.parts} | ${r.failed} | ${cell(r.largestGapMm)} | ${cell(r.medianGapMm)} | ${r.sheets} | ${r.ms} | ${r.reasons} |`),
    ];
    writeFileSync(path.join(outDir, 'report.md'), md.join('\n') + '\n');
});
