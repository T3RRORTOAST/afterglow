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
