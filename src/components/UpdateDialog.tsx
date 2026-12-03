import React from 'react';
import {
  Modal, View, Text, TouchableOpacity, StyleSheet, ScrollView, Linking, Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { ignoreUpdate, openUpdateDownload, type UpdateInfo } from '@/lib/appUpdate';

interface Props {
  info: UpdateInfo;
  onClose: () => void;
}

/** APP 内更新提示弹窗：不用系统通知，符合用户「删除全部通知」的要求。 */
export default function UpdateDialog({ info, onClose }: Props) {
  const [hint, setHint] = React.useState('');

  const goUpdate = async () => {
    await openUpdateDownload(info);
    onClose();
  };
  const copyCode = async () => {
    try {
      await Clipboard.setStringAsync(info.extractCode);
      setHint('提取码已复制');
    } catch {
      setHint(`提取码：${info.extractCode}`);
    }
  };
  const later = async () => {
    await ignoreUpdate(info.versionCode);
    onClose();
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => { if (!info.force) void later(); }}>
      <View style={styles.mask}>
        <View style={styles.card}>
          <View style={styles.iconWrap}>
            <Ionicons name="sparkles" size={30} color="#FF5C8A" />
          </View>
          <Text style={styles.title}>发现新版本</Text>
          <Text style={styles.version}>
            同行 {info.versionLabel} · 当前已是最新版体验更好
          </Text>

          <ScrollView style={styles.changelogBox} nestedScrollEnabled>
            <Text style={styles.changelogTitle}>本次更新</Text>
            <Text style={styles.changelog}>{info.changelog || '修复若干问题，优化使用体验。'}</Text>
          </ScrollView>

          <View style={styles.codeRow}>
            <Text style={styles.codeLabel}>网盘提取码</Text>
            <TouchableOpacity onPress={copyCode} style={styles.codeBtn}>
              <Text style={styles.codeValue}>{info.extractCode}</Text>
              <Ionicons name="copy-outline" size={14} color="#FF5C8A" />
            </TouchableOpacity>
          </View>
          {hint ? <Text style={styles.hint}>{hint}</Text> : null}

          <TouchableOpacity style={styles.primary} onPress={goUpdate}>
            <Text style={styles.primaryText}>去更新</Text>
          </TouchableOpacity>
          {!info.force && (
            <TouchableOpacity style={styles.secondary} onPress={later}>
              <Text style={styles.secondaryText}>以后再说</Text>
            </TouchableOpacity>
          )}
          <Text style={styles.tip}>
            {Platform.OS === 'ios'
              ? '下载后请用 Sideloadly / AltStore 重新签名安装，数据不会丢。'
              : '下载后直接安装覆盖即可，数据不会丢。'}
          </Text>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  mask: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  card: { width: '100%', maxWidth: 360, backgroundColor: '#fff', borderRadius: 20, padding: 22, alignItems: 'center' },
  iconWrap: { width: 56, height: 56, borderRadius: 28, backgroundColor: '#FFF0F4', alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
  title: { fontSize: 20, fontWeight: '700', color: '#3A2B30', marginBottom: 6 },
  version: { fontSize: 13, color: '#8A757C', textAlign: 'center', marginBottom: 14 },
  changelogBox: { width: '100%', maxHeight: 180, backgroundColor: '#FFF8FA', borderRadius: 12, padding: 14, marginBottom: 14 },
  changelogTitle: { fontSize: 13, fontWeight: '700', color: '#FF5C8A', marginBottom: 6 },
  changelog: { fontSize: 13, color: '#5A4A50', lineHeight: 20 },
  codeRow: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', marginBottom: 4 },
  codeLabel: { fontSize: 13, color: '#8A757C', marginRight: 10 },
  codeBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#FFF0F4', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  codeValue: { fontSize: 15, fontWeight: '700', color: '#FF5C8A', letterSpacing: 2 },
  hint: { alignSelf: 'flex-start', fontSize: 12, color: '#2E9B6B', marginTop: 4, marginBottom: 6 },
  primary: { width: '100%', backgroundColor: '#FF5C8A', borderRadius: 12, paddingVertical: 13, alignItems: 'center', marginTop: 12 },
  primaryText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  secondary: { width: '100%', paddingVertical: 12, alignItems: 'center', marginTop: 4 },
  secondaryText: { color: '#8A757C', fontSize: 14 },
  tip: { fontSize: 11, color: '#B0A0A6', textAlign: 'center', marginTop: 8, lineHeight: 16 },
});
