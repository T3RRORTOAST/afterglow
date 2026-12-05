'use strict';
/**
 * designs.js - the full-screen page's designs (app.json setting "design"). Each one is
 *
 *   layout(w, h, k, opts) -> the awake layout's own part: where the cover goes in the scene (cover.js reads cover,
 *                            bg, bgColor, bgDark, bright, sat, vignette, bottomShade, shadow, disc, fade), the text,
 *                            the buttons { y, r, prev, play, next, icon }, the time line and the times
 *   draw(rec, L, model, hl) -> the overlay over the scene (text, time line, buttons)
 *
 * Measures are px of a 1920 x 720 page times k = h / 720; things on the right hang off w. The time line is
 * L.bar { x, y, w, h } (a finger on it seeks, player.js barHit) or, for the ring, L.ring { cx, cy, r, width }.
 * Only static drawing: nothing turns or moves but the time (the car's renderer draws a frame when something changes).
 */
const { fmtTime, fit, clamp } = require('./fmt');
const { t: tr } = require('./lang');

const WHITE = [255, 255, 255, 255];
const DIM_ARTIST = [255, 255, 255, 191];   // .75
const DIM_ALBUM = [255, 255, 255, 128];    // .5
const DIM_TIMES = [255, 255, 255, 153];    // .6
const ICON = [255, 255, 255, 230];         // .9
const TRACK = [255, 255, 255, 56];         // .22
const KNOB_SHADOW = [0, 0, 0, 70];
const PLAY_FG = [17, 17, 17, 255];
const FOCUS = [255, 255, 255, 235];        // the controller's ring
const PRESS = [255, 255, 255, 72];         // a skip button just pressed
const PRESS_PLAY = [255, 255, 255, 90];    // the halo round the play button just pressed
const GLASS = [255, 255, 255, 31];         // .12: the ring's and the dock's glass panels
const GLASS_EDGE = [255, 255, 255, 41];
const OUTLINE = [255, 255, 255, 90];       // Kino: the skip buttons' circles
const NIGHT_TEXT = [233, 228, 218, 255];   // Nacht: warm white
const NIGHT_DIM = [233, 228, 218, 128];
const NIGHT_ICON = [233, 228, 218, 150];
const AMBER = [217, 164, 91, 255];
const AMBER_TRACK = [233, 228, 218, 36];
const KINO_DARK = [11, 6, 32];             // Kino: the colour the cover runs out into (a little of the cover's own)
const ACCENT_KINO = [255, 159, 90, 255];

/* ---------- parts ---------- */

function line(rec, s, x, y, size, color, font, maxW, align) {
    if (!s) return;
    const o = { font, literal: true };
    if (align) o.align = align;
    const str = fit((v) => rec.textWidth(v, size, { font, literal: true }), s, maxW);
    if (str) rec.text(str, x, y, size, color, o);
}

/** s in at most two lines of maxW (words; the second one shortened with '…'): [first, second | ''] */
function wrap2(rec, s, size, font, maxW) {
    const str = String(s || '');
    const w = (v) => rec.textWidth(v, size, { font, literal: true });
    if (w(str) <= maxW) return [str, ''];
    const words = str.split(/\s+/);
    let first = '';
    let i = 0;
    for (; i < words.length; i++) {
        const t = first ? first + ' ' + words[i] : words[i];
        if (w(t) > maxW) break;
        first = t;
    }
    if (!first) return [fit(w, str, maxW), ''];
    return [first, fit(w, words.slice(i).join(' '), maxW)];
}

/** Title (one or two lines), artist, album as L.text says; -> the y of the last line drawn */
function texts(rec, L, model) {
    const T = L.text;
    let title = model.title, artist = model.artist;
    if (!title) { title = artist; artist = ''; }
    const al = T.align === 'right' ? 'right' : null;
    let shift = 0;
    if (T.titleLines === 2) {
        const two = wrap2(rec, title, T.titleSize, T.titleFont || 'np_bold', T.maxW);
        line(rec, two[0], T.x, T.titleY, T.titleSize, T.titleColor || WHITE, T.titleFont || 'np_bold', T.maxW, al);
        if (two[1]) { line(rec, two[1], T.x, T.titleY + T.lineH, T.titleSize, T.titleColor || WHITE, T.titleFont || 'np_bold', T.maxW, al); shift = T.lineH; }
    } else {
        line(rec, title, T.x, T.titleY, T.titleSize, T.titleColor || WHITE, T.titleFont || 'np_bold', T.maxW, al);
    }
    let artistLine = artist;
    if (T.albumInline && model.album) artistLine = artist ? artist + ' · ' + model.album : model.album;
    line(rec, artistLine, T.x, T.artistY + shift, T.artistSize, T.artistColor || DIM_ARTIST, T.artistFont || 'np_label', T.maxW, al);
    if (!T.albumInline && T.albumSize) line(rec, model.album, T.x, T.albumY + shift, T.albumSize, DIM_ALBUM, 'np_label', T.maxW, al);
    return shift;
}

function emptyText(rec, L, model) {
    const T = L.text;
    const msg = tr(model && model.iface === 'missing' ? 'No data' : 'Nothing playing');
    line(rec, msg, T.x, T.titleY, T.titleSize, T.titleColor || WHITE, T.titleFont || 'np_bold', T.maxW, T.align === 'right' ? 'right' : null);
}

/** Skip-back / skip-forward: a triangle and a bar, dir -1 (back) or 1 (forward). */
function skipIcon(rec, cx, cy, s, dir, color) {
    const c = color || ICON;
    const h = s / 2, tw = s * 0.78, bw = s * 0.16, gap = s * 0.04;
    const total = tw + gap + bw, x0 = cx - total / 2;
    if (dir < 0) {
        rec.roundRect(x0, cy - h, bw, s, bw / 2, c);
        const tx = x0 + bw + gap;
        rec.quad([[tx, cy], [tx + tw, cy - h], [tx + tw, cy + h], [tx + tw, cy + h]], c);
    } else {
        rec.quad([[x0, cy - h], [x0 + tw, cy], [x0, cy + h], [x0, cy + h]], c);
        rec.roundRect(x0 + tw + gap, cy - h, bw, s, bw / 2, c);
    }
}

/** The play button: a filled disc (bg) with ▶ or ❚❚ (fg); outline: a ring in fg instead of the disc. */
function playButton(rec, cx, cy, r, playing, k, st) {
    const s = st || {};
    const fg = s.fg || PLAY_FG, outline = !!s.outline;
    if (outline) rec.strokeRoundRect(cx - r, cy - r, 2 * r, 2 * r, r, 3 * k, fg);
    else {
        rec.circle(cx, cy + 2 * k, r + 1 * k, [0, 0, 0, 50]);
        rec.circle(cx, cy, r, s.bg || WHITE);
    }
    const sc = r / (52 * k);
    if (playing) {                      // ❚❚
        const bh = 32 * k * sc, bw = 10 * k * sc, g = 10 * k * sc;
        rec.roundRect(cx - g / 2 - bw, cy - bh / 2, bw, bh, 2.5 * k * sc, fg);
        rec.roundRect(cx + g / 2, cy - bh / 2, bw, bh, 2.5 * k * sc, fg);
    } else {                            // ▶, nudged right to sit optically centred
        const th = 34 * k * sc, tw = th * 0.88, x0 = cx - tw / 2 + 3 * k * sc;
        rec.quad([[x0, cy - th / 2], [x0 + tw, cy], [x0, cy + th / 2], [x0, cy + th / 2]], fg);
    }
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
        else rec.circle(x, B.y, B.skipR || r, PRESS);
        return;
    }
    const x = cx(hl.focus);
    if (x === null) return;
    const g = (hl.focus === 'play' ? 8 : 4) * k, rr = (hl.focus === 'play' ? r : B.skipR || r) + g;
    rec.strokeRoundRect(x - rr, B.y - rr, 2 * rr, 2 * rr, rr, 3 * k, FOCUS);
}

/** ⏮ ⏯ ⏭ as L.buttons and L.btn ({ icon, play: playButton's style, skipRing: a circle round ⏮ ⏭ }) say. */
function buttons(rec, L, model, hl) {
    const B = L.buttons, k = L.k, S = L.btn || {};
    highlight(rec, L, hl, true);
    if (S.skipRing) {
        [B.prev, B.next].forEach((x) => rec.strokeRoundRect(x - B.skipR, B.y - B.skipR, 2 * B.skipR, 2 * B.skipR, B.skipR, 2 * k, S.skipRing));
    }
    skipIcon(rec, B.prev, B.y, B.icon, -1, S.icon);
    playButton(rec, B.play, B.y, B.r, !!(model && model.hasTrack && !model.paused), k, S.play);
    skipIcon(rec, B.next, B.y, B.icon, 1, S.icon);
    highlight(rec, L, hl, false);
}

/** elapsed and total ms (null where not known) */
function times(model) {
    const el = typeof model.elapsedMs === 'number' ? model.elapsedMs : null;
    const tot = typeof model.totalMs === 'number' && model.totalMs > 0 ? model.totalMs : null;
    return { el, tot, f: el !== null && tot !== null ? clamp(el / tot, 0, 1) : null };
}

/** The time labels: L.times { y, size, x0, x1, mode: 'both' | 'remain' | 'combined', color } */
function timeLabels(rec, L, model, scrub) {
    const Tm = L.times, t = times(model);
    if (!Tm) return;
    const o = { font: 'np_label', literal: true }, c = Tm.color || DIM_TIMES;
    if (Tm.mode === 'combined') {
        if (t.el !== null && t.tot !== null) rec.text(fmtTime(t.el) + ' / ' + fmtTime(t.tot), Tm.x1, Tm.y, Tm.size, scrub ? WHITE : c, { font: 'np_label', literal: true, align: 'right' });
        return;
    }
    if (t.el !== null) rec.text(fmtTime(t.el), Tm.x0, Tm.y, Tm.size, scrub ? WHITE : c, o);
    if (t.tot !== null) {
        const right = Tm.mode === 'remain' && t.el !== null ? '-' + fmtTime(Math.max(0, t.tot - t.el)) : fmtTime(t.tot);
        rec.text(right, Tm.x1, Tm.y, Tm.size, c, { font: 'np_label', literal: true, align: 'right' });
    }
}

/** A straight time line: L.bar, L.track { kind: 'knob' | 'line' | 'edge', fill, track } */
function straightBar(rec, L, model, scrub) {
    const b = L.bar, k = L.k, S = L.track || {}, t = times(model);
    const fill = S.fill || WHITE, track = S.track || TRACK, r = S.kind === 'edge' ? 0 : b.h / 2;
    if (S.kind === 'edge') rec.fillRect(b.x, b.y, b.w, b.h, track);
    else rec.roundRect(b.x, b.y, b.w, b.h, r, track);
    if (t.f === null) return;
    const fx = b.w * t.f;
    if (fx > 0) {
        if (S.kind === 'edge') rec.fillRect(b.x, b.y, fx, b.h, fill);
        else rec.roundRect(b.x, b.y, Math.max(fx, b.h), b.h, r, fill);
    }
    if (S.kind === 'knob' || scrub) {
        const kx = b.x + fx, ky = b.y + b.h / 2;
        const kr = (L.knobR || 12 * k) * (scrub ? 1.6 : 1);
        rec.circle(kx, ky + 1 * k, kr + 2 * k, KNOB_SHADOW);
        rec.circle(kx, ky, kr, fill === WHITE ? WHITE : fill);
    }
}

/** Dots along L.bar: played white, the rest dim; a dragged finger shows a bigger dot. */
function dotBar(rec, L, model, scrub) {
    const b = L.bar, n = L.track.n, t = times(model), step = b.w / n, r = Math.min(b.h, step * 0.6) / 2;
    const on = t.f === null ? -1 : Math.round(t.f * n);
    for (let i = 0; i < n; i++) {
        const cx = b.x + step * (i + 0.5), cy = b.y + b.h / 2;
        rec.circle(cx, cy, scrub && i === on ? r * 1.8 : r, i < on ? WHITE : TRACK);
    }
}

/** The track's id as a seed: the wave's shape stays the same for one song (a picture, not its sound). */
function seed(model) {
    const s = String(model.trackKey || model.title || '');
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0) / 4294967296;
}

/** Bars like a sound wave along L.bar (decoration: the app does not hear the music). */
function waveBar(rec, L, model, scrub) {
    const b = L.bar, n = L.track.n, t = times(model), gap = b.w / n * 0.38, bw = b.w / n - gap;
    const on = t.f === null ? -1 : t.f * n, s = seed(model) * 6.28;
    const mid = b.y + b.h / 2;
    for (let i = 0; i < n; i++) {
        const v = Math.abs(Math.sin(i * 0.37 + s) * Math.cos(i * 0.11 + 1 + s)) * 0.82 + 0.18;
        const hh = Math.max(bw, b.h * v);
        rec.roundRect(b.x + i * (bw + gap), mid - hh / 2, bw, hh, bw / 2, i < on ? WHITE : TRACK);
    }
    if (scrub && on >= 0) rec.roundRect(b.x + on * (bw + gap) - 1.5 * L.k, b.y - 6 * L.k, 3 * L.k, b.h + 12 * L.k, 1.5 * L.k, WHITE);
}

/** The ring round the cover: L.ring { cx, cy, r, width }, from 12 o'clock clockwise, a knob at the end. */
function ringBar(rec, L, model, scrub) {
    const R = L.ring, k = L.k, t = times(model), w = R.width;
    rec.arc(R.cx, R.cy, R.r - w / 2, R.r + w / 2, 0, 360, TRACK);
    if (t.f === null) return;
    const a = 360 * t.f;
    if (a > 0.5) rec.arc(R.cx, R.cy, R.r - w / 2, R.r + w / 2, 0, a, WHITE, { round: true });
    const rad = a * Math.PI / 180, kx = R.cx + R.r * Math.sin(rad), ky = R.cy - R.r * Math.cos(rad);
    const kr = (scrub ? 1.6 : 1) * 11 * k;
    rec.circle(kx, ky + 1 * k, kr + 2 * k, KNOB_SHADOW);
    rec.circle(kx, ky, kr, WHITE);
}

function timeline(rec, L, model, scrub) {
    const kind = (L.track && L.track.kind) || 'knob';
    if (kind === 'ring') ringBar(rec, L, model, scrub);
    else if (kind === 'dots') dotBar(rec, L, model, scrub);
    else if (kind === 'wave') waveBar(rec, L, model, scrub);
    else straightBar(rec, L, model, scrub);
    timeLabels(rec, L, model, scrub);
}

/** The usual overlay: text, time line, buttons (each design adds its own before or after). */
function standard(rec, L, model, hl) {
    if (model && model.hasTrack) {
        texts(rec, L, model);
        timeline(rec, L, model, !!(hl && hl.scrub));
    } else emptyText(rec, L, model);
    buttons(rec, L, model, hl);
}

/** three buttons in a row from x0 (prev's centre): play's edge 2 x gap right of prev's icon, next as far again */
function row(x0, k, r, icon, gap) {
    const play = x0 + icon / 2 + gap * 2 + r, next = play + (play - x0);
    return { prev: x0, play, next };
}

/* ---------- the designs ---------- */

const D = {};

/** 1 · Klassik: cover left, title, artist, album, time line with knob and the buttons right (opts.side 'left' mirrors). */
D.klassik = {
    name: 'Classic',
    layout(w, h, k, opts) {
        const left = !!(opts && opts.side === 'left');
        const tx = left ? 180 * k : 840 * k, maxW = left ? w - 840 * k - tx : w - 180 * k - tx;
        const titleY = 140 * k + 52 * k, artistY = titleY + 46 * k, albumY = artistY + 36 * k;
        const bar = { x: tx, y: albumY + 88 * k, w: maxW, h: 8 * k };
        const timesY = bar.y + bar.h + 36 * k;
        const by = timesY + 44 * k + 52 * k, r = 52 * k;
        const prev = tx + 22 * k;
        // play's left edge sits 2 x 34k (the mockup's gap) right of prev's 44k-wide icon
        const play = prev + 22 * k + 34 * k * 2 + r, next = play + (play - prev);
        return {
            side: left ? 'left' : 'right',
            bright: 0.5, sat: 1.5, vignette: 0.45, bottomShade: 0,
            cover: { x: left ? w - 192 * k - 536 * k : 192 * k, y: (h - 536 * k) / 2, size: 536 * k, r: 20 * k },
            shadow: { dy: 40 * k, blur: 100 * k, alpha: 0.6 },
            text: { x: tx, maxW, titleY, artistY, albumY, titleSize: 52 * k, artistSize: 30 * k, albumSize: 24 * k },
            bar, knobR: 12 * k, track: { kind: 'knob' },
            timesY, timesSize: 22 * k,
            times: { y: timesY, size: 22 * k, x0: tx, x1: tx + maxW, mode: 'both' },
            buttons: { y: by, r, prev, play, next, icon: 34 * k },
        };
    },
    draw: standard,
};

/** 2 · Bühne: the cover in the middle, title right-aligned on its left, the buttons on its right, a thin line under it. */
D.buehne = {
    name: 'Stage',
    layout(w, h, k) {
        const size = 450 * k, cx = (w - size) / 2, cy = 78 * k;
        const r = 48 * k, x0 = cx + size + 150 * k;
        const bar = { x: cx, y: cy + size + 42 * k, w: size, h: 6 * k };
        return {
            bright: 0.5, sat: 1.5, vignette: 0.45, bottomShade: 0,
            cover: { x: cx, y: cy, size, r: 24 * k },
            shadow: { dy: 36 * k, blur: 90 * k, alpha: 0.6 },
            text: { x: cx - 96 * k, maxW: cx - 96 * k - 144 * k, align: 'right', titleLines: 2, lineH: 58 * k,
                titleY: 250 * k, artistY: 250 * k + 50 * k, albumY: 250 * k + 86 * k, titleSize: 48 * k, artistSize: 30 * k, albumSize: 24 * k },
            bar, track: { kind: 'line' }, knobR: 10 * k,
            times: { y: bar.y + bar.h + 32 * k, size: 21 * k, x0: bar.x, x1: bar.x + bar.w, mode: 'remain' },
            buttons: Object.assign({ y: cy + size / 2, r, icon: 32 * k }, row(x0, k, r, 32 * k, 30 * k)),
        };
    },
    draw: standard,
};

/** 3 · Kino: the cover large on the right, running out into the dark; big title; the time along the bottom edge. */
D.kino = {
    name: 'Cinema',
    layout(w, h, k) {
        const size = 1080 * k, x = w - size;
        const r = 48 * k, sr = 42 * k, x0 = 144 * k + sr;
        return {
            bg: 'solid', bgColor: KINO_DARK, vignette: 0, bottomShade: 0.5,
            cover: { x, y: (h - size) / 2, size, r: 0 },
            shadow: null,
            fade: { x0: x, x1: x + 760 * k },
            label: { x: 144 * k, y: 168 * k, size: 21 * k, text: 'NOW PLAYING' },
            text: { x: 144 * k, maxW: 960 * k, titleLines: 2, lineH: 92 * k, titleY: 268 * k, artistY: 268 * k + 66 * k,
                titleSize: 84 * k, artistSize: 33 * k, albumInline: true },
            bar: { x: 0, y: h - 9 * k, w, h: 9 * k }, track: { kind: 'edge', fill: ACCENT_KINO, track: [255, 255, 255, 38] }, knobR: 12 * k,
            times: { y: h - 30 * k, size: 22 * k, x1: w - 48 * k, mode: 'combined', color: [255, 255, 255, 180] },
            btn: { skipRing: OUTLINE, play: { bg: ACCENT_KINO, fg: [27, 11, 58, 255] } },
            buttons: Object.assign({ y: 596 * k, r, skipR: sr, icon: 30 * k }, { prev: x0, play: x0 + sr + 42 * k + r, next: x0 + sr + 42 * k + r + r + 42 * k + sr }),
        };
    },
    draw(rec, L, model, hl) {
        if (model && model.hasTrack) line(rec, tr(L.label.text), L.label.x, L.label.y, L.label.size, ACCENT_KINO, 'np_med', 600 * L.k);
        standard(rec, L, model, hl);
    },
};

/** 4 · Ring: a round cover in a ring that is the time line; the buttons on a glass bar. */
D.ring = {
    name: 'Ring',
    layout(w, h, k) {
        const cx = 645 * k, cy = h / 2, size = 450 * k, tx = 1080 * k;
        const r = 48 * k, x0 = tx + 66 * k;
        const by = 560 * k;
        const B = Object.assign({ y: by, r, icon: 32 * k }, row(x0, k, r, 32 * k, 26 * k));
        return {
            bright: 0.5, sat: 1.5, vignette: 0.45, bottomShade: 0,
            cover: { x: cx - size / 2, y: cy - size / 2, size, r: size / 2 },
            shadow: { dy: 30 * k, blur: 90 * k, alpha: 0.55 },
            ring: { cx, cy, r: 255 * k, width: 9 * k },
            text: { x: tx, maxW: w - 144 * k - tx, titleLines: 2, lineH: 62 * k, titleY: 215 * k, artistY: 215 * k + 50 * k, titleSize: 54 * k, artistSize: 30 * k },
            track: { kind: 'ring' },
            times: { y: 408 * k, size: 22 * k, x0: tx + 22 * k, mode: 'combined' },
            pill: { x: tx, y: 378 * k, h: 44 * k },
            dock: { x: tx, y: by - 66 * k, w: B.next - tx + 66 * k, h: 132 * k },
            buttons: B,
        };
    },
    draw(rec, L, model, hl) {
        const k = L.k, P = L.pill, Dk = L.dock;
        rec.roundRect(Dk.x, Dk.y, Dk.w, Dk.h, Dk.h / 2, GLASS);
        rec.strokeRoundRect(Dk.x, Dk.y, Dk.w, Dk.h, Dk.h / 2, 1.5 * k, GLASS_EDGE);
        if (model && model.hasTrack) {
            const sh = texts(rec, L, model), t = times(model);
            if (t.el !== null && t.tot !== null) {
                const s = fmtTime(t.el) + ' / ' + fmtTime(t.tot), tw = rec.textWidth(s, L.times.size, { font: 'np_label', literal: true });
                rec.roundRect(P.x, P.y + sh, tw + 44 * k, P.h, P.h / 2, GLASS);
                rec.text(s, P.x + 22 * k, P.y + sh + 30 * k, L.times.size, hl && hl.scrub ? WHITE : [255, 255, 255, 204], { font: 'np_label', literal: true });
            }
            ringBar(rec, L, model, !!(hl && hl.scrub));
        } else {
            emptyText(rec, L, model);
            rec.arc(L.ring.cx, L.ring.cy, L.ring.r - L.ring.width / 2, L.ring.r + L.ring.width / 2, 0, 360, TRACK);
        }
        buttons(rec, L, model, hl);
    },
};

/** 5 · Vinyl: the record peeks out of the sleeve (both in the scene); dots for the time. */
D.vinyl = {
    name: 'Vinyl',
    layout(w, h, k) {
        const size = 510 * k, x = 144 * k, y = (h - size) / 2, tx = 1020 * k, maxW = w - 144 * k - tx;
        const r = 48 * k;
        return {
            bright: 0.5, sat: 1.5, vignette: 0.45, bottomShade: 0,
            cover: { x, y, size, r: 9 * k },
            shadow: { dy: 24 * k, blur: 70 * k, alpha: 0.6 },
            disc: { cx: x + size / 2 + 230 * k, cy: h / 2, r: 247 * k, lr: 82 * k },
            text: { x: tx, maxW, titleLines: 2, lineH: 62 * k, titleY: 215 * k, artistY: 215 * k + 50 * k, titleSize: 54 * k, artistSize: 30 * k, albumInline: true },
            bar: { x: tx, y: 368 * k, w: Math.min(maxW, 714 * k), h: 9 * k }, track: { kind: 'dots', n: 48 },
            times: { y: 368 * k + 46 * k, size: 21 * k, x0: tx, x1: tx + Math.min(maxW, 714 * k), mode: 'both' },
            buttons: Object.assign({ y: 540 * k, r, icon: 32 * k }, row(tx + 22 * k, k, r, 32 * k, 30 * k)),
        };
    },
    draw: standard,
};

/** 6 · Welle: small cover and title on top, the buttons top right, a wide wave of bars as the time line. */
D.welle = {
    name: 'Wave',
    layout(w, h, k) {
        const size = 285 * k, tx = 480 * k, r = 48 * k;
        const x0 = w - 144 * k - 248 * k;             // next's icon ends 144k from the right edge (row: next = x0 + 232k)
        const B = Object.assign({ y: 96 * k + size / 2, r, icon: 32 * k }, row(x0, k, r, 32 * k, 26 * k));
        return {
            bright: 0.5, sat: 1.5, vignette: 0.45, bottomShade: 0,
            cover: { x: 144 * k, y: 96 * k, size, r: 18 * k },
            shadow: { dy: 24 * k, blur: 60 * k, alpha: 0.5 },
            text: { x: tx, maxW: B.prev - 60 * k - 16 * k - tx, titleLines: 2, lineH: 64 * k, titleY: 190 * k, artistY: 190 * k + 52 * k, titleSize: 56 * k, artistSize: 30 * k, albumInline: true },
            bar: { x: 144 * k, y: 450 * k, w: w - 288 * k, h: 135 * k }, track: { kind: 'wave', n: 120 },
            times: { y: 640 * k, size: 22 * k, x0: 144 * k, x1: w - 144 * k, mode: 'both' },
            buttons: B,
        };
    },
    draw: standard,
};

/** 7 · Nacht: black (OLED), no blurred cover, thin warm type, the time large, an amber hairline. */
D.nacht = {
    name: 'Night',
    layout(w, h, k) {
        const size = 225 * k, tx = 435 * k, r = 42 * k;
        return {
            bg: 'solid', bgColor: [0, 0, 0], vignette: 0, bottomShade: 0,
            cover: { x: 144 * k, y: 165 * k, size, r: 15 * k },
            shadow: null,
            text: { x: tx, maxW: 760 * k, titleLines: 2, lineH: 76 * k, titleY: 230 * k, artistY: 230 * k + 54 * k,
                titleSize: 64 * k, artistSize: 30 * k, titleFont: 'np_light', titleColor: NIGHT_TEXT, artistColor: AMBER, artistFont: 'np_light' },
            big: { x: w - 144 * k, y: 290 * k, size: 160 * k, sub: 27 * k },
            bar: { x: 144 * k, y: 494 * k, w: w - 288 * k, h: 3 * k }, track: { kind: 'line', fill: AMBER, track: AMBER_TRACK }, knobR: 9 * k,
            btn: { icon: NIGHT_ICON, play: { outline: true, fg: AMBER } },
            buttons: Object.assign({ y: 600 * k, r, icon: 28 * k }, row(144 * k + 14 * k, k, r, 28 * k, 30 * k)),
        };
    },
    draw(rec, L, model, hl) {
        if (model && model.hasTrack) {
            texts(rec, L, model);
            const t = times(model), G = L.big;
            if (t.el !== null) rec.text(fmtTime(t.el), G.x, G.y, G.size, hl && hl.scrub ? AMBER : NIGHT_TEXT, { font: 'np_light', literal: true, align: 'right' });
            if (t.el !== null && t.tot !== null) rec.text(tr('{t} left', { t: fmtTime(Math.max(0, t.tot - t.el)) }), G.x, G.y + 50 * L.k, G.sub, NIGHT_DIM, { font: 'np_light', literal: true, align: 'right' });
            straightBar(rec, L, model, !!(hl && hl.scrub));
        } else emptyText(rec, L, model);
        buttons(rec, L, model, hl);
    },
};

/** 8 · Farbfläche mit Dock: the cover's colour as a plane, the cover at the right edge, buttons and time in a glass dock. */
D.dock = {
    name: 'Colour field with dock',
    layout(w, h, k) {
        const size = h, x = w - size, r = 42 * k;
        const panel = { x: 144 * k, y: 450 * k, w: 930 * k, h: 132 * k };
        const B = Object.assign({ y: panel.y + panel.h / 2, r, icon: 30 * k }, row(panel.x + 54 * k, k, r, 30 * k, 22 * k));
        const bx = B.next + 66 * k, bw = panel.x + panel.w - 42 * k - bx;
        return {
            bg: 'solid', bgDark: 0.6, vignette: 0, bottomShade: 0,
            cover: { x, y: 0, size, r: 0 },
            shadow: null,
            fade: { x0: x, x1: x + 260 * k },
            text: { x: 144 * k, maxW: x - 144 * k - 144 * k, titleLines: 2, lineH: 78 * k, titleY: 190 * k, artistY: 190 * k + 58 * k, titleSize: 69 * k, artistSize: 33 * k, artistColor: [255, 255, 255, 204] },
            panel,
            bar: { x: bx, y: panel.y + 44 * k, w: bw, h: 15 * k }, track: { kind: 'line' }, knobR: 12 * k,
            times: { y: panel.y + 98 * k, size: 21 * k, x0: bx, x1: bx + bw, mode: 'both', color: [255, 255, 255, 191] },
            buttons: B,
        };
    },
    draw(rec, L, model, hl) {
        const P = L.panel, k = L.k;
        rec.roundRect(P.x, P.y, P.w, P.h, 42 * k, [255, 255, 255, 36]);
        rec.strokeRoundRect(P.x, P.y, P.w, P.h, 42 * k, 1.5 * k, [255, 255, 255, 51]);
        standard(rec, L, model, hl);
    },
};

const ORDER = ['klassik', 'buehne', 'kino', 'ring', 'vinyl', 'welle', 'nacht', 'dock'];

/** the design for a setting's value (unknown: Klassik) */
function design(id) { return D[id] ? id : 'klassik'; }

module.exports = { D, ORDER, design, line, skipIcon, playButton, highlight, wrap2, times, seed };
