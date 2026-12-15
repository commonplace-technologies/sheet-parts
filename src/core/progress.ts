/**
 * What a long run reports as it goes (`pipeline.ts` `run`): the stage it is
 * in, how far through it, the model tinted by its current regions, and each
 * part as the kernel builds it. The worker passes these to the page.
 */
import type { KernelPartInfo } from './kernelParts';

export interface Progress {
    /** The stage, in a few words ("Fitting charts"). */
    stage: string;
    /** How far through the stage: `done` of `total`. */
    done?: number;
    total?: number;
    /** What the stage is at, in words, shown in place of `done` of `total` ("412 charts from 2961 seeds"). */
    detail?: string;
    /** When, ms since the run began (the worker's clock; the worker sets it). */
    at?: number;
    /** The input mesh's triangles tinted by their region: a categorical color index per triangle. */
    tint?: Uint8Array;
    /** A part the kernel has just built: its index among the parts (as the table numbers them, from 0), and what it made. */
    part?: { index: number; info: KernelPartInfo };
}

export type OnProgress = (p: Progress) => void;

/** One call into the Commonplace kernel, as `kernelBridge.ts` made it. */
export interface KernelCall {
    /** The kernel function called. */
    call: string;
    /** The part it was for (from 0, as the table numbers them), when it was for one. */
    part?: number;
    ms: number;
    /** When it began: the worker's `performance.now()`, then ms since the run began once the worker passes it on. */
    at?: number;
    ok: boolean;
    /** What it gave back, in a few words. */
    result: string;
}
