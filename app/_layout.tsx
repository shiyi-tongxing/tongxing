import React from 'react';
import { AppState } from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { PartnerProvider } from '@/hooks/usePartner';
import { useScreenShareGlobal } from '@/hooks/useScreenShareGlobal';
import { useMeetingDetection } from '@/hooks/useMeetingDetection';
import ErrorBoundary from '@/components/ErrorBoundary';
import ActivationGate from '@/components/ActivationGate';
import UpdateDialog from '@/components/UpdateDialog';
import { checkForUpdate, type UpdateInfo } from '@/lib/appUpdate';

function AppShell() {
  // 全局截屏请求处理：App 在前台任意页面收到请求都能自动截屏回传
  useScreenShareGlobal();
  // 全局见面自动识别：任意页面根据双方距离自动记录碰面
  useMeetingDetection();
  // v76：新版本提示——启动 + 回前台各查一次，弹窗不用系统通知（用户已删除通知功能）
  const [updateInfo, setUpdateInfo] = React.useState<UpdateInfo | null>(null);
  React.useEffect(() => {
    let alive = true;
    const run = () => {
      void checkForUpdate().then((info) => { if (alive && info) setUpdateInfo(info); }).catch(() => {});
    };
    const timer = setTimeout(run, 1500); // 启动稍等，避免和首页初始化抢资源
    const sub = AppState.addEventListener('change', (state) => { if (state === 'active') run(); });
    return () => { alive = false; clearTimeout(timer); sub.remove(); };
  }, []);
  // v73：全部通知功能已删除，不再注册后台检测与通知点击监听
  return (
    <>
      <StatusBar style="dark" />
      {updateInfo ? <UpdateDialog info={updateInfo} onClose={() => setUpdateInfo(null)} /> : null}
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
      <ActivationGate>
        <PartnerProvider>
          <AppShell />
        </PartnerProvider>
      </ActivationGate>
    </ErrorBoundary>
  );
}
