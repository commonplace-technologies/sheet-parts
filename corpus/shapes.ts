/** Made shapes whose right answers are known: they lie flat exactly, have a handle, or have one side. */
import type { TriMesh } from '../src/core/mesh';
import { box, tube } from '../src/core/samples';

/** A torus, genus 1: every region that wraps around it has a handle to split. */
export function torus(R: number, r: number, around = 48, across = 24): TriMesh {
    const pos: number[] = [], tri: number[] = [];
    for (let i = 0; i < around; i++) for (let j = 0; j < across; j++) {
        const u = (2 * Math.PI * i) / around, v = (2 * Math.PI * j) / across;
        pos.push((R + r * Math.cos(v)) * Math.cos(u), (R + r * Math.cos(v)) * Math.sin(u), r * Math.sin(v));
    }
    const id = (i: number, j: number): number => (i % around) * across + (j % across);
    for (let i = 0; i < around; i++) for (let j = 0; j < across; j++) tri.push(id(i, j), id(i + 1, j), id(i + 1, j + 1), id(i, j), id(i + 1, j + 1), id(i, j + 1));
    return { pos: Float64Array.from(pos), tri: Uint32Array.from(tri) };
}

/** A Möbius strip: one-sided, so no orientation fits it; it must be cut to lie flat. */
export function mobius(R: number, w: number, around = 96, across = 6): TriMesh {
    const pos: number[] = [], tri: number[] = [];
    for (let i = 0; i < around; i++) for (let j = 0; j <= across; j++) {
        const u = (2 * Math.PI * i) / around, s = w * (j / across - 0.5);
        pos.push((R + s * Math.cos(u / 2)) * Math.cos(u), (R + s * Math.cos(u / 2)) * Math.sin(u), s * Math.sin(u / 2));
    }
    const id = (i: number, j: number): number => i * (across + 1) + j;
    for (let i = 0; i < around; i++) for (let j = 0; j < across; j++) {
        // The last column joins the first upside down.
        const wrap = i + 1 === around;
        const n0 = wrap ? id(0, across - j) : id(i + 1, j), n1 = wrap ? id(0, across - j - 1) : id(i + 1, j + 1);
        tri.push(id(i, j), n0, n1, id(i, j), n1, id(i, j + 1));
    }
    return { pos: Float64Array.from(pos), tri: Uint32Array.from(tri) };
}

/** A cone with its base closed: the side is developable, the apex is a point of high curvature. */
export function cone(r: number, h: number, segments = 48): TriMesh {
    const pos: number[] = [0, 0, h, 0, 0, 0];
    for (let j = 0; j < segments; j++) { const a = (2 * Math.PI * j) / segments; pos.push(r * Math.cos(a), r * Math.sin(a), 0); }
    const tri: number[] = [];
    for (let j = 0; j < segments; j++) { const a = 2 + j, b = 2 + ((j + 1) % segments); tri.push(0, a, b, 1, b, a); }
    return { pos: Float64Array.from(pos), tri: Uint32Array.from(tri) };
}

export const SHAPES: { name: string; make: () => TriMesh; note: string }[] = [
    { name: 'cube', make: () => box(100, 100, 100), note: 'six exact squares' },
    { name: 'open-tube', make: () => tube(50, 150), note: 'developable, no gap' },
    { name: 'cone', make: () => cone(60, 120), note: 'developable side, a closed base' },
    { name: 'torus', make: () => torus(80, 30), note: 'genus 1' },
    { name: 'mobius', make: () => mobius(80, 40), note: 'one-sided' },
];
