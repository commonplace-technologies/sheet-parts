/**
 * The page's parts through the kernel: every drawn fitted part (left-off
 * parts excluded, nets piece by piece, holes as inner loops) built as
 * exact kernel faces and laid flat by `unfold`, as the page does it
 * (`src/core/kernelParts.ts`). Writes corpus/out/kernel*.md.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { kernelPart, kernelParts, kernelReady } from '../src/core/kernelParts';
import { DEFAULTS, run } from '../src/core/pipeline';
import { CASES, here, scaled } from './cases';

const GAP = Number(process.env.CORPUS_GAP ?? 4);
const outDir = path.join(here, 'out');
mkdirSync(outDir, { recursive: true });
const loopArea = (l: [number, number][]): number => { let a = 0; for (let i = 0; i < l.length; i++) { const p = l[i], q = l[(i + 1) % l.length]; a += p[0] * q[1] - q[0] * p[1]; } return Math.abs(a / 2); };
const lines: string[] = [];
let allParts = 0, allBuilt = 0, allCut = 0;

describe.each(CASES)('$name', (c) => {
    it('builds each drawn part as exact kernel faces', async () => {
        await kernelReady();
        const mesh = scaled(c);
        // As the page does it: the kernel builds each part as the pipeline runs, and the sheets are cut from its flat.
        const r = run(mesh, { ...DEFAULTS, method: 'fitted', fitGap: GAP }, kernelPart);
        const k = await kernelParts(r.parts, r.top);
        const ms = Math.round(k.reduce((t, x) => t + (x?.ms ?? 0), 0));
        // Sheet-parts' own flat, for the area and how far the kernel moved a corner.
        const own = run(mesh, { ...DEFAULTS, method: 'fitted', fitGap: GAP });
        const reasons: Record<string, number> = {};
        let parts = 0, built = 0, exact = 0, worst = 0, cut = 0, moved = 0;
        r.parts.forEach((q, i) => {
            const x = k[i];
            if (!x) return;
            parts++;
            if (x.reason) { const key = x.reason.slice(0, 100); reasons[key] = (reasons[key] ?? 0) + 1; return; }
            built++; if (x.exact) exact++;
            if (x.cut) { cut++; moved = Math.max(moved, x.moved ?? 0); } else { const key2 = `not cut: ${(x.notCut ?? 'a corner has no place').slice(0, 100)}`; reasons[key2] = (reasons[key2] ?? 0) + 1; }
            const o = own.parts[i];
            if (!q.members && o?.flat && o.region === q.region) worst = Math.max(worst, Math.abs(x.area / (loopArea(o.flat) - (o.holes ?? []).reduce((t, h) => t + loopArea(h), 0)) - 1));
        });
        allParts += parts; allBuilt += built; allCut += cut;
        lines.push(`| ${c.name} | ${parts} | ${built} | ${exact} | ${cut} | ${moved.toFixed(2)} | ${(100 * worst).toFixed(2)}% | ${ms} | ${Object.entries(reasons).map(([r2, n]) => `${n}× ${r2}`).join('; ')} |`);
        expect(exact).toBe(built);
        expect(cut).toBe(parts);
    }, 1_800_000);
});

afterAll(() => {
    writeFileSync(path.join(outDir, `kernel${process.env.CORPUS_ONLY ? '-' + process.env.CORPUS_ONLY.replace(/,/g, '_') : ''}.md`), [
        `# The page's parts built by the kernel at ${GAP} mm`, '',
        `${allBuilt} of ${allParts} drawn parts built as exact kernel faces; ${allCut} cut from the kernel's flat (every corner of the outline and holes as the kernel laid it). Moved: the farthest a corner moved from sheet-parts' own flat, mm. Area: the largest difference between the kernel's flat and sheet-parts' own (single-piece parts).`, '',
        '| Model | Parts | Built | Exact | Cut from kernel | Moved mm | Largest area difference | ms | Not built or not cut |', '|---|--:|--:|--:|--:|--:|--:|--:|---|', ...lines,
    ].join('\n') + '\n');
});
