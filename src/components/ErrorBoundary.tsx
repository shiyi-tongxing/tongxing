import React, { Component, type ErrorInfo, type ReactNode } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ScrollView } from 'react-native';
import { theme } from '@/theme';

/**
 * 全局错误边界：任何页面的 JS 渲染异常都会被这里兜住，
 * 显示友好提示并提供「重新进入」按钮，而不是直接闪退。
 * 这是防止脏数据 / 偶发异常导致整个 APP 闪退的最后一道防线。
 */
interface Props {
  children: ReactNode;
}
interface State {
  hasError: boolean;
  message: string;
}

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || '未知错误' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // 保留控制台日志方便诊断，但不让异常冒泡导致闪退
    console.warn('[同行] 页面异常已被错误边界拦截:', error?.message, info?.componentStack);
  }

  handleRetry = () => {
    this.setState({ hasError: false, message: '' });
  };

  render() {
    if (this.state.hasError) {
      return (
        <View style={styles.safe}>
          <ScrollView contentContainerStyle={styles.body}>
            <Text style={styles.emoji}>🥺</Text>
            <Text style={styles.title}>这一页出了点小状况</Text>
            <Text style={styles.desc}>已经帮你拦住了闪退，位置共享不受影响。可以试着重新进入，或者重启 APP。</Text>
            <TouchableOpacity style={styles.btn} onPress={this.handleRetry}>
              <Text style={styles.btnText}>重新进入</Text>
            </TouchableOpacity>
            <Text style={styles.detail}>错误信息：{this.state.message}</Text>
          </ScrollView>
        </View>
      );
    }
    return this.props.children;
  }
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: theme.colors.bg },
  body: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  emoji: { fontSize: 56, marginBottom: 16 },
  title: { fontSize: theme.font.lg, fontWeight: '800', color: theme.colors.text, marginBottom: 10 },
  desc: { fontSize: theme.font.sm, color: theme.colors.textSub, textAlign: 'center', lineHeight: 22 },
  btn: { marginTop: 24, backgroundColor: theme.colors.primary, borderRadius: 14, paddingHorizontal: 32, paddingVertical: 13 },
  btnText: { color: '#fff', fontWeight: '700', fontSize: theme.font.md },
  detail: { marginTop: 28, fontSize: 11, color: theme.colors.textSub, textAlign: 'center' },
});
