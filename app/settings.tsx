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
import { isLiveActivityAvailable, syncLiveActivity } from '@/lib/liveActivity';
import {
  pickLockScreenBackground,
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
      '锁屏卡片背景图',
      hasBg ? '当前使用自定义背景图。要更换还是恢复默认？' : '选一张照片作为锁屏位置卡片的背景，让 TA 的位置显示在你们的照片上。',
      hasBg
        ? [
            { text: '取消' },
            { text: '恢复默认', onPress: doRemoveBg },
            { text: '更换照片', onPress: doPickBg },
          ]
        : [
            { text: '取消' },
            { text: '从相册选图', onPress: doPickBg },
          ],
    );
  };

  const doPickBg = async () => {
    setPickingBg(true);
    try {
      const ok = await pickLockScreenBackground();
      if (ok === null) return; // 用户取消
      if (ok) {
        setHasBg(true);
        Alert.alert('已设置', '锁屏卡片背景图已更新，锁屏或下拉通知即可看到。');
      } else {
        const reason = getLastLockScreenBgError();
        Alert.alert(
          '设置失败',
          reason
            ? `原因：${reason}\n\n（可截图发我，便于定位）`
            : '请确认已允许访问相册，且灵动岛显示开关已打开。',
        );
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
            <Ionicons name="image-outline" size={20} color={theme.colors.orange} />
            <View style={styles.rowButtonText}>
              <Text style={styles.rowButtonTitle}>锁屏卡片背景图</Text>
              <Text style={styles.rowButtonSub}>
                {pickingBg ? '正在读取照片…' : hasBg ? '已自定义 · 点此更换或恢复默认' : '选一张照片铺在锁屏位置卡片背后'}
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

        <Text style={styles.section}>安全提醒</Text>
        <SettingSwitch
          icon="warning-outline"
          title="失联提醒"
          desc="TA 的位置超过设定时间没更新时通知你"
          value={settings.alertOnStale}
          onChange={(v) => toggle('alertOnStale', v)}
        />
        <SettingSwitch
          icon="battery-dead-outline"
          title="低电量提醒"
          desc="TA 手机电量过低时通知你，提前知道可能失联"
          value={settings.alertOnLowBattery}
          onChange={(v) => toggle('alertOnLowBattery', v)}
        />
        <SettingSwitch
          icon="home-outline"
          title="到家 / 离开提醒"
          desc="TA 进出你设置的常用地点时通知你"
          value={settings.alertOnGeofence}
          onChange={(v) => toggle('alertOnGeofence', v)}
        />
        <TouchableOpacity style={styles.rowButton} onPress={() => router.push('/geofences')}>
          <Ionicons name="location-outline" size={20} color={theme.colors.primary} />
          <View style={styles.rowButtonText}>
            <Text style={styles.rowButtonTitle}>管理常用地点</Text>
            <Text style={styles.rowButtonSub}>把 TA 当前位置设为家、公司等，进出自动提醒</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={theme.colors.textSub} />
        </TouchableOpacity>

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
