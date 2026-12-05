'use strict';
/**
 * hmi_scan.js - which home-screen widget layouts the car's HMI (HmiMain3D, iDrive 7 / MGU) has, and what
 * each can show: which cells take a picture, whether the HMI draws that picture through a mask (the dark
 * edge), the picture box's size when the layout data carries it, and which cells take text.
 *
 * Adapted from arefahmad/idrive7-apps kit/runtime/hmi_widgets.js @ 9b3646c (MIT, (c) arefahmad and
 * contributors; see NOTICE). Taken over: the identifier table read
 * through a page cache (ELF LOAD segments, the long run of consecutive pointers to "eGfxId..." names around
 * the pointer to eGfxIdWidgetType_eWidgetType_EmbeddedSurface), the schema-less protobuf reader, the .pbw
 * definition / child / parameter layout and the "follow a child whose type is itself a layout" rule.
 * New here: masks along the whole child path, text cells, box sizes from the layout data, size variants,
 * the BasicWidget / Drive Recorder summaries, TIMEOUT, error codes, a size-capped JSON report and rows().
 *
 *   const hs = require('./hmi_scan');
 *   hs.scan({ hmi, roots, yieldMs, maxMs, minIds, onProgress(stage, n) }) -> Promise<Report>, never rejects
 *   hs.rows(report) -> [[label, value], ...]  (<= 12 rows for the diagnosis page)
 *   hs.key(fs.statSync(hmi)) -> 'size:mtime'  (re-scan only when the HMI binary changed)
 *
 * Read-only: fs.openSync(..., 'r') / readSync / fstatSync / statSync / readdirSync / closeSync, nothing else.
 * No writes, no child processes, no mounts. HmiMain3D (tens of MB) is never read whole: chunked scans with a
 * reused 1 MB buffer and a 4 MB page cache. The scan yields to the event loop every yieldMs.
 * Paths: opts.hmi / opts.roots, else env MGU_HMI_BIN / MGU_HMI_ROOTS (comma list), else the car's paths.
 *
 * Report (plain JSON, capped near 64 KB):
 *   { v: 1, at, ms, ok, error: null | { code, where },
 *     hmi: { path, size, mtimeMs, ids } | null,
 *     files: { scanned, widgetFiles, unreadable, defs },
 *     layouts: [ { name, file, variants?, picture: [ { cell, via, masked, w?, h?, wRef?, hRef? } ], text, note? } ],
 *     basic: [ names ],            layouts with a picture on a small / half tile (the "BasicWidget" candidates)
 *     basicIds: [ names ],         identifiers in HmiMain3D named like a basic widget layout (defined or not)
 *     driveRecorder: { found, big: Summary | null, small: Summary | null },
 *     omitted: n }                 layouts left out to keep the report small (those without a picture first)
 * files.defs counts the layout definitions (LT_...) kept; other definitions are read for parameter values only.
 * error.code: ENOENT, EACCES, EPERM, EIO, ..., NOT_ELF, NO_IDS (no identifier table), NO_FILES (no .pbw),
 * NO_DEFS (.pbw files read but no layout definition among them: another HMI build's numbers?), TIMEOUT, INTERNAL.
 */
const fs = require('fs');
const path = require('path');

const V = 1;
const HMI = '/usr/bin/HmiMain3D';
const ROOTS = ['/mnt/dataro/dataro1/hmi', '/mnt/dataro/data/hmi'];
const ANCHOR = Buffer.from('\0eGfxIdWidgetType_eWidgetType_EmbeddedSurface\0', 'latin1');
const CHUNK = 1024 * 1024, PAGE = 64 * 1024, PAGES = 64;           // scan buffer 1 MB, page cache 4 MB
const MAX_FILES = 5000, MAX_FILE = 4 * 1024 * 1024, MAX_DEPTH = 8;
const MAX_JSON = 60000;
// widget layouts worth a look: start / main-menu widgets and their size variants
const LAYOUT = /^eGfxIdWidgetType_LT_.*(Widget|OnlineApps|Startmenu|Sport)/i;
// a child's parameter that takes a picture / text; a type that draws through a mask
const IMAGE_PARAM = /Image|Graphic|Picture|Bitmap|Texture|Photo/i;
const NOT_IMAGE = /Visible|Color|Colour|Alpha|Opacity|Tint|Rect|Align|Scale|Mode|Size|Width|Height/i;
const TEXT_PARAM = /Text|String|Title|Caption|Label/i;
const MASK_TYPE = /Mask/i;
const SMALL = /(^|_)(Small|Half|S)$|Small|Half/i;
const VARIANT = /^_(Big|Small|Half|Large|Medium|Wide|Full|Narrow|Tall|S|M|L|XL|\d+x\d+)$/i;
const DR = 'LT_Table_OnlineApps_DriveRecorderWidget';

const later = () => new Promise((r) => setImmediate(r));
function fail(code, where) { const e = new Error(code + (where ? ' at ' + where : '')); e.code = code; e.where = where || ''; return e; }

/** Time keeping: yields to the event loop at most every yieldMs, throws TIMEOUT once maxMs is spent. */
class Clock {
    constructor(yieldMs, maxMs) { this.t0 = Date.now(); this.last = this.t0; this.yieldMs = yieldMs; this.end = this.t0 + maxMs; this.stage = 'start'; }
    check() { if (Date.now() >= this.end) throw fail('TIMEOUT', this.stage); }
    async tick() {
        this.check();
        if (Date.now() - this.last >= this.yieldMs) { await later(); this.last = Date.now(); this.check(); }
    }
}

/* ---------- HmiMain3D, through a page cache ---------- */
class Paged {
    constructor(file) {
        try { this.fd = fs.openSync(file, 'r'); this.size = fs.fstatSync(this.fd).size; } catch (e) { throw fail(e.code || 'EIO', 'hmi'); }
        this.pages = new Map();
        this.buf = null;
    }
    close() { try { fs.closeSync(this.fd); } catch (e) { /* closed */ } this.pages.clear(); this.buf = null; }
    page(i) {
        let p = this.pages.get(i);
        if (p) { this.pages.delete(i); this.pages.set(i, p); return p; }
        p = Buffer.alloc(Math.min(PAGE, Math.max(0, this.size - i * PAGE)));
        fs.readSync(this.fd, p, 0, p.length, i * PAGE);
        this.pages.set(i, p);
        if (this.pages.size > PAGES) this.pages.delete(this.pages.keys().next().value);
        return p;
    }
    bytes(off, len) {
        if (off < 0 || len <= 0 || off + len > this.size) return null;
        const first = Math.floor(off / PAGE), last = Math.floor((off + len - 1) / PAGE);
        if (first === last) { const p = this.page(first); return p.slice(off - first * PAGE, off - first * PAGE + len); }
        const out = Buffer.alloc(len);
        for (let i = first, o = 0; i <= last; i++) {
            const p = this.page(i), s = i === first ? off - first * PAGE : 0, e = Math.min(p.length, off + len - i * PAGE);
            p.copy(out, o, s, e); o += e - s;
        }
        return out;
    }
    u64(off) { const b = this.bytes(off, 8); return b ? b.readUInt32LE(0) + b.readUInt32LE(4) * 0x100000000 : -1; }
    /** Every offset where needle is (at most max), scanned in 1 MB chunks, yielding between them. */
    async find(needle, clock, max) {
        const out = [];
        if (!this.buf) this.buf = Buffer.alloc(CHUNK + 64);
        const buf = this.buf.slice(0, CHUNK + needle.length);
        for (let base = 0; base < this.size; base += CHUNK) {
            const n = fs.readSync(this.fd, buf, 0, Math.min(buf.length, this.size - base), base);
            const view = buf.slice(0, n);
            for (let i = view.indexOf(needle); i >= 0 && i < CHUNK; i = view.indexOf(needle, i + 1)) {
                out.push(base + i);
                if (out.length >= max) return out;
            }
            await clock.tick();
        }
        return out;
    }
}

/**
 * Identifier number -> name, from HmiMain3D's table of pointers to names (as kit/renderd/js/hmi_template.js
 * reads it, here without reading the file whole). Numbers count from 1 at the table's first pointer.
 */
async function identifiers(file, clock, minIds, onIds) {
    const f = new Paged(file);
    try {
        const head = f.bytes(0, 64);
        if (!head || head.readUInt32BE(0) !== 0x7f454c46 || head[4] !== 2 || head[5] !== 1) throw fail('NOT_ELF', 'hmi');
        const phoff = f.u64(0x20), phentsize = head.readUInt16LE(0x36), phnum = Math.min(head.readUInt16LE(0x38), 256), loads = [];
        for (let i = 0; i < phnum; i++) {
            const h = phoff + i * phentsize, ty = f.bytes(h, 4);
            if (ty && ty.readUInt32LE(0) === 1) loads.push({ off: f.u64(h + 8), vaddr: f.u64(h + 16), size: f.u64(h + 32) });
        }
        if (!loads.length) throw fail('NOT_ELF', 'hmi');
        const toOff = (va) => { const l = loads.find((s) => va >= s.vaddr && va < s.vaddr + s.size); return l ? va - l.vaddr + l.off : -1; };
        const toVaddr = (off) => { const l = loads.find((s) => off >= s.off && off < s.off + s.size); return l ? off - l.off + l.vaddr : -1; };
        const nameAt = (ptrOff) => {
            if (ptrOff < 0 || ptrOff + 8 > f.size) return null;
            const off = toOff(f.u64(ptrOff));
            if (off < 0) return null;
            const b = f.bytes(off, Math.min(512, f.size - off));
            if (!b || b.toString('latin1', 0, 6) !== 'eGfxId') return null;
            const end = b.indexOf(0);
            return end > 0 ? b.toString('latin1', 0, end) : null;
        };
        clock.stage = 'hmi';
        const anchors = await f.find(ANCHOR, clock, 16);
        let best = null, bestSize = 0;
        for (const a of anchors) {
            const va = toVaddr(a + 1);
            if (va < 0) continue;
            const ptr = Buffer.alloc(8);
            ptr.writeUInt32LE(va % 0x100000000, 0); ptr.writeUInt32LE(Math.floor(va / 0x100000000), 4);
            for (const e of await f.find(ptr, clock, 64)) {
                if (e % 8) continue;
                let start = e, k = 0;
                while (nameAt(start - 8)) { start -= 8; if (++k % 2048 === 0) await clock.tick(); }
                const byNum = new Map(), seen = new Set();
                for (let off = start, name; (name = nameAt(off)); off += 8) {
                    if (!seen.has(name)) { seen.add(name); byNum.set((off - start) / 8 + 1, name); }
                    if (++k % 2048 === 0) await clock.tick();
                }
                if (byNum.size > bestSize) { best = byNum; bestSize = byNum.size; }
                await clock.tick();
            }
        }
        if (onIds) onIds(bestSize);
        if (!best || bestSize < minIds) throw fail('NO_IDS', 'hmi');
        return best;
    } finally { f.close(); }
}

/* ---------- protobuf, read without a schema ---------- */
function varint(b, o) {
    let n = 0, mul = 1, i = o;
    for (;;) {
        if (i >= b.length || i - o > 9) return null;
        const c = b[i++];
        n += (c & 0x7f) * mul; mul *= 128;
        if (!(c & 0x80)) return { n, end: i };
    }
}
/** The fields of b (a message), or null if b does not read as one to its last byte. */
function fields(b) {
    const out = [];
    let o = 0;
    while (o < b.length) {
        const k = varint(b, o);
        if (!k || k.n < 8) return null;
        const f = Math.floor(k.n / 8), wt = k.n % 8;
        o = k.end;
        if (wt === 0) { const v = varint(b, o); if (!v) return null; out.push({ f, wt, v: v.n }); o = v.end; }
        else if (wt === 1) { if (o + 8 > b.length) return null; out.push({ f, wt, raw: b.slice(o, o + 8) }); o += 8; }
        else if (wt === 5) { if (o + 4 > b.length) return null; out.push({ f, wt, raw: b.slice(o, o + 4) }); o += 4; }
        else if (wt === 2) {
            const l = varint(b, o);
            if (!l || l.end + l.n > b.length) return null;
            out.push({ f, wt, raw: b.slice(l.end, l.end + l.n) }); o = l.end + l.n;
        } else return null;
    }
    return out;
}
const sub = (x, f) => { const y = x && x.find((z) => z.f === f && z.wt === 2); return y ? y.raw : null; };

class Namer {
    constructor(byNum) { this.byNum = byNum; }
    name(n) { return this.byNum.get(n) || null; }
    /** An identifier reference ({1: n}, as hmi_template.js writes them): its name, else null. */
    ref(b) { const x = b && fields(b); return x && x.length === 1 && x[0].f === 1 && x[0].wt === 0 ? this.name(x[0].v) : null; }
}
const short = (name) => (name ? name.replace(/^eGfxId(WidgetType_|Widget_|Parameter_)?/, '') : '?');

/** Every widget definition in a .pbw file: [{ name, raw }] (top-level field 1, its own field 1 the name). */
function definitions(buf, nm) {
    const top = fields(buf);
    if (!top) return [];
    return top.filter((x) => x.f === 1 && x.wt === 2).map((x) => ({ name: nm.ref(sub(fields(x.raw), 1)), raw: x.raw })).filter((d) => d.name);
}

/** A definition's child widgets: [{ name, type, params: [{ param, bound } | { param, set: true }] }]. */
function children(raw, nm) {
    return (fields(raw) || []).filter((x) => x.f === 3 && x.wt === 2).map((x) => {
        const c = fields(x.raw) || [];
        const params = c.filter((z) => z.f === 3 && z.wt === 2).map((z) => {
            const pf = fields(z.raw), param = nm.ref(sub(pf, 1)), pv = sub(pf, 2);
            if (!pv) return { param };
            const bound = nm.ref(sub(fields(pv), 1));
            return bound ? { param, bound } : { param, set: true };
        });
        return { name: nm.ref(sub(c, 1)), type: nm.ref(sub(c, 2)), params };
    });
}

/* ---------- numbers and boxes in the layout data (best effort) ---------- */
/** A literal number in b: {5: {3: f32}} (float) or {5: {2: varint}} (int), searched depth-first. */
function numberIn(b, depth) {
    const x = fields(b);
    if (!x || depth > 8) return null;
    for (const y of x) {
        if (y.f === 5 && y.wt === 2) {
            const z = fields(y.raw);
            if (z) {
                const fl = z.find((q) => q.f === 3 && q.wt === 5), it = z.find((q) => q.f === 2 && q.wt === 0);
                if (fl) { const v = fl.raw.readFloatLE(0); if (isFinite(v)) return v; }
                if (it) return it.v;
            }
        }
        if (y.wt === 2) { const n = numberIn(y.raw, depth + 1); if (n !== null) return n; }
    }
    return null;
}
/** A definition's own parameters with a literal value: name -> number (top-level field 4). */
function paramValues(raw, nm) {
    const out = new Map();
    (fields(raw) || []).filter((x) => x.f === 4 && x.wt === 2).forEach((x) => {
        const y = fields(x.raw), name = nm.ref(sub(y, 1));
        if (!name || !y) return;
        for (const z of y) {
            if (z.f !== 1 && z.wt === 2) { const n = numberIn(z.raw, 0); if (n !== null) { out.set(name, n); return; } }
        }
    });
    return out;
}
/** One component of a size vector: { n } (a number), { ref } (a parameter), or null. */
function component(raw, nm) {
    const x = fields(raw);
    const r = x && nm.ref(sub(x, 1));
    if (r) return { ref: r };
    const n = numberIn(raw, 0);
    return n === null ? null : { n };
}
/** The [w, d, h] components of a box's size (field 3: {2: {5: {..., 3: a, 3: b, 3: c}}}). */
function vec3(raw, nm) {
    const v = fields(sub(fields(sub(fields(raw), 2)), 5) || Buffer.alloc(0));
    if (!v) return null;
    const c = v.filter((y) => y.f === 3 && y.wt === 2).map((y) => component(y.raw, nm));
    return c.length >= 3 ? c : null;
}
/**
 * The size of child `child`'s box in a definition's layout: a message (outside the children and parameters)
 * whose field 1 names the child and whose field 3 is a size vector (as hmi_template.js writes its boxes).
 */
function boxSize(raw, child, nm) {
    if (!child) return null;
    let found = null;
    const walk = (b, depth) => {
        if (found || depth > 24) return;
        const x = fields(b);
        if (!x) return;
        const f3 = sub(x, 3);
        if (f3 && nm.ref(sub(x, 1)) === child) { const v = vec3(f3, nm); if (v) { found = v; return; } }
        x.forEach((y) => { if (y.wt === 2 && y.raw.length > 2) walk(y.raw, depth + 1); });
    };
    (fields(raw) || []).forEach((y) => { if (y.wt === 2 && y.f > 4) walk(y.raw, 0); });
    return found;
}

/* ---------- what a layout can show ---------- */
class Analyzer {
    constructor(defs, nm, globalParams) {
        this.defs = defs; this.nm = nm; this.global = globalParams; this.kids = new Map();
        this.variants = new Map();                         // base layout -> its size variants (name + _Big, _Small, ...)
        defs.forEach((d, name) => {
            const m = /^(eGfxIdWidgetType_LT_.+?)(_[A-Za-z0-9]+)$/.exec(name);
            if (m && VARIANT.test(m[2])) { const l = this.variants.get(m[1]) || []; l.push(short(name)); this.variants.set(m[1], l); }
        });
    }
    children(name) {
        if (!this.kids.has(name)) { const d = this.defs.get(name); this.kids.set(name, d ? children(d.raw, this.nm) : []); }
        return this.kids.get(name);
    }
    composite(type) { return !!type && this.defs.has(type) && this.children(type).some((g) => g.params.some((q) => q.bound)); }
    masked(type) { return MASK_TYPE.test(type || '') || (this.defs.has(type || '') && this.defs.get(type).raw.indexOf('shadow_content') >= 0); }
    resolve(c, local) {
        if (!c) return {};
        if (typeof c.n === 'number') return { v: c.n };
        if (local.has(c.ref)) return { v: local.get(c.ref) };
        const g = this.global.get(c.ref);
        return typeof g === 'number' ? { v: g } : { ref: short(c.ref) };
    }
    size(defName, child) {
        const d = this.defs.get(defName), v = d && boxSize(d.raw, child, this.nm);
        if (!v) return null;
        const local = paramValues(d.raw, this.nm), w = this.resolve(v[0], local), h = this.resolve(v[2], local), out = {};
        if (typeof w.v === 'number') out.w = Math.round(w.v); else if (w.ref) out.wRef = w.ref;
        if (typeof h.v === 'number') out.h = Math.round(h.v); else if (h.ref) out.hRef = h.ref;
        return out;
    }
    /** { pics: { cell: [{ via, type, masked, size }] }, text: { cell: true }, masks: [child] }, cells unshortened. */
    cells(name, depth, seen) {
        const out = { pics: {}, text: {}, masks: [] };
        if (!this.defs.has(name) || depth > 4 || seen.indexOf(name) >= 0) return out;
        seen = seen.concat([name]);
        this.children(name).forEach((c) => {
            const pics = c.params.some((p) => p.bound && p.param && IMAGE_PARAM.test(p.param) && !NOT_IMAGE.test(p.param));
            if (MASK_TYPE.test(c.type || '') && !pics && !this.composite(c.type)) out.masks.push(short(c.name));
            c.params.filter((p) => p.bound && p.param).forEach((p) => {
                const add = (e) => { (out.pics[p.bound] = out.pics[p.bound] || []).push(e); };
                if (this.composite(c.type)) {
                    const inner = this.cells(c.type, depth + 1, seen);
                    (inner.pics[p.param] || []).forEach((e) => add({ via: [short(c.name)].concat(e.via), type: e.type,
                        masked: e.masked || this.masked(c.type), size: e.size && (e.size.w || e.size.h) ? e.size : this.size(name, c.name) || e.size }));
                    if (inner.text[p.param]) out.text[p.bound] = true;
                } else if (IMAGE_PARAM.test(p.param) && !NOT_IMAGE.test(p.param)) {
                    add({ via: [short(c.name)], type: short(c.type), masked: this.masked(c.type), size: this.size(name, c.name) });
                } else if (TEXT_PARAM.test(p.param) && !IMAGE_PARAM.test(p.param)) out.text[p.bound] = true;
            });
        });
        return out;
    }
    layout(name) {
        const sname = short(name), r = this.cells(name, 0, []), picture = [], self = this.masked(name);
        Object.keys(r.pics).forEach((cell) => r.pics[cell].forEach((e) => {
            const p = { cell: short(cell), via: e.via, masked: !!e.masked || self };
            if (e.size) Object.keys(e.size).forEach((k) => { p[k] = e.size[k]; });
            picture.push(p);
        }));
        const out = { name: sname, file: this.defs.get(name).file };
        const variants = (this.variants.get(name) || []).slice();
        // a child whose type is this layout's name plus a suffix (the Drive Recorder picks _Big / _Small this way)
        this.children(name).forEach((c) => { if (c.type && c.type.indexOf(name + '_') === 0 && this.defs.has(c.type) && variants.indexOf(short(c.type)) < 0) variants.push(short(c.type)); });
        if (variants.length) out.variants = variants;
        out.picture = picture;
        out.text = Object.keys(r.text).map(short);
        if (r.masks.length) out.note = 'Maskenkind: ' + r.masks.join(', ');
        return out;
    }
}

/* ---------- files ---------- */
/** The *.pbw files under the roots (depth-limited, yielding), and how many entries could not be read. */
async function pbwFiles(roots, clock, st) {
    const out = [], stack = roots.map((r) => [r, 0]);
    while (stack.length && out.length < MAX_FILES) {
        const top = stack.pop(), d = top[0], depth = top[1];
        let list;
        try { list = fs.readdirSync(d); } catch (e) { if (e.code !== 'ENOENT') st.unreadable++; continue; }
        list.sort();
        for (let i = 0; i < list.length && out.length < MAX_FILES; i++) {
            const p = path.join(d, list[i]);
            let s;
            try { s = fs.statSync(p); } catch (e) { if (e.code !== 'ENOENT') st.unreadable++; continue; }
            if (s.isDirectory() && depth < MAX_DEPTH) stack.push([p, depth + 1]);
            else if (s.isFile() && /\.pbw$/i.test(list[i]) && s.size <= MAX_FILE) out.push({ p, size: s.size });
            if (i % 64 === 63) await clock.tick();
        }
        await clock.tick();
    }
    return out;
}
/** A small file, whole (open / read / close; .pbw files are kilobytes). */
function readSmall(p, size) {
    const fd = fs.openSync(p, 'r');
    try {
        const b = Buffer.alloc(size);
        let o = 0;
        while (o < size) { const n = fs.readSync(fd, b, o, size - o, o); if (!n) break; o += n; }
        return o < size ? b.slice(0, o) : b;
    } finally { fs.closeSync(fd); }
}

/* ---------- the report ---------- */
function summary(l) {
    if (!l) return null;
    const pic = l.picture, sized = pic.filter((p) => typeof p.w === 'number' || typeof p.h === 'number')[0];
    const s = { name: l.name, picture: pic.length > 0, cells: pic.map((p) => p.cell).filter((c, i, a) => a.indexOf(c) === i),
        masked: pic.some((p) => p.masked), plain: pic.some((p) => !p.masked) };
    if (sized) { if (typeof sized.w === 'number') s.w = sized.w; if (typeof sized.h === 'number') s.h = sized.h; }
    s.text = l.text.length;
    return s;
}
function isSmallVariant(name) { return /_(Small|Half|S)$/i.test(name); }
function finish(r, all) {
    // BasicWidget candidates: a small / half variant with a picture, or a layout with a picture cell for the small size
    const basic = [];
    all.forEach((l) => {
        if (!l.picture.length) return;
        if (isSmallVariant(l.name) || l.picture.some((p) => SMALL.test(p.cell))) { if (basic.indexOf(l.name) < 0) basic.push(l.name); }
    });
    basic.sort((a, b) => (/Basic/i.test(b) ? 1 : 0) - (/Basic/i.test(a) ? 1 : 0) || a.localeCompare(b));
    r.basic = basic;
    const by = (n) => all.filter((l) => l.name === n)[0] || null;
    const pick = (re) => all.filter((l) => l.name.indexOf(DR + '_') === 0 && re.test(l.name.slice(DR.length)))[0] || null;
    r.driveRecorder = { found: !!by(DR), big: summary(by(DR + '_Big') || pick(/Big|Large/i)), small: summary(by(DR + '_Small') || pick(/Small|Half/i)) };
    // most telling first: basic candidates, the Drive Recorder, plain pictures, masked pictures, the rest
    const rank = (l) => (basic.indexOf(l.name) >= 0 ? 0 : l.name.indexOf(DR) === 0 ? 1 : l.picture.some((p) => !p.masked) ? 2 : l.picture.length ? 3 : 4);
    all.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
    r.layouts = all;
    r.omitted = 0;
    let size = JSON.stringify(r).length;
    // keep the report near 64 KB: first drop the text lists of layouts without a picture, then those layouts, then any
    for (let i = r.layouts.length - 1; size > MAX_JSON && i >= 0; i--) {
        if (!r.layouts[i].picture.length && r.layouts[i].text.length) { size -= JSON.stringify(r.layouts[i].text).length - 2; r.layouts[i].text = []; }
    }
    while (size > MAX_JSON && r.layouts.length) {
        const l = r.layouts.pop();
        size -= JSON.stringify(l).length + 1; r.omitted++;
    }
}

function defaults(opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const env = process.env;
    let roots = Array.isArray(o.roots) ? o.roots : typeof o.roots === 'string' ? o.roots.split(',') : env.MGU_HMI_ROOTS ? env.MGU_HMI_ROOTS.split(',') : ROOTS;
    roots = roots.map((s) => String(s).trim()).filter(Boolean);
    return {
        hmi: typeof o.hmi === 'string' && o.hmi ? o.hmi : env.MGU_HMI_BIN || HMI,
        roots,
        yieldMs: typeof o.yieldMs === 'number' && o.yieldMs >= 0 ? o.yieldMs : 15,
        maxMs: typeof o.maxMs === 'number' && o.maxMs >= 0 ? o.maxMs : 120000,
        minIds: typeof o.minIds === 'number' && o.minIds >= 1 ? o.minIds : 1000,
        onProgress: typeof o.onProgress === 'function' ? o.onProgress : null,
    };
}

/** Read the unit (see the header). Resolves a Report; never rejects. */
async function scan(opts) {
    const o = defaults(opts), clock = new Clock(o.yieldMs, o.maxMs);
    const say = (stage, n) => { if (o.onProgress) { try { o.onProgress(stage, n); } catch (e) { /* the caller's */ } } };
    const r = { v: V, at: new Date(clock.t0).toISOString(), ms: 0, ok: false, error: null, hmi: null,
        files: { scanned: 0, widgetFiles: 0, unreadable: 0, defs: 0 }, layouts: [], basic: [], basicIds: [],
        driveRecorder: { found: false, big: null, small: null }, omitted: 0 };
    const all = [];
    try {
        clock.check();
        // the folders first: on the car the app user may not read them, then HmiMain3D is not opened at all
        clock.stage = 'roots';
        const readable = [];
        let code = '';
        o.roots.forEach((root) => {
            try { fs.readdirSync(root); readable.push(root); } catch (e) { if (!code || code === 'ENOENT') code = e.code || 'EIO'; }
        });
        if (!readable.length) throw fail(code || 'ENOENT', 'roots');
        say('roots', readable.length);
        clock.stage = 'hmi';
        let st;
        try { st = fs.statSync(o.hmi); } catch (e) { throw fail(e.code || 'EIO', 'hmi'); }
        r.hmi = { path: o.hmi, size: st.size, mtimeMs: Math.round(mtimeMs(st)), ids: 0 };
        say('hmi', st.size);
        await clock.tick();
        const byNum = await identifiers(o.hmi, clock, o.minIds, (n) => { r.hmi.ids = n; });
        const nm = new Namer(byNum);
        say('ids', byNum.size);
        byNum.forEach((name) => { if (/^eGfxIdWidgetType_LT_.*Basic/i.test(name) && r.basicIds.length < 20) r.basicIds.push(short(name)); });

        clock.stage = 'files';
        const files = await pbwFiles(readable, clock, r.files);
        say('files', files.length);
        if (!files.length) throw fail(r.files.unreadable ? 'EACCES' : 'NO_FILES', 'files');
        clock.stage = 'read';
        const defs = new Map(), global = new Map();
        for (const file of files) {
            let buf;
            try { buf = readSmall(file.p, file.size); } catch (e) { r.files.unreadable++; continue; }
            r.files.scanned++;
            const ds = definitions(buf, nm);
            if (ds.length) r.files.widgetFiles++;
            ds.forEach((d) => {
                paramValues(d.raw, nm).forEach((v, k) => { const g = global.get(k); global.set(k, g === undefined || g === v ? v : null); });
                // only layouts (LT_...) are kept, as a copy so the file's buffer can go
                if (defs.has(d.name) || d.name.indexOf('eGfxIdWidgetType_LT_') !== 0) return;
                defs.set(d.name, { file: file.p, raw: Buffer.from(d.raw) });
                r.files.defs++;
            });
            if (r.files.scanned % 50 === 0) say('read', r.files.scanned);
            await clock.tick();
        }
        say('read', r.files.scanned);
        if (!r.files.scanned) throw fail('EACCES', 'read');
        if (!r.files.defs) throw fail('NO_DEFS', 'read');
        clock.stage = 'layouts';
        const an = new Analyzer(defs, nm, global);
        let n = 0;
        for (const name of defs.keys()) {
            if (!/^eGfxIdWidgetType_LT_/.test(name)) continue;
            const l = an.layout(name);
            // every start-menu / widget layout; any other only if it has a picture cell for the small size
            if (LAYOUT.test(name) || l.picture.some((p) => SMALL.test(p.cell))) all.push(l);
            if (++n % 25 === 0) { say('layouts', all.length); await clock.tick(); }
        }
        say('layouts', all.length);
        r.ok = true;
    } catch (e) {
        r.ok = false;
        r.error = { code: (e && e.code && /^[A-Z_]+$/.test(e.code) ? e.code : 'INTERNAL'), where: (e && e.where) || clock.stage };
    }
    try { finish(r, all); } catch (e) { r.layouts = []; if (!r.error) { r.ok = false; r.error = { code: 'INTERNAL', where: 'report' }; } }
    r.ms = Date.now() - clock.t0;
    say('done', r.layouts.length);
    return r;
}

/* ---------- the diagnosis page ---------- */
function mtimeMs(st) { return typeof st.mtimeMs === 'number' ? st.mtimeMs : st.mtime && st.mtime.getTime ? st.mtime.getTime() : 0; }
/** Cache key from fs.statSync(hmi): the scan is due again only when this changes. */
function key(st) {
    if (!st || typeof st !== 'object') return '';
    return 'v' + V + ':' + (Number(st.size) || 0) + ':' + Math.floor(mtimeMs(st));
}
function clip(s, n) { s = String(s); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
function sizeText(x) {
    if (!x) return '';
    const w = typeof x.w === 'number' ? x.w : x.wRef ? '?' : null, h = typeof x.h === 'number' ? x.h : x.hRef ? '?' : null;
    return w === null && h === null ? '' : ', ' + (w === null ? '?' : w) + 'x' + (h === null ? '?' : h);
}
function drText(s) {
    if (!s) return 'nicht gefunden';
    if (!s.picture) return 'kein Bild' + (s.text ? ', ' + s.text + ' Text' : '');
    return clip(s.cells.join('+'), 28) + ', Maske ' + (s.masked ? (s.plain ? 'teils' : 'ja') : 'nein') + sizeText(s);
}
/** The report as [[label, value], ...] (<= 12 rows, German labels, short values; most important first). */
function rows(rep) {
    try { return rowsOf(rep && typeof rep === 'object' ? rep : {}); } catch (e) { return [['Fehler', 'Bericht unlesbar']]; }
}
function rowsOf(r) {
    const out = [], layouts = Array.isArray(r.layouts) ? r.layouts : [], basic = Array.isArray(r.basic) ? r.basic : [];
    const err = r.error && r.error.code ? r.error.code + (r.error.where ? ' (' + r.error.where + ')' : '') : '';
    const scanned = !!(r.hmi && r.hmi.ids && r.files && r.files.defs);
    out.push(['Kleine Kachel mit Bild', basic.length ? 'ja (' + basic.length + ')' : scanned ? (r.ok ? 'nein' : 'nein (unvollst.)') : '? ' + (err || 'kein Scan')]);
    if (basic.length) {
        out.push(['Vorlage', clip(basic[0], 72)]);
        const b = layouts.filter((l) => l.name === basic[0])[0];
        if (b) out.push(['Vorlage Bild', clip(b.picture.map((p) => p.cell + (p.masked ? ' (Maske)' : '') + sizeText(p)).join('; '), 72)]);
        if (basic.length > 1) out.push(['Weitere', clip(basic.slice(1).join(', '), 72)]);
    }
    const dr = r.driveRecorder || {};
    out.push(['Drive Rec. groß', drText(dr.big)]);
    out.push(['Drive Rec. klein', drText(dr.small)]);
    if (Array.isArray(r.basicIds) && r.basicIds.length) out.push(['IDs "Basic"', clip(r.basicIds.length + ': ' + r.basicIds.join(', '), 72)]);
    const pic = layouts.filter((l) => l.picture.length), plain = pic.filter((l) => l.picture.some((p) => !p.masked));
    out.push(['Layouts', layouts.length + ', ' + pic.length + ' mit Bild, ' + plain.length + ' ohne Maske' + (r.omitted ? ', +' + r.omitted + ' ausgelassen' : '')]);
    const others = plain.filter((l) => basic.indexOf(l.name) < 0 && l.name.indexOf(DR) !== 0).map((l) => l.name);
    if (others.length) out.push(['Bild ohne Maske', clip(others.join(', '), 72)]);
    const f = r.files || {};
    out.push(['Dateien', (f.scanned | 0) + ' gelesen, ' + (f.widgetFiles | 0) + ' mit Def., ' + (f.unreadable | 0) + ' gesperrt, ' + (f.defs | 0) + ' Def.']);
    out.push(['HMI', r.hmi ? (r.hmi.ids | 0) + ' IDs, ' + Math.round((r.hmi.size | 0) / 1048576) + ' MB' : 'nicht gelesen']);
    out.push(['Fehler', err || 'keiner']);
    out.push(['Dauer', ((r.ms | 0) / 1000).toFixed(1) + ' s' + (r.at ? ', ' + String(r.at).slice(0, 16).replace('T', ' ') : '')]);
    return out.slice(0, 12);
}

module.exports = { scan, rows, key, DEFAULTS: { hmi: HMI, roots: ROOTS }, _internal: { fields, definitions, children, boxSize, paramValues, Namer, short } };
