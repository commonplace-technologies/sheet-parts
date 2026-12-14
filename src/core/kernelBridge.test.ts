import { describe, expect, it } from 'vitest';
import { kernelPiece } from './kernelBridge';
import type { Developable } from './developable';
import type { V2, V3 } from './vec';

/** A cone with its apex at the origin, axis +z, half-angle 30°, and a piece cut from it: the apex, then a wavy rim. */
function apexPiece(turn: number, n = 24): { loop: V3[]; flat: V2[]; s: Developable } {
    const half = Math.PI / 6, sa = Math.sin(half), ca = Math.cos(half);
    const s: Developable = { kind: 'cone', apex: [0, 0, 0], axis: [0, 0, 1], halfAngle: half };
    const loop: V3[] = [[0, 0, 0]], flat: V2[] = [[0, 0]];
    for (let i = 0; i <= n; i++) {
        const t = (turn * i) / n, g = 40 + 6 * Math.sin(5 * t);
        loop.push([g * sa * Math.cos(t), g * sa * Math.sin(t), g * ca]);
        flat.push([g * Math.cos(t * sa), g * Math.sin(t * sa)]);
    }
    return { loop, flat, s };
}
const area = (l: V2[]): number => Math.abs(l.reduce((a, p, i) => { const q = l[(i + 1) % l.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;

describe('kernelPiece on a cone', () => {
    for (const turn of [1, 3]) {
        it(`lays flat a piece that reaches the apex, ${turn} radians round`, async () => {
            const { loop, flat, s } = apexPiece(turn);
            const r = await kernelPiece(loop, flat, s, 0.001);
            if (!r.ok) throw new Error(r.reason);
            expect(r.piece.exact).toBe(true);
            const got = r.piece.loops.reduce((a, l) => a + area(l), 0);
            expect(Math.abs(got / area(flat) - 1)).toBeLessThan(1e-2);
            // Every corner comes back, where sheet-parts laid it (its flat is exact here).
            r.piece.corners.outer.forEach((q, i) => { expect(q).toBeDefined(); expect(Math.hypot(q![0] - flat[i][0], q![1] - flat[i][1])).toBeLessThan(1e-6 * 40); });
        }, 30_000);
    }
});

describe('kernelPiece on a closed cap', () => {
    it('lays flat a cone cap whose slit stops short of the apex, slit run to the apex', async () => {
        // Half-angle 30°: a full turn on the cone is half a turn flat. The rim at 40 + wave, slit at angle 0.
        const half = Math.PI / 6, sa = Math.sin(half), ca = Math.cos(half), n = 36;
        const s: Developable = { kind: 'cone', apex: [0, 0, 0], axis: [0, 0, 1], halfAngle: half };
        const g = (t: number) => 40 + 4 * Math.sin(3 * t);
        const loop: V3[] = [], flat: V2[] = [], rim: V2[] = [];
        for (let i = 0; i <= n; i++) {
            const t = (2 * Math.PI * i) / n;
            loop.push([g(t) * sa * Math.cos(t), g(t) * sa * Math.sin(t), g(t) * ca]);
            flat.push([g(t) * Math.cos(t * sa), g(t) * Math.sin(t * sa)]);
        }
        rim.push(...flat);
        // The slit's far end, on the model 6 along the seam ruling; flat it sits across the apex, as a mesh cut leaves it.
        loop.push([6 * sa, 0, 6 * ca]);
        flat.push([0, -6]);
        const r = await kernelPiece(loop, flat, s, 0.001);
        if (!r.ok) throw new Error(r.reason);
        expect(r.piece.exact).toBe(true);
        expect(Math.abs(r.piece.area / area([...rim, [0, 0]]) - 1)).toBeLessThan(1e-2);
        // The slit's far end comes back at the apex; the rim where sheet-parts laid it.
        const end = r.piece.corners.outer[n + 1]!;
        expect(Math.hypot(end[0], end[1])).toBeLessThan(1e-6 * 40);
        rim.forEach((p, i) => expect(Math.hypot(r.piece.corners.outer[i]![0] - p[0], r.piece.corners.outer[i]![1] - p[1])).toBeLessThan(1e-6 * 40));
    }, 30_000);
});

describe('kernelPiece on a holed band', () => {
    it('lays flat a cylinder band that turns all the way round with a hole, cut between holes', async () => {
        const R = 20, H = 30, n = 36;
        const s: Developable = { kind: 'cylinder', center: [0, 0, 0], axis: [0, 0, 1], radius: R };
        const at = (t: number, z: number): V3 => [R * Math.cos(t), R * Math.sin(t), z];
        const loop: V3[] = [], flat: V2[] = [];
        for (let i = 0; i <= n; i++) { const t = (2 * Math.PI * i) / n; loop.push(at(t, 0)); flat.push([R * t, 0]); }
        for (let i = n; i >= 0; i--) { const t = (2 * Math.PI * i) / n; loop.push(at(t, H)); flat.push([R * t, H]); }
        // The hole where the even cuts would fall (a third of the way round).
        const t0 = (2 * Math.PI) / 3 - 0.15, t1 = t0 + 0.3;
        const hole: V3[] = [at(t0, 10), at(t0, 20), at(t1, 20), at(t1, 10)];
        const r = await kernelPiece(loop, flat, s, 0.001, false, [hole]);
        if (!r.ok) throw new Error(r.reason);
        expect(r.piece.exact).toBe(true);
        expect(r.piece.strips).toBeGreaterThan(1);
        r.piece.corners.outer.forEach((q, i) => expect(Math.hypot(q![0] - flat[i][0], q![1] - flat[i][1])).toBeLessThan(1e-6 * H));
        expect(r.piece.corners.holes[0].every((q) => q !== undefined)).toBe(true);
        // The hole's corners where they are on the unrolled band: x = R·angle, y = height.
        const hx = r.piece.corners.holes[0].map((q) => q![0]).sort((p, q) => p - q);
        expect(Math.abs(hx[0] - R * t0)).toBeLessThan(1e-3); expect(Math.abs(hx[3] - R * t1)).toBeLessThan(1e-3);
        const want = 2 * Math.PI * R * H - R * 0.3 * 10;
        expect(Math.abs(r.piece.area / want - 1)).toBeLessThan(1e-2);
    }, 30_000);
});
