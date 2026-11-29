/**
 * 今日记录（经期量 / 症状 / 情绪 / 备注 / 周期设置）——情侣云端共享。
 * 一方填写，另一方实时可见。沿用「本地缓存 + 云端 RPC + Realtime 订阅」模式。
 * 所有外部数据统一清洗，杜绝脏数据导致渲染崩溃。
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getCoupleDailyLog, saveCoupleDailyLog, subscribeCoupleExtras } from './supabase';

const KEY = 'tongxing.dailyLog.v1';

export type Flow = '少' | '中' | '多' | '无';
export const FLOW_OPTIONS: Flow[] = ['少', '中', '多', '无'];
export const SYMPTOMS = ['腹痛', '腰酸', '头痛', '乳房胀', '恶心', '疲劳', '腹胀', '失眠'];
export const MOODS = [
  { emoji: '😊', label: '开心' }, { emoji: '😌', label: '平静' },
  { emoji: '😔', label: '低落' }, { emoji: '😤', label: '烦躁' },
  { emoji: '😪', label: '疲惫' }, { emoji: '😣', label: '不舒服' },
];

export interface DayEntry {
  date: string;           // YYYY-MM-DD
  flow: Flow | '';
  symptoms: string[];
  moods: string[];        // 存 label，如 '开心'
  note: string;
}
export interface CycleSettings { cycleDays: number; periodDays: number }
export interface DailyLogData {
  days: Record<string, DayEntry>;
  settings: CycleSettings;
}

export function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function emptyData(): DailyLogData {
  return { days: {}, settings: { cycleDays: 28, periodDays: 7 } };
}

function sanitizeEntry(x: unknown, key: string): DayEntry {
  const o = (x && typeof x === 'object') ? x as Record<string, unknown> : {};
  const flow = FLOW_OPTIONS.includes(o.flow as Flow) ? o.flow as Flow : '';
  return {
    date: typeof o.date === 'string' ? o.date : key,
    flow,
    symptoms: Array.isArray(o.symptoms) ? o.symptoms.filter((s): s is string => typeof s === 'string') : [],
    moods: Array.isArray(o.moods) ? o.moods.filter((s): s is string => typeof s === 'string') : [],
    note: typeof o.note === 'string' ? o.note : '',
  };
}

function sanitize(x: unknown): DailyLogData {
  const o = (x && typeof x === 'object') ? x as Record<string, unknown> : {};
  const daysRaw = (o.days && typeof o.days === 'object') ? o.days as Record<string, unknown> : {};
  const days: Record<string, DayEntry> = {};
  for (const k of Object.keys(daysRaw)) days[k] = sanitizeEntry(daysRaw[k], k);
  const s = (o.settings && typeof o.settings === 'object') ? o.settings as Record<string, unknown> : {};
  const cycleDays = Number(s.cycleDays);
  const periodDays = Number(s.periodDays);
  return {
    days,
    settings: {
      cycleDays: Number.isFinite(cycleDays) && cycleDays > 0 ? cycleDays : 28,
      periodDays: Number.isFinite(periodDays) && periodDays > 0 ? periodDays : 7,
    },
  };
}

/** 读本地缓存（秒开） */
export async function loadDailyLog(): Promise<DailyLogData> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    return sanitize(raw ? JSON.parse(raw) : emptyData());
  } catch {
    return emptyData();
  }
}

/** 取某一天记录（无则空条目） */
export function getEntry(data: DailyLogData, date: string): DayEntry {
  return data.days[date] ?? { date, flow: '', symptoms: [], moods: [], note: '' };
}

/** 本地改动 + 推送云端 */
export async function saveDailyLog(data: DailyLogData): Promise<void> {
  const clean = sanitize(data);
  await AsyncStorage.setItem(KEY, JSON.stringify(clean));
  void saveCoupleDailyLog(clean as unknown as Record<string, unknown>);
}

/** 更新某一天 */
export async function updateDay(data: DailyLogData, date: string, patch: Partial<DayEntry>): Promise<DailyLogData> {
  const next: DailyLogData = {
    ...data,
    days: { ...data.days, [date]: sanitizeEntry({ ...getEntry(data, date), ...patch }, date) },
  };
  await saveDailyLog(next);
  return next;
}

/** 更新周期设置 */
export async function updateCycle(data: DailyLogData, settings: CycleSettings): Promise<DailyLogData> {
  const next: DailyLogData = { ...data, settings };
  await saveDailyLog(next);
  return next;
}

/** 从云端拉取覆盖本地（云端不可用返回 null，保留本地） */
export async function syncDailyLogFromCloud(): Promise<DailyLogData | null> {
  const remote = await getCoupleDailyLog();
  if (!remote) return null;
  const clean = sanitize(remote);
  await AsyncStorage.setItem(KEY, JSON.stringify(clean));
  return clean;
}

/** 订阅：对方改动时自动拉取并回调 */
export function subscribeDailyLog(onChange: (data: DailyLogData) => void): () => void {
  return subscribeCoupleExtras((table) => {
    if (table !== 'daily_log') return;
    void syncDailyLogFromCloud().then((d) => { if (d) onChange(d); }).catch(() => {});
  });
}
