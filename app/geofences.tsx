import React, { useEffect, useState } from 'react';
import {
  SafeAreaView,
  ScrollView,
  StyleSheet,
  View,
  Text,
  TouchableOpacity,
  TextInput,
  Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { theme } from '@/theme';
import { usePartner } from '@/hooks/usePartner';
import {
  loadGeofences, addGeofence, removeGeofence,
} from '@/lib/geofence';
import { refreshSystemGeofences } from '@/lib/location';
import type { Geofence } from '@/lib/types';
import { useAddress } from '@/hooks/useAddress';

const PRESETS = [
  { name: '家', emoji: '🏠' },
  { name: '公司', emoji: '🏢' },
  { name: '学校', emoji: '🏫' },
  { name: '常去的地方', emoji: '📍' },
];

function CurrentAddress({ snapshot }: { snapshot: any }) {
  const address = useAddress(snapshot?.latitude, snapshot?.longitude);
  return <Text style={styles.currentCoord}>{snapshot ? `📍 ${address}` : '—'}</Text>;
}

export default function GeofencesScreen() {
  const { snapshot } = usePartner();
  const [fences, setFences] = useState<Geofence[]>([]);
  const [customName, setCustomName] = useState('');

  useEffect(() => {
    loadGeofences().then(setFences).catch(() => {});
  }, []);

  const add = (name: string, emoji: string) => {
    if (!snapshot) {
      Alert.alert('还没有位置', '等收到 TA 的位置后再设置常用地点');
      return;
    }
    const fence: Geofence = {
      id: `geo-${Date.now()}`,
      name,
      emoji,
      latitude: snapshot.latitude,
      longitude: snapshot.longitude,
      radius: 300,
    };
    addGeofence(fence).then((list) => {
      setFences(list);
      void refreshSystemGeofences().catch(() => {});
    });
    Alert.alert('已添加', `把 TA 当前位置设为「${name}」，TA 到达或离开时会通知你。`);
  };

  const addCustom = () => {
    const name = customName.trim();
    if (!name) return;
    add(name, '📍');
    setCustomName('');
  };

  const remove = (fence: Geofence) => {
    Alert.alert('删除地点', `不再提醒 TA 到达/离开「${fence.name}」？`, [
      { text: '取消' },
      { text: '删除', style: 'destructive', onPress: () => removeGeofence(fence.id).then((list) => {
        setFences(list);
        void refreshSystemGeofences().catch(() => {});
      }) },
    ]);
  };

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.back}>
          <Ionicons name="chevron-back" size={24} color={theme.colors.text} />
        </TouchableOpacity>
        <View style={styles.headerText}>
          <Text style={styles.title}>到家 / 离开提醒</Text>
          <Text style={styles.subtitle}>TA 进出常用地点时通知你</Text>
        </View>
        <View style={styles.back} />
      </View>

      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.infoCard}>
          <Ionicons name="information-circle-outline" size={18} color={theme.colors.primary} />
          <Text style={styles.infoText}>
            先让 TA 到达某个地点（比如家），再在这里一键把这个位置存为「家」。之后 TA 每次到家或离开，你都会收到通知。
          </Text>
        </View>

        <Text style={styles.section}>TA 现在的位置</Text>
        <View style={styles.currentCard}>
          <Text style={styles.currentEmoji}>📍</Text>
          <View style={styles.currentBody}>
            <Text style={styles.currentTitle}>{snapshot?.placeName ?? '位置更新中…'}</Text>
            <CurrentAddress snapshot={snapshot} />
          </View>
        </View>

        <Text style={styles.section}>把当前位置设为</Text>
        <View style={styles.presetRow}>
          {PRESETS.map((p) => (
            <TouchableOpacity key={p.name} style={styles.presetBtn} onPress={() => add(p.name, p.emoji)}>
              <Text style={styles.presetEmoji}>{p.emoji}</Text>
              <Text style={styles.presetLabel}>{p.name}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <View style={styles.customRow}>
          <TextInput
            style={styles.customInput}
            value={customName}
            onChangeText={setCustomName}
            placeholder="自定义地点名称"
            placeholderTextColor={theme.colors.textSub}
          />
          <TouchableOpacity style={styles.customBtn} onPress={addCustom}>
            <Text style={styles.customBtnText}>添加</Text>
          </TouchableOpacity>
        </View>

        <Text style={styles.section}>已设置的地点（{fences.length}）</Text>
        {fences.length === 0 ? (
          <View style={styles.emptyList}>
            <Text style={styles.emptyText}>还没有设置常用地点</Text>
          </View>
        ) : (
          fences.map((f) => (
            <View style={styles.fenceRow} key={f.id}>
              <Text style={styles.fenceEmoji}>{f.emoji}</Text>
              <View style={styles.fenceBody}>
                <Text style={styles.fenceName}>{f.name}</Text>
                <Text style={styles.fenceCoord}>
                  {f.latitude.toFixed(4)}, {f.longitude.toFixed(4)} · 半径 {f.radius} 米
                </Text>
              </View>
              <TouchableOpacity onPress={() => remove(f)}>
                <Ionicons name="trash-outline" size={20} color={theme.colors.red} />
              </TouchableOpacity>
            </View>
          ))
        )}
        <Text style={styles.hint}>提醒总开关在「设置 → 到家/离开提醒」中控制。</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingTop: 10, paddingBottom: 14 },
  back: { width: 44, alignItems: 'center' },
  headerText: { flex: 1, alignItems: 'center' },
  title: { fontSize: theme.font.lg, fontWeight: '700', color: theme.colors.text },
  subtitle: { fontSize: theme.font.xs, color: theme.colors.textSub, marginTop: 2 },
  scroll: { paddingBottom: 30 },
  infoCard: {
    flexDirection: 'row', alignItems: 'flex-start',
    backgroundColor: theme.colors.primarySoft, borderRadius: 14,
    padding: 12, marginHorizontal: 16, marginTop: 6, gap: 8,
  },
  infoText: { flex: 1, fontSize: theme.font.xs, color: theme.colors.text, lineHeight: 18 },
  section: { fontSize: theme.font.sm, fontWeight: '700', color: theme.colors.primary, marginHorizontal: 18, marginTop: 20, marginBottom: 8 },
  currentCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: theme.colors.card, borderRadius: 14, padding: 14, marginHorizontal: 16 },
  currentEmoji: { fontSize: 26 },
  currentBody: { flex: 1, marginLeft: 12 },
  currentTitle: { fontSize: theme.font.sm, fontWeight: '600', color: theme.colors.text },
  currentCoord: { fontSize: theme.font.xs, color: theme.colors.textSub, marginTop: 3 },
  presetRow: { flexDirection: 'row', marginHorizontal: 16, gap: 8 },
  presetBtn: { flex: 1, alignItems: 'center', backgroundColor: theme.colors.card, borderRadius: 14, paddingVertical: 14, borderWidth: 1, borderColor: theme.colors.border },
  presetEmoji: { fontSize: 24 },
  presetLabel: { fontSize: theme.font.xs, color: theme.colors.text, marginTop: 6 },
  customRow: { flexDirection: 'row', marginHorizontal: 16, marginTop: 12, gap: 8 },
  customInput: { flex: 1, borderWidth: 1, borderColor: theme.colors.border, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, color: theme.colors.text, backgroundColor: theme.colors.card },
  customBtn: { backgroundColor: theme.colors.primary, borderRadius: 12, paddingHorizontal: 20, justifyContent: 'center' },
  customBtnText: { color: '#fff', fontWeight: '600' },
  emptyList: { alignItems: 'center', paddingVertical: 24, marginHorizontal: 16 },
  emptyText: { fontSize: theme.font.sm, color: theme.colors.textSub },
  fenceRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: theme.colors.card, borderRadius: 14, padding: 12, marginHorizontal: 16, marginBottom: 8 },
  fenceEmoji: { fontSize: 24 },
  fenceBody: { flex: 1, marginLeft: 12 },
  fenceName: { fontSize: theme.font.sm, fontWeight: '600', color: theme.colors.text },
  fenceCoord: { fontSize: theme.font.xs, color: theme.colors.textSub, marginTop: 3 },
  hint: { fontSize: 11, color: theme.colors.textSub, textAlign: 'center', marginTop: 20, paddingHorizontal: 20 },
});
