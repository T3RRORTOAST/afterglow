'use strict';
/**
 * view.js - the page's two views (setting "view"; docs/superpowers/specs/2026-12-17-afterglow-oem-view-design.md,
 * changed since: see the note at its top):
 *   full  (the default) the page over the whole screen, as up to 0.9
 *   oem   "with status bar": the kit's header on top, as in the kit's own apps (Warm-Up) - the app's name and the tabs
 *         Player and Settings in the HMI's black strip, the HMI's status corner beside it see-through and the HMI's
 *         (its pull-down), home top left the HMI's - and the page below it. main.js asks the kit for it
 *         (display.setHeader); the kit draws it over the frame and claims only its name and tabs.
 *
 *   mode(v)              -> 'oem' | 'full' (anything else: 'full')
 *   rect(mode, w, h)     -> { x, y, w, h }: where the page goes on a w x h screen (screen px)
 *
 * Measures from kit/runtime/display.js (HMI, FULL) and the KB (RENDERING_IDRIVE7_RENDERD.md §6.1: touch_area
 * 84,0,1836,720).
 */

const HEAD_H = 80;          // the header strip (display.js FULL.headH)
const TOUCH_X = 84;         // left of this a tap always goes to the HMI (home, back)

function mode(v) { return v === 'oem' ? 'oem' : 'full'; }

function rect(m, w, h) {
    return mode(m) === 'oem' ? { x: 0, y: HEAD_H, w, h: h - HEAD_H } : { x: 0, y: 0, w, h };
}

module.exports = { mode, rect, HEAD_H, TOUCH_X };
