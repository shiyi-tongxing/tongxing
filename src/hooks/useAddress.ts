/** 异步解析坐标为中文地址，带缓存。供状态卡、轨迹列表等复用。 */
import { useEffect, useState } from 'react';
import { formatAddress } from '@/lib/address';

export function useAddress(lat: number | null | undefined, lon: number | null | undefined, enabled = true): string {
  const [text, setText] = useState<string>('位置更新中…');
  useEffect(() => {
    let alive = true;
    if (lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)) {
      setText('位置未知');
      return;
    }
    setText('解析地址中…');
    formatAddress(lat, lon, enabled).then((a) => {
      if (alive) setText(a);
    }).catch(() => {
      if (alive) setText('位置已更新');
    });
    return () => { alive = false; };
  }, [lat, lon, enabled]);
  return text;
}
