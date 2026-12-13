/**
 * The page's fitted parts through the Commonplace kernel: each single-piece
 * part is built as one exact kernel face (`kernelBridge.ts`) and laid flat
 * by the kernel's `unfold`, which says whether the flat part is exact. The
 * kernel's own triangles of the face come back for the Parts view.
 */
import { kernelPiece, kernelReady } from './kernelBridge';
import type { PartResult } from './pipeline';
import { vtx, type MeshTopology } from './mesh';

export interface KernelPartInfo {
    /** Laid flat with every length as on the surface. */
    exact: boolean;
    /** Largest edge-length strain the kernel measured (0 when exact). */
    strain: number;
    /** Flat area by the kernel, mm². */
    area: number;
    /** Faces the part went to the kernel as (strips of a part that turns past a third of a turn). */
    strips: number;
    /** A folded net: how many pieces it went to the kernel as. */
    pieces?: number;
    /** The kernel's triangles of the exact face, x y z mm, three points a triangle. */
    tris?: Float32Array;
    /** Why the kernel did not build it. */
    reason?: string;
}

const area = (l: [number, number][]): number => { let a = 0; for (let i = 0; i < l.length; i++) { const p = l[i], q = l[(i + 1) % l.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };

/** The kernel's triangles turned to face the way the piece's outline (in the model's own order) does: the face's front is its rails', not the model's. */
function facing(t: Float32Array, loop: [number, number, number][]): Float32Array {
    const ref = [0, 0, 0];
    for (let i = 0; i < loop.length; i++) {
        const a = loop[i], b = loop[(i + 1) % loop.length];
        ref[0] += (a[1] - b[1]) * (a[2] + b[2]); ref[1] += (a[2] - b[2]) * (a[0] + b[0]); ref[2] += (a[0] - b[0]) * (a[1] + b[1]);
    }
    let d = 0;
    for (let j = 0; j + 8 < t.length; j += 9) {
        const u = [t[j + 3] - t[j], t[j + 4] - t[j + 1], t[j + 5] - t[j + 2]], v = [t[j + 6] - t[j], t[j + 7] - t[j + 1], t[j + 8] - t[j + 2]];
        d += ref[0] * (u[1] * v[2] - u[2] * v[1]) + ref[1] * (u[2] * v[0] - u[0] * v[2]) + ref[2] * (u[0] * v[1] - u[1] * v[0]);
    }
    if (d >= 0) return t;
    const out = Float32Array.from(t);
    for (let j = 0; j + 8 < t.length; j += 9) for (let k = 0; k < 3; k++) { out[j + 3 + k] = t[j + 6 + k]; out[j + 6 + k] = t[j + 3 + k]; }
    return out;
}

/** Every part's kernel build, in order (`undefined` for a part that is left off or has no flat). */
export async function kernelParts(parts: PartResult[], top: MeshTopology): Promise<(KernelPartInfo | undefined)[]> {
    await kernelReady();
    const out: (KernelPartInfo | undefined)[] = [];
    for (const q of parts) {
        if (!q.flat || q.leftOff || !q.surface) { out.push(undefined); continue; }
        const no = (reason: string): KernelPartInfo => ({ exact: false, strain: 0, area: 0, strips: 0, reason });
        // A folded net goes piece by piece, each on its own surface; the part is exact when every piece is.
        // A hole goes in as an inner loop: its corners on the model, from the part's unthinned loops.
        const holes = (q.glue ?? []).slice(1).map((g) => g.v.map((v) => vtx(top.mesh, v)));
        const pieces = q.members ?? [{ surface: q.surface, loop: q.outline.points.map((p) => p.p), flat: q.flat, holes }];
        try {
            let exact = true, strain = 0, a = 0, strips = 0, why = '';
            const tris: Float32Array[] = [];
            for (const m of pieces) {
                const r = await kernelPiece(m.loop, m.flat, m.surface, 0.001, true, m.holes);
                if (!r.ok) { why = pieces.length > 1 ? `a piece of its net: ${r.reason}` : r.reason; break; }
                exact &&= r.piece.exact; strain = Math.max(strain, r.piece.strain); strips += r.piece.strips;
                a += r.piece.loops.reduce((t, l, i) => t + (i > 0 && m.holes.length ? -1 : 1) * Math.abs(area(l)), 0); // a holed piece is one face: its loops after the first are holes
                if (r.piece.tris) tris.push(facing(r.piece.tris, m.loop));
            }
            if (why) { out.push(no(why)); continue; }
            const all = new Float32Array(tris.reduce((n, t) => n + t.length, 0));
            let at = 0; for (const t of tris) { all.set(t, at); at += t.length; }
            out.push({ exact, strain, area: a, strips, tris: all, ...(pieces.length > 1 ? { pieces: pieces.length } : {}) });
        } catch (e) { out.push(no(`the kernel failed: ${(e as Error).message}`)); }
    }
    return out;
}
