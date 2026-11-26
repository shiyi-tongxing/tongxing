//
//  WidgetBridgeModule.swift
//  供 JS 层 WidgetBridge 调用：写入共享存储 + 刷新小组件
//  放在 Xcode 主 App Target 下（不是 Widget Extension）
//

import Foundation
import WidgetKit

@objc(WidgetBridge)
class WidgetBridge: NSObject {

    @objc static func requiresMainQueueSetup() -> Bool { return false }

    private let suiteName = "group.com.yourname.couplelocation"
    private let snapshotKey = "partner_snapshot"
    private let settingsKey = "display_settings"

    private var defaults: UserDefaults? {
        UserDefaults(suiteName: suiteName)
    }

    @objc func writeSnapshot(_ json: String,
                             resolver resolve: RCTPromiseResolveBlock,
                             rejecter reject: RCTPromiseRejectBlock) {
        guard let data = json.data(using: .utf8) else {
            reject("E001", "invalid json", nil)
            return
        }
        defaults?.set(data, forKey: snapshotKey)
        resolve(nil)
    }

    @objc func readSnapshot(_ resolve: RCTPromiseResolveBlock,
                            rejecter reject: RCTPromiseRejectBlock) {
        guard let data = defaults?.data(forKey: snapshotKey) else {
            resolve(nil)
            return
        }
        resolve(String(data: data, encoding: .utf8))
    }

    @objc func clearSnapshot(_ key: String,
                             resolver resolve: RCTPromiseResolveBlock,
                             rejecter reject: RCTPromiseRejectBlock) {
        defaults?.removeObject(forKey: key.isEmpty ? snapshotKey : key)
        refreshWidgets({ _ in }, rejecter: { _, _, _ in })
        resolve(nil)
    }

    @objc func refreshWidgets(_ resolve: RCTPromiseResolveBlock,
                              rejecter reject: RCTPromiseRejectBlock) {
        if #available(iOS 14.0, *) {
            WidgetCenter.shared.reloadAllTimelines()
        }
        resolve(nil)
    }

    // iOS 不允许真正常驻通知，这里仅同步开关状态；通知由 JS 层 expo-notifications 处理
    @objc func updateNotification(_ json: String,
                                  resolver resolve: RCTPromiseResolveBlock,
                                  rejecter reject: RCTPromiseRejectBlock) {
        resolve(nil)
    }

    @objc func clearNotification(_ resolve: RCTPromiseResolveBlock,
                                 rejecter reject: RCTPromiseRejectBlock) {
        resolve(nil)
    }
}
