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
 * 显示 / 刷新常驻通知（v70 静默化）。
 * 安卓系统强制要求前台服务必须有一条可见通知，删掉会导致后台定位服务被杀、位置不再更新。
 * 因此改为「低优先级 + 无声 + 不振动 + 锁屏隐藏」，最大化降低打扰，同时保住后台存活。
 * iOS 端这条本地通知同样不响铃、不弹角标。真正状态查看走小组件/锁屏卡片。
 */
export async function showPersistentNotification(_snapshot: PartnerSnapshot): Promise<void> {
  await Notifications.scheduleNotificationAsync({
    identifier: PERSISTENT_NOTIFICATION_ID,
    content: {
      title: '同行',
      body: '后台运行中',
      sound: false,
      data: { type: 'couple-location' },
      ...(Platform.OS === 'android' ? { channelId: 'couple-location' } : {}),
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
