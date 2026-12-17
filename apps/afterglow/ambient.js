'use strict';
/**
 * ambient.js - "Ambient light by the cover" (setting "ambient", off by default): the song's cover colours on the
 * car's ambient lighting, faded along with the cover at a song change (ambient_color.js picks, ambient_bdc.js writes).
 *
 * When it writes: the setting is on, someone is in the car (VehicleCondition; not heard yet counts as in), and a
 * song with a decoded cover plays - also while another screen shows (the cover is decoded for the player anyway).
 * When it hands the modules back to the car's own colour: the setting goes off, the car is left (parked or locked:
 * so nothing keeps the car awake), or nothing has played for NOTHING_MS. A song without a cover keeps the colour.
 * When the app ends the last colour stays up to 254 s (the BDC's hold), then the car takes over by itself.
 *
 * Night: Afterglow's night mode is not applied here - at night the light keeps the same bright colours.
 *
 * Only one app may drive the ambient light: with gs_ambient's "BDC-Licht" on as well, both would overwrite each other.
 *
 * createAmbient(o): o = { settings (get), media (state()), coverFor(m) -> entry or null (asks for its decode),
 *   paletteOf(entry), writer (ambient_bdc createWriter), log, clock }
 *   .tick()               look at the song and the settings (main.js calls it a few times a second)
 *   .vehicle(v)           a VehicleCondition value
 *   .rows()               the diagnosis page's rows
 */
const AC = require('./ambient_color');

/*
 * The change at a new song. A write takes ~200 ms on the MGU and the LEDs do not fade by themselves
 * (KB signals/AMBIENT_SIGNALS.md): 12 modules on the G23 are ~2.4 s for one round. So "fast" is
 *   two colours: a wave - every module once, straight to its new colour, the dash from the middle out, the doors,
 *                then the footwell (~2.4 s in all on the G23; intermediate steps would only make it slower)
 *   one colour:  a real fade over 2.5 s, one write per bus (NAD 0) a step: ~6 steps over the whole cabin at once
 * "medium" and "soft" fade over 6 or 12 s, each module at the colour of the moment its write goes out.
 */
const FADE_MS = { fast: { two: 0, one: 2500 }, medium: { two: 6000, one: 6000 }, soft: { two: 12000, one: 12000 } };
const fadeMs = (speed, frame) => { const f = FADE_MS[speed] || FADE_MS.fast; return String(frame.upper) === String(frame.lower) ? f.one : f.two; };
const NOTHING_MS = 30000;

/* VehicleCondition (as gs_ambient comfort.js): in the car 5 WOHNEN, 7 PRUEFEN, 8 FAHRBEREITSCHAFT_HERSTELLEN,
   10 FAHREN, 12 FAHRBEREITSCHAFT_BEENDEN; parked or standby 1, 2, 3 */
const IN_CAR = [5, 7, 8, 10, 12];
const KNOWN = [1, 2, 3, 5, 7, 8, 10, 12];
const CONDITIONS = { PARKEN_BN_NIO: 1, PARKEN_BN_IO: 2, STANDFUNKTIONEN_KUNDE_NICHT_IM_FZG: 3, WOHNEN: 5,
    PRUEFEN_ANALYSE_DIAGNOSE: 7, FAHRBEREITSCHAFT_HERSTELLEN: 8, FAHREN: 10, FAHRBEREITSCHAFT_BEENDEN: 12 };

/** a VehicleCondition value -> its number, or null */
function condCode(v) {
    if (typeof Buffer !== 'undefined' && Buffer.isBuffer(v)) v = Array.prototype.slice.call(v);
    if (typeof v === 'number' && isFinite(v)) return v;
    if (Array.isArray(v)) return v.length > 5 && KNOWN.indexOf(v[5]) >= 0 ? v[5] : null;
    if (typeof v === 'string') {
        if (String(parseInt(v, 10)) === v) return parseInt(v, 10);
        const s = v.toUpperCase();
        if (CONDITIONS[s]) return CONDITIONS[s];
        if (s.indexOf('STAND') >= 0 || s.indexOf('PARK') >= 0) return 1;
        if (s.indexOf('WOHN') >= 0) return 5;
        if (s.indexOf('FAHRBEREIT') >= 0) return 8;
        if (s.indexOf('FAHR') >= 0) return 10;
        return null;
    }
    if (v && typeof v === 'object') {
        const keys = ['conditionVehicle', 'statusConditionVehicle', 'value', 'state', 'VehicleCondition'];
        for (let i = 0; i < keys.length; i++) {
            if (v[keys[i]] !== undefined && v[keys[i]] !== v) { const n = condCode(v[keys[i]]); if (n !== null) return n; }
        }
    }
    return null;
}
const inCar = (code) => code === null || code === undefined || IN_CAR.indexOf(code) >= 0;

/* At a song change the car shows a grey stand-in cover until the new one has come (car test 2026-12-17: 1-3 s, the
   same grey picture each time). The light must go straight from one cover's colour to the next: a cover without
   colour that comes while a colour is shown waits GREY_HOLD_MS; a coloured cover within that time wins, and the grey
   one counts as the stand-in from then on (never shown). Only a grey cover that stays is a real black-and-white one. */
const GREY_HOLD_MS = 6000;

const hexRgb = (c) => (c ? '#' + c.map((v) => (v & 255).toString(16).padStart(2, '0')).join('').toUpperCase() : '-');

function createAmbient(o) {
    const log = o.log || { info() {}, warn() {} };
    const clock = o.clock || { now: Date.now };
    const trace = o.trace || function () {};
    const S = (k, d) => { const v = o.settings.get(k); return v === undefined || v === null || v === '' ? d : v; };
    let cond = null, key = null, last = null, why = 'aus', on = false, lastPlayAt = clock.now(), picked = null;
    let greyHold = null, shownId = null;                 // { id, since }: a grey cover waiting to prove it is real
    const standIns = {};                                  // cover id -> true: the grey stand-in of the car

    const opts = () => ({ zones: S('ambientZones', 'one'), grey: S('ambientGrey', 'white'),
        speed: S('ambientFade', 'medium'), bright: Number(S('ambientBright', 100)) || 100 });

    function off(reason) {
        why = reason;
        if (!on) return;
        on = false; key = null;
        trace('off', { reason: reason });
        o.writer.release();
        log.info('ambient: aus (' + reason + ')');
    }

    let whyLogged = null;
    function tick() {
        step();
        if (why !== whyLogged) { whyLogged = why; trace('state', { why: why, on: on, cond: cond, setting: S('ambient', 'off') }); }
    }

    function step() {
        const now = clock.now();
        if (S('ambient', 'off') !== 'bdc') return off('Einstellung aus');
        if (!inCar(cond)) return off('Auto verlassen (' + cond + ')');
        const m = o.media.state() || {};
        if (m.hasTrack) lastPlayAt = now;
        else if (now - lastPlayAt > NOTHING_MS) return off('keine Musik');
        if (!m.hasTrack || !m.coverId) { why = on ? 'aktiv (Lied ohne Cover: Farbe bleibt)' : 'wartet auf ein Cover'; return; }
        const e = o.coverFor(m);
        if (!e) { why = on ? 'aktiv (Cover wird gelesen)' : 'wartet auf ein Cover'; return; }
        const p = opts();
        const k = e.id + '|' + p.zones + '|' + p.grey + '|' + p.bright;
        if (k === key) return;
        const first = !on;
        const pal = o.paletteOf(e);
        const next = AC.pick(pal, { zones: p.zones, grey: p.grey, last: last });
        if (next.grey && on && e.id !== shownId) {        // (a new cover - a setting changed on the shown one: at once)
            if (standIns[e.id]) {
                if (!greyHold || greyHold.id !== e.id) { greyHold = { id: e.id, since: now }; trace('standIn', { cover: String(e.id).slice(0, 24), known: true }); }
                why = 'aktiv (Platzhalter-Cover: Farbe bleibt)';
                return;
            }
            if (!greyHold || greyHold.id !== e.id) { greyHold = { id: e.id, since: now }; trace('greyWait', { cover: String(e.id).slice(0, 24), palette: pal, waitMs: GREY_HOLD_MS }); }
            if (now - greyHold.since < GREY_HOLD_MS) { why = 'aktiv (Cover ohne Farbe: wartet, ob das richtige noch kommt)'; return; }
        } else if (greyHold && !next.grey) {
            if (!standIns[greyHold.id]) {
                standIns[greyHold.id] = true;
                trace('standIn', { cover: String(greyHold.id).slice(0, 24), replacedAfterMs: now - greyHold.since });
                log.info('ambient: graues Platzhalter-Cover erkannt, wird übersprungen');
            }
        }
        greyHold = null;
        key = k;                                          // (not while a grey cover waits: it is looked at again)
        shownId = e.id;
        picked = next;
        trace('pick', { cover: String(e.id).slice(0, 24), palette: pal, zones: p.zones, grey: p.grey, speed: p.speed, bright: p.bright,
            upper: picked.upper, lower: picked.lower, noColour: picked.grey, first: first, cond: cond });
        if (!picked.upper) { on = true; why = 'Werkfarbe (Cover ohne Farbe)'; o.writer.show(null); return; }
        last = { upper: picked.upper, lower: picked.lower };
        on = true;
        why = picked.grey ? 'aktiv (Cover ohne Farbe: ' + ({ white: 'Weiß', keep: 'Farbe behalten' }[p.grey] || p.grey) + ')' : 'aktiv';
        const ms = first ? 0 : fadeMs(p.speed, last);
        o.writer.show(last, { ms: ms, bright: p.bright, retry: true });
        log.info('ambient: Linien ' + hexRgb(last.upper) + ', unten ' + hexRgb(last.lower) + (picked.grey ? ' (Cover ohne Farbe)' : '')
            + (first ? '' : ', Übergang ' + (ms ? ms + ' ms' : 'Welle')));
    }

    // The car sends its condition about 10 times a second (car test 2026-12-17): only a change goes to the log,
    // with the status name and how many messages came since the last entry.
    let vSeen = 0, vLast = null;
    function vehicle(v) {
        const n = condCode(v);
        vSeen++;
        const name = v && typeof v === 'object' && typeof v.statusConditionVehicle === 'string' ? v.statusConditionVehicle : null;
        const sig = n + '/' + name;
        if (sig !== vLast) {
            let raw;
            if (vLast === null) { try { raw = JSON.stringify(v); } catch (e) { raw = String(v); } }
            trace('vehicle', { code: n, status: name, inCar: inCar(n), messages: vSeen, raw: raw && raw.length > 600 ? raw.slice(0, 600) + '…' : raw });
            vLast = sig; vSeen = 0;
        }
        if (n === null || n === cond) return;
        cond = n;
        log.info('ambient: Fahrzeugzustand ' + n + (inCar(n) ? ' (im Auto)' : ' (verlassen)'));
        tick();
    }

    function rows() {
        const s = o.writer.stats();
        const fr = s.target;
        return [
            ['Ambiente', S('ambient', 'off') === 'bdc' ? 'an' : 'aus (Einstellung)'],
            ['Stand', why + (s.state === 'fehler' ? ' - Fehler: ' + s.reason : '')],
            ['Schreiber', s.state + (s.reason && s.state !== 'fehler' ? ' (zuletzt: ' + s.reason + ')' : '') + (s.sgbd ? ', BDC ' + s.sgbd : '')],
            ['Fahrzeugzustand', cond === null ? 'nicht gehört (zählt als im Auto)' : String(cond) + (inCar(cond) ? ' im Auto' : ' verlassen')],
            ['Linien', fr ? hexRgb(fr.upper) : '-'],
            ['Fußraum, Ablagen', fr ? hexRgb(fr.lower) : '-'],
            ['Zonen / Übergang', S('ambientZones', 'one') + ' / ' + S('ambientFade', 'medium') + ', Helligkeit ' + s.bright + ' %'],
            ['Eine Farbe per NAD 0', s.nad0],
            ['Module', s.modules.length ? s.modules.filter((x) => x.zone === 'upper').length + ' Linien, ' + s.modules.filter((x) => x.zone === 'lower').length + ' unten' : 'noch nicht gelesen'],
            ['Runden', s.rounds + ' (' + s.writes + ' Schreibvorgänge), letzte ' + s.lastRoundMs + ' ms, je Modul ' + s.lastWriteMs + ' ms'],
            ['Protokoll', trace.file ? trace.file + ' (' + trace.count() + ' Einträge' + (trace.error && trace.error() ? ', Fehler ' + trace.error() : '') + ')' : 'kein Datenordner (' + (trace.count ? trace.count() : 0) + ' Einträge gezählt)'],
            ['TASU belegt', String(s.busy || 0) + '× „transport busy“ seit dem Start'],
            ['Letzter Übergang', s.lastFadeRounds ? s.lastFadeRounds + ' Runden in ' + s.lastFadeMs + ' ms' : (s.fading ? 'läuft' : '-')],
        ];
    }

    return { tick, vehicle, rows, release: () => o.writer.release(), stop: () => o.writer.stop(), state: () => ({ on, why, cond, last }) };
}

module.exports = { createAmbient, condCode, inCar, FADE_MS, fadeMs, NOTHING_MS, GREY_HOLD_MS, hexRgb };
