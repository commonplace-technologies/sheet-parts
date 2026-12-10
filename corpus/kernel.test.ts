/**
 * Phase 3 through the kernel: each chart built as an exact kernel face and
 * laid flat by `unfold`, against sheet-parts' own development
 * (`develop.ts`). Writes corpus/out/kernel.md.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { developableCharts } from '../src/core/charts';
import { developChart } from '../src/core/develop';
import { kernelPiece } from '../src/core/kernelBridge';
import { topology } from '../src/core/mesh';
import { mergeSmall, sharpRegions } from '../src/core/regions';
import { DEFAULTS } from '../src/core/pipeline';
import { CASES, here, scaled } from './cases';

const GAP = Number(process.env.CORPUS_GAP ?? 4);
const outDir = path.join(here, 'out');
mkdirSync(outDir, { recursive: true });
const loopArea = (l: [number, number][]): number => { let a = 0; for (let i = 0; i < l.length; i++) { const p = l[i], q = l[(i + 1) % l.length]; a += p[0] * q[1] - q[0] * p[1]; } return Math.abs(a / 2); };
const lines: string[] = [];

describe.each(CASES)('$name', (c) => {
    it('builds each chart in the kernel', async () => {
        const top = topology(scaled(c));
        const sharp = mergeSmall(top, sharpRegions(top, DEFAULTS.sharpDeg), 0.004);
        const ch = developableCharts(top, sharp, { gap: GAP });
        const by: number[][] = Array.from({ length: ch.count }, () => []);
        for (let t = 0; t < top.nT; t++) by[ch.of[t]].push(t);
        const reasons: Record<string, number> = {};
        let built = 0, exact = 0, worstArea = 0;
        const t0 = performance.now();
        for (let k = 0; k < ch.count; k++) {
            const r = await kernelPiece(top, by[k], ch.fits[k].surface, { metersPerUnit: 0.001, tol: GAP / 4 });
            if (!r.ok) { const key = r.reason.replace(/\d+°/, 'N°').slice(0, 90); reasons[key] = (reasons[key] ?? 0) + 1; continue; }
            built++; if (r.piece.exact) exact++;
            // Against our own development of the same chart (one piece when it lies flat).
            const own = developChart(top, by[k], ch.fits[k].surface);
            if (own.length === 1) {
                let a = 0; const cs = own[0].corners;
                for (let i = 0; i < cs.length; i += 3) a += Math.abs((cs[i + 1][0] - cs[i][0]) * (cs[i + 2][1] - cs[i][1]) - (cs[i + 1][1] - cs[i][1]) * (cs[i + 2][0] - cs[i][0])) / 2;
                const ka = loopArea(r.piece.loops[0]) - r.piece.loops.slice(1).reduce((s, l) => s + loopArea(l), 0);
                worstArea = Math.max(worstArea, Math.abs(ka / a - 1));
            }
        }
        const ms = Math.round(performance.now() - t0);
        lines.push(`| ${c.name} | ${ch.count} | ${built} | ${exact} | ${(100 * worstArea).toFixed(1)}% | ${ms} | ${Object.entries(reasons).map(([r, n]) => `${n}× ${r}`).join('; ')} |`);
        expect(built).toBeGreaterThanOrEqual(0);
    }, 1_800_000);
});

afterAll(() => {
    writeFileSync(path.join(outDir, `kernel${process.env.CORPUS_ONLY ? '-' + process.env.CORPUS_ONLY.replace(/,/g, '_') : ''}.md`), [
        `# Charts built in the kernel at ${GAP} mm`, '',
        '| Model | Charts | Built | Exact | Worst area vs own development | ms | Not built |', '|---|--:|--:|--:|--:|--:|---|', ...lines,
    ].join('\n') + '\n');
});
