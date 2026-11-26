import React from 'react';
import { StyleSheet, View, Text, FlatList } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '@/theme';
import { formatClock, formatDuration } from '@/lib/geo';
import type { StayRow } from '@/lib/types';

interface Props {
  stays: StayRow[];
}

function groupByDay(stays: StayRow[]): { day: string; items: StayRow[] }[] {
  const groups: { day: string; items: StayRow[] }[] = [];
  for (const stay of stays) {
    const d = new Date(stay.started_at);
    const day = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
    let group = groups.find((g) => g.day === day);
    if (!group) {
      group = { day, items: [] };
      groups.push(group);
    }
    group.items.push(stay);
  }
  return groups;
}

function dayLabel(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  const target = new Date(y, m - 1, d);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86400000);
  const same = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (same(target, today)) return '今天';
  if (same(target, yesterday)) return '昨天';
  return `${m}月${d}日`;
}

export function StayTimeline({ stays }: Props) {
  const groups = groupByDay(stays);

  if (stays.length === 0) {
    return (
      <View style={styles.empty}>
        <Text style={styles.emptyEmoji}>🕰️</Text>
        <Text style={styles.emptyText}>还没有停留记录</Text>
        <Text style={styles.emptySub}>在一个地方待满 5 分钟，就会自动记录在这里</Text>
      </View>
    );
  }

  return (
    <FlatList
      data={groups}
      keyExtractor={(g) => g.day}
      scrollEnabled={false}
      renderItem={({ item: group }) => (
        <View style={styles.group}>
          <Text style={styles.dayTitle}>{dayLabel(group.day)}</Text>
          {group.items.map((stay) => {
            const start = new Date(stay.started_at).getTime();
            const seconds = stay.is_current
              ? Math.max(stay.duration_seconds, Math.floor((Date.now() - start) / 1000))
              : stay.duration_seconds;
            return (
              <View style={styles.item} key={stay.id}>
                <View style={styles.dot} />
                <View style={styles.itemBody}>
                  <View style={styles.itemHead}>
                    <Text style={styles.place} numberOfLines={1}>
                      {stay.place_name ?? `${stay.latitude.toFixed(3)}, ${stay.longitude.toFixed(3)}`}
                    </Text>
                    <Text style={styles.duration}>{formatDuration(seconds)}</Text>
                  </View>
                  <Text style={styles.time}>
                    {formatClock(start)} {stay.ended_at ? `– ${formatClock(new Date(stay.ended_at).getTime())}` : '– 至今'}
                    {stay.is_current ? '  · 停留中' : ''}
                  </Text>
                </View>
              </View>
            );
          })}
        </View>
      )}
    />
  );
}

const styles = StyleSheet.create({
  empty: { alignItems: 'center', paddingVertical: 60 },
  emptyEmoji: { fontSize: 40, marginBottom: 10 },
  emptyText: { fontSize: theme.font.md, fontWeight: '700', color: theme.colors.text },
  emptySub: { fontSize: theme.font.sm, color: theme.colors.textSub, marginTop: 6 },
  group: { marginBottom: 20 },
  dayTitle: {
    fontSize: theme.font.sm,
    fontWeight: '700',
    color: theme.colors.primary,
    marginHorizontal: 16,
    marginBottom: 10,
  },
  item: { flexDirection: 'row', paddingHorizontal: 16, marginBottom: 14 },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: theme.colors.primary,
    marginTop: 5,
    marginRight: 12,
  },
  itemBody: { flex: 1, borderBottomWidth: 1, borderBottomColor: theme.colors.border, paddingBottom: 12 },
  itemHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  place: { fontSize: theme.font.md, fontWeight: '600', color: theme.colors.text, flex: 1, marginRight: 8 },
  duration: { fontSize: theme.font.sm, color: theme.colors.primary, fontWeight: '700' },
  time: { fontSize: theme.font.xs, color: theme.colors.textSub, marginTop: 5 },
});
