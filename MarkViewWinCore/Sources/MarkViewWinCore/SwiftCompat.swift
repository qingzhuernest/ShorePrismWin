import FoundationEssentials
#if os(Windows)
import WinSDK
#endif

// MARK: - Pure-Swift String, Hex & Date Formatting (Zero Foundation / Zero ICU)

internal extension StringProtocol {
    func firstRange(of needle: String) -> Range<Index>? {
        guard !needle.isEmpty else { return startIndex..<startIndex }
        var i = startIndex
        while i < endIndex {
            var a = i
            var b = needle.startIndex
            while a < endIndex && b < needle.endIndex && self[a] == needle[b] {
                a = index(after: a)
                b = needle.index(after: b)
            }
            if b == needle.endIndex {
                return i..<a
            }
            i = index(after: i)
        }
        return nil
    }
}

internal extension String {
    func trimWS() -> String {
        var start = startIndex
        var end = endIndex
        while start < end && (self[start].isWhitespace || self[start].isNewline) {
            start = index(after: start)
        }
        while end > start {
            let prev = index(before: end)
            if self[prev].isWhitespace || self[prev].isNewline {
                end = prev
            } else {
                break
            }
        }
        return String(self[start..<end])
    }

    func replaceAll(_ target: String, with replacement: String) -> String {
        guard !target.isEmpty else { return self }
        var result = ""
        result.reserveCapacity(count)
        let tChars = Array(target)
        let sChars = Array(self)
        let n = sChars.count
        let m = tChars.count
        var i = 0
        while i < n {
            if i + m <= n {
                var matched = true
                for j in 0..<m where sChars[i + j] != tChars[j] {
                    matched = false
                    break
                }
                if matched {
                    result.append(replacement)
                    i += m
                    continue
                }
            }
            result.append(sChars[i])
            i += 1
        }
        return result
    }

    func splitLines() -> [String] {
        var lines: [String] = []
        var cur = ""
        var prevCR = false
        for ch in self {
            if ch == "\r\n" {
                lines.append(cur)
                cur = ""
                prevCR = false
            } else if ch == "\r" {
                lines.append(cur)
                cur = ""
                prevCR = true
            } else if ch == "\n" {
                if !prevCR {
                    lines.append(cur)
                    cur = ""
                }
                prevCR = false
            } else {
                cur.append(ch)
                prevCR = false
            }
        }
        lines.append(cur)
        return lines
    }

    func percentDecode() -> String {
        let bytes = Array(utf8)
        var out: [UInt8] = []
        out.reserveCapacity(bytes.count)
        var i = 0
        while i < bytes.count {
            if bytes[i] == 0x25, i + 2 < bytes.count,
               let hi = hexNibble(bytes[i + 1]), let lo = hexNibble(bytes[i + 2]) {
                out.append((hi << 4) | lo)
                i += 3
            } else {
                out.append(bytes[i])
                i += 1
            }
        }
        return String(decoding: out, as: UTF8.self)
    }
}

internal func hexNibble(_ b: UInt8) -> UInt8? {
    if b >= 0x30 && b <= 0x39 { return b - 0x30 }
    if b >= 0x41 && b <= 0x46 { return b - 0x41 + 10 }
    if b >= 0x61 && b <= 0x66 { return b - 0x61 + 10 }
    return nil
}

internal func hexStr<T: BinaryInteger>(_ value: T, minWidth: Int = 0, upper: Bool = true) -> String {
    let raw = String(value, radix: 16, uppercase: upper)
    if raw.count >= minWidth { return raw }
    return String(repeating: "0", count: minWidth - raw.count) + raw
}

internal func fixedDecimal(_ value: Double, places: Int) -> String {
    if value.isNaN { return "NaN" }
    if value.isInfinite { return value < 0 ? "-Inf" : "Inf" }
    let neg = value < 0
    let absV = neg ? -value : value
    if places <= 0 {
        return (neg ? "-" : "") + "\(Int64(absV.rounded()))"
    }
    var scale = 1.0
    for _ in 0..<places { scale *= 10.0 }
    let scaled = Int64((absV * scale).rounded())
    let intScale = Int64(scale)
    let intPart = scaled / intScale
    let fracPart = scaled % intScale
    var fracStr = String(fracPart)
    if fracStr.count < places {
        fracStr = String(repeating: "0", count: places - fracStr.count) + fracStr
    }
    return "\(neg ? "-" : "")\(intPart).\(fracStr)"
}

internal func iso8601UTC(unixSeconds: UInt32) -> String {
    let secs = Int64(unixSeconds)
    let days = secs / 86400
    let rem = secs % 86400
    let hh = rem / 3600
    let mm = (rem % 3600) / 60
    let ss = rem % 60
    // Civil date from days since 1970-01-01 (Howard Hinnant algorithm)
    let z = days + 719468
    let era = (z >= 0 ? z : z - 146096) / 146097
    let doe = z - era * 146097
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365
    let y = yoe + era * 400
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100)
    let mp = (5 * doy + 2) / 153
    let d = doy - (153 * mp + 2) / 5 + 1
    let m = mp + (mp < 10 ? 3 : -9)
    let year = y + (m <= 2 ? 1 : 0)
    func pad2(_ n: Int64) -> String { n < 10 ? "0\(n)" : "\(n)" }
    return "\(year)-\(pad2(m))-\(pad2(d))T\(pad2(hh)):\(pad2(mm)):\(pad2(ss))Z"
}

internal func decodeUTF8Strict(_ data: Data) -> String? {
    var result = ""
    result.reserveCapacity(data.count)
    var decoder = UTF8()
    var iter = data.makeIterator()
    while true {
        switch decoder.decode(&iter) {
        case .scalarValue(let s): result.unicodeScalars.append(s)
        case .emptyInput: return result
        case .error: return nil
        }
    }
}

internal func decodeLatin1(_ data: Data) -> String {
    var s = ""
    s.reserveCapacity(data.count)
    for b in data {
        s.unicodeScalars.append(UnicodeScalar(b))
    }
    return s
}

internal func decodeUTF8OrLatin1(_ data: Data) -> String {
    decodeUTF8Strict(data) ?? decodeLatin1(data)
}

internal func decodeASCII(_ bytes: ArraySlice<UInt8>) -> String {
    var s = ""
    s.reserveCapacity(bytes.count)
    for b in bytes {
        s.unicodeScalars.append(UnicodeScalar(b))
    }
    return s
}

internal func decodeUTF16(_ data: Data, bigEndian: Bool) -> String {
    let bytes = Array(data)
    let pairCount = bytes.count / 2
    var units: [UInt16] = []
    units.reserveCapacity(pairCount)
    for i in 0..<pairCount {
        let b0 = UInt16(bytes[i * 2])
        let b1 = UInt16(bytes[i * 2 + 1])
        units.append(bigEndian ? ((b0 << 8) | b1) : (b0 | (b1 << 8)))
    }
    return String(decoding: units, as: UTF16.self)
}

// MARK: - Dynamic JSON Value backed by FoundationEssentials JSONDecoder / JSONEncoder

internal enum MiniJSON: Codable {
    case null
    case bool(Bool)
    case int(Int64)
    case double(Double)
    case string(String)
    case array([MiniJSON])
    case object([String: MiniJSON])

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .null
        } else if let b = try? container.decode(Bool.self) {
            self = .bool(b)
        } else if let i = try? container.decode(Int64.self) {
            self = .int(i)
        } else if let d = try? container.decode(Double.self) {
            self = .double(d)
        } else if let s = try? container.decode(String.self) {
            self = .string(s)
        } else if let a = try? container.decode([MiniJSON].self) {
            self = .array(a)
        } else if let o = try? container.decode([String: MiniJSON].self) {
            self = .object(o)
        } else {
            self = .null
        }
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .null: try container.encodeNil()
        case .bool(let b): try container.encode(b)
        case .int(let i): try container.encode(i)
        case .double(let d): try container.encode(d)
        case .string(let s): try container.encode(s)
        case .array(let a): try container.encode(a)
        case .object(let o): try container.encode(o)
        }
    }

    var stringValue: String? {
        if case .string(let s) = self { return s }
        return nil
    }

    var intValue: Int? {
        if case .int(let i) = self { return Int(i) }
        if case .double(let d) = self { return Int(d) }
        return nil
    }

    var arrayValue: [MiniJSON]? {
        if case .array(let a) = self { return a }
        return nil
    }

    var objectValue: [String: MiniJSON]? {
        if case .object(let o) = self { return o }
        return nil
    }

    var displayString: String {
        switch self {
        case .null: return "null"
        case .bool(let b): return b ? "true" : "false"
        case .int(let i): return "\(i)"
        case .double(let d): return "\(d)"
        case .string(let s): return s
        case .array, .object:
            let enc = JSONEncoder()
            if let d = try? enc.encode(self) { return String(decoding: d, as: UTF8.self) }
            return ""
        }
    }
}

// MARK: - Win32 Native Subprocess & File Attribute Helpers (Zero Foundation.Process / FileManager bridging)

#if os(Windows)
internal enum WinNativeHelper {
    static func isDirectory(_ path: String) -> Bool {
        let attrs: DWORD = path.withCString(encodedAs: UTF16.self) { GetFileAttributesW($0) }
        return attrs != INVALID_FILE_ATTRIBUTES && (attrs & DWORD(FILE_ATTRIBUTE_DIRECTORY)) != 0
    }

    static func fileExists(_ path: String) -> Bool {
        let attrs: DWORD = path.withCString(encodedAs: UTF16.self) { GetFileAttributesW($0) }
        return attrs != INVALID_FILE_ATTRIBUTES
    }

    static func fileSize(_ path: String) -> Int64 {
        var fad = WIN32_FILE_ATTRIBUTE_DATA()
        let ok = path.withCString(encodedAs: UTF16.self) {
            GetFileAttributesExW($0, GetFileExInfoStandard, &fad)
        }
        guard ok else { return 0 }
        return (Int64(fad.nFileSizeHigh) << 32) | Int64(fad.nFileSizeLow)
    }

    static func runCaptureStdout(exePath: String, arguments: [String], maxBytes: Int = 64 * 1024 * 1024) -> (exitCode: UInt32, data: Data)? {
        var sa = SECURITY_ATTRIBUTES()
        sa.nLength = DWORD(MemoryLayout<SECURITY_ATTRIBUTES>.size)
        sa.bInheritHandle = true

        var readPipe: HANDLE?
        var writePipe: HANDLE?
        guard CreatePipe(&readPipe, &writePipe, &sa, 0) else { return nil }
        defer {
            if let r = readPipe { CloseHandle(r) }
        }
        SetHandleInformation(readPipe, DWORD(HANDLE_FLAG_INHERIT), 0)

        var si = STARTUPINFOW()
        si.cb = DWORD(MemoryLayout<STARTUPINFOW>.size)
        si.dwFlags = DWORD(STARTF_USESTDHANDLES) | DWORD(STARTF_USESHOWWINDOW)
        si.wShowWindow = WORD(SW_HIDE)
        si.hStdOutput = writePipe
        si.hStdError = writePipe

        var pi = PROCESS_INFORMATION()

        func quoteArg(_ a: String) -> String {
            if a.isEmpty || a.contains(" ") || a.contains("\t") || a.contains("\"") {
                return "\"" + a.replaceAll("\"", with: "\\\"") + "\""
            }
            return a
        }

        let cmdLine = ([quoteArg(exePath)] + arguments.map(quoteArg)).joined(separator: " ")
        var cmdBuf = Array(cmdLine.utf16) + [0]

        let created = cmdBuf.withUnsafeMutableBufferPointer { buf in
            CreateProcessW(
                nil,
                buf.baseAddress,
                nil,
                nil,
                true,
                DWORD(CREATE_NO_WINDOW),
                nil,
                nil,
                &si,
                &pi
            )
        }
        if let w = writePipe { CloseHandle(w); writePipe = nil }
        guard created else { return nil }
        defer {
            CloseHandle(pi.hThread)
            CloseHandle(pi.hProcess)
        }

        var output = Data()
        var chunk = [UInt8](repeating: 0, count: 65536)
        while output.count < maxBytes {
            var bytesRead: DWORD = 0
            let toRead = DWORD(min(chunk.count, maxBytes - output.count))
            let ok = chunk.withUnsafeMutableBytes { ptr in
                ReadFile(readPipe, ptr.baseAddress, toRead, &bytesRead, nil)
            }
            if !ok || bytesRead == 0 { break }
            output.append(contentsOf: chunk[0..<Int(bytesRead)])
        }

        if output.count >= maxBytes {
            TerminateProcess(pi.hProcess, 0)
        }
        WaitForSingleObject(pi.hProcess, 15000)
        var exitCode: DWORD = 0
        GetExitCodeProcess(pi.hProcess, &exitCode)
        return (UInt32(exitCode), output)
    }
}
#endif
