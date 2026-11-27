/**
 * 账号与数据持久化
 * 核心：匿名账号可直接「升级」为邮箱账号，user id 不变 → 配对/位置/停留数据全部保留。
 * 卸载重装后用邮箱密码登录回到同一个 user id，数据自然恢复。
 */
import { supabase, ensureSignedIn } from './supabase';

export interface AccountInfo {
  userId: string | null;
  email: string | null;
  isAnonymous: boolean;
  isEmailLinked: boolean;
}

/** 提交节流：避免用户连续点击导致触发 Supabase Auth 限流 */
let lastLinkAttemptAt = 0;
const LINK_THROTTLE_MS = 15_000;

/** 把 Supabase 限流错误转成带可操作指引的中文提示 */
const RATE_LIMIT_TIP =
  '服务器限制了一次性发太多验证邮件（免费服务每小时 2 封）。请按顺序试：① 手机从 WiFi 切到流量（或反过来），30 秒后只点一次；② 还不行就等 1 小时后只点一次；③ 绑定成功后去邮箱点开确认邮件。全程不要连续点击。';

function mapAuthError(msg: string): string {
  const m = msg.toLowerCase();
  if (m.includes('user already registered') || m.includes('already exists')) {
    return '这个邮箱已经注册过了，请直接用「登录已有账号」';
  }
  if (m.includes('invalid login credentials')) return '邮箱或密码不对，请检查后重试';
  if (m.includes('email not confirmed')) return '邮箱还没验证，请去邮箱点开验证邮件';
  if (m.includes('password should be at least')) return '密码太短，至少需要 6 位';
  if (m.includes('unable to validate email')) return '邮箱格式不正确';
  if (
    m.includes('rate limit') ||
    m.includes('too many') ||
    m.includes('email sends') ||
    m.includes('security purposes') ||
    m.includes('429')
  ) {
    return RATE_LIMIT_TIP;
  }
  if (m.includes('network') || m.includes('fetch')) return '网络异常，请检查网络后重试';
  return msg;
}

/** 读取当前账号状态 */
export async function getAccountInfo(): Promise<AccountInfo> {
  const { data } = await supabase.auth.getUser();
  const user = data.user;
  if (!user) {
    return { userId: null, email: null, isAnonymous: false, isEmailLinked: false };
  }
  const meta: any = user.app_metadata ?? {};
  const isAnonymous = (user as any).is_anonymous === true || meta.provider === 'anonymous';
  return {
    userId: user.id,
    email: user.email ?? null,
    isAnonymous,
    isEmailLinked: !!user.email,
  };
}

/**
 * 把当前匿名账号升级为邮箱账号（user id 不变，数据零丢失）。
 * 前提：当前必须处于匿名登录态；若已绑定邮箱会报错。
 */
export async function linkEmailToAccount(email: string, password: string): Promise<void> {
  const now = Date.now();
  if (now - lastLinkAttemptAt < LINK_THROTTLE_MS) {
    const wait = Math.ceil((LINK_THROTTLE_MS - (now - lastLinkAttemptAt)) / 1000);
    throw new Error(`请 ${wait} 秒后再点一次，连续提交会触发服务器限流。`);
  }
  lastLinkAttemptAt = now;
  try {
    const info = await getAccountInfo();
    if (!info.userId) await ensureSignedIn();
    const { error } = await supabase.auth.updateUser({ email: email.trim(), password });
    if (error) throw new Error(mapAuthError(error.message));
  } catch (e) {
    // 失败后延长冷却，避免用户狂点把限流时间拖得更久
    lastLinkAttemptAt = Date.now() + 30_000;
    throw e;
  }
}

/** 用邮箱密码登录（卸载重装后恢复老数据） */
export async function signInWithEmail(email: string, password: string): Promise<void> {
  const now = Date.now();
  if (now - lastLinkAttemptAt < LINK_THROTTLE_MS) {
    const wait = Math.ceil((LINK_THROTTLE_MS - (now - lastLinkAttemptAt)) / 1000);
    throw new Error(`请 ${wait} 秒后再试，连续登录会触发服务器限流。`);
  }
  lastLinkAttemptAt = now;
  const { error } = await supabase.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error) throw new Error(mapAuthError(error.message));
}

/** 修改密码（已绑定邮箱的账号） */
export async function updatePassword(newPassword: string): Promise<void> {
  const { error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) throw new Error(mapAuthError(error.message));
}

/** 退出登录，并重新进入匿名态，保证 APP 仍可用 */
export async function signOutToAnonymous(): Promise<void> {
  await supabase.auth.signOut();
  await ensureSignedIn();
}
