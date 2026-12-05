import { Platform } from 'react-native';
import * as Application from 'expo-application';
import * as SecureStore from 'expo-secure-store';

/**
 * 稳定设备标识（v85）：用于激活码「重装找回」。
 *
 * 背景：激活绑定按匿名 user_id 记，卸载重装后 user_id 变了、旧 user_id 还占名额，
 *       导致用原码重新绑定时报「已绑定两台设备」。服务端需要一个跨重装稳定的
 *       设备标识来识别「这是原来的设备」，从而把旧名额转移给新 user_id。
 *
 * 取值策略（尽力而为，不保证 100% 跨重装稳定，因此服务端还有僵尸回收兜底）：
 *   - Android：ANDROID_ID（同一设备+同一签名稳定，覆盖安装/卸载重装都在）。
 *   - iOS：优先用 Keychain 里持久化的随机 UUID（侧载不换签名时跨卸载保留）；
 *         读不到再退到 IDFV；再退到 AsyncStorage 风格的字符串。
 *   失败时返回 null，服务端会自动回退到「僵尸回收」逻辑，不影响可用性。
 */
const KEY = 'tongxing.device.id.v1';
let cached: string | null | undefined;

function randomId(): string {
  try {
    const c = globalThis.crypto as { randomUUID?: () => string } | undefined;
    if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  } catch {}
  return 'd-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
}

/** 获取稳定设备标识；永不抛异常。 */
export async function getDeviceId(): Promise<string | null> {
  if (cached !== undefined) return cached;
  try {
    if (Platform.OS === 'android') {
      const androidId = Application.getAndroidId?.();
      cached = androidId ? `android:${androidId}` : null;
      return cached;
    }
    if (Platform.OS === 'ios') {
      // 1) Keychain 里已存的 UUID（跨卸载保留的前提）
      try {
        const stored = await SecureStore.getItemAsync(KEY);
        if (stored) {
          cached = `ios:${stored}`;
          return cached;
        }
      } catch {}
      // 2) 生成随机 UUID 并写入 Keychain，供下次重装找回
      const fresh = randomId();
      try {
        await SecureStore.setItemAsync(KEY, fresh);
      } catch {}
      cached = `ios:${fresh}`;
      return cached;
    }
    cached = null;
    return cached;
  } catch {
    cached = null;
    return null;
  }
}
