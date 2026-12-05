'use strict';
// Test helpers for apps/gs_nowplaying. The app requires the kit as ./kit/... (where build.py puts it);
// here that is kit/runtime. No SDK, vehicle or emulator needed.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT = path.join(__dirname, '..');
const APP = path.join(ROOT, 'apps', 'gs_nowplaying');
const KIT = path.join(ROOT, 'kit', 'runtime');

if (!Module._npPatched) {
    const resolve = Module._resolveFilename;
    Module._resolveFilename = function (request, parent) {
        if (parent && parent.filename && path.dirname(parent.filename) === APP && request.indexOf('./kit/') === 0) {
            request = path.join(KIT, request.slice(6));
        }
        return resolve.apply(this, [request].concat(Array.prototype.slice.call(arguments, 1)));
    };
    Module._npPatched = true;
}

const tests = global.__npTests || (global.__npTests = []);
function test(name, fn) { tests.push([name, fn]); }
const app = (name) => require(path.join(APP, name));
const kit = (name) => require(path.join(KIT, name));
function near(a, b, tol, msg) {
    const x = [].concat(a), y = [].concat(b);
    assert.strictEqual(x.length, y.length, msg);
    x.forEach((v, i) => assert.ok(Math.abs(v - y[i]) <= (tol || 1e-9), (msg || 'near') + ': ' + JSON.stringify(a) + ' vs ' + JSON.stringify(b)));
}
/** Write a kit Canvas as preview/<name>.png for a visual check. */
function writePreview(name, canvas) {
    const dir = path.join(ROOT, 'preview');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, name + '.png');
    fs.writeFileSync(file, canvas.png());
    return file;
}

module.exports = { test, assert, app, kit, near, writePreview, ROOT, APP, KIT, tests };
