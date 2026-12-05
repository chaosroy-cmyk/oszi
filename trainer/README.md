# KFZ-Elektronik Trainer (`trainer/`)

Installierbare Lern-PWA: Lehrling → Meisterniveau in KFZ-Elektronik.
Jedes Thema hat **Funktion · Aufbau · Fehler**, eine **interaktive Animation**
(Schaltungslabor) und **Trainingsfälle mit Messwerten**.
Single-File Vanilla JS, kein Build-Schritt, Auslieferung über Cloudflare Pages
unter `/trainer/`. UI-Sprache Deutsch.

## Dateien

| Datei | Zweck |
|---|---|
| `index.html` | Komplette App. `<script id="kern">` = FACTS + Engine + Netzlisten (DOM-frei), `<script id="ui">` = Oberfläche |
| `manifest.webmanifest` | PWA-Manifest, Scope `./` |
| `sw.js` | Service Worker: Precache, Navigation network-first, Rest cache-first, Update nur nach Nutzerbestätigung |
| `icons/` | SVG-Quellen + PNG 192/512/maskable/apple-touch |
| `tools/test-engine.mjs` | `node --test trainer/tools/test-engine.mjs` – FACTS, Netzlisten, Engine gegen Handrechnung |
| `tools/smoke.cjs` | `node trainer/tools/smoke.cjs` – Browser-Rauchtest (Playwright) inkl. Offline-Start |

Nach Änderungen an gecachten Dateien `CACHE` in `sw.js` erhöhen.

## FACTS – zentrale Fachwerte

Alle Zahlenwerte stehen in `FACTS` (im Kern von `index.html`), jeder Eintrag mit
`v` (Wert), `u` (Einheit), `t` (Bezeichnung), `s` (Status), `q` (Quelle), `n` (Hinweis).
Texte holen Werte über `fv("can.hs.rezessiv")` → „2,5 V“. Status:

- `belegt` – per Websuche bestätigt, Quelle in `q`
- `nominal` – Nennwert, am Fahrzeug messen (transceiverabhängig)
- `herstellerabhaengig`
- `sekundaer` – nur Sekundärquellen, Normtext nicht eingesehen
- `TODO-PRUEFEN` – offen, nicht geraten

Die Seite **Fachwerte** in der App listet alle Einträge mit Status und Quelle.
Rechengrößen der Simulation (Kontaktwiderstand, Diodenmodell, Auslöseregel der
Sicherung …) stehen getrennt in `MODELL` und sind **keine** Fachwerte.

## Netzliste (Schaltungs-Engine)

```js
{
  id: "grundstromkreis", titel: "…", werte: "rechenbeispiel",
  ansicht: { w: 380, h: 250 },          // SVG-Koordinaten
  plus: "P",                             // Ziel für „Kurzschluss nach Plus“ (Kl. 30)
  knoten:   [ { id: "M", x: 50, y: 215, label: "Batterie − (Kl. 31)", masse: true }, … ],
  bauteile: [ { id: "G1", typ: "batterie", a: "M", b: "P", U: 12.6, Ri: 0.02, label: "G1 12,6 V" },
              { id: "F1", typ: "sicherung", a: "P", b: "N1", In: 10 },
              { id: "K1S", typ: "relais_spule", a: "R", b: "T", R: 80, Uan: 7, Uab: 3, kreis: "steuer" },
              { id: "K1K", typ: "relais_kontakt", a: "A", b: "B", spule: "K1S", art: "schliesser", kreis: "last" }, … ],
  leitungen:[ { id: "L1", a: "N2", b: "N3", l: 2, q: 1, via: [[320, 40]] }, … ],   // R = ρ·l/q oder R direkt
  faelle:   [ { id, titel, symptom, fehler: [ { element: "L2", typ: "unterbrechung" } ], loesung: "L2", erklaerung } ]
}
```

- Typen: `batterie` (a = −, b = +), `widerstand`, `lampe` (Un, Pn → R = U²/P), `motor` (Ersatz-R),
  `schalter` (zu), `sicherung` (In), `diode` (a = Anode), `relais_spule` (86/85, Uan/Uab mit Hysterese),
  `relais_kontakt` (30/87, schliesser/oeffner), `leitung`.
- Fehler je Element: `unterbrechung`, `uebergang` (pin, R), `masseschluss` (pin), `plusschluss` (pin).
- `kreis: "steuer" | "last"` färbt die Stromanimation getrennt.
- Lösung: Knotenpotenzialverfahren, jedes Element als `I_ab = g·(Va−Vb) + src`; Dioden, Relais und
  Sicherungen iterativ bis zur Konsistenz. Gleichstrom, eingeschwungener Zustand.
- Multimeter: Spannung mit 10 MΩ Innenwiderstand (schwebende Knoten werden erkannt), Widerstand nur
  bei abgeklemmter Batterie (Prüfstrom, „OL“), Strom in Reihe zu einem Element.

## Stand der Arbeitspakete

- [x] **Paket 1** PWA: Manifest, Service Worker (offline), Icons, Fortschritt in localStorage (try/catch), Export/Import JSON
- [x] **Paket 2** Engine: JSON-Netzliste → SVG → Spannungen/Ströme → Animation; Umschalter technische Stromrichtung /
      Elektronenfluss; Tempo folgt der Stromstärke (logarithmisch); vier Fehlerarten pro Element; virtuelles Multimeter (V/Ω/A)
- [ ] Paket 3–6 sowie die Übernahme der bestehenden Module und der 14 Trainingsfälle aus der bisherigen
      Trainer-`index.html` (Datei lag bei der Umsetzung nicht vor)

## Offene Punkte (TODO-PRUEFEN)

- CAN-High/CAN-Low gegen Masse: als „typisch, am Fahrzeug messen“ markiert. Upload eigener Oszi-Bilder als Referenz folgt mit dem CAN-Modul (Paket 4).
- OVE R 19:2024 – Wortlaut HV-1, HV-A, HV-3 aus dem Originaltext übernehmen.
- HV-Schütz-Reihenfolge und Vorladeschwellen: herstellerabhängig.
- Zwischenkreis-Entladung (5 s / 60 V): nur über Herstellerangaben belegt, Normtext prüfen.
