import { Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system';
import {
  setLockScreenBackground,
  clearLockScreenBackground,
  getLockScreenBgVersion,
  isLiveActivityAvailable,
} from './liveActivity';

/** 最近一次设置背景图失败的真实原因，供 UI 精确展示（避免笼统的「设置失败」） */
let lastError = '';
export function getLastLockScreenBgError(): string {
  return lastError;
}

/**
 * 从图片 uri 读取 base64。
 * 关键：expo-image-picker 在 iOS 上 allowsEditing:true 时，返回的 asset.base64
 * 经常为空（编辑后的图是临时文件），导致之前直接判断 asset.base64 失败、弹「设置失败」。
 * 这里统一从 uri 读，兼容 expo-file-system 新旧 API。
 */
async function readBase64(uri: string): Promise<string | null> {
  const fs = FileSystem as any;
  try {
    if (typeof fs.readAsStringAsync === 'function') {
      const enc = fs.EncodingType?.Base64 ?? 'base64';
      const v = await fs.readAsStringAsync(uri, { encoding: enc });
      if (v) return v;
    }
  } catch {}
  try {
    if (typeof fs.File === 'function') {
      const file = new fs.File(uri);
      const v = await file.base64();
      if (v) return v;
    }
  } catch {}
  return null;
}

/** 选图并设置锁屏卡片背景图；返回是否成功。取消返回 null。 */
export async function pickLockScreenBackground(): Promise<boolean | null> {
  lastError = '';
  if (Platform.OS !== 'ios') {
    lastError = '仅 iOS 支持锁屏背景图';
    return false;
  }
  if (!isLiveActivityAvailable()) {
    lastError = '灵动岛原生模块不可用，请确认已升级到最新版并重新侧载安装';
    return false;
  }

  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) {
    lastError = '未获得相册访问权限，请在系统设置里允许「同行」访问相册';
    return false;
  }

  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing: true,
    aspect: [16, 9],
    quality: 0.72,
    base64: true,
  });

  if (result.canceled) return null;
  const asset = result.assets?.[0];
  if (!asset?.uri) {
    lastError = '无法读取所选照片';
    return false;
  }
  // 优先用 asset.base64，为空则从 uri 读（修复 iOS 编辑后 base64 丢失）
  const base64 = asset.base64 || (await readBase64(asset.uri));
  if (!base64) {
    lastError = '照片数据读取失败，请换一张照片重试';
    return false;
  }
  try {
    return await setLockScreenBackground(base64);
  } catch (e) {
    lastError = e instanceof Error ? e.message : String(e);
    return false;
  }
}

/** 清除背景图，恢复默认深色卡片 */
export async function removeLockScreenBackground(): Promise<boolean> {
  if (Platform.OS !== 'ios') return false;
  return clearLockScreenBackground();
}

/** 当前是否已设置自定义背景图 */
export async function hasLockScreenBackground(): Promise<boolean> {
  if (Platform.OS !== 'ios') return false;
  return (await getLockScreenBgVersion()) > 0;
}
