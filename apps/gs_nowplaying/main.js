'use strict';
/**
 * gs_nowplaying - shows the song the head unit plays (Bluetooth and whatever the HMI shows as media):
 *   - a home-screen widget ("glass": blurred cover, sharp cover, title, artist, timeline),
 *   - a full-screen page (cover left, text and timeline right) with an idle mode for night drives.
 * Display only: nothing is sent to the car. Source: HmiMediaState[HMI_CID] (media.js), or demo data
 * where there is no SOME/IP (PC, emulator) or when the setting says so.
 *
 * Pictures: cover.js composes opaque scenes (blurred background, shadow, rounded cover) per cover and
 * layout; they go to the renderer with setImage only when they change. Text, timeline and buttons are
 * drawn live on top (tile.js, player.js). The log never holds titles, artists or picture contents.
 */
const mgu = require('./kit/mgu');
const { Recorder, setImage, play } = require('./kit/record');
const { Canvas } = require('./kit/canvas');
const { Media } = require('./media');
const { startDemo } = require('./demo');
const { Covers } = require('./cover');
const { sniff } = require('./decode');
const tile = require('./tile');
const P = require('./player');
const { drawDiag } = require('./diag');

const W = 1600, H = 520;                         // the app's logical page (software path, DIAG)
const ID = { TILE: 7101, AWAKE: 7102, IDLE: 7103, PREV_AWAKE: 7104, PREV_IDLE: 7105 };
const CCU = 'de.bmw.infotainment.controlelements.FrontCCU';
const STEP_MS = 500;                             // time step of frames that don't animate (same frame = not sent)
const HIDDEN_TILE_MS = 10000;                    // a placed widget that isn't showing: redrawn this rarely

/* ---------- controller events (FrontCCU.statusRotaryEncoderState, enums as numbers or names) ---------- */
const PUSH = { KEINE_BETAETIGUNG: 0, DREHGEBER_KURZ_GEDRUECKT: 1, DREHGEBER_LANG_GEDRUECKT: 2, UNWIRKSAM: 3, SIGNAL_UNGUELTIG: 15 };
const DEFL = { MITTELSTELLUNG: 0, NORD_KURZ_GEDRUECKT: 1, NORD_LANG_GEDRUECKT: 2, NORD_UNWIRKSAM: 3, OST_KURZ_GEDRUECKT: 4,
    OST_LANG_GEDRUECKT: 5, OST_UNWIRKSAM: 6, SUED_KURZ_GEDRUECKT: 7, SUED_LANG_GEDRUECKT: 8, SUED_UNWIRKSAM: 9,
    WEST_KURZ_GEDRUECKT: 10, WEST_LANG_GEDRUECKT: 11, WEST_UNWIRKSAM: 12, SIGNAL_UNGUELTIG: 15 };
const num = (v, names) => (typeof v === 'number' ? v : v !== null && v !== undefined && names[v] !== undefined ? names[v] : 15);

/**
 * One controller message -> what happened since the last one: { valid, turn, press, long, tilt }.
 * last: state kept between calls ({ pos, pb, df }).
 */
function ccuEvent(v, last) {
    const pb = num(v && v.frontRotaryEncoderPushButton, PUSH), df = num(v && v.frontRotaryEncoderDeflection, DEFL);
    const pos = v ? v.frontRotaryEncoderOperation : undefined;
    const ev = { valid: pb !== 15 || df !== 15, turn: 0, press: false, release: false, long: false, tilt: false, first: !last.seen };
    if (!ev.valid) return ev;
    last.seen = true;
    if (typeof pos === 'number') {
        if (typeof last.pos === 'number') {
            const d = ((pos - last.pos + 32768) & 0xffff) - 32768;
            if (Math.abs(d) <= 64) ev.turn = d;
        }
        last.pos = pos;
    }
    const down = pb === 1 || pb === 2, wasDown = last.pb === 1 || last.pb === 2;
    ev.press = down && !wasDown;
    ev.release = !down && wasDown;
    ev.long = pb === 2 && last.pb !== 2;
    ev.tilt = df !== 0 && df !== 15 && df !== last.df;
    last.pb = pb; last.df = df;
    return ev;
}

/** The model with the position on a STEP_MS grid: frames that don't animate stay identical between steps. */
function stepped(m) {
    if (typeof m.elapsedMs !== 'number') return m;
    const o = Object.assign({}, m);
    o.elapsedMs = Math.floor(m.elapsedMs / STEP_MS) * STEP_MS;
    return o;
}

/**
 * Scene slots: an image id holds the scene of one cover entry in one layout. set() uploads only when
 * that pair changes; copy() hands a slot's picture to another id (the previous cover, for the cross-fade).
 */
function Slots() {
    const held = {};
    return {
        key: (id) => (held[id] ? held[id].key : null),
        set(id, key, img) {
            if (held[id] && held[id].key === key) return false;
            held[id] = { key, img };
            setImage(id, img.w, img.h, img.data);
            return true;
        },
        copy(from, to) {
            const h = held[from];
            if (!h) { delete held[to]; return; }
            held[to] = h;
            setImage(to, h.img.w, h.img.h, h.img.data);
        },
        has: (id) => !!held[id],
    };
}

/** 'ffd8ff..' -> 'JPEG', '89504e47' -> 'PNG' (the first bytes of a cover, as hex) */
function headFormat(head) {
    const h = String(head || '').toLowerCase();
    return h.indexOf('ffd8ff') === 0 ? 'JPEG' : h.indexOf('89504e47') === 0 ? 'PNG' : 'unbekannt';
}

function rowsFor(media, covers, info) {
    const s = media.stats(), c = covers.stats(), now = Date.now();
    const age = (t) => (t ? Math.round((now - t) / 1000) + ' s her' : '–');
    const lc = s.lastCover;
    return [
        ['Version', info.version],
        ['Quelle', s.source === 'demo' ? 'Demo' : s.source === 'live' ? 'HmiMediaState (HMI_CID)' : '–'],
        ['Schnittstelle', s.iface === 'ok' ? 'erreichbar' : s.iface === 'missing' ? 'fehlt' : 'unbekannt'],
        ['Lied vorhanden', media.state().hasTrack ? 'ja' : 'nein'],
        ['Metadaten', s.meta + ' Meldungen, zuletzt ' + age(s.lastMetaAt)],
        ['Position', s.progress + ' Meldungen, zuletzt ' + age(s.lastProgressAt)],
        ['Cover-Teilstücke', s.chunks + ', fertig ' + s.covers + ', zu groß ' + s.tooBig + ', Fond ignoriert ' + s.rearIgnored],
        ['Letztes Cover', lc ? lc.bytes + ' B, ' + headFormat(lc.head) + ' (' + lc.head + '), ' + age(s.lastCoverAt) : '–'],
        ['Dekodiert', c.entries + ' im Speicher' + (c.lastDecodeMs ? ', zuletzt ' + c.lastDecodeMs + ' ms' : '')],
        ['Fehler', c.lastError ? c.lastError.kind + ' (' + c.lastError.head + ')' : 'keine'],
        ['Darstellung', info.mode()],
    ];
}

mgu.run({
    async start(ctx) {
        const { ui, settings, log } = ctx;
        const spec = ctx.spec || {};
        log.info('now playing ' + spec.version + ' starting');

        /* ---------- data ---------- */
        const media = new Media({ log });
        const covers = new Covers({ maxScenes: 4 });   // scenes are up to 1920x720 (5.5 MB each); the slots hold the shown ones
        setInterval(() => media.tick(), STEP_MS);

        const loops = [];
        const kick = () => loops.forEach((l) => { if (l && l.kick) l.kick(); });
        const adding = {};
        function addCover(c) {
            if (adding[c.id]) return;
            adding[c.id] = true;
            const t0 = Date.now(), fmt = sniff(c.bytes) || 'unknown';
            covers.add(c.id, c.bytes).then((e) => {
                if (e) delete adding[c.id];      // a failed one is not tried again
                if (e) log.info('cover: ' + c.bytes.length + ' B ' + fmt + ', ' + e.sharp.w + 'x' + e.sharp.h + ' in ' + (Date.now() - t0) + ' ms');
                else { const le = covers.stats().lastError; log.warn('cover: ' + c.bytes.length + ' B ' + fmt + ' not decoded (' + (le ? le.kind : '?') + ')'); }
                kick();
            }).catch((e) => log.warn('cover: ' + e));
        }
        media.on('cover', addCover);
        media.on('change', kick);

        /* ---------- source (after the listeners: the demo sends its first cover at once) ---------- */
        const demoSetting = settings.get('demo') || 'auto';
        const native = !!(ctx.signals && ctx.signals.hasNative && ctx.signals.hasNative());
        if (demoSetting === 'on' || (demoSetting === 'auto' && !native)) {
            startDemo(media, { setInterval, clearInterval, now: Date.now });
            log.info('source: demo (' + (native ? 'setting' : 'no SOME/IP here') + ')');
        } else {
            media.start(ctx.signals)
                .then(() => log.info('HmiMediaState: ' + media.state().iface))
                .catch((e) => log.warn('HmiMediaState: ' + e));
        }

        const slots = Slots();
        /** the cover entry to show for model m (null: neutral glass) and its key */
        const shownEntry = (m) => {
            if (!m.coverId) return null;
            const e = covers.get(m.coverId);
            if (!e && !adding[m.coverId]) {
                // a cover the 'cover' event did not bring (or that fell out of the cache): from media's bytes
                const bytes = media.cover(m.coverId);
                if (bytes) addCover({ id: m.coverId, bytes });
            }
            return e;
        };

        /* ---------- home-screen widget ---------- */
        const sw = spec.startWidget || { size: [384, 256], scale: 2, safe: [0.07, 0.14] };
        const TL = tile.geom(sw);
        const cellsSent = {};
        const tileDrawn = {};
        let tileRec = null, tileCv = null, tileBusy = false;
        function tileScene(m) {
            const e = shownEntry(m);
            const key = (e ? e.id : 'none') + '|' + TL.key;
            if (slots.key(ID.TILE) === key) return true;
            if (tileBusy) return slots.has(ID.TILE);
            tileBusy = true;
            setImmediate(() => {
                try { slots.set(ID.TILE, key, covers.scene(e, TL)); } catch (err) { log.error('tile scene', err); }
                tileBusy = false;
            });
            return slots.has(ID.TILE);
        }
        if (ctx.widget) {
            ctx.widget.loop(1, async (inst) => {
                const m = media.state();
                const cells = tile.cells(m, inst.big);
                const sent = cellsSent[inst.spawnId] || (cellsSent[inst.spawnId] = {});
                Object.keys(cells).forEach((k) => {
                    const v = JSON.stringify(cells[k][0]);
                    if (sent[k] === v) return;
                    sent[k] = v;
                    ctx.widget.set(inst.spawnId, k, cells[k][0], cells[k][1]);
                });
                if (!inst.big) return null;
                const now = Date.now();
                if (!inst.visible && tileDrawn[inst.spawnId] && now - tileDrawn[inst.spawnId] < HIDDEN_TILE_MS) return null;
                tileDrawn[inst.spawnId] = now;
                const ready = tileScene(m);
                if (!tileRec) { tileRec = new Recorder(TL.w, TL.h); tileCv = new Canvas(TL.w, TL.h); }
                tileRec.reset();
                tile.draw(tileRec, TL, stepped(m), ready ? ID.TILE : 0);
                play(tileRec.words(), tileCv);
                return tileCv;
            });
            ctx.widget.onChange((why) => log.info('widget ' + why));
        }

        /* ---------- full-screen page ---------- */
        const idleWanted = () => settings.get('idle') !== false;
        const player = new P.Player({ idle: idleWanted() });
        let full = false, grabbing = false, ccuT = 0;
        const ccuLast = {};
        const playerShown = () => ui.isVisible('PLAYER') && (!ui.hasFocus || ui.hasFocus('PLAYER'));
        const gpuFull = () => !!(ctx.display && ctx.display.active && ctx.display.active('PLAYER') && ctx.display.place && ctx.display.place.full);
        let pressAt = 0, pressWoke = false, longDone = false;
        function onInput(ev) {
            if (!ev.valid || !(ev.turn || ev.press || ev.release || ev.long || ev.tilt)) return;
            const now = Date.now();
            const woke = player.input(now);
            // long press (held 1 s, or the controller says so) while awake: the diagnosis page
            if (ev.press) { pressAt = now; pressWoke = woke; longDone = false; }
            const held = ev.long || (ev.release && pressAt && now - pressAt >= 1000);
            if (held && !pressWoke && !longDone) { longDone = true; ui.open('DIAG'); }
            if (ev.release) pressAt = 0;
            kick();
        }
        if (ctx.controller && ctx.controller.onInput) ctx.controller.onInput((v) => {
            // the renderer hands on only real events: the first one (no knob position to compare yet) is one too
            ccuT = Date.now();
            const ev = ccuEvent(v, ccuLast);
            if (ev.first && !ev.turn) ev.turn = 1;
            onInput(ev);
        });
        if (ctx.signals && ctx.signals.watch) {
            // the same events from the car's own SOME/IP copy, for when the renderer doesn't hand them on
            ctx.signals.watch(CCU, '1', {
                statusRotaryEncoderState: (v) => { if (Date.now() - ccuT > 1000 && playerShown()) onInput(ccuEvent(v, ccuLast)); },
            }, log).then((s) => log.info('controller ' + (s.error ? 'not subscribed: ' + s.error : 'subscribed')));
        }
        ui.onClick('BTN_DIAG', () => ui.open('DIAG'));
        // the controller to this page while it shows full-screen on the renderer (BACK and MENU still work)
        function sync() {
            const want = playerShown() && gpuFull();
            if (want !== grabbing) {
                grabbing = want;
                if (ctx.controller) ctx.controller.grab(want);
                if (want) player.input(Date.now());
                log.info('player ' + (want ? 'shown full-screen (controller held)' : 'not full-screen'));
            }
        }
        setInterval(sync, 200);
        if (ui.onFocus) ui.onFocus(() => sync());

        let sr = null, shownKey = null, sceneBusy = false;
        const actions = { press: () => { player.input(Date.now()); kick(); } };
        /** scenes for the cover to show in layouts LA/LI; the cross-fade starts once they are there */
        function playerScenes(m, LA, LI, now) {
            const e = shownEntry(m);
            const key = (e ? e.id : 'none') + '|' + LA.key;
            if (key === shownKey || sceneBusy) return;
            sceneBusy = true;
            setImmediate(() => {
                try {
                    const awake = covers.scene(e, LA), idle = covers.scene(e, LI);
                    const sameCover = shownKey && shownKey.split('|')[0] === key.split('|')[0];
                    if (shownKey && !sameCover) { slots.copy(ID.AWAKE, ID.PREV_AWAKE); slots.copy(ID.IDLE, ID.PREV_IDLE); }
                    slots.set(ID.AWAKE, key, awake);
                    slots.set(ID.IDLE, key + '|idle', idle);
                    if (!sameCover) player.cover(e ? e.id : 'none', Date.now());
                    shownKey = key;
                } catch (err) { log.error('player scene', err); }
                sceneBusy = false;
                kick();
            });
        }
        function renderPlayer() {
            const cv = ctx.canvas(W, H).clear('#000000');
            const pl = cv.place;
            const isFull = !!(pl && pl.full);
            if (isFull !== full) { full = isFull; log.info('player drawing: ' + (full ? 'GPU full screen' : 'software / standard')); }
            const now = Date.now();
            player.setIdleEnabled(full && idleWanted(), now);
            const w = full ? pl.w : W, h = full ? pl.h : H;
            const LA = P.layout(w, h, false), LI = P.layout(w, h, true);
            const m = media.state();
            playerScenes(m, LA, LI, now);
            const st = player.step(now);
            const ids = {
                cur: { awake: slots.has(ID.AWAKE) ? ID.AWAKE : 0, idle: slots.has(ID.IDLE) ? ID.IDLE : 0 },
                prev: st.xfade ? { awake: slots.has(ID.PREV_AWAKE) ? ID.PREV_AWAKE : 0, idle: slots.has(ID.PREV_IDLE) ? ID.PREV_IDLE : 0 } : null,
            };
            const model = st.animating ? m : stepped(m);
            if (full) {
                if (!sr || sr.w !== w || sr.h !== h) sr = new Recorder(w, h);
                sr.reset();
                P.draw(sr, LA, model, st, ids, actions);
                cv.xf(1, 0, 0).append(sr).xf();
            } else {
                P.draw(cv, LA, model, st, ids, actions);
            }
            return ui.image('PLAYER_GFX', cv);
        }
        loops.push(ctx.loop('PLAYER', 2, renderPlayer));

        /* ---------- diagnosis ---------- */
        const info = { version: spec.version || '?', mode: () => (full ? 'GPU-Vollbild' + (idleWanted() ? ', Ruhemodus an' : '') : 'Software (PNG), ohne Ruhemodus') };
        loops.push(ctx.loop('DIAG', 1, () => {
            const cv = ctx.canvas(W, H).clear('#0b0c10');
            drawDiag(cv, W, H, rowsFor(media, covers, info));
            return ui.image('DIAG_GFX', cv);
        }));

        log.info('now playing started');
    },
});

module.exports = { ccuEvent, stepped, headFormat };
