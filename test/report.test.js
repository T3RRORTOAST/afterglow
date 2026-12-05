'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, assert, app, kit, writePreview } = require('./h');
const report = app('report');
const { drawDiag } = app('diag');
const { Media } = app('media');
const { Covers } = app('cover');
const { Recorder, play } = kit('record');
const { Canvas } = kit('canvas');
const G = kit('gauges');
const themes = kit('themes');

const SECRET = 'Geheimes Lied';
function src(extra) {
    const media = new Media({ log: { info() {}, warn() {}, error() {} } });
    media.source = 'live'; media.iface = 'ok';
    media.onMeta({ firstLineText: 'Jemand', firstLineType: 1, secondLineText: SECRET, secondLineType: 3, threeRowText: 'Album', uiType: 0, trackId: 1 });
    const info = { version: '9.9.9', startedAt: Date.now() - 65000, mode: () => 'GPU-Vollbild', renderer: () => 'mgu-render/1: Touch' };
    return Object.assign({ media, covers: new Covers({ maxScenes: 1 }), info, probe: null, hmi: null, dir: null, lastWrite: null }, extra || {});
}

test('report: fünf Seiten, je höchstens 12 Zeilen, nur Texte', () => {
    const many = []; for (let i = 0; i < 30; i++) many.push(['k' + i, i]);
    const ps = report.pages(src({ probe: { rows: () => many }, hmi: { rows: () => [['Kachel', 'groß']] } }));
    assert.deepStrictEqual(ps.map((p) => p.name), report.NAMES);
    ps.forEach((p) => {
        assert.ok(p.rows.length >= 1 && p.rows.length <= report.ROWS, p.name);
        p.rows.forEach((r) => { assert.strictEqual(typeof r[0], 'string'); assert.strictEqual(typeof r[1], 'string'); });
    });
    assert.strictEqual(ps[2].rows[11][1], '11');
    assert.deepStrictEqual(ps[3].rows, [['Kachel', 'groß']]);
    assert.ok(/1 min|65 s/.test(ps[4].rows[1][1]), ps[4].rows[1][1]);
});

test('report: ohne Probe/Scan Platzhalter, ein Fehler im Modul bleibt auf seiner Seite', () => {
    let ps = report.pages(src());
    assert.ok(/nicht aktiv/.test(ps[2].rows[0][1]) && /nicht aktiv/.test(ps[3].rows[0][1]));
    ps = report.pages(src({ probe: { rows: () => { throw new Error('kaputt'); } } }));
    assert.deepStrictEqual(ps[2].rows, [['Fehler', 'Probe: kaputt']]);
    assert.ok(ps[0].rows.length > 5);
});

test('report: Datei json+txt, ohne Titel, ohne Datenordner kein Absturz', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'np-rep-'));
    const s = src({ dir, probe: { rows: () => [['CarPlay', 'erreichbar']], brief: () => ({ sources: 3 }) }, hmi: { state: 'fertig', report: { v: 1, ok: true }, rows: () => [] } });
    const r = await report.write(dir, s);
    assert.ok(r.ok && r.bytes > 100, JSON.stringify(r));
    const j = JSON.parse(fs.readFileSync(path.join(dir, 'diagnose.json'), 'utf8'));
    assert.strictEqual(j.version, '9.9.9'); assert.deepStrictEqual(j.probe, { sources: 3 }); assert.deepStrictEqual(j.hmiScan, { v: 1, ok: true });
    const txt = fs.readFileSync(path.join(dir, 'diagnose.txt'), 'utf8');
    assert.ok(/== 3\/5 Schnittstellen ==\nCarPlay: erreichbar/.test(txt), txt);
    assert.ok(txt.indexOf(SECRET) < 0 && JSON.stringify(j).indexOf(SECRET) < 0);
    assert.ok(!fs.existsSync(path.join(dir, 'diagnose.json.tmp')));
    const none = await report.write(null, s);
    assert.ok(!none.ok && none.error);
    const bad = await report.write(path.join(dir, 'gibt-es-nicht'), s);
    assert.ok(!bad.ok && bad.error === 'ENOENT', JSON.stringify(bad));
});

test('diag: Seite unter der Reiterleiste, Fußzeile rechts unten', () => {
    const rec = new Recorder(1600, 520), calls = [];
    const orig = rec.text.bind(rec);
    rec.text = function (str, x, y, size, c, opts) { calls.push({ str: String(str), x, y, opts: opts || {} }); return orig(str, x, y, size, c, opts); };
    const ps = report.pages(src());
    G.frame(rec, themes.theme(), ps.map((p) => p.name), 2, []);
    assert.strictEqual(rec.tabRects.length, 5);
    drawDiag(rec, 1600, 520, ps[0].rows, { top: G.TOP, title: 'Diagnose · Quelle', foot: 'Now Playing 9.9.9 · Seite 1/5' });
    const title = calls.filter((c) => c.str === 'Diagnose · Quelle')[0], foot = calls.filter((c) => /Seite 1\/5/.test(c.str))[0];
    assert.strictEqual(title.y, G.TOP + 56);
    assert.strictEqual(foot.opts.align, 'right'); assert.ok(foot.y > 500);
    calls.filter((c) => c.opts.font === 'np_med').forEach((c) => assert.ok(c.y < 520 - 30 + 1, c.str));
    const cv = new Canvas(1600, 520); play(rec.words(), cv);
    writePreview('diag-tabs', cv);
});
