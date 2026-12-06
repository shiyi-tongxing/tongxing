import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  SafeAreaView, ScrollView, StyleSheet, View, Text, TouchableOpacity,
  ActivityIndicator, Alert, Image, AppState, Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { usePartner } from '@/hooks/usePartner';
import { activateScreenRequestListener, deactivateScreenRequestListener } from '@/hooks/useScreenShareGlobal';
import { theme } from '@/theme';
import ZoomableImageView from '@/components/ZoomableImageView';
import {
  initScreenShare,
  isScreenShareEnabled,
  setScreenShareEnabled,
  requestPartnerScreen,
  loadLatestIncoming,
  resolveScreenUrl,
  onIncomingScreen,
  onRequestResponse,
  fetchRequestStatus,
  fetchScreenSharesByRequest,
  diagnoseShare,
  resetCapturePermission,
  type ScreenShareRow,
} from '@/lib/screenShare';
import {
  isCaptureAvailable,
  hasCapturePermission,
  requestCapturePermission,
  getCaptureLastError,
  getCrashLog,
  clearCrashLog,
  warmUpCapture,
  setNativeAutoEnabled,
  kickNativePolling,
} from '@/lib/nativeScreenCapture';

export default function ScreenSharePage() {
  const { partner, partnerId } = usePartner();
  const [enabled, setEnabled] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [imageTime, setImageTime] = useState<string | null>(null);
  const [viewerVisible, setViewerVisible] = useState(false);
  const [status, setStatus] = useState<string>('');
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // 安卓截屏授权状态：系统 MediaProjection 授权是进程内缓存的，进程被回收后需重新授权
  const [capAvailable, setCapAvailable] = useState(false);
  const [capGranted, setCapGranted] = useState(false);
  const [authorizing, setAuthorizing] = useState(false);

  const partnerName = partner?.display_name || 'TA';
  const isAndroid = Platform.OS === 'android';

  // 刷新安卓截屏授权状态
  const refreshCapState = useCallback(async () => {
    if (Platform.OS !== 'android') return;
    try {
      setCapAvailable(await isCaptureAvailable());
      // v52：进入页面先预热常驻服务与投影，让进程存活期间免授权
      await warmUpCapture();
      setCapGranted(await hasCapturePermission());
    } catch {}
  }, []);

  // 主动授权：用户在前台点按钮触发系统弹窗，点「立即开始」后授权成功，
  // 后续后台自动截屏即可复用该授权，避免后台弹窗无人确认导致超时。
  const authorizeCapture = async () => {
    setAuthorizing(true);
    try {
      const ok = await requestCapturePermission();
      // 授权成功后立刻复验一次（国产 ROM 上系统返回 OK 但投影可能创建失败）
      const granted = ok ? await hasCapturePermission() : false;
      setCapGranted(granted);
      if (granted) {
        // v53：授权成功后立即让原生常驻服务开始轮询（不必等下个周期）
        kickNativePolling();
        Alert.alert('授权成功', '截屏已授权，之后即使不打开 App，后台也会自动截一张发过去（手机重启后需重新授权一次，这是安卓系统限制）。');
      } else {
        const real = await getCaptureLastError();
        Alert.alert(
          '未获得授权',
          real
            ? `真实原因：${real}\n\n请在系统弹窗点「立即开始」（不是 App 里的开关）。`
            : '请在弹出的系统对话框里点「立即开始」（不是 App 里的开关）。',
        );
      }
    } catch (e) {
      Alert.alert('授权失败', e instanceof Error ? e.message : String(e));
    } finally {
      setAuthorizing(false);
    }
  };

  // 长按标题查看崩溃日志（仅安卓，诊断闪退用）
  const showCrashLog = useCallback(async () => {
    if (!isAndroid) {
      Alert.alert('提示', '崩溃日志功能仅安卓端可用');
      return;
    }
    try {
      const log = await getCrashLog();
      if (!log || !log.trim()) {
        Alert.alert('无崩溃记录', '没有检测到闪退日志，运行正常。');
        return;
      }
      Alert.alert(
        '崩溃日志（可截图发我）',
        log,
        [
          { text: '关闭' },
          { text: '清除日志', style: 'destructive', onPress: () => clearCrashLog() },
        ],
        { cancelable: true },
      );
    } catch {
      Alert.alert('读取失败', '无法读取崩溃日志');
    }
  }, [isAndroid]);

  const refreshEnabled = useCallback(async () => {
    const v = await isScreenShareEnabled();
    setEnabled(v);
  }, []);

  const showImage = useCallback(async (row: ScreenShareRow) => {
    const url = await resolveScreenUrl(row.storage_path);
    if (!url) return;
    setImageUrl(url);
    setImageTime(new Date(row.created_at).toLocaleString('zh-CN', {
      month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    }));
  }, []);

  useEffect(() => {
    initScreenShare().catch(() => {});
    // v93 省电：进入截屏页才建立「请求」Realtime 监听，离开即断开。
    // 安卓由原生常驻服务处理，此函数内部会自动跳过。
    activateScreenRequestListener();
    refreshEnabled();
    void refreshCapState();
    loadLatestIncoming().then((r) => { if (r) showImage(r.row); }).catch(() => {});

    // 收图监听：对方发来截图时立即显示（全局 hook 负责截屏回传，本页只负责展示）
    const offShares = onIncomingScreen((row) => { showImage(row); });
    // 切回前台主动拉最新截图（覆盖后台 Realtime 断连）
    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void loadLatestIncoming().then((r) => { if (r) showImage(r.row); }).catch(() => {});
        void refreshCapState();
      }
    });
    return () => {
      offShares();
      deactivateScreenRequestListener();
      appStateSub.remove();
      if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
    };
  }, [refreshEnabled, showImage]);

  const handleRequest = async () => {
    if (!partnerId) {
      Alert.alert('未绑定伴侣', '请先绑定伴侣再使用');
      return;
    }
    if (waiting) return;
    setWaiting(true);
    setStatus(`已请求 ${partnerName} 的屏幕，等待对方确认…`);
    try {
      const reqId = await requestPartnerScreen(partnerId);

      let settled = false;      // 请求已有明确结论（拒绝/超时），停止一切
      let imageGot = false;     // 已拿到图片
      let offResp: (() => void) | null = null;
      const stopPoll = () => {
        if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
      };
      const cleanup = () => { stopPoll(); offResp?.(); setWaiting(false); };

      // 按 request_id 精确拉取本次请求对应的截图（不依赖手机时钟，最可靠）
      const pullNewImage = async (): Promise<boolean> => {
        try {
          const rows = await fetchScreenSharesByRequest(reqId);
          if (rows && rows.length > 0) {
            await showImage(rows[0]);
            imageGot = true;
            setStatus('已收到截图');
            cleanup();
            return true;
          }
        } catch {}
        return false;
      };

      // 超时/失败时做一次诊断，给出准确原因（先确认不是「图已到但没显示」）
      const diagnoseAndReport = async (fallback: string) => {
        let reason = fallback;
        try {
          const d = await diagnoseShare(reqId);
          if (d.shotCount > 0) {
            // 对方其实已经发图了：立即拉一次图，多数情况是 Realtime 事件漏了
            const got = await pullNewImage();
            if (got) return;
          }
          if (d.errorMsg) reason = d.errorMsg;
          else if (d.status === 'pending') reason = `${partnerName} 的手机没有响应请求，请确认 TA 的 App 在前台、且「允许看我的屏幕」已打开`;
          else if (d.status === 'declined') reason = `${partnerName} 拒绝了本次截屏，或截屏授权未完成`;
        } catch {}
        setStatus('对方截屏失败：' + reason);
        Alert.alert('未发送成功', reason);
      };

      // 处理最终失败结论
      const fail = (errorMsg?: string) => {
        if (settled || imageGot) return;
        settled = true;
        cleanup();
        if (errorMsg) {
          setStatus('对方截屏失败：' + errorMsg);
          Alert.alert('未发送成功', errorMsg);
        } else {
          void diagnoseAndReport(`${partnerName} 暂时无法分享屏幕，请让 TA 打开 App 并开启「允许共享」`);
        }
      };

      const onResp = (st: 'accepted' | 'declined' | 'expired', errorMsg?: string) => {
        if (settled || imageGot) return;
        if (st === 'declined') { fail(errorMsg); return; }
        if (st === 'expired') { if (!settled) { settled = true; void diagnoseAndReport('请求已超时'); } return; }
        if (st === 'accepted') {
          // 关键修复：对方已接受 → 立即主动拉图，不再傻等后台 Realtime 事件
          setStatus(`${partnerName} 正在发送截图…`);
          void pullNewImage();
        }
      };

      // 1) Realtime 响应监听（最快路径）
      offResp = onRequestResponse(reqId, onResp);

      // 2) 轮询兜底：不依赖 Realtime，状态与图片都主动查
      stopPoll();
      pollRef.current = setInterval(() => {
        void (async () => {
          try {
            const { status, errorMsg } = await fetchRequestStatus(reqId);
            if (status === 'declined') { fail(errorMsg); return; }
            if (status === 'expired') { if (!settled) { settled = true; void diagnoseAndReport('请求已超时'); } return; }
            if (status === 'accepted') setStatus(`${partnerName} 正在发送截图…`);
            // 无论状态如何，都持续查图：对方可能先发图、回执丢失或后台推送断连
            await pullNewImage();
          } catch {}
        })();
      }, 2000);

      // 3) 90 秒超时兜底（给安卓端首次截屏授权留足时间），超时后先诊断再报告
      setTimeout(() => {
        if (!settled && !imageGot) { settled = true; void diagnoseAndReport('请求已超时'); }
      }, 90000);
    } catch (e) {
      setWaiting(false);
      Alert.alert('请求失败', e instanceof Error ? e.message : String(e));
    }
  };

  const toggleEnabled = async () => {
    const next = !enabled;
    await setScreenShareEnabled(next);
    setEnabled(next);
    // v53：同步开关给原生常驻服务，实时生效
    setNativeAutoEnabled(next);
    Alert.alert(
      next ? '已开启自动截屏' : '已关闭自动截屏',
      next
        ? `${partnerName} 请求看屏幕时，将自动截一张发过去（授权一次即可长期免授权，手机重启后需再授权一次）`
        : '对方将无法再请求你的屏幕',
    );
  };

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
            <Ionicons name="chevron-back" size={24} color={theme.colors.text} />
          </TouchableOpacity>
          <Text style={styles.title}>实时截屏</Text>
          <TouchableOpacity onPress={showCrashLog} style={styles.diagBtn} hitSlop={{ top: 14, bottom: 14, left: 14, right: 14 }}>
            <Text style={styles.diagBtnText}>日志</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.introCard}>
          <View style={styles.introIcon}>
            <Ionicons name="camera-outline" size={30} color={theme.colors.primary} />
          </View>
          <Text style={styles.introTitle}>看看 TA 此刻的屏幕</Text>
          <Text style={styles.introDesc}>
            点一下请求，对方确认后会把屏幕截图发给你。
            安卓可截整屏；iPhone 受系统限制，只能截本 App 界面。
          </Text>
        </View>

        <TouchableOpacity
          style={[styles.requestBtn, waiting && styles.requestBtnDisabled]}
          onPress={handleRequest}
          disabled={waiting}
        >
          {waiting ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Ionicons name="eye-outline" size={22} color="#fff" />
          )}
          <Text style={styles.requestBtnText}>
            {waiting ? '等待对方确认…' : `请求看 ${partnerName} 的屏幕`}
          </Text>
        </TouchableOpacity>

        {!!status && <Text style={styles.statusText}>{status}</Text>}

        <View style={styles.imageCard}>
          <View style={styles.imageCardHeader}>
            <Ionicons name="images-outline" size={18} color={theme.colors.primary} />
            <Text style={styles.imageCardTitle}>收到的截图</Text>
            {!!imageTime && <Text style={styles.imageTime}>{imageTime}</Text>}
          </View>
          {imageUrl ? (
            <TouchableOpacity activeOpacity={0.85} onPress={() => setViewerVisible(true)}>
              <Image source={{ uri: imageUrl }} style={styles.image} resizeMode="contain" />
              <View style={styles.zoomHint}>
                <Ionicons name="expand-outline" size={13} color="#fff" />
                <Text style={styles.zoomHintText}>点击查看大图（可双指放大）</Text>
              </View>
            </TouchableOpacity>
          ) : (
            <View style={styles.imageEmpty}>
              <Ionicons name="image-outline" size={44} color={theme.colors.border} />
              <Text style={styles.imageEmptyText}>还没有收到截图</Text>
            </View>
          )}
        </View>

        {/* 安卓截屏授权：必须用户在前台主动点，系统弹窗点「立即开始」后才有截屏能力 */}
        {isAndroid && capAvailable && (
          <View style={styles.authCard}>
            <View style={styles.authIcon}>
              <Ionicons
                name={capGranted ? 'checkmark-circle' : 'warning-outline'}
                size={22}
                color={capGranted ? theme.colors.green : theme.colors.primary}
              />
            </View>
            <View style={styles.authText}>
              <Text style={styles.authTitle}>
                {capGranted ? '截屏已授权' : '需先授权截屏（重要）'}
              </Text>
              <Text style={styles.authSub}>
                {capGranted
                  ? '对方请求时可自动截屏回传'
                  : '点右侧按钮 → 系统弹窗点「立即开始」，否则对方看不到你的屏幕'}
              </Text>
            </View>
            <TouchableOpacity
              style={styles.authBtn}
              onPress={capGranted ? () => { resetCapturePermission(); void refreshCapState(); } : authorizeCapture}
              disabled={authorizing}
            >
              {authorizing ? (
                <ActivityIndicator size="small" color={theme.colors.primary} />
              ) : (
                <Text style={styles.authBtnText}>{capGranted ? '重授权' : '去授权'}</Text>
              )}
            </TouchableOpacity>
          </View>
        )}

        <TouchableOpacity style={styles.settingRow} onPress={toggleEnabled}>
          <View style={styles.settingIcon}>
            <Ionicons name="shield-outline" size={20} color={enabled ? theme.colors.green : theme.colors.textSub} />
          </View>
          <View style={styles.settingText}>
            <Text style={styles.settingTitle}>允许 {partnerName} 看我的屏幕</Text>
            <Text style={styles.settingSub}>
              {enabled ? '已开启：收到请求自动截一张发过去' : '关闭时对方请求会被拒绝'}
            </Text>
          </View>
          <View style={[styles.switch, enabled && styles.switchOn]}>
            <View style={[styles.switchKnob, enabled && styles.switchKnobOn]} />
          </View>
        </TouchableOpacity>

        <View style={styles.noteCard}>
          <Ionicons name="information-circle-outline" size={16} color={theme.colors.textSub} />
          <Text style={styles.noteText}>
            隐私说明：截屏需对方手机在场并开启共享；安卓授权一次即可长期免授权（手机重启后需再授权一次，属系统限制），iPhone 只能截本 App 画面。请勿用于未经对方同意的用途。
          </Text>
        </View>
      </ScrollView>

      <ZoomableImageView visible={viewerVisible} uri={imageUrl} onClose={() => setViewerVisible(false)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.bg },
  scroll: { paddingBottom: 40 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingTop: 8, paddingBottom: 6 },
  backBtn: { padding: 6 },
  diagBtn: { minWidth: 40, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8, paddingVertical: 6, borderRadius: 12, borderWidth: 1, borderColor: theme.colors.border || '#ddd' },
  diagBtnText: { fontSize: 12, color: theme.colors.textSub },
  headerSpacer: { width: 36 },
  title: { flex: 1, textAlign: 'center', fontSize: theme.font.lg, fontWeight: '800', color: theme.colors.text },
  introCard: { alignItems: 'center', backgroundColor: theme.colors.card, margin: 16, marginBottom: 12, borderRadius: theme.radius.lg, padding: 22 },
  introIcon: { width: 60, height: 60, borderRadius: 30, backgroundColor: theme.colors.primarySoft, alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  introTitle: { fontSize: theme.font.lg, fontWeight: '800', color: theme.colors.text },
  introDesc: { fontSize: theme.font.sm, color: theme.colors.textSub, textAlign: 'center', marginTop: 8, lineHeight: 21 },
  requestBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, backgroundColor: theme.colors.primary, marginHorizontal: 16, borderRadius: 16, paddingVertical: 16, shadowColor: theme.colors.primary, shadowOpacity: 0.3, shadowRadius: 12, elevation: 4 },
  requestBtnDisabled: { opacity: 0.7 },
  requestBtnText: { color: '#fff', fontSize: theme.font.md, fontWeight: '800' },
  statusText: { textAlign: 'center', color: theme.colors.primary, fontSize: theme.font.sm, marginTop: 10, paddingHorizontal: 16 },
  imageCard: { backgroundColor: theme.colors.card, margin: 16, marginTop: 18, borderRadius: theme.radius.lg, padding: 16 },
  imageCardHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 12 },
  imageCardTitle: { fontSize: theme.font.md, fontWeight: '700', color: theme.colors.text },
  imageTime: { marginLeft: 'auto', fontSize: theme.font.xs, color: theme.colors.textSub },
  image: { width: '100%', height: 320, borderRadius: 12, backgroundColor: '#1a1a1a' },
  zoomHint: { position: 'absolute', right: 12, bottom: 12, flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: 'rgba(0,0,0,0.6)', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 12 },
  zoomHintText: { color: '#fff', fontSize: 11 },
  imageEmpty: { height: 200, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.bg, borderRadius: 12 },
  imageEmptyText: { color: theme.colors.textSub, fontSize: theme.font.sm, marginTop: 10 },
  authCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: theme.colors.card, margin: 16, marginTop: 6, borderRadius: theme.radius.md, padding: 14, gap: 10 },
  authIcon: { width: 34, height: 34, borderRadius: 17, backgroundColor: theme.colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  authText: { flex: 1 },
  authTitle: { fontSize: theme.font.sm, fontWeight: '700', color: theme.colors.text },
  authSub: { fontSize: theme.font.xs, color: theme.colors.textSub, marginTop: 3, lineHeight: 15 },
  authBtn: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 14, backgroundColor: theme.colors.primarySoft, alignItems: 'center', justifyContent: 'center', minWidth: 62 },
  authBtnText: { color: theme.colors.primary, fontSize: theme.font.xs, fontWeight: '700' },
  settingRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: theme.colors.card, margin: 16, marginTop: 8, borderRadius: theme.radius.md, padding: 14, gap: 12 },
  settingIcon: { width: 36, height: 36, borderRadius: 18, backgroundColor: theme.colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  settingText: { flex: 1 },
  settingTitle: { fontSize: theme.font.sm, fontWeight: '700', color: theme.colors.text },
  settingSub: { fontSize: theme.font.xs, color: theme.colors.textSub, marginTop: 3 },
  switch: { width: 44, height: 26, borderRadius: 13, backgroundColor: theme.colors.border, justifyContent: 'center', paddingHorizontal: 3 },
  switchOn: { backgroundColor: theme.colors.green },
  switchKnob: { width: 20, height: 20, borderRadius: 10, backgroundColor: '#fff', shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 2, elevation: 2 },
  switchKnobOn: { alignSelf: 'flex-end' },
  noteCard: { flexDirection: 'row', gap: 8, margin: 16, marginTop: 4, padding: 12, backgroundColor: theme.colors.primarySoft, borderRadius: 12 },
  noteText: { flex: 1, fontSize: theme.font.xs, color: theme.colors.textSub, lineHeight: 18 },
});
