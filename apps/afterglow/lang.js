'use strict';
/**
 * lang.js - the app's words in English (the default, as written in the code and app.json) and German.
 *
 *   t(s, vars)          -> s in the current language; '{name}' in it is replaced by vars.name
 *   set('de' | 'en')    -> true if the language changed
 *   get()               -> 'de' | 'en'
 *   fromHmi(v)          -> the language for the HMI's display language v (HMIContext.currentDisplayLanguage, an
 *                          enum: 'DEUTSCH' ... as a name): 'de' for German, 'en' for any other, null when v says
 *                          nothing (a number, empty) - the Store app (robertn_store) reads the same field
 *   localize(schema)    -> the settings' labels, sections, groups and option names (app.json, English) in the current language,
 *                          in place (the kit's settings sheet reads them as it draws)
 *
 * Only what the page and the settings show. The diagnosis stays German (a tool for the car's log).
 */

const DE = {
    // page
    'Nothing playing': 'Keine Wiedergabe',
    'No data': 'Keine Daten',
    'NOW PLAYING': 'LÄUFT GERADE',
    '{t} left': 'noch {t}',
    // the settings sheet
    'Settings': 'Einstellungen',
    // the quick tour (tour.js)
    'Quick tour': 'Kurz erklärt',
    'The two top corners are hidden buttons': 'Die beiden oberen Ecken sind unsichtbare Tasten',
    'Diagnosis': 'Diagnose',
    'Tap here': 'Hier tippen',
    'or push the controller up': 'oder Controller nach oben drücken',
    'or hold the controller for 1 s': 'oder Controller 1 s gedrückt halten',
    'Tap Settings above': 'Oben auf Einstellungen tippen',
    'Hold the controller for 1 s': 'Controller 1 s gedrückt halten',
    'Where the settings and the diagnosis are': 'Wo die Einstellungen und die Diagnose sind',
    'Got it': 'Verstanden',
    'Tap anywhere or press the controller': 'Tippe irgendwo oder drücke den Controller',
    'Done': 'Fertig',
    'Back': 'Zurück',
    'Version': 'Version',
    // its sections
    'Display': 'Darstellung',
    'Glow': 'Glow',
    'Idle mode': 'Ruhemodus',
    'Night': 'Nacht',
    'General': 'Allgemein',
    // the page "Customise player" (a group of settings) and its sections
    'Customise player': 'Player anpassen',
    'Colour': 'Farbe',
    'Show': 'Anzeigen',
    'Layout': 'Anordnung',
    // the settings (app.json)
    'Design': 'Design',
    'Classic': 'Klassik',
    'Stage': 'Bühne',
    'Cinema': 'Kino',
    'Ring': 'Ring',
    'Vinyl': 'Vinyl',
    'Wave': 'Welle',
    'Night (black)': 'Nacht (schwarz)',
    'Colour field with dock': 'Farbfläche mit Dock',
    'View': 'Ansicht',
    'Full screen': 'Vollbild',
    'With status bar (like BMW apps)': 'Mit Statusleiste (wie BMW-Apps)',
    'Moving cover colours': 'Bewegte Cover-Farben',
    'Off': 'Aus',
    'Calm': 'Ruhig',
    'Lively': 'Lebendig',
    'Frame rate': 'Bildrate',
    '60 fps (smooth)': '60 fps (flüssig)',
    '30 fps (saves power)': '30 fps (sparsam)',
    'In the Night design': 'Im Design Nacht',
    'Faint halo round the cover': 'Leichter Schein ums Cover',
    'Full glow': 'Voller Glow',
    'Dim bright colours at night': 'Helle Farben nachts dämpfen',
    'Automatic (when the car switches to night)': 'Automatisch (wenn das Auto auf Nacht schaltet)',
    'Strength': 'Stärke',
    'Gentle': 'Sanft',
    'Strong': 'Stark',
    'Cover only when unused': 'Nur Cover, wenn unbenutzt',
    'After': 'Nach',
    'Elements': 'Elemente',
    'Light (white)': 'Hell (weiß)',
    'Dark (black)': 'Dunkel (schwarz)',
    'Automatic (by the cover)': 'Automatisch (nach Cover)',
    'Title': 'Titel',
    'Artist': 'Interpret',
    'Album': 'Album',
    'Time line': 'Zeitleiste',
    'Buttons': 'Bedienknöpfe',
    'Button side': 'Seite der Knöpfe',
    'Right of the cover': 'Rechts vom Cover',
    'Left of the cover': 'Links vom Cover',
    'Language': 'Sprache',
    'Automatic (as the car)': 'Automatisch (wie das Auto)',
    'Demo data': 'Demo-Daten',
    'Show quick tour again': 'Kurz erklärt erneut zeigen',
    'Auto': 'Auto',
    'Always': 'Immer',
    'Never': 'Nie',
    // ambient light (ambient.js)
    'Ambient light': 'Ambientelicht',
    'Cover colours on the ambient light': 'Cover-Farben aufs Ambientelicht',
    'On (writes to the car, BDC)': 'An (schreibt per BDC ans Auto)',
    'Zones': 'Zonen',
    'Two colours: lines and footwell': 'Zwei Farben: Linien und Fußraum',
    'Lines in the cover colour, footwell white': 'Linien in Cover-Farbe, Fußraum weiß',
    'One colour everywhere': 'Eine Farbe überall',
    'Change at a new song': 'Wechsel beim nächsten Lied',
    'Fast (wave, ~2.5 s)': 'Schnell (Welle, ca. 2,5 s)',
    'Medium (~6 s)': 'Mittel (ca. 6 s)',
    'Gentle (~12 s)': 'Sanft (ca. 12 s)',
    'Black-and-white cover': 'Schwarz-Weiß-Cover',
    'White': 'Weiß',
    'Keep the last colour': 'Letzte Farbe behalten',
    "The car's own colour": 'Werkfarbe des Autos',
    'Brightness': 'Helligkeit',
};

let cur = 'en';

function t(s, vars) {
    let out = cur === 'de' && Object.prototype.hasOwnProperty.call(DE, s) ? DE[s] : s;
    if (vars) Object.keys(vars).forEach((k) => { out = out.split('{' + k + '}').join(String(vars[k])); });
    return out;
}
function set(l) {
    const v = l === 'de' ? 'de' : 'en';
    if (v === cur) return false;
    cur = v;
    return true;
}
function get() { return cur; }

function fromHmi(v) {
    if (v && typeof v === 'object') v = v.value !== undefined ? v.value : v.language;
    if (typeof v !== 'string' || !v.trim()) return null;
    return /DEUTSCH|^DE(_|$)/i.test(v.trim()) ? 'de' : 'en';
}

// the English texts of each setting, kept the first time (the schema's own are then overwritten)
const orig = new Map();
function localize(schema) {
    (schema || []).forEach((s) => {
        if (!orig.has(s)) orig.set(s, { label: s.label, section: s.section, group: s.group, options: (s.options || []).map((o) => o[1]) });
        const o = orig.get(s);
        if (o.label !== undefined) s.label = t(o.label);
        if (o.section !== undefined) s.section = t(o.section);
        if (o.group !== undefined) s.group = t(o.group);
        (s.options || []).forEach((opt, i) => { if (o.options[i] !== undefined) opt[1] = t(o.options[i]); });
    });
}

module.exports = { t, set, get, fromHmi, localize, DE };
