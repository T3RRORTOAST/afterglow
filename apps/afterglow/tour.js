'use strict';
/**
 * tour.js - the quick tour on the first start: a dark see-through layer over the player that shows, in the app's
 * language (lang.js: the HMI's, German or English), where the two invisible corners are - top left the settings, top
 * right the diagnosis. Each is marked as a quarter circle out of its corner of the screen, the whole corner a finger
 * reaches (the HMI's header strip lies over its top part, its home button in the very corner).
 *
 *   draw(rec, L, opts) -> { gear, diag, ok }   the layer into rec over the page drawn in layout L (player.js; px of
 *                                              the full screen); opts.headY: where the HMI's header strip ends (the
 *                                              icons sit below it). The rects are where a tap goes: the two corners
 *                                              (L.gear, L.diag: the marks lie inside them) and "Got it".
 *
 * Static, as the page: nothing moves. Under it the page without its text and buttons (main.js: L.show all off),
 * only the scene and the cover, nearly hidden by the shade. main.js shows it once (hidden setting "tourSeen") and
 * closes it on a tap or the controller.
 */

const lang = require('./lang');

const SHADE = [0, 0, 0, 236];
const WHITE = [255, 255, 255, 255];
const SOFT = [255, 255, 255, 205];
const DIM = [255, 255, 255, 150];
const MARK_FILL = [255, 255, 255, 34];
const MARK_HALO = [255, 255, 255, 14];
const MARK_EDGE = [255, 255, 255, 235];
const OK_BG = [255, 255, 255, 236];
const OK_FG = [17, 17, 17, 255];

/** the words, in English (lang.js has them in German) */
const WORDS = {
    title: 'Quick tour',
    sub: 'The two top corners are hidden buttons',
    gear: 'Settings',
    diag: 'Diagnosis',
    tap: 'Tap here',
    gearHow: 'or push the controller up',
    diagHow: 'or hold the controller for 1 s',
    ok: 'Got it',
    hint: 'Tap anywhere or press the controller',
};

/** the radius of a corner's mark: as big as the corner (L.gear / L.diag) holds */
function radius(c) { return Math.min(c.w, c.h) - 4; }

function txt(rec, s, x, y, size, c, font, align) {
    const o = { font, literal: true };
    if (align) o.align = align;
    rec.text(lang.t(s), x, y, size, c, o);
}

/** a quarter circle of radius r out of the screen's corner at cx, 0; a0..a1 (degrees from 12 o'clock) its quarter */
function mark(rec, cx, r, a0, a1, k) {
    rec.arc(cx, 0, r, r + 16 * k, a0, a1, MARK_HALO);
    rec.arc(cx, 0, 0, r, a0, a1, MARK_FILL);
    rec.arc(cx, 0, r - 3 * k, r, a0, a1, MARK_EDGE);
}

/** three sliders: the settings */
function slidersIcon(rec, cx, cy, k) {
    const w = 52 * k, x0 = cx - w / 2, gap = 14 * k, knob = [0.7, 0.3, 0.55];
    for (let i = 0; i < 3; i++) {
        const y = cy + (i - 1) * gap;
        rec.line(x0, y, x0 + w, y, 3 * k, SOFT);
        rec.circle(x0 + w * knob[i], y, 6.5 * k, WHITE);
    }
}

/** a pulse line: the diagnosis */
function pulseIcon(rec, cx, cy, k) {
    const u = 6 * k;
    rec.polyline([[cx - 28 * k, cy], [cx - 12 * k, cy], [cx - 6 * k, cy - 3 * u], [cx + 3 * k, cy + 3 * u], [cx + 10 * k, cy - u], [cx + 14 * k, cy], [cx + 28 * k, cy]], 3 * k, WHITE);
}

/** a corner's words under its mark: the name, and how to get there in two lines */
function label(rec, x, y, k, name, how, align) {
    txt(rec, name, x, y, 40 * k, WHITE, 'np_bold', align);
    txt(rec, WORDS.tap, x, y + 44 * k, 26 * k, SOFT, 'np_label', align);
    txt(rec, how, x, y + 76 * k, 26 * k, SOFT, 'np_label', align);
}

function draw(rec, L, opts) {
    const k = L.k, w = L.w, h = L.h, headY = (opts && opts.headY) || 0;
    rec.fillRect(0, 0, w, h, SHADE);
    // the corners: a quarter circle out of each, its icon in the part below the header strip
    const rg = radius(L.gear), rd = radius(L.diag);
    mark(rec, L.gear.x, rg, 90, 180, k);
    mark(rec, L.diag.x + L.diag.w, rd, 180, 270, k);
    const iy = Math.min(Math.max(headY + 28 * k, 0.6 * rg), rg - 48 * k), ix = 58 * k;
    slidersIcon(rec, L.gear.x + ix, iy, k);
    pulseIcon(rec, L.diag.x + L.diag.w - ix, iy, k);
    // their words under them, at the screen's edges
    const ly = Math.max(rg, rd) + 74 * k, m = 36 * k;
    label(rec, L.gear.x + m, ly, k, WORDS.gear, WORDS.gearHow, null);
    label(rec, L.diag.x + L.diag.w - m, ly, k, WORDS.diag, WORDS.diagHow, 'right');
    // the middle: what this is, and the way out
    const cx = w / 2;
    txt(rec, WORDS.title, cx, 360 * k, 56 * k, WHITE, 'np_bold', 'center');
    txt(rec, WORDS.sub, cx, 408 * k, 28 * k, DIM, 'np_label', 'center');
    const bw = 360 * k, bh = 80 * k, bx = cx - bw / 2, by = 452 * k;
    rec.roundRect(bx, by, bw, bh, bh / 2, OK_BG);
    txt(rec, WORDS.ok, cx, by + bh / 2 + 10 * k, 30 * k, OK_FG, 'np_bold', 'center');
    txt(rec, WORDS.hint, cx, by + bh + 54 * k, 22 * k, DIM, 'np_label', 'center');
    return { gear: L.gear, diag: L.diag, ok: { x: bx, y: by, w: bw, h: bh } };
}

/** what the page under the tour shows: nothing but the scene and the cover */
const UNDER = { title: false, artist: false, album: false, time: false, buttons: false };

module.exports = { draw, WORDS, UNDER };
