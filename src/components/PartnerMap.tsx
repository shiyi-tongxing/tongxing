import React, { useMemo, useRef, useState } from 'react';
import { StyleSheet, View, TouchableOpacity, Text } from 'react-native';
import { WebView } from 'react-native-webview';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '@/theme';
import type { PartnerSnapshot } from '@/lib/types';
import { wgs84ToGcj02, outOfChina } from '@/lib/route';
import leafletJs from '@/lib/leafletJsString';
import leafletCss from '@/lib/leafletCssString';

interface Props {
  snapshot: PartnerSnapshot | null;
  /** 本机刚点报平安的心情 —— 点击后地图上弹出一个醒目的位置图标 */
  moodEmoji?: { emoji: string; label: string; nonce: number } | null;
}

const DEFAULT_LAT = 31.2304;
const DEFAULT_LON = 121.4737;
const DEFAULT_ZOOM = 15;

/**
 * 地图组件：WebView 内联 Leaflet + 高德瓦片。
 * 不依赖 Google Play 服务（GMS），国内安卓机（华为/小米等）可正常显示；iOS 同样适用。
 * Leaflet 资源已内联，无额外网络依赖；瓦片走高德公开瓦片服务（免 key）。
 *
 * v29 修复 iOS 偶发白屏：
 *  - WebView 加载完成后探测瓦片是否真正渲染，未渲染则自动重建（最多 2 次）。
 *  - 用 key 强制重建 WKWebView，绕开偶发的内联脚本未执行问题。
 */
export function PartnerMap({ snapshot, moodEmoji }: Props) {
  const webRef = useRef<WebView>(null);
  // 高德瓦片使用 GCJ-02 坐标，先把 WGS-84 转成 GCJ-02
  const rawLat = snapshot?.latitude ?? DEFAULT_LAT;
  const rawLon = snapshot?.longitude ?? DEFAULT_LON;
  // 海外坐标不做 GCJ-02 转换（高德偏移只对中国境内有效），且改用 OSM 瓦片
  const isAbroad = outOfChina(rawLat, rawLon);
  const [glat, glng] = useMemo(
    () => (isAbroad ? [rawLat, rawLon] as [number, number] : wgs84ToGcj02(rawLat, rawLon)),
    [rawLat, rawLon, isAbroad],
  );
  const emoji = snapshot?.avatarEmoji ?? '📍';

  // WebView 重建计数：瓦片未渲染时自增，强制挂载全新 WKWebView
  const [mapKey, setMapKey] = useState(0);
  const reloadAttempts = useRef(0);
  const everRendered = useRef(false);

  // mapKey 变化（白屏重建）或跨国（切换瓦片源）时重建 HTML
  const html = useMemo(
    () => buildMapHtml(glat, glng, emoji, isAbroad),
    [mapKey, isAbroad], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // 位置更新时，增量刷新 marker 与视野（不重建 WebView）
  React.useEffect(() => {
    const js = `window.__updatePartner && window.__updatePartner(${glat}, ${glng}, ${JSON.stringify(emoji)});`;
    webRef.current?.injectJavaScript(js);
  }, [glat, glng, emoji]);

  // 点报平安后，在头像位置弹出中文心情标签（几秒后自动消失）。
  const moodNonce = moodEmoji?.nonce;
  React.useEffect(() => {
    if (!moodEmoji) return;
    const js = `window.__showMoodPin && window.__showMoodPin(${JSON.stringify(moodEmoji.label || '平安')});`;
    webRef.current?.injectJavaScript(js);
  }, [moodNonce]);

  const locate = () => {
    webRef.current?.injectJavaScript(
      `window.__locatePartner && window.__locatePartner(${glat}, ${glng});`,
    );
  };

  // 瓦片渲染检测：注入脚本读取 Leaflet 已加载的瓦片数量，回传原生。
  // 若为 0（白屏），自动重建 WebView；已成功渲染过则不再干预后续偶发抖动。
  const checkRendered = () => {
    webRef.current?.injectJavaScript(`
      (function(){
        try {
          var tiles = document.querySelectorAll('img.leaflet-tile-loaded').length;
          window.ReactNativeWebView && window.ReactNativeWebView.postMessage(
            JSON.stringify({ type:'tilecheck', loaded: tiles })
          );
        } catch(e) {
          window.ReactNativeWebView && window.ReactNativeWebView.postMessage(
            JSON.stringify({ type:'tilecheck', loaded: 0 })
          );
        }
      })();
    `);
  };

  const onMessage = (event: { nativeEvent: { data: string } }) => {
    let msg: { type?: string; loaded?: number } = {};
    try { msg = JSON.parse(event.nativeEvent.data); } catch { return; }
    if (msg.type !== 'tilecheck') return;
    if ((msg.loaded ?? 0) > 0) {
      everRendered.current = true;
      reloadAttempts.current = 0;
      return;
    }
    // 白屏：尚未成功渲染过，且重试次数未超上限 → 重建 WebView
    if (!everRendered.current && reloadAttempts.current < 2) {
      reloadAttempts.current += 1;
      setTimeout(() => setMapKey((k) => k + 1), 300);
    }
  };

  return (
    <View style={styles.wrap}>
      <WebView
        key={mapKey}
        ref={webRef}
        source={{ html, baseUrl: 'https://vrxpmzashzvuzhbizqph.supabase.co/' }}
        style={StyleSheet.absoluteFill}
        originWhitelist={['*']}
        javaScriptEnabled
        domStorageEnabled
        bounces={false}
        showsHorizontalScrollIndicator={false}
        showsVerticalScrollIndicator={false}
        mediaPlaybackRequiresUserAction={false}
        onShouldStartLoadWithRequest={() => true}
        onMessage={onMessage}
        onLoadEnd={() => {
          // 加载完成后补发位置与心情图标（首次挂载时 effect 可能早于加载）
          webRef.current?.injectJavaScript(
            `window.__updatePartner && window.__updatePartner(${glat}, ${glng}, ${JSON.stringify(emoji)});`,
          );
          if (moodEmoji) {
            webRef.current?.injectJavaScript(
              `window.__showMoodPin && window.__showMoodPin(${JSON.stringify(moodEmoji.label || '平安')});`,
            );
          }
          // 延迟探测瓦片渲染结果（给网络瓦片一点加载时间）
          setTimeout(checkRendered, 1800);
        }}
        onError={() => {
          // WebView 本身加载失败 → 也尝试重建一次
          if (!everRendered.current && reloadAttempts.current < 2) {
            reloadAttempts.current += 1;
            setTimeout(() => setMapKey((k) => k + 1), 300);
          }
        }}
      />

      <TouchableOpacity style={styles.locateBtn} onPress={locate} activeOpacity={0.85}>
        <Ionicons name="locate" size={20} color={theme.colors.primary} />
      </TouchableOpacity>

      {snapshot?.isLive && (
        <View style={styles.liveBadge}>
          <View style={styles.liveDot} />
          <Text style={styles.liveText}>实时共享中</Text>
        </View>
      )}
    </View>
  );
}

/** 生成 WebView 内的完整 HTML（Leaflet CSS/JS 全部内联） */
function buildMapHtml(lat: number, lon: number, emoji: string, isAbroad: boolean): string {
  // 国内用高德瓦片（中文标注、GCJ-02）；海外用 OpenStreetMap（全球覆盖、WGS-84）
  const tileUrl = isAbroad
    ? 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
    : 'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}';
  const tileSubdomains = isAbroad ? '' : "subdomains: ['1','2','3','4'], ";
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=6, user-scalable=yes" />
<style>
${leafletCss}
html, body, #map { margin:0; padding:0; width:100%; height:100%; overflow:hidden; background:#FCEEF2; }
.leaflet-container { font-family: -apple-system, "PingFang SC", sans-serif; touch-action: pan-x pan-y; }
.tpin { width:46px; height:46px; border-radius:23px; background:#fff; border:3px solid #FF5C8A;
  display:flex; align-items:center; justify-content:center; font-size:22px;
  box-shadow:0 4px 12px rgba(255,92,138,0.45); }
.mood-bubble-wrap { display:flex; align-items:center; justify-content:center; }
.mood-bubble { width:120px; display:flex; align-items:center; justify-content:center; }
.mood-pin { padding:8px 16px; max-width:114px; border-radius:22px; background:#FF5C8A; border:2px solid #fff;
  display:flex; align-items:center; justify-content:center; font-size:15px; font-weight:700; color:#fff; white-space:nowrap;
  box-shadow:0 4px 14px rgba(255,92,138,0.5); }
</style>
</head>
<body>
<div id="map"></div>
<script>${leafletJs}</script>
<script>
  var map = L.map('map', {
    zoomControl:false, attributionControl:false,
    touchZoom:true, scrollWheelZoom:true, doubleClickZoom:true, boxZoom:true,
    tapping:false
  }).setView([${lat}, ${lon}], ${DEFAULT_ZOOM});
  L.tileLayer('${tileUrl}', {
    ${tileSubdomains} maxZoom: ${isAbroad ? '19' : '18'}, minZoom: 3
  }).addTo(map);

  var icon = L.divIcon({ className:'', html:'<div class="tpin">${emoji}</div>', iconSize:[46,46], iconAnchor:[23,23] });
  var marker = L.marker([${lat}, ${lon}], { icon: icon }).addTo(map);
  var circle = L.circle([${lat}, ${lon}], { radius:120, color:'rgba(255,92,138,0.35)',
    weight:1, fillColor:'rgba(255,92,138,0.12)', fillOpacity:1 }).addTo(map);

  window.__updatePartner = function(la, lo, em) {
    marker.setLatLng([la, lo]);
    circle.setLatLng([la, lo]);
    marker.setIcon(L.divIcon({ className:'', html:'<div class="tpin">'+em+'</div>', iconSize:[46,46], iconAnchor:[23,23] }));
    map.panTo([la, lo]);
  };
  window.__locatePartner = function(la, lo) {
    map.flyTo([la, lo], ${DEFAULT_ZOOM}, { duration: 0.6 });
  };
  var moodLayer = null;
  window.__showMoodPin = function(label) {
    if (moodLayer) { map.removeLayer(moodLayer); moodLayer = null; }
    var pos = marker.getLatLng();
    var safe = String(label || '平安').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    var pin = L.divIcon({
      className:'mood-bubble-wrap',
      html:'<div class="mood-bubble"><div class="mood-pin">'+safe+'</div></div>',
      iconSize:[120,44], iconAnchor:[60,54]
    });
    var m = L.marker(pos, { icon: pin, interactive:false }).addTo(map);
    moodLayer = m;
    setTimeout(function(){ if (moodLayer === m) { map.removeLayer(m); moodLayer = null; } }, 4000);
  };
  // 供原生探测：当前已加载的瓦片数
  window.__tileCount = function(){ return document.querySelectorAll('img.leaflet-tile-loaded').length; };
</script>
</body>
</html>`;
}

const styles = StyleSheet.create({
  wrap: {
    height: 300,
    borderRadius: theme.radius.lg,
    overflow: 'hidden',
    backgroundColor: theme.colors.primarySoft,
    marginHorizontal: 16,
  },
  locateBtn: {
    position: 'absolute',
    right: 12,
    bottom: 12,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: theme.colors.white,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 6,
    elevation: 4,
  },
  liveBadge: {
    position: 'absolute',
    left: 12,
    bottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.92)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: theme.colors.green,
    marginRight: 6,
  },
  liveText: { fontSize: theme.font.xs, color: theme.colors.text, fontWeight: '600' },
});
