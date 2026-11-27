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
        var isLive: Bool
    }

    // 稳定标识（用于区分活动，无实际展示用途）
    var pairId: String
}
