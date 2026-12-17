import { describe, expect, it } from 'vitest';
import { simplify, farthest } from './simplify';
import { box, egg, freeForm } from './samples';
import { DEFAULTS, run } from './pipeline';
import { topology } from './mesh';

describe('simplify', () => {
    it('coarsens a fine surface within its bounds and reports how far it moved', () => {
        const m = egg(60, 96, 64);
        const s = simplify(m, { maxDeviation: 0.5, maxEdge: 12, sharpDeg: 30 });
        expect(s.mesh.tri.length).toBeLessThan(0.5 * m.tri.length);
        // The measured deviation is the true one (searched over the whole result) or above it.
        expect(farthest(m, s.mesh, 12)).toBeLessThanOrEqual(s.deviation + 1e-9);
        expect(s.deviation).toBeLessThan(1);
        // No edge past maxEdge; still closed and manifold.
        const p = s.mesh.pos, t = s.mesh.tri;
        for (let i = 0; i < t.length / 3; i++) for (let k = 0; k < 3; k++) {
            const a = t[3 * i + k], b = t[3 * i + (k + 1) % 3];
            expect(Math.hypot(p[3 * a] - p[3 * b], p[3 * a + 1] - p[3 * b + 1], p[3 * a + 2] - p[3 * b + 2])).toBeLessThanOrEqual(12 + 1e-9);
        }
        const top = topology(s.mesh);
        expect(Array.from(top.twin).every((x) => x >= 0)).toBe(true);
    });

    it('keeps a box a box', () => {
        const s = simplify(box(120, 80, 60), { maxDeviation: 0.5, maxEdge: 1000, sharpDeg: 30 });
        expect(s.deviation).toBeLessThan(1e-6);
    });

    it('fits the simplified model within the gap when the fast setting is on', () => {
        const m = freeForm(80, 128, 80);
        const full = run(m, { ...DEFAULTS, method: 'fitted', fitGap: 4 });
        const fast = run(m, { ...DEFAULTS, method: 'fitted', fitGap: 4, fitFast: true });
        expect(fast.top.nT).toBeLessThan(0.5 * full.top.nT);
        for (const q of fast.parts) if (!q.leftOff) expect(q.deviation).toBeLessThanOrEqual(4);
    }, 60000);
});
