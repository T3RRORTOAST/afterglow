'use strict';
/**
 * players.js - BMW's MediaPlayer, one instance per source (Bluetooth A/B, CarPlay, Android Auto, USB): the
 * source the car really plays, with title, artist, album, time in ms, play state and the cover as a file
 * (metadata COVER_FILE). On the G23 (2026-12-05, Bluetooth) HmiMediaState sent its cover only in pieces that
 * never completed; this source had all of it.
 *
 *   const pl = new Players({ signals, log });  await pl.start();
 *   pl.snapshot()        -> the source to show: { instance, title, artist, album, tkey, elapsedMs, totalMs,
 *                           timeAt, state, playing, coverFile } or null (no source with a title)
 *   pl.button('ITEM_NEXT')  sendButtonEvent PRESS then RELEASE on that source -> Promise<'OK' | error name>
 *   pl.seek(ms)          setTime -> Promise<'OK' | error name>
 *   pl.pause(true|false) pause / resume -> Promise<'OK' | error name> (see below)
 *   events: 'change' (a source's values), 'cover' ({ tkey, bytes, instance }: the cover file was read)
 *   pl.onRaw = fn(instance, field, value): every raw value (the diagnosis' probe compares the sources with it)
 *
 * Pause and resume: on the G23 (2026-12-05, Spotify over Bluetooth) sendButtonEvent PAUSE / PLAY / STOP were
 * answered OK and did nothing (as arefahmad/idrive7-apps found for CarPlay); ITEM_NEXT / ITEM_PREV and setTime
 * work. What pauses the phone is what a press on the car's volume knob does: the GENIVI audio manager mutes the
 * main sink (CommandControl.setSinkMuteState, sink 1, as marilykinson-glitch/bmw-voice does) - the source went
 * to PLAYER_STATE_PAUSE within 1.4 s and Spotify paused; unmuting played on. So pause = mute, resume = unmute
 * (and, if the sink was not muted - paused on the phone - a PLAY press). Without the audio manager: the buttons.
 *
 * Writes nothing but these methods (app.json "_methods"): no field setter. The cover file is read
 * (at most MAX_COVER_BYTES) only for the shown source. The log holds instance names, sizes, error codes and
 * the cover's folder - never titles, artists or file names.
 */
const EventEmitter = require('events');
const path = require('path');

const MP = 'de.bmw.infotainment.entertainment.mediaplayer.MediaPlayer';
// the sources watched (in this order when two are equal); the probe watches every instance only while the
// diagnosis shows
const INSTANCES = ['ExternalDeviceBtA', 'ExternalDeviceBtB', 'CarPlayMedia', 'AndroidAutoProjected', 'ExternalDeviceUsbFrontA'];
const FIELDS = ['currentItemMetadata', 'currentItemTime', 'playerState'];
const METHODS = ['sendButtonEvent', 'setTime'];
// the GENIVI audio manager: mute / unmute the main sink (= pause / resume, as the volume knob)
const AM = 'org.genivi.am.commandinterface.CommandControl';
const AM_INSTANCE = '1';
const AM_METHODS = ['setSinkMuteState'];
const MAIN_SINK = 1;
const MIN_SEEK_MS = 1000;        // setTime(0) was not taken on the G23: the start of a song is 0:01
const RETRY_MS = 600;            // a proxy built moments ago: its service may not be there yet
const MAX_COVER_BYTES = 2 * 1024 * 1024;
const COVER_RETRY_MS = 1500;     // a cover file named before it is written: tried once more
const CALL_MS = 3000;
const INVALID = 0xFFFFFFF0;      // 0xFFFFFFFx: no value

// MetadataTypes.MetadataKey (the car's catalog): the keys used, for when they come as numbers
const KEY = { 0: 'ITEM_ID', 3: 'TITLE', 5: 'ARTIST', 7: 'ALBUM', 9: 'ALBUM_ARTIST', 17: 'COVER_FILE', 54: 'COVER_SIZE' };
// MediaPlayerTypes.PlayerState
const STATE = { 0: 'unknown', 1: 'play', 2: 'stop', 3: 'pause', 4: 'ffwd', 5: 'fbwd' };

const NOOP_LOG = { info() {}, warn() {}, error() {} };
function errName(e) { return (e && (e.code || e.name)) || String(e); }

function keyName(k) {
    if (typeof k === 'number') return KEY[k] || null;
    if (typeof k !== 'string') return null;
    const s = k.trim();
    if (/^\d+$/.test(s)) return KEY[Number(s)] || null;
    return s.toUpperCase().replace(/^.*[.:]/, '');
}
/** MetadataValue (a union: stringValue | numeric | id) -> string | number | null */
function valueOf(v) {
    if (v === null || v === undefined) return null;
    if (typeof v === 'string' || typeof v === 'number') return v;
    if (typeof v !== 'object') return null;
    if (typeof v.stringValue === 'string' && v.stringValue !== '') return v.stringValue;
    if (typeof v.numeric === 'number') return v.numeric;
    if (v.id !== undefined && v.id !== null) return Buffer.isBuffer(v.id) ? v.id.toString('hex') : String(v.id);
    if (typeof v.value !== 'undefined') return valueOf(v.value);
    return null;
}
function str(x) { return typeof x === 'string' ? x.trim() : ''; }

/** currentItemMetadata ([{ key, value }]) -> { title, artist, album, itemId, coverFile, coverSize } or null */
function parseItems(v) {
    if (!Array.isArray(v)) return null;
    const o = {};
    v.forEach((x) => {
        if (!x || typeof x !== 'object') return;
        const k = keyName(x.key !== undefined ? x.key : x.type);
        if (!k || o[k] !== undefined) return;
        const val = valueOf(x.value);
        if (val !== null && val !== '') o[k] = val;
    });
    return {
        title: str(o.TITLE), artist: str(o.ARTIST) || str(o.ALBUM_ARTIST), album: str(o.ALBUM),
        itemId: o.ITEM_ID === undefined ? null : String(o.ITEM_ID),
        coverFile: str(o.COVER_FILE), coverSize: typeof o.COVER_SIZE === 'number' ? o.COVER_SIZE : null,
    };
}
function ms(x) {
    const n = typeof x === 'string' && x.trim() !== '' ? Number(x) : x;
    return typeof n === 'number' && isFinite(n) && n >= 0 && n < INVALID ? Math.round(n) : null;
}
/** currentItemTime ({ elapsed, total }, ms) -> { elapsedMs, totalMs } or null */
function parseTime(v) {
    if (!v || typeof v !== 'object') return null;
    const e = ms(v.elapsed), t = ms(v.total);
    return { elapsedMs: e, totalMs: t !== null && t > 0 ? t : null };
}
/** playerState (number or 'PLAYER_STATE_PLAY') -> 'play' | 'pause' | 'stop' | 'ffwd' | 'fbwd' | 'unknown' */
function parseState(v) {
    if (typeof v === 'number') return STATE[v] || 'unknown';
    if (typeof v !== 'string') return 'unknown';
    const s = v.trim().toUpperCase();
    if (/^\d+$/.test(s)) return STATE[Number(s)] || 'unknown';
    if (/FAST_?FORWARD/.test(s)) return 'ffwd';
    if (/FAST_?BACKWARD/.test(s)) return 'fbwd';
    if (/PLAY$/.test(s)) return 'play';
    if (/PAUSE$/.test(s)) return 'pause';
    if (/STOP$/.test(s)) return 'stop';
    return 'unknown';
}
/** the time a seek is sent to: whole ms, at least MIN_SEEK_MS */
function seekTarget(ms) { return Math.max(MIN_SEEK_MS, Math.round(Number(ms) || 0)); }
const isPlaying = (s) => s === 'play' || s === 'ffwd' || s === 'fbwd';
/** The verdict of a method call: 'OK' or the EntError's (amError's) name. */
function verdict(r) {
    if (r === undefined || r === null) return 'OK';
    if (typeof r === 'number') return r === 0 ? 'OK' : 'ERROR_' + r;
    if (typeof r === 'string') return r === 'E_OK' ? 'OK' : r;
    if (typeof r === 'object') {
        const v = r.EntError !== undefined ? r.EntError : r[Object.keys(r)[0]];
        if (v === undefined) return 'OK';
        return verdict(v);
    }
    return String(r);
}

class Players extends EventEmitter {
    constructor(opts) {
        super();
        const o = opts || {};
        this.signals = o.signals || null;
        const l = o.log || NOOP_LOG;
        this.log = { info: (m) => l.info(m), warn: (m) => l.warn(m), error: (m) => (l.error || l.warn)(m) };
        this.now = typeof o.now === 'function' ? o.now : Date.now;
        this.fs = o.fs || require('fs');
        this.instances = (o.instances || INSTANCES).slice();
        this.st = {};           // instance -> { meta, time, timeAt, state, playAt, lastAt, sub }
        this.instances.forEach((i) => { this.st[i] = { meta: null, time: null, timeAt: null, state: 'unknown', playAt: 0, lastAt: 0, sub: null, error: '' }; });
        this.onRaw = null;
        this.coverKey = null;   // the cover file read last (or being read)
        this.counts = { coverReads: 0, coverErrors: 0, calls: 0, callErrors: 0 };
        this.lastCover = null;  // { bytes, dir }
        this.lastCoverError = null;   // { code, dir }
        this.lastCall = null;   // { what, verdict, at }
        this.queue = Promise.resolve();   // calls one after the other (a PRESS is never split from its RELEASE)
        this.am = null;         // the audio manager's proxy, or null (then pause / resume use the buttons)
        this.amError = '';
    }

    async start() {
        const watch = this.signals && typeof this.signals.watch === 'function' ? this.signals.watch : null;
        for (const inst of this.instances) {
            const s = this.st[inst];
            if (!watch) { s.error = 'keine Signale'; continue; }
            const handlers = {};
            FIELDS.forEach((f) => { handlers[f] = (v) => this._put(inst, f, v); });
            try {
                const sub = await watch.call(this.signals, MP, inst, handlers, this.log);
                s.sub = sub || null;
                s.error = sub && sub.error ? String(sub.error).slice(0, 80) : '';
            } catch (e) {
                s.error = errName(e);
            }
        }
        const ok = this.instances.filter((i) => !this.st[i].error).length;
        this.log.info('mediaplayer: ' + ok + ' von ' + this.instances.length + ' Quellen abonniert');
        if (this.signals && typeof this.signals.proxy === 'function') {
            try { this.am = await this.signals.proxy(AM, AM_INSTANCE); } catch (e) { this.amError = errName(e && e.message ? e.message.slice(0, 60) : e); }
        } else this.amError = 'kein proxy()';
        this.log.info('audiomanager: ' + (this.am ? 'bereit (Pause = stumm)' : 'nicht da (' + this.amError + '), Pause über Tasten'));
    }

    stop() {
        this.instances.forEach((i) => {
            const sub = this.st[i].sub;
            this.st[i].sub = null;
            try { if (sub && sub.shutdown) Promise.resolve(sub.shutdown()).catch(() => {}); } catch (e) { /* gone */ }
        });
    }

    /** One value of one source (also from tests). Never throws into the SOME/IP binding. */
    _put(inst, field, v) {
        try {
            if (this.onRaw) { try { this.onRaw(inst, field, v); } catch (e) { /* the probe's */ } }
            const s = this.st[inst];
            if (!s) return;
            const t = this.now();
            s.lastAt = t;
            if (field === 'currentItemMetadata') { const m = parseItems(v); if (m) s.meta = m; }
            else if (field === 'currentItemTime') { const tm = parseTime(v); if (tm) { s.time = tm; s.timeAt = t; } }
            else if (field === 'playerState') { s.state = parseState(v); if (isPlaying(s.state)) s.playAt = t; }
            this._update();
        } catch (e) {
            this.log.warn('mediaplayer ' + field + ': ' + errName(e));
        }
    }

    /** The source to show: the one playing (the latest to start); else the one that played last; with a title. */
    current() {
        let best = null, bestPlaying = false;
        this.instances.forEach((i) => {
            const s = this.st[i];
            if (!s.meta || !(s.meta.title || s.meta.artist)) return;
            const p = isPlaying(s.state);
            if (!best || (p && !bestPlaying) || (p === bestPlaying && (s.playAt || 0) > (this.st[best].playAt || 0))) { best = i; bestPlaying = p; }
        });
        return best;
    }

    snapshot() {
        const inst = this.current();
        if (!inst) return null;
        const s = this.st[inst], m = s.meta, tm = s.time || { elapsedMs: null, totalMs: null };
        return {
            instance: inst, title: m.title, artist: m.artist, album: m.album,
            tkey: inst + '\u0001' + m.title + '\u0001' + m.artist + '\u0001' + (m.itemId || ''),
            elapsedMs: tm.elapsedMs, totalMs: tm.totalMs, timeAt: s.timeAt,
            state: s.state, playing: s.state === 'unknown' ? null : isPlaying(s.state),
            coverFile: m.coverFile, coverSize: m.coverSize,
        };
    }

    _update() {
        const snap = this.snapshot();
        if (snap && snap.coverFile) this._cover(snap, false);
        this.emit('change', snap);
    }

    /** Read the shown source's cover file once per track and file (size and name: a file may be rewritten). */
    _cover(snap, retry) {
        const key = snap.tkey + '\u0001' + snap.coverFile + '\u0001' + (snap.coverSize === null ? '' : snap.coverSize);
        if (!retry && key === this.coverKey) return;
        this.coverKey = key;
        const file = snap.coverFile, dir = path.dirname(file);
        const fail = (code) => {
            if (this.coverKey !== key) return;
            if (code === 'ENOENT' && !retry) {
                const h = setTimeout(() => { if (this.coverKey === key) this._cover(snap, true); }, COVER_RETRY_MS);
                if (h && h.unref) h.unref();
                return;
            }
            this.counts.coverErrors++;
            this.lastCoverError = { code, dir, at: this.now() };
            this.log.warn('mediaplayer: Cover nicht gelesen (' + code + ' in ' + dir + ')');
        };
        if (file.charAt(0) !== '/') { fail('KEIN_PFAD'); return; }
        this.fs.stat(file, (e, st) => {
            if (e) { fail(errName(e)); return; }
            if (!st.isFile()) { fail('KEINE_DATEI'); return; }
            if (st.size > MAX_COVER_BYTES) { fail('ZU_GROSS'); return; }
            this.fs.readFile(file, (e2, bytes) => {
                if (e2) { fail(errName(e2)); return; }
                if (this.coverKey !== key) return;          // a newer track meanwhile
                if (!bytes || !bytes.length) { fail('LEER'); return; }
                this.counts.coverReads++;
                this.lastCover = { bytes: bytes.length, dir, at: this.now() };
                this.lastCoverError = null;
                this.emit('cover', { tkey: snap.tkey, bytes, instance: snap.instance });
            });
        });
    }

    _call(what, method, params) {
        const run = () => this._callNow(what, method, params);
        const p = this.queue.then(run, run);
        this.queue = p.catch(() => {});
        return p;
    }

    async _callNow(what, method, params, viaAm) {
        const inst = this.current();
        const s = inst ? this.st[inst] : null;
        const proxy = viaAm ? this.am : s && s.sub && s.sub.proxy;
        this.counts.calls++;
        let v;
        if (!inst) v = 'KEINE_QUELLE';
        else if (!proxy || !this.signals || typeof this.signals.call !== 'function') v = 'KEINE_VERBINDUNG';
        else {
            try {
                v = 'OK';
                for (const p of params) {
                    let r;
                    try { r = await this.signals.call(proxy, method, p, CALL_MS); } catch (e) {
                        if (!/unavailable/i.test(String(e && e.message || e))) throw e;
                        await new Promise((ok) => setTimeout(ok, RETRY_MS));      // (once: the service just came up)
                        r = await this.signals.call(proxy, method, p, CALL_MS);
                    }
                    v = verdict(r);
                    if (v !== 'OK') break;
                }
            } catch (e) {
                v = errName(e && e.message ? e.message.slice(0, 60) : e);
            }
        }
        if (v !== 'OK') this.counts.callErrors++;
        this.lastCall = { what, instance: inst, verdict: v, at: this.now() };
        return v;
    }

    /** sendButtonEvent PRESS then RELEASE (as a button on the car's own controls) */
    button(name) {
        return this._call(name, 'sendButtonEvent', [{ button: name, action: 'PRESS' }, { button: name, action: 'RELEASE' }]);
    }

    /** setTime; at least MIN_SEEK_MS (G23, Bluetooth: a seek to 0 snapped back to where it was, any other time took) */
    seek(toMs) {
        return this._call('SEEK', 'setTime', [{ newTimeElapsed: seekTarget(toMs) }]);
    }

    /**
     * Pause (true) or resume (false) the shown source: mute / unmute the main sink, as the volume knob. Resuming
     * a sink that was not muted (E_NO_CHANGE: paused on the phone) presses PLAY as well. No audio manager: the
     * PAUSE / PLAY buttons. -> Promise<'OK' | error name>
     */
    pause(on) {
        if (!this.am) return this.button(on ? 'PAUSE' : 'PLAY');
        const what = on ? 'MUTE' : 'UNMUTE';
        const play = [{ button: 'PLAY', action: 'PRESS' }, { button: 'PLAY', action: 'RELEASE' }];
        // (the PLAY press inside the same turn of the queue: never queued behind itself)
        const run = () => this._callNow(what, 'setSinkMuteState', [{ sinkID: MAIN_SINK, muteState: on ? 'MS_MUTED' : 'MS_UNMUTED' }], true)
            .then((v) => (!on && v === 'E_NO_CHANGE' ? this._callNow('PLAY', 'sendButtonEvent', play) : v));
        const p = this.queue.then(run, run);
        this.queue = p.catch(() => {});
        return p;
    }

    /** For the diagnosis: per source, states only (no titles). */
    stats() {
        return {
            current: this.current(),
            sources: this.instances.map((i) => {
                const s = this.st[i];
                return { instance: i, error: s.error, available: !!(s.sub && s.sub.available), state: s.state,
                    hasTitle: !!(s.meta && s.meta.title), hasCover: !!(s.meta && s.meta.coverFile), hasTime: !!(s.time && s.time.totalMs), lastAt: s.lastAt };
            }),
            counts: Object.assign({}, this.counts), audioManager: this.am ? 'bereit' : 'nicht da (' + (this.amError || '–') + ')',
            lastCover: this.lastCover, lastCoverError: this.lastCoverError, lastCall: this.lastCall,
        };
    }
}

module.exports = { Players, MP, INSTANCES, FIELDS, METHODS, AM, AM_INSTANCE, AM_METHODS, MIN_SEEK_MS, seekTarget, parseItems, parseTime, parseState, verdict };
