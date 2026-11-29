import {
  STAY_MIN_MINUTES,
  STAY_RADIUS_METERS,
  STAY_STALE_MINUTES,
} from './config';
import {
  deleteStay,
  finishStay,
  getCurrentStay,
  updateStayDuration,
  upsertCurrentStay,
} from './supabase';
import { haversineDistance, reverseGeocode } from './geo';
import type { LocationSample, StayState } from './types';

/** 当前停留点（内存态） */
let currentStay: StayState | null = null;
let currentStayId: number | null = null;
let geocodeEnabled = true;

export function setGeocodeEnabled(value: boolean): void {
  geocodeEnabled = value;
}

export function getStayState(): StayState | null {
  return currentStay;
}

/** APP 启动时从数据库恢复未结束的停留点 */
export async function restoreStayState(): Promise<void> {
  const row = await getCurrentStay(await currentUserId());
  if (!row) return;
  const startedAt = new Date(row.started_at).getTime();
  // 太久没更新的停留视为已结束
  if (Date.now() - startedAt > STAY_STALE_MINUTES * 60_000) {
    await finishStay(row.id).catch(() => {});
    return;
  }
  currentStay = {
    latitude: row.latitude,
    longitude: row.longitude,
    placeName: row.place_name,
    startedAt,
    lastSeenAt: Date.now(),
    durationSeconds: Math.floor((Date.now() - startedAt) / 1000),
  };
  currentStayId = row.id;
}

/** 清空内存态（退出登录/解绑时调用） */
export function resetStayState(): void {
  currentStay = null;
  currentStayId = null;
}

/**
 * 核心停留检测：每来一个新位置样本就调用。
 * 逻辑：在 STAY_RADIUS_METERS 圈内持续停留 → 记为一次停留；走出圈 → 结算并开启新停留。
 */
export async function processLocationSample(sample: LocationSample): Promise<StayState | null> {
  const now = sample.recordedAt;

  // 第一次定位：创建候选停留点
  if (!currentStay) {
    const placeName = await reverseGeocode(sample.latitude, sample.longitude, geocodeEnabled);
    currentStay = {
      latitude: sample.latitude,
      longitude: sample.longitude,
      placeName,
      startedAt: now,
      lastSeenAt: now,
      durationSeconds: 0,
    };
    currentStayId = await upsertCurrentStay({
      latitude: sample.latitude,
      longitude: sample.longitude,
      placeName,
      startedAt: now,
      durationSeconds: 0,
    });
    return currentStay;
  }

  const distance = haversineDistance(
    currentStay.latitude,
    currentStay.longitude,
    sample.latitude,
    sample.longitude,
  );

  // 仍在停留圈内 → 更新时长
  if (distance <= STAY_RADIUS_METERS) {
    currentStay.lastSeenAt = now;
    currentStay.durationSeconds = Math.floor((now - currentStay.startedAt) / 1000);
    // 满 5 分钟后才把时长同步到数据库（供伴侣的小组件读取）
    if (currentStayId && currentStay.durationSeconds >= STAY_MIN_MINUTES * 60) {
      await updateStayDuration(currentStayId, currentStay.durationSeconds);
    }
    return currentStay;
  }

  // 离开停留圈 → 结算旧停留
  const elapsed = (now - currentStay.startedAt) / 1000;
  if (currentStayId) {
    if (elapsed >= STAY_MIN_MINUTES * 60) {
      await finishStay(currentStayId);
    } else {
      await deleteStay(currentStayId); // 只是路过，不算停留
    }
  }

  // 开启新的候选停留点
  const placeName = await reverseGeocode(sample.latitude, sample.longitude, geocodeEnabled);
  currentStay = {
    latitude: sample.latitude,
    longitude: sample.longitude,
    placeName,
    startedAt: now,
    lastSeenAt: now,
    durationSeconds: 0,
  };
  currentStayId = await upsertCurrentStay({
    latitude: sample.latitude,
    longitude: sample.longitude,
    placeName,
    startedAt: now,
    durationSeconds: 0,
  });
  return currentStay;
}

// 避免循环依赖：延迟取当前用户 ID（用本地 session，稳定）
async function currentUserId(): Promise<string> {
  const { ensureSignedIn } = await import('./supabase');
  return await ensureSignedIn();
}

/** 实时计算当前已停留秒数（即使还没同步到数据库也能显示） */
export function liveStaySeconds(): number {
  if (!currentStay) return 0;
  return Math.max(0, Math.floor((Date.now() - currentStay.startedAt) / 1000));
}
