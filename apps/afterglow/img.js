'use strict';
/**
 * img.js - image operations on opaque RGBA images { w, h, data } (data: Uint8Array, w*h*4, row by row).
 *
 * Integer arithmetic and typed arrays only; no per-pixel closures or allocations, because the car has a
 * slow ARM CPU. Functions that produce smooth gradients at the target size (bilinear scaling, tone,
 * vignette, bottom shade, shadow) round with a 4x4 ordered dither, so large dark gradients show no bands.
 * Alpha is always 255; nothing here reads it.
 *
 * The in-place operations that work pixel by pixel take an optional row range [y0, y1) (default: all rows), so a
 * scene can be built in bands (cover.js): every band gives exactly the bytes the whole-image call gives there.
 */

/** [y0, y1) clamped to 0..h; undefined = all rows */
function rows(h, y0, y1) {
    const a = y0 === undefined ? 0 : Math.max(0, y0 | 0), b = y1 === undefined ? h : Math.min(h, y1 | 0);
    return [a, b];
}

/** a one-entry memo: the tables a banded scene asks for again band after band are made once */
function memo1(make) {
    let key = null, val = null;
    return function () {
        const k = Array.prototype.join.call(arguments, ',');
        if (k !== key) { val = make.apply(null, arguments); key = k; }
        return val;
    };
}

/* 4x4 Bayer matrix as rounding offsets for a >>16 shift: (b + 0.5) / 16 * 65536 */
const BAYER = new Int32Array([0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((b) => b * 4096 + 2048));
const ROUND = 32768;

function create(w, h, rgb) {
    w |= 0; h |= 0;
    const data = new Uint8Array(w * h * 4), n = data.length;
    if (!n) return { w: w, h: h, data: data };
    data[0] = rgb ? rgb[0] : 0; data[1] = rgb ? rgb[1] : 0; data[2] = rgb ? rgb[2] : 0; data[3] = 255;
    for (let len = 4; len < n; len *= 2) data.copyWithin(len, 0, Math.min(len, n - len));
    return { w: w, h: h, data: data };
}

function copy(src) { return { w: src.w, h: src.h, data: new Uint8Array(src.data) }; }

/** Sub-image [x, x+w) x [y, y+h), clamped to the source. */
function crop(src, x, y, w, h) {
    x = Math.max(0, x | 0); y = Math.max(0, y | 0);
    w = Math.min(w | 0, src.w - x); h = Math.min(h | 0, src.h - y);
    const out = new Uint8Array(w * h * 4), s = src.data, sw = src.w * 4, rw = w * 4;
    for (let r = 0; r < h; r++) {
        const from = (y + r) * sw + x * 4;
        out.set(s.subarray(from, from + rw), r * rw);
    }
    return { w: w, h: h, data: out };
}

/** Halve width and/or height by averaging 2 or 4 pixels. */
function halve(src, hx, hy) {
    const w = hx ? src.w >> 1 : src.w, h = hy ? src.h >> 1 : src.h;
    const out = new Uint8Array(w * h * 4), s = src.data, sw = src.w * 4;
    const dx = hx ? 4 : 0, dy = hy ? sw : 0, step = hx ? 8 : 4;
    let o = 0;
    for (let y = 0; y < h; y++) {
        let i = (hy ? y * 2 : y) * sw;
        for (let x = 0; x < w; x++, i += step, o += 4) {
            if (hx && hy) {
                out[o] = (s[i] + s[i + dx] + s[i + dy] + s[i + dx + dy] + 2) >> 2;
                out[o + 1] = (s[i + 1] + s[i + 1 + dx] + s[i + 1 + dy] + s[i + 1 + dx + dy] + 2) >> 2;
                out[o + 2] = (s[i + 2] + s[i + 2 + dx] + s[i + 2 + dy] + s[i + 2 + dx + dy] + 2) >> 2;
            } else {
                const d = dx + dy;
                out[o] = (s[i] + s[i + d] + 1) >> 1;
                out[o + 1] = (s[i + 1] + s[i + 1 + d] + 1) >> 1;
                out[o + 2] = (s[i + 2] + s[i + 2 + d] + 1) >> 1;
            }
            out[o + 3] = 255;
        }
    }
    return { w: w, h: h, data: out };
}

/** Bilinear tables for one axis: centre-aligned, clamped; weights 0..256. */
function axis(sn, dn) {
    const i0 = new Int32Array(dn), i1 = new Int32Array(dn), f = new Int32Array(dn);
    const k = sn / dn;
    for (let d = 0; d < dn; d++) {
        let s = (d + 0.5) * k - 0.5;
        if (s < 0) s = 0;
        if (s > sn - 1) s = sn - 1;
        const a = Math.floor(s);
        i0[d] = a; i1[d] = a + 1 < sn ? a + 1 : a;
        f[d] = Math.round((s - a) * 256);
    }
    return { i0: i0, i1: i1, f: f };
}

function bilinear(src, w, h) {
    const out = { w: w, h: h, data: new Uint8Array(w * h * 4) };
    bilinearRows(bilinearPlan(src, w, h), out, 0, h);
    return out;
}

function bilinearPlan(src, w, h) {
    const ax = axis(src.w, w), ay = axis(src.h, h);
    for (let x = 0; x < w; x++) { ax.i0[x] *= 4; ax.i1[x] *= 4; }
    return { src: src, w: w, h: h, ax: ax, ay: ay };
}

/** rows [ya, yb) of the bilinear scaling planned in pl into out (w x h) */
function bilinearRows(pl, out, ya, yb) {
    const s = pl.src.data, sw = pl.src.w * 4, w = pl.w, ax = pl.ax, ay = pl.ay, d = out.data;
    const x0 = ax.i0, x1 = ax.i1, fx = ax.f;
    let o = ya * w * 4;
    for (let y = ya; y < yb; y++) {
        const r0 = ay.i0[y] * sw, r1 = ay.i1[y] * sw, fy = ay.f[y], gy = 256 - fy, brow = (y & 3) * 4;
        for (let x = 0; x < w; x++, o += 4) {
            const a = r0 + x0[x], b = r0 + x1[x], c = r1 + x0[x], dd = r1 + x1[x];
            const wx = fx[x], gx = 256 - wx;
            const w00 = gx * gy, w10 = wx * gy, w01 = gx * fy, w11 = wx * fy, dth = BAYER[brow + (x & 3)];
            d[o] = (s[a] * w00 + s[b] * w10 + s[c] * w01 + s[dd] * w11 + dth) >> 16;
            d[o + 1] = (s[a + 1] * w00 + s[b + 1] * w10 + s[c + 1] * w01 + s[dd + 1] * w11 + dth) >> 16;
            d[o + 2] = (s[a + 2] * w00 + s[b + 2] * w10 + s[c + 2] * w01 + s[dd + 2] * w11 + dth) >> 16;
            d[o + 3] = 255;
        }
    }
}

/** Scale to exactly w x h: halve while at least twice as large, then bilinear. Returns a new image. */
function resize(src, w, h) {
    w = Math.max(1, w | 0); h = Math.max(1, h | 0);
    let cur = src;
    while (cur.w >= 2 * w || cur.h >= 2 * h) cur = halve(cur, cur.w >= 2 * w, cur.h >= 2 * h);
    if (cur.w === w && cur.h === h) return cur === src ? copy(src) : cur;
    return bilinear(cur, w, h);
}

/** One horizontal box pass of radius r from a into b (edge pixels repeated); h rows of w pixels. */
function boxRows(a, b, w, h, r) {
    const n = 2 * r + 1, inv = Math.round(65536 / n), last = (w - 1) * 4;
    for (let y = 0; y < h; y++) {
        const row = y * w * 4;
        for (let k = 0; k < 3; k++) {
            const base = row + k;
            let sum = a[base] * (r + 1);
            for (let i = 1; i <= r; i++) sum += a[base + Math.min(i, w - 1) * 4];
            for (let x = 0; x < w; x++) {
                b[base + x * 4] = (sum * inv + ROUND) >> 16;
                const add = x + r + 1, sub = x - r;
                sum += a[base + (add < w ? add * 4 : last)] - a[base + (sub > 0 ? sub * 4 : 0)];
            }
        }
    }
}

/** Transpose RGBA a (w x h) into b (h x w). */
function transpose(a, b, w, h) {
    for (let y = 0; y < h; y++) {
        let i = y * w * 4;
        for (let x = 0; x < w; x++, i += 4) {
            const o = (x * h + y) * 4;
            b[o] = a[i]; b[o + 1] = a[i + 1]; b[o + 2] = a[i + 2]; b[o + 3] = 255;
        }
    }
}

/** Separable box blur, `passes` times (3 passes approximate a gaussian). Returns a new image. */
function blur(src, radius, passes) {
    if (passes === undefined) passes = 3;
    const r = Math.max(0, radius | 0), w = src.w, h = src.h;
    if (!r || !passes) return copy(src);
    let a = new Uint8Array(src.data), b = new Uint8Array(a.length), t;
    for (let p = 0; p < passes; p++) { boxRows(a, b, w, h, r); t = a; a = b; b = t; }
    transpose(a, b, w, h); t = a; a = b; b = t;
    for (let p = 0; p < passes; p++) { boxRows(a, b, h, w, r); t = a; a = b; b = t; }
    transpose(a, b, h, w);
    return { w: w, h: h, data: b };
}

/**
 * Brightness and saturation in place (1 = unchanged). sat mixes each channel with the luma, bright scales.
 * dither: round with the ordered dither (for images shown at this size), otherwise round to nearest.
 */
function tone(src, bright, sat, dither, y0, y1) {
    const d = src.data, w = src.w, R = rows(src.h, y0, y1), n = R[1] * w * 4;
    const S = Math.round(sat * 256), B = Math.round(bright * 256), K = 256 - S;
    if (S === 256 && B === 256) return src;
    let x = 0, y = R[0];
    for (let i = R[0] * w * 4; i < n; i += 4) {
        const r = d[i], g = d[i + 1], b = d[i + 2];
        const Y = (r * 77 + g * 150 + b * 29) >> 8, base = Y * K;
        const off = dither ? BAYER[((y & 3) << 2) | (x & 3)] : ROUND;
        let v = ((base + r * S) * B + off) >> 16; d[i] = v < 0 ? 0 : v > 255 ? 255 : v;
        v = ((base + g * S) * B + off) >> 16; d[i + 1] = v < 0 ? 0 : v > 255 ? 255 : v;
        v = ((base + b * S) * B + off) >> 16; d[i + 2] = v < 0 ? 0 : v > 255 ? 255 : v;
        if (++x === w) { x = 0; y++; }
    }
    return src;
}

/**
 * Towards white in place: each channel v + (255 - v) * amount (0 = unchanged, 1 = white) - the scene under the
 * dark ink (player.js). Rounded to nearest: a light, flat picture shows no bands.
 */
function lift(src, amount, y0, y1) {
    const A = Math.round(Math.max(0, Math.min(1, amount)) * 256);
    if (A <= 0) return src;
    const d = src.data, R = rows(src.h, y0, y1), n = R[1] * src.w * 4;
    for (let i = R[0] * src.w * 4; i < n; i += 4) {
        d[i] += ((255 - d[i]) * A + 128) >> 8;
        d[i + 1] += ((255 - d[i + 1]) * A + 128) >> 8;
        d[i + 2] += ((255 - d[i + 2]) * A + 128) >> 8;
    }
    return src;
}

/** Centre square. */
function cropSquare(src) {
    const s = Math.min(src.w, src.h);
    if (s === src.w && s === src.h) return src;
    return crop(src, (src.w - s) >> 1, (src.h - s) >> 1, s, s);
}

/** Scale so that w x h is covered, cut the middle out. Returns a new image of exactly w x h. */
function fillCover(src, w, h) {
    const pl = fillCoverPlan(src, w, h), out = { w: pl.w, h: pl.h, data: new Uint8Array(pl.w * pl.h * 4) };
    fillCoverRows(pl, out, 0, pl.h);
    return out;
}

/** fillCover in two parts: the plan (the crop and any halving), then rows [ya, yb) into out (w x h) */
function fillCoverPlan(src, w, h) {
    w = Math.max(1, w | 0); h = Math.max(1, h | 0);
    // largest centred source region with the target aspect ratio
    let cw = src.w, ch = Math.round(src.w * h / w);
    if (ch > src.h) { ch = src.h; cw = Math.round(src.h * w / h); }
    cw = Math.max(1, Math.min(src.w, cw)); ch = Math.max(1, Math.min(src.h, ch));
    const part = cw === src.w && ch === src.h ? src : crop(src, (src.w - cw) >> 1, (src.h - ch) >> 1, cw, ch);
    // as resize(): halve while at least twice as large, then bilinear (or the rows as they are)
    let cur = part;
    while (cur.w >= 2 * w || cur.h >= 2 * h) cur = halve(cur, cur.w >= 2 * w, cur.h >= 2 * h);
    return cur.w === w && cur.h === h ? { w: w, h: h, same: cur } : Object.assign(bilinearPlan(cur, w, h), { same: null });
}

function fillCoverRows(pl, out, ya, yb) {
    if (pl.same) { const r = pl.w * 4; out.data.set(pl.same.data.subarray(ya * r, yb * r), ya * r); return; }
    bilinearRows(pl, out, ya, yb);
}

/** rows [ya, yb) of src into dst (same size) */
function copyRows(src, dst, ya, yb) { const r = src.w * 4; dst.data.set(src.data.subarray(ya * r, yb * r), ya * r); }

/** Darken towards the edge: radial (elliptic, corners = 1) with a smooth ramp from 35 % to the corners. */
const VIG_T = 1024;
const vignetteTables = memo1((amount, w) => {
    // factor table over normalised squared distance q = d^2 in [0,1], 1024 steps, 16-bit fixed point
    const T = VIG_T, tab = new Int32Array(T + 1), hw = w / 2;
    for (let i = 0; i <= T; i++) {
        let t = (Math.sqrt(i / T) - 0.35) / 0.65;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        tab[i] = Math.round((1 - amount * t * t * (3 - 2 * t)) * 65536);
    }
    const qx = new Float64Array(w);
    for (let x = 0; x < w; x++) { const v = (x + 0.5 - hw) / hw; qx[x] = v * v * 0.5 * T; }
    return { tab: tab, qx: qx };
});

function vignette(dst, amount, y0, y1) {
    if (!(amount > 0)) return dst;
    const w = dst.w, h = dst.h, d = dst.data, hh = h / 2, T = VIG_T, R = rows(h, y0, y1);
    const vt = vignetteTables(amount, w), tab = vt.tab, qx = vt.qx;
    let o = R[0] * w * 4;
    for (let y = R[0]; y < R[1]; y++) {
        const v = (y + 0.5 - hh) / hh, qy = v * v * 0.5 * T, brow = (y & 3) * 4;
        for (let x = 0; x < w; x++, o += 4) {
            let q = (qx[x] + qy) | 0;
            if (q > T) q = T;
            const f = tab[q], dth = BAYER[brow + (x & 3)];
            d[o] = (d[o] * f + dth) >> 16; d[o + 1] = (d[o + 1] * f + dth) >> 16; d[o + 2] = (d[o + 2] * f + dth) >> 16;
        }
    }
    return dst;
}

/** Linear darkening from 40 % height (factor 1) to the bottom (factor 1 - amount). */
function bottomShade(dst, amount, ya, yb) {
    if (!(amount > 0)) return dst;
    const w = dst.w, h = dst.h, d = dst.data, R = rows(h, ya, yb), y0 = Math.max(R[0], Math.floor(h * 0.4)), span = h - h * 0.4;
    for (let y = y0; y < R[1]; y++) {
        let t = (y + 0.5 - h * 0.4) / span;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const f = Math.round((1 - amount * t) * 65536), brow = (y & 3) * 4;
        let o = y * w * 4;
        for (let x = 0; x < w; x++, o += 4) {
            const dth = BAYER[brow + (x & 3)];
            d[o] = (d[o] * f + dth) >> 16; d[o + 1] = (d[o + 1] * f + dth) >> 16; d[o + 2] = (d[o + 2] * f + dth) >> 16;
        }
    }
    return dst;
}

/* erf approximation (Abramowitz-Stegun 7.1.26, |error| < 1.5e-7) */
function erf(x) {
    const s = x < 0 ? -1 : 1;
    x = Math.abs(x);
    const t = 1 / (1 + 0.3275911 * x);
    const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
    return s * y;
}

/** 1-D profile of the segment [a, b) blurred with a gaussian of sigma, sampled at pixel centres; 0..1024. */
function profile(n, a, b, sigma) {
    const p = new Int32Array(n), k = 1 / (Math.SQRT2 * sigma);
    for (let i = 0; i < n; i++) {
        const c = i + 0.5;
        p[i] = Math.round((erf((c - a) * k) - erf((c - b) * k)) * 0.5 * 1024);
    }
    return p;
}

/**
 * Soft dark shadow of the square (x, y, size) like a CSS box-shadow with blur radius `blur` (sigma = blur / 2),
 * darkening dst by up to `alpha`. The blurred square is separable, so this costs two 1-D profiles; r only
 * matters for tiny blurs and is approximated by the soft product.
 */
const profileX = memo1(profile), profileY = memo1(profile);

function shadow(dst, x, y, size, r, blur, alpha, y0, y1) {
    if (!(alpha > 0) || !(size > 0)) return dst;
    const w = dst.w, h = dst.h, d = dst.data, R = rows(h, y0, y1);
    const sigma = Math.max(0.5, (blur || 0) / 2);
    const px = profileX(w, x, x + size, sigma), py = profileY(h, y, y + size, sigma);
    const A = Math.round(Math.min(1, alpha) * 256);
    let xa = 0, xb = w;
    while (xa < w && px[xa] === 0) xa++;
    while (xb > xa && px[xb - 1] === 0) xb--;
    for (let yy = R[0]; yy < R[1]; yy++) {
        const fy = py[yy];
        if (!fy) continue;
        const brow = (yy & 3) * 4;
        let o = (yy * w + xa) * 4;
        for (let xx = xa; xx < xb; xx++, o += 4) {
            const m = (px[xx] * fy * A) >> 12;   // 0..65536 darkening (1024 * 1024 * 256 >> 12)
            if (!m) continue;
            const f = 65536 - m, dth = BAYER[brow + (xx & 3)];
            d[o] = (d[o] * f + dth) >> 16; d[o + 1] = (d[o + 1] * f + dth) >> 16; d[o + 2] = (d[o + 2] * f + dth) >> 16;
        }
    }
    return dst;
}

/** Coverage (0..1) of a pixel whose centre is (px, py) by the rounded rectangle (x, y, w, h, r). */
function rrCoverage(px, py, x, y, w, h, r) {
    const hw = w / 2, hh = h / 2;
    r = Math.max(0, Math.min(r, hw, hh));
    const qx = Math.abs(px - x - hw) - (hw - r), qy = Math.abs(py - y - hh) - (hh - r);
    const ox = qx > 0 ? qx : 0, oy = qy > 0 ? qy : 0;
    const sd = Math.sqrt(ox * ox + oy * oy) + Math.min(Math.max(qx, qy), 0) - r;
    const c = 0.5 - sd;
    return c <= 0 ? 0 : c >= 1 ? 1 : c;
}

/**
 * Copy src into dst at (x, y) with rounded corners of radius r. Corner pixels are mixed with dst by their
 * coverage (anti-aliased); the result stays opaque. src is not scaled. Clipped at dst's borders.
 */
function paste(dst, src, x, y, r, ya, yb) {
    x = Math.round(x); y = Math.round(y);
    const sw = src.w, sh = src.h, dw = dst.w, dd = dst.data, sd = src.data, R = rows(dst.h, ya, yb);
    r = Math.max(0, Math.min(r || 0, sw / 2, sh / 2));
    const rc = Math.ceil(r);
    const x0 = Math.max(0, x), x1 = Math.min(dw, x + sw), y0 = Math.max(R[0], y), y1 = Math.min(R[1], y + sh);
    if (x0 >= x1 || y0 >= y1) return dst;
    for (let yy = y0; yy < y1; yy++) {
        const sy = yy - y, inCornerRow = sy < rc || sy >= sh - rc;
        const srow = (sy * sw + (x0 - x)) * 4, drow = (yy * dw + x0) * 4;
        if (!inCornerRow) {
            dd.set(sd.subarray(srow, srow + (x1 - x0) * 4), drow);
            continue;
        }
        let o = drow, i = srow;
        for (let xx = x0; xx < x1; xx++, o += 4, i += 4) {
            const sx = xx - x;
            let a = 256;
            if (sx < rc || sx >= sw - rc) a = Math.round(rrCoverage(sx + 0.5, sy + 0.5, 0, 0, sw, sh, r) * 256);
            if (a === 256) { dd[o] = sd[i]; dd[o + 1] = sd[i + 1]; dd[o + 2] = sd[i + 2]; }
            else if (a) {
                const b = 256 - a;
                dd[o] = (sd[i] * a + dd[o] * b + 128) >> 8;
                dd[o + 1] = (sd[i + 1] * a + dd[o + 1] * b + 128) >> 8;
                dd[o + 2] = (sd[i + 2] * a + dd[o + 2] * b + 128) >> 8;
            }
            dd[o + 3] = 255;
        }
    }
    return dst;
}

/** Vertical gradient from rgb c0 (top) to c1 (bottom), dithered. */
function vgradient(w, h, c0, c1) {
    const im = create(w, h);
    vgradientRows(im, c0, c1, 0, h);
    return im;
}

/** rows [ya, yb) of vgradient into im (its size gives the gradient's) */
function vgradientRows(im, c0, c1, ya, yb) {
    const w = im.w, h = im.h, d = im.data, R = rows(h, ya, yb);
    for (let y = R[0]; y < R[1]; y++) {
        const t = h > 1 ? y / (h - 1) : 0, brow = (y & 3) * 4;
        const r = Math.round((c0[0] + (c1[0] - c0[0]) * t) * 65536), g = Math.round((c0[1] + (c1[1] - c0[1]) * t) * 65536);
        const b = Math.round((c0[2] + (c1[2] - c0[2]) * t) * 65536);
        let o = y * w * 4;
        for (let x = 0; x < w; x++, o += 4) {
            const dth = BAYER[brow + (x & 3)];
            d[o] = (r + dth) >> 16; d[o + 1] = (g + dth) >> 16; d[o + 2] = (b + dth) >> 16;
        }
    }
}

/** Mean colour [r, g, b] of src (every 4th pixel of every 4th row: enough for a cover). */
function average(src) {
    const d = src.data, w = src.w, h = src.h;
    let r = 0, g = 0, b = 0, n = 0;
    for (let y = 0; y < h; y += 4) {
        for (let x = 0, o = y * w * 4; x < w; x += 4, o += 16) { r += d[o]; g += d[o + 1]; b += d[o + 2]; n++; }
    }
    return n ? [Math.round(r / n), Math.round(g / n), Math.round(b / n)] : [0, 0, 0];
}

/**
 * Horizontal fade into colour rgb, in place: left of x0 all rgb, from x0 to x1 the image comes in (smoothstep),
 * right of x1 untouched. x1 < x0 runs it the other way (rgb on the right).
 */
const fadeColumns = memo1((w, x0, x1) => {
    const a = new Int32Array(w), span = x1 - x0;   // the image's share per column, 0..256
    for (let x = 0; x < w; x++) {
        let t = (x + 0.5 - x0) / span;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        a[x] = Math.round(t * t * (3 - 2 * t) * 256);
    }
    return a;
});

function hfade(dst, x0, x1, rgb, ya, yb) {
    const w = dst.w, h = dst.h, d = dst.data, span = x1 - x0, Y = rows(h, ya, yb);
    if (!span) return dst;
    const a = fadeColumns(w, x0, x1);
    const R = rgb[0], G = rgb[1], B = rgb[2];
    for (let y = Y[0]; y < Y[1]; y++) {
        let o = y * w * 4;
        for (let x = 0; x < w; x++, o += 4) {
            const k = a[x];
            if (k === 256) continue;
            const m = 256 - k;
            d[o] = (d[o] * k + R * m + 128) >> 8; d[o + 1] = (d[o + 1] * k + G * m + 128) >> 8; d[o + 2] = (d[o + 2] * k + B * m + 128) >> 8;
        }
    }
    return dst;
}

/**
 * A record in place: a black disc of radius r round (cx, cy) with fine grooves and a sheen, the label (an image,
 * pasted round) of radius lr in the middle and a spindle hole. Anti-aliased at the rim.
 */
function disc(dst, cx, cy, r, label, lr, ya, yb) {
    const w = dst.w, h = dst.h, d = dst.data, R = rows(h, ya, yb);
    const y0 = Math.max(R[0], Math.floor(cy - r - 1)), y1 = Math.min(R[1], Math.ceil(cy + r + 1));
    const x0 = Math.max(0, Math.floor(cx - r - 1)), x1 = Math.min(w, Math.ceil(cx + r + 1));
    for (let y = y0; y < y1; y++) {
        for (let x = x0, o = (y * w + x0) * 4; x < x1; x++, o += 4) {
            const dx = x + 0.5 - cx, dy = y + 0.5 - cy, q = Math.sqrt(dx * dx + dy * dy);
            const cov = r - q + 0.5;
            if (cov <= 0) continue;
            // grooves: a faint ring every 4 px; sheen: lighter towards 45 degrees
            const groove = (Math.floor(q) & 3) === 0 ? 10 : 0;
            const ang = Math.abs(Math.sin(2 * Math.atan2(dy, dx)));
            const v = 16 + groove + Math.round(ang * 14);
            const k = cov >= 1 ? 256 : Math.round(cov * 256), m = 256 - k;
            d[o] = (v * k + d[o] * m + 128) >> 8; d[o + 1] = (v * k + d[o + 1] * m + 128) >> 8; d[o + 2] = ((v + 3) * k + d[o + 2] * m + 128) >> 8;
        }
    }
    if (label && lr > 0) {
        const s = Math.round(lr * 2);
        paste(dst, label.w === s && label.h === s ? label : resize(label, s, s), cx - lr, cy - lr, lr, R[0], R[1]);
        const hr = Math.max(2, lr * 0.08);
        for (let y = Math.floor(cy - hr - 1); y < cy + hr + 1; y++) {
            for (let x = Math.floor(cx - hr - 1); x < cx + hr + 1; x++) {
                if (x < 0 || y < R[0] || x >= w || y >= R[1]) continue;
                const dx = x + 0.5 - cx, dy = y + 0.5 - cy, cov = hr - Math.sqrt(dx * dx + dy * dy) + 0.5;
                if (cov <= 0) continue;
                const o = (y * w + x) * 4, k = cov >= 1 ? 256 : Math.round(cov * 256), m = 256 - k;
                d[o] = (12 * k + d[o] * m) >> 8; d[o + 1] = (12 * k + d[o + 1] * m) >> 8; d[o + 2] = (14 * k + d[o + 2] * m) >> 8;
            }
        }
    }
    return dst;
}

module.exports = {
    create, copy, crop, resize, blur, tone, lift, cropSquare, fillCover, vignette, bottomShade, shadow, paste, rrCoverage,
    vgradient, vgradientRows, average, hfade, disc, fillCoverPlan, fillCoverRows, copyRows,
};
