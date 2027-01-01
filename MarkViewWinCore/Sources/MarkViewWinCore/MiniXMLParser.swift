import FoundationEssentials

/// Zero-dependency pure-Swift SAX XML parser replacing FoundationXML.XMLParser (eliminates libxml2 + Foundation + 36 MB ICU).
internal final class MiniXMLParser {
    var onStartElement: ((_ name: String, _ attributes: [String: String]) -> Void)?
    var onCharacters: ((_ text: String) -> Void)?
    var onEndElement: ((_ name: String) -> Void)?

    private let text: String

    init(data: Data) {
        if data.starts(with: [0xEF, 0xBB, 0xBF]) {
            self.text = String(decoding: data.dropFirst(3), as: UTF8.self)
        } else if data.starts(with: [0xFF, 0xFE]) {
            self.text = decodeUTF16(Data(data.dropFirst(2)), bigEndian: false)
        } else if data.starts(with: [0xFE, 0xFF]) {
            self.text = decodeUTF16(Data(data.dropFirst(2)), bigEndian: true)
        } else {
            self.text = String(decoding: data, as: UTF8.self)
        }
    }

    func parse() {
        let chars = Array(text)
        let n = chars.count
        var i = 0

        func startsWith(_ s: String, at pos: Int) -> Bool {
            let t = Array(s)
            guard pos + t.count <= n else { return false }
            for k in 0..<t.count where chars[pos + k] != t[k] { return false }
            return true
        }

        func find(_ s: String, from pos: Int) -> Int? {
            let t = Array(s)
            let m = t.count
            guard m > 0, pos + m <= n else { return nil }
            var p = pos
            while p + m <= n {
                var ok = true
                for k in 0..<m where chars[p + k] != t[k] { ok = false; break }
                if ok { return p }
                p += 1
            }
            return nil
        }

        while i < n {
            if chars[i] != "<" {
                let start = i
                while i < n && chars[i] != "<" { i += 1 }
                let raw = String(chars[start..<i])
                if !raw.isEmpty {
                    onCharacters?(MiniXMLParser.decodeEntities(raw))
                }
                continue
            }

            // Comment <!-- ... -->
            if startsWith("<!--", at: i) {
                if let end = find("-->", from: i + 4) { i = end + 3 } else { break }
                continue
            }

            // CDATA <![CDATA[ ... ]]>
            if startsWith("<![CDATA[", at: i) {
                if let end = find("]]>", from: i + 9) {
                    let body = String(chars[(i + 9)..<end])
                    if !body.isEmpty { onCharacters?(body) }
                    i = end + 3
                } else {
                    break
                }
                continue
            }

            // Processing instruction <? ... ?>
            if startsWith("<?", at: i) {
                if let end = find("?>", from: i + 2) { i = end + 2 } else { break }
                continue
            }

            // DOCTYPE / declaration <! ... >
            if startsWith("<!", at: i) {
                i += 2
                var depth = 1
                while i < n && depth > 0 {
                    if chars[i] == "<" { depth += 1 }
                    else if chars[i] == ">" { depth -= 1 }
                    i += 1
                }
                continue
            }

            // Closing tag </name>
            if startsWith("</", at: i) {
                i += 2
                while i < n && chars[i].isWhitespace { i += 1 }
                let nameStart = i
                while i < n && !chars[i].isWhitespace && chars[i] != ">" { i += 1 }
                let name = String(chars[nameStart..<i])
                while i < n && chars[i] != ">" { i += 1 }
                if i < n { i += 1 }
                if !name.isEmpty { onEndElement?(name) }
                continue
            }

            // Opening tag <name attr="val" ... [/]>
            i += 1 // skip '<'
            while i < n && chars[i].isWhitespace { i += 1 }
            let nameStart = i
            while i < n && !chars[i].isWhitespace && chars[i] != ">" && chars[i] != "/" { i += 1 }
            let tagName = String(chars[nameStart..<i])
            if tagName.isEmpty {
                while i < n && chars[i] != ">" { i += 1 }
                if i < n { i += 1 }
                continue
            }

            var attrs: [String: String] = [:]
            var selfClosing = false

            while i < n {
                while i < n && chars[i].isWhitespace { i += 1 }
                if i >= n { break }
                if chars[i] == ">" { i += 1; break }
                if chars[i] == "/" {
                    selfClosing = true
                    i += 1
                    if i < n && chars[i] == ">" { i += 1 }
                    break
                }

                // Attribute name
                let aStart = i
                while i < n && !chars[i].isWhitespace && chars[i] != "=" && chars[i] != ">" && chars[i] != "/" { i += 1 }
                let attrName = String(chars[aStart..<i])
                while i < n && chars[i].isWhitespace { i += 1 }

                var attrVal = ""
                if i < n && chars[i] == "=" {
                    i += 1
                    while i < n && chars[i].isWhitespace { i += 1 }
                    if i < n && (chars[i] == "\"" || chars[i] == "'") {
                        let quote = chars[i]
                        i += 1
                        let vStart = i
                        while i < n && chars[i] != quote { i += 1 }
                        attrVal = MiniXMLParser.decodeEntities(String(chars[vStart..<i]))
                        if i < n { i += 1 }
                    } else {
                        let vStart = i
                        while i < n && !chars[i].isWhitespace && chars[i] != ">" && chars[i] != "/" { i += 1 }
                        attrVal = MiniXMLParser.decodeEntities(String(chars[vStart..<i]))
                    }
                }
                if !attrName.isEmpty {
                    attrs[attrName] = attrVal
                }
            }

            onStartElement?(tagName, attrs)
            if selfClosing {
                onEndElement?(tagName)
            }
        }
    }

    static func decodeEntities(_ input: String) -> String {
        guard input.contains("&") else { return input }
        let chars = Array(input)
        let n = chars.count
        var out = ""
        out.reserveCapacity(n)
        var i = 0
        while i < n {
            if chars[i] == "&" {
                var semi = i + 1
                while semi < n && semi - i <= 12 && chars[semi] != ";" && chars[semi] != "&" {
                    semi += 1
                }
                if semi < n && chars[semi] == ";" {
                    let entity = String(chars[(i + 1)..<semi])
                    if let decoded = resolveEntity(entity) {
                        out.append(decoded)
                        i = semi + 1
                        continue
                    }
                }
            }
            out.append(chars[i])
            i += 1
        }
        return out
    }

    private static func resolveEntity(_ entity: String) -> String? {
        switch entity {
        case "amp": return "&"
        case "lt": return "<"
        case "gt": return ">"
        case "quot": return "\""
        case "apos": return "'"
        case "nbsp": return " "
        case "mdash": return "—"
        case "ndash": return "–"
        case "hellip": return "…"
        case "ldquo": return "“"
        case "rdquo": return "”"
        case "lsquo": return "‘"
        case "rsquo": return "’"
        default:
            if entity.hasPrefix("#x") || entity.hasPrefix("#X") {
                if let code = UInt32(entity.dropFirst(2), radix: 16), let scalar = UnicodeScalar(code) {
                    return String(scalar)
                }
            } else if entity.hasPrefix("#") {
                if let code = UInt32(entity.dropFirst(1), radix: 10), let scalar = UnicodeScalar(code) {
                    return String(scalar)
                }
            }
            return nil
        }
    }
}
