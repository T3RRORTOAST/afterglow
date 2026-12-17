'use strict';
// node tools/ambient_preview.js  ->  preview/ambient.html (local, gitignored): sample covers, the colours the
// ambient light would get for each zone setting, and the order and timing of the writes at a song change
// (simulated BDC with the G23's 12 modules, 200 ms a write). Nothing goes to the car.
const fs = require('fs');
const path = require('path');
require('../test/h');                                     // (the app's ./kit/... from kit/runtime)
const APP = path.join(__dirname, '..', 'apps', 'afterglow');
const { Canvas } = require(path.join(__dirname, '..', 'kit', 'runtime', 'canvas'));
const glow = require(path.join(APP, 'glow'));
const AC = require(path.join(APP, 'ambient_color'));
const B = require(path.join(APP, 'ambient_bdc'));
const { createSimBdc } = require(path.join(APP, 'ambient_sim'));

const PX = 240;
const COVERS = [
    ['Neon (Demo 1)', [[0, '#2b0f3a'], [0.55, '#e0457b'], [1, '#ff9a3c']], [[74, 80, 45, '#ffc06b'], [171, 165, 67, [255, 70, 140, 200]]]],
    ['Blaue Stunde (Demo 2)', [[0, '#06143a'], [0.5, '#1f5fbf'], [1, '#2ed3c6']], [[168, 74, 48, '#7ff0e6'], [69, 157, 72, [40, 120, 255, 200]]]],
    ['Dunkles Navy', [[0, '#05070f'], [1, '#101a3a']], [[120, 120, 50, '#1b2a5c']]],
    ['Schwarz-Weiß', [[0, '#050505'], [1, '#202020']], [[120, 110, 70, '#f2f2f2'], [60, 190, 30, '#9a9a9a']]],
    ['Nur Rot', [[0, '#3a0508'], [1, '#c8141e']], [[150, 90, 40, '#e8323c']]],
    ['Braun / Gold', [[0, '#2a1608'], [1, '#6b3b14']], [[90, 150, 60, '#d79a2b']]],
    ['Grün + Weiß', [[0, '#0b2a12'], [1, '#1f8a3a']], [[160, 70, 50, '#f4f4f0']]],
    ['Pastell', [[0, '#e9d6e2'], [1, '#c9d9ef']], [[120, 120, 60, '#f2b8c6']]],
];

function cover(stops, circles) {
    const c = new Canvas(PX, PX);
    c.gradientRect(0, 0, PX, PX, stops);
    circles.forEach((k) => c.circle(k[0], k[1], k[2], k[3]));
    return c;
}
const css = (c) => (c ? 'rgb(' + c.join(',') + ')' : 'transparent');
const hex = (c) => (c ? '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase() : 'Werkfarbe');

async function waveTiming() {
    // two colours -> two others: which module turns when (simulated, 200 ms a write)
    const sim = createSimBdc({ writeMs: 200 });
    const w = B.createWriter({ diag: sim, gapMs: 10 });
    w.show({ upper: [254, 40, 120], lower: [254, 254, 254] }, { ms: 0 });
    while (!sim.modules().every((m) => m.on)) await new Promise((r) => setTimeout(r, 20));
    await new Promise((r) => setTimeout(r, 300));
    const n0 = sim.log.length, t0 = Date.now();
    w.show({ upper: [40, 140, 254], lower: [0, 220, 200] }, { ms: 0 });
    while (sim.log.length - n0 < 12) await new Promise((r) => setTimeout(r, 20));
    w.stop();
    return sim.log.slice(n0).map((x) => ({ ms: x.at - t0, name: B.nameOf(x.loc), zone: B.zoneOf(x.loc), rgb: x.rgb }));
}

(async () => {
    let rows = '';
    COVERS.forEach(([name, stops, circles]) => {
        const c = cover(stops, circles);
        const img = { w: PX, h: PX, data: c.d };
        const pal = glow.palette(img);
        const src = 'data:image/png;base64,' + c.png().toString('base64');
        const cell = (p) => '<td><div class="car"><div class="line" style="background:' + css(p.upper) + '"></div>'
            + '<div class="foot" style="background:' + css(p.lower) + '"></div></div><small>' + hex(p.upper) + ' / ' + hex(p.lower) + '</small></td>';
        rows += '<tr><td><img src="' + src + '"><br><b>' + name + '</b><br>' + pal.map((x) => '<span class="sw" style="background:' + css(x) + '"></span>').join('')
            + '</td>' + cell(AC.pick(pal, { zones: 'two' })) + cell(AC.pick(pal, { zones: 'accent' })) + cell(AC.pick(pal, { zones: 'one' }))
            + cell(AC.pick(pal, { zones: 'two', grey: 'car' })) + '</tr>';
    });
    const wave = await waveTiming();
    const waveRows = wave.map((x) => '<tr><td>' + x.ms + ' ms</td><td>' + x.name + '</td><td>' + (x.zone === 'upper' ? 'Linie' : 'unten') + '</td><td><span class="sw" style="background:' + css(x.rgb) + '"></span></td></tr>').join('');
    const html = '<!DOCTYPE html><meta charset="utf-8"><title>Afterglow · Ambientelicht nach Cover</title><style>'
        + 'body{background:#0b0c10;color:#eceef2;font:15px -apple-system,Helvetica,sans-serif;margin:32px}h1{font-weight:600}td{padding:10px;vertical-align:top;text-align:center}'
        + 'img{width:120px;height:120px;border-radius:6px}.sw{display:inline-block;width:22px;height:22px;border-radius:4px;margin:3px}'
        + '.car{width:150px;height:96px;background:#16181e;border-radius:10px;position:relative;margin:auto}'
        + '.line{position:absolute;left:12px;right:12px;top:22px;height:5px;border-radius:3px;box-shadow:0 0 14px 3px currentColor}'
        + '.foot{position:absolute;left:24px;right:24px;bottom:12px;height:20px;border-radius:50%;filter:blur(7px);opacity:.9}'
        + 'small{color:#8a8f99}th{color:#8a8f99;font-weight:500}</style>'
        + '<h1>Ambientelicht nach Cover</h1><p>Strich oben = Linien (Armatur, Türen), Schein unten = Fußraum, Türtaschen, Ablagen. Kleine Felder = die Coverfarben aus <code>glow.palette</code>.</p>'
        + '<table><tr><th>Cover</th><th>Zwei Farben</th><th>Linien Cover, unten Weiß</th><th>Eine Farbe</th><th>S/W: Werkfarbe</th></tr>' + rows + '</table>'
        + '<h2>Wechsel „Schnell“ bei zwei Farben (simuliert, 200 ms je Schreibvorgang)</h2><table>' + waveRows + '</table>';
    const out = path.join(__dirname, '..', 'preview', 'ambient.html');
    fs.writeFileSync(out, html);
    console.log(out);
})();
