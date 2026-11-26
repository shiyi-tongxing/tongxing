# 同行 · 情侣实时位置共享 APP

一个同时支持 **Android 和 iOS** 的情侣位置共享 APP（类似「恋爱记」的简化版）。核心功能：

- 📍 **实时位置共享**：地图上看到对方当前位置，无需一直打开 APP
- ⏱️ **停留时间统计**：在同一地点待满 5 分钟自动记录，显示「已停留 X 小时 X 分钟」
- 🏠 **三种免打开查看方式**（可分别开关）：手机桌面小组件 / 锁屏小组件 / 通知栏常驻
- 🔑 **邀请码配对**：双方输入 6 位邀请码即可绑定，不需要手机号和短信验证
- 🔒 **隐私优先**：行级安全策略保证位置数据只有你们两人可见

技术栈：**Expo (React Native) + TypeScript + Supabase（免费云实时数据库）+ iOS WidgetKit / Android App Widget**。

---

## 一、快速开始（跑通 JS 版）

### 1. 环境准备

- Node.js 20+
- 安装 [Expo Go](https://expo.dev/go) 到手机（Android / iOS 均可），用于快速预览
- 一个 [Supabase](https://supabase.com) 免费账号

### 2. 配置 Supabase（约 5 分钟）

1. 打开 [supabase.com/dashboard](https://supabase.com/dashboard) → **New project**，填写项目名和密码，选择离你最近的区域，等待创建完成。
2. 左侧菜单 → **SQL Editor** → **New query**，把 [`supabase/schema.sql`](supabase/schema.sql) 全文粘贴进去，点击 **Run**。看到 `Success. No rows returned` 即成功。
3. 左侧 **Authentication → Providers → Anonymous Sign-Ins**，把它**打开**（这样用户不需要注册手机号）。
4. 左侧 **Settings → API**，复制 `Project URL` 和 `anon public` key。
5. 在项目根目录：
   ```bash
   cp .env.example .env
   ```
   编辑 `.env`，填入刚才复制的两个值：
   ```
   EXPO_PUBLIC_SUPABASE_URL=https://xxxx.supabase.co
   EXPO_PUBLIC_SUPABASE_ANON_KEY=eyJhbGci...
   ```

### 3. 安装并启动

```bash
npm install
npx expo start
```

- 手机装了 Expo Go，扫描终端里的二维码即可打开。
- 或者在终端按 `a` 启动安卓模拟器 / 按 `i` 启动 iOS 模拟器。
- 类型检查：`npx tsc --noEmit`（当前应无报错）。

> ⚠️ **Expo Go 的限制**：Expo Go 里无法使用原生小组件，也无法做真正的后台持续定位。要看完整功能（尤其是桌面/锁屏小组件），必须按下面第三节做 development build 或正式打包。

---

## 二、功能使用流程

1. 两人各自安装 APP，首次打开会自动匿名登录（无感）。
2. 在「邀请码」页查看自己的 6 位邀请码，发给对方。
3. 双方互相输入对方邀请码 → 绑定成功。
4. 在首页点「开启后台位置共享」，允许定位权限：
   - iOS 选择 **「始终允许」** 并打开 **「精确位置」**
   - Android 选择 **「始终允许」**；部分国产机型还需在设置里加入自启动/电池白名单（见 FAQ）
5. 首页地图会显示对方位置、停留地点、已停留时长和相距距离。
6. 在「设置」里按需开关 **桌面小组件 / 锁屏显示 / 通知栏常驻**，以及是否共享自己的位置、是否显示具体地标。

位置数据默认每 60 秒上报一次（可在 `src/lib/config.ts` 调整 `LOCATION_INTERVAL_MS`）。停留判定半径 80 米、最短 5 分钟（调整 `STAY_RADIUS_METERS` / `STAY_MIN_MINUTES`）。

---

## 三、原生小组件接入（实现「不用打开 APP 看位置」）

JS 层已经写好数据桥接（`src/lib/widgetBridge.ts`），它会把伴侣的最新位置快照写入 **App Group（iOS）/ SharedPreferences（Android）** 共享存储并触发小组件刷新。你需要把 `native/` 目录里的原生文件接入项目：

### Android（约 5 分钟）

1. 生成原生目录：
   ```bash
   npx expo prebuild -p android
   ```
2. 复制文件（若你改了包名，请把路径里的 `com/yourname/couplelocation` 换成你 `app.json` 里 `android.package` 对应的路径）：
   ```bash
   cp -r native/android/java/com/yourname/couplelocation/* \
     android/app/src/main/java/com/yourname/couplelocation/
   mkdir -p android/app/src/main/res/{layout,xml,drawable,values}
   cp native/android/res/layout/* android/app/src/main/res/layout/
   cp native/android/res/xml/*    android/app/src/main/res/xml/
   cp native/android/res/drawable/* android/app/src/main/res/drawable/
   cp native/android/res/values/* android/app/src/main/res/values/
   ```
3. 在 `android/app/src/main/java/.../MainApplication.kt` 的 `getPackages()` 返回列表里加入：
   ```kotlin
   add(WidgetBridgePackage())
   ```
   （同文件顶部 `import com.yourname.couplelocation.WidgetBridgePackage`）
4. 在 `android/app/src/main/AndroidManifest.xml` 的 `<application>` 节点内加入：
   ```xml
   <receiver android:name=".CoupleLocationWidget"
       android:exported="false"
       android:label="同行">
       <intent-filter>
           <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
       </intent-filter>
       <meta-data android:name="android.appwidget.provider"
           android:resource="@xml/couple_widget_info" />
   </receiver>
   ```
5. 重新打包安装。长按桌面空白处 → 小组件 → 找到「同行」拖到桌面即可。

### iOS（约 15 分钟，需要 Mac + Xcode）

1. 生成原生目录：
   ```bash
   npx expo prebuild -p ios
   ```
2. 用 Xcode 打开 `ios/couplelocation.xcworkspace`（`.xcworkspace`，不是 `.xcodeproj`）。
3. 菜单 **File → New → Target… → Widget Extension**，产品名填 `CoupleLocationWidget`，**取消勾选** “Include Configuration App Intent”，点击 Finish。
4. 把 `native/ios/CoupleLocationWidget.swift` 复制进新建的 Widget Target 目录，并**删除 Xcode 自动生成的那个 `CoupleLocationWidget.swift`**。
5. 给 **主 App Target** 和 **Widget Target** 都开启 App Group：
   - 选中 Target → **Signing & Capabilities** → **+ Capability** → 搜索 **App Groups** → 勾选（或新建）`group.com.yourname.couplelocation`。
   - ⚠️ 这个 ID 必须与 `src/lib/config.ts` 的 `APP_GROUP_ID`、`native/ios/CoupleLocationWidget.swift` 的 `suiteName`、`WidgetBridgeModule.swift` 的 `suiteName` **完全一致**。改包名时记得四处同步改。
6. 把 `native/ios/WidgetBridgeModule.swift` 和 `native/ios/WidgetBridgeModule.m` 加入**主 App Target**（拖进 Xcode 项目树，勾选主 Target）。首次添加 `.swift` 时 Xcode 会询问是否创建 Bridging Header，选 **Create**。
7. 在 Bridging Header（类似 `couplelocation-Bridging-Header.h`）里确保有：
   ```objc
   #import <React/RCTBridgeModule.h>
   ```
8. 用真实 Apple Developer 账号设置两个 Target 的 Team，选择真机运行。
9. 主屏长按进入编辑模式 → 添加「TA 的位置」小组件；锁屏自定义时也能选到它（支持小号/中号/锁屏矩形/圆形/一行文字）。

### 通知栏常驻

由 `src/lib/notifications.ts` 用 `expo-notifications` 实现，无需原生改动：APP 每次收到伴侣新位置就更新同一条通知。
注意系统限制：**iOS 不允许真正不可清除的常驻通知**，所以 iOS 上以桌面/锁屏小组件为主，通知是补充；Android 上通知会一直挂在通知栏。

---

## 四、打包与上架

使用 [EAS Build](https://docs.expo.dev/build/introduction/)：

```bash
npm install -g eas-cli
eas login
eas build:configure        # 首次会生成 eas projectId，回填到 app.json
eas build --platform android --profile production
eas build --platform ios --profile production
```

- Android 拿到 `.aab` 后可上传到 Google Play 或各家应用商店；国内渠道直接上传 APK/AAB 即可。
- iOS 需要 Apple Developer 账号（￥688/年），用 **TestFlight** 先内测，再提交 App Store 审核。
- 上架审核注意：苹果要求 App 必须提供「账号删除」入口。本项目使用匿名账号，可在「设置 → 解除伴侣绑定」基础上再加一个「注销账号」按钮，调用 `supabase.auth.admin.deleteUser` 需要服务端配合（或用 Edge Function）。
- 权限描述文案已经在 `app.json` 里配置好，审核时会被问到后台定位用途，如实填写「情侣间实时位置共享」即可。

---

## 五、项目结构

```
couple-location-app/
├── app/                          # Expo Router 页面
│   ├── index.tsx                 # 首页：地图 + 伴侣状态
│   ├── pair.tsx                  # 邀请码配对
│   ├── settings.tsx              # 设置（三种查看方式开关）
│   └── stays.tsx                 # 停留记录时间轴
├── src/
│   ├── components/               # 地图 / 状态卡 / 停留时间轴 / 开关
│   ├── hooks/usePartner.tsx      # 全局状态与实时订阅
│   ├── lib/
│   │   ├── config.ts             # 可调节参数（定位频率、停留规则）
│   │   ├── supabase.ts           # 数据库与认证
│   │   ├── location.ts           # 前台/后台定位任务
│   │   ├── stayDetection.ts      # 停留检测算法
│   │   ├── notifications.ts      # 常驻通知
│   │   ├── widgetBridge.ts       # 小组件数据桥接
│   │   ├── geo.ts                # 距离计算 / 地名解析
│   │   ├── settings.ts / session.ts / bootstrap.ts / types.ts
│   └── theme.ts                  # 配色主题
├── supabase/schema.sql           # 数据库建表 + RLS + 配对函数
├── native/ios/                   # iOS WidgetKit + 桥接模块
├── native/android/               # Android App Widget + 桥接模块
└── assets/                       # 已生成的图标/启动图/通知图标
```

---

## 六、常见问题（FAQ）

**Q：iOS 杀掉 APP 后还能定位吗？**
A：iOS 系统限制，用户**手动上滑强制退出** APP 后后台定位会停止，小组件显示的是最后一次位置。正常「不打开但没杀掉」的情况下可以持续后台定位，屏幕顶部会有蓝条提示。这是所有 iOS 定位共享 APP 的共同限制。

**Q：安卓后台总是被杀怎么办？**
A：在系统设置里给 APP 开启「自启动」「允许后台运行」，并加入电池优化白名单。小米/华为/OPPO 等机型路径不同，可搜索「机型 + 后台保活」。

**Q：不配对能用吗？**
A：可以浏览界面，但看不到对方位置。位置共享是双向的，必须双方绑定。

**Q：位置数据安全吗？**
A：数据库启用了 RLS，SQL 层面保证只有「自己 + 伴侣」能读到位置行；anon key 可以公开，安全边界在数据库策略。地名解析会向 OpenStreetMap Nominatim 发送坐标，介意的话在设置里关掉「显示具体地标」，会只显示经纬度。

**Q：匿名账号丢失怎么办？**
A：匿名账号依赖本机安全存储。卸载 APP / 清除数据会丢失身份，需要重新配对。如果要做正式产品，建议改接手机号或 Apple/Google 登录。

**Q：耗电怎么样？**
A：默认每 60 秒采样一次，属于中等频率。想省电可把 `LOCATION_INTERVAL_MS` 调到 120000（2 分钟）；想要更实时可调到 30000，但耗电会增加。

**Q：小组件多久刷新一次？**
A：APP 每次收到伴侣新位置会立刻刷新；系统自身也有 15 分钟兜底刷新（iOS）/ 30 分钟（Android）。系统可能节流，不保证秒级。

---

## 七、下一步建议

- 把匿名登录换成手机号 / Apple ID / Google 登录，提升账号持久性
- 加「对方进入/离开某个地点」的推送提醒（地理围栏）
- 加「今日足迹」地图轨迹回放
- 加账号注销入口以满足上架审核要求
