import AppKit
import Darwin

final class MenuBarStatus: NSObject, NSMenuDelegate {
    private static let usageColors = [
        [(74, 222, 128), (253, 224, 71), (255, 155, 72), (255, 114, 114)],
        [(19, 115, 59), (133, 88, 0), (154, 63, 6), (173, 34, 34)]
    ].map { palette in
        palette.map { (red, green, blue) in
            NSColor(srgbRed: CGFloat(red) / 255, green: CGFloat(green) / 255, blue: CGFloat(blue) / 255, alpha: 1)
        }
    }

    private static func usageColor(_ usedPercent: Int) -> NSColor {
        NSColor(name: nil) { appearance in
            let palette = usageColors[appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? 0 : 1]
            let position = CGFloat(usedPercent) * CGFloat(palette.count - 1) / 100
            let lower = min(Int(position), palette.count - 2)
            return palette[lower].blended(withFraction: position - CGFloat(lower), of: palette[lower + 1]) ?? palette[lower]
        }
    }

    private let historyLength = 20
    private let providers = [("claude", "Claude", "claude", AIUsage.claude), ("codex", "OpenAI", "openai", AIUsage.codex)]
    private lazy var providerIcons = Dictionary(uniqueKeysWithValues: providers.compactMap { provider, _, asset, _ -> (String, NSImage)? in
        guard let url = Bundle.main.url(forResource: asset, withExtension: "png"),
              let icon = NSImage(contentsOf: url) else { return nil }
        icon.size = NSSize(width: 15, height: 15)
        return (provider, icon)
    })
    private let details = NSStackView()
    private let detailsBackground = NSBox()
    private let graph = NSImageView()
    private let graphSize = NSSize(width: 320, height: 88)
    private let cpuRows = NSStackView()
    private let resetDate = DateFormatter()
    private let resetTime = DateFormatter()
    private var statusItem: NSStatusItem?
    private var usageTitles: [[String]] = []
    private var usageImage: NSImage?
    private var resetCredits: [String: NSStackView] = [:]
    private let claudeLogin = NSButton(title: "", target: nil, action: nil)
    private var readingClaudeResetCredits = false
    private var previous: [UInt32]?
    private var cpuPercentages: [Int?] = []
    private var history: [(user: Double, system: Double)] = []
    private var usage: [String: AIUsage] = [:]
    private var usageErrors: [String: String] = [:]
    private var pendingUsage = 0
    private var cpuError: kern_return_t?

    func install() {
        resetDate.dateFormat = "d/M"
        resetTime.dateFormat = "HH:mm"
        details.alignment = .top
        details.spacing = 18
        details.edgeInsets = NSEdgeInsets(top: 12, left: 14, bottom: 10, right: 14)
        detailsBackground.boxType = .custom
        detailsBackground.borderWidth = 0
        detailsBackground.cornerRadius = 8
        detailsBackground.fillColor = .textBackgroundColor
        detailsBackground.contentViewMargins = .zero
        detailsBackground.contentView = details
        let statusMenu = NSMenu()
        statusMenu.delegate = self
        let item = NSMenuItem()
        item.view = detailsBackground
        statusMenu.addItem(item)
        for (provider, label, _, _) in providers {
            let column = detailColumn(label, icon: providerIcons[provider], width: provider == "claude" ? 300 : 230)
            if provider == "claude" {
                claudeLogin.isBordered = false
                claudeLogin.attributedTitle = NSAttributedString(string: "Log in to Claude Code",
                    attributes: [.font: NSFont.systemFont(ofSize: 13, weight: .medium), .foregroundColor: NSColor.linkColor])
                claudeLogin.target = self
                claudeLogin.action = #selector(logInToClaude)
                claudeLogin.isHidden = true
                column.addArrangedSubview(claudeLogin)
            }
            let credits = NSStackView()
            credits.orientation = .vertical
            credits.alignment = .leading
            credits.spacing = 6
            credits.isHidden = true
            column.addArrangedSubview(credits)
            credits.widthAnchor.constraint(equalTo: column.widthAnchor).isActive = true
            resetCredits[provider] = credits
        }

        let activity = detailColumn("Activity",
            icon: NSImage(systemSymbolName: "waveform.path", accessibilityDescription: nil), width: graphSize.width)
        graph.widthAnchor.constraint(equalToConstant: graphSize.width).isActive = true
        graph.heightAnchor.constraint(equalToConstant: graphSize.height).isActive = true
        graph.setAccessibilityLabel("CPU usage history")
        activity.addArrangedSubview(graph)
        cpuRows.orientation = .vertical
        cpuRows.alignment = .leading
        cpuRows.spacing = 6
        activity.addArrangedSubview(cpuRows)

        let statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        statusItem.autosaveName = "NystemMenuBarStatus"
        statusItem.isVisible = true
        statusItem.menu = statusMenu
        self.statusItem = statusItem

        RunLoop.main.add(Timer(timeInterval: 60, repeats: true) { [weak self] _ in self?.refreshUsage() }, forMode: .common)
        RunLoop.main.add(Timer(timeInterval: 5, repeats: true) { [weak self] _ in self?.sampleCPU() }, forMode: .common)
        sampleCPU()
        refreshUsage()
        readClaudeResetCredits()
    }

    func menuWillOpen(_ menu: NSMenu) {
        readClaudeResetCredits()
    }

    private func readClaudeResetCredits() {
        guard !readingClaudeResetCredits else { return }
        readingClaudeResetCredits = true
        DispatchQueue.global(qos: .utility).async { [weak self] in
            let result = Result { try AIUsage.claudeResetCredits() }
            DispatchQueue.main.async {
                guard let self else { return }
                self.readingClaudeResetCredits = false
                switch result {
                case .success(let credits):
                    self.renderResetCredits(credits, provider: "claude")
                case .failure(let error):
                    NSLog("native-macos: %@", error.localizedDescription)
                    self.renderResetCredits(nil, provider: "claude")
                }
                self.detailsBackground.setFrameSize(self.details.fittingSize)
            }
        }
    }

    @objc private func logInToClaude() {
        statusItem?.menu?.cancelTracking()
        claudeLogin.isEnabled = false
        DispatchQueue.global(qos: .utility).async { [weak self] in
            let result = Result { try AIUsage.claudeLogin() }
            DispatchQueue.main.async {
                guard let self else { return }
                self.claudeLogin.isEnabled = true
                if case .failure(let error) = result { NSLog("native-macos: %@", error.localizedDescription) }
                self.refreshUsage()
            }
        }
    }

    private func detailColumn(_ title: String, icon: NSImage?, width: CGFloat) -> NSStackView {
        let label = NSTextField(labelWithString: title)
        label.font = .systemFont(ofSize: 15, weight: .semibold)
        label.textColor = .textColor
        let image = NSImageView(image: icon ?? NSImage())
        image.contentTintColor = .textColor
        let heading = NSStackView(views: [image, label])
        heading.spacing = 6
        let column = NSStackView(views: [heading])
        column.orientation = .vertical
        column.alignment = .leading
        column.spacing = 8
        column.widthAnchor.constraint(equalToConstant: width).isActive = true
        details.addArrangedSubview(column)
        return column
    }

    private func refreshUsage() {
        guard pendingUsage == 0 else { return }
        pendingUsage = providers.count
        for (provider, label, _, read) in providers {
            DispatchQueue.global(qos: .utility).async { [weak self] in
                let result = Result { try read() }
                DispatchQueue.main.async {
                    guard let self else { return }
                    self.pendingUsage -= 1
                    switch result {
                    case .success(let usage):
                        self.usage[provider] = usage
                        self.usageErrors.removeValue(forKey: provider)
                        if provider == "claude" { self.claudeLogin.isHidden = true }
                        if provider == "codex" {
                            self.renderResetCredits(usage.rateLimitResetCredits, provider: provider)
                        }
                    case .failure(let error):
                        let message = error.localizedDescription
                        NSLog("native-macos: Could not read %@ usage: %@", label, message)
                        self.usageErrors[provider] = message
                        if provider == "claude" { self.claudeLogin.isHidden = !(error is AIUsage.ClaudeLoggedOut) }
                    }
                    self.render()
                }
            }
        }
        render()
    }

    private func renderResetCredits(_ rateLimitResetCredits: AIUsage.RateLimitResetCredits?, provider: String) {
        guard let resetCredits = resetCredits[provider] else { return }
        resetCredits.arrangedSubviews.forEach { $0.removeFromSuperview() }
        let expirations = rateLimitResetCredits?.expirations ?? []
        resetCredits.isHidden = expirations.isEmpty
        for expiration in expirations {
            let expires = expiration.map {
                "Expires \(resetDate.string(from: $0)) \(resetTime.string(from: $0))"
            } ?? "No expiration"
            let label = NSTextField(labelWithString: expires)
            label.font = .monospacedDigitSystemFont(ofSize: 13, weight: .medium)
            label.textColor = .textColor
            resetCredits.addArrangedSubview(label)
        }
    }

    private func sampleCPU() {
        let host = mach_host_self()
        defer { mach_port_deallocate(mach_task_self_, host) }
        var processorCount: natural_t = 0
        var info: processor_info_array_t?
        var count: mach_msg_type_number_t = 0
        let result = host_processor_info(host, PROCESSOR_CPU_LOAD_INFO, &processorCount, &info, &count)
        guard result == KERN_SUCCESS, let info else {
            if cpuError != result { NSLog("native-macos: CPU history could not read macOS counters (%d)", result) }
            cpuError = result
            previous = nil
            cpuPercentages = cpuPercentages.map { _ in nil }
            render()
            return
        }
        defer {
            vm_deallocate(mach_task_self_, vm_address_t(UInt(bitPattern: info)),
                vm_size_t(Int(count) * MemoryLayout<integer_t>.stride))
        }
        cpuError = nil
        let ticks = UnsafeBufferPointer(start: info, count: Int(count)).map(UInt32.init(bitPattern:))
        cpuPercentages = Array(repeating: nil, count: Int(processorCount))
        if let previous, previous.count == ticks.count {
            let delta = zip(ticks, previous).map { UInt64($0 &- $1) }
            let total = Double(delta.reduce(0, +))
            var user: UInt64 = 0
            var system: UInt64 = 0
            for index in cpuPercentages.indices {
                let start = index * Int(CPU_STATE_MAX)
                let cpu = delta[start..<(start + Int(CPU_STATE_MAX))]
                let cpuUser = cpu[start + Int(CPU_STATE_USER)] + cpu[start + Int(CPU_STATE_NICE)]
                let cpuSystem = cpu[start + Int(CPU_STATE_SYSTEM)]
                let cpuTotal = cpu.reduce(0, +)
                user += cpuUser
                system += cpuSystem
                if cpuTotal > 0 {
                    cpuPercentages[index] = Int((Double(cpuUser + cpuSystem) * 100 / Double(cpuTotal)).rounded())
                }
            }
            if total > 0 {
                history.append((Double(user) / total, Double(system) / total))
                if history.count > historyLength { history.removeFirst() }
            }
        }
        previous = ticks
        render()
    }

    private func cpuGraph(size: NSSize) -> NSImage {
        let samples = history
        let barWidth = (size.width - 4) / CGFloat(historyLength)
        return NSImage(size: size, flipped: false) { rect in
            NSColor.black.withAlphaComponent(0.85).setFill()
            NSBezierPath(roundedRect: rect, xRadius: 2, yRadius: 2).fill()
            for (index, sample) in samples.enumerated() {
                let x = size.width - barWidth * CGFloat(samples.count - index) - 2
                let height = size.height - 2
                let system = (height * sample.system).rounded()
                let user = (height * sample.user).rounded()
                NSColor.systemRed.setFill()
                NSRect(x: x, y: 1, width: barWidth, height: system).fill()
                NSColor.systemGreen.setFill()
                NSRect(x: x, y: 1 + system, width: barWidth, height: user).fill()
            }
            return true
        }
    }

    private func render() {
        guard let button = statusItem?.button else { return }
        let usageDescription = renderUsage()
        let images = [usageImage, cpuGraph(size: NSSize(width: 44, height: 17))].compactMap { $0 }
        let cpu = history.last.map { "CPU \(Int((($0.user + $0.system) * 100).rounded()))%" } ?? "CPU History"
        graph.image = cpuGraph(size: graphSize)
        graph.setAccessibilityLabel(cpu + " history")
        let indices = Array(stride(from: 0, to: cpuPercentages.count, by: 4))
        if indices.count != cpuRows.arrangedSubviews.count {
            cpuRows.arrangedSubviews.forEach { $0.removeFromSuperview() }
            for _ in indices {
                cpuRows.addArrangedSubview(NSTextField(labelWithString: ""))
            }
        }
        let cpuFont = NSFont.monospacedSystemFont(ofSize: 11, weight: .medium)
        for (start, view) in zip(indices, cpuRows.arrangedSubviews) {
            let row = NSMutableAttributedString()
            for index in start..<min(start + 4, cpuPercentages.count) {
                let label = "CPU \(index + 1)"
                let percent = cpuPercentages[index].map { "\($0)%" } ?? "—"
                let text = (index == start ? "" : " ") + label + String(repeating: " ", count: max(1, 7 - label.count))
                    + String(repeating: " ", count: 4 - percent.count) + percent
                let color = cpuPercentages[index].map(Self.usageColor) ?? .secondaryLabelColor
                row.append(NSAttributedString(string: text, attributes: [.font: cpuFont, .foregroundColor: color]))
            }
            (view as? NSTextField)?.attributedStringValue = row
        }
        detailsBackground.setFrameSize(details.fittingSize)
        let description = usageDescription + "\n" + cpu
        button.toolTip = description
        button.setAccessibilityLabel(description)
        let spacing: CGFloat = 6
        let size = NSSize(width: images.reduce(0) { $0 + $1.size.width } + spacing * CGFloat(images.count - 1),
            height: images.map(\.size.height).max() ?? 17)
        let image = NSImage(size: size, flipped: false) { _ in
            var x: CGFloat = 0
            for image in images {
                image.draw(at: NSPoint(x: x, y: (size.height - image.size.height) / 2),
                    from: .zero, operation: .sourceOver, fraction: 1)
                x += image.size.width + spacing
            }
            return true
        }
        image.cacheMode = .never
        button.image = image
    }

    private func renderUsage() -> String {
        let now = Date()
        let sections = providers.map { provider, label, _, _ in
            let entry = usage[provider]
            let windows = [entry?.primary, entry?.secondary].enumerated().map { index, window in
                let badge = index == 0 ? window?.label ?? "5h" : "7d"
                let remainingPercent = window?.remainingPercent
                let remaining = remainingPercent.map { "\($0)%" }
                    ?? (pendingUsage > 0 && usageErrors[provider] == nil ? "…" : "—")
                var parts = [remaining]
                if let countdown = window?.countdown(now: now) { parts.append(countdown) }
                let reset = window?.resetsAt.map { resetsAt in
                    let time = resetTime.string(from: resetsAt)
                    let dateAndTime = "\(resetDate.string(from: resetsAt)) \(time)"
                    parts.append(index == 0 ? time : dateAndTime)
                    return "Resets \(dateAndTime)"
                }
                if window != nil && reset == nil { parts.append("—") }
                let detail = [badge, remaining, reset ?? (window == nil ? nil : "Reset time unavailable")]
                    .compactMap { $0 }.joined(separator: " · ")
                return (badge: badge, title: parts.joined(separator: " · "), remainingPercent: remainingPercent,
                    detail: detail)
            }
            let summary = windows.map(\.detail).joined(separator: "   ")
            let description = [label, summary, usageErrors[provider]].compactMap { $0 }.joined(separator: " · ")
            return (icon: providerIcons[provider], windows: windows, description: description)
        }
        let description = sections.map(\.description).joined(separator: "\n")
        let titles = sections.map { $0.windows.map { $0.badge + " " + $0.title } }
        guard usageTitles != titles else { return description }
        usageTitles = titles

        let font = NSFont.monospacedDigitSystemFont(ofSize: NSFont.menuBarFont(ofSize: 0).pointSize, weight: .medium)
        let badgeFont = NSFont.systemFont(ofSize: 9, weight: .bold)
        let badgeHeight: CGFloat = 14
        let badgeSpacing: CGFloat = 2
        let fieldSpacing: CGFloat = 7
        let badgeWidths = ["5h", "7d"].map {
            ceil(($0 as NSString).size(withAttributes: [.font: badgeFont]).width) + 6
        }
        let titleWidths = ["100% · 0h 00m · 00:00", "100% · 0d 0h · 00/00 00:00"].map {
            ceil(($0 as NSString).size(withAttributes: [.font: font]).width)
        }
        let iconWidth: CGFloat = 19
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineBreakMode = .byTruncatingTail
        let sectionsForDrawing = sections.map { section in
            let fields = section.windows.enumerated().map { index, window in
                let color = window.remainingPercent.map { Self.usageColor(100 - $0) } ?? .secondaryLabelColor
                let badge = NSAttributedString(string: window.badge,
                    attributes: [.font: badgeFont, .foregroundColor: color])
                let title = NSAttributedString(string: window.title,
                    attributes: [.font: font, .foregroundColor: color, .paragraphStyle: paragraph])
                let badgeSize = badge.size()
                let badgeWidth = ceil(badgeSize.width) + 6
                let titleSize = title.size()
                let titleWidth = min(ceil(titleSize.width), titleWidths[index] - max(0, badgeWidth - badgeWidths[index]))
                return (badge: badge, badgeSize: badgeSize, badgeWidth: badgeWidth, title: title,
                    titleHeight: titleSize.height, titleWidth: titleWidth, color: color)
            }
            return (icon: section.icon, fields: fields)
        }
        let spacing: CGFloat = 12
        let sectionSpacing = iconWidth + 2 * badgeSpacing + fieldSpacing
        let providerSpacing = spacing * CGFloat(sectionsForDrawing.count - 1)
        let drawnWidth = sectionsForDrawing.reduce(providerSpacing) { width, section in
            section.fields.reduce(width + sectionSpacing) { $0 + $1.badgeWidth + $1.titleWidth }
        }
        let size = NSSize(
            width: (sectionSpacing + badgeWidths.reduce(0, +) + titleWidths.reduce(0, +))
                * CGFloat(sectionsForDrawing.count) + providerSpacing,
            height: max(17, ceil(font.ascender - font.descender + font.leading))
        )
        let image = NSImage(size: size, flipped: false) { _ in
            var x = size.width - drawnWidth
            for section in sectionsForDrawing {
                if let icon = section.icon {
                    icon.draw(in: NSRect(x: x, y: (size.height - icon.size.height) / 2,
                        width: icon.size.width, height: icon.size.height))
                }
                x += iconWidth
                for (index, field) in section.fields.enumerated() {
                    if index > 0 { x += fieldSpacing }
                    let frame = NSRect(x: x, y: (size.height - badgeHeight) / 2, width: field.badgeWidth, height: badgeHeight)
                    let outline = NSBezierPath(roundedRect: frame.insetBy(dx: 0.75, dy: 0.75), xRadius: 3, yRadius: 3)
                    outline.lineWidth = 1.5
                    field.color.setStroke()
                    outline.stroke()
                    field.badge.draw(at: NSPoint(x: frame.midX - field.badgeSize.width / 2,
                        y: frame.midY - field.badgeSize.height / 2))
                    x += field.badgeWidth + badgeSpacing
                    field.title.draw(in: NSRect(x: x, y: (size.height - field.titleHeight) / 2,
                        width: field.titleWidth, height: field.titleHeight))
                    x += field.titleWidth
                }
                x += spacing
            }
            return true
        }
        image.cacheMode = .never
        usageImage = image
        return description
    }
}

struct UsageWindow {
    let usedPercent: Double
    let resetsAt: Date?
    let windowMinutes: Int?
    var remainingPercent: Int { Int(max(0, min(100, 100 - usedPercent)).rounded()) }

    var label: String {
        guard let windowMinutes else { return "5h" }
        return windowMinutes % 60 == 0 ? "\(windowMinutes / 60)h" : "\(windowMinutes)m"
    }

    func countdown(now: Date) -> String? {
        guard let resetsAt else { return nil }
        let interval = resetsAt.timeIntervalSince(now)
        guard interval > 0 else { return nil }
        let minutes = Int((interval / 60).rounded(.up))
        let days = minutes / 1_440
        let hours = (minutes / 60) % 24
        return days > 0 ? "\(days)d \(hours)h" : hours > 0 ? "\(hours)h \(minutes % 60)m" : "\(minutes)m"
    }
}
