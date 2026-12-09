'use strict';
/**
 * cover.js - decoded covers (LRU cache) and finished, opaque RGBA scenes for the renderer.
 *
 * The GPU renderer scales images nearest-pixel and ignores per-pixel alpha, so every scene is composed here
 * at its exact pixel size: blurred, toned cover background, vignette, bottom shade, soft shadow and the
 * sharp cover with anti-aliased rounded corners. Without a cover the scene is a neutral dark "glass".
 *
 * entry = { id, sharp: {w,h,data}, base: {w,h,data} }; base is the small (64 px) blurred and toned cover.
 * Nothing about image contents is logged; errors keep only their kind and the first 4 bytes as hex.
 *
 * The heavy parts run in slices (slice.js), the page drawing on between them: add() decodes one cover at a time in
 * steps, sceneSteps() / frontSteps() are generators that build a scene or a front band by band (BAND rows; every
 * band the same bytes the whole picture gives there). scene() and front() run them to the end at once.
 */
const decoder = require('./decode');
const I = require('./img');
const slice = require('./slice');
const night = require('./night');

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_SCENES = 12;
const MAX_BGS = 2;
const NEUTRAL_TOP = [0x1d, 0x20, 0x28], NEUTRAL_BOTTOM = [0x0b, 0x0c, 0x10];
const PLACEHOLDER_TOP = [0x2c, 0x30, 0x3a], PLACEHOLDER_BOTTOM = [0x22, 0x25, 0x2d]; // around #262a33

const BAND = 16;           // rows of a scene per step (~5 ms on the car)
const SLICE_MS = 6;        // work per turn of the event loop (add())

function headHex(bytes) {
    let s = '';
    const n = bytes ? Math.min(4, bytes.length) : 0;
    for (let i = 0; i < n; i++) s += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
    return s;
}

class Covers {
    constructor(opts) {
        opts = opts || {};
        this.max = opts.max || 8;
        this.sharpSize = opts.sharpSize || 560;
        this.baseSize = opts.baseSize || 64;
        this.maxScenes = opts.maxScenes || MAX_SCENES;
        this.entries = new Map();   // id -> entry, oldest first
        this.pending = new Map();   // id -> Promise while decoding
        this.scenes = new Map();    // id|key -> image, oldest first
        this.bgs = new Map();       // id|key -> the scene's background without the cover (scene(.., { keepBg })), for front()
        this.lastError = null;
        this.lastDecodeMs = 0;
        this.built = 0;             // scenes and fronts built (not from the cache), for the caller's log and GC
        this.sliceMs = opts.sliceMs || SLICE_MS;
        this.queue = Promise.resolve();   // one decode at a time (the JPEG decoder's memory cap is one counter)
    }

    /** Decode and prepare a cover. Resolves to the entry, or null on error (see stats().lastError). */
    add(id, bytes) {
        const have = this.get(id);
        if (have) return Promise.resolve(have);
        if (this.pending.has(id)) return this.pending.get(id);
        const p = this.queue.then(() => slice.run(this._build(id, bytes), this.sliceMs)).then((e) => { this.pending.delete(id); return e; },
            (err) => { this.pending.delete(id); this._fail(err && err.kind ? err.kind : 'internal', bytes); return null; });
        this.queue = p.then(() => null, () => null);
        this.pending.set(id, p);
        return p;
    }

    /** the decode and preparation of one cover as steps (slice.js); returns the entry or null */
    *_build(id, bytes) {
        const t0 = Date.now();
        if (!bytes || !bytes.length) { this._fail('format', bytes); return null; }
        if (bytes.length > MAX_BYTES) { this._fail('tooLarge', bytes); return null; }
        yield;
        let im;
        try { im = yield* decoder.decodeSteps(bytes); } catch (e) { this._fail(e && e.kind ? e.kind : 'corrupt', bytes); return null; }
        yield;
        const sq = I.cropSquare(im);
        im = null;
        yield;
        const sharp = sq.w > this.sharpSize ? I.resize(sq, this.sharpSize, this.sharpSize) : sq;
        yield;
        let base = I.resize(sq, this.baseSize, this.baseSize);
        yield;
        base = I.blur(base, 6, 3);
        I.tone(base, 1, 1.15);
        const entry = { id: id, sharp: sharp, base: base };
        this.entries.set(id, entry);
        while (this.entries.size > this.max) this.entries.delete(this.entries.keys().next().value);
        this.lastDecodeMs = Date.now() - t0;
        return entry;
    }

    _fail(kind, bytes) { this.lastError = { kind: kind, head: headHex(bytes) }; }

    /** Entry for id (marks it as recently used) or null. */
    get(id) {
        const e = this.entries.get(id);
        if (!e) return null;
        this.entries.delete(id);
        this.entries.set(id, e);
        return e;
    }

    /**
     * Opaque RGBA scene of size L.w x L.h for entry (null = neutral glass). Cached per entry id and L.key.
     * opts.keepBg: also keep the scene's background without the cover for front(), which then need not build it
     * again (the most expensive part of a front: ~250 ms per layout on the car). front() takes it; dropBgs() drops
     * what no front took.
     */
    scene(entry, L, opts) { return slice.drain(this.sceneSteps(entry, L, opts)); }

    /** scene() as steps (a generator, band by band; slice.js runs it); returns the scene */
    *sceneSteps(entry, L, opts) {
        const key = (entry ? entry.id : 'none') + '|' + L.key;
        const hit = this.scenes.get(key);
        if (hit) {
            this.scenes.delete(key);
            this.scenes.set(key, hit);
            return hit;
        }
        this.built++;
        const keep = !!(opts && opts.keepBg && entry && L.cover && L.cover.size > 0);
        const im = entry ? yield* this._coverScene(entry, L, keep ? (bg) => this._keepBg(key, bg) : null) : yield* this._neutralScene(L);
        this.scenes.set(key, im);
        while (this.scenes.size > this.maxScenes) this.scenes.delete(this.scenes.keys().next().value);
        return im;
    }

    /**
     * The design's scene (player.js layouts): L.bg 'blur' (default: the cover, blurred and toned) or 'solid' (one
     * colour: L.bgColor [r, g, b], or the cover's mean colour times L.bgDark); L.disc { cx, cy, r, lr }: a record
     * under the cover with the cover as its label; L.fade { x0, x1 }: the cover runs out into the solid colour.
     */
    _keepBg(key, bg) {
        this.bgs.delete(key);
        this.bgs.set(key, bg);
        while (this.bgs.size > MAX_BGS) this.bgs.delete(this.bgs.keys().next().value);
    }

    /** drop the backgrounds scene(.., { keepBg }) kept and no front() took */
    dropBgs() { this.bgs.clear(); }

    /** onBg(img): gets the background as front() needs it (no disc, shadow or cover; fade and shade applied) */
    *_coverScene(entry, L, onBg) {
        const w = L.w | 0, h = L.h | 0;
        let bg, solid = null, plan = null;
        if (L.bg === 'solid') {
            solid = L.bgColor || shade(I.average(entry.base), num(L.bgDark, 0.45));
            if (num(L.lift, 0) > 0) solid = lighten(solid, L.lift);      // (the dark ink: a light plane)
            bg = I.create(w, h, solid);
        } else {
            plan = I.fillCoverPlan(entry.base, w, h);
            bg = { w: plan.w, h: plan.h, data: new Uint8Array(plan.w * plan.h * 4) };
        }
        yield;
        // (the copy is taken after the vignette: hfade and bottomShade work pixel by pixel, so on it they give what a
        // scene without the cover would)
        const plain = onBg ? { w: bg.w, h: bg.h, data: new Uint8Array(bg.data.length) } : null;
        if (plain) yield;
        const c = L.cover, dk = L.disc, sh = L.shadow, F = L.fade, fadeTo = solid || [0, 0, 0];
        const bright = num(L.bright, 1), sat = num(L.sat, 1), vig = num(L.vignette, 0), bs = num(L.bottomShade, 0), lift = num(L.lift, 0);
        // the pictures pasted in, at their size once (not again for every band), scaled band by band too
        const s = entry.sharp;
        const img = c && c.size > 0 ? yield* scaled(s, c.size) : null;
        const label = dk && dk.lr > 0 ? yield* scaled(s, Math.round(dk.lr * 2)) : null;
        for (let y0 = 0; y0 < bg.h; y0 += BAND) {
            const y1 = Math.min(bg.h, y0 + BAND);
            if (plan) { I.fillCoverRows(plan, bg, y0, y1); I.tone(bg, bright, sat, true, y0, y1); if (lift > 0) I.lift(bg, lift, y0, y1); }
            I.vignette(bg, vig, y0, y1);
            if (plain) I.copyRows(bg, plain, y0, y1);
            if (dk) I.disc(bg, dk.cx, dk.cy, dk.r, label, dk.lr, y0, y1);
            if (img) {
                if (sh && sh.alpha > 0) I.shadow(bg, c.x, c.y + (sh.dy || 0), c.size, c.r || 0, sh.blur || 0, sh.alpha, y0, y1);
                I.paste(bg, img, c.x, c.y, c.r || 0, y0, y1);
            }
            if (F) I.hfade(bg, F.x0, F.x1, fadeTo, y0, y1);
            I.bottomShade(bg, bs, y0, y1);
            night.rows(bg, L.night, y0, y1);            // (the night mode: last, on what the page shows)
            if (plain) {
                if (F) I.hfade(plain, F.x0, F.x1, fadeTo, y0, y1);
                I.bottomShade(plain, bs, y0, y1);
                night.rows(plain, L.night, y0, y1);
            }
            yield;
        }
        if (plain) onBg(plain);
        return bg;
    }

    /**
     * The scene's front for the moving glow (glow.js): what must stay on top of it - the cover, the record, the
     * cover running out (fade), with the shadow round them as a see-through darkening - as premultiplied RGBA
     * { x, y, w, h, data, core } over the part of the page they take (null: nothing, e.g. no cover); its opaque
     * pixels are in core { x, y, w, h, data } (premultiplied too), data keeps the see-through rest. Drawn over the
     * scene and the glow, the page looks as the scene where the front is opaque, and the glow shows where it is
     * clear (less in the shadow). Cached as the scenes are (key + '|front').
     */
    front(entry, L) { return slice.drain(this.frontSteps(entry, L)); }

    /** front() as steps (a generator, band by band; slice.js runs it); returns the front or null */
    *frontSteps(entry, L) {
        if (!entry || !L.cover || !(L.cover.size > 0)) return null;
        const key = entry.id + '|' + L.key + '|front';
        const hit = this.scenes.get(key);
        if (hit) { this.scenes.delete(key); this.scenes.set(key, hit); return hit; }
        this.built++;
        const full = yield* this.sceneSteps(entry, L), w = L.w, h = L.h, sk = entry.id + '|' + L.key;
        let bg = this.bgs.get(sk);
        this.bgs.delete(sk);
        if (!bg) bg = yield* this._coverScene(entry, Object.assign({}, L, { cover: null, disc: null, shadow: null }));
        const c = L.cover, dk = L.disc, sh = L.shadow, F = L.fade;
        // where to look: the cover (and the shadow's reach round it), the record, the fade
        const m = sh ? (sh.blur || 0) * 1.5 + Math.abs(sh.dy || 0) + 2 : 2;
        let x0 = c.x - m, y0 = c.y - m, x1 = c.x + c.size + m, y1 = c.y + c.size + m;
        if (dk) { x0 = Math.min(x0, dk.cx - dk.r - 2); y0 = Math.min(y0, dk.cy - dk.r - 2); x1 = Math.max(x1, dk.cx + dk.r + 2); y1 = Math.max(y1, dk.cy + dk.r + 2); }
        if (F) x0 = Math.min(x0, F.x0);
        x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0)); x1 = Math.min(w, Math.ceil(x1)); y1 = Math.min(h, Math.ceil(y1));
        const fw = x1 - x0, fh = y1 - y0;
        if (fw <= 0 || fh <= 0) return null;
        const out = new Uint8Array(fw * fh * 4), R = { x0, y0, x1, fw, w, c, dk, F, fd: full.data, bd: bg.data, out };
        for (let ya = y0; ya < y1; ya += BAND) {
            frontRows(R, ya, Math.min(y1, ya + BAND));
            yield;
        }
        const fr = { x: x0, y: y0, w: fw, h: fh, data: out, core: null };
        // the opaque core (the cover, the record) apart from the see-through rest (shadow, run-out): in a cross-fade
        // the cores lie over each other (the new one fading in over the old), the rest fades from one to the other -
        // laid over each other, the two shadows made the shadow twice as dark until the old cover went (0.6.2 in the car)
        let cx0 = c.x, cy0 = c.y, cx1 = c.x + c.size, cy1 = c.y + c.size;
        if (dk) { cx0 = Math.min(cx0, dk.cx - dk.r - 1); cy0 = Math.min(cy0, dk.cy - dk.r - 1); cx1 = Math.max(cx1, dk.cx + dk.r + 1); cy1 = Math.max(cy1, dk.cy + dk.r + 1); }
        cx0 = Math.max(x0, Math.floor(cx0)); cy0 = Math.max(y0, Math.floor(cy0)); cx1 = Math.min(x1, Math.ceil(cx1)); cy1 = Math.min(y1, Math.ceil(cy1));
        if (cx1 > cx0 && cy1 > cy0) {
            const core = { x: cx0, y: cy0, w: cx1 - cx0, h: cy1 - cy0, data: new Uint8Array((cx1 - cx0) * (cy1 - cy0) * 4) };
            for (let ya = cy0; ya < cy1; ya += BAND) {
                splitCore(fr, core, ya, Math.min(cy1, ya + BAND));
                yield;
            }
            fr.core = core;
        }
        this.scenes.set(key, fr);
        while (this.scenes.size > this.maxScenes) this.scenes.delete(this.scenes.keys().next().value);
        return fr;
    }

    *_neutralScene(L) {
        const solid = L.bg === 'solid' && L.bgColor;
        const bg = I.create(L.w, L.h, solid ? L.bgColor : null), vig = num(L.vignette, 0), c = L.cover, sh = L.shadow;
        const ph = c && c.size > 0 ? I.vgradient(c.size, c.size, PLACEHOLDER_TOP, PLACEHOLDER_BOTTOM) : null;
        yield;
        for (let y0 = 0; y0 < bg.h; y0 += BAND) {
            const y1 = Math.min(bg.h, y0 + BAND);
            if (!solid) I.vgradientRows(bg, NEUTRAL_TOP, NEUTRAL_BOTTOM, y0, y1);
            I.vignette(bg, vig, y0, y1);
            if (ph) {
                if (sh && sh.alpha > 0) I.shadow(bg, c.x, c.y + (sh.dy || 0), c.size, c.r || 0, sh.blur || 0, sh.alpha, y0, y1);
                I.paste(bg, ph, c.x, c.y, c.r || 0, y0, y1);
            }
            night.rows(bg, L.night, y0, y1);
            yield;
        }
        return bg;
    }

    stats() {
        return { entries: this.entries.size, scenes: this.scenes.size, lastError: this.lastError, lastDecodeMs: this.lastDecodeMs };
    }
}

/** src (square) at n x n as resize() gives it, in bands (a generator); src itself when it has that size */
function* scaled(src, n) {
    if (src.w === n && src.h === n) return src;
    const pl = I.fillCoverPlan(src, n, n), out = { w: n, h: n, data: new Uint8Array(n * n * 4) };
    for (let y0 = 0; y0 < n; y0 += 2 * BAND) {
        I.fillCoverRows(pl, out, y0, Math.min(n, y0 + 2 * BAND));
        yield;
    }
    return out;
}

/** rows [ya, yb) (page rows) of the front fr: its opaque pixels move into core (fr keeps the see-through rest) */
function splitCore(fr, core, ya, yb) {
    const fd = fr.data, cd = core.data, fw = fr.w, cw = core.w, dx = core.x - fr.x;
    for (let y = ya; y < yb; y++) {
        let i = ((y - fr.y) * fw + dx) * 4, o = (y - core.y) * cw * 4;
        for (let x = 0; x < cw; x++, i += 4, o += 4) {
            if (fd[i + 3] !== 255) continue;
            cd[o] = fd[i]; cd[o + 1] = fd[i + 1]; cd[o + 2] = fd[i + 2]; cd[o + 3] = 255;
            fd[i] = 0; fd[i + 1] = 0; fd[i + 2] = 0; fd[i + 3] = 0;
        }
    }
}

/** rows [ya, yb) of a front (cover.js front: the loop is here, in a plain function, which Node 8 optimises) */
function frontRows(R, ya, yb) {
    const x0 = R.x0, y0 = R.y0, x1 = R.x1, fw = R.fw, w = R.w, c = R.c, dk = R.dk, F = R.F, fd = R.fd, bd = R.bd, out = R.out;
    for (let y = ya; y < yb; y++) {
        for (let x = x0; x < x1; x++) {
            const o = (y * w + x) * 4;
            let cov = 0;
            if (F) {
                if (x >= c.x && y >= c.y && y < c.y + c.size) { let t = (x + 0.5 - F.x0) / (F.x1 - F.x0); t = t < 0 ? 0 : t > 1 ? 1 : t; cov = t * t * (3 - 2 * t); }
            } else cov = I.rrCoverage(x + 0.5, y + 0.5, c.x, c.y, c.size, c.size, c.r || 0);
            if (dk) { const d = Math.sqrt((x + 0.5 - dk.cx) * (x + 0.5 - dk.cx) + (y + 0.5 - dk.cy) * (y + 0.5 - dk.cy)); cov = Math.max(cov, Math.min(1, Math.max(0, dk.r - d + 0.5))); }
            // outside the cover: the shadow's share (how much darker the scene is than the background there)
            const lf = F ? 1 : Math.min(1, (fd[o] + fd[o + 1] + fd[o + 2] + 3) / (bd[o] + bd[o + 1] + bd[o + 2] + 3));
            const a = 1 - (1 - cov) * lf;
            if (a < 1 / 255) continue;
            const q = ((y - y0) * fw + (x - x0)) * 4;
            out[q] = Math.round(fd[o] * a); out[q + 1] = Math.round(fd[o + 1] * a); out[q + 2] = Math.round(fd[o + 2] * a); out[q + 3] = Math.round(a * 255);
        }
    }
}

/** rgb times f (darker for f < 1) */
function shade(rgb, f) { return rgb.map((v) => Math.max(0, Math.min(255, Math.round(v * f)))); }
/** rgb towards white by a (0..1) */
function lighten(rgb, a) { return rgb.map((v) => Math.max(0, Math.min(255, Math.round(v + (255 - v) * a)))); }
function num(v, dflt) { return typeof v === 'number' && isFinite(v) ? v : dflt; }

module.exports = { Covers };
