/**
 * Baseline: the fewest parts today's pipeline needs for every part's gap to
 * be at most GAP mm, per corpus model, with no failed parts (slivers too
 * small to cut are allowed and counted). Doubles the
 * requested parts from 8, then bisects between the last miss and the first
 * hit. A model stops at its time budget and reports the best it reached.
 * Writes corpus/out/baseline.md and baseline.json.
 */
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { afterAll, describe, it } from 'vitest';
import { DEFAULTS, run, type Result } from '../src/core/pipeline';
import { CASES, here, scaled } from './cases';

const GAP = Number(process.env.CORPUS_GAP ?? 4);
const BUDGET_MS = Number(process.env.CORPUS_BUDGET_S ?? 240) * 1000;
const outDir = path.join(here, 'out');
mkdirSync(outDir, { recursive: true });

interface Try { asked: number; parts: number; failed: number; tiny: number; gap: number; ms: number }
interface Line { model: string; triangles: number; hit: Try | null; best: Try | null; tries: Try[]; note: string }
const lines: Line[] = [];

const measure = (r: Result, asked: number): Try => ({
    asked, parts: r.drawn.length, failed: r.parts.filter((q) => q.problem && !TINY.test(q.problem)).length,
    tiny: r.parts.filter((q) => q.problem && TINY.test(q.problem)).length,
    gap: Math.max(0, ...r.parts.filter((q) => q.flat).map((q) => q.deviation)), ms: Math.round(r.timeMs),
});
/** Slivers too small to cut are left off, not failures: a hit may have them (counted). */
const TINY = /too small/;
const meets = (t: Try): boolean => t.failed === 0 && t.gap <= GAP;

describe.each(CASES)('$name', (c) => {
    it(`fewest parts for a ${GAP} mm gap`, () => {
        const mesh = scaled(c);
        const t0 = performance.now();
        const tries: Try[] = [];
        const at = (n: number): Try => { const t = measure(run(mesh, { ...DEFAULTS, targetParts: n }), n); tries.push(t); return t; };
        const over = (): boolean => performance.now() - t0 > BUDGET_MS;
        let miss = 0, hit: Try | null = null, note = '';
        for (let n = 8; n <= 512 && !over(); n *= 2) {
            const t = at(n);
            if (meets(t)) { hit = t; break; }
            miss = n;
        }
        // Bisect between the last miss and the first hit, to within 15%.
        while (hit && hit.asked - miss > Math.max(2, 0.15 * hit.asked) && !over()) {
            const t = at(Math.round((miss + hit.asked) / 2));
            if (meets(t)) hit = t; else miss = t.asked;
        }
        if (over()) note = 'time budget';
        const clean = tries.filter((t) => t.failed === 0);
        const best = [...(clean.length ? clean : tries)].sort((a, b) => a.gap - b.gap)[0] ?? null;
        // The hit reported is the one with the fewest parts made (more asked can make fewer, after merges).
        const hits = tries.filter(meets).sort((a, b) => a.parts - b.parts);
        lines.push({ model: c.name, triangles: mesh.tri.length / 3, hit: hits[0] ?? null, best, tries, note });
    }, BUDGET_MS * 3);
});

afterAll(() => {
    const file = path.join(outDir, 'baseline.json');
    // Merge with earlier runs (CORPUS_ONLY shards), newest wins.
    const before: Line[] = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).lines : [];
    const merged = [...before.filter((b) => !lines.some((l) => l.model === b.model)), ...lines].sort((a, b) => a.model.localeCompare(b.model));
    writeFileSync(file, JSON.stringify({ gapMm: GAP, lines: merged }, null, 1));
    const f = (x: number): string => x.toFixed(1);
    const md = [
        `# Baseline: parts for a ${GAP} mm gap`, '', `Today's pipeline, each model 200 mm on its longest side. A hit needs every part's gap ≤ ${GAP} mm and no failed parts; slivers too small to cut are allowed (counted).`, '',
        '| Model | Tris | Parts for ≤ 4 mm | Gap there | Slivers | Closest otherwise (parts, gap, failed) | Tries | Note |',
        '|---|--:|--:|--:|--:|---|---|---|',
        ...merged.map((l) => `| ${l.model} | ${l.triangles} | ${l.hit ? l.hit.parts : '–'} | ${l.hit ? f(l.hit.gap) : '–'} | ${l.hit ? l.hit.tiny : ''} | ${!l.hit && l.best ? `${l.best.parts}, ${f(l.best.gap)} mm, ${l.best.failed}` : ''} | ${l.tries.map((t) => `${t.asked}→${t.parts}/${f(t.gap)}${t.failed ? `/${t.failed}✗` : ''}`).join(' ')} | ${l.note} |`),
    ];
    writeFileSync(path.join(outDir, 'baseline.md'), md.join('\n') + '\n');
});
