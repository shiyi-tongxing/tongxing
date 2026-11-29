import React, { useEffect, useState } from 'react';
import {
  SafeAreaView, ScrollView, StyleSheet, View, Text, TouchableOpacity,
  TextInput, Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { theme } from '@/theme';
import {
  loadNotes, setWhisper, addWish, toggleWish, removeWish,
  syncNotesFromCloud, subscribeNotes, type NotesData,
} from '@/lib/notes';

export default function NotesScreen() {
  const [data, setData] = useState<NotesData>({ whisper: '', wishes: [] });
  const [whisperDraft, setWhisperDraft] = useState('');
  const [wishDraft, setWishDraft] = useState('');

  useEffect(() => {
    let alive = true;
    const apply = (d: NotesData) => { if (!alive) return; setData(d); setWhisperDraft(d.whisper); };
    loadNotes().then(apply).catch(() => {});
    void syncNotesFromCloud().then((d) => { if (d) apply(d); }).catch(() => {});
    const unsub = subscribeNotes(apply);
    return () => { alive = false; try { unsub(); } catch {} };
  }, []);

  const commitWhisper = async () => {
    try { setData(await setWhisper(data, whisperDraft)); } catch {}
  };

  const commitWish = async () => {
    if (!wishDraft.trim()) return;
    try { setData(await addWish(data, wishDraft)); setWishDraft(''); } catch {}
  };

  const handleToggle = async (id: string) => {
    try { setData(await toggleWish(data, id)); } catch {}
  };

  const handleRemove = (id: string, text: string) => {
    Alert.alert('删除心愿', `确定删除「${text}」吗？`, [
      { text: '取消' },
      { text: '删除', style: 'destructive', onPress: async () => {
        try { setData(await removeWish(data, id)); } catch {}
      } },
    ]);
  };

  const doneCount = data.wishes.filter((w) => w.done).length;

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()} style={styles.back}>
            <Ionicons name="chevron-back" size={24} color={theme.colors.text} />
          </TouchableOpacity>
          <Text style={styles.title}>我想对你说</Text>
          <View style={styles.back} />
        </View>

        <View style={styles.paperCard}>
          <View style={styles.tape} />
          <Text style={styles.paperLabel}>💌 悄悄话纸条</Text>
          <TextInput
            style={styles.paperInput}
            value={whisperDraft}
            onChangeText={setWhisperDraft}
            onBlur={() => { if (whisperDraft !== data.whisper) void commitWhisper(); }}
            placeholder="写点只属于我们两个人的话…"
            placeholderTextColor={theme.colors.textSub}
            multiline
            textAlignVertical="top"
          />
          <Text style={styles.paperHint}>离开输入框自动保存 · 两人共享</Text>
        </View>

        <View style={styles.wishCard}>
          <View style={styles.wishHeader}>
            <Text style={styles.wishTitle}>🌟 我们的心愿清单</Text>
            <Text style={styles.wishCount}>{doneCount}/{data.wishes.length} 已实现</Text>
          </View>

          {data.wishes.map((w) => (
            <View key={w.id} style={styles.wishItem}>
              <TouchableOpacity onPress={() => void handleToggle(w.id)} style={styles.checkBox}>
                {w.done && <Ionicons name="checkmark" size={16} color="#fff" />}
              </TouchableOpacity>
              <Text style={[styles.wishText, w.done && styles.wishTextDone]}>{w.text}</Text>
              <TouchableOpacity onPress={() => handleRemove(w.id, w.text)} style={styles.wishDel}>
                <Ionicons name="trash-outline" size={17} color={theme.colors.textSub} />
              </TouchableOpacity>
            </View>
          ))}

          {data.wishes.length === 0 && (
            <Text style={styles.wishEmpty}>还没有心愿，在下面加一个吧 ✨</Text>
          )}

          <View style={styles.wishAddRow}>
            <TextInput
              style={styles.wishInput}
              value={wishDraft}
              onChangeText={setWishDraft}
              onSubmitEditing={() => void commitWish()}
              placeholder="添加一个心愿…"
              placeholderTextColor={theme.colors.textSub}
              returnKeyType="done"
            />
            <TouchableOpacity style={styles.wishAddBtn} onPress={() => void commitWish()}>
              <Ionicons name="add" size={20} color="#fff" />
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.footNote}>
          <Ionicons name="information-circle-outline" size={15} color={theme.colors.textSub} />
          <Text style={styles.footText}>悄悄话和心愿两人共享：一方写下的内容，另一方会自动同步看到。需双方已配对并联网。</Text>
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
  paperCard: { backgroundColor: '#FFFDF5', marginHorizontal: 16, marginTop: 8, borderRadius: theme.radius.md, padding: 22, paddingTop: 30, borderWidth: 1, borderColor: '#F5E9C8', shadowColor: theme.colors.shadow, shadowOpacity: 1, shadowRadius: 10, elevation: 3 },
  tape: { position: 'absolute', top: -12, left: '50%', marginLeft: -40, width: 80, height: 28, backgroundColor: 'rgba(255,180,205,0.55)', borderRadius: 4, transform: [{ rotate: '-3deg' }] },
  paperLabel: { fontSize: theme.font.md, fontWeight: '700', color: theme.colors.primary, marginBottom: 12 },
  paperInput: { fontSize: theme.font.md, color: theme.colors.text, lineHeight: 26, minHeight: 140, textAlignVertical: 'top' },
  paperHint: { fontSize: 11, color: theme.colors.textSub, marginTop: 10, textAlign: 'right' },
  wishCard: { backgroundColor: theme.colors.card, marginHorizontal: 16, marginTop: 16, borderRadius: theme.radius.md, padding: 16, borderWidth: 1, borderColor: theme.colors.border },
  wishHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  wishTitle: { fontSize: theme.font.md, fontWeight: '700', color: theme.colors.text },
  wishCount: { fontSize: theme.font.xs, color: theme.colors.primary },
  wishItem: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: theme.colors.border },
  checkBox: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: theme.colors.primary, alignItems: 'center', justifyContent: 'center', marginRight: 10 },
  wishText: { flex: 1, fontSize: theme.font.md, color: theme.colors.text },
  wishTextDone: { color: theme.colors.textSub, textDecorationLine: 'line-through' },
  wishDel: { padding: 6 },
  wishEmpty: { fontSize: theme.font.sm, color: theme.colors.textSub, textAlign: 'center', paddingVertical: 20 },
  wishAddRow: { flexDirection: 'row', gap: 8, marginTop: 14 },
  wishInput: { flex: 1, backgroundColor: theme.colors.bg, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: theme.font.md, color: theme.colors.text, borderWidth: 1, borderColor: theme.colors.border },
  wishAddBtn: { width: 46, height: 46, borderRadius: 12, backgroundColor: theme.colors.primary, alignItems: 'center', justifyContent: 'center' },
  footNote: { flexDirection: 'row', alignItems: 'flex-start', marginHorizontal: 20, marginTop: 24, gap: 6 },
  footText: { flex: 1, fontSize: 11, color: theme.colors.textSub, lineHeight: 17 },
});
