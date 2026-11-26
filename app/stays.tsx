import React from 'react';
import {
  SafeAreaView,
  ScrollView,
  StyleSheet,
  View,
  Text,
  TouchableOpacity,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { theme } from '@/theme';
import { StayTimeline } from '@/components/StayTimeline';
import { usePartner } from '@/hooks/usePartner';

export default function StaysScreen() {
  const { stays, partner, refresh } = usePartner();

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.back}>
          <Ionicons name="chevron-back" size={24} color={theme.colors.text} />
        </TouchableOpacity>
        <View style={styles.headerText}>
          <Text style={styles.title}>停留记录</Text>
          <Text style={styles.subtitle}>{partner?.display_name ?? 'TA'} 去过哪里、待了多久</Text>
        </View>
        <TouchableOpacity onPress={refresh} style={styles.back}>
          <Ionicons name="refresh-outline" size={20} color={theme.colors.primary} />
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.note}>
          <Ionicons name="information-circle-outline" size={16} color={theme.colors.primary} />
          <Text style={styles.noteText}>在同一地点停留满 5 分钟会自动记录；短暂路过不会计入。</Text>
        </View>
        <StayTimeline stays={stays} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingTop: 10, paddingBottom: 14 },
  back: { width: 44, alignItems: 'center' },
  headerText: { flex: 1, alignItems: 'center' },
  title: { fontSize: theme.font.lg, fontWeight: '700', color: theme.colors.text },
  subtitle: { fontSize: theme.font.xs, color: theme.colors.textSub, marginTop: 2 },
  scroll: { paddingBottom: 30 },
  note: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: theme.colors.primarySoft, borderRadius: theme.radius.md,
    padding: 12, marginHorizontal: 16, marginBottom: 16,
  },
  noteText: { flex: 1, marginLeft: 8, fontSize: theme.font.xs, color: theme.colors.textSub, lineHeight: 17 },
});
