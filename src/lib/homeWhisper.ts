/**
 * 主页「TA 的悄悄话」展示层（同时供 iPhone 锁屏组件读取）。
 *
 * 需求：对方写的悄悄话显示在主页标题下方；对方改写时自动更新；不再按 24 点清空。
 * 悄悄话正文长期保存在原 notes（悄悄话页面随时可看），这里只做「速览」：
 *   - 对方 whisper 内容变化（新写 / 改写）→ 更新展示文案
 *   - 一直展示最近一次内容，直到对方改写；不因跨天而清空
 *   - 订阅 notes 实时变化 + 周期性兜底同步；后台任务也会调用本模块重绘锁屏
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  loadNotes, syncNotesFromCloud, subscribeNotes, getIdentity, splitWhispers,
} from './notes';
import { notifyIfNew } from './whisperNotify';
import { refreshLiveActivityBackground } from './liveActivity';
import { refreshWidgetsForWhisper } from './widgetBridge';

const KEY = 'tongxing.home-whisper.v1';
/** 上一次用于锁屏卡片的可展示文本，仅在变化时重绘，避免每分钟无谓刷新 */
let lastVisibleForLA: string | null = null;

interface HomeWhisperRec {
  text: string;      // 展示的对方悄悄话（长期保留，直到对方改写）
  dayKey: string;    // 最近一次更新的日期 YYYY-MM-DD（仅记录，不再用于清空）
  lastText: string;  // 上次见到的对方 whisper 正文，用于判断是否新写/改写
}

function dayKey(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function emptyRec(): HomeWhisperRec {
  return { text: '', dayKey: '', lastText: '' };
}

/**
 * 刷新一次：拿对方最新 whisper → 若变化则更新记录 → 回传「该展示的文本」（长期保留）。
 */
export async function refreshHomeWhisper(onChange: (text: string) => void): Promise<void> {
  try {
    const ids = await getIdentity();
    // 云端优先（拿到对方刚写的内容），失败回退本地缓存
    let data = await syncNotesFromCloud().catch(() => null);
    if (!data) data = await loadNotes().catch(() => null);
    if (!data) return;

    const theirs = (splitWhispers(data, ids.myId, ids.partnerId).theirs || '').trim();
    let rec = emptyRec();
    try {
      const raw = await AsyncStorage.getItem(KEY);
      if (raw) rec = { ...emptyRec(), ...JSON.parse(raw) };
    } catch {}

    const today = dayKey();
    if (theirs && theirs !== rec.lastText) {
      // 对方写了新内容或改写（正文变化）→ 更新展示文案，长期保留
      rec = { text: theirs, dayKey: today, lastText: theirs };
      await AsyncStorage.setItem(KEY, JSON.stringify(rec)).catch(() => {});
      // v64：对方更新悄悄话 → 通知另一方（内部按开关与去重判断）
      void notifyIfNew(theirs, ids.partnerName);
    }

    // 不再跨天清空：一直展示最近一次对方悄悄话，直到对方改写
    const visible = rec.text;
    onChange(visible);

    // 悄悄话文案变化（新写 / 改写）才重绘锁屏卡片与桌面小组件，避免每分钟空刷
    if (visible !== lastVisibleForLA) {
      lastVisibleForLA = visible;
      void refreshLiveActivityBackground();
      // v75：安卓桌面小组件同步显示最新悄悄话（iOS 端此函数静默降级）
      void refreshWidgetsForWhisper(visible);
    }
  } catch {
    // 出错不改变展示，避免闪掉
  }
}

/**
 * 后台任务入口（iOS background-fetch / 安卓轮询）：拉对方最新悄悄话，
 * 文案变化时重绘锁屏卡片。无需 UI 回调，也让 App 未打开时锁屏能跟上对方改写。
 */
export async function syncWhisperForLockScreen(): Promise<void> {
  await refreshHomeWhisper(() => {});
}

/** 订阅：进入即刷新 + 对方新写/改写实时更新 + 周期兜底同步。返回取消订阅函数。 */
export function watchHomeWhisper(onChange: (text: string) => void): () => void {
  let alive = true;
  const emit = (t: string) => { if (alive) onChange(t); };

  void refreshHomeWhisper(emit);
  const unsub = subscribeNotes(() => { void refreshHomeWhisper(emit); });
  // 兜底：每分钟同步一次，防止实时订阅漏推（如后台刚回前台）
  const timer = setInterval(() => { void refreshHomeWhisper(emit); }, 60_000);

  return () => {
    alive = false;
    try { unsub(); } catch {}
    clearInterval(timer);
  };
}
