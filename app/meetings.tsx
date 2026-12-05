import React, { useEffect, useRef, useState } from 'react';
import {
  SafeAreaView, ScrollView, StyleSheet, View, Text, TouchableOpacity,
  TextInput, Alert, Image, ActivityIndicator, FlatList,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { theme } from '@/theme';
import ZoomableImageView from '@/components/ZoomableImageView';
import BeautyEditor from '@/components/BeautyEditor';
import {
  loadMeetings, syncMeetingsFromCloud, subscribeMeetings,
  setMyNote, getMyId, getPartnerUserId, addMeetingManual,
  addMeetingPhoto, removeMeetingPhoto, removeMeeting, resolvePhotoUrls,
  formatMeetingDate, formatMeetingDuration, hasMeetingOnDay,
  type MeetingsData, type Meeting, type MeetingPhoto,
} from '@/lib/meetings';
import { getPartnerMeta } from '@/lib/session';
import { usePartner } from '@/hooks/usePartner';

export default function MeetingsScreen() {
  const { snapshot } = usePartner();
  const [data, setData] = useState<MeetingsData>({ meetings: [] });
  const [myId, setMyId] = useState('__me__');
  const myIdRef = useRef('__me__');
  const [partnerId, setPartnerId] = useState('__partner__');
  const [partnerName, setPartnerName] = useState('TA');
  const [photoUrls, setPhotoUrls] = useState<Record<string, string | null>>({});
  const [zoomUri, setZoomUri] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [addingPhotoFor, setAddingPhotoFor] = useState<string | null>(null);
  const noteDraftRef = useRef<Record<string, string>>({});
  const [, setNoteVersion] = useState(0);
  // 美颜编辑器状态
  const [beautyVisible, setBeautyVisible] = useState(false);
  const [beautyUri, setBeautyUri] = useState<string | null>(null);
  const photoTargetRef = useRef<string | null>(null);
  const albumQueueRef = useRef<string[]>([]);

  // 汇总所有照片，统一取签名 URL
  const refreshPhotoUrls = (d: MeetingsData) => {
    const all = d.meetings.flatMap((m) => m.photos);
    void resolvePhotoUrls(all).then((urls) => setPhotoUrls(urls)).catch(() => {});
  };

  useEffect(() => {
    let alive = true;
    void Promise.all([getMyId(), getPartnerUserId(), getPartnerMeta()])
      .then(([me, partner, meta]) => {
        if (!alive) return;
        myIdRef.current = me;
        setMyId(me);
        setPartnerId(partner);
        setPartnerName(meta?.name || 'TA');
      })
      .catch(() => {});

    const apply = (d: MeetingsData) => {
      if (!alive) return;
      setData(d);
      const drafts: Record<string, string> = {};
      for (const m of d.meetings) drafts[m.id] = m.notes[myIdRef.current] ?? '';
      noteDraftRef.current = drafts;
      refreshPhotoUrls(d);
    };

    void loadMeetings().then(apply).catch(() => {});
    void syncMeetingsFromCloud(true).then((d) => { if (d) apply(d); }).catch(() => {});
    const unsub = subscribeMeetings(apply);
    return () => { alive = false; try { unsub(); } catch {} };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const commitNote = async (meetingId: string) => {
    const text = noteDraftRef.current[meetingId] ?? '';
    try { setData(await setMyNote(data, meetingId, text)); } catch {}
  };

  const handleAddManual = () => {
    // 每日只记一次：今天已有记录则不再补记，避免同一天出现多条
    if (hasMeetingOnDay(data)) {
      Alert.alert('今天已经记过啦', '每天只记录一次见面哦，明天的见面会自动记～');
      return;
    }
    Alert.alert(
      '补记一次见面',
      '自动识别没记录到时，可以手动补一次（记录为现在，地点取当前位置）。每天只记一次。',
      [
        { text: '取消' },
        { text: '补记', onPress: async () => {
          setBusy(true);
          try {
            const next = await addMeetingManual(
              snapshot?.latitude ?? null,
              snapshot?.longitude ?? null,
              snapshot?.placeName ?? null,
            );
            setData(next);
            void syncMeetingsFromCloud(true).then((d) => { if (d) setData(d); }).catch(() => {});
            refreshPhotoUrls(next);
          } catch (e: any) {
            Alert.alert('补记失败', e?.message ?? '请稍后重试');
          } finally { setBusy(false); }
        } },
      ],
    );
  };

  // 拍照 → 打开美颜编辑器
  const handleTakePhoto = async (meetingId: string) => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('需要相机权限', '请在系统设置里允许使用相机拍照');
      return;
    }
    setAddingPhotoFor(meetingId);
    try {
      const result = await ImagePicker.launchCameraAsync({
        allowsEditing: true,
        quality: 0.9,
        exif: false,
      });
      if (result.canceled || !result.assets?.[0]?.uri) return;
      photoTargetRef.current = meetingId;
      setBeautyUri(result.assets[0].uri);
      setBeautyVisible(true);
    } finally {
      setAddingPhotoFor(null);
    }
  };

  // 从相册选（可多选）→ 逐张打开美颜编辑器
  const handlePickFromAlbum = async (meetingId: string) => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('需要相册权限', '请在系统设置里允许「同行」访问相册');
      return;
    }
    setAddingPhotoFor(meetingId);
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        selectionLimit: 9,
        quality: 0.9,
        exif: false,
      });
      if (result.canceled || !result.assets?.length) return;
      // 记下待上传队列，逐张走美颜
      albumQueueRef.current = result.assets.map((a) => a.uri);
      photoTargetRef.current = meetingId;
      const first = albumQueueRef.current.shift();
      if (first) { setBeautyUri(first); setBeautyVisible(true); }
    } finally {
      setAddingPhotoFor(null);
    }
  };

  // 美颜确认 → 转成 base64 上传，若相册还有剩余则继续下一张
  const handleBeautyDone = async (result: { uri: string; beautified: boolean }) => {
    setBeautyVisible(false);
    const meetingId = photoTargetRef.current;
    if (!meetingId || !result.uri) return;
    setBusy(true);
    try {
      // v89：按需 require，避免启动期加载 expo-file-system 原生模块
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const FileSystem = require('expo-file-system/legacy') as typeof import('expo-file-system/legacy');
      const base64 = await FileSystem.readAsStringAsync(result.uri, { encoding: 'base64' });
      const next = await addMeetingPhoto(data, meetingId, base64);
      setData(next);
      refreshPhotoUrls(next);
    } catch (e: any) {
      Alert.alert('照片保存失败', e?.message ?? '请检查网络后重试');
    } finally {
      setBusy(false);
      // 相册多图：继续下一张
      const nextUri = albumQueueRef.current.shift();
      if (nextUri) {
        setTimeout(() => { setBeautyUri(nextUri); setBeautyVisible(true); }, 100);
      } else {
        photoTargetRef.current = null;
        setBeautyUri(null);
      }
    }
  };

  const handleRemovePhoto = (meeting: Meeting, photo: MeetingPhoto) => {
    Alert.alert('删除照片', '确定删除这张照片吗？', [
      { text: '取消' },
      { text: '删除', style: 'destructive', onPress: async () => {
        try {
          const next = await removeMeetingPhoto(data, meeting.id, photo.id);
          setData(next);
          refreshPhotoUrls(next);
        } catch {}
      } },
    ]);
  };

  const handleRemoveMeeting = (meeting: Meeting) => {
    Alert.alert('删除记录', `确定删除 ${formatMeetingDate(meeting.startedAt)} 这次见面记录吗？照片和趣事都会一起删除。`, [
      { text: '取消' },
      { text: '删除', style: 'destructive', onPress: async () => {
        try {
          const next = await removeMeeting(data, meeting.id);
          setData(next);
          refreshPhotoUrls(next);
        } catch {}
      } },
    ]);
  };

  const renderMeeting = ({ item }: { item: Meeting }) => {
    const myNote = noteDraftRef.current[item.id] ?? item.notes[myId] ?? '';
    const theirNote = item.notes[partnerId] ?? '';
    return (
      <View style={styles.meetingCard}>
        <View style={styles.meetingHead}>
          <View style={styles.meetingIndex}>
            <Text style={styles.meetingIndexText}>💞</Text>
          </View>
          <View style={styles.meetingHeadText}>
            <Text style={styles.meetingDate}>{formatMeetingDate(item.startedAt)}</Text>
            <Text style={styles.meetingMeta}>
              {formatMeetingDuration(item.startedAt, item.endedAt)}
              {item.placeName ? ` · ${item.placeName}` : ''}
            </Text>
          </View>
          <TouchableOpacity onPress={() => handleRemoveMeeting(item)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
            <Ionicons name="trash-outline" size={18} color={theme.colors.textSub} />
          </TouchableOpacity>
        </View>

        {/* 照片墙 */}
        <View style={styles.photoWall}>
          {item.photos.map((p) => {
            const uri = photoUrls[p.id];
            return (
              <TouchableOpacity
                key={p.id}
                style={styles.photoThumb}
                onPress={() => { if (uri) setZoomUri(uri); }}
                onLongPress={() => handleRemovePhoto(item, p)}
                activeOpacity={0.8}
              >
                {uri ? (
                  <Image source={{ uri }} style={styles.photoImg} />
                ) : (
                  <View style={styles.photoLoading}><ActivityIndicator size="small" color={theme.colors.primary} /></View>
                )}
              </TouchableOpacity>
            );
          })}
          <TouchableOpacity
            style={styles.photoAdd}
            onPress={() => void handleTakePhoto(item.id)}
            disabled={addingPhotoFor === item.id || busy}
          >
            {addingPhotoFor === item.id ? (
              <ActivityIndicator size="small" color={theme.colors.primary} />
            ) : (
              <>
                <Ionicons name="camera-outline" size={22} color={theme.colors.primary} />
                <Text style={styles.photoAddText}>拍照</Text>
              </>
            )}
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.photoAdd}
            onPress={() => void handlePickFromAlbum(item.id)}
            disabled={addingPhotoFor === item.id || busy}
          >
            <Ionicons name="images-outline" size={22} color={theme.colors.primary} />
            <Text style={styles.photoAddText}>相册</Text>
          </TouchableOpacity>
        </View>
        {item.photos.length > 0 && (
          <Text style={styles.photoHint}>点照片放大 · 长按删除 · 拍照/相册自动美颜</Text>
        )}

        {/* 双方趣事 */}
        <View style={styles.noteBlockMine}>
          <Text style={[styles.noteLabel, { color: theme.colors.primary }]}>✏️ 我记录的趣事</Text>
          <TextInput
            style={styles.noteInput}
            value={myNote}
            onChangeText={(t) => {
              noteDraftRef.current = { ...noteDraftRef.current, [item.id]: t };
              setNoteVersion((v) => v + 1);
            }}
            onBlur={() => void commitNote(item.id)}
            placeholder="这天发生了什么好玩的事？写下来～"
            placeholderTextColor={theme.colors.textSub}
            multiline
            textAlignVertical="top"
          />
          <Text style={styles.noteHint}>离开输入框自动保存 · {partnerName} 可见</Text>
        </View>

        <View style={styles.noteBlockTheirs}>
          <Text style={[styles.noteLabel, { color: theme.colors.orange }]}>💌 {partnerName} 记录的趣事</Text>
          <View style={styles.theirNoteBox}>
            {theirNote ? (
              <Text style={styles.theirNoteText}>{theirNote}</Text>
            ) : (
              <Text style={styles.theirNoteEmpty}>TA 还没写，等等看有什么惊喜～</Text>
            )}
          </View>
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.back}>
          <Ionicons name="chevron-back" size={24} color={theme.colors.text} />
        </TouchableOpacity>
        <Text style={styles.title}>见面记录</Text>
        <TouchableOpacity onPress={handleAddManual} style={styles.headerAdd} disabled={busy}>
          <Ionicons name="add-circle-outline" size={26} color={theme.colors.primary} />
        </TouchableOpacity>
      </View>

      <View style={styles.countCard}>
        <Text style={styles.countEmoji}>💞</Text>
        <Text style={styles.countNumber}>{data.meetings.length}</Text>
        <Text style={styles.countLabel}>次见面 · 每一次都值得纪念</Text>
        <Text style={styles.countSub}>两人靠近到 100 米内自动记录，每天只记一次</Text>
      </View>

      <FlatList
        data={data.meetings}
        keyExtractor={(m) => m.id}
        renderItem={renderMeeting}
        contentContainerStyle={styles.list}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text style={styles.emptyEmoji}>🥰</Text>
            <Text style={styles.emptyTitle}>还没有见面记录</Text>
            <Text style={styles.emptyText}>当你们来到同一个地方，App 会自动记下这一次见面。也可以点右上角手动补记。</Text>
          </View>
        }
        ListHeaderComponent={
          data.meetings.length > 0 ? (
            <Text style={styles.listHeader}>历史见面（共 {data.meetings.length} 次）</Text>
          ) : null
        }
      />

      <ZoomableImageView visible={!!zoomUri} uri={zoomUri} onClose={() => setZoomUri(null)} />
      <BeautyEditor
        visible={beautyVisible}
        imageUri={beautyUri}
        onDone={(r) => void handleBeautyDone(r)}
        onCancel={() => {
          setBeautyVisible(false);
          const nextUri = albumQueueRef.current.shift();
          if (nextUri) {
            setTimeout(() => { setBeautyUri(nextUri); setBeautyVisible(true); }, 100);
          } else {
            photoTargetRef.current = null;
            setBeautyUri(null);
          }
        }}
      />
      {busy && (
        <View style={styles.busyMask}><ActivityIndicator size="large" color={theme.colors.primary} /></View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingTop: 10, paddingBottom: 10 },
  back: { width: 44, alignItems: 'center' },
  headerAdd: { width: 44, alignItems: 'center' },
  title: { fontSize: theme.font.lg, fontWeight: '700', color: theme.colors.text },
  countCard: {
    alignItems: 'center', backgroundColor: theme.colors.card,
    marginHorizontal: 16, marginTop: 4, paddingVertical: 20, borderRadius: theme.radius.lg,
    borderWidth: 1, borderColor: theme.colors.border,
    shadowColor: theme.colors.shadow, shadowOpacity: 1, shadowRadius: 12, elevation: 3,
  },
  countEmoji: { fontSize: 34 },
  countNumber: { fontSize: 56, fontWeight: '800', color: theme.colors.primary, lineHeight: 64, marginTop: 2 },
  countLabel: { fontSize: theme.font.md, fontWeight: '700', color: theme.colors.text, marginTop: 2 },
  countSub: { fontSize: 11, color: theme.colors.textSub, marginTop: 8, textAlign: 'center', paddingHorizontal: 24, lineHeight: 17 },
  list: { paddingBottom: 40 },
  listHeader: { fontSize: theme.font.sm, fontWeight: '700', color: theme.colors.textSub, marginHorizontal: 20, marginTop: 18, marginBottom: 4 },
  meetingCard: {
    backgroundColor: theme.colors.card, marginHorizontal: 16, marginTop: 12,
    borderRadius: theme.radius.md, padding: 16, borderWidth: 1, borderColor: theme.colors.border,
    shadowColor: theme.colors.shadow, shadowOpacity: 1, shadowRadius: 8, elevation: 2,
  },
  meetingHead: { flexDirection: 'row', alignItems: 'center' },
  meetingIndex: { width: 40, height: 40, borderRadius: 20, backgroundColor: theme.colors.primaryLight, alignItems: 'center', justifyContent: 'center' },
  meetingIndexText: { fontSize: 20 },
  meetingHeadText: { flex: 1, marginLeft: 12 },
  meetingDate: { fontSize: theme.font.md, fontWeight: '700', color: theme.colors.text },
  meetingMeta: { fontSize: theme.font.xs, color: theme.colors.textSub, marginTop: 3 },
  photoWall: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 },
  photoThumb: { width: 76, height: 76, borderRadius: 10, overflow: 'hidden', backgroundColor: theme.colors.bg },
  photoImg: { width: '100%', height: '100%' },
  photoLoading: { width: '100%', height: '100%', alignItems: 'center', justifyContent: 'center' },
  photoAdd: {
    width: 76, height: 76, borderRadius: 10, borderWidth: 1.5, borderStyle: 'dashed',
    borderColor: theme.colors.primary, backgroundColor: theme.colors.primarySoft,
    alignItems: 'center', justifyContent: 'center',
  },
  photoAddText: { fontSize: 11, color: theme.colors.primary, marginTop: 4 },
  photoHint: { fontSize: 10, color: theme.colors.textSub, marginTop: 6, textAlign: 'right' },
  noteBlockMine: { marginTop: 14, backgroundColor: theme.colors.primarySoft, borderRadius: 12, padding: 12 },
  noteBlockTheirs: { marginTop: 10, backgroundColor: '#FFF9F0', borderRadius: 12, padding: 12 },
  noteLabel: { fontSize: theme.font.sm, fontWeight: '700', marginBottom: 8 },
  noteInput: { fontSize: theme.font.md, color: theme.colors.text, lineHeight: 22, minHeight: 60, textAlignVertical: 'top' },
  noteHint: { fontSize: 10, color: theme.colors.textSub, marginTop: 6, textAlign: 'right' },
  theirNoteBox: { minHeight: 40 },
  theirNoteText: { fontSize: theme.font.md, color: theme.colors.text, lineHeight: 22 },
  theirNoteEmpty: { fontSize: theme.font.sm, color: theme.colors.textSub, fontStyle: 'italic', lineHeight: 22 },
  empty: { alignItems: 'center', paddingVertical: 70, paddingHorizontal: 40 },
  emptyEmoji: { fontSize: 60 },
  emptyTitle: { fontSize: theme.font.lg, fontWeight: '700', color: theme.colors.text, marginTop: 16 },
  emptyText: { fontSize: theme.font.sm, color: theme.colors.textSub, textAlign: 'center', lineHeight: 22, marginTop: 10 },
  busyMask: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: 'rgba(255,255,255,0.6)', alignItems: 'center', justifyContent: 'center' },
  noteVersionSink: { display: 'none' },
});
