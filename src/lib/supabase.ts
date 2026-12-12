import 'react-native-url-polyfill/auto';
import * as ExpoLocation from 'expo-location';
import { Platform, NativeModules } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, type RealtimePostgresChangesPayload } from '@supabase/supabase-js';
import type { LocationRow, LocationSample, Profile, StayRow } from './types';
import { mapPairError } from './types';

export const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
export const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  console.warn(
    '[同行] 未检测到 Supabase 环境变量。请复制 .env.example 为 .env 并填入 URL 与 anon key。',
  );
}

/**
 * 登录态持久化。
 * 背景：iOS 侧载 App 重装 / 重新签名后，Keychain(SecureStore) 可能整段失效，
 * 导致会话丢失 → 重新匿名登录 → user_id 变化 → 配对关系错乱（苹果看不到安卓）。
 * 方案：双写 Keychain + AsyncStorage；读取时 Keychain 为空则回退 AsyncStorage。
 * AsyncStorage 在覆盖安装（相同 bundle id）时数据保留，能保证账号 ID 稳定。
 */
const AUTH_KEY_PREFIX = 'sb-auth-';
/** v79：独立的 token 镜像 key，作为覆盖安装/重装后恢复原匿名账号的锚点（不依赖 Supabase 自身存储） */
const AUTH_MIRROR_KEY = 'tongxing.auth.token-mirror.v1';
const secureStorage = {
  getItem: async (key: string): Promise<string | null> => {
    try {
      const secure = await SecureStore.getItemAsync(key);
      if (secure) return secure;
    } catch {}
    try {
      return await AsyncStorage.getItem(AUTH_KEY_PREFIX + key);
    } catch {}
    return null;
  },
  setItem: async (key: string, value: string): Promise<void> => {
    await Promise.allSettled([
      SecureStore.setItemAsync(key, value),
      AsyncStorage.setItem(AUTH_KEY_PREFIX + key, value),
    ]);
  },
  removeItem: async (key: string): Promise<void> => {
    await Promise.allSettled([
      SecureStore.deleteItemAsync(key),
      AsyncStorage.removeItem(AUTH_KEY_PREFIX + key),
    ]);
  },
};

export const supabase = createClient(
  SUPABASE_URL ?? 'https://placeholder.supabase.co',
  SUPABASE_ANON_KEY ?? 'placeholder-key',
  {
    auth: {
      storage: secureStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
    realtime: {
      params: { eventsPerSecond: 20 },
    },
  },
);

/** ---------- 认证（匿名登录，无需手机号） ---------- */

/**
 * v79：每次拿到有效会话就把最新 token 镜像到独立 key。
 * 原因：原生常驻服务会在 App 后台自动续期并轮换 refresh_token 写回原生存储，
 * JS 侧 Supabase session 里的 refresh_token 会随之失效。覆盖安装 / 重装后
 * 若直接用旧 session 读取失败，就需要一份可信凭证恢复原匿名账号。
 */
supabase.auth.onAuthStateChange((_event, session) => {
  if (session?.access_token && session?.refresh_token && session.user) {
    void AsyncStorage.setItem(AUTH_MIRROR_KEY, JSON.stringify({
      accessToken: session.access_token,
      refreshToken: session.refresh_token,
      userId: session.user.id,
    })).catch(() => {});
  }
});

/** v79：从安卓原生读取已被续期的最新凭证（原生是后台续期的权威方） */
async function readNativeTokens(): Promise<{ accessToken: string; refreshToken: string; userId: string } | null> {
  if (Platform.OS !== 'android') return null;
  try {
    const m = (NativeModules as any)?.ScreenCapture;
    if (!m || typeof m.getTokens !== 'function') return null;
    const raw = await m.getTokens();
    if (!raw) return null;
    const o = JSON.parse(raw);
    if (!o?.accessToken || !o?.refreshToken) return null;
    return { accessToken: o.accessToken, refreshToken: o.refreshToken, userId: o.myUserId || '' };
  } catch {
    return null;
  }
}

/**
 * v79：尝试用可信凭证恢复原匿名账号，绝不新建 user。
 * 优先级：① 安卓原生续期后的最新 token（最权威）→ ② JS 镜像 token。
 * 只有这些凭证都不可用时，才在 ensureSignedIn 里走 signInAnonymously 新建。
 */
async function restoreExistingSession(): Promise<string | null> {
  const candidates: Array<{ accessToken: string; refreshToken: string }> = [];
  const native = await readNativeTokens();
  if (native) candidates.push({ accessToken: native.accessToken, refreshToken: native.refreshToken });
  try {
    const raw = await AsyncStorage.getItem(AUTH_MIRROR_KEY);
    if (raw) {
      const o = JSON.parse(raw);
      if (o?.accessToken && o?.refreshToken) {
        // 避免与原生重复尝试同一份
        if (!candidates.some((c) => c.refreshToken === o.refreshToken)) {
          candidates.push({ accessToken: o.accessToken, refreshToken: o.refreshToken });
        }
      }
    }
  } catch {}
  // v97：若本机曾绑定邮箱，绝不能用「旧匿名凭证」恢复出一个匿名账号——那正是
  // 「用邮箱登录后又变回匿名 / 一返回就掉号」的根因。匿名候选直接跳过，逼上层
  // 走 EMAIL_LOGIN_REQUIRED 引导用户用邮箱密码登录恢复原账号。
  const anchor = await import('./emailAnchor').then((m) => m.getEmailAnchor()).catch(() => null);
  for (const c of candidates) {
    try {
      const { error } = await supabase.auth.setSession({
        access_token: c.accessToken,
        refresh_token: c.refreshToken,
      });
      if (!error) {
        const { data } = await supabase.auth.getSession();
        const user = data.session?.user;
        if (user) {
          const isAnon = (user as any).is_anonymous === true
            || user.app_metadata?.provider === 'anonymous';
          if (anchor && isAnon) {
            // 丢弃这个匿名会话，继续找下一个候选；都不行就走 v105 自动邮箱登录
            await supabase.auth.signOut().catch(() => {});
            continue;
          }
          return user.id;
        }
      }
    } catch {}
  }

  // v105：服务端批量重置会话时，本机 token / 镜像 / 原生凭证可能同时失效。
  // 若本机安全存储里有邮箱凭证，自动重新登录恢复原账号（user_id 不变），
  // 无需用户手动操作。必须校验登录得到的邮箱与本机锚点一致，杜绝串号。
  try {
    const cred = await import('./emailCredential').then((m) => m.loadCredential()).catch(() => null);
    if (cred?.email && cred?.password) {
      // 若锚点存在且与凭证邮箱不符，拒绝登录（防止旧凭证覆盖另一个账号）
      if (anchor && anchor.trim().toLowerCase() !== cred.email.trim().toLowerCase()) {
        return null;
      }
      const { error } = await supabase.auth.signInWithPassword({
        email: cred.email,
        password: cred.password,
      });
      if (!error) {
        const { data } = await supabase.auth.getSession();
        const user = data.session?.user;
        if (user) {
          // 确认不是匿名账号，且邮箱与凭证一致
          const email = (user.email || '').toLowerCase();
          const isAnon = (user as any).is_anonymous === true
            || user.app_metadata?.provider === 'anonymous';
          if (!isAnon && email === cred.email.trim().toLowerCase()) {
            console.log('[同行] v105 自动恢复登录成功:', email);
            return user.id;
          }
          // 登录得到的账号与预期不符，立即登出，绝不返回错误 user
          await supabase.auth.signOut().catch(() => {});
        }
      } else {
        console.warn('[同行] v105 自动恢复登录失败:', error.message);
      }
    }
  } catch {}

  return null;
}

export async function ensureSignedIn(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  if (data.session?.user) return data.session.user.id;

  // 覆盖安装 / 重装 / token 被原生轮换后旧 session 失效：先尝试恢复原账号，
  // 保住 user_id = 保住邀请码 = 不用解绑重绑（这是本次修复的核心）。
  const restored = await restoreExistingSession();
  if (restored) return restored;

  // v96：凭证全部失效时，若本机曾绑定过邮箱账号，绝不静默新建匿名账号——
  // 新建会让 user_id 变化、配对错乱、对方显示「位置过期」。改为抛特定错误，
  // 由界面引导用户用邮箱登录恢复原账号（user_id 不变，数据全在）。
  try {
    const anchor = await import('./emailAnchor').then((m) => m.getEmailAnchor());
    if (anchor) {
      const err: any = new Error('账号需要重新登录：请用绑定的邮箱密码登录以恢复数据');
      err.code = 'EMAIL_LOGIN_REQUIRED';
      throw err;
    }
  } catch (e: any) {
    if (e?.code === 'EMAIL_LOGIN_REQUIRED') throw e;
  }

  // 实在没有可信凭证、也从未绑过邮箱（首次安装）才新建匿名账号。
  const { data: signIn, error } = await supabase.auth.signInAnonymously();
  if (error) throw new Error('登录失败：' + error.message);
  if (!signIn.session?.user) throw new Error('登录失败：未获取到用户信息');
  return signIn.session.user.id;
}

/**
 * v84：当前用户身份——本地优先，杜绝"账号总掉"误判。
 * 旧版直接用 getUser()（每次联网验证 token），弱网 / 后台冻结后 token 过期时返回 null，
 * 首页、位置、悄悄话等据此判定"未登录"→ 表现为账号掉了。实际上 user_id 没变。
 * 新策略：① 本地 getSession（不联网、稳定）→ ② 镜像/原生凭证恢复原账号 → ③ 万不得已联网确认。
 */
export async function getMyUserId(): Promise<string | null> {
  const { data: local } = await supabase.auth.getSession();
  if (local.session?.user?.id) return local.session.user.id;
  // 本地会话被清（重装 / 覆盖安装 / Keychain 轮换）→ 恢复原账号，绝不新建
  const restored = await restoreExistingSession();
  if (restored) return restored;
  // 极少数场景（多端登录导致本地会话漂移）才联网确认
  try {
    const { data } = await supabase.auth.getUser();
    return data.user?.id ?? null;
  } catch {
    return null;
  }
}

/** v53：读取当前会话的访问/刷新凭证，供原生常驻服务独立鉴权使用 */
export async function getAuthTokens(): Promise<{ accessToken: string; refreshToken: string } | null> {
  const { data } = await supabase.auth.getSession();
  const s = data.session;
  if (!s?.access_token || !s.refresh_token) return null;
  return { accessToken: s.access_token, refreshToken: s.refresh_token };
}

/**
 * v53：把原生常驻服务续期后的最新凭证注入回 supabase session。
 * App 后台期间原生会 refresh token（refresh_token 轮换），JS 手里的旧 token 已失效；
 * 注入后 JS 与原生统一用同一份，避免 JS 用旧 token 覆盖导致重新登录换 user。
 */
export async function applyNativeTokens(
  accessToken: string, refreshToken: string, expectedUserId?: string,
): Promise<boolean> {
  if (!accessToken || !refreshToken) return false;
  const { data } = await supabase.auth.getSession();
  const cur = data.session;
  // v97：绝不注入「另一个账号」的凭证。安卓原生服务里可能还留着旧匿名账号的 token，
  // 用户用邮箱登录后若把它注入回来，会把新账号覆盖成旧账号 → 表现为「一返回就掉号」。
  if (expectedUserId && cur?.user?.id && expectedUserId !== cur.user.id) {
    console.warn('[同行] 跳过异账号原生凭证注入', expectedUserId, cur.user.id);
    return false;
  }
  // 已是同一份则跳过，避免无谓 setSession
  if (cur?.access_token === accessToken && cur?.refresh_token === refreshToken) return true;
  const { error } = await supabase.auth.setSession({
    access_token: accessToken,
    refresh_token: refreshToken,
  });
  if (error) {
    console.warn('[同行] 注入原生凭证失败:', error.message);
    return false;
  }
  return true;
}

/**
 * v84：会话健康恢复——切前台 / 关键读取前调用，根治"账号总掉"。
 *
 * 背景：iOS 侧载没有原生续期服务（readNativeTokens 仅安卓），全靠 Supabase JS 的
 * autoRefreshToken 定时器。App 退到后台被冻结后定时器停摆、access_token 过期；
 * 回前台若不主动续期，后续所有带 RLS 的读写都被服务端拒绝 → 界面表现为掉号。
 *
 * 策略（绝不新建 user，保住 user_id 就是保住配对关系）：
 *   ① 本地有会话且 token 未临近过期 → 直接返回；
 *   ② token 临近/已过期 → refreshSession 主动续期；
 *   ③ 刷新失败（refresh_token 被轮换）→ 安卓注入原生续期凭证、否则用镜像凭证恢复；
 *   ④ 本地无会话 → restoreExistingSession 恢复原账号。
 */
export async function ensureSessionHealthy(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  const session = data.session;

  if (!session?.user) {
    return restoreExistingSession();
  }

  // access_token 是否临近过期（< 60 秒）或已过期。expires_at 为秒级时间戳。
  const expiresAt = (session as unknown as { expires_at?: number }).expires_at;
  const nearExpiry = !expiresAt || expiresAt * 1000 - Date.now() < 60_000;

  if (nearExpiry) {
    // 安卓：原生常驻服务是后台续期的权威方，先把它的最新凭证注入回来。
    // v97：只注入「属于当前账号」的原生凭证，否则邮箱账号会被旧匿名 token 覆盖。
    const native = await readNativeTokens();
    if (native?.accessToken && native?.refreshToken
        && (!native.userId || native.userId === session.user.id)) {
      await applyNativeTokens(native.accessToken, native.refreshToken, native.userId || undefined);
    }
    const { error } = await supabase.auth.refreshSession();
    if (error) {
      // refresh_token 也可能被轮换失效 → 用镜像 / 原生凭证恢复原账号
      const restored = await restoreExistingSession();
      if (restored) return restored;
    }
  }
  return session.user.id;
}

/** ---------- 用户资料 ---------- */

export async function getMyProfile(): Promise<Profile | null> {
  const id = await getMyUserId();
  if (!id) return null;
  // trigger 创建 profile 可能有极短延迟，重试 3 次
  for (let i = 0; i < 3; i++) {
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (data) return data as Profile;
    if (error) throw error;
    await new Promise((r) => setTimeout(r, 300));
  }
  return null;
}

export async function updateMyProfile(patch: Partial<Pick<Profile, 'display_name' | 'avatar_emoji'>>) {
  const id = await ensureSignedIn();
  const { data, error } = await supabase
    .from('profiles')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data as Profile;
}

export async function getPartnerProfile(partnerId: string): Promise<Profile | null> {
  const { data } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', partnerId)
    .maybeSingle();
  return data as Profile | null;
}

/** ---------- 配对 ---------- */

export async function pairWithCode(code: string): Promise<string> {
  const { data, error } = await supabase.rpc('pair_with_code', { code: code.trim().toUpperCase() });
  if (error) throw new Error(mapPairError(error.message));
  const partnerId = (data as { partner_id?: string } | null)?.partner_id;
  if (!partnerId) throw new Error('配对失败：未返回伴侣信息');
  return partnerId;
}

export async function unpair(): Promise<void> {
  const { error } = await supabase.rpc('unpair');
  if (error) throw error;
}

/** ---------- 位置上报与读取 ---------- */

export interface PublishResult {
  ok: boolean;
  error?: string;
  userId?: string;
}

/**
 * 上报位置。返回明确结果，不再静默吞掉错误——诊断需要看到真实失败原因。
 * 身份策略：优先网络 getUser（权威，和诊断读取用同一个身份），失败回退本地 session。
 * 这样「写入用的账号」与「诊断读取用的账号」始终一致，避免写到一个账号却读另一个账号。
 */
export async function publishLocation(sample: LocationSample): Promise<PublishResult> {
  let userId: string | undefined;
  let idSource = '';
  // v84：身份判定统一走本地优先的 getMyUserId，避免 getUser 联网失败被误判掉号。
  // 若本地会话已失效，getMyUserId 内部会用镜像/原生凭证恢复原账号，仍拿不到才认未登录。
  const healthyId = await ensureSessionHealthy();
  const myId = healthyId ?? (await getMyUserId());
  if (myId) {
    userId = myId;
    idSource = healthyId ? 'healthy' : 'restored';
  }
  if (!userId) return { ok: false, error: '未登录，无法获取账号' };

  // 数值清洗：NaN / Infinity / null 都会让 Postgres 报错或被拒。
  const safeNum = (v: unknown): number | null =>
    typeof v === 'number' && Number.isFinite(v) ? v : null;
  const lat = safeNum(sample.latitude);
  const lng = safeNum(sample.longitude);
  if (lat == null || lng == null) return { ok: false, error: '定位坐标无效', userId };
  // v92：recorded_at 一律用「上报时刻」，不用坐标自带的 recordedAt。
  // 原因：安卓静止时系统常返回缓存的 lastKnown 坐标，其 loc.time 是几小时前的旧时间；
  // 若用它写库，即使 App 每分钟都在心跳上报，数据库里的时间戳也一直停在旧时刻，
  // 对方端就会误判「位置可能已过期 / 不在线」。用上报时刻可保证心跳时间戳始终新鲜。
  // 坐标本身不变，距离计算不受影响。
  const tsMs = Date.now();
  const payload = {
    user_id: userId,
    latitude: lat,
    longitude: lng,
    accuracy: safeNum(sample.accuracy),
    altitude: safeNum(sample.altitude),
    speed: safeNum(sample.speed),
    battery_level:
      sample.batteryLevel != null && Number.isFinite(sample.batteryLevel)
        ? Math.round(sample.batteryLevel)
        : null,
    recorded_at: new Date(tsMs).toISOString(),
  };

  const attempt = async () => supabase.from('locations').insert(payload);
  let { error } = await attempt();
  if (error) {
    // v84：写入失败（多为 token 过期/被轮换）→ 会话健康恢复后再重试，
    // 恢复过程会刷新 token 或用镜像凭证找回原账号，避免误判掉号。
    await ensureSessionHealthy();
    const retry = await attempt();
    error = retry.error;
  }
  if (error) {
    console.warn('[同行] 位置上报失败:', error.message);
    return { ok: false, error: `${error.message}（身份来源 ${idSource}）`, userId };
  }
  return { ok: true, userId };
}

/**
 * 纯写库自检：用当前定位（或传入的兜底坐标）直接插入一条 locations，
 * 不经过任何节流/开关/锁，专门给诊断面板区分「定位问题」还是「写库问题」。
 */
export async function probeWriteLocation(): Promise<{ ok: boolean; error?: string; coords?: string }> {
  const uid = await getMyUserId();
  if (!uid) return { ok: false, error: '未登录' };
  let lat: number | null = null;
  let lng: number | null = null;

  // 安卓优先用原生 LocationManager（绕开 GMS），拿不到就不再写测试数据，
  // 避免把 (0,0) 写进 locations 表导致地图显示在非洲几内亚湾。
  if (Platform.OS === 'android') {
    try {
      const nativeMod = (NativeModules as any)?.NativeLocation;
      if (nativeMod) {
        const c = await nativeMod.getCurrentPosition(8000);
        if (c && Number.isFinite(c.latitude) && Number.isFinite(c.longitude)
            && !(Math.abs(c.latitude) < 0.01 && Math.abs(c.longitude) < 0.01)) {
          lat = c.latitude; lng = c.longitude;
        }
      }
    } catch {}
  }
  if (lat == null || lng == null) {
    try {
      for (const acc of [ExpoLocation.LocationAccuracy.Highest, ExpoLocation.LocationAccuracy.Balanced, ExpoLocation.LocationAccuracy.Low]) {
        try {
          const loc = await ExpoLocation.getCurrentPositionAsync({ accuracy: acc });
          if (loc?.coords && Number.isFinite(loc.coords.latitude)
              && !(Math.abs(loc.coords.latitude) < 0.01 && Math.abs(loc.coords.longitude) < 0.01)) {
            lat = loc.coords.latitude; lng = loc.coords.longitude; break;
          }
        } catch {}
      }
      if (lat == null || lng == null) {
        const cached = await ExpoLocation.getLastKnownPositionAsync({ maxAge: 10 * 60_000 });
        if (cached && Number.isFinite(cached.coords.latitude)
            && !(Math.abs(cached.coords.latitude) < 0.01 && Math.abs(cached.coords.longitude) < 0.01)) {
          lat = cached.coords.latitude; lng = cached.coords.longitude;
        }
      }
    } catch (e) {
      return { ok: false, error: '取定位失败：' + (e instanceof Error ? e.message : String(e)) };
    }
  }
  // 关键：绝不再用 (0,0) 兜底写库——那会污染历史位置，让地图显示到非洲。
  if (lat == null || lng == null) {
    return { ok: false, error: '取不到有效坐标，未写入测试数据（避免 (0,0) 污染）' };
  }
  const payload = {
    user_id: uid,
    latitude: lat,
    longitude: lng,
    accuracy: 5,
    speed: 0,
    recorded_at: new Date().toISOString(),
  };
  const { error } = await supabase.from('locations').insert(payload);
  if (error) return { ok: false, error: error.message, coords: `${lat},${lng}` };
  return { ok: true, coords: `${lat},${lng}` };
}

export async function getLatestLocation(userId: string): Promise<LocationRow | null> {
  // 取最近若干条，跳过 (0,0) 脏数据（旧版写库自检曾把测试坐标写进表里，
  // 会导致地图显示到非洲几内亚湾）。取第一条坐标有效的记录。
  const { data } = await supabase
    .from('locations')
    .select('*')
    .eq('user_id', userId)
    .order('recorded_at', { ascending: false })
    .limit(8);
  if (!data || data.length === 0) return null;
  const rows = data as LocationRow[];
  const valid = rows.find(
    (r) => r.latitude != null && r.longitude != null
      && !(Math.abs(r.latitude) < 0.01 && Math.abs(r.longitude) < 0.01),
  );
  return valid ?? rows[0];
}

/**
 * 读取某人近 hours 小时的位置轨迹（按时间正序）。
 * 用于「移动轨迹」页：地图连线 + 停留点列表。
 * 数据库已有 idx_locations_user_time 索引，limit 防止一次拉太多。
 */
export async function getLocationTrail(userId: string, hours = 6): Promise<LocationRow[]> {
  const since = new Date(Date.now() - hours * 3600_000).toISOString();
  const { data } = await supabase
    .from('locations')
    .select('id,user_id,latitude,longitude,accuracy,battery_level,speed,recorded_at')
    .eq('user_id', userId)
    .gte('recorded_at', since)
    .order('recorded_at', { ascending: true })
    .limit(2000);
  return (data as LocationRow[]) ?? [];
}

/** ---------- 停留记录 ---------- */

export async function getCurrentStay(userId: string): Promise<StayRow | null> {
  const { data } = await supabase
    .from('stays')
    .select('*')
    .eq('user_id', userId)
    .eq('is_current', true)
    .order('started_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  return data as StayRow | null;
}

export async function getRecentStays(userId: string, limit = 20): Promise<StayRow[]> {
  const { data } = await supabase
    .from('stays')
    .select('*')
    .eq('user_id', userId)
    .order('started_at', { ascending: false })
    .limit(limit);
  return (data ?? []) as StayRow[];
}

/** 新建或更新当前停留记录 */
export async function upsertCurrentStay(stay: {
  latitude: number;
  longitude: number;
  placeName: string | null;
  startedAt: number;
  durationSeconds: number;
}): Promise<number | null> {
  const userId = await ensureSignedIn();

  // 先关掉旧的 is_current
  await supabase
    .from('stays')
    .update({ is_current: false, ended_at: new Date().toISOString() })
    .eq('user_id', userId)
    .eq('is_current', true);

  const { data, error } = await supabase
    .from('stays')
    .insert({
      user_id: userId,
      latitude: stay.latitude,
      longitude: stay.longitude,
      place_name: stay.placeName,
      started_at: new Date(stay.startedAt).toISOString(),
      duration_seconds: stay.durationSeconds,
      is_current: true,
    })
    .select('id')
    .single();

  if (error) {
    console.warn('[同行] 停留记录写入失败:', error.message);
    return null;
  }
  return data.id as number;
}

/** 增量更新当前停留的时长（实时显示"已停留 X 分钟"） */
export async function updateStayDuration(stayId: number, seconds: number): Promise<void> {
  await supabase
    .from('stays')
    .update({ duration_seconds: Math.floor(seconds) })
    .eq('id', stayId);
}

export async function finishStay(stayId: number): Promise<void> {
  await supabase
    .from('stays')
    .update({
      is_current: false,
      ended_at: new Date().toISOString(),
    })
    .eq('id', stayId);
}

/** 删除未达到最短停留时间的临时记录（只是路过，不算停留） */
export async function deleteStay(stayId: number): Promise<void> {
  await supabase.from('stays').delete().eq('id', stayId);
}

/** ---------- 纪念日共享（一人设置，两人显示） ---------- */

export interface CoupleAnniversaryData {
  together: string | null;
  items: unknown[];
  updatedAt: string | null;
}

/** 从云端读取这对情侣共享的纪念日数据（未建表 / 未配对时返回 null） */
export async function getCoupleAnniversaries(): Promise<CoupleAnniversaryData | null> {
  try {
    const { data, error } = await supabase.rpc('get_couple_anniversaries');
    if (error) return null;
    if (!data) return null;
    const row = data as { together?: string | null; items?: unknown[]; updated_at?: string | null };
    return {
      together: row.together ?? null,
      items: Array.isArray(row.items) ? row.items : [],
      updatedAt: row.updated_at ?? null,
    };
  } catch {
    return null;
  }
}

/** 把纪念日数据推送到云端（两人共享同一行） */
export async function saveCoupleAnniversaries(
  together: string | null,
  items: unknown[],
): Promise<boolean> {
  try {
    const { error } = await supabase.rpc('save_couple_anniversaries', {
      p_together: together,
      p_items: items,
    });
    if (error) {
      console.warn('[同行] 纪念日云端同步失败:', error.message);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** ---------- 实时订阅 ---------- */

export interface PartnerEvents {
  onLocation?: (row: LocationRow) => void;
  onStay?: (row: StayRow) => void;
  onProfile?: (row: Profile) => void;
}

/**
 * 订阅「自己的资料」变化。
 * 配对是双向写库：对方输入我的邀请码时，服务端会改我的 profiles.partner_id，
 * 但我这个 App 不会自动知道 → 界面卡在「未绑定」。订阅自己资料即可实时感知。
 */
export function subscribeMyProfile(userId: string, onProfile: (row: Profile) => void): () => void {
  // 唯一 topic：同名 channel 在移除是异步的情况下会被复用，
  // 对已 subscribe 的 channel 再 .on() 会抛 "cannot add callbacks after subscribe()"
  const topic = `my-profile-${userId}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  let channel: ReturnType<typeof supabase.channel> | null = null;
  try {
    channel = supabase.channel(topic);
    channel.on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'profiles', filter: `id=eq.${userId}` },
      (payload: RealtimePostgresChangesPayload<Record<string, unknown>>) => {
        try { onProfile(payload.new as Profile); } catch {}
      },
    );
    channel.subscribe();
  } catch (e) {
    console.warn('[同行] 订阅自己资料失败:', e);
  }
  return () => {
    if (channel) { try { void supabase.removeChannel(channel); } catch {} }
  };
}

/** 订阅伴侣的位置/停留/资料变化，返回取消订阅函数 */
export function subscribePartner(partnerId: string, events: PartnerEvents): () => void {
  const topic = `partner-${partnerId}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  let channel: ReturnType<typeof supabase.channel> | null = null;
  try {
    channel = supabase.channel(topic);

    if (events.onLocation) {
      channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'locations', filter: `user_id=eq.${partnerId}` },
        (payload: RealtimePostgresChangesPayload<Record<string, unknown>>) => {
          try {
            const row = (payload.new ?? payload.old) as LocationRow;
            if (row?.latitude != null) events.onLocation?.(row);
          } catch {}
        },
      );
    }

    if (events.onStay) {
      channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'stays', filter: `user_id=eq.${partnerId}` },
        (payload: RealtimePostgresChangesPayload<Record<string, unknown>>) => {
          try {
            const row = (payload.new ?? payload.old) as StayRow;
            if (row?.id != null) events.onStay?.(row);
          } catch {}
        },
      );
    }

    if (events.onProfile) {
      channel.on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'profiles', filter: `id=eq.${partnerId}` },
        (payload: RealtimePostgresChangesPayload<Record<string, unknown>>) => {
          try { events.onProfile?.(payload.new as Profile); } catch {}
        },
      );
    }

    channel.subscribe();
  } catch (e) {
    console.warn('[同行] 订阅伴侣数据失败:', e);
  }
  return () => {
    if (channel) { try { void supabase.removeChannel(channel); } catch {} }
  };
}

/**
 * 订阅共享纪念日表的变化。RLS 保证只能收到「我或伴侣」那一行的事件，
 * 因此不过滤也能安全使用；一端改动，另一端立即收到。
 */
export function subscribeCoupleAnniversaries(onChange: () => void): () => void {
  // 唯一 topic：首页和纪念日页会各自订阅，固定名字在异步移除时会被复用，
  // 导致对已 subscribe 的 channel 再注册回调而抛错（页面直接进错误页）。
  const topic = `couple-anniversaries-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  let channel: ReturnType<typeof supabase.channel> | null = null;
  try {
    channel = supabase.channel(topic);
    channel.on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'couple_anniversaries' },
      () => { try { onChange(); } catch {} },
    );
    channel.subscribe();
  } catch (e) {
    console.warn('[同行] 订阅纪念日失败:', e);
  }
  return () => {
    if (channel) { try { void supabase.removeChannel(channel); } catch {} }
  };
}

/** ==================== 实时截屏共享 ==================== */

export interface ScreenShareRequest {
  id: string;
  requester_id: string;
  target_id: string;
  status: 'pending' | 'accepted' | 'declined' | 'expired';
  created_at: string;
  responded_at: string | null;
  error_msg?: string | null;
}

export interface ScreenShareRow {
  id: string;
  from_id: string;
  to_id: string;
  request_id: string | null;
  storage_path: string;
  created_at: string;
}

/** 发起「看 TA 屏幕」请求：插一条 pending 记录，对方 Realtime 收到 */
export async function createScreenShareRequest(targetId: string): Promise<string> {
  const me = await ensureSignedIn();
  const { data, error } = await supabase
    .from('screen_share_requests')
    .insert({ requester_id: me, target_id: targetId, status: 'pending' })
    .select('id')
    .single();
  if (error) throw new Error('发起请求失败：' + error.message);
  return (data as { id: string }).id;
}

/** 响应请求：接受 / 拒绝。errorMsg 用于把截屏失败原因回传给请求方（列可能不存在，自动忽略） */
export async function respondScreenShareRequest(
  id: string,
  status: 'accepted' | 'declined',
  errorMsg?: string,
): Promise<void> {
  const base: Record<string, unknown> = { status, responded_at: new Date().toISOString() };
  // 先尝试写失败原因；若用户尚未执行含 error_msg 列的新 SQL，则自动回退到只写状态，
  // 保证 declined/accepted 一定能落库，请求方不会因列不存在而干等超时。
  if (errorMsg) {
    const withMsg = await supabase
      .from('screen_share_requests')
      .update({ ...base, error_msg: errorMsg.slice(0, 200) })
      .eq('id', id);
    if (!withMsg.error) return;
  }
  const { error } = await supabase
    .from('screen_share_requests')
    .update(base)
    .eq('id', id);
  if (error) throw new Error('响应请求失败：' + error.message);
}

/** 把过期的 pending 请求标记 expired（超过 60 秒没人响应） */
export async function expireOldRequests(): Promise<void> {
  const cutoff = new Date(Date.now() - 60_000).toISOString();
  await supabase
    .from('screen_share_requests')
    .update({ status: 'expired' })
    .eq('status', 'pending')
    .lt('created_at', cutoff);
}

/** 上传截屏图片到私有 bucket，返回 storage_path */
export async function uploadScreenShot(base64Jpeg: string): Promise<string> {
  const me = await ensureSignedIn();
  const bytes = Uint8Array.from(atob(base64Jpeg), (c) => c.charCodeAt(0));
  const path = `${me}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
  const { error } = await supabase.storage
    .from('screen-shots')
    .upload(path, bytes, { contentType: 'image/jpeg', upsert: false });
  if (error) throw new Error('上传截屏失败：' + error.message);
  return path;
}

/** 发送截屏给对方：写一条记录 + 拿签名 URL */
export async function sendScreenShot(
  toId: string,
  storagePath: string,
  requestId: string | null,
): Promise<ScreenShareRow> {
  const me = await ensureSignedIn();
  const { data, error } = await supabase
    .from('screen_shares')
    .insert({ from_id: me, to_id: toId, storage_path: storagePath, request_id: requestId })
    .select('*')
    .single();
  if (error) throw new Error('发送截屏失败：' + error.message);
  return data as ScreenShareRow;
}

/** 取最新的截屏（对方发给我的） */
export async function getLatestScreenShare(): Promise<ScreenShareRow | null> {
  const me = await getMyUserId();
  if (!me) return null;
  const { data } = await supabase
    .from('screen_shares')
    .select('*')
    .eq('to_id', me)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  return data as ScreenShareRow | null;
}

/** 取私有图片的签名 URL（有效期 5 分钟） */
export async function getScreenShotUrl(storagePath: string): Promise<string | null> {
  const { data, error } = await supabase.storage
    .from('screen-shots')
    .createSignedUrl(storagePath, 300);
  if (error || !data) return null;
  return data.signedUrl;
}

/** 订阅：发给我的新截屏 */
export function subscribeScreenShares(onNew: (row: ScreenShareRow) => void): () => void {
  const me = currentUserIdCache;
  if (!me) return () => {};
  const topic = `screen-shares-${me}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  let channel: ReturnType<typeof supabase.channel> | null = null;
  try {
    channel = supabase.channel(topic);
    channel.on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'screen_shares', filter: `to_id=eq.${me}` },
      (payload: RealtimePostgresChangesPayload<Record<string, unknown>>) => {
        try { onNew(payload.new as unknown as ScreenShareRow); } catch {}
      },
    );
    channel.subscribe();
  } catch (e) {
    console.warn('[同行] 订阅截屏失败:', e);
  }
  return () => {
    if (channel) { try { void supabase.removeChannel(channel); } catch {} }
  };
}

/** 订阅：发给我的截屏请求（target_id = 我） */
export function subscribeScreenRequests(
  onRequest: (row: ScreenShareRequest) => void,
): () => void {
  const me = currentUserIdCache;
  if (!me) return () => {};
  const topic = `screen-requests-${me}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  let channel: ReturnType<typeof supabase.channel> | null = null;
  try {
    channel = supabase.channel(topic);
    channel.on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'screen_share_requests', filter: `target_id=eq.${me}` },
      (payload: RealtimePostgresChangesPayload<Record<string, unknown>>) => {
        try { onRequest(payload.new as unknown as ScreenShareRequest); } catch {}
      },
    );
    channel.subscribe();
  } catch (e) {
    console.warn('[同行] 订阅截屏请求失败:', e);
  }
  return () => {
    if (channel) { try { void supabase.removeChannel(channel); } catch {} }
  };
}

/** 订阅：请求的响应状态变化（requester_id = 我） */
export function subscribeRequestResponse(
  requestId: string,
  onResponse: (status: 'accepted' | 'declined' | 'expired', errorMsg?: string) => void,
): () => void {
  const topic = `screen-resp-${requestId}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  let channel: ReturnType<typeof supabase.channel> | null = null;
  try {
    channel = supabase.channel(topic);
    channel.on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'screen_share_requests', filter: `id=eq.${requestId}` },
      (payload: RealtimePostgresChangesPayload<Record<string, unknown>>) => {
        try {
          const row = (payload.new as Record<string, unknown>) ?? {};
          const st = row.status;
          if (st === 'accepted' || st === 'declined' || st === 'expired') {
            const em = typeof row.error_msg === 'string' ? row.error_msg : undefined;
            onResponse(st, em);
          }
        } catch {}
      },
    );
    channel.subscribe();
  } catch (e) {
    console.warn('[同行] 订阅请求响应失败:', e);
  }
  return () => {
    if (channel) { try { void supabase.removeChannel(channel); } catch {} }
  };
}

/** 当前用户 id 缓存（供订阅函数在同步上下文里用），初始化后由 screenShare.ts 设置 */
export let currentUserIdCache: string | null = null;
export function setCurrentUserIdCache(id: string | null): void {
  currentUserIdCache = id;
}

/** 查发给我的、仍处于 pending 的截屏请求（切回前台时主动拉，绕开 Realtime 断连） */
export async function getMyPendingScreenRequests(): Promise<ScreenShareRequest[]> {
  const me = currentUserIdCache ?? (await getMyUserId());
  if (!me) return [];
  const { data } = await supabase
    .from('screen_share_requests')
    .select('*')
    .eq('target_id', me)
    .eq('status', 'pending')
    .order('created_at', { ascending: false })
    .limit(5);
  return (data ?? []) as ScreenShareRequest[];
}

/** 查单个请求状态 + 失败原因（请求方轮询用，代替只靠 Realtime UPDATE） */
export async function getScreenShareRequestStatus(
  id: string,
): Promise<{ status: 'pending' | 'accepted' | 'declined' | 'expired' | null; errorMsg?: string }> {
  // 先尝试带 error_msg 查询；列不存在时回退到只查 status（兼容未执行新 SQL 的用户）
  let query = await supabase
    .from('screen_share_requests')
    .select('status, error_msg')
    .eq('id', id)
    .maybeSingle();
  if (query.error) {
    query = await supabase
      .from('screen_share_requests')
      .select('status')
      .eq('id', id)
      .maybeSingle();
  }
  const row = query.data as Record<string, unknown> | null;
  const status = (row?.status as 'pending' | 'accepted' | 'declined' | 'expired') ?? null;
  const errorMsg = typeof row?.error_msg === 'string' ? (row.error_msg as string) : undefined;
  return { status, errorMsg };
}

/** 查某个时间点之后发给我的新截图（请求方轮询收图，绕开 Realtime 断连）
 *  注意：客户端时钟可能与服务端不一致，此函数保留仅作兼容；收图优先用 getScreenSharesByRequest。 */
export async function getScreenSharesSince(sinceIso: string): Promise<ScreenShareRow[]> {
  const me = currentUserIdCache ?? (await getMyUserId());
  if (!me) return [];
  const { data } = await supabase
    .from('screen_shares')
    .select('*')
    .eq('to_id', me)
    .gt('created_at', sinceIso)
    .order('created_at', { ascending: false })
    .limit(5);
  return (data ?? []) as ScreenShareRow[];
}

/** 按请求 id 精确查本次请求对应的截图（最可靠：不依赖客户端时钟）。
 *  被请求方发图时会把 request_id 一并写入，请求方据此精准定位，杜绝「时间差导致查不到图」。 */
export async function getScreenSharesByRequest(requestId: string): Promise<ScreenShareRow[]> {
  const { data } = await supabase
    .from('screen_shares')
    .select('*')
    .eq('request_id', requestId)
    .order('created_at', { ascending: false })
    .limit(5);
  return (data ?? []) as ScreenShareRow[];
}

/** 诊断：取指定请求的最新状态 + 对应截图数量，供请求方超时后自助排查 */
export async function diagnoseScreenShare(requestId: string): Promise<{
  status: string | null;
  errorMsg?: string;
  createdAt?: string;
  respondedAt?: string;
  shotCount: number;
}> {
  const req = await supabase
    .from('screen_share_requests')
    .select('status, error_msg, created_at, responded_at')
    .eq('id', requestId)
    .maybeSingle();
  const row = (req.data ?? {}) as Record<string, unknown>;
  const shots = await getScreenSharesByRequest(requestId);
  return {
    status: (row.status as string) ?? null,
    errorMsg: typeof row.error_msg === 'string' ? (row.error_msg as string) : undefined,
    createdAt: typeof row.created_at === 'string' ? (row.created_at as string) : undefined,
    respondedAt: typeof row.responded_at === 'string' ? (row.responded_at as string) : undefined,
    shotCount: shots.length,
  };
}

/** ==================== 三个情侣共享功能 ====================
 *  今日记录 / 悄悄话心愿 / 宠物 —— 复用「情侣共享一行 + RPC + Realtime」模式。
 *  与纪念日一致：一对情侣共享同一行（owner_id = couple_owner_id()），一方改动实时推给另一方。
 */

export async function getCoupleDailyLog(): Promise<Record<string, unknown> | null> {
  try {
    const { data, error } = await supabase.rpc('get_couple_daily_log');
    if (error) return null;
    if (!data) return null;
    const row = data as { data?: unknown; updated_at?: string };
    return {
      data: (row.data && typeof row.data === 'object') ? row.data as Record<string, unknown> : {},
      updated_at: row.updated_at,
    };
  } catch { return null; }
}

export async function saveCoupleDailyLog(data: Record<string, unknown>): Promise<boolean> {
  try {
    const { error } = await supabase.rpc('save_couple_daily_log', { p_data: data });
    if (error) { console.warn('[同行] 今日记录云端同步失败:', error.message); return false; }
    return true;
  } catch { return false; }
}

export async function getCoupleNotes(): Promise<{ whisper: string; wishes: unknown[]; updated_at?: string } | null> {
  try {
    const { data, error } = await supabase.rpc('get_couple_notes');
    if (error || !data) return null;
    const row = data as { whisper?: string; wishes?: unknown; updated_at?: string };
    return {
      whisper: typeof row.whisper === 'string' ? row.whisper : '',
      wishes: Array.isArray(row.wishes) ? row.wishes : [],
      updated_at: row.updated_at,
    };
  } catch { return null; }
}

export async function saveCoupleNotes(whisper: string, wishes: unknown[]): Promise<boolean> {
  try {
    const { error } = await supabase.rpc('save_couple_notes', { p_whisper: whisper, p_wishes: wishes });
    if (error) { console.warn('[同行] 悄悄话云端同步失败:', error.message); return false; }
    return true;
  } catch { return false; }
}

/**
 * 订阅共享表的变化：任一方改动，另一方立即收到回调。
 * RLS 保证只会收到「我或伴侣」那一行，因此无需 filter。
 */
export function subscribeCoupleExtras(onChange: (table: 'daily_log' | 'notes' | 'meetings') => void): () => void {
  const topic = `couple-extras-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  let channel: ReturnType<typeof supabase.channel> | null = null;
  try {
    channel = supabase.channel(topic);
    const mk = (table: 'couple_daily_log' | 'couple_notes' | 'couple_meetings', key: 'daily_log' | 'notes' | 'meetings') =>
      (payload: RealtimePostgresChangesPayload<Record<string, unknown>>) => {
        try {
          const row = payload.new as Record<string, unknown> | null;
          if (row && typeof row.owner_id === 'string') onChange(key);
        } catch {}
      };
    channel.on('postgres_changes', { event: '*', schema: 'public', table: 'couple_daily_log' }, mk('couple_daily_log', 'daily_log'));
    channel.on('postgres_changes', { event: '*', schema: 'public', table: 'couple_notes' }, mk('couple_notes', 'notes'));
    channel.on('postgres_changes', { event: '*', schema: 'public', table: 'couple_meetings' }, mk('couple_meetings', 'meetings'));
    channel.subscribe();
  } catch (e) {
    console.warn('[同行] 订阅共享功能失败:', e);
  }
  return () => {
    if (channel) { try { void supabase.removeChannel(channel); } catch {} }
  };
}

/** ==================== 见面记录（次数 / 时间 / 趣事 / 照片）==================== */

export interface CoupleMeetingsResult {
  data: Record<string, unknown>;
  updated_at?: string;
}

/** 读取这对情侣的见面记录（未建表 / 未配对时返回 null） */
export async function getCoupleMeetings(): Promise<CoupleMeetingsResult | null> {
  try {
    const { data, error } = await supabase.rpc('get_couple_meetings');
    if (error) return null;
    if (!data) return null;
    const row = data as { data?: unknown; updated_at?: string };
    return {
      data: (row.data && typeof row.data === 'object') ? row.data as Record<string, unknown> : {},
      updated_at: row.updated_at,
    };
  } catch { return null; }
}

/** 保存整份见面记录（双方共用一行） */
export async function saveCoupleMeetings(data: Record<string, unknown>): Promise<boolean> {
  try {
    const { error } = await supabase.rpc('save_couple_meetings', { p_data: data });
    if (error) { console.warn('[同行] 见面记录云端同步失败:', error.message); return false; }
    return true;
  } catch { return false; }
}

/** 上传见面照片到 meeting-photos 私有桶，返回 storage_path（形如 {userId}/{uuid}.jpg） */
export async function uploadMeetingPhoto(base64Jpeg: string): Promise<string> {
  const me = await ensureSignedIn();
  const bytes = Uint8Array.from(atob(base64Jpeg), (c) => c.charCodeAt(0));
  const path = `${me}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
  const { error } = await supabase.storage
    .from('meeting-photos')
    .upload(path, bytes, { contentType: 'image/jpeg', upsert: false });
  if (error) throw new Error('上传照片失败：' + error.message);
  return path;
}

/** 取见面照片的签名 URL（有效期 10 分钟） */
export async function getMeetingPhotoUrl(storagePath: string): Promise<string | null> {
  try {
    const { data, error } = await supabase.storage
      .from('meeting-photos')
      .createSignedUrl(storagePath, 600);
    if (error || !data) return null;
    return data.signedUrl;
  } catch { return null; }
}

/** 删除见面照片 */
export async function deleteMeetingPhoto(storagePath: string): Promise<void> {
  try {
    await supabase.storage.from('meeting-photos').remove([storagePath]);
  } catch {}
}
