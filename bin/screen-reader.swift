// Local screen reader: lists on-screen windows and captures one to a PNG, through ScreenCaptureKit.
// screen-reader status | allow | windows [--app <name>] | capture <windowId|app|--display> <out.png>
// Prints JSON. Only `allow` asks for screen recording; everything else fails with a clear error instead of prompting.
// Every verb but status needs a one-use token the room server minted for this launch (env SCREEN_READER_TOKEN); the helper
// spends it at the server on 127.0.0.1:<RoomPort from its own signed Info.plist>, so a process that opens the app by name gets nothing.
import AppKit
import CoreGraphics
import Foundation
import ScreenCaptureKit

func out(_ v: Any) {
  let d = try! JSONSerialization.data(withJSONObject: v, options: [.prettyPrinted, .sortedKeys])
  FileHandle.standardOutput.write(d); print()
}
func fail(_ msg: String, _ code: Int32 = 1) -> Never {
  FileHandle.standardError.write(try! JSONSerialization.data(withJSONObject: ["error": msg]) + Data("\n".utf8))
  exit(code)
}
func requireAccess() {
  if !CGPreflightScreenCaptureAccess() { fail("No screen recording access yet. Run `agents.mjs screen allow` once and allow ScreenReader in System Settings, Privacy & Security, Screen & System Audio Recording.", 2) }
}

// A locked Mac draws no app windows (black display, failed window captures), so say that instead of a blank picture.
func requireUnlocked() {
  if let d = CGSessionCopyCurrentDictionary() as? [String: Any], (d["CGSSessionScreenIsLocked"] as? Bool) == true || (d["CGSSessionScreenIsLocked"] as? Int) == 1 {
    fail("The Mac is locked, so its windows can't be captured. Pages and builds still work; Mac windows need it unlocked.", 3)
  }
}

func requireRoom() {
  let token = ProcessInfo.processInfo.environment["SCREEN_READER_TOKEN"] ?? ""
  let port = Bundle.main.object(forInfoDictionaryKey: "RoomPort") as? String ?? "4317"
  let refuse = "Only the room server starts the screen reader: use `agents.mjs screen`."
  guard token.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil, let url = URL(string: "http://127.0.0.1:\(port)/api/screen/token") else { fail(refuse, 4) }
  var req = URLRequest(url: url, timeoutInterval: 10)
  req.httpMethod = "POST"; req.setValue("application/json", forHTTPHeaderField: "content-type")
  req.httpBody = try! JSONSerialization.data(withJSONObject: ["token": token])
  let done = DispatchSemaphore(value: 0); var ok = false
  URLSession.shared.dataTask(with: req) { data, res, _ in
    if (res as? HTTPURLResponse)?.statusCode == 200, let d = data, let v = try? JSONSerialization.jsonObject(with: d) as? [String: Any], v["ok"] as? Bool == true { ok = true }
    done.signal()
  }.resume()
  done.wait()
  if !ok { fail(refuse, 4) }
}

// Normal app windows only: layer 0, on screen, with a size worth looking at.
func windows(_ app: String?) async throws -> [SCWindow] {
  let c = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
  return c.windows.filter { w in
    guard w.windowLayer == 0, w.frame.width >= 40, w.frame.height >= 40, let a = w.owningApplication else { return false }
    if a.bundleIdentifier == Bundle.main.bundleIdentifier { return false }
    guard let app else { return true }
    return a.applicationName.localizedCaseInsensitiveContains(app) || a.bundleIdentifier.caseInsensitiveCompare(app) == .orderedSame
  }
}
func describe(_ w: SCWindow) -> [String: Any] {
  ["id": Int(w.windowID), "app": w.owningApplication?.applicationName ?? "", "bundle": w.owningApplication?.bundleIdentifier ?? "",
   "title": w.title ?? "", "width": Int(w.frame.width), "height": Int(w.frame.height), "active": w.isActive]
}

func save(_ img: CGImage, _ path: String) {
  guard let png = NSBitmapImageRep(cgImage: img).representation(using: .png, properties: [:]) else { fail("Could not encode the capture") }
  do { try png.write(to: URL(fileURLWithPath: path)) } catch { fail("Could not write \(path): \(error.localizedDescription)") }
}
// The whole main display: only when named (`--display`), never as a fallback for a missing window.
func captureDisplay(_ path: String) async throws {
  let c = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
  guard let d = c.displays.first(where: { $0.displayID == CGMainDisplayID() }) ?? c.displays.first else { fail("No display to capture") }
  let f = SCContentFilter(display: d, excludingWindows: [])
  let cfg = SCStreamConfiguration(), scale = f.pointPixelScale
  cfg.width = Int(f.contentRect.width * CGFloat(scale)); cfg.height = Int(f.contentRect.height * CGFloat(scale)); cfg.showsCursor = false
  let img = try await SCScreenshotManager.captureImage(contentFilter: f, configuration: cfg)
  save(img, path)
  out(["id": Int(d.displayID), "app": "Display", "bundle": "", "title": "whole display", "path": path, "width": img.width, "height": img.height, "active": true])
}

func capture(_ target: String, _ path: String) async throws {
  if target == "--display" { return try await captureDisplay(path) }
  let ws = try await windows(nil)
  let w: SCWindow
  if let id = UInt32(target) {
    guard let m = ws.first(where: { $0.windowID == id }) else { fail("No on-screen window \(id). `agents.mjs screen windows` lists them.") }
    w = m
  } else {
    let m = try await windows(target)
    guard let first = m.first(where: { $0.isActive }) ?? m.first else { fail("No on-screen window for \(target). `agents.mjs screen windows` lists them.") }
    w = first
  }
  let f = SCContentFilter(desktopIndependentWindow: w)
  let cfg = SCStreamConfiguration()
  let scale = f.pointPixelScale
  cfg.width = Int(f.contentRect.width * CGFloat(scale)); cfg.height = Int(f.contentRect.height * CGFloat(scale))
  cfg.showsCursor = false
  let img = try await SCScreenshotManager.captureImage(contentFilter: f, configuration: cfg)
  save(img, path)
  var d = describe(w); d["path"] = path; d["width"] = img.width; d["height"] = img.height
  out(d)
}

let args = Array(CommandLine.arguments.dropFirst())
func opt(_ k: String) -> String? { args.firstIndex(of: k).flatMap { $0 + 1 < args.count ? args[$0 + 1] : nil } }

Task {
  do {
    if args.first != "status" { requireRoom() }
    switch args.first {
    case "status": out(["status": CGPreflightScreenCaptureAccess() ? "allowed" : "not allowed"])
    case "allow":
      if !CGPreflightScreenCaptureAccess() {
        _ = CGRequestScreenCaptureAccess()
        // Open the pane itself, so the owner only switches ScreenReader on.
        if !CGPreflightScreenCaptureAccess(), let u = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture") { NSWorkspace.shared.open(u) }
      }
      out(["status": CGPreflightScreenCaptureAccess() ? "allowed" : "asked: allow ScreenReader in System Settings, Privacy & Security, Screen & System Audio Recording"])
    case "windows": requireAccess(); out(try await windows(opt("--app")).map(describe))
    case "capture":
      requireAccess(); requireUnlocked()
      guard args.count >= 3 else { fail("capture <windowId|app|--display> <out.png>") }
      try await capture(args[1], args[2])
    default: fail("screen-reader status | allow | windows [--app <name>] | capture <windowId|app|--display> <out.png>")
    }
    exit(0)
  } catch { fail("\(error.localizedDescription)") }
}
RunLoop.main.run()
