// Build the two committed app artifacts from the OSM extract + the curated pick.
//   public/data/streets.geojson  – one LineString per OSM way segment
//   public/data/index.json       – per-street metadata (tier, district, landmarks)
// Run: npm run data
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const raw = read('data/kempten/kempten-raw.json');
const scored = read('data/kempten/kempten-scored.json');
const curation = read('data/kempten/curation.json');

const EXCLUDE_HW = new Set([
  'service', 'track', 'footway', 'steps', 'path', 'cycleway', 'bridleway', 'construction',
  'proposed', 'motorway_link', 'trunk_link', 'raceway', 'corridor', 'platform', 'elevator',
  'escape', 'bus_stop',
]);
const MIN_LEN = 120;
const R = 6371000;
const rad = (d) => (d * Math.PI) / 180;
const hav = (a, b) => {
  const dLat = rad(b[0] - a[0]), dLon = rad(b[1] - a[1]);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
};

// ---- city boundary ----
const { outer, inner } = raw.boundary;
const pip = (pt, ring) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [yi, xi] = ring[i], [yj, xj] = ring[j];
    if ((yi > pt[0]) !== (yj > pt[0]) && pt[1] < ((xj - xi) * (pt[0] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
const inCity = (pt) => outer.some((r) => pip(pt, r)) && !inner.some((r) => pip(pt, r));

// ---- districts (points only in OSM, so we use nearest node) ----
const districts = [];
const seenDistrict = new Set();
for (const p of raw.nodes.place) {
  const t = p.tags;
  if (!['suburb', 'quarter', 'neighbourhood'].includes(t.place)) continue;
  if (!inCity([p.lat, p.lon]) || seenDistrict.has(t.name)) continue;
  seenDistrict.add(t.name);
  districts.push({ name: t.name, at: [p.lat, p.lon] });
}
const districtOf = (pt) =>
  districts.reduce((b, d) => (hav(pt, d.at) < hav(pt, b.at) ? d : b)).name;

const curated = new Map(curation.streets.map((s) => [s.name, s]));
const metrics = new Map(scored.map((s) => [s.name, s]));
// curation stores [lat, lon]; the app and GeoJSON use [lon, lat]
const centerLatLon = curation.center ?? [47.7265, 10.3132];
const center = [centerLatLon[1], centerLatLon[0]];
// a street shorter than MIN_LEN total is not a playable target
const longEnough = (name) => {
  const m = metrics.get(name);
  return !m || m.len >= MIN_LEN;
};

// ---- geometry: one feature per way ----
const features = [];
const segmentsPerName = new Map();
// node ids of every kept way, per name: ways that share a node are one piece of road
const nodeSetsPerName = new Map();
const namesSeen = new Set();
let skippedOutside = 0;
let skippedShort = 0;

for (const way of raw.ways) {
  const t = way.tags ?? {};
  if (!t.highway || !t.name) continue;
  if (EXCLUDE_HW.has(t.highway) || t.area === 'yes') continue;
  const pts = way.refs.map((r) => raw.coords[r]).filter(Boolean);
  if (pts.length < 2) continue;
  const centroid = pts.reduce((a, p) => [a[0] + p[0], a[1] + p[1]], [0, 0]).map((v) => v / pts.length);
  if (!inCity(centroid)) { skippedOutside++; continue; }
  if (!longEnough(t.name)) { skippedShort++; continue; }

  features.push({
    type: 'Feature',
    id: way.id,
    properties: { name: t.name, segId: way.id },
    geometry: {
      type: 'LineString',
      coordinates: pts.map(([lat, lon]) => [+lon.toFixed(5), +lat.toFixed(5)]),
    },
  });
  namesSeen.add(t.name);
  segmentsPerName.set(t.name, (segmentsPerName.get(t.name) ?? 0) + 1);
  const sets = nodeSetsPerName.get(t.name) ?? [];
  sets.push(new Set(way.refs));
  nodeSetsPerName.set(t.name, sets);
}

/**
 * How many pieces of road a street really is. OSM splits one continuous street
 * into many ways (at every bridge, speed limit or lane change), so the way count
 * says nothing to a player; ways that share a node are joined into one part.
 */
function connectedParts(sets) {
  const parent = sets.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const owner = new Map();
  sets.forEach((nodes, i) => {
    for (const node of nodes) {
      const j = owner.get(node);
      if (j === undefined) owner.set(node, i);
      else parent[find(i)] = find(j);
    }
  });
  return new Set(sets.map((_, i) => find(i))).size;
}

// ---- index ----
function computeTier(m) {
  if (!m) return 1;
  let tier = 1;
  const dist = hav(m.centroid, centerLatLon);
  if (m.len < 200) tier += 1;
  if (m.len > 2000) tier += 2;
  if (m.degree <= 2 && dist > 1000) tier += 1;
  if (m.ambiguous) tier += 1;
  return Math.min(4, tier);
}

const streets = {};
for (const name of namesSeen) {
  const m = metrics.get(name);
  const c = curated.get(name);
  streets[name] = {
    tier: c ? c.tier : computeTier(m),
    curated: Boolean(c),
    district: c ? c.district : districtOf(m ? m.centroid : centerLatLon),
    segments: segmentsPerName.get(name),
    parts: connectedParts(nodeSetsPerName.get(name)),
    len: m ? Math.round(m.len) : 0,
    hw: m ? m.hw : 'residential',
    landmarks: c ? c.landmarks.map((l) => ({ w: l.w, label: l.t, name: l.n ?? null })) : [],
  };
}

// ---- invariants that must hold before we ship the artifact ----
const problems = [];
for (const c of curation.streets) {
  if (!streets[c.name]) problems.push(`curated street missing from geometry: ${c.name}`);
}
for (const [name, s] of Object.entries(streets)) {
  if (!name.trim()) problems.push('empty street name');
  if (!(s.tier >= 1 && s.tier <= 4)) problems.push(`tier out of range: ${name}=${s.tier}`);
  if (!(s.segments >= 1)) problems.push(`no segments: ${name}`);
  if (!(s.parts >= 1 && s.parts <= s.segments)) problems.push(`parts out of range: ${name}=${s.parts}`);
}
if (!features.length) problems.push('no features generated');
if (problems.length) {
  console.error('DATA BUILD FAILED:\n  ' + problems.join('\n  '));
  process.exit(1);
}

fs.mkdirSync(path.join(ROOT, 'public/data'), { recursive: true });
const geojsonPath = path.join(ROOT, 'public/data/streets.geojson');
const indexPath = path.join(ROOT, 'public/data/index.json');
fs.writeFileSync(geojsonPath, JSON.stringify({ type: 'FeatureCollection', features }));
fs.writeFileSync(indexPath, JSON.stringify({
  city: 'Kempten',
  center,
  attribution: 'Straßen: © OpenStreetMap contributors (ODbL)',
  districts: districts.map((d) => d.name),
  streets,
}));

const kb = (p) => (fs.statSync(p).size / 1024).toFixed(0) + ' KB';
const withLandmarks = Object.values(streets).filter((s) => s.landmarks.length).length;
console.log(`streets=${Object.keys(streets).length} curated=${curation.streets.length} ` +
  `segments=${features.length} withLandmarks=${withLandmarks} ` +
  `skippedShort=${skippedShort} skippedOutside=${skippedOutside}`);
console.log(`tiers: ` + [1, 2, 3, 4].map((t) => `${t}=${Object.values(streets).filter((s) => s.tier === t).length}`).join(' '));
console.log(`geometry ${kb(geojsonPath)} | index ${kb(indexPath)} | gzip≈${(fs.statSync(geojsonPath).size / 1024 / 4).toFixed(0)} KB`);
