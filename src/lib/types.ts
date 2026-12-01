/** ---------- 数据库模型 ---------- */

export interface Profile {
  id: string;
  display_name: string;
  avatar_emoji: string;
  pairing_code: string;
  partner_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface LocationRow {
  id: number;
  user_id: string;
  latitude: number;
  longitude: number;
  accuracy: number | null;
  altitude: number | null;
  speed: number | null;
  battery_level: number | null;
  recorded_at: string;
}

export interface StayRow {
  id: number;
  user_id: string;
  latitude: number;
  longitude: number;
  place_name: string | null;
  started_at: string;
  ended_at: string | null;
  duration_seconds: number;
  is_current: boolean;
  created_at: string;
}

/** ---------- 业务模型 ---------- */

/** 网络类型（用 speed 负值编码存库，避免改数据库表结构） */
export type NetworkKind = 'wifi' | 'cellular' | 'ethernet' | 'unknown';

/**
 * 心情 / 报平安状态。
 * 复合编码进 speed 列的负值：speed = -(心情码*10 + 网络码)
 *  - 网络码（个位）：wifi=1, cellular=2, ethernet=3, unknown=4
 *  - 心情码（十位）：none=0, home=1, road=2, miss=3, ok=4, sos=5
 * 旧数据 speed=-1~-4 会解析为「无心情 + 对应网络」，完全兼容。
 */
export type MoodKind = 'none' | 'home' | 'road' | 'miss' | 'ok' | 'sos';

const NETWORK_CODE: Record<NetworkKind, number> = {
  wifi: 1,
  cellular: 2,
  ethernet: 3,
  unknown: 4,
};
const MOOD_CODE: Record<MoodKind, number> = {
  none: 0,
  home: 1,
  road: 2,
  miss: 3,
  ok: 4,
  sos: 5,
};
export const MOOD_META: Record<MoodKind, { emoji: string; label: string }> = {
  none: { emoji: '', label: '' },
  home: { emoji: '🏠', label: '到家啦' },
  road: { emoji: '🚗', label: '在路上' },
  miss: { emoji: '🥰', label: '想你了' },
  ok: { emoji: '😊', label: '我很好' },
  sos: { emoji: '🆘', label: '需要帮助' },
};

/** 心情+网络 复合编码为 speed 负值（用于上报） */
export function encodeNetworkMood(network: NetworkKind | null, mood: MoodKind | null): number | null {
  if (!network && (!mood || mood === 'none')) return null;
  const n = NETWORK_CODE[network ?? 'unknown'];
  const m = MOOD_CODE[mood ?? 'none'];
  return -(m * 10 + n);
}

/** 兼容旧调用：只编码网络（心情为 none） */
export function encodeNetworkSpeed(kind: NetworkKind): number {
  return -(MOOD_CODE.none * 10 + NETWORK_CODE[kind]);
}

export interface DecodedSpeed {
  network: NetworkKind | null;
  mood: MoodKind | null;
}
export function decodeSpeed(speed: number | null): DecodedSpeed {
  if (speed == null || speed >= 0) return { network: null, mood: null };
  const abs = Math.round(-speed);
  const netDigit = abs % 10;
  const moodDigit = Math.floor(abs / 10);
  const network = (Object.keys(NETWORK_CODE) as NetworkKind[]).find(
    (k) => NETWORK_CODE[k] === netDigit,
  ) ?? null;
  const mood = (Object.keys(MOOD_CODE) as MoodKind[]).find(
    (k) => MOOD_CODE[k] === moodDigit,
  ) ?? null;
  return { network, mood };
}

/** 兼容旧调用 */
export function decodeNetworkSpeed(speed: number | null): NetworkKind | null {
  return decodeSpeed(speed).network;
}
export function networkLabel(kind: NetworkKind | null): string {
  switch (kind) {
    case 'wifi': return 'WiFi';
    case 'cellular': return '移动数据';
    case 'ethernet': return '以太网';
    case 'unknown': return '未知网络';
    default: return '—';
  }
}

export interface LocationSample {
  latitude: number;
  longitude: number;
  accuracy: number | null;
  altitude: number | null;
  speed: number | null;
  batteryLevel: number | null;
  network: NetworkKind | null;
  recordedAt: number; // epoch ms
}

export interface StayState {
  latitude: number;
  longitude: number;
  placeName: string | null;
  startedAt: number;
  lastSeenAt: number;
  durationSeconds: number;
}

/** 给 UI / 小组件 / 通知共用的伴侣快照 */
export interface PartnerSnapshot {
  name: string;
  avatarEmoji: string;
  latitude: number;
  longitude: number;
  placeName: string | null;
  staySeconds: number;
  updatedAt: number; // epoch ms
  distanceMeters: number | null;
  batteryLevel: number | null;
  network: NetworkKind | null;
  mood: MoodKind | null;
  moodAt: number | null; // 心情设置时间（取带上该心情的那条位置记录时间）
  isLive: boolean;
}

/** 常用地点（到家/离开围栏） */
export interface Geofence {
  id: string;
  name: string;
  emoji: string;
  latitude: number;
  longitude: number;
  radius: number; // 米
}

/** 用户可开关的展示设置 */
export interface DisplaySettings {
  desktopWidget: boolean;
  lockScreenWidget: boolean;
  persistentNotification: boolean;
  shareMyLocation: boolean;
  enableGeocode: boolean;
  myName: string;
  myEmoji: string;
  dynamicIsland: boolean;     // iOS 灵动岛 / 锁屏实时活动显示
  // v64：唯一保留的通知——对方更新悄悄话
  whisperNotify: boolean;     // 对方写/改悄悄话时通知我
  // 提醒开关（v64 起已停用，保留字段兼容旧设置）
  alertOnStale: boolean;      // 失联提醒
  alertOnLowBattery: boolean; // 低电量提醒
  alertOnGeofence: boolean;   // 到家/离开提醒
  staleMinutes: number;       // 多久没更新算失联
  lowBatteryPercent: number;  // 低于多少电量提醒
}

export const DEFAULT_SETTINGS: DisplaySettings = {
  desktopWidget: true,
  lockScreenWidget: true,
  persistentNotification: true,
  shareMyLocation: true,
  enableGeocode: true,
  dynamicIsland: true,
  whisperNotify: true,
  myName: '我',
  myEmoji: '❤️',
  alertOnStale: true,
  alertOnLowBattery: true,
  alertOnGeofence: true,
  staleMinutes: 30,
  lowBatteryPercent: 20,
};

/** 配对错误码转成中文提示 */
export function mapPairError(message: string): string {
  switch (message) {
    case 'INVALID_CODE': return '邀请码不正确，请检查后重试';
    case 'SELF_PAIR': return '不能和自己配对哦';
    case 'ALREADY_PAIRED': return '你已经绑定伴侣了，请先解除配对';
    case 'TARGET_PAIRED': return '该邀请码对应的用户已绑定伴侣';
    case 'NOT_LOGGED_IN': return '登录状态异常，请重启 APP';
    default: return '配对失败：' + message;
  }
}
