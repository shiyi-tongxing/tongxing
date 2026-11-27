import React from 'react';
import { StyleSheet, View, Text } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '@/theme';
import { formatClock, formatDistance, formatDuration } from '@/lib/geo';
import { networkLabel, MOOD_META } from '@/lib/types';
import { useAddress } from '@/hooks/useAddress';
import type { PartnerSnapshot } from '@/lib/types';

interface Props {
  snapshot: PartnerSnapshot | null;
  onRefresh?: () => void;
}

export function StatusCard({ snapshot, onRefresh }: Props) {
  // 需求1/6：把对方坐标解析成真实中文地址（省市区+街道），不再显示裸经纬度
  const address = useAddress(snapshot?.latitude, snapshot?.longitude);

  if (!snapshot) {
    return (
      <View style={[styles.card, styles.empty]}>
        <Text style={styles.emptyEmoji}>📍</Text>
        <Text style={styles.emptyTitle}>还没有伴侣的位置</Text>
        <Text style={styles.emptySub}>绑定伴侣并开启位置共享后，这里会实时显示 TA 的位置和停留时间</Text>
      </View>
    );
  }

  const place = snapshot.placeName ?? '位置更新中…';
  const stayText = snapshot.staySeconds >= 60 ? formatDuration(snapshot.staySeconds) : '刚到达';

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View style={styles.avatar}>
          <Text style={styles.avatarEmoji}>{snapshot.avatarEmoji}</Text>
        </View>
        <View style={styles.headerText}>
          <View style={styles.nameRow}>
            <Text style={styles.name}>{snapshot.name}</Text>
            <View style={[styles.statusDot, { backgroundColor: snapshot.isLive ? theme.colors.green : theme.colors.textSub }]} />
            <Text style={styles.statusText}>{snapshot.isLive ? '在线' : '位置可能已过期'}</Text>
          </View>
          <Text style={styles.subText} numberOfLines={1}>📍 {place}</Text>
        </View>
      </View>

      <View style={styles.divider} />

      <View style={styles.stats}>
        <View style={styles.stat}>
          <Ionicons name="time-outline" size={18} color={theme.colors.primary} />
          <Text style={styles.statLabel}>已停留</Text>
          <Text style={styles.statValue}>{stayText}</Text>
        </View>
        <View style={styles.stat}>
          <Ionicons name="locate-outline" size={18} color={theme.colors.blue} />
          <Text style={styles.statLabel}>相距</Text>
          <Text style={styles.statValue}>{formatDistance(snapshot.distanceMeters)}</Text>
        </View>
        <View style={styles.stat}>
          <Ionicons name="battery-full-outline" size={18} color={theme.colors.green} />
          <Text style={styles.statLabel}>TA 的电量</Text>
          <Text style={styles.statValue}>{snapshot.batteryLevel != null ? `${snapshot.batteryLevel}%` : '—'}</Text>
        </View>
      </View>

      {snapshot.mood && snapshot.mood !== 'none' && (
        <View style={styles.moodRow}>
          <Text style={styles.moodEmoji}>{MOOD_META[snapshot.mood].emoji}</Text>
          <Text style={styles.moodText}>TA 想告诉你：{MOOD_META[snapshot.mood].label}</Text>
        </View>
      )}

      <View style={styles.networkRow}>
        <Ionicons
          name={snapshot.network === 'wifi' ? 'wifi-outline' : 'cellular-outline'}
          size={14}
          color={theme.colors.textSub}
        />
        <Text style={styles.networkText}>TA 的网络：{networkLabel(snapshot.network)}</Text>
      </View>

      <View style={styles.footer}>
        <Text style={styles.footerText} numberOfLines={2}>
          更新于 {formatClock(snapshot.updatedAt)} · 📍 {address}
        </Text>
        {onRefresh && (
          <Text style={styles.refresh} onPress={onRefresh}>刷新</Text>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: theme.colors.card,
    borderRadius: theme.radius.lg,
    padding: 18,
    marginHorizontal: 16,
    marginTop: 14,
    shadowColor: theme.colors.shadow,
    shadowOpacity: 1,
    shadowRadius: 14,
    elevation: 4,
  },
  empty: { alignItems: 'center', paddingVertical: 34 },
  emptyEmoji: { fontSize: 38, marginBottom: 10 },
  emptyTitle: { fontSize: theme.font.md, fontWeight: '700', color: theme.colors.text },
  emptySub: {
    fontSize: theme.font.sm,
    color: theme.colors.textSub,
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 20,
    maxWidth: 280,
  },
  header: { flexDirection: 'row', alignItems: 'center' },
  avatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: theme.colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  avatarEmoji: { fontSize: 26 },
  headerText: { flex: 1 },
  nameRow: { flexDirection: 'row', alignItems: 'center' },
  name: { fontSize: theme.font.lg, fontWeight: '700', color: theme.colors.text },
  statusDot: { width: 7, height: 7, borderRadius: 4, marginLeft: 10, marginRight: 4 },
  statusText: { fontSize: theme.font.xs, color: theme.colors.textSub },
  subText: { fontSize: theme.font.sm, color: theme.colors.textSub, marginTop: 4 },
  divider: { height: 1, backgroundColor: theme.colors.border, marginVertical: 14 },
  stats: { flexDirection: 'row', justifyContent: 'space-between' },
  stat: { flex: 1, alignItems: 'center' },
  statLabel: { fontSize: theme.font.xs, color: theme.colors.textSub, marginTop: 4 },
  statValue: { fontSize: theme.font.md, fontWeight: '700', color: theme.colors.text, marginTop: 2 },
  moodRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.colors.primarySoft,
    borderRadius: 12,
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginTop: 12,
    gap: 6,
  },
  moodEmoji: { fontSize: 18 },
  moodText: { fontSize: theme.font.sm, color: theme.colors.primary, fontWeight: '600' },
  networkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 12,
    gap: 5,
  },
  networkText: { fontSize: theme.font.xs, color: theme.colors.textSub },
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  footerText: { fontSize: 11, color: theme.colors.textSub },
  refresh: { fontSize: theme.font.sm, color: theme.colors.primary, fontWeight: '600' },
});
