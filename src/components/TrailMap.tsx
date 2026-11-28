import React, { useMemo, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';
import leafletJs from '@/lib/leafletJsString';
import leafletCss from '@/lib/leafletCssString';
import { wgs84ToGcj02, outOfChina } from '@/lib/route';
import type { LocationRow } from '@/lib/types';

interface Props {
  points: LocationRow[];
}

/**
 * 轨迹地图：WebView + Leaflet，把一串历史位置点连成线。
 * 高德瓦片用 GCJ-02，先把 WGS-84 坐标批量转换。
 */
export function TrailMap({ points }: Props) {
  const webRef = useRef<WebView>(null);

  // 转成 GCJ-02 并降采样，避免 WebView 注入过大
  const trail = useMemo(() => {
    const pts = points
      .filter((p) => p.latitude != null && p.longitude != null)
      .map((p) => {
        const [lat, lng] = wgs84ToGcj02(p.latitude, p.longitude);
        return [Number(lat.toFixed(6)), Number(lng.toFixed(6))];
      });
    // 超过 600 点时等距抽样
    if (pts.length <= 600) return pts;
    const step = Math.ceil(pts.length / 600);
    const sampled = pts.filter((_, i) => i % step === 0);
    if (sampled[sampled.length - 1] !== pts[pts.length - 1]) sampled.push(pts[pts.length - 1]);
    return sampled;
  }, [points]);

  // 轨迹首点判断是否海外 → 切换瓦片源（轨迹一般在同一国家或地区）
  const isAbroad = useMemo(() => {
    const first = points.find((p) => p.latitude != null && p.longitude != null);
    return first ? outOfChina(first.latitude, first.longitude) : false;
  }, [points]);

  const html = useMemo(() => buildTrailHtml(trail, isAbroad), [trail, isAbroad]);

  return (
    <View style={styles.wrap}>
      <WebView
        ref={webRef}
        source={{ html }}
        style={StyleSheet.absoluteFill}
        originWhitelist={['*']}
        javaScriptEnabled
        domStorageEnabled
        bounces={false}
        showsHorizontalScrollIndicator={false}
        showsVerticalScrollIndicator={false}
      />
    </View>
  );
}

function buildTrailHtml(trail: number[][], isAbroad: boolean): string {
  const hasTrail = trail.length > 0;
  const start = hasTrail ? trail[0] : [31.2304, 121.4737];
  const trailJson = JSON.stringify(trail);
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
.leaflet-container { font-family: -apple-system, "PingFang SC", sans-serif; }
.dot { width:22px; height:22px; border-radius:11px; background:#fff; display:flex; align-items:center; justify-content:center; font-size:12px; font-weight:bold; box-shadow:0 2px 6px rgba(0,0,0,0.25); }
.dot-start { border:3px solid #4CAF50; color:#4CAF50; }
.dot-end { border:3px solid #FF5C8A; color:#FF5C8A; }
</style>
</head>
<body>
<div id="map"></div>
<script>${leafletJs}</script>
<script>
  var map = L.map('map', {
    zoomControl:true, attributionControl:false,
    touchZoom:true, scrollWheelZoom:true, doubleClickZoom:true, boxZoom:true
  }).setView([${start[0]}, ${start[1]}], 14);
  L.tileLayer('${tileUrl}', {
    ${tileSubdomains} maxZoom: ${isAbroad ? '19' : '18'}, minZoom: 3
  }).addTo(map);
  var trail = ${trailJson};
  if (trail.length > 1) {
    L.polyline(trail, { color:'#FF5C8A', weight:4, opacity:0.85, lineJoin:'round' }).addTo(map);
    L.circleMarker(trail[0], { radius:5, color:'#4CAF50', fillColor:'#4CAF50', fillOpacity:1 }).addTo(map);
    L.circleMarker(trail[trail.length-1], { radius:5, color:'#FF5C8A', fillColor:'#FF5C8A', fillOpacity:1 }).addTo(map);
    try { map.fitBounds(L.latLngBounds(trail).pad(0.15)); } catch(e) {}
  } else if (trail.length === 1) {
    L.circleMarker(trail[0], { radius:6, color:'#FF5C8A', fillColor:'#FF5C8A', fillOpacity:1 }).addTo(map);
    map.setView(trail[0], 15);
  }
</script>
</body>
</html>`;
}

const styles = StyleSheet.create({
  wrap: {
    height: 280,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#FCEEF2',
    marginHorizontal: 16,
  },
});
