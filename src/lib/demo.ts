import type { PartnerSnapshot, Profile, StayRow } from './types';
import { loadSettings } from './settings';
import { publishSnapshotToWidgets, syncNativeNotification } from './widgetBridge';
import { showPersistentNotification, clearPersistentNotification } from './notifications';

/** 未配置 Supabase 时进入演示模式：用模拟伴侣数据展示完整界面、小组件与通知 */
export function isDemoMode(): boolean {
  let url = '';
  try {
    url = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
  } catch {
    url = '';
  }
  return !url || url.includes('placeholder');
}

export const DEMO_USER_ID = 'demo-me';
export const DEMO_PARTNER_ID = 'demo-partner';

export const demoProfile: Profile = {
  id: DEMO_USER_ID,
  display_name: '我',
  avatar_emoji: '❤️',
  pairing_code: 'DEMO26',
  partner_id: DEMO_PARTNER_ID,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

export const demoPartner: Profile = {
  id: DEMO_PARTNER_ID,
  display_name: '小满',
  avatar_emoji: '🌸',
  pairing_code: 'LUCKY8',
  partner_id: DEMO_USER_ID,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

const DEMO_START = Date.now();
// 模拟伴侣的位置基点（上海南京西路）
const BASE_LAT = 31.2304;
const BASE_LNG = 121.4737;

/** 生成实时快照：停留时长随时间增长，位置小幅漂移，模拟"正在实时共享" */
export function makeDemoSnapshot(): PartnerSnapshot {
  const elapsed = Math.floor((Date.now() - DEMO_START) / 1000);
  return {
    name: demoPartner.display_name,
    avatarEmoji: demoPartner.avatar_emoji,
    latitude: BASE_LAT + 0.00008 * Math.sin(elapsed / 40),
    longitude: BASE_LNG + 0.00008 * Math.cos(elapsed / 40),
    placeName: '南京西路 · 星巴克臻选',
    // 从 1 小时 23 分开始持续增长
    staySeconds: 4980 + elapsed,
    updatedAt: Date.now(),
    distanceMeters: 2400 + Math.round(120 * Math.sin(elapsed / 25)),
    batteryLevel: 78,
    network: 'wifi',
    mood: 'miss',
    moodAt: Date.now(),
    isLive: true,
  };
}

export function makeDemoStays(): StayRow[] {
  const now = Date.now();
  const mk = (
    id: number, name: string, lat: number, lng: number,
    startedAgoMin: number, seconds: number, current: boolean,
  ): StayRow => ({
    id,
    user_id: DEMO_PARTNER_ID,
    latitude: lat,
    longitude: lng,
    place_name: name,
    started_at: new Date(now - startedAgoMin * 60_000).toISOString(),
    ended_at: current ? null : new Date(now - (startedAgoMin - seconds / 60) * 60_000).toISOString(),
    duration_seconds: seconds,
    is_current: current,
    created_at: new Date(now - startedAgoMin * 60_000).toISOString(),
  });

  return [
    mk(1, '南京西路 · 星巴克臻选', BASE_LAT, BASE_LNG, 83, 4980, true),
    mk(2, '静安寺地铁站', 31.2236, 121.4453, 245, 1740, false),
    mk(3, '愚园路 · 老吉士', 31.2248, 121.4382, 1485, 5220, false),
  ];
}

let demoTimer: ReturnType<typeof setInterval> | null = null;

/** 启动演示循环：每 10 秒刷新一次快照，写入小组件并更新通知 */
export async function startDemoMode(onTick: (snapshot: PartnerSnapshot) => void): Promise<void> {
  const tick = async () => {
    const snap = makeDemoSnapshot();
    try { onTick(snap); } catch {}
    const settings = await loadSettings();
    if (settings.desktopWidget || settings.lockScreenWidget) {
      await publishSnapshotToWidgets(snap);
    }
    if (settings.persistentNotification) {
      await showPersistentNotification(snap);
    } else {
      await clearPersistentNotification().catch(() => {});
    }
    await syncNativeNotification(settings.persistentNotification, snap);
  };

  await tick();
  demoTimer = setInterval(() => { void tick(); }, 10_000);
}

export function stopDemoMode(): void {
  if (demoTimer) clearInterval(demoTimer);
  demoTimer = null;
}
