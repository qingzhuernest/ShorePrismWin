import Foundation
#if canImport(FoundationXML)
import FoundationXML
#endif

public struct OfficeDocBlock: Identifiable, Sendable, Codable {
    public let id: String
    public let kind: String // "heading", "paragraph", "table"
    public let level: Int
    public let text: String
    public let isListItem: Bool
    public let rows: [[String]]?
}

public struct DocxDocument: Sendable, Codable {
    public let blocks: [OfficeDocBlock]
    public let wordCount: Int
}

public struct XlsxSheet: Identifiable, Sendable, Codable {
    public let id: String
    public let name: String
    public let rows: [[String]]
    public let columnCount: Int
}

public struct XlsxWorkbook: Sendable, Codable {
    public let sheets: [XlsxSheet]
}

public struct PptxSlide: Identifiable, Sendable, Codable {
    public let id: Int
    public let index: Int
    public let title: String
    public let bullets: [String]
    public let notes: String
}

public struct PptxPresentation: Sendable, Codable {
    public let slides: [PptxSlide]
}

public struct OfficeInspectionBundle: Sendable, Codable {
    public let kind: String // "doc", "sheet", "slides"
    public let document: DocxDocument?
    public let workbook: XlsxWorkbook?
    public let presentation: PptxPresentation?
}

/// Pure-Swift native Office Inspector (DOCX / XLSX / PPTX / ODT / ODS / ODP).
public enum OfficeInspector {
    public static func inspect(url: URL) -> OfficeInspectionBundle? {
        let ext = url.pathExtension.lowercased()
        switch ext {
        case "docx":
            guard let doc = parseDOCX(url: url) else { return nil }
            return OfficeInspectionBundle(kind: "doc", document: doc, workbook: nil, presentation: nil)
        case "xlsx", "xlsm":
            guard let wb = parseXLSX(url: url) else { return nil }
            return OfficeInspectionBundle(kind: "sheet", document: nil, workbook: wb, presentation: nil)
        case "pptx", "ppsx":
            guard let pres = parsePPTX(url: url) else { return nil }
            return OfficeInspectionBundle(kind: "slides", document: nil, workbook: nil, presentation: pres)
        case "odt":
            guard let doc = parseODT(url: url) else { return nil }
            return OfficeInspectionBundle(kind: "doc", document: doc, workbook: nil, presentation: nil)
        case "ods":
            guard let wb = parseODS(url: url) else { return nil }
            return OfficeInspectionBundle(kind: "sheet", document: nil, workbook: wb, presentation: nil)
        case "odp":
            guard let pres = parseODP(url: url) else { return nil }
            return OfficeInspectionBundle(kind: "slides", document: nil, workbook: nil, presentation: pres)
        default:
            return nil
        }
    }

    public static func parseDOCX(url: URL) -> DocxDocument? {
        guard let xmlData = ArchiveInspector.extractZIPFile(named: "word/document.xml", from: url) else { return nil }
        let delegate = DocxXMLDelegate()
        let parser = XMLParser(data: xmlData)
        parser.delegate = delegate
        _ = parser.parse()
        let words = delegate.blocks.reduce(0) { acc, b in
            if let rows = b.rows {
                return acc + rows.flatMap { $0 }.reduce(0) { $0 + $1.split(whereSeparator: \.isWhitespace).count }
            }
            return acc + b.text.split(whereSeparator: \.isWhitespace).count
        }
        return DocxDocument(blocks: delegate.blocks, wordCount: words)
    }

    public static func parseXLSX(url: URL) -> XlsxWorkbook? {
        let files = ArchiveInspector.extractZIPFiles(from: url) { entry in
            let p = entry.path.lowercased()
            return p == "xl/workbook.xml" || p == "xl/_rels/workbook.xml.rels" || p == "xl/sharedstrings.xml"
                || (p.hasPrefix("xl/worksheets/sheet") && p.hasSuffix(".xml"))
        }
        let lowerMap = Dictionary(uniqueKeysWithValues: files.map { ($0.key.lowercased(), $0.value) })

        var sharedStrings: [String] = []
        if let ssData = lowerMap["xl/sharedstrings.xml"] {
            let ssDel = XlsxSharedStringsDelegate()
            let p = XMLParser(data: ssData); p.delegate = ssDel; _ = p.parse()
            sharedStrings = ssDel.strings
        }

        var relsMap: [String: String] = [:]
        if let relsData = lowerMap["xl/_rels/workbook.xml.rels"] {
            let relDel = SimpleRelsDelegate()
            let p = XMLParser(data: relsData); p.delegate = relDel; _ = p.parse()
            relsMap = relDel.targetsByID
        }

        var sheetSpecs: [(name: String, path: String)] = []
        if let wbData = lowerMap["xl/workbook.xml"] {
            let wbDel = XlsxWorkbookDelegate()
            let p = XMLParser(data: wbData); p.delegate = wbDel; _ = p.parse()
            for spec in wbDel.sheets {
                if let relTarget = relsMap[spec.rId] {
                    let clean = relTarget.hasPrefix("/") ? String(relTarget.dropFirst()) : "xl/\(relTarget)"
                    sheetSpecs.append((spec.name, clean.lowercased()))
                }
            }
        }
        if sheetSpecs.isEmpty {
            let sheetKeys = lowerMap.keys.filter { $0.hasPrefix("xl/worksheets/sheet") && $0.hasSuffix(".xml") }.sorted { numericOrder($0) < numericOrder($1) }
            for (idx, key) in sheetKeys.enumerated() { sheetSpecs.append(("Sheet \(idx + 1)", key)) }
        }

        var sheets: [XlsxSheet] = []
        for (idx, spec) in sheetSpecs.enumerated() {
            guard let sheetData = lowerMap[spec.path] else { continue }
            let del = XlsxSheetDelegate(sharedStrings: sharedStrings)
            let p = XMLParser(data: sheetData); p.delegate = del; _ = p.parse()
            sheets.append(XlsxSheet(id: "\(idx)-\(spec.name)", name: spec.name, rows: del.buildGrid(), columnCount: max(0, del.maxCol + 1)))
        }
        return sheets.isEmpty ? nil : XlsxWorkbook(sheets: sheets)
    }

    public static func parsePPTX(url: URL) -> PptxPresentation? {
        let files = ArchiveInspector.extractZIPFiles(from: url) { entry in
            let p = entry.path.lowercased()
            return (p.hasPrefix("ppt/slides/slide") && p.hasSuffix(".xml")) || (p.hasPrefix("ppt/notesslides/notesslide") && p.hasSuffix(".xml"))
        }
        let slideEntries = files.filter { $0.key.lowercased().hasPrefix("ppt/slides/slide") && $0.key.lowercased().hasSuffix(".xml") }.sorted { numericOrder($0.key) < numericOrder($1.key) }
        guard !slideEntries.isEmpty else { return nil }
        let notesByNum: [Int: Data] = Dictionary(uniqueKeysWithValues: files.filter { $0.key.lowercased().hasPrefix("ppt/notesslides/notesslide") }.map { (numericOrder($0.key), $0.value) })

        var slides: [PptxSlide] = []
        for (idx, item) in slideEntries.enumerated() {
            let slideNum = numericOrder(item.key)
            let del = PptxSlideXMLDelegate()
            let p = XMLParser(data: item.value); p.delegate = del; _ = p.parse()
            var notesText = ""
            if let nData = notesByNum[slideNum] {
                let nDel = PptxSlideXMLDelegate()
                let np = XMLParser(data: nData); np.delegate = nDel; _ = np.parse()
                notesText = nDel.paragraphs.joined(separator: "\n")
            }
            let title = del.paragraphs.first ?? L10n.s("幻灯片 \(idx + 1)", "Slide \(idx + 1)")
            slides.append(PptxSlide(id: idx + 1, index: idx + 1, title: title, bullets: del.paragraphs.count > 1 ? Array(del.paragraphs.dropFirst()) : [], notes: notesText))
        }
        return PptxPresentation(slides: slides)
    }

    public static func parseODT(url: URL) -> DocxDocument? {
        guard let xmlData = ArchiveInspector.extractZIPFile(named: "content.xml", from: url) else { return nil }
        let del = OdtXMLDelegate()
        let p = XMLParser(data: xmlData); p.delegate = del; _ = p.parse()
        guard !del.blocks.isEmpty else { return nil }
        let words = del.blocks.reduce(0) { $0 + $1.text.split(whereSeparator: \.isWhitespace).count }
        return DocxDocument(blocks: del.blocks, wordCount: words)
    }

    public static func parseODS(url: URL) -> XlsxWorkbook? {
        guard let xmlData = ArchiveInspector.extractZIPFile(named: "content.xml", from: url) else { return nil }
        let del = OdsXMLDelegate()
        let p = XMLParser(data: xmlData); p.delegate = del; _ = p.parse()
        return del.sheets.isEmpty ? nil : XlsxWorkbook(sheets: del.sheets)
    }

    public static func parseODP(url: URL) -> PptxPresentation? {
        guard let xmlData = ArchiveInspector.extractZIPFile(named: "content.xml", from: url) else { return nil }
        let del = OdpXMLDelegate()
        let p = XMLParser(data: xmlData); p.delegate = del; _ = p.parse()
        return del.slides.isEmpty ? nil : PptxPresentation(slides: del.slides)
    }

    private static func numericOrder(_ path: String) -> Int {
        Int(path.components(separatedBy: CharacterSet.decimalDigits.inverted).joined()) ?? 0
    }
}

private func localName(_ qName: String) -> String {
    if let colon = qName.lastIndex(of: ":") { return String(qName[qName.index(after: colon)...]) }
    return qName
}

private final class DocxXMLDelegate: NSObject, XMLParserDelegate {
    var blocks: [OfficeDocBlock] = []
    private var inTable = false; private var currentTableRows: [[String]] = []; private var currentRow: [String] = []
    private var currentCellText = ""; private var inCell = false
    private var inParagraph = false; private var currentParaText = ""; private var currentHeadingLevel = 0; private var isListItem = false; private var inTextElement = false

    func parser(_ parser: XMLParser, didStartElement elementName: String, namespaceURI: String?, qualifiedName qName: String?, attributes attributeDict: [String: String] = [:]) {
        switch localName(elementName) {
        case "tbl": inTable = true; currentTableRows = []
        case "tr": if inTable { currentRow = [] }
        case "tc": if inTable { inCell = true; currentCellText = "" }
        case "p": inParagraph = true; currentParaText = ""; currentHeadingLevel = 0; isListItem = false
        case "pStyle":
            if let val = attributeDict["w:val"] ?? attributeDict["val"] {
                let lower = val.lowercased()
                if lower == "title" { currentHeadingLevel = 1 }
                else if lower.hasPrefix("heading") || lower.hasPrefix("标题") { currentHeadingLevel = min(6, max(1, Int(lower.filter(\.isNumber)) ?? 1)) }
            }
        case "numPr": isListItem = true
        case "t": inTextElement = true
        case "tab": if inParagraph { currentParaText += "\t" }
        case "br": if inParagraph { currentParaText += "\n" }
        default: break
        }
    }
    func parser(_ parser: XMLParser, foundCharacters string: String) { if inTextElement && inParagraph { currentParaText += string } }
    func parser(_ parser: XMLParser, didEndElement elementName: String, namespaceURI: String?, qualifiedName qName: String?) {
        switch localName(elementName) {
        case "t": inTextElement = false
        case "p":
            let trimmed = currentParaText.trimmingCharacters(in: .whitespacesAndNewlines)
            if inCell { if !trimmed.isEmpty { if !currentCellText.isEmpty { currentCellText += "\n" }; currentCellText += trimmed } }
            else if !trimmed.isEmpty {
                let idx = blocks.count
                if currentHeadingLevel > 0 { blocks.append(OfficeDocBlock(id: "h-\(idx)", kind: "heading", level: currentHeadingLevel, text: trimmed, isListItem: false, rows: nil)) }
                else { blocks.append(OfficeDocBlock(id: "p-\(idx)", kind: "paragraph", level: 0, text: trimmed, isListItem: isListItem, rows: nil)) }
            }
            inParagraph = false
        case "tc": if inCell { currentRow.append(currentCellText); inCell = false }
        case "tr": if inTable && !currentRow.isEmpty { currentTableRows.append(currentRow) }
        case "tbl":
            if inTable && !currentTableRows.isEmpty {
                blocks.append(OfficeDocBlock(id: "tbl-\(blocks.count)", kind: "table", level: 0, text: "", isListItem: false, rows: currentTableRows))
            }
            inTable = false
        default: break
        }
    }
}

private final class XlsxSharedStringsDelegate: NSObject, XMLParserDelegate {
    var strings: [String] = []; private var inSI = false; private var inT = false; private var current = ""
    func parser(_ parser: XMLParser, didStartElement elementName: String, namespaceURI: String?, qualifiedName qName: String?, attributes attributeDict: [String: String] = [:]) {
        let l = localName(elementName)
        if l == "si" { inSI = true; current = "" } else if l == "t" && inSI { inT = true }
    }
    func parser(_ parser: XMLParser, foundCharacters string: String) { if inT { current += string } }
    func parser(_ parser: XMLParser, didEndElement elementName: String, namespaceURI: String?, qualifiedName qName: String?) {
        let l = localName(elementName)
        if l == "t" { inT = false } else if l == "si" { strings.append(current); inSI = false }
    }
}

private final class SimpleRelsDelegate: NSObject, XMLParserDelegate {
    var targetsByID: [String: String] = [:]
    func parser(_ parser: XMLParser, didStartElement elementName: String, namespaceURI: String?, qualifiedName qName: String?, attributes attributeDict: [String: String] = [:]) {
        if localName(elementName) == "Relationship", let id = attributeDict["Id"], let target = attributeDict["Target"] { targetsByID[id] = target }
    }
}

private final class XlsxWorkbookDelegate: NSObject, XMLParserDelegate {
    var sheets: [(name: String, rId: String)] = []
    func parser(_ parser: XMLParser, didStartElement elementName: String, namespaceURI: String?, qualifiedName qName: String?, attributes attributeDict: [String: String] = [:]) {
        if localName(elementName) == "sheet", let name = attributeDict["name"], let rId = attributeDict["r:id"] ?? attributeDict["id"] { sheets.append((name, rId)) }
    }
}

private final class XlsxSheetDelegate: NSObject, XMLParserDelegate {
    let sharedStrings: [String]
    private var rowDict: [Int: [Int: String]] = [:]
    var maxRow: Int = -1; var maxCol: Int = -1
    private var currentRowIdx = 0; private var currentColIdx = 0; private var currentType = ""; private var currentValue = ""; private var inValue = false; private var inInlineText = false
    init(sharedStrings: [String]) { self.sharedStrings = sharedStrings }

    func parser(_ parser: XMLParser, didStartElement elementName: String, namespaceURI: String?, qualifiedName qName: String?, attributes attributeDict: [String: String] = [:]) {
        switch localName(elementName) {
        case "row": currentRowIdx = (attributeDict["r"].flatMap(Int.init).map { $0 - 1 }) ?? (maxRow + 1); currentColIdx = 0
        case "c":
            currentType = attributeDict["t"] ?? ""; currentValue = ""
            if let ref = attributeDict["r"], let parsed = parseCellRef(ref) { currentRowIdx = parsed.row; currentColIdx = parsed.col }
        case "v": inValue = true; currentValue = ""
        case "t": if currentType == "inlineStr" { inInlineText = true }
        default: break
        }
    }
    func parser(_ parser: XMLParser, foundCharacters string: String) { if inValue || inInlineText { currentValue += string } }
    func parser(_ parser: XMLParser, didEndElement elementName: String, namespaceURI: String?, qualifiedName qName: String?) {
        switch localName(elementName) {
        case "v": inValue = false
        case "t": inInlineText = false
        case "c":
            let resolved: String
            if currentType == "s", let idx = Int(currentValue.trimmingCharacters(in: .whitespacesAndNewlines)), idx >= 0, idx < sharedStrings.count { resolved = sharedStrings[idx] }
            else if currentType == "b" { resolved = currentValue == "1" ? "TRUE" : "FALSE" }
            else { resolved = currentValue }
            if !resolved.isEmpty { rowDict[currentRowIdx, default: [:]][currentColIdx] = resolved; maxRow = max(maxRow, currentRowIdx); maxCol = max(maxCol, currentColIdx) }
            currentColIdx += 1
        default: break
        }
    }
    func buildGrid() -> [[String]] {
        guard maxRow >= 0, maxCol >= 0 else { return [] }
        let rowCap = min(maxRow + 1, 1000); let colCap = min(maxCol + 1, 80)
        return (0..<rowCap).map { r in
            var row = [String](repeating: "", count: colCap)
            if let cols = rowDict[r] { for (c, val) in cols where c < colCap { row[c] = val } }
            return row
        }
    }
    private func parseCellRef(_ ref: String) -> (row: Int, col: Int)? {
        var col = 0; var rowDigits = ""
        for ch in ref.uppercased() {
            if ch >= "A" && ch <= "Z" { col = col * 26 + Int(ch.asciiValue! - 64) }
            else if ch >= "0" && ch <= "9" { rowDigits.append(ch) }
        }
        guard col > 0, let row = Int(rowDigits), row > 0 else { return nil }
        return (row - 1, col - 1)
    }
}

private final class PptxSlideXMLDelegate: NSObject, XMLParserDelegate {
    var paragraphs: [String] = []; private var inParagraph = false; private var inText = false; private var current = ""
    func parser(_ parser: XMLParser, didStartElement elementName: String, namespaceURI: String?, qualifiedName qName: String?, attributes attributeDict: [String: String] = [:]) {
        let l = localName(elementName)
        if l == "p" { inParagraph = true; current = "" } else if l == "t" && inParagraph { inText = true } else if l == "br" && inParagraph { current += "\n" }
    }
    func parser(_ parser: XMLParser, foundCharacters string: String) { if inText { current += string } }
    func parser(_ parser: XMLParser, didEndElement elementName: String, namespaceURI: String?, qualifiedName qName: String?) {
        let l = localName(elementName)
        if l == "t" { inText = false } else if l == "p" {
            let trimmed = current.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty { paragraphs.append(trimmed) }
            inParagraph = false
        }
    }
}

private final class OdtXMLDelegate: NSObject, XMLParserDelegate {
    var blocks: [OfficeDocBlock] = []
    private var textDepth = 0; private var currentHeadingLevel = 0; private var currentText = ""
    func parser(_ parser: XMLParser, didStartElement elementName: String, namespaceURI: String?, qualifiedName qName: String?, attributes attributeDict: [String: String] = [:]) {
        let l = localName(elementName)
        if l == "h" { if textDepth == 0 { currentText = ""; currentHeadingLevel = min(6, max(1, Int(attributeDict["text:outline-level"] ?? "1") ?? 1)) }; textDepth += 1 }
        else if l == "p" { if textDepth == 0 { currentText = ""; currentHeadingLevel = 0 }; textDepth += 1 }
    }
    func parser(_ parser: XMLParser, foundCharacters string: String) { if textDepth > 0 { currentText += string } }
    func parser(_ parser: XMLParser, didEndElement elementName: String, namespaceURI: String?, qualifiedName qName: String?) {
        let l = localName(elementName)
        if l == "h" || l == "p", textDepth > 0 {
            textDepth -= 1
            if textDepth == 0 {
                let t = currentText.trimmingCharacters(in: .whitespacesAndNewlines)
                if !t.isEmpty {
                    let idx = blocks.count
                    blocks.append(OfficeDocBlock(id: "odt-\(idx)", kind: currentHeadingLevel > 0 ? "heading" : "paragraph", level: currentHeadingLevel, text: t, isListItem: false, rows: nil))
                }
            }
        }
    }
}

private final class OdsXMLDelegate: NSObject, XMLParserDelegate {
    var sheets: [XlsxSheet] = []
    private var inTable = false; private var currentSheetName = ""; private var sheetRows: [[String]] = []; private var maxCols = 0
    private var currentRow: [String] = []; private var inCell = false; private var inP = false; private var currentP = ""; private var cellText = ""
    func parser(_ parser: XMLParser, didStartElement elementName: String, namespaceURI: String?, qualifiedName qName: String?, attributes attributeDict: [String: String] = [:]) {
        switch localName(elementName) {
        case "table": inTable = true; currentSheetName = attributeDict["table:name"] ?? "Sheet \(sheets.count + 1)"; sheetRows = []; maxCols = 0
        case "table-row": if inTable { currentRow = [] }
        case "table-cell": if inTable { inCell = true; cellText = "" }
        case "p": if inCell { inP = true; currentP = "" }
        default: break
        }
    }
    func parser(_ parser: XMLParser, foundCharacters string: String) { if inP { currentP += string } }
    func parser(_ parser: XMLParser, didEndElement elementName: String, namespaceURI: String?, qualifiedName qName: String?) {
        switch localName(elementName) {
        case "p": if inP { if !cellText.isEmpty { cellText += "\n" }; cellText += currentP.trimmingCharacters(in: .whitespacesAndNewlines); inP = false }
        case "table-cell": if inCell { if currentRow.count < 80 { currentRow.append(cellText) }; inCell = false }
        case "table-row":
            if inTable && currentRow.contains(where: { !$0.isEmpty }) && sheetRows.count < 1000 {
                maxCols = max(maxCols, currentRow.count); sheetRows.append(currentRow)
            }
        case "table":
            if inTable {
                sheets.append(XlsxSheet(id: "\(sheets.count)-\(currentSheetName)", name: currentSheetName, rows: sheetRows, columnCount: maxCols))
                inTable = false
            }
        default: break
        }
    }
}

private final class OdpXMLDelegate: NSObject, XMLParserDelegate {
    var slides: [PptxSlide] = []
    private var inPage = false; private var pageParagraphs: [String] = []; private var inP = false; private var currentP = ""
    func parser(_ parser: XMLParser, didStartElement elementName: String, namespaceURI: String?, qualifiedName qName: String?, attributes attributeDict: [String: String] = [:]) {
        let l = localName(elementName)
        if l == "page" { inPage = true; pageParagraphs = [] } else if (l == "p" || l == "h") && inPage { inP = true; currentP = "" }
    }
    func parser(_ parser: XMLParser, foundCharacters string: String) { if inP { currentP += string } }
    func parser(_ parser: XMLParser, didEndElement elementName: String, namespaceURI: String?, qualifiedName qName: String?) {
        let l = localName(elementName)
        if (l == "p" || l == "h") && inP {
            let t = currentP.trimmingCharacters(in: .whitespacesAndNewlines)
            if !t.isEmpty { pageParagraphs.append(t) }
            inP = false
        } else if l == "page" && inPage {
            let idx = slides.count + 1
            slides.append(PptxSlide(id: idx, index: idx, title: pageParagraphs.first ?? "Slide \(idx)", bullets: pageParagraphs.count > 1 ? Array(pageParagraphs.dropFirst()) : [], notes: ""))
            inPage = false
        }
    }
}
