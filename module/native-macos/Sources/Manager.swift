import Darwin
import Foundation

let home = FileManager.default.homeDirectoryForCurrentUser
let managerDirectory = home.appendingPathComponent("Library/Application Support/Nystem Mac", isDirectory: true)
let managerSettings = managerDirectory.appendingPathComponent("settings.json")

func makeManagerDirectory() throws {
    try FileManager.default.createDirectory(at: managerDirectory, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
}

func readJSON(_ url: URL) -> [String: Any] {
    guard let data = try? Data(contentsOf: url),
          let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return [:] }
    return object
}

func messageError(_ message: String) -> NSError {
    NSError(domain: "Nystem", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
}

func watchFiles(_ url: URL, queue: DispatchQueue = .main, action: @escaping () -> Void) -> DispatchSourceFileSystemObject? {
    let descriptor = open(url.path, O_EVTONLY)
    guard descriptor >= 0 else { return nil }
    let source = DispatchSource.makeFileSystemObjectSource(fileDescriptor: descriptor, eventMask: [.write, .extend, .rename, .delete], queue: queue)
    source.setEventHandler(handler: action)
    source.setCancelHandler { close(descriptor) }
    source.resume()
    return source
}

func managerPath() -> URL {
    let defaultPath = home.appendingPathComponent("Dropbox/nodejs/nystem-server").path
    return URL(fileURLWithPath: readJSON(managerSettings)["path"] as? String ?? defaultPath, isDirectory: true)
}

func clientAddress(_ directory: URL) -> String? {
    let config = readJSON(directory.appendingPathComponent("data/host.json"))
    guard let domain = (config["client"] as? [String: Any])?["domain"] as? String, !domain.isEmpty else { return nil }
    return URLComponents(string: "http://\(domain)")?.url?.absoluteString
}

final class ManagerProcess {
    private var process: Process?
    private var input: Pipe?
    private var output: Pipe?
    private var restart = false
    private var onExit: (() -> Void)?
    private var log = ""
    private var logOffset = 0
    private var logUpdate: DispatchWorkItem?
    private(set) var status = "Stopped"
    var changed: (() -> Void)?
    var pid: Int32 { process?.processIdentifier ?? 0 }
    var snapshot: [String: Any] { ["status": status, "pid": pid, "log": log] }
    var dashboardLog: [String: Any] { ["log": log, "offset": logOffset] }

    private func setStatus(_ value: String) {
        status = value
        changed?()
    }

    private func append(_ text: String) {
        log += text
        if log.count > 160_000 {
            let tail = log.suffix(120_000)
            logOffset += log.utf16.count - tail.utf16.count
            log = String(tail)
        }
        guard logUpdate == nil else { return }
        let update = DispatchWorkItem { [weak self] in
            self?.logUpdate = nil
            self?.changed?()
        }
        logUpdate = update
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15, execute: update)
    }

    func fail(_ message: String) {
        NSLog("native-macos: %@", message)
        setStatus(message)
    }

    func start() {
        guard process == nil else { return }
        let directory = managerPath()
        let config = readJSON(directory.appendingPathComponent("data/host.json"))
        guard let port = (config["port"] as? NSNumber)?.uint16Value, port != 0,
              FileManager.default.fileExists(atPath: directory.appendingPathComponent("server.js").path) else {
            fail("The Nystem Server folder is missing server.js or a configured server port.")
            return
        }
        let descriptor = socket(AF_INET, SOCK_STREAM, 0)
        guard descriptor >= 0 else { fail("Could not check the manager port"); return }
        var address = sockaddr_in()
        address.sin_family = sa_family_t(AF_INET)
        address.sin_port = port.bigEndian
        address.sin_addr.s_addr = INADDR_ANY
        var reuse: Int32 = 1
        _ = setsockopt(descriptor, SOL_SOCKET, SO_REUSEADDR, &reuse, socklen_t(MemoryLayout<Int32>.size))
        let available = withUnsafePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                bind(descriptor, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) == 0
            }
        }
        close(descriptor)
        guard available else {
            fail("Port \(port) is already in use.")
            return
        }

        let child = Process()
        let output = Pipe()
        let input = Pipe()
        child.executableURL = URL(fileURLWithPath: "/bin/zsh")
        child.arguments = ["-ilc", "exec node server.js --client=self"]
        child.environment = ProcessInfo.processInfo.environment.merging(["NYSTEM_MAC_MANAGER": directory.path]) { _, value in value }
        child.currentDirectoryURL = directory
        child.standardOutput = output
        child.standardError = output
        child.standardInput = input
        child.terminationHandler = { [weak self] child in
            DispatchQueue.main.async { self?.exited(child) }
        }
        do {
            try child.run()
            self.output = output
            self.input = input
            process = child
            log = ""
            logOffset = 0
            append("Starting \(directory.path)\n")
            setStatus("Starting")
            output.fileHandleForReading.readabilityHandler = { [weak self] handle in
                let data = handle.availableData
                guard !data.isEmpty else { handle.readabilityHandler = nil; return }
                DispatchQueue.main.async {
                    guard let self, self.process === child else { return }
                    self.append(String(decoding: data, as: UTF8.self))
                    if self.status == "Starting",
                       self.log.range(of: "(?m)^Started .+$", options: .regularExpression) != nil {
                        self.setStatus("Running")
                    }
                }
            }
        } catch {
            fail(error.localizedDescription)
        }
    }

    func restartServer() {
        if process == nil { start() }
        else { stop(restart: true) }
    }

    func stop(restart: Bool = false, then onExit: (() -> Void)? = nil) {
        guard let process else { onExit?(); return }
        self.restart = restart
        if let onExit { self.onExit = onExit }
        guard status != "Stopping" else { return }
        setStatus("Stopping")
        do { try input?.fileHandleForWriting.write(contentsOf: Data("exit".utf8)) }
        catch { NSLog("native-macos: Could not send graceful exit: %@", error.localizedDescription); process.terminate() }
        DispatchQueue.main.asyncAfter(deadline: .now() + 15) {
            if process.isRunning { process.terminate() }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 20) {
            if process.isRunning { kill(process.processIdentifier, SIGKILL) }
        }
    }

    private func exited(_ child: Process) {
        guard child === process else { return }
        output?.fileHandleForReading.readabilityHandler = nil
        process = nil
        input = nil
        output = nil
        setStatus(child.terminationStatus == 0 ? "Stopped" : "Stopped (exit \(child.terminationStatus))")
        if let onExit {
            self.onExit = nil
            onExit()
        } else if restart {
            restart = false
            start()
        }
    }
}
