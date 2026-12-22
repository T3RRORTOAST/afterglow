'use strict';
/**
 * media.js - the "now playing" model, fed by HmiMediaState[HMI_CID] (or by demo.js) and by BMW's MediaPlayer
 * (players.js: onPlayer / onPlayerCover).
 *
 * state() -> { source, iface, via, controllable, hasTrack, title, artist, album, trackKey, elapsedMs, totalMs,
 *              paused, coverId }
 * Events: 'change' (model changed, apart from the running elapsedMs), 'cover' ({ id, bytes }, a cover is complete).
 *
 * Which source shows: a MediaPlayer source while it plays (or its state is unknown), and while it is paused as
 * long as the HMI shows the same song (or none) - so a switch to the radio shows the radio again. Otherwise
 * HmiMediaState. Only a MediaPlayer source takes the buttons (controllable).
 *
 * Privacy: the log only ever gets times, sizes, formats and error classes - never titles, artists,
 * albums or image bytes.
 */
const EventEmitter = require('events');
const { parseMeta, parseProgress, isRearSink } = require('./meta');
const { CoverAssembler } = require('./chunks');

const IFACE = 'de.bmw.infotainment.hmi.hmimediastate.HmiMediaState';
const INSTANCE = 'HMI_CID';

const PAUSE_MS = 2000;          // elapsed standing still this long = paused
const EMPTY_MS = 5000;          // empty metadata this long = nothing playing
const PREV_COVER_MS = 30000;    // keep the old cover this long after a track change: usually the car has the new one after
                                // 1-3 s, but for a song the phone has not buffered it took up to 16.6 s (car logs 2026-12-05
                                // to 2026-12-17); with 6 s the page fell to its own grey square meanwhile
const GAP_COVER_MS = 6000;      // the MediaPlayer source just gave way to HmiMediaState, which names no cover: keep its cover
const RUN_MAX_MS = 1500;        // extrapolate elapsed at most this far
const MAX_COVER_BYTES = 2 * 1024 * 1024;
const KEEP_COVERS = 2;
const FRESH_PROGRESS_MS = 500;  // progress this young and near 0 at a track change belongs to the new track
const FRESH_PROGRESS_POS_MS = 3000;
const MP_RUN_MAX_MS = 5000;     // a MediaPlayer source that says it plays: its time runs on this far between updates
const EXPECT_MS = 2500;         // play / pause just pressed: shown at once, until the source says so (or this long)
const SEEK_HOLD_MS = 2500;      // a seek: its position, until the source sends a newer time

/* The car's stand-in cover: at a song change the car writes its own "no picture yet" image (a grey square with a picture
   sign) into the cover file for 1-3 s, until the new cover has come - always the same JPEG of 11800 bytes (car tests
   2026-12-06 to 2026-12-17, also before the song change is reported). It is never shown, on the page or on the ambient
   light: the old cover stays until the new one is there. */
const STAND_IN_BYTES = 11800;
const STAND_IN_CARRY_MS = 3000;  // a stand-in this shortly before a song change belongs to the new song
/**
 * the car's stand-in: a JPEG of exactly its size. Not its checksum: 0.9.4 to 1.0.1 took only the one seen (e93b171d...,
 * 2026-12-17), and the grey square still came through in the car. In all logs every cover of this size was the stand-in.
 */
function isStandIn(b) { return !!b && b.length === STAND_IN_BYTES && b[0] === 0xFF && b[1] === 0xD8; }
function sha1(b) { return require('crypto').createHash('sha1').update(Buffer.isBuffer(b) ? b : Buffer.from(b)).digest('hex'); }

const NOOP_LOG = { info() {}, warn() {}, error() {} };

function fmtOf(head) {
    if (head.length >= 4 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) return 'png';
    if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'jpeg';
    return 'unknown';
}
function hex(buf, n) {
    let s = '';
    for (let i = 0; i < Math.min(n, buf.length); i++) s += (buf[i] < 16 ? '0' : '') + buf[i].toString(16);
    return s;
}
function errClass(e) { return (e && e.name) || typeof e; }
/** two lists of names share one (case, spaces and signs ignored; one may hold the other: 'A, B' and 'A') */
function overlap(a, b) {
    const n = (x) => String(x || '').toLowerCase().replace(/[\s.,;:!?'"()\[\]&/+-]+/g, '');
    const A = a.map(n).filter(Boolean), B = b.map(n).filter(Boolean);
    return A.some((x) => B.some((y) => x === y || (x.length >= 4 && y.indexOf(x) >= 0) || (y.length >= 4 && x.indexOf(y) >= 0)));
}
function sameId(a, b) { return a === null || a === undefined || b === null || b === undefined || String(a) === String(b); }

class Media extends EventEmitter {
    constructor(opts) {
        super();
        const o = opts || {};
        this.now = typeof o.now === 'function' ? o.now : Date.now;
        const l = o.log || NOOP_LOG;
        this.log = {
            info: typeof l.info === 'function' ? l.info.bind(l) : NOOP_LOG.info,
            warn: typeof l.warn === 'function' ? l.warn.bind(l) : NOOP_LOG.warn,
            error: typeof l.error === 'function' ? l.error.bind(l) : NOOP_LOG.error,
        };
        this.source = 'none';
        this.iface = 'unknown';
        this.sub = null;
        this.asm = new CoverAssembler({ maxBytes: MAX_COVER_BYTES });

        // current track
        this.hasTrack = false;
        this.title = ''; this.artist = ''; this.album = '';
        this.trackId = null;
        this.trackKey = '';
        this.trackCount = 0;
        this.changeAt = null;        // time of the last track change
        this.emptySince = null;      // empty metadata since

        // progress
        this.elapsed = null; this.total = null;    // ms
        this.progressAt = null; this.lastMoveAt = null;

        // covers
        this.coverId = null;         // cover of the current track
        this.prevCoverId = null;     // what was shown before the track change
        this.noCover = false;        // the HMI said: this track has no cover
        this.store = [];             // [{ id, bytes, trackId }], newest last, at most KEEP_COVERS

        this.counts = { meta: 0, progress: 0, chunks: 0, covers: 0, tooBig: 0, rearIgnored: 0, standIn: 0 };
        this.standInSeen = [];       // the checksums logged
        this.standInAt = null;       // when the car's stand-in cover came last
        this.standInTrack = null;    // trackKey of the song the stand-in came for (HmiMediaState): the old cover stays
        this.lastCover = null;
        this.lastMetaAt = null; this.lastProgressAt = null; this.lastCoverAt = null;
        this._sig = null;

        // MediaPlayer (players.js): the last snapshot and this model's view of it
        this.mp = null;              // { instance, title, artist, album, tkey, elapsedMs, totalMs, timeAt, playing, ... }
        this.mpv = null;             // { tkey, trackKey, changeAt, coverId, prevCoverId, standIn }
        this.mpCovers = 0;
        this.mpShown = null;         // { id, at }: the cover this source showed last
        this.expect = null;          // { paused, until }
        this.mpSeek = null;          // { ms, at }
    }

    /** Field handlers for signals.watch. Each one is guarded, a bad value never throws into the SOME/IP binding. */
    handlers() {
        const guard = (name, fn) => (v) => {
            try { fn.call(this, v); } catch (e) { this.log.warn('media ' + name + ': ' + errClass(e)); }
        };
        return {
            playerMetadata: guard('playerMetadata', this.onMeta),
            trackProgress: guard('trackProgress', this.onProgress),
            coverArt: guard('coverArt', this.onCover),
        };
    }

    async start(signals) {
        this.source = 'live';
        let res = null;
        try {
            res = await signals.watch(IFACE, INSTANCE, this.handlers(), this.log);
        } catch (e) {
            res = { available: false, error: errClass(e) };
        }
        this.sub = res;
        this.iface = !res || res.error ? 'missing' : 'ok';
        this.log.info('media: HmiMediaState ' + this.iface + (res && res.error ? ' (' + (typeof res.error === 'string' ? res.error : errClass(res.error)) + ')' : ''));
        this._changed();
        return res;
    }

    onMeta(v) {
        const m = parseMeta(v);
        if (!m) return;
        const t = this.now();
        this.counts.meta++;
        this.lastMetaAt = t;
        this._eval(t);
        if (!m.title && !m.artist) {
            if (this.hasTrack && this.emptySince === null) this.emptySince = t;
            this._changed();
            return;
        }
        this.emptySince = null;
        if (!this.hasTrack || m.title !== this.title || m.artist !== this.artist) {
            this._newTrack(m, t);
        } else {
            this.album = m.album;
            if (m.trackId !== null) this.trackId = m.trackId;
        }
        this._changed();
    }

    _newTrack(m, t) {
        this.prevCoverId = this._shownCover(t);
        const standIn = this.standInAt !== null && t - this.standInAt < STAND_IN_CARRY_MS;
        this.trackCount++;
        this.hasTrack = true;
        this.title = m.title; this.artist = m.artist; this.album = m.album;
        this.trackId = m.trackId;
        this.trackKey = this.trackCount + ':' + (m.trackId === null ? '' : String(m.trackId));
        this.changeAt = t;
        // progress that just arrived near 0 already belongs to the new track (fields come in any order)
        const fresh = this.progressAt !== null && t - this.progressAt <= FRESH_PROGRESS_MS &&
            this.elapsed !== null && this.elapsed <= FRESH_PROGRESS_POS_MS;
        if (!fresh) { this.elapsed = null; this.total = null; this.progressAt = null; this.lastMoveAt = null; }
        else this.lastMoveAt = t;
        this.noCover = false;
        this.coverId = null;
        // a cover that came in just before its metadata
        const last = this.store[this.store.length - 1];
        if (last && m.trackId !== null && last.trackId !== null && String(last.trackId) === String(m.trackId)) this.coverId = last.id;
        this.standInTrack = standIn ? this.trackKey : null;
        this.log.info('media: track change #' + this.trackCount);
    }

    /** the car's stand-in cover came: dropped (each checksum logged once: is there more than one?) */
    _standIn(t, bytes, via) {
        this.counts.standIn++;
        this.standInAt = t;
        let sum = '?';
        try { sum = sha1(bytes); } catch (e) {}
        if (this.standInSeen.indexOf(sum) >= 0 || this.standInSeen.length >= 8) return;
        this.standInSeen.push(sum);
        this.log.info('media: stand-in cover of the car (' + bytes.length + ' B, sha1 ' + sum + ', ' + via + ') - dropped, the old cover stays');
    }

    onProgress(v) {
        const p = parseProgress(v);
        if (!p) return;
        const t = this.now();
        this.counts.progress++;
        this.lastProgressAt = t;
        const e = p.has ? p.elapsedMs : null, tot = p.has ? p.totalMs : null;
        if (e !== this.elapsed || this.lastMoveAt === null) this.lastMoveAt = t;
        this.elapsed = e; this.total = tot;
        this.progressAt = t;
        this._eval(t);
        this._changed();
    }

    onCover(v) {
        if (!v || typeof v !== 'object') return;
        const t = this.now();
        if (isRearSink(v.sink)) { this.counts.rearIgnored++; return; }
        this.counts.chunks++;
        this.lastCoverAt = t;
        this._eval(t);
        const r = this.asm.push(v);
        if (!r) return;
        if (r.none) {
            if (sameId(v.trackId, this.trackId)) { this.coverId = null; this.noCover = true; }
            this._changed();
            return;
        }
        if (r.tooBig) {
            this.counts.tooBig++;
            this.log.warn('media: cover too big (' + Number(v.totalSize) + ' B), dropped');
            return;
        }
        const trackId = v.trackId === undefined ? null : v.trackId;
        if (isStandIn(r.bytes)) {
            this._standIn(t, r.bytes, 'HmiMediaState');
            if (this.hasTrack && (trackId === null || sameId(trackId, this.trackId))) this.standInTrack = this.trackKey;
            this._changed();
            return;
        }
        const head = r.bytes.slice(0, 4);
        this.counts.covers++;
        this.lastCover = { bytes: r.bytes.length, head: hex(head, 4) };
        const same = this._sameAs(r.bytes), id = same || r.id;
        this.store = this.store.filter((c) => c.id !== id);
        this.store.push({ id, bytes: r.bytes, trackId });
        while (this.store.length > KEEP_COVERS) this.store.shift();
        if (this.hasTrack && sameId(trackId, this.trackId)) { this.coverId = id; this.noCover = false; }
        this.log.info('media: cover ' + r.bytes.length + ' B ' + fmtOf(head) + (same ? ' (same picture as before)' : ''));
        this.emit('cover', { id, bytes: r.bytes });
        this._changed();
    }

    /** A MediaPlayer snapshot (players.js), or null: no source with a title. */
    onPlayer(snap) {
        const t = this.now();
        const before = this.state().coverId;
        this.mp = snap || null;
        if (snap && (!this.mpv || this.mpv.tkey !== snap.tkey)) {
            this.trackCount++;
            const key = 'mp:' + snap.tkey;
            const c = this.store.filter((x) => x.trackId === key).pop();
            this.mpv = { tkey: snap.tkey, trackKey: this.trackCount + ':mp', changeAt: t, prevCoverId: before, coverId: c ? c.id : null,
                standIn: this.standInAt !== null && t - this.standInAt < STAND_IN_CARRY_MS };
            this.log.info('media: track change #' + this.trackCount + ' (' + snap.instance + ')');
        }
        if (snap && this.expect && snap.playing === !this.expect.paused) this.expect = null;
        if (snap && this.mpSeek && snap.timeAt !== null && snap.timeAt > this.mpSeek.at + 300) this.mpSeek = null;
        this._changed();
    }

    /** The cover file of a MediaPlayer track was read: { tkey, bytes } */
    onPlayerCover(c) {
        if (!c || !c.bytes || !c.bytes.length) return;
        if (c.bytes.length > MAX_COVER_BYTES) { this.counts.tooBig++; return; }
        if (isStandIn(c.bytes)) {
            this._standIn(this.now(), c.bytes, 'MediaPlayer');
            if (this.mpv && this.mpv.tkey === c.tkey) this.mpv.standIn = true;
            this._changed();
            return;
        }
        const same = this._sameAs(c.bytes);
        const t = this.now(), id = same || 'mp' + (++this.mpCovers), head = c.bytes.slice(0, 4);
        this.counts.covers++;
        this.lastCover = { bytes: c.bytes.length, head: hex(head, 4) };
        this.lastCoverAt = t;
        this.store = this.store.filter((x) => x.trackId !== 'mp:' + c.tkey);
        this.store.push({ id, bytes: c.bytes, trackId: 'mp:' + c.tkey });
        while (this.store.length > KEEP_COVERS) this.store.shift();
        if (this.mpv && this.mpv.tkey === c.tkey) this.mpv.coverId = id;
        this.log.info('media: cover ' + c.bytes.length + ' B ' + fmtOf(head) + ' (MediaPlayer' + (same ? ', same picture as before' : '') + ')');
        this.emit('cover', { id, bytes: c.bytes });
        this._changed();
    }

    /**
     * The id of a stored cover with exactly these bytes, or null. A picture that comes again (the next song of the same
     * album; or, on the G23, the cover file read for a new song while it still holds the old picture - it is rewritten
     * ~2 s later) keeps its id: the page neither builds it again nor fades from it to itself.
     */
    _sameAs(bytes) {
        const b = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length);
        for (let i = this.store.length - 1; i >= 0; i--) {
            const s = this.store[i].bytes;
            if (s.length === b.length && (Buffer.isBuffer(s) ? s : Buffer.from(s.buffer, s.byteOffset, s.length)).equals(b)) return this.store[i].id;
        }
        return null;
    }

    /** play / pause was pressed: show the new state at once (until the source says so) */
    expectPaused(paused) {
        this.expect = { paused: !!paused, until: this.now() + EXPECT_MS };
        this._changed();
    }

    /** a seek was sent: show the new position at once */
    seekTo(ms) {
        const t = this.now();
        if (this._mpOn(t)) this.mpSeek = { ms, at: t };
        else { this.elapsed = ms; this.lastMoveAt = t; this.progressAt = t; }
        this._changed();
    }

    _mpOn(t) {
        const s = this.mp;
        if (!s || !this.mpv) return false;
        if (s.playing !== false) return true;
        if (this.expect && t < this.expect.until && !this.expect.paused) return true;
        // paused or stopped: still the one shown while the HMI shows the same song, or none
        return !this.hasTrack || overlap([this.title, this.artist], [s.title, s.artist]);
    }

    _mpState(t) {
        const s = this.mp, v = this.mpv;
        let paused = s.playing === null ? (s.timeAt === null || t - s.timeAt > PAUSE_MS) : !s.playing;
        if (this.expect) { if (t < this.expect.until) paused = this.expect.paused; else this.expect = null; }
        let el = s.elapsedMs, from = s.timeAt;
        if (this.mpSeek) {
            if (t - this.mpSeek.at < SEEK_HOLD_MS) { el = this.mpSeek.ms; from = this.mpSeek.at; } else this.mpSeek = null;
        }
        if (el !== null && !paused && from !== null) el += Math.min(Math.max(0, t - from), MP_RUN_MAX_MS);
        if (el !== null && s.totalMs !== null && el > s.totalMs) el = s.totalMs;
        let coverId = v.coverId;
        // the old cover: PREV_COVER_MS after the change; while the car shows its stand-in, until the new cover is there
        if (!coverId && v.prevCoverId && (v.standIn || t - v.changeAt < PREV_COVER_MS)) coverId = v.prevCoverId;
        if (coverId) this.mpShown = { id: coverId, at: t };
        const title = s.title, artist = s.artist;
        return {
            source: this.source, iface: this.iface, via: 'MediaPlayer ' + s.instance, controllable: true,
            hasTrack: true, title, artist, album: s.album, trackKey: v.trackKey,
            elapsedMs: el, totalMs: s.totalMs, paused, coverId,
        };
    }

    /** Bytes of one of the last covers, or null. */
    cover(id) {
        for (let i = 0; i < this.store.length; i++) if (this.store[i].id === id) return this.store[i].bytes;
        return null;
    }

    /** Apply the time limits; sends 'change' when the model (apart from elapsedMs) changed. */
    tick() {
        this._eval(this.now());
        this._changed();
    }

    _eval(t) {
        if (this.hasTrack && this.emptySince !== null && t - this.emptySince >= EMPTY_MS) {
            this.hasTrack = false;
            this.title = ''; this.artist = ''; this.album = '';
            this.trackId = null; this.trackKey = '';
            this.emptySince = null;
            this.elapsed = null; this.total = null; this.progressAt = null; this.lastMoveAt = null;
            this.coverId = null; this.prevCoverId = null; this.noCover = false; this.standInTrack = null;
            this.log.info('media: nothing playing');
        }
    }

    _shownCover(t) {
        if (!this.hasTrack) return null;
        if (this.coverId) return this.coverId;
        if (this.noCover) return null;
        if (this.prevCoverId && this.changeAt !== null && (t - this.changeAt < PREV_COVER_MS || this.standInTrack === this.trackKey)) return this.prevCoverId;
        return null;
    }

    /**
     * The cover while HmiMediaState shows: its own; none, and the MediaPlayer source showed one a moment ago: that one. At a
     * song change the source can say "paused" (buffering) while the two still name different songs - without this the
     * cover went for that moment, and the old one was then not kept for the new song either.
     */
    _hmiCover(t) {
        const id = this._shownCover(t), m = this.mpShown;
        if (id || this.noCover || !this.hasTrack || !m) return id;
        return t - m.at < GAP_COVER_MS ? m.id : null;
    }

    _paused(t) {
        return this.elapsed !== null && this.lastMoveAt !== null && t - this.lastMoveAt > PAUSE_MS;
    }

    state() {
        const t = this.now();
        this._eval(t);
        if (this._mpOn(t)) return this._mpState(t);
        const paused = this._paused(t);
        let elapsedMs = this.elapsed;
        if (elapsedMs !== null && !paused && this.lastMoveAt !== null) elapsedMs += Math.min(Math.max(0, t - this.lastMoveAt), RUN_MAX_MS);
        if (elapsedMs !== null && this.total !== null && elapsedMs > this.total) elapsedMs = this.total;
        return {
            source: this.source,
            iface: this.iface,
            via: this.source === 'live' ? 'HmiMediaState' : this.source,
            controllable: false,
            hasTrack: this.hasTrack,
            title: this.title, artist: this.artist, album: this.album,
            trackKey: this.trackKey,
            elapsedMs, totalMs: this.total,
            paused,
            coverId: this._hmiCover(t),
        };
    }

    /** Counters for the diagnosis page. No titles, no image contents. */
    stats() {
        const c = this.counts;
        return {
            iface: this.iface, source: this.source, via: this.state().via,
            available: !!(this.sub && this.sub.available),
            meta: c.meta, progress: c.progress, chunks: c.chunks, covers: c.covers,
            tooBig: c.tooBig, rearIgnored: c.rearIgnored, standIn: c.standIn,
            lastCover: this.lastCover ? { bytes: this.lastCover.bytes, head: this.lastCover.head } : null,
            lastMetaAt: this.lastMetaAt, lastProgressAt: this.lastProgressAt, lastCoverAt: this.lastCoverAt,
        };
    }

    _changed() {
        const s = this.state();
        const sig = [s.source, s.iface, s.via, s.hasTrack, s.title, s.artist, s.album, s.trackKey, s.totalMs, s.paused, s.coverId].join('\u0001');
        if (sig === this._sig) return;
        this._sig = sig;
        this.emit('change', s);
    }
}

module.exports = { isStandIn, STAND_IN_BYTES, Media, IFACE, INSTANCE, overlap };
