/**
 * 见面自动识别（全局挂载，任意页面都生效）。
 *
 * 复用 usePartner 提供的伴侣快照：其中 distanceMeters 是「我」与「TA」的实时距离，
 * isLive 表示对方位置是否新鲜。每当这两个值变化，就驱动 meetings.ts 的状态机：
 *  - 进入近距离且冷却已过 → 自动记一次见面（双方共享，实时同步）
 *  - 分开足够远 → 结束本次见面，重置状态，等待下次
 *
 * 只在已配对、非演示模式下运行；并发用一个 Promise 链串行化，避免重复计数。
 */
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { usePartner } from './usePartner';
import { evaluateMeeting } from '@/lib/meetings';
import { isDemoMode } from '@/lib/demo';

export function useMeetingDetection() {
  const { snapshot, partnerId } = usePartner();
  const busyRef = useRef(false);
  const lastKeyRef = useRef('');

  const distance = snapshot?.distanceMeters ?? null;
  const isLive = snapshot?.isLive ?? false;
  const lat = snapshot?.latitude ?? null;
  const lng = snapshot?.longitude ?? null;
  const placeName = snapshot?.placeName ?? null;

  const run = () => {
    if (busyRef.current) return;
    if (!partnerId || isDemoMode()) return;
    if (distance == null || !isLive) return;

    // 用「距离分档 + 在线状态」做去重键：同一档位内不重复评价，
    // 避免位置每次微动都触发一次状态机读写。分档：每 25 米一档。
    const bucket = Math.floor(distance / 25);
    const key = `${bucket}|${isLive ? 1 : 0}|${partnerId}`;
    if (key === lastKeyRef.current) return;

    busyRef.current = true;
    lastKeyRef.current = key;
    void evaluateMeeting({ distanceMeters: distance, lat, lng, placeName, isLive })
      .catch(() => {})
      .finally(() => { busyRef.current = false; });
  };

  // 快照变化时评价（距离分档去重在函数内部）
  useEffect(() => { run(); }, [distance, isLive, lat, lng, placeName, partnerId]);

  // 从后台切回前台时强制评价一次：清掉去重键，确保分开/重逢能被识别
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        lastKeyRef.current = '';
        run();
      }
    });
    return () => sub.remove();
  });
}
