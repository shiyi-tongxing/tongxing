import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase, ensureSignedIn } from './supabase';
import { isDemoMode } from './demo';
import { getDeviceId } from './deviceId';

/**
 * 服务端激活码系统（v82）。
 * 设计：
 *  - 服务端为准：status 从 RPC get_activation_status 读，封码后立刻失效。
 *  - 本地缓存兜底：拿到 active 后缓存 {code, ts}，断网/弱网时凭缓存放行，
 *    避免已付费用户在信号差的地方打不开 APP；但缓存有 7 天上限，超期必须联网复核。
 *  - 老用户豁免由服务端 is_activated 判定（注册时间早于基准），客户端无需关心。
 *  - 演示模式（未配置 Supabase）直接放行。
 */

const CACHE_KEY = 'tongxing.activation.cache.v1';
const CACHE_MAX_AGE_MS = 7 * 24 * 3600_000;

export type ActivationResult =
  | { active: true; reason: 'legacy' | 'code' | 'cache' | 'reclaimed'; code: string | null }
  | { active: false; reason: 'none' | 'error' | 'offline'; code: null };

interface CacheShape {
  code: string | null;
  ts: number;
  userId?: string;
}

async function readCache(): Promise<CacheShape | null> {
  try {
    const raw = await AsyncStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw) as CacheShape;
    if (!o || typeof o.ts !== 'number') return null;
    return o;
  } catch {
    return null;
  }
}

async function writeCache(code: string | null, userId?: string): Promise<void> {
  try {
    const v: CacheShape = { code, ts: Date.now(), userId };
    await AsyncStorage.setItem(CACHE_KEY, JSON.stringify(v));
  } catch {}
}

async function clearCache(): Promise<void> {
  try { await AsyncStorage.removeItem(CACHE_KEY); } catch {}
}

/** 查询当前激活状态：优先服务端，失败走本地缓存。 */
export async function checkActivation(): Promise<ActivationResult> {
  if (isDemoMode()) return { active: true, reason: 'legacy', code: null };

  try {
    await ensureSignedIn();
    const deviceId = await getDeviceId();
    // v85：优先用带 device_id 的新函数（支持重装找回）；若服务端还没升级 SQL，
    // 旧函数不认这个参数会报错 → 自动回退到无参调用，保证没跑 SQL 前也能正常验证。
    let rpc = await supabase.rpc('get_activation_status', { p_device_id: deviceId });
    if (rpc.error) rpc = await supabase.rpc('get_activation_status');
    const { data, error } = rpc;
    if (error) throw error;
    const row = (data ?? {}) as { active?: boolean; reason?: string; code?: string | null };
    const me = await supabase.auth.getSession().then((s) => s.data.session?.user?.id);

    if (row.active === true) {
      await writeCache(row.code ?? null, me);
      // reclaimed = 服务端用 device_id 把旧名额转移给了新 user_id（重装找回成功）
      const why = row.reason === 'legacy' ? 'legacy'
        : row.reason === 'reclaimed' ? 'reclaimed' : 'code';
      return { active: true, reason: why, code: row.code ?? null };
    }

    // 服务端明确未激活（新设备未兑换）→ 清掉旧缓存（防止封码后残留缓存放行）
    await clearCache();
    return { active: false, reason: 'none', code: null };
  } catch {
    // 网络/服务异常：凭本地缓存放行（7 天内），否则视为离线未激活
    const cache = await readCache();
    if (cache && Date.now() - cache.ts <= CACHE_MAX_AGE_MS) {
      return { active: true, reason: 'cache', code: cache.code };
    }
    return { active: false, reason: 'offline', code: null };
  }
}

export type RedeemResult =
  | { ok: true; reason: 'ok' | 'used' }
  | { ok: false; reason: 'invalid' | 'revoked' | 'full' | 'noauth' | 'error' };

export const REDEEM_ERROR_TEXT: Record<string, string> = {
  invalid: '激活码不存在，请检查是否输错',
  revoked: '该激活码已被停用，请联系卖家',
  full: '该激活码已绑定满 2 台设备（一对情侣各一台）',
  noauth: '登录未完成，请稍后重试',
  error: '激活失败，请检查网络后重试',
};

/** 兑换激活码。成功后写本地缓存。 */
export async function redeemActivationCode(code: string): Promise<RedeemResult> {
  if (isDemoMode()) return { ok: true, reason: 'ok' };
  const normalized = code.trim().toUpperCase();
  if (!normalized) return { ok: false, reason: 'invalid' };
  try {
    await ensureSignedIn();
    const deviceId = await getDeviceId();
    // v85：优先用带 device_id 的新函数（满员时可触发僵尸回收 / 重装找回）；
    // 服务端未升级 SQL 时旧函数不认该参数 → 回退单参数调用。
    let rpc = await supabase.rpc('redeem_activation_code', { p_code: normalized, p_device_id: deviceId });
    if (rpc.error) rpc = await supabase.rpc('redeem_activation_code', { p_code: normalized });
    const { data, error } = rpc;
    if (error) throw error;
    const row = (data ?? {}) as { ok?: boolean; reason?: string; code?: string | null };
    if (row.ok === true) {
      await writeCache(row.code ?? normalized);
      return { ok: true, reason: row.reason === 'used' || row.reason === 'reclaimed' ? 'used' : 'ok' };
    }
    const reason = (row.reason ?? 'error') as 'invalid' | 'revoked' | 'full' | 'noauth' | 'error';
    return { ok: false, reason };
  } catch {
    return { ok: false, reason: 'error' };
  }
}
