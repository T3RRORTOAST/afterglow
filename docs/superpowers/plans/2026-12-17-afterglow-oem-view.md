# Afterglow: Ansicht „Mit Statusleiste“ – Umsetzungsplan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Afterglow bekommt die Einstellung „Ansicht“: „Vollbild“ (Standard, wie bisher) oder „Mit Statusleiste (wie BMW-Apps)“. Bei der zweiten Ansicht steht oben eine schwarze Kopfzeile mit „Afterglow“ und Zahnrad, rechts scheint die Statusleiste der HMI durch, und der Player beginnt darunter.

**Architecture:** Die Fläche des Renderers bleibt 1920×720 (`place.full`). Eine neue Datei `view.js` liefert das Inhaltsrechteck und zeichnet die Kopfzeile. `main.js` zeichnet Player, Glow und Kurztour in einen Recorder in Inhaltsgröße, setzt ihn um 80 px versetzt ein und legt die Kopfzeile darüber. Am Kit ändert sich nichts.

**Tech Stack:** Node (CommonJS), Kit-Recorder (`kit/runtime/record.js`), eigene Test-Runner `node test/run.js`.

**Spec:** `docs/superpowers/specs/2026-12-17-afterglow-oem-view-design.md`

## Global Constraints

- Branch `beta` im Repo `~/Projekte/BMWApps/now-playing`; keine weiteren Branches (Projektregel).
- Version `0.10.0` (vorher `0.9.5`).
- Einstellung: Schlüssel `view`, Standard `full`, Optionen `full` „Full screen“ und `oem` „With status bar (like BMW apps)“, Abschnitt `Display`, vor `design`.
- Deutsch: „Ansicht“, „Vollbild“, „Mit Statusleiste (wie BMW-Apps)“.
- Maße: `HEAD_H = 80`, `STATUS_X = 1340`, `STATUS_H = 76`, `TOUCH_X = 84` (Bildschirmpixel, 1920×720).
- Im OEM-Look: keine unsichtbaren Ecken, Diagnose nur per Controller lang drücken, Einstellungen per Zahnrad oder Controller nach oben.
- Ohne Renderer-Vollbild (`!full`) bleibt alles wie heute.
- Log ohne Titel, Interpreten oder Bildinhalte (bestehende Regel in `main.js`).
- Nichts am Fahrzeug ausführen; Tests laufen ohne Auto und ohne Emulator.
- Jeder Commit endet mit `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Dateien

| Datei | Rolle |
|---|---|
| `apps/afterglow/view.js` (neu) | Ansicht: `mode`, `rect`, `drawHeader`, Maße |
| `apps/afterglow/player.js` | Option `corners` (unsichtbare Ecken an/aus) |
| `apps/afterglow/main.js` | Ansicht verdrahten: Rechteck, Kopfzeile, Ziele, Zeitleiste, Größenschutz der Szenen, Tour |
| `apps/afterglow/tour.js` | Kurztour für den OEM-Look |
| `apps/afterglow/app.json` | Einstellung `view`, Version |
| `apps/afterglow/lang.js` | Deutsche Texte |
| `README.md` | Versions-Badge |
| `test/view.test.js` (neu) | Ansicht und Vorschaubilder |
| `test/player.test.js`, `test/main.test.js`, `test/manifest.test.js` | Tests |

---

### Task 1: `view.js` – Rechteck und Kopfzeile

**Files:**
- Create: `apps/afterglow/view.js`
- Create: `test/view.test.js`

**Interfaces:**
- Produces: `view.mode(v) -> 'oem' | 'full'`; `view.rect(mode, w, h) -> { x, y, w, h }`; `view.drawHeader(rec, w, opts) -> { gear: { x, y, w, h } }` mit `opts = { fade: 0..1, ink: 0..1, mark: bool }`; Konstanten `view.HEAD_H`, `view.STATUS_X`, `view.STATUS_H`, `view.TOUCH_X`.

- [ ] **Step 1: Spec und Plan committen (falls noch nicht geschehen)**

```bash
cd ~/Projekte/BMWApps/now-playing
git switch beta
git add docs/superpowers/specs/2026-12-17-afterglow-oem-view-design.md docs/superpowers/plans/2026-12-17-afterglow-oem-view.md
git commit -m "Spec und Plan: Ansicht mit Statusleiste (OEM-Look)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 2: Failing tests schreiben** – `test/view.test.js`

```js
// view.test.js
'use strict';
const { test, assert, app, kit } = require('./h');
const view = app('view');
const { Recorder } = kit('record');

/** a recorder that also notes each call: [name, ...args] */
function spy(w, h) {
    const r = new Recorder(w || 1920, h || 80), ops = [];
    ['fillRect', 'clip', 'clear', 'noclip', 'text', 'alpha', 'arc', 'line', 'strokeRoundRect'].forEach((m) => {
        const f = r[m].bind(r);
        r[m] = function () { ops.push([m].concat(Array.prototype.slice.call(arguments))); return f.apply(null, arguments); };
    });
    r.ops = ops;
    return r;
}

test('view: Vollbild als Rückfall, Inhalt unter der Kopfzeile', () => {
    assert.strictEqual(view.mode('oem'), 'oem');
    ['full', undefined, null, '', 'OEM', 'standard'].forEach((v) => assert.strictEqual(view.mode(v), 'full', String(v)));
    assert.deepStrictEqual(view.rect('full', 1920, 720), { x: 0, y: 0, w: 1920, h: 720 });
    assert.deepStrictEqual(view.rect('oem', 1920, 720), { x: 0, y: 80, w: 1920, h: 640 });
    assert.deepStrictEqual(view.rect('nonsense', 1920, 720), { x: 0, y: 0, w: 1920, h: 720 });
});

test('view: Kopfzeile schwarz, Statusecke zuerst durchsichtig, Zahnrad rechts der HMI-Spalte', () => {
    const r = spy();
    const G = view.drawHeader(r, 1920, {});
    // the corner first (the software path ignores clip: a clear later would wipe the whole header)
    assert.deepStrictEqual(r.ops[0], ['clip', view.STATUS_X, 0, 1920 - view.STATUS_X, view.STATUS_H]);
    assert.deepStrictEqual(r.ops[1], ['clear', 0]);
    assert.deepStrictEqual(r.ops[2], ['noclip']);
    // nothing drawn into the corner after that
    r.ops.filter((o) => o[0] === 'fillRect').forEach((o) => {
        const x = o[1], y = o[2], w = o[3];
        assert.ok(x + w <= view.STATUS_X || y >= view.STATUS_H, 'fill over the status corner: ' + JSON.stringify(o));
    });
    assert.ok(r.ops.some((o) => o[0] === 'fillRect' && o[1] === 0 && o[2] === 0 && o[4] === view.HEAD_H), 'the black strip');
    const title = r.ops.find((o) => o[0] === 'text');
    assert.strictEqual(title[1], 'Afterglow');
    assert.ok(title[2] >= view.TOUCH_X, 'the title right of the HMI column');
    assert.ok(G.gear.x >= view.TOUCH_X, 'a tap at x < 84 always goes to the HMI');
    assert.ok(G.gear.x > title[2], 'the gear right of the title');
    assert.ok(G.gear.x + G.gear.w <= view.STATUS_X, 'the gear left of the status icons');
    assert.strictEqual(G.gear.y, 0); assert.strictEqual(G.gear.h, view.HEAD_H);
    assert.ok(G.gear.w >= 88, 'a finger finds it');
    assert.ok(!r.ops.some((o) => o[0] === 'strokeRoundRect'), 'no tour mark');
});

test('view: Ruhemodus blendet Titel und Zahnrad aus, der Streifen bleibt; nachts gedimmt; Marke für die Tour', () => {
    const r = spy();
    const G = view.drawHeader(r, 1920, { fade: 1 });
    const ti = r.ops.findIndex((o) => o[0] === 'text');
    const before = r.ops.slice(0, ti);
    assert.strictEqual(before.filter((o) => o[0] === 'alpha').pop()[1], 0, 'title and gear at alpha 0');
    assert.ok(before.some((o) => o[0] === 'fillRect' && o[2] === 0), 'the strip drawn before, at full alpha');
    assert.ok(G.gear, 'the gear still takes a tap (the first one wakes the page)');
    const n = spy();
    view.drawHeader(n, 1920, { ink: 0.7 });
    assert.ok(n.ops.some((o) => o[0] === 'alpha' && o[1] === 0.7), 'night: the words dimmer');
    const m = spy();
    view.drawHeader(m, 1920, { mark: true });
    assert.ok(m.ops.some((o) => o[0] === 'strokeRoundRect'), 'the quick tour: a ring round the gear');
});
```

- [ ] **Step 3: Tests laufen lassen, sie schlagen fehl**

Run: `node test/run.js view`
Expected: FAIL mit `Cannot find module '.../apps/afterglow/view'`

- [ ] **Step 4: `apps/afterglow/view.js` schreiben**

```js
'use strict';
/**
 * view.js - the page's two views (setting "view"; docs/superpowers/specs/2026-12-17-afterglow-oem-view-design.md):
 *   full  (the default) the page over the whole screen, as up to 0.9
 *   oem   "with status bar": a black header strip on top - "Afterglow" and a gear on the left, the HMI's own status
 *         icons (clock, signal ...) on the right, where the strip is left see-through - and the page below it, as
 *         BMW's own apps
 *
 *   mode(v)                  -> 'oem' | 'full' (anything else: 'full')
 *   rect(mode, w, h)         -> { x, y, w, h }: where the page goes on a w x h screen (screen px)
 *   drawHeader(rec, w, opts) -> { gear: { x, y, w, h } }  the header into rec (screen px, w x HEAD_H). opts.fade 0..1:
 *                               title and gear faded out (the idle mode), the strip stays; opts.ink: the words' alpha
 *                               (night.js LEVELS.text); opts.mark: a ring round the gear (the quick tour). The gear's
 *                               rect is where a tap goes: right of the HMI's column (x >= TOUCH_X), the strip high.
 *
 * The status corner is cleared first and nothing is drawn into it after: the software path (record.js play) ignores
 * clip, so a clear after the strip would wipe it all there. Measures from kit/runtime/display.js (HMI, FULL) and the
 * KB (RENDERING_IDRIVE7_RENDERD.md §6.1: touch_area 84,0,1836,720). Whether the HMI's strip shows through the corner
 * of a "chrome": false screen is still to be seen in the car (2026-12-17); if not, the corner stays black.
 */

const HEAD_H = 80;          // the header strip (display.js FULL.headH)
const STATUS_X = 1340;      // the HMI's status icons from here to the right edge (display.js HMI.status)
const STATUS_H = 76;
const TOUCH_X = 84;         // left of this a tap always goes to the HMI (home, back)
const TITLE_X = 100;        // the title: right of the HMI's home button
const TITLE_SIZE = 34;
const GEAR_R = 20;          // the gear icon's radius
const GEAR_HIT = 96;        // its tap area: this wide, the strip high
const BG = [0, 0, 0, 255];
const EDGE = [255, 255, 255, 56];          // (0.22, as the kit's header)
const INK = [236, 238, 242, 255];

function mode(v) { return v === 'oem' ? 'oem' : 'full'; }

function rect(m, w, h) {
    return mode(m) === 'oem' ? { x: 0, y: HEAD_H, w, h: h - HEAD_H } : { x: 0, y: 0, w, h };
}

/** a gear: a ring and eight teeth */
function gearIcon(rec, cx, cy, r, c) {
    rec.arc(cx, cy, r * 0.38, r * 0.74, 0, 360, c);
    for (let i = 0; i < 8; i++) {
        const a = i * Math.PI / 4, s = Math.sin(a), co = Math.cos(a);
        rec.line(cx + s * r * 0.62, cy - co * r * 0.62, cx + s * r, cy - co * r, r * 0.34, c);
    }
}

function drawHeader(rec, w, opts) {
    const o = opts || {};
    const fade = Math.max(0, Math.min(1, o.fade || 0)), ink = o.ink == null ? 1 : o.ink;
    // the status corner first: see-through (the HMI's icons under it); nothing below draws into it
    rec.clip(STATUS_X, 0, w - STATUS_X, STATUS_H).clear(0).noclip();
    rec.fillRect(0, 0, STATUS_X, HEAD_H, BG);
    rec.fillRect(STATUS_X, STATUS_H, w - STATUS_X, HEAD_H - STATUS_H, BG);
    rec.fillRect(0, HEAD_H - 2, w, 2, EDGE);
    rec.alpha((1 - fade) * ink);
    const tw = rec.text('Afterglow', TITLE_X, 52, TITLE_SIZE, INK, { font: 'np_bold', literal: true });
    const gx = TITLE_X + tw + 28 + GEAR_R, gy = HEAD_H / 2 - 1;
    gearIcon(rec, gx, gy, GEAR_R, INK);
    rec.alpha(1);
    if (o.mark) { const m = GEAR_R + 12; rec.strokeRoundRect(gx - m, gy - m, 2 * m, 2 * m, m, 3, INK); }
    return { gear: { x: gx - GEAR_HIT / 2, y: 0, w: GEAR_HIT, h: HEAD_H } };
}

module.exports = { mode, rect, drawHeader, HEAD_H, STATUS_X, STATUS_H, TOUCH_X };
```

- [ ] **Step 5: Tests laufen lassen, sie bestehen**

Run: `node test/run.js view`
Expected: `3 ok, 0 failed`

- [ ] **Step 6: Commit**

```bash
git add apps/afterglow/view.js test/view.test.js
git commit -m "0.10.0: view.js - Inhaltsrechteck und Kopfzeile für die Ansicht mit Statusleiste

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: `player.js` – unsichtbare Ecken abschaltbar

**Files:**
- Modify: `apps/afterglow/player.js` (`layout`, `draw`)
- Test: `test/player.test.js`

**Interfaces:**
- Produces: `P.layout(w, h, idle, { …, corners: false })` → `L.corners === false`; `P.draw` meldet die Ziele `diag` und `settings` nur bei `L.corners !== false` an.

- [ ] **Step 1: Failing test ans Ende von `test/player.test.js` anhängen**

```js
test('layout: ohne Ecken (Ansicht mit Statusleiste) keine unsichtbaren Ziele', () => {
    const A = P.layout(1920, 640, false, { corners: false });
    assert.strictEqual(A.corners, false);
    assert.strictEqual(P.layout(1920, 720, false).corners, true, 'the default: with corners');
    const rec = new Recorder(1920, 640);
    P.draw(rec, A, model, { idle: 0, xfade: null, animating: false }, { cur: { awake: 0, idle: 0 }, prev: null }, {});
    assert.deepStrictEqual(rec.targets.map((t) => t.key).sort(), ['next', 'play', 'prev']);
});
```

- [ ] **Step 2: Test laufen lassen, er schlägt fehl**

Run: `node test/run.js player`
Expected: FAIL beim neuen Test (`undefined !== false`)

- [ ] **Step 3: `player.js` ändern**

In `layout()` in das `Object.assign({}, A, { … })` direkt nach `w, h, k, design: id, side: A.side || 'right', ink, show,` einfügen:

```js
        // the invisible corners (settings, diagnosis): off in the view with the status bar (view.js), whose header has
        // a gear and whose top right corner is the HMI's
        corners: o.corners !== false,
```

In `draw()` die beiden letzten Zeilen

```js
    rec.target(L.diag.x, L.diag.y, L.diag.w, L.diag.h, press('diag'), 'diag');
    rec.target(L.gear.x, L.gear.y, L.gear.w, L.gear.h, press('settings'), 'settings');
```

ersetzen durch

```js
    if (L.corners !== false) {
        rec.target(L.diag.x, L.diag.y, L.diag.w, L.diag.h, press('diag'), 'diag');
        rec.target(L.gear.x, L.gear.y, L.gear.w, L.gear.h, press('settings'), 'settings');
    }
```

Im Kopfkommentar von `layout` die Zeile mit `opts = { design, side, ink, show }` ergänzen um `, corners` und den Satz „corners false: no invisible corners (view.js)“.

- [ ] **Step 4: Tests laufen lassen**

Run: `node test/run.js player`
Expected: alle ok

- [ ] **Step 5: Commit**

```bash
git add apps/afterglow/player.js test/player.test.js
git commit -m "0.10.0: player.js - unsichtbare Ecken abschaltbar (Option corners)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Einstellung „Ansicht“, deutsche Texte, Version 0.10.0

**Files:**
- Modify: `apps/afterglow/app.json` (`version`, `settings[0]`)
- Modify: `apps/afterglow/lang.js` (`DE`)
- Modify: `README.md:11` (Badge)
- Test: `test/manifest.test.js`

**Interfaces:**
- Produces: `settings.get('view')` liefert `'full'` (Standard) oder `'oem'`.

- [ ] **Step 1: Failing test ans Ende von `test/manifest.test.js` anhängen**

```js
test('app.json: Ansicht - Vollbild als Standard, mit Statusleiste wählbar, vor dem Design, deutsch', () => {
    const spec = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8'));
    const i = spec.settings.findIndex((s) => s.key === 'view'), s = spec.settings[i];
    assert.ok(s, 'setting "view"');
    assert.strictEqual(s.type, 'choice');
    assert.strictEqual(s.default, 'full');
    assert.strictEqual(s.section, 'Display');
    assert.deepStrictEqual(s.options.map((o) => o[0]), ['full', 'oem']);
    assert.ok(i < spec.settings.findIndex((x) => x.key === 'design'), 'before the design');
    const lang = require(path.join(APP, 'lang.js'));
    [s.label].concat(s.options.map((o) => o[1])).forEach((w) => assert.ok(lang.DE[w], 'German for ' + w));
    assert.strictEqual(spec.version, '0.10.0');
    assert.ok(fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8').indexOf('version-0.10.0-') >= 0, 'README badge');
});
```

- [ ] **Step 2: Test laufen lassen, er schlägt fehl**

Run: `node test/run.js manifest`
Expected: FAIL mit `setting "view"`

- [ ] **Step 3: `app.json` ändern**

`"version": "0.9.5"` → `"version": "0.10.0"`.

In `"settings": [` als erstes Element vor `{ "key": "design", … }` einfügen (Einrückung wie die Nachbarn):

```json
    {
      "key": "view",
      "label": "View",
      "section": "Display",
      "type": "choice",
      "default": "full",
      "options": [
        [
          "full",
          "Full screen"
        ],
        [
          "oem",
          "With status bar (like BMW apps)"
        ]
      ]
    },
```

- [ ] **Step 4: `lang.js` ändern**

In `DE` direkt nach `'Colour field with dock': 'Farbfläche mit Dock',` einfügen:

```js
    'View': 'Ansicht',
    'Full screen': 'Vollbild',
    'With status bar (like BMW apps)': 'Mit Statusleiste (wie BMW-Apps)',
```

- [ ] **Step 5: README-Badge**

`README.md` Zeile 11: `version-0.9.5-ff3d8b` → `version-0.10.0-ff3d8b`.

- [ ] **Step 6: Alle Tests laufen lassen**

Run: `node test/run.js`
Expected: `… ok, 0 failed`

- [ ] **Step 7: Commit**

```bash
git add apps/afterglow/app.json apps/afterglow/lang.js README.md test/manifest.test.js
git commit -m "0.10.0: Einstellung Ansicht (Vollbild / Mit Statusleiste), Standard Vollbild

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: `main.js` – Ansicht verdrahten

**Files:**
- Modify: `apps/afterglow/main.js` (Imports, `layoutOpts`-Umfeld, `let sr …`, `barMs`, `playerScenes`/`commit`, `renderPlayer`)
- Test: `test/main.test.js` (`fakeCtx` und zwei neue Tests)

**Interfaces:**
- Consumes: `view.mode`, `view.rect`, `view.drawHeader`, `view.HEAD_H` (Task 1); `P.layout(…, { corners })` (Task 2); `settings.get('view')` (Task 3).
- Produces: Im OEM-Look meldet der Rahmen die Ziele `prev`, `play`, `next`, `settings` (Zahnrad in der Kopfzeile) an; Szenen der Größe 1920×640.

- [ ] **Step 1: `fakeCtx` in `test/main.test.js` erweitern**

In `fakeCtx` nach `const st = { images: [], … };` einfügen:

```js
    st.o = o;                                           // (a test may change a setting: settings.get reads it live)
```

In der Map von `settings.get` `ambient: o.ambient, ambientZones: o.ambientZones })[k]` ersetzen durch `ambient: o.ambient, ambientZones: o.ambientZones, view: o.view })[k]`.

- [ ] **Step 2: Failing tests ans Ende von `test/main.test.js` anhängen**

```js
test('main: Ansicht mit Statusleiste - Inhalt unter der Kopfzeile, Zahnrad statt Ecken, Zeitleiste 80 px tiefer', () => withTimers(async () => {
    const st = fakeCtx({ full: true, view: 'oem' });
    const sheets = [];
    st.ctx.sheet = (sh) => { sheets.push(sh); return true; };
    await impl.start(st.ctx);
    await wait(1600);                                   // demo covers arrive, decode, scenes build
    for (let i = 0; i < 6; i++) { await st.loops.PLAYER(); await wait(60); }
    const scene = [7102, 7104].map((id) => imageById.get(id)).find((im) => im && im.data);
    assert.ok(scene && scene.w === 1920 && scene.h === 640, 'scenes for the content below the header');
    let cv = await frame(st);
    assert.deepStrictEqual(cv.targets.map((t) => t.key).sort(), ['next', 'play', 'prev', 'settings'], 'no invisible corners');
    assert.ok(cv.said.indexOf('Afterglow') >= 0, 'the header');
    const L = require(path.join(APP, 'player.js')).layout(1920, 640, false);
    const nx = target(cv, 'next');
    assert.ok(Math.abs(nx.x - (L.buttons.next - L.buttons.r)) < 0.01, JSON.stringify(nx));
    assert.ok(Math.abs(nx.y + nx.h / 2 - (L.buttons.y + 80)) < 0.01, 'the buttons 80 px down');
    const gear = target(cv, 'settings');
    assert.ok(gear.x >= 84 && gear.y + gear.h <= 80, 'the gear in the header: ' + JSON.stringify(gear));
    // the time bar: where it is drawn now (80 px down), not where it was
    const bx = L.bar.x + 0.5 * L.bar.w, by = L.bar.y + L.bar.h / 2;
    assert.strictEqual(st.touchFn(1, bx, by), false, 'the old place: nothing');
    assert.strictEqual(st.touchFn(1, bx, by + 80), true);
    assert.strictEqual(st.touchFn(3, bx, by + 80), true);
    assert.deepStrictEqual(controls(st), ['control: seek (demo)']);
    // the gear opens the settings
    cv = await frame(st);
    target(cv, 'settings').run();
    assert.strictEqual(sheets.length, 1);
    assert.ok(!st.logs.some((l) => /Error/.test(l)), st.logs.filter((l) => /Error/.test(l)).join('\n'));
}));

test('main: Ansicht umschalten - Szenen neu in der neuen Größe, keine alte gestreckt', () => withTimers(async () => {
    const st = fakeCtx({ full: true });
    await impl.start(st.ctx);
    await wait(1600);
    for (let i = 0; i < 6; i++) { await st.loops.PLAYER(); await wait(60); }
    const shownH = (cv) => Array.from(cv.images).map((id) => imageById.get(id)).filter((im) => im && im.w === 1920).map((im) => im.h);
    let cv = await frame(st);
    assert.ok(shownH(cv).indexOf(720) >= 0, 'full screen: the 720 px scenes');
    st.o.view = 'oem';
    cv = await frame(st);
    assert.ok(shownH(cv).indexOf(720) < 0, 'right after the switch no 720 px scene stretched over 640 px');
    await wait(1600);
    for (let i = 0; i < 6; i++) { await st.loops.PLAYER(); await wait(60); }
    cv = await frame(st);
    assert.ok(shownH(cv).indexOf(640) >= 0, 'then the 640 px scenes');
    assert.ok(target(cv, 'settings') && !target(cv, 'diag'));
}));
```

- [ ] **Step 3: Tests laufen lassen, sie schlagen fehl**

Run: `node test/run.js main`
Expected: die zwei neuen Tests FAIL (Szenen 1920×720, Ziele mit `diag`)

- [ ] **Step 4: `main.js` – Import und Helfer**

Nach `const glow = require('./glow');` einfügen:

```js
const view = require('./view');
```

Direkt nach der Zeile `const layoutOpts = (e) => ({ … night: nightLevel() });` (endet mit `night: nightLevel() });`) einfügen:

```js
        // the view (setting "view", view.js): the full screen (the default) or the page below a header with the HMI's status bar
        const viewMode = () => view.mode(settings.get('view'));
```

- [ ] **Step 5: `main.js` – Zustände**

`let sr = null, shownKey = null, sceneBusy = false;` ersetzen durch

```js
        // hr: the header (view "oem"); shownWH: the size the shown scenes were built for (another one: not drawn)
        let sr = null, hr = null, shownKey = null, shownWH = null, sceneBusy = false;
```

`let scrub = null, lastPl = null, lastModel = null;     // scrub: { ms } while dragged` ersetzen durch

```js
        let scrub = null, lastPl = null, lastRect = null, lastModel = null;     // scrub: { ms } while dragged; lastRect: the page's (view.rect)
```

- [ ] **Step 6: `main.js` – `barMs` mit Versatz**

Den Körper von `barMs` ersetzen durch

```js
            const pl = lastPl, m = lastModel;
            if (!pl || !m || !m.hasTrack || !(m.totalMs > 0)) return null;
            const R = lastRect || { x: 0, y: 0, w: pl.w, h: pl.h };
            const s = pl.scale || 1, sx = x * s + (pl.ox || 0) - R.x, sy = y * s + (pl.oy || 0) - R.y;
            const L = P.layout(R.w, R.h, false, layoutOpts());
            const f = down ? P.barHit(L, sx, sy) : P.barFrac(L, sx, sy);
            return f === null ? null : Math.round(f * m.totalMs);
```

- [ ] **Step 7: `main.js` – Größe der gezeigten Szenen merken**

In `commit` direkt nach `slots.set(P0.ci, key + '|core-idle', fi && fi.core);` einfügen:

```js
                shownWH = LA.w + 'x' + LA.h;
```

- [ ] **Step 8: `main.js` – `renderPlayer`**

Die Zeilen

```js
            const w = full ? pl.w : W, h = full ? pl.h : H;
            if (diagOn) { meter.active(false); return renderDiag(cv, pl, w, h, now); }
            const lo = layoutOpts(), LA = P.layout(w, h, false, lo), LI = P.layout(w, h, true, lo);
```

ersetzen durch

```js
            // the page's rect on the screen: all of it, or below the header (view.js); the diagnosis always all of it
            const VR = full ? view.rect(viewMode(), pl.w, pl.h) : { x: 0, y: 0, w: W, h: H };
            if (diagOn) { meter.active(false); return renderDiag(cv, pl, full ? pl.w : W, full ? pl.h : H, now); }
            const w = VR.w, h = VR.h;
            const lo = Object.assign(layoutOpts(), { corners: VR.y === 0 }), LA = P.layout(w, h, false, lo), LI = P.layout(w, h, true, lo);
```

`lastPl = isFull ? pl : null; lastModel = m;` ersetzen durch

```js
            lastPl = isFull ? pl : null; lastRect = VR; lastModel = m;
```

Den Block

```js
            const ids = {
                cur: { awake: slots.has(C.awake) ? C.awake : 0, idle: slots.has(C.idle) ? C.idle : 0 },
                prev: st.xfade ? { awake: slots.has(V.awake) ? V.awake : 0, idle: slots.has(V.idle) ? V.idle : 0 } : null,
            };
            if (glowOn && pal && shownKey && shownKey.slice(-5) === '|glow') {
```

ersetzen durch

```js
            // scenes built for another size (the view just changed) are not stretched over this one: the empty scene
            // until the new ones are there (cf. 0.7.4)
            const fit = shownWH === w + 'x' + h;
            const ids = {
                cur: { awake: fit && slots.has(C.awake) ? C.awake : 0, idle: fit && slots.has(C.idle) ? C.idle : 0 },
                prev: st.xfade && fit ? { awake: slots.has(V.awake) ? V.awake : 0, idle: slots.has(V.idle) ? V.idle : 0 } : null,
            };
            if (fit && glowOn && pal && shownKey && shownKey.slice(-5) === '|glow') {
```

Im Zweig `if (full) {` dessen ganzen Inhalt ersetzen, also von `if (!sr || sr.w !== w || sr.h !== h) sr = new Recorder(w, h);` bis einschließlich der Zeile `sr.targets.forEach((t) => cv.target(…));`. Die Zeilen `if (full) {` davor und `} else {` danach bleiben stehen. Neuer Inhalt:

```js
                // the header (view "oem"): drawn first, the quick tour points at its gear
                let G = null;
                if (VR.y > 0) {
                    if (!hr || hr.w !== pl.w) hr = new Recorder(pl.w, view.HEAD_H);
                    hr.reset();
                    G = view.drawHeader(hr, pl.w, { fade: st.idle, ink: LA.night ? LA.night.text : 1, mark: tourShown });
                }
                if (!sr || sr.w !== w || sr.h !== h) sr = new Recorder(w, h);
                sr.reset();
                P.draw(sr, tourShown ? Object.assign({}, LA, { show: tour.UNDER }) : LA, model, st, ids, actions, hl);
                if (tourShown) {
                    // the quick tour over the page: its marks and "Got it" are the only targets (a tap elsewhere: ctx.onTap)
                    sr.targets.length = 0;
                    const T = tour.draw(sr, LA, { col: HMI_COL_PX, view: G ? 'oem' : 'full', gearX: G ? G.gear.x + G.gear.w / 2 : 0 });
                    if (T.gear) sr.target(T.gear.x, T.gear.y, T.gear.w, T.gear.h, () => closeTour('settings'), 'tour_settings');
                    if (T.diag) sr.target(T.diag.x, T.diag.y, T.diag.w, T.diag.h, () => closeTour('diag'), 'tour_diag');
                    sr.target(T.ok.x, T.ok.y, T.ok.w, T.ok.h, () => closeTour(), 'tour_ok');
                }
                cv.xf(1, VR.x, VR.y).append(sr).xf();
                if (G) cv.xf(1, 0, 0).append(hr).xf();
                // the targets in the page's logical px (the kit hands taps on them to actions.press); the page's own moved by VR
                const s = pl.scale || 1, ox = pl.ox || 0, oy = pl.oy || 0;
                const put = (x, y, t) => cv.target((x - ox) / s, (y - oy) / s, t.w / s, t.h / s, t.run, t.key, t.r != null ? t.r / s : undefined);
                sr.targets.forEach((t) => put(t.x + VR.x, t.y + VR.y, t));
                if (G) {
                    const run = tourShown ? () => closeTour('settings') : () => actions.press('settings');
                    put(G.gear.x, G.gear.y, { w: G.gear.w, h: G.gear.h, run, key: tourShown ? 'tour_settings' : 'settings' });
                }
```

Hinweis: `tour.draw` mit `view: 'oem'` kommt erst in Task 5. Bis dahin ignoriert `tour.draw` die neuen Optionen und gibt wie heute `gear`, `diag`, `ok` zurück. Das ist harmlos, weil die Tests dieses Tasks ohne Tour laufen (`tourSeen` ist im `fakeCtx` gesetzt).

- [ ] **Step 9: Alle Tests laufen lassen**

Run: `node test/run.js`
Expected: `… ok, 0 failed` (die bestehenden Vollbild-Tests unverändert grün)

- [ ] **Step 10: Commit**

```bash
git add apps/afterglow/main.js test/main.test.js
git commit -m "0.10.0: Ansicht mit Statusleiste - Player unter der Kopfzeile, Zahnrad statt Ecken

Inhalt in 1920x640 ab y 80, Kopfzeile mit durchsichtiger Statusecke darüber. Ziele und
Zeitleiste um 80 px versetzt. Szenen anderer Größe werden nach dem Umschalten nicht
gestreckt gezeigt, bis die neuen da sind.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Kurztour im OEM-Look

**Files:**
- Modify: `apps/afterglow/tour.js` (`WORDS`, `label`, `draw`, neue Funktionen `middle`, `drawOem`)
- Modify: `apps/afterglow/lang.js` (`DE`)
- Test: `test/main.test.js`

**Interfaces:**
- Consumes: `tour.draw(rec, L, { col, view, gearX })` aus Task 4 (`gearX`: Mitte des Zahnrads in Bildschirmpixeln).
- Produces: bei `view: 'oem'` → `{ gear: null, diag: null, ok: { x, y, w, h } }`; sonst wie heute.

- [ ] **Step 1: Failing tests ans Ende von `test/main.test.js` anhängen**

```js
test('Kurz erklärt mit Statusleiste: Pfeil zum Zahnrad, Diagnose nur als Text, keine Ecken', () => {
    require(path.join(APP, 'lang.js')).set('en');      // (the words are checked in English)
    const tour = require(path.join(APP, 'tour.js'));
    const L = require(path.join(APP, 'player.js')).layout(1920, 640, false, { corners: false });
    const xs = [], arcs = [], said = [];
    const rec = {
        fillRect() {}, roundRect() {},
        arc(cx, cy, r0, r1, a0, a1) { arcs.push({ cx, a0 }); },
        text(s, x, y, size, c, o) { said.push(s); if (!(o && o.align)) xs.push(['text ' + s, x]); },
        line(x0, y0, x1) { xs.push(['line', Math.min(x0, x1)]); },
        circle(x, y, r) { xs.push(['circle', x - r]); },
        polyline(pts) { xs.push(['polyline', Math.min.apply(null, pts.map((p) => p[0]))]); },
    };
    const T = tour.draw(rec, L, { col: 84, view: 'oem', gearX: 300 });
    assert.strictEqual(T.gear, null); assert.strictEqual(T.diag, null);
    assert.ok(T.ok.w > 0 && T.ok.y + T.ok.h < 640, 'Got it on the page');
    assert.strictEqual(arcs.length, 0, 'no corner marks');
    xs.forEach(([what, x]) => assert.ok(x >= 84, what + ' at x ' + x));
    assert.ok(xs.some(([what, x]) => what === 'line' && x === 300), 'an arrow up to the gear');
    assert.ok(said.indexOf('Hold the controller for 1 s') >= 0, 'the diagnosis: only the controller');
    assert.ok(said.indexOf('Tap the gear') >= 0);
});

test('main: Kurz erklärt in der Ansicht mit Statusleiste - Zahnrad markiert, Tipp darauf öffnet die Einstellungen', () => withTimers(async () => {
    const st = fakeCtx({ full: true, view: 'oem', tour: true });
    const sheets = [];
    st.ctx.sheet = (sh) => { sheets.push(sh); return true; };
    await impl.start(st.ctx);
    await wait(250);
    const cv = await frame(st);
    assert.deepStrictEqual(cv.targets.map((t) => t.key).sort(), ['tour_ok', 'tour_settings']);
    const g = target(cv, 'tour_settings');
    assert.ok(g.y + g.h <= 80, 'the mark is the gear in the header');
    g.run();
    assert.strictEqual(sheets.length, 1);
    assert.ok((st.sets || []).some(([k, v]) => k === 'tourSeen' && v === true));
}));
```

- [ ] **Step 2: Tests laufen lassen, sie schlagen fehl**

Run: `node test/run.js main`
Expected: FAIL (`T.gear` nicht `null`, Ziele enthalten `tour_diag`)

- [ ] **Step 3: `tour.js` – Wörter**

In `WORDS` nach `diagHow: 'or hold the controller for 1 s',` einfügen:

```js
    tapGear: 'Tap the gear',
    diagHold: 'Hold the controller for 1 s',
    subOem: 'Where the settings and the diagnosis are',
```

- [ ] **Step 4: `tour.js` – `label` mit wählbarer Tipp-Zeile**

`label` ersetzen durch

```js
/** a corner's words under its mark: the name, and how to get there in two lines (tap: the first, default "Tap here") */
function label(rec, x, y, k, name, how, align, tap) {
    txt(rec, name, x, y, 40 * k, WHITE, 'np_bold', align);
    txt(rec, tap || WORDS.tap, x, y + 44 * k, 26 * k, SOFT, 'np_label', align);
    txt(rec, how, x, y + 76 * k, 26 * k, SOFT, 'np_label', align);
}
```

- [ ] **Step 5: `tour.js` – Mitte auslagern, OEM-Variante**

In `draw` den Teil ab `// the middle: what this is, and the way out` bis vor `return …` sowie das `return` ersetzen durch

```js
    return { gear: L.gear, diag: L.diag, ok: middle(rec, L, WORDS.sub) };
```

Am Anfang von `draw` (erste Zeile im Körper) einfügen:

```js
    if (opts && opts.view === 'oem') return drawOem(rec, L, opts);
```

Vor `function draw` einfügen:

```js
/** the middle: what this is, and the way out -> the "Got it" button's rect */
function middle(rec, L, sub) {
    const k = L.k, cx = L.w / 2;
    txt(rec, WORDS.title, cx, 360 * k, 56 * k, WHITE, 'np_bold', 'center');
    txt(rec, sub, cx, 408 * k, 28 * k, DIM, 'np_label', 'center');
    const bw = 360 * k, bh = 80 * k, bx = cx - bw / 2, by = 452 * k;
    rec.roundRect(bx, by, bw, bh, bh / 2, OK_BG);
    txt(rec, WORDS.ok, cx, by + bh / 2 + 10 * k, 30 * k, OK_FG, 'np_bold', 'center');
    txt(rec, WORDS.hint, cx, by + bh + 54 * k, 22 * k, DIM, 'np_label', 'center');
    return { x: bx, y: by, w: bw, h: bh };
}

/**
 * The view with the status bar (view.js): rec and L are the page below the header. The settings are the gear in the
 * header right above (opts.gearX: its middle, screen px; view.js draws a ring round it): an arrow up to it and its
 * words. The diagnosis has no corner there: only its words, top right. No tap targets but "Got it" (main.js makes
 * the gear one).
 */
function drawOem(rec, L, opts) {
    const k = L.k, w = L.w, h = L.h, m = 36 * k, col = opts.col || 0;
    rec.fillRect(0, 0, w, h, SHADE);
    const gx = Math.max(opts.gearX || 0, col + m);
    rec.line(gx, 8 * k, gx, 64 * k, 3 * k, WHITE);
    rec.polyline([[gx - 14 * k, 24 * k], [gx, 8 * k], [gx + 14 * k, 24 * k]], 3 * k, WHITE);
    label(rec, Math.max(gx - 24 * k, col + m), 120 * k, k, WORDS.gear, WORDS.gearHow, null, WORDS.tapGear);
    txt(rec, WORDS.diag, w - m, 120 * k, 40 * k, WHITE, 'np_bold', 'right');
    txt(rec, WORDS.diagHold, w - m, 164 * k, 26 * k, SOFT, 'np_label', 'right');
    return { gear: null, diag: null, ok: middle(rec, L, WORDS.subOem) };
}
```

Im Kopfkommentar von `tour.js` bei `draw(rec, L, opts)` ergänzen: „opts.view 'oem' (view.js): no corners - an arrow up to the header's gear (opts.gearX), the diagnosis as words only; gear and diag null“.

- [ ] **Step 6: `lang.js` – deutsche Texte**

In `DE` nach `'or hold the controller for 1 s': 'oder Controller 1 s gedrückt halten',` einfügen:

```js
    'Tap the gear': 'Aufs Zahnrad tippen',
    'Hold the controller for 1 s': 'Controller 1 s gedrückt halten',
    'Where the settings and the diagnosis are': 'Wo die Einstellungen und die Diagnose sind',
```

- [ ] **Step 7: Alle Tests laufen lassen**

Run: `node test/run.js`
Expected: `… ok, 0 failed` (auch der bestehende Test „Kurz erklärt: Viertelkreise …“)

- [ ] **Step 8: Commit**

```bash
git add apps/afterglow/tour.js apps/afterglow/lang.js test/main.test.js
git commit -m "0.10.0: Kurz erklärt in der Ansicht mit Statusleiste - Pfeil zum Zahnrad

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Vorschaubilder und Prüfung

**Files:**
- Modify: `test/view.test.js`
- Erzeugt (lokal, `preview/` ist git-ignoriert): `preview/view-oem-awake.png`, `preview/view-oem-idle.png`

**Interfaces:**
- Consumes: `view.rect`, `view.drawHeader`, `view.HEAD_H`, `view.STATUS_X` (Task 1); `P.layout(…, { corners: false })`, `P.draw` (Task 2).

- [ ] **Step 1: Vorschau-Test ans Ende von `test/view.test.js` anhängen**

Oben in der Datei die Importzeilen ersetzen durch

```js
const { test, assert, app, kit, writePreview } = require('./h');
const view = app('view');
const P = app('player');
const { Recorder, setImage, play } = kit('record');
const { Canvas } = kit('canvas');
```

Am Ende anhängen:

```js
const solid = (w, h, rgb) => { const d = new Uint8Array(w * h * 4); for (let i = 0; i < d.length; i += 4) { d[i] = rgb[0]; d[i + 1] = rgb[1]; d[i + 2] = rgb[2]; d[i + 3] = 255; } return d; };
const model = { source: 'demo', iface: 'ok', hasTrack: true, title: 'Ölspur im Regen', artist: 'Ännchen & die Söhne', album: 'Grauzone', trackKey: '2', elapsedMs: 94000, totalMs: 250000, paused: false, coverId: 'c2' };

test('view: Vorschauen mit Statusleiste, wach und ruhend (die Statusleiste der HMI nachgezeichnet)', () => {
    const R = view.rect('oem', 1920, 720);
    const A = P.layout(R.w, R.h, false, { corners: false });
    setImage(7102, R.w, R.h, solid(R.w, R.h, [60, 20, 70])); setImage(7103, R.w, R.h, solid(R.w, R.h, [25, 8, 30]));
    const ids = { cur: { awake: 7102, idle: 7103 }, prev: null };
    for (const [name, idle] of [['view-oem-awake', 0], ['view-oem-idle', 1]]) {
        const shot = new Canvas(1920, 720).clear([0, 0, 0, 255]);
        // what the HMI shows under the see-through corner in the car (faked for the picture)
        shot.text('12:34', 1880, 52, 32, [255, 255, 255, 255], { font: 'label', literal: true, align: 'right' });
        shot.text('LTE   BT', 1720, 50, 24, [190, 190, 190, 255], { font: 'label', literal: true, align: 'right' });
        const body = new Recorder(R.w, R.h);
        P.draw(body, A, model, { idle, xfade: null, animating: false }, ids, {});
        const bc = new Canvas(R.w, R.h); play(body.words(), bc); shot.blit(bc, R.x, R.y);
        const head = new Recorder(1920, view.HEAD_H);
        view.drawHeader(head, 1920, { fade: idle });
        const hc = new Canvas(1920, view.HEAD_H); play(head.words(), hc);
        assert.strictEqual(hc.d[(30 * 1920 + 1600) * 4 + 3], 0, 'the status corner see-through');
        assert.strictEqual(hc.d[(30 * 1920 + 40) * 4 + 3], 255, 'the strip left of it opaque');
        shot.blit(hc, 0, 0);
        writePreview(name, shot);
    }
});
```

- [ ] **Step 2: Test laufen lassen**

Run: `node test/run.js view`
Expected: `4 ok, 0 failed`; die Bilder liegen in `preview/view-oem-awake.png` und `preview/view-oem-idle.png`.

- [ ] **Step 3: Bilder ansehen**

Beide PNGs öffnen und prüfen: schwarzer Streifen oben mit „Afterglow“ und Zahnrad, rechts die nachgezeichnete Uhr, Cover und Knöpfe darunter vollständig sichtbar, nichts abgeschnitten. Im Ruhebild sind Titel und Zahnrad weg, der Streifen bleibt. Bei Abweichungen `TITLE_X`, `TITLE_SIZE`, `GEAR_R` in `view.js` anpassen und Task-1-Tests erneut laufen lassen.

- [ ] **Step 4: Gesamte Testsuite**

Run: `node test/run.js`
Expected: `… ok, 0 failed`

- [ ] **Step 5: Commit**

```bash
git add test/view.test.js      # (preview/ is git-ignored: the pictures stay local)
git commit -m "0.10.0: Vorschaubilder der Ansicht mit Statusleiste

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 6: Emulator (von Hand, mit dem Nutzer)**

Afterglow im Emulator `idemu` starten (Anleitung `BMW-MGU-Knowledge-Base/development/EMULATORS.md`). Prüfen: Einstellungen → Darstellung → Ansicht → „Mit Statusleiste“; Player springt unter die Kopfzeile, Zahnrad öffnet die Einstellungen, Controller nach oben ebenso, Controller lang drücken öffnet die Diagnose, Controller nach links geht zurück, Zurückschalten auf „Vollbild“ stellt den alten Zustand her. Ergebnis dem Nutzer berichten, nichts weiter committen.

- [ ] **Step 7: Fahrzeugtest vorbereiten (nicht ausführen)**

Dem Nutzer die Prüfpunkte für das Auto nennen: Scheint die echte Statusleiste durch die durchsichtige Ecke? Trifft der Tipp das Zahnrad? Wie wirkt der Ruhemodus nachts? Funktioniert Zurück? Installation und Test im Auto nur auf ausdrücklichen Auftrag. Danach den Nachtrag für `RENDERING_IDRIVE7_RENDERD.md` §6 vorschlagen, nicht ungefragt schreiben.
