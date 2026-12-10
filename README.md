# Straßen lernen: Kempten

Kleines Lernspiel: Die Karte zeigt Kempten ohne Straßennamen. Du bekommst einen
Straßennamen und klickst die passende Straße an. Beim Auflösen leuchten **alle**
Teilstücke der Straße auf, die Karte fliegt hin und zeigt Ortsteil und Landmarken.

Läuft als statische Seite auf GitHub Pages, ohne Backend.

## Schnellstart

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # Logik, Dateninvarianten, UI-Integration
npm run build      # dist/
```

URL-Parameter: `?mode` gibt es nicht (Modus wird im Startbildschirm gewählt),
`?seed=42` macht die Reihenfolge reproduzierbar, `?style=bare` startet ohne
Basemap (nur für Tests).

## Spielregeln

- **Klick-Modus.** Beim Hovern wird das Segment unter dem Zeiger hervorgehoben,
  der Klick übernimmt genau diese Straße. Der Zeiger hat 12 px Toleranz, ein
  Klick knapp neben der Linie zählt also.
- **Richtig:** 100 Punkte, 75 nach einem Fehlklick, 25 nach zwei, danach
  Mindestwert. Serie zählt nur fehlerfreie Runden.
- **Falsch:** kurz rotes Aufblitzen der getroffenen Straße, der Name wird nicht
  verraten.
- **Auflösen:** jederzeit über den Button in der Kopfzeile, und automatisch nach
  drei Fehlversuchen. Die Straße wird gezeigt und fliegt ins Bild, gibt aber
  0 Punkte und bricht die Serie — sonst wäre Auflösen eine billige Punktquelle.
- **Endlos** bis „Beenden". Zwei Decks: *Kernstraßen* (173 kuratierte) und
  *Alle Straßen* (503).
- Reihenfolge: leichte Tiers zuerst, innerhalb eines Tiers gemischt.

## Architektur

```
src/
  main.ts     Bootstrap, URL-Parameter, Test-Hooks
  game.ts     Zustandsmaschine + Punkte; kennt nur Ports, keine MapLibre-Typen
  logic.ts    rein: Trefferbewertung, Punkte, deterministische Reihenfolge
  data.ts     lädt/validiert die Artefakte, baut Index, BBoxen, Reveal-Ausschnitt
  map.ts      MapLibre: Layer, Hover-Snap, Reveal, Kamera
  labels.ts   Straßennamen-Layer ausblenden (predicate, nicht Layer-ID-Liste)
  ui.ts       DOM
```

`game.ts` spricht `StreetMapPort` und `UiPort` an. Die echte Kartenintegration
wird nicht gemockt, sondern in Playwright gegen eine echte MapLibre-Instanz
gefahren; der Controller-Test nutzt echtes DOM, echte Daten und nur eine
Doppelung an der Kartengrenze.

**Label-Hiding** muss zwei Dinge verstecken, weil beide die Antwort verraten:
Straßennamen (`transportation_name`) und Haltestellen — Bushaltestellen heißen
nach der Straße, an der sie liegen, 65 davon in Kempten. Straßenlabels werden
komplett abgeschaltet, bei Haltestellen wird nur der Text geleert (das Icon bleibt
Orientierungshilfe). Wichtig: Die Haltestellen werden **doppelt** gezeichnet, vom
eigenen `poi_transit`-Layer und von den generischen `poi_r*`-Layern, weil jeder
POI einen `rank` hat — die Transit-Klassen werden deshalb zusätzlich aus den
generischen POI-Layern gefiltert. Alles per Prädikat statt Layer-ID-Liste, ein
CI-Test prüft den Live-Style dagegen.

**Mehrteilige Straßen** sind normal (Kaufbeurer Straße hat drei getrennte Äste).
Der Reveal filtert auf den Namen, nicht auf eine Segment-ID.

**Reveal-Kamera** fliegt auf die **volle BBox** der Straße, inklusive aller Äste.
Das ist Absicht: dass die Kaufbeurer Straße mehrere getrennte Arme hat, ist Teil
des Lernstoffs und wird so sichtbar. Degenerierte BBoxen werden abgefangen,
`prefers-reduced-motion` schaltet die Animation ab.

**Attribution** kommt vollständig von uns: Der OpenFreeMap-Style bringt weder
`metadata`- noch Source-Attribution mit. Das GeoJSON-Source trägt deshalb den
OSM-Hinweis (ODbL), der Attribution-Control zusätzlich den OpenFreeMap-Credit,
und im UI steht die Zeile dauerhaft sichtbar.

## Daten

`public/data/` ist eingecheckt und die Wahrheit für die App:

| Datei | Inhalt |
|---|---|
| `streets.geojson` | 2130 LineStrings (ein OSM-Way pro Feature), Properties `name`, `segId` |
| `index.json` | pro Straße: `tier`, `curated`, `district`, `segments`, `len`, `landmarks` |

Erzeugt aus dem OSM-Extrakt in `data/kempten/`:

```bash
npm run data
```

- `kempten-raw.json` — Ways/POIs innerhalb der Stadtgrenze (Relation 62701),
  erzeugt aus einem Geofabrik-Bayern-Dump mit `scripts/extract2.js`
- `kempten-scored.json` — Straßenmetriken (Länge, Kreuzungsgrad, Adressen, Anker-POIs)
- `curation.json` — die 173 kuratierten Straßen mit Stufe, Tier, Landmarken

Die Auswahl ist eine geschichtete Pipeline (Anker-POIs → Altstadt → Netzrückgrat
→ Stadtteile, größenabhängig quotiert), `scripts/select.js` enthält die Quoten.

Straßen sind kurz geschnitten, wenn sie unter 120 m Gesamtlänge liegen: nicht
spielbar.

### Lizenz der Daten

Die Strassengeometrie ist eine Ableitung aus OpenStreetMap und steht unter
**ODbL 1.0**. Siehe `LICENSE-DATA`. Attribution ist im UI eingebaut.

## Tests

| Ebene | Werkzeug | Was |
|---|---|---|
| `tests/unit/logic.test.ts` | Vitest | Trefferbewertung, Punkte, deterministische Reihenfolge |
| `tests/unit/labels.test.ts` | Vitest | Label-Hiding-Prädikat; optional `LIVE=1` gegen den echten Style |
| `tests/unit/game.test.ts` | Vitest + happy-dom | echter Controller + echtes UI + echte Daten, Map als Port |
| `tests/unit/data.test.ts` | Vitest | Datenaufbau: Modi, BBoxen, Reveal-Ausschnitt |
| `tests/unit/geometry.test.ts` | Vitest | Trefferdistanz (Punkt/Polylinie, Klemmung, entartete Segmente) |
| `tests/unit/attribution.test.ts` | Vitest | Lizenz-Credits vorhanden und am Source verdrahtet |
| `tests/data/invariants.test.ts` | Vitest | die eingecheckten Artefakte: Namen, Koordinaten, Segmente, Tiers, Landmarken |
| `tests/e2e/game.spec.ts` | Playwright | Klick → Reveal, Fehlklick, Kamera, Hover-Toleranz, Modi |

Die E2E-Tests servieren `dist/` über Playwright-Routen (`tests/e2e/fixtures.ts`)
statt über einen Webserver — gleicher Bundle, gleicher Browser, kein Port, kein
Netz. Voraussetzung ist ein installierter Chrome (`channel: 'chrome'`) oder
`PW_CHANNEL=none` plus `npx playwright install chromium`.

In Sandboxes, die Mach-Ports oder Browserstart blockieren, laufen die
E2E-Tests nicht; sie sind das Gate in CI.

## Deployment

`.github/workflows/pages.yml`: Typecheck → Tests → E2E → Build → Pages.
`vite base './'`, damit der Build unter `/<repo>/` ohne Anpassung läuft;
`public/.nojekyll` verhindert Jekyll-Verarbeitung.

## Bekannte Grenzen

- **Ortsteil-Zuordnung** läuft über den nächstgelegenen Stadtteil-Punkt, weil es
  in OSM keine Stadtteil-Polygone für Kempten gibt. Große Stadtteile ziehen
  dadurch Straßen aus Nachbarstadtteilen an. `district` ist pro Straße
  überschreibbar.
- **Nur Kempten.** Datenformat ist stadtneutral, aber Auswahl-Pipeline und
  Dateinamen sind es nicht.
- **Full Mode** enthält auch Straßen ohne Landmarken; deren Hinweis ist nur der
  Ortsteil.
