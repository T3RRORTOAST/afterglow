'use strict';
/**
 * media.js - the "now playing" model, fed by HmiMediaState[HMI_CID] (or by demo.js).
 *
 * state() -> { source, iface, hasTrack, title, artist, album, trackKey, elapsedMs, totalMs, paused, coverId }
 * Events: 'change' (model changed, apart from the running elapsedMs), 'cover' ({ id, bytes }, a cover is complete).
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
const PREV_COVER_MS = 3000;     // keep the old cover this long after a track change
const RUN_MAX_MS = 1500;        // extrapolate elapsed at most this far
const MAX_COVER_BYTES = 2 * 1024 * 1024;
const KEEP_COVERS = 2;
const FRESH_PROGRESS_MS = 500;  // progress this young and near 0 at a track change belongs to the new track
const FRESH_PROGRESS_POS_MS = 3000;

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

        this.counts = { meta: 0, progress: 0, chunks: 0, covers: 0, tooBig: 0, rearIgnored: 0 };
        this.lastCover = null;
        this.lastMetaAt = null; this.lastProgressAt = null; this.lastCoverAt = null;
        this._sig = null;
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
        this.log.info('media: track change #' + this.trackCount);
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
        const head = r.bytes.slice(0, 4);
        this.counts.covers++;
        this.lastCover = { bytes: r.bytes.length, head: hex(head, 4) };
        const trackId = v.trackId === undefined ? null : v.trackId;
        this.store = this.store.filter((c) => c.id !== r.id);
        this.store.push({ id: r.id, bytes: r.bytes, trackId });
        while (this.store.length > KEEP_COVERS) this.store.shift();
        if (this.hasTrack && sameId(trackId, this.trackId)) { this.coverId = r.id; this.noCover = false; }
        this.log.info('media: cover ' + r.bytes.length + ' B ' + fmtOf(head));
        this.emit('cover', { id: r.id, bytes: r.bytes });
        this._changed();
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
            this.coverId = null; this.prevCoverId = null; this.noCover = false;
            this.log.info('media: nothing playing');
        }
    }

    _shownCover(t) {
        if (!this.hasTrack) return null;
        if (this.coverId) return this.coverId;
        if (this.noCover) return null;
        if (this.prevCoverId && this.changeAt !== null && t - this.changeAt < PREV_COVER_MS) return this.prevCoverId;
        return null;
    }

    _paused(t) {
        return this.elapsed !== null && this.lastMoveAt !== null && t - this.lastMoveAt > PAUSE_MS;
    }

    state() {
        const t = this.now();
        this._eval(t);
        const paused = this._paused(t);
        let elapsedMs = this.elapsed;
        if (elapsedMs !== null && !paused && this.lastMoveAt !== null) elapsedMs += Math.min(Math.max(0, t - this.lastMoveAt), RUN_MAX_MS);
        if (elapsedMs !== null && this.total !== null && elapsedMs > this.total) elapsedMs = this.total;
        return {
            source: this.source,
            iface: this.iface,
            hasTrack: this.hasTrack,
            title: this.title, artist: this.artist, album: this.album,
            trackKey: this.trackKey,
            elapsedMs, totalMs: this.total,
            paused,
            coverId: this._shownCover(t),
        };
    }

    /** Counters for the diagnosis page. No titles, no image contents. */
    stats() {
        const c = this.counts;
        return {
            iface: this.iface, source: this.source,
            available: !!(this.sub && this.sub.available),
            meta: c.meta, progress: c.progress, chunks: c.chunks, covers: c.covers,
            tooBig: c.tooBig, rearIgnored: c.rearIgnored,
            lastCover: this.lastCover ? { bytes: this.lastCover.bytes, head: this.lastCover.head } : null,
            lastMetaAt: this.lastMetaAt, lastProgressAt: this.lastProgressAt, lastCoverAt: this.lastCoverAt,
        };
    }

    _changed() {
        const s = this.state();
        const sig = [s.source, s.iface, s.hasTrack, s.title, s.artist, s.album, s.trackKey, s.totalMs, s.paused, s.coverId].join('\u0001');
        if (sig === this._sig) return;
        this._sig = sig;
        this.emit('change', s);
    }
}

module.exports = { Media, IFACE, INSTANCE };
