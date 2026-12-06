'use strict';
/*
 * Afterglow (gs_nowplaying) app icon, drawn at 4x with the kit's canvas, then scaled down (ffmpeg lanczos) to 140 x 140.
 *   node tools/make_np_icon.js . big.png && ffmpeg -i big.png -vf scale=140:140:flags=lanczos apps/gs_nowplaying/icon.png
 * Family of gs_ambient's icon: a dark round glass face with a glowing colour ring; here the ring is the
 * song's progress in cover colours (the glow), inside a small album cover with level bars.
 */
const fs = require('fs'), path = require('path');
const [ROOT, OUT, VARIANT] = process.argv.slice(2);
const { Canvas } = require(path.join(ROOT, 'kit/runtime/canvas'));
const S = 560, c = new Canvas(S, S), cx = S / 2, cy = S / 2;
const k = S / 140;

// soft glow under the ring (cover colours), as concentric faint rings
const GLOW = [[255, 64, 160], [255, 140, 60], [150, 70, 255]];
for (let i = 0; i < 26; i++) {
    const r = 62 * k + i * 0.55 * k, a = Math.round(26 * Math.pow(1 - i / 26, 2));
    c.arc(cx, cy, r, r + 0.6 * k, 0, 360, [GLOW[0][0], GLOW[0][1], GLOW[0][2], a]);
}
// the face: dark glass, a little lighter at the top
for (let i = 0; i < 60; i++) {
    const t = i / 59, r = 61 * k * (1 - t * 0.999);
    const v = Math.round(18 + 16 * t), b = Math.round(24 + 22 * t);
    c.circle(cx, cy - t * 6 * k, r, [v, v + 2, b, 255]);
}
c.circle(cx, cy, 61 * k, [0, 0, 0, 0]);   // (no-op keeps the shape)
// the track and the progress ring (most of it played), a ramp through the glow colours
c.arc(cx, cy, 53 * k, 58 * k, 0, 360, [255, 255, 255, 34]);
const RAMP = ['#8a4dff', '#ff3d9a', '#ff8a3d', '#ffd36b'];
c.arc(cx, cy, 52.5 * k, 58.5 * k, -150, 150, '#ffffff', { round: true, ramp: RAMP, rampFrom: -150, rampTo: 150 });
// the knob at the end of the progress
const kx = cx + Math.sin(150 * Math.PI / 180) * 55.5 * k, ky = cy - Math.cos(150 * Math.PI / 180) * 55.5 * k;
c.circle(kx, ky, 7.5 * k, '#ffffff');
c.circle(kx, ky, 4 * k, '#ffd36b');

// the album cover: a sunset, rounded corners, a slight shadow
const cs = 62 * k, x0 = cx - cs / 2, y0 = cy - cs / 2 - 1 * k, rr = 8 * k;
for (let i = 0; i < 14; i++) c.roundRect(x0 - i * 0.5 * k + 2 * k, y0 + 5 * k - i * 0.3 * k, cs + i * k - 4 * k, cs + i * k - 4 * k, rr + i * 0.5 * k, [0, 0, 0, 10]);
c.card(x0, y0, cs, cs, rr, [[0, '#2b1458'], [0.45, '#b02d7a'], [0.72, '#ff7a3d'], [0.73, '#2a1650'], [1, '#120a26']]);
// the sun on the horizon
c.arc(cx, y0 + cs * 0.73, 0, 15 * k, -90, 90, '#ffd36b');
// level bars (now playing) over the water
const bars = VARIANT === 'flat' ? [] : [0.45, 0.8, 0.6, 1, 0.7];
const bw = 4.8 * k, gap = 3 * k, total = bars.length * bw + (bars.length - 1) * gap;
bars.forEach((h, i) => {
    const bh = h * 14 * k, bx = cx - total / 2 + i * (bw + gap), by = y0 + cs - 5 * k - bh;
    c.roundRect(bx, by, bw, bh, bw / 2, [255, 255, 255, 235]);
});
fs.writeFileSync(OUT, c.png());
console.log(OUT);
