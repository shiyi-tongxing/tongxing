/**
 * 今日记录（经期日历 / 流量 / 颜色 / 痛经 / 爱爱 / 症状 / 心情 / 备注 / 周期设置）
 * ——情侣云端共享，一方填写另一方实时可见。
 * 照参考图做成日历视图，含月经期/预测经期/排卵期/排卵日标记。
 * 所有外部数据统一清洗，杜绝脏数据导致渲染崩溃。
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getCoupleDailyLog, saveCoupleDailyLog, subscribeCoupleExtras } from './supabase';

const KEY = 'tongxing.dailyLog.v1';

export type Flow = '少' | '中' | '多' | '无';
export const FLOW_OPTIONS: Flow[] = ['少', '中', '多', '无'];
export const COLORS = ['鲜红', '暗红', '浅红', '褐色', '黑色'];
export const PAINS = ['无', '轻微', '中等', '严重'];
export const INTIMACY = ['无', '有'];
export const SYMPTOMS = ['腹痛', '腰酸', '头痛', '乳房胀', '恶心', '疲劳', '腹胀', '失眠', '长痘', '食欲增'];
export const MOODS = [
  { emoji: '😊', label: '开心' }, { emoji: '😌', label: '平静' },
  { emoji: '😔', label: '低落' }, { emoji: '😤', label: '烦躁' },
  { emoji: '😪', label: '疲惫' }, { emoji: '😣', label: '不舒服' },
  { emoji: '🥰', label: '甜蜜' }, { emoji: '😶', label: '无感' },
];

export interface DayEntry {
  date: string;            // YYYY-MM-DD
  flow: Flow | '';         // 流量
  color: string;           // 颜色
  pain: string;            // 痛经
  intimacy: string;        // 爱爱
  periodOver: string;      // 月经走喽：'是'|'否'
  symptoms: string[];
  moods: string[];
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

function pick(v: unknown, options: readonly string[]): string {
  return typeof v === 'string' && options.includes(v) ? v : '';
}

function sanitizeEntry(x: unknown, key: string): DayEntry {
  const o = (x && typeof x === 'object') ? x as Record<string, unknown> : {};
  const flow = FLOW_OPTIONS.includes(o.flow as Flow) ? o.flow as Flow : '';
  return {
    date: typeof o.date === 'string' ? o.date : key,
    flow,
    color: pick(o.color, COLORS),
    pain: pick(o.pain, PAINS),
    intimacy: pick(o.intimacy, INTIMACY),
    periodOver: pick(o.periodOver, ['是', '否']),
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

export async function loadDailyLog(): Promise<DailyLogData> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    return sanitize(raw ? JSON.parse(raw) : emptyData());
  } catch {
    return emptyData();
  }
}

export function getEntry(data: DailyLogData, date: string): DayEntry {
  return data.days[date] ?? {
    date, flow: '', color: '', pain: '', intimacy: '', periodOver: '',
    symptoms: [], moods: [], note: '',
  };
}

// 竞态保护：本地刚写入后的短时间内，忽略 realtime 回传的云端覆盖，
// 避免「写完 → realtime 拉到尚未落库的旧数据 → 把新记录冲掉」。
let lastLocalWriteAt = 0;

export async function saveDailyLog(data: DailyLogData): Promise<void> {
  const clean = sanitize(data);
  lastLocalWriteAt = Date.now();
  await AsyncStorage.setItem(KEY, JSON.stringify(clean));
  // 等待云端写入完成（而非 fire-and-forget），让 realtime 推送的是最新内容
  try { await saveCoupleDailyLog(clean as unknown as Record<string, unknown>); } catch {}
}

export async function updateDay(data: DailyLogData, date: string, patch: Partial<DayEntry>): Promise<DailyLogData> {
  const next: DailyLogData = {
    ...data,
    days: { ...data.days, [date]: sanitizeEntry({ ...getEntry(data, date), ...patch }, date) },
  };
  await saveDailyLog(next);
  return next;
}

export async function updateCycle(data: DailyLogData, settings: CycleSettings): Promise<DailyLogData> {
  const next: DailyLogData = { ...data, settings };
  await saveDailyLog(next);
  return next;
}

export async function syncDailyLogFromCloud(force = false): Promise<DailyLogData | null> {
  // 本地刚写入 2 秒内跳过云端覆盖，避免竞态把新记录冲掉。
  // 但 App 首次进入的主动同步不受此限制（由调用方传 force=true）。
  if (!force && Date.now() - lastLocalWriteAt < 2000) return null;
  const remote = await getCoupleDailyLog();
  if (!remote) return null;
  // 云端返回 { data:{days,settings}, updated_at }，真正的记录在 remote.data 里。
  // 之前误传整个 remote 给 sanitize，导致读不到 days/settings → 拉回来变空数据，
  // realtime 订阅触发后把本地刚存的新记录覆盖掉（用户看到「几秒就没了」）。
  const payload = (remote.data && typeof remote.data === 'object') ? remote.data : remote;
  const clean = sanitize(payload);
  await AsyncStorage.setItem(KEY, JSON.stringify(clean));
  return clean;
}

export function subscribeDailyLog(onChange: (data: DailyLogData) => void): () => void {
  return subscribeCoupleExtras((table) => {
    if (table !== 'daily_log') return;
    void syncDailyLogFromCloud().then((d) => { if (d) onChange(d); }).catch(() => {});
  });
}

/** ---------- 日历辅助 ---------- */

export type DayStatus = 'period' | 'predicted' | 'ovulation' | 'ovulationDay' | 'none';

function parseDate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function fmtDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function addDays(d: Date, n: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

/** 找所有实际经期开始日（连续经期段的第一天） */
function periodStarts(data: DailyLogData): string[] {
  const periodDates = Object.keys(data.days)
    .filter((k) => data.days[k].flow && data.days[k].flow !== '无')
    .sort();
  const starts: string[] = [];
  let prev: Date | null = null;
  for (const k of periodDates) {
    const cur = parseDate(k);
    if (!prev || (cur.getTime() - prev.getTime()) > 86400000) starts.push(k);
    prev = cur;
  }
  return starts;
}

/** 某天的预测/实际状态 */
export function getDayStatus(date: string, data: DailyLogData): DayStatus {
  const entry = data.days[date];
  if (entry && entry.flow && entry.flow !== '无') return 'period';

  const starts = periodStarts(data);
  if (!starts.length) return 'none';

  const lastStart = parseDate(starts[starts.length - 1]);
  const cycle = data.settings.cycleDays;
  const period = data.settings.periodDays;
  const target = parseDate(date);

  // 也检查历史周期（过去日期落在哪次经期/排卵期）
  let predict = addDays(lastStart, cycle);
  // 向前多找几个周期，覆盖本月历史
  const anchors: Date[] = [];
  for (let i = 6; i >= 0; i--) anchors.push(addDays(lastStart, cycle * i));
  if (target < addDays(lastStart, cycle)) anchors.push(addDays(lastStart, -cycle));

  for (const anchor of anchors) {
    const pEnd = addDays(anchor, period - 1);
    if (target >= anchor && target <= pEnd) return 'predicted';
    const ovuDay = addDays(anchor, -14);
    if (fmtDate(ovuDay) === date) return 'ovulationDay';
    if (target >= addDays(ovuDay, -5) && target <= addDays(ovuDay, 4)) return 'ovulation';
  }
  void predict;
  return 'none';
}

/** 生成某月的日历格子（周日开头，前后补 null），固定 42 格 */
export function buildMonthGrid(year: number, month: number): (string | null)[] {
  const first = new Date(year, month, 1);
  const startPad = first.getDay();
  const cells: (string | null)[] = [];
  for (let i = 0; i < startPad; i++) cells.push(null);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push(`${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  }
  while (cells.length < 42) cells.push(null);
  return cells;
}

/** 经期规律解读 */
export function cycleInsight(data: DailyLogData): string {
  const starts = periodStarts(data);
  if (starts.length < 2) return '记录满两个周期后，这里会帮你解读经期规律';
  const diffs: number[] = [];
  for (let i = 1; i < starts.length; i++) {
    const diff = Math.round((parseDate(starts[i]).getTime() - parseDate(starts[i - 1]).getTime()) / 86400000);
    if (diff > 10 && diff < 60) diffs.push(diff);
  }
  if (!diffs.length) return '继续记录，帮你解读经期规律';
  const avg = Math.round(diffs.reduce((a, b) => a + b, 0) / diffs.length);
  const delta = Math.abs(avg - data.settings.cycleDays);
  if (delta <= 2) return `最近周期平均 ${avg} 天，与设置规律一致，状态稳定`;
  if (avg > data.settings.cycleDays) return `最近周期平均 ${avg} 天，比设置的长 ${delta} 天，可留意身体状态`;
  return `最近周期平均 ${avg} 天，比设置的短 ${delta} 天，可留意身体状态`;
}
