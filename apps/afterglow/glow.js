'use strict';
/**
 * glow.js - the full-screen page's moving colour glow ("Aurora"): a few soft clouds in the cover's own colours
 * drifting slowly behind the cover, and a halo round the cover that breathes. Pure maths, no drawing:
 *
 *   palette(img)                -> up to 4 [r, g, b], the cover's main colours (img: { w, h, data } RGBA)
 *   clouds(L, pal, t, mode, night) -> [{ c: [r, g, b], x, y, r, a }] in page px at time t (s); r: the cloud's
 *                                  radius (it fades out towards it), a: its opacity at the middle
 *   draw(rec, L, pal, t, mode, night) the clouds as shaded triangles (record.js shadedTris: the renderer blends
 *                                  the colours across them on the GPU); nothing for an empty palette
 *   mix(a, b, f)                -> palette a turning into b (f 0..1: the cover's cross-fade); at least one colour
 *                                  per cloud, so each cloud goes from its old colour to its new one without a jump
 *   MODES                       -> { calm, lively }: speed, reach and strength
 *
 * night (design Nacht, black): 'halo' (default) only a faint halo round the cover, 'full' as the other designs,
 * 'off' nothing.
 *
 * Calm on purpose: every movement has a period of 15-45 s, so nothing jumps at the driver. The periods differ
 * (and are not multiples of each other), so the picture never repeats in a way the eye notices.
 */

const MODES = {
    // sat / val: the cover's colours made more colourful and lighter than the background (itself the cover, toned down)
    calm: { speed: 1, reach: 1.25, alpha: 1.5, size: 1, sat: 1.15, val: 1.1, max: 0.85 },
    lively: { speed: 2.6, reach: 2.2, alpha: 2.4, size: 0.88, sat: 1.45, val: 1.3, max: 0.95 },
};
MODES.ruhig = MODES.calm;            // (the setting's values up to 0.4: German names)
MODES.lebendig = MODES.lively;

/* where each cloud lives (fractions of the page), how far and how slowly it goes, how large it is */
const CLOUDS = [
    { x: 0.18, y: 0.30, ax: 0.10, ay: 0.16, tx: 31, ty: 23, r: 0.80, a: 0.50, ta: 13, ph: 0.0 },
    { x: 0.78, y: 0.22, ax: 0.09, ay: 0.14, tx: 37, ty: 41, r: 0.72, a: 0.45, ta: 17, ph: 1.7 },
    { x: 0.58, y: 0.86, ax: 0.12, ay: 0.12, tx: 43, ty: 27, r: 0.85, a: 0.42, ta: 19, ph: 3.1 },
    { x: 0.05, y: 0.90, ax: 0.08, ay: 0.10, tx: 29, ty: 35, r: 0.65, a: 0.38, ta: 11, ph: 4.4 },
];
const HALO = { scale: 0.9, a: 0.34, da: 0.12, t: 7 };
const TAU = 2 * Math.PI;

/* ---------- colours ---------- */

function hsv(c) {
    const r = c[0] / 255, g = c[1] / 255, b = c[2] / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    let h = 0;
    if (d > 0) h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h / 6, mx > 0 ? d / mx : 0, mx];
}
function rgb(h, s, v) {
    const i = Math.floor(h * 6) % 6, f = h * 6 - Math.floor(h * 6);
    const p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
    const m = [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i];
    return m.map((x) => Math.round(x * 255));
}

/**
 * The cover's main colours: a 24 x 24 sample, k-means (5 groups, fixed start, 8 rounds), the groups ranked by
 * size x colourfulness (a light accent in place of the 4th when all of them are dark); a little more colour, brightness kept in the middle (a glow, not a lamp). Grey covers
 * give greys; an empty image gives [].
 */
function palette(img) {
    if (!img || !img.w || !img.h) return [];
    const N = 24, px = [];
    for (let j = 0; j < N; j++) {
        for (let i = 0; i < N; i++) {
            const x = Math.min(img.w - 1, Math.floor((i + 0.5) * img.w / N)), y = Math.min(img.h - 1, Math.floor((j + 0.5) * img.h / N));
            const o = (y * img.w + x) * 4, c = [img.data[o], img.data[o + 1], img.data[o + 2]];
            if (Math.max(c[0], c[1], c[2]) > 30) px.push(c);              // (black says nothing about the colours)
        }
    }
    if (!px.length) return [];
    // start: 5 samples spread over the hue circle
    const byHue = px.slice().sort((a, b) => hsv(a)[0] - hsv(b)[0]);
    let cent = [0, 1, 2, 3, 4].map((i) => byHue[Math.floor((i + 0.5) * byHue.length / 5)].slice());
    let groups = null;
    for (let round = 0; round < 8; round++) {
        groups = cent.map(() => ({ sum: [0, 0, 0], n: 0 }));
        px.forEach((c) => {
            let best = 0, bd = Infinity;
            cent.forEach((m, i) => { const d = (c[0] - m[0]) ** 2 + (c[1] - m[1]) ** 2 + (c[2] - m[2]) ** 2; if (d < bd) { bd = d; best = i; } });
            const g = groups[best]; g.sum[0] += c[0]; g.sum[1] += c[1]; g.sum[2] += c[2]; g.n++;
        });
        cent = groups.map((g, i) => (g.n ? g.sum.map((v) => v / g.n) : cent[i]));
    }
    const ranked = cent.map((c, i) => ({ c, n: groups[i].n, s: hsv(c)[1] }))
        .filter((g) => g.n > 0)
        .sort((a, b) => b.n * (0.25 + b.s) - a.n * (0.25 + a.s));
    const pick = ranked.slice(0, 4);
    // a light accent (the sun on a dark cover) takes the last place when none of the large ones is light
    const accent = ranked.slice().sort((x, y) => hsv(y.c)[1] * hsv(y.c)[2] - hsv(x.c)[1] * hsv(x.c)[2])[0];
    if (pick.length === 4 && pick.indexOf(accent) < 0 && !pick.some((g) => hsv(g.c)[2] > 0.6) && hsv(accent.c)[2] > 0.6) pick[3] = accent;
    return pick.map((g) => {
        const q = hsv(g.c);
        return rgb(q[0], Math.min(1, q[1] * 1.2), Math.min(0.85, Math.max(0.45, q[2])));
    });
}

/* ---------- movement ---------- */

/**
 * The clouds at t s for layout L (L.w, L.h, L.cover): the four drifting ones (fewer for a palette of fewer
 * colours: they share), then the halo round the cover. Nacht ('nacht' in L.design): the halo only, faint.
 */
function clouds(L, pal, t, mode, nightMode) {
    const M = MODES[mode] || MODES.calm, w = L.w, h = L.h, out = [];
    if (!pal || !pal.length) return out;
    const s = t * M.speed;
    const nm = nightMode === 'full' || nightMode === 'off' ? nightMode : 'halo';
    if (L.design === 'nacht' && nm === 'off') return out;
    const night = L.design === 'nacht' && nm === 'halo';
    const cols = vivid(pal, M);
    if (!night) {
        CLOUDS.forEach((C, i) => {
            const breathe = 1 + 0.1 * Math.sin(TAU * s / 19 + C.ph);
            out.push({
                c: cols[i % cols.length],
                x: w * (C.x + C.ax * M.reach * Math.sin(TAU * s / C.tx + C.ph)),
                y: h * (C.y + C.ay * M.reach * Math.sin(TAU * s / C.ty + C.ph * 1.3)),
                r: h * C.r * breathe * M.size,
                a: Math.min(M.max, C.a * M.alpha * (0.85 + 0.15 * Math.sin(TAU * s / C.ta + C.ph))),
            });
        });
    }
    const c = L.cover;
    if (c && c.size > 0) {
        const a = (night ? 0.4 : 1) * (HALO.a + HALO.da * Math.sin(TAU * s / HALO.t));
        out.push({ c: cols[0], x: c.x + c.size / 2, y: c.y + c.size / 2, r: c.size * HALO.scale * Math.max(1, M.size), a: Math.min(M.max, a * M.alpha), halo: true });
    }
    return out;
}

/** The palette as the mode shows it (more colour, lighter); the last one is kept (the same every frame). */
let vivCache = { pal: null, M: null, out: null };
function vivid(pal, M) {
    if (vivCache.pal === pal && vivCache.M === M) return vivCache.out;
    const out = pal.map((c) => { const q = hsv(c); return rgb(q[0], Math.min(1, q[1] * M.sat), Math.min(1, q[2] * M.val)); });
    vivCache = { pal, M, out };
    return out;
}

/* ---------- drawing ---------- */

// a cloud: rings at these fractions of its radius, its opacity falling off as exp(-3 d^2) (0 at the rim)
const RINGS = [0, 0.18, 0.34, 0.5, 0.66, 0.82, 1];
const FALL = RINGS.map((q) => (Math.exp(-3 * q * q) - Math.exp(-3)) / (1 - Math.exp(-3)));
const SEG = 24;
const COS = [], SIN = [];
for (let i = 0; i <= SEG; i++) { COS.push(Math.cos(TAU * i / SEG)); SIN.push(Math.sin(TAU * i / SEG)); }
const verts = [];                    // reused from frame to frame (the page draws 30-60 a second)

function col(c, a) {
    const A = Math.max(0, Math.min(255, Math.round(a * 255)));
    return (((c[0] & 255) << 24) | ((c[1] & 255) << 16) | ((c[2] & 255) << 8) | A) >>> 0;
}

/** One cloud's triangles into v from index n; returns the new n. */
function cloud(v, n, cl) {
    const cs = FALL.map((f) => col(cl.c, cl.a * f));
    for (let i = 0; i < SEG; i++) {
        // the middle: a fan
        const r1 = cl.r * RINGS[1];
        v[n++] = cl.x; v[n++] = cl.y; v[n++] = cs[0];
        v[n++] = cl.x + r1 * COS[i]; v[n++] = cl.y + r1 * SIN[i]; v[n++] = cs[1];
        v[n++] = cl.x + r1 * COS[i + 1]; v[n++] = cl.y + r1 * SIN[i + 1]; v[n++] = cs[1];
        // the bands outwards: two triangles each
        for (let j = 1; j < RINGS.length - 1; j++) {
            const ra = cl.r * RINGS[j], rb = cl.r * RINGS[j + 1];
            const ax0 = cl.x + ra * COS[i], ay0 = cl.y + ra * SIN[i], ax1 = cl.x + ra * COS[i + 1], ay1 = cl.y + ra * SIN[i + 1];
            const bx0 = cl.x + rb * COS[i], by0 = cl.y + rb * SIN[i], bx1 = cl.x + rb * COS[i + 1], by1 = cl.y + rb * SIN[i + 1];
            v[n++] = ax0; v[n++] = ay0; v[n++] = cs[j]; v[n++] = bx0; v[n++] = by0; v[n++] = cs[j + 1]; v[n++] = bx1; v[n++] = by1; v[n++] = cs[j + 1];
            v[n++] = ax0; v[n++] = ay0; v[n++] = cs[j]; v[n++] = bx1; v[n++] = by1; v[n++] = cs[j + 1]; v[n++] = ax1; v[n++] = ay1; v[n++] = cs[j];
        }
    }
    return n;
}

/** The clouds at t s into rec (a Recorder): one TRIS op. Returns how many clouds. */
function draw(rec, L, pal, t, mode, night) {
    const list = clouds(L, pal, t, mode, night);
    if (!list.length) return 0;
    let n = 0;
    list.forEach((cl) => { n = cloud(verts, n, cl); });
    verts.length = n;
    rec.shadedTris(verts);
    return list.length;
}

/** Palette a turning into b, f 0..1 (missing colours: the other palette's). */
function mix(a, b, f) {
    if (!a || !a.length) return b || [];
    if (!b || !b.length || f >= 1) return f >= 1 ? b || [] : a;
    const n = Math.max(a.length, b.length, CLOUDS.length), out = [];
    for (let i = 0; i < n; i++) {
        const p = a[i % a.length], q = b[i % b.length];
        out.push([0, 1, 2].map((ch) => Math.round(p[ch] + (q[ch] - p[ch]) * f)));
    }
    return out;
}

/*
 * The glow's own time: wall time, but a step of at most maxStepMs from one frame to the next. When frames stall
 * (the app or the renderer busy for a moment) the clouds go on from where they stood instead of jumping ahead by
 * the time lost; nobody can tell a slow cloud from a late one. -> fn(nowMs) = seconds.
 */
const MAX_STEP_MS = 50;
function clock(maxStepMs) {
    const max = maxStepMs > 0 ? maxStepMs : MAX_STEP_MS;
    let t = 0, last = null;
    return (now) => {
        if (last !== null && now > last) t += Math.min(now - last, max);
        last = now;
        return t / 1000;
    };
}

module.exports = { palette, clouds, draw, mix, clock, MAX_STEP_MS, MODES, hsv, rgb };
