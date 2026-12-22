'use strict';
const { test, assert, app } = require('./h');
const { Media, IFACE, INSTANCE, overlap } = app('media');
const clock = () => { let t = 1000; return { now: () => t, add: (ms) => { t += ms; } }; };
const meta = (title, artist, trackId) => ({ firstLineText: artist, firstLineType: 1, secondLineText: title, secondLineType: 3, trackId });
test('media: Lied, Fortrechnen, Deckel bei total', () => {
    const c = clock(), md = new Media({ now: c.now });
    md.onMeta(meta('T', 'A', 1));
    md.onProgress({ elapsed: 10, total: 11, hasProgress: true });
    c.add(800);
    let s = md.state();
    assert.ok(s.hasTrack && s.title === 'T' && s.elapsedMs === 10800 && !s.paused);
    c.add(5000); md.onProgress({ elapsed: 11, total: 11 }); c.add(1000);
    assert.strictEqual(md.state().elapsedMs, 11000);
});
test('media: Pause nach 2 s Stillstand', () => {
    const c = clock(), md = new Media({ now: c.now });
    md.onMeta(meta('T', 'A', 1));
    md.onProgress({ elapsed: 50, total: 200 });
    c.add(1000); md.onProgress({ elapsed: 50, total: 200 });
    c.add(1500); md.onProgress({ elapsed: 50, total: 200 });
    const s = md.state();
    assert.ok(s.paused); assert.strictEqual(s.elapsedMs, 50000);
});
test('media: Cover gehört zum Lied, altes Cover 30 s beim Wechsel', () => {
    const c = clock(), md = new Media({ now: c.now });
    const got = []; md.on('cover', (x) => got.push(x));
    md.onMeta(meta('T1', 'A', 1));
    md.onCover({ totalSize: 3, offset: 0, coverArt: [1, 2, 3], coverArtId: 5, trackId: 1, sink: 0 });
    const id1 = md.state().coverId;
    assert.ok(id1 && got.length === 1);
    md.onMeta(meta('T2', 'A', 2));
    assert.strictEqual(md.state().coverId, id1);
    c.add(29900);
    assert.strictEqual(md.state().coverId, id1, 'still the old one after 29.9 s');
    c.add(200);
    assert.strictEqual(md.state().coverId, null);
});
test('media: Fond-Senke wird ignoriert', () => {
    const md = new Media({ now: () => 0 });
    md.onMeta(meta('T', 'A', 1));
    md.onCover({ totalSize: 3, offset: 0, coverArt: [1, 2, 3], coverArtId: 5, trackId: 1, sink: 1 });
    assert.strictEqual(md.state().coverId, null);
    assert.strictEqual(md.stats().rearIgnored, 1);
});
test('media: leere Metadaten erst nach 5 s', () => {
    const c = clock(), md = new Media({ now: c.now });
    md.onMeta(meta('T', 'A', 1));
    md.onMeta(meta('', '', 0));
    assert.ok(md.state().hasTrack);
    c.add(5100); md.tick();
    assert.ok(!md.state().hasTrack);
});
test('media: start mit fehlender Schnittstelle', async () => {
    const md = new Media({ now: () => 0 });
    await md.start({ watch: () => Promise.resolve({ error: 'someip native module not available' }) });
    assert.strictEqual(md.state().iface, 'missing');
});
test('media: Log ohne Inhalte', () => {
    const lines = []; const log = { info: (s) => lines.push(s), warn: (s) => lines.push(s), error: (s) => lines.push(String(s)) };
    const md = new Media({ now: () => 0, log });
    md.onMeta(meta('GeheimTitel', 'GeheimArtist', 1));
    assert.ok(!lines.join('\n').match(/Geheim/));
});

// ---- additional cases ----
test('media: Grundzustand entspricht dem Vertrag', () => {
    const md = new Media({ now: () => 0 });
    assert.deepStrictEqual(md.state(), {
        source: 'none', iface: 'unknown', via: 'none', controllable: false, hasTrack: false, title: '', artist: '', album: '', trackKey: '',
        elapsedMs: null, totalMs: null, paused: false, coverId: null,
    });
});
test('media: start ruft watch mit IFACE/HMI_CID und den drei Feldern', async () => {
    const md = new Media({ now: () => 0 });
    let args = null;
    const changes = []; md.on('change', () => changes.push(1));
    await md.start({ watch: function () { args = Array.prototype.slice.call(arguments); return Promise.resolve({ available: false, error: null }); } });
    assert.strictEqual(IFACE, 'de.bmw.infotainment.hmi.hmimediastate.HmiMediaState');
    assert.strictEqual(INSTANCE, 'HMI_CID');
    assert.strictEqual(args[0], IFACE); assert.strictEqual(args[1], 'HMI_CID');
    assert.deepStrictEqual(Object.keys(args[2]).sort(), ['coverArt', 'playerMetadata', 'trackProgress']);
    const s = md.state();
    assert.strictEqual(s.iface, 'ok'); assert.strictEqual(s.source, 'live');
    assert.ok(changes.length >= 1);
    // handlers feed the model
    args[2].playerMetadata(meta('X', 'Y', 3));
    assert.strictEqual(md.state().title, 'X');
});
test('media: start mit werfendem watch', async () => {
    const md = new Media({ now: () => 0 });
    await md.start({ watch: () => Promise.reject(new Error('boom')) });
    assert.strictEqual(md.state().iface, 'missing');
});
test('media: Liedwechsel setzt Position und Pause zurück, trackKey wechselt', () => {
    const c = clock(), md = new Media({ now: c.now });
    md.onMeta(meta('T1', 'A', 1));
    const k1 = md.state().trackKey;
    md.onProgress({ elapsed: 50, total: 200 });
    c.add(2500);
    assert.ok(md.state().paused);
    md.onMeta(meta('T1', 'A', 1)); // same song again: nothing changes
    assert.strictEqual(md.state().trackKey, k1);
    md.onMeta(meta('T2', 'A', 2));
    const s = md.state();
    assert.ok(s.trackKey && s.trackKey !== k1);
    assert.strictEqual(s.elapsedMs, null); assert.strictEqual(s.totalMs, null); assert.ok(!s.paused);
});
test('media: Cover eines anderen Lieds wird nicht angezeigt, none löscht', () => {
    const c = clock(), md = new Media({ now: c.now });
    md.onMeta(meta('T1', 'A', 1));
    md.onCover({ totalSize: 3, offset: 0, coverArt: [1, 2, 3], coverArtId: 5, trackId: 99, sink: 0 });
    assert.strictEqual(md.state().coverId, null);
    md.onCover({ totalSize: 3, offset: 0, coverArt: [4, 5, 6], coverArtId: 6, trackId: 1, sink: 'FRONT' });
    const id = md.state().coverId;
    assert.ok(id);
    assert.ok(md.cover(id).equals(Buffer.from([4, 5, 6])));
    md.onCover({ totalSize: 0, offset: 0, coverArt: [], coverArtId: 0, trackId: 1, sink: 0 });
    assert.strictEqual(md.state().coverId, null);
});
test('media: nur die letzten 2 Covers bleiben gespeichert', () => {
    const md = new Media({ now: () => 0 });
    md.onMeta(meta('T1', 'A', 1));
    const ids = [1, 2, 3].map((n) => {
        md.onCover({ totalSize: 1, offset: 0, coverArt: [n], coverArtId: n, trackId: 1, sink: 0 });
        return md.state().coverId;
    });
    assert.strictEqual(md.cover(ids[0]), null);
    assert.ok(md.cover(ids[1]) && md.cover(ids[2]));
    assert.strictEqual(md.cover('nope'), null);
});
test('media: zu großes Cover wird gezählt, nicht angezeigt', () => {
    const md = new Media({ now: () => 0 });
    md.onMeta(meta('T1', 'A', 1));
    md.onCover({ totalSize: 3 * 1024 * 1024, offset: 0, coverArt: [1], coverArtId: 7, trackId: 1, sink: 0 });
    assert.strictEqual(md.state().coverId, null);
    assert.strictEqual(md.stats().tooBig, 1);
});
test('media: tick sendet change bei Pause, nicht für reines Fortrechnen', () => {
    const c = clock(), md = new Media({ now: c.now });
    md.onMeta(meta('T', 'A', 1));
    md.onProgress({ elapsed: 50, total: 200 });
    let n = 0; md.on('change', () => n++);
    c.add(500); md.tick();
    assert.strictEqual(n, 0);
    c.add(2000); md.tick();
    assert.strictEqual(n, 1);
    md.tick();
    assert.strictEqual(n, 1);
});
test('media: hasProgress false ergibt keine Position', () => {
    const md = new Media({ now: () => 0 });
    md.onMeta(meta('T', 'A', 1));
    md.onProgress({ elapsed: 5, total: 100, hasProgress: false });
    const s = md.state();
    assert.strictEqual(s.elapsedMs, null); assert.strictEqual(s.totalMs, null);
});
test('media: stats ohne Inhalte', () => {
    const md = new Media({ now: () => 0 });
    md.onMeta(meta('GeheimTitel', 'GeheimArtist', 1));
    md.onProgress({ elapsed: 1, total: 100 });
    md.onCover({ totalSize: 4, offset: 0, coverArt: [0x89, 0x50, 0x4e, 0x47], coverArtId: 5, trackId: 1, sink: 0 });
    const st = md.stats();
    assert.strictEqual(st.meta, 1); assert.strictEqual(st.progress, 1); assert.strictEqual(st.chunks, 1); assert.strictEqual(st.covers, 1);
    assert.deepStrictEqual(st.lastCover, { bytes: 4, head: '89504e47' });
    assert.ok(!JSON.stringify(st).match(/Geheim/));
});

/* ---------- MediaPlayer (players.js) as the source ---------- */
const snap = (o) => Object.assign({ instance: 'ExternalDeviceBtA', title: 'Innerbloom', artist: 'Band', album: 'Alb',
    tkey: 'BtA|Innerbloom|Band|1', elapsedMs: 60000, totalMs: 537000, timeAt: 1000, state: 'play', playing: true, coverFile: '' }, o || {});
test('media: MediaPlayer spielt -> hat Vorrang, Zeit läuft bis 5 s weiter, steuerbar', () => {
    const c = clock(), md = new Media({ now: c.now });
    md.onMeta(meta('Radio Song', 'Sender', 1));
    md.onPlayer(snap());
    c.add(3000);
    const s = md.state();
    assert.strictEqual(s.via, 'MediaPlayer ExternalDeviceBtA');
    assert.ok(s.controllable && s.hasTrack && !s.paused);
    assert.strictEqual(s.title, 'Innerbloom');
    assert.strictEqual(s.elapsedMs, 63000);
    c.add(10000);
    assert.strictEqual(md.state().elapsedMs, 65000);
});
test('media: MediaPlayer pausiert -> bleibt, solange das HMI dasselbe Lied zeigt; sonst HmiMediaState', () => {
    const c = clock(), md = new Media({ now: c.now });
    md.source = 'live';
    md.onMeta(meta('Innerbloom XI', 'BAND, Hans Z', 1));
    md.onPlayer(snap({ title: 'Innerbloom XI', artist: 'Band', state: 'pause', playing: false }));
    let s = md.state();
    assert.ok(s.controllable && s.paused);
    assert.strictEqual(s.elapsedMs, 60000);
    md.onMeta(meta('Radio Song', 'Sender', 2));                 // radio now: the paused phone is not shown
    s = md.state();
    assert.ok(!s.controllable);
    assert.strictEqual(s.title, 'Radio Song');
    assert.strictEqual(s.via, 'HmiMediaState');
});
test('media: ohne MediaPlayer-Titel zurück auf HmiMediaState', () => {
    const c = clock(), md = new Media({ now: c.now });
    md.source = 'live';
    md.onMeta(meta('H', 'A', 1));
    md.onPlayer(snap());
    md.onPlayer(null);
    const s = md.state();
    assert.strictEqual(s.via, 'HmiMediaState');
    assert.strictEqual(s.title, 'H');
});
test('media: Play/Pause sofort sichtbar, Spulen hält die neue Position', () => {
    const c = clock(), md = new Media({ now: c.now });
    md.onPlayer(snap());
    md.expectPaused(true);
    assert.ok(md.state().paused);
    md.onPlayer(snap({ state: 'pause', playing: false }));
    assert.ok(md.state().paused);
    md.expectPaused(false);
    assert.ok(!md.state().paused);
    md.onPlayer(snap({ timeAt: c.now() }));                      // the source plays again
    md.seekTo(200000);
    c.add(1000);
    assert.strictEqual(md.state().elapsedMs, 201000);
    md.onPlayer(snap({ elapsedMs: 202000, timeAt: c.now() + 400 }));
    assert.strictEqual(md.state().elapsedMs, 202000);
});
test('media: Cover-Datei des MediaPlayer-Lieds wird gezeigt, beim Wechsel 30 s das alte', () => {
    const c = clock(), md = new Media({ now: c.now });
    const got = []; md.on('cover', (x) => got.push(x));
    md.onPlayer(snap());
    md.onPlayerCover({ tkey: snap().tkey, bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]) });
    const id = md.state().coverId;
    assert.ok(id && got.length === 1 && got[0].id === id);
    assert.ok(md.cover(id).length === 6);
    md.onPlayer(snap({ title: 'Next', tkey: 'BtA|Next|Band|2' }));
    assert.strictEqual(md.state().coverId, id);
    c.add(30100);
    assert.strictEqual(md.state().coverId, null);
    md.onPlayerCover({ tkey: 'other', bytes: Buffer.from([1]) });  // another track's cover: not shown
    assert.strictEqual(md.state().coverId, null);
});
test('media: overlap vergleicht Namen tolerant', () => {
    assert.ok(overlap(['RUFUS DU SOL, Hans Zimmer'], ['Rufus du Sol']));
    assert.ok(overlap(['Innerbloom XI', ''], ['', 'innerbloom xi']));
    assert.ok(!overlap(['Radio Song', 'Sender'], ['Innerbloom', 'Band']));
    assert.ok(!overlap([''], ['']));
});

test('media: dasselbe Bild für ein neues Lied behält seine id (G23: Cover-Datei zuerst noch mit dem alten Bild)', () => {
    const c = clock(), md = new Media({ now: c.now });
    const A = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), B = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9]);
    md.onPlayer(snap());
    md.onPlayerCover({ tkey: snap().tkey, bytes: A });
    const idA = md.state().coverId;
    // next song: its cover file is read at once and still holds the old picture -> same id, no new picture
    md.onPlayer(snap({ title: 'Next', tkey: 'BtA|Next|Band|2' }));
    md.onPlayerCover({ tkey: 'BtA|Next|Band|2', bytes: Buffer.from(A) });
    assert.strictEqual(md.state().coverId, idA);
    // the file rewritten ~2 s later: the new picture, a new id
    c.add(2000);
    md.onPlayerCover({ tkey: 'BtA|Next|Band|2', bytes: B });
    const idB = md.state().coverId;
    assert.ok(idB && idB !== idA);
    assert.ok(md.cover(idB).equals(B));
    // HmiMediaState: a cover equal to a stored one takes that id too
    const h = new Media({ now: c.now });
    h.onMeta(meta('T1', 'A', 1));
    h.onCover({ totalSize: 3, offset: 0, coverArt: [1, 2, 3], coverArtId: 5, trackId: 1, sink: 0 });
    const h1 = h.state().coverId;
    h.onMeta(meta('T2', 'A', 2));
    h.onCover({ totalSize: 3, offset: 0, coverArt: [1, 2, 3], coverArtId: 6, trackId: 2, sink: 0 });
    assert.strictEqual(h.state().coverId, h1);
});

/* ---------- the car's stand-in cover (11800-byte JPEG, car test 2026-12-17) ---------- */
const standIn = () => { const b = Buffer.alloc(11800, 0x41); b[0] = 0xFF; b[1] = 0xD8; return b; };
test('media: Platzhalter-Cover des Autos wird nie gezeigt - altes Cover bleibt, bis das neue da ist (MediaPlayer)', () => {
    const c = clock(), md = new Media({ now: c.now });
    const covers = [];
    md.on('cover', (x) => covers.push(x.id));
    const A = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]), B = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 3, 4]);
    md.onPlayer(snap());
    md.onPlayerCover({ tkey: snap().tkey, bytes: A });
    const a = md.state().coverId;
    // as in the car: the stand-in comes for the old song, then the change, again the stand-in, the new cover 3 s later
    c.add(20000);
    md.onPlayerCover({ tkey: snap().tkey, bytes: standIn() });
    assert.strictEqual(md.state().coverId, a, 'the old song keeps its cover');
    c.add(200);
    const next = snap({ title: 'Next', tkey: 'BtA|Next|Band|2' });
    md.onPlayer(next);
    md.onPlayerCover({ tkey: next.tkey, bytes: standIn() });
    for (let i = 0; i < 20; i++) { c.add(500); assert.strictEqual(md.state().coverId, a, 'old cover, ' + (i + 1) * 500 + ' ms after the change'); }
    md.onPlayerCover({ tkey: next.tkey, bytes: B });
    const b = md.state().coverId;
    assert.ok(b && b !== a);
    assert.strictEqual(covers.length, 2, 'the stand-in is never handed on (page, light): ' + covers);
    assert.strictEqual(md.stats().standIn, 2);
});

test('media: Platzhalter-Cover auch über HmiMediaState verworfen', () => {
    const c = clock(), md = new Media({ now: c.now });
    md.onMeta(meta('T', 'A', 1));
    md.onCover({ totalSize: 3, offset: 0, coverArt: [1, 2, 3], coverArtId: 5, trackId: 1, sink: 0 });
    const a = md.state().coverId;
    c.add(5000);
    md.onMeta(meta('T2', 'A', 2));
    const s = standIn();
    md.onCover({ totalSize: s.length, offset: 0, coverArt: Array.from(s), coverArtId: 6, trackId: 2, sink: 0 });
    c.add(9000);
    assert.strictEqual(md.state().coverId, a, 'old cover stays while the stand-in is all there is');
    md.onCover({ totalSize: 3, offset: 0, coverArt: [7, 8, 9], coverArtId: 7, trackId: 2, sink: 0 });
    assert.ok(md.state().coverId && md.state().coverId !== a);
    // a song with no cover at all and no stand-in: the old cover only for the usual time
    md.onMeta(meta('T3', 'A', 3));
    c.add(31000);
    assert.strictEqual(md.state().coverId, null);
});

test('media: Platzhalter-Cover an Größe und Format erkannt, gleich welche Prüfsumme', () => {
    const { isStandIn } = app('media');
    assert.ok(isStandIn(standIn()));
    const other = standIn(); other[500] = 0x42;
    assert.ok(isStandIn(other), 'the same picture written with other bytes');
    assert.ok(!isStandIn(standIn().slice(0, 11799)), 'another size');
    const png = standIn(); png[0] = 0x89;
    assert.ok(!isStandIn(png), 'not a JPEG');
    // every checksum is logged once (to see in the car's log whether there is more than one)
    const lines = [], md = new Media({ now: () => 1000, log: { info: (m) => lines.push(m) } });
    md.onPlayer(snap());
    [standIn(), standIn(), other, other].forEach((bytes) => md.onPlayerCover({ tkey: snap().tkey, bytes }));
    assert.strictEqual(lines.filter((l) => /stand-in/.test(l)).length, 2);
    assert.strictEqual(md.stats().standIn, 4);
});

test('media: langsames Cover (nicht gepuffertes Lied, im Auto bis 16,6 s) - altes Cover bleibt so lange', () => {
    const c = clock(), md = new Media({ now: c.now });
    md.onPlayer(snap());
    md.onPlayerCover({ tkey: snap().tkey, bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]) });
    const a = md.state().coverId;
    c.add(20000);
    const next = snap({ title: 'Next', tkey: 'BtA|Next|Band|2' });
    md.onPlayer(next);
    for (let i = 1; i <= 33; i++) { c.add(500); md.tick(); assert.strictEqual(md.state().coverId, a, 'old cover, ' + i * 500 + ' ms after the change'); }
    md.onPlayerCover({ tkey: next.tkey, bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 3, 4]) });
    assert.ok(md.state().coverId && md.state().coverId !== a);
});

test('media: Quelle beim Liedwechsel kurz auf Pause (puffert) - das Cover fällt nie weg', () => {
    const c = clock(), md = new Media({ now: c.now }), seen = [];
    md.onMeta(meta('Innerbloom', 'Band', 1));
    md.onPlayer(snap());
    md.onPlayerCover({ tkey: snap().tkey, bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]) });
    const a = md.state().coverId;
    md.on('change', (s) => seen.push(s.coverId));
    c.add(20000); md.tick();
    const next = { title: 'Zzz', artist: 'Other', tkey: 'BtA|Zzz|Other|2' };
    md.onPlayer(snap({ state: 'pause', playing: false }));
    md.onPlayer(snap(Object.assign({ state: 'pause', playing: false }, next)));   // (the HMI still names the old song)
    c.add(300); md.onMeta(meta('Zzz', 'Other', 2));
    c.add(300); md.onPlayer(snap(next));
    assert.ok(seen.length && seen.every((id) => id === a), JSON.stringify(seen));
    // another source without a cover (the radio): the old cover goes after a few seconds
    md.onPlayer(snap(Object.assign({ state: 'pause', playing: false }, next)));
    md.onMeta(meta('News', 'Radio', 3));
    c.add(7000);
    assert.strictEqual(md.state().coverId, null);
});
