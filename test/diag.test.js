'use strict';
const { test, assert, app, kit, writePreview } = require('./h');
const { drawDiag } = app('diag');
const { Recorder, play } = kit('record');
const { Canvas } = kit('canvas');
test('diag zeichnet Zeilen', () => {
    const rec = new Recorder(1600, 520);
    drawDiag(rec, 1600, 520, [['Schnittstelle', 'ok'], ['Quelle', 'live'], ['Letztes Cover', '48213 B, jpeg (ffd8ffe0)'], ['Renderer', 'GPU']]);
    const cv = new Canvas(1600, 520); play(rec.words(), cv);
    let lit = 0; for (let i = 0; i < cv.d.length; i += 4 * 13) if (cv.d[i] > 150) lit++;
    assert.ok(lit > 50);
    writePreview('diag', cv);
});

test('diag: Überschrift, literal, Zeilenhöhe und Schriftgröße', () => {
    const rows = [];
    for (let i = 0; i < 12; i++) rows.push(['Zeile ' + i, 'Wert ' + i]);
    const rec = new Recorder(1200, 600), calls = [];
    const orig = rec.text.bind(rec);
    rec.text = function (str, x, y, size, c, opts) { calls.push({ str: String(str), y, size, opts: opts || {} }); return orig(str, x, y, size, c, opts); };
    drawDiag(rec, 1200, 600, rows);
    assert.strictEqual(calls[0].str, 'Now Playing · Diagnose');
    assert.strictEqual(calls[0].opts.font, 'np_bold');
    calls.forEach((c) => assert.strictEqual(c.opts.literal, true, c.str));
    const rowH = Math.min(44, (600 - 90) / rows.length);
    const label = calls.filter((c) => c.str === 'Zeile 3')[0], value = calls.filter((c) => c.str === 'Wert 3')[0];
    assert.strictEqual(label.opts.font, 'np_label'); assert.strictEqual(value.opts.font, 'np_med');
    assert.ok(Math.abs(label.size - rowH * 0.55) < 1e-6, String(label.size));
    const l4 = calls.filter((c) => c.str === 'Zeile 4')[0];
    assert.ok(Math.abs(l4.y - label.y - rowH) < 1e-6);
    // everything inside the page
    calls.forEach((c) => assert.ok(c.y <= 600, c.str));
});

test('diag: lange Werte werden gekürzt, leere Liste geht', () => {
    const rec = new Recorder(800, 300), calls = [];
    const orig = rec.text.bind(rec);
    rec.text = function (str, x, y, size, c, opts) { const w = orig(str, x, y, size, c, opts); calls.push({ str: String(str), x, w }); return w; };
    drawDiag(rec, 800, 300, [['Fehler', new Array(60).join('Größe ')]]);
    const v = calls[calls.length - 1];
    assert.ok(/…$/.test(v.str), v.str);
    assert.ok(v.x + v.w <= 800, String(v.x + v.w));
    drawDiag(new Recorder(800, 300), 800, 300, []);
});
