import React, { useEffect, useState } from 'react';
import {
  SafeAreaView, ScrollView, StyleSheet, View, Text, TouchableOpacity,
  TextInput, Alert, Switch,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { theme } from '@/theme';
import {
  loadAnniversaries, saveAnniversaries, addAnniversary, updateAnniversary, removeAnniversary,
  getTogetherDate, setTogetherDate, daysTogether, countdown, nearestAnniversary,
  syncFromCloud, subscribeRemote, type Anniversary,
} from '@/lib/anniversary';

const EMOJIS = ['💕', '🎂', '🎁', '🌹', '🎉', '💐', '🍰', '❤️', '🥂', '🎈', '💍', '🌟', '☀️', '🌙', '🐻', '🐰'];

interface EditState {
  id: string | null;
  title: string;
  emoji: string;
  date: string;
  repeatYearly: boolean;
}

const emptyEdit: EditState = { id: null, title: '', emoji: '💕', date: '', repeatYearly: true };

function validDate(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s);
}

export default function AnniversariesScreen() {
  const [list, setList] = useState<Anniversary[]>([]);
  const [together, setTogether] = useState<string | null>(null);
  const [editing, setEditing] = useState<EditState | null>(null);
  const [showAdd, setShowAdd] = useState(false);

  useEffect(() => {
    let alive = true;
    // 先读本地缓存秒开，再从云端拉取共享数据覆盖（一人设置两人显示）
    // 所有 setList 前一律过滤，保证只有结构完整的条目进入渲染
    const safeList = (arr: unknown): Anniversary[] =>
      Array.isArray(arr)
        ? arr.filter((x): x is Anniversary => !!x && typeof x === 'object' && typeof (x as any).date === 'string')
        : [];
    loadAnniversaries().then((v) => { if (alive) setList(safeList(v)); }).catch(() => {});
    getTogetherDate().then((v) => { if (alive) setTogether(v); }).catch(() => {});
    void syncFromCloud().then((data) => {
      if (!data || !alive) return;
      setList(safeList(data.list));
      setTogether(data.together);
    }).catch(() => {});
    // 对方改动时自动刷新
    const unsub = subscribeRemote((data) => {
      if (!alive) return;
      setList(safeList(data.list));
      setTogether(data.together);
    });
    return () => { alive = false; try { unsub(); } catch {} };
  }, []);

  const togetherDays = daysTogether(together);

  const commitEdit = async () => {
    if (!editing) return;
    if (!editing.title.trim()) {
      Alert.alert('请填名称', '给这个日子起个名字吧');
      return;
    }
    if (!validDate(editing.date)) {
      Alert.alert('日期格式不对', '请按 年-月-日 填写，例如 2024-05-20');
      return;
    }
    const payload = {
      title: editing.title.trim(),
      emoji: editing.emoji,
      date: editing.date,
      repeatYearly: editing.repeatYearly,
    };
    try {
      let next: Anniversary[];
      if (editing.id) {
        next = await updateAnniversary(editing.id, payload);
      } else {
        next = await addAnniversary(payload);
      }
      setList(Array.isArray(next) ? next : []);
      setEditing(null);
      setShowAdd(false);
    } catch {
      Alert.alert('保存失败', '没能保存这个纪念日，请稍后再试');
    }
  };

  const handleDelete = (a: Anniversary) => {
    Alert.alert('删除纪念日', `确定删除「${a.title}」吗？`, [
      { text: '取消' },
      {
        text: '删除',
        style: 'destructive',
        onPress: async () => {
          try {
            const next = await removeAnniversary(a.id);
            setList(Array.isArray(next) ? next : []);
          } catch {
            Alert.alert('删除失败', '没能删除这个纪念日，请稍后再试');
          }
        },
      },
    ]);
  };

  // 单行渲染加保护：即使某条数据异常，也只影响这一行，不会拖垮整个页面
  const renderItem = (a: Anniversary, idx: number) => {
    try {
      if (!a || typeof a !== 'object' || typeof a.date !== 'string') return null;
      const c = countdown(a);
      return (
        <View key={a.id || `anniv-${idx}`} style={styles.itemCard}>
          <View style={styles.itemTop}>
            <Text style={styles.itemEmoji}>{typeof a.emoji === 'string' ? a.emoji : '💕'}</Text>
            <View style={styles.itemBody}>
              <Text style={styles.itemTitle}>{typeof a.title === 'string' ? a.title : '未命名'}</Text>
              <Text style={styles.itemDate}>
                {a.date} · {a.repeatYearly ? '每年重复' : '仅一次'}
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => { setEditing({ ...a }); setShowAdd(true); }}
              style={styles.iconBtn}
            >
              <Ionicons name="create-outline" size={18} color={theme.colors.textSub} />
            </TouchableOpacity>
            <TouchableOpacity onPress={() => handleDelete(a)} style={styles.iconBtn}>
              <Ionicons name="trash-outline" size={18} color={theme.colors.orange} />
            </TouchableOpacity>
          </View>
          {c ? (
            <View style={styles.countBadge}>
              <Text style={[styles.countText, c.days === 0 && styles.countToday]}>
                {c.label}
              </Text>
            </View>
          ) : (
            <Text style={styles.noDate}>未设置日期</Text>
          )}
        </View>
      );
    } catch {
      return null;
    }
  };

  const [togetherDraft, setTogetherDraft] = useState<string | null>(null);
  const handleSetTogether = () => setTogetherDraft(together ?? '');

  const commitTogether = async () => {
    const v = togetherDraft?.trim() ?? '';
    if (!validDate(v)) {
      Alert.alert('日期格式不对', '请按 年-月-日 填写，例如 2024-05-20');
      return;
    }
    try {
      await setTogetherDate(v);
      setTogether(v);
      setTogetherDraft(null);
    } catch {
      Alert.alert('保存失败', '没能保存在一起日期，请稍后再试');
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()} style={styles.back}>
            <Ionicons name="chevron-back" size={24} color={theme.colors.text} />
          </TouchableOpacity>
          <Text style={styles.title}>纪念日 · 倒计时</Text>
          <View style={styles.back} />
        </View>

        {togetherDays !== null && (
          <View style={styles.togetherCard}>
            <Text style={styles.togetherEmoji}>💕</Text>
            <Text style={styles.togetherNum}>{togetherDays}</Text>
            <Text style={styles.togetherUnit}>我们已经在一起（天）</Text>
            <Text style={styles.togetherSince}>自 {together}</Text>
          </View>
        )}

        <TouchableOpacity style={styles.setTogetherBtn} onPress={handleSetTogether}>
          <Ionicons name="heart-outline" size={18} color={theme.colors.primary} />
          <Text style={styles.setTogetherText}>
            {together ? '修改在一起日期' : '设置「在一起」日期，开始记录天数'}
          </Text>
        </TouchableOpacity>

        <View style={styles.sectionHeader}>
          <Text style={styles.section}>倒计时</Text>
          <TouchableOpacity
            style={styles.addBtn}
            onPress={() => { setEditing({ ...emptyEdit }); setShowAdd(true); }}
          >
            <Ionicons name="add" size={18} color="#fff" />
            <Text style={styles.addBtnText}>添加</Text>
          </TouchableOpacity>
        </View>

        {list.length === 0 && (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyEmoji}>📅</Text>
            <Text style={styles.emptyTitle}>还没有纪念日</Text>
            <Text style={styles.emptyDesc}>添加生日、纪念日、恋爱百天，距离目标还有几天一目了然</Text>
          </View>
        )}

        {list.map((a, idx) => renderItem(a, idx))}

        <View style={styles.footNote}>
          <Ionicons name="information-circle-outline" size={15} color={theme.colors.textSub} />
          <Text style={styles.footText}>纪念日两人共享：任一方设置，另一方自动同步显示（需双方已配对并联网）。无网络时先用本机缓存，联网后自动同步。</Text>
        </View>
      </ScrollView>

      {editing && showAdd && (
        <View style={styles.modalMask}>
          <View style={styles.modal}>
            <Text style={styles.modalTitle}>{editing.id ? '编辑纪念日' : '添加纪念日'}</Text>

            <Text style={styles.fieldLabel}>名称</Text>
            <TextInput
              style={styles.input}
              value={editing.title}
              onChangeText={(t) => setEditing({ ...editing, title: t })}
              placeholder="例如：TA 的生日"
              placeholderTextColor={theme.colors.textSub}
            />

            <Text style={styles.fieldLabel}>日期（年-月-日）</Text>
            <TextInput
              style={styles.input}
              value={editing.date}
              onChangeText={(t) => setEditing({ ...editing, date: t })}
              placeholder="2025-05-20"
              placeholderTextColor={theme.colors.textSub}
              keyboardType="numbers-and-punctuation"
            />

            <Text style={styles.fieldLabel}>图标</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.emojiRow}>
              {EMOJIS.map((e) => (
                <TouchableOpacity
                  key={e}
                  style={[styles.emojiChip, editing.emoji === e && styles.emojiChipActive]}
                  onPress={() => setEditing({ ...editing, emoji: e })}
                >
                  <Text style={styles.emojiChipText}>{e}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>

            <View style={styles.switchRow}>
              <Text style={styles.switchLabel}>每年重复</Text>
              <Switch
                value={editing.repeatYearly}
                onValueChange={(v) => setEditing({ ...editing, repeatYearly: v })}
              />
            </View>

            <View style={styles.modalBtns}>
              <TouchableOpacity
                style={styles.modalCancel}
                onPress={() => { setEditing(null); setShowAdd(false); }}
              >
                <Text style={styles.modalCancelText}>取消</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.modalSave} onPress={commitEdit}>
                <Text style={styles.modalSaveText}>保存</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      )}

      {togetherDraft !== null && (
        <View style={styles.modalMask}>
          <View style={styles.modal}>
            <Text style={styles.modalTitle}>在一起的日子</Text>
            <Text style={styles.fieldLabel}>输入你们确定关系的日期（年-月-日），首页会显示已经在一起多少天：</Text>
            <TextInput
              style={styles.input}
              value={togetherDraft}
              onChangeText={setTogetherDraft}
              placeholder="2024-05-20"
              placeholderTextColor={theme.colors.textSub}
              keyboardType="numbers-and-punctuation"
              autoFocus
            />
            <View style={styles.modalBtns}>
              <TouchableOpacity style={styles.modalCancel} onPress={() => setTogetherDraft(null)}>
                <Text style={styles.modalCancelText}>取消</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.modalSave} onPress={commitTogether}>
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
  togetherCard: {
    backgroundColor: theme.colors.primary, marginHorizontal: 16, marginTop: 8,
    borderRadius: theme.radius.lg, paddingVertical: 24, alignItems: 'center',
    shadowColor: theme.colors.primary, shadowOpacity: 0.25, shadowRadius: 14, elevation: 6,
  },
  togetherEmoji: { fontSize: 30 },
  togetherNum: { fontSize: 54, fontWeight: '800', color: '#fff', lineHeight: 62, marginTop: 4 },
  togetherUnit: { fontSize: theme.font.md, color: '#fff', fontWeight: '600' },
  togetherSince: { fontSize: theme.font.xs, color: 'rgba(255,255,255,0.85)', marginTop: 8 },
  setTogetherBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    backgroundColor: theme.colors.card, marginHorizontal: 16, marginTop: 12,
    borderRadius: theme.radius.md, paddingVertical: 14, gap: 8,
    borderWidth: 1, borderColor: theme.colors.border,
  },
  setTogetherText: { fontSize: theme.font.sm, color: theme.colors.primary, fontWeight: '600' },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginHorizontal: 16, marginTop: 24, marginBottom: 6 },
  section: { fontSize: theme.font.lg, fontWeight: '800', color: theme.colors.text },
  addBtn: { flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: theme.colors.primary, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 7 },
  addBtnText: { color: '#fff', fontSize: theme.font.xs, fontWeight: '700' },
  emptyCard: { backgroundColor: theme.colors.card, marginHorizontal: 16, marginTop: 8, borderRadius: theme.radius.md, padding: 30, alignItems: 'center' },
  emptyEmoji: { fontSize: 40 },
  emptyTitle: { fontSize: theme.font.md, fontWeight: '700', color: theme.colors.text, marginTop: 10 },
  emptyDesc: { fontSize: theme.font.xs, color: theme.colors.textSub, textAlign: 'center', marginTop: 6, lineHeight: 18 },
  itemCard: { backgroundColor: theme.colors.card, marginHorizontal: 16, marginTop: 10, borderRadius: theme.radius.md, padding: 14, borderWidth: 1, borderColor: theme.colors.border },
  itemTop: { flexDirection: 'row', alignItems: 'center' },
  itemEmoji: { fontSize: 30, marginRight: 12 },
  itemBody: { flex: 1 },
  itemTitle: { fontSize: theme.font.md, fontWeight: '700', color: theme.colors.text },
  itemDate: { fontSize: theme.font.xs, color: theme.colors.textSub, marginTop: 3 },
  iconBtn: { padding: 6 },
  countBadge: { marginTop: 12, backgroundColor: theme.colors.primarySoft, borderRadius: 10, paddingVertical: 8, alignItems: 'center' },
  countText: { fontSize: theme.font.sm, fontWeight: '700', color: theme.colors.primary },
  countToday: { color: theme.colors.orange },
  noDate: { fontSize: theme.font.xs, color: theme.colors.textSub, marginTop: 10 },
  footNote: { flexDirection: 'row', alignItems: 'flex-start', marginHorizontal: 20, marginTop: 24, gap: 6 },
  footText: { flex: 1, fontSize: 11, color: theme.colors.textSub, lineHeight: 17 },
  modalMask: { position: 'absolute', inset: 0, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', alignItems: 'center', padding: 20 },
  modal: { width: '100%', backgroundColor: theme.colors.card, borderRadius: theme.radius.lg, padding: 20 },
  modalTitle: { fontSize: theme.font.lg, fontWeight: '800', color: theme.colors.text, marginBottom: 16 },
  fieldLabel: { fontSize: theme.font.xs, color: theme.colors.textSub, marginBottom: 6, marginTop: 10 },
  input: { backgroundColor: theme.colors.bg, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 12, fontSize: theme.font.md, color: theme.colors.text, borderWidth: 1, borderColor: theme.colors.border },
  emojiRow: { flexDirection: 'row' },
  emojiChip: { width: 44, height: 44, borderRadius: 22, backgroundColor: theme.colors.bg, alignItems: 'center', justifyContent: 'center', marginRight: 8, borderWidth: 2, borderColor: 'transparent' },
  emojiChipActive: { borderColor: theme.colors.primary, backgroundColor: theme.colors.primarySoft },
  emojiChipText: { fontSize: 22 },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 14 },
  switchLabel: { fontSize: theme.font.md, color: theme.colors.text },
  modalBtns: { flexDirection: 'row', gap: 10, marginTop: 20 },
  modalCancel: { flex: 1, backgroundColor: theme.colors.bg, borderRadius: 12, paddingVertical: 13, alignItems: 'center' },
  modalCancelText: { color: theme.colors.textSub, fontWeight: '700' },
  modalSave: { flex: 1, backgroundColor: theme.colors.primary, borderRadius: 12, paddingVertical: 13, alignItems: 'center' },
  modalSaveText: { color: '#fff', fontWeight: '700' },
});
