import React, { useEffect, useState } from 'react';
import {
  SafeAreaView,
  ScrollView,
  StyleSheet,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { theme } from '@/theme';
import { usePartner } from '@/hooks/usePartner';
import {
  getAccountInfo,
  linkEmailToAccount,
  finishEmailLink,
  signInWithEmail,
  updatePassword,
  signOutToAnonymous,
  type AccountInfo,
} from '@/lib/account';
import { isDemoMode } from '@/lib/demo';

type Mode = 'link' | 'login';

export default function AccountScreen() {
  const { reloadProfile } = usePartner();
  const [info, setInfo] = useState<AccountInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<Mode>('link');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [busy, setBusy] = useState(false);
  const demo = isDemoMode();

  const load = async () => {
    setLoading(true);
    try {
      setInfo(demo
        ? { userId: 'demo', email: null, isAnonymous: true, isEmailLinked: false, emailVerified: false }
        : await getAccountInfo());
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const submit = async () => {
    if (!email.trim()) { Alert.alert('请填写邮箱'); return; }
    if (!email.includes('@')) { Alert.alert('邮箱格式不正确'); return; }
    if (password.length < 6) { Alert.alert('密码至少 6 位'); return; }
    if (mode === 'link' && password !== confirmPwd) { Alert.alert('两次密码不一致'); return; }
    if (demo) { Alert.alert('演示模式', '配置 Supabase 后即可使用账号功能'); return; }

    setBusy(true);
    try {
      if (mode === 'link') {
        // 第一步：只关联邮箱并发送确认邮件（不设密码，避免报错）
        await linkEmailToAccount(email, password);
        Alert.alert(
          '验证邮件已发送',
          `已向 ${email.trim()} 发送确认邮件。请去邮箱点开确认链接，然后回来点「我已确认，完成绑定」。\n\n如果点开链接后浏览器显示空白或打不开，不用管它——邮箱已经验证成功了，直接回到 APP 点「我已确认，完成绑定」即可。\n\n注意：免费服务每小时只发 2 封邮件，若提示发送过多请等 1 小时后再试。`,
          [
            { text: '稍后处理' },
            { text: '我已确认，完成绑定', onPress: () => void doFinishLink() },
          ],
        );
      } else {
        await signInWithEmail(email, password);
        await reloadProfile();
        // v97：先恢复云端已有数据，再把当前本地数据回传一次（双向同步）。
        // 旧逻辑只拉取：若云端为空，永远不会有数据；回传一次即可自愈。
        void import('@/lib/cloudBackup').then(async (m) => {
          await m.restoreFromCloud(true).catch(() => false);
          await m.backupToCloud().catch(() => false);
        });
        Alert.alert('登录成功', '已恢复你的账号数据', [
          { text: '好的', onPress: () => void load() },
        ]);
      }
    } catch (e: any) {
      if (e?.code === 'EMAIL_ALREADY_REGISTERED' && mode === 'link') {
        Alert.alert(
          '这个邮箱已经注册过',
          `${e.message}\n\n要现在切到「已有账号登录」吗？`,
          [
            { text: '我再想想', style: 'cancel' },
            {
              text: '去登录',
              onPress: () => {
                setMode('login');
                setPassword('');
                setConfirmPwd('');
              },
            },
          ],
        );
      } else {
        Alert.alert('操作失败', e.message ?? '请稍后重试');
      }
    } finally {
      setBusy(false);
    }
  };

  // 邮箱确认后完成绑定第二步：设置密码、升级为正式账号
  const doFinishLink = async () => {
    setBusy(true);
    try {
      const r = await finishEmailLink();
      if (r.done) {
        await reloadProfile();
        // v96：账号固定后立刻把当前本地数据备份到云端，作为日后恢复的基线
        void import('@/lib/cloudBackup').then((m) => m.backupToCloud()).catch(() => {});
        Alert.alert('绑定完成 ✓', r.message, [{ text: '好的', onPress: () => void load() }]);
      } else {
        Alert.alert('还没确认', r.message);
      }
    } catch (e: any) {
      Alert.alert('操作失败', e.message ?? '请稍后重试');
    } finally {
      setBusy(false);
    }
  };

  const handleChangePassword = () => {
    if (password.length < 6) { Alert.alert('新密码至少 6 位'); return; }
    if (password !== confirmPwd) { Alert.alert('两次密码不一致'); return; }
    setBusy(true);
    (async () => {
      try {
        await updatePassword(password);
        Alert.alert('已修改', '密码更新成功');
        setPassword(''); setConfirmPwd('');
      } catch (e: any) {
        Alert.alert('修改失败', e.message);
      } finally {
        setBusy(false);
      }
    })();
  };

  const handleSignOut = () => {
    Alert.alert('退出登录', '退出后会回到临时账号状态，数据仍保存在云端，重新登录即可恢复。确定退出吗？', [
      { text: '取消' },
      {
        text: '确定退出',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          try {
            await signOutToAnonymous();
            await reloadProfile();
            await load();
          } catch (e: any) {
            Alert.alert('退出失败', e.message);
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.center}>
        <ActivityIndicator size="large" color={theme.colors.primary} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()} style={styles.back}>
            <Ionicons name="chevron-back" size={24} color={theme.colors.text} />
          </TouchableOpacity>
          <Text style={styles.title}>账号与数据</Text>
          <View style={styles.back} />
        </View>

        <View style={styles.heroCard}>
          <View style={styles.heroIcon}>
            <Ionicons name="shield-checkmark" size={30} color={theme.colors.primary} />
          </View>
          <Text style={styles.heroTitle}>{info?.isEmailLinked ? '数据已安全保存' : '给数据上个保险'}</Text>
          <Text style={styles.heroDesc}>
            {info?.isEmailLinked
              ? `已绑定邮箱 ${info.email}。卸载 APP 后用这个邮箱登录，配对、位置、停留记录都还在。`
              : '当前是临时账号，卸载 APP 后数据会丢失。绑定邮箱后，无论换手机还是重装，登录即可找回全部数据。'}
          </Text>
        </View>

        {info?.isEmailLinked ? (
          <>
            <View style={styles.infoCard}>
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>当前账号</Text>
                <Text style={styles.infoValue}>{info.email}</Text>
              </View>
              <View style={styles.infoRow}>
                <Text style={styles.infoLabel}>账号状态</Text>
                <View style={styles.badge}><Text style={styles.badgeText}>{info.emailVerified ? '已保存 ✓' : '待邮箱确认'}</Text></View>
              </View>
            </View>

            {!info.emailVerified && (
              <TouchableOpacity style={styles.btnOutlineWide} onPress={doFinishLink} disabled={busy}>
                <Ionicons name="checkmark-done-outline" size={18} color={theme.colors.primary} />
                <Text style={styles.btnOutlineText}>{busy ? '处理中…' : '我已点开确认邮件，完成绑定'}</Text>
              </TouchableOpacity>
            )}

            {info.emailVerified && (
              <>
            <Text style={styles.section}>修改密码</Text>
            <View style={styles.formCard}>
              <TextInput
                style={styles.input}
                value={password}
                onChangeText={setPassword}
                placeholder="新密码（至少 6 位）"
                placeholderTextColor={theme.colors.textSub}
                secureTextEntry
              />
              <TextInput
                style={styles.input}
                value={confirmPwd}
                onChangeText={setConfirmPwd}
                placeholder="再次输入新密码"
                placeholderTextColor={theme.colors.textSub}
                secureTextEntry
              />
              <TouchableOpacity style={styles.btnOutline} onPress={handleChangePassword} disabled={busy}>
                <Text style={styles.btnOutlineText}>更新密码</Text>
              </TouchableOpacity>
            </View>
              </>
            )}

            <TouchableOpacity style={styles.btnDanger} onPress={handleSignOut} disabled={busy}>
              <Ionicons name="log-out-outline" size={18} color={theme.colors.red} />
              <Text style={styles.btnDangerText}>退出登录</Text>
            </TouchableOpacity>
          </>
        ) : (
          <>
            <View style={styles.tabs}>
              <TouchableOpacity
                style={[styles.tab, mode === 'link' && styles.tabActive]}
                onPress={() => { setMode('link'); setPassword(''); setConfirmPwd(''); }}
              >
                <Text style={[styles.tabText, mode === 'link' && styles.tabTextActive]}>绑定邮箱保数据</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.tab, mode === 'login' && styles.tabActive]}
                onPress={() => { setMode('login'); setPassword(''); setConfirmPwd(''); }}
              >
                <Text style={[styles.tabText, mode === 'login' && styles.tabTextActive]}>已有账号登录</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.formCard}>
              <Text style={styles.formHint}>
                {mode === 'link'
                  ? '填写邮箱和密码，把当前数据永久绑定到这个邮箱。以后重装 APP 登录即可恢复。'
                  : '卸载重装后，用当初绑定的邮箱密码登录，数据全部回来。'}
              </Text>
              <TextInput
                style={styles.input}
                value={email}
                onChangeText={setEmail}
                placeholder="你的邮箱"
                placeholderTextColor={theme.colors.textSub}
                autoCapitalize="none"
                keyboardType="email-address"
              />
              <TextInput
                style={styles.input}
                value={password}
                onChangeText={setPassword}
                placeholder={mode === 'link' ? '设置密码（至少 6 位）' : '密码'}
                placeholderTextColor={theme.colors.textSub}
                secureTextEntry
              />
              {mode === 'link' && (
                <TextInput
                  style={styles.input}
                  value={confirmPwd}
                  onChangeText={setConfirmPwd}
                  placeholder="再次输入密码"
                  placeholderTextColor={theme.colors.textSub}
                  secureTextEntry
                />
              )}
              <TouchableOpacity style={styles.btnPrimary} onPress={submit} disabled={busy}>
                {busy ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <Text style={styles.btnPrimaryText}>
                    {mode === 'link' ? '绑定并保存数据' : '登录并恢复数据'}
                  </Text>
                )}
              </TouchableOpacity>
            </View>

            {mode === 'link' && (
              <View style={styles.tipCard}>
                <Ionicons name="information-circle-outline" size={17} color={theme.colors.blue} />
                <Text style={styles.tipText}>
                  绑定不会丢失现有配对关系。你的伴侣无需任何操作，你们的连接保持不变。
                </Text>
              </View>
            )}
          </>
        )}

        <Text style={styles.about}>数据保存在云端服务器，仅你们两人可见</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.bg },
  scroll: { paddingBottom: 40 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingTop: 10, paddingBottom: 14 },
  back: { width: 44, alignItems: 'center' },
  title: { fontSize: theme.font.lg, fontWeight: '700', color: theme.colors.text },
  heroCard: {
    backgroundColor: theme.colors.primarySoft, borderRadius: theme.radius.lg,
    padding: 20, marginHorizontal: 16, marginBottom: 18, alignItems: 'center',
  },
  heroIcon: {
    width: 60, height: 60, borderRadius: 30, backgroundColor: theme.colors.white,
    alignItems: 'center', justifyContent: 'center', marginBottom: 14,
  },
  heroTitle: { fontSize: theme.font.lg, fontWeight: '800', color: theme.colors.text },
  heroDesc: { fontSize: theme.font.sm, color: theme.colors.textSub, textAlign: 'center', lineHeight: 21, marginTop: 8 },
  tabs: { flexDirection: 'row', marginHorizontal: 16, backgroundColor: theme.colors.card, borderRadius: theme.radius.md, padding: 4, marginBottom: 12 },
  tab: { flex: 1, paddingVertical: 11, alignItems: 'center', borderRadius: 12 },
  tabActive: { backgroundColor: theme.colors.primary },
  tabText: { fontSize: theme.font.sm, color: theme.colors.textSub, fontWeight: '600' },
  tabTextActive: { color: '#fff' },
  formCard: { backgroundColor: theme.colors.card, borderRadius: theme.radius.md, padding: 16, marginHorizontal: 16 },
  formHint: { fontSize: theme.font.xs, color: theme.colors.textSub, lineHeight: 18, marginBottom: 12 },
  input: {
    borderWidth: 1, borderColor: theme.colors.border, borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 12, color: theme.colors.text,
    backgroundColor: theme.colors.bg, marginBottom: 10, fontSize: theme.font.md,
  },
  btnPrimary: { backgroundColor: theme.colors.primary, borderRadius: 24, paddingVertical: 14, alignItems: 'center', marginTop: 4 },
  btnPrimaryText: { color: '#fff', fontWeight: '700', fontSize: theme.font.md },
  btnOutline: { borderWidth: 1, borderColor: theme.colors.primary, borderRadius: 24, paddingVertical: 12, alignItems: 'center', marginTop: 4 },
  btnOutlineWide: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderWidth: 1, borderColor: theme.colors.primary, borderRadius: 24, paddingVertical: 12, marginHorizontal: 16, marginBottom: 8 },
  btnOutlineText: { color: theme.colors.primary, fontWeight: '700' },
  infoCard: { backgroundColor: theme.colors.card, borderRadius: theme.radius.md, padding: 16, marginHorizontal: 16, marginBottom: 18 },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10 },
  infoLabel: { fontSize: theme.font.sm, color: theme.colors.textSub },
  infoValue: { fontSize: theme.font.sm, color: theme.colors.text, fontWeight: '600', maxWidth: '65%' },
  badge: { backgroundColor: '#E8F7EF', paddingHorizontal: 12, paddingVertical: 5, borderRadius: 12 },
  badgeText: { color: theme.colors.green, fontSize: theme.font.xs, fontWeight: '700' },
  section: { fontSize: theme.font.sm, fontWeight: '700', color: theme.colors.primary, marginHorizontal: 18, marginBottom: 8 },
  btnDanger: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginHorizontal: 16, marginTop: 22, paddingVertical: 13, borderRadius: theme.radius.md, borderWidth: 1, borderColor: '#FFD6DC', backgroundColor: '#FFF5F6', gap: 6 },
  btnDangerText: { color: theme.colors.red, fontWeight: '600' },
  tipCard: { flexDirection: 'row', alignItems: 'flex-start', marginHorizontal: 16, marginTop: 14, backgroundColor: '#EEF4FF', borderRadius: theme.radius.md, padding: 12 },
  tipText: { flex: 1, marginLeft: 8, fontSize: theme.font.xs, color: '#4A6FA5', lineHeight: 17 },
  about: { textAlign: 'center', color: theme.colors.textSub, fontSize: 11, marginTop: 28 },
});
