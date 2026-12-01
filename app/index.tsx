import React, { useState } from 'react';
import {
  SafeAreaView,
  ScrollView,
  StyleSheet,
  View,
  Text,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { usePartner } from '@/hooks/usePartner';
import { theme } from '@/theme';
import { PartnerMap } from '@/components/PartnerMap';
import { StatusCard } from '@/components/StatusCard';
import { DistanceCard } from '@/components/DistanceCard';
import { isDemoMode } from '@/lib/demo';
import { runDiagnose } from '@/lib/diagnose';
import { needsKeepAliveGuide, deviceModelLabel } from '@/lib/device';
import { ensureLiveActivity } from '@/lib/liveActivity';
import { Platform } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import {
  loadAnniversaries, getTogetherDate, daysTogether, nearestAnniversary,
  syncFromCloud, subscribeRemote, type Anniversary,
} from '@/lib/anniversary';
import {
  loadMeetings, syncMeetingsFromCloud, subscribeMeetings,
} from '@/lib/meetings';
import { watchHomeWhisper } from '@/lib/homeWhisper';

export default function HomeScreen() {
  const {
    loading, profile, partnerId, snapshot, settings,
    permissionGranted, tracking, refresh, enableTracking,
  } = usePartner();
  const [enabling, setEnabling] = useState(false);
  const [diagnosing, setDiagnosing] = useState(false);
  // 纪念日：首页显示「在一起天数」或最近的倒计时
  const [annivSummary, setAnnivSummary] = useState<string | null>(null);
  const [annivEmoji, setAnnivEmoji] = useState('💕');
  // 见面次数：首页显示次数摘要
  const [meetCount, setMeetCount] = useState(0);
  // 对方悄悄话：标题下方速览，对方改写实时更新、长期显示
  const [homeWhisper, setHomeWhisper] = useState('');

  // 根据「在一起日期 / 纪念日列表」算出首页摘要文案
  const computeAnniv = (together: string | null, list: Anniversary[]) => {
    try {
      const d = daysTogether(together);
      if (d !== null && d >= 0) {
        setAnnivSummary(`我们已经在一起 ${d} 天`);
        setAnnivEmoji('💕');
        return;
      }
      const near = nearestAnniversary(list);
      if (near) {
        setAnnivSummary(`${near.item.title}${near.result.label}`);
        setAnnivEmoji(near.item.emoji);
        return;
      }
      setAnnivSummary(null);
    } catch {
      setAnnivSummary(null);
    }
  };

  // v29：只要有伴侣快照就主动确保灵动岛启动。
  // 进入首页 / 切回前台数据刷新后都会触发，不依赖定位上报回调，
  // 避免灵动岛因后台冻结或时序问题一直不显示。
  React.useEffect(() => {
    if (snapshot && settings.dynamicIsland) {
      void ensureLiveActivity(snapshot, settings);
    }
  }, [snapshot, settings.dynamicIsland]);

  React.useEffect(() => {
    // 每次回到首页：先读本地缓存秒开，再拉云端共享数据（一人设置两人显示）
    void Promise.all([getTogetherDate(), loadAnniversaries()]).then(([together, list]) => {
      computeAnniv(together, list);
    }).catch(() => {});
    void syncFromCloud().then((data) => {
      if (data) computeAnniv(data.together, data.list);
    }).catch(() => {});
    // 对方改动时自动刷新首页摘要
    const unsub = subscribeRemote((data) => computeAnniv(data.together, data.list));
    return () => unsub();
  }, []);

  // 见面次数：本地秒开 + 云端同步 + 实时订阅 + 自动识别新增
  React.useEffect(() => {
    let alive = true;
    void loadMeetings().then((d) => { if (alive) setMeetCount(d.meetings.length); }).catch(() => {});
    void syncMeetingsFromCloud(true).then((d) => { if (alive && d) setMeetCount(d.meetings.length); }).catch(() => {});
    const unsub = subscribeMeetings((d) => { if (alive) setMeetCount(d.meetings.length); });
    return () => { alive = false; try { unsub(); } catch {} };
  }, []);

  // 对方悄悄话：改写实时上主页，长期显示不清空
  React.useEffect(() => {
    const unsub = watchHomeWhisper((text) => setHomeWhisper(text));
    return () => unsub();
  }, []);

  const handleDiagnose = async () => {
    setDiagnosing(true);
    try {
      if (isDemoMode()) {
        Alert.alert('诊断', '演示模式无需诊断');
        return;
      }
      const d = await runDiagnose();
      const text = '【同行诊断】\n' + d.lines.join('\n');
      await Clipboard.setStringAsync(text).catch(() => {});
      Alert.alert('诊断结果（已复制）', text);
    } catch (e: any) {
      Alert.alert('诊断失败', e.message ?? '未知错误');
    } finally {
      setDiagnosing(false);
    }
  };

  const handleEnable = async () => {
    setEnabling(true);
    try {
      await enableTracking();
      Alert.alert('已开启', '位置共享已启动，关闭 APP 也会在后台继续共享');
    } catch (e: any) {
      Alert.alert('需要定位权限', e.message ?? '请允许定位权限', [
        { text: '稍后' },
        { text: '去设置', onPress: () => router.push('/settings') },
      ]);
    } finally {
      setEnabling(false);
    }
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.center}>
        <ActivityIndicator size="large" color={theme.colors.primary} />
        <Text style={styles.loadingText}>正在连接…</Text>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scroll}>
        {isDemoMode() && (
          <View style={styles.demoBanner}>
            <Ionicons name="information-circle" size={16} color="#A96B20" />
            <Text style={styles.demoBannerText}>演示模式 · 当前为模拟数据，配置 Supabase 后显示真实位置</Text>
          </View>
        )}

        <View style={styles.header}>
          <View>
            <Text style={styles.title}>同行</Text>
            <Text style={styles.subtitle}>每一刻，都知道你在哪里</Text>
          </View>
          <TouchableOpacity style={styles.iconBtn} onPress={() => router.push('/settings')}>
            <Ionicons name="settings-outline" size={22} color={theme.colors.text} />
          </TouchableOpacity>
        </View>

        {/* TA 的悄悄话：标题下方速览，对方改写实时更新，长期显示 */}
        {!!homeWhisper && (
          <TouchableOpacity style={styles.homeWhisperCard} onPress={() => router.push('/notes')} activeOpacity={0.85}>
            <View style={styles.homeWhisperHead}>
              <Text style={styles.homeWhisperLabel}>💌 TA 的悄悄话</Text>
              <Text style={styles.homeWhisperMore}>去回复 ›</Text>
            </View>
            <Text style={styles.homeWhisperText} numberOfLines={3}>{homeWhisper}</Text>
            <Text style={styles.homeWhisperHint}>对方更新后自动同步 · 会一直显示</Text>
          </TouchableOpacity>
        )}

        {!partnerId ? (
          <View style={styles.pairCard}>
            <View style={styles.pairIllustration}>
              <Text style={styles.pairEmoji}>💕</Text>
            </View>
            <Text style={styles.pairTitle}>还没有绑定伴侣</Text>
            <Text style={styles.pairDesc}>
              用邀请码互相绑定后，就能实时看到对方的位置、停留地点和停留时长，不用打开 APP 也能在桌面看到。
            </Text>
            <TouchableOpacity style={styles.primaryBtn} onPress={() => router.push('/pair')}>
              <Text style={styles.primaryBtnText}>立即绑定伴侣</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => router.push('/pair')}>
              <Text style={styles.linkText}>我已有邀请码，输入绑定 →</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            <StatusCard snapshot={snapshot} onRefresh={refresh} />
            <PartnerMap snapshot={snapshot} />
            <DistanceCard snapshot={snapshot} />

            <View style={styles.quickRow}>
              <TouchableOpacity style={styles.quickCard} onPress={() => router.push('/stays')}>
                <Ionicons name="time-outline" size={22} color={theme.colors.primary} />
                <Text style={styles.quickText}>停留记录</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.quickCard} onPress={() => router.push('/trail')}>
                <Ionicons name="analytics-outline" size={22} color={theme.colors.green} />
                <Text style={styles.quickText}>移动轨迹</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.quickCard} onPress={() => router.push('/pair')}>
                <Ionicons name="key-outline" size={22} color={theme.colors.orange} />
                <Text style={styles.quickText}>邀请码</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.quickCard} onPress={() => router.push('/settings')}>
                <Ionicons name="options-outline" size={22} color={theme.colors.blue} />
                <Text style={styles.quickText}>设置</Text>
              </TouchableOpacity>
            </View>

            <TouchableOpacity style={styles.momentsCard} onPress={() => router.push('/moments')}>
              <View style={styles.momentsIcon}>
                <Ionicons name="heart" size={22} color={theme.colors.primary} />
              </View>
              <View style={styles.momentsText}>
                <Text style={styles.momentsTitle}>共同足迹</Text>
                <Text style={styles.momentsSub}>看看你们一起去过哪些地方</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={theme.colors.textSub} />
            </TouchableOpacity>

            <TouchableOpacity style={styles.momentsCard} onPress={() => router.push('/anniversaries')}>
              <View style={styles.momentsIcon}>
                <Text style={styles.momentsEmoji}>{annivEmoji}</Text>
              </View>
              <View style={styles.momentsText}>
                <Text style={styles.momentsTitle}>纪念日 · 倒计时</Text>
                <Text style={styles.momentsSub}>{annivSummary ?? '记录在一起的天数和每个重要日子'}</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={theme.colors.textSub} />
            </TouchableOpacity>

            <TouchableOpacity style={styles.momentsCard} onPress={() => router.push('/meetings')}>
              <View style={styles.momentsIcon}>
                <Text style={styles.momentsEmoji}>💞</Text>
              </View>
              <View style={styles.momentsText}>
                <Text style={styles.momentsTitle}>见面记录</Text>
                <Text style={styles.momentsSub}>
                  {meetCount > 0 ? `你们已经见面 ${meetCount} 次 · 点开写趣事、看照片` : '靠近自动记录 · 写趣事、存照片'}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={theme.colors.textSub} />
            </TouchableOpacity>

            <TouchableOpacity style={[styles.momentsCard, styles.screenShareCard]} onPress={() => router.push('/screenShare')} activeOpacity={0.7}>
              <View style={styles.momentsIcon}>
                <Ionicons name="camera-outline" size={22} color={theme.colors.orange} />
              </View>
              <View style={styles.momentsText}>
                <Text style={styles.momentsTitle}>实时截屏</Text>
                <Text style={styles.momentsSub}>请求对方屏幕截图 · 安卓整屏 / iPhone 本 App 界面</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={theme.colors.textSub} />
            </TouchableOpacity>

            {!tracking && (
              <TouchableOpacity style={styles.enableCard} onPress={handleEnable} disabled={enabling}>
                {enabling ? (
                  <ActivityIndicator color={theme.colors.primary} />
                ) : (
                  <>
                    <Ionicons name="location-outline" size={22} color={theme.colors.primary} />
                    <View style={styles.enableText}>
                      <Text style={styles.enableTitle}>开启后台位置共享</Text>
                      <Text style={styles.enableSub}>关闭 APP 也能让 TA 看到你的位置</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={18} color={theme.colors.textSub} />
                  </>
                )}
              </TouchableOpacity>
            )}

            {tracking && !permissionGranted && (
              <Text style={styles.tip}>提示：系统后台定位未完全开启，请到设置里允许「始终定位」</Text>
            )}

            {Platform.OS === 'android' && needsKeepAliveGuide() && (
              <TouchableOpacity style={styles.keepAliveCard} onPress={() => router.push('/keepalive')}>
                <View style={styles.keepAliveIcon}>
                  <Ionicons name="shield-checkmark-outline" size={22} color={theme.colors.orange} />
                </View>
                <View style={styles.keepAliveText}>
                  <Text style={styles.keepAliveTitle}>后台保活设置 · {deviceModelLabel()}</Text>
                  <Text style={styles.keepAliveSub}>这台手机会冻结后台定位，照着设置才能一直共享</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={theme.colors.textSub} />
              </TouchableOpacity>
            )}

            <View style={styles.widgetHint}>
              <Ionicons name="sparkles-outline" size={16} color={theme.colors.primary} />
              <Text style={styles.widgetHintText}>
                {Platform.OS === 'ios'
                  ? '桌面小组件 / 锁屏 / 通知栏已默认开启，iPhone 灵动岛可在「设置」中开关'
                  : '桌面小组件 / 锁屏 / 通知栏显示已默认开启'}
              </Text>
            </View>

          </>
        )}

        <TouchableOpacity style={styles.diagnoseBtn} onPress={handleDiagnose} disabled={diagnosing}>
          <Ionicons name="bug-outline" size={15} color={theme.colors.textSub} />
          <Text style={styles.diagnoseBtnText}>
            {diagnosing ? '诊断中…' : '看不到对方位置？点此诊断并复制结果'}
          </Text>
        </TouchableOpacity>
      </ScrollView>

      {/* 底部固定区：三个共享功能入口，不随页面滚动 */}
      {!!partnerId && (
        <View style={styles.bottomDock}>
          <View style={styles.extrasRow}>
            <TouchableOpacity style={styles.extraBtn} onPress={() => router.push('/dailyLog')} activeOpacity={0.7}>
              <Text style={styles.extraEmoji}>🌸</Text>
              <Text style={styles.extraText}>今日记录</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.extraBtn} onPress={() => router.push('/notes')} activeOpacity={0.7}>
              <Text style={styles.extraEmoji}>💌</Text>
              <Text style={styles.extraText}>悄悄话</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.extraBtn} onPress={() => router.push('/meetings')} activeOpacity={0.7}>
              <Text style={styles.extraEmoji}>💞</Text>
              <Text style={styles.extraText}>见面记录</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.extraBtn} onPress={() => router.push('/screenShare')} activeOpacity={0.7}>
              <Text style={styles.extraEmoji}>📷</Text>
              <Text style={styles.extraText}>实时截屏</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.bg },
  scroll: { paddingBottom: 140 },
  bottomDock: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: theme.colors.bg,
    paddingTop: 10,
    paddingBottom: 14,
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
    shadowColor: theme.colors.shadow,
    shadowOpacity: 0.8,
    shadowRadius: 10,
    elevation: 10,
  },
  extrasRow: {
    flexDirection: 'row',
    marginHorizontal: 16,
    marginBottom: 8,
    gap: 8,
  },
  extraBtn: {
    flex: 1,
    backgroundColor: theme.colors.card,
    borderRadius: theme.radius.md,
    paddingVertical: 14,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  extraEmoji: { fontSize: 28 },
  extraText: { fontSize: theme.font.xs, color: theme.colors.text, marginTop: 3, fontWeight: '600' },
  demoBanner: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    backgroundColor: '#FFF6E8', marginHorizontal: 16, marginTop: 10,
    paddingVertical: 8, paddingHorizontal: 10, borderRadius: 10,
  },
  demoBannerText: { fontSize: 11, color: '#A96B20', marginLeft: 6 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.bg },
  loadingText: { marginTop: 12, color: theme.colors.textSub, fontSize: theme.font.sm },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 12,
  },
  title: { fontSize: 30, fontWeight: '800', color: theme.colors.text },
  subtitle: { fontSize: theme.font.sm, color: theme.colors.textSub, marginTop: 2 },
  homeWhisperCard: { backgroundColor: theme.colors.card, marginHorizontal: 16, marginTop: 14, borderRadius: theme.radius.md, padding: 16, borderWidth: 1, borderColor: '#FFD9E4', shadowColor: theme.colors.shadow, shadowOpacity: 1, shadowRadius: 8, elevation: 3 },
  homeWhisperHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  homeWhisperLabel: { fontSize: theme.font.sm, fontWeight: '700', color: theme.colors.primary },
  homeWhisperMore: { fontSize: theme.font.xs, color: theme.colors.textSub },
  homeWhisperText: { fontSize: theme.font.md, color: theme.colors.text, lineHeight: 24 },
  homeWhisperHint: { fontSize: 10, color: theme.colors.textSub, marginTop: 8, textAlign: 'right' },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: theme.colors.white,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 6,
    elevation: 3,
  },
  pairCard: {
    backgroundColor: theme.colors.card,
    margin: 16,
    borderRadius: theme.radius.lg,
    padding: 24,
    alignItems: 'center',
    shadowColor: theme.colors.shadow,
    shadowOpacity: 1,
    shadowRadius: 14,
    elevation: 4,
  },
  pairIllustration: {
    width: 96,
    height: 96,
    borderRadius: 48,
    backgroundColor: theme.colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 18,
  },
  pairEmoji: { fontSize: 46 },
  pairTitle: { fontSize: theme.font.xl, fontWeight: '800', color: theme.colors.text },
  pairDesc: {
    fontSize: theme.font.sm,
    color: theme.colors.textSub,
    textAlign: 'center',
    lineHeight: 22,
    marginTop: 10,
    marginBottom: 22,
  },
  primaryBtn: {
    backgroundColor: theme.colors.primary,
    borderRadius: 26,
    paddingVertical: 14,
    paddingHorizontal: 46,
    alignItems: 'center',
  },
  primaryBtnText: { color: theme.colors.white, fontSize: theme.font.md, fontWeight: '700' },
  linkText: { color: theme.colors.primary, fontSize: theme.font.sm, marginTop: 16 },
  quickRow: { flexDirection: 'row', marginHorizontal: 16, marginTop: 16, gap: 10 },
  quickCard: {
    flex: 1,
    backgroundColor: theme.colors.card,
    borderRadius: theme.radius.md,
    paddingVertical: 14,
    alignItems: 'center',
  },
  quickText: { fontSize: theme.font.xs, color: theme.colors.text, marginTop: 6 },
  momentsCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.card,
    borderRadius: theme.radius.md,
    padding: 14,
    marginHorizontal: 16,
    marginTop: 12,
  },
  screenShareCard: {
    paddingVertical: 18,
    minHeight: 72,
    borderWidth: 1,
    borderColor: theme.colors.orange,
  },
  momentsIcon: {
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: theme.colors.primaryLight,
    alignItems: 'center', justifyContent: 'center',
  },
  momentsEmoji: { fontSize: 20 },
  momentsText: { flex: 1, marginLeft: 12 },
  momentsTitle: { fontSize: theme.font.md, fontWeight: '700', color: theme.colors.text },
  momentsSub: { fontSize: theme.font.xs, color: theme.colors.textSub, marginTop: 3 },
  enableCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.primaryLight,
    borderRadius: theme.radius.md,
    padding: 14,
    marginHorizontal: 16,
    marginTop: 16,
  },
  enableText: { flex: 1, marginLeft: 12 },
  enableTitle: { fontSize: theme.font.md, fontWeight: '700', color: theme.colors.text },
  enableSub: { fontSize: theme.font.xs, color: theme.colors.textSub, marginTop: 3 },
  tip: {
    fontSize: theme.font.xs,
    color: theme.colors.orange,
    marginHorizontal: 20,
    marginTop: 12,
    lineHeight: 18,
  },
  keepAliveCard: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#FFF6E8', borderRadius: theme.radius.md,
    padding: 14, marginHorizontal: 16, marginTop: 14,
    borderWidth: 1, borderColor: '#FFE0B2',
  },
  keepAliveIcon: {
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: '#FFECD0', alignItems: 'center', justifyContent: 'center',
  },
  keepAliveText: { flex: 1, marginLeft: 12 },
  keepAliveTitle: { fontSize: theme.font.sm, fontWeight: '700', color: '#A96B20' },
  keepAliveSub: { fontSize: theme.font.xs, color: '#A96B20', marginTop: 3, lineHeight: 16 },
  widgetHint: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 22,
    paddingHorizontal: 24,
  },
  widgetHintText: { fontSize: 11, color: theme.colors.textSub, marginLeft: 6, textAlign: 'center' },
  diagnoseBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    marginHorizontal: 16, marginTop: 20, paddingVertical: 12,
    borderWidth: 1, borderColor: theme.colors.border, borderRadius: theme.radius.md, gap: 6,
  },
  diagnoseBtnText: { fontSize: theme.font.xs, color: theme.colors.textSub },
});
