# Now Playing (`gs_nowplaying`)

Eine iDrive-7-App (MGU, Zentraldisplay 1920×720), die das gerade laufende Lied modern darstellt:

- **Startbildschirm-Kachel „Glas“:** das unscharfe Cover als Fläche, darauf das scharfe Cover, Titel, Interpret und
  eine dünne Zeitleiste mit Zeiten. Keine Knöpfe. Ein Tipp öffnet das Vollbild.
- **Vollbild für Nachtfahrten:** links das Cover, rechts Titel, Interpret, Album, Zeitleiste und Knöpfe, über einem
  unscharfen Cover-Hintergrund. Nach 8 s ohne Eingabe folgt der **Ruhemodus**: Alles außer dem Cover blendet aus, der
  Hintergrund wird dunkler, und die Zeitleiste ist nur noch ein Haarstrich. Ein Dreh am Controller weckt den Bildschirm.

## Grenzen dieses Prototyps

- **Nur Anzeige.** Wiedergabe/Pause, Vor und Zurück sind eingezeichnet, lösen aber nichts aus. Die App ruft keine
  Methoden auf und schreibt keine Felder.
- **Quelle:** nur `HmiMediaState` (Instanz `HMI_CID`, Felder `playerMetadata`, `trackProgress` und `coverArt`). Diese
  Quelle liefert, was die HMI selbst als Medium anzeigt, also vor allem Bluetooth-Audio. **CarPlay ist nicht eingebaut**
  und folgt in einer späteren Phase.
- Dazu kommt der Drehgeber (`FrontCCU.statusRotaryEncoderState`, nur lesend), um das Vollbild zu wecken.
- Kein Internet, keine Spotify-API, kein Kombi, kein HUD.
- Der Ruhemodus braucht den GPU-Renderer (`idrive7-renderd`) und das Controller-Gate. Ohne beides zeichnet die App als
  PNG in den Bildbereich der HMI, dann ohne Ruhemodus.
- **Im Auto noch nicht geprüft.** Offene Fragen: Kommt das Bluetooth-Cover über `coverArt` an, in welchem Format und in
  welcher Größe? Gibt es `trackProgress` für Bluetooth? Welches Seitenverhältnis hat die große Kachel im G23? Bei diesen
  Fragen hilft die Seite **Diagnose**: im Vollbild den Controller lange drücken oder in der Software-Darstellung den
  Knopf „Diagnose“ wählen.

## Aufbau

```
apps/gs_nowplaying/
  main.js     verbindet alles: Quelle, Covers, Kachel, Vollbild, Diagnose, Controller
  media.js    Modell aus HmiMediaState (meta.js: Felder lesen, chunks.js: Cover-Teilstücke)
  demo.js     Demo-Lieder für PC und Emulator
  decode.js   PNG (eigener Decoder) und JPEG (vendor/jpeg-js)
  img.js      Verkleinern, Weichzeichnen, Ton, abgerundetes Einsetzen, Schatten
  cover.js    Cover-Cache und fertige, deckende Szenen in Zielgröße
  tile.js     Kachel (Bild für die große, Textzellen für die halbe Kachel)
  player.js   Vollbild, Ruhemodus, Überblendungen
  diag.js     Diagnoseseite
  fmt.js      Zeiten, ASCII-Umschrift, Kürzen
kit/          Kopie von cauliflowermossgrape/idrive7-apps (Runtime, Renderer 2.1.11, Werkzeuge)
              plus eigene Schrift-Atlanten kit/runtime/fonts/np_*.json (mit Umlauten)
test/         node test/run.js
tools/        bake_np_fonts.py backt die Schriften
```

Weil der Renderer Bilder nach dem nächstgelegenen Pixel skaliert und Bilder kein Alpha pro Pixel haben, setzt
`cover.js` pro Cover und Layout ein fertiges Bild zusammen und schickt es nur bei einer Änderung an den Renderer. Text,
Leiste und Knöpfe werden live darüber gezeichnet.

## Testen ohne Auto

```bash
node test/run.js
```

Alle Unit-Tests. Vorschaubilder landen in `preview/`.

```bash
node test/make_fixtures.js
```

Erzeugt die Test-Covers neu (braucht `sips` unter macOS).

```bash
node kit/tools/emu.js gs_nowplaying
```

Emulator unter http://localhost:8077, dort mit Demo-Liedern.

```bash
python3 kit/tools/build.py gs_nowplaying --preview-only
```

Offline-Vorschau des Pakets, ohne SDK.

Die App läuft im Auto unter Node 8.16. `test/syntax.test.js` prüft, dass keine neuere Syntax verwendet wird.

## Installation

Über eine eigene Store-Quelle (`mgu-repo.json`). Sie verlangt `idrive7-renderd` 2.1.11 und `mgu-inputgate` 1.0.0.
Achtung: Der Store bindet Werkzeuge an ihre erste Quelle. Wer `idrive7-renderd` schon aus einer anderen Quelle hat,
behält dessen Fassung. Am Fahrzeug wird nichts ohne ausdrücklichen Auftrag installiert.

## Herkunft und Lizenzen

- Kit: © cauliflowermossgrape u. a., MIT (`LICENSE`).
- `apps/gs_nowplaying/vendor/jpeg-js`: jpeg-js 0.4.4, BSD-3-Clause. Für Node 8 eine Zeile geändert, siehe `PATCHES.md`.
- Schriften `np_*`: aus der Ubuntu-Schriftfamilie gebacken (Ubuntu Font Licence 1.0, https://ubuntu.com/legal/font-licence).
- Wie die Cover-Teilstücke zusammengesetzt werden, ist eigenständig geschrieben. Die Feldnamen von `HmiMediaState`
  stammen aus der öffentlichen App „Cockpit Plus“ (GPL-3.0), deren Code nicht übernommen wurde.
