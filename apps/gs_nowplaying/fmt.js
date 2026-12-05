'use strict';
/**
 * fmt.js - small text and number helpers shared by the tile, the player and the diagnosis page.
 */

/** ms -> 'm:ss' (under an hour) or 'h:mm:ss'; '' for no value. */
function fmtTime(ms) {
    if (typeof ms !== 'number' || !isFinite(ms) || ms < 0) return '';
    const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    const two = (n) => (n < 10 ? '0' : '') + n;
    return h ? h + ':' + two(m) + ':' + two(r) : m + ':' + two(r);
}

const FOLD = { 'ä': 'ae', 'ö': 'oe', 'ü': 'ue', 'Ä': 'Ae', 'Ö': 'Oe', 'Ü': 'Ue', 'ß': 'ss' };
const PUNCT = { '‘': "'", '’': "'", '‚': "'", '“': '"', '”': '"', '„': '"', '–': '-', '—': '-', '…': '...' };

/** Text for the widget's own cells, which take printable ASCII only: ä -> ae, é -> e, the rest dropped. */
function asciiFold(s) {
    if (s === null || s === undefined) return '';
    let t = String(s).replace(/[äöüÄÖÜß]/g, (c) => FOLD[c]);
    t = t.replace(/[‘’‚“”„–—…]/g, (c) => PUNCT[c]);
    t = t.normalize('NFD').replace(/[̀-ͯ]/g, '');
    t = t.replace(/[^\x20-\x7e]/g, '');
    return t.replace(/\s+/g, ' ').trim();
}

/** Shorten s with '…' until measure(s) <= maxW (measure: string -> width). */
function fit(measure, s, maxW) {
    const str = String(s === null || s === undefined ? '' : s);
    if (measure(str) <= maxW) return str;
    const cps = Array.from(str);
    if (measure('…') > maxW) return '';
    let lo = 0, hi = cps.length;
    while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (measure(cps.slice(0, mid).join('').replace(/\s+$/, '') + '…') <= maxW) lo = mid; else hi = mid - 1;
    }
    return cps.slice(0, lo).join('').replace(/\s+$/, '') + '…';
}

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

/** easeInOutCubic on 0..1 */
function ease(t) {
    const x = clamp(t, 0, 1);
    return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

module.exports = { fmtTime, asciiFold, fit, clamp, ease };
