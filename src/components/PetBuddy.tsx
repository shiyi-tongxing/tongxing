/**
 * 会动的宠物形象（抖音桌宠风格）。
 * - 呼吸浮动：整体轻微上下 + 缩放循环
 * - 眨眼：定时把脸部表情切换成眯眼
 * - 点击弹跳：Animated.spring 弹性反馈
 * - 装饰按部位叠加：帽子/脸部/脖子/手持/背饰/特效
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  Animated, Easing, StyleSheet, Text, TouchableOpacity, View,
} from 'react-native';
import {
  decorById, petEmoji, type Pet, type DecorSlot,
} from '@/lib/pets';

interface Props {
  pet: Pet;
  size?: number;         // 头像直径参考尺寸
  onPress?: () => void;
  animate?: boolean;     // 是否开启呼吸/眨眼，列表里可关以省电
  showBubble?: boolean;  // 是否显示心情气泡
}

/** 装饰在各部位的相对定位（相对头像中心，单位按 size 比例） */
const SLOT_STYLE: Record<DecorSlot, { top?: number; left?: number; right?: number; bottom?: number; scale: number; z: number }> = {
  hat:    { top: -0.20, left: 0.10, scale: 0.42, z: 5 },
  face:   { top: 0.06,  left: 0.16, scale: 0.30, z: 4 },
  neck:   { bottom: 0.02, left: 0.14, scale: 0.34, z: 4 },
  hand:   { bottom: 0.06, right: -0.02, scale: 0.36, z: 6 },
  back:   { top: 0.10, left: -0.10, scale: 0.58, z: 1 },
  effect: { top: -0.10, right: -0.12, scale: 0.34, z: 7 },
};

export default function PetBuddy({ pet, size = 100, onPress, animate = true, showBubble = false }: Props) {
  const float = useRef(new Animated.Value(0)).current;
  const pop = useRef(new Animated.Value(1)).current;
  const [blink, setBlink] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; float.stopAnimation(); pop.stopAnimation(); };
  }, [float, pop]);

  useEffect(() => {
    if (!animate) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(float, { toValue: 1, duration: 1300, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        Animated.timing(float, { toValue: 0, duration: 1300, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [animate, float]);

  useEffect(() => {
    if (!animate) return;
    const timer = setInterval(() => {
      setBlink(true);
      setTimeout(() => { if (mounted.current) setBlink(false); }, 160);
    }, 3200 + Math.random() * 2600);
    return () => clearInterval(timer);
  }, [animate]);

  const handlePress = () => {
    pop.setValue(0.82);
    Animated.spring(pop, { toValue: 1, friction: 4, tension: 120, useNativeDriver: true }).start();
    onPress?.();
  };

  const translateY = float.interpolate({ inputRange: [0, 1], outputRange: [0, -size * 0.06] });
  const scaleBreath = float.interpolate({ inputRange: [0, 1], outputRange: [1, 1.035] });

  const mainEmoji = blink ? '😌' : petEmoji(pet.species);
  // 兼容旧版 outfit：没有新 wear 时把旧 emoji 当帽子显示
  const legacyHat = !Object.keys(pet.wear || {}).length && pet.outfit ? pet.outfit : null;

  const slotNode = (slot: DecorSlot) => {
    const id = pet.wear?.[slot];
    const d = decorById(id);
    if (!d) return null;
    const cfg = SLOT_STYLE[slot];
    const fs = Math.round(size * cfg.scale);
    return (
      <Text key={slot} style={[
        styles.decor,
        {
          fontSize: fs,
          top: cfg.top !== undefined ? size * cfg.top : undefined,
          left: cfg.left !== undefined ? size * cfg.left : undefined,
          right: cfg.right !== undefined ? size * cfg.right : undefined,
          bottom: cfg.bottom !== undefined ? size * cfg.bottom : undefined,
          zIndex: cfg.z,
        },
      ]}>{d.emoji}</Text>
    );
  };

  return (
    <TouchableOpacity
      onPress={handlePress}
      activeOpacity={1}
      disabled={!onPress}
      style={styles.wrap}
    >
      <Animated.View style={{
        width: size, height: size,
        transform: [{ translateY }, { scale: Animated.multiply(pop, scaleBreath) }],
      }}>
        {/* 背饰在主体后面 */}
        {slotNode('back')}
        {/* 主人翁 */}
        <View style={[styles.body, { width: size, height: size }]}>
          <Text style={[styles.emoji, { fontSize: Math.round(size * 0.66) }]}>{mainEmoji}</Text>
        </View>
        {/* 其余装饰叠在身上 */}
        {slotNode('hat')}
        {legacyHat ? <Text style={[styles.decor, { fontSize: Math.round(size * 0.42), top: -size * 0.20, left: size * 0.10, zIndex: 5 }]}>{legacyHat}</Text> : null}
        {slotNode('face')}
        {slotNode('neck')}
        {slotNode('hand')}
        {slotNode('effect')}
      </Animated.View>
      {showBubble ? (
        <View style={styles.bubble}>
          <Text style={styles.bubbleText}>{petMoodText(pet)}</Text>
        </View>
      ) : null}
    </TouchableOpacity>
  );
}

function petMoodText(pet: Pet): string {
  if (pet.stats.hunger < 30) return '饿啦…🍖';
  if (pet.stats.energy < 30) return '好困 😴';
  if (pet.stats.happy >= 80) return '超开心 ✨';
  return '摸摸我～';
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', justifyContent: 'center' },
  body: { alignItems: 'center', justifyContent: 'center' },
  emoji: { lineHeight: undefined },
  decor: { position: 'absolute' },
  bubble: {
    position: 'absolute', top: -34, backgroundColor: '#fff', borderRadius: 12,
    paddingHorizontal: 10, paddingVertical: 4, shadowColor: '#000', shadowOpacity: 0.12,
    shadowRadius: 6, elevation: 3, borderWidth: 1, borderColor: '#F2D8E4',
  },
  bubbleText: { fontSize: 11, color: '#FF5C8A', fontWeight: '600' },
});
