'use strict';
/**
 * ambient_log.js - the ambient light's own log, for reading it after a drive: <dataDir>/afterglow_ambient.log, one JSON
 * line per event ({ t: ISO time, ms: since the app started, ev: kind, ... }). It holds every write to the BDC (bytes,
 * time it took, answer or refusal), the BDC's raw identity and module list, every round and fade, every decision (cover
 * id, palette, colours picked, settings, why) and the car's condition. No titles, no artists, no picture contents.
 * At MAX_BYTES it moves to .1 (one old file kept). Without a data dir it only counts.
 *
 *   createTrace(dir) -> trace(ev, fields)   trace.file, trace.count()
 */
const fs = require('fs');
const path = require('path');

const MAX_BYTES = 1024 * 1024;
const NAME = 'afterglow_ambient.log';

function createTrace(dir, opts) {
    const o = opts || {};
    const file = dir ? path.join(dir, NAME) : null;
    const t0 = Date.now(), max = o.maxBytes || MAX_BYTES;
    let n = 0, size = -1, failed = null;
    function trace(ev, fields) {
        n++;
        if (!file) return;
        let line;
        try { line = JSON.stringify(Object.assign({ t: new Date().toISOString(), ms: Date.now() - t0, ev: ev }, fields || {})) + '\n'; } catch (e) { return; }
        try {
            if (size < 0) size = fs.existsSync(file) ? fs.statSync(file).size : 0;
            if (size + line.length > max) { fs.renameSync(file, file + '.1'); size = 0; }
            fs.appendFileSync(file, line);
            size += line.length;
        } catch (e) { failed = String(e && e.code || e); }
    }
    trace.file = file;
    trace.count = () => n;
    trace.error = () => failed;
    return trace;
}

const hex = (u) => (u || []).map((b) => (b & 255).toString(16).toUpperCase().padStart(2, '0')).join(' ');

module.exports = { createTrace, hex, NAME, MAX_BYTES };
