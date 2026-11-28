/**
 * 实时截屏共享业务编排。
 *
 * 流程（A 想看 B 的屏幕）：
 *  1. A 调 requestScreen() → 云端插 pending 请求 → Realtime 推给 B
 *  2. B 端 ScreenSharePage 收到请求 → 若已授权直接截屏；否则提示授权一次
 *  3. B 调 captureAndSend(request) → 原生截屏 → 上传 Storage → 写 screen_shares → 请求标记 accepted
 *  4. A 端收到 screen_shares 事件 → 拿签名 URL → 显示图片
 *
 * 隐私：所有请求都需 B 端设备在场并自动/手动响应；B 可随时在设置里关闭「允许截屏」开关。
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import {
  captureScreen,
  hasCapturePermission,
  requestCapturePermission,
  isCaptureAvailable,
  captureScopeLabel,
  releaseCapture,
} from './nativeScreenCapture';
import {
  createScreenShareRequest,
  respondScreenShareRequest,
  uploadScreenShot,
  sendScreenShot,
  getLatestScreenShare,
  getScreenShotUrl,
  setCurrentUserIdCache,
  getMyUserId,
  subscribeScreenShares,
  subscribeScreenRequests,
  subscribeRequestResponse,
  expireOldRequests,
  getMyPendingScreenRequests,
  getScreenShareRequestStatus,
  getScreenSharesSince,
  type ScreenShareRow,
  type ScreenShareRequest,
} from './supabase';

const AUTO_KEY = 'tongxing.screenCapture.autoAccept';  // 授权一次免确认开关
const MAX_WIDTH = 720;
const QUALITY = 70;

/** 是否允许对方请求截屏（本机总开关） */
export async function isScreenShareEnabled(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(AUTO_KEY)) === '1';
  } catch {
    return false;
  }
}

export async function setScreenShareEnabled(enabled: boolean): Promise<void> {
  await AsyncStorage.setItem(AUTO_KEY, enabled ? '1' : '0');
}

/** 初始化：缓存当前用户 id，供订阅函数使用 */
export async function initScreenShare(): Promise<void> {
  const id = await getMyUserId();
  setCurrentUserIdCache(id);
  void expireOldRequests().catch(() => {});
}

/** A 发起请求：返回 requestId，供订阅响应 */
export async function requestPartnerScreen(partnerId: string): Promise<string> {
  const available = await isCaptureAvailable();
  if (!available) throw new Error('对方需升级到支持截屏的新版本');
  return createScreenShareRequest(partnerId);
}

/**
 * B 收到请求后：截屏并发送给对方。
 * 若未授权先弹系统授权（首次），之后会话内免确认。
 */
export async function captureAndSend(req: ScreenShareRequest): Promise<{ ok: boolean; error?: string }> {
  // 无论成功失败，都要给请求一个明确回执（declined），否则请求方会一直转圈等待。
  const fail = async (error: string): Promise<{ ok: boolean; error: string }> => {
    try { await respondScreenShareRequest(req.id, 'declined'); } catch {}
    return { ok: false, error };
  };
  try {
    const enabled = await isScreenShareEnabled();
    if (!enabled) return fail('对方未开启截屏共享');

    let granted = await hasCapturePermission();
    if (!granted) {
      granted = await requestCapturePermission();
    }
    if (!granted) return fail('截屏授权被拒绝');

    const base64 = await captureScreen(MAX_WIDTH, QUALITY);
    if (!base64) return fail('截屏失败，未获取到画面');
    const path = await uploadScreenShot(base64);
    await sendScreenShot(req.requester_id, path, req.id);
    await respondScreenShareRequest(req.id, 'accepted');
    return { ok: true };
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }
}

/** 明确拒绝请求（开关关闭时回执，避免请求方一直等待） */
export async function respondDecline(id: string): Promise<void> {
  try { await respondScreenShareRequest(id, 'declined'); } catch {}
}

/** 切回前台主动拉：发给我的 pending 请求（覆盖 Realtime 后台断连） */
export function fetchMyPendingRequests(): Promise<ScreenShareRequest[]> {
  return getMyPendingScreenRequests();
}

/** 请求方轮询单个请求状态 */
export function fetchRequestStatus(
  id: string,
): Promise<'pending' | 'accepted' | 'declined' | 'expired' | null> {
  return getScreenShareRequestStatus(id);
}

/** 请求方轮询新截图 */
export function fetchNewScreenShares(sinceIso: string): Promise<ScreenShareRow[]> {
  return getScreenSharesSince(sinceIso);
}

/** 拿最新一张对方发来的截屏的可显示 URL */
export async function loadLatestIncoming(): Promise<{ row: ScreenShareRow; url: string } | null> {
  const row = await getLatestScreenShare();
  if (!row) return null;
  const url = await getScreenShotUrl(row.storage_path);
  if (!url) return null;
  return { row, url };
}

/** 拿指定记录的签名 URL */
export async function resolveScreenUrl(path: string): Promise<string | null> {
  return getScreenShotUrl(path);
}

/** 订阅新截屏（A 收图） */
export function onIncomingScreen(onNew: (row: ScreenShareRow) => void): () => void {
  return subscribeScreenShares(onNew);
}

/** 订阅截屏请求（B 收请求） */
export function onScreenRequest(onReq: (req: ScreenShareRequest) => void): () => void {
  return subscribeScreenRequests(onReq);
}

/** 订阅请求响应（A 等待 B 接受/拒绝） */
export function onRequestResponse(
  requestId: string,
  cb: (status: 'accepted' | 'declined' | 'expired') => void,
): () => void {
  return subscribeRequestResponse(requestId, cb);
}

/** 重新授权：释放会话，下次 capture 重新弹窗 */
export function resetCapturePermission(): void {
  releaseCapture();
}

export function platformCaptureNote(): string {
  return Platform.OS === 'android'
    ? '安卓可截取整个屏幕（需授权一次）'
    : 'iPhone 只能截本 App 画面（iOS 系统限制）';
}

export { captureScopeLabel };
export type { ScreenShareRow, ScreenShareRequest };
