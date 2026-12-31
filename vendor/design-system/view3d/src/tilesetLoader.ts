// 3D Tiles content in 3D View's world: fetch a tileset, read its frame
// (`tiles3d.ts`), load every content's glTF and hand back one group in the
// house's axes (X east, Y north, Z up, meters), placed about the app's
// origin. three.js, so not re-exported from `index.ts`; import it by path,
// like `stage.ts`.
//
// glTF is Y-up and 3D Tiles content is Z-up, so each content is turned +90°
// about X (3D Tiles 1.1 §glTF transforms). A content's LINES primitives (a
// tileset's precomputed creases) become fat lines in the material the app
// passes, normally one from `View3D.lineMaterial`, so they draw in the
// stage's pen. Faces keep the material the app passes, or the glTF's own.
//
// Content may be meshopt-compressed (EXT_meshopt_compression, usually with
// KHR_mesh_quantization): a city's tiles shrink about four times on disk and
// three on the wire after gzip, and decode in a few milliseconds each.

import { Group, Matrix4, Mesh, type Material, type Object3D, type LineSegments } from 'three';
import { GLTFLoader, LineSegments2, LineSegmentsGeometry, MeshoptDecoder, type LineMaterial } from 'three-stdlib';
import type { LocalFrame } from './mapFrame';
import { readTileset, type TilesetIndex } from './tiles3d';

export interface LoadTilesetOptions {
    /** The world's frame; the tileset is placed at its origin's offset from this one. */
    frame: LocalFrame;
    /** Material for faces (the glTF's own when omitted). */
    faces?: Material;
    /** Material for LINES primitives (dropped when omitted). */
    lines?: LineMaterial;
    /** Cast and receive shadows (default true). */
    shadows?: boolean;
    fetchImpl?: typeof fetch;
}

export interface LoadedTileset {
    index: TilesetIndex;
    group: Group;
}

/** Load a whole tileset (no refinement) into one group in the frame's world. */
export async function loadTileset(url: string, opts: LoadTilesetOptions): Promise<LoadedTileset> {
    const fetchImpl = opts.fetchImpl ?? fetch;
    const base = new URL(url, typeof location !== 'undefined' ? location.href : 'http://localhost/').href;
    const res = await fetchImpl(base);
    if (!res.ok) throw new Error(`Tileset ${url}: HTTP ${res.status}`);
    const index = readTileset(await res.json(), base);
    const group = new Group();
    group.name = 'tileset';
    // The tileset's ENU frame stands at its own origin; on a tangent-plane map
    // that is a translation from the world's origin (a few km is sub-meter).
    const [ox, oy, oz] = opts.frame.toWorld(index.origin.lon, index.origin.lat, index.origin.height);
    group.position.set(ox, oy, oz);
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder());
    const yUpToZUp = new Matrix4().makeRotationX(Math.PI / 2);
    await Promise.all(index.contents.map(async (c) => {
        const r = await fetchImpl(c.uri);
        if (!r.ok) throw new Error(`Tile ${c.uri}: HTTP ${r.status}`);
        const buffer = await r.arrayBuffer();
        const gltf = await new Promise<{ scene: Group }>((resolve, reject) => loader.parse(buffer, c.uri, resolve as never, reject));
        const tile = new Group();
        tile.matrixAutoUpdate = false;
        tile.matrix.fromArray(c.transform).multiply(yUpToZUp);
        adopt(gltf.scene, opts);
        tile.add(gltf.scene);
        group.add(tile);
    }));
    group.updateMatrixWorld(true);
    return { index, group };
}

/** Restyle a loaded glTF in place: faces to the app's material, LINES to fat lines. */
function adopt(root: Object3D, opts: LoadTilesetOptions): void {
    const shadows = opts.shadows ?? true;
    const swaps: [Object3D, Object3D | null][] = [];
    root.traverse((node) => {
        if ((node as Mesh).isMesh) {
            const mesh = node as Mesh;
            if (opts.faces) mesh.material = opts.faces;
            mesh.castShadow = shadows;
            mesh.receiveShadow = shadows;
        } else if ((node as LineSegments).isLineSegments) {
            const seg = node as LineSegments;
            if (!opts.lines) { swaps.push([seg, null]); return; }
            const g = new LineSegmentsGeometry().setPositions(lineList(seg));
            const fat = new LineSegments2(g, opts.lines);
            fat.position.copy(seg.position);
            fat.quaternion.copy(seg.quaternion);
            fat.scale.copy(seg.scale);
            swaps.push([seg, fat]);
        }
    });
    for (const [old, fresh] of swaps) {
        const parent = old.parent;
        if (!parent) continue;
        parent.remove(old);
        (old as LineSegments).geometry.dispose();
        if (fresh) parent.add(fresh);
    }
}

/**
 * A LINES primitive's segments as a flat xyz list, indexed or not. Read
 * through the accessor, never its raw array: a meshopt tile's positions are
 * quantized (normalized integers, maybe interleaved), and only `getX`
 * dequantizes them.
 */
function lineList(seg: LineSegments): Float32Array {
    const pos = seg.geometry.getAttribute('position');
    const idx = seg.geometry.getIndex();
    const count = idx ? idx.count : pos.count;
    const out = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
        const v = idx ? idx.getX(i) : i;
        out[i * 3] = pos.getX(v);
        out[i * 3 + 1] = pos.getY(v);
        out[i * 3 + 2] = pos.getZ(v);
    }
    return out;
}
