'use strict';
/**
 * player.js - the full-screen page (layout A: cover left, information right) with its idle mode
 * ("cover only"): after idleMs without input everything but the cover fades out, the background
 * darkens and the progress shrinks to a hairline at the bottom edge.
 *
 *   layout(w, h, idle) -> L        scene layout (read by cover.js) + the overlay's own measures
 *   Player                         pure state: idle value and cover cross-fade; the clock is passed in
 *   draw(rec, L, model, st, ids, actions, hl)
 *                                  pre-composed scenes (image ids) + the live overlay into a Recorder;
 *                                  hl = { focus, pressed }: the button the controller is on (ring) and one
 *                                  just pressed (highlight), by key ('prev', 'play', 'next')
 *
 * The buttons are targets (key prev / play / next). Two more are invisible, nothing drawn: a tap in the top left
 * corner (key settings) and in the top right corner (key diag). What a press does is main.js's: in the demo
 * they control the demo songs, with a source from players.js they go to it, with HmiMediaState
 * alone they only light up.
 */
const { fmtTime, fit, clamp, ease } = require('./fmt');

const WHITE = [255, 255, 255, 255];
const DIM_ARTIST = [255, 255, 255, 191];   // .75
const DIM_ALBUM = [255, 255, 255, 128];    // .5
const DIM_TIMES = [255, 255, 255, 153];    // .6
const ICON = [255, 255, 255, 230];         // .9
const TRACK = [255, 255, 255, 56];         // .22
const KNOB_SHADOW = [0, 0, 0, 70];
const PLAY_FG = [17, 17, 17, 255];
const HAIR_TRACK = [255, 255, 255, 26];    // .10
const HAIR_FILL = [255, 255, 255, 140];    // .55
const EMPTY_SCENE = '#0d0f13';
const FOCUS = [255, 255, 255, 235];        // the controller's ring
const PRESS = [255, 255, 255, 72];         // a skip button just pressed
const PRESS_PLAY = [255, 255, 255, 90];    // the halo round the play button just pressed

/* ---------- layout ---------- */

/**
 * Scene layout for a w x h page; k = h / 720 (measures of vollbild.html x2). opts.side: where the controls
 * are, 'right' of the cover (default) or 'left' of it (the cover then on the right; the page mirrored).
 */
function layout(w, h, idle, opts) {
    const k = h / 720;
    const left = !!(opts && opts.side === 'left');
    const tx = left ? 180 * k : 840 * k, maxW = left ? w - 840 * k - tx : w - 180 * k - tx;
    const titleY = 140 * k + 52 * k, artistY = titleY + 46 * k, albumY = artistY + 36 * k;
    const bar = { x: tx, y: albumY + 88 * k, w: maxW, h: 8 * k };
    const timesY = bar.y + bar.h + 36 * k;
    const by = timesY + 44 * k + 52 * k, r = 52 * k;
    const prev = tx + 22 * k;
    // play's left edge sits 2 x 34k (the mockup's gap) right of prev's 44k-wide icon
    const play = prev + 22 * k + 34 * k * 2 + r, next = play + (play - prev);
    const L = {
        key: (idle ? 'idle-' : 'awake-') + (left ? 'left-' : '') + w + 'x' + h,
        w, h, k, side: left ? 'left' : 'right',
        bright: idle ? 0.32 : 0.5,
        sat: idle ? 1.4 : 1.5,
        vignette: 0.45,
        bottomShade: 0,
        cover: idle
            ? { x: (w - 560 * k) / 2, y: (h - 560 * k) / 2, size: 560 * k, r: 24 * k }
            : { x: left ? w - 192 * k - 536 * k : 192 * k, y: (h - 536 * k) / 2, size: 536 * k, r: 20 * k },
        shadow: idle ? { dy: 48 * k, blur: 140 * k, alpha: 0.7 } : { dy: 40 * k, blur: 100 * k, alpha: 0.6 },
        // overlay (player.js only); the same in both layouts, so draw() takes either
        text: { x: tx, maxW, titleY, artistY, albumY, titleSize: 52 * k, artistSize: 30 * k, albumSize: 24 * k },
        bar,
        knobR: 12 * k,
        timesY, timesSize: 22 * k,
        buttons: { y: by, r, prev, play, next, icon: 34 * k },
        // invisible corners (no icon on the page): top right the diagnosis, top left the settings; above the
        // cover and the title on either side
        diag: { x: w - 200 * k, y: 0, w: 200 * k, h: 140 * k },
        gear: { x: 0, y: 0, w: 200 * k, h: 140 * k },
        hair: { y: h - 3 * k, h: 3 * k },
    };
    return L;
}

/* ---------- state ---------- */

class Player {
    constructor(opts) {
        const o = opts || {};
        this.idleMs = o.idleMs === undefined ? 8000 : o.idleMs;
        this.fadeMs = o.fadeMs === undefined ? 800 : o.fadeMs;
        this.wakeMs = o.wakeMs === undefined ? 400 : o.wakeMs;
        this.xfadeMs = o.xfadeMs === undefined ? 400 : o.xfadeMs;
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

function line(rec, s, x, y, size, color, font, maxW) {
    if (!s) return;
    const o = { font, literal: true };
    const str = fit((v) => rec.textWidth(v, size, o), s, maxW);
    if (str) rec.text(str, x, y, size, color, o);
}

/** Skip-back / skip-forward: a triangle and a bar, dir -1 (back) or 1 (forward). */
function skipIcon(rec, cx, cy, s, dir) {
    const h = s / 2, tw = s * 0.78, bw = s * 0.16, gap = s * 0.04;
    const total = tw + gap + bw, x0 = cx - total / 2;
    if (dir < 0) {
        rec.roundRect(x0, cy - h, bw, s, bw / 2, ICON);
        const tx = x0 + bw + gap;
        rec.quad([[tx, cy], [tx + tw, cy - h], [tx + tw, cy + h], [tx + tw, cy + h]], ICON);
    } else {
        rec.quad([[x0, cy - h], [x0 + tw, cy], [x0, cy + h], [x0, cy + h]], ICON);
        rec.roundRect(x0 + tw + gap, cy - h, bw, s, bw / 2, ICON);
    }
}

function playButton(rec, cx, cy, r, playing, k) {
    rec.circle(cx, cy + 2 * k, r + 1 * k, [0, 0, 0, 50]);
    rec.circle(cx, cy, r, WHITE);
    if (playing) {                      // ❚❚
        const bh = 32 * k, bw = 10 * k, g = 10 * k;
        rec.roundRect(cx - g / 2 - bw, cy - bh / 2, bw, bh, 2.5 * k, PLAY_FG);
        rec.roundRect(cx + g / 2, cy - bh / 2, bw, bh, 2.5 * k, PLAY_FG);
    } else {                            // ▶, nudged right to sit optically centred
        const th = 34 * k, tw = th * 0.88, x0 = cx - tw / 2 + 3 * k;
        rec.quad([[x0, cy - th / 2], [x0 + tw, cy], [x0, cy + th / 2], [x0, cy + th / 2]], PLAY_FG);
    }
}

function progressBar(rec, L, model, scrub) {
    const b = L.bar, k = L.k;
    const el = typeof model.elapsedMs === 'number' ? model.elapsedMs : null;
    const tot = typeof model.totalMs === 'number' && model.totalMs > 0 ? model.totalMs : null;
    rec.roundRect(b.x, b.y, b.w, b.h, b.h / 2, TRACK);
    if (tot !== null && el !== null) {
        const fx = b.w * clamp(el / tot, 0, 1);
        if (fx > 0) rec.roundRect(b.x, b.y, Math.max(fx, b.h), b.h, b.h / 2, WHITE);
        const kx = b.x + fx, ky = b.y + b.h / 2;
        // dragged: a bigger knob, so the finger sees where it is
        const kr = scrub ? L.knobR * 1.6 : L.knobR;
        rec.circle(kx, ky + 1 * k, kr + 2 * k, KNOB_SHADOW);
        rec.circle(kx, ky, kr, WHITE);
    }
    const o = { font: 'np_label', literal: true };
    if (el !== null) rec.text(fmtTime(el), b.x, L.timesY, L.timesSize, scrub ? WHITE : DIM_TIMES, o);
    if (tot !== null) rec.text(fmtTime(tot), b.x + b.w, L.timesY, L.timesSize, DIM_TIMES, { font: 'np_label', literal: true, align: 'right' });
}

/** The controller's ring round button key, and the highlight of one just pressed. */
function highlight(rec, L, hl, under) {
    if (!hl) return;
    const B = L.buttons, k = L.k, r = B.r;
    const cx = (key) => (key === 'prev' ? B.prev : key === 'play' ? B.play : key === 'next' ? B.next : null);
    if (under) {
        const x = cx(hl.pressed);
        if (x === null) return;
        if (hl.pressed === 'play') rec.circle(x, B.y, r + 12 * k, PRESS_PLAY);
        else rec.circle(x, B.y, r, PRESS);
        return;
    }
    const x = cx(hl.focus);
    if (x === null) return;
    const g = (hl.focus === 'play' ? 8 : 4) * k, rr = r + g;
    rec.strokeRoundRect(x - rr, B.y - rr, 2 * rr, 2 * rr, rr, 3 * k, FOCUS);
}

function overlay(rec, L, model, hl) {
    const T = L.text, k = L.k;
    if (model && model.hasTrack) {
        let title = model.title, artist = model.artist;
        if (!title) { title = artist; artist = ''; }
        line(rec, title, T.x, T.titleY, T.titleSize, WHITE, 'np_bold', T.maxW);
        line(rec, artist, T.x, T.artistY, T.artistSize, DIM_ARTIST, 'np_label', T.maxW);
        line(rec, model.album, T.x, T.albumY, T.albumSize, DIM_ALBUM, 'np_label', T.maxW);
        progressBar(rec, L, model, !!(hl && hl.scrub));
    } else {
        const msg = model && model.iface === 'missing' ? 'Keine Daten' : 'Keine Wiedergabe';
        line(rec, msg, T.x, T.titleY, T.titleSize, WHITE, 'np_bold', T.maxW);
    }
    const B = L.buttons;
    highlight(rec, L, hl, true);
    skipIcon(rec, B.prev, B.y, B.icon, -1);
    playButton(rec, B.play, B.y, B.r, !!(model && model.hasTrack && !model.paused), k);
    skipIcon(rec, B.next, B.y, B.icon, 1);
    highlight(rec, L, hl, false);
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
 * Draw the page. ids = { cur: { awake, idle }, prev: { awake, idle } | null } (0 = not there yet),
 * st from Player.step(), actions = { press(key) }, hl = { focus, pressed, scrub } (optional; scrub: the time bar is dragged).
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
    // 2. overlay
    if (idle < 1) { rec.alpha(1 - idle); overlay(rec, L, model, hl); }
    // 3. idle hairline
    if (idle > 0) { rec.alpha(idle); hairline(rec, L, model); }
    rec.alpha(1);
    // 4. targets, always (a press in idle mode wakes the page)
    const press = (key) => () => { if (actions && actions.press) actions.press(key); };
    const B = L.buttons, r = B.r;
    rec.target(B.prev - r, B.y - r, 2 * r, 2 * r, press('prev'), 'prev', r);
    rec.target(B.play - r, B.y - r, 2 * r, 2 * r, press('play'), 'play', r);
    rec.target(B.next - r, B.y - r, 2 * r, 2 * r, press('next'), 'next', r);
    rec.target(L.diag.x, L.diag.y, L.diag.w, L.diag.h, press('diag'), 'diag');
    rec.target(L.gear.x, L.gear.y, L.gear.w, L.gear.h, press('settings'), 'settings');
}

/**
 * Where on the time bar a finger at sx, sy (page px) is: 0..1 along it, or null when it is not on the bar. The
 * grip reaches well above and below the thin line (a finger, at 60 km/h) and a little past its ends.
 */
function barHit(L, sx, sy) {
    const b = L.bar, k = L.k, padX = 32 * k, padY = 40 * k, cy = b.y + b.h / 2;
    if (sx < b.x - padX || sx > b.x + b.w + padX || Math.abs(sy - cy) > padY) return null;
    return barFrac(L, sx);
}
/** 0..1 along the time bar for page x sx (clamped: a drag may leave the bar sideways). */
function barFrac(L, sx) { return clamp((sx - L.bar.x) / L.bar.w, 0, 1); }

module.exports = { layout, Player, draw, barHit, barFrac };
