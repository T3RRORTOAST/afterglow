'use strict';
/**
 * report.js - the diagnosis in pages (for the DIAG screen's tabs) and as a report file.
 *
 * pages(src) -> [{ name, rows }], rows = [[label, value], ...] (strings, at most ROWS per page, so a photo of
 * the page shows all of it). src = { media, covers, info, players, probe } where
 *   players = the MediaPlayer sources (players.js) or null (demo)
 *   info  = { version, mode(), renderer(), startedAt }
 *   probe = the read-only media probe (probe.js) or null
 * Only states, counts, sizes, formats and names of interfaces: never titles, artists or pictures.
 *
 * write(dir, src, fsMod) writes diagnose.json (everything, for a copy over ENET) and diagnose.txt (the pages as
 * text) into the app's data folder; -> Promise<{ ok, bytes, error }>, never throws.
 */
const path = require('path');

const ROWS = 12;
const NAMES = ['Quelle', 'Cover', 'Schnittstellen', 'System', 'Ambiente'];

/** 'ffd8ff..' -> 'JPEG', '89504e47' -> 'PNG' (the first bytes of a cover, as hex) */
function headFormat(head) {
    const h = String(head || '').toLowerCase();
    return h.indexOf('ffd8ff') === 0 ? 'JPEG' : h.indexOf('89504e47') === 0 ? 'PNG' : 'unbekannt';
}

function mb(n) { return (n / 1048576).toFixed(1) + ' MB'; }
function dur(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    return s < 120 ? s + ' s' : s < 7200 ? Math.round(s / 60) + ' min' : (s / 3600).toFixed(1) + ' h';
}
function safeRows(fn, what) {
    try {
        const r = fn();
        return Array.isArray(r) && r.length ? r.slice(0, ROWS).map((x) => [String(x[0]), String(x[1])]) : [['Status', 'keine Daten']];
    } catch (e) {
        return [['Fehler', what + ': ' + (e && e.message || e)]];
    }
}

function sourceRows(src, now) {
    const media = src.media, info = src.info, s = media.stats();
    const age = (t) => (t ? Math.round((now - t) / 1000) + ' s her' : '–');
    const m = media.state(), pl = src.players ? src.players.stats() : null;
    const call = pl && pl.lastCall;
    const rows = [
        ['Version', String(info.version)],
        ['Quelle', s.source === 'demo' ? 'Demo' : m.via || '–'],
        ['Steuerung', s.source === 'demo' ? 'Demo' : m.controllable ? 'ja (' + m.via.replace(/^MediaPlayer /, '') + ')' + (pl && pl.audioManager === 'bereit' ? ', Pause = stumm' : '') : 'nein (nur Anzeige)'],
        ['HmiMediaState', s.iface === 'ok' ? 'erreichbar' : s.iface === 'missing' ? 'fehlt' : 'unbekannt'],
        ['Lied vorhanden', m.hasTrack ? 'ja' : 'nein'],
        ['Läuft', m.paused ? 'nein (Pause)' : 'ja'],
        ['Metadaten', s.meta + ' Meldungen, zuletzt ' + age(s.lastMetaAt)],
        ['Position', s.progress + ' Meldungen, zuletzt ' + age(s.lastProgressAt)],
    ];
    if (pl) {
        const on = pl.sources.filter((x) => !x.error).length;
        rows.push(['MediaPlayer', on + '/' + pl.sources.length + ' Quellen' + (pl.current ? ', gezeigt: ' + pl.current : '')]);
        rows.push(['Letzter Befehl', call ? call.what + ' ' + call.verdict + ', ' + age(call.at) : '–']);
    }
    rows.push(['Darstellung', info.mode()], ['Renderer', info.renderer()]);
    if (info.night) rows.push(['Tag/Nacht', info.night()]);
    return rows;
}

function coverRows(src, now) {
    const s = src.media.stats(), c = src.covers.stats(), lc = s.lastCover;
    const age = (t) => (t ? Math.round((now - t) / 1000) + ' s her' : '–');
    return [
        ['Teilstücke', String(s.chunks)],
        ['Fertige Cover', String(s.covers)],
        ['Zu groß', String(s.tooBig)],
        ['Platzhalter verworfen', String(s.standIn || 0)],
        ['Fond ignoriert', String(s.rearIgnored)],
        ['Letztes Cover', lc ? lc.bytes + ' B, ' + headFormat(lc.head) + ' (' + lc.head + ')' : '–'],
        ['Empfangen', age(s.lastCoverAt)],
        ['Dekodiert', c.entries + ' im Speicher' + (c.lastDecodeMs ? ', zuletzt ' + c.lastDecodeMs + ' ms' : '')],
        ['Fehler', c.lastError ? c.lastError.kind + ' (' + c.lastError.head + ')' : 'keine'],
    ].concat(src.players ? (() => {
        const p = src.players.stats(), e = p.lastCoverError;
        // the cover file of a MediaPlayer source (Bluetooth): read or not, and why (folder and error code, no file name)
        return [
            ['Cover-Datei', p.counts.coverReads + ' gelesen, ' + p.counts.coverErrors + ' Fehler'],
            ['Datei-Fehler', e ? e.code + ' in ' + e.dir : 'keiner'],
            ['Datei zuletzt', p.lastCover ? p.lastCover.bytes + ' B aus ' + p.lastCover.dir + ', ' + age(p.lastCover.at) : '–'],
        ];
    })() : []);
}

/**
 * How the platform started this Node: its options (the app manager's), whether a full GC can be forced (global.gc,
 * --expose-gc) and the heap's limit. For the log and the System page.
 */
function nodeStart() {
    let lim = null;
    try { lim = require('v8').getHeapStatistics().heap_size_limit; } catch (e) { /* (no v8 module) */ }
    const a = process.execArgv && process.execArgv.length ? process.execArgv.join(' ') : 'ohne Optionen';
    return a + ' · gc() ' + (typeof global.gc === 'function' ? 'erzwingbar' : 'nicht erzwingbar') + (lim ? ' · Heap-Grenze ' + mb(lim) : '');
}

function systemRows(src, now) {
    const m = process.memoryUsage(), info = src.info;
    const rep = src.lastWrite;
    return [
        ['Version', String(info.version)],
        ['Laufzeit', dur(now - (info.startedAt || now))],
        ['Node', process.version + ' ' + process.arch],
        ['Node-Start', nodeStart()],
        ['Speicher', 'RSS ' + mb(m.rss) + ', Heap ' + mb(m.heapUsed) + ' / ' + mb(m.heapTotal) + (m.external != null ? ', extern ' + mb(m.external) : '')
            + (info.memPeak && info.memPeak.rss ? ', max RSS ' + mb(info.memPeak.rss) : '')],
    ].concat(info.hitch ? info.hitch(now) : [], [
        ['Bericht', rep ? (rep.ok ? rep.bytes + ' B, ' + Math.round((now - rep.at) / 1000) + ' s her' : 'Fehler: ' + rep.error) : 'noch nicht geschrieben'],
        ['Bericht-Datei', src.dir ? path.join(src.dir, 'diagnose.txt') : 'kein Datenordner'],
    ]);
}

/** -> [{ name, rows }] in NAMES order; forFile: no free text (the probe's rows show a title cut short on screen) */
function pages(src, now, forFile) {
    now = now || Date.now();
    return [
        { name: NAMES[0], rows: safeRows(() => sourceRows(src, now), 'Quelle') },
        { name: NAMES[1], rows: safeRows(() => coverRows(src, now), 'Cover') },
        { name: NAMES[2], rows: src.probe ? safeRows(() => src.probe.rows({ noText: !!forFile }), 'Probe') : [['Status', 'nicht aktiv (Demo oder keine SOME/IP)']] },
        { name: NAMES[3], rows: safeRows(() => systemRows(src, now), 'System') },
        { name: NAMES[4], rows: src.ambient ? safeRows(() => src.ambient.rows(), 'Ambiente') : [['Status', 'nicht geladen']] },
    ];
}

/** The pages as text: one block per page, "label: value" lines */
function text(ps, head) {
    const out = [head];
    ps.forEach((p, i) => {
        out.push('', '== ' + (i + 1) + '/' + ps.length + ' ' + p.name + ' ==');
        p.rows.forEach((r) => out.push(r[0] + ': ' + r[1]));
    });
    return out.join('\n') + '\n';
}

function stamp(t) {
    const d = new Date(t), z = (n) => (n < 10 ? '0' : '') + n;
    return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()) + ' ' + z(d.getHours()) + ':' + z(d.getMinutes()) + ':' + z(d.getSeconds());
}

/** Write diagnose.json and diagnose.txt (via a .tmp file and a rename each). */
function write(dir, src, fsMod, now) {
    const fs = fsMod || require('fs');
    now = now || Date.now();
    return new Promise((resolve) => {
        if (!dir) { resolve({ ok: false, bytes: 0, error: 'kein Datenordner', at: now }); return; }
        let ps, json;
        try {
            ps = pages(src, now, true);
            let brief = null;
            try { brief = src.probe && src.probe.brief ? src.probe.brief() : null; } catch (e) { brief = { error: String(e && e.message || e) }; }
            json = JSON.stringify({ v: 1, app: 'afterglow', version: src.info.version, at: stamp(now),
                pages: ps, probe: brief }, null, 1);
        } catch (e) {
            resolve({ ok: false, bytes: 0, error: String(e && e.message || e), at: now });
            return;
        }
        const txt = text(ps, 'Afterglow ' + src.info.version + ' · Diagnose · ' + stamp(now));
        const put = (name, data, next) => {
            const f = path.join(dir, name), tmp = f + '.tmp';
            fs.writeFile(tmp, data, (e) => {
                if (e) { next(e); return; }
                fs.rename(tmp, f, next);
            });
        };
        put('diagnose.json', json, (e1) => {
            if (e1) { resolve({ ok: false, bytes: 0, error: e1.code || String(e1), at: now }); return; }
            put('diagnose.txt', txt, (e2) => resolve(e2 ? { ok: false, bytes: 0, error: e2.code || String(e2), at: now }
                : { ok: true, bytes: Buffer.byteLength(json) + Buffer.byteLength(txt), error: null, at: now }));
        });
    });
}

/**
 * The probe's catalog summary kept in the data folder (probe.js scanCatalog: { load(cb), save(obj) }); probe.js
 * itself only reads. A missing or broken file loads as null; saving goes via a .tmp file and a rename.
 */
function catalogCache(dir, fsMod) {
    const fs = fsMod || require('fs');
    if (!dir) return null;
    const f = path.join(dir, 'catalog-summary.json');
    return {
        load(cb) { fs.readFile(f, 'utf8', (e, t) => { let v = null; try { v = e ? null : JSON.parse(t); } catch (e2) { v = null; } cb(v); }); },
        save(obj) { const tmp = f + '.tmp'; fs.writeFile(tmp, JSON.stringify(obj), (e) => { if (!e) fs.rename(tmp, f, () => {}); }); },
    };
}

module.exports = { nodeStart, pages, text, write, stamp, headFormat, catalogCache, NAMES, ROWS };
