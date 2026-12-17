# Afterglow: zweite Ansicht „Mit Statusleiste“ (OEM-Look)

Stand 2026-12-17 · Ziel-Version 1.0.0 · Branch `beta`

> **Entwurf angepasst (2026-12-17, nach zwei Tests im Auto), der Code geht vor:** Die Ansicht trägt oben die
> **Kopfzeile des Kits**, wie die Kit-Apps (Warm-Up): links Home (HMI), dann „Afterglow“, die Tabs **Player** und
> **Einstellungen** und bei der Demo ein DEMO-Schild, alles im Schwarz der HMI-Leiste. Rechts daneben bleibt die
> Statusecke der HMI durchsichtig und unbeansprucht (Symbole, Uhr, Runterziehen). Umgesetzt über `display.setHeader`
> (Kit-Patch, `kit/PATCHES-np.md`). Die **Einstellungen** öffnet der Tab (oder der Controller nach oben); das Cover
> ist kein Ziel. Die **Diagnose** öffnet der lange Controller-Druck. Die **Kurztour** wird je Ansicht gemerkt
> (`tourSeen`, `tourOemSeen`): Nach dem Umstellen auf diese Ansicht kommt sie einmal und zeigt mit einem Pfeil auf den
> Tab Einstellungen; im Vollbild zeigt sie wie bisher in die Ecken. Verworfen: die ganz durchsichtige Leiste mit der
> originalen HMI-Kopfzeile (im Auto ein weißer Streifen, beim Runterziehen schwarz mit Strichen). Die Abschnitte unten
> zur eigenen Kopfzeile, zur Statusecke und zum Zahnrad sind damit überholt und müssen bei Gelegenheit nachgezogen
> werden.

## Ziel

Afterglow startet wie bisher im Vollbild. In den Einstellungen lässt sich eine zweite Ansicht wählen, die wie eine
BMW-eigene iDrive-App wirkt: oben steht die Statusleiste der HMI (Uhr, Empfang, Symbole), die App beginnt darunter.

```
Vollbild (Standard, wie heute)               Mit Statusleiste (OEM-Look)
┌────────────────────────────────────┐      ┌──────────────────────────────────┬────────────┐ 0
│(⚙ unsichtbar)      (Diag unsichtb.)│      │      Afterglow  ⚙                │ 📶 ☎ 12:34 │ ← schwarz; rechts HMI
│                                    │      ├──────────────────────────────────┴────────────┤ 80
│  [Cover]   Titel / Interpret       │      │  [Cover]   Titel / Interpret                  │
│            ━━━━●━━━━━━  1:34 4:10  │      │            ━━━━●━━━━━━  1:34 4:10             │ Inhalt 1920×640
│            ⏮   ⏯   ⏭               │      │            ⏮   ⏯   ⏭                          │
└────────────────────────────────────┘      └───────────────────────────────────────────────┘ 720
```

## Entscheidungen

| Frage | Entscheidung |
|---|---|
| Weg | Renderer-Fläche bleibt 1920×720 (`place.full`); Afterglow zeichnet in einen Innenrahmen und lässt die Statusecke durchsichtig. Kit-Layout `standard` (B) und Umschalten auf `"chrome": true` (C) verworfen: B schaltet Glow, Ruhemodus, Touch und Controller ab und verkleinert auf 1600×520; C braucht einen Kit-Patch, Glow und Pixmaps verlangen `chrome: false`. |
| Linke HMI-Spalte (Home, Zurück-Pfeil) | Nicht freigelassen. Der Inhalt geht über die volle Breite. |
| Kopfzeile links | „Afterglow“ und ein sichtbares Zahnrad. |
| Diagnose im OEM-Look | Nur durch langes Drücken des Controllers (1 s). Kein Symbol, keine unsichtbare Ecke. |
| Ruhemodus im OEM-Look | Schwarzer Streifen bleibt; „Afterglow“ und Zahnrad blenden mit den Knöpfen aus. |
| Standard | `full` (Vollbild). |

## Aufbau

### Neue Datei `apps/afterglow/view.js`

Eine Aufgabe: die Geometrie und die Kopfzeile der Ansicht. Keine Abhängigkeit von `main.js`.

- `mode(v)`: `'oem'` nur bei genau diesem Wert, sonst `'full'`.
- `rect(mode, w, h)` → Inhaltsrechteck in Bildschirmpixeln: `full` `{x:0, y:0, w, h}`, `oem` `{x:0, y:HEAD_H, w, h - HEAD_H}`.
- `drawHeader(rec, w, opts)` zeichnet in Bildschirmpixeln:
  - schwarze Leiste `0..w × 0..HEAD_H`, unten 2 px Linie `#ffffff` mit Alpha 0.22 (wie `display.js` `_drawChrome`);
  - „Afterglow“ ab `TITLE_X` und daneben das Zahnrad, Schrift `np_label` oder `np_bold`, Farbe wie der übrige Text;
  - die Statusecke `STATUS_X..w × 0..STATUS_H` mit `clip(…).clear(0)` durchsichtig, damit die HMI-Leiste darunter zu
    sehen ist (derselbe Weg wie `_drawChrome`). Das geschieht als Erstes, und danach zeichnet nichts mehr in die Ecke:
    Der Software-Pfad (`play`) beachtet `clip` nicht und würde sonst die ganze Kopfzeile löschen;
  - `opts.fade` (0..1, der Ruhewert `st.idle`) blendet Titel und Zahnrad aus, nicht den Streifen;
  - `opts.ink` (Alpha der Schrift, `night.js` `LEVELS.text`) dimmt die Schrift nachts wie den übrigen Text;
  - gibt das Tap-Ziel des Zahnrads zurück: `{ x, y, w, h }` mit `x ≥ TOUCH_X`.
- Konstanten an einer Stelle, nach dem Fahrzeugtest nachzuziehen: `HEAD_H = 80`, `STATUS_X = 1340`, `STATUS_H = 76`
  (aus `kit/runtime/display.js` `HMI`/`FULL`), `TOUCH_X = 84` (`touch_area` der Renderer, KB
  `RENDERING_IDRIVE7_RENDERD.md` §6.1), `TITLE_X = 100`, also rechts vom Home-Symbol der HMI.

### Änderungen in `apps/afterglow/main.js`

- `const viewMode = () => view.mode(settings.get('view'))`.
- `renderPlayer()`, nur im Zweig `full` (Renderer-Vollbild):
  - `r = view.rect(viewMode(), pl.w, pl.h)`; Layouts mit `P.layout(r.w, r.h, …)` statt `pl.w, pl.h`.
  - `sr` in Inhaltsgröße (`r.w × r.h`), eingefügt mit `cv.xf(1, r.x, r.y).append(sr).xf()`.
  - Danach, nur bei `oem`: die Kopfzeile in einen eigenen Recorder `hr` der Größe `pl.w × HEAD_H`
    (`view.drawHeader(hr, pl.w, { fade: st.idle, ink })`), eingefügt mit `cv.xf(1, 0, 0).append(hr).xf()`. So macht
    es auch `display.js` `_drawChrome`; dessen `clear(0)` im angehängten Recorder macht die Stelle der ganzen Fläche
    durchsichtig. Das Zahnrad wird ein Ziel mit dem Schlüssel `settings`, umgerechnet wie die übrigen Ziele.
  - Umrechnung der Tap-Ziele aus `sr.targets` mit Versatz `r.x, r.y`.
- `barMs()` (Ziehen an der Zeitleiste): Layout aus `r.w × r.h`, Fingerposition um `r.x, r.y` versetzt.
- Unsichtbare Ecken (`L.gear`, `L.diag` aus `player.js`) im OEM-Look nicht als Ziele: `player.draw` bekommt dafür eine
  Option (z. B. `L.corners = false`), statt dass `main.js` Ziele nachträglich entfernt.
- `settings.onChange`: `view` braucht nichts Eigenes; das bestehende `kick()` zeichnet neu, der Szenen-Schlüssel enthält
  `w×h`, also baut `cover.js` die Szenen neu. Die Szenen der alten Größe werden freigegeben wie bei einem Designwechsel;
  kein Bild darf kurz gestreckt auf der neuen Größe erscheinen (Fehler aus 0.7.3, behoben in 0.7.4).
- Zweig `!full` (Software-Pfad, Layout `standard`, PC): unverändert; `view` wird dort ignoriert.
- Diagnoseseite (`renderDiag`) und Einstellungsseite (`sheetTop()`) unverändert.

### Kurztour (`tour.js`)

- Neue Option `opts.view`. Bei `oem`: die Markierung liegt auf dem Zahnrad in der Kopfzeile (Ziel aus `drawHeader`),
  für die Diagnose nur der Text „Controller 1 s gedrückt halten“ ohne Markierung oben rechts.
- Bei `full`: wie heute.

### Einstellung (`app.json`, `lang.js`)

Erste Einstellung im Abschnitt „Display“ („Darstellung“), vor „Design“:

```json
{ "key": "view", "label": "View", "section": "Display", "type": "choice", "default": "full",
  "options": [["full", "Full screen"], ["oem", "With status bar (like BMW apps)"]] }
```

Deutsch in `lang.js`: „Ansicht“, „Vollbild“, „Mit Statusleiste (wie BMW-Apps)“.

## Bedienung im OEM-Look

| Was | Wie |
|---|---|
| Einstellungen | Tipp aufs Zahnrad oder Controller nach oben |
| Diagnose | Controller 1 s gedrückt halten |
| Zurück | Controller nach links oder BACK-Taste (wie heute). Tipp bei x < 84 geht an die HMI, wie heute |
| ⏮ ⏯ ⏭ | Wie heute. Der Controller-Ring bleibt auf diesen drei, das Zahnrad ist nicht im Ring |
| Ruhemodus | Erster Tipp oder Dreh weckt nur auf, wie heute |

## Fehlerfälle

- Unbekannter Wert in `view` → Vollbild.
- Kein Renderer-Vollbild → Verhalten wie heute, `view` ohne Wirkung.
- Zeigt die HMI ihre Leiste im Auto nicht unter der durchsichtigen Ecke: oben rechts bleibt es schwarz (eine leere
  Leiste, kein Absturz). Die Maße stehen nur in `view.js`.

## Tests

- `test/view.test.js` (neu): `mode()` mit Rückfall; `rect()` für beide Ansichten; `drawHeader`: Streifen schwarz,
  Statusecke Alpha 0, Zahnrad-Ziel mit `x ≥ 84`, Titel und Zahnrad bei `fade = 1` unsichtbar, Streifen bleibt.
- `test/main.test.js`: im OEM-Look sind die Knopf-Ziele und die Zeitleiste um 80 px versetzt richtig, es gibt keine
  Ziele in den Ecken, das Zahnrad öffnet die Einstellungen; Umschalten erzeugt Szenen der neuen Größe.
- `test/manifest.test.js`: `view` mit Standard `full` und deutschen Texten.
- Alle bestehenden Tests mit 1920×720 bleiben unverändert grün.

## Ausprobieren

1. Vorschaubilder `preview/view-oem-*.png`: OEM-Look wach, im Ruhemodus, nachts, mit Glow. Für die Vorschau wird unter die
   durchsichtige Ecke eine Statusleiste nachgezeichnet, damit das Ergebnis zu sehen ist. Nur lokal.
2. Emulator `idemu`: Umschalten in den Einstellungen, Touch und Controller.
3. Auto (G23): Scheint die echte Statusleiste durch? Trifft der Tipp das Zahnrad? Wie wirkt der Ruhemodus nachts?
   Funktioniert Zurück?

## Nicht in diesem Schritt

- Linke HMI-Spalte freilassen.
- Quellname in der Kopfzeile.
- OEM-Look für die Diagnoseseite.
- README-Absatz und Screenshot (nach dem Fahrzeugtest).
- Nachtrag zur Wissensdatenbank (`RENDERING_IDRIVE7_RENDERD.md` §6): ob die HMI-Leiste unter durchsichtigen Stellen
  einer `chrome: false`-App zu sehen ist. Wird nach dem Fahrzeugtest vorgeschlagen, nicht ungefragt geschrieben.
