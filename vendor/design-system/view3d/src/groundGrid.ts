/**
 * The ground grid: Modeler's scale-adaptive grid (Modeler
 * src/components/GroundGrid.tsx and src/core/render/GroundLadder.ts, the
 * reference for 3D View: John, 2026-12-14), as a plain three.js material.
 *
 * The grid steps through a ladder of rungs as the view zooms, and picks its
 * level per fragment from screen derivatives, because in perspective the
 * near ground and the far ground are at different scales in one frame. A
 * cell rung (the finest at least {@link GROUND_GRID_MIN_SPACING_PX} apart on
 * screen) is drawn in the cell color, the next rung up in the section
 * color, and the grid cross-fades to the next level as the cell closes up,
 * so it never pops. Metric rungs are decades of the meter; imperial ones
 * are binary fractions of the inch, the inch, the foot and decades of the
 * foot. Every rung is an integer multiple of the one below, so coarse lines
 * fall on fine ones and the scale bar's ends fall on grid lines.
 *
 * The plane lies in z = 0 of the house's Z-up axes, recentered on the view
 * every frame and drawn relative to that center, so fine rungs keep float
 * precision. It fades at grazing angles, skips its lines through the
 * origin while the axes are shown, and is never picked.
 */
import { Color, DoubleSide, ShaderMaterial, Vector2, type Intersection, type Raycaster } from 'three';
import { basis, parallelHalfExtents, type OrbitCamera } from './orbitCamera';
import { GROUND_GRID_FADE_SPAN, GROUND_GRID_MIN_SPACING_PX, GROUND_LADDER_MAX_RUNGS, groundLadder, type GroundUnits } from './groundLadder';

export type { GroundUnits } from './groundLadder';

/** Never hits: no pick lands on the grid. */
export function groundGridRaycast(_raycaster: Raycaster, _intersects: Intersection[]): void {
    /* not pickable */
}

const VERTEX_SHADER = /* glsl */ `
    uniform vec2 uCenter;
    uniform float uExtent;
    varying vec2 vRel;
    varying vec3 vViewPos;
    varying vec3 vViewNormal;

    void main() {
        // Relative to the view center, so the fine rungs keep float precision.
        vRel = position.xy * uExtent;
        vec4 mv = modelViewMatrix * vec4(uCenter + vRel, 0.0, 1.0);
        vViewPos = mv.xyz;
        vViewNormal = normalize(normalMatrix * vec3(0.0, 0.0, 1.0));
        gl_Position = projectionMatrix * mv;
    }
`;

const FRAGMENT_SHADER = /* glsl */ `
    #define MAX_RUNGS ${GROUND_LADDER_MAX_RUNGS}

    uniform float uRungs[MAX_RUNGS];
    uniform vec2 uPhase[MAX_RUNGS];
    uniform int uRungCount;
    uniform float uMinPx;
    uniform vec3 uCellColor;
    uniform vec3 uSectionColor;
    uniform vec2 uCenter;
    uniform float uHideAxes;
    uniform float uOpacity;

    varying vec2 vRel;
    varying vec3 vViewPos;
    varying vec3 vViewNormal;

    // Anti-aliased coverage of one line family on rung i, about 1 px wide.
    float lineCoverage(int i, int axis, float fwA) {
        vec2 phase = uPhase[i];
        float c = (axis == 0 ? vRel.x / uRungs[i] + phase.x : vRel.y / uRungs[i] + phase.y);
        float d = max(fwA / uRungs[i], 1e-12);
        float g = abs(fract(c - 0.5) - 0.5) / d;
        return 1.0 - clamp(g, 0.0, 1.0);
    }

    // One line family, fine to coarse, its level chosen from its own on-screen
    // spacing along the axis it steps in.
    vec4 lineFamily(int axis, float fwA, float footprint) {
        int idx = -1;
        for (int i = 0; i < MAX_RUNGS; i++) {
            if (i >= uRungCount) break;
            if (uRungs[i] / footprint >= uMinPx) { idx = i; break; }
        }
        if (idx < 0) return vec4(uCellColor, 0.0);

        float ratio = idx > 0
            ? uRungs[idx] / uRungs[idx - 1]
            : (uRungCount > 1 ? uRungs[1] / uRungs[0] : 10.0);
        float band = min(ratio, ${GROUND_GRID_FADE_SPAN.toFixed(4)});
        float u = clamp(log(uRungs[idx] / footprint / uMinPx) / log(band), 0.0, 1.0);
        float fade = u * u * (3.0 - 2.0 * u);
        float t = 1.0 - fade;

        vec3 color = uCellColor;
        float alpha = 0.0;

        float a0 = lineCoverage(idx, axis, fwA) * fade * 0.75;
        color = mix(color, uCellColor, a0);
        alpha = alpha + (1.0 - alpha) * a0;

        if (idx + 1 < uRungCount) {
            float a1 = lineCoverage(idx + 1, axis, fwA);
            vec3 c1 = mix(uCellColor, uSectionColor, 1.0 - t);
            color = mix(color, c1, a1);
            alpha = alpha + (1.0 - alpha) * a1 * mix(0.75, 1.0, 1.0 - t);
        }
        if (idx + 2 < uRungCount) {
            float a2 = lineCoverage(idx + 2, axis, fwA) * t;
            color = mix(color, uSectionColor, a2);
            alpha = alpha + (1.0 - alpha) * a2;
        }
        return vec4(color, alpha);
    }

    void main() {
        vec2 fw = fwidth(vRel);
        vec2 dx = dFdx(vRel);
        vec2 dy = dFdy(vRel);
        float detM = dx.x * dy.y - dy.x * dx.y;
        float absDet = max(abs(detM), 1e-20);
        float footprintX = absDet / max(length(vec2(dy.y, dx.y)), 1e-20);
        float footprintY = absDet / max(length(vec2(dy.x, dx.x)), 1e-20);

        vec4 gx = lineFamily(0, fw.x, footprintX);
        vec4 gy = lineFamily(1, fw.y, footprintY);
        // The axes draw through the origin: leave those lines to them.
        if (uHideAxes > 0.5) {
            vec2 world = uCenter + vRel;
            gx.a *= smoothstep(0.5, 1.5, abs(world.x) / max(fw.x, 1e-20));
            gy.a *= smoothstep(0.5, 1.5, abs(world.y) / max(fw.y, 1e-20));
        }
        if (gx.a <= 0.0 && gy.a <= 0.0) discard;

        float alpha = gy.a + gx.a * (1.0 - gy.a);
        vec3 color = (gy.rgb * gy.a + gx.rgb * gx.a * (1.0 - gy.a)) / max(alpha, 1e-6);

        // Grazing: the lines alias however coarse, so thin them to nothing.
        vec3 viewDir = isOrthographic ? vec3(0.0, 0.0, -1.0) : normalize(vViewPos);
        float cosView = abs(dot(viewDir, vViewNormal));
        alpha *= smoothstep(0.02, 0.2, cosView);
        alpha *= uOpacity;

        if (alpha <= 0.001) discard;
        gl_FragColor = vec4(color, alpha);

        #include <tonemapping_fragment>
        #include <colorspace_fragment>
    }
`;

/** The grid's material; its uniforms are updated in place. */
export function createGroundGridMaterial(): ShaderMaterial {
    return new ShaderMaterial({
        uniforms: {
            uCenter: { value: new Vector2() },
            uExtent: { value: 1e4 },
            uRungs: { value: new Array<number>(GROUND_LADDER_MAX_RUNGS).fill(1) },
            uPhase: { value: Array.from({ length: GROUND_LADDER_MAX_RUNGS }, () => new Vector2()) },
            uRungCount: { value: 0 },
            uMinPx: { value: GROUND_GRID_MIN_SPACING_PX },
            uCellColor: { value: new Color() },
            uSectionColor: { value: new Color() },
            uHideAxes: { value: 0 },
            uOpacity: { value: 1 },
        },
        vertexShader: VERTEX_SHADER,
        fragmentShader: FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
    });
}

/** Upload a ladder, in world units (`metersPerUnit`: how long a world unit is). */
export function setGroundGridUnits(material: ShaderMaterial, units: GroundUnits, metersPerUnit = 1): void {
    const rungs = groundLadder(units);
    const mpu = metersPerUnit > 0 ? metersPerUnit : 1;
    const arr = material.uniforms.uRungs.value as number[];
    for (let i = 0; i < GROUND_LADDER_MAX_RUNGS; i++) arr[i] = (rungs[i] ?? rungs[rungs.length - 1]) / mpu;
    material.uniforms.uRungCount.value = rungs.length;
}

/**
 * Recenter the plane on the view and refresh each rung's phase, from the
 * orbit camera in the house's axes. Perspective: under the eye, as far as
 * the far plane. Parallel: where the view axis meets the ground (clamped to
 * the depth range), as far as the depth range both ways plus the frustum's
 * diagonal. The phase of rung r is fract(center / r), in double precision,
 * so lines fall on multiples of r in world space.
 */
export function updateGroundGridView(
    material: ShaderMaterial, cam: OrbitCamera, aspect: number, far: number, pixelRatio: number,
): void {
    const u = material.uniforms;
    let cx = cam.eye[0];
    let cy = cam.eye[1];
    let extent: number;
    if (cam.projection === 'parallel') {
        const { forward } = basis(cam);
        if (forward[2] < -1e-9) {
            const s = Math.min(-cam.eye[2] / forward[2], far);
            cx += forward[0] * s;
            cy += forward[1] * s;
        }
        const { halfWidth, halfHeight } = parallelHalfExtents(cam, aspect);
        extent = 2 * far + Math.hypot(2 * halfWidth, 2 * halfHeight);
    } else {
        extent = Number.isFinite(far) ? far : 1e4;
    }
    (u.uCenter.value as Vector2).set(cx, cy);
    u.uExtent.value = extent;
    u.uMinPx.value = GROUND_GRID_MIN_SPACING_PX * (pixelRatio > 0 ? pixelRatio : 1);
    const rungs = u.uRungs.value as number[];
    const phases = u.uPhase.value as Vector2[];
    const count = u.uRungCount.value as number;
    for (let i = 0; i < count; i++) {
        const px = cx / rungs[i];
        const py = cy / rungs[i];
        phases[i].set(px - Math.floor(px), py - Math.floor(py));
    }
}
