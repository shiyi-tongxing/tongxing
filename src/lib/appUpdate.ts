import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform, Linking, NativeModules, NativeEventEmitter } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { supabase } from './supabase';
import { APP_VERSION_CODE } from './appVersion';

/**
 * 新版本提示（v76）。
 * 不用系统通知——用户已要求删除全部通知功能，只在 APP 内弹窗。
 * 版本源双保险：① Supabase app_versions 表（anon 可读）；② GitHub 仓库 version.json 经 CDN。
 * 降级策略：读不到 / 表没建 / 断网 → 静默不提示，绝不报错打扰。
 */

const KEY_IGNORED = 'tongxing.update.ignored.v1';
const KEY_LAST_SHOWN = 'tongxing.update.lastShown.v1';
const CHECK_INTERVAL = 12 * 60 * 60 * 1000; // 12 小时内不重复弹同一版本
// v80：去掉 @main——jsDelivr 对 @分支 引用的缓存 purge 无效，会长期卡在旧版本；
// 不带 @main 的默认分支路径 purge 正常、可随时清缓存强制刷新。
const VERSION_JSON_URL = 'https://cdn.jsdelivr.net/gh/shiyi-tongxing/tongxing/version.json';

export interface UpdateInfo {
  versionCode: number;
  versionLabel: string;
  changelog: string;
  downloadUrl: string;
  extractCode: string;
  force: boolean;
}

interface RemoteVersion {
  version_code: number;
  version_label?: string;
  min_supported_code?: number;
  changelog?: string;
  download_url: string;
  extract_code?: string;
  platform?: string;
}

async function readRemote(): Promise<RemoteVersion | null> {
  // ① Supabase 表（最可控）
  try {
    const { data, error } = await supabase
      .from('app_versions')
      .select('*')
      .eq('platform', Platform.OS === 'ios' ? 'ios' : 'android')
      .maybeSingle();
    if (!error && data && typeof (data as RemoteVersion).version_code === 'number') {
      return data as RemoteVersion;
    }
  } catch {}
  // ② CDN 上的 version.json（无需建表也能用）
  try {
    const resp = await fetch(`${VERSION_JSON_URL}?t=${Date.now()}`, { cache: 'no-store' });
    if (resp.ok) {
      const all = await resp.json();
      const key = Platform.OS === 'ios' ? 'ios' : 'android';
      const v = all?.[key];
      if (v && typeof v.version_code === 'number') return v as RemoteVersion;
    }
  } catch {}
  return null;
}

function toInfo(v: RemoteVersion): UpdateInfo | null {
  const code = Number(v.version_code);
  if (!Number.isFinite(code) || code <= APP_VERSION_CODE) return null;
  const min = Number(v.min_supported_code ?? 1);
  return {
    versionCode: code,
    versionLabel: v.version_label || `v${code}`,
    changelog: typeof v.changelog === 'string' ? v.changelog : '',
    downloadUrl: typeof v.download_url === 'string' ? v.download_url : '',
    extractCode: typeof v.extract_code === 'string' && v.extract_code ? v.extract_code : '5201',
    force: Number.isFinite(min) && APP_VERSION_CODE < min,
  };
}

/** 检查是否有新版本。返回 null 表示不提示（离线 / 已是最新 / 已忽略 / 12h 内弹过）。 */
export async function checkForUpdate(): Promise<UpdateInfo | null> {
  // 当前仍在侧载分发阶段（用户决定暂不上架 TestFlight），iOS 与 Android 一样走网盘更新提示，
  // 保证侧载用户能收到新版本通知。将来上架 TestFlight 时，取消下面这行的注释即可：
  // iOS 更新由 TestFlight App 自身管理，不再弹网盘 / 侧载提示。
  // if (Platform.OS === 'ios') return null;
  let info: UpdateInfo | null = null;
  try {
    const remote = await readRemote();
    if (remote) info = toInfo(remote);
  } catch {}
  if (!info) return null;
  // 强制升级不受节流 / 忽略影响
  if (info.force) return info;
  try {
    const ignored = Number((await AsyncStorage.getItem(KEY_IGNORED)) ?? 0);
    if (ignored >= info.versionCode) return null;
    const lastShown = Number((await AsyncStorage.getItem(KEY_LAST_SHOWN)) ?? 0);
    if (Date.now() - lastShown < CHECK_INTERVAL) return null;
    await AsyncStorage.setItem(KEY_LAST_SHOWN, String(Date.now()));
  } catch {}
  return info;
}

/** 用户点「以后再说」：记住该版本，之后不再弹（新版本出现仍会弹）。 */
export async function ignoreUpdate(versionCode: number): Promise<void> {
  try { await AsyncStorage.setItem(KEY_IGNORED, String(versionCode)); } catch {}
}

/**
 * 构造下载链接。
 * v96：GitHub Release 直链无需提取码，去掉 ?pwd= 拼接——
 * 旧的 ?pwd=5201 会让直链在 iOS Safari 打开时“没反应”。
 */
export function buildDownloadUrl(info: UpdateInfo): string {
  return info.downloadUrl || '';
}

/**
 * 打开网盘下载页。
 * v81 修复“点更新没反应”：
 *  1) 先把下载链接复制到剪贴板——即使外部浏览器拉起失败，用户也能手动粘贴下载；
 *  2) 用 canOpenURL 预判，能打开就打开；
 *  3) 返回是否成功拉起外部链接，让弹窗给出明确反馈，绝不静默失败。
 */
export async function openUpdateDownload(info: UpdateInfo): Promise<boolean> {
  const url = buildDownloadUrl(info);
  if (!url) return false;
  // 兜底：无论能否拉起浏览器，都把纯净直链写进剪贴板
  try {
    await Clipboard.setStringAsync(url);
  } catch {}
  try {
    const canOpen = await Linking.canOpenURL(url);
    if (!canOpen) return false;
    await Linking.openURL(url);
    return true;
  } catch {
    return false;
  }
}

/** 安卓原生更新模块 */
function getApkUpdater(): any | null {
  if (Platform.OS !== 'android') return null;
  return (NativeModules as any)?.ApkUpdater ?? null;
}

/** 是否支持应用内一键更新（安卓且原生模块已编入） */
export function canInstallInApp(): boolean {
  return getApkUpdater() != null;
}

export interface DownloadProgress {
  progress: number;
  downloaded: number;
  total: number;
}

/** 监听下载进度，返回取消监听函数 */
export function onDownloadProgress(cb: (p: DownloadProgress) => void): () => void {
  const mod = getApkUpdater();
  if (!mod) return () => {};
  try {
    const emitter = new NativeEventEmitter(mod);
    const sub = emitter.addListener('onDownloadProgress', (e: DownloadProgress) => {
      if (e && typeof e.progress === 'number') cb(e);
    });
    return () => { try { sub.remove(); } catch {} };
  } catch {
    return () => {};
  }
}

/**
 * 安卓应用内一键更新：下载 APK 完成后直接拉起系统安装器。
 * 成功 resolve(true)（会打开安装界面）；失败抛错由调用方提示。
 */
export async function downloadAndInstallApk(info: UpdateInfo): Promise<boolean> {
  const mod = getApkUpdater();
  if (!mod) throw new Error('当前版本不支持应用内更新，请改用浏览器下载');
  const fallbackUrl = typeof info.downloadUrl === 'string' ? info.downloadUrl : '';
  if (!fallbackUrl) throw new Error('下载地址无效');

  // v99：优先走 Supabase CDN 的 gzip 压缩包（约 30MB，国内 3MB/s）。
  // 原生模块下载 .gz 后会自动解压成 APK 再安装；失败则回退到原下载链接。
  const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL || '';
  const fastUrl = supabaseUrl
    ? `${supabaseUrl}/storage/v1/object/public/releases/tongxing-v${info.versionCode}.apk.gz`
    : '';
  const fileName = `tongxing-v${info.versionCode}.apk.gz`;

  if (fastUrl) {
    try {
      const result = await mod.downloadAndInstall(fastUrl, fileName);
      return !!result;
    } catch (e) {
      // 高速源失败（如该版本未上传压缩包），回退到浏览器/原链接
      console.warn('[update] 高速源下载失败，回退原链接', e);
    }
  }
  // 回退：用原下载链接，文件名不带 .gz（原生模块不解压）
  const result = await mod.downloadAndInstall(fallbackUrl, `tongxing-v${info.versionCode}.apk`);
  return !!result;
}
