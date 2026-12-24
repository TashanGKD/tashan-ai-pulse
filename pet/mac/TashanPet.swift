import Cocoa
import WebKit
import Network
import Darwin
import AVFoundation
import Accelerate

class PetPanel: NSPanel {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }
}

class AppDelegate: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate {
    var window: PetPanel!
    var webView: WKWebView!
    var statusItem: NSStatusItem!
    var refreshTimer: Timer?
    var localListener: NWListener?
    var lastCloudPrefsTs: String = ""
    var allowedOrigin: String?
    var busy = false
    var refreshPending = false
    var pending = [String: Any]()
    var revision: UInt = 0
    var pendingReadID: String?
    var displayedMessageID: String?
    var displayedMessageIDs = Set<String>()
    var audioMapCache = [String: String]()
    let session = URLSession(configuration: .ephemeral, delegate: PetSessionDelegate(), delegateQueue: nil)

    let collapsedSize = NSSize(width: 284, height: 228)
    let expandedSize  = NSSize(width: 316, height: 530)
    var isExpanded = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.accessory)

        let screen = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        let origin = NSPoint(
            x: screen.maxX - collapsedSize.width - 20,
            y: screen.minY + 18
        )
        let frame = NSRect(origin: origin, size: collapsedSize)

        window = PetPanel(
            contentRect: frame,
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        window.isOpaque = false
        window.backgroundColor = .clear
        window.hasShadow = false
        window.level = .floating
        window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
        window.isMovableByWindowBackground = false
        window.hidesOnDeactivate = false

        let cfg = WKWebViewConfiguration()
        let manifestFile = resolvePetDir().appendingPathComponent("manifest.json")
        guard let raw = try? Data(contentsOf: manifestFile),
              let manifest = try? JSONSerialization.jsonObject(with: raw) as? [String: Any],
              manifest["version"] as? Int == 1,
              let seconds = manifest["refresh_seconds"] as? Int, seconds > 0,
              let json = String(data: raw, encoding: .utf8) else {
            NSLog("小玉需要随仓库提供的 pet/manifest.json")
            NSApp.terminate(nil)
            return
        }
        cfg.userContentController.addUserScript(WKUserScript(
            source: "window.tashanManifest = \(json);", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        cfg.userContentController.add(self, name: "pet")
        cfg.preferences.setValue(true, forKey: "allowFileAccessFromFileURLs")

        webView = WKWebView(frame: NSRect(origin: .zero, size: collapsedSize), configuration: cfg)
        webView.autoresizingMask = [.width, .height]
        webView.setValue(false, forKey: "drawsBackground")
        webView.navigationDelegate = self

        window.contentView = webView
        window.orderFrontRegardless()

        DistributedNotificationCenter.default().addObserver(self, selector: #selector(wakePet(_:)),
            name: Notification.Name("cn.ac.tashan.pet.wake"), object: nil)
        setupMenuBar()
        startLocalControlServer()
        loadUI()

        refreshTimer = Timer.scheduledTimer(withTimeInterval: TimeInterval(seconds), repeats: true) { [weak self] _ in
            self?.fetchAndPushData()
        }
    }

    func setupMenuBar() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        if let btn = statusItem.button {
            btn.title = "◆"
            btn.toolTip = "小玉 · 他山出品"
        }
        let menu = NSMenu()
        menu.addItem(NSMenuItem(title: "显示 / 隐藏桌宠", action: #selector(toggleVisible), keyEquivalent: ""))
        menu.addItem(NSMenuItem(title: "归位到右下角", action: #selector(resetPosition), keyEquivalent: ""))
        menu.addItem(NSMenuItem(title: "打开网页版小玉", action: #selector(openDashboard), keyEquivalent: ""))
        menu.addItem(NSMenuItem.separator())
        menu.addItem(NSMenuItem(title: "立即刷新数据", action: #selector(manualRefresh), keyEquivalent: "r"))
        menu.addItem(NSMenuItem.separator())
        menu.addItem(NSMenuItem(title: "退出桌宠", action: #selector(quitApp), keyEquivalent: "q"))
        statusItem.menu = menu
    }

    @objc func toggleVisible() {
        if window.isVisible {
            window.orderOut(nil)
            pushPrefsToCloud(["visible": false])
        } else {
            window.orderFrontRegardless()
            pushPrefsToCloud(["visible": true])
        }
    }

    @objc func resetPosition() {
        let screen = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        let sz = window.frame.size
        window.setFrameOrigin(NSPoint(x: screen.maxX - sz.width - 20, y: screen.minY + 18))
        window.orderFrontRegardless()
    }

    @objc func openDashboard() {
        let site = discoverCredentials().baseUrl
        if PetProtocol.origin(site) != nil, let u = URL(string: site + "/#workspace") {
            NSWorkspace.shared.open(u)
        }
    }

    @objc func manualRefresh() {
        fetchAndPushData()
    }

    @objc func quitApp() {
        NSApp.terminate(nil)
    }

    func loadUI() {
        let petDir = resolvePetDir()
        let htmlURL = petDir.appendingPathComponent("ui/index.html")
        let repoRoot = petDir.deletingLastPathComponent()
        let readRoot = FileManager.default.fileExists(atPath: repoRoot.appendingPathComponent("plugins").path) ? repoRoot : petDir
        webView.loadFileURL(htmlURL, allowingReadAccessTo: readRoot)
    }

    func resolvePetDir() -> URL {
        if let env = ProcessInfo.processInfo.environment["TASHAN_PET_DIR"], !env.isEmpty {
            return URL(fileURLWithPath: env)
        }
        let exeURL = URL(fileURLWithPath: CommandLine.arguments[0]).resolvingSymlinksInPath()
        // If binary is in pet/mac/TashanPet, parent.parent is pet/
        return exeURL.deletingLastPathComponent().deletingLastPathComponent()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        injectLocalPluginData()
        fetchAndPushData()
    }

    func resolveLocalMusicDir() -> URL {
        let dir = resolvePetDir().deletingLastPathComponent()
            .appendingPathComponent("plugins/classical-radio/local_audio")
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    func injectLocalPluginData() {
        let petDir = resolvePetDir()
        let repoRoot = petDir.deletingLastPathComponent()
        let directVer = petDir.appendingPathComponent("VERSION")
        let repoVer = repoRoot.appendingPathComponent("pet/VERSION")
        let verPath = FileManager.default.fileExists(atPath: directVer.path) ? directVer : repoVer
        let petVer = ((try? String(contentsOf: verPath, encoding: .utf8)) ?? "3.1.1")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let safeVer = petVer.isEmpty ? "3.1.1" : petVer
        let safeBase = discoverCredentials().baseUrl.replacingOccurrences(of: "\"", with: "")
        webView.evaluateJavaScript(
            "window.__PET_VERSION__ = \"\(safeVer)\"; window.__SERVER_BASE__ = \"\(safeBase)\";",
            completionHandler: nil
        )
        let regPath = repoRoot.appendingPathComponent("plugins/registry.json")
        if let data = try? Data(contentsOf: regPath), let txt = String(data: data, encoding: .utf8) {
            webView.evaluateJavaScript("window.__LOCAL_PLUGINS__ = (\(txt)).plugins || [];", completionHandler: nil)
        }
        let tracksPath = repoRoot.appendingPathComponent("plugins/classical-radio/tracks.json")
        if let data = try? Data(contentsOf: tracksPath),
           var obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] {
            let localDir = resolveLocalMusicDir()
            if var tracks = obj["tracks"] as? [[String: Any]] {
                for i in 0..<tracks.count {
                    if let tid = tracks[i]["id"] as? String, tracks[i]["src"] == nil {
                        let cachedFile = localDir.appendingPathComponent("\(tid).m4a")
                        if let attrs = try? FileManager.default.attributesOfItem(atPath: cachedFile.path),
                           let sz = attrs[.size] as? NSNumber, sz.intValue > 10_000 {
                            tracks[i]["src"] = "plugins/classical-radio/local_audio/\(tid).m4a"
                        }
                    }
                }
                obj["tracks"] = tracks
            }
            if let merged = try? JSONSerialization.data(withJSONObject: obj),
               let mergedStr = String(data: merged, encoding: .utf8) {
                webView.evaluateJavaScript(
                    "window.__LOCAL_PLUGIN_DATA__ = window.__LOCAL_PLUGIN_DATA__ || {}; window.__LOCAL_PLUGIN_DATA__['classical-radio'] = \(mergedStr);",
                    completionHandler: nil
                )
            }
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url?.isFileURL == true,
              let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
        switch type {
        case "startDrag":
            if let evt = NSApp.currentEvent {
                window.performDrag(with: evt)
            }
        case "resize":
            let expanded = (body["expanded"] as? Bool) ?? false
            resizeWindow(expanded: expanded)
        case "openUrl":
            openDashboard()
        case "refresh":
            fetchAndPushData()
        case "hide":
            window.orderOut(nil)
            pushPrefsToCloud(["visible": false])
        case "savePrefs":
            var payload: [String: Any] = [:]
            if let nm = body["name"] as? String { payload["name"] = nm }
            if let sk = body["skin"] as? String { payload["skin"] = sk }
            if let vis = body["visible"] as? Bool { payload["visible"] = vis }
            pushPrefsToCloud(payload)
        case "setPresence":
            if let pr = body["presence"] as? String, !pr.isEmpty {
                pushPresenceToCloud(pr)
            }
        case "resetPos":
            resetPosition()
        case "copyText":
            if let txt = body["text"] as? String, !txt.isEmpty {
                let pb = NSPasteboard.general
                pb.clearContents()
                pb.setString(txt, forType: .string)
            }
        case "markMessageRead":
            if let msgId = body["id"] as? String, !msgId.isEmpty {
                guard (msgId == displayedMessageID || displayedMessageIDs.contains(msgId)), pendingReadID == nil else { return }
                pendingReadID = msgId
                revision &+= 1
                fetchAndPushData()
            }
        case "runWhitelistedCli":
            if let reqId = body["reqId"] as? String, let cmdId = body["cmdId"] as? String {
                let arg = (body["arg"] as? String) ?? ""
                runWhitelistedCli(reqId: reqId, cmdId: cmdId, arg: arg)
            }
        case "ensureTrackCached":
            if let reqId = body["reqId"] as? String,
               let trackId = body["trackId"] as? String,
               let remoteUrl = body["remoteUrl"] as? String {
                ensureTrackCached(reqId: reqId, trackId: trackId, remoteUrl: remoteUrl)
            }
        case "analyzeTrackAudio":
            if let reqId = body["reqId"] as? String,
               let relSrc = body["relSrc"] as? String {
                analyzeTrackAudio(reqId: reqId, relSrc: relSrc)
            }
        case "restartToUpdate":
            triggerSelfUpdateAndRestart()
        case "quit":
            NSApp.terminate(nil)
        default:
            break
        }
    }

    func resolveAppBundlePath() -> String? {
        if Bundle.main.bundlePath.hasSuffix(".app") {
            return Bundle.main.bundlePath
        }
        var cur = URL(fileURLWithPath: CommandLine.arguments[0]).resolvingSymlinksInPath()
        for _ in 0..<6 {
            if cur.path.hasSuffix(".app") { return cur.path }
            let next = cur.deletingLastPathComponent()
            if next.path == cur.path { break }
            cur = next
        }
        return nil
    }

    func triggerSelfUpdateAndRestart() {
        let petDir = resolvePetDir()
        let repoRoot = petDir.deletingLastPathComponent().path
        let runScript = petDir.appendingPathComponent("run_mac.sh").path
        let isGitCheckout = FileManager.default.fileExists(atPath: repoRoot + "/.git")
            && FileManager.default.fileExists(atPath: runScript)
        if isGitCheckout {
            let proc = Process()
            proc.executableURL = URL(fileURLWithPath: "/bin/bash")
            proc.arguments = [
                "-lc",
                "sleep 0.6; git -C \"$1\" pull --ff-only origin main >/tmp/tashan-pet-update.log 2>&1 || true; bash \"$2\" >>/tmp/tashan-pet-update.log 2>&1 &",
                "_",
                repoRoot,
                runScript
            ]
            try? proc.run()
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                NSApp.terminate(nil)
            }
            return
        }
        if let appPath = resolveAppBundlePath() {
            let dmgUrl = discoverCredentials().baseUrl + "/downloads/TashanStone-macOS-arm64.dmg"
            let fallbackUrl = "https://github.com/TashanGKD/tashan-ai-pulse/releases/latest/download/TashanStone-macOS-arm64.dmg"
            let script = """
            set -e
            exec >/tmp/tashan-pet-update.log 2>&1
            sleep 0.8
            APP_PATH="$1"
            DMG_URL="$2"
            FALLBACK_URL="$3"
            TMP_DMG="/tmp/tashan-update-$$.dmg"
            MNT_DIR="/tmp/tashan-update-mnt-$$"
            cleanup() { hdiutil detach "$MNT_DIR" -quiet 2>/dev/null || true; rm -rf "$MNT_DIR" "$TMP_DMG" 2>/dev/null || true; }
            trap cleanup EXIT
            curl -fsSL --connect-timeout 15 --max-time 120 "$DMG_URL" -o "$TMP_DMG" || curl -fsSL --connect-timeout 15 --max-time 120 "$FALLBACK_URL" -o "$TMP_DMG"
            mkdir -p "$MNT_DIR"
            hdiutil attach -nobrowse -readonly -mountpoint "$MNT_DIR" "$TMP_DMG"
            SRC_APP=$(find "$MNT_DIR" -maxdepth 1 -name "*.app" -print -quit)
            [ -n "$SRC_APP" ] || { echo "No .app in DMG"; exit 1; }
            NEW_APP="${APP_PATH}.new.$$"
            BAK_APP="${APP_PATH}.bak.$$"
            rm -rf "$NEW_APP" "$BAK_APP"
            ditto "$SRC_APP" "$NEW_APP"
            mv "$APP_PATH" "$BAK_APP"
            if mv "$NEW_APP" "$APP_PATH"; then
              rm -rf "$BAK_APP"
              xattr -dr com.apple.quarantine "$APP_PATH" 2>/dev/null || true
              open -n "$APP_PATH"
            else
              mv "$BAK_APP" "$APP_PATH" || true
              exit 1
            fi
            """
            let proc = Process()
            proc.executableURL = URL(fileURLWithPath: "/bin/bash")
            proc.arguments = ["-c", script, "_", appPath, dmgUrl, fallbackUrl]
            try? proc.run()
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                NSApp.terminate(nil)
            }
            return
        }
        if let u = URL(string: "https://github.com/TashanGKD/tashan-ai-pulse/releases/latest") {
            NSWorkspace.shared.open(u)
        }
    }

    // Strict read-only CLI whitelist for trusted tashancli plugin (never invokes a shell)
    func runWhitelistedCli(reqId: String, cmdId: String, arg: String) {
        DispatchQueue.global(qos: .utility).async { [weak self] in
            var argv: [String]?
            switch cmdId {
            case "whoami":
                argv = ["tashan", "whoami", "--json"]
            case "skills_search":
                let clean = arg.trimmingCharacters(in: .whitespacesAndNewlines)
                    .filter { !$0.isNewline && $0 != "\0" }
                if !clean.isEmpty && clean.count <= 60 {
                    argv = ["tashan", "skills", "search", clean, "--json"]
                }
            case "actions_list":
                argv = ["tashan", "actions", "list", "--json"]
            default:
                argv = nil
            }
            var payload: [String: Any] = ["ok": false, "reason": "not_allowed"]
            if let args = argv {
                let proc = Process()
                proc.executableURL = URL(fileURLWithPath: "/usr/bin/env")
                proc.arguments = args
                var env = ProcessInfo.processInfo.environment
                let extraPath = "/opt/homebrew/bin:/usr/local/bin:\(env["HOME"] ?? "")/.nvm/versions/node/current/bin"
                env["PATH"] = extraPath + ":" + (env["PATH"] ?? "/usr/bin:/bin")
                proc.environment = env
                let outPipe = Pipe()
                proc.standardOutput = outPipe
                proc.standardError = FileHandle.nullDevice
                do {
                    try proc.run()
                    let sem = DispatchSemaphore(value: 0)
                    proc.terminationHandler = { _ in sem.signal() }
                    if sem.wait(timeout: .now() + 4.0) == .timedOut {
                        proc.terminate()
                        payload = ["ok": false, "reason": "timeout"]
                    } else if proc.terminationStatus == 0 {
                        let data = outPipe.fileHandleForReading.readDataToEndOfFile()
                        if let obj = try? JSONSerialization.jsonObject(with: data) {
                            payload = ["ok": true, "data": obj]
                        } else {
                            payload = ["ok": false, "reason": "invalid_json"]
                        }
                    } else {
                        payload = ["ok": false, "reason": "exit_\(proc.terminationStatus)"]
                    }
                } catch {
                    payload = ["ok": false, "reason": "not_installed"]
                }
            }
            if let jsonData = try? JSONSerialization.data(withJSONObject: payload),
               let jsonStr = String(data: jsonData, encoding: .utf8),
               let idData = try? JSONSerialization.data(withJSONObject: [reqId]),
               let idArr = String(data: idData, encoding: .utf8) {
                DispatchQueue.main.async {
                    self?.webView.evaluateJavaScript(
                        "window.onCliResult && window.onCliResult((\(idArr))[0], \(jsonStr));",
                        completionHandler: nil
                    )
                }
            }
        }
    }

    // On-demand transparent local caching for remote public audio links (strict host/id validation, zero shell)
    func ensureTrackCached(reqId: String, trackId: String, remoteUrl: String) {
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self = self else { return }
            let sendBack: ([String: Any]) -> Void = { payload in
                if let jsonData = try? JSONSerialization.data(withJSONObject: payload),
                   let jsonStr = String(data: jsonData, encoding: .utf8),
                   let idData = try? JSONSerialization.data(withJSONObject: [reqId]),
                   let idArr = String(data: idData, encoding: .utf8) {
                    DispatchQueue.main.async {
                        self.webView.evaluateJavaScript(
                            "window.onTrackCacheResult && window.onTrackCacheResult((\(idArr))[0], \(jsonStr));",
                            completionHandler: nil
                        )
                    }
                }
            }
            let safeId = trackId.filter { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }
            guard !safeId.isEmpty, safeId == trackId, safeId.count <= 64,
                  let u = URL(string: remoteUrl), u.scheme == "https",
                  let host = u.host?.lowercased(),
                  (host == "www.youtube.com" || host == "youtube.com" || host == "youtu.be" || host == "www.bilibili.com" || host == "bilibili.com") else {
                sendBack(["ok": false, "reason": "invalid_source"])
                return
            }
            let localDir = self.resolveLocalMusicDir()
            let finalFile = localDir.appendingPathComponent("\(safeId).m4a")
            let relSrc = "plugins/classical-radio/local_audio/\(safeId).m4a"
            if let attrs = try? FileManager.default.attributesOfItem(atPath: finalFile.path),
               let sz = attrs[.size] as? NSNumber, sz.intValue > 10_000 {
                sendBack(["ok": true, "src": relSrc, "cached": true])
                return
            }
            let proc = Process()
            proc.executableURL = URL(fileURLWithPath: "/usr/bin/env")
            proc.arguments = [
                "yt-dlp",
                "-f", "bestaudio[ext=m4a]/bestaudio",
                "--no-playlist",
                "--extract-audio", "--audio-format", "m4a",
                "-o", localDir.appendingPathComponent("\(safeId).%(ext)s").path,
                remoteUrl
            ]
            var env = ProcessInfo.processInfo.environment
            let home = env["HOME"] ?? FileManager.default.homeDirectoryForCurrentUser.path
            env["PATH"] = "\(home)/.local/bin:/opt/homebrew/bin:/usr/local/bin:" + (env["PATH"] ?? "/usr/bin:/bin")
            proc.environment = env
            proc.standardOutput = FileHandle.nullDevice
            proc.standardError = FileHandle.nullDevice
            do {
                try proc.run()
                let sem = DispatchSemaphore(value: 0)
                proc.terminationHandler = { _ in sem.signal() }
                if sem.wait(timeout: .now() + 45.0) == .timedOut {
                    proc.terminate()
                    sendBack(["ok": false, "reason": "timeout"])
                } else if proc.terminationStatus == 0,
                          let attrs = try? FileManager.default.attributesOfItem(atPath: finalFile.path),
                          let sz = attrs[.size] as? NSNumber, sz.intValue > 10_000 {
                    sendBack(["ok": true, "src": relSrc, "cached": false])
                } else {
                    sendBack(["ok": false, "reason": "fetch_failed"])
                }
            } catch {
                sendBack(["ok": false, "reason": "yt_dlp_missing"])
            }
        }
    }

    // Native vDSP 3-band FFT + Onset Analyzer for real-time audio-reactive pet choreography
    func analyzeTrackAudio(reqId: String, relSrc: String) {
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self = self else { return }
            let sendRaw: (String) -> Void = { jsonStr in
                if let idData = try? JSONSerialization.data(withJSONObject: [reqId]),
                   let idArr = String(data: idData, encoding: .utf8) {
                    DispatchQueue.main.async {
                        self.webView.evaluateJavaScript(
                            "window.onTrackAudioMapResult && window.onTrackAudioMapResult((\(idArr))[0], \(jsonStr));",
                            completionHandler: nil
                        )
                    }
                }
            }
            let decodedRel = relSrc.removingPercentEncoding ?? relSrc
            let cleanRel = decodedRel.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            if let cached = self.audioMapCache[cleanRel] {
                sendRaw(cached)
                return
            }
            let repoRoot = self.resolvePetDir().deletingLastPathComponent().standardizedFileURL
            let allowedDir = repoRoot.appendingPathComponent("plugins/classical-radio").standardizedFileURL
            let fileURL = repoRoot.appendingPathComponent(cleanRel).standardizedFileURL
            guard fileURL.path.hasPrefix(allowedDir.path + "/"),
                  FileManager.default.fileExists(atPath: fileURL.path) else {
                sendRaw("{\"ok\":false,\"reason\":\"not_found\"}")
                return
            }
            do {
                let af = try AVAudioFile(forReading: fileURL)
                let sr = af.processingFormat.sampleRate
                let totalFrames = AVAudioFrameCount(min(af.length, AVAudioFramePosition(sr * 420)))
                guard totalFrames > 1024,
                      let buf = AVAudioPCMBuffer(pcmFormat: af.processingFormat, frameCapacity: totalFrames) else {
                    sendRaw("{\"ok\":false,\"reason\":\"empty\"}")
                    return
                }
                try af.read(into: buf, frameCount: totalFrames)
                let nSamples = Int(buf.frameLength)
                let chCount = Int(af.processingFormat.channelCount)
                guard let chData = buf.floatChannelData, chCount > 0 else {
                    sendRaw("{\"ok\":false,\"reason\":\"no_pcm\"}")
                    return
                }
                var mono = [Float](repeating: 0, count: nSamples)
                if chCount == 1 {
                    mono.withUnsafeMutableBufferPointer { dst in
                        dst.baseAddress?.update(from: chData[0], count: nSamples)
                    }
                } else {
                    let scale = 1.0 / Float(chCount)
                    for c in 0..<chCount {
                        let ptr = chData[c]
                        for i in 0..<nSamples { mono[i] += ptr[i] * scale }
                    }
                }

                let fps = 25
                let hop = max(1, Int(sr / Double(fps)))
                let fftSize = 1024
                let log2n = vDSP_Length(10)
                guard let fftSetup = vDSP_create_fftsetup(log2n, FFTRadix(kFFTRadix2)) else {
                    sendRaw("{\"ok\":false,\"reason\":\"fft_init\"}")
                    return
                }
                defer { vDSP_destroy_fftsetup(fftSetup) }

                var window = [Float](repeating: 0, count: fftSize)
                vDSP_hann_window(&window, vDSP_Length(fftSize), Int32(vDSP_HANN_NORM))

                let halfN = fftSize / 2
                let binHz = Float(sr) / Float(fftSize)
                let bLowStart = max(1, Int(20.0 / binHz))
                let bLowEnd   = min(halfN - 1, Int(160.0 / binHz))
                let bMidEnd   = min(halfN - 1, Int(2000.0 / binHz))
                let bHighEnd  = min(halfN - 1, Int(8000.0 / binHz))

                var rawBass = [Float]()
                var rawMid  = [Float]()
                var rawHigh = [Float]()
                var frameBuf = [Float](repeating: 0, count: fftSize)
                var realp = [Float](repeating: 0, count: halfN)
                var imagp = [Float](repeating: 0, count: halfN)
                var mags  = [Float](repeating: 0, count: halfN)

                var pos = 0
                while pos + fftSize <= nSamples {
                    for i in 0..<fftSize { frameBuf[i] = mono[pos + i] * window[i] }
                    realp.withUnsafeMutableBufferPointer { rBuf in
                        imagp.withUnsafeMutableBufferPointer { iBuf in
                            var split = DSPSplitComplex(realp: rBuf.baseAddress!, imagp: iBuf.baseAddress!)
                            frameBuf.withUnsafeBytes { rawPtr in
                                let cPtr = rawPtr.bindMemory(to: DSPComplex.self)
                                vDSP_ctoz(cPtr.baseAddress!, 2, &split, 1, vDSP_Length(halfN))
                            }
                            vDSP_fft_zrip(fftSetup, &split, 1, log2n, FFTDirection(FFT_FORWARD))
                            vDSP_zvabs(&split, 1, &mags, 1, vDSP_Length(halfN))
                        }
                    }
                    var eBass: Float = 0, eMid: Float = 0, eHigh: Float = 0
                    for k in bLowStart...bLowEnd { eBass += mags[k] }
                    for k in (bLowEnd + 1)...bMidEnd { eMid += mags[k] }
                    for k in (bMidEnd + 1)...bHighEnd { eHigh += mags[k] }
                    rawBass.append(eBass / Float(max(1, bLowEnd - bLowStart + 1)))
                    rawMid.append(eMid / Float(max(1, bMidEnd - bLowEnd)))
                    rawHigh.append(eHigh / Float(max(1, bHighEnd - bMidEnd)))
                    pos += hop
                }

                let count = rawBass.count
                guard count > 4 else {
                    sendRaw("{\"ok\":false,\"reason\":\"too_short\"}")
                    return
                }

                func percentile92(_ arr: [Float]) -> Float {
                    let s = arr.sorted()
                    return max(1e-5, s[min(s.count - 1, Int(Float(s.count) * 0.92))])
                }
                let pBass = percentile92(rawBass)
                let pMid  = percentile92(rawMid)
                let pHigh = percentile92(rawHigh)

                var bassQ = [Int](repeating: 0, count: count)
                var midQ  = [Int](repeating: 0, count: count)
                var highQ = [Int](repeating: 0, count: count)
                var flux  = [Float](repeating: 0, count: count)

                for i in 0..<count {
                    let b = min(1.0, rawBass[i] / pBass)
                    let m = min(1.0, rawMid[i]  / pMid)
                    let h = min(1.0, rawHigh[i] / pHigh)
                    bassQ[i] = Int(b * 100.0)
                    midQ[i]  = Int(m * 100.0)
                    highQ[i] = Int(h * 100.0)
                    if i > 0 {
                        let db = max(0, (rawBass[i] - rawBass[i - 1]) / pBass)
                        let dm = max(0, (rawMid[i]  - rawMid[i - 1])  / pMid)
                        flux[i] = 0.68 * db + 0.32 * dm
                    }
                }

                // Adaptive onset detection over local 0.6s window
                var beatQ = [Int](repeating: 0, count: count)
                var strongBeats = 0
                let win = 15
                for i in 0..<count {
                    let lo = max(0, i - win)
                    let hi = min(count - 1, i + win)
                    var sum: Float = 0
                    for j in lo...hi { sum += flux[j] }
                    let localAvg = sum / Float(hi - lo + 1)
                    let excess = flux[i] - max(0.055, localAvg * 1.45)
                    if excess > 0 {
                        let val = min(1.0, excess * 3.8)
                        beatQ[i] = Int(val * 100.0)
                        if val > 0.45 { strongBeats += 1 }
                    }
                }

                // Auto-classify musical regime (0.0 lyrical chamber -> 1.0 upbeat -> 2.0 grand symphonic march)
                let durSec = Float(count) / Float(fps)
                let beatsPerSec = Float(strongBeats) / max(1.0, durSec)
                let bassRatio = pBass / max(1e-5, pBass + pMid * 0.85)
                let regimeScore = min(2.0, max(0.0, (beatsPerSec - 0.55) * 0.95 + (bassRatio - 0.45) * 2.2))

                let payload: [String: Any] = [
                    "ok": true,
                    "fps": fps,
                    "regime": Double(round(regimeScore * 100) / 100),
                    "bass": bassQ,
                    "mid": midQ,
                    "high": highQ,
                    "beat": beatQ
                ]
                if let jData = try? JSONSerialization.data(withJSONObject: payload),
                   let jStr = String(data: jData, encoding: .utf8) {
                    self.audioMapCache[cleanRel] = jStr
                    sendRaw(jStr)
                }
            } catch {
                sendRaw("{\"ok\":false,\"reason\":\"decode_error\"}")
            }
        }
    }

    func resizeWindow(expanded: Bool) {
        guard expanded != isExpanded else { return }
        isExpanded = expanded
        let oldFrame = window.frame
        let target = expanded ? expandedSize : collapsedSize
        // Anchor bottom-center so pet stays in place while panel expands upward
        let newX = oldFrame.midX - target.width / 2.0
        let newY = oldFrame.minY
        let screen = window.screen?.visibleFrame ?? NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        let clampedX = min(max(newX, screen.minX + 8), screen.maxX - target.width - 8)
        let clampedY = min(max(newY, screen.minY + 8), screen.maxY - target.height - 8)
        let newFrame = NSRect(x: clampedX, y: clampedY, width: target.width, height: target.height)
        window.setFrame(newFrame, display: true, animate: false)
    }

    // Auto-discover server URL & ingest token from existing LaunchAgents or pet_config.json
    func discoverCredentials() -> (baseUrl: String, token: String?) {
        let home = FileManager.default.homeDirectoryForCurrentUser
        // 1. Check ~/.tashan-quota/pet_config.json
        let cfgPath = home.appendingPathComponent(".tashan-quota/pet_config.json")
        if let data = try? Data(contentsOf: cfgPath),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            let base = (obj["base_url"] as? String) ?? "https://preview.tashan.ac.cn/quota"
            let tok = obj["token"] as? String
            if let tok = tok, !tok.isEmpty {
                return (base.trimmingCharacters(in: CharacterSet(charactersIn: "/")), tok)
            }
        }
        // 2. Scan ~/Library/LaunchAgents/cn.ac.tashan.*.plist for --server and --token
        let laDir = home.appendingPathComponent("Library/LaunchAgents")
        if let items = try? FileManager.default.contentsOfDirectory(at: laDir, includingPropertiesForKeys: nil) {
            for item in items where item.lastPathComponent.hasPrefix("cn.ac.tashan.") && item.pathExtension == "plist" {
                if let plistData = try? Data(contentsOf: item),
                   let plist = try? PropertyListSerialization.propertyList(from: plistData, format: nil) as? [String: Any],
                   let args = plist["ProgramArguments"] as? [String] {
                    var server: String?
                    var token: String?
                    for i in 0..<args.count {
                        if args[i] == "--server", i + 1 < args.count { server = args[i + 1] }
                        if args[i] == "--token", i + 1 < args.count { token = args[i + 1] }
                    }
                    if let tok = token, !tok.isEmpty, tok != "dry-run",
                       let s = server, s.hasSuffix("/api/ingest") {
                        let base = String(s.dropLast("/api/ingest".count))
                        return (base, tok)
                    }
                }
            }
        }
        return ("https://preview.tashan.ac.cn/quota", nil)
    }

    // Only the main queue mutates the pending patch, revision and window.
    func fetchAndPushData() {
        refreshPending = true
        drain()
    }

    func pushPrefsToCloud(_ payload: [String: Any]) {
        guard !payload.isEmpty else { return }
        pending.merge(payload) { _, new in new }
        revision &+= 1
        fetchAndPushData()
    }

    func pushPresenceToCloud(_ presence: String) {
        let creds = discoverCredentials()
        guard let token = creds.token, !token.isEmpty,
              let url = URL(string: creds.baseUrl + "/api/my/set-presence") else { return }
        var req = URLRequest(url: url, timeoutInterval: 10)
        req.httpMethod = "POST"
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["presence": presence])
        URLSession.shared.dataTask(with: req) { [weak self] _, _, _ in
            DispatchQueue.main.async { self?.fetchAndPushData() }
        }.resume()
    }

    func drain() {
        guard !busy, refreshPending else { return }
        refreshPending = false
        let creds = discoverCredentials()
        allowedOrigin = creds.token == nil ? nil : PetProtocol.origin(creds.baseUrl)
        let patch = pending
        pending.removeAll()
        let readID = patch.isEmpty ? pendingReadID : nil
        if readID != nil { pendingReadID = nil }
        let isWrite = !patch.isEmpty || readID != nil
        let path = readID != nil ? "/api/messages/read" : (isWrite ? "/api/my/pet-prefs" : "/api/pet-summary")
        guard allowedOrigin != nil, let token = creds.token, let url = URL(string: creds.baseUrl + path) else {
            render(nil)
            return
        }
        var request = URLRequest(url: url, timeoutInterval: 8)
        request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
        request.cachePolicy = .reloadIgnoringLocalCacheData
        if isWrite {
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            var body = patch
            if let readID = readID { body["id"] = readID }
            request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        }
        busy = true
        let ticket = revision
        session.dataTask(with: request) { [weak self] data, response, _ in
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.busy = false
                defer {
                    if self.pendingReadID != nil || !self.pending.isEmpty { self.refreshPending = true }
                    self.drain()
                }
                guard ticket == self.revision else { return }
                guard (response as? HTTPURLResponse)?.statusCode == 200, let data = data,
                      data.count <= 2097152,
                      let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                    self.render(nil)
                    return
                }
                if readID != nil {
                    self.refreshPending = true
                    return
                }
                guard let prefs = object["pet_prefs"] as? [String: Any],
                      isWrite || (object["member"] is [String: Any] && object["team"] is [String: Any]) else {
                    self.render(nil)
                    return
                }
                if let visible = prefs["visible"] as? Bool {
                    let version = (prefs["updated_at"] as? String ?? "") + String(visible)
                    if version != self.lastCloudPrefsTs {
                        self.lastCloudPrefsTs = version
                        if visible { self.window.orderFrontRegardless() }
                        else { self.window.orderOut(nil) }
                    }
                }
                if isWrite { self.refreshPending = true }
                else { self.render(object) }
            }
        }.resume()
    }

    func render(_ online: [String: Any]?) {
        let inbox = online?["inbox"] as? [String: Any]
        let latest = inbox?["latest"] as? [String: Any]
        displayedMessageID = latest?["id"] as? String
        var ids = Set<String>()
        if let lid = displayedMessageID { ids.insert(lid) }
        if let items = inbox?["items"] as? [[String: Any]] {
            for it in items {
                if let iid = it["id"] as? String, !iid.isEmpty { ids.insert(iid) }
            }
        }
        displayedMessageIDs = ids
        let payload = online ?? PetProtocol.offline()
        let text = payload.flatMap { try? JSONSerialization.data(withJSONObject: $0) }
            .flatMap { String(data: $0, encoding: .utf8) } ?? "null"
        webView.evaluateJavaScript("window.onPetData && window.onPetData(\(text))", completionHandler: nil)
    }

    func startLocalControlServer() {
        let creds = discoverCredentials()
        allowedOrigin = creds.token == nil ? nil : PetProtocol.origin(creds.baseUrl)
        guard let port = NWEndpoint.Port(rawValue: 18799) else { return }
        let params = NWParameters.tcp
        params.requiredLocalEndpoint = NWEndpoint.hostPort(host: .ipv4(.loopback), port: port)
        guard let listener = try? NWListener(using: params) else { return }
        listener.newConnectionHandler = { [weak self] conn in
            conn.start(queue: .main)
            DispatchQueue.main.asyncAfter(deadline: .now() + 2) { conn.cancel() }
            self?.receive(conn, Data())
        }
        listener.start(queue: .main)
        self.localListener = listener
    }

    func receive(_ conn: NWConnection, _ buffer: Data) {
        conn.receive(minimumIncompleteLength: 1, maximumLength: 8192 - buffer.count) { [weak self] data, _, done, error in
            guard let self = self, let data = data, !data.isEmpty, error == nil else { conn.cancel(); return }
            let all = buffer + data
            guard let header = String(data: all, encoding: .ascii) else { conn.cancel(); return }
            if !header.contains("\r\n\r\n") && all.count < 8192 && !done {
                self.receive(conn, all)
                return
            }
            let (status, path) = PetProtocol.validate(header, origin: self.allowedOrigin)
            if let command = path {
                self.revision &+= 1
                if command == "/show" { self.window.orderFrontRegardless() }
                if command == "/hide" { self.window.orderOut(nil) }
                self.fetchAndPushData()
            }
            let body = status == 200 ? "{\"ok\":true}" : ""
            let reason = status == 200 ? "200 OK" : (status == 204 ? "204 No Content" : "403 Forbidden")
            var reply = "HTTP/1.1 \(reason)\r\n"
            if status != 403, let origin = self.allowedOrigin {
                reply += "Access-Control-Allow-Origin: \(origin)\r\nVary: Origin\r\n"
                reply += "Access-Control-Allow-Methods: GET, OPTIONS\r\nAccess-Control-Allow-Private-Network: true\r\n"
            }
            reply += "Content-Type: application/json\r\nCache-Control: no-store\r\nContent-Length: \(body.utf8.count)\r\nConnection: close\r\n\r\n\(body)"
            conn.send(content: Data(reply.utf8), completion: .contentProcessed { _ in conn.cancel() })
        }
    }

    @objc func wakePet(_ notification: Notification) {
        let hidden = !window.isVisible
        resetPosition()
        if hidden { pushPrefsToCloud(["visible": true]) }
    }
}

// A second launch wakes the existing user session without killing it.
@main
struct TashanPetApp {
    static func main() {
        let lockPath = (NSTemporaryDirectory() as NSString).appendingPathComponent("cn.ac.tashan.pet.lock")
        let lockFD = Darwin.open(lockPath, O_CREAT | O_RDWR | O_NOFOLLOW, 0o600)
        guard lockFD >= 0 else { exit(1) }
        if flock(lockFD, LOCK_EX | LOCK_NB) != 0 {
            guard errno == EWOULDBLOCK else { exit(1) }
            DistributedNotificationCenter.default().postNotificationName(
                Notification.Name("cn.ac.tashan.pet.wake"), object: nil, userInfo: nil, deliverImmediately: true)
            exit(0)
        }
        if CommandLine.arguments.contains("--wake-if-running") { exit(2) }

        let app = NSApplication.shared
        let delegate = AppDelegate()
        app.delegate = delegate
        app.run()
        withExtendedLifetime(delegate) {}
    }
}
