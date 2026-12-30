import Foundation

public enum ViewerRoute: String, CaseIterable, Identifiable, Sendable, Codable {
    case svg
    case image
    case pdf
    case office
    case epub
    case email
    case html
    case media
    case model3D
    case font
    case archive
    case package
    case sqlite
    case vault
    case structuredText
    case webSandbox
    case hexFallback

    public var id: String { rawValue }

    public var isNativeTier: Bool {
        self != .webSandbox
    }

    public var displayName: String {
        switch self {
        case .svg: return L10n.s("SVG 矢量画布", "SVG Vector Canvas")
        case .image: return L10n.s("图像预览", "Image Viewer")
        case .pdf: return L10n.s("PDF 文档", "PDF Document")
        case .office: return L10n.s("Office / 富文档", "Office / Rich Doc")
        case .epub: return L10n.s("EPUB 电子书", "EPUB Book")
        case .email: return L10n.s("邮件解析", "Email Message")
        case .html: return L10n.s("HTML 网页", "HTML Document")
        case .media: return L10n.s("音视频播放", "Media Player")
        case .model3D: return L10n.s("3D 模型", "3D Scene")
        case .font: return L10n.s("字体标本", "Font Specimen")
        case .archive: return L10n.s("归档目录树", "Archive Browser")
        case .package: return L10n.s("文件夹 / 包浏览", "Folder / Package")
        case .sqlite: return L10n.s("SQLite 数据库", "SQLite Browser")
        case .vault: return L10n.s("抗量子保险库", "PQ Vault")
        case .structuredText: return L10n.s("文本与源码", "Text & Source")
        case .webSandbox: return L10n.s("沙盒引擎 (WebView2)", "Sandbox Engine (WebView2)")
        case .hexFallback: return L10n.s("二进制 Hex", "Binary Hex")
        }
    }

    public var shortBadge: String {
        switch self {
        case .svg: return "SVG"
        case .image: return "IMAGE"
        case .pdf: return "PDF"
        case .office: return "OFFICE"
        case .epub: return "EPUB"
        case .email: return "EMAIL"
        case .html: return "HTML"
        case .media: return "MEDIA"
        case .model3D: return "3D"
        case .font: return "FONT"
        case .archive: return "ARCHIVE"
        case .package: return "FOLDER"
        case .sqlite: return "SQLITE"
        case .vault: return "PQ-VAULT"
        case .structuredText: return "TEXT"
        case .webSandbox: return "SANDBOX"
        case .hexFallback: return "HEX"
        }
    }

    /// Loop-free automatic fallback cascade on Windows:
    /// Native Viewer -> Offline WebView2 Sandbox (`viewer-pages`) -> Universal Binary Hex.
    public static func nextAutoFallback(
        from current: ViewerRoute,
        failed: Set<ViewerRoute>,
        isDirectoryPackage: Bool
    ) -> ViewerRoute? {
        var visited = failed
        visited.insert(current)
        let chain: [ViewerRoute] = isDirectoryPackage
            ? [.package]
            : [.webSandbox, .hexFallback]
        return chain.first { !visited.contains($0) }
    }
}

public struct FileInspectionResult: Sendable, Equatable, Codable {
    public let path: String
    public let fileName: String
    public let fileExtension: String
    public let fileSize: Int64
    public let formattedSize: String
    public let detectedFormatName: String
    public let mimeType: String
    public let magicSummary: String
    public let recommendedRoute: ViewerRoute
    public let availableRoutes: [ViewerRoute]
    public let isBinary: Bool
    public let isDirectoryPackage: Bool
    public let isZipContainer: Bool
}

/// 3-Layer format classifier (Windows Native + viewer-pages superset):
/// Directory Detection -> Magic Bytes Header Sniffing -> Extension -> Specialized Text -> UTF-8/UTF-16 Heuristic -> Universal Hex Fallback.
public enum FileSniffer {
    private static let rawCameraExts: Set<String> = [
        "dng", "cr2", "cr3", "nef", "arw", "orf", "rw2", "raf", "pef", "srw", "3fr", "iiq", "mrw", "kdc", "dcr", "x3f", "raw"
    ]

    public static func inspect(url: URL) -> FileInspectionResult {
        let winPath = normalizeWinPath(url)
        let ext = url.pathExtension.lowercased()
        let fileName = url.lastPathComponent

        var isDir: ObjCBool = false
        if FileManager.default.fileExists(atPath: winPath, isDirectory: &isDir), isDir.boolValue {
            return inspectDirectory(winPath: winPath, fileName: fileName, ext: ext)
        }

        let size: Int64
        if let mapped = try? MappedFile(url: url) {
            size = mapped.fileSize
        } else {
            let attrs = try? FileManager.default.attributesOfItem(atPath: winPath)
            size = (attrs?[.size] as? NSNumber)?.int64Value ?? 0
        }

        let header = readHeaderBytes(url: url, maxBytes: 4096)
        let magic = detectMagic(header: header, ext: ext, fileName: fileName)
        let available = buildAvailableRoutes(
            primary: magic.route,
            isZipContainer: magic.isZipContainer,
            isBinary: magic.isBinary,
            extraRoutes: magic.extraRoutes
        )

        return FileInspectionResult(
            path: winPath,
            fileName: fileName,
            fileExtension: ext,
            fileSize: size,
            formattedSize: L10n.formatByteCount(size),
            detectedFormatName: magic.formatName,
            mimeType: magic.mimeType,
            magicSummary: magic.magicSummary,
            recommendedRoute: magic.route,
            availableRoutes: available,
            isBinary: magic.isBinary,
            isDirectoryPackage: false,
            isZipContainer: magic.isZipContainer
        )
    }

    private static func inspectDirectory(winPath: String, fileName: String, ext: String) -> FileInspectionResult {
        let label = ext.isEmpty
            ? L10n.s("文件夹 / 目录", "Folder / Directory")
            : "Package (.\(ext))"
        return FileInspectionResult(
            path: winPath,
            fileName: fileName,
            fileExtension: ext,
            fileSize: 0,
            formattedSize: "--",
            detectedFormatName: label,
            mimeType: "inode/directory",
            magicSummary: "Directory",
            recommendedRoute: .package,
            availableRoutes: [.package],
            isBinary: true,
            isDirectoryPackage: true,
            isZipContainer: false
        )
    }

    private struct MagicMatch {
        let formatName: String
        let mimeType: String
        let magicSummary: String
        let route: ViewerRoute
        let isBinary: Bool
        let isZipContainer: Bool
        var extraRoutes: [ViewerRoute] = []
    }

    private static func readHeaderBytes(url: URL, maxBytes: Int) -> Data {
        if let mapped = try? MappedFile(url: url) {
            return mapped.readBytes(offset: 0, length: maxBytes)
        }
        guard let handle = try? FileHandle(forReadingFrom: url) else { return Data() }
        defer { try? handle.close() }
        return (try? handle.read(upToCount: maxBytes)) ?? Data()
    }

    private static func buildAvailableRoutes(
        primary: ViewerRoute,
        isZipContainer: Bool,
        isBinary: Bool,
        extraRoutes: [ViewerRoute]
    ) -> [ViewerRoute] {
        var routes: [ViewerRoute] = [primary]
        func add(_ r: ViewerRoute) {
            if !routes.contains(r) { routes.append(r) }
        }
        for r in extraRoutes { add(r) }
        if isZipContainer { add(.archive) }
        if !isBinary { add(.structuredText) }
        add(.hexFallback)
        return routes
    }

    private static func detectMagic(header: Data, ext: String, fileName: String) -> MagicMatch {
        let bytes = [UInt8](header)
        let count = bytes.count

        func startsWith(_ sig: [UInt8]) -> Bool {
            guard count >= sig.count else { return false }
            for i in 0..<sig.count where bytes[i] != sig[i] { return false }
            return true
        }

        func asciiPrefix(_ str: String, at offset: Int = 0) -> Bool {
            let target = Array(str.utf8)
            guard count >= offset + target.count else { return false }
            for i in 0..<target.count where bytes[offset + i] != target[i] { return false }
            return true
        }

        if count == 0 {
            if ext == "svg" || ext == "svgz" {
                return MagicMatch(formatName: "SVG (Empty)", mimeType: "image/svg+xml", magicSummary: "0 bytes", route: .svg, isBinary: false, isZipContainer: false)
            }
            return MagicMatch(formatName: L10n.s("空文件", "Empty File"), mimeType: "application/octet-stream", magicSummary: "0 bytes", route: .structuredText, isBinary: false, isZipContainer: false)
        }

        // 1. Core Document & Database Magic (100% Native Desktop First)
        if asciiPrefix("%PDF-") {
            return MagicMatch(formatName: "PDF Document", mimeType: "application/pdf", magicSummary: "25 50 44 46 (%PDF-)", route: .pdf, isBinary: true, isZipContainer: false)
        }
        if asciiPrefix("SQLite format 3\0") {
            return MagicMatch(formatName: "SQLite 3 Database", mimeType: "application/vnd.sqlite3", magicSummary: "SQLite format 3", route: .sqlite, isBinary: true, isZipContainer: false)
        }

        // 2. Images
        if startsWith([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]) {
            return MagicMatch(formatName: "PNG Image", mimeType: "image/png", magicSummary: "89 50 4E 47 (PNG)", route: .image, isBinary: true, isZipContainer: false)
        }
        if startsWith([0xFF, 0xD8, 0xFF]) {
            return MagicMatch(formatName: "JPEG Image", mimeType: "image/jpeg", magicSummary: "FF D8 FF (JPEG)", route: .image, isBinary: true, isZipContainer: false)
        }
        if asciiPrefix("GIF87a") || asciiPrefix("GIF89a") {
            return MagicMatch(formatName: "GIF Image", mimeType: "image/gif", magicSummary: "GIF8x", route: .image, isBinary: true, isZipContainer: false)
        }
        if asciiPrefix("RIFF") && asciiPrefix("WEBP", at: 8) {
            return MagicMatch(formatName: "WebP Image", mimeType: "image/webp", magicSummary: "RIFF...WEBP", route: .image, isBinary: true, isZipContainer: false)
        }
        if asciiPrefix("8BPS") {
            return MagicMatch(formatName: "Adobe Photoshop (PSD)", mimeType: "image/vnd.adobe.photoshop", magicSummary: "38 42 50 53 (8BPS)", route: .webSandbox, isBinary: true, isZipContainer: false)
        }
        if startsWith([0x49, 0x49, 0x2A, 0x00]) || startsWith([0x4D, 0x4D, 0x00, 0x2A]) {
            let isRaw = rawCameraExts.contains(ext)
            return MagicMatch(formatName: isRaw ? "Camera RAW (\(ext.uppercased()))" : "TIFF Image", mimeType: "image/tiff", magicSummary: "TIFF / RAW", route: isRaw ? .webSandbox : .image, isBinary: true, isZipContainer: false)
        }
        if startsWith([0x42, 0x4D]) && ext == "bmp" {
            return MagicMatch(formatName: "BMP Image", mimeType: "image/bmp", magicSummary: "42 4D (BM)", route: .image, isBinary: true, isZipContainer: false)
        }
        if (startsWith([0x00, 0x00, 0x01, 0x00]) || startsWith([0x00, 0x00, 0x02, 0x00])) && (ext == "ico" || ext == "cur") {
            return MagicMatch(formatName: ext == "cur" ? "Windows Cursor (CUR)" : "Icon Image (ICO)", mimeType: "image/x-icon", magicSummary: "ICO / CUR", route: .image, isBinary: true, isZipContainer: false)
        }
        if asciiPrefix("ftyp", at: 4) && count >= 12 {
            let brand = String(bytes: bytes[8..<12], encoding: .ascii) ?? ""
            if ["heic", "heix", "hevc", "mif1", "msf1", "avif", "avis"].contains(brand) {
                return MagicMatch(formatName: "HEIF / AVIF Image (\(brand))", mimeType: brand.hasPrefix("avi") ? "image/avif" : "image/heic", magicSummary: "ftyp\(brand)", route: .webSandbox, isBinary: true, isZipContainer: false)
            }
            return MagicMatch(formatName: "ISO Media (\(brand.trimmingCharacters(in: .whitespaces)))", mimeType: ext == "m4a" ? "audio/mp4" : "video/mp4", magicSummary: "ftyp\(brand)", route: .media, isBinary: true, isZipContainer: false)
        }

        // 3. Audio / Video
        if asciiPrefix("fLaC") {
            return MagicMatch(formatName: "FLAC Audio", mimeType: "audio/flac", magicSummary: "66 4C 61 43 (fLaC)", route: .media, isBinary: true, isZipContainer: false)
        }
        if asciiPrefix("ID3") || startsWith([0xFF, 0xFB]) || startsWith([0xFF, 0xF3]) {
            return MagicMatch(formatName: "MP3 Audio", mimeType: "audio/mpeg", magicSummary: "ID3 / MPEG Audio", route: .media, isBinary: true, isZipContainer: false)
        }
        if asciiPrefix("RIFF") && asciiPrefix("WAVE", at: 8) {
            return MagicMatch(formatName: "WAV Audio", mimeType: "audio/wav", magicSummary: "RIFF...WAVE", route: .media, isBinary: true, isZipContainer: false)
        }
        if asciiPrefix("RIFF") && asciiPrefix("AVI ", at: 8) {
            return MagicMatch(formatName: "AVI Video", mimeType: "video/x-msvideo", magicSummary: "RIFF...AVI", route: .media, isBinary: true, isZipContainer: false)
        }
        if asciiPrefix("OggS") || startsWith([0x1A, 0x45, 0xDF, 0xA3]) {
            return MagicMatch(formatName: "Media (\(ext.isEmpty ? "Ogg/WebM" : ext.uppercased()))", mimeType: "video/webm", magicSummary: "Ogg/EBML", route: .media, isBinary: true, isZipContainer: false)
        }

        // 4. Fonts (Native WinUI 3 Font Specimen Viewer)
        if (startsWith([0x00, 0x01, 0x00, 0x00]) && ["ttf", "otf", "ttc"].contains(ext)) || asciiPrefix("OTTO") || asciiPrefix("ttcf") {
            return MagicMatch(formatName: "Font (\(ext.uppercased()))", mimeType: "font/ttf", magicSummary: "Font Header", route: .font, isBinary: true, isZipContainer: false)
        }
        if asciiPrefix("wOFF") || asciiPrefix("wOF2") {
            return MagicMatch(formatName: "Web Font (\(ext.uppercased()))", mimeType: "font/woff", magicSummary: "WOFF Header", route: .webSandbox, isBinary: true, isZipContainer: false)
        }

        // 5. Crypto / ML / Scientific / Network
        if asciiPrefix("SPVAULT1") || ext == "spvault" {
            return MagicMatch(formatName: "ShorePrism Encrypted Vault (.spvault)", mimeType: "application/octet-stream", magicSummary: "SPVAULT1 (AES-256-GCM)", route: .vault, isBinary: true, isZipContainer: false)
        }
        if asciiPrefix("MVENC2") || ext == "mvenc" {
            return MagicMatch(formatName: "ShorePrism Post-Quantum Vault (.mvenc)", mimeType: "application/octet-stream", magicSummary: "MVENC2 (ML-KEM-1024)", route: .vault, isBinary: true, isZipContainer: false, extraRoutes: [.webSandbox])
        }
        if asciiPrefix("PQENC1") || asciiPrefix("PQENC2") || ext == "pqenc" || asciiPrefix("MDVENC01") || ext == "enc" {
            return MagicMatch(formatName: "Encrypted Container (.\(ext))", mimeType: "application/octet-stream", magicSummary: "Encrypted", route: .webSandbox, isBinary: true, isZipContainer: false)
        }
        if asciiPrefix("PAR1") || ext == "parquet" || ext == "safetensors" || startsWith([0x93, 0x4E, 0x55, 0x4D, 0x50, 0x59]) || ext == "npy" {
            return MagicMatch(formatName: "Data / ML Artifact (.\(ext))", mimeType: "application/octet-stream", magicSummary: "Data Header", route: .webSandbox, isBinary: true, isZipContainer: false)
        }
        if startsWith([0xD4, 0xC3, 0xB2, 0xA1]) || startsWith([0xA1, 0xB2, 0xC3, 0xD4]) || startsWith([0x0A, 0x0D, 0x0D, 0x0A]) || ext == "pcap" || ext == "pcapng" {
            return MagicMatch(formatName: "Network Capture (\(ext.uppercased()))", mimeType: "application/vnd.tcpdump.pcap", magicSummary: "PCAP", route: .webSandbox, isBinary: true, isZipContainer: false)
        }
        if asciiPrefix("glTF") || ext == "glb" {
            return MagicMatch(formatName: "glTF 3D Binary (.glb)", mimeType: "model/gltf-binary", magicSummary: "glTF", route: .webSandbox, isBinary: true, isZipContainer: false)
        }

        // 6. Binary Plist
        if asciiPrefix("bplist00") {
            return MagicMatch(formatName: "Binary Property List", mimeType: "application/x-plist", magicSummary: "bplist00", route: .webSandbox, isBinary: true, isZipContainer: false)
        }

        // 7. ZIP-Based Containers
        if startsWith([0x50, 0x4B, 0x03, 0x04]) || startsWith([0x50, 0x4B, 0x05, 0x06]) {
            if ext == "epub" {
                return MagicMatch(formatName: "EPUB E-Book", mimeType: "application/epub+zip", magicSummary: "50 4B 03 04 (EPUB)", route: .epub, isBinary: true, isZipContainer: true)
            }
            if ["docx", "xlsx", "xlsm", "pptx", "ppsx", "odt", "ods", "odp"].contains(ext) {
                return MagicMatch(formatName: "Office Document (\(ext.uppercased()))", mimeType: "application/zip", magicSummary: "50 4B 03 04 (\(ext.uppercased()))", route: .office, isBinary: true, isZipContainer: true)
            }
            if ["ofd", "xmind", "cbz", "xlsb", "pages", "numbers", "key"].contains(ext) {
                return MagicMatch(formatName: "Document Package (\(ext.uppercased()))", mimeType: "application/zip", magicSummary: "50 4B 03 04 (\(ext.uppercased()))", route: .webSandbox, isBinary: true, isZipContainer: true)
            }
            let zipLabel = ext.isEmpty || ext == "zip" ? "ZIP Archive" : "ZIP Package (.\(ext))"
            return MagicMatch(formatName: zipLabel, mimeType: "application/zip", magicSummary: "50 4B 03 04 (PK)", route: .archive, isBinary: true, isZipContainer: true)
        }

        // 8. TAR / GZIP / 7z / RAR / ZST / XZ / BZ2 / CAB / ISO
        if ext == "svgz" {
            return MagicMatch(formatName: "Compressed SVG (.svgz)", mimeType: "image/svg+xml", magicSummary: "1F 8B (SVGZ)", route: .svg, isBinary: true, isZipContainer: false)
        }
        if count >= 263 && asciiPrefix("ustar", at: 257) {
            return MagicMatch(formatName: "POSIX TAR Archive", mimeType: "application/x-tar", magicSummary: "ustar @ 257", route: .archive, isBinary: true, isZipContainer: false)
        }
        if startsWith([0x1F, 0x8B]) {
            let label = ["tgz", "gz", "gzip"].contains(ext) ? "GZIP / TAR.GZ Archive" : "GZIP Compressed"
            return MagicMatch(formatName: label, mimeType: "application/gzip", magicSummary: "1F 8B (GZIP)", route: .archive, isBinary: true, isZipContainer: false)
        }
        if startsWith([0x37, 0x7A, 0xBC, 0xAF, 0x27, 0x1C]) || ext == "7z" || asciiPrefix("Rar!") || ext == "rar" ||
           asciiPrefix("MSCF") || ext == "cab" || startsWith([0xFD, 0x37, 0x7A, 0x58, 0x5A, 0x00]) || ext == "xz" ||
           asciiPrefix("BZh") || ext == "bz2" || startsWith([0x28, 0xB5, 0x2F, 0xFD]) || ext == "zst" || ext == "iso" {
            return MagicMatch(formatName: "Archive (\(ext.isEmpty ? "Compressed" : ext.uppercased()))", mimeType: "application/octet-stream", magicSummary: "Archive Header", route: .archive, isBinary: true, isZipContainer: false)
        }

        // 9. Legacy OLE2
        if startsWith([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]) {
            return MagicMatch(formatName: "OLE2 Compound Document (.\(ext))", mimeType: "application/octet-stream", magicSummary: "D0 CF 11 E0 (OLE2)", route: .webSandbox, isBinary: true, isZipContainer: false)
        }

        // 10. Executables (PE / DLL / EXE, Mach-O, ELF, WASM) -> Native Swift Hex + Disassembler!
        if startsWith([0x4D, 0x5A]) && ["exe", "dll", "sys", "ocx", "scr", "efi", "pyd", "node"].contains(ext) {
            return MagicMatch(formatName: "Windows PE Executable (.\(ext))", mimeType: "application/vnd.microsoft.portable-executable", magicSummary: "4D 5A (MZ / PE)", route: .hexFallback, isBinary: true, isZipContainer: false)
        }
        if startsWith([0xCF, 0xFA, 0xED, 0xFE]) || startsWith([0xCA, 0xFE, 0xBA, 0xBE]) {
            return MagicMatch(formatName: "Apple Mach-O Binary", mimeType: "application/x-mach-binary", magicSummary: "Mach-O Header", route: .hexFallback, isBinary: true, isZipContainer: false)
        }
        if startsWith([0x7F, 0x45, 0x4C, 0x46]) {
            return MagicMatch(formatName: "ELF Executable", mimeType: "application/x-elf", magicSummary: "7F 45 4C 46 (ELF)", route: .hexFallback, isBinary: true, isZipContainer: false)
        }
        if startsWith([0x00, 0x61, 0x73, 0x6D]) {
            return MagicMatch(formatName: "WebAssembly Binary", mimeType: "application/wasm", magicSummary: "00 61 73 6D (WASM)", route: .hexFallback, isBinary: true, isZipContainer: false)
        }

        // 11. 3D Models
        if ["obj", "stl", "ply", "gltf", "dxf"].contains(ext) {
            return MagicMatch(formatName: "3D / CAD (\(ext.uppercased()))", mimeType: "model/\(ext)", magicSummary: "3D / CAD", route: .webSandbox, isBinary: isLikelyBinary(header), isZipContainer: false)
        }

        // 12. Text-Header & Specialized Visual Text Formats
        if let textSample = decodeHeaderText(header) {
            let trimmed = textSample.trimmingCharacters(in: .whitespacesAndNewlines)
            let trimmedLower = trimmed.lowercased()

            let isSVG = ext == "svg" || ((ext.isEmpty || ext == "xml") && (trimmedLower.hasPrefix("<svg") || (trimmedLower.hasPrefix("<?xml") && trimmedLower.contains("<svg"))))
            if isSVG {
                return MagicMatch(formatName: "SVG Vector Graphic", mimeType: "image/svg+xml", magicSummary: "XML <svg>", route: .svg, isBinary: false, isZipContainer: false)
            }
            if ext == "eml" {
                return MagicMatch(formatName: "Email Message (EML)", mimeType: "message/rfc822", magicSummary: "RFC 822 Mail", route: .email, isBinary: false, isZipContainer: false)
            }
            if ["html", "htm", "xhtml"].contains(ext) || (ext.isEmpty && (trimmedLower.hasPrefix("<!doctype html") || trimmedLower.hasPrefix("<html"))) {
                return MagicMatch(formatName: "HTML Document", mimeType: "text/html", magicSummary: "HTML", route: .html, isBinary: false, isZipContainer: false)
            }
            if ext == "rtf" || trimmedLower.hasPrefix("{\\rtf") {
                return MagicMatch(formatName: "Rich Text Format (RTF)", mimeType: "application/rtf", magicSummary: "{\\rtf", route: .structuredText, isBinary: false, isZipContainer: false)
            }
            if ["md", "markdown"].contains(ext) {
                return MagicMatch(formatName: "Markdown Document", mimeType: "text/markdown", magicSummary: "UTF-8 Markdown", route: .structuredText, isBinary: false, isZipContainer: false)
            }
            if ["diff", "patch", "srt", "vtt", "lrc", "ics", "vcf", "pem", "crt", "cer", "jwt", "rst", "adoc", "tex", "latex", "bib", "org", "geojson", "gpx", "kml", "har"].contains(ext) {
                return MagicMatch(formatName: "Structured Format (.\(ext))", mimeType: "text/plain", magicSummary: ext.uppercased(), route: .structuredText, isBinary: false, isZipContainer: false)
            }
            if ["mmd", "mermaid", "fb2", "mm"].contains(ext) {
                return MagicMatch(formatName: "Diagram / Structured (.\(ext))", mimeType: "text/plain", magicSummary: ext.uppercased(), route: .webSandbox, isBinary: false, isZipContainer: false, extraRoutes: [.structuredText])
            }
        }

        // 13. Native Structured Text & Extension Fallbacks
        if ext == "ipynb" {
            return MagicMatch(formatName: "Jupyter Notebook (.ipynb)", mimeType: "application/x-ipynb+json", magicSummary: "JSON Notebook", route: .structuredText, isBinary: false, isZipContainer: false)
        }
        if ["csv", "tsv", "jsonl", "ndjson"].contains(ext) {
            return MagicMatch(formatName: "Tabular Data (\(ext.uppercased()))", mimeType: "text/csv", magicSummary: "UTF-8 Table", route: .structuredText, isBinary: false, isZipContainer: false)
        }
        if ["mp4", "mov", "m4v", "avi", "mp3", "wav", "m4a", "aac", "flac", "wma"].contains(ext) {
            return MagicMatch(formatName: "Media (\(ext.uppercased()))", mimeType: "application/octet-stream", magicSummary: "Extension .\(ext)", route: .media, isBinary: true, isZipContainer: false)
        }
        if ["png", "jpg", "jpeg", "webp", "gif", "tif", "tiff", "bmp", "ico"].contains(ext) {
            return MagicMatch(formatName: "Image (\(ext.uppercased()))", mimeType: "image/\(ext)", magicSummary: "Extension .\(ext)", route: .image, isBinary: true, isZipContainer: false)
        }

        if !isLikelyBinary(header) {
            let label: String
            if fileName.hasPrefix(".env") {
                label = "Environment Config (.env)"
            } else if ext.isEmpty {
                label = L10n.s("纯文本文件", "Plain Text")
            } else {
                label = "\(ext.uppercased()) Text / Code"
            }
            return MagicMatch(formatName: label, mimeType: "text/plain", magicSummary: "UTF-8 Text", route: .structuredText, isBinary: false, isZipContainer: false)
        }

        return MagicMatch(
            formatName: ext.isEmpty ? L10n.s("二进制文件", "Binary Data") : "Binary (.\(ext))",
            mimeType: "application/octet-stream",
            magicSummary: hexPreview(bytes: bytes, maxCount: 8),
            route: .hexFallback,
            isBinary: true,
            isZipContainer: false
        )
    }

    private static func decodeHeaderText(_ data: Data) -> String? {
        if data.starts(with: [0xEF, 0xBB, 0xBF]) {
            return String(data: data.dropFirst(3), encoding: .utf8)
        }
        if data.starts(with: [0xFF, 0xFE]) {
            return String(data: data.dropFirst(2), encoding: .utf16LittleEndian)
        }
        if data.starts(with: [0xFE, 0xFF]) {
            return String(data: data.dropFirst(2), encoding: .utf16BigEndian)
        }
        return String(data: data, encoding: .utf8)
    }

    public static func isLikelyBinary(_ data: Data) -> Bool {
        if data.isEmpty { return false }
        if data.count >= 2 {
            let b0 = data[data.startIndex]
            let b1 = data[data.index(after: data.startIndex)]
            if (b0 == 0xFF && b1 == 0xFE) || (b0 == 0xFE && b1 == 0xFF) {
                return false
            }
        }
        let sample = data.prefix(2048)
        var nonPrintable = 0
        for b in sample {
            if b == 0 { return true }
            if b < 0x09 || (b > 0x0D && b < 0x20 && b != 0x1B) {
                nonPrintable += 1
            }
        }
        return Double(nonPrintable) / Double(sample.count) > 0.12
    }

    private static func hexPreview(bytes: [UInt8], maxCount: Int) -> String {
        bytes.prefix(maxCount).map { String(format: "%02X", $0) }.joined(separator: " ")
    }
}
