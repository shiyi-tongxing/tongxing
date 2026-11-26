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

/** 把 Supabase 英文错误转成中文提示 */
function mapAuthError(msg: string): string {
  const m = msg.toLowerCase();
  if (m.includes('user already registered') || m.includes('already exists')) {
    return '这个邮箱已经注册过了，请直接用「登录已有账号」';
  }
  if (m.includes('invalid login credentials')) return '邮箱或密码不对，请检查后重试';
  if (m.includes('email not confirmed')) return '邮箱还没验证，请去邮箱点开验证邮件';
  if (m.includes('password should be at least')) return '密码太短，至少需要 6 位';
  if (m.includes('unable to validate email')) return '邮箱格式不正确';
  if (m.includes('rate limit') || m.includes('too many')) return '操作太频繁，请稍后再试';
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
  const info = await getAccountInfo();
  if (!info.userId) await ensureSignedIn();
  const { error } = await supabase.auth.updateUser({ email: email.trim(), password });
  if (error) throw new Error(mapAuthError(error.message));
}

/** 用邮箱密码登录（卸载重装后恢复老数据） */
export async function signInWithEmail(email: string, password: string): Promise<void> {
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
