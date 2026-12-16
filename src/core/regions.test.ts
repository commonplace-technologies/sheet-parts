import { describe, expect, it } from 'vitest';
import { topology, type TriMesh } from './mesh';
import { mergeNarrow, mergeSmall, sharpRegions } from './regions';

/** An axis-aligned box, two triangles a side, facing out. */
function box(x: number, y: number, z: number): TriMesh {
    const pos = [0, 0, 0, x, 0, 0, x, y, 0, 0, y, 0, 0, 0, z, x, 0, z, x, y, z, 0, y, z];
    const quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
    return { pos: Float64Array.from(pos), tri: Uint32Array.from(quads.flatMap(([a, b, c, d]) => [a, b, c, a, c, d])) };
}

describe('mergeNarrow', () => {
    it('keeps a small facet as wide as the gap, which merging by share would fold away', () => {
        const top = topology(box(10, 10, 10));
        const sharp = sharpRegions(top, 30);
        expect(sharp.count).toBe(6);
        expect(mergeNarrow(top, sharp, 4).count).toBe(6);
        expect(mergeSmall(top, sharp, 0.2).count).toBeLessThan(6);
    });
    it('folds sides narrower than the gap into their neighbors', () => {
        const top = topology(box(40, 40, 2));
        expect(mergeNarrow(top, sharpRegions(top, 30), 4).count).toBe(2);
        expect(mergeNarrow(top, sharpRegions(top, 30), 1).count).toBe(6);
    });
});
