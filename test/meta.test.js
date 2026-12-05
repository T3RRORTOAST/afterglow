'use strict';
const { test, assert, app } = require('./h');
const m = app('meta');
test('meta: typisierte Zeilen', () => {
    const r = m.parseMeta({ firstLineText: ' M83 ', firstLineType: 1, secondLineText: 'Midnight City', secondLineType: 'TITLE', threeRowText: 'Hurry Up', trackId: 7 });
    assert.deepStrictEqual(r, { title: 'Midnight City', artist: 'M83', album: 'Hurry Up', trackId: 7 });
});
test('meta: ohne Typen', () => {
    assert.deepStrictEqual(m.parseMeta({ firstLineText: 'T', secondLineText: 'A' }), { title: 'T', artist: 'A', album: '', trackId: null });
});
test('meta: kein Objekt', () => { assert.strictEqual(m.parseMeta(null), null); });
test('meta: Namen mit Praefix, Album erkannt, threeRowText nicht ueberschreibend', () => {
    const r = m.parseMeta({ firstLineText: 'Album X', firstLineType: 'LINE_TYPE_ALBUM', secondLineText: 'Song', secondLineType: 'line_type_title', threeRowText: 'Anderes', trackId: '12' });
    assert.deepStrictEqual(r, { title: 'Song', artist: '', album: 'Album X', trackId: '12' });
});
test('meta: Nicht-Strings werden leer', () => {
    const r = m.parseMeta({ firstLineText: 42, firstLineType: 3, secondLineText: null, secondLineType: 1, threeRowText: '  ' });
    assert.deepStrictEqual(r, { title: '', artist: '', album: '', trackId: null });
});
test('progress: Sekunden und ms', () => {
    assert.deepStrictEqual(m.parseProgress({ elapsed: 94, total: 243, hasProgress: true }), { elapsedMs: 94000, totalMs: 243000, has: true });
    assert.deepStrictEqual(m.parseProgress({ elapsed: 94000, total: 243000 }), { elapsedMs: 94000, totalMs: 243000, has: true });
});
test('progress: ungültige Werte', () => {
    const r = m.parseProgress({ elapsed: 0xFFFFFFFF, total: 30000000, hasProgress: true });
    assert.strictEqual(r.elapsedMs, null); assert.strictEqual(r.totalMs, null); assert.strictEqual(r.has, false);
});
test('progress: negativ, hasProgress false, kein Objekt', () => {
    const r = m.parseProgress({ elapsed: -1, total: 200, hasProgress: false });
    assert.deepStrictEqual(r, { elapsedMs: null, totalMs: 200000, has: false });
    assert.strictEqual(m.parseProgress(undefined), null);
});
test('sink', () => { assert.ok(m.isRearSink(1) && m.isRearSink('FOND_RIGHT') && !m.isRearSink(0) && !m.isRearSink('FRONT')); });
test('sink: weitere Formen', () => {
    assert.ok(m.isRearSink(2) && m.isRearSink('fond_left') && m.isRearSink('SINK_FOND'));
    assert.ok(!m.isRearSink(undefined) && !m.isRearSink(null) && !m.isRearSink(3) && !m.isRearSink('CID'));
});
