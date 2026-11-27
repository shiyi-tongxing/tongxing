/**
 * 纪念日 & 倒计时（云端共享 + 本地缓存）。
 *
 * 设计：
 * - 每个纪念日 { id, title, emoji, date(YYYY-MM-DD), repeatYearly }
 * - 倒计时 = 目标日期 - 今天（正数=还有N天，负数=已过N天）
 * - repeatYearly=true 时，每年重复（如生日、在一起纪念日），自动算到下一次
 * - 数据存在 Supabase couple_anniversaries 表，一对情侣共享同一行：
 *   「一个人设置，两个人一起显示」。AsyncStorage 仅作缓存 / 离线回退。
 * - 每次本地改动自动推到云端；进入页面 / 收到实时订阅时从云端拉取覆盖本地。
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getCoupleAnniversaries, saveCoupleAnniversaries, subscribeCoupleAnniversaries } from './supabase';

const KEY = 'tongxing.anniversaries.v1';
const TOGETHER_KEY = 'tongxing.togetherDate.v1';

export interface Anniversary {
  id: string;
  title: string;
  emoji: string;
  date: string; // YYYY-MM-DD
  repeatYearly: boolean;
}

export interface CountdownResult {
  days: number;      // 距目标天数：>0 还有N天，=0 就是今天，<0 已过N天
  label: string;     // '还有 12 天' / '就是今天' / '已过 30 天'
  targetDate: string; // 本次实际计算的目标日期（年度重复会是今年/明年）
}

/** 预置的纪念日模板 */
export const PRESETS: Anniversary[] = [
  { id: 'preset-together', title: '在一起纪念日', emoji: '💕', date: '', repeatYearly: true },
  { id: 'preset-her-birthday', title: 'TA 的生日', emoji: '🎂', date: '', repeatYearly: true },
  { id: 'preset-my-birthday', title: '我的生日', emoji: '🎁', date: '', repeatYearly: true },
  { id: 'preset-100day', title: '恋爱 100 天', emoji: '🌹', date: '', repeatYearly: false },
  { id: 'preset-365day', title: '恋爱一周年', emoji: '🎉', date: '', repeatYearly: false },
];

function uid(): string {
  return 'a-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
}

function todayStart(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

function parseDate(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  d.setHours(0, 0, 0, 0);
  return Number.isNaN(d.getTime()) ? null : d;
}

function fmt(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** 读取所有纪念日 */
export async function loadAnniversaries(): Promise<Anniversary[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

/** 覆盖保存所有纪念日（同时推送到云端共享） */
export async function saveAnniversaries(list: Anniversary[]): Promise<void> {
  await AsyncStorage.setItem(KEY, JSON.stringify(list));
  const together = await getTogetherDate();
  void saveCoupleAnniversaries(together, list as unknown[]);
}

export async function addAnniversary(a: Omit<Anniversary, 'id'>): Promise<Anniversary[]> {
  const list = await loadAnniversaries();
  const next = [...list, { ...a, id: uid() }];
  await saveAnniversaries(next);
  return next;
}

export async function updateAnniversary(id: string, patch: Partial<Anniversary>): Promise<Anniversary[]> {
  const list = await loadAnniversaries();
  const next = list.map((a) => (a.id === id ? { ...a, ...patch } : a));
  await saveAnniversaries(next);
  return next;
}

export async function removeAnniversary(id: string): Promise<Anniversary[]> {
  const list = await loadAnniversaries();
  const next = list.filter((a) => a.id !== id);
  await saveAnniversaries(next);
  return next;
}

/** 在一起日期 */
export async function getTogetherDate(): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(TOGETHER_KEY);
  } catch {
    return null;
  }
}

export async function setTogetherDate(date: string): Promise<void> {
  await AsyncStorage.setItem(TOGETHER_KEY, date);
  const list = await loadAnniversaries();
  void saveCoupleAnniversaries(date, list as unknown[]);
}

/** 在一起已天数 */
export function daysTogether(dateStr: string | null): number | null {
  if (!dateStr) return null;
  const start = parseDate(dateStr);
  if (!start) return null;
  const diff = Math.floor((todayStart().getTime() - start.getTime()) / 86400000);
  return diff;
}

/** 计算某个纪念日的倒计时 */
export function countdown(a: Anniversary): CountdownResult | null {
  if (!a.date) return null;
  const base = parseDate(a.date);
  if (!base) return null;
  const today = todayStart();
  let target = base;
  if (a.repeatYearly) {
    target = new Date(today.getFullYear(), base.getMonth(), base.getDate());
    target.setHours(0, 0, 0, 0);
    if (target.getTime() < today.getTime()) {
      target = new Date(today.getFullYear() + 1, base.getMonth(), base.getDate());
      target.setHours(0, 0, 0, 0);
    }
  }
  const days = Math.round((target.getTime() - today.getTime()) / 86400000);
  let label: string;
  if (days === 0) label = '就是今天 🎉';
  else if (days > 0) label = `还有 ${days} 天`;
  else label = `已过 ${-days} 天`;
  return { days, label, targetDate: fmt(target) };
}

/** 取出最近的一个倒计时（按距今天数绝对值由小到大，且未设置日期的忽略） */
export function nearestAnniversary(list: Anniversary[]): { item: Anniversary; result: CountdownResult } | null {
  const valid = list
    .map((a) => ({ item: a, result: countdown(a) }))
    .filter((x): x is { item: Anniversary; result: CountdownResult } => !!x.result);
  if (!valid.length) return null;
  valid.sort((x, y) => Math.abs(x.result.days) - Math.abs(y.result.days));
  return valid[0];
}

/** ---------- 云端共享（一人设置，两人显示） ---------- */

/**
 * 从云端拉取共享数据覆盖本地缓存。
 * 返回 { together, list } 供 UI 直接刷新；云端不可用 / 未建表时返回 null（保持本地数据）。
 */
export async function syncFromCloud(): Promise<{
  together: string | null;
  list: Anniversary[];
} | null> {
  const remote = await getCoupleAnniversaries();
  if (!remote) return null;
  const list = (remote.items ?? []) as Anniversary[];
  const together = remote.together;
  // 覆盖本地缓存，作为离线回退
  await AsyncStorage.setItem(KEY, JSON.stringify(list));
  if (together) await AsyncStorage.setItem(TOGETHER_KEY, together);
  else await AsyncStorage.removeItem(TOGETHER_KEY);
  return { together, list };
}

/** 订阅云端变化：对方改动时自动拉取并回调最新数据 */
export function subscribeRemote(onChange: (data: {
  together: string | null;
  list: Anniversary[];
}) => void): () => void {
  return subscribeCoupleAnniversaries(() => {
    void syncFromCloud().then((data) => { if (data) onChange(data); });
  });
}
