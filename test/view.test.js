// view.test.js
'use strict';
const { test, assert, app, kit } = require('./h');
const view = app('view');
const { Recorder } = kit('record');

/** a recorder that also notes each call: [name, ...args] */
function spy(w, h) {
    const r = new Recorder(w || 1920, h || 80), ops = [];
    ['fillRect', 'clip', 'clear', 'noclip', 'text', 'alpha', 'arc', 'line', 'strokeRoundRect'].forEach((m) => {
        const f = r[m].bind(r);
        r[m] = function () { ops.push([m].concat(Array.prototype.slice.call(arguments))); return f.apply(null, arguments); };
    });
    r.ops = ops;
    return r;
}

test('view: Vollbild als Rückfall, Inhalt unter der Kopfzeile', () => {
    assert.strictEqual(view.mode('oem'), 'oem');
    ['full', undefined, null, '', 'OEM', 'standard'].forEach((v) => assert.strictEqual(view.mode(v), 'full', String(v)));
    assert.deepStrictEqual(view.rect('full', 1920, 720), { x: 0, y: 0, w: 1920, h: 720 });
    assert.deepStrictEqual(view.rect('oem', 1920, 720), { x: 0, y: 80, w: 1920, h: 640 });
    assert.deepStrictEqual(view.rect('nonsense', 1920, 720), { x: 0, y: 0, w: 1920, h: 720 });
});

test('view: Kopfzeile schwarz, Statusecke zuerst durchsichtig, Zahnrad rechts der HMI-Spalte', () => {
    const r = spy();
    const G = view.drawHeader(r, 1920, {});
    // the corner first (the software path ignores clip: a clear later would wipe the whole header)
    assert.deepStrictEqual(r.ops[0], ['clip', view.STATUS_X, 0, 1920 - view.STATUS_X, view.STATUS_H]);
    assert.deepStrictEqual(r.ops[1], ['clear', 0]);
    assert.deepStrictEqual(r.ops[2], ['noclip']);
    // nothing drawn into the corner after that
    r.ops.filter((o) => o[0] === 'fillRect').forEach((o) => {
        const x = o[1], y = o[2], w = o[3];
        assert.ok(x + w <= view.STATUS_X || y >= view.STATUS_H, 'fill over the status corner: ' + JSON.stringify(o));
    });
    assert.ok(r.ops.some((o) => o[0] === 'fillRect' && o[1] === 0 && o[2] === 0 && o[4] === view.HEAD_H), 'the black strip');
    const title = r.ops.find((o) => o[0] === 'text');
    assert.strictEqual(title[1], 'Afterglow');
    assert.ok(title[2] >= view.TOUCH_X, 'the title right of the HMI column');
    assert.ok(G.gear.x >= view.TOUCH_X, 'a tap at x < 84 always goes to the HMI');
    assert.ok(G.gear.x > title[2], 'the gear right of the title');
    assert.ok(G.gear.x + G.gear.w <= view.STATUS_X, 'the gear left of the status icons');
    assert.strictEqual(G.gear.y, 0); assert.strictEqual(G.gear.h, view.HEAD_H);
    assert.ok(G.gear.w >= 88, 'a finger finds it');
    assert.ok(!r.ops.some((o) => o[0] === 'strokeRoundRect'), 'no tour mark');
});

test('view: Ruhemodus blendet Titel und Zahnrad aus, der Streifen bleibt; nachts gedimmt; Marke für die Tour', () => {
    const r = spy();
    const G = view.drawHeader(r, 1920, { fade: 1 });
    const ti = r.ops.findIndex((o) => o[0] === 'text');
    const before = r.ops.slice(0, ti);
    assert.strictEqual(before.filter((o) => o[0] === 'alpha').pop()[1], 0, 'title and gear at alpha 0');
    assert.ok(before.some((o) => o[0] === 'fillRect' && o[2] === 0), 'the strip drawn before, at full alpha');
    assert.ok(G.gear, 'the gear still takes a tap (the first one wakes the page)');
    const n = spy();
    view.drawHeader(n, 1920, { ink: 0.7 });
    assert.ok(n.ops.some((o) => o[0] === 'alpha' && o[1] === 0.7), 'night: the words dimmer');
    const m = spy();
    view.drawHeader(m, 1920, { mark: true });
    assert.ok(m.ops.some((o) => o[0] === 'strokeRoundRect'), 'the quick tour: a ring round the gear');
});
