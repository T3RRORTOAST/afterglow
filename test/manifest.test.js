'use strict';
const fs = require('fs');
const path = require('path');
const { test, assert, APP, ROOT } = require('./h');

const IFACE = 'de.bmw.infotainment.hmi.hmimediastate.HmiMediaState';
const CCU = 'de.bmw.infotainment.controlelements.FrontCCU';
const HMICTX = 'de.bmw.infotainment.hmi.hmicontext.HMIContext';

test('app.json: Kennung, Bildschirme, keine Kachel', () => {
    const spec = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
    assert.strictEqual(spec.id, 'afterglow');
    assert.strictEqual(spec.loggingId, 'OAB2');
    assert.strictEqual(spec.screens[0].name, 'PLAYER');
    assert.strictEqual(spec.screens[0].chrome, false);
    assert.ok(!spec.startWidget, 'the home-screen tile is gone (0.6.0)');
    assert.strictEqual(spec.startType, 'autostart');
});
test('app.json: HmiMediaState und Drehgeber unverändert, dazu die Probe-Interfaces; einzige Methoden: MediaPlayer-Tasten, Spulen und Stummschalten (Pause)', () => {
    const spec = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
    const { TARGETS } = require(path.join(APP, 'probe.js'));
    const { AM, AM_INSTANCE, AM_METHODS } = require(path.join(APP, 'players.js'));
    assert.deepStrictEqual(Object.keys(spec.signals), [IFACE, CCU].concat(TARGETS.map((t) => t.iface), [AM, HMICTX, 'de.bmw.infotainment.vehicle.Vehicle', 'com.harman.infotainment.systemfunctions.tasu.tasu.InternalTasu', 'de.bmw.infrastructure.VehicleCondition']));
    // the car's day or night (night.js): read only
    assert.deepStrictEqual(spec.signals['de.bmw.infotainment.vehicle.Vehicle'], { _optional: spec.signals['de.bmw.infotainment.vehicle.Vehicle']._optional, statusDayNightChangeOver: 'rs' });
    // the HMI's display language (lang.js): read only
    assert.deepStrictEqual(Object.keys(spec.signals[HMICTX]).sort(), ['_instances', '_optional', 'currentDisplayLanguage']);
    assert.strictEqual(spec.signals[HMICTX].currentDisplayLanguage, 'rs');
    // what main.js reads, exactly as before
    assert.deepStrictEqual(Object.keys(spec.signals[CCU]).sort(), ['_optional', 'statusRotaryEncoderState']);
    assert.strictEqual(spec.signals[CCU].statusRotaryEncoderState, 'rs');
    const s = spec.signals[IFACE];
    assert.deepStrictEqual(Object.keys(s).sort(), ['_instances', '_optional', 'coverArt', 'playerMetadata', 'trackProgress']);
    assert.strictEqual(s._instances, 'HMI_CID');
    ['coverArt', 'playerMetadata', 'trackProgress'].forEach((k) => assert.strictEqual(s[k], 'rs'));
    // the probe's interfaces: what probe.js subscribes, nothing more
    TARGETS.forEach((t) => {
        const e = spec.signals[t.iface];
        const inst = t.instances === '*' ? '*' : t.instances.length === 1 ? t.instances[0] : t.instances;
        assert.deepStrictEqual(e._instances, inst, t.iface);
        const fields = {};
        Object.keys(e).filter((k) => k.charAt(0) !== '_').forEach((k) => { fields[k] = e[k]; });
        assert.deepStrictEqual(fields, t.fields, t.iface);
    });
    // the only methods: MediaPlayer's buttons and seek, the audio manager's mute (pause, players.js); no setter anywhere
    const { MP, METHODS } = require(path.join(APP, 'players.js'));
    const TASU = 'com.harman.infotainment.systemfunctions.tasu.tasu.InternalTasu';
    assert.deepStrictEqual(Object.keys(spec.signals[TASU]).sort(), ['_broadcasts', '_instances', '_methods', '_optional']);
    assert.deepStrictEqual(spec.signals['de.bmw.infrastructure.VehicleCondition'], { _optional: spec.signals['de.bmw.infrastructure.VehicleCondition']._optional, VehicleCondition: 's' });
    assert.deepStrictEqual(spec.signals[MP]._methods, METHODS);
    assert.deepStrictEqual(METHODS, ['sendButtonEvent', 'setTime']);
    assert.deepStrictEqual(spec.signals[AM], Object.assign({ _optional: spec.signals[AM]._optional }, { _instances: AM_INSTANCE, _methods: AM_METHODS }));
    assert.deepStrictEqual(AM_METHODS, ['setSinkMuteState']);
    // every interface: an object (never "*", which would grant every method and setter), optional, no setter
    Object.keys(spec.signals).forEach((i) => {
        const e = spec.signals[i];
        assert.ok(e && typeof e === 'object' && !Array.isArray(e), i + ': must be an object, not "*"');
        assert.ok(typeof e._optional === 'string' && e._optional.length > 0, i + ': _optional (a unit without it still runs the app)');
        Object.keys(e).forEach((k) => {
            // the one exception: the ambient light (ambient_bdc.js, off by default) talks UDS to the BDC through TASU
            if (i === TASU && (k === '_methods' || k === '_broadcasts')) {
                assert.deepStrictEqual(e[k], k === '_methods' ? ['sendTasuRequest'] : ['sendTasuResponse']); return;
            }
            assert.ok(k !== '_broadcasts', i + ': ' + k + ' not allowed');
            if (k === '_methods') { assert.ok(i === MP || i === AM, i + ': methods only on MediaPlayer, the audio manager and TASU'); return; }
            if (k.charAt(0) === '_') { assert.ok(['_optional', '_instances'].indexOf(k) >= 0, i + ': unknown ' + k); return; }
            assert.ok(/^(r|s|rs)$/.test(e[k]), i + '.' + k + ': ' + e[k] + ' (only r / s)');
        });
    });
});
test('CarPlay und MediaPlayer nur in players.js, probe.js (Diagnose), media.js (Name der Quelle), main.js (verbindet), report.js (Diagnose) und app.json', () => {
    const hits = [];
    const walk = (dir) => fs.readdirSync(dir).forEach((f) => {
        const p = path.join(dir, f);
        if (fs.statSync(p).isDirectory()) { if (f !== 'vendor') walk(p); return; }
        if (!/\.(js|json)$/.test(f)) return;
        const src = fs.readFileSync(p, 'utf8');
        if (/CarPlay|MediaPlayer/.test(src)) hits.push(path.relative(APP, p));
    });
    walk(APP);
    assert.deepStrictEqual(hits.sort(), ['app.json', 'main.js', 'media.js', 'players.js', 'probe.js', 'report.js']);
});
test('probe.js: nur watch(), kein Methodenaufruf, kein Schreiben', () => {
    const src = fs.readFileSync(path.join(APP, 'probe.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    ['callMethod', 'setValue', 'getValue', 'subscribe(', 'buildProxy', 'loadConfig', 'signals.set', 'signals.call', 'signals.proxy', 'signals.on', 'writeFile', 'appendFile', 'unlink', 'child_process']
        .forEach((w) => assert.ok(src.indexOf(w) < 0, 'probe.js uses ' + w));
});
test('mgu-repo.json: Renderer und Controller-Gate', () => {
    const repo = JSON.parse(fs.readFileSync(path.join(ROOT, 'mgu-repo.json'), 'utf8'));
    const prebuilt = JSON.parse(fs.readFileSync(path.join(ROOT, 'kit', 'renderd', 'prebuilt', 'component.json'), 'utf8'));
    assert.strictEqual(repo.apps.requires['idrive7-renderd'], prebuilt.version);
    assert.strictEqual(repo.apps.requires['mgu-inputgate'], '1.0.0');
});
test('app.json: Ansicht - Vollbild als Standard, mit Statusleiste wählbar, vor dem Design, deutsch', () => {
    const spec = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
    const i = spec.settings.findIndex((s) => s.key === 'view'), s = spec.settings[i];
    assert.ok(s, 'setting "view"');
    assert.strictEqual(s.type, 'choice');
    assert.strictEqual(s.default, 'full');
    assert.strictEqual(s.section, 'Display');
    assert.deepStrictEqual(s.options.map((o) => o[0]), ['full', 'oem']);
    assert.ok(i < spec.settings.findIndex((x) => x.key === 'design'), 'before the design');
    const lang = require(path.join(APP, 'lang.js'));
    [s.label].concat(s.options.map((o) => o[1])).forEach((w) => assert.ok(lang.DE[w], 'German for ' + w));
    assert.strictEqual(spec.version, '0.10.0');
    assert.ok(fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8').indexOf('version-0.10.0-') >= 0, 'README badge');
});
