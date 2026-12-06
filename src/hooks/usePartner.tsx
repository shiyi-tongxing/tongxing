import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState, Platform } from 'react-native';
import * as Location from 'expo-location';
import { initApp } from '@/lib/bootstrap';
import {
  getMyProfile,
  getPartnerProfile,
  getRecentStays,
  subscribePartner,
  subscribeMyProfile,
  ensureSessionHealthy,
} from '@/lib/supabase';
import {
  isBackgroundPermissionGranted,
  isBackgroundTrackingActive,
  publishCurrentLocationOnce,
  refreshPartnerSnapshot,
  refreshSystemGeofences,
  requestLocationPermissions,
  startBackgroundTracking,
  startForegroundTracking,
  stopForegroundTracking,
} from '@/lib/location';
import { getPartnerId, saveSession, savePartnerMeta } from '@/lib/session';
import { requestNotificationPermission } from '@/lib/notifications';
import {
  isDemoMode, demoProfile, demoPartner, makeDemoSnapshot, makeDemoStays,
  DEMO_PARTNER_ID, startDemoMode, stopDemoMode,
} from '@/lib/demo';
import { loadSettings } from '@/lib/settings';
import type { DisplaySettings, PartnerSnapshot, Profile, StayRow } from '@/lib/types';
import { DEFAULT_SETTINGS } from '@/lib/types';

interface PartnerContextValue {
  loading: boolean;
  profile: Profile | null;
  partner: Profile | null;
  partnerId: string | null;
  snapshot: PartnerSnapshot | null;
  stays: StayRow[];
  settings: DisplaySettings;
  permissionGranted: boolean;
  tracking: boolean;
  refresh: () => Promise<void>;
  enableTracking: () => Promise<void>;
  reloadProfile: () => Promise<void>;
  reloadSettings: () => Promise<void>;
  /** 配对成功后立即双向同步：强制上报自己的位置 + 多次刷新对方快照 */
  syncOnPair: () => Promise<void>;
}

const PartnerContext = createContext<PartnerContextValue | null>(null);

export function PartnerProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [partner, setPartner] = useState<Profile | null>(null);
  const [partnerId, setPartnerId] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<PartnerSnapshot | null>(null);
  const [stays, setStays] = useState<StayRow[]>([]);
  const [settings, setSettings] = useState<DisplaySettings>(DEFAULT_SETTINGS);
  const [permissionGranted, setPermissionGranted] = useState(false);
  const [tracking, setTracking] = useState(false);
  const unsubscribeRef = useRef<(() => void) | null>(null);
  const unsubscribeSelfRef = useRef<(() => void) | null>(null);
  const demoRef = useRef(isDemoMode());
  const lastPublishRef = useRef(0);

  const refresh = useCallback(async () => {
    if (demoRef.current) {
      setSnapshot(makeDemoSnapshot());
      setStays(makeDemoStays());
      return;
    }
    // 每次刷新时顺带主动上报一次自己的位置（30 秒节流），
    // 保证只要 APP 在前台，伴侣端就能看到我——即便后台定位权限没开。
    const now = Date.now();
    if (now - lastPublishRef.current > 30_000) {
      lastPublishRef.current = now;
      void publishCurrentLocationOnce();
    }
    const [snap, id] = await Promise.all([refreshPartnerSnapshot(), getPartnerId()]);
    setSnapshot(snap);
    setPartnerId(id);
    if (id) {
      const rows = await getRecentStays(id, 20);
      setStays(rows);
    }
  }, []);

  const reloadProfile = useCallback(async () => {
    if (demoRef.current) {
      setProfile(demoProfile);
      setPartner(demoPartner);
      setPartnerId(DEMO_PARTNER_ID);
      setStays(makeDemoStays());
      setSnapshot(makeDemoSnapshot());
      return;
    }
    const me = await getMyProfile();
    setProfile(me);
    const id = me?.partner_id ?? (await getPartnerId());
    setPartnerId(id ?? null);

    // 关键修复：订阅「自己的资料」变化。
    // 配对是双向的——对方输入我的邀请码时，服务端会改我的 partner_id，
    // 若只订阅伴侣、不订阅自己，被动方界面会一直卡在「未绑定」。
    // 一旦自己的 partner_id 变化（被绑定 / 被解绑），立即重新拉取整套状态。
    if (me?.id) {
      unsubscribeSelfRef.current?.();
      const myIdAtLoad = me.id;
      const partnerIdAtLoad = me.partner_id ?? null;
      unsubscribeSelfRef.current = subscribeMyProfile(myIdAtLoad, (row) => {
        const newPartnerId = row.partner_id ?? null;
        if (newPartnerId !== partnerIdAtLoad) {
          // 被动方：对方刚用我的邀请码绑定了我。
          // 立刻强制上报一次自己的位置（绕过 30 秒节流），让主动方马上能看到我。
          if (newPartnerId) void publishCurrentLocationOnce();
          void reloadProfile();
        }
      });
    }

    if (id) {
      await saveSession(me?.id ?? '', id);
      const p = await getPartnerProfile(id);
      setPartner(p);
      // 把对方最新的名字 / 头像写入本地缓存，供小组件、灵动岛、离线使用
      if (p?.display_name) void savePartnerMeta(p.display_name, p.avatar_emoji || '❤️');
      unsubscribeRef.current?.();
      unsubscribeRef.current = subscribePartner(id, {
        onStay: () => { void refresh(); },
        onLocation: () => { void refresh(); },
        // 对方在设置里改名字 / 头像后立即刷新快照，首页与小组件同步更新
        onProfile: (row) => {
          setPartner(row);
          if (row?.display_name) void savePartnerMeta(row.display_name, row.avatar_emoji || '❤️');
          void refresh();
        },
      });
    } else {
      setPartner(null);
      unsubscribeRef.current?.();
      unsubscribeRef.current = null;
    }
    await refresh();
  }, [refresh]);

  const reloadSettings = useCallback(async () => {
    setSettings(await loadSettings());
  }, []);

  /**
   * 配对成功后的立即双向同步。
   * 关键：刷新对方位置必须等双方都把位置写进数据库之后才有意义。
   * 因此：① 先强制上报自己（绕过 refresh 里 30 秒节流，对方才能马上看到我）；
   *      ② 多次延迟重读对方快照，覆盖「对方 App 收到订阅事件→上报→我读到」的时间差。
   */
  const syncOnPair = useCallback(async () => {
    // ① 强制上报自己一次，不依赖 30 秒节流
    void publishCurrentLocationOnce();
    // ② 立刻读一次 + 延迟重读两次，确保对方上报后能尽快显示
    await refresh();
    await new Promise((r) => setTimeout(r, 1200));
    await refresh();
    await new Promise((r) => setTimeout(r, 2000));
    await refresh();
  }, [refresh]);

  const enableTracking = useCallback(async () => {
    if (demoRef.current) {
      await requestNotificationPermission().catch(() => {});
      setTracking(true);
      return;
    }
    await requestNotificationPermission().catch(() => {});
    const result = await requestLocationPermissions();
    setPermissionGranted(result.background || result.foreground);
    if (!result.foreground) throw new Error(result.message ?? '定位权限未开启');
    await startForegroundTracking();
    if (result.background) {
      await startBackgroundTracking();
      // 系统级区域监测：被杀后能被系统唤醒上报 + 离开/回来提醒（对齐 ZAI 的保活机制）
      await refreshSystemGeofences().catch(() => {});
    }
    setTracking(true);
  }, []);

  useEffect(() => {
    let mounted = true;
    // 兜底：从灵动岛 / 深链冷启动进入时，某些系统 API（定位权限、前台追踪等）
    // 可能迟迟不返回，导致 loading 永远为 true、首页卡在「正在连接」。
    // 无论初始化走到哪一步，最多 6 秒后强制放行首页；后续数据到齐会自动刷新。
    const safetyTimer = setTimeout(() => {
      if (mounted) setLoading(false);
    }, 6000);
    (async () => {
      try {
        if (demoRef.current) {
          await reloadProfile();
          await reloadSettings();
          if (mounted) {
            setPermissionGranted(true);
            setTracking(true);
            await startDemoMode((snap) => { if (mounted) setSnapshot(snap); });
          }
          return;
        }
        await initApp();
        // v96：重装/换机后先把云端备份的本地数据（设置/心情/常用地点）拉回来，
        // 再 reloadSettings 让界面读到恢复后的值。3 秒超时 + 失败静默，不卡首页。
        await Promise.race([
          import('@/lib/cloudBackup').then((m) => m.restoreFromCloud()).catch(() => false),
          new Promise((r) => setTimeout(() => r(false), 3000)),
        ]);
        await Promise.all([reloadProfile(), reloadSettings()]);
        // 截屏共享：缓存当前用户 id，供 Realtime 订阅过滤用（失败不影响主流程）
        void import('@/lib/screenShare').then((m) => m.initScreenShare()).catch(() => {});
        // 提醒类功能（失联/低电量/到家离开/SOS）依赖通知权限，
        // 不能只在「开启后台定位」时才申请——很多用户只在前台用，也要能收到提醒。
        void requestNotificationPermission().catch(() => {});
        if (!mounted) return;
        let granted = await isBackgroundPermissionGranted().catch(() => false);
        if (!granted) {
          // 主动申请一次后台（始终）权限，覆盖「用户从没点过开启按钮 / 只给了使用期间权限」的情况。
          // iOS 会弹「始终允许」对话框；已有权限则不会重复打扰。
          const perm = await requestLocationPermissions().catch(() => ({ foreground: false, background: false }));
          granted = perm.background;
        }
        if (mounted) setPermissionGranted(granted);
        // 只要有定位权限（前台即可）就启动前台追踪并上报，
        // 不再依赖后台权限——否则重装后只给「使用时允许」会完全不上报。
        // 这一步在深链冷启动时偶发卡顿，包一层 catch 保证不阻断首页。
        await startForegroundTracking().catch(() => {});
        // 主动上报一次，让伴侣立刻能看到当前位置
        void publishCurrentLocationOnce();
        // 安卓用真·原生前台服务，只要前台定位权限就够启动（无需 GMS / 无需后台权限判定）；
        // iOS 仍需后台权限。无论哪种，启动时都自动恢复，覆盖安装后首次打开即重新拉起。
        const fgOk = await Location.getForegroundPermissionsAsync().then((p) => p.status === 'granted').catch(() => false);
        const mayStartBg = Platform.OS === 'android' ? fgOk : granted;
        if (mayStartBg) {
          const active = await isBackgroundTrackingActive().catch(() => false);
          if (active) {
            if (mounted) setTracking(true);
          } else {
            const started = await startBackgroundTracking().catch(() => false);
            if (mounted) setTracking(started);
          }
        }
      } catch (e) {
        console.warn('[同行] 初始化异常（已放行首页）:', e);
      } finally {
        clearTimeout(safetyTimer);
        if (mounted) setLoading(false);
      }
    })();
    return () => {
      mounted = false;
      clearTimeout(safetyTimer);
      if (demoRef.current) stopDemoMode();
      unsubscribeRef.current?.();
      unsubscribeSelfRef.current?.();
      stopForegroundTracking();
    };
  }, [reloadProfile, reloadSettings]);

  // 从后台切回前台时自动刷新：除了位置和停留，也重新拉取自己的资料，
  // 避免后台休眠期间漏掉「对方刚绑定/解绑」的实时事件导致界面不同步。
  useEffect(() => {
    const ensureBackground = async () => {
      // 安卓：前台定位权限即可拉起原生前台服务；iOS 需后台权限
      let allowed = false;
      if (Platform.OS === 'android') {
        allowed = await Location.getForegroundPermissionsAsync().then((p) => p.status === 'granted').catch(() => false);
      } else {
        allowed = await isBackgroundPermissionGranted().catch(() => false);
      }
      if (!allowed) return;
      const active = await isBackgroundTrackingActive().catch(() => false);
      if (!active) {
        const started = await startBackgroundTracking().catch(() => false);
        if (started) setTracking(true);
      }
    };
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        // v84：先恢复/续期会话（token 后台过期会导致读写全被拒、表现为掉号），
        // 再刷新数据；iOS 侧载没有原生续期，这一步尤其关键。
        void ensureSessionHealthy().finally(() => {
          void refresh();
          void reloadProfile();
        });
        // 切回前台时顺带确认后台任务还在，被系统清掉就立即拉起
        void ensureBackground();
      } else if (state === 'background' || state === 'inactive') {
        // 刚切到后台时主动确保后台定位任务已注册，避免这一刻断档
        void ensureBackground();
      }
    });
    return () => sub.remove();
  }, [refresh, reloadProfile]);

  const value = useMemo<PartnerContextValue>(
    () => ({
      loading,
      profile,
      partner,
      partnerId,
      snapshot,
      stays,
      settings,
      permissionGranted,
      tracking,
      refresh,
      enableTracking,
      reloadProfile,
      reloadSettings,
      syncOnPair,
    }),
    [
      loading, profile, partner, partnerId, snapshot, stays, settings,
      permissionGranted, tracking, refresh, enableTracking, reloadProfile, reloadSettings, syncOnPair,
    ],
  );

  return <PartnerContext.Provider value={value}>{children}</PartnerContext.Provider>;
}

export function usePartner(): PartnerContextValue {
  const ctx = useContext(PartnerContext);
  if (!ctx) throw new Error('usePartner 必须在 PartnerProvider 内使用');
  return ctx;
}
