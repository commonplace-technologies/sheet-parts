// Builds the before/after page from corpus/out/compare/ (compare.test.ts, then render.mjs
// and the sheet PNGs) into corpus/out/compare-page/. Usage: node corpus/compare-page.mjs
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const src = path.join(here, 'out', 'compare'), out = path.join(here, 'out', 'compare-page');
mkdirSync(path.join(out, 'img'), { recursive: true });
const GAP = 4;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const names = [...new Set(readdirSync(src).filter((f) => f.endsWith('-fitted.json')).map((f) => f.slice(0, -12)))];
const NOTE = {
    cube: 'Six squares either way.', 'open-tube': 'One wrapped part, glued to itself.', cone: 'Side and base.',
    mobius: 'One-sided: today\'s pipeline lays it in 2; fitted needs 5 cylinder and cone pieces.',
    fandisk: 'A CAD part: sharp edges already cut it into near-developable faces.',
    ogre: 'Fine surface detail: many small charts; 37 of today\'s 231 parts are slivers too small to cut.',
};
const rows = names.map((m) => {
    const a = JSON.parse(readFileSync(path.join(src, `${m}-lamina.json`), 'utf8'));
    const b = JSON.parse(readFileSync(path.join(src, `${m}-fitted.json`), 'utf8'));
    const sheets = (k) => readdirSync(src).filter((f) => f.startsWith(`${m}-${k}-sheet`) && f.endsWith('.png')).sort();
    for (const k of ['lamina', 'fitted']) for (const f of [`${m}-${k}-front.png`, `${m}-${k}-back.png`, ...sheets(k)]) copyFileSync(path.join(src, f), path.join(out, 'img', f));
    const fair = a.largestGap <= GAP + 1e-9;
    // Fitted pieces before they were folded into nets, from an earlier run if kept (corpus/out/compare/<model>-pieces.json).
    const pf = path.join(src, `${m}-pieces.json`);
    const pc = b.pieces ?? (existsSync(pf) ? JSON.parse(readFileSync(pf, 'utf8')).parts : null);
    return { m, a, b, pc, fair, ratio: a.parts / b.parts, sa: sheets('lamina'), sb: sheets('fitted') };
});
const fair = rows.filter((r) => r.fair);
rows.sort((x, y) => (y.fair - x.fair) || (y.ratio - x.ratio));
const med = (xs) => { const s = [...xs].sort((p, q) => p - q); return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
const sumA = fair.reduce((s, r) => s + r.a.parts, 0), sumB = fair.reduce((s, r) => s + r.b.parts, 0);
const better = fair.filter((r) => r.b.parts < r.a.parts).length, worse = fair.filter((r) => r.b.parts > r.a.parts).length;
const cutA = fair.reduce((s, r) => s + r.a.cutLength, 0), cutB = fair.reduce((s, r) => s + r.b.cutLength, 0);
const sec = (ms) => (ms < 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 100) / 10} s`);
const max = Math.max(...rows.map((r) => Math.max(r.a.parts, r.b.parts)));
const bar = (n) => `${(100 * Math.sqrt(n / max)).toFixed(1)}%`;
const label = (m) => m.replace(/_/g, ' ').replace(/^xyzrgb /, '');

const table = rows.map((r) => `<tr class="${r.fair ? '' : 'off'}">
<td><a href="#${esc(r.m)}">${esc(label(r.m))}</a></td>
<td class="n">${r.a.triangles.toLocaleString('en-US')}</td>
<td class="bars"><div class="b0" style="width:${bar(r.a.parts)}"><span>${r.a.parts}</span></div>${r.pc !== null ? `<div class="bp" style="width:${bar(r.pc)}"><span>${r.pc}</span></div>` : ''}<div class="b1" style="width:${bar(r.b.parts)}"><span>${r.b.parts}</span></div></td>
<td class="n ${r.fair ? (r.ratio >= 1.05 ? 'up' : r.ratio <= 0.95 ? 'down' : '') : ''}">${r.fair ? `${r.ratio.toFixed(2)}×` : '–'}</td>
<td class="n">${r.a.largestGap.toFixed(1)} → ${r.b.largestGap.toFixed(1)}</td>
<td class="n">${r.a.sheets} → ${r.b.sheets}</td>
<td class="n">${sec(r.a.ms)} → ${sec(r.b.ms)}</td>
<td class="n">${(r.a.cutLength / 1000).toFixed(1)} → ${(r.b.cutLength / 1000).toFixed(1)}</td>
</tr>`).join('');

const side = (r, k, s, title) => `<div class="side">
<h3>${title}</h3>
<p class="st"><b>${s.parts} parts</b> · largest gap ${s.largestGap.toFixed(1)} mm · median ${s.medianGap.toFixed(1)} mm · ${s.sheets} sheet${s.sheets > 1 ? 's' : ''} · ${sec(s.ms)}${s.slivers ? ` · ${s.slivers} sliver${s.slivers > 1 ? 's' : ''} left off` : ''}${k === 'lamina' ? ` · asked for ${s.asked}` : ''}</p>
<div class="views"><img loading="lazy" src="img/${esc(r.m)}-${k}-front.png" alt="${esc(label(r.m))}, ${title}, front" data-z><img loading="lazy" src="img/${esc(r.m)}-${k}-back.png" alt="${esc(label(r.m))}, ${title}, back" data-z></div>
<div class="sheets">${(k === 'lamina' ? r.sa : r.sb).map((f, i) => `<img loading="lazy" src="img/${esc(f)}" alt="Sheet ${i + 1}" data-z>`).join('')}</div>
</div>`;
const cards = rows.map((r) => `<section class="card" id="${esc(r.m)}">
<header><h2>${esc(label(r.m))}</h2><p>${r.a.triangles.toLocaleString('en-US')} triangles · ${r.fair ? `<b>${r.a.parts} → ${r.b.parts} parts</b>, both within ${GAP} mm` : `<b>today's pipeline never reached ${GAP} mm</b> (best: ${r.a.parts} parts at ${r.a.largestGap.toFixed(1)} mm); fitted: ${r.b.parts} parts at ${r.b.largestGap.toFixed(1)} mm`}${NOTE[r.m] ? ` · ${esc(NOTE[r.m])}` : ''}</p></header>
<div class="pair">${side(r, 'lamina', r.a, 'Before: today\'s pipeline')}${side(r, 'fitted', r.b, 'After: fitted, folded into nets')}</div>
</section>`).join('');

const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sheet Parts: before and after on the test corpus</title>
<meta name="claude:search" content="A before-and-after comparison of two ways to cut 3D models into flat sheet parts, across a corpus of 20 test models. Each model shows part counts, gaps, sheets and time in a table, then side-by-side renders of the parts on the model and the laid-out cutting sheets. Like an engineering test report or benchmark gallery.">
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600&family=Space+Grotesk:wght@500;600&display=swap" rel="stylesheet">
<style>
/* VOICE: an engineering test report, exact and calm.
   IDEA: a datasheet: one finding up top, a results table, then a plate per specimen.
   PICTURE: the parts on each model, before beside after, with the cutting sheets under them.
   COLOUR and TYPE: cobalt title strip, white, black; Space Grotesk titles, Inter text.
   LAYOUT: summary band, table with paired bars, then one plate per model in two columns. */
:root{color-scheme:light dark;--bg:light-dark(#fff,#0a0d18);--ink:light-dark(#111,#e8eaf2);--mute:light-dark(#5b6070,#9aa0b4);--line:light-dark(#dde1ea,#252a3b);--zone:light-dark(#eef2ff,#121933);--co:#1240e0;--b0:light-dark(#9aa3b8,#59607a);--up:light-dark(#0d604a,#5fc8a3);--down:light-dark(#b5450c,#f08a55)}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 Inter,system-ui,sans-serif;overflow-x:clip}
h1,h2,h3{font-family:"Space Grotesk",Inter,sans-serif;font-weight:600;margin:0;text-wrap:balance}
.strip{background:var(--co);color:#fff;padding:clamp(24px,4vw,48px) max(5vw,16px)}
.strip h1{font-size:clamp(28px,4.4vw,46px);line-height:1.08;max-width:22ch}
.strip p{max-width:70ch;margin:14px 0 0;opacity:.92}
.kpis{display:flex;flex-wrap:wrap;gap:12px 40px;margin-top:22px}
.kpis div{font-size:13px;opacity:.9}.kpis b{display:block;font:600 clamp(26px,3.4vw,36px)/1.1 "Space Grotesk",sans-serif;opacity:1}
.band{padding:clamp(24px,3.5vw,48px) max(5vw,16px);max-width:1340px;margin:0 auto}
.band>p{max-width:75ch;color:var(--mute)}
.scroll{overflow-x:auto}
table{border-collapse:collapse;width:100%;font-size:14px}
th{text-align:left;font-weight:600;color:var(--mute);border-bottom:1px solid var(--ink);padding:6px 8px;white-space:nowrap}
td{border-bottom:1px solid var(--line);padding:6px 8px;vertical-align:middle}
td.n,th.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
td a{color:var(--ink);font-weight:600}
tr.off td{color:var(--mute)}
.bars{width:34%;min-width:180px}.bars div{height:11px;margin:2px 0;position:relative;border-radius:1px}
.b0{background:var(--b0)}.bp{background:light-dark(#9fb2f5,#34488f)}.b1{background:var(--co)}
.bars span{position:absolute;left:calc(100% + 6px);top:-4px;font-size:12px;font-variant-numeric:tabular-nums;color:var(--ink)}
.up{color:var(--up);font-weight:600}.down{color:var(--down);font-weight:600}
.key{display:flex;gap:18px;font-size:13px;color:var(--mute);margin:10px 0}.key i{display:inline-block;width:12px;height:10px;margin-right:6px;vertical-align:0}
.jump{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:14px;margin:6px 0 0}.jump a{color:var(--co);text-decoration:none}
:root[data-theme=dark] .jump a{color:#8fa6ff}
.card{border-top:2px solid var(--ink);padding:22px 0 30px}
.card header p{margin:4px 0 14px;color:var(--mute);font-size:15px}.card header b{color:var(--ink)}
.card h2{font-size:28px;line-height:1.1}
.pair{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:24px}
.side h3{font-size:17px}.side:last-child h3{color:var(--co)}
:root[data-theme=dark] .side:last-child h3{color:#8fa6ff}
.st{font-size:13.5px;color:var(--mute);margin:2px 0 8px}.st b{color:var(--ink)}
.views{display:grid;grid-template-columns:1fr 1fr;gap:6px}
.sheets{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:6px;margin-top:6px}
img{width:100%;display:block;background:#fff;border:1px solid var(--line);cursor:zoom-in}
#z{position:fixed;inset:0;background:rgba(5,8,20,.88);display:none;align-items:center;justify-content:center;padding:2vw;z-index:9;cursor:zoom-out}
#z.on{display:flex}#z img{max-width:100%;max-height:100%;width:auto;cursor:zoom-out}
@media(max-width:760px){.pair{grid-template-columns:minmax(0,1fr)}}
@media(max-width:600px){table{font-size:13px}.bars{min-width:120px}}
</style></head><body>
<div class="strip">
<h1>Fitted parts folded into nets cut the part count ${med(fair.map((r) => r.ratio)).toFixed(1)}× at the same ${GAP} mm gap</h1>
<p>Every model in the test corpus, scaled to 200 mm, cut two ways. Before: today's triangulated pipeline at the fewest parts it needs for every part to sit within ${GAP} mm of the model (from the baseline sweep). After: fitted pieces, each a plane, cylinder or cone laid flat exactly, at a ${GAP} mm gap, with neighbouring pieces kept joined by a fold wherever their seam lies flat the same way on both (within 0.5 mm) and the net doesn't overlap itself. Run ${new Date().toISOString().slice(0, 10)}.</p>
<div class="kpis">
<div><b>${med(fair.map((r) => r.ratio)).toFixed(2)}×</b>median fewer parts</div>
<div><b>${sumA.toLocaleString('en-US')} → ${sumB.toLocaleString('en-US')}</b>parts, ${fair.length} comparable models</div>
<div><b>${better} better · ${worse} worse</b>${fair.length - better - worse} equal</div>
<div><b>${Math.round(100 * (1 - cutB / cutA))}% less</b>cut length</div>
</div></div>
<div class="band">
<h2 style="font-size:24px">Results</h2>
<div class="key"><span><i style="background:var(--b0)"></i>Before</span><span><i style="background:light-dark(#9fb2f5,#34488f)"></i>Fitted pieces, unfolded</span><span><i style="background:var(--co)"></i>After: pieces folded into nets</span><span>Bars on a square-root scale. Grey rows: today's pipeline never reached ${GAP} mm, so the counts aren't like for like.</span></div>
<div class="scroll"><table><thead><tr><th>Model</th><th class="n">Triangles</th><th>Parts</th><th class="n">Before ÷ after</th><th class="n">Largest gap, mm</th><th class="n">Sheets</th><th class="n">Time</th><th class="n">Cut, m</th></tr></thead><tbody>${table}</tbody></table></div>
<p>${fair.filter((r) => r.b.parts > r.a.parts).map((r) => `${label(r.m)} (${r.a.parts} → ${r.b.parts})`).join(', ') || 'No model'} ${fair.filter((r) => r.b.parts > r.a.parts).length === 1 ? 'is' : 'are'} still worse. Folding helps most where creases are straight (the cube, the fandisk) and on organic models whose pieces meet along nearly straight seams; it barely moves the teapot and torus, whose seams are curved and lie flat differently on each side. Fitted is slower on the fandisk, igea and Nefertiti. Gaps: fitted pieces lie exactly on their surface, so the gap is the surface's distance from the model.</p>
<div class="jump">${rows.map((r) => `<a href="#${esc(r.m)}">${esc(label(r.m))}</a>`).join('')}</div>
</div>
<div class="band">${cards}</div>
<div id="z" role="dialog" aria-label="Enlarged image"><img alt=""></div>
<script>{const z=document.getElementById('z'),zi=z.querySelector('img');
document.addEventListener('click',e=>{const t=e.target;if(t.matches&&t.matches('img[data-z]')){zi.src=t.src;zi.alt=t.alt;z.classList.add('on')}else if(z.contains(t))z.classList.remove('on')});
document.addEventListener('keydown',e=>{if(e.key==='Escape')z.classList.remove('on')});}</script>
</body></html>`;
writeFileSync(path.join(out, 'index.html'), html);
console.log(`${rows.length} models, ${fair.length} comparable, median ${med(fair.map((r) => r.ratio)).toFixed(2)}x, ${sumA}->${sumB}, better ${better} worse ${worse}, cut ${cutA}->${cutB}`);
