'use strict';
const { test, assert, app } = require('./h');
const { CoverAssembler } = app('chunks');
const data = Buffer.from(Array.from({ length: 50000 }, (_, i) => i & 255));
const parts = (buf, n) => { const out = []; for (let o = 0; o < buf.length; o += n) out.push({ offset: o, coverArt: buf.slice(o, o + n) }); return out; };
const msg = (p, extra) => Object.assign({ totalSize: data.length, coverArtId: 3, trackId: 9, sink: 0 }, p, extra || {});
test('chunks: falsche Reihenfolge ergibt genau einmal das Cover', () => {
    const a = new CoverAssembler({});
    const ps = parts(data, 16384).reverse();
    const res = ps.map((p) => a.push(msg(p)));
    assert.strictEqual(res.filter(Boolean).length, 1);
    assert.ok(res[res.length - 1].bytes.equals(data));
    assert.strictEqual(a.push(msg(ps[0])), null);
});
test('chunks: Array und base64', () => {
    const a = new CoverAssembler({});
    const small = Buffer.from([1, 2, 3, 4]);
    assert.strictEqual(a.push({ totalSize: 4, offset: 0, coverArt: [1, 2], coverArtId: 1, trackId: 1 }), null);
    const r = a.push({ totalSize: 4, offset: 2, coverArt: Buffer.from([3, 4]).toString('base64'), coverArtId: 1, trackId: 1 });
    assert.ok(r.bytes.equals(small));
});
test('chunks: neue Kennung verwirft Halbfertiges', () => {
    const a = new CoverAssembler({});
    const ps = parts(data, 16384);
    a.push(msg(ps[0])); a.push(msg(ps[1]));
    a.push(msg(ps[2], { coverArtId: 4 }));
    assert.strictEqual(a.push(msg(ps[3])), null);
});
test('chunks: offset 0 nach Abschluss liefert erneut', () => {
    const a = new CoverAssembler({});
    const ps = parts(data, 16384);
    ps.forEach((p) => a.push(msg(p)));
    const again = ps.map((p) => a.push(msg(p))).filter(Boolean);
    assert.strictEqual(again.length, 1);
});
test('chunks: leer und zu groß', () => {
    const a = new CoverAssembler({ maxBytes: 1000 });
    assert.deepStrictEqual(a.push({ totalSize: 0, offset: 0, coverArt: [] }), { none: true });
    assert.ok(a.push({ totalSize: 5000, offset: 0, coverArt: [1], coverArtId: 2, trackId: 2 }).tooBig);
});
test('chunks: doppelte, ueberlappende Teilstuecke und Ueberlaenge', () => {
    const a = new CoverAssembler({});
    const d = Buffer.from([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
    const m2 = (offset, bytes) => ({ totalSize: 10, offset, coverArt: bytes, coverArtId: 'x', trackId: 1 });
    assert.strictEqual(a.push(m2(2, d.slice(2, 6))), null);
    assert.strictEqual(a.push(m2(2, d.slice(2, 6))), null);
    assert.strictEqual(a.push(m2(4, d.slice(4, 8))), null);
    // reaches past totalSize: cut off
    const r = a.push(m2(7, Buffer.concat([d.slice(7), Buffer.from([99, 99, 99])])));
    assert.strictEqual(r, null);
    const r2 = a.push(m2(0, d.slice(0, 2)));
    assert.ok(r2 && r2.bytes.equals(d) && typeof r2.id === 'string');
});
test('chunks: reset und gleiche Kennung wie vorher ergibt gleiche id', () => {
    const a = new CoverAssembler({});
    const r1 = a.push({ totalSize: 2, offset: 0, coverArt: [1, 2], coverArtId: 5, trackId: 1 });
    a.reset();
    const r2 = a.push({ totalSize: 2, offset: 0, coverArt: [1, 2], coverArtId: 5, trackId: 1 });
    assert.ok(r1 && r2 && r1.id === r2.id);
});
test('chunks: kaputte Eingaben', () => {
    const a = new CoverAssembler({});
    assert.strictEqual(a.push(null), null);
    assert.strictEqual(a.push({ totalSize: 4, offset: 0, coverArt: null, coverArtId: 1, trackId: 1 }), null);
    assert.strictEqual(a.push({ totalSize: 4, offset: -3, coverArt: [1], coverArtId: 1, trackId: 1 }), null);
    assert.strictEqual(a.push({ totalSize: 4, offset: 9, coverArt: [1], coverArtId: 1, trackId: 1 }), null);
});
