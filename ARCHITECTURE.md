# Architektur

## Entscheidungen
- **Vite + TypeScript (strict), kein UI-Framework.** Wenig Konfiguration, Ausgabe bleibt eine statische Seite.
- **`base: "./"`**, damit die Seite unter jedem GitHub-Pages-Pfad läuft.
- **MVC.** Das Model kennt weder DOM noch Leaflet und lässt sich getrennt prüfen. Die View baut Elemente und zeichnet, entscheidet aber nichts. Der Controller liest Formular und Ereignisse und ruft Model, Services und View auf.
- **Zustand an einer Stelle:** `src/model/state.ts` (Stopps, Abschnittseinstellungen, Route). Alle Controller-Dateien greifen darauf zu.
- **Einstellungen aus dem Formular** liest nur `controller/context.ts`. Es reicht sie als Parameter ans Model weiter.
- **Leaflet** kommt weiterhin per CDN.

## Aufbau
| Schicht | Ort | Inhalt |
|---|---|---|
| Model | `src/model/` | `geo`, `Route`, `timeline`, `section`, `project` (Import-Prüfung), `state` (Zustand, Kamera, Marker) |
| Services | `src/services/` | Ortssuche, Routing, Gleise, Kartenkacheln (Netzwerk, ohne DOM) |
| View | `src/view/` | Stoppliste, Abschnittsformular, Timeline, `MapView`, Videobild (`frame`), `dom` (typisierte Elemente) |
| Controller | `src/controller/` | siehe unten |

### Controller-Dateien
| Datei | Aufgabe |
|---|---|
| `app.ts` | Ereignisse verbinden, starten |
| `editor.ts` | Stopps, Routenberechnung, Karte und Timeline bearbeiten |
| `preview.ts` | Vorschau auf Karte oder Globus |
| `scene.ts` | Videobild aus dem aktuellen Zustand zeichnen (Vorschau und Export) |
| `exporter.ts` | WebM-Aufnahme, Abbruch |
| `projectFile.ts` | Projektdatei (JSON) und GPX-Import |
| `context.ts` | gemeinsame Verweise (`ui.map`) und Formularwerte für das Model |

Abhängigkeiten gehen nur in eine Richtung, es gibt keine Zyklen:
`app` → `projectFile` → `editor` → `preview`/`exporter` → `scene` → `context` → Model/View/Services.

## Ruckeln beim Export
- Die Kamera folgte jedem Zacken der Route. Jetzt folgt sie einem zoomabhängigen gewichteten Mittel (`Route.smoothedPointAt`).
- Nur die Kacheln des ersten Bildes wurden vorgeladen. Jetzt werden sie alle 0,5 s entlang der Fahrt vorgeladen; der Export startet dadurch später.
- Die Aufnahme läuft in Echtzeit: Bei 4K oder 3D-Globus kann ein langsamer Rechner weiterhin Bilder auslassen.

## Weitere behobene Fehler
- **Globus verzerrt:** Die Bildgröße wurde gemessen, solange die Vorschaufläche versteckt war.
- **Export und Routenänderung:** Eine Änderung während des Exports beendete die Animationsschleife, der Recorder lief weiter. Jetzt bricht `cancelExport()` den Export ab und lädt nichts herunter.
