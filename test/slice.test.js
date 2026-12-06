'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { test, assert, app, ROOT } = require('./h');
const slice = app('slice');
const d = app('decode');
const I = app('img');
const { Covers } = app('cover');
const P = app('player');
const fx = (n) => fs.readFileSync(path.join(ROOT, 'test', 'fixtures', n));
const same = (a, b) => Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.length), Buffer.from(b.buffer, b.byteOffset, b.length)) === 0;

test('slice.run: Wert des Generators, Arbeit in Scheiben, ein Fehler weist ab', async () => {
    let turns = 0;
    const defer = (fn) => { turns++; setImmediate(fn); };
    function* work() { let n = 0; for (let i = 0; i < 5; i++) { const t = Date.now(); while (Date.now() - t < 3) n++; yield; } return 'fertig'; }
    assert.strictEqual(await slice.run(work(), 2, defer), 'fertig');
    assert.ok(turns >= 5, 'eine Runde je Schritt, wenn ein Schritt das Budget füllt: ' + turns);
    turns = 0;
    function* quick() { for (let i = 0; i < 100; i++) yield; return 7; }
    assert.strictEqual(await slice.run(quick(), 50, defer), 7);
    assert.ok(turns <= 2, 'kurze Schritte in einer Scheibe: ' + turns);
    function* bad() { yield; throw new Error('kaputt'); }
    await assert.rejects(slice.run(bad(), 5), /kaputt/);
    assert.strictEqual(slice.drain(quick()), 7);
});

test('JPEG in Schritten: dieselben Pixel wie am Stück, viele kleine Schritte', () => {
    const jpg = fx('cover.jpg');
    const whole = d.decode(jpg);
    const it = d.decodeSteps(jpg);
    let steps = 0, r = it.next();
    while (!r.done) { steps++; r = it.next(); }
    assert.ok(steps >= 10, 'Schritte: ' + steps);
    assert.strictEqual(r.value.w, whole.w); assert.ok(same(r.value.data, whole.data));
    for (let i = 3; i < whole.data.length; i += 4 * 97) assert.strictEqual(whole.data[i], 255);
    // a PNG: one step, the same result
    assert.ok(same(slice.drain(d.decodeSteps(fx('cover.png'))).data, d.decode(fx('cover.png')).data));
    let kind = null;
    try { d.decode(fx('broken.bin')); } catch (e) { kind = e.kind; }
    assert.ok(kind);
    assert.throws(() => slice.drain(d.decodeSteps(fx('broken.bin'))), (e) => e.kind === kind);
});

test('img: jede Operation in Streifen gibt dieselben Bytes wie am Stück', () => {
    const src = I.blur(I.resize(d.decode(fx('cover.png')), 64, 64), 2, 1);
    const W = 333, H = 101, bands = [0, 7, 40, 41, 101];
    const ops = {
        tone: (im, a, b) => I.tone(im, 0.8, 1.3, true, a, b),
        vignette: (im, a, b) => I.vignette(im, 0.4, a, b),
        bottomShade: (im, a, b) => I.bottomShade(im, 0.5, a, b),
        shadow: (im, a, b) => I.shadow(im, 60, 20, 50, 8, 24, 0.6, a, b),
        paste: (im, a, b) => I.paste(im, I.resize(src, 50, 50), 60, 20, 9, a, b),
        hfade: (im, a, b) => I.hfade(im, 200, 120, [10, 20, 30], a, b),
        disc: (im, a, b) => I.disc(im, 150, 50, 45, I.resize(src, 30, 30), 15, a, b),
        vgradient: (im, a, b) => I.vgradientRows(im, [10, 20, 30], [200, 100, 0], a, b),
    };
    Object.keys(ops).forEach((k) => {
        const one = I.fillCover(src, W, H), banded = I.copy(one);
        ops[k](one);
        for (let i = 0; i + 1 < bands.length; i++) ops[k](banded, bands[i], bands[i + 1]);
        assert.ok(same(one.data, banded.data), k);
    });
    const pl = I.fillCoverPlan(src, W, H), out = { w: W, h: H, data: new Uint8Array(W * H * 4) };
    for (let i = 0; i + 1 < bands.length; i++) I.fillCoverRows(pl, out, bands[i], bands[i + 1]);
    assert.ok(same(out.data, I.fillCover(src, W, H).data), 'fillCover');
});

test('cover: Szenen und Fronten in Streifen - gleiche Bytes, viele Schritte, add() in Scheiben', async () => {
    const cs = new Covers({ maxScenes: 20 }), ref = new Covers({ maxScenes: 20 });
    const e = await cs.add('a', fx('cover.jpg')), er = await ref.add('a', fx('cover.jpg'));
    assert.ok(same(e.sharp.data, er.sharp.data));
    let steps = 0;
    const it = new Covers({})._build('b', fx('cover.jpg'));
    while (!it.next().done) steps++;
    assert.ok(steps >= 10, 'Schritte beim Dekodieren: ' + steps);
    P.DESIGNS.forEach((design) => {
        const L = P.layout(960, 360, false, { design });
        const g = cs.sceneSteps(e, L, { keepBg: true });
        let n = 0, r = g.next();
        while (!r.done) { n++; r = g.next(); }
        assert.ok(n >= 360 / 16, design + ': ' + n + ' Schritte');
        assert.ok(same(r.value.data, ref.scene(er, L).data), design + ' Szene');
        const f = slice.drain(cs.frontSteps(e, L)), fr = ref.front(er, L);
        assert.ok(!f === !fr && (!f || (f.x === fr.x && f.w === fr.w && same(f.data, fr.data))), design + ' Front');
        assert.ok(same(slice.drain(cs.sceneSteps(null, L)).data, ref.scene(null, L).data), design + ' ohne Cover');
    });
});

test('cover: zwei Cover zugleich werden nacheinander dekodiert', async () => {
    const cs = new Covers({});
    const both = await Promise.all([cs.add('x', fx('cover.jpg')), cs.add('y', fx('cover.png')), cs.add('z', fx('broken.bin'))]);
    assert.ok(both[0] && both[1] && both[0].sharp.w > 0 && both[1].sharp.w > 0);
    assert.strictEqual(both[2], null);
    assert.ok(cs.stats().lastError && cs.stats().lastError.kind);
});
