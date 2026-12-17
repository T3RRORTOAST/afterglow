'use strict';
const { test, assert, app } = require('./h');
const AC = app('ambient_color');
const B = app('ambient_bdc');
const A = app('ambient');
const { createSimBdc } = app('ambient_sim');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms) {
    const t0 = Date.now();
    while (!fn()) { if (Date.now() - t0 > (ms || 2000)) throw new Error('timeout'); await wait(5); }
}
const maxCh = (c) => Math.max(c[0], c[1], c[2]);

/* ---------- colours ---------- */

test('ambient: dunkle Coverfarben werden zu hellem Licht (Farbton bleibt, Wert voll)', () => {
    const navy = AC.light([12, 20, 70]);
    assert.strictEqual(maxCh(navy), 254, 'full value: ' + navy);
    assert.ok(navy[2] === 254 && navy[0] < 80, 'still blue: ' + navy);
    const brown = AC.light([90, 50, 20]);
    assert.ok(brown[0] === 254 && brown[1] > brown[2], 'brown -> orange: ' + brown);
    const pastel = AC.light([240, 170, 190]);
    assert.ok(AC.hsv(pastel)[1] >= 0.49, 'pastel gets more colour: ' + pastel);
});

test('ambient: Schwarz, Weiß und Grau haben keine Lichtfarbe', () => {
    [[0, 0, 0], [255, 255, 255], [128, 128, 128], [40, 38, 42], [230, 225, 220]].forEach((c) => assert.strictEqual(AC.light(c), null, String(c)));
});

test('ambient: zwei Zonen - Linien die Hauptfarbe, unten die zweite, sonst Weiß', () => {
    const p = AC.pick([[200, 30, 40], [30, 60, 200], [180, 40, 60]], { zones: 'two' });
    assert.ok(p.upper[0] === 254 && p.upper[2] < 100, 'lines red: ' + p.upper);
    assert.ok(p.lower[2] === 254 && p.lower[0] < 100, 'footwell blue: ' + p.lower);
    const mono = AC.pick([[200, 30, 40], [150, 20, 30], [20, 20, 20]], { zones: 'two' });
    assert.deepStrictEqual(mono.lower, AC.WHITE, 'one hue only: footwell white');
    const acc = AC.pick([[200, 30, 40], [30, 60, 200]], { zones: 'accent' });
    assert.deepStrictEqual(acc.lower, AC.WHITE);
    const one = AC.pick([[200, 30, 40], [30, 60, 200]], { zones: 'one' });
    assert.deepStrictEqual(one.upper, one.lower);
});

test('ambient: Schwarz-Weiß-Cover - Weiß, letzte Farbe oder Werkfarbe, nie dunkel', () => {
    const bw = [[20, 20, 20], [240, 240, 240]];
    const w = AC.pick(bw, {});
    assert.ok(w.grey && String(w.upper) === String(AC.WHITE) && String(w.lower) === String(AC.WHITE));
    const last = { upper: [254, 0, 0], lower: [0, 0, 254] };
    const k = AC.pick(bw, { grey: 'keep', last });
    assert.deepStrictEqual([k.upper, k.lower], [last.upper, last.lower]);
    assert.deepStrictEqual(AC.pick(bw, { grey: 'keep' }).upper, AC.WHITE, 'keep without a last colour: white');
    const car = AC.pick(bw, { grey: 'car' });
    assert.strictEqual(car.upper, null);
    assert.deepStrictEqual(AC.pick([], {}).upper, AC.WHITE, 'empty palette (all black): white');
});

test('ambient: Übergang bleibt hell (Rot nach Blau über Magenta, nicht dunkles Lila)', () => {
    const mid = AC.mixLight([254, 0, 0], [0, 0, 254], 0.5);
    assert.deepStrictEqual(mid, [254, 0, 254]);
    for (let f = 0; f <= 1; f += 0.1) assert.strictEqual(maxCh(AC.mixLight([254, 120, 0], [0, 200, 254], f)), 254);
});

/* ---------- bytes ---------- */

test('ambient: Schreibbefehl und Reihenfolge (Linien zuerst, Armatur von der Mitte aus)', () => {
    const m = { bus: 'lin2', nad: 3 };
    assert.deepStrictEqual(B.frameWrite(m, [255, 10, 300], 100), [0xE3, 0xD1, 3, 1, 100, 254, 10, 254, 254]);
    assert.deepStrictEqual(B.frameAll('lin1', [1, 2, 3], 80), [0xDA, 0x5E, 0, 1, 80, 1, 2, 3, 254]);
    assert.deepStrictEqual(B.frameRelease({ bus: 'lin1', nad: 2 }), [0xDA, 0x5E, 2, 0, 0, 0, 0, 0, 0]);
    const mods = B.parseModules([0x62, 0xE3, 0xD1].concat([0x15, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xFF, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x01, 0, 0, 0, 0, 0, 0, 0, 0, 0]), 'lin2');
    assert.deepStrictEqual(mods.map((x) => [x.nad, x.zone]), [[1, 'upper'], [3, 'lower']]);
    const sim = createSimBdc({ writeMs: 0 });
    const all = sim.modules().map((x) => ({ bus: x.bus, nad: x.nad, loc: x.loc, zone: B.zoneOf(x.loc) }));
    const ord = B.order(all).map((x) => x.loc);
    assert.deepStrictEqual(ord.slice(0, 5), [0x15, 0x13, 0x17, 0x05, 0x0C], 'lines first, dash from the middle');
    assert.ok(ord.slice(5).every((l) => B.zoneOf(l) === 'lower'));
});

/* ---------- writer with the simulated BDC ---------- */

function rig(opts) {
    const sim = createSimBdc(Object.assign({ writeMs: 2 }, opts));
    const logs = [];
    const w = B.createWriter({ diag: sim, gapMs: 0, roundGapMs: 1, log: { info: (s) => logs.push(s), warn: (s) => logs.push('W ' + s) } });
    return { sim, w, logs };
}
const shows = (sim, zone, rgb) => sim.modules().filter((m) => B.zoneOf(m.loc) === zone).every((m) => m.on && String(m.rgb) === String(rgb));

test('ambient: zwei Farben - jedes Modul seine Zone, Wechsel als Welle (jedes Modul genau einmal)', async () => {
    const { sim, w } = rig();
    w.show({ upper: [254, 0, 0], lower: [254, 254, 254] }, { ms: 0, bright: 90 });
    await until(() => shows(sim, 'upper', [254, 0, 0]) && shows(sim, 'lower', [254, 254, 254]));
    assert.ok(sim.modules().every((m) => m.bright === 90));
    const n0 = sim.log.length;
    w.show({ upper: [0, 254, 0], lower: [254, 254, 254] }, { ms: 0 });
    await until(() => shows(sim, 'upper', [0, 254, 0]));
    await wait(20);
    const wave = sim.log.slice(n0);
    assert.strictEqual(wave.length, 5, 'only the 5 lines change, once each: ' + wave.length);
    assert.deepStrictEqual(wave.map((x) => x.loc), [0x15, 0x13, 0x17, 0x05, 0x0C]);
    w.stop();
});

test('ambient: eine Farbe - NAD 0 je Bus, ein echter Übergang in Schritten', async () => {
    const { sim, w, logs } = rig();
    w.show({ upper: [254, 0, 0], lower: [254, 0, 0] }, { ms: 0 });
    await until(() => shows(sim, 'upper', [254, 0, 0]) && shows(sim, 'lower', [254, 0, 0]));
    assert.ok(sim.log.every((x) => x.all), 'all by NAD 0');
    await until(() => w.stats().writes >= 2);
    await wait(20);
    assert.strictEqual(w.stats().writes, 2, 'two writes: one per bus');
    w.show({ upper: [0, 0, 254], lower: [0, 0, 254] }, { ms: 200 });
    await until(() => shows(sim, 'upper', [0, 0, 254]) && shows(sim, 'lower', [0, 0, 254]));
    const steps = new Set(sim.log.filter((x) => x.bus === 'lin2' && x.nad === 1).map((x) => String(x.rgb)));
    assert.ok(steps.size >= 4, 'several steps: ' + steps.size);
    assert.ok(logs.some((s) => /NAD 0/.test(s)));
    w.stop();
});

test('ambient: BDC lehnt NAD 0 ab -> Modul für Modul', async () => {
    const { sim, w } = rig({ refuseNad0: true });
    w.show({ upper: [0, 254, 0], lower: [0, 254, 0] }, { ms: 0 });
    await until(() => shows(sim, 'upper', [0, 254, 0]) && shows(sim, 'lower', [0, 254, 0]));
    assert.strictEqual(w.stats().nad0, 'abgelehnt');
    w.stop();
});

test('ambient: Übergang über zwei Zonen - jedes Modul bekommt die Farbe seines Schreibmoments', async () => {
    const { sim, w } = rig({ writeMs: 4 });
    w.show({ upper: [254, 0, 0], lower: [0, 0, 254] }, { ms: 0 });
    await until(() => shows(sim, 'upper', [254, 0, 0]) && shows(sim, 'lower', [0, 0, 254]));
    const n0 = sim.log.length;
    w.show({ upper: [0, 254, 0], lower: [254, 120, 0] }, { ms: 300 });
    await until(() => shows(sim, 'upper', [0, 254, 0]) && shows(sim, 'lower', [254, 120, 0]), 3000);
    const mid = sim.log.slice(n0).filter((x) => x.loc === 0x15);
    assert.ok(mid.length >= 3, 'the middle line steps: ' + mid.length);
    assert.ok(sim.log.slice(n0).every((x) => Math.max.apply(null, x.rgb) === 254), 'never dimmer while fading');
    w.stop();
});

test('ambient: Rückgabe gibt jedes Modul an die Werkfarbe zurück', async () => {
    const { sim, w } = rig();
    w.show({ upper: [254, 0, 0], lower: [0, 0, 254] }, { ms: 0 });
    await until(() => sim.modules().every((m) => m.on));
    await w.release();
    assert.ok(sim.modules().every((m) => !m.on));
    assert.strictEqual(w.stats().state, 'zurückgegeben');
});

/* ---------- the controller ---------- */

function controller(set, opts) {
    const { sim, w } = rig();
    const settings = { v: Object.assign({ ambient: 'bdc' }, set), get(k) { return this.v[k]; } };
    const covers = { a: { id: 'a', pal: [[200, 30, 40], [30, 60, 200]] }, bw: { id: 'bw', pal: [[20, 20, 20], [240, 240, 240]] } };
    const media = { m: { hasTrack: true, coverId: 'a' }, state() { return this.m; } };
    const amb = A.createAmbient(Object.assign({ settings, media, coverFor: (m) => covers[m.coverId] || null, paletteOf: (e) => e.pal, writer: w }, opts));
    return { sim, w, amb, settings, media };
}

test('ambient: Standard aus - ohne die Einstellung wird nichts geschrieben', async () => {
    const c = controller({ ambient: undefined });
    c.amb.tick();
    await wait(30);
    assert.strictEqual(c.sim.log.length, 0);
});

test('ambient: an - Coverfarben aufs Auto, Auto verlassen gibt zurück', async () => {
    const c = controller({});
    c.amb.tick();
    await until(() => c.sim.modules().every((m) => m.on));
    assert.ok(shows(c.sim, 'upper', AC.light([200, 30, 40])));
    c.amb.vehicle('PARKEN_BN_IO');
    await until(() => c.sim.modules().every((m) => !m.on));
    assert.strictEqual(c.amb.state().on, false);
});

test('ambient: Schwarz-Weiß-Cover - Weiß, oder mit "Werkfarbe" zurück ans Auto', async () => {
    const c = controller({});
    c.media.m = { hasTrack: true, coverId: 'bw' };
    c.amb.tick();
    await until(() => shows(c.sim, 'upper', AC.WHITE) && shows(c.sim, 'lower', AC.WHITE));
    c.settings.v.ambientGrey = 'car';
    c.amb.tick();
    await until(() => c.sim.modules().every((m) => !m.on));
});

test('ambient: Nachtmodus ändert die Lichtfarben nicht', () => {
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'apps', 'afterglow', 'ambient.js'), 'utf8');
    assert.ok(!/require\('\.\/night'\)/.test(src), 'ambient.js does not use night.js');
});

test('ambient: Fahrzeugzustand lesen', () => {
    assert.strictEqual(A.condCode('FAHREN'), 10);
    assert.strictEqual(A.condCode({ conditionVehicle: 'WOHNEN' }), 5);
    assert.strictEqual(A.inCar(null), true);
    assert.strictEqual(A.inCar(2), false);
    assert.strictEqual(A.fadeMs('fast', { upper: [1, 2, 3], lower: [3, 2, 1] }), 0, 'two colours: the wave');
    assert.strictEqual(A.fadeMs('fast', { upper: [1, 2, 3], lower: [1, 2, 3] }), 2500);
});

/* ---------- the ambient log ---------- */

test('ambient: Protokoll - jeder Schreibvorgang mit Dauer und Antwort, Ablehnung, Modulliste, Entscheidung', async () => {
    const ev = [];
    const sim = createSimBdc({ writeMs: 2, refuseNad0: true });
    const w = B.createWriter({ diag: sim, gapMs: 0, roundGapMs: 1, trace: (e, f) => ev.push(Object.assign({ ev: e }, f)) });
    const settings = { get: (k) => ({ ambient: 'bdc', ambientZones: 'one' })[k] };
    const media = { state: () => ({ hasTrack: true, coverId: 'c1' }) };
    const amb = A.createAmbient({ settings, media, writer: w, coverFor: () => ({ id: 'c1' }), paletteOf: () => [[200, 30, 40]],
        trace: (e, f) => ev.push(Object.assign({ ev: e }, f)) });
    amb.vehicle('FAHREN');
    amb.tick();
    await until(() => sim.modules().every((m) => m.on));
    await wait(20);
    const kinds = new Set(ev.map((e) => e.ev));
    ['vehicle', 'pick', 'state', 'show', 'modules', 'uds', 'round'].forEach((k) => assert.ok(kinds.has(k), 'missing ' + k + ': ' + Array.from(kinds)));
    const sh = ev.filter((e) => e.ev === 'show')[0];
    assert.ok(sh.fadeMs === 0 && sh.ms === undefined, 'fade time has its own field: ' + JSON.stringify(sh));
    const uds = ev.filter((e) => e.ev === 'uds');
    assert.ok(uds.some((e) => e.sid === '22' && e.req === 'F1 50' && e.ok && /62 F1 50 0F 26 80/.test(e.reply)));
    const refused = uds.filter((e) => !e.ok && e.err === 'NRC 31');
    assert.ok(refused.length && refused[0].mod.name === 'alle (NAD 0)', 'the refused NAD 0 is in the log');
    const one = uds.filter((e) => e.ok && e.sid === '2E' && e.mod && e.mod.loc === '0x15')[0];
    assert.ok(one && typeof one.took === 'number' && one.mod.name === 'Armaturenlinie Mitte' && one.mod.zone === 'upper', JSON.stringify(one));
    const pick = ev.filter((e) => e.ev === 'pick')[0];
    assert.deepStrictEqual(pick.palette, [[200, 30, 40]]);
    w.stop();
});

test('ambient: Protokolldatei - JSON-Zeilen, bei voller Datei nach .1', () => {
    const fs = require('fs'), os = require('os'), path = require('path');
    const L = app('ambient_log');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'np-amb-'));
    const tr = L.createTrace(dir, { maxBytes: 400 });
    for (let i = 0; i < 10; i++) tr('uds', { i, req: '2E DA 5E 01 01 64 FE 00 00 FE' });
    const lines = fs.readFileSync(tr.file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.ok(lines.length >= 1 && lines.every((l) => l.ev === 'uds' && l.t && typeof l.ms === 'number'));
    assert.ok(fs.existsSync(tr.file + '.1'), 'rotated');
    assert.strictEqual(tr.count(), 10);
    const none = L.createTrace(null);
    none('x', {});
    assert.strictEqual(none.count(), 1);
});

test('ambient: Protokoll - Fahrzeugzustand nur bei Änderung (Auto sendet ~10/s)', () => {
    const ev = [];
    const w = { show() {}, release() {}, stats: () => ({}) };
    const amb = A.createAmbient({ settings: { get: () => 'off' }, media: { state: () => ({}) }, writer: w,
        trace: (e, f) => ev.push(Object.assign({ ev: e }, f)) });
    for (let i = 0; i < 50; i++) amb.vehicle({ statusConditionVehicle: 'WOHNEN', aliveConditionVehicle: i });
    for (let i = 0; i < 20; i++) amb.vehicle({ statusConditionVehicle: 'PRUEFEN_ANALYSE', aliveConditionVehicle: i });
    const v = ev.filter((e) => e.ev === 'vehicle');
    assert.strictEqual(v.length, 2, JSON.stringify(v));
    assert.strictEqual(v[0].status, 'WOHNEN');
    assert.ok(v[0].raw, 'first entry keeps the raw message');
    assert.strictEqual(v[1].status, 'PRUEFEN_ANALYSE');
    assert.strictEqual(v[1].messages, 50);
    assert.ok(!v[1].raw);
});

test('ambient: Standard beim Anschalten - eine Farbe überall, Übergang mittel', () => {
    const spec = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'apps', 'afterglow', 'app.json'), 'utf8'));
    const all = [];
    (function walk(o) { if (Array.isArray(o)) o.forEach(walk); else if (o && typeof o === 'object') { if (o.key) all.push(o); Object.keys(o).forEach((k) => walk(o[k])); } })(spec);
    const def = (k) => all.filter((s) => s.key === k)[0].default;
    assert.strictEqual(def('ambient'), 'off');
    assert.strictEqual(def('ambientZones'), 'one');
    assert.strictEqual(def('ambientFade'), 'medium');
    assert.strictEqual(AC.pick([[200, 30, 40], [30, 60, 200]], {}).lower.join(), AC.pick([[200, 30, 40], [30, 60, 200]], {}).upper.join(), 'pick without zones: one colour');
});

test('ambient: neue Standardwerte erreichen auch Autos mit gespeicherten alten Werten (reset)', () => {
    const spec = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'apps', 'afterglow', 'app.json'), 'utf8'));
    const all = [];
    (function walk(o) { if (Array.isArray(o)) o.forEach(walk); else if (o && typeof o === 'object') { if (o.key) all.push(o); Object.keys(o).forEach((k) => walk(o[k])); } })(spec);
    ['ambientZones', 'ambientFade'].forEach((k) => assert.ok(all.filter((s) => s.key === k)[0].reset >= 1, k));
});

test('ambient: graues Platzhalter-Cover beim Liedwechsel - direkt von Farbe zu Farbe, nie Weiß dazwischen', () => {
    let t = 0;
    const clock = { now: () => t };
    const shows = [], ev = [];
    const writer = { show: (f) => shows.push(f), release() {}, stats: () => ({}) };
    let cur = 'A';
    const pals = { A: [[200, 30, 40]], B: [[30, 60, 200]], G: [[115, 115, 115], [155, 155, 155]], H: [[20, 20, 20], [230, 230, 230]] };
    const amb = A.createAmbient({ settings: { get: (k) => ({ ambient: 'bdc' })[k] }, clock, writer,
        media: { state: () => ({ hasTrack: true, coverId: cur }) }, coverFor: () => ({ id: cur }), paletteOf: (e) => pals[e.id],
        trace: (e, f) => ev.push(Object.assign({ ev: e }, f)) });
    const run = (ms) => { for (const end = t + ms; t < end; t += 300) amb.tick(); };
    run(600);
    assert.strictEqual(shows.length, 1);
    // song change: the stand-in for 2.5 s, then the new cover
    cur = 'G'; run(2500);
    assert.strictEqual(shows.length, 1, 'the grey stand-in is not shown');
    cur = 'B'; run(600);
    assert.strictEqual(shows.length, 2);
    assert.deepStrictEqual(shows[1].upper, AC.light([30, 60, 200]), 'straight from A to B');
    assert.ok(ev.some((e) => e.ev === 'standIn' && e.cover === 'G' && e.replacedAfterMs >= 2400));
    // next change: the known stand-in stays even longer than the wait - the colour stays
    cur = 'G'; run(10000);
    assert.strictEqual(shows.length, 2, 'a known stand-in is never shown');
    // a grey cover that stays (a real black-and-white one) turns white after the wait
    cur = 'H'; run(A.GREY_HOLD_MS - 600);
    assert.strictEqual(shows.length, 2);
    run(1200);
    assert.strictEqual(shows.length, 3);
    assert.deepStrictEqual(shows[2].upper, AC.WHITE);
    // the first cover after switching on is shown at once, grey or not
});
