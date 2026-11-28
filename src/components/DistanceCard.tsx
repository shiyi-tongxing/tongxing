import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, View, Text, TouchableOpacity, ActivityIndicator } from 'react-native';
import * as Location from 'expo-location';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '@/theme';
import { formatDistance } from '@/lib/geo';
import { resolveDrivingDistance, openNavigation, outOfChina, type RouteResult } from '@/lib/route';
import type { PartnerSnapshot } from '@/lib/types';

interface Props {
  snapshot: PartnerSnapshot | null;
}

export function DistanceCard({ snapshot }: Props) {
  const [route, setRoute] = useState<RouteResult | null>(null);
  const [loading, setLoading] = useState(false);
  const cacheKeyRef = useRef('');

  const toLat = snapshot?.latitude;
  const toLon = snapshot?.longitude;
  const straight = snapshot?.distanceMeters ?? null;

  useEffect(() => {
    let canceled = false;
    if (toLat == null || toLon == null) return;

    const key = `${toLat.toFixed(4)},${toLon.toFixed(4)}`;
    if (key === cacheKeyRef.current && route) return;

    (async () => {
      setLoading(true);
      try {
        let myLoc: Location.LocationObject | null = null;
        try {
          myLoc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Highest });
        } catch {}
        // 没有实时定位权限时，退回到快照里的直线距离做估算
        const fromLat = myLoc?.coords.latitude ?? 0;
        const fromLon = myLoc?.coords.longitude ?? 0;
        let result: RouteResult | null = null;
        if (fromLat && fromLon) {
          result = await resolveDrivingDistance(fromLat, fromLon, toLat, toLon);
        } else if (straight != null) {
          result = {
            distanceMeters: Math.round(straight * 1.35),
            durationSeconds: null,
            source: 'estimate',
          };
        }
        if (!canceled && result) {
          cacheKeyRef.current = key;
          setRoute(result);
        }
      } finally {
        if (!canceled) setLoading(false);
      }
    })();
    return () => { canceled = true; };
  }, [toLat, toLon]);

  const handleNavigate = () => {
    if (toLat == null || toLon == null) return;
    void openNavigation(toLat, toLon, snapshot?.name ?? 'TA 的位置');
  };

  // 海外用 Google Maps，国内用高德；对方坐标无效时按国内默认
  const isAbroad = toLat != null && toLon != null && outOfChina(toLat, toLon);
  const mapBrand = isAbroad ? 'Google Maps' : '高德地图';

  const driveText = route ? formatDistance(route.distanceMeters) : '计算中…';
  const durationText =
    route?.durationSeconds != null && route.durationSeconds > 0
      ? route.durationSeconds >= 3600
        ? `约 ${(route.durationSeconds / 3600).toFixed(1)} 小时`
        : `约 ${Math.max(1, Math.round(route.durationSeconds / 60))} 分钟`
      : null;

  return (
    <View style={styles.card}>
      <View style={styles.titleRow}>
        <Ionicons name="navigate-outline" size={17} color={theme.colors.primary} />
        <Text style={styles.title}>你们之间的距离</Text>
      </View>

      <View style={styles.stats}>
        <View style={styles.stat}>
          <Ionicons name="git-commit-outline" size={16} color={theme.colors.blue} />
          <Text style={styles.statLabel}>直线距离</Text>
          <Text style={styles.statValue}>{formatDistance(straight)}</Text>
        </View>
        <View style={styles.divider} />
        <View style={styles.stat}>
          {loading ? (
            <ActivityIndicator size="small" color={theme.colors.primary} />
          ) : (
            <Ionicons name="car-sport-outline" size={16} color={theme.colors.primary} />
          )}
          <Text style={styles.statLabel}>驾车路线</Text>
          <Text style={styles.statValue}>{driveText}</Text>
        </View>
      </View>

      {route?.source === 'estimate' && (
        <Text style={styles.note}>驾车距离为按直线距离的估算值，点下方按钮用{mapBrand}查看准确路线</Text>
      )}
      {durationText && (
        <Text style={styles.note}>预计车程 {durationText}（仅供参考）</Text>
      )}

      <TouchableOpacity style={styles.navBtn} onPress={handleNavigate} activeOpacity={0.85}>
        <Ionicons name="navigate" size={17} color="#fff" />
        <Text style={styles.navBtnText}>用{mapBrand}导航过去</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: theme.colors.card,
    borderRadius: theme.radius.lg,
    padding: 16,
    marginHorizontal: 16,
    marginTop: 14,
    shadowColor: theme.colors.shadow,
    shadowOpacity: 1,
    shadowRadius: 12,
    elevation: 3,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 14 },
  title: { fontSize: theme.font.md, fontWeight: '700', color: theme.colors.text, marginLeft: 7 },
  stats: { flexDirection: 'row', alignItems: 'center' },
  stat: { flex: 1, alignItems: 'center' },
  divider: { width: 1, height: 44, backgroundColor: theme.colors.border },
  statLabel: { fontSize: theme.font.xs, color: theme.colors.textSub, marginTop: 6 },
  statValue: { fontSize: theme.font.lg, fontWeight: '800', color: theme.colors.text, marginTop: 2 },
  note: { fontSize: 11, color: theme.colors.textSub, textAlign: 'center', marginTop: 12, lineHeight: 16 },
  navBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    backgroundColor: theme.colors.primary, borderRadius: 24,
    paddingVertical: 12, marginTop: 14, gap: 7,
  },
  navBtnText: { color: '#fff', fontWeight: '700', fontSize: theme.font.sm },
});
