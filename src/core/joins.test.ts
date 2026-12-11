import { describe, expect, it } from 'vitest';
import { cutPath } from './joins';
import { selfCrossings } from './unfold';
import type { V2 } from './vec';

describe('glue flaps', () => {
    it('never cross the outline or each other: a narrow notch keeps its flaps shallow or goes without', () => {
        // A comb: three teeth 30 long and 6 wide, 4 apart, every side a seam this part flaps.
        const flat: V2[] = [[0, 0], [30, 0], [30, 30], [24, 30], [24, 6], [20, 6], [20, 30], [14, 30], [14, 6], [10, 6], [10, 30], [0, 30]];
        const seams = flat.map((_, i) => ({ regions: [0, i + 1] as [number, number], label: 2 * i + 1 }));
        const c = cutPath(flat, flat.map((_, i) => i), seams, 0, { flapDepth: 8 });
        expect(selfCrossings(c.cut)).toBe(0);
        // The outer sides keep their flaps.
        expect(c.score.length).toBeGreaterThanOrEqual(4);
    });
});
