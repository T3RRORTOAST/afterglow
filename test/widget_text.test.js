'use strict';
const { test, assert, kit } = require('./h');
const { WidgetText, SLOTS, slotId, ascii, fold } = kit('widget-text');

/** a widget component: setValue and its string bundle recorded */
function comp(opts) {
    const o = opts || {}, values = [], strings = {};
    const c = {
        values, strings,
        setValue: (row, cell, v, type) => { values.push([row, cell, v, type]); return Promise.resolve(); },
    };
    if (!o.noBundle) c.getStringBundle = () => ({ setStrings: (s) => (o.fail ? Promise.reject(new Error('nope')) : (Object.assign(strings, s), Promise.resolve())) });
    return c;
}
const logs = () => { const l = []; return { l, log: { info: (m) => l.push(m), warn: (m) => l.push(m) } }; };

test('widget-text: ohne Schalter nur ASCII wie bisher', async () => {
    const c = comp(), wt = new WidgetText({});
    await wt.set(c, 2, 'Title', 'Für 20°');
    assert.deepStrictEqual(c.values, [[2, 'Title', 'Fr 20', 'Text']]);
});

test('widget-text: Umlaute als StringId je Kachel und Zelle, ASCII als Text', async () => {
    const c = comp(), L = logs(), wt = new WidgetText({ unicode: true, log: L.log });
    await wt.set(c, 2, 'Title', 'RÜFÜS DU SOL');
    await wt.set(c, 2, 'TextRecordings', 'Hans Zimmer');
    await wt.set(c, 2, 'Title', 'Über');                    // the same cell: the same slot, new text
    await wt.set(c, 3, 'Title', 'Ä');
    assert.deepStrictEqual(c.values, [
        [2, 'Title', 'SID_W_DYN_0000', 'StringId'],
        [2, 'TextRecordings', 'Hans Zimmer', 'Text'],
        [2, 'Title', 'SID_W_DYN_0000', 'StringId'],
        [3, 'Title', 'SID_W_DYN_0001', 'StringId'],
    ]);
    assert.deepStrictEqual(c.strings, { SID_W_DYN_0000: 'Über', SID_W_DYN_0001: 'Ä' });
    assert.strictEqual(wt.state, 'StringId');
    assert.deepStrictEqual(L.l, ['widget text: Unicode ueber StringId']);
});

test('widget-text: kein StringBundle, Fehler oder keine Stelle frei -> ae statt ä', async () => {
    let c = comp({ noBundle: true }), wt = new WidgetText({ unicode: true });
    await wt.set(c, 1, 'Title', 'RÜFÜS – Déjà vu');
    assert.deepStrictEqual(c.values, [[1, 'Title', 'RUeFUeS - Deja vu', 'Text']]);
    assert.strictEqual(wt.state, 'ASCII');
    c = comp({ fail: true }); wt = new WidgetText({ unicode: true });
    await wt.set(c, 1, 'Title', 'Ö');
    assert.deepStrictEqual(c.values, [[1, 'Title', 'Oe', 'Text']]);
    c = comp(); wt = new WidgetText({ unicode: true });
    for (let i = 0; i < SLOTS; i++) await wt.set(c, i, 'Title', 'ä');
    await wt.set(c, 999, 'Title', 'ä');
    assert.deepStrictEqual(c.values.pop(), [999, 'Title', 'ae', 'Text']);
    assert.strictEqual(slotId(SLOTS - 1), 'SID_W_DYN_0047');
    assert.strictEqual(ascii('a°b é'), 'ab ');
    assert.strictEqual(fold('Ä „x“…'), 'Ae "x"...');
});

test('build.py: Kachel mit "unicodeText" bekommt die leeren Stellen', () => {
    const fs = require('fs'), path = require('path');
    const src = fs.readFileSync(path.join(__dirname, '..', 'kit', 'tools', 'build.py'), 'utf8');
    assert.ok(/WIDGET_TEXT_SLOTS = 48/.test(src) && /'SID_W_DYN_%04d' % n/.test(src), 'slots in build.py');
    assert.strictEqual(SLOTS, 48);
});
