'use strict';
/**
 * diag.js - the diagnosis, drawn inside the player's own screen (on the renderer, like the player: no HMI
 * screen of its own, which the HMI took as a popup and swapped with the player).
 *
 * drawDiag(rec, w, h, rows, o): one page, a heading and two columns (label, value), one row per entry.
 *   rows: [[label, value], ...], both strings. Values that are too long end with '…'.
 *   o (optional): { top: y where the page starts, title, foot: a small line at the bottom right (version, page,
 *   time: so a photo of the page says what it shows), pad: side margin, bottom: room kept free at the bottom }.
 * screen(rec, w, h, page, o): the whole screen - page, buttons (previous / next page, close) as targets with
 *   keys diag_prev / diag_next / diag_close, o = { index, count, foot, actions: { press(key) }, focus: key }.
 * Shows only states, sizes, formats and error classes (no titles or picture contents: main.js
 * decides what goes in).
 */
const { fit } = require('./fmt');

const BG = '#0b0c10';
const LABEL = [255, 255, 255, 153];    // .6
const LINE = [255, 255, 255, 18];
const TOP = 90;                         // rows start here; the heading sits above
const ICON = [255, 255, 255, 230];
const RING = [255, 255, 255, 235];
const BTN_BG = [255, 255, 255, 30];
const DOT = [255, 255, 255, 64];

function drawDiag(rec, w, h, rows, o) {
    rows = rows || [];
    o = o || {};
    const y0 = o.top || 0, footH = (o.foot ? 30 : 0) + (o.bottom || 0);
    rec.fillRect(0, y0, w, h - y0, BG);
    const pad = o.pad || Math.round(Math.max(20, Math.min(56, w * 0.035)));
    rec.text(o.title || 'Now Playing · Diagnose', pad, y0 + 56, 30, '#ffffff', { font: 'np_bold', literal: true });
    if (o.foot) rec.text(String(o.foot), w - pad, h - 10 - (o.bottom || 0), 18, LABEL, { font: 'np_label', literal: true, align: 'right' });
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

/** Measures of the diagnosis screen for a w x h page (k = h / 720, as the player's). */
function layout(w, h) {
    const k = h / 720;
    const navH = 110 * k, r = 38 * k, cy = h - navH / 2 - 4 * k;
    return {
        k, pad: Math.round(150 * k), top: Math.round(20 * k), bottom: Math.round(navH),
        close: { x: w - 150 * k, y: 40 * k, size: 56 * k },
        prev: { cx: w / 2 - 230 * k, cy, r }, next: { cx: w / 2 + 230 * k, cy, r },
        dots: { cx: w / 2, cy },
    };
}

function chevron(rec, cx, cy, s, dir, width) {
    const h = s / 2, x0 = cx - (dir * s) / 4;
    rec.polyline([[x0, cy - h], [x0 + (dir * s) / 2, cy], [x0, cy + h]], width, ICON);
}

/** The whole diagnosis screen: one page, its buttons (targets) and where it is. */
function screen(rec, w, h, page, o) {
    o = o || {};
    const D = layout(w, h), k = D.k, n = o.count || 1, i = o.index || 0;
    rec.fillRect(0, 0, w, h, BG);
    drawDiag(rec, w, h, page.rows, { top: D.top, pad: D.pad, bottom: D.bottom, title: 'Diagnose · ' + page.name, foot: o.foot });
    // previous / next page, the page dots between them
    [['prev', D.prev, -1], ['next', D.next, 1]].forEach((b) => {
        const B = b[1];
        rec.circle(B.cx, B.cy, B.r, BTN_BG);
        chevron(rec, B.cx, B.cy, B.r * 0.75, b[2], 5 * k);
        if (o.focus === 'diag_' + b[0]) rec.strokeRoundRect(B.cx - B.r - 6 * k, B.cy - B.r - 6 * k, 2 * B.r + 12 * k, 2 * B.r + 12 * k, B.r + 6 * k, 3 * k, RING);
    });
    const gap = 26 * k;
    for (let j = 0; j < n; j++) rec.circle(D.dots.cx + (j - (n - 1) / 2) * gap, D.dots.cy, (j === i ? 7 : 5) * k, j === i ? ICON : DOT);
    // close: an X where the player has its 'i'
    const C = D.close, c = C.size / 2, q = C.size * 0.2;
    rec.strokeRoundRect(C.x + 1.5 * k, C.y + 1.5 * k, C.size - 3 * k, C.size - 3 * k, c - 1.5 * k, 3 * k, LABEL);
    rec.line(C.x + c - q, C.y + c - q, C.x + c + q, C.y + c + q, 3.5 * k, ICON);
    rec.line(C.x + c + q, C.y + c - q, C.x + c - q, C.y + c + q, 3.5 * k, ICON);
    if (o.focus === 'diag_close') rec.strokeRoundRect(C.x - 6 * k, C.y - 6 * k, C.size + 12 * k, C.size + 12 * k, c + 6 * k, 3 * k, RING);
    // targets
    const press = (key) => () => { if (o.actions && o.actions.press) o.actions.press(key); };
    rec.target(D.prev.cx - D.prev.r * 1.6, D.prev.cy - D.prev.r * 1.6, D.prev.r * 3.2, D.prev.r * 3.2, press('diag_prev'), 'diag_prev', D.prev.r * 1.6);
    rec.target(D.next.cx - D.next.r * 1.6, D.next.cy - D.next.r * 1.6, D.next.r * 3.2, D.next.r * 3.2, press('diag_next'), 'diag_next', D.next.r * 1.6);
    rec.target(C.x - 10 * k, C.y - 10 * k, C.size + 20 * k, C.size + 20 * k, press('diag_close'), 'diag_close', c + 10 * k);
}

module.exports = { drawDiag, screen, layout };
