import { NativeModules, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { MOOD_META, type PartnerSnapshot, type DisplaySettings } from './types';

const BG_VERSION_KEY = 'tongxing.lockscreen.bgVersion';
const HOME_WHISPER_KEY = 'tongxing.home-whisper.v1';
/** 最近一次伴侣快照 + 展示设置：持久化后，后台唤醒（JS 上下文重建）也能重绘锁屏卡片 */
const LAST_SNAP_KEY = 'tongxing.lockscreen.lastSnap.v1';

/** 读取对方悄悄话（长期保留、不按跨天清空），供锁屏卡片展示 */
async function getPartnerWhisperText(): Promise<string> {
  try {
    const raw = await AsyncStorage.getItem(HOME_WHISPER_KEY);
    if (!raw) return '';
    const rec = JSON.parse(raw) as { text?: string };
    return String(rec?.text || '').trim();
  } catch {
    return '';
  }
}
/** 最近一次快照缓存：选完背景图后用它立即重绘锁屏，不必等下一次定位刷新 */
let lastSnap: PartnerSnapshot | null = null;
let lastSettings: DisplaySettings | null = null;

/** v93 省电：灵动岛展示内容指纹。后台每 60s 采集一次，静止时展示内容几乎不变，
 *  过去每次都真实调用 ActivityKit.update 唤醒灵动岛，是 iOS 待机发热的主因。
 *  指纹忽略 timeText（时间文案每分钟都会变，但它不来自伴侣数据的实质变化），
 *  只在实质内容（位置/距离/电量/悄悄话/背景/在线状态）变化时才更新灵动岛。 */
let lastIslandFingerprint = '';
/** 兜底：即使内容没变，最多 10 分钟强制刷新一次，防止灵动岛被系统回收后起不来、时间停在旧值 */
const ISLAND_MAX_QUIET_MS = 10 * 60_000;
let lastIslandUpdateAt = 0;

/** 生成灵动岛展示内容指纹（忽略时间文案） */
function islandFingerprint(payload: Record<string, any>): string {
  const { timeText: _t, ...rest } = payload;
  return JSON.stringify(rest);
}

/**
 * iOS 灵动岛（Live Activity）桥接。
 * 原生模块未接入 / 安卓平台时全部静默降级，不影响主功能。
 */

interface LiveActivityNative {
  areActivitiesEnabled(): Promise<boolean>;
  isActive(): Promise<boolean>;
  startOrUpdate(payload: string): Promise<boolean>;
  end(): Promise<boolean>;
  saveBackground?(base64: string): Promise<boolean>;
  clearBackground?(): Promise<boolean>;
}

function getBridge(): LiveActivityNative | null {
  if (Platform.OS !== 'ios') return null;
  return (NativeModules as any).LiveActivityBridge ?? null;
}

/** 当前设备/构建是否支持灵动岛 */
export function isLiveActivityAvailable(): boolean {
  return !!getBridge();
}

/** 系统是否允许实时活动（用户可能在系统设置里关闭） */
export async function areActivitiesEnabled(): Promise<boolean> {
  const b = getBridge();
  if (!b) return false;
  try { return await b.areActivitiesEnabled(); } catch { return false; }
}

/** 读取锁屏背景图版本号（0 = 未设置自定义背景） */
export async function getLockScreenBgVersion(): Promise<number> {
  try {
    const v = await AsyncStorage.getItem(BG_VERSION_KEY);
    return v ? parseInt(v, 10) || 0 : 0;
  } catch {
    return 0;
  }
}

/** 把伴侣快照组织成灵动岛要展示的文案 */
async function buildPayload(snap: PartnerSnapshot): Promise<Record<string, any>> {
  const bgVersion = await getLockScreenBgVersion();
  const mood = snap.mood && snap.mood !== 'none' ? snap.mood : null;
  const moodMeta = mood ? MOOD_META[mood] : null;

  let distanceText = '';
  if (snap.distanceMeters != null) {
    const d = snap.distanceMeters;
    // v88：50 米内（含）显示「就在你身边」，不再显示具体米数；超过 50m 仍按原格式显示
    distanceText = d <= 50
      ? '就在你身边'
      : (d < 1000 ? `${Math.round(d)}m` : `${(d / 1000).toFixed(1)}km`);
  }

  let stayText = '';
  if (snap.staySeconds >= 60) {
    const mins = Math.floor(snap.staySeconds / 60);
    stayText = mins >= 60 ? `停留 ${Math.floor(mins / 60)} 小时` : `停留 ${mins} 分钟`;
  }

  let batteryText = '';
  if (snap.batteryLevel != null) {
    // batteryLevel 本身就是 0-100 的整数（StatusCard / 低电量提醒都直接当百分数用），
    // 之前误乘 100 导致 22% 显示成 2200%。这里再 clamp 一次防止异常值。
    const lvl = Math.max(0, Math.min(100, Math.round(snap.batteryLevel)));
    batteryText = `电量 ${lvl}%`;
  }

  const timeText = new Date(snap.updatedAt).toLocaleTimeString('zh-CN', {
    hour: '2-digit', minute: '2-digit',
  });

  return {
    pairId: 'couple',
    partnerName: snap.name || 'TA',
    partnerEmoji: snap.avatarEmoji || '❤️',
    placeText: snap.placeName || '位置未知',
    distanceText,
    stayText,
    moodEmoji: moodMeta?.emoji ?? '',
    moodText: moodMeta?.label ?? '',
    batteryText,
    timeText,
    whisperText: await getPartnerWhisperText(),
    isLive: snap.isLive,
    bgVersion,
  };
}

/** 根据设置开关，同步灵动岛（有则更新，无则启动） */
export async function syncLiveActivityFromSnapshot(
  snap: PartnerSnapshot,
  settings: DisplaySettings,
): Promise<void> {
  // 缓存最近快照与设置，供「选完背景图立即重绘」和后台唤醒重绘使用
  lastSnap = snap;
  lastSettings = settings;
  // 持久化：后台唤醒时 JS 内存缓存为空，需要从这里恢复才能重绘锁屏
  try { void AsyncStorage.setItem(LAST_SNAP_KEY, JSON.stringify({ snap, settings })); } catch {}
  const b = getBridge();
  if (!b) return;
  if (!settings.dynamicIsland) {
    // 开关关闭时，若当前有活动则结束
    try {
      if (await b.isActive()) await b.end();
    } catch {}
    return;
  }
  try {
    const payload = await buildPayload(snap);
    const fp = islandFingerprint(payload);
    const now = Date.now();
    const quietEnough = now - lastIslandUpdateAt < ISLAND_MAX_QUIET_MS;

    // v93 省电：内容没实质变化、且距上次刷新未超过兜底时间时，跳过 ActivityKit 更新。
    // 但要先确认活动还在——若已被系统回收，必须重新拉起，否则灵动岛会消失。
    if (fp === lastIslandFingerprint && quietEnough) {
      let active = true;
      try { active = await b.isActive(); } catch {}
      if (active) return;
    }

    await b.startOrUpdate(JSON.stringify(payload));
    lastIslandFingerprint = fp;
    lastIslandUpdateAt = now;
  } catch (e) {
    console.warn('[同行] 灵动岛更新失败:', e);
  }
}

/**
 * 背景图变更后立即重绘锁屏卡片：用缓存的最近快照重新 startOrUpdate，
 * 新的 bgVersion 会触发 Widget 从共享容器重新读取背景图。
 */
export async function refreshLiveActivityBackground(): Promise<void> {
  const b = getBridge();
  if (!b) return;
  // 前台内存缓存优先；后台唤醒时为空，则从持久化快照恢复
  let snap = lastSnap;
  let settings = lastSettings;
  if (!snap || !settings) {
    try {
      const raw = await AsyncStorage.getItem(LAST_SNAP_KEY);
      if (raw) {
        const cached = JSON.parse(raw) as { snap?: PartnerSnapshot; settings?: DisplaySettings };
        snap = cached.snap || null;
        settings = cached.settings || null;
        lastSnap = snap;
        lastSettings = settings;
      }
    } catch {}
  }
  if (!snap || !settings || !settings.dynamicIsland) return;
  try {
    const payload = await buildPayload(snap);
    await b.startOrUpdate(JSON.stringify(payload));
    // v93：换背景已真实重绘，同步指纹，避免下次常规同步误判为「内容未变」而跳过
    lastIslandFingerprint = islandFingerprint(payload);
    lastIslandUpdateAt = Date.now();
  } catch (e) {
    console.warn('[同行] 锁屏背景刷新失败:', e);
  }
}

/**
 * v29：主动确保灵动岛已启动。
 * 进入首页 / 切回前台 / 配对成功时调用，传入当前快照。
 * 这样即便定位更新回调暂时没触发（如后台被冻结），只要有快照就能把灵动岛拉起来。
 */
export async function ensureLiveActivity(
  snap: PartnerSnapshot | null,
  settings: DisplaySettings,
): Promise<void> {
  if (!snap) return;
  await syncLiveActivityFromSnapshot(snap, settings);
}

/** 灵动岛运行状态诊断：可用性 / 系统开关 / 是否在跑 */
export async function diagnoseLiveActivity(): Promise<{
  available: boolean;
  systemEnabled: boolean | null;
  active: boolean;
}> {
  const b = getBridge();
  if (!b) return { available: false, systemEnabled: null, active: false };
  const [systemEnabled, active] = await Promise.all([
    areActivitiesEnabled().catch(() => null),
    b.isActive().catch(() => false),
  ]);
  return { available: true, systemEnabled, active };
}

/** 设置页开关切换时主动同步：打开时按当前快照启动，关闭时结束 */
export async function syncLiveActivity(enabled: boolean): Promise<void> {
  const b = getBridge();
  if (!b) return;
  try {
    if (!enabled) {
      await b.end();
    }
    // 打开时无需立刻启动：下一次快照刷新会自动 startOrUpdate
  } catch {}
}

/** 解绑 / 退出时结束灵动岛 */
export async function endLiveActivity(): Promise<void> {
  const b = getBridge();
  if (!b) return;
  try { await b.end(); } catch {}
}

/**
 * 设置锁屏卡片自定义背景图。
 * base64 为 JPEG 数据（不含 data: 前缀）。写入 App Group 后递增版本号并立即重绘。
 */
export async function setLockScreenBackground(base64: string): Promise<boolean> {
  const b = getBridge();
  if (!b?.saveBackground) {
    throw new Error('此安装包不含锁屏背景图原生模块，请升级到最新版');
  }
  // 剥掉可能的 data URI 前缀（双保险，原生侧也做了容错）
  let clean = (base64 || '').trim();
  const comma = clean.indexOf(',');
  if (clean.toLowerCase().startsWith('data:') && comma > 0) {
    clean = clean.slice(comma + 1);
  }
  if (!clean) throw new Error('照片数据为空');
  try {
    const ok = await b.saveBackground(clean);
    if (!ok) throw new Error('原生保存返回失败');
    const v = (await getLockScreenBgVersion()) + 1;
    await AsyncStorage.setItem(BG_VERSION_KEY, String(v));
    await refreshLiveActivityBackground();
    return true;
  } catch (e) {
    console.warn('[同行] 保存锁屏背景失败:', e);
    // 原生 reject 的 message（如 BG_BAD_DATA / BG_NO_CONTAINER）透传给 UI
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(msg || '保存失败');
  }
}

/** 清除自定义背景图，恢复系统默认深色卡片 */
export async function clearLockScreenBackground(): Promise<boolean> {
  const b = getBridge();
  if (!b?.clearBackground) return false;
  try {
    await b.clearBackground();
    await AsyncStorage.setItem(BG_VERSION_KEY, '0');
    await refreshLiveActivityBackground();
    return true;
  } catch (e) {
    console.warn('[同行] 清除锁屏背景失败:', e);
    return false;
  }
}

/**
 * 锁屏卡片「透明模式」开关（v51）。
 * 苹果不允许 Live Activity 渲染用户自定义图片（会被压成黑/灰底），
 * 因此改为让卡片底色透明、直接透出锁屏壁纸颜色。这里只切换版本号，不存图片。
 * 开：bgVersion 置为 >0（触发 Widget 用 .activityBackgroundTint(.clear) 透出壁纸）
 * 关：bgVersion 置 0（恢复默认深色卡片）
 */
export async function setLockScreenTransparent(enabled: boolean): Promise<boolean> {
  const b = getBridge();
  if (!b) return false;
  try {
    // 清掉历史遗留的旧图片数据（透明模式不依赖图片，避免无谓占用 ContentState）
    try { await b.clearBackground?.(); } catch {}
    const cur = await getLockScreenBgVersion();
    const v = enabled ? Math.max(1, cur) : 0;
    await AsyncStorage.setItem(BG_VERSION_KEY, String(v));
    await refreshLiveActivityBackground();
    return true;
  } catch (e) {
    console.warn('[同行] 设置锁屏透明模式失败:', e);
    return false;
  }
}
