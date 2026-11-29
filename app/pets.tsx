import React, { useEffect, useState } from 'react';
import {
  SafeAreaView, ScrollView, StyleSheet, View, Text, TouchableOpacity,
  TextInput, Alert, Modal,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { theme } from '@/theme';
import PetBuddy from '@/components/PetBuddy';
import {
  loadPets, adoptPet, releasePet, renamePet, buyDecor, equipDecor, unequipDecor,
  actOnPet, syncPetsFromCloud, subscribePets,
  petLabel, petRarity, speciesCost, petMood, expNeeded,
  DECORS, DECOR_SLOTS, RARITY_META, SPECIES, decorById,
  type Pet, type PetsStore, type Action, type Decor, type DecorSlot,
} from '@/lib/pets';

const BARS = [
  { key: 'hunger', label: '饱腹', emoji: '🍖', color: '#FF9F43' },
  { key: 'happy', label: '开心', emoji: '😊', color: '#FF5C8A' },
  { key: 'clean', label: '干净', emoji: '🛁', color: '#5B8DEF' },
  { key: 'energy', label: '精力', emoji: '⚡', color: '#3CB37A' },
] as const;

const ACTION_BTNS: { key: Action; emoji: string; label: string }[] = [
  { key: 'feed', emoji: '🍖', label: '喂食' },
  { key: 'play', emoji: '🎾', label: '玩耍' },
  { key: 'bath', emoji: '🛁', label: '洗澡' },
  { key: 'sleep', emoji: '😴', label: '睡觉' },
];

export default function PetsScreen() {
  const [store, setStore] = useState<PetsStore>({ pets: [], wallet: 60, owned: [] });
  const [showAdd, setShowAdd] = useState(false);
  const [showShop, setShowShop] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [species, setSpecies] = useState('dog');
  const [renaming, setRenaming] = useState<Pet | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [detail, setDetail] = useState<Pet | null>(null);
  const [dressPet, setDressPet] = useState<Pet | null>(null);
  const [shopSlot, setShopSlot] = useState<DecorSlot | 'all'>('all');

  useEffect(() => {
    let alive = true;
    const apply = (d: PetsStore) => { if (alive && d) setStore(d); };
    loadPets().then(apply).catch(() => {});
    void syncPetsFromCloud().then((d) => { if (d) apply(d); }).catch(() => {});
    const unsub = subscribePets(apply);
    return () => { alive = false; try { unsub(); } catch {} };
  }, []);

  // 云端同步后同步刷新弹窗里的宠物对象，避免显示旧数据
  useEffect(() => {
    if (detail) {
      const fresh = store.pets.find((p) => p.id === detail.id);
      if (fresh) setDetail(fresh);
    }
    if (dressPet) {
      const fresh = store.pets.find((p) => p.id === dressPet.id);
      if (fresh) setDressPet(fresh);
    }
  }, [store]);

  const handleAdopt = async () => {
    const res = await adoptPet(nameDraft || petLabel(species), species);
    setStore(res.store);
    if (res.ok) {
      setShowAdd(false); setNameDraft(''); setSpecies('dog');
      Alert.alert('领养成功', res.msg + '，一起照顾它长大吧！');
    } else {
      Alert.alert('金币不够', res.msg);
    }
  };

  const handleAction = async (id: string, action: Action) => {
    try {
      const res = await actOnPet(id, action);
      setStore(res.store);
      if (res.reward) Alert.alert('小惊喜', res.reward);
    } catch {}
  };

  const commitRename = async () => {
    if (!renaming) return;
    if (renameDraft.trim()) setStore(await renamePet(renaming.id, renameDraft.trim()));
    setRenaming(null);
  };

  const handleRelease = (pet: Pet) => {
    Alert.alert('送走宠物', `确定送走「${pet.name}」吗？会返还一半金币。`, [
      { text: '取消' },
      { text: '确定', style: 'destructive', onPress: async () => { setStore(await releasePet(pet.id)); setDetail(null); } },
    ]);
  };

  const handleBuy = async (d: Decor) => {
    const res = await buyDecor(d.id);
    setStore(res.store);
    Alert.alert(res.ok ? '购买成功' : '买不了', res.msg);
  };

  const handleEquip = async (pet: Pet, d: Decor) => {
    const res = await equipDecor(pet.id, d.id);
    setStore(res.store);
    if (res.ok) setDressPet(res.store.pets.find((p) => p.id === pet.id) ?? null);
  };

  const handleUnequip = async (pet: Pet, slot: DecorSlot) => {
    setStore(await unequipDecor(pet.id, slot));
    setDressPet(await loadPets().then((s) => s.pets.find((p) => p.id === pet.id) ?? null));
  };

  const renderPet = (pet: Pet) => {
    if (!pet || typeof pet !== 'object') return null;
    const rarity = RARITY_META[petRarity(pet.species)] ?? RARITY_META.common;
    const need = expNeeded(pet.level);
    const expPct = Math.min(100, Math.round((pet.exp / need) * 100));
    return (
      <View key={pet.id} style={styles.petCard}>
        <TouchableOpacity style={styles.petTop} onPress={() => setDetail(pet)} activeOpacity={0.75}>
          <View style={[styles.avatarRing, { borderColor: rarity.color }]}>
            <PetBuddy pet={pet} size={84} onPress={() => setDetail(pet)} showBubble />
          </View>
          <View style={styles.petInfo}>
            <View style={styles.nameRow}>
              <Text style={styles.petName}>{pet.name}</Text>
              <View style={[styles.rarityTag, { backgroundColor: rarity.color }]}>
                <Text style={styles.rarityText}>{rarity.label}</Text>
              </View>
            </View>
            <Text style={styles.petSpecies}>{petLabel(pet.species)} · Lv.{pet.level} · {petMood(pet)}</Text>
            <View style={styles.expTrack}>
              <View style={styles.expFill} />
              <View style={[styles.expFillActive, { width: `${expPct}%` }]} />
            </View>
            <Text style={styles.expText}>经验 {pet.exp}/{need}</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={theme.colors.textSub} />
        </TouchableOpacity>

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
          {ACTION_BTNS.map((a) => (
            <TouchableOpacity key={a.key} style={styles.actionBtn} onPress={() => void handleAction(pet.id, a.key)}>
              <Text style={styles.actionEmoji}>{a.emoji}</Text>
              <Text style={styles.actionText}>{a.label}</Text>
            </TouchableOpacity>
          ))}
          <TouchableOpacity style={[styles.actionBtn, styles.dressBtn]} onPress={() => setDressPet(pet)}>
            <Text style={styles.actionEmoji}>👗</Text>
            <Text style={styles.actionText}>装扮</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  const shopList = DECORS.filter((d) => shopSlot === 'all' || d.slot === shopSlot);

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()} style={styles.back}>
            <Ionicons name="chevron-back" size={24} color={theme.colors.text} />
          </TouchableOpacity>
          <Text style={styles.title}>我们的宠物</Text>
          <TouchableOpacity onPress={() => setShowShop(true)} style={styles.back}>
            <Ionicons name="cart" size={22} color={theme.colors.primary} />
          </TouchableOpacity>
        </View>

        {/* 金币池 */}
        <TouchableOpacity style={styles.walletCard} onPress={() => setShowShop(true)} activeOpacity={0.85}>
          <View style={styles.walletLeft}>
            <Text style={styles.walletEmoji}>🪙</Text>
            <View>
              <Text style={styles.walletLabel}>共同金币池</Text>
              <Text style={styles.walletHint}>互动赚金币 · 点这里去商店换装扮</Text>
            </View>
          </View>
          <Text style={styles.walletNum}>{store.wallet}</Text>
        </TouchableOpacity>

        {store.pets.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyEmoji}>🐾</Text>
            <Text style={styles.emptyTitle}>还没有小伙伴</Text>
            <Text style={styles.emptyDesc}>领养一只，取个名字，两个人一起照顾它长大</Text>
            <TouchableOpacity style={styles.emptyBtn} onPress={() => setShowAdd(true)}>
              <Text style={styles.emptyBtnText}>领养第一只宠物</Text>
            </TouchableOpacity>
          </View>
        ) : (
          store.pets.map(renderPet)
        )}

        <View style={styles.footNote}>
          <Ionicons name="information-circle-outline" size={15} color={theme.colors.textSub} />
          <Text style={styles.footText}>宠物会呼吸、眨眼，摸一摸会弹跳。两人共享金币池和衣橱：任一方买装饰、给宠物穿戴，另一方实时可见。互动赚金币，连续照顾还有奖励。</Text>
        </View>
      </ScrollView>

      {/* 领养弹窗 */}
      <Modal visible={showAdd} transparent animationType="slide" onRequestClose={() => setShowAdd(false)}>
        <View style={styles.modalMask}>
          <View style={styles.modal}>
            <Text style={styles.modalTitle}>领养新伙伴</Text>
            <Text style={styles.walletInline}>🪙 金币池：{store.wallet}</Text>
            <Text style={styles.fieldLabel}>选一种动物（稀有品种需金币）</Text>
            <ScrollView style={styles.speciesScroll}>
              <View style={styles.speciesRow}>
                {SPECIES.map((s) => {
                  const r = RARITY_META[s.rarity];
                  const affordable = store.wallet >= s.cost;
                  return (
                    <TouchableOpacity
                      key={s.key}
                      style={[styles.speciesChip, species === s.key && styles.speciesChipActive, !affordable && styles.speciesChipDisabled]}
                      onPress={() => setSpecies(s.key)}
                    >
                      <Text style={styles.speciesEmoji}>{s.emoji}</Text>
                      <Text style={[styles.speciesLabel, species === s.key && styles.speciesLabelActive]}>{s.label}</Text>
                      <View style={[styles.tinyRarity, { backgroundColor: r.color }]} />
                      <Text style={styles.speciesCost}>{s.cost > 0 ? `🪙${s.cost}` : '免费'}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </ScrollView>
            <Text style={styles.fieldLabel}>给它取个名字</Text>
            <TextInput style={styles.input} value={nameDraft} onChangeText={setNameDraft}
              placeholder={petLabel(species)} placeholderTextColor={theme.colors.textSub} />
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
      </Modal>

      {/* 装饰商店 */}
      <Modal visible={showShop} transparent animationType="slide" onRequestClose={() => setShowShop(false)}>
        <View style={styles.modalMask}>
          <View style={styles.modal}>
            <Text style={styles.modalTitle}>🛍️ 装扮商店</Text>
            <Text style={styles.walletInline}>🪙 金币池：{store.wallet}　·　已拥有 {store.owned.length} 件</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.slotScroll}>
              <TouchableOpacity
                style={[styles.slotChip, shopSlot === 'all' && styles.slotChipActive]}
                onPress={() => setShopSlot('all')}>
                <Text style={[styles.slotChipText, shopSlot === 'all' && styles.slotChipTextActive]}>全部</Text>
              </TouchableOpacity>
              {DECOR_SLOTS.map((s) => (
                <TouchableOpacity key={s.key}
                  style={[styles.slotChip, shopSlot === s.key && styles.slotChipActive]}
                  onPress={() => setShopSlot(s.key)}>
                  <Text style={[styles.slotChipText, shopSlot === s.key && styles.slotChipTextActive]}>{s.label}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            <ScrollView style={styles.shopScroll}>
              <View style={styles.shopGrid}>
                {shopList.map((d) => {
                  const owned = store.owned.includes(d.id);
                  const afford = store.wallet >= d.price;
                  const r = RARITY_META[d.rarity];
                  return (
                    <TouchableOpacity
                      key={d.id}
                      style={[styles.shopItem, !owned && !afford && styles.shopItemDisabled]}
                      onPress={() => void handleBuy(d)}>
                      <Text style={styles.shopEmoji}>{d.emoji}</Text>
                      <Text style={styles.shopName}>{d.name}</Text>
                      <View style={[styles.tinyRarity, { backgroundColor: r.color }]} />
                      {owned
                        ? <Text style={styles.shopOwned}>已拥有 ✓</Text>
                        : <Text style={[styles.shopPrice, !afford && styles.shopPriceNo]}>🪙{d.price}</Text>}
                    </TouchableOpacity>
                  );
                })}
              </View>
            </ScrollView>
            <Text style={styles.shopHint}>买好后点宠物的「装扮」按钮给它穿上 · 互动可赚金币</Text>
            <TouchableOpacity style={styles.modalSave} onPress={() => setShowShop(false)}>
              <Text style={styles.modalSaveText}>完成</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* 改名弹窗 */}
      <Modal visible={!!renaming} transparent animationType="fade" onRequestClose={() => setRenaming(null)}>
        <View style={styles.modalMask}>
          <View style={styles.modal}>
            <Text style={styles.modalTitle}>给宠物改名</Text>
            <TextInput style={styles.input} value={renameDraft} onChangeText={setRenameDraft}
              autoFocus placeholderTextColor={theme.colors.textSub} />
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
      </Modal>

      {/* 详情弹窗：成长日记 */}
      <Modal visible={!!detail} transparent animationType="slide" onRequestClose={() => setDetail(null)}>
        <View style={styles.modalMask}>
          <View style={styles.modal}>
            {detail && (
              <>
                <View style={styles.detailTop}>
                  <View style={[styles.detailAvatar, { borderColor: (RARITY_META[petRarity(detail.species)] ?? RARITY_META.common).color }]}>
                    <PetBuddy pet={detail} size={110} />
                  </View>
                  <View style={styles.detailTopInfo}>
                    <Text style={styles.modalTitle}>{detail.name}</Text>
                    <Text style={styles.detailMeta}>{petLabel(detail.species)} · Lv.{detail.level} · 连续照顾 {detail.careStreak} 天</Text>
                    <TouchableOpacity style={styles.inlineBtn} onPress={() => { setRenaming(detail); setRenameDraft(detail.name); }}>
                      <Text style={styles.inlineBtnText}>✏️ 改名字</Text>
                    </TouchableOpacity>
                  </View>
                </View>
                <Text style={styles.fieldLabel}>成长日记</Text>
                <ScrollView style={styles.diaryScroll}>
                  {detail.diary.length === 0 && <Text style={styles.diaryEmpty}>还没有日记，多互动记录美好瞬间～</Text>}
                  {[...detail.diary].reverse().map((e) => (
                    <View key={e.id} style={styles.diaryItem}>
                      <Text style={styles.diaryIcon}>{e.icon}</Text>
                      <View style={styles.diaryBody}>
                        <Text style={styles.diaryText}>{e.text}</Text>
                        <Text style={styles.diaryAt}>{e.at}</Text>
                      </View>
                    </View>
                  ))}
                </ScrollView>
                <View style={styles.modalBtns}>
                  <TouchableOpacity style={styles.modalCancel} onPress={() => handleRelease(detail)}>
                    <Text style={styles.releaseText}>送走</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.modalSave} onPress={() => setDetail(null)}>
                    <Text style={styles.modalSaveText}>完成</Text>
                  </TouchableOpacity>
                </View>
              </>
            )}
          </View>
        </View>
      </Modal>

      {/* 装扮弹窗：从衣橱里挑装饰穿到宠物身上 */}
      <Modal visible={!!dressPet} transparent animationType="slide" onRequestClose={() => setDressPet(null)}>
        <View style={styles.modalMask}>
          <View style={styles.modal}>
            {dressPet && (
              <>
                <Text style={styles.modalTitle}>👗 给 {dressPet.name} 装扮</Text>
                <View style={styles.dressPreview}>
                  <PetBuddy pet={dressPet} size={130} showBubble />
                </View>
                <Text style={styles.walletInline}>🪙 金币池：{store.wallet}　·　衣橱 {store.owned.length} 件（点没买的去商店）</Text>
                {DECOR_SLOTS.map((s) => {
                  const wornId = dressPet.wear?.[s.key];
                  const ownedInSlot = DECORS.filter((d) => d.slot === s.key && store.owned.includes(d.id));
                  return (
                    <View key={s.key} style={styles.dressSection}>
                      <View style={styles.dressSectionHead}>
                        <Text style={styles.dressSectionLabel}>{s.label}（{s.pos}）</Text>
                        {wornId ? (
                          <TouchableOpacity onPress={() => void handleUnequip(dressPet, s.key)}>
                            <Text style={styles.takeOff}>脱下</Text>
                          </TouchableOpacity>
                        ) : null}
                      </View>
                      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                        <View style={styles.outfitRow}>
                          {ownedInSlot.length === 0 && (
                            <Text style={styles.noOwned}>还没买{ s.label }，去商店看看</Text>
                          )}
                          {ownedInSlot.map((d) => {
                            const active = wornId === d.id;
                            return (
                              <TouchableOpacity key={d.id}
                                style={[styles.outfitChip, active && styles.outfitChipActive]}
                                onPress={() => void handleEquip(dressPet, d)}>
                                <Text style={styles.outfitEmoji}>{d.emoji}</Text>
                              </TouchableOpacity>
                            );
                          })}
                        </View>
                      </ScrollView>
                    </View>
                  );
                })}
                <TouchableOpacity style={styles.modalSave} onPress={() => setDressPet(null)}>
                  <Text style={styles.modalSaveText}>完成</Text>
                </TouchableOpacity>
              </>
            )}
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
  walletCard: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#FFF6E8', marginHorizontal: 16, marginTop: 8, borderRadius: theme.radius.md, padding: 14, borderWidth: 1, borderColor: '#FFE0B2' },
  walletLeft: { flexDirection: 'row', alignItems: 'center' },
  walletEmoji: { fontSize: 28, marginRight: 10 },
  walletLabel: { fontSize: theme.font.md, fontWeight: '700', color: '#A96B20' },
  walletHint: { fontSize: 10, color: '#A96B20', marginTop: 3 },
  walletNum: { fontSize: 24, fontWeight: '800', color: '#A96B20' },
  emptyCard: { backgroundColor: theme.colors.card, marginHorizontal: 16, marginTop: 30, borderRadius: theme.radius.lg, padding: 32, alignItems: 'center', borderWidth: 1, borderColor: theme.colors.border },
  emptyEmoji: { fontSize: 52 },
  emptyTitle: { fontSize: theme.font.lg, fontWeight: '800', color: theme.colors.text, marginTop: 14 },
  emptyDesc: { fontSize: theme.font.sm, color: theme.colors.textSub, textAlign: 'center', marginTop: 8, lineHeight: 20 },
  emptyBtn: { backgroundColor: theme.colors.primary, borderRadius: 24, paddingVertical: 13, paddingHorizontal: 28, marginTop: 22 },
  emptyBtnText: { color: '#fff', fontWeight: '700', fontSize: theme.font.md },
  petCard: { backgroundColor: theme.colors.card, marginHorizontal: 16, marginTop: 14, borderRadius: theme.radius.md, padding: 16, borderWidth: 1, borderColor: theme.colors.border },
  petTop: { flexDirection: 'row', alignItems: 'center' },
  avatarRing: { width: 96, height: 96, borderRadius: 48, backgroundColor: theme.colors.primaryLight, alignItems: 'center', justifyContent: 'center', borderWidth: 2, marginRight: 6 },
  petInfo: { flex: 1, marginLeft: 8 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  petName: { fontSize: theme.font.lg, fontWeight: '800', color: theme.colors.text },
  rarityTag: { borderRadius: 8, paddingHorizontal: 7, paddingVertical: 2 },
  rarityText: { fontSize: 9, color: '#fff', fontWeight: '700' },
  petSpecies: { fontSize: 11, color: theme.colors.textSub, marginTop: 3 },
  expTrack: { height: 6, borderRadius: 3, backgroundColor: theme.colors.bg, marginTop: 8, overflow: 'hidden' },
  expFill: { position: 'absolute', left: 0, top: 0, height: 6, width: '100%', backgroundColor: 'rgba(255,92,138,0.12)' },
  expFillActive: { position: 'absolute', left: 0, top: 0, height: 6, backgroundColor: '#FF5C8A' },
  expText: { fontSize: 9, color: theme.colors.textSub, marginTop: 3 },
  bars: { marginTop: 14 },
  barRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 8 },
  barLabel: { width: 62, fontSize: theme.font.xs, color: theme.colors.text },
  barTrack: { flex: 1, height: 10, borderRadius: 5, backgroundColor: theme.colors.bg, overflow: 'hidden' },
  barFill: { height: 10, borderRadius: 5 },
  barNum: { width: 30, textAlign: 'right', fontSize: theme.font.xs, color: theme.colors.textSub },
  actions: { flexDirection: 'row', gap: 8, marginTop: 14 },
  actionBtn: { flex: 1, backgroundColor: theme.colors.primarySoft, borderRadius: 12, paddingVertical: 10, alignItems: 'center' },
  dressBtn: { backgroundColor: '#FFF0E0' },
  actionEmoji: { fontSize: 22 },
  actionText: { fontSize: theme.font.xs, color: theme.colors.text, marginTop: 2 },
  footNote: { flexDirection: 'row', alignItems: 'flex-start', marginHorizontal: 20, marginTop: 20, gap: 6 },
  footText: { flex: 1, fontSize: 11, color: theme.colors.textSub, lineHeight: 17 },
  modalMask: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', alignItems: 'center', padding: 20 },
  modal: { width: '100%', maxHeight: '88%', backgroundColor: theme.colors.card, borderRadius: theme.radius.lg, padding: 20 },
  modalTitle: { fontSize: theme.font.lg, fontWeight: '800', color: theme.colors.text, marginBottom: 8 },
  walletInline: { fontSize: theme.font.sm, color: '#A96B20', marginBottom: 6 },
  fieldLabel: { fontSize: theme.font.xs, color: theme.colors.textSub, marginBottom: 8, marginTop: 12 },
  speciesScroll: { maxHeight: 200 },
  speciesRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  speciesChip: { width: '22%', backgroundColor: theme.colors.bg, borderRadius: 12, paddingVertical: 8, alignItems: 'center', borderWidth: 2, borderColor: 'transparent', position: 'relative' },
  speciesChipActive: { borderColor: theme.colors.primary, backgroundColor: theme.colors.primarySoft },
  speciesChipDisabled: { opacity: 0.5 },
  speciesEmoji: { fontSize: 26 },
  speciesLabel: { fontSize: 10, color: theme.colors.textSub, marginTop: 2 },
  speciesLabelActive: { color: theme.colors.primary, fontWeight: '700' },
  tinyRarity: { width: 8, height: 8, borderRadius: 4, marginTop: 3 },
  speciesCost: { fontSize: 9, color: '#A96B20', marginTop: 2 },
  input: { backgroundColor: theme.colors.bg, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 12, fontSize: theme.font.md, color: theme.colors.text, borderWidth: 1, borderColor: theme.colors.border },
  modalBtns: { flexDirection: 'row', gap: 10, marginTop: 16 },
  modalCancel: { flex: 1, backgroundColor: theme.colors.bg, borderRadius: 12, paddingVertical: 13, alignItems: 'center' },
  modalCancelText: { color: theme.colors.textSub, fontWeight: '700' },
  modalSave: { backgroundColor: theme.colors.primary, borderRadius: 12, paddingVertical: 13, alignItems: 'center', marginTop: 14 },
  modalSaveText: { color: '#fff', fontWeight: '700' },
  detailTop: { flexDirection: 'row', alignItems: 'center' },
  detailAvatar: { width: 120, height: 120, borderRadius: 60, backgroundColor: theme.colors.primaryLight, alignItems: 'center', justifyContent: 'center', borderWidth: 2 },
  detailTopInfo: { flex: 1, marginLeft: 16 },
  detailMeta: { fontSize: theme.font.xs, color: theme.colors.textSub, marginBottom: 6 },
  inlineBtn: { alignSelf: 'flex-start', backgroundColor: theme.colors.primarySoft, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 7, marginTop: 6 },
  inlineBtnText: { fontSize: theme.font.sm, color: theme.colors.primary, fontWeight: '600' },
  diaryScroll: { maxHeight: 180, marginTop: 4 },
  diaryEmpty: { fontSize: theme.font.sm, color: theme.colors.textSub, textAlign: 'center', paddingVertical: 20 },
  diaryItem: { flexDirection: 'row', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: theme.colors.border },
  diaryIcon: { fontSize: 18, marginRight: 10 },
  diaryBody: { flex: 1 },
  diaryText: { fontSize: theme.font.sm, color: theme.colors.text },
  diaryAt: { fontSize: 10, color: theme.colors.textSub, marginTop: 2 },
  releaseText: { color: theme.colors.red, fontWeight: '700' },
  // 商店
  slotScroll: { marginTop: 4 },
  slotChip: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 16, backgroundColor: theme.colors.bg, marginRight: 8, borderWidth: 1, borderColor: theme.colors.border },
  slotChipActive: { backgroundColor: theme.colors.primary, borderColor: theme.colors.primary },
  slotChipText: { fontSize: theme.font.xs, color: theme.colors.textSub },
  slotChipTextActive: { color: '#fff', fontWeight: '700' },
  shopScroll: { maxHeight: 340, marginTop: 10 },
  shopGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  shopItem: { width: '30%', backgroundColor: theme.colors.bg, borderRadius: 14, paddingVertical: 12, alignItems: 'center', borderWidth: 1, borderColor: theme.colors.border },
  shopItemDisabled: { opacity: 0.55 },
  shopEmoji: { fontSize: 34 },
  shopName: { fontSize: theme.font.xs, color: theme.colors.text, marginTop: 4 },
  shopPrice: { fontSize: theme.font.xs, color: '#A96B20', fontWeight: '700', marginTop: 3 },
  shopPriceNo: { color: theme.colors.red },
  shopOwned: { fontSize: theme.font.xs, color: '#3CB37A', fontWeight: '700', marginTop: 3 },
  shopHint: { fontSize: 10, color: theme.colors.textSub, textAlign: 'center', marginTop: 10 },
  // 装扮
  dressPreview: { alignItems: 'center', justifyContent: 'center', paddingVertical: 8 },
  dressSection: { marginTop: 12 },
  dressSectionHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  dressSectionLabel: { fontSize: theme.font.xs, color: theme.colors.text, fontWeight: '700' },
  takeOff: { fontSize: theme.font.xs, color: theme.colors.red },
  outfitRow: { flexDirection: 'row', gap: 8, marginTop: 6, alignItems: 'center' },
  outfitChip: { width: 46, height: 46, borderRadius: 12, backgroundColor: theme.colors.bg, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: 'transparent' },
  outfitChipActive: { borderColor: theme.colors.primary, backgroundColor: theme.colors.primarySoft },
  outfitEmoji: { fontSize: 26 },
  noOwned: { fontSize: theme.font.xs, color: theme.colors.textSub },
});
