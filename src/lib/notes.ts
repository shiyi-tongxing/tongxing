/**
 * 我想对你说（悄悄话纸条 + 心愿清单）——情侣云端共享。
 * 一方写，另一方实时可见。沿用「本地缓存 + 云端 RPC + Realtime 订阅」模式。
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getCoupleNotes, saveCoupleNotes, subscribeCoupleExtras } from './supabase';

const KEY = 'tongxing.notes.v1';

export interface Wish {
  id: string;
  text: string;
  done: boolean;
}

export interface NotesData {
  whisper: string;   // 悄悄话纸条
  wishes: Wish[];    // 心愿清单
}

function emptyData(): NotesData {
  return { whisper: '', wishes: [] };
}

function uid(): string {
  return 'w-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
}

function sanitize(x: unknown): NotesData {
  const o = (x && typeof x === 'object') ? x as Record<string, unknown> : {};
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
      });
    }
  }
  return {
    whisper: typeof o.whisper === 'string' ? o.whisper : '',
    wishes,
  };
}

export async function loadNotes(): Promise<NotesData> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    return sanitize(raw ? JSON.parse(raw) : emptyData());
  } catch {
    return emptyData();
  }
}

export async function saveNotes(data: NotesData): Promise<void> {
  const clean = sanitize(data);
  await AsyncStorage.setItem(KEY, JSON.stringify(clean));
  void saveCoupleNotes(clean.whisper, clean.wishes as unknown[]);
}

export async function setWhisper(data: NotesData, whisper: string): Promise<NotesData> {
  const next = { ...data, whisper };
  await saveNotes(next);
  return next;
}

export async function addWish(data: NotesData, text: string): Promise<NotesData> {
  if (!text.trim()) return data;
  const next = { ...data, wishes: [...data.wishes, { id: uid(), text: text.trim(), done: false }] };
  await saveNotes(next);
  return next;
}

export async function toggleWish(data: NotesData, id: string): Promise<NotesData> {
  const next = {
    ...data,
    wishes: data.wishes.map((w) => (w.id === id ? { ...w, done: !w.done } : w)),
  };
  await saveNotes(next);
  return next;
}

export async function removeWish(data: NotesData, id: string): Promise<NotesData> {
  const next = { ...data, wishes: data.wishes.filter((w) => w.id !== id) };
  await saveNotes(next);
  return next;
}

export async function syncNotesFromCloud(): Promise<NotesData | null> {
  const remote = await getCoupleNotes();
  if (!remote) return null;
  const clean = sanitize(remote);
  await AsyncStorage.setItem(KEY, JSON.stringify(clean));
  return clean;
}

export function subscribeNotes(onChange: (data: NotesData) => void): () => void {
  return subscribeCoupleExtras((table) => {
    if (table !== 'notes') return;
    void syncNotesFromCloud().then((d) => { if (d) onChange(d); }).catch(() => {});
  });
}
