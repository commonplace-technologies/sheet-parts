import { describe, expect, it } from 'vitest';
import { featureCurves } from './features';
import { topology, vtx, type TriMesh } from './mesh';

/** A height field over [−1, 1]², triangles counterclockwise from above (normals up). */
function field(f: (x: number, y: number) => number, n = 40): TriMesh {
    const pos: number[] = [], tri: number[] = [];
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const x = -1 + (2 * i) / n, y = -1 + (2 * j) / n; pos.push(x, y, f(x, y)); }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1;
        tri.push(a, b, d, a, d, c);
    }
    return { pos: Float64Array.from(pos), tri: Uint32Array.from(tri) };
}

function found(mesh: TriMesh) {
    const top = topology(mesh), f = featureCurves(top);
    const on: { x: number; s: number }[] = [];
    for (let h = 0; h < f.edge.length; h++) if (f.edge[h]) {
        const a = vtx(mesh, mesh.tri[h]), b = vtx(mesh, mesh.tri[3 * Math.floor(h / 3) + (h % 3 + 1) % 3]);
        on.push({ x: (a[0] + b[0]) / 2, s: f.edge[h] });
    }
    return on;
}

describe('feature curves', () => {
    it('finds a ridge along a crest, convex', () => {
        const on = found(field((x) => 0.3 * Math.exp(-((x / 0.15) ** 2))));
        // The crest is a ridge; the feet of the bump, where it turns up into the plain, are valleys.
        const ridge = on.filter((e) => e.s > 0);
        expect(ridge.length).toBeGreaterThan(30);
        expect(ridge.every((e) => Math.abs(e.x) < 0.12)).toBe(true);
    });
    it('finds a valley along a trough, concave', () => {
        const on = found(field((x) => -0.3 * Math.exp(-((x / 0.15) ** 2))));
        const valley = on.filter((e) => e.s < 0);
        expect(valley.length).toBeGreaterThan(30);
        expect(valley.every((e) => Math.abs(e.x) < 0.12)).toBe(true);
    });
    it('finds nothing on a cylinder', () => {
        expect(found(field((x) => Math.sqrt(4 - x * x)))).toHaveLength(0);
    });
});
