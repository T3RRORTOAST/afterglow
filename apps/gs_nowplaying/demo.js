'use strict';
/**
 * demo.js - made-up songs for the emulator and the PC preview.
 *
 * Feeds the Media model through the same entry points as the car (onMeta / onProgress / onCover with
 * HmiMediaState-shaped values), so parsing, cover chunks, pause detection and rear-sink filtering all run.
 * Each song plays 25 s, starting 25 s before its end. Song 2 pauses from its 10th to its 16th second,
 * song 3 has no cover (totalSize 0).
 *
 * The demo can be controlled (the full-screen buttons in the emulator): prev() / next() switch to the
 * start of the previous / next song, toggle() pauses and resumes, seek(sec) jumps within the song. Only the demo: the
 * real source (HmiMediaState) is display only.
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
 * -> { stop(), prev(), next(), toggle(), paused(), seek(sec) }
 */
function startDemo(media, opts) {
    const o = opts || {};
    const now = typeof o.now === 'function' ? o.now : Date.now;
    const setI = typeof o.setInterval === 'function' ? o.setInterval : setInterval;
    const clearI = typeof o.clearInterval === 'function' ? o.clearInterval : clearInterval;
    // the song playing: index, position in it (s) at `at`, a built-in pause still to stand (s), user pause
    const st = { i: 0, pos: 0, at: now(), hold: 0, pauseUsed: false, running: true };
    let cur = -1, stopped = false;
    media.source = 'demo';
    media.iface = 'ok';
    const n = SONGS.length;
    /** each song starts SONG_MS before its end */
    const startOf = (i) => SONGS[i].total - SONG_MS / 1000;
    function begin(i) {
        st.i = ((i % n) + n) % n; st.pos = startOf(st.i); st.hold = 0; st.pauseUsed = false; st.at = now();
    }
    /** the position up to now: plays while running, stands in the song's built-in pause, then the next song */
    function advance() {
        const t = now();
        let dt = st.running ? Math.max(0, t - st.at) / 1000 : 0;
        st.at = t;
        while (dt > 0) {
            const song = SONGS[st.i];
            const pauseAt = song.pause && !st.pauseUsed ? startOf(st.i) + song.pause[0] : null;
            if (st.hold > 0) { const use = Math.min(st.hold, dt); st.hold -= use; dt -= use; continue; }
            if (pauseAt !== null && st.pos <= pauseAt && st.pos + dt >= pauseAt) {
                dt -= pauseAt - st.pos; st.pos = pauseAt; st.pauseUsed = true; st.hold = song.pause[1] - song.pause[0];
                continue;
            }
            if (st.pos + dt < song.total) { st.pos += dt; dt = 0; break; }
            dt -= song.total - st.pos;
            begin(st.i + 1); st.at = t;
        }
    }

    function tick() {
        if (stopped) return;
        advance();
        const song = SONGS[st.i];
        if (st.i !== cur) {
            cur = st.i;
            media.onMeta({ firstLineText: song.artist, firstLineType: 1, secondLineText: song.title, secondLineType: 3,
                threeRowText: song.album, uiType: 0, trackId: song.trackId });
            sendCover(media, st.i);
        }
        media.onProgress({ elapsed: Math.min(song.total, Math.floor(st.pos)), total: song.total, hasProgress: true });
    }

    begin(0);
    tick();
    const handle = setI(tick, TICK_MS);
    function jump(i) { advance(); const running = st.running; begin(i); st.running = running; tick(); }
    return {
        stop() {
            if (stopped) return;
            stopped = true;
            clearI(handle);
        },
        /** the start of the previous song */
        prev() { jump(st.i - 1); },
        /** the start of the next song */
        next() { jump(st.i + 1); },
        /** pause / resume; -> paused now */
        toggle() {
            advance();
            st.running = !st.running;
            st.at = now();
            tick();
            return !st.running;
        },
        paused: () => !st.running,
        /** to second `sec` of the song playing (clamped to the song); a built-in pause not reached yet still comes */
        seek(sec) {
            advance();
            const song = SONGS[st.i];
            st.pos = Math.max(0, Math.min(song.total - 1, Number(sec) || 0));
            st.hold = 0;
            if (song.pause) st.pauseUsed = st.pos > startOf(st.i) + song.pause[0];
            st.at = now();
            tick();
        },
    };
}

module.exports = { startDemo, SONGS, coverPng };
