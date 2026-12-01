import React, { useEffect, useRef, useState } from 'react';
import {
  SafeAreaView, ScrollView, StyleSheet, View, Text, TouchableOpacity,
  TextInput, Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { theme } from '@/theme';
import {
  loadNotes, setMyWhisper, addWish, toggleWish, removeWish,
  syncNotesFromCloud, subscribeNotes, getIdentity, splitWhispers,
  type NotesData,
} from '@/lib/notes';
import { getDailyQuote, getRandomQuote, type Quote } from '@/lib/dailyQuotes';
import { getWeeklyTemplates, getWeekLabel } from '@/lib/whisperTemplates';

export default function NotesScreen() {
  const [data, setData] = useState<NotesData>({ whispers: {}, wishes: [] });
  const [myDraft, setMyDraft] = useState('');
  const [wishDraft, setWishDraft] = useState('');
  const [ids, setIds] = useState({ myId: '__me__', partnerId: '__partner__', partnerName: 'TA' });
  // 每日甜蜜语录：同一天两端一致，可手动换一条
  const [quote, setQuote] = useState<Quote>(() => getDailyQuote());
  // 悄悄话模板：每周自动换一批，进入页面时确定本周结果
  const [weeklySets] = useState(() => getWeeklyTemplates());
  const [weekLabel] = useState(() => getWeekLabel());
  const [showTemplates, setShowTemplates] = useState(false);
  const [templateKey, setTemplateKey] = useState(weeklySets[0].key);
  // 用户是否正在编辑我的纸条：编辑期间不允许云端回传覆盖输入框（防竞态丢字）
  const editingRef = useRef(false);

  useEffect(() => {
    let alive = true;

    // 展示数据（对方纸条 / 心愿）走云端，随时更新；
    // 但「我的纸条草稿」绝不被订阅回调覆盖——它只有本地权威，
    // 否则对方一次无关更新或云端旧数据回传，都会把刚写的内容冲掉。
    const applyData = (d: NotesData) => { if (alive) setData(d); };

    // 先读本地尽快显示
    loadNotes().then((local) => { if (alive) setData(local); }).catch(() => {});

    // 身份就绪后再统一初始化草稿：此时用真实 myId 取值，避免 __me__ 中间态把草稿设空。
    // effect 只跑一次（依赖 []），不再因 ids.myId 变化而重跑、重复覆盖。
    (async () => {
      try {
        const v = await getIdentity();
        if (!alive) return;
        setIds(v);
        const cloud = await syncNotesFromCloud(true).catch(() => null);
        if (!alive) return;
        const d: NotesData = cloud || await loadNotes().catch(() => ({ whispers: {}, wishes: [] }) as NotesData);
        setData(d);
        const mine = d.whispers[v.myId] || d.whispers['__me__'] || '';
        if (!editingRef.current) setMyDraft(mine);
      } catch {}
    })();

    const unsub = subscribeNotes(applyData);
    return () => { alive = false; try { unsub(); } catch {} };
  }, []);

  const { mine, theirs } = splitWhispers(data, ids.myId, ids.partnerId);

  const commitWhisper = async () => {
    const text = myDraft;
    editingRef.current = false;
    // 传已就绪的 myId：少一次 await，本地落库更早；卸载后 async 仍会跑完
    const hint = ids.myId && ids.myId !== '__me__' ? ids.myId : undefined;
    try { setData(await setMyWhisper(data, text, hint)); } catch {}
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
  const authorIsMe = (author: string) => author === ids.myId || author === '__me__' || author === '__legacy__';

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={styles.header}>
          <TouchableOpacity onPress={() => {
            // 返回前先保存草稿，避免正在输入时直接退出导致悄悄话丢失
            if (myDraft !== mine) void commitWhisper();
            router.back();
          }} style={styles.back}>
            <Ionicons name="chevron-back" size={24} color={theme.colors.text} />
          </TouchableOpacity>
          <Text style={styles.title}>我想对你说</Text>
          <View style={styles.back} />
        </View>

        {/* 今日甜蜜语录 */}
        <View style={[styles.paperCard, styles.quoteCard]}>
          <View style={[styles.tape, { backgroundColor: 'rgba(255,140,170,0.55)' }]} />
          <View style={styles.quoteHead}>
            <Text style={styles.quoteTitle}>🍬 今日甜蜜语录</Text>
            <View style={styles.quoteTag}>
              <Text style={styles.quoteTagText}>{quote.tag === '撩' ? '😳 有点撩' : '💗 超甜'}</Text>
            </View>
          </View>
          <Text style={styles.quoteText}>{quote.text}</Text>
          <View style={styles.quoteActions}>
            <TouchableOpacity style={styles.quoteBtn} onPress={() => setQuote(getRandomQuote(quote.text))} activeOpacity={0.7}>
              <Ionicons name="shuffle-outline" size={15} color={theme.colors.primary} />
              <Text style={styles.quoteBtnText}>换一条</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.quoteBtn, styles.quoteBtnSolid]}
              onPress={() => { editingRef.current = true; setMyDraft((prev) => (prev ? `${prev.trimEnd()}\n${quote.text}` : quote.text)); }}
              activeOpacity={0.7}
            >
              <Ionicons name="create-outline" size={15} color="#fff" />
              <Text style={[styles.quoteBtnText, styles.quoteBtnTextSolid]}>写进我的纸条</Text>
            </TouchableOpacity>
          </View>
          <Text style={styles.quoteHint}>每天自动换一句，你和 TA 看到的是同一条哦</Text>
        </View>

        {/* 悄悄话模板：多风格，一键写进纸条 */}
        <View style={styles.tplCard}>
          <TouchableOpacity style={styles.tplHead} onPress={() => setShowTemplates((v) => !v)} activeOpacity={0.8}>
            <View style={styles.tplHeadLeft}>
              <Text style={styles.tplTitle}>🎀 悄悄话模板</Text>
              <Text style={styles.tplSub}>{weekLabel} · 每周更新 5 条 · 挑一句改成你的</Text>
            </View>
            <Ionicons name={showTemplates ? 'chevron-up' : 'chevron-down'} size={20} color={theme.colors.primary} />
          </TouchableOpacity>

          {showTemplates && (
            <View style={styles.tplBody}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tplTabs}>
                {weeklySets.map((set) => (
                  <TouchableOpacity
                    key={set.key}
                    style={[styles.tplTab, templateKey === set.key && styles.tplTabActive]}
                    onPress={() => setTemplateKey(set.key)}
                    activeOpacity={0.8}
                  >
                    <Text style={[styles.tplTabText, templateKey === set.key && styles.tplTabTextActive]}>
                      {set.emoji} {set.name}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
              {(() => {
                const set = weeklySets.find((s) => s.key === templateKey) ?? weeklySets[0];
                return (
                  <View>
                    <Text style={styles.tplDesc}>{set.desc} · 点一句写进我的纸条</Text>
                    {set.lines.map((line, i) => (
                      <TouchableOpacity
                        key={i}
                        style={styles.tplLine}
                        onPress={() => {
                          editingRef.current = true;
                          setMyDraft((prev) => (prev ? `${prev.trimEnd()}\n${line}` : line));
                          setShowTemplates(false);
                        }}
                        activeOpacity={0.7}
                      >
                        <Text style={styles.tplLineText}>{line}</Text>
                        <Ionicons name="add-circle-outline" size={18} color={theme.colors.primary} />
                      </TouchableOpacity>
                    ))}
                  </View>
                );
              })()}
            </View>
          )}
        </View>

        {/* 我的纸条 */}
        <View style={[styles.paperCard, styles.myPaper]}>
          <View style={[styles.tape, { backgroundColor: 'rgba(255,180,205,0.6)' }]} />
          <Text style={styles.paperLabel}>💌 我写给 {ids.partnerName}</Text>
          <TextInput
            style={styles.paperInput}
            value={myDraft}
            onChangeText={(t) => { editingRef.current = true; setMyDraft(t); }}
            onBlur={() => { if (myDraft !== mine) void commitWhisper(); }}
            placeholder="写下只属于你们两个人的话…"
            placeholderTextColor={theme.colors.textSub}
            multiline
            textAlignVertical="top"
          />
          <Text style={styles.paperHint}>离开输入框自动保存 · 对方可见</Text>
        </View>

        {/* 对方的纸条 */}
        <View style={[styles.paperCard, styles.theirPaper]}>
          <View style={[styles.tape, { backgroundColor: 'rgba(255,210,120,0.6)' }]} />
          <Text style={[styles.paperLabel, { color: theme.colors.orange }]}>💝 {ids.partnerName} 写给我</Text>
          <View style={styles.theirContent}>
            {theirs ? (
              <Text style={styles.theirText}>{theirs}</Text>
            ) : (
              <Text style={styles.theirEmpty}>TA 还没写，等一等等于惊喜～</Text>
            )}
          </View>
          <Text style={styles.paperHint}>TA 写的内容会实时出现在这里</Text>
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
              <View style={styles.wishBody}>
                <Text style={[styles.wishText, w.done && styles.wishTextDone]}>{w.text}</Text>
                <Text style={[styles.wishAuthor, authorIsMe(w.author) ? styles.authorMe : styles.authorThem]}>
                  {authorIsMe(w.author) ? '我' : ids.partnerName}的心愿
                </Text>
              </View>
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
          <Text style={styles.footText}>两张纸条各自独立：你写的只有你看得到内容、对方看他写的；心愿清单两人共享，任一方添加或修改都会实时同步。</Text>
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
  paperCard: { backgroundColor: '#FFFDF5', marginHorizontal: 16, marginTop: 12, borderRadius: theme.radius.md, padding: 22, paddingTop: 30, borderWidth: 1, borderColor: '#F5E9C8', shadowColor: theme.colors.shadow, shadowOpacity: 1, shadowRadius: 10, elevation: 3 },
  myPaper: { backgroundColor: '#FFF5F8', borderColor: '#FFD9E4' },
  theirPaper: { backgroundColor: '#FFFCF3', borderColor: '#F5E6C0' },
  tape: { position: 'absolute', top: -12, left: '50%', marginLeft: -40, width: 80, height: 28, borderRadius: 4, transform: [{ rotate: '-3deg' }] },
  paperLabel: { fontSize: theme.font.md, fontWeight: '700', color: theme.colors.primary, marginBottom: 12 },
  paperInput: { fontSize: theme.font.md, color: theme.colors.text, lineHeight: 26, minHeight: 110, textAlignVertical: 'top' },
  theirContent: { minHeight: 80 },
  theirText: { fontSize: theme.font.md, color: theme.colors.text, lineHeight: 26 },
  theirEmpty: { fontSize: theme.font.sm, color: theme.colors.textSub, lineHeight: 24, fontStyle: 'italic' },
  paperHint: { fontSize: 11, color: theme.colors.textSub, marginTop: 10, textAlign: 'right' },
  quoteCard: { backgroundColor: '#FFF9F2', borderColor: '#FFE3CC', marginTop: 14 },
  quoteHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  quoteTitle: { fontSize: theme.font.md, fontWeight: '700', color: theme.colors.orange },
  quoteTag: { backgroundColor: theme.colors.primarySoft, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4 },
  quoteTagText: { fontSize: 11, color: theme.colors.primary, fontWeight: '700' },
  quoteText: { fontSize: theme.font.lg, color: theme.colors.text, lineHeight: 30, fontWeight: '600', minHeight: 60 },
  quoteActions: { flexDirection: 'row', gap: 10, marginTop: 14 },
  quoteBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, paddingVertical: 10, borderRadius: 12, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.card },
  quoteBtnSolid: { backgroundColor: theme.colors.primary, borderColor: theme.colors.primary },
  quoteBtnText: { fontSize: theme.font.sm, color: theme.colors.primary, fontWeight: '700' },
  quoteBtnTextSolid: { color: '#fff' },
  quoteHint: { fontSize: 11, color: theme.colors.textSub, marginTop: 10, textAlign: 'center' },
  tplCard: { backgroundColor: theme.colors.card, marginHorizontal: 16, marginTop: 14, borderRadius: theme.radius.md, padding: 14, borderWidth: 1, borderColor: theme.colors.border },
  tplHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  tplHeadLeft: { flex: 1 },
  tplTitle: { fontSize: theme.font.md, fontWeight: '700', color: theme.colors.text },
  tplSub: { fontSize: 11, color: theme.colors.textSub, marginTop: 2 },
  tplBody: { marginTop: 12 },
  tplTabs: { flexDirection: 'row', marginBottom: 12 },
  tplTab: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 18, borderWidth: 1, borderColor: theme.colors.border, marginRight: 8, backgroundColor: theme.colors.bg },
  tplTabActive: { backgroundColor: theme.colors.primary, borderColor: theme.colors.primary },
  tplTabText: { fontSize: theme.font.sm, color: theme.colors.textSub, fontWeight: '600' },
  tplTabTextActive: { color: '#fff' },
  tplDesc: { fontSize: 11, color: theme.colors.textSub, marginBottom: 8 },
  tplLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 10, paddingHorizontal: 12, borderRadius: 10, backgroundColor: theme.colors.primarySoft, marginBottom: 8 },
  tplLineText: { flex: 1, fontSize: theme.font.sm, color: theme.colors.text, marginRight: 8, lineHeight: 20 },
  wishCard: { backgroundColor: theme.colors.card, marginHorizontal: 16, marginTop: 16, borderRadius: theme.radius.md, padding: 16, borderWidth: 1, borderColor: theme.colors.border },
  wishHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  wishTitle: { fontSize: theme.font.md, fontWeight: '700', color: theme.colors.text },
  wishCount: { fontSize: theme.font.xs, color: theme.colors.primary },
  wishItem: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: theme.colors.border },
  checkBox: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: theme.colors.primary, alignItems: 'center', justifyContent: 'center', marginRight: 10 },
  wishBody: { flex: 1 },
  wishText: { fontSize: theme.font.md, color: theme.colors.text },
  wishTextDone: { color: theme.colors.textSub, textDecorationLine: 'line-through' },
  wishAuthor: { fontSize: 10, marginTop: 3 },
  authorMe: { color: theme.colors.primary },
  authorThem: { color: theme.colors.orange },
  wishDel: { padding: 6 },
  wishEmpty: { fontSize: theme.font.sm, color: theme.colors.textSub, textAlign: 'center', paddingVertical: 20 },
  wishAddRow: { flexDirection: 'row', gap: 8, marginTop: 14 },
  wishInput: { flex: 1, backgroundColor: theme.colors.bg, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: theme.font.md, color: theme.colors.text, borderWidth: 1, borderColor: theme.colors.border },
  wishAddBtn: { width: 46, height: 46, borderRadius: 12, backgroundColor: theme.colors.primary, alignItems: 'center', justifyContent: 'center' },
  footNote: { flexDirection: 'row', alignItems: 'flex-start', marginHorizontal: 20, marginTop: 24, gap: 6 },
  footText: { flex: 1, fontSize: 11, color: theme.colors.textSub, lineHeight: 17 },
});
