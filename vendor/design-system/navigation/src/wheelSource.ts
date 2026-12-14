/**
 * Which device sent a `wheel` event (a mouse wheel, a two-finger trackpad
 * swipe, or a pinch) and what it does to the camera (House Style §20,
 * platform DR-029 §2.3; first built in Modeler as
 * `src/components/trackpadNavigation.ts`, then ported by Drafter and Editor).
 *
 * Invariant 7 keeps trackpad gestures outside the presets, and *Reverse
 * wheel* is a MOUSE setting. Both rules need to know which device sent the
 * event, and the browser does not say. So every canvas needs exactly this
 * guess, and it ships once, here: three copies of a heuristic drift.
 *
 * It is deliberately engine-free, like the rest of this module: no three.js,
 * no React, and no DOM beyond the fields of a wheel event
 * ({@link WheelLike}, which a real `WheelEvent` satisfies). How far a zoom
 * goes, where it is anchored, and how a pan maps pixels to world units are
 * the consumer's engine's business (DR-019).
 *
 * Canonical source: platform/design-system/navigation. Consumers vendor
 * `src/` verbatim and drift-check it; never fork.
 *
 * ## What a wheel event does ({@link resolveWheelAction})
 *
 * | Source            | Plain            | Shift / Cmd | Alt / Option |
 * |-------------------|------------------|-------------|--------------|
 * | Mouse wheel       | zoom             | zoom        | dolly        |
 * | Trackpad swipe    | orbit (3D view)  | pan         | dolly        |
 * |                   | pan (flat view)  |             |              |
 * | Pinch             | zoom             | zoom        | zoom         |
 *
 * The swipe row mirrors the drag table's invariant 4: orbit in 3D, pan on a
 * flat view, Shift pans. A pinch arrives as a `wheel` event with `ctrlKey`
 * set (Chrome, Edge, Firefox and Safari all synthesize it that way), so a
 * real Ctrl+wheel on a mouse also zooms.
 *
 * ## Which device sent it ({@link classifyWheel})
 *
 * Events are grouped into STREAMS (a gap of more than {@link STREAM_GAP_MS}
 * starts a new one), and a stream's source is decided from its first event:
 *
 *   - `ctrlKey` → a pinch, on every event, whatever the stream;
 *   - line or page delta mode → a mouse (Firefox reports notches in lines);
 *   - any horizontal delta → a trackpad (unless Shift turned a mouse
 *     wheel's vertical notch into a horizontal one);
 *   - a delta that is a whole multiple of 4.000244140625 → a mouse (Chrome
 *     and Safari on macOS scale a wheel notch to that);
 *   - a delta of 50 px or more (a Windows notch is 100 or 120) → a mouse;
 *   - otherwise → a trackpad.
 *
 * A stream that starts vertical-only and then gains horizontal motion is
 * promoted to a trackpad. A pinned {@link PointingDevice} overrides the
 * guess, but a pinch is still a pinch.
 *
 * ## Directions ({@link wheelZoomDelta}, {@link wheelPixelDelta})
 *
 * Reverse wheel flips a mouse wheel's zoom only. A trackpad swipe and a pinch
 * follow the OS's own scrolling setting, which is already in their deltas, and
 * are never flipped.
 */
import { applyWheelDirection, type WheelDirection } from './navigationPresets';

/** A wheel event's source. */
export type WheelSource = 'mouse' | 'trackpad' | 'pinch';

/** What a wheel event does. `dolly` moves the eye; `zoom` is the app's zoom. */
export type WheelAction = 'zoom' | 'dolly' | 'orbit' | 'pan';

/**
 * The viewer's pointing-device preference. `'auto'` lets
 * {@link classifyWheel} guess; the others pin the answer, for hardware the
 * guess gets wrong (a high-resolution mouse wheel, a touchpad whose first
 * event is large). Storing it is the app's (Modeler keeps it per device, in
 * `localStorage`).
 */
export type PointingDevice = 'auto' | 'mouse' | 'trackpad';

/** A quiet gap longer than this, in ms, ends a stream of wheel events. */
export const STREAM_GAP_MS = 150;

/**
 * Pinch deltas are much smaller than scroll deltas for the same intent; a
 * consumer multiplies a pinch's zoom delta by this to bring a comfortable
 * pinch to about a wheel notch.
 */
export const PINCH_GAIN = 4;

/** Pixels per line when a browser reports wheel deltas in lines (`deltaMode` 1). */
export const WHEEL_LINE_PX = 16;
/** Pixels per page when a browser reports wheel deltas in pages (`deltaMode` 2). */
export const WHEEL_PAGE_PX = 400;

/** A macOS mouse-wheel notch, in pixels, as Chrome and Safari report it. */
const MAC_WHEEL_NOTCH = 4.000244140625;
/** A pixel delta this large on a stream's first event is a mouse notch. */
const LARGE_NOTCH_PX = 50;

/**
 * The fields of a wheel event this module reads. A `WheelEvent` satisfies it.
 * `altKey` and `metaKey` are read by {@link resolveWheelAction} only, and
 * count as unpressed when absent.
 */
export interface WheelLike {
    readonly deltaX: number;
    readonly deltaY: number;
    readonly deltaMode: number;
    readonly ctrlKey: boolean;
    readonly shiftKey: boolean;
    readonly altKey?: boolean;
    readonly metaKey?: boolean;
}

/** Classifier state carried between events. */
export interface WheelStream {
    lastTime: number;
    source: 'mouse' | 'trackpad' | null;
}

/** A fresh classifier state. */
export function createWheelStream(): WheelStream {
    return { lastTime: -Infinity, source: null };
}

function isMacWheelNotch(d: number): boolean {
    const a = Math.abs(d);
    if (a < MAC_WHEEL_NOTCH * 0.99) return false;
    const r = a / MAC_WHEEL_NOTCH;
    return Math.abs(r - Math.round(r)) < 1e-6;
}

/** Shift+wheel: browsers turn a mouse wheel's vertical notch into a horizontal one. */
function isShiftedNotch(e: WheelLike): boolean {
    return e.shiftKey && e.deltaY === 0;
}

function looksLikeMouse(e: WheelLike): boolean {
    if (e.deltaMode !== 0) return true;
    const shifted = isShiftedNotch(e);
    const d = shifted ? e.deltaX : e.deltaY;
    if (e.deltaX !== 0 && !shifted) return false;
    return isMacWheelNotch(d) || Math.abs(d) >= LARGE_NOTCH_PX;
}

/**
 * The source of `e`, updating `stream`. `now` is the event time in ms (a
 * `WheelEvent`'s `timeStamp`, or `performance.now()`). A pinned
 * `pointingDevice` overrides the guess, but a pinch (`ctrlKey`) is still a
 * pinch.
 */
export function classifyWheel(
    e: WheelLike,
    now: number,
    stream: WheelStream,
    pointingDevice: PointingDevice = 'auto',
): WheelSource {
    const newStream = now - stream.lastTime > STREAM_GAP_MS;
    stream.lastTime = now;
    if (e.ctrlKey) return 'pinch';
    if (pointingDevice !== 'auto') {
        stream.source = pointingDevice;
        return pointingDevice;
    }
    if (newStream || stream.source === null) {
        stream.source = looksLikeMouse(e) ? 'mouse' : 'trackpad';
    } else if (stream.source === 'mouse' && e.deltaX !== 0 && !isShiftedNotch(e) && e.deltaMode === 0) {
        stream.source = 'trackpad';
    }
    return stream.source;
}

/**
 * What a wheel event from `source` does, given its modifiers and whether the
 * view is flat (a plan, an elevation, a drawing plane, a sheet or a graph; a
 * 2D app passes `true` always). See the module table. Mirrors
 * `resolveDragAction`'s `flatView` option: on a flat view nothing orbits.
 */
export function resolveWheelAction(
    source: WheelSource,
    e: WheelLike,
    opts: { readonly flatView: boolean },
): WheelAction {
    if (source === 'pinch') return 'zoom';
    if (e.altKey) return 'dolly';
    if (source === 'mouse') return 'zoom';
    if (opts.flatView || e.shiftKey || e.metaKey) return 'pan';
    return 'orbit';
}

/**
 * The zoom a wheel event asks for, in `deltaY`'s sense (positive = zoom out,
 * negative = zoom in), with the Reverse wheel switch applied to a MOUSE only
 * (invariant 7). Zero means no zoom. Deltas are as reported (not converted
 * from lines or pages); see {@link wheelPixelDelta}.
 *
 * Shift+wheel arrives as `deltaX` on some browsers, so when `deltaY` is zero
 * and Shift is held, `deltaX` is read instead. A purely horizontal swipe
 * without Shift is no zoom.
 */
export function wheelZoomDelta(source: WheelSource, e: WheelLike, direction: WheelDirection): number {
    const delta = e.deltaY !== 0 ? e.deltaY : e.shiftKey ? e.deltaX : 0;
    return source === 'mouse' ? applyWheelDirection(delta, direction) : delta;
}

/**
 * A wheel event's deltas in CSS pixels: line and page delta modes are
 * converted by {@link WHEEL_LINE_PX} and {@link WHEEL_PAGE_PX}. For a pan,
 * which moves the view by the scroll, page-style. Never reversed: a pan
 * follows the OS's scrolling setting, which is already in the deltas.
 */
export function wheelPixelDelta(e: WheelLike): { readonly dx: number; readonly dy: number } {
    const unit = e.deltaMode === 1 ? WHEEL_LINE_PX : e.deltaMode === 2 ? WHEEL_PAGE_PX : 1;
    return { dx: e.deltaX * unit, dy: e.deltaY * unit };
}
