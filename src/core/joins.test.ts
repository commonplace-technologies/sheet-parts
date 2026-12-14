import { describe, expect, it } from 'vitest';
import { cutPath, glueRuns, seamLabels } from './joins';
import { sheetsDrawing } from './dxfKernel';
import { DEFAULTS, run } from './pipeline';
import { box, tube } from './samples';
import { selfCrossings } from './unfold';
import type { V2 } from './vec';

describe('glue flaps', () => {
    it('never cross the outline or each other: a narrow notch keeps its flaps shallow or goes without', () => {
        // A comb: three teeth 30 long and 6 wide, 4 apart, every side a seam this part flaps.
        const flat: V2[] = [[0, 0], [30, 0], [30, 30], [24, 30], [24, 6], [20, 6], [20, 30], [14, 30], [14, 6], [10, 6], [10, 30], [0, 30]];
        const seams = flat.map((_, i) => ({ regions: [0, i + 1] as [number, number], label: 2 * i + 1 }));
        const c = cutPath(flat, flat.map((_, i) => i), seams, 0, { flapDepth: 8 });
        expect(selfCrossings(c.cut)).toBe(0);
        // The outer sides keep their flaps.
        expect(c.score.length).toBeGreaterThanOrEqual(4);
    });
});

describe('seam labels', () => {
    it('pair runs of sides on the same model edges, one number per pair', () => {
        // Two squares sharing the edge 1-2; part 1 walks it the other way.
        const sq: V2[] = [[0, 0], [1, 0], [1, 1], [0, 1]];
        const runs = glueRuns([{ v: [0, 1, 2, 3], flat: sq }, { v: [2, 1, 4, 5], flat: sq }]);
        expect(runs[0]).toEqual([{ start: 1, count: 1, label: 1, partner: 1 }]);
        expect(runs[1]).toEqual([{ start: 0, count: 1, label: 1, partner: 0 }]);
        // A net closing on its own sides: 0-1-2 glued to 2-1-0 further along.
        const ring = glueRuns([{ v: [0, 1, 2, 7, 9, 2, 1, 0, 8, 10], flat: Array.from({ length: 10 }, (_, k): V2 => [Math.cos(k), Math.sin(k)]) }]);
        expect(ring[0].map((r) => r.count)).toEqual([2, 2]);
        expect(ring[0][0].label).toBe(ring[0][1].label);
        // A cut that ends inside a net: its two sides glue to each other, and each is its own run.
        const slit = glueRuns([{ v: [0, 1, 2, 1, 3, 4], flat: Array.from({ length: 6 }, (_, k): V2 => [Math.cos(k), Math.sin(k)]), self: [false, true, true, false, false, false] }]);
        expect(slit[0].map((r) => [r.start, r.count])).toEqual([[1, 1], [2, 1]]);
    });

    it('put one label per run, inside the outline, along its side', () => {
        const flat: V2[] = [[0, 0], [40, 0], [80, 0], [80, 30], [0, 30]];
        const l = seamLabels(flat, [{ start: 0, count: 2, label: 7, partner: 1 }, { start: 2, count: 1, label: 12, partner: 2 }], 4);
        expect(l.map((x) => x.text)).toEqual(['7', '12']);
        // Run 7 is the bottom, 0..80: its label sits at the middle, just inside, reading along +x.
        expect(l[0].at[0]).toBeCloseTo(40, 9);
        expect(l[0].at[1]).toBeGreaterThan(0);
        expect(l[0].at[1]).toBeLessThan(5);
        expect(l[0].angle).toBeCloseTo(0, 9);
        // Run 12 is the right side, read bottom to top.
        expect(l[1].at[0]).toBeLessThan(80);
        expect(Math.abs(l[1].angle)).toBeCloseTo(Math.PI / 2, 9);
    });

    for (const [name, mesh, p] of [['box', box(120, 80, 60), DEFAULTS], ['tube (fitted)', tube(30, 120, 24), { ...DEFAULTS, method: 'fitted' as const }], ['box (fitted, one net)', box(120, 80, 60), { ...DEFAULTS, method: 'fitted' as const }]] as const) {
        it(`number both sides of every seam on the ${name}`, () => {
            const r = run(mesh, p);
            const count = new Map<string, number>();
            for (const d of r.drawn) for (const l of d.seamLabels ?? []) {
                count.set(l.text, (count.get(l.text) ?? 0) + 1);
                expect(l.height).toBeGreaterThan(0);
                expect(inside(l.at, d.cut)).toBe(true);
            }
            expect(count.size).toBeGreaterThan(0);
            for (const [, c] of count) expect(c).toBe(2);
            const d = sheetsDrawing(r.drawn, r.sheets, 50);
            const texts = d.entities.filter((e) => e.kind === 'text').length;
            expect(d.entities.filter((e) => e.layer === 'seam').length).toBe([...count.values()].reduce((a, b) => a + b, 0));
            if (name.startsWith('box')) expect(count.size).toBe(name === 'box' ? 12 : 7); // 12 edges; a one-piece net cuts 7 of them
            expect(texts).toBe(r.drawn.length + [...count.values()].reduce((a, b) => a + b, 0));
        });
    }
});

function inside(p: V2, poly: V2[]): boolean {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[i], b = poly[j];
        if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
}
