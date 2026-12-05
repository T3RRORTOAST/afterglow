'use strict';
// Creates test/fixtures/{cover.png, cover.jpg, broken.bin}. Run once: node test/make_fixtures.js (needs macOS sips for the JPEG).
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { Canvas } = require('../kit/runtime/canvas');
const dir = path.join(__dirname, 'fixtures');
fs.mkdirSync(dir, { recursive: true });
const c = new Canvas(300, 300);
c.gradientRect(0, 0, 300, 300, [[0, '#3a0ca3'], [0.6, '#f72585'], [1, '#ff9e00']]);
c.circle(90, 105, 54, '#ffb347');
c.circle(210, 210, 80, [255, 46, 136, 200]);
c.circle(60, 270, 70, [45, 123, 255, 190]);
fs.writeFileSync(path.join(dir, 'cover.png'), c.png());
execFileSync('sips', ['-s', 'format', 'jpeg', path.join(dir, 'cover.png'), '--out', path.join(dir, 'cover.jpg')], { stdio: 'ignore' });
fs.writeFileSync(path.join(dir, 'broken.bin'), fs.readFileSync(path.join(dir, 'cover.jpg')).slice(0, 2000));
console.log(fs.readdirSync(dir).map((f) => f + ' ' + fs.statSync(path.join(dir, f)).size).join('\n'));
