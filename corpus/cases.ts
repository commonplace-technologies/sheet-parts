/** The corpus's cases: the made shapes, then every OBJ or STL in corpus/models/ (or `CORPUS_DIR`), scaled to 200 mm. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { bounds, type TriMesh } from '../src/core/mesh';
import { readMeshFile } from '../src/core/obj';
import { scaleMesh } from '../src/core/pipeline';
import { SHAPES } from './shapes';

export const SIZE = 200;
export const here = path.dirname(new URL(import.meta.url).pathname);
const modelsDir = process.env.CORPUS_DIR ?? path.join(here, 'models');

export interface Case { name: string; kind: string; load: () => TriMesh }

const files = existsSync(modelsDir) ? readdirSync(modelsDir).filter((f) => /\.(obj|stl)$/i.test(f)).sort() : [];
const all: Case[] = [
    ...SHAPES.map((s) => ({ name: s.name, kind: `made: ${s.note}`, load: s.make })),
    ...files.map((f) => ({ name: f.replace(/\.[^.]+$/, ''), kind: 'file', load: () => { const b = readFileSync(path.join(modelsDir, f)); return readMeshFile(f, b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); } })),
];
/** `CORPUS_ONLY=spot,cow` runs just those. */
const only = process.env.CORPUS_ONLY?.split(',').map((s) => s.trim()).filter(Boolean);
export const CASES = only ? all.filter((c) => only.includes(c.name)) : all;

/** A case's mesh, scaled so its longest side is `SIZE` mm. */
export function scaled(c: Case): TriMesh {
    const raw = c.load();
    return scaleMesh(raw, SIZE / Math.max(...bounds(raw).size));
}
