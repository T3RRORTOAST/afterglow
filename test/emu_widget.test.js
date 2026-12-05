'use strict';
// The emulator's home-screen widgets (kit/tools/hu-stub.js liveWidget): what the app's ctx.widget.loop draws reaches
// emu.js as {png, cells, visible}, the big picture only when its pixels changed.
const path = require('path');
const fs = require('fs');
const { test, assert, kit, ROOT, APP } = require('./h');
const { liveWidget } = require(path.join(ROOT, 'kit', 'tools', 'hu-stub'));
const { Canvas } = kit('canvas');

const spec = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const pngSize = (b64) => { const b = Buffer.from(b64, 'base64'); return [b.readUInt32BE(16), b.readUInt32BE(20), b.slice(1, 4).toString('ascii')]; };

/** a widget stub with a fake app: the big tile a canvas of the startWidget's size x scale, the small one cells only */
function setup() {
    const sent = [];
    const lw = liveWidget(spec, { log: quiet, send: (m) => sent.push(m) });
    const sw = spec.startWidget, cv = new Canvas(sw.size[0] * sw.scale, sw.size[1] * sw.scale);
    cv.clear([20, 30, 40, 255]);
    const seen = [];
    let title = 'Nachtfahrt über München';
    lw.widget.loop(1, async (inst) => {
        seen.push(inst);
        if (!inst.big) { lw.widget.set(inst.spawnId, 'Title', title, 'Text'); lw.widget.set(inst.spawnId, 'ProgressbarVisible', true, 'Bool'); return null; }
        return cv;
    });
    return { lw, sent, cv, seen, setTitle: (t) => { title = t; } };
}

test('emu widget: das große Bild als PNG 768x512, Zellen der kleinen Kachel', async () => {
    const { lw, sent, seen } = setup();
    try {
        await lw.pump();
        const m = sent[sent.length - 1];
        assert.ok(m, 'a message');
        assert.deepStrictEqual(Object.keys(m.png), ['1']);
        assert.deepStrictEqual(pngSize(m.png['1'].png), [768, 512, 'PNG']);
        assert.strictEqual(m.png['1'].w, 768); assert.strictEqual(m.png['1'].h, 512);
        // app.json startWidget.cells as the defaults, Text cells ASCII only (as mgu.js widgetText)
        assert.strictEqual(m.cells['2'].Title, 'Nachtfahrt ber Mnchen');
        assert.strictEqual(m.cells['2'].ProgressbarVisible, true);
        assert.strictEqual(m.cells['2'].ErrorInfo, false);
        assert.strictEqual(m.cells['2'].background, true);
        assert.strictEqual(m.cells['1'].Title, '');
        assert.strictEqual(m.visible, false);
        // one big (spawnId 1, size 2) and one small (spawnId 2, size 1), hidden while the home does not show
        const ids = seen.map((i) => [i.spawnId, i.big, i.size, i.visible]);
        assert.deepStrictEqual(ids.slice(0, 2), [[1, true, 2, false], [2, false, 1, false]]);
    } finally { lw.stop(); }
});

test('emu widget: unveränderte Pixel kein neues PNG, geänderte schon', async () => {
    const { lw, sent, cv, setTitle } = setup();
    try {
        await lw.pump();
        const n = sent.length;
        await lw.pump();
        assert.strictEqual(sent.length, n, 'nothing changed: nothing sent');
        setTitle('Zweites Lied');
        await lw.pump();
        assert.strictEqual(sent.length, n + 1);
        assert.strictEqual(sent[n].png, undefined, 'cells only');
        assert.strictEqual(sent[n].cells['2'].Title, 'Zweites Lied');
        cv.fillRect(10, 10, 50, 50, [255, 0, 0, 255]);
        await lw.pump();
        assert.ok(sent[n + 1].png && sent[n + 1].png['1'], 'the changed picture');
        assert.ok(lw.state().png['1'] && lw.state().cells['2'].Title === 'Zweites Lied', 'the full state for a later page');
    } finally { lw.stop(); }
});

test('emu widget: Home sichtbar, Tipp, fps-Deckel', async () => {
    const { lw, sent } = setup();
    try {
        const why = [], taps = [];
        lw.widget.onChange((w) => { if (w !== 'ready') why.push(w); });     // ('ready' comes once, as on attach)
        lw.widget.onTap((e) => taps.push(e.spawnId));
        assert.strictEqual(lw.widget.active(), false);
        lw.setHome(true);
        assert.strictEqual(lw.widget.active(), true);
        assert.ok(lw.widget.instances().every((i) => i.visible));
        assert.deepStrictEqual(why, ['shown']);
        await lw.pump();
        assert.strictEqual(sent[sent.length - 1].visible, true);
        lw.tap(1);
        assert.deepStrictEqual(taps, [1]);
        lw.setHome(false);
        assert.deepStrictEqual(why, ['shown', 'hidden']);
        // at most 2 rounds a second, whatever the app asks for
        assert.strictEqual(lw.period(1), 1000);
        assert.strictEqual(lw.period(30), 500);
    } finally { lw.stop(); }
});

test('emu widget: der Takt der Schleife läuft von selbst', async () => {
    const { lw, sent } = setup();
    try {
        await new Promise((r) => setTimeout(r, 100));       // (the first round runs at once)
        assert.ok(sent.length >= 1 && sent[0].png && sent[0].png['1']);
    } finally { lw.stop(); }
});
