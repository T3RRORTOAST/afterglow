'use strict';
const { test, assert, app } = require('./h');
const { Players, MP, INSTANCES, parseItems, parseTime, parseState, verdict } = app('players');

const items = (title, artist, extra) => [
    { key: 'ITEM_ID', value: { numeric: 7 } },
    { key: 'TITLE', value: { stringValue: title } },
    { key: 'ARTIST', value: { stringValue: artist } },
    { key: 'ALBUM', value: { stringValue: 'Alb' } },
].concat(extra || []);
const clock = () => { let t = 1000; return { now: () => t, add: (ms) => { t += ms; } }; };
/** fs with one file */
function fakeFs(files) {
    const reads = [];
    return {
        reads,
        stat(f, cb) { setImmediate(() => (files[f] ? cb(null, { isFile: () => true, size: files[f].length }) : cb(Object.assign(new Error('x'), { code: files[f] === null ? 'EACCES' : 'ENOENT' })))); },
        readFile(f, cb) { reads.push(f); setImmediate(() => (files[f] ? cb(null, files[f]) : cb(Object.assign(new Error('x'), { code: 'EACCES' })))); },
    };
}
const tick = () => new Promise((r) => setTimeout(r, 5));
/** wait (at most 1 s) until ok() */
async function until(ok) { for (let i = 0; i < 200 && !ok(); i++) await tick(); }

test('players: Metadaten, Zeit und Zustand lesen (Namen oder Zahlen)', () => {
    const m = parseItems(items('T', 'A', [{ key: 17, value: { stringValue: '/var/x/cover.jpg' } }, { key: 'COVER_SIZE', value: { numeric: 58650 } }]));
    assert.deepStrictEqual(m, { title: 'T', artist: 'A', album: 'Alb', itemId: '7', coverFile: '/var/x/cover.jpg', coverSize: 58650 });
    assert.strictEqual(parseItems([{ key: 3, value: 'X' }]).title, 'X');
    assert.strictEqual(parseItems({}), null);
    assert.deepStrictEqual(parseTime({ elapsed: 160015, total: 537002 }), { elapsedMs: 160015, totalMs: 537002 });
    assert.deepStrictEqual(parseTime({ elapsed: 0xFFFFFFFF, total: 0 }), { elapsedMs: null, totalMs: null });
    assert.strictEqual(parseState('PLAYER_STATE_PLAY'), 'play');
    assert.strictEqual(parseState('PLAYER_STATE_PAUSE'), 'pause');
    assert.strictEqual(parseState(4), 'ffwd');
    assert.strictEqual(parseState('PLAYER_STATE_FAST_BACKWARD'), 'fbwd');
    assert.strictEqual(parseState(null), 'unknown');
    assert.strictEqual(verdict({ EntError: 'OK' }), 'OK');
    assert.strictEqual(verdict({ EntError: 'NOT_SUPPORTED' }), 'NOT_SUPPORTED');
    assert.strictEqual(verdict(undefined), 'OK');
    assert.strictEqual(verdict(3), 'ERROR_3');
});

test('players: die spielende Quelle wird gezeigt, sonst die zuletzt gespielte', () => {
    const c = clock(), pl = new Players({ now: c.now, fs: fakeFs({}) });
    assert.strictEqual(pl.snapshot(), null);
    pl._put('ExternalDeviceBtB', 'currentItemMetadata', items('Old', 'B'));
    pl._put('ExternalDeviceBtA', 'currentItemMetadata', items('Now', 'A'));
    pl._put('ExternalDeviceBtA', 'playerState', 'PLAYER_STATE_PLAY');
    pl._put('ExternalDeviceBtA', 'currentItemTime', { elapsed: 5000, total: 100000 });
    let s = pl.snapshot();
    assert.strictEqual(s.instance, 'ExternalDeviceBtA');
    assert.strictEqual(s.playing, true);
    assert.strictEqual(s.elapsedMs, 5000);
    assert.strictEqual(s.timeAt, 1000);
    c.add(1000);
    pl._put('ExternalDeviceBtA', 'playerState', 'PLAYER_STATE_PAUSE');
    assert.strictEqual(pl.snapshot().instance, 'ExternalDeviceBtA');   // played last
    pl._put('ExternalDeviceBtB', 'playerState', 1);
    s = pl.snapshot();
    assert.strictEqual(s.instance, 'ExternalDeviceBtB');
    assert.strictEqual(s.title, 'Old');
    pl._put('Unbekannt', 'playerState', 1);                             // not watched: ignored
    assert.strictEqual(pl.snapshot().instance, 'ExternalDeviceBtB');
});

test('players: start abonniert die Quellen mit drei Feldern, Rohwerte gehen an onRaw', async () => {
    const calls = [];
    const signals = { watch(iface, inst, handlers) { calls.push([iface, inst, Object.keys(handlers).sort()]); return Promise.resolve({ available: true, proxy: { inst } }); } };
    const pl = new Players({ signals });
    const raw = []; pl.onRaw = (i, f) => raw.push(i + '.' + f);
    await pl.start();
    assert.deepStrictEqual(calls.map((x) => x[1]), INSTANCES);
    calls.forEach((x) => { assert.strictEqual(x[0], MP); assert.deepStrictEqual(x[2], ['currentItemMetadata', 'currentItemTime', 'playerState']); });
    pl._put('ExternalDeviceBtA', 'playerState', 1);
    assert.deepStrictEqual(raw, ['ExternalDeviceBtA.playerState']);
});

test('players: Cover-Datei einmal je Lied lesen; Fehler mit Code und Ordner, ohne Dateinamen im Log', async () => {
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1]);
    const fs = fakeFs({ '/var/opt/bt/cover_a.jpg': jpg, '/var/opt/locked/c.jpg': null });
    const logs = [];
    const pl = new Players({ fs, log: { info: (m) => logs.push(m), warn: (m) => logs.push(m) } });
    const got = []; pl.on('cover', (x) => got.push(x));
    pl._put('ExternalDeviceBtA', 'currentItemMetadata', items('Song', 'Band', [{ key: 'COVER_FILE', value: { stringValue: '/var/opt/bt/cover_a.jpg' } }]));
    pl._put('ExternalDeviceBtA', 'playerState', 1);
    await until(() => got.length);
    assert.strictEqual(got.length, 1);
    assert.strictEqual(got[0].bytes.length, 5);
    assert.strictEqual(got[0].tkey, pl.snapshot().tkey);
    assert.strictEqual(fs.reads.length, 1);                              // the second update did not read again
    pl._put('ExternalDeviceBtA', 'currentItemMetadata', items('Locked', 'Band', [{ key: 'COVER_FILE', value: { stringValue: '/var/opt/locked/c.jpg' } }]));
    await until(() => pl.stats().lastCoverError);
    const st = pl.stats();
    assert.strictEqual(st.counts.coverReads, 1);
    assert.strictEqual(st.lastCoverError.code, 'EACCES');
    assert.strictEqual(st.lastCoverError.dir, '/var/opt/locked');
    assert.ok(logs.some((l) => /EACCES in \/var\/opt\/locked/.test(l)));
    assert.ok(!logs.some((l) => /c\.jpg|cover_a|Song|Locked|Band/.test(l)), logs.join(' | '));
});

test('players: Tasten als PRESS und RELEASE, Spulen mit setTime, an die gezeigte Quelle', async () => {
    const sent = [];
    const signals = {
        watch: (iface, inst) => Promise.resolve({ available: true, proxy: { inst } }),
        call: (p, method, params) => { sent.push([p.inst, method, params]); return Promise.resolve({ EntError: 'OK' }); },
    };
    const pl = new Players({ signals, fs: fakeFs({}) });
    assert.strictEqual(await pl.button('ITEM_NEXT'), 'KEINE_QUELLE');
    await pl.start();
    pl._put('ExternalDeviceBtA', 'currentItemMetadata', items('S', 'A'));
    pl._put('ExternalDeviceBtA', 'playerState', 'PLAYER_STATE_PLAY');
    assert.strictEqual(await pl.button('ITEM_NEXT'), 'OK');
    assert.strictEqual(await pl.seek(123456.4), 'OK');
    assert.deepStrictEqual(sent, [
        ['ExternalDeviceBtA', 'sendButtonEvent', { button: 'ITEM_NEXT', action: 'PRESS' }],
        ['ExternalDeviceBtA', 'sendButtonEvent', { button: 'ITEM_NEXT', action: 'RELEASE' }],
        ['ExternalDeviceBtA', 'setTime', { newTimeElapsed: 123456 }],
    ]);
    signals.call = () => Promise.resolve({ EntError: 'NOT_SUPPORTED' });
    assert.strictEqual(await pl.button('PAUSE'), 'NOT_SUPPORTED');
    signals.call = () => Promise.reject(new Error('timeout'));
    assert.strictEqual(await pl.button('PLAY'), 'timeout');
    const st = pl.stats();
    assert.strictEqual(st.counts.callErrors, 3);                       // (with the first one: no source yet)
    assert.strictEqual(st.lastCall.verdict, 'timeout');
});

test('players.js: nur sendButtonEvent und setTime, kein Setter, kein Schreiben', () => {
    const fs = require('fs'), path = require('path');
    const src = fs.readFileSync(path.join(__dirname, '..', 'apps', 'gs_nowplaying', 'players.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    ['setValue', 'signals.set', 'writeFile', 'appendFile', 'unlink', 'rename', 'child_process', 'callMethod'].forEach((w) => assert.ok(src.indexOf(w) < 0, 'players.js uses ' + w));
    const methods = src.match(/'(sendButtonEvent|setTime|setPlaybackSpeed|setCurrentItem\w*|playFile|setPlaylist|sendTouchEvent)'/g) || [];
    assert.deepStrictEqual(Array.from(new Set(methods)).sort(), ["'sendButtonEvent'", "'setTime'"]);
});
