# Now Playing (`gs_nowplaying`)

Eine iDrive-7-App (MGU, Zentraldisplay 1920×720), die das gerade laufende Lied modern darstellt:

![Vollbild: Cover links, Titel, Zeitleiste und Knöpfe rechts](docs/screenshots/player.jpg)

| Startbildschirm-Kachel (groß) | Ruhemodus | Bedienelemente links |
|---|---|---|
| ![Kachel](docs/screenshots/kachel.jpg) | ![Ruhemodus: nur das Cover](docs/screenshots/player-ruhemodus.jpg) | ![Gespiegelt](docs/screenshots/player-links.jpg) |

<sub>Mit dem Zeichencode der App gerendert (`P.draw`, `tile.draw`), Cover und Lied sind erfunden. Im Auto beschneidet die
HMI die Kachel und legt ihren Schatten darüber.</sub>

- **Startbildschirm-Kachel „Glas“:** das unscharfe Cover als Fläche, darauf das scharfe Cover, Titel, Interpret und
  eine dünne Zeitleiste mit Zeiten. Keine Knöpfe. Ein Tipp öffnet das Vollbild.
- **Vollbild für Nachtfahrten:** links das Cover, rechts Titel, Interpret, Album, Zeitleiste und Knöpfe, über einem
  unscharfen Cover-Hintergrund. Nach 8 s ohne Eingabe (einstellbar, abschaltbar) folgt der **Ruhemodus**: Alles außer dem Cover blendet aus, der
  Hintergrund wird dunkler, und die Zeitleiste ist nur noch ein Haarstrich. Jede Eingabe (Tipp, Dreh, Druck) weckt den
  Bildschirm; die erste Eingabe im Ruhemodus weckt nur.
- **Bedienung im Vollbild** (GPU-Renderer): Tipp auf ⏮ ⏯ ⏭, oder Controller drehen (ein Ring wandert über die drei
  Knöpfe) und drücken. Lang drücken (1 s) öffnet die Diagnose, nach links schieben geht zurück. Jeder Druck leuchtet kurz
  auf. **Spulen:** Finger auf die Zeitleiste und ziehen; der Knopf folgt, die Zeit zeigt das Ziel, beim Loslassen springt
  das Lied dorthin.

## Designs

Das Vollbild gibt es in acht Designs (Einstellung **Design**). Der Ruhemodus ist bei allen gleich: nur das Cover in der
Mitte, bei „Nacht“ auf Schwarz.

![Die acht Designs](docs/screenshots/designs.jpg)

| # | Design | Aufbau | Zeitleiste |
|---|---|---|---|
| 1 | Klassik | Cover links, Titel, Interpret, Album und Knöpfe rechts (gespiegelt wählbar) | Linie mit Knopf |
| 2 | Bühne | Cover in der Mitte, Titel rechtsbündig links davon, Knöpfe rechts | dünn unter dem Cover, Restzeit |
| 3 | Kino | Cover groß am rechten Rand, läuft ins Dunkle aus; großer Titel | volle Breite an der Unterkante |
| 4 | Ring | rundes Cover, Knöpfe auf einer Glasleiste | Ring um das Cover (Finger auf den Ring spult) |
| 5 | Vinyl | Schallplatte schaut aus der Hülle | Punktreihe |
| 6 | Welle | kleines Cover und Titel oben, Knöpfe oben rechts | Balken wie eine Tonspur (Deko: die App hört die Musik nicht) |
| 7 | Nacht | Schwarz (OLED), dünne warme Schrift, große Uhrzeit, Bernstein | Haarlinie |
| 8 | Farbfläche mit Dock | Fläche in der Farbe des Covers, Cover am rechten Rand, Knöpfe und Zeit in einem Glas-Dock | dicker Balken im Dock |

Alles wird mit denselben Mitteln gezeichnet (Szene aus `cover.js`, Overlay aus `designs.js`); nichts dreht sich oder
bewegt sich außer der Zeit.

## Einstellungen

Auf der Seite ist kein Knopf dafür zu sehen, damit nichts stört. Es gibt zwei unsichtbare Flächen:

- **Tipp in die Ecke oben links** oder **Controller nach oben schieben**: Einstellungen. Die Liste liegt über dem
  Player; Controller drehen und drücken oder tippen, „Fertig“ schließt sie.
- **Tipp in die Ecke oben rechts** oder **Controller 1 s gedrückt halten**: Diagnose.

| Einstellung | Werte |
|---|---|
| Design | **Klassik** / Bühne / Kino / Ring / Vinyl / Welle / Nacht (schwarz) / Farbfläche mit Dock |
| Ruhemodus (nur Cover, wenn unbenutzt) | an (Standard) / aus: Die Bedienelemente bleiben immer sichtbar |
| Ruhemodus nach | 5 / **8** / 15 / 30 / 60 s (nur bei Ruhemodus an) |
| Bedienelemente (nur Klassik) | **Rechts vom Cover** / Links vom Cover (die Seite gespiegelt) |
| Demo-Daten | **Auto** / Immer / Nie |

Ohne GPU-Renderer öffnet die App stattdessen die Einstellungsliste der HMI.

## Quellen und Steuerung

- **Zuerst `MediaPlayer` je Quelle** (`players.js`: Bluetooth A/B, CarPlay, Android Auto, USB; Felder
  `currentItemMetadata`, `currentItemTime`, `playerState`). Gezeigt wird die Quelle, die spielt; pausiert bleibt sie, solange
  die HMI dasselbe Lied zeigt. Das Cover kommt als Datei (Metadaten `COVER_FILE`), die App liest sie (höchstens 2 MB).
- **Sonst `HmiMediaState`** (Instanz `HMI_CID`, Felder `playerMetadata`, `trackProgress`, `coverArt`): was die HMI als
  Medium zeigt, etwa Radio. Diese Quelle ist nur Anzeige.
- **Steuerung** nur für eine `MediaPlayer`-Quelle: ⏮ ⏭ senden `ITEM_PREV` / `ITEM_NEXT` (Drücken und Loslassen über
  `sendButtonEvent`), die Zeitleiste `setTime`.
- **⏯ Pause und Weiter** schalten den Hauptlautsprecher stumm und wieder laut, genau wie ein Druck auf den
  Lautstärkeknopf des Autos (GENIVI-Audio-Manager `org.genivi.am.commandinterface.CommandControl`, `setSinkMuteState`,
  Lautsprecher 1). Das Auto pausiert dabei selbst das Telefon und setzt beim Lautschalten fort. Grund: Im G23
  (2026-12-05, Spotify über Bluetooth) beantwortete das Auto `sendButtonEvent` `PAUSE`, `PLAY` und `STOP` mit „OK“, die
  Musik lief aber weiter. Stummschalten pausierte sie nach 1,4 s, Lautschalten startete sie wieder. War das Lied am Telefon
  pausiert (nicht stumm), drückt die App zusätzlich `PLAY`. Ohne Audio-Manager nimmt sie die Tasten `PAUSE` / `PLAY`.
- Das sind die einzigen Methoden, die die App aufruft (`app.json` `"_methods"`); sie schreibt keine Felder. Das Log zeigt
  `control: next -> ITEM_NEXT OK`, `control: play -> MUTE OK` oder den Fehler der Quelle, nie Titel. Ohne steuerbare
  Quelle: `control: <Aktion> (keine steuerbare Quelle: HmiMediaState)`.
- Warum so: Im G23 (2026-12-05, Bluetooth) kamen die Cover-Teilstücke von `HmiMediaState` nie vollständig an,
  `MediaPlayer[ExternalDeviceBtA]` lieferte Titel, Zeit in ms, Zustand und ein JPEG-Cover als Datei.
- Dazu kommt der Drehgeber (`FrontCCU.statusRotaryEncoderState`, nur lesend), um das Vollbild zu wecken.

## Grenzen

- CarPlay und USB laufen über dieselbe `MediaPlayer`-Schnittstelle, sind im Auto aber noch nicht geprüft.
- Kein Internet, keine Spotify-API, kein Kombi, kein HUD.
- Der Ruhemodus braucht den GPU-Renderer (`idrive7-renderd`) und das Controller-Gate. Ohne beides zeichnet die App als
  PNG in den Bildbereich der HMI, dann ohne Ruhemodus und ohne Bedienung.
- Touch im Vollbild braucht den Dialekt mgu-render/1 mit Pixmaps (`"pixmaps": true` in `app.json`, Kit-Änderung siehe
  `kit/PATCHES-np.md`). Bietet der Renderer keine Pixmaps, fällt die App auf den Upstream-Dialekt zurück: Bilder und
  Controller gehen dann, Touch nicht.
- Pause ist Stummschalten: Während der Pause ist das Auto stumm, wie nach einem Druck auf den Lautstärkeknopf. Wer am
  Knopf wieder laut dreht, startet die Musik ebenfalls.
- **Im Auto geprüft (G23, Bluetooth):** Cover-Datei lesbar, ⏮ ⏭ und Spulen gehen, Pause/Weiter über das Stummschalten
  live getestet. CarPlay ist noch offen.
- Die große Kachel: Die HMI schneidet seitlich etwa 9 % und oben und unten etwa 8 % ab und legt oben und unten einen
  eigenen dunklen Schatten darüber, den die App nicht entfernen kann. Der Inhalt bleibt davon weg (`startWidget.safe` =
  [seitlich, oben, unten]): kleines Cover links, rechts Titel, Interpret und eine kurze Zeitleiste.
- Die halbe Kachel zeigt Text in Textfeldern der HMI. Umlaute gehen dort über die Textliste der Kachel als StringId
  (`kit/runtime/widget-text.js`, `startWidget.unicodeText`), wie BMWs eigene Medienkachel sie zeigt. Klappt das nicht,
  schreibt der Kit sie um (Ü → Ue); das Log sagt einmal `widget text: Unicode ueber StringId` oder warum nicht.
- Spulen ganz an den Anfang geht auf 0:01: Im G23 wurde `setTime(0)` nicht übernommen, jede andere Zeit schon.

## Aufbau

```
apps/gs_nowplaying/
  main.js     verbindet alles: Quellen, Steuerung, Covers, Kachel, Vollbild, Diagnose, Controller
  players.js  MediaPlayer je Quelle: Titel, Zeit, Zustand, Cover-Datei; Tasten und Spulen
  media.js    Modell: MediaPlayer zuerst, sonst HmiMediaState (meta.js: Felder lesen, chunks.js: Cover-Teilstücke)
  demo.js     Demo-Lieder für PC und Emulator
  decode.js   PNG (eigener Decoder) und JPEG (jpeg_decoder.js = jpeg-js)
  img.js      Verkleinern, Weichzeichnen, Ton, abgerundetes Einsetzen, Schatten
  cover.js    Cover-Cache und fertige, deckende Szenen in Zielgröße
  tile.js     Kachel (Bild für die große, Textzellen für die halbe Kachel)
  player.js   Vollbild, Ruhemodus, Überblendungen
  diag.js     zeichnet die Diagnose im Vollbild (Seite, Blättern, Schließen)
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

Öffnen: im Vollbild den Controller 1 s gedrückt halten, auf ⓘ tippen oder den HMI-Knopf „Diagnose“ wählen. Die
Diagnose erscheint im selben Bildschirm wie der Player (ein eigener HMI-Bildschirm wurde von der HMI als Popup behandelt
und flackerte mit dem Player). Blättern: Tipp auf ‹ und › oder Controller drehen (ein Ring wandert über ‹ › ✕) und
drücken. Schließen: ✕, Controller nach links schieben, 1 s gedrückt halten oder wieder „Diagnose“. Unten stehen Punkte für
die Seiten, rechts Version, Seite und Uhrzeit, damit ein Foto für sich spricht.

| Seite | Inhalt |
|---|---|
| Quelle | gezeigte Quelle, ob steuerbar, letzter Befehl und Antwort, MediaPlayer-Quellen, Darstellung, Renderer |
| Cover | Teilstücke, Format (JPEG/PNG), Größe, Dekodierzeit, Fehler; Cover-Dateien gelesen, Fehlercode und Ordner |
| Schnittstellen | alle Medienquellen im Vergleich (MediaPlayer je Quelle, HmiMediaState, CarPlay, Katalog) |
| HMI-Kacheln | Kachel-Vorlagen der HMI: welche ein Bild tragen, mit Maske, Größe (Scan 60 s nach dem Start, einmal je HMI-Stand) |
| System | Laufzeit, Speicher, Node, Stand der Berichtsdatei |

Dieselben Werte schreibt die App als `diagnose.txt` und `diagnose.json` in ihren Datenordner: 90 s nach dem Start, alle
10 min und alle 10 s, solange die Diagnose offen ist. Dazu kommt `hmi_scan.json`. Keine Titel, Interpreten oder Bilder.
Abholen per ENET, nur lesend: `setup/4-nowplaying-diagnose-holen.sh` legt die Dateien und das Log der App unter
`setup/state/nowplaying/` ab.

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
