import { describe, expect, it } from 'vitest';
import { bendRadiusAt, readMaterialLibrary } from '@commonplace-technologies/kernel';
import { MATERIALS, safeBendRadius } from './materials';

describe('materials', () => {
    it('are all valid kernel materials, and bend as the kernel says', () => {
        const { materials, errors } = readMaterialLibrary(JSON.parse(JSON.stringify(MATERIALS)));
        expect(errors).toEqual([]);
        expect(materials.length).toBe(MATERIALS.length);
        for (const m of MATERIALS) expect(safeBendRadius(m)).toBeCloseTo(1000 * bendRadiusAt(m, null), 9);
    });
});
