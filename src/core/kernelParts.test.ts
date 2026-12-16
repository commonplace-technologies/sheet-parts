import { describe, expect, it } from 'vitest';
import { run, DEFAULTS } from './pipeline';
import { edgeOn, foldBands, kernelParts } from './kernelParts';
import type { NetMember } from './fitted';
import type { Developable } from './developable';
import type { V2, V3 } from './vec';
import { SAMPLES } from './samples';

describe('kernelParts', () => {
    it('builds the open tube as exact kernel faces, with the kernel\'s triangles in millimeters', async () => {
        const s = SAMPLES.find((x) => /tube/i.test(x.name))!;
        expect(s).toBeTruthy();
        const r = run(s.make(), { ...DEFAULTS, method: 'fitted', fitGap: 4 });
        const k = await kernelParts(r.parts, r.top);
        const built = k.filter((x) => x && !x.reason);
        expect(built.length).toBeGreaterThan(0);
        for (const x of built) {
            expect(x!.exact).toBe(true);
            expect(x!.tris!.length % 9).toBe(0);
            expect(x!.tris!.length).toBeGreaterThan(0);
        }
        // Flat area by the kernel matches ours within a part in a thousand.
        r.parts.forEach((q, i) => {
            const x = k[i];
            if (!x || x.reason || !q.flat) return;
            let a = 0; for (let j = 0; j < q.flat.length; j++) { const p = q.flat[j], n = q.flat[(j + 1) % q.flat.length]; a += p[0] * n[1] - n[0] * p[1]; }
            expect(Math.abs(x.area / Math.abs(a / 2) - 1)).toBeLessThan(1e-3);
        });
    }, 60_000);
});

describe('foldBands', () => {
    it('joins two net pieces whose surfaces stand apart at their fold', () => {
        // Two squares sharing the side x = 10, each face on its own plane, 1 mm apart there.
        const a: V3[] = [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]], b: V3[] = [[10, 0, 0], [20, 0, 0], [20, 10, 0], [10, 10, 0]];
        const net = (loop: V3[], z: number): NetMember => ({ surface: { kind: 'plane', normal: [0, 0, 1], d: z } as Developable, loop, flat: loop.map((p): V2 => [p[0], p[1]]), holes: [] });
        const square = (l: V3[], z: number): Float32Array => Float32Array.from([l[0], l[1], l[2], l[0], l[2], l[3]].flatMap((p) => [p[0], p[1], z]));
        const bands = foldBands([net(a, 0), net(b, 1)], [square(a, 0), square(b, 1)]);
        expect(bands[1].length).toBe(0);
        // One side, both ways round: four triangles from the first face's side to the second's.
        expect(bands[0].length).toBe(4 * 9);
        const pts = new Set<string>();
        for (let j = 0; j < bands[0].length; j += 3) pts.add([bands[0][j], bands[0][j + 1], bands[0][j + 2]].join(','));
        expect([...pts].sort()).toEqual(['10,0,0', '10,0,1', '10,10,0', '10,10,1']);
    });
});

describe('edgeOn', () => {
    it('a piece flat as a line is edge-on', () => {
        expect(edgeOn([[11.03, 1.10], [16.59, 1.09], [11.03, 1.10]])).toBe(true);
        expect(edgeOn([[0, 0], [10, 0], [20, 0.001]])).toBe(true);
    });
    it('a thin but real strip is not', () => expect(edgeOn([[0, 0], [10, 0], [10, 0.5], [0, 0.5]])).toBe(false));
});
