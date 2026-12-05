'use strict';
const { test, assert, app, kit, writePreview } = require('./h');
const T = app('tile');
const { Recorder, setImage, play } = kit('record');
const { Canvas } = kit('canvas');
const SAFE = [0.13, 0.2, 0.19];
const SW = { size: [384, 256], scale: 2, safe: SAFE };
const model = { source: 'demo', iface: 'ok', hasTrack: true, title: 'Nachtfahrt über München – ein sehr langer Titel', artist: 'Die Glasbläser', album: 'Lichter', trackKey: '1', elapsedMs: 94000, totalMs: 243000, paused: false, coverId: 'x' };
function fakeScene(L) { const d = new Uint8Array(L.w * L.h * 4); for (let i = 0; i < d.length; i += 4) { d[i] = 120; d[i + 1] = 40; d[i + 2] = 90; d[i + 3] = 255; } return d; }
function render(L, m, withImg) {
    if (withImg) setImage(7101, L.w, L.h, fakeScene(L));
    const rec = new Recorder(L.w, L.h); T.draw(rec, L, m, withImg ? 7101 : 0);
    const cv = new Canvas(L.w, L.h); play(rec.words(), cv); return cv;
}
const px = (cv, x, y) => Array.from(cv.d.slice((y * cv.w + x) * 4, (y * cv.w + x) * 4 + 4));
test('geom quer und hochkant', () => {
    const L = T.geom(SW);
    assert.strictEqual(L.mode, 'side'); assert.strictEqual(L.w, 768); assert.strictEqual(L.h, 512);
    assert.ok(L.cover.x >= Math.round(768 * 0.09) && L.cover.y >= Math.round(512 * 0.2));
    assert.strictEqual(T.geom({ size: [300, 330], scale: 2, safe: [0.07, 0.14] }).mode, 'stack');
});
test('Leiste: gefüllter Teil weiß, Rest gedimmt', () => {
    const L = T.geom(SW), cv = render(L, model, true);
    const y = Math.round(L.bar.y + L.bar.h / 2);
    const filled = px(cv, Math.round(L.bar.x + L.bar.w * 0.2), y), rest = px(cv, Math.round(L.bar.x + L.bar.w * 0.8), y);
    assert.ok(filled[0] > 230 && rest[0] < 200, filled + ' / ' + rest);
    writePreview('tile-side', cv);
});
test('Vorschauen: hochkant, ohne Wiedergabe, ohne Daten', () => {
    writePreview('tile-stack', render(T.geom({ size: [300, 330], scale: 2, safe: [0.07, 0.14] }), model, true));
    writePreview('tile-idle', render(T.geom(SW), Object.assign({}, model, { hasTrack: false, totalMs: null, elapsedMs: null }), false));
    writePreview('tile-nodata', render(T.geom(SW), Object.assign({}, model, { hasTrack: false, iface: 'missing', totalMs: null }), false));
});
test('cells klein und groß', () => {
    const c = T.cells(model, false);
    assert.strictEqual(c.Title[0], 'Nachtfahrt über München – ein sehr langer Titel');   // umlauts: the kit sends them (widget-text.js)
    assert.deepStrictEqual(c.Progress, [39, 'Float']);
    assert.deepStrictEqual(c.ProgressbarVisible, [true, 'Bool']);
    assert.strictEqual(c.TimeRemaining[0], '-2:29');
    const b = T.cells(model, true);
    assert.strictEqual(b.Title[0], ''); assert.deepStrictEqual(b.ProgressbarVisible, [false, 'Bool']);
});

/* ---------- further cases ---------- */

// Records every text call (string, font, literal, left and right edge) while drawing.
function spy(L, m, imgId) {
    const rec = new Recorder(L.w, L.h), calls = [];
    const orig = rec.text.bind(rec);
    rec.text = function (str, x, y, size, c, opts) {
        const w = orig(str, x, y, size, c, opts), o = opts || {};
        const left = o.align === 'center' ? x - w / 2 : o.align === 'right' ? x - w : x;
        calls.push({ str: String(str), x, y, size, font: o.font, literal: o.literal, left, right: left + w });
        return w;
    };
    T.draw(rec, L, m, imgId);
    return { rec, calls };
}
const STACK = { size: [300, 330], scale: 2, safe: [0.07, 0.14] };

test('geom: Werte aus dem Vertrag (Szene, Cover, Schatten, Schlüssel)', () => {
    const L = T.geom(SW), k = 2;
    assert.strictEqual(L.key, 'tile-side-768x512');
    assert.strictEqual(L.bright, 0.55); assert.strictEqual(L.sat, 1.5);
    assert.strictEqual(L.vignette, 0); assert.strictEqual(L.bottomShade, 0);   // no dark band of our own
    assert.strictEqual(L.cover.r, 6 * k);
    assert.deepStrictEqual(L.shadow, { dy: 7 * k, blur: 17 * k, alpha: 0.55 });
    // side: a small cover (62 % of the frame height) at the left of the frame, centred in it; the bar short, right
    // of the cover under the text, its times' baseline on the cover's bottom edge (safe = [x, top, bottom])
    const x0 = Math.round(768 * 0.13), y0 = Math.round(512 * 0.2), y1 = 512 - Math.round(512 * 0.19);
    assert.strictEqual(L.cover.x, x0);
    assert.strictEqual(L.cover.size, Math.round((y1 - y0) * 0.62));
    assert.ok(Math.abs(L.cover.y + L.cover.size / 2 - (y0 + y1) / 2) <= 1, 'cover centred');
    assert.strictEqual(L.text.x, x0 + L.cover.size + 14 * k);
    assert.strictEqual(L.bar.x, L.text.x); assert.strictEqual(L.bar.w, 768 - x0 - L.text.x); assert.strictEqual(L.bar.h, 2.5 * k);
    assert.ok(L.bar.w < 768 * 0.5, 'a short bar: ' + L.bar.w);
    assert.strictEqual(L.times.y, L.cover.y + L.cover.size);
    assert.ok(L.times.y <= y1 && L.bar.y + L.bar.h < L.times.y && L.text.cy < L.bar.y, 'text above the bar, all inside the frame');
    // the old frame without a bottom value still works (bottom 6 %)
    assert.strictEqual(T.geom({ size: [384, 256], scale: 1, safe: [0.07, 0.14] }).y1, 256 - Math.round(256 * 0.06));
    const S = T.geom(STACK);
    assert.strictEqual(S.key, 'tile-stack-600x660');
    // stack: cover centred, 50 % of content width, capped at 55 % of content height
    const cw = 600 - 2 * Math.round(600 * 0.07), ch = (660 - Math.round(660 * 0.06)) - Math.round(660 * 0.14);
    assert.strictEqual(S.cover.size, Math.round(Math.min(cw * 0.5, ch * 0.55)));
    assert.ok(Math.abs(S.cover.x + S.cover.size / 2 - 300) <= 1);
    // scale defaults to 1
    const one = T.geom({ size: [384, 256], safe: SAFE });
    assert.strictEqual(one.w, 384); assert.strictEqual(one.h, 256); assert.strictEqual(one.cover.r, 6);
    // a very wide tile caps the cover at the content height, square stays stack
    assert.strictEqual(T.geom({ size: [300, 300], scale: 1, safe: [0.07, 0.14] }).mode, 'stack');
});

test('draw: Bild zuerst, alle Texte literal in np_*-Schriften und im sicheren Bereich, Titel mit …', () => {
    [T.geom(SW), T.geom(STACK)].forEach((L) => {
        setImage(7101, L.w, L.h, fakeScene(L));
        const r = spy(L, Object.assign({}, model, { title: model.title + ' mit noch viel mehr Worten, damit er auch klein nicht passt' }), 7101);
        assert.strictEqual(r.rec.words()[0], 18, 'first op is IMAGE');      // OP.IMAGE
        assert.ok(r.calls.length >= 4, L.mode + ': ' + r.calls.length);
        r.calls.forEach((c) => {
            assert.strictEqual(c.literal, true, c.str);
            assert.ok(/^np_(label|med|bold|light)$/.test(c.font), c.font);
            assert.ok(c.left >= L.x0 - 0.5 && c.right <= L.x1 + 0.5, L.mode + ' x: ' + c.str + ' ' + c.left + '..' + c.right);
            assert.ok(c.y - c.size * 0.8 >= L.y0 && c.y <= L.y1, L.mode + ' y: ' + c.str + ' @' + c.y);
        });
        const all = r.calls.map((c) => c.str);
        assert.ok(all.some((s) => /…$/.test(s)), L.mode + ': no ellipsis in ' + JSON.stringify(all));
        assert.ok(all.some((s) => s.indexOf('ü') >= 0), L.mode + ': umlaut kept');
        assert.ok(all.indexOf('Die Glasbläser') >= 0, L.mode);
        assert.ok(all.indexOf('1:34') >= 0 && all.indexOf('4:03') >= 0, L.mode + ' times');
    });
});

test('draw: kurzer Titel bleibt ganz, ohne Länge keine Leiste', () => {
    const L = T.geom(SW);
    const short = Object.assign({}, model, { title: 'Hallo', totalMs: null, elapsedMs: 5000 });
    const r = spy(L, short, 0);
    const all = r.calls.map((c) => c.str);
    assert.ok(all.indexOf('Hallo') >= 0, JSON.stringify(all));
    assert.ok(all.indexOf('0:05') < 0, 'no times without a length');
    const cv = new Canvas(L.w, L.h); play(r.rec.words(), cv);
    const p = px(cv, Math.round(L.bar.x + L.bar.w * 0.2), Math.round(L.bar.y + L.bar.h / 2));
    assert.ok(p[0] < 60, 'no bar drawn: ' + p);
});

test('draw: ohne Bild dunkler Grund und Platzhalter, Leerlauftexte', () => {
    const L = T.geom(SW);
    const idle = spy(L, Object.assign({}, model, { hasTrack: false, totalMs: null }), 0);
    assert.deepStrictEqual(idle.calls.map((c) => c.str), ['Keine Wiedergabe']);
    const nod = spy(L, Object.assign({}, model, { hasTrack: false, iface: 'missing', totalMs: null }), 0);
    assert.deepStrictEqual(nod.calls.map((c) => c.str), ['Keine Daten']);
    const cv = new Canvas(L.w, L.h); play(idle.rec.words(), cv);
    assert.deepStrictEqual(px(cv, 2, 2), [0x10, 0x12, 0x17, 255]);
    const c = px(cv, L.cover.x + 6, L.cover.y + Math.round(L.cover.size / 2));
    assert.deepStrictEqual(c.slice(0, 3), [0x26, 0x2a, 0x33]);
});

test('draw: pausiert ist die Füllung gedimmt', () => {
    const L = T.geom(SW), cv = render(L, Object.assign({}, model, { paused: true }), true);
    const p = px(cv, Math.round(L.bar.x + L.bar.w * 0.2), Math.round(L.bar.y + L.bar.h / 2));
    assert.ok(p[0] > 160 && p[0] < 230, String(p));
});

test('cells: Leerlauf, ohne Länge, Grenzen', () => {
    const idle = T.cells(Object.assign({}, model, { hasTrack: false, title: '', artist: '', album: '', totalMs: null, elapsedMs: null }), false);
    assert.deepStrictEqual(idle.Title, ['Keine Wiedergabe', 'Text']);
    assert.deepStrictEqual(idle.TextRecordings, ['', 'Text']);
    assert.deepStrictEqual(idle.ProgressbarVisible, [false, 'Bool']);
    assert.deepStrictEqual(idle.Progress, [0, 'Float']);
    assert.deepStrictEqual(idle.TimeRemaining, ['', 'Text']);
    const c = T.cells(model, false);
    assert.deepStrictEqual(c.TextRecordings, ['Die Glasbläser', 'Text']);
    assert.deepStrictEqual(c.TextCam, ['Lichter', 'Text']);
    assert.deepStrictEqual(c.TimeElapsed, ['1:34', 'Text']);
    const over = T.cells(Object.assign({}, model, { elapsedMs: 300000 }), false);
    assert.deepStrictEqual(over.Progress, [100, 'Float']);
    assert.strictEqual(over.TimeRemaining[0], '-0:00');
    const b = T.cells(model, true);
    ['Title', 'TextRecordings', 'TextCam', 'TimeElapsed', 'TimeRemaining'].forEach((key) => assert.deepStrictEqual(b[key], ['', 'Text'], key));
    assert.deepStrictEqual(b.Progress, [0, 'Float']);
});
