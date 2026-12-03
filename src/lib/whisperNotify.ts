/**
 * 悄悄话更新通知（v64）。
 *
 * 需求：关掉其它所有通知，只保留「对方更新了悄悄话 → 通知另一方」。
 * 免费侧载 iOS 无 APNs 推送权限，无法做服务端推送；改为在「我方设备」后台轮询检测：
 *   1) 从云端读情侣共享的 notes（对方写的内容就在里面）
 *   2) 与上次「已通知过」的对方文本比对，内容变化（对方新写/改写）→ 发本地通知
 *   3) 首次运行只记录基线，不通知（避免刚装上就弹一条）
 * 调用方：前台订阅 notes 变化时 + iOS background-fetch + 安卓 Doze 心跳/前台轮询。
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { getCoupleNotes } from './supabase';
import { getIdentity, splitWhispers, loadNotes } from './notes';
import { loadSettings } from './settings';
import { NOTIFICATIONS_DISABLED } from './notifications';

const SEEN_KEY = 'tongxing.whisper.notified.v1';
const WHISPER_NOTIF_ID = 'couple-whisper-update';

/** 解析云端 whisper JSON → 对方文本 */
function parsePartnerWhisper(whisperJson: string, myId: string, partnerId: string): string {
  try {
    const map = JSON.parse(whisperJson || '{}');
    if (!map || typeof map !== 'object') return '';
    return String(map[partnerId] || '').trim();
  } catch {
    return '';
  }
}

async function getSeen(): Promise<string | null> {
  try { return await AsyncStorage.getItem(SEEN_KEY); } catch { return null; }
}
async function setSeen(text: string): Promise<void> {
  try { await AsyncStorage.setItem(SEEN_KEY, text); } catch {}
}

/**
 * 根据「已拿到的对方悄悄话文本」判断是否新写了，是则发本地通知。
 * 供前台订阅（homeWhisper）与后台 fetch 共用，避免各自重复读云端。
 */
export async function notifyIfNew(theirs: string, partnerName?: string): Promise<boolean> {
  // v73：用户要求删除全部通知（含悄悄话通知），仍记录基线避免日后恢复时弹历史
  if (NOTIFICATIONS_DISABLED) {
    const text = (theirs || '').trim();
    if (text) await setSeen(text);
    return false;
  }
  try {
    const settings = await loadSettings();
    if (settings.whisperNotify === false) return false;
    const text = (theirs || '').trim();
    if (!text) return false;

    const seen = await getSeen();
    if (seen === null) {
      // 首次运行：只记基线，不通知
      await setSeen(text);
      return false;
    }
    if (seen === text) return false; // 没变化

    // —— 对方写了新内容 ——
    await setSeen(text);
    try {
      const name = partnerName || (await getIdentity()).partnerName || 'TA';
      const excerpt = text.length > 60 ? text.slice(0, 60) + '…' : text;
      await Notifications.scheduleNotificationAsync({
        identifier: WHISPER_NOTIF_ID,
        content: {
          title: `💌 ${name} 给你写了悄悄话`,
          body: excerpt,
          sound: true,
          data: { type: 'whisper' },
        },
        trigger: null,
      });
      return true;
    } catch (e) {
      console.warn('[同行] 悄悄话通知发送失败:', e);
      return false;
    }
  } catch {
    return false;
  }
}

/** 后台/独立调用：自己读云端拿对方文本，再判断通知。 */
export async function checkWhisperUpdate(): Promise<boolean> {
  if (NOTIFICATIONS_DISABLED) return false;
  try {
    const settings = await loadSettings();
    if (settings.whisperNotify === false) return false;
    const ids = await getIdentity();
    let theirs = '';
    const remote = await getCoupleNotes().catch(() => null);
    if (remote && typeof remote.whisper === 'string') {
      theirs = parsePartnerWhisper(remote.whisper, ids.myId, ids.partnerId);
    }
    if (!theirs) {
      const local = await loadNotes().catch(() => null);
      if (local) theirs = (splitWhispers(local, ids.myId, ids.partnerId).theirs || '').trim();
    }
    return await notifyIfNew(theirs, ids.partnerName);
  } catch {
    return false;
  }
}

/**
 * 建立基线：把当前对方悄悄话记为「已通知」，用于用户主动开启通知时避免弹历史内容。
 */
export async function baselineWhisper(): Promise<void> {
  try {
    const ids = await getIdentity();
    const remote = await getCoupleNotes().catch(() => null);
    let theirs = '';
    if (remote && typeof remote.whisper === 'string') {
      theirs = parsePartnerWhisper(remote.whisper, ids.myId, ids.partnerId);
    }
    if (!theirs) {
      const local = await loadNotes().catch(() => null);
      if (local) theirs = (splitWhispers(local, ids.myId, ids.partnerId).theirs || '').trim();
    }
    await setSeen(theirs);
  } catch {}
}

/** 通知点击 → 打开悄悄话页的标识判断用 */
export function isWhisperNotification(data: any): boolean {
  return data?.type === 'whisper';
}

void Platform;
