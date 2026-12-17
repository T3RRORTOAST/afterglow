'use strict';
/**
 * view.js - the page's two views (setting "view"; docs/superpowers/specs/2026-12-17-afterglow-oem-view-design.md):
 *   full  (the default) the page over the whole screen, as up to 0.9
 *   oem   "with status bar": a black header strip on top - "Afterglow" and a gear on the left, the HMI's own status
 *         icons (clock, signal ...) on the right, where the strip is left see-through - and the page below it, as
 *         BMW's own apps
 *
 *   mode(v)                  -> 'oem' | 'full' (anything else: 'full')
 *   rect(mode, w, h)         -> { x, y, w, h }: where the page goes on a w x h screen (screen px)
 *   drawHeader(rec, w, opts) -> { gear: { x, y, w, h } }  the header into rec (screen px, w x HEAD_H). opts.fade 0..1:
 *                               title and gear faded out (the idle mode), the strip stays; opts.ink: the words' alpha
 *                               (night.js LEVELS.text); opts.mark: a ring round the gear (the quick tour). The gear's
 *                               rect is where a tap goes: right of the HMI's column (x >= TOUCH_X), the strip high.
 *
 * The status corner is cleared first and nothing is drawn into it after: the software path (record.js play) ignores
 * clip, so a clear after the strip would wipe it all there. Measures from kit/runtime/display.js (HMI, FULL) and the
 * KB (RENDERING_IDRIVE7_RENDERD.md §6.1: touch_area 84,0,1836,720). Whether the HMI's strip shows through the corner
 * of a "chrome": false screen is still to be seen in the car (2026-12-17); if not, the corner stays black.
 */

const HEAD_H = 80;          // the header strip (display.js FULL.headH)
const STATUS_X = 1340;      // the HMI's status icons from here to the right edge (display.js HMI.status)
const STATUS_H = 76;
const TOUCH_X = 84;         // left of this a tap always goes to the HMI (home, back)
const TITLE_X = 100;        // the title: right of the HMI's home button
const TITLE_SIZE = 34;
const GEAR_R = 20;          // the gear icon's radius
const GEAR_HIT = 96;        // its tap area: this wide, the strip high
const BG = [0, 0, 0, 255];
const EDGE = [255, 255, 255, 56];          // (0.22, as the kit's header)
const INK = [236, 238, 242, 255];

function mode(v) { return v === 'oem' ? 'oem' : 'full'; }

function rect(m, w, h) {
    return mode(m) === 'oem' ? { x: 0, y: HEAD_H, w, h: h - HEAD_H } : { x: 0, y: 0, w, h };
}

/** a gear: a ring and eight teeth */
function gearIcon(rec, cx, cy, r, c) {
    rec.arc(cx, cy, r * 0.38, r * 0.74, 0, 360, c);
    for (let i = 0; i < 8; i++) {
        const a = i * Math.PI / 4, s = Math.sin(a), co = Math.cos(a);
        rec.line(cx + s * r * 0.62, cy - co * r * 0.62, cx + s * r, cy - co * r, r * 0.34, c);
    }
}

function drawHeader(rec, w, opts) {
    const o = opts || {};
    const fade = Math.max(0, Math.min(1, o.fade || 0)), ink = o.ink == null ? 1 : o.ink;
    // the status corner first: see-through (the HMI's icons under it); nothing below draws into it
    rec.clip(STATUS_X, 0, w - STATUS_X, STATUS_H).clear(0).noclip();
    rec.fillRect(0, 0, STATUS_X, HEAD_H, BG);
    rec.fillRect(STATUS_X, STATUS_H, w - STATUS_X, HEAD_H - STATUS_H, BG);
    rec.fillRect(0, HEAD_H - 2, w, 2, EDGE);
    rec.alpha((1 - fade) * ink);
    const tw = rec.text('Afterglow', TITLE_X, 52, TITLE_SIZE, INK, { font: 'np_bold', literal: true });
    const gx = TITLE_X + tw + 28 + GEAR_R, gy = HEAD_H / 2 - 1;
    gearIcon(rec, gx, gy, GEAR_R, INK);
    rec.alpha(1);
    if (o.mark) { const m = GEAR_R + 12; rec.strokeRoundRect(gx - m, gy - m, 2 * m, 2 * m, m, 3, INK); }
    return { gear: { x: gx - GEAR_HIT / 2, y: 0, w: GEAR_HIT, h: HEAD_H } };
}

module.exports = { mode, rect, drawHeader, HEAD_H, STATUS_X, STATUS_H, TOUCH_X };
