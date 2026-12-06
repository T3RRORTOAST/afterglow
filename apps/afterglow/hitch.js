'use strict';
/*
 * Stutter meter for the renderer's full screen (only while the glow moves: then every tick gets a new frame).
 *
 * The renderer sends a TICK (its frame number, its clock in ms) when it can take the next frame; the page answers
 * with one (kit display.js / mgu.js loop). A stutter: two ticks further apart than 2.5 frame times. Whose:
 *   app       the page held the tick too long (it came in late - the JS was busy - or the frame took long to build)
 *   gc        the same, and a garbage collection of the app's Node ran in that time (perf_hooks 'gc')
 *   renderer  the page answered in time: the renderer or the HMI's compositor took the frame late
 * Times on this side are performance.now() (monotonic); the renderer's are its own, so how late a tick came in is
 * measured against the smallest offset between the two clocks seen (the fastest delivery).
 *
 *   const m = new Hitch({ log });   m.tick(n, ms) on each TICK (before the frame is drawn); m.drawn() after it went
 *   out; m.active(on, periodMs) each frame; m.gc(kind, start, dur) from the GC observer; m.text() for the diagnosis.
 */
let perf = null;
try { perf = require('perf_hooks').performance; } catch (e) { /* (no perf_hooks: hrtime) */ }
const clock = () => {
    if (perf && perf.now) return perf.now();
    const t = process.hrtime();
    return t[0] * 1e3 + t[1] / 1e6;
};

const GAP_FACTOR = 2.5;           // a gap this many frame times long is a stutter
const GAP_MAX_MS = 1500;          // longer: the page was away (another screen, a popup), not a stutter
const OFFSET_WINDOW = 600;        // ticks over which the clocks' offset is re-learnt (drift, a renderer restart)
const KEEP = 6;                   // the last stutters kept for the diagnosis
const GC_MIN_MS = 4;              // a collection shorter than this does not count as the cause
const LOG_EVERY_MS = 2000;        // at most one log line per stutter this often (the rest are counted)

class Hitch {
    constructor(o) {
        o = o || {};
        this.log = o.log || null;
        this.now = o.now || clock;
        this.on = false; this.period = 1000 / 60;
        this.prev = null;                         // the last tick: { n, r, at, on, drawnAt }
        this.minOff = Infinity; this.winMin = Infinity; this.winN = 0;
        this.gcs = [];                            // recent collections: { kind, start, end, dur }
        this.s = { ticks: 0, hitches: 0, app: 0, gc: 0, renderer: 0, maxGap: 0, since: null, last: [],
            gcMajor: 0, gcMajorMax: 0, gcLong: 0, gcMax: 0 };
        this.loggedAt = -Infinity; this.unlogged = 0;
        this.pending = [];                        // stutters seen, not yet judged (see _hitch)
    }
    /** each frame: the glow moves (on) and the frame time the renderer runs at (ms) */
    active(on, periodMs) {
        this.on = !!on;
        if (periodMs > 0) this.period = periodMs;
    }
    /** a TICK from the renderer (n: its frame number, r: its clock in ms) */
    tick(n, r, at) {
        at = at == null ? this.now() : at;
        this._settle();
        const off = at - r;
        if (off < this.minOff) this.minOff = off;
        if (off < this.winMin) this.winMin = off;
        if (++this.winN >= OFFSET_WINDOW) { this.minOff = this.winMin; this.winMin = Infinity; this.winN = 0; }
        const p = this.prev, cur = { n, r, at, on: this.on, lag: off - this.minOff, drawnAt: null };
        if (p && cur.on && p.on && n === p.n + 1 && r >= p.r) {
            this.s.ticks++;
            if (this.s.since === null) this.s.since = at;
            const gap = r - p.r;
            if (gap > this.period * GAP_FACTOR && gap <= GAP_MAX_MS) this._hitch(p, gap, at);
        }
        this.prev = cur;
    }
    /** the page's frame for the last tick went out */
    drawn(at) {
        if (this.prev && this.prev.drawnAt === null) this.prev.drawnAt = at == null ? this.now() : at;
    }
    /** a garbage collection (perf_hooks entry: kind 1 minor, 2 major, 4 incremental, 8 weak callbacks; start/dur ms) */
    gc(kind, start, dur) {
        const g = { kind, start, end: start + dur, dur };
        this.gcs.push(g);
        if (this.gcs.length > 32) this.gcs.shift();
        if (kind === 2) { this.s.gcMajor++; this.s.gcMajorMax = Math.max(this.s.gcMajorMax, dur); }
        if (dur >= 20) this.s.gcLong++;
        this.s.gcMax = Math.max(this.s.gcMax, dur);
    }
    /*
     * A stutter is judged one tick later: Node 8 hands a collection to the observer only after it (setImmediate,
     * after the I/O that brought the late tick), so judged at once a GC stall looked like the app's own (0.5.1 on the
     * car: App 144, GC 219 - with the GC of the "App" ones arriving just after).
     */
    _hitch(p, gap, at) { this.pending.push({ p, gap, at }); }
    _settle() {
        if (!this.pending.length) return;
        const q = this.pending;
        this.pending = [];
        q.forEach((h) => this._judge(h.p, h.gap, h.at));
    }
    _judge(p, gap, at) {
        // how long the page held tick p: from the renderer sending it (its arrival minus the lag) to its frame going out
        const sent = p.at - p.lag, out = p.drawnAt === null ? at : p.drawnAt;
        const held = out - sent;
        // a collection in that span
        let gcMs = 0;
        this.gcs.forEach((g) => { if (g.dur >= GC_MIN_MS && g.end > sent && g.start < out) gcMs = Math.max(gcMs, g.dur); });
        const cause = held >= gap - this.period * 1.5 ? (gcMs ? 'gc' : 'app') : 'renderer';
        const s = this.s;
        s.hitches++; s[cause]++;
        s.maxGap = Math.max(s.maxGap, gap);
        // held = came in late (the JS busy with something else) + built late (the frame itself, or no frame for the tick)
        const late = Math.round(p.lag), built = Math.round(out - p.at);
        s.last.push({ at, gap: Math.round(gap), held: Math.round(held), late, built, gc: Math.round(gcMs), cause });
        if (s.last.length > KEEP) s.last.shift();
        if (!this.log) return;
        if (at - this.loggedAt < LOG_EVERY_MS) { this.unlogged++; return; }
        this.log.info('stutter: ' + Math.round(gap) + ' ms between frames (' + WORD[cause] + ', page held the tick '
            + Math.round(held) + ' ms: in ' + late + ' ms late, frame out after ' + built + ' ms' + (gcMs ? ', GC ' + Math.round(gcMs) + ' ms' : '') + ')'
            + (this.unlogged ? ' (+' + this.unlogged + ' not logged)' : '') + '; ' + s.hitches + ' in ' + mins(at - s.since));
        this.loggedAt = at; this.unlogged = 0;
    }
    stats() { this._settle(); return this.s; }
    /** rows for the diagnosis (German, as the rest of it): [[label, text], ...] */
    rows(at) {
        at = at == null ? this.now() : at;
        this._settle();
        const s = this.s, l = s.last[s.last.length - 1];
        return [
            ['Ruckler', !s.ticks ? 'keine Messung (nur während der Glow läuft)'
                : s.hitches + ' in ' + mins(at - s.since) + (s.hitches ? ' · App ' + s.app + ', GC ' + s.gc + ', Renderer ' + s.renderer + ' · längster ' + Math.round(s.maxGap) + ' ms' : '')],
            ['Ruckler zuletzt', !l ? '–' : 'vor ' + Math.round((at - l.at) / 1000) + ' s: ' + l.gap + ' ms, ' + WORD_DE[l.cause]
                + ' (gehalten ' + l.held + ' ms = ' + l.late + ' spät + ' + l.built + ' Bild' + (l.gc ? ', GC ' + l.gc + ' ms' : '') + ')'],
            ['Speicherbereinigung', 'groß ' + s.gcMajor + (s.gcMajor ? ' (max ' + Math.round(s.gcMajorMax) + ' ms)' : '') + ', länger als 20 ms ' + s.gcLong
                + (s.gcMax ? ', längste ' + Math.round(s.gcMax) + ' ms' : '')],
        ];
    }
    text(at) { return this.rows(at).map((r) => r[0] + ': ' + r[1]).join(' · '); }
}
const WORD = { app: 'the app', gc: 'the app: garbage collection', renderer: 'renderer/compositor' };
const WORD_DE = { app: 'App', gc: 'App, GC', renderer: 'Renderer' };
function mins(ms) { const m = ms / 60000; return m < 1 ? Math.max(1, Math.round(ms / 1000)) + ' s' : (m < 10 ? m.toFixed(1) : Math.round(m)) + ' min'; }

/**
 * Watch the Node's garbage collections (perf_hooks, Node >= 8.5) into the meter; false where there is none.
 * Node 8 also keeps every gc entry in its global performance timeline, for good: an observer alone made the list
 * grow by one per collection (thousands an hour) and, past 150, print a warning with a stack at each one. The
 * entries are cleared once read (performance.clearGC, Node 8; later Nodes keep none). ph: perf_hooks (tests).
 */
function watchGc(m, ph) {
    if (!ph) { try { ph = require('perf_hooks'); } catch (e) { return false; } }
    if (!ph || !ph.PerformanceObserver) return false;
    const perf = ph.performance, clear = perf && typeof perf.clearGC === 'function' ? () => perf.clearGC() : null;
    try {
        const obs = new ph.PerformanceObserver((list) => {
            list.getEntries().forEach((e) => m.gc(e.kind, e.startTime, e.duration));
            if (clear) try { clear(); } catch (e) { /* (nothing to clear) */ }
        });
        obs.observe({ entryTypes: ['gc'], buffered: true });
        return obs;
    } catch (e) { return false; }
}

module.exports = { Hitch, watchGc, GAP_FACTOR };
