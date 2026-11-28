import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';
import leafletJs from '@/lib/leafletJsString';
import leafletCss from '@/lib/leafletCssString';
import { wgs84ToGcj02, outOfChina } from '@/lib/route';

export interface MomentPoint {
  latitude: number;
  longitude: number;
  label: string;
  myCount: number;
  partnerCount: number;
}

interface Props {
  points: MomentPoint[];
}

/** 共同足迹地图：把双方都到过的地点打上心形标记 */
export function MomentsMap({ points }: Props) {
  const html = useMemo(() => buildHtml(points), [points]);
  return (
    <View style={styles.wrap}>
      <WebView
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

function buildHtml(points: MomentPoint[]): string {
  const marks = points
    .filter((p) => p.latitude != null && p.longitude != null)
    .map((p) => {
      const [lat, lng] = wgs84ToGcj02(p.latitude, p.longitude);
      return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)), label: p.label };
    })
    .slice(0, 120); // 上限，避免 WebView 注入过大
  const center = marks.length ? [marks[0].lat, marks[0].lng] : [31.2304, 121.4737];
  const marksJson = JSON.stringify(marks);
  // 首个足迹点判断是否海外 → 切换瓦片源
  const first = points.find((p) => p.latitude != null && p.longitude != null);
  const isAbroad = first ? outOfChina(first.latitude, first.longitude) : false;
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
.moment-icon { background:transparent; border:none; }
.heart {
  width:30px; height:30px; line-height:30px; text-align:center;
  font-size:20px; color:#FF5C8A; text-shadow:0 1px 3px rgba(0,0,0,0.2);
}
.leaflet-popup-content { font-size:13px; color:#2B2230; }
</style>
</head>
<body>
<div id="map"></div>
<script>${leafletJs}</script>
<script>
  var map = L.map('map', {
    zoomControl:true, attributionControl:false,
    touchZoom:true, scrollWheelZoom:true, doubleClickZoom:true, boxZoom:true
  }).setView([${center[0]}, ${center[1]}], 13);
  L.tileLayer('${tileUrl}', {
    ${tileSubdomains} maxZoom: ${isAbroad ? '19' : '18'}, minZoom: 3
  }).addTo(map);
  var marks = ${marksJson};
  var bounds = [];
  var heartIcon = L.divIcon({ className:'moment-icon', html:'<div class="heart">💗</div>', iconSize:[30,30], iconAnchor:[15,15] });
  marks.forEach(function(m){
    L.marker([m.lat, m.lng], { icon: heartIcon }).addTo(map).bindPopup(m.label);
    bounds.push([m.lat, m.lng]);
  });
  if (bounds.length > 1) { try { map.fitBounds(L.latLngBounds(bounds).pad(0.2)); } catch(e){} }
  else if (bounds.length === 1) { map.setView(bounds[0], 15); }
</script>
</body>
</html>`;
}

const styles = StyleSheet.create({
  wrap: {
    height: 300,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#FCEEF2',
    marginHorizontal: 16,
  },
});
