import React, { useEffect, useState } from 'react';
import {
  SafeAreaView, ScrollView, StyleSheet, View, Text, TouchableOpacity,
  TextInput, Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { theme } from '@/theme';
import {
  loadPets, adoptPet, removePet, renamePet, actOnPet, syncPetsFromCloud, subscribePets,
  petEmoji, petLabel, SPECIES, type Pet, type Action,
} from '@/lib/pets';

const BARS = [
  { key: 'hunger', label: '饱腹', emoji: '🍖', color: '#FF9F43' },
  { key: 'happy', label: '开心', emoji: '😊', color: '#FF5C8A' },
  { key: 'clean', label: '干净', emoji: '🛁', color: '#5B8DEF' },
  { key: 'energy', label: '精力', emoji: '⚡', color: '#3CB37A' },
] as const;

export default function PetsScreen() {
  const [pets, setPets] = useState<Pet[]>([]);
  const [showAdd, setShowAdd] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [species, setSpecies] = useState('dog');
  const [renaming, setRenaming] = useState<Pet | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  useEffect(() => {
    let alive = true;
    const apply = (d: Pet[]) => { if (alive && Array.isArray(d)) setPets(d); };
    loadPets().then(apply).catch(() => {});
    void syncPetsFromCloud().then((d) => { if (d) apply(d); }).catch(() => {});
    const unsub = subscribePets(apply);
    return () => { alive = false; try { unsub(); } catch {} };
  }, []);

  const handleAdopt = async () => {
    try {
      const next = await adoptPet(nameDraft || petLabel(species), species);
      setPets(next);
      setShowAdd(false); setNameDraft(''); setSpecies('dog');
      Alert.alert('领养成功', '你们有了新伙伴，一起照顾它吧！');
    } catch {}
  };

  const handleAction = async (id: string, action: Action) => {
    try { setPets(await actOnPet(id, action)); } catch {}
  };

  const openRename = (pet: Pet) => {
    setRenaming(pet);
    setRenameDraft(pet.name);
  };

  const commitRename = async () => {
    if (!renaming) return;
    if (renameDraft.trim()) {
      try { setPets(await renamePet(renaming.id, renameDraft.trim())); } catch {}
    }
    setRenaming(null);
  };

  const handleRemove = (pet: Pet) => {
    Alert.alert('送走宠物', `确定送走「${pet.name}」吗？`, [
      { text: '取消' },
      { text: '确定', style: 'destructive', onPress: async () => {
        try { setPets(await removePet(pet.id)); } catch {}
      } },
    ]);
  };

  const renderPet = (pet: Pet) => {
    if (!pet || typeof pet !== 'object') return null;
    return (
      <View key={pet.id} style={styles.petCard}>
        <View style={styles.petTop}>
          <View style={styles.petAvatar}><Text style={styles.petEmoji}>{petEmoji(pet.species)}</Text></View>
          <View style={styles.petInfo}>
            <Text style={styles.petName}>{pet.name}</Text>
            <Text style={styles.petSpecies}>{petLabel(pet.species)} · 一起养大的伙伴</Text>
          </View>
          <TouchableOpacity onPress={() => openRename(pet)} style={styles.petIconBtn}>
            <Ionicons name="create-outline" size={18} color={theme.colors.textSub} />
          </TouchableOpacity>
          <TouchableOpacity onPress={() => handleRemove(pet)} style={styles.petIconBtn}>
            <Ionicons name="trash-outline" size={18} color={theme.colors.orange} />
          </TouchableOpacity>
        </View>

        <View style={styles.bars}>
          {BARS.map((b) => {
            const val = pet.stats?.[b.key] ?? 0;
            return (
              <View key={b.key} style={styles.barRow}>
                <Text style={styles.barLabel}>{b.emoji} {b.label}</Text>
                <View style={styles.barTrack}>
                  <View style={[styles.barFill, { width: `${val}%`, backgroundColor: b.color }]} />
                </View>
                <Text style={styles.barNum}>{val}</Text>
              </View>
            );
          })}
        </View>

        <View style={styles.actions}>
          <TouchableOpacity style={styles.actionBtn} onPress={() => void handleAction(pet.id, 'feed')}>
            <Text style={styles.actionEmoji}>🍖</Text><Text style={styles.actionText}>喂食</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.actionBtn} onPress={() => void handleAction(pet.id, 'play')}>
            <Text style={styles.actionEmoji}>🎾</Text><Text style={styles.actionText}>玩耍</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.actionBtn} onPress={() => void handleAction(pet.id, 'bath')}>
            <Text style={styles.actionEmoji}>🛁</Text><Text style={styles.actionText}>洗澡</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.actionBtn} onPress={() => void handleAction(pet.id, 'sleep')}>
            <Text style={styles.actionEmoji}>😴</Text><Text style={styles.actionText}>睡觉</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()} style={styles.back}>
            <Ionicons name="chevron-back" size={24} color={theme.colors.text} />
          </TouchableOpacity>
          <Text style={styles.title}>我们的宠物</Text>
          <TouchableOpacity onPress={() => setShowAdd(true)} style={styles.back}>
            <Ionicons name="add" size={24} color={theme.colors.primary} />
          </TouchableOpacity>
        </View>

        {pets.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyEmoji}>🐾</Text>
            <Text style={styles.emptyTitle}>还没有小伙伴</Text>
            <Text style={styles.emptyDesc}>领养一只，取个名字，两个人一起照顾它长大</Text>
            <TouchableOpacity style={styles.emptyBtn} onPress={() => setShowAdd(true)}>
              <Text style={styles.emptyBtnText}>领养第一只宠物</Text>
            </TouchableOpacity>
          </View>
        ) : (
          pets.map(renderPet)
        )}

        <View style={styles.footNote}>
          <Ionicons name="information-circle-outline" size={15} color={theme.colors.textSub} />
          <Text style={styles.footText}>宠物两人共同照顾：任一方喂食、玩耍、改名，另一方都会实时同步。可自定义名字、领养多只不同动物。</Text>
        </View>
      </ScrollView>

      {showAdd && (
        <View style={styles.modalMask}>
          <View style={styles.modal}>
            <Text style={styles.modalTitle}>领养新伙伴</Text>
            <Text style={styles.fieldLabel}>选一种动物</Text>
            <View style={styles.speciesRow}>
              {SPECIES.map((s) => (
                <TouchableOpacity
                  key={s.key}
                  style={[styles.speciesChip, species === s.key && styles.speciesChipActive]}
                  onPress={() => setSpecies(s.key)}
                >
                  <Text style={styles.speciesEmoji}>{s.emoji}</Text>
                  <Text style={[styles.speciesLabel, species === s.key && styles.speciesLabelActive]}>{s.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <Text style={styles.fieldLabel}>给它取个名字</Text>
            <TextInput
              style={styles.input}
              value={nameDraft}
              onChangeText={setNameDraft}
              placeholder={petLabel(species)}
              placeholderTextColor={theme.colors.textSub}
            />
            <View style={styles.modalBtns}>
              <TouchableOpacity style={styles.modalCancel} onPress={() => setShowAdd(false)}>
                <Text style={styles.modalCancelText}>取消</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.modalSave} onPress={() => void handleAdopt()}>
                <Text style={styles.modalSaveText}>领养</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      )}

      {renaming && (
        <View style={styles.modalMask}>
          <View style={styles.modal}>
            <Text style={styles.modalTitle}>给宠物改名</Text>
            <TextInput
              style={styles.input}
              value={renameDraft}
              onChangeText={setRenameDraft}
              autoFocus
              placeholderTextColor={theme.colors.textSub}
            />
            <View style={styles.modalBtns}>
              <TouchableOpacity style={styles.modalCancel} onPress={() => setRenaming(null)}>
                <Text style={styles.modalCancelText}>取消</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.modalSave} onPress={() => void commitRename()}>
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
  emptyCard: { backgroundColor: theme.colors.card, marginHorizontal: 16, marginTop: 40, borderRadius: theme.radius.lg, padding: 32, alignItems: 'center', borderWidth: 1, borderColor: theme.colors.border },
  emptyEmoji: { fontSize: 52 },
  emptyTitle: { fontSize: theme.font.lg, fontWeight: '800', color: theme.colors.text, marginTop: 14 },
  emptyDesc: { fontSize: theme.font.sm, color: theme.colors.textSub, textAlign: 'center', marginTop: 8, lineHeight: 20 },
  emptyBtn: { backgroundColor: theme.colors.primary, borderRadius: 24, paddingVertical: 13, paddingHorizontal: 28, marginTop: 22 },
  emptyBtnText: { color: '#fff', fontWeight: '700', fontSize: theme.font.md },
  petCard: { backgroundColor: theme.colors.card, marginHorizontal: 16, marginTop: 14, borderRadius: theme.radius.md, padding: 16, borderWidth: 1, borderColor: theme.colors.border },
  petTop: { flexDirection: 'row', alignItems: 'center' },
  petAvatar: { width: 56, height: 56, borderRadius: 28, backgroundColor: theme.colors.primaryLight, alignItems: 'center', justifyContent: 'center' },
  petEmoji: { fontSize: 32 },
  petInfo: { flex: 1, marginLeft: 12 },
  petName: { fontSize: theme.font.lg, fontWeight: '800', color: theme.colors.text },
  petSpecies: { fontSize: theme.font.xs, color: theme.colors.textSub, marginTop: 3 },
  petIconBtn: { padding: 6 },
  bars: { marginTop: 16 },
  barRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 9 },
  barLabel: { width: 62, fontSize: theme.font.xs, color: theme.colors.text },
  barTrack: { flex: 1, height: 10, borderRadius: 5, backgroundColor: theme.colors.bg, overflow: 'hidden' },
  barFill: { height: 10, borderRadius: 5 },
  barNum: { width: 30, textAlign: 'right', fontSize: theme.font.xs, color: theme.colors.textSub },
  actions: { flexDirection: 'row', gap: 8, marginTop: 16 },
  actionBtn: { flex: 1, backgroundColor: theme.colors.primarySoft, borderRadius: 12, paddingVertical: 10, alignItems: 'center' },
  actionEmoji: { fontSize: 22 },
  actionText: { fontSize: theme.font.xs, color: theme.colors.text, marginTop: 2 },
  footNote: { flexDirection: 'row', alignItems: 'flex-start', marginHorizontal: 20, marginTop: 24, gap: 6 },
  footText: { flex: 1, fontSize: 11, color: theme.colors.textSub, lineHeight: 17 },
  modalMask: { position: 'absolute', inset: 0, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', alignItems: 'center', padding: 20 },
  modal: { width: '100%', maxHeight: '85%', backgroundColor: theme.colors.card, borderRadius: theme.radius.lg, padding: 20 },
  modalTitle: { fontSize: theme.font.lg, fontWeight: '800', color: theme.colors.text, marginBottom: 8 },
  fieldLabel: { fontSize: theme.font.xs, color: theme.colors.textSub, marginBottom: 8, marginTop: 12 },
  speciesRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  speciesChip: { width: '22%', backgroundColor: theme.colors.bg, borderRadius: 12, paddingVertical: 10, alignItems: 'center', borderWidth: 2, borderColor: 'transparent' },
  speciesChipActive: { borderColor: theme.colors.primary, backgroundColor: theme.colors.primarySoft },
  speciesEmoji: { fontSize: 26 },
  speciesLabel: { fontSize: 10, color: theme.colors.textSub, marginTop: 3 },
  speciesLabelActive: { color: theme.colors.primary, fontWeight: '700' },
  input: { backgroundColor: theme.colors.bg, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 12, fontSize: theme.font.md, color: theme.colors.text, borderWidth: 1, borderColor: theme.colors.border },
  modalBtns: { flexDirection: 'row', gap: 10, marginTop: 20 },
  modalCancel: { flex: 1, backgroundColor: theme.colors.bg, borderRadius: 12, paddingVertical: 13, alignItems: 'center' },
  modalCancelText: { color: theme.colors.textSub, fontWeight: '700' },
  modalSave: { flex: 1, backgroundColor: theme.colors.primary, borderRadius: 12, paddingVertical: 13, alignItems: 'center' },
  modalSaveText: { color: '#fff', fontWeight: '700' },
});
