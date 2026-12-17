'use strict';
/**
 * player.js - the full-screen page in one of eight designs (designs.js, setting "design") with its idle mode
 * ("cover only"): after idleMs without input everything but the cover fades out, the background
 * darkens and the progress shrinks to a hairline at the bottom edge.
 *
 *   layout(w, h, idle, opts) -> L  scene layout (read by cover.js) + the overlay's own measures;
 *                                  opts = { design, side, ink, show, corners }: side 'left' mirrors Klassik; ink 'dark':
 *                                  the overlay black on a lightened scene (not in Nacht); show: what the overlay draws
 *                                  ({ title, artist, album, time, buttons }, each on unless false); corners false: no
 *                                  invisible corners (view.js): the cover is the settings' target instead (coverRect)
 *   Player                         pure state: idle value and cover cross-fade; the clock is passed in
 *   draw(rec, L, model, st, ids, actions, hl)
 *                                  pre-composed scenes (image ids) + the live overlay into a Recorder;
 *                                  hl = { focus, pressed, scrub }: the button the controller is on (ring), one
 *                                  just pressed (highlight), by key ('prev', 'play', 'next'); the time line dragged
 *
 * The buttons are targets (key prev / play / next). Two more are invisible, nothing drawn: a tap in the top left
 * corner (key settings) and in the top right corner (key diag). What a press does is main.js's: in the demo
 * they control the demo songs, with a source from players.js they go to it, with HmiMediaState
 * alone they only light up.
 */
const { clamp, ease } = require('./fmt');
const designs = require('./designs');
const night = require('./night');
const glow = require('./glow');

const HAIR_TRACK = [255, 255, 255, 26];    // .10
const HAIR_FILL = [255, 255, 255, 140];    // .55
const EMPTY_SCENE = '#0d0f13';

/* ---------- layout ---------- */

/**
 * Scene layout for a w x h page; k = h / 720 (measures of a 1920 x 720 page). Awake: the design's own; idle: the
 * cover alone in the middle (on black in Nacht), the same for every design.
 */
function layout(w, h, idle, opts) {
    const k = h / 720;
    const id = designs.design(opts && opts.design);
    const o = opts || {};
    const ink = o.ink === 'dark' && id !== 'nacht' ? 'dark' : 'light';
    const A = designs.D[id].layout(w, h, k, Object.assign({}, o, { ink }));
    const tag = (id === 'klassik' ? (A.side === 'left' ? 'left-' : '') : id + '-') + (ink === 'dark' && !idle ? 'dark-' : '');
    const show = Object.assign({}, designs.ALL);
    if (o.show) Object.keys(show).forEach((key) => { if (o.show[key] === false) show[key] = false; });
    const L = Object.assign({}, A, {
        key: (idle ? 'idle-' : 'awake-') + tag + w + 'x' + h + (o.night && night.LEVELS[o.night] ? '-night-' + o.night : ''),
        w, h, k, design: id, side: A.side || 'right', ink, show,
        // invisible corners (no icon on the page): top right the diagnosis, top left the settings. The HMI's header
        // strip (~100 px, its home button in the very corner) lies over their top: 0.6.9 makes them reach further
        // down and in (180 x 240 instead of 140 x 200), so a finger finds them under it (the quick tour marks them).
        // Off in the view with the status bar (view.js), whose header has a gear and whose top right corner is the HMI's
        corners: o.corners !== false,
        diag: { x: w - 240 * k, y: 0, w: 240 * k, h: 180 * k },
        gear: { x: 0, y: 0, w: 240 * k, h: 180 * k },
        hair: { y: h - 3 * k, h: 3 * k },
    });
    // the dark ink: the scene lightened (cover.js lift: towards white), no vignette; a design may say more (A.dark)
    if (ink === 'dark' && !idle) Object.assign(L, { bright: 1, sat: 1.25, vignette: 0, bottomShade: 0, lift: 0.45 }, A.dark || {});
    // the night mode (night.js): bright tones of the scene darker (cover.js), the text less bright (draw)
    L.night = o.night && night.LEVELS[o.night] ? night.LEVELS[o.night] : null;
    if (idle) {
        const black = id === 'nacht';
        Object.assign(L, {
            bg: black ? 'solid' : undefined, bgColor: black ? [0, 0, 0] : undefined, fade: null, disc: null, lift: 0,
            bright: 0.32, sat: 1.4, vignette: black ? 0 : 0.45, bottomShade: 0,
            cover: { x: (w - 560 * k) / 2, y: (h - 560 * k) / 2, size: 560 * k, r: 24 * k },
            shadow: black ? null : { dy: 48 * k, blur: 140 * k, alpha: 0.7 },
        });
    }
    // the cover on whole pixels: cover.js scales and pastes it as an n x n picture; with k != 1 (the page under the
    // status bar is 640 high) a fractional size shifted every row against the last (stripes, 1.0.0 in the emulator)
    const c = L.cover;
    if (c) L.cover = Object.assign({}, c, { x: Math.round(c.x), y: Math.round(c.y), size: Math.round(c.size) });
    return L;
}

/* ---------- state ---------- */

class Player {
    constructor(opts) {
        const o = opts || {};
        this.idleMs = o.idleMs === undefined ? 8000 : o.idleMs;
        this.fadeMs = o.fadeMs === undefined ? 800 : o.fadeMs;
        this.wakeMs = o.wakeMs === undefined ? 400 : o.wakeMs;
        // a new cover: picture and glow colours fade over 1.5 s (eased in and out), the clouds keep their way (0.6.0)
        this.xfadeMs = o.xfadeMs === undefined ? 1500 : o.xfadeMs;
        this.enabled = o.idle === undefined ? true : !!o.idle;
        this.lastInput = null;     // null: the first step() starts the clock
        this.wake = null;          // { from, at }: waking up from idle value `from`
        this.cur = undefined;      // current cover id (undefined: none seen yet)
        this.xf = null;            // { prev, at }
    }
    /** Idle value 0..1 at `now`, and whether it is changing. */
    _idle(now) {
        if (!this.enabled) return { v: 0, moving: false };
        if (this.lastInput === null) this.lastInput = now;
        if (this.wake) {
            const p = (now - this.wake.at) / this.wakeMs;
            if (p < 1) return { v: this.wake.from * (1 - ease(p)), moving: true };
            this.wake = null;
        }
        const p = (now - this.lastInput - this.idleMs) / this.fadeMs;
        if (p <= 0) return { v: 0, moving: false };
        if (p >= 1) return { v: 1, moving: false };
        return { v: ease(p), moving: true };
    }
    /**
     * Something was pressed or turned. True if the page was (partly) idle: the input only woke it. An input
     * while it is still waking up (from an earlier one) counts as on an awake page.
     */
    input(now) {
        const v = this._idle(now).v;
        if (this.wake) { this.lastInput = now; return false; }
        this.wake = v > 0 ? { from: v, at: now } : null;
        this.lastInput = now;
        return v > 0;
    }
    /** The scene's cover is now `id`: a different one cross-fades from the previous one (if there was one). */
    cover(id, now) {
        if (id === this.cur) return;
        if (this.cur !== undefined && this.cur !== null) this.xf = { prev: this.cur, at: now };
        else this.xf = null;
        this.cur = id;
    }
    /** Off (software fallback): the idle value stays 0. On again counts as an input. */
    setIdleEnabled(on, now) {
        on = !!on;
        if (on === this.enabled) return;
        this.enabled = on;
        this.wake = null;
        this.lastInput = on && now !== undefined ? now : null;
    }
    /** -> { idle: 0..1, xfade: null | { prev, t: 0..1 }, animating } */
    step(now) {
        const i = this._idle(now);
        let xfade = null;
        if (this.xf) {
            const t = this.xfadeMs > 0 ? clamp((now - this.xf.at) / this.xfadeMs, 0, 1) : 1;
            if (t < 1) xfade = { prev: this.xf.prev, t };
            else this.xf = null;
        }
        return { idle: i.v, xfade, animating: i.moving || xfade !== null };
    }
}

/* ---------- drawing ---------- */

function scene(rec, L, set, a, idle) {
    const one = (id, al) => {
        rec.alpha(al);
        if (id) rec.image(id, 0, 0, L.w, L.h);
        else rec.fillRect(0, 0, L.w, L.h, EMPTY_SCENE);
    };
    one(set ? set.awake : 0, a);
    if (idle > 0) one(set ? set.idle : 0, a * idle);
}

function hairline(rec, L, model) {
    const H = L.hair;
    rec.fillRect(0, H.y, L.w, H.h, HAIR_TRACK);
    if (model && model.hasTrack && typeof model.elapsedMs === 'number' && typeof model.totalMs === 'number' && model.totalMs > 0) {
        const fw = L.w * clamp(model.elapsedMs / model.totalMs, 0, 1);
        if (fw > 0) rec.fillRect(0, H.y, fw, H.h, HAIR_FILL);
    }
}

/**
 * The moving glow (glow.js) between the scenes and their fronts (cover.js front: the cover, the record and the
 * shadow again, see-through where the glow may show). g = { pal, t, mode, night, LI }; fronts = { cur, prev }
 * each { awake, idle } of { id, x, y, w, h, core } (null: not there); core { id, x, y, w, h } is the front's opaque
 * part (the cover, the record), the picture id itself the see-through rest. Without the current fronts nothing is
 * drawn (the glow would lie over the cover).
 * In a cross-fade the cores lie over each other (the old one whole, the new one fading in: as the scenes), while
 * the see-through rests fade from one to the other (old 1 - t, new t): laid over each other they doubled the
 * shadow until the old cover went. A front without a core is drawn whole, as a core.
 */
function glowLayer(rec, L, g, fronts, idle, xf) {
    const cur = fronts && fronts.cur;
    if (!g || !cur || (idle < 1 && !cur.awake) || (idle > 0 && !cur.idle)) return false;
    if (idle < 1) { rec.alpha(1 - idle); glow.draw(rec, L, g.pal, g.t, g.mode, g.night); }
    if (idle > 0 && g.LI) { rec.alpha(idle); glow.draw(rec, g.LI, g.pal, g.t, g.mode, g.night); }
    const img = (f, a) => { if (f && a > 0) { rec.alpha(a); rec.image(f.id, f.x, f.y, f.w, f.h); } };
    const fr = (f, rest, core) => { if (!f) return; if (f.core) { img(f, rest); img(f.core, core); } else img(f, core); };
    const both = (set, rest, core) => {
        if (!set) return;
        fr(set.awake, rest * (1 - idle), core * (1 - idle));
        fr(set.idle, rest * idle, core * idle);
    };
    if (xf && fronts.prev) { const k = ease(xf.t); both(fronts.prev, 1 - k, 1); both(cur, k, k); } else both(cur, 1, 1);
    return true;
}

/**
 * Draw the page. ids = { cur: { awake, idle }, prev: { awake, idle } | null } (0 = not there yet), and with the
 * glow on ids.glow (glowLayer: g) and ids.fronts; st from Player.step(), actions = { press(key) },
 * hl = { focus, pressed, scrub } (optional; scrub: the time bar is dragged).
 */
function draw(rec, L, model, st, ids, actions, hl) {
    const idle = st && st.idle > 0 ? st.idle : 0;
    const cur = ids && ids.cur, prev = ids && ids.prev;
    // 1. scenes
    if (st && st.xfade && prev) {
        scene(rec, L, prev, 1, idle);
        scene(rec, L, cur, ease(st.xfade.t), idle);
    } else {
        scene(rec, L, cur, 1, idle);
    }
    // 1b. the glow, and the cover again over it
    if (ids && ids.glow) glowLayer(rec, L, ids.glow, ids.fronts, idle, st && st.xfade);
    // 2. overlay
    const ink = L.night ? L.night.text : 1;
    if (idle < 1) { rec.alpha((1 - idle) * ink); designs.D[L.design || 'klassik'].draw(rec, L, model || {}, hl); }
    // 3. idle hairline
    if (idle > 0) { rec.alpha(idle * ink); hairline(rec, L, model); }
    rec.alpha(1);
    // 4. targets, always (a press in idle mode wakes the page)
    const press = (key) => () => { if (actions && actions.press) actions.press(key); };
    const B = L.buttons, r = B.r;
    if (!L.show || L.show.buttons) {                 // (buttons left out: nothing to tap there)
        rec.target(B.prev - r, B.y - r, 2 * r, 2 * r, press('prev'), 'prev', r);
        rec.target(B.play - r, B.y - r, 2 * r, 2 * r, press('play'), 'play', r);
        rec.target(B.next - r, B.y - r, 2 * r, 2 * r, press('next'), 'next', r);
    }
    if (L.corners !== false) {
        rec.target(L.diag.x, L.diag.y, L.diag.w, L.diag.h, press('diag'), 'diag');
        rec.target(L.gear.x, L.gear.y, L.gear.w, L.gear.h, press('settings'), 'settings');
    } else {
        // no corners (the view under the HMI's header): the cover opens the settings; after the buttons, so where
        // one lies on the cover the button wins (the kit takes the first target hit)
        const c = coverRect(L);
        if (c) rec.target(c.x, c.y, c.w, c.h, press('settings'), 'settings', c.r);
    }
}

/** the cover's tap area on the page (cut to it: Kino's and Dock's reach past its edges); r: round (Ring) */
function coverRect(L) {
    const c = L.cover;
    if (!c || !(c.size > 0)) return null;
    const x0 = Math.max(0, c.x), y0 = Math.max(0, c.y), x1 = Math.min(L.w, c.x + c.size), y1 = Math.min(L.h, c.y + c.size);
    if (x1 <= x0 || y1 <= y0) return null;
    const round = c.r >= c.size / 2 - 0.5 && x0 === c.x && y0 === c.y && x1 === c.x + c.size && y1 === c.y + c.size;
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, r: round ? c.size / 2 : undefined };
}

/**
 * Where on the time line a finger at sx, sy (page px) is: 0..1 along it, or null when it is not on it. The
 * grip reaches well above and below the thin line (a finger, at 60 km/h) and a little past its ends; the ring:
 * a band round it, the angle from 12 o'clock. A time line left out (L.show.time) is never hit.
 */
function barHit(L, sx, sy) {
    const k = L.k;
    if (L.show && !L.show.time) return null;          // (no time line shown: nothing to seek on)
    if (L.ring) {
        const R = L.ring, d = Math.sqrt((sx - R.cx) * (sx - R.cx) + (sy - R.cy) * (sy - R.cy));
        return Math.abs(d - R.r) > 44 * k ? null : barFrac(L, sx, sy);
    }
    const b = L.bar, padX = 32 * k, padY = Math.max(40 * k, b.h / 2 + 16 * k), cy = b.y + b.h / 2;
    if (sx < b.x - padX || sx > b.x + b.w + padX || Math.abs(sy - cy) > padY) return null;
    return barFrac(L, sx, sy);
}
/** 0..1 along the time line for page point sx, sy (clamped: a drag may leave the bar sideways). */
function barFrac(L, sx, sy) {
    if (L.ring) {
        const R = L.ring;
        let a = Math.atan2(sx - R.cx, -((sy === undefined ? R.cy : sy) - R.cy)) / (2 * Math.PI);
        if (a < 0) a += 1;
        return clamp(a, 0, 1);
    }
    return clamp((sx - L.bar.x) / L.bar.w, 0, 1);
}

module.exports = { layout, Player, draw, coverRect, barHit, barFrac, DESIGNS: designs.ORDER, NAMES: designs.ORDER.map((d) => designs.D[d].name) };
