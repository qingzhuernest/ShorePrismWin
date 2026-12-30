import Foundation
#if canImport(FoundationXML)
import FoundationXML
#endif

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

/// Pure-Swift native EPUB 2/3 parser (container.xml -> content.opf -> spine -> XHTML chapters).
public enum EPUBInspector {
    public static func parse(url: URL) -> EPUBBook? {
        guard let containerData = ArchiveInspector.extractZIPFile(named: "META-INF/container.xml", from: url) else {
            return nil
        }
        let containerDel = ContainerXMLDelegate()
        let cp = XMLParser(data: containerData)
        cp.delegate = containerDel
        _ = cp.parse()

        guard let opfPath = containerDel.rootfilePath,
              let opfData = ArchiveInspector.extractZIPFile(named: opfPath, from: url) else {
            return nil
        }

        let opfDel = OPFXMLDelegate()
        let op = XMLParser(data: opfData)
        op.delegate = opfDel
        _ = op.parse()

        let baseDir: String
        if let slash = opfPath.lastIndex(of: "/") {
            baseDir = String(opfPath[...slash])
        } else {
            baseDir = ""
        }

        var chapters: [EPUBChapter] = []
        for (idx, idref) in opfDel.spineIdrefs.enumerated() {
            guard let rawHref = opfDel.manifest[idref] else { continue }
            let decodedHref = rawHref.removingPercentEncoding ?? rawHref
            let fullPath = baseDir + decodedHref
            guard let htmlData = ArchiveInspector.extractZIPFile(named: fullPath, from: url),
                  let html = String(data: htmlData, encoding: .utf8) ?? String(data: htmlData, encoding: .isoLatin1) else {
                continue
            }
            let extracted = extractReadableChapter(html: html, fallbackTitle: L10n.s("第 \(idx + 1) 章", "Chapter \(idx + 1)"))
            if !extracted.body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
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
            title: opfDel.title.isEmpty ? url.deletingPathExtension().lastPathComponent : opfDel.title,
            author: opfDel.author,
            language: opfDel.language,
            chapters: chapters
        )
    }

    public static func extractReadableChapter(html: String, fallbackTitle: String) -> (title: String, body: String) {
        var title = fallbackTitle
        if let hMatch = firstRegexCapture(html, pattern: #"<h[1-3][^>]*>(.*?)</h[1-3]>"#) {
            let cleaned = stripHTMLTags(hMatch).trimmingCharacters(in: .whitespacesAndNewlines)
            if !cleaned.isEmpty { title = cleaned }
        } else if let tMatch = firstRegexCapture(html, pattern: #"<title[^>]*>(.*?)</title>"#) {
            let cleaned = stripHTMLTags(tMatch).trimmingCharacters(in: .whitespacesAndNewlines)
            if !cleaned.isEmpty { title = cleaned }
        }

        var s = html
        s = replaceRegex(s, pattern: #"(?is)<(head|script|style)[^>]*>.*?</\1>"#, with: "")
        s = replaceRegex(s, pattern: #"(?i)</(p|div|h[1-6]|li|blockquote|tr|section|article)>"#, with: "\n\n")
        s = replaceRegex(s, pattern: #"(?i)<br\s*/?>"#, with: "\n")
        s = stripHTMLTags(s)
        s = decodeHTMLEntities(s)
        let lines = s.components(separatedBy: .newlines).map { $0.trimmingCharacters(in: .whitespaces) }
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
        replaceRegex(input, pattern: #"<[^>]+>"#, with: "")
    }

    public static func decodeHTMLEntities(_ input: String) -> String {
        var s = input
        let map: [(String, String)] = [
            ("&nbsp;", " "), ("&amp;", "&"), ("&lt;", "<"), ("&gt;", ">"),
            ("&quot;", "\""), ("&#39;", "'"), ("&apos;", "'"),
            ("&mdash;", "—"), ("&ndash;", "–"), ("&hellip;", "…"),
            ("&ldquo;", "“"), ("&rdquo;", "”"), ("&lsquo;", "‘"), ("&rsquo;", "’")
        ]
        for (k, v) in map {
            s = s.replacingOccurrences(of: k, with: v)
        }
        if let rx = try? NSRegularExpression(pattern: #"&#(\d+);"#) {
            let ns = s as NSString
            let matches = rx.matches(in: s, range: NSRange(location: 0, length: ns.length)).reversed()
            for m in matches {
                if let code = UInt32(ns.substring(with: m.range(at: 1))),
                   let scalar = UnicodeScalar(code) {
                    s = (s as NSString).replacingCharacters(in: m.range, with: String(scalar))
                }
            }
        }
        return s
    }

    private static func firstRegexCapture(_ input: String, pattern: String) -> String? {
        guard let rx = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive, .dotMatchesLineSeparators]) else {
            return nil
        }
        let ns = input as NSString
        guard let m = rx.firstMatch(in: input, range: NSRange(location: 0, length: ns.length)),
              m.numberOfRanges > 1 else { return nil }
        return ns.substring(with: m.range(at: 1))
    }

    private static func replaceRegex(_ input: String, pattern: String, with replacement: String) -> String {
        guard let rx = try? NSRegularExpression(pattern: pattern, options: []) else { return input }
        return rx.stringByReplacingMatches(in: input, range: NSRange(location: 0, length: (input as NSString).length), withTemplate: replacement)
    }
}

private final class ContainerXMLDelegate: NSObject, XMLParserDelegate {
    var rootfilePath: String?
    func parser(_ parser: XMLParser, didStartElement elementName: String, namespaceURI: String?, qualifiedName qName: String?, attributes attributeDict: [String: String] = [:]) {
        if elementName.lowercased().hasSuffix("rootfile"), let fullPath = attributeDict["full-path"] {
            rootfilePath = fullPath
        }
    }
}

private final class OPFXMLDelegate: NSObject, XMLParserDelegate {
    var title: String = ""
    var author: String = ""
    var language: String = ""
    var manifest: [String: String] = [:]
    var spineIdrefs: [String] = []
    private var currentText: String = ""

    func parser(_ parser: XMLParser, didStartElement elementName: String, namespaceURI: String?, qualifiedName qName: String?, attributes attributeDict: [String: String] = [:]) {
        let local = elementName.split(separator: ":").last.map(String.init)?.lowercased() ?? elementName.lowercased()
        currentText = ""
        if local == "item", let id = attributeDict["id"], let href = attributeDict["href"] {
            manifest[id] = href
        } else if local == "itemref", let idref = attributeDict["idref"] {
            spineIdrefs.append(idref)
        }
    }

    func parser(_ parser: XMLParser, foundCharacters string: String) {
        currentText += string
    }

    func parser(_ parser: XMLParser, didEndElement elementName: String, namespaceURI: String?, qualifiedName qName: String?) {
        let local = elementName.split(separator: ":").last.map(String.init)?.lowercased() ?? elementName.lowercased()
        let trimmed = currentText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        switch local {
        case "title": if title.isEmpty { title = trimmed }
        case "creator": if author.isEmpty { author = trimmed }
        case "language": if language.isEmpty { language = trimmed }
        default: break
        }
    }
}
