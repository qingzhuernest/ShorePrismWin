import FoundationEssentials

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

/// Pure-Swift native Office Inspector (DOCX / XLSX / PPTX / ODT / ODS / ODP) using MiniXMLParser (zero libxml2 / zero ICU).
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
        var blocks: [OfficeDocBlock] = []
        var inTable = false; var currentTableRows: [[String]] = []; var currentRow: [String] = []
        var currentCellText = ""; var inCell = false
        var inParagraph = false; var currentParaText = ""; var currentHeadingLevel = 0; var isListItem = false; var inTextElement = false

        let p = MiniXMLParser(data: xmlData)
        p.onStartElement = { elementName, attributeDict in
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
        p.onCharacters = { s in if inTextElement && inParagraph { currentParaText += s } }
        p.onEndElement = { elementName in
            switch localName(elementName) {
            case "t": inTextElement = false
            case "p":
                let trimmed = currentParaText.trimWS()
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
        p.parse()

        let words = blocks.reduce(0) { acc, b in
            if let rows = b.rows {
                return acc + rows.flatMap { $0 }.reduce(0) { $0 + $1.split(whereSeparator: \.isWhitespace).count }
            }
            return acc + b.text.split(whereSeparator: \.isWhitespace).count
        }
        return DocxDocument(blocks: blocks, wordCount: words)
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
            var inSI = false; var inT = false; var cur = ""
            let p = MiniXMLParser(data: ssData)
            p.onStartElement = { n, _ in
                let l = localName(n)
                if l == "si" { inSI = true; cur = "" } else if l == "t" && inSI { inT = true }
            }
            p.onCharacters = { s in if inT { cur += s } }
            p.onEndElement = { n in
                let l = localName(n)
                if l == "t" { inT = false } else if l == "si" { sharedStrings.append(cur); inSI = false }
            }
            p.parse()
        }

        var relsMap: [String: String] = [:]
        if let relsData = lowerMap["xl/_rels/workbook.xml.rels"] {
            let p = MiniXMLParser(data: relsData)
            p.onStartElement = { n, a in
                if localName(n) == "Relationship", let id = a["Id"], let target = a["Target"] { relsMap[id] = target }
            }
            p.parse()
        }

        var sheetSpecs: [(name: String, path: String)] = []
        if let wbData = lowerMap["xl/workbook.xml"] {
            var wbSheets: [(name: String, rId: String)] = []
            let p = MiniXMLParser(data: wbData)
            p.onStartElement = { n, a in
                if localName(n) == "sheet", let name = a["name"], let rId = a["r:id"] ?? a["id"] { wbSheets.append((name, rId)) }
            }
            p.parse()
            for spec in wbSheets {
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
            var rowDict: [Int: [Int: String]] = [:]
            var maxRow = -1; var maxCol = -1
            var curRowIdx = 0; var curColIdx = 0; var curType = ""; var curVal = ""; var inVal = false; var inInline = false

            let p = MiniXMLParser(data: sheetData)
            p.onStartElement = { n, a in
                switch localName(n) {
                case "row": curRowIdx = (a["r"].flatMap(Int.init).map { $0 - 1 }) ?? (maxRow + 1); curColIdx = 0
                case "c":
                    curType = a["t"] ?? ""; curVal = ""
                    if let ref = a["r"], let parsed = parseCellRef(ref) { curRowIdx = parsed.row; curColIdx = parsed.col }
                case "v": inVal = true; curVal = ""
                case "t": if curType == "inlineStr" { inInline = true }
                default: break
                }
            }
            p.onCharacters = { s in if inVal || inInline { curVal += s } }
            p.onEndElement = { n in
                switch localName(n) {
                case "v": inVal = false
                case "t": inInline = false
                case "c":
                    let resolved: String
                    if curType == "s", let sIdx = Int(curVal.trimWS()), sIdx >= 0, sIdx < sharedStrings.count { resolved = sharedStrings[sIdx] }
                    else if curType == "b" { resolved = curVal == "1" ? "TRUE" : "FALSE" }
                    else { resolved = curVal }
                    if !resolved.isEmpty { rowDict[curRowIdx, default: [:]][curColIdx] = resolved; maxRow = max(maxRow, curRowIdx); maxCol = max(maxCol, curColIdx) }
                    curColIdx += 1
                default: break
                }
            }
            p.parse()

            var grid: [[String]] = []
            if maxRow >= 0 && maxCol >= 0 {
                let rowCap = min(maxRow + 1, 1000); let colCap = min(maxCol + 1, 80)
                grid = (0..<rowCap).map { r in
                    var row = [String](repeating: "", count: colCap)
                    if let cols = rowDict[r] { for (c, val) in cols where c < colCap { row[c] = val } }
                    return row
                }
            }
            sheets.append(XlsxSheet(id: "\(idx)-\(spec.name)", name: spec.name, rows: grid, columnCount: max(0, maxCol + 1)))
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

        func extractSlideParagraphs(_ data: Data) -> [String] {
            var paras: [String] = []; var inP = false; var inT = false; var cur = ""
            let p = MiniXMLParser(data: data)
            p.onStartElement = { n, _ in
                let l = localName(n)
                if l == "p" { inP = true; cur = "" } else if l == "t" && inP { inT = true } else if l == "br" && inP { cur += "\n" }
            }
            p.onCharacters = { s in if inT { cur += s } }
            p.onEndElement = { n in
                let l = localName(n)
                if l == "t" { inT = false } else if l == "p" {
                    let t = cur.trimWS()
                    if !t.isEmpty { paras.append(t) }
                    inP = false
                }
            }
            p.parse()
            return paras
        }

        var slides: [PptxSlide] = []
        for (idx, item) in slideEntries.enumerated() {
            let slideNum = numericOrder(item.key)
            let paras = extractSlideParagraphs(item.value)
            let notesText = notesByNum[slideNum].map { extractSlideParagraphs($0).joined(separator: "\n") } ?? ""
            let title = paras.first ?? L10n.s("幻灯片 \(idx + 1)", "Slide \(idx + 1)")
            slides.append(PptxSlide(id: idx + 1, index: idx + 1, title: title, bullets: paras.count > 1 ? Array(paras.dropFirst()) : [], notes: notesText))
        }
        return PptxPresentation(slides: slides)
    }

    public static func parseODT(url: URL) -> DocxDocument? {
        guard let xmlData = ArchiveInspector.extractZIPFile(named: "content.xml", from: url) else { return nil }
        var blocks: [OfficeDocBlock] = []
        var textDepth = 0; var curH = 0; var curText = ""
        let p = MiniXMLParser(data: xmlData)
        p.onStartElement = { n, a in
            let l = localName(n)
            if l == "h" { if textDepth == 0 { curText = ""; curH = min(6, max(1, Int(a["text:outline-level"] ?? "1") ?? 1)) }; textDepth += 1 }
            else if l == "p" { if textDepth == 0 { curText = ""; curH = 0 }; textDepth += 1 }
        }
        p.onCharacters = { s in if textDepth > 0 { curText += s } }
        p.onEndElement = { n in
            let l = localName(n)
            if (l == "h" || l == "p"), textDepth > 0 {
                textDepth -= 1
                if textDepth == 0 {
                    let t = curText.trimWS()
                    if !t.isEmpty {
                        blocks.append(OfficeDocBlock(id: "odt-\(blocks.count)", kind: curH > 0 ? "heading" : "paragraph", level: curH, text: t, isListItem: false, rows: nil))
                    }
                }
            }
        }
        p.parse()
        guard !blocks.isEmpty else { return nil }
        let words = blocks.reduce(0) { $0 + $1.text.split(whereSeparator: \.isWhitespace).count }
        return DocxDocument(blocks: blocks, wordCount: words)
    }

    public static func parseODS(url: URL) -> XlsxWorkbook? {
        guard let xmlData = ArchiveInspector.extractZIPFile(named: "content.xml", from: url) else { return nil }
        var sheets: [XlsxSheet] = []
        var inTable = false; var curName = ""; var sheetRows: [[String]] = []; var maxCols = 0
        var curRow: [String] = []; var inCell = false; var inP = false; var curP = ""; var cellText = ""
        let p = MiniXMLParser(data: xmlData)
        p.onStartElement = { n, a in
            switch localName(n) {
            case "table": inTable = true; curName = a["table:name"] ?? "Sheet \(sheets.count + 1)"; sheetRows = []; maxCols = 0
            case "table-row": if inTable { curRow = [] }
            case "table-cell": if inTable { inCell = true; cellText = "" }
            case "p": if inCell { inP = true; curP = "" }
            default: break
            }
        }
        p.onCharacters = { s in if inP { curP += s } }
        p.onEndElement = { n in
            switch localName(n) {
            case "p": if inP { if !cellText.isEmpty { cellText += "\n" }; cellText += curP.trimWS(); inP = false }
            case "table-cell": if inCell { if curRow.count < 80 { curRow.append(cellText) }; inCell = false }
            case "table-row":
                if inTable && curRow.contains(where: { !$0.isEmpty }) && sheetRows.count < 1000 {
                    maxCols = max(maxCols, curRow.count); sheetRows.append(curRow)
                }
            case "table":
                if inTable {
                    sheets.append(XlsxSheet(id: "\(sheets.count)-\(curName)", name: curName, rows: sheetRows, columnCount: maxCols))
                    inTable = false
                }
            default: break
            }
        }
        p.parse()
        return sheets.isEmpty ? nil : XlsxWorkbook(sheets: sheets)
    }

    public static func parseODP(url: URL) -> PptxPresentation? {
        guard let xmlData = ArchiveInspector.extractZIPFile(named: "content.xml", from: url) else { return nil }
        var slides: [PptxSlide] = []
        var inPage = false; var pageParas: [String] = []; var inP = false; var curP = ""
        let p = MiniXMLParser(data: xmlData)
        p.onStartElement = { n, _ in
            let l = localName(n)
            if l == "page" { inPage = true; pageParas = [] } else if (l == "p" || l == "h") && inPage { inP = true; curP = "" }
        }
        p.onCharacters = { s in if inP { curP += s } }
        p.onEndElement = { n in
            let l = localName(n)
            if (l == "p" || l == "h") && inP {
                let t = curP.trimWS()
                if !t.isEmpty { pageParas.append(t) }
                inP = false
            } else if l == "page" && inPage {
                let idx = slides.count + 1
                slides.append(PptxSlide(id: idx, index: idx, title: pageParas.first ?? "Slide \(idx)", bullets: pageParas.count > 1 ? Array(pageParas.dropFirst()) : [], notes: ""))
                inPage = false
            }
        }
        p.parse()
        return slides.isEmpty ? nil : PptxPresentation(slides: slides)
    }

    private static func numericOrder(_ path: String) -> Int {
        Int(String(path.filter { $0.isASCII && $0.isNumber })) ?? 0
    }

    private static func parseCellRef(_ ref: String) -> (row: Int, col: Int)? {
        var col = 0; var rowDigits = ""
        for ch in ref.uppercased() {
            if ch >= "A" && ch <= "Z" { col = col * 26 + Int(ch.asciiValue! - 64) }
            else if ch >= "0" && ch <= "9" { rowDigits.append(ch) }
        }
        guard col > 0, let row = Int(rowDigits), row > 0 else { return nil }
        return (row - 1, col - 1)
    }
}

private func localName(_ qName: String) -> String {
    if let colon = qName.lastIndex(of: ":") { return String(qName[qName.index(after: colon)...]) }
    return qName
}
