'use strict';
// The car runs Node 8.16: no ?., ??, object spread/rest, catch without binding, flat/flatMap, fromEntries.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { test, assert, APP } = require('./h');

function files(dir) {
    return fs.readdirSync(dir).reduce((out, f) => {
        const p = path.join(dir, f);
        if (fs.statSync(p).isDirectory()) return out.concat(files(p));
        return f.endsWith('.js') ? out.concat([p]) : out;
    }, []);
}

/** Blank out strings, template literals and comments (keeps line breaks), so the checks see code only. */
function codeOnly(src) {
    let out = '', i = 0;
    const n = src.length;
    while (i < n) {
        const c = src[i], d = src[i + 1];
        if (c === '/' && d === '/') { while (i < n && src[i] !== '\n') { out += ' '; i++; } continue; }
        if (c === '/' && d === '*') { while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { out += src[i] === '\n' ? '\n' : ' '; i++; } out += '  '; i += 2; continue; }
        if (c === '"' || c === "'" || c === '`') {
            const q = c; out += ' '; i++;
            while (i < n && src[i] !== q) { if (src[i] === '\\') { out += ' '; i++; } out += src[i] === '\n' ? '\n' : ' '; i++; }
            out += ' '; i++; continue;
        }
        out += c; i++;
    }
    return out;
}

const RULES = [
    [/\?\.(?!\d)/, 'optional chaining ?.'],
    [/\?\?/, 'nullish ??'],
    [/\{\s*\.\.\./, 'object spread/rest {...'],
    [/,\s*\.\.\.[\w.]+\s*\}/, 'object spread ..., }'],
    [/catch\s*\{/, 'catch without binding'],
    [/\.flat(Map)?\(/, 'Array.flat/flatMap'],
    [/Object\.fromEntries/, 'Object.fromEntries'],
    [/^\s*#\w+/, 'private field'],
];

test('Node-8-Syntax in allen App-Dateien', () => {
    const bad = [];
    files(APP).forEach((f) => {
        const lines = codeOnly(fs.readFileSync(f, 'utf8')).split('\n');
        lines.forEach((line, k) => RULES.forEach(([re, what]) => {
            if (re.test(line)) bad.push(path.relative(APP, f) + ':' + (k + 1) + ' ' + what);
        }));
        execFileSync(process.execPath, ['--check', f]);
    });
    assert.deepStrictEqual(bad, []);
});
