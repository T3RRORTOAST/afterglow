'use strict';
// main.js wired against a fake kit runtime (ctx): demo source, full-screen page, controller, diag.
const fs = require('fs');
const path = require('path');
const Module = require('module');
const { test, assert, APP, KIT, kit, writePreview } = require('./h');

const { Recorder, imageById } = kit('record');
// what a frame says: also the text of recorders appended to it (the GPU path draws into its own recorder)
const protoText = Recorder.prototype.text, protoReset = Recorder.prototype.reset;
Recorder.prototype.text = function (str) { (this._said || (this._said = [])).push(String(str)); return protoText.apply(this, arguments); };
Recorder.prototype.reset = function () { this._said = []; return protoReset.apply(this, arguments); };
const { Canvas } = kit('canvas');

let impl = null;
const mguFile = path.join(KIT, 'mgu.js');
const fake = new Module(mguFile);
fake.filename = mguFile; fake.loaded = true;
fake.exports = { run: (i) => { impl = i; } };
const savedMgu = require.cache[mguFile];
require.cache[mguFile] = fake;
const main = require(path.join(APP, 'main.js'));
if (savedMgu) require.cache[mguFile] = savedMgu; else delete require.cache[mguFile];

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** how often the diagnosis was opened / closed (it is drawn in the player's screen: no HMI screen opens) */
const opens = (st) => st.logs.filter((l) => l === 'diagnosis: open').length;
const closes = (st) => st.logs.filter((l) => l === 'diagnosis: closed').length;
const DEMO_WORDS = /Nachtfahrt|Glasbl|Ölspur|Ännchen|Midnight Ferry|Harbor|Lichter der Stadt|Grauzone|Sea Level/;

function fakeCtx(opts) {
    const o = Object.assign({ full: true, demo: 'on', idle: true }, opts || {});
    const st = { images: [], logs: [], opened: [], closed: [], grabs: [], loops: {}, ccuFn: null, ccuOpts: null, tapFn: null, clicks: {} };
    st.o = o;                                           // (a test may change a setting: settings.get reads it live)
    const log = {
        info: (s) => st.logs.push(String(s)), warn: (s) => st.logs.push(String(s)),
        error: (a, b) => st.logs.push(String(a) + ' ' + String(b && b.stack || b || '')),
    };
    const place = o.full ? Object.assign({ full: true, w: 1920, h: 720, scale: 1, ox: 0, oy: 0 }, o.place || {}) : null;
    st.ctx = {
        ui: {
            image: (name, cv) => { st.images.push(name); st.last = cv; return Promise.resolve(); },
            onClick: (n, fn) => { st.clicks[n] = fn; }, open: (n) => st.opened.push(n), close: (n) => { st.closed.push(n); return Promise.resolve(); },
            isVisible: (n) => n === 'PLAYER', hasFocus: () => true, onFocus: () => {},
        },
        settings: { get: (k) => ({ demo: o.demo, idle: o.idle, idleAfter: o.idleAfter, side: o.side, design: o.design, language: o.language, glow: o.glow, glowFps: o.glowFps, ink: o.ink, showButtons: o.showButtons, showTime: o.showTime, tourSeen: !o.tour, tourOemSeen: o.tourOem != null ? !o.tourOem : !o.tour, nightMode: o.nightMode, nightStrength: o.nightStrength, ambient: o.ambient, ambientZones: o.ambientZones, view: o.view })[k], set: (k, v) => { (st.sets = st.sets || []).push([k, v]); }, onChange: (fn) => { (st.changeFns = st.changeFns || []).push(fn); }, schema: [] },
        log,
        spec: JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8')),
        display: { active: () => !!o.full, place, own: () => !!o.full, gpu: o.gpu || null, setTopFree: (px) => { st.topFree = px; } },
        onTap: (fn) => { st.tapFn = fn; },
        onTouch: (fn) => { st.touchFn = fn; },
        onTab: (fn) => { st.tabFn = fn; },
        signals: o.signals || { hasNative: () => false, watch: () => Promise.resolve({ error: 'someip native module not available' }) },
        controller: { grab: (on) => st.grabs.push(on), onInput: (fn, opts) => { st.ccuFn = fn; st.ccuOpts = opts; } },
        canvas: (w, h) => {
            const r = new Recorder(w, h); r.place = place; r.said = [];
            const t = r.text.bind(r); r.text = function (str) { r.said.push(String(str)); return t.apply(null, arguments); };
            const ap = r.append.bind(r); r.append = function (o) { if (o && o._said) r.said.push.apply(r.said, o._said); return ap(o); };
            return r;
        },
        loop: (name, fps, fn) => { st.loops[name] = fn; return { kick: () => {}, stop: () => {} }; },
    };
    return st;
}

/** run fn with setInterval handles collected, so the test can stop main's timers afterwards */
async function withTimers(fn) {
    const real = global.setInterval, handles = [];
    global.setInterval = function () { const h = real.apply(this, arguments); handles.push(h); return h; };
    try { return await fn(); } finally { global.setInterval = real; handles.forEach((h) => clearInterval(h)); }
}

test('main: ccuEvent erkennt Drehen, Drücken, langes Drücken, Kippen', () => {
    const last = {};
    assert.ok(!main.ccuEvent({ frontRotaryEncoderPushButton: 15, frontRotaryEncoderDeflection: 15 }, last).valid);
    let e = main.ccuEvent({ frontRotaryEncoderOperation: 100, frontRotaryEncoderPushButton: 0, frontRotaryEncoderDeflection: 0 }, last);
    assert.ok(e.valid && !e.turn && !e.press && e.first);
    e = main.ccuEvent({ frontRotaryEncoderOperation: 102, frontRotaryEncoderPushButton: 'DREHGEBER_KURZ_GEDRUECKT', frontRotaryEncoderDeflection: 0 }, last);
    assert.strictEqual(e.turn, 2); assert.ok(e.press && !e.long && !e.first);
    e = main.ccuEvent({ frontRotaryEncoderOperation: 102, frontRotaryEncoderPushButton: 2, frontRotaryEncoderDeflection: 0 }, last);
    assert.ok(e.long && !e.press);
    e = main.ccuEvent({ frontRotaryEncoderOperation: 65535, frontRotaryEncoderPushButton: 0, frontRotaryEncoderDeflection: 4 }, last);
    assert.ok(e.tilt); assert.strictEqual(e.turn, 0);
    assert.strictEqual(main.headFormat('ffd8ffe0'), 'JPEG'); assert.strictEqual(main.headFormat('89504e47'), 'PNG');
});

test('main: Demo, Vollbild und Diagnose zusammen (GPU-Vollbild)', () => withTimers(async () => {
    const st = fakeCtx({ full: true });
    await impl.start(st.ctx);
    await wait(1600);                                   // demo covers arrive, decode, scenes build
    for (let i = 0; i < 6; i++) { await st.loops.PLAYER(); await wait(60); }
    assert.ok(st.images.indexOf('PLAYER_GFX') >= 0);
    assert.ok(imageById.has(7102) && imageById.has(7103), 'player scenes');
    assert.strictEqual(imageById.get(7102).w, 1920);
    assert.ok(!imageById.has(7101), 'no home-screen tile any more');
    // controller: held while full screen; a long press while awake opens the diagnosis - in this screen
    await wait(250);
    assert.deepStrictEqual(st.grabs.slice(-1), [true]);
    const c = (pb, op, df) => st.ccuFn({ frontRotaryEncoderOperation: op || 10, frontRotaryEncoderPushButton: pb, frontRotaryEncoderDeflection: df || 0 });
    c(0); c(2);
    assert.strictEqual(opens(st), 1);
    assert.deepStrictEqual(st.opened, [], 'no HMI screen of its own');
    c(0);                                                  // the long press's release presses nothing
    let cv = await st.loops.PLAYER().then(() => st.last);
    assert.ok(st.images.every((n) => n === 'PLAYER_GFX'));
    assert.ok(cv.said.indexOf('Diagnose · Quelle') >= 0, cv.said.join('|'));
    assert.deepStrictEqual(cv.targets.map((t) => t.key).sort(), ['diag_close', 'diag_next', 'diag_prev']);
    // its buttons by tap: next, previous (round)
    cv.targets.find((t) => t.key === 'diag_next').run();
    cv = await st.loops.PLAYER().then(() => st.last);
    assert.ok(cv.said.indexOf('Diagnose · Cover') >= 0);
    assert.ok(cv.said.some((x) => /Seite 2\/5/.test(x)));
    cv.targets.find((t) => t.key === 'diag_prev').run(); cv.targets.find((t) => t.key === 'diag_prev').run();
    cv = await st.loops.PLAYER().then(() => st.last);
    assert.ok(cv.said.indexOf('Diagnose · Ambiente') >= 0);
    // the controller: the first turn brings the ring up (on "next"), a press presses it, turned right: close
    c(0, 11); c(1, 11); c(0, 11);
    cv = await st.loops.PLAYER().then(() => st.last);
    assert.ok(cv.said.indexOf('Diagnose · Quelle') >= 0, cv.said.join('|'));
    c(0, 12); c(1, 12); c(0, 12);
    assert.strictEqual(closes(st), 1);
    cv = await st.loops.PLAYER().then(() => st.last);
    assert.ok(!cv.said.some((x) => /^Diagnose/.test(x)), 'the player again');
    // a short press does not open it, a press held 1 s does (the emulator has no long-press state)
    c(1, 12); c(0, 12);
    assert.strictEqual(opens(st), 1);
    c(1, 12);
    await wait(1050);
    c(0, 12);
    assert.strictEqual(opens(st), 2);
    // pushed left: closes the diagnosis (not the app); the HMI's button opens and closes it too
    c(0, 12, 10);
    assert.strictEqual(closes(st), 2);
    assert.deepStrictEqual(st.closed, []);
    st.clicks.BTN_DIAG(); assert.strictEqual(opens(st), 3);
    st.clicks.BTN_DIAG(); assert.strictEqual(closes(st), 3);
    // nothing about the songs in the log
    const bad = st.logs.filter((l) => DEMO_WORDS.test(l));
    assert.deepStrictEqual(bad, []);
    assert.ok(!st.logs.some((l) => /Error|TypeError|ReferenceError/.test(l)), st.logs.filter((l) => /Error/.test(l)).join('\n'));
}));

test('main: Software-Weg ohne Ruhemodus, Diagnose-Knopf', () => withTimers(async () => {
    const st = fakeCtx({ full: false });
    await impl.start(st.ctx);
    await wait(800);
    for (let i = 0; i < 3; i++) { await st.loops.PLAYER(); await wait(60); }
    assert.ok(st.images.indexOf('PLAYER_GFX') >= 0);
    assert.ok(st.grabs.indexOf(true) < 0, 'no grab without the renderer');
    const shot = new Canvas(1600, 520); require(path.join(KIT, 'record')).play(st.last.words(), shot); writePreview('main-player-sw', shot);
    st.clicks.BTN_DIAG();
    assert.strictEqual(opens(st), 1);
    await st.loops.PLAYER();
    assert.ok(st.last.said.indexOf('Diagnose · Quelle') >= 0, st.last.said.join('|'));
    const shot2 = new Canvas(1600, 520); require(path.join(KIT, 'record')).play(st.last.words(), shot2); writePreview('main-diag-sw', shot2);
    assert.ok(!st.logs.some((l) => /Error/.test(l)), st.logs.filter((l) => /Error/.test(l)).join('\n'));
}));

/* ---------- interaction (full screen on the renderer, the kit runs the screen) ---------- */

/** Date.now moved on by `by` ms (the idle mode needs 8 s without input) */
function clockShift() {
    const real = Date.now;
    let off = 0;
    Date.now = () => real() + off;
    return { by: (ms) => { off += ms; }, restore: () => { Date.now = real; } };
}
const ccu = (st, knob, pb, df) => st.ccuFn({ frontRotaryEncoderOperation: knob, frontRotaryEncoderPushButton: pb || 0, frontRotaryEncoderDeflection: df || 0 });
async function frame(st) { await st.loops.PLAYER(); return st.last; }
const target = (cv, key) => cv.targets.find((t) => t.key === key);
const controls = (st) => st.logs.filter((l) => /^control: /.test(l));
const { pack } = kit('record');
/** the frame draws something in colour c (the press highlight, the controller's ring: colours used for nothing else) */
const uses = (cv, c) => Array.prototype.indexOf.call(cv.words(), pack(c)) >= 0;
const PRESS = [255, 255, 255, 72], PRESS_PLAY = [255, 255, 255, 90], RING = [255, 255, 255, 235];
const SONG_TITLES = require(path.join(APP, 'demo.js')).SONGS.map((x) => x.title);
/** the demo title the page shows now */
async function shownTitle(st) {
    const cv = await frame(st);
    return cv.said.find((x) => SONG_TITLES.indexOf(x) >= 0) || null;
}
/** the position the page shows now, in % of the song (from its times: "m:ss" and "m:ss" or "-m:ss") */
async function shownPct(st) {
    const cv = await frame(st);
    const sec = (x) => { const q = /^-?(\d+):(\d\d)$/.exec(x); return q ? Number(q[1]) * 60 + Number(q[2]) : null; };
    const ts = cv.said.filter((x) => sec(x) !== null);
    if (ts.length < 2) return null;
    const el = sec(ts[0]), right = sec(ts[1]), tot = ts[1][0] === '-' ? el + right : right;
    return tot ? Math.round(el / tot * 100) : null;
}

test('main: Tipp auf die Knöpfe steuert die Demo, Ziele in logischen px, Hervorhebung', () => withTimers(async () => {
    const st = fakeCtx({ full: true, place: { scale: 1.165, ox: 70, oy: -38 } });
    await impl.start(st.ctx);
    await wait(250);                                    // sync: grabbed
    assert.strictEqual(st.ctx.spec.screens[0].controller, 'app', 'the controller also where the kit runs the screen');
    assert.strictEqual(st.ctx.spec.screens[0].pixmaps, true, 'pixel images over mgu-render/1');
    let cv = await frame(st);
    assert.deepStrictEqual(cv.targets.map((t) => t.key).sort(), ['diag', 'next', 'play', 'prev', 'settings']);
    // targets: the page's logical px; in screen px (x * scale + ox) they are the drawn buttons, >= 88 px
    const L = require(path.join(APP, 'player.js')).layout(1920, 720, false);
    const nx = target(cv, 'next');
    assert.ok(Math.abs(nx.x * 1.165 + 70 - (L.buttons.next - L.buttons.r)) < 0.01, JSON.stringify(nx));
    assert.ok(Math.abs((nx.y + nx.h / 2) * 1.165 - 38 - L.buttons.y) < 0.01);
    assert.ok(nx.w * 1.165 >= 88 && nx.h * 1.165 >= 88, 'hit area');
    const log0 = st.logs.length;
    assert.ok(!uses(cv, PRESS) && !uses(cv, RING));
    nx.run();
    assert.deepStrictEqual(controls(st), ['control: next (demo)']);
    cv = await frame(st);
    assert.ok(uses(cv, PRESS), 'the pressed button lights up');
    assert.ok(!uses(cv, RING), 'a finger: no controller ring');
    await wait(200);
    cv = await frame(st);
    assert.ok(!uses(cv, PRESS), 'for about 150 ms');
    target(cv, 'play').run();
    cv = await frame(st);
    assert.ok(uses(cv, PRESS_PLAY), 'the play button lights up');
    target(cv, 'play').run();
    target(cv, 'prev').run();
    assert.deepStrictEqual(controls(st), ['control: next (demo)', 'control: play (demo)', 'control: play (demo)', 'control: prev (demo)']);
    target(cv, 'diag').run();
    assert.strictEqual(opens(st), 1);
    cv = await frame(st);
    assert.ok(cv.said.indexOf('Diagnose · Quelle') >= 0);
    assert.ok(st.logs.slice(log0).every((l) => !DEMO_WORDS.test(l)), 'no titles in the log');
}));

test('main: Demo-Steuerung - next/prev wechseln das Lied, play hält an', () => withTimers(async () => {
    const st = fakeCtx({ full: true });
    await impl.start(st.ctx);
    await wait(250);
    const cv = await frame(st);
    const titles = [await shownTitle(st)];
    target(cv, 'next').run(); titles.push(await shownTitle(st));
    target(cv, 'next').run(); titles.push(await shownTitle(st));
    target(cv, 'prev').run(); titles.push(await shownTitle(st));
    target(cv, 'prev').run(); target(cv, 'prev').run(); titles.push(await shownTitle(st));   // wraps round
    assert.strictEqual(new Set(titles.slice(0, 3)).size, 3, titles.join(' | '));
    assert.strictEqual(titles[3], titles[1]);
    assert.strictEqual(titles[4], titles[2]);
    assert.strictEqual(controls(st).length, 5);
    // play pauses the demo, and the page shows it at once (▶: one shape in the button's colour, ❚❚: two)
    const fg = (c) => Array.prototype.filter.call(c.words(), (w) => w === pack([17, 17, 17, 255])).length;
    let c2 = await frame(st);
    assert.strictEqual(fg(c2), 2, 'playing');
    target(c2, 'play').run();
    c2 = await frame(st);
    assert.strictEqual(fg(c2), 1, 'paused');
    target(c2, 'play').run();
    await wait(1200);                                  // (the position moves again within a second)
    c2 = await frame(st);
    assert.strictEqual(fg(c2), 2, 'playing again');
}));

test('main: Ruhemodus - der erste Tipp und der erste Dreh wecken nur', () => withTimers(async () => {
    const clock = clockShift();
    try {
        const st = fakeCtx({ full: true });
        await impl.start(st.ctx);
        await wait(250);
        let cv = await frame(st);
        clock.by(10000); cv = await frame(st);            // idle
        target(cv, 'next').run();                          // wakes only
        assert.deepStrictEqual(controls(st), []);
        target(cv, 'next').run();                          // now it acts (also while it is still waking up)
        assert.deepStrictEqual(controls(st), ['control: next (demo)']);
        // a tap beside the buttons wakes too
        clock.by(10000); cv = await frame(st);
        st.tapFn(10, 10);
        target(cv, 'play').run();
        assert.deepStrictEqual(controls(st), ['control: next (demo)', 'control: play (demo)']);
        // controller: idle -> the turn only wakes (the ring comes, on play), a turn moves it, a press presses
        clock.by(10000); cv = await frame(st);
        assert.ok(!uses(cv, RING));
        ccu(st, 100); ccu(st, 101);                        // (the first event has no knob to compare: a turn), wakes only
        assert.strictEqual(controls(st).length, 2);
        await wait(450);                                    // (woken: the overlay is back)
        cv = await frame(st);
        assert.ok(uses(cv, RING), 'the ring is up');
        ccu(st, 102);                                       // play -> next
        ccu(st, 102, 1); ccu(st, 102, 0);
        assert.deepStrictEqual(controls(st).slice(2), ['control: next (demo)']);
        ccu(st, 99);                                        // three left: stops at prev
        ccu(st, 99, 1); ccu(st, 99, 0);
        assert.deepStrictEqual(controls(st).slice(3), ['control: prev (demo)']);
        // idle again: the press only wakes (its release presses nothing)
        clock.by(10000); cv = await frame(st);
        ccu(st, 99, 1); ccu(st, 99, 0);
        assert.strictEqual(controls(st).length, 4);
        ccu(st, 99, 1); ccu(st, 99, 0);
        assert.strictEqual(controls(st).length, 5);
        assert.strictEqual(opens(st), 0);
        // held 1 s: the diagnosis while still down, nothing pressed on release
        ccu(st, 99, 1);
        await wait(1100);
        assert.strictEqual(opens(st), 1);
        ccu(st, 99, 0);
        assert.strictEqual(controls(st).length, 5);
        ccu(st, 99, 0, 10);                                  // pushed left: the diagnosis closes
        assert.strictEqual(closes(st), 1);
        assert.deepStrictEqual(st.closed, []);
        ccu(st, 99, 0, 0);
        // pushed left: back
        ccu(st, 99, 0, 10);
        assert.deepStrictEqual(st.closed, ['PLAYER']);
        // pushed left while idle: wakes only
        ccu(st, 99, 0, 0);
        clock.by(10000); cv = await frame(st);
        ccu(st, 99, 0, 10);
        assert.deepStrictEqual(st.closed, ['PLAYER']);
        assert.ok(!st.logs.some((l) => /Error/.test(l)), st.logs.filter((l) => /Error/.test(l)).join('\n'));
    } finally { clock.restore(); }
}));

/** a car: watch() keeps every source's handlers; call() records the methods (players.js) */
function carSignals(answer) {
    const used = [], watched = [], h = {}, calls = [];
    const base = {
        hasNative: () => true,
        watch: (iface, inst, handlers) => {
            const k = iface.split('.').pop() + '/' + inst;
            watched.push(k); h[k] = handlers;
            return Promise.resolve({ available: true, proxy: { k } });
        },
        proxy: (iface, inst) => Promise.resolve({ k: iface.split('.').pop() + '/' + inst }),     // the audio manager (pause)
        call: (p, method, params) => { calls.push([p.k, method, params]); return Promise.resolve({ EntError: answer || 'OK' }); },
    };
    const signals = new Proxy(base, {
        get: (t, k) => { used.push(String(k)); return t[k]; },
        set: (t, k) => { used.push('SET ' + String(k)); return false; },
    });
    return { signals, used, watched, h, calls };
}
const btMeta = (title, artist) => [{ key: 'TITLE', value: { stringValue: title } }, { key: 'ARTIST', value: { stringValue: artist } }, { key: 'ITEM_ID', value: { numeric: 3 } }];

test('main: echte Quelle - HmiMediaState allein nicht steuerbar, Bluetooth (MediaPlayer) bekommt die Tasten', () => withTimers(async () => {
    const car = carSignals();
    const st = fakeCtx({ full: true, demo: 'auto', signals: car.signals });
    await impl.start(st.ctx);
    await wait(250);
    const hms = car.h['HmiMediaState/HMI_CID'];
    hms.playerMetadata({ firstLineText: 'Interpret X', firstLineType: 1, secondLineText: 'Lied Y', secondLineType: 3, threeRowText: '', uiType: 0, trackId: 5 });
    hms.trackProgress({ elapsed: 10, total: 100, hasProgress: true });
    let cv = await frame(st);
    ['prev', 'play', 'next'].forEach((k) => target(cv, k).run());
    cv = await frame(st);
    assert.ok(uses(cv, PRESS), 'press feedback drawn');
    assert.deepStrictEqual(controls(st), ['control: prev (keine steuerbare Quelle: HmiMediaState)',
        'control: play (keine steuerbare Quelle: HmiMediaState)', 'control: next (keine steuerbare Quelle: HmiMediaState)']);
    assert.deepStrictEqual(car.calls, []);
    // the phone over Bluetooth plays: its source is shown and takes the buttons
    const bt = car.h['MediaPlayer/ExternalDeviceBtA'];
    assert.ok(bt, car.watched.join(' '));
    bt.currentItemMetadata(btMeta('Lied Y', 'Interpret X'));
    bt.currentItemTime({ elapsed: 10000, total: 100000 });
    bt.playerState('PLAYER_STATE_PLAY');
    cv = await frame(st);
    target(cv, 'next').run();
    target(cv, 'play').run();                              // playing: pause
    ccu(st, 5); ccu(st, 5, 1); ccu(st, 5, 0);              // the ring comes up on play; the press presses it (shown paused now: play)
    await wait(50);
    // next: the source's button; pause / resume: the main sink muted / unmuted, as the volume knob (G23: the buttons did nothing)
    assert.deepStrictEqual(car.calls, [
        ['MediaPlayer/ExternalDeviceBtA', 'sendButtonEvent', { button: 'ITEM_NEXT', action: 'PRESS' }],
        ['MediaPlayer/ExternalDeviceBtA', 'sendButtonEvent', { button: 'ITEM_NEXT', action: 'RELEASE' }],
        ['CommandControl/1', 'setSinkMuteState', { sinkID: 1, muteState: 'MS_MUTED' }],
        ['CommandControl/1', 'setSinkMuteState', { sinkID: 1, muteState: 'MS_UNMUTED' }],
    ]);
    assert.ok(controls(st).indexOf('control: next -> ITEM_NEXT OK') >= 0, controls(st).join(' | '));
    assert.ok(controls(st).indexOf('control: play -> MUTE OK') >= 0 && controls(st).indexOf('control: play -> UNMUTE OK') >= 0, controls(st).join(' | '));
    // subscribed, a proxy for the audio manager, and the methods: nothing else, no field written
    assert.deepStrictEqual(Array.from(new Set(car.used)).sort(), ['call', 'hasNative', 'proxy', 'watch']);
    assert.ok(!st.logs.some((l) => /Lied Y|Interpret X/.test(l)), 'no titles in the log');
}));

test('main: Tasten - Fehler der Quelle wird geloggt, Pause springt zurück', () => withTimers(async () => {
    const car = carSignals('NOT_SUPPORTED');
    const st = fakeCtx({ full: true, demo: 'auto', signals: car.signals });
    await impl.start(st.ctx);
    await wait(250);
    const bt = car.h['MediaPlayer/ExternalDeviceBtA'];
    bt.currentItemMetadata(btMeta('Lied Y', 'Interpret X'));
    bt.playerState(1);
    const cv = await frame(st);
    target(cv, 'play').run();
    await wait(50);
    assert.ok(controls(st).indexOf('control: play -> MUTE NOT_SUPPORTED') >= 0, controls(st).join(' | '));
    assert.strictEqual(car.calls.length, 1);
    target(cv, 'next').run();
    await wait(50);
    assert.ok(controls(st).indexOf('control: next -> ITEM_NEXT NOT_SUPPORTED') >= 0, controls(st).join(' | '));
    assert.strictEqual(car.calls.length, 2, 'no RELEASE after a refused PRESS');
}));

test('main: Diagnose im Auto - Probe erst mit der Diagnose, nur watch, Datei ohne Titel', () => withTimers(async () => {
    const fsm = require('fs'), os = require('os');
    const car = carSignals(), watched = car.watched, used = car.used;
    const st = fakeCtx({ full: true, demo: 'auto', signals: car.signals });
    st.ctx.dataDir = fsm.mkdtempSync(path.join(os.tmpdir(), 'np-main-'));
    await impl.start(st.ctx);
    await wait(250);
    car.h['HmiMediaState/HMI_CID'].playerMetadata({ firstLineText: 'Interpret X', firstLineType: 1, secondLineText: 'Lied Y', secondLineType: 3, threeRowText: '', uiType: 0, trackId: 5 });
    const mp0 = watched.filter((w) => /^MediaPlayer\//.test(w)).sort();
    assert.deepStrictEqual(mp0, require(path.join(APP, 'players.js')).INSTANCES.map((i) => 'MediaPlayer/' + i).sort(), 'the sources players.js shows');
    assert.ok(!watched.some((w) => /^CarPlayManager/.test(w)), 'no probe before the diagnosis: ' + watched.join(' '));
    st.clicks.BTN_DIAG();
    let cv = await frame(st);
    cv.targets.find((t) => t.key === 'diag_next').run(); cv.targets.find((t) => t.key === 'diag_next').run();   // page 3: Schnittstellen
    await frame(st);
    await wait(300);
    assert.ok(watched.some((w) => /^CarPlayManager\//.test(w)), watched.join(' '));
    assert.deepStrictEqual(watched.filter((w) => /^MediaPlayer\//.test(w)).sort(), mp0, 'the probe takes them from players.js, no second subscription');
    car.h['MediaPlayer/ExternalDeviceBtA'].playerState(1);                     // fed into the probe
    cv = await frame(st);
    assert.ok(st.last.said.indexOf('Diagnose · Schnittstellen') >= 0);
    await wait(300);
    cv.targets.find((t) => t.key === 'diag_prev').run(); cv.targets.find((t) => t.key === 'diag_next').run();
    await frame(st);                                             // (a page turned: the file is written again)
    assert.ok(st.last.said.indexOf('Quellen') >= 0, st.last.said.join('|'));
    await wait(300);                                             // the report file written when the diagnosis opened
    const txt = fsm.readFileSync(path.join(st.ctx.dataDir, 'diagnose.txt'), 'utf8');
    const json = fsm.readFileSync(path.join(st.ctx.dataDir, 'diagnose.json'), 'utf8');
    assert.ok(/== 3\/5 Schnittstellen ==/.test(txt), txt);
    assert.ok(!/Lied Y|Interpret X/.test(txt + json), 'no titles in the report file');
    assert.ok(JSON.parse(json).probe, 'probe brief in the json');
    assert.ok(JSON.parse(json).probe.status.some((r) => r.instance === 'ExternalDeviceBtA' && r.updates > 0), 'fed MediaPlayer values reach the probe');
    assert.deepStrictEqual(used.filter((k) => k !== 'hasNative' && k !== 'watch' && k !== 'proxy'), []);
    assert.ok(!st.logs.some((l) => /Lied Y|Interpret X/.test(l)), 'no titles in the log');
}));

test('main: Software-Weg - Controller drückt keine Knöpfe', () => withTimers(async () => {
    const st = fakeCtx({ full: false });
    await impl.start(st.ctx);
    await wait(250);
    await st.loops.PLAYER();
    ccu(st, 1); ccu(st, 2); ccu(st, 2, 1); ccu(st, 2, 0);
    assert.deepStrictEqual(controls(st), []);
    assert.deepStrictEqual(st.closed, []);
}));

test('main: Controller doppelt (Renderer und SOME/IP-Kopie) zählt einmal', () => withTimers(async () => {
    const clock = clockShift();
    try {
        for (const gate of [true, false]) {
            let sig = null;
            const signals = {
                hasNative: () => false,
                watch: (iface, inst, h) => { if (/FrontCCU/.test(iface)) sig = h.statusRotaryEncoderState; return Promise.resolve({ available: true }); },
            };
            const st = fakeCtx({ full: true, signals, gpu: { info: { controller: gate } } });
            await impl.start(st.ctx);
            await wait(250);
            const both = (knob, pb, df) => {       // the car's copy first (the worse order), then the renderer's
                const v = { frontRotaryEncoderOperation: knob, frontRotaryEncoderPushButton: pb || 0, frontRotaryEncoderDeflection: df || 0 };
                sig(v); st.ccuFn(v);
            };
            await frame(st);
            clock.by(10000); await frame(st);       // idle
            both(10); both(10, 1); both(10, 0);     // wakes (the ring comes up); the press is part of waking or presses play
            const n = controls(st).length;
            await wait(350);
            both(11);                                // play -> next
            both(11, 1); both(11, 0);
            assert.deepStrictEqual(controls(st).slice(n), ['control: next (demo)'], 'gate ' + gate);
            both(11, 0, 10);                         // back, once
            assert.deepStrictEqual(st.closed, ['PLAYER'], 'gate ' + gate);
        }
    } finally { clock.restore(); }
}));

test('main: Zeitleiste ziehen spult in der Demo, Knopf folgt dem Finger', () => withTimers(async () => {
    const PL = { scale: 1.165, ox: 70, oy: -38 };
    const st = fakeCtx({ full: true, place: PL });
    await impl.start(st.ctx);
    await wait(250);
    await frame(st);
    const L = require(path.join(APP, 'player.js')).layout(1920, 720, false);
    // screen px -> the page's logical px (what the kit hands to onTouch)
    const at = (f, dy) => [(L.bar.x + f * L.bar.w - PL.ox) / PL.scale, (L.bar.y + L.bar.h / 2 + (dy || 0) - PL.oy) / PL.scale];
    assert.strictEqual(typeof st.touchFn, 'function');
    // not on the bar: not taken (the kit's taps and targets as before)
    assert.strictEqual(st.touchFn(1, 100, 100), false);
    // on the bar (a finger's grip: 30 px below the thin line still counts)
    let p = at(0.5, 30);
    assert.strictEqual(st.touchFn(1, p[0], p[1]), true);
    p = at(0.1, 200);                                   // dragged: sideways counts, off the bar vertically too
    assert.strictEqual(st.touchFn(2, p[0], p[1]), true);
    let cv = await frame(st);
    assert.ok(cv instanceof Object);
    p = at(0.1, 200);
    assert.strictEqual(st.touchFn(3, p[0], p[1]), true);
    assert.deepStrictEqual(controls(st), ['control: seek (demo)']);
    const pct = await shownPct(st);
    assert.ok(pct >= 9 && pct <= 12, 'the demo song is at about 10 %: ' + pct);
    // a later touch elsewhere is not taken
    assert.strictEqual(st.touchFn(1, 100, 100), false);
    assert.ok(!st.logs.some((l) => /Error/.test(l)), st.logs.filter((l) => /Error/.test(l)).join('\n'));
}));

test('main: Zeitleiste im Ruhemodus nur wecken; HmiMediaState allein nicht spulbar, Bluetooth mit setTime', () => withTimers(async () => {
    const clock = clockShift();
    try {
        const st = fakeCtx({ full: true });
        await impl.start(st.ctx);
        await wait(250);
        await frame(st);
        const L = require(path.join(APP, 'player.js')).layout(1920, 720, false);
        const y = L.bar.y + L.bar.h / 2;
        clock.by(20000);                                // idle
        await frame(st);
        assert.strictEqual(st.touchFn(1, L.bar.x + 10, y), false, 'idle: the finger only wakes (the kit taps)');
        assert.deepStrictEqual(controls(st), []);
    } finally { clock.restore(); }
    // HmiMediaState alone: dragging shows the knob, nothing is called; a Bluetooth source: setTime
    const car = carSignals();
    const st = fakeCtx({ full: true, demo: 'auto', signals: car.signals });
    await impl.start(st.ctx);
    await wait(250);
    car.h['HmiMediaState/HMI_CID'].playerMetadata({ firstLineText: 'Interpret X', firstLineType: 1, secondLineText: 'Lied Y', secondLineType: 3, threeRowText: '', uiType: 0, trackId: 5 });
    car.h['HmiMediaState/HMI_CID'].trackProgress({ elapsed: 10, total: 100, hasProgress: true });
    await frame(st);
    const L = require(path.join(APP, 'player.js')).layout(1920, 720, false);
    const y = L.bar.y + L.bar.h / 2;
    assert.strictEqual(st.touchFn(1, L.bar.x + L.bar.w * 0.8, y), true);
    await frame(st);
    assert.strictEqual(st.touchFn(3, L.bar.x + L.bar.w * 0.8, y), true);
    assert.deepStrictEqual(controls(st), ['control: seek (keine steuerbare Quelle: HmiMediaState)']);
    assert.deepStrictEqual(car.calls, []);
    const bt = car.h['MediaPlayer/ExternalDeviceBtA'];
    bt.currentItemMetadata(btMeta('Lied Y', 'Interpret X'));
    bt.currentItemTime({ elapsed: 10000, total: 100000 });
    bt.playerState(1);
    await frame(st);
    assert.strictEqual(st.touchFn(1, L.bar.x + L.bar.w * 0.5, y), true);
    assert.strictEqual(st.touchFn(3, L.bar.x + L.bar.w * 0.5, y), true);
    await wait(50);
    assert.deepStrictEqual(car.calls, [['MediaPlayer/ExternalDeviceBtA', 'setTime', { newTimeElapsed: 50000 }]]);
    assert.strictEqual(await shownPct(st), 50, 'the new position shows at once');
    assert.deepStrictEqual(Array.from(new Set(car.used)).sort(), ['call', 'hasNative', 'proxy', 'watch']);
}));

test('main: Einstellungen über die unsichtbare Ecke oben links und Controller nach oben, Blatt hält Controller und Finger', () => withTimers(async () => {
    const clock = clockShift();
    try {
        const st = fakeCtx({ full: true, idleAfter: 30, language: 'de' });
        const sheets = [];
        st.ctx.sheet = (sh) => { sheets.push(sh); return true; };
        await impl.start(st.ctx);
        await wait(250);
        let cv = await frame(st);
        // nothing drawn for the corners: no 'i', no icon
        assert.ok(cv.said.indexOf('i') < 0);
        target(cv, 'settings').run();
        assert.strictEqual(sheets.length, 1);
        assert.strictEqual(sheets[0].title, 'Einstellungen');
        const R = new Recorder(1600, 520); R.said = []; const t0 = R.text.bind(R);
        R.text = function (s) { R.said.push(String(s)); return t0.apply(null, arguments); };
        sheets[0].draw(R, { bg: '#000000', text: '#ffffff', dim: '#888888', accent: '#1c69d4' });
        assert.ok(R.said.indexOf('Fertig') >= 0, 'German Done');
        require(path.join(APP, 'lang.js')).set('en');      // (the language is the app's own state: back to the default)
        // while the sheet is open: the controller and the bar are not the page's
        const n0 = controls(st).length;
        ccu(st, 50, 0); ccu(st, 51, 0); ccu(st, 51, 1); ccu(st, 51, 0);
        assert.strictEqual(controls(st).length, n0);
        const L = require(path.join(APP, 'player.js')).layout(1920, 720, false);
        assert.strictEqual(st.touchFn(1, L.bar.x + 20, L.bar.y), false, 'no seek under the sheet');
        sheets[0].onClose();
        // idle after the setting's 30 s, not 8 s
        cv = await frame(st);
        clock.by(10000); cv = await frame(st);
        target(cv, 'next').run();
        assert.deepStrictEqual(controls(st).slice(n0), ['control: next (demo)'], '10 s: still awake');
        // controller pushed up (ring on): the settings again
        ccu(st, 60, 0); ccu(st, 61, 0); ccu(st, 61, 0, 1); ccu(st, 61, 0, 0);
        assert.strictEqual(sheets.length, 2);
        // the top right corner: the diagnosis
        sheets[1].onClose();
        cv = await frame(st);
        target(cv, 'diag').run();
        assert.strictEqual(opens(st), 1);
    } finally { clock.restore(); }
}));

test('main: Einstellung Bedienelemente links spiegelt die Seite; ohne Renderer-Blatt die HMI-Liste', () => withTimers(async () => {
    const st = fakeCtx({ full: true, side: 'left' });
    await impl.start(st.ctx);
    await wait(250);
    const cv = await frame(st);
    const P = require(path.join(APP, 'player.js'));
    const L = P.layout(1920, 720, false, { side: 'left' }), R = P.layout(1920, 720, false);
    assert.ok(L.cover.x > R.cover.x && L.text.x < R.text.x);
    assert.strictEqual(L.cover.x + L.cover.size, 1920 - R.cover.x, 'mirrored');
    assert.strictEqual(L.text.maxW, R.text.maxW);
    assert.ok(Math.abs(target(cv, 'play').x + target(cv, 'play').w / 2 - L.buttons.play) < 0.01);
    target(cv, 'settings').run();                        // no ctx.sheet here
    assert.deepStrictEqual(st.opened, ['SETTINGS']);
}));

test('main: Einstellungen immer im Blatt über dem Player (veraltete HMI-Meldung, Renderer noch nicht bereit), nie im HMI-Bildschirm', () => withTimers(async () => {
    // 0.6.2 in the car: the HMI's own settings screen over the player (two titles over each other, its back arrow
    // to the app list) when the kit refused the sheet
    const st = fakeCtx({ full: true, gpu: { ready: true } });
    let hmiSettings = true;                               // an out-of-date report: the HMI's settings screen shown
    const sheets = [];
    st.ctx.ui.isVisible = (n) => n === 'PLAYER' || (n === 'SETTINGS' && hmiSettings);
    st.ctx.ui._setVisible = (n, on) => { if (n === 'SETTINGS') hmiSettings = on; };
    st.ctx.sheet = (sh) => { if (hmiSettings) return false; sheets.push(sh); return true; };
    await impl.start(st.ctx);
    await wait(250);
    target(await frame(st), 'settings').run();
    assert.strictEqual(sheets.length, 1, 'the sheet: ' + st.logs.filter((l) => /settings/.test(l)).join(' / '));
    assert.deepStrictEqual(st.opened, [], 'not the HMI screen');
    assert.ok(st.logs.some((l) => /set right/.test(l)));
    // its own title, the version under the list
    const R = new Recorder(1600, 520); R.said = []; const t0 = R.text.bind(R);
    R.text = function (x) { R.said.push(String(x)); return t0.apply(null, arguments); };
    sheets[0].draw(R, { bg: '#000000', text: '#ffffff', dim: '#888888', accent: '#e1001a', sel: '#e1001a' });
    assert.ok(R.said.indexOf('Settings') >= 0, R.said.join('|'));
    sheets[0].onClose();
    // the renderer not ready yet: tried again, the sheet once it is
    let ready = false;
    st.ctx.sheet = (sh) => { if (!ready) return false; sheets.push(sh); return true; };
    target(await frame(st), 'settings').run();
    assert.strictEqual(sheets.length, 1);
    await wait(200); ready = true; await wait(200);
    assert.strictEqual(sheets.length, 2, 'opened on a later try');
    sheets[1].onClose();
    // never ready: still not the HMI's screen
    ready = false;
    target(await frame(st), 'settings').run();
    await wait(1800);
    assert.deepStrictEqual(st.opened, []);
    assert.ok(st.logs.some((l) => /no sheet after/.test(l)));
}));

test('main: Einstellung Design wählt das Layout; im Ring spult der Finger über den Winkel', () => withTimers(async () => {
    const st = fakeCtx({ full: true, design: 'ring' });
    await impl.start(st.ctx);
    await wait(250);
    const cv = await frame(st);
    const P = require(path.join(APP, 'player.js'));
    const L = P.layout(1920, 720, false, { design: 'ring' });
    assert.ok(Math.abs(target(cv, 'play').x + target(cv, 'play').w / 2 - L.buttons.play) < 0.01);
    const R = L.ring;
    assert.strictEqual(st.touchFn(1, R.cx, R.cy - R.r), true, 'a finger on the ring');
    st.touchFn(2, R.cx, R.cy + R.r);
    st.touchFn(3, R.cx, R.cy + R.r);
    assert.ok(st.logs.some((l) => l === 'control: seek (demo)'));
}));

test('main: Glow auf dem nativen Renderer - Wolken und Cover-Fronten im Bild, Bildrate 30 begrenzt; ohne Pixmaps oder aus nichts', () => withTimers(async () => {
    const { OP } = kit('record');
    const fpsSent = [];
    const gpu = { native: true, pixmaps: true, fps: (n) => fpsSent.push(n) };
    const st = fakeCtx({ full: true, glow: 'lively', glowFps: '30', gpu });
    await impl.start(st.ctx);
    let cv = null;
    for (let i = 0; i < 8; i++) { await wait(120); cv = await frame(st); }
    const w = Array.from(cv.words());
    assert.ok(w.indexOf(OP.TRIS) >= 0, 'the clouds');
    assert.ok(w.indexOf(7106) >= 0, 'the cover front over them');
    assert.deepStrictEqual(fpsSent, [30]);
    assert.ok(st.logs.some((l) => /^scenes: \d+ built in \d+ ms \(glow fronts \d+x\d+/.test(l)), st.logs.filter((l) => /scenes/.test(l)).join("\n"));
    // a frame later: the clouds moved (the page animates)
    await wait(60);
    const w2 = Array.from((await frame(st)).words());
    assert.notDeepStrictEqual(w2, w);
    // a renderer without see-through pixmaps (upstream): no glow, no cap
    const st2 = fakeCtx({ full: true, glow: 'calm', gpu: { native: false, pixmaps: false, fps: (n) => fpsSent.push(n) } });
    await impl.start(st2.ctx);
    for (let i = 0; i < 4; i++) { await wait(120); cv = await frame(st2); }
    assert.strictEqual(Array.from(cv.words()).indexOf(OP.TRIS), -1);
    // off
    const st3 = fakeCtx({ full: true, glow: 'off', gpu: { native: true, pixmaps: true, fps: () => {} } });
    await impl.start(st3.ctx);
    for (let i = 0; i < 4; i++) { await wait(120); cv = await frame(st3); }
    assert.strictEqual(Array.from(cv.words()).indexOf(OP.TRIS), -1);
}));

test('main: Nacht vom Auto (Tag/Nacht-Signal) - die Szenen ohne grelle Töne, aus: wie bisher', () => withTimers(async () => {
    const N = require(path.join(APP, 'night.js'));
    const maxB = (id) => {
        const d = imageById.get(id).data;
        let m = 0;
        for (let i = 0; i < d.length; i += 4) {
            const r = d[i], g = d[i + 1], b = d[i + 2], hi = Math.max(r, g, b), B = (((r * 77 + g * 150 + b * 29) >> 8) + hi) >> 1;
            if (B > m) m = B;
        }
        return m;
    };
    const run = async (o) => {
        const car = carSignals();
        const st = fakeCtx(Object.assign({ full: true, glow: 'off', gpu: { native: true, pixmaps: true, fps: () => {} }, signals: car.signals }, o));
        await impl.start(st.ctx);
        await wait(50);
        if (o.night) car.h['Vehicle/1'].statusDayNightChangeOver({ dayNightChangeOver: 'NACHT' });
        let cv = null;
        for (let i = 0; i < 10; i++) { await wait(120); cv = await frame(st); }
        const has = (id) => Array.from(cv.words()).indexOf(id) >= 0;
        return maxB(has(7102) ? 7102 : 7104);
    };
    const nightMax = await run({ night: true });
    assert.ok(nightMax <= N.LEVELS.soft.max + 2, 'night: brightest ' + nightMax);
    const strongMax = await run({ night: true, nightStrength: 'strong' });
    assert.ok(strongMax <= N.LEVELS.strong.max + 2, 'strong: brightest ' + strongMax);
    const offMax = await run({ night: true, nightMode: 'off' });
    assert.ok(offMax > nightMax, 'off: as by day (' + offMax + ')');
}));

test('main: verdeckt (Rückfahrkamera) baut keine Szenen für die Standardansicht - zurück zeigt die Vollbild-Szenen sofort', () => withTimers(async () => {
    const gpu = { native: true, pixmaps: true, fps: () => {} };
    const st = fakeCtx({ full: true, glow: 'lively', gpu });
    await impl.start(st.ctx);
    let cv = null;
    for (let i = 0; i < 8; i++) { await wait(120); cv = await frame(st); }
    const has = (c, id) => Array.from(c.words()).indexOf(id) >= 0;
    const a = has(cv, 7102) ? 7102 : 7104;
    const before = imageById.get(a), w0 = before.w, ver0 = before.ver;
    const built = () => st.logs.filter((l) => /^scenes: /.test(l)).length;
    const n0 = built();
    // the camera covers the player: no focus, the renderer lets the page go (software / standard, as in the car's log)
    st.ctx.ui.hasFocus = () => false;
    const full = st.ctx.canvas, place = st.ctx.display.place;
    st.ctx.display.place = null;
    st.ctx.canvas = (w, h) => { const r = full(w, h); r.place = null; return r; };
    for (let i = 0; i < 30; i++) { await wait(100); await frame(st); }
    assert.strictEqual(built(), n0, 'no scenes built while covered: ' + st.logs.filter((l) => /^scenes: /.test(l)).join(' / '));
    assert.strictEqual(imageById.get(a).w, w0, 'the full-screen scene is kept');
    assert.strictEqual(imageById.get(a).ver, ver0, 'and not set again');
    // back: the same scenes at once, nothing built again
    st.ctx.ui.hasFocus = () => true;
    st.ctx.display.place = place;
    st.ctx.canvas = full;
    for (let i = 0; i < 6; i++) { await wait(100); cv = await frame(st); }
    assert.ok(has(cv, a), 'the full-screen scene drawn on return');
    assert.strictEqual(built(), n0, 'nothing rebuilt on return');
}));

test('main: neues Cover in den anderen Bildsatz, das alte bleibt für die Überblendung ohne zweiten Upload und geht danach', () => withTimers(async () => {
    const gpu = { native: true, pixmaps: true, fps: () => {} };
    const st = fakeCtx({ full: true, glow: 'lively', gpu });
    await impl.start(st.ctx);
    let cv = null;
    for (let i = 0; i < 8; i++) { await wait(120); cv = await frame(st); }
    const has = (c, id) => Array.from(c.words()).indexOf(id) >= 0;
    const a = has(cv, 7102) ? 7102 : 7104, b = a === 7102 ? 7104 : 7102;
    assert.ok(has(cv, a) && !has(cv, b), 'one set shown');
    const verA = imageById.get(a).ver, dataA = imageById.get(a).data;
    target(cv, 'next').run();
    let mid = null;
    for (let i = 0; i < 20 && !mid; i++) { await wait(30); cv = await frame(st); if (has(cv, b)) mid = cv; }
    assert.ok(mid, 'the new cover in the other set');
    assert.ok(has(mid, a), 'the old one still there, fading out');
    assert.strictEqual(imageById.get(a).ver, verA, 'the old picture is not set again (no second upload)');
    assert.strictEqual(imageById.get(a).data, dataA);
    await wait(1700);                                   // the fade: 1.5 s
    cv = await frame(st);
    assert.ok(has(cv, b) && !has(cv, a), 'after the fade only the new set');
    assert.strictEqual(imageById.get(a).data, null, 'the old set let its pixels go');
    assert.strictEqual(imageById.get(a + 4).data, null, 'and its front');
    assert.ok(!st.logs.some((l) => /Error/.test(l)), st.logs.filter((l) => /Error/.test(l)).join('\n'));
}));

test('main: Sprache der HMI (HMIContext) - DEUTSCH macht Seite und Blatt deutsch, gemerkt für den nächsten Start', () => withTimers(async () => {
    const lang = require(path.join(APP, 'lang.js'));
    let handler = null;
    const saved = {};
    const signals = { hasNative: () => true, watch: (iface, inst, h) => { if (/hmicontext/.test(iface)) handler = h; return Promise.resolve({ error: null }); } };
    const st = fakeCtx({ full: true, demo: 'on', signals });
    st.ctx.settings.set = (k, v) => { saved[k] = v; };
    try {
        await impl.start(st.ctx);
        assert.ok(handler && handler.currentDisplayLanguage, 'watched');
        assert.strictEqual(lang.get(), 'en');
        handler.currentDisplayLanguage('DEUTSCH');
        assert.strictEqual(lang.get(), 'de');
        assert.strictEqual(saved.hmiLang, 'de');
        assert.ok(st.logs.some((l) => l === 'HMI language: "DEUTSCH" -> de'));
        handler.currentDisplayLanguage(3);           // (a number: kept as it is)
        assert.strictEqual(lang.get(), 'de');
        handler.currentDisplayLanguage('US_ENGLISCH');
        assert.strictEqual(lang.get(), 'en');
    } finally { lang.set('en'); }
}));

test('main: sceneEntry - während das neue Cover dekodiert wird, bleibt das gezeigte (keine Blende über das leere Glas)', () => {
    const { sceneEntry } = main;
    const held = { id: 'old' }, e = { id: 'new' };
    const covers = { pending: new Map([['new', Promise.resolve()]]) };
    assert.strictEqual(sceneEntry({ coverId: 'new' }, e, covers, held), e, 'decoded: the new one');
    assert.strictEqual(sceneEntry({ coverId: 'new' }, null, covers, held), held, 'decoding: the old one stays');
    assert.strictEqual(sceneEntry({ coverId: 'new' }, null, covers, null), null, 'nothing shown yet: glass');
    assert.strictEqual(sceneEntry({ coverId: 'gone' }, null, covers, held), null, 'not decoding (failed): glass');
    assert.strictEqual(sceneEntry({ coverId: null }, null, covers, held), null, 'no cover: glass');
});

test('main: Knöpfe ausgeblendet - keine Ziele, kein Ring, der Controller-Druck spielt/pausiert; Elemente dunkel', () => withTimers(async () => {
    const st = fakeCtx({ full: true, showButtons: false, ink: 'dark' });
    await impl.start(st.ctx);
    await wait(250);
    let cv = await frame(st);
    assert.deepStrictEqual(cv.targets.map((t) => t.key).sort(), ['diag', 'settings']);
    ccu(st, 10); ccu(st, 11);                               // turned: no ring
    cv = await frame(st);
    assert.ok(!uses(cv, RING) && !uses(cv, [0, 0, 0, 205]), 'no controller ring');
    ccu(st, 11, 1); ccu(st, 11, 0);                         // pressed: play / pause straight away
    assert.deepStrictEqual(controls(st), ['control: play (demo)']);
    ccu(st, 11, 1); ccu(st, 11, 0);
    assert.deepStrictEqual(controls(st), ['control: play (demo)', 'control: play (demo)']);
    assert.ok(uses(cv, [0, 0, 0, 222]), 'the title in the dark ink');
}));

test('main: Kurz erklärt beim ersten Start - Ecken markiert, Tipp schließt und merkt es, auf einer Marke öffnet die Seite', () => withTimers(async () => {
    // a tap beside the marks (ctx.onTap): closed, remembered, no button pressed
    let st = fakeCtx({ full: true, tour: true });
    await impl.start(st.ctx);
    await wait(250);
    let cv = await frame(st);
    assert.deepStrictEqual(cv.targets.map((t) => t.key).sort(), ['tour_diag', 'tour_ok', 'tour_settings'], 'only the tour takes taps');
    // one language, the app's (here the default, English)
    ['Quick tour', 'Settings', 'Diagnosis', 'Got it'].forEach((w) => assert.ok(cv.said.indexOf(w) >= 0, w));
    ['Kurz erklärt', 'Einstellungen', 'Diagnose', 'Verstanden'].forEach((w) => assert.ok(cv.said.indexOf(w) < 0, 'no German: ' + w));
    assert.ok(st.logs.indexOf('tour: shown') >= 0);
    st.tapFn(800, 300);
    assert.deepStrictEqual(st.sets, [['tourSeen', true]]);
    assert.deepStrictEqual(controls(st), []);
    cv = await frame(st);
    assert.ok(cv.said.indexOf('Quick tour') < 0, 'gone');
    assert.deepStrictEqual(cv.targets.map((t) => t.key).sort(), ['diag', 'next', 'play', 'prev', 'settings']);
    // the settings mark: closed, and the settings open
    st = fakeCtx({ full: true, tour: true });
    await impl.start(st.ctx);
    await wait(250);
    cv = await frame(st);
    let sheets = 0; st.ctx.sheet = () => { sheets++; return true; };
    target(cv, 'tour_settings').run();
    assert.strictEqual(sheets, 1, 'the settings open');
    // the controller pushed up: closed, the settings; a press only closes
    st = fakeCtx({ full: true, tour: true });
    await impl.start(st.ctx);
    await wait(250);
    await frame(st);
    ccu(st, 10); ccu(st, 10, 1);
    assert.ok(st.logs.indexOf('tour: closed') >= 0);
    ccu(st, 10, 0);
    assert.deepStrictEqual(controls(st), [], 'the press that closed it presses nothing');
    // seen once: never again
    st = fakeCtx({ full: true });
    await impl.start(st.ctx);
    await wait(250);
    cv = await frame(st);
    assert.ok(cv.said.indexOf('Quick tour') < 0 && st.logs.indexOf('tour: shown') < 0);
    // in German: German only
    try {
        st = fakeCtx({ full: true, tour: true, language: 'de' });
        await impl.start(st.ctx);
        await wait(250);
        cv = await frame(st);
        ['Kurz erklärt', 'Einstellungen', 'Diagnose', 'Verstanden', 'Hier tippen'].forEach((w) => assert.ok(cv.said.indexOf(w) >= 0, w));
        ['Quick tour', 'Settings', 'Diagnosis', 'Got it'].forEach((w) => assert.ok(cv.said.indexOf(w) < 0, 'no English: ' + w));
    } finally {
        require(path.join(APP, 'lang.js')).set('en');      // (the language is the app's own state: back to the default)
    }
}));

test('main: "Kurz erklärt erneut zeigen" ist ein Eintrag ohne Schalter: vergisst "gesehen", schließt die Einstellungen, zeigt die Anleitung', () => withTimers(async () => {
    const st = fakeCtx({ full: true });                              // seen already
    const spec = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
    const vals = { demo: 'on', idle: true, tourSeen: true }, fns = [];
    st.ctx.settings = { get: (k) => vals[k], set: (k, v) => { vals[k] = v; fns.forEach((fn) => fn(k, v)); }, onChange: (fn) => fns.push(fn),
        schema: spec.settings, display: (k) => String(vals[k]) };
    let sheet = null;
    st.ctx.sheet = (sh) => { sheet = sh; return true; };
    await impl.start(st.ctx);
    await wait(250);
    let cv = await frame(st);
    assert.ok(cv.said.indexOf('Quick tour') < 0, 'not on start');
    target(cv, 'settings').run();                                     // the settings open
    const rows = sheet.rows(), at = rows.findIndex((r) => r.label === 'Show quick tour again');
    assert.ok(at >= 0, 'in the list');
    assert.strictEqual(rows[at].kind, null, 'a plain entry: no switch');
    sheet.focus = at;
    assert.strictEqual(sheet.choose(), 'close', 'the settings close');
    assert.strictEqual(vals.tourSeen, false, '"seen" forgotten');
    assert.ok(!('tourAgain' in vals), 'nothing saved for the entry');
    sheet.onClose();                                                  // (the kit's display, on 'close')
    cv = await frame(st);
    assert.ok(cv.said.indexOf('Quick tour') >= 0, 'the tour again');
    target(cv, 'tour_ok').run();
    assert.strictEqual(vals.tourSeen, true, 'seen again');
    const s = spec.settings.find((x) => x.key === 'tourAgain');
    assert.ok(s && !s.hidden && s.type === 'action' && !('default' in s) && s.section === 'General');
}));

test('Kurz erklärt: Viertelkreise aus den Bildschirmecken, Symbol und Worte rechts der HMI-Spalte (Home, Zurück)', () => {
    // the car's renderer never gives the app a tap at x < 84 (touch_area on iDrive 7): no icon or word there
    const tour = require(path.join(APP, 'tour.js'));
    const L = { k: 1, w: 1920, h: 720, gear: { x: 0, y: 0, w: 240, h: 180 }, diag: { x: 1680, y: 0, w: 240, h: 180 } };
    const xs = [], arcs = [];
    const rec = {
        fillRect() {}, roundRect() {},
        arc(cx, cy, r0, r1, a0, a1) { arcs.push({ cx, r1, a0, a1 }); },
        text(s, x, y, size, c, o) { if (!(o && o.align)) xs.push(['text ' + s, x]); },
        line(x0, y0, x1) { xs.push(['line', Math.min(x0, x1)]); },
        circle(x, y, r) { xs.push(['circle', x - r]); },
        polyline(pts) { xs.push(['polyline', Math.min.apply(null, pts.map((p) => p[0]))]); },
    };
    tour.draw(rec, L, { col: 84 });
    xs.forEach(([what, x]) => assert.ok(x >= 84, what + ' at x ' + x));
    const left = arcs.filter((a) => a.a0 === 90), right = arcs.filter((a) => a.a0 === 180);
    assert.ok(left.length && left.every((a) => a.cx === 0), 'the left mark out of the screen\'s corner, full screen');
    assert.ok(right.every((a) => a.cx === 1920), 'the right one out of the screen\'s corner');
    assert.strictEqual(Math.max.apply(null, left.map((a) => a.r1)), Math.max.apply(null, right.map((a) => a.r1)), 'both as big');
    const r = tour.radius(L), at = tour.spot(r, 84, 1), H = tour.HALF;
    assert.strictEqual(r, 176, 'as big as the corner holds');
    assert.ok(at.x - H.w > 84, 'the icon right of the column');
    assert.ok(Math.hypot(at.x + H.w, at.y + H.h) <= r - 11, 'clear of the mark\'s edge');
    assert.ok(at.y > 0.45 * r, 'low in the mark, away from the very corner');
});

test('main: Ambientelicht nach Cover - aus: kein BDC; an mit Demo: nur der simulierte BDC bekommt die Coverfarben', () => withTimers(async () => {
    const off = fakeCtx({ full: true, demo: 'on' });
    await impl.start(off.ctx);
    await wait(700);
    assert.ok(!off.logs.some((l) => /ambient: (simulated|TASU)/.test(l)), 'off by default: no link at all');
    const st = fakeCtx({ full: true, demo: 'on', ambient: 'bdc' });
    await impl.start(st.ctx);
    const t0 = Date.now();
    while (!st.logs.some((l) => /ambient: Linien #/.test(l)) && Date.now() - t0 < 6000) await wait(50);
    assert.ok(st.logs.some((l) => /ambient: simulated BDC \(no SOME\/IP here\)/.test(l)), st.logs.filter((l) => /ambient/.test(l)).join(' | '));
    const line = st.logs.filter((l) => /ambient: Linien #/.test(l))[0];
    assert.ok(line, 'colours picked: ' + st.logs.filter((l) => /ambient/.test(l)).join(' | '));
    const hexes = line.match(/#[0-9A-F]{6}/g).map((h) => [1, 3, 5].map((i) => parseInt(h.substr(i, 2), 16)));
    hexes.forEach((c) => assert.strictEqual(Math.max.apply(null, c), 254, 'bright: ' + line));
}));

test('main: Ansicht mit Statusleiste - Kopfzeile der HMI frei, Inhalt darunter, Cover statt Ecken, Zeitleiste 80 px tiefer', () => withTimers(async () => {
    const st = fakeCtx({ full: true, view: 'oem' });
    const sheets = [];
    st.ctx.sheet = (sh) => { sheets.push(sh); return true; };
    await impl.start(st.ctx);
    await wait(1600);                                   // demo covers arrive, decode, scenes build
    for (let i = 0; i < 6; i++) { await st.loops.PLAYER(); await wait(60); }
    const scene = [7102, 7104].map((id) => imageById.get(id)).find((im) => im && im.data);
    assert.ok(scene && scene.w === 1920 && scene.h === 640, 'scenes for the content below the header');
    let cv = await frame(st);
    assert.deepStrictEqual(cv.targets.map((t) => t.key).sort(), ['next', 'play', 'prev', 'settings'], 'no invisible corners');
    assert.ok(cv.said.indexOf('Afterglow') < 0, 'no header of its own: the HMI\'s');
    assert.strictEqual(st.topFree, 80, 'the header strip left to the HMI (no touch claimed there)');
    cv.targets.forEach((t) => assert.ok(t.y >= 80, 'nothing in the header: ' + JSON.stringify(t)));
    const L = require(path.join(APP, 'player.js')).layout(1920, 640, false);
    const nx = target(cv, 'next');
    assert.ok(Math.abs(nx.x - (L.buttons.next - L.buttons.r)) < 0.01, JSON.stringify(nx));
    assert.ok(Math.abs(nx.y + nx.h / 2 - (L.buttons.y + 80)) < 0.01, 'the buttons 80 px down');
    const cov = target(cv, 'settings');
    assert.deepStrictEqual([cov.x, cov.y, cov.w, cov.h], [L.cover.x, L.cover.y + 80, L.cover.size, L.cover.size], 'the cover is the settings');
    // the strip see-through: a CLEAR inside a CLIP of the header, the page cut to its rect
    const w = Array.from(cv.words());
    assert.ok(w.indexOf(pack([0, 0, 0, 0])) >= 0, 'a see-through clear');
    // the time bar: where it is drawn now (80 px down), not where it was
    const bx = L.bar.x + 0.5 * L.bar.w, by = L.bar.y + L.bar.h / 2;
    assert.strictEqual(st.touchFn(1, bx, by), false, 'the old place: nothing');
    assert.strictEqual(st.touchFn(1, bx, by + 80), true);
    assert.strictEqual(st.touchFn(3, bx, by + 80), true);
    assert.deepStrictEqual(controls(st), ['control: seek (demo)']);
    // the cover opens the settings
    cv = await frame(st);
    target(cv, 'settings').run();
    assert.strictEqual(sheets.length, 1);
    assert.ok(!st.logs.some((l) => /Error/.test(l)), st.logs.filter((l) => /Error/.test(l)).join('\n'));
}));

test('main: Diagnose nennt die Ansicht mit Statusleiste, nur bei view oem', () => withTimers(async () => {
    const mode = async (view) => {
        const st = fakeCtx({ full: true, view });
        await impl.start(st.ctx);
        await wait(800);
        for (let i = 0; i < 3; i++) { await st.loops.PLAYER(); await wait(60); }
        st.clicks.BTN_DIAG();
        const cv = await frame(st);
        const line = cv.said.find((t) => /GPU-Vollbild/.test(t)) || cv.said.join('|');
        assert.ok(!st.logs.some((l) => /Error/.test(l)), st.logs.filter((l) => /Error/.test(l)).join('\n'));
        return line;
    };
    assert.ok(/Ansicht mit Statusleiste/.test(await mode('oem')), 'oem: the mode line names the view');
    assert.ok(!/Ansicht mit Statusleiste/.test(await mode(undefined)), 'default: not named');
}));

test('main: ohne Vollbild bleibt alles beim Alten, auch mit view oem (keine Kopfzeile, Ecken da)', () => withTimers(async () => {
    const keys = async (view) => {
        const st = fakeCtx({ full: false, view });
        await impl.start(st.ctx);
        await wait(800);
        for (let i = 0; i < 3; i++) { await st.loops.PLAYER(); await wait(60); }
        const cv = await frame(st);
        assert.ok(cv.said.indexOf('Afterglow') < 0, 'no header text');
        assert.ok(!st.logs.some((l) => /Error/.test(l)), st.logs.filter((l) => /Error/.test(l)).join('\n'));
        return cv.targets.map((t) => t.key).sort();
    };
    const oem = await keys('oem');
    assert.ok(oem.indexOf('diag') >= 0 && oem.indexOf('settings') >= 0, 'the invisible corners: ' + oem.join());
    assert.deepStrictEqual(oem, await keys('full'));
}));

test('main: Ansicht umschalten - Szenen neu in der neuen Größe, keine alte gestreckt', () => withTimers(async () => {
    const st = fakeCtx({ full: true });
    await impl.start(st.ctx);
    await wait(1600);
    for (let i = 0; i < 6; i++) { await st.loops.PLAYER(); await wait(60); }
    const shownH = (cv) => Array.from(cv.images).map((id) => imageById.get(id)).filter((im) => im && im.w === 1920).map((im) => im.h);
    let cv = await frame(st);
    assert.ok(shownH(cv).indexOf(720) >= 0, 'full screen: the 720 px scenes');
    assert.strictEqual(st.topFree, 0, 'full screen: all of it the app\'s');
    st.o.view = 'oem';
    cv = await frame(st);
    assert.ok(shownH(cv).indexOf(720) < 0, 'right after the switch no 720 px scene stretched over 640 px');
    await wait(1600);
    for (let i = 0; i < 6; i++) { await st.loops.PLAYER(); await wait(60); }
    cv = await frame(st);
    assert.ok(shownH(cv).indexOf(640) >= 0, 'then the 640 px scenes');
    assert.ok(target(cv, 'settings') && !target(cv, 'diag'));
}));

test('Kurz erklärt unter der Kopfzeile der HMI: Ring ums Cover, Diagnose nur als Text, keine Ecken', () => {
    require(path.join(APP, 'lang.js')).set('en');      // (the words are checked in English)
    const tour = require(path.join(APP, 'tour.js'));
    const P = require(path.join(APP, 'player.js'));
    for (const design of P.DESIGNS) {
        const L = P.layout(1920, 640, false, { corners: false, design });
        const xs = [], arcs = [], said = [], rings = [];
        const rec = {
            fillRect() {}, roundRect() {},
            strokeRoundRect(x, y, w, h) { rings.push({ x, y, w, h }); },
            arc(cx, cy, r0, r1, a0, a1) { arcs.push({ cx, a0 }); },
            text(s, x, y, size, c, o) { said.push(s); if (!(o && o.align)) xs.push(['text ' + s, x]); },
            line(x0, y0, x1) { xs.push(['line', Math.min(x0, x1)]); },
            circle(x, y, r) { xs.push(['circle', x - r]); },
            polyline(pts) { xs.push(['polyline', Math.min.apply(null, pts.map((p) => p[0]))]); },
        };
        const T = tour.draw(rec, L, { col: 84, view: 'oem' });
        assert.deepStrictEqual(T.gear, P.coverRect(L), design + ': the cover is the settings\' target');
        assert.strictEqual(T.diag, null);
        assert.ok(T.ok.w > 0 && T.ok.y + T.ok.h < 640, 'Got it on the page');
        assert.strictEqual(arcs.length, 0, 'no corner marks');
        assert.strictEqual(rings.length, 1, design + ': a ring round the cover');
        const c = P.coverRect(L), g = rings[0];
        assert.ok(g.x <= c.x && g.y <= c.y && g.x + g.w >= c.x + c.w && g.y + g.h >= c.y + c.h && g.y >= 0, design + ': round it, on the page');
        xs.forEach(([what, x]) => assert.ok(x >= 84, design + ': ' + what + ' at x ' + x));
        assert.ok(said.indexOf('Hold the controller for 1 s') >= 0, 'the diagnosis: only the controller');
        assert.ok(said.indexOf('Tap the cover') >= 0);
    }
});

test('main: Kurz erklärt in der Ansicht mit Statusleiste - das Cover markiert, Tipp darauf öffnet die Einstellungen', () => withTimers(async () => {
    const st = fakeCtx({ full: true, view: 'oem', tour: true });
    const sheets = [];
    st.ctx.sheet = (sh) => { sheets.push(sh); return true; };
    await impl.start(st.ctx);
    await wait(250);
    const cv = await frame(st);
    assert.deepStrictEqual(cv.targets.map((t) => t.key).sort(), ['tour_ok', 'tour_settings']);
    const g = target(cv, 'tour_settings');
    const L = require(path.join(APP, 'player.js')).layout(1920, 640, false);
    assert.deepStrictEqual([g.x, g.y], [L.cover.x, L.cover.y + 80], 'the mark is the cover, below the HMI\'s header');
    g.run();
    assert.strictEqual(sheets.length, 1);
    assert.deepStrictEqual(st.sets, [['tourOemSeen', true]], 'its own "seen", the full screen\'s untouched');
}));

test('main: Kurz erklärt - im Vollbild die Ecken; umgestellt auf die Kopfzeile der HMI kommt die Tour noch einmal, aufs Cover', () => withTimers(async () => {
    const st = fakeCtx({ full: true, tour: false, tourOem: true });     // the full screen's tour seen, the other not
    await impl.start(st.ctx);
    await wait(250);
    let cv = await frame(st);
    assert.ok(!target(cv, 'tour_ok'), 'full screen: its tour was seen');
    assert.ok(target(cv, 'diag') && target(cv, 'settings'), 'the corners');
    st.o.view = 'oem';
    st.changeFns.forEach((fn) => fn('view', 'oem'));
    cv = await frame(st);
    assert.ok(target(cv, 'tour_ok'), 'switched: the tour again');
    assert.ok(target(cv, 'tour_settings').y >= 80, 'pointing at the cover, not a corner');
    target(cv, 'tour_ok').run();
    assert.deepStrictEqual(st.sets, [['tourOemSeen', true]]);
    // and back: the full screen's tour stays seen
    st.o.view = 'full';
    st.changeFns.forEach((fn) => fn('view', 'full'));
    cv = await frame(st);
    assert.ok(!target(cv, 'tour_ok'), 'back on the full screen: no tour');
}));
