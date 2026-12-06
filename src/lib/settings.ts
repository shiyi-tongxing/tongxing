import AsyncStorage from '@react-native-async-storage/async-storage';
import { NativeModules } from 'react-native';
import { SETTINGS_KEY } from './config';
import { DEFAULT_SETTINGS, type DisplaySettings } from './types';

/** 读取展示设置（带默认值） */
export async function loadSettings(): Promise<DisplaySettings> {
  try {
    const raw = await AsyncStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/** 保存设置，并触发原生层刷新小组件/通知 */
export async function saveSettings(settings: DisplaySettings): Promise<void> {
  await AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  const bridge = getWidgetBridge();
  if (bridge?.refreshWidgets) {
    try { await bridge.refreshWidgets(); } catch {}
  }
  // v96：设置变更后同步备份到云端（fire-and-forget，绝不阻塞 UI）。
  // 动态 import 避免 cloudBackup 与 settings 循环依赖。
  void import('./cloudBackup').then((m) => m.backupToCloud()).catch(() => {});
}

/** 更新部分设置 */
export async function patchSettings(patch: Partial<DisplaySettings>): Promise<DisplaySettings> {
  const current = await loadSettings();
  const next = { ...current, ...patch };
  await saveSettings(next);
  return next;
}

/** 原生桥接模块（iOS/Android 小组件）由各平台注入，未接入时返回 null */
export function getWidgetBridge(): any | null {
  try {
    return (NativeModules as any).WidgetBridge ?? null;
  } catch {
    return null;
  }
}
