import React, { useEffect, useState } from 'react';
import {
  SafeAreaView,
  ScrollView,
  StyleSheet,
  View,
  Text,
  TouchableOpacity,
  ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { theme } from '@/theme';
import { usePartner } from '@/hooks/usePartner';
import { TrailMap } from '@/components/TrailMap';
import { getLocationTrail } from '@/lib/supabase';
import { getPartnerId } from '@/lib/session';
import { isDemoMode, makeDemoStays } from '@/lib/demo';
import { encodeNetworkSpeed, decodeNetworkSpeed, networkLabel } from '@/lib/types';
import { useAddress } from '@/hooks/useAddress';
import type { LocationRow, StayRow } from '@/lib/types';

const RANGES = [
  { label: '近 1 小时', hours: 1 },
  { label: '近 6 小时', hours: 6 },
  { label: '近 24 小时', hours: 24 },
];

/** 需求9：轨迹途经点显示中文地址（而非经纬度） */
function TrailCoordRow({ latitude, longitude }: { latitude: number; longitude: number }) {
  const address = useAddress(latitude, longitude);
  return (
    <Text style={styles.timelineCoord} numberOfLines={1}>📍 {address}</Text>
  );
}

export default function TrailScreen() {
  const { partner, refresh } = usePartner();
  const [hours, setHours] = useState(6);
  const [points, setPoints] = useState<LocationRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let canceled = false;
    (async () => {
      setLoading(true);
      try {
        if (isDemoMode()) {
          const demoStays: StayRow[] = makeDemoStays();
          const now = Date.now();
          const demoPoints: LocationRow[] = demoStays.map((s, i) => ({
            id: i,
            user_id: 'demo',
            latitude: s.latitude,
            longitude: s.longitude,
            accuracy: 10,
            altitude: null,
            speed: encodeNetworkSpeed('wifi'),
            battery_level: 78,
            recorded_at: new Date(now - i * 3600_000).toISOString(),
          }));
          if (!canceled) setPoints(demoPoints);
        } else {
          const pid = await getPartnerId();
          if (pid && !canceled) setPoints(await getLocationTrail(pid, hours));
        }
      } finally {
        if (!canceled) setLoading(false);
      }
    })();
    return () => { canceled = true; };
  }, [hours]);

  // 列表按时间倒序，抽稀到最多 40 条，避免过长
  const list = [...points].reverse().filter((_, i) => points.length <= 40 || i % Math.ceil(points.length / 40) === 0);

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.back}>
          <Ionicons name="chevron-back" size={24} color={theme.colors.text} />
        </TouchableOpacity>
        <View style={styles.headerText}>
          <Text style={styles.title}>移动轨迹</Text>
          <Text style={styles.subtitle}>{partner?.display_name ?? 'TA'} 走过的路线</Text>
        </View>
        <TouchableOpacity onPress={refresh} style={styles.back}>
          <Ionicons name="refresh-outline" size={20} color={theme.colors.primary} />
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.rangeRow}>
          {RANGES.map((r) => (
            <TouchableOpacity
              key={r.hours}
              style={[styles.rangeBtn, hours === r.hours && styles.rangeBtnActive]}
              onPress={() => setHours(r.hours)}
            >
              <Text style={[styles.rangeText, hours === r.hours && styles.rangeTextActive]}>{r.label}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {loading ? (
          <View style={styles.loading}><ActivityIndicator color={theme.colors.primary} /></View>
        ) : points.length === 0 ? (
          <View style={styles.empty}>
            <Text style={styles.emptyEmoji}>🗺️</Text>
            <Text style={styles.emptyText}>这段时间还没有位置记录</Text>
          </View>
        ) : (
          <>
            <TrailMap points={points} />
            <Text style={styles.sectionTitle}>途经点（{points.length} 个）</Text>
            <View style={styles.timeline}>
              {list.map((p, i) => (
                <View style={styles.timelineRow} key={`${p.id}-${i}`}>
                  <View style={styles.timelineDot} />
                  <View style={styles.timelineBody}>
                    <Text style={styles.timelineTime}>
                      {new Date(p.recorded_at).toLocaleString('zh-CN', {
                        month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
                      })}
                      {i === 0 ? '  · 最新' : ''}
                    </Text>
                    <TrailCoordRow latitude={p.latitude} longitude={p.longitude} />
                    <Text style={styles.timelineMeta}>
                      {p.battery_level != null ? `电量 ${p.battery_level}%` : ''}
                      {p.battery_level != null && decodeNetworkSpeed(p.speed) ? ' · ' : ''}
                      {networkLabel(decodeNetworkSpeed(p.speed)) !== '—' ? networkLabel(decodeNetworkSpeed(p.speed)) : ''}
                    </Text>
                  </View>
                </View>
              ))}
            </View>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.bg },
  header: {
    flexDirection: 'row', alignItems: 'center',
    paddingHorizontal: 12, paddingTop: 10, paddingBottom: 14,
  },
  back: { width: 44, alignItems: 'center' },
  headerText: { flex: 1, alignItems: 'center' },
  title: { fontSize: theme.font.lg, fontWeight: '700', color: theme.colors.text },
  subtitle: { fontSize: theme.font.xs, color: theme.colors.textSub, marginTop: 2 },
  scroll: { paddingBottom: 30 },
  rangeRow: { flexDirection: 'row', marginHorizontal: 16, marginBottom: 14, gap: 8 },
  rangeBtn: {
    flex: 1, paddingVertical: 9, borderRadius: 18,
    backgroundColor: theme.colors.card, alignItems: 'center',
    borderWidth: 1, borderColor: theme.colors.border,
  },
  rangeBtnActive: { backgroundColor: theme.colors.primary, borderColor: theme.colors.primary },
  rangeText: { fontSize: theme.font.xs, color: theme.colors.text },
  rangeTextActive: { color: '#fff', fontWeight: '700' },
  loading: { paddingVertical: 60, alignItems: 'center' },
  empty: { alignItems: 'center', paddingVertical: 70 },
  emptyEmoji: { fontSize: 40 },
  emptyText: { fontSize: theme.font.sm, color: theme.colors.textSub, marginTop: 12 },
  sectionTitle: {
    fontSize: theme.font.md, fontWeight: '700', color: theme.colors.text,
    marginHorizontal: 16, marginTop: 18, marginBottom: 6,
  },
  timeline: { marginHorizontal: 16, marginTop: 4 },
  timelineRow: { flexDirection: 'row', minHeight: 56 },
  timelineDot: {
    width: 10, height: 10, borderRadius: 5, marginTop: 5,
    backgroundColor: theme.colors.primary, marginRight: 12,
  },
  timelineBody: { flex: 1, borderBottomWidth: 1, borderBottomColor: theme.colors.border, paddingBottom: 10 },
  timelineTime: { fontSize: theme.font.sm, fontWeight: '600', color: theme.colors.text },
  timelineCoord: { fontSize: theme.font.xs, color: theme.colors.textSub, marginTop: 3 },
  timelineMeta: { fontSize: theme.font.xs, color: theme.colors.blue, marginTop: 3 },
});
