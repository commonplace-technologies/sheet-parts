// Street labels in 3D View (three.js): each `StreetLabel` from
// `placeStreetLabels` as a flat, unlit plane carrying its name, lying on the
// ground. Import by path, like `stage.ts`; `streetLabels.ts` is the pure half.
//
// One texture per name, shared by every place the name repeats. The planes
// draw after the ground and before the buildings' faces (renderOrder 50) with
// no depth writes, so a building standing on a label hides it.

import { CanvasTexture, Group, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace, type Texture } from 'three';
import { placeStreetLabels, type NamedStreet, type StreetLabelOptions } from './streetLabels';

export interface StreetLabelMeshOptions extends StreetLabelOptions {
    /** Ink color. Default '#26241f', the NYC view's. */
    color?: string;
    /** CSS font family; drawn bold. Default the NYC view's sans. */
    family?: string;
    /** The ground's height under a world point (`MapGround.heightAt`); flat at 0 when omitted. */
    heightAt?: (x: number, y: number) => number | null;
    /** How far above the ground a label lies, m. Default 0.05. */
    lift?: number;
}

export interface StreetLabels {
    group: Group;
    dispose(): void;
}

const PX = 64;

/** Lay every street's name on the ground. */
export function buildStreetLabels(streets: readonly NamedStreet[], opts: StreetLabelMeshOptions = {}): StreetLabels {
    const { color = '#26241f', family = 'ui-sans-serif, Helvetica, Arial, sans-serif', heightAt, lift = 0.05 } = opts;
    const font = `bold ${PX}px ${family}`;
    const scratch = document.createElement('canvas').getContext('2d')!;
    scratch.font = font;
    const textPx = (name: string) => Math.ceil(scratch.measureText(name).width) + 8;
    const rowPx = Math.ceil(PX * 1.25);
    const measure = (name: string, h: number) => (textPx(name) / rowPx) * h;
    const labels = placeStreetLabels(streets, measure, opts);
    const group = new Group();
    group.name = 'street labels';
    const textures = new Map<string, Texture>();
    const materials: MeshBasicMaterial[] = [];
    const geometries: PlaneGeometry[] = [];
    for (const l of labels) {
        let tex = textures.get(l.name);
        if (!tex) {
            const c = document.createElement('canvas');
            c.width = textPx(l.name);
            c.height = rowPx;
            const ctx = c.getContext('2d')!;
            ctx.font = font;
            ctx.fillStyle = color;
            ctx.textBaseline = 'middle';
            ctx.fillText(l.name, 4, c.height / 2);
            tex = new CanvasTexture(c);
            tex.anisotropy = 8;
            tex.colorSpace = SRGBColorSpace;
            textures.set(l.name, tex);
        }
        const geo = new PlaneGeometry(measure(l.name, l.height), l.height);
        const mat = new MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
        geometries.push(geo);
        materials.push(mat);
        const m = new Mesh(geo, mat);
        m.renderOrder = 50;
        m.position.set(l.x, l.y, (heightAt?.(l.x, l.y) ?? 0) + lift);
        m.rotation.z = l.angle;
        m.name = l.name;
        group.add(m);
    }
    return {
        group,
        dispose() {
            for (const t of textures.values()) t.dispose();
            for (const m of materials) m.dispose();
            for (const g of geometries) g.dispose();
            group.clear();
        },
    };
}
