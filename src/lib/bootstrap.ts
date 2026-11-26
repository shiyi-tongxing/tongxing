import { ensureSignedIn, getMyProfile } from './supabase';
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
