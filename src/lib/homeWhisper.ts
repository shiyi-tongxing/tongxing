/**
 * 主页「TA 今日悄悄话」展示层。
 *
 * 需求：对方写的悄悄话显示在主页标题下方；24 点（跨自然日）后自动清除；新写的自动更新上去。
 * 悄悄话正文仍长期保存在原 notes（悄悄话页面随时可看），这里只做「当日速览」：
 *   - 对方 whisper 内容变化（新写 / 改写）→ 记为「今日悄悄话」，打上当天日期戳
 *   - 只在当天展示；跨天日期戳不等于今天 → 自动清空，不再显示
 *   - 订阅 notes 实时变化 + 每分钟跨天检测，纯本地实现，无需建表
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  loadNotes, syncNotesFromCloud, subscribeNotes, getIdentity, splitWhispers,
} from './notes';
import { notifyIfNew } from './whisperNotify';
import { refreshLiveActivityBackground } from './liveActivity';

const KEY = 'tongxing.home-whisper.v1';
/** 上一次用于锁屏卡片的可展示文本，仅在变化时重绘，避免每分钟无谓刷新 */
let lastVisibleForLA: string | null = null;

interface HomeWhisperRec {
  text: string;      // 今日展示的对方悄悄话
  dayKey: string;    // 打戳日期 YYYY-MM-DD
  lastText: string;  // 上次见到的对方 whisper 正文，用于判断是否新写
}

function dayKey(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function emptyRec(): HomeWhisperRec {
  return { text: '', dayKey: '', lastText: '' };
}

/**
 * 刷新一次：拿对方最新 whisper → 若变化则记为今日 → 回传「今天该展示的文本」（跨天为空）。
 */
async function refresh(onChange: (text: string) => void): Promise<void> {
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
      // 对方写了新内容（正文变化）→ 记为今日悄悄话
      rec = { text: theirs, dayKey: today, lastText: theirs };
      await AsyncStorage.setItem(KEY, JSON.stringify(rec)).catch(() => {});
      // v64：对方更新悄悄话 → 通知另一方（内部按开关与去重判断）
      void notifyIfNew(theirs, ids.partnerName);
    }

    // 只有日期戳等于今天才展示；跨天（24 点后）自动清空
    const visible = rec.dayKey === dayKey() ? rec.text : '';
    onChange(visible);

    // v64：悄悄话文案变化（新写 / 改写 / 跨天清空）才重绘锁屏卡片，避免每分钟空刷
    if (visible !== lastVisibleForLA) {
      lastVisibleForLA = visible;
      void refreshLiveActivityBackground();
    }
  } catch {
    // 出错不改变展示，避免闪掉
  }
}

/** 订阅：进入即刷新 + 对方新写实时更新 + 每分钟跨天检测。返回取消订阅函数。 */
export function watchHomeWhisper(onChange: (text: string) => void): () => void {
  let alive = true;
  const emit = (t: string) => { if (alive) onChange(t); };

  void refresh(emit);
  const unsub = subscribeNotes(() => { void refresh(emit); });
  // 跨天检测：每分钟重算一次日期，过了 24 点 visible 会变成 ''
  const timer = setInterval(() => { void refresh(emit); }, 60_000);

  return () => {
    alive = false;
    try { unsub(); } catch {}
    clearInterval(timer);
  };
}
