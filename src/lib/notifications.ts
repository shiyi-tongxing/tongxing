import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import type { PartnerSnapshot } from './types';

/** 常驻通知的固定 ID，重复 schedule 同一个 ID 即更新内容 */
const PERSISTENT_NOTIFICATION_ID = 'couple-location-persistent';
/** v72：每日一次运行提醒的日期标记（本地日期 YYYY-MM-DD） */
const DAILY_NOTICE_DATE_KEY = 'tongxing.daily-notice.date';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

/** 申请通知权限（iOS 弹窗 / Android 13+ 弹窗） */
export async function requestNotificationPermission(): Promise<boolean> {
  if (!Device.isDevice) return false;
  const { status: existing } = await Notifications.getPermissionsAsync();
  if (existing === 'granted') {
    await configureChannel();
    return true;
  }
  const { status } = await Notifications.requestPermissionsAsync();
  if (status === 'granted') await configureChannel();
  return status === 'granted';
}

async function configureChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  // 保活通道：前台服务必须有一条可见通知，否则系统会杀掉服务导致后台定位失效。
  // v71 修复：v70 曾降到 MIN + SECRET，国产 ROM 会把 MIN 通知连同前台服务一起冻结，
  // 导致后台定位失效、对方看到「离线」。恢复 DEFAULT + PUBLIC 保证保活（无声无振动已足够静默）。
  await Notifications.setNotificationChannelAsync('couple-location', {
    name: '后台保活（静默）',
    importance: Notifications.AndroidImportance.DEFAULT,
    vibrationPattern: [0],
    lightColor: '#FF5C8A',
    description: '维持后台定位所需的常驻通知，已静默不打扰',
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
  });
  // 围栏提醒单独一个通道：出门/到家提醒需要能真正弹出来
  await Notifications.setNotificationChannelAsync('couple-geofence', {
    name: '到家 / 离开提醒',
    importance: Notifications.AndroidImportance.HIGH,
    vibrationPattern: [0, 200],
    lightColor: '#FF5C8A',
    description: 'TA 进出常用地点时提醒',
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
  });
}

/**
 * 每日一次运行提醒（v72）。
 * 旧版本每次定位刷新都用固定 ID 重发「后台运行中」，导致通知一直挂在通知栏、反复打扰。
 * v72 改为：
 * - 安卓：不发这条通知。原生前台服务已有系统级常驻通知「同行正在后台共享位置」负责保活，
 *   再发一条纯属重复（原生那条系统强制、无法取消，但不显示具体位置）。
 * - iOS：每天首次定位刷新才发一条极简提醒，用户划掉后当天不再出现；次日按本地日期自动重置。
 * 真正在线状态请看灵动岛 / 锁屏卡片 / APP 内，不依赖这条通知。
 */
export async function showPersistentNotification(_snapshot: PartnerSnapshot): Promise<void> {
  // 安卓前端已有原生保活通知，跳过 JS 这条，避免通知栏堆叠
  if (Platform.OS === 'android') return;

  // iOS：用本地日期做标记，不会因 UTC 跨天出错
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  let last = '';
  try { last = (await AsyncStorage.getItem(DAILY_NOTICE_DATE_KEY)) || ''; } catch {}
  if (last === today) return;
  try { await AsyncStorage.setItem(DAILY_NOTICE_DATE_KEY, today); } catch {}

  await Notifications.scheduleNotificationAsync({
    identifier: PERSISTENT_NOTIFICATION_ID,
    content: {
      title: '同行',
      body: '今日后台运行正常 ❤️',
      sound: false,
      data: { type: 'couple-location' },
    },
    trigger: null,
  });
}

/** 到家 / 离开提醒（v70 恢复）：TA 进出用户设置的常用地点时通知 */
export async function sendGeofenceNotification(
  placeName: string,
  emoji: string,
  isEnter: boolean,
): Promise<void> {
  try {
    const { loadSettings } = await import('./settings');
    const settings = await loadSettings();
    if (settings.alertOnGeofence === false) return;

    await Notifications.scheduleNotificationAsync({
      content: {
        title: `${emoji} TA ${isEnter ? '到达' : '离开'}了${placeName}`,
        body: isEnter ? ' TA 现在在这个地点附近' : ' TA 已经离开这个地点',
        sound: true,
        data: { type: 'geofence', enter: isEnter, place: placeName },
        ...(Platform.OS === 'android' ? { channelId: 'couple-geofence' } : {}),
      },
      trigger: null,
    });
  } catch (e) {
    console.warn('[同行] 围栏提醒发送失败:', e);
  }
}

export async function clearPersistentNotification(): Promise<void> {
  await Notifications.dismissNotificationAsync(PERSISTENT_NOTIFICATION_ID).catch(() => {});
}

/** 注册点击通知打开 APP 的处理 */
export function onNotificationTap(handler: (snapshot?: PartnerSnapshot) => void) {
  const sub = Notifications.addNotificationResponseReceivedListener((response) => {
    const data = response.notification.request.content.data;
    if (data?.type === 'couple-location') handler(data as unknown as PartnerSnapshot);
  });
  return () => sub.remove();
}
