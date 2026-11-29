import Foundation
import ActivityKit

/// 供 React Native 调用的灵动岛（Live Activity）桥接实现。
/// JS 侧把伴侣快照序列化为 JSON 字符串传入，这里解析并启动 / 更新 / 结束实时活动。
@objc(LiveActivityBridge)
class LiveActivityBridge: NSObject {
  static let shared = LiveActivityBridge()

  /// 系统是否允许实时活动（用户在设置里可能关闭）
  @objc func areActivitiesEnabled(_ resolve: @escaping RCTPromiseResolveBlock,
                                  rejecter reject: @escaping RCTPromiseRejectBlock) {
    if #available(iOS 16.1, *) {
      resolve(ActivityAuthorizationInfo().areActivitiesEnabled)
    } else {
      resolve(false)
    }
  }

  /// 当前是否有正在运行的灵动岛活动
  @objc func isActive(_ resolve: @escaping RCTPromiseResolveBlock,
                      rejecter reject: @escaping RCTPromiseRejectBlock) {
    if #available(iOS 16.1, *) {
      resolve(!Activity<IslandAttributes>.activities.isEmpty)
    } else {
      resolve(false)
    }
  }

  /// 启动或更新灵动岛。payload 为 JSON 字符串。
  @objc func startOrUpdate(_ payload: String,
                           resolver resolve: @escaping RCTPromiseResolveBlock,
                           rejecter reject: @escaping RCTPromiseRejectBlock) {
    guard #available(iOS 16.1, *) else {
      resolve(false)
      return
    }
    guard let data = payload.data(using: .utf8),
          let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
      resolve(false)
      return
    }
    guard let state = Self.parseState(obj) else {
      resolve(false)
      return
    }
    let pairId = (obj["pairId"] as? String) ?? "default"

    let attributes = IslandAttributes(pairId: pairId)

    if let existing = Activity<IslandAttributes>.activities.first {
      // 已存在 -> 更新，避免重复启动多个
      Task {
        await existing.update(using: state)
        resolve(true)
      }
    } else {
      do {
        let activity = try Activity<IslandAttributes>.request(
          attributes: attributes,
          contentState: state,
          pushType: nil   // 免费侧载无 APNs，不用推送；由 App 前台刷新时更新
        )
        _ = activity
        resolve(true)
      } catch {
        reject("LA_START_FAILED", error.localizedDescription, error)
      }
    }
  }

  /// 锁屏卡片自定义背景图：把 base64 JPEG 写入 App Group 共享容器，
  /// 锁屏 Widget 从同一容器读取并铺在实时活动卡片底层。
  @objc func saveBackground(_ base64: String,
                            resolver resolve: @escaping RCTPromiseResolveBlock,
                            rejecter reject: @escaping RCTPromiseRejectBlock) {
    let group = "group.com.yourname.couplelocation"
    guard let container = FileManager.default.containerURL(
      forSecurityApplicationGroupIdentifier: group
    ) else {
      reject("BG_NO_CONTAINER", "无法访问共享存储", nil)
      return
    }
    // 容错：expo-image-picker / FileSystem 读出的字符串可能带 "data:image/jpeg;base64," 前缀，
    // Data(base64Encoded:) 遇到前缀会直接返回 nil。先剥前缀、去掉空白再解码。
    var clean = base64.trimmingCharacters(in: .whitespacesAndNewlines)
    if let comma = clean.range(of: ","), clean.lowercased().hasPrefix("data:") {
      clean = String(clean[comma.upperBound...])
    }
    clean = clean.filter { !$0.isWhitespace }
    guard let data = Data(base64Encoded: clean, options: .ignoreUnknownCharacters), !data.isEmpty else {
      reject("BG_BAD_DATA", "图片数据无效(base64长度\(base64.count))", nil)
      return
    }
    let file = container.appendingPathComponent("lockscreen_bg.jpg")
    do {
      try data.write(to: file, options: .atomic)
      resolve(true)
    } catch {
      reject("BG_WRITE_FAIL", error.localizedDescription, error)
    }
  }

  /// 清除自定义背景图，恢复系统默认深色卡片
  @objc func clearBackground(_ resolve: @escaping RCTPromiseResolveBlock,
                             rejecter reject: @escaping RCTPromiseRejectBlock) {
    let group = "group.com.yourname.couplelocation"
    guard let container = FileManager.default.containerURL(
      forSecurityApplicationGroupIdentifier: group
    ) else {
      resolve(false)
      return
    }
    let file = container.appendingPathComponent("lockscreen_bg.jpg")
    try? FileManager.default.removeItem(at: file)
    resolve(true)
  }

  /// 结束所有灵动岛活动
  @objc func end(_ resolve: @escaping RCTPromiseResolveBlock,
                  rejecter reject: @escaping RCTPromiseRejectBlock) {
    guard #available(iOS 16.1, *) else {
      resolve(true)
      return
    }
    Task {
      for activity in Activity<IslandAttributes>.activities {
        await activity.end(dismissalPolicy: .immediate)
      }
      resolve(true)
    }
  }

  /// 把 JS 传入的字典解析为 ContentState
  private static func parseState(_ obj: [String: Any]) -> IslandAttributes.ContentState? {
    let name = (obj["partnerName"] as? String) ?? "TA"
    let emoji = (obj["partnerEmoji"] as? String) ?? "❤️"
    let place = (obj["placeText"] as? String) ?? "位置未知"
    let distance = (obj["distanceText"] as? String) ?? ""
    let stay = (obj["stayText"] as? String) ?? ""
    let moodEmoji = (obj["moodEmoji"] as? String) ?? ""
    let moodText = (obj["moodText"] as? String) ?? ""
    let battery = (obj["batteryText"] as? String) ?? ""
    let time = (obj["timeText"] as? String) ?? ""
    let live = (obj["isLive"] as? Bool) ?? true
    let bgVersion = (obj["bgVersion"] as? Int) ?? 0

    return IslandAttributes.ContentState(
      partnerName: name,
      partnerEmoji: emoji,
      placeText: place,
      distanceText: distance,
      stayText: stay,
      moodEmoji: moodEmoji,
      moodText: moodText,
      batteryText: battery,
      timeText: time,
      isLive: live,
      bgVersion: bgVersion
    )
  }
}
