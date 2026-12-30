import Foundation

public struct EmailHeaderField: Sendable, Codable {
    public let key: String
    public let value: String
}

public struct EmailAttachmentSummary: Identifiable, Sendable, Codable {
    public let id: String
    public let filename: String
    public let mimeType: String
    public let sizeBytes: Int
}

public struct ParsedEmail: Sendable, Codable {
    public let subject: String
    public let from: String
    public let to: String
    public let cc: String
    public let date: String
    public let plainBody: String
    public let htmlBody: String?
    public let attachments: [EmailAttachmentSummary]
    public let rawHeaders: [EmailHeaderField]
}

/// Pure-Swift RFC-2822 / MIME `.eml` parser with RFC-2047 header decoding and Base64/Quoted-Printable decoding.
public enum EmailInspector {
    public static func parse(url: URL) -> ParsedEmail? {
        guard let data = try? Data(contentsOf: url),
              let raw = String(data: data, encoding: .utf8) ?? String(data: data, encoding: .isoLatin1) else {
            return nil
        }
        return parse(raw: raw)
    }

    public static func parse(raw: String) -> ParsedEmail {
        let normalized = raw.replacingOccurrences(of: "\r\n", with: "\n")
        let (headerBlock, bodyBlock) = splitHeaderAndBody(normalized)
        let headers = parseHeaders(headerBlock)

        func header(_ name: String) -> String {
            headers.first(where: { $0.key.caseInsensitiveCompare(name) == .orderedSame })?.value ?? ""
        }

        let subject = decodeRFC2047(header("Subject"))
        let from = decodeRFC2047(header("From"))
        let to = decodeRFC2047(header("To"))
        let cc = decodeRFC2047(header("Cc"))
        let date = header("Date")

        var plainParts: [String] = []
        var htmlParts: [String] = []
        var attachments: [EmailAttachmentSummary] = []

        parseMIMEEntity(
            headers: headers,
            body: bodyBlock,
            plainParts: &plainParts,
            htmlParts: &htmlParts,
            attachments: &attachments
        )

        let htmlCombined = htmlParts.isEmpty ? nil : htmlParts.joined(separator: "\n")
        var plainCombined = plainParts.joined(separator: "\n\n")
        if plainCombined.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, let html = htmlCombined {
            plainCombined = EPUBInspector.extractReadableChapter(html: html, fallbackTitle: "").body
        }

        return ParsedEmail(
            subject: subject.isEmpty ? L10n.s("(无主题)", "(No Subject)") : subject,
            from: from,
            to: to,
            cc: cc,
            date: date,
            plainBody: plainCombined,
            htmlBody: htmlCombined,
            attachments: attachments,
            rawHeaders: headers.map { EmailHeaderField(key: $0.key, value: $0.value) }
        )
    }

    private static func parseMIMEEntity(
        headers: [(key: String, value: String)],
        body: String,
        plainParts: inout [String],
        htmlParts: inout [String],
        attachments: inout [EmailAttachmentSummary]
    ) {
        let contentType = headers.first(where: { $0.key.caseInsensitiveCompare("Content-Type") == .orderedSame })?.value ?? "text/plain"
        let encoding = headers.first(where: { $0.key.caseInsensitiveCompare("Content-Transfer-Encoding") == .orderedSame })?.value.lowercased() ?? ""
        let disposition = headers.first(where: { $0.key.caseInsensitiveCompare("Content-Disposition") == .orderedSame })?.value ?? ""

        let lowerCT = contentType.lowercased()
        if lowerCT.contains("multipart/"), let boundary = extractParam(from: contentType, name: "boundary") {
            let delimiter = "--" + boundary
            let segments = body.components(separatedBy: delimiter)
            for seg in segments.dropFirst() {
                let trimmed = seg.trimmingCharacters(in: .whitespacesAndNewlines)
                if trimmed.isEmpty || trimmed.hasPrefix("--") { continue }
                let cleanedSeg = seg.hasPrefix("\n") ? String(seg.dropFirst()) : seg
                let (subH, subB) = splitHeaderAndBody(cleanedSeg)
                parseMIMEEntity(
                    headers: parseHeaders(subH),
                    body: subB,
                    plainParts: &plainParts,
                    htmlParts: &htmlParts,
                    attachments: &attachments
                )
            }
            return
        }

        let decodedData = decodeTransferBody(body, encoding: encoding)
        let isAttachment = disposition.lowercased().contains("attachment")
            || extractParam(from: disposition, name: "filename") != nil
            || (!lowerCT.contains("text/plain") && !lowerCT.contains("text/html") && extractParam(from: contentType, name: "name") != nil)

        if isAttachment {
            let rawName = extractParam(from: disposition, name: "filename")
                ?? extractParam(from: contentType, name: "name")
                ?? "attachment_\(attachments.count + 1).bin"
            let mime = contentType.split(separator: ";").first.map { String($0).trimmingCharacters(in: .whitespaces) } ?? "application/octet-stream"
            attachments.append(EmailAttachmentSummary(
                id: "\(attachments.count)-\(rawName)",
                filename: decodeRFC2047(rawName),
                mimeType: mime,
                sizeBytes: decodedData.count
            ))
            return
        }

        let text = String(data: decodedData, encoding: .utf8) ?? String(data: decodedData, encoding: .isoLatin1) ?? body
        if lowerCT.contains("text/html") {
            htmlParts.append(text)
        } else {
            plainParts.append(text)
        }
    }

    private static func splitHeaderAndBody(_ text: String) -> (String, String) {
        if let range = text.range(of: "\n\n") {
            return (String(text[..<range.lowerBound]), String(text[range.upperBound...]))
        }
        return (text, "")
    }

    private static func parseHeaders(_ block: String) -> [(key: String, value: String)] {
        var result: [(String, String)] = []
        for line in block.components(separatedBy: "\n") {
            if (line.hasPrefix(" ") || line.hasPrefix("\t")), !result.isEmpty {
                result[result.count - 1].1 += " " + line.trimmingCharacters(in: .whitespaces)
            } else if let colon = line.firstIndex(of: ":") {
                let key = String(line[..<colon]).trimmingCharacters(in: .whitespaces)
                let val = String(line[line.index(after: colon)...]).trimmingCharacters(in: .whitespaces)
                result.append((key, val))
            }
        }
        return result
    }

    private static func extractParam(from headerValue: String, name: String) -> String? {
        let pattern = #"(?i)\b"# + NSRegularExpression.escapedPattern(for: name) + #"\s*=\s*(?:"([^"]*)"|([^;\s]+))"#
        guard let rx = try? NSRegularExpression(pattern: pattern) else { return nil }
        let ns = headerValue as NSString
        guard let m = rx.firstMatch(in: headerValue, range: NSRange(location: 0, length: ns.length)) else { return nil }
        if m.range(at: 1).location != NSNotFound { return ns.substring(with: m.range(at: 1)) }
        if m.range(at: 2).location != NSNotFound { return ns.substring(with: m.range(at: 2)) }
        return nil
    }

    private static func decodeTransferBody(_ body: String, encoding: String) -> Data {
        if encoding.contains("base64") {
            let cleaned = body.components(separatedBy: .whitespacesAndNewlines).joined()
            return Data(base64Encoded: cleaned) ?? Data(body.utf8)
        }
        if encoding.contains("quoted-printable") {
            return decodeQuotedPrintable(body)
        }
        return Data(body.utf8)
    }

    private static func decodeQuotedPrintable(_ input: String) -> Data {
        let softUnwrapped = input.replacingOccurrences(of: "=\n", with: "")
        var bytes: [UInt8] = []
        let chars = Array(softUnwrapped.utf8)
        var i = 0
        while i < chars.count {
            if chars[i] == 0x3D, i + 2 < chars.count,
               let hi = hexVal(chars[i + 1]), let lo = hexVal(chars[i + 2]) {
                bytes.append((hi << 4) | lo)
                i += 3
            } else {
                bytes.append(chars[i])
                i += 1
            }
        }
        return Data(bytes)
    }

    private static func hexVal(_ b: UInt8) -> UInt8? {
        if b >= 0x30 && b <= 0x39 { return b - 0x30 }
        if b >= 0x41 && b <= 0x46 { return b - 0x41 + 10 }
        if b >= 0x61 && b <= 0x66 { return b - 0x61 + 10 }
        return nil
    }

    public static func decodeRFC2047(_ input: String) -> String {
        guard input.contains("=?") else { return input }
        let pattern = #"=\?([^?]+)\?([BQqb])\?([^?]*)\?="#
        guard let rx = try? NSRegularExpression(pattern: pattern) else { return input }
        var out = input
        let ns = out as NSString
        let matches = rx.matches(in: out, range: NSRange(location: 0, length: ns.length)).reversed()
        for m in matches {
            let encoding = ns.substring(with: m.range(at: 2)).uppercased()
            let payload = ns.substring(with: m.range(at: 3))
            let decodedData: Data?
            if encoding == "B" {
                decodedData = Data(base64Encoded: payload)
            } else {
                decodedData = decodeQuotedPrintable(payload.replacingOccurrences(of: "_", with: " "))
            }
            if let d = decodedData,
               let str = String(data: d, encoding: .utf8) ?? String(data: d, encoding: .isoLatin1) {
                out = (out as NSString).replacingCharacters(in: m.range, with: str)
            }
        }
        return out
    }
}
