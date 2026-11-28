/**
 * Expo Config Plugin：把「同行」灵动岛 (Live Activity) 所需的原生桥接注入到 iOS 主 App target。
 *
 * 做三件事：
 *  1. Info.plist 增加 NSSupportsLiveActivities = true（允许 Live Activity）
 *  2. 把 LiveActivityBridge.swift / .m 写入 ios/app/ 并加入主 target 编译源
 *  3. bridging header 里 #import <React/RCTBridgeModule.h>（Swift 桥接模块所需）
 *
 * 若原生桥接文件缺失，插件静默跳过对应文件，不阻断 prebuild。
 */
const fs = require('fs');
const path = require('path');
const {
  withInfoPlist,
  withXcodeProject,
} = require('expo/config-plugins');
// withBuildSourceFile 未从公共 API 导出，使用 config-plugins 自身使用的内部路径。
const {
  withBuildSourceFile,
} = require('@expo/config-plugins/build/ios/XcodeProjectFile');

const BRIDGE_SWIFT = 'LiveActivityBridge.swift';
const BRIDGE_OBJC = 'LiveActivityBridge.m';
// v32：实时截屏桥接（iOS 侧截本 App 画面）
const CAPTURE_SWIFT = 'ScreenCaptureBridge.swift';
const CAPTURE_OBJC = 'ScreenCaptureBridge.m';

function readBridgeSource(projectRoot, name) {
  const candidates = [
    path.join(projectRoot, 'native', 'ios', name),
    path.join(projectRoot, 'ios', name),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8');
    } catch (_) {}
  }
  return null;
}

/** 1. Info.plist: 允许实时活动 */
function withSupportsLiveActivities(config) {
  return withInfoPlist(config, (cfg) => {
    cfg.modResults.NSSupportsLiveActivities = true;
    return cfg;
  });
}

/** 3. bridging header 引入 React（用 xcodeproj mod 保证在生成阶段执行） */
function withBridgeHeader(config) {
  return withXcodeProject(config, (cfg) => {
    try {
      const projectRoot = cfg.modRequest?.projectRoot || process.cwd();
      const headerPath = path.join(projectRoot, 'ios', 'app', 'app-Bridging-Header.h');
      if (fs.existsSync(headerPath)) {
        let header = fs.readFileSync(headerPath, 'utf8');
        if (!header.includes('RCTBridgeModule.h')) {
          header += '\n#import <React/RCTBridgeModule.h>\n';
          fs.writeFileSync(headerPath, header, 'utf8');
        }
      }
    } catch (_) {}
    return cfg;
  });
}

/** 2. 注入桥接源文件到主 target */
function withBridgeSources(config) {
  const projectRoot = config._internal?.projectRoot || process.cwd();
  const sources = [
    [BRIDGE_SWIFT, readBridgeSource(projectRoot, BRIDGE_SWIFT)],
    [BRIDGE_OBJC, readBridgeSource(projectRoot, BRIDGE_OBJC)],
    [CAPTURE_SWIFT, readBridgeSource(projectRoot, CAPTURE_SWIFT)],
    [CAPTURE_OBJC, readBridgeSource(projectRoot, CAPTURE_OBJC)],
  ];

  for (const [name, contents] of sources) {
    if (contents) {
      config = withBuildSourceFile(config, {
        filePath: name,
        contents: contents,
        overwrite: true,
      });
    }
  }
  return config;
}

module.exports = function withLiveActivityBridge(config) {
  let result = withSupportsLiveActivities(config);
  result = withBridgeSources(result);
  result = withBridgeHeader(result);
  return result;
};
