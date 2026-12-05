'use strict';
// What the head unit does with this repository (mgu-store PUBLISHING.md, "Repo tree"): it downloads only the app's
// folder, the build script and the paths in mgu-repo.json "shared", puts its donor's oap-sdk in "sdk" and runs the
// build. Here: the same files (those git would publish) in an empty folder, a placeholder SDK, the real build.py;
// then the package must hold only what the app loads, and every require in it must resolve.
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');
const { test, assert, ROOT } = require('./h');

const ID = 'gs_nowplaying';

function hasPython() { try { execFileSync('python3', ['--version'], { stdio: 'ignore' }); return true; } catch (e) { return false; } }
function published() {
    // tracked and new files, without what .gitignore keeps out (dist/, preview/, oap-sdk/ ...)
    return execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter((f) => f && fs.existsSync(path.join(ROOT, f)));   // (not the deleted ones)
}
function under(f, p) { return f === p || f.indexOf(p.replace(/\/$/, '') + '/') === 0; }

/** a .tgz -> { name: Buffer } (plain ustar, as build.py writes it) */
function untar(file) {
    const b = zlib.gunzipSync(fs.readFileSync(file)), out = {};
    for (let o = 0; o + 512 <= b.length;) {
        const name = b.toString('utf8', o, o + 100).replace(/\0.*$/, ''), prefix = b.toString('utf8', o + 345, o + 500).replace(/\0.*$/, '');
        if (!name) break;
        const size = parseInt(b.toString('utf8', o + 124, o + 136).replace(/\0.*$/, '').trim() || '0', 8), type = b[o + 156];
        const full = (prefix ? prefix + '/' : '') + name;
        if (type === 0 || type === 48) out[full.replace(/^\.\//, '')] = b.slice(o + 512, o + 512 + size);
        o += 512 + Math.ceil(size / 512) * 512;
    }
    return out;
}

test('Store-Bau: nur App, Skript und "shared" laden, Paket baut, enthält nur Benutztes', () => {
    if (!hasPython()) { console.log('    (python3 fehlt: übersprungen)'); return; }
    const repo = JSON.parse(fs.readFileSync(path.join(ROOT, 'mgu-repo.json'), 'utf8')).apps;
    const want = ['apps/' + ID, repo.build.python].concat(repo.build.shared);
    const files = published().filter((f) => want.some((p) => under(f, p)));
    // what the car downloads: small, and none of the repo's development files
    let bytes = 0;
    files.forEach((f) => { bytes += fs.statSync(path.join(ROOT, f)).size; });
    assert.ok(bytes < 5 * 1024 * 1024, 'download ' + (bytes / 1048576).toFixed(1) + ' MB');
    assert.ok(!files.some((f) => /^test\/|^kit\/emu\/|^kit\/renderd\/|^kit\/localization\/|^preview\/|^dist\//.test(f)), 'no development files');

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'np-store-'));
    files.forEach((f) => {
        fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
        fs.copyFileSync(path.join(ROOT, f), path.join(dir, f));
    });
    fs.mkdirSync(path.join(dir, repo.build.sdk), { recursive: true });           // the donor's SDK (placeholder)
    fs.writeFileSync(path.join(dir, repo.build.sdk, 'index.js'), "'use strict';\nmodule.exports = {};\n");
    fs.writeFileSync(path.join(dir, repo.build.sdk, 'package.json'), '{"name":"oap-sdk","version":"0.0.0-test"}\n');
    const args = repo.build.args.map((a) => a.replace('{id}', ID));
    execFileSync('python3', [repo.build.python].concat(args), { cwd: dir, stdio: 'pipe' });

    const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps', ID, 'app.json'), 'utf8')).version;
    const tgz = path.join(dir, repo.build.output.replace('{id}', ID).replace('{version}', version));
    assert.ok(fs.existsSync(tgz), 'package ' + tgz);
    const pkg = untar(tgz), names = Object.keys(pkg);
    const js = names.filter((n) => /\/javascript\/.*\.js$/.test(n));
    // only what the app loads: none of the kit's modules for other apps, no other languages, no unused atlases
    ['car.js', 'engine.js', 'dids.js', 'sgbd.js', 'sim.js', 'parked.js'].forEach((m) => assert.ok(!js.some((n) => n.endsWith('/kit/' + m)), m));
    assert.ok(!names.some((n) => /\/kit\/locales\//.test(n)), 'locales');
    assert.ok(!names.some((n) => /\/fonts\/(gear|light)\.json$/.test(n)), 'unused fonts');
    assert.ok(names.some((n) => /\/fonts\/np_light\.json$/.test(n)), 'np_light (design Nacht)');
    assert.ok(names.some((n) => /\/javascript\/NOTICE$/.test(n)), 'NOTICE in the package');
    // every relative require in the package finds its file
    js.forEach((n) => {
        const src = pkg[n].toString('utf8'), re = /require\('(\.[^']+)'\)/g;
        let m;
        while ((m = re.exec(src))) {
            if (/^\s*(\*|\/\/)/.test(src.slice(src.lastIndexOf('\n', m.index) + 1, m.index))) continue;   // (in a comment)
            const t = path.posix.normalize(path.posix.join(path.posix.dirname(n), m[1]));
            assert.ok(pkg[t] || pkg[t + '.js'], n + ' -> ' + m[1]);
        }
    });
    const size = fs.statSync(tgz).size;
    assert.ok(size < 1.6 * 1024 * 1024, 'package ' + (size / 1048576).toFixed(2) + ' MB');
    console.log('    Download ' + (bytes / 1048576).toFixed(1) + ' MB (' + files.length + ' Dateien), Paket ' + (size / 1048576).toFixed(2) + ' MB, ' + js.length + ' JS-Dateien');
});
