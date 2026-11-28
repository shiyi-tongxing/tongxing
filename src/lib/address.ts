/**
 * 中文真实地址解析（经纬度 → 文字地址）。
 *
 * 国内场景用高德网页逆地理接口（免 key），比 OpenStreetMap Nominatim 在国内准得多：
 * 能返回「黑龙江省 大庆市 大同区 纺织街」这种真实地址。返回的坐标需先做
 * WGS-84 → GCJ-02 转换（否则会偏移几百米）。
 * 海外场景自动切到 OpenStreetMap Nominatim（全球覆盖），返回英文/当地语言地址。
 *
 * 带内存缓存 + AsyncStorage 持久化缓存，避免重复请求、离线时也能显示上次结果。
 * 任何失败都安全降级到坐标字符串，绝不影响定位主流程。
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { wgs84ToGcj02, outOfChina } from './route';

const CACHE_KEY = 'couple_address_cache_v1';
const CACHE_LIMIT = 300;
/** 坐标缓存精度：3 位小数约 100 米，同一地点复用，控制请求量 */
const gridKey = (lat: number, lon: number) => `${lat.toFixed(3)},${lon.toFixed(3)}`;

let memCache: Record<string, string> | null = null;
const inFlight = new Map<string, Promise<string>>();

async function loadCache(): Promise<Record<string, string>> {
  if (memCache) return memCache;
  try {
    const raw = await AsyncStorage.getItem(CACHE_KEY);
    memCache = raw ? JSON.parse(raw) : {};
  } catch {
    memCache = {};
  }
  return memCache!;
}

async function saveCache(key: string, value: string): Promise<void> {
  const cache = await loadCache();
  cache[key] = value;
  // 超过上限时删掉最早的一半（对象保持插入顺序）
  const keys = Object.keys(cache);
  if (keys.length > CACHE_LIMIT) {
    for (const k of keys.slice(0, Math.floor(CACHE_LIMIT / 2))) delete cache[k];
  }
  try {
    await AsyncStorage.setItem(CACHE_KEY, JSON.stringify(cache));
  } catch {}
}

/** 把高德返回的地址字段拼成可读中文地址 */
function buildAddress(data: any): string | null {
  if (!data) return null;
  const province = typeof data.province === 'string' ? data.province : '';
  const city = typeof data.city === 'string' ? data.city : '';
  const district = typeof data.district === 'string' ? data.district : '';
  const town = typeof data.town === 'string' ? data.town : '';

  // 最近道路：road_list[0].name，如「纺织街」
  let road = '';
  if (Array.isArray(data.road_list) && data.road_list.length > 0) {
    const r = data.road_list[0];
    if (r && typeof r.name === 'string') {
      const dist = Number(r.distance);
      road = Number.isFinite(dist) && dist < 300 ? `${r.name}附近` : r.name;
    }
  }
  // POI / AOI（小区、商场等），有的话更具体
  let poi = '';
  if (Array.isArray(data.aoi_list) && data.aoi_list[0]?.name) poi = data.aoi_list[0].name;
  else if (Array.isArray(data.poi_list) && data.poi_list[0]?.name) poi = data.poi_list[0].name;

  // 拼接：省（直辖市时省略）+ 市 + 区 + 镇 + 小区/道路
  const cityPart = province === city ? city : `${province}${city}`;
  const base = `${cityPart}${district}${town}`;
  const detail = poi || road;
  const full = detail ? `${base}${detail}` : base;
  return full.trim() || null;
}

async function fetchFromAmap(lat: number, lon: number): Promise<string | null> {
  try {
    // 高德瓦片/接口用 GCJ-02，先转换坐标
    const [glat, glng] = wgs84ToGcj02(lat, lon);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(
      `https://www.amap.com/service/regeo?longitude=${glng}&latitude=${glat}`,
      {
        headers: {
          'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15',
          'Accept': 'application/json',
        },
        signal: controller.signal,
      },
    );
    clearTimeout(timer);
    if (!res.ok) return null;
    const json: any = await res.json();
    if (String(json.status) !== '1') return null;
    return buildAddress(json.data);
  } catch {
    return null;
  }
}

/**
 * 海外地址反查：OpenStreetMap Nominatim（免费、无需 key、全球覆盖）。
 * 用 WGS-84 原始坐标（Nominatim 走标准经纬度），返回英文/当地语言地址。
 * 遵守 Nominatim 使用政策：带 User-Agent、单并发（外层 inFlight 已保证）、失败降级。
 */
async function fetchFromNominatim(lat: number, lon: number): Promise<string | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=16&addressdetails=1&accept-language=zh-CN,en`,
      {
        headers: {
          'User-Agent': 'TongxingCoupleLocation/1.0 (family location sharing app)',
          'Accept-Language': 'zh-CN,en',
        },
        signal: controller.signal,
      },
    );
    clearTimeout(timer);
    if (!res.ok) return null;
    const json: any = await res.json();
    if (!json || typeof json.display_name !== 'string') return null;
    const a = json.address || {};
    // 优先拼「城市/州/国家」这种短地址，避免 display_name 过长
    const city = a.city || a.town || a.village || a.county || a.state_district || '';
    const state = a.state || a.region || '';
    const country = a.country || '';
    const short = [city, state, country].filter(Boolean).join(', ');
    return short || json.display_name;
  } catch {
    return null;
  }
}

/** 坐标字符串兜底（用户可读的近似位置，而不是裸经纬度） */
function coordFallback(lat: number, lon: number): string {
  return `位置 ${lat.toFixed(3)}°, ${lon.toFixed(3)}°`;
}

/**
 * 取中文地址。带缓存与去重：同一坐标只请求一次。
 * @param enabled 用户是否开启「显示具体地标」，关闭时返回简短文案
 */
export async function formatAddress(lat: number, lon: number, enabled = true): Promise<string> {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return '位置未知';
  if (!enabled) return '位置已更新';

  const key = gridKey(lat, lon);
  const cache = await loadCache();
  if (cache[key]) return cache[key];

  const pending = inFlight.get(key);
  if (pending) return pending;

  const task = (async () => {
    // 国内走高德（中文地址准），海外走 Nominatim（全球覆盖）
    const addr = outOfChina(lat, lon)
      ? await fetchFromNominatim(lat, lon)
      : await fetchFromAmap(lat, lon);
    const result = addr || coordFallback(lat, lon);
    await saveCache(key, result);
    inFlight.delete(key);
    return result;
  })();
  inFlight.set(key, task);
  return task;
}

/** 清空地址缓存（设置里手动刷新时用） */
export async function clearAddressCache(): Promise<void> {
  memCache = {};
  try {
    await AsyncStorage.removeItem(CACHE_KEY);
  } catch {}
}
