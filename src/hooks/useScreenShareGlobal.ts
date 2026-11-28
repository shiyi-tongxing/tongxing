/**
 * 全局截屏请求处理器。
 *
 * 背景：原实现只在「实时截屏」页面挂载时才监听请求，对方若停在别的页面，
 * 请求就收不到 → 发起方一直转圈。本 hook 挂在 App 根部（PartnerProvider 内），
 * 只要 App 处于前台（任意页面），收到请求就自动截屏回传；并在切回前台时
 * 主动拉一次 pending 请求，覆盖 iOS 免费侧载后台 Realtime 断连的情况。
 */
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { usePartner } from './usePartner';
import {
  initScreenShare,
  isScreenShareEnabled,
  captureAndSend,
  onScreenRequest,
  fetchMyPendingRequests,
  respondDecline,
  type ScreenShareRequest,
} from '@/lib/screenShare';

export function useScreenShareGlobal() {
  const { partnerId } = usePartner();
  const handledRef = useRef<Set<string>>(new Set());
  const partnerIdRef = useRef<string | null>(partnerId);
  partnerIdRef.current = partnerId;

  useEffect(() => {
    let mounted = true;
    let offReq: (() => void) | null = null;
    let appStateSub: { remove: () => void } | null = null;

    // 处理单条请求：已开启自动共享 + 已绑定伴侣 才截屏回传
    const handle = async (req: ScreenShareRequest) => {
      if (!mounted || req.status !== 'pending') return;
      if (handledRef.current.has(req.id)) return;
      handledRef.current.add(req.id);
      // 只处理发给「我」且对方是我伴侣的请求
      if (!partnerIdRef.current || req.requester_id !== partnerIdRef.current) return;
      const enabled = await isScreenShareEnabled().catch(() => false);
      if (!enabled) {
        // 开关关闭：明确回执拒绝，避免请求方一直转圈
        await respondDecline(req.id);
        return;
      }
      await captureAndSend(req);
    };

    // 切回前台主动拉 pending 请求（覆盖后台 Realtime 断连）
    const pullPending = () => {
      if (AppState.currentState !== 'active') return;
      void fetchMyPendingRequests()
        .then((rows) => { rows.forEach((r) => { void handle(r); }); })
        .catch(() => {});
    };

    // 先等 initScreenShare 设好 currentUserIdCache，再建立订阅/查询，避免竞态拿不到 me
    void initScreenShare().then(() => {
      if (!mounted) return;
      // 1) Realtime 实时监听
      offReq = onScreenRequest((req) => { void handle(req); });
      // 2) 首次进入 + 切回前台主动拉 pending
      pullPending();
      appStateSub = AppState.addEventListener('change', (state) => {
        if (state === 'active') pullPending();
      });
    }).catch(() => {});

    return () => {
      mounted = false;
      offReq?.();
      appStateSub?.remove();
    };
  }, []);
}
