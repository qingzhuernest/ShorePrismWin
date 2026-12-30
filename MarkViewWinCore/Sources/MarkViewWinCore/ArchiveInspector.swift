import Foundation
#if os(Windows)
import WinSDK
#endif

public struct ArchiveEntry: Identifiable, Sendable, Equatable, Hashable, Codable {
    public let id: String
    public let path: String
    public let isDirectory: Bool
    public let compressedSize: Int64
    public let uncompressedSize: Int64
    public let compressionMethod: UInt16
    public let dataOffset: Int64
}

public enum ArchiveFormat: String, Sendable, Codable {
    case zip = "ZIP"
    case tar = "TAR"
    case tarGzip = "TAR.GZ"
    case gzip = "GZIP"
    case sevenZip = "7Z"
    case rar = "RAR"
    case xz = "XZ"
    case bzip2 = "BZ2"
    case cab = "CAB"
    case iso = "ISO"
    case zstd = "ZST"
    case tarZstd = "TAR.ZST"
    case tarXz = "TAR.XZ"
    case tarBzip2 = "TAR.BZ2"
    case unknown = "Unknown"
}

public enum ArchiveInspectorError: LocalizedError {
    case passwordRequired
    case toolUnavailable(String)
    case listFailed(String)

    public var errorDescription: String? {
        switch self {
        case .passwordRequired:
            return L10n.s("该归档已加密目录头，需要口令", "Archive is encrypted and requires a password.")
        case .toolUnavailable(let tool):
            return L10n.s("未检测到 \(tool)，无法浏览此归档格式", "\(tool) is not installed; unable to inspect this archive format.")
        case .listFailed(let msg):
            return L10n.s("无法读取归档目录：\(msg)", "Unable to read archive contents: \(msg)")
        }
    }
}

public struct ArchiveListing: Sendable, Codable {
    public let format: ArchiveFormat
    public let entries: [ArchiveEntry]
    public let totalUncompressedBytes: Int64
}

/// Pure-Swift zero-extract ZIP64/TAR/GZIP browser (with Win32 GB18030 Chinese filename decoding)
/// plus Windows built-in bsdtar (`tar.exe`) & optional `7z.exe` fallback for 7z/RAR/XZ/BZ2/ZST.
public enum ArchiveInspector {
    public static func list(url: URL, password: String = "") throws -> ArchiveListing {
        let mapped = try MappedFile(url: url)
        guard mapped.fileSize > 0 else {
            return ArchiveListing(format: .unknown, entries: [], totalUncompressedBytes: 0)
        }

        let head = mapped.readBytes(offset: 0, length: min(512, Int(min(mapped.fileSize, 512))))
        let bytes = [UInt8](head)
        let ext = url.pathExtension.lowercased()
        let nameLower = url.lastPathComponent.lowercased()

        if bytes.count >= 4 && bytes[0] == 0x50 && bytes[1] == 0x4B && (bytes[2] == 0x03 || bytes[2] == 0x05) {
            return try listZIP(mapped: mapped)
        }
        if bytes.count >= 2 && bytes[0] == 0x1F && bytes[1] == 0x8B {
            return try listGZIP(url: url, mapped: mapped)
        }
        if isTARHeader(bytes) {
            return listTAR(mapped: mapped)
        }

        // Fall back to Windows built-in bsdtar (`tar.exe` on Windows 11 supports tar.xz, tar.bz2, tar.zst, 7z, rar, etc.!)
        let fmt: ArchiveFormat
        if ext == "7z" { fmt = .sevenZip }
        else if ext == "rar" { fmt = .rar }
        else if nameLower.hasSuffix(".tar.xz") || ext == "txz" { fmt = .tarXz }
        else if nameLower.hasSuffix(".tar.bz2") || ext == "tbz2" { fmt = .tarBzip2 }
        else if nameLower.hasSuffix(".tar.zst") || ext == "tzst" { fmt = .tarZstd }
        else if ext == "xz" { fmt = .xz }
        else if ext == "bz2" { fmt = .bzip2 }
        else if ext == "zst" { fmt = .zstd }
        else if ext == "cab" { fmt = .cab }
        else if ext == "iso" { fmt = .iso }
        else { fmt = .unknown }

        if let tarList = try? listWithWindowsTar(url: url, format: fmt), !tarList.entries.isEmpty {
            return tarList
        }
        return ArchiveListing(format: fmt, entries: [], totalUncompressedBytes: 0)
    }

    public static func extractEntry(
        _ entry: ArchiveEntry,
        format: ArchiveFormat,
        from url: URL,
        maxBytes: Int = 64 * 1024 * 1024,
        password: String = ""
    ) throws -> Data {
        guard !entry.isDirectory else { return Data() }

        switch format {
        case .tar:
            let mapped = try MappedFile(url: url)
            let readLen = Int(min(entry.uncompressedSize, Int64(maxBytes)))
            return mapped.readBytes(offset: entry.dataOffset, length: readLen)

        case .gzip:
            let raw = try Data(contentsOf: url)
            return PureSwiftInflate.gunzip(raw, maxOutputBytes: maxBytes) ?? Data()

        case .tarGzip:
            if let streamed = try? extractWithWindowsTar(entry, from: url, maxBytes: maxBytes), !streamed.isEmpty {
                return streamed
            }
            if entry.dataOffset >= 0 {
                let raw = try Data(contentsOf: url)
                guard let decompressed = PureSwiftInflate.gunzip(raw, maxOutputBytes: max(128 * 1024 * 1024, maxBytes)) else {
                    return Data()
                }
                let start = Int(entry.dataOffset)
                let len = Int(min(entry.uncompressedSize, Int64(maxBytes)))
                guard start >= 0, start < decompressed.count else { return Data() }
                return decompressed.subdata(in: start..<min(start + len, decompressed.count))
            }
            return Data()

        case .zip:
            if entry.dataOffset >= 0 {
                let mapped = try MappedFile(url: url)
                return extractZIPEntry(entry, from: mapped, maxBytes: maxBytes)
            }
            return try extractWithWindowsTar(entry, from: url, maxBytes: maxBytes)

        default:
            return try extractWithWindowsTar(entry, from: url, maxBytes: maxBytes)
        }
    }

    /// Convenience helper for DOCX / XLSX / PPTX / EPUB parsers to extract a single ZIP entry by relative path.
    public static func extractZIPFile(named targetPath: String, from url: URL, maxBytes: Int = 32 * 1024 * 1024) -> Data? {
        guard let mapped = try? MappedFile(url: url),
              let listing = try? listZIP(mapped: mapped) else { return nil }
        let wanted = normalizeZIPPath(targetPath)
        guard let entry = listing.entries.first(where: { normalizeZIPPath($0.path) == wanted }) else {
            return nil
        }
        let data = extractZIPEntry(entry, from: mapped, maxBytes: maxBytes)
        return data.isEmpty && entry.uncompressedSize > 0 ? nil : data
    }

    public static func extractZIPFiles(from url: URL, matching predicate: (ArchiveEntry) -> Bool) -> [String: Data] {
        guard let mapped = try? MappedFile(url: url),
              let listing = try? listZIP(mapped: mapped) else { return [:] }
        var out: [String: Data] = [:]
        for entry in listing.entries where !entry.isDirectory && predicate(entry) {
            let data = extractZIPEntry(entry, from: mapped, maxBytes: 32 * 1024 * 1024)
            if !data.isEmpty || entry.uncompressedSize == 0 {
                out[entry.path] = data
            }
        }
        return out
    }

    // MARK: - Windows Built-in bsdtar (`C:\Windows\System32\tar.exe`)

    private static var windowsTarPath: String? {
        #if os(Windows)
        let candidate = "C:\\Windows\\System32\\tar.exe"
        return FileManager.default.fileExists(atPath: candidate) ? candidate : nil
        #else
        return "/usr/bin/tar"
        #endif
    }

    private static func listWithWindowsTar(url: URL, format: ArchiveFormat) throws -> ArchiveListing {
        guard let tarExe = windowsTarPath else {
            throw ArchiveInspectorError.toolUnavailable("tar.exe")
        }
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: tarExe)
        proc.arguments = ["-tvf", normalizeWinPath(url)]
        let outPipe = Pipe()
        proc.standardOutput = outPipe
        proc.standardError = Pipe()
        try proc.run()
        let outData = outPipe.fileHandleForReading.readDataToEndOfFile()
        proc.waitUntilExit()
        guard proc.terminationStatus == 0,
              let stdout = String(data: outData, encoding: .utf8) ?? String(data: outData, encoding: .isoLatin1) else {
            throw ArchiveInspectorError.listFailed("tar exit \(proc.terminationStatus)")
        }
        var entries: [ArchiveEntry] = []
        var totalUncomp: Int64 = 0
        for rawLine in stdout.components(separatedBy: .newlines) {
            let line = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !line.isEmpty else { continue }
            let isDir = line.hasPrefix("d")
            var tokens: [Substring] = []
            var idx = line.startIndex
            while idx < line.endIndex && tokens.count < 8 {
                while idx < line.endIndex && line[idx].isWhitespace { idx = line.index(after: idx) }
                let start = idx
                while idx < line.endIndex && !line[idx].isWhitespace { idx = line.index(after: idx) }
                if start < idx { tokens.append(line[start..<idx]) }
            }
            while idx < line.endIndex && line[idx].isWhitespace { idx = line.index(after: idx) }
            guard tokens.count == 8, idx < line.endIndex else { continue }
            var path = String(line[idx...])
            if path.hasPrefix("./") { path = String(path.dropFirst(2)) }
            guard !path.isEmpty, path != "." else { continue }
            let size = Int64(tokens[4]) ?? 0
            entries.append(ArchiveEntry(
                id: "\(entries.count)-\(path)",
                path: path,
                isDirectory: isDir || path.hasSuffix("/"),
                compressedSize: size,
                uncompressedSize: size,
                compressionMethod: 0,
                dataOffset: -1
            ))
            if !isDir { totalUncomp += size }
        }
        return ArchiveListing(format: format, entries: entries, totalUncompressedBytes: totalUncomp)
    }

    private static func extractWithWindowsTar(_ entry: ArchiveEntry, from url: URL, maxBytes: Int) throws -> Data {
        guard let tarExe = windowsTarPath else { return Data() }
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: tarExe)
        proc.arguments = ["-xOf", normalizeWinPath(url), entry.path]
        let outPipe = Pipe()
        proc.standardOutput = outPipe
        proc.standardError = Pipe()
        try proc.run()
        let data = outPipe.fileHandleForReading.readData(ofLength: maxBytes)
        if proc.isRunning { proc.terminate() }
        proc.waitUntilExit()
        return data
    }

    // MARK: - Pure-Swift ZIP64 Parser & Extractor (UTF-8 + Win32 GB18030)

    private static func decodeArchiveFilename(_ data: Data) -> String {
        if let utf8 = String(data: data, encoding: .utf8) {
            return utf8
        }
        #if os(Windows)
        // Decode legacy Windows Chinese GB18030 (CP 54936) or GBK (CP 936)
        for cp: UINT in [54936, 936] {
            let decoded: String? = data.withUnsafeBytes { raw in
                guard let base = raw.bindMemory(to: CChar.self).baseAddress, !data.isEmpty else { return nil }
                let needed = MultiByteToWideChar(cp, 0, base, Int32(data.count), nil, 0)
                guard needed > 0 else { return nil }
                var wbuf = [WCHAR](repeating: 0, count: Int(needed) + 1)
                let written = MultiByteToWideChar(cp, 0, base, Int32(data.count), &wbuf, needed)
                guard written > 0 else { return nil }
                return String(decodingCString: wbuf, as: UTF16.self)
            }
            if let s = decoded, !s.isEmpty { return s }
        }
        #endif
        return String(data: data, encoding: .isoLatin1) ?? "entry"
    }

    private static func extractZIPEntry(_ entry: ArchiveEntry, from mapped: MappedFile, maxBytes: Int) -> Data {
        guard entry.dataOffset >= 0, entry.dataOffset + 30 <= mapped.fileSize else { return Data() }
        let lfh = mapped.readBytes(offset: entry.dataOffset, length: 30)
        guard lfh.count == 30, readUInt32(lfh, 0) == 0x04034b50 else { return Data() }
        let nameLen = Int64(readUInt16(lfh, 26))
        let extraLen = Int64(readUInt16(lfh, 28))
        let payloadOffset = entry.dataOffset + 30 + nameLen + extraLen
        guard payloadOffset >= 0, payloadOffset <= mapped.fileSize else { return Data() }

        let readCompLen = Int(min(max(entry.compressedSize, 0), Int64(maxBytes)))
        let rawPayload = mapped.readBytes(offset: payloadOffset, length: readCompLen)

        if entry.compressionMethod == 0 {
            return rawPayload
        } else if entry.compressionMethod == 8 {
            return PureSwiftInflate.inflateRaw(rawPayload, maxOutputBytes: maxBytes) ?? Data()
        }
        return Data()
    }

    private static func listZIP(mapped: MappedFile) throws -> ArchiveListing {
        let size = mapped.fileSize
        let searchWindow = Int(min(size, 65557))
        let tailOffset = size - Int64(searchWindow)
        let tail = mapped.readBytes(offset: tailOffset, length: searchWindow)
        let bytes = [UInt8](tail)

        var eocdIndex = -1
        if bytes.count >= 22 {
            for i in stride(from: bytes.count - 22, through: 0, by: -1) {
                if bytes[i] == 0x50 && bytes[i + 1] == 0x4B && bytes[i + 2] == 0x05 && bytes[i + 3] == 0x06 {
                    eocdIndex = i
                    break
                }
            }
        }
        guard eocdIndex >= 0 else {
            return ArchiveListing(format: .zip, entries: [], totalUncompressedBytes: 0)
        }

        var cdSize = Int64(readUInt32(tail, eocdIndex + 12))
        var cdOffset = Int64(readUInt32(tail, eocdIndex + 16))

        if (cdOffset == 0xFFFF_FFFF || cdSize == 0xFFFF_FFFF), eocdIndex >= 20 {
            let locIdx = eocdIndex - 20
            if readUInt32(tail, locIdx) == 0x07064B50 {
                let z64EocdOffset = Int64(bitPattern: readUInt64(tail, locIdx + 8))
                if z64EocdOffset >= 0 && z64EocdOffset + 56 <= size {
                    let z64 = mapped.readBytes(offset: z64EocdOffset, length: 56)
                    if z64.count == 56 && readUInt32(z64, 0) == 0x06064B50 {
                        cdSize = Int64(bitPattern: readUInt64(z64, 40))
                        cdOffset = Int64(bitPattern: readUInt64(z64, 48))
                    }
                }
            }
        }

        guard cdOffset >= 0, cdSize > 0, cdOffset + cdSize <= size else {
            return ArchiveListing(format: .zip, entries: [], totalUncompressedBytes: 0)
        }

        let cdData = mapped.readBytes(offset: cdOffset, length: Int(min(cdSize, 64 * 1024 * 1024)))
        var cursor = 0
        var entries: [ArchiveEntry] = []
        var totalUncomp: Int64 = 0

        while cursor + 46 <= cdData.count {
            guard readUInt32(cdData, cursor) == 0x02014b50 else { break }
            let method = readUInt16(cdData, cursor + 10)
            let rawComp32 = readUInt32(cdData, cursor + 20)
            let rawUncomp32 = readUInt32(cdData, cursor + 24)
            var compSize = Int64(rawComp32)
            var uncompSize = Int64(rawUncomp32)
            let nameLen = Int(readUInt16(cdData, cursor + 28))
            let extraLen = Int(readUInt16(cdData, cursor + 30))
            let commentLen = Int(readUInt16(cdData, cursor + 32))
            let rawOffset32 = readUInt32(cdData, cursor + 42)
            var localHeaderOffset = Int64(rawOffset32)

            let nameStart = cursor + 46
            let nameEnd = nameStart + nameLen
            guard nameEnd <= cdData.count else { break }

            if (rawUncomp32 == 0xFFFF_FFFF || rawComp32 == 0xFFFF_FFFF || rawOffset32 == 0xFFFF_FFFF),
               nameEnd + extraLen <= cdData.count {
                var ePos = nameEnd
                let eLimit = nameEnd + extraLen
                while ePos + 4 <= eLimit {
                    let tag = readUInt16(cdData, ePos)
                    let sz = Int(readUInt16(cdData, ePos + 2))
                    let fieldStart = ePos + 4
                    let fieldEnd = fieldStart + sz
                    guard fieldEnd <= eLimit else { break }
                    if tag == 0x0001 {
                        var fCur = fieldStart
                        if rawUncomp32 == 0xFFFF_FFFF && fCur + 8 <= fieldEnd {
                            uncompSize = Int64(bitPattern: readUInt64(cdData, fCur))
                            fCur += 8
                        }
                        if rawComp32 == 0xFFFF_FFFF && fCur + 8 <= fieldEnd {
                            compSize = Int64(bitPattern: readUInt64(cdData, fCur))
                            fCur += 8
                        }
                        if rawOffset32 == 0xFFFF_FFFF && fCur + 8 <= fieldEnd {
                            localHeaderOffset = Int64(bitPattern: readUInt64(cdData, fCur))
                        }
                        break
                    }
                    ePos = fieldEnd
                }
            }

            let nameData = cdData.subdata(in: nameStart..<nameEnd)
            let path = decodeArchiveFilename(nameData)
            let isDir = path.hasSuffix("/")

            entries.append(ArchiveEntry(
                id: "\(entries.count)-\(path)",
                path: path,
                isDirectory: isDir,
                compressedSize: compSize,
                uncompressedSize: uncompSize,
                compressionMethod: method,
                dataOffset: localHeaderOffset
            ))
            totalUncomp += uncompSize
            cursor = nameEnd + extraLen + commentLen
        }

        return ArchiveListing(format: .zip, entries: entries, totalUncompressedBytes: totalUncomp)
    }

    // MARK: - GZIP & POSIX TAR

    private static func listGZIP(url: URL, mapped: MappedFile) throws -> ArchiveListing {
        let headCompressed = mapped.readBytes(offset: 0, length: Int(min(mapped.fileSize, 32768)))
        if let headDec = PureSwiftInflate.gunzip(headCompressed, maxOutputBytes: 2048),
           headDec.count >= 512,
           isTARHeader([UInt8](headDec.prefix(512))) {
            if let tarList = try? listWithWindowsTar(url: url, format: .tarGzip), !tarList.entries.isEmpty {
                return tarList
            }
            let raw = try Data(contentsOf: url)
            if let dec = PureSwiftInflate.gunzip(raw, maxOutputBytes: 128 * 1024 * 1024) {
                return listTAR(data: dec, format: .tarGzip)
            }
        }
        var innerName = url.lastPathComponent
        if innerName.lowercased().hasSuffix(".gz") { innerName = String(innerName.dropLast(3)) }
        else if innerName.lowercased().hasSuffix(".gzip") { innerName = String(innerName.dropLast(5)) }
        if innerName.isEmpty { innerName = "decompressed.bin" }

        var uncompSize = mapped.fileSize
        if mapped.fileSize >= 18 {
            let trailer = mapped.readBytes(offset: mapped.fileSize - 4, length: 4)
            let isize = Int64(readUInt32(trailer, 0))
            if isize > 0 { uncompSize = isize }
        }
        let entry = ArchiveEntry(
            id: "0-\(innerName)",
            path: innerName,
            isDirectory: false,
            compressedSize: mapped.fileSize,
            uncompressedSize: uncompSize,
            compressionMethod: 8,
            dataOffset: 0
        )
        return ArchiveListing(format: .gzip, entries: [entry], totalUncompressedBytes: uncompSize)
    }

    private static func isTARHeader(_ bytes: [UInt8]) -> Bool {
        guard bytes.count >= 263 else { return false }
        if String(bytes: bytes[257..<262], encoding: .ascii) == "ustar" { return true }
        guard bytes.count >= 512, bytes[0] != 0 else { return false }
        let chkStr = String(bytes: bytes[148..<156].prefix(while: { $0 != 0 }), encoding: .ascii)?
            .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard let expected = Int(chkStr, radix: 8) else { return false }
        var sum = 0
        for i in 0..<512 {
            sum += (i >= 148 && i < 156) ? 32 : Int(bytes[i])
        }
        return sum == expected
    }

    private static func listTAR(mapped: MappedFile) -> ArchiveListing {
        var offset: Int64 = 0
        var entries: [ArchiveEntry] = []
        var totalUncomp: Int64 = 0
        while offset + 512 <= mapped.fileSize {
            let block = mapped.readBytes(offset: offset, length: 512)
            if block.allSatisfy({ $0 == 0 }) { break }
            let name = parseTARName(block: block)
            guard !name.isEmpty else { break }
            let sizeData = block.subdata(in: 124..<136)
            let sizeStr = String(bytes: sizeData.prefix(while: { $0 != 0 }), encoding: .ascii)?
                .trimmingCharacters(in: .whitespacesAndNewlines) ?? "0"
            let fileSize = Int64(sizeStr, radix: 8) ?? 0
            let isDir = (block[156] == 0x35) || name.hasSuffix("/")
            entries.append(ArchiveEntry(
                id: "\(entries.count)-\(name)",
                path: name,
                isDirectory: isDir,
                compressedSize: fileSize,
                uncompressedSize: fileSize,
                compressionMethod: 0,
                dataOffset: offset + 512
            ))
            totalUncomp += fileSize
            offset += 512 + ((fileSize + 511) / 512) * 512
        }
        return ArchiveListing(format: .tar, entries: entries, totalUncompressedBytes: totalUncomp)
    }

    private static func listTAR(data: Data, format: ArchiveFormat) -> ArchiveListing {
        var offset = 0
        var entries: [ArchiveEntry] = []
        var totalUncomp: Int64 = 0
        while offset + 512 <= data.count {
            let block = data.subdata(in: offset..<(offset + 512))
            if block.allSatisfy({ $0 == 0 }) { break }
            let name = parseTARName(block: block)
            guard !name.isEmpty else { break }
            let sizeData = block.subdata(in: 124..<136)
            let sizeStr = String(bytes: sizeData.prefix(while: { $0 != 0 }), encoding: .ascii)?
                .trimmingCharacters(in: .whitespacesAndNewlines) ?? "0"
            let fileSize = Int64(sizeStr, radix: 8) ?? 0
            let isDir = (block[156] == 0x35) || name.hasSuffix("/")
            entries.append(ArchiveEntry(
                id: "\(entries.count)-\(name)",
                path: name,
                isDirectory: isDir,
                compressedSize: fileSize,
                uncompressedSize: fileSize,
                compressionMethod: 0,
                dataOffset: Int64(offset + 512)
            ))
            totalUncomp += fileSize
            offset += 512 + Int(((fileSize + 511) / 512) * 512)
        }
        return ArchiveListing(format: format, entries: entries, totalUncompressedBytes: totalUncomp)
    }

    private static func parseTARName(block: Data) -> String {
        let baseName = String(bytes: block.subdata(in: 0..<100).prefix(while: { $0 != 0 }), encoding: .utf8) ?? ""
        let prefix = String(bytes: block.subdata(in: 345..<500).prefix(while: { $0 != 0 }), encoding: .utf8) ?? ""
        return (!prefix.isEmpty && !baseName.isEmpty) ? "\(prefix)/\(baseName)" : baseName
    }

    private static func normalizeZIPPath(_ path: String) -> String {
        var s = path.replacingOccurrences(of: "\\", with: "/")
        while s.hasPrefix("/") { s.removeFirst() }
        return s.lowercased()
    }

    private static func readUInt16(_ data: Data, _ offset: Int) -> UInt16 {
        guard offset + 2 <= data.count else { return 0 }
        return UInt16(data[offset]) | (UInt16(data[offset + 1]) << 8)
    }

    private static func readUInt32(_ data: Data, _ offset: Int) -> UInt32 {
        guard offset + 4 <= data.count else { return 0 }
        return UInt32(data[offset])
            | (UInt32(data[offset + 1]) << 8)
            | (UInt32(data[offset + 2]) << 16)
            | (UInt32(data[offset + 3]) << 24)
    }

    private static func readUInt64(_ data: Data, _ offset: Int) -> UInt64 {
        guard offset + 8 <= data.count else { return 0 }
        return UInt64(readUInt32(data, offset)) | (UInt64(readUInt32(data, offset + 4)) << 32)
    }
}
