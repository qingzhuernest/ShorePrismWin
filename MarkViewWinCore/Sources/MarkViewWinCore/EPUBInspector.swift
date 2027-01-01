import FoundationEssentials

public struct EPUBChapter: Identifiable, Sendable, Hashable, Codable {
    public let id: String
    public let index: Int
    public let title: String
    public let href: String
    public let plainText: String
}

public struct EPUBBook: Sendable, Codable {
    public let title: String
    public let author: String
    public let language: String
    public let chapters: [EPUBChapter]
}

/// Pure-Swift native EPUB 2/3 parser (container.xml -> content.opf -> spine -> XHTML chapters, zero libxml2 / zero ICU).
public enum EPUBInspector {
    public static func parse(url: URL) -> EPUBBook? {
        guard let containerData = ArchiveInspector.extractZIPFile(named: "META-INF/container.xml", from: url) else {
            return nil
        }

        var rootfilePath: String?
        let cp = MiniXMLParser(data: containerData)
        cp.onStartElement = { name, attrs in
            if name.lowercased().hasSuffix("rootfile"), let fullPath = attrs["full-path"] {
                rootfilePath = fullPath
            }
        }
        cp.parse()

        guard let opfPath = rootfilePath,
              let opfData = ArchiveInspector.extractZIPFile(named: opfPath, from: url) else {
            return nil
        }

        var bookTitle = ""
        var bookAuthor = ""
        var bookLang = ""
        var manifest: [String: String] = [:]
        var spineIdrefs: [String] = []
        var currentText = ""

        let op = MiniXMLParser(data: opfData)
        op.onStartElement = { name, attrs in
            let local = name.split(separator: ":").last.map(String.init)?.lowercased() ?? name.lowercased()
            currentText = ""
            if local == "item", let id = attrs["id"], let href = attrs["href"] {
                manifest[id] = href
            } else if local == "itemref", let idref = attrs["idref"] {
                spineIdrefs.append(idref)
            }
        }
        op.onCharacters = { s in currentText += s }
        op.onEndElement = { name in
            let local = name.split(separator: ":").last.map(String.init)?.lowercased() ?? name.lowercased()
            let trimmed = currentText.trimWS()
            guard !trimmed.isEmpty else { return }
            switch local {
            case "title": if bookTitle.isEmpty { bookTitle = trimmed }
            case "creator": if bookAuthor.isEmpty { bookAuthor = trimmed }
            case "language": if bookLang.isEmpty { bookLang = trimmed }
            default: break
            }
        }
        op.parse()

        let baseDir: String
        if let slash = opfPath.lastIndex(of: "/") {
            baseDir = String(opfPath[...slash])
        } else {
            baseDir = ""
        }

        var chapters: [EPUBChapter] = []
        for (idx, idref) in spineIdrefs.enumerated() {
            guard let rawHref = manifest[idref] else { continue }
            let decodedHref = rawHref.percentDecode()
            let fullPath = baseDir + decodedHref
            guard let htmlData = ArchiveInspector.extractZIPFile(named: fullPath, from: url) else {
                continue
            }
            let html = decodeUTF8OrLatin1(htmlData)
            let extracted = extractReadableChapter(html: html, fallbackTitle: L10n.s("第 \(idx + 1) 章", "Chapter \(idx + 1)"))
            if !extracted.body.trimWS().isEmpty {
                chapters.append(EPUBChapter(
                    id: "\(idx)-\(idref)",
                    index: idx + 1,
                    title: extracted.title,
                    href: fullPath,
                    plainText: extracted.body
                ))
            }
        }

        guard !chapters.isEmpty else { return nil }
        return EPUBBook(
            title: bookTitle.isEmpty ? url.deletingPathExtension().lastPathComponent : bookTitle,
            author: bookAuthor,
            language: bookLang,
            chapters: chapters
        )
    }

    public static func extractReadableChapter(html: String, fallbackTitle: String) -> (title: String, body: String) {
        var title = fallbackTitle
        for tag in ["h1", "h2", "h3", "title"] {
            if let inner = extractFirstTagContent(html, tag: tag) {
                let cleaned = MiniXMLParser.decodeEntities(stripHTMLTags(inner)).trimWS()
                if !cleaned.isEmpty { title = cleaned; break }
            }
        }

        var out = ""
        let chars = Array(html)
        let n = chars.count
        var i = 0
        var skipUntilTag: String? = nil

        while i < n {
            if chars[i] == "<" {
                var j = i + 1
                while j < n && chars[j] != ">" { j += 1 }
                let rawTag = String(chars[(i + 1)..<min(j, n)]).trimWS()
                let isClose = rawTag.hasPrefix("/")
                let tagBody = isClose ? String(rawTag.dropFirst()).trimWS() : rawTag
                let tagName = tagBody.split(whereSeparator: { $0.isWhitespace || $0 == "/" }).first.map { String($0).lowercased() } ?? ""

                if let skip = skipUntilTag {
                    if isClose && tagName == skip { skipUntilTag = nil }
                } else {
                    if !isClose && (tagName == "head" || tagName == "script" || tagName == "style") {
                        skipUntilTag = tagName
                    } else if tagName == "br" {
                        out.append("\n")
                    } else if isClose && ["p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "li", "blockquote", "tr", "section", "article"].contains(tagName) {
                        out.append("\n\n")
                    }
                }
                i = min(j + 1, n)
                continue
            }
            if skipUntilTag == nil {
                out.append(chars[i])
            }
            i += 1
        }

        let decoded = MiniXMLParser.decodeEntities(out)
        let lines = decoded.splitLines().map { $0.trimWS() }
        var outLines: [String] = []
        var blankRun = 0
        for line in lines {
            if line.isEmpty {
                blankRun += 1
                if blankRun <= 1 && !outLines.isEmpty { outLines.append("") }
            } else {
                blankRun = 0
                outLines.append(line)
            }
        }
        return (title, outLines.joined(separator: "\n"))
    }

    public static func stripHTMLTags(_ input: String) -> String {
        var out = ""
        var inTag = false
        for ch in input {
            if ch == "<" { inTag = true }
            else if ch == ">" { inTag = false }
            else if !inTag { out.append(ch) }
        }
        return out
    }

    private static func extractFirstTagContent(_ html: String, tag: String) -> String? {
        let lower = html.lowercased()
        let openNeedle = "<\(tag)"
        let closeNeedle = "</\(tag)>"
        guard let openRange = lower.firstRange(of: openNeedle),
              let gtIdx = lower[openRange.upperBound...].firstIndex(of: ">") else { return nil }
        let afterGt = lower.index(after: gtIdx)
        guard let closeRange = lower[afterGt...].firstRange(of: closeNeedle) else { return nil }
        let startDist = lower.distance(from: lower.startIndex, to: afterGt)
        let endDist = lower.distance(from: lower.startIndex, to: closeRange.lowerBound)
        let sIdx = html.index(html.startIndex, offsetBy: min(startDist, html.count))
        let eIdx = html.index(html.startIndex, offsetBy: min(endDist, html.count))
        guard sIdx <= eIdx else { return nil }
        return String(html[sIdx..<eIdx])
    }
}
