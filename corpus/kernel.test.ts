/**
 * The page's parts through the kernel: every drawn fitted part (left-off
 * parts excluded, nets piece by piece, holes as inner loops) built as
 * exact kernel faces and laid flat by `unfold`, as the page does it
 * (`src/core/kernelParts.ts`). Writes corpus/out/kernel*.md.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { kernelParts } from '../src/core/kernelParts';
import { DEFAULTS, run } from '../src/core/pipeline';
import { CASES, here, scaled } from './cases';

const GAP = Number(process.env.CORPUS_GAP ?? 4);
const outDir = path.join(here, 'out');
mkdirSync(outDir, { recursive: true });
const loopArea = (l: [number, number][]): number => { let a = 0; for (let i = 0; i < l.length; i++) { const p = l[i], q = l[(i + 1) % l.length]; a += p[0] * q[1] - q[0] * p[1]; } return Math.abs(a / 2); };
const lines: string[] = [];
let allParts = 0, allBuilt = 0;

describe.each(CASES)('$name', (c) => {
    it('builds each drawn part as exact kernel faces', async () => {
        const r = run(scaled(c), { ...DEFAULTS, method: 'fitted', fitGap: GAP });
        const t0 = performance.now();
        const k = await kernelParts(r.parts, r.top);
        const ms = Math.round(performance.now() - t0);
        const reasons: Record<string, number> = {};
        let parts = 0, built = 0, exact = 0, worst = 0;
        r.parts.forEach((q, i) => {
            const x = k[i];
            if (!x) return;
            parts++;
            if (x.reason) { const key = x.reason.slice(0, 100); reasons[key] = (reasons[key] ?? 0) + 1; return; }
            built++; if (x.exact) exact++;
            if (!q.members && q.flat) worst = Math.max(worst, Math.abs(x.area / (loopArea(q.flat) - (q.holes ?? []).reduce((t, h) => t + loopArea(h), 0)) - 1));
        });
        allParts += parts; allBuilt += built;
        lines.push(`| ${c.name} | ${parts} | ${built} | ${exact} | ${(100 * worst).toFixed(2)}% | ${ms} | ${Object.entries(reasons).map(([r2, n]) => `${n}× ${r2}`).join('; ')} |`);
        expect(exact).toBe(built);
    }, 1_800_000);
});

afterAll(() => {
    writeFileSync(path.join(outDir, `kernel${process.env.CORPUS_ONLY ? '-' + process.env.CORPUS_ONLY.replace(/,/g, '_') : ''}.md`), [
        `# The page's parts built by the kernel at ${GAP} mm`, '',
        `${allBuilt} of ${allParts} drawn parts built as exact kernel faces. Area: the largest difference between the kernel's flat outline and sheet-parts' own (single-piece parts).`, '',
        '| Model | Parts | Built | Exact | Largest area difference | ms | Not built |', '|---|--:|--:|--:|--:|--:|---|', ...lines,
    ].join('\n') + '\n');
});
