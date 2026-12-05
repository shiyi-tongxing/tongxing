import React, { useEffect, useRef, useState } from 'react';
import {
  Modal, View, Text, TouchableOpacity, StyleSheet, ActivityIndicator, Image,
} from 'react-native';
import { WebView } from 'react-native-webview';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '@/theme';
import { prepareBeautyEngine } from '@/lib/beautyAssets';

/**
 * 美颜编辑器：拍照/选图后弹出，本地跑人脸关键点做瘦脸/大眼/磨皮/美白。
 * 处理完展示前后对比，用户选「用美颜」或「用原图」。
 * 引擎初始化失败时自动跳过美颜，直接用原图，不阻塞用户。
 */
export default function BeautyEditor({
  visible,
  imageUri,
  onDone,
  onCancel,
}: {
  visible: boolean;
  imageUri: string | null;
  onDone: (result: { uri: string; beautified: boolean }) => void;
  onCancel: () => void;
}) {
  const [engineUri, setEngineUri] = useState<string | null>(null);
  const [engineError, setEngineError] = useState(false);
  const [status, setStatus] = useState('准备美颜引擎…');
  const [resultUri, setResultUri] = useState<string | null>(null);
  const [beautified, setBeautified] = useState(false);
  const webRef = useRef<WebView>(null);
  const reqIdRef = useRef('');
  const startedRef = useRef(false);

  // 准备引擎（本地资源复制到文档目录）
  useEffect(() => {
    if (!visible) return;
    let alive = true;
    prepareBeautyEngine()
      .then((uri) => { if (alive) setEngineUri(uri); })
      .catch(() => { if (alive) setEngineError(true); });
    return () => { alive = false; };
  }, [visible]);

  // 每次打开重置状态
  useEffect(() => {
    if (visible) {
      setResultUri(null);
      setBeautified(false);
      setStatus('准备美颜引擎…');
      startedRef.current = false;
    }
  }, [visible, imageUri]);

  const handleMessage = (event: any) => {
    let msg: any = {};
    try { msg = JSON.parse(event.nativeEvent.data); } catch { return; }
    if (msg.id && msg.id !== reqIdRef.current) return;
    if (msg.ok && msg.image) {
      setResultUri(msg.image);
      setBeautified(true);
      setStatus('美颜完成');
    } else {
      // 处理失败 → 回退原图
      setResultUri(imageUri);
      setBeautified(false);
      setStatus('美颜跳过');
    }
  };

  const submit = () => {
    if (!imageUri || startedRef.current || !engineUri) return;
    startedRef.current = true;
    reqIdRef.current = 'b' + Date.now();
    setStatus('处理中…');
    // 把本地图片读成 dataURL 注入 WebView
    const id = reqIdRef.current;
    const inject = `(function(){
      var img=new Image();
      img.onload=function(){
        var c=document.createElement('canvas');
        var MAX=1600, w=img.width, h=img.height, s=Math.min(1,MAX/Math.max(w,h));
        c.width=Math.round(w*s); c.height=Math.round(h*s);
        c.getContext('2d').drawImage(img,0,0,c.width,c.height);
        window.__submitBeauty(${JSON.stringify(id)}, c.toDataURL('image/jpeg',0.9));
      };
      img.onerror=function(){ window.ReactNativeWebView.postMessage(JSON.stringify({id:${JSON.stringify(id)},ok:false})); };
      img.src=${JSON.stringify(imageUri)};
    })();`;
    webRef.current?.injectJavaScript(inject);
  };

  // 引擎就绪后自动提交
  useEffect(() => {
    if (engineUri && visible && imageUri && !startedRef.current) submit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engineUri, visible, imageUri]);

  const useResult = () => onDone({ uri: resultUri || imageUri || '', beautified });
  const useOriginal = () => onDone({ uri: imageUri || '', beautified: false });

  return (
    <Modal visible={visible} animationType="fade" onRequestClose={onCancel} transparent={false}>
      <View style={styles.safe}>
        <View style={styles.header}>
          <TouchableOpacity onPress={onCancel} style={styles.iconBtn}>
            <Ionicons name="close" size={24} color={theme.colors.text} />
          </TouchableOpacity>
          <Text style={styles.title}>美颜预览</Text>
          <View style={styles.iconBtn} />
        </View>

        {/* 隐藏的 WebView：承载美颜引擎 */}
        {engineUri && visible && (
          <WebView
            ref={webRef}
            source={{ uri: engineUri }}
            originWhitelist={['*']}
            javaScriptEnabled
            allowFileAccess
            allowFileAccessFromFileURLs
            allowUniversalAccessFromFileURLs
            mixedContentMode="always"
            style={styles.hiddenWeb}
            onMessage={handleMessage}
          />
        )}

        <View style={styles.body}>
          {resultUri ? (
            <Image source={{ uri: resultUri }} style={styles.preview} resizeMode="contain" />
          ) : (
            <View style={styles.center}>
              {imageUri && <Image source={{ uri: imageUri }} style={styles.previewDim} resizeMode="contain" />}
              <View style={styles.loadingBox}>
                {engineError ? (
                  <>
                    <Text style={styles.errText}>美颜引擎不可用</Text>
                    <TouchableOpacity onPress={useOriginal} style={styles.primaryBtn}>
                      <Text style={styles.primaryBtnText}>直接使用原图</Text>
                    </TouchableOpacity>
                  </>
                ) : (
                  <>
                    <ActivityIndicator size="large" color={theme.colors.primary} />
                    <Text style={styles.statusText}>{status}</Text>
                    <Text style={styles.tipText}>首次使用需加载人脸模型，请稍候</Text>
                  </>
                )}
              </View>
            </View>
          )}
        </View>

        {resultUri && (
          <View style={styles.footer}>
            <TouchableOpacity onPress={useOriginal} style={styles.ghostBtn}>
              <Text style={styles.ghostBtnText}>用原图</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={useResult} style={styles.primaryBtn}>
              <Ionicons name="sparkles" size={16} color="#fff" />
              <Text style={styles.primaryBtnText}>{beautified ? '用美颜' : '确定'}</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#111' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 8, paddingTop: 8, paddingBottom: 10, backgroundColor: '#1a1a1a' },
  iconBtn: { width: 44, alignItems: 'center' },
  title: { fontSize: 17, fontWeight: '700', color: '#fff' },
  hiddenWeb: { position: 'absolute', width: 1, height: 1, opacity: 0 },
  body: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  preview: { width: '100%', height: '100%' },
  previewDim: { width: '100%', height: '100%', opacity: 0.12 },
  loadingBox: { position: 'absolute', alignItems: 'center', padding: 24 },
  statusText: { color: '#fff', fontSize: 15, marginTop: 14, fontWeight: '600' },
  tipText: { color: '#999', fontSize: 12, marginTop: 8 },
  errText: { color: '#ff9aa8', fontSize: 15, marginBottom: 16 },
  footer: { flexDirection: 'row', gap: 12, padding: 16, paddingBottom: 28, backgroundColor: '#1a1a1a' },
  ghostBtn: { flex: 1, paddingVertical: 14, borderRadius: 12, alignItems: 'center', backgroundColor: '#333' },
  ghostBtnText: { color: '#ddd', fontSize: 15, fontWeight: '600' },
  primaryBtn: { flex: 1, flexDirection: 'row', gap: 6, paddingVertical: 14, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.primary },
  primaryBtnText: { color: '#fff', fontSize: 15, fontWeight: '700' },
});
