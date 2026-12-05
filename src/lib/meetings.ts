/**
 * 见面记录（自动识别碰面 / 次数 / 时间 / 双方趣事 / 照片）——情侣云端共享。
 *
 * 设计要点：
 * - 一对情侣共享一行 JSON（couple_meetings），任一方写入另一方实时可见。
 * - 自动识别：当「我」与「TA」的距离进入 NEAR 米内，且距上次见面结束超过冷却时间，
 *   就自动新增一次见面（记录开始时间、地点）。两人持续待在一起不会重复计数；
 *   只有分开超过 FAR 米后再次靠近，才算下一次 —— 但每个自然日最多只记一条，
 *   同一天多次分开重逢不会重复计数（手动补记同样受限）。
 * - 状态机用 AsyncStorage 本地持久化，避免 App 重启后重复计数。
 * - 所有外部数据统一 sanitize，杜绝脏数据导致渲染崩溃。
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  getCoupleMeetings, saveCoupleMeetings, subscribeCoupleExtras,
  uploadMeetingPhoto, getMeetingPhotoUrl, deleteMeetingPhoto,
  getMyUserId as getAuthUserId,
} from './supabase';
import { getPartnerId } from './session';

const KEY = 'tongxing.meetings.v1';
const STATE_KEY = 'tongxing.meetings.state.v1';

/** 进入多少米算「见面」 */
export const MEET_NEAR_METERS = 100;
/** 分开超过多少米算「结束见面」（滞回，避免边界抖动反复计数） */
export const MEET_FAR_METERS = 200;
/** 同一次见面的最小间隔（分钟）：两次见面开始至少要隔这么久，防止 GPS 漂移重复计数 */
export const MEET_COOLDOWN_MINUTES = 30;

export interface MeetingPhoto {
  id: string;
  path: string;       // storage_path
  author: string;     // userId
  createdAt: number;  // epoch ms
}

export interface Meeting {
  id: string;
  startedAt: number;   // epoch ms
  endedAt: number | null;
  lat: number | null;
  lng: number | null;
  placeName: string | null;
  notes: Record<string, string>;  // userId -> 趣事文本（双方各自写，互相可见）
  photos: MeetingPhoto[];
}

export interface MeetingsData {
  meetings: Meeting[];
}

/** 自动检测状态：是否在见面中、最近一次开始时间 */
interface DetectState {
  together: boolean;
  lastStartedAt: number;
}

function uid(): string {
  return 'mt-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
}

function emptyData(): MeetingsData {
  return { meetings: [] };
}

/**
 * 判断两个时间戳是否属于同一个「本地自然日」。
 * 用设备本地时区的年月日，与界面展示的日期口径一致。
 */
function isSameLocalDay(a: number, b: number): boolean {
  const da = new Date(a);
  const db = new Date(b);
  return da.getFullYear() === db.getFullYear()
    && da.getMonth() === db.getMonth()
    && da.getDate() === db.getDate();
}

/** 某一天（默认今天）是否已经有见面记录 —— 每日只记一次的核心判定 */
export function hasMeetingOnDay(data: MeetingsData, at: number = Date.now()): boolean {
  return data.meetings.some((m) => isSameLocalDay(m.startedAt, at));
}

function sanitizePhoto(x: unknown): MeetingPhoto | null {
  if (!x || typeof x !== 'object') return null;
  const r = x as Record<string, unknown>;
  const path = typeof r.path === 'string' ? r.path : '';
  if (!path) return null;
  return {
    id: typeof r.id === 'string' && r.id ? r.id : uid(),
    path,
    author: typeof r.author === 'string' ? r.author : '',
    createdAt: typeof r.createdAt === 'number' && Number.isFinite(r.createdAt) ? r.createdAt : Date.now(),
  };
}

function sanitizeMeeting(x: unknown): Meeting | null {
  if (!x || typeof x !== 'object') return null;
  const r = x as Record<string, unknown>;
  const startedAt = typeof r.startedAt === 'number' && Number.isFinite(r.startedAt)
    ? r.startedAt
    : (typeof r.startedAt === 'string' ? Date.parse(r.startedAt) : NaN);
  if (!Number.isFinite(startedAt)) return null;
  const notes: Record<string, string> = {};
  if (r.notes && typeof r.notes === 'object' && !Array.isArray(r.notes)) {
    for (const [k, v] of Object.entries(r.notes as Record<string, unknown>)) {
      if (typeof v === 'string' && v) notes[k] = v;
    }
  }
  const photos: MeetingPhoto[] = [];
  if (Array.isArray(r.photos)) {
    for (const raw of r.photos) {
      const p = sanitizePhoto(raw);
      if (p) photos.push(p);
    }
  }
  const endedAt = typeof r.endedAt === 'number' && Number.isFinite(r.endedAt)
    ? r.endedAt
    : (typeof r.endedAt === 'string' && r.endedAt ? Date.parse(r.endedAt) : null);
  return {
    id: typeof r.id === 'string' && r.id ? r.id : uid(),
    startedAt,
    endedAt: Number.isFinite(endedAt as number) ? endedAt : null,
    lat: typeof r.lat === 'number' && Number.isFinite(r.lat) ? r.lat : null,
    lng: typeof r.lng === 'number' && Number.isFinite(r.lng) ? r.lng : null,
    placeName: typeof r.placeName === 'string' ? r.placeName : null,
    notes,
    photos,
  };
}

function sanitize(x: unknown): MeetingsData {
  const o = (x && typeof x === 'object') ? x as Record<string, unknown> : {};
  const arrRaw = Array.isArray(o.meetings) ? o.meetings : [];
  const meetings: Meeting[] = [];
  for (const raw of arrRaw) {
    const m = sanitizeMeeting(raw);
    if (m) meetings.push(m);
  }
  meetings.sort((a, b) => b.startedAt - a.startedAt);
  return { meetings };
}

// ---------- 本地读写 ----------

export async function loadMeetings(): Promise<MeetingsData> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    return sanitize(raw ? JSON.parse(raw) : emptyData());
  } catch {
    return emptyData();
  }
}

async function saveLocal(data: MeetingsData): Promise<void> {
  const clean = sanitize(data);
  await AsyncStorage.setItem(KEY, JSON.stringify(clean));
}

/** 写本地并等待云端同步完成 */
async function persist(data: MeetingsData): Promise<MeetingsData> {
  const clean = sanitize(data);
  await saveLocal(clean);
  await saveCoupleMeetings(clean as unknown as Record<string, unknown>);
  return clean;
}

export async function syncMeetingsFromCloud(force = false): Promise<MeetingsData | null> {
  void force;
  const remote = await getCoupleMeetings();
  if (!remote) return null;
  const payload = (remote.data && typeof remote.data === 'object') ? remote.data : remote;
  const clean = sanitize(payload);
  await saveLocal(clean);
  return clean;
}

export function subscribeMeetings(onChange: (data: MeetingsData) => void): () => void {
  return subscribeCoupleExtras((table) => {
    if (table !== 'meetings') return;
    void syncMeetingsFromCloud().then((d) => { if (d) onChange(d); }).catch(() => {});
  });
}

// ---------- 检测状态 ----------

async function loadState(): Promise<DetectState> {
  try {
    const raw = await AsyncStorage.getItem(STATE_KEY);
    const o = raw ? JSON.parse(raw) : null;
    if (o && typeof o === 'object') {
      return {
        together: o.together === true,
        lastStartedAt: typeof o.lastStartedAt === 'number' && Number.isFinite(o.lastStartedAt) ? o.lastStartedAt : 0,
      };
    }
  } catch {}
  return { together: false, lastStartedAt: 0 };
}

async function saveState(s: DetectState): Promise<void> {
  try { await AsyncStorage.setItem(STATE_KEY, JSON.stringify(s)); } catch {}
}

export interface DetectionInput {
  distanceMeters: number | null;
  lat: number | null;
  lng: number | null;
  placeName: string | null;
  isLive: boolean;
}

/**
 * 根据当前与伴侣的距离，推进见面检测状态机。
 * 返回 { created: boolean, data: MeetingsData } —— created 表示本次是否新增了一次见面。
 * 只在「进入 NEAR 且此前不在见面中且冷却已过」时新增；分开超过 FAR 后重置 together。
 */
export async function evaluateMeeting(input: DetectionInput): Promise<{ created: boolean; data: MeetingsData }> {
  let data = await loadMeetings();
  const state = await loadState();
  const now = Date.now();
  const d = input.distanceMeters;

  // 距离不可用 / 对方位置过期：不推进状态，避免误判。
  if (d == null || !Number.isFinite(d) || !input.isLive) {
    return { created: false, data };
  }

  if (d <= MEET_NEAR_METERS) {
    // 已进入近距离
    if (state.together) {
      // 已在见面中，持续贴在一起不重复计数
      return { created: false, data };
    }
    // 距上次见面开始不足冷却时间：不重复计数（防止 GPS 抖动 / 短暂分开）
    if (state.lastStartedAt > 0 && now - state.lastStartedAt < MEET_COOLDOWN_MINUTES * 60_000) {
      await saveState({ together: true, lastStartedAt: state.lastStartedAt });
      return { created: false, data };
    }
    // 每日只记一次：今天已有见面记录（不论是否手动补记、不论是否已结束）→ 不再新增。
    // 注意这里用「见面开始时间」归到自然日，跨 midnight 的见面算在开始那天，符合直觉。
    if (hasMeetingOnDay(data, now)) {
      await saveState({ together: true, lastStartedAt: state.lastStartedAt });
      return { created: false, data };
    }
    // 新增一次见面
    const meeting: Meeting = {
      id: uid(),
      startedAt: now,
      endedAt: null,
      lat: input.lat,
      lng: input.lng,
      placeName: input.placeName,
      notes: {},
      photos: [],
    };
    const next = sanitize({ meetings: [meeting, ...data.meetings] });
    data = await persist(next);
    await saveState({ together: true, lastStartedAt: now });
    return { created: true, data };
  }

  if (d >= MEET_FAR_METERS) {
    // 已分开足够远：结束当前见面（标记 endedAt），并重置状态机以便下次计数
    if (state.together) {
      const meetings = data.meetings.map((m) =>
        m.endedAt == null ? { ...m, endedAt: now } : m,
      );
      data = await persist({ meetings });
    }
    await saveState({ together: false, lastStartedAt: state.lastStartedAt });
    return { created: false, data };
  }

  // 处于滞回区间（NEAR~FAR）：保持现状
  return { created: false, data };
}

// ---------- 手动编辑 ----------

/** 手动补记一次见面（用于自动识别漏判时）。每日只记一次：今天已有记录则原样返回。 */
export async function addMeetingManual(lat: number | null, lng: number | null, placeName: string | null): Promise<MeetingsData> {
  const data = await loadMeetings();
  if (hasMeetingOnDay(data)) return data;
  const meeting: Meeting = {
    id: uid(),
    startedAt: Date.now(),
    endedAt: null,
    lat, lng, placeName,
    notes: {},
    photos: [],
  };
  const next = await persist(sanitize({ meetings: [meeting, ...data.meetings] }));
  await saveState({ together: true, lastStartedAt: meeting.startedAt });
  return next;
}

/** 写「我」的趣事（只改自己 key，不动对方的） */
export async function setMyNote(data: MeetingsData, meetingId: string, text: string): Promise<MeetingsData> {
  const myId = (await getAuthUserId().catch(() => null)) || '__me__';
  const meetings = data.meetings.map((m) =>
    m.id === meetingId ? { ...m, notes: { ...m.notes, [myId]: text } } : m,
  );
  return persist({ meetings });
}

/** 获取我的 userId（用于区分趣事是谁写的） */
export async function getMyId(): Promise<string> {
  return (await getAuthUserId().catch(() => null)) || '__me__';
}

/** 获取对方 userId */
export async function getPartnerUserId(): Promise<string> {
  return (await getPartnerId().catch(() => null)) || '__partner__';
}

/** 给某次见面添加一张照片：先上传拿 storage_path，再写入记录 */
export async function addMeetingPhoto(data: MeetingsData, meetingId: string, base64Jpeg: string): Promise<MeetingsData> {
  const author = await getMyId();
  const path = await uploadMeetingPhoto(base64Jpeg);
  const photo: MeetingPhoto = { id: uid(), path, author, createdAt: Date.now() };
  const meetings = data.meetings.map((m) =>
    m.id === meetingId ? { ...m, photos: [...m.photos, photo] } : m,
  );
  try {
    return await persist({ meetings });
  } catch (e) {
    // 写入记录失败则清理已上传的孤儿图片
    void deleteMeetingPhoto(path);
    throw e;
  }
}

/** 删除某次见面的照片（同时删云端记录与存储文件） */
export async function removeMeetingPhoto(data: MeetingsData, meetingId: string, photoId: string): Promise<MeetingsData> {
  const target = data.meetings.find((m) => m.id === meetingId);
  const photo = target?.photos.find((p) => p.id === photoId);
  const meetings = data.meetings.map((m) =>
    m.id === meetingId ? { ...m, photos: m.photos.filter((p) => p.id !== photoId) } : m,
  );
  const next = await persist({ meetings });
  if (photo) void deleteMeetingPhoto(photo.path);
  return next;
}

/** 删除整条见面记录（含其照片） */
export async function removeMeeting(data: MeetingsData, meetingId: string): Promise<MeetingsData> {
  const target = data.meetings.find((m) => m.id === meetingId);
  const meetings = data.meetings.filter((m) => m.id !== meetingId);
  const next = await persist({ meetings });
  for (const p of target?.photos ?? []) void deleteMeetingPhoto(p.path);
  return next;
}

/** 批量取照片签名 URL（并发，失败返回 null 占位） */
export async function resolvePhotoUrls(photos: MeetingPhoto[]): Promise<Record<string, string | null>> {
  const entries = await Promise.all(
    photos.map(async (p) => [p.id, await getMeetingPhotoUrl(p.path).catch(() => null)] as const),
  );
  const out: Record<string, string | null> = {};
  for (const [id, url] of entries) out[id] = url;
  return out;
}

/** ---------- 展示辅助 ---------- */

export function formatMeetingDate(ms: number): string {
  const d = new Date(ms);
  const week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()];
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${week} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function formatMeetingDuration(start: number, end: number | null): string {
  const e = end ?? Date.now();
  const mins = Math.max(0, Math.floor((e - start) / 60000));
  if (mins < 1) return '刚刚见面';
  if (mins < 60) return `待了 ${mins} 分钟`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `待了 ${h} 小时 ${m} 分钟` : `待了 ${h} 小时`;
}
