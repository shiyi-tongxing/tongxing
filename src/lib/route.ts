/**
 * 路线距离工具
 * - 直线距离：见 geo.ts 的 haversineDistance
 * - 驾车/导航距离：优先用免费无需 key 的 OSRM 公共路线服务；
 *   失败时用直线距离 × 绕路系数估算降级。
 * - 一键导航：国内唤起高德地图，海外唤起 Google Maps。
 */

import { Linking } from 'react-native';
import { haversineDistance } from './geo';

export interface RouteResult {
  distanceMeters: number;
  durationSeconds: number | null;
  source: 'osrm' | 'estimate';
}

/** 粗略估算：城市道路通常比直线远 30%~40% */
export function estimateDrivingDistance(straightMeters: number): number {
  return Math.round(straightMeters * 1.35);
}

/**
 * 通过 OSRM 公共服务获取驾车距离（免费、无需 key）。
 * 国内路网数据来自 OpenStreetMap，覆盖不如高德，但作为免 key 方案足够。
 */
export async function getDrivingRoute(
  fromLat: number,
  fromLon: number,
  toLat: number,
  toLon: number,
): Promise<RouteResult | null> {
  const url =
    `https://router.project-osrm.org/route/v1/driving/` +
    `${fromLon.toFixed(6)},${fromLat.toFixed(6)};` +
    `${toLon.toFixed(6)},${toLat.toFixed(6)}?overview=false&steps=false`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const json: any = await res.json();
    const route = json?.routes?.[0];
    if (!route || typeof route.distance !== 'number') return null;
    return {
      distanceMeters: Math.round(route.distance),
      durationSeconds: typeof route.duration === 'number' ? Math.round(route.duration) : null,
      source: 'osrm',
    };
  } catch {
    return null;
  }
}

/** 拿到驾车距离：先试真实路线，失败则估算 */
export async function resolveDrivingDistance(
  fromLat: number,
  fromLon: number,
  toLat: number,
  toLon: number,
): Promise<RouteResult> {
  const straight = haversineDistance(fromLat, fromLon, toLat, toLon);
  const real = await getDrivingRoute(fromLat, fromLon, toLat, toLon);
  if (real) return real;
  return {
    distanceMeters: estimateDrivingDistance(straight),
    durationSeconds: null,
    source: 'estimate',
  };
}

/** ---------- WGS-84 → GCJ-02（高德坐标） ---------- */
const A = 6378245.0;
const EE = 0.00669342162296594323;

/** 坐标是否在中国境外（海外场景：用 OSM 瓦片 / Nominatim / Google Maps） */
export function outOfChina(lat: number, lng: number): boolean {
  return lng < 73.66 || lng > 135.05 || lat < 3.86 || lat > 53.55;
}
function transformLat(x: number, y: number): number {
  let ret = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  ret += ((20 * Math.sin(6 * x * Math.PI) + 20 * Math.sin(2 * x * Math.PI)) * 2) / 3;
  ret += ((20 * Math.sin(y * Math.PI) + 40 * Math.sin((y / 3) * Math.PI)) * 2) / 3;
  ret += ((160 * Math.sin((y / 12) * Math.PI) + 320 * Math.sin((y * Math.PI) / 30)) * 2) / 3;
  return ret;
}
function transformLng(x: number, y: number): number {
  let ret = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  ret += ((20 * Math.sin(6 * x * Math.PI) + 20 * Math.sin(2 * x * Math.PI)) * 2) / 3;
  ret += ((20 * Math.sin(x * Math.PI) + 40 * Math.sin((x / 3) * Math.PI)) * 2) / 3;
  ret += ((150 * Math.sin((x / 12) * Math.PI) + 300 * Math.sin((x / 30) * Math.PI)) * 2) / 3;
  return ret;
}
export function wgs84ToGcj02(lat: number, lng: number): [number, number] {
  if (outOfChina(lat, lng)) return [lat, lng];
  let dLat = transformLat(lng - 105.0, lat - 35.0);
  let dLng = transformLng(lng - 105.0, lat - 35.0);
  const radLat = (lat / 180.0) * Math.PI;
  let magic = Math.sin(radLat);
  magic = 1 - EE * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180.0) / (((A * (1 - EE)) / (magic * sqrtMagic)) * Math.PI);
  dLng = (dLng * 180.0) / ((A / sqrtMagic) * Math.cos(radLat) * Math.PI);
  return [lat + dLat, lng + dLng];
}

/** 一键唤起高德地图导航到对方位置（GCJ-02），未安装高德时打开网页版 */
export async function openAmapNavigation(toLat: number, toLon: number, name = 'TA 的位置') {
  const [glat, glng] = wgs84ToGcj02(toLat, toLon);
  const web = `https://uri.amap.com/navigation?to=${glng},${glat},${encodeURIComponent(name)}&mode=car&src=tongxing&coordinate=gaode&callnative=1`;
  try {
    await Linking.openURL(web);
  } catch {
    await Linking.openURL(`https://uri.amap.com/navigation?to=${glng},${glat}`);
  }
}

/** 一键唤起 Google Maps 导航到对方位置（WGS-84，海外通用） */
export async function openGoogleMapsNavigation(toLat: number, toLon: number, name = 'TA 的位置') {
  // Google Maps 全球通用，用 WGS-84 原始坐标即可
  const url = `https://www.google.com/maps/dir/?api=1&destination=${toLat},${toLon}&destination_place_id=&travelmode=driving&destination_name=${encodeURIComponent(name)}`;
  try {
    await Linking.openURL(url);
  } catch {
    // 兜底：更简单的 universal link
    await Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${toLat},${toLon}`);
  }
}

/** 统一导航入口：国内用高德，海外用 Google Maps */
export async function openNavigation(toLat: number, toLon: number, name = 'TA 的位置') {
  if (outOfChina(toLat, toLon)) {
    return openGoogleMapsNavigation(toLat, toLon, name);
  }
  return openAmapNavigation(toLat, toLon, name);
}
