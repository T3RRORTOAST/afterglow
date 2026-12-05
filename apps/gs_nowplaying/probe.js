'use strict';
/**
 * probe.js - read-only look at every other way the car offers the now-playing data, for the diagnosis
 * page: BMW's MediaPlayer (one instance per source: Bluetooth, CarPlay, USB ...), CarPlayManager,
 * HmiMediaState (fed by main.js, which owns that subscription), and the unit's SOME/IP interface
 * catalog for further candidates (DynamicMediaPlayer and whatever else names a title or an artist).
 *
 * Adapted from arefahmad/idrive7-apps apps/aref_carlyrics/car/nowplaying.js @ 9b3646c (MIT,
 * (c) 2026 Aref; see NOTICE). Taken over: picking the track out of
 * values by field names (title / artist / album / duration / position, never a list position),
 * normalising BMW's metadata lists ([{ key: 'TITLE', value: { stringValue } }]), MediaPlayer's
 * currentItemMetadata / currentItemTime reading (ms, or seconds on an older unit), the instance ranking
 * and the catalog search for interfaces whose definitions name now-playing data.
 * Changed: no "*" subscription - only the read-only fields app.json declares (TARGETS, the manifest test
 * keeps both in step); instances of MediaPlayer come from the catalog's instanceIDs (no loadConfig, so
 * ctx.signals is touched through watch() only); values are kept as small copies (bytes as length +
 * head), one track candidate per source instead of one winner, German rows(), a size-capped brief(),
 * the log never gets a value (only field names, counts and error texts), and brief() never gets free
 * text (only shapes, lengths, enum constants and key names); rows() shows titles cut short on the car's
 * own screen only.
 *
 *   const { Probe } = require('./probe');
 *   const p = new Probe(ctx.signals, log, { now, catalog, missingFile, fed: [{ iface, instance }] });   // fed: not subscribed, main.js feeds them
 *   await p.start();      // never rejects; subscribes read-only (signals.watch: notifier + initial getter)
 *   p.feed(iface, instance, field, value)   // values main.js already receives (HmiMediaState, MediaPlayer)
 *   p.status()  -> [{ iface, instance, available, fields, updates, lastAt, error }]
 *   p.track()   -> [{ from, title, artist, album, durationMs, positionMs, cover: { bytes, type } | null, at }]
 *   p.catalog() -> { path, total, candidates: [iface names] } | { error }
 *   p.rows(o)   -> [[label, value], ...]  (<= 12, German; o.noText: no title, for the report file)
 *   p.brief()   -> plain JSON (<= ~32 KB) for a report file; no titles, artists, albums or other free text
 *   p.stop()
 *
 * Read-only: signals.watch() only (it subscribes and reads with getValue). Never a method call, never a
 * field write. The catalog is read with fs.readFile; a cover file named in metadata only with fs.statSync.
 * Node 8: no ?., ??, object spread or optional catch binding.
 */
const fs = require('fs');
const path = require('path');
const { parseMeta, parseProgress } = require('./meta');

const MP = 'de.bmw.infotainment.entertainment.mediaplayer.MediaPlayer';
const CPM = 'de.bmw.infotainment.a4a.carplay.CarPlayManager';
const HMS = 'de.bmw.infotainment.hmi.hmimediastate.HmiMediaState';
const DMP = 'de.bmw.infotainment.entertainment.dynamicmediaplayer.DynamicMediaPlayer';

/**
 * What the probe subscribes itself. Exactly these interfaces, instances and flags are in app.json
 * "signals" (test/manifest.test.js checks it), each "_optional": a unit without one still installs and
 * runs the app. Flags are r (getter) and s (notifier) only.
 * MediaPlayer "*": every source the unit has; which ones the probe opens comes from the catalog.
 */
const TARGETS = [
    { iface: MP, instances: '*', fallback: ['ExternalDeviceBtA', 'ExternalDeviceBtB', 'CarPlayMedia'],
        fields: { currentItemMetadata: 'rs', currentItemTime: 'rs', playerState: 'rs', currentItemId: 's', playbackSpeed: 's' } },
    { iface: CPM, instances: ['CarPlayManagerInst1'],
        fields: { projectedGuidanceActive: 'rs', projectedGuidanceMetadataAvailable: 'rs' } },
];
/** Subscribed by main.js (media.js); the probe only sees them through feed(). */
const FED = [{ iface: HMS, instance: 'HMI_CID', fields: ['playerMetadata', 'trackProgress', 'coverArt'] }];
/** Looked up in the catalog only (no field of them is known well enough to declare). */
const CATALOG_ONLY = [DMP];

const CATALOG = '/etc/oap/someip/someip-interfaces.json';
const MAX_CATALOG_BYTES = 24 * 1024 * 1024;   // larger: not parsed (memory on the unit)
const MAX_INSTANCES = 8;          // MediaPlayer sources subscribed (5 fields each)
const MAX_DEPTH = 5;              // into a field's value
const MAX_LEAVES = 60;
const MAX_KEYS = 40;              // per object kept
const MAX_ITEMS = 20;             // per array kept
const MAX_STR = 300;              // per string kept
const BRIEF_MAX = 32000;

/* ---------- names that say what a value is (from nowplaying.js) ---------- */
const NAME = {
    title: /(title|songname|trackname|song|track)$/i,
    artist: /(artist|artistname|performer|interpret|singer)s?$/i,
    album: /album(name|title)?$/i,
    duration: /(duration|length|totaltime|playtime_?total|totalduration|^total)$/i,
    position: /(position|elapsed|elapsedtime|currenttime|playtime|progress)$/i,
};
const NOT_TITLE = /(album|artist|station|folder|playlist|device|app|source|service|genre|chapter|menu|window|screen|popup|guidance)/i;
const CATALOG_WORDS = /(title|artist|album|nowplaying|metadata|trackinfo|songinfo|interpret|coverart|albumart|artwork)/i;
const SKIP_FIELD = /^(prev|next|playlist|history|queue|browse|search|list)/i;
const NOT_TIME_FIELD = /(itemposition|listposition|index|number|count)/i;
const COVER_NAME = /(cover|artwork|albumart|image|picture)/i;

const SHORT = { MediaPlayer: 'MP', CarPlayManager: 'CarPlay', HmiMediaState: 'HMI', DynamicMediaPlayer: 'DynMP' };
const NOOP_LOG = { info() {}, warn() {}, error() {} };

function shortName(iface) { return String(iface).split('.').pop(); }
function trunc(s, n) { s = String(s === null || s === undefined ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
function hex(b, n) {
    let s = '';
    for (let i = 0; i < Math.min(n, b.length); i++) s += (b[i] < 16 ? '0' : '') + (b[i] & 255).toString(16);
    return s;
}
function errText(e) { return trunc(e && e.message ? e.message : String(e), 80); }

/** Image type from the first bytes (hex), else null. */
function sniffHex(h) {
    if (typeof h !== 'string') return null;
    if (h.indexOf('89504e47') === 0) return 'png';
    if (h.indexOf('ffd8ff') === 0) return 'jpeg';
    if (h.indexOf('47494638') === 0) return 'gif';
    if (h.indexOf('424d') === 0) return 'bmp';
    if (h.indexOf('52494646') === 0) return 'webp';
    return null;
}

function isBytes(v) { return v instanceof Uint8Array || (v && typeof v === 'object' && v.type === 'Buffer' && Array.isArray(v.data)); }
function bytesSummary(v) {
    const b = v instanceof Uint8Array ? v : v.data;
    return { __bytes: b.length, head: hex(b, 8) };
}
function isSummary(v) { return !!(v && typeof v === 'object' && typeof v.__bytes === 'number'); }

/**
 * A small copy of a value: strings cut to MAX_STR, bytes (Buffer, Uint8Array, {type:'Buffer'}, long
 * number arrays) as { __bytes: length, head: first 8 bytes hex }, arrays cut to MAX_ITEMS, objects to
 * MAX_KEYS keys, MAX_DEPTH deep. A cover art chunk is never kept whole.
 */
function lite(v, depth) {
    depth = depth || 0;
    if (v === null || v === undefined || typeof v === 'boolean') return v;
    if (typeof v === 'number') return isFinite(v) ? v : String(v);
    if (typeof v === 'string') return v.length > MAX_STR ? v.slice(0, MAX_STR) : v;
    if (typeof v !== 'object') return String(v);
    if (isBytes(v)) return bytesSummary(v);
    if (depth >= MAX_DEPTH) return '[…]';
    if (Array.isArray(v)) {
        if (v.length > 64 && v.every((x) => typeof x === 'number' && x >= 0 && x <= 255 && x === Math.floor(x))) {
            return { __bytes: v.length, head: hex(v, 8) };
        }
        return v.slice(0, MAX_ITEMS).map((x) => lite(x, depth + 1));
    }
    const o = {};
    Object.keys(v).slice(0, MAX_KEYS).forEach((k) => { o[k] = lite(v[k], depth + 1); });
    return o;
}

/**
 * Metadata lists as BMW's MediaPlayer sends them, [{ key: 'TITLE', value: { stringValue: 'x' } }, ...],
 * made into objects ({ TITLE: 'x' }); typed wrappers ({ stringValue: 'x' }) into the value. (nowplaying.js)
 */
function normalize(v, depth) {
    depth = depth || 0;
    if (!v || typeof v !== 'object' || isSummary(v) || depth > MAX_DEPTH) return v;
    if (Array.isArray(v)) {
        const keyOf = (x) => x && typeof x === 'object' && (x.type || x.key || x.name || x.attribute || x.id);
        const valOf = (x) => (x.value !== undefined ? x.value : x.text !== undefined ? x.text : x.data !== undefined ? x.data : x.stringValue);
        if (v.length && v.every((x) => typeof keyOf(x) === 'string' && valOf(x) !== undefined)) {
            const o = {};
            v.forEach((x) => { const k = keyOf(x); if (o[k] === undefined) o[k] = normalize(valOf(x), depth + 1); });
            return o;
        }
        return v.map((x) => normalize(x, depth + 1));
    }
    const ks = Object.keys(v);
    if (ks.length && ks.every((k) => /value$/i.test(k))) {
        const k = ks.filter((x) => v[x] !== null && v[x] !== undefined && v[x] !== '')[0];
        if (k !== undefined && typeof v[k] !== 'object') return v[k];
    }
    const o = {};
    ks.forEach((k) => { o[k] = normalize(v[k], depth + 1); });
    return o;
}

/** Every leaf (string, number, boolean, bytes summary) of a value: [[path, value]]. */
function leaves(v, pre, out, depth) {
    out = out || [];
    depth = depth || 0;
    if (out.length >= MAX_LEAVES || v === null || v === undefined) return out;
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' || isSummary(v)) { out.push([pre || '', v]); return out; }
    if (depth >= MAX_DEPTH || typeof v !== 'object') return out;
    if (Array.isArray(v)) { v.slice(0, 3).forEach((x, i) => leaves(x, (pre || '') + '[' + i + ']', out, depth + 1)); return out; }
    Object.keys(v).forEach((k) => leaves(v[k], pre ? pre + '.' + k : k, out, depth + 1));
    return out;
}
function lastName(p) { const m = /([A-Za-z_][A-Za-z0-9_]*)(\[\d+\])?$/.exec(p); return m ? m[1] : p; }
/** A time in ms: values over 36000 are ms already, smaller ones seconds. */
function toMs(n) { return n > 36000 ? n : n * 1000; }
/** A position in ms; with the duration known, a value no larger than it in seconds is seconds. */
function posMs(v, durMs) {
    if (durMs > 0) return v <= durMs / 1000 + 5 ? v * 1000 : v;
    return toMs(v);
}

/** The track named in one field's value, or null: { title, artist, album, duration, position, score }. */
function trackIn(fieldName, value) {
    const L = leaves(normalize(value), '');
    const r = { title: '', artist: '', album: '', duration: null, position: null, score: 0 };
    L.forEach((e) => {
        const name = lastName(e[0] || fieldName), v = e[1];
        if (typeof v === 'string') {
            const s = v.trim();
            if (!s || s.length > 200) return;
            if (!r.title && NAME.title.test(name) && !NOT_TITLE.test(name)) r.title = s;
            else if (!r.artist && NAME.artist.test(name)) r.artist = s;
            else if (!r.album && NAME.album.test(name)) r.album = s;
        } else if (typeof v === 'number' && isFinite(v) && v >= 0) {
            if (r.duration === null && NAME.duration.test(name) && v > 0) r.duration = toMs(v);
            else if (r.position === null && NAME.position.test(name)) r.position = v;
        }
    });
    if (!r.title && !r.artist) return null;
    r.score = (r.title ? 2 : 0) + (r.artist ? 2 : 0) + (r.album ? 1 : 0) + (r.duration ? 1 : 0);
    if (r.position !== null) r.position = posMs(r.position, r.duration);
    return r;
}

/** 'string' | 'number' | 'bool' | 'bytes[n]' | 'array[n]<...>' | 'object{a:...}', short. */
function shapeOf(v, depth) {
    depth = depth || 0;
    if (v === null) return 'null';
    if (v === undefined) return 'undefined';
    if (isSummary(v)) return 'bytes[' + v.__bytes + ']';
    if (Array.isArray(v)) return 'array[' + v.length + ']' + (v.length && depth < 2 ? '<' + shapeOf(v[0], depth + 1) + '>' : '');
    if (typeof v === 'object') {
        if (depth >= 2) return 'object';
        const ks = Object.keys(v);
        return 'object{' + ks.slice(0, 12).map((k) => k + ':' + shapeOf(v[k], depth + 1)).join(',') + (ks.length > 12 ? ',…' : '') + '}';
    }
    return typeof v === 'boolean' ? 'bool' : typeof v;
}
/**
 * Whether a string may go into the report: enum constants (PLAYER_STATE_PLAY) and the names in a key / type
 * property (BMW's metadata lists: { key: 'TITLE', value: ... }). Any other text - a title, an artist, an
 * album, a cover path - is never written, only its length.
 */
const ENUM_TEXT = /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$/;
const KEY_PROPS = /^(key|type|attribute|kind)$/i;
function safeText(s, prop) {
    return typeof s === 'string' && s.length <= 40 && (ENUM_TEXT.test(s) || (KEY_PROPS.test(prop || '') && /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(s)));
}
/**
 * A short sample for the report: text as "<Text n>" (enum constants and key names as they are, at most 40
 * chars), bytes as "<n B head>", at most 3 array items, 240 chars in all.
 */
function sampleOf(v) {
    const cut = (x, d, prop) => {
        if (typeof x === 'string') return safeText(x, prop) ? x : '<Text ' + x.length + '>';
        if (isSummary(x)) return '<' + x.__bytes + ' B ' + x.head + '>';
        if (!x || typeof x !== 'object' || d > 3) return x;
        if (Array.isArray(x)) return x.slice(0, 3).map((y) => cut(y, d + 1, prop));
        const o = {};
        Object.keys(x).slice(0, 16).forEach((k) => { o[k] = cut(x[k], d + 1, k); });
        return o;
    };
    const s = cut(v, 0, '');
    if (s === null || typeof s !== 'object') return s;
    const t = JSON.stringify(s);
    return t.length > 240 ? t.slice(0, 239) + '…' : s;
}

/* ---------- the catalog ---------- */

function flagsOf(fd) {
    if (!fd || typeof fd !== 'object') return '';
    const g = fd.getter && typeof fd.getter === 'object' && fd.getter.id;
    return (g ? 'r' : '') + (fd.notifier && typeof fd.notifier === 'object' ? 's' : '') + (fd.setter && typeof fd.setter === 'object' && fd.setter.id ? '(w)' : '');
}
function fieldNames(i) {
    const f = i && (i.fields || i.attributes);
    if (!f) return [];
    return Array.isArray(f) ? f.map((x) => (x && x.name) || x).filter((x) => typeof x === 'string') : Object.keys(f);
}

/**
 * Read-only search of the unit's catalog. -> { path, total, candidates: [{ iface, words, fields }],
 * instances: { iface: [names] }, known: { iface: { fields: [[name, flags]], instances } } } or { path, error }.
 * Parsed once; only this summary is kept.
 */
function scanCatalogText(text, file) {
    let db;
    try { db = JSON.parse(text); } catch (e) { return { path: file, error: 'JSON: ' + errText(e) }; }
    const all = (db && db.interfaces && typeof db.interfaces === 'object') ? db.interfaces : (db && typeof db === 'object' && !Array.isArray(db) ? db : {});
    const ids = (db && db.instanceIDs && typeof db.instanceIDs === 'object') ? db.instanceIDs : {};
    const names = Object.keys(all);
    const hits = [];
    names.forEach((name) => {
        let t;
        try { t = JSON.stringify(all[name]); } catch (e) { return; }
        const words = {};
        const re = /"([A-Za-z_][A-Za-z0-9_]{2,60})"/g;
        for (let m = re.exec(t); m; m = re.exec(t)) if (CATALOG_WORDS.test(m[1])) words[m[1]] = true;
        const w = Object.keys(words);
        if (!w.length) return;
        const fd = (all[name] && all[name].fields && typeof all[name].fields === 'object' && !Array.isArray(all[name].fields)) ? all[name].fields : {};
        // fields worth declaring next time: their name or their type names now-playing data
        const fields = fieldNames(all[name]).filter((f) => {
            if (CATALOG_WORDS.test(f) || NAME.title.test(f) || /cover|elapsed|duration|player|playback|currentitem/i.test(f)) return true;
            let ft = '';
            try { ft = JSON.stringify(fd[f] || ''); } catch (e) { ft = ''; }
            return CATALOG_WORDS.test(ft);
        }).slice(0, 24).map((f) => [f, flagsOf(fd[f])]);
        hits.push({ iface: name, words: w.slice(0, 12), n: w.length, fields });
    });
    const media = (h) => (/(carplay|a4a|media|entertainment|audio|music|player)/i.test(h.iface) ? 1 : 0);
    hits.sort((a, b) => media(b) - media(a) || b.n - a.n);
    const instances = {};
    const known = {};
    [MP, CPM, HMS, DMP].forEach((n) => {
        const inst = ids[n] && typeof ids[n] === 'object' ? Object.keys(ids[n]).slice(0, 24) : [];
        if (inst.length) instances[n] = inst;
        if (!all[n]) return;
        const fd = all[n].fields && typeof all[n].fields === 'object' && !Array.isArray(all[n].fields) ? all[n].fields : {};
        known[n] = { fields: fieldNames(all[n]).slice(0, 60).map((f) => [f, flagsOf(fd[f])]), instances: inst };
    });
    return { path: file, total: names.length, candidates: hits.slice(0, 40).map((h) => ({ iface: h.iface, words: h.words, fields: h.fields })), instances, known };
}

/** Reads and scans the catalog; never rejects. */
function scanCatalog(file) {
    return new Promise((resolve) => {
        fs.stat(file, (e, st) => {
            if (e) return resolve({ path: file, error: String(e.code || errText(e)) });
            if (st.size > MAX_CATALOG_BYTES) return resolve({ path: file, error: 'zu groß (' + Math.round(st.size / 1048576) + ' MB)' });
            fs.readFile(file, 'utf8', (e2, text) => {
                if (e2) return resolve({ path: file, error: String(e2.code || errText(e2)) });
                try { resolve(scanCatalogText(text, file)); } catch (e3) { resolve({ path: file, error: errText(e3) }); }
            });
        });
    });
}

/** MediaPlayer sources: Bluetooth first (the open question), then CarPlay, USB, the rest; not the apps' own channels. */
function pickInstances(names, max) {
    const rank = (x) => (/bluetooth|bt|a2dp/i.test(x) ? 0 : /carplay|apple|iap|projected/i.test(x) ? 1 : /usb|mass|ipod/i.test(x) ? 2 : 3);
    const list = [];
    (names || []).forEach((n) => { n = String(n); if (n && n !== '*' && !/^OapGeneric/i.test(n) && list.indexOf(n) < 0) list.push(n); });
    return list.map((n, i) => [n, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map((x) => x[0]).slice(0, max || MAX_INSTANCES);
}

class Probe {
    constructor(signals, log, opts) {
        const o = opts || {};
        this.signals = signals || null;
        const l = log || NOOP_LOG;
        this.log = {
            info: typeof l.info === 'function' ? l.info.bind(l) : NOOP_LOG.info,
            warn: typeof l.warn === 'function' ? l.warn.bind(l) : NOOP_LOG.warn,
            error: typeof l.error === 'function' ? l.error.bind(l) : NOOP_LOG.error,
        };
        this.now = typeof o.now === 'function' ? o.now : Date.now;
        this.catalogPath = o.catalog || CATALOG;
        this.missingFile = o.missingFile || path.join(__dirname, 'kit', 'missing-interfaces.json');
        this.rowsList = [];          // subscriptions and fed sources (status rows)
        this.groups = new Map();     // 'Iface/instance' -> { iface, instance, fields: { name: { value, at, n } }, updates, lastAt }
        this.cat = null;             // scanCatalog() result
        this.missing = {};
        this.started = false;
        this.stopped = false;
        this.statCache = {};
        // sources main.js already subscribes (players.js: MediaPlayer per source): fed in, not subscribed twice
        this.fedIn = Array.isArray(o.fed) ? o.fed.map((x) => x.iface + '/' + x.instance) : [];
    }

    async start() {
        if (this.started) return;
        this.started = true;
        try {
            try { this.missing = JSON.parse(fs.readFileSync(this.missingFile, 'utf8')) || {}; } catch (e) { this.missing = {}; }
            this.cat = await scanCatalog(this.catalogPath);
            if (this.cat.error) this.log.warn('probe: Katalog ' + this.cat.error);
            else this.log.info('probe: Katalog ' + this.cat.total + ' Interfaces, ' + this.cat.candidates.length + ' Kandidaten');
            const watch = this.signals && typeof this.signals.watch === 'function' ? this.signals.watch : null;
            for (const t of TARGETS) {
                const fromCat = this.cat && this.cat.instances ? this.cat.instances[t.iface] : null;
                const insts = t.instances === '*' ? pickInstances(fromCat && fromCat.length ? fromCat : t.fallback) : t.instances.slice();
                const gone = this._missingFor(t.iface);
                for (const inst of insts) {
                    if (this.stopped) return;
                    if (this.fedIn.indexOf(t.iface + '/' + inst) >= 0) {
                        if (!this.rowsList.some((r) => r.iface === t.iface && r.instance === inst)) this._row(t.iface, inst, Object.keys(t.fields).length, true);
                        continue;
                    }
                    const row = this._row(t.iface, inst, Object.keys(t.fields).length, false);
                    if (gone) { row.error = 'vom Installer entfernt'; continue; }
                    if (!watch) { row.error = 'keine Signale'; continue; }
                    const handlers = {};
                    Object.keys(t.fields).forEach((f) => { handlers[f] = (v) => this._put(t.iface, inst, f, v); });
                    try {
                        const sub = await watch.call(this.signals, t.iface, inst, handlers, this._watchLog(), undefined);
                        if (this.stopped) { this._shut(sub); return; }
                        row.sub = sub || null;
                        row.error = sub && sub.error ? errText(sub.error) : '';
                    } catch (e) {
                        row.error = errText(e);
                    }
                }
            }
            const n = this.rowsList.filter((r) => !r.fed).length;
            const bad = this.rowsList.filter((r) => !r.fed && r.error).length;
            this.log.info('probe: ' + n + ' Abos, ' + bad + ' mit Fehler');
        } catch (e) {
            this.log.error('probe start: ' + errText(e));
        }
    }

    stop() {
        this.stopped = true;
        this.rowsList.forEach((r) => { if (r.sub) this._shut(r.sub); r.sub = null; });
    }

    /** A value main.js received itself (HmiMediaState, MediaPlayer via players.js), so all sources are compared in one place. */
    feed(iface, instance, field, value) {
        if (!this.rowsList.some((r) => r.fed && r.iface === iface && r.instance === String(instance))) {
            const f = FED.filter((x) => x.iface === iface)[0], tg = TARGETS.filter((x) => x.iface === iface)[0];
            this._row(iface, String(instance), f ? f.fields.length : tg ? Object.keys(tg.fields).length : 0, true);
        }
        this._put(iface, String(instance), field, value);
    }

    _shut(sub) {
        try { if (sub && typeof sub.shutdown === 'function') Promise.resolve(sub.shutdown()).catch(() => {}); } catch (e) { /* gone */ }
    }

    /** The kit's watch() logs subscribe errors itself; values never pass through it. */
    _watchLog() {
        const L = this.log;
        return { info: (m) => L.info('probe: ' + trunc(m, 160)), warn: (m) => L.warn('probe: ' + trunc(m, 160)), error: (m) => L.error('probe: ' + trunc(m, 160)) };
    }

    /** The installer took the whole interface out (kit/missing-interfaces.json, key = interface name). */
    _missingFor(iface) {
        return !!this.missing && typeof this.missing === 'object' && Object.prototype.hasOwnProperty.call(this.missing, iface);
    }

    _row(iface, instance, fields, fed) {
        const r = { iface, instance: String(instance), fields, fed: !!fed, sub: null, error: '' };
        this.rowsList.push(r);
        return r;
    }

    _group(iface, inst) {
        const key = shortName(iface) + '/' + inst;
        let g = this.groups.get(key);
        if (!g) { g = { key, iface, instance: inst, fields: {}, updates: 0, lastAt: null, coverType: null }; this.groups.set(key, g); }
        return g;
    }

    _put(iface, inst, field, value) {
        try {
            const g = this._group(iface, String(inst));
            const now = this.now();
            const v = lite(value);
            let e = g.fields[field];
            if (!e) { e = g.fields[field] = { value: null, at: 0, n: 0 }; }
            e.value = v; e.at = now; e.n++;
            g.updates++; g.lastAt = now;
            // a cover's type is only in its first chunk
            if (COVER_NAME.test(field) && v && typeof v === 'object') {
                leaves(v, '').forEach((l) => { const t = isSummary(l[1]) ? sniffHex(l[1].head) : null; if (t) g.coverType = t; });
            }
            if (e.n === 1) this.log.info('probe: erster Wert ' + g.key + '.' + field + ' (' + (isSummary(v) ? 'bytes' : Array.isArray(v) ? 'array' : typeof v) + ')');
        } catch (e) {
            this.log.warn('probe: ' + shortName(iface) + '.' + field + ': ' + ((e && e.name) || 'Fehler'));
        }
    }

    status() {
        const out = this.rowsList.map((r) => {
            const g = this.groups.get(shortName(r.iface) + '/' + r.instance);
            const available = r.fed ? !!(g && g.updates) : !!(r.sub && r.sub.available);
            return { iface: shortName(r.iface), instance: r.instance, available, fields: r.fields,
                updates: g ? g.updates : 0, lastAt: g ? g.lastAt : null, error: r.error || '' };
        });
        CATALOG_ONLY.forEach((i) => {
            const k = this.cat && this.cat.known ? this.cat.known[i] : null;
            out.push({ iface: shortName(i), instance: k && k.instances.length ? k.instances.join(',') : '-', available: false,
                fields: k ? k.fields.length : 0, updates: 0, lastAt: null,
                error: 'nur Katalog' + (this.cat && !this.cat.error ? (k ? ' (vorhanden)' : ' (fehlt)') : '') });
        });
        return out;
    }

    _cover(g, meta) {
        // HmiMediaState.coverArt: { coverArt: bytes, totalSize, offset, ... }
        let c = null;
        Object.keys(g.fields).forEach((f) => {
            if (c || !COVER_NAME.test(f)) return;
            const v = g.fields[f].value;
            if (isSummary(v)) { c = { bytes: v.__bytes, type: g.coverType || sniffHex(v.head) || 'unbekannt' }; return; }
            if (v && typeof v === 'object') {
                const total = Number(v.totalSize);
                const b = leaves(v, '').filter((l) => isSummary(l[1]))[0];
                if (total > 0 || b) c = { bytes: total > 0 ? total : b[1].__bytes, type: g.coverType || 'unbekannt' };
            }
        });
        if (c) return c;
        // MediaPlayer: a file named in the metadata (COVER_FILE); only stat'ed
        const k = meta && typeof meta === 'object' ? Object.keys(meta).filter((x) => /^cover_?(file|path|uri|url)?$|artwork/i.test(x) && typeof meta[x] === 'string' && meta[x])[0] : null;
        if (!k) return null;
        const p = meta[k];
        if (!(p in this.statCache)) {
            let size = null;
            if (p.charAt(0) === '/') { try { size = fs.statSync(p).size; } catch (e) { size = null; } }
            this.statCache[p] = size;
        }
        const ext = (/\.([a-z0-9]{2,4})$/i.exec(p) || [])[1];
        return { bytes: this.statCache[p], type: ext ? ext.toLowerCase().replace('jpg', 'jpeg') : 'datei' };
    }

    /** One candidate per source that carries something, newest first. */
    track() {
        const out = [];
        this.groups.forEach((g) => {
            const F = g.fields;
            const val = (f) => (F[f] ? F[f].value : undefined);
            let title = '', artist = '', album = '', durationMs = null, positionMs = null, meta = null;
            // MediaPlayer
            if (F.currentItemMetadata) {
                meta = normalize(val('currentItemMetadata'));
                if (meta && typeof meta === 'object' && !Array.isArray(meta)) {
                    const pick = (re) => { const k = Object.keys(meta).filter((x) => re.test(x))[0]; return k && typeof meta[k] === 'string' ? meta[k].trim() : ''; };
                    title = pick(/^(title|songtitle|trackname)$/i); artist = pick(/^(artist|artistname)$/i); album = pick(/^(album|albumname|albumtitle)$/i);
                } else meta = null;
            }
            const t = val('currentItemTime');
            if (t && typeof t === 'object') {
                let d = Number(t.total) > 0 ? Number(t.total) : null;
                let p = Number(t.elapsed) >= 0 && t.elapsed !== null && t.elapsed !== undefined ? Number(t.elapsed) : null;
                if (d !== null && p !== null && d < 36000 && p < 36000) { d *= 1000; p *= 1000; }   // seconds (an older unit)
                durationMs = d; positionMs = p;
            }
            // HmiMediaState (fed by main.js), read as media.js reads it
            if (F.playerMetadata) {
                const m = parseMeta(val('playerMetadata'));
                if (m) { title = title || m.title; artist = artist || m.artist; album = album || m.album; }
            }
            if (F.trackProgress) {
                const pr = parseProgress(val('trackProgress'));
                if (pr) { if (durationMs === null) durationMs = pr.totalMs; if (positionMs === null) positionMs = pr.elapsedMs; }
            }
            // anything else: by field names
            if (!title && !artist) {
                let best = null;
                Object.keys(F).forEach((f) => {
                    if (SKIP_FIELD.test(f)) return;
                    const r = trackIn(f, F[f].value);
                    if (r && (!best || r.score > best.score)) best = r;
                });
                if (best) {
                    title = best.title; artist = best.artist; album = best.album;
                    if (durationMs === null) durationMs = best.duration;
                    if (positionMs === null) positionMs = best.position;
                }
            }
            if (positionMs === null) {
                Object.keys(F).forEach((f) => {
                    if (positionMs !== null || SKIP_FIELD.test(f) || NOT_TIME_FIELD.test(f)) return;
                    const v = F[f].value;
                    if (typeof v === 'number' && NAME.position.test(f) && v >= 0) positionMs = posMs(v, durationMs);
                    else if (v && typeof v === 'object') {
                        leaves(normalize(v), '').forEach((l) => {
                            if (positionMs === null && typeof l[1] === 'number' && l[1] >= 0 && NAME.position.test(lastName(l[0] || f))) positionMs = posMs(l[1], durationMs);
                        });
                    }
                });
            }
            const cover = this._cover(g, meta);
            if (!title && !artist && !album && positionMs === null && durationMs === null && !cover) return;
            out.push({ from: g.key, title: title || '', artist: artist || '', album: album || '',
                durationMs, positionMs, cover, at: g.lastAt });
        });
        out.sort((a, b) => (b.at || 0) - (a.at || 0));
        return out;
    }

    catalog() {
        if (!this.cat) return { error: 'noch nicht gelesen' };
        if (this.cat.error) return { path: this.cat.path, error: this.cat.error };
        return { path: this.cat.path, total: this.cat.total, candidates: this.cat.candidates.map((c) => c.iface) };
    }

    /** <= 12 short German rows for the diagnosis page; o.noText: without the (cut) title, for a file. */
    rows(o) {
        const noText = !!(o && o.noText);
        const st = this.status();
        const tracks = {};
        this.track().forEach((t) => { tracks[t.from] = t; });
        const subs = st.filter((s) => !/^nur Katalog/.test(s.error));
        const rows = [];
        const reach = subs.filter((s) => s.available).length;
        rows.push(['Quellen', reach + ' von ' + subs.length + ' erreichbar' + (subs.some((s) => s.error) ? ', ' + subs.filter((s) => s.error).length + ' Fehler' : '')]);
        const rank = (s) => (tracks[s.iface + '/' + s.instance] ? 0 : s.available ? 1 : s.updates ? 2 : 3);
        const order = subs.map((s, i) => [s, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map((x) => x[0]);
        const show = order.slice(0, order.length > 8 ? 7 : 8);
        show.forEach((s) => {
            const label = trunc((SHORT[s.iface] || s.iface) + ' ' + s.instance, 24);
            const t = tracks[s.iface + '/' + s.instance];
            let v;
            if (t) {
                v = 'T' + (t.title ? '+' : '-') + ' I' + (t.artist ? '+' : '-') + ' P' + (t.positionMs !== null ? '+' : '-') + ' C' + (t.cover ? '+' : '-');
                if (!noText && (t.title || t.artist)) v += ' ' + trunc(t.title || t.artist, 24);
            } else if (s.error && !s.available) v = trunc('Fehler: ' + s.error, 40);
            else if (!s.available) v = 'nicht erreichbar';
            else v = s.updates ? 'erreichbar, ' + s.updates + ' Werte, kein Lied' : 'erreichbar, keine Daten';
            rows.push([label, v]);
        });
        if (order.length > show.length) rows.push(['weitere', (order.length - show.length) + ' Quellen']);
        const c = this.catalog();
        if (c.error) rows.push(['Katalog', trunc(c.error, 40)]);
        else {
            rows.push(['Katalog', c.candidates.length + (c.candidates.length === 1 ? ' Kandidat' : ' Kandidaten') + ' von ' + c.total]);
            if (c.candidates.length) rows.push(['Kandidaten', trunc(c.candidates.map(shortName).join(', '), 60)]);
        }
        return rows.slice(0, 12);
    }

    /**
     * Plain JSON for a report file, <= BRIEF_MAX characters. No title, artist, album or other free text:
     * field values only as their shape and a sample with text replaced by its length (sampleOf).
     */
    brief() {
        const fields = [];
        this.groups.forEach((g) => {
            Object.keys(g.fields).forEach((f) => {
                const e = g.fields[f];
                fields.push({ key: g.key + '.' + f, type: isSummary(e.value) ? 'bytes' : Array.isArray(e.value) ? 'array' : e.value === null ? 'null' : typeof e.value,
                    shape: trunc(shapeOf(e.value), 160), sample: sampleOf(e.value), n: e.n, at: e.at });
            });
        });
        // no titles, artists or albums in the report (it is copied off the car): only whether they arrive
        const tracks = this.track().map((t) => ({ from: t.from, hasTitle: !!t.title, hasArtist: !!t.artist, hasAlbum: !!t.album,
            durationMs: t.durationMs, positionMs: t.positionMs, cover: t.cover, at: t.at }));
        const cat = this.cat ? (this.cat.error ? { path: this.cat.path, error: this.cat.error } : {
            path: this.cat.path, total: this.cat.total, instances: this.cat.instances, known: this.cat.known, candidates: this.cat.candidates,
        }) : { error: 'noch nicht gelesen' };
        const b = { probe: 1, at: this.now(), status: this.status(), track: tracks, missing: this.missing, catalog: cat, fields };
        // fit: fewer catalog details, shorter shapes and samples, fewer fields
        const steps = [
            () => { if (cat.candidates) cat.candidates = cat.candidates.slice(0, 20).map((c) => ({ iface: c.iface, words: c.words.slice(0, 6), fields: c.fields.slice(0, 10) })); },
            () => { if (cat.known) Object.keys(cat.known).forEach((k) => { cat.known[k].fields = cat.known[k].fields.slice(0, 30); }); },
            () => { fields.forEach((f) => { f.shape = trunc(f.shape, 80); if (f.sample && typeof f.sample === 'object') f.sample = trunc(JSON.stringify(f.sample), 80); else if (typeof f.sample === 'string') f.sample = trunc(f.sample, 80); }); },
            () => { if (cat.candidates) cat.candidates = cat.candidates.slice(0, 10).map((c) => ({ iface: c.iface, fields: c.fields.slice(0, 6) })); },
            () => { b.fields = fields.slice(0, 60); },
            () => { b.fields = b.fields.slice(0, 25); b.status = b.status.slice(0, 20); if (cat.candidates) cat.candidates = cat.candidates.slice(0, 5); },
            () => { delete cat.known; delete cat.instances; b.fields = b.fields.slice(0, 10); },
        ];
        for (let i = 0; i < steps.length && JSON.stringify(b).length > BRIEF_MAX; i++) steps[i]();
        return b;
    }
}

module.exports = { Probe, TARGETS, FED, CATALOG_ONLY, scanCatalog, scanCatalogText, pickInstances, trackIn, normalize, lite, sampleOf, shapeOf };
