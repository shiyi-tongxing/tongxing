import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import { Platform } from 'react-native';
import { formatDuration } from './geo';
import type { PartnerSnapshot } from './types';

/** 常驻通知的固定 ID，重复 schedule 同一个 ID 即更新内容 */
const PERSISTENT_NOTIFICATION_ID = 'couple-location-persistent';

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
  await Notifications.setNotificationChannelAsync('couple-location', {
    name: '伴侣位置',
    // 用 DEFAULT 而非 LOW：国产 ROM 对低优先级通知会连同前台服务一起冻结，
    // 提高优先级能显著提升后台定位服务的存活率。
    importance: Notifications.AndroidImportance.DEFAULT,
    vibrationPattern: [0],
    lightColor: '#FF5C8A',
    description: '常驻显示伴侣的位置与停留时间',
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
  });
}

/** 显示 / 刷新常驻通知。iOS 系统不允许真正不可清除的通知，以桌面小组件为主。 */
export async function showPersistentNotification(snapshot: PartnerSnapshot): Promise<void> {
  const place = snapshot.placeName ?? '位置未知';
  const stay = snapshot.staySeconds >= 60 ? ` · 已停留 ${formatDuration(snapshot.staySeconds)}` : '';
  await Notifications.scheduleNotificationAsync({
    identifier: PERSISTENT_NOTIFICATION_ID,
    content: {
      title: `${snapshot.avatarEmoji} ${snapshot.name}此刻在`,
      body: `${place}${stay}`,
      sound: false,
      categoryIdentifier: 'couple-location',
      data: { type: 'couple-location', latitude: snapshot.latitude, longitude: snapshot.longitude },
    },
    trigger: null,
  });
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
