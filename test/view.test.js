// view.test.js
'use strict';
const { test, assert, app, kit, writePreview } = require('./h');
const view = app('view');
const P = app('player');
const { Recorder, setImage, play } = kit('record');
const { Canvas } = kit('canvas');
const G = kit('gauges');
const themes = kit('themes');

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

test('view: keine eigene Kopfzeile mehr in der App (die des Kits, display.setHeader)', () => {
    assert.strictEqual(view.drawHeader, undefined);
    assert.strictEqual(view.clearHeader, undefined);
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

test('view: Vorschauen mit der Kopfzeile des Kits, wach, ruhend und nachts (die Statusecke der HMI nachgezeichnet)', () => {
    const night = require('../apps/afterglow/night.js');
    const R = view.rect('oem', 1920, 720);
    const A = P.layout(R.w, R.h, false, { corners: false });
    const AI = P.layout(R.w, R.h, true, { corners: false });
    const AN = P.layout(R.w, R.h, false, { corners: false, night: 'strong' });
    setImage(7902, R.w, R.h, scene(R.w, R.h, [60, 20, 70], A.cover, 90));
    setImage(7903, R.w, R.h, scene(R.w, R.h, [25, 8, 30], AI.cover, 50));
    // night: the scene's bright tones bent down (night.js), as cover.js does on the finished scene
    const ns = { w: R.w, h: R.h, data: scene(R.w, R.h, [60, 20, 70], AN.cover, 90) };
    night.rows(ns, night.LEVELS.strong);
    setImage(7908, R.w, R.h, ns.data);
    // (no glow picture: the clouds are shaded triangles and the see-through front a blended image; the software
    // canvas draws neither, that needs the GPU path)
    const shots = [
        ['view-oem-awake', 0, A, { cur: { awake: 7902, idle: 7903 }, prev: null }],
        ['view-oem-idle', 1, AI, { cur: { awake: 7902, idle: 7903 }, prev: null }],
        ['view-oem-night', 0, AN, { cur: { awake: 7908, idle: 7903 }, prev: null }],
    ];
    for (const [name, idle, L, ids] of shots) {
        const shot = new Canvas(1920, 720).clear([0, 0, 0, 255]);
        // the kit's header, as display.js _drawChrome draws it (G.header, compact, in the HMI's black), the HMI's status
        // corner faked beside it for the picture
        const head = new Recorder(1920, view.HEAD_H);
        const end = G.header(head, Object.assign({}, themes.theme(), { bg: '#000000' }), 84, 0, 1340 - 84, view.HEAD_H, 'Afterglow',
            ['Player', 'Einstellungen'], 0, [{ text: 'DEMO', color: 'warn' }], true, true);
        head.fillRect(end, 0, 1920 - end, view.HEAD_H, '#000000');
        head.fillRect(end, view.HEAD_H - 2, 1920 - end, 2, G.withAlpha('#ffffff', 0.22));
        const hc = new Canvas(1920, view.HEAD_H); play(head.words(), hc); shot.blit(hc, 0, 0);
        shot.text('12:34', 1880, 52, 32, [255, 255, 255, 255], { font: 'label', literal: true, align: 'right' });
        shot.text('LTE   BT', 1720, 50, 24, [190, 190, 190, 255], { font: 'label', literal: true, align: 'right' });
        const body = new Recorder(R.w, R.h);
        P.draw(body, L, model, { idle, xfade: null, animating: false }, ids, {});
        const bc = new Canvas(R.w, R.h); play(body.words(), bc); shot.blit(bc, R.x, R.y);
        assert.ok(!body.targets.some((t) => t.key === 'settings'), 'the settings: the header\'s tab, not the page');
        writePreview(name, shot);
    }
});
