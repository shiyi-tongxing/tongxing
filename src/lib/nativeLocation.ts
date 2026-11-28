/**
 * 原生定位桥接（绕开 GMS）。
 *
 * 国行荣耀/华为等机型没有 Google Play Services，expo-location 在 Android 上
 * 依赖 GMS 融合定位，会报 "LocationServices.API is not available (SERVICE_INVALID)"
 * 而永远取不到坐标。NativeLocation 模块直接用 Android 系统 LocationManager（GPS/网络），
 * 本文件负责把它的回调规范化成与 expo-location 兼容的结构。
 */
import { NativeModules, NativeEventEmitter, Platform } from 'react-native';

export interface NativeCoords {
  latitude: number;
  longitude: number;
  accuracy: number;
  altitude: number;
  speed: number;
  timestamp: number;
  provider: string;
}

const Native = (NativeModules as any)?.NativeLocation as
  | {
      getCurrentPosition(timeoutMs: number): Promise<NativeCoords>;
      startContinuous(minTimeMs: number, minDistanceM: number): void;
      stopContinuous(): void;
      isContinuousRunning(): Promise<boolean>;
      getProviderInfo(): Promise<string>;
      startForegroundService(minTimeMs: number, minDistanceM: number): void;
      stopForegroundService(): void;
      isForegroundServiceRunning(): Promise<boolean>;
    }
  | undefined;

export const NATIVE_LOCATION_EVENT = 'NativeLocationChanged';

/** 本机是否具备可用的原生定位模块（仅 Android 有意义） */
export function hasNativeLocation(): boolean {
  return Platform.OS === 'android' && !!Native;
}

/** 取一次位置（含缓存兜底），失败返回 null */
export async function getNativePosition(timeoutMs = 8000): Promise<NativeCoords | null> {
  if (!Native) return null;
  try {
    const c = await Native.getCurrentPosition(timeoutMs);
    if (!c || !Number.isFinite(c.latitude) || !Number.isFinite(c.longitude)) return null;
    // (0,0) 是几内亚湾，国行机上视为无效兜底坐标，直接丢弃
    if (Math.abs(c.latitude) < 0.01 && Math.abs(c.longitude) < 0.01) return null;
    return c;
  } catch {
    return null;
  }
}

/** 开始持续定位，返回订阅（需自行 remove） */
export function startNativeContinuous(
  onLocation: (coords: NativeCoords) => void,
  minTimeMs = 15000,
  minDistanceM = 10,
): { remove: () => void } | null {
  if (!Native) return null;
  try {
    const emitter = new NativeEventEmitter(Native as any);
    const sub = emitter.addListener(NATIVE_LOCATION_EVENT, (c: NativeCoords) => {
      if (!c || !Number.isFinite(c.latitude) || !Number.isFinite(c.longitude)) return;
      if (Math.abs(c.latitude) < 0.01 && Math.abs(c.longitude) < 0.01) return;
      onLocation(c);
    });
    Native.startContinuous(minTimeMs, minDistanceM);
    return sub;
  } catch {
    return null;
  }
}

export function stopNativeContinuous(): void {
  try {
    Native?.stopContinuous();
  } catch {}
}

/** 启动真·后台持续定位前台服务（常驻通知 + 系统 LocationManager，绕开 GMS） */
export function startNativeForegroundService(minTimeMs = 15000, minDistanceM = 10): boolean {
  if (!Native) return false;
  try {
    Native.startForegroundService(minTimeMs, minDistanceM);
    return true;
  } catch {
    return false;
  }
}

export function stopNativeForegroundService(): void {
  try {
    Native?.stopForegroundService();
  } catch {}
}

export async function isNativeForegroundServiceRunning(): Promise<boolean> {
  try {
    return Native ? await Native.isForegroundServiceRunning() : false;
  } catch {
    return false;
  }
}

export async function isNativeContinuousRunning(): Promise<boolean> {
  try {
    return Native ? await Native.isContinuousRunning() : false;
  } catch {
    return false;
  }
}

export async function getNativeProviderInfo(): Promise<string | null> {
  try {
    return Native ? await Native.getProviderInfo() : null;
  } catch {
    return null;
  }
}

/** 把原生坐标转成能喂给 toSample 的轻量对象 */
export function nativeCoordsToSampleCoords(c: NativeCoords) {
  return {
    latitude: c.latitude,
    longitude: c.longitude,
    accuracy: c.accuracy,
    altitude: c.altitude,
    timestamp: c.timestamp,
  };
}

// 保留引用，防止 tree-shaking 移除原生模块注册
void NativeModules;
