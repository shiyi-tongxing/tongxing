import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import * as Battery from 'expo-battery';
import * as Network from 'expo-network';
import { Linking, Platform, NativeEventEmitter, NativeModules, AppState } from 'react-native';
import {
  getNativePosition,
  startNativeContinuous,
  stopNativeContinuous,
  startNativeForegroundService,
  stopNativeForegroundService,
  isNativeForegroundServiceRunning,
  hasNativeLocation,
  NATIVE_LOCATION_EVENT,
  type NativeCoords,
} from './nativeLocation';
import {
  FOREGROUND_INTERVAL_MS,
  GEOFENCE_TASK_NAME,
  LIVE_THRESHOLD_MS,
  LOW_BATTERY_DISTANCE_MULTIPLIER,
  LOW_BATTERY_INTERVAL_MULTIPLIER,
  LOW_BATTERY_THRESHOLD,
  LOCATION_ACCURACY,
  LOCATION_INTERVAL_MS,
  LOCATION_TASK_NAME,
  MOVE_PROBE_RADIUS_METERS,
  REPORT_DISTANCE_METERS,
  REPORT_MAX_INTERVAL_FOREGROUND_MS,
  REPORT_MAX_INTERVAL_MS,
} from './config';
import { ensureSignedIn, getLatestLocation, getCurrentStay, publishLocation, getPartnerProfile } from './supabase';
import { loadSettings } from './settings';
import { getPartnerId, getPartnerMeta, savePartnerMeta } from './session';
import { processLocationSample } from './stayDetection';
import { publishSnapshotToWidgets } from './widgetBridge';
import { showPersistentNotification } from './notifications';
import { haversineDistance } from './geo';
import { getMyMood } from './mood';
import { syncLiveActivityFromSnapshot } from './liveActivity';
import type { LocationSample, PartnerSnapshot, StayRow, LocationRow, NetworkKind } from './types';
import { encodeNetworkMood, decodeSpeed } from './types';

/** ---------- 权限 ---------- */

export interface PermissionResult {
  foreground: boolean;
  background: boolean;
  message?: string;
}

export async function requestLocationPermissions(): Promise<PermissionResult> {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (fg.status !== 'granted') {
    return { foreground: false, background: false, message: '需要定位权限才能共享位置' };
  }

  const bg = await Location.requestBackgroundPermissionsAsync();
  if (bg.status === 'granted') {
    return { foreground: true, background: true };
  }

  // Android 11+ / iOS 拒绝时，引导到系统设置开启「始终允许」
  if (Platform.OS === 'android' || bg.canAskAgain === false) {
    return {
      foreground: true,
      background: false,
      message: '请在系统设置中把定位权限改为「始终允许」，这样关闭 APP 也能共享位置',
    };
  }
  return { foreground: true, background: false, message: '后台定位未开启' };
}

export async function openAppSettings() {
  await Linking.openSettings();
}

export async function isBackgroundPermissionGranted(): Promise<boolean> {
  const bg = await Location.getBackgroundPermissionsAsync();
  return bg.status === 'granted';
}

/** ---------- 前台定位 ---------- */

let foregroundSub: Location.LocationSubscription | null = null;
/** 原生持续定位订阅（国产 ROM 绕开 GMS 用），与 expo 订阅二选一 */
let nativeSub: { remove: () => void } | null = null;
/** APP 是否真正在前台（跟随 AppState，决定双阈值用前台短兜底还是后台长兜底） */
let foregroundActive = AppState.currentState === 'active';
// 切后台后前台追踪仍保持定位连续，但双阈值必须按后台省电档走，故直接监听 AppState
AppState.addEventListener('change', (state) => { foregroundActive = state === 'active'; });

/**
 * 本机最后一次「成功上报」的高精度坐标。
 * 用它算距离，与对方数据库里的坐标口径一致（双方都是各自上报的 Highest 坐标），
 * 避免「算距离时临时再定位一次」带来的精度/时间差——这是两台手机挨在一起
 * 却显示几十米误差的主因。
 */
let lastReportedSample: LocationSample | null = null;

/**
 * v80 省电：本机最近一次「采集到」的坐标（无论是否写库都更新）。
 * 专供算距离使用——采集层每 15s/60s 都在跑，这个缓存始终是新鲜的，
 * 因此算距离不必再临时开一次 Highest GPS（对方位置每次更新都会触发算距离，
 * 过去因此每 60 秒白开一次最高精度 GPS，是后台耗电大头）。
 * 与 lastReportedSample 分开：后者是写库基准，静止时必须保持旧值以累积位移。
 */
let lastAcquiredSample: LocationSample | null = null;

export async function startForegroundTracking(): Promise<void> {
  if (foregroundSub || nativeSub) return;
  const granted = await isBackgroundPermissionGranted();
  if (!granted) {
    const fg = await Location.getForegroundPermissionsAsync();
    if (fg.status !== 'granted') return;
  }

  // 安卓且具备原生模块：优先用原生 LocationManager 持续定位，彻底绕开 GMS。
  // 这是荣耀/华为等无 GMS 机型能取到坐标的关键。
  if (hasNativeLocation()) {
    nativeSub = startNativeContinuous(
      (c) => {
        void sampleFromCoords(c).then(handleLocationUpdate);
      },
      FOREGROUND_INTERVAL_MS,
      LOCATION_ACCURACY / 2,
    );
    if (nativeSub) return;
  }

  // iOS 或原生不可用时回退到 expo-location
  foregroundSub = await Location.watchPositionAsync(
    {
      accuracy: Location.Accuracy.High,
      timeInterval: FOREGROUND_INTERVAL_MS,
      distanceInterval: LOCATION_ACCURACY / 2,
    },
    (loc) => {
      void toSample(loc).then(handleLocationUpdate);
    },
  );
}

export function stopForegroundTracking(): void {
  foregroundSub?.remove();
  foregroundSub = null;
  nativeSub?.remove();
  nativeSub = null;
  stopNativeContinuous();
}

/** ---------- 后台定位任务 ---------- */

TaskManager.defineTask(LOCATION_TASK_NAME, async ({ data, error }) => {
  if (error) {
    console.warn('[同行] 后台定位任务错误:', error.message);
    return;
  }
  const locations = (data as { locations?: Location.LocationObject[] } | null)?.locations;
  const loc = locations?.[locations.length - 1];
  let sample: LocationSample | null = null;

  // 优先用 expo-location 送来的坐标（iOS / 有 GMS 的安卓）
  if (loc?.coords && Number.isFinite(loc.coords.latitude) && Number.isFinite(loc.coords.longitude)) {
    sample = await toSample(loc);
  } else if (hasNativeLocation()) {
    // 安卓无 GMS 机型：expo 后台任务拿不到坐标，改用原生 LocationManager 兜底。
    // 这是荣耀/华为后台也能持续上报的关键。
    try {
      const c = await getNativePosition(6000);
      if (c) sample = await sampleFromCoords(c);
    } catch (e) {
      console.warn('[同行] 后台原生定位兜底失败:', e);
    }
  }

  if (!sample) {
    console.warn('[同行] 后台定位任务本次未取得坐标');
    return;
  }
  await handleLocationUpdate(sample);
});

/**
 * 原生前台服务的坐标订阅（安卓真·后台）。
 * 前台服务用系统 LocationManager 定位并回传此事件，JS 收到后照常走 Supabase 上报。
 * token 由 JS 侧 Supabase SDK 自动刷新，原生层不碰认证。
 */
let fgServiceSub: { remove: () => void } | null = null;
let fgServiceListenerAttached = false;

function attachForegroundServiceListener(): void {
  if (fgServiceListenerAttached) return;
  try {
    const nativeMod = (NativeModules as any)?.NativeLocation;
    if (!nativeMod) return;
    const emitter = new NativeEventEmitter(nativeMod);
    fgServiceSub = emitter.addListener(NATIVE_LOCATION_EVENT, (c: NativeCoords) => {
      if (!c || !Number.isFinite(c.latitude) || !Number.isFinite(c.longitude)) return;
      if (Math.abs(c.latitude) < 0.01 && Math.abs(c.longitude) < 0.01) return;
      void sampleFromCoords(c).then(handleLocationUpdate);
    });
    fgServiceListenerAttached = true;
  } catch (e) {
    console.warn('[同行] 前台服务定位监听挂载失败:', e);
  }
}

export async function startBackgroundTracking(): Promise<boolean> {
  // ── 安卓：用真·原生前台服务（绕开 GMS），这是无 GMS 机型后台更新的唯一可靠路径 ──
  if (hasNativeLocation()) {
    attachForegroundServiceListener();
    const ok = startNativeForegroundService(LOCATION_INTERVAL_MS, LOCATION_ACCURACY);
    if (ok) return true;
    // 原生服务启动失败时，退回 expo 后台任务（有 GMS 的机型仍可能成功）
  }

  // ── iOS / 原生服务不可用：expo-location 后台任务 ──
  const isRunning = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME).catch(() => false);
  if (isRunning) return true;
  let granted = await isBackgroundPermissionGranted().catch(() => false);
  if (!granted) {
    // 权限状态可能是 undetermined：主动申请一次「始终允许」，侧载首次启动常见
    const perm = await Location.requestBackgroundPermissionsAsync().catch(() => null);
    granted = perm?.status === 'granted';
  }
  if (!granted) {
    console.warn('[同行] 后台定位未启动：未获得后台定位权限');
    return false;
  }

  await Location.startLocationUpdatesAsync(LOCATION_TASK_NAME, {
    // v80 省电：High≈10m 会让 iOS 后台持续开 GPS 芯片（实测 4 小时耗 41% 电）；
    // Balanced≈100m 按需融合 GPS/WiFi/基站，位置共享 + 80m 停留判定完全够用，耗电大幅下降。
    accuracy: Location.Accuracy.Balanced,
    timeInterval: LOCATION_INTERVAL_MS,
    distanceInterval: LOCATION_ACCURACY,
    showsBackgroundLocationIndicator: Platform.OS === 'ios',
    foregroundService: {
      notificationTitle: '同行正在后台共享位置',
      notificationBody: '点击可打开 APP 查看伴侣位置',
      notificationColor: '#FF5C8A',
    },
    pausesUpdatesAutomatically: false,
  });
  return true;
}

export async function stopBackgroundTracking(): Promise<void> {
  if (hasNativeLocation()) {
    stopNativeForegroundService();
    fgServiceSub?.remove();
    fgServiceSub = null;
    fgServiceListenerAttached = false;
  }
  const isRunning = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME).catch(() => false);
  if (isRunning) await Location.stopLocationUpdatesAsync(LOCATION_TASK_NAME);
}

/** ---------- 系统级地理围栏（区域监测：被杀唤醒 + 离开/回来提醒） ----------
 * 原理与 ZAI 的「重大位置变化」一致，用的是 iOS/Android 公开的 CLCircularRegion 系统监测：
 *  1) App 被手动划掉杀死后，系统仍会监测围栏，进出时唤醒 App 执行本任务；
 *  2) 任务里立即上报一次当前位置 → 伴侣端看到更新（穷人版「不点开也更新」）；
 *  3) 以本机当前位置动态布置一个「移动探测圈」，走出圈即被唤醒并重新布置，
 *     形成「走到哪跟到哪」的伪连续唤醒，逼近 ZAI 的实时效果（无 APNs 下的上限）。
 *  4) 用户设置的常用地点（家/公司等）进出时发离开/回来提醒。
 */

/** 移动探测圈的唯一标识，避免与用户常用地点围栏混淆 */
const MOVE_PROBE_ID = 'tongxing-move-probe';
TaskManager.defineTask(GEOFENCE_TASK_NAME, async ({ data, error }) => {
  if (error) {
    console.warn('[同行] 围栏任务错误:', error.message);
    return;
  }
  try {
    // v73：常用地点提醒功能已删除。围栏任务只保留「被系统唤醒后上报位置」的保活作用，
    // 不再解析进出事件、不再发任何提醒通知（移动探测圈仍会触发本任务）。

    // ① 无论进出，都趁被系统唤醒的机会取一次位置并上报（核心：被杀后也能更新）
    let sample: LocationSample | null = null;
    if (hasNativeLocation()) {
      const c = await getNativePosition(6000).catch(() => null);
      if (c) sample = await sampleFromCoords(c);
    }
    if (!sample) {
      const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }).catch(() => null);
      if (loc?.coords) sample = await toSample(loc);
    }
    if (sample) {
      // 上报 + 刷新伴侣快照/小组件/锁屏，一次搞定（内部去重，不会重复写库）
      await handleLocationUpdate(sample);
      // 重新以最新位置布置移动探测圈（走出旧圈后需要换新圈继续探测）
      await armMoveProbe(sample.latitude, sample.longitude);
    }

  } catch (e) {
    console.warn('[同行] 围栏任务处理失败:', e);
  }
});

/** 重新布置系统围栏：仅以本机当前位置为中心的移动探测圈（v73 常用地点已删除） */
export async function refreshSystemGeofences(): Promise<boolean> {
  // 常被杀唤醒上报位置用（保活核心），与常用地点提醒无关
  const granted = await isBackgroundPermissionGranted().catch(() => false);
  if (!granted) return false;

  const regions: Location.LocationRegion[] = [];

  // 移动探测圈：围绕本机当前位置。iOS 系统围栏上限 20 个，留足空间。
  const here = await getBestPosition();
  if (here) {
    const lat = 'coords' in here ? here.coords.latitude : here.latitude;
    const lon = 'coords' in here ? here.coords.longitude : here.longitude;
    regions.push({
      identifier: MOVE_PROBE_ID,
      latitude: lat,
      longitude: lon,
      radius: MOVE_PROBE_RADIUS_METERS,
      notifyOnEnter: false,
      notifyOnExit: true, // 只在走出探测圈时唤醒，避免频繁进圈
    });
  }

  try {
    await Location.startGeofencingAsync(GEOFENCE_TASK_NAME, regions.slice(0, 20));
    return true;
  } catch (e) {
    console.warn('[同行] 系统围栏注册失败:', e);
    return false;
  }
}

/** 仅重新布置移动探测圈（围栏任务被唤醒后调用，避免整表重建） */
async function armMoveProbe(lat: number, lon: number): Promise<void> {
  try {
    const regions: Location.LocationRegion[] = [{
      identifier: MOVE_PROBE_ID,
      latitude: lat,
      longitude: lon,
      radius: MOVE_PROBE_RADIUS_METERS,
      notifyOnEnter: false,
      notifyOnExit: true,
    }];
    await Location.startGeofencingAsync(GEOFENCE_TASK_NAME, regions);
  } catch (e) {
    console.warn('[同行] 重布移动探测圈失败:', e);
  }
}

export async function stopSystemGeofences(): Promise<void> {
  try {
    const running = await Location.hasStartedGeofencingAsync(GEOFENCE_TASK_NAME).catch(() => false);
    if (running) await Location.stopGeofencingAsync(GEOFENCE_TASK_NAME);
  } catch {}
}


export async function isBackgroundTrackingActive(): Promise<boolean> {
  // 安卓：以原生前台服务是否运行为准
  if (hasNativeLocation()) {
    const running = await isNativeForegroundServiceRunning();
    if (running) return true;
  }
  return Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME).catch(() => false);
}

/**
 * 获取本机位置（用于算距离/进入地图）。
 * 精度策略：优先返回刚刚成功上报的高精度坐标（与对方位置口径一致），
 * 没有缓存时用 Highest 实时取一次——绝不再用 Balanced，否则两台手机挨在一起
 * 也会因精度/时间差算出几十米误差。
 */
export async function getOneShotLocation(): Promise<LocationSample | null> {
  // v80 省电：优先用「最近采集坐标」缓存。采集层每 15s/60s 都在跑，
  // 这个缓存几乎总是新鲜；用它算距离不必临时开 GPS。
  // 有效期放宽到 10 分钟——静止时本机坐标本就不变，用几分钟前的坐标算距离
  // 误差可忽略，但能避免后台每次被触发算距离都白开一次 Highest GPS。
  const now = Date.now();
  if (lastAcquiredSample && now - lastAcquiredSample.recordedAt < 600_000) {
    return lastAcquiredSample;
  }
  if (lastReportedSample && now - lastReportedSample.recordedAt < 600_000) {
    return lastReportedSample;
  }
  // 缓存确实过期（长时间没采集，如刚启动）才实时定位兜底。
  // 兜底精度从 Highest 降到 Balanced：算距离无需米级精度，Balanced 省电得多。
  const fg = await Location.getForegroundPermissionsAsync();
  if (fg.status !== 'granted') return null;
  // 安卓优先用原生定位（绕开 GMS），荣耀/华为等机型的唯一可行路径
  if (hasNativeLocation()) {
    const c = await getNativePosition(6000);
    if (c) {
      const s = await sampleFromCoords(c);
      lastAcquiredSample = s;
      return s;
    }
  }
  try {
    const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    const s = await toSample(loc);
    lastAcquiredSample = s;
    return s;
  } catch {
    return lastReportedSample;
  }
}

/** 最近一次上报的真实结果，供诊断面板展示（不再静默吞错） */
export let lastPublishError: string | null = null;
export let lastPublishOkAt = 0;

/** v77 双阈值决策：true=本次写库，false=跳过（静止且未到时间上限，省电省流量）
 *  采集层照常运行（保活不受影响），这里只决定「要不要写云端」。
 *  force=true 用于主动上报/改心情/围栏唤醒/首报，一律绕过节流。
 */
function shouldWriteLocation(sample: LocationSample, force: boolean): boolean {
  if (force) return true;
  if (!lastReportedSample) return true; // 首次必须写

  const lowBattery = sample.batteryLevel != null && sample.batteryLevel <= LOW_BATTERY_THRESHOLD;
  const distThreshold = REPORT_DISTANCE_METERS * (lowBattery ? LOW_BATTERY_DISTANCE_MULTIPLIER : 1);
  const timeThreshold = (foregroundActive ? REPORT_MAX_INTERVAL_FOREGROUND_MS : REPORT_MAX_INTERVAL_MS)
    * (lowBattery ? LOW_BATTERY_INTERVAL_MULTIPLIER : 1);

  const moved = haversineDistance(
    lastReportedSample.latitude, lastReportedSample.longitude,
    sample.latitude, sample.longitude,
  );
  let elapsed = Date.now() - lastReportedSample.recordedAt;
  // 设备时间被手动回调会让 elapsed 变负 → 视为达标，避免永久不写库
  if (!Number.isFinite(elapsed) || elapsed < 0) elapsed = timeThreshold;
  // 位移达标 或 时间兜底达标 → 写库。静止且都没到 → 跳过（但采集/停留判定照常）
  // moved 为 NaN（坐标异常）时按"已达位移"处理，宁可多写也不能漏报
  return (Number.isFinite(moved) ? moved >= distThreshold : true) || elapsed >= timeThreshold;
}

/** 最近一次因双阈值跳过写库的时间，供诊断展示 */
export let lastThrottledAt = 0;

/**
 * 上报自己的位置到云端（独立于 handling 锁）。
 * 关键：写库绝不能被「刷新伴侣数据」的大锁跳过——否则前台/后台追踪并发时
 * 本次上报会被 `if (handling) return` 直接丢弃，表现为「能读不能发」。
 * force=true 绕过双阈值节流（主动上报/心情/围栏唤醒/首报）。
 */
async function publishMyLocation(sample: LocationSample, force = false): Promise<void> {
  try {
    const settings = await loadSettings();
    if (!settings.shareMyLocation) {
      lastPublishError = '共享开关关闭，未上报';
      return;
    }
    // 停留判定每次采集都跑，与是否写 locations 表无关（静止时停留时长必须继续增长）
    await processLocationSample(sample);

    // v77 双阈值：静止且未到兜底时间时跳过写库（采集/停留/保活均无影响）
    if (!shouldWriteLocation(sample, force)) {
      lastThrottledAt = Date.now();
      return;
    }
    const result = await publishLocation(sample);
    if (!result.ok) {
      lastPublishError = result.error ?? '未知错误';
      return;
    }
    lastPublishError = null;
    lastPublishOkAt = Date.now();
    // 缓存这次成功上报的高精度坐标，供算距离与双阈值判定复用（与对方位置同口径）
    lastReportedSample = sample;
  } catch (e) {
    lastPublishError = e instanceof Error ? e.message : String(e);
    console.warn('[同行] 上报位置失败:', e);
  }
}

/**
 * 多级降级取位。
 * 背景：荣耀/华为等国产机在室内或没开「高精度」时，Accuracy.Highest 会长时间等 GPS 卫星
 * 直到超时抛错，导致整个上报链路在最前面就断了（表现为「从未上报成功 + 未拿到错误详情」）。
 * 策略：Highest 失败 → Balanced → Low → 最后一次已知位置，逐级兜底，确保一定能拿到坐标。
 * 每一级失败都记录到 lastLocateError，诊断面板可直接看到卡在哪一级。
 */
export async function getBestPosition(): Promise<Location.LocationObject | NativeCoords | null> {
  const fg = await Location.getForegroundPermissionsAsync();
  if (fg.status !== 'granted') {
    lastLocateError = '定位权限未授予';
    return null;
  }

  // ── 安卓：优先用原生 LocationManager（绕开 GMS）——
  // 国行荣耀/华为无 GMS，expo-location 会报 SERVICE_INVALID 永远拿不到坐标。
  // 原生模块先读 lastKnown 再等实时 fix，超时也有缓存兜底，是这些机型唯一可行的取位路径。
  if (hasNativeLocation()) {
    const c = await getNativePosition(8000);
    if (c) {
      lastLocateError = null;
      return c;
    }
    lastLocateError = '原生定位（LocationManager）未能取得有效坐标';
    // 原生也失败就不再走 expo（无 GMS 必然失败），直接返回 null 交给上层提示
    return null;
  }

  // ── iOS / 无原生模块：走 expo-location 多级降级 ──
  const levels: Array<[string, Location.Accuracy]> = [
    ['Highest', Location.Accuracy.Highest],
    ['Balanced', Location.Accuracy.Balanced],
    ['Low', Location.Accuracy.Low],
  ];
  for (const [name, accuracy] of levels) {
    try {
      const loc = await Location.getCurrentPositionAsync({ accuracy });
      if (loc?.coords && Number.isFinite(loc.coords.latitude) && Number.isFinite(loc.coords.longitude)) {
        lastLocateError = null;
        return loc;
      }
      lastLocateError = `${name} 返回坐标无效`;
    } catch (e) {
      lastLocateError = `${name} 失败：${e instanceof Error ? e.message : String(e)}`;
    }
  }
  // 最后兜底：系统缓存的最近一次位置（无需重新定位，几乎不会失败）
  try {
    const cached = await Location.getLastKnownPositionAsync({ maxAge: 10 * 60_000 });
    if (cached && Number.isFinite(cached.coords.latitude) && Number.isFinite(cached.coords.longitude)) {
      lastLocateError = null;
      return cached;
    }
  } catch (e) {
    lastLocateError = `缓存位置也失败：${e instanceof Error ? e.message : String(e)}`;
  }
  return null;
}

/** 最近一次定位失败的详情，供诊断展示 */
export let lastLocateError: string | null = null;

/**
 * 主动上报一次当前位置。
 * 用途：APP 打开 / 切回前台时立刻把位置发出去，确保伴侣端马上能看到。
 * 这样即便后台权限没开、后台追踪没启动，只要 APP 在前台就会上报，避免「对方看不到我」。
 */
export async function publishCurrentLocationOnce(): Promise<void> {
  try {
    const loc = await getBestPosition();
    if (!loc) {
      lastPublishError = `取定位失败：${lastLocateError ?? '未知'}`;
      return;
    }
    // 直接写库，不走 handling 锁；主动上报强制绕过双阈值节流，确保切前台立刻可见
    const sample = 'coords' in loc ? await toSample(loc as Location.LocationObject) : await sampleFromCoords(loc as NativeCoords);
    await publishMyLocation(sample, true);
  } catch (e) {
    lastPublishError = `上报异常：${e instanceof Error ? e.message : String(e)}`;
    console.warn('[同行] 主动上报位置失败:', e);
  }
}

/**
 * 采集电量 + 网络类型。失败不影响定位上报，全部安全降级。
 * getBatteryLevelAsync 返回 0~1，转成 0~100 整数。
 */
async function collectDeviceState(): Promise<{ battery: number | null; network: NetworkKind | null }> {
  const [batteryResult, networkResult] = await Promise.allSettled([
    Battery.getBatteryLevelAsync(),
    Network.getNetworkStateAsync(),
  ]);
  let battery: number | null = null;
  if (batteryResult.status === 'fulfilled' && Number.isFinite(batteryResult.value)) {
    battery = Math.round(batteryResult.value * 100);
  }
  let network: NetworkKind | null = null;
  if (networkResult.status === 'fulfilled') {
    const t = networkResult.value.type;
    if (t === Network.NetworkStateType.WIFI) network = 'wifi';
    else if (t === Network.NetworkStateType.CELLULAR) network = 'cellular';
    else if (t === Network.NetworkStateType.ETHERNET) network = 'ethernet';
    else network = 'unknown';
  }
  return { battery, network };
}

async function toSample(loc: Location.LocationObject): Promise<LocationSample> {
  return sampleFromCoords({
    latitude: loc.coords.latitude,
    longitude: loc.coords.longitude,
    accuracy: loc.coords.accuracy ?? 0,
    altitude: loc.coords.altitude ?? 0,
    timestamp: loc.timestamp,
    provider: 'expo',
    speed: 0,
  });
}

/** 原生坐标（GMS-free）→ LocationSample，与 toSample 共用采集逻辑 */
async function sampleFromCoords(c: NativeCoords): Promise<LocationSample> {
  const [{ battery, network }, myMood] = await Promise.all([
    collectDeviceState(),
    getMyMood(),
  ]);
  return {
    latitude: c.latitude,
    longitude: c.longitude,
    accuracy: c.accuracy,
    altitude: c.altitude,
    // speed 字段复合编码「网络+心情」（情侣场景不展示真实速度），电量走 batteryLevel
    speed: encodeNetworkMood(network, myMood.mood),
    batteryLevel: battery,
    network,
    // 原生时间戳来自 LocationManager（毫秒），expo 也是毫秒，口径一致
    recordedAt: c.timestamp,
  };
}

/** ---------- 定位后的统一处理（前台/后台共用） ---------- */

let handling = false;
/** 前台追踪与后台前台服务可能同时来坐标，按采集时间去重，避免重复写库 */
let lastHandledRecordedAt = 0;

export async function handleLocationUpdate(sample: LocationSample): Promise<void> {
  // 去重：同一批定位（时间戳相同/极近）只处理一次，防止双份定位重复上报
  const ts = sample.recordedAt;
  if (Number.isFinite(ts) && ts > 0 && Math.abs(ts - lastHandledRecordedAt) < 1500) return;
  if (Number.isFinite(ts) && ts > 0) lastHandledRecordedAt = ts;

  // v80：每次采集都更新算距离缓存（即使双阈值跳过写库）。采集层照常跑，
  // 这个坐标始终新鲜，算距离时就不必再临时开 GPS。
  lastAcquiredSample = sample;

  // 第 1 步：上报自己的位置。独立于 handling 锁，绝不因为刷新伴侣数据而被跳过。
  await ensureSignedIn();
  await publishMyLocation(sample);

  // 第 2 步：刷新伴侣数据 / 小组件 / 通知，这部分用锁防止并发重复刷新。
  if (handling) return;
  handling = true;
  try {
    const settings = await loadSettings();
    const partnerId = await getPartnerId();
    if (!partnerId) return;

    // 拉取伴侣最新位置和停留，刷新小组件与通知
    // v80 省电：算距离直接用「本次采集到的 sample」，不再额外开一次 Highest GPS。
    // 过去 v77 静止跳过写库后 lastReportedSample 缓存过期，getOneShotLocationSafe()
    // 会每次后台唤醒都新开一次最高精度 GPS（4 小时多耗一大截电）。sample 就是刚采到的
    // 本机位置，与上报口径一致，用它算距离更准且零额外定位开销。
    const [loc, stay, meta] = await Promise.all([
      getLatestLocation(partnerId),
      getCurrentStay(partnerId),
      getPartnerMetaFresh(partnerId),
    ]);
    if (!loc) return;

    const snapshot = buildSnapshot(loc, stay, meta.name, meta.emoji, sample);
    // 桌面小组件 / 锁屏 / 通知栏默认开启：不再受历史开关值影响
    await publishSnapshotToWidgets(snapshot);
    // v64：通知只保留悄悄话，位置常驻通知改为极简保活内容（不再显示位置/停留）
    await showPersistentNotification(snapshot);
    // 同步更新 iOS 灵动岛（Live Activity），内部按设置开关与可用性判定
    void syncLiveActivityFromSnapshot(snapshot, settings);
    // v64：失联/低电量/SOS/围栏提醒已全部关闭，不再检测
  } catch (e) {
    console.warn('[同行] 刷新伴侣数据失败:', e);
  } finally {
    handling = false;
  }
}

async function getOneShotLocationSafe(): Promise<LocationSample | null> {
  try {
    return await getOneShotLocation();
  } catch {
    return null;
  }
}

/**
 * 取伴侣最新的名字 / 头像：优先查数据库（对方在设置里改完 display_name / avatar_emoji 会写这里），
 * 成功则回写本地缓存供离线与小组件使用；查库失败才回退旧的本地缓存。
 * 修复：过去只读本地缓存（默认 'TA'），导致对方改名后本机一直显示旧名字 / '我' / 'TA'。
 */
async function getPartnerMetaFresh(partnerId: string): Promise<{ name: string; emoji: string }> {
  try {
    const p = await getPartnerProfile(partnerId);
    if (p?.display_name) {
      const meta = { name: p.display_name, emoji: p.avatar_emoji || '❤️' };
      void savePartnerMeta(meta.name, meta.emoji);
      return meta;
    }
  } catch {}
  return getPartnerMeta();
}

function buildSnapshot(
  loc: LocationRow,
  stay: StayRow | null,
  name: string,
  emoji: string,
  myLoc: LocationSample | null,
): PartnerSnapshot {
  const updatedAt = new Date(loc.recorded_at).getTime();
  let staySeconds = 0;
  let placeName: string | null = null;

  if (stay?.is_current) {
    staySeconds = Math.max(
      stay.duration_seconds,
      Math.floor((Date.now() - new Date(stay.started_at).getTime()) / 1000),
    );
    placeName = stay.place_name;
  }

  const distanceMeters =
    myLoc && loc.latitude != null
      ? haversineDistance(myLoc.latitude, myLoc.longitude, loc.latitude, loc.longitude)
      : null;

  const { network, mood } = decodeSpeed(loc.speed);

  return {
    name,
    avatarEmoji: emoji,
    latitude: loc.latitude,
    longitude: loc.longitude,
    placeName,
    staySeconds,
    updatedAt,
    distanceMeters,
    batteryLevel: loc.battery_level,
    network,
    mood,
    moodAt: mood && mood !== 'none' ? updatedAt : null,
    isLive: Date.now() - updatedAt < LIVE_THRESHOLD_MS,
  };
}

/** 由页面主动调用：刷新一次伴侣快照（配对完成/进入首页时） */
export async function refreshPartnerSnapshot(): Promise<PartnerSnapshot | null> {
  const partnerId = await getPartnerId();
  if (!partnerId) return null;
  const [loc, stay, meta, myLoc] = await Promise.all([
    getLatestLocation(partnerId),
    getCurrentStay(partnerId),
    getPartnerMetaFresh(partnerId),
    getOneShotLocationSafe(),
  ]);
  if (!loc) return null;
  const snapshot = buildSnapshot(loc, stay, meta.name, meta.emoji, myLoc);
  // v64：提醒检测已关闭
  return snapshot;
}

/**
 * 设置心情并立即上报一次，让对方马上看到。
 * 心情本身是本地状态（带 TTL），编码进下一次位置上报的 speed 字段。
 */
export async function publishMoodNow(): Promise<void> {
  const loc = await getBestPosition();
  if (!loc) return;
  const sample = 'coords' in loc ? await toSample(loc as Location.LocationObject) : await sampleFromCoords(loc as NativeCoords);
  await publishMyLocation(sample, true); // 心情变更要对方立刻看到，绕过双阈值
}
