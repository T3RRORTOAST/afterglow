'use strict';
/**
 * chunks.js - puts HmiMediaState.coverArt pieces back together.
 *
 * Each message: { coverArt (bytes), offset, totalSize, coverArtId, trackId, sink }.
 * Pieces may come in any order and more than once; which bytes are there is tracked per byte in a bitmap.
 * A cover is identified by coverArtId:trackId:totalSize. A new key drops the half-finished one.
 */

const DEFAULT_MAX = 2 * 1024 * 1024;

/** Buffer | Uint8Array | number[] | base64 string | {type:'Buffer',data} -> Buffer, else null. */
function toBuf(x) {
    if (x === null || x === undefined) return null;
    if (Buffer.isBuffer(x)) return x;
    if (x instanceof Uint8Array) return Buffer.from(x.buffer, x.byteOffset, x.byteLength);
    if (Array.isArray(x)) return Buffer.from(x);
    if (typeof x === 'string') return Buffer.from(x, 'base64');
    if (typeof x === 'object' && Array.isArray(x.data)) return Buffer.from(x.data);
    return null;
}

/** FNV-1a over the bytes, as 8 hex digits (keeps ids apart when an HMI reuses coverArtIds). */
function hash(buf) {
    let h = 0x811c9dc5;
    for (let i = 0; i < buf.length; i++) {
        h ^= buf[i];
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    return ('0000000' + h.toString(16)).slice(-8);
}

class CoverAssembler {
    constructor(opts) {
        const o = opts || {};
        this.maxBytes = o.maxBytes > 0 ? o.maxBytes : DEFAULT_MAX;
        this.reset();
    }

    reset() {
        this.key = null;
        this.total = 0;
        this.buf = null;
        this.bits = null;
        this.filled = 0;
        this.done = false;
    }

    _begin(key, total) {
        this.key = key;
        this.total = total;
        this.buf = Buffer.alloc(total);
        this.bits = new Uint8Array((total + 7) >> 3);
        this.filled = 0;
        this.done = false;
    }

    /**
     * Feed one coverArt message.
     * -> { id, bytes } once when complete, { none: true } for totalSize 0,
     *    { tooBig: true, id } once per too large cover, otherwise null.
     */
    push(v) {
        if (!v || typeof v !== 'object') return null;
        const total = Number(v.totalSize);
        if (total === 0) { this.reset(); return { none: true }; }
        if (!(total > 0) || !isFinite(total) || Math.floor(total) !== total) return null;
        const key = String(v.coverArtId) + ':' + String(v.trackId) + ':' + total;
        if (total > this.maxBytes) {
            if (this.key === key) return null;
            this.reset();
            this.key = key;
            this.done = true;            // nothing to collect for this key
            return { tooBig: true, id: key };
        }
        const offset = v.offset === undefined || v.offset === null ? 0 : Number(v.offset);
        const bytes = toBuf(v.coverArt);
        if (!bytes || !bytes.length || !(offset >= 0) || Math.floor(offset) !== offset || offset >= total) return null;

        if (key !== this.key || !this.buf) this._begin(key, total);
        else if (this.done) {
            if (offset !== 0) return null;
            this._begin(key, total);     // the same cover is sent again: collect it again
        }

        const end = Math.min(total, offset + bytes.length);
        bytes.copy(this.buf, offset, 0, end - offset);
        const bits = this.bits;
        for (let i = offset; i < end; i++) {
            const m = 1 << (i & 7), j = i >> 3;
            if (!(bits[j] & m)) { bits[j] |= m; this.filled++; }
        }
        if (this.filled < total) return null;
        this.done = true;
        return { id: key + ':' + hash(this.buf), bytes: this.buf };
    }
}

module.exports = { CoverAssembler, toBuf, DEFAULT_MAX };
