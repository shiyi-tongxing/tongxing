import React, { useEffect, useRef, useState } from 'react';
import {
  SafeAreaView, ScrollView, StyleSheet, View, Text, TouchableOpacity,
  TextInput, Alert, Modal,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { theme } from '@/theme';
import {
  loadDailyLog, getEntry, updateDay, updateCycle, syncDailyLogFromCloud, subscribeDailyLog,
  todayStr, getDayStatus, buildMonthGrid, cycleInsight,
  FLOW_OPTIONS, COLORS, PAINS, INTIMACY, SYMPTOMS, MOODS,
  type DailyLogData, type DayEntry, type Flow,
} from '@/lib/dailyLog';

const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
const STATUS_COLOR = {
  period: '#FF5C8A',
  predicted: '#FFC2D4',
  ovulation: '#E1BEE7',
  ovulationDay: '#9575CD',
  none: 'transparent',
} as const;

/** 一行记录项：点标题展开选项 */
function RecordRow({ icon, label, value, options, onSelect }: {
  icon: string; label: string; value: string; options: string[]; onSelect: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <View style={styles.recordRow}>
      <TouchableOpacity style={styles.recordRowHead} onPress={() => setOpen(!open)} activeOpacity={0.7}>
        <Text style={styles.recordIcon}>{icon}</Text>
        <Text style={styles.recordLabel}>{label}</Text>
        {value ? <Text style={styles.recordValue}>{value}</Text> : null}
        <Ionicons name={open ? 'remove-circle-outline' : 'add-circle-outline'} size={22} color={theme.colors.primary} />
      </TouchableOpacity>
      {open && (
        <View style={styles.optionRow}>
          {options.map((op) => (
            <TouchableOpacity
              key={op}
              style={[styles.optionChip, value === op && styles.optionChipActive]}
              onPress={() => { onSelect(value === op ? '' : op); setOpen(false); }}
            >
              <Text style={[styles.optionText, value === op && styles.optionTextActive]}>{op}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}
    </View>
  );
}

export default function DailyLogScreen() {
  const [data, setData] = useState<DailyLogData>({ days: {}, settings: { cycleDays: 28, periodDays: 7 } });
  const today = todayStr();
  const [selected, setSelected] = useState(today);
  const [viewYear, setViewYear] = useState(Number(today.slice(0, 4)));
  const [viewMonth, setViewMonth] = useState(Number(today.slice(5, 7)) - 1);
  const [noteDraft, setNoteDraft] = useState('');
  const [showCycle, setShowCycle] = useState(false);
  const [cycleDraft, setCycleDraft] = useState({ cycleDays: '28', periodDays: '7' });

  // v75 核心修复：加载/订阅只在挂载时执行一次。
  // 旧代码依赖 [selected]，每次切换日期都 force 从云端覆盖本地 → 刚填的内容被冲掉。
  useEffect(() => {
    let alive = true;
    const apply = (d: DailyLogData) => {
      if (!alive) return;
      setData(d);
      setCycleDraft({ cycleDays: String(d.settings.cycleDays), periodDays: String(d.settings.periodDays) });
    };
    loadDailyLog().then(apply).catch(() => {});
    // 冷启动拉一次云端（内部有写入保护，不会覆盖刚填的内容）
    void syncDailyLogFromCloud(true).then((d) => { if (d) apply(d); }).catch(() => {});
    const unsub = subscribeDailyLog(apply);
    return () => { alive = false; try { unsub(); } catch {} };
  }, []);

  // 仅在「切换日期」时同步备注草稿。不依赖 data——
  // 备注改为边输入边写入 data，若依赖 data 会把用户正在打的字重置掉。
  useEffect(() => {
    setNoteDraft(getEntry(data, selected).note);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  const entry = getEntry(data, selected);
  // v75：用 ref 始终指向最新 data，避免连续输入时多个 apply 都基于同一个旧 data 互相覆盖。
  const dataRef = useRef(data);
  dataRef.current = data;
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const apply = async (patch: Partial<DayEntry>) => {
    try {
      const next = await updateDay(dataRef.current, selected, patch);
      dataRef.current = next;
      setData(next);
    } catch {}
  };

  // 备注防抖保存：连续输入时合并成一次写库，避免高频写入 / 乱序覆盖
  const saveNoteDebounced = (text: string) => {
    if (noteTimer.current) clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => { void apply({ note: text }); }, 500);
  };
  const selectDay = (date: string) => {
    // 切换日期前，把正在编辑的备注立即落盘，避免防抖未触发就切走导致丢字
    if (noteTimer.current) { clearTimeout(noteTimer.current); noteTimer.current = null; }
    if (noteDraft !== getEntry(dataRef.current, selected).note) {
      void apply({ note: noteDraft });
    }
    setSelected(date);
  };
  const togglePick = (field: 'symptoms' | 'moods', value: string) => {
    const cur = entry[field];
    void apply({ [field]: cur.includes(value) ? cur.filter((x) => x !== value) : [...cur, value] });
  };
  const changeMonth = (delta: number) => {
    let m = viewMonth + delta;
    let y = viewYear;
    if (m < 0) { m = 11; y--; }
    if (m > 11) { m = 0; y++; }
    setViewMonth(m); setViewYear(y);
  };
  const commitCycle = async () => {
    const c = Number(cycleDraft.cycleDays);
    const p = Number(cycleDraft.periodDays);
    if (!Number.isFinite(c) || c < 15 || c > 60 || !Number.isFinite(p) || p < 1 || p > 15) {
      Alert.alert('数值不对', '周期天数填 15-60，经期天数填 1-15');
      return;
    }
    try { setData(await updateCycle(data, { cycleDays: c, periodDays: p })); setShowCycle(false); } catch {}
  };

  const grid = buildMonthGrid(viewYear, viewMonth);
  const isCurrentMonth = viewYear === Number(today.slice(0, 4)) && viewMonth === Number(today.slice(5, 7)) - 1;

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()} style={styles.back}>
            <Ionicons name="chevron-back" size={24} color={theme.colors.text} />
          </TouchableOpacity>
          <Text style={styles.title}>今日记录</Text>
          <TouchableOpacity onPress={() => setShowCycle(true)} style={styles.back}>
            <Ionicons name="settings-outline" size={22} color={theme.colors.primary} />
          </TouchableOpacity>
        </View>

        <View style={styles.monthBar}>
          <TouchableOpacity onPress={() => changeMonth(-1)} style={styles.monthArrow}>
            <Ionicons name="chevron-back" size={20} color={theme.colors.textSub} />
          </TouchableOpacity>
          <Text style={styles.monthTitle}>{viewYear}年 {viewMonth + 1}月</Text>
          <TouchableOpacity onPress={() => changeMonth(1)} style={styles.monthArrow}>
            <Ionicons name="chevron-forward" size={20} color={theme.colors.textSub} />
          </TouchableOpacity>
        </View>

        <View style={styles.weekRow}>
          {WEEK.map((w) => <Text key={w} style={styles.weekText}>{w}</Text>)}
        </View>

        <View style={styles.calendar}>
          {grid.map((date, idx) => {
            if (!date) return <View key={`e${idx}`} style={styles.cell} />;
            const status = getDayStatus(date, data);
            const isToday = date === today;
            const isSel = date === selected;
            const dayNum = Number(date.slice(8));
            const hasRecord = !!data.days[date] && Object.values(data.days[date]).some((v) => v !== '' && (!Array.isArray(v) || v.length > 0));
            return (
              <TouchableOpacity
                key={date}
                style={[styles.cell, isSel && styles.cellSelected]}
                onPress={() => selectDay(date)}
                activeOpacity={0.75}
              >
                <View style={[styles.dayCircle, { backgroundColor: STATUS_COLOR[status] }]}>
                  <Text style={[styles.dayNum,
                    status === 'period' && styles.dayNumWhite,
                    status === 'ovulationDay' && styles.dayNumWhite,
                    isToday && styles.dayNumToday]}>{dayNum}</Text>
                </View>
                {isToday && <Text style={styles.todayLabel}>今天</Text>}
                {hasRecord && status !== 'period' && <View style={styles.recordDot} />}
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={styles.legend}>
          <View style={styles.legendItem}><View style={[styles.legendDot, { backgroundColor: STATUS_COLOR.period }]} /><Text style={styles.legendText}>月经期</Text></View>
          <View style={styles.legendItem}><View style={[styles.legendDot, { backgroundColor: STATUS_COLOR.predicted }]} /><Text style={styles.legendText}>预测经期</Text></View>
          <View style={styles.legendItem}><View style={[styles.legendDot, { backgroundColor: STATUS_COLOR.ovulation }]} /><Text style={styles.legendText}>排卵期</Text></View>
          <View style={styles.legendItem}><View style={[styles.legendDot, { backgroundColor: STATUS_COLOR.ovulationDay }]} /><Text style={styles.legendText}>排卵日</Text></View>
        </View>

        <View style={styles.insightCard}>
          <View style={styles.insightIcon}><Ionicons name="analytics-outline" size={20} color={theme.colors.primary} /></View>
          <View style={styles.insightBody}>
            <Text style={styles.insightTitle}>经期规律解读</Text>
            <Text style={styles.insightText}>{cycleInsight(data)}</Text>
          </View>
        </View>

        <Text style={styles.detailTitle}>{isCurrentMonth && selected === today ? '今天' : selected} 的记录</Text>
        <View style={styles.recordCard}>
          <RecordRow icon="📅" label="月经走喽" value={entry.periodOver} options={['是', '否']} onSelect={(v) => void apply({ periodOver: v })} />
          <RecordRow icon="💧" label="流量" value={entry.flow} options={FLOW_OPTIONS} onSelect={(v) => void apply({ flow: v as Flow | '' })} />
          <RecordRow icon="🎨" label="颜色" value={entry.color} options={COLORS} onSelect={(v) => void apply({ color: v })} />
          <RecordRow icon="💥" label="痛经" value={entry.pain} options={PAINS} onSelect={(v) => void apply({ pain: v })} />
          <RecordRow icon="💞" label="爱爱" value={entry.intimacy} options={INTIMACY} onSelect={(v) => void apply({ intimacy: v })} />

          <View style={styles.subBlock}>
            <Text style={styles.subLabel}>症状</Text>
            <View style={styles.chipRow}>
              {SYMPTOMS.map((s) => (
                <TouchableOpacity key={s} style={[styles.chip, entry.symptoms.includes(s) && styles.chipActive]}
                  onPress={() => togglePick('symptoms', s)}>
                  <Text style={[styles.chipText, entry.symptoms.includes(s) && styles.chipTextActive]}>{s}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>

          <View style={styles.subBlock}>
            <Text style={styles.subLabel}>心情</Text>
            <View style={styles.moodRow}>
              {MOODS.map((m) => (
                <TouchableOpacity key={m.label} style={[styles.moodItem, entry.moods.includes(m.label) && styles.moodItemActive]}
                  onPress={() => togglePick('moods', m.label)}>
                  <Text style={styles.moodEmoji}>{m.emoji}</Text>
                  <Text style={styles.moodLabel}>{m.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>

          <View style={styles.subBlock}>
            <Text style={styles.subLabel}>备注</Text>
            <TextInput style={styles.noteInput} value={noteDraft}
              onChangeText={(t) => {
                // v75：边输入边保存（防抖 500ms），不再等 blur。切页面/切日期会先 flush。
                setNoteDraft(t);
                saveNoteDebounced(t);
              }}
              placeholder="今天想记点什么…" placeholderTextColor={theme.colors.textSub} multiline />
          </View>
        </View>

        <View style={styles.footNote}>
          <Ionicons name="information-circle-outline" size={15} color={theme.colors.textSub} />
          <Text style={styles.footText}>周期设置：平均 {data.settings.cycleDays} 天一周期、经期约 {data.settings.periodDays} 天（右上角设置）。所有记录两人共享，一方填写另一方实时可见。</Text>
        </View>
      </ScrollView>

      <Modal visible={showCycle} transparent animationType="fade" onRequestClose={() => setShowCycle(false)}>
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
              <TouchableOpacity style={styles.modalSave} onPress={() => void commitCycle()}>
                <Text style={styles.modalSaveText}>保存</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.bg },
  scroll: { paddingBottom: 40 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingTop: 10, paddingBottom: 8 },
  back: { width: 44, alignItems: 'center' },
  title: { fontSize: theme.font.lg, fontWeight: '700', color: theme.colors.text },
  monthBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginTop: 6, gap: 24 },
  monthArrow: { padding: 6 },
  monthTitle: { fontSize: theme.font.lg, fontWeight: '800', color: theme.colors.text, minWidth: 130, textAlign: 'center' },
  weekRow: { flexDirection: 'row', marginHorizontal: 8, marginTop: 14, marginBottom: 6 },
  weekText: { flex: 1, textAlign: 'center', fontSize: theme.font.xs, color: theme.colors.textSub },
  calendar: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: 8 },
  cell: { width: '14.2857%', aspectRatio: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 12 },
  cellSelected: { borderWidth: 2, borderColor: theme.colors.text },
  dayCircle: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  dayNum: { fontSize: 15, color: theme.colors.text },
  dayNumWhite: { color: '#fff', fontWeight: '700' },
  dayNumToday: { color: theme.colors.primary, fontWeight: '800' },
  todayLabel: { position: 'absolute', bottom: 1, fontSize: 8, color: theme.colors.primary },
  recordDot: { position: 'absolute', bottom: 4, width: 4, height: 4, borderRadius: 2, backgroundColor: theme.colors.primary },
  legend: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 12, marginHorizontal: 16, marginTop: 14 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legendDot: { width: 12, height: 12, borderRadius: 6, borderWidth: 1, borderColor: '#F0D8E0' },
  legendText: { fontSize: 11, color: theme.colors.textSub },
  insightCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: theme.colors.card, marginHorizontal: 16, marginTop: 16, borderRadius: theme.radius.md, padding: 14, borderWidth: 1, borderColor: theme.colors.border },
  insightIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: theme.colors.primaryLight, alignItems: 'center', justifyContent: 'center' },
  insightBody: { flex: 1, marginLeft: 12 },
  insightTitle: { fontSize: theme.font.md, fontWeight: '700', color: theme.colors.primary },
  insightText: { fontSize: theme.font.xs, color: theme.colors.textSub, marginTop: 4, lineHeight: 18 },
  detailTitle: { fontSize: theme.font.md, fontWeight: '800', color: theme.colors.text, marginHorizontal: 18, marginTop: 22, marginBottom: 8 },
  recordCard: { backgroundColor: theme.colors.card, marginHorizontal: 16, borderRadius: theme.radius.md, borderWidth: 1, borderColor: theme.colors.border, overflow: 'hidden' },
  recordRow: { borderBottomWidth: 1, borderBottomColor: theme.colors.border },
  recordRowHead: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 14 },
  recordIcon: { fontSize: 20, marginRight: 12 },
  recordLabel: { flex: 1, fontSize: theme.font.md, color: theme.colors.text },
  recordValue: { fontSize: theme.font.sm, color: theme.colors.primary, marginRight: 8 },
  optionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 16, paddingBottom: 14 },
  optionChip: { backgroundColor: theme.colors.bg, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 7, borderWidth: 1, borderColor: theme.colors.border },
  optionChipActive: { backgroundColor: theme.colors.primary, borderColor: theme.colors.primary },
  optionText: { fontSize: theme.font.sm, color: theme.colors.text },
  optionTextActive: { color: '#fff', fontWeight: '700' },
  subBlock: { paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: theme.colors.border },
  subLabel: { fontSize: theme.font.sm, color: theme.colors.textSub, marginBottom: 10 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { backgroundColor: theme.colors.bg, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 7, borderWidth: 1, borderColor: theme.colors.border },
  chipActive: { backgroundColor: theme.colors.primary, borderColor: theme.colors.primary },
  chipText: { fontSize: theme.font.sm, color: theme.colors.text },
  chipTextActive: { color: '#fff', fontWeight: '700' },
  moodRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  moodItem: { width: '21%', backgroundColor: theme.colors.bg, borderRadius: 12, paddingVertical: 10, alignItems: 'center', borderWidth: 2, borderColor: 'transparent' },
  moodItemActive: { borderColor: theme.colors.primary, backgroundColor: theme.colors.primarySoft },
  moodEmoji: { fontSize: 24 },
  moodLabel: { fontSize: 10, color: theme.colors.textSub, marginTop: 3 },
  noteInput: { backgroundColor: theme.colors.bg, borderRadius: 12, padding: 12, fontSize: theme.font.md, color: theme.colors.text, minHeight: 70, textAlignVertical: 'top', borderWidth: 1, borderColor: theme.colors.border },
  footNote: { flexDirection: 'row', alignItems: 'flex-start', marginHorizontal: 20, marginTop: 20, gap: 6 },
  footText: { flex: 1, fontSize: 11, color: theme.colors.textSub, lineHeight: 17 },
  modalMask: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', alignItems: 'center', padding: 20 },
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
