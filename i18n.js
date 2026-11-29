// Alle Texte der App in Deutsch und Englisch.
// Neue Sprache: einfach ein weiteres Objekt mit denselben Schlüsseln ergänzen.

export const STRINGS = {
  de: {
    appTitle: 'Horn-Übe-App',
    tabHelp: 'Hilfe',
    tabMetronome: 'Metronom',
    tabTuner: 'Stimmgerät',
    settings: 'Einstellungen',
    close: 'Schließen',
    comingTuner: 'Das Stimmgerät kommt in Schritt 2.',
    comingHelp: 'Der Hilfe-Chat kommt in Schritt 3.',
    start: 'Start',
    stop: 'Stopp',
    tap: 'Tap',
    bpm: 'BPM',
    meter: 'Taktart',
    subdivision: 'Unterteilung',
    subNone: 'Keine',
    subEighth: 'Achtel',
    subTriplet: 'Triolen',
    subSixteenth: 'Sechzehntel',
    subSwing: 'Swing',
    subVolume: 'Lautstärke Unterteilung',
    sound: 'Klang',
    soundClick: 'Klick',
    soundWood: 'Holzblock',
    soundBeep: 'Beep',
    soundCowbell: 'Glocke',
    volume: 'Lautstärke',
    accentHint: 'Schlagpunkte antippen: betont → normal → leise → stumm',
    practice: 'Übe-Funktionen',
    trainer: 'Tempo-Trainer',
    trainerFrom: 'Von',
    trainerTo: 'Bis',
    trainerStep: 'Schritt (BPM)',
    trainerEvery: 'alle … Takte',
    gap: 'Stumme Takte',
    gapPlay: 'Takte mit Klick',
    gapMute: 'Takte ohne Klick',
    countIn: 'Einzähler (1 Takt)',
    timer: 'Übezeit',
    timerStop: 'Stopp nach … Minuten (0 = aus)',
    presets: 'Presets',
    presetSave: 'Aktuelle Einstellung speichern',
    presetName: 'Name des Presets',
    presetEmpty: 'Noch keine Presets gespeichert.',
    presetDelete: 'Löschen',
    flash: 'Bildschirm-Blitz auf der Eins',
    language: 'Sprache',
    theme: 'Darstellung',
    themeSystem: 'Wie System',
    themeLight: 'Hell',
    themeDark: 'Dunkel',
    metronomeDefaults: 'Metronom',
    data: 'Daten',
    exportSettings: 'Einstellungen exportieren',
    importSettings: 'Einstellungen importieren',
    importDone: 'Einstellungen importiert.',
    importFailed: 'Die Datei konnte nicht gelesen werden.',
    backgroundHint: 'Hinweis: Android kann die Wiedergabe unterbrechen, wenn die App lange im Hintergrund ist.',
    countingIn: 'Einzähler',
    muted: 'stumm',
    timerDone: 'Übezeit erreicht – Zeit für eine Pause!',
    installHint: 'Tipp: Über das Chrome-Menü ⋮ → „App installieren“ landet die App auf dem Startbildschirm.',
    version: 'Version',
  },
  en: {
    appTitle: 'Horn Practice App',
    tabHelp: 'Help',
    tabMetronome: 'Metronome',
    tabTuner: 'Tuner',
    settings: 'Settings',
    close: 'Close',
    comingTuner: 'The tuner arrives in step 2.',
    comingHelp: 'The help chat arrives in step 3.',
    start: 'Start',
    stop: 'Stop',
    tap: 'Tap',
    bpm: 'BPM',
    meter: 'Time signature',
    subdivision: 'Subdivision',
    subNone: 'None',
    subEighth: 'Eighths',
    subTriplet: 'Triplets',
    subSixteenth: 'Sixteenths',
    subSwing: 'Swing',
    subVolume: 'Subdivision volume',
    sound: 'Sound',
    soundClick: 'Click',
    soundWood: 'Woodblock',
    soundBeep: 'Beep',
    soundCowbell: 'Bell',
    volume: 'Volume',
    accentHint: 'Tap the beat dots: accent → normal → soft → silent',
    practice: 'Practice tools',
    trainer: 'Tempo trainer',
    trainerFrom: 'From',
    trainerTo: 'To',
    trainerStep: 'Step (BPM)',
    trainerEvery: 'every … bars',
    gap: 'Silent bars',
    gapPlay: 'Bars with click',
    gapMute: 'Bars without click',
    countIn: 'Count-in (1 bar)',
    timer: 'Practice time',
    timerStop: 'Stop after … minutes (0 = off)',
    presets: 'Presets',
    presetSave: 'Save current setup',
    presetName: 'Preset name',
    presetEmpty: 'No presets saved yet.',
    presetDelete: 'Delete',
    flash: 'Screen flash on beat one',
    language: 'Language',
    theme: 'Appearance',
    themeSystem: 'System',
    themeLight: 'Light',
    themeDark: 'Dark',
    metronomeDefaults: 'Metronome',
    data: 'Data',
    exportSettings: 'Export settings',
    importSettings: 'Import settings',
    importDone: 'Settings imported.',
    importFailed: 'The file could not be read.',
    backgroundHint: 'Note: Android may interrupt playback if the app stays in the background for a long time.',
    countingIn: 'Count-in',
    muted: 'silent',
    timerDone: 'Practice time reached – time for a break!',
    installHint: 'Tip: Use the Chrome menu ⋮ → “Install app” to add the app to your home screen.',
    version: 'Version',
  },
};

let current = 'de';

export function setLanguage(lang) {
  current = STRINGS[lang] ? lang : 'de';
  document.documentElement.lang = current;
}

export function getLanguage() {
  return current;
}

export function t(key) {
  return (STRINGS[current] && STRINGS[current][key]) ?? STRINGS.de[key] ?? key;
}

// Setzt alle Texte mit data-i18n="schlüssel" neu.
export function applyTranslations(root = document) {
  root.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = t(el.dataset.i18n);
  });
  root.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    el.placeholder = t(el.dataset.i18nPlaceholder);
  });
  root.querySelectorAll('[data-i18n-aria]').forEach((el) => {
    el.setAttribute('aria-label', t(el.dataset.i18nAria));
  });
}

export function detectLanguage() {
  const nav = (navigator.language || 'de').toLowerCase();
  return nav.startsWith('en') ? 'en' : 'de';
}
