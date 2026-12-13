import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);
import { it } from 'vitest';
import { loadKernel, loadMesh, unfold, validate, paperModel, paperPageSVG } from '@commonplace-technologies/kernel';
import { fittedParts } from '../src/core/fitted';
import { topology } from '../src/core/mesh';
import { mergeSmall, sharpRegions } from '../src/core/regions';
import { DEFAULTS } from '../src/core/pipeline';
import { CASES, scaled } from './cases';
import { weld } from './weld';
const fs = require('node:fs');
/** Spike: every fitted part welded into one kernel mesh, then validate, unfold and paperModel. Writes corpus/out/weld/. */
const out = new URL('./out/weld', import.meta.url).pathname; fs.mkdirSync(out, { recursive: true }); fs.rmSync(`${out}/log.txt`, { force: true });
const log = (s: string) => fs.appendFileSync(`${out}/log.txt`, s + '\n');
it('weld', async () => {
  await loadKernel();
  for (const c of CASES) {
    const top = topology(scaled(c));
    const sharp = mergeSmall(top, sharpRegions(top, DEFAULTS.sharpDeg), 0.004);
    const f = fittedParts(top, sharp, { gap: 4, detail: 0.0032 * 300, flapDepth: 8, fold: 0 });
    const w = weld(f.top, f.parts, 0.001);
    log(`\n## ${c.name}: ${f.parts.length} parts, ${w.faces} faces welded, ${w.halfEdges} half-edges, ${w.boundary} boundary, corner residual ${w.cornerResidual.toExponential(2)} mm, skipped ${JSON.stringify(w.skipped)}`);
    fs.writeFileSync(`${out}/${c.name}.json`, JSON.stringify(w.doc));
    const read = loadMesh(w.doc);
    if (!read.ok) { log(`loadMesh refused: ${read.error.code} ${read.error.message}`); continue; }
    const t0 = performance.now();
    const v = validate(read.mesh);
    const kinds: Record<string, number> = {};
    for (const p of v.problems) { const key = p.message.replace(/[0-9a-z_]*\d[0-9a-z_.e-]*/gi, '#').slice(0, 110); kinds[key] = (kinds[key] ?? 0) + 1; }
    log(`validate: ok=${v.ok}, ${v.problems.length} problems (${Math.round(performance.now() - t0)} ms)`);
    const offs = v.problems.map((p) => /is ([0-9.e+-]+) off/.exec(p.message)?.[1] ?? /off by ([0-9.e+-]+)/.exec(p.message)?.[1]).filter(Boolean).map(Number).sort((a, b) => a - b);
    if (offs.length) log(`  off by (m): median ${offs[offs.length >> 1].toExponential(2)}, 90% ${offs[Math.floor(offs.length * 0.9)].toExponential(2)}, max ${offs[offs.length - 1].toExponential(2)}`);
    for (const [k2, n] of Object.entries(kinds).sort((a, b) => b[1] - a[1]).slice(0, 8)) log(`  ${n}× ${k2}`);
    try {
      const t1 = performance.now();
      const u = unfold(read.mesh, undefined, { exactOnly: true });
      const pieces = u.islands.reduce((t, i) => t + i.pieces.length, 0);
      const strain = Math.max(0, ...u.islands.flatMap((i) => i.pieces.map((p) => p.strain)));
      const ref: Record<string, number> = {}; for (const r of u.refused) ref[r.code] = (ref[r.code] ?? 0) + 1;
      log(`unfold (exactOnly): ${u.islands.length} islands, ${pieces} pieces, largest island ${Math.max(0, ...u.islands.map((i) => i.pieces.length))}, max strain ${strain.toExponential(2)}, refused ${JSON.stringify(ref)} (${Math.round(performance.now() - t1)} ms)`);
      if (u.refused[0]) log(`  first refusal: ${u.refused[0].message.slice(0, 200)}`);
    } catch (e) { log(`unfold threw: ${(e as Error).message.slice(0, 300)}`); }
    try {
      const t2 = performance.now();
      const m = paperModel(read.mesh, undefined, { scale: 1 });
        log(`paperModel: ${m.pages.length} pages, ${m.pattern.islands.length} islands, ${m.pattern.refused.length} refused, scale ${m.scale}, unjoined ${m.unjoined.length}, edgeKeys ${m.edgeKeys.size} (${Math.round(performance.now() - t2)} ms)`);
      m.pages.slice(0, 2).forEach((p, i) => fs.writeFileSync(`${out}/${c.name}-page-${i + 1}.svg`, paperPageSVG(p)));
    } catch (e) { log(`paperModel threw: ${(e as Error).message.slice(0, 300)}`); }
  }
}, 3_600_000);
