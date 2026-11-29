import { Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import {
  setLockScreenBackground,
  clearLockScreenBackground,
  getLockScreenBgVersion,
  isLiveActivityAvailable,
} from './liveActivity';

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
  if (!asset?.base64) return false;
  return setLockScreenBackground(asset.base64);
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
