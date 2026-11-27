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
 *
 * v25 修复：所有外部数据（云端 / 本地缓存）统一经过 sanitize 清洗，
 * 杜绝 null / 字段缺失 / 类型错误的脏数据进入 state 导致渲染崩溃闪退。
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getCoupleAnniversaries, saveCoupleAnniversaries, subscribeCoupleAnniversaries } from './supabase';

const KEY = 'tongxing.anniversaries.v1';
const TOGETHER_KEY = 'tongxing.togetherDate.v1';
/** v27：首次云端迁移完成标记。云端表刚建好时，本地历史数据需先合并上云，不能被空云端冲掉。 */
const MIGRATED_KEY = 'tongxing.anniv.migrated.v1';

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

function parseDate(s: unknown): Date | null {
  if (typeof s !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  d.setHours(0, 0, 0, 0);
  return Number.isNaN(d.getTime()) ? null : d;
}

function fmt(d: Date): string {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** 校验并规范化单条纪念日数据，脏数据一律返回 null */
function sanitizeAnniversary(x: unknown): Anniversary | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  const id = typeof o.id === 'string' && o.id ? o.id : uid();
  const title = typeof o.title === 'string' ? o.title : '';
  const emoji = typeof o.emoji === 'string' && o.emoji ? o.emoji : '💕';
  const date = typeof o.date === 'string' ? o.date : '';
  const repeatYearly = o.repeatYearly === true;
  return { id, title, emoji, date, repeatYearly };
}

/** 批量清洗列表：过滤 null / 非对象 / 重复 id，确保渲染绝对安全 */
function sanitizeList(input: unknown): Anniversary[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: Anniversary[] = [];
  for (const raw of input) {
    const a = sanitizeAnniversary(raw);
    if (!a) continue;
    if (seen.has(a.id)) a.id = uid();
    seen.add(a.id);
    out.push(a);
  }
  return out;
}

/** 读取所有纪念日（自动过滤历史脏数据） */
export async function loadAnniversaries(): Promise<Anniversary[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return sanitizeList(arr);
  } catch {
    return [];
  }
}

/** 覆盖保存所有纪念日（同时推送到云端共享） */
export async function saveAnniversaries(list: Anniversary[]): Promise<void> {
  const clean = sanitizeList(list);
  await AsyncStorage.setItem(KEY, JSON.stringify(clean));
  const together = await getTogetherDate();
  void saveCoupleAnniversaries(together, clean as unknown[]);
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

/** 在一起日期（始终返回合法 YYYY-MM-DD 字符串或 null） */
export async function getTogetherDate(): Promise<string | null> {
  try {
    const v = await AsyncStorage.getItem(TOGETHER_KEY);
    return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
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
  if (typeof dateStr !== 'string' || !dateStr) return null;
  const start = parseDate(dateStr);
  if (!start) return null;
  const diff = Math.floor((todayStart().getTime() - start.getTime()) / 86400000);
  return Number.isFinite(diff) ? diff : null;
}

/** 计算某个纪念日的倒计时（任何异常输入都安全返回 null） */
export function countdown(a: Anniversary | null | undefined): CountdownResult | null {
  if (!a || typeof a !== 'object' || !a.date) return null;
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
  if (Number.isNaN(target.getTime())) return null;
  const days = Math.round((target.getTime() - today.getTime()) / 86400000);
  if (!Number.isFinite(days)) return null;
  let label: string;
  if (days === 0) label = '就是今天 🎉';
  else if (days > 0) label = `还有 ${days} 天`;
  else label = `已过 ${-days} 天`;
  return { days, label, targetDate: fmt(target) };
}

/** v27：合并两份列表，按 id 去重（云端优先），用于首次迁移时保护本地历史数据 */
function mergeLists(cloud: Anniversary[], local: Anniversary[]): Anniversary[] {
  const byId = new Map<string, Anniversary>();
  for (const a of local) byId.set(a.id, a);
  for (const a of cloud) byId.set(a.id, a); // 云端覆盖本地，避免重复
  return Array.from(byId.values());
}

/** 取出最近的一个倒计时（按距今天数绝对值由小到大，且未设置日期的忽略） */
export function nearestAnniversary(list: Anniversary[]): { item: Anniversary; result: CountdownResult } | null {
  if (!Array.isArray(list)) return null;
  const valid = list
    .map((a) => ({ item: a, result: countdown(a) }))
    .filter((x): x is { item: Anniversary; result: CountdownResult } => !!x.result);
  if (!valid.length) return null;
  valid.sort((x, y) => Math.abs(x.result.days) - Math.abs(y.result.days));
  return valid[0];
}

/** ---------- 云端共享（一人设置，两人显示） ---------- */

/**
 * 从云端拉取共享数据；云端不可用时返回 null（保持本地数据）。
 *
 * v27 首次迁移保护：云端表刚建好、云端为空而本地存有历史数据时，
 * 先把本地数据合并推送上云，绝不用空云端覆盖本地，避免丢数据。
 * 两端先后打开会各自把本地数据并入云端（按 id 去重），实现数据汇聚。
 */
export async function syncFromCloud(): Promise<{
  together: string | null;
  list: Anniversary[];
} | null> {
  const remote = await getCoupleAnniversaries();
  if (!remote) return null;

  const cloudList = sanitizeList(remote.items);
  const cloudTogether =
    typeof remote.together === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(remote.together)
      ? remote.together
      : null;

  let migrated = false;
  try { migrated = (await AsyncStorage.getItem(MIGRATED_KEY)) === '1'; } catch {}

  // 首次迁移：本机尚未迁移过 → 把本地历史数据与云端合并后上云一次。
  // 两端先后打开时，各自把本地数据并入云端（按 id 去重），避免任何一端数据丢失。
  if (!migrated) {
    const localList = await loadAnniversaries();
    const localTogether = await getTogetherDate();
    if (localList.length > 0 || localTogether) {
      const mergedList = mergeLists(cloudList, localList);
      const mergedTogether = cloudTogether || localTogether;
      // 云端数据已完全覆盖本地时才跳过推送，否则合并上云一次
      const needPush =
        mergedList.length !== cloudList.length || mergedTogether !== cloudTogether;
      if (needPush) {
        // 先标记再推，缩小实时订阅回调导致的重复推送窗口；失败则回滚
        try { await AsyncStorage.setItem(MIGRATED_KEY, '1'); } catch {}
        const ok = await saveCoupleAnniversaries(mergedTogether, mergedList as unknown[]);
        if (!ok) {
          try { await AsyncStorage.removeItem(MIGRATED_KEY); } catch {}
          return null; // 推送失败：保留本地，等下次再试
        }
        try { await AsyncStorage.setItem(KEY, JSON.stringify(mergedList)); } catch {}
        if (mergedTogether) {
          try { await AsyncStorage.setItem(TOGETHER_KEY, mergedTogether); } catch {}
        }
        return { together: mergedTogether, list: mergedList };
      }
    }
    // 本地无新增数据，标记为已迁移，走常规逻辑
    try { await AsyncStorage.setItem(MIGRATED_KEY, '1'); } catch {}
  }

  // 常规同步：以云端为准覆盖本地缓存（作为离线回退）
  try { await AsyncStorage.setItem(MIGRATED_KEY, '1'); } catch {}
  try { await AsyncStorage.setItem(KEY, JSON.stringify(cloudList)); } catch {}
  if (cloudTogether) {
    try { await AsyncStorage.setItem(TOGETHER_KEY, cloudTogether); } catch {}
  } else {
    try { await AsyncStorage.removeItem(TOGETHER_KEY); } catch {}
  }
  return { together: cloudTogether, list: cloudList };
}

/** 订阅云端变化：对方改动时自动拉取并回调最新数据 */
export function subscribeRemote(onChange: (data: {
  together: string | null;
  list: Anniversary[];
}) => void): () => void {
  return subscribeCoupleAnniversaries(() => {
    void syncFromCloud().then((data) => { if (data) onChange(data); }).catch(() => {});
  });
}
