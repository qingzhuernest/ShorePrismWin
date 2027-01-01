import FoundationEssentials

public struct CSVTable: Sendable, Equatable, Codable {
    public let headers: [String]
    public let rows: [[String]]
}

/// Utilities for pretty-printing JSON, parsing CSV/TSV/JSONL tables, and extracting URL shortcuts (FoundationEssentials only).
public enum StructuredDataParser {
    public static func prettyPrintJSON(data: Data) -> String? {
        guard let val = try? JSONDecoder().decode(MiniJSON.self, from: data) else {
            return nil
        }
        let enc = JSONEncoder()
        enc.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        guard let pretty = try? enc.encode(val) else { return nil }
        return String(decoding: pretty, as: UTF8.self)
    }

    public static func parseDelimitedText(_ text: String, delimiter: Character? = nil, maxRows: Int = 1000) -> CSVTable {
        let cleaned = text.hasPrefix("\u{FEFF}") ? String(text.dropFirst()) : text
        let sep: Character = delimiter ?? detectDelimiter(cleaned)
        var allRows: [[String]] = []
        var currentRow: [String] = []
        var field = ""
        var inQuotes = false
        let chars = Array(cleaned)
        var i = 0

        while i < chars.count {
            let c = chars[i]
            if inQuotes {
                if c == "\"" {
                    if i + 1 < chars.count && chars[i + 1] == "\"" {
                        field.append("\"")
                        i += 1
                    } else {
                        inQuotes = false
                    }
                } else {
                    field.append(c)
                }
            } else {
                if c == "\"" {
                    inQuotes = true
                } else if c == sep {
                    currentRow.append(field)
                    field = ""
                } else if c.isNewline {
                    currentRow.append(field)
                    field = ""
                    if !currentRow.allSatisfy({ $0.isEmpty }) {
                        allRows.append(currentRow)
                        if allRows.count > maxRows { break }
                    }
                    currentRow = []
                } else {
                    field.append(c)
                }
            }
            i += 1
        }
        if !field.isEmpty || !currentRow.isEmpty {
            currentRow.append(field)
            if !currentRow.allSatisfy({ $0.isEmpty }) && allRows.count <= maxRows {
                allRows.append(currentRow)
            }
        }

        guard let first = allRows.first else {
            return CSVTable(headers: [], rows: [])
        }
        return CSVTable(headers: first, rows: Array(allRows.dropFirst()))
    }

    private static func detectDelimiter(_ text: String) -> Character {
        let firstLine = text.prefix(2048).split(whereSeparator: \.isNewline).first ?? ""
        let tabs = firstLine.filter { $0 == "\t" }.count
        let commas = firstLine.filter { $0 == "," }.count
        let semis = firstLine.filter { $0 == ";" }.count
        if tabs > commas && tabs >= semis { return "\t" }
        if semis > commas && semis > tabs { return ";" }
        return ","
    }

    public static func parseJSONLines(_ text: String, maxRows: Int = 1000) -> CSVTable? {
        let cleaned = text.hasPrefix("\u{FEFF}") ? String(text.dropFirst()) : text
        var orderedKeys: [String] = []
        var seenKeys = Set<String>()
        var parsedObjects: [[String: String]] = []
        let decoder = JSONDecoder()

        for rawLine in cleaned.split(whereSeparator: \.isNewline) {
            let trimmed = String(rawLine).trimWS()
            guard !trimmed.isEmpty, trimmed.first == "{",
                  let val = try? decoder.decode(MiniJSON.self, from: Data(trimmed.utf8)),
                  let dict = val.objectValue else {
                continue
            }
            var rowMap: [String: String] = [:]
            for k in dict.keys.sorted() {
                if !seenKeys.contains(k) {
                    seenKeys.insert(k)
                    orderedKeys.append(k)
                }
            }
            for (k, v) in dict {
                rowMap[k] = v.displayString
            }
            parsedObjects.append(rowMap)
            if parsedObjects.count >= maxRows { break }
        }

        guard !orderedKeys.isEmpty, !parsedObjects.isEmpty else { return nil }
        let rows = parsedObjects.map { obj in
            orderedKeys.map { obj[$0] ?? "" }
        }
        return CSVTable(headers: orderedKeys, rows: rows)
    }

    public static func extractWebShortcutURL(data: Data) -> String? {
        let text = decodeUTF8OrLatin1(data)
        for rawLine in text.splitLines() {
            let line = rawLine.trimWS()
            if line.lowercased().hasPrefix("url=") {
                let target = String(line.dropFirst(4)).trimWS()
                if !target.isEmpty { return target }
            }
        }
        return nil
    }
}
