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
 */
const decoder = require('./decode');
const I = require('./img');

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_SCENES = 12;
const MAX_BGS = 2;
const NEUTRAL_TOP = [0x1d, 0x20, 0x28], NEUTRAL_BOTTOM = [0x0b, 0x0c, 0x10];
const PLACEHOLDER_TOP = [0x2c, 0x30, 0x3a], PLACEHOLDER_BOTTOM = [0x22, 0x25, 0x2d]; // around #262a33

const tick = () => new Promise((resolve) => setImmediate(resolve));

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
    }

    /** Decode and prepare a cover. Resolves to the entry, or null on error (see stats().lastError). */
    add(id, bytes) {
        const have = this.get(id);
        if (have) return Promise.resolve(have);
        if (this.pending.has(id)) return this.pending.get(id);
        const p = this._build(id, bytes).then((e) => { this.pending.delete(id); return e; },
            (err) => { this.pending.delete(id); this._fail(err && err.kind ? err.kind : 'internal', bytes); return null; });
        this.pending.set(id, p);
        return p;
    }

    async _build(id, bytes) {
        const t0 = Date.now();
        if (!bytes || !bytes.length) { this._fail('format', bytes); return null; }
        if (bytes.length > MAX_BYTES) { this._fail('tooLarge', bytes); return null; }
        await tick();
        let im;
        try { im = decoder.decode(bytes); } catch (e) { this._fail(e && e.kind ? e.kind : 'corrupt', bytes); return null; }
        await tick();
        const sq = I.cropSquare(im);
        im = null;
        const sharp = sq.w > this.sharpSize ? I.resize(sq, this.sharpSize, this.sharpSize) : sq;
        await tick();
        let base = I.resize(sq, this.baseSize, this.baseSize);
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
    scene(entry, L, opts) {
        const key = (entry ? entry.id : 'none') + '|' + L.key;
        const hit = this.scenes.get(key);
        if (hit) {
            this.scenes.delete(key);
            this.scenes.set(key, hit);
            return hit;
        }
        this.built++;
        const keep = !!(opts && opts.keepBg && entry && L.cover && L.cover.size > 0);
        const im = entry ? this._coverScene(entry, L, keep ? (bg) => this._keepBg(key, bg) : null) : this._neutralScene(L);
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
    _coverScene(entry, L, onBg) {
        let bg, solid = null;
        if (L.bg === 'solid') {
            solid = L.bgColor || shade(I.average(entry.base), num(L.bgDark, 0.45));
            bg = I.create(L.w, L.h, solid);
        } else {
            bg = I.fillCover(entry.base, L.w, L.h);
            I.tone(bg, num(L.bright, 1), num(L.sat, 1), true);
        }
        I.vignette(bg, num(L.vignette, 0));
        // (hfade and bottomShade work pixel by pixel: on a copy taken here they give what a scene without the cover would)
        const plain = onBg ? I.copy(bg) : null;
        if (L.disc) I.disc(bg, L.disc.cx, L.disc.cy, L.disc.r, entry.sharp, L.disc.lr);
        const c = L.cover;
        if (c && c.size > 0) {
            this._shadow(bg, c, L.shadow);
            const s = entry.sharp;
            const img = s.w === c.size && s.h === c.size ? s : I.resize(s, c.size, c.size);
            I.paste(bg, img, c.x, c.y, c.r || 0);
        }
        if (L.fade) I.hfade(bg, L.fade.x0, L.fade.x1, solid || [0, 0, 0]);
        I.bottomShade(bg, num(L.bottomShade, 0));
        if (plain) {
            if (L.fade) I.hfade(plain, L.fade.x0, L.fade.x1, solid || [0, 0, 0]);
            I.bottomShade(plain, num(L.bottomShade, 0));
            onBg(plain);
        }
        return bg;
    }

    /**
     * The scene's front for the moving glow (glow.js): what must stay on top of it - the cover, the record, the
     * cover running out (fade), with the shadow round them as a see-through darkening - as premultiplied RGBA
     * { x, y, w, h, data } over the part of the page they take (null: nothing, e.g. no cover). Drawn over the
     * scene and the glow, the page looks as the scene where the front is opaque, and the glow shows where it is
     * clear (less in the shadow). Cached as the scenes are (key + '|front').
     */
    front(entry, L) {
        if (!entry || !L.cover || !(L.cover.size > 0)) return null;
        const key = entry.id + '|' + L.key + '|front';
        const hit = this.scenes.get(key);
        if (hit) { this.scenes.delete(key); this.scenes.set(key, hit); return hit; }
        this.built++;
        const full = this.scene(entry, L), w = L.w, h = L.h, sk = entry.id + '|' + L.key;
        let bg = this.bgs.get(sk);
        this.bgs.delete(sk);
        if (!bg) bg = this._coverScene(entry, Object.assign({}, L, { cover: null, disc: null, shadow: null }));
        const c = L.cover, dk = L.disc, sh = L.shadow, F = L.fade;
        // where to look: the cover (and the shadow's reach round it), the record, the fade
        const m = sh ? (sh.blur || 0) * 1.5 + Math.abs(sh.dy || 0) + 2 : 2;
        let x0 = c.x - m, y0 = c.y - m, x1 = c.x + c.size + m, y1 = c.y + c.size + m;
        if (dk) { x0 = Math.min(x0, dk.cx - dk.r - 2); y0 = Math.min(y0, dk.cy - dk.r - 2); x1 = Math.max(x1, dk.cx + dk.r + 2); y1 = Math.max(y1, dk.cy + dk.r + 2); }
        if (F) x0 = Math.min(x0, F.x0);
        x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0)); x1 = Math.min(w, Math.ceil(x1)); y1 = Math.min(h, Math.ceil(y1));
        const fw = x1 - x0, fh = y1 - y0;
        if (fw <= 0 || fh <= 0) return null;
        const out = new Uint8Array(fw * fh * 4), fd = full.data, bd = bg.data;
        for (let y = y0; y < y1; y++) {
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
        const fr = { x: x0, y: y0, w: fw, h: fh, data: out };
        this.scenes.set(key, fr);
        while (this.scenes.size > this.maxScenes) this.scenes.delete(this.scenes.keys().next().value);
        return fr;
    }

    _neutralScene(L) {
        const bg = L.bg === 'solid' && L.bgColor ? I.create(L.w, L.h, L.bgColor) : I.vgradient(L.w, L.h, NEUTRAL_TOP, NEUTRAL_BOTTOM);
        I.vignette(bg, num(L.vignette, 0));
        const c = L.cover;
        if (c && c.size > 0) {
            this._shadow(bg, c, L.shadow);
            I.paste(bg, I.vgradient(c.size, c.size, PLACEHOLDER_TOP, PLACEHOLDER_BOTTOM), c.x, c.y, c.r || 0);
        }
        return bg;
    }

    _shadow(bg, c, sh) {
        if (!sh || !(sh.alpha > 0)) return;
        I.shadow(bg, c.x, c.y + (sh.dy || 0), c.size, c.r || 0, sh.blur || 0, sh.alpha);
    }

    stats() {
        return { entries: this.entries.size, scenes: this.scenes.size, lastError: this.lastError, lastDecodeMs: this.lastDecodeMs };
    }
}

/** rgb times f (darker for f < 1) */
function shade(rgb, f) { return rgb.map((v) => Math.max(0, Math.min(255, Math.round(v * f)))); }
function num(v, dflt) { return typeof v === 'number' && isFinite(v) ? v : dflt; }

module.exports = { Covers };
