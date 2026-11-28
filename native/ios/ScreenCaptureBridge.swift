import Foundation
import ReplayKit
import CoreImage
import UIKit

/// 供 React Native 调用的截屏桥接（iOS 侧只能截「本 App 界面」，系统限制）。
/// 用 ReplayKit 的 RPScreenRecorder.startCapture 拿到本 App 的屏幕帧，
/// 转成 JPEG 的 base64 回传 JS。授权一次后在会话内保持 capture，不重复弹窗。
@objc(ScreenCaptureBridge)
class ScreenCaptureBridge: NSObject {

  static let shared = ScreenCaptureBridge()

  private var isCapturing = false
  private var pendingResolve: RCTPromiseResolveBlock?
  private var pendingReject: RCTPromiseRejectBlock?
  private var lastFrameData: Data?
  private var targetMaxWidth: Int = 720
  private var targetQuality: CGFloat = 0.7

  /// 系统是否支持截屏（ReplayKit 可用）
  @objc func isAvailable(_ resolve: @escaping RCTPromiseResolveBlock,
                         rejecter reject: @escaping RCTPromiseRejectBlock) {
    resolve(RPScreenRecorder.shared().isAvailable)
  }

  /// 是否已建立截屏会话（等价于「已授权」）
  @objc func hasPermission(_ resolve: @escaping RCTPromiseResolveBlock,
                           rejecter reject: @escaping RCTPromiseRejectBlock) {
    resolve(isCapturing)
  }

  /// 启动截屏会话（首次会弹系统授权）。授权一次后保持会话，capture 直接取帧。
  @objc func requestPermission(_ resolve: @escaping RCTPromiseResolveBlock,
                               rejecter reject: @escaping RCTPromiseRejectBlock) {
    if isCapturing {
      resolve(true)
      return
    }
    guard RPScreenRecorder.shared().isAvailable else {
      resolve(false)
      return
    }
    if #available(iOS 10.0, *) {
      RPScreenRecorder.shared().startCapture { [weak self] sampleBuffer, type, error in
        guard let self = self else { return }
        if let error = error {
          NSLog("[同行] ReplayKit startCapture 错误: \(error.localizedDescription)")
          DispatchQueue.main.async { reject("ERROR", error.localizedDescription, error) }
          return
        }
        self.isCapturing = true
        self.handleFrame(sampleBuffer, type: type)
      } completionHandler: { error in
        DispatchQueue.main.async {
          if let error = error {
            reject("DENIED", error.localizedDescription, error)
          } else {
            resolve(true)
          }
        }
      }
    } else {
      resolve(false)
    }
  }

  /// 截取当前一帧，返回 JPEG base64。若会话未启动会先尝试启动。
  @objc func capture(_ maxWidth: Int,
                     quality: Int,
                     resolver resolve: @escaping RCTPromiseResolveBlock,
                     rejecter reject: @escaping RCTPromiseRejectBlock) {
    self.targetMaxWidth = maxWidth > 0 ? maxWidth : 720
    self.targetQuality = quality > 0 ? CGFloat(quality) / 100.0 : 0.7
    guard isCapturing else {
      // 未启动会话：先启动，把本次 capture 挂到 pending，等首帧到达时返回
      pendingResolve = resolve
      pendingReject = reject
      if #available(iOS 10.0, *) {
        RPScreenRecorder.shared().startCapture { [weak self] sampleBuffer, type, error in
          guard let self = self else { return }
          if let error = error {
            DispatchQueue.main.async {
              self.pendingReject?("ERROR", error.localizedDescription, error)
              self.pendingResolve = nil; self.pendingReject = nil
            }
            return
          }
          self.isCapturing = true
          self.handleFrame(sampleBuffer, type: type)
        } completionHandler: { error in
          if let error = error {
            DispatchQueue.main.async {
              self.pendingReject?("DENIED", error.localizedDescription, error)
              self.pendingResolve = nil; self.pendingReject = nil
            }
          }
        }
      } else {
        reject("UNSUPPORTED", "系统版本过低", nil)
      }
      return
    }

    // 会话已建立：取最近缓存的帧返回（startCapture 持续送帧，lastFrameData 始终较新）
    if let data = lastFrameData {
      let b64 = data.base64EncodedString()
      resolve(b64)
    } else {
      // 首帧还没到，挂起等下一帧
      pendingResolve = resolve
      pendingReject = reject
      DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in
        guard let self = self, self.pendingResolve != nil else { return }
        self.pendingReject?("TIMEOUT", "未捕获到画面，请重试", nil)
        self.pendingResolve = nil; self.pendingReject = nil
      }
    }
  }

  /// 停止截屏会话（设置里「重新授权」时用）
  @objc func release() {
    if #available(iOS 10.0, *) {
      RPScreenRecorder.shared().stopCapture { _ in }
    }
    isCapturing = false
    lastFrameData = nil
  }

  /// 把 CMSampleBuffer 转为 JPEG Data，并按 maxWidth 等比缩放
  private func handleFrame(_ sampleBuffer: CMSampleBuffer, type: RPVideoSampleBufferType) {
    guard type == .video else { return }
    guard let pixelBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }

    let ciImage = CIImage(cvPixelBuffer: pixelBuffer)
    let context = CIContext(options: nil)
    guard let cgImage = context.createCGImage(ciImage, from: ciImage.extent) else { return }

    let srcW = CGFloat(cgImage.width)
    let srcH = CGFloat(cgImage.height)
    var scale: CGFloat = 1.0
    let maxW = CGFloat(self.targetMaxWidth)
    if maxW > 0 && srcW > maxW { scale = maxW / srcW }
    let dstW = Int(srcW * scale)
    let dstH = Int(srcH * scale)

    let colorSpace = CGColorSpaceCreateDeviceRGB()
    guard let bmpCtx = CGContext(data: nil, width: dstW, height: dstH,
                                 bitsPerComponent: 8, bytesPerRow: 0,
                                 space: colorSpace,
                                 bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return }
    bmpCtx.draw(cgImage, in: CGRect(x: 0, y: 0, width: dstW, height: dstH))
    guard let resized = bmpCtx.makeImage() else { return }

    let uiImage = UIImage(cgImage: resized)
    guard let jpeg = uiImage.jpegData(compressionQuality: self.targetQuality) else { return }

    lastFrameData = jpeg

    if let resolve = pendingResolve {
      DispatchQueue.main.async {
        resolve(jpeg.base64EncodedString())
        self.pendingResolve = nil
        self.pendingReject = nil
      }
    }
  }

}
