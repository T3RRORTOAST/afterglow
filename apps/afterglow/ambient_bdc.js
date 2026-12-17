'use strict';
/**
 * ambient_bdc.js - the cover's colours on the car's ambient lighting, through the body controller (BDC).
 *
 * The way is the one our own ambient app (T3RRORTOAST/ambient-colorwheel, gs_ambient bdc_proto.js / light_bdc.js)
 * uses on this car since 0.1.x: UDS over the head unit's TASU to the BDC (0x40), which must answer 22 F150 as
 * BDC_G05 (SGBD index 0F2680). It lists its RGB modules per LIN bus (22 DA5F / 22 E3D1, 10 bytes a record, NAD =
 * the record's place) and takes a colour per module for up to 254 s (2E DA5E / 2E E3D1: NAD, 1, brightness 0..100,
 * R, G, B, hold s). Every 2 minutes the colour is written again; releasing (NAD, 0, 0...) hands a module back to the
 * car's own colour at once. Nothing else is written; nothing is coded.
 *
 * Fades. One module is one request, one after the other (12 on the G23: 5 lines, 7 footwell/pockets/trays). A
 * round of writes takes its time, so a big jump reached the first modules long before the last (in the car the
 * centre lines turned before the doors). Here a module gets the colour of the moment its own write goes out
 * (fade.at(now)), the writer goes round as fast as the controller answers while a fade runs, and the lines come
 * first and one after the other: neighbours never differ by more than a few hundred milliseconds of the fade, so the
 * steps stay small and spread evenly over the cabin. Unchanged modules are not written.
 *
 *   createFade()                   -> { set(frame, now, ms), at(now), busy(now), target() }
 *   createWriter({ diag, log, clock }) -> the writer: show(frame, { ms, bright }), release(), stats(), stop()
 *   plan / frameWrite / ...        -> the bytes (tests)
 */
const AC = require('./ambient_color');

const BDC = 0x40;
const SGBD_G05 = '0F2680';
const HOLD_S = 254;
const RENEW_MS = 120000;
const BUSES = [
    { name: 'lin1', read: [0xDA, 0x5F], write: [0xDA, 0x5E] },
    { name: 'lin2', read: [0xE3, 0xD1], write: [0xE3, 0xD1] },
];
// BDC_G05 locations (the names gs_ambient and IterioDev use). Lower: footwells, door pockets, trays. The rest
// (door lines, dash lines, roof, light swords) are the upper zone: the lines.
const LOWER = {
    0x01: 1, 0x02: 1, 0x03: 1, 0x04: 1, 0x23: 1, 0x24: 1,
    0x08: 1, 0x0B: 1, 0x0F: 1, 0x12: 1, 0x25: 1, 0x26: 1, 0x4D: 1, 0x4E: 1,
    0x52: 1, 0x54: 1, 0x56: 1, 0x58: 1,
    0x1D: 1, 0x1E: 1,
};
const LOC = {
    0x01: 'Fußraum Fahrer vorn', 0x02: 'Fußraum Fahrer hinten', 0x03: 'Fußraum Beifahrer vorn', 0x04: 'Fußraum Beifahrer hinten',
    0x05: 'Türlinie Fahrer', 0x08: 'Türtasche Fahrer vorn', 0x0B: 'Türtasche Fahrer hinten', 0x0C: 'Türlinie Beifahrer',
    0x0F: 'Türtasche Beifahrer vorn', 0x12: 'Türtasche Beifahrer hinten', 0x13: 'Armaturenlinie Fahrer',
    0x15: 'Armaturenlinie Mitte', 0x17: 'Armaturenlinie Beifahrer', 0x1D: 'Ablage Mittelkonsole', 0x1E: 'Ablage Konsole',
    0x35: 'Dach vorn links', 0x37: 'Dach vorn rechts', 0x3D: 'Lichtschwert links', 0x3E: 'Lichtschwert rechts',
};
// the order of the writes, the way the eye follows them: the dash from the middle out, the doors, then down to the
// trays, the front footwells, the pockets and the back
const LINE_ORDER = [0x15, 0x13, 0x17, 0x05, 0x0C];
const LOWER_ORDER = [0x1D, 0x1E, 0x01, 0x03, 0x08, 0x0F, 0x02, 0x04, 0x0B, 0x12];

const cap = (n) => Math.max(0, Math.min(254, Math.round(Number(n) || 0)));
const hex2 = (n) => (n & 255).toString(16).toUpperCase().padStart(2, '0');
const zoneOf = (loc) => (LOWER[loc] ? 'lower' : 'upper');
const nameOf = (loc) => LOC[loc] || ('Licht 0x' + hex2(loc));

/** 62 F1 50 -> the 6-digit SGBD index, or null */
function sgbdOf(u) {
    if (!u || u[0] !== 0x62 || u[1] !== 0xF1 || u[2] !== 0x50 || u.length < 6) return null;
    return hex2(u[3]) + hex2(u[4]) + hex2(u[5]);
}

/** one status reply -> the modules fitted (a record starting 0xFF is an empty place) */
function parseModules(u, bus) {
    const out = [];
    for (let i = 3, nad = 1; i + 10 <= (u ? u.length : 0); i += 10, nad++) {
        if (u[i] === 0xFF) continue;
        out.push({ bus: bus, nad: nad, loc: u[i], zone: zoneOf(u[i]), name: nameOf(u[i]) });
    }
    return out;
}

/** the order of the writes: the lines first (LINE_ORDER, then any other upper one), then the lower zone */
function order(mods) {
    const rank = (m) => {
        const list = m.zone === 'lower' ? LOWER_ORDER : LINE_ORDER, base = m.zone === 'lower' ? 100 : 0;
        const i = list.indexOf(m.loc);
        return base + (i >= 0 ? i : 50 + (m.bus === 'lin1' ? 0 : 30) + m.nad);
    };
    return mods.slice().sort((a, b) => rank(a) - rank(b));
}

const busOf = (name) => BUSES.filter((b) => b.name === name)[0];

/** the write for one module: bright 0..100; colour bytes never 0xFF ("no change") */
function frameWrite(mod, rgb, bright, secs) {
    const b = Math.max(0, Math.min(100, Math.round(bright)));
    const hold = secs == null || !isFinite(secs) ? HOLD_S : Math.max(0, Math.min(HOLD_S, Math.round(secs)));
    return busOf(mod.bus).write.concat([mod.nad, 1, b, cap(rgb[0]), cap(rgb[1]), cap(rgb[2]), hold]);
}
/** one write for every module of a bus (NAD 0): the same colour everywhere on it */
function frameAll(bus, rgb, bright, secs) { return frameWrite({ bus: bus, nad: 0 }, rgb, bright, secs); }
/** hand the module back to the car's own colour at once */
function frameRelease(mod) { return busOf(mod.bus).write.concat([mod.nad, 0, 0, 0, 0, 0, 0]); }

/** the bytes each module gets for frame { upper, lower } at brightness bright (0..100) */
function plan(mods, frame, bright) {
    return order(mods).map((m) => ({ mod: m, bytes: frameWrite(m, frame[m.zone] || frame.upper, bright) }));
}

/* ---------- the fade ---------- */

const smooth = (f) => f * f * (3 - 2 * f);

/** one frame { upper, lower } turning into the next over ms; a new target mid-fade starts from where it stands */
function createFade() {
    let from = null, to = null, t0 = 0, dur = 0;
    function at(now) {
        if (!to) return null;
        if (!from || dur <= 0 || now - t0 >= dur) return to;
        const f = smooth(Math.max(0, (now - t0) / dur));
        return { upper: AC.mixLight(from.upper, to.upper, f), lower: AC.mixLight(from.lower, to.lower, f) };
    }
    return {
        set(frame, now, ms) {
            const cur = at(now);
            from = cur && ms > 0 ? cur : null;
            to = frame; t0 = now; dur = ms > 0 ? ms : 0;
        },
        at,
        busy: (now) => !!(to && from && dur > 0 && now - t0 < dur),
        target: () => to,
        clear() { from = null; to = null; },
    };
}

/* ---------- the writer ---------- */

const MAX_FAILS = 4;

/**
 * o: { diag: a kit Diag (physical()), log, clock: { now, setTimeout, clearTimeout, setInterval, clearInterval },
 *      gapMs: pause between two writes (default 10), roundGapMs: between two rounds of a fade (default 30) }
 * show(frame, { ms, bright }): fade to frame (null: hand back); release(): hand every module back now
 */
function createWriter(o) {
    const log = o.log || { info() {}, warn() {} };
    const clock = o.clock || { now: Date.now, setTimeout, clearTimeout, setInterval, clearInterval };
    const gapMs = o.gapMs != null ? o.gapMs : 10, roundGapMs = o.roundGapMs != null ? o.roundGapMs : 30;
    const fade = createFade();
    const trace = o.trace || function () {};
    const H = (u) => (u || []).map((b) => (b & 255).toString(16).toUpperCase().padStart(2, '0')).join(' ');
    const who = (sid, data) => {                    // the write's module, for the log
        if (sid !== 0x2E || !mods || data.length < 3) return null;
        const bus = BUSES.filter((b) => b.write[0] === data[0] && b.write[1] === data[1])[0];
        if (!bus) return null;
        if (data[2] === 0) return { bus: bus.name, nad: 0, name: 'alle (NAD 0)' };
        const m = mods.filter((x) => x.bus === bus.name && x.nad === data[2])[0];
        return m ? { bus: m.bus, nad: m.nad, loc: '0x' + hex2(m.loc), name: m.name, zone: m.zone } : { bus: bus.name, nad: data[2] };
    };
    let diag = o.diag || null, sgbd = null, mods = null, ready = null;
    let bright = 100, handedBack = true, running = false, wake = null, stopped = false, fails = 0;
    let renewTimer = null, renewing = false, nad0 = o.nad0 !== false;
    const sent = {};
    const st = { state: 'bereit', reason: null, modules: 0, rounds: 0, writes: 0, lastRoundMs: 0, lastWriteMs: 0,
        fadeRounds: 0, lastFadeRounds: 0, lastFadeMs: 0, sgbd: null, nad0: nad0 ? 'bereit' : 'aus' };

    const ours = (sid, data) => (u) => u && ((u[0] === sid + 0x40 && u[1] === data[0] && u[2] === data[1]) || (u[0] === 0x7F && u[1] === sid));
    function req(sid, data) {
        const r0 = clock.now(), busy0 = diag && diag.busy || 0;
        const out = (ok, u, err) => trace('uds', Object.assign({ sid: hex2(sid), req: H(data), ok: ok, took: clock.now() - r0,
            reply: u ? H(u.slice(0, 40)) + (u.length > 40 ? ' …(' + u.length + ' B)' : '') : null, err: err || null,
            busy: (diag && diag.busy || 0) - busy0 || undefined }, { mod: who(sid, data) || undefined }));
        return diag.physical(BDC, sid, data, 4000, ours(sid, data), { maxRetries: 1, retryBaseMs: 300 }).then((u) => {
            if (!u) { out(false, null, 'keine Antwort'); throw new Error('keine Antwort'); }
            if (u[0] === 0x7F) { out(false, u, 'NRC ' + hex2(u[2] || 0)); throw new Error('BDC lehnt ab (' + hex2(u[2] || 0) + ')'); }
            out(true, u);
            return u;
        }, (e) => { out(false, null, String(e && e.message || e)); throw e; });
    }

    /** the BDC's identity and its modules, once */
    function prepare() {
        if (mods) return Promise.resolve(mods);
        if (ready) return ready;
        if (!diag) return Promise.reject(new Error('keine Diagnose-Verbindung'));
        ready = req(0x22, [0xF1, 0x50]).then((u) => {
            sgbd = st.sgbd = sgbdOf(u);
            if (sgbd !== SGBD_G05) throw new Error('BDC ist nicht BDC_G05 (' + (sgbd || '?') + ')');
            let found = [];
            const next = (i) => (i >= BUSES.length ? Promise.resolve(found)
                : req(0x22, BUSES[i].read).then((r) => { found = found.concat(parseModules(r, BUSES[i].name)); return next(i + 1); }));
            return next(0);
        }).then((list) => {
            if (!list.length) throw new Error('keine Lichtmodule');
            mods = order(list);
            st.modules = mods.length;
            trace('modules', { sgbd: sgbd, order: mods.map((m) => ({ bus: m.bus, nad: m.nad, loc: '0x' + hex2(m.loc), name: m.name, zone: m.zone })) });
            log.info('ambient: BDC ' + sgbd + ', ' + mods.length + ' Lichtmodule ('
                + mods.filter((m) => m.zone === 'upper').length + ' Linien, ' + mods.filter((m) => m.zone === 'lower').length + ' unten)');
            return mods;
        });
        ready.catch(() => { ready = null; });
        return ready;
    }

    const sleep = (ms) => new Promise((res) => { if (ms > 0) clock.setTimeout(res, ms); else res(); });
    function idle() { return new Promise((res) => { wake = res; }); }
    function poke() { if (wake) { const w = wake; wake = null; w(); } else if (!running) run(); }

    async function write(bytes) {
        const w0 = clock.now();
        await req(0x2E, bytes);
        st.lastWriteMs = clock.now() - w0;
        st.writes++;
        if (gapMs) await sleep(gapMs);
    }

    /**
     * The lines' colour on a whole bus at once (NAD 0) instead of module by module - 2 writes a step instead of 12,
     * so a fade gets real steps and every line changes at the same moment. One colour on both zones: that is all.
     * Two colours (wish after the car test 2026-12-17): the lines fade this way, the zone below goes along with them
     * for that time, and once the lines stand the module round sets the zone below to its own colour (the lines
     * count as written and are skipped). A bus without a line module is left to the module round.
     * The modules count as written with it. A BDC that refuses NAD 0 is not asked again.
     * -> how many written, or -1 when there is nothing for NAD 0 (the module round goes on).
     */
    async function roundAll(fr) {
        if (!nad0) return -1;
        const one = String(fr.upper) === String(fr.lower);
        if (!one && mods.filter((m) => m.zone !== 'lower').every((m) => sent[m.bus + '.' + m.nad] === frameWrite(m, fr.upper, bright).join(','))) return -1;
        let wrote = 0;
        for (let i = 0; i < BUSES.length && !stopped; i++) {
            const bus = BUSES[i].name, on = mods.filter((m) => m.bus === bus);
            if (!on.length || (!one && !on.some((m) => m.zone !== 'lower'))) continue;
            const now = fade.at(clock.now());
            if (!now) break;
            const marks = on.map((m) => frameWrite(m, now.upper, bright).join(','));
            const lines = on.filter((m) => one || m.zone !== 'lower');
            if (lines.every((m) => sent[m.bus + '.' + m.nad] === frameWrite(m, now.upper, bright).join(','))) continue;
            try { await write(frameAll(bus, now.upper, bright)); } catch (e) {
                if (!/lehnt ab/.test(String(e && e.message))) throw e;
                nad0 = false; st.nad0 = 'abgelehnt';
                log.warn('ambient: BDC nimmt NAD 0 nicht (' + e.message + '), ab jetzt Modul für Modul');
                return -1;
            }
            on.forEach((m, j) => { sent[m.bus + '.' + m.nad] = marks[j]; });
            wrote++;
            if (st.nad0 !== 'genutzt') { st.nad0 = 'genutzt'; log.info('ambient: Linienfarbe per NAD 0 je Bus'); }
        }
        return wrote;
    }

    /** one round: each module at the fade's colour of the moment its write goes out; true when something was written */
    async function round(renewing) {
        const t0 = clock.now();
        let wrote = 0;
        // (the renewal goes module by module: a NAD 0 over two zones would flash the other colour over the lines)
        const fr0 = fade.at(t0);
        if (fr0 && !renewing) {
            const n = await roundAll(fr0);
            if (n > 0) { st.rounds++; st.lastRoundMs = clock.now() - t0; trace('round', { how: 'nad0', writes: n, took: st.lastRoundMs, fading: fade.busy(clock.now()) }); return true; }
            if (n === 0 && String(fr0.upper) === String(fr0.lower)) return false;
        }
        for (let i = 0; i < mods.length && !stopped; i++) {
            const m = mods[i], key = m.bus + '.' + m.nad;
            const fr = fade.at(clock.now());
            if (!fr) break;
            const bytes = frameWrite(m, fr[m.zone] || fr.upper, bright), mark = bytes.join(',');
            if (sent[key] === mark) continue;
            await write(bytes);
            sent[key] = mark; wrote++;
        }
        if (wrote) { st.rounds++; st.lastRoundMs = clock.now() - t0; trace('round', { how: renewing ? 'renew' : 'modules', writes: wrote, took: st.lastRoundMs, fading: fade.busy(clock.now()) }); }
        return wrote > 0;
    }

    async function run() {
        if (running) return;
        running = true;
        try {
            while (!stopped) {
                if (!fade.target() || handedBack) { await idle(); continue; }
                try {
                    await prepare();
                    const busy = fade.busy(clock.now());
                    const wrote = await round(renewing);
                    renewing = false;
                    fails = 0;
                    if (handedBack) continue;                     // (released while this round ran)
                    if (st.state !== 'aktiv') { st.state = 'aktiv'; st.reason = null; }
                    if (busy) { st.fadeRounds++; await sleep(roundGapMs); continue; }
                    if (st.fadeRounds) { trace('fadeDone', { rounds: st.fadeRounds, fadeMs: st.lastFadeMs }); st.lastFadeRounds = st.fadeRounds; st.fadeRounds = 0; }
                    if (!wrote) await idle();
                } catch (e) {
                    fails++;
                    st.reason = String((e && e.message) || e);
                    trace('fail', { reason: st.reason, inARow: fails, stop: fails >= MAX_FAILS });
                    log.warn('ambient: ' + st.reason + ' (' + fails + '. Fehlschlag in Folge)');
                    if (fails >= MAX_FAILS) { st.state = 'fehler'; stopped = true; break; }
                    await sleep(500 * fails);
                }
            }
        } finally { running = false; }
    }

    function renew() {
        if (renewTimer || !clock.setInterval) return;
        renewTimer = clock.setInterval(() => {
            if (handedBack || !fade.target()) return;
            Object.keys(sent).forEach((k) => { delete sent[k]; });     // all again: the hold runs out after 254 s
            renewing = true;
            trace('renew', {});
            poke();
        }, RENEW_MS);
        if (renewTimer && renewTimer.unref) renewTimer.unref();
    }

    return {
        /** fade to frame { upper, lower } over opts.ms at opts.bright (0..100); null: the car's own colour */
        show(frame, opts) {
            opts = opts || {};
            if (!frame) { this.release(); return; }
            const now = clock.now();
            const b = opts.bright != null ? Math.max(5, Math.min(100, Math.round(opts.bright))) : bright;
            if (b !== bright) bright = b;
            // after a hand back the modules show the car's colour: the first frame is set, not faded from ours
            const from = fade.at(now);
            fade.set(frame, now, handedBack ? 0 : (opts.ms || 0));
            trace('show', { upper: frame.upper, lower: frame.lower, from: handedBack ? 'Werkfarbe' : from, fadeMs: handedBack ? 0 : (opts.ms || 0), bright: b });
            if (handedBack) { Object.keys(sent).forEach((k) => { delete sent[k]; }); handedBack = false; }
            if (fade.busy(now)) st.lastFadeMs = opts.ms || 0;
            if (stopped && st.state === 'fehler' && opts.retry) { stopped = false; fails = 0; st.state = 'bereit'; }
            renew();
            poke();
        },
        /** every module back to the car's own colour (setting off, car left, app ends) */
        release() {
            const was = handedBack;
            handedBack = true;
            fade.clear();
            Object.keys(sent).forEach((k) => { delete sent[k]; });
            if (renewTimer) { clock.clearInterval(renewTimer); renewTimer = null; }
            if (was || !mods || !diag) { st.state = st.state === 'fehler' ? 'fehler' : 'bereit'; return Promise.resolve(); }
            st.state = 'zurückgegeben';
            trace('release', { modules: mods.length });
            const list = mods.slice();
            const next = (i) => (i >= list.length ? Promise.resolve() : req(0x2E, frameRelease(list[i])).catch(() => null).then(() => next(i + 1)));
            log.info('ambient: Module an die Werkfarbe zurückgegeben');
            return next(0);
        },
        stop() { const p = this.release(); stopped = true; poke(); return p; },
        nad0Ok: () => nad0,
        stats: () => Object.assign({}, st, { busy: diag && diag.busy || 0, fading: fade.busy(clock.now()), target: fade.target(), bright: bright, handedBack: handedBack,
            modules: mods ? mods.map((m) => ({ name: m.name, zone: m.zone })) : [] }),
        setDiag(d) { diag = d; },
        hasDiag: () => !!diag,
        _fade: fade,
    };
}

module.exports = {
    BDC, SGBD_G05, HOLD_S, RENEW_MS, BUSES, LINE_ORDER,
    zoneOf, nameOf, sgbdOf, parseModules, order, frameWrite, frameAll, frameRelease, plan, createFade, createWriter,
};
