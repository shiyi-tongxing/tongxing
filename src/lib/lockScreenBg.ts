import { Platform } from 'react-native';
import {
  setLockScreenTransparent,
  getLockScreenBgVersion,
  isLiveActivityAvailable,
} from './liveActivity';

/** 最近一次设置失败的真实原因，供 UI 精确展示 */
let lastError = '';
export function getLastLockScreenBgError(): string {
  return lastError;
}

/**
 * 开启 / 关闭锁屏卡片「透明模式」（v51）。
 * 苹果不允许 Live Activity 渲染用户自定义照片，改为让卡片底色透明、透出锁屏壁纸，
 * 让 TA 的位置卡片和你的壁纸颜色自然融为一体。
 */
export async function setTransparentBg(enabled: boolean): Promise<boolean> {
  lastError = '';
  if (Platform.OS !== 'ios') {
    lastError = '仅 iOS 支持';
    return false;
  }
  if (!isLiveActivityAvailable()) {
    lastError = '灵动岛原生模块不可用，请确认已升级到最新版并重新侧载安装';
    return false;
  }
  try {
    return await setLockScreenTransparent(enabled);
  } catch (e) {
    lastError = e instanceof Error ? e.message : String(e);
    return false;
  }
}

/** 关闭透明模式，恢复默认深色卡片 */
export async function removeLockScreenBackground(): Promise<boolean> {
  if (Platform.OS !== 'ios') return false;
  return setTransparentBg(false);
}

/** 当前是否已开启透明模式 */
export async function hasLockScreenBackground(): Promise<boolean> {
  if (Platform.OS !== 'ios') return false;
  return (await getLockScreenBgVersion()) > 0;
}
