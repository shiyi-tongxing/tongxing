//
//  CoupleLocationWidget.swift
//  同行 · iOS 桌面 + 锁屏小组件
//
//  接入方式见 README「iOS 原生小组件接入」。
//  数据来自 App Group UserDefaults，由 APP 内的 WidgetBridgeModule 写入。
//

import WidgetKit
import SwiftUI

// MARK: - 数据结构（必须与 JS 层 payload 字段一致）
struct PartnerSnapshot: Codable {
    var name: String = "TA"
    var avatarEmoji: String = "❤️"
    var placeText: String = "位置更新中"
    var stayText: String = "刚刚到达"
    var timeText: String = ""
    var latitude: Double = 0
    var longitude: Double = 0
    var staySeconds: Int = 0
    var updatedAt: Double = 0
    var distanceMeters: Double? = nil
    var batteryLevel: Int? = nil
    var isLive: Bool = false
}

// MARK: - App Group 共享存储
enum AppGroupStore {
    // ⚠️ 与 app.json 的 ios.appGroupIdentifier 保持一致
    static let suiteName = "group.com.yourname.couplelocation"
    static let snapshotKey = "partner_snapshot"

    static func load() -> PartnerSnapshot? {
        guard let data = UserDefaults(suiteName: suiteName)?.data(forKey: snapshotKey),
              let snap = try? JSONDecoder().decode(PartnerSnapshot.self, from: data) else {
            return nil
        }
        return snap
    }

    static func save(_ snapshot: PartnerSnapshot) {
        guard let data = try? JSONEncoder().encode(snapshot) else { return }
        UserDefaults(suiteName: suiteName)?.set(data, forKey: snapshotKey)
    }

    static func clear() {
        UserDefaults(suiteName: suiteName)?.removeObject(forKey: snapshotKey)
    }
}

// MARK: - Timeline
struct SimpleEntry: TimelineEntry {
    let date: Date
    let snapshot: PartnerSnapshot?
}

struct PartnerTimelineProvider: TimelineProvider {
    func placeholder(in context: Context) -> SimpleEntry {
        SimpleEntry(date: Date(), snapshot: PartnerSnapshot())
    }

    func getSnapshot(in context: Context, completion: @escaping (SimpleEntry) -> Void) {
        completion(SimpleEntry(date: Date(), snapshot: AppGroupStore.load()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<SimpleEntry>) -> Void) {
        let entry = SimpleEntry(date: Date(), snapshot: AppGroupStore.load())
        // 每 15 分钟让系统刷新一次；APP 写入新位置时会立即 reloadAllTimelines
        let next = Calendar.current.date(byAdding: .minute, value: 15, to: Date()) ?? Date().addingTimeInterval(900)
        completion(Timeline(entries: [entry], policy: .after(next)))
    }
}

// MARK: - 小组件视图
struct CoupleLocationWidgetEntryView: View {
    var entry: SimpleEntry
    @Environment(\.widgetFamily) var family

    var body: some View {
        switch family {
        case .accessoryInline:
            inlineView
        case .accessoryCircular:
            circularView
        case .accessoryRectangular:
            rectangularView
        case .systemMedium:
            mediumView
        default:
            smallView
        }
    }

    private var snap: PartnerSnapshot { entry.snapshot ?? PartnerSnapshot() }

    private var placeLine: String {
        entry.snapshot == nil ? "等待伴侣共享位置…" : snap.placeText
    }

    // 锁屏顶部一行
    private var inlineView: some View {
        HStack(spacing: 4) {
            Text(snap.avatarEmoji)
            Text("\(snap.name)：\(placeLine) · \(snap.stayText)")
                .lineLimit(1)
        }
        .widgetURL(URL(string: "couplelocation://home"))
    }

    // 锁屏圆形
    private var circularView: some View {
        VStack(spacing: 2) {
            Text(snap.avatarEmoji).font(.title2)
            Text(snap.stayText.replacingOccurrences(of: "小时", with: "h")
                            .replacingOccurrences(of: "分钟", with: "m"))
                .font(.caption2)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
        }
        .widgetURL(URL(string: "couplelocation://home"))
    }

    // 锁屏矩形
    private var rectangularView: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack {
                Text(snap.avatarEmoji)
                Text(snap.name).font(.headline)
                if snap.isLive {
                    Circle().fill(Color.green).frame(width: 6, height: 6)
                }
            }
            Text(placeLine).font(.caption).lineLimit(1)
            Text("已停留 \(snap.stayText) · \(snap.timeText)")
                .font(.caption2).foregroundColor(.secondary).lineLimit(1)
        }
        .widgetURL(URL(string: "couplelocation://home"))
    }

    // 桌面中号
    private var mediumView: some View {
        HStack(spacing: 14) {
            ZStack {
                Circle().fill(Color.pink.opacity(0.15)).frame(width: 62, height: 62)
                Text(snap.avatarEmoji).font(.system(size: 32))
            }
            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Text(snap.name).font(.headline)
                    if snap.isLive {
                        Text("实时").font(.caption2).foregroundColor(.green)
                    }
                }
                Text(placeLine).font(.subheadline).lineLimit(1)
                HStack(spacing: 10) {
                    Label(snap.stayText, systemImage: "clock")
                    if let d = snap.distanceMeters {
                        // v88：50 米内（含）显示「就在你身边」，超过 50m 按原格式显示
                        Label(d <= 50 ? "就在你身边" : (d > 1000 ? String(format: "%.1fkm", d/1000) : "\(Int(d))m"), systemImage: "location")
                    }
                }
                .font(.caption)
                .foregroundColor(.secondary)
                Text("更新于 \(snap.timeText)").font(.caption2).foregroundColor(.secondary)
            }
            Spacer(minLength: 0)
        }
        .padding()
        .background(Color(.systemBackground))
        .widgetURL(URL(string: "couplelocation://home"))
    }

    // 桌面小号
    private var smallView: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(snap.avatarEmoji).font(.title2)
                Text(snap.name).font(.headline)
                Spacer()
                if snap.isLive {
                    Circle().fill(Color.green).frame(width: 7, height: 7)
                }
            }
            Text(placeLine).font(.subheadline).lineLimit(2)
            Spacer()
            Divider()
            HStack {
                Image(systemName: "clock")
                Text("已停留 \(snap.stayText)").lineLimit(1)
            }
            .font(.caption)
            .foregroundColor(.pink)
        }
        .padding()
        .background(Color(.systemBackground))
        .widgetURL(URL(string: "couplelocation://home"))
    }
}

// MARK: - Widget 定义
struct CoupleLocationWidget: Widget {
    let kind: String = "CoupleLocationWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: PartnerTimelineProvider()) { entry in
            CoupleLocationWidgetEntryView(entry: entry)
        }
        .configurationDisplayName("TA 的位置")
        .description("不用打开 APP，随时看到伴侣的位置和停留时间")
        .supportedFamilies([
            .systemSmall, .systemMedium,
            .accessoryInline, .accessoryRectangular, .accessoryCircular,
        ])
    }
}

// MARK: - WidgetBundle（作为 Widget Extension 的入口）
@main
struct CoupleWidgets: WidgetBundle {
    var body: some Widget {
        CoupleLocationWidget()
    }
}
