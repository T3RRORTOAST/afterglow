'use strict';
/**
 * afterglow - shows the song the head unit plays (Bluetooth and whatever the HMI shows as media):
 * a full-screen page (cover left, text and timeline right) with an idle mode for night drives. (The home-screen
 * tile is gone since 0.6.0: drawing and pushing it as a PNG every second cost the page 60-140 ms each time.)
 * Sources: BMW's MediaPlayer per source (players.js: Bluetooth, CarPlay, USB - title, time, state and the cover
 * file) first, HmiMediaState[HMI_CID] (media.js) for the rest (radio ...), or demo data where there is no
 * SOME/IP (PC, emulator) or when the setting says so.
 *
 * Full screen on the renderer: touch (where the kit runs the screen) and the controller (held) work the
 * page. Any input wakes it from the idle mode; the first one while idle only wakes. Taps on the buttons,
 * turning moves a ring along prev / play / next, a press (released within 1 s) presses that one, a press
 * held 1 s opens the diagnosis, push left goes back. With the demo they switch songs and pause; with a
 * MediaPlayer source they go to it (sendButtonEvent PLAY / PAUSE / ITEM_PREV / ITEM_NEXT, setTime for the
 * time bar) - the only calls the app makes. HmiMediaState alone (radio ...) is display only.
 *
 * The diagnosis is drawn in the same screen (diag.js): its own HMI screen was taken by the HMI as a popup over
 * the player, which then came back over it (2026-12-05).
 *
 * Pictures: cover.js composes opaque scenes (blurred background, shadow, rounded cover) per cover and
 * layout; they go to the renderer with setImage only when they change. Text, timeline and buttons are
 * drawn live on top (player.js). The log never holds titles, artists or picture contents.
 */
const mgu = require('./kit/mgu');
const { Recorder, setImage, imageById } = require('./kit/record');
const { Media } = require('./media');
const { startDemo } = require('./demo');
const { Covers } = require('./cover');
const slice = require('./slice');
const { sniff } = require('./decode');
const P = require('./player');
const diagUi = require('./diag');
const { Players, MP, seekTarget } = require('./players');
const report = require('./report');
const { Probe } = require('./probe');
const { listSheet } = require('./kit/sheet');
const glow = require('./glow');
const view = require('./view');
const { ease } = require('./fmt');
const { Hitch, watchGc } = require('./hitch');
const lang = require('./lang');
const I = require('./img');
const tour = require('./tour');
const night = require('./night');
const AB = require('./ambient_bdc');
const { createAmbient } = require('./ambient');
const { createSimBdc } = require('./ambient_sim');
const { Diag } = require('./kit/diag');
const { createTrace } = require('./ambient_log');
const { headFormat } = report;

const W = 1600, H = 520;                         // the app's logical page (software path, DIAG)
/*
 * The page's pictures: two sets of ids, used in turn. A new cover goes into the other set, so the one shown so far
 * stays where it is for the cross-fade (no second upload of 11+ MB); once the fade is over, that set lets its
 * pictures go (Slots.drop) until the next cover.
 */
// (ca / ci: the fronts' opaque cores, cover.js front)
const PAIRS = [{ awake: 7102, idle: 7103, fa: 7106, fi: 7107, ca: 7110, ci: 7111 }, { awake: 7104, idle: 7105, fa: 7108, fi: 7109, ca: 7112, ci: 7113 }];
const CCU = 'de.bmw.infotainment.controlelements.FrontCCU';
const STEP_MS = 500;                             // time step of frames that don't animate (same frame = not sent)
const FLASH_MS = 150;                            // a pressed button lights up this long
const LONG_MS = 1000;                            // a press held this long opens the diagnosis
// the settings sheet's colours: calm, as the page (the kit's theme is the M red; the sections and texts in app.json).
// Black as the HMI's own back-arrow column at the left, which lies over the sheet (0.6.7 in the car: a dark grey
// round it showed where that column ends)
const SHEET_THEME = { bg: '#000000', text: '#eceef2', dim: '#8a8f99', sel: '#4c7fd6', accent: '#4c7fd6' };
const HMI_HEAD_PX = 100;                         // the HMI's header strip over the full screen, screen px (with a margin)
const HMI_COL_PX = view.TOUCH_X;                 // the HMI's column (home, back arrow) at the left, screen px: never the app's
const SHEET_W = 1280;                            // the settings list's column (page px), centred: not across the whole wide screen
const SETTINGS_TRIES = 10, SETTINGS_RETRY_MS = 150; // the settings sheet: tried again this often while the renderer isn't ready
const BUTTONS = ['prev', 'play', 'next'];        // the controller's ring, left to right
const AUTO_DARK_LUMA = 150;                      // "ink" auto: the dark ink on a cover at least this light (its mean luma, 0..255)
const MEM_SAMPLE_MS = 5000;                       // the highest RSS: sampled this often
const MEM_LOG_MS = 60000;                         // and logged this often
const SCENE_SLICE_MS = 6;                         // scene building per turn of the event loop (slice.js)
const PROBE_IDLE_MS = 30000;                     // the media probe stops this long after the diagnosis closed
const HMS = 'de.bmw.infotainment.hmi.hmimediastate.HmiMediaState';
const VEHICLE = 'de.bmw.infotainment.vehicle.Vehicle';        // statusDayNightChangeOver: the car's day or night
const REPORT_FIRST_MS = 90000;                   // the report file: first written this long after the start,
const REPORT_MS = 10 * 60000;                    // then this often (and every 10 s while the diagnosis shows)
const HMICTX = 'de.bmw.infotainment.hmi.hmicontext.HMIContext';   // currentDisplayLanguage: the page's language
const VCOND = 'de.bmw.infrastructure.VehicleCondition';     // ambient light: the car left hands the colour back
const AMBIENT_TICK_MS = 300;                     // the ambient light looks at the song and its settings this often

/* ---------- controller events (FrontCCU.statusRotaryEncoderState, enums as numbers or names) ---------- */
const PUSH = { KEINE_BETAETIGUNG: 0, DREHGEBER_KURZ_GEDRUECKT: 1, DREHGEBER_LANG_GEDRUECKT: 2, UNWIRKSAM: 3, SIGNAL_UNGUELTIG: 15 };
const DEFL = { MITTELSTELLUNG: 0, NORD_KURZ_GEDRUECKT: 1, NORD_LANG_GEDRUECKT: 2, NORD_UNWIRKSAM: 3, OST_KURZ_GEDRUECKT: 4,
    OST_LANG_GEDRUECKT: 5, OST_UNWIRKSAM: 6, SUED_KURZ_GEDRUECKT: 7, SUED_LANG_GEDRUECKT: 8, SUED_UNWIRKSAM: 9,
    WEST_KURZ_GEDRUECKT: 10, WEST_LANG_GEDRUECKT: 11, WEST_UNWIRKSAM: 12, SIGNAL_UNGUELTIG: 15 };
const num = (v, names) => (typeof v === 'number' ? v : v !== null && v !== undefined && names[v] !== undefined ? names[v] : 15);
// deflection -> direction pushed (short and long push)
const DIR = { 1: 'N', 2: 'N', 4: 'E', 5: 'E', 7: 'S', 8: 'S', 10: 'W', 11: 'W' };

/**
 * One controller message -> what happened since the last one: { valid, turn, press, release, long, tilt, dir }.
 * last: state kept between calls ({ pos, pb, df }).
 */
function ccuEvent(v, last) {
    const pb = num(v && v.frontRotaryEncoderPushButton, PUSH), df = num(v && v.frontRotaryEncoderDeflection, DEFL);
    const pos = v ? v.frontRotaryEncoderOperation : undefined;
    const ev = { valid: pb !== 15 || df !== 15, turn: 0, press: false, release: false, long: false, tilt: false, dir: null, first: !last.seen };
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
    if (ev.tilt) ev.dir = DIR[df] || null;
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
 * The cover entry the page's scenes show for model m: the decoded one (e), or - while m's cover is still being
 * decoded (~0.4 s on the car) - the one shown so far (held), not the empty glass: else a new song faded to the glass
 * and from there to its cover, two fades where one belongs. A cover that failed or is not there shows the glass.
 */
function sceneEntry(m, e, covers, held) {
    if (e || !m.coverId) return e || null;
    return covers.pending && covers.pending.has(m.coverId) ? held || null : null;
}

/**
 * Scene slots: an image id holds the scene of one cover entry in one layout. set() uploads only when
 * that pair changes; drop() lets a slot's picture go (also the kit's copy: imageById keeps no pixels for it).
 * A front (cover.js front: premultiplied, see-through, { x, y, w, h, data }) goes up with premul; img null
 * empties the slot. get(id): the picture held (a front's place on the page).
 */
function Slots() {
    const held = {};
    const up = (id, img) => setImage(id, img.w, img.h, img.data, img.x !== undefined ? { premul: true } : undefined);
    return {
        key: (id) => (held[id] ? held[id].key : null),
        set(id, key, img) {
            if (held[id] && held[id].key === key) return false;
            if (!img) { delete held[id]; return true; }
            held[id] = { key, img };
            up(id, img);
            return true;
        },
        drop(id) {
            if (!held[id]) return false;
            delete held[id];
            const im = imageById.get(id);
            if (im) im.data = null;          // (its ver stays: the next set() is a new version, uploaded again)
            return true;
        },
        has: (id) => !!held[id],
        get: (id) => (held[id] ? held[id].img : null),
    };
}

mgu.run({
    async start(ctx) {
        const { ui, settings, log } = ctx;
        const spec = ctx.spec || {};
        log.info('now playing ' + spec.version + ' starting');

        /* ---------- data ---------- */
        const media = new Media({ log });
        // what HmiMediaState sends also goes to the diagnosis' media probe (when it runs), to compare the sources
        let probe = null;
        [['onMeta', 'playerMetadata'], ['onProgress', 'trackProgress'], ['onCover', 'coverArt']].forEach((x) => {
            const orig = media[x[0]].bind(media);
            media[x[0]] = (v) => {
                if (probe && media.source === 'live') try { probe.feed(HMS, 'HMI_CID', x[1], v); } catch (e) { log.warn('probe feed: ' + e); }
                return orig(v);
            };
        });
        // scenes are up to 1920x720 (5.5 MB each), fronts ~2.5 MB: the cache holds the shown cover's four (awake, idle, two
        // fronts) and no more; the previous cover's stay in their slots only for the cross-fade
        const covers = new Covers({ maxScenes: 4 });

        /* ---------- language: the HMI's (HMIContext.currentDisplayLanguage), the setting, else English ---------- */
        let hmiLang = null, hmiRaw = null;               // what the HMI said (null: nothing yet)
        function applyLang() {
            const want = settings.get('language');
            const l = want === 'de' || want === 'en' ? want : hmiLang || settings.get('hmiLang') || 'en';
            const changed = lang.set(l);
            lang.localize(settings.schema);
            if (changed) log.info('language: ' + l + (want === 'de' || want === 'en' ? ' (setting)' : hmiLang ? ' (HMI)' : ' (last seen / default)'));
            return changed;
        }
        applyLang();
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
        if (native && ctx.signals && ctx.signals.watch) {
            ctx.signals.watch(HMICTX, 'HMI_CID', {
                currentDisplayLanguage: (v) => {
                    const l = lang.fromHmi(v), raw = JSON.stringify(v);
                    if (raw !== hmiRaw) { hmiRaw = raw; log.info('HMI language: ' + raw + ' -> ' + (l || '? (kept)')); }
                    if (!l) return;
                    hmiLang = l;
                    if (settings.get('hmiLang') !== l) settings.set('hmiLang', l);    // (the next start begins in it)
                    if (applyLang()) kick();
                },
            }, log).then((r) => { if (r.error) log.info('HMI language not available: ' + r.error); });
        }
        let demo = null;                                 // the demo's controls (null: the car's source)
        let players = null;                              // the car's MediaPlayer sources: shown first, they take the buttons
        if (demoSetting === 'on' || (demoSetting === 'auto' && !native)) {
            demo = startDemo(media, { setInterval, clearInterval, now: Date.now });
            log.info('source: demo (' + (native ? 'setting' : 'no SOME/IP here') + ')');
        } else {
            media.start(ctx.signals)
                .then(() => log.info('HmiMediaState: ' + media.state().iface))
                .catch((e) => log.warn('HmiMediaState: ' + e));
            players = new Players({ signals: ctx.signals, log });
            players.on('change', (snap) => media.onPlayer(snap));
            players.on('cover', (c) => media.onPlayerCover(c));
            players.onRaw = (inst, f, v) => { if (probe) try { probe.feed(MP, inst, f, v); } catch (e) { log.warn('probe feed: ' + e); } };
            players.start().catch((e) => log.warn('mediaplayer: ' + e));
        }

        const slots = Slots();
        let heldEntry = null;                            // the cover entry the page shows (its scenes are up)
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

        /* ---------- full-screen page ---------- */
        const idleWanted = () => settings.get('idle') !== false;
        // the settings (app.json): idle after n s, the controls right or left of the cover
        const idleAfterMs = () => { const v = Number(settings.get('idleAfter')); return (v > 0 ? v : 8) * 1000; };
        /*
         * "Customise player" (app.json group): the overlay's ink - light, dark, or by the cover (auto: dark on a light
         * cover; for the scenes of a new cover its own, for the overlay the cover shown) - and what it draws (show…).
         */
        /*
         * The night mode (night.js): at night bright tones darker, the dark ones as they are. "auto" (default) follows the
         * car's own day/night verdict (SOME/IP, carNight: null while not known = day).
         */
        let carNight = null, carNightAt = 0;
        const nightNow = () => carNight === true;
        const nightLevel = () => night.level(settings.get('nightMode'), settings.get('nightStrength'), nightNow());
        const inkFor = (e) => {
            const v = settings.get('ink') || 'auto';     // (the default: by the cover)
            if (v === 'dark') return 'dark';
            if (v === 'auto' && nightLevel()) return 'light';   // at night no light plane under a light cover (it dazzles)
            if (v !== 'auto' || !e || !e.base) return 'light';
            if (e.luma === undefined) { const a = I.average(e.base); e.luma = 0.299 * a[0] + 0.587 * a[1] + 0.114 * a[2]; }
            return e.luma >= AUTO_DARK_LUMA ? 'dark' : 'light';
        };
        const showOpts = () => ({ title: settings.get('showTitle') !== false, artist: settings.get('showArtist') !== false,
            album: settings.get('showAlbum') !== false, time: settings.get('showTime') !== false, buttons: settings.get('showButtons') !== false });
        const buttonsShown = () => settings.get('showButtons') !== false;
        const layoutOpts = (e) => ({ design: settings.get('design') || 'klassik', side: settings.get('side') === 'left' ? 'left' : 'right',
            ink: inkFor(e === undefined ? heldEntry : e), show: showOpts(), night: nightLevel() });
        // the view (setting "view", view.js): the full screen (the default) or the page below the HMI's own header (it draws nothing there)
        const viewMode = () => view.mode(settings.get('view'));
        /** the kit's header in view "oem" (display.setHeader): Player, Settings; DEMO beside them while the demo plays */
        let headInfo = null, headKey = '';
        function headerInfo() {
            const demoOn = !!(lastModel && lastModel.source === 'demo');
            const key = lang.t('Player') + '|' + lang.t('Settings') + '|' + demoOn;
            if (key !== headKey) {
                headKey = key;
                headInfo = { tabs: [lang.t('Player'), lang.t('Settings')], sel: 0, settings: 1, badges: demoOn ? [{ text: 'DEMO', color: 'warn' }] : [] };
            }
            return headInfo;
        }
        /** the middle of the header's Settings tab (screen px; before the header was drawn once: about where it goes) */
        function settingsTabX() {
            const d = ctx.display, t = d && (d.tabs || []).find((q) => q.i === 1), pl = d && d.place;
            return t ? (t.x + t.w / 2) * ((pl && pl.scale) || 1) + ((pl && pl.ox) || 0) : 440;
        }
        const player = new P.Player({ idle: idleWanted(), idleMs: idleAfterMs() });
        let settingsOpen = false;                        // the settings list is drawn over the page (kit sheet)
        /*
         * The quick tour (tour.js) over the player on the first start (hidden setting "tourSeen"; "Show quick tour again"
         * in the settings unsets it): where the settings
         * and the diagnosis are. Only on the renderer's full screen; a tap or the controller closes it (a tap on one
         * of its two marks, or the controller pushed up, opens that page too).
         */
        let tourShown = false, tourDone = false;
        // each view has its tour, seen apart (the view under the HMI's header: the cover is the settings): switched to
        // it, its tour comes once, the full screen's keeps its corners
        const tourKey = () => (viewMode() === 'oem' ? 'tourOemSeen' : 'tourSeen');
        const tourWanted = () => !tourDone && settings.get(tourKey()) !== true;
        /** "Show quick tour again" (settings, General): "seen" forgotten, the settings close, the tour over the player */
        function tourAgain() {
            log.info('tour: again (settings)');
            settings.set(tourKey(), false);
            tourDone = false;
            return 'close';
        }
        function closeTour(then) {
            if (tourDone) return;
            tourDone = true; tourShown = false;
            settings.set(tourKey(), true);
            log.info('tour: closed' + (then ? ' -> ' + then : ''));
            player.input(Date.now());
            if (then === 'settings') openSettings();
            else if (then === 'diag') openDiag();
            kick();
        }
        let ambTraceRef = null;                          // (the ambient log, once it is made further down)
        settings.onChange((key, v) => {
            log.info('setting: ' + key + ' = ' + v);
            if (String(key).indexOf('ambient') === 0 && ambTraceRef) ambTraceRef('setting', { key: key, value: v });
            if (key === 'language') applyLang();
            if ((key === 'tourSeen' || key === 'tourOemSeen') && v === false) tourDone = false;     // (unset - the emulator's panel: the tour again)
            if (key === 'view') tourDone = false;                          // the other view: its own tour, if not seen yet
            kick();
        });
        let full = false, grabbing = false, ccuT = 0;
        // each source keeps its own last state: both report the same knob, a change seen by one is not one for the other
        const ccuLast = {}, sigLast = {};
        // the renderer hands the controller on (the HMI's controller gate is loaded): the car's own copy is not needed then
        const gateOn = () => !!(ctx.display && ctx.display.gpu && ctx.display.gpu.info && ctx.display.gpu.info.controller);
        let directSeen = false, sigWokeAt = 0;           // a renderer event in this grab; the car's copy woke the page then
        const playerShown = () => ui.isVisible('PLAYER') && (!ui.hasFocus || ui.hasFocus('PLAYER'));
        const gpuFull = () => !!(ctx.display && ctx.display.active && ctx.display.active('PLAYER') && ctx.display.place && ctx.display.place.full);
        let pressAt = 0, pressWoke = false, pressRing = false, longDone = false, longTimer = null;
        let focusI = 1, ringOn = false, flash = null;    // the controller's ring (on play at first), the last press { key, at }
        // the diagnosis in this screen: its page, the controller's ring on its buttons (prev, next, close)
        const DIAG_KEYS = ['diag_prev', 'diag_next', 'diag_close'];
        let diagOn = false, diagPage = 0, diagFocus = 1, diagShownAt = 0;

        const BTN = { prev: 'ITEM_PREV', next: 'ITEM_NEXT' };
        /** A button was pressed (tap or controller): light it up; the demo or the shown MediaPlayer source follows. */
        function control(key) {
            if (key === 'settings') { openSettings(); return; }
            flash = { key, at: Date.now() };
            setTimeout(kick, FLASH_MS + 20);             // (the frame without the highlight)
            if (demo) {
                if (key === 'prev') demo.prev(); else if (key === 'next') demo.next(); else demo.toggle();
                log.info('control: ' + key + ' (demo)');
            } else {
                const m = media.state();
                if (!players || !m.controllable) { log.info('control: ' + key + ' (keine steuerbare Quelle: ' + m.via + ')'); kick(); return; }
                // prev / next: the source's buttons; play: pause = mute the main sink, as the volume knob (players.js)
                const btn = BTN[key];
                if (key === 'play') media.expectPaused(!m.paused);    // shown at once
                (btn ? players.button(btn) : players.pause(!m.paused)).then((v) => {
                    const sent = btn || (players.lastCall ? players.lastCall.what : '?');
                    log.info('control: ' + key + ' -> ' + sent + ' ' + v);
                    if (v !== 'OK' && key === 'play') media.expectPaused(m.paused);   // back to what the source says
                    kick();
                });
            }
            kick();
        }
        /**
         * The settings, drawn over the page by the renderer (kit sheet.js: the knob and touch go to the list until
         * Fertig, which goes back to the player). The HMI's own settings screen only without a renderer.
         *
         * 0.6.2 in the car opened the HMI's screen over the player once instead (when the kit refused the sheet):
         * the app name and that screen's title over each other, its back arrow to the app list. Now, with a
         * renderer: the player was pressed, so it is in front - an HMI report that says otherwise (covered by a
         * popup, its settings screen shown) is out of date and set right; a renderer not ready yet is tried again
         * for 1.5 s; the HMI's screen never. Why the sheet could not open is logged.
         */
        let settingsRetry = null;
        /**
         * The sheet's head (title, Fertig) in page px: below the HMI's own header strip (home, app name, status
         * icons), which lies over the full-screen surface. 0.6.3 drew it under that strip: no Fertig to be seen.
         */
        function sheetTop() {
            const pl = ctx.display && ctx.display.place;
            if (!pl || !pl.full || !(pl.scale > 0)) return 46;
            return Math.max(46, Math.ceil((HMI_HEAD_PX - pl.oy) / pl.scale) - 8);
        }
        function openSettings(tries) {
            if (settingsOpen) return;
            clearTimeout(settingsRetry); settingsRetry = null;
            const sh = listSheet(settings, lang.t('Settings'), { version: spec.version, heading: true, theme: SHEET_THEME, top: sheetTop, width: SHEET_W,
                words: { Done: lang.t('Done'), Back: lang.t('Back'), Version: lang.t('Version') },
                fonts: { text: 'np_label', bold: 'np_bold' },        // (the kit's own fonts have no umlauts)
                actions: { tourAgain: tourAgain } });
            sh.settings = true;                                  // (the header's Settings tab lit while it is open)
            sh.onClose = () => { settingsOpen = false; player.input(Date.now()); log.info('settings: closed'); kick(); };
            ringOn = false;
            const tryOpen = () => !!(ctx.sheet && ctx.sheet(sh));
            const d = ctx.display;
            const why = () => (d ? ['ready ' + !!(d.gpu && d.gpu.ready), 'blocked ' + !!d.blocked, 'shown ' + ui.isVisible('PLAYER'),
                'focus ' + (!ui.hasFocus || ui.hasFocus('PLAYER')), 'hmi settings ' + ui.isVisible('SETTINGS')].join(', ') : 'no display');
            let ok = tryOpen();
            if (!ok && ui.isVisible('PLAYER')) {
                const stale = [];
                if (ui.isVisible('SETTINGS') && ui._setVisible) { stale.push('settings screen shown'); ui._setVisible('SETTINGS', false); }
                if (ui.hasFocus && !ui.hasFocus('PLAYER') && ui._setFocus) { stale.push('covered'); ui._setFocus('PLAYER', true); }
                if (stale.length) {
                    log.info('settings: the player was pressed, so it is in front; the HMI said ' + stale.join(', ') + ' - set right');
                    ok = tryOpen();
                }
            }
            if (ok) { settingsOpen = true; log.info('settings: open'); kick(); return; }
            if (d && d.gpu) {
                const n = (tries || 0) + 1;
                if (n === 1) log.info('settings: no sheet yet (' + why() + '), trying again');
                if (n <= SETTINGS_TRIES) settingsRetry = setTimeout(() => openSettings(n), SETTINGS_RETRY_MS);
                else log.warn('settings: no sheet after ' + SETTINGS_TRIES + ' tries (' + why() + '); not the HMI\'s screen over the player');
                return;
            }
            log.info('settings: the HMI\'s screen (no renderer)');
            if (ui.open) Promise.resolve(ui.open('SETTINGS')).catch((e) => log.warn('settings: ' + e));
        }
        function openDiag() { longDone = true; diagOn = true; diagShownAt = 0; ringOn = false; log.info('diagnosis: open'); kick(); }
        function closeDiag() { diagOn = false; player.input(Date.now()); log.info('diagnosis: closed'); kick(); }
        function turnPage(d) { const n = report.NAMES.length; diagPage = (diagPage + d + n) % n; diagShownAt = 0; kick(); }
        function diagKey(key) { if (key === 'diag_prev') turnPage(-1); else if (key === 'diag_next') turnPage(1); else if (key === 'diag_close') closeDiag(); }
        /** A controller event while the diagnosis shows: turn = the ring, press = its button, held / push left = close. */
        function diagInput(ev, direct, now) {
            const act = !!direct && grabbing;
            if (act) {
                if (ev.turn && ringOn) diagFocus = Math.max(0, Math.min(DIAG_KEYS.length - 1, diagFocus + (ev.turn > 0 ? 1 : -1)));
                ringOn = true;
                if (ev.dir === 'W') { closeDiag(); return; }
            }
            if (ev.press) {
                pressAt = now; longDone = false;
                clearTimeout(longTimer);
                const at = now;
                longTimer = setTimeout(() => { if (pressAt === at && !longDone) { longDone = true; closeDiag(); } }, LONG_MS);
            }
            const held = ev.long || (ev.release && pressAt && now - pressAt >= LONG_MS);
            if (held && !longDone) { longDone = true; closeDiag(); }
            else if (act && ev.release && pressAt && !longDone) diagKey(DIAG_KEYS[diagFocus]);
            if (ev.release) { pressAt = 0; clearTimeout(longTimer); }
            kick();
        }
        /**
         * A controller event. direct: from the renderer while we hold the controller (the page's buttons are
         * then ours); the car's own SOME/IP copy only wakes the page and opens the diagnosis (the HMI may have
         * the knob too then).
         */
        function onInput(ev, direct) {
            if (!ev.valid || !(ev.turn || ev.press || ev.release || ev.long || ev.tilt)) return;
            if (settingsOpen) return;                    // the settings list has the controller
            if (tourShown) {                             // the quick tour: any use of the controller closes it (up: the settings)
                if (ev.turn || ev.press || ev.long || ev.dir) closeTour(ev.dir === 'N' ? 'settings' : null);
                return;
            }
            const now = Date.now();
            let woke = player.input(now);
            if (!direct && woke) sigWokeAt = now;
            // the same press or turn from the renderer just after the car's copy woke the page: it only wakes too
            else if (direct && now - sigWokeAt < 300) woke = true;
            if (diagOn) { diagInput(ev, direct, now); return; }
            const act = !!direct && grabbing;
            // the controller shows where it is: the first event (or one that wakes) only brings the ring up
            const ringWas = ringOn && !woke;
            if (act) ringOn = true;
            if (ev.press) {
                pressAt = now; pressWoke = woke; pressRing = ringWas; longDone = false;
                clearTimeout(longTimer);
                const at = now;
                // held 1 s (the controller may never say "long"): the diagnosis, while still down
                if (!woke) longTimer = setTimeout(() => { if (pressAt === at && !longDone && !pressWoke) { openDiag(); kick(); } }, LONG_MS);
            }
            // long press (held 1 s, or the controller says so) while awake: the diagnosis page
            const held = ev.long || (ev.release && pressAt && now - pressAt >= LONG_MS);
            if (held && !pressWoke && !longDone) openDiag();
            if (act && !woke && !buttonsShown()) {
                // the buttons left out ("Customise player"): no ring; a press plays or pauses, up the settings, left back
                ringOn = false;
                if (ev.dir === 'N') { log.info('player: settings (controller pushed up)'); openSettings(); }
                if (ev.dir === 'W') { log.info('player: back (controller pushed left)'); if (ui.close) Promise.resolve(ui.close('PLAYER')).catch((e) => log.warn('back: ' + e)); }
                if (ev.release && pressAt && !pressWoke && !longDone) control('play');
            } else if (act && !woke) {
                if (ev.turn && ringWas) focusI = Math.max(0, Math.min(BUTTONS.length - 1, focusI + (ev.turn > 0 ? 1 : -1) * Math.min(Math.abs(ev.turn), BUTTONS.length)));
                if (ev.dir === 'N') { log.info('player: settings (controller pushed up)'); openSettings(); }
                if (ev.dir === 'W') { log.info('player: back (controller pushed left)'); if (ui.close) Promise.resolve(ui.close('PLAYER')).catch((e) => log.warn('back: ' + e)); }
                if (ev.release && pressAt && !pressWoke && pressRing && !longDone) control(BUTTONS[focusI]);
            }
            if (ev.release) { pressAt = 0; clearTimeout(longTimer); }
            kick();
        }
        if (ctx.controller && ctx.controller.onInput) ctx.controller.onInput((v) => {
            // the renderer hands on only real events: the first one (no knob position to compare yet) is one too
            ccuT = Date.now();
            if (grabbing) directSeen = true;
            const ev = ccuEvent(v, ccuLast);
            if (ev.first && !ev.turn && !ev.press && !ev.tilt) ev.turn = 1;
            onInput(ev, true);
        });   // (app.json "controller": "app": also where the kit runs the screen - our own ring, long press, back)
        if (ctx.signals && ctx.signals.watch) {
            // the same events from the car's own SOME/IP copy, for when the renderer doesn't hand them on
            ctx.signals.watch(CCU, '1', {
                statusRotaryEncoderState: (v) => {
                    const ev = ccuEvent(v, sigLast);
                    // (while we hold it and the gate is there every event comes from the renderer as well: counted once)
                    if (grabbing && (gateOn() || directSeen)) return;
                    if (Date.now() - ccuT > 1000 && playerShown()) onInput(ev, false);
                },
            }, log).then((s) => log.info('controller ' + (s.error ? 'not subscribed: ' + s.error : 'subscribed')));
        }
        if (ctx.signals && ctx.signals.watch) {
            // the car's day or night (read only): the night mode's "auto"
            ctx.signals.watch(VEHICLE, '1', {
                statusDayNightChangeOver: (v) => {
                    const was = carNight;
                    carNight = night.fromSignal(v, carNight);
                    carNightAt = Date.now();
                    if (carNight !== was) { log.info('day/night: ' + (carNight === true ? 'night' : carNight === false ? 'day' : 'not known')); kick(); }
                },
            }, log).then((s) => log.info('day/night ' + (s.error ? 'not subscribed: ' + s.error : 'subscribed')));
        }
        /*
         * Ambient light by the cover (setting "ambient", off by default; ambient.js): the shown song's cover colours on
         * the car's ambient lighting, through the body controller. Also while another screen shows: the cover is
         * decoded for the player anyway. The link to the BDC is made only once the setting is on; without a car (PC,
         * emulator) or with demo data a simulated BDC takes the writes (the G23's 12 modules), never the car.
         */
        const ambTrace = createTrace(ctx.dataDir || null);       // afterglow_ambient.log: every write, round and decision
        ambTraceRef = ambTrace;
        const ambWriter = AB.createWriter({ log, trace: ambTrace });
        let ambLinked = false;
        function ambLink() {
            if (ambLinked) return;
            ambLinked = true;
            ambTrace('start', { version: spec.version, native: native, demo: !!demo, zones: settings.get('ambientZones'),
                fade: settings.get('ambientFade'), grey: settings.get('ambientGrey'), bright: settings.get('ambientBright') });
            if (!native || demo) {
                ambWriter.setDiag(createSimBdc({}));
                log.info('ambient: simulated BDC (' + (native ? 'demo data' : 'no SOME/IP here') + ')');
                return;
            }
            const d = new Diag(ctx.signals, log);
            d.quiet = true; d.busyLog = false;
            d.init().then(() => {
                ambTrace('link', { ok: !!d.p, available: d.available, error: d.error || null });
                if (d.p) { ambWriter.setDiag(d); log.info('ambient: TASU link ready'); } else log.warn('ambient: no TASU link (' + d.error + ')');
            });
        }
        const ambient = createAmbient({ settings, media, log, writer: ambWriter, trace: ambTrace,
            coverFor: (m) => shownEntry(m),
            paletteOf: (e) => { if (!e.pal) e.pal = glow.palette(e.sharp); return e.pal; } });
        const ambTimer = setInterval(() => {
            if (settings.get('ambient') === 'bdc') ambLink();
            if (ambWriter.hasDiag()) ambient.tick();
        }, AMBIENT_TICK_MS);
        if (ambTimer.unref) ambTimer.unref();
        if (native && ctx.signals && ctx.signals.watch) {
            ctx.signals.watch(VCOND, '1', { VehicleCondition: (v) => ambient.vehicle(v) }, log)
                .then((r) => log.info('vehicle condition ' + (r && r.error ? 'not subscribed: ' + r.error : 'subscribed')));
        }
        ui.onClick('BTN_DIAG', () => (diagOn ? closeDiag() : openDiag()));
        // the controller to this page while it shows full-screen on the renderer (BACK and MENU still work)
        function sync() {
            const want = playerShown() && gpuFull();
            if (want !== grabbing) {
                grabbing = want;
                directSeen = false;
                if (ctx.controller) ctx.controller.grab(want);
                if (want) player.input(Date.now());
                log.info('player ' + (want ? 'shown full-screen (controller held)' : 'not full-screen'));
            }
        }
        setInterval(sync, 200);
        if (ui.onFocus) ui.onFocus(() => sync());

        // shownWH: the size the shown scenes were built for (another one: not drawn)
        let sr = null, shownKey = null, shownWH = null, sceneBusy = false;
        let cur = 0, prevHeld = false;                   // PAIRS[cur]: the shown cover's ids; the other set: the previous one (while held)
        /*
         * The moving glow (setting "glow": off / calm / lively; glow.js): only on the renderer's full screen in its own
         * dialect with see-through pixmaps (the cover goes over the glow again as a front, cover.js). Its frame rate:
         * "glowFps" 60 (the renderer's own, no cap) or 30 (the renderer's ticks capped).
         */
        const glowSetting = () => { const g = settings.get('glow'); return g === 'calm' || g === 'lively' ? g : null; };
        const glowCan = () => { const g = ctx.display && ctx.display.gpu; return !!(g && g.native && g.pixmaps); };
        const glowTime = glow.clock();                   // the clouds' time: no jump after a stalled frame (glow.js clock)
        // the stutter meter (hitch.js): ticks from the renderer, the page's answer, the Node's garbage collections
        const meter = new Hitch({ log });
        if (!watchGc(meter)) log.info('stutter meter: no GC observer (perf_hooks) in this Node');
        let meterGpu = null;
        function meterHook() {
            const g = ctx.display && ctx.display.gpu;
            if (!g || g === meterGpu || typeof g.prependListener !== 'function') return;
            meterGpu = g;
            g.prependListener('tick', (n, ms) => meter.tick(n, ms));      // (before the kit draws the frame for it)
        }
        let pal = null, prevPal = null, palId = null;     // the shown cover's colours, the previous one's (cross-fade)
        let palShown = null;                             // the glow's colours in the last frame (mid-fade: the mix)
        let fpsSent = null;
        function glowFps(on) {
            const g = ctx.display && ctx.display.gpu;
            const n = on && String(settings.get('glowFps')) === '30' ? 30 : 0;
            if (!g || !g.fps || n === fpsSent) return;
            fpsSent = n;
            g.fps(n);
            log.info('renderer frame cap: ' + (n ? n + ' fps' : 'none (display rate)'));
        }
        // a tap on a button (the kit runs the screen: it hands taps on the page's targets here); the first one while idle only wakes
        const actions = {
            press: (key) => {
                const woke = player.input(Date.now());
                ringOn = false;                          // a finger: no controller ring
                if (diagOn) { if (DIAG_KEYS.indexOf(key) >= 0) diagKey(key); kick(); return; }
                if (!woke && grabbing) {
                    if (key === 'diag') openDiag();
                    else if (key === 'settings') openSettings();
                    else if (BUTTONS.indexOf(key) >= 0) { focusI = BUTTONS.indexOf(key); control(key); }
                }
                kick();
            },
        };
        // a tap elsewhere on the page wakes it
        if (ctx.onTap) ctx.onTap(() => { if (tourShown) { closeTour(); return; } player.input(Date.now()); ringOn = false; kick(); });
        // the header's tabs (view "oem", display.setHeader): Settings opens them (from the quick tour too); Player: the kit
        // has closed what was over the page
        if (ctx.onTab) ctx.onTab((i) => {
            player.input(Date.now());
            if (i === 1) { if (tourShown) closeTour('settings'); else openSettings(); }
            kick();
        });
        /*
         * Seeking: a finger put on the time bar of an awake page and dragged moves the knob (the time follows);
         * let go, the song goes there (the demo, or setTime on a MediaPlayer source; HmiMediaState alone: not). A finger on
         * an idle page only wakes it (the kit's tap does that), so the bar is not taken then.
         */
        let scrub = null, lastPl = null, lastRect = null, lastModel = null;     // scrub: { ms } while dragged; lastRect: the page's (view.rect)
        function barMs(x, y, down) {
            const pl = lastPl, m = lastModel;
            if (!pl || !m || !m.hasTrack || !(m.totalMs > 0)) return null;
            const R = lastRect || { x: 0, y: 0, w: pl.w, h: pl.h };
            const s = pl.scale || 1, sx = x * s + (pl.ox || 0) - R.x, sy = y * s + (pl.oy || 0) - R.y;
            const L = P.layout(R.w, R.h, false, layoutOpts());
            const f = down ? P.barHit(L, sx, sy) : P.barFrac(L, sx, sy);
            return f === null ? null : Math.round(f * m.totalMs);
        }
        function seek(ms) {
            if (demo && demo.seek) { demo.seek(ms / 1000); log.info('control: seek (demo)'); return; }
            if (!players || !media.state().controllable) { log.info('control: seek (keine steuerbare Quelle: ' + media.state().via + ')'); return; }
            media.seekTo(seekTarget(ms));                // shown at once (where it is sent: 0:00 -> 0:01, players.js)
            players.seek(ms).then((v) => { log.info('control: seek -> setTime ' + v); kick(); });
        }
        if (ctx.onTouch) ctx.onTouch((phase, x, y) => {
            const now = Date.now();
            if (phase === 1) {
                if (diagOn || settingsOpen || tourShown || !grabbing || player.step(now).idle > 0) return false;
                const ms = barMs(x, y, true);
                if (ms === null) return false;
                player.input(now); ringOn = false;
                scrub = { ms };
                kick();
                return true;
            }
            if (!scrub) return false;
            const ms = barMs(x, y, false);
            if (ms !== null) scrub.ms = ms;
            player.input(now);
            if (phase === 3) { seek(scrub.ms); scrub = null; }
            kick();
            return true;
        });
        /** scenes for the cover to show in layouts LA/LI; the cross-fade starts once they are there */
        function playerScenes(m, LA, LI, now, withGlow) {
            const e = sceneEntry(m, shownEntry(m), covers, heldEntry);
            // (the ink "auto" goes by the cover: the new one's scenes in its own)
            if (inkFor(e) !== LA.ink) { const lo = layoutOpts(e); LA = P.layout(LA.w, LA.h, false, lo); LI = P.layout(LI.w, LI.h, true, lo); }
            const key = (e ? e.id : 'none') + '|' + LA.key + (withGlow ? '|glow' : '');
            if (key === shownKey || sceneBusy) return;
            // not while the page is covered (the reverse camera, another app, an HMI popup): the renderer lets it go
            // and the page falls to the standard view meanwhile. Scenes built for that went into the same slots, and
            // back on the full screen they were stretched over it until the full ones were built again (~3 s on the
            // car: the cover smaller, shifted, striped). The scenes shown stay as they are.
            if (!playerShown()) return;
            sceneBusy = true;
            const t0 = Date.now(), built0 = covers.built, keepBg = { keepBg: withGlow }, got = {};
            // band by band in slices of ~6 ms (slice.js), the page drawing on between them: on the car the four took
            // ~1 s (0.6.0: one picture a step, ~250 ms each, the glow standing still meanwhile). The old cover stays
            // until all four are there, then the cross-fade starts.
            function* build() {
                got.awake = yield* covers.sceneSteps(e, LA, keepBg);
                got.idle = yield* covers.sceneSteps(e, LI, keepBg);
                // the fronts for the glow (cover.js front), only while it is on
                got.fa = withGlow ? yield* covers.frontSteps(e, LA) : null;
                got.fi = withGlow ? yield* covers.frontSteps(e, LI) : null;
                covers.dropBgs();
            }
            const done = (err) => {
                if (err) { covers.dropBgs(); log.error('player scene', err); }
                else if (!playerShown()) log.info('scenes: dropped (the page was covered meanwhile)');   // (built again when it shows)
                else try { commit(); } catch (e2) { log.error('player scene', e2); }
                sceneBusy = false;
                kick();
            };
            const commit = () => {
                const built = covers.built - built0, ms = Date.now() - t0, fa = got.fa, fi = got.fi;
                // what building left behind (~25 MB of pictures in between at a new cover) goes now, before the fade, not
                // in bursts later: Node 8 frees big buffers late, and the app manager stops an app at ~200 MB
                let gcMs = -1;
                if (built && typeof global.gc === 'function') { const g0 = Date.now(); try { global.gc(); gcMs = Date.now() - g0; } catch (err) { gcMs = -1; } }
                const sameCover = shownKey && shownKey.split('|')[0] === key.split('|')[0];
                // the colours shown now are where the glow's fade starts (also when a cover comes in the middle of one)
                if (shownKey && !sameCover) { cur = 1 - cur; prevPal = palShown || pal; }
                const P0 = PAIRS[cur];
                slots.set(P0.awake, key, got.awake);
                slots.set(P0.idle, key + '|idle', got.idle);
                slots.set(P0.fa, key + '|front', fa);
                slots.set(P0.fi, key + '|front-idle', fi);
                slots.set(P0.ca, key + '|core', fa && fa.core);
                slots.set(P0.ci, key + '|core-idle', fi && fi.core);
                shownWH = LA.w + 'x' + LA.h;
                prevHeld = shownKey && !sameCover ? true : prevHeld;
                if (e && palId !== e.id) { if (!e.pal) e.pal = glow.palette(e.sharp); pal = e.pal; palId = e.id; }
                if (!e) { pal = null; palId = null; }
                if (!sameCover) player.cover(e ? e.id : 'none', Date.now());
                heldEntry = e;
                if (built) log.info('scenes: ' + built + ' built in ' + ms + ' ms' + (fa ? ' (glow fronts ' + fa.w + 'x' + fa.h + ' + ' + (fi ? fi.w + 'x' + fi.h : '-') + ')' : '') + (gcMs >= 0 ? ', gc ' + gcMs + ' ms' : ''));
                shownKey = key;
            };
            slice.run(build(), SCENE_SLICE_MS).then(() => done(null), done);
        }
        function renderPlayer() {
            const cv = ctx.canvas(W, H).clear('#000000');
            const pl = cv.place;
            const isFull = !!(pl && pl.full);
            if (isFull !== full) { full = isFull; log.info('player drawing: ' + (full ? 'GPU full screen' : 'software / standard')); }
            const now = Date.now();
            const touring = full && tourWanted() && !diagOn && !settingsOpen;
            if (touring !== tourShown) { tourShown = touring; if (touring) log.info('tour: shown'); }
            player.setIdleEnabled(full && idleWanted() && !diagOn && !settingsOpen && !touring, now);
            player.idleMs = idleAfterMs();
            // the page's rect on the screen: all of it, or below the header (view.js); the diagnosis always all of it
            const VR = full ? view.rect(viewMode(), pl.w, pl.h) : { x: 0, y: 0, w: W, h: H };
            // view "oem": the kit's header over the page, as in the kit's own apps (Warm-Up): the name, the tabs Player and
            // Settings, the HMI's status corner beside it (its pull-down); the diagnosis and the full screen: none
            if (ctx.display && ctx.display.setHeader) ctx.display.setHeader(full && !diagOn && VR.y > 0 ? headerInfo() : null);
            if (diagOn) { meter.active(false); return renderDiag(cv, pl, full ? pl.w : W, full ? pl.h : H, now); }
            const w = VR.w, h = VR.h;
            const lo = Object.assign(layoutOpts(), { corners: VR.y === 0 }), LA = P.layout(w, h, false, lo), LI = P.layout(w, h, true, lo);
            let m = media.state();
            if (demo && demo.paused() && m.hasTrack && !m.paused) m = Object.assign({}, m, { paused: true });   // at once, not after media's 2 s
            lastPl = isFull ? pl : null; lastRect = VR; lastModel = m;
            if (scrub && m.hasTrack) m = Object.assign({}, m, { elapsedMs: scrub.ms });
            const glowOn = !!(full && glowSetting() && glowCan());
            glowFps(glowOn);
            meterHook();
            meter.active(glowOn && !settingsOpen, String(settings.get('glowFps')) === '30' ? 1000 / 30 : 1000 / 60);
            playerScenes(m, LA, LI, now, glowOn);
            const st = player.step(now);
            const C = PAIRS[cur], V = PAIRS[1 - cur];
            if (prevHeld && !st.xfade && !sceneBusy) { prevHeld = false; [V.awake, V.idle, V.fa, V.fi, V.ca, V.ci].forEach((id) => slots.drop(id)); }
            const lit = !!(flash && now - flash.at < FLASH_MS);
            const hl = { focus: ringOn && grabbing && buttonsShown() ? BUTTONS[focusI] : null, pressed: lit ? flash.key : null, scrub: !!scrub };
            // scenes built for another size (the view just changed) are not stretched over this one: the empty scene
            // until the new ones are there (cf. 0.7.4)
            const fit = shownWH === w + 'x' + h;
            const ids = {
                cur: { awake: fit && slots.has(C.awake) ? C.awake : 0, idle: fit && slots.has(C.idle) ? C.idle : 0 },
                prev: st.xfade && fit ? { awake: slots.has(V.awake) ? V.awake : 0, idle: slots.has(V.idle) ? V.idle : 0 } : null,
            };
            if (fit && glowOn && pal && shownKey && shownKey.slice(-5) === '|glow') {
                const at = (id) => { const f = slots.get(id); return f ? { id, x: f.x, y: f.y, w: f.w, h: f.h } : null; };
                const fr = (id, coreId) => { const f = at(id); if (f) f.core = at(coreId); return f; };
                ids.fronts = {
                    cur: { awake: fr(C.fa, C.ca), idle: fr(C.fi, C.ci) },
                    prev: st.xfade ? { awake: fr(V.fa, V.ca), idle: fr(V.fi, V.ci) } : null,
                };
                palShown = st.xfade && prevPal ? glow.mix(prevPal, pal, ease(st.xfade.t)) : pal;
                const NL = LA.night;
                ids.glow = { pal: NL ? palShown.map((c) => night.color(c, NL)) : palShown, t: glowTime(now),
                    mode: glowSetting(), night: settings.get('glowNight'), LI };
            } else palShown = null;
            const model = st.animating || lit || scrub ? m : stepped(m);
            if (full) {
                if (!sr || sr.w !== w || sr.h !== h) sr = new Recorder(w, h);
                sr.reset();
                P.draw(sr, tourShown ? Object.assign({}, LA, { show: tour.UNDER }) : LA, model, st, ids, actions, hl);
                if (tourShown) {
                    // the quick tour over the page: its marks and "Got it" are the only targets (a tap elsewhere: ctx.onTap)
                    sr.targets.length = 0;
                    const T = tour.draw(sr, LA, { col: HMI_COL_PX, view: VR.y > 0 ? 'oem' : 'full', tabX: settingsTabX() });
                    if (T.gear) sr.target(T.gear.x, T.gear.y, T.gear.w, T.gear.h, () => closeTour('settings'), 'tour_settings');
                    if (T.diag) sr.target(T.diag.x, T.diag.y, T.diag.w, T.diag.h, () => closeTour('diag'), 'tour_diag');
                    sr.target(T.ok.x, T.ok.y, T.ok.w, T.ok.h, () => closeTour(), 'tour_ok');
                }
                // below the header (the kit draws it over the frame): the page cut to its rect (Kino's cover and the
                // glow's clouds reach up past it)
                if (VR.y > 0) cv.xf(1, VR.x, VR.y).clip(0, 0, w, h).append(sr).noclip().xf();
                else cv.xf(1, VR.x, VR.y).append(sr).xf();
                // the targets in the page's logical px (the kit hands taps on them to actions.press); the page's own moved by VR
                const s = pl.scale || 1, ox = pl.ox || 0, oy = pl.oy || 0;
                const put = (x, y, t) => cv.target((x - ox) / s, (y - oy) / s, t.w / s, t.h / s, t.run, t.key, t.r != null ? t.r / s : undefined);
                sr.targets.forEach((t) => put(t.x + VR.x, t.y + VR.y, t));
            } else {
                P.draw(cv, LA, model, st, ids, actions, hl);
            }
            const shown = ui.image('PLAYER_GFX', cv);
            meter.drawn();                               // (the frame went to the renderer in ui.image)
            return shown;
        }
        /** The diagnosis in this screen (as the player: on the renderer at full size, else in the logical page). */
        function renderDiag(cv, pl, w, h, now) {
            probeOn();
            const ps = report.pages(diagSrc, now);
            diagPage = Math.max(0, Math.min(ps.length - 1, diagPage));
            const o = { index: diagPage, count: ps.length, actions, focus: ringOn && grabbing ? DIAG_KEYS[diagFocus] : null,
                foot: 'Afterglow ' + info.version + ' · Seite ' + (diagPage + 1) + '/' + ps.length + ' · ' + report.stamp(now) };
            if (full) {
                if (!sr || sr.w !== w || sr.h !== h) sr = new Recorder(w, h);
                sr.reset();
                diagUi.screen(sr, w, h, ps[diagPage], o);
                cv.xf(1, 0, 0).append(sr).xf();
                const s = pl.scale || 1, ox = pl.ox || 0, oy = pl.oy || 0;
                sr.targets.forEach((t) => cv.target((t.x - ox) / s, (t.y - oy) / s, t.w / s, t.h / s, t.run, t.key, t.r != null ? t.r / s : undefined));
            } else {
                diagUi.screen(cv, w, h, ps[diagPage], o);
            }
            // while the diagnosis shows, the file follows it (what's photographed is what's in the file)
            if (now - diagShownAt > 10000) { diagShownAt = now; writeReport(diagSrc.lastWrite ? '' : 'diagnosis opened'); }
            return ui.image('PLAYER_GFX', cv);
        }
        loops.push(ctx.loop('PLAYER', 2, renderPlayer));

        /* ---------- diagnosis: pages with tabs (tap or controller), and a report file in the data folder ---------- */
        const startedAt = Date.now();
        // (unref: these timers alone keep no process alive - the tests, a stopped app)
        const unref = (h) => { if (h && h.unref) h.unref(); return h; };
        const renderer = () => {
            const g = ctx.display && ctx.display.gpu, i = g && g.info;
            if (!g) return 'keiner (Software, PNG)';
            if (!i) return g.native ? 'mgu-render/1, wartet auf X_READY' : 'upstream (idrive7-renderd)';
            return 'mgu-render/1: ' + [i.touch ? 'Touch' : 'ohne Touch', i.controller ? 'Controller' : 'ohne Controller',
                i.pixmaps ? 'Pixmaps ' + i.pixmapSide : 'ohne Pixmaps', i.frontGate ? 'Gate' : ''].filter(Boolean).join(', ');
        };
        const info = { version: spec.version || '?', startedAt, renderer, hitch: () => meter.rows(),
            night: () => 'Auto ' + (carNight === true ? 'Nacht' : carNight === false ? 'Tag' : 'kein Signal')
                + (carNightAt ? ' (' + Math.round((Date.now() - carNightAt) / 1000) + ' s her)' : '')
                + ', Nachtmodus ' + (nightLevel() ? ({ soft: 'sanft', strong: 'stark' })[nightLevel()] + ' an' : (settings.get('nightMode') === 'off' ? 'aus' : 'bereit')),
            mode: () => (full ? 'GPU-Vollbild' + (viewMode() === 'oem' ? ', Ansicht mit Statusleiste' : '') + (idleWanted() ? ', Ruhemodus nach ' + idleAfterMs() / 1000 + ' s' : ', Ruhemodus aus')
                + ', Design ' + P.NAMES[Math.max(0, P.DESIGNS.indexOf(layoutOpts().design))] + (layoutOpts().side === 'left' ? ', Knöpfe links' : '')
                + ', Elemente ' + ({ light: 'hell', dark: 'dunkel', auto: 'auto' }[settings.get('ink')] || 'auto')
                + (Object.keys(showOpts()).filter((x) => !showOpts()[x]).length ? ' (aus: ' + Object.keys(showOpts()).filter((x) => !showOpts()[x]).join(', ') + ')' : '')
                + ', Glow ' + (glowSetting() ? glowSetting() + ' ' + (String(settings.get('glowFps')) === '30' ? '30' : '60') + ' fps' + (glowCan() ? '' : ' (Renderer ohne Pixmap-Alpha: aus)') : 'aus')
                + (ctx.display && ctx.display.gpuStats ? ', Renderer ' + ctx.display.gpuStats.fps + ' fps, ' + (ctx.display.gpuStats.avgUs / 1000).toFixed(1) + ' ms' : '')
                + ', Sprache ' + lang.get() + (hmiRaw ? ' (HMI ' + hmiRaw + ')' : '')
                : 'Software (PNG), ohne Ruhemodus') };
        const diagSrc = { media, covers, info, players, ambient, probe: null, dir: ctx.dataDir || null, lastWrite: null };
        let writing = false, diagSeenAt = 0;
        /*
         * The media probe (probe.js: the other media interfaces, per source, and the SOME/IP catalog; read-only) runs only
         * while the diagnosis shows and a little after: its ~40 subscriptions are not left on the car's SOME/IP
         * daemon. Only where there is SOME/IP (the car); its last state stays for the page and the report file.
         */
        function probeOn() {
            diagSeenAt = Date.now();
            if (probe || !native) return;
            // the MediaPlayer sources players.js subscribes are fed in (not a second subscription each)
            probe = new Probe(ctx.signals, log, { fed: players ? players.instances.map((i) => ({ iface: MP, instance: i })) : [],
                cache: report.catalogCache(ctx.dataDir || null) });
            diagSrc.probe = probe;
            probe.start().then(kick);
        }
        unref(setInterval(() => {
            if (probe && Date.now() - diagSeenAt > PROBE_IDLE_MS) { writeReport('probe stopped'); probe.stop(); probe = null; }
        }, 5000));
        function writeReport(why) {
            if (writing || !diagSrc.dir) return;
            writing = true;
            report.write(diagSrc.dir, diagSrc).then((r) => {
                writing = false;
                diagSrc.lastWrite = r;
                if (r.ok) { if (why) log.info('report: ' + r.bytes + ' B (' + why + ')'); } else log.warn('report: ' + r.error);
            });
        }
        unref(setTimeout(() => { writeReport('start'); unref(setInterval(() => writeReport(''), REPORT_MS)); }, REPORT_FIRST_MS));
        /*
         * Memory: the highest RSS seen (System page) and a log line a minute - when the platform stops the app for its
         * memory, the log shows how it grew (0.5.1: three stops in 1.5 h on the car, ~200 MB RSS after 13 min).
         */
        const memPeak = info.memPeak = { rss: 0, at: 0 };
        const MB = (b) => (b / 1048576).toFixed(1);
        let memN = 0;
        unref(setInterval(() => {
            const m = process.memoryUsage();
            if (m.rss > memPeak.rss) { memPeak.rss = m.rss; memPeak.at = Date.now(); }
            if (++memN % (MEM_LOG_MS / MEM_SAMPLE_MS) === 0) {
                log.info('memory: rss ' + MB(m.rss) + ' MB (max ' + MB(memPeak.rss) + '), heap ' + MB(m.heapUsed) + ' / ' + MB(m.heapTotal)
                    + ' MB, extern ' + MB(m.external || 0) + ' MB');
            }
        }, MEM_SAMPLE_MS));
        log.info('node: ' + process.version + ' ' + process.arch + ', ' + report.nodeStart());

        log.info('now playing started');
    },
});

module.exports = { ccuEvent, stepped, headFormat, sceneEntry };
