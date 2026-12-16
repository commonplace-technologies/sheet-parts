import { describe, expect, it } from 'vitest';
import { DEFAULTS, run } from './pipeline';
import { box, egg, tube, twistedBox } from './samples';
import { vtx } from './mesh';
import { selfCrossings } from './unfold';

describe('fitted method', () => {
    it('makes six flat parts of a box with flaps on every seam once', () => {
        const r = run(box(120, 80, 60), { ...DEFAULTS, method: 'fitted', fitGap: 1, fitFold: 0 });
        expect(r.parts).toHaveLength(6);
        expect(r.outlines.seams).toHaveLength(12);
        const flaps = r.drawn.reduce((s, d) => s + d.score.length, 0);
        expect(flaps).toBe(12);
        for (const p of r.parts) expect(p.size[0] * p.size[1]).toBeGreaterThan(0);
    });

    it('cuts parts with no flaps when glue flaps are off', () => {
        const r = run(box(120, 80, 60), { ...DEFAULTS, method: 'fitted', fitGap: 1, flapDepth: 0 });
        expect(r.drawn.reduce((s, d) => s + d.score.length, 0)).toBe(0);
        // The cut is the outline alone.
        for (let i = 0; i < r.parts.length; i++) expect(r.drawn[i].cut.length).toBe(r.parts[i].flat!.length);
    });

    it('folds a box into one net: five mountain folds, flaps on the other seven edges', () => {
        const r = run(box(120, 80, 60), { ...DEFAULTS, method: 'fitted', fitGap: 1 });
        expect(r.parts).toHaveLength(1);
        expect(r.drawn[0].mountain).toHaveLength(5);
        expect(r.drawn[0].valley).toHaveLength(0);
        expect(r.drawn[0].score).toHaveLength(7);
        expect(selfCrossings(r.parts[0].flat!)).toBe(0);
        // The net's area is the box's.
        let a = 0; const f = r.parts[0].flat!;
        for (let i = 0; i < f.length; i++) { const p = f[i], q = f[(i + 1) % f.length]; a += p[0] * q[1] - q[0] * p[1]; }
        expect(a / 2).toBeCloseTo(2 * (120 * 80 + 80 * 60 + 120 * 60), 3);
    });

    it('folds only seams at least the shortest-fold setting long', () => {
        // Diagonal ≈ 156 mm; 60% of it (94 mm) admits only the 120 mm edges: a strip of four sides, and the two ends apart.
        const r = run(box(120, 80, 60), { ...DEFAULTS, method: 'fitted', fitGap: 1, fitHinge: 0.6 });
        expect(r.drawn.length).toBe(3);
        expect(run(box(120, 80, 60), { ...DEFAULTS, method: 'fitted', fitGap: 1 }).drawn.length).toBe(1);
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

    it('shows every folded net on the model, within the gap, on the twisted box', () => {
        const r = run(twistedBox(120, 200), { ...DEFAULTS, method: 'fitted', fitGap: 4 });
        expect(r.parts.some((p) => (p.pieces ?? 1) > 1)).toBe(true);
        const m = r.top.mesh;
        for (const p of r.parts) {
            expect(p.shape).toHaveLength(p.outline.tris.length);
            p.shape!.forEach((tri, i) => tri.forEach((q, k) => {
                const v = vtx(m, m.tri[3 * p.outline.tris[i] + k]);
                expect(Math.hypot(q[0] - v[0], q[1] - v[1], q[2] - v[2])).toBeLessThanOrEqual(4 + 1e-6);
            }));
            expect(selfCrossings(p.flat!)).toBe(0);
        }
    }, 60_000);

    it('cuts the twisted box\'s seams straight: fewer corners, same parts, within the gap', () => {
        const opts = { ...DEFAULTS, method: 'fitted' as const, fitGap: 1, fitFold: 0 };
        const stepped = run(twistedBox(120, 200), { ...opts, fitStraight: false });
        const straight = run(twistedBox(120, 200), opts);
        const corners = (r: typeof straight): number => r.parts.reduce((n, p) => n + p.flat!.length, 0);
        expect(straight.top.nT).toBeGreaterThan(stepped.top.nT);
        expect(straight.parts.length).toBeLessThanOrEqual(stepped.parts.length);
        expect(corners(straight)).toBeLessThan(0.8 * corners(stepped));
        for (const p of straight.parts) {
            expect(p.deviation).toBeLessThanOrEqual(1 + 1e-9);
            expect(selfCrossings(p.flat!)).toBe(0);
        }
    }, 60_000);

    it('unrolls an open tube into one part glued to itself', () => {
        const r = run(tube(60, 150), { ...DEFAULTS, method: 'fitted', fitGap: 0.5 });
        expect(r.parts).toHaveLength(1);
        expect(r.outlines.seams.some((s) => s.regions[0] === s.regions[1])).toBe(true);
        // Slit along one generator: a rectangle.
        expect(r.parts[0].flat).toHaveLength(4);
    });

    it('slits a staggered tube straight along one generator, through the triangles', () => {
        // Each ring turned half a segment from the last: no chain of mesh edges runs straight up.
        const segments = 24, rings = 6, r = 60, h = 150, pos: number[] = [], tri: number[] = [];
        for (let i = 0; i <= rings; i++) for (let j = 0; j < segments; j++) {
            const a = (2 * Math.PI * (j + 0.5 * (i % 2))) / segments;
            pos.push(r * Math.cos(a), r * Math.sin(a), (h * i) / rings);
        }
        for (let i = 0; i < rings; i++) for (let j = 0; j < segments; j++) {
            const a = i * segments + j, b = i * segments + (j + 1) % segments, c = a + segments, d = b + segments;
            if (i % 2) tri.push(a, b, c, b, d, c); else tri.push(a, b, d, a, d, c);
        }
        const res = run({ pos: Float64Array.from(pos), tri: Uint32Array.from(tri) }, { ...DEFAULTS, method: 'fitted', fitGap: 2 });
        expect(res.parts).toHaveLength(1);
        // A rectangle: both slit sides are straight lines the tube's height long.
        const flat = res.parts[0].flat ?? [];
        expect(flat).toHaveLength(4);
        const sides = flat.map((p, i) => Math.hypot(p[0] - flat[(i + 1) % 4][0], p[1] - flat[(i + 1) % 4][1])).sort((x, y) => x - y);
        expect(sides[0]).toBeCloseTo(h, 0);
        expect(sides[1]).toBeCloseTo(h, 0);
    });
});
