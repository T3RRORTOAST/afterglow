'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, assert, app } = require('./h');
const { hmiJob, FILE } = app('hmijob');

function fakeHs(rep) {
    const calls = [];
    return { calls, DEFAULTS: { hmi: '/nope' }, key: (st) => st.size + ':' + Math.round(st.mtimeMs),
        scan: (o) => { calls.push(o); return Promise.resolve(rep); }, rows: () => [['Kacheln', '2 mit Bild']] };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('hmijob: ohne HmiMain3D kein Scan', async () => {
    const hs = fakeHs({ ok: true });
    const job = hmiJob({ hs, hmi: '/gibt/es/nicht', dir: null });
    assert.deepStrictEqual(job.rows(), [['Scan', 'wartet (startet 60 s nach App-Start)']]);
    await job.run();
    assert.strictEqual(job.state, 'kein HmiMain3D'); assert.strictEqual(hs.calls.length, 0);
});

test('hmijob: scannt einmal, legt ab, nächster Start aus Speicher; neue HMI-Datei scannt wieder', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'np-hmi-'));
    const bin = path.join(dir, 'HmiMain3D'); fs.writeFileSync(bin, 'x');
    const hs = fakeHs({ v: 1, ok: true, error: null });
    const a = hmiJob({ hs, hmi: bin, dir });
    await a.run();
    assert.strictEqual(a.state, 'fertig'); assert.strictEqual(hs.calls.length, 1);
    assert.deepStrictEqual(a.rows(), [['Scan', 'fertig'], ['Kacheln', '2 mit Bild']]);
    await wait(50);
    assert.ok(fs.existsSync(path.join(dir, FILE)));
    const b = hmiJob({ hs, hmi: bin, dir });
    await b.run();
    assert.strictEqual(b.state, 'aus Speicher'); assert.strictEqual(hs.calls.length, 1); assert.ok(b.report.ok);
    fs.writeFileSync(bin, 'xy');
    const c = hmiJob({ hs, hmi: bin, dir });
    await c.run();
    assert.strictEqual(c.state, 'fertig'); assert.strictEqual(hs.calls.length, 2);
});

test('hmijob: Zeitüberschreitung wird nicht abgelegt', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'np-hmi-'));
    const bin = path.join(dir, 'HmiMain3D'); fs.writeFileSync(bin, 'x');
    const job = hmiJob({ hs: fakeHs({ v: 1, ok: false, error: { code: 'TIMEOUT', where: 'ids' } }), hmi: bin, dir });
    await job.run();
    await wait(50);
    assert.strictEqual(job.state, 'Fehler'); assert.ok(!fs.existsSync(path.join(dir, FILE)));
});
