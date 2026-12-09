'use strict';
/**
 * night.js - the night mode: bright tones darker, dark ones as they are.
 *
 * At night on a full-bright screen a light cover (white, a shrill green) dazzles. A black veil over everything would
 * darken the dark parts too, which have nothing to give; here only what is bright is bent down, smoothly:
 *
 *   brightness B = (luma + the brightest channel) / 2   (a pure green counts as bright as it looks, not only its luma)
 *   B <= knee: unchanged; above it a soft shoulder towards max (slope 1 at the knee, never above max)
 *
 * The three channels are scaled together (the hue stays), and the brighter a saturated colour is, the more it is
 * drawn towards its grey (desat): a neon colour is what dazzles most. Done on the finished scenes (cover.js), so it
 * costs nothing while the page draws; the glow's colours (color()) and the text (LEVELS.text: its alpha) follow.
 *
 * level(setting, strength, isNight): 'soft' | 'strong' | null (off). setting 'auto' (default) follows the car's own
 * day/night verdict (SOME/IP Vehicle.statusDayNightChangeOver), 'off' never.
 * TEMPORARY: the setting "nightTest" (Simulate night) counts as night by day, for the car test - out again before the
 * branch goes to main (app.json, lang.js, main.js nightNow).
 */

const LEVELS = {
    soft: { name: 'soft', knee: 115, max: 180, desat: 0.3, text: 0.85 },
    strong: { name: 'strong', knee: 90, max: 145, desat: 0.45, text: 0.7 },
};

const curves = {};
/** brightness in -> brightness out (Uint8Array(256)), per level */
function curve(P) {
    if (curves[P.name]) return curves[P.name];
    const T = new Uint8Array(256), span = P.max - P.knee;
    for (let v = 0; v < 256; v++) {
        T[v] = v <= P.knee ? v : Math.min(P.max, Math.round(P.knee + span * (1 - Math.exp(-(v - P.knee) / span))));
    }
    curves[P.name] = T;
    return T;
}

/** in place, rows y0..y1 (default: all) of an RGBA picture; P: a LEVELS entry (null: nothing) */
function rows(img, P, y0, y1) {
    if (!P) return img;
    const T = curve(P), d = img.data, w = img.w;
    const a = y0 === undefined ? 0 : Math.max(0, y0 | 0), b = y1 === undefined ? img.h : Math.min(img.h, y1 | 0);
    const knee = P.knee, ds = P.desat / ((255 - knee) * 255);
    for (let i = a * w * 4, n = b * w * 4; i < n; i += 4) {
        const r = d[i], g = d[i + 1], bl = d[i + 2];
        const hi = r > g ? (r > bl ? r : bl) : (g > bl ? g : bl);
        const Y = (r * 77 + g * 150 + bl * 29) >> 8, B = (Y + hi) >> 1;
        if (B <= knee) continue;
        const f = T[B] / B;
        const lo = r < g ? (r < bl ? r : bl) : (g < bl ? g : bl);
        const k = (B - knee) * (hi - lo) * ds;          // towards grey: by how bright and how saturated
        const y = Y * f;
        d[i] = Math.round(r * f + (y - r * f) * k);
        d[i + 1] = Math.round(g * f + (y - g * f) * k);
        d[i + 2] = Math.round(bl * f + (y - bl * f) * k);
    }
    return img;
}

/** one colour [r, g, b] as rows() makes it (the glow's palette) */
function color(rgb, P) {
    if (!P) return rgb;
    const im = { w: 1, h: 1, data: new Uint8Array([rgb[0], rgb[1], rgb[2], 255]) };
    rows(im, P);
    return [im.data[0], im.data[1], im.data[2]];
}

/** the level shown: setting 'auto' | 'off', strength 'soft' | 'strong', isNight true | false | null (not known) */
function level(setting, strength, isNight) {
    const s = setting || 'auto';
    if (s === 'off' || (s === 'auto' && isNight !== true)) return null;
    return strength === 'strong' ? 'strong' : 'soft';
}

/**
 * The car's verdict from SOME/IP Vehicle.statusDayNightChangeOver ({ dayNightChangeOver } or the bare value, a number
 * or its name): TAG (1) false, NACHT (2) true, KEINE_AENDERUNG (0) or nothing: was (as before), SIGNAL_UNGUELTIG (3)
 * and anything else null (not known: by day).
 */
function fromSignal(v, was) {
    const x = v && typeof v === 'object' ? v.dayNightChangeOver : v;
    if (x === undefined || x === null || x === 0 || x === 'KEINE_AENDERUNG') return was === undefined ? null : was;
    if (x === 2 || x === 'NACHT') return true;
    if (x === 1 || x === 'TAG') return false;
    return null;
}

module.exports = { LEVELS, curve, rows, color, level, fromSignal };
