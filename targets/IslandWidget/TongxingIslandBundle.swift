import ActivityKit
import WidgetKit
import SwiftUI
import UIKit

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
            // 透明模式：苹果不允许 Live Activity 渲染用户自定义图片（会被系统压成黑/灰底），
            // 因此改为让卡片底色透明、直接透出锁屏壁纸颜色。仅叠一层极淡渐变保证白色文字可读。
            // bgVersion>0 表示用户开启了透明模式；activityBackgroundTint(.clear) 负责透出壁纸。
            ZStack(alignment: .leading) {
                if context.state.bgVersion > 0 {
                    // 极淡遮罩：顶部几乎全透、底部略暗，既透出壁纸又保证文字可读
                    LinearGradient(
                        gradient: Gradient(colors: [Color.black.opacity(0.04), Color.black.opacity(0.32)]),
                        startPoint: .top, endPoint: .bottom
                    )
                }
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

                // v64：TA 今日悄悄话（锁屏卡片上展示，只有内容时才占位）
                if !context.state.whisperText.isEmpty {
                    HStack(alignment: .top, spacing: 6) {
                        Image(systemName: "envelope.heart.fill")
                            .foregroundColor(pink)
                            .font(.system(size: 13))
                        Text(context.state.whisperText)
                            .font(.caption)
                            .foregroundColor(.white.opacity(0.92))
                            .lineLimit(2)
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
            }
            // 透明模式：系统底色透明，直接透出锁屏壁纸；关闭时用原来的深色底
            .activityBackgroundTint(context.state.bgVersion > 0 ? Color.clear : dark.opacity(0.92))
            .activitySystemActionForegroundColor(.white)
            .widgetURL(URL(string: "couplelocation://"))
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
                // 展开态 · 底：停留 / 心情 / 电量 + TA 今日悄悄话
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 6) {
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
                        if !context.state.whisperText.isEmpty {
                            HStack(alignment: .top, spacing: 5) {
                                Image(systemName: "envelope.heart.fill")
                                    .foregroundColor(pink)
                                    .font(.system(size: 11))
                                Text(context.state.whisperText)
                                    .font(.caption2)
                                    .foregroundColor(.white.opacity(0.9))
                                    .lineLimit(2)
                            }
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
            .widgetURL(URL(string: "couplelocation://"))
        }
    }
}
