// Summarises corpus/out/mirror/*.json (from `npm run corpus:mirror`) as a Markdown table.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const dir = path.join(path.dirname(new URL(import.meta.url).pathname), 'out', 'mirror');
const tol = Number(process.env.MIRROR_TOL ?? 1);
const rows = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(path.join(dir, f), 'utf8')))
    .sort((a, b) => (a.mirror?.p95 ?? 0) - (b.mirror?.p95 ?? 0));
const V = ['main', 'off', 'seam', 'straddle'];
const cell = (r, v) => r[v] ? `${r[v].parts} / ${r[v].patterns} / ${r[v].cutPatterns}` : '';
let md = `Parts / patterns by outline / patterns with flaps, at a 4 mm gap. Asymmetry: 95th percentile of the distance from the model reflected in its plane to the model, mm. Mirroring is used where it is at most ${tol} mm.\n\n`;
md += `| Model | Asymmetry | main | off | seam | straddle | time main / seam / straddle, s |\n|---|---|---|---|---|---|---|\n`;
for (const r of rows) md += `| ${r.model} | ${r.mirror?.p95.toFixed(2)} | ${V.map((v) => cell(r, v)).join(' | ')} | ${V.filter((v) => v !== 'off').map((v) => (r[v]?.ms / 1000).toFixed(1)).join(' / ')} |\n`;
const total = (list, v, k) => list.reduce((s, r) => s + (r[v]?.[k] ?? 0), 0);
for (const [name, list] of [['Symmetric within tolerance', rows.filter((r) => r.mirror?.p95 <= tol)], ['All models', rows]]) {
    md += `| **${name} (${list.length})** | | ${V.map((v) => `${total(list, v, 'parts')} / ${total(list, v, 'patterns')} / ${total(list, v, 'cutPatterns')}`).join(' | ')} | ${V.filter((v) => v !== 'off').map((v) => (total(list, v, 'ms') / 1000).toFixed(0)).join(' / ')} |\n`;
}
writeFileSync(path.join(dir, 'report.md'), md);
console.log(md);
