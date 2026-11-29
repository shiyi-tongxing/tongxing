import React, { useMemo } from 'react';
import { Modal, View, Text, TouchableOpacity, StyleSheet, Platform } from 'react-native';
import { WebView } from 'react-native-webview';
import { Ionicons } from '@expo/vector-icons';

/**
 * 全屏图片查看器：支持双指捏合缩放、双击放大、单指拖动。
 * 用 WebView 承载一个原生支持手势缩放的 HTML 图片页，规避 RN Image 无缩放能力的限制。
 */
export default function ZoomableImageView({
  visible,
  uri,
  onClose,
}: {
  visible: boolean;
  uri: string | null;
  onClose: () => void;
}) {
  const html = useMemo(() => {
    // URI 可能含引号/反斜杠，做 JS 字符串转义后注入
    const safeUri = (uri || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '');
    return `<!DOCTYPE html>
<html>
<head>
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=8.0, minimum-scale=1.0, user-scalable=yes">
<style>
  * { margin:0; padding:0; -webkit-tap-highlight-color:transparent; }
  html,body { width:100%; height:100%; background:#000; overflow:hidden; }
  #wrap { width:100%; height:100%; display:flex; align-items:center; justify-content:center; }
  img { display:block; max-width:100%; max-height:100%; width:auto; height:auto;
        touch-action: manipulation; user-select:none; -webkit-user-select:none; }
  #hint { position:fixed; bottom:16px; left:0; right:0; text-align:center; color:#aaa;
          font-size:13px; font-family:-apple-system,system-ui,sans-serif; pointer-events:none;
          opacity:0.85; transition:opacity .5s; }
</style>
</head>
<body>
  <div id="wrap"><img id="pic" src="${safeUri}" onerror="this.style.display='none'" /></div>
  <div id="hint">双指捏合缩放 · 双击放大 · 单指拖动</div>
  <script>
    // 3 秒后淡出提示
    setTimeout(function(){ var h=document.getElementById('hint'); if(h) h.style.opacity='0'; }, 3000);
  </script>
</body>
</html>`;
  }, [uri]);

  if (!visible || !uri) return null;

  return (
    <Modal visible={visible} transparent={false} animationType="fade" onRequestClose={onClose}>
      <View style={styles.container}>
        <WebView
          key={uri}
          originWhitelist={['*']}
          source={{ html }}
          style={styles.webview}
          scalesPageToFit={Platform.OS === 'android' ? true : undefined}
          javaScriptEnabled
          bounces={false}
          allowsInlineMediaPlayback
        />
        <TouchableOpacity style={styles.closeBtn} onPress={onClose} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
          <Ionicons name="close" size={24} color="#fff" />
        </TouchableOpacity>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000' },
  webview: { flex: 1, backgroundColor: '#000' },
  closeBtn: {
    position: 'absolute', top: 44, right: 16,
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center', justifyContent: 'center',
  },
});
