/** @type {import('@bacons/apple-targets/app.plugin').Config} */
module.exports = {
  type: 'widget',
  name: 'TongxingIsland',
  displayName: '同行灵动岛',
  // 主 App bundle id 后追加，形成 com.yourname.couplelocation.TongxingIsland
  bundleIdentifier: '.TongxingIsland',
  // widget 已默认链接 WidgetKit / SwiftUI / ActivityKit / AppIntents
  deploymentTarget: '16.1',
  // 与主 App 共享数据（App Group）
  entitlements: {
    'com.apple.security.application-groups': ['group.com.yourname.couplelocation'],
  },
};
