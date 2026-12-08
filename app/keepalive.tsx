import React, { useState } from 'react';
import {
  SafeAreaView,
  ScrollView,
  StyleSheet,
  View,
  Text,
  TouchableOpacity,
  Linking,
  Alert,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { theme } from '@/theme';
import { usePartner } from '@/hooks/usePartner';
import { detectDeviceFamily, deviceModelLabel } from '@/lib/device';
import {
  isKeepAliveNative, isIgnoringBattery, requestIgnoreBattery,
  isAccessibilityOn, openAccessibilitySettings, isProcessAlive,
  auditPermissions, requestAllPermissions, type PermissionStatus,
} from '@/lib/keepalive';

type Step = {
  no: number;
  title: string;
  desc: string;
  path: string;
  icon: keyof typeof Ionicons.glyphMap;
};

/** 荣耀 / 华为 MagicOS 专属保活步骤（官方支持文档 + 实测有效） */
const HONOR_STEPS: Step[] = [
  {
    no: 1,
    title: '位置权限改成「始终允许」',
    desc: '只给「使用时允许」锁屏后就不上报了。必须选始终允许，并打开高精度。',
    path: '设置 → 应用 → 应用管理 → 同行 → 权限 → 位置 → 始终允许；再回 设置 → 位置信息 → 定位模式 → 高精度',
    icon: 'locate-outline',
  },
  {
    no: 2,
    title: '关掉电池优化（关键）',
    desc: '华为/荣耀会把优化内的应用后台冻结。设为「不允许」后系统就不再杀它。',
    path: '设置 → 搜索「电池优化」→ 左上角小三角选「所有应用」→ 找到「同行」→ 选「不允许」',
    icon: 'battery-charging-outline',
  },
  {
    no: 3,
    title: '手动允许后台活动（关键）',
    desc: '关闭自动管理，手动把三个开关全部打开：自启动、关联启动、后台活动。',
    path: '设置 → 应用 → 应用启动管理 → 关掉「同行」的自动管理 → 弹窗里勾上 允许自启动 + 允许关联启动 + 允许后台活动 → 确定',
    icon: 'rocket-outline',
  },
  {
    no: 4,
    title: '多任务卡片加锁',
    desc: '从底部上滑进入多任务界面，把「同行」卡片下拉加一把锁，防一键清理。',
    path: '打开「同行」→ 从屏幕底部上滑停留进入多任务 → 按住「同行」卡片下拉 → 出现小锁图标即加锁成功',
    icon: 'lock-closed-outline',
  },
  {
    no: 5,
    title: '关掉省电 / 低电量模式',
    desc: '省电模式会直接掐断所有后台定位。电量低也别开这个模式。',
    path: '设置 → 电池 → 关闭「低电量模式 / 省电模式」，电池使用模式选「均衡」或「性能」',
    icon: 'flash-off-outline',
  },
  {
    no: 6,
    title: '关掉「智能省流量」',
    desc: '用流量时这个功能会阻止 APP 在后台上传位置。',
    path: '设置 → 移动网络 → 流量管理 → 关闭「智能省流量」',
    icon: 'wifi-outline',
  },
  {
    no: 7,
    title: '别划掉常驻通知',
    desc: '通知栏里「同行正在后台共享位置」是保活关键，划掉就会停止定位。锁屏也别清。',
    path: '下拉通知栏 → 找到「同行正在后台共享位置」→ 保持它常驻；清理后台时不要点它',
    icon: 'notifications-outline',
  },
];

/** iPhone 保活步骤（对齐 ZAI 官方要求：始终允许 + 精确定位 + 运动与健身） */
const IOS_STEPS: Step[] = [
  {
    no: 1,
    title: '定位权限选「始终」+ 精确定位',
    desc: '这是不点开也能更新的关键。只给「使用期间」锁屏后就会停。',
    path: 'iOS 设置 → 隐私与安全性 → 定位服务 → 同行 → 选「始终」并打开「精确位置」',
    icon: 'locate-outline',
  },
  {
    no: 2,
    title: '打开「运动与健身」权限',
    desc: 'ZAI 官方也要求：让系统知道你在移动，能显著提升后台更新频率且更省电。',
    path: 'iOS 设置 → 隐私与安全性 → 运动与健身 → 找到「同行」→ 打开开关',
    icon: 'fitness-outline',
  },
  {
    no: 3,
    title: '允许通知',
    desc: '悄悄话和到家/离开提醒需要通知权限；后台保活通知已静默，不会打扰你。',
    path: 'iOS 设置 → 通知 → 同行 → 打开「允许通知」',
    icon: 'notifications-outline',
  },
  {
    no: 4,
    title: '关闭「低电量模式」',
    desc: '低电量模式会暂停后台位置更新。充电或电量充足时请关闭。',
    path: 'iOS 设置 → 电池 → 关闭「低电量模式」',
    icon: 'battery-charging-outline',
  },
  {
    no: 5,
    title: '保持 App 在后台（不要强制划掉）',
    desc: '新版已加系统级区域监测：即使划掉，走动后也会被系统唤醒更新。但尽量别主动上划强制关闭。',
    path: '从屏幕底部上滑回主屏即可，不要上划卡片强制杀掉同行',
    icon: 'apps-outline',
  },
];

const GENERIC_STEPS: Step[] = [
  {
    no: 1,
    title: '位置权限改成「始终允许」',
    desc: '锁屏后也要能定位，务必选始终允许 + 高精度。',
    path: '设置 → 应用管理 → 同行 → 权限 → 位置 → 始终允许',
    icon: 'locate-outline',
  },
  {
    no: 2,
    title: '关闭电池优化',
    desc: '把「同行」加入电池优化白名单，系统就不再冻结它。',
    path: '设置 → 电池优化 → 所有应用 → 同行 → 不允许',
    icon: 'battery-charging-outline',
  },
  {
    no: 3,
    title: '允许自启动和后台运行',
    desc: '关闭自动管理，手动允许自启动、关联启动、后台活动。',
    path: '设置 → 应用 → 自启动管理 / 应用启动管理 → 关闭自动管理 → 打开自启动 + 后台活动',
    icon: 'rocket-outline',
  },
  {
    no: 4,
    title: '多任务加锁',
    desc: '进入多任务界面，把「同行」卡片下拉加锁。',
    path: '底部上滑进入多任务 → 按住「同行」卡片下拉 → 点小锁',
    icon: 'lock-closed-outline',
  },
];

export default function KeepAliveScreen() {
  const family = detectDeviceFamily();
  const model = deviceModelLabel();
  const isIOS = Platform.OS === 'ios';
  const isHonor = family === 'honor' || family === 'huawei';
  const steps = isIOS ? IOS_STEPS : (isHonor ? HONOR_STEPS : GENERIC_STEPS);
  const { tracking, enableTracking } = usePartner();
  const [done, setDone] = useState<Record<number, boolean>>({});
  const [enabling, setEnabling] = useState(false);
  // 极限保活状态
  const [ignoreBattery, setIgnoreBattery] = useState(false);
  const [a11yOn, setA11yOn] = useState(false);
  const [procAlive, setProcAlive] = useState(true);
  const [perms, setPerms] = useState<PermissionStatus | null>(null);
  const [applying, setApplying] = useState(false);

  const refreshPerms = React.useCallback(async () => {
    try { setPerms(await auditPermissions()); } catch {}
  }, []);

  React.useEffect(() => {
    void refreshPerms();
    if (!isKeepAliveNative()) return;
    const check = async () => {
      setIgnoreBattery(await isIgnoringBattery());
      setA11yOn(await isAccessibilityOn());
      setProcAlive(await isProcessAlive());
      void refreshPerms();
    };
    void check();
    const t = setInterval(() => void check(), 4000);
    return () => clearInterval(t);
  }, [refreshPerms]);

  const handleApplyAll = async () => {
    setApplying(true);
    try {
      const result = await requestAllPermissions();
      setPerms(result);
      setIgnoreBattery(result.battery);
      setA11yOn(result.accessibility);
      const missing: string[] = [];
      if (!result.fgLocation || !result.bgLocation) missing.push('定位');
      if (!result.notification) missing.push('通知');
      if (!result.battery) missing.push('电池优化');
      if (missing.length === 0) {
        Alert.alert('已全部申请 ✓', '能自动获取的权限都已开启。若手机是荣耀/华为/小米，请再把下面的「无障碍服务」打开（系统不允许 APP 自己开），即可长期稳定后台运行。');
      } else {
        Alert.alert('已发起申请', `已尝试申请全部权限，但以下项可能还未生效：${missing.join('、')}。\n\n如果是定位/通知，请在弹出的系统窗口点「允许」；如果是电池优化，请在弹窗选「允许」。完成后状态会自动刷新。`);
      }
    } catch (e: any) {
      Alert.alert('申请未完成', e.message ?? '请按下面的步骤手动开启');
    } finally {
      setApplying(false);
    }
  };

  const permRow = (ok: boolean, label: string, hint: string) => (
    <View style={styles.permRow}>
      <Ionicons
        name={ok ? 'checkmark-circle' : 'ellipse-outline'}
        size={18}
        color={ok ? theme.colors.green : theme.colors.textSub}
      />
      <View style={styles.permRowBody}>
        <Text style={[styles.permRowLabel, ok && styles.permRowLabelOk]}>{label}</Text>
        <Text style={styles.permRowHint}>{hint}</Text>
      </View>
      <Text style={[styles.permTag, ok && styles.permTagOk]}>{ok ? '已开启' : '未开启'}</Text>
    </View>
  );

  const toggleDone = (no: number) => setDone((d) => ({ ...d, [no]: !d[no] }));
  const doneCount = steps.filter((s) => done[s.no]).length;

  const openAppSettings = () => {
    Linking.openSettings().catch(() => {
      Alert.alert('无法打开', '请手动进入 设置 → 应用 → 应用管理 → 同行');
    });
  };

  const copySteps = async () => {
    const lines = steps.map((s) => `${s.no}. ${s.title}\n   ${s.path}`);
    const text = `【同行·${model} 后台保活设置】\n请按顺序设置，全部完成后对方就能持续看到位置：\n\n${lines.join('\n\n')}`;
    await Clipboard.setStringAsync(text).catch(() => {});
    Alert.alert('已复制', '设置步骤已复制，可以发给家人或照着做');
  };

  const handleEnable = async () => {
    setEnabling(true);
    try {
      await enableTracking();
      Alert.alert('已开启', '后台共享已启动。如果对方过一会儿又看不到，请务必完成上面的保活步骤。');
    } catch (e: any) {
      Alert.alert('开启失败', e.message ?? '请先给定位权限');
    } finally {
      setEnabling(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()} style={styles.back}>
            <Ionicons name="chevron-back" size={24} color={theme.colors.text} />
          </TouchableOpacity>
          <Text style={styles.title}>后台保活助手</Text>
          <View style={styles.back} />
        </View>

        <View style={styles.heroCard}>
          <View style={styles.heroIcon}>
            <Ionicons name="shield-checkmark-outline" size={30} color={theme.colors.primary} />
          </View>
          <Text style={styles.heroTitle}>{model}</Text>
          <Text style={styles.heroText}>
            {isIOS
              ? 'iPhone 要做到「不点开也更新」，关键是定位选「始终」并打开「运动与健身」。新版已加系统级区域监测：被划掉后走动也会唤醒更新。按下面 5 步设置即可。'
              : isHonor
                ? '检测到你用的是荣耀 / 华为手机。这类手机为了省电，会主动冻结后台 APP 的定位——这就是「换别的手机可以、这台不行」的原因。按下面 7 步设好白名单，就能一直共享位置。'
                : '不同安卓手机的后台策略不一样。按下面步骤把「同行」加入白名单，APP 关掉、锁屏后也能持续共享位置。'}
          </Text>
          <View style={styles.progressRow}>
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${(doneCount / steps.length) * 100}%` }]} />
            </View>
            <Text style={styles.progressText}>{doneCount}/{steps.length} 已完成</Text>
          </View>
        </View>

        {/* 一键申请：把系统允许 APP 主动申请的权限一次性申请完 */}
        <View style={styles.oneTapCard}>
          <View style={styles.oneTapHeader}>
            <Ionicons name="sparkles-outline" size={20} color={theme.colors.primary} />
            <Text style={styles.oneTapTitle}>一键申请全部权限</Text>
          </View>
          <Text style={styles.oneTapDesc}>
            点一下，定位（含后台）、通知、电池优化会依次弹出授权窗口，点「允许」即可，不用自己进设置找。
          </Text>
          <TouchableOpacity style={[styles.oneTapBtn, applying && styles.oneTapBtnBusy]} onPress={handleApplyAll} disabled={applying}>
            <Ionicons name={applying ? 'reload-outline' : 'flash-outline'} size={20} color="#fff" />
            <Text style={styles.oneTapBtnText}>{applying ? '正在申请…' : '⚡ 一键申请全部权限'}</Text>
          </TouchableOpacity>

          {perms && (
            <View style={styles.permList}>
              {permRow(perms.fgLocation, '定位权限', '使用前 / 使用时定位')}
              {permRow(perms.bgLocation, '后台定位', '关掉 APP 也能定位')}
              {permRow(perms.notification, '通知权限', '常驻保活通知（静默）')}
              {Platform.OS === 'android' && permRow(perms.battery, '忽略电池优化', '系统不再冻结同行')}
            </View>
          )}
          <TouchableOpacity style={styles.recheckBtn} onPress={() => void refreshPerms()}>
            <Ionicons name="refresh-outline" size={15} color={theme.colors.primary} />
            <Text style={styles.recheckText}>授权后点此刷新状态</Text>
          </TouchableOpacity>
        </View>

        {isKeepAliveNative() && (
          <View style={styles.ultraCard}>
            <View style={styles.ultraHeader}>
              <Ionicons name="flash-outline" size={20} color={theme.colors.primary} />
              <Text style={styles.ultraTitle}>极限保活（一键设置）</Text>
            </View>
            <Text style={styles.ultraDesc}>下面两项是系统允许的、效果最强的保活手段，打开后锁屏/切后台基本不会被冻结。</Text>

            <TouchableOpacity
              style={[styles.ultraRow, ignoreBattery && styles.ultraRowDone]}
              onPress={() => { requestIgnoreBattery(); setTimeout(async () => setIgnoreBattery(await isIgnoringBattery()), 800); }}
            >
              <Ionicons
                name={ignoreBattery ? 'checkmark-circle' : 'battery-charging-outline'}
                size={20}
                color={ignoreBattery ? theme.colors.green : theme.colors.orange}
              />
              <View style={styles.ultraRowBody}>
                <Text style={styles.ultraRowTitle}>忽略电池优化</Text>
                <Text style={styles.ultraRowSub}>{ignoreBattery ? '已开启 ✓ 系统不再因省电冻结同行' : '点此在系统弹窗里选「允许」'}</Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={theme.colors.textSub} />
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.ultraRow, a11yOn && styles.ultraRowDone]}
              onPress={() => { openAccessibilitySettings(); setTimeout(async () => setA11yOn(await isAccessibilityOn()), 800); }}
            >
              <Ionicons
                name={a11yOn ? 'checkmark-circle' : 'accessibility-outline'}
                size={20}
                color={a11yOn ? theme.colors.green : theme.colors.orange}
              />
              <View style={styles.ultraRowBody}>
                <Text style={styles.ultraRowTitle}>开启无障碍服务</Text>
                <Text style={styles.ultraRowSub}>{a11yOn ? '已开启 ✓ 进程优先级提升' : '点此找到「同行」并打开开关（不读取屏幕内容）'}</Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color={theme.colors.textSub} />
            </TouchableOpacity>

            <View style={styles.ultraStatus}>
              <Ionicons name="pulse-outline" size={15} color={procAlive ? theme.colors.green : theme.colors.orange} />
              <Text style={styles.ultraStatusText}>
                后台进程：{procAlive ? '运行中 ✓' : '未运行（可能被清理，建议重新打开 APP）'}
              </Text>
            </View>
          </View>
        )}

        <View style={styles.actionRow}>
          <TouchableOpacity style={styles.primaryBtn} onPress={openAppSettings}>
            <Ionicons name="settings-outline" size={18} color="#fff" />
            <Text style={styles.primaryBtnText}>打开应用设置</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.secondaryBtn} onPress={copySteps}>
            <Ionicons name="copy-outline" size={18} color={theme.colors.primary} />
            <Text style={styles.secondaryBtnText}>复制步骤</Text>
          </TouchableOpacity>
        </View>

        {steps.map((s) => (
          <TouchableOpacity
            key={s.no}
            style={[styles.stepCard, done[s.no] && styles.stepCardDone]}
            onPress={() => toggleDone(s.no)}
          >
            <View style={[styles.stepNo, done[s.no] && styles.stepNoDone]}>
              {done[s.no] ? (
                <Ionicons name="checkmark" size={18} color="#fff" />
              ) : (
                <Text style={styles.stepNoText}>{s.no}</Text>
              )}
            </View>
            <View style={styles.stepBody}>
              <View style={styles.stepTitleRow}>
                <Ionicons name={s.icon} size={17} color={theme.colors.primary} />
                <Text style={[styles.stepTitle, done[s.no] && styles.stepTitleDone]}>{s.title}</Text>
              </View>
              <Text style={styles.stepDesc}>{s.desc}</Text>
              <View style={styles.pathBox}>
                <Text style={styles.pathText}>{s.path}</Text>
              </View>
            </View>
          </TouchableOpacity>
        ))}

        <TouchableOpacity style={styles.enableBtn} onPress={handleEnable} disabled={enabling}>
          <Ionicons name={tracking ? 'checkmark-circle' : 'play-circle-outline'} size={20} color={tracking ? theme.colors.green : theme.colors.primary} />
          <Text style={styles.enableBtnText}>
            {enabling ? '开启中…' : tracking ? '后台共享已开启（点此重新确认）' : '设好了，点此开启后台共享'}
          </Text>
        </TouchableOpacity>

        <View style={styles.boundaryCard}>
          <Ionicons name="information-circle-outline" size={17} color="#A96B20" />
          <View style={styles.boundaryBody}>
            <Text style={styles.boundaryTitle}>关于「最高权限 / 关闭软件也定位」</Text>
            <Text style={styles.boundaryText}>
              安卓和苹果系统都不允许普通 APP 被「强制停止」后继续运行，这是系统底层规则，不是 APP 能突破的（除非 root 或系统预装）。
              上面的设置能让 APP 在锁屏、切后台、一键清理时持续共享；但如果你在设置里点「强制停止」，系统会彻底冻结它，此时只能重新打开 APP。
            </Text>
          </View>
        </View>

        <View style={styles.footNote}>
          <Ionicons name="information-circle-outline" size={16} color={theme.colors.textSub} />
          <Text style={styles.footText}>
            全部设好后，把 APP 切到后台、锁屏 10 分钟，再让对方看位置是否还在更新。如果还不行，用首页底部的「诊断」复制结果发回。
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.bg },
  scroll: { paddingBottom: 40 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingTop: 10, paddingBottom: 14 },
  back: { width: 44, alignItems: 'center' },
  title: { fontSize: theme.font.lg, fontWeight: '700', color: theme.colors.text },
  heroCard: {
    backgroundColor: theme.colors.card, borderRadius: theme.radius.lg,
    padding: 20, marginHorizontal: 16, alignItems: 'center',
    shadowColor: theme.colors.shadow, shadowOpacity: 1, shadowRadius: 12, elevation: 3,
  },
  heroIcon: {
    width: 60, height: 60, borderRadius: 30, backgroundColor: theme.colors.primaryLight,
    alignItems: 'center', justifyContent: 'center', marginBottom: 12,
  },
  heroTitle: { fontSize: theme.font.lg, fontWeight: '800', color: theme.colors.text },
  heroText: { fontSize: theme.font.sm, color: theme.colors.textSub, textAlign: 'center', lineHeight: 21, marginTop: 10 },
  progressRow: { flexDirection: 'row', alignItems: 'center', width: '100%', marginTop: 18, gap: 10 },
  progressTrack: { flex: 1, height: 8, borderRadius: 4, backgroundColor: theme.colors.primaryLight, overflow: 'hidden' },
  progressFill: { height: '100%', backgroundColor: theme.colors.primary, borderRadius: 4 },
  progressText: { fontSize: theme.font.xs, color: theme.colors.primary, fontWeight: '700', minWidth: 62, textAlign: 'right' },
  actionRow: { flexDirection: 'row', marginHorizontal: 16, marginTop: 14, gap: 10 },
  primaryBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    backgroundColor: theme.colors.primary, borderRadius: 14, paddingVertical: 14, gap: 6,
  },
  primaryBtnText: { color: '#fff', fontSize: theme.font.sm, fontWeight: '700' },
  secondaryBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    backgroundColor: theme.colors.card, borderWidth: 1, borderColor: theme.colors.primary,
    borderRadius: 14, paddingVertical: 14, gap: 6,
  },
  secondaryBtnText: { color: theme.colors.primary, fontSize: theme.font.sm, fontWeight: '700' },
  stepCard: {
    flexDirection: 'row', backgroundColor: theme.colors.card, borderRadius: theme.radius.md,
    padding: 14, marginHorizontal: 16, marginTop: 12,
    borderWidth: 1, borderColor: theme.colors.border,
  },
  stepCardDone: { borderColor: theme.colors.green, backgroundColor: '#F4FBF7' },
  stepNo: {
    width: 30, height: 30, borderRadius: 15, backgroundColor: theme.colors.primaryLight,
    alignItems: 'center', justifyContent: 'center', marginRight: 12, marginTop: 2,
  },
  stepNoDone: { backgroundColor: theme.colors.green },
  stepNoText: { color: theme.colors.primary, fontWeight: '800', fontSize: 14 },
  stepBody: { flex: 1 },
  stepTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stepTitle: { fontSize: theme.font.md, fontWeight: '700', color: theme.colors.text, flex: 1 },
  stepTitleDone: { color: theme.colors.textSub, textDecorationLine: 'line-through' },
  stepDesc: { fontSize: theme.font.xs, color: theme.colors.textSub, lineHeight: 18, marginTop: 6 },
  pathBox: { backgroundColor: theme.colors.primarySoft, borderRadius: 10, padding: 10, marginTop: 8 },
  pathText: { fontSize: 11, color: '#A4577A', lineHeight: 17 },
  enableBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    backgroundColor: theme.colors.card, borderRadius: theme.radius.md,
    paddingVertical: 16, marginHorizontal: 16, marginTop: 20,
    borderWidth: 1, borderColor: theme.colors.border, gap: 8,
  },
  enableBtnText: { fontSize: theme.font.md, fontWeight: '700', color: theme.colors.text },
  ultraCard: {
    backgroundColor: theme.colors.card, borderRadius: theme.radius.lg,
    marginHorizontal: 16, marginTop: 14, padding: 16,
    borderWidth: 1, borderColor: theme.colors.primary,
  },
  ultraHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  ultraTitle: { fontSize: theme.font.md, fontWeight: '800', color: theme.colors.text },
  ultraDesc: { fontSize: theme.font.xs, color: theme.colors.textSub, lineHeight: 17, marginTop: 8, marginBottom: 12 },
  ultraRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: theme.colors.bg, borderRadius: 12, padding: 12, marginTop: 8,
    borderWidth: 1, borderColor: theme.colors.border,
  },
  ultraRowDone: { borderColor: theme.colors.green, backgroundColor: '#F4FBF7' },
  ultraRowBody: { flex: 1 },
  ultraRowTitle: { fontSize: theme.font.sm, fontWeight: '700', color: theme.colors.text },
  ultraRowSub: { fontSize: 11, color: theme.colors.textSub, marginTop: 3, lineHeight: 15 },
  ultraStatus: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 14, justifyContent: 'center' },
  ultraStatusText: { fontSize: theme.font.xs, color: theme.colors.textSub },
  boundaryCard: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 8,
    backgroundColor: '#FFF6E8', borderRadius: theme.radius.md,
    padding: 14, marginHorizontal: 16, marginTop: 18,
    borderWidth: 1, borderColor: '#FFE0B2',
  },
  boundaryBody: { flex: 1 },
  boundaryTitle: { fontSize: theme.font.sm, fontWeight: '700', color: '#A96B20' },
  boundaryText: { fontSize: 11, color: '#A96B20', lineHeight: 17, marginTop: 6 },
  footNote: { flexDirection: 'row', alignItems: 'flex-start', marginHorizontal: 20, marginTop: 20, gap: 6 },
  footText: { flex: 1, fontSize: 11, color: theme.colors.textSub, lineHeight: 17 },
  oneTapCard: {
    backgroundColor: theme.colors.card, borderRadius: theme.radius.lg,
    marginHorizontal: 16, marginTop: 14, padding: 18,
    borderWidth: 2, borderColor: theme.colors.primary,
  },
  oneTapHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  oneTapTitle: { fontSize: theme.font.md, fontWeight: '800', color: theme.colors.text },
  oneTapDesc: { fontSize: theme.font.xs, color: theme.colors.textSub, lineHeight: 18, marginTop: 8 },
  oneTapBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    backgroundColor: theme.colors.primary, borderRadius: 14, paddingVertical: 16, marginTop: 14,
  },
  oneTapBtnBusy: { opacity: 0.7 },
  oneTapBtnText: { color: '#fff', fontSize: theme.font.md, fontWeight: '800' },
  permList: { marginTop: 14, borderTopWidth: 1, borderTopColor: theme.colors.border, paddingTop: 8 },
  permRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 9 },
  permRowBody: { flex: 1 },
  permRowLabel: { fontSize: theme.font.sm, fontWeight: '700', color: theme.colors.textSub },
  permRowLabelOk: { color: theme.colors.text },
  permRowHint: { fontSize: 11, color: theme.colors.textSub, marginTop: 2 },
  permTag: { fontSize: 11, fontWeight: '700', color: theme.colors.textSub },
  permTagOk: { color: theme.colors.green },
  recheckBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, marginTop: 10 },
  recheckText: { fontSize: theme.font.xs, color: theme.colors.primary, fontWeight: '700' },
});
