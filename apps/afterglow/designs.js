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
 *
 * The overlay's colours come from ink(L): light (white, as always) or dark (black, a little see-through; setting
 * "ink", L.ink - the scene is then lightened, player.js). What is drawn at all: L.show { title, artist, album, time,
 * buttons } (settings "show…"); a line left out leaves no gap, the others move up (L.text.anchor 'bottom': down).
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

/** the overlay's colours for L.ink: 'light' (white on the darkened cover) or 'dark' (black on the lightened one) */
const INKS = {
    light: {
        text: WHITE, artist: DIM_ARTIST, album: DIM_ALBUM, times: DIM_TIMES, icon: ICON, track: TRACK, fill: WHITE,
        knobShadow: KNOB_SHADOW, playBg: WHITE, playFg: PLAY_FG, focus: FOCUS, press: PRESS, pressPlay: PRESS_PLAY,
        glass: GLASS, glassEdge: GLASS_EDGE, outline: OUTLINE, pill: [255, 255, 255, 204],
        panel: [255, 255, 255, 36], panelEdge: [255, 255, 255, 51], dockArtist: [255, 255, 255, 204], dockTimes: [255, 255, 255, 191],
        kinoTrack: [255, 255, 255, 38], kinoTimes: [255, 255, 255, 180], kinoPlayFg: [27, 11, 58, 255],
    },
    dark: {
        text: [0, 0, 0, 222], artist: [0, 0, 0, 166], album: [0, 0, 0, 122], times: [0, 0, 0, 140], icon: [0, 0, 0, 205],
        track: [0, 0, 0, 46], fill: [0, 0, 0, 210], knobShadow: [0, 0, 0, 34], playBg: [0, 0, 0, 196], playFg: [255, 255, 255, 245],
        focus: [0, 0, 0, 205], press: [0, 0, 0, 40], pressPlay: [0, 0, 0, 46],
        glass: [255, 255, 255, 84], glassEdge: [0, 0, 0, 26], outline: [0, 0, 0, 90], pill: [0, 0, 0, 190],
        panel: [255, 255, 255, 84], panelEdge: [0, 0, 0, 26], dockArtist: [0, 0, 0, 175], dockTimes: [0, 0, 0, 150],
        kinoTrack: [0, 0, 0, 38], kinoTimes: [0, 0, 0, 150], kinoPlayFg: [27, 11, 58, 255],
    },
};
/** everything shown (L.show's default) */
const ALL = { title: true, artist: true, album: true, time: true, buttons: true };

function ink(L) { return INKS[L && L.ink === 'dark' ? 'dark' : 'light']; }
function shows(L) { return (L && L.show) || ALL; }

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

/**
 * Title (one or two lines), artist, album as L.text says, those L.show leaves on; -> how far what comes under the
 * text moves (a second title line: down; a line left out: up). A line left out takes its gap with it: the lines
 * under it move up (L.text.anchor 'bottom': the lines over it move down, the text stays on what is under it).
 */
function texts(rec, L, model) {
    const T = L.text, C = ink(L), V = shows(L);
    let title = V.title ? model.title : '', artist = V.artist ? model.artist : '';
    const album = V.album ? model.album : '';
    if (V.title && !title) { title = artist; artist = ''; }
    const al = T.align === 'right' ? 'right' : null;
    const hasAlbumLine = !T.albumInline && !!T.albumSize;
    // the lines' gaps (baseline to baseline) and which of them are left out
    const gTitle = T.artistY - T.titleY, gArtist = hasAlbumLine ? T.albumY - T.artistY : gTitle;
    const onArtist = V.artist || (T.albumInline && V.album), onAlbum = hasAlbumLine && V.album;
    let dTitle = 0, dArtist = 0, dAlbum = 0, after = 0;
    if (T.anchor === 'bottom') {
        if (hasAlbumLine && !onAlbum) { dTitle += gArtist; dArtist += gArtist; }
        if (!onArtist) dTitle += gTitle;
    } else {
        if (!V.title) { dArtist -= gTitle; dAlbum -= gTitle; after -= gTitle; }
        if (!onArtist) { dAlbum -= gArtist; after -= gArtist; }
        if (hasAlbumLine && !onAlbum) after -= gArtist;
    }
    let shift = 0;
    const tc = T.titleColor || C.text, tf = T.titleFont || 'np_bold';
    if (title && T.titleLines === 2) {
        const two = wrap2(rec, title, T.titleSize, tf, T.maxW);
        line(rec, two[0], T.x, T.titleY + dTitle, T.titleSize, tc, tf, T.maxW, al);
        if (two[1]) { line(rec, two[1], T.x, T.titleY + dTitle + T.lineH, T.titleSize, tc, tf, T.maxW, al); shift = T.lineH; }
    } else if (title) {
        line(rec, title, T.x, T.titleY + dTitle, T.titleSize, tc, tf, T.maxW, al);
    }
    let artistLine = artist;
    if (T.albumInline && album) artistLine = artist ? artist + ' · ' + album : album;
    line(rec, artistLine, T.x, T.artistY + shift + dArtist, T.artistSize, T.artistColor || C.artist, T.artistFont || 'np_label', T.maxW, al);
    if (hasAlbumLine) line(rec, album, T.x, T.albumY + shift + dAlbum, T.albumSize, C.album, 'np_label', T.maxW, al);
    return shift + after;
}

function emptyText(rec, L, model) {
    const T = L.text;
    const msg = tr(model && model.iface === 'missing' ? 'No data' : 'Nothing playing');
    line(rec, msg, T.x, T.titleY, T.titleSize, T.titleColor || ink(L).text, T.titleFont || 'np_bold', T.maxW, T.align === 'right' ? 'right' : null);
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
    const B = L.buttons, k = L.k, r = B.r, C = ink(L);
    const cx = (key) => (key === 'prev' ? B.prev : key === 'play' ? B.play : key === 'next' ? B.next : null);
    if (under) {
        const x = cx(hl.pressed);
        if (x === null) return;
        if (hl.pressed === 'play') rec.circle(x, B.y, r + 12 * k, C.pressPlay);
        else rec.circle(x, B.y, B.skipR || r, C.press);
        return;
    }
    const x = cx(hl.focus);
    if (x === null) return;
    const g = (hl.focus === 'play' ? 8 : 4) * k, rr = (hl.focus === 'play' ? r : B.skipR || r) + g;
    rec.strokeRoundRect(x - rr, B.y - rr, 2 * rr, 2 * rr, rr, 3 * k, C.focus);
}

/** ⏮ ⏯ ⏭ as L.buttons and L.btn ({ icon, play: playButton's style, skipRing: a circle round ⏮ ⏭ }) say. */
function buttons(rec, L, model, hl) {
    const B = L.buttons, k = L.k, S = L.btn || {}, C = ink(L);
    const play = Object.assign({ bg: C.playBg, fg: C.playFg }, S.play);
    highlight(rec, L, hl, true);
    if (S.skipRing) {
        [B.prev, B.next].forEach((x) => rec.strokeRoundRect(x - B.skipR, B.y - B.skipR, 2 * B.skipR, 2 * B.skipR, B.skipR, 2 * k, S.skipRing));
    }
    skipIcon(rec, B.prev, B.y, B.icon, -1, S.icon || C.icon);
    playButton(rec, B.play, B.y, B.r, !!(model && model.hasTrack && !model.paused), k, play);
    skipIcon(rec, B.next, B.y, B.icon, 1, S.icon || C.icon);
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
    const C = ink(L), o = { font: 'np_label', literal: true }, c = Tm.color || C.times;
    if (Tm.mode === 'combined') {
        if (t.el !== null && t.tot !== null) rec.text(fmtTime(t.el) + ' / ' + fmtTime(t.tot), Tm.x1, Tm.y, Tm.size, scrub ? C.text : c, { font: 'np_label', literal: true, align: 'right' });
        return;
    }
    if (t.el !== null) rec.text(fmtTime(t.el), Tm.x0, Tm.y, Tm.size, scrub ? C.text : c, o);
    if (t.tot !== null) {
        const right = Tm.mode === 'remain' && t.el !== null ? '-' + fmtTime(Math.max(0, t.tot - t.el)) : fmtTime(t.tot);
        rec.text(right, Tm.x1, Tm.y, Tm.size, c, { font: 'np_label', literal: true, align: 'right' });
    }
}

/** A straight time line: L.bar, L.track { kind: 'knob' | 'line' | 'edge', fill, track } */
function straightBar(rec, L, model, scrub) {
    const b = L.bar, k = L.k, S = L.track || {}, t = times(model), C = ink(L);
    const fill = S.fill || C.fill, track = S.track || C.track, r = S.kind === 'edge' ? 0 : b.h / 2;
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
        rec.circle(kx, ky + 1 * k, kr + 2 * k, C.knobShadow);
        rec.circle(kx, ky, kr, fill);
    }
}

/** Dots along L.bar: played white, the rest dim; a dragged finger shows a bigger dot. */
function dotBar(rec, L, model, scrub) {
    const b = L.bar, n = L.track.n, t = times(model), step = b.w / n, r = Math.min(b.h, step * 0.6) / 2, C = ink(L);
    const on = t.f === null ? -1 : Math.round(t.f * n);
    for (let i = 0; i < n; i++) {
        const cx = b.x + step * (i + 0.5), cy = b.y + b.h / 2;
        rec.circle(cx, cy, scrub && i === on ? r * 1.8 : r, i < on ? C.fill : C.track);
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
    const on = t.f === null ? -1 : t.f * n, s = seed(model) * 6.28, C = ink(L);
    const mid = b.y + b.h / 2;
    for (let i = 0; i < n; i++) {
        const v = Math.abs(Math.sin(i * 0.37 + s) * Math.cos(i * 0.11 + 1 + s)) * 0.82 + 0.18;
        const hh = Math.max(bw, b.h * v);
        rec.roundRect(b.x + i * (bw + gap), mid - hh / 2, bw, hh, bw / 2, i < on ? C.fill : C.track);
    }
    if (scrub && on >= 0) rec.roundRect(b.x + on * (bw + gap) - 1.5 * L.k, b.y - 6 * L.k, 3 * L.k, b.h + 12 * L.k, 1.5 * L.k, C.fill);
}

/** The ring round the cover: L.ring { cx, cy, r, width }, from 12 o'clock clockwise, a knob at the end. */
function ringBar(rec, L, model, scrub) {
    const R = L.ring, k = L.k, t = times(model), w = R.width, C = ink(L);
    rec.arc(R.cx, R.cy, R.r - w / 2, R.r + w / 2, 0, 360, C.track);
    if (t.f === null) return;
    const a = 360 * t.f;
    if (a > 0.5) rec.arc(R.cx, R.cy, R.r - w / 2, R.r + w / 2, 0, a, C.fill, { round: true });
    const rad = a * Math.PI / 180, kx = R.cx + R.r * Math.sin(rad), ky = R.cy - R.r * Math.cos(rad);
    const kr = (scrub ? 1.6 : 1) * 11 * k;
    rec.circle(kx, ky + 1 * k, kr + 2 * k, C.knobShadow);
    rec.circle(kx, ky, kr, C.fill);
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
    const V = shows(L);
    if (model && model.hasTrack) {
        texts(rec, L, model);
        if (V.time) timeline(rec, L, model, !!(hl && hl.scrub));
    } else emptyText(rec, L, model);
    if (V.buttons) buttons(rec, L, model, hl);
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
            text: { x: tx, maxW, titleY, artistY, albumY, titleSize: 52 * k, artistSize: 30 * k, albumSize: 24 * k, anchor: 'bottom' },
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
    layout(w, h, k, opts) {
        const size = 1080 * k, x = w - size, C = INKS[opts && opts.ink === 'dark' ? 'dark' : 'light'];
        const r = 48 * k, sr = 42 * k, x0 = 144 * k + sr;
        return {
            bg: 'solid', bgColor: KINO_DARK, vignette: 0, bottomShade: 0.5,
            cover: { x, y: (h - size) / 2, size, r: 0 },
            shadow: null,
            fade: { x0: x, x1: x + 760 * k },
            label: { x: 144 * k, y: 168 * k, size: 21 * k, text: 'NOW PLAYING' },
            text: { x: 144 * k, maxW: 960 * k, titleLines: 2, lineH: 92 * k, titleY: 268 * k, artistY: 268 * k + 66 * k,
                titleSize: 84 * k, artistSize: 33 * k, albumInline: true },
            bar: { x: 0, y: h - 9 * k, w, h: 9 * k }, track: { kind: 'edge', fill: ACCENT_KINO, track: C.kinoTrack }, knobR: 12 * k,
            times: { y: h - 30 * k, size: 22 * k, x1: w - 48 * k, mode: 'combined', color: C.kinoTimes },
            btn: { skipRing: C.outline, play: { bg: ACCENT_KINO, fg: C.kinoPlayFg } },
            // the dark ink: the cover runs out into a light plane of its own colour (player.js: lift)
            dark: { bgColor: null, bgDark: 1, lift: 0.7, bottomShade: 0 },
            buttons: Object.assign({ y: 596 * k, r, skipR: sr, icon: 30 * k }, { prev: x0, play: x0 + sr + 42 * k + r, next: x0 + sr + 42 * k + r + r + 42 * k + sr }),
        };
    },
    draw(rec, L, model, hl) {
        if (model && model.hasTrack && shows(L).title) line(rec, tr(L.label.text), L.label.x, L.label.y, L.label.size, ACCENT_KINO, 'np_med', 600 * L.k);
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
        const k = L.k, P = L.pill, Dk = L.dock, C = ink(L), V = shows(L);
        if (V.buttons) {
            rec.roundRect(Dk.x, Dk.y, Dk.w, Dk.h, Dk.h / 2, C.glass);
            rec.strokeRoundRect(Dk.x, Dk.y, Dk.w, Dk.h, Dk.h / 2, 1.5 * k, C.glassEdge);
        }
        if (model && model.hasTrack) {
            const sh = texts(rec, L, model), t = times(model);
            if (V.time && t.el !== null && t.tot !== null) {
                const s = fmtTime(t.el) + ' / ' + fmtTime(t.tot), tw = rec.textWidth(s, L.times.size, { font: 'np_label', literal: true });
                rec.roundRect(P.x, P.y + sh, tw + 44 * k, P.h, P.h / 2, C.glass);
                rec.text(s, P.x + 22 * k, P.y + sh + 30 * k, L.times.size, hl && hl.scrub ? C.text : C.pill, { font: 'np_label', literal: true });
            }
            if (V.time) ringBar(rec, L, model, !!(hl && hl.scrub));
        } else {
            emptyText(rec, L, model);
            if (V.time) rec.arc(L.ring.cx, L.ring.cy, L.ring.r - L.ring.width / 2, L.ring.r + L.ring.width / 2, 0, 360, C.track);
        }
        if (V.buttons) buttons(rec, L, model, hl);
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
        const V = shows(L);
        if (model && model.hasTrack) {
            texts(rec, L, model);
        }
        if (model && model.hasTrack && V.time) {
            const t = times(model), G = L.big;
            if (t.el !== null) rec.text(fmtTime(t.el), G.x, G.y, G.size, hl && hl.scrub ? AMBER : NIGHT_TEXT, { font: 'np_light', literal: true, align: 'right' });
            if (t.el !== null && t.tot !== null) rec.text(tr('{t} left', { t: fmtTime(Math.max(0, t.tot - t.el)) }), G.x, G.y + 50 * L.k, G.sub, NIGHT_DIM, { font: 'np_light', literal: true, align: 'right' });
            straightBar(rec, L, model, !!(hl && hl.scrub));
        }
        if (!(model && model.hasTrack)) emptyText(rec, L, model);
        if (V.buttons) buttons(rec, L, model, hl);
    },
};

/** 8 · Farbfläche mit Dock: the cover's colour as a plane, the cover at the right edge, buttons and time in a glass dock. */
D.dock = {
    name: 'Colour field with dock',
    layout(w, h, k, opts) {
        const size = h, x = w - size, r = 42 * k, C = INKS[opts && opts.ink === 'dark' ? 'dark' : 'light'];
        const panel = { x: 144 * k, y: 450 * k, w: 930 * k, h: 132 * k };
        const B = Object.assign({ y: panel.y + panel.h / 2, r, icon: 30 * k }, row(panel.x + 54 * k, k, r, 30 * k, 22 * k));
        const bx = B.next + 66 * k, bw = panel.x + panel.w - 42 * k - bx;
        return {
            bg: 'solid', bgDark: 0.6, vignette: 0, bottomShade: 0,
            cover: { x, y: 0, size, r: 0 },
            shadow: null,
            fade: { x0: x, x1: x + 260 * k },
            text: { x: 144 * k, maxW: x - 144 * k - 144 * k, titleLines: 2, lineH: 78 * k, titleY: 190 * k, artistY: 190 * k + 58 * k, titleSize: 69 * k, artistSize: 33 * k, artistColor: C.dockArtist },
            panel,
            bar: { x: bx, y: panel.y + 44 * k, w: bw, h: 15 * k }, track: { kind: 'line' }, knobR: 12 * k,
            times: { y: panel.y + 98 * k, size: 21 * k, x0: bx, x1: bx + bw, mode: 'both', color: C.dockTimes },
            buttons: B,
            // the dark ink: the cover's colour as a light plane (player.js: lift)
            dark: { bgDark: 1, lift: 0.55 },
        };
    },
    draw(rec, L, model, hl) {
        const P = L.panel, k = L.k, C = ink(L), V = shows(L);
        if (V.buttons || V.time) {
            rec.roundRect(P.x, P.y, P.w, P.h, 42 * k, C.panel);
            rec.strokeRoundRect(P.x, P.y, P.w, P.h, 42 * k, 1.5 * k, C.panelEdge);
        }
        standard(rec, L, model, hl);
    },
};

const ORDER = ['klassik', 'buehne', 'kino', 'ring', 'vinyl', 'welle', 'nacht', 'dock'];

/** the design for a setting's value (unknown: Klassik) */
function design(id) { return D[id] ? id : 'klassik'; }

module.exports = { D, ORDER, design, line, skipIcon, playButton, highlight, wrap2, times, seed, INKS, ALL, ink, shows };
