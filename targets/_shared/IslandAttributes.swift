import Foundation
import ActivityKit

/// 灵动岛 / 锁屏实时活动的属性（App 与 Widget Extension 共享）。
/// 这些信息在活动整个生命周期内保持不变。
struct IslandAttributes: ActivityAttributes {
    public struct ContentState: Codable, Hashable {
        // 伴侣展示名与头像
        var partnerName: String
        var partnerEmoji: String
        // 位置与状态文案（由 JS 侧组装成中文后传入）
        var placeText: String
        var distanceText: String
        var stayText: String
        var moodEmoji: String
        var moodText: String
        var batteryText: String
        // 更新时间文案
        var timeText: String
        // v64：TA 今日悄悄话（在锁屏/灵动岛卡片上展示，为空则不显示）
        var whisperText: String
        var isLive: Bool
        // 自定义背景图版本号：图片变更后 +1，强制 Widget 重绘
        var bgVersion: Int
        // 自定义背景图（压缩后的 JPEG base64）。
        // 免费 Apple ID 侧载时 App Group 不生效，无法用共享文件；改由 ContentState
        // 直接把图片数据随 Live Activity 传给 Widget。为空表示无自定义背景。
        var bgBase64: String
    }

    // 稳定标识（用于区分活动，无实际展示用途）
    var pairId: String
}
