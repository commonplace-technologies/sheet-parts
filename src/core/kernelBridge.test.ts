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
        }, 30_000);
    }
});
