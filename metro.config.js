const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// 让 MediaPipe 的 wasm/模型文件被 Metro 当作静态资源打包
config.resolver.assetExts = [
  ...config.resolver.assetExts,
  'wasm',
  'wasmjs',
  'task',
  'mjs',
];

module.exports = config;
