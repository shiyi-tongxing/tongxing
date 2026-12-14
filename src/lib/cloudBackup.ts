import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase, getMyUserId } from './supabase';
import { SETTINGS_KEY } from './config';
import { collectDeviceReport, type DeviceReport } from './device';
import { APP_VERSION_LABEL } from './appVersion';

/**
 * 云端数据备份 / 恢复（v96）。
 *
 * 背景：iOS 侧载卸载重装、安卓覆盖安装 Keychain 轮换时，AsyncStorage 本地数据
 * 会丢——昵称头像、各种开关、心情、常用地点全没了。这些数据原本只在本地。
 *
 * 方案：把这些本地数据打包成一份 JSON 快照存到服务端 user_app_data 表
 * （按 user_id 隔离，RLS 保护）。登录后自动把云端快照拉回本地，实现
 * 「重装 / 换机后登录即恢复」。
 *
 * 注意：只备份「本地专有」数据。配对关系、位置、见面记录等本来就在云端，
 * 不需要也不应该在这里重复。
 */

const MOOD_KEY = 'couplelocation.my_mood';
const MOOD_AT_KEY = 'couplelocation.my_mood_at';
const GEOFENCE_KEY = 'couplelocation.geofences';
const HOME_WHISPER_KEY = 'couplelocation.home_whisper';
const LAST_RESTORE_KEY = 'tongxing.cloud.restore.v1';

interface BackupSnapshot {
  settings: unknown;
  mood: { mood: string; setAt: number } | null;
  geofences: unknown;
  homeWhisper: string | null;
  device: DeviceReport | null;
  updatedAt: number;
}

async function readJson(key: string): Promise<unknown | null> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** 收集当前所有本地数据，打包成快照 */
async function collectSnapshot(): Promise<BackupSnapshot> {
  const [settings, mood, moodAt, geofences, homeWhisper] = await Promise.all([
    readJson(SETTINGS_KEY),
    AsyncStorage.getItem(MOOD_KEY).catch(() => null),
    AsyncStorage.getItem(MOOD_AT_KEY).catch(() => null),
    readJson(GEOFENCE_KEY),
    AsyncStorage.getItem(HOME_WHISPER_KEY).catch(() => null),
  ]);
  const moodObj =
    mood && moodAt
      ? { mood, setAt: Number(moodAt) || 0 }
      : null;
  return {
    settings,
    mood: moodObj,
    geofences: geofences ?? [],
    homeWhisper,
    device: collectDeviceReport(APP_VERSION_LABEL),
    updatedAt: Date.now(),
  };
}

/** 把本地数据快照上传到云端（fire-and-forget，绝不阻塞 UI） */
export async function backupToCloud(): Promise<boolean> {
  try {
    const userId = await getMyUserId();
    if (!userId) return false;
    const snap = await collectSnapshot();
    // v106：把设备机型信息一并上报，保留原有 homeWhisper 键不覆盖。
    // 采用先读后并策略：避免本次上报抹掉后台已有的其它 extra 字段。
    let extra: Record<string, unknown> = { homeWhisper: snap.homeWhisper };
    try {
      const { data: existing } = await supabase
        .from('user_app_data')
        .select('extra')
        .eq('user_id', userId)
        .maybeSingle();
      if (existing?.extra && typeof existing.extra === 'object') {
        extra = { ...(existing.extra as Record<string, unknown>), ...extra };
      }
    } catch {}
    if (snap.device) extra.device = snap.device;
    const { error } = await supabase.from('user_app_data').upsert(
      {
        user_id: userId,
        settings: snap.settings ?? {},
        mood: snap.mood,
        geofences: snap.geofences ?? [],
        extra,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' },
    );
    if (error) {
      console.warn('[同行] 云端备份失败:', error.message);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * v106：仅上报本机设备机型到后台（fire-and-forget）。
 * 只改 extra.device，不触碰 settings/mood/geofences，避免覆盖云端较新数据。
 * App 启动与切前台各调一次，确保服务端始终能看到对方最新机型。
 */
export async function reportDeviceInfo(): Promise<boolean> {
  try {
    const userId = await getMyUserId();
    if (!userId) return false;
    const device = collectDeviceReport(APP_VERSION_LABEL);
    let extra: Record<string, unknown> = {};
    const { data: existing } = await supabase
      .from('user_app_data')
      .select('extra')
      .eq('user_id', userId)
      .maybeSingle();
    if (existing?.extra && typeof existing.extra === 'object') {
      extra = { ...(existing.extra as Record<string, unknown>) };
    }
    // 机型没变化就跳过写入，减少无谓请求
    const prev = extra.device as DeviceReport | undefined;
    if (prev && prev.brand === device.brand && prev.model === device.model
        && prev.osVersion === device.osVersion && prev.appVersion === device.appVersion) {
      return true;
    }
    extra.device = device;
    const { error } = await supabase.from('user_app_data').upsert(
      { user_id: userId, extra, updated_at: new Date().toISOString() },
      { onConflict: 'user_id' },
    );
    if (error) {
      console.warn('[同行] 机型上报失败:', error.message);
      return false;
    }
    console.log('[同行] 机型已上报:', device.brand, device.model, device.family);
    return true;
  } catch {
    return false;
  }
}

/**
 * 从云端恢复数据到本地。
 * @param force 为 true 时忽略「当日已恢复」标记，强制拉取（用于设置页手动恢复）
 * @returns 是否实际写入了本地数据
 */
export async function restoreFromCloud(force = false): Promise<boolean> {
  try {
    const userId = await getMyUserId();
    if (!userId) return false;
    // 每个账号每天自动恢复一次即可，避免频繁覆盖本地刚改的数据
    if (!force) {
      const last = await AsyncStorage.getItem(LAST_RESTORE_KEY).catch(() => null);
      if (last && Date.now() - Number(last) < 24 * 3600_000) return false;
    }
    const { data, error } = await supabase
      .from('user_app_data')
      .select('settings,mood,geofences,extra,updated_at')
      .eq('user_id', userId)
      .maybeSingle();
    if (error || !data) return false;

    const writes: Promise<unknown>[] = [];
    if (data.settings && typeof data.settings === 'object' && Object.keys(data.settings).length) {
      writes.push(AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify(data.settings)));
    }
    const mood = data.mood as { mood?: string; setAt?: number } | null;
    if (mood && typeof mood.mood === 'string') {
      writes.push(AsyncStorage.setItem(MOOD_KEY, mood.mood));
      writes.push(AsyncStorage.setItem(MOOD_AT_KEY, String(mood.setAt ?? Date.now())));
    }
    if (Array.isArray(data.geofences)) {
      writes.push(AsyncStorage.setItem(GEOFENCE_KEY, JSON.stringify(data.geofences)));
    }
    const extra = data.extra as { homeWhisper?: string | null } | null;
    if (extra && typeof extra.homeWhisper === 'string') {
      writes.push(AsyncStorage.setItem(HOME_WHISPER_KEY, extra.homeWhisper));
    }
    await Promise.all(writes);
    await AsyncStorage.setItem(LAST_RESTORE_KEY, String(Date.now())).catch(() => {});
    console.log('[同行] 云端数据已恢复到本机');
    return writes.length > 0;
  } catch {
    return false;
  }
}
