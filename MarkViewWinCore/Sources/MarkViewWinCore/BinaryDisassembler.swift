import Foundation
#if canImport(ucrt)
import ucrt
#endif

// MARK: - Binary Structure & Header Metadata

public struct KeyValueField: Sendable, Equatable, Codable {
    public let key: String
    public let value: String

    public init(_ key: String, _ value: String) {
        self.key = key
        self.value = value
    }
}

public struct BinarySectionInfo: Identifiable, Sendable, Equatable, Codable {
    public let id: String
    public let segmentName: String
    public let sectionName: String
    public let fileOffset: Int64
    public let size: Int64
    public let virtualAddress: UInt64
    public let isExecutable: Bool

    public var displayName: String {
        segmentName.isEmpty ? sectionName : "\(segmentName),\(sectionName)"
    }
}

public enum DisassemblyArch: String, CaseIterable, Identifiable, Sendable, Codable {
    case arm64
    case x86_64

    public var id: String { rawValue }
    public var label: String {
        switch self {
        case .arm64: return "ARM64 (AArch64)"
        case .x86_64: return "x86_64 (AMD64)"
        }
    }
}

public struct BinaryStructureInfo: Sendable, Equatable, Codable {
    public let formatName: String
    public let architecture: String
    public let fileType: String
    public let endianness: String
    public let suggestedArch: DisassemblyArch
    public let codeSectionOffset: Int64
    public let codeSectionSize: Int64
    public let codeVirtualAddress: UInt64
    public let entropy: Double
    public let entropyAssessment: String
    public let sections: [BinarySectionInfo]
    public let summaryFields: [KeyValueField]
}

public struct DisassemblyLine: Identifiable, Sendable, Equatable, Codable {
    public let id: Int64
    public let addressHex: String
    public let bytesHex: String
    public let mnemonic: String
    public let operands: String
    public let comment: String
    public let isBranch: Bool
}

public struct DataInspectorResult: Sendable, Equatable, Codable {
    public let offset: Int64
    public let byteCount: Int
    public let binaryBits: String
    public let int8Val: String
    public let uint8Val: String
    public let int16LE: String
    public let uint16LE: String
    public let int16BE: String
    public let int32LE: String
    public let uint32LE: String
    public let int32BE: String
    public let int64LE: String
    public let uint64LE: String
    public let float32LE: String
    public let float64LE: String
    public let utf8Preview: String
    public let utf16LEPreview: String
    public let unixTimestamp: String?
    public let arm64Instruction: String
    public let x86Instruction: String
}

public struct ExtractedStringEntry: Identifiable, Sendable, Equatable, Codable {
    public let id: Int64
    public let offsetHex: String
    public let text: String
}

// MARK: - Pure-Swift Binary Structure Parser & ARM64 / x86_64 Disassembler

public enum BinaryDisassembler {
    public static func analyzeStructure(mapped: MappedFile) -> BinaryStructureInfo {
        let sampleLen = Int(min(mapped.fileSize, 64 * 1024))
        let header = mapped.readBytes(offset: 0, length: sampleLen)
        let bytes = [UInt8](header)
        let entropy = computeEntropy(bytes: bytes)
        let entropyLabel = assessEntropy(entropy)

        if bytes.count >= 32 {
            let magic32 = readUInt32LE(bytes, 0)
            if magic32 == 0xFEEDFACF {
                return parseMachO64(bytes: bytes, baseOffset: 0, fileSize: mapped.fileSize, entropy: entropy, entropyLabel: entropyLabel)
            }
            if magic32 == 0xBEBAFECA {
                return parseFatMachO(mapped: mapped, bytes: bytes, entropy: entropy, entropyLabel: entropyLabel)
            }
            if bytes[0] == 0x7F && bytes[1] == 0x45 && bytes[2] == 0x4C && bytes[3] == 0x46 {
                return parseELF(mapped: mapped, bytes: bytes, entropy: entropy, entropyLabel: entropyLabel)
            }
            if bytes[0] == 0x4D && bytes[1] == 0x5A, let pe = parsePE(bytes: bytes, fileSize: mapped.fileSize, entropy: entropy, entropyLabel: entropyLabel) {
                return pe
            }
            if bytes[0] == 0x00 && bytes[1] == 0x61 && bytes[2] == 0x73 && bytes[3] == 0x6D {
                return parseWASM(bytes: bytes, fileSize: mapped.fileSize, entropy: entropy, entropyLabel: entropyLabel)
            }
        }

        return BinaryStructureInfo(
            formatName: L10n.s("原始二进制 / 通用数据", "Raw Binary / Data"),
            architecture: L10n.s("未知（可手动切换架构）", "Unknown (Manual Arch)"),
            fileType: L10n.s("通用二进制流", "Generic Binary Stream"),
            endianness: "Little-Endian",
            suggestedArch: .arm64,
            codeSectionOffset: 0,
            codeSectionSize: mapped.fileSize,
            codeVirtualAddress: 0,
            entropy: entropy,
            entropyAssessment: entropyLabel,
            sections: [],
            summaryFields: [
                KeyValueField(L10n.s("文件大小", "File Size"), L10n.formatByteCount(mapped.fileSize)),
                KeyValueField(L10n.s("信息熵", "Shannon Entropy"), String(format: "%.2f / 8.00 (%@)", entropy, entropyLabel))
            ]
        )
    }

    private static func parseFatMachO(mapped: MappedFile, bytes: [UInt8], entropy: Double, entropyLabel: String) -> BinaryStructureInfo {
        guard bytes.count >= 8 else {
            return BinaryStructureInfo(
                formatName: "Mach-O Universal Fat", architecture: "Universal", fileType: "Fat Binary",
                endianness: "Big-Endian Header", suggestedArch: .arm64, codeSectionOffset: 0,
                codeSectionSize: mapped.fileSize, codeVirtualAddress: 0, entropy: entropy,
                entropyAssessment: entropyLabel, sections: [], summaryFields: []
            )
        }
        let nfat = Int(readUInt32BE(bytes, 4))
        var slices: [(cpu: UInt32, offset: Int64, size: Int64)] = []
        for i in 0..<min(nfat, 8) {
            let off = 8 + i * 20
            guard off + 20 <= bytes.count else { break }
            slices.append((readUInt32BE(bytes, off), Int64(readUInt32BE(bytes, off + 8)), Int64(readUInt32BE(bytes, off + 12))))
        }
        if let chosen = slices.first(where: { $0.cpu == 0x0100000C }) ?? slices.first {
            let sliceBytes = [UInt8](mapped.readBytes(offset: chosen.offset, length: Int(min(chosen.size, 64 * 1024))))
            if sliceBytes.count >= 32 && readUInt32LE(sliceBytes, 0) == 0xFEEDFACF {
                let parsed = parseMachO64(bytes: sliceBytes, baseOffset: chosen.offset, fileSize: mapped.fileSize, entropy: entropy, entropyLabel: entropyLabel)
                let archNames = slices.map { machOCPUName($0.cpu) }.joined(separator: " + ")
                return BinaryStructureInfo(
                    formatName: "Mach-O Universal (\(nfat) slices)",
                    architecture: archNames,
                    fileType: parsed.fileType,
                    endianness: "Little-Endian",
                    suggestedArch: parsed.suggestedArch,
                    codeSectionOffset: parsed.codeSectionOffset,
                    codeSectionSize: parsed.codeSectionSize,
                    codeVirtualAddress: parsed.codeVirtualAddress,
                    entropy: entropy,
                    entropyAssessment: entropyLabel,
                    sections: parsed.sections,
                    summaryFields: [
                        KeyValueField(L10n.s("通用架构", "Universal Archs"), archNames),
                        KeyValueField(L10n.s("当前切片偏移", "Active Slice Offset"), String(format: "0x%llX", chosen.offset))
                    ] + parsed.summaryFields
                )
            }
        }
        return BinaryStructureInfo(
            formatName: "Mach-O Universal Fat", architecture: "\(nfat) slices", fileType: "Fat Binary",
            endianness: "Mixed", suggestedArch: .arm64, codeSectionOffset: 0, codeSectionSize: mapped.fileSize,
            codeVirtualAddress: 0, entropy: entropy, entropyAssessment: entropyLabel, sections: [],
            summaryFields: [KeyValueField(L10n.s("切片数量", "Slices"), "\(nfat)")]
        )
    }

    private static func parseMachO64(bytes: [UInt8], baseOffset: Int64, fileSize: Int64, entropy: Double, entropyLabel: String) -> BinaryStructureInfo {
        let cpuType = readUInt32LE(bytes, 4)
        let fileTypeRaw = readUInt32LE(bytes, 12)
        let ncmds = Int(readUInt32LE(bytes, 16))
        let archName = machOCPUName(cpuType)
        let suggested: DisassemblyArch = (cpuType == 0x01000007) ? .x86_64 : .arm64

        let fileTypeName: String
        switch fileTypeRaw {
        case 1: fileTypeName = "MH_OBJECT (Relocatable)"
        case 2: fileTypeName = "MH_EXECUTE (Executable)"
        case 6: fileTypeName = "MH_DYLIB (Dynamic Library)"
        case 8: fileTypeName = "MH_BUNDLE (Loadable Bundle)"
        default: fileTypeName = "Mach-O Type \(fileTypeRaw)"
        }

        var sections: [BinarySectionInfo] = []
        var cursor = 32
        var textOff: Int64 = baseOffset
        var textSize: Int64 = min(fileSize - baseOffset, 4096)
        var textAddr: UInt64 = 0
        var foundText = false

        for _ in 0..<min(ncmds, 256) {
            guard cursor + 8 <= bytes.count else { break }
            let cmd = readUInt32LE(bytes, cursor)
            let cmdSize = Int(readUInt32LE(bytes, cursor + 4))
            guard cmdSize >= 8, cursor + cmdSize <= bytes.count else { break }
            if cmd == 0x19 && cmdSize >= 72 {
                let segName = readCString(bytes, cursor + 8, maxLen: 16)
                let nsects = Int(readUInt32LE(bytes, cursor + 64))
                var sectCursor = cursor + 72
                for _ in 0..<min(nsects, 128) {
                    guard sectCursor + 80 <= cursor + cmdSize else { break }
                    let sectName = readCString(bytes, sectCursor, maxLen: 16)
                    let addr = readUInt64LE(bytes, sectCursor + 32)
                    let size = Int64(readUInt64LE(bytes, sectCursor + 40))
                    let offset = baseOffset + Int64(readUInt32LE(bytes, sectCursor + 48))
                    let flags = readUInt32LE(bytes, sectCursor + 64)
                    let isExec = (flags & 0x80000000) != 0 || sectName == "__text"
                    sections.append(BinarySectionInfo(id: "\(segName).\(sectName).\(offset)", segmentName: segName, sectionName: sectName, fileOffset: offset, size: size, virtualAddress: addr, isExecutable: isExec))
                    if !foundText && (sectName == "__text" || isExec) && size > 0 {
                        textOff = offset; textSize = size; textAddr = addr; foundText = true
                    }
                    sectCursor += 80
                }
            }
            cursor += cmdSize
        }

        return BinaryStructureInfo(
            formatName: "Apple Mach-O 64-bit", architecture: archName, fileType: fileTypeName,
            endianness: "Little-Endian", suggestedArch: suggested, codeSectionOffset: textOff,
            codeSectionSize: textSize, codeVirtualAddress: textAddr, entropy: entropy,
            entropyAssessment: entropyLabel, sections: sections,
            summaryFields: [
                KeyValueField(L10n.s("格式", "Format"), "Mach-O 64-bit"),
                KeyValueField(L10n.s("目标架构", "Architecture"), archName),
                KeyValueField(L10n.s("文件类型", "File Type"), fileTypeName),
                KeyValueField("Load Commands", "\(ncmds)"),
                KeyValueField(L10n.s("代码段 (__text)", "Code Section"), String(format: "0x%llX (%@)", textOff, L10n.formatByteCount(textSize))),
                KeyValueField(L10n.s("信息熵", "Entropy"), String(format: "%.2f (%@)", entropy, entropyLabel))
            ]
        )
    }

    private static func parseELF(mapped: MappedFile, bytes: [UInt8], entropy: Double, entropyLabel: String) -> BinaryStructureInfo {
        let is64 = bytes[4] == 2
        let isLE = bytes[5] == 1
        let eType = isLE ? readUInt16LE(bytes, 16) : readUInt16BE(bytes, 16)
        let eMachine = isLE ? readUInt16LE(bytes, 18) : readUInt16BE(bytes, 18)

        let archName: String
        let suggested: DisassemblyArch
        switch eMachine {
        case 0xB7: archName = "AArch64 (ARM64)"; suggested = .arm64
        case 0x3E: archName = "x86_64 (AMD64)"; suggested = .x86_64
        case 0x28: archName = "ARM (32-bit)"; suggested = .arm64
        case 0x03: archName = "x86 (32-bit)"; suggested = .x86_64
        case 0xF3: archName = "RISC-V"; suggested = .arm64
        default: archName = String(format: "ELF Machine 0x%02X", eMachine); suggested = .x86_64
        }

        let typeName: String
        switch eType {
        case 1: typeName = "ET_REL (Relocatable)"
        case 2: typeName = "ET_EXEC (Executable)"
        case 3: typeName = "ET_DYN (Shared / PIE)"
        case 4: typeName = "ET_CORE (Core Dump)"
        default: typeName = "ELF Type \(eType)"
        }

        let entry: UInt64 = is64 && bytes.count >= 32 ? (isLE ? readUInt64LE(bytes, 24) : 0) : (bytes.count >= 28 ? UInt64(readUInt32LE(bytes, 24)) : 0)
        var sections: [BinarySectionInfo] = []
        var textOff: Int64 = is64 ? 64 : 52
        var textSize: Int64 = max(0, mapped.fileSize - textOff)
        var textAddr: UInt64 = entry

        if is64 && isLE && bytes.count >= 64 {
            let shoff = Int64(readUInt64LE(bytes, 40))
            let shentsize = Int(readUInt16LE(bytes, 58))
            let shnum = Int(readUInt16LE(bytes, 60))
            let shstrndx = Int(readUInt16LE(bytes, 62))
            if shoff > 0 && shentsize >= 64 && shnum > 0 && shnum <= 256 && shoff + Int64(shentsize * shnum) <= mapped.fileSize {
                let shTable = [UInt8](mapped.readBytes(offset: shoff, length: shentsize * shnum))
                var strTable: [UInt8] = []
                if shstrndx < shnum {
                    let sOff = shstrndx * shentsize
                    let strFileOff = Int64(readUInt64LE(shTable, sOff + 24))
                    let strSize = Int(min(readUInt64LE(shTable, sOff + 32), 65536))
                    if strFileOff > 0 && strSize > 0 { strTable = [UInt8](mapped.readBytes(offset: strFileOff, length: strSize)) }
                }
                for i in 0..<shnum {
                    let off = i * shentsize
                    guard off + 64 <= shTable.count else { break }
                    let nameIdx = Int(readUInt32LE(shTable, off))
                    let flags = readUInt64LE(shTable, off + 8)
                    let addr = readUInt64LE(shTable, off + 16)
                    let fOff = Int64(readUInt64LE(shTable, off + 24))
                    let fSize = Int64(readUInt64LE(shTable, off + 32))
                    let name = nameIdx < strTable.count ? readCString(strTable, nameIdx, maxLen: 48) : "section_\(i)"
                    if fSize > 0 && !name.isEmpty {
                        let isExec = (flags & 0x4) != 0 || name == ".text"
                        sections.append(BinarySectionInfo(id: "\(i).\(name)", segmentName: "ELF", sectionName: name, fileOffset: fOff, size: fSize, virtualAddress: addr, isExecutable: isExec))
                        if name == ".text" { textOff = fOff; textSize = fSize; textAddr = addr }
                    }
                }
            }
        }

        return BinaryStructureInfo(
            formatName: is64 ? "ELF 64-bit" : "ELF 32-bit", architecture: archName, fileType: typeName,
            endianness: isLE ? "Little-Endian" : "Big-Endian", suggestedArch: suggested,
            codeSectionOffset: textOff, codeSectionSize: textSize, codeVirtualAddress: textAddr,
            entropy: entropy, entropyAssessment: entropyLabel, sections: sections,
            summaryFields: [
                KeyValueField(L10n.s("格式", "Format"), is64 ? "ELF 64-bit" : "ELF 32-bit"),
                KeyValueField(L10n.s("目标架构", "Architecture"), archName),
                KeyValueField(L10n.s("文件类型", "File Type"), typeName),
                KeyValueField(L10n.s("入口地址", "Entry Point"), String(format: "0x%llX", entry)),
                KeyValueField(L10n.s("信息熵", "Entropy"), String(format: "%.2f (%@)", entropy, entropyLabel))
            ]
        )
    }

    private static func parsePE(bytes: [UInt8], fileSize: Int64, entropy: Double, entropyLabel: String) -> BinaryStructureInfo? {
        guard bytes.count >= 0x40 else { return nil }
        let peOff = Int(readUInt32LE(bytes, 0x3C))
        guard peOff >= 0x40, peOff + 24 <= bytes.count,
              bytes[peOff] == 0x50, bytes[peOff + 1] == 0x45, bytes[peOff + 2] == 0, bytes[peOff + 3] == 0 else {
            return nil
        }
        let machine = readUInt16LE(bytes, peOff + 4)
        let numSections = Int(readUInt16LE(bytes, peOff + 6))
        let optHeaderSize = Int(readUInt16LE(bytes, peOff + 20))
        let archName: String
        let suggested: DisassemblyArch
        switch machine {
        case 0x8664: archName = "x86_64 (AMD64)"; suggested = .x86_64
        case 0xAA64: archName = "ARM64 (AArch64)"; suggested = .arm64
        case 0x014C: archName = "x86 (i386)"; suggested = .x86_64
        default: archName = String(format: "PE Machine 0x%04X", machine); suggested = .x86_64
        }

        var sections: [BinarySectionInfo] = []
        var textOff: Int64 = 0
        var textSize: Int64 = fileSize
        var textAddr: UInt64 = 0
        let secTableOff = peOff + 24 + optHeaderSize
        for i in 0..<min(numSections, 64) {
            let off = secTableOff + i * 40
            guard off + 40 <= bytes.count else { break }
            let name = readCString(bytes, off, maxLen: 8)
            let virtAddr = UInt64(readUInt32LE(bytes, off + 12))
            let rawSize = Int64(readUInt32LE(bytes, off + 16))
            let rawPtr = Int64(readUInt32LE(bytes, off + 20))
            let chars = readUInt32LE(bytes, off + 36)
            let isExec = (chars & 0x20000000) != 0 || name == ".text"
            sections.append(BinarySectionInfo(id: "pe.\(i).\(name)", segmentName: "PE", sectionName: name, fileOffset: rawPtr, size: rawSize, virtualAddress: virtAddr, isExecutable: isExec))
            if isExec && textOff == 0 && rawSize > 0 { textOff = rawPtr; textSize = rawSize; textAddr = virtAddr }
        }

        return BinaryStructureInfo(
            formatName: "Windows PE Executable", architecture: archName, fileType: "PE / COFF",
            endianness: "Little-Endian", suggestedArch: suggested, codeSectionOffset: textOff,
            codeSectionSize: textSize, codeVirtualAddress: textAddr, entropy: entropy,
            entropyAssessment: entropyLabel, sections: sections,
            summaryFields: [
                KeyValueField(L10n.s("格式", "Format"), "Windows PE"),
                KeyValueField(L10n.s("目标架构", "Architecture"), archName),
                KeyValueField(L10n.s("区段数", "Sections"), "\(numSections)"),
                KeyValueField(L10n.s("信息熵", "Entropy"), String(format: "%.2f (%@)", entropy, entropyLabel))
            ]
        )
    }

    private static func parseWASM(bytes: [UInt8], fileSize: Int64, entropy: Double, entropyLabel: String) -> BinaryStructureInfo {
        let ver = bytes.count >= 8 ? readUInt32LE(bytes, 4) : 1
        var sections: [BinarySectionInfo] = []
        let wasmNames: [UInt8: String] = [
            0: "Custom", 1: "Type", 2: "Import", 3: "Function", 4: "Table",
            5: "Memory", 6: "Global", 7: "Export", 8: "Start", 9: "Element",
            10: "Code", 11: "Data", 12: "DataCount"
        ]
        var cursor = 8
        var codeOff: Int64 = 8
        var codeSize: Int64 = max(0, fileSize - 8)
        while cursor + 2 < bytes.count {
            let secId = bytes[cursor]; cursor += 1
            var secLen = 0; var shift = 0
            while cursor < bytes.count {
                let b = bytes[cursor]; cursor += 1
                secLen |= Int(b & 0x7F) << shift
                if (b & 0x80) == 0 { break }
                shift += 7; if shift > 28 { break }
            }
            let name = wasmNames[secId] ?? "Section \(secId)"
            sections.append(BinarySectionInfo(id: "wasm.\(cursor).\(secId)", segmentName: "WASM", sectionName: name, fileOffset: Int64(cursor), size: Int64(secLen), virtualAddress: UInt64(cursor), isExecutable: secId == 10))
            if secId == 10 { codeOff = Int64(cursor); codeSize = Int64(secLen) }
            if secLen <= 0 || cursor + secLen > bytes.count { break }
            cursor += secLen
        }
        return BinaryStructureInfo(
            formatName: "WebAssembly Binary (v\(ver))", architecture: "WASM Stack VM", fileType: "WebAssembly Module",
            endianness: "Little-Endian", suggestedArch: .arm64, codeSectionOffset: codeOff, codeSectionSize: codeSize,
            codeVirtualAddress: UInt64(codeOff), entropy: entropy, entropyAssessment: entropyLabel, sections: sections,
            summaryFields: [
                KeyValueField(L10n.s("格式", "Format"), "WebAssembly v\(ver)"),
                KeyValueField(L10n.s("区段数", "Sections"), "\(sections.count)"),
                KeyValueField(L10n.s("信息熵", "Entropy"), String(format: "%.2f (%@)", entropy, entropyLabel))
            ]
        )
    }

    public static func inspectBytes(mapped: MappedFile, offset: Int64) -> DataInspectorResult? {
        guard offset >= 0, offset < mapped.fileSize else { return nil }
        let b = [UInt8](mapped.readBytes(offset: offset, length: 32))
        guard !b.isEmpty else { return nil }

        let u8 = b[0]
        let i8 = Int8(bitPattern: u8)
        let bits = (0..<8).map { (u8 & (1 << (7 - $0))) != 0 ? "1" : "0" }.joined()
        let u16le = b.count >= 2 ? readUInt16LE(b, 0) : nil
        let u16be = b.count >= 2 ? readUInt16BE(b, 0) : nil
        let u32le = b.count >= 4 ? readUInt32LE(b, 0) : nil
        let u32be = b.count >= 4 ? readUInt32BE(b, 0) : nil
        let u64le = b.count >= 8 ? readUInt64LE(b, 0) : nil

        let f32Str: String = u32le.map { String(format: "%.6g", Float(bitPattern: $0)) } ?? "—"
        let f64Str: String = u64le.map { String(format: "%.10g", Double(bitPattern: $0)) } ?? "—"

        let utf8Raw = String(decoding: b.prefix(24), as: UTF8.self)
            .map { $0.isNewline || $0.asciiValue.map({ $0 < 0x20 }) == true ? "·" : String($0) }
            .joined()
        let utf16Str: String = {
            let evenLen = (min(b.count, 24) / 2) * 2
            guard evenLen >= 2 else { return "—" }
            let s = String(data: Data(b[0..<evenLen]), encoding: .utf16LittleEndian) ?? ""
            return s.map { $0.isNewline || ($0.asciiValue ?? 0x40) < 0x20 ? "·" : String($0) }.joined()
        }()

        var tsStr: String? = nil
        if let u32 = u32le, u32 >= 631_152_000 && u32 <= 4_102_444_800 {
            let fmt = ISO8601DateFormatter()
            tsStr = fmt.string(from: Date(timeIntervalSince1970: TimeInterval(u32)))
        }

        let arm64Text: String = {
            guard b.count >= 4 else { return "—" }
            let line = decodeARM64Word(readUInt32LE(b, 0), fileOffset: offset, virtualAddr: UInt64(offset))
            return line.operands.isEmpty ? line.mnemonic : "\(line.mnemonic) \(line.operands)"
        }()

        let x86Text: String = {
            let (line, _) = decodeX86Instruction(bytes: b, index: 0, fileOffset: offset, virtualAddr: UInt64(offset))
            return line.operands.isEmpty ? line.mnemonic : "\(line.mnemonic) \(line.operands)"
        }()

        return DataInspectorResult(
            offset: offset, byteCount: b.count, binaryBits: bits,
            int8Val: "\(i8)", uint8Val: "\(u8) (0x\(String(format: "%02X", u8)))",
            int16LE: u16le.map { "\(Int16(bitPattern: $0))" } ?? "—",
            uint16LE: u16le.map { "\($0)" } ?? "—",
            int16BE: u16be.map { "\(Int16(bitPattern: $0))" } ?? "—",
            int32LE: u32le.map { "\(Int32(bitPattern: $0))" } ?? "—",
            uint32LE: u32le.map { "\($0)" } ?? "—",
            int32BE: u32be.map { "\(Int32(bitPattern: $0))" } ?? "—",
            int64LE: u64le.map { "\(Int64(bitPattern: $0))" } ?? "—",
            uint64LE: u64le.map { "\($0)" } ?? "—",
            float32LE: f32Str, float64LE: f64Str,
            utf8Preview: utf8Raw, utf16LEPreview: utf16Str,
            unixTimestamp: tsStr, arm64Instruction: arm64Text, x86Instruction: x86Text
        )
    }

    public static func disassemble(
        mapped: MappedFile,
        startOffset: Int64,
        baseVirtualAddress: UInt64 = 0,
        arch: DisassemblyArch,
        maxInstructions: Int = 160
    ) -> [DisassemblyLine] {
        guard mapped.fileSize > 0, startOffset >= 0, startOffset < mapped.fileSize, maxInstructions > 0 else { return [] }
        let readLen = arch == .arm64 ? maxInstructions * 4 : maxInstructions * 8
        let bytes = [UInt8](mapped.readBytes(offset: startOffset, length: readLen))
        var result: [DisassemblyLine] = []
        result.reserveCapacity(maxInstructions)

        switch arch {
        case .arm64:
            var i = 0
            while i + 4 <= bytes.count && result.count < maxInstructions {
                let word = readUInt32LE(bytes, i)
                result.append(decodeARM64Word(word, fileOffset: startOffset + Int64(i), virtualAddr: baseVirtualAddress + UInt64(i)))
                i += 4
            }
        case .x86_64:
            var i = 0
            while i < bytes.count && result.count < maxInstructions {
                let (line, consumed) = decodeX86Instruction(bytes: bytes, index: i, fileOffset: startOffset + Int64(i), virtualAddr: baseVirtualAddress + UInt64(i))
                result.append(line)
                i += max(1, consumed)
            }
        }
        return result
    }

    public static func decodeARM64Word(_ w: UInt32, fileOffset: Int64, virtualAddr: UInt64) -> DisassemblyLine {
        let addrHex = String(format: "0x%08llX", virtualAddr)
        let bytesHex = String(format: "%02X %02X %02X %02X", UInt8(w & 0xFF), UInt8((w >> 8) & 0xFF), UInt8((w >> 16) & 0xFF), UInt8((w >> 24) & 0xFF))
        func line(_ mn: String, _ ops: String = "", _ cmt: String = "", branch: Bool = false) -> DisassemblyLine {
            DisassemblyLine(id: fileOffset, addressHex: addrHex, bytesHex: bytesHex, mnemonic: mn, operands: ops, comment: cmt, isBranch: branch)
        }

        if w == 0xD503201F { return line("nop", "", L10n.s("空指令", "No operation")) }
        if w == 0xD65F03C0 { return line("ret", "", L10n.s("函数返回 (x30)", "Return from subroutine"), branch: true) }
        if w == 0xD503237F { return line("pacibsp", "", L10n.s("指针签名保护 (PAC)", "Sign return address")) }
        if w == 0xD50323FF { return line("autibsp", "", L10n.s("校验指针签名 (PAC)", "Authenticate return address")) }
        if w == 0xD65F0FFF { return line("retab", "", L10n.s("PAC 校验并返回", "Authenticate & return"), branch: true) }
        if w == 0xD65F0BFF { return line("retaa", "", L10n.s("PAC 校验并返回", "Authenticate & return"), branch: true) }
        if w == 0xD503245F { return line("bti c", "", L10n.s("分支目标标识", "Branch target landing pad")) }

        if (w & 0xFFE0001F) == 0xD4000001 {
            return line("svc", String(format: "#0x%X", (w >> 5) & 0xFFFF), L10n.s("系统调用", "Supervisor call"))
        }
        if (w & 0xFFE0001F) == 0xD4200000 {
            return line("brk", String(format: "#0x%X", (w >> 5) & 0xFFFF), L10n.s("调试断点", "Breakpoint trap"))
        }

        let top6 = w >> 26
        if top6 == 0x05 || top6 == 0x25 {
            let imm26 = Int64(signExtend(w & 0x03FF_FFFF, bits: 26)) * 4
            let target = UInt64(bitPattern: Int64(bitPattern: virtualAddr) &+ imm26)
            let isCall = top6 == 0x25
            return line(isCall ? "bl" : "b", String(format: "0x%llX", target), isCall ? L10n.s("调用子函数", "Call function") : L10n.s("无条件跳转", "Unconditional jump"), branch: true)
        }
        if (w & 0xFFFFFC1F) == 0xD61F0000 { return line("br", reg64(Int((w >> 5) & 0x1F)), L10n.s("寄存器间接跳转", "Indirect branch"), branch: true) }
        if (w & 0xFFFFFC1F) == 0xD63F0000 { return line("blr", reg64(Int((w >> 5) & 0x1F)), L10n.s("寄存器间接调用", "Indirect call"), branch: true) }
        if (w & 0xFFFFFC1F) == 0xD65F0000 { return line("ret", reg64(Int((w >> 5) & 0x1F)), L10n.s("函数返回", "Return"), branch: true) }

        if (w & 0xFF000010) == 0x54000000 {
            let condNames = ["eq","ne","hs","lo","mi","pl","vs","vc","hi","ls","ge","lt","gt","le","al","nv"]
            let imm19 = Int64(signExtend((w >> 5) & 0x7FFFF, bits: 19)) * 4
            let target = UInt64(bitPattern: Int64(bitPattern: virtualAddr) &+ imm19)
            return line("b.\(condNames[Int(w & 0xF)])", String(format: "0x%llX", target), L10n.s("条件跳转", "Conditional branch"), branch: true)
        }
        if (w & 0x7E000000) == 0x34000000 {
            let sf = (w >> 31) & 1; let op = (w >> 24) & 1; let rt = Int(w & 0x1F)
            let imm19 = Int64(signExtend((w >> 5) & 0x7FFFF, bits: 19)) * 4
            let target = UInt64(bitPattern: Int64(bitPattern: virtualAddr) &+ imm19)
            let reg = sf == 1 ? reg64(rt) : reg32(rt)
            return line(op == 1 ? "cbnz" : "cbz", "\(reg), \(String(format: "0x%llX", target))", op == 1 ? L10n.s("非零则跳转", "Branch if non-zero") : L10n.s("为零则跳转", "Branch if zero"), branch: true)
        }
        if (w & 0x1F000000) == 0x10000000 {
            let isPage = (w >> 31) & 1 == 1
            let raw = (((w >> 5) & 0x7FFFF) << 2) | ((w >> 29) & 0x3)
            let rd = Int(w & 0x1F)
            if isPage {
                let target = UInt64(bitPattern: Int64(bitPattern: virtualAddr & ~0xFFF) &+ (Int64(signExtend(raw, bits: 21)) << 12))
                return line("adrp", "\(reg64(rd)), \(String(format: "0x%llX", target))", L10n.s("加载 4KB 页基址", "Load 4KB page address"))
            } else {
                let target = UInt64(bitPattern: Int64(bitPattern: virtualAddr) &+ Int64(signExtend(raw, bits: 21)))
                return line("adr", "\(reg64(rd)), \(String(format: "0x%llX", target))", L10n.s("计算 PC 相对地址", "PC-relative address"))
            }
        }
        if (w & 0x1F800000) == 0x12800000 {
            let sf = (w >> 31) & 1; let opc = (w >> 29) & 0x3; let hw = ((w >> 21) & 0x3) * 16; let imm16 = (w >> 5) & 0xFFFF; let rd = Int(w & 0x1F)
            let reg = sf == 1 ? reg64(rd) : reg32(rd)
            let mn = opc == 0 ? "movn" : (opc == 2 ? "movz" : "movk")
            return line(mn, "\(reg), \(String(format: "#0x%X", imm16))\(hw > 0 ? ", lsl #\(hw)" : "")", L10n.s("加载立即数", "Move immediate"))
        }
        if (w & 0x1F000000) == 0x11000000 {
            let sf = (w >> 31) & 1; let op = (w >> 30) & 1; let s = (w >> 29) & 1; let sh = (w >> 22) & 1
            let imm12 = ((w >> 10) & 0xFFF) << (sh == 1 ? 12 : 0)
            let rn = Int((w >> 5) & 0x1F); let rd = Int(w & 0x1F)
            let rRd = sf == 1 ? reg64SP(rd) : reg32SP(rd); let rRn = sf == 1 ? reg64SP(rn) : reg32SP(rn)
            if op == 1 && s == 1 && rd == 31 { return line("cmp", "\(rRn), \(String(format: "#0x%X", imm12))", L10n.s("比较立即数", "Compare immediate")) }
            return line((op == 0 ? "add" : "sub") + (s == 1 ? "s" : ""), "\(rRd), \(rRn), \(String(format: "#0x%X", imm12))")
        }
        if (w & 0x7FE0FFE0) == 0x2A0003E0 {
            let sf = (w >> 31) & 1; let rm = Int((w >> 16) & 0x1F); let rd = Int(w & 0x1F)
            return line("mov", "\(sf == 1 ? reg64(rd) : reg32(rd)), \(sf == 1 ? reg64(rm) : reg32(rm))", L10n.s("寄存器传送", "Register copy"))
        }
        if (w & 0x3A000000) == 0x28000000 {
            let opc = (w >> 30) & 0x3; let isLoad = ((w >> 22) & 1) == 1; let mode = (w >> 23) & 0x3
            let offsetBytes = Int(signExtend((w >> 15) & 0x7F, bits: 7)) * (opc == 2 ? 8 : 4)
            let rt2 = Int((w >> 10) & 0x1F); let rn = Int((w >> 5) & 0x1F); let rt = Int(w & 0x1F)
            let r1 = opc == 2 ? reg64(rt) : reg32(rt); let r2 = opc == 2 ? reg64(rt2) : reg32(rt2); let base = reg64SP(rn)
            let addr = mode == 1 ? "[\(base)], #\(offsetBytes)" : (mode == 3 ? "[\(base), #\(offsetBytes)]!" : (offsetBytes == 0 ? "[\(base)]" : "[\(base), #\(offsetBytes)]"))
            let cmt = (rn == 31 && !isLoad && mode == 3) ? L10n.s("压栈保存寄存器", "Save registers to stack") : ((rn == 31 && isLoad && mode == 1) ? L10n.s("出栈恢复寄存器", "Restore registers from stack") : "")
            return line(isLoad ? "ldp" : "stp", "\(r1), \(r2), \(addr)", cmt)
        }
        if (w & 0x3B000000) == 0x39000000 {
            let size = (w >> 30) & 0x3; let opc = (w >> 22) & 0x3
            let imm12 = Int((w >> 10) & 0xFFF) << Int(size)
            let rn = Int((w >> 5) & 0x1F); let rt = Int(w & 0x1F)
            let reg = size == 3 ? reg64(rt) : reg32(rt)
            let mn = (opc == 1 ? "ldr" : "str") + (size == 0 ? "b" : (size == 1 ? "h" : ""))
            let addr = imm12 == 0 ? "[\(reg64SP(rn))]" : "[\(reg64SP(rn)), #\(String(format: "0x%X", imm12))]"
            return line(mn, "\(reg), \(addr)")
        }
        return line(".word", String(format: "0x%08X", w))
    }

    public static func decodeX86Instruction(bytes: [UInt8], index: Int, fileOffset: Int64, virtualAddr: UInt64) -> (DisassemblyLine, Int) {
        let addrHex = String(format: "0x%08llX", virtualAddr)
        let b0 = bytes[index]
        let reg64Names = ["rax","rcx","rdx","rbx","rsp","rbp","rsi","rdi","r8","r9","r10","r11","r12","r13","r14","r15"]

        func makeLine(_ len: Int, _ mn: String, _ ops: String = "", _ cmt: String = "", branch: Bool = false) -> (DisassemblyLine, Int) {
            let actual = min(len, bytes.count - index)
            let hex = bytes[index..<(index + actual)].map { String(format: "%02X", $0) }.joined(separator: " ")
            return (DisassemblyLine(id: fileOffset, addressHex: addrHex, bytesHex: hex, mnemonic: mn, operands: ops, comment: cmt, isBranch: branch), actual)
        }

        if index + 4 <= bytes.count && b0 == 0xF3 && bytes[index+1] == 0x0F && bytes[index+2] == 0x1E && bytes[index+3] == 0xFA {
            return makeLine(4, "endbr64", "", L10n.s("间接分支着陆点", "CET branch target"))
        }
        if index + 2 <= bytes.count && b0 == 0x0F && bytes[index+1] == 0x05 { return makeLine(2, "syscall", "", L10n.s("系统调用", "System call")) }
        if b0 == 0x90 { return makeLine(1, "nop", "", L10n.s("空指令", "No operation")) }
        if b0 == 0xC3 { return makeLine(1, "ret", "", L10n.s("函数返回", "Return"), branch: true) }
        if b0 == 0xCC { return makeLine(1, "int3", "", L10n.s("调试断点", "Breakpoint trap")) }
        if b0 == 0xC9 { return makeLine(1, "leave", "", L10n.s("恢复栈帧", "Tear down stack frame")) }
        if b0 >= 0x50 && b0 <= 0x57 { return makeLine(1, "push", reg64Names[Int(b0 - 0x50)], b0 == 0x55 ? L10n.s("保存基址指针", "Save frame pointer") : "") }
        if b0 >= 0x58 && b0 <= 0x5F { return makeLine(1, "pop", reg64Names[Int(b0 - 0x58)]) }
        if (b0 == 0xE8 || b0 == 0xE9) && index + 5 <= bytes.count {
            let rel = Int64(Int32(bitPattern: readUInt32LE(bytes, index + 1)))
            let target = UInt64(bitPattern: Int64(bitPattern: virtualAddr) &+ 5 &+ rel)
            return makeLine(5, b0 == 0xE8 ? "call" : "jmp", String(format: "0x%llX", target), b0 == 0xE8 ? L10n.s("调用函数", "Call subroutine") : L10n.s("无条件跳转", "Jump"), branch: true)
        }
        if b0 == 0xEB && index + 2 <= bytes.count {
            let target = UInt64(bitPattern: Int64(bitPattern: virtualAddr) &+ 2 &+ Int64(Int8(bitPattern: bytes[index + 1])))
            return makeLine(2, "jmp", String(format: "0x%llX", target), L10n.s("短跳转", "Short jump"), branch: true)
        }
        if b0 >= 0x70 && b0 <= 0x7F && index + 2 <= bytes.count {
            let jcc = ["jo","jno","jb","jae","je","jne","jbe","ja","js","jns","jp","jnp","jl","jge","jle","jg"]
            let target = UInt64(bitPattern: Int64(bitPattern: virtualAddr) &+ 2 &+ Int64(Int8(bitPattern: bytes[index + 1])))
            return makeLine(2, jcc[Int(b0 - 0x70)], String(format: "0x%llX", target), L10n.s("条件跳转", "Conditional jump"), branch: true)
        }
        if b0 == 0x48 && index + 3 <= bytes.count {
            let op = bytes[index + 1]; let modrm = bytes[index + 2]
            if op == 0x89 && modrm == 0xE5 { return makeLine(3, "mov", "rbp, rsp", L10n.s("建立函数栈帧", "Setup stack frame")) }
            if op == 0x83 && (modrm == 0xEC || modrm == 0xC4) && index + 4 <= bytes.count {
                let isSub = modrm == 0xEC
                return makeLine(4, isSub ? "sub" : "add", String(format: "rsp, 0x%X", bytes[index + 3]), isSub ? L10n.s("分配栈空间", "Allocate stack") : L10n.s("释放栈空间", "Release stack"))
            }
            if op == 0x89 && (modrm & 0xC0) == 0xC0 { return makeLine(3, "mov", "\(reg64Names[Int(modrm & 0x7)]), \(reg64Names[Int((modrm >> 3) & 0x7)])") }
            if op == 0x31 && (modrm & 0xC0) == 0xC0 {
                let dst = reg64Names[Int(modrm & 0x7)]; let src = reg64Names[Int((modrm >> 3) & 0x7)]
                return makeLine(3, "xor", "\(dst), \(src)", dst == src ? L10n.s("清零寄存器", "Zero register") : "")
            }
        }
        return makeLine(1, ".byte", String(format: "0x%02X", b0))
    }

    private static func reg64(_ r: Int) -> String { r == 31 ? "xzr" : "x\(r)" }
    private static func reg32(_ r: Int) -> String { r == 31 ? "wzr" : "w\(r)" }
    private static func reg64SP(_ r: Int) -> String { r == 31 ? "sp" : "x\(r)" }
    private static func reg32SP(_ r: Int) -> String { r == 31 ? "wsp" : "w\(r)" }
    private static func signExtend(_ value: UInt32, bits: Int) -> Int32 { let s = 32 - bits; return Int32(bitPattern: value << s) >> s }

    private static func machOCPUName(_ cpu: UInt32) -> String {
        switch cpu {
        case 0x0100000C: return "ARM64 (Apple Silicon)"
        case 0x01000007: return "x86_64 (Intel)"
        case 0x0000000C: return "ARM (32-bit)"
        case 0x00000007: return "x86 (32-bit)"
        default: return String(format: "CPU 0x%X", cpu)
        }
    }

    private static func computeEntropy(bytes: [UInt8]) -> Double {
        guard !bytes.isEmpty else { return 0 }
        var counts = [Int](repeating: 0, count: 256)
        for b in bytes { counts[Int(b)] += 1 }
        let total = Double(bytes.count)
        var ent = 0.0
        for c in counts where c > 0 {
            let p = Double(c) / total
            ent -= p * log2(p)
        }
        return ent
    }

    private static func assessEntropy(_ e: Double) -> String {
        if e < 3.5 { return L10n.s("低熵 / 结构化或文本", "Low / Text or Sparse") }
        if e < 6.4 { return L10n.s("中熵 / 典型机器码", "Medium / Machine Code") }
        if e < 7.5 { return L10n.s("高熵 / 压缩或打包", "High / Compressed") }
        return L10n.s("极高熵 / 加密或强压缩", "Very High / Encrypted")
    }

    private static func readUInt16LE(_ b: [UInt8], _ o: Int) -> UInt16 { UInt16(b[o]) | (UInt16(b[o+1]) << 8) }
    private static func readUInt16BE(_ b: [UInt8], _ o: Int) -> UInt16 { (UInt16(b[o]) << 8) | UInt16(b[o+1]) }
    private static func readUInt32LE(_ b: [UInt8], _ o: Int) -> UInt32 { UInt32(b[o]) | (UInt32(b[o+1]) << 8) | (UInt32(b[o+2]) << 16) | (UInt32(b[o+3]) << 24) }
    private static func readUInt32BE(_ b: [UInt8], _ o: Int) -> UInt32 { (UInt32(b[o]) << 24) | (UInt32(b[o+1]) << 16) | (UInt32(b[o+2]) << 8) | UInt32(b[o+3]) }
    private static func readUInt64LE(_ b: [UInt8], _ o: Int) -> UInt64 { UInt64(readUInt32LE(b, o)) | (UInt64(readUInt32LE(b, o + 4)) << 32) }
    private static func readCString(_ b: [UInt8], _ o: Int, maxLen: Int) -> String {
        let end = min(b.count, o + maxLen)
        var slice: [UInt8] = []
        for i in o..<end { if b[i] == 0 { break }; slice.append(b[i]) }
        return String(bytes: slice, encoding: .utf8) ?? ""
    }
}
