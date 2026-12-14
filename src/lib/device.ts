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

export interface DeviceReport {
  family: DeviceFamily;
  brand: string;
  manufacturer: string;
  model: string;         // 商业型号名，如 "PKW110" / "iPhone 16 Pro"
  modelId: string;       // 硬件代号，如 "PHK110"
  osName: string;        // Android / iOS
  osVersion: string;     // 系统版本
  sdkVersion: number | null;
  isTablet: boolean;
  appVersion: string;
  reportedAt: string;
}

/**
 * v106：采集完整设备信息，上报到后台，便于远程识别机型、给出精确的保活设置路径。
 * 纯同步、只读系统属性，无隐私数据（不含 IMEI/手机号/位置）。
 */
export function collectDeviceReport(appVersion: string): DeviceReport {
  return {
    family: detectDeviceFamily(),
    brand: Device.brand ?? '',
    manufacturer: Device.manufacturer ?? '',
    model: Device.modelName ?? '',
    modelId: Device.modelId ?? '',
    osName: Device.osName ?? Platform.OS,
    osVersion: Device.osVersion ?? '',
    sdkVersion: Device.osVersion ? Number(Device.osVersion) || null : null,
    isTablet: Device.deviceType === Device.DeviceType.TABLET,
    appVersion,
    reportedAt: new Date().toISOString(),
  };
}
