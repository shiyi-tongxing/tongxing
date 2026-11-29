/**
 * 原生截屏桥接封装。
 * - 安卓：ScreenCapture 模块，MediaProjection 截整屏（含其他 App）
 * - iOS：ScreenCaptureBridge 模块，ReplayKit 截本 App 界面（系统限制，无法截其他 App）
 *
 * 两端统一暴露：isAvailable / hasPermission / requestPermission / capture / release。
 * capture 返回 JPEG 的 base64 字符串。
 */
import { NativeModules, Platform } from 'react-native';

interface CaptureNative {
  isAvailable(): Promise<boolean>;
  hasPermission(): Promise<boolean>;
  requestPermission(): Promise<boolean>;
  capture(maxWidth: number, quality: number): Promise<string>;
  getLastCaptureError?(): Promise<string>;
  getCrashLog?(): Promise<string>;
  clearCrashLog?(): void;
  release?(): void;
  releaseSession?(): void;
  warmUp?(): Promise<boolean>;
  syncConfig?(
    url: string, anonKey: string, accessToken: string, refreshToken: string,
    myUserId: string, partnerId: string, enabled: boolean, partnerName: string,
  ): void;
  setAutoEnabled?(enabled: boolean): void;
  kickPolling?(): void;
  getTokens?(): Promise<string>;
}

const AndroidMod = (NativeModules as any)?.ScreenCapture as CaptureNative | undefined;
const IosMod = (NativeModules as any)?.ScreenCaptureBridge as CaptureNative | undefined;

function mod(): CaptureNative | undefined {
  return Platform.OS === 'android' ? AndroidMod : IosMod;
}

/** 当前平台是否具备原生截屏能力（新包才有；旧包返回 false） */
export async function isCaptureAvailable(): Promise<boolean> {
  const m = mod();
  if (!m) return false;
  try {
    return await m.isAvailable();
  } catch {
    return false;
  }
}

/** 是否已获得截屏授权（进程内会话） */
export async function hasCapturePermission(): Promise<boolean> {
  const m = mod();
  if (!m) return false;
  try {
    return await m.hasPermission();
  } catch {
    return false;
  }
}

/** 请求截屏授权（首次会弹系统对话框） */
export async function requestCapturePermission(): Promise<boolean> {
  const m = mod();
  if (!m) return false;
  try {
    return await m.requestPermission();
  } catch {
    return false;
  }
}

/** 截取屏幕，返回 JPEG base64。maxWidth 控制宽度，quality 0-100 */
export async function captureScreen(maxWidth = 720, quality = 70): Promise<string> {
  const m = mod();
  if (!m) throw new Error('当前安装包不支持截屏，请升级到最新版');
  const b64 = await m.capture(maxWidth, quality);
  if (!b64 || typeof b64 !== 'string') throw new Error('截屏返回为空');
  return b64;
}

/** 读取最近一次授权/截屏失败的真实原因（安卓原生透传；iOS 返回空） */
export async function getCaptureLastError(): Promise<string> {
  const m = mod();
  if (!m || typeof m.getLastCaptureError !== 'function') return '';
  try {
    return (await m.getLastCaptureError()) || '';
  } catch {
    return '';
  }
}

/** 读取崩溃日志（安卓，诊断闪退用）；无日志返回空串 */
export async function getCrashLog(): Promise<string> {
  const m = mod() as any;
  if (!m || typeof m.getCrashLog !== 'function') return '';
  try {
    return (await m.getCrashLog()) || '';
  } catch {
    return '';
  }
}

/** 清除崩溃日志 */
export function clearCrashLog(): void {
  try {
    const m = mod() as any;
    if (m && typeof m.clearCrashLog === 'function') m.clearCrashLog();
  } catch {}
}

/** 预热常驻截屏服务与投影（App 冷启动 / 进入截屏页时调用，进程存活期间免授权） */
export async function warmUpCapture(): Promise<boolean> {
  const m = mod() as any;
  if (!m || typeof m.warmUp !== 'function') return false;
  try {
    return !!(await m.warmUp());
  } catch {
    return false;
  }
}

/** v53：把 Supabase 配置与会话凭证同步给原生常驻服务（仅安卓） */
export function syncNativeConfig(cfg: {
  url: string;
  anonKey: string;
  accessToken: string;
  refreshToken: string;
  myUserId: string;
  partnerId: string;
  enabled: boolean;
  partnerName: string;
}): void {
  try {
    const m = mod() as any;
    if (m && typeof m.syncConfig === 'function') {
      m.syncConfig(
        cfg.url, cfg.anonKey, cfg.accessToken, cfg.refreshToken,
        cfg.myUserId, cfg.partnerId, cfg.enabled, cfg.partnerName,
      );
    }
  } catch {}
}

/** v53：同步「允许共享」开关给原生 */
export function setNativeAutoEnabled(enabled: boolean): void {
  try {
    const m = mod() as any;
    if (m && typeof m.setAutoEnabled === 'function') m.setAutoEnabled(enabled);
  } catch {}
}

/** v53：从原生读取已被续期过的最新凭证（JSON 字符串），失败返回 null */
export async function getNativeTokens(): Promise<{
  accessToken: string; refreshToken: string; myUserId: string;
} | null> {
  try {
    const m = mod() as any;
    if (!m || typeof m.getTokens !== 'function') return null;
    const raw = await m.getTokens();
    if (!raw) return null;
    const o = JSON.parse(raw);
    if (!o.accessToken || !o.refreshToken) return null;
    return { accessToken: o.accessToken, refreshToken: o.refreshToken, myUserId: o.myUserId || '' };
  } catch {
    return null;
  }
}

/** v53：授权成功后主动踢一次原生轮询，让本次授权立即生效 */
export function kickNativePolling(): void {
  try {
    const m = mod() as any;
    if (m && typeof m.kickPolling === 'function') m.kickPolling();
  } catch {}
}

/** 释放截屏会话（重新授权时用） */
export function releaseCapture(): void {
  try {
    const m = mod() as any;
    if (!m) return;
    if (typeof m.releaseSession === 'function') m.releaseSession();
    else if (typeof m.release === 'function') m.release();
  } catch {}
}

/** 平台提示文案（iOS 只能截本 App 画面） */
export function captureScopeLabel(): string {
  return Platform.OS === 'android'
    ? '截取整个手机屏幕'
    : '截取本 App 界面（iOS 系统限制）';
}
