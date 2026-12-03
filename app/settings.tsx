import React, { useState } from 'react';
import {
  SafeAreaView,
  ScrollView,
  StyleSheet,
  View,
  Text,
  TouchableOpacity,
  Alert,
  TextInput,
  ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { theme } from '@/theme';
import { SettingSwitch } from '@/components/SettingSwitch';
import { usePartner } from '@/hooks/usePartner';
import { patchSettings } from '@/lib/settings';
import { updateMyProfile, unpair } from '@/lib/supabase';
import { clearPartnerSession } from '@/lib/session';
import { clearWidgetData } from '@/lib/widgetBridge';
import { requestNotificationPermission } from '@/lib/notifications';
import { baselineWhisper } from '@/lib/whisperNotify';
import { refreshSystemGeofences } from '@/lib/location';
import { isLiveActivityAvailable, syncLiveActivity } from '@/lib/liveActivity';
import {
  setTransparentBg,
  removeLockScreenBackground,
  hasLockScreenBackground,
  getLastLockScreenBgError,
} from '@/lib/lockScreenBg';

export default function SettingsScreen() {
  const {
    settings, reloadSettings, profile, tracking, enableTracking, reloadProfile,
  } = usePartner();
  const [saving, setSaving] = useState(false);
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [savingAvatar, setSavingAvatar] = useState(false);
  const [hasBg, setHasBg] = useState(false);
  const [pickingBg, setPickingBg] = useState(false);
  const liveActivityAvailable = isLiveActivityAvailable();

  React.useEffect(() => {
    hasLockScreenBackground().then(setHasBg).catch(() => {});
  }, []);

  const onLockScreenBg = () => {
    Alert.alert(
      '锁屏卡片透明背景',
      hasBg
        ? '当前已开启透明模式：锁屏位置卡片会透出你的壁纸颜色。要恢复默认深色卡片吗？'
        : '开启后，锁屏位置卡片会变成透明，直接透出你的锁屏壁纸颜色，让 TA 的位置和壁纸融为一体。\n\n（Apple 不允许在实时活动卡片里铺自定义照片，透明是能实现的效果。）',
      hasBg
        ? [
            { text: '取消' },
            { text: '恢复默认深色', onPress: doRemoveBg },
          ]
        : [
            { text: '取消' },
            { text: '开启透明', onPress: doEnableTransparent },
          ],
    );
  };

  const doEnableTransparent = async () => {
    setPickingBg(true);
    try {
      const ok = await setTransparentBg(true);
      if (ok) {
        setHasBg(true);
        Alert.alert('已开启', '锁屏卡片已变透明，会透出你的壁纸颜色。锁屏或下拉通知即可看到。');
      } else {
        const reason = getLastLockScreenBgError();
        Alert.alert('开启失败', reason || '请确认灵动岛显示开关已打开。');
      }
    } finally {
      setPickingBg(false);
    }
  };

  const doRemoveBg = async () => {
    const ok = await removeLockScreenBackground();
    if (ok) {
      setHasBg(false);
      Alert.alert('已恢复默认', '锁屏卡片已恢复为原来的深色背景。');
    }
  };

  // 需求5：头像 emoji 可选，保存到 profiles，对方能看到
  const AVATARS = ['❤️', '😊', '🥰', '😍', '🐻', '🐰', '🐱', '🐶', '🌸', '🌙', '⭐', '🍀', '🔥', '💕', '🦊', '🐼'];

  const pickAvatar = async (emoji: string) => {
    if (savingAvatar || emoji === profile?.avatar_emoji) return;
    setSavingAvatar(true);
    try {
      await updateMyProfile({ avatar_emoji: emoji });
      await reloadProfile();
    } catch (e: any) {
      Alert.alert('保存失败', e.message);
    } finally {
      setSavingAvatar(false);
    }
  };

  const toggle = async (key: keyof typeof settings, value: boolean) => {
    await patchSettings({ [key]: value });
    await reloadSettings();
  };

  // 悄悄话通知：开启时申请权限并把当前内容记为基线（不把历史内容当新消息弹）
  const toggleWhisperNotify = async (value: boolean) => {
    if (value) {
      const ok = await requestNotificationPermission();
      if (!ok) {
        Alert.alert('需要通知权限', '请在系统设置里允许「同行」发送通知，才能收到悄悄话提醒。');
        return;
      }
      await baselineWhisper();
    }
    await patchSettings({ whisperNotify: value });
    await reloadSettings();
  };

  // 到家/离开提醒：开启时申请通知权限并布置系统围栏
  const toggleGeofence = async (value: boolean) => {
    if (value) {
      const ok = await requestNotificationPermission();
      if (!ok) {
        Alert.alert('需要通知权限', '请在系统设置里允许「同行」发送通知，才能收到提醒。');
        return;
      }
      await refreshSystemGeofences().catch(() => {});
    }
    await patchSettings({ alertOnGeofence: value });
    await reloadSettings();
  };

  const saveName = async () => {
    if (!nameDraft?.trim()) return;
    setSaving(true);
    try {
      await updateMyProfile({ display_name: nameDraft.trim() });
      await reloadProfile();
      setNameDraft(null);
      Alert.alert('已保存');
    } catch (e: any) {
      Alert.alert('保存失败', e.message);
    } finally {
      setSaving(false);
    }
  };

  const handleUnpair = () => {
    Alert.alert('解除绑定', '解除后双方都无法再看到对方的位置，确定吗？', [
      { text: '取消' },
      {
        text: '确定解除',
        style: 'destructive',
        onPress: async () => {
          try {
            await unpair();
            await clearPartnerSession();
            await clearWidgetData();
            await reloadProfile();
            router.back();
          } catch (e: any) {
            Alert.alert('解绑失败', e.message);
          }
        },
      },
    ]);
  };

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()} style={styles.back}>
            <Ionicons name="chevron-back" size={24} color={theme.colors.text} />
          </TouchableOpacity>
          <Text style={styles.title}>设置</Text>
          <View style={styles.back} />
        </View>

        <Text style={styles.section}>不打开 APP 查看对方</Text>
        <View style={styles.infoCard}>
          <Ionicons name="sparkles-outline" size={18} color={theme.colors.primary} />
          <Text style={styles.infoText}>
            桌面小组件、锁屏显示、通知栏常驻已默认开启，无需设置，抬眼就能看到 TA 在哪、停留了多久。
          </Text>
        </View>

        {liveActivityAvailable && (
          <SettingSwitch
            icon="radio-outline"
            title="灵动岛显示"
            desc="在 iPhone 灵动岛 / 锁屏实时显示 TA 的位置与状态，点按可展开详情"
            value={settings.dynamicIsland}
            onChange={async (v) => {
              await toggle('dynamicIsland', v);
              await syncLiveActivity(v);
            }}
          />
        )}

        {liveActivityAvailable && settings.dynamicIsland && (
          <TouchableOpacity style={styles.rowButton} onPress={onLockScreenBg} disabled={pickingBg}>
            <Ionicons name="color-wand-outline" size={20} color={theme.colors.orange} />
            <View style={styles.rowButtonText}>
              <Text style={styles.rowButtonTitle}>锁屏卡片透明背景</Text>
              <Text style={styles.rowButtonSub}>
                {pickingBg ? '正在设置…' : hasBg ? '已开启 · 卡片透出壁纸，点此恢复默认' : '开启后卡片透明，透出你的锁屏壁纸颜色'}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={theme.colors.textSub} />
          </TouchableOpacity>
        )}

        <Text style={styles.section}>位置与隐私</Text>
        <SettingSwitch
          icon="location-outline"
          title="共享我的位置"
          desc="关闭后 TA 将看不到你的位置，你仍可以看到 TA"
          value={settings.shareMyLocation}
          onChange={(v) => toggle('shareMyLocation', v)}
        />
        <SettingSwitch
          icon="map-outline"
          title="显示具体地标"
          desc="把坐标转换为「XX 路 / XX 商场」等地名，需要联网查询公开地图服务"
          value={settings.enableGeocode}
          onChange={(v) => toggle('enableGeocode', v)}
        />

        <TouchableOpacity style={styles.rowButton} onPress={async () => {
          try { await enableTracking(); Alert.alert('后台定位已开启'); }
          catch (e: any) { Alert.alert('开启失败', e.message ?? '请检查系统定位权限'); }
        }}>
          <Ionicons name={tracking ? 'checkmark-circle' : 'shield-outline'} size={20}
            color={tracking ? theme.colors.green : theme.colors.primary} />
          <View style={styles.rowButtonText}>
            <Text style={styles.rowButtonTitle}>{tracking ? '后台定位运行中' : '开启后台定位'}</Text>
            <Text style={styles.rowButtonSub}>让 APP 关闭后也能持续共享位置（较耗电）</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={theme.colors.textSub} />
        </TouchableOpacity>

        <Text style={styles.section}>通知</Text>
        <SettingSwitch
          icon="chatbubble-outline"
          title="悄悄话通知"
          desc="TA 写了新的悄悄话时通知你"
          value={settings.whisperNotify}
          onChange={(v) => toggleWhisperNotify(v)}
        />
        <SettingSwitch
          icon="location-outline"
          title="到家 / 离开提醒"
          desc="TA 进出你设置的常用地点时通知你"
          value={settings.alertOnGeofence}
          onChange={(v) => toggleGeofence(v)}
        />
        <TouchableOpacity style={styles.rowButton} onPress={() => router.push('/geofences')}>
          <Ionicons name="location-outline" size={20} color={theme.colors.primary} />
          <View style={styles.rowButtonText}>
            <Text style={styles.rowButtonTitle}>设置常用地点</Text>
            <Text style={styles.rowButtonSub}>家、公司等 · TA 到达或离开时提醒你</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={theme.colors.textSub} />
        </TouchableOpacity>
        <Text style={styles.notifyNote}>
          位置更新、停留、失联、电量提醒保持关闭。悄悄话与到家提醒由 APP 后台定时检测；iPhone 上会有几分钟延迟（免费侧载无法使用系统推送）。后台保活通知已静默，不再打扰你。
        </Text>

        <TouchableOpacity style={styles.rowButton} onPress={() => router.push('/screenShare')}>
          <Ionicons name="camera-outline" size={20} color={theme.colors.orange} />
          <View style={styles.rowButtonText}>
            <Text style={styles.rowButtonTitle}>实时截屏</Text>
            <Text style={styles.rowButtonSub}>请求对方屏幕截图 · 安卓整屏 / iPhone 本 App 界面</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={theme.colors.textSub} />
        </TouchableOpacity>

        <Text style={styles.section}>账号</Text>
        <TouchableOpacity style={styles.rowButton} onPress={() => router.push('/account')}>
          <Ionicons name="person-circle-outline" size={20} color={theme.colors.primary} />
          <View style={styles.rowButtonText}>
            <Text style={styles.rowButtonTitle}>账号与数据</Text>
            <Text style={styles.rowButtonSub}>绑定邮箱，卸载重装后数据不丢失</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={theme.colors.textSub} />
        </TouchableOpacity>

        <Text style={styles.section}>我的资料</Text>
        <View style={styles.nameCard}>
          <Text style={styles.nameLabel}>TA 看到的名字</Text>
          <View style={styles.nameRow}>
            <TextInput
              style={styles.nameInput}
              value={nameDraft ?? profile?.display_name ?? ''}
              onChangeText={setNameDraft}
              placeholder="输入昵称"
              placeholderTextColor={theme.colors.textSub}
            />
            <TouchableOpacity style={styles.saveBtn} onPress={saveName} disabled={saving}>
              {saving ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.saveText}>保存</Text>}
            </TouchableOpacity>
          </View>
          <Text style={[styles.nameLabel, { marginTop: 16 }]}>TA 看到的头像</Text>
          <View style={styles.avatarRow}>
            {AVATARS.map((emoji) => (
              <TouchableOpacity
                key={emoji}
                style={[styles.avatarItem, emoji === profile?.avatar_emoji && styles.avatarItemActive]}
                onPress={() => pickAvatar(emoji)}
                disabled={savingAvatar}
              >
                <Text style={styles.avatarEmoji}>{emoji}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        <TouchableOpacity style={styles.dangerBtn} onPress={handleUnpair}>
          <Ionicons name="unlink-outline" size={18} color={theme.colors.red} />
          <Text style={styles.dangerText}>解除伴侣绑定</Text>
        </TouchableOpacity>

        <Text style={styles.about}>同行 v1.0.0 · 位置仅你们两人可见</Text>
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
  section: { fontSize: theme.font.sm, fontWeight: '700', color: theme.colors.primary, marginHorizontal: 18, marginTop: 20, marginBottom: 8 },
  notifyNote: { fontSize: 11, color: theme.colors.textSub, lineHeight: 17, marginHorizontal: 22, marginTop: 6, marginBottom: 4 },
  infoCard: {
    flexDirection: 'row', alignItems: 'flex-start',
    backgroundColor: theme.colors.primaryLight, borderRadius: theme.radius.md,
    padding: 12, marginHorizontal: 16, marginBottom: 6,
  },
  infoText: { flex: 1, marginLeft: 8, fontSize: 11, color: theme.colors.primary, lineHeight: 17 },
  rowButton: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: theme.colors.card, borderRadius: theme.radius.md,
    padding: 14, marginHorizontal: 16, marginBottom: 10,
  },
  rowButtonText: { flex: 1, marginLeft: 12 },
  rowButtonTitle: { fontSize: theme.font.md, fontWeight: '600', color: theme.colors.text },
  rowButtonSub: { fontSize: theme.font.xs, color: theme.colors.textSub, marginTop: 3 },
  nameCard: { backgroundColor: theme.colors.card, borderRadius: theme.radius.md, padding: 14, marginHorizontal: 16, marginBottom: 6 },
  nameLabel: { fontSize: theme.font.xs, color: theme.colors.textSub, marginBottom: 8 },
  nameRow: { flexDirection: 'row', gap: 8 },
  nameInput: {
    flex: 1, borderWidth: 1, borderColor: theme.colors.border,
    borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10,
    color: theme.colors.text, backgroundColor: theme.colors.bg,
  },
  saveBtn: { backgroundColor: theme.colors.primary, borderRadius: 10, paddingHorizontal: 18, justifyContent: 'center' },
  saveText: { color: '#fff', fontWeight: '600' },
  avatarRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  avatarItem: {
    width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center',
    backgroundColor: theme.colors.bg, borderWidth: 1, borderColor: theme.colors.border,
  },
  avatarItemActive: { backgroundColor: theme.colors.primaryLight, borderColor: theme.colors.primary, borderWidth: 2 },
  avatarEmoji: { fontSize: 24 },
  dangerBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    marginHorizontal: 16, marginTop: 24, paddingVertical: 14,
    borderRadius: theme.radius.md, borderWidth: 1, borderColor: '#FFD6DC',
    backgroundColor: '#FFF5F6', gap: 6,
  },
  dangerText: { color: theme.colors.red, fontWeight: '600' },
  about: { textAlign: 'center', color: theme.colors.textSub, fontSize: 11, marginTop: 28 },
});
