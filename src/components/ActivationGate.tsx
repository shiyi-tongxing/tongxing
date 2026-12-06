import React from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator,
  ScrollView, KeyboardAvoidingView, Platform,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { checkActivation, redeemActivationCode, REDEEM_ERROR_TEXT } from '@/lib/activation';

/**
 * v82 服务端激活码闸门。
 * 包住整个 AppShell：未激活时只显示本界面，激活后才渲染真正的 APP。
 * 老用户由服务端自动豁免，无感升级；新设备必须输入激活码。
 */
export default function ActivationGate({ children }: { children: React.ReactNode }) {
  const [checking, setChecking] = React.useState(true);
  const [active, setActive] = React.useState(false);
  const [code, setCode] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [copiedQQ, setCopiedQQ] = React.useState(false);
  const [offline, setOffline] = React.useState(false);
  // v100：登录入口内嵌到闸门页，避免 router 跳转被闸门挡住导致卡死
  const [showLogin, setShowLogin] = React.useState(false);
  const [loginEmail, setLoginEmail] = React.useState('');
  const [loginPwd, setLoginPwd] = React.useState('');
  const [loginBusy, setLoginBusy] = React.useState(false);
  const [loginErr, setLoginErr] = React.useState('');

  const copyQQ = async () => {
    try {
      await Clipboard.setStringAsync('29333039');
      setCopiedQQ(true);
      setTimeout(() => setCopiedQQ(false), 1800);
    } catch {}
  };

  React.useEffect(() => {
    let alive = true;
    // 超时兜底：网络差时 supabase RPC 可能长时间挂起不返回，promise 既不 resolve
    // 也不 reject，finally 也等不到 → 8 秒后强制结束验证，显示激活页（可重试）。
    const timer = setTimeout(() => {
      if (!alive) return;
      setActive(false);
      setOffline(true);
      setChecking(false);
    }, 8000);
    // finally 必须无条件结束 checking：checkActivation 内部任何未捕获异常都不能
    // 让界面永远卡在「正在验证授权」。
    void checkActivation()
      .then((res) => {
        if (!alive) return;
        setActive(res.active);
        setOffline(res.reason === 'offline');
        setChecking(false);
      })
      .catch(() => {
        if (!alive) return;
        setActive(false);
        setChecking(false);
      })
      .finally(() => {
        if (alive) clearTimeout(timer);
      });
    return () => { alive = false; clearTimeout(timer); };
  }, []);

  const doRedeem = async () => {
    if (busy) return;
    setError('');
    setBusy(true);
    const res = await redeemActivationCode(code);
    setBusy(false);
    if (res.ok) {
      setActive(true);
    } else {
      setError(REDEEM_ERROR_TEXT[res.reason] ?? '激活失败，请重试');
    }
  };

  // v100：闸门页内直接用邮箱登录恢复账号。
  // 旧版 router.push('/account') 会被本闸门挡死（未激活时不渲染 Stack），
  // 导致一登录就回到激活页。这里登录后就地重新校验激活状态并放行。
  const doLogin = async () => {
    if (loginBusy) return;
    setLoginErr('');
    if (!loginEmail.includes('@')) { setLoginErr('请填写正确的邮箱'); return; }
    if (loginPwd.length < 6) { setLoginErr('密码至少 6 位'); return; }
    setLoginBusy(true);
    try {
      const { signInWithEmail } = await import('@/lib/account');
      await signInWithEmail(loginEmail.trim(), loginPwd);
      // 账号已切换为邮箱账号，重新查服务端激活状态（激活码绑在账号上）
      const res = await checkActivation();
      if (res.active) {
        // 恢复云端数据后放行进入首页
        void import('@/lib/cloudBackup').then((m) => m.restoreFromCloud(true)).catch(() => false);
        setActive(true);
        setOffline(false);
      } else {
        setLoginErr('该邮箱账号尚未激活，请确认是否用当初绑定的邮箱登录');
      }
    } catch (e: any) {
      setLoginErr(e?.message ?? '登录失败，请检查邮箱和密码后重试');
    } finally {
      setLoginBusy(false);
    }
  };

  if (checking) {
    return (
      <View style={[styles.screen, styles.center]}>
        <ActivityIndicator size="large" color="#FF5C8A" />
        <Text style={styles.checkingText}>正在验证授权…</Text>
      </View>
    );
  }

  if (active) return <>{children}</>;

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={styles.hero}>
          <Text style={styles.logo}>同行</Text>
          <View style={styles.lockBadge}>
            <Text style={styles.lockIcon}>🔒</Text>
          </View>
          <Text style={styles.title}>请输入激活码</Text>
          <Text style={styles.subtitle}>
            {`本软件采用一码一授权，一个激活码可供一对情侣的两台设备使用。\n激活码随购买后由卖家提供。`}
          </Text>
        </View>

        {offline && (
          <View style={styles.offlineBox}>
            <Text style={styles.offlineText}>
              当前连接不到授权服务器，请检查网络后重试；若你已激活过，联网后会自动恢复。
            </Text>
          </View>
        )}

        {!showLogin ? (
          <View style={styles.card}>
            <Text style={styles.label}>激活码</Text>
            <TextInput
              style={styles.input}
              placeholder="例如 TX-AB3D7K9Q"
              placeholderTextColor="#C9A8B6"
              value={code}
              onChangeText={(t) => { setCode(t.toUpperCase()); setError(''); }}
              autoCapitalize="characters"
              autoCorrect={false}
              editable={!busy}
              returnKeyType="go"
              onSubmitEditing={doRedeem}
            />
            {!!error && <Text style={styles.error}>{error}</Text>}

            <TouchableOpacity
              style={[styles.button, busy && styles.buttonDisabled]}
              onPress={doRedeem}
              disabled={busy || !code.trim()}
              activeOpacity={0.85}
            >
              {busy ? (
                <ActivityIndicator color="#fff" size="small" />
              ) : (
                <Text style={styles.buttonText}>激 活</Text>
              )}
            </TouchableOpacity>

            <Text style={styles.hint}>
              激活成功后，同一激活码可在对象手机上再激活一次（共 2 台）。
            </Text>
          </View>
        ) : (
          <View style={styles.card}>
            <Text style={styles.label}>邮箱</Text>
            <TextInput
              style={styles.input}
              placeholder="当初绑定的邮箱"
              placeholderTextColor="#C9A8B6"
              value={loginEmail}
              onChangeText={(t) => { setLoginEmail(t); setLoginErr(''); }}
              autoCapitalize="none"
              keyboardType="email-address"
              autoCorrect={false}
              editable={!loginBusy}
            />
            <Text style={[styles.label, { marginTop: 14 }]}>密码</Text>
            <TextInput
              style={styles.input}
              placeholder="密码"
              placeholderTextColor="#C9A8B6"
              value={loginPwd}
              onChangeText={(t) => { setLoginPwd(t); setLoginErr(''); }}
              secureTextEntry
              editable={!loginBusy}
              returnKeyType="go"
              onSubmitEditing={doLogin}
            />
            {!!loginErr && <Text style={styles.error}>{loginErr}</Text>}

            <TouchableOpacity
              style={[styles.button, loginBusy && styles.buttonDisabled]}
              onPress={doLogin}
              disabled={loginBusy || !loginEmail.trim() || !loginPwd}
              activeOpacity={0.85}
            >
              {loginBusy ? (
                <ActivityIndicator color="#fff" size="small" />
              ) : (
                <Text style={styles.buttonText}>登录并恢复</Text>
              )}
            </TouchableOpacity>

            <TouchableOpacity onPress={() => { setShowLogin(false); setLoginErr(''); }} activeOpacity={0.7}>
              <Text style={styles.hint}>← 返回输入激活码</Text>
            </TouchableOpacity>
          </View>
        )}

        <View style={styles.foot}>
          {/* v100：改为内嵌登录表单，不再 router 跳转（跳转会被本闸门挡住） */}
          {!showLogin && (
            <>
              <TouchableOpacity
                style={styles.loginBtn}
                onPress={() => setShowLogin(true)}
                activeOpacity={0.8}
              >
                <Text style={styles.loginBtnText}>已有账号？用邮箱登录恢复</Text>
              </TouchableOpacity>
              <Text style={styles.loginTip}>之前绑定过邮箱的，用邮箱登录即可自动恢复激活，无需重输激活码</Text>
            </>
          )}
          <Text style={styles.footText}>还没有激活码？购买后联系卖家获取</Text>
          <TouchableOpacity
            onPress={() => { void copyQQ(); }}
            activeOpacity={0.7}
          >
            <Text style={styles.footLink}>
              {copiedQQ ? '✓ QQ 已复制：29333039' : '联系 QQ：29333039（点此复制）'}
            </Text>
          </TouchableOpacity>
          <Text style={styles.footTip}>请勿共享激活码，一个码仅供一对情侣使用</Text>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#FFF8FA' },
  center: { justifyContent: 'center', alignItems: 'center' },
  checkingText: { marginTop: 16, color: '#9B6B7B', fontSize: 14 },
  scroll: { flexGrow: 1, paddingHorizontal: 28, paddingTop: 64, paddingBottom: 40 },
  hero: { alignItems: 'center', marginBottom: 32 },
  logo: { fontSize: 30, fontWeight: '800', color: '#FF5C8A', letterSpacing: 2 },
  lockBadge: {
    marginTop: 18, width: 76, height: 76, borderRadius: 38,
    backgroundColor: '#FFE4EC', justifyContent: 'center', alignItems: 'center',
  },
  lockIcon: { fontSize: 36 },
  title: { marginTop: 20, fontSize: 22, fontWeight: '700', color: '#3A2A30' },
  subtitle: {
    marginTop: 10, fontSize: 13, color: '#9B6B7B', lineHeight: 21, textAlign: 'center',
  },
  card: {
    backgroundColor: '#fff', borderRadius: 18, padding: 22,
    shadowColor: '#FF5C8A', shadowOpacity: 0.08, shadowRadius: 16, elevation: 3,
  },
  label: { fontSize: 13, fontWeight: '600', color: '#7A5560', marginBottom: 10 },
  input: {
    height: 52, borderWidth: 1.5, borderColor: '#FFD3DF', borderRadius: 12,
    paddingHorizontal: 16, fontSize: 18, fontWeight: '700', color: '#3A2A30',
    letterSpacing: 1.5, backgroundColor: '#FFF9FB',
  },
  error: { marginTop: 10, color: '#E5484D', fontSize: 13 },
  offlineBox: {
    backgroundColor: '#FFF3D6', borderRadius: 12, padding: 12, marginBottom: 16,
    borderWidth: 1, borderColor: '#FFE0A3',
  },
  offlineText: { color: '#9A6B1F', fontSize: 12, lineHeight: 18 },
  button: {
    marginTop: 18, height: 50, borderRadius: 12, backgroundColor: '#FF5C8A',
    justifyContent: 'center', alignItems: 'center',
  },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { color: '#fff', fontSize: 16, fontWeight: '700', letterSpacing: 4 },
  hint: { marginTop: 14, fontSize: 12, color: '#B08A97', lineHeight: 18, textAlign: 'center' },
  foot: { marginTop: 36, alignItems: 'center' },
  loginBtn: {
    marginTop: 4, marginBottom: 8, paddingVertical: 12, paddingHorizontal: 22,
    borderRadius: 12, borderWidth: 1.5, borderColor: '#FF5C8A', backgroundColor: '#FFF0F4',
  },
  loginBtnText: { color: '#FF5C8A', fontSize: 14, fontWeight: '700' },
  loginTip: { fontSize: 11, color: '#B08A97', textAlign: 'center', lineHeight: 17, marginBottom: 18 },
  footText: { fontSize: 12, color: '#C0A0AC' },
  footLink: { marginTop: 10, fontSize: 14, fontWeight: '600', color: '#FF5C8A' },
  footTip: { marginTop: 12, fontSize: 11, color: '#C0A0AC', textAlign: 'center' },
});
