// Rank Kempten streets by importance (POI anchors + junction degree + class + addresses).
const fs = require('fs');
const raw = JSON.parse(fs.readFileSync('kempten-raw.json', 'utf8'));
const { ways, nodes, coords } = raw;

// ---------- city boundary (multipolygon, lat/lon rings) ----------
const B = raw.boundary || { outer: [], inner: [] };
function pipRing(pt, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [yi, xi] = ring[i], [yj, xj] = ring[j];
    if ((yi > pt[0]) !== (yj > pt[0]) && pt[1] < ((xj - xi) * (pt[0] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function inCity(pt) {
  if (!B.outer.length) return true;
  if (!B.outer.some((r) => pipRing(pt, r))) return false;
  return !B.inner.some((r) => pipRing(pt, r));
}

const EXCLUDE_HW = new Set([
  'service','track','footway','steps','path','cycleway','bridleway','construction','proposed',
  'motorway_link','trunk_link','raceway','corridor','platform','elevator','escape','bus_stop','footway',
]);
const CLASS_W = { primary: 3, secondary: 2.5, tertiary: 2, unclassified: 1, residential: 0.5,
  living_street: 0.3, pedestrian: 0.3, motorway: 1, trunk: 1 };
const MIN_LEN = 120;

const norm = (s) => (s || '').toLowerCase().trim()
  .replace(/\s+/g, ' ')
  .replace(/ß/g, 'ss')
  .replace(/str\.$/g, 'straße')
  .replace(/\./g, '');

const R = 6371000;
const rad = (d) => (d * Math.PI) / 180;
function hav(a, b) {
  const dLat = rad(b[0] - a[0]), dLon = rad(b[1] - a[1]);
  const s = Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}
function distPointSegM(p, a, b) {
  const kx = 111320 * Math.cos(rad(p[0])), ky = 110540;
  const ax = (a[1] - p[1]) * kx, ay = (a[0] - p[0]) * ky;
  const bx = (b[1] - p[1]) * kx, by = (b[0] - p[0]) * ky;
  const dx = bx - ax, dy = by - ay;
  const L2 = dx * dx + dy * dy;
  let t = L2 === 0 ? 0 : -(ax * dx + ay * dy) / L2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(ax + t * dx, ay + t * dy);
}

// ---------- street ways ----------
const streetWays = [];
for (const w of ways) {
  const t = w.tags;
  if (!t.highway || !t.name) continue;
  if (EXCLUDE_HW.has(t.highway)) continue;
  if (t.area === 'yes') continue;
  const pts = w.refs.map((r) => coords[r]).filter(Boolean);
  if (pts.length < 2) continue;
  const cen = pts.reduce((a, p) => [a[0] + p[0], a[1] + p[1]], [0, 0]).map((v) => v / pts.length);
  if (!inCity(cen)) continue;
  streetWays.push({ id: w.id, refs: w.refs, name: t.name, hw: t.highway, pts });
}

// ---------- union-find over ways sharing nodes, within same name ----------
const byName = new Map();
for (const w of streetWays) {
  if (!byName.has(w.name)) byName.set(w.name, []);
  byName.get(w.name).push(w);
}
let clusters = [];
for (const [name, list] of byName) {
  const parent = list.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const union = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[ra] = rb; };
  const nodeOwner = new Map();
  list.forEach((w, i) => {
    for (const r of w.refs) {
      if (nodeOwner.has(r)) union(i, nodeOwner.get(r));
      else nodeOwner.set(r, i);
    }
  });
  const groups = new Map();
  list.forEach((w, i) => {
    const k = find(i);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(w);
  });
  for (const g of groups.values()) {
    const refs = new Set();
    const pts = [];
    let len = 0;
    for (const w of g) {
      for (const r of w.refs) refs.add(r);
      for (let i = 1; i < w.pts.length; i++) len += hav(w.pts[i - 1], w.pts[i]);
      pts.push(...w.pts);
    }
    const centroid = pts.reduce((a, p) => [a[0] + p[0], a[1] + p[1]], [0, 0]).map((v) => v / pts.length);
    clusters.push({
      name, refs, pts, len, centroid,
      hw: g.map((w) => w.hw).sort((a, b) => (CLASS_W[b] || 0) - (CLASS_W[a] || 0))[0],
      segs: g.length,
    });
  }
}

// ---------- junction degree ----------
const nodeStreets = new Map();
clusters.forEach((c) => {
  for (const r of c.refs) {
    if (!nodeStreets.has(r)) nodeStreets.set(r, new Set());
    nodeStreets.get(r).add(c);
  }
});
for (const c of clusters) {
  const others = new Set();
  for (const r of c.refs) for (const o of nodeStreets.get(r)) if (o !== c) others.add(o.name);
  c.degree = others.size;
}

// ---------- POI weights ----------
const NOISE = new Set(['atm','bench','waste_basket','vending_machine','drinking_water','bicycle_parking',
  'bicycle_repair_station','charging_station','shelter','toilets','recycling','clock','post_box','fountain',
  'telephone','parcel_locker','bus_station','bus_stop','taxi','smoking_area','bbq','shelter','give_box']);
function poiWeight(t) {
  const a = t.amenity, s = t.shop, tu = t.tourism, le = t.leisure;
  if (a === 'townhall') return [10, 'Rathaus'];
  if (t.railway === 'station' || t.railway === 'halt' || t.public_transport === 'station') return [10, 'Bahnhof'];
  if (a === 'cinema') return [8, 'Kino'];
  if (a === 'theatre') return [8, 'Theater'];
  if (a === 'hospital') return [8, 'Klinik'];
  if (a === 'university' || a === 'college') return [8, 'Hochschule'];
  if (tu === 'museum') return [8, 'Museum'];
  if (a === 'parking' && t.parking === 'multi-storey') return [6, 'Parkhaus'];
  if (a === 'parking' && t.parking === 'underground') return [6, 'Tiefgarage'];
  if (a === 'parking') return [0.5, null];
  if (le === 'stadium') return [6, 'Stadion'];
  if (le === 'water_park' || a === 'public_bath') return [6, 'Freibad'];
  if (s === 'mall' || s === 'department_store') return [6, 'Einkaufszentrum'];
  if (a === 'marketplace') return [5, 'Marktplatz'];
  if (a === 'place_of_worship') return [4, 'Kirche'];
  if (a === 'library') return [4, 'Bibliothek'];
  if (a === 'police') return [4, 'Polizei'];
  if (a === 'fire_station') return [3, 'Feuerwehr'];
  if (le === 'sports_centre') return [3, 'Sportzentrum'];
  if (a === 'school') return [2, 'Schule'];
  if (s === 'supermarket') return [3, 'Supermarkt'];
  if (tu === 'hotel') return [2, 'Hotel'];
  if (tu === 'attraction') return [3, 'Sehenswürdigkeit'];
  if (a === 'fuel') return [1.5, 'Tankstelle'];
  if (a === 'restaurant') return [1, 'Restaurant'];
  if (a === 'cafe') return [0.8, 'Café'];
  if (a === 'bar' || a === 'pub') return [0.8, 'Bar'];
  if (a === 'bank') return [1, 'Bank'];
  if (a === 'pharmacy') return [1, 'Apotheke'];
  if (a === 'doctors' || a === 'dentist') return [0.8, 'Arzt'];
  if (a === 'kindergarten') return [1, 'Kita'];
  if (a === 'fast_food') return [0.5, 'Imbiss'];
  if (a === 'townhall') return [10, 'Rathaus'];
  if (NOISE.has(a)) return [0, null];
  if (tu === 'information' || tu === 'artwork' || tu === 'viewpoint') return [0.3, null];
  if (s) return [1, 'Laden'];
  if (a) return [0.5, null];
  return [0, null];
}

// ---------- POI collection (nodes + way centroids) ----------
const pois = [];
for (const n of nodes.poi) {
  if (!inCity([n.lat, n.lon])) continue;
  pois.push({ lat: n.lat, lon: n.lon, tags: n.tags });
}
for (const w of ways) {
  const t = w.tags;
  if (!t) continue;
  if (t.highway && t.name) continue; // streets are handled separately
  const isP = t.amenity || t.shop || t.tourism || t.leisure || t.railway;
  if (!isP) continue;
  const pts = w.refs.map((r) => coords[r]).filter(Boolean);
  if (!pts.length) continue;
  const c = pts.reduce((a, p) => [a[0] + p[0], a[1] + p[1]], [0, 0]).map((v) => v / pts.length);
  if (!inCity(c)) continue;
  pois.push({ lat: c[0], lon: c[1], tags: t });
}

// ---------- assign POIs to streets ----------
const clusterByName = new Map();
for (const c of clusters) {
  if (!clusterByName.has(c.name)) clusterByName.set(c.name, []);
  clusterByName.get(c.name).push(c);
}
const normName = new Map();
for (const c of clusters) normName.set(norm(c.name), c);

const addrCount = new Map();
for (const w of ways) {
  const s = w.tags && w.tags['addr:street'];
  if (!s) continue;
  const k = norm(s);
  addrCount.set(k, (addrCount.get(k) || 0) + 1);
}

const assigned = new Map(); // cluster -> [{w,label}]
for (const p of pois) {
  const [w, label] = poiWeight(p.tags);
  if (w <= 0) continue;
  const st = p.tags['addr:street'];
  if (st) {
    const c = normName.get(norm(st));
    if (c) {
      if (!assigned.has(c)) assigned.set(c, []);
      assigned.get(c).push({ w, label, name: p.tags.name });
      continue;
    }
  }
  let best = null, bestD = 25;
  for (const c of clusters) {
    const dLat = Math.abs(c.centroid[0] - p.lat), dLon = Math.abs(c.centroid[1] - p.lon);
    if (dLat > 0.004 || dLon > 0.006) continue;
    for (let i = 1; i < c.pts.length; i++) {
      const d = distPointSegM([p.lat, p.lon], c.pts[i - 1], c.pts[i]);
      if (d < bestD) { bestD = d; best = c; }
    }
  }
  if (best) {
    if (!assigned.has(best)) assigned.set(best, []);
    assigned.get(best).push({ w, label, name: p.tags.name });
  }
}

// ---------- merge clusters of the same name that are actually one street ----------
const nameGroups = new Map();
for (const [name, list] of clusterByName) {
  if (list.length < 2) continue;
  let maxD = 0;
  for (let i = 0; i < list.length; i++)
    for (let j = i + 1; j < list.length; j++)
      maxD = Math.max(maxD, hav(list[i].centroid, list[j].centroid));
  nameGroups.set(name, { ambiguous: maxD > 400, spread: Math.round(maxD) });
}
const dupKeepApart = new Set([...nameGroups].filter(([, v]) => v.ambiguous).map(([k]) => k));

const entities = [];
{
  const byName = new Map();
  for (const c of clusters) {
    if (!byName.has(c.name)) byName.set(c.name, []);
    byName.get(c.name).push(c);
  }
  for (const [name, list] of byName) {
    const parts = list.filter((c) => c.len >= 1);
    if (!parts.length) continue;
    const m = {
      name,
      hw: parts.map((c) => c.hw).sort((a, b) => (CLASS_W[b] || 0) - (CLASS_W[a] || 0))[0],
      len: parts.reduce((a, c) => a + c.len, 0),
      degree: Math.max(...parts.map((c) => c.degree)),
      addr: addrCount.get(norm(name)) || 0,
      cw: CLASS_W[parts.map((c) => c.hw).sort((a, b) => (CLASS_W[b] || 0) - (CLASS_W[a] || 0))[0]] ?? 0.5,
      centroid: parts[0].centroid,
      plist: parts.flatMap((c) => assigned.get(c) || []),
      parts: parts.length,
      ambiguous: dupKeepApart.has(name),
    };
    m.poiAll = m.plist.reduce((a, p) => a + p.w, 0);
    m.poiStrong = m.plist.reduce((a, p) => a + (p.w >= 3 ? p.w : 0), 0);
    m.scoreA = 2 * Math.log1p(m.poiAll) + Math.log1p(m.degree) + 0.5 * m.cw + 0.3 * Math.log1p(m.addr);
    m.scoreB = 2 * Math.log1p(m.poiStrong) + Math.log1p(m.degree) + 0.5 * m.cw + 0.3 * Math.log1p(m.addr);
    entities.push(m);
  }
}
const fair = entities.filter((e) => e.len >= MIN_LEN && !e.ambiguous && e.poiStrong > 0);
fair.sort((a, b) => b.scoreB - a.scoreB);

const km = (m) => (m < 1000 ? Math.round(m) + ' m' : (m / 1000).toFixed(2) + ' km');
function print(top, label) {
  console.log(`\n=== ${label} (${top.length} shown of ${fair.length}) ===`);
  console.log('  #  score  name                          hw            len      deg  addr  POI  top landmarks');
  top.forEach((e, i) => {
    const tops = e.plist
      .filter((p) => p.w >= 3 && p.label)
      .sort((a, b) => b.w - a.w)
      .slice(0, 4)
      .map((p) => p.label + (p.name ? ` ${p.name}` : ''))
      .join(', ');
    console.log(
      String(i + 1).padStart(3) + '  ' + e.scoreB.toFixed(2).padStart(5) + '  ' +
      e.name.padEnd(29) + '  ' + e.hw.padEnd(12) + '  ' + km(e.len).padStart(8) + '  ' +
      String(e.degree).padStart(3) + '  ' + String(e.addr).padStart(4) + '  ' +
      e.poiStrong.toFixed(0).padStart(3) + '  ' + tops
    );
  });
}
print(fair.slice(0, 40), 'Score B: nur Anker-POIs (w>=3)');

const amb = entities.filter((e) => e.ambiguous);
console.log(`\ninCity entities=${entities.length} fair=${fair.length} ambiguousNames=${amb.length}: ` +
  amb.slice(0, 12).map((e) => `${e.name}(${Math.round(nameGroups.get(e.name).spread)}m)`).join(', '));

fs.writeFileSync('kempten-scored.json', JSON.stringify(
  entities.slice().sort((a, b) => b.scoreB - a.scoreB).map((e) => ({
    fair: e.len >= MIN_LEN && !e.ambiguous && e.poiStrong > 0,
    ambiguous: !!e.ambiguous,
    name: e.name, hw: e.hw, len: Math.round(e.len), degree: e.degree, addr: e.addr,
    poiStrong: e.poiStrong, poiAll: e.poiAll, scoreB: +e.scoreB.toFixed(3),
    centroid: e.centroid.map((v) => +v.toFixed(5)),
    landmarks: e.plist.filter((p) => p.w >= 3).sort((a, b) => b.w - a.w)
      .slice(0, 8).map((p) => ({ w: p.w, t: p.label, n: p.name })),
  })), null, 1));
