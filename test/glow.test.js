'use strict';
// The moving glow (glow.js), the cover's front over it (cover.js front), the player's layer order (player.js),
// the kit parts it needs (record.js shadedTris / premultiplied images, canvas.js, renderd.js format 1 and the
// frame cap) and the app's two languages (lang.js).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, assert, app, kit } = require('./h');

const G = app('glow.js');
const P = app('player.js');
const lang = app('lang.js');
const { Covers } = app('cover.js');
const I = app('img.js');
const { Recorder, OP, setImage, play } = kit('record');
const { Canvas } = kit('canvas');
const { RenderClient, X } = kit('renderd');

const PAL = [[200, 40, 120], [90, 20, 140], [240, 120, 60], [60, 30, 90]];
/** the TRIS ops in words: [{ k, cols: [u32 ...] }] */
function tris(words) {
    const out = [];
    for (let i = 0; i < words.length; i++) {
        if (words[i] !== OP.TRIS) continue;
        const k = words[i + 1], cols = [];
        for (let t = 0; t < k * 3; t++) cols.push(words[i + 2 + t * 3 + 2]);
        out.push({ k, cols, at: i });
        i += 1 + k * 9;
    }
    return out;
}
/** a square cover entry as cover.js keeps them: sharp and base, one colour each half */
function entry(id) {
    const s = I.create(64, 64, [30, 60, 200]);
    for (let y = 32; y < 64; y++) for (let x = 0; x < 64; x++) { const o = (y * 64 + x) * 4; s.data[o] = 240; s.data[o + 1] = 120; s.data[o + 2] = 40; }
    return { id, sharp: s, base: I.blur(I.resize(s, 64, 64), 6, 3) };
}

test('glow: Palette aus dem Cover, Wolken bewegen sich, lebendig stärker und weiter als ruhig', () => {
    const e = entry('a');
    const pal = G.palette(e.sharp);
    assert.ok(pal.length >= 2 && pal.length <= 4);
    pal.forEach((c) => assert.ok(c.every((v) => v >= 0 && v <= 255)));
    assert.deepStrictEqual(G.palette({ w: 4, h: 4, data: new Uint8Array(64) }), [], 'black: nothing');
    const L = P.layout(1920, 720, false, { design: 'klassik' });
    const a = G.clouds(L, PAL, 10, 'calm'), b = G.clouds(L, PAL, 20, 'calm');
    assert.strictEqual(a.length, 5, 'four clouds and the halo');
    assert.ok(a.some((c, i) => Math.abs(c.x - b[i].x) > 1 || Math.abs(c.y - b[i].y) > 1), 'they move');
    const sum = (list) => list.reduce((s, c) => s + c.a, 0);
    const calm = [], lively = [];
    for (let t = 0; t < 60; t += 3) { calm.push(sum(G.clouds(L, PAL, t, 'calm'))); lively.push(sum(G.clouds(L, PAL, t, 'lively'))); }
    assert.ok(sum(lively.map((a2) => ({ a: a2 }))) > 1.3 * sum(calm.map((a2) => ({ a: a2 }))), 'lively is clearly stronger');
    assert.ok(G.MODES.lively.speed > G.MODES.calm.speed && G.MODES.lively.reach > G.MODES.calm.reach);
    assert.strictEqual(G.MODES.ruhig, G.MODES.calm, 'old German values still work');
    G.clouds(L, PAL, 33, 'lively').forEach((c) => assert.ok(c.a <= 0.95));
    assert.deepStrictEqual(G.clouds(L, [], 5, 'calm'), []);
});

test('glow: Nacht - nur Schein (Standard), voll oder aus', () => {
    const N = P.layout(1920, 720, false, { design: 'nacht' });
    const halo = G.clouds(N, PAL, 5, 'calm');
    assert.strictEqual(halo.length, 1);
    assert.ok(halo[0].halo && halo[0].a < 0.25);
    assert.strictEqual(G.clouds(N, PAL, 5, 'calm', 'full').length, 5);
    assert.deepStrictEqual(G.clouds(N, PAL, 5, 'calm', 'off'), []);
    // the setting is only for Nacht
    assert.strictEqual(G.clouds(P.layout(1920, 720, false, { design: 'ring' }), PAL, 5, 'calm', 'off').length, 5);
});

test('glow: draw - ein TRIS mit Farbe je Ecke, aussen durchsichtig; mix für die Überblendung', () => {
    const L = P.layout(1920, 720, false, {});
    const r = new Recorder(1920, 720);
    assert.strictEqual(G.draw(r, L, PAL, 3, 'calm'), 5);
    const T = tris(r.words());
    assert.strictEqual(T.length, 1);
    assert.ok(T[0].k > 500 && T[0].k < 2000, 'a few hundred triangles: ' + T[0].k);
    const alphas = T[0].cols.map((c) => c & 255);
    assert.ok(alphas.indexOf(0) >= 0, 'the rim is clear');
    assert.ok(Math.max.apply(null, alphas) > 100, 'the middle is strong');
    assert.ok(new Set(T[0].cols).size > 10, 'colours differ per corner');
    // drawn in software as the renderer would: a gradient, not flat triangles
    const cv = new Canvas(1920, 720).clear('#000000');
    play(r.words(), cv);
    const px = (x, y) => Array.from(cv.d.slice((y * 1920 + x) * 4, (y * 1920 + x) * 4 + 3));
    const c = G.clouds(L, PAL, 3, 'calm')[0];
    const mid = px(Math.round(c.x), Math.round(c.y)), half = px(Math.round(c.x + c.r * 0.45), Math.round(c.y));
    assert.ok(mid[0] + mid[1] + mid[2] > half[0] + half[1] + half[2], 'brighter in the middle');
    assert.deepStrictEqual(G.mix(PAL, [[0, 0, 0]], 0), PAL);
    assert.deepStrictEqual(G.mix(PAL, [[0, 0, 0]], 1), [[0, 0, 0]]);
    assert.deepStrictEqual(G.mix([[100, 100, 100]], [[200, 0, 50]], 0.5), [[150, 50, 75], [150, 50, 75], [150, 50, 75], [150, 50, 75]]);
    // palettes of 3 and 2 colours: each cloud goes from its old colour to its new one, no jump when the fade ends
    const A3 = [[200, 40, 40], [40, 200, 40], [40, 40, 200]], B2 = [[250, 250, 0], [0, 250, 250]];
    const near = G.clouds(L, G.mix(A3, B2, 0.999), 5, 'calm', 'full'), end = G.clouds(L, G.mix(A3, B2, 1), 5, 'calm', 'full');
    const start = G.clouds(L, G.mix(A3, B2, 0), 5, 'calm', 'full'), before = G.clouds(L, A3, 5, 'calm', 'full');
    near.forEach((c, i) => {
        assert.ok(c.c.every((v, k) => Math.abs(v - end[i].c[k]) <= 2), 'cloud ' + i + ' at the end: ' + c.c + ' / ' + end[i].c);
        assert.deepStrictEqual(start[i].c, before[i].c, 'cloud ' + i + ' at the start');
        assert.deepStrictEqual([c.x, c.y, c.r], [end[i].x, end[i].y, end[i].r], 'same place: the colours alone change');
    });
    assert.deepStrictEqual(G.mix(null, PAL, 0.3), PAL);
    const rr = new Recorder(100, 100);
    assert.strictEqual(G.draw(rr, L, [], 3, 'calm'), 0);
    assert.strictEqual(rr.words().length, 0);
});

/** the front as one picture again: its see-through rest with the opaque core laid in */
function merged(fr) {
    const d = new Uint8Array(fr.data), c = fr.core;
    if (c) {
        for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) {
            const i = (y * c.w + x) * 4;
            if (c.data[i + 3] === 0) continue;
            const o = ((c.y - fr.y + y) * fr.w + (c.x - fr.x + x)) * 4;
            assert.strictEqual(d[o + 3], 0, 'core and rest do not overlap');
            d[o] = c.data[i]; d[o + 1] = c.data[i + 1]; d[o + 2] = c.data[i + 2]; d[o + 3] = c.data[i + 3];
        }
    }
    return d;
}

test('cover.front: Cover deckend, Rand durchsichtig, Schatten halb; Kino läuft aus; ohne Cover nichts', () => {
    const cs = new Covers({ maxScenes: 20 });
    const e = entry('f');
    const L = P.layout(960, 360, false, { design: 'klassik' });
    const fr = cs.front(e, L);
    assert.ok(fr && fr.w > L.cover.size && fr.h > L.cover.size, 'the cover and its shadow');
    const md = merged(fr);
    const at = (x, y) => { const o = ((y - fr.y) * fr.w + (x - fr.x)) * 4; return Array.from(md.slice(o, o + 4)); };
    // the core: only opaque pixels, the rest: none
    assert.ok(fr.core && fr.core.w <= L.cover.size + 2, 'a core the size of the cover');
    for (let i = 3; i < fr.core.data.length; i += 4) assert.ok(fr.core.data[i] === 0 || fr.core.data[i] === 255);
    for (let i = 3; i < fr.data.length; i += 4) assert.ok(fr.data[i] !== 255, 'the rest is see-through');
    const c = L.cover, full = cs.scene(e, L).data;
    const mid = at(Math.round(c.x + c.size / 2), Math.round(c.y + c.size / 4));
    assert.strictEqual(mid[3], 255, 'cover opaque');
    const o = (Math.round(c.y + c.size / 4) * L.w + Math.round(c.x + c.size / 2)) * 4;
    assert.deepStrictEqual(mid.slice(0, 3), [full[o], full[o + 1], full[o + 2]], 'the scene\'s own pixels');
    const under = at(Math.round(c.x + c.size / 2), Math.min(fr.y + fr.h - 1, Math.round(c.y + c.size + (L.shadow.dy || 0) * 0.5)));
    assert.ok(under[3] > 0 && under[3] < 255, 'the shadow: partly see-through ' + under[3]);
    assert.ok(under[0] <= under[3] && under[1] <= under[3] && under[2] <= under[3], 'premultiplied');
    assert.strictEqual(at(fr.x, fr.y)[3], 0, 'the corner of the area: clear');
    assert.strictEqual(cs.front(e, L), fr, 'cached');
    assert.strictEqual(cs.front(null, L), null);
    const K = P.layout(960, 360, false, { design: 'kino' });
    const fk = cs.front(e, K);
    const mk = merged(fk);
    const ak = (x, y) => mk[((y - fk.y) * fk.w + (x - fk.x)) * 4 + 3];
    const y = Math.round(K.cover.y + K.cover.size / 2);
    assert.ok(ak(fk.x + 1, y) < 20 && ak(fk.x + fk.w - 2, y) === 255, 'Kino: clear at the left of the fade, opaque at the right');
    const V = P.layout(960, 360, false, { design: 'vinyl' });
    const fv = cs.front(e, V);
    assert.ok(fv.x + fv.w >= V.disc.cx + V.disc.r - 2, 'Vinyl: the record is in the front');
});

test('Überblendung: Kerne übereinander, Schatten von alt nach neu - nicht doppelt so dunkel', () => {
    const L = P.layout(1920, 720, false, {}), LI = P.layout(1920, 720, true, {});
    const f = (id, core) => ({ id, x: 100, y: 50, w: 600, h: 620, core: { id: core, x: 120, y: 70, w: 500, h: 500 } });
    [8811, 8812, 8813, 8814, 8815, 8816].forEach((id) => setImage(id, 4, 4, new Uint8Array(64), id < 8813 ? undefined : { premul: true }));
    const ids = { cur: { awake: 8811, idle: 0 }, prev: { awake: 8812, idle: 0 },
        fronts: { cur: { awake: f(8813, 8814), idle: null }, prev: { awake: f(8815, 8816), idle: null } }, glow: { pal: PAL, t: 4, mode: 'calm', LI } };
    const r = new Recorder(1920, 720);
    const k = 0.7;
    P.draw(r, L, { hasTrack: true }, { idle: 0, xfade: { prev: 'x', t: k } }, ids, null, null);
    // the alpha in force for each front picture, in drawing order
    const w = Array.from(r.words()), f32 = new Float32Array(new Uint32Array(w).buffer), seen = [];
    let a = 1;
    for (let i = 0; i < w.length; i++) {
        if (w[i] === OP.ALPHA) a = f32[i + 1];
        if (w[i] === OP.IMAGE && w[i + 1] >= 8813) seen.push([w[i + 1], Math.round(a * 1000) / 1000]);
    }
    const e = Math.round(P.ease ? P.ease(k) * 1000 : require('../apps/afterglow/fmt').ease(k) * 1000) / 1000;
    assert.deepStrictEqual(seen, [[8815, Math.round((1 - e) * 1000) / 1000], [8816, 1], [8813, e], [8814, e]], JSON.stringify(seen));
    // what that gives in a shadow pixel (see-through a, premultiplied p / c over the glow g), against one shadow
    const sh = 0.5, p = 0.05, c = 0.1, g = 0.8;
    const over = (dst, col, al) => col * 1 + dst * (1 - al);
    const two = over(over(g, p * (1 - e), sh * (1 - e)), c * e, sh * e);
    const doubled = over(over(g, p, sh), c * e, sh * e);
    const want = (1 - e) * (p + g * (1 - sh)) + e * (c + g * (1 - sh));
    assert.ok(Math.abs(two - want) / want < 0.15, 'close to one shadow: ' + two + ' / ' + want);
    assert.ok(doubled < want * 0.8, 'the old way was much darker: ' + doubled);
});

test('player.draw: Szene, dann Glow, dann Cover-Fronten, dann Text; ohne Fronten kein Glow', () => {
    const L = P.layout(1920, 720, false, {}), LI = P.layout(1920, 720, true, {});
    const fr = (id) => ({ id, x: 100, y: 50, w: 600, h: 620 });
    setImage(8801, 4, 4, new Uint8Array(64)); setImage(8802, 4, 4, new Uint8Array(64));
    setImage(8803, 4, 4, new Uint8Array(64), { premul: true }); setImage(8804, 4, 4, new Uint8Array(64), { premul: true });
    const ids = { cur: { awake: 8801, idle: 8802 }, prev: null, fronts: { cur: { awake: fr(8803), idle: fr(8804) }, prev: null },
        glow: { pal: PAL, t: 4, mode: 'calm', LI } };
    const model = { hasTrack: true, title: 'A', artist: 'B', elapsedMs: 1000, totalMs: 9000 };
    const r = new Recorder(1920, 720);
    P.draw(r, L, model, { idle: 0, xfade: null }, ids, null, null);
    const w = Array.from(r.words());
    const first = (op, id) => { for (let i = 0; i < w.length; i++) if (w[i] === op && (id === undefined || w[i + 1] === id)) return i; return -1; };
    const sc = first(OP.IMAGE, 8801), gl = first(OP.TRIS), fa = first(OP.IMAGE, 8803), tx = first(OP.GLYPHS);
    assert.ok(sc >= 0 && sc < gl && gl < fa && fa < tx, 'order: scene, glow, front, text');
    assert.strictEqual(first(OP.IMAGE, 8804), -1, 'awake: the idle front not drawn');
    // idle: the clouds round the idle cover and its front
    const ri = new Recorder(1920, 720);
    P.draw(ri, L, model, { idle: 1, xfade: null }, ids, null, null);
    const wi = Array.from(ri.words());
    assert.ok(wi.indexOf(OP.TRIS) >= 0 && wi.indexOf(8804) >= 0);
    // no fronts yet: no glow over the cover
    const r2 = new Recorder(1920, 720);
    P.draw(r2, L, model, { idle: 0, xfade: null }, Object.assign({}, ids, { fronts: { cur: { awake: null, idle: null } } }), null, null);
    assert.strictEqual(tris(r2.words()).length, 0);
    // glow off: as before
    const r3 = new Recorder(1920, 720);
    P.draw(r3, L, model, { idle: 0, xfade: null }, { cur: ids.cur, prev: null }, null, null);
    assert.strictEqual(tris(r3.words()).length, 0);
});

test('kit: premultiplizierte Bilder in Software, Format 1 und Bildraten-Grenze an den Renderer', async () => {
    // software: a premultiplied picture blends over what is there
    const cv = new Canvas(4, 1).clear([100, 100, 100, 255]);
    const d = new Uint8Array([200, 0, 0, 255, 50, 0, 0, 128, 0, 0, 0, 0, 0, 0, 0, 0]);
    cv.drawImage(d, 4, 1, 0, 0, 4, 1, true);
    assert.deepStrictEqual(Array.from(cv.d.slice(0, 3)), [200, 0, 0]);
    assert.deepStrictEqual(Array.from(cv.d.slice(4, 7)).map((v) => Math.round(v / 2)), [Math.round((50 + 100 * 127 / 255) / 2), Math.round(100 * 127 / 255 / 2), Math.round(100 * 127 / 255 / 2)]);
    assert.deepStrictEqual(Array.from(cv.d.slice(8, 11)), [100, 100, 100], 'clear: untouched');
    // the renderer: format 1 for a premultiplied picture (and again when one changes format); the frame cap
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'np-glow-')), 's.bin');
    const quiet = { info: () => {}, warn: () => {}, error: () => {} };
    const c = new RenderClient('gs_test', quiet, { file, native: true, pixmaps: true });
    await new Promise((res) => { c.on('ready', res); c.connect(); });
    c.place({ x: 0, y: 0, w: 1920, h: 720, scale: 1, ox: 0, oy: 0 });
    setImage(8811, 8, 8, new Uint8Array(256), { premul: true });
    const r = new Recorder(1920, 720); r.image(8811, 0, 0, 8, 8);
    c.frame(r);
    c.fps(30); c.fps(30); c.fps(0);
    c.close();
    const b = fs.readFileSync(file), msgs = [];
    for (let o = 0; o + 8 <= b.length;) { const t = b.readUInt32LE(o), n = b.readUInt32LE(o + 4); msgs.push({ t, p: b.slice(o + 8, o + 8 + n) }); o += 8 + n; }
    const def = msgs.filter((m) => m.t === X.PIXMAP).pop();
    assert.strictEqual(def.p.readUInt32LE(0), 8811);
    assert.strictEqual(def.p.readUInt32LE(12), 1, 'format 1: premultiplied');
    const caps = msgs.filter((m) => m.t === 12).map((m) => m.p.readUInt32LE(0));
    assert.deepStrictEqual(caps, [30, 0], 'sent once per change');
});

test('lang: Englisch als Standard, Deutsch für DEUTSCH, Einstellungen übersetzt und zurück', () => {
    lang.set('en');
    assert.strictEqual(lang.t('Nothing playing'), 'Nothing playing');
    assert.strictEqual(lang.t('{t} left', { t: '2:36' }), '2:36 left');
    assert.strictEqual(lang.fromHmi('DEUTSCH'), 'de');
    assert.strictEqual(lang.fromHmi('UK_ENGLISCH'), 'en');
    assert.strictEqual(lang.fromHmi('FRANZOESISCH'), 'en');
    assert.strictEqual(lang.fromHmi(7), null, 'a number says nothing');
    assert.strictEqual(lang.fromHmi(''), null);
    assert.strictEqual(lang.fromHmi({ value: 'DEUTSCH' }), 'de');
    const schema = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'apps', 'afterglow', 'app.json'), 'utf8')).settings;
    assert.ok(lang.set('de'));
    assert.ok(!lang.set('de'));
    lang.localize(schema);
    const g = schema.find((s) => s.key === 'glow');
    assert.strictEqual(g.label, 'Bewegte Cover-Farben');
    assert.strictEqual(g.section, 'Glow');
    assert.deepStrictEqual(g.options.map((o) => o[1]), ['Aus', 'Ruhig', 'Lebendig']);
    assert.strictEqual(lang.t('{t} left', { t: '2:36' }), 'noch 2:36');
    assert.strictEqual(lang.t('NOW PLAYING'), 'LÄUFT GERADE');
    // every setting text (app.json, English) has its German word; the language names stay as they are
    const en = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'apps', 'afterglow', 'app.json'), 'utf8')).settings;
    en.filter((s) => !s.hidden).forEach((s) => [s.label, s.section].filter(Boolean).concat((s.options || []).map((o) => o[1])).forEach((txt) => {
        if (txt === 'Deutsch' || txt === 'English') return;
        assert.ok(Object.prototype.hasOwnProperty.call(lang.DE, txt), 'German for: ' + txt);
    }));
    lang.set('en'); lang.localize(schema);
    assert.strictEqual(g.label, 'Moving cover colours');
    assert.strictEqual(g.options[1][1], 'Calm');
});

test('app.json: Glow-Einstellungen, Sprache, deutsche HMI-Texte für de_DE', () => {
    const spec = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'apps', 'afterglow', 'app.json'), 'utf8'));
    const S = (k) => spec.settings.find((s) => s.key === k);
    assert.deepStrictEqual(S('glow').options.map((o) => o[0]), ['off', 'calm', 'lively']);
    assert.deepStrictEqual(S('glowFps').options.map((o) => o[0]), ['60', '30']);
    assert.deepStrictEqual(S('glowFps').when, { glow: ['calm', 'lively'] });
    assert.deepStrictEqual(S('glowNight').when, { glow: ['calm', 'lively'], design: 'nacht' });
    assert.deepStrictEqual(S('language').options.map((o) => o[0]), ['auto', 'de', 'en']);
    assert.ok(S('hmiLang').hidden);
    const de = spec.hmiTexts.de_DE;
    spec.settings.filter((s) => !s.hidden).forEach((s) => {
        [s.label].concat((s.options || []).map((o) => o[1])).forEach((txt) => {
            if (/^(Design|Ring|Vinyl|Auto|Deutsch|English|60 fps.*|30 fps.*)$/.test(txt) && !de[txt]) return;
            assert.ok(de[txt], 'de_DE: ' + txt);
        });
    });
    assert.strictEqual(de.Diagnosis, 'Diagnose');
});

test('Einstellungsblatt: Abschnitte über der ersten angebotenen Zeile, Version unter der Liste, eigene Farben', () => {
    const { listSheet } = require(path.join(__dirname, '..', 'kit', 'runtime', 'sheet.js'));
    const { Recorder } = require(path.join(__dirname, '..', 'kit', 'runtime', 'record.js'));
    const spec = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'apps', 'afterglow', 'app.json'), 'utf8'));
    const schema = spec.settings, values = {};
    schema.forEach((s) => { values[s.key] = s.default; });
    const settings = {
        schema, get: (k) => values[k], set: (k, v) => { values[k] = v; },
        shown: (s) => !s.hidden && (!s.when || Object.keys(s.when).every((k) => [].concat(s.when[k]).indexOf(values[k]) >= 0)),
        display: (k) => String(values[k]), cycle: () => {},
    };
    const sh = listSheet(settings, 'Settings', { version: '9.9.9', heading: true, theme: { sel: '#4c7fd6' }, words: { Version: 'Version' } });
    let rows = sh.rows();
    assert.deepStrictEqual(rows.filter((r) => r.section).map((r) => r.section), ['Display', 'Glow', 'Ambient light', 'Night', 'Idle mode', 'General']);
    assert.strictEqual(rows[0].label, 'View');
    assert.strictEqual(rows[1].label, 'Design');
    assert.strictEqual(rows[2].label, 'Customise player', 'the page "Customise player" under the design');
    assert.strictEqual(rows[2].kind, 'more'); assert.ok(!rows[2].section);
    assert.strictEqual(rows[3].label, 'Moving cover colours'); assert.strictEqual(rows[3].section, 'Glow');
    // its own page: three sections, the ink, five switches, the side (Classic)
    sh.focus = 2; sh.choose();
    let g = sh.rows();
    assert.deepStrictEqual(g.filter((r) => r.section).map((r) => r.section), ['Colour', 'Show', 'Layout']);
    assert.deepStrictEqual(g.map((r) => r.label), ['Elements', 'Title', 'Artist', 'Album', 'Time line', 'Buttons', 'Button side']);
    assert.ok(g.slice(1, 6).every((r) => r.kind === 'toggle' && r.on));
    const ink = schema.find((x) => x.key === 'ink');
    assert.strictEqual(ink.default, 'auto', 'the elements by the cover by default');
    assert.strictEqual(ink.reset, 1, 'cars that saved "light" with 0.6.7 get the new default once');
    assert.ok(/const SHEET_THEME = \{ bg: '#000000'/.test(fs.readFileSync(path.join(__dirname, '..', 'apps', 'afterglow', 'main.js'), 'utf8')),
        'the sheet black, as the HMI\'s back-arrow column over it');
    sh.focus = 2; sh.choose();                            // a switch: Artist off
    assert.strictEqual(values.showArtist, false);
    values.design = 'nacht';                              // Night: no ink (black on black), no album, no side
    g = sh.rows();
    assert.deepStrictEqual(g.map((r) => r.label), ['Title', 'Artist', 'Time line', 'Buttons']);
    assert.strictEqual(g[0].section, 'Show');
    assert.strictEqual(sh.back(), null);                  // back: the main list, on the group's row
    assert.strictEqual(sh.focus, 2);
    values.design = 'ring';                               // Ring: the page still there, without side and album
    rows = sh.rows();
    assert.strictEqual(rows[0].section, 'Display');
    assert.strictEqual(rows[2].label, 'Customise player');
    assert.ok(rows.every((r) => r.label.indexOf("(") < 0), 'short labels, no brackets');
    const R = new Recorder(1600, 520); const said = []; const t0 = R.text.bind(R);
    R.text = function (x) { said.push(String(x)); return t0.apply(null, arguments); };
    for (let i = 0; i < 40; i++) { R.reset(); said.length = 0; sh.scroll(400); sh.draw(R, { bg: '#000', text: '#fff', dim: '#888', accent: '#e1001a', sel: '#e1001a' }); }
    assert.ok(said.indexOf('Settings') >= 0 && said.indexOf('Version 9.9.9') >= 0, said.join('|'));
    // opts.top / opts.width: the head below the HMI's header strip, the list in a centred column
    const sh2 = listSheet(settings, 'Settings', { version: '9.9.9', heading: true, top: () => 110, width: 1280, words: { Version: 'Version' } });
    const R2 = new Recorder(1600, 520); const at2 = {}; const t2 = R2.text.bind(R2);
    R2.text = function (x, px, py) { at2[String(x)] = [px, py]; return t2.apply(null, arguments); };
    const tg = sh2.draw(R2, { bg: '#000', text: '#fff', dim: '#888', accent: '#e1001a', sel: '#e1001a' });
    assert.deepStrictEqual(at2.Settings, [164, 150], 'title at the column, below the header');
    assert.ok(tg[0].y >= 110 && tg[0].x + tg[0].w <= 160 + 1280 + 10, 'Done in the column: ' + JSON.stringify(tg[0]));
    assert.ok(tg.slice(1).every((q) => q.x === 160 && q.w === 1280 && q.y >= 184));
    // a value list: no sections, its setting's name as the title
    sh.focus = 0; sh.choose();
    assert.ok(sh.rows().every((r) => !r.section));
});
