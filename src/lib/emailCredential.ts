import * as SecureStore from 'expo-secure-store';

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
 * SecureStore 是系统级加密，非明文；仅在本机可读，不上传服务器。
 */
const CRED_KEY = 'tongxing.email.credential.v1';

export interface SavedCredential {
  email: string;
  password: string;
}

/** 保存邮箱凭证（登录成功后调用）。value 用 JSON，SecureStore 底层加密。 */
export async function saveCredential(email: string, password: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(
      CRED_KEY,
      JSON.stringify({ email: email.trim().toLowerCase(), password }),
    );
  } catch {}
}

/** 读取凭证；无或损坏返回 null。 */
export async function loadCredential(): Promise<SavedCredential | null> {
  try {
    const raw = await SecureStore.getItemAsync(CRED_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw);
    if (o?.email && o?.password) return { email: o.email, password: o.password };
  } catch {}
  return null;
}

export async function clearCredential(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(CRED_KEY);
  } catch {}
}
