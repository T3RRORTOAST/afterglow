'use strict';
/**
 * widget-text.js - text for the home-screen widget's cells (mgu.js Widget.set).
 *
 * Without app.json startWidget "unicodeText": printable ASCII only, as before (the rest is dropped).
 * With it: ASCII text goes as Text; other text (ä, é, …) as on the app's own screens (hmi-text.js): through the
 * widget's string bundle - a slot SID_W_DYN_nnnn per spawn and cell (kit/tools/build.py writes the empty slots
 * into rhmiDataStartWidget) and the cell set to that StringId. BMW's own media tile shows umlauts on the half
 * tile; RHMI Text is no reliable Unicode transport on this firmware. If that fails (no bundle, no slot left, an
 * error): ä -> ae, é -> e, then ASCII.
 *
 *   const wt = new WidgetText({ unicode: true, log });
 *   wt.set(component, spawnId, cell, text) -> Promise
 */
const SLOTS = 48;                                    // = WIDGET_TEXT_SLOTS in kit/tools/build.py
const slotId = (n) => 'SID_W_DYN_' + ('0000' + n).slice(-4);
const FOLD = { 'ä': 'ae', 'ö': 'oe', 'ü': 'ue', 'Ä': 'Ae', 'Ö': 'Oe', 'Ü': 'Ue', 'ß': 'ss', '‘': "'", '’': "'", '‚': "'",
    '“': '"', '”': '"', '„': '"', '–': '-', '—': '-', '…': '...' };

/** printable ASCII only (the widget's Text cells before "unicodeText"; ° dropped as before) */
function ascii(s) { return String(s).replace(/°/g, '').replace(/[^\x20-\x7e]/g, ''); }
/** ä -> ae, é -> e, typographic quotes and dashes -> ASCII, then ASCII */
function fold(s) {
    return ascii(String(s).replace(/[äöüÄÖÜß‘’‚“”„–—…]/g, (c) => FOLD[c]).normalize('NFD').replace(/[̀-ͯ]/g, ''));
}

class WidgetText {
    constructor(opts) {
        const o = opts || {};
        this.unicode = !!o.unicode;
        this.log = o.log || { info() {}, warn() {} };
        this.slots = new Map();                      // 'spawnId/cell' -> slot id
        this.state = this.unicode ? 'unbekannt' : 'aus';
    }
    set(comp, spawnId, cell, value) {
        const text = String(value === null || value === undefined ? '' : value);
        const plain = (t) => Promise.resolve(comp.setValue(Number(spawnId), cell, t, 'Text'));
        if (!this.unicode) return plain(ascii(text));
        if (!/[^\x20-\x7e]/.test(text)) return plain(text);
        const fallback = (why) => {
            if (this.state !== 'ASCII') this.log.warn('widget text: Unicode nicht moeglich (' + why + '), ASCII');
            this.state = 'ASCII';
            return plain(fold(text));
        };
        const key = spawnId + '/' + cell;
        if (!this.slots.has(key)) {
            if (this.slots.size >= SLOTS) return fallback('keine Stelle frei');
            this.slots.set(key, slotId(this.slots.size));
        }
        let bundle = null;
        try { bundle = typeof comp.getStringBundle === 'function' ? comp.getStringBundle() : null; } catch (e) { bundle = null; }
        if (!bundle || typeof bundle.setStrings !== 'function') return fallback('kein StringBundle');
        const sid = this.slots.get(key), strings = {};
        strings[sid] = text;
        return Promise.resolve()
            .then(() => bundle.setStrings(strings))
            .then(() => comp.setValue(Number(spawnId), cell, sid, 'StringId'))
            .then(() => { if (this.state !== 'StringId') this.log.info('widget text: Unicode ueber StringId'); this.state = 'StringId'; })
            .catch((e) => fallback(String(e && e.message || e).slice(0, 80)));
    }
}

module.exports = { WidgetText, SLOTS, slotId, ascii, fold };
