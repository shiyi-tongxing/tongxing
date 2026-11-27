/**
 * 保活增强（Android）。
 * 说明：Android/iOS 都不允许普通 APP 被「强制停止」后继续运行——这是系统铁律，
 * 任何不 root / 不系统签名的 APP 都做不到。本模块提供系统允许范围内最强的手段：
 * - 忽略电池优化（Doze 白名单）
 * - 无障碍服务（提升进程优先级）
 */
import { NativeModules, Platform } from 'react-native';

const Native = (NativeModules as any)?.KeepAlive as
  | {
      isIgnoringBatteryOptimizations(): Promise<boolean>;
      requestIgnoreBatteryOptimizations(): void;
      isAccessibilityEnabled(): Promise<boolean>;
      openAccessibilitySettings(): void;
      isAppProcessAlive(): Promise<boolean>;
    }
  | undefined;

export function isKeepAliveNative(): boolean {
  return Platform.OS === 'android' && !!Native;
}

export async function isIgnoringBattery(): Promise<boolean> {
  if (!Native) return false;
  try {
    return await Native.isIgnoringBatteryOptimizations();
  } catch {
    return false;
  }
}

export function requestIgnoreBattery(): void {
  try {
    Native?.requestIgnoreBatteryOptimizations();
  } catch {}
}

export async function isAccessibilityOn(): Promise<boolean> {
  if (!Native) return false;
  try {
    return await Native.isAccessibilityEnabled();
  } catch {
    return false;
  }
}

export function openAccessibilitySettings(): void {
  try {
    Native?.openAccessibilitySettings();
  } catch {}
}

export async function isProcessAlive(): Promise<boolean> {
  if (!Native) return true;
  try {
    return await Native.isAppProcessAlive();
  } catch {
    return true;
  }
}
