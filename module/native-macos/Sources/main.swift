import AppKit
import Foundation
import Photos
import WebKit

private final class PhotoWindow: NSWindow {
    override var canBecomeKey: Bool { true }
}

final class WorkspaceView: WKWebView, NSDraggingSource {
    var dropFiles: (([String], [String], NSPoint, Bool) -> Void)?
    var dragMoved: ((NSPoint?, Bool) -> Void)?
    private var dragFolders: [String] = []
    private let dropTypes: [NSPasteboard.PasteboardType] = [.fileURL]

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    func configureDrop() { registerForDraggedTypes(dropTypes) }

    private func draggedFiles(_ sender: NSDraggingInfo) -> [URL] {
        sender.draggingPasteboard.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []
    }

    private func dropPoint(_ sender: NSDraggingInfo) -> NSPoint {
        let point = convert(sender.draggingLocation, from: nil)
        return NSPoint(x: point.x, y: isFlipped ? point.y : bounds.height - point.y)
    }

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        dragFolders = draggedFiles(sender).map(\.path).filter { path in
            var directory: ObjCBool = false
            return FileManager.default.fileExists(atPath: path, isDirectory: &directory) && directory.boolValue
        }
        return draggingUpdated(sender)
    }

    override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation {
        if dropFiles != nil, sender.draggingPasteboard.canReadObject(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) {
            dragMoved?(dropPoint(sender), !dragFolders.isEmpty)
            return (sender.draggingSource as? WorkspaceView) === self && NSEvent.modifierFlags.contains(.command) ? .move : .copy
        }
        return super.draggingEntered(sender)
    }

    override func draggingExited(_ sender: NSDraggingInfo?) {
        dragMoved?(nil, false)
        super.draggingExited(sender)
    }

    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        let files = draggedFiles(sender).map(\.path)
        guard let dropFiles, !files.isEmpty else { return super.performDragOperation(sender) }
        dragMoved?(nil, false)
        dropFiles(files, dragFolders, dropPoint(sender),
                  (sender.draggingSource as? WorkspaceView) === self && NSEvent.modifierFlags.contains(.command))
        return true
    }

    func drag(_ paths: [String], event: NSEvent) {
        let point = convert(event.locationInWindow, from: nil)
        let items = paths.map { path in
            let url = URL(fileURLWithPath: path)
            let item = NSDraggingItem(pasteboardWriter: url as NSURL)
            let icon = NSWorkspace.shared.icon(forFile: path)
            item.setDraggingFrame(NSRect(x: point.x - 18, y: point.y - 18, width: 36, height: 36), contents: icon)
            return item
        }
        guard !items.isEmpty else { return }
        beginDraggingSession(with: items, event: event, source: self)
    }

    func draggingSession(_ session: NSDraggingSession, sourceOperationMaskFor context: NSDraggingContext) -> NSDragOperation {
        context == .withinApplication ? [.copy, .move] : .copy
    }
}

final class Workspace: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandlerWithReply, WKURLSchemeHandler, WKDownloadDelegate {
    private let name = Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String ?? ProcessInfo.processInfo.processName
    private let address = URL(string: "nystem-workspace://local/index.html")!
    private let manager = ManagerProcess()
    private let menuBarStatus = MenuBarStatus()
    private let activityAutoRefreshPreference = "activityAutoRefresh"
    private let thumbnailSizePreference = "thumbnailSize"
    private let fileFavoritesPreference = "fileFavorites"
    private var workspaceFrame: WKFrameInfo?
    private var photoLibrary: PHFetchResult<PHAsset>?
    private var photoLibraryEpoch: Int?
    private var managerLogOpen = false
    private var terminating = false
    private var relaunching = false
    private var activityTimer: Timer?
    private var activitySamplePending = false
    private var showDashboardWhenReady = false
    private let reads = DispatchQueue(label: "nystem.workspace.reads", qos: .userInitiated, attributes: .concurrent)
    private let processIcons = DispatchQueue(label: "nystem.workspace.processIcons", qos: .utility)
    private let writes = DispatchQueue(label: "nystem.workspace.writes", qos: .userInitiated)
    private var window: NSWindow!
    private var view: WorkspaceView!
    private var directoryWatches: [String: DispatchSourceFileSystemObject] = [:]
    private var dragPaths: [String] = []
    private var dragPoint: NSPoint?
    private var windowDragEvent: NSEvent?
    private var windowDragStart: (pointer: NSPoint, origin: NSPoint)?
    private var cutClipboard: Int?
    private var eventMonitor: Any?
    private var confirmedHome = false
    private var navigationError: String?
    private var photoPreviewOpen = false
    private var photoWindow: PhotoWindow?

    func applicationDidFinishLaunching(_ notification: Notification) {
        do { try makeManagerDirectory() }
        catch { NSLog("native-macos: Could not create workspace storage: %@", error.localizedDescription) }
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.setURLSchemeHandler(self, forURLScheme: address.scheme!)
        configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "workspace")
        configuration.userContentController.addScriptMessageHandler(self, contentWorld: .defaultClient, name: "dashboardTools")

        view = WorkspaceView(frame: .zero, configuration: configuration)
        view.uiDelegate = self
        view.navigationDelegate = self
        view.allowsBackForwardNavigationGestures = true
        view.underPageBackgroundColor = NSColor(srgbRed: 0.07, green: 0.10, blue: 0.14, alpha: 1)
        view.configureDrop()
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1240, height: 820),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
        window.title = name
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.delegate = self
        window.isMovable = true
        window.collectionBehavior = .fullScreenPrimary
        window.contentMinSize = NSSize(width: 640, height: 420)
        window.setFrameAutosaveName("NystemWorkspace")
        window.contentView = view
        placeWindowButtons()
        window.makeKeyAndOrderFront(nil)
        NSApp.setActivationPolicy(.regular)
        for notification in [NSWorkspace.didMountNotification, NSWorkspace.didUnmountNotification, NSWorkspace.didRenameVolumeNotification] {
            NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(volumesChanged), name: notification, object: nil)
        }
        if let url = Bundle.main.url(forResource: "dock-logo", withExtension: "png"),
           let logo = NSImage(contentsOf: url) {
            NSApp.applicationIconImage = logo
        }
        NSApp.activate(ignoringOtherApps: true)

        eventMonitor = NSEvent.addLocalMonitorForEvents(matching: [.keyDown, .leftMouseDown, .leftMouseDragged, .leftMouseUp]) { [weak self] event in
            guard let self else { return event }
            if event.type == .keyDown {
                guard self.view.window?.isKeyWindow == true, self.photoPreviewOpen, self.workspaceFrame != nil,
                      event.modifierFlags.intersection([.command, .control, .option]).isEmpty else { return event }
                switch event.charactersIgnoringModifiers?.unicodeScalars.first?.value {
                case UInt32(NSLeftArrowFunctionKey):
                    self.notify("photoPreviewArrow", detail: "previous")
                case UInt32(NSRightArrowFunctionKey):
                    self.notify("photoPreviewArrow", detail: "next")
                default:
                    return event
                }
                return nil
            }
            guard event.window === self.window else { return event }
            if event.type == .leftMouseDown {
                self.dragPaths = []
                self.windowDragEvent = nil
                self.windowDragStart = nil
                if event.modifierFlags.contains([.option, .command]) {
                    self.window.performDrag(with: event)
                    return nil
                }
                self.dragWindowFromTop(with: event)
            }
            if event.type == .leftMouseUp {
                self.windowDragEvent = nil
                self.windowDragStart = nil
                self.dragPaths = []
            }
            guard event.type == .leftMouseDragged else { return event }
            if let start = self.windowDragStart {
                let pointer = NSEvent.mouseLocation
                self.window.setFrameOrigin(NSPoint(x: start.origin.x + pointer.x - start.pointer.x,
                    y: start.origin.y + pointer.y - start.pointer.y))
                return nil
            }
            guard self.workspaceFrame != nil, !self.dragPaths.isEmpty else { return event }
            let paths = self.dragPaths
            self.dragPaths = []
            self.view.drag(paths, event: event)
            return nil
        }

        let menu = NSMenu()
        let app = NSMenuItem()
        let actions = NSMenu()
        actions.addItem(withTitle: name, action: #selector(dashboardAction), keyEquivalent: "2").target = self
        actions.addItem(withTitle: "Back", action: #selector(backAction), keyEquivalent: "[").target = self
        actions.addItem(withTitle: "Forward", action: #selector(forwardAction), keyEquivalent: "]").target = self
        actions.addItem(withTitle: "Reload", action: #selector(reloadAction), keyEquivalent: "r").target = self
        actions.addItem(.separator())
        menuBarStatus.install()
        actions.addItem(withTitle: "Quit \(name)", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        menu.addItem(app)
        app.submenu = actions
        let file = NSMenuItem()
        let fileMenu = NSMenu(title: "File")
        fileMenu.addItem(withTitle: "Restart Server", action: #selector(restartAction), keyEquivalent: "").target = self
        fileMenu.addItem(withTitle: "Restart App", action: #selector(restartAppAction), keyEquivalent: "").target = self
        menu.addItem(file)
        file.submenu = fileMenu
        let edit = NSMenuItem()
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        menu.addItem(edit)
        edit.submenu = editMenu
        let windowItem = NSMenuItem()
        let windowMenu = NSMenu(title: "Window")
        windowMenu.addItem(withTitle: "Close", action: #selector(closeWindow), keyEquivalent: "w").target = self
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.miniaturize(_:)), keyEquivalent: "m").target = window
        windowMenu.addItem(withTitle: "Zoom", action: #selector(NSWindow.zoom(_:)), keyEquivalent: "").target = window
        let fullScreen = windowMenu.addItem(withTitle: "Toggle Full Screen", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        fullScreen.keyEquivalentModifierMask = [.control, .command]
        fullScreen.target = window
        menu.addItem(windowItem)
        windowItem.submenu = windowMenu
        NSApp.windowsMenu = windowMenu
        NSApp.mainMenu = menu
        manager.changed = { [weak self] in
            guard let self else { return }
            self.notify("managerChanged")
            if self.managerLogOpen && self.isDashboard(self.view.url) {
                self.view.callAsyncJavaScript("window.updateManagerLog?.(snapshot)", arguments: ["snapshot": self.manager.dashboardLog],
                    in: nil, in: .defaultClient, completionHandler: nil)
            }
            if !self.terminating && self.manager.status.hasPrefix("Stopped") && self.isDashboard(self.view.url) {
                self.homeAction()
            }
            if self.showDashboardWhenReady && self.manager.status == "Running" {
                self.showDashboardWhenReady = false
                self.dashboardAction()
            }
        }
        showDashboardWhenReady = true
        manager.start()
        if manager.status == "Starting" { homeAction() }
        else { dashboardAction() }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard manager.pid != 0 else { return .terminateNow }
        terminating = true
        showDashboardWhenReady = false
        manager.stop { sender.reply(toApplicationShouldTerminate: true) }
        return .terminateLater
    }

    func applicationWillTerminate(_ notification: Notification) {
        guard relaunching else { return }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/bin/sh")
        process.arguments = ["-c", "while kill -0 \"$0\" 2>/dev/null; do sleep 0.1; done; exec /usr/bin/open \"$1\"",
            String(ProcessInfo.processInfo.processIdentifier), Bundle.main.bundlePath]
        do { try process.run() }
        catch { NSLog("native-macos: Could not reopen the app: %@", error.localizedDescription) }
    }

    private var isHome: Bool { view.url == address }
    private var dashboardURL: URL? { clientAddress(managerPath()).flatMap(URL.init(string:)) }

    private func isDashboard(_ url: URL?) -> Bool {
        guard let url, let dashboardURL else { return false }
        return url.scheme == dashboardURL.scheme && url.host == dashboardURL.host && url.port == dashboardURL.port
    }

    private func dragWindowFromTop(with event: NSEvent) {
        guard !window.styleMask.contains(.fullScreen),
              window.contentView?.superview?.hitTest(event.locationInWindow)?.isDescendant(of: view) == true else { return }
        let point = view.convert(event.locationInWindow, from: nil)
        let x = point.x / view.pageZoom
        let y = (view.isFlipped ? point.y : view.bounds.maxY - point.y) / view.pageZoom
        guard x >= 0, y >= 0, y < 36, let page = view.url else { return }
        let macTools = isHome
        guard macTools || isDashboard(page) else { return }
        windowDragEvent = event
        let pointer = window.convertPoint(toScreen: event.locationInWindow)
        let origin = window.frame.origin
        Task {
            let draggable = try? await view.callAsyncJavaScript("""
                const target = document.elementFromPoint(x, y);
                if (!target || (macTools && !target.closest("header, #workspace-menu"))) return false;
                if (target.closest('a, button, input, textarea, select, label, summary, [tabindex], [contenteditable], [draggable="true"], [role="button"], [role="link"], [role="separator"]')) return false;
                return getComputedStyle(target).cursor !== "pointer";
                """, arguments: ["x": x, "y": y, "macTools": macTools], in: nil, contentWorld: .defaultClient)
            guard windowDragEvent === event, view.url == page, draggable as? Bool == true else { return }
            windowDragEvent = nil
            windowDragStart = (pointer: pointer, origin: origin)
        }
    }

    private func placeWindowButtons() {
        let buttons = [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton].compactMap(window.standardWindowButton)
        guard !window.styleMask.contains(.fullScreen), let titlebar = buttons.first?.superview?.superview else { return }
        titlebar.frame = NSRect(x: 0, y: window.frame.height - 36, width: window.frame.width, height: 36)
        for (index, button) in buttons.enumerated() {
            button.setFrameOrigin(NSPoint(x: 16 + CGFloat(index) * (button.frame.width + 6), y: (36 - button.frame.height) / 2))
        }
    }

    func windowDidResize(_ notification: Notification) { placeWindowButtons() }

    @objc func closeWindow() { window.close() }

    @objc func homeAction() {
        confirmedHome = true
        view.load(URLRequest(url: address))
    }
    @objc func dashboardAction() {
        guard let url = dashboardURL else { homeAction(); return }
        if view.url != url { view.load(URLRequest(url: url)) }
    }
    @objc func backAction() {
        confirmedHome = view.backForwardList.backItem?.url == address
        view.goBack()
    }
    @objc func forwardAction() {
        confirmedHome = view.backForwardList.forwardItem?.url == address
        view.goForward()
    }
    @objc func restartAction() {
        showDashboardWhenReady = true
        manager.restartServer()
    }
    @objc func restartAppAction() {
        relaunching = true
        NSApp.terminate(nil)
    }
    @objc func reloadAction() {
        confirmedHome = isHome
        view.reload()
    }

    private func notify(_ name: String, detail: Any = "") {
        guard let workspaceFrame else { return }
        view.callAsyncJavaScript("window.dispatchEvent(new CustomEvent(name, { detail }))",
            arguments: ["name": name, "detail": detail],
            in: workspaceFrame, in: .page, completionHandler: nil)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if url.scheme == address.scheme {
            let allow = action.targetFrame?.isMainFrame == true && url == address
                && (isHome || confirmedHome || action.navigationType == .backForward)
            confirmedHome = false
            decisionHandler(allow ? .allow : .cancel)
        } else if action.shouldPerformDownload {
            decisionHandler(.download)
        } else if action.navigationType == .linkActivated, action.targetFrame?.isMainFrame != false,
                  ["http", "https", "mailto"].contains(url.scheme ?? ""), !isDashboard(url) {
            NSWorkspace.shared.open(url)
            decisionHandler(.cancel)
        } else {
            decisionHandler(["http", "https", "about", "blob", "data"].contains(url.scheme ?? "") ? .allow : .cancel)
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if isHome {
            if let navigationError {
                self.navigationError = nil
                Task {
                    _ = try? await view.callAsyncJavaScript("window.showNavigationError(message)",
                        arguments: ["message": navigationError], in: nil, contentWorld: .page)
                }
            }
        } else if isDashboard(view.url),
                  let script = Bundle.main.url(forResource: "dashboard-tools", withExtension: "js") {
            do {
                let directory = managerPath()
                view.callAsyncJavaScript(try String(contentsOf: script, encoding: .utf8),
                    arguments: ["managerPaths": [directory.path, directory.resolvingSymlinksInPath().path]],
                    in: nil, in: .defaultClient) { result in
                    if case .failure(let error) = result {
                        NSLog("native-macos: Could not add Mac Tools to the dashboard: %@", error.localizedDescription)
                    }
                }
            } catch { NSLog("native-macos: Could not load Mac Tools: %@", error.localizedDescription) }
        }
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        closeWorkspace()
        managerLogOpen = false
    }

    private func closeWorkspace() {
        if photoPreviewOpen { setPhotoPreview(false) }
        workspaceFrame = nil
        photoLibrary = nil
        photoLibraryEpoch = nil
        view.dropFiles = nil
        view.dragMoved = nil
        dragPoint = nil
        dragPaths = []
        for watch in directoryWatches.values { watch.cancel() }
        directoryWatches.removeAll()
        setActivityOpen(false)
    }

    @objc private func volumesChanged(_ notification: Notification) {
        notify("volumesChanged")
    }

    private func setPhotoPreview(_ open: Bool) {
        photoPreviewOpen = open
        if open, photoWindow == nil, !window.styleMask.contains(.fullScreen), let screen = window.screen {
            let photoWindow = PhotoWindow(contentRect: screen.frame, styleMask: .borderless, backing: .buffered, defer: false)
            photoWindow.isReleasedWhenClosed = false
            photoWindow.animationBehavior = .none
            photoWindow.backgroundColor = .black
            self.photoWindow = photoWindow
            window.contentView = NSView()
            view.frame = NSRect(x: 0, y: 0, width: screen.frame.width, height: screen.frame.height - screen.safeAreaInsets.top)
            photoWindow.contentView?.addSubview(view)
            NSApp.presentationOptions = [.hideDock, .hideMenuBar]
            photoWindow.makeKeyAndOrderFront(nil)
            photoWindow.makeFirstResponder(view)
        } else if !open, let photoWindow {
            self.photoWindow = nil
            window.contentView = view
            placeWindowButtons()
            window.makeKeyAndOrderFront(nil)
            window.makeFirstResponder(view)
            photoWindow.orderOut(nil)
            NSApp.presentationOptions = []
        }
    }

    func windowWillEnterFullScreen(_ notification: Notification) {
        guard photoPreviewOpen else { return }
        setPhotoPreview(false)
        notify("photoFullScreenEnded")
    }

    func windowDidExitFullScreen(_ notification: Notification) { placeWindowButtons() }

    private func setWorkspaceFrame(_ frame: WKFrameInfo) {
        workspaceFrame = frame
        guard !isHome else { return }
        view.dragMoved = { [weak self] point, folders in
            guard let self, point != self.dragPoint else { return }
            self.dragPoint = point
            self.notify("workspaceDrag", detail: ["folders": folders, "x": Double(point?.x ?? -1) / self.view.pageZoom,
                "y": Double(point?.y ?? -1) / self.view.pageZoom])
        }
        view.dropFiles = { [weak self] files, folders, point, move in
            guard let self else { return }
            self.notify("workspaceDrop", detail: ["files": files, "folders": folders, "x": Double(point.x) / self.view.pageZoom,
                "y": Double(point.y) / self.view.pageZoom, "move": move])
        }
    }

    private func setActivityOpen(_ open: Bool) {
        if !open {
            activityTimer?.invalidate()
            activityTimer = nil
        } else if activityTimer == nil {
            let timer = Timer(timeInterval: 2, repeats: true) { [weak self] timer in
                guard let self, self.workspaceFrame != nil, self.window.isVisible, !self.window.isMiniaturized,
                      !self.activitySamplePending else { return }
                self.activitySamplePending = true
                self.reads.async {
                    let result = Result { try processes() }
                    DispatchQueue.main.async {
                        self.activitySamplePending = false
                        guard self.activityTimer === timer else { return }
                        switch result {
                        case .success(let processes):
                            self.notify("activityChanged", detail: processes)
                        case .failure(let error):
                            NSLog("native-macos: Could not sample processes: %@", error.localizedDescription)
                        }
                    }
                }
            }
            activityTimer = timer
            RunLoop.main.add(timer, forMode: .common)
        }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let failure = error as NSError
        guard navigationError == nil, failure.domain != NSURLErrorDomain || failure.code != NSURLErrorCancelled else { return }
        navigationError = failure.localizedDescription
        homeAction()
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if action.targetFrame == nil, let url = action.request.url, url.scheme != address.scheme {
            if isDashboard(url) { webView.load(action.request) } else { NSWorkspace.shared.open(url) }
        }
        return nil
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(response.canShowMIMEType ? .allow : .download)
    }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let downloads = home.appendingPathComponent("Downloads")
        let name = URL(fileURLWithPath: suggestedFilename).lastPathComponent
        var target = downloads.appendingPathComponent(name)
        var count = 2
        while FileManager.default.fileExists(atPath: target.path) {
            target = downloads.appendingPathComponent("\(count)-\(name)")
            count += 1
        }
        completionHandler(target)
    }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        let resources: [String: String] = ["/index.html": "text/html", "/workspace.css": "text/css",
                                           "/workspace.js": "text/javascript", "/logo.png": "image/png", "/openai.png": "image/png"]
        guard let url = task.request.url, url.host == address.host, let mime = resources[url.path],
              let file = Bundle.main.resourceURL?.appendingPathComponent(url.lastPathComponent),
              let data = try? Data(contentsOf: file) else {
            task.didFailWithError(URLError(.resourceUnavailable))
            return
        }
        task.didReceive(URLResponse(url: url, mimeType: mime, expectedContentLength: data.count,
            textEncodingName: mime == "image/png" ? nil : "utf-8"))
        task.didReceive(data)
        task.didFinish()
    }
    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        if message.name == "dashboardTools" {
            guard message.frameInfo.isMainFrame, isDashboard(message.frameInfo.request.url), isDashboard(view.url),
                  let page = message.body as? String else { replyHandler(nil, "Dashboard access denied."); return }
            if page == "managerLog" {
                managerLogOpen = true
                replyHandler(manager.dashboardLog, nil)
                return
            }
            if page == "closeManagerLog" {
                managerLogOpen = false
                replyHandler(true, nil)
                return
            }
            replyHandler(nil, "Unknown Mac tool.")
            return
        }
        let frame = message.frameInfo
        guard frame.isMainFrame, isHome ? frame.request.url == address : isDashboard(frame.request.url) && isDashboard(view.url),
              let body = message.body as? [String: Any],
              let command = body["command"] as? String else { replyHandler(nil, "Workspace access denied."); return }
        if command == "bootstrap" { setWorkspaceFrame(frame) }
        do {
            try perform(command, body, replyHandler)
        } catch { replyHandler(nil, error.localizedDescription) }
    }

    private func perform(_ command: String, _ body: [String: Any], _ reply: @escaping (Any?, String?) -> Void) throws {
        let path = body["path"] as? String ?? ""
        let items = body["items"] as? [String] ?? []
        switch command {
        case "bootstrap":
            let projects = managerPath().deletingLastPathComponent()
            let cloud = home.appendingPathComponent("Library/Mobile Documents/com~apple~CloudDocs")
            var config: [String: Any] = ["name": name, "home": home.path, "projects": projects.path,
                "address": clientAddress(managerPath()) ?? "", "volumes": mountedFileVolumes(),
                "activityAutoRefresh": UserDefaults.standard.object(forKey: activityAutoRefreshPreference) as? Bool ?? true,
                "thumbnailSize": UserDefaults.standard.object(forKey: thumbnailSizePreference) as? Int ?? 128]
            config["favorites"] = UserDefaults.standard.stringArray(forKey: fileFavoritesPreference)
            if FileManager.default.fileExists(atPath: cloud.path) { config["cloud"] = cloud.path }
            reply(config, nil)
            return
        case "close":
            closeWorkspace()
        case "fileFavorites":
            UserDefaults.standard.set(try items.map { try itemURL($0).path }, forKey: fileFavoritesPreference)
        case "thumbnailSize":
            UserDefaults.standard.set(body["size"] as? Int, forKey: thumbnailSizePreference)
        case "volumes":
            reply(mountedFileVolumes(), nil)
            return
        case "eject":
            guard mountedFileVolumes().contains(where: { $0["path"] as? String == path && $0["ejectable"] as? Bool == true }) else {
                throw messageError("Select an ejectable drive.")
            }
            try NSWorkspace.shared.unmountAndEjectDevice(at: itemURL(path))
        case "photoPreview":
            setPhotoPreview(body["open"] as? Bool == true)
        case "managerState":
            reply(manager.snapshot, nil)
            return
        case "start":
            showDashboardWhenReady = true
            manager.start()
        case "stop":
            showDashboardWhenReady = false
            manager.stop()
        case "restart":
            restartAction()
        case "open":
            NSWorkspace.shared.open(try itemURL(path))
        case "reveal":
            NSWorkspace.shared.activateFileViewerSelecting(try items.map(itemURL))
        case "activityMonitor":
            NSWorkspace.shared.open(URL(fileURLWithPath: "/System/Applications/Utilities/Activity Monitor.app"))
        case "activityOpen":
            if let autoRefresh = body["autoRefresh"] as? Bool {
                UserDefaults.standard.set(autoRefresh, forKey: activityAutoRefreshPreference)
            }
            setActivityOpen(body["open"] as? Bool == true)
        case "copy":
            let urls = try items.map { try itemURL($0) as NSURL }
            guard !urls.isEmpty else { break }
            NSPasteboard.general.clearContents()
            NSPasteboard.general.writeObjects(urls)
            cutClipboard = body["move"] as? Bool == true ? NSPasteboard.general.changeCount : nil
        case "paste":
            let urls = NSPasteboard.general.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []
            let move = NSPasteboard.general.changeCount == cutClipboard
            cutClipboard = nil
            try perform("transfer", ["path": path, "items": urls.map(\.path), "move": move], reply)
            return
        case "drag":
            dragPaths = items
        case "watch":
            let paths = Set(items)
            for path in directoryWatches.keys where !paths.contains(path) {
                directoryWatches.removeValue(forKey: path)?.cancel()
            }
            for path in paths where directoryWatches[path] == nil {
                directoryWatches[path] = try watchFiles(itemURL(path)) { [weak self] in
                    self?.notify("directoryChanged", detail: path)
                }
            }
        case "navigate":
            guard let url = URL(string: path), ["http", "https"].contains(url.scheme ?? ""), url.host != nil else {
                throw messageError("A project URL must use HTTP or HTTPS.")
            }
            view.load(URLRequest(url: url))
        case "library":
            let offset = body["offset"] as? Int ?? 0
            let epoch = body["epoch"] as? Int
            let frame = workspaceFrame
            if offset == 0 { photoLibraryEpoch = epoch }
            Task { @MainActor in
                do {
                    if offset == 0 {
                        let assets = try await fetchPhotoLibrary(search: body["search"] as? String ?? "")
                        guard workspaceFrame === frame, photoLibraryEpoch == epoch else {
                            reply(nil, "Photos library was reopened.")
                            return
                        }
                        photoLibrary = assets
                    }
                    guard photoLibraryEpoch == epoch, let photoLibrary else {
                        reply(nil, "Photos library was reopened.")
                        return
                    }
                    reply(libraryAssets(photoLibrary, offset: offset), nil)
                } catch {
                    NSLog("native-macos: Could not read Photos library: %@", error.localizedDescription)
                    reply(nil, error.localizedDescription)
                }
            }
            return
        case "libraryMonths":
            guard let photoLibrary, photoLibraryEpoch == body["epoch"] as? Int else {
                throw messageError("Photos library was reopened.")
            }
            Task { @MainActor in reply(await libraryMonths(photoLibrary), nil) }
            return
        case "pdfPage":
            Task {
                do {
                    reply(try await pdfPage(path, index: body["page"] as? Int ?? 0, size: CGFloat(body["size"] as? Int ?? 2400)), nil)
                } catch { reply(nil, error.localizedDescription) }
            }
            return
        case "thumbnail", "libraryThumbnail":
            Task {
                do {
                    if command == "thumbnail" {
                        reply(try await thumbnail(path, size: body["large"] as? Bool == true ? 1800 : CGFloat(body["size"] as? Int ?? 360)), nil)
                    } else {
                        reply(try await libraryThumbnail(path, size: body["large"] as? Bool == true ? 1800 : CGFloat(body["size"] as? Int ?? 360)), nil)
                    }
                } catch { reply(nil, error.localizedDescription) }
            }
            return
        default:
            if command == "signal", let pid = body["pid"] as? Int, pid == Int(manager.pid) {
                throw messageError("Use Server controls to stop Nystem server.")
            }
            let queue = command == "processAppearance" ? processIcons :
                (["list", "folderSize", "processes", "inspect"].contains(command) ? reads : writes)
            queue.async {
                let result = Result { try localFileAction(command, body) }
                DispatchQueue.main.async {
                    switch result {
                    case .success(let value): reply(value, nil)
                    case .failure(let error): reply(nil, error.localizedDescription)
                    }
                }
            }
            return
        }
        reply(true, nil)
    }
}

let app = NSApplication.shared
let workspace = Workspace()
app.delegate = workspace
app.run()
