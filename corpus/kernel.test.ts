/**
 * Fitted parts through the kernel: each part (`src/core/fitted.ts`) read
 * as one exact kernel face and laid flat by `unfold`, against sheet-parts'
 * own development of it. Writes corpus/out/kernel*.md.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { fittedParts } from '../src/core/fitted';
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
    it('lays each fitted part flat in the kernel', async () => {
        const top = topology(scaled(c));
        const sharp = mergeSmall(top, sharpRegions(top, DEFAULTS.sharpDeg), 0.004);
        const f = fittedParts(top, sharp, { gap: GAP, detail: 0.0032 * 300, flapDepth: 8 });
        const reasons: Record<string, number> = {};
        let built = 0, exact = 0, worst = 0;
        const t0 = performance.now();
        for (const part of f.parts) {
            if (part.holes.length) { const key = 'it has a hole (inner loops are not built yet)'; reasons[key] = (reasons[key] ?? 0) + 1; continue; }
            const r = await kernelPiece(part.outline.points.map((q) => q.p), part.flat, part.surface, 0.001);
            if (!r.ok) { const key = r.reason.slice(0, 100); reasons[key] = (reasons[key] ?? 0) + 1; continue; }
            built++; if (r.piece.exact) exact++;
            const own = loopArea(part.flat);
            worst = Math.max(worst, Math.abs(r.piece.loops.reduce((t, l) => t + loopArea(l), 0) / own - 1));
        }
        const ms = Math.round(performance.now() - t0);
        lines.push(`| ${c.name} | ${f.parts.length} | ${built} | ${exact} | ${(100 * worst).toFixed(2)}% | ${ms} | ${Object.entries(reasons).map(([r, n]) => `${n}× ${r}`).join('; ')} |`);
        expect(exact).toBe(built);
    }, 1_800_000);
});

afterAll(() => {
    writeFileSync(path.join(outDir, `kernel${process.env.CORPUS_ONLY ? '-' + process.env.CORPUS_ONLY.replace(/,/g, '_') : ''}.md`), [
        `# Fitted parts laid flat by the kernel at ${GAP} mm`, '',
        'Built: parts the kernel read as one exact face and unfolded. Area: the largest difference between the kernel\'s flat outline and sheet-parts\' own.', '',
        '| Model | Parts | Built | Exact | Largest area difference | ms | Not built |', '|---|--:|--:|--:|--:|--:|---|', ...lines,
    ].join('\n') + '\n');
});
