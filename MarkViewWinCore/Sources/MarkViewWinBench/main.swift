import FoundationEssentials
#if canImport(ucrt)
import ucrt
#endif
import MarkViewWinCore

var passed = 0
var failed = 0

func check(_ name: String, _ condition: Bool) {
    if condition {
        passed += 1
        print("[PASS] \(name)")
    } else {
        failed += 1
        print("[FAIL] \(name)")
    }
}

/// Builds a minimal valid RFC-1951/PKZIP fixture with a UTF-8 Chinese filename and a stored entry
/// so MarkViewWinBench runs self-contained on any clean clone or CI runner.
func createSelfContainedTestZip() -> String {
    let tmpURL = FileManager.default.temporaryDirectory.appendingPathComponent("sp_bench_fixture.zip")
    let tmpPath = normalizeWinPath(tmpURL)
    let entries: [(name: String, body: Data)] = [
        ("MarkView/README.md", Data("# ShorePrism Benchmark Fixture\nNative Swift Core on Windows.\n".utf8)),
        ("docs/ShorePrism_使用指南.md", Data("中文 UTF-8 文件名归档测试\n".utf8))
    ]

    func crc32(_ data: Data) -> UInt32 {
        var crc: UInt32 = 0xFFFF_FFFF
        for b in data {
            crc ^= UInt32(b)
            for _ in 0..<8 {
                crc = (crc & 1) != 0 ? (crc >> 1) ^ 0xEDB8_8320 : (crc >> 1)
            }
        }
        return ~crc
    }

    func appendU16(_ out: inout Data, _ v: UInt16) {
        var le = v.littleEndian
        withUnsafeBytes(of: &le) { out.append(contentsOf: $0) }
    }

    func appendU32(_ out: inout Data, _ v: UInt32) {
        var le = v.littleEndian
        withUnsafeBytes(of: &le) { out.append(contentsOf: $0) }
    }

    var zip = Data()
    var central = Data()
    for e in entries {
        let nameBytes = Data(e.name.utf8)
        let c = crc32(e.body)
        let localOffset = UInt32(zip.count)

        // Local file header (PK\x03\x04), GP flag bit 11 = UTF-8 (0x0800), method 0 = Store
        appendU32(&zip, 0x0403_4B50)
        appendU16(&zip, 20)
        appendU16(&zip, 0x0800)
        appendU16(&zip, 0)
        appendU16(&zip, 0)
        appendU16(&zip, 0)
        appendU32(&zip, c)
        appendU32(&zip, UInt32(e.body.count))
        appendU32(&zip, UInt32(e.body.count))
        appendU16(&zip, UInt16(nameBytes.count))
        appendU16(&zip, 0)
        zip.append(nameBytes)
        zip.append(e.body)

        // Central directory header (PK\x01\x02)
        appendU32(&central, 0x0201_4B50)
        appendU16(&central, 20)
        appendU16(&central, 20)
        appendU16(&central, 0x0800)
        appendU16(&central, 0)
        appendU16(&central, 0)
        appendU16(&central, 0)
        appendU32(&central, c)
        appendU32(&central, UInt32(e.body.count))
        appendU32(&central, UInt32(e.body.count))
        appendU16(&central, UInt16(nameBytes.count))
        appendU16(&central, 0)
        appendU16(&central, 0)
        appendU16(&central, 0)
        appendU16(&central, 0)
        appendU32(&central, 0)
        appendU32(&central, localOffset)
        central.append(nameBytes)
    }

    let cdOffset = UInt32(zip.count)
    zip.append(central)
    // End of central directory (PK\x05\x06)
    appendU32(&zip, 0x0605_4B50)
    appendU16(&zip, 0)
    appendU16(&zip, 0)
    appendU16(&zip, UInt16(entries.count))
    appendU16(&zip, UInt16(entries.count))
    appendU32(&zip, UInt32(central.count))
    appendU32(&zip, cdOffset)
    appendU16(&zip, 0)

    try? zip.write(to: URL(fileURLWithPath: tmpPath))
    return tmpPath
}

print("=== MarkViewWinBench (Windows Swift Core Verification) ===")

// 1. Version & C ABI check
let verPtr = mv_core_version()
let verStr = String(cString: verPtr)
mv_free_string(verPtr)
check("C ABI mv_core_version", verStr.contains("ShorePrism SwiftCore"))

// 2. Test ZIP with Win32 MappedFile + Pure-Swift ZIP64 + UTF-8 Chinese filename
let zipPath = createSelfContainedTestZip()
defer {
    try? FileManager.default.removeItem(atPath: zipPath)
}

let zipURL = urlFromNativePath(zipPath)
let insp = FileSniffer.inspect(url: zipURL)
check("FileSniffer detects ZIP", insp.recommendedRoute == .archive && insp.isZipContainer)

if let mapped = try? MappedFile(url: zipURL) {
    check("Win32 MappedFile maps ZIP archive", mapped.fileSize > 100)
    let rows = HexEngine.renderRows(mapped: mapped, startRow: 0, rowCount: 4)
    check("HexEngine reads PK magic (50 4B 03 04)", rows.first?.hexColumns.hasPrefix("50 4B 03 04") == true)
} else {
    check("Win32 MappedFile maps ZIP archive", false)
    check("HexEngine reads PK magic (50 4B 03 04)", false)
}

if let listing = try? ArchiveInspector.list(url: zipURL) {
    check("ArchiveInspector lists ZIP entries", listing.entries.count >= 2)
    let hasChineseDoc = listing.entries.contains { $0.path.contains("ShorePrism_使用指南.md") }
    check("ArchiveInspector preserves UTF-8 Chinese filename", hasChineseDoc)
    if let readmeData = ArchiveInspector.extractZIPFile(named: "MarkView/README.md", from: zipURL) {
        let readmeStr = String(decoding: readmeData, as: UTF8.self)
        check("ArchiveInspector extracts MarkView/README.md", readmeStr.contains("ShorePrism"))
    } else {
        check("ArchiveInspector extracts MarkView/README.md", false)
    }
} else {
    check("ArchiveInspector lists ZIP entries", false)
    check("ArchiveInspector preserves UTF-8 Chinese filename", false)
    check("ArchiveInspector extracts MarkView/README.md", false)
}

// 3. Test Windows PE BinaryDisassembler on C:\Windows\System32\notepad.exe
let notepadPath = "C:\\Windows\\System32\\notepad.exe"
if FileManager.default.fileExists(atPath: notepadPath) {
    let npURL = urlFromNativePath(notepadPath)
    let peInsp = FileSniffer.inspect(url: npURL)
    check("FileSniffer detects Windows PE (.exe)", peInsp.recommendedRoute == .hexFallback && peInsp.detectedFormatName.contains("PE"))
    if let mapped = try? MappedFile(url: npURL) {
        let info = BinaryDisassembler.analyzeStructure(mapped: mapped)
        check("BinaryDisassembler parses PE sections", info.formatName.contains("PE") && !info.sections.isEmpty)
        let disasm = BinaryDisassembler.disassemble(mapped: mapped, startOffset: info.codeSectionOffset, baseVirtualAddress: info.codeVirtualAddress, arch: info.suggestedArch, maxInstructions: 20)
        check("BinaryDisassembler decodes instructions", disasm.count == 20)
    }
}

// 4. Test PostQuantumPrimitives SHA3-256 NIST test vector ("abc")
let sha3abc = KeccakSponge.sha3_256(Data("abc".utf8)).map { b -> String in
    let s = String(b, radix: 16, uppercase: false)
    return s.count == 1 ? "0" + s : s
}.joined()
check("NIST FIPS 202 SHA3-256('abc') exact vector", sha3abc == "3a985da74fe225b2045c172d6bd390bd855f086e3e9d525b46bfe24511431532")

// 5. Test StructuredDataParser CSV
let csv = StructuredDataParser.parseDelimitedText("name,score\nAlice,98\nBob,87")
check("StructuredDataParser CSV", csv.headers == ["name", "score"] && csv.rows.count == 2)

// 6. Test SVGDocumentParser
let svgInfo = SVGDocumentParser.parse(data: Data("<svg width=\"200\" height=\"100\" viewBox=\"0 0 200 100\"><g id=\"main\"><path d=\"M0 0\"/></g></svg>".utf8))
check("SVGDocumentParser extracts viewBox & paths", svgInfo.pathCount == 1 && svgInfo.groupCount == 1 && svgInfo.aspectRatio == 2.0)

// 7. Test WinFolderScanner on current directory
let scanTarget = FileManager.default.currentDirectoryPath
let folderList = WinFolderScanner.list(url: urlFromNativePath(scanTarget), maxEntries: 500)
check("WinFolderScanner lists workspace directory", folderList.fileCount >= 1)

print("=== Result: \(passed) passed, \(failed) failed ===")
exit(failed == 0 ? 0 : 1)
