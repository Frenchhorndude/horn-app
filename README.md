# Horn-Übe-App

Persönlicher Übe-Begleiter fürs Horn auf dem Android-Handy, mit drei Bereichen:

- **Horn Trainer:** KI-Chat für Fragen zum Hornspielen (Claude oder Gemini, umschaltbar)
- **Metronom:** taktgenau per Web Audio, mit Tempo-Trainer, stummen Takten, Einzähler, Übezeit und Presets
- **Stimmgerät:** chromatisch, Anzeige in F, B oder klingend, mit Referenzton, Intonationsverlauf und Naturton-Hinweisen

**App:** https://frenchhorndude.github.io/horn-app/
Sprache: Deutsch und Englisch. Metronom und Stimmgerät funktionieren offline.

## Installation auf Android

1. Die Adresse oben in Chrome öffnen.
2. Menü ⋮ → „App installieren“ bzw. „Zum Startbildschirm hinzufügen“.
3. In der App über das Zahnrad die API-Schlüssel für den Horn Trainer eintragen und auf „Speichern“ tippen.

Die Schlüssel werden nur im Browser des jeweiligen Geräts gespeichert. Sie werden weder hochgeladen noch exportiert und müssen auf jedem Gerät einzeln eingetragen werden.

## Aktualisieren

Nach einem Upload ca. 2 Minuten warten, dann die App zweimal schließen und öffnen (am Laptop: Strg/Cmd + Umschalt + R). Die Versionsnummer steht in den Einstellungen.

## Technik

Progressive Web App ohne Build-Schritt und ohne eigenen Server, gehostet über GitHub Pages.

| Datei | Inhalt |
| --- | --- |
| `index.html`, `styles.css` | Oberfläche |
| `app.js` | Navigation, Metronom-Bedienung, Einstellungen, Presets |
| `metronome.js` | Metronom-Engine (Lookahead-Scheduling mit der Web Audio API) |
| `tuner.js`, `tuner-ui.js` | Stimmgerät (McLeod-Pitch-Methode) und dessen Oberfläche |
| `chat.js`, `chat-ui.js` | KI-Anbindung (Claude Messages API, Gemini API) und Chat-Oberfläche |
| `i18n.js` | Alle Texte auf Deutsch und Englisch |
| `sw.js`, `manifest.webmanifest` | Offline-Betrieb und Installation |

Bei einer neuen Version werden `APP_VERSION` in `app.js` und `CACHE` in `sw.js` erhöht.

Die ausführliche Spezifikation mit Versionsverlauf liegt als Claude-Dokument „Horn-Übe-App – Spezifikation“ vor.
