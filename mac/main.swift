// Room for Mac: the same page as the website, plus what only an app can do here:
// read which way your AirPods are turned, and reach Coe.
import AppKit
import CoreMotion
import WebKit

let environment = ProcessInfo.processInfo.environment
let pageURL = URL(string: "app://room/index.html")!
/// The name the app gives Coe's server. It has to be on Coe's list of allowed sites.
let coeOrigin = "app://room"
/// Coe's website says where its server is. The override is for the build's own tests.
let coeConfig = URL(string: environment["ROOM_COE_CONFIG"] ?? "https://coe.pmcstudios.uk/coe-config.json")!

/// Hands the page its own file, so it has a fixed address and needs no network.
final class PageFiles: NSObject, WKURLSchemeHandler {
    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, url.path == "/index.html",
              let file = Bundle.main.url(forResource: "room", withExtension: "html"),
              let data = try? Data(contentsOf: file),
              let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: [
                "Content-Type": "text/html; charset=utf-8", "Content-Length": String(data.count),
              ])
        else { return task.didFailWithError(URLError(.fileDoesNotExist)) }
        task.didReceive(response)
        task.didReceive(data)
        task.didFinish()
    }
    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

/// Which way your head is turned, from the motion sensors in AirPods.
final class Head: NSObject, CMHeadphoneMotionManagerDelegate {
    private let motion = CMHeadphoneMotionManager()
    private var front: Double?
    private var last = 0.0
    private var wanted = false
    var tell: (String, Double) -> Void = { _, _ in }

    override init() {
        super.init()
        motion.delegate = self
    }

    private var refused: Bool {
        let status = CMHeadphoneMotionManager.authorizationStatus()
        return status == .denied || status == .restricted
    }

    func start() {
        if refused { return tell("denied", 0) }
        wanted = true
        front = nil
        tell("waiting", 0)
        listen()
    }

    private func listen() {
        motion.startDeviceMotionUpdates(to: .main) { [weak self] data, _ in
            guard let self, self.wanted else { return }
            guard let data else {
                if self.refused {
                    self.stop()
                    self.tell("denied", 0)
                }
                return
            }
            self.last = data.attitude.yaw
            let zero = self.front ?? self.last
            self.front = zero
            // Turning to your left makes the sensor's angle grow. Room counts turning right as positive.
            let turned = self.last - zero
            self.tell("on", -atan2(sin(turned), cos(turned)))
        }
    }

    func stop() {
        wanted = false
        motion.stopDeviceMotionUpdates()
    }

    func recentre() { front = last }

    func headphoneMotionManagerDidConnect(_ manager: CMHeadphoneMotionManager) {
        DispatchQueue.main.async {
            guard self.wanted else { return }
            self.motion.stopDeviceMotionUpdates()
            self.listen()
        }
    }

    func headphoneMotionManagerDidDisconnect(_ manager: CMHeadphoneMotionManager) {
        DispatchQueue.main.async {
            guard self.wanted else { return }
            self.front = nil
            self.tell("waiting", 0)
        }
    }
}

/// Asks Coe's server. Status 0 means it was not reached.
func askCoe(_ path: String, sound: Data?) async -> [String: Any] {
    do {
        let (config, _) = try await URLSession.shared.data(from: coeConfig)
        guard let root = try JSONSerialization.jsonObject(with: config) as? [String: Any],
              let server = root["server"] as? String, let base = URL(string: server),
              base.scheme == "https" || environment["ROOM_COE_CONFIG"] != nil
        else { return ["status": 0] }
        var request = URLRequest(url: base.appendingPathComponent(path))
        request.timeoutInterval = 90
        request.setValue(coeOrigin, forHTTPHeaderField: "Origin")
        if let sound {
            request.httpMethod = "POST"
            request.setValue("audio/wav", forHTTPHeaderField: "Content-Type")
            request.httpBody = sound
        }
        let (data, response) = try await URLSession.shared.data(for: request)
        let body: Any = (try? JSONSerialization.jsonObject(with: data)) ?? NSNull()
        return ["status": (response as? HTTPURLResponse)?.statusCode ?? 0, "body": body]
    } catch {
        return ["status": 0]
    }
}

@MainActor
final class Room: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandlerWithReply {
    private var window: NSWindow!
    private var web: WKWebView!
    private let head = Head()
    private var tested = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(PageFiles(), forURLScheme: "app")
        config.mediaTypesRequiringUserActionForPlayback = []
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "room")
        web = WKWebView(frame: NSRect(x: 0, y: 0, width: 1280, height: 800), configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self

        window = NSWindow(contentRect: web.frame, styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        window.title = "Room"
        window.contentMinSize = NSSize(width: 900, height: 640)
        window.contentView = web
        window.center()
        window.setFrameAutosaveName("main")
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)

        head.tell = { [weak self] state, yaw in
            guard yaw.isFinite else { return }
            self?.web.evaluateJavaScript("window.dispatchEvent(new CustomEvent('room-head',{detail:{state:'\(state)',yaw:\(yaw)}}))", completionHandler: nil)
        }
        web.load(URLRequest(url: pageURL))
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    // The page asks the Mac for things here.
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) async -> (Any?, String?) {
        guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.protocol == "app",
              let body = message.body as? [String: Any], let what = body["do"] as? String
        else { return (nil, "not allowed") }
        switch what {
        case "headStart": head.start()
        case "headStop": head.stop()
        case "front": head.recentre()
        case "coeCheck": return (await askCoe("me", sound: nil), nil)
        case "coeHear":
            guard let text = body["audio"] as? String, let sound = Data(base64Encoded: text), sound.count <= 3_200_000
            else { return (nil, "bad sound") }
            return (await askCoe("hear", sound: sound), nil)
        default: return (nil, "unknown")
        }
        return (true, nil)
    }

    // "Add parts" opens the usual Mac file picker.
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo) async -> [URL]? {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = false
        return await panel.beginSheetModal(for: window) == .OK ? panel.urls : nil
    }

    // Nothing but the app's own page is ever shown.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        action.request.url?.scheme == "app" ? .allow : .cancel
    }

    // MARK: The build's own tests

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        let arguments = CommandLine.arguments
        guard !tested, arguments.count > 2, ["--selftest", "--snapshot"].contains(arguments[1]) else { return }
        tested = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 240) { print("TIMEOUT"); exit(2) }
        Task { @MainActor in
            do {
                if arguments[1] == "--selftest" { try await selftest(harness: arguments[2]) } else { try await snapshot(to: arguments[2]) }
                exit(0)
            } catch {
                print("FAILED \(error)")
                exit(1)
            }
        }
    }

    private func script(_ body: String) async throws -> Any? {
        try await web.callAsyncJavaScript(body, arguments: [:], in: nil, contentWorld: .page)
    }

    /// Runs the sound checks in the same web engine the app uses, then tries the line to the Mac.
    private func selftest(harness: String) async throws {
        _ = try await script(try String(contentsOfFile: harness, encoding: .utf8) + "\nreturn true")
        let sound = try await script("return JSON.stringify(await window.measure())")
        print("SOUND \(sound as? String ?? "null")")
        let link = try await script("""
            const mac = window.webkit.messageHandlers.room;
            const states = [];
            window.addEventListener('room-head', (e) => states.push(e.detail.state));
            const me = await mac.postMessage({ do: 'coeCheck' });
            const hear = await mac.postMessage({ do: 'coeHear', audio: btoa('RIFF0000WAVE') });
            await mac.postMessage({ do: 'headStart' });
            await new Promise((done) => setTimeout(done, 3000));
            await mac.postMessage({ do: 'headStop' });
            return JSON.stringify({ page: location.href, me, hear, states });
            """)
        print("LINK \(link as? String ?? "null")")
        // Then the screen itself, with the test tune open.
        let screen = try await script(openTune + """
            const text = (s) => document.querySelector(s)?.textContent ?? '';
            return JSON.stringify({
              parts: document.querySelectorAll('.part').length,
              drawn: !!document.querySelector('canvas') && !document.body.textContent.includes('cannot draw'),
              webgl: !!document.createElement('canvas').getContext('webgl2'),
              airpods: !!document.querySelector('[aria-labelledby="air"]'),
              coe: text('.coe-box [role="status"]'),
            })
            """)
        print("SCREEN \(screen as? String ?? "null")")
    }

    private let openTune = """
        const wait = (ms) => new Promise((done) => setTimeout(done, ms));
        await wait(500);
        [...document.querySelectorAll('button')].find((b) => b.textContent === 'Try a test tune').click();
        for (let i = 0; i < 300 && !document.querySelector('.transport'); i++) await wait(200);
        await wait(2000);

        """

    /// Takes a picture of the running app with the test tune open.
    private func snapshot(to path: String) async throws {
        _ = try await script(openTune + "return true")
        let image = try await web.takeSnapshot(configuration: nil)
        guard let tiff = image.tiffRepresentation, let bitmap = NSBitmapImageRep(data: tiff),
              let png = bitmap.representation(using: .png, properties: [:])
        else { throw CocoaError(.fileWriteUnknown) }
        try png.write(to: URL(fileURLWithPath: path))
    }
}

/// The menus a Mac app is expected to have, so that Quit, Copy and Select All work.
@MainActor func menus() -> NSMenu {
    let bar = NSMenu()
    func add(_ title: String, _ items: [(String, Selector?, String)]) {
        let holder = NSMenuItem()
        let menu = NSMenu(title: title)
        for (name, action, key) in items {
            if name.isEmpty { menu.addItem(.separator()) } else { menu.addItem(withTitle: name, action: action, keyEquivalent: key) }
        }
        holder.submenu = menu
        bar.addItem(holder)
    }
    add("Room", [("Hide Room", #selector(NSApplication.hide(_:)), "h"), ("", nil, ""), ("Quit Room", #selector(NSApplication.terminate(_:)), "q")])
    add("Edit", [("Cut", #selector(NSText.cut(_:)), "x"), ("Copy", #selector(NSText.copy(_:)), "c"),
                 ("Paste", #selector(NSText.paste(_:)), "v"), ("Select All", #selector(NSText.selectAll(_:)), "a")])
    add("Window", [("Minimise", #selector(NSWindow.performMiniaturize(_:)), "m"), ("Close", #selector(NSWindow.performClose(_:)), "w")])
    return bar
}

setbuf(stdout, nil)
MainActor.assumeIsolated {
    let app = NSApplication.shared
    let room = Room()
    app.delegate = room
    app.setActivationPolicy(.regular)
    app.mainMenu = menus()
    // The app only holds its delegate weakly, so it is kept alive here for as long as the app runs.
    withExtendedLifetime(room) { app.run() }
}
