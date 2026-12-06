'use strict';
const fs = require('fs'), path = require('path');
const { test, assert, app, kit, ROOT, writePreview } = require('./h');
const { Covers } = app('cover');
const { Canvas } = kit('canvas');
const fx = (n) => fs.readFileSync(path.join(ROOT, 'test', 'fixtures', n));
const L = { key: 'p-1920x720', w: 1920, h: 720, bright: 0.5, sat: 1.5, vignette: 0.45, bottomShade: 0, cover: { x: 192, y: 92, size: 536, r: 20 }, shadow: { dy: 40, blur: 100, alpha: 0.6 } };
const toCanvas = (im) => { const c = new Canvas(im.w, im.h); c.d.set(im.data); return c; };
test('cover: add JPEG, Szene deckend, Vorschau', async () => {
    const cs = new Covers({});
    const e = await cs.add('a', fx('cover.jpg'));
    assert.ok(e && e.sharp.w === 300 && e.base.w === 64);
    const t0 = Date.now(); const sc = cs.scene(e, L); const ms = Date.now() - t0;
    console.log('    scene 1920x720: ' + ms + ' ms');
    assert.ok(ms < 1000);
    assert.strictEqual(sc.w, 1920); assert.strictEqual(sc.data[3], 255); assert.strictEqual(sc.data[sc.data.length - 1], 255);
    assert.strictEqual(cs.scene(e, L), sc);
    writePreview('cover-scene', toCanvas(sc));
});
test('cover: neutral ohne Cover', () => {
    const sc = new Covers({}).scene(null, L);
    assert.strictEqual(sc.data[3], 255);
    writePreview('cover-neutral', toCanvas(sc));
});
test('cover: kaputt ergibt null und lastError mit Kopf', async () => {
    const cs = new Covers({});
    assert.strictEqual(await cs.add('b', fx('broken.bin')), null);
    assert.strictEqual(cs.stats().lastError.kind, 'corrupt');
    assert.ok(/^ffd8ff[0-9a-f]{2}$/.test(cs.stats().lastError.head), cs.stats().lastError.head);
});
test('cover: LRU höchstens 8', async () => {
    const cs = new Covers({ max: 8 }); const png = fx('cover.png');
    for (let i = 0; i < 10; i++) await cs.add('k' + i, png);
    assert.strictEqual(cs.stats().entries, 8); assert.strictEqual(cs.get('k0'), null); assert.ok(cs.get('k9'));
});

// --- extra cases ---
test('cover: bekannte id liefert denselben Eintrag, get frischt LRU auf', async () => {
    const cs = new Covers({ max: 2 }); const png = fx('cover.png');
    const a = await cs.add('a', png);
    assert.strictEqual(await cs.add('a', png), a);
    await cs.add('b', png);
    cs.get('a');
    await cs.add('c', png);
    assert.ok(cs.get('a')); assert.strictEqual(cs.get('b'), null);
    assert.strictEqual(cs.get('nope'), null);
    assert.strictEqual(typeof cs.stats().lastDecodeMs, 'number');
    assert.strictEqual(cs.stats().lastError, null);
});
test('cover: Szenen-Cache höchstens 12, Schlüssel id|key', async () => {
    const cs = new Covers({}); const e = await cs.add('a', fx('cover.png'));
    const small = (k) => ({ key: 't' + k, w: 64, h: 48, bright: 0.55, sat: 1.5, vignette: 0, bottomShade: 0.45, cover: { x: 4, y: 4, size: 32, r: 4 }, shadow: { dy: 3, blur: 6, alpha: 0.5 } });
    const first = cs.scene(e, small(0));
    for (let i = 1; i < 14; i++) cs.scene(e, small(i));
    assert.strictEqual(cs.stats().scenes, 12);
    assert.notStrictEqual(cs.scene(e, small(0)), first);
    const n = cs.scene(null, small(20));
    assert.strictEqual(cs.scene(null, small(20)), n);
    assert.notStrictEqual(n, cs.scene(e, small(20)));
});
test('cover: sharp höchstens sharpSize, base 64², quadratisch aus Rechteck', async () => {
    const c = new Canvas(900, 600); c.clear('#336699');
    const cs = new Covers({ sharpSize: 560 });
    const e = await cs.add('big', c.png());
    assert.strictEqual(e.sharp.w, 560); assert.strictEqual(e.sharp.h, 560);
    assert.strictEqual(e.base.w, 64); assert.strictEqual(e.base.h, 64);
    assert.strictEqual(e.id, 'big');
});
test('cover: Szene ohne cover-Feld, unbekanntes Format ergibt format', async () => {
    const cs = new Covers({}); const e = await cs.add('a', fx('cover.png'));
    const sc = cs.scene(e, { key: 'x', w: 100, h: 50, bright: 0.5, sat: 1.2, vignette: 0.3, bottomShade: 0.4, cover: null, shadow: null });
    assert.strictEqual(sc.w, 100); assert.strictEqual(sc.data[sc.data.length - 1], 255);
    assert.strictEqual(await cs.add('g', Buffer.from('GIF89a......')), null);
    assert.strictEqual(cs.stats().lastError.kind, 'format');
});
test('cover: Szene mit Cover zeigt das scharfe Cover in der Mitte des Quadrats', async () => {
    const c = new Canvas(200, 200); c.clear('#ff0000');
    const cs = new Covers({}); const e = await cs.add('red', c.png());
    const sc = cs.scene(e, L);
    const i = ((L.cover.y + 268) * 1920 + L.cover.x + 268) * 4;
    assert.ok(sc.data[i] > 240 && sc.data[i + 1] < 15, Array.from(sc.data.slice(i, i + 3)).join(','));
});

test('Szene: Design-Hintergründe (einfarbig, Verlauf ins Cover, Schallplatte) bauen ohne Fehler', async () => {
    const P = app('player');
    const cs = new Covers({ maxScenes: 20 });
    const e = await cs.add('x', require('fs').readFileSync(require('path').join(__dirname, 'fixtures/cover.png')));
    for (const d of P.DESIGNS) {
        const L = P.layout(960, 360, false, { design: d });
        const sc = cs.scene(e, L);
        assert.strictEqual(sc.data.length, 960 * 360 * 4, d);
        assert.ok(cs.scene(null, L).data.length === 960 * 360 * 4, d + ' without a cover');
    }
    const N = cs.scene(e, P.layout(960, 360, false, { design: 'nacht' }));
    assert.deepStrictEqual(Array.from(N.data.slice(0, 3)), [0, 0, 0], 'Nacht: black');
});

test('cover: front mit dem behaltenen Hintergrund (keepBg) gleich wie ohne, in jedem Design und im Ruhemodus', async () => {
    const P = app('player');
    const png = fs.readFileSync(path.join(__dirname, 'fixtures/cover.png'));
    for (const d of P.DESIGNS) {
        for (const idle of [false, true]) {
            const L = P.layout(960, 360, idle, { design: d });
            const a = new Covers({ maxScenes: 4 }), b = new Covers({ maxScenes: 4 });
            const ea = await a.add('x', png), eb = await b.add('x', png);
            a.scene(ea, L);
            b.scene(eb, L, { keepBg: true });
            const fa = a.front(ea, L), fb = b.front(eb, L);
            if (!fa) { assert.strictEqual(fb, null, d); continue; }
            assert.deepStrictEqual([fb.x, fb.y, fb.w, fb.h], [fa.x, fa.y, fa.w, fa.h], d);
            assert.ok(Buffer.from(fa.data.buffer).equals(Buffer.from(fb.data.buffer)), d + (idle ? ' idle' : '') + ': same front');
            assert.strictEqual(b.bgs.size, 0, 'front took it');
            assert.strictEqual(b.built, 2);
        }
    }
    // kept but no front: dropBgs lets it go; no keepBg without a cover in the layout
    const c = new Covers({ maxScenes: 4 }), e = await c.add('x', png);
    c.scene(e, L, { keepBg: true });
    assert.strictEqual(c.bgs.size, 1);
    c.dropBgs();
    assert.strictEqual(c.bgs.size, 0);
    c.scene(e, Object.assign({}, L, { key: 'none', cover: null }), { keepBg: true });
    assert.strictEqual(c.bgs.size, 0);
});
