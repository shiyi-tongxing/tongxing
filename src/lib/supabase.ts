import 'react-native-url-polyfill/auto';
import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, type RealtimePostgresChangesPayload } from '@supabase/supabase-js';
import type { LocationRow, LocationSample, Profile, StayRow } from './types';
import { mapPairError } from './types';

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  console.warn(
    '[同行] 未检测到 Supabase 环境变量。请复制 .env.example 为 .env 并填入 URL 与 anon key。',
  );
}

/**
 * 登录态持久化。
 * 背景：iOS 侧载 App 重装 / 重新签名后，Keychain(SecureStore) 可能整段失效，
 * 导致会话丢失 → 重新匿名登录 → user_id 变化 → 配对关系错乱（苹果看不到安卓）。
 * 方案：双写 Keychain + AsyncStorage；读取时 Keychain 为空则回退 AsyncStorage。
 * AsyncStorage 在覆盖安装（相同 bundle id）时数据保留，能保证账号 ID 稳定。
 */
const AUTH_KEY_PREFIX = 'sb-auth-';
const secureStorage = {
  getItem: async (key: string): Promise<string | null> => {
    try {
      const secure = await SecureStore.getItemAsync(key);
      if (secure) return secure;
    } catch {}
    try {
      return await AsyncStorage.getItem(AUTH_KEY_PREFIX + key);
    } catch {}
    return null;
  },
  setItem: async (key: string, value: string): Promise<void> => {
    await Promise.allSettled([
      SecureStore.setItemAsync(key, value),
      AsyncStorage.setItem(AUTH_KEY_PREFIX + key, value),
    ]);
  },
  removeItem: async (key: string): Promise<void> => {
    await Promise.allSettled([
      SecureStore.deleteItemAsync(key),
      AsyncStorage.removeItem(AUTH_KEY_PREFIX + key),
    ]);
  },
};

export const supabase = createClient(
  SUPABASE_URL ?? 'https://placeholder.supabase.co',
  SUPABASE_ANON_KEY ?? 'placeholder-key',
  {
    auth: {
      storage: secureStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
    realtime: {
      params: { eventsPerSecond: 20 },
    },
  },
);

/** ---------- 认证（匿名登录，无需手机号） ---------- */

export async function ensureSignedIn(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  if (data.session?.user) return data.session.user.id;

  const { data: signIn, error } = await supabase.auth.signInAnonymously();
  if (error) throw new Error('登录失败：' + error.message);
  if (!signIn.session?.user) throw new Error('登录失败：未获取到用户信息');
  return signIn.session.user.id;
}

export async function getMyUserId(): Promise<string | null> {
  const { data } = await supabase.auth.getUser();
  return data.user?.id ?? null;
}

/** ---------- 用户资料 ---------- */

export async function getMyProfile(): Promise<Profile | null> {
  const id = await getMyUserId();
  if (!id) return null;
  // trigger 创建 profile 可能有极短延迟，重试 3 次
  for (let i = 0; i < 3; i++) {
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (data) return data as Profile;
    if (error) throw error;
    await new Promise((r) => setTimeout(r, 300));
  }
  return null;
}

export async function updateMyProfile(patch: Partial<Pick<Profile, 'display_name' | 'avatar_emoji'>>) {
  const id = await ensureSignedIn();
  const { data, error } = await supabase
    .from('profiles')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data as Profile;
}

export async function getPartnerProfile(partnerId: string): Promise<Profile | null> {
  const { data } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', partnerId)
    .maybeSingle();
  return data as Profile | null;
}

/** ---------- 配对 ---------- */

export async function pairWithCode(code: string): Promise<string> {
  const { data, error } = await supabase.rpc('pair_with_code', { code: code.trim().toUpperCase() });
  if (error) throw new Error(mapPairError(error.message));
  const partnerId = (data as { partner_id?: string } | null)?.partner_id;
  if (!partnerId) throw new Error('配对失败：未返回伴侣信息');
  return partnerId;
}

export async function unpair(): Promise<void> {
  const { error } = await supabase.rpc('unpair');
  if (error) throw error;
}

/** ---------- 位置上报与读取 ---------- */

export async function publishLocation(sample: LocationSample): Promise<void> {
  const userId = await getMyUserId();
  if (!userId) return;
  const { error } = await supabase.from('locations').insert({
    user_id: userId,
    latitude: sample.latitude,
    longitude: sample.longitude,
    accuracy: sample.accuracy,
    altitude: sample.altitude,
    speed: sample.speed,
    battery_level: sample.batteryLevel,
    recorded_at: new Date(sample.recordedAt).toISOString(),
  });
  if (error) console.warn('[同行] 位置上报失败:', error.message);
}

export async function getLatestLocation(userId: string): Promise<LocationRow | null> {
  const { data } = await supabase
    .from('locations')
    .select('*')
    .eq('user_id', userId)
    .order('recorded_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  return data as LocationRow | null;
}

/** ---------- 停留记录 ---------- */

export async function getCurrentStay(userId: string): Promise<StayRow | null> {
  const { data } = await supabase
    .from('stays')
    .select('*')
    .eq('user_id', userId)
    .eq('is_current', true)
    .order('started_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  return data as StayRow | null;
}

export async function getRecentStays(userId: string, limit = 20): Promise<StayRow[]> {
  const { data } = await supabase
    .from('stays')
    .select('*')
    .eq('user_id', userId)
    .order('started_at', { ascending: false })
    .limit(limit);
  return (data ?? []) as StayRow[];
}

/** 新建或更新当前停留记录 */
export async function upsertCurrentStay(stay: {
  latitude: number;
  longitude: number;
  placeName: string | null;
  startedAt: number;
  durationSeconds: number;
}): Promise<number | null> {
  const userId = await getMyUserId();
  if (!userId) return null;

  // 先关掉旧的 is_current
  await supabase
    .from('stays')
    .update({ is_current: false, ended_at: new Date().toISOString() })
    .eq('user_id', userId)
    .eq('is_current', true);

  const { data, error } = await supabase
    .from('stays')
    .insert({
      user_id: userId,
      latitude: stay.latitude,
      longitude: stay.longitude,
      place_name: stay.placeName,
      started_at: new Date(stay.startedAt).toISOString(),
      duration_seconds: stay.durationSeconds,
      is_current: true,
    })
    .select('id')
    .single();

  if (error) {
    console.warn('[同行] 停留记录写入失败:', error.message);
    return null;
  }
  return data.id as number;
}

/** 增量更新当前停留的时长（实时显示"已停留 X 分钟"） */
export async function updateStayDuration(stayId: number, seconds: number): Promise<void> {
  await supabase
    .from('stays')
    .update({ duration_seconds: Math.floor(seconds) })
    .eq('id', stayId);
}

export async function finishStay(stayId: number): Promise<void> {
  await supabase
    .from('stays')
    .update({
      is_current: false,
      ended_at: new Date().toISOString(),
    })
    .eq('id', stayId);
}

/** 删除未达到最短停留时间的临时记录（只是路过，不算停留） */
export async function deleteStay(stayId: number): Promise<void> {
  await supabase.from('stays').delete().eq('id', stayId);
}

/** ---------- 实时订阅 ---------- */

export interface PartnerEvents {
  onLocation?: (row: LocationRow) => void;
  onStay?: (row: StayRow) => void;
  onProfile?: (row: Profile) => void;
}

/** 订阅伴侣的位置/停留/资料变化，返回取消订阅函数 */
export function subscribePartner(partnerId: string, events: PartnerEvents): () => void {
  const channel = supabase.channel(`partner-${partnerId}`);

  if (events.onLocation) {
    channel.on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'locations', filter: `user_id=eq.${partnerId}` },
      (payload: RealtimePostgresChangesPayload<Record<string, unknown>>) => {
        const row = (payload.new ?? payload.old) as LocationRow;
        if (row?.latitude != null) events.onLocation?.(row);
      },
    );
  }

  if (events.onStay) {
    channel.on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'stays', filter: `user_id=eq.${partnerId}` },
      (payload: RealtimePostgresChangesPayload<Record<string, unknown>>) => {
        const row = (payload.new ?? payload.old) as StayRow;
        if (row?.id != null) events.onStay?.(row);
      },
    );
  }

  if (events.onProfile) {
    channel.on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'profiles', filter: `id=eq.${partnerId}` },
      (payload: RealtimePostgresChangesPayload<Record<string, unknown>>) => {
        events.onProfile?.(payload.new as Profile);
      },
    );
  }

  channel.subscribe();
  return () => {
    supabase.removeChannel(channel).catch(() => {});
  };
}
