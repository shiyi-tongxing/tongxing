import React from 'react';
import { StyleSheet, View, Text, Switch } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '@/theme';

interface Props {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  desc: string;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}

export function SettingSwitch({ icon, title, desc, value, onChange, disabled }: Props) {
  return (
    <View style={styles.row}>
      <View style={[styles.icon, !value && styles.iconOff]}>
        <Ionicons name={value ? icon : icon} size={19} color={value ? theme.colors.primary : theme.colors.textSub} />
      </View>
      <View style={styles.text}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.desc}>{desc}</Text>
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        trackColor={{ false: '#E8DDE3', true: theme.colors.primaryLight }}
        thumbColor={value ? theme.colors.primary : '#FFFFFF'}
        ios_backgroundColor="#E8DDE3"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    paddingHorizontal: 16,
    backgroundColor: theme.colors.card,
    borderRadius: theme.radius.md,
    marginBottom: 10,
  },
  icon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: theme.colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  iconOff: { backgroundColor: '#F5F0F2' },
  text: { flex: 1, paddingRight: 10 },
  title: { fontSize: theme.font.md, fontWeight: '600', color: theme.colors.text },
  desc: { fontSize: theme.font.xs, color: theme.colors.textSub, marginTop: 3, lineHeight: 16 },
});
