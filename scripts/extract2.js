// Pass 1: find the Kempten city boundary relation. Pass 2: extract data + boundary geometry.
const fs = require('fs');
const osm = require('osm-pbf-parser');

const BBOX = { minLat: 47.66, maxLat: 47.82, minLon: 10.20, maxLon: 10.42 };
const inB = (lat, lon) =>
  lat >= BBOX.minLat && lat <= BBOX.maxLat && lon >= BBOX.minLon && lon <= BBOX.maxLon;
const POI_KEYS = ['amenity', 'shop', 'tourism', 'leisure', 'office', 'healthcare'];
const isPoi = (t) =>
  POI_KEYS.some((k) => t[k]) ||
  t.railway === 'station' || t.railway === 'halt' || t.public_transport === 'station';

function eachBatch(file, fn) {
  return new Promise((resolve, reject) => {
    const parse = osm();
    parse.on('data', (items) => { for (const it of items) fn(it); });
    parse.on('end', resolve);
    parse.on('error', reject);
    fs.createReadStream(file).pipe(parse);
  });
}

async function pass1(file) {
  let found = null;
  const candidates = [];
  await eachBatch(file, (it) => {
    if (it.type !== 'relation') return;
    const t = it.tags || {};
    if (t.boundary === 'administrative' && t.admin_level === '6' && /kempten/i.test(t.name || '')) {
      candidates.push({ id: it.id, name: t.name, members: it.members });
      if (!found && /^kempten/i.test(t.name)) found = { id: it.id, name: t.name, members: it.members };
    }
  });
  console.log('boundary candidates:', candidates.map((c) => `${c.id} ${c.name}`).join(' | '));
  return found || candidates[0];
}

async function pass2(file, rel) {
  const outIds = new Set(rel.members.filter((m) => m.type === 'way' && m.role !== 'inner').map((m) => m.id));
  const inIds = new Set(rel.members.filter((m) => m.type === 'way' && m.role === 'inner').map((m) => m.id));

  const nodeCoords = new Map();
  const nodes = { poi: [], place: [] };
  const ways = [];
  const boundaryWays = new Map();

  await eachBatch(file, (it) => {
    if (it.type === 'node') {
      if (typeof it.lat !== 'number') return;
      if (!inB(it.lat, it.lon)) return;
      nodeCoords.set(it.id, [it.lat, it.lon]);
      const t = it.tags || {};
      if (isPoi(t)) nodes.poi.push({ id: it.id, lat: it.lat, lon: it.lon, tags: t });
      if (t.place) nodes.place.push({ id: it.id, lat: it.lat, lon: it.lon, tags: t });
      return;
    }
    if (it.type !== 'way') return;
    const refs = it.refs || [];
    let hit = false;
    for (const r of refs) if (nodeCoords.has(r)) { hit = true; break; }
    if (!hit) return;
    if (outIds.has(it.id)) boundaryWays.set(it.id, { refs, inner: false });
    else if (inIds.has(it.id)) boundaryWays.set(it.id, { refs, inner: true });
    const t = it.tags || {};
    const keep = (t.highway && t.name) || (t.building && t['addr:street']) || isPoi(t) || t.place;
    if (keep) ways.push({ id: it.id, refs, tags: t });
  });
  return { nodeCoords, nodes, ways, boundaryWays };
}

function stitch(wayList) {
  const remaining = wayList.slice();
  const rings = [];
  while (remaining.length) {
    const ring = [...remaining.shift().refs];
    let changed = true;
    while (changed) {
      changed = false;
      for (let i = 0; i < remaining.length; i++) {
        const r = remaining[i].refs;
        const head = ring[0], tail = ring[ring.length - 1];
        if (r[0] === tail) { ring.push(...r.slice(1)); remaining.splice(i, 1); changed = true; break; }
        if (r[r.length - 1] === tail) { ring.push(...r.slice(0, -1).reverse()); remaining.splice(i, 1); changed = true; break; }
        if (r[r.length - 1] === head) { ring.unshift(...r.slice(0, -1)); remaining.splice(i, 1); changed = true; break; }
        if (r[0] === head) { ring.unshift(...r.slice(1).reverse()); remaining.splice(i, 1); changed = true; break; }
      }
    }
    rings.push(ring);
  }
  return rings;
}

(async () => {
  const file = process.argv[2];
  const t0 = Date.now();
  const rel = await pass1(file);
  if (!rel) throw new Error('boundary relation not found');
  console.log(`relation ${rel.id} "${rel.name}" members=${rel.members.length} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
  const { nodeCoords, nodes, ways, boundaryWays } = await pass2(file, rel);

  const outerWays = [...boundaryWays.values()].filter((w) => !w.inner);
  const innerWays = [...boundaryWays.values()].filter((w) => w.inner);
  const toRing = (arr) =>
    stitch(arr).map((ids) => ids.map((id) => nodeCoords.get(id)).filter(Boolean));

  const outer = toRing(outerWays);
  const inner = toRing(innerWays);
  console.log(`outerRings=${outer.length} pts=${outer.map((r) => r.length).join('/')} innerRings=${inner.length}`);

  const used = new Set();
  for (const w of ways) for (const r of w.refs) if (nodeCoords.has(r)) used.add(r);
  const coords = {};
  for (const id of used) coords[id] = nodeCoords.get(id);

  fs.writeFileSync('kempten-raw.json', JSON.stringify({
    bbox: BBOX, generated: new Date().toISOString(), boundary: { outer, inner },
    nodes, ways, coords,
  }));
  console.log(`ways=${ways.length} poiNodes=${nodes.poi.length} coords=${used.size} ${((Date.now() - t0) / 1000).toFixed(0)}s`);
})();
