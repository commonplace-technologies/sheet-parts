/**
 * The run log, opened from the status bar: every run's stages with how long
 * each took, what it ended with, and every call it made into the
 * Commonplace kernel, kept after the run (and across runs) for review.
 *
 * Related lines fold: a run folds into its heading (the latest is open), and
 * each stage folds into one row with its total time and its time in the
 * kernel; unfolded, the stage lists its kernel calls and parts, each with
 * its own time. The list keeps the last few runs; `text()` has the whole log.
 */
import type { KernelCall } from './core/progress';

type Kind = 'kernel' | 'result' | 'error' | 'note';

/** Runs kept in the list, and calls listed in one stage (a bunny's chart fitting makes about 10,000). */
const RUNS_SHOWN = 6;
const CALLS_SHOWN = 4000;
const LINES_KEPT = 300_000;

const secs = (ms: number): string => `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;
const clock = (ms: number): string => `+${(ms / 1000).toFixed(1)} s`;

interface Stage {
    name: string; at: number; detail?: string; total?: number;
    summary: HTMLSpanElement; body: HTMLOListElement;
    calls: number; kernelMs: number; parts: number; dropped: number; took?: number;
}
interface Run { summary: HTMLSpanElement; details: HTMLDetailsElement; body: HTMLOListElement; title: string; ended: boolean }

export class RunLog {
    /** The run's start on the page's clock; stage and call times come on the worker's, from its own start. */
    private started = 0;
    private lines: string[] = [];
    private runRow: Run | null = null;
    private stageRow: Stage | null = null;
    private runs = 0;

    constructor(private readonly list: HTMLOListElement, private readonly scroller: HTMLElement) {}

    /** A new run: a heading with the time of day, open; the runs before it fold. */
    run(title: string): void {
        this.endRun();
        for (const d of this.list.querySelectorAll<HTMLDetailsElement>(':scope > li > details')) d.open = false;
        this.started = performance.now();
        this.runs++;
        const at = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
        const t = `Run ${this.runs}: ${title}`;
        const { details, summary, body } = this.group(this.list, 'log-run', at, t, true);
        this.runRow = { details, summary, body, title: t, ended: false };
        this.lines.push(`${at.padStart(11)} == ${t}`);
        while (this.list.children.length > RUNS_SHOWN) this.list.firstElementChild!.remove();
    }

    /** The run has ended: the current stage closes, and the heading says how long the run took. */
    endRun(at = performance.now() - this.started): void {
        this.endStage(at);
        const r = this.runRow;
        if (!r || r.ended) return;
        r.ended = true;
        r.summary.textContent = `${r.title} (${secs(at)})`;
        this.lines.push(`${clock(at).padStart(11)} == run took ${secs(at)}`);
    }

    /** A stage at `at` ms into the run; the one before it ends there. A repeat of the current stage only updates its detail. */
    stage(name: string, at: number, detail?: string, total?: number): void {
        if (this.stageRow?.name === name) {
            if (detail) this.stageRow.detail = detail;
            this.paint(this.stageRow);
            return;
        }
        this.endStage(at);
        const { summary, body } = this.group(this.parent(), 'log-stage', clock(at), name, false);
        this.stageRow = { name, at, detail, total, summary, body, calls: 0, kernelMs: 0, parts: 0, dropped: 0 };
        this.paint(this.stageRow);
        this.lines.push(`${clock(at).padStart(11)} ${name}`);
    }

    /** The current stage ends at `at` ms into the run (now, if not given): its row says how long it took. */
    endStage(at = performance.now() - this.started): void {
        const s = this.stageRow;
        if (!s) return;
        this.stageRow = null;
        s.took = Math.max(0, at - s.at);
        this.paint(s);
        this.lines.push(`${''.padStart(12)}${s.summary.textContent}`);
    }

    /** A stage's folded row: its name and last words, how long it took (or is taking), and its kernel calls. */
    private paint(s: Stage): void {
        const what = s.took !== undefined && s.total ? `${s.name}, ${s.total} in all` : s.detail ? `${s.name}: ${s.detail}` : s.name;
        const bits = [
            s.took !== undefined ? secs(s.took) : '',
            s.parts ? `${s.parts} part${s.parts === 1 ? '' : 's'}` : '',
            s.calls ? `${s.calls} kernel call${s.calls === 1 ? '' : 's'}, ${secs(s.kernelMs)} in the kernel` : '',
        ].filter(Boolean);
        s.summary.textContent = bits.length ? `${what} (${bits.join(' · ')})` : what;
        s.summary.closest('li')!.classList.toggle('log-empty', !s.body.children.length && !s.calls && !s.parts);
    }

    /** A line from the page (a result, an error, a note), at `at` ms into the run (now, if not given). */
    note(text: string, kind: 'result' | 'error' | 'note' = 'note', at = performance.now() - this.started): void {
        if (kind === 'result' || kind === 'error') this.endStage(at);
        this.rows(this.parent(), [{ kind, time: clock(at), text }]);
    }

    /** A part the kernel has built (`index` from 0): a fold in its stage that takes in the part's calls listed so far. */
    part(index: number, text: string, at: number): void {
        const s = this.stageRow;
        if (!s) { this.note(text, 'note', at); return; }
        s.parts++;
        this.paint(s);
        const mine = [...s.body.querySelectorAll<HTMLLIElement>(`:scope > li.log-kernel[data-part="${index}"]`)];
        const { summary, body } = this.group(s.body, 'log-part', clock(at), mine.length ? `${text} (${mine.length} kernel call${mine.length === 1 ? '' : 's'})` : text, false);
        body.append(...mine);
        summary.closest('li')!.classList.toggle('log-empty', !mine.length);
        this.lines.push(`${clock(at).padStart(11)}     ${text}`);
    }

    /** Kernel calls, each at its own time, in the stage they were made in. */
    calls(calls: readonly KernelCall[]): void {
        if (!calls.length) return;
        const s = this.stageRow;
        if (s) { s.calls += calls.length; for (const c of calls) s.kernelMs += c.ms; this.paint(s); }
        this.rows(s ? s.body : this.parent(), calls.map((c) => ({
            kind: 'kernel' as const, time: clock(c.at ?? 0), fail: !c.ok, part: c.part,
            text: `${c.part === undefined ? '' : `part ${c.part + 1} · `}${c.call} · ${c.ms < 10 ? c.ms.toFixed(1) : c.ms.toFixed(0)} ms · ${c.result}`,
        })));
        // A stage lists its latest calls; the saved log has them all.
        if (s && s.body.children.length > CALLS_SHOWN) {
            const extra = s.body.children.length - CALLS_SHOWN;
            const first = s.body.firstElementChild as HTMLLIElement;
            const marker = first.classList.contains('log-dropped') ? first : null;
            for (let i = 0; i < extra + (marker ? 0 : 1); i++) (marker ? marker.nextElementSibling! : s.body.firstElementChild!).remove();
            s.dropped += extra + (marker ? 0 : 1);
            const m = marker ?? s.body.insertBefore(document.createElement('li'), s.body.firstChild);
            m.className = 'log-dropped';
            m.textContent = `${s.dropped} earlier calls are in the saved log.`;
        }
    }

    /** The whole log as text, one line a row. */
    text(): string { return this.lines.join('\n') + '\n'; }

    clear(): void { this.list.replaceChildren(); this.lines = []; this.stageRow = null; this.runRow = null; }

    /** Fold or unfold every stage (and run). */
    foldAll(open: boolean): void {
        for (const d of this.list.querySelectorAll<HTMLDetailsElement>('details')) d.open = open;
    }

    private parent(): HTMLOListElement { return this.runRow?.body ?? this.list; }

    private group(into: HTMLOListElement, cls: string, time: string, text: string, open: boolean): { details: HTMLDetailsElement; summary: HTMLSpanElement; body: HTMLOListElement } {
        const li = document.createElement('li'), details = document.createElement('details'), sum = document.createElement('summary');
        li.className = cls;
        details.open = open;
        const t = document.createElement('span'), x = document.createElement('span');
        t.className = 'log-time'; t.textContent = time;
        x.className = 'log-text'; x.textContent = text;
        sum.append(t, x);
        const body = document.createElement('ol');
        body.className = 'log-body';
        details.append(sum, body);
        li.append(details);
        this.keepEnd(() => into.append(li));
        return { details, summary: x, body };
    }

    private rows(into: HTMLOListElement, rows: { kind: Kind; time: string; text: string; fail?: boolean; part?: number }[]): void {
        const frag = document.createDocumentFragment();
        for (const { kind, time, text, fail, part } of rows) {
            const li = document.createElement('li');
            li.className = `log-${kind}`;
            if (fail) li.dataset.fail = 'true';
            if (part !== undefined) li.dataset.part = String(part);
            const t = document.createElement('span'), x = document.createElement('span');
            t.className = 'log-time'; t.textContent = time;
            x.className = 'log-text'; x.textContent = text;
            li.append(t, x);
            frag.append(li);
            this.lines.push(`${time.padStart(11)} ${kind === 'kernel' ? '    ' : ''}${text}${fail ? '  [refused]' : ''}`);
        }
        if (this.lines.length > LINES_KEPT) this.lines.splice(0, this.lines.length - LINES_KEPT);
        this.keepEnd(() => into.append(frag));
    }

    /** Add rows, and stay at the end of the list if it was there (one layout read a batch). */
    private keepEnd(add: () => void): void {
        const sc = this.scroller;
        const atEnd = sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 8;
        add();
        if (atEnd) sc.scrollTop = sc.scrollHeight;
    }
}

/** A run's kernel calls in one line: how many, the time in the kernel, and per function. */
export function callsSummary(calls: readonly KernelCall[]): string {
    if (!calls.length) return '';
    const by = new Map<string, { n: number; ms: number }>();
    let ms = 0, failed = 0;
    for (const c of calls) { const b = by.get(c.call) ?? { n: 0, ms: 0 }; b.n++; b.ms += c.ms; by.set(c.call, b); ms += c.ms; if (!c.ok) failed++; }
    return `Kernel: ${calls.length} call${calls.length === 1 ? '' : 's'}, ${secs(ms)} in the kernel${failed ? `, ${failed} refused` : ''}: ${[...by].map(([k, b]) => `${k} ×${b.n} (${secs(b.ms)})`).join(', ')}.`;
}
