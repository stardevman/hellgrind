// Hell Grind — Mac uygulaması (Docker'sız tam paket).
//
// Bütün hat uygulamanın içinde gelir (Contents/Resources/runtime): Python 3.12 ve paketleri, PostgreSQL, Valkey, MinIO,
// FFmpeg, panel. Servisleri runtime/hgctl.py yönetir; bu dosya onu başlatır, durum satırlarını gösterir ve paneli
// kendi penceresinde açar. Veri ~/Library/Application Support/Hellgrind/native altındadır. Hiçbir ücretli servisi
// çağırmaz; mod her zaman panelin Ayarlar sayfasında ya da .env'de kalır (.env yoksa ücretsiz modla oluşturulur).
import AppKit
import WebKit

// MARK: - Ayarlar

enum Prefs {
    static let d = UserDefaults.standard
    /// Uzak sunucu kipi: hat başka bir bilgisayarda çalışır, bu uygulama yalnızca paneli açar.
    static var serverURL: String? {
        get { d.string(forKey: "serverURL").flatMap { $0.isEmpty ? nil : $0 } }
        set { d.set(newValue, forKey: "serverURL") }
    }
    static var importOffered: Bool {
        get { d.bool(forKey: "importOffered") }
        set { d.set(newValue, forKey: "importOffered") }
    }
}

let nativePanel = "http://localhost:8700/panel/"
var apiBase: String { Prefs.serverURL ?? "http://localhost:8700" }
var isRemote: Bool { Prefs.serverURL != nil }

enum Runtime {
    static var dir: URL { Bundle.main.resourceURL!.appendingPathComponent("runtime", isDirectory: true) }
    static var python: String { dir.appendingPathComponent("python/bin/python3").path }
    static var hgctl: String { dir.appendingPathComponent("hgctl.py").path }
    static var home: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Hellgrind/native", isDirectory: true)
    }
    static var logs: URL { home.appendingPathComponent("logs", isDirectory: true) }
    static var env: URL { home.appendingPathComponent(".env") }
    static var isFirstRun: Bool { !FileManager.default.fileExists(atPath: home.appendingPathComponent("pg/PG_VERSION").path) }
    static var qualityModelsPresent: Bool {
        FileManager.default.fileExists(atPath: home.appendingPathComponent("models/hf").path)
    }

    /// İndirilen uygulamanın karantina işaretini kaldırır: içindeki programlar (Postgres, Python…) tek tek engellenmesin.
    static func clearQuarantine() {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/usr/bin/xattr")
        p.arguments = ["-dr", "com.apple.quarantine", Bundle.main.bundlePath]
        p.standardError = FileHandle.nullDevice
        try? p.run()
        p.waitUntilExit()
    }
}

/// hgctl.py komutunu çalıştırır, çıktısını satır satır iletir.
final class Job {
    let process = Process()
    private var buffer = Data()

    init(_ args: [String], onLine: @escaping (String) -> Void, onExit: @escaping (Int32) -> Void) {
        process.executableURL = URL(fileURLWithPath: Runtime.python)
        process.arguments = ["-B", Runtime.hgctl] + args
        process.currentDirectoryURL = Runtime.dir
        var env = ProcessInfo.processInfo.environment
        env.removeValue(forKey: "PYTHONHOME")
        env.removeValue(forKey: "PYTHONPATH")
        env["PYTHONUNBUFFERED"] = "1"
        process.environment = env
        let pipe = Pipe()
        process.standardOutput = pipe
        process.standardError = pipe
        pipe.fileHandleForReading.readabilityHandler = { [weak self] h in
            let chunk = h.availableData
            guard let self = self else { return }
            if chunk.isEmpty { h.readabilityHandler = nil; return }
            self.buffer.append(chunk)
            while let nl = self.buffer.firstIndex(where: { $0 == 0x0A || $0 == 0x0D }) {
                let line = String(decoding: self.buffer[self.buffer.startIndex..<nl], as: UTF8.self)
                self.buffer.removeSubrange(self.buffer.startIndex...nl)
                if !line.trimmingCharacters(in: .whitespaces).isEmpty { DispatchQueue.main.async { onLine(line) } }
            }
        }
        process.terminationHandler = { p in
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { onExit(p.terminationStatus) }
        }
    }

    func start() throws { try process.run() }
    var running: Bool { process.isRunning }
    func stop() { if process.isRunning { process.terminate() } }   // SIGTERM: hgctl servisleri düzgün kapatır
}

// MARK: - Bekleme ekranı

let loadingHTML = """
<!doctype html><html lang="tr"><head><meta charset="utf-8"><style>
:root{color-scheme:dark}
body{margin:0;background:#19191c;color:#d9d9dd;font:14px/1.5 -apple-system,Inter,sans-serif;display:flex;flex-direction:column;height:100vh}
header{padding:28px 32px 12px}
h1{margin:0 0 4px;font-size:22px;font-weight:600}
h1 b{color:#e8783a}
#status{font-size:15px}
#detail{color:#9a9aa3;margin-top:4px;white-space:pre-wrap}
.err #status{color:#ff5c55}
.spin{display:inline-block;width:10px;height:10px;border-radius:50%;background:#a88bff;margin-right:8px;animation:p 1.2s ease-in-out infinite}
.err .spin,.idle .spin{display:none}
@keyframes p{50%{opacity:.25}}
@media (prefers-reduced-motion:reduce){.spin{animation:none}}
#actions{margin-top:12px;display:flex;gap:8px;flex-wrap:wrap}
button{background:#2b2b30;color:#d9d9dd;border:1px solid #3a3a41;border-radius:4px;padding:6px 12px;font:inherit;cursor:pointer}
button.primary{background:#e8783a;border-color:#e8783a;color:#19191c}
button:focus-visible{outline:2px solid #e8783a;outline-offset:2px}
pre{flex:1;margin:12px 32px 24px;padding:12px;background:#232327;border:1px solid #3a3a41;border-radius:4px;overflow:auto;
 font:12px/1.45 "JetBrains Mono",Menlo,monospace;color:#b8b8c0;white-space:pre-wrap;word-break:break-all}
</style></head><body><header>
<h1><b>Hell</b> Grind</h1>
<div id="status"><span class="spin"></span><span id="st">Başlatılıyor…</span></div>
<div id="detail"></div><div id="actions"></div></header>
<pre id="log"></pre>
<script>
function hg(a){window.webkit.messageHandlers.hg.postMessage(a)}
function setStatus(s,d,mode,btns){
 document.body.className=mode||'';document.getElementById('st').textContent=s;
 document.getElementById('detail').textContent=d||'';
 var box=document.getElementById('actions');box.innerHTML='';
 (btns||[]).forEach(function(b,i){var e=document.createElement('button');e.textContent=b[1];if(i==0)e.className='primary';
  e.onclick=function(){hg(b[0])};box.appendChild(e)});
}
function addLog(lines){var p=document.getElementById('log');var stick=p.scrollTop+p.clientHeight>=p.scrollHeight-20;
 p.textContent+=lines;if(p.textContent.length>400000)p.textContent=p.textContent.slice(-300000);if(stick)p.scrollTop=p.scrollHeight}
</script></body></html>
"""

// MARK: - Uygulama

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate,
                         WKScriptMessageHandler, WKDownloadDelegate {
    var window: NSWindow!
    var web: WKWebView!
    var stack: Job?            // hgctl run
    var task: Job?             // aktarım ya da model indirme
    var onPanel = false
    var pageReady = false
    var lastStatus: String?
    var pendingLog = ""
    var logLines: [String] = []
    var flushTimer: Timer?
    var quitting = false
    var restartAfterStop = false
    var firstRun = false
    var logWindow: NSWindow?
    var logView: NSTextView?

    func applicationDidFinishLaunching(_ n: Notification) {
        Runtime.clearQuarantine()
        buildMenu()
        let cfg = WKWebViewConfiguration()
        cfg.userContentController.add(self, name: "hg")
        cfg.websiteDataStore = .default()
        cfg.preferences.isElementFullscreenEnabled = true
        cfg.mediaTypesRequiringUserActionForPlayback = []
        web = WKWebView(frame: .zero, configuration: cfg)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = false
        web.setValue(false, forKey: "drawsBackground")

        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1440, height: 900),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
                          backing: .buffered, defer: false)
        window.title = "Hell Grind"
        window.minSize = NSSize(width: 900, height: 600)
        window.backgroundColor = NSColor(red: 0x19 / 255.0, green: 0x19 / 255.0, blue: 0x1c / 255.0, alpha: 1)
        window.contentView = web
        window.setFrameAutosaveName("HellgrindMain")
        if !window.setFrameUsingName("HellgrindMain") { window.center() }
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)

        flushTimer = Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] _ in self?.flushLog() }
        showLoading()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { self.start() }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ s: NSApplication) -> Bool { true }

    func applicationShouldTerminate(_ s: NSApplication) -> NSApplication.TerminateReply {
        task?.stop()
        guard let j = stack, j.running else { return .terminateNow }
        quitting = true
        if !onPanel { setStatus("Servisler kapatılıyor…") }
        j.stop()
        // hgctl veritabanını düzgün kapatır; en çok 90 sn beklenir.
        DispatchQueue.main.asyncAfter(deadline: .now() + 90) { NSApp.reply(toApplicationShouldTerminate: true) }
        return .terminateLater
    }

    // MARK: Menü

    func buildMenu() {
        let main = NSMenu()
        func sub(_ title: String, _ items: [NSMenuItem]) {
            let m = NSMenu(title: title)
            items.forEach { m.addItem($0) }
            let it = NSMenuItem(title: title, action: nil, keyEquivalent: "")
            it.submenu = m
            main.addItem(it)
        }
        func item(_ t: String, _ a: Selector?, _ k: String = "", _ mods: NSEvent.ModifierFlags = .command) -> NSMenuItem {
            let i = NSMenuItem(title: t, action: a, keyEquivalent: k)
            i.keyEquivalentModifierMask = mods
            return i
        }
        sub("Hell Grind", [
            item("Hell Grind Hakkında", #selector(NSApplication.orderFrontStandardAboutPanel(_:))),
            .separator(),
            item("Hell Grind'i Gizle", #selector(NSApplication.hide(_:)), "h"),
            item("Diğerlerini Gizle", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
            .separator(),
            item("Hell Grind'den Çık", #selector(NSApplication.terminate(_:)), "q"),
        ])
        // Panelin metin alanlarında kopyala/yapıştır için Düzen menüsü şart.
        sub("Düzen", [
            item("Geri Al", Selector(("undo:")), "z"),
            item("Yinele", Selector(("redo:")), "z", [.command, .shift]),
            .separator(),
            item("Kes", #selector(NSText.cut(_:)), "x"),
            item("Kopyala", #selector(NSText.copy(_:)), "c"),
            item("Yapıştır", #selector(NSText.paste(_:)), "v"),
            item("Tümünü Seç", #selector(NSText.selectAll(_:)), "a"),
        ])
        sub("Hat", [
            item("Paneli Yenile", #selector(reloadPanel), "r"),
            item("Tarayıcıda Aç", #selector(openInBrowser), "b", [.command, .shift]),
            .separator(),
            item("Hattı Yeniden Başlat", #selector(restartStack), "r", [.command, .shift]),
            item("Günlükler", #selector(showLogs), "l", [.command, .shift]),
            .separator(),
            item("Docker'daki Projeleri Aktar…", #selector(importDocker)),
            item("Kalite Modellerini İndir (~3,6 GB)…", #selector(fetchModels)),
            .separator(),
            item("Veri Klasörünü Finder'da Göster", #selector(revealData)),
            item(".env Dosyasını Aç", #selector(openEnv)),
            .separator(),
            item("Sunucuya Bağlan…", #selector(connectServer)),
            item("Bu Mac'te Çalıştır", #selector(useLocal)),
        ])
        let win = NSMenu(title: "Pencere")
        win.addItem(item("Küçült", #selector(NSWindow.performMiniaturize(_:)), "m"))
        win.addItem(item("Tam Ekran", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]))
        let winItem = NSMenuItem(title: "Pencere", action: nil, keyEquivalent: "")
        winItem.submenu = win
        main.addItem(winItem)
        NSApp.windowsMenu = win
        NSApp.mainMenu = main
    }

    @objc func reloadPanel() { if onPanel { web.reload() } else { start() } }
    @objc func openInBrowser() { NSWorkspace.shared.open(URL(string: "\(apiBase)/panel/")!) }
    @objc func revealData() {
        try? FileManager.default.createDirectory(at: Runtime.home, withIntermediateDirectories: true)
        NSWorkspace.shared.activateFileViewerSelecting([Runtime.home])
    }
    @objc func openEnv() {
        guard FileManager.default.fileExists(atPath: Runtime.env.path) else { return revealData() }
        NSWorkspace.shared.open([Runtime.env], withApplicationAt: URL(fileURLWithPath: "/System/Applications/TextEdit.app"),
                                configuration: NSWorkspace.OpenConfiguration())
    }

    @objc func restartStack() {
        if let j = stack, j.running {
            restartAfterStop = true
            onPanel = false
            showLoading()
            setStatus("Servisler yeniden başlatılıyor…")
            j.stop()
        } else { start() }
    }

    // MARK: Uzak sunucu

    @objc func connectServer() {
        guard askServer() else { return }
        stack?.stop()
        stack = nil
        onPanel = false
        showLoading()
        start()
    }

    @objc func useLocal() {
        Prefs.serverURL = nil
        onPanel = false
        showLoading()
        start()
    }

    func askServer() -> Bool {
        let a = NSAlert()
        a.messageText = "Sunucuya bağlan"
        a.informativeText = "Hell Grind'in çalıştığı bilgisayarın adresini yaz (ör. http://bilgisayar-adi:8000).\n\n"
            + "Bu kipte bu Mac'teki hat kapanır; projeler, ayarlar ve bütçe sunucudadır. Panelde kullanıcı girişi yoktur: "
            + "adresi yalnızca güvendiğin kişilerle, özel bir ağ (Tailscale) üzerinden kullan."
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 340, height: 24))
        field.placeholderString = "http://sunucu-adi:8000"
        field.stringValue = Prefs.serverURL ?? ""
        a.accessoryView = field
        a.addButton(withTitle: "Bağlan")
        a.addButton(withTitle: "Vazgeç")
        a.window.initialFirstResponder = field
        guard a.runModal() == .alertFirstButtonReturn else { return false }
        var v = field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
        while v.hasSuffix("/") { v.removeLast() }
        if v.hasSuffix("/panel") { v.removeLast(6) }
        if !v.isEmpty, !v.contains("://") { v = "http://" + v }
        guard !v.isEmpty, let u = URL(string: v), u.host != nil, ["http", "https"].contains(u.scheme ?? "") else {
            alert("Adres geçersiz", "Ör. http://bilgisayar-adi:8000")
            return false
        }
        Prefs.serverURL = v
        return true
    }

    // MARK: Başlatma

    func showLoading() {
        onPanel = false
        pageReady = false
        web.loadHTMLString(loadingHTML, baseURL: nil)
    }

    func start() {
        if isRemote { return connectRemote() }
        guard stack == nil || stack?.running == false else { return }
        guard FileManager.default.isExecutableFile(atPath: Runtime.python) else {
            return fail("Uygulama eksik kurulmuş.", "Çalışma ortamı bulunamadı: \(Runtime.dir.path)")
        }
        firstRun = Runtime.isFirstRun
        setStatus(firstRun ? "İlk kurulum yapılıyor…" : "Hell Grind başlatılıyor…",
                  firstRun ? "Veritabanı ve depo bu Mac'te kuruluyor; bir iki dakika sürebilir." : "")
        log("Veri klasörü: \(Runtime.home.path)")
        let j = Job(["run"], onLine: { [weak self] in self?.stackLine($0) },
                    onExit: { [weak self] code in self?.stackExited(code) })
        stack = j
        do { try j.start() } catch {
            stack = nil
            fail("Hat başlatılamadı.", error.localizedDescription)
        }
    }

    func stackLine(_ line: String) {
        log(line)
        if line.hasPrefix("HG-STATUS ") {
            setStatus(String(line.dropFirst(10)))
        } else if line.hasPrefix("HG-READY ") {
            let url = URL(string: String(line.dropFirst(9)).trimmingCharacters(in: .whitespaces))
                ?? URL(string: nativePanel)!
            onPanel = true
            web.load(URLRequest(url: url))
            if firstRun { DispatchQueue.main.asyncAfter(deadline: .now() + 3) { self.offerImport() } }
        } else if line.hasPrefix("HG-ERROR ") {
            fail(String(line.dropFirst(9)), "Ayrıntı: Hat › Günlükler")
        }
    }

    func stackExited(_ code: Int32) {
        stack = nil
        if quitting { NSApp.reply(toApplicationShouldTerminate: true); return }
        if restartAfterStop { restartAfterStop = false; return start() }
        if isRemote { return }
        if onPanel { showLoading() }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) {
            if self.lastStatus?.contains("\"err\"") == true { return }   // HG-ERROR zaten gösterildi
            self.fail("Hat durdu (kod \(code)).", "Ayrıntı: Hat › Günlükler", [("retry", "Yeniden başlat"), ("logs", "Günlükler")])
        }
    }

    func connectRemote(waited: Int = 0) {
        setStatus("Sunucuya bağlanılıyor…", apiBase)
        var req = URLRequest(url: URL(string: "\(apiBase)/healthz")!, cachePolicy: .reloadIgnoringLocalCacheData,
                             timeoutInterval: 3)
        req.httpMethod = "GET"
        URLSession.shared.dataTask(with: req) { _, resp, _ in
            let ok = (resp as? HTTPURLResponse)?.statusCode == 200
            DispatchQueue.main.async {
                guard isRemote else { return }
                if ok {
                    self.onPanel = true
                    self.web.load(URLRequest(url: URL(string: "\(apiBase)/panel/")!))
                } else if waited >= 20 {
                    self.fail("Sunucuya ulaşılamadı.", "\(apiBase) açılmadı. Sunucu bilgisayar açık mı, Hell Grind orada "
                              + "çalışıyor mu, iki bilgisayar da aynı ağda (Tailscale) mı?",
                              [("retry", "Yeniden dene"), ("server", "Adresi değiştir"), ("local", "Bu Mac'te çalıştır")])
                } else {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 2) { self.connectRemote(waited: waited + 2) }
                }
            }
        }.resume()
    }

    func fail(_ title: String, _ detail: String, _ buttons: [(String, String)] = [("retry", "Yeniden dene"), ("logs", "Günlükler")]) {
        if onPanel { showLoading() }
        setStatus(title, detail, mode: "err", buttons: buttons)
    }

    // MARK: Docker'dan aktarım ve kalite modelleri

    func offerImport() {
        guard !Prefs.importOffered, !isRemote,
              FileManager.default.fileExists(atPath: "/Applications/Docker.app") else { return }
        Prefs.importOffered = true
        let a = NSAlert()
        a.messageText = "Docker'daki projelerini buraya aktarayım mı?"
        a.informativeText = "Daha önce Hell Grind'i Docker ile (make up) kullandıysan projelerini, videolarını ve "
            + "ayarlarını bu uygulamaya taşıyabilirim. Docker'daki veriye dokunulmaz. Sonra da Hat menüsünden yapabilirsin."
        a.addButton(withTitle: "Aktar…")
        a.addButton(withTitle: "Şimdi değil")
        if a.runModal() == .alertFirstButtonReturn { importDocker() }
    }

    @objc func importDocker() {
        guard !isRemote, stack?.running == true, onPanel else {
            return alert("Önce hat açılmalı", "Panel bu Mac'te açıldıktan sonra yeniden dene.")
        }
        guard task == nil else { return alert("Başka bir işlem sürüyor", "Bitince yeniden dene.") }
        let a = NSAlert()
        a.messageText = "Docker'daki projeleri aktar"
        a.informativeText = "1. Docker Desktop'ı aç ve repo klasöründe make up ile eski Hell Grind'i başlat.\n"
            + "2. Aktar'a bas. Veritabanı ve bütün videolar bu uygulamaya kopyalanır; Docker'daki veri değişmez.\n\n"
            + "Bu uygulamada zaten proje varsa onlar silinip Docker'dakilerle değiştirilir. Ücretli anahtarların ve "
            + "ayarların (.env) aktarılmaz: istersen .env dosyanı Hat › .env Dosyasını Aç ile kendin kopyala."
        a.addButton(withTitle: "Aktar")
        a.addButton(withTitle: "Vazgeç")
        guard a.runModal() == .alertFirstButtonReturn else { return }
        runTask(["import-docker", "--replace"], title: "Docker'daki projeler aktarılıyor", done: "Aktarım bitti",
                doneDetail: "Projelerin, videoların ve görsellerin bu uygulamada. Docker'ı artık kapatabilirsin.")
    }

    @objc func fetchModels() {
        guard !isRemote else { return }
        guard task == nil else { return alert("Başka bir işlem sürüyor", "Bitince yeniden dene.") }
        let a = NSAlert()
        a.messageText = "Kalite modellerini indir"
        a.informativeText = "Ücretli modda adayları puanlayan yerel modeller (OpenCLIP, DINOv2, yüz tanıma) ~3,6 GB "
            + "indirilir. Ücretsizdir; ücretsiz modda gerekmez. İndirme bitince hat yeniden başlatılır."
            + (Runtime.qualityModelsPresent ? "\n\nModeller zaten var gibi görünüyor; eksikler tamamlanır." : "")
        a.addButton(withTitle: "İndir")
        a.addButton(withTitle: "Vazgeç")
        guard a.runModal() == .alertFirstButtonReturn else { return }
        runTask(["fetch-models"], title: "Kalite modelleri indiriliyor", done: "Kalite modelleri hazır",
                doneDetail: "Hat yeniden başlatılıyor.") { [weak self] in self?.restartStack() }
    }

    func runTask(_ args: [String], title: String, done: String, doneDetail: String, then: (() -> Void)? = nil) {
        showLogs()
        logAppend("— \(title) —")
        var lastError: String?
        let j = Job(args, onLine: { [weak self] line in
            self?.logAppend(line)
            if line.hasPrefix("HG-ERROR ") { lastError = String(line.dropFirst(9)) }
        }, onExit: { [weak self] code in
            guard let self = self else { return }
            self.task = nil
            if code == 0 {
                self.alert(done, doneDetail)
                if self.onPanel { self.web.reload() }
                then?()
            } else {
                self.alert("\(title): başarısız", lastError ?? "Ayrıntı günlük penceresinde.")
            }
        })
        task = j
        do { try j.start() } catch { task = nil; alert("Başlatılamadı", error.localizedDescription) }
    }

    // MARK: Bekleme sayfası köprüsü

    func js(_ s: String) -> String {
        let data = try? JSONSerialization.data(withJSONObject: [s], options: [])
        let arr = data.flatMap { String(data: $0, encoding: .utf8) } ?? "[\"\"]"
        return String(arr.dropFirst().dropLast())
    }

    func setStatus(_ s: String, _ d: String = "", mode: String = "", buttons: [(String, String)] = []) {
        guard !onPanel else { return }
        let b = buttons.map { "[\(js($0.0)),\(js($0.1))]" }.joined(separator: ",")
        let call = "setStatus(\(js(s)),\(js(d)),\(js(mode)),[\(b)])"
        lastStatus = call
        if pageReady { web.evaluateJavaScript(call, completionHandler: nil) }
    }

    func log(_ line: String) {
        pendingLog += line + "\n"
        logLines.append(line)
        if logLines.count > 2000 { logLines.removeFirst(500) }
        logAppend(line)
    }

    func flushLog() {
        guard !pendingLog.isEmpty, pageReady, !onPanel else {
            if onPanel { pendingLog = "" }
            return
        }
        let s = pendingLog
        pendingLog = ""
        web.evaluateJavaScript("addLog(\(js(s)))", completionHandler: nil)
    }

    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
        guard !onPanel, let action = m.body as? String else { return }   // yalnızca bekleme sayfasından
        switch action {
        case "retry": start()
        case "logs": showLogs()
        case "server": connectServer()
        case "local": useLocal()
        default: break
        }
    }

    // MARK: Günlük penceresi

    let logAttrs: [NSAttributedString.Key: Any] = [
        .font: NSFont.monospacedSystemFont(ofSize: 11, weight: .regular),
        .foregroundColor: NSColor(white: 0.8, alpha: 1),
    ]

    func logAppend(_ line: String) {
        guard let v = logView, logWindow?.isVisible == true else { return }
        v.textStorage?.append(NSAttributedString(string: line + "\n", attributes: logAttrs))
        v.scrollToEndOfDocument(nil)
    }

    @objc func showLogs() {
        if logWindow == nil {
            let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 960, height: 560),
                             styleMask: [.titled, .closable, .resizable, .miniaturizable], backing: .buffered, defer: false)
            w.title = "Hell Grind — günlükler"
            w.isReleasedWhenClosed = false
            let scroll = NSTextView.scrollableTextView()
            let tv = scroll.documentView as! NSTextView
            tv.isEditable = false
            tv.backgroundColor = NSColor(red: 0x23 / 255.0, green: 0x23 / 255.0, blue: 0x27 / 255.0, alpha: 1)
            let box = NSView()
            let btn = NSButton(title: "Servis günlüklerini Finder'da göster", target: self, action: #selector(revealLogs))
            btn.translatesAutoresizingMaskIntoConstraints = false
            scroll.translatesAutoresizingMaskIntoConstraints = false
            box.addSubview(scroll)
            box.addSubview(btn)
            NSLayoutConstraint.activate([
                scroll.topAnchor.constraint(equalTo: box.topAnchor),
                scroll.leadingAnchor.constraint(equalTo: box.leadingAnchor),
                scroll.trailingAnchor.constraint(equalTo: box.trailingAnchor),
                btn.topAnchor.constraint(equalTo: scroll.bottomAnchor, constant: 8),
                btn.trailingAnchor.constraint(equalTo: box.trailingAnchor, constant: -12),
                btn.bottomAnchor.constraint(equalTo: box.bottomAnchor, constant: -8),
            ])
            w.contentView = box
            w.center()
            logWindow = w
            logView = tv
        }
        logView?.string = ""
        logView?.textStorage?.append(NSAttributedString(string: logLines.joined(separator: "\n") + "\n", attributes: logAttrs))
        logWindow?.makeKeyAndOrderFront(nil)
        logView?.scrollToEndOfDocument(nil)
    }

    @objc func revealLogs() {
        try? FileManager.default.createDirectory(at: Runtime.logs, withIntermediateDirectories: true)
        NSWorkspace.shared.activateFileViewerSelecting([Runtime.logs])
    }

    // MARK: WebKit: gezinme, yeni pencere, indirme, dosya seçme, uyarılar

    func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if #available(macOS 11.3, *), a.shouldPerformDownload { return decisionHandler(.download) }
        if let url = a.request.url, let host = url.host,
           !["localhost", "127.0.0.1", URL(string: apiBase)?.host ?? ""].contains(host),
           a.navigationType == .linkActivated {
            NSWorkspace.shared.open(url)   // dış bağlantılar (servis panelleri, model sayfaları) tarayıcıda
            return decisionHandler(.cancel)
        }
        decisionHandler(.allow)
    }

    func webView(_ w: WKWebView, decidePolicyFor r: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        let disp = (r.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition") ?? ""
        if #available(macOS 11.3, *), !r.canShowMIMEType || disp.lowercased().hasPrefix("attachment") {
            return decisionHandler(.download)
        }
        decisionHandler(.allow)
    }

    @available(macOS 11.3, *)
    func webView(_ w: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    @available(macOS 11.3, *)
    func webView(_ w: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    @available(macOS 11.3, *)
    func download(_ d: WKDownload, decideDestinationUsing r: URLResponse, suggestedFilename: String,
                  completionHandler: @escaping (URL?) -> Void) {
        let dir = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask)[0]
        let name = suggestedFilename.isEmpty ? "hellgrind-indirme" : suggestedFilename
        let base = (name as NSString).deletingPathExtension, ext = (name as NSString).pathExtension
        var url = dir.appendingPathComponent(name)
        var i = 2
        while FileManager.default.fileExists(atPath: url.path) {
            url = dir.appendingPathComponent(ext.isEmpty ? "\(base) (\(i))" : "\(base) (\(i)).\(ext)")
            i += 1
        }
        completionHandler(url)
    }

    @available(macOS 11.3, *)
    func downloadDidFinish(_ d: WKDownload) {
        // İndirilen dosyayı Dock'taki İndirilenler yığınında zıplat.
        if let url = d.progress.fileURL {
            DistributedNotificationCenter.default().post(name: .init("com.apple.DownloadFileFinished"), object: url.path)
        }
    }

    @available(macOS 11.3, *)
    func download(_ d: WKDownload, didFailWithError e: Error, resumeData: Data?) {
        alert("İndirme başarısız", e.localizedDescription)
    }

    func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction,
                 windowFeatures f: WKWindowFeatures) -> WKWebView? {
        if let url = a.request.url { NSWorkspace.shared.open(url) }   // "yeni sekmede aç": varsayılan tarayıcı
        return nil
    }

    func webView(_ w: WKWebView, runOpenPanelWith p: WKOpenPanelParameters, initiatedByFrame f: WKFrameInfo,
                 completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = p.allowsDirectories
        panel.allowsMultipleSelection = p.allowsMultipleSelection
        panel.beginSheetModal(for: window) { r in completionHandler(r == .OK ? panel.urls : nil) }
    }

    func webView(_ w: WKWebView, runJavaScriptAlertPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo,
                 completionHandler: @escaping () -> Void) {
        let a = NSAlert()
        a.messageText = m
        a.addButton(withTitle: "Tamam")
        a.beginSheetModal(for: window) { _ in completionHandler() }
    }

    func webView(_ w: WKWebView, runJavaScriptConfirmPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo,
                 completionHandler: @escaping (Bool) -> Void) {
        let a = NSAlert()
        a.messageText = m
        a.addButton(withTitle: "Tamam")
        a.addButton(withTitle: "Vazgeç")
        a.beginSheetModal(for: window) { r in completionHandler(r == .alertFirstButtonReturn) }
    }

    func webView(_ w: WKWebView, runJavaScriptTextInputPanelWithPrompt p: String, defaultText: String?,
                 initiatedByFrame f: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let a = NSAlert()
        a.messageText = p
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 320, height: 24))
        field.stringValue = defaultText ?? ""
        a.accessoryView = field
        a.addButton(withTitle: "Tamam")
        a.addButton(withTitle: "Vazgeç")
        a.window.initialFirstResponder = field
        a.beginSheetModal(for: window) { r in completionHandler(r == .alertFirstButtonReturn ? field.stringValue : nil) }
    }

    func webView(_ w: WKWebView, didFinish n: WKNavigation!) {
        guard !onPanel else { return }
        pageReady = true
        if let c = lastStatus { w.evaluateJavaScript(c, completionHandler: nil) }
        flushLog()
    }

    func webView(_ w: WKWebView, didFail n: WKNavigation!, withError e: Error) { panelLoadFailed(e) }
    func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) { panelLoadFailed(e) }

    func panelLoadFailed(_ e: Error) {
        let ns = e as NSError
        // İndirmeye dönüşen gezinmeler ve iptaller hata değildir.
        if ns.domain == NSURLErrorDomain && ns.code == NSURLErrorCancelled { return }
        if ns.domain == "WebKitErrorDomain" && (ns.code == 102 || ns.code == 204) { return }
        guard onPanel else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) {
            self.fail("Panel açılamadı.", e.localizedDescription,
                      [("retry", "Yeniden dene"), ("logs", "Günlükler")])
        }
    }

    func webViewWebContentProcessDidTerminate(_ w: WKWebView) { if onPanel { w.reload() } }

    func alert(_ t: String, _ m: String) {
        let a = NSAlert()
        a.messageText = t
        a.informativeText = m
        a.beginSheetModal(for: window, completionHandler: nil)
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
