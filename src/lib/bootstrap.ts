import { ensureSignedIn, ensureSessionHealthy, getMyProfile } from './supabase';
import { saveSession } from './session';
import { restoreStayState, setGeocodeEnabled } from './stayDetection';
import { loadSettings } from './settings';

let initialized = false;

/** APP 启动时调用一次：登录 → 恢复会话 → 恢复停留状态 */
export async function initApp(): Promise<void> {
  if (initialized) return;
  initialized = true;
  try {
    await ensureSignedIn();
    // v84：冷启动时也做一次会话健康恢复——后台冻结期间 token 可能已过期，
    // ensureSignedIn 只看本地有没有 user、不刷新 token，紧随其后的读写会被拒。
    await ensureSessionHealthy();
    const [profile, settings] = await Promise.all([getMyProfile(), loadSettings()]);
    setGeocodeEnabled(settings.enableGeocode);
    if (profile) {
      await saveSession(profile.id, profile.partner_id);
      await restoreStayState();
    }
  } catch (e) {
    console.warn('[同行] 初始化失败:', e);
  }
}
