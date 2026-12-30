import Foundation
#if canImport(FoundationXML)
import FoundationXML
#endif

public struct SVGNodeSummary: Identifiable, Sendable, Equatable, Codable {
    public let id: String
    public let tagName: String
    public let elementID: String?
    public let depth: Int
    public let summary: String
}

public struct SVGDocumentInfo: Sendable, Equatable, Codable {
    public let width: String?
    public let height: String?
    public let viewBox: String?
    public let aspectRatio: Double?
    public let elementCount: Int
    public let pathCount: Int
    public let groupCount: Int
    public let hasScripts: Bool
    public let hasExternalRefs: Bool
    public let outlineNodes: [SVGNodeSummary]
    public let parseError: String?
}

/// Pure-native XMLParser-based SVG metadata, security & DOM outline extractor.
public final class SVGDocumentParser: NSObject, XMLParserDelegate {
    private var width: String?
    private var height: String?
    private var viewBox: String?
    private var elementCount = 0
    private var pathCount = 0
    private var groupCount = 0
    private var hasScripts = false
    private var hasExternalRefs = false
    private var outlineNodes: [SVGNodeSummary] = []
    private var currentDepth = 0
    private var parseError: String?
    private let maxOutlineNodes = 250

    public static func parse(data: Data) -> SVGDocumentInfo {
        guard !data.isEmpty else {
            return SVGDocumentInfo(
                width: nil, height: nil, viewBox: nil, aspectRatio: nil,
                elementCount: 0, pathCount: 0, groupCount: 0,
                hasScripts: false, hasExternalRefs: false, outlineNodes: [],
                parseError: L10n.s("SVG 文件为空", "SVG file is empty")
            )
        }
        let delegate = SVGDocumentParser()
        let parser = XMLParser(data: data)
        parser.delegate = delegate
        parser.shouldResolveExternalEntities = false
        _ = parser.parse()

        return SVGDocumentInfo(
            width: delegate.width,
            height: delegate.height,
            viewBox: delegate.viewBox,
            aspectRatio: Self.computeAspectRatio(width: delegate.width, height: delegate.height, viewBox: delegate.viewBox),
            elementCount: delegate.elementCount,
            pathCount: delegate.pathCount,
            groupCount: delegate.groupCount,
            hasScripts: delegate.hasScripts,
            hasExternalRefs: delegate.hasExternalRefs,
            outlineNodes: delegate.outlineNodes,
            parseError: delegate.parseError
        )
    }

    public func parser(_ parser: XMLParser, didStartElement elementName: String, namespaceURI: String?, qualifiedName qName: String?, attributes attributeDict: [String: String] = [:]) {
        let lower = elementName.lowercased()
        elementCount += 1

        if lower == "svg" && currentDepth == 0 {
            width = attributeDict["width"]
            height = attributeDict["height"]
            viewBox = attributeDict["viewBox"] ?? attributeDict["viewbox"]
        }
        if lower == "path" || lower == "polygon" || lower == "polyline" { pathCount += 1 }
        if lower == "g" || lower == "layer" { groupCount += 1 }
        if lower == "script" { hasScripts = true }
        for (key, value) in attributeDict {
            let k = key.lowercased()
            if k.hasPrefix("on") { hasScripts = true }
            if (k == "href" || k == "xlink:href") && (value.lowercased().hasPrefix("http://") || value.lowercased().hasPrefix("https://")) {
                hasExternalRefs = true
            }
        }

        if outlineNodes.count < maxOutlineNodes {
            let elemID = attributeDict["id"]
            var descParts: [String] = []
            if let id = elemID, !id.isEmpty { descParts.append("#\(id)") }
            if let cls = attributeDict["class"], !cls.isEmpty { descParts.append(".\(cls)") }
            if let fill = attributeDict["fill"], !fill.isEmpty, fill != "none" { descParts.append("fill:\(fill)") }
            if let stroke = attributeDict["stroke"], !stroke.isEmpty, stroke != "none" { descParts.append("stroke:\(stroke)") }

            let shouldInclude = currentDepth <= 3 || elemID != nil || ["svg", "g", "defs", "symbol", "text", "image", "lineargradient", "radialgradient"].contains(lower)
            if shouldInclude {
                outlineNodes.append(SVGNodeSummary(
                    id: "\(elementCount)-\(lower)",
                    tagName: elementName,
                    elementID: elemID,
                    depth: currentDepth,
                    summary: descParts.joined(separator: " ")
                ))
            }
        }
        currentDepth += 1
    }

    public func parser(_ parser: XMLParser, didEndElement elementName: String, namespaceURI: String?, qualifiedName qName: String?) {
        currentDepth = max(0, currentDepth - 1)
    }

    public func parser(_ parser: XMLParser, parseErrorOccurred parseError: Error) {
        if self.parseError == nil {
            self.parseError = parseError.localizedDescription
        }
    }

    private static func computeAspectRatio(width: String?, height: String?, viewBox: String?) -> Double? {
        if let vb = viewBox {
            let nums = vb.replacingOccurrences(of: ",", with: " ")
                .split(whereSeparator: { $0.isWhitespace })
                .compactMap { Double($0) }
            if nums.count == 4, nums[2] > 0, nums[3] > 0 { return nums[2] / nums[3] }
        }
        if let wStr = width, let hStr = height,
           let w = parseNumericLength(wStr), let h = parseNumericLength(hStr),
           w > 0, h > 0 {
            return w / h
        }
        return nil
    }

    private static func parseNumericLength(_ raw: String) -> Double? {
        let cleaned = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "px", with: "")
            .replacingOccurrences(of: "pt", with: "")
            .replacingOccurrences(of: "mm", with: "")
            .replacingOccurrences(of: "cm", with: "")
        return Double(cleaned)
    }
}
