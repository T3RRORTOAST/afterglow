'use strict';
/**
 * diag.js - one diagnosis page: a heading and two columns (label, value), one row per entry.
 * rows: [[label, value], ...], both strings. Values that are too long end with '…'.
 * o (optional): { top: y where the page starts (below a slim tab bar), title, foot: a small line at
 * the bottom right (version, page, time: so a photo of the page says what it shows) }.
 * Shows only states, sizes, formats and error classes (no titles or picture contents: main.js
 * decides what goes in).
 */
const { fit } = require('./fmt');

const BG = '#0b0c10';
const LABEL = [255, 255, 255, 153];    // .6
const LINE = [255, 255, 255, 18];
const TOP = 90;                         // rows start here; the heading sits above

function drawDiag(rec, w, h, rows, o) {
    rows = rows || [];
    o = o || {};
    const y0 = o.top || 0, footH = o.foot ? 30 : 0;
    rec.fillRect(0, y0, w, h - y0, BG);
    const pad = Math.round(Math.max(20, Math.min(56, w * 0.035)));
    rec.text(o.title || 'Now Playing · Diagnose', pad, y0 + 56, 30, '#ffffff', { font: 'np_bold', literal: true });
    if (o.foot) rec.text(String(o.foot), w - pad, h - 10, 18, LABEL, { font: 'np_label', literal: true, align: 'right' });
    if (!rows.length) return;

    const top0 = y0 + TOP;
    const rowH = Math.min(44, (h - footH - top0) / rows.length), fs = rowH * 0.55;
    const lOpt = { font: 'np_label', literal: true }, vOpt = { font: 'np_med', literal: true };
    let lw = 0;
    rows.forEach((r) => { lw = Math.max(lw, rec.textWidth(String(r[0]), fs, lOpt)); });
    const vx = pad + Math.min(lw + 2 * fs, (w - 2 * pad) * 0.45), vw = w - pad - vx;
    rows.forEach((r, i) => {
        const top = top0 + i * rowH, base = top + rowH / 2 + fs * 0.35;
        if (i) rec.fillRect(pad, top, w - 2 * pad, 1, LINE);
        rec.text(fit((s) => rec.textWidth(s, fs, lOpt), String(r[0]), vx - pad - fs), pad, base, fs, LABEL, lOpt);
        rec.text(fit((s) => rec.textWidth(s, fs, vOpt), String(r[1]), vw), vx, base, fs, '#ffffff', vOpt);
    });
}

module.exports = { drawDiag };
