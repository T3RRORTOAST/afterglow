'use strict';
const { test, assert, app } = require('./h');
const { Media } = app('media');
const { startDemo } = app('demo');
test('demo: drei Lieder, zwei Covers, Pause, kein Cover beim dritten', () => {
    let t = 0; const timers = [];
    const md = new Media({ now: () => t });
    const covers = []; md.on('cover', (x) => covers.push(x));
    const d = startDemo(md, { now: () => t, setInterval: (fn, ms) => { timers.push(fn); return 1; }, clearInterval: () => {} });
    const titles = new Set(); let sawPause = false, sawNoCover = false;
    for (let i = 0; i < 160; i++) { t += 500; timers.forEach((fn) => fn()); md.tick(); const s = md.state();
        titles.add(s.title); if (s.paused) sawPause = true; if (s.title === 'Midnight Ferry' && t > 0 && s.coverId === null) sawNoCover = true; }
    d.stop();
    assert.ok(titles.size >= 3, [...titles].join('|'));
    assert.ok(covers.length >= 2 && covers[0].bytes.slice(1, 4).toString() === 'PNG');
    assert.ok(sawPause && sawNoCover);
    assert.ok(md.stats().rearIgnored >= 1);
});
test('demo: Quelle, Schnittstelle, Takt und stop', () => {
    let t = 0, cleared = null, every = null;
    const md = new Media({ now: () => t });
    const d = startDemo(md, { now: () => t, setInterval: (fn, ms) => { every = ms; return 42; }, clearInterval: (h) => { cleared = h; } });
    const s = md.state();
    assert.strictEqual(s.source, 'demo'); assert.strictEqual(s.iface, 'ok');
    assert.strictEqual(every, 500);
    assert.strictEqual(s.title, 'Nachtfahrt über München');
    assert.ok(s.elapsedMs >= 197000 && s.elapsedMs <= 198500, String(s.elapsedMs));
    d.stop();
    assert.strictEqual(cleared, 42);
});
test('demo: Cover kommt beim ersten Lied sofort, PNG 300x300', () => {
    let t = 0;
    const md = new Media({ now: () => t });
    const covers = []; md.on('cover', (x) => covers.push(x));
    const d = startDemo(md, { now: () => t, setInterval: () => 1, clearInterval: () => {} });
    assert.strictEqual(covers.length, 1);
    const b = covers[0].bytes;
    assert.strictEqual(b.readUInt32BE(16), 300); assert.strictEqual(b.readUInt32BE(20), 300);
    assert.ok(b.length > 16384 && md.stats().chunks > 1, "cover comes in several pieces");
    assert.strictEqual(md.state().coverId, covers[0].id);
    d.stop();
});
test('demo: Steuerung - next/prev springen zum Liedanfang, toggle hält die Uhr an', () => {
    let t = 0;
    const md = new Media({ now: () => t });
    const d = startDemo(md, { now: () => t, setInterval: () => 1, clearInterval: () => {} });
    const title = () => md.state().title;
    const t0 = title();
    d.next(); const t1 = title();
    assert.notStrictEqual(t1, t0);
    const start = md.state().elapsedMs;
    t += 3000; d.next(); d.prev();                      // back to the start of song 2
    assert.strictEqual(title(), t1); assert.strictEqual(md.state().elapsedMs, start);
    d.prev(); assert.strictEqual(title(), t0);
    d.prev(); assert.strictEqual(title(), 'Midnight Ferry', 'wraps round');
    // toggle: the clock stands while paused
    assert.strictEqual(d.toggle(), true); assert.ok(d.paused());
    const e = md.state().elapsedMs;
    t += 10000; d.next(); d.prev();                     // (a jump while paused stays paused)
    assert.ok(d.paused());
    assert.strictEqual(title(), 'Midnight Ferry');
    t += 5000; assert.strictEqual(d.toggle(), false);
    t += 3000; d.next(); d.prev();
    assert.ok(md.state().elapsedMs >= e, String(md.state().elapsedMs));
    d.stop();
});

test('demo: seek springt im Lied, die eingebaute Pause kommt trotzdem', () => {
    let t = 0, tick = null;
    const md = new Media({ now: () => t });
    let sent = null;                                    // the position the demo reports (media interpolates between reports)
    const onProgress = md.onProgress.bind(md);
    md.onProgress = (v) => { sent = v.elapsed; onProgress(v); };
    const d = startDemo(md, { now: () => t, setInterval: (fn) => { tick = fn; return 1; }, clearInterval: () => {} });
    const sec = () => sent;
    const run = (ms) => { for (let i = 0; i < ms / 500; i++) { t += 500; tick(); } };
    d.seek(30);
    assert.strictEqual(md.state().title, 'Nachtfahrt über München');
    assert.strictEqual(sec(), 30);
    run(5000); assert.strictEqual(sec(), 35, 'plays on from there');
    d.seek(9999); assert.ok(sec() <= 222, 'clamped to the song');
    // song 2: seeking before its pause, it still pauses there; past it, it plays on
    d.next();
    const pauseAt = 250 - 25 + 10;
    d.seek(pauseAt - 2);
    run(4000); assert.strictEqual(sec(), pauseAt, 'stands in its pause');
    d.seek(pauseAt + 2);
    run(3000); assert.strictEqual(sec(), pauseAt + 5, 'past the pause it plays');
    d.stop();
});
