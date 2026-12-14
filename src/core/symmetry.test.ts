import { describe, expect, it } from 'vitest';
import { patternGroups } from './patterns';
import { DEFAULTS, run } from './pipeline';
import { box, egg } from './samples';
import { topology, type TriMesh } from './mesh';
import { findMirror, halfMesh, mirrorWeld } from './symmetry';
import type { V2 } from './vec';

const area = (m: TriMesh): number => topology(m).area.reduce((a, b) => a + b, 0);

/** A box turned 30° about z and moved, so its planes of symmetry lie on no world axis. */
function turnedBox(): TriMesh {
    const b = box(120, 80, 60), c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6), pos = Float64Array.from(b.pos);
    for (let i = 0; i < pos.length; i += 3) { const x = pos[i], y = pos[i + 1]; pos[i] = c * x - s * y + 17; pos[i + 1] = s * x + c * y - 5; pos[i + 2] += 9; }
    return { pos, tri: b.tri };
}

describe('mirror symmetry', () => {
    it('finds a plane a turned box is symmetric about, with no asymmetry', () => {
        const m = findMirror(turnedBox(), 1500);
        expect(m.p95).toBeLessThan(0.05);
        // One of the box's three planes: its normal is one of the box's turned axes.
        const axes = [[Math.cos(Math.PI / 6), Math.sin(Math.PI / 6), 0], [-Math.sin(Math.PI / 6), Math.cos(Math.PI / 6), 0], [0, 0, 1]];
        expect(Math.max(...axes.map((a) => Math.abs(a[0] * m.normal[0] + a[1] * m.normal[1] + a[2] * m.normal[2])))).toBeGreaterThan(0.999);
    });

    it('cuts a model in half on the plane and welds the half to its mirror image, closed, with the same area', () => {
        const mesh = egg(80), m = findMirror(mesh, 1500);
        const half = halfMesh(mesh, m, 1e-6);
        expect(Math.abs(area(half) / (area(mesh) / 2) - 1)).toBeLessThan(1e-3);
        const whole = mirrorWeld(half, m, 1e-6).mesh;
        expect(topology(whole).open).toBe(topology(mesh).open);
        expect(Math.abs(area(whole) / area(mesh) - 1)).toBeLessThan(1e-3);
    });

    it('lays an egg out in mirror pairs: one pattern for each pair', () => {
        const mesh = egg(80);
        const off = run(mesh, { ...DEFAULTS, method: 'fitted', fitGap: 2 });
        const seam = run(mesh, { ...DEFAULTS, method: 'fitted', fitGap: 2, mirror: 'seam' });
        expect(seam.mirror?.used).toBe(true);
        expect(seam.drawn.length % 2).toBe(0);
        const shapes = (r: typeof seam): V2[][] => r.drawnPart.map((i) => r.parts[i].flat!);
        expect(patternGroups(shapes(seam)).count).toBe(seam.drawn.length / 2);
        expect(patternGroups(shapes(seam)).count).toBeLessThan(patternGroups(shapes(off)).count);
        // Seams on the plane are glued by strips, so twins match with their flaps too.
        expect(seam.strips.length).toBeGreaterThan(0);
        expect(seam.sheetParts.length).toBeGreaterThan(seam.drawn.length);
        expect(patternGroups(seam.drawn.map((d) => d.cut)).count).toBe(seam.drawn.length / 2);
    }, 60_000);
});

describe('patterns', () => {
    const L: V2[] = [[0, 0], [40, 0], [40, 10], [10, 10], [10, 30], [0, 30]];
    it('counts a shape turned, moved or turned over as the same pattern', () => {
        const turned = L.map(([x, y]): V2 => [0.6 * x - 0.8 * y + 5, 0.8 * x + 0.6 * y - 3]);
        const over = L.map(([x, y]): V2 => [-x, y]);
        expect(patternGroups([L, turned, over]).count).toBe(1);
    });
    it('tells apart shapes that differ by more than the tolerance', () => {
        const longer = L.map(([x, y]): V2 => [x === 40 ? 42 : x, y]);
        expect(patternGroups([L, longer]).count).toBe(2);
    });
});
