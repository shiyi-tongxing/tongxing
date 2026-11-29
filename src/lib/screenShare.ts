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
  getScreenSharesByRequest,
  diagnoseScreenShare,
  type ScreenShareRow,
  type ScreenShareRequest,
} from './supabase';

const AUTO_KEY = 'tongxing.screenCapture.autoAccept';  // 授权一次免确认开关
const MAX_WIDTH = 720;
const QUALITY = 70;
// 原生截屏/授权卡住时，最多等多久就回执失败（避免请求方干等到超时）
const PERMISSION_TIMEOUT_MS = 20_000;
const CAPTURE_TIMEOUT_MS = 15_000;

/** 给 Promise 加超时：超时 reject，避免原生层静默挂起导致请求永不回执 */
function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(label + '超时')), ms);
    p.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); },
    );
  });
}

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

/** A 发起请求：返回 requestId，供订阅响应。
 *  注意：能否截屏取决于「对方」（被请求方）的设备，请求方无需也无法预知，
 *  因此这里不做任何本机能力检查——只要能写请求表即可。 */
export async function requestPartnerScreen(partnerId: string): Promise<string> {
  return createScreenShareRequest(partnerId);
}

/**
 * B 收到请求后：截屏并发送给对方。
 * 若未授权先弹系统授权（首次），之后会话内免确认。
 */
export async function captureAndSend(req: ScreenShareRequest): Promise<{ ok: boolean; error?: string }> {
  // 无论成功失败，都要给请求一个明确回执（declined），否则请求方会一直转圈等待。
  const fail = async (error: string): Promise<{ ok: boolean; error: string }> => {
    try { await respondScreenShareRequest(req.id, 'declined', error); } catch {}
    return { ok: false, error };
  };
  try {
    const enabled = await isScreenShareEnabled();
    if (!enabled) return fail('对方未开启截屏共享');

    let granted = await withTimeout(hasCapturePermission(), 8000, '检查截屏权限');
    if (!granted) {
      if (Platform.OS === 'android') {
        // 安卓 MediaProjection 授权必须在前台由用户主动点击触发；后台自动弹的系统框用户看不见，
        // 点不到就会一直超时。这里不再自动弹窗，直接回执明确引导去截屏页点「去授权」。
        return fail('安卓截屏授权已失效（App 重启或进程被清理），请打开「实时截屏」页点「去授权」，在系统弹窗点「立即开始」');
      }
      // iOS ReplayKit 截本 App 画面，前台请求时可直接授权 → 保留自动授权 + 超时兜底
      granted = await withTimeout(requestCapturePermission(), PERMISSION_TIMEOUT_MS, '截屏授权');
    }
    if (!granted) return fail('截屏授权被拒绝或未确认，请在弹窗点「立即开始」');

    const base64 = await withTimeout(captureScreen(MAX_WIDTH, QUALITY), CAPTURE_TIMEOUT_MS, '截屏');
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

/** 请求方轮询单个请求状态（含失败原因） */
export function fetchRequestStatus(
  id: string,
): Promise<{ status: 'pending' | 'accepted' | 'declined' | 'expired' | null; errorMsg?: string }> {
  return getScreenShareRequestStatus(id);
}

/** 请求方轮询新截图（兼容旧路径，依赖时钟，不推荐） */
export function fetchNewScreenShares(sinceIso: string): Promise<ScreenShareRow[]> {
  return getScreenSharesSince(sinceIso);
}

/** 请求方按 request_id 精确查图（推荐：不依赖客户端时钟） */
export function fetchScreenSharesByRequest(requestId: string): Promise<ScreenShareRow[]> {
  return getScreenSharesByRequest(requestId);
}

/** 诊断：请求状态 + 对应截图数量 */
export function diagnoseShare(requestId: string) {
  return diagnoseScreenShare(requestId);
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
