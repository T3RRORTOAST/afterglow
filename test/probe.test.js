'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, assert, app } = require('./h');

const P = app('probe.js');
const MP = 'de.bmw.infotainment.entertainment.mediaplayer.MediaPlayer';
const CPM = 'de.bmw.infotainment.a4a.carplay.CarPlayManager';
const HMS = 'de.bmw.infotainment.hmi.hmimediastate.HmiMediaState';
const DMP = 'de.bmw.infotainment.entertainment.dynamicmediaplayer.DynamicMediaPlayer';

// words that must never reach the log
const SECRET = ['Lied Y', 'Interpret X', 'Album Z', 'Anderes Lied', 'HMI Titel', 'HMI Künstler', 'Geheim'];

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'np-probe-'));
function file(name, obj) {
    const p = path.join(TMP, name);
    fs.writeFileSync(p, typeof obj === 'string' ? obj : JSON.stringify(obj));
    return p;
}
const rs = { getter: { id: 1 }, notifier: { id: 32769 } };
const CAT = file('catalog.json', {
    interfaces: {
        [MP]: { fields: { currentItemMetadata: rs, currentItemTime: rs, playerState: rs, currentItemId: { notifier: {} }, playbackSpeed: { notifier: {} },
            currentItemPosition: rs, coverArtPath: { getter: { id: 0 }, notifier: {} } }, methods: { playFile: {} } },
        [CPM]: { fields: { projectedGuidanceActive: rs, projectedGuidanceMetadataAvailable: rs } },
        [HMS]: { fields: { playerMetadata: rs, trackProgress: rs, coverArt: rs, mainMenuMetadata: rs } },
        [DMP]: { fields: { nowPlayingInfo: rs, volume: rs } },
        'de.bmw.infotainment.navigation.guiding.Guidance': { fields: { currentRoad: rs } },
        'de.bmw.infotainment.misc.Unrelated': { fields: { foo: rs } },
    },
    instanceIDs: {
        [MP]: { OapGenericMedia: 9, CarPlayMedia: 1, UsbMassStorage1: 4, ExternalDeviceBtA: 2, ExternalDeviceBtB: 3, OapGenericOverlay: 10 },
        [CPM]: { CarPlayManagerInst1: 1 },
        [HMS]: { HMI_CID: 1, HMI_RSE: 2 },
    },
});
const NO_MISSING = path.join(TMP, 'none.json');

/** ctx.signals as the kit has it, behind a Proxy that records every property access (as main.test.js does). */
function fakeSignals(o) {
    o = o || {};
    const subs = [];
    const used = [];
    const subUsed = [];
    const base = {
        hasNative: () => true,
        watch: (iface, inst, handlers, log, opts) => {
            if (o.missing && o.missing.test(iface)) {
                return Promise.resolve({ iface, available: false, proxy: null, error: 'Error: no SOME/IP config for ' + iface + ' (add it to app.json "signals")', shutdown: () => Promise.resolve() });
            }
            if (o.throws && o.throws.test(iface + '/' + inst)) return Promise.reject(new Error('buildProxy failed'));
            const later = (x) => (o.delay ? new Promise((r) => setTimeout(() => r(x), o.delay)) : Promise.resolve(x));
            const raw = { iface, available: o.avail ? o.avail(iface, inst) : true, proxy: null, error: null, closed: false };
            raw.shutdown = () => { raw.closed = true; return Promise.resolve(); };
            const sub = new Proxy(raw, { get: (t, k) => { subUsed.push(String(k)); return t[k]; }, set: (t, k) => { subUsed.push('SET ' + String(k)); return false; } });
            subs.push({ iface, inst, handlers, opts, raw });
            return later(sub);
        },
    };
    const signals = new Proxy(base, {
        get: (t, k) => { used.push(String(k)); return t[k]; },
        set: (t, k) => { used.push('SET ' + String(k)); return false; },
    });
    return { signals, subs, used, subUsed, h: (iface, inst) => subs.filter((s) => s.iface === iface && s.inst === inst)[0].handlers };
}
function fakeLog() {
    const lines = [];
    const add = (lvl) => (m) => lines.push(lvl + ' ' + m);
    return { lines, log: { info: add('I'), warn: add('W'), error: add('E') } };
}
function clock(start) {
    let t = start || 1000000;
    const f = () => t;
    f.by = (ms) => { t += ms; };
    return f;
}
function noSecrets(lines) {
    const all = lines.join('\n');
    SECRET.forEach((s) => assert.ok(all.indexOf(s) < 0, 'log has "' + s + '":\n' + all));
}
const meta = (title, artist, album, cover) => [
    { key: 'TITLE', value: { stringValue: title } }, { key: 'ARTIST', value: { stringValue: artist } },
    { key: 'ALBUM', value: { stringValue: album } }].concat(cover ? [{ key: 'COVER_FILE', value: { stringValue: cover } }] : []);

test('probe: abonniert nur lesend die erklärten Felder, Quellen aus dem Katalog', async () => {
    const f = fakeSignals();
    const L = fakeLog();
    const p = new P.Probe(f.signals, L.log, { catalog: CAT, missingFile: NO_MISSING, now: clock() });
    await p.start();
    const mp = f.subs.filter((s) => s.iface === MP).map((s) => s.inst);
    assert.deepStrictEqual(mp, ['ExternalDeviceBtA', 'ExternalDeviceBtB', 'CarPlayMedia', 'UsbMassStorage1'], 'Bluetooth first, no OapGeneric channels');
    assert.deepStrictEqual(f.subs.filter((s) => s.iface === CPM).map((s) => s.inst), ['CarPlayManagerInst1']);
    assert.ok(!f.subs.some((s) => s.iface === HMS || s.iface === DMP), 'HmiMediaState is main.js\'s, DynamicMediaPlayer catalog only');
    f.subs.forEach((s) => {
        const t = P.TARGETS.filter((x) => x.iface === s.iface)[0];
        assert.deepStrictEqual(Object.keys(s.handlers).sort(), Object.keys(t.fields).sort());
        assert.ok(!s.opts || !s.opts.pollMs, 'no re-read timer (the kit cannot stop it)');
    });
    // only watch() on ctx.signals; on a subscription only what the kit sets
    assert.deepStrictEqual(f.used.filter((k) => k !== 'watch'), []);
    assert.deepStrictEqual(f.subUsed.filter((k) => ['then', 'available', 'error', 'shutdown'].indexOf(k) < 0), []);
    assert.ok(p.status().filter((s) => s.iface === 'MediaPlayer').every((s) => s.available && s.fields === 5 && s.error === ''));
    p.stop();
    assert.ok(f.subs.every((s) => s.raw.closed), 'stop() shuts every subscription');
    assert.deepStrictEqual(f.used.filter((k) => k !== 'watch'), []);
    assert.deepStrictEqual(f.subUsed.filter((k) => ['then', 'available', 'error', 'shutdown'].indexOf(k) < 0), []);
});

test('probe: track() je Quelle, neueste zuerst (MediaPlayer, HmiMediaState über feed, Sekunden)', async () => {
    const now = clock();
    const f = fakeSignals();
    const L = fakeLog();
    const p = new P.Probe(f.signals, L.log, { catalog: CAT, missingFile: NO_MISSING, now });
    await p.start();
    const bt = f.h(MP, 'ExternalDeviceBtA');
    bt.currentItemMetadata(meta('Lied Y', 'Interpret X', 'Album Z', '/nicht/da/cover.jpg'));
    bt.currentItemTime({ elapsed: 61000, total: 200000 });
    bt.playerState('PLAYER_STATE_PLAY');
    now.by(1000);
    const cp = f.h(MP, 'CarPlayMedia');
    cp.currentItemMetadata(meta('Anderes Lied', 'Geheim', '', null));
    cp.currentItemTime({ elapsed: 30, total: 180 });               // seconds on an older unit
    now.by(1000);
    // HmiMediaState: values main.js got; a cover's first chunk carries the PNG header
    p.feed(HMS, 'HMI_CID', 'playerMetadata', { firstLineText: 'HMI Künstler', firstLineType: 1, secondLineText: 'HMI Titel', secondLineType: 3, threeRowText: '', uiType: 0, trackId: 5 });
    p.feed(HMS, 'HMI_CID', 'trackProgress', { elapsed: 10, total: 100, hasProgress: true });
    const png = Buffer.alloc(4000); png.write('\x89PNG', 0, 'latin1');
    p.feed(HMS, 'HMI_CID', 'coverArt', { coverArt: png, offset: 0, totalSize: 9000, coverArtId: 1, trackId: 5, sink: 0 });
    p.feed(HMS, 'HMI_CID', 'coverArt', { coverArt: Buffer.alloc(5000), offset: 4000, totalSize: 9000, coverArtId: 1, trackId: 5, sink: 0 });
    const t = p.track();
    assert.deepStrictEqual(t.map((x) => x.from), ['HmiMediaState/HMI_CID', 'MediaPlayer/CarPlayMedia', 'MediaPlayer/ExternalDeviceBtA']);
    assert.deepStrictEqual(t[0], { from: 'HmiMediaState/HMI_CID', title: 'HMI Titel', artist: 'HMI Künstler', album: '', durationMs: 100000, positionMs: 10000,
        cover: { bytes: 9000, type: 'png' }, at: now() });
    assert.strictEqual(t[1].title, 'Anderes Lied');
    assert.strictEqual(t[1].durationMs, 180000);
    assert.strictEqual(t[1].positionMs, 30000);
    assert.strictEqual(t[1].cover, null);
    assert.deepStrictEqual(t[2], { from: 'MediaPlayer/ExternalDeviceBtA', title: 'Lied Y', artist: 'Interpret X', album: 'Album Z', durationMs: 200000, positionMs: 61000,
        cover: { bytes: null, type: 'jpeg' }, at: now() - 2000 });
    // a source that only says it is there carries nothing
    f.h(CPM, 'CarPlayManagerInst1').projectedGuidanceActive(false);
    assert.strictEqual(p.track().length, 3);
    const hms = p.status().filter((s) => s.iface === 'HmiMediaState')[0];
    assert.deepStrictEqual([hms.available, hms.fields, hms.updates], [true, 3, 4]);
    noSecrets(L.lines);
    assert.ok(L.lines.some((l) => /erster Wert MediaPlayer\/ExternalDeviceBtA\.currentItemMetadata/.test(l)), 'field names are logged');
});

test('probe: anderes Feld mit Titel und Position (nach Namen), keine Listenposition', () => {
    const p = new P.Probe(null, null, { catalog: CAT, missingFile: NO_MISSING, now: clock() });
    p._put('x.y.Other', '1', 'nowPlayingInfo', { songTitle: 'Lied Y', artistName: 'Interpret X', albumTitle: 'Album Z', duration: 200 });
    p._put('x.y.Other', '1', 'currentItemPosition', { position: 3, totalNumber: 9 });
    p._put('x.y.Other', '1', 'playTime', 42);
    const t = p.track()[0];
    assert.deepStrictEqual([t.from, t.title, t.artist, t.album, t.durationMs, t.positionMs], ['Other/1', 'Lied Y', 'Interpret X', 'Album Z', 200000, 42000]);
});

test('probe: fehlende Interfaces, Fehler, kein Katalog - start() läuft durch', async () => {
    const f = fakeSignals({ missing: /CarPlayManager/, throws: /ExternalDeviceBtB$/ });
    const L = fakeLog();
    const p = new P.Probe(f.signals, L.log, { catalog: path.join(TMP, 'kein-katalog.json'), missingFile: NO_MISSING, now: clock() });
    await p.start();
    const st = p.status();
    // without a catalog: the instances known from other cars
    assert.deepStrictEqual(st.filter((s) => s.iface === 'MediaPlayer').map((s) => s.instance), ['ExternalDeviceBtA', 'ExternalDeviceBtB', 'CarPlayMedia']);
    const cpm = st.filter((s) => s.iface === 'CarPlayManager')[0];
    assert.strictEqual(cpm.available, false);
    assert.ok(/no SOME\/IP config/.test(cpm.error));
    assert.strictEqual(st.filter((s) => s.instance === 'ExternalDeviceBtB')[0].error, 'buildProxy failed');
    assert.ok(st.filter((s) => s.instance === 'ExternalDeviceBtA')[0].available);
    assert.deepStrictEqual(p.catalog(), { path: path.join(TMP, 'kein-katalog.json'), error: 'ENOENT' });
    const dyn = st.filter((s) => s.iface === 'DynamicMediaPlayer')[0];
    assert.deepStrictEqual([dyn.available, dyn.error], [false, 'nur Katalog']);
    const rows = p.rows();
    assert.deepStrictEqual(rows[0], ['Quellen', '2 von 4 erreichbar, 2 Fehler']);
    assert.ok(rows.some((r) => r[0] === 'Katalog' && r[1] === 'ENOENT'));
    assert.ok(rows.some((r) => r[0] === 'CarPlay CarPlayManagerI…' && /^Fehler: /.test(r[1])));
    // no signals at all (emulator without SOME/IP) and a signals object that throws
    const q = new P.Probe(undefined, L.log, { catalog: CAT, missingFile: NO_MISSING });
    await q.start();
    assert.ok(q.status().filter((s) => s.iface !== 'DynamicMediaPlayer').every((s) => s.error === 'keine Signale'));
    const bad = new P.Probe({ get watch() { throw new Error('kaputt'); } }, L.log, { catalog: CAT, missingFile: NO_MISSING });
    await bad.start();
    assert.ok(L.lines.some((l) => /^E probe start: kaputt/.test(l)));
});

test('probe: vom Installer entferntes Interface wird nicht abonniert', async () => {
    const f = fakeSignals();
    const missing = file('missing.json', { [MP]: 'nur Diagnose', [CPM + ': instance CarPlayManagerInst1']: 'nur Diagnose' });
    const p = new P.Probe(f.signals, null, { catalog: CAT, missingFile: missing });
    await p.start();
    assert.ok(!f.subs.some((s) => s.iface === MP));
    assert.ok(p.status().filter((s) => s.iface === 'MediaPlayer').every((s) => s.error === 'vom Installer entfernt' && !s.available));
    assert.deepStrictEqual(p.brief().missing, { [MP]: 'nur Diagnose', [CPM + ': instance CarPlayManagerInst1']: 'nur Diagnose' });
});

test('probe: Fehler im Wert landet ohne Inhalt im Log', async () => {
    const f = fakeSignals();
    const L = fakeLog();
    const p = new P.Probe(f.signals, L.log, { catalog: CAT, missingFile: NO_MISSING });
    await p.start();
    const evil = {};
    Object.defineProperty(evil, 'title', { enumerable: true, get() { throw new TypeError('Lied Y'); } });
    f.h(MP, 'ExternalDeviceBtA').currentItemMetadata(evil);
    assert.ok(L.lines.some((l) => l === 'W probe: MediaPlayer.currentItemMetadata: TypeError'), L.lines.join('\n'));
    noSecrets(L.lines);
});

test('probe: stop() während start() schließt nachkommende Abos', async () => {
    const f = fakeSignals({ delay: 30 });
    const p = new P.Probe(f.signals, null, { catalog: CAT, missingFile: NO_MISSING });
    const done = p.start();
    await new Promise((r) => setTimeout(r, 50));      // the catalog is read, the first subscription is on its way
    p.stop();
    await done;
    assert.ok(f.subs.length >= 1 && f.subs.length < 5, 'stopped part way: ' + f.subs.length);
    assert.ok(f.subs.every((s) => s.raw.closed));
});

test('probe: rows() höchstens 12, kurz, deutsch', async () => {
    const many = {};
    for (let i = 0; i < 14; i++) many['ExternalDeviceBt' + i] = i + 1;
    const cat = file('many.json', { interfaces: { [MP]: { fields: {} }, [DMP]: { fields: { nowPlayingInfo: rs } } }, instanceIDs: { [MP]: many } });
    const f = fakeSignals({ avail: (i, n) => n !== 'ExternalDeviceBt7' });
    const p = new P.Probe(f.signals, null, { catalog: cat, missingFile: NO_MISSING, now: clock() });
    await p.start();
    assert.strictEqual(f.subs.filter((s) => s.iface === MP).length, 8, 'at most 8 MediaPlayer sources');
    f.h(MP, 'ExternalDeviceBt3').currentItemMetadata(meta('Ein sehr, sehr langer Liedtitel, der nicht passt', 'Interpret X', 'Album Z', null));
    f.h(MP, 'ExternalDeviceBt3').currentItemTime({ elapsed: 1000, total: 100000 });
    const rows = p.rows();
    assert.ok(rows.length <= 12, rows.length + ' rows');
    rows.forEach((r) => { assert.strictEqual(r.length, 2); assert.strictEqual(typeof r[0], 'string'); assert.strictEqual(typeof r[1], 'string'); assert.ok(r[0].length <= 24, r[0]); assert.ok(r[1].length <= 60, r[1]); });
    assert.deepStrictEqual(rows[1], ['MP ExternalDeviceBt3', 'T+ I+ P+ C- Ein sehr, sehr langer L…']);
    assert.deepStrictEqual(rows[0], ['Quellen', '8 von 9 erreichbar']);
    // sources with a song first, then those that answer; the one that doesn't is among "weitere" (counted in row 1)
    assert.deepStrictEqual(rows.filter((r) => r[0] === 'weitere')[0], ['weitere', '2 Quellen']);
    assert.ok(rows.some((r) => r[1] === 'erreichbar, keine Daten'));
    assert.deepStrictEqual(rows.filter((r) => r[0] === 'Katalog')[0], ['Katalog', '1 Kandidat von 2']);
    assert.deepStrictEqual(rows.filter((r) => r[0] === 'Kandidaten')[0], ['Kandidaten', 'DynamicMediaPlayer']);
});

test('probe: catalog() findet Kandidaten und Felder für die nächste Fassung', async () => {
    const p = new P.Probe(null, null, { catalog: CAT, missingFile: NO_MISSING });
    assert.deepStrictEqual(p.catalog(), { error: 'noch nicht gelesen' });
    await p.start();
    const c = p.catalog();
    assert.strictEqual(c.total, 6);
    // CarPlayManager too: projectedGuidanceMetadataAvailable names 'metadata' (a candidate list, not a verdict)
    assert.deepStrictEqual(c.candidates.slice().sort(), [MP, CPM, DMP, HMS].sort());
    const b = p.brief();
    const dyn = b.catalog.candidates.filter((x) => x.iface === DMP)[0];
    assert.deepStrictEqual(dyn.fields, [['nowPlayingInfo', 'rs']]);
    assert.deepStrictEqual(b.catalog.known[HMS].fields.map((x) => x[0]), ['playerMetadata', 'trackProgress', 'coverArt', 'mainMenuMetadata']);
    assert.deepStrictEqual(b.catalog.known[HMS].instances, ['HMI_CID', 'HMI_RSE']);
    // a getter with id 0 is none: only the notifier
    assert.deepStrictEqual(b.catalog.known[MP].fields.filter((x) => x[0] === 'coverArtPath')[0], ['coverArtPath', 's']);
    const ds = b.status.filter((s) => s.iface === 'DynamicMediaPlayer')[0];
    assert.deepStrictEqual([ds.fields, ds.error], [2, 'nur Katalog (vorhanden)']);
});

test('probe: brief() bleibt unter 32 KB, Texte gekürzt, Bytes als Länge und Kopf', async () => {
    // a big catalog: 600 interfaces that name titles
    const ifs = {};
    for (let i = 0; i < 600; i++) {
        const fields = {};
        for (let k = 0; k < 30; k++) fields['someVeryLongTrackTitleFieldName' + k] = rs;
        ifs['de.bmw.infotainment.entertainment.generated.MediaThing' + i] = { fields };
    }
    const cat = file('big.json', { interfaces: ifs });
    const f = fakeSignals();
    const p = new P.Probe(f.signals, null, { catalog: cat, missingFile: NO_MISSING });
    await p.start();
    const big = Buffer.alloc(2 * 1024 * 1024); big.write('\xff\xd8\xff\xe0', 0, 'latin1');
    const long = 'Lied Y ' + 'x'.repeat(5000);
    f.subs.forEach((s) => Object.keys(s.handlers).forEach((k) => s.handlers[k]({ title: long, art: big, list: new Array(500).fill(long) })));
    for (let i = 0; i < 30; i++) p.feed(HMS, 'HMI_CID', 'coverArt' + i, { coverArt: big, totalSize: big.length });
    const b = p.brief();
    const s = JSON.stringify(b);
    assert.ok(s.length <= 32000, 'brief ' + s.length + ' chars');
    assert.deepStrictEqual(JSON.parse(s).probe, 1);
    assert.ok(b.fields.length >= 10);
    // text only as its length, bytes as length + first 8 bytes
    const full = new P.Probe(null, null, { catalog: CAT, missingFile: NO_MISSING });
    full._put(MP, 'X', 'currentItemMetadata', { title: long, art: big });
    const fb = full.brief().fields[0];
    assert.strictEqual(fb.sample.title, '<Text 300>');
    assert.strictEqual(fb.sample.art, '<2097152 B ffd8ffe000000000>');
    assert.strictEqual(fb.shape, 'object{title:string,art:bytes[2097152]}');
    // the probe keeps no big value
    const kept = full.groups.get('MediaPlayer/X').fields.currentItemMetadata.value;
    assert.deepStrictEqual(kept.art, { __bytes: 2097152, head: 'ffd8ffe000000000' });
    assert.strictEqual(kept.title.length, 300);
});

test('probe: pickInstances und lite', () => {
    assert.deepStrictEqual(P.pickInstances(['UsbA', 'OapGenericMedia', 'CarPlayMedia', 'Radio', 'ExternalDeviceBtA', '*']), ['ExternalDeviceBtA', 'CarPlayMedia', 'UsbA', 'Radio']);
    assert.deepStrictEqual(P.lite({ a: new Array(100).fill(7) }), { a: { __bytes: 100, head: '0707070707070707' } });
    assert.deepStrictEqual(P.lite({ type: 'Buffer', data: [1, 2, 3] }), { __bytes: 3, head: '010203' });
    assert.deepStrictEqual(P.lite([1, 'a', null]), [1, 'a', null]);
});

test('probe: brief() enthält keine Titel, Interpreten, Alben oder Pfade (diagnose.json)', async () => {
    const f = fakeSignals();
    const p = new P.Probe(f.signals, null, { catalog: CAT, missingFile: NO_MISSING, now: clock() });
    await p.start();
    const bt = f.h(MP, 'ExternalDeviceBtA');
    bt.currentItemMetadata(meta('Lied Y', 'Interpret X', 'Album Z', '/var/media/Geheim/cover.jpg'));
    bt.currentItemTime({ elapsed: 61000, total: 200000 });
    bt.playerState('PLAYER_STATE_PLAY');
    f.h(MP, 'CarPlayMedia').currentItemMetadata({ songTitle: 'Anderes Lied', artistName: 'Geheim', type: 'Lied Y mit Leerzeichen' });
    p.feed(HMS, 'HMI_CID', 'playerMetadata', { firstLineText: 'HMI Künstler', firstLineType: 1, secondLineText: 'HMI Titel', secondLineType: 3, threeRowText: 'Album Z', uiType: 0, trackId: 5 });
    p.feed(HMS, 'HMI_CID', 'playerMetadata2', 'Lied Y');
    const s = JSON.stringify(p.brief());
    SECRET.concat(['/var/media', 'cover.jpg']).forEach((w) => assert.ok(s.indexOf(w) < 0, 'brief has "' + w + '"'));
    // what helps the next version stays: enum constants, metadata key names, shapes, lengths
    assert.ok(s.indexOf('PLAYER_STATE_PLAY') >= 0);
    assert.ok(s.indexOf('"key":"TITLE"') >= 0);
    assert.ok(s.indexOf('<Text 6>') >= 0);
    const t = p.brief().track.filter((x) => x.from === 'MediaPlayer/ExternalDeviceBtA')[0];
    assert.deepStrictEqual(t, { from: 'MediaPlayer/ExternalDeviceBtA', hasTitle: true, hasArtist: true, hasAlbum: true,
        durationMs: 200000, positionMs: 61000, cover: { bytes: null, type: 'jpeg' }, at: t.at });
});

test('probe: Katalog Schnittstelle für Schnittstelle - dasselbe wie am Stück, auch bei kniffligem JSON', () => {
    const tricky = JSON.stringify({ instanceIDs: { [MP]: { ExternalDeviceBtA: 1, 'a"b': 2 } }, interfaces: {
        [MP]: { fields: { currentItemMetadata: { getter: { id: 1 }, notifier: {} }, x: { type: 'Str"ing\\\\' } } },
        'de.x.Strange': { methods: [[{ n: 'trackTitle', d: '}]{[' }]], v: [1, -2.5e3, true, null] },
        'de.x.Dup': { a: 1 }, 'de.x.Other': { artistName: 'x' }, 'de.x.Dup ': { title: 1 },
    } }, null, 1).replace('"de.x.Other"', '"de.x.Dup": { "albumName": 2 },\n "de.x.Other"');
    const files = [fs.readFileSync(CAT, 'utf8'), tricky, '  ' + JSON.stringify({ [MP]: { fields: { title: {} } }, instanceIDs: {} }) + '\n',
        JSON.stringify({ interfaces: [{ title: 1 }] }), '{"interfaces": {"a": {"title": 1}', 'not json', '[1,2]'];
    files.forEach((t, i) => assert.deepStrictEqual(P.scanCatalogText(t, 'f'), P.scanCatalogWhole(t, 'f'), 'Fall ' + i));
});

test('probe: Zusammenfassung des Katalogs in der Datei, beim nächsten Start ohne den Katalog zu lesen', async () => {
    const dir = fs.mkdtempSync(path.join(TMP, 'catcache-'));
    const cat = path.join(dir, 'cat.json'), cache = path.join(dir, 'catalog-summary.json');
    fs.writeFileSync(cat, fs.readFileSync(CAT));
    const fresh = () => { delete require.cache[require.resolve('../apps/gs_nowplaying/probe')]; return require('../apps/gs_nowplaying/probe'); };
    const fc = require('../apps/gs_nowplaying/report').catalogCache(dir);
    assert.strictEqual(require('../apps/gs_nowplaying/report').catalogCache(null), null);
    const a = await fresh().scanCatalog(cat, fc);
    assert.ok(!a.error && a.total > 0);
    for (let i = 0; i < 50 && !fs.existsSync(cache); i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(fs.existsSync(cache), 'Datei geschrieben');
    // same size and time, other contents: from the file (the catalog is not read again)
    const st = fs.statSync(cat), junk = Buffer.alloc(st.size, 32);
    fs.writeFileSync(cat, junk); fs.utimesSync(cat, st.atime, st.mtime);
    assert.deepStrictEqual(await fresh().scanCatalog(cat, fc), a);
    // another time: read anew
    fs.utimesSync(cat, st.atime, new Date(st.mtime.getTime() + 5000));
    const b = await fresh().scanCatalog(cat, fc);
    assert.ok(b.error && /JSON/.test(b.error), JSON.stringify(b));
    fresh();
});
