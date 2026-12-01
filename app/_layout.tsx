import React from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { PartnerProvider } from '@/hooks/usePartner';
import { useScreenShareGlobal } from '@/hooks/useScreenShareGlobal';
import { useMeetingDetection } from '@/hooks/useMeetingDetection';
import ErrorBoundary from '@/components/ErrorBoundary';
import { registerWhisperBackgroundTask } from '@/lib/backgroundTasks';
import { isWhisperNotification } from '@/lib/whisperNotify';
import { router } from 'expo-router';
import { onNotificationTap } from '@/lib/notifications';

function AppShell() {
  // 全局截屏请求处理：App 在前台任意页面收到请求都能自动截屏回传
  useScreenShareGlobal();
  // 全局见面自动识别：任意页面根据双方距离自动记录碰面
  useMeetingDetection();
  // v64：注册后台悄悄话检测 + 点击通知打开悄悄话页
  React.useEffect(() => {
    void registerWhisperBackgroundTask();
    const unsub = onNotificationTap((_snap) => {});
    // 悄悄话通知点击 → 进悄悄话页（用独立监听，避免与位置通知的 handler 混淆）
    const Notifications = require('expo-notifications');
    const sub = Notifications.addNotificationResponseReceivedListener((response: any) => {
      if (isWhisperNotification(response?.notification?.request?.content?.data)) {
        router.push('/notes');
      }
    });
    return () => { try { unsub(); } catch {} try { sub.remove(); } catch {} };
  }, []);
  return (
    <>
      <StatusBar style="dark" />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: '#FFF8FA' },
          animation: 'slide_from_right',
        }}
      >
        <Stack.Screen name="index" />
        <Stack.Screen name="pair" />
        <Stack.Screen name="settings" />
        <Stack.Screen name="stays" />
        <Stack.Screen name="trail" />
        <Stack.Screen name="moments" />
        <Stack.Screen name="geofences" />
        <Stack.Screen name="account" />
        <Stack.Screen name="keepalive" />
        <Stack.Screen name="anniversaries" />
        <Stack.Screen name="screenShare" />
        <Stack.Screen name="dailyLog" />
        <Stack.Screen name="notes" />
        <Stack.Screen name="meetings" />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  return (
    <ErrorBoundary>
      <PartnerProvider>
        <AppShell />
      </PartnerProvider>
    </ErrorBoundary>
  );
}
