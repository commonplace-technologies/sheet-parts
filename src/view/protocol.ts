/** What the view draws: one mesh, its faces, edges and corners. */
/** How an edge is inked. */
export const EDGE_KINDS = ['hard', 'soft', 'valley', 'mountain'] as const;
export type EdgeKind = (typeof EDGE_KINDS)[number];

/**
 * One shown mesh, drawn: its faces' triangles merged into one buffer, its
 * edges as polylines, its corners, each with the kernel's id so the page
 * can hover and highlight without asking the worker.
 */
export interface MeshDrawing {
    label: string;
    /** `describe()`'s one line. */
    summary: string;
    /** `x, y, z` per vertex, three vertices per triangle, face after face. */
    positions: Float32Array;
    normals: Float32Array;
    /** Face `i` owns vertices `faceStarts[i]` up to `faceStarts[i + 1]` (one more entry than faces). */
    faceIds: string[];
    faceStarts: Uint32Array;
    /** A color token per face (a CSS custom property, such as `--cat-1`); faces are paper when absent. */
    faceColors?: string[];
    /** Edge `i` is the polyline of points `edgeStarts[i]` up to `edgeStarts[i + 1]` in `edgePoints`, inked as `EDGE_KINDS[edgeKinds[i]]`. */
    edgeIds: string[];
    edgeKinds: Uint8Array;
    edgeStarts: Uint32Array;
    /** `x, y, z` per point. */
    edgePoints: Float32Array;
    /**
     * Edges still show through faces up to this far in front of them, model units. Fitted parts each sit up to the
     * gap off the model, so at a seam a neighbour's face can stand in front of a part's outline by about twice that.
     */
    edgeLift?: number;
    vertexIds: string[];
    /** `x, y, z` per vertex in `vertexIds`. */
    vertexPositions: Float32Array;
}
