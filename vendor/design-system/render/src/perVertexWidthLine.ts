/**
 * The per-vertex-width fat-line stack: three-stdlib's `LineSegmentsGeometry`
 * and `LineMaterial`, extended with per-instance width multipliers
 * (`instanceWidthStart` / `instanceWidthEnd`), so stroke width can vary along
 * a polyline. This is the shared material that Display Style Contract §6's
 * vertex-emphasis law is drawn with, in BOTH editors. Modeler and Drafter both
 * draw their marks through three-stdlib's fat lines (Modeler directly; Drafter
 * through drei's `<Line>`, which is `Line2` / `LineSegments2` underneath), and
 * a stock `LineMaterial` has one width per material.
 *
 * The width attributes are dimensionless MULTIPLIERS of the material's
 * `linewidth` uniform (1.0 = the pen width unchanged), so one material serves
 * any pen tier and the attributes stay resolution-independent. Each segment
 * instance interpolates linearly from its start multiplier to its end
 * multiplier across the quad, so a polyline carries a smooth ramp by sampling
 * the ramp curve at its vertices. `vertexEmphasis.ts`'s `emphasizePolyline`
 * produces exactly those samples.
 *
 * Scope: the screen-space path (`worldUnits: false`, the default, and the mode
 * both editors' edge rendering uses). The WORLD_UNITS vertex path is patched
 * for completeness, but its fragment-side coverage still reads the uniform
 * width, so world-units rendering is unsupported here.
 *
 * Dependencies: `three` and `three-stdlib`, which the consumer supplies. Both
 * editors lock three 0.181.2 and three-stdlib 2.36.1. The shader patch asserts
 * every replacement, so an upstream change fails loud rather than drawing
 * wrong. This file is deliberately NOT re-exported from `index.ts`: the law
 * stays dependency-free, and only a consumer that draws through three imports
 * this path.
 *
 * Canonical source: platform/design-system/render (graduated from Modeler,
 * DR-025 §2.6 as corrected 2026-09-25). Consumers vendor `src/` verbatim and
 * drift-check it; never fork.
 */
import { LineMaterial, LineSegmentsGeometry } from 'three-stdlib';
import { InstancedInterleavedBuffer, InterleavedBufferAttribute } from 'three';

/**
 * `LineSegmentsGeometry` + `setWidths`: per-segment [startMultiplier,
 * endMultiplier] pairs, one pair per segment instance (so
 * `widths.length === positions.length / 3` after `setPositions`, i.e.
 * one multiplier per polyline point in the segments layout). Must be
 * rendered with {@link PerVertexWidthLineMaterial} — the stock
 * LineMaterial ignores the attributes, and the patched material reads
 * width 0 (invisible) from a geometry that never called `setWidths`.
 * @internal
 */
export class PerVertexWidthLineGeometry extends LineSegmentsGeometry {
    /**
     * `widths` is the flat `[wStart, wEnd]` multiplier list, one pair
     * per segment, aligned with the position pairs handed to
     * `setPositions`.
     */
    setWidths(widths: number[] | Float32Array): this {
        const array = widths instanceof Float32Array ? widths : new Float32Array(widths);
        const buffer = new InstancedInterleavedBuffer(array, 2, 1); // wStart, wEnd
        this.setAttribute('instanceWidthStart', new InterleavedBufferAttribute(buffer, 1, 0));
        this.setAttribute('instanceWidthEnd', new InterleavedBufferAttribute(buffer, 1, 1));
        return this;
    }
}

/**
 * Patch three-stdlib's LineMaterial vertex shader so every use of the
 * uniform `linewidth` inside `main()` goes through the per-instance
 * multiplier. String surgery over the stock shader source (rather than
 * a forked copy) so the patch tracks three-stdlib's own updates; each
 * replacement asserts it matched so a silent upstream drift fails loud.
 */
function patchVertexShader(source: string): string {
    const replacements: Array<[string, string]> = [
        [
            'attribute vec3 instanceEnd;',
            'attribute vec3 instanceEnd;\n' +
            '\t\t\t\tattribute float instanceWidthStart;\n' +
            '\t\t\t\tattribute float instanceWidthEnd;',
        ],
        [
            'void main() {',
            'void main() {\n' +
            '\t\t\t\t\t// Per-vertex width: the pen width scaled by this\n' +
            '\t\t\t\t\t// quad vertex\'s end-of-segment multiplier.\n' +
            '\t\t\t\t\tfloat perVertexWidth = linewidth * ( ( position.y < 0.5 ) ? instanceWidthStart : instanceWidthEnd );',
        ],
        // WORLD_UNITS path (patched for completeness; see header scope note).
        ['start.xyz += - worldDir * linewidth * 0.5;', 'start.xyz += - worldDir * perVertexWidth * 0.5;'],
        ['end.xyz += worldDir * linewidth * 0.5;', 'end.xyz += worldDir * perVertexWidth * 0.5;'],
        ['offset *= linewidth * 0.5;', 'offset *= perVertexWidth * 0.5;'],
        // Screen-space path (the supported mode).
        ['offset *= linewidth;', 'offset *= perVertexWidth;'],
    ];
    let patched = source;
    for (const [from, to] of replacements) {
        if (!patched.includes(from)) {
            throw new Error(
                `PerVertexWidthLineMaterial: upstream LineMaterial vertex shader drifted — could not find "${from}"`,
            );
        }
        patched = patched.replace(from, to);
    }
    return patched;
}

/**
 * three-stdlib `LineMaterial` whose effective width per quad vertex is
 * `linewidth × instanceWidth{Start,End}`. Pair with
 * {@link PerVertexWidthLineGeometry}. All other LineMaterial behavior
 * (resolution, dashes, color) is untouched.
 * @internal
 */
export class PerVertexWidthLineMaterial extends LineMaterial {
    constructor(parameters?: ConstructorParameters<typeof LineMaterial>[0]) {
        super(parameters);
        this.vertexShader = patchVertexShader(this.vertexShader);
        // Some three.js type packages declare `type` read-only; it is a plain field at run time.
        (this as { type: string }).type = 'PerVertexWidthLineMaterial';
    }
}
