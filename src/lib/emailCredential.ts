import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * v105：邮箱凭证安全存储（掉号自动恢复）。
 *
 * 背景：Supabase 服务端会在某些时刻（观察到约每天凌晨）批量重置会话，
 * 所有设备的本地登录态同时被清空，导致位置上报全部停止。旧逻辑只能弹窗
 * 让用户手动重新登录，体验很差——用户不可能每天凌晨起来登一次。
 *
 * 方案：用邮箱密码登录成功后，把凭证存入设备级加密存储（iOS 钥匙串 /
 * Android Keystore），掉号且其它恢复手段都失败时，自动用它重新登录，
 * user_id 不变，配对 / 位置 / 激活数据全部保留，用户完全无感。
 *
 * 与登录态（supabase.ts 的 secureStorage）一致采用「双写」：
 * iOS 侧载 App 重装 / 重新签名后 Keychain 可能整段失效，此时回退到
 * AsyncStorage 里的副本，保证覆盖安装后仍能自动恢复。
 */
const CRED_KEY = 'tongxing.email.credential.v1';
const CRED_ASYNC_KEY = 'tongxing.auth.emailCredential.v1';

export interface SavedCredential {
  email: string;
  password: string;
}

/** 保存邮箱凭证（登录成功后调用）。SecureStore 底层加密，AsyncStorage 为重装兜底副本。 */
export async function saveCredential(email: string, password: string): Promise<void> {
  const value = JSON.stringify({ email: email.trim().toLowerCase(), password });
  await Promise.allSettled([
    SecureStore.setItemAsync(CRED_KEY, value),
    AsyncStorage.setItem(CRED_ASYNC_KEY, value),
  ]);
}

/** 读取凭证：钥匙串优先，为空则回退 AsyncStorage；损坏/不存在返回 null。 */
export async function loadCredential(): Promise<SavedCredential | null> {
  let raw: string | null = null;
  try { raw = await SecureStore.getItemAsync(CRED_KEY); } catch {}
  if (!raw) {
    try { raw = await AsyncStorage.getItem(CRED_ASYNC_KEY); } catch {}
  }
  if (!raw) return null;
  try {
    const o = JSON.parse(raw);
    if (o?.email && o?.password) return { email: o.email, password: o.password };
  } catch {}
  return null;
}

export async function clearCredential(): Promise<void> {
  await Promise.allSettled([
    SecureStore.deleteItemAsync(CRED_KEY),
    AsyncStorage.removeItem(CRED_ASYNC_KEY),
  ]);
}
