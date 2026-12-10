import { describe, expect, it } from 'vitest';
import { DEFAULTS, run } from './pipeline';
import { box, egg, tube } from './samples';
import { selfCrossings } from './unfold';

describe('fitted method', () => {
    it('makes six flat parts of a box with flaps on every seam once', () => {
        const r = run(box(120, 80, 60), { ...DEFAULTS, method: 'fitted', fitGap: 1 });
        expect(r.parts).toHaveLength(6);
        expect(r.outlines.seams).toHaveLength(12);
        const flaps = r.drawn.reduce((s, d) => s + d.score.length, 0);
        expect(flaps).toBe(12);
        for (const p of r.parts) expect(p.size[0] * p.size[1]).toBeGreaterThan(0);
    });

    it('lays an egg out in parts within the gap, none crossing itself', () => {
        const r = run(egg(80), { ...DEFAULTS, method: 'fitted', fitGap: 2 });
        expect(r.parts.length).toBeGreaterThan(2);
        for (const p of r.parts) {
            expect(p.deviation).toBeLessThanOrEqual(2 + 1e-9);
            expect(selfCrossings(p.flat!)).toBe(0);
        }
        expect(r.sheets.placed).toHaveLength(r.drawn.length);
    });

    it('unrolls an open tube into one part glued to itself', () => {
        const r = run(tube(60, 150), { ...DEFAULTS, method: 'fitted', fitGap: 0.5 });
        expect(r.parts).toHaveLength(1);
        expect(r.outlines.seams.some((s) => s.regions[0] === s.regions[1])).toBe(true);
    });
});
