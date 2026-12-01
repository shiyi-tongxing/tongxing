import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import { Platform } from 'react-native';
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

/**
 * 显示 / 刷新常驻通知。
 * v64：用户要求通知只保留悄悄话——这条常驻通知不再显示位置/停留等任何内容，
 * 仅用极简文案占位，目的是维持安卓前台服务的通知（系统强制，去掉会削弱后台保活）。
 * 真正的状态查看走桌面小组件 / 锁屏卡片；位置更新不发任何通知。
 */
export async function showPersistentNotification(_snapshot: PartnerSnapshot): Promise<void> {
  await Notifications.scheduleNotificationAsync({
    identifier: PERSISTENT_NOTIFICATION_ID,
    content: {
      title: '同行',
      body: '后台运行中 · 点开查看',
      sound: false,
      categoryIdentifier: 'couple-location',
      data: { type: 'couple-location' },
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
