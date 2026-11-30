// LBSwork 行程导入校验：itinerary JSON → Link-R World Trip 结构 + 对账报告
// 用法：node scripts/import_lbs.mjs
// 产出：lbs-import/import-report.json + lbs-import/trip-lbs-converted.json
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { execSync } from 'child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);

const root = process.cwd();
const src = path.join(root, 'lbs-import/linkr-lbs-export/01-itinerary/itinerary-tengchong-lijiang.json');
const it = JSON.parse(readFileSync(src, 'utf8'));

// 转译地点库拿权威 cityId/name 对照
execSync(
  `"${path.join(root, 'node_modules/.bin/esbuild.cmd')}" src/data/places.ts --bundle --format=cjs --outfile=.tmp/places.cjs --log-level=error`
);
const { PLACES } = require(path.join(root, '.tmp/places.cjs'));

const byName = new Map(PLACES.map((p) => [p.name, p]));
const byFuzzy = new Map();
for (const p of PLACES) {
  const core = p.name.replace(/[（(].*?[)）]/g, '').replace(/[・·].*$/, '').trim();
  if (core && !byFuzzy.has(core)) byFuzzy.set(core, p);
}

const kindMap = { 景点: 'landmark', 餐饮: 'food', 住宿: 'stay', 交通: 'transit', 体验: 'landmark' };
const ALLOWED_CITIES = new Set(['tengchong', 'lijiang']);

const items = [];
const report = { matched: [], fuzzy: [], unmatched: [], foreign: [], coordsMismatch: [] };

for (const [i, raw] of it.items.entries()) {
  const name = raw.name.replace(/[（(].*?[)）]/g, '').trim();
  let place = byName.get(raw.name) ?? byFuzzy.get(name);
  const how = byName.has(raw.name) ? 'exact' : place ? 'fuzzy' : 'none';

  if (how === 'none') {
    report.unmatched.push({ i, name: raw.name, kind: raw.kind, city: raw.city ?? '' });
  } else {
    if (how === 'fuzzy') report.fuzzy.push({ i, name: raw.name, matchedTo: place.name });
    else report.matched.push({ i, name: raw.name });
    if (!ALLOWED_CITIES.has(place.cityId)) {
      report.foreign.push({ i, name: raw.name, cityId: place.cityId });
    }
    if (raw.lat && (Math.abs(raw.lat - place.lat) > 0.01 || Math.abs((raw.lng ?? 0) - place.lng) > 0.01)) {
      report.coordsMismatch.push({ i, name: raw.name, lbs: [raw.lat, raw.lng], lib: [place.lat, place.lng] });
    }
    items.push({
      id: `lbs-${i}`,
      dayIndex: raw.dayIndex,
      time: raw.time,
      placeId: place.id,
      name: place.name,
      cityId: place.cityId,
      kind: kindMap[raw.kind] ?? 'landmark',
      cost: raw.costCNY ?? 0,
      status: raw.status,
      note: raw.status === 'check' ? '待核实（LBSwork 未核实项）' : '',
    });
  }
  // 交通/住宿类库里没有 → 不进 items，由 legs/住宿段单独承载
}

const trip = {
  id: 'lbs-tengchong-lijiang',
  title: '腾冲 → 丽江 · 6 天连线',
  destination: '腾冲 → 丽江',
  days: it.days,
  legs: it.legs,
  items,
  _meta: {
    source: 'LBSwork linkr-lbs-export.zip',
    importedAt: new Date().toISOString(),
    unverifiedCount: it.items.filter((x) => x.status === 'check').length,
  },
};

const poiTotal = it.items.filter((x) => x.lat != null && x.lng != null).length;
const summary = {
  total: it.items.length,
  poiTotal,
  exact: report.matched.length,
  fuzzy: report.fuzzy.length,
  unmatched: report.unmatched.length,
  foreignCities: report.foreign.length,
  coordsMismatch: report.coordsMismatch.length,
  verdict:
    report.foreign.length === 0 &&
    report.coordsMismatch.length === 0 &&
    report.matched.length + report.fuzzy.length === poiTotal
      ? 'PASS — POI 全部入库且无跨城市污染'
      : 'FAIL — 见明细',
};

mkdirSync('lbs-import', { recursive: true });
writeFileSync('lbs-import/import-report.json', JSON.stringify({ summary, ...report }, null, 2), 'utf8');
writeFileSync('lbs-import/trip-lbs-converted.json', JSON.stringify(trip, null, 2), 'utf8');
console.log(JSON.stringify(summary, null, 2));
if (report.unmatched.length) console.log('未入库条目（交通/住宿类，属预期）:', report.unmatched.map((u) => u.name).join(' / '));
