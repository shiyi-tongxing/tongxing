import { NativeModules, Platform } from 'react-native';
import { MOOD_META, type PartnerSnapshot, type DisplaySettings } from './types';

/**
 * iOS 灵动岛（Live Activity）桥接。
 * 原生模块未接入 / 安卓平台时全部静默降级，不影响主功能。
 */

interface LiveActivityNative {
  areActivitiesEnabled(): Promise<boolean>;
  isActive(): Promise<boolean>;
  startOrUpdate(payload: string): Promise<boolean>;
  end(): Promise<boolean>;
}

function getBridge(): LiveActivityNative | null {
  if (Platform.OS !== 'ios') return null;
  return (NativeModules as any).LiveActivityBridge ?? null;
}

/** 当前设备/构建是否支持灵动岛 */
export function isLiveActivityAvailable(): boolean {
  return !!getBridge();
}

/** 系统是否允许实时活动（用户可能在系统设置里关闭） */
export async function areActivitiesEnabled(): Promise<boolean> {
  const b = getBridge();
  if (!b) return false;
  try { return await b.areActivitiesEnabled(); } catch { return false; }
}

/** 把伴侣快照组织成灵动岛要展示的文案 */
function buildPayload(snap: PartnerSnapshot): Record<string, any> {
  const mood = snap.mood && snap.mood !== 'none' ? snap.mood : null;
  const moodMeta = mood ? MOOD_META[mood] : null;

  let distanceText = '';
  if (snap.distanceMeters != null) {
    const d = snap.distanceMeters;
    distanceText = d < 1000 ? `${Math.round(d)}m` : `${(d / 1000).toFixed(1)}km`;
  }

  let stayText = '';
  if (snap.staySeconds >= 60) {
    const mins = Math.floor(snap.staySeconds / 60);
    stayText = mins >= 60 ? `停留 ${Math.floor(mins / 60)} 小时` : `停留 ${mins} 分钟`;
  }

  let batteryText = '';
  if (snap.batteryLevel != null) {
    // batteryLevel 本身就是 0-100 的整数（StatusCard / 低电量提醒都直接当百分数用），
    // 之前误乘 100 导致 22% 显示成 2200%。这里再 clamp 一次防止异常值。
    const lvl = Math.max(0, Math.min(100, Math.round(snap.batteryLevel)));
    batteryText = `电量 ${lvl}%`;
  }

  const timeText = new Date(snap.updatedAt).toLocaleTimeString('zh-CN', {
    hour: '2-digit', minute: '2-digit',
  });

  return {
    pairId: 'couple',
    partnerName: snap.name || 'TA',
    partnerEmoji: snap.avatarEmoji || '❤️',
    placeText: snap.placeName || '位置未知',
    distanceText,
    stayText,
    moodEmoji: moodMeta?.emoji ?? '',
    moodText: moodMeta?.label ?? '',
    batteryText,
    timeText,
    isLive: snap.isLive,
  };
}

/** 根据设置开关，同步灵动岛（有则更新，无则启动） */
export async function syncLiveActivityFromSnapshot(
  snap: PartnerSnapshot,
  settings: DisplaySettings,
): Promise<void> {
  const b = getBridge();
  if (!b) return;
  if (!settings.dynamicIsland) {
    // 开关关闭时，若当前有活动则结束
    try {
      if (await b.isActive()) await b.end();
    } catch {}
    return;
  }
  try {
    const payload = buildPayload(snap);
    await b.startOrUpdate(JSON.stringify(payload));
  } catch (e) {
    console.warn('[同行] 灵动岛更新失败:', e);
  }
}

/**
 * v29：主动确保灵动岛已启动。
 * 进入首页 / 切回前台 / 配对成功时调用，传入当前快照。
 * 这样即便定位更新回调暂时没触发（如后台被冻结），只要有快照就能把灵动岛拉起来。
 */
export async function ensureLiveActivity(
  snap: PartnerSnapshot | null,
  settings: DisplaySettings,
): Promise<void> {
  if (!snap) return;
  await syncLiveActivityFromSnapshot(snap, settings);
}

/** 灵动岛运行状态诊断：可用性 / 系统开关 / 是否在跑 */
export async function diagnoseLiveActivity(): Promise<{
  available: boolean;
  systemEnabled: boolean | null;
  active: boolean;
}> {
  const b = getBridge();
  if (!b) return { available: false, systemEnabled: null, active: false };
  const [systemEnabled, active] = await Promise.all([
    areActivitiesEnabled().catch(() => null),
    b.isActive().catch(() => false),
  ]);
  return { available: true, systemEnabled, active };
}

/** 设置页开关切换时主动同步：打开时按当前快照启动，关闭时结束 */
export async function syncLiveActivity(enabled: boolean): Promise<void> {
  const b = getBridge();
  if (!b) return;
  try {
    if (!enabled) {
      await b.end();
    }
    // 打开时无需立刻启动：下一次快照刷新会自动 startOrUpdate
  } catch {}
}

/** 解绑 / 退出时结束灵动岛 */
export async function endLiveActivity(): Promise<void> {
  const b = getBridge();
  if (!b) return;
  try { await b.end(); } catch {}
}
