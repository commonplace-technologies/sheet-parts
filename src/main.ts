/**
 * Sheet Parts: open a triangle mesh, split it into regions, span each
 * region with a developable part, lay the parts flat with glue flaps,
 * pack them onto sheets, and write DXF or SVG for a cutter. The view
 * (`view/view.ts`, the house's 3D View) draws the model in the
 * house Technical style. Every setting recomputes at once.
 */
import './sheet-parts.css';
import { View, type ViewName } from './view/view';
import { builtDrawing, inkOnly, meshPreview, modelDrawing, partColor, partsDrawing, tinted } from './draw';
import type { KernelCall, Progress } from './core/progress';
import type { MeshDrawing } from './view/protocol';
import { RunLog, callsSummary } from './runLog';
import type { KernelPartInfo } from './core/kernelParts';
import { sheetSvg } from './core/export';
import { bounds, yUpToZUp, type TriMesh } from './core/mesh';
import { readMeshFile } from './core/obj';
import { DEFAULTS, scaleMesh, type Params, type Result } from './core/pipeline';
import { SAMPLES } from './core/samples';
import { CREDIT, TRIANGULATED_LABEL } from './core/method';
import { MATERIALS, safeBendRadius, sheetSize } from './core/materials';
import { totals } from './core/totals';
import teapotUrl from './models/teapot.obj?url';
import bunnyUrl from './models/stanford-bunny.obj?url';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const status = $('status');
const viewHost = $<HTMLDivElement>('view');
const flatPane = $<HTMLDivElement>('flat');
// The Parallel toggle shows the projection however it changed: the gizmo's center and the Top and Front views switch it too.
const view = new View(viewHost, 0.001, (on) => $('projection').setAttribute('aria-pressed', String(on)));

// The method's name comes from one place (`core/method.ts`).
$<HTMLSelectElement>('method').querySelector('option[value="lamina"]')!.textContent = TRIANGULATED_LABEL;
document.querySelector('.credit')!.textContent = CREDIT;

// The settings panel (HOUSE_STYLE §18c): it starts folded in a frame (a
// portfolio page's embed) and open in its own tab; ?panel=open|folded
// overrides both. The fold is not remembered.
const settings = $<HTMLElement>('settings');
const settingsFold = $<HTMLButtonElement>('settings-fold');
function panelStartsOpen(search: string, framed: boolean): boolean {
    const asked = new URLSearchParams(search).get('panel');
    if (asked === 'open' || asked === 'folded') return asked === 'open';
    return !framed;
}
function setSettingsOpen(open: boolean): void {
    settings.classList.toggle('folded', !open);
    settingsFold.setAttribute('aria-expanded', String(open));
    settingsFold.querySelector('.side-fold-caret')!.textContent = open ? '\u25BE' : '\u25B8';
    // Fit frames what the open panel leaves clear: its width and both insets.
    view.setCoveredRight(open ? settings.offsetWidth + 2 * parseFloat(getComputedStyle(settings).right || '0') : 0);
}
settingsFold.addEventListener('click', () => setSettingsOpen(settings.classList.contains('folded')));
setSettingsOpen(panelStartsOpen(location.search, window.self !== window.top));

type Show = 'model' | 'parts' | 'sheets';
let show: Show = 'parts';
/** The mesh as read, and as used: turned Z-up when the file is Y-up. */
let source: TriMesh | null = null;
let mesh: TriMesh | null = null;
let meshName = '';
/** The model's size as asked, over its size as read (`Units` says what a file unit is). */
let scale = 1;
let result: Result | null = null;
let fitNext = true;

const sliders: [string, (v: number) => string][] = [
    ['sharp', (v) => `${v}°`], ['parts', (v) => (v === 0 ? 'Auto' : String(v))],
    ['flex', (v) => v.toFixed(2)], ['detail', (v) => v.toFixed(2)], ['flap', (v) => `${v} mm`], ['fitgap', (v) => `${v} mm`], ['crease', (v) => (v === 0 ? 'Off' : v.toFixed(1))],
    ['hinge', (v) => (v === 0 ? 'Any' : `${v}%`)],
];
for (const [id, fmt] of sliders) {
    const input = $<HTMLInputElement>(id), out = $<HTMLOutputElement>(`${id}-out`);
    input.addEventListener('input', () => { out.value = fmt(Number(input.value)); schedule(); });
}
$('up').addEventListener('change', () => { orient(); fitNext = true; schedule(); });
// Glue flaps off: the depth slider has nothing to set.
$('flaps').addEventListener('change', () => { $<HTMLInputElement>('flap').disabled = !$<HTMLInputElement>('flaps').checked; });
function orient(): void { mesh = source && ($<HTMLSelectElement>('up').value === 'y' ? yUpToZUp(source) : source); }
// Material: it fixes the sheet and the kerf, and parts are checked against its tightest bend.
const materialSelect = $<HTMLSelectElement>('material'), sheetSelect = $<HTMLSelectElement>('sheet');
materialSelect.append(...MATERIALS.map((m) => new Option(m.name, m.id)));
const material = () => MATERIALS.find((m) => m.id === materialSelect.value);
materialSelect.addEventListener('change', () => {
    const m = material(), note = $('material-note');
    sheetSelect.disabled = !!m;
    note.hidden = !m;
    if (m) {
        const [w, h] = sheetSize(m), value = `${+w.toFixed(1)}x${+h.toFixed(1)}`;
        if (![...sheetSelect.options].some((o) => o.value === value)) sheetSelect.append(new Option(`${mm(w)} × ${mm(h)} mm`, value));
        sheetSelect.value = value;
        note.textContent = `${+(m.thickness * 1000).toFixed(2)} mm thick, kerf ${+(m.kerf * 1000).toFixed(2)} mm, bends no tighter than ${mm(safeBendRadius(m))} mm. ${m.source}`;
    }
    schedule();
});
for (const id of ['units', 'sheet', 'autosplit', 'fold', 'kernelfit', 'fast', 'mirror', 'flaps']) $(id).addEventListener('change', () => {
    fitNext = id === 'units';
    if (id === 'units') { scale = 1; fitGapToSize(); }
    if (id === 'fold') methodControls();
    schedule();
});

// Model size: typing one side scales the whole model; the others follow when the result comes back.
const sizeInputs = [0, 1, 2].map((k) => $<HTMLInputElement>(`size-${k}`));
sizeInputs.forEach((input, k) => input.addEventListener('change', () => {
    const v = Number(input.value), read = mesh ? bounds(mesh).size[k] * Number($<HTMLSelectElement>('units').value) : 0;
    if (!(v > 0) || !(read > 0)) { showSize(); return; }
    scale = v / read; fitNext = true; fitGapToSize(); showSize(); schedule();
}));
$('size-reset').addEventListener('click', () => { scale = 1; fitNext = true; fitGapToSize(); showSize(); schedule(); });
function showSize(): void {
    if (!mesh) return;
    const u = Number($<HTMLSelectElement>('units').value) * scale;
    bounds(mesh).size.forEach((x, k) => { if (document.activeElement !== sizeInputs[k]) sizeInputs[k].value = mm(x * u); });
    $('ro-scale').textContent = Math.abs(scale - 1) < 1e-9 ? 'Full size' : `Scale ${scale >= 1 ? `${+(scale).toPrecision(3)}:1` : `1:${+(1 / scale).toPrecision(3)}`}`;
}
/** The fitted gap starts at 1% of the model's longest side (2 mm on 200 mm): half of 2%, it brings the paper twice as close (corpus RMS 1.3 to 0.6 mm) for 18% more parts, most of the extra pieces joined into nets by folds. */
function fitGapToSize(): void {
    if (!mesh) return;
    const longest = Math.max(...bounds(mesh).size) * Number($<HTMLSelectElement>('units').value) * scale;
    const g = $<HTMLInputElement>('fitgap');
    g.value = String(Math.min(20, Math.max(0.5, Math.round(0.01 * longest * 2) / 2)));
    $<HTMLOutputElement>('fitgap-out').value = `${g.value} mm`;
}
/** The triangulated method's own controls are off while the fitted method is on. */
function methodControls(): void {
    const fitted = $<HTMLSelectElement>('method').value === 'fitted';
    for (const id of ['parts', 'autosplit', 'flex']) $<HTMLInputElement>(id).disabled = fitted;
    $('fitgap-field').hidden = !fitted;
    $('fold-field').hidden = !fitted;
    $('kernelfit-field').hidden = !fitted;
    $('fast-field').hidden = !fitted;
    $('crease-field').hidden = !fitted;
    $('hinge-field').hidden = !fitted || !$<HTMLInputElement>('fold').checked;
    $('mirror-field').hidden = !fitted;
}
$('method').addEventListener('change', () => { methodControls(); schedule(); });
methodControls();

function params(): Params {
    const [w, h] = $<HTMLSelectElement>('sheet').value.split('x').map(Number);
    const detail = Number($<HTMLInputElement>('detail').value);
    return {
        ...DEFAULTS,
        unit: Number($<HTMLSelectElement>('units').value) * scale,
        sharpDeg: Number($<HTMLInputElement>('sharp').value),
        targetParts: Number($<HTMLInputElement>('parts').value),
        flex: Number($<HTMLInputElement>('flex').value),
        // Detail 0 thins outlines to 2% of the model's size, 1 to 0.05%.
        detail: 0.02 * Math.pow(0.025, detail),
        maxPoints: 40 + Math.round(50 * detail),
        flapDepth: $<HTMLInputElement>('flaps').checked ? Number($<HTMLInputElement>('flap').value) : 0,
        sheetW: w, sheetH: h,
        // Parts stand at least two kerfs apart, so each keeps its own edge.
        gap: Math.max(DEFAULTS.gap, 2000 * (material()?.kerf ?? 0)),
        autoSplit: $<HTMLInputElement>('autosplit').checked,
        method: $<HTMLSelectElement>('method').value === 'lamina' ? 'lamina' : 'fitted',
        fitGap: Number($<HTMLInputElement>('fitgap').value),
        fitFeatures: Number($<HTMLInputElement>('crease').value),
        fitKernel: $<HTMLInputElement>('kernelfit').checked,
        fitFast: $<HTMLInputElement>('fast').checked,
        fitFold: $<HTMLInputElement>('fold').checked ? 0.5 : 0,
        fitHinge: Number($<HTMLInputElement>('hinge').value) / 100,
        mirror: $<HTMLInputElement>('mirror').checked ? 'straddle' : 'off',
    };
}

let timer = 0;
function schedule(): void {
    clearTimeout(timer);
    say('Working…', false, false);
    timer = window.setTimeout(compute, 30);
}

/** The status line; `log`: also a line in the run log (errors always are). */
function say(text: string, error = false, log: 'note' | 'result' | false = 'note'): void {
    status.textContent = text;
    if (error) status.dataset.state = 'error'; else delete status.dataset.state;
    if (error) runLog.note(text, 'error'); else if (log) runLog.note(text, log);
}

// The run log opens from the status bar and keeps every run (`runLog.ts`).
const logDrawer = $('log');
const runLog = new RunLog($<HTMLOListElement>('log-list'), $('log-scroll'));
function setLogOpen(open: boolean): void {
    logDrawer.hidden = !open;
    $('log-open').setAttribute('aria-expanded', String(open));
    if (open) { const sc = $('log-scroll'); sc.scrollTop = sc.scrollHeight; }
}
$('log-open').addEventListener('click', () => setLogOpen(logDrawer.hidden));
// The log's height: dragged by its top edge (or arrow keys on it), kept for the next visit; double-click resets it.
const LOG_HEIGHT_KEY = 'sheet-parts.log-height';
function setLogHeight(px: number | null): void {
    const handle = $('log-resize');
    if (px === null) { logDrawer.style.flexBasis = ''; localStorage.removeItem(LOG_HEIGHT_KEY); handle.removeAttribute('aria-valuenow'); return; }
    // At least the heading and a few lines; at most what leaves the view its least height (260 px).
    const room = logDrawer.offsetHeight + $('drop').offsetHeight;
    const h = Math.round(Math.max(80, Math.min(px, room - 260)));
    logDrawer.style.flexBasis = `${h}px`;
    handle.setAttribute('aria-valuenow', String(h));
    try { localStorage.setItem(LOG_HEIGHT_KEY, String(h)); } catch { /* private mode: not kept */ }
}
{
    const saved = Number(localStorage.getItem(LOG_HEIGHT_KEY));
    if (saved > 0) logDrawer.style.flexBasis = `${saved}px`;
    const handle = $('log-resize');
    handle.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        handle.setPointerCapture(e.pointerId);
        handle.dataset.dragging = 'true';
        const y0 = e.clientY, h0 = logDrawer.offsetHeight;
        const move = (m: PointerEvent): void => setLogHeight(h0 + (y0 - m.clientY));
        const up = (): void => {
            delete handle.dataset.dragging;
            handle.removeEventListener('pointermove', move);
            handle.removeEventListener('pointerup', up);
            handle.removeEventListener('pointercancel', up);
        };
        handle.addEventListener('pointermove', move);
        handle.addEventListener('pointerup', up);
        handle.addEventListener('pointercancel', up);
    });
    handle.addEventListener('dblclick', () => setLogHeight(null));
    handle.addEventListener('keydown', (e) => {
        const step = e.shiftKey ? 80 : 20;
        if (e.key === 'ArrowUp') { e.preventDefault(); setLogHeight(logDrawer.offsetHeight + step); }
        else if (e.key === 'ArrowDown') { e.preventDefault(); setLogHeight(logDrawer.offsetHeight - step); }
    });
}
$('log-close').addEventListener('click', () => setLogOpen(false));
$('log-clear').addEventListener('click', () => runLog.clear());
let unfolded = false;
$('log-fold').addEventListener('click', () => {
    unfolded = !unfolded;
    runLog.foldAll(unfolded);
    $('log-fold').textContent = unfolded ? 'Fold all' : 'Unfold all';
});
$<HTMLInputElement>('log-kernel').addEventListener('change', (e) => { logDrawer.toggleAttribute('data-hide-kernel', !(e.target as HTMLInputElement).checked); });
$('log-save').addEventListener('click', () => download(`${baseName()}-log.txt`, runLog.text(), 'text/plain'));

const mm = (x: number): string => (x >= 100 ? x.toFixed(0) : x.toFixed(1));

/**
 * The pipeline runs in a worker so the page stays live on a large model;
 * only the latest request's answer is shown. A new request while one is
 * running replaces the worker, which stops the stale run.
 */
let worker: Worker | null = null;
/** `?workers=N` on the address: chart fits shared with N workers (0: all in the pipeline worker); default one per spare core. */
const WORKERS = ((w) => (w !== null && /^\d+$/.test(w) ? Number(w) : undefined))(new URLSearchParams(location.search).get('workers'));
let busy = false;
let request = 0;
function newWorker(): Worker {
    const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<{ id: number; result?: Result; error?: string; kernel?: (KernelPartInfo | undefined)[]; kernelMs?: number; kernelError?: string; progress?: Progress; log?: KernelCall[] }>) => {
        if (e.data.id !== request || !mesh) return;
        if (e.data.progress || e.data.log) { onLive(e.data.progress, e.data.log ?? []); return; }
        if (e.data.kernel || e.data.kernelError) { busy = false; running(false); showKernel(e.data.kernel, e.data.kernelMs ?? 0, e.data.kernelError); endRun(); return; }
        const last = !e.data.result || e.data.result.parts.every((q) => !q.surface);
        if (last) { busy = false; running(false); }
        if (e.data.error) { say(e.data.error, true); endRun(); return; }
        showResult(e.data.result!, params());
        if (last) endRun();
    };
    w.onerror = (e) => { busy = false; running(false); say(e.message || 'The computation failed.', true); endRun(); };
    return w;
}
function compute(): void {
    if (!mesh) return;
    if (busy && worker) { worker.terminate(); worker = null; }
    worker ??= newWorker();
    busy = true;
    live = { stage: '', started: performance.now(), built: [], calls: [], tint: undefined };
    const p = params();
    runLog.run(`${meshName}, ${p.method === 'fitted' ? 'fitted' : 'triangulated'} parts, ${mesh.tri.length / 3} triangles`);
    running(true);
    worker.postMessage({ id: ++request, mesh: { pos: mesh.pos, tri: mesh.tri }, params: p, workers: WORKERS });
}

/**
 * The run as it goes (`core/progress.ts`): its stage, a bar and the time so far in the status bar; the model
 * tinted by its regions as they settle, then each part as the kernel builds it, in the view and the table
 * (while a new model has no parts yet); and every call into the kernel in the Kernel calls log.
 */
let live: { stage: string; done?: number; total?: number; started: number; tint?: Uint8Array; built: { index: number; info: KernelPartInfo }[]; calls: KernelCall[] } | null = null;
let ticker = 0;
function running(on: boolean): void {
    $('cancel').hidden = !on;
    $('elapsed').hidden = !on;
    $('progress').hidden = !on;
    clearInterval(ticker);
    if (on) { tick(); ticker = window.setInterval(tick, 100); }
}
function tick(): void {
    if (live) $('elapsed').textContent = `${((performance.now() - live.started) / 1000).toFixed(1)} s`;
}
function onLive(p: Progress | undefined, calls: KernelCall[]): void {
    if (!live) return;
    if (!p) { if (calls.length) { live.calls.push(...calls); runLog.calls(calls); } return; }
    live.stage = p.stage; live.done = p.done; live.total = p.total;
    const n = p.detail ? `: ${p.detail}` : p.total ? ` (${Math.min(p.total, (p.done ?? 0) + (p.part ? 0 : 1))} of ${p.total})` : '';
    say(`${p.stage}${n}…`, false, false);
    // The calls a message carries were made before its stage step.
    if (calls.length) { live.calls.push(...calls); runLog.calls(calls); }
    runLog.stage(p.stage, p.at ?? 0, p.detail, p.total);
    if (p.part) {
        const k = p.part.info;
        runLog.part(p.part.index, `Part ${p.part.index + 1}: ${k.exact ? 'exact' : k.reason ? `not built: ${k.reason}` : `strain ${k.strain.toExponential(1)}`}${k.ms !== undefined ? `, ${k.ms.toFixed(0)} ms in the kernel` : ''}`, p.at ?? 0);
    }
    const bar = $('progress');
    if (p.total) { delete bar.dataset.indeterminate; $('progress-fill').style.width = `${(100 * (p.done ?? 0)) / p.total}%`; }
    else { bar.dataset.indeterminate = 'true'; $('progress-fill').style.width = ''; }
    if (p.tint) { live.tint = p.tint; if (!result) renderSoon(); }
    if (p.part) {
        live.built.push(p.part);
        const exact = live.built.filter((b) => b.info.exact).length;
        if (!result) {
            kernelLine = `The kernel has built ${live.built.length} part${live.built.length === 1 ? '' : 's'}; ${exact} exact.`;
            renderKernelLine();
            appendLiveRow(p.part.index, p.part.info);
            renderSoon();
        }
    }
}
let renderPending = false;
function renderSoon(): void {
    if (renderPending) return;
    renderPending = true;
    requestAnimationFrame(() => { renderPending = false; render(); });
}
/** A table row for a part the kernel has just built, before the run's result gives its size and gap. */
function appendLiveRow(i: number, k: KernelPartInfo): void {
    const tr = document.createElement('tr');
    const text = k.exact ? 'Exact' : k.reason ? `Not built: ${k.reason}` : `Strain ${k.strain.toExponential(1)}`;
    for (const [j, t] of [String(i + 1), '…', '…', text, k.ms !== undefined ? `${k.ms.toFixed(0)} ms in the kernel` : ''].entries()) {
        const td = document.createElement('td');
        td.textContent = t;
        if (j === 0) { const sw = document.createElement('span'); sw.className = 'swatch'; sw.style.background = `var(${partColor(i % 8)})`; td.prepend(sw); }
        if (j === 1 || j === 2) td.className = 'house-num';
        tr.append(td);
    }
    $('parts-body').append(tr);
}
/** The run has ended (its result, its kernel builds, an error or Cancel): the run log closes its stage and sums up its kernel calls. */
function endRun(): void {
    runLog.endStage();
    const sum = callsSummary(live?.calls ?? []);
    if (sum) runLog.note(sum);
    runLog.endRun();
}
/** Stop the run: the worker goes, and the view keeps what it has. */
function cancel(): void {
    if (!busy || !worker) return;
    worker.terminate(); worker = null; busy = false; ++request;
    running(false);
    say(result ? 'Stopped: the parts shown are from before the change.' : 'Stopped.', false, 'result');
    endRun();
}
$('cancel').addEventListener('click', cancel);
function showResult(r: Result, _p: Params): void {
    if (!mesh) return;
    try {
        result = r;
        kernelLine = r.parts.some((q) => q.surface) ? 'Building the parts in the kernel…' : '';
        renderKernelLine();
        const problems = r.parts.filter((q) => q.problem).length;
        const oversize = r.sheets.placed.filter((q) => q.oversize).length;
        const leftOff = r.parts.filter((q) => q.leftOff).length;
        const mirrored = r.mirror ? (r.mirror.used ? `mirrored (the halves differ by ${r.mirror.p95.toFixed(1)} mm at most, 95% of the surface)` : `not mirrored: the halves differ by ${r.mirror.p95.toFixed(1)} mm`) : '';
        const notes = [mirrored, problems ? `${problems} need attention` : '', leftOff ? `${leftOff} narrower than the gap left off` : '', oversize ? `${oversize} larger than the sheet` : ''].filter(Boolean).join('; ');
        say(`${meshName}: ${r.drawn.length} parts on ${r.sheets.count} sheet${r.sheets.count === 1 ? '' : 's'} in ${r.timeMs.toFixed(0)} ms${notes ? `; ${notes}` : ''}`, problems > 0, 'result');
        $('ro-parts').textContent = String(r.drawn.length);
        $('ro-sheets').textContent = String(r.sheets.count);
        $('ro-gap').textContent = `${mm(Math.max(0, ...r.parts.map((q) => q.deviation)))} mm`;
        showSize();
        $('ro-tris').textContent = String(r.model.nT);
        const checks: string[] = [];
        if (r.model.open) checks.push(`${r.model.open} open edges`);
        if (r.model.flipped) checks.push(`${r.model.flipped} edges between faces facing opposite ways`);
        if (r.model.nonManifold.length) checks.push(`${r.model.nonManifold.length} edges shared by three or more faces`);
        $('ro-checks').textContent = checks.length ? checks.join('. ') + '.' : 'A clean shell.';
        renderTotals(r);
        renderTable(r);
        render();
    } catch (e) {
        say((e as Error).message, true);
    }
}

/** What the kernel made of the fitted parts: the status line, the table's kernel column and the Parts view. */
function showKernel(kernel: (KernelPartInfo | undefined)[] | undefined, ms: number, error?: string): void {
    const r = result;
    if (!r) return;
    if (error || !kernel) { kernelLine = `The kernel did not run: ${error}`; renderKernelLine(); runLog.note(kernelLine, 'error'); return; }
    kernel.forEach((k, i) => { if (r.parts[i]) r.parts[i].kernel = k; });
    const tried = kernel.filter(Boolean) as KernelPartInfo[];
    const exact = tried.filter((k) => k.exact).length;
    const cut = tried.filter((k) => k.cut).length;
    kernelLine = `${exact} of ${tried.length} parts built as exact kernel faces; ${cut} cut from the kernel's flat, ${(ms / 1000).toFixed(1)} s`;
    renderKernelLine();
    runLog.note(kernelLine, 'result');
    renderTable(r);
    if (show === 'parts') render();
}
let kernelLine = '';
function renderKernelLine(): void {
    const el = $('kernel-line');
    el.textContent = kernelLine;
    el.hidden = !kernelLine;
}

function renderTotals(r: Result): void {
    const m = material(), t = totals(r, m);
    const row = (label: string, value: string): HTMLElement[] => {
        const a = document.createElement('span'), b = document.createElement('span');
        a.className = 'house-control-label'; a.textContent = label; b.className = 'house-readout-value'; b.textContent = value;
        return [a, b];
    };
    const len = (x: number): string => `${x.toFixed(x >= 10 ? 1 : 2)} m`;
    $('totals').replaceChildren(
        ...row('Sheets', `${t.sheets} × ${mm(t.sheet[0])} × ${mm(t.sheet[1])} mm`),
        ...row('Parts use', `${(100 * t.use).toFixed(0)}% of ${t.stockArea.toFixed(t.stockArea >= 10 ? 1 : 2)} m²`),
        ...row('Cut', len(t.cut)), ...row('Score', len(t.score)), ...row('Fold', len(t.fold)), ...row('Glue', len(t.glue)),
    );
    const tight = $('too-tight');
    tight.hidden = t.tooTight.length === 0;
    if (t.tooTight.length) tight.textContent = `${t.tooTight.length} part${t.tooTight.length > 1 ? 's bend' : ' bends'} tighter than ${m!.name.split(',')[0].toLowerCase()} takes (${mm(t.minRadius!)} mm): ${t.tooTight.map((x) => r.drawnPart[x.part] + 1).join(', ')}.`;
}

function renderTable(r: Result): void {
    const body = $('parts-body');
    body.replaceChildren(...r.parts.map((q, i) => {
        const tr = document.createElement('tr');
        if (q.problem) tr.dataset.problem = 'true';
        const placed = r.sheets.placed.find((pl) => r.drawnPart[pl.part] === i);
        const minR = material() ? safeBendRadius(material()!) : 0;
        const note = q.problem ?? (q.leftOff ? 'Left off: narrower than the gap.' : placed?.oversize ? 'Larger than the sheet.' : (q.bendRadius ?? Infinity) < minR ? `Bends to ${mm(q.bendRadius!)} mm.` : '');
        const k = q.kernel, kernelText = !q.surface || q.leftOff ? '' : !k ? '…' : k.exact ? 'Exact' : k.reason ? `Not built: ${k.reason}` : `Strain ${k.strain.toExponential(1)}`;
        const row = [[String(i + 1), false], [q.flat ? `${mm(q.size[0])} × ${mm(q.size[1])}` : '–', true], [q.flat ? mm(q.deviation) : '–', true], [kernelText, false], [note, false]] as const;
        for (const [k, [text, num]] of row.entries()) {
            const td = document.createElement('td');
            td.textContent = text;
            if (k === 0) {
                const sw = document.createElement('span');
                sw.className = 'swatch';
                sw.style.background = `var(${partColor(r.regionColor[q.region])})`;
                td.prepend(sw);
            }
            if (num) td.className = 'house-num';
            tr.append(td);
        }
        return tr;
    }));
}

/** The model as read, drawn once per model, size and sharp-edge angle. */
let previewOf: { mesh: TriMesh; unit: number; sharp: number; d: MeshDrawing } | null = null;
function preview(m: TriMesh): MeshDrawing {
    const unit = params().unit, sharp = Number($<HTMLInputElement>('sharp').value);
    if (previewOf?.mesh !== m || previewOf.unit !== unit || previewOf.sharp !== sharp) previewOf = { mesh: m, unit, sharp, d: meshPreview(unit === 1 ? m : scaleMesh(m, unit), sharp) };
    return previewOf.d;
}

function render(): void {
    const r = result;
    document.querySelectorAll<HTMLButtonElement>('[data-show]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.show === show)));
    const flat = show === 'sheets';
    flatPane.hidden = !flat;
    viewHost.hidden = flat;
    // The camera's tools only where there is a camera.
    document.querySelector<HTMLElement>('.view-tools')!.style.display = flat ? 'none' : '';
    if (!r) {
        // No parts yet (the worker is making them): the model as read, framed, so the view is never empty.
        flatPane.replaceChildren();
        if (!flat && mesh) {
            const base = preview(mesh);
            const built = live?.built.filter((b) => b.info.tris?.length).map((b) => ({ index: b.index, tris: b.info.tris! })) ?? [];
            // The model tinted by its regions; once the kernel builds parts, its ink alone with the parts on it.
            if (built.length) view.setMeshes([inkOnly(base), builtDrawing(built)], true);
            else view.setMeshes([live?.tint ? tinted(base, live.tint) : base]);
            if (fitNext) { view.fit(); fitNext = false; }
        }
        return;
    }
    if (flat) {
        flatPane.replaceChildren(...Array.from({ length: r.sheets.count }, (_, s) => {
            const fig = document.createElement('figure');
            fig.innerHTML = sheetSvg(r.sheetParts, r.sheets, s, false);
            const cap = document.createElement('figcaption');
            const n = r.sheets.placed.filter((pl) => pl.sheet === s).length;
            cap.textContent = `Sheet ${s + 1} of ${r.sheets.count}: ${n} part${n === 1 ? '' : 's'}, ${r.sheets.width} × ${r.sheets.height} mm`;
            fig.append(cap);
            return fig;
        }));
        return;
    }
    view.setMeshes([show === 'model' ? modelDrawing(r) : partsDrawing(r, DEFAULTS.minFoldDeg)]);
    if (fitNext) { view.fit(); fitNext = false; }
}

document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.view === 'fit') view.fit(); else view.setView(b.dataset.view as ViewName);
}));
document.querySelectorAll<HTMLButtonElement>('[data-show]').forEach((b) => b.addEventListener('click', () => { show = b.dataset.show as Show; render(); }));
const projection = $<HTMLButtonElement>('projection');
projection.addEventListener('click', () => {
    const on = projection.getAttribute('aria-pressed') !== 'true';
    projection.setAttribute('aria-pressed', String(on));
    view.setParallel(on);
});
document.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (e.key === 'Escape' && busy) { cancel(); return; }
    if (k === 'm') { show = 'model'; render(); } else if (k === 'p') { show = 'parts'; render(); } else if (k === 'l') { show = 'sheets'; render(); }
    else if (k === 'f') view.fit(); else if (k === '1') view.setView('top'); else if (k === '2') view.setView('front'); else if (k === '3') view.setView('iso');
});

function download(name: string, text: string | Uint8Array<ArrayBuffer>, type: string): void {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement('a');
    a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const baseName = (): string => (meshName.replace(/\.[^.]+$/, '') || 'parts').replace(/[^\w-]+/g, '-');
// Every sheet file is written by the kernel (loaded when first asked for): DXF by kernel-dxf, SVG and PDF by its page writers.
$('export-dxf').addEventListener('click', async () => {
    if (!result) return;
    const r = result, { toDxfKernel } = await import('./core/dxfKernel');
    download(`${baseName()}-sheets.dxf`, toDxfKernel(r.sheetParts, r.sheets, 50), 'application/dxf');
});
$('export-pdf').addEventListener('click', async () => {
    if (!result) return;
    const r = result, [{ paperPagesPDF }, { sheetPages }] = await Promise.all([import('@commonplace-technologies/kernel'), import('./core/sheetPages')]);
    const pdf = paperPagesPDF(sheetPages(r.sheetParts, r.sheets), `${baseName()} · sheets`);
    download(`${baseName()}-sheets.pdf`, Uint8Array.from(pdf, (c) => c.charCodeAt(0)), 'application/pdf');
});
$('export-book').addEventListener('click', () => {
    if (!result) return;
    const button = $<HTMLButtonElement>('export-book');
    button.disabled = true;
    say('Drawing the assembly book…');
    const w = new Worker(new URL('./bookWorker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<{ pdf?: Uint8Array<ArrayBuffer>; pages?: number; exact?: number; parts?: number; error?: string }>) => {
        w.terminate(); button.disabled = false;
        if (e.data.pdf) { download(`${baseName()}-assembly.pdf`, e.data.pdf, 'application/pdf'); say(`Assembly book: ${e.data.pages} pages, views drawn by the kernel (${e.data.exact} of ${e.data.parts} parts as exact faces).`); }
        else say(`The assembly book failed: ${e.data.error}`);
    };
    w.postMessage({ result, title: meshName.replace(/\.[^.]+$/, '') || 'Parts', material: materialSelect.value });
});
$('export-svg').addEventListener('click', async () => {
    if (!result) return;
    const r = result, [{ paperPageSVG }, { sheetPages }] = await Promise.all([import('@commonplace-technologies/kernel'), import('./core/sheetPages')]);
    sheetPages(r.sheetParts, r.sheets).forEach((page, s) => download(`${baseName()}-sheet-${s + 1}.svg`, paperPageSVG(page), 'image/svg+xml'));
});

function open(name: string, m: TriMesh, units?: string, parts?: number, up?: 'y' | 'z'): void {
    source = m; meshName = name; fitNext = true;
    if (up) $<HTMLSelectElement>('up').value = up;
    orient();
    $('file-name').textContent = name;
    if (units) $<HTMLSelectElement>('units').value = units;
    if (parts !== undefined) { const p = $<HTMLInputElement>('parts'); p.value = String(parts); p.dispatchEvent(new Event('input')); }
    scale = 1;
    fitGapToSize();
    showSize();
    // The last model's parts and readouts go; the new model shows at once while its parts are made.
    result = null; live = null;
    for (const id of ['ro-parts', 'ro-sheets', 'ro-gap', 'ro-tris']) $(id).textContent = '–';
    $('ro-checks').textContent = '';
    $('parts-body').replaceChildren(); $('totals').replaceChildren(); $('too-tight').hidden = true;
    kernelLine = ''; renderKernelLine();
    render();
    schedule();
}

async function openFile(file: File): Promise<void> {
    try {
        open(file.name, readMeshFile(file.name, await file.arrayBuffer()), undefined, 0);
        $<HTMLSelectElement>('sample').selectedIndex = -1;
    } catch (e) { say((e as Error).message, true); }
}
$<HTMLInputElement>('file').addEventListener('change', (e) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (f) void openFile(f);
});
const drop = $('drop');
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('dragging'); });
drop.addEventListener('dragleave', () => drop.classList.remove('dragging'));
drop.addEventListener('drop', (e) => {
    e.preventDefault(); drop.classList.remove('dragging');
    const f = e.dataTransfer?.files[0];
    if (f) void openFile(f);
});

/** Scanned and classic models, fetched when picked, Y-up, scaled to 200 mm on their longest side. */
const MODELS: { name: string; file: string; url: string; parts: number }[] = [
    { name: 'Utah teapot', file: 'teapot.obj', url: teapotUrl, parts: 60 },
    { name: 'Stanford bunny', file: 'stanford-bunny.obj', url: bunnyUrl, parts: 32 },
];
async function openModel(m: (typeof MODELS)[number]): Promise<void> {
    say(`Loading ${m.name}…`);
    try {
        const res = await fetch(m.url);
        if (!res.ok) throw new Error(`${m.name} did not load (${res.status}).`);
        const raw = readMeshFile(m.file, await res.arrayBuffer());
        open(m.name, scaleMesh(raw, 200 / Math.max(...bounds(raw).size)), '1', m.parts, 'y');
    } catch (e) { say((e as Error).message, true); }
}
const sample = $<HTMLSelectElement>('sample');
sample.append(...SAMPLES.map((s, i) => new Option(s.name, String(i))), ...MODELS.map((m, i) => new Option(m.name, `m${i}`)));
sample.addEventListener('change', () => {
    if (sample.value.startsWith('m')) { void openModel(MODELS[Number(sample.value.slice(1))]); return; }
    const s = SAMPLES[Number(sample.value)]; open(s.name, s.make(), '1', s.parts, 'z');
});
open(SAMPLES[0].name, SAMPLES[0].make(), '1', SAMPLES[0].parts, 'z');
