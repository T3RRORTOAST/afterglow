'use strict';
/**
 * ambient_color.js - the cover's colours as light for the car's ambient lighting (pure maths, nothing sent).
 *
 * The LEDs cannot show a dark colour: a dark red is only a dim red, a navy only a dim blue, and black is off. So
 * every colour here is taken at full value: its hue and (a little more) saturation, the brightest channel at 254
 * (the BDC's top: 0xFF means "no change"). How bright the light is, is the brightness byte's job, not the colour's.
 * Afterglow's night mode (night.js) does not touch these colours: at night the light stays as light as by day.
 *
 * Zones (BMW_G05 BDC, bdc.js): "upper" are the lines (door lines, dash lines), "lower" the footwells, the door
 * pockets and the trays.
 *
 *   light(c)                     -> [r, g, b] at full value, or null for a grey (black, white, grey: no hue to show)
 *   pick(pal, o)                 -> { upper, lower, grey } for a palette (glow.js palette: ranked, largest first)
 *       o.zones 'one'   (default) the main colour everywhere
 *               'two'             lines the cover's main colour, footwell its second (white when it has only one)
 *               'accent'          lines the main colour, footwell white (like BMW's own two-colour pairs)
 *       o.grey  what a cover without colour (black and white, grey) gets:
 *               'white' (default) white everywhere; 'keep' the last frame (o.last; white when there is none);
 *               'car' null: the car's own colour (the modules handed back)
 *   mixLight(a, b, f)            -> a towards b, f 0..1, kept at full value (red to blue passes magenta, not a dim purple)
 *   same(a, b)                   -> two frames give the same bytes
 */

const TOP = 254;
const GREY_SAT = 0.2;          // below this a colour has no hue worth showing (a grey)
const MIN_SAT = 0.5;           // a coloured one gets at least this much (pastels are washed out in the LEDs)
const SECOND_HUE = 25;         // the footwell's colour is at least this far round the wheel from the lines'
const WHITE = [TOP, TOP, TOP];

function hsv(c) {
    const r = c[0] / 255, g = c[1] / 255, b = c[2] / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d > 0) h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h * 60, mx > 0 ? d / mx : 0, mx];
}

function fromHs(h, s) {
    h = ((h % 360) + 360) % 360;
    const c = s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = 1 - c;
    const p = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return p.map((k) => Math.round((k + m) * TOP));
}

/** the brightest channel up to TOP, the others with it (the hue and saturation stay) */
function full(c) {
    const mx = Math.max(c[0], c[1], c[2]);
    if (mx <= 0) return WHITE.slice();
    return c.map((v) => Math.min(TOP, Math.round(v * TOP / mx)));
}

/** a cover colour as light: full value, a little more colour; null for a grey (also black: nothing to show) */
function light(c) {
    if (!c) return null;
    const q = hsv(c);
    if (q[1] < GREY_SAT || q[2] < 0.08) return null;
    const s = Math.min(1, Math.max(MIN_SAT, q[1] * 1.15));
    return fromHs(q[0], s);
}

const hueGap = (a, b) => { const d = Math.abs(hsv(a)[0] - hsv(b)[0]) % 360; return d > 180 ? 360 - d : d; };

/** -> { upper, lower, grey } (grey: the cover has no colour; upper/lower null: hand the modules back) */
function pick(pal, o) {
    o = o || {};
    const lights = (pal || []).map(light).filter(Boolean);
    if (!lights.length) {
        const g = o.grey || 'white';
        if (g === 'car') return { upper: null, lower: null, grey: true };
        if (g === 'keep' && o.last && o.last.upper && o.last.lower) return { upper: o.last.upper.slice(), lower: o.last.lower.slice(), grey: true };
        return { upper: WHITE.slice(), lower: WHITE.slice(), grey: true };
    }
    const main = lights[0];
    const zones = o.zones || 'one';
    if (zones === 'one') return { upper: main, lower: main.slice(), grey: false };
    if (zones === 'accent') return { upper: main, lower: WHITE.slice(), grey: false };
    const second = lights.slice(1).filter((c) => hueGap(c, main) >= SECOND_HUE)[0];
    return { upper: main, lower: second || WHITE.slice(), grey: false };
}

/** a towards b (f 0..1), back at full value: the light never dips while it changes colour */
function mixLight(a, b, f) {
    f = Math.max(0, Math.min(1, f));
    return full([0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * f));
}

const same = (a, b) => !!a && !!b && String(a.upper) === String(b.upper) && String(a.lower) === String(b.lower);

module.exports = { light, pick, mixLight, full, same, hsv, TOP, WHITE, GREY_SAT };
