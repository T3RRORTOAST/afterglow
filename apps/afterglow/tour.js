'use strict';
/**
 * tour.js - the quick tour on the first start: a dark see-through layer over the player that shows, in the app's
 * language (lang.js: the HMI's, German or English), where the two invisible corners are - top left the settings, top
 * right the diagnosis. Each is marked as a quarter circle out of its corner of the screen, full screen as the page,
 * its icon in the middle. On the left the HMI's column (home at its top, the back arrow below) lies over the mark's
 * outer part and the car's renderer never gives the app a tap there (touch_area 84,0,1836,720 on iDrive 7): so the
 * icon and the words sit right of it, where a finger opens the settings. The right ones mirror them.
 *
 *   draw(rec, L, opts) -> { gear, diag, ok }   the layer into rec over the page drawn in layout L (player.js; px of
 *                                              the full screen); opts.col: how wide the HMI's column is (px of the
 *                                              full screen). The rects are where a tap goes: the two corners
 *                                              (L.gear, L.diag: the marks lie inside them) and "Got it".
 *                                              opts.view 'oem' (view.js, under the HMI's own header): no corners -
 *                                              the cover is the settings (ringed, gear: its rect, player.js
 *                                              coverRect), the diagnosis as words only; diag null.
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
    tapCover: 'Tap the cover',
    diagHold: 'Hold the controller for 1 s',
    subOem: 'Where the settings and the diagnosis are',
    ok: 'Got it',
    hint: 'Tap anywhere or press the controller',
};

/** the radius of both marks: as big as the corners (L.gear, L.diag) hold */
function radius(L) { return Math.min(L.gear.w, L.gear.h, L.diag.w, L.diag.h) - 4; }

/** where a quarter circle of radius r looks centred: its centroid, 4r/3pi from the corner on each axis */
function centre(r) { return 4 * r / (3 * Math.PI); }

/** how big the icons are in the marks (of their own size) */
const ICON = 0.8;
/** half an icon's width and height at k = 1 and ICON (the sliders: 52 x 28 with 6.5 px knobs) */
const HALF = { w: 26 * ICON, h: (14 + 6.5) * ICON };

/** where an icon sits, { x, y } from its corner: as low in the quarter circle as it fits with a margin to the edge
 *  (a finger goes there, away from the very corner), and on the left just right of the HMI's column (col: its
 *  width; home and the back arrow there leave the app) */
function spot(r, col, k) {
    const x = Math.max(col + 4 * k + HALF.w * k, centre(r) * 0.6);
    const room = r - 12 * k;                                   // the icon's far corner stays this far inside the arc
    const y = Math.sqrt(Math.max(0, room * room - Math.pow(x + HALF.w * k, 2))) - HALF.h * k;
    return { x, y: Math.max(centre(r) * 0.6, Math.min(y, r * 0.55)) };
}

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

/** a corner's words under its mark: the name, and how to get there in two lines (tap: the first, default "Tap here") */
function label(rec, x, y, k, name, how, align, tap) {
    txt(rec, name, x, y, 40 * k, WHITE, 'np_bold', align);
    txt(rec, tap || WORDS.tap, x, y + 44 * k, 26 * k, SOFT, 'np_label', align);
    txt(rec, how, x, y + 76 * k, 26 * k, SOFT, 'np_label', align);
}

/** the middle: what this is, and the way out -> the "Got it" button's rect */
function middle(rec, L, sub) {
    const k = L.k, cx = L.w / 2;
    txt(rec, WORDS.title, cx, 360 * k, 56 * k, WHITE, 'np_bold', 'center');
    txt(rec, sub, cx, 408 * k, 28 * k, DIM, 'np_label', 'center');
    const bw = 360 * k, bh = 80 * k, bx = cx - bw / 2, by = 452 * k;
    rec.roundRect(bx, by, bw, bh, bh / 2, OK_BG);
    txt(rec, WORDS.ok, cx, by + bh / 2 + 10 * k, 30 * k, OK_FG, 'np_bold', 'center');
    txt(rec, WORDS.hint, cx, by + bh + 54 * k, 22 * k, DIM, 'np_label', 'center');
    return { x: bx, y: by, w: bw, h: bh };
}

/**
 * The view under the HMI's own header (view.js): rec and L are the page below it (the header stays the HMI's,
 * untouched). The settings are the cover: a ring round it (player.js coverRect, cut to the page) and its words
 * beside it, on the side with room. The diagnosis has no corner: only its words, top right (top left when the
 * cover is on the right). Targets: the cover (gear) and "Got it".
 */
function drawOem(rec, L, opts) {
    const k = L.k, w = L.w, h = L.h, m = 36 * k, col = opts.col || 0;
    rec.fillRect(0, 0, w, h, SHADE);
    const c = require('./player').coverRect(L);
    if (!c) return { gear: null, diag: null, ok: middle(rec, L, WORDS.subOem) };
    const p = 10 * k, rx = Math.max(0, c.x - p), ry = Math.max(0, c.y - p);
    const rw = Math.min(w, c.x + c.w + p) - rx, rh = Math.min(h, c.y + c.h + p) - ry;
    rec.strokeRoundRect(rx, ry, rw, rh, c.r != null ? Math.min(rw, rh) / 2 : 18 * k, 4 * k, MARK_EDGE);
    const left = c.x + c.w / 2 <= w / 2, ly = Math.max(c.y, 0) + 70 * k;
    if (left) label(rec, Math.max(c.x + c.w + 48 * k, col + m), ly, k, WORDS.gear, WORDS.gearHow, null, WORDS.tapCover);
    else label(rec, c.x - 48 * k, ly, k, WORDS.gear, WORDS.gearHow, 'right', WORDS.tapCover);
    const dx = left ? w - m : col + m, da = left ? 'right' : null;
    txt(rec, WORDS.diag, dx, 120 * k, 40 * k, WHITE, 'np_bold', da);
    txt(rec, WORDS.diagHold, dx, 164 * k, 26 * k, SOFT, 'np_label', da);
    return { gear: c, diag: null, ok: middle(rec, L, WORDS.subOem) };
}

function draw(rec, L, opts) {
    if (opts && opts.view === 'oem') return drawOem(rec, L, opts);
    const k = L.k, w = L.w, h = L.h, col = (opts && opts.col) || 0;
    rec.fillRect(0, 0, w, h, SHADE);
    // the corners: a quarter circle out of each screen corner, its icon in the middle (on the left right of the column)
    const r = radius(L), gx = L.gear.x, dx = L.diag.x + L.diag.w, at = spot(r, col, k);
    mark(rec, gx, r, 90, 180, k);
    mark(rec, dx, r, 180, 270, k);
    slidersIcon(rec, gx + at.x, at.y, k * ICON);
    pulseIcon(rec, dx - at.x, at.y, k * ICON);                         // (mirrored: both look alike)
    // their words under them: left beside the HMI's column (its back arrow), right at the screen's edge
    const ly = r + 74 * k, m = 36 * k;
    label(rec, gx + Math.max(m, col + m), ly, k, WORDS.gear, WORDS.gearHow, null);
    label(rec, L.diag.x + L.diag.w - m, ly, k, WORDS.diag, WORDS.diagHow, 'right');
    return { gear: L.gear, diag: L.diag, ok: middle(rec, L, WORDS.sub) };
}

/** what the page under the tour shows: nothing but the scene and the cover */
const UNDER = { title: false, artist: false, album: false, time: false, buttons: false };

module.exports = { draw, WORDS, UNDER, radius, centre, spot, HALF };
