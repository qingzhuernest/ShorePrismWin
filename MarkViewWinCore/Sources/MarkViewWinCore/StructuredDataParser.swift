import Foundation
#if canImport(FoundationXML)
import FoundationXML
#endif

public struct CSVTable: Sendable, Equatable, Codable {
    public let headers: [String]
    public let rows: [[String]]
}

/// Utilities for pretty-printing JSON & XML, parsing CSV/TSV/JSONL tables, and extracting URL shortcuts.
public enum StructuredDataParser {
    public static func prettyPrintJSON(data: Data) -> String? {
        guard let obj = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]),
              JSONSerialization.isValidJSONObject(obj),
              let pretty = try? JSONSerialization.data(withJSONObject: obj, options: [.prettyPrinted, .sortedKeys]),
              let str = String(data: pretty, encoding: .utf8) else {
            return nil
        }
        return str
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

        for rawLine in cleaned.split(whereSeparator: \.isNewline) {
            let trimmed = rawLine.trimmingCharacters(in: .whitespaces)
            guard !trimmed.isEmpty, trimmed.first == "{",
                  let lineData = trimmed.data(using: .utf8),
                  let dict = (try? JSONSerialization.jsonObject(with: lineData)) as? [String: Any] else {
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
                if v is NSNull {
                    rowMap[k] = "null"
                } else if let s = v as? String {
                    rowMap[k] = s
                } else if let b = v as? Bool {
                    rowMap[k] = b ? "true" : "false"
                } else if let n = v as? NSNumber {
                    rowMap[k] = n.stringValue
                } else if JSONSerialization.isValidJSONObject(v),
                          let nested = try? JSONSerialization.data(withJSONObject: v),
                          let nestedStr = String(data: nested, encoding: .utf8) {
                    rowMap[k] = nestedStr
                } else {
                    rowMap[k] = String(describing: v)
                }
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
        if let text = String(data: data, encoding: .utf8) ?? String(data: data, encoding: .isoLatin1) {
            for rawLine in text.components(separatedBy: .newlines) {
                let line = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
                if line.lowercased().hasPrefix("url=") {
                    let target = String(line.dropFirst(4)).trimmingCharacters(in: .whitespacesAndNewlines)
                    if !target.isEmpty { return target }
                }
            }
        }
        return nil
    }
}
