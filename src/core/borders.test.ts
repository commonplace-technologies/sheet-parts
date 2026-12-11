import { describe, expect, it } from 'vitest';
import { fitBorders } from './borders';
import type { Developable } from './developable';
import { topology } from './mesh';

/** A 20 × 10 sheet bent 17° along x = 10, in 1 × 1 squares of two triangles. */
function bentSheet() {
    const pos: number[] = [], tri: number[] = [];
    for (let j = 0; j <= 10; j++) for (let i = 0; i <= 20; i++) pos.push(i, j, i > 10 ? 0.3 * (i - 10) : 0);
    const v = (i: number, j: number): number => j * 21 + i;
    for (let j = 0; j < 10; j++) for (let i = 0; i < 20; i++) tri.push(v(i, j), v(i + 1, j), v(i + 1, j + 1), v(i, j), v(i + 1, j + 1), v(i, j + 1));
    return topology({ pos: Float64Array.from(pos), tri: Uint32Array.from(tri) });
}

describe('fitBorders', () => {
    it('straightens a zigzag border to the shortest one the gap allows', () => {
        const top = bentSheet();
        const n = Math.hypot(0.3, 1);
        const flat: Developable = { kind: 'plane', normal: [0, 0, 1], d: 0 };
        const bent: Developable = { kind: 'plane', normal: [-0.3 / n, 0, 1 / n], d: -3 / n };
        // A border that zigzags between x = 8 and x = 12, row by row.
        const of = new Int32Array(top.nT);
        for (let t = 0; t < top.nT; t++) { const sq = t >> 1, i = sq % 20, j = Math.floor(sq / 20); of[t] = i >= (j % 2 === 0 ? 8 : 12) ? 1 : 0; }
        const border = (lab: Int32Array): number => {
            let len = 0;
            for (let t = 0; t < top.nT; t++) for (let k = 0; k < 3; k++) {
                const tw = top.twin[3 * t + k];
                if (tw >= 0 && Math.floor(tw / 3) > t && lab[t] !== lab[Math.floor(tw / 3)]) {
                    const a = top.mesh.tri[3 * t + k], b = top.mesh.tri[3 * t + (k + 1) % 3], P = top.mesh.pos;
                    len += Math.hypot(P[3 * a] - P[3 * b], P[3 * a + 1] - P[3 * b + 1], P[3 * a + 2] - P[3 * b + 2]);
                }
            }
            return len;
        };
        const out = fitBorders(top, of, 2, (c) => (c === 0 ? flat : bent), { gap: 0.6, chartRegion: Int32Array.from([0, 0]), triRegion: new Int32Array(top.nT) });
        expect(border(of)).toBeGreaterThan(40);
        expect(border(out)).toBeCloseTo(10, 6);
        // Every triangle still within the gap of its chart.
        for (let t = 0; t < top.nT; t++) for (let k = 0; k < 3; k++) {
            const p = top.mesh.tri[3 * t + k], P = top.mesh.pos, s = out[t] === 0 ? flat : bent;
            if (s.kind === 'plane') expect(Math.abs(s.normal[0] * P[3 * p] + s.normal[1] * P[3 * p + 1] + s.normal[2] * P[3 * p + 2] - s.d)).toBeLessThanOrEqual(0.6 + 1e-9);
        }
    });
});
