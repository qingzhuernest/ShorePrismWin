import FoundationEssentials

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

/// Pure-Swift RFC-2822 / MIME `.eml` parser with RFC-2047 header decoding and Base64/Quoted-Printable decoding (FoundationEssentials only).
public enum EmailInspector {
    public static func parse(url: URL) -> ParsedEmail? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        return parse(raw: decodeUTF8OrLatin1(data))
    }

    public static func parse(raw: String) -> ParsedEmail {
        let normalized = raw.replaceAll("\r\n", with: "\n")
        let (headerBlock, bodyBlock) = splitHeaderAndBody(normalized)
        let headers = parseHeaders(headerBlock)

        func header(_ name: String) -> String {
            let lower = name.lowercased()
            return headers.first(where: { $0.key.lowercased() == lower })?.value ?? ""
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
        if plainCombined.trimWS().isEmpty, let html = htmlCombined {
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
        let contentType = headers.first(where: { $0.key.lowercased() == "content-type" })?.value ?? "text/plain"
        let encoding = headers.first(where: { $0.key.lowercased() == "content-transfer-encoding" })?.value.lowercased() ?? ""
        let disposition = headers.first(where: { $0.key.lowercased() == "content-disposition" })?.value ?? ""

        let lowerCT = contentType.lowercased()
        if lowerCT.contains("multipart/"), let boundary = extractParam(from: contentType, name: "boundary") {
            let delimiter = "--" + boundary
            let segments = splitString(body, by: delimiter)
            for seg in segments.dropFirst() {
                let trimmed = seg.trimWS()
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
            let mime = contentType.split(separator: ";").first.map { String($0).trimWS() } ?? "application/octet-stream"
            attachments.append(EmailAttachmentSummary(
                id: "\(attachments.count)-\(rawName)",
                filename: decodeRFC2047(rawName),
                mimeType: mime,
                sizeBytes: decodedData.count
            ))
            return
        }

        let text = decodeUTF8OrLatin1(decodedData)
        if lowerCT.contains("text/html") {
            htmlParts.append(text)
        } else {
            plainParts.append(text)
        }
    }

    private static func splitString(_ text: String, by sep: String) -> [String] {
        guard !sep.isEmpty else { return [text] }
        var parts: [String] = []
        var searchStart = text.startIndex
        while let r = text[searchStart...].firstRange(of: sep) {
            parts.append(String(text[searchStart..<r.lowerBound]))
            searchStart = r.upperBound
        }
        parts.append(String(text[searchStart...]))
        return parts
    }

    private static func splitHeaderAndBody(_ text: String) -> (String, String) {
        if let range = text.firstRange(of: "\n\n") {
            return (String(text[..<range.lowerBound]), String(text[range.upperBound...]))
        }
        return (text, "")
    }

    private static func parseHeaders(_ block: String) -> [(key: String, value: String)] {
        var result: [(String, String)] = []
        for line in block.splitLines() {
            if (line.hasPrefix(" ") || line.hasPrefix("\t")), !result.isEmpty {
                result[result.count - 1].1 += " " + line.trimWS()
            } else if let colon = line.firstIndex(of: ":") {
                let key = String(line[..<colon]).trimWS()
                let val = String(line[line.index(after: colon)...]).trimWS()
                result.append((key, val))
            }
        }
        return result
    }

    private static func extractParam(from headerValue: String, name: String) -> String? {
        let target = name.lowercased()
        for part in headerValue.split(separator: ";") {
            let trimmed = String(part).trimWS()
            guard let eq = trimmed.firstIndex(of: "=") else { continue }
            let k = String(trimmed[..<eq]).trimWS().lowercased()
            if k == target {
                var v = String(trimmed[trimmed.index(after: eq)...]).trimWS()
                if v.hasPrefix("\"") && v.hasSuffix("\"") && v.count >= 2 {
                    v = String(v.dropFirst().dropLast())
                }
                return v
            }
        }
        return nil
    }

    private static func decodeTransferBody(_ body: String, encoding: String) -> Data {
        if encoding.contains("base64") {
            let cleaned = String(body.filter { !$0.isWhitespace && !$0.isNewline })
            return Data(base64Encoded: cleaned) ?? Data(body.utf8)
        }
        if encoding.contains("quoted-printable") {
            return decodeQuotedPrintable(body)
        }
        return Data(body.utf8)
    }

    private static func decodeQuotedPrintable(_ input: String) -> Data {
        let softUnwrapped = input.replaceAll("=\n", with: "")
        var bytes: [UInt8] = []
        let chars = Array(softUnwrapped.utf8)
        var i = 0
        while i < chars.count {
            if chars[i] == 0x3D, i + 2 < chars.count,
               let hi = hexNibble(chars[i + 1]), let lo = hexNibble(chars[i + 2]) {
                bytes.append((hi << 4) | lo)
                i += 3
            } else {
                bytes.append(chars[i])
                i += 1
            }
        }
        return Data(bytes)
    }

    public static func decodeRFC2047(_ input: String) -> String {
        guard input.contains("=?") else { return input }
        var out = ""
        var cur = input.startIndex
        while cur < input.endIndex {
            guard let start = input[cur...].firstRange(of: "=?") else {
                out.append(contentsOf: input[cur...])
                break
            }
            out.append(contentsOf: input[cur..<start.lowerBound])
            let afterStart = start.upperBound
            guard let q1 = input[afterStart...].firstIndex(of: "?") else {
                out.append(contentsOf: input[start.lowerBound...])
                break
            }
            let encStart = input.index(after: q1)
            guard let q2 = input[encStart...].firstIndex(of: "?") else {
                out.append(contentsOf: input[start.lowerBound...])
                break
            }
            let payStart = input.index(after: q2)
            guard let end = input[payStart...].firstRange(of: "?=") else {
                out.append(contentsOf: input[start.lowerBound...])
                break
            }
            let enc = String(input[encStart..<q2]).uppercased()
            let payload = String(input[payStart..<end.lowerBound])
            let decodedData: Data?
            if enc == "B" {
                decodedData = Data(base64Encoded: payload)
            } else if enc == "Q" {
                decodedData = decodeQuotedPrintable(payload.replaceAll("_", with: " "))
            } else {
                decodedData = nil
            }
            if let d = decodedData {
                out.append(decodeUTF8OrLatin1(d))
            } else {
                out.append(contentsOf: input[start.lowerBound..<end.upperBound])
            }
            cur = end.upperBound
        }
        return out
    }
}
