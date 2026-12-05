'use strict';
const { test, assert, app } = require('./h');
const f = app('fmt');

test('fmtTime', () => {
    assert.strictEqual(f.fmtTime(0), '0:00');
    assert.strictEqual(f.fmtTime(94500), '1:34');
    assert.strictEqual(f.fmtTime(3723000), '1:02:03');
    assert.strictEqual(f.fmtTime(null), '');
    assert.strictEqual(f.fmtTime(-5), '');
    assert.strictEqual(f.fmtTime(NaN), '');
});
test('asciiFold', () => {
    assert.strictEqual(f.asciiFold('Für Älteste ßüö'), 'Fuer Aelteste ssueoe');
    assert.strictEqual(f.asciiFold('Beyoncé – Déjà vu…'), 'Beyonce - Deja vu...');
    assert.strictEqual(f.asciiFold('„Hallo“  ‘x’'), '"Hallo" \'x\'');
    assert.strictEqual(f.asciiFold('日本 abc'), 'abc');
    assert.strictEqual(f.asciiFold(null), '');
});
test('fit', () => {
    const m = (s) => Array.from(s).length * 10;
    assert.strictEqual(f.fit(m, 'kurz', 100), 'kurz');
    const r = f.fit(m, 'ein sehr langer Titel', 100);
    assert.ok(m(r) <= 100 && r.slice(-1) === '…', r);
    assert.strictEqual(f.fit(m, 'abc', 5), '');
});
test('clamp und ease', () => {
    assert.strictEqual(f.clamp(5, 0, 1), 1);
    assert.strictEqual(f.ease(0), 0);
    assert.strictEqual(f.ease(1), 1);
    assert.ok(Math.abs(f.ease(0.5) - 0.5) < 1e-9);
});
