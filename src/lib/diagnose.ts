/**
 * 自诊断：把定位共享链路的关键状态汇总成可读文本，便于定位"看不到对方"的问题。
 * 增强版：额外检查定位权限、分享开关，并主动上报一次验证写入是否成功。
 */
import * as Location from 'expo-location';
import { supabase, getMyUserId, probeWriteLocation } from './supabase';
import { getPartnerId } from './session';
import { loadSettings } from './settings';
import { publishCurrentLocationOnce, lastPublishError, lastLocateError, isBackgroundTrackingActive, lastPublishOkAt } from './location';
import { detectDeviceFamily, deviceModelLabel, collectDeviceReport } from './device';
import { APP_VERSION_LABEL } from './appVersion';
import { getNativePosition, getNativeProviderInfo, hasNativeLocation } from './nativeLocation';
import { diagnoseLiveActivity } from './liveActivity';
import { Platform } from 'react-native';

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

  // —— 定位服务总开关 / provider 状态 ——
  // 注意：getProviderStatusAsync 的 gpsAvailable / networkAvailable 是 Android 专属字段，
  // 在 iOS 上恒为 false，照搬会误报「GPS=不可用 ✗ / 网络定位=不可用 ✗」红叉（iPhone 必现）。
  // iOS 上只显示系统定位服务总开关，真实定位能力以①取定位自检的精度为准（如 ±7m 即 GPS 级）。
  let providerInfo = '未知';
  try {
    const st = await Location.getProviderStatusAsync();
    if (Platform.OS === 'ios') {
      providerInfo = `定位服务总开关=${st.locationServicesEnabled ? '开 ✓' : '关 ✗（系统设置→隐私与安全性→定位服务）'}`;
    } else {
      const parts = [
        `定位服务总开关=${st.locationServicesEnabled ? '开' : '关 ✗'}`,
        `GPS=${st.gpsAvailable ? '可用' : '不可用 ✗'}`,
        `网络定位=${(st as any).networkAvailable ? '可用' : '不可用 ✗'}`,
      ];
      providerInfo = parts.join(' / ');
    }
  } catch (e) {
    providerInfo = '读取失败：' + (e instanceof Error ? e.message : String(e));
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
      publishResult = `有位置但未更新（写入去重或后台延迟，请稍后再点一次）`;
    } else {
      // 关键：把上报函数返回的真实错误显示出来，而不是笼统的「未写入数据库」。
      const reason = lastPublishError ? `原因：${lastPublishError}` : '未拿到错误详情';
      const idNote = authUserId ? `（诊断账号 ${short(authUserId)}）` : '（诊断未读到账号）';
      publishResult = `失败 ✗（未写入数据库）${idNote}，${reason}`;
    }
  } catch (e) {
    publishResult = '失败 ✗（' + (e instanceof Error ? e.message : String(e)) + '）';
  }

  // —— 分步自检①：裸取定位（不写库），看能否拿到坐标 ——
  // 安卓有原生模块时优先测原生（绕开 GMS），否则测 expo-location。
  let locateProbe = '未测';
  if (hasNativeLocation()) {
    try {
      const nativeProvider = await getNativeProviderInfo();
      const c = await getNativePosition(8000);
      locateProbe = c
        ? `原生定位成功 ✓（${c.latitude.toFixed(3)},${c.longitude.toFixed(3)} 精度±${Math.round(c.accuracy)}m / ${c.provider}）`
        : `原生定位失败 ✗（LocationManager 无有效坐标${lastLocateError ? '；' + lastLocateError : ''}）`;
      if (nativeProvider) locateProbe += `；provider: ${nativeProvider}`;
    } catch (e) {
      locateProbe = '原生定位异常 ✗（' + (e instanceof Error ? e.message : String(e)) + '）';
    }
  } else {
    try {
      let probeLoc: Location.LocationObject | null = null;
      for (const acc of [Location.LocationAccuracy.Highest, Location.LocationAccuracy.Balanced, Location.LocationAccuracy.Low]) {
        try {
          probeLoc = await Location.getCurrentPositionAsync({ accuracy: acc });
          if (probeLoc?.coords && Number.isFinite(probeLoc.coords.latitude)) break;
        } catch (e) {
          locateProbe = `精度${acc}失败：${e instanceof Error ? e.message : String(e)};`;
        }
      }
      if (probeLoc?.coords && Number.isFinite(probeLoc.coords.latitude)) {
        locateProbe = `成功 ✓（${probeLoc.coords.latitude.toFixed(3)},${probeLoc.coords.longitude.toFixed(3)} 精度±${Math.round(probeLoc.coords.accuracy ?? 0)}m）`;
      } else {
        const cached = await Location.getLastKnownPositionAsync({ maxAge: 10 * 60_000 });
        locateProbe += cached
          ? `实时定位失败，但缓存位置可用 ✓（${cached.coords.latitude.toFixed(3)},${cached.coords.longitude.toFixed(3)}）`
          : `失败 ✗（实时+缓存都拿不到坐标${lastLocateError ? '；' + lastLocateError : ''}）`;
      }
    } catch (e) {
      locateProbe = '失败 ✗（' + (e instanceof Error ? e.message : String(e)) + '）';
    }
  }

  // —— 分步自检②：裸写库（用测试坐标），看数据库是否接受写入 ——
  let writeProbe = '未测';
  try {
    const r = await probeWriteLocation();
    writeProbe = r.ok
      ? `成功 ✓（坐标 ${r.coords}）`
      : `失败 ✗（${r.error ?? '未知'}）`;
  } catch (e) {
    writeProbe = '失败 ✗（' + (e instanceof Error ? e.message : String(e)) + '）';
  }

  const serverPartnerOk = !!serverPartnerId && serverPartnerId === localPartnerId;

  // —— 后台存活状态（荣耀/华为等国产 ROM 的关键排查项）——
  let bgTracking = '未知';
  let lastOk = '无';
  try {
    const active = await isBackgroundTrackingActive();
    bgTracking = active
      ? '运行中 ✓（原生前台服务保活）'
      : Platform.OS === 'ios'
        ? '未运行 ✗（请授权「始终」并勿上划关闭 APP）'
        : '未运行 ✗（请打开 APP 一次以拉起后台服务）';
  } catch {
    bgTracking = '读取失败';
  }
  if (lastPublishOkAt > 0) {
    const ageMin = Math.round((Date.now() - lastPublishOkAt) / 60000);
    lastOk = ageMin < 1 ? '刚刚 ✓' : `${ageMin} 分钟前`;
  }

  // —— 灵动岛（Live Activity）状态 ——
  let liveActivity = '不支持';
  if (Platform.OS === 'ios') {
    try {
      const la = await diagnoseLiveActivity();
      if (!la.available) {
        liveActivity = '桥接不可用（构建问题）';
      } else if (la.systemEnabled === false) {
        liveActivity = '系统已关闭 ✗（设置→面容ID与密码→实时活动 需打开）';
      } else if (!la.active) {
        liveActivity = '未运行（打开APP几秒后会自动启动；确认开关已开、未开低电量模式）';
      } else {
        liveActivity = '运行中 ✓';
      }
    } catch {
      liveActivity = '读取失败';
    }
  }

  const family = detectDeviceFamily();
  const riskyRom = family === 'honor' || family === 'huawei' || family === 'xiaomi' || family === 'oppo' || family === 'vivo';
  // v106：诊断文本带上完整机型（型号代号 + 系统版本），一眼看清对方用什么手机
  const dev = collectDeviceReport(APP_VERSION_LABEL);
  const modelDetail = [dev.brand, dev.model, dev.modelId ? `(${dev.modelId})` : '', dev.osVersion ? `${dev.osName} ${dev.osVersion}` : ''].filter(Boolean).join(' ');

  const lines = [
    `机型：${deviceModelLabel()} / ROM=${family}`,
    `机型详情：${modelDetail}`,
    `我的账号：${short(myId)}`,
    `服务端伴侣：${short(serverPartnerId)}`,
    `本机伴侣：${short(localPartnerId)}`,
    `关系一致：${serverPartnerOk ? '是 ✓' : '否 ✗（需重新配对）'}`,
    `定位权限：前台=${fgStatus} / 后台=${bgStatus}`,
    `定位服务：${providerInfo}`,
    `共享我的位置开关：${settings.shareMyLocation ? '开 ✓' : '关 ✗（去设置打开）'}`,
    `后台服务：${bgTracking}`,
    `灵动岛：${liveActivity}`,
    `最近一次上报：${lastOk}`,
    `上报模式：每次采集都写库（之前模式）`,
    `①取定位自检：${locateProbe}`,
    `②直接写库自检：${writeProbe}`,
    `③完整上报测试：${publishResult}`,
    `我的最新上报：${before.text}`,
    `伴侣最新位置：${partnerLoc}`,
    ...(riskyRom ? ['⚠ 国产ROM：如后台服务未运行，请到首页「后台保活设置」完成白名单'] : []),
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
