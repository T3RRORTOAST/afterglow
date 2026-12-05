# Now Playing (`gs_nowplaying`)

Eine iDrive-7-App (MGU, Zentraldisplay 1920×720), die das gerade laufende Lied modern darstellt:

- **Startbildschirm-Kachel „Glas“:** das unscharfe Cover als Fläche, darauf das scharfe Cover, Titel, Interpret und
  eine dünne Zeitleiste mit Zeiten. Keine Knöpfe. Ein Tipp öffnet das Vollbild.
- **Vollbild für Nachtfahrten:** links das Cover, rechts Titel, Interpret, Album, Zeitleiste und Knöpfe, über einem
  unscharfen Cover-Hintergrund. Nach 8 s ohne Eingabe folgt der **Ruhemodus**: Alles außer dem Cover blendet aus, der
  Hintergrund wird dunkler, und die Zeitleiste ist nur noch ein Haarstrich. Jede Eingabe (Tipp, Dreh, Druck) weckt den
  Bildschirm; die erste Eingabe im Ruhemodus weckt nur.
- **Bedienung im Vollbild** (GPU-Renderer): Tipp auf ⏮ ⏯ ⏭, oder Controller drehen (ein Ring wandert über die drei
  Knöpfe) und drücken. Lang drücken (1 s) öffnet die Diagnose, nach links schieben geht zurück. Jeder Druck leuchtet kurz
  auf. **Spulen:** Finger auf die Zeitleiste und ziehen; der Knopf folgt, die Zeit zeigt das Ziel, beim Loslassen springt
  das Lied dorthin.

## Grenzen dieses Prototyps

- **Nur Anzeige.** Mit der echten Quelle leuchten Wiedergabe/Pause, Vor und Zurück nur auf (Spulen springt zurück) und schreiben
  `control: <Aktion> (display only)` ins Log. Die App ruft keine Methoden auf und schreibt keine Felder. Nur die
  Demo-Quelle (Emulator, PC) folgt den Knöpfen: Lied vor/zurück, Pause, Spulen.
- **Quelle:** nur `HmiMediaState` (Instanz `HMI_CID`, Felder `playerMetadata`, `trackProgress` und `coverArt`). Diese
  Quelle liefert, was die HMI selbst als Medium anzeigt, also vor allem Bluetooth-Audio. **CarPlay ist nicht eingebaut**
  und folgt in einer späteren Phase. Ob CarPlay- oder Bluetooth-Daten auch über andere Schnittstellen kommen (MediaPlayer je
  Quelle, CarPlayManager), prüft die Diagnose nur lesend (`probe.js`), solange sie offen ist.
- Dazu kommt der Drehgeber (`FrontCCU.statusRotaryEncoderState`, nur lesend), um das Vollbild zu wecken.
- Kein Internet, keine Spotify-API, kein Kombi, kein HUD.
- Der Ruhemodus braucht den GPU-Renderer (`idrive7-renderd`) und das Controller-Gate. Ohne beides zeichnet die App als
  PNG in den Bildbereich der HMI, dann ohne Ruhemodus und ohne Bedienung.
- Touch im Vollbild braucht den Dialekt mgu-render/1 mit Pixmaps (`"pixmaps": true` in `app.json`, Kit-Änderung siehe
  `kit/PATCHES-np.md`). Bietet der Renderer keine Pixmaps, fällt die App auf den Upstream-Dialekt zurück: Bilder und
  Controller gehen dann, Touch nicht.
- **Im Auto noch nicht geprüft.** Offene Fragen: Kommt das Bluetooth-Cover über `coverArt` an, in welchem Format und in
  welcher Größe? Gibt es `trackProgress` für Bluetooth? Welches Seitenverhältnis hat die große Kachel im G23? Bei diesen
  Fragen hilft die **Diagnose** (siehe unten).

## Aufbau

```
apps/gs_nowplaying/
  main.js     verbindet alles: Quelle, Covers, Kachel, Vollbild, Diagnose, Controller
  media.js    Modell aus HmiMediaState (meta.js: Felder lesen, chunks.js: Cover-Teilstücke)
  demo.js     Demo-Lieder für PC und Emulator
  decode.js   PNG (eigener Decoder) und JPEG (jpeg_decoder.js = jpeg-js)
  img.js      Verkleinern, Weichzeichnen, Ton, abgerundetes Einsetzen, Schatten
  cover.js    Cover-Cache und fertige, deckende Szenen in Zielgröße
  tile.js     Kachel (Bild für die große, Textzellen für die halbe Kachel)
  player.js   Vollbild, Ruhemodus, Überblendungen
  diag.js     zeichnet eine Diagnoseseite
  NOTICE      Herkunft und Lizenztexte, geht mit ins Paket
  report.js   Diagnose in fünf Seiten und als Datei (diagnose.txt / diagnose.json)
  hmijob.js   startet den Kachel-Scan einmal, spät, und legt das Ergebnis ab
  hmi_scan.js liest HmiMain3D und die .pbw-Dateien: welche Startbildschirm-Kacheln Bilder tragen (nur lesend)
  fmt.js      Zeiten, ASCII-Umschrift, Kürzen
kit/          Kopie von cauliflowermossgrape/idrive7-apps (Runtime, Renderer 2.1.11, Werkzeuge)
              plus eigene Schrift-Atlanten kit/runtime/fonts/np_*.json (mit Umlauten)
test/         node test/run.js
tools/        bake_np_fonts.py backt die Schriften
```

Weil der Renderer Bilder nach dem nächstgelegenen Pixel skaliert und Bilder kein Alpha pro Pixel haben, setzt
`cover.js` pro Cover und Layout ein fertiges Bild zusammen und schickt es nur bei einer Änderung an den Renderer. Text,
Leiste und Knöpfe werden live darüber gezeichnet.

## Diagnose

Öffnen: im Vollbild den Controller 1 s gedrückt halten oder unten den Knopf „Diagnose“ wählen. Die Seiten wechseln mit
den HMI-Knöpfen „Vorige Seite“ und „Weiter“. Oben steht, auf welcher Seite man ist, unten rechts Version, Seite und Uhrzeit,
damit ein Foto für sich spricht.

| Seite | Inhalt |
|---|---|
| Quelle | HmiMediaState erreichbar, Meldungen für Titel und Position, Darstellung, Renderer-Fähigkeiten |
| Cover | Teilstücke, Format (JPEG/PNG), Größe, Dekodierzeit, Fehler |
| Schnittstellen | weitere Medienquellen nur lesend geprüft (CarPlay, MediaPlayer je Quelle, …) |
| HMI-Kacheln | Kachel-Vorlagen der HMI: welche ein Bild tragen, mit Maske, Größe (Scan 60 s nach dem Start, einmal je HMI-Stand) |
| System | Laufzeit, Speicher, Node, Stand der Berichtsdatei |

Dieselben Werte schreibt die App als `diagnose.txt` und `diagnose.json` in ihren Datenordner: 90 s nach dem Start, alle
10 min und alle 10 s, solange die Diagnose offen ist. Dazu kommt `hmi_scan.json`. Keine Titel, Interpreten oder Bilder.
Abholen per ENET, nur lesend: `setup/4-nowplaying-diagnose-holen.sh` legt die Dateien unter `setup/state/nowplaying/` ab.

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

Dieses Repo ist eine Store-Quelle (`mgu-repo.json` in der Wurzel, Kanal „Branch“). Der Store baut die App auf der
Headunit und lädt dafür nur den App-Ordner, `kit/tools/build.py` und die Pfade unter `"shared"` (etwa 3 MB); Tests,
Emulator, Renderer-Quellen und Vorschauen bleiben auf GitHub. Ins installierte Paket kommt nur, was die App lädt
(`"package"` in `app.json`, etwa 1,2 MB). `node test/run.js store_build` stellt diesen Ablauf nach.

Kein BMW-SDK im Repo: `oap-sdk/` ist ignoriert; die Headunit legt dort das SDK ihrer Spender-App ab.

Die Quelle verlangt `idrive7-renderd` 2.1.11 und `mgu-inputgate` 1.0.0. Der Store bindet Werkzeuge an ihre erste
Quelle: Wer sie schon aus cauliflowermossgrape/idrive7-apps hat, aktualisiert sie dort (die aktuelle Fassung ist neuer
als 2.1.11). Am Fahrzeug wird nichts ohne ausdrücklichen Auftrag installiert.

## Herkunft und Lizenzen

- Kit: © cauliflowermossgrape u. a., MIT (`LICENSE`).
- `apps/gs_nowplaying/jpeg_decoder.js`: jpeg-js 0.4.4, BSD-3-Clause. Für Node 8 eine Zeile geändert. Liegt oben im
  App-Ordner, weil `build.py` Unterordner zu `.pack`-Dateien packt (ein `require` dorthin ginge im Auto ins Leere).
- Schriften `np_*`: aus der Ubuntu-Schriftfamilie gebacken (Ubuntu Font Licence 1.0, https://ubuntu.com/legal/font-licence).
- `hmi_scan.js` und `probe.js` übernehmen Teile von arefahmad/idrive7-apps (MIT). Herkunft und alle Lizenztexte stehen in
  `apps/gs_nowplaying/NOTICE`; die Datei geht mit ins Paket.
- Wie die Cover-Teilstücke zusammengesetzt werden, ist eigenständig geschrieben. Die Feldnamen von `HmiMediaState`
  stammen aus der öffentlichen App „Cockpit Plus“ (GPL-3.0), deren Code nicht übernommen wurde.
