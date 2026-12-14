/**
 * Navigation calibration — reading a hand's camera reflex from what it
 * does, and naming the preset that matches it (House Style §20, platform
 * DR-029; Modeler's onboarding, plan 093 Phase 4, is the reference).
 *
 * People often cannot say which app trained their hand, but the hand
 * knows. So the onboarding asks for three gestures on a small probe pad —
 * "turn the cube", "slide it sideways", "zoom in" — records which button
 * and modifiers each one used, and scores the presets. This module is that
 * scoring, kept pure (no React, no DOM) so every mapping is a unit test.
 *
 * ## The table is data
 *
 * {@link CALIBRATION_VOTES} is the whole mapping, inspectable and tested:
 * for each probe, which chord votes for which preset(s). A chord that
 * votes for two presets gives each the probe's full weight (approval
 * voting), because the chord genuinely fits both — plain middle to pan is
 * the AutoCAD hand AND the Onshape hand. The orbit probe weighs twice the
 * pan probe: which button orbits is what separates the presets, and pan
 * is the gesture most tools share.
 *
 * ## What is not a vote
 *
 * - **Plain left drag** is the web-viewer habit. The left button belongs
 *   to the drawing tools here (§20 N1), so the probe says so once and asks
 *   for another try — {@link isRetryGesture}.
 * - **Alt + left** is Maya's orbit. There is no preset for it (Alt is a
 *   drawing modifier), so it casts no vote, leaves a note, and — with no
 *   other signal — the default is recommended.
 * - **A trackpad** is outside the presets (N7). It leaves a note and the
 *   wheel setting alone.
 *
 * Canonical source: platform/design-system/navigation. Consumers vendor
 * `src/` verbatim and drift-check it; never fork.
 */
import {
    DEFAULT_NAVIGATION_PRESET,
    NAVIGATION_PRESETS,
    type NavigationPreset,
    type WheelDirection,
} from './navigationPresets';

/** Which probe a gesture answered. */
export type CalibrationProbe = 'orbit' | 'pan';

/** The mouse button of a probe gesture (DOM `button`: 0, 1, 2). */
export type ProbeButton = 'left' | 'middle' | 'right';

/** One recorded probe gesture: the pressed button and the held modifiers. */
export interface ProbeGesture {
    readonly button: ProbeButton;
    readonly shiftKey: boolean;
    readonly ctrlKey: boolean;
    readonly altKey: boolean;
    readonly metaKey: boolean;
}

/**
 * A gesture reduced to a chord name: the exact modifier set, then the
 * button. Cmd counts as Ctrl, as it does in the preset table. Any modifier
 * set not listed here is `'other'` and casts no vote.
 */
export type ProbeChord = `${'' | 'shift-' | 'ctrl-' | 'alt-' | 'ctrl-shift-'}${ProbeButton}` | 'other';

/** The weight each probe's vote carries. */
export const CALIBRATION_WEIGHTS: Readonly<Record<CalibrationProbe, number>> = {
    orbit: 2,
    pan: 1,
};

/**
 * Which presets each probe chord votes for. Chords absent from a probe's
 * row cast no vote there.
 */
export const CALIBRATION_VOTES: Readonly<
    Record<CalibrationProbe, Readonly<Partial<Record<ProbeChord, readonly NavigationPreset[]>>>>
> = {
    orbit: {
        middle: ['middle-orbits'], // Blender, SolidWorks
        'shift-middle': ['middle-pans'], // AutoCAD, Revit, Archicad
        'alt-middle': ['middle-pans'], // 3ds Max orbits with Alt + middle and pans with middle
        right: ['right-orbits'], // Rhino, Onshape
        'ctrl-shift-right': ['right-orbits'], // Rhino's alternate rotate
    },
    pan: {
        middle: ['middle-pans', 'right-orbits'], // AutoCAD pans with middle; so does Onshape
        'shift-middle': ['middle-orbits'], // Blender
        'ctrl-middle': ['middle-orbits'], // SolidWorks
        right: ['middle-orbits', 'middle-pans'], // a right-drag pan: every preset but Right orbits
        'shift-right': ['right-orbits'], // Rhino
    },
};

/** The chord of a gesture. */
export function chordOf(g: ProbeGesture): ProbeChord {
    const ctrl = g.ctrlKey || g.metaKey;
    const mods = [g.shiftKey, ctrl, g.altKey].filter(Boolean).length;
    if (mods === 0) return g.button;
    if (mods === 1) {
        if (g.shiftKey) return `shift-${g.button}`;
        if (ctrl) return `ctrl-${g.button}`;
        return `alt-${g.button}`;
    }
    if (mods === 2 && g.shiftKey && ctrl) return `ctrl-shift-${g.button}`;
    return 'other';
}

/**
 * A gesture the probe does not record but asks again for: a plain (or
 * Ctrl / Shift) left drag. The left button belongs to the drawing tools.
 * Alt + left is NOT a retry — it is Maya's reflex, recorded as a note.
 */
export function isRetryGesture(g: ProbeGesture): boolean {
    return g.button === 'left' && !g.altKey;
}

/** Whether a gesture is the Maya reflex (Alt + left). */
export function isMayaGesture(g: ProbeGesture): boolean {
    return g.button === 'left' && g.altKey;
}

/** Something the result card says in one line. */
export type CalibrationNote = 'maya' | 'trackpad' | 'no-signal';

/** What the probes found. */
export interface CalibrationInput {
    readonly orbit?: ProbeGesture | null;
    readonly pan?: ProbeGesture | null;
    /** The source of the zoom probe's wheel stream, when one was seen. */
    readonly zoomSource?: 'mouse' | 'trackpad' | null;
    /** The first `deltaY` of the zoom probe's MOUSE wheel stream. */
    readonly zoomDeltaY?: number | null;
}

/** The scored result. */
export interface CalibrationResult {
    readonly scores: Readonly<Record<NavigationPreset, number>>;
    /**
     * The winning preset(s), in table order. More than one is a tie, which
     * the result card shows side by side. Never empty: with no signal it is
     * the default.
     */
    readonly recommended: readonly NavigationPreset[];
    /** The wheel direction the zoom probe showed, or `null` for no reading. */
    readonly wheel: WheelDirection | null;
    readonly notes: readonly CalibrationNote[];
}

/**
 * The wheel direction a zoom-in gesture shows. Rolling forward
 * (`deltaY < 0`) to zoom in is `forward-in`; pulling back is
 * `forward-out`, the SolidWorks direction. `null` for no motion.
 */
export function wheelDirectionFromZoomIn(deltaY: number): WheelDirection | null {
    if (deltaY < 0) return 'forward-in';
    if (deltaY > 0) return 'forward-out';
    return null;
}

/** Score the probes. */
export function scoreCalibration(input: CalibrationInput): CalibrationResult {
    const scores: Record<NavigationPreset, number> = {
        'middle-orbits': 0,
        'middle-pans': 0,
        'right-orbits': 0,
    };
    const notes: CalibrationNote[] = [];

    for (const probe of ['orbit', 'pan'] as const) {
        const g = input[probe];
        if (!g) continue;
        if (isMayaGesture(g)) {
            if (!notes.includes('maya')) notes.push('maya');
            continue;
        }
        const votes = CALIBRATION_VOTES[probe][chordOf(g)] ?? [];
        for (const preset of votes) scores[preset] += CALIBRATION_WEIGHTS[probe];
    }

    const top = Math.max(...Object.values(scores));
    let recommended: NavigationPreset[];
    if (top <= 0) {
        recommended = [DEFAULT_NAVIGATION_PRESET];
        if (!notes.includes('maya')) notes.push('no-signal');
    } else {
        recommended = NAVIGATION_PRESETS.map((p) => p.id).filter((id) => scores[id] === top);
    }

    let wheel: WheelDirection | null = null;
    if (input.zoomSource === 'trackpad') {
        notes.push('trackpad');
    } else if (input.zoomSource === 'mouse' && input.zoomDeltaY != null) {
        wheel = wheelDirectionFromZoomIn(input.zoomDeltaY);
    }

    return { scores, recommended, wheel, notes };
}

/** The DOM `MouseEvent.button` as a probe button, or `null` for back / forward. */
export function probeButtonOf(domButton: number): ProbeButton | null {
    if (domButton === 0) return 'left';
    if (domButton === 1) return 'middle';
    if (domButton === 2) return 'right';
    return null;
}
