import { describe, expect, it } from 'vitest';
import { run, DEFAULTS } from './pipeline';
import { kernelParts } from './kernelParts';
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
