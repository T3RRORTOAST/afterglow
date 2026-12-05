'use strict';
/**
 * demo.js - made-up songs for the emulator and the PC preview.
 *
 * Feeds the Media model through the same entry points as the car (onMeta / onProgress / onCover with
 * HmiMediaState-shaped values), so parsing, cover chunks, pause detection and rear-sink filtering all run.
 * Each song plays 25 s, starting 25 s before its end. Song 2 pauses from its 10th to its 16th second,
 * song 3 has no cover (totalSize 0).
 */
const { Canvas } = require('./kit/canvas');

const SONG_MS = 25000;
const TICK_MS = 500;
const CHUNK = 16384;
const COVER_PX = 300;

const SONGS = [
    { title: 'Nachtfahrt über München', artist: 'Die Glasbläser', album: 'Lichter der Stadt', total: 222,
        trackId: 9101, coverArtId: 501, pause: null,
        cover: { stops: [[0, '#2b0f3a'], [0.55, '#e0457b'], [1, '#ff9a3c']],
            circles: [[92, 100, 56, '#ffc06b'], [214, 206, 84, [255, 70, 140, 200]], [56, 266, 64, [255, 140, 60, 180]]] } },
    { title: 'Ölspur im Regen', artist: 'Ännchen & die Söhne', album: 'Grauzone', total: 250,
        trackId: 9102, coverArtId: 502, pause: [10, 16],
        cover: { stops: [[0, '#06143a'], [0.5, '#1f5fbf'], [1, '#2ed3c6']],
            circles: [[210, 92, 60, '#7ff0e6'], [86, 196, 90, [40, 120, 255, 200]], [240, 262, 52, [20, 200, 190, 190]]] } },
    { title: 'Midnight Ferry', artist: 'Harbor Lights', album: 'Sea Level', total: 185,
        trackId: 9103, coverArtId: 0, pause: null, cover: null },
];

const pngCache = Object.create(null);
function coverPng(i) {
    if (pngCache[i]) return pngCache[i];
    const spec = SONGS[i].cover;
    const c = new Canvas(COVER_PX, COVER_PX);
    c.gradientRect(0, 0, COVER_PX, COVER_PX, spec.stops);
    spec.circles.forEach((k) => c.circle(k[0], k[1], k[2], k[3]));
    // fine deterministic grain: makes the PNG as large as a real cover (several 16 KiB pieces)
    let seed = 0x2545F491 + i;
    const d = c.d;
    for (let p = 0; p < d.length; p += 4) {
        seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
        const n = (seed & 7) - 3;
        for (let k = 0; k < 3; k++) { const x = d[p + k] + n; d[p + k] = x < 0 ? 0 : x > 255 ? 255 : x; }
    }
    pngCache[i] = c.png();
    return pngCache[i];
}

/** Seconds of the song played at demo second `local` (song 2 stands still during its pause). */
function played(song, local) {
    if (!song.pause) return local;
    const a = song.pause[0], b = song.pause[1];
    return local < a ? local : local < b ? a : local - (b - a);
}

function sendCover(media, i) {
    const song = SONGS[i];
    if (!song.cover) {
        media.onCover({ coverArt: [], offset: 0, totalSize: 0, coverArtId: 0, trackId: song.trackId, sink: 0 });
        return;
    }
    const png = coverPng(i);
    const parts = [];
    for (let o = 0; o < png.length; o += CHUNK) parts.push({ offset: o, bytes: png.slice(o, o + CHUNK) });
    // a piece for a rear-seat screen first: must be ignored
    media.onCover({ coverArt: parts[0].bytes, offset: 0, totalSize: png.length, coverArtId: song.coverArtId + 1000,
        trackId: song.trackId, sink: 1 });
    parts.reverse().forEach((p) => media.onCover({ coverArt: p.bytes, offset: p.offset, totalSize: png.length,
        coverArtId: song.coverArtId, trackId: song.trackId, sink: 0 }));
}

/**
 * Start the demo source. opts: { setInterval, clearInterval, now } (defaults: the globals and Date.now).
 * -> { stop() }
 */
function startDemo(media, opts) {
    const o = opts || {};
    const now = typeof o.now === 'function' ? o.now : Date.now;
    const setI = typeof o.setInterval === 'function' ? o.setInterval : setInterval;
    const clearI = typeof o.clearInterval === 'function' ? o.clearInterval : clearInterval;
    const t0 = now();
    let cur = -1, stopped = false;
    media.source = 'demo';
    media.iface = 'ok';

    function tick() {
        if (stopped) return;
        const el = Math.max(0, now() - t0);
        const i = Math.floor(el / SONG_MS) % SONGS.length;
        const song = SONGS[i];
        if (i !== cur) {
            cur = i;
            media.onMeta({ firstLineText: song.artist, firstLineType: 1, secondLineText: song.title, secondLineType: 3,
                threeRowText: song.album, uiType: 0, trackId: song.trackId });
            sendCover(media, i);
        }
        const local = (el % SONG_MS) / 1000;
        const elapsed = Math.min(song.total, Math.floor(song.total - SONG_MS / 1000 + played(song, local)));
        media.onProgress({ elapsed, total: song.total, hasProgress: true });
    }

    tick();
    const handle = setI(tick, TICK_MS);
    return {
        stop() {
            if (stopped) return;
            stopped = true;
            clearI(handle);
        },
    };
}

module.exports = { startDemo, SONGS, coverPng };
