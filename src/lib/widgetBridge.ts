import { NativeModules, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { WIDGET_SNAPSHOT_KEY } from './config';
import { getWidgetBridge } from './settings';
import { formatDuration } from './geo';
import type { PartnerSnapshot } from './types';

/** 主页速览的对方悄悄话（homeWhisper 写入），桌面小组件也显示它 */
const HOME_WHISPER_KEY = 'tongxing.home-whisper.v1';
async function getWhisperForWidget(): Promise<string> {
  try {
    const raw = await AsyncStorage.getItem(HOME_WHISPER_KEY);
    if (!raw) return '';
    const rec = JSON.parse(raw) as { text?: string };
    return String(rec?.text || '').trim();
  } catch { return ''; }
}

/**
 * 与原生小组件通信的统一入口。
 * 原生模块 WidgetBridge（iOS Swift / Android Kotlin）需按 README「原生小组件接入」章节接入，
 * 未接入时所有调用静默降级，不影响 APP 主功能。
 */

/** 把伴侣最新快照写入 App Group / SharedPreferences，并刷新小组件 */
export async function publishSnapshotToWidgets(snapshot: PartnerSnapshot): Promise<void> {
  const bridge = getWidgetBridge();
  if (!bridge) return;

  // v75：桌面小组件也显示对方悄悄话（与 iOS 锁屏卡片同源）
  const whisperText = await getWhisperForWidget();
  const payload = {
    ...snapshot,
    placeText: snapshot.placeName ?? '位置未知',
    stayText: snapshot.staySeconds >= 60 ? formatDuration(snapshot.staySeconds) : '刚刚到达',
    timeText: new Date(snapshot.updatedAt).toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
    }),
    whisperText,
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

/**
 * 悄悄话更新时单独刷新桌面小组件（v75）。
 * 直接从 SharedPreferences 取现有快照，补上最新 whisperText 再写回并刷新，
 * 不必等下一次定位上报。iOS 端 bridge 无实现则静默降级。
 */
export async function refreshWidgetsForWhisper(whisperText: string): Promise<void> {
  const bridge = getWidgetBridge();
  if (!bridge) return;
  try {
    const raw = await bridge.readSnapshot?.().catch(() => null);
    const base = (raw ? JSON.parse(raw) : {}) as Record<string, unknown>;
    await bridge.writeSnapshot?.(JSON.stringify({ ...base, whisperText }));
    await bridge.refreshWidgets?.();
  } catch {}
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
