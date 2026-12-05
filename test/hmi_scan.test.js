'use strict';
// hmi_scan.js on synthetic fixtures: a minimal 64-bit little-endian ELF with an identifier table, and .pbw
// files written the way kit/renderd/js/hmi_template.js writes its template (definition / children / parameter
// bindings / layout boxes). The real HmiMain3D and .pbw files exist only on the car.
const fs = require('fs');
const os = require('os');
const path = require('path');
const child = require('child_process');
const { test, assert, app } = require('./h');
const hs = app('hmi_scan');

/* ---------- protobuf encoding (as hmi_template.js) ---------- */
function varint(n) {
    const out = [];
    do { let b = n % 128; n = Math.floor(n / 128); if (n) b |= 0x80; out.push(b); } while (n);
    return Buffer.from(out);
}
const v = (f, n) => Buffer.concat([varint(f * 8), varint(n)]);
const f32 = (f, x) => { const b = Buffer.alloc(4); b.writeFloatLE(x, 0); return Buffer.concat([varint(f * 8 + 5), b]); };
const m = function (f) {
    const body = Buffer.concat(Array.prototype.slice.call(arguments, 1));
    return Buffer.concat([varint(f * 8 + 2), varint(body.length), body]);
};
const str = (f, s) => m(f, Buffer.from(s, 'latin1'));

/* ---------- identifiers ---------- */
const NAMES = [
    'eGfxIdWidgetType_eWidgetType_EmbeddedSurface',
    'eGfxIdWidgetType_eWidgetType_Image', 'eGfxIdWidgetType_eWidgetType_Text', 'eGfxIdWidgetType_eWidgetType_Container',
    'eGfxIdWidgetType_LT_Table_OnlineApps_DriveRecorderWidget',
    'eGfxIdWidgetType_LT_Table_OnlineApps_DriveRecorderWidget_Big',
    'eGfxIdWidgetType_LT_Table_OnlineApps_DriveRecorderWidget_Small',
    'eGfxIdWidgetType_LT_Table_OnlineApps_BasicWidget',
    'eGfxIdWidgetType_LT_Label_WidgetBackgroundMask',
    'eGfxIdWidgetType_LT_State_SomePage',
    'eGfxIdWidgetType_LT_Table_Startmenu_BasicNews',          // in the binary, no file defines it
    'eGfxIdWidget_Big', 'eGfxIdWidget_Small', 'eGfxIdWidget_picture', 'eGfxIdWidget_pictureSmall', 'eGfxIdWidget_title',
    'eGfxIdWidget_img', 'eGfxIdWidget_edge', 'eGfxIdWidget_vis',
    'eGfxIdParameter_BackgroundImage1', 'eGfxIdParameter_BackgroundImage_Big', 'eGfxIdParameter_BackgroundImage_Small',
    'eGfxIdParameter_Title', 'eGfxIdParameter_eParam_Image', 'eGfxIdParameter_eParam_Text', 'eGfxIdParameter_eParam_Visible',
    'eGfxIdParameter_tileW', 'eGfxIdParameter_defaultD_ID7', 'eGfxIdParameter_unknownH',
    'eGfxIdLayout_content', 'eGfxIdLayout_spec',
];
function names(filler) {
    const out = NAMES.slice();
    for (let i = 0; i < filler; i++) out.push('eGfxIdFiller_' + i);
    return out;
}

/** A minimal ELF64 LE: header, one LOAD segment (the whole file), the names, a zero, then the pointer table. */
function elf(list, pad) {
    const BASE = 0x400000;
    const strs = [Buffer.from([0])], offs = [];
    let o = 64 + 56 + 1;
    list.forEach((n) => { offs.push(o); const b = Buffer.from(n + '\0', 'latin1'); strs.push(b); o += b.length; });
    if (pad) { strs.push(Buffer.alloc(pad, 0x41)); o += pad; }
    const align = (8 - (o % 8)) % 8 + 8;                          // 8 zero bytes: no name before the table
    strs.push(Buffer.alloc(align)); o += align;
    const table = Buffer.alloc(list.length * 8 + 8);
    offs.forEach((so, i) => { const va = BASE + so; table.writeUInt32LE(va % 0x100000000, i * 8); table.writeUInt32LE(Math.floor(va / 0x100000000), i * 8 + 4); });
    const total = o + table.length;
    const hdr = Buffer.alloc(64);
    hdr.writeUInt32BE(0x7f454c46, 0); hdr[4] = 2; hdr[5] = 1; hdr[6] = 1;
    hdr.writeUInt16LE(2, 0x10); hdr.writeUInt16LE(183, 0x12);   // ET_EXEC, aarch64
    hdr.writeUInt32LE(64, 0x20);                                // e_phoff
    hdr.writeUInt16LE(64, 0x34); hdr.writeUInt16LE(56, 0x36); hdr.writeUInt16LE(1, 0x38);
    const ph = Buffer.alloc(56);
    ph.writeUInt32LE(1, 0); ph.writeUInt32LE(5, 4);
    ph.writeUInt32LE(0, 8); ph.writeUInt32LE(BASE, 16); ph.writeUInt32LE(BASE, 24);
    ph.writeUInt32LE(total, 32); ph.writeUInt32LE(total, 40); ph.writeUInt32LE(0x1000, 48);
    return Buffer.concat([hdr, ph].concat(strs, [table]));
}

/* ---------- .pbw ---------- */
function pbw(ids) {
    const id = (f, name) => { assert.ok(ids.has(name), name); return m(f, v(1, ids.get(name))); };
    const P = (s) => 'eGfxIdParameter_' + s, W = (s) => 'eGfxIdWidget_' + s, T = (s) => 'eGfxIdWidgetType_' + s;
    const bind = (param, source) => m(3, id(1, P(param)), m(2, id(1, P(source)), m(2, v(4, 0))));
    const set = (param) => m(3, id(1, P(param)), m(2, m(2, m(1, m(5, v(2, 1))))));
    const kid = function (name, type) { return m(3, id(1, W(name)), id(2, T(type)), Buffer.concat(Array.prototype.slice.call(arguments, 2)), m(5)); };
    const val = (x) => m(3, m(2, m(1, m(5, f32(3, x)))));
    const ref = (param) => m(3, id(1, P(param)), m(2, v(4, 4)));
    const vec3 = (a, b, c) => m(2, m(5, v(1, 21), v(2, 2), v(2, 2), v(2, 2), a, b, c));
    const box = (name, w, h) => m(1, id(1, W(name)), m(3, vec3(w, ref('defaultD_ID7'), h)), m(5, vec3(val(0), val(0), val(0))));
    const layout = function () { return m(9, id(1, 'eGfxIdLayout_content'), m(2, m(1, m(2, id(1, 'eGfxIdLayout_spec'), m(2, Buffer.concat(Array.prototype.slice.call(arguments))))))); };
    const def = function (name) { return m(1, id(1, T(name)), id(2, T('eWidgetType_Container')), Buffer.concat(Array.prototype.slice.call(arguments, 1))); };
    const param = (name, x) => m(4, id(1, P(name)), m(3, m(2, m(1, m(5, f32(3, x))))));

    const dr = Buffer.concat([
        def('LT_Table_OnlineApps_DriveRecorderWidget',
            kid('Big', 'LT_Table_OnlineApps_DriveRecorderWidget_Big', bind('BackgroundImage1', 'BackgroundImage1'), bind('Title', 'Title')),
            kid('Small', 'LT_Table_OnlineApps_DriveRecorderWidget_Small', bind('Title', 'Title'))),
        // big: the picture through the mask layout (itself a layout with an image child), a title, a visibility flag
        def('LT_Table_OnlineApps_DriveRecorderWidget_Big',
            kid('picture', 'LT_Label_WidgetBackgroundMask', bind('eParam_Image', 'BackgroundImage1')),
            kid('title', 'eWidgetType_Text', bind('eParam_Text', 'Title'), set('eParam_Visible')),
            kid('vis', 'eWidgetType_Image', bind('eParam_Visible', 'Title')),
            layout(box('picture', val(384), val(256)), box('title', val(300), val(40)))),
        def('LT_Table_OnlineApps_DriveRecorderWidget_Small',
            kid('title', 'eWidgetType_Text', bind('eParam_Text', 'Title'))),
        def('LT_Label_WidgetBackgroundMask',
            kid('img', 'eWidgetType_Image', bind('eParam_Image', 'eParam_Image')),
            str(30, 'shadow_content')),
    ]);
    const basic = Buffer.concat([
        def('LT_Table_OnlineApps_BasicWidget',
            kid('picture', 'eWidgetType_Image', bind('eParam_Image', 'BackgroundImage_Big')),
            kid('pictureSmall', 'eWidgetType_Image', bind('eParam_Image', 'BackgroundImage_Small')),
            kid('title', 'eWidgetType_Text', bind('eParam_Text', 'Title')),
            param('tileW', 180),
            layout(box('picture', val(384), val(256)), box('pictureSmall', ref('tileW'), ref('unknownH')))),
        def('LT_State_SomePage', kid('img', 'eWidgetType_Image', bind('eParam_Image', 'BackgroundImage1'))),
    ]);
    return { dr, basic };
}

function fixture(opts) {
    opts = opts || {};
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hmi_scan-'));
    const list = names(opts.filler === undefined ? 1100 : opts.filler);
    const ids = new Map(list.map((n, i) => [n, i + 1]));
    const hmi = path.join(dir, 'HmiMain3D');
    fs.writeFileSync(hmi, elf(list, opts.pad || 0));
    const root = path.join(dir, 'hmi'), w = path.join(root, 'bmw', 'widget');
    fs.mkdirSync(path.join(root, 'bmw'), { recursive: true }); fs.mkdirSync(w);
    const p = pbw(ids);
    fs.writeFileSync(path.join(w, 'DriveRecorder.pbw'), p.dr);
    fs.writeFileSync(path.join(root, 'Basic.pbw'), p.basic);
    fs.writeFileSync(path.join(root, 'garbage.pbw'), Buffer.from([0xff, 0xff, 0xff, 0x07, 0x01]));
    fs.writeFileSync(path.join(root, 'readme.txt'), 'not a widget');
    return { dir, hmi, root, ids };
}
function rm(dir) {
    const walk = (d) => { fs.readdirSync(d).forEach((n) => { const p = path.join(d, n); try { fs.chmodSync(p, 0o755); } catch (e) { /* */ } if (fs.statSync(p).isDirectory()) walk(p); }); };
    try { walk(dir); } catch (e) { /* */ }
    const rmr = (d) => { fs.readdirSync(d).forEach((n) => { const p = path.join(d, n); if (fs.lstatSync(p).isDirectory()) rmr(p); else fs.unlinkSync(p); }); fs.rmdirSync(d); };
    try { rmr(dir); } catch (e) { /* */ }
}

/** Run fn with every write / spawn path of fs and child_process throwing. readFileSync throws too (not used). */
async function readOnly(fn) {
    const saved = [];
    const ban = (obj, name, when) => {
        const orig = obj[name];
        if (typeof orig !== 'function') return;
        saved.push([obj, name, orig]);
        obj[name] = function () {
            if (!when || when.apply(null, arguments)) throw new Error('hmi_scan used ' + name);
            return orig.apply(this, arguments);
        };
    };
    const writeFlag = (p, flags) => flags !== undefined && flags !== 'r' && flags !== fs.constants.O_RDONLY;
    ['writeFileSync', 'writeFile', 'appendFileSync', 'appendFile', 'writeSync', 'write', 'mkdirSync', 'mkdir', 'unlinkSync', 'unlink',
        'renameSync', 'rename', 'rmdirSync', 'rmdir', 'truncateSync', 'truncate', 'chmodSync', 'chmod', 'symlinkSync', 'copyFileSync',
        'createWriteStream', 'readFileSync'].forEach((n) => ban(fs, n));
    ban(fs, 'openSync', writeFlag); ban(fs, 'open', writeFlag);
    ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork'].forEach((n) => ban(child, n));
    try { return await fn(); } finally { saved.forEach((s) => { s[0][s[1]] = s[2]; }); }
}

test('hmi_scan: Layouts, Masken, Größen und BasicWidget-Kandidaten aus Fixtures', async () => {
    const fx = fixture();
    try {
        const stages = [];
        const r = await readOnly(() => hs.scan({ hmi: fx.hmi, roots: [fx.root, path.join(fx.dir, 'missing')], onProgress: (s, n) => stages.push(s) }));
        assert.strictEqual(r.ok, true, JSON.stringify(r.error));
        assert.strictEqual(r.v, 1);
        assert.strictEqual(r.error, null);
        assert.strictEqual(r.hmi.path, fx.hmi);
        assert.strictEqual(r.hmi.ids, NAMES.length + 1100);
        assert.strictEqual(r.hmi.size, fs.statSync(fx.hmi).size);
        assert.deepStrictEqual(r.files, { scanned: 3, widgetFiles: 2, unreadable: 0, defs: 6 });
        assert.ok(stages.indexOf('ids') >= 0 && stages[stages.length - 1] === 'done', stages.join());

        const by = (n) => r.layouts.filter((l) => l.name === n)[0];
        const big = by('LT_Table_OnlineApps_DriveRecorderWidget_Big');
        assert.deepStrictEqual(big.picture, [{ cell: 'BackgroundImage1', via: ['picture', 'img'], masked: true, w: 384, h: 256 }]);
        assert.deepStrictEqual(big.text, ['Title']);
        assert.strictEqual(big.variants, undefined);
        assert.ok(/DriveRecorder\.pbw$/.test(big.file));
        const small = by('LT_Table_OnlineApps_DriveRecorderWidget_Small');
        assert.deepStrictEqual(small.picture, []);
        const base = by('LT_Table_OnlineApps_DriveRecorderWidget');
        assert.deepStrictEqual(base.variants, ['LT_Table_OnlineApps_DriveRecorderWidget_Big', 'LT_Table_OnlineApps_DriveRecorderWidget_Small']);
        assert.deepStrictEqual(base.picture.map((p) => [p.cell, p.via.join('/'), p.masked]), [['BackgroundImage1', 'Big/picture/img', true]]);

        const basic = by('LT_Table_OnlineApps_BasicWidget');
        assert.deepStrictEqual(basic.picture, [
            { cell: 'BackgroundImage_Big', via: ['picture'], masked: false, w: 384, h: 256 },
            { cell: 'BackgroundImage_Small', via: ['pictureSmall'], masked: false, w: 180, hRef: 'unknownH' },
        ]);
        assert.deepStrictEqual(r.basic, ['LT_Table_OnlineApps_BasicWidget']);
        assert.deepStrictEqual(r.basicIds, ['LT_Table_OnlineApps_BasicWidget', 'LT_Table_Startmenu_BasicNews']);
        assert.strictEqual(r.layouts[0].name, 'LT_Table_OnlineApps_BasicWidget');
        // not a widget layout and no small picture cell: left out; the mask layout is not a start-menu layout either
        assert.strictEqual(by('LT_State_SomePage'), undefined);

        assert.strictEqual(r.driveRecorder.found, true);
        assert.deepStrictEqual(r.driveRecorder.big, { name: 'LT_Table_OnlineApps_DriveRecorderWidget_Big', picture: true, cells: ['BackgroundImage1'], masked: true, plain: false, w: 384, h: 256, text: 1 });
        assert.deepStrictEqual(r.driveRecorder.small, { name: 'LT_Table_OnlineApps_DriveRecorderWidget_Small', picture: false, cells: [], masked: false, plain: false, text: 1 });
        assert.ok(JSON.stringify(r).length < 64 * 1024);
        assert.deepStrictEqual(JSON.parse(JSON.stringify(r)), r);

        const rows = hs.rows(r);
        assert.ok(rows.length <= 12 && rows.length >= 8);
        rows.forEach((x) => { assert.strictEqual(x.length, 2); assert.strictEqual(typeof x[0], 'string'); assert.strictEqual(typeof x[1], 'string'); assert.ok(x[1].length <= 72, x[1]); });
        assert.deepStrictEqual(rows[0], ['Kleine Kachel mit Bild', 'ja (1)']);
        assert.deepStrictEqual(rows[1], ['Vorlage', 'LT_Table_OnlineApps_BasicWidget']);
        assert.deepStrictEqual(rows[2], ['Vorlage Bild', 'BackgroundImage_Big, 384x256; BackgroundImage_Small, 180x?']);
        const get = (l) => (rows.filter((x) => x[0] === l)[0] || [])[1];
        assert.strictEqual(get('Drive Rec. groß'), 'BackgroundImage1, Maske ja, 384x256');
        assert.strictEqual(get('Drive Rec. klein'), 'kein Bild, 1 Text');
        assert.strictEqual(get('Fehler'), 'keiner');
        assert.strictEqual(get('Layouts'), '5, 4 mit Bild, 1 ohne Maske');   // the mask layout itself counts as masked
        assert.strictEqual(by('LT_Label_WidgetBackgroundMask').picture[0].masked, true);
    } finally { rm(fx.dir); }
});

test('hmi_scan: env MGU_HMI_BIN / MGU_HMI_ROOTS, ohne Bildzelle für klein', async () => {
    const fx = fixture();
    const env = [process.env.MGU_HMI_BIN, process.env.MGU_HMI_ROOTS];
    try {
        fs.unlinkSync(path.join(fx.root, 'Basic.pbw'));
        process.env.MGU_HMI_BIN = fx.hmi; process.env.MGU_HMI_ROOTS = fx.root;
        const r = await hs.scan();
        assert.strictEqual(r.ok, true, JSON.stringify(r.error));
        assert.deepStrictEqual(r.basic, []);
        assert.strictEqual(hs.rows(r)[0][1], 'nein');
    } finally {
        if (env[0] === undefined) delete process.env.MGU_HMI_BIN; else process.env.MGU_HMI_BIN = env[0];
        if (env[1] === undefined) delete process.env.MGU_HMI_ROOTS; else process.env.MGU_HMI_ROOTS = env[1];
        rm(fx.dir);
    }
});

test('hmi_scan: ENOENT, NO_IDS, NOT_ELF, NO_DEFS werden Fehler statt Ausnahmen', async () => {
    const fx = fixture();
    try {
        let r = await hs.scan({ hmi: path.join(fx.dir, 'nope'), roots: [fx.root] });
        assert.strictEqual(r.ok, false); assert.deepStrictEqual(r.error, { code: 'ENOENT', where: 'hmi' }); assert.strictEqual(r.hmi, null);
        r = await hs.scan({ hmi: fx.hmi, roots: [path.join(fx.dir, 'none1'), path.join(fx.dir, 'none2')] });
        assert.deepStrictEqual(r.error, { code: 'ENOENT', where: 'roots' });
        assert.strictEqual(hs.rows(r)[0][1], '? ENOENT (roots)');
        r = await hs.scan({ hmi: fx.hmi, roots: [fx.root], minIds: 5000 });
        assert.deepStrictEqual(r.error, { code: 'NO_IDS', where: 'hmi' }); assert.strictEqual(r.hmi.ids, NAMES.length + 1100);
        r = await hs.scan({ hmi: path.join(fx.root, 'readme.txt'), roots: [fx.root] });
        assert.deepStrictEqual(r.error, { code: 'NOT_ELF', where: 'hmi' });
        // another HMI build: the numbers in the files name nothing in this table
        const other = fixture();
        fs.writeFileSync(other.hmi, elf(names(1100).slice(NAMES.length).concat(NAMES)));
        r = await hs.scan({ hmi: other.hmi, roots: [other.root] });
        rm(other.dir);
        assert.strictEqual(r.ok, false); assert.deepStrictEqual(r.error, { code: 'NO_DEFS', where: 'read' });
        assert.strictEqual(r.files.widgetFiles, 2); assert.strictEqual(r.files.defs, 0);
        r = await hs.scan('garbage');
        assert.strictEqual(r.ok, false); assert.ok(r.error.code);
    } finally { rm(fx.dir); }
});

test('hmi_scan: EACCES auf den Ordnern und auf Dateien', async () => {
    if (process.getuid && process.getuid() === 0) return;           // root reads everything
    const fx = fixture();
    try {
        fs.chmodSync(fx.root, 0o000);
        let r = await hs.scan({ hmi: fx.hmi, roots: [fx.root] });
        assert.strictEqual(r.ok, false); assert.deepStrictEqual(r.error, { code: 'EACCES', where: 'roots' }); assert.strictEqual(r.hmi, null);
        assert.strictEqual(hs.rows(r).filter((x) => x[0] === 'Fehler')[0][1], 'EACCES (roots)');
        fs.chmodSync(fx.root, 0o755);
        fs.chmodSync(path.join(fx.root, 'bmw'), 0o000);
        fs.chmodSync(path.join(fx.root, 'Basic.pbw'), 0o000);
        r = await hs.scan({ hmi: fx.hmi, roots: [fx.root] });
        assert.strictEqual(r.ok, false);                                // garbage.pbw only: no definition
        assert.strictEqual(r.files.unreadable, 2);
        assert.strictEqual(r.files.scanned, 1);
        fs.chmodSync(fx.hmi, 0o000);
        r = await hs.scan({ hmi: fx.hmi, roots: [fx.root] });
        assert.deepStrictEqual(r.error, { code: 'EACCES', where: 'hmi' });
    } finally { rm(fx.dir); }
});

test('hmi_scan: TIMEOUT liefert einen Teilbericht', async () => {
    const fx = fixture();
    try {
        let r = await hs.scan({ hmi: fx.hmi, roots: [fx.root], maxMs: 0 });
        assert.strictEqual(r.ok, false); assert.deepStrictEqual(r.error, { code: 'TIMEOUT', where: 'start' });
        r = await hs.scan({ hmi: fx.hmi, roots: [fx.root], maxMs: 300, onProgress: (s) => { if (s === 'files') { const t = Date.now() + 320; while (Date.now() < t) { /* busy */ } } } });
        assert.strictEqual(r.ok, false); assert.strictEqual(r.error.code, 'TIMEOUT');
        assert.ok(r.hmi && r.hmi.ids > 1000, 'the HMI part is kept');
        assert.strictEqual(r.layouts.length, 0);
        assert.ok(hs.rows(r).some((x) => x[0] === 'Fehler' && /^TIMEOUT/.test(x[1])));
    } finally { rm(fx.dir); }
});

test('hmi_scan: gibt die Event-Loop frei und liest HmiMain3D nicht ganz', async () => {
    const fx = fixture({ pad: 6 * 1024 * 1024 });
    try {
        let ticks = 0, maxRead = 0;
        const t = setInterval(() => { ticks++; }, 1);
        const readSync = fs.readSync;
        fs.readSync = function (fd, buf, off, len) { maxRead = Math.max(maxRead, len); return readSync.apply(fs, arguments); };
        let r;
        try { r = await readOnly(() => hs.scan({ hmi: fx.hmi, roots: [fx.root], yieldMs: 0 })); } finally { fs.readSync = readSync; clearInterval(t); }
        assert.strictEqual(r.ok, true, JSON.stringify(r.error));
        assert.ok(ticks > 0, 'timers ran during the scan');
        assert.ok(maxRead <= 1024 * 1024 + 64, 'largest read ' + maxRead);
    } finally { rm(fx.dir); }
});

test('hmi_scan: key und rows mit kaputten Eingaben', () => {
    assert.strictEqual(hs.key({ size: 123, mtimeMs: 456.7 }), 'v1:123:456');
    assert.strictEqual(hs.key({ size: 123, mtime: new Date(1000) }), 'v1:123:1000');
    assert.notStrictEqual(hs.key({ size: 123, mtimeMs: 1 }), hs.key({ size: 124, mtimeMs: 1 }));
    assert.strictEqual(hs.key(null), '');
    const st = fs.statSync(__filename);
    assert.ok(/^v1:\d+:\d+$/.test(hs.key(st)));
    assert.ok(hs.rows(null).length >= 1);
    assert.ok(hs.rows({ layouts: [{ name: 'x' }], basic: ['x'] }).length >= 1);
});
