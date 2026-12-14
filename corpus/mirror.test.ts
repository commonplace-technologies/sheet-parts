/**
 * Mirroring (`src/core/symmetry.ts`) on the corpus at a 4 mm gap: fitted parts with mirroring off, with the
 * mirror plane as a seam, and with parts allowed to straddle it. Writes corpus/out/mirror/<model>.json:
 * per variant, parts, distinct patterns (by outline, and by cut path with flaps), sheets and time, and the
 * plane's asymmetry. `MIRROR_TOL` (mm, default 1): the most a model may differ from its mirror image.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'vitest';
import { SHARED_CORNERS } from '../src/core/nets';
import { patternGroups } from '../src/core/patterns';
import { DEFAULTS, run, type Params } from '../src/core/pipeline';
import { CASES, here, scaled } from './cases';

const outDir = path.join(here, 'out', 'mirror');
mkdirSync(outDir, { recursive: true });
const tol = Number(process.env.MIRROR_TOL ?? 1);
// 'main': mirroring off, and folded nets checked for crossings as on main (`SHARED_CORNERS` off), for the baseline.
const variants = (process.env.MIRROR_VARIANTS ?? 'main,off,seam,straddle').split(',') as (NonNullable<Params['mirror']> | 'main')[];

describe.each(CASES)('$name', (c) => {
    it('mirror', () => {
        const mesh = scaled(c);
        const out: Record<string, unknown> = { model: c.name, triangles: mesh.tri.length / 3 };
        for (const v of variants) {
            SHARED_CORNERS.on = v !== 'main';
            const r = run(mesh, { ...DEFAULTS, method: 'fitted', fitGap: 4, mirror: v === 'main' ? 'off' : v, mirrorTol: tol });
            const shapes = r.drawnPart.map((i) => r.parts[i].flat!);
            const cuts = r.drawn.map((d) => d.cut);
            out[v] = {
                parts: r.drawn.length, patterns: patternGroups(shapes).count, cutPatterns: patternGroups(cuts).count,
                strips: r.strips.length, sheets: r.sheets.count, ms: Math.round(r.timeMs), leftOff: r.parts.filter((q) => q.leftOff).length,
            };
            if (r.mirror) out.mirror = { normal: r.mirror.normal.map((x) => +x.toFixed(4)), d: +r.mirror.d.toFixed(3), median: +r.mirror.median.toFixed(3), p95: +r.mirror.p95.toFixed(3), max: +r.mirror.max.toFixed(3), used: r.mirror.used };
            process.stderr.write(`${c.name} ${v} ${JSON.stringify(out[v])}\n`);
        }
        writeFileSync(path.join(outDir, `${c.name}.json`), JSON.stringify(out, null, 1));
    }, 3_600_000);
});
