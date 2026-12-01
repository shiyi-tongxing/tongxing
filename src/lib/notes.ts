/**
 * 我想对你说（悄悄话纸条 + 心愿清单）——情侣云端共享（双方各自可见版）。
 * 两人各有自己的纸条：我写的我能看到，TA 写的我能看到（各自独立，不互相覆盖）。
 * 心愿每条带作者标记（我 / TA）。
 * whisper 字段存 JSON：{ [userId]: '内容' }；wishes 每项带 author。
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getCoupleNotes, saveCoupleNotes, subscribeCoupleExtras, getMyUserId } from './supabase';
import { getPartnerId, getPartnerMeta } from './session';

const KEY = 'tongxing.notes.v1';

export interface Wish {
  id: string;
  text: string;
  done: boolean;
  author: string;   // 作者 userId
}

export interface NotesData {
  whispers: Record<string, string>;  // userId -> 纸条内容
  wishes: Wish[];
}

function emptyData(): NotesData {
  return { whispers: {}, wishes: [] };
}
function uid(): string {
  return 'w-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
}

function sanitize(x: unknown): NotesData {
  const o = (x && typeof x === 'object') ? x as Record<string, unknown> : {};
  // whispers：兼容旧版单个 whisper 字符串
  const whispers: Record<string, string> = {};
  const wRaw = o.whispers;
  if (wRaw && typeof wRaw === 'object' && !Array.isArray(wRaw)) {
    for (const [k, v] of Object.entries(wRaw as Record<string, unknown>)) {
      if (typeof v === 'string' && v) whispers[k] = v;
    }
  }
  if (typeof o.whisper === 'string' && o.whisper) {
    // 旧版单纸条：先尝试解析成 JSON map
    try {
      const parsed = JSON.parse(o.whisper);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === 'string') whispers[k] = v;
        }
      } else {
        whispers['__legacy__'] = o.whisper;
      }
    } catch {
      whispers['__legacy__'] = o.whisper;
    }
  }

  const wishes: Wish[] = [];
  if (Array.isArray(o.wishes)) {
    for (const raw of o.wishes) {
      if (!raw || typeof raw !== 'object') continue;
      const r = raw as Record<string, unknown>;
      const text = typeof r.text === 'string' ? r.text : '';
      if (!text) continue;
      wishes.push({
        id: typeof r.id === 'string' && r.id ? r.id : uid(),
        text,
        done: r.done === true,
        author: typeof r.author === 'string' ? r.author : (typeof r.owner === 'string' ? r.owner : '__legacy__'),
      });
    }
  }
  return { whispers, wishes };
}

export async function loadNotes(): Promise<NotesData> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    return sanitize(raw ? JSON.parse(raw) : emptyData());
  } catch {
    return emptyData();
  }
}

// 竞态保护：本地刚写入后的短时间内，忽略 realtime / 主动同步回传的云端旧数据，
// 避免「写完 → 立刻返回首页 → 拉到尚未落库的旧内容 → 把刚写的悄悄话冲掉」。
// 与 dailyLog 采用同一套已验证方案。
let lastLocalWriteAt = 0;

export async function saveNotes(data: NotesData): Promise<void> {
  const clean = sanitize(data);
  lastLocalWriteAt = Date.now();
  await AsyncStorage.setItem(KEY, JSON.stringify(clean));
  const whisperJson = JSON.stringify(clean.whispers);
  // 等待云端写入完成（而非 fire-and-forget），确保 realtime 推送的是最新内容，
  // 也让对方设备能真正拉到这次写入。
  try { await saveCoupleNotes(whisperJson, clean.wishes as unknown[]); } catch {}
}

/** 写我的纸条（只改自己的 key，不动对方的） */
export async function setMyWhisper(data: NotesData, text: string, myIdHint?: string): Promise<NotesData> {
  // 传入已就绪的身份 id 时可跳过 await getMyUserId()——"填完立即返回"场景下，
  // 少一次异步等待就能让本地 setItem 更早执行，避免用户再进时读到还没落库的内容。
  const myId = myIdHint || (await getMyUserId().catch(() => null)) || '__me__';
  const key = myId || '__me__';
  const next = { ...data, whispers: { ...data.whispers, [key]: text } };
  await saveNotes(next);
  return next;
}

/** 添加心愿（作者=我） */
export async function addWish(data: NotesData, text: string): Promise<NotesData> {
  if (!text.trim()) return data;
  const myId = await getMyUserId();
  const next = { ...data, wishes: [...data.wishes, { id: uid(), text: text.trim(), done: false, author: myId || '__me__' }] };
  await saveNotes(next);
  return next;
}

export async function toggleWish(data: NotesData, id: string): Promise<NotesData> {
  const next = { ...data, wishes: data.wishes.map((w) => (w.id === id ? { ...w, done: !w.done } : w)) };
  await saveNotes(next);
  return next;
}

export async function removeWish(data: NotesData, id: string): Promise<NotesData> {
  const next = { ...data, wishes: data.wishes.filter((w) => w.id !== id) };
  await saveNotes(next);
  return next;
}

/** 云端的 whisper 是 JSON 字符串，转成 map */
export async function syncNotesFromCloud(force = false): Promise<NotesData | null> {
  // 本地刚写入 2 秒内跳过云端覆盖，避免竞态把刚写的悄悄话冲掉。
  // App 首次进入的主动同步由调用方传 force=true 不受此限制。
  if (!force && Date.now() - lastLocalWriteAt < 2000) return null;
  const remote = await getCoupleNotes();
  if (!remote) return null;
  const merged = sanitize({
    whispers: typeof remote.whisper === 'string'
      ? (() => { try { const p = JSON.parse(remote.whisper); return p && typeof p === 'object' ? p : {}; } catch { return {}; } })()
      : {},
    wishes: remote.wishes,
  });
  // 关键修复：刚写完时云端可能尚未落库，force 拉回的是旧数据。
  // 「我的纸条」只有本地能写、本地永远最新，拉取合并时必须保留本地我的纸条，
  // 否则会把用户刚写的内容冲掉（填完返回再进就没了）。
  // 对方的纸条、心愿仍以云端为准。
  if (Date.now() - lastLocalWriteAt < 8000) {
    try {
      const local = await loadNotes();
      const myId = (await getMyUserId().catch(() => null)) || '__me__';
      const mineLocal = local.whispers[myId] || local.whispers['__me__'] || '';
      if (mineLocal) merged.whispers[myId] = mineLocal;
    } catch {}
  }
  await AsyncStorage.setItem(KEY, JSON.stringify(merged));
  return merged;
}

export function subscribeNotes(onChange: (data: NotesData) => void): () => void {
  return subscribeCoupleExtras((table) => {
    if (table !== 'notes') return;
    void syncNotesFromCloud().then((d) => { if (d) onChange(d); }).catch(() => {});
  });
}

/** 身份辅助：谁写的 */
export async function getIdentity(): Promise<{ myId: string; partnerId: string; partnerName: string }> {
  const [myId, partnerId, meta] = await Promise.all([
    getMyUserId(), getPartnerId(), getPartnerMeta().catch(() => ({ name: 'TA', emoji: '💕' })),
  ]);
  return {
    myId: myId || '__me__',
    partnerId: partnerId || '__partner__',
    partnerName: meta?.name || 'TA',
  };
}

/** 从 whispers 里取出我的和对方的纸条（兼容 __legacy__：显示在对方） */
export function splitWhispers(data: NotesData, myId: string, partnerId: string): { mine: string; theirs: string } {
  const mine = data.whispers[myId] || '';
  let theirs = data.whispers[partnerId] || '';
  if (!theirs && data.whispers['__legacy__']) theirs = data.whispers['__legacy__'];
  return { mine, theirs };
}
