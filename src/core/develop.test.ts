import { describe, expect, it } from 'vitest';
import { developableCharts } from './charts';
import { developChart, overlaps } from './develop';
import { topology, vtx } from './mesh';
import { sharpRegions } from './regions';
import { egg, tube } from './samples';
import { dist } from './vec';

const flatArea = (corners: [number, number][]): number => {
    let s = 0;
    for (let i = 0; i < corners.length; i += 3) {
        const [a, b, c] = [corners[i], corners[i + 1], corners[i + 2]];
        s += ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
    }
    return Math.abs(s);
};

describe('develop', () => {
    it('unrolls a closed tube into one piece with a seam, area kept', () => {
        const t = topology(tube(50, 150, 48, 8));
        const ch = developableCharts(t, sharpRegions(t, 30), { gap: 0.01 });
        const tris = Array.from({ length: t.nT }, (_, i) => i);
        const pieces = developChart(t, tris, ch.fits[0].surface);
        expect(pieces).toHaveLength(1);
        expect(pieces[0].seams.length).toBeGreaterThan(0);
        const area3 = tris.reduce((s, i) => s + t.area[i], 0);
        // The cylinder through the vertices is a little larger than the facets.
        expect(Math.abs(flatArea(pieces[0].corners) / area3 - 1)).toBeLessThan(0.002);
        expect(overlaps(pieces[0].corners)).toBe(false);
    });

    it('lays every egg chart flat without overlap, lengths within the gap', () => {
        const t = topology(egg(60));
        const gap = 2;
        const ch = developableCharts(t, sharpRegions(t, 30), { gap });
        const by: number[][] = Array.from({ length: ch.count }, () => []);
        for (let i = 0; i < t.nT; i++) by[ch.of[i]].push(i);
        let pieces = 0;
        for (let c = 0; c < ch.count; c++) {
            for (const p of developChart(t, by[c], ch.fits[c].surface)) {
                pieces++;
                expect(overlaps(p.corners, p.outline)).toBe(false);
                p.tris.forEach((tri, i) => {
                    for (let k = 0; k < 3; k++) {
                        const a = vtx(t.mesh, t.mesh.tri[3 * tri + k]), b = vtx(t.mesh, t.mesh.tri[3 * tri + (k + 1) % 3]);
                        const fa = p.corners[3 * i + k], fb = p.corners[3 * i + (k + 1) % 3];
                        // Projection onto the surface moves each end by at most the gap.
                        expect(Math.abs(Math.hypot(fb[0] - fa[0], fb[1] - fa[1]) - dist(a, b))).toBeLessThan(2 * gap + 1e-6);
                    }
                });
            }
        }
        expect(pieces).toBeGreaterThanOrEqual(ch.count);
    });

    it('finds a flipped triangle', () => {
        expect(overlaps([[0, 0], [1, 0], [0, 1], [1, 0], [1, 1], [0, 1], [5, 5], [5, 6], [6, 5]])).toBe(true);
        expect(overlaps([[0, 0], [1, 0], [0, 1], [1, 0], [1, 1], [0, 1]])).toBe(false);
    });
});
