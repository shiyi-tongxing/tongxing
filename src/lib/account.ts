/**
 * 账号与数据持久化
 * 核心：匿名账号可直接「升级」为邮箱账号，user id 不变 → 配对/位置/停留数据全部保留。
 * 卸载重装后用邮箱密码登录回到同一个 user id，数据自然恢复。
 *
 * Supabase 匿名升级必须分两步（官方要求 + 实测）：
 *   ① updateUser({email}) 关联邮箱 → 发确认邮件 → 用户点确认链接
 *   ② 邮箱确认后 updateUser({password}) 设置密码
 * 不能一次传 email+password，否则报 "New password should be different from the old password"。
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase, ensureSignedIn, ensureSessionHealthy } from './supabase';

const PENDING_PASSWORD_KEY = 'couplelocation.pending_password';

export interface AccountInfo {
  userId: string | null;
  email: string | null;
  isAnonymous: boolean;
  isEmailLinked: boolean;
  emailVerified: boolean;
}

/** 提交节流：避免用户连续点击导致触发 Supabase Auth 限流 */
let lastLinkAttemptAt = 0;
const LINK_THROTTLE_MS = 10_000;

const RATE_LIMIT_TIP =
  '服务器限制每小时最多发 2 封验证邮件，现在发太多了。请等 1 小时后只点一次；绑定成功后去邮箱点开确认邮件即可。';

function mapAuthError(msg: string): string {
  const m = msg.toLowerCase();
  if (
    m.includes('user already registered') ||
    m.includes('already been registered') ||
    m.includes('already registered') ||
    m.includes('already exists')
  ) {
    return '这个邮箱之前已经注册/绑定过了。请点上面的「已有账号登录」，用这个邮箱和当时的密码登录，老数据会自动恢复。如果你想保存的是当前这台设备上的新数据，请换一个没用过的邮箱再绑定。';
  }
  if (m.includes('invalid login credentials')) return '邮箱或密码不对。请确认：①邮箱是否绑定成功过 ②邮箱是否已点确认邮件 ③密码是否正确';
  if (m.includes('email not confirmed')) return '邮箱还没验证，请先去邮箱点开确认邮件，再回来登录';
  if (m.includes('password should be at least')) return '密码太短，至少需要 6 位';
  if (m.includes('different from the old password')) return '新密码不能和当前密码相同，请输入一个不同的密码';
  if (m.includes('unable to validate email') || m.includes('email_address_invalid')) return '邮箱格式不正确，请换一个常用邮箱（如 QQ / 163 邮箱）';
  if (
    m.includes('rate limit') ||
    m.includes('too many') ||
    m.includes('email sends') ||
    m.includes('security purposes') ||
    m.includes('over_email_send_rate_limit') ||
    m.includes('429')
  ) {
    return RATE_LIMIT_TIP;
  }
  if (m.includes('redirect') && m.includes('not allowed')) return '确认链接的跳转地址未被服务器允许，请重新点一次「保存」发送新邮件';
  if (m.includes('network') || m.includes('fetch')) return '网络异常，请检查网络后重试';
  return msg;
}

/** 读取当前账号状态 */
export async function getAccountInfo(): Promise<AccountInfo> {
  // v84：先恢复/续期会话。getUser() 在 token 过期时内部会自动 refresh，
  // 若 refresh_token 已被原生服务轮换过，会抛 "Invalid Refresh Token: Already Used"。
  // ensureSessionHealthy 会先注入原生最新凭证并刷新，消除这个竞态。
  await ensureSessionHealthy();
  // 本地 session 优先（user 元数据齐全，且不触发联网刷新）；失败再联网 getUser。
  let user = (await supabase.auth.getSession().then((s) => s.data.session?.user)) ?? null;
  if (!user) {
    const { data } = await supabase.auth.getUser();
    user = data.user ?? null;
  }
  if (!user) {
    return { userId: null, email: null, isAnonymous: false, isEmailLinked: false, emailVerified: false };
  }
  const meta: any = user.app_metadata ?? {};
  const isAnonymous = (user as any).is_anonymous === true || meta.provider === 'anonymous';
  return {
    userId: user.id,
    email: user.email ?? null,
    isAnonymous,
    isEmailLinked: !!user.email,
    emailVerified: !!(user as any).email_confirmed_at,
  };
}

/**
 * 绑定邮箱第一步：关联邮箱并发送确认邮件（不改密码）。
 * user id 不变，配对/位置数据全部保留。
 * 成功后密码暂存本地，待邮箱确认后由 finishEmailLink 设置。
 */
export async function linkEmailToAccount(email: string, password: string): Promise<void> {
  const now = Date.now();
  if (now - lastLinkAttemptAt < LINK_THROTTLE_MS) {
    const wait = Math.ceil((LINK_THROTTLE_MS - (now - lastLinkAttemptAt)) / 1000);
    throw new Error(`请 ${wait} 秒后再点一次，连续提交会触发服务器限流。`);
  }
  lastLinkAttemptAt = now;
  try {
    if (!(await getAccountInfo()).userId) await ensureSignedIn();
    // 关键修复：只传 email，不传 password。匿名账号已有临时密码，
    // 同时传 password 会报 "New password should be different from the old password"。
    // 关键修复：显式指定确认链接跳转到一个能在浏览器打开的 https 页面。
    // 项目 Site URL 之前是自定义 scheme（couplelocation://），点确认邮件会跳转过去，
    // 手机浏览器打不开 → 用户以为失败。跳到 https 页面后邮箱其实已验证，
    // 回到 APP 点「我已点开确认邮件」即可完成绑定。
    const redirectUrl = process.env.EXPO_PUBLIC_SUPABASE_URL || 'https://vrxpmzashzvuzhbizqph.supabase.co';
    const tryUpdate = (withRedirect: boolean) =>
      withRedirect
        ? supabase.auth.updateUser({ email: email.trim() }, { emailRedirectTo: redirectUrl })
        : supabase.auth.updateUser({ email: email.trim() });
    let res = await tryUpdate(true);
    if (res.error && /redirect|not allowed/i.test(res.error.message)) {
      // 该跳转地址未加入 Supabase 白名单 → 降级为默认跳转，避免连邮件都发不出。
      // 说明：无论跳到哪里，点开确认链接的瞬间邮箱就已验证（校验在 Supabase 服务器完成），
      // 用户回 APP 点「我已点开确认邮件，完成绑定」即可，跳转页能否打开不影响绑定结果。
      res = await tryUpdate(false);
    }
    if (res.error) {
      const raw = res.error.message.toLowerCase();
      const already =
        raw.includes('already been registered') ||
        raw.includes('already registered') ||
        raw.includes('user already registered') ||
        raw.includes('already exists');
      const err: any = new Error(mapAuthError(res.error.message));
      if (already) err.code = 'EMAIL_ALREADY_REGISTERED';
      throw err;
    }
    // 暂存密码，供邮箱确认后设置
    await AsyncStorage.setItem(PENDING_PASSWORD_KEY, password);
  } catch (e) {
    lastLinkAttemptAt = Date.now() + 30_000;
    throw e;
  }
}

/**
 * 绑定邮箱第二步：用户点开确认邮件后调用，设置密码完成升级。
 * 返回是否完成（若邮箱仍未确认则返回 false，提示继续等）。
 */
export async function finishEmailLink(): Promise<{ done: boolean; message: string }> {
  // v84：先健康恢复会话（含 token 续期 + 原生凭证注入），替代裸 refreshSession，
  // 避免 refresh_token 已被轮换时报 "Invalid Refresh Token: Already Used"。
  await ensureSessionHealthy();
  const info = await getAccountInfo();
  if (!info.email) throw new Error('还没有关联邮箱，请先完成第一步绑定');
  if (!info.emailVerified) {
    return { done: false, message: '邮箱还没确认，请先去邮箱点开确认邮件，再回来点这个按钮' };
  }
  const pending = await AsyncStorage.getItem(PENDING_PASSWORD_KEY);
  if (!pending) {
    // 没有暂存密码（比如 APP 被杀后重装）：直接认为绑定已完成，可用密码登录
    await import('./emailAnchor').then((m) => m.saveEmailAnchor(info.email!)).catch(() => {});
    return { done: true, message: '邮箱已确认，请直接用邮箱密码登录' };
  }
  const { error } = await supabase.auth.updateUser({ password: pending });
  if (error) throw new Error(mapAuthError(error.message));
  await AsyncStorage.removeItem(PENDING_PASSWORD_KEY);
  // v96：记下邮箱锚点。日后 token 全失效时凭它阻止「静默新建匿名账号」，
  // 引导用户用邮箱登录恢复原 user_id。
  await import('./emailAnchor').then((m) => m.saveEmailAnchor(info.email!)).catch(() => {});
  // v105：绑定完成即存凭证，供服务端重置会话后自动恢复登录
  await import('./emailCredential').then((m) => m.saveCredential(info.email!, pending)).catch(() => {});
  return { done: true, message: '绑定完成，以后掉号会自动恢复，无需手动登录' };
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
  // v96：登录成功即写锚点，确保此后 token 失效不会新建匿名账号
  await import('./emailAnchor').then((m) => m.saveEmailAnchor(email)).catch(() => {});
  // v105：登录成功即把凭证存入设备加密存储，供服务端重置会话后自动恢复登录
  await import('./emailCredential').then((m) => m.saveCredential(email, password)).catch(() => {});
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
