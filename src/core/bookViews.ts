/**
 * The assembly book's views drawn by the Commonplace kernel (`viewDrawing`):
 * each part as the exact kernel faces it is cut as (`kernelBridge.ts`),
 * hidden lines and surfaces removed in object space, curved silhouettes as
 * the rulings they are. A part the kernel does not build goes in as its
 * triangles, one flat face each, so it still hides what is behind it.
 */
import { loadMesh, viewDrawing, viewStyles } from '@commonplace-technologies/kernel';
import { kernelReady, partDocument } from './kernelBridge';
import { vtx } from './mesh';
import type { Result } from './pipeline';
import type { V2, V3 } from './vec';

type Mesh = Extract<Parameters<typeof viewDrawing>[0], readonly unknown[]>[number]['mesh'];
type Drawing = ReturnType<typeof viewDrawing>;

/** Per drawn part: its kernel meshes, and whether they are its exact faces (else its triangles). */
export interface PartBodies { meshes: Mesh[]; exact: boolean }

/** A welded mesh document of flat triangle faces (`pos`, 9 numbers a triangle). */
function triangleDocument(pos: ArrayLike<number>): object {
    const at = new Map<string, number>(), verts: number[][] = [], tri: number[] = [];
    for (let i = 0; i < pos.length / 3; i++) {
        const p = [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]], key = p.map((x) => x.toFixed(5)).join(',');
        let v = at.get(key);
        if (v === undefined) { v = verts.length; at.set(key, v); verts.push(p); }
        tri.push(v);
    }
    interface He { id: string; vertex: string; next?: string; prev?: string; twin?: string; face?: string; isSoft?: boolean }
    const he = new Map<string, He>(), byEdge = new Map<string, string>(), faces: object[] = [], out = new Map<number, string>();
    for (let t = 0; t < tri.length / 3; t++) {
        const vs = [tri[3 * t], tri[3 * t + 1], tri[3 * t + 2]];
        if (vs[0] === vs[1] || vs[1] === vs[2] || vs[0] === vs[2]) continue;
        // A triangle that would make an edge non-manifold is left out.
        if ([0, 1, 2].some((k) => byEdge.has(`${vs[k]},${vs[(k + 1) % 3]}`))) continue;
        const ids = [0, 1, 2].map((k) => `h${t}_${k}`);
        for (let k = 0; k < 3; k++) {
            he.set(ids[k], { id: ids[k], vertex: `v${vs[(k + 1) % 3]}`, next: ids[(k + 1) % 3], prev: ids[(k + 2) % 3], face: `f${t}` });
            byEdge.set(`${vs[k]},${vs[(k + 1) % 3]}`, ids[k]);
            if (!out.has(vs[k])) out.set(vs[k], ids[k]);
        }
        faces.push({ id: `f${t}`, outerLoop: ids[0], innerLoops: [], surface: { kind: 'planar' } });
    }
    const open: He[] = [];
    for (const [key, id] of byEdge) {
        const [a, b] = key.split(','), h = he.get(id)!, twin = byEdge.get(`${b},${a}`);
        // Sides between two triangles are soft: the view draws no line there, only the part's outline.
        if (twin) { h.twin = twin; h.isSoft = true; }
        else { const o: He = { id: `o${id}`, vertex: `v${a}`, twin: id }; h.twin = o.id; he.set(o.id, o); open.push(o); }
    }
    // An open side's next: turn about the vertex it ends at, through the faces, to the next open side.
    for (const o of open) {
        let y = he.get(he.get(o.twin!)!.prev!)!;
        for (let guard = 0; guard < 4096; guard++) {
            const tw = he.get(y.twin!)!;
            if (!tw.face) { o.next = tw.id; tw.prev = o.id; break; }
            y = he.get(tw.prev!)!;
        }
    }
    return {
        format: 'commonplace-kernel-mesh', formatVersion: '2026-05-06',
        mesh: { vertices: verts.map((position, i) => ({ id: `v${i}`, position, halfEdge: out.get(i) })).filter((v) => v.halfEdge), halfEdges: [...he.values()], faces },
    };
}

/**
 * Every drawn part as kernel meshes: its exact faces where the kernel
 * builds them, else its triangles from the Parts view (`tris`, per drawn
 * part, 9 numbers a triangle).
 */
export async function partBodies(r: Result, tris: Float64Array[]): Promise<PartBodies[]> {
    await kernelReady();
    return r.drawnPart.map((pi, k) => {
        const q = r.parts[pi];
        if (q.flat && q.surface) {
            const holes = (q.glue ?? []).slice(1).map((g) => g.v.map((v) => vtx(r.top.mesh, v)));
            const pieces = q.members ?? [{ surface: q.surface, loop: q.outline.points.map((p) => p.p), flat: q.flat, holes }];
            const meshes: Mesh[] = [];
            for (const m of pieces) {
                const made = partDocument(m.loop, m.flat, m.surface, 1, m.holes);
                if ('reason' in made) break;
                for (const doc of made.docs) { const l = loadMesh(doc); if (l.ok) meshes.push(l.mesh as Mesh); }
            }
            if (meshes.length && meshes.length >= pieces.length) return { meshes, exact: true };
        }
        const l = tris[k]?.length ? loadMesh(triangleDocument(tris[k])) : null;
        return { meshes: l?.ok ? [l.mesh as Mesh] : [], exact: false };
    });
}

export type Show = 'color' | 'gray' | 'hidden';

/** A kernel view of the parts as `show` says, looking along `dir`, fitted into a box `w` × `h` mm. */
export function kernelView(bodies: PartBodies[], colors: string[], show: Show[], dir: V3, w: number, h: number): { drawing: Drawing; partOf: number[] } {
    const list: { mesh: Mesh; ghost?: boolean }[] = [], partOf: number[] = [];
    bodies.forEach((b, k) => {
        if (show[k] === 'hidden') return;
        for (const mesh of b.meshes) { list.push({ mesh, ...(show[k] === 'gray' ? { ghost: true } : {}) }); partOf.push(k); }
    });
    const style = { ...viewStyles.technical, faces: 'authored' as const, hidden: 'omit' as const, vertexEmphasis: false };
    const drawing = viewDrawing(list, {
        direction: dir, page: { width: w, height: h, margin: 0 }, style,
        faceColors: (_f, body) => colors[partOf[body]] ?? null,
    });
    return { drawing, partOf };
}

/** Where each part's number goes: the visible region of its faces with the most room. */
export function labelPlaces(d: Drawing, partOf: number[]): Map<number, { at: V2; clearance: number }> {
    const best = new Map<number, { at: V2; clearance: number }>();
    for (const f of d.faces) {
        if (f.ghost) continue;
        const k = partOf[f.body], b = best.get(k);
        if (!b || f.clearance > b.clearance) best.set(k, { at: [f.at[0], f.at[1]], clearance: f.clearance });
    }
    return best;
}
