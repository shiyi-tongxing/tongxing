import { NativeModules, Platform } from 'react-native';
import { WIDGET_SNAPSHOT_KEY } from './config';
import { getWidgetBridge } from './settings';
import { formatDuration } from './geo';
import type { PartnerSnapshot } from './types';

/**
 * 与原生小组件通信的统一入口。
 * 原生模块 WidgetBridge（iOS Swift / Android Kotlin）需按 README「原生小组件接入」章节接入，
 * 未接入时所有调用静默降级，不影响 APP 主功能。
 */

/** 把伴侣最新快照写入 App Group / SharedPreferences，并刷新小组件 */
export async function publishSnapshotToWidgets(snapshot: PartnerSnapshot): Promise<void> {
  const bridge = getWidgetBridge();
  if (!bridge) return;

  const payload = {
    ...snapshot,
    placeText: snapshot.placeName ?? '位置未知',
    stayText: snapshot.staySeconds >= 60 ? formatDuration(snapshot.staySeconds) : '刚刚到达',
    timeText: new Date(snapshot.updatedAt).toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
    }),
    updatedAt: snapshot.updatedAt,
  };

  try {
    if (Platform.OS === 'ios') {
      await bridge.writeSnapshot?.(JSON.stringify(payload));
    } else {
      await bridge.writeSnapshot?.(JSON.stringify(payload));
    }
    await bridge.refreshWidgets?.();
  } catch (e) {
    console.warn('[同行] 小组件刷新失败:', e);
  }
}

/** 读取共享存储里的快照（用于原生小组件调试） */
export async function readSnapshotFromWidgets(): Promise<PartnerSnapshot | null> {
  const bridge = getWidgetBridge();
  if (!bridge?.readSnapshot) return null;
  try {
    const raw = await bridge.readSnapshot();
    return raw ? (JSON.parse(raw) as PartnerSnapshot) : null;
  } catch {
    return null;
  }
}

/** 通知开关变化时，让原生层撤销/恢复常驻通知 */
export async function syncNativeNotification(enabled: boolean, snapshot: PartnerSnapshot | null) {
  const bridge = getWidgetBridge();
  if (!bridge) return;
  try {
    if (!enabled || !snapshot) {
      await bridge.clearNotification?.();
    } else {
      await bridge.updateNotification?.(JSON.stringify(snapshot));
    }
  } catch {}
}

/** 清空所有共享数据（解绑时调用） */
export async function clearWidgetData(): Promise<void> {
  const bridge = getWidgetBridge();
  if (!bridge) return;
  try {
    await bridge.clearSnapshot?.(WIDGET_SNAPSHOT_KEY);
    await bridge.clearNotification?.();
    await bridge.refreshWidgets?.();
  } catch {}
}

/** 当前是否已接入原生小组件模块 */
export function isNativeWidgetAvailable(): boolean {
  return !!getWidgetBridge();
}

// 保留 NativeModules 引用以防 tree-shaking 移除原生模块注册
void NativeModules;
