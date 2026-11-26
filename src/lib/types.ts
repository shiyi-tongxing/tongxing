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

export interface LocationSample {
  latitude: number;
  longitude: number;
  accuracy: number | null;
  altitude: number | null;
  speed: number | null;
  batteryLevel: number | null;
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
  isLive: boolean;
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
}

export const DEFAULT_SETTINGS: DisplaySettings = {
  desktopWidget: true,
  lockScreenWidget: true,
  persistentNotification: true,
  shareMyLocation: true,
  enableGeocode: true,
  myName: '我',
  myEmoji: '❤️',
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
