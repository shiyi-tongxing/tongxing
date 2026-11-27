import React, { useState } from 'react';
import { StyleSheet, View, Text, TouchableOpacity, ActivityIndicator } from 'react-native';
import { theme } from '@/theme';
import { setMyMood, clearMyMood, getMyMood } from '@/lib/mood';
import { publishMoodNow } from '@/lib/location';
import { MOOD_META } from '@/lib/types';
import type { MoodKind } from '@/lib/types';

const MOODS: MoodKind[] = ['home', 'road', 'miss', 'ok', 'sos'];

interface Props {
  onSent?: () => void;
}

/** 报平安 / 心情快捷栏：点一下就把状态发给对方 */
export function MoodBar({ onSent }: Props) {
  const [sending, setSending] = useState<MoodKind | null>(null);
  const [active, setActive] = useState<MoodKind | null>(null);

  React.useEffect(() => {
    getMyMood().then((m) => setActive(m.mood !== 'none' ? m.mood : null)).catch(() => {});
  }, []);

  const send = async (mood: MoodKind) => {
    if (sending) return;
    setSending(mood);
    try {
      // 再点一次已激活的心情 = 清除
      if (mood === active) {
        await clearMyMood();
        setActive(null);
      } else {
        await setMyMood(mood);
        setActive(mood);
      }
      await publishMoodNow();
      onSent?.();
    } catch {
      // 上报失败不影响本地状态提示
    } finally {
      setSending(null);
    }
  };

  return (
    <View style={styles.wrap}>
      <Text style={styles.title}>💌 报平安 · 告诉 TA 你的状态</Text>
      <View style={styles.row}>
        {MOODS.map((m) => {
          const isActive = active === m;
          return (
            <TouchableOpacity
              key={m}
              style={[styles.btn, isActive && styles.btnActive]}
              onPress={() => send(m)}
              disabled={sending !== null}
            >
              {sending === m ? (
                <ActivityIndicator size="small" color={theme.colors.primary} />
              ) : (
                <>
                  <Text style={styles.emoji}>{MOOD_META[m].emoji}</Text>
                  <Text style={[styles.label, isActive && styles.labelActive]}>{MOOD_META[m].label}</Text>
                </>
              )}
            </TouchableOpacity>
          );
        })}
      </View>
      <Text style={styles.hint}>点一下即发送，再点一次取消 · 3 小时后自动清除</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    backgroundColor: theme.colors.card,
    borderRadius: theme.radius.lg,
    padding: 16,
    marginHorizontal: 16,
    marginTop: 14,
    shadowColor: theme.colors.shadow,
    shadowOpacity: 1,
    shadowRadius: 14,
    elevation: 4,
  },
  title: { fontSize: theme.font.sm, fontWeight: '700', color: theme.colors.text, marginBottom: 12 },
  row: { flexDirection: 'row', justifyContent: 'space-between' },
  btn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    marginHorizontal: 2,
    borderRadius: 14,
    backgroundColor: theme.colors.bg,
    borderWidth: 1,
    borderColor: theme.colors.border,
    minHeight: 62,
  },
  btnActive: { backgroundColor: theme.colors.primaryLight, borderColor: theme.colors.primary },
  emoji: { fontSize: 22 },
  label: { fontSize: 10, color: theme.colors.textSub, marginTop: 5 },
  labelActive: { color: theme.colors.primary, fontWeight: '700' },
  hint: { fontSize: 10, color: theme.colors.textSub, marginTop: 10, textAlign: 'center' },
});
