import React, { useMemo, useRef } from 'react';
import { StyleSheet, View, TouchableOpacity, Text } from 'react-native';
import { WebView } from 'react-native-webview';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '@/theme';
import type { PartnerSnapshot } from '@/lib/types';
import { wgs84ToGcj02 } from '@/lib/route';
import leafletJs from '@/lib/leafletJsString';
import leafletCss from '@/lib/leafletCssString';

interface Props {
  snapshot: PartnerSnapshot | null;
}

const DEFAULT_LAT = 31.2304;
const DEFAULT_LON = 121.4737;
const DEFAULT_ZOOM = 15;

/**
 * 地图组件：WebView 内联 Leaflet + 高德瓦片。
 * 不依赖 Google Play 服务（GMS），国内安卓机（华为/小米等）可正常显示；iOS 同样适用。
 * Leaflet 资源已内联，无额外网络依赖；瓦片走高德公开瓦片服务（免 key）。
 */
export function PartnerMap({ snapshot }: Props) {
  const webRef = useRef<WebView>(null);
  // 高德瓦片使用 GCJ-02 坐标，先把 WGS-84 转成 GCJ-02
  const rawLat = snapshot?.latitude ?? DEFAULT_LAT;
  const rawLon = snapshot?.longitude ?? DEFAULT_LON;
  const [glat, glng] = useMemo(() => wgs84ToGcj02(rawLat, rawLon), [rawLat, rawLon]);
  const emoji = snapshot?.avatarEmoji ?? '📍';

  const html = useMemo(() => buildMapHtml(glat, glng, emoji), []); // 初始 HTML 只构建一次

  // 位置更新时，增量刷新 marker 与视野（不重建 WebView）
  React.useEffect(() => {
    const js = `window.__updatePartner && window.__updatePartner(${glat}, ${glng}, ${JSON.stringify(emoji)});`;
    webRef.current?.injectJavaScript(js);
  }, [glat, glng, emoji]);

  const locate = () => {
    webRef.current?.injectJavaScript(
      `window.__locatePartner && window.__locatePartner(${glat}, ${glng});`,
    );
  };

  return (
    <View style={styles.wrap}>
      <WebView
        ref={webRef}
        source={{ html }}
        style={StyleSheet.absoluteFill}
        originWhitelist={['*']}
        javaScriptEnabled
        domStorageEnabled
        scrollEnabled={false}
        bounces={false}
        showsHorizontalScrollIndicator={false}
        showsVerticalScrollIndicator={false}
        mediaPlaybackRequiresUserAction={false}
        onShouldStartLoadWithRequest={() => true}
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
function buildMapHtml(lat: number, lon: number, emoji: string): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
<style>
${leafletCss}
html, body, #map { margin:0; padding:0; width:100%; height:100%; overflow:hidden; background:#FCEEF2; }
.leaflet-container { font-family: -apple-system, "PingFang SC", sans-serif; }
.tpin { width:46px; height:46px; border-radius:23px; background:#fff; border:3px solid #FF5C8A;
  display:flex; align-items:center; justify-content:center; font-size:22px;
  box-shadow:0 4px 12px rgba(255,92,138,0.45); }
</style>
</head>
<body>
<div id="map"></div>
<script>${leafletJs}</script>
<script>
  var map = L.map('map', { zoomControl:false, attributionControl:false }).setView([${lat}, ${lon}], ${DEFAULT_ZOOM});
  L.tileLayer('https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}', {
    subdomains: ['1','2','3','4'], maxZoom: 18, minZoom: 3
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
