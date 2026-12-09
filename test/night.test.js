'use strict';
const { test, assert, app } = require('./h');
const N = app('night');
const I = app('img');

const px = (rgb, level) => { const s = I.create(1, 1, rgb); N.rows(s, N.LEVELS[level || 'soft']); return Array.from(s.data.slice(0, 4)); };
const bright = (c) => (((c[0] * 77 + c[1] * 150 + c[2] * 29) >> 8) + Math.max(c[0], c[1], c[2])) / 2;

test('night: dunkle Töne bleiben, wie sie sind', () => {
    [[0, 0, 0], [30, 20, 60], [80, 40, 20], [60, 70, 90]].forEach((c) => {
        assert.deepStrictEqual(px(c).slice(0, 3), c, String(c));
        assert.deepStrictEqual(px(c, 'strong').slice(0, 3), c, String(c) + ' (strong)');
    });
});

test('night: Weiß und grelles Grün werden deutlich dunkler, Alpha bleibt', () => {
    const w = px([255, 255, 255]);
    assert.ok(w[0] <= 190 && w[0] >= 150, 'white, soft: ' + w);
    assert.strictEqual(w[3], 255);
    const ws = px([255, 255, 255], 'strong');
    assert.ok(ws[0] < w[0], 'strong darker than soft: ' + ws);
    const g = px([120, 255, 40]);
    assert.ok(bright(g) < 0.75 * bright([120, 255, 40]), 'neon green: ' + g);
});

test('night: der Farbton bleibt (die Reihenfolge der Kanäle), satte helle Farben etwas weniger satt', () => {
    const c = [255, 180, 40], o = px(c);
    assert.ok(o[0] > o[1] && o[1] > o[2], 'order kept: ' + o);
    const sat = (v) => (Math.max(v[0], v[1], v[2]) - Math.min(v[0], v[1], v[2])) / Math.max(v[0], v[1], v[2]);
    assert.ok(sat(o) < sat(c), 'less saturated: ' + o);
});

test('night: die Kurve steigt stetig und bleibt unter der Obergrenze', () => {
    ['soft', 'strong'].forEach((lv) => {
        const P = N.LEVELS[lv], T = N.curve(P);
        for (let v = 1; v < 256; v++) assert.ok(T[v] >= T[v - 1], lv + ' at ' + v);
        assert.ok(T[255] <= P.max, lv + ' max');
        assert.strictEqual(T[P.knee], P.knee, lv + ' knee');
    });
});

test('night: nur die Zeilen y0..y1, und color() für einzelne Farben wie rows()', () => {
    const s = I.create(2, 3, [255, 255, 255]);
    N.rows(s, N.LEVELS.soft, 1, 2);
    assert.strictEqual(s.data[0], 255, 'row 0 untouched');
    assert.ok(s.data[2 * 4] < 255, 'row 1 darkened');
    assert.strictEqual(s.data[4 * 4], 255, 'row 2 untouched');
    assert.deepStrictEqual(N.color([255, 255, 255], N.LEVELS.soft), px([255, 255, 255]).slice(0, 3));
    assert.deepStrictEqual(N.color([10, 20, 30], null), [10, 20, 30], 'no level: unchanged');
});

test('night: level() aus Einstellung und Signal', () => {
    assert.strictEqual(N.level('off', 'soft', true), null);
    assert.strictEqual(N.level('auto', 'soft', false), null);
    assert.strictEqual(N.level('auto', 'soft', null), null, 'no signal: day');
    assert.strictEqual(N.level('auto', 'strong', true), 'strong');
    assert.strictEqual(N.level(undefined, undefined, true), 'soft', 'defaults: auto, soft');
});

test('night: fromSignal liest statusDayNightChangeOver (Zahl oder Name), "keine Änderung" lässt es, ungültig: unbekannt', () => {
    assert.strictEqual(N.fromSignal({ dayNightChangeOver: 2 }, false), true);
    assert.strictEqual(N.fromSignal({ dayNightChangeOver: 1 }, true), false);
    assert.strictEqual(N.fromSignal({ dayNightChangeOver: 'NACHT' }, null), true);
    assert.strictEqual(N.fromSignal({ dayNightChangeOver: 'TAG' }, true), false);
    assert.strictEqual(N.fromSignal({ dayNightChangeOver: 0 }, true), true, 'no change: as before');
    assert.strictEqual(N.fromSignal({ dayNightChangeOver: 'KEINE_AENDERUNG' }, false), false);
    assert.strictEqual(N.fromSignal({ dayNightChangeOver: 3 }, true), null, 'invalid: not known');
    assert.strictEqual(N.fromSignal(2, false), true, 'the bare value');
    assert.strictEqual(N.fromSignal(undefined, false), false);
});

test('night: Layout mit Nacht hat eigenen Schlüssel; die Szene ist hell dunkler, dunkel gleich', async () => {
    const P = app('player');
    const { Covers } = app('cover');
    const day = P.layout(1920, 720, false, { design: 'klassik' }), soft = P.layout(1920, 720, false, { design: 'klassik', night: 'soft' });
    assert.ok(!day.night && soft.night === N.LEVELS.soft);
    assert.notStrictEqual(day.key, soft.key);
    assert.notStrictEqual(soft.key, P.layout(1920, 720, false, { design: 'klassik', night: 'strong' }).key);
    // a white cover with a dark corner
    const sharp = I.create(300, 300, [250, 250, 250]);
    for (let y = 0; y < 60; y++) for (let x = 0; x < 60; x++) { const o = (y * 300 + x) * 4; sharp.data[o] = 20; sharp.data[o + 1] = 25; sharp.data[o + 2] = 30; }
    const e = { id: 'w', sharp, base: I.create(64, 64, [40, 40, 50]) };
    const cs = new Covers({});
    const a = cs.scene(e, day), b = cs.scene(e, soft), c = day.cover;
    const at = (im, x, y) => Array.from(im.data.slice((Math.round(y) * im.w + Math.round(x)) * 4, (Math.round(y) * im.w + Math.round(x)) * 4 + 3));
    const mid = [c.x + c.size * 0.6, c.y + c.size * 0.6], dark = [c.x + c.size * 0.08, c.y + c.size * 0.08];
    assert.ok(at(a, mid[0], mid[1])[0] > 230 && at(b, mid[0], mid[1])[0] < 190, 'white: ' + at(a, mid[0], mid[1]) + ' -> ' + at(b, mid[0], mid[1]));
    assert.deepStrictEqual(at(b, dark[0], dark[1]), at(a, dark[0], dark[1]), 'the dark corner as it was');
    // the front for the glow follows the scene (the cover in it as dark)
    const fr = cs.front(e, soft);
    assert.ok(fr && fr.core, 'a front');
    const fx0 = Math.round(mid[0]) - fr.core.x, fy0 = Math.round(mid[1]) - fr.core.y, o = (fy0 * fr.core.w + fx0) * 4;
    assert.ok(fr.core.data[o] < 190, 'front: ' + fr.core.data[o]);
});

test('night: der Text wird mit weniger Deckkraft gezeichnet', () => {
    const P = app('player');
    const { Recorder } = require('./h').kit('record');
    const words = (night) => {
        const L = P.layout(1920, 720, false, { design: 'klassik', night });
        const r = new Recorder(1920, 720);
        P.draw(r, L, { hasTrack: true, title: 'T', artist: 'A', elapsedMs: 0, totalMs: 1000 }, { idle: 0 }, { cur: { awake: 0, idle: 0 } });
        return Array.from(r.words());
    };
    assert.notDeepStrictEqual(words('soft'), words(null));
});
