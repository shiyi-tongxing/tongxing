import React, { useEffect, useState, useCallback } from 'react';
import {
  SafeAreaView, ScrollView, StyleSheet, View, Text, TouchableOpacity,
  ActivityIndicator, Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { theme } from '@/theme';
import { usePartner } from '@/hooks/usePartner';
import { isDemoMode } from '@/lib/demo';
import {
  isAppUsageSupported, hasUsagePermission, openUsageAccessSettings,
  readLocalAppUsage, publishAppUsage, getPartnerAppUsage, formatUsage,
  type AppUsageItem, type AppUsageRow,
} from '@/lib/appUsage';

// APP 图标用 emoji 兜底（按包名关键字）
function appEmoji(label: string, pkg: string): string {
  const s = (label + pkg).toLowerCase();
  if (/wechat|微信|weixin/.test(s)) return '💬';
  if (/qq/.test(s)) return '🐧';
  if (/douyin|tiktok|抖音/.test(s)) return '🎵';
  if (/kuaishou|快手/.test(s)) return '🎬';
  if (/taobao|淘宝/.test(s)) return '🛒';
  if (/jingdong|京东|jd/.test(s)) return '📦';
  if (/alipay|支付宝/.test(s)) return '💰';
  if (/baidu|百度/.test(s)) return '🔍';
  if (/safari|chrome|browser|浏览器/.test(s)) return '🌐';
  if (/photo|相册|gallery|camera|相机/.test(s)) return '📷';
  if (/music|音乐|netease|网易云/.test(s)) return '🎧';
  if (/map|地图|amap|导航/.test(s)) return '🗺️';
  if (/game|游戏/.test(s)) return '🎮';
  if (/read|小说|书|reader/.test(s)) return '📖';
  if (/video|视频|youku|bilibili|b站/.test(s)) return '📺';
  return '📱';
}

export default function AppUsageScreen() {
  const { partner, partnerId } = usePartner();
  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<AppUsageRow[]>([]);
  const [permission, setPermission] = useState(false);
  const [localItems, setLocalItems] = useState<AppUsageItem[]>([]);
  const [publishing, setPublishing] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  const supported = isAppUsageSupported();
  const partnerName = partner?.display_name ?? 'TA';

  const load = useCallback(async () => {
    setLoading(true);
    try {
      if (isDemoMode()) {
        setRows([]);
      } else if (partnerId) {
        const data = await getPartnerAppUsage(partnerId);
        setRows(data);
        if (data.length) {
          const t = data.reduce((max, r) => (r.recorded_at > max ? r.recorded_at : max), data[0].recorded_at);
          setUpdatedAt(t);
        }
      }
      if (supported) {
        const p = await hasUsagePermission();
        setPermission(p);
        if (p) setLocalItems(await readLocalAppUsage(7, 10));
      }
    } finally {
      setLoading(false);
    }
  }, [partnerId, supported]);

  useEffect(() => { void load(); }, [load]);

  const handlePublish = async () => {
    setPublishing(true);
    try {
      const p = await hasUsagePermission();
      if (!p) {
        Alert.alert('需要授权', '请先打开「使用情况访问」权限，才能统计本机 APP 使用情况', [
          { text: '取消' },
          { text: '去授权', onPress: openUsageAccessSettings },
        ]);
        return;
      }
      const items = await readLocalAppUsage(7, 10);
      if (!items.length) {
        Alert.alert('暂无数据', '还没有读取到 APP 使用记录。使用手机几天后再来同步，或确认系统已开启使用统计。');
        return;
      }
      const res = await publishAppUsage(items);
      if (!res.ok) {
        Alert.alert('同步失败', res.error ?? '请稍后重试');
        return;
      }
      setLocalItems(items);
      Alert.alert('已同步 ✓', `已上报 ${items.length} 个常用 APP，对方现在就能看到。建议每天同步一次。`);
    } finally {
      setPublishing(false);
    }
  };

  const totalMinutes = rows.reduce((s, r) => s + (r.total_minutes || 0), 0);

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()} style={styles.back}>
            <Ionicons name="chevron-back" size={24} color={theme.colors.text} />
          </TouchableOpacity>
          <Text style={styles.title}>TA 的常用 APP</Text>
          <View style={styles.back} />
        </View>

        <View style={styles.heroCard}>
          <View style={styles.heroIcon}>
            <Ionicons name="apps-outline" size={30} color={theme.colors.primary} />
          </View>
          <Text style={styles.heroTitle}>{partnerName} 最近常用</Text>
          <Text style={styles.heroDesc}>基于对方手机最近 7 天的使用统计（需对方授权后才会同步）</Text>
          {totalMinutes > 0 && (
            <Text style={styles.heroTotal}>累计使用约 {formatUsage(totalMinutes)}</Text>
          )}
        </View>

        {loading ? (
          <ActivityIndicator style={styles.loading} color={theme.colors.primary} />
        ) : rows.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyEmoji}>📱</Text>
            <Text style={styles.emptyTitle}>还没有 {partnerName} 的 APP 使用数据</Text>
            <Text style={styles.emptyDesc}>
              对方需在安卓手机上打开「使用情况访问」权限，并点一次「同步我的 APP 使用」，你这里就能看到。
            </Text>
          </View>
        ) : (
          <View style={styles.listCard}>
            {rows.map((r, i) => (
              <View key={r.id} style={styles.row}>
                <View style={styles.rank}><Text style={styles.rankText}>{i + 1}</Text></View>
                <View style={styles.appIcon}><Text style={styles.appEmoji}>{appEmoji(r.label, r.package_name)}</Text></View>
                <View style={styles.rowBody}>
                  <Text style={styles.appName} numberOfLines={1}>{r.label || r.package_name}</Text>
                  <Text style={styles.appMeta}>打开 {r.launch_count} 次</Text>
                </View>
                <Text style={styles.appTime}>{formatUsage(r.total_minutes)}</Text>
              </View>
            ))}
            {updatedAt && (
              <Text style={styles.updatedText}>数据更新于 {new Date(updatedAt).toLocaleString('zh-CN')}</Text>
            )}
          </View>
        )}

        {/* 安卓端：本机授权与同步入口 */}
        {supported && (
          <View style={styles.myCard}>
            <Text style={styles.myTitle}>我这台手机</Text>
            <View style={styles.permissionRow}>
              <Ionicons
                name={permission ? 'checkmark-circle' : 'alert-circle-outline'}
                size={18}
                color={permission ? theme.colors.green : theme.colors.orange}
              />
              <Text style={styles.permissionText}>
                {permission ? '已授权使用情况访问' : '尚未授权「使用情况访问」权限'}
              </Text>
            </View>
            {!permission && (
              <TouchableOpacity style={styles.outlineBtn} onPress={openUsageAccessSettings}>
                <Text style={styles.outlineBtnText}>去系统设置里授权</Text>
              </TouchableOpacity>
            )}
            {localItems.length > 0 && (
              <Text style={styles.localHint}>本机已读取 {localItems.length} 个常用 APP</Text>
            )}
            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={handlePublish}
              disabled={publishing}
            >
              {publishing ? (
                <ActivityIndicator color="#fff" size="small" />
              ) : (
                <>
                  <Ionicons name="cloud-upload-outline" size={18} color="#fff" />
                  <Text style={styles.primaryBtnText}>同步我的 APP 使用给 TA</Text>
                </>
              )}
            </TouchableOpacity>
            <Text style={styles.tipText}>
              为保护隐私，使用统计只在点「同步」时上报，不会自动上传。建议每天同步一次。
            </Text>
          </View>
        )}

        {!supported && (
          <View style={styles.iosNote}>
            <Ionicons name="information-circle-outline" size={16} color={theme.colors.textSub} />
            <Text style={styles.iosNoteText}>
              iPhone 系统不允许读取其他 APP 的使用情况，所以这里只显示对方（安卓）同步过来的数据。
            </Text>
          </View>
        )}

        <View style={styles.footNote}>
          <Ionicons name="lock-closed-outline" size={14} color={theme.colors.textSub} />
          <Text style={styles.footText}>使用统计属于隐私数据，仅你俩可见，需对方主动授权并同步。</Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.bg },
  scroll: { paddingBottom: 40 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingTop: 10, paddingBottom: 12 },
  back: { width: 44, alignItems: 'center' },
  title: { fontSize: theme.font.lg, fontWeight: '700', color: theme.colors.text },
  heroCard: { backgroundColor: theme.colors.card, marginHorizontal: 16, marginTop: 8, borderRadius: theme.radius.lg, padding: 20, alignItems: 'center', borderWidth: 1, borderColor: theme.colors.border },
  heroIcon: { width: 58, height: 58, borderRadius: 29, backgroundColor: theme.colors.primaryLight, alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
  heroTitle: { fontSize: theme.font.lg, fontWeight: '800', color: theme.colors.text },
  heroDesc: { fontSize: theme.font.xs, color: theme.colors.textSub, textAlign: 'center', marginTop: 6, lineHeight: 17 },
  heroTotal: { fontSize: theme.font.sm, color: theme.colors.primary, fontWeight: '700', marginTop: 10 },
  loading: { marginTop: 40 },
  emptyCard: { backgroundColor: theme.colors.card, marginHorizontal: 16, marginTop: 14, borderRadius: theme.radius.md, padding: 28, alignItems: 'center' },
  emptyEmoji: { fontSize: 40 },
  emptyTitle: { fontSize: theme.font.md, fontWeight: '700', color: theme.colors.text, marginTop: 10 },
  emptyDesc: { fontSize: theme.font.xs, color: theme.colors.textSub, textAlign: 'center', marginTop: 8, lineHeight: 19 },
  listCard: { backgroundColor: theme.colors.card, marginHorizontal: 16, marginTop: 14, borderRadius: theme.radius.md, padding: 8, borderWidth: 1, borderColor: theme.colors.border },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, paddingHorizontal: 6, borderBottomWidth: 1, borderBottomColor: theme.colors.border },
  rank: { width: 22, alignItems: 'center' },
  rankText: { fontSize: 13, fontWeight: '800', color: theme.colors.textSub },
  appIcon: { width: 42, height: 42, borderRadius: 21, backgroundColor: theme.colors.primarySoft, alignItems: 'center', justifyContent: 'center', marginHorizontal: 8 },
  appEmoji: { fontSize: 22 },
  rowBody: { flex: 1, marginLeft: 4 },
  appName: { fontSize: theme.font.md, fontWeight: '700', color: theme.colors.text },
  appMeta: { fontSize: theme.font.xs, color: theme.colors.textSub, marginTop: 3 },
  appTime: { fontSize: theme.font.sm, fontWeight: '700', color: theme.colors.primary },
  updatedText: { fontSize: 10, color: theme.colors.textSub, textAlign: 'center', marginTop: 10, marginBottom: 4 },
  myCard: { backgroundColor: theme.colors.card, marginHorizontal: 16, marginTop: 18, borderRadius: theme.radius.md, padding: 16, borderWidth: 1, borderColor: theme.colors.border },
  myTitle: { fontSize: theme.font.md, fontWeight: '800', color: theme.colors.text, marginBottom: 12 },
  permissionRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  permissionText: { fontSize: theme.font.sm, color: theme.colors.text, flex: 1 },
  outlineBtn: { marginTop: 12, borderWidth: 1, borderColor: theme.colors.primary, borderRadius: 12, paddingVertical: 11, alignItems: 'center' },
  outlineBtnText: { color: theme.colors.primary, fontWeight: '700', fontSize: theme.font.sm },
  localHint: { fontSize: theme.font.xs, color: theme.colors.textSub, marginTop: 10 },
  primaryBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: theme.colors.primary, borderRadius: 12, paddingVertical: 13, marginTop: 14 },
  primaryBtnText: { color: '#fff', fontWeight: '700', fontSize: theme.font.sm },
  tipText: { fontSize: 10, color: theme.colors.textSub, lineHeight: 15, marginTop: 10 },
  iosNote: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, marginHorizontal: 18, marginTop: 18 },
  iosNoteText: { flex: 1, fontSize: theme.font.xs, color: theme.colors.textSub, lineHeight: 17 },
  footNote: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, marginHorizontal: 20, marginTop: 20 },
  footText: { flex: 1, fontSize: 11, color: theme.colors.textSub, lineHeight: 17 },
});
