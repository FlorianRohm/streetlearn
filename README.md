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
  Klick knapp neben der Linie zählt also. Auf Touch-Geräten gibt es kein Hovern;
  der Starttext sagt dort „Tippe" statt „Klicke".
- **Richtig:** 100 Punkte, 75 nach einem Fehlklick, 50 nach zwei. Serie zählt nur
  fehlerfreie Runden. Die Kopfzeile zeigt „Versuch n von 3".
- **Falsch:** kurz rotes Aufblitzen der getroffenen Straße, und der Toast nennt
  ihren Namen („Das war …"). Das verrät die gesuchte Straße nicht, bringt aber
  einen Namen mehr bei.
- **Tipp:** nennt den Ortsteil, färbt dessen Straßen ein und fährt die Karte
  dorthin. Kostet 25 Punkte, aber keinen Versuch. Die Serie wächst in der Runde
  nicht, reißt aber auch nicht. Die Straße landet als „mit Tipp" in der
  Wiederholungsliste.
- **Auflösen:** jederzeit über den Button in der Kopfzeile, und automatisch nach
  drei Fehlversuchen. Die Straße wird gezeigt und fliegt ins Bild, gibt aber
  0 Punkte und bricht die Serie — sonst wäre Auflösen eine billige Punktquelle.
- **Zusammenfassung:** beste Serie dieses Spiels, der Rekord über alle Spiele
  (`localStorage`) und eine Liste aller Straßen, die nicht ohne Hilfe im ersten
  Versuch saßen. Antippen zeigt die Straße noch einmal.
- **„Getrennte Abschnitte"** heißt: Teile, die sich nicht berühren. OSM zerlegt
  eine Straße in viele Ways; `parts` in `index.json` fasst Ways mit gemeinsamem
  Knoten zusammen.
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

**Attribution** liefert der Basemap-Source selbst: MapLibre baut den Control aus
`customAttribution` **und** der `attribution` jedes Source, und die von
OpenFreeMap steht in der **TileJSON** — nicht im Style-JSON, deshalb taucht sie
erst zur Laufzeit auf. Sie lautet „OpenFreeMap © OpenMapTiles Data from
OpenStreetMap" (mit Link auf die OSM-Copyright-Seite) und deckt Basemap und
Straßen-Extrakt ab. Eigene Credits werden deshalb **nicht** ergänzt: eine zweite
Zeile im UI und eine Source-Attribution machten den Control ~730 px breit, er
überlappte das untere Panel. Das Panel weicht ihm aus, wenn es nötig ist
(`--attrib-space`, gemessen in `src/main.ts`), statt an festen Breakpoints zu
springen.

## Daten

`public/data/` ist eingecheckt und die Wahrheit für die App:

| Datei | Inhalt |
|---|---|
| `streets.geojson` | 2130 LineStrings (ein OSM-Way pro Feature), Properties `name`, `segId` |
| `index.json` | pro Straße: `tier`, `curated`, `district`, `segments` (OSM-Ways), `parts` (zusammenhängende Teile), `len`, `landmarks` |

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
**ODbL 1.0** (`LICENSE-DATA`, Quelle Geofabrik-Extrakt Bayern, Stand 2026-12-10).
Die Attribution steht im Karten-Control; mit der Seite wird zusätzlich
`public/data/LICENSE.txt` als `/data/LICENSE.txt` ausgeliefert, weil jeder
Besucher `streets.geojson` herunterlädt.

## Lizenzen

| Was | Lizenz | Datei |
|---|---|---|
| Anwendungscode | MIT | `LICENSE` → `/LICENSE.txt` |
| Straßendaten (`public/data/`) | ODbL 1.0 | `LICENSE-DATA` → `/data/LICENSE.txt` |
| MapLibre GL JS u. a. | BSD-3-Clause, MIT (mapbox-gl-js, glfx.js, d3-color) | `public/THIRD-PARTY-NOTICES.txt` |
| Basemap-Kacheln/Style | siehe OpenFreeMap | Credit im Karten-Control, zur Laufzeit aus der TileJSON |

`THIRD-PARTY-NOTICES.txt` wird von `scripts/third-party-notices.mjs` aus den
`dependencies` erzeugt (`npm run notices`, läuft als `prebuild` automatisch).

## Tests

| Ebene | Werkzeug | Was |
|---|---|---|
| `tests/unit/logic.test.ts` | Vitest | Trefferbewertung, Punkte, deterministische Reihenfolge |
| `tests/unit/labels.test.ts` | Vitest | Label-Hiding-Prädikat; optional `LIVE=1` gegen den echten Style |
| `tests/unit/game.test.ts` | Vitest + happy-dom | echter Controller + echtes UI + echte Daten, Map als Port |
| `tests/unit/data.test.ts` | Vitest | Datenaufbau: Modi, BBoxen, Reveal-Ausschnitt |
| `tests/unit/geometry.test.ts` | Vitest | Trefferdistanz (Punkt/Polylinie, Klemmung, entartete Segmente) |
| `tests/unit/attribution.test.ts` | Vitest | keine doppelten Credits am Straßen-Source |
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

Mit ausgeliefert werden `LICENSE.txt`, `THIRD-PARTY-NOTICES.txt` und
`data/LICENSE.txt` (alle aus `public/`), weil der Build das gebündelte
MapLibre-JavaScript (BSD-3) und die ODbL-Datenbank enthält.

Datenschutz: keine Cookies, kein Tracking, keine externen Assets außer
Kacheln/Sprite/Glyphs von `tiles.openfreemap.org`. Im Browser-Tab speichert das
Spiel nichts auf dem Gerät: die beste Serie nur nach Opt-in („Bestleistung auf
diesem Gerät merken", der Schlüssel selbst ist die Einwilligung), Service Worker
und Caches nur in der installierten App. Die IP-Adressen sieht der Hoster (GitHub Pages) und
OpenFreeMap als Kachel-Anbieter. Das steht in `public/datenschutz.html`
(verlinkt im Startpanel); `tests/unit/licensing.test.ts` prüft, dass die Seite
Kachel-Host und `localStorage`-Schlüssel weiter korrekt nennt. Die
Kontaktadresse steht dort nie ausgeschrieben im HTML; ein kleines Inline-Skript
setzt den `mailto:`-Link erst im Browser zusammen.

## Als App (PWA)

Installierbar über `public/manifest.webmanifest` (Icons in `public/icons/`,
gezeichnet als `icon.svg`, die PNGs daraus gerendert). `start_url` und `id`
sind `./app/`, `scope` ist `./`; alles relativ, damit es unter `/<repo>/` auf
GitHub Pages funktioniert.

- **Zwei Kopien der Seite:** Der Build schreibt `index.html` (Browser-Tab) und
  `app/index.html` (installierte App, markiert mit `data-root="../"`) sowie
  `app/datenschutz.html`. Die App öffnet `app/`; landet sie auf der Wurzel, leitet
  die Seite dorthin um, und ein Browser-Tab in `app/` zurück (`src/pwa.ts`).
- **Service Worker nur für `app/`:** `app/sw.js` hat `app/` als Scope. Ein
  Browser-Tab auf der Wurzel wird dadurch nie von ihm gesteuert, auch wo App und
  Tabs denselben Speicher teilen (Chrome auf Android und Desktop). Auf iOS ist
  der Speicher von Home-Bildschirm-Apps ohnehin getrennt. Chrome bietet die
  Installation von der Wurzel aus trotzdem an; das prüft
  `tests/e2e/pwa.spec.ts` über `Page.getInstallabilityErrors`.
- **Die erste PWA-Version** registrierte ihren Worker für die ganze Seite. Die
  Wurzel liefert dafür jetzt `sw.js` aus `src/sw/retire.js`: Er löscht die alten
  Caches (`streetlearn-app-*`, `streetlearn-tiles-v1`) und meldet sich ab. Ein
  Browser-Tab räumt dasselbe auf. Die Caches der App heißen
  `streetlearn-installed-*` und bleiben unberührt.
- **Build:** Das Plugin `service-worker` in `vite.config.ts` schreibt nach dem
  Build die App-Kopie und `app/sw.js` (Quelle `src/sw/sw.js`) mit der Liste aller
  Build-Dateien und einem Hash über deren Inhalt als Version.
- **Offline:** Die App selbst (HTML, JS, CSS, Straßendaten) ist nach dem ersten
  Start komplett offline verfügbar. Kartenkacheln von OpenFreeMap werden nur
  gecacht, wenn sie in der App angesehen wurden (max. 1200 Einträge); nie
  angesehene Gegenden bleiben offline leer. Das Installationsangebot sagt das.
- **Updates:** Eine neue Version aktiviert sich sofort; die offene App läuft mit
  dem weiter, was sie schon geladen hat, der nächste Start ist neu.
- **Installieren:** Chrome/Android zeigen im Startpanel „Als App installieren".
  Safari bietet keinen Dialog, dort steht der Weg über Teilen → Zum
  Home-Bildschirm.
- Nicht registriert im Dev-Server und mit `?test=1`: Ein Service Worker würde
  Requests vor Playwrights `page.route()` beantworten. Die Browser-Tests
  blockieren ihn deshalb; das Projekt `pwa` (`tests/e2e/pwa.spec.ts`) prüft gegen
  `vite preview` auf `localhost`: Manifest, Umleitungen, Cache und Offline-Start
  der App, dass ein Tab neben der installierten App keine Kacheln cacht und die
  App nicht entfernt, das Aufräumen der ersten Version sowie die Aussagen des
  Datenschutzhinweises (ein Besuch im Tab hinterlässt nichts, spricht nur mit
  OpenFreeMap, der Rekord erst nach Opt-in).

## Bekannte Grenzen

- **Ortsteil-Zuordnung** läuft über den nächstgelegenen Stadtteil-Punkt, weil es
  in OSM keine Stadtteil-Polygone für Kempten gibt. Große Stadtteile ziehen
  dadurch Straßen aus Nachbarstadtteilen an. `district` ist pro Straße
  überschreibbar.
- **Nur Kempten.** Datenformat ist stadtneutral, aber Auswahl-Pipeline und
  Dateinamen sind es nicht.
- **Full Mode** enthält auch Straßen ohne Landmarken; deren Hinweis ist nur der
  Ortsteil.
