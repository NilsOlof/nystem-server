import AppKit
import Darwin
import Foundation
import PDFKit
import Photos
import QuickLookThumbnailing
import Security
import UniformTypeIdentifiers

let fileKeys: Set<URLResourceKey> = [.isDirectoryKey, .isHiddenKey, .contentModificationDateKey, .fileSizeKey, .contentTypeKey, .isSymbolicLinkKey]

func itemURL(_ path: String) throws -> URL {
    guard path.hasPrefix("/"), !path.contains("\0") else { throw messageError("Invalid file path.") }
    return URL(fileURLWithPath: path).standardizedFileURL
}

func mountedFileVolumes() -> [[String: Any]] {
    let keys: Set<URLResourceKey> = [.volumeLocalizedNameKey, .volumeIsEjectableKey]
    let volumes = FileManager.default.mountedVolumeURLs(includingResourceValuesForKeys: Array(keys),
        options: .skipHiddenVolumes) ?? []
    return volumes.map { url in
        let info = try? url.resourceValues(forKeys: keys)
        return ["path": url.path, "name": info?.volumeLocalizedName ?? url.lastPathComponent,
                "ejectable": info?.volumeIsEjectable ?? false]
    }
}

func directoryEntries(_ path: String, hidden: Bool) throws -> [[String: Any]] {
    let directory = try itemURL(path)
    func contents(_ directory: URL) throws -> [URL] {
        try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: Array(fileKeys),
            options: hidden ? [] : .skipsHiddenFiles)
    }
    var entries = try contents(directory.resolvingSymlinksInPath()).map { (url: $0, path: directory.appendingPathComponent($0.lastPathComponent).path) }
    if ["/Applications", "/Applications/Utilities"].contains(directory.path) {
        var names = Set(entries.map(\.url.lastPathComponent))
        for system in ["/System", "/System/Cryptexes/App/System"] {
            for url in (try? contents(URL(fileURLWithPath: system + directory.path))) ?? [] where names.insert(url.lastPathComponent).inserted {
                entries.append((url, url.path))
            }
        }
    }
    return entries.map { url, path in
        let info = try? url.resourceValues(forKeys: fileKeys)
        let target = info?.isSymbolicLink == true ? (try? url.resolvingSymlinksInPath().resourceValues(forKeys: [.isDirectoryKey, .contentTypeKey])) : nil
        let type = target?.contentType ?? info?.contentType
        return [
            "path": path, "name": url.lastPathComponent,
            "directory": target?.isDirectory ?? info?.isDirectory ?? false,
            "image": type?.conforms(to: .image) ?? false, "video": type?.conforms(to: .movie) ?? false,
            "size": info?.fileSize ?? 0,
            "modified": info?.contentModificationDate?.timeIntervalSince1970 ?? 0
        ]
    }
}

func folderSize(_ path: String) throws -> Int64 {
    let folder = try itemURL(path).resolvingSymlinksInPath()
    let keys: Set<URLResourceKey> = [.isRegularFileKey, .fileSizeKey]
    var failure: Error?
    guard let entries = FileManager.default.enumerator(at: folder, includingPropertiesForKeys: Array(keys),
        errorHandler: { _, error in failure = error; return false }) else {
        throw messageError("Folder contents are unavailable.")
    }
    var size: Int64 = 0
    for case let entry as URL in entries {
        let values = try entry.resourceValues(forKeys: keys)
        if values.isRegularFile == true { size += Int64(values.fileSize ?? 0) }
    }
    if let failure { throw failure }
    return size
}

func transferItems(_ items: [String], into destination: String, move: Bool) throws {
    let files = FileManager.default
    let directory = try itemURL(destination)
    for path in items {
        let source = try itemURL(path)
        let resolvedDirectory = directory.resolvingSymlinksInPath().path
        let resolvedSource = source.resolvingSymlinksInPath().path
        guard resolvedDirectory != resolvedSource, !resolvedDirectory.hasPrefix(resolvedSource + "/") else {
            throw messageError("A folder cannot be placed inside itself.")
        }
        var target = directory.appendingPathComponent(source.lastPathComponent)
        var copy = 2
        while (try? files.attributesOfItem(atPath: target.path)) != nil {
            if move && target.path == source.path { break }
            let ext = source.pathExtension
            let name = source.deletingPathExtension().lastPathComponent
            target = directory.appendingPathComponent("\(name) \(copy)\(ext.isEmpty ? "" : "." + ext)")
            copy += 1
        }
        if move {
            if target.path != source.path { try files.moveItem(at: source, to: target) }
        } else {
            try files.copyItem(at: source, to: target)
        }
    }
}

func localFileAction(_ command: String, _ body: [String: Any]) throws -> Any {
    let path = body["path"] as? String ?? ""
    let items = body["items"] as? [String] ?? []
    switch command {
    case "list":
        return try directoryEntries(path, hidden: body["hidden"] as? Bool == true)
    case "folderSize":
        return try folderSize(path)
    case "transfer":
        try transferItems(items, into: path, move: body["move"] as? Bool == true)
    case "rename", "mkdir":
        let source = try itemURL(path)
        guard let name = body["name"] as? String, !name.isEmpty, name != ".", name != "..",
              !name.contains("/"), !name.contains("\0") else { throw messageError("Enter a valid name.") }
        if command == "rename" {
            guard source.path != "/" else { throw messageError("The root directory cannot be renamed.") }
            try FileManager.default.moveItem(at: source, to: source.deletingLastPathComponent().appendingPathComponent(name))
        } else {
            try FileManager.default.createDirectory(at: source.appendingPathComponent(name), withIntermediateDirectories: false)
        }
    case "trash":
        for path in items { try FileManager.default.trashItem(at: itemURL(path), resultingItemURL: nil) }
    case "processes":
        return try processes()
    case "processAppearance":
        return try processAppearance(path)
    case "inspect":
        return try inspectProcess(body)
    case "signal":
        try signalProcess(body)
    default:
        throw messageError("Unknown local action.")
    }
    return true
}

func systemOutput(_ executable: String, _ arguments: [String]) throws -> String {
    String(decoding: try systemData(executable, arguments), as: UTF8.self)
}

func systemData(_ executable: String, _ arguments: [String]) throws -> Data {
    let process = Process()
    let pipe = Pipe()
    process.executableURL = URL(fileURLWithPath: executable)
    process.arguments = arguments
    process.standardOutput = pipe
    process.standardError = FileHandle.nullDevice
    try process.run()
    let data = pipe.fileHandleForReading.readDataToEndOfFile()
    process.waitUntilExit()
    guard process.terminationStatus == 0 else { throw messageError("System information is unavailable for this process.") }
    return data
}

func processes() throws -> [[String: Any]] {
    let output = try systemOutput("/bin/ps", ["-axo", "pid=,ppid=,uid=,%cpu=,rss=,comm="])
    return output.split(whereSeparator: \.isNewline).compactMap { line in
        let fields = line.split(maxSplits: 5, whereSeparator: \.isWhitespace)
        guard fields.count == 6, let pid = Int(fields[0]) else { return nil }
        let command = String(fields[5])
        return [
            "pid": pid, "parent": Int(fields[1]) ?? 0, "owner": Int(fields[2]) ?? 0,
            "cpu": Double(fields[3]) ?? 0, "memory": (Int(fields[4]) ?? 0) * 1024,
            "name": URL(fileURLWithPath: command).lastPathComponent, "executable": command.hasPrefix("/") ? command : ""
        ]
    }
}

func processAppearance(_ path: String) throws -> [String: String] {
    let executable = try itemURL(path).resolvingSymlinksInPath()
    let bundles = sequence(first: executable.deletingLastPathComponent()) { url in
        url.path == "/" ? nil : url.deletingLastPathComponent()
    }.filter { ["app", "appex", "xpc"].contains($0.pathExtension) }
    let target = bundles.first ?? executable
    let iconTarget = bundles.first { url in
        guard let bundle = Bundle(url: url) else { return false }
        return ["CFBundleIconFile", "CFBundleIconName", "CFBundleIcons"].contains {
            bundle.object(forInfoDictionaryKey: $0) != nil
        }
    } ?? target
    var result: [String: String] = [:]
    var bounds = NSRect(x: 0, y: 0, width: 32, height: 32)
    if let image = NSWorkspace.shared.icon(forFile: iconTarget.path).cgImage(forProposedRect: &bounds, context: nil, hints: nil),
       let canvas = CGContext(data: nil, width: 32, height: 32, bitsPerComponent: 8, bytesPerRow: 0,
            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) {
        canvas.interpolationQuality = .high
        canvas.draw(image, in: NSRect(x: 0, y: 0, width: 32, height: 32))
        if let icon = canvas.makeImage(),
           let png = NSBitmapImageRep(cgImage: icon).representation(using: .png, properties: [:]) {
            result["icon"] = "data:image/png;base64," + png.base64EncodedString()
        }
    }
    if ["/System/Library/", "/System/Applications/", "/usr/bin/", "/usr/sbin/", "/usr/libexec/", "/bin/", "/sbin/"]
        .contains(where: { executable.path.hasPrefix($0) }) {
        result["publisher"] = "Apple"
        result["publisherIcon"] = "brands-apple"
    } else {
        var code: SecStaticCode?
        var information: CFDictionary?
        if SecStaticCodeCreateWithPath(target as CFURL, [], &code) == errSecSuccess, let code,
           SecCodeCopySigningInformation(code, SecCSFlags(rawValue: kSecCSSigningInformation), &information) == errSecSuccess,
           let signing = information as? [String: Any],
           let certificates = signing[kSecCodeInfoCertificates as String] as? [SecCertificate],
           let certificate = certificates.first, let subject = SecCertificateCopySubjectSummary(certificate) as String?,
           subject.hasPrefix("Developer ID Application: ") {
            let publisher = subject.dropFirst("Developer ID Application: ".count)
            result["publisher"] = String(publisher.split(separator: "(").first ?? publisher).trimmingCharacters(in: .whitespaces)
            if let team = signing[kSecCodeInfoTeamIdentifier as String] as? String {
                result["publisherIcon"] = [
                    "EQHXZ8M8AV": "brands-google", "UBF8T346G9": "brands-microsoft", "2DC432GLL2": "openai"
                ][team]
            }
        }
    }
    return result
}

func processID(_ body: [String: Any]) throws -> Int32 {
    guard let pid = body["pid"] as? Int, pid > 0, let id = Int32(exactly: pid) else {
        throw messageError("Select a valid process.")
    }
    return id
}

func processIdentity(_ pid: Int32) throws -> String? {
    var info = proc_bsdinfo()
    let size = Int32(MemoryLayout<proc_bsdinfo>.stride)
    errno = 0
    guard proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, size) == size else {
        let error = errno
        if error == EPERM || error == EACCES { return nil }
        if error == ESRCH || kill(pid, 0) == -1 && errno == ESRCH { throw messageError("The process has exited.") }
        throw messageError("Process details are unavailable.")
    }
    return "\(info.pbi_start_tvsec).\(info.pbi_start_tvusec)"
}

func inspectProcess(_ body: [String: Any]) throws -> [String: Any] {
    let pid = try processID(body)
    let identity = try processIdentity(pid)
    let fields = try systemOutput("/bin/ps", ["-ww", "-p", String(pid), "-o", "state=,rss=,vsz=,%mem=,etime=,lstart=,command="])
        .trimmingCharacters(in: .newlines).split(maxSplits: 10, whereSeparator: \.isWhitespace)
    guard fields.count == 11 else { throw messageError("Process details are unavailable.") }
    var path = [CChar](repeating: 0, count: Int(MAXPATHLEN) * 4)
    let resolved = proc_pidpath(pid, &path, UInt32(path.count)) > 0 ? String(cString: path) : ""
    let files = body["files"] as? Bool == true
        ? (try? systemOutput("/usr/sbin/lsof", ["-nP", "-p", String(pid)])) ?? "Open files are unavailable."
        : ""
    guard try processIdentity(pid) == identity else { throw messageError("The process changed while it was being inspected.") }
    return [
        "identity": identity ?? "", "path": resolved, "files": files,
        "state": String(fields[0]), "memory": (Int(fields[1]) ?? 0) * 1024, "virtualMemory": (Int(fields[2]) ?? 0) * 1024,
        "memoryPercent": String(fields[3]), "elapsed": String(fields[4]), "started": fields[5..<10].joined(separator: " "),
        "command": String(fields[10])
    ]
}

func signalProcess(_ body: [String: Any]) throws {
    let pid = try processID(body)
    guard pid > 1, pid != getpid(), let identity = try processIdentity(pid),
          identity == body["identity"] as? String else {
        throw messageError("The process is unavailable. Refresh the inspector if it has changed.")
    }
    guard kill(pid, body["force"] as? Bool == true ? SIGKILL : SIGTERM) == 0 else {
        throw NSError(domain: NSPOSIXErrorDomain, code: Int(errno))
    }
}

func thumbnail(_ path: String, size: CGFloat) async throws -> String {
    let file = try itemURL(path)
    let request = QLThumbnailGenerator.Request(fileAt: file, size: CGSize(width: size, height: size), scale: 1, representationTypes: .all)
    let result = try await QLThumbnailGenerator.shared.generateBestRepresentation(for: request)
    let model = result.type == .icon && file.pathExtension.lowercased() == "3mf" ? modelThumbnail(file, size: size) : nil
    if result.type == .icon && model == nil {
        guard let png = NSBitmapImageRep(cgImage: result.cgImage).representation(using: .png, properties: [:]) else {
            throw messageError("A preview is unavailable.")
        }
        return "data:image/png;base64," + png.base64EncodedString()
    }
    guard let jpeg = NSBitmapImageRep(cgImage: model ?? result.cgImage).representation(using: .jpeg, properties: [.compressionFactor: 0.8]) else {
        throw messageError("A preview is unavailable.")
    }
    return "data:image/jpeg;base64," + jpeg.base64EncodedString()
}

func pdfPage(_ path: String, index: Int, size: CGFloat) async throws -> [String: Any] {
    guard let document = PDFDocument(url: try itemURL(path)), let page = document.page(at: index),
          let tiff = page.thumbnail(of: CGSize(width: size, height: size), for: .cropBox).tiffRepresentation,
          let jpeg = NSBitmapImageRep(data: tiff)?.representation(using: .jpeg, properties: [.compressionFactor: 0.85]) else {
        throw messageError("A preview is unavailable.")
    }
    return ["source": "data:image/jpeg;base64," + jpeg.base64EncodedString(), "pages": document.pageCount]
}

func fetchPhotoLibrary(search: String) async throws -> PHFetchResult<PHAsset> {
    let status = await PHPhotoLibrary.requestAuthorization(for: .readWrite)
    guard status == .authorized || status == .limited else { throw messageError("Allow Nystem to access Photos in System Settings.") }
    let options = PHFetchOptions()
    options.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: true)]
    let assets = PHAsset.fetchAssets(with: options)
    let words = search.lowercased().split(separator: " ").map(String.init)
    if words.isEmpty { return assets }
    let matches = photoMatcher(words)
    var found: [PHAsset] = []
    assets.enumerateObjects { asset, _, _ in
        if matches(asset) { found.append(asset) }
    }
    return PHAsset.fetchAssets(in: PHAssetCollection.transientAssetCollection(with: found, title: nil), options: options)
}

func photoMatcher(_ words: [String]) -> (PHAsset) -> Bool {
    var albums: [String: Set<String>] = [:]
    PHAssetCollection.fetchAssetCollections(with: .album, subtype: .any, options: nil).enumerateObjects { album, _, _ in
        let matching = words.filter { album.localizedTitle?.localizedStandardContains($0) == true }
        if matching.isEmpty { return }
        PHAsset.fetchAssets(in: album, options: nil).enumerateObjects { asset, _, _ in
            matching.forEach { albums[$0, default: []].insert(asset.localIdentifier) }
        }
    }
    let monthNames = [Locale.current, Locale(identifier: "en_US")].map { locale in
        let formatter = DateFormatter()
        formatter.locale = locale
        return formatter.standaloneMonthSymbols.map { $0.lowercased() }
    }
    let subtypes: [(PHAssetMediaSubtype, String)] = [(.photoScreenshot, "screenshots"), (.photoLive, "live"),
        (.photoPanorama, "panoramas"), (.photoDepthEffect, "portraits"), (.photoHDR, "hdr"),
        (.videoTimelapse, "timelapse"), (.videoHighFrameRate, "slow-motion"), (.videoScreenRecording, "screenrecordings")]
    return { asset in
        var names = asset.mediaType == .video ? ["videos"] : asset.mediaType == .image ? ["photos", "images"] : []
        if asset.isFavorite { names += ["favorites", "favourites"] }
        names += subtypes.filter { asset.mediaSubtypes.contains($0.0) }.map(\.1)
        var date = ""
        var day = 0
        if let created = asset.creationDate {
            let parts = Calendar.current.dateComponents([.year, .month, .day], from: created)
            day = parts.day!
            date = String(format: "%04d-%02d-%02d", parts.year!, parts.month!, day)
            names += monthNames.map { $0[parts.month! - 1] }
        }
        return words.allSatisfy { word in
            albums[word]?.contains(asset.localIdentifier) == true
                || (word.count < 3 ? Int(word) == day : date.hasPrefix(word) || names.contains { $0.hasPrefix(word) })
        }
    }
}

func libraryAssets(_ assets: PHFetchResult<PHAsset>, offset: Int) -> [String: Any] {
    let end = assets.count - min(max(0, offset), assets.count)
    let start = max(0, end - 120)
    let items: [[String: Any]] = (start..<end).map { index in
        let asset = assets.object(at: index)
        return ["asset": asset.localIdentifier, "name": asset.creationDate?.formatted(date: .abbreviated, time: .shortened) ?? "Photo",
                "video": asset.mediaType == .video, "image": asset.mediaType == .image,
                "created": asset.creationDate?.timeIntervalSince1970 ?? 0,
                "modified": asset.modificationDate?.timeIntervalSince1970 ?? 0]
    }
    return ["items": items, "total": assets.count]
}

func libraryMonths(_ assets: PHFetchResult<PHAsset>) async -> [[String: Any]] {
    var months: [[String: Any]] = []
    var month: DateInterval?
    var first = 0
    assets.enumerateObjects { asset, index, _ in
        guard let created = asset.creationDate else { return }
        if month == nil || created >= month!.end {
            month = Calendar.current.dateInterval(of: .month, for: created)
            first = index
            months.append(["index": index, "created": created.timeIntervalSince1970, "asset": asset.localIdentifier,
                "modified": asset.modificationDate?.timeIntervalSince1970 ?? 0, "favorite": false])
        }
        months[months.count - 1]["count"] = index - first + 1
        if asset.isFavorite, months[months.count - 1]["favorite"] as? Bool == false {
            months[months.count - 1]["asset"] = asset.localIdentifier
            months[months.count - 1]["modified"] = asset.modificationDate?.timeIntervalSince1970 ?? 0
            months[months.count - 1]["favorite"] = true
        }
    }
    return months
}

func libraryThumbnail(_ id: String, size: CGFloat) async throws -> String {
    guard let asset = PHAsset.fetchAssets(withLocalIdentifiers: [id], options: nil).firstObject else { throw messageError("Photo unavailable.") }
    return try await withCheckedThrowingContinuation { continuation in
        let options = PHImageRequestOptions()
        options.deliveryMode = .highQualityFormat
        options.isNetworkAccessAllowed = true
        PHImageManager.default().requestImage(for: asset, targetSize: CGSize(width: size, height: size), contentMode: .aspectFit, options: options) { image, info in
            if info?[PHImageResultIsDegradedKey] as? Bool == true { return }
            guard let image, let cgImage = image.cgImage(forProposedRect: nil, context: nil, hints: nil),
                  let data = NSBitmapImageRep(cgImage: cgImage).representation(using: .jpeg, properties: [.compressionFactor: 0.85]) else {
                continuation.resume(throwing: messageError("Photo unavailable."))
                return
            }
            continuation.resume(returning: "data:image/jpeg;base64," + data.base64EncodedString())
        }
    }
}
