'use strict';
// node test/run.js            every test/*.test.js
// node test/run.js meta media only those files (name without .test.js)
const fs = require('fs');
const path = require('path');
const h = require('./h');

const only = process.argv.slice(2);
const files = fs.readdirSync(__dirname).filter((f) => f.endsWith('.test.js'))
    .filter((f) => !only.length || only.indexOf(f.replace(/\.test\.js$/, '')) >= 0).sort();

(async () => {
    let ok = 0, fail = 0;
    for (const f of files) {
        const before = h.tests.length;
        require(path.join(__dirname, f));
        const mine = h.tests.slice(before);
        console.log(f);
        for (const [name, fn] of mine) {
            try { await fn(); ok++; console.log('  ok   ' + name); }
            catch (e) { fail++; console.log('  FAIL ' + name + '\n       ' + String(e && e.stack || e).split('\n').slice(0, 6).join('\n       ')); }
        }
    }
    console.log('\n' + ok + ' ok, ' + fail + ' failed');
    process.exitCode = fail ? 1 : 0;
})();
