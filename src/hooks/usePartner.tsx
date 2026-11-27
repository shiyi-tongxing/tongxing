import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState } from 'react-native';
import { initApp } from '@/lib/bootstrap';
import {
  getMyProfile,
  getPartnerProfile,
  getRecentStays,
  subscribePartner,
} from '@/lib/supabase';
import {
  isBackgroundPermissionGranted,
  isBackgroundTrackingActive,
  publishCurrentLocationOnce,
  refreshPartnerSnapshot,
  requestLocationPermissions,
  startBackgroundTracking,
  startForegroundTracking,
  stopForegroundTracking,
} from '@/lib/location';
import { getPartnerId, saveSession } from '@/lib/session';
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
    if (id) {
      await saveSession(me?.id ?? '', id);
      const p = await getPartnerProfile(id);
      setPartner(p);
      unsubscribeRef.current?.();
      unsubscribeRef.current = subscribePartner(id, {
        onStay: () => { void refresh(); },
        onLocation: () => { void refresh(); },
        onProfile: (row) => setPartner(row),
      });
    } else {
      setPartner(null);
    }
    await refresh();
  }, [refresh]);

  const reloadSettings = useCallback(async () => {
    setSettings(await loadSettings());
  }, []);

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
    if (result.background) await startBackgroundTracking();
    setTracking(true);
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      if (demoRef.current) {
        await reloadProfile();
        await reloadSettings();
        if (mounted) {
          setPermissionGranted(true);
          setTracking(true);
          await startDemoMode((snap) => { if (mounted) setSnapshot(snap); });
          setLoading(false);
        }
        return;
      }
      await initApp();
      await Promise.all([reloadProfile(), reloadSettings()]);
      if (!mounted) return;
      const granted = await isBackgroundPermissionGranted();
      if (mounted) setPermissionGranted(granted);
      // 只要有定位权限（前台即可）就启动前台追踪并上报，
      // 不再依赖后台权限——否则重装后只给「使用时允许」会完全不上报。
      await startForegroundTracking();
      // 主动上报一次，让伴侣立刻能看到当前位置
      void publishCurrentLocationOnce();
      if (granted) {
        const active = await isBackgroundTrackingActive();
        if (mounted) setTracking(active);
      }
      if (mounted) setLoading(false);
    })();
    return () => {
      mounted = false;
      if (demoRef.current) stopDemoMode();
      unsubscribeRef.current?.();
      stopForegroundTracking();
    };
  }, [reloadProfile, reloadSettings]);

  // 从后台切回前台时自动刷新
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    return () => sub.remove();
  }, [refresh]);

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
    }),
    [
      loading, profile, partner, partnerId, snapshot, stays, settings,
      permissionGranted, tracking, refresh, enableTracking, reloadProfile, reloadSettings,
    ],
  );

  return <PartnerContext.Provider value={value}>{children}</PartnerContext.Provider>;
}

export function usePartner(): PartnerContextValue {
  const ctx = useContext(PartnerContext);
  if (!ctx) throw new Error('usePartner 必须在 PartnerProvider 内使用');
  return ctx;
}
