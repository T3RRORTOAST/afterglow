'use strict';
/**
 * decode.js - cover bytes to an opaque RGBA image { w, h, data }.
 *
 * PNG is decoded here (zlib, 8 bit, not interlaced, colour types 0/2/3/4/6, filters 0..4, several IDAT).
 * JPEG goes through the vendored jpeg-js decoder. Transparent pixels are mixed onto #101114, so the
 * result is always opaque (the renderer ignores per-pixel alpha).
 *
 * decodeSteps(bytes) is the same as steps (a generator, slice.js runs it): a JPEG yields every few MCUs and rows, so
 * a cover is decoded across several turns of the event loop; a PNG (rare for covers) is decoded in one step.
 *
 * Errors are thrown as Error with .kind: 'format' (unknown or unsupported), 'corrupt', 'tooLarge' (> 16 MP).
 * Messages never contain image data.
 */
const zlib = require('zlib');

const MAX_PIXELS = 16 * 1000 * 1000;
const BG = [0x10, 0x11, 0x14];
const PNG_SIG = [137, 80, 78, 71, 13, 10, 26, 10];
const JPEG_OPTS = { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 16, maxMemoryUsageInMB: 96 };

function fail(kind, msg) {
    const e = new Error(msg);
    e.kind = kind;
    return e;
}

/** 'jpeg' | 'png' | null from the first bytes. */
function sniff(b) {
    if (!b || b.length < 3) return null;
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
    if (b.length >= 8) {
        for (let i = 0; i < 8; i++) if (b[i] !== PNG_SIG[i]) return null;
        return 'png';
    }
    return null;
}

function decode(bytes) {
    const kind = sniff(bytes);
    if (kind === 'png') return decodePng(Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length));
    if (kind === 'jpeg') return decodeJpeg(bytes);
    throw fail('format', 'unknown image format');
}

function* decodeSteps(bytes) {
    if (sniff(bytes) === 'jpeg') return yield* decodeJpegSteps(bytes);
    return decode(bytes);
}

/* ---------- JPEG ---------- */

let jpeg = null;
function decodeJpeg(bytes) {
    const it = decodeJpegSteps(bytes);
    let r = it.next();
    while (!r.done) r = it.next();
    return r.value;
}

function* decodeJpegSteps(bytes) {
    if (!jpeg) jpeg = require('./jpeg_decoder')   // (top level: build.py packs sub-folders into .pack files);
    let r;
    try {
        r = yield* jpeg.decodeSteps(bytes, JPEG_OPTS);
    } catch (e) {
        const m = String(e && e.message);
        if (/maxResolutionInMP|maxMemoryUsageInMB|allocate/.test(m)) throw fail('tooLarge', 'jpeg too large');
        if (/Unsupported color mode/.test(m)) throw fail('format', 'jpeg colour mode not supported');
        throw fail('corrupt', 'jpeg corrupt');
    }
    if (!r || !r.width || !r.height || !r.data || r.data.length < r.width * r.height * 4) throw fail('corrupt', 'jpeg corrupt');
    // (alpha is 255 already: the decoder writes it with formatAsRGBA, for every colour mode it supports)
    const data = r.data instanceof Uint8Array ? r.data : new Uint8Array(r.data);
    return { w: r.width, h: r.height, data: data };
}

/* ---------- PNG ---------- */

const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function decodePng(b) {
    const n = b.length;
    let off = 8, w = 0, h = 0, ct = -1, plte = null, trns = null, seenEnd = false;
    const idat = [];
    while (off < n) {
        if (off + 8 > n) throw fail('corrupt', 'png truncated');
        const len = b.readUInt32BE(off), type = b.toString('latin1', off + 4, off + 8);
        const start = off + 8, end = start + len;
        if (len > 0x7fffffff || end + 4 > n) throw fail('corrupt', 'png truncated');
        if (off === 8 && type !== 'IHDR') throw fail('corrupt', 'png without IHDR');
        // CRC is not checked on purpose (a wrong CRC is ignored)
        if (type === 'IHDR') {
            if (len < 13) throw fail('corrupt', 'png IHDR short');
            w = b.readUInt32BE(start); h = b.readUInt32BE(start + 4);
            const depth = b[start + 8];
            ct = b[start + 9];
            if (b[start + 10] !== 0 || b[start + 11] !== 0) throw fail('format', 'png compression/filter method');
            if (depth !== 8 || CHANNELS[ct] === undefined || b[start + 12] !== 0) throw fail('format', 'png variant not supported');
            if (!w || !h) throw fail('corrupt', 'png size 0');
            if (w * h > MAX_PIXELS) throw fail('tooLarge', 'png too large');
        } else if (type === 'PLTE') {
            plte = b.slice(start, end);
        } else if (type === 'tRNS') {
            trns = b.slice(start, end);
        } else if (type === 'IDAT') {
            idat.push(b.slice(start, end));
        } else if (type === 'IEND') {
            seenEnd = true;
            break;
        }
        off = end + 4;
    }
    if (ct < 0) throw fail('corrupt', 'png without IHDR');
    if (!idat.length) throw fail('corrupt', 'png without IDAT');
    if (ct === 3 && !plte) throw fail('corrupt', 'png palette missing');

    let raw;
    try {
        raw = zlib.inflateSync(idat.length === 1 ? idat[0] : Buffer.concat(idat));
    } catch (e) {
        throw fail('corrupt', seenEnd ? 'png data corrupt' : 'png truncated');
    }
    const ch = CHANNELS[ct], stride = w * ch;
    if (raw.length < h * (stride + 1)) throw fail('corrupt', 'png data short');
    unfilter(raw, w, h, ch);
    return toRgba(raw, w, h, ct, plte, trns);
}

/** Undo the PNG row filters in place. Row y starts at y*(stride+1); its first byte is the filter type. */
function unfilter(raw, w, h, bpp) {
    const stride = w * bpp;
    for (let y = 0; y < h; y++) {
        const row = y * (stride + 1) + 1, prev = row - stride - 1, f = raw[row - 1], first = y === 0;
        if (f === 0) continue;
        if (f === 1) {
            for (let i = bpp; i < stride; i++) raw[row + i] = (raw[row + i] + raw[row + i - bpp]) & 255;
        } else if (f === 2) {
            if (first) continue;
            for (let i = 0; i < stride; i++) raw[row + i] = (raw[row + i] + raw[prev + i]) & 255;
        } else if (f === 3) {
            for (let i = 0; i < stride; i++) {
                const a = i >= bpp ? raw[row + i - bpp] : 0, up = first ? 0 : raw[prev + i];
                raw[row + i] = (raw[row + i] + ((a + up) >> 1)) & 255;
            }
        } else if (f === 4) {
            for (let i = 0; i < stride; i++) {
                const a = i >= bpp ? raw[row + i - bpp] : 0;
                const up = first ? 0 : raw[prev + i];
                const c = i >= bpp && !first ? raw[prev + i - bpp] : 0;
                const p = a + up - c;
                const pa = p > a ? p - a : a - p, pb = p > up ? p - up : up - p, pc = p > c ? p - c : c - p;
                raw[row + i] = (raw[row + i] + (pa <= pb && pa <= pc ? a : pb <= pc ? up : c)) & 255;
            }
        } else {
            throw fail('corrupt', 'png filter type');
        }
    }
}

/** v over the background with alpha a, both 0..255. */
function over(v, a, bg) { return ((v * a + bg * (255 - a)) * 257 + 32896) >> 16; }

function toRgba(raw, w, h, ct, plte, trns) {
    const out = new Uint8Array(w * h * 4);
    const ch = CHANNELS[ct], stride = w * ch;
    // colour key from tRNS for grey / RGB (16-bit sample values, 8-bit image: low byte)
    let keyG = -1, keyR = -1, keyGr = -1, keyB = -1;
    if (trns && ct === 0 && trns.length >= 2) keyG = trns.readUInt16BE(0);
    if (trns && ct === 2 && trns.length >= 6) { keyR = trns.readUInt16BE(0); keyGr = trns.readUInt16BE(2); keyB = trns.readUInt16BE(4); }
    let pal = null;
    if (ct === 3) {
        // palette as opaque RGB already mixed onto the background
        const entries = Math.floor(plte.length / 3);
        pal = new Uint8Array(256 * 3);
        for (let i = 0; i < entries; i++) {
            const a = trns && i < trns.length ? trns[i] : 255;
            for (let k = 0; k < 3; k++) pal[i * 3 + k] = a === 255 ? plte[i * 3 + k] : over(plte[i * 3 + k], a, BG[k]);
        }
    }
    let o = 0;
    for (let y = 0; y < h; y++) {
        let s = y * (stride + 1) + 1;
        const end = s + stride;
        if (ct === 2) {
            for (; s < end; s += 3, o += 4) {
                const r = raw[s], g = raw[s + 1], bl = raw[s + 2];
                if (r === keyR && g === keyGr && bl === keyB) { out[o] = BG[0]; out[o + 1] = BG[1]; out[o + 2] = BG[2]; }
                else { out[o] = r; out[o + 1] = g; out[o + 2] = bl; }
                out[o + 3] = 255;
            }
        } else if (ct === 6) {
            for (; s < end; s += 4, o += 4) {
                const a = raw[s + 3];
                if (a === 255) { out[o] = raw[s]; out[o + 1] = raw[s + 1]; out[o + 2] = raw[s + 2]; }
                else { out[o] = over(raw[s], a, BG[0]); out[o + 1] = over(raw[s + 1], a, BG[1]); out[o + 2] = over(raw[s + 2], a, BG[2]); }
                out[o + 3] = 255;
            }
        } else if (ct === 3) {
            for (; s < end; s++, o += 4) {
                const p = raw[s] * 3;
                out[o] = pal[p]; out[o + 1] = pal[p + 1]; out[o + 2] = pal[p + 2]; out[o + 3] = 255;
            }
        } else if (ct === 0) {
            for (; s < end; s++, o += 4) {
                const g = raw[s];
                if (g === keyG) { out[o] = BG[0]; out[o + 1] = BG[1]; out[o + 2] = BG[2]; }
                else { out[o] = g; out[o + 1] = g; out[o + 2] = g; }
                out[o + 3] = 255;
            }
        } else { // 4: grey + alpha
            for (; s < end; s += 2, o += 4) {
                const g = raw[s], a = raw[s + 1];
                if (a === 255) { out[o] = g; out[o + 1] = g; out[o + 2] = g; }
                else { out[o] = over(g, a, BG[0]); out[o + 1] = over(g, a, BG[1]); out[o + 2] = over(g, a, BG[2]); }
                out[o + 3] = 255;
            }
        }
    }
    return { w: w, h: h, data: out };
}

module.exports = { sniff, decode, decodeSteps, MAX_PIXELS };
