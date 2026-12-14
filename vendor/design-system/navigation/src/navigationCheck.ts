/**
 * The navigation check's logic, with no React and no DOM (House Style §20;
 * DR-029 §3). Modeler built the check first (its plan 093 Phase 4); Drafter
 * ported it as this reducer; both now read this one copy.
 *
 * People often cannot say which app trained their hand, but their hand
 * knows. So the check OBSERVES: a probe pad with a small wireframe cube asks
 * for three gestures — turn it, slide it, zoom in — and records which button
 * and modifiers each one used. `navigationCalibration.ts` scores them.
 *
 * This module is the probe as a reducer over pointer-shaped and wheel-shaped
 * events, so the whole check — every archetype hand, the left-button retry,
 * the Maya note, the trackpad reading — is a unit test. The drawing of it is
 * `web/src/NavigationCheck.tsx`, which takes {@link NAVIGATION_CHECK} as its
 * `kit`: the web library declares the shape it needs rather than importing
 * this file, so the two stay vendorable apart (as `BugReportHost` does with
 * the telemetry client).
 *
 * The store writes are {@link chooseNavigation} and {@link skipNavigation},
 * called by each app's shell — the only two places the check writes a
 * preference.
 *
 * Canonical source: platform/design-system/navigation. Consumers vendor
 * `src/` verbatim and drift-check it; never fork.
 */
import {
    DEFAULT_NAVIGATION_PRESET,
    NAVIGATION_PRESETS,
    describeNavigationPreset,
    getNavigationPreset,
    getWheelDirection,
    hasChosenNavigation,
    navigationPresetSpec,
    setNavigationPreset,
    setWheelDirection,
    type NavigationGestureLine,
    type NavigationPreset,
    type WheelDirection,
} from './navigationPresets';
import {
    isMayaGesture,
    isRetryGesture,
    probeButtonOf,
    scoreCalibration,
    type CalibrationResult,
    type ProbeGesture,
} from './navigationCalibration';
import { classifyWheel, createWheelStream, type PointingDevice, type WheelLike, type WheelStream } from './wheelSource';
import { isSecondaryPress, rightPressKeys } from './rightPressArbiter';

/** A press counts as a drag once it has moved this far (CSS px). */
export const PROBE_DRAG_THRESHOLD_PX = 8;
/** After the first zoom-probe wheel event, how long the cube keeps zooming before the result. */
export const ZOOM_SETTLE_MS = 450;

export type ProbeStage = 'probe' | 'result' | 'choose';
export type ProbePhase = 'orbit' | 'pan' | 'zoom';

/** What the pad asks for, per phase. */
export const PROBE_PROMPTS: Readonly<Record<ProbePhase, string>> = {
    orbit: 'Turn the cube around, the way you’d orbit a model.',
    pan: 'Now slide it sideways, the way you’d pan.',
    zoom: 'Zoom in on it.',
};

// ── The cube ────────────────────────────────────────────────────────────

export interface CubePose {
    readonly yaw: number;
    readonly pitch: number;
    readonly x: number;
    readonly y: number;
    readonly scale: number;
}

export const REST_POSE: CubePose = { yaw: 0.6, pitch: 0.45, x: 0, y: 0, scale: 1 };
/** The probe pad's drawing size (its SVG viewBox), in CSS px. */
export const PAD_W = 240;
export const PAD_H = 120;

const CUBE_VERTS: readonly (readonly [number, number, number])[] = [
    [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
    [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1],
];
export const CUBE_EDGES: readonly (readonly [number, number])[] = [
    [0, 1], [1, 2], [2, 3], [3, 0],
    [4, 5], [5, 6], [6, 7], [7, 4],
    [0, 4], [1, 5], [2, 6], [3, 7],
];

/**
 * Project the cube: Z-up, yaw about Z, pitch about X, a mild perspective,
 * the camera looking along +Y. Pure, so the pose→picture map is testable.
 */
export function projectCube(pose: CubePose): [number, number][] {
    const cy = Math.cos(pose.yaw), sy = Math.sin(pose.yaw);
    const cp = Math.cos(pose.pitch), sp = Math.sin(pose.pitch);
    const size = 22 * pose.scale;
    return CUBE_VERTS.map(([x, y, z]) => {
        const x1 = x * cy - y * sy;
        const y1 = x * sy + y * cy;
        const y2 = y1 * cp - z * sp;
        const z2 = y1 * sp + z * cp;
        const f = 5 / (5 + y2);
        return [PAD_W / 2 + pose.x + x1 * size * f, PAD_H / 2 + pose.y - z2 * size * f];
    });
}

function clamp(v: number, lo: number, hi: number): number {
    return Math.min(hi, Math.max(lo, v));
}

// ── The probe, as a reducer ─────────────────────────────────────────────

/** The modifier keys and button of a pointer press (a `PointerEvent` satisfies it). */
export interface ProbePressKeys {
    /** The DOM `MouseEvent.button`. */
    readonly button: number;
    readonly shiftKey: boolean;
    readonly ctrlKey: boolean;
    readonly altKey: boolean;
    readonly metaKey: boolean;
}

/**
 * The gesture a pad press records. On macOS, Ctrl + the primary button is
 * the right click (House Style §20, owner ruling 2026-09-27), so it is
 * recorded as a plain right press: its Ctrl is spent making it one. Off
 * macOS the press is recorded as it came. `null` when the button is not one
 * the probe reads.
 */
export function probeGestureOf(e: ProbePressKeys, mac: boolean): ProbeGesture | null {
    const right = isSecondaryPress(e.button, e.ctrlKey, mac);
    const button = probeButtonOf(right ? 2 : e.button);
    if (!button) return null;
    const keys = { shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey };
    return { button, ...(right ? rightPressKeys(e.button, keys) : keys) };
}

interface Press {
    readonly gesture: ProbeGesture;
    readonly startX: number;
    readonly startY: number;
    readonly lastX: number;
    readonly lastY: number;
    readonly counted: boolean;
}

export interface ProbeState {
    readonly stage: ProbeStage;
    readonly phase: ProbePhase;
    readonly orbit: ProbeGesture | null;
    readonly pan: ProbeGesture | null;
    /** A left drag was offered: the left button belongs to the tools. */
    readonly leftHint: boolean;
    /** An Alt + left drag was offered: Maya's orbit, which has no preset. */
    readonly maya: boolean;
    /** Some wheel stream on the pad came from a trackpad or a pinch. */
    readonly trackpad: boolean;
    /** The zoom probe's reading: the first wheel stream's source, and its first `deltaY` if a mouse. */
    readonly zoom: { readonly source: 'mouse' | 'trackpad'; readonly deltaY: number | null } | null;
    readonly pose: CubePose;
    /** A press is held on the pad. */
    readonly press: Press | null;
    readonly stream: WheelStream;
}

export function initialProbe(): ProbeState {
    return {
        stage: 'probe', phase: 'orbit', orbit: null, pan: null,
        leftHint: false, maya: false, trackpad: false, zoom: null,
        pose: REST_POSE, press: null, stream: createWheelStream(),
    };
}

/** The fields of a pointer press the probe reads. */
export interface ProbePointerDown extends ProbePressKeys {
    readonly x: number;
    readonly y: number;
    /** The platform is macOS (see {@link probeGestureOf}). Omitted → false. */
    readonly mac?: boolean;
}

export type ProbeEvent =
    | ({ readonly type: 'down' } & ProbePointerDown)
    | { readonly type: 'move'; readonly x: number; readonly y: number }
    | { readonly type: 'up' }
    | { readonly type: 'cancel' }
    /**
     * `time` is the event time in ms (the stream classifier groups by it).
     * `pointingDevice` is the app's pinned device, if it keeps one.
     */
    | ({ readonly type: 'wheel'; readonly time: number; readonly pointingDevice?: PointingDevice } & WheelLike)
    /** The zoom probe's settle timer ran out, or "No wheel" was pressed. */
    | { readonly type: 'settle' }
    | { readonly type: 'choose' }
    | { readonly type: 'restart' };

/** Whether the pad takes a press right now (it does not once the zoom probe starts). */
export function acceptsPress(s: ProbeState): boolean {
    return s.stage === 'probe' && s.phase !== 'zoom';
}

function recordGesture(s: ProbeState, g: ProbeGesture): ProbeState {
    if (s.phase === 'zoom') return s;
    if (isRetryGesture(g)) return { ...s, leftHint: true };
    const maya = s.maya || isMayaGesture(g);
    return s.phase === 'orbit'
        ? { ...s, orbit: g, phase: 'pan', leftHint: false, maya }
        : { ...s, pan: g, phase: 'zoom', leftHint: false, maya };
}

/** The probe's one transition function. Pure: the state in, the next state out. */
export function probeReducer(s: ProbeState, e: ProbeEvent): ProbeState {
    switch (e.type) {
        case 'down': {
            if (!acceptsPress(s)) return s;
            const gesture = probeGestureOf(e, e.mac ?? false);
            if (!gesture) return s;
            return {
                ...s,
                press: { gesture, startX: e.x, startY: e.y, lastX: e.x, lastY: e.y, counted: false },
            };
        }
        case 'move': {
            const press = s.press;
            if (!press) return s;
            const dx = e.x - press.lastX;
            const dy = e.y - press.lastY;
            const counted = press.counted || Math.hypot(e.x - press.startX, e.y - press.startY) >= PROBE_DRAG_THRESHOLD_PX;
            const next: ProbeState = { ...s, press: { ...press, lastX: e.x, lastY: e.y, counted } };
            if (!counted || isRetryGesture(press.gesture)) return next;
            // Whatever the button, the cube does what the prompt asked for, so
            // the person sees their gesture land.
            if (s.phase === 'orbit') {
                return { ...next, pose: { ...s.pose, yaw: s.pose.yaw + dx * 0.012, pitch: clamp(s.pose.pitch + dy * 0.012, -1.4, 1.4) } };
            }
            if (s.phase === 'pan') {
                return {
                    ...next,
                    pose: {
                        ...s.pose,
                        x: clamp(s.pose.x + dx, -PAD_W / 2 + 30, PAD_W / 2 - 30),
                        y: clamp(s.pose.y + dy, -PAD_H / 2 + 20, PAD_H / 2 - 20),
                    },
                };
            }
            return next;
        }
        case 'up': {
            const press = s.press;
            if (!press) return s;
            const released = { ...s, press: null };
            return press.counted ? recordGesture(released, press.gesture) : released;
        }
        case 'cancel':
            return s.press ? { ...s, press: null } : s;
        case 'wheel': {
            if (s.stage !== 'probe') return s;
            const stream = { ...s.stream };
            const source = classifyWheel(e, e.time, stream, e.pointingDevice);
            const withStream = { ...s, stream };
            if (source !== 'mouse') {
                // A trackpad swipe or a pinch: presets are for a mouse (§20 invariant 7).
                const zoom = s.phase === 'zoom' && s.zoom === null ? { source: 'trackpad' as const, deltaY: null } : s.zoom;
                return { ...withStream, trackpad: true, zoom };
            }
            if (s.phase !== 'zoom') return withStream;
            const zoom = s.zoom ?? { source: 'mouse' as const, deltaY: e.deltaY };
            const first = zoom.deltaY;
            // The cube zooms IN for the direction this hand chose.
            const pose = first !== null && e.deltaY !== 0 && Math.sign(e.deltaY) === Math.sign(first)
                ? { ...s.pose, scale: Math.min(2.2, s.pose.scale * 1.12) }
                : s.pose;
            return { ...withStream, zoom, pose };
        }
        case 'settle':
            return s.stage === 'probe' ? { ...s, stage: 'result', press: null } : s;
        case 'choose':
            return { ...s, stage: 'choose', press: null };
        case 'restart':
            return initialProbe();
    }
}

/** The zoom probe has its reading: the result follows after {@link ZOOM_SETTLE_MS}. */
export function zoomRead(s: ProbeState): boolean {
    return s.stage === 'probe' && s.zoom !== null;
}

/** The scored result, once the probe reaches its result stage. */
export function probeResult(s: ProbeState): CalibrationResult | null {
    if (s.stage !== 'result') return null;
    return scoreCalibration({
        orbit: s.orbit,
        pan: s.pan,
        zoomSource: s.zoom?.source ?? (s.trackpad ? 'trackpad' : null),
        zoomDeltaY: s.zoom?.deltaY ?? null,
    });
}

/**
 * The wheel direction the check shows: the person's own tick of the box if
 * they touched it, else the zoom probe's reading, else the setting in force
 * (a trackpad hand's wheel setting is left alone).
 */
export function shownWheel(s: ProbeState, touched: WheelDirection | null): WheelDirection {
    return touched ?? probeResult(s)?.wheel ?? getWheelDirection();
}

/** The check's heading for its stage. */
export function navigationCheckTitle(s: ProbeState): string {
    if (s.stage === 'choose') return 'Choose your navigation';
    const result = probeResult(s);
    if (result) return `Your hand says: ${result.recommended.map((id) => navigationPresetSpec(id).name).join(' or ')}`;
    return 'Move around the way you’re used to';
}

/** Which try the pad is on, 1 to 3. */
export function probeStep(s: ProbeState): 1 | 2 | 3 {
    return ({ orbit: 1, pan: 2, zoom: 3 } as const)[s.phase];
}

// ── The store writes ────────────────────────────────────────────────────

/**
 * Record a choice: the preset, and the wheel direction only if it changes
 * (a trackpad hand's wheel setting is left alone).
 */
export function chooseNavigation(preset: NavigationPreset, wheel: WheelDirection): void {
    setNavigationPreset(preset);
    if (wheel !== getWheelDirection()) setWheelDirection(wheel);
}

/**
 * Skip / Esc / Close. On first run, skipping keeps the default AND records
 * it, so the question is not asked again. From Help, closing leaves the
 * choice as it is — but still records it if none was ever made, so the
 * returning-user invitation does not come back.
 */
export function skipNavigation(mode: 'first-run' | 'help'): void {
    if (mode === 'first-run') setNavigationPreset(DEFAULT_NAVIGATION_PRESET);
    else if (!hasChosenNavigation()) setNavigationPreset(getNavigationPreset());
}

// ── The kit the web library's NavigationCheck draws from ────────────────

/**
 * Everything `web/src/NavigationCheck.tsx` reads, in one object. An app
 * passes it as the component's `kit`; the component declares the shape
 * structurally, and `web/test/navigationCheck.test.tsx` holds the two
 * together.
 */
export const NAVIGATION_CHECK = {
    initial: initialProbe,
    reduce: probeReducer,
    result: probeResult,
    title: navigationCheckTitle,
    step: probeStep,
    zoomRead,
    shownWheel,
    settleMs: ZOOM_SETTLE_MS,
    prompts: PROBE_PROMPTS,
    projectCube,
    cubeEdges: CUBE_EDGES,
    padWidth: PAD_W,
    padHeight: PAD_H,
    presets: NAVIGATION_PRESETS,
    spec: navigationPresetSpec,
    describe: (preset: NavigationPreset, wheel: WheelDirection, flatView: boolean): NavigationGestureLine[] =>
        describeNavigationPreset(preset, wheel, { flatView }),
    currentPreset: getNavigationPreset,
} as const;
