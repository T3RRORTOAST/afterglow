'use strict';
/**
 * slice.js - long work in small slices, the page drawing on between them.
 *
 * The work is a generator that yields often (after each band of rows, each few MCUs of a JPEG). run() steps it
 * until budgetMs have passed, then gives the event loop a turn (setImmediate: the renderer's TICK, which asks for
 * the next frame, comes in as I/O and is answered before the next slice), and goes on. On the car a new cover's
 * decode (210-580 ms) and its four scenes (~250 ms each) ran in one piece each and the glow stood still meanwhile.
 *
 *   slice.run(gen, 6).then((value) => ...)   // value: what the generator returned; a throw rejects
 *   slice.drain(gen)                         // all at once (tests, the synchronous paths)
 */

function run(it, budgetMs, defer) {
    const later = defer || setImmediate;
    const budget = budgetMs > 0 ? budgetMs : 6;
    return new Promise((resolve, reject) => {
        const go = () => {
            const end = Date.now() + budget;
            let r;
            try {
                do { r = it.next(); } while (!r.done && Date.now() < end);
            } catch (e) { reject(e); return; }
            if (r.done) resolve(r.value);
            else later(go);
        };
        later(go);
    });
}

function drain(it) {
    let r = it.next();
    while (!r.done) r = it.next();
    return r.value;
}

module.exports = { run, drain };
