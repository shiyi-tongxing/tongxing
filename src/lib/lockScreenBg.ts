import { Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system';
import {
  setLockScreenBackground,
  clearLockScreenBackground,
  getLockScreenBgVersion,
  isLiveActivityAvailable,
} from './liveActivity';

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
  if (Platform.OS !== 'ios' || !isLiveActivityAvailable()) return false;

  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) {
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
  if (!asset?.uri) return false;
  // 优先用 asset.base64，为空则从 uri 读（修复 iOS 编辑后 base64 丢失）
  const base64 = asset.base64 || (await readBase64(asset.uri));
  if (!base64) return false;
  return setLockScreenBackground(base64);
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
