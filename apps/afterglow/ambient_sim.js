'use strict';
/**
 * ambient_sim.js - a body controller to talk to where there is no car (emulator, demo, tests): it answers like the
 * G23's BDC_G05 (capture 2026-11-11 of gs_ambient: 3 modules on LIN 1, 9 on LIN 2) and takes each write after
 * writeMs (default 200: as long as a write takes on the MGU). It keeps what each module shows: modules() ->
 * [{ bus, nad, loc, on, bright, rgb }], and every write in log (for the tests: when which module changed).
 *
 * It looks like a kit Diag to ambient_bdc.js: physical(target, sid, data, timeout, accept) -> Promise(UDS reply).
 */
const LAYOUT = {
    lin1: [0x0F, 0x0C, 0x04],
    lin2: [0x15, 0x17, 0x13, 0x1D, 0x03, 0x01, 0x08, 0x05, 0x02],
};
const READ = { DA5F: 'lin1', E3D1: 'lin2' }, WRITE = { DA5E: 'lin1', E3D1: 'lin2' };
const hex4 = (a, b) => ((a << 8) | b).toString(16).toUpperCase().padStart(4, '0');

function createSimBdc(o) {
    o = o || {};
    const clock = o.clock || { now: Date.now, setTimeout };
    const writeMs = o.writeMs != null ? o.writeMs : 200;
    const mods = {};
    Object.keys(LAYOUT).forEach((bus) => { mods[bus] = LAYOUT[bus].map((loc, i) => ({ bus, nad: i + 1, loc, on: false, bright: 0, rgb: [0, 0, 0] })); });
    const log = [];
    const later = (v, ms) => new Promise((res) => { if (ms > 0) clock.setTimeout(() => res(v), ms); else res(v); });

    function physical(target, sid, data) {
        if (target !== 0x40) return later(null, 50);
        if (sid === 0x22 && data[0] === 0xF1 && data[1] === 0x50) return later([0x62, 0xF1, 0x50, 0x0F, 0x26, 0x80], writeMs);
        const did = hex4(data[0], data[1]);
        if (sid === 0x22 && READ[did]) {
            const out = [0x62, data[0], data[1]];
            for (let i = 0; i < 26; i++) {
                const m = mods[READ[did]][i];
                out.push(m ? m.loc : 0xFF, 0, 0, 0, 0, 0, 0, 0, 0, 0);
            }
            return later(out, writeMs);
        }
        if (sid === 0x2E && WRITE[did] && data.length >= 9) {
            const list = mods[WRITE[did]], nad = data[2];
            if (o.refuseNad0 && nad === 0) return later([0x7F, 0x2E, 0x31], writeMs);
            const hit = nad === 0 ? list : list.filter((m) => m.nad === nad);
            if (!hit.length) return later([0x7F, 0x2E, 0x31], writeMs);
            return later(null, 0).then(() => {
                hit.forEach((m) => {
                    m.on = data[3] === 1;
                    m.bright = m.on ? data[4] : 0;
                    m.rgb = m.on ? [data[5], data[6], data[7]] : [0, 0, 0];
                    log.push({ at: clock.now(), bus: m.bus, nad: m.nad, loc: m.loc, on: m.on, rgb: m.rgb.slice(), all: nad === 0 });
                });
                return later([0x6E, data[0], data[1]], writeMs);
            });
        }
        return later([0x7F, sid, 0x11], writeMs);
    }

    return {
        physical,
        modules: () => [].concat(mods.lin1, mods.lin2).map((m) => Object.assign({}, m, { rgb: m.rgb.slice() })),
        log,
    };
}

module.exports = { createSimBdc, LAYOUT };
