'use strict';
/**
 * tile.js - the home-screen tile "Glas" (big widget picture) and the small widget's text cells.
 *
 * geom(sw)  -> scene layout L (contract in the plan): cover.js builds the opaque background scene
 *             from it (blurred cover, shade, shadow, sharp cover); draw() puts text and bar on top.
 * draw(rec, L, model, imgId) records one frame into a kit Recorder.
 * cells(model, big) -> the widget layout's own cells (with umlauts, see clean()), empty on the big tile.
 *
 * Two layouts: 'side' for landscape tiles (the default 384x256: cover left, text right, bar across
 * the bottom) and 'stack' for portrait/square ones (as the mockup: cover top centre, text and bar
 * below). Everything stays inside the safe frame of app.json startWidget.safe = [x, top, bottom]: on the G23
 * (photos 2026-12-05) the HMI cuts about 9 % off the left and right and 8 % off the top and bottom, and lays its
 * own dark shade over the top and the bottom of the big tile; content under it looked cut off, so the frame
 * keeps clear of both. The scene has no bottom shade of its own any more.
 */
const { fmtTime, fit, clamp } = require('./fmt');
const { t: tr } = require('./lang');

const WHITE = '#ffffff';
const DIM = [255, 255, 255, 184];      // .72
const TIMES = [255, 255, 255, 153];    // .6
const TRACK = [255, 255, 255, 56];     // .22
const FILL_PAUSED = [255, 255, 255, 140]; // .55
const BG = '#101217';
const PLACEHOLDER = '#262a33';
const NOTE = '#3a404c';
const CAP = 0.7;                       // cap height of the Ubuntu fonts, share of the size
const SAFE = [0.13, 0.2, 0.19];        // x, top, bottom: clear of the HMI's cut edges (~9 % / ~8 %) and its shade

function geom(sw) {
    sw = sw || {};
    const size = sw.size || [384, 256], k = sw.scale || 1, safe = sw.safe || SAFE;
    const w = Math.round(size[0] * k), h = Math.round(size[1] * k);
    const x0 = Math.round(w * safe[0]), y0 = Math.round(h * safe[1]);
    const x1 = w - x0, y1 = h - Math.round(h * (safe[2] === undefined ? 0.06 : safe[2]));
    const cw = x1 - x0, ch = y1 - y0;
    const mode = h / w >= 0.9 ? 'stack' : 'side';
    const L = {
        key: 'tile-' + mode + '-' + w + 'x' + h, mode, w, h, k,
        bright: 0.55, sat: 1.5, vignette: 0, bottomShade: 0,
        cover: null,
        shadow: { dy: 7 * k, blur: 17 * k, alpha: 0.55 },
        x0, y0, x1, y1,
    };
    const timesSize = (mode === 'side' ? 9 : 10) * k;
    const barH = (mode === 'side' ? 2.5 : 3) * k;
    L.times = { size: timesSize };

    if (mode === 'side') {
        // a small cover, centred in the frame; right of it title and artist, and under them a short bar with the
        // times below it, its baseline on the cover's bottom edge (G23 photo 2026-12-05: a bar across the whole
        // tile ran into the HMI's own shade at the bottom, the cover into the cut at the left)
        const cs = Math.round(ch * 0.62);
        const cy0 = Math.round(y0 + (ch - cs) / 2);
        L.cover = { x: x0, y: cy0, size: cs, r: 6 * k };
        const tx = x0 + cs + 14 * k;
        const timesY = cy0 + cs;
        const barY = Math.round(timesY - timesSize * CAP - 6 * k - barH);
        L.bar = { x: tx, y: barY, w: x1 - tx, h: barH };
        L.times.y = timesY;
        L.text = {
            x: tx, w: x1 - tx, align: 'left', lines: 2,
            cy: Math.round((cy0 + barY - 6 * k) / 2),    // block centred between the cover's top and the bar
            titleSize: 14 * k, artistSize: 11 * k,
            lineH: Math.round(14 * k * 1.2), gap: 6 * k,
        };
    } else {
        const timesY = y1 - 2 * k;
        L.bar = { x: x0, y: Math.round(timesY - timesSize * CAP - 7 * k - barH), w: cw, h: barH };
        L.times.y = timesY;
        const cs = Math.round(Math.min(cw * 0.5, ch * 0.55));
        L.cover = { x: Math.round((w - cs) / 2), y: y0, size: cs, r: 8 * k };
        L.text = {
            x: x0, w: cw, align: 'center', lines: 1,
            top: y0 + cs + 18 * k,                  // cap top of the title
            titleSize: 16 * k, artistSize: 12.5 * k,
            lineH: Math.round(16 * k * 1.2), gap: 7 * k,
        };
    }
    return L;
}

/** Split s into at most n lines of width maxW (word wrap); the last line ends with '…' if cut. */
function wrap(measure, s, maxW, n) {
    const str = String(s === null || s === undefined ? '' : s).replace(/\s+/g, ' ').trim();
    if (n <= 1 || measure(str) <= maxW) return [fit(measure, str, maxW)];
    const words = str.split(' ');
    let line = '', i = 0;
    while (i < words.length) {
        const next = line ? line + ' ' + words[i] : words[i];
        if (measure(next) > maxW) break;
        line = next; i++;
    }
    if (!line) return [fit(measure, str, maxW)];           // first word alone is too wide
    return [line].concat(wrap(measure, words.slice(i).join(' '), maxW, n - 1));
}

/** Neutral cover: rounded square with a quiet note symbol. */
function placeholder(rec, c) {
    rec.roundRect(c.x, c.y, c.size, c.size, c.r, PLACEHOLDER);
    const s = c.size, cx = c.x + s / 2, cy = c.y + s / 2;
    const hr = s * 0.085, hx = cx - s * 0.05, hy = cy + s * 0.13;
    const sw = Math.max(2, s * 0.032), sx = hx + hr - sw, top = cy - s * 0.2;
    rec.circle(hx, hy, hr, NOTE);
    rec.fillRect(sx, top, sw, hy - top, NOTE);
    rec.quad([[sx, top], [sx + s * 0.15, top + s * 0.07], [sx + s * 0.15, top + s * 0.07 + sw * 1.6], [sx, top + sw * 1.6]], NOTE);
}

function draw(rec, L, model, imgId) {
    const m = model || {};
    if (imgId) rec.image(imgId, 0, 0, L.w, L.h);
    else {
        rec.fillRect(0, 0, L.w, L.h, BG);
        if (L.cover) placeholder(rec, L.cover);
    }
    const T = L.text, side = L.mode === 'side';
    const ax = side ? T.x : T.x + T.w / 2;
    const tOpt = { font: 'np_bold', literal: true, align: T.align };
    const aOpt = { font: 'np_label', literal: true, align: T.align };

    if (m.hasTrack) {
        const title = m.title || m.artist || '', artist = m.title ? (m.artist || '') : '';
        const lines = wrap((s) => rec.textWidth(s, T.titleSize, tOpt), title, T.w, T.lines);
        const capT = T.titleSize * CAP, capA = T.artistSize * CAP;
        const restH = artist ? T.gap + capA : 0;
        const blockH = capT + (lines.length - 1) * T.lineH + restH;
        let y = (side ? T.cy - blockH / 2 : T.top) + capT;
        lines.forEach((ln, i) => rec.text(ln, ax, y + i * T.lineH, T.titleSize, WHITE, tOpt));
        y += (lines.length - 1) * T.lineH;
        if (artist) {
            const a = fit((s) => rec.textWidth(s, T.artistSize, aOpt), artist, T.w);
            rec.text(a, ax, y + T.gap + capA, T.artistSize, DIM, aOpt);
        }
    } else {
        const msg = tr(m.iface === 'missing' ? 'No data' : 'Nothing playing');
        const o = { font: 'np_med', literal: true, align: 'center' };
        let size = T.titleSize * 0.85;
        if (rec.textWidth(msg, size, o) > T.w) size = T.artistSize;
        const s = fit((x) => rec.textWidth(x, size, o), msg, T.w);
        const cy = side ? T.cy : T.top + T.titleSize * CAP / 2;
        rec.text(s, T.x + T.w / 2, cy + size * CAP / 2, size, DIM, o);
    }

    const total = m.totalMs;
    if (typeof total === 'number' && total > 0) {
        const B = L.bar, el = clamp(typeof m.elapsedMs === 'number' ? m.elapsedMs : 0, 0, total);
        rec.roundRect(B.x, B.y, B.w, B.h, B.h / 2, TRACK);
        const fw = B.w * el / total;
        if (fw > 0.5) rec.roundRect(B.x, B.y, fw, B.h, Math.min(B.h / 2, fw / 2), m.paused ? FILL_PAUSED : WHITE);
        const o = { font: 'np_med', literal: true };
        rec.text(fmtTime(el), B.x, L.times.y, L.times.size, TIMES, o);
        rec.text(fmtTime(total), B.x + B.w, L.times.y, L.times.size, TIMES, { font: 'np_med', literal: true, align: 'right' });
    }
}

/** Text for a widget cell: one line, with umlauts (app.json startWidget "unicodeText": the kit sends non-ASCII
 * text through the widget's string bundle, kit/runtime/widget-text.js; if that fails it folds ä -> ae itself). */
function clean(s) { return s === null || s === undefined ? '' : String(s).replace(/\s+/g, ' ').trim(); }

/** The widget layout's own cells. The small tile shows them; on the big one the picture says it all. */
function cells(model, big) {
    const m = model || {}, on = !big;
    const has = !!m.hasTrack, total = m.totalMs;
    const bar = has && typeof total === 'number' && total > 0;
    const el = bar ? clamp(typeof m.elapsedMs === 'number' ? m.elapsedMs : 0, 0, total) : 0;
    let title = '', artist = '';
    if (has) {
        title = clean(m.title) || clean(m.artist);
        artist = clean(m.title) ? clean(m.artist) : '';
    } else title = tr('Nothing playing');
    return {
        Title: [on ? title : '', 'Text'],
        TextRecordings: [on ? artist : '', 'Text'],
        TextCam: [on && has ? clean(m.album) : '', 'Text'],
        ProgressbarVisible: [on && bar, 'Bool'],
        Progress: [on && bar ? Math.round(clamp(el / total, 0, 1) * 100) : 0, 'Float'],
        TimeElapsed: [on && bar ? fmtTime(el) : '', 'Text'],
        TimeRemaining: [on && bar ? '-' + fmtTime(total - el) : '', 'Text'],
    };
}

module.exports = { geom, draw, cells, wrap };
