import FoundationEssentials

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

/// Pure-Swift zero-libxml2 SVG metadata, security & DOM outline extractor.
public enum SVGDocumentParser {
    public static func parse(data: Data) -> SVGDocumentInfo {
        guard !data.isEmpty else {
            return SVGDocumentInfo(
                width: nil, height: nil, viewBox: nil, aspectRatio: nil,
                elementCount: 0, pathCount: 0, groupCount: 0,
                hasScripts: false, hasExternalRefs: false, outlineNodes: [],
                parseError: L10n.s("SVG 文件为空", "SVG file is empty")
            )
        }

        var width: String?
        var height: String?
        var viewBox: String?
        var elementCount = 0
        var pathCount = 0
        var groupCount = 0
        var hasScripts = false
        var hasExternalRefs = false
        var outlineNodes: [SVGNodeSummary] = []
        var currentDepth = 0
        let maxOutlineNodes = 250

        let parser = MiniXMLParser(data: data)
        parser.onStartElement = { elementName, attributeDict in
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
        parser.onEndElement = { _ in
            currentDepth = max(0, currentDepth - 1)
        }
        parser.parse()

        return SVGDocumentInfo(
            width: width,
            height: height,
            viewBox: viewBox,
            aspectRatio: computeAspectRatio(width: width, height: height, viewBox: viewBox),
            elementCount: elementCount,
            pathCount: pathCount,
            groupCount: groupCount,
            hasScripts: hasScripts,
            hasExternalRefs: hasExternalRefs,
            outlineNodes: outlineNodes,
            parseError: nil
        )
    }

    private static func computeAspectRatio(width: String?, height: String?, viewBox: String?) -> Double? {
        if let vb = viewBox {
            let nums = vb.replaceAll(",", with: " ")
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
        let cleaned = raw.trimWS()
            .replaceAll("px", with: "")
            .replaceAll("pt", with: "")
            .replaceAll("mm", with: "")
            .replaceAll("cm", with: "")
        return Double(cleaned)
    }
}
