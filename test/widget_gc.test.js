'use strict';
// The kit's widget loop (kit/runtime/mgu.js Widget.loop): a forced full GC (global.gc, where the Node has --expose-gc)
// after every 3rd picture made - not on rounds that drew nothing and not while the renderer draws one of the app's
// screens (0.5.1 on the car: ~300 full collections in 13 min, each a jolt in the glowing page).
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const EventEmitter = require('events');
const { test, assert, KIT } = require('./h');

/** mgu.js as on the car (oap_<uid>/source/javascript/kit/mgu.js), the SDK a stand-in; returns its Widget class */
function loadWidget() {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'np-mgu-')));
    const dir = path.join(root, 'source', 'javascript', 'kit');
    fs.mkdirSync(dir, { recursive: true });
    fs.mkdirSync(path.join(root, 'data'));
    fs.copyFileSync(path.join(KIT, 'mgu.js'), path.join(dir, 'mgu.js'));
    fs.writeFileSync(path.join(dir, 'app-spec.json'), JSON.stringify({ id: 'gs_test', screens: [], startWidget: { size: [384, 256] } }));
    const sdk = path.join(root, 'oap-sdk.js');
    fs.writeFileSync(sdk, 'const E = require("events");\nconst q = { info() {}, warn() {}, error() {}, debug() {} };\n'
        + 'module.exports = { OnlineApp: class extends E {}, logging: { getSDKLogger: () => q } };\n');
    const resolve = Module._resolveFilename;
    Module._resolveFilename = function (request, parent) {
        if (request === 'oap-sdk') return sdk;
        if (parent && parent.filename && path.dirname(parent.filename) === dir && request.indexOf('./') === 0) request = path.join(KIT, request.slice(2));
        return resolve.apply(this, [request].concat(Array.prototype.slice.call(arguments, 1)));
    };
    try { return require(path.join(dir, 'mgu.js')).Widget; } finally { Module._resolveFilename = resolve; }
}
const Widget = loadWidget();

/** a widget with one big tile placed; runs the loop for `rounds` rounds, counts global.gc calls */
async function rounds(n, o) {
    const w = new Widget({});
    w.comp = new EventEmitter();
    w.comp.spawnedInstances = { 1: { widgetSize: 2 } };
    w.image = () => Promise.resolve();
    if (o.busy) w.gpuBusy = () => true;
    const had = global.gc;
    let gcs = 0, done = 0, finish;
    global.gc = () => { gcs++; };
    const end = new Promise((res) => { finish = res; });
    const h = w.loop(1000, async () => { if (++done >= n) finish(); return o.draw && done <= n ? {} : null; });
    try { await end; await new Promise((res) => setTimeout(res, 5)); } finally { h.stop(); global.gc = had; }
    return gcs;
}

test('widget loop: nach jedem 3. gezeichneten Bild eine volle GC (wie bisher, ohne Vollbild)', async () => {
    assert.strictEqual(await rounds(9, { draw: true }), 3);
});

test('widget loop: keine erzwungene GC, solange der Renderer eine Seite der App zeichnet', async () => {
    assert.strictEqual(await rounds(9, { draw: true, busy: true }), 0);
});

test('widget loop: Runden ohne Bild (versteckte Kachel) zählen nicht', async () => {
    assert.strictEqual(await rounds(9, { draw: false }), 0);
});
