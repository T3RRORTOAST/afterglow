'use strict';
// The stutter meter (hitch.js) and the glow's own clock (glow.js clock).
const { test, assert, app } = require('./h');

const { Hitch, watchGc } = app('hitch.js');
const G = app('glow.js');

/** ticks every p ms on the renderer's clock; the page gets each `off` ms later and sends its frame `busy` ms after */
function run(m, list) {
    let r = 1000, n = 1;
    list.forEach((x) => {
        r += x.gap;
        const at = r + 5000 + (x.lag || 0);
        m.tick(n++, r, at);
        m.drawn(at + (x.busy || 1));
    });
}
const steady = (k, p) => Array.from({ length: k }, () => ({ gap: p }));

test('hitch: gleichmäßige Ticks sind kein Ruckler', () => {
    const m = new Hitch();
    m.active(true, 1000 / 60);
    run(m, steady(300, 17));
    assert.strictEqual(m.stats().hitches, 0);
    assert.ok(m.stats().ticks > 290);
});

test('hitch: Seite hält den Tick (spät angekommen) -> App; mit GC in der Zeit -> GC', () => {
    const m = new Hitch();
    m.active(true, 1000 / 60);
    // tick 101 arrives 80 ms late (the JS was busy), so tick 102 comes 97 ms after it
    run(m, steady(100, 17).concat([{ gap: 17, lag: 80 }, { gap: 97 }], steady(50, 17)));
    let s = m.stats();
    assert.strictEqual(s.hitches, 1);
    assert.strictEqual(s.app, 1);
    // again, with a 70 ms major collection in that span
    const m2 = new Hitch();
    m2.active(true, 1000 / 60);
    let r = 1000, n = 1;
    for (let i = 0; i < 100; i++) { r += 17; m2.tick(n++, r, r + 5000); m2.drawn(r + 5001); }
    r += 17; m2.gc(2, r + 5000, 70); m2.tick(n++, r, r + 5075); m2.drawn(r + 5076);
    r += 92; m2.tick(n++, r, r + 5000);
    s = m2.stats();
    assert.strictEqual(s.gc, 1, JSON.stringify(s));
    assert.strictEqual(s.gcMajor, 1);
    assert.ok(/GC 1/.test(m2.text(r + 5000)));
    assert.strictEqual(m2.rows(r + 5000).length, 3);
});

test('hitch: GC-Eintrag kommt erst nach dem späten Tick (Node 8) -> trotzdem GC', () => {
    const m = new Hitch();
    m.active(true, 1000 / 60);
    let r = 1000, n = 1;
    for (let i = 0; i < 100; i++) { r += 17; m.tick(n++, r, r + 5000); m.drawn(r + 5001); }
    // tick 101 is sent at r, the page is stopped 90 ms by a forced full GC, so it comes in late
    r += 17; const sent = r; m.tick(n++, r, r + 5090); m.drawn(r + 5091);
    r += 92; m.tick(n++, r, r + 5000); m.drawn(r + 5001);
    m.gc(2, sent + 5000, 88);                       // the observer hears of it only now (setImmediate)
    r += 17; m.tick(n++, r, r + 5000);
    const s = m.stats();
    assert.strictEqual(s.hitches, 1, JSON.stringify(s));
    assert.strictEqual(s.gc, 1, JSON.stringify(s));
    assert.strictEqual(s.app, 0);
});

test('hitch: Seite antwortet sofort, Tick kommt trotzdem spät -> Renderer', () => {
    const m = new Hitch();
    m.active(true, 1000 / 30);
    run(m, steady(60, 33).concat([{ gap: 150 }], steady(20, 33)));
    const s = m.stats();
    assert.strictEqual(s.hitches, 1);
    assert.strictEqual(s.renderer, 1);
    assert.strictEqual(Math.round(s.maxGap), 150);
    assert.ok(/Renderer 1/.test(m.text()));
});

test('hitch: ohne Glow (Bilder nur bei Änderung) wird nicht gemessen, ein Neustart des Renderers zählt nicht', () => {
    const m = new Hitch();
    m.active(false, 1000 / 60);
    run(m, [{ gap: 17 }, { gap: 500 }, { gap: 500 }]);
    assert.strictEqual(m.stats().ticks, 0);
    assert.ok(/keine Messung/.test(m.text()));
    m.active(true, 1000 / 60);
    m.tick(5, 100, 9000); m.tick(1, 50, 9017);      // new renderer: numbers and clock from the start
    m.tick(2, 67, 9034); m.tick(3, 30067, 39034);   // the page was away for 30 s (another screen)
    assert.strictEqual(m.stats().hitches, 0);
});

test('hitch: GC-Beobachter (perf_hooks) lässt sich anhängen', () => {
    const m = new Hitch();
    const obs = watchGc(m);
    assert.ok(obs, 'perf_hooks gc observer');
    obs.disconnect();
});

test('glow clock: Wanduhr, aber höchstens 50 ms je Bild - nach einem Hänger kein Sprung', () => {
    const c = G.clock();
    assert.strictEqual(c(1000), 0);
    assert.ok(Math.abs(c(1017) - 0.017) < 1e-9);
    const before = c(1033);
    const after = c(1433);                   // 400 ms nothing on screen
    assert.ok(Math.abs(after - before - G.MAX_STEP_MS / 1000) < 1e-9);
    assert.strictEqual(c(1433), after, 'same instant: same time');
    assert.strictEqual(c(1400), after, 'clock going back: holds');
});

test('hitch: GC-Einträge werden nach dem Lesen gelöscht (Node 8 behält sie sonst für immer)', () => {
    let cb = null, cleared = 0, opts = null;
    const ph = {
        PerformanceObserver: function (fn) { cb = fn; this.observe = (o) => { opts = o; }; },
        performance: { clearGC: () => { cleared++; } },
    };
    const seen = [];
    const obs = watchGc({ gc: (k, s, d) => seen.push([k, s, d]) }, ph);
    assert.ok(obs);
    assert.deepStrictEqual(opts.entryTypes, ['gc']);
    cb({ getEntries: () => [{ kind: 2, startTime: 10, duration: 50 }, { kind: 1, startTime: 70, duration: 2 }] });
    assert.deepStrictEqual(seen, [[2, 10, 50], [1, 70, 2]]);
    assert.strictEqual(cleared, 1);
    // a Node without clearGC (10 and later): nothing to clear, no error
    const ph2 = { PerformanceObserver: function (fn) { cb = fn; this.observe = () => {}; }, performance: {} };
    assert.ok(watchGc({ gc: () => {} }, ph2));
    cb({ getEntries: () => [{ kind: 1, startTime: 1, duration: 1 }] });
    // with the real perf_hooks of this Node: entries do not pile up in the timeline
    const real = require('perf_hooks');
    assert.ok(watchGc({ gc: () => {} }, real));
});
