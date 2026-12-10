// Stratified curriculum selection v3: size-weighted districts + network backbone stage.
const fs = require('fs');
const raw = JSON.parse(fs.readFileSync('kempten-raw.json', 'utf8'));
const parts = JSON.parse(fs.readFileSync('kempten-scored.json', 'utf8'));

const R = 6371000, rad = (d) => (d * Math.PI) / 180;
const hav = (a, b) => {
  const dLat = rad(b[0] - a[0]), dLon = rad(b[1] - a[1]);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
};
const km = (m) => (m < 1000 ? Math.round(m) + ' m' : (m / 1000).toFixed(1).replace('.', ',') + ' km');
const CLASS_W = { primary: 3, secondary: 2.5, tertiary: 2, unclassified: 1, residential: 0.5,
  living_street: 0.3, pedestrian: 0.3, motorway: 1, trunk: 1 };

const groups = new Map();
for (const e of parts) {
  if (!groups.has(e.name)) groups.set(e.name, []);
  groups.get(e.name).push(e);
}
const entities = [...groups].map(([name, g]) => {
  const main = g.slice().sort((a, b) => b.len - a.len)[0];
  const e = {
    name, hw: main.hw,
    len: g.reduce((a, p) => a + p.len, 0),
    degree: Math.max(...g.map((p) => p.degree)),
    addr: Math.max(...g.map((p) => p.addr)),
    poiStrong: g.reduce((a, p) => a + p.poiStrong, 0),
    poiAll: g.reduce((a, p) => a + p.poiAll, 0),
    centroid: main.centroid,
    landmarks: g.flatMap((p) => p.landmarks || []).sort((a, b) => b.w - a.w).slice(0, 8),
    segments: g.reduce((a, p) => a + (p.parts || 1), 0),
    ambiguous: g.some((p) => p.ambiguous),
  };
  e.cw = CLASS_W[e.hw] ?? 0.5;
  e.scoreB = 2 * Math.log1p(e.poiStrong) + Math.log1p(e.degree) + 0.5 * e.cw + 0.3 * Math.log1p(e.addr);
  return e;
});

const B = raw.boundary;
const pip = (pt, r) => {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [yi, xi] = r[i], [yj, xj] = r[j];
    if ((yi > pt[0]) !== (yj > pt[0]) && pt[1] < ((xj - xi) * (pt[0] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
const inCity = (pt) => B.outer.some((r) => pip(pt, r));
const districts = [];
const seen = new Set();
for (const p of raw.nodes.place) {
  const t = p.tags;
  if (!['suburb', 'quarter', 'neighbourhood'].includes(t.place)) continue;
  if (!inCity([p.lat, p.lon]) || seen.has(t.name)) continue;
  seen.add(t.name);
  districts.push({ name: t.name, at: [p.lat, p.lon] });
}
const center = (entities.find((e) => e.name === 'Rathausplatz') || {}).centroid || [47.7265, 10.3132];
const distToCenter = (e) => hav(e.centroid, center);
const districtOf = (e) => districts.reduce((b, d) => (hav(e.centroid, d.at) < hav(e.centroid, b.at) ? d : b)).name;

const QUOTA = { anker: 45, zentrum: 30, rueckgrat: 15, fill: 0 }; // fill=0: no filler stage, size comes from stages
// hand-picked additions/removals: names the heuristic never gets right
const OVERRIDES = { include: [], exclude: [] };
const selected = new Map();
const take = (list, quota, stage, why) => {
  let n = 0;
  for (const e of list) {
    if (n >= quota) break;
    if (selected.has(e.name)) continue;
    selected.set(e.name, { ...e, stage, why: why(e) });
    n++;
  }
  return n;
};
const eligible = entities.filter((e) => e.len >= 120);
const byScore = eligible.filter((e) => e.poiStrong >= 3).sort((a, b) => b.scoreB - a.scoreB);
const byCenter = eligible.slice().sort((a, b) => b.degree - a.degree || b.scoreB - a.scoreB);
const byBackbone = eligible.slice().sort((a, b) => b.degree - a.degree || b.addr - a.addr);

const stats = {};
stats.anker = take(byScore, QUOTA.anker, 'anker', (e) => `${Math.round(e.poiStrong)} Landmarken`);
stats.zentrum = take(byCenter.filter((e) => distToCenter(e) <= 700), QUOTA.zentrum, 'zentrum',
  (e) => `${Math.round(distToCenter(e))} m zum Rathausplatz`);
stats.rueckgrat = take(byBackbone.filter((e) => e.degree >= 8), QUOTA.rueckgrat, 'rueckgrat',
  (e) => `${e.degree} Kreuzungen, ${e.addr} Adressen`);

// district quota scaled by address volume: q = clamp(round(addrSum / 250), 1, 5)
const perDistrict = new Map();
for (const e of eligible) {
  const d = districtOf(e);
  if (!perDistrict.has(d)) perDistrict.set(d, { streets: [], addr: 0 });
  perDistrict.get(d).streets.push(e);
  perDistrict.get(d).addr += e.addr;
}
const districtPlan = [];
for (const [d, v] of perDistrict) {
  v.streets = v.streets.filter((e) => e.len >= 150 && (e.addr >= 10 || e.degree >= 2 || e.poiStrong > 0));
  v.streets.sort((a, b) => b.scoreB - a.scoreB || b.degree - a.degree);
  districtPlan.push({ d, q: Math.max(5, Math.min(12, Math.round(v.streets.length / 8))), list: v.streets, addr: v.addr });
}
districtPlan.sort((a, b) => b.q - a.q);
// round-robin so small districts still get their first pick
let added = 0, progress = true;
for (let round = 0; progress; round++) {
  progress = false;
  for (const p of districtPlan) {
    if (round >= p.q) continue;
    const next = p.list.find((e) => !selected.has(e.name));
    if (!next) continue;
    selected.set(next.name, { ...next, stage: 'stadtteil', why: `Ortsteil ${p.d} (${p.list.length} Straßen)` });
    added++; progress = true;
  }
}
stats.stadtteil = added;

const byFill = eligible.slice().sort((a, b) =>
  (Math.log1p(b.degree) + 0.6 * Math.log1p(b.addr) + b.cw) -
  (Math.log1p(a.degree) + 0.6 * Math.log1p(a.addr) + a.cw));
stats.fill = take(byFill, QUOTA.fill - selected.size, 'fueller', (e) => `${e.addr} Adressen, ${e.degree} Kreuzungen`);

for (const name of OVERRIDES.include) {
  const e = entities.find((x) => x.name === name);
  if (e && !selected.has(name)) selected.set(name, { ...e, stage: 'override', why: 'manuell' });
}
for (const name of OVERRIDES.exclude) selected.delete(name);

const lev = (a, b) => {
  const m = a.length, n = b.length, dp = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++)
    dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[m][n];
};
const sim = (a, b) => 1 - lev(a, b) / Math.max(a.length, b.length);
const out = [...selected.values()];
for (const e of out) {
  let tier = 1;
  const notes = [];
  if (e.len < 200) { tier += 1; notes.push('sehr kurz'); }
  if (e.len > 2000) { tier += 2; notes.push('sehr lang'); }
  if (e.degree <= 2 && distToCenter(e) > 1000) { tier += 1; notes.push('abgelegen'); }
  const twin = out.find((o) => o !== e && sim(o.name, e.name) >= 0.82);
  if (twin) { tier += 1; notes.push(`verwechselbar mit ${twin.name}`); }
  if (e.ambiguous) { tier += 1; notes.push(`${e.segments} getrennte Teilstücke`); }
  e.tier = Math.min(4, tier);
  e.notes = notes;
}
out.sort((a, b) => a.tier - b.tier || b.scoreB - a.scoreB);

const eligPoi = entities.reduce((a, e) => a + e.poiStrong, 0);
const gotPoi = out.reduce((a, e) => a + e.poiStrong, 0);
const perDistrictOut = new Map();
for (const e of out) perDistrictOut.set(districtOf(e), (perDistrictOut.get(districtOf(e)) || 0) + 1);
console.log(`stages: ${Object.entries(stats).map(([k, v]) => `${k}=${v}`).join(' ')} total=${out.length}`);
console.log(`landmark weight: ${Math.round((gotPoi / eligPoi) * 100)}% | districts hit: ${perDistrictOut.size}/${districts.length}`);
console.log(`tiers: ` + [1, 2, 3, 4].map((t) => `${t}=${out.filter((e) => e.tier === t).length}`).join(' '));
console.log('per district: ' + [...perDistrictOut].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}=${v}`).join(', '));
for (const n of ['Hanebergstraße', 'Breslauer Straße']) {
  const e = out.find((x) => x.name === n);
  console.log(`${n}: ${e ? `IN via ${e.stage} (${e.why})` : 'NOT INCLUDED'}`);
}

fs.writeFileSync('curation.json', JSON.stringify({
  city: 'Kempten', generated: new Date().toISOString(), center,
  districts: districts.map((d) => d.name), overrides: OVERRIDES,
  streets: out.map((e) => ({
    name: e.name, stage: e.stage, why: e.why, tier: e.tier, notes: e.notes, district: districtOf(e),
    hw: e.hw, len: Math.round(e.len), degree: e.degree, addr: e.addr, poiStrong: e.poiStrong,
    segments: e.segments, ambiguous: e.ambiguous,
    centroid: e.centroid.map((v) => +v.toFixed(5)),
    landmarks: (e.landmarks || []).slice(0, 5),
  })),
}, null, 1));
