// player.test.js
'use strict';
const { test, assert, app, kit, writePreview } = require('./h');
const P = app('player');
const { Recorder, setImage, play } = kit('record');
const { Canvas } = kit('canvas');
const model = { source: 'demo', iface: 'ok', hasTrack: true, title: 'Ölspur im Regen', artist: 'Ännchen & die Söhne', album: 'Grauzone', trackKey: '2', elapsedMs: 94000, totalMs: 250000, paused: false, coverId: 'c2' };
const solid = (w, h, rgb) => { const d = new Uint8Array(w * h * 4); for (let i = 0; i < d.length; i += 4) { d[i] = rgb[0]; d[i + 1] = rgb[1]; d[i + 2] = rgb[2]; d[i + 3] = 255; } return d; };
test('layout: Cover links wach, mittig ruhend, k skaliert', () => {
    const A = P.layout(1920, 720, false), I = P.layout(1920, 720, true);
    assert.deepStrictEqual([A.cover.x, A.cover.y, A.cover.size], [192, 92, 536]);
    assert.strictEqual(I.cover.x, 680); assert.ok(I.bright < A.bright);
    const S = P.layout(1600, 520, false); assert.ok(S.cover.size < 400 && S.key !== A.key);
});
test('Player: Ruhemodus nach 8 s, Wecken schluckt erste Eingabe', () => {
    const p = new P.Player({});
    p.input(0);
    assert.strictEqual(p.step(7999).idle, 0);
    const mid = p.step(8400); assert.ok(mid.idle > 0 && mid.idle < 1 && mid.animating);
    assert.strictEqual(p.step(9000).idle, 1); assert.ok(!p.step(9500).animating);
    assert.strictEqual(p.input(10000), true);
    assert.ok(p.step(10200).idle < 1); assert.strictEqual(p.step(10400).idle, 0);
    assert.strictEqual(p.input(11000), false);
});
test('Player: Überblendung beim Coverwechsel', () => {
    const p = new P.Player({}); p.input(0);
    p.cover('a', 0); assert.strictEqual(p.step(10).xfade, null);
    p.cover('b', 100); const s = p.step(300); assert.ok(s.xfade && s.xfade.prev === 'a' && s.animating);
    assert.ok(p.step(1500).xfade, 'still fading after 1.4 s');
    assert.strictEqual(p.step(1700).xfade, null);
});
test('Player: Ruhemodus aus', () => {
    const p = new P.Player({ idle: false }); p.input(0); assert.strictEqual(p.step(60000).idle, 0);
});
test('draw: Vorschauen wach und ruhend, Ziele angemeldet', () => {
    const A = P.layout(1920, 720, false), I = P.layout(1920, 720, true);
    setImage(7102, 1920, 720, solid(1920, 720, [60, 20, 70])); setImage(7103, 1920, 720, solid(1920, 720, [25, 8, 30]));
    const ids = { cur: { awake: 7102, idle: 7103 }, prev: null };
    const pressed = [];
    for (const [name, idle] of [['player-awake', 0], ['player-idle', 1]]) {
        const rec = new Recorder(1920, 720);
        P.draw(rec, A, model, { idle, xfade: null, animating: false }, ids, { press: (k) => pressed.push(k) });
        assert.deepStrictEqual(rec.targets.map((t) => t.key).sort(), ['diag', 'next', 'play', 'prev', 'settings']);
        const cv = new Canvas(1920, 720); play(rec.words(), cv); writePreview(name, cv);
    }
    void I;
    const rec = new Recorder(1920, 720); P.draw(rec, A, model, { idle: 0, xfade: null, animating: false }, ids, { press: (k) => pressed.push(k) });
    rec.targets.find((t) => t.key === 'play').run(); assert.deepStrictEqual(pressed, ['play']);
});

/* ---------- additional cases ---------- */

/** Recorder that also logs every drawing call: [method, args]. */
function spyRec(w, h) {
    const rec = new Recorder(w, h);
    rec.log = [];
    ['image', 'fillRect', 'roundRect', 'strokeRoundRect', 'circle', 'arc', 'line', 'quad', 'alpha', 'text'].forEach((m) => {
        const orig = rec[m];
        rec[m] = function () { rec.log.push([m, Array.prototype.slice.call(arguments)]); return orig.apply(rec, arguments); };
    });
    return rec;
}
const texts = (rec) => rec.log.filter((e) => e[0] === 'text').map((e) => e[1][0]);

test('layout: Maße aus dem Plan, Schlüssel, Haarstrich', () => {
    const A = P.layout(1920, 720, false), I = P.layout(1920, 720, true);
    assert.strictEqual(A.key, 'awake-1920x720'); assert.strictEqual(I.key, 'idle-1920x720');
    assert.deepStrictEqual([A.w, A.h], [1920, 720]);
    assert.strictEqual(A.cover.r, 20); assert.deepStrictEqual([I.cover.y, I.cover.size, I.cover.r], [80, 560, 24]);
    assert.deepStrictEqual([A.bright, A.sat, A.vignette, A.bottomShade], [0.5, 1.5, 0.45, 0]);
    assert.deepStrictEqual([I.bright, I.sat, I.vignette], [0.32, 1.4, 0.45]);
    assert.deepStrictEqual(A.shadow, { dy: 40, blur: 100, alpha: 0.6 });
    assert.deepStrictEqual(I.shadow, { dy: 48, blur: 140, alpha: 0.7 });
    assert.strictEqual(A.text.x, 840); assert.strictEqual(A.text.maxW, 900);
    assert.deepStrictEqual([A.text.titleY, A.text.artistY, A.text.albumY], [192, 238, 274]);
    assert.deepStrictEqual([A.bar.x, A.bar.y, A.bar.w, A.bar.h], [840, 362, 900, 8]);
    assert.strictEqual(A.timesY, 406);
    assert.strictEqual(A.buttons.y, 502);
    assert.ok(A.buttons.prev < A.buttons.play && A.buttons.play < A.buttons.next);
    assert.strictEqual(A.buttons.next - A.buttons.play, A.buttons.play - A.buttons.prev);
    assert.strictEqual(A.buttons.r, 52);
    assert.deepStrictEqual(A.diag, { x: 1680, y: 0, w: 240, h: 180 }); assert.deepStrictEqual(A.gear, { x: 0, y: 0, w: 240, h: 180 });
    assert.deepStrictEqual(I.hair, { y: 717, h: 3 });
    assert.ok(A.hair && A.hair.h === 3, 'draw takes either layout');
    // the whole block stays inside the screen at the software size too
    const S = P.layout(1600, 520, false);
    assert.ok(S.text.x + S.text.maxW < 1600 && S.buttons.y + S.buttons.r < 520 && S.cover.y > 0);
});
test('Player: Wecken mitten im Ausblenden ohne Sprung', () => {
    const p = new P.Player({}); p.input(0);
    const v = p.step(8400).idle;
    assert.strictEqual(p.input(8400), true);
    assert.ok(Math.abs(p.step(8400).idle - v) < 1e-9, 'kein Sprung');
    const a = p.step(8500).idle, b = p.step(8700).idle;
    assert.ok(a <= v && b < a && p.step(8500).animating);
    assert.strictEqual(p.step(8800).idle, 0);
    assert.ok(!p.step(9000).animating);
    // next fade counts from the waking input
    assert.strictEqual(p.step(16399).idle, 0); assert.ok(p.step(16500).idle > 0);
});
test('Player: Eigene Zeiten, Eingaben verschieben den Ruhemodus', () => {
    const p = new P.Player({ idleMs: 1000, fadeMs: 100, wakeMs: 50 });
    p.input(0); p.input(900);
    assert.strictEqual(p.step(1500).idle, 0);
    assert.strictEqual(p.step(2000).idle, 1);
    p.input(2000); assert.strictEqual(p.step(2050).idle, 0);
});
test('Player: Ohne Eingabe zählt der erste step als Start', () => {
    const p = new P.Player({});
    assert.strictEqual(p.step(1000).idle, 0);
    assert.strictEqual(p.step(8999).idle, 0);
    assert.strictEqual(p.step(9800).idle, 1);
});
test('Player: setIdleEnabled', () => {
    const p = new P.Player({}); p.input(0);
    assert.strictEqual(p.step(9000).idle, 1);
    p.setIdleEnabled(false, 9000);
    const s = p.step(9001); assert.strictEqual(s.idle, 0); assert.ok(!s.animating);
    assert.strictEqual(p.input(9100), false);
    p.setIdleEnabled(true, 20000);
    assert.strictEqual(p.step(27999).idle, 0, 'Einschalten zählt als Eingabe');
    assert.strictEqual(p.step(28800).idle, 1);
});
test('Player: gleiches Cover ohne Überblendung, neues während der Überblendung', () => {
    const p = new P.Player({}); p.input(0);
    p.cover('a', 0); p.cover('a', 50); assert.strictEqual(p.step(60).xfade, null);
    p.cover('b', 100); const s = p.step(100); assert.strictEqual(s.xfade.t, 0);
    assert.ok(Math.abs(p.step(200).xfade.t - 100 / 1500) < 1e-9);
    p.cover('c', 200); const s2 = p.step(200); assert.strictEqual(s2.xfade.prev, 'b'); assert.strictEqual(s2.xfade.t, 0);
    assert.ok(!p.step(5000).animating);
    // from no cover (null) to a cover: nothing to fade from
    const q = new P.Player({}); q.input(0); q.cover(null, 0); q.cover('x', 10); assert.strictEqual(q.step(20).xfade, null);
});
test('draw: Reihenfolge der Szenen bei Überblendung und Ruhe', () => {
    const A = P.layout(1920, 720, false);
    setImage(7104, 4, 4, solid(4, 4, [1, 2, 3])); setImage(7105, 4, 4, solid(4, 4, [1, 2, 3]));
    setImage(7102, 4, 4, solid(4, 4, [1, 2, 3])); setImage(7103, 4, 4, solid(4, 4, [1, 2, 3]));
    const rec = spyRec(1920, 720);
    const ids = { cur: { awake: 7102, idle: 7103 }, prev: { awake: 7104, idle: 7105 } };
    P.draw(rec, A, model, { idle: 0.5, xfade: { prev: 'a', t: 0.5 }, animating: true }, ids, { press: () => {} });
    const seq = rec.log.filter((e) => e[0] === 'image' || e[0] === 'alpha').slice(0, 8).map((e) => e[0] === 'image' ? 'i' + e[1][0] : 'a' + e[1][0]);
    assert.deepStrictEqual(seq, ['a1', 'i7104', 'a0.5', 'i7105', 'a0.5', 'i7102', 'a0.25', 'i7103']);
    const img = rec.log.find((e) => e[0] === 'image'); assert.deepStrictEqual(img[1].slice(1), [0, 0, 1920, 720]);
    // overlay at 1 - idle, hairline at idle, finally 1
    const alphas = rec.log.filter((e) => e[0] === 'alpha').map((e) => e[1][0]);
    assert.deepStrictEqual(alphas.slice(-3), [0.5, 0.5, 1]);
});
test('draw: fehlendes Bild (0) wird dunkle Fläche', () => {
    const A = P.layout(1920, 720, false);
    const rec = spyRec(1920, 720);
    P.draw(rec, A, model, { idle: 0, xfade: null, animating: false }, { cur: { awake: 0, idle: 0 }, prev: null }, { press: () => {} });
    assert.strictEqual(rec.log.filter((e) => e[0] === 'image').length, 0);
    const f = rec.log[1]; assert.strictEqual(f[0], 'fillRect'); assert.deepStrictEqual(f[1], [0, 0, 1920, 720, '#0d0f13']);
});
test('draw: Texte, Zeiten, Pause/Play-Symbol', () => {
    const A = P.layout(1920, 720, false);
    const ids = { cur: { awake: 0, idle: 0 }, prev: null };
    let rec = spyRec(1920, 720);
    P.draw(rec, A, model, { idle: 0, xfade: null, animating: false }, ids, { press: () => {} });
    const t = texts(rec);
    assert.ok(t.indexOf('i') < 0, 'no visible diagnosis button');
    ['Ölspur im Regen', 'Ännchen & die Söhne', 'Grauzone', '1:34', '4:10'].forEach((s) => assert.ok(t.indexOf(s) >= 0, s));
    rec.log.filter((e) => e[0] === 'text').forEach((e) => assert.ok(e[1][5] && e[1][5].literal === true && /^np_/.test(e[1][5].font)));
    const quadsPlaying = rec.log.filter((e) => e[0] === 'quad').length;
    rec = spyRec(1920, 720);
    P.draw(rec, A, Object.assign({}, model, { paused: true }), { idle: 0, xfade: null, animating: false }, ids, { press: () => {} });
    assert.strictEqual(rec.log.filter((e) => e[0] === 'quad').length, quadsPlaying + 1, '▶ is one more triangle than ❚❚');
});
test('draw: langer Titel wird gekürzt', () => {
    const A = P.layout(1920, 720, false);
    const rec = spyRec(1920, 720);
    const long = Object.assign({}, model, { title: 'Ein sehr langer Titel über die Grenzen der Anzeige hinaus, noch länger und länger und länger' });
    P.draw(rec, A, long, { idle: 0, xfade: null, animating: false }, { cur: { awake: 0, idle: 0 }, prev: null }, { press: () => {} });
    const e = rec.log.find((x) => x[0] === 'text' && /…$/.test(x[1][0]));
    assert.ok(e, 'shortened');
    assert.ok(rec.textWidth(e[1][0], e[1][3], e[1][5]) <= A.text.maxW);
});
test('draw: ohne Lied Hinweis statt Titel, ohne Leiste; Ziele bleiben', () => {
    const A = P.layout(1920, 720, false);
    const none = { source: 'none', iface: 'ok', hasTrack: false, title: '', artist: '', album: '', trackKey: '', elapsedMs: null, totalMs: null, paused: false, coverId: null };
    let rec = spyRec(1920, 720);
    P.draw(rec, A, none, { idle: 0, xfade: null, animating: false }, { cur: { awake: 0, idle: 0 }, prev: null }, { press: () => {} });
    assert.ok(texts(rec).indexOf('Nothing playing') >= 0);
    assert.ok(!rec.log.some((e) => e[0] === 'roundRect' && e[1][1] === A.bar.y), 'no bar');
    assert.ok(!texts(rec).some((s) => /\d:\d\d/.test(s)), 'no times');
    assert.deepStrictEqual(rec.targets.map((x) => x.key).sort(), ['diag', 'next', 'play', 'prev', 'settings']);
    rec = spyRec(1920, 720);
    P.draw(rec, A, Object.assign({}, none, { iface: 'missing' }), { idle: 0, xfade: null, animating: false }, { cur: { awake: 0, idle: 0 }, prev: null }, { press: () => {} });
    assert.ok(texts(rec).indexOf('No data') >= 0);
});
test('draw: Ziele im Ruhemodus, Kreis um Wiedergabe, ohne actions kein Absturz', () => {
    const A = P.layout(1920, 720, false);
    const rec = new Recorder(1920, 720);
    P.draw(rec, A, model, { idle: 1, xfade: null, animating: false }, { cur: { awake: 0, idle: 0 }, prev: null }, null);
    const pl = rec.targets.find((t) => t.key === 'play');
    assert.strictEqual(pl.r, A.buttons.r); assert.strictEqual(pl.w, 2 * A.buttons.r);
    assert.strictEqual(pl.x + pl.w / 2, A.buttons.play); assert.strictEqual(pl.y + pl.h / 2, A.buttons.y);
    const d = rec.targets.find((t) => t.key === 'diag'); assert.deepStrictEqual([d.x, d.y, d.w, d.h], [A.diag.x, A.diag.y, A.diag.w, A.diag.h]);
    rec.targets.forEach((t) => t.run());
});
test('draw: Vorschau Softwaregröße 1600x520 und Überblendung', () => {
    const S = P.layout(1600, 520, false);
    setImage(7106, 1600, 520, solid(1600, 520, [30, 45, 70]));
    const rec = new Recorder(1600, 520);
    P.draw(rec, S, model, { idle: 0, xfade: null, animating: false }, { cur: { awake: 7106, idle: 0 }, prev: null }, { press: () => {} });
    const cv = new Canvas(1600, 520); play(rec.words(), cv); writePreview('player-sw-1600x520', cv);
    const rec2 = new Recorder(1920, 720);
    P.draw(rec2, P.layout(1920, 720, false), Object.assign({}, model, { hasTrack: false, title: '', artist: '', album: '', elapsedMs: null, totalMs: null }),
        { idle: 0, xfade: null, animating: false }, { cur: { awake: 7102, idle: 7103 }, prev: null }, { press: () => {} });
    const cv2 = new Canvas(1920, 720); play(rec2.words(), cv2); writePreview('player-empty', cv2);
});

/* ---------- the eight designs ---------- */

test('Designs: alle 8 zeichnen wach, ohne Lied, pausiert und mit Controller-Ring; Knöpfe und Zeit auf der Seite, Ecken frei', () => {
    assert.deepStrictEqual(P.DESIGNS, ['klassik', 'buehne', 'kino', 'ring', 'vinyl', 'welle', 'nacht', 'dock']);
    const keys = new Set();
    for (const d of P.DESIGNS) {
        for (const [w, h] of [[1920, 720], [1600, 520]]) {
            const A = P.layout(w, h, false, { design: d }), I = P.layout(w, h, true, { design: d });
            assert.strictEqual(A.design, d);
            assert.ok(!keys.has(A.key) && !keys.has(I.key), d + ': own scene keys'); keys.add(A.key); keys.add(I.key);
            const B = A.buttons, k = A.k;
            [B.prev, B.play, B.next].forEach((x) => assert.ok(x - B.r >= 0 && x + B.r <= w && B.y - B.r >= 0 && B.y + B.r <= h, d + ' button on the page'));
            assert.ok(B.prev < B.play && B.play < B.next, d);
            // the invisible corners do not take a button or the time line
            [A.diag, A.gear].forEach((c) => {
                [B.prev, B.play, B.next].forEach((x) => assert.ok(x + B.r <= c.x || x - B.r >= c.x + c.w || B.y - B.r >= c.y + c.h, d + ' corner over a button'));
            });
            if (A.bar) assert.ok(A.bar.x >= 0 && A.bar.x + A.bar.w <= w + 0.01 && A.bar.y + A.bar.h <= h + 0.01, d + ' bar');
            assert.ok(A.text.x >= 0 && A.text.maxW > 200 * k, d + ' text');
            for (const m of [model, Object.assign({}, model, { paused: true }), { hasTrack: false, iface: 'missing' }]) {
                const rec = spyRec(w, h);
                P.draw(rec, A, m, { idle: 0, xfade: null, animating: false }, { cur: { awake: 0, idle: 0 }, prev: null }, { press: () => {} }, { focus: 'play', pressed: 'next', scrub: false });
                assert.deepStrictEqual(rec.targets.map((t) => t.key).sort(), ['diag', 'next', 'play', 'prev', 'settings']);
                rec.log.filter((e) => e[0] === 'text').forEach((e) => {
                    const o = e[1][5]; assert.ok(o && o.literal === true && /^np_/.test(o.font), d + ' font ' + JSON.stringify(o));
                    assert.ok(e[1][2] <= h && e[1][2] > 0, d + ' text inside: ' + e[1][0]);
                });
                if (m.hasTrack) assert.ok(texts(rec).some((s) => /Ölspur/.test(s)), d + ' title');
            }
        }
    }
});
test('Designs: Zeitleiste greifbar, Ring über den Winkel; Nacht in np_light, Kino und Dock einfarbig mit Verlauf', () => {
    for (const d of P.DESIGNS) {
        const A = P.layout(1920, 720, false, { design: d });
        if (A.ring) {
            const R = A.ring;
            assert.ok(Math.abs(P.barHit(A, R.cx + R.r, R.cy) - 0.25) < 0.01, 'ring: 3 o\'clock = a quarter');
            assert.ok(Math.abs(P.barHit(A, R.cx, R.cy + R.r) - 0.5) < 0.01);
            assert.strictEqual(P.barHit(A, R.cx, R.cy), null, 'the cover itself is no grip');
        } else {
            const b = A.bar, cy = b.y + b.h / 2;
            assert.ok(Math.abs(P.barHit(A, b.x + b.w / 2, cy) - 0.5) < 0.01, d);
            assert.strictEqual(P.barHit(A, b.x + b.w / 2, cy + b.h / 2 + 200), null, d);
        }
    }
    const N = P.layout(1920, 720, false, { design: 'nacht' }), rec = spyRec(1920, 720);
    P.draw(rec, N, model, { idle: 0, xfade: null, animating: false }, { cur: { awake: 0, idle: 0 }, prev: null }, null);
    assert.ok(rec.log.some((e) => e[0] === 'text' && e[1][5].font === 'np_light'));
    assert.ok(texts(rec).indexOf('2:36 left') >= 0 && texts(rec).indexOf('1:34') >= 0);
    assert.strictEqual(P.layout(1920, 720, true, { design: 'nacht' }).bg, 'solid', 'idle stays black');
    for (const d of ['kino', 'dock']) { const L = P.layout(1920, 720, false, { design: d }); assert.ok(L.bg === 'solid' && L.fade && L.fade.x1 > L.fade.x0, d); }
    assert.ok(P.layout(1920, 720, false, { design: 'vinyl' }).disc, 'vinyl: the record in the scene');
    assert.strictEqual(P.layout(1920, 720, false, { design: 'unbekannt' }).design, 'klassik');
});

/* ---------- "Customise player": the ink and what is shown ---------- */

/** the colours the overlay draws with (texts, shapes), as rgba arrays */
function inksOf(rec) {
    const out = [];
    rec.log.forEach((e) => { const a = e[1]; for (let i = a.length - 1; i >= 0; i--) if (Array.isArray(a[i]) && a[i].length === 4 && typeof a[i][0] === 'number') { out.push(a[i]); break; } });
    return out;
}
test('Elemente dunkel: schwarz auf aufgehellter Szene, nicht in Nacht, eigener Schlüssel; Ruhemodus unverändert', () => {
    for (const d of P.DESIGNS) {
        const A = P.layout(1920, 720, false, { design: d }), K = P.layout(1920, 720, false, { design: d, ink: 'dark' });
        const IA = P.layout(1920, 720, true, { design: d }), IK = P.layout(1920, 720, true, { design: d, ink: 'dark' });
        assert.strictEqual(IA.key, IK.key, d + ': idle the same');
        assert.ok(!(IK.lift > 0), d + ': idle not lightened');
        if (d === 'nacht') { assert.strictEqual(K.ink, 'light'); assert.strictEqual(K.key, A.key); continue; }
        assert.strictEqual(K.ink, 'dark'); assert.notStrictEqual(K.key, A.key, d + ': own scene');
        assert.ok(K.lift > 0.3 && !(K.vignette > 0), d + ': lightened, no vignette');
        const rec = spyRec(1920, 720);
        P.draw(rec, K, model, { idle: 0, xfade: null, animating: false }, { cur: { awake: 0, idle: 0 }, prev: null }, null, { focus: 'play' });
        const title = rec.log.find((e) => e[0] === 'text' && /Ölspur/.test(e[1][0]));
        assert.deepStrictEqual(title[1][4].slice(0, 3), [0, 0, 0], d + ': title black');
        assert.ok(title[1][4][3] > 180 && title[1][4][3] < 255, d + ': a little see-through');
        // nothing white but the play symbol (and Kino's accent)
        const whites = inksOf(rec).filter((c) => c[0] === 255 && c[1] === 255 && c[2] === 255 && c[3] > 100);
        assert.ok(whites.length <= 2, d + ': white left: ' + JSON.stringify(whites));
    }
});
test('Anzeigen: Titel, Interpret, Album, Zeitleiste, Knöpfe einzeln aus; keine Lücke, keine Knopfziele', () => {
    const at = (rec, re) => { const e = rec.log.find((x) => x[0] === 'text' && re.test(x[1][0])); return e ? e[1][2] : null; };
    const run = (L, m) => { const rec = spyRec(1920, 720); P.draw(rec, L, m || model, { idle: 0, xfade: null, animating: false }, { cur: { awake: 0, idle: 0 }, prev: null }, { press: () => {} }, { focus: 'play' }); return rec; };
    for (const d of P.DESIGNS) {
        const A = P.layout(1920, 720, false, { design: d });
        const full = run(A);
        // no title: the artist (or its line) moves to where the title was (top), the album stays (Klassik: on the bar)
        const noT = run(P.layout(1920, 720, false, { design: d, show: { title: false } }));
        assert.ok(!texts(noT).some((s) => /Ölspur/.test(s)), d + ': no title');
        assert.ok(texts(noT).some((s) => /Ännchen/.test(s)), d + ': the artist still');
        if (A.text.anchor === 'bottom') assert.strictEqual(at(noT, /Ännchen/), at(full, /Ännchen/), d + ': the artist stays on the bar');
        else assert.strictEqual(at(noT, /Ännchen/), A.text.titleY, d + ': the artist up in the title\'s place');
        // no artist: no artist; an album on its own line moves up (Klassik: the title down)
        const noA = run(P.layout(1920, 720, false, { design: d, show: { artist: false } }));
        assert.ok(!texts(noA).some((s) => /Ännchen/.test(s)), d + ': no artist');
        if (A.text.albumInline) assert.ok(texts(noA).indexOf('Grauzone') >= 0, d + ': the album alone on the artist\'s line');
        if (A.text.anchor === 'bottom') assert.strictEqual(at(noA, /Ölspur/), A.text.artistY, d + ': the title down');
        // no album
        const noB = run(P.layout(1920, 720, false, { design: d, show: { album: false } }));
        assert.ok(!texts(noB).some((s) => /Grauzone/.test(s)), d + ': no album');
        // no time line: no times, no grip
        const noTime = P.layout(1920, 720, false, { design: d, show: { time: false } });
        const rt = run(noTime);
        assert.ok(!texts(rt).some((s) => /\d:\d\d/.test(s)), d + ': no times');
        if (A.bar) assert.strictEqual(P.barHit(noTime, A.bar.x + A.bar.w / 2, A.bar.y + A.bar.h / 2), null, d + ': no seeking');
        if (A.ring) { assert.strictEqual(P.barHit(noTime, A.ring.cx + A.ring.r, A.ring.cy), null); assert.ok(!rt.log.some((e) => e[0] === 'arc' && e[1][0] === A.ring.cx && e[1][2] === A.ring.r - A.ring.width / 2), d + ': no ring'); }
        // no buttons: no buttons drawn, no targets for them, the corners still there
        const noBtn = run(P.layout(1920, 720, false, { design: d, show: { buttons: false } }));
        assert.deepStrictEqual(noBtn.targets.map((t) => t.key).sort(), ['diag', 'settings'], d);
        assert.ok(noBtn.log.filter((e) => e[0] === 'quad').length < full.log.filter((e) => e[0] === 'quad').length, d + ': no ▶ ⏮ ⏭');
        // everything off: the cover alone (nothing but the corners)
        const none = run(P.layout(1920, 720, false, { design: d, show: { title: false, artist: false, album: false, time: false, buttons: false } }));
        assert.deepStrictEqual(texts(none), [], d + ': no text');
    }
});
test('layout: ohne Ecken (Ansicht unter der Kopfzeile der HMI) keine unsichtbaren Ziele, das Cover öffnet die Einstellungen', () => {
    const A = P.layout(1920, 640, false, { corners: false });
    assert.strictEqual(A.corners, false);
    assert.strictEqual(P.layout(1920, 720, false).corners, true, 'the default: with corners');
    const rec = new Recorder(1920, 640);
    P.draw(rec, A, model, { idle: 0, xfade: null, animating: false }, { cur: { awake: 0, idle: 0 }, prev: null }, {});
    assert.deepStrictEqual(rec.targets.map((t) => t.key).sort(), ['next', 'play', 'prev', 'settings']);
    const s = rec.targets[rec.targets.length - 1];
    assert.strictEqual(s.key, 'settings', 'after the buttons: a button on the cover wins (the first hit counts)');
    assert.deepStrictEqual([s.x, s.y, s.w, s.h], [A.cover.x, A.cover.y, A.cover.size, A.cover.size]);
    // cut to the page where the cover reaches past it (Kino, Dock); round on Ring
    for (const d of P.DESIGNS) {
        const c = P.coverRect(P.layout(1920, 640, false, { design: d }));
        assert.ok(c && c.x >= 0 && c.y >= 0 && c.x + c.w <= 1920 && c.y + c.h <= 640, d + ': ' + JSON.stringify(c));
    }
    assert.ok(P.coverRect(P.layout(1920, 640, false, { design: 'ring' })).r > 0, 'Ring: a round target');
    assert.strictEqual(P.coverRect(P.layout(1920, 640, false, { design: 'klassik' })).r, undefined);
});

test('layout: Cover auf ganzen Pixeln, auch unter der Kopfzeile (640 hoch) - sonst verrutschen die Zeilen (1.0.0 im Emulator)', () => {
    for (const h of [720, 640]) for (const d of P.DESIGNS) for (const idle of [false, true]) {
        const c = P.layout(1920, h, idle, { design: d }).cover;
        if (!c) continue;
        for (const k of ['x', 'y', 'size']) assert.ok(Number.isInteger(c[k]), h + ' ' + d + (idle ? ' ruhend' : '') + ': cover.' + k + ' = ' + c[k]);
    }
});
