import Foundation

public struct HexRow: Identifiable, Sendable, Equatable, Codable {
    public let id: Int64 // byte offset
    public let offsetHex: String
    public let bytes: [UInt8]
    public let hexColumns: String
    public let asciiColumn: String
}

/// Paginated zero-copy Hex, search & printable strings engine backed by MappedFile.
public enum HexEngine {
    public static let bytesPerRow = 16

    public static func totalRows(fileSize: Int64) -> Int64 {
        guard fileSize > 0 else { return 0 }
        return (fileSize + Int64(bytesPerRow) - 1) / Int64(bytesPerRow)
    }

    public static func renderRows(mapped: MappedFile, startRow: Int64, rowCount: Int) -> [HexRow] {
        guard mapped.fileSize > 0, rowCount > 0, startRow >= 0 else { return [] }
        let startOffset = startRow * Int64(bytesPerRow)
        guard startOffset < mapped.fileSize else { return [] }

        let bytesToRead = rowCount * bytesPerRow
        let slice = mapped.readBytes(offset: startOffset, length: bytesToRead)
        let bytes = [UInt8](slice)
        var rows: [HexRow] = []
        rows.reserveCapacity(rowCount)

        var idx = 0
        while idx < bytes.count {
            let rowOffset = startOffset + Int64(idx)
            let end = min(idx + bytesPerRow, bytes.count)
            let count = end - idx
            let rowBytes = Array(bytes[idx..<end])

            var hexParts: [String] = []
            hexParts.reserveCapacity(bytesPerRow)
            var asciiChars = ""
            asciiChars.reserveCapacity(bytesPerRow)

            for i in 0..<bytesPerRow {
                if i < count {
                    let b = rowBytes[i]
                    hexParts.append(String(format: "%02X", b))
                    if b >= 0x20 && b <= 0x7E {
                        asciiChars.append(Character(UnicodeScalar(b)))
                    } else {
                        asciiChars.append(".")
                    }
                } else {
                    hexParts.append("  ")
                    asciiChars.append(" ")
                }
            }

            let left = hexParts[0..<8].joined(separator: " ")
            let right = hexParts[8..<16].joined(separator: " ")
            rows.append(HexRow(
                id: rowOffset,
                offsetHex: String(format: "%08llX", rowOffset),
                bytes: rowBytes,
                hexColumns: "\(left)  \(right)",
                asciiColumn: asciiChars
            ))
            idx += bytesPerRow
        }
        return rows
    }

    public static func extractPrintableStrings(mapped: MappedFile, minLength: Int = 5, maxResults: Int = 300, scanLimit: Int = 2 * 1024 * 1024) -> [String] {
        extractStringEntries(mapped: mapped, minLength: minLength, maxResults: maxResults, scanLimit: scanLimit).map(\.text)
    }

    public static func extractStringEntries(mapped: MappedFile, minLength: Int = 5, maxResults: Int = 500, scanLimit: Int = 4 * 1024 * 1024) -> [ExtractedStringEntry] {
        let length = min(scanLimit, Int(min(mapped.fileSize, Int64(Int.max))))
        guard length > 0 else { return [] }
        let data = mapped.readBytes(offset: 0, length: length)
        let bytes = [UInt8](data)
        var results: [ExtractedStringEntry] = []
        var startIdx = -1

        for i in 0..<bytes.count {
            let b = bytes[i]
            if b >= 0x20 && b <= 0x7E {
                if startIdx < 0 { startIdx = i }
            } else {
                if startIdx >= 0 {
                    let len = i - startIdx
                    if len >= minLength, let s = String(bytes: bytes[startIdx..<i], encoding: .ascii) {
                        results.append(ExtractedStringEntry(
                            id: Int64(startIdx),
                            offsetHex: String(format: "0x%08X", startIdx),
                            text: s
                        ))
                        if results.count >= maxResults { return results }
                    }
                    startIdx = -1
                }
            }
        }
        if startIdx >= 0 && results.count < maxResults {
            let len = bytes.count - startIdx
            if len >= minLength, let s = String(bytes: bytes[startIdx..<bytes.count], encoding: .ascii) {
                results.append(ExtractedStringEntry(
                    id: Int64(startIdx),
                    offsetHex: String(format: "0x%08X", startIdx),
                    text: s
                ))
            }
        }
        return results
    }

    public static func search(mapped: MappedFile, query: String, startOffset: Int64 = 0, maxScanBytes: Int64 = 32 * 1024 * 1024) -> Int64? {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, mapped.fileSize > 0, startOffset >= 0, startOffset < mapped.fileSize else { return nil }

        let needle: Data
        if let hexData = parseHexQuery(trimmed) {
            needle = hexData
        } else {
            needle = Data(trimmed.utf8)
        }
        guard !needle.isEmpty else { return nil }

        let chunkSize = 1024 * 1024
        let endLimit = min(mapped.fileSize, startOffset + maxScanBytes)
        var cursor = startOffset
        let overlap = max(0, needle.count - 1)

        while cursor < endLimit {
            let len = Int(min(Int64(chunkSize), endLimit - cursor))
            let chunk = mapped.readBytes(offset: cursor, length: len)
            if let range = chunk.range(of: needle) {
                return cursor + Int64(range.lowerBound - chunk.startIndex)
            }
            if cursor + Int64(len) >= endLimit { break }
            cursor += Int64(max(1, len - overlap))
        }
        return nil
    }

    private static func parseHexQuery(_ input: String) -> Data? {
        let stripped = input.hasPrefix("0x") || input.hasPrefix("0X") ? String(input.dropFirst(2)) : input
        let tokens = stripped.split(whereSeparator: { $0.isWhitespace })
        if tokens.count >= 2 && tokens.allSatisfy({ $0.count == 2 && UInt8($0, radix: 16) != nil }) {
            var bytes: [UInt8] = []
            for t in tokens {
                if let v = UInt8(t, radix: 16) { bytes.append(v) }
            }
            return Data(bytes)
        }
        if (input.hasPrefix("0x") || input.hasPrefix("0X")), stripped.count >= 2, stripped.count % 2 == 0 {
            var bytes: [UInt8] = []
            var i = stripped.startIndex
            while i < stripped.endIndex {
                let next = stripped.index(i, offsetBy: 2)
                guard let v = UInt8(stripped[i..<next], radix: 16) else { return nil }
                bytes.append(v)
                i = next
            }
            return Data(bytes)
        }
        return nil
    }
}
