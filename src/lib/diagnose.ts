/**
 * 自诊断：把定位共享链路的关键状态汇总成可读文本，便于定位"看不到对方"的问题。
 * 只读，不修改任何数据。
 */
import { supabase, getMyUserId } from './supabase';
import { getPartnerId } from './session';

export interface DiagResult {
  myId: string;
  serverPartnerId: string;
  localPartnerId: string;
  myLatestLocation: string;
  partnerLatestLocation: string;
  serverPartnerOk: boolean;
  lines: string[];
}

function short(id: string | null | undefined): string {
  if (!id) return '空';
  return id.length > 8 ? id.slice(0, 8) + '…' : id;
}

export async function runDiagnose(): Promise<DiagResult> {
  const myId = await getMyUserId();
  const localPartnerId = await getPartnerId();

  let serverPartnerId: string | null = null;
  if (myId) {
    const { data } = await supabase
      .from('profiles')
      .select('partner_id')
      .eq('id', myId)
      .maybeSingle();
    serverPartnerId = (data as any)?.partner_id ?? null;
  }

  let myLoc = '无';
  let partnerLoc = '无';
  if (myId) {
    const { data } = await supabase
      .from('locations')
      .select('recorded_at, latitude, longitude')
      .eq('user_id', myId)
      .order('recorded_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (data) {
      myLoc = `${new Date((data as any).recorded_at).toLocaleTimeString('zh-CN')} (${(data as any).latitude.toFixed(3)},${(data as any).longitude.toFixed(3)})`;
    }
  }
  if (localPartnerId) {
    const { data } = await supabase
      .from('locations')
      .select('recorded_at, latitude, longitude')
      .eq('user_id', localPartnerId)
      .order('recorded_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (data) {
      partnerLoc = `${new Date((data as any).recorded_at).toLocaleTimeString('zh-CN')} (${(data as any).latitude.toFixed(3)},${(data as any).longitude.toFixed(3)})`;
    }
  }

  const serverPartnerOk = !!serverPartnerId && serverPartnerId === localPartnerId;
  const lines = [
    `我的账号：${short(myId)}`,
    `服务端伴侣：${short(serverPartnerId)}`,
    `本机伴侣：${short(localPartnerId)}`,
    `关系一致：${serverPartnerOk ? '是 ✓' : '否 ✗（需重新配对）'}`,
    `我的最新上报：${myLoc}`,
    `伴侣最新位置：${partnerLoc}`,
  ];

  return {
    myId: myId ?? '',
    serverPartnerId: serverPartnerId ?? '',
    localPartnerId: localPartnerId ?? '',
    myLatestLocation: myLoc,
    partnerLatestLocation: partnerLoc,
    serverPartnerOk,
    lines,
  };
}
