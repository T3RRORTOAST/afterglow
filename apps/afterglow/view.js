'use strict';
/**
 * view.js - the page's two views (setting "view"; docs/superpowers/specs/2026-12-17-afterglow-oem-view-design.md,
 * changed the same day: the HMI's own header instead of a drawn one):
 *   full  (the default) the page over the whole screen, as up to 0.9
 *   oem   "with status bar": the HMI's own, original header strip on top - home, the screen's title, the status
 *         icons, all of it the HMI's and working as in BMW's own apps - and the page below it. The app draws nothing
 *         there: the strip is cleared see-through over the whole width and the app claims no touch in it
 *         (display.js setTopFree), so taps and swipes there go to the HMI.
 *
 *   mode(v)              -> 'oem' | 'full' (anything else: 'full')
 *   rect(mode, w, h)     -> { x, y, w, h }: where the page goes on a w x h screen (screen px)
 *   clearHeader(rec, w)  the header strip (screen px, w x HEAD_H) made see-through in rec: a CLEAR inside a CLIP
 *                        (the kit's own way for the status corner, display.js _drawChrome). The software path
 *                        (record.js play) ignores clip: there it would clear all - that path never has the view.
 *
 * Measures from kit/runtime/display.js (HMI, FULL) and the KB (RENDERING_IDRIVE7_RENDERD.md §6.1: touch_area
 * 84,0,1836,720). What the HMI shows in the strip over a "chrome": false screen is still to be seen in the car.
 */

const HEAD_H = 80;          // the HMI's header strip (display.js FULL.headH)
const TOUCH_X = 84;         // left of this a tap always goes to the HMI (home, back)

function mode(v) { return v === 'oem' ? 'oem' : 'full'; }

function rect(m, w, h) {
    return mode(m) === 'oem' ? { x: 0, y: HEAD_H, w, h: h - HEAD_H } : { x: 0, y: 0, w, h };
}

function clearHeader(rec, w) {
    return rec.clip(0, 0, w, HEAD_H).clear(0).noclip();
}

module.exports = { mode, rect, clearHeader, HEAD_H, TOUCH_X };
