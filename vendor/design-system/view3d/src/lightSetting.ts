// The person's light in a 3D view (John, 2026-12-24, plan v2 §3 option 3).
// Dependency-free.
//
// A Light row in the settings island: Studio (the default, DEFAULT_PAPER_KEY,
// 30° left and 45° up of the eye), Headlight (the key at the eye), and Sun
// where the view knows a place and a time. Two sliders, azimuth and
// elevation, set a custom camera-relative key; they are hidden under Sun,
// where the place and the time set the light. Reset returns to Studio.
//
// How you look, not what the work is: per device, in localStorage under
// `commonplace.light`, never saved in a document.

import { DEFAULT_PAPER_KEY, HEADLIGHT_PAPER_KEY, type PaperKeyOffset } from './paperKey';

/** `camera`: the paper light, its key turning with the camera. `sun`: daylight, fixed in the world. */
export type LightSource = 'camera' | 'sun';

export interface LightSetting {
    readonly source: LightSource;
    /** The camera-relative key; kept under Sun so leaving Sun returns to it. */
    readonly key: PaperKeyOffset;
}

/** What the Light row shows selected: a preset, or Custom once a slider moved the key off both. */
export type LightChoice = 'studio' | 'headlight' | 'custom' | 'sun';

export const LIGHT_STORAGE_KEY = 'commonplace.light';
export const DEFAULT_LIGHT_SETTING: LightSetting = Object.freeze({ source: 'camera', key: DEFAULT_PAPER_KEY });

/** The sliders' ranges, degrees. */
export const LIGHT_AZIMUTH_RANGE = Object.freeze({ min: -90, max: 90 });
export const LIGHT_ELEVATION_RANGE = Object.freeze({ min: -45, max: 90 });

const clamp = (v: number, lo: number, hi: number): number => (Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : 0);
const same = (a: PaperKeyOffset, b: PaperKeyOffset): boolean => a.azimuth === b.azimuth && a.elevation === b.elevation;

/** The row's selection for a setting. */
export function lightChoice(setting: LightSetting): LightChoice {
    if (setting.source === 'sun') return 'sun';
    if (same(setting.key, DEFAULT_PAPER_KEY)) return 'studio';
    if (same(setting.key, HEADLIGHT_PAPER_KEY)) return 'headlight';
    return 'custom';
}

/** The setting a click on a preset makes (Custom is not clickable: a slider makes it). */
export function chooseLight(setting: LightSetting, choice: Exclude<LightChoice, 'custom'>): LightSetting {
    if (choice === 'sun') return { ...setting, source: 'sun' };
    return { source: 'camera', key: choice === 'studio' ? DEFAULT_PAPER_KEY : HEADLIGHT_PAPER_KEY };
}

/** A slider moved: a custom camera-relative key, within the ranges. */
export function withLightKey(setting: LightSetting, key: Partial<PaperKeyOffset>): LightSetting {
    return {
        source: 'camera',
        key: {
            azimuth: clamp(key.azimuth ?? setting.key.azimuth, LIGHT_AZIMUTH_RANGE.min, LIGHT_AZIMUTH_RANGE.max),
            elevation: clamp(key.elevation ?? setting.key.elevation, LIGHT_ELEVATION_RANGE.min, LIGHT_ELEVATION_RANGE.max),
        },
    };
}

/** Parse a stored value; anything unreadable is the default. */
export function parseLightSetting(raw: string | null): LightSetting {
    if (!raw) return DEFAULT_LIGHT_SETTING;
    try {
        const v = JSON.parse(raw) as { source?: unknown; key?: { azimuth?: unknown; elevation?: unknown } };
        const source: LightSource = v.source === 'sun' ? 'sun' : 'camera';
        const az = Number(v.key?.azimuth);
        const el = Number(v.key?.elevation);
        if (!Number.isFinite(az) || !Number.isFinite(el)) return { ...DEFAULT_LIGHT_SETTING, source };
        return { source, key: withLightKey(DEFAULT_LIGHT_SETTING, { azimuth: az, elevation: el }).key };
    } catch {
        return DEFAULT_LIGHT_SETTING;
    }
}

let cached: LightSetting | null = null;
const listeners = new Set<() => void>();

function read(): string | null {
    try {
        return typeof localStorage !== 'undefined' ? localStorage.getItem(LIGHT_STORAGE_KEY) : null;
    } catch {
        return null;
    }
}

/** The person's light on this device. */
export function getLightSetting(): LightSetting {
    if (!cached) cached = parseLightSetting(read());
    return cached;
}

/** Keep the person's light on this device, and tell every view. */
export function setLightSetting(setting: LightSetting): void {
    cached = setting;
    try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(LIGHT_STORAGE_KEY, JSON.stringify(setting));
    } catch {
        /* private mode: the session keeps it */
    }
    for (const fn of listeners) fn();
}

export function subscribeLightSetting(fn: () => void): () => void {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
}

/** Test seam: forget the cache and the listeners. */
export function resetLightSettingForTest(): void {
    cached = null;
    listeners.clear();
}

/**
 * The store as one object, for the web library's `LightSettingsFields`
 * (its `store` prop), which declares the shape rather than importing this
 * module, so the two stay vendorable apart.
 */
export const LIGHT_SETTINGS = {
    get: getLightSetting,
    set: setLightSetting,
    subscribe: subscribeLightSetting,
    reset: (): void => setLightSetting(DEFAULT_LIGHT_SETTING),
};

/** What a view does with the setting: a stage's `setPaperKey` and `setSun`. */
export interface LightTarget<S> {
    setPaperKey(offset: PaperKeyOffset): void;
    setSun(sun: S | null): void;
}

/**
 * Light a view by the setting. `sun`: the daylight the view would use for its
 * place and time, or null where it knows neither; Sun then falls back to the
 * camera-relative key.
 */
export function applyLightSetting<S>(view: LightTarget<S>, setting: LightSetting, sun: S | null): void {
    if (setting.source === 'sun' && sun) {
        view.setSun(sun);
        return;
    }
    view.setSun(null);
    view.setPaperKey(setting.key);
}
