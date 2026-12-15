/**
 * The run log, opened from the status bar: every run's stages with how long
 * each took, what it ended with, and every call it made into the
 * Commonplace kernel, kept after the run (and across runs) for review.
 * The list keeps its latest rows; `text()` has the whole log, for saving.
 */
import type { KernelCall } from './core/progress';

type Kind = 'run' | 'stage' | 'kernel' | 'result' | 'error' | 'note';

/** Rows kept in the list (a bunny run makes about 11,000 kernel calls); the saved text keeps every line. */
const ROWS_SHOWN = 6000;
const LINES_KEPT = 300_000;

const secs = (ms: number): string => `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;

export class RunLog {
    /** The run's start on the page's clock; stage and call times come on the worker's, from its own start. */
    private started = 0;
    private lines: string[] = [];
    private stageRow: { text: HTMLSpanElement; name: string; at: number; detail?: string; total?: number } | null = null;
    private runs = 0;

    constructor(private readonly list: HTMLOListElement, private readonly scroller: HTMLElement) {}

    /** A new run: a heading with the time of day, and the run clock starts. */
    run(title: string): void {
        this.endStage();
        this.started = performance.now();
        this.runs++;
        const at = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        this.rows([{ kind: 'run', time: at, text: `Run ${this.runs}: ${title}` }]);
    }

    /** A stage at `at` ms into the run; the one before it ends there. A repeat of the current stage only updates its detail. */
    stage(name: string, at: number, detail?: string, total?: number): void {
        if (this.stageRow?.name === name) {
            if (detail) { this.stageRow.detail = detail; this.stageRow.text.textContent = `${name}: ${detail}`; }
            return;
        }
        this.endStage(at);
        const [text] = this.rows([{ kind: 'stage', time: clock(at), text: detail ? `${name}: ${detail}` : name }]);
        this.stageRow = { text, name, at, detail, total };
    }

    /** The current stage ends at `at` ms into the run (now, if not given): its row says how long it took. */
    endStage(at = performance.now() - this.started): void {
        const s = this.stageRow;
        if (!s) return;
        this.stageRow = null;
        // A counted stage shows its count; a stage that reports in words, its last words.
        const what = s.total ? `${s.name}, ${s.total} in all` : s.detail ? `${s.name}: ${s.detail}` : s.name;
        const took = secs(Math.max(0, at - s.at));
        s.text.textContent = `${what} (${took})`;
        this.lines.push(`${''.padStart(9)}${what}: took ${took}`);
    }

    /** A line from the page (a result, an error, a note), at `at` ms into the run (now, if not given). */
    note(text: string, kind: 'result' | 'error' | 'note' = 'note', at = performance.now() - this.started): void {
        if (kind !== 'note') this.endStage(at);
        this.rows([{ kind, time: clock(at), text }]);
    }

    /** Kernel calls, each at its own time in the run. */
    calls(calls: readonly KernelCall[]): void {
        this.rows(calls.map((c) => ({
            kind: 'kernel' as const, time: clock(c.at ?? 0), fail: !c.ok,
            text: `${c.part === undefined ? '' : `part ${c.part + 1} · `}${c.call} · ${c.ms < 10 ? c.ms.toFixed(1) : c.ms.toFixed(0)} ms · ${c.result}`,
        })));
    }

    /** The whole log as text, one line a row. */
    text(): string { return this.lines.join('\n') + '\n'; }

    clear(): void { this.list.replaceChildren(); this.lines = []; this.stageRow = null; }

    private rows(rows: { kind: Kind; time: string; text: string; fail?: boolean }[]): HTMLSpanElement[] {
        // One layout read and one append a batch: a bunny run sends thousands of calls.
        const sc = this.scroller;
        const atEnd = sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 8;
        const frag = document.createDocumentFragment();
        const texts = rows.map(({ kind, time, text, fail }) => {
            const li = document.createElement('li');
            li.className = `log-${kind}`;
            if (fail) li.dataset.fail = 'true';
            const t = document.createElement('span'), x = document.createElement('span');
            t.className = 'log-time'; t.textContent = time;
            x.className = 'log-text'; x.textContent = text;
            li.append(t, x);
            frag.append(li);
            this.lines.push(`${time.padStart(8)} ${kind === 'run' ? '== ' : kind === 'kernel' ? '  k ' : ''}${text}${fail ? '  [refused]' : ''}`);
            return x;
        });
        this.list.append(frag);
        for (let extra = this.list.children.length - ROWS_SHOWN; extra > 0; extra--) this.list.firstElementChild!.remove();
        if (this.lines.length > LINES_KEPT) this.lines.splice(0, this.lines.length - LINES_KEPT);
        if (atEnd) sc.scrollTop = sc.scrollHeight;
        return texts;
    }
}

const clock = (ms: number): string => `+${(ms / 1000).toFixed(1)} s`;

/** A run's kernel calls in one line: how many, the time in the kernel, and per function. */
export function callsSummary(calls: readonly KernelCall[]): string {
    if (!calls.length) return '';
    const by = new Map<string, { n: number; ms: number }>();
    let ms = 0, failed = 0;
    for (const c of calls) { const b = by.get(c.call) ?? { n: 0, ms: 0 }; b.n++; b.ms += c.ms; by.set(c.call, b); ms += c.ms; if (!c.ok) failed++; }
    return `Kernel: ${calls.length} call${calls.length === 1 ? '' : 's'}, ${secs(ms)} in the kernel${failed ? `, ${failed} refused` : ''}: ${[...by].map(([k, b]) => `${k} ×${b.n} (${secs(b.ms)})`).join(', ')}.`;
}
