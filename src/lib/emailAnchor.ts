import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * 邮箱账号锚点（v96）：防止「账号总掉」。
 *
 * 背景：安卓端 token 被原生服务轮换后，JS 凭证可能全部失效。旧逻辑此时会
 * 静默 signInAnonymously 新建账号 → user_id 变化 → 配对错乱 → 对方显示「位置过期」。
 *
 * 方案：一旦用户绑定过邮箱，就把邮箱记到本地锚点。当凭证全部失效、但锚点存在时，
 * 绝不再新建匿名账号，而是抛出 EMAIL_LOGIN_REQUIRED，让界面引导用户用邮箱登录
 * 恢复原账号（user_id 不变）。
 *
 * 独立成文件是为了避免 supabase.ts 与 account.ts 循环依赖。
 */
const EMAIL_ANCHOR_KEY = 'tongxing.email.anchor.v1';

export async function saveEmailAnchor(email: string): Promise<void> {
  try {
    await AsyncStorage.setItem(EMAIL_ANCHOR_KEY, email.trim().toLowerCase());
  } catch {}
}

export async function getEmailAnchor(): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(EMAIL_ANCHOR_KEY);
  } catch {
    return null;
  }
}

export async function clearEmailAnchor(): Promise<void> {
  try {
    await AsyncStorage.removeItem(EMAIL_ANCHOR_KEY);
  } catch {}
}

/**
 * 检测「曾绑定邮箱、但当前处于匿名/未登录态」——即掉号。
 * 首页启动后调用，命中则弹窗引导用户用邮箱登录恢复原账号。
 */
export async function needsEmailLogin(isAnonymous: boolean, hasUser: boolean): Promise<boolean> {
  if (hasUser && !isAnonymous) return false; // 已是正式账号，正常
  const anchor = await getEmailAnchor();
  return !!anchor && (!hasUser || isAnonymous);
}
