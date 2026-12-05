'use strict';
/**
 * meta.js - turns the raw HmiMediaState fields into plain values.
 *
 * playerMetadata: { firstLineText, firstLineType, secondLineText, secondLineType, threeRowText, uiType, trackId }
 *   line types 1 = ARTIST, 2 = ALBUM, 3 = TITLE, as numbers or as enum names (any case, any prefix).
 * trackProgress:  { elapsed, total, hasProgress }, seconds (or ms when a value is above 6 h in seconds).
 * coverArt.sink:  1/2 or FOND_LEFT/FOND_RIGHT are the rear-seat screens, not ours.
 */

const SIX_H_S = 6 * 3600;           // 21600
const SIX_H_MS = SIX_H_S * 1000;
const INVALID = 0xFFFFFFF0;          // 0xFFFFFFFx = "no value" from the HMI

function str(x) { return typeof x === 'string' ? x.trim() : ''; }

/** 'artist' | 'album' | 'title' | null */
function lineType(t) {
    if (typeof t === 'string') {
        const s = t.trim();
        if (/^\d+$/.test(s)) return lineType(Number(s));
        const u = s.toUpperCase();
        if (u.indexOf('ARTIST') >= 0) return 'artist';
        if (u.indexOf('ALBUM') >= 0) return 'album';
        if (u.indexOf('TITLE') >= 0) return 'title';
        return null;
    }
    if (t === 1) return 'artist';
    if (t === 2) return 'album';
    if (t === 3) return 'title';
    return null;
}

/** playerMetadata -> { title, artist, album, trackId } or null when v is not an object. */
function parseMeta(v) {
    if (!v || typeof v !== 'object') return null;
    const out = { title: '', artist: '', album: '' };
    const lines = [[v.firstLineText, v.firstLineType], [v.secondLineText, v.secondLineType]];
    const untyped = [];
    lines.forEach((l) => {
        const type = lineType(l[1]);
        if (type) { if (!out[type]) out[type] = str(l[0]); } else untyped.push(str(l[0]));
    });
    // lines without a recognised type: first free of title, then artist
    untyped.forEach((text) => {
        if (!out.title) out.title = text;
        else if (!out.artist) out.artist = text;
    });
    if (!out.album && str(v.threeRowText)) out.album = str(v.threeRowText);
    return { title: out.title, artist: out.artist, album: out.album,
        trackId: v.trackId === undefined || v.trackId === null ? null : v.trackId };
}

function num(x) {
    const n = typeof x === 'string' && x.trim() !== '' ? Number(x) : x;
    if (typeof n !== 'number' || !isFinite(n) || n < 0 || n >= INVALID) return null;
    return n;
}

/**
 * trackProgress -> { elapsedMs, totalMs, has } or null when v is not an object.
 * Both values share one unit: ms as soon as one of them is above 21600 (6 h in seconds).
 */
function parseProgress(v) {
    if (!v || typeof v !== 'object') return null;
    const e = num(v.elapsed), t = num(v.total);
    const ms = (e !== null && e > SIX_H_S) || (t !== null && t > SIX_H_S);
    const conv = (n) => {
        if (n === null) return null;
        const r = Math.round(ms ? n : n * 1000);
        return r > SIX_H_MS ? null : r;
    };
    const elapsedMs = conv(e), totalMs = conv(t);
    return { elapsedMs, totalMs, has: v.hasProgress !== false && totalMs !== null };
}

/** true for the rear-seat sinks (1, 2, FOND_LEFT, FOND_RIGHT, anything with FOND/REAR). */
function isRearSink(sink) {
    if (typeof sink === 'number') return sink === 1 || sink === 2;
    if (typeof sink === 'string') {
        const s = sink.trim();
        if (/^\d+$/.test(s)) return isRearSink(Number(s));
        const u = s.toUpperCase();
        return u.indexOf('FOND') >= 0 || u.indexOf('REAR') >= 0;
    }
    return false;
}

module.exports = { parseMeta, parseProgress, isRearSink, lineType };
