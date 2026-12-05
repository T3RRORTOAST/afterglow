'use strict';
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const { test, assert, app, ROOT } = require('./h');
const d = app('decode');
const fx = (n) => fs.readFileSync(path.join(ROOT, 'test', 'fixtures', n));
test('sniff', () => {
    assert.strictEqual(d.sniff(fx('cover.png')), 'png');
    assert.strictEqual(d.sniff(fx('cover.jpg')), 'jpeg');
    assert.strictEqual(d.sniff(Buffer.from('GIF89a')), null);
});
test('PNG 300x300 dekodiert, Alpha 255', () => {
    const im = d.decode(fx('cover.png'));
    assert.strictEqual(im.w, 300); assert.strictEqual(im.h, 300); assert.strictEqual(im.data.length, 300 * 300 * 4);
    assert.strictEqual(im.data[3], 255);
});
test('JPEG dekodiert, ähnlich zum PNG', () => {
    const a = d.decode(fx('cover.png')), b = d.decode(fx('cover.jpg'));
    let diff = 0; for (let i = 0; i < a.data.length; i += 4 * 97) diff += Math.abs(a.data[i] - b.data[i]);
    assert.ok(diff / (a.data.length / (4 * 97)) < 20);
});
test('kaputt und unbekannt', () => {
    assert.throws(() => d.decode(fx('broken.bin')), (e) => e.kind === 'corrupt');
    assert.throws(() => d.decode(Buffer.from('hello world')), (e) => e.kind === 'format');
});

// --- hand-built PNGs ---
const crc = (b) => { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } c = 0xffffffff; for (const x of b) c = t[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
const SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
function ihdr(w, h, depth, ct, interlace) {
    const b = Buffer.alloc(13); b.writeUInt32BE(w, 0); b.writeUInt32BE(h, 4); b[8] = depth; b[9] = ct; b[12] = interlace || 0; return b;
}
function png(w, h, ct, raw, extra, opts) {
    opts = opts || {};
    const z = zlib.deflateSync(raw);
    const idat = opts.split ? [chunk('IDAT', z.slice(0, 5)), chunk('IDAT', z.slice(5))] : [chunk('IDAT', z)];
    return Buffer.concat([SIG, chunk('IHDR', ihdr(w, h, opts.depth || 8, ct, opts.interlace))].concat(extra || [], idat, [chunk('IEND', Buffer.alloc(0))]));
}
/** Filter rows of unfiltered bytes (bpp bytes per pixel) with filter type f (0..4). */
function filterRows(rows, bpp, f) {
    const out = [];
    let prev = Buffer.alloc(rows[0].length);
    rows.forEach((row) => {
        const o = Buffer.alloc(row.length + 1); o[0] = f;
        for (let i = 0; i < row.length; i++) {
            const a = i >= bpp ? row[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
            let p = 0;
            if (f === 1) p = a; else if (f === 2) p = b; else if (f === 3) p = (a + b) >> 1;
            else if (f === 4) { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
            o[i + 1] = (row[i] - p) & 255;
        }
        out.push(o); prev = row;
    });
    return Buffer.concat(out);
}
function rgbRows(w, h) {
    const rows = [];
    for (let y = 0; y < h; y++) { const r = Buffer.alloc(w * 3); for (let x = 0; x < w; x++) { r[x * 3] = (x * 37 + y * 11) & 255; r[x * 3 + 1] = (x * 5 + y * 71) & 255; r[x * 3 + 2] = (x * y * 13) & 255; } rows.push(r); }
    return rows;
}

test('PNG Palette mit tRNS, Filter Paeth', () => {
    const im = d.decode(png(2, 1, 3, Buffer.from([4, 0, 1]), [chunk('PLTE', Buffer.from([255, 0, 0, 0, 255, 0])), chunk('tRNS', Buffer.from([255, 0]))]));
    assert.deepStrictEqual(Array.from(im.data.slice(0, 4)), [255, 0, 0, 255]);
    assert.deepStrictEqual(Array.from(im.data.slice(4, 8)), [0x10, 0x11, 0x14, 255]);
});
test('PNG RGB: alle Filter 0..4 ergeben dieselben Pixel, mehrere IDAT', () => {
    const w = 7, h = 5, rows = rgbRows(w, h);
    for (let f = 0; f <= 4; f++) {
        const im = d.decode(png(w, h, 2, filterRows(rows, 3, f), [], { split: f === 3 }));
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            const i = (y * w + x) * 4;
            assert.deepStrictEqual(Array.from(im.data.slice(i, i + 4)), [rows[y][x * 3], rows[y][x * 3 + 1], rows[y][x * 3 + 2], 255], 'filter ' + f + ' at ' + x + ',' + y);
        }
    }
});
test('PNG Grau, Grau+Alpha, RGBA mit Alpha auf #101114', () => {
    let im = d.decode(png(2, 1, 0, Buffer.from([0, 0, 200])));
    assert.deepStrictEqual(Array.from(im.data), [0, 0, 0, 255, 200, 200, 200, 255]);
    im = d.decode(png(2, 1, 4, Buffer.from([0, 200, 255, 200, 0])));
    assert.deepStrictEqual(Array.from(im.data), [200, 200, 200, 255, 0x10, 0x11, 0x14, 255]);
    im = d.decode(png(1, 1, 6, Buffer.from([0, 255, 255, 255, 128])));
    const exp = [255, 255, 255].map((v, k) => Math.round((v * 128 + [0x10, 0x11, 0x14][k] * 127) / 255));
    near(Array.from(im.data.slice(0, 3)), exp, 1);
    assert.strictEqual(im.data[3], 255);
});
test('PNG: 16 Bit und Interlace sind format, abgeschnitten ist corrupt, falsche CRC egal', () => {
    assert.throws(() => d.decode(png(1, 1, 2, Buffer.alloc(7), [], { depth: 16 })), (e) => e.kind === 'format');
    assert.throws(() => d.decode(png(1, 1, 2, Buffer.alloc(4), [], { interlace: 1 })), (e) => e.kind === 'format');
    const good = png(7, 5, 2, filterRows(rgbRows(7, 5), 3, 1));
    assert.throws(() => d.decode(good.slice(0, good.length - 30)), (e) => e.kind === 'corrupt');
    assert.throws(() => d.decode(good.slice(0, 20)), (e) => e.kind === 'corrupt');
    const bad = Buffer.from(good); bad[29] ^= 0xff; // IHDR CRC
    assert.strictEqual(d.decode(bad).w, 7);
    // too few rows of data
    assert.throws(() => d.decode(png(7, 5, 2, filterRows(rgbRows(7, 3), 3, 0))), (e) => e.kind === 'corrupt');
});
test('PNG: über 16 MP ist tooLarge, ohne zu dekodieren', () => {
    const big = Buffer.concat([SIG, chunk('IHDR', ihdr(5000, 4000, 8, 2)), chunk('IEND', Buffer.alloc(0))]);
    assert.throws(() => d.decode(big), (e) => e.kind === 'tooLarge');
});
test('JPEG: Fehlerklasse bei zu großem Bild', () => {
    // SOF0 claiming 5000x4000 after a valid SOI/DQT-less header
    const j = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0x0f, 0xa0, 0x13, 0x88, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0, 0xff, 0xd9]);
    assert.throws(() => d.decode(j), (e) => e.kind === 'tooLarge' || e.kind === 'corrupt');
    assert.throws(() => d.decode(Buffer.alloc(0)), (e) => e.kind === 'format');
    assert.throws(() => d.decode(null), (e) => e.kind === 'format');
});
const { near } = require('./h');
