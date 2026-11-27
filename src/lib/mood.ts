import AsyncStorage from '@react-native-async-storage/async-storage';
import type { MoodKind } from './types';

const MOOD_KEY = 'couplelocation.my_mood';
const MOOD_AT_KEY = 'couplelocation.my_mood_at';
/** 心情有效期：默认 3 小时，超时自动视为「无」（到家/在路上这类状态不该挂一整天） */
const MOOD_TTL_MS = 3 * 60 * 60 * 1000;

export interface MyMood {
  mood: MoodKind;
  setAt: number;
}

/** 读取本机当前心情（带 TTL，过期返回 none） */
export async function getMyMood(): Promise<MyMood> {
  try {
    const [mood, at] = await Promise.all([
      AsyncStorage.getItem(MOOD_KEY),
      AsyncStorage.getItem(MOOD_AT_KEY),
    ]);
    if (!mood || !at) return { mood: 'none', setAt: 0 };
    const setAt = Number(at);
    if (!Number.isFinite(setAt) || Date.now() - setAt > MOOD_TTL_MS) {
      return { mood: 'none', setAt: 0 };
    }
    return { mood: mood as MoodKind, setAt };
  } catch {
    return { mood: 'none', setAt: 0 };
  }
}

/** 设置本机心情，返回设置后的状态 */
export async function setMyMood(mood: MoodKind): Promise<MyMood> {
  const setAt = Date.now();
  await Promise.all([
    AsyncStorage.setItem(MOOD_KEY, mood),
    AsyncStorage.setItem(MOOD_AT_KEY, String(setAt)),
  ]);
  return { mood, setAt };
}

/** 清除心情 */
export async function clearMyMood(): Promise<void> {
  await Promise.all([
    AsyncStorage.removeItem(MOOD_KEY),
    AsyncStorage.removeItem(MOOD_AT_KEY),
  ]);
}
