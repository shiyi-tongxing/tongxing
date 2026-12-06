import Foundation
import ActivityKit
import UIKit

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
      // v93 省电：内容完全一致时不再 update。
      // 后台定位每 60s 采集一次，绝大多数时候位置/距离/电量/悄悄话都没变，
      // 过去每次都真实调用 ActivityKit.update 唤醒灵动岛，是待机发热的主要来源。
      // ContentState 已 Hashable，可直接比对；timeText 精确到分钟，跨分钟仍会正常刷新。
      if existing.contentState == state {
        resolve(true)
        return
      }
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

  /// 锁屏卡片自定义背景图。
  /// 关键（v50）：不再写 App Group 共享容器——免费 Apple ID 侧载时 App Group 不生效，
  /// containerURL 返回 nil 导致「无法访问共享存储」。改为把图片压缩后存到主 App 自己的
  /// UserDefaults，并随 ContentState 的 bgBase64 字段直接传给 Widget（系统通道，无需共享容器）。
  @objc func saveBackground(_ base64: String,
                            resolver resolve: @escaping RCTPromiseResolveBlock,
                            rejecter reject: @escaping RCTPromiseRejectBlock) {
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
    // 压缩到适合塞进 ContentState 的尺寸：
    // Live Activity 的 ContentState 有大小限制，原图 base64 几十 KB 会导致更新失败，
    // 进而让整个灵动岛消失——那比背景图不显示更严重。必须压到很小。
    // 缩到宽 320pt、JPEG 质量 0.4，控制在几 KB。背景图有渐变遮罩，不需要高清。
    guard let compressed = Self.compressForContentState(data) else {
      reject("BG_COMPRESS_FAIL", "图片压缩失败", nil)
      return
    }
    UserDefaults.standard.set(compressed, forKey: Self.bgKey)
    resolve(true)
  }

  /// 清除自定义背景图，恢复系统默认深色卡片
  @objc func clearBackground(_ resolve: @escaping RCTPromiseResolveBlock,
                             rejecter reject: @escaping RCTPromiseRejectBlock) {
    UserDefaults.standard.removeObject(forKey: Self.bgKey)
    resolve(true)
  }

  // MARK: - 背景图存储（主 App UserDefaults，绕开 App Group）
  private static let bgKey = "tongxing_lockscreen_bg_b64"

  /// 把图片数据压缩成可直接塞进 ContentState 的小尺寸 JPEG base64。
  /// 需要 UIKit 做缩放，这里用 UIImage 解码 + 重绘。
  private static func compressForContentState(_ data: Data) -> String? {
    guard let img = UIImage(data: data) else { return nil }
    let maxWidth: CGFloat = 320
    let scale = img.size.width > maxWidth ? maxWidth / img.size.width : 1
    let newSize = CGSize(width: img.size.width * scale, height: img.size.height * scale)
    let renderer = UIGraphicsImageRenderer(size: newSize)
    let resized = renderer.image { _ in
      img.draw(in: CGRect(origin: .zero, size: newSize))
    }
    guard let jpeg = resized.jpegData(compressionQuality: 0.4) else { return nil }
    return jpeg.base64EncodedString()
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
    // v64：对方今日悄悄话（锁屏/灵动岛卡片展示，为空则不显示）
    let whisper = (obj["whisperText"] as? String) ?? ""
    let live = (obj["isLive"] as? Bool) ?? true
    let bgVersion = (obj["bgVersion"] as? Int) ?? 0
    // 背景图随 ContentState 传给 Widget（绕开 App Group）。bgVersion=0 时强制不带图。
    let bgBase64 = bgVersion > 0 ? (UserDefaults.standard.string(forKey: Self.bgKey) ?? "") : ""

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
      whisperText: whisper,
      isLive: live,
      bgVersion: bgVersion,
      bgBase64: bgBase64
    )
  }
}
