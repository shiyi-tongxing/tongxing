/**
 * APP 使用统计（情侣互相查看对方常用 APP）。
 *
 * 数据源：安卓原生 AppUsage 模块（UsageStatsManager）。
 * 上报：写入 app_usage 表，每次先删自己的旧记录再写最新一份。
 * 读取：读取伴侣的记录（RLS 允许读自己+伴侣）。
 * iOS：无原生数据源，只负责展示对方（安卓）上报的数据。
 */
import { NativeModules, Platform } from 'react-native';
import { supabase, getMyUserId } from './supabase';

export interface AppUsageItem {
  packageName: string;
  label: string;
  totalMinutes: number;
  launchCount: number;
  lastUsed: number;
}

export interface AppUsageRow {
  id: number;
  user_id: string;
  package_name: string;
  label: string;
  total_minutes: number;
  launch_count: number;
  last_used: string | null;
  recorded_at: string;
}

const Native = (NativeModules as any)?.AppUsage as
  | {
      hasPermission(): Promise<boolean>;
      openUsageAccessSettings(): void;
      getUsageStats(days: number, topN: number): Promise<AppUsageItem[]>;
    }
  | undefined;

export function isAppUsageSupported(): boolean {
  return Platform.OS === 'android' && !!Native;
}

export async function hasUsagePermission(): Promise<boolean> {
  if (!Native) return false;
  try {
    return await Native.hasPermission();
  } catch {
    return false;
  }
}

export function openUsageAccessSettings(): void {
  try {
    Native?.openUsageAccessSettings();
  } catch {}
}

/** 从原生读取本机最近 days 天的 APP 使用统计 */
export async function readLocalAppUsage(days = 7, topN = 10): Promise<AppUsageItem[]> {
  if (!Native) return [];
  try {
    const list = await Native.getUsageStats(days, topN);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** 上报本机统计到数据库（先删自己的旧记录，再插入最新一份） */
export async function publishAppUsage(items: AppUsageItem[]): Promise<{ ok: boolean; error?: string }> {
  const uid = await getMyUserId();
  if (!uid) return { ok: false, error: '未登录' };
  // 先删自己的旧记录
  const { error: delErr } = await supabase.from('app_usage').delete().eq('user_id', uid);
  if (delErr) return { ok: false, error: delErr.message };
  if (!items.length) return { ok: true };
  const rows = items.map((it) => ({
    user_id: uid,
    package_name: it.packageName,
    label: it.label,
    total_minutes: it.totalMinutes,
    launch_count: it.launchCount,
    last_used: it.lastUsed ? new Date(it.lastUsed).toISOString() : null,
  }));
  const { error } = await supabase.from('app_usage').insert(rows);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

/** 读取伴侣的 APP 使用统计 */
export async function getPartnerAppUsage(partnerId: string): Promise<AppUsageRow[]> {
  if (!partnerId) return [];
  const { data, error } = await supabase
    .from('app_usage')
    .select('*')
    .eq('user_id', partnerId)
    .order('total_minutes', { ascending: false });
  if (error) return [];
  return (data ?? []) as AppUsageRow[];
}

/** 格式化时长 */
export function formatUsage(minutes: number): string {
  if (minutes <= 0) return '—';
  if (minutes < 60) return `${minutes} 分钟`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m > 0 ? `${h} 小时 ${m} 分` : `${h} 小时`;
}
