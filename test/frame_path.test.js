'use strict';
// The frame path to the renderer without new buffers per frame (kit/PATCHES-np.md: renderd.js frame(), display.js
// _send/_keep). With the glow a frame is ~48 KB of draw words 30-60 times a second; Node 8 frees buffers late.
const { test, assert, kit } = require('./h');

const { RenderClient, nativeImageOps } = kit('renderd');
const { Recorder, setImage, OP } = kit('record');
const { Display } = kit('display');

const quiet = { info: () => {}, warn: () => {}, error: () => {} };
/** a client on a stand-in socket: bufferSize says whether the last write is still queued */
function sockClient(native) {
    const c = new RenderClient('gs_test', quiet, { native: !!native, pixmaps: !!native });
    const sock = { bufferSize: 0, writes: [], write(b) { this.writes.push(b); return true; }, destroy() {} };
    c.sock = sock; c.connected = true; c.ready = true; c.native = !!native; c.pixmaps = !!native;
    c.placement = { x: 0, y: 0, w: 1920, h: 720, scale: 1, ox: 0, oy: 0 };
    return { c, sock };
}
function frameRec(seed) {
    const r = new Recorder(1920, 720);
    r.clear('#000000');
    const v = [];
    for (let i = 0; i < 300; i++) v.push(i + seed, i * 2, 0xff0000ff, i + 1, i * 2 + 1, 0x00ff00ff, i + 2, i * 2 + 2, 0x0000ffff);
    r.shadedTris(v);
    return r;
}
const payload = (b) => new Uint32Array(b.buffer.slice(b.byteOffset + 8, b.byteOffset + b.length));

test('frame: Nachricht wie bisher (Typ 7, Länge, Wörter), Puffer wiederverwendet, solange der Socket frei ist', () => {
    const { c, sock } = sockClient(false);
    const a = frameRec(1), b = frameRec(2);
    c.frame(a);
    const m1 = sock.writes[0], p1 = payload(m1);
    assert.strictEqual(m1.readUInt32LE(0), 7);
    assert.strictEqual(m1.readUInt32LE(4), a.words().byteLength);
    assert.strictEqual(m1.length, 8 + a.words().byteLength);
    assert.deepStrictEqual(Array.from(p1), Array.from(a.words()));
    c.frame(b);
    const m2 = sock.writes[1];
    assert.strictEqual(m2.buffer, m1.buffer, 'same memory as the frame before (it was passed on)');
    assert.deepStrictEqual(Array.from(payload(m2)), Array.from(b.words()));
});

test('frame: noch nicht weitergegebener Puffer bleibt unberührt (neuer Puffer)', () => {
    const { c, sock } = sockClient(false);
    const a = frameRec(1), b = frameRec(2);
    c.frame(a);
    const before = Array.from(payload(sock.writes[0]));
    sock.bufferSize = 4096;                     // the first frame still waits in the socket
    c.frame(b);
    assert.notStrictEqual(sock.writes[1].buffer, sock.writes[0].buffer);
    assert.deepStrictEqual(Array.from(payload(sock.writes[0])), before, 'queued frame not overwritten');
    assert.deepStrictEqual(Array.from(payload(sock.writes[1])), Array.from(b.words()));
});

test('frame: mgu-render/1 mit Pixmaps schreibt Op 18 nativ in den Nachrichtenpuffer, die Aufnahme bleibt upstream', () => {
    setImage(9301, 2, 2, new Uint8Array(16).fill(200));
    const { c, sock } = sockClient(true);
    c.sent.pixmap.set(9301, { w: 2, h: 2, fmt: 2 }); c.sent.image.set(9301, 1);
    const r = frameRec(3);
    r.image(9301, 5, 6, 7, 8);
    const u = new Uint32Array(r.words());
    c.frame(r);
    const m = sock.writes.filter((b) => b.readUInt32LE(0) === 7).pop();
    assert.deepStrictEqual(Array.from(payload(m)), Array.from(nativeImageOps(u)));
    assert.deepStrictEqual(Array.from(r.words()), Array.from(u), 'recording unchanged');
    const i = Array.from(u).indexOf(OP.IMAGE, u.length - 8);
    assert.ok(i > 0);
});

test('nativeImageOps: schreibt in ein übergebenes Feld', () => {
    setImage(9302, 2, 2, new Uint8Array(16).fill(200));
    const r = frameRec(4);
    r.image(9302, 1, 2, 3, 4);
    const u = r.words(), out = new Uint32Array(u.length + 10);
    const o = nativeImageOps(u, out.subarray(0, u.length));
    assert.strictEqual(o.buffer, out.buffer);
    assert.deepStrictEqual(Array.from(o), Array.from(nativeImageOps(u)));
});

/** a display with a stand-in renderer (only what _send and _keep touch) */
function fakeDisplay() {
    const d = Object.create(Display.prototype);
    d.lastWords = null; d.lastSent = 0; d.frames = 0; d.statT = Date.now(); d.keepTimer = { unref() {} };
    d.sent = [];
    d.gpu = { frame: (r) => d.sent.push(new Uint32Array(r.words())) };
    d.log = quiet;
    return d;
}

test('display: gleiches Bild wird nicht noch einmal gesendet, ein anderes schon (ohne neue Kopien)', () => {
    const d = fakeDisplay();
    const a = frameRec(1), b = frameRec(2);
    d._send('X', a, null, false);
    d._send('X', a, null, false);
    assert.strictEqual(d.sent.length, 1, 'identical frame within a second: skipped');
    const kept = d.lastWords.buffer;
    d._send('X', b, null, false);
    assert.strictEqual(d.sent.length, 2);
    assert.strictEqual(d.lastWords.buffer, kept, 'the comparison copy reuses its memory');
    d._send('X', b, null, false);
    assert.strictEqual(d.sent.length, 2);
    d._send('X', a, null, false);
    assert.strictEqual(d.sent.length, 3);
});

test('display: der letzte Rahmen (Wachhund, HMI-Bild) ist der zuletzt gesendete, Speicher wiederverwendet', () => {
    const d = fakeDisplay();
    const a = frameRec(1), b = frameRec(2);
    d._send('X', a, null, false);
    const L1 = d.last, w1 = L1.frame.words();
    assert.deepStrictEqual(Array.from(w1), Array.from(a.words()));
    d._send('X', b, null, false);
    const w2 = d.last.frame.words();
    assert.strictEqual(w2.buffer, w1.buffer);
    assert.deepStrictEqual(Array.from(w2), Array.from(b.words()));
    a.reset(); a.clear('#ffffff');
    assert.deepStrictEqual(Array.from(d.last.frame.words()), Array.from(b.words()), 'a copy, not the recorder');
    assert.ok(d.last.frame.images instanceof Set && d.last.frame.atlases instanceof Set);
});
