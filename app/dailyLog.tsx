import React, { useEffect, useState } from 'react';
import {
  SafeAreaView, ScrollView, StyleSheet, View, Text, TouchableOpacity,
  TextInput, Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { theme } from '@/theme';
import {
  loadDailyLog, getEntry, updateDay, updateCycle, syncDailyLogFromCloud, subscribeDailyLog,
  todayStr, FLOW_OPTIONS, SYMPTOMS, MOODS,
  type DailyLogData, type DayEntry, type Flow,
} from '@/lib/dailyLog';

export default function DailyLogScreen() {
  const [data, setData] = useState<DailyLogData>({ days: {}, settings: { cycleDays: 28, periodDays: 7 } });
  const [date, setDate] = useState(todayStr());
  const [noteDraft, setNoteDraft] = useState('');
  const [cycleDraft, setCycleDraft] = useState({ cycleDays: '28', periodDays: '7' });
  const [showCycle, setShowCycle] = useState(false);

  useEffect(() => {
    let alive = true;
    loadDailyLog().then((d) => { if (alive) { setData(d); setNoteDraft(getEntry(d, date).note); } }).catch(() => {});
    void syncDailyLogFromCloud().then((d) => {
      if (!d || !alive) return;
      setData(d); setNoteDraft(getEntry(d, date).note);
      setCycleDraft({ cycleDays: String(d.settings.cycleDays), periodDays: String(d.settings.periodDays) });
    }).catch(() => {});
    const unsub = subscribeDailyLog((d) => {
      if (!alive) return;
      setData(d); setNoteDraft(getEntry(d, date).note);
    });
    return () => { alive = false; try { unsub(); } catch {} };
  }, [date]);

  const entry = getEntry(data, date);

  const apply = async (patch: Partial<DayEntry>) => {
    try {
      const next = await updateDay(data, date, patch);
      setData(next);
    } catch {}
  };

  const togglePick = (field: 'symptoms' | 'moods', value: string) => {
    const cur = entry[field];
    const next = cur.includes(value) ? cur.filter((x) => x !== value) : [...cur, value];
    void apply({ [field]: next });
  };

  const commitCycle = async () => {
    const c = Number(cycleDraft.cycleDays);
    const p = Number(cycleDraft.periodDays);
    if (!Number.isFinite(c) || c < 15 || c > 60 || !Number.isFinite(p) || p < 1 || p > 15) {
      Alert.alert('数值不对', '周期天数填 15-60，经期天数填 1-15');
      return;
    }
    try {
      const next = await updateCycle(data, { cycleDays: c, periodDays: p });
      setData(next); setShowCycle(false);
    } catch {}
  };

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()} style={styles.back}>
            <Ionicons name="chevron-back" size={24} color={theme.colors.text} />
          </TouchableOpacity>
          <Text style={styles.title}>今日记录</Text>
          <TouchableOpacity onPress={() => setShowCycle(true)} style={styles.back}>
            <Ionicons name="settings-outline" size={22} color={theme.colors.primary} />
          </TouchableOpacity>
        </View>

        <View style={styles.dateCard}>
          <Text style={styles.dateEmoji}>🌸</Text>
          <View style={styles.dateBody}>
            <Text style={styles.dateTitle}>{date === todayStr() ? '今天' : date}</Text>
            <Text style={styles.dateSub}>两个人共享的记录，一方填写另一方可见</Text>
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>经期量</Text>
          <View style={styles.chipRow}>
            {FLOW_OPTIONS.map((f: Flow) => (
              <TouchableOpacity
                key={f}
                style={[styles.chip, entry.flow === f && styles.chipActive]}
                onPress={() => void apply({ flow: entry.flow === f ? '' : f })}
              >
                <Text style={[styles.chipText, entry.flow === f && styles.chipTextActive]}>{f}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>身体症状</Text>
          <View style={styles.chipRow}>
            {SYMPTOMS.map((s) => (
              <TouchableOpacity
                key={s}
                style={[styles.chip, entry.symptoms.includes(s) && styles.chipActive]}
                onPress={() => togglePick('symptoms', s)}
              >
                <Text style={[styles.chipText, entry.symptoms.includes(s) && styles.chipTextActive]}>{s}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>心情</Text>
          <View style={styles.moodRow}>
            {MOODS.map((m) => (
              <TouchableOpacity
                key={m.label}
                style={[styles.moodItem, entry.moods.includes(m.label) && styles.moodItemActive]}
                onPress={() => togglePick('moods', m.label)}
              >
                <Text style={styles.moodEmoji}>{m.emoji}</Text>
                <Text style={styles.moodLabel}>{m.label}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>备注</Text>
          <TextInput
            style={styles.noteInput}
            value={noteDraft}
            onChangeText={setNoteDraft}
            onBlur={() => { if (noteDraft !== entry.note) void apply({ note: noteDraft }); }}
            placeholder="今天想记点什么…"
            placeholderTextColor={theme.colors.textSub}
            multiline
          />
        </View>

        <View style={styles.footNote}>
          <Ionicons name="information-circle-outline" size={15} color={theme.colors.textSub} />
          <Text style={styles.footText}>周期设置：平均 {data.settings.cycleDays} 天一周期，经期约 {data.settings.periodDays} 天。数据两人共享，需双方已配对并联网；无网络时先用本机缓存。</Text>
        </View>
      </ScrollView>

      {showCycle && (
        <View style={styles.modalMask}>
          <View style={styles.modal}>
            <Text style={styles.modalTitle}>周期设置</Text>
            <Text style={styles.fieldLabel}>平均周期天数</Text>
            <TextInput style={styles.input} value={cycleDraft.cycleDays}
              onChangeText={(t) => setCycleDraft({ ...cycleDraft, cycleDays: t })}
              keyboardType="number-pad" placeholderTextColor={theme.colors.textSub} />
            <Text style={styles.fieldLabel}>经期天数</Text>
            <TextInput style={styles.input} value={cycleDraft.periodDays}
              onChangeText={(t) => setCycleDraft({ ...cycleDraft, periodDays: t })}
              keyboardType="number-pad" placeholderTextColor={theme.colors.textSub} />
            <View style={styles.modalBtns}>
              <TouchableOpacity style={styles.modalCancel} onPress={() => setShowCycle(false)}>
                <Text style={styles.modalCancelText}>取消</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.modalSave} onPress={commitCycle}>
                <Text style={styles.modalSaveText}>保存</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.bg },
  scroll: { paddingBottom: 40 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingTop: 10, paddingBottom: 12 },
  back: { width: 44, alignItems: 'center' },
  title: { fontSize: theme.font.lg, fontWeight: '700', color: theme.colors.text },
  dateCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: theme.colors.primary, marginHorizontal: 16, marginTop: 8, borderRadius: theme.radius.lg, padding: 20 },
  dateEmoji: { fontSize: 34, marginRight: 14 },
  dateBody: { flex: 1 },
  dateTitle: { fontSize: theme.font.xl, fontWeight: '800', color: '#fff' },
  dateSub: { fontSize: theme.font.xs, color: 'rgba(255,255,255,0.9)', marginTop: 4 },
  card: { backgroundColor: theme.colors.card, marginHorizontal: 16, marginTop: 14, borderRadius: theme.radius.md, padding: 16, borderWidth: 1, borderColor: theme.colors.border },
  sectionTitle: { fontSize: theme.font.md, fontWeight: '700', color: theme.colors.text, marginBottom: 12 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  chip: { backgroundColor: theme.colors.bg, borderRadius: 18, paddingHorizontal: 18, paddingVertical: 9, borderWidth: 1, borderColor: theme.colors.border },
  chipActive: { backgroundColor: theme.colors.primary, borderColor: theme.colors.primary },
  chipText: { fontSize: theme.font.sm, color: theme.colors.text },
  chipTextActive: { color: '#fff', fontWeight: '700' },
  moodRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  moodItem: { width: '28%', backgroundColor: theme.colors.bg, borderRadius: 14, paddingVertical: 12, alignItems: 'center', borderWidth: 2, borderColor: 'transparent' },
  moodItemActive: { borderColor: theme.colors.primary, backgroundColor: theme.colors.primarySoft },
  moodEmoji: { fontSize: 28 },
  moodLabel: { fontSize: theme.font.xs, color: theme.colors.textSub, marginTop: 4 },
  noteInput: { backgroundColor: theme.colors.bg, borderRadius: 12, padding: 12, fontSize: theme.font.md, color: theme.colors.text, minHeight: 80, textAlignVertical: 'top', borderWidth: 1, borderColor: theme.colors.border },
  footNote: { flexDirection: 'row', alignItems: 'flex-start', marginHorizontal: 20, marginTop: 24, gap: 6 },
  footText: { flex: 1, fontSize: 11, color: theme.colors.textSub, lineHeight: 17 },
  modalMask: { position: 'absolute', inset: 0, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', alignItems: 'center', padding: 20 },
  modal: { width: '100%', backgroundColor: theme.colors.card, borderRadius: theme.radius.lg, padding: 20 },
  modalTitle: { fontSize: theme.font.lg, fontWeight: '800', color: theme.colors.text, marginBottom: 12 },
  fieldLabel: { fontSize: theme.font.xs, color: theme.colors.textSub, marginBottom: 6, marginTop: 10 },
  input: { backgroundColor: theme.colors.bg, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 12, fontSize: theme.font.md, color: theme.colors.text, borderWidth: 1, borderColor: theme.colors.border },
  modalBtns: { flexDirection: 'row', gap: 10, marginTop: 20 },
  modalCancel: { flex: 1, backgroundColor: theme.colors.bg, borderRadius: 12, paddingVertical: 13, alignItems: 'center' },
  modalCancelText: { color: theme.colors.textSub, fontWeight: '700' },
  modalSave: { flex: 1, backgroundColor: theme.colors.primary, borderRadius: 12, paddingVertical: 13, alignItems: 'center' },
  modalSaveText: { color: '#fff', fontWeight: '700' },
});
