import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  SafeAreaView, ScrollView, StyleSheet, View, Text, TouchableOpacity,
  ActivityIndicator, Alert, Image, Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { usePartner } from '@/hooks/usePartner';
import { theme } from '@/theme';
import { respondScreenShareRequest } from '@/lib/supabase';
import {
  initScreenShare,
  isScreenShareEnabled,
  setScreenShareEnabled,
  requestPartnerScreen,
  captureAndSend,
  loadLatestIncoming,
  resolveScreenUrl,
  onIncomingScreen,
  onScreenRequest,
  onRequestResponse,
  platformCaptureNote,
  type ScreenShareRow,
  type ScreenShareRequest,
} from '@/lib/screenShare';

export default function ScreenSharePage() {
  const { partner, partnerId } = usePartner();
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [imageTime, setImageTime] = useState<string | null>(null);
  const [status, setStatus] = useState<string>('');
  const autoRef = useRef(false);
  const respondedIds = useRef<Set<string>>(new Set());

  const partnerName = partner?.display_name || 'TA';

  const refreshEnabled = useCallback(async () => {
    const v = await isScreenShareEnabled();
    setEnabled(v);
    autoRef.current = v;
  }, []);

  const showImage = useCallback(async (row: ScreenShareRow) => {
    const url = await resolveScreenUrl(row.storage_path);
    if (!url) return;
    setImageUrl(url);
    setImageTime(new Date(row.created_at).toLocaleString('zh-CN', {
      month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    }));
  }, []);

  // 处理收到的请求：自动模式直接截屏回传，否则弹窗确认
  const handleIncomingRequest = useCallback(async (req: ScreenShareRequest) => {
    if (respondedIds.current.has(req.id)) return;
    respondedIds.current.add(req.id);
    if (req.status !== 'pending') return;

    const doCapture = async () => {
      setBusy(true);
      setStatus('正在截屏并发送…');
      const result = await captureAndSend(req);
      setBusy(false);
      setStatus(result.ok ? '已发送给对方' : (result.error ?? '发送失败'));
    };

    if (autoRef.current) {
      await doCapture();
    } else {
      Alert.alert(
        `${partnerName} 想看你的屏幕`,
        `${platformCaptureNote()}\n\n对方会收到一张截图。你可以拒绝。`,
        [
          { text: '拒绝', style: 'cancel', onPress: async () => {
            await respondScreenShareRequest(req.id, 'declined');
            setStatus('已拒绝');
          } },
          { text: '发送截图', onPress: doCapture },
        ],
      );
    }
  }, [partnerName]);

  useEffect(() => {
    initScreenShare().catch(() => {});
    refreshEnabled();
    loadLatestIncoming().then((r) => { if (r) showImage(r.row); }).catch(() => {});

    const offShares = onIncomingScreen((row) => { showImage(row); });
    const offReq = onScreenRequest((req) => { handleIncomingRequest(req); });
    return () => { offShares(); offReq(); };
  }, [refreshEnabled, showImage, handleIncomingRequest]);

  const handleRequest = async () => {
    if (!partnerId) {
      Alert.alert('未绑定伴侣', '请先绑定伴侣再使用');
      return;
    }
    if (busy || waiting) return;
    setWaiting(true);
    setStatus(`已请求 ${partnerName} 的屏幕，等待对方确认…`);
    try {
      const reqId = await requestPartnerScreen(partnerId);
      const off = onRequestResponse(reqId, (st) => {
        off();
        setWaiting(false);
        if (st === 'accepted') setStatus(`${partnerName} 正在发送截图…`);
        else if (st === 'declined') { setStatus('对方拒绝了请求'); Alert.alert('未发送', `${partnerName} 暂时不愿分享屏幕`); }
        else setStatus('请求已超时');
      });
      // 60 秒超时兜底
      setTimeout(() => { setWaiting(false); }, 60000);
    } catch (e) {
      setWaiting(false);
      Alert.alert('请求失败', e instanceof Error ? e.message : String(e));
    }
  };

  const toggleEnabled = async () => {
    const next = !enabled;
    await setScreenShareEnabled(next);
    setEnabled(next);
    autoRef.current = next;
    Alert.alert(
      next ? '已开启自动截屏' : '已关闭自动截屏',
      next
        ? `${partnerName} 请求看屏幕时，将自动截一张发过去（首次需系统授权）`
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
          <View style={styles.headerSpacer} />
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
          style={[styles.requestBtn, (busy || waiting) && styles.requestBtnDisabled]}
          onPress={handleRequest}
          disabled={busy || waiting}
        >
          {(busy || waiting) ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Ionicons name="eye-outline" size={22} color="#fff" />
          )}
          <Text style={styles.requestBtnText}>
            {waiting ? '等待对方确认…' : busy ? '处理中…' : `请求看 ${partnerName} 的屏幕`}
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
            <Image source={{ uri: imageUrl }} style={styles.image} resizeMode="contain" />
          ) : (
            <View style={styles.imageEmpty}>
              <Ionicons name="image-outline" size={44} color={theme.colors.border} />
              <Text style={styles.imageEmptyText}>还没有收到截图</Text>
            </View>
          )}
        </View>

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
            隐私说明：截屏需对方手机在场并开启共享；安卓首次需授权一次，iPhone 只能截本 App 画面。请勿用于未经对方同意的用途。
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.bg },
  scroll: { paddingBottom: 40 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingTop: 8, paddingBottom: 6 },
  backBtn: { padding: 6 },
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
  imageEmpty: { height: 200, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.bg, borderRadius: 12 },
  imageEmptyText: { color: theme.colors.textSub, fontSize: theme.font.sm, marginTop: 10 },
  settingRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: theme.colors.card, margin: 16, marginTop: 0, borderRadius: theme.radius.md, padding: 14, gap: 12 },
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
