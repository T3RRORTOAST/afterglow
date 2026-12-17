'use strict';
// kit/runtime/renderd.js + display.js (now-playing patch, kit/PATCHES-np.md): pixel images as mgu-render/1 pixmaps,
// op 18 in the native form, the upstream path unchanged, the fallback for a renderer without pixmaps.
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const { test, assert, kit } = require('./h');

const { RenderClient, nativeImageOps, X } = kit('renderd');
const { Recorder, setImage, OP } = kit('record');

const quiet = { info: () => {}, warn: () => {}, error: () => {} };
const tmp = (name) => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'np-renderd-')), name);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** the messages in a byte stream: [{ type, p }] (p: payload) */
function parse(b) {
    const out = [];
    let o = 0;
    while (o + 8 <= b.length) {
        const type = b.readUInt32LE(o), len = b.readUInt32LE(o + 4);
        out.push({ type, p: b.slice(o + 8, o + 8 + len) });
        o += 8 + len;
    }
    assert.strictEqual(o, b.length, 'whole messages');
    return out;
}
const u32 = (p, i) => p.readUInt32LE(i * 4);
const f32 = (p, i) => p.readFloatLE(i * 4);
/** an opaque test picture w x h whose bytes say where they are */
function picture(w, h, seed) {
    const d = new Uint8Array(w * h * 4);
    for (let i = 0; i < d.length; i++) d[i] = (i * 7 + seed) & 255;
    return d;
}
/** a client writing to a file; -> { c, read() (the messages since the last read) } */
async function fileClient(opts) {
    const file = tmp('stream.bin');
    const c = new RenderClient('gs_test', quiet, Object.assign({ file }, opts));
    const ready = new Promise((r) => c.on('ready', r));
    c.connect();
    await ready;
    let at = 0;
    return {
        c,
        read() { const b = fs.readFileSync(file); const m = parse(b.slice(at)); at = b.length; return m; },
        close() { c.close(); },
    };
}
const PL = { x: 0, y: 0, w: 1920, h: 720, scale: 1, ox: 0, oy: 0 };

test('renderd: mgu-render/1 mit Pixmaps - X_PIXMAP, X_PIXELS in Zeilenbändern, Op 18 nativ', async () => {
    const f = await fileClient({ native: true, pixmaps: true });
    try {
        assert.ok(f.c.native && f.c.pixmaps);
        let m = f.read();
        assert.strictEqual(m[0].type, 1);
        assert.ok(m[0].p.toString().indexOf('proto=mgu-render/1') > 0);
        assert.strictEqual(m[1].type, X.MODE);
        f.c.place(PL);
        f.read();
        // a big picture (a 1920 x 720 scene: 5.5 MB) in several messages, each well below the 24 MiB cap
        const W = 1920, H = 720, data = picture(W, H, 3);
        setImage(9101, W, H, data);
        const r = new Recorder(1920, 720);
        r.clear('#000000');
        r.alpha(0.5);
        r.image(9101, 10, 20, 300, 200);
        r.alpha(1);
        r.text('x', 5, 50, 20, '#ffffff');
        const writes = [], w0 = f.c._write.bind(f.c);
        f.c._write = (b) => { writes.push(b); return w0(b); };
        f.c.frame(r);
        f.c._write = w0;
        // the rows go out as views of the picture itself: no buffer of a MB or more is made for them
        assert.ok(writes.some((b) => b.buffer === data.buffer), 'rows from the picture itself');
        assert.ok(writes.every((b) => b.buffer === data.buffer || b.length < 1 << 20), 'no big copies: ' + writes.map((b) => b.length).join(','));
        m = f.read();
        const def = m.filter((x) => x.type === X.PIXMAP), px = m.filter((x) => x.type === X.PIXELS), fr = m.filter((x) => x.type === 7);
        assert.strictEqual(m.filter((x) => x.type === 9 || x.type === 10).length, 0, 'no IMAGE / CLAIM numbers');
        assert.strictEqual(def.length, 1);
        assert.deepStrictEqual([0, 1, 2, 3, 4].map((i) => u32(def[0].p, i)), [9101, W, H, 2, 1], 'RGBA opaque, linear');
        assert.ok(px.length >= 2, 'split');
        const got = Buffer.alloc(W * H * 4);
        let row = 0;
        px.forEach((x) => {
            assert.ok(x.p.length <= 8 << 20, 'well below the cap: ' + x.p.length);
            assert.strictEqual(u32(x.p, 0), 9101); assert.strictEqual(u32(x.p, 1), 1);
            const rx = u32(x.p, 2), ry = u32(x.p, 3), rw = u32(x.p, 4), rh = u32(x.p, 5);
            assert.deepStrictEqual([rx, ry, rw], [0, row, W]);
            assert.strictEqual(x.p.length, 24 + rw * rh * 4);
            x.p.copy(got, ry * W * 4, 24);
            row += rh;
        });
        assert.strictEqual(row, H, 'every row');
        assert.ok(got.equals(Buffer.from(data.buffer)), 'the pixels as given');
        // pixmap before the frame; op 18 as x y w h r id
        assert.ok(m.indexOf(def[0]) < m.indexOf(fr[0]) && m.indexOf(px[px.length - 1]) < m.indexOf(fr[0]));
        const p = fr[0].p, n = p.length / 4;
        let at = -1;
        for (let i = 0; i < n; i++) if (u32(p, i) === OP.IMAGE && f32(p, i + 1) === 10) { at = i; break; }
        assert.ok(at >= 0, 'op 18');
        assert.deepStrictEqual([1, 2, 3, 4, 5].map((k) => f32(p, at + k)), [10, 20, 300, 200, 0]);
        assert.strictEqual(u32(p, at + 6), 9101);
        // the recorder keeps its own form (software playback, the display's frame comparison)
        assert.strictEqual(r.words()[r.words().indexOf(OP.IMAGE) + 1], 9101);
        // the same frame again: nothing uploaded again
        f.c.frame(r);
        m = f.read();
        assert.deepStrictEqual(m.map((x) => x.type), [7]);
        // a new picture of the same size: pixels only (no X_PIXMAP: it would clear the picture)
        setImage(9101, W, H, picture(W, H, 5));
        r.reset(); r.image(9101, 0, 0, 1920, 720);
        f.c.frame(r);
        m = f.read();
        assert.strictEqual(m.filter((x) => x.type === X.PIXMAP).length, 0);
        assert.ok(m.filter((x) => x.type === X.PIXELS).length >= 2);
        // another size: defined again
        setImage(9101, 64, 32, picture(64, 32, 1));
        r.reset(); r.image(9101, 0, 0, 64, 32);
        f.c.frame(r);
        m = f.read();
        assert.deepStrictEqual(m.map((x) => x.type), [X.PIXMAP, X.PIXELS, 7]);
        assert.deepStrictEqual([u32(m[0].p, 1), u32(m[0].p, 2)], [64, 32]);
        // a new placement size: the renderer dropped everything, so it all goes up again
        f.c.place(Object.assign({}, PL, { w: 1600, h: 520 }));
        f.read();
        f.c.frame(r);
        m = f.read();
        assert.deepStrictEqual(m.map((x) => x.type), [X.PIXMAP, X.PIXELS, 7]);
    } finally { f.close(); }
});

test('renderd: Upstream unverändert - IMAGE (9) und Op 18 als id ver x y w h', async () => {
    const f = await fileClient({});
    try {
        let m = f.read();
        assert.strictEqual(m[0].p.toString().replace(/\0+$/, ''), 'gs_test', 'plain HELLO (padded)');
        f.c.place(PL);
        f.read();
        const im = setImage(9102, 4, 2, picture(4, 2, 0));
        const r = new Recorder(1920, 720);
        r.image(9102, 1, 2, 3, 4);
        f.c.frame(r);
        m = f.read();
        assert.deepStrictEqual(m.map((x) => x.type), [9, 7]);
        assert.deepStrictEqual([0, 1, 2].map((i) => u32(m[0].p, i)), [9102, 4, 2]);
        assert.strictEqual(m[0].p.length, 12 + 4 * 2 * 4);
        const p = m[1].p;
        assert.deepStrictEqual([u32(p, 0), u32(p, 1), u32(p, 2)], [18, 9102, im.ver]);
        assert.deepStrictEqual([3, 4, 5, 6].map((i) => f32(p, i)), [1, 2, 3, 4]);
    } finally { f.close(); }
});

test('renderd: mgu-render/1 ohne Pixmaps zeichnet keine Bilder (wie bisher, Warnung)', async () => {
    const warns = [];
    const file = tmp('s.bin');
    const c = new RenderClient('gs_test', { info: () => {}, warn: (s) => warns.push(s), error: () => {} }, { file, native: true });
    await new Promise((r) => { c.on('ready', r); c.connect(); });
    c.place(PL);
    setImage(9103, 2, 2, picture(2, 2, 0));
    const r = new Recorder(10, 10); r.image(9103, 0, 0, 2, 2);
    c.frame(r);
    c.close();
    const m = parse(fs.readFileSync(file));
    assert.ok(!m.some((x) => x.type === X.PIXMAP || x.type === X.PIXELS || x.type === 9));
    assert.ok(warns.some((w) => /upstream dialect/.test(w)));
});

test('renderd: nativeImageOps schreibt nur Op 18 um, unbekannte Ops -> null', () => {
    setImage(9104, 2, 2, picture(2, 2, 0));
    const r = new Recorder(400, 300);
    r.clear('#102030');
    r.fillRect(1, 2, 3, 4, '#ff0000');
    r.gradientRect(0, 0, 10, 10, [[0, '#000000'], [0.5, '#888888'], [1, '#ffffff']]);
    r.roundRect(1, 1, 50, 20, 5, '#00ff00');
    r.strokeRoundRect(1, 1, 50, 20, 5, 2, '#00ff00');
    r.circle(30, 30, 10, '#0000ff');
    r.quad([[0, 0], [10, 0], [10, 10], [0, 10]], '#ffffff');
    r.text('Ab', 10, 40, 24, '#ffffff');
    r.image(9104, 5, 6, 7, 8);
    r.alpha(0.3).xf(2, 1, 1).clip(0, 0, 5, 5).noclip().xf();
    r.image(9104, 50, 60, 70, 80);
    const u = r.words(), o = nativeImageOps(u);
    assert.ok(o && o.length === u.length && o !== u);
    const f = new Float32Array(o.buffer, o.byteOffset, o.length);
    const diff = [];
    for (let i = 0; i < u.length; i++) if (u[i] !== o[i]) diff.push(i);
    const imgs = [];
    for (let i = 0; i < u.length; i++) if (u[i] === OP.IMAGE && u[i + 1] === 9104) imgs.push(i);
    assert.strictEqual(imgs.length, 2);
    imgs.forEach((i, k) => {
        assert.deepStrictEqual([f[i + 1], f[i + 2], f[i + 3], f[i + 4], f[i + 5]], k ? [50, 60, 70, 80, 0] : [5, 6, 7, 8, 0]);
        assert.strictEqual(o[i + 6], 9104);
    });
    assert.ok(diff.every((i) => imgs.some((s) => i > s && i <= s + 6)), 'nothing else changed');
    const bad = new Uint32Array([1, 0, 99, 1, 2]);
    assert.strictEqual(nativeImageOps(bad), null);
    assert.strictEqual(nativeImageOps(new Uint32Array([2, 0, 0])), null, 'cut off');
});

/* a stand-in renderer on a Unix socket: answers HELLO as told, records what comes */
function daemon(answer) {
    const sock = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'npd-')), 'r.sock');
    const conns = [];
    const srv = net.createServer((s) => {
        const c = { msgs: [], buf: Buffer.alloc(0), s };
        conns.push(c);
        s.on('data', (d) => {
            c.buf = Buffer.concat([c.buf, d]);
            while (c.buf.length >= 8 && c.buf.length >= 8 + c.buf.readUInt32LE(4)) {
                const type = c.buf.readUInt32LE(0), len = c.buf.readUInt32LE(4), p = c.buf.slice(8, 8 + len);
                c.buf = c.buf.slice(8 + len);
                c.msgs.push({ type, p });
                if (type === 1) answer(c, p.toString('utf8').split('\0'));
            }
        });
        s.on('error', () => {});
    });
    return new Promise((r) => srv.listen(sock, () => r({ sock, conns, close: () => srv.close() })));
}
const out = (type, words) => { const b = Buffer.alloc(8 + words.length * 4); b.writeUInt32LE(type, 0); b.writeUInt32LE(words.length * 4, 4); words.forEach((w, i) => b.writeUInt32LE(w >>> 0, 8 + i * 4)); return b; };
const X_READY = (caps, side) => out(0x4d520101, [1, 1, caps, 0, 0, 0, 0, 108, 82, 1790, 638, side, 60000]);
const READY = out(101, [4, 1920, 720, 1]);

test('renderd: Renderer mit Pixmaps (Socket) - nativ, Seitenlänge aus X_READY', async () => {
    const d = await daemon((c, hello) => { if (hello.indexOf('proto=mgu-render/1') > 0) c.s.write(X_READY(1 | 2 | 8, 1024)); c.s.write(READY); });
    const c = new RenderClient('gs_test', quiet, { socket: d.sock, native: true, pixmaps: true });
    try {
        await new Promise((r) => { c.on('ready', r); c.connect(); });
        assert.ok(c.native && c.pixmaps && c.touch);
        assert.strictEqual(c.info.pixmapSide, 1024);
        c.place(PL);
        setImage(9105, 1500, 10, picture(1500, 10, 0));   // over the renderer's side: not sent
        setImage(9106, 20, 10, picture(20, 10, 0));
        const r = new Recorder(100, 100); r.image(9105, 0, 0, 10, 10); r.image(9106, 0, 0, 10, 10);
        c.frame(r);
        await wait(100);
        const types = d.conns[0].msgs.map((x) => x.type);
        assert.deepStrictEqual(types.filter((t) => t === X.PIXMAP).length, 1);
        assert.strictEqual(u32(d.conns[0].msgs.find((x) => x.type === X.PIXMAP).p, 0), 9106);
        assert.strictEqual(d.conns.length, 1);
    } finally { c.close(); d.close(); }
});

test('renderd: Renderer ohne Pixmaps (Socket) - sofort neu im Upstream-Dialekt, Bilder als IMAGE', async () => {
    const d = await daemon((c, hello) => { if (hello.indexOf('proto=mgu-render/1') > 0) c.s.write(X_READY(1 | 2, 2048)); c.s.write(READY); });
    const c = new RenderClient('gs_test', quiet, { socket: d.sock, native: true, pixmaps: true });
    try {
        const t0 = Date.now();
        await new Promise((r) => { c.on('ready', r); c.connect(); });
        assert.ok(Date.now() - t0 < 1500, 'at once, not after the 3 s retry');
        assert.ok(!c.native && !c.pixmaps);
        assert.strictEqual(d.conns.length, 2);
        assert.strictEqual(d.conns[1].msgs[0].p.toString().replace(/\0+$/, ''), 'gs_test', 'plain HELLO');
        c.place(PL);
        setImage(9107, 2, 2, picture(2, 2, 0));
        const r = new Recorder(10, 10); r.image(9107, 0, 0, 2, 2);
        c.frame(r);
        await wait(100);
        const types = d.conns[1].msgs.map((x) => x.type);
        assert.ok(types.indexOf(9) >= 0 && types.indexOf(X.PIXMAP) < 0, types.join(','));
    } finally { c.close(); d.close(); }
});

/* ---------- display.js: the dialect switch and the controller where the kit runs the screen ---------- */
function fakeUi() {
    const vis = {};
    return {
        vis,
        onVisible: (fn) => { vis.fn = fn; }, onFocus: () => {}, isVisible: (n) => n === 'PLAYER', hasFocus: () => true,
        visible: () => {}, close: () => Promise.resolve(), rhmi: null,
    };
}
const fakeSettings = { get: () => undefined, onChange: () => {} };
async function display(screen) {
    const { Display } = kit('display');
    const file = tmp('d.bin');
    process.env.MGU_RENDERD_FILE = file;
    try {
        const d = new Display(fakeUi(), quiet, { id: 'gs_test', title: 'T', screens: [screen] }, fakeSettings, () => ({ bg: '#000000' }));
        await wait(20);
        return d;
    } finally { delete process.env.MGU_RENDERD_FILE; }
}

test('display: "pixmaps": true bei "chrome": false -> nativ mit Pixmaps; ohne bleibt Upstream', async () => {
    const a = await display({ name: 'PLAYER', kind: 'canvas', chrome: false, pixmaps: true });
    const b = await display({ name: 'PLAYER', kind: 'canvas', chrome: false });
    const c = await display({ name: 'PLAYER', kind: 'canvas' });
    try {
        assert.ok(a.gpu.opts.native && a.gpu.opts.pixmaps && a.gpu.native && a.gpu.pixmaps);
        assert.ok(!b.gpu.opts.native && !b.gpu.native, 'Doom: upstream as before');
        assert.ok(c.gpu.opts.native && !c.gpu.opts.pixmaps, 'other apps as before');
        process.env.MGU_RENDERD_PROTO = 'upstream';
        const e = await display({ name: 'PLAYER', kind: 'canvas', chrome: false, pixmaps: true });
        delete process.env.MGU_RENDERD_PROTO;
        assert.ok(!e.gpu.opts.native && !e.gpu.opts.pixmaps);
        e.gpu.close();
    } finally { [a, b, c].forEach((d) => d.gpu.close()); }
});

test('display: Kit führt den Bildschirm - Ansprüche ohne leere Kopfzeile, Controller an die App mit "controller": "app"', async () => {
    const d = await display({ name: 'PLAYER', kind: 'canvas', chrome: false, pixmaps: true });
    assert.ok(!d.ccuApp);
    const d2 = await display({ name: 'PLAYER', kind: 'canvas', chrome: false, pixmaps: true, controller: 'app' });
    assert.ok(d2.ccuApp);
    d2.gpu.close();
    try {
        d.gpu.touch = true;
        d._place();
        assert.ok(d.own(), 'the kit runs the screen');
        assert.strictEqual(d.headH(), 0); assert.strictEqual(d.barH(), 0);
        const claims = [];
        d.gpu.claim = (rects) => claims.push(rects);
        d._claimTabs(null, null);
        assert.strictEqual(claims.length, 1);
        assert.strictEqual(claims[0].length, 1, 'no zero-height header rect');
        claims[0].forEach((q) => ['x', 'y', 'w', 'h'].forEach((k) => assert.ok(isFinite(q[k]), JSON.stringify(q))));
        // the controller: the kit's ring unless the app asked for it always
        const got = [];
        let kitCcu = 0;
        d._ccu = () => { kitCcu++; };
        d.onCcu = (v) => got.push(v);
        d.gpu.emit('ccu', { frontRotaryEncoderOperation: 1, frontRotaryEncoderPushButton: 0, frontRotaryEncoderDeflection: 0 });
        assert.deepStrictEqual([got.length, kitCcu], [0, 1]);
        d.ccuApp = true;
        d.gpu.emit('ccu', { frontRotaryEncoderOperation: 2, frontRotaryEncoderPushButton: 0, frontRotaryEncoderDeflection: 0 });
        assert.deepStrictEqual([got.length, kitCcu], [1, 1]);
        d.sheet = { draw: () => [] };
        d.gpu.emit('ccu', { frontRotaryEncoderOperation: 3, frontRotaryEncoderPushButton: 0, frontRotaryEncoderDeflection: 0 });
        assert.deepStrictEqual([got.length, kitCcu], [1, 2], 'a sheet over the page keeps it');
        d.sheet = null;
        // taps: on a target of the page it runs; elsewhere onTap
        const ran = [], taps = [];
        d.pageTargets = [{ x: 100, y: 100, w: 90, h: 90, key: 'play', run: () => ran.push('play') }];
        d.onTap = (x, y) => taps.push([x, y]);
        d._touch(1, 140, 140); d._touch(3, 141, 141);
        d._touch(1, 400, 300); d._touch(3, 401, 300);
        await wait(10);
        assert.deepStrictEqual(ran, ['play']);
        assert.deepStrictEqual(taps, [[401, 300]]);
        // a sheet over the page: the HMI's back arrow column (below its header) is the app's, a tap there goes back
        // in the sheet instead of leaving the app (now-playing patch)
        let backs = 0;
        d.sheet = { draw: () => [], back: () => { backs++; return null; } };
        claims.length = 0;
        d._claimTabs(null, null);
        const pl = d.place, scr = (q) => ({ x: q.x * pl.scale + pl.ox, y: q.y * pl.scale + pl.oy, w: q.w * pl.scale, h: q.h * pl.scale });
        const col = claims[0].map(scr).find((q) => Math.round(q.x) === 0);
        assert.ok(col && col.y >= 90 && col.w <= 84.5, 'back column claimed below the header: ' + JSON.stringify(claims[0].map(scr)));
        const lx = (40 - pl.ox) / pl.scale, ly = (300 - pl.oy) / pl.scale;
        d._touch(1, lx, ly); d._touch(3, lx, ly);
        await wait(10);
        assert.strictEqual(backs, 1);
        const hy = (40 - pl.oy) / pl.scale;                // home (in the header strip) stays the HMI's
        d._touch(1, lx, hy); d._touch(3, lx, hy);
        await wait(10);
        assert.strictEqual(backs, 1);
        d.sheet = null;
        claims.length = 0;
        d._claimTabs(null, null);
        assert.ok(!claims[0].map(scr).some((q) => Math.round(q.x) === 0), 'without a sheet the column is the HMI\'s');
        // the kit's header over a "chrome": false page (setHeader, now-playing patch): drawn over the app's frame, its
        // name and tabs claimed, the HMI's status corner beside it not (its pull-down), a tab tap to ctx.onTab
        const tabbed = [];
        d.onTab = (i, shut) => tabbed.push([i, shut]);
        d.setHeader({ tabs: ['Player', 'Einstellungen'], sel: 0, settings: 1, badges: [] });
        claims.length = 0;
        const f = d.canvas(pl.w, pl.h);
        assert.strictEqual(f.chrome, null, 'the app\'s own frame stays its own (no copy per frame)');
        f.fillRect(0, 0, pl.w, pl.h, '#203040');
        await d.present('PLAYER', f, () => Promise.resolve());
        const tabs = d.chromeRec.tabRects;
        assert.deepStrictEqual(tabs.map((t) => t.i), [0, 1], 'Player, Einstellungen');
        assert.ok(d.headEnd > tabs[1].x + tabs[1].w - 1 && d.headEnd < 1340, 'the header ends before the status corner: ' + d.headEnd);
        const cl = claims[claims.length - 1].map(scr);
        assert.ok(cl.some((q) => Math.round(q.y) === 0 && Math.round(q.h) === 80 && Math.round(q.x + q.w) === Math.round(d.headEnd)), 'the header to its end: ' + JSON.stringify(cl));
        assert.ok(cl.some((q) => Math.round(q.y) === 80), 'the page from y 80');
        assert.ok(!cl.some((q) => q.y < 80 && q.x + q.w > d.headEnd + 1), 'nothing in the status corner');
        const at = (t) => [(t.x + t.w / 2 - pl.ox) / pl.scale, (40 - pl.oy) / pl.scale];
        const [t1x, t1y] = at(tabs[1]);
        d._touch(1, t1x, t1y); d._touch(3, t1x, t1y);
        taps.length = 0;
        const [cx, cy] = [(1700 - pl.ox) / pl.scale, (40 - pl.oy) / pl.scale];
        d._touch(1, cx, cy); d._touch(2, cx, 300); d._touch(3, cx, 300);
        await wait(10);
        assert.deepStrictEqual(tabbed, [[1, false]], 'the Settings tab is the app\'s');
        assert.deepStrictEqual(taps, [], 'a gesture from the status corner ignored');
        // a settings sheet open: that tab lit; Player closes it
        d.sheet = { draw: () => [], settings: true, back: () => null };
        assert.strictEqual(d._tabList().sel, 1);
        let closed = 0;
        const cs = d.closeSheet.bind(d);
        d.closeSheet = () => { closed++; d.sheet = null; };
        d._openTab(1);
        assert.deepStrictEqual([tabbed.length, closed], [1, 0], 'Settings again: nothing');
        d._openTab(0);
        assert.deepStrictEqual([tabbed[1], closed], [[0, true], 1]);
        d.closeSheet = cs;
        d.setHeader(null);
        claims.length = 0;
        d._claimTabs(null, null);
        assert.ok(claims[0].map(scr).some((q) => q.y < 1), 'setHeader(null): all of it the app\'s again');
    } finally { d.gpu.close(); clearInterval(d.keepTimer); }
});
