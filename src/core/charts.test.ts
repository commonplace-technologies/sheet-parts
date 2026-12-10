import { describe, expect, it } from 'vitest';
import { developableCharts } from './charts';
import { distanceTo, fitDevelopable, type Patch } from './developable';
import { topology } from './mesh';
import { sharpRegions } from './regions';
import { box, egg, tube } from './samples';
import type { V3 } from './vec';

/** Points and normals sampled on a surface given as (u, v) → [point, normal]. */
function sample(f: (u: number, v: number) => [V3, V3]): Patch {
    const pt: Patch = { points: [], normals: [], centroids: [], areas: [] };
    for (let i = 0; i <= 12; i++) for (let j = 0; j <= 12; j++) {
        const [p, n] = f(i / 12, j / 12);
        pt.points.push(p); pt.normals.push(n); pt.centroids.push(p); pt.areas.push(1);
    }
    return pt;
}

describe('developable fit', () => {
    it('finds a tilted cylinder exactly', () => {
        const pt = sample((u, v) => {
            const a = 2 * u, r = 30, h = 80 * v;
            const local: V3 = [r * Math.cos(a), r * Math.sin(a), h], n: V3 = [Math.cos(a), Math.sin(a), 0];
            const rot = (q: V3): V3 => [q[0], q[1] * 0.8 - q[2] * 0.6, q[1] * 0.6 + q[2] * 0.8];
            const p = rot(local);
            return [[p[0] + 5, p[1] - 7, p[2] + 11], rot(n)];
        });
        const fit = fitDevelopable(pt);
        expect(fit.surface.kind).toBe('cylinder');
        expect(fit.gap).toBeLessThan(1e-6);
    });

    it('finds a cone exactly, apex and angle', () => {
        const alpha = 0.4, apex: V3 = [3, -2, 50];
        const pt = sample((u, v) => {
            const a = 2.5 * u, h = 20 + 60 * v, rho = h * Math.tan(alpha);
            // Axis −Z from the apex.
            const p: V3 = [apex[0] + rho * Math.cos(a), apex[1] + rho * Math.sin(a), apex[2] - h];
            const n: V3 = [Math.cos(alpha) * Math.cos(a), Math.cos(alpha) * Math.sin(a), Math.sin(alpha)];
            return [p, n];
        });
        const fit = fitDevelopable(pt);
        expect(fit.surface.kind).toBe('cone');
        expect(fit.gap).toBeLessThan(1e-6);
        if (fit.surface.kind === 'cone') expect(fit.surface.halfAngle).toBeCloseTo(alpha, 6);
    });

    it('measures distance to a cone behind its apex as distance to the apex', () => {
        expect(distanceTo({ kind: 'cone', axis: [0, 0, 1], apex: [0, 0, 0], halfAngle: 0.3 }, [0, 0, -5])).toBeCloseTo(5, 12);
    });
});

describe('charts', () => {
    it('keeps an open tube as one chart and a box as six', () => {
        const t = topology(tube(50, 150, 48, 8));
        expect(developableCharts(t, sharpRegions(t, 30), { gap: 0.01 }).count).toBe(1);
        const b = topology(box(100, 80, 60));
        expect(developableCharts(b, sharpRegions(b, 30), { gap: 0.01 }).count).toBe(6);
    });

    it('covers a doubly curved egg in charts each within the gap', () => {
        const t = topology(egg(60, 48, 32));
        const c = developableCharts(t, sharpRegions(t, 30), { gap: 2 });
        expect(c.count).toBeGreaterThan(2);
        for (const f of c.fits) expect(f.gap).toBeLessThanOrEqual(2 + 1e-9);
    });
});
