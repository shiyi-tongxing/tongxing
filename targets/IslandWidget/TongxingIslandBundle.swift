import ActivityKit
import WidgetKit
import SwiftUI

/// 同行 App 的灵动岛 / 锁屏实时活动入口。
@main
struct TongxingIslandBundle: WidgetBundle {
    var body: some Widget {
        TongxingIslandLiveActivity()
    }
}

struct TongxingIslandLiveActivity: Widget {
    private let pink = Color(red: 1.0, green: 0.36, blue: 0.54)   // #FF5C8A
    private let dark = Color(red: 0.12, green: 0.10, blue: 0.13)

    var body: some WidgetConfiguration {
        ActivityConfiguration(for: IslandAttributes.self) { context in
            // MARK: 锁屏 / 通知横幅视图
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 10) {
                    Text(context.state.partnerEmoji)
                        .font(.system(size: 30))
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 6) {
                            Text(context.state.partnerName)
                                .font(.headline)
                                .foregroundColor(.white)
                            if context.state.isLive {
                                Circle()
                                    .fill(Color.green)
                                    .frame(width: 7, height: 7)
                            }
                        }
                        Text(context.state.timeText)
                            .font(.caption)
                            .foregroundColor(.white.opacity(0.65))
                    }
                    Spacer()
                    if !context.state.moodEmoji.isEmpty {
                        Text(context.state.moodEmoji)
                            .font(.system(size: 26))
                    }
                }

                Divider().background(Color.white.opacity(0.15))

                HStack(alignment: .top, spacing: 8) {
                    Image(systemName: "location.fill")
                        .foregroundColor(pink)
                        .font(.system(size: 14))
                    VStack(alignment: .leading, spacing: 3) {
                        Text(context.state.placeText)
                            .font(.subheadline)
                            .foregroundColor(.white)
                            .lineLimit(2)
                        if !context.state.stayText.isEmpty {
                            Text(context.state.stayText)
                                .font(.caption)
                                .foregroundColor(.white.opacity(0.7))
                        }
                    }
                    Spacer()
                    if !context.state.distanceText.isEmpty {
                        Text(context.state.distanceText)
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundColor(pink)
                    }
                }

                if !context.state.batteryText.isEmpty {
                    HStack(spacing: 5) {
                        Image(systemName: "battery.100percent")
                            .foregroundColor(.white.opacity(0.6))
                        Text(context.state.batteryText)
                            .font(.caption2)
                            .foregroundColor(.white.opacity(0.6))
                    }
                }
            }
            .padding(14)
            .activityBackgroundTint(dark.opacity(0.92))
            .activitySystemActionForegroundColor(.white)
            .widgetURL(URL(string: "couplelocation://island"))
        } dynamicIsland: { context in
            DynamicIsland {
                // 展开态 · 左：头像与名字
                DynamicIslandExpandedRegion(.leading) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(context.state.partnerEmoji)
                            .font(.system(size: 26))
                        Text(context.state.partnerName)
                            .font(.caption2)
                            .foregroundColor(.white.opacity(0.7))
                            .lineLimit(1)
                    }
                }
                // 展开态 · 右：距离 / 时间
                DynamicIslandExpandedRegion(.trailing) {
                    VStack(alignment: .trailing, spacing: 4) {
                        if !context.state.distanceText.isEmpty {
                            Text(context.state.distanceText)
                                .font(.system(size: 13, weight: .semibold))
                                .foregroundColor(pink)
                                .lineLimit(1)
                        }
                        Text(context.state.timeText)
                            .font(.caption2)
                            .foregroundColor(.white.opacity(0.7))
                    }
                }
                // 展开态 · 中：位置
                DynamicIslandExpandedRegion(.center) {
                    HStack(spacing: 5) {
                        Image(systemName: "location.fill")
                            .foregroundColor(pink)
                            .font(.system(size: 11))
                        Text(context.state.placeText)
                            .font(.subheadline)
                            .fontWeight(.medium)
                            .foregroundColor(.white)
                            .lineLimit(1)
                    }
                }
                // 展开态 · 底：停留 / 心情 / 电量
                DynamicIslandExpandedRegion(.bottom) {
                    HStack(spacing: 10) {
                        if !context.state.stayText.isEmpty {
                            Label(context.state.stayText, systemImage: "clock")
                                .font(.caption2)
                                .foregroundColor(.white.opacity(0.85))
                                .lineLimit(1)
                        }
                        if !context.state.moodEmoji.isEmpty {
                            Text("\(context.state.moodEmoji) \(context.state.moodText)")
                                .font(.caption2)
                                .foregroundColor(.white.opacity(0.85))
                                .lineLimit(1)
                        }
                        Spacer()
                        if !context.state.batteryText.isEmpty {
                            Text(context.state.batteryText)
                                .font(.caption2)
                                .foregroundColor(.white.opacity(0.6))
                        }
                    }
                }
            } compactLeading: {
                // 紧凑态 · 左：头像
                Text(context.state.partnerEmoji)
                    .font(.system(size: 15))
            } compactTrailing: {
                // 紧凑态 · 右：距离（无距离时显示时间）
                Text(context.state.distanceText.isEmpty ? context.state.timeText : context.state.distanceText)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundColor(pink)
                    .lineLimit(1)
            } minimal: {
                // 极简态：头像 + 在线点
                ZStack(alignment: .topTrailing) {
                    Text(context.state.partnerEmoji)
                        .font(.system(size: 14))
                    if context.state.isLive {
                        Circle()
                            .fill(Color.green)
                            .frame(width: 5, height: 5)
                            .offset(x: 2, y: -2)
                    }
                }
            }
            .widgetURL(URL(string: "couplelocation://island"))
        }
    }
}
