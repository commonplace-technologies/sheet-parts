// Trees in 3D View's world: a pre-grown library (`treeLibrary.ts`) stood at
// an inventory's sites. three.js, so not re-exported from `index.ts`; import
// it by path, like `stage.ts`.
//
// A tree is line art, as a building's edges are: its branches are hairlines
// in the house's ink, one draw call per pre-grown tree, each instance turned
// and scaled on the GPU. Its crown is a squashed sphere that only casts
// shadow (never drawn, never in the depth buffer), so the trees throw
// shade on the ground and on the buildings the way canopy does.

import {
    BufferGeometry, Color, Float32BufferAttribute, Group, IcosahedronGeometry, InstancedBufferAttribute,
    InstancedBufferGeometry, InstancedMesh, LineBasicMaterial, LineSegments, Matrix4, MeshBasicMaterial,
    Quaternion, Vector3, type ColorRepresentation,
} from 'three';
import { placeTrees, type TreeLibrary, type TreeSite } from './treeLibrary';

export interface TreesOptions {
    /** Branch ink. */
    color: ColorRepresentation;
    /** The form a taxon the library does not know draws as (its first form when omitted). */
    fallback?: string;
    /** Crowns cast shadow (default true). */
    shadows?: boolean;
}

export interface Trees {
    group: Group;
    /** Trees stood, and draw calls spent on them. */
    count: number;
    drawCalls: number;
    dispose(): void;
}

/** Branch lines with each instance's place (x, y, z), heading and height applied before the camera. */
function instancedLineMaterial(color: ColorRepresentation): LineBasicMaterial {
    const m = new LineBasicMaterial({ color: new Color(color) });
    m.onBeforeCompile = (shader) => {
        shader.vertexShader = shader.vertexShader
            .replace('#include <common>', '#include <common>\nattribute vec3 iAt;\nattribute vec2 iTurn;')
            .replace('#include <begin_vertex>', `#include <begin_vertex>
        float ic = cos(iTurn.x), is = sin(iTurn.x);
        transformed = iAt + iTurn.y * vec3(position.x * ic - position.y * is, position.x * is + position.y * ic, position.z);`);
    };
    m.customProgramCacheKey = () => 'view3d-trees';
    return m;
}

export function buildTrees(lib: TreeLibrary, sites: readonly TreeSite[], opts: TreesOptions): Trees {
    const group = new Group();
    group.name = 'trees';
    const buckets = placeTrees(lib, sites, opts.fallback);
    const material = instancedLineMaterial(opts.color);
    const geometries: BufferGeometry[] = [];
    let n = 0;
    for (const b of buckets) {
        const k = b.place.length / 5;
        const at = new Float32Array(k * 3), turn = new Float32Array(k * 2);
        for (let i = 0; i < k; i++) {
            at[i * 3] = b.place[i * 5]; at[i * 3 + 1] = b.place[i * 5 + 1]; at[i * 3 + 2] = b.place[i * 5 + 2];
            turn[i * 2] = b.place[i * 5 + 3]; turn[i * 2 + 1] = b.place[i * 5 + 4];
        }
        const g = new InstancedBufferGeometry();
        g.setAttribute('position', new Float32BufferAttribute(b.segments, 3));
        g.setAttribute('iAt', new InstancedBufferAttribute(at, 3));
        g.setAttribute('iTurn', new InstancedBufferAttribute(turn, 2));
        g.instanceCount = k;
        geometries.push(g);
        const lines = new LineSegments(g, material);
        lines.frustumCulled = false; // instances span the scene; the geometry's own box is one unit tree
        group.add(lines);
        n += k;
    }
    let crowns: InstancedMesh | null = null;
    if (opts.shadows !== false && n > 0) {
        const geo = new IcosahedronGeometry(1, 1);
        geometries.push(geo);
        crowns = new InstancedMesh(geo, new MeshBasicMaterial({ colorWrite: false, depthWrite: false }), n);
        crowns.castShadow = true;
        crowns.frustumCulled = false;
        const m = new Matrix4(), q = new Quaternion(), s = new Vector3(), p = new Vector3(), z = new Vector3(0, 0, 1);
        let i = 0;
        for (const b of buckets) {
            for (let j = 0; j < b.crowns.length; j += 6, i++) {
                q.setFromAxisAngle(z, b.crowns[j + 5]);
                s.set(b.crowns[j + 3], b.crowns[j + 3], b.crowns[j + 4]);
                p.set(b.crowns[j], b.crowns[j + 1], b.crowns[j + 2]);
                crowns.setMatrixAt(i, m.compose(p, q, s));
            }
        }
        group.add(crowns);
    }
    return {
        group, count: n, drawCalls: buckets.length + (crowns ? 1 : 0),
        dispose() {
            for (const g of geometries) g.dispose();
            material.dispose();
            if (crowns) (crowns.material as MeshBasicMaterial).dispose();
        },
    };
}
