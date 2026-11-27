import * as Device from 'expo-device';
import { Platform } from 'react-native';

export type DeviceFamily = 'honor' | 'huawei' | 'xiaomi' | 'oppo' | 'vivo' | 'samsung' | 'other';

/**
 * 识别国产 ROM 家族。荣耀/华为的后台冻结最激进，需要专门引导用户加白名单。
 * 用 brand + manufacturer 双重判断，避免某些机型 brand 为空。
 */
export function detectDeviceFamily(): DeviceFamily {
  if (Platform.OS !== 'android') return 'other';
  const raw = `${Device.brand ?? ''} ${Device.manufacturer ?? ''}`.toUpperCase();
  if (raw.includes('HONOR')) return 'honor';
  if (raw.includes('HUAWEI') || raw.includes('HARMONY')) return 'huawei';
  if (raw.includes('XIAOMI') || raw.includes('REDMI') || raw.includes('MI')) return 'xiaomi';
  if (raw.includes('OPPO') || raw.includes('ONEPLUS') || raw.includes('REALME')) return 'oppo';
  if (raw.includes('VIVO') || raw.includes('IQQOO')) return 'vivo';
  if (raw.includes('SAMSUNG')) return 'samsung';
  return 'other';
}

export function deviceModelLabel(): string {
  const parts = [Device.brand, Device.modelName].filter(Boolean);
  return parts.join(' ') || '本机';
}

/** 是否需要显示国产 ROM 保活引导 */
export function needsKeepAliveGuide(): boolean {
  const family = detectDeviceFamily();
  return family === 'honor' || family === 'huawei' || family === 'xiaomi' || family === 'oppo' || family === 'vivo';
}
