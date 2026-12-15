/**
 * The page's log of kernel calls: every call sheet-parts makes into the
 * Commonplace kernel (`kernelBridge.ts`, `developable.ts`) goes to
 * `kernelLog.sink`, when one is set, with its time and what it gave back.
 * `part` names the part being built (`kernelParts.ts` sets it).
 */
import type { KernelCall } from './progress';

export const kernelLog: { sink?: (c: KernelCall) => void; part?: number } = {};

/** Run `call` (named `name`) and log it; `result` says what it gave back, and whether that is a success. */
export function logged<T>(name: string, call: () => T, result: (r: T) => [boolean, string]): T {
    if (!kernelLog.sink) return call();
    const t0 = performance.now();
    try {
        const r = call();
        const [ok, text] = result(r);
        kernelLog.sink({ call: name, part: kernelLog.part, ms: performance.now() - t0, at: t0, ok, result: text });
        return r;
    } catch (e) {
        kernelLog.sink({ call: name, part: kernelLog.part, ms: performance.now() - t0, at: t0, ok: false, result: `threw: ${(e as Error).message}` });
        throw e;
    }
}
