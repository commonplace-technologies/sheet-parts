/**
 * Before and after, per corpus model at a 4 mm gap: today's pipeline at the
 * fewest parts it needs for that gap (corpus/out/baseline.json, from the sweep)
 * against fitted parts. Writes corpus/out/compare/: each run's numbers
 * (<model>-<method>.json), its parts on the model (mesh.bin, .col.bin,
 * .edge.bin, for corpus/render.mjs), and its sheets as SVG.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'vitest';
import { sheetSvg } from '../src/core/export';
import { DEFAULTS, run, type Result } from '../src/core/pipeline';
import { KERNEL_FIT } from '../src/core/developable';
import { CASES, here, scaled } from './cases';

// `KERNEL_FIT=1` fits with the kernel's fitter (kernel-stl `fitSurface`) instead of ours.
KERNEL_FIT.on = process.env.KERNEL_FIT === '1';

const GAP = 4;
const outDir = path.join(here, 'out', 'compare');
mkdirSync(outDir, { recursive: true });
const baseline: { model: string; hit: { asked: number } | null; best: { asked: number } | null }[] =
    existsSync(path.join(here, 'out', 'baseline.json')) ? JSON.parse(readFileSync(path.join(here, 'out', 'baseline.json'), 'utf8')).lines : [];

const CAT = ['#1d69a8', '#945e00', '#4c0000', '#4e0373', '#652717', '#863b09', '#92834e', '#1b90a5'];
/** The app's part fills: each house color mixed 45% with paper. */
const FILL = CAT.map((h) => {
    const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    return '#' + c.map((x) => Math.round(0.45 * x + 0.55 * 255).toString(16).padStart(2, '0')).join('');
});
const STYLE = `<style>svg{--sp-cut:#1a1a1a;--sp-score:#1f5fbf;--sp-valley:#0d604a;--sp-mountain:#b5450c;--sp-sheet:#999;--sp-paper:#fff;${FILL.map((c, i) => `--sp-part-${i + 1}:${c};`).join('')}}</style>`;

const TINY = /too small/;

describe.each(CASES)('$name', (c) => {
    const mesh = scaled(c);
    const b = baseline.find((l) => l.model === c.name);
    const asked = b?.hit?.asked ?? b?.best?.asked ?? 0;
    const runs = [
        { method: 'lamina' as const, params: { ...DEFAULTS, method: 'lamina' as const, targetParts: asked } },
        { method: 'fitted' as const, params: { ...DEFAULTS, method: 'fitted' as const, fitGap: GAP } },
    ];
    // `CORPUS_METHODS=fitted` reruns one method only.
    const only = process.env.CORPUS_METHODS?.split(',');
    it.each(runs.filter((x) => !only || only.includes(x.method)))('$method', ({ method, params }) => {
        if (method === 'lamina' || !existsSync(path.join(outDir, `${c.name}.mesh.bin`))) {
            const buf = Buffer.alloc(8 + mesh.pos.length * 4 + mesh.tri.length * 4);
            buf.writeUInt32LE(mesh.pos.length / 3, 0); buf.writeUInt32LE(mesh.tri.length / 3, 4);
            mesh.pos.forEach((x, i) => buf.writeFloatLE(x, 8 + 4 * i));
            mesh.tri.forEach((v, i) => buf.writeUInt32LE(v, 8 + 4 * mesh.pos.length + 4 * i));
            writeFileSync(path.join(outDir, `${c.name}.mesh.bin`), buf);
        }
        const r: Result = run(mesh, params);
        const flat = r.parts.filter((q) => q.flat);
        const gaps = flat.map((q) => q.deviation).sort((a, b2) => a - b2);
        const stats = {
            model: c.name, method, triangles: r.top.nT, asked: method === 'lamina' ? asked : null,
            parts: r.drawn.length, pieces: r.parts.reduce((n, q) => n + (q.pieces ?? 1), 0), slivers: r.parts.filter((q) => q.problem && TINY.test(q.problem)).length, leftOff: r.parts.filter((q) => q.leftOff).length,
            failed: r.parts.filter((q) => q.problem && !TINY.test(q.problem)).length,
            problems: [...new Set(r.parts.filter((q) => q.problem && !TINY.test(q.problem)).map((q) => q.problem))],
            largestGap: gaps.at(-1) ?? 0, medianGap: gaps[gaps.length >> 1] ?? 0,
            sheets: r.sheets.count, ms: Math.round(r.timeMs),
            cutLength: Math.round(r.drawn.reduce((s, d) => s + d.cut.reduce((t, p, i) => { const q = d.cut[(i + 1) % d.cut.length]; return t + Math.hypot(q[0] - p[0], q[1] - p[1]); }, 0), 0)),
        };
        writeFileSync(path.join(outDir, `${c.name}-${method}.json`), JSON.stringify(stats));
        // Each triangle's color (255: no part), and the edges between parts, on the mesh the parts were cut from.
        // Fitted parts split triangles along straightened seams, so they are drawn on their own mesh.
        const tm = r.top.mesh;
        const tbuf = Buffer.alloc(8 + tm.pos.length * 4 + tm.tri.length * 4);
        tbuf.writeUInt32LE(tm.pos.length / 3, 0); tbuf.writeUInt32LE(tm.tri.length / 3, 4);
        tm.pos.forEach((x, i) => tbuf.writeFloatLE(x, 8 + 4 * i));
        tm.tri.forEach((v, i) => tbuf.writeUInt32LE(v, 8 + 4 * tm.pos.length + 4 * i));
        writeFileSync(path.join(outDir, `${c.name}-${method}.top.bin`), tbuf);
        const col = new Uint8Array(r.top.nT);
        for (let t = 0; t < r.top.nT; t++) { const g = r.regions.of[t]; col[t] = g >= 0 ? r.regionColor[g] : 255; }
        writeFileSync(path.join(outDir, `${c.name}-${method}.col.bin`), col);
        const edges: number[] = [];
        const seen = new Map<string, number>();
        for (let t = 0; t < r.top.nT; t++) for (let k = 0; k < 3; k++) {
            const a = tm.tri[3 * t + k], b2 = tm.tri[3 * t + (k + 1) % 3];
            const key = a < b2 ? `${a},${b2}` : `${b2},${a}`;
            const o = seen.get(key);
            if (o === undefined) seen.set(key, t);
            else if (r.regions.of[o] !== r.regions.of[t]) edges.push(a, b2);
        }
        writeFileSync(path.join(outDir, `${c.name}-${method}.edge.bin`), Buffer.from(new Uint32Array(edges).buffer));
        for (const f of readdirSync(outDir)) if (f.startsWith(`${c.name}-${method}-sheet`)) rmSync(path.join(outDir, f));
        for (let s = 0; s < r.sheets.count; s++) {
            writeFileSync(path.join(outDir, `${c.name}-${method}-sheet${s + 1}.svg`), sheetSvg(r.drawn, r.sheets, s, false).replace(/<svg([^>]*)>/, `<svg$1>${STYLE}`));
        }
    }, 3_600_000);
});
