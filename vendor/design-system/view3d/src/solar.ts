// Where the sun is, for a place and an instant. Pure: no three.js, no DOM.
// For a view lit by daylight: View3D.setSun takes the azimuth and elevation.
//
// NOAA's solar position algorithm (the Global Monitoring Laboratory's solar
// calculator and spreadsheet, after Meeus, "Astronomical Algorithms"): the
// sun's apparent longitude, the equation of time and the declination from
// the Julian century, then the hour angle at the site, then refraction by
// NOAA's standard-atmosphere approximation. NOAA quotes it as good to about
// 0.0167 degrees (one arcminute) for dates between 1800 and 2100; sun.test.js
// holds it to NREL's SPA reference case within 0.02 degrees
// (web/test/view3dSolar.test.ts).

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;

/** A place on the Earth: degrees, north and east positive, and its IANA time zone. */
export interface SolarSite {
        readonly lat: number;
        readonly lon: number;
        readonly timeZone: string;
}

/** Where the sun stands, in degrees. */
export interface SolarPosition {
        /** Clockwise from true north. */
        readonly azimuth: number;
        /** Above the horizon, with refraction. */
        readonly elevation: number;
        /** Above the horizon, geometric (no refraction). */
        readonly trueElevation: number;
        readonly declination: number;
        /** The equation of time, minutes. */
        readonly eqTime: number;
}

function julianDay(ms: number): number {
    return ms / 86400000 + 2440587.5;
}

// Apparent solar position for an instant (ms since the epoch, UTC) at a site
// (degrees, north and east positive). Returns degrees: azimuth clockwise from
// true north, elevation above the horizon with refraction, and the
// declination and equation of time (minutes) along the way.
export function solarPosition(ms: number, lat: number, lon: number): SolarPosition {
    const T = (julianDay(ms) - 2451545) / 36525;
    const L0 = (((280.46646 + T * (36000.76983 + T * 0.0003032)) % 360) + 360) % 360;
    const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
    const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
    const C = Math.sin(M * RAD) * (1.914602 - T * (0.004817 + 0.000014 * T))
        + Math.sin(2 * M * RAD) * (0.019993 - 0.000101 * T)
        + Math.sin(3 * M * RAD) * 0.000289;
    const omega = 125.04 - 1934.136 * T;
    const lambda = L0 + C - 0.00569 - 0.00478 * Math.sin(omega * RAD);
    const eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
    const eps = eps0 + 0.00256 * Math.cos(omega * RAD);
    const decl = Math.asin(Math.sin(eps * RAD) * Math.sin(lambda * RAD)) * DEG;

    const y = Math.tan((eps / 2) * RAD) ** 2;
    const eqTime = 4 * DEG * (
        y * Math.sin(2 * L0 * RAD)
        - 2 * e * Math.sin(M * RAD)
        + 4 * e * y * Math.sin(M * RAD) * Math.cos(2 * L0 * RAD)
        - 0.5 * y * y * Math.sin(4 * L0 * RAD)
        - 1.25 * e * e * Math.sin(2 * M * RAD));

    const utcMinutes = (((ms / 60000) % 1440) + 1440) % 1440;
    const trueSolar = (((utcMinutes + eqTime + 4 * lon) % 1440) + 1440) % 1440;
    const hourAngle = trueSolar / 4 < 0 ? trueSolar / 4 + 180 : trueSolar / 4 - 180;

    const cosZ = Math.sin(lat * RAD) * Math.sin(decl * RAD)
        + Math.cos(lat * RAD) * Math.cos(decl * RAD) * Math.cos(hourAngle * RAD);
    const zenith = Math.acos(Math.min(1, Math.max(-1, cosZ))) * DEG;
    const azimuth = (Math.atan2(
        Math.sin(hourAngle * RAD),
        Math.cos(hourAngle * RAD) * Math.sin(lat * RAD) - Math.tan(decl * RAD) * Math.cos(lat * RAD),
    ) * DEG + 540) % 360;

    const elevation = 90 - zenith;
    return { azimuth, elevation: elevation + refraction(elevation), trueElevation: elevation, declination: decl, eqTime };
}

// NOAA's atmospheric refraction, degrees, for a geometric elevation.
export function refraction(el: number): number {
    if (el > 85) return 0;
    const te = Math.tan(el * RAD);
    let arcsec: number;
    if (el > 5) arcsec = 58.1 / te - 0.07 / te ** 3 + 0.000086 / te ** 5;
    else if (el > -0.575) arcsec = 1735 + el * (-518.2 + el * (103.4 + el * (-12.79 + el * 0.711)));
    else arcsec = -20.772 / te;
    return arcsec / 3600;
}

// The UTC instant of a wall-clock time in a time zone (daylight time
// included), from the zone's own offset as the platform's Intl data has it.
// date is 'YYYY-MM-DD', minutes is minutes after local midnight.
export function zonedToUtc(date: string, minutes: number, timeZone: string): number {
    const [Y, Mo, D] = date.split('-').map(Number);
    const wall = Date.UTC(Y, Mo - 1, D, 0, minutes);
    let ms = wall;
    for (let i = 0; i < 3; i++) ms = wall - offsetMs(ms, timeZone);
    return ms;
}

// The zone's offset from UTC at an instant, ms (New York: -4 h or -5 h).
export function offsetMs(ms: number, timeZone: string): number {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
        timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
        hour: 'numeric', minute: 'numeric', second: 'numeric',
    }).formatToParts(new Date(ms)).map((p) => [p.type, Number(p.value)])) as Record<string, number>;
    const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    return asUtc - Math.floor(ms / 1000) * 1000;
}

// Today's date and the minute of the day, on the zone's clock.
export function zonedNow(timeZone: string, ms = Date.now()): { date: string; minutes: number } {
    const local = new Date(ms + offsetMs(ms, timeZone));
    const date = local.toISOString().slice(0, 10);
    return { date, minutes: local.getUTCHours() * 60 + local.getUTCMinutes() };
}

// Sunrise and sunset, minutes after local midnight, found by bisection on
// the refracted elevation crossing the horizon less the sun's semidiameter
// (-0.833 degrees altogether, NOAA's convention). Null for polar day or night.
export function sunTimes(date: string, site: SolarSite): { sunrise: number; noon: number; sunset: number } | null {
    const el = (m: number): number => solarPosition(zonedToUtc(date, m, site.timeZone), site.lat, site.lon).trueElevation + 0.833;
    let noon = 0, best = -Infinity;
    for (let m = 0; m <= 1440; m += 10) { const v = el(m); if (v > best) { best = v; noon = m; } }
    if (best < 0 || el(0) > 0) return null;
    const cross = (a: number, b: number): number => {
        for (let i = 0; i < 30; i++) { const c = (a + b) / 2; if ((el(a) > 0) === (el(c) > 0)) a = c; else b = c; }
        return (a + b) / 2;
    };
    return { sunrise: cross(0, noon), noon, sunset: cross(noon, 1440) };
}
