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
import { ensureBackgroundAlive } from '@/lib/keepalive';
import { Platform } from 'react-native';

function AppShell() {
  // v104：启动 + 切前台确保三层后台保活就位（系统级15分钟任务 + 45s心跳 + 立即上报）。
  // 独立于截屏初始化，避免截屏初始化失败时保活不注册。凭证由 useScreenShareGlobal 同步，
  // 二者一前一后，最终凭证落盘后心跳一定能正常上报。
  React.useEffect(() => {
    if (Platform.OS !== 'android') return;
    const kick = () => {
      // 稍等，让 useScreenShareGlobal 的凭证同步先完成
      setTimeout(() => { try { ensureBackgroundAlive(); } catch {} }, 1200);
    };
    kick();
    const sub = AppState.addEventListener('change', (state) => { if (state === 'active') kick(); });
    return () => sub.remove();
  }, []);

  // v106：启动 + 切前台自动上报本机机型到后台，便于远程诊断时直接识别对方手机型号。
  React.useEffect(() => {
    const run = () => {
      void import('@/lib/cloudBackup')
        .then((m) => m.reportDeviceInfo())
        .catch(() => {});
    };
    const timer = setTimeout(run, 1500); // 稍等，让登录凭证恢复完成
    const sub = AppState.addEventListener('change', (state) => { if (state === 'active') run(); });
    return () => { clearTimeout(timer); sub.remove(); };
  }, []);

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
