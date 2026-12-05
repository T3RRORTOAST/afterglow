'use strict';
/**
 * diag.js - the diagnosis page: a heading and two columns (label, value), one row per entry.
 * rows: [[label, value], ...], both strings. Values that are too long end with '…'.
 * Shows only states, sizes, formats and error classes (no titles or picture contents: main.js
 * decides what goes in).
 */
const { fit } = require('./fmt');

const BG = '#0b0c10';
const LABEL = [255, 255, 255, 153];    // .6
const LINE = [255, 255, 255, 18];
const TOP = 90;                         // rows start here; the heading sits above

function drawDiag(rec, w, h, rows) {
    rows = rows || [];
    rec.fillRect(0, 0, w, h, BG);
    const pad = Math.round(Math.max(20, Math.min(56, w * 0.035)));
    rec.text('Now Playing · Diagnose', pad, 56, 30, '#ffffff', { font: 'np_bold', literal: true });
    if (!rows.length) return;

    const rowH = Math.min(44, (h - TOP) / rows.length), fs = rowH * 0.55;
    const lOpt = { font: 'np_label', literal: true }, vOpt = { font: 'np_med', literal: true };
    let lw = 0;
    rows.forEach((r) => { lw = Math.max(lw, rec.textWidth(String(r[0]), fs, lOpt)); });
    const vx = pad + Math.min(lw + 2 * fs, (w - 2 * pad) * 0.45), vw = w - pad - vx;
    rows.forEach((r, i) => {
        const top = TOP + i * rowH, base = top + rowH / 2 + fs * 0.35;
        if (i) rec.fillRect(pad, top, w - 2 * pad, 1, LINE);
        rec.text(fit((s) => rec.textWidth(s, fs, lOpt), String(r[0]), vx - pad - fs), pad, base, fs, LABEL, lOpt);
        rec.text(fit((s) => rec.textWidth(s, fs, vOpt), String(r[1]), vw), vx, base, fs, '#ffffff', vOpt);
    });
}

module.exports = { drawDiag };
