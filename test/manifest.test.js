'use strict';
const fs = require('fs');
const path = require('path');
const { test, assert, APP, ROOT } = require('./h');

const IFACE = 'de.bmw.infotainment.hmi.hmimediastate.HmiMediaState';
const CCU = 'de.bmw.infotainment.controlelements.FrontCCU';

test('app.json: Kennung, Bildschirme, Kachel', () => {
    const spec = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
    assert.strictEqual(spec.id, 'gs_nowplaying');
    assert.strictEqual(spec.loggingId, 'OAB2');
    assert.strictEqual(spec.screens[0].name, 'PLAYER');
    assert.strictEqual(spec.screens[0].chrome, false);
    assert.strictEqual(spec.startWidget.layout, 'LT_Table_OnlineApps_DriveRecorderWidget');
    assert.strictEqual(spec.startWidget.image, 'BackgroundImage1');
});
test('app.json: nur HmiMediaState und Drehgeber, nur lesend', () => {
    const spec = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
    assert.deepStrictEqual(Object.keys(spec.signals), [IFACE, CCU]);
    assert.deepStrictEqual(Object.keys(spec.signals[CCU]).sort(), ['_optional', 'statusRotaryEncoderState']);
    assert.strictEqual(spec.signals[CCU].statusRotaryEncoderState, 'rs');
    const s = spec.signals[IFACE];
    assert.deepStrictEqual(Object.keys(s).sort(), ['_instances', '_optional', 'coverArt', 'playerMetadata', 'trackProgress']);
    assert.strictEqual(s._instances, 'HMI_CID');
    ['coverArt', 'playerMetadata', 'trackProgress'].forEach((k) => assert.strictEqual(s[k], 'rs'));
});
test('kein CarPlay, kein MediaPlayer im App-Code', () => {
    const hits = [];
    const walk = (dir) => fs.readdirSync(dir).forEach((f) => {
        const p = path.join(dir, f);
        if (fs.statSync(p).isDirectory()) { if (f !== 'vendor') walk(p); return; }
        if (!/\.(js|json)$/.test(f)) return;
        const src = fs.readFileSync(p, 'utf8');
        if (/CarPlay|MediaPlayer/.test(src)) hits.push(path.relative(APP, p));
    });
    walk(APP);
    assert.deepStrictEqual(hits, []);
});
test('mgu-repo.json: Renderer und Controller-Gate', () => {
    const repo = JSON.parse(fs.readFileSync(path.join(ROOT, 'mgu-repo.json'), 'utf8'));
    const prebuilt = JSON.parse(fs.readFileSync(path.join(ROOT, 'kit', 'renderd', 'prebuilt', 'component.json'), 'utf8'));
    assert.strictEqual(repo.apps.requires['idrive7-renderd'], prebuilt.version);
    assert.strictEqual(repo.apps.requires['mgu-inputgate'], '1.0.0');
});
