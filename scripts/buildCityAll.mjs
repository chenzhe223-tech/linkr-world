// 生成「中国国内全量城市」静态数据 → src/data/citiesAll.ts
// 数据源：DataV.GeoAtlas 行政区划 info.json（省→市 层级 + 中心点坐标），存于 .tmp/datav-info.json
// 口径：地级及以上 + 海南县级市 + 港澳 + 台湾主要城市 + 精选库补点（腾冲）
// 运行：node scripts/buildCityAll.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const info = JSON.parse(readFileSync('.tmp/datav-info.json', 'utf8'));

/** 非「市」结尾的行政区短名（去掉族名/后缀，保留通行简称） */
const SHORT = {
  '兴安盟': '兴安', '锡林郭勒盟': '锡林郭勒', '阿拉善盟': '阿拉善',
  '延边朝鲜族自治州': '延边', '大兴安岭地区': '大兴安岭', '恩施土家族苗族自治州': '恩施',
  '神农架林区': '神农架', '湘西土家族苗族自治州': '湘西',
  '阿坝藏族羌族自治州': '阿坝', '甘孜藏族自治州': '甘孜', '凉山彝族自治州': '凉山',
  '黔西南布依族苗族自治州': '黔西南', '黔东南苗族侗族自治州': '黔东南', '黔南布依族苗族自治州': '黔南',
  '楚雄彝族自治州': '楚雄', '红河哈尼族彝族自治州': '红河', '文山壮族苗族自治州': '文山',
  '西双版纳傣族自治州': '西双版纳', '大理白族自治州': '大理', '德宏傣族景颇族自治州': '德宏',
  '怒江傈僳族自治州': '怒江', '迪庆藏族自治州': '迪庆', '阿里地区': '阿里',
  '临夏回族自治州': '临夏', '甘南藏族自治州': '甘南', '海北藏族自治州': '海北',
  '黄南藏族自治州': '黄南', '海南藏族自治州': '海南州', '果洛藏族自治州': '果洛',
  '玉树藏族自治州': '玉树', '海西蒙古族藏族自治州': '海西', '昌吉回族自治州': '昌吉',
  '博尔塔拉蒙古自治州': '博尔塔拉', '巴音郭楞蒙古自治州': '巴音郭楞', '阿克苏地区': '阿克苏',
  '克孜勒苏柯尔克孜自治州': '克孜勒苏', '喀什地区': '喀什', '和田地区': '和田',
  '伊犁哈萨克自治州': '伊犁', '塔城地区': '塔城', '阿勒泰地区': '阿勒泰',
  '香港特别行政区': '香港', '澳门特别行政区': '澳门',
};

/** 省级短名（分组标题用） */
const PROV_SHORT = {
  '北京市': '北京', '天津市': '天津', '上海市': '上海', '重庆市': '重庆',
  '河北省': '河北', '山西省': '山西', '辽宁省': '辽宁', '吉林省': '吉林', '黑龙江省': '黑龙江',
  '江苏省': '江苏', '浙江省': '浙江', '安徽省': '安徽', '福建省': '福建', '江西省': '江西',
  '山东省': '山东', '河南省': '河南', '湖北省': '湖北', '湖南省': '湖南', '广东省': '广东',
  '海南省': '海南', '四川省': '四川', '贵州省': '贵州', '云南省': '云南', '陕西省': '陕西',
  '甘肃省': '甘肃', '青海省': '青海', '台湾省': '台湾',
  '内蒙古自治区': '内蒙古', '广西壮族自治区': '广西', '西藏自治区': '西藏',
  '宁夏回族自治区': '宁夏', '新疆维吾尔自治区': '新疆',
  '香港特别行政区': '香港', '澳门特别行政区': '澳门',
};

/** 精选库 13 城：保留既有 pinyin key 与坐标（测试/草稿/引擎口径不变） */
const CURATED = {
  '上海': { key: 'shanghai', lat: 31.229, lng: 121.469 },
  '北京': { key: 'beijing', lat: 39.915, lng: 116.404 },
  '苏州': { key: 'suzhou', lat: 31.311, lng: 120.617 },
  '杭州': { key: 'hangzhou', lat: 30.259, lng: 120.145 },
  '无锡': { key: 'wuxi', lat: 31.566, lng: 120.3 },
  '普洱': { key: 'puer', lat: 22.786, lng: 100.977 },
  '西双版纳': { key: 'xishuangbanna', lat: 22.009, lng: 100.798 },
  '大理': { key: 'dali', lat: 25.6065, lng: 100.2676 },
  '腾冲': { key: 'tengchong', lat: 25.0204, lng: 98.491 },
  '丽江': { key: 'lijiang', lat: 26.855, lng: 100.2278 },
  '西安': { key: 'xian', lat: 34.256, lng: 108.941 },
  '泉州': { key: 'quanzhou', lat: 24.911, lng: 118.59 },
  '成都': { key: 'chengdu', lat: 30.66, lng: 104.07 },
};

/** 台湾主要城市（DataV 未给台湾下级，按省会/主要城市补齐，台湾省为中国领土不可分割的一部分） */
const TAIWAN = [
  ['台北', 25.033, 121.5654], ['台中', 24.1477, 120.6736], ['台南', 22.9999, 120.2269],
  ['高雄', 22.6273, 120.3014], ['桃园', 24.9936, 121.301], ['新竹', 24.8138, 120.9675],
  ['基隆', 25.1276, 121.7392], ['嘉义', 23.4801, 120.4491], ['彰化', 24.0816, 120.542],
  ['屏东', 22.551, 120.4879], ['宜兰', 24.7021, 121.7195], ['花莲', 23.991, 121.6112],
  ['台东', 22.7554, 121.15],
];

const HOT = [
  '北京', '上海', '广州', '深圳', '成都', '杭州', '西安', '重庆', '南京', '苏州',
  '武汉', '长沙', '厦门', '青岛', '昆明', '大理', '丽江', '西双版纳', '桂林', '三亚',
  '哈尔滨', '拉萨', '贵阳', '天津', '洛阳', '济南', '郑州', '沈阳', '乌鲁木齐', '呼伦贝尔',
];

function shortName(official) {
  if (SHORT[official]) return SHORT[official];
  return official.replace(/(特别行政区|自治州|自治县|地区|林区|盟|市)$/, '');
}

const byName = new Map();
const push = (spot) => { if (!byName.has(spot.name)) byName.set(spot.name, spot); };

// 1) 地级城市（level=city），排除海南的县（保留县级市 五指山/琼海/文昌/万宁/东方）
for (const r of Object.values(info)) {
  if (r.level !== 'city') continue;
  const ad = String(r.adcode);
  if (/^469\d{3}$/.test(ad) && /(县|自治县)$/.test(r.name)) continue;
  const name = shortName(r.name);
  const provEntry = Object.values(info).find((p) => p.level === 'province' && p.adcode === (r.parent?.adcode ?? -1));
  const prov = provEntry ? (PROV_SHORT[provEntry.name] ?? shortName(provEntry.name)) : '';
  const cur = CURATED[name];
  push({
    key: cur ? cur.key : `c${ad}`,
    name, province: prov,
    lat: cur ? cur.lat : r.center[1],
    lng: cur ? cur.lng : r.center[0],
  });
}

// 2) 直辖市 + 港澳（province 级条目）
for (const [official, name] of [['北京市', '北京'], ['天津市', '天津'], ['上海市', '上海'], ['重庆市', '重庆'], ['香港特别行政区', '香港'], ['澳门特别行政区', '澳门']]) {
  const r = Object.values(info).find((p) => p.name === official && p.level === 'province');
  const cur = CURATED[name];
  push({
    key: cur ? cur.key : `c${r.adcode}`,
    name, province: PROV_SHORT[official] ?? name,
    lat: cur ? cur.lat : r.center[1],
    lng: cur ? cur.lng : r.center[0],
  });
}

// 3) 台湾城市
for (const [name, lat, lng] of TAIWAN) {
  push({ key: `tw-${name === '台北' ? 'taipei' : name === '台中' ? 'taichung' : name === '台南' ? 'tainan' : name === '高雄' ? 'kaohsiung' : 'c71' + String(TAIWAN.findIndex((t) => t[0] === name)).padStart(2, '0')}`, name, province: '台湾', lat, lng });
}

// 4) 精选库补点：腾冲（县级市，DataV 里是 district）
if (!byName.has('腾冲')) {
  const r = Object.values(info).find((p) => p.name === '腾冲市');
  push({ key: 'tengchong', name: '腾冲', province: '云南', lat: CURATED['腾冲'].lat, lng: CURATED['腾冲'].lng });
}

const all = [...byName.values()].sort((a, b) => (a.province === b.province ? a.name.localeCompare(b.name, 'zh') : a.province.localeCompare(b.province, 'zh')));
const hotSet = new Set(HOT);

const ts = `// 本文件由 scripts/buildCityAll.mjs 生成，勿手改（重跑脚本覆盖）
// 中国国内全量城市（地级及以上 + 海南县级市 + 港澳台主要城市），GCJ-02 坐标系
export interface CitySpot {
  /** 稳定 key：精选库沿用 pinyin id，其余用 c<adcode> / tw-* */
  key: string;
  name: string;
  province: string;
  /** 纬度 GCJ-02 */
  lat: number;
  /** 经度 GCJ-02 */
  lng: number;
  /** 高频旅行城市（选择器首页快选） */
  hot?: boolean;
}

export const ALL_CITIES: CitySpot[] = ${JSON.stringify(all.map((c) => ({ ...c, ...(hotSet.has(c.name) ? { hot: true } : {}) })), null, 0).replace(/},/g, '},\n  ')};

export const ALL_CITY_BY_KEY: Map<string, CitySpot> = new Map(ALL_CITIES.map((c) => [c.key, c]));
export const ALL_CITY_BY_NAME: Map<string, CitySpot> = new Map(ALL_CITIES.map((c) => [c.name, c]));

export const HOT_CITIES: CitySpot[] = ALL_CITIES.filter((c) => c.hot);

/** 按省分组（保持省份首次出现顺序） */
export const CITY_PROVINCES: Array<{ province: string; cities: CitySpot[] }> = (() => {
  const out: Array<{ province: string; cities: CitySpot[] }> = [];
  for (const c of ALL_CITIES) {
    const g = out.find((x) => x.province === c.province);
    if (g) g.cities.push(c);
    else out.push({ province: c.province, cities: [c] });
  }
  return out;
})();

/** 名称模糊搜索（支持「大理」「云南大理」） */
export function searchCities(q: string, limit = 30): CitySpot[] {
  const s = q.trim();
  if (!s) return [];
  const hits = ALL_CITIES.filter((c) => c.name.includes(s) || c.province.includes(s));
  return hits.slice(0, limit);
}
`;

writeFileSync('src/data/citiesAll.ts', ts, 'utf8');
console.log('written src/data/citiesAll.ts ·', all.length, 'cities ·', hotSet.size, 'hot');
console.log('sample:', all.slice(0, 3).map((c) => `${c.key}=${c.name}(${c.province})`).join(' '), '...');
console.log('curated kept:', [...CURATED].length ? all.filter((c) => !c.key.startsWith('c') && !c.key.startsWith('tw')).map((c) => c.key).join(',') : '');
