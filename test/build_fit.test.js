'use strict';
// kit/tools/build.py fit_to_unit: on the head unit (the Store builds there) it takes out of the SOME/IP manifest
// what the unit's catalog lacks, so a missing optional interface or field never makes BMW's installer refuse the
// whole app. Runs build.py's own functions with python3 against made-up catalogs (skipped without python3).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { test, assert, ROOT } = require('./h');

const HMS = 'de.bmw.infotainment.hmi.hmimediastate.HmiMediaState';
const CCU = 'de.bmw.infotainment.controlelements.FrontCCU';
const MP = 'de.bmw.infotainment.entertainment.mediaplayer.MediaPlayer';
const CPM = 'de.bmw.infotainment.a4a.carplay.CarPlayManager';
const TASU = 'com.harman.infotainment.systemfunctions.tasu.tasu.InternalTasu';
const VCOND = 'de.bmw.infrastructure.VehicleCondition';
const AM = 'org.genivi.am.commandinterface.CommandControl';
const OURS = [HMS, CCU, MP, CPM, AM];

const PY = [
    'import json, sys',
    'sys.path.insert(0, sys.argv[1])',
    'import build',
    'spec = json.load(open(sys.argv[2], encoding="utf-8"))',
    'm = build.manifest_for(json.loads(json.dumps(spec)))',
    'missing = build.fit_to_unit(m, spec, sys.argv[3])',
    'print(json.dumps({"proxies": {k: m["proxies"].get(k) for k in json.loads(sys.argv[4])}, "missing": missing}))',
].join('\n');

let python = null;
try { execFileSync('python3', ['--version'], { stdio: 'ignore' }); python = 'python3'; } catch (e) { python = null; }

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'np-fit-'));
function fit(catalog) {
    const cat = path.join(TMP, 'cat' + Math.random().toString(36).slice(2) + '.json');
    if (catalog) fs.writeFileSync(cat, JSON.stringify(catalog));
    const out = execFileSync(python, ['-c', PY, path.join(ROOT, 'kit', 'tools'), path.join(ROOT, 'apps', 'afterglow', 'app.json'), cat, JSON.stringify(OURS)],
        { cwd: TMP, encoding: 'utf8' });
    return JSON.parse(out.trim().split('\n').pop());
}
const rs = { getter: { id: 1 }, notifier: {} };
function readOnly(p) {
    OURS.forEach((i) => {
        const e = p[i];
        if (!e) return;
        assert.ok(e && typeof e === 'object', i + ' is an object');
        assert.ok(!e.broadcasts || (i === TASU && String(e.broadcasts) === 'sendTasuResponse'), i + ': no broadcasts');
        // methods: only MediaPlayer's buttons and seek, the audio manager's mute (pause; players.js), TASU (ambient light)
        const allowed = i === MP ? ['sendButtonEvent', 'setTime'] : i === AM ? ['setSinkMuteState'] : i === TASU ? ['sendTasuRequest'] : [];
        if (e.methods) { assert.ok(allowed.length, i + ': no methods'); e.methods.forEach((m) => assert.ok(allowed.indexOf(m) >= 0, i + ': ' + m)); }
        Object.keys(e.attributes || {}).forEach((k) => assert.ok(/^[rs]+$/.test(e.attributes[k]), i + '.' + k));
    });
}

test('build: ohne Katalog (PC) bleibt das Manifest wie erklärt, ohne Setter, Methoden nur für MediaPlayer', () => {
    if (!python) return;
    const r = fit(null);
    assert.deepStrictEqual(r.missing, {});
    assert.deepStrictEqual(r.proxies[MP], { instances: '*', attributes: { currentItemMetadata: 'rs', currentItemTime: 'rs', playerState: 'rs', currentItemId: 's', playbackSpeed: 's' },
        methods: ['sendButtonEvent', 'setTime'] });
    assert.deepStrictEqual(r.proxies[CPM], { instances: 'CarPlayManagerInst1', attributes: { projectedGuidanceActive: 'rs', projectedGuidanceMetadataAvailable: 'rs' } });
    assert.deepStrictEqual(r.proxies[HMS], { instances: 'HMI_CID', attributes: { playerMetadata: 'rs', trackProgress: 'rs', coverArt: 'rs' } });
    assert.deepStrictEqual(r.proxies[AM], { instances: '1', methods: ['setSinkMuteState'] });
    readOnly(r.proxies);
});

test('build: Einheit ohne MediaPlayer und CarPlayManager - beide fallen weg, der Rest bleibt', () => {
    if (!python) return;
    const r = fit({
        interfaces: { [HMS]: { fields: { playerMetadata: rs, trackProgress: rs, coverArt: rs } }, [CCU]: { fields: { statusRotaryEncoderState: rs } } },
        instanceIDs: { [HMS]: { HMI_CID: 1 }, [CCU]: { 1: 1 } },
    });
    assert.strictEqual(r.proxies[MP], null);
    assert.strictEqual(r.proxies[CPM], null);
    assert.strictEqual(r.proxies[AM], null);
    assert.deepStrictEqual(r.proxies[HMS], { instances: 'HMI_CID', attributes: { playerMetadata: 'rs', trackProgress: 'rs', coverArt: 'rs' } });
    assert.deepStrictEqual(Object.keys(r.missing).sort(), [AM, CPM, MP, TASU, VCOND, 'de.bmw.infotainment.hmi.hmicontext.HMIContext', 'de.bmw.infotainment.vehicle.Vehicle'].sort());
    readOnly(r.proxies);
});

test('build: fehlende Felder, Getter, Notifier und Instanzen werden einzeln entfernt', () => {
    if (!python) return;
    const r = fit({
        interfaces: {
            [HMS]: { fields: { playerMetadata: rs, trackProgress: { getter: { id: 0 }, notifier: {} } } },      // no coverArt, a getter id 0
            [CCU]: { fields: { statusRotaryEncoderState: rs } },
            [MP]: { fields: { currentItemMetadata: rs, currentItemTime: { getter: { id: 4 } }, playerState: rs, currentItemId: rs } },   // no playbackSpeed
            [CPM]: { fields: { projectedGuidanceActive: rs, projectedGuidanceMetadataAvailable: rs } },
        },
        instanceIDs: { [HMS]: { HMI_CID: 1 }, [CCU]: { 1: 1 }, [MP]: { ExternalDeviceBtA: 2 }, [CPM]: { OtherInst: 1 } },
    });
    assert.deepStrictEqual(r.proxies[HMS].attributes, { playerMetadata: 'rs', trackProgress: 's' });
    assert.deepStrictEqual(r.proxies[MP], { instances: '*', attributes: { currentItemMetadata: 'rs', currentItemTime: 'r', playerState: 'rs', currentItemId: 's' } });
    assert.strictEqual(r.proxies[CPM], null, 'its only instance is not on this unit');
    assert.ok(Object.keys(r.missing).some((k) => k.indexOf(MP + ': ') === 0 && /currentItemTime \(s\)/.test(k) && /playbackSpeed/.test(k)), JSON.stringify(r.missing));
    assert.ok(Object.keys(r.missing).some((k) => k === CPM + ': instance CarPlayManagerInst1'));
    assert.ok(Object.keys(r.missing).some((k) => k.indexOf(HMS + ': ') === 0 && /trackProgress \(r\)/.test(k) && /coverArt/.test(k)));
    readOnly(r.proxies);
});
