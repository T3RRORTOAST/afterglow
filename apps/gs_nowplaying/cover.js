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
        this.lastError = null;
        this.lastDecodeMs = 0;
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

    /** Opaque RGBA scene of size L.w x L.h for entry (null = neutral glass). Cached per entry id and L.key. */
    scene(entry, L) {
        const key = (entry ? entry.id : 'none') + '|' + L.key;
        const hit = this.scenes.get(key);
        if (hit) {
            this.scenes.delete(key);
            this.scenes.set(key, hit);
            return hit;
        }
        const im = entry ? this._coverScene(entry, L) : this._neutralScene(L);
        this.scenes.set(key, im);
        while (this.scenes.size > this.maxScenes) this.scenes.delete(this.scenes.keys().next().value);
        return im;
    }

    /**
     * The design's scene (player.js layouts): L.bg 'blur' (default: the cover, blurred and toned) or 'solid' (one
     * colour: L.bgColor [r, g, b], or the cover's mean colour times L.bgDark); L.disc { cx, cy, r, lr }: a record
     * under the cover with the cover as its label; L.fade { x0, x1 }: the cover runs out into the solid colour.
     */
    _coverScene(entry, L) {
        let bg, solid = null;
        if (L.bg === 'solid') {
            solid = L.bgColor || shade(I.average(entry.base), num(L.bgDark, 0.45));
            bg = I.create(L.w, L.h, solid);
        } else {
            bg = I.fillCover(entry.base, L.w, L.h);
            I.tone(bg, num(L.bright, 1), num(L.sat, 1), true);
        }
        I.vignette(bg, num(L.vignette, 0));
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
        return bg;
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
