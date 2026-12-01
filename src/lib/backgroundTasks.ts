/**
 * 后台任务（v64）：唯一用途——检测对方是否更新了悄悄话，更新则发本地通知。
 * 使用 expo-background-fetch：
 *   - iOS：系统约每 15 分钟唤醒一次（不精确，系统按电量/使用习惯调度）
 *   - 安卓：与 Doze 心跳配合，前台/后台由 expo 调度
 * 免费侧载无 APNs，无法做真推送，这是最接近的方案。
 */
import * as BackgroundFetch from 'expo-background-fetch';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';
import { checkWhisperUpdate } from './whisperNotify';
import { syncWhisperForLockScreen } from './homeWhisper';

const TASK_NAME = 'tongxing-whisper-check';

TaskManager.defineTask(TASK_NAME, async () => {
  try {
    // 对方改写悄悄话时：发通知 + 更新速览记录 + 重绘 iPhone 锁屏卡片（文案变化才重绘）
    await syncWhisperForLockScreen();
    const notified = await checkWhisperUpdate();
    return notified ? BackgroundFetch.BackgroundFetchResult.NewData : BackgroundFetch.BackgroundFetchResult.NoData;
  } catch {
    return BackgroundFetch.BackgroundFetchResult.Failed;
  }
});

/** App 启动时注册后台检测任务（幂等） */
export async function registerWhisperBackgroundTask(): Promise<void> {
  try {
    const registered = await TaskManager.isTaskRegisteredAsync(TASK_NAME);
    if (registered) return;
    await BackgroundFetch.registerTaskAsync(TASK_NAME, {
      minimumInterval: Platform.OS === 'ios' ? 15 : 15,
      stopOnTerminate: false,
      startOnBoot: true,
    });
  } catch (e) {
    console.warn('[同行] 后台悄悄话检测注册失败:', e);
  }
}
