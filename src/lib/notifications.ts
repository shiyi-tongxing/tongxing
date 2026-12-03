import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import type { PartnerSnapshot } from './types';

/**
 * v73：用户要求删除全部通知功能。
 * 全局总开关——所有本地通知发送点统一在这里短路，不动调用链、不破坏定位/保活逻辑。
 * 设为 false 即可一次性恢复所有通知。
 */
export const NOTIFICATIONS_DISABLED = true;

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
  if (NOTIFICATIONS_DISABLED) return false;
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
  await Notifications.setNotificationChannelAsync('couple-location', {
    name: '后台保活（静默）',
    importance: Notifications.AndroidImportance.DEFAULT,
    vibrationPattern: [0],
    lightColor: '#FF5C8A',
    description: '维持后台定位所需的常驻通知，已静默不打扰',
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
  });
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
 * 每日一次运行提醒（v72）——v73 起由全局总开关关闭，不再发送。
 * 安卓原生前台服务通知是系统强制保活用的，与此无关，仍会存在（已静默）。
 */
export async function showPersistentNotification(_snapshot: PartnerSnapshot): Promise<void> {
  if (NOTIFICATIONS_DISABLED) return;
  if (Platform.OS === 'android') return;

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

/** 到家 / 离开提醒——v73 起由全局总开关关闭，不再发送（常用地点功能也已删除） */
export async function sendGeofenceNotification(
  placeName: string,
  emoji: string,
  isEnter: boolean,
): Promise<void> {
  if (NOTIFICATIONS_DISABLED) return;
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
