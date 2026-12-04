import React from 'react';
import {
  Modal, View, Text, TouchableOpacity, StyleSheet, ScrollView, Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { ignoreUpdate, openUpdateDownload, buildDownloadUrl, type UpdateInfo } from '@/lib/appUpdate';

interface Props {
  info: UpdateInfo;
  onClose: () => void;
}

/** APP 内更新提示弹窗：不用系统通知，符合用户「删除全部通知」的要求。 */
export default function UpdateDialog({ info, onClose }: Props) {
  const [hint, setHint] = React.useState('');

  const goUpdate = async () => {
    const opened = await openUpdateDownload(info);
    if (opened) {
      // 已拉起浏览器：链接与提取码已复制到剪贴板，提示用户即可，不再直接关闭
      setHint('已打开浏览器，链接和提取码也已复制，粘贴即可下载');
    } else {
      // v81：浏览器拉起失败时绝不静默——保留弹窗并明确告知手动步骤
      setHint('未能自动打开浏览器，下载链接和提取码已复制，请打开浏览器粘贴下载');
    }
  };
  const copyLink = async () => {
    const url = buildDownloadUrl(info);
    try {
      await Clipboard.setStringAsync(`${url}\n提取码：${info.extractCode}`);
      setHint('下载链接和提取码已复制，去浏览器粘贴即可');
    } catch {
      setHint(`${url}\n提取码：${info.extractCode}`);
    }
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
          <TouchableOpacity style={styles.copyLink} onPress={copyLink}>
            <Ionicons name="link-outline" size={15} color="#FF5C8A" />
            <Text style={styles.copyLinkText}>复制下载链接</Text>
          </TouchableOpacity>
          {!info.force && (
            <TouchableOpacity style={styles.secondary} onPress={later}>
              <Text style={styles.secondaryText}>以后再说</Text>
            </TouchableOpacity>
          )}
          <Text style={styles.tip}>
            {Platform.OS === 'ios'
              ? '如未自动跳转，请点「复制下载链接」后到浏览器打开；下载后用 Sideloadly / AltStore 重新签名安装，数据不会丢。'
              : '如未自动跳转，请点「复制下载链接」后到浏览器打开；下载后直接安装覆盖即可，数据不会丢。'}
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
  copyLink: { width: '100%', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 11, marginTop: 6, borderRadius: 12, borderWidth: 1, borderColor: '#FFC9D8' },
  copyLinkText: { color: '#FF5C8A', fontSize: 14, fontWeight: '600' },
  secondary: { width: '100%', paddingVertical: 12, alignItems: 'center', marginTop: 4 },
  secondaryText: { color: '#8A757C', fontSize: 14 },
  tip: { fontSize: 11, color: '#B0A0A6', textAlign: 'center', marginTop: 8, lineHeight: 16 },
});
