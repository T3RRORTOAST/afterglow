'use strict';
/**
 * hmijob.js - runs the home-tile layout scan (hmi_scan.js) once, late and at low priority, and keeps its result.
 *
 *   const job = hmiJob({ dir, log, delayMs, hs?, fs?, hmi? });  job.start();
 *   job.state   'wartet' | 'läuft' | 'fertig' | 'aus Speicher' | 'Fehler' | 'kein HmiMain3D'
 *   job.report  the scan's report (or null), job.rows() -> rows for the diagnosis page (<= 12)
 *
 * The scan reads HmiMain3D (tens of MB) and the HMI's .pbw files: so it waits delayMs after the app's start and
 * runs only when dir/hmi_scan.json does not hold a result for this HmiMain3D (its size and time: hs.key). The
 * result is kept there, so later starts (and the report file) have it without reading the HMI again.
 */
const path = require('path');

const FILE = 'hmi_scan.json';

function hmiJob(o) {
    const hs = o.hs || require('./hmi_scan');
    const fs = o.fs || require('fs');
    const log = o.log || { info() {}, warn() {} };
    const hmi = o.hmi || process.env.MGU_HMI_BIN || hs.DEFAULTS.hmi;
    const job = { state: 'wartet', report: null, at: 0, progress: '' };
    const cacheFile = o.dir ? path.join(o.dir, FILE) : null;

    function readCache(key) {
        if (!cacheFile) return null;
        try {
            const c = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
            return c && c.key === key && c.report ? c.report : null;
        } catch (e) { return null; }
    }
    function writeCache(key, rep) {
        if (!cacheFile) return;
        const tmp = cacheFile + '.tmp';
        fs.writeFile(tmp, JSON.stringify({ key, report: rep }), (e) => {
            if (e) { log.warn('hmi scan: cache not written (' + (e.code || e) + ')'); return; }
            fs.rename(tmp, cacheFile, (e2) => { if (e2) log.warn('hmi scan: cache not written (' + (e2.code || e2) + ')'); });
        });
    }

    async function run() {
        let st;
        try { st = fs.statSync(hmi); } catch (e) { job.state = 'kein HmiMain3D'; return; }
        const key = hs.key(st);
        const cached = readCache(key);
        if (cached) { job.report = cached; job.state = 'aus Speicher'; job.at = Date.now(); return; }
        job.state = 'läuft';
        const t0 = Date.now();
        const rep = await hs.scan({ hmi, onProgress: (stage, n) => { job.progress = stage + (n != null ? ' ' + n : ''); } });
        job.report = rep; job.at = Date.now(); job.progress = '';
        job.state = rep && rep.ok ? 'fertig' : 'Fehler';
        log.info('hmi scan: ' + job.state + ' in ' + (Date.now() - t0) + ' ms' + (rep && rep.error ? ' (' + rep.error.code + ')' : ''));
        if (rep && (rep.ok || (rep.error && rep.error.code !== 'TIMEOUT'))) writeCache(key, rep);
    }

    job.start = () => {
        const h = setTimeout(() => { run().catch((e) => { job.state = 'Fehler'; log.warn('hmi scan: ' + (e && e.message || e)); }); }, o.delayMs == null ? 60000 : o.delayMs);
        if (h && h.unref) h.unref();
        return job;
    };
    job.run = run;
    job.rows = () => {
        const head = ['Scan', job.state + (job.state === 'läuft' && job.progress ? ' (' + job.progress + ')' : '')
            + (job.state === 'wartet' ? ' (startet 60 s nach App-Start)' : '')];
        if (!job.report) return [head];
        return [head].concat(hs.rows(job.report).slice(0, 11));
    };
    return job;
}

module.exports = { hmiJob, FILE };
