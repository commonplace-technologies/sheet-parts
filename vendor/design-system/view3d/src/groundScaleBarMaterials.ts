/* Ported verbatim from Modeler src/components/groundScaleBarMaterials.ts. Not re-exported from the index. */
/**
 * The ground scale bar's materials, eager.
 *
 * `GroundScaleBar` loads off first paint (`lazySurface`), so its first draw
 * can land mid-gesture. Every material it draws with is created here, and
 * `OverlayMaterialPrewarm` compiles a session-lived copy of each at startup,
 * so the bar's programs are linked before the user does anything and the
 * lazy bar only ever reuses them (under software GL a link is a
 * main-thread stall of seconds). Program keys follow the material's
 * parameters, so sharing this one factory is what keeps the two in step.
 */
import { LineBasicMaterial, MeshBasicMaterial, type Texture } from 'three';

// Transparent throughout so a slot can fade; renderOrder 1 (set on the
// objects) sorts it after the grid it lies on, and the depth test still
// lets the model hide it.
const COMMON = {
    transparent: true,
    depthTest: true,
    depthWrite: false,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -4,
} as const;

/**
 * A fill material for the strip (ink or paper), or, with `map`, for a
 * numeral quad.
 * @internal
 */
export function groundScaleBarFillMaterial(map?: Texture): MeshBasicMaterial {
    return new MeshBasicMaterial(map ? { ...COMMON, map } : COMMON);
}

/**
 * The frame and tick material.
 * @internal
 */
export function groundScaleBarLineMaterial(): LineBasicMaterial {
    return new LineBasicMaterial({ transparent: true, depthTest: true, depthWrite: false, toneMapped: false });
}
