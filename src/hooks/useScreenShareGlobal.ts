/**
 * 全局截屏请求处理器。
 *
 * v53 架构分流：
 *  - 安卓：截屏回传已下沉到原生常驻服务 ScreenCaptureService（自己轮询云端 + 截屏 + 上传）。
 *    本 hook 在安卓端【只负责把配置/登录凭证/开关同步给原生】，不再自己截屏，
 *    避免 JS 层与原生层双重处理同一请求。这样即使 App 被冻结/杀进程，原生服务仍能自动回传。
 *  - iOS：无此原生服务，保留原有 JS 层监听 + 截屏逻辑（iOS 只能截本 App 画面）。
 */
import { useCallback, useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';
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
import {
  syncNativeConfig,
  kickNativePolling,
  getNativeTokens,
} from '@/lib/nativeScreenCapture';
import {
  getAuthTokens,
  getMyUserId,
  applyNativeTokens,
  SUPABASE_URL,
  SUPABASE_ANON_KEY,
} from '@/lib/supabase';
import { getPartnerMeta } from '@/lib/session';

const IS_ANDROID = Platform.OS === 'android';

/**
 * v93 省电：iOS 端「截屏请求」Realtime 长连接改为页面级按需。
 * 过去全局 hook 一启动就常驻 onScreenRequest（一条 WebSocket 长连接，待机心跳耗电），
 * 但 iOS 只能截本 App 画面、且截屏回传只在用户能看到请求时才有意义。
 * 现在：全局 hook 只注册 handler；是否有活跃订阅由截屏页进入/离开时控制。
 * 未进截屏页时，靠「切前台拉一次 pending」兜底（不耗电）。
 */
type RequestHandler = (req: ScreenShareRequest) => void;
let activeRequestHandler: RequestHandler | null = null;
let requestUnsub: (() => void) | null = null;
let requestActive = false;

/** 截屏页进入时调用：建立 Realtime 请求监听（仅 iOS） */
export function activateScreenRequestListener(): void {
  if (IS_ANDROID || requestActive) return;
  requestActive = true;
  if (activeRequestHandler && !requestUnsub) {
    requestUnsub = onScreenRequest((req) => { void activeRequestHandler?.(req); });
  }
}

/** 截屏页离开时调用：断开 Realtime 请求监听，省电 */
export function deactivateScreenRequestListener(): void {
  requestActive = false;
  requestUnsub?.();
  requestUnsub = null;
}

export function useScreenShareGlobal() {
  const { partnerId } = usePartner();
  const handledRef = useRef<Set<string>>(new Set());
  const partnerIdRef = useRef<string | null>(partnerId);
  partnerIdRef.current = partnerId;

  /** 把当前会话配置同步给原生常驻服务（安卓专用） */
  const syncToNative = useCallback(async () => {
    if (!IS_ANDROID) return;
    try {
      // v97：以「当前 JS 登录账号」为准。原生里可能残留旧匿名账号的 token，
      // 若不加校验就注入回来，会把刚用邮箱登录的账号覆盖掉 → 一返回就掉号。
      // 规则：原生 token 的 myUserId 必须等于当前账号，才允许注入；否则跳过，
      //       并在第 2 步把当前账号的凭证反向推给原生覆盖旧 token。
      const jsUserId = await getMyUserId();
      // 1) 只在同账号时读原生续期后的最新凭证注入回 JS，消除 token 竞态
      const nativeTokens = await getNativeTokens();
      if (nativeTokens?.accessToken && nativeTokens?.refreshToken
          && !!jsUserId && (!nativeTokens.myUserId || nativeTokens.myUserId === jsUserId)) {
        await applyNativeTokens(
          nativeTokens.accessToken, nativeTokens.refreshToken,
          nativeTokens.myUserId || undefined,
        );
      }
      // 2) 取当前账号凭证同步给原生（覆盖原生残留的旧账号 token）
      const tokens = await getAuthTokens();
      const myId = await getMyUserId();
      if (!tokens || !myId || !partnerIdRef.current) return; // 未登录/未配对，不同步
      const { name } = await getPartnerMeta();
      const enabled = await isScreenShareEnabled().catch(() => false);
      syncNativeConfig({
        url: SUPABASE_URL,
        anonKey: SUPABASE_ANON_KEY,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        myUserId: myId,
        partnerId: partnerIdRef.current,
        enabled,
        partnerName: name || 'TA',
      });
      kickNativePolling();
    } catch {}
  }, []);

  useEffect(() => {
    let mounted = true;
    let appStateSub: { remove: () => void } | null = null;

    // iOS 专用：处理单条请求（安卓交给原生服务，不走这里）
    const handle = async (req: ScreenShareRequest) => {
      if (IS_ANDROID) return; // 安卓由原生服务接管，避免双重截屏
      if (!mounted || req.status !== 'pending') return;
      if (handledRef.current.has(req.id)) return;

      if (!partnerIdRef.current) {
        const retry = async (attempt: number): Promise<void> => {
          if (!mounted) return;
          if (partnerIdRef.current) { void handle(req); return; }
          if (attempt >= 12) {
            if (!handledRef.current.has(req.id)) {
              handledRef.current.add(req.id);
              await respondDecline(req.id);
            }
            return;
          }
          setTimeout(() => { void retry(attempt + 1); }, 500);
        };
        void retry(0);
        return;
      }
      if (req.requester_id !== partnerIdRef.current) return;
      if (handledRef.current.has(req.id)) return;
      handledRef.current.add(req.id);

      const enabled = await isScreenShareEnabled().catch(() => false);
      if (!enabled) {
        await respondDecline(req.id);
        return;
      }
      await captureAndSend(req);
    };

    // 切回前台主动拉 pending 请求（仅 iOS；安卓由原生服务常驻处理）
    const pullPending = () => {
      if (IS_ANDROID || AppState.currentState !== 'active') return;
      void fetchMyPendingRequests()
        .then((rows) => { rows.forEach((r) => { void handle(r); }); })
        .catch(() => {});
    };

    // v93：把请求 handler 注册到模块级，供截屏页按需激活监听时复用
    activeRequestHandler = handle;

    void initScreenShare().then(() => {
      if (!mounted) return;
      // 安卓：把配置/凭证同步给原生服务，并监听切前台刷新（token 可能已轮换）
      if (IS_ANDROID) {
        void syncToNative();
      } else {
        // iOS：不再常驻 Realtime 监听。切前台拉一次 pending 兜底；
        // 实时监听由截屏页进入时 activateScreenRequestListener() 建立。
        pullPending();
        if (requestActive && activeRequestHandler && !requestUnsub) {
          requestUnsub = onScreenRequest((req) => { void activeRequestHandler?.(req); });
        }
      }
      appStateSub = AppState.addEventListener('change', (state) => {
        if (state === 'active') {
          pullPending();
          if (IS_ANDROID) void syncToNative();
        }
      });
    }).catch(() => {});

    return () => {
      mounted = false;
      if (activeRequestHandler === handle) activeRequestHandler = null;
      appStateSub?.remove();
    };
  }, [syncToNative]);

  // 伴侣信息加载完成后再同步一次（首次渲染时 partnerId 可能还没就绪）
  useEffect(() => {
    if (IS_ANDROID && partnerId) void syncToNative();
  }, [partnerId, syncToNative]);
}
