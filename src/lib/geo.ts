/** 地球半径（米） */
const EARTH_RADIUS = 6_371_000;

/** Haversine 公式计算两点球面距离（米） */
export function haversineDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS * Math.asin(Math.sqrt(a));
}

/** 把米格式化成易读文案 */
export function formatDistance(meters: number | null): string {
  if (meters == null) return '—';
  // 城市 GPS 即使高精度也有 10~30 米固有漂移，几十米内的精确数字反而误导。
  if (meters < 30) return '就在身边 💕';
  if (meters < 1000) return `约 ${Math.round(meters / 10) * 10} 米`;
  return `约 ${(meters / 1000).toFixed(1)} 公里`;
}

/** 把秒数格式化成「X 小时 Y 分钟」 */
export function formatDuration(seconds: number): string {
  if (seconds < 60) return '不到 1 分钟';
  const mins = Math.floor(seconds / 60);
  if (mins < 60) return `${mins} 分钟`;
  const hours = Math.floor(mins / 60);
  const rest = mins % 60;
  if (hours < 24) return rest > 0 ? `${hours} 小时 ${rest} 分钟` : `${hours} 小时`;
  const days = Math.floor(hours / 24);
  return `${days} 天 ${hours % 24} 小时`;
}

/** 只显示时分，用于小组件 */
export function formatClock(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * 逆地理编码：坐标 → 地名。
 * 使用免费的 OpenStreetMap Nominatim，失败时降级为坐标字符串。
 * 如用户在设置里关闭了 enableGeocode，则直接返回 null。
 */
export async function reverseGeocode(
  lat: number,
  lon: number,
  enabled: boolean,
): Promise<string | null> {
  if (!enabled) return null;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&accept-language=zh-CN&zoom=17`,
      {
        headers: {
          'User-Agent': 'CoupleLocationApp/1.0 (location sharing for couples)',
          'Accept-Language': 'zh-CN',
        },
        signal: controller.signal,
      },
    );
    clearTimeout(timeout);
    if (!res.ok) return fallback(lat, lon);
    const json: any = await res.json();
    const a = json.address ?? {};
    const name =
      a.road || a.pedestrian || a.footway || a.suburb || a.city_district ||
      a.neighbourhood || a.village || a.town || a.city || a.county ||
      (typeof json.display_name === 'string'
        ? json.display_name.split(',').slice(0, 2).join('').trim()
        : '');
    return name || fallback(lat, lon);
  } catch {
    return fallback(lat, lon);
  }
}

function fallback(lat: number, lon: number): string {
  return `${lat.toFixed(4)}°N, ${lon.toFixed(4)}°E`;
}
