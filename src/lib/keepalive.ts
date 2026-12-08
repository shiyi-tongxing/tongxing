/**
 * 保活增强（Android）。
 * 说明：Android/iOS 都不允许普通 APP 被「强制停止」后继续运行——这是系统铁律，
 * 任何不 root / 不系统签名的 APP 都做不到。本模块提供系统允许范围内最强的手段：
 * - 忽略电池优化（Doze 白名单）
 * - 无障碍服务（提升进程优先级）
 */
import { NativeModules, Platform } from 'react-native';
import * as Location from 'expo-location';
import { requestNotificationPermission } from './notifications';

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

/** 各项权限状态快照 */
export interface PermissionStatus {
  fgLocation: boolean;
  bgLocation: boolean;
  notification: boolean;
  battery: boolean;
  accessibility: boolean;
}

/** 读取所有权限当前状态（用于体检） */
export async function auditPermissions(): Promise<PermissionStatus> {
  let fgLocation = false;
  let bgLocation = false;
  let notification = false;
  let battery = false;
  let accessibility = false;
  try {
    const fg = await Location.getForegroundPermissionsAsync();
    fgLocation = fg.status === 'granted';
  } catch {}
  try {
    const bg = await Location.getBackgroundPermissionsAsync();
    bgLocation = bg.status === 'granted';
  } catch {}
  try {
    const { getPermissionsAsync } = await import('expo-notifications');
    notification = (await getPermissionsAsync()).status === 'granted';
  } catch {}
  if (isKeepAliveNative()) {
    battery = await isIgnoringBattery();
    accessibility = await isAccessibilityOn();
  }
  return { fgLocation, bgLocation, notification, battery, accessibility };
}

/**
 * 一键申请「所有系统允许 APP 主动申请」的权限：
 * 定位（前台→后台）+ 通知 + 忽略电池优化（系统弹窗，点允许即可，无需进设置翻找）。
 * 无障碍服务系统禁止 APP 自行开启，只能跳设置页手动打开（单独一步）。
 * 返回申请后的最新状态快照。
 */
export async function requestAllPermissions(): Promise<PermissionStatus> {
  // 1) 前台定位
  try {
    const fg = await Location.requestForegroundPermissionsAsync();
    if (fg.status !== 'granted') {
      return await auditPermissions();
    }
  } catch {}

  // 2) 后台定位（Android 11+：部分机型会弹窗，部分会跳系统设置页由用户选「始终允许」）
  try {
    await Location.requestBackgroundPermissionsAsync();
  } catch {}

  // 3) 通知权限（Android 13+ / iOS 弹窗）
  try {
    await requestNotificationPermission();
  } catch {}

  // 4) 忽略电池优化：拉起系统弹窗，用户点「允许」即可，不用进设置一层层找
  if (isKeepAliveNative()) {
    const already = await isIgnoringBattery();
    if (!already) requestIgnoreBattery();
  }

  // 稍等系统弹窗/回调落地，再读状态
  await new Promise((r) => setTimeout(r, 700));
  return await auditPermissions();
}

/** 无障碍服务是否需要用户手动开启（Android） */
export async function needsAccessibilitySetup(): Promise<boolean> {
  return isKeepAliveNative() && !(await isAccessibilityOn());
}
