'use strict';
/**
 * renderd.js - connection from an app to mgu-renderd (kit/renderd), the GPU renderer.
 *
 *   const gpu = new RenderClient('car_vitals', log);
 *   gpu.on('ready', () => gpu.place({ x, y, w, h, scale, ox, oy }));
 *   gpu.on('tick', () => { ...record a frame...; gpu.frame(recorder); });
 *   gpu.show(true);
 *
 * Fonts, colour ramps and cached layers a frame uses are uploaded once per connection
 * (again after a reconnect or a resize). With `file` instead of a socket path the messages
 * are written to that file (for `mgu-renderd --replay`).
 *
 * opts.native: ask for mgu-render's own dialect (mgu-render/1, the Store's renderer). There touch
 * claims and the controller grab work on one connection, and X_STATE says when the renderer has
 * the app on screen. A renderer that does not speak it answers READY alone and the connection
 * stays in the upstream dialect.
 *
 * Pixel images (record.js setImage, op 18): upstream uploads them as IMAGE (message 9). In mgu-render/1
 * they go up as pixmaps (X_PIXMAP, format 2 = RGBA shown opaque, linear filter, then X_PIXELS in row
 * bands well below the 24 MiB message cap) when X_READY offers pixmaps (caps 8), and op 18 is rewritten
 * into the native form (x y w h r id) as the frame is sent. setImage(..., { premul: true }): format 1 (premultiplied,
 * see-through) instead. opts.pixmaps: the app needs pixel images on
 * this connection - a renderer that speaks mgu-render/1 but offers no pixmaps is left again at once and
 * the connection comes back in the upstream dialect (as for an app that connects without opts.native).
 * (now-playing patch, kit/PATCHES-np.md)
 */
const net = require('net');
const fs = require('fs');
const EventEmitter = require('events');
const rec = require('./record');

// the Store's renderer (mgu-render) first, then the community socket (an older renderer, or mgu-render's
// link): an older renderer still installed beside mgu-render never gets the apps
const SOCKETS = process.env.MGU_RENDERD_SOCKET ? [process.env.MGU_RENDERD_SOCKET] : ['/run/mgu-renderd/renderd.sock', '/run/mgu-render/render.sock'];
const SOCKET = SOCKETS[0];
const isSocket = (p) => { try { return fs.statSync(p).isSocket(); } catch (e) { return false; } };
const M = { HELLO: 1, PLACE: 2, SHOW: 3, ATLAS: 4, RAMP: 5, LAYER: 6, FRAME: 7, DROP_LAYER: 8, IMAGE: 9, GRAB: 10 };
const E = { READY: 101, TICK: 102, ERROR: 103, STATS: 104, CCU: 105 };
// touch (mgu-render, IterioDev's mgu-renderd): message 9 is CLAIM there; 105 and 106 come back as TOUCH and CLOSED
const CLAIM = 9, TOUCH = 105, CLOSED = 106;
// mgu-render/1 (mgu-store native/mgu-render/PROTOCOL.md)
const X = { MODE: 0x4d520001, GRAB: 0x4d520002, PIXMAP: 0x4d520003, PIXELS: 0x4d520004, READY: 0x4d520101, STATE: 0x4d520102, CCU: 0x4d520103 };
const X_MODE_LAYER = 1;
const CAP_PIXMAP = 8;
const PIX_RGBA_PREMUL = 1, PIX_RGBA_OPAQUE = 2, FILTER_LINEAR = 1;
const M_FPS = 12;                         // IterioDev / mgu-render: at most n frames a second (0 = no cap)
const PIXMAP_SIDE = 2048;                // X_READY's largest pixmap side when it does not say
const PIXELS_BYTES = 4 << 20;            // pixel bytes per X_PIXELS message (the renderer ends a connection at 24 MiB)

/* words each draw op takes after its opcode (record.js OP; kit/renderd/PROTOCOL.md "Draw ops"); null: counted below */
const OP_LEN = { 1: 1, 2: 5, 3: null, 4: 6, 5: 7, 6: null, 7: 8, 8: 11, 9: 6, 10: null, 11: null, 12: 3, 13: 4, 14: 0, 15: 9, 16: 1, 17: 3, 18: 6 };
const OP_IMAGE = 18;
/**
 * A recording's words with every op 18 in the native form: upstream `id ver x y w h` (record.js) ->
 * `x y w h r id` (r = 0: square corners). A copy; null if an op is unknown (then nothing is rewritten).
 */
function nativeImageOps(u, out) {
    const o = out || new Uint32Array(u.length);     // out: where to write (same length as u), e.g. a message buffer
    o.set(u);
    let i = 0;
    const n = u.length;
    while (i < n) {
        const op = u[i++];
        let len = OP_LEN[op];
        if (len === undefined) return null;
        if (len === null) {
            if (op === 3) len = 5 + 2 * u[i + 4];             // GRAD x y w h n (t c)*n
            else if (op === 6) len = 6 + 2 * u[i + 5];        // CARD x y w h r n (t c)*n
            else if (op === 10) len = 1 + 9 * u[i];           // TRIS n (x y c)*3n
            else len = 3 + 8 * u[i + 2];                      // GLYPHS atlas c n (x y w h u0 v0 u1 v1)*n
        }
        if (i + len > n) return null;
        if (op === OP_IMAGE) {
            const id = u[i];
            o[i] = u[i + 2]; o[i + 1] = u[i + 3]; o[i + 2] = u[i + 4]; o[i + 3] = u[i + 5];   // x y w h (f32 bits)
            o[i + 4] = 0;                                                                   // r = 0.0
            o[i + 5] = id;
        }
        i += len;
    }
    return o;
}

function msg(type, payload) {
    const len = payload ? payload.length : 0;
    const b = Buffer.allocUnsafe(8 + len + ((4 - (len & 3)) & 3));
    b.writeUInt32LE(type, 0); b.writeUInt32LE(b.length - 8, 4);
    if (len) payload.copy(b, 8);
    if (b.length > 8 + len) b.fill(0, 8 + len);
    return b;
}
function words(u32) { return Buffer.from(u32.buffer, u32.byteOffset, u32.byteLength); }

class RenderClient extends EventEmitter {
    constructor(appId, log, opts) {
        super();
        this.appId = appId;
        this.log = log || console;
        this.opts = opts || {};
        this.sock = null;
        this.connected = false;
        this.ready = false;
        this.screen = { w: 1920, h: 720 };
        this.placement = null;
        this.visible = false;
        this.inbuf = Buffer.alloc(0);
        this.sent = { atlas: new Set(), ramp: new Set(), layer: new Set(), image: new Map(), pixmap: new Map() };
        this.stats = null;
        this.waiting = false;        // a frame was sent, no tick back yet
        this.retry = null;
        this.closed = false;
        this.fd = null;              // file sink
        this.claimed = null;         // the claims sent on this connection (JSON), null: none yet
        this.native = false;         // this connection speaks mgu-render/1 (X_READY came)
        this.info = null;            // X_READY: { touch, controller, frontGate, pixmaps, pixmapSide }
        this.pixmaps = false;        // pixel images go up as pixmaps (mgu-render/1 with caps 8)
        this.onScreen = null;        // X_STATE: the renderer shows us (null: not told)
    }

    /** Socket exists (the renderer is installed and running)? */
    static available(path) { return path ? isSocket(path) : SOCKETS.some(isSocket); }

    connect() {
        if (this.opts.file) {
            this.fd = fs.openSync(this.opts.file, 'w');
            this.connected = this.ready = true;
            this._write(msg(M.HELLO, this._hello()));
            if (this.opts.native) { this.native = true; this.pixmaps = !!this.opts.pixmaps; this._write(this._u32msg(X.MODE, [X_MODE_LAYER])); }
            setImmediate(() => this.emit('ready', this.screen));
            return this;
        }
        // the first socket there; one nobody listens on (a stopped renderer's) passes to the next
        const list = this.opts.socket ? [this.opts.socket] : SOCKETS.filter(isSocket);
        if (!list.length) list.push(SOCKET);
        const path = list[(this.at || 0) % list.length];
        if (path !== this.path) { this.path = path; this.log.info('renderd: socket ' + path); }
        const s = net.createConnection(path);
        this.sock = s;
        s.on('connect', () => {
            this.connected = true;
            this._reset();
            this.inbuf = Buffer.alloc(0);   // (a message cut off with the last connection)
            s.setNoDelay && s.setNoDelay(true);
            this.native = false; this.info = null; this.onScreen = null; this.pixmaps = false;
            this.claimed = null;
            this._write(msg(M.HELLO, this._hello()));
            // upstream renderers take these before READY; they are sent again once READY came
            if (this.placement) this._sendPlace();
            if (this.visible) this._write(this._u32msg(M.SHOW, [1]));
            if (this.grabbing && !this.opts.native) this._write(this._u32msg(M.GRAB, [1]));
        });
        s.on('data', (d) => this._data(d));
        s.on('error', (e) => {
            if (!this.connected) this.at = (this.at || 0) + 1;      // the next socket at the next try
            if (!this.errLogged) { this.errLogged = true; this.log.warn('renderd: ' + e.message); }
        });
        s.on('close', () => {
            const was = this.ready;
            this.connected = this.ready = this.native = false; this.sock = null; this.waiting = false; this.onScreen = null;
            if (was) { this.log.warn('renderd: connection closed'); this.emit('close'); }
            const again = this.redial ? 0 : 3000;
            this.redial = false;
            if (!this.closed) this.retry = setTimeout(() => { this.retry = null; this.connect(); }, again);
        });
        return this;
    }
    /**
     * Have the iDrive controller to ourselves (the HMI ignores the knob, press and tilt while it
     * holds; BACK / MENU and the touchscreen still work). Needs mgu-inputgate.so in the HMI.
     * Holds while we are shown and repeated here every 0.5 s; released at once with grab(false).
     */
    grab(on) {
        on = !!on;
        if (on === !!this.grabbing) return;
        this.grabbing = on;
        if (this.grabTimer) { clearInterval(this.grabTimer); this.grabTimer = null; }
        if (on) this.grabTimer = setInterval(() => { if (this.connected) this._sendGrab(1); }, 500);
        if (this.connected) this._sendGrab(on ? 1 : 0);
    }
    _sendGrab(on) {
        if (this.native) this._write(this._u32msg(X.GRAB, [on]));
        // mgu-render/1 asked for: wait for READY, which tells the dialect (upstream GRAB is IMAGE there)
        else if (!this.opts.native || this.ready) this._write(this._u32msg(M.GRAB, [on]));
    }
    /** HELLO: the app id; with opts.native also the dialect asked for */
    _hello() {
        const id = Buffer.from(this.appId);
        return this.opts.native ? Buffer.concat([id, Buffer.from([0]), Buffer.from('proto=mgu-render/1')]) : id;
    }
    /**
     * Touch in these rects ([{ x, y, w, h }] logical px) comes to this app as 'touch' (phase 1 down,
     * 2 move, 3 up, x, y) while it is shown; a touch elsewhere goes to the HMI and comes as 'closed'
     * (the renderer has hidden us). Only on a renderer that routes touch (READY's fourth word), and
     * only on a connection that never sends images or GRAB: CLAIM shares their message numbers
     * (not so in mgu-render/1: there claims and the grab go together).
     */
    claim(rects) {
        if (!this.ready || !this.touch || (!this.native && (this.grabbing || this.sent.image.size))) return;
        const key = JSON.stringify(rects);
        if (key === this.claimed || (this.claimed === null && !rects.length)) return;
        const b = Buffer.alloc(4 + rects.length * 16);
        b.writeUInt32LE(rects.length, 0);
        rects.forEach((r, i) => ['x', 'y', 'w', 'h'].forEach((k, j) => b.writeFloatLE(r[k], 4 + i * 16 + j * 4)));
        this._write(msg(CLAIM, b));
        this.claimed = key;
    }
    close() {
        this.grab(false);
        this.closed = true;
        if (this.retry) clearTimeout(this.retry);
        if (this.sock) this.sock.destroy();
        if (this.fd !== null) { fs.closeSync(this.fd); this.fd = null; }
    }
    _reset() { this.sent.atlas.clear(); this.sent.ramp.clear(); this.sent.layer.clear(); this.sent.image.clear(); this.sent.pixmap.clear(); this.waiting = false; }
    _write(b) {
        if (this.fd !== null) { fs.writeSync(this.fd, b); return true; }
        return this.sock && this.connected ? this.sock.write(b) : false;
    }
    /* A buffer for one IMAGE message of `size` bytes: the one kept for that size once the socket has passed
     * it on (a big picture every frame - DOOM's 1920 x 504 view - would otherwise leave two new copies of
     * several MB a frame, which Node 8 frees late: the app's memory grows until the app manager stops it). */
    _imageBuf(size) {
        const pool = this.imgPool || (this.imgPool = new Map());
        const free = this.fd !== null || !this.sock || this.sock.bufferSize === 0;
        let b = free ? pool.get(size) : null;
        if (!b) {
            b = Buffer.allocUnsafe(size);
            if (size >= 65536) {
                if (pool.size >= 4) pool.delete(pool.keys().next().value);
                pool.set(size, b);
            }
        }
        return b;
    }
    _u32msg(type, arr) { const u = new Uint32Array(arr); return msg(type, words(u)); }

    _data(d) {
        this.inbuf = this.inbuf.length ? Buffer.concat([this.inbuf, d]) : d;
        while (this.inbuf.length >= 8) {
            const type = this.inbuf.readUInt32LE(0), len = this.inbuf.readUInt32LE(4);
            if (this.inbuf.length < 8 + len) break;
            const p = this.inbuf.slice(8, 8 + len);
            this.inbuf = this.inbuf.slice(8 + len);
            if (type === X.READY && p.length >= 12) {
                const caps = p.readUInt32LE(8);
                const side = p.length >= 48 ? p.readUInt32LE(44) : 0;
                this.info = { touch: !!(caps & 1), controller: !!(caps & 2), frontGate: !!(caps & 4), pixmaps: !!(caps & CAP_PIXMAP), pixmapSide: side || PIXMAP_SIDE };
                if (this.opts.pixmaps && !this.info.pixmaps) {
                    // the app needs pixel images, and this renderer has them only in the upstream dialect: connect again without asking for mgu-render/1
                    this.log.warn('renderd: mgu-render/1 without pixmaps - connecting again in the upstream dialect (pixel images)');
                    this.opts = Object.assign({}, this.opts, { native: false });
                    this.redial = true;
                    if (this.sock) this.sock.destroy();
                    this.inbuf = Buffer.alloc(0);
                    return;
                }
                this.native = true;
                this.pixmaps = this.info.pixmaps;
            } else if (type === E.READY) {
                this.ready = true; this.errLogged = false;
                this.screen = { w: p.readUInt32LE(4), h: p.readUInt32LE(8) };
                this.touch = p.length >= 16 && p.readUInt32LE(12) !== 0;
                this.log.info('renderd: connected, screen ' + this.screen.w + 'x' + this.screen.h +
                    (this.native ? ', mgu-render/1 ' + JSON.stringify(this.info) : this.opts.native ? ', upstream dialect (no mgu-render/1)' : ''));
                if (this.native) this._write(this._u32msg(X.MODE, [X_MODE_LAYER]));
                else if (this.grabbing && this.opts.native) this._write(this._u32msg(M.GRAB, [1]));
                this.emit('ready', this.screen);
                // after the app's placement (sent in 'ready'): SHOW again. A SHOW sent before the renderer
                // knew where the app goes (or before X_MODE) left the first app opened after start blank.
                if (this.placement) this._sendPlace();
                if (this.visible) this._write(this._u32msg(M.SHOW, [1]));
                if (this.native && this.grabbing) this._sendGrab(1);
                if (this.native && this.fpsCap) this._write(this._u32msg(M_FPS, [this.fpsCap]));
            } else if (this.native && type === X.STATE && p.length >= 12) {
                const on = !!p.readUInt32LE(4), front = !!p.readUInt32LE(8);
                if (on !== this.onScreen) this.log.info('renderd: ' + (on ? 'on screen' : 'not on screen') + (front ? '' : ' (not in front)'));
                this.onScreen = on;
                this.emit('state', { onScreen: on, front });
            } else if (this.native && type === X.CCU && p.length >= 5) {
                this.emit('ccu', {
                    frontSequenceNumberOperatingElement: p[0], frontRotaryEncoderOperation: p.readUInt16BE(1),
                    frontRotaryEncoderPushButton: p[3], frontRotaryEncoderDeflection: p[4],
                });
            } else if (type === E.TICK) {
                this.waiting = false;
                this.emit('tick', p.readUInt32LE(0), p.readUInt32LE(4));
            } else if ((this.claimed || this.native) && type === TOUCH && p.length >= 12) {
                this.emit('touch', p.readUInt32LE(0), p.readFloatLE(4), p.readFloatLE(8));
            } else if ((this.claimed || this.native) && type === CLOSED) {
                this.visible = false;
                this.emit('closed');
            } else if (!this.native && type === E.CCU && p.length >= 5) {
                // the controller event the HMI didn't get (we hold the grab): FrontCCU names
                this.emit('ccu', {
                    frontSequenceNumberOperatingElement: p[0], frontRotaryEncoderOperation: p.readUInt16BE(1),
                    frontRotaryEncoderPushButton: p[3], frontRotaryEncoderDeflection: p[4],
                });
            } else if (type === E.STATS) {
                this.stats = { fps: p.readUInt32LE(0), avgUs: p.readUInt32LE(4), maxUs: p.readUInt32LE(8) };
                this.emit('stats', this.stats);
            } else if (type === E.ERROR) {
                this.log.warn('renderd error: ' + p.toString());
            }
        }
    }

    /**
     * Where the surface goes: x, y, w, h in screen pixels; logical content is drawn at
     * device = logical * scale + (ox, oy) inside it.
     */
    place(pl) {
        const resize = !this.placement || pl.w !== this.placement.w || pl.h !== this.placement.h;
        if (this.placement && !resize && ['x', 'y', 'scale', 'ox', 'oy'].every((k) => pl[k] === this.placement[k])) return;
        const scaleChanged = this.placement && this.placement.scale !== pl.scale;
        this.placement = Object.assign({}, pl);
        // as the renderer: a new size drops all the app's resources, a new scale keeps them but the layers drawn at
        // the old one (sent again, they replace those)
        if (resize) this._reset();
        else if (scaleChanged) { this.sent.layer.clear(); this.waiting = false; }
        if (this.ready) this._sendPlace();
    }
    _sendPlace() {
        const p = this.placement, b = Buffer.alloc(28);
        b.writeInt32LE(p.x | 0, 0); b.writeInt32LE(p.y | 0, 4); b.writeInt32LE(p.w | 0, 8); b.writeInt32LE(p.h | 0, 12);
        b.writeFloatLE(p.scale, 16); b.writeFloatLE(p.ox || 0, 20); b.writeFloatLE(p.oy || 0, 24);
        this._write(msg(M.PLACE, b));
    }
    show(on) {
        on = !!on;
        if (on === this.visible) return;
        this.visible = on;
        if (this.ready) this._write(this._u32msg(M.SHOW, [on ? 1 : 0]));
    }

    _ensureAtlas(id) {
        if (this.sent.atlas.has(id)) return;
        const f = rec.atlasById(id);
        if (!f) return;
        const head = Buffer.alloc(12);
        head.writeUInt32LE(id, 0); head.writeUInt32LE(f.atlasW, 4); head.writeUInt32LE(f.atlasH, 8);
        this._write(msg(M.ATLAS, Buffer.concat([head, f.alpha])));
        this.sent.atlas.add(id);
    }
    _ensureRamp(id) {
        if (this.sent.ramp.has(id)) return;
        const stops = rec.rampList[id];
        if (!stops) return;
        const u = new Uint32Array(2 + stops.length);
        u[0] = id; u[1] = stops.length;
        stops.forEach((c, i) => { u[2 + i] = rec.pack(c); });
        this._write(msg(M.RAMP, words(u)));
        this.sent.ramp.add(id);
    }
    _ensureRes(r) {
        if (r.atlases) r.atlases.forEach((id) => this._ensureAtlas(id));
        if (r.ramps) r.ramps.forEach((id) => this._ensureRamp(id));
        if (r.layersUsed || r.sublayers) (r.layersUsed || r.sublayers).forEach((id) => this._ensureLayer(id));
        if (r.images) r.images.forEach((id) => this._ensureImage(id));
    }
    /** upload a pixel image when this connection hasn't got its current version */
    _ensureImage(id) {
        if (this.native && !this.pixmaps) { if (!this.imgWarned) { this.imgWarned = true; this.log.warn('renderd: pixel images need the upstream dialect'); } return; }
        const im = rec.imageById.get(id);
        if (!im || !im.data) return;
        if (this.sent.image.get(id) === im.ver) return;
        if (this.native) { this._sendPixmap(id, im); return; }
        const n = im.w * im.h * 4, b = this._imageBuf(8 + 12 + n);
        b.writeUInt32LE(M.IMAGE, 0); b.writeUInt32LE(12 + n, 4);
        b.writeUInt32LE(id, 8); b.writeUInt32LE(im.w, 12); b.writeUInt32LE(im.h, 16);
        Buffer.from(im.data.buffer, im.data.byteOffset, n).copy(b, 20);
        this._write(b);
        this.sent.image.set(id, im.ver);
    }
    /**
     * mgu-render/1: pixel image im as pixmap id (format 2, RGBA shown opaque; linear filter). X_PIXMAP only for a
     * new id or size (it clears the picture); then the whole picture in X_PIXELS messages of whole rows.
     */
    _sendPixmap(id, im) {
        const w = im.w, h = im.h, side = (this.info && this.info.pixmapSide) || PIXMAP_SIDE;
        if (w < 1 || h < 1 || w > side || h > side || im.data.length < w * h * 4) {
            if (!this.pixWarned) { this.pixWarned = true; this.log.warn('renderd: pixel image ' + id + ' (' + w + 'x' + h + ') does not fit a pixmap (side up to ' + side + ')'); }
            return;
        }
        const def = this.sent.pixmap.get(id), fmt = im.premul ? PIX_RGBA_PREMUL : PIX_RGBA_OPAQUE;
        if (!def || def.w !== w || def.h !== h || def.fmt !== fmt) {
            this._write(this._u32msg(X.PIXMAP, [id, w, h, fmt, FILTER_LINEAR]));
            this.sent.pixmap.set(id, { w, h, fmt });
        }
        const row = w * 4, rows = Math.max(1, Math.min(h, Math.floor(PIXELS_BYTES / row)));
        const src = Buffer.from(im.data.buffer, im.data.byteOffset, w * h * 4);
        // each X_PIXELS: its 32-byte head, then the rows straight from the picture (a view, not a copy). A picture is
        // not changed once given to setImage (a change is a new setImage), so the socket may hold the view until sent.
        // (now-playing patch: a 1920x720 scene was copied into new buffers of up to 4 MB, ~5.5 MB a scene, freed late)
        const cork = this.fd === null && this.sock && this.sock.cork ? this.sock : null;
        if (cork) cork.cork();
        for (let y = 0; y < h; y += rows) {
            const rh = Math.min(rows, h - y), n = rh * row, b = Buffer.allocUnsafe(32);
            b.writeUInt32LE(X.PIXELS, 0); b.writeUInt32LE(24 + n, 4);
            b.writeUInt32LE(id, 8); b.writeUInt32LE(1, 12);
            b.writeUInt32LE(0, 16); b.writeUInt32LE(y, 20); b.writeUInt32LE(w, 24); b.writeUInt32LE(rh, 28);
            this._write(b);
            this._write(src.slice(y * row, y * row + n));
        }
        if (cork) cork.uncork();
        this.sent.image.set(id, im.ver);
    }
    _ensureLayer(id) {
        if (this.sent.layer.has(id)) return;
        const L = rec.layerById.get(id);
        if (!L) return;
        this._ensureRes(L);
        const head = Buffer.alloc(12);
        head.writeUInt32LE(id, 0); head.writeFloatLE(L.w, 4); head.writeFloatLE(L.h, 8);
        this._write(msg(M.LAYER, Buffer.concat([head, words(L.words)])));
        this.sent.layer.add(id);
    }
    dropLayer(id) {
        if (this.sent.layer.delete(id) && this.ready) this._write(this._u32msg(M.DROP_LAYER, [id]));
    }

    /**
     * At most n frames a second from the renderer (its ticks come at that rate; 0 = no cap). Kept and sent again
     * after a reconnect. Only to a renderer that knows the message (mgu-render/1). (now-playing patch)
     */
    fps(n) {
        n = Math.max(0, Math.min(1000, n | 0));
        if (n === this.fpsCap) return;
        this.fpsCap = n;
        if (this.ready && this.native) this._write(this._u32msg(M_FPS, [n]));
    }

    /** Send a recorded frame (record.js Recorder). Returns false if not connected. */
    frame(r) {
        if (!this.ready || !this.placement) return false;
        this._ensureRes(r);
        this.waiting = true;
        // the words go straight into the message (op 18 rewritten there for mgu-render/1), in a buffer kept from
        // frame to frame (now-playing patch: one new copy a frame less, see _frameBuf)
        const w = r.words(), b = this._frameBuf(8 + w.byteLength);
        b.writeUInt32LE(M.FRAME, 0); b.writeUInt32LE(w.byteLength, 4);
        const out = new Uint32Array(b.buffer, b.byteOffset + 8, w.length);
        if (this.native && this.pixmaps && r.images && r.images.size) {
            if (!nativeImageOps(w, out) && !this.opWarned) { this.opWarned = true; this.log.warn('renderd: a frame with an unknown draw op - images not rewritten for mgu-render/1'); }
        } else out.set(w);
        return this._write(b);
    }
    /* The buffer for one FRAME message of `size` bytes: the one kept from the last frame once the socket has
     * passed that on (as _imageBuf), else a new one. A glowing page sends ~50 KB of words 30-60 times a second;
     * new buffers each time are freed late by Node 8 (in bursts: the frames stall). (now-playing patch) */
    _frameBuf(size) {
        const free = this.fd !== null || !this.sock || this.sock.bufferSize === 0;
        let b = free ? this.frameStore : null;
        if (!b || b.length < size) {
            b = Buffer.allocUnsafeSlow(size + 16384);     // (own memory: offset 0, the words aligned)
            if (free) this.frameStore = b;
        }
        return b.slice(0, size);
    }
}

module.exports = { RenderClient, SOCKET, SOCKETS, nativeImageOps, X };
