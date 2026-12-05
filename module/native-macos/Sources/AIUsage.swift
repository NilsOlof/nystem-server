import Darwin
import Foundation

struct AIUsage {
    let primary: UsageWindow?
    let secondary: UsageWindow?
    let rateLimitResetCredits: RateLimitResetCredits?

    struct ClaudeLoggedOut: LocalizedError {
        var errorDescription: String? { "Claude Code is logged out." }
    }

    struct RateLimitResetCredits {
        let expirations: [Date?]

        init?(_ value: Any?) {
            guard let summary = value as? [String: Any], let credits = summary["credits"] as? [[String: Any]] else {
                return nil
            }
            expirations = credits.filter { $0["status"] as? String == "available" }.map {
                ($0["expiresAt"] as? TimeInterval).map(Date.init(timeIntervalSince1970:))
            }
        }
    }

    static func codex() throws -> AIUsage {
        let process = try command("codex", ["app-server", "--stdio"])
        process.currentDirectoryURL = managerPath()
        let input = Pipe()
        let output = Pipe()
        process.standardInput = input
        process.standardOutput = output
        try process.run()
        let timeout = bound(process, input: input.fileHandleForWriting)
        defer {
            timeout.cancel()
            if process.isRunning { kill(process.processIdentifier, SIGKILL) }
        }

        let writer = input.fileHandleForWriting
        func send(_ request: [String: Any]) throws {
            var data = try JSONSerialization.data(withJSONObject: request)
            data.append(10)
            try writer.write(contentsOf: data)
        }

        try send(["id": 0, "method": "initialize", "params": ["clientInfo": ["name": "nystem", "version": "1.0"]]])
        var pending = Data()
        while case let chunk = output.fileHandleForReading.availableData, !chunk.isEmpty {
            pending.append(chunk)
            while let newline = pending.firstIndex(of: 10) {
                let message = try JSONSerialization.jsonObject(with: pending[..<newline]) as? [String: Any] ?? [:]
                pending.removeSubrange(...newline)
                guard let id = message["id"] as? Int else { continue }
                if let error = message["error"] as? [String: Any] {
                    throw messageError(error["message"] as? String ?? "Codex could not read rate limits.")
                }
                if id == 0 {
                    try send(["method": "initialized"])
                    try send(["id": 1, "method": "account/rateLimits/read"])
                } else if id == 1 {
                    guard let result = message["result"] as? [String: Any],
                          let limits = result["rateLimits"] as? [String: Any] else {
                        throw messageError("Codex did not return subscription rate limits.")
                    }
                    return AIUsage(primary: codexWindow(limits["primary"]), secondary: codexWindow(limits["secondary"]),
                        rateLimitResetCredits: RateLimitResetCredits(result["rateLimitResetCredits"]))
                }
            }
        }
        throw messageError("Codex did not return usage.")
    }

    private static func codexWindow(_ value: Any?) -> UsageWindow? {
        guard let window = value as? [String: Any], let used = window["usedPercent"] as? Double else { return nil }
        let reset = (window["resetsAt"] as? TimeInterval).map(Date.init(timeIntervalSince1970:))
        return UsageWindow(usedPercent: used, resetsAt: reset, windowMinutes: window["windowDurationMins"] as? Int)
    }

    static func claudeResetCredits() throws -> RateLimitResetCredits? {
        guard let script = Bundle.main.url(forResource: "claude-reset-credits", withExtension: "cjs") else {
            throw messageError("Claude reset cache reader is missing.")
        }
        let process = try command("node", [script.path])
        let output = Pipe()
        process.standardOutput = output
        try process.run()
        let timeout = bound(process)
        defer { timeout.cancel() }
        let data = output.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        guard process.terminationStatus == 0 else { throw messageError("Could not read Claude Desktop's usage cache.") }
        guard !data.isEmpty else { return nil }
        return RateLimitResetCredits(try JSONSerialization.jsonObject(with: data))
    }

    static func claude() throws -> AIUsage {
        let process = try command("claude", ["--safe-mode", "--ax-screen-reader", "/usage"])
        process.currentDirectoryURL = managerPath()
        process.environment?["TERM"] = "xterm-256color"
        process.environment?["NO_COLOR"] = "1"
        process.environment?["DISABLE_AUTOUPDATER"] = "1"

        var master: Int32 = -1
        var slave: Int32 = -1
        var size = winsize(ws_row: 40, ws_col: 115, ws_xpixel: 0, ws_ypixel: 0)
        guard openpty(&master, &slave, nil, nil, &size) == 0 else {
            throw NSError(domain: NSPOSIXErrorDomain, code: Int(errno))
        }
        let terminal = FileHandle(fileDescriptor: slave, closeOnDealloc: true)
        let reader = FileHandle(fileDescriptor: master, closeOnDealloc: true)
        process.standardInput = terminal
        process.standardOutput = terminal
        process.standardError = terminal
        try process.run()
        let timeout = bound(process)
        defer {
            timeout.cancel()
            if process.isRunning { kill(process.processIdentifier, SIGKILL) }
        }
        try terminal.close()

        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while case let count = Darwin.read(reader.fileDescriptor, &buffer, buffer.count), count > 0 {
            data.append(contentsOf: buffer.prefix(count))
            let transcript = String(decoding: data, as: UTF8.self)
                .replacingOccurrences(of: #"\u001B\[[0-?]*[ -/]*[@-~]|\u001B\][^\u0007]*\u0007"#,
                    with: "", options: .regularExpression)
            if transcript.contains("API Usage Billing") { throw ClaudeLoggedOut() }
            if transcript.contains("Yes, I trust this folder") {
                throw messageError("Open Claude Code in the Nystem server folder and approve the folder first.")
            }
            if transcript.contains("What's contributing to your limits usage?") {
                let lines = transcript.components(separatedBy: .newlines)
                let primary = claudeWindow(lines, heading: "Current session", minutes: 300)
                let secondary = claudeWindow(lines, heading: "Current week (all models)", minutes: 10_080)
                if primary != nil || secondary != nil {
                    return AIUsage(primary: primary, secondary: secondary, rateLimitResetCredits: nil)
                }
                break
            }
        }
        throw messageError("Claude Code did not return subscription usage. Check /usage in Claude Code.")
    }

    static func claudeLogin() throws {
        let process = try command("claude", ["auth", "login"])
        process.standardInput = FileHandle.nullDevice
        try process.run()
        process.waitUntilExit()
        guard process.terminationStatus == 0 else { throw messageError("Claude Code login did not finish.") }
    }

    private static func claudeWindow(_ lines: [String], heading: String, minutes: Int) -> UsageWindow? {
        guard let section = lines.firstIndex(where: { $0.trimmingCharacters(in: .whitespaces) == heading }) else { return nil }
        let rows = lines.dropFirst(section + 1).prefix { !$0.trimmingCharacters(in: .whitespaces).hasPrefix("Current ") }
        guard let percentage = rows.lazy.compactMap({ line -> Double? in
            guard let range = line.range(of: #"[0-9]+(?:[.][0-9]+)?(?=% used)"#, options: .regularExpression) else { return nil }
            return Double(line[range])
        }).first else { return nil }
        let reset = rows.first { $0.trimmingCharacters(in: .whitespaces).hasPrefix("Resets ") }
            .flatMap(parseClaudeReset)
        return UsageWindow(usedPercent: percentage, resetsAt: reset, windowMinutes: minutes)
    }

    private static func parseClaudeReset(_ line: String) -> Date? {
        let text = String(line.trimmingCharacters(in: .whitespaces).dropFirst("Resets ".count))
        let parts = text.components(separatedBy: " (")
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = parts.count == 2 ? TimeZone(identifier: String(parts[1].dropLast())) ?? .current : .current
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = formatter.timeZone
        let now = Date()
        for format in ["MMM d 'at' h:mma", "MMM d 'at' ha", "h:mma", "ha"] {
            formatter.dateFormat = format
            guard let date = formatter.date(from: parts[0]) else { continue }
            let fields: Set<Calendar.Component> = format.hasPrefix("MMM") ? [.month, .day, .hour, .minute] : [.hour, .minute]
            let components = calendar.dateComponents(fields, from: date)
            return calendar.nextDate(after: now.addingTimeInterval(-60), matching: components, matchingPolicy: .nextTime)
        }
        return nil
    }

    private static func command(_ tool: String, _ arguments: [String]) throws -> Process {
        let directories = [home.appendingPathComponent(".local/bin").path, "/opt/homebrew/bin", "/usr/local/bin"]
        let process = Process()
        guard let url = directories.lazy.map({ URL(fileURLWithPath: $0).appendingPathComponent(tool) })
            .first(where: { FileManager.default.isExecutableFile(atPath: $0.path) }) else {
            throw messageError("The \(tool) command is unavailable.")
        }
        process.executableURL = url
        process.arguments = arguments
        var environment = ProcessInfo.processInfo.environment
        environment["PATH"] = (directories + [environment["PATH"] ?? "/usr/bin:/bin"]).joined(separator: ":")
        process.environment = environment
        process.standardError = FileHandle.nullDevice
        return process
    }

    private static func bound(_ process: Process, input: FileHandle? = nil) -> DispatchWorkItem {
        let timeout = DispatchWorkItem {
            try? input?.close()
            if process.isRunning { kill(process.processIdentifier, SIGKILL) }
        }
        DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + 15, execute: timeout)
        return timeout
    }
}
