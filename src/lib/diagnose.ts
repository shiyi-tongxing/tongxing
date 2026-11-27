/**
 * 自诊断：把定位共享链路的关键状态汇总成可读文本，便于定位"看不到对方"的问题。
 * 增强版：额外检查定位权限、分享开关，并主动上报一次验证写入是否成功。
 */
import * as Location from 'expo-location';
import { supabase, getMyUserId } from './supabase';
import { getPartnerId } from './session';
import { loadSettings } from './settings';
import { publishCurrentLocationOnce, lastPublishError } from './location';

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

async function readMyLatest(): Promise<{ text: string; ts: number }> {
  const myId = await getMyUserId();
  if (!myId) return { text: '无', ts: 0 };
  const { data } = await supabase
    .from('locations')
    .select('recorded_at, latitude, longitude')
    .eq('user_id', myId)
    .order('recorded_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!data) return { text: '无', ts: 0 };
  const row = data as any;
  const ts = new Date(row.recorded_at).getTime();
  return {
    text: `${new Date(ts).toLocaleTimeString('zh-CN')} (${row.latitude.toFixed(3)},${row.longitude.toFixed(3)})`,
    ts,
  };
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

  const before = await readMyLatest();

  let partnerLoc = '无';
  if (localPartnerId) {
    const { data } = await supabase
      .from('locations')
      .select('recorded_at, latitude, longitude')
      .eq('user_id', localPartnerId)
      .order('recorded_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (data) {
      const row = data as any;
      partnerLoc = `${new Date(row.recorded_at).toLocaleTimeString('zh-CN')} (${row.latitude.toFixed(3)},${row.longitude.toFixed(3)})`;
    }
  }

  // —— 权限 / 开关自检 ——
  let fgStatus = '未知';
  let bgStatus = '未知';
  try {
    const fg = await Location.getForegroundPermissionsAsync();
    fgStatus = fg.status;
    const bg = await Location.getBackgroundPermissionsAsync();
    bgStatus = bg.status;
  } catch (e) {
    fgStatus = '读取失败';
  }
  const settings = await loadSettings();

  // —— 主动上报一次，验证写入链路 ——
  let publishResult = '未触发';
  try {
    // 诊断读到的账号与写入用的账号必须一致，否则「写到 A 账号、读 B 账号」会误判。
    const authUserId = await getMyUserId();
    await publishCurrentLocationOnce();
    await new Promise((r) => setTimeout(r, 2500));
    const after = await readMyLatest();
    if (after.ts > before.ts) {
      publishResult = `成功 ✓（新位置 ${after.text}）`;
    } else if (after.text !== '无') {
      publishResult = `有位置但未更新（30 秒节流内，请稍后再点一次）`;
    } else {
      // 关键：把上报函数返回的真实错误显示出来，而不是笼统的「未写入数据库」。
      const reason = lastPublishError ? `原因：${lastPublishError}` : '未拿到错误详情';
      const idNote = authUserId ? `（诊断账号 ${short(authUserId)}）` : '（诊断未读到账号）';
      publishResult = `失败 ✗（未写入数据库）${idNote}，${reason}`;
    }
  } catch (e) {
    publishResult = '失败 ✗（' + (e instanceof Error ? e.message : String(e)) + '）';
  }

  const serverPartnerOk = !!serverPartnerId && serverPartnerId === localPartnerId;
  const lines = [
    `我的账号：${short(myId)}`,
    `服务端伴侣：${short(serverPartnerId)}`,
    `本机伴侣：${short(localPartnerId)}`,
    `关系一致：${serverPartnerOk ? '是 ✓' : '否 ✗（需重新配对）'}`,
    `定位权限：前台=${fgStatus} / 后台=${bgStatus}`,
    `共享我的位置开关：${settings.shareMyLocation ? '开 ✓' : '关 ✗（去设置打开）'}`,
    `主动上报测试：${publishResult}`,
    `我的最新上报：${before.text}`,
    `伴侣最新位置：${partnerLoc}`,
  ];

  return {
    myId: myId ?? '',
    serverPartnerId: serverPartnerId ?? '',
    localPartnerId: localPartnerId ?? '',
    myLatestLocation: before.text,
    partnerLatestLocation: partnerLoc,
    serverPartnerOk,
    lines,
  };
}
