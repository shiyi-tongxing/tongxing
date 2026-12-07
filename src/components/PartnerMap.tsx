import React, { useMemo, useRef, useState } from 'react';
import { StyleSheet, View, TouchableOpacity, Text, ActivityIndicator } from 'react-native';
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
 *
 * v84 关键修复（iOS 27 时好时坏白屏）：
 *  v59 把 Leaflet JS 从 HTML 里拆出去，改走 injectedJavaScriptBeforeContentLoaded 注入，
 *  再靠 init 脚本轮询 window.L。这套「注入 + 轮询」在 iOS WKWebView 上存在竞态：
 *  注入脚本与页面脚本的执行先后不稳定，window.L 有时赶不上初始化 → 白屏（时好时坏），
 *  而安卓不受影响。这正是「苹果偶发白屏、安卓正常」的根因。
 *  v84 改回：把 Leaflet JS 作为同步 <script> 直接内联进 HTML。脚本同步执行，
 *  window.L 在初始化脚本运行前必定就绪，彻底消除竞态。安卓同样正常（本来就是内联方案）。
 *  保留 maperror 诊断、瓦片检测、自动重建、marker/悄悄话/心情等全部功能。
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

  // WebView 重建计数：地图未就绪时自增，强制挂载全新 WKWebView
  const [mapKey, setMapKey] = useState(0);
  const reloadAttempts = useRef(0);
  const everRendered = useRef(false);
  // 渲染状态：用于原生层兜底提示（地图始终出不来时不再只显示纯白）
  const [renderState, setRenderState] = useState<'loading' | 'ready' | 'failed'>('loading');

  // mapKey 变化（白屏重建）或跨国（切换瓦片源）时重建 HTML
  const html = useMemo(
    () => buildMapHtml(glat, glng, emoji, isAbroad),
    [mapKey, isAbroad], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // 位置更新时，增量刷新 marker 与视野（不重建 WebView）。
  // 同时写入 window.__target，确保初始化脚本晚于本 effect 执行时也能定位到最新位置。
  React.useEffect(() => {
    const js = `try{window.__target=[${glat},${glng},${JSON.stringify(emoji)}];}catch(e){}` +
      `window.__updatePartner && window.__updatePartner(${glat}, ${glng}, ${JSON.stringify(emoji)});`;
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

  // 地图内部诊断（maperror）与瓦片渲染检测（tilecheck）统一入口。
  const onMessage = (event: { nativeEvent: { data: string } }) => {
    let msg: { type?: string; loaded?: number; h?: number; msg?: string } = {};
    try { msg = JSON.parse(event.nativeEvent.data); } catch { return; }

    if (msg.type === 'maperror') {
      console.warn('[同行] 地图内部错误:', msg.msg);
      // 尚未成功渲染过且重试未超上限 → 重建 WebView
      if (!everRendered.current && reloadAttempts.current < 2) {
        reloadAttempts.current += 1;
        setTimeout(() => setMapKey((k) => k + 1), 300);
      } else if (!everRendered.current) {
        setRenderState('failed');
      }
      return;
    }

    // v95：首次尺寸上报，仅用于诊断日志，不参与失败判定
    if (msg.type === 'sizeinfo') {
      console.log('[同行] 地图首次尺寸 h=', msg.h, '瓦片=', msg.loaded);
      return;
    }

    // v98：ready 之后仍持续心跳检测，若瓦片在屏幕上消失（WKWebView 合成层失效），
    // 连续 3 次失效就重建 WebView。这是 v95「单次成功即永久停止」漏洞的兜底。
    if (msg.type === 'mapstalled') {
      console.warn('[同行] 地图 ready 后瓦片消失，重建 WebView');
      everRendered.current = false;
      if (reloadAttempts.current < 4) {
        reloadAttempts.current += 1;
        setRenderState('loading');
        setTimeout(() => setMapKey((k) => k + 1), 200);
      } else {
        setRenderState('failed');
      }
      return;
    }

    if (msg.type !== 'tilecheck') return;
    // v86：容器高度为 0 说明 iOS 首次布局还没撑开，不算真正失败——
    // 让 WebView 内的 ResizeObserver/fixSize 继续处理，这里不触发重建。
    if ((msg.h ?? -1) <= 0) return;
    if ((msg.loaded ?? 0) > 0) {
      everRendered.current = true;
      reloadAttempts.current = 0;
      setRenderState('ready');
      return;
    }
    // 瓦片为 0：尚未成功渲染过，且重试次数未超上限 → 重建 WebView
    if (!everRendered.current && reloadAttempts.current < 2) {
      reloadAttempts.current += 1;
      setTimeout(() => setMapKey((k) => k + 1), 300);
    } else if (!everRendered.current) {
      setRenderState('failed');
    }
  };

  // 手动重试：重置计数并重建 WebView
  const retryMap = () => {
    reloadAttempts.current = 0;
    everRendered.current = false;
    setRenderState('loading');
    setMapKey((k) => k + 1);
  };

  // 超时兜底：与 HTML 内周期性自愈（最多 15 次 × 1.2s ≈ 18s）匹配，
  // 给足自愈时间再切 failed，避免误把「正在自愈」显示成「加载失败」。
  React.useEffect(() => {
    if (renderState !== 'loading') return;
    const timer = setTimeout(() => {
      if (!everRendered.current) setRenderState('failed');
    }, 20000);
    return () => clearTimeout(timer);
  }, [renderState, mapKey]);

  // v84：Leaflet 已同步内联进 HTML，脚本执行顺序确定，无需再走注入通道。
  // 保留一个极轻的兜底：仅当 window.L 意外缺失（极端情况）时才在 onLoadEnd 注入，
  // 正常路径下 window.L 已随 HTML 同步就绪，这段不会触发。
  const fallbackInject = `try{if(!window.L){${leafletJs}}}catch(e){}`;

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
          // v86：加载完成后再补一次尺寸重算（iOS 首次布局此刻通常已撑开）
          webRef.current?.injectJavaScript(`try{window.__fixMapSize && window.__fixMapSize();}catch(e){}`);
          // 兜底注入 Leaflet（若尚未注入）
          webRef.current?.injectJavaScript(fallbackInject);
          // 补发位置与心情图标（首次挂载时 effect 可能早于加载）
          webRef.current?.injectJavaScript(
            `try{window.__target=[${glat},${glng},${JSON.stringify(emoji)}];}catch(e){}` +
            `window.__updatePartner && window.__updatePartner(${glat}, ${glng}, ${JSON.stringify(emoji)});`,
          );
          if (moodEmoji) {
            webRef.current?.injectJavaScript(
              `window.__showMoodPin && window.__showMoodPin(${JSON.stringify(moodEmoji.label || '平安')});`,
            );
          }
        }}
        onError={() => {
          // WebView 本身加载失败 → 也尝试重建一次
          if (!everRendered.current && reloadAttempts.current < 2) {
            reloadAttempts.current += 1;
            setTimeout(() => setMapKey((k) => k + 1), 300);
          }
        }}
      />

      {/* 原生兜底：地图尚未渲染出来时的占位，避免纯白屏且可手动重试 */}
      {renderState !== 'ready' && (
        <TouchableOpacity
          style={styles.fallbackOverlay}
          activeOpacity={renderState === 'failed' ? 0.7 : 1}
          onPress={renderState === 'failed' ? retryMap : undefined}
        >
          {renderState === 'loading' ? (
            <>
              <ActivityIndicator size="small" color={theme.colors.primary} />
              <Text style={styles.fallbackText}>地图加载中…</Text>
            </>
          ) : (
            <>
              <Ionicons name="refresh" size={22} color={theme.colors.primary} />
              <Text style={styles.fallbackText}>地图加载失败，点按重试</Text>
            </>
          )}
        </TouchableOpacity>
      )}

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

/**
 * 生成 WebView 骨架 HTML（约 16KB）：CSS 内联，Leaflet JS 与初始化脚本分离。
 * 初始化脚本轮询等待 window.L 就绪后再建图，摆脱 iOS 大字符串加载限制。
 */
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
<script>
/* v84：Leaflet 同步内联，window.L 在本脚本执行完必定就绪，消除 iOS 注入竞态 */
${leafletJs}
</script>
</head>
<body>
<div id="map"></div>
<script>
(function(){
  function post(o){ try { window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify(o)); } catch(e){} }
  window.onerror = function(m,s,l,c){ post({type:'maperror',msg:'onerror:'+m+'@'+l}); };
  var tries = 0, map = null, marker = null, circle = null, moodLayer = null;
  var initLat = ${Number(lat) || DEFAULT_LAT}, initLon = ${Number(lon) || DEFAULT_LON}, initEmoji = ${JSON.stringify(emoji)};

  function makeIcon(em){
    return L.divIcon({ className:'', html:'<div class="tpin">'+em+'</div>', iconSize:[46,46], iconAnchor:[23,23] });
  }

  function boot(){
    // v84：Leaflet 已同步内联，正常情况 window.L 此刻必定就绪。
    // 这里的轮询退化为极端兜底（例如某些 WebView 对超大内联脚本延后解析）。
    if (!window.L) {
      if (++tries < 100) { setTimeout(boot, 50); return; } // 最多等 5 秒
      post({type:'maperror', msg:'leaflet_not_loaded'});
      return;
    }
    try {
      map = L.map('map', {
        zoomControl:false, attributionControl:false,
        touchZoom:true, scrollWheelZoom:true, doubleClickZoom:true, boxZoom:true, tapping:false
      }).setView([initLat, initLon], ${DEFAULT_ZOOM});
      window.__map = map;
      // v86 关键修复：iOS WKWebView 嵌在 ScrollView 里首次布局时 #map 高度常为 0，
      // Leaflet 按 0 尺寸初始化 → 瓦片不加载 → 白屏（有数据但一片空白）。
      // 容器撑开后 Leaflet 不会自己知道，必须主动 invalidateSize() 通知重算。
      function fixSize(){
        try {
          var el = document.getElementById('map');
          if (map && el && el.clientHeight > 0 && el.clientWidth > 0) {
            map.invalidateSize({ animate:false, pan:false });
          }
        } catch(e){}
      }
      window.__fixMapSize = fixSize;
      fixSize();
      setTimeout(fixSize, 0);
      setTimeout(fixSize, 120);
      setTimeout(fixSize, 400);
      setTimeout(fixSize, 1000);
      setTimeout(fixSize, 2000);
      // 容器尺寸一旦变化（如从 0 撑到 300px）立即重算，这是根治白屏的核心
      if (window.ResizeObserver) {
        try { new ResizeObserver(fixSize).observe(document.getElementById('map')); } catch(e){}
      }
      var tileLayer = L.tileLayer('${tileUrl}', {
        ${tileSubdomains} maxZoom: ${isAbroad ? '19' : '18'}, minZoom: 3
      }).addTo(map);
      map.__tileLayer = tileLayer; // v95：供周期性自愈重绘瓦片使用
      marker = L.marker([initLat, initLon], { icon: makeIcon(initEmoji) }).addTo(map);
      circle = L.circle([initLat, initLon], { radius:120, color:'rgba(255,92,138,0.35)',
        weight:1, fillColor:'rgba(255,92,138,0.12)', fillOpacity:1 }).addTo(map);

      window.__updatePartner = function(la, lo, em){
        try {
          if (!map) return;
          var p = [Number(la), Number(lo)];
          marker.setLatLng(p); circle.setLatLng(p);
          marker.setIcon(makeIcon(em));
          map.panTo(p);
        } catch(e){}
      };
      window.__locatePartner = function(la, lo){
        try { if (map) map.flyTo([Number(la), Number(lo)], ${DEFAULT_ZOOM}, { duration: 0.6 }); } catch(e){}
      };
      window.__showMoodPin = function(label){
        try {
          if (!map) return;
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
        } catch(e){}
      };
      window.__tileCount = function(){ return document.querySelectorAll('img.leaflet-tile-loaded').length; };
      window.__mapReady = true;

      // 若原生已先注入目标坐标，立即同步过去
      if (Array.isArray(window.__target)) {
        window.__updatePartner(window.__target[0], window.__target[1], window.__target[2]);
      }
      // v98：根治 iOS 地图白屏。
      // v95 的漏洞：只数 img.leaflet-tile-loaded 这个 class，一旦加载 >0 就上报成功
      // 并永久停止检测。但 iOS WKWebView 在合成层失效时，瓦片 DOM/class 都在、
      // 屏幕却一片空白（正是用户截图状态）；此时兜底遮罩被撤、自愈也停了 → 永久白屏。
      // v98 三点加固：
      //  1) 检测「真实可见瓦片」：class + complete + naturalWidth>0 + getBoundingClientRect 有面积；
      //  2) 连续 2 次可见才算就绪，杜绝单次误判；
      //  3) 就绪后保留低频心跳，瓦片消失则 redraw 自愈，连续 3 次消失则上报原生重建 WebView。
      var checkCount = 0;
      var visibleStreak = 0;
      var goneStreak = 0;
      var everReady = false;
      var tileLayerRef = null;
      try { tileLayerRef = map.__tileLayer; } catch(e){}
      function visibleTiles(){
        var imgs = document.querySelectorAll('img.leaflet-tile-loaded');
        var n = 0;
        for (var i=0;i<imgs.length;i++){
          var im = imgs[i];
          try {
            var r = im.getBoundingClientRect();
            if (im.complete && im.naturalWidth > 0 && r.width > 0 && r.height > 0) n++;
          } catch(e){}
        }
        return n;
      }
      function checkTiles(){
        checkCount++;
        try {
          var el = document.getElementById('map');
          fixSize();
          var h = el ? el.clientHeight : 0;
          var loaded = visibleTiles();
          // 首帧尺寸上报（诊断用）
          if (checkCount === 1) post({type:'sizeinfo', h: h, loaded: loaded});
          if (h <= 0) {
            // 容器还没撑开：持续重算，等待布局
            if (checkCount < 90) setTimeout(checkTiles, 1200);
            return;
          }
          if (loaded > 0) {
            visibleStreak++;
            goneStreak = 0;
            if (!everReady) {
              // v102 修复：首帧可见即上报 ready。
              // v98 原逻辑要求 visibleStreak>=2，但第 1 次检测到瓦片时不足 2 不上报，
              // 且下面的心跳 setTimeout 被 everReady 条件挡住 → 检测链断裂 →
              // 永不报 ready → 遮罩误显示「地图加载失败」（实际瓦片正常显示）。
              // visibleTiles() 已检查 class+complete+naturalWidth+布局面积四重条件，
              // 单次可见已足够可靠，无需连续 2 次。
              if (visibleStreak >= 1) {
                everReady = true;
                post({type:'tilecheck', loaded: loaded, h: h});
              }
            }
            // v102 修复：心跳无条件安排，确保检测链不断。
            // 未 ready → 1.2s 后继续检测；已 ready → 3s 低频心跳（瓦片消失可自愈）。
            if (checkCount < 90) setTimeout(checkTiles, everReady ? 3000 : 1200);
            return;
          }
          // 可见瓦片为 0
          visibleStreak = 0;
          if (tileLayerRef && checkCount % 2 === 0) { try { tileLayerRef.redraw(); } catch(e){} }
          if (everReady) {
            goneStreak++;
            if (goneStreak >= 3) { post({type:'mapstalled', h: h}); return; }
          }
          if (checkCount < 90) setTimeout(checkTiles, 1200);
        } catch(e){}
      }
      setTimeout(checkTiles, 800);
    } catch(e) {
      post({type:'maperror', msg:'init:'+String(e)});
    }
  }
  boot();
})();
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
  fallbackOverlay: {
    position: 'absolute', left: 0, right: 0, top: 0, bottom: 0,
    alignItems: 'center', justifyContent: 'center', gap: 8,
  },
  fallbackText: { fontSize: theme.font.xs, color: theme.colors.textSub },
});
