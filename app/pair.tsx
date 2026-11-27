import React, { useEffect, useState } from 'react';
import {
  SafeAreaView,
  ScrollView,
  StyleSheet,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  Clipboard,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { theme } from '@/theme';
import { getMyProfile, getPartnerProfile, pairWithCode } from '@/lib/supabase';
import { usePartner } from '@/hooks/usePartner';
import { savePartnerMeta } from '@/lib/session';

export default function PairScreen() {
  const { partner, partnerId, reloadProfile, syncOnPair } = usePartner();
  const [myCode, setMyCode] = useState<string>('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getMyProfile().then((p) => setMyCode(p?.pairing_code ?? '')).catch(() => {});
    // 进入配对页时主动重新拉取资料：若对方刚用我的邀请码绑定了我，
    // 这里能立刻同步过来，界面显示「已绑定」而不是让 TA 重复输入。
    void reloadProfile();
  }, [reloadProfile]);

  const handleCopy = async () => {
    await Clipboard.setString(myCode);
    Alert.alert('已复制', '把邀请码发给伴侣，让 TA 在 APP 里输入即可绑定');
  };

  const handlePair = async () => {
    if (code.trim().length < 6) {
      Alert.alert('请输入 6 位邀请码');
      return;
    }
    setBusy(true);
    try {
      const newPartnerId = await pairWithCode(code);
      const p = await getPartnerProfile(newPartnerId);
      await savePartnerMeta(p?.display_name ?? 'TA', p?.avatar_emoji ?? '❤️');
      await reloadProfile();
      // 立即双向同步：强制上报自己 + 多次重读对方位置，双方不用等 30 秒或重开就能互见
      void syncOnPair();
      Alert.alert('配对成功 💕', '正在同步位置，几秒后回到首页即可看到对方', [
        { text: '知道了', onPress: () => router.back() },
      ]);
    } catch (e: any) {
      const msg = e.message ?? '请稍后重试';
      // 「已经绑定」说明服务端其实已经配对好了（通常是对方刚用我的码绑了我）。
      // 此时重新拉取资料同步界面，并提示用户无需再操作。
      if (msg.includes('已经') || msg.includes('绑定') || msg.includes('ALREADY')) {
        void reloadProfile();
        Alert.alert('你们已经绑定啦 💕', '资料已自动同步，返回首页即可看到对方位置', [
          { text: '返回首页', onPress: () => router.back() },
        ]);
      } else {
        Alert.alert('配对失败', msg);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <TouchableOpacity style={styles.back} onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={24} color={theme.colors.text} />
        </TouchableOpacity>

        <View style={styles.hero}>
          <Text style={styles.heroEmoji}>🔑</Text>
          <Text style={styles.heroTitle}>用邀请码绑定伴侣</Text>
          <Text style={styles.heroSub}>双方输入对方的邀请码即可互相绑定，不需要手机号</Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>你的邀请码</Text>
          <Text style={styles.hint}>把它发给伴侣，让 TA 在下面输入</Text>
          <View style={styles.codeBox}>
            <Text style={styles.code}>{myCode || '------'}</Text>
            <TouchableOpacity style={styles.copyBtn} onPress={handleCopy} disabled={!myCode}>
              <Ionicons name="copy-outline" size={16} color={theme.colors.primary} />
              <Text style={styles.copyText}>复制</Text>
            </TouchableOpacity>
          </View>
        </View>

        {partnerId && (
          <View style={styles.boundCard}>
            <Ionicons name="checkmark-circle" size={20} color={theme.colors.green} />
            <Text style={styles.boundText}>
              已与 {partner?.display_name ?? '伴侣'} {partner?.avatar_emoji ?? '❤️'} 绑定
            </Text>
          </View>
        )}

        <View style={styles.card}>
          <Text style={styles.cardTitle}>输入伴侣的邀请码</Text>
          <TextInput
            style={styles.input}
            placeholder="6 位邀请码"
            placeholderTextColor={theme.colors.textSub}
            value={code}
            onChangeText={(v) => setCode(v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={6}
          />
          <TouchableOpacity style={styles.button} onPress={handlePair} disabled={busy || !!partnerId}>
            {busy ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.buttonText}>{partnerId ? '已绑定，无需重复' : '确认绑定'}</Text>
            )}
          </TouchableOpacity>
        </View>

        <Text style={styles.note}>
          提示：为保证隐私，每位用户只能绑定一位伴侣。如需更换，请到「设置」中先解除绑定。
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.bg },
  scroll: { paddingBottom: 40 },
  back: { padding: 16, width: 56 },
  hero: { alignItems: 'center', paddingVertical: 18 },
  heroEmoji: { fontSize: 44 },
  heroTitle: { fontSize: theme.font.xl, fontWeight: '800', color: theme.colors.text, marginTop: 10 },
  heroSub: {
    fontSize: theme.font.sm,
    color: theme.colors.textSub,
    textAlign: 'center',
    marginTop: 8,
    paddingHorizontal: 36,
    lineHeight: 20,
  },
  card: {
    backgroundColor: theme.colors.card,
    borderRadius: theme.radius.lg,
    padding: 20,
    marginHorizontal: 16,
    marginTop: 16,
  },
  cardTitle: { fontSize: theme.font.md, fontWeight: '700', color: theme.colors.text },
  hint: { fontSize: theme.font.xs, color: theme.colors.textSub, marginTop: 4 },
  codeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: theme.colors.primarySoft,
    borderRadius: theme.radius.md,
    paddingHorizontal: 18,
    paddingVertical: 14,
    marginTop: 14,
  },
  code: {
    fontSize: 32,
    fontWeight: '800',
    letterSpacing: 6,
    color: theme.colors.primary,
  },
  copyBtn: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  copyText: { color: theme.colors.primary, fontSize: theme.font.sm, fontWeight: '600' },
  input: {
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.md,
    paddingVertical: 14,
    paddingHorizontal: 16,
    fontSize: 24,
    fontWeight: '700',
    letterSpacing: 8,
    textAlign: 'center',
    color: theme.colors.text,
    marginTop: 16,
    backgroundColor: theme.colors.bg,
  },
  button: {
    backgroundColor: theme.colors.primary,
    borderRadius: 26,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 16,
  },
  buttonText: { color: '#fff', fontSize: theme.font.md, fontWeight: '700' },
  boundCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EAF8F0',
    marginHorizontal: 16,
    marginTop: 16,
    padding: 14,
    borderRadius: theme.radius.md,
  },
  boundText: { color: theme.colors.green, fontWeight: '600', marginLeft: 8 },
  note: {
    fontSize: 11,
    color: theme.colors.textSub,
    textAlign: 'center',
    marginHorizontal: 30,
    marginTop: 20,
    lineHeight: 18,
  },
});
