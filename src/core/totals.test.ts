import { describe, expect, it } from 'vitest';
import { bendRadiusAt } from './developable';
import { MATERIALS, safeBendRadius, sheetSize } from './materials';
import { DEFAULTS, run } from './pipeline';
import { box, frustum, tube } from './samples';
import { totals } from './totals';

describe('totals', () => {
    it('add up a box: glue along every edge, parts covering its faces and their flaps', () => {
        const r = run(box(120, 80, 60), DEFAULTS);
        const t = totals(r);
        expect(t.glue).toBeCloseTo(4 * (120 + 80 + 60) / 1000, 6);
        const faces = 2 * (120 * 80 + 120 * 60 + 80 * 60) / 1e6;
        expect(t.partArea).toBeGreaterThan(faces);
        expect(t.partArea).toBeLessThan(faces * 1.5);
        expect(t.use).toBeCloseTo(t.partArea / t.stockArea, 12);
        expect(t.fold).toBe(0);
        expect(t.tooTight).toEqual([]);
    });

    it('flag a tube bent tighter than plywood takes, not card', () => {
        const r = run(tube(30, 120, 24), { ...DEFAULTS, method: 'fitted' });
        expect(r.parts[0].bendRadius).toBeCloseTo(30, 6);
        const ply = MATERIALS.find((m) => m.id === 'ply-birch-6')!, card = MATERIALS.find((m) => m.id === 'card-letter')!;
        expect(totals(r, ply).tooTight.map((x) => x.part)).toEqual([0]);
        expect(totals(r, card).tooTight).toEqual([]);
        expect(safeBendRadius(ply)).toBeCloseTo(1524, 9);
        expect(MATERIALS.map((m) => m.id)).toEqual(['card-letter', 'card-12in', 'chipboard-1.5', 'pp-0.5', 'ply-birch-6', 'al-5052-2']);
        expect(sheetSize(card)[0]).toBeGreaterThan(sheetSize(card)[1]);
    });

    it("read a cone's bend radius as its circle's radius over the cosine of the half angle", () => {
        const cone = { kind: 'cone' as const, apex: [0, 0, 0] as [number, number, number], axis: [0, 0, 1] as [number, number, number], halfAngle: Math.PI / 4 };
        expect(bendRadiusAt(cone, [10, 0, 10])).toBeCloseTo(10 / Math.cos(Math.PI / 4), 9);
        const r = run(frustum(90, 45, 140), { ...DEFAULTS, method: 'fitted' });
        // The lampshade's tightest bend is at its narrow end, wider than the 45 mm top circle.
        expect(r.parts[0].bendRadius).toBeGreaterThan(45);
        expect(r.parts[0].bendRadius).toBeLessThan(90);
    });
});
