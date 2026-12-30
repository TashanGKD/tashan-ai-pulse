import Cocoa
import WebKit
import Network
import Darwin
import AVFoundation
import Accelerate
import CryptoKit

class PetPanel: NSPanel {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }
}

class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    var window: PetPanel!
    var webView: WKWebView!
    var mainWindow: NSWindow?
    var mainWebView: WKWebView?
    var mainWindowLoadedAuth = false
    var downloadDestinations = [ObjectIdentifier: URL]()
    var statusItem: NSStatusItem!
    var petToggleMenuItem: NSMenuItem?
    var collectToggleMenuItem: NSMenuItem?
    var updateMenuItem: NSMenuItem?
    var availableUpdateVersion: String?
    var availableUpdateNotes: String?
    var refreshTimer: Timer?
    var collectorTimer: Timer?
    var updateCheckTimer: Timer?
    var collectorRunning = false
    var localListener: NWListener?
    var authListener: NWListener?
    var authStateTok: String?
    var authVerifier: String?
    var authBaseUrl: String?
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
        let isBundle = resolveAppBundlePath() != nil
        NSApp.setActivationPolicy(isBundle ? .regular : .accessory)
        applyXiaoyuAppIcon()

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
        collectorTimer = Timer.scheduledTimer(withTimeInterval: 300, repeats: true) { [weak self] _ in
            self?.runBuiltInCollector()
        }
        updateCheckTimer = Timer.scheduledTimer(withTimeInterval: 900, repeats: true) { [weak self] _ in
            self?.checkAppUpdate()
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 4.0) { [weak self] in
            self?.checkAppUpdate()
        }

        let creds = discoverCredentials()
        if creds.token == nil {
            openMainWindow(forceWelcome: true)
        } else {
            if isBundle {
                openMainWindow(forceWelcome: false)
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { [weak self] in
                self?.runBuiltInCollector()
            }
        }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        openMainWindow(forceWelcome: discoverCredentials().token == nil, forceReload: false)
        return true
    }

    func applicationDockMenu(_ sender: NSApplication) -> NSMenu? {
        let menu = NSMenu()
        if let uver = availableUpdateVersion {
            menu.addItem(NSMenuItem(title: "⬆ 更新小玉至 v\(uver)", action: #selector(menuTriggerUpdate), keyEquivalent: ""))
            menu.addItem(NSMenuItem.separator())
        }
        let petItem = NSMenuItem(
            title: window.isVisible ? "隐藏小玉桌宠" : "显示小玉桌宠",
            action: #selector(toggleVisible),
            keyEquivalent: ""
        )
        petItem.state = window.isVisible ? .on : .off
        menu.addItem(petItem)
        menu.addItem(NSMenuItem(title: "打开「传书」主窗口", action: #selector(menuOpenMainWindow), keyEquivalent: ""))
        menu.addItem(NSMenuItem(title: "归位小玉到右下角", action: #selector(resetPosition), keyEquivalent: ""))
        menu.addItem(NSMenuItem.separator())
        let colOn = isBuiltInCollectorEnabled()
        menu.addItem(NSMenuItem(
            title: colOn ? "本机成长采集：已开启（点击暂停）" : "本机成长采集：已暂停（点击开启）",
            action: #selector(toggleBuiltInCollector),
            keyEquivalent: ""
        ))
        menu.addItem(NSMenuItem(title: "浏览器登录 / 切换账号", action: #selector(menuBrowserLogin), keyEquivalent: ""))
        return menu
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        if sender == mainWindow {
            sender.orderOut(nil)
            return false
        }
        return true
    }

    func applyXiaoyuAppIcon() {
        // 优先使用 1:1 规范圆角 AppIcon.icns；绝不用非正方形精灵原图覆盖 Dock 图标
        if let res = Bundle.main.resourceURL {
            let bundledIcns = res.appendingPathComponent("AppIcon.icns")
            if let img = NSImage(contentsOf: bundledIcns) {
                NSApp.applicationIconImage = img
                return
            }
        }
        let repoIcns = resolvePetDir().appendingPathComponent("assets/AppIcon.icns")
        if let img = NSImage(contentsOf: repoIcns) {
            NSApp.applicationIconImage = img
        }
    }

    func makeAspectFitMenuBarIcon() -> NSImage? {
        let iconPath = resolvePetDir().appendingPathComponent("assets/sprites/pose_working.png")
        guard let src = NSImage(contentsOf: iconPath), src.size.width > 0, src.size.height > 0 else { return nil }
        let side: CGFloat = 18
        let scale = min(side / src.size.width, side / src.size.height)
        let dw = src.size.width * scale
        let dh = src.size.height * scale
        let out = NSImage(size: NSSize(width: side, height: side))
        out.lockFocus()
        src.draw(
            in: NSRect(x: (side - dw) / 2.0, y: (side - dh) / 2.0, width: dw, height: dh),
            from: .zero,
            operation: .sourceOver,
            fraction: 1.0
        )
        out.unlockFocus()
        out.isTemplate = false
        return out
    }

    func setupMenuBar() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        if let btn = statusItem.button {
            if let img = makeAspectFitMenuBarIcon() {
                btn.image = img
                btn.title = ""
            } else {
                btn.title = "玉"
            }
            btn.toolTip = "小玉 · 传书桌面端"
        }
        let menu = NSMenu()
        let updItem = NSMenuItem(title: "发现新版小玉 · 点击更新", action: #selector(menuTriggerUpdate), keyEquivalent: "")
        updItem.isHidden = true
        updateMenuItem = updItem
        menu.addItem(updItem)
        menu.addItem(NSMenuItem(title: "打开「传书」主窗口", action: #selector(menuOpenMainWindow), keyEquivalent: "o"))
        let petItem = NSMenuItem(title: "隐藏小玉桌宠", action: #selector(toggleVisible), keyEquivalent: "")
        petToggleMenuItem = petItem
        menu.addItem(petItem)
        let colItem = NSMenuItem(title: "本机成长采集：已开启", action: #selector(toggleBuiltInCollector), keyEquivalent: "")
        collectToggleMenuItem = colItem
        menu.addItem(colItem)
        menu.addItem(NSMenuItem.separator())
        menu.addItem(NSMenuItem(title: "在浏览器中登录 / 切换账号", action: #selector(menuBrowserLogin), keyEquivalent: ""))
        menu.addItem(NSMenuItem(title: "立即同步成长数据", action: #selector(manualRefresh), keyEquivalent: "r"))
        menu.addItem(NSMenuItem(title: "归位小玉到右下角", action: #selector(resetPosition), keyEquivalent: ""))
        menu.addItem(NSMenuItem.separator())
        menu.addItem(NSMenuItem(title: "退出小玉", action: #selector(quitApp), keyEquivalent: "q"))
        statusItem.menu = menu
        updateMenuLabels()
    }

    func updateMenuLabels() {
        petToggleMenuItem?.title = window.isVisible ? "隐藏小玉桌宠" : "显示小玉桌宠"
        let colOn = isBuiltInCollectorEnabled()
        collectToggleMenuItem?.title = colOn ? "本机成长采集：已开启（点击暂停）" : "本机成长采集：已暂停（点击开启）"
    }

    func currentAppVersion() -> String {
        let petDir = resolvePetDir()
        let directVer = petDir.appendingPathComponent("VERSION")
        let repoVer = petDir.deletingLastPathComponent().appendingPathComponent("pet/VERSION")
        let verPath = FileManager.default.fileExists(atPath: directVer.path) ? directVer : repoVer
        let v = ((try? String(contentsOf: verPath, encoding: .utf8)) ?? "3.3.0")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return v.isEmpty ? "3.3.0" : v
    }

    func compareSemver(_ a: String, _ b: String) -> Int {
        let pa = a.replacingOccurrences(of: "v", with: "").split(separator: ".").map { Int($0) ?? 0 }
        let pb = b.replacingOccurrences(of: "v", with: "").split(separator: ".").map { Int($0) ?? 0 }
        let n = max(pa.count, pb.count, 3)
        for i in 0..<n {
            let da = i < pa.count ? pa[i] : 0
            let db = i < pb.count ? pb[i] : 0
            if da != db { return da > db ? 1 : -1 }
        }
        return 0
    }

    func checkAppUpdate() {
        let base = discoverCredentials().baseUrl
        guard let url = URL(string: base + "/api/pet-release") else { return }
        var req = URLRequest(url: url, timeoutInterval: 10)
        req.cachePolicy = .reloadIgnoringLocalCacheData
        session.dataTask(with: req) { [weak self] data, response, _ in
            guard let self = self,
                  (response as? HTTPURLResponse)?.statusCode == 200,
                  let data = data,
                  let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let remoteVer = obj["version"] as? String, !remoteVer.isEmpty else { return }
            let localVer = self.currentAppVersion()
            let notes = (obj["notes"] as? String) ?? ""
            DispatchQueue.main.async {
                if self.compareSemver(remoteVer, localVer) > 0 {
                    self.availableUpdateVersion = remoteVer
                    self.availableUpdateNotes = notes
                    self.updateMenuItem?.title = "⬆ 更新小玉至 v\(remoteVer)"
                    self.updateMenuItem?.isHidden = false
                    self.pushUpdateAvailableToMainWindow()
                } else {
                    self.availableUpdateVersion = nil
                    self.updateMenuItem?.isHidden = true
                }
            }
        }.resume()
    }

    func pushUpdateAvailableToMainWindow() {
        guard let rver = availableUpdateVersion else { return }
        let lver = currentAppVersion()
        let notesEsc = (availableUpdateNotes ?? "")
            .replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "\"", with: "\\\"")
            .replacingOccurrences(of: "\n", with: "\\n")
        let js = "window.dispatchEvent(new CustomEvent('xiaoyu-update-available', { detail: { localVersion: \"\(lver)\", remoteVersion: \"\(rver)\", notes: \"\(notesEsc)\" } }));"
        mainWebView?.evaluateJavaScript(js, completionHandler: nil)
    }

    @objc func menuTriggerUpdate() {
        triggerSelfUpdateAndRestart()
    }

    func syncPetStateToMainWindow() {
        let vis = window.isVisible ? "true" : "false"
        let col = isBuiltInCollectorEnabled() ? "true" : "false"
        let ver = currentAppVersion().replacingOccurrences(of: "\"", with: "")
        let js = "window.__XIAOYU_DESKTOP__ = true; window.__XIAOYU_APP_VERSION__ = \"\(ver)\"; window.__XIAOYU_PET_VISIBLE__ = \(vis); window.__XIAOYU_COLLECT_ENABLED__ = \(col); window.dispatchEvent(new CustomEvent('xiaoyu-pet-state', { detail: { visible: \(vis), collectEnabled: \(col), appVersion: \"\(ver)\" } }));"
        mainWebView?.evaluateJavaScript(js, completionHandler: nil)
        pushUpdateAvailableToMainWindow()
    }

    @objc func menuOpenMainWindow() {
        openMainWindow(forceWelcome: discoverCredentials().token == nil, forceReload: false)
    }

    @objc func menuBrowserLogin() {
        startBrowserLogin()
    }

    @objc func toggleVisible() {
        if window.isVisible {
            window.orderOut(nil)
            pushPrefsToCloud(["visible": false])
        } else {
            window.orderFrontRegardless()
            pushPrefsToCloud(["visible": true])
        }
        updateMenuLabels()
        syncPetStateToMainWindow()
    }

    @objc func toggleBuiltInCollector() {
        let next = !isBuiltInCollectorEnabled()
        setBuiltInCollectorEnabled(next)
        updateMenuLabels()
        syncPetStateToMainWindow()
        if next { runBuiltInCollector() }
    }

    @objc func resetPosition() {
        let screen = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        let sz = window.frame.size
        window.setFrameOrigin(NSPoint(x: screen.maxX - sz.width - 20, y: screen.minY + 18))
        window.orderFrontRegardless()
    }

    @objc func openDashboard() {
        let site = discoverCredentials().baseUrl
        if PetProtocol.origin(site) != nil, let u = URL(string: site + "/") {
            NSWorkspace.shared.open(u)
        }
    }

    @objc func manualRefresh() {
        runBuiltInCollector()
        fetchAndPushData()
    }

    @objc func quitApp() {
        NSApp.terminate(nil)
    }

    func ensureMainWindow() -> (NSWindow, WKWebView) {
        if let mw = mainWindow, let wv = mainWebView {
            return (mw, wv)
        }
        let wcfg = WKWebViewConfiguration()
        wcfg.websiteDataStore = .default()
        wcfg.userContentController.add(self, name: "xiaoyuMain")
        let rect = NSRect(x: 0, y: 0, width: 1120, height: 740)
        let win = NSWindow(
            contentRect: rect,
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        win.title = "小玉 · 传书"
        win.minSize = NSSize(width: 860, height: 580)
        win.center()
        win.isReleasedWhenClosed = false
        win.delegate = self
        let wv = WKWebView(frame: rect, configuration: wcfg)
        wv.autoresizingMask = [.width, .height]
        wv.navigationDelegate = self
        wv.uiDelegate = self
        win.contentView = wv
        mainWindow = win
        mainWebView = wv
        return (win, wv)
    }

    func welcomeHTML() -> String {
        let base = discoverCredentials().baseUrl.replacingOccurrences(of: "\"", with: "").replacingOccurrences(of: "'", with: "")
        let spritePath = resolvePetDir().appendingPathComponent("assets/sprites/pose_working.png")
        let b64 = (try? Data(contentsOf: spritePath))?.base64EncodedString() ?? ""
        let logoTag = b64.isEmpty
            ? "<div style='width:76px;height:76px;border-radius:20px;background:#187977;margin:0 auto 14px;'></div>"
            : "<img src='data:image/png;base64,\(b64)' alt='小玉' style='width:84px;height:84px;object-fit:contain;margin:0 auto 14px;display:block;filter:drop-shadow(0 8px 18px rgba(24,121,119,0.22));' />"
        return """
        <!doctype html><html lang="zh-CN"><head><meta charset="utf-8" />
        <style>
          *{box-sizing:border-box;margin:0;padding:0}
          body{min-height:100vh;display:flex;align-items:center;justify-content:center;
            background:linear-gradient(155deg,#F3F8F8 0%,#E6F2F1 55%,#F8FAFC 100%);
            font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC",sans-serif;color:#0F172A;}
          .card{width:416px;background:#fff;border-radius:24px;padding:34px 30px 26px;text-align:center;
            border:1px solid rgba(24,121,119,0.14);box-shadow:0 22px 54px rgba(15,23,42,0.10);}
          h1{font-size:24px;font-weight:700;letter-spacing:-0.01em;margin-bottom:6px;}
          .sub{font-size:13.5px;color:#64748B;margin-bottom:22px;line-height:1.5;}
          .btn{width:100%;border:none;border-radius:13px;padding:13px 18px;font-size:15px;font-weight:600;
            background:#187977;color:#fff;cursor:pointer;transition:background .15s;}
          .btn:hover{background:#136361;}
          .ghost{margin-top:10px;width:100%;border:1px solid #E2E8F0;border-radius:12px;padding:10px 16px;
            font-size:13px;font-weight:500;background:#fff;color:#475569;cursor:pointer;}
          .ghost:hover{background:#F8FAFC;}
          .consent{display:flex;align-items:flex-start;justify-content:center;gap:7px;margin-top:16px;font-size:12px;color:#64748B;line-height:1.5;cursor:pointer;user-select:none;text-align:left;}
          .consent input{margin-top:2px;accent-color:#187977;width:14px;height:14px;flex-shrink:0;}
          .consent a{color:#187977;text-decoration:none;font-weight:500;}
          .consent a:hover{text-decoration:underline;}
          .status{min-height:20px;margin-top:10px;font-size:12.5px;color:#187977;}
          .status.err{color:#DC2626;}
          .note{margin-top:14px;padding-top:12px;border-top:1px solid #F1F5F9;font-size:11.5px;color:#64748B;line-height:1.55;text-align:left;}
        </style></head><body>
          <div class="card">
            \(logoTag)
            <h1>欢迎使用「小玉」</h1>
            <div class="sub">AI 时代的传书桌面端与你的桌角伴侣</div>
            <button id="loginBtn" class="btn" type="button">在浏览器中登录</button>
            <button id="petOnlyBtn" class="ghost" type="button">暂不登录，先看看桌宠</button>
            <label class="consent"><input type="checkbox" id="agreeChk" /><span>我已阅读并同意 <a href="#" id="lnkTerms">《服务协议》</a> 和 <a href="#" id="lnkPrivacy">《隐私政策》</a></span></label>
            <div id="st" class="status"></div>
            <div class="note">数据用途说明：本机统计仅用于个人自我观测（AI 用量、协作节律与小玉成长）及你主动开启后的广场/组织脱敏概况展示；只上传纯数字与时段统计，绝不上传对话正文或源码，可随时在菜单栏一键暂停。</div>
          </div>
          <script>
            var BASE = "\(base)";
            function openExt(path) {
              window.webkit && window.webkit.messageHandlers.xiaoyuMain.postMessage({ type: 'openExternal', url: BASE + path });
            }
            document.getElementById('lnkTerms').onclick = function(e) { e.preventDefault(); openExt('/terms'); };
            document.getElementById('lnkPrivacy').onclick = function(e) { e.preventDefault(); openExt('/privacy'); };
            document.getElementById('loginBtn').onclick = function() {
              var st = document.getElementById('st');
              if (!document.getElementById('agreeChk').checked) {
                st.className = 'status err';
                st.textContent = '请先勾选同意《服务协议》和《隐私政策》';
                document.getElementById('agreeChk').focus();
                return;
              }
              st.className = 'status';
              st.textContent = '已打开浏览器，请在页面中点击「确认授权登录」…';
              window.webkit && window.webkit.messageHandlers.xiaoyuMain.postMessage({ type: 'browserLogin' });
            };
            document.getElementById('petOnlyBtn').onclick = function() {
              window.webkit && window.webkit.messageHandlers.xiaoyuMain.postMessage({ type: 'hideMainWindow' });
            };
          </script>
        </body></html>
        """
    }

    func openMainWindow(forceWelcome: Bool = false, forceReload: Bool = false) {
        let (win, wv) = ensureMainWindow()
        win.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        let creds = discoverCredentials()
        if forceWelcome || creds.token == nil {
            mainWindowLoadedAuth = false
            wv.loadHTMLString(welcomeHTML(), baseURL: nil)
            return
        }
        // 已加载过登录后的传书页面时直接唤起到前台，0ms 恢复原画面，绝不重复刷新出现「正在连接…」
        if mainWindowLoadedAuth && !forceReload {
            syncPetStateToMainWindow()
            return
        }
        guard let token = creds.token,
              let ticketUrl = URL(string: creds.baseUrl + "/api/desktop-auth/web-ticket") else {
            if let u = URL(string: creds.baseUrl + "/app") {
                mainWindowLoadedAuth = true
                wv.load(URLRequest(url: u))
            }
            return
        }
        var req = URLRequest(url: ticketUrl, timeoutInterval: 8)
        req.httpMethod = "POST"
        req.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = Data("{}".utf8)
        session.dataTask(with: req) { [weak self] data, response, _ in
            var target = creds.baseUrl + "/app"
            if (response as? HTTPURLResponse)?.statusCode == 200,
               let data = data,
               let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let ticket = obj["ticket"] as? String, !ticket.isEmpty {
                target = creds.baseUrl + "/auth/desktop-session?ticket=" + ticket
            }
            DispatchQueue.main.async {
                self?.mainWindowLoadedAuth = true
                if let u = URL(string: target) {
                    wv.load(URLRequest(url: u))
                }
            }
        }.resume()
    }

    func randomUrlSafe(_ byteCount: Int) -> String {
        var bytes = [UInt8](repeating: 0, count: byteCount)
        _ = SecRandomCopyBytes(kSecRandomDefault, byteCount, &bytes)
        return Data(bytes).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    func pkceChallenge(_ verifier: String) -> String {
        let digest = SHA256.hash(data: Data(verifier.utf8))
        return Data(digest).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    func startBrowserLogin() {
        authListener?.cancel()
        authListener = nil
        let base = discoverCredentials().baseUrl
        let verifier = randomUrlSafe(40)
        let challenge = pkceChallenge(verifier)
        let stateTok = randomUrlSafe(18)
        authVerifier = verifier
        authStateTok = stateTok
        authBaseUrl = base

        let params = NWParameters.tcp
        params.requiredLocalEndpoint = NWEndpoint.hostPort(host: .ipv4(.loopback), port: .any)
        guard let listener = try? NWListener(using: params) else { return }
        authListener = listener
        listener.stateUpdateHandler = { [weak self] st in
            guard self != nil else { return }
            if case .ready = st, let assigned = listener.port?.rawValue, assigned >= 1024 {
                var comps = URLComponents(string: base + "/auth/desktop")
                comps?.queryItems = [
                    URLQueryItem(name: "port", value: String(assigned)),
                    URLQueryItem(name: "state", value: stateTok),
                    URLQueryItem(name: "challenge", value: challenge),
                    URLQueryItem(name: "platform", value: "darwin"),
                ]
                if let url = comps?.url {
                    DispatchQueue.main.async { NSWorkspace.shared.open(url) }
                }
            }
        }
        listener.newConnectionHandler = { [weak self] conn in
            conn.start(queue: .main)
            DispatchQueue.main.asyncAfter(deadline: .now() + 5) { conn.cancel() }
            self?.handleAuthCallback(conn, Data())
        }
        listener.start(queue: .main)
    }

    func handleAuthCallback(_ conn: NWConnection, _ buffer: Data) {
        conn.receive(minimumIncompleteLength: 1, maximumLength: 8192 - buffer.count) { [weak self] data, _, done, err in
            guard let self = self, let data = data, !data.isEmpty, err == nil else { conn.cancel(); return }
            let all = buffer + data
            guard let text = String(data: all, encoding: .utf8) else { conn.cancel(); return }
            if !text.contains("\r\n\r\n") && all.count < 8192 && !done {
                self.handleAuthCallback(conn, all)
                return
            }
            let firstLine = text.components(separatedBy: "\r\n").first ?? ""
            let parts = firstLine.split(separator: " ")
            let targetPath = parts.count >= 2 ? String(parts[1]) : "/"
            let comps = URLComponents(string: "http://127.0.0.1" + targetPath)
            let code = comps?.queryItems?.first(where: { $0.name == "code" })?.value ?? ""
            let gotState = comps?.queryItems?.first(where: { $0.name == "state" })?.value ?? ""

            guard comps?.path == "/callback", !code.isEmpty, gotState == self.authStateTok,
                  let verifier = self.authVerifier, let base = self.authBaseUrl else {
                let errHtml = "<!doctype html><meta charset='utf-8'><h3>授权已失效，请回到小玉重试。</h3>"
                let resp = "HTTP/1.1 400 Bad Request\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: \(errHtml.utf8.count)\r\nConnection: close\r\n\r\n\(errHtml)"
                conn.send(content: Data(resp.utf8), completion: .contentProcessed { _ in conn.cancel() })
                return
            }

            let okHtml = """
            <!doctype html><meta charset="utf-8"><title>小玉登录成功</title>
            <body style="font-family:-apple-system,PingFang SC,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#F3F8F8;margin:0;color:#0F172A">
            <div style="background:#fff;padding:30px 34px;border-radius:20px;box-shadow:0 16px 40px rgba(15,23,42,.09);text-align:center">
              <h2 style="color:#187977;margin:0 0 8px">✓ 已成功登录「小玉」</h2>
              <p style="color:#64748B;margin:0;font-size:14px">传书主窗口与小玉桌宠已同步点亮，你可以关闭此标签页了。</p>
            </div></body>
            """
            let resp = "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: \(okHtml.utf8.count)\r\nConnection: close\r\n\r\n\(okHtml)"
            conn.send(content: Data(resp.utf8), completion: .contentProcessed { _ in conn.cancel() })
            self.authListener?.cancel()
            self.authListener = nil
            self.exchangeDesktopAuthCode(base: base, code: code, verifier: verifier)
        }
    }

    func exchangeDesktopAuthCode(base: String, code: String, verifier: String) {
        guard let url = URL(string: base + "/api/desktop-auth/exchange") else { return }
        var req = URLRequest(url: url, timeoutInterval: 15)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["code": code, "code_verifier": verifier])
        session.dataTask(with: req) { [weak self] data, response, _ in
            guard let self = self,
                  (response as? HTTPURLResponse)?.statusCode == 200,
                  let data = data,
                  let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let tok = obj["token"] as? String, !tok.isEmpty else { return }
            let cfgDir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".tashan-quota")
            try? FileManager.default.createDirectory(at: cfgDir, withIntermediateDirectories: true)
            let cfgFile = cfgDir.appendingPathComponent("pet_config.json")
            let tmpFile = cfgDir.appendingPathComponent("pet_config.tmp")
            let existingCollect = FileManager.default.fileExists(atPath: cfgFile.path)
                ? self.isBuiltInCollectorEnabled()
                : true
            let saved: [String: Any] = [
                "base_url": base,
                "token": tok,
                "account_id": obj["account_id"] ?? "",
                "display_name": obj["display_name"] ?? "",
                "yu_number": obj["yu_number"] ?? "",
                "device_name": obj["device_name"] ?? "我的 Mac",
                "collect_enabled": existingCollect,
            ]
            if let jData = try? JSONSerialization.data(withJSONObject: saved, options: [.prettyPrinted]) {
                try? jData.write(to: tmpFile, options: .atomic)
                chmod(tmpFile.path, 0o600)
                _ = try? FileManager.default.replaceItemAt(cfgFile, withItemAt: tmpFile)
            }
            DispatchQueue.main.async {
                self.injectLocalPluginData()
                self.updateMenuLabels()
                self.window.orderFrontRegardless()
                self.syncPetStateToMainWindow()
                self.fetchAndPushData()
                self.openMainWindow(forceWelcome: false, forceReload: true)
                self.runBuiltInCollector()
            }
        }.resume()
    }

    func isBuiltInCollectorEnabled() -> Bool {
        let cfgPath = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".tashan-quota/pet_config.json")
        if let data = try? Data(contentsOf: cfgPath),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let v = obj["collect_enabled"] as? Bool {
            return v
        }
        return true
    }

    func setBuiltInCollectorEnabled(_ enabled: Bool) {
        let cfgDir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".tashan-quota")
        let cfgPath = cfgDir.appendingPathComponent("pet_config.json")
        var obj = [String: Any]()
        if let data = try? Data(contentsOf: cfgPath),
           let parsed = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            obj = parsed
        }
        obj["collect_enabled"] = enabled
        if let jData = try? JSONSerialization.data(withJSONObject: obj, options: [.prettyPrinted]) {
            try? FileManager.default.createDirectory(at: cfgDir, withIntermediateDirectories: true)
            try? jData.write(to: cfgPath, options: .atomic)
            chmod(cfgPath.path, 0o600)
        }
    }

    func resolveBundledAgentScript() -> String? {
        var candidates = [URL]()
        if let res = Bundle.main.resourceURL {
            candidates.append(res.appendingPathComponent("agent.py"))
        }
        candidates.append(resolvePetDir().deletingLastPathComponent().appendingPathComponent("agent.py"))
        candidates.append(FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".tashan-quota/agent.py"))
        for u in candidates where FileManager.default.isReadableFile(atPath: u.path) {
            return u.path
        }
        return nil
    }

    func runBuiltInCollector() {
        guard !collectorRunning, isBuiltInCollectorEnabled() else { return }
        let creds = discoverCredentials()
        guard let token = creds.token, !token.isEmpty,
              let script = resolveBundledAgentScript() else { return }
        collectorRunning = true
        let ingestUrl = creds.baseUrl + "/api/ingest"
        DispatchQueue.global(qos: .utility).async { [weak self] in
            defer {
                DispatchQueue.main.async {
                    self?.collectorRunning = false
                    self?.fetchAndPushData()
                }
            }
            let py = FileManager.default.isExecutableFile(atPath: "/usr/bin/python3") ? "/usr/bin/python3" : "/usr/bin/env"
            let proc = Process()
            proc.executableURL = URL(fileURLWithPath: py)
            proc.arguments = (py == "/usr/bin/env" ? ["python3"] : []) + [script, "--server", ingestUrl, "--token", token, "--fetch-quota"]
            proc.standardOutput = FileHandle.nullDevice
            proc.standardError = FileHandle.nullDevice
            try? proc.run()
            proc.waitUntilExit()
        }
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
        if let res = Bundle.main.resourceURL {
            let bundledPet = res.appendingPathComponent("pet")
            if FileManager.default.fileExists(atPath: bundledPet.appendingPathComponent("manifest.json").path) {
                return bundledPet
            }
            if FileManager.default.fileExists(atPath: res.appendingPathComponent("manifest.json").path) {
                return res
            }
        }
        let exeURL = URL(fileURLWithPath: CommandLine.arguments[0]).resolvingSymlinksInPath()
        // If binary is in pet/mac/TashanPet, parent.parent is pet/
        return exeURL.deletingLastPathComponent().deletingLastPathComponent()
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url,
           let scheme = url.scheme?.lowercased(),
           (scheme == "https" || scheme == "http") {
            NSWorkspace.shared.open(url)
        }
        return nil
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        if webView == mainWebView {
            let disp = (navigationResponse.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition")?.lowercased() ?? ""
            if disp.contains("attachment") || !navigationResponse.canShowMIMEType {
                decisionHandler(.download)
                return
            }
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let dlDir = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
            ?? FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Downloads")
        let clean = suggestedFilename.replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: ":", with: "_")
        let baseName = clean.isEmpty ? "xiaoyu-download" : clean
        var dest = dlDir.appendingPathComponent(baseName)
        let ext = dest.pathExtension
        let stem = ext.isEmpty ? baseName : String(baseName.dropLast(ext.count + 1))
        var idx = 1
        while FileManager.default.fileExists(atPath: dest.path) && idx < 100 {
            let next = ext.isEmpty ? "\(stem) (\(idx))" : "\(stem) (\(idx)).\(ext)"
            dest = dlDir.appendingPathComponent(next)
            idx += 1
        }
        downloadDestinations[ObjectIdentifier(download)] = dest
        completionHandler(dest)
    }

    func downloadDidFinish(_ download: WKDownload) {
        let key = ObjectIdentifier(download)
        if let dest = downloadDestinations.removeValue(forKey: key) {
            DispatchQueue.main.async {
                NSWorkspace.shared.activateFileViewerSelecting([dest])
            }
        }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        downloadDestinations.removeValue(forKey: ObjectIdentifier(download))
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if webView == mainWebView {
            syncPetStateToMainWindow()
            return
        }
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
        let petVer = ((try? String(contentsOf: verPath, encoding: .utf8)) ?? "3.2.0")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let safeVer = petVer.isEmpty ? "3.2.0" : petVer
        let creds = discoverCredentials()
        let safeBase = creds.baseUrl.replacingOccurrences(of: "\"", with: "")
        let isLoggedInJS = creds.token != nil ? "true" : "false"
        webView.evaluateJavaScript(
            "window.__PET_VERSION__ = \"\(safeVer)\"; window.__SERVER_BASE__ = \"\(safeBase)\"; window.__IS_LOGGED_IN__ = \(isLoggedInJS);",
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
        if message.name == "xiaoyuMain" {
            guard message.frameInfo.isMainFrame,
                  let body = message.body as? [String: Any],
                  let type = body["type"] as? String else { return }
            if type == "browserLogin" { startBrowserLogin() }
            else if type == "hideMainWindow" { mainWindow?.orderOut(nil) }
            else if type == "togglePet" { toggleVisible() }
            else if type == "toggleCollector" { toggleBuiltInCollector() }
            else if type == "restartToUpdate" { triggerSelfUpdateAndRestart() }
            else if type == "openExternal", let rawU = body["url"] as? String,
                    (rawU.hasPrefix("https://") || rawU.hasPrefix("http://")),
                    let u = URL(string: rawU) {
                NSWorkspace.shared.open(u)
            } else if type == "logout" {
                let cfgFile = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".tashan-quota/pet_config.json")
                try? FileManager.default.removeItem(at: cfgFile)
                mainWindowLoadedAuth = false
                updateMenuLabels()
                fetchAndPushData()
                openMainWindow(forceWelcome: true, forceReload: true)
            } else if type == "setPetVisible", let vis = body["visible"] as? Bool {
                if vis { window.orderFrontRegardless() } else { window.orderOut(nil) }
                pushPrefsToCloud(["visible": vis])
                updateMenuLabels()
                syncPetStateToMainWindow()
            } else if type == "queryPetState" {
                syncPetStateToMainWindow()
            }
            return
        }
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
        case "openMainWindow":
            openMainWindow(forceWelcome: discoverCredentials().token == nil)
        case "browserLogin":
            startBrowserLogin()
        case "openUrl":
            if let rawU = body["url"] as? String, rawU.hasPrefix("https://"), let u = URL(string: rawU) {
                NSWorkspace.shared.open(u)
            } else {
                openMainWindow(forceWelcome: discoverCredentials().token == nil)
            }
        case "refresh":
            fetchAndPushData()
        case "hide":
            window.orderOut(nil)
            pushPrefsToCloud(["visible": false])
            updateMenuLabels()
            syncPetStateToMainWindow()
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
            TMP_SUMS="/tmp/tashan-sums-$$.txt"
            MNT_DIR="/tmp/tashan-update-mnt-$$"
            SUMS_URL="https://github.com/TashanGKD/tashan-ai-pulse/releases/latest/download/SHA256SUMS.txt"
            cleanup() { hdiutil detach "$MNT_DIR" -quiet 2>/dev/null || true; rm -rf "$MNT_DIR" "$TMP_DMG" "$TMP_SUMS" 2>/dev/null || true; }
            trap cleanup EXIT
            curl -fsSL --connect-timeout 15 --max-time 120 "$DMG_URL" -o "$TMP_DMG" || curl -fsSL --connect-timeout 15 --max-time 120 "$FALLBACK_URL" -o "$TMP_DMG"
            if curl -fsSL --connect-timeout 8 --max-time 20 "$SUMS_URL" -o "$TMP_SUMS" 2>/dev/null; then
              EXP=$(grep -i "TashanStone-macOS-arm64.dmg" "$TMP_SUMS" | awk '{print tolower($1)}' | head -n 1 || true)
              if [ -n "$EXP" ]; then
                ACT=$(shasum -a 256 "$TMP_DMG" | awk '{print tolower($1)}')
                [ "$EXP" = "$ACT" ] || { echo "SHA256 mismatch: expected $EXP got $ACT"; exit 1; }
              fi
            fi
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
        session.dataTask(with: req) { [weak self] _, _, _ in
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
                        self.updateMenuLabels()
                        self.syncPetStateToMainWindow()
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
        let isLoggedInJS = discoverCredentials().token != nil ? "true" : "false"
        let payload = online ?? PetProtocol.offline()
        let text = payload.flatMap { try? JSONSerialization.data(withJSONObject: $0) }
            .flatMap { String(data: $0, encoding: .utf8) } ?? "null"
        webView.evaluateJavaScript("window.__IS_LOGGED_IN__ = \(isLoggedInJS); window.onPetData && window.onPetData(\(text))", completionHandler: nil)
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
                self.updateMenuLabels()
                self.syncPetStateToMainWindow()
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
