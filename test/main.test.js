'use strict';
// main.js wired against a fake kit runtime (ctx): demo source, widget, full-screen page, controller, diag.
const fs = require('fs');
const path = require('path');
const Module = require('module');
const { test, assert, APP, KIT, kit, writePreview } = require('./h');

const { Recorder, imageById } = kit('record');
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
const DEMO_WORDS = /Nachtfahrt|Glasbl|Ölspur|Ännchen|Midnight Ferry|Harbor|Lichter der Stadt|Grauzone|Sea Level/;

function fakeCtx(opts) {
    const o = Object.assign({ full: true, demo: 'on', idle: true }, opts || {});
    const st = { images: [], cells: [], logs: [], opened: [], grabs: [], loops: {}, widgetFn: null, ccuFn: null, clicks: {} };
    const log = {
        info: (s) => st.logs.push(String(s)), warn: (s) => st.logs.push(String(s)),
        error: (a, b) => st.logs.push(String(a) + ' ' + String(b && b.stack || b || '')),
    };
    const place = o.full ? { full: true, w: 1920, h: 720, scale: 1, ox: 0, oy: 0 } : null;
    st.ctx = {
        ui: {
            image: (name, cv) => { st.images.push(name); st.last = cv; return Promise.resolve(); },
            onClick: (n, fn) => { st.clicks[n] = fn; }, open: (n) => st.opened.push(n),
            isVisible: (n) => n === 'PLAYER', hasFocus: () => true, onFocus: () => {},
        },
        settings: { get: (k) => ({ demo: o.demo, idle: o.idle })[k] },
        log,
        spec: JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8')),
        display: { active: () => !!o.full, place },
        widget: { loop: (fps, fn) => { st.widgetFn = fn; }, set: (id, k, v, t) => st.cells.push([id, k, v, t]), onChange: () => {} },
        signals: { hasNative: () => false, watch: () => Promise.resolve({ error: 'someip native module not available' }) },
        controller: { grab: (on) => st.grabs.push(on), onInput: (fn) => { st.ccuFn = fn; } },
        canvas: (w, h) => { const r = new Recorder(w, h); r.place = place; return r; },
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

test('main: Demo, Kachel, Vollbild und Diagnose zusammen (GPU-Vollbild)', () => withTimers(async () => {
    const st = fakeCtx({ full: true });
    await impl.start(st.ctx);
    await wait(1600);                                   // demo covers arrive, decode, scenes build
    for (let i = 0; i < 6; i++) { await st.loops.PLAYER(); await wait(60); }
    assert.ok(st.images.indexOf('PLAYER_GFX') >= 0);
    assert.ok(imageById.has(7102) && imageById.has(7103), 'player scenes');
    assert.strictEqual(imageById.get(7102).w, 1920);
    // widget: big draws a picture, small fills cells
    const big = await st.widgetFn({ spawnId: 1, big: true, size: 2, visible: true });
    assert.ok(big instanceof Canvas && big.w === 768 && big.h === 512);
    await wait(200);
    const big2 = await st.widgetFn({ spawnId: 1, big: true, size: 2, visible: true });
    assert.ok(imageById.has(7101), 'tile scene');
    writePreview('main-tile', big2);
    assert.strictEqual(await st.widgetFn({ spawnId: 2, big: false, size: 1, visible: true }), null);
    const title = st.cells.filter((c) => c[0] === 2 && c[1] === 'Title').pop();
    assert.ok(title && title[2].length > 0 && /^[\x20-\x7e]*$/.test(title[2]), JSON.stringify(title));
    // controller: held while full screen; a long press while awake opens the diagnosis
    await wait(250);
    assert.deepStrictEqual(st.grabs.slice(-1), [true]);
    st.ccuFn({ frontRotaryEncoderOperation: 10, frontRotaryEncoderPushButton: 0, frontRotaryEncoderDeflection: 0 });
    st.ccuFn({ frontRotaryEncoderOperation: 10, frontRotaryEncoderPushButton: 2, frontRotaryEncoderDeflection: 0 });
    assert.deepStrictEqual(st.opened, ['DIAG']);
    st.ccuFn({ frontRotaryEncoderOperation: 10, frontRotaryEncoderPushButton: 0, frontRotaryEncoderDeflection: 0 });
    // a short press does not open it, a press held 1 s does (the emulator has no long-press state)
    st.ccuFn({ frontRotaryEncoderOperation: 10, frontRotaryEncoderPushButton: 1, frontRotaryEncoderDeflection: 0 });
    st.ccuFn({ frontRotaryEncoderOperation: 10, frontRotaryEncoderPushButton: 0, frontRotaryEncoderDeflection: 0 });
    assert.deepStrictEqual(st.opened, ['DIAG']);
    st.ccuFn({ frontRotaryEncoderOperation: 10, frontRotaryEncoderPushButton: 1, frontRotaryEncoderDeflection: 0 });
    await wait(1050);
    st.ccuFn({ frontRotaryEncoderOperation: 10, frontRotaryEncoderPushButton: 0, frontRotaryEncoderDeflection: 0 });
    assert.deepStrictEqual(st.opened, ['DIAG', 'DIAG']);
    await st.loops.DIAG();
    assert.ok(st.images.indexOf('DIAG_GFX') >= 0);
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
    assert.deepStrictEqual(st.opened, ['DIAG']);
    assert.ok(!st.logs.some((l) => /Error/.test(l)), st.logs.filter((l) => /Error/.test(l)).join('\n'));
}));
