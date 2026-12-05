'use strict';
const { test, assert, app } = require('./h');
const I = app('img');
test('resize erhält mittlere Farbe', () => {
    const s = I.create(100, 100, [200, 100, 50]);
    const r = I.resize(s, 37, 23);
    assert.strictEqual(r.w, 37); assert.deepStrictEqual(Array.from(r.data.slice(0, 4)), [200, 100, 50, 255]);
});
test('blur glättet eine Kante', () => {
    const s = I.create(64, 1, [0, 0, 0]); for (let x = 32; x < 64; x++) s.data[x * 4] = 255;
    const b = I.blur(s, 4, 3);
    assert.ok(b.data[30 * 4] > 0 && b.data[30 * 4] < 255 && b.data[34 * 4] < 255);
});
test('tone: bright 0.5 halbiert, sat 0 macht grau', () => {
    const s = I.create(1, 1, [200, 100, 0]); I.tone(s, 0.5, 1);
    assert.deepStrictEqual(Array.from(s.data.slice(0, 3)), [100, 50, 0]);
    const g = I.create(1, 1, [200, 100, 0]); I.tone(g, 1, 0);
    assert.ok(g.data[0] === g.data[1] && g.data[1] === g.data[2]);
});
test('paste mit Radius: Ecke bleibt Hintergrund, Mitte ist Quelle', () => {
    const dst = I.create(100, 100, [0, 0, 0]), src = I.create(50, 50, [255, 255, 255]);
    I.paste(dst, src, 10, 10, 12);
    assert.strictEqual(dst.data[(10 * 100 + 10) * 4], 0);
    assert.strictEqual(dst.data[(35 * 100 + 35) * 4], 255);
    const edge = dst.data[(13 * 100 + 13) * 4]; assert.ok(edge >= 0 && edge <= 255);
});
test('fillCover deckt ab und schneidet mittig', () => {
    const s = I.create(10, 20, [9, 9, 9]); const r = I.fillCover(s, 40, 10);
    assert.strictEqual(r.w, 40); assert.strictEqual(r.h, 10); assert.strictEqual(r.data[3], 255);
});

// --- extra cases ---
test('create: Größe, Farbe, Alpha 255, Standard schwarz', () => {
    const a = I.create(3, 2); assert.strictEqual(a.data.length, 24); assert.deepStrictEqual(Array.from(a.data.slice(20)), [0, 0, 0, 255]);
});
test('resize: starkes Verkleinern mittelt (Halbieren), Vergrößern ist weich', () => {
    const s = I.create(64, 64, [0, 0, 0]);
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) if ((x + y) & 1) s.data[(y * 64 + x) * 4] = 255;
    const r = I.resize(s, 8, 8);
    for (let i = 0; i < r.data.length; i += 4) assert.ok(Math.abs(r.data[i] - 128) < 10, 'checker averages: ' + r.data[i]);
    const e = I.create(2, 1, [0, 0, 0]); e.data[4] = 255;
    const up = I.resize(e, 40, 1);
    let steps = 0; for (let x = 1; x < 40; x++) if (up.data[x * 4] !== up.data[(x - 1) * 4]) steps++;
    assert.ok(steps > 10, 'smooth ramp, steps=' + steps);
    assert.ok(up.data[0] < 20 && up.data[39 * 4] > 235);
});
test('cropSquare schneidet mittig', () => {
    const s = I.create(30, 10, [0, 0, 0]);
    for (let y = 0; y < 10; y++) for (let x = 10; x < 20; x++) s.data[(y * 30 + x) * 4 + 1] = 200;
    const c = I.cropSquare(s);
    assert.strictEqual(c.w, 10); assert.strictEqual(c.h, 10);
    for (let i = 0; i < c.data.length; i += 4) assert.strictEqual(c.data[i + 1], 200);
    const q = I.create(5, 5); assert.strictEqual(I.cropSquare(q).w, 5);
});
test('rrCoverage: innen 1, außen 0, Ecke dazwischen', () => {
    assert.strictEqual(I.rrCoverage(50, 50, 0, 0, 100, 100, 20), 1);
    assert.strictEqual(I.rrCoverage(-5, 50, 0, 0, 100, 100, 20), 0);
    assert.strictEqual(I.rrCoverage(0.5, 0.5, 0, 0, 100, 100, 20), 0);
    const c = I.rrCoverage(5.86, 5.86, 0, 0, 100, 100, 20); // on the arc
    assert.ok(c > 0.2 && c < 0.8, String(c));
    assert.strictEqual(I.rrCoverage(0.5, 50, 0, 0, 100, 100, 20), 1);
});
test('vignette dunkelt den Rand, nicht die Mitte; bottomShade dunkelt unten', () => {
    const v = I.create(101, 101, [200, 200, 200]); I.vignette(v, 0.5);
    assert.ok(v.data[(50 * 101 + 50) * 4] >= 195);
    assert.ok(v.data[0] < 150);
    const b = I.create(10, 100, [200, 200, 200]); I.bottomShade(b, 0.5);
    assert.strictEqual(b.data[(20 * 10) * 4], 200);
    assert.ok(b.data[(99 * 10) * 4] <= 105 && b.data[(99 * 10) * 4] >= 95);
    assert.ok(b.data[(70 * 10) * 4] < 200 && b.data[(70 * 10) * 4] > 100);
});
test('shadow: dunkelt unter dem Rechteck, weich zum Rand, fern unverändert', () => {
    const s = I.create(200, 200, [200, 200, 200]);
    I.shadow(s, 50, 50, 100, 10, 20, 0.6);
    const at = (x, y) => s.data[(y * 200 + x) * 4];
    assert.ok(at(100, 100) < 100, 'center dark ' + at(100, 100));
    assert.strictEqual(at(2, 2), 200);
    assert.ok(at(150, 100) > at(100, 100) && at(150, 100) < 200, 'soft edge');
    assert.strictEqual(s.data[3], 255);
});
test('paste skaliert nicht, mischt Ecke geglättet und bleibt deckend', () => {
    const dst = I.create(60, 60, [0, 0, 0]), src = I.create(40, 40, [255, 255, 255]);
    I.paste(dst, src, 10, 10, 10);
    let partial = 0;
    for (let y = 10; y < 20; y++) for (let x = 10; x < 20; x++) { const v = dst.data[(y * 60 + x) * 4]; if (v > 0 && v < 255) partial++; }
    assert.ok(partial >= 4, 'antialiased corner pixels: ' + partial);
    assert.strictEqual(dst.data[(5 * 60 + 5) * 4], 0);
    for (let i = 3; i < dst.data.length; i += 4) assert.strictEqual(dst.data[i], 255);
    // clipped at the border does not throw
    I.paste(dst, src, 40, -10, 10);
});
