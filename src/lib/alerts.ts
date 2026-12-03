import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { haversineDistance } from './geo';
import { loadSettings } from './settings';
import { loadGeofences } from './geofence';
import type { PartnerSnapshot } from './types';
import { NOTIFICATIONS_DISABLED } from './notifications';

/** 各类提醒的最小间隔，避免每次刷新（15 秒）都重复弹 */
const COOLDOWN_MS: Record<string, number> = {
  stale: 30 * 60_000,      // 失联：30 分钟内最多提醒一次
  lowbattery: 30 * 60_000, // 低电量：30 分钟内最多提醒一次
  sos: 5 * 60_000,         // 求助：5 分钟内最多提醒一次
};
const ALERT_KEY_PREFIX = 'couplelocation.alert.';

/** 去重的「上次提醒时间」 */
async function lastAlertAt(kind: string): Promise<number> {
  const v = await AsyncStorage.getItem(ALERT_KEY_PREFIX + kind);
  return v ? Number(v) || 0 : 0;
}
async function markAlert(kind: string): Promise<void> {
  await AsyncStorage.setItem(ALERT_KEY_PREFIX + kind, String(Date.now()));
}

/** 发一条即时本地通知 */
async function fireNotification(id: string, title: string, body: string): Promise<void> {
  try {
    await Notifications.scheduleNotificationAsync({
      identifier: id,
      content: { title, body, sound: false, data: { type: 'alert' } },
      trigger: null,
    });
  } catch (e) {
    console.warn('[同行] 提醒通知发送失败:', e);
  }
}

async function canFire(kind: string): Promise<boolean> {
  const last = await lastAlertAt(kind);
  return Date.now() - last >= (COOLDOWN_MS[kind] ?? 60 * 60_000);
}

/**
 * 统一检测所有提醒：失联 / 低电量 / SOS 求助 / 到家离开围栏。
 * 由位置刷新路径调用，内部自行读取开关与去重，Safe to call frequently.
 */
export async function checkAllAlerts(snapshot: PartnerSnapshot | null): Promise<void> {
  // v73：用户要求删除全部通知（失联/低电量/SOS/围栏提醒一律不发）
  if (NOTIFICATIONS_DISABLED) return;
  if (!snapshot) return;
  try {
    const settings = await loadSettings();
    const name = snapshot.name || 'TA';

    // —— 失联提醒：位置超过阈值没更新 ——
    if (settings.alertOnStale) {
      const staleMs = (settings.staleMinutes || 30) * 60_000;
      if (Date.now() - snapshot.updatedAt > staleMs && (await canFire('stale'))) {
        await markAlert('stale');
        await fireNotification(
          'alert-stale',
          `⚠️ ${name}的位置很久没更新了`,
          `已经超过 ${settings.staleMinutes} 分钟没收到 ${name} 的位置，TA 可能关闭了共享或手机没电了。`,
        );
      }
    }

    // —— 低电量提醒 ——
    if (settings.alertOnLowBattery && snapshot.batteryLevel != null) {
      if (
        snapshot.batteryLevel <= (settings.lowBatteryPercent || 20) &&
        (await canFire('lowbattery'))
      ) {
        await markAlert('lowbattery');
        await fireNotification(
          'alert-lowbattery',
          `🔋 ${name}手机快没电了`,
          `${name}当前电量只剩 ${snapshot.batteryLevel}%，快没电可能导致定位停止。`,
        );
      }
    }

    // —— SOS 求助心情（最高优先级，不受开关限制）——
    if (snapshot.mood === 'sos' && (await canFire('sos'))) {
      await markAlert('sos');
      await fireNotification(
        'alert-sos',
        `🆘 ${name}发来求助`,
        `${name}刚刚标记了「需要帮助」，快看看 TA 的情况！`,
      );
    }

    // —— 到家 / 离开围栏 ——
    if (settings.alertOnGeofence) {
      await checkGeofences(snapshot, name);
    }
  } catch (e) {
    console.warn('[同行] 提醒检测失败:', e);
  }
}

/** 围栏状态的持久化 key（记录每个围栏当前是否「在内」） */
const GEOFENCE_STATE_KEY = 'couplelocation.geofence.state';

async function loadGeofenceState(): Promise<Record<string, boolean>> {
  try {
    const raw = await AsyncStorage.getItem(GEOFENCE_STATE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

async function checkGeofences(snapshot: PartnerSnapshot, name: string): Promise<void> {
  const fences = await loadGeofences();
  if (!fences.length) return;
  const state = await loadGeofenceState();
  let changed = false;

  for (const fence of fences) {
    const dist = haversineDistance(
      snapshot.latitude, snapshot.longitude,
      fence.latitude, fence.longitude,
    );
    const inside = dist <= fence.radius;
    const wasInside = state[fence.id] ?? false;
    const kind = `geo-${fence.id}`;

    // 状态发生切换，且在冷却窗口外，才提醒
    if (inside !== wasInside && (await canFire(kind))) {
      state[fence.id] = inside;
      changed = true;
      await markAlert(kind);
      await fireNotification(
        `alert-geo-${fence.id}`,
        `${fence.emoji} ${name}${inside ? '到达' : '离开'}了${fence.name}`,
        inside
          ? `${name}刚刚进入了「${fence.name}」附近。`
          : `${name}刚刚离开了「${fence.name}」。`,
      );
    } else if (inside !== wasInside) {
      // 状态变了但在冷却窗口内，仍更新记录，避免错过下一次真实切换
      state[fence.id] = inside;
      changed = true;
    }
  }
  if (changed) await AsyncStorage.setItem(GEOFENCE_STATE_KEY, JSON.stringify(state));
}
