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
import { MomentsMap, type MomentPoint } from '@/components/MomentsMap';
import { getLocationTrail, ensureSignedIn } from '@/lib/supabase';
import { getPartnerId } from '@/lib/session';
import { isDemoMode } from '@/lib/demo';
import { reverseGeocode } from '@/lib/geo';
import { loadSettings } from '@/lib/settings';
import type { LocationRow } from '@/lib/types';

const RANGES = [
  { label: '近 1 天', hours: 24 },
  { label: '近 3 天', hours: 72 },
  { label: '近 7 天', hours: 168 },
];

/** 网格精度：约 0.0015 度 ≈ 150 米，双方落在同一格视为「都去过」 */
const GRID = 0.0015;

function gridKey(lat: number, lng: number): string {
  return `${Math.floor(lat / GRID)},${Math.floor(lng / GRID)}`;
}

export default function MomentsScreen() {
  const [hours, setHours] = useState(72);
  const [points, setPoints] = useState<MomentPoint[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let canceled = false;
    (async () => {
      setLoading(true);
      try {
        let raw: MomentPoint[] = [];
        if (isDemoMode()) {
          raw = [
            { latitude: 31.2304, longitude: 121.4737, label: '南京西路 · 一起逛过', myCount: 8, partnerCount: 6 },
            { latitude: 31.235, longitude: 121.48, label: '外滩 · 一起看过夜景', myCount: 3, partnerCount: 4 },
          ];
        } else {
          const [myId, partnerId] = await Promise.all([ensureSignedIn(), getPartnerId()]);
          if (!partnerId) {
            if (!canceled) setPoints([]);
            return;
          }
          const [mine, theirs] = await Promise.all([
            getLocationTrail(myId, hours),
            getLocationTrail(partnerId, hours),
          ]);
          raw = await buildMoments(mine, theirs);
        }
        if (!canceled) setPoints(raw);
      } finally {
        if (!canceled) setLoading(false);
      }
    })();
    return () => { canceled = true; };
  }, [hours]);

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.back}>
          <Ionicons name="chevron-back" size={24} color={theme.colors.text} />
        </TouchableOpacity>
        <View style={styles.headerText}>
          <Text style={styles.title}>共同足迹</Text>
          <Text style={styles.subtitle}>你们都去过的地方</Text>
        </View>
        <View style={styles.back} />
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
            <Text style={styles.emptyEmoji}>💞</Text>
            <Text style={styles.emptyText}>这段时间还没有共同足迹</Text>
            <Text style={styles.emptySub}>两个人都在同一地点出现过，才会记录在这里。用几天就慢慢攒起来了。</Text>
          </View>
        ) : (
          <>
            <MomentsMap points={points} />
            <Text style={styles.sectionTitle}>一起去过的地方（{points.length} 处）</Text>
            <View style={styles.list}>
              {points.map((p, i) => (
                <View style={styles.listRow} key={`${p.latitude}-${p.longitude}-${i}`}>
                  <View style={styles.listIcon}><Text style={styles.listEmoji}>💗</Text></View>
                  <View style={styles.listBody}>
                    <Text style={styles.listTitle}>{p.label}</Text>
                    <Text style={styles.listMeta}>
                      你到过 {p.myCount} 次 · TA 到过 {p.partnerCount} 次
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

/** 把双方轨迹按网格聚合，找出双方都出现过的格子 */
async function buildMoments(mine: LocationRow[], theirs: LocationRow[]): Promise<MomentPoint[]> {
  const myGrid = new Map<string, { lat: number; lng: number; count: number }>();
  const theirGrid = new Map<string, { lat: number; lng: number; count: number }>();

  for (const p of mine) {
    if (p.latitude == null || p.longitude == null) continue;
    const k = gridKey(p.latitude, p.longitude);
    const cur = myGrid.get(k) ?? { lat: 0, lng: 0, count: 0 };
    cur.lat += p.latitude; cur.lng += p.longitude; cur.count++;
    myGrid.set(k, cur);
  }
  for (const p of theirs) {
    if (p.latitude == null || p.longitude == null) continue;
    const k = gridKey(p.latitude, p.longitude);
    const cur = theirGrid.get(k) ?? { lat: 0, lng: 0, count: 0 };
    cur.lat += p.latitude; cur.lng += p.longitude; cur.count++;
    theirGrid.set(k, cur);
  }

  const settings = await loadSettings();
  const common: MomentPoint[] = [];
  for (const [k, m] of myGrid) {
    const t = theirGrid.get(k);
    if (!t) continue;
    const lat = m.lat / m.count;
    const lng = m.lng / m.count;
    const place = await reverseGeocode(lat, lng, settings.enableGeocode);
    common.push({
      latitude: lat,
      longitude: lng,
      label: place || `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
      myCount: m.count,
      partnerCount: t.count,
    });
  }
  // 到访次数多的排前面
  common.sort((a, b) => (b.myCount + b.partnerCount) - (a.myCount + a.partnerCount));
  return common.slice(0, 60);
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingTop: 10, paddingBottom: 14 },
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
  emptyEmoji: { fontSize: 42 },
  emptyText: { fontSize: theme.font.md, fontWeight: '700', color: theme.colors.text, marginTop: 14 },
  emptySub: { fontSize: theme.font.sm, color: theme.colors.textSub, marginTop: 8, textAlign: 'center', lineHeight: 20, paddingHorizontal: 36 },
  sectionTitle: { fontSize: theme.font.md, fontWeight: '700', color: theme.colors.text, marginHorizontal: 16, marginTop: 18, marginBottom: 8 },
  list: { marginHorizontal: 16 },
  listRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: theme.colors.card, borderRadius: 14, padding: 12, marginBottom: 8 },
  listIcon: { width: 36, height: 36, borderRadius: 18, backgroundColor: theme.colors.primaryLight, alignItems: 'center', justifyContent: 'center' },
  listEmoji: { fontSize: 18 },
  listBody: { flex: 1, marginLeft: 12 },
  listTitle: { fontSize: theme.font.sm, fontWeight: '600', color: theme.colors.text },
  listMeta: { fontSize: theme.font.xs, color: theme.colors.textSub, marginTop: 3 },
});
