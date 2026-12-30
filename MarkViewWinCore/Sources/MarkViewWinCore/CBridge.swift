import Foundation

@inline(__always)
private func ensureRuntimeReady() {}

// MARK: - JSON Serialization Helpers for C# P/Invoke Interop

private struct ErrorEnvelope: Codable {
    let error: String
}

private struct TextPreviewPayload: Codable {
    let text: String
    let encoding: String
    let totalBytes: Int64
    let isTruncated: Bool
    let lineCount: Int
}

private struct HexPagePayload: Codable {
    let fileSize: Int64
    let totalRows: Int64
    let startRow: Int64
    let rows: [HexRow]
}

private struct HexSearchPayload: Codable {
    let found: Bool
    let offset: Int64
}

private struct ExtractedFilePayload: Codable {
    let tempPath: String
    let byteCount: Int
}

private func allocCString(_ string: String) -> UnsafeMutablePointer<CChar> {
    let utf8 = Array(string.utf8)
    let ptr = UnsafeMutablePointer<CChar>.allocate(capacity: utf8.count + 1)
    for i in 0..<utf8.count {
        ptr[i] = CChar(bitPattern: utf8[i])
    }
    ptr[utf8.count] = 0
    return ptr
}

private func encodeJSONCString<T: Encodable>(_ value: T) -> UnsafeMutablePointer<CChar> {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.withoutEscapingSlashes]
    if let data = try? encoder.encode(value),
       let json = String(data: data, encoding: .utf8) {
        return allocCString(json)
    }
    return allocCString("{\"error\":\"JSON encoding failed\"}")
}

private func errorCString(_ message: String) -> UnsafeMutablePointer<CChar> {
    encodeJSONCString(ErrorEnvelope(error: message))
}

// MARK: - Exported C ABI for WinUI 3 (.NET P/Invoke)

@_cdecl("mv_free_string")
public func mv_free_string(_ ptr: UnsafeMutablePointer<CChar>?) {
    ptr?.deallocate()
}

@_cdecl("mv_core_version")
public func mv_core_version() -> UnsafeMutablePointer<CChar> {
    ensureRuntimeReady()
    #if arch(arm64)
    return allocCString("ShorePrism SwiftCore 2.4.1-win-arm64")
    #elseif arch(x86_64)
    return allocCString("ShorePrism SwiftCore 2.4.1-win-x64")
    #elseif arch(i386)
    return allocCString("ShorePrism SwiftCore 2.4.1-win-x86")
    #else
    return allocCString("ShorePrism SwiftCore 2.4.1-win")
    #endif
}

@_cdecl("mv_set_language")
public func mv_set_language(_ code: UnsafePointer<CChar>?) {
    ensureRuntimeReady()
    guard let code else { return }
    let raw = String(cString: code)
    switch raw.lowercased() {
    case "zh", "zh-hans", "zhhans": L10n.currentLanguage = .zhHans
    case "en": L10n.currentLanguage = .en
    default: L10n.currentLanguage = .system
    }
}

@_cdecl("mv_inspect_file")
public func mv_inspect_file(_ pathPtr: UnsafePointer<CChar>?) -> UnsafeMutablePointer<CChar> {
    ensureRuntimeReady()
    guard let pathPtr else { return errorCString("Null path") }
    let path = String(cString: pathPtr)
    let result = FileSniffer.inspect(url: urlFromNativePath(path))
    return encodeJSONCString(result)
}

@_cdecl("mv_hex_rows")
public func mv_hex_rows(_ pathPtr: UnsafePointer<CChar>?, _ startRow: Int64, _ rowCount: Int32) -> UnsafeMutablePointer<CChar> {
    ensureRuntimeReady()
    guard let pathPtr else { return errorCString("Null path") }
    let path = String(cString: pathPtr)
    do {
        let mapped = try MappedFile(url: urlFromNativePath(path))
        let rows = HexEngine.renderRows(mapped: mapped, startRow: max(0, startRow), rowCount: Int(max(1, min(rowCount, 1000))))
        let payload = HexPagePayload(
            fileSize: mapped.fileSize,
            totalRows: HexEngine.totalRows(fileSize: mapped.fileSize),
            startRow: startRow,
            rows: rows
        )
        return encodeJSONCString(payload)
    } catch {
        return errorCString(error.localizedDescription)
    }
}

@_cdecl("mv_hex_search")
public func mv_hex_search(_ pathPtr: UnsafePointer<CChar>?, _ queryPtr: UnsafePointer<CChar>?, _ startOffset: Int64) -> UnsafeMutablePointer<CChar> {
    ensureRuntimeReady()
    guard let pathPtr, let queryPtr else { return errorCString("Null argument") }
    do {
        let mapped = try MappedFile(url: urlFromNativePath(String(cString: pathPtr)))
        if let found = HexEngine.search(mapped: mapped, query: String(cString: queryPtr), startOffset: max(0, startOffset)) {
            return encodeJSONCString(HexSearchPayload(found: true, offset: found))
        }
        return encodeJSONCString(HexSearchPayload(found: false, offset: -1))
    } catch {
        return errorCString(error.localizedDescription)
    }
}

@_cdecl("mv_hex_strings")
public func mv_hex_strings(_ pathPtr: UnsafePointer<CChar>?, _ minLength: Int32, _ maxResults: Int32) -> UnsafeMutablePointer<CChar> {
    ensureRuntimeReady()
    guard let pathPtr else { return errorCString("Null path") }
    do {
        let mapped = try MappedFile(url: urlFromNativePath(String(cString: pathPtr)))
        let entries = HexEngine.extractStringEntries(mapped: mapped, minLength: Int(max(3, minLength)), maxResults: Int(max(1, min(maxResults, 2000))))
        return encodeJSONCString(entries)
    } catch {
        return errorCString(error.localizedDescription)
    }
}

@_cdecl("mv_binary_analyze")
public func mv_binary_analyze(_ pathPtr: UnsafePointer<CChar>?) -> UnsafeMutablePointer<CChar> {
    ensureRuntimeReady()
    guard let pathPtr else { return errorCString("Null path") }
    do {
        let mapped = try MappedFile(url: urlFromNativePath(String(cString: pathPtr)))
        let info = BinaryDisassembler.analyzeStructure(mapped: mapped)
        return encodeJSONCString(info)
    } catch {
        return errorCString(error.localizedDescription)
    }
}

@_cdecl("mv_binary_disasm")
public func mv_binary_disasm(
    _ pathPtr: UnsafePointer<CChar>?,
    _ startOffset: Int64,
    _ baseVirtualAddress: UInt64,
    _ archPtr: UnsafePointer<CChar>?,
    _ maxInstructions: Int32
) -> UnsafeMutablePointer<CChar> {
    ensureRuntimeReady()
    guard let pathPtr else { return errorCString("Null path") }
    let archRaw = archPtr.map { String(cString: $0).lowercased() } ?? "arm64"
    let arch: DisassemblyArch = (archRaw == "x86_64" || archRaw == "x64") ? .x86_64 : .arm64
    do {
        let mapped = try MappedFile(url: urlFromNativePath(String(cString: pathPtr)))
        let lines = BinaryDisassembler.disassemble(
            mapped: mapped,
            startOffset: max(0, startOffset),
            baseVirtualAddress: baseVirtualAddress,
            arch: arch,
            maxInstructions: Int(max(1, min(maxInstructions, 500)))
        )
        return encodeJSONCString(lines)
    } catch {
        return errorCString(error.localizedDescription)
    }
}

@_cdecl("mv_binary_data_inspector")
public func mv_binary_data_inspector(_ pathPtr: UnsafePointer<CChar>?, _ offset: Int64) -> UnsafeMutablePointer<CChar> {
    ensureRuntimeReady()
    guard let pathPtr else { return errorCString("Null path") }
    do {
        let mapped = try MappedFile(url: urlFromNativePath(String(cString: pathPtr)))
        guard let res = BinaryDisassembler.inspectBytes(mapped: mapped, offset: max(0, offset)) else {
            return errorCString("Offset out of bounds")
        }
        return encodeJSONCString(res)
    } catch {
        return errorCString(error.localizedDescription)
    }
}

@_cdecl("mv_archive_list")
public func mv_archive_list(_ pathPtr: UnsafePointer<CChar>?) -> UnsafeMutablePointer<CChar> {
    ensureRuntimeReady()
    guard let pathPtr else { return errorCString("Null path") }
    do {
        let listing = try ArchiveInspector.list(url: urlFromNativePath(String(cString: pathPtr)))
        return encodeJSONCString(listing)
    } catch {
        return errorCString(error.localizedDescription)
    }
}

@_cdecl("mv_archive_extract_to_temp")
public func mv_archive_extract_to_temp(_ archivePathPtr: UnsafePointer<CChar>?, _ entryPathPtr: UnsafePointer<CChar>?) -> UnsafeMutablePointer<CChar> {
    ensureRuntimeReady()
    guard let archivePathPtr, let entryPathPtr else { return errorCString("Null argument") }
    let archiveURL = urlFromNativePath(String(cString: archivePathPtr))
    let wantedPath = String(cString: entryPathPtr)
    do {
        let listing = try ArchiveInspector.list(url: archiveURL)
        guard let entry = listing.entries.first(where: { $0.path == wantedPath }) else {
            return errorCString("Archive entry not found: \(wantedPath)")
        }
        let data = try ArchiveInspector.extractEntry(entry, format: listing.format, from: archiveURL)
        let leaf = URL(fileURLWithPath: wantedPath).lastPathComponent
        let safeLeaf = leaf.isEmpty ? "extracted.bin" : leaf
        let tempDir = FileManager.default.temporaryDirectory.appendingPathComponent("ShorePrismExtract", isDirectory: true)
        try FileManager.default.createDirectory(at: tempDir, withIntermediateDirectories: true)
        let outURL = tempDir.appendingPathComponent("\(UUID().uuidString.prefix(8))_\(safeLeaf)")
        try data.write(to: outURL)
        return encodeJSONCString(ExtractedFilePayload(tempPath: normalizeWinPath(outURL), byteCount: data.count))
    } catch {
        return errorCString(error.localizedDescription)
    }
}

@_cdecl("mv_folder_list")
public func mv_folder_list(_ pathPtr: UnsafePointer<CChar>?, _ maxEntries: Int32) -> UnsafeMutablePointer<CChar> {
    ensureRuntimeReady()
    guard let pathPtr else { return errorCString("Null path") }
    let listing = WinFolderScanner.list(url: urlFromNativePath(String(cString: pathPtr)), maxEntries: Int(max(10, min(maxEntries, 20000))))
    return encodeJSONCString(listing)
}

@_cdecl("mv_read_text_preview")
public func mv_read_text_preview(_ pathPtr: UnsafePointer<CChar>?, _ maxBytes: Int32) -> UnsafeMutablePointer<CChar> {
    ensureRuntimeReady()
    guard let pathPtr else { return errorCString("Null path") }
    let url = urlFromNativePath(String(cString: pathPtr))
    do {
        let mapped = try MappedFile(url: url)
        let cap = Int(max(1024, min(maxBytes, 4 * 1024 * 1024)))
        let raw = mapped.readBytes(offset: 0, length: cap)
        let isTrunc = mapped.fileSize > Int64(raw.count)

        let text: String
        let encName: String
        if raw.starts(with: [0xEF, 0xBB, 0xBF]), let s = String(data: raw.dropFirst(3), encoding: .utf8) {
            text = s; encName = "UTF-8 (BOM)"
        } else if raw.starts(with: [0xFF, 0xFE]), let s = String(data: raw.dropFirst(2), encoding: .utf16LittleEndian) {
            text = s; encName = "UTF-16 LE"
        } else if raw.starts(with: [0xFE, 0xFF]), let s = String(data: raw.dropFirst(2), encoding: .utf16BigEndian) {
            text = s; encName = "UTF-16 BE"
        } else if let s = String(data: raw, encoding: .utf8) {
            text = s; encName = "UTF-8"
        } else {
            text = String(data: raw, encoding: .isoLatin1) ?? ""
            encName = "ISO-8859-1"
        }

        let ext = url.pathExtension.lowercased()
        let finalText: String
        if ext == "json", !isTrunc, let pretty = StructuredDataParser.prettyPrintJSON(data: raw) {
            finalText = pretty
        } else {
            finalText = text
        }
        let lines = finalText.isEmpty ? 0 : finalText.components(separatedBy: .newlines).count
        return encodeJSONCString(TextPreviewPayload(
            text: finalText,
            encoding: encName,
            totalBytes: mapped.fileSize,
            isTruncated: isTrunc,
            lineCount: lines
        ))
    } catch {
        return errorCString(error.localizedDescription)
    }
}

@_cdecl("mv_parse_csv")
public func mv_parse_csv(_ pathPtr: UnsafePointer<CChar>?, _ maxRows: Int32) -> UnsafeMutablePointer<CChar> {
    ensureRuntimeReady()
    guard let pathPtr else { return errorCString("Null path") }
    let url = urlFromNativePath(String(cString: pathPtr))
    do {
        let mapped = try MappedFile(url: url)
        let raw = mapped.readBytes(offset: 0, length: 4 * 1024 * 1024)
        let text = String(data: raw, encoding: .utf8) ?? String(data: raw, encoding: .isoLatin1) ?? ""
        let ext = url.pathExtension.lowercased()
        if (ext == "jsonl" || ext == "ndjson"), let jl = StructuredDataParser.parseJSONLines(text, maxRows: Int(maxRows)) {
            return encodeJSONCString(jl)
        }
        let table = StructuredDataParser.parseDelimitedText(text, maxRows: Int(max(1, min(maxRows, 5000))))
        return encodeJSONCString(table)
    } catch {
        return errorCString(error.localizedDescription)
    }
}

@_cdecl("mv_parse_office")
public func mv_parse_office(_ pathPtr: UnsafePointer<CChar>?) -> UnsafeMutablePointer<CChar> {
    ensureRuntimeReady()
    guard let pathPtr else { return errorCString("Null path") }
    guard let bundle = OfficeInspector.inspect(url: urlFromNativePath(String(cString: pathPtr))) else {
        return errorCString("Failed to parse Office document")
    }
    return encodeJSONCString(bundle)
}

@_cdecl("mv_parse_epub")
public func mv_parse_epub(_ pathPtr: UnsafePointer<CChar>?) -> UnsafeMutablePointer<CChar> {
    ensureRuntimeReady()
    guard let pathPtr else { return errorCString("Null path") }
    guard let book = EPUBInspector.parse(url: urlFromNativePath(String(cString: pathPtr))) else {
        return errorCString("Failed to parse EPUB book")
    }
    return encodeJSONCString(book)
}

@_cdecl("mv_parse_email")
public func mv_parse_email(_ pathPtr: UnsafePointer<CChar>?) -> UnsafeMutablePointer<CChar> {
    ensureRuntimeReady()
    guard let pathPtr else { return errorCString("Null path") }
    guard let email = EmailInspector.parse(url: urlFromNativePath(String(cString: pathPtr))) else {
        return errorCString("Failed to parse email")
    }
    return encodeJSONCString(email)
}

@_cdecl("mv_parse_notebook")
public func mv_parse_notebook(_ pathPtr: UnsafePointer<CChar>?) -> UnsafeMutablePointer<CChar> {
    ensureRuntimeReady()
    guard let pathPtr else { return errorCString("Null path") }
    guard let data = try? Data(contentsOf: urlFromNativePath(String(cString: pathPtr))),
          let nb = NotebookInspector.parse(data: data) else {
        return errorCString("Failed to parse Jupyter Notebook")
    }
    return encodeJSONCString(nb)
}

@_cdecl("mv_parse_svg")
public func mv_parse_svg(_ pathPtr: UnsafePointer<CChar>?) -> UnsafeMutablePointer<CChar> {
    ensureRuntimeReady()
    guard let pathPtr else { return errorCString("Null path") }
    let url = urlFromNativePath(String(cString: pathPtr))
    guard var data = try? Data(contentsOf: url) else {
        return errorCString("Failed to read SVG file")
    }
    if url.pathExtension.lowercased() == "svgz", let dec = PureSwiftInflate.gunzip(data) {
        data = dec
    }
    return encodeJSONCString(SVGDocumentParser.parse(data: data))
}

@_cdecl("mv_file_sha3_256")
public func mv_file_sha3_256(_ pathPtr: UnsafePointer<CChar>?) -> UnsafeMutablePointer<CChar> {
    ensureRuntimeReady()
    guard let pathPtr else { return errorCString("Null path") }
    let url = urlFromNativePath(String(cString: pathPtr))
    do {
        var sponge = KeccakSponge(rate: 136)
        try sponge.absorbFile(url: url)
        sponge.finalize(domainSeparator: 0x06)
        let digest = sponge.squeeze(count: 32)
        let hex = digest.map { String(format: "%02x", $0) }.joined()
        return allocCString(hex)
    } catch {
        return errorCString(error.localizedDescription)
    }
}
