// view.test.js
'use strict';
const { test, assert, app, kit, writePreview } = require('./h');
const view = app('view');
const P = app('player');
const { Recorder, setImage, play } = kit('record');
const { Canvas } = kit('canvas');

/** a recorder that also notes each call: [name, ...args] */
function spy(w, h) {
    const r = new Recorder(w || 1920, h || 80), ops = [];
    ['fillRect', 'clip', 'clear', 'noclip', 'text', 'alpha', 'arc', 'line', 'strokeRoundRect'].forEach((m) => {
        const f = r[m].bind(r);
        r[m] = function () { ops.push([m].concat(Array.prototype.slice.call(arguments))); return f.apply(null, arguments); };
    });
    r.ops = ops;
    return r;
}

test('view: Vollbild als Rückfall, Inhalt unter der Kopfzeile', () => {
    assert.strictEqual(view.mode('oem'), 'oem');
    ['full', undefined, null, '', 'OEM', 'standard'].forEach((v) => assert.strictEqual(view.mode(v), 'full', String(v)));
    assert.deepStrictEqual(view.rect('full', 1920, 720), { x: 0, y: 0, w: 1920, h: 720 });
    assert.deepStrictEqual(view.rect('oem', 1920, 720), { x: 0, y: 80, w: 1920, h: 640 });
    assert.deepStrictEqual(view.rect('nonsense', 1920, 720), { x: 0, y: 0, w: 1920, h: 720 });
});

test('view: Kopfzeile schwarz, Statusecke zuerst durchsichtig, Zahnrad rechts der HMI-Spalte', () => {
    const r = spy();
    const G = view.drawHeader(r, 1920, {});
    // the corner first (the software path ignores clip: a clear later would wipe the whole header)
    assert.deepStrictEqual(r.ops[0], ['clip', view.STATUS_X, 0, 1920 - view.STATUS_X, view.STATUS_H]);
    assert.deepStrictEqual(r.ops[1], ['clear', 0]);
    assert.deepStrictEqual(r.ops[2], ['noclip']);
    // nothing drawn into the corner after that
    r.ops.filter((o) => o[0] === 'fillRect').forEach((o) => {
        const x = o[1], y = o[2], w = o[3];
        assert.ok(x + w <= view.STATUS_X || y >= view.STATUS_H, 'fill over the status corner: ' + JSON.stringify(o));
    });
    assert.ok(r.ops.some((o) => o[0] === 'fillRect' && o[1] === 0 && o[2] === 0 && o[4] === view.HEAD_H), 'the black strip');
    const title = r.ops.find((o) => o[0] === 'text');
    assert.strictEqual(title[1], 'Afterglow');
    assert.ok(title[2] >= view.TOUCH_X, 'the title right of the HMI column');
    assert.ok(G.gear.x >= view.TOUCH_X, 'a tap at x < 84 always goes to the HMI');
    assert.ok(G.gear.x > title[2], 'the gear right of the title');
    assert.ok(G.gear.x + G.gear.w <= view.STATUS_X, 'the gear left of the status icons');
    assert.strictEqual(G.gear.y, 0); assert.strictEqual(G.gear.h, view.HEAD_H);
    assert.ok(G.gear.w >= 88, 'a finger finds it');
    assert.ok(!r.ops.some((o) => o[0] === 'strokeRoundRect'), 'no tour mark');
});

test('view: Ruhemodus blendet Titel und Zahnrad aus, der Streifen bleibt; nachts gedimmt; Marke für die Tour', () => {
    const r = spy();
    const G = view.drawHeader(r, 1920, { fade: 1 });
    const ti = r.ops.findIndex((o) => o[0] === 'text');
    const before = r.ops.slice(0, ti);
    assert.strictEqual(before.filter((o) => o[0] === 'alpha').pop()[1], 0, 'title and gear at alpha 0');
    assert.ok(before.some((o) => o[0] === 'fillRect' && o[2] === 0), 'the strip drawn before, at full alpha');
    assert.ok(G.gear, 'the gear still takes a tap (the first one wakes the page)');
    const n = spy();
    view.drawHeader(n, 1920, { ink: 0.7 });
    assert.ok(n.ops.some((o) => o[0] === 'alpha' && o[1] === 0.7), 'night: the words dimmer');
    const m = spy();
    view.drawHeader(m, 1920, { mark: true });
    assert.ok(m.ops.some((o) => o[0] === 'strokeRoundRect'), 'the quick tour: a ring round the gear');
});

const solid = (w, h, rgb) => { const d = new Uint8Array(w * h * 4); for (let i = 0; i < d.length; i += 4) { d[i] = rgb[0]; d[i + 1] = rgb[1]; d[i + 2] = rgb[2]; d[i + 3] = 255; } return d; };
const model = { source: 'demo', iface: 'ok', hasTrack: true, title: 'Ölspur im Regen', artist: 'Ännchen & die Söhne', album: 'Grauzone', trackKey: '2', elapsedMs: 94000, totalMs: 250000, paused: false, coverId: 'c2' };

/** a scene buffer: a flat colour with a lighter square where the layout's cover sits (rounded corners ignored) */
function scene(w, h, rgb, C, lift) {
    const d = solid(w, h, rgb);
    const x0 = Math.round(C.x), y0 = Math.round(C.y), n = Math.round(C.size);
    for (let y = Math.max(0, y0); y < Math.min(h, y0 + n); y++) for (let x = Math.max(0, x0); x < Math.min(w, x0 + n); x++) {
        const o = (y * w + x) * 4; for (let c = 0; c < 3; c++) d[o + c] = Math.min(255, rgb[c] + lift);
    }
    return d;
}

test('view: Vorschauen mit Statusleiste, wach, ruhend und nachts (die Statusleiste der HMI nachgezeichnet)', () => {
    const night = require('../apps/afterglow/night.js');
    const R = view.rect('oem', 1920, 720);
    const A = P.layout(R.w, R.h, false, { corners: false });
    const AI = P.layout(R.w, R.h, true, { corners: false });
    const AN = P.layout(R.w, R.h, false, { corners: false, night: 'strong' });
    setImage(7902, R.w, R.h, scene(R.w, R.h, [60, 20, 70], A.cover, 90));
    setImage(7903, R.w, R.h, scene(R.w, R.h, [25, 8, 30], AI.cover, 50));
    // night: the scene's bright tones bent down (night.js), as cover.js does on the finished scene
    const ns = { w: R.w, h: R.h, data: scene(R.w, R.h, [150, 120, 170], AN.cover, 80) };
    night.rows(ns, night.LEVELS.strong);
    setImage(7908, R.w, R.h, ns.data);
    // (no glow picture: the clouds are shaded triangles and the see-through front a blended image; the software
    // canvas draws neither, that needs the GPU path)
    const shots = [
        ['view-oem-awake', 0, A, { cur: { awake: 7902, idle: 7903 }, prev: null }, 1],
        ['view-oem-idle', 1, AI, { cur: { awake: 7902, idle: 7903 }, prev: null }, 1],
        ['view-oem-night', 0, AN, { cur: { awake: 7908, idle: 7903 }, prev: null }, night.LEVELS.strong.text],
    ];
    for (const [name, idle, L, ids, ink] of shots) {
        const shot = new Canvas(1920, 720).clear([0, 0, 0, 255]);
        // what the HMI shows under the see-through corner in the car (faked for the picture)
        shot.text('12:34', 1880, 52, 32, [255, 255, 255, 255], { font: 'label', literal: true, align: 'right' });
        shot.text('LTE   BT', 1720, 50, 24, [190, 190, 190, 255], { font: 'label', literal: true, align: 'right' });
        const body = new Recorder(R.w, R.h);
        P.draw(body, L, model, { idle, xfade: null, animating: false }, ids, {});
        const bc = new Canvas(R.w, R.h); play(body.words(), bc); shot.blit(bc, R.x, R.y);
        const head = new Recorder(1920, view.HEAD_H);
        view.drawHeader(head, 1920, { fade: idle, ink });
        const hc = new Canvas(1920, view.HEAD_H); play(head.words(), hc);
        assert.strictEqual(hc.d[(30 * 1920 + 1600) * 4 + 3], 0, 'the status corner see-through');
        assert.strictEqual(hc.d[(30 * 1920 + 40) * 4 + 3], 255, 'the strip left of it opaque');
        shot.blit(hc, 0, 0);
        writePreview(name, shot);
    }
});
