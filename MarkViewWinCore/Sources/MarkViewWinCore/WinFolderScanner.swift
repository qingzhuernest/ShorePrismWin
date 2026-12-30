import Foundation

public struct FolderEntry: Identifiable, Sendable, Equatable, Codable {
    public let id: String
    public let name: String
    public let relativePath: String
    public let fullPath: String
    public let isDirectory: Bool
    public let fileSize: Int64
    public let formattedSize: String
}

public struct FolderListing: Sendable, Codable {
    public let rootPath: String
    public let entries: [FolderEntry]
    public let totalBytes: Int64
    public let fileCount: Int
    public let directoryCount: Int
    public let isTruncated: Bool
}

/// Fast pure-Swift folder & package scanner for Windows directories.
public enum WinFolderScanner {
    public static func list(url: URL, maxEntries: Int = 5000, includeHidden: Bool = false) -> FolderListing {
        let rootWin = normalizeWinPath(url)
        let fm = FileManager.default
        let rootPrefix = rootWin.hasSuffix("\\") ? rootWin : rootWin + "\\"

        var entries: [FolderEntry] = []
        var totalBytes: Int64 = 0
        var fileCount = 0
        var dirCount = 0
        var isTruncated = false

        let options: FileManager.DirectoryEnumerationOptions = includeHidden ? [] : [.skipsHiddenFiles]
        guard let enumerator = fm.enumerator(
            at: url,
            includingPropertiesForKeys: [.isDirectoryKey, .fileSizeKey],
            options: options
        ) else {
            return FolderListing(rootPath: rootWin, entries: [], totalBytes: 0, fileCount: 0, directoryCount: 0, isTruncated: false)
        }

        for case let itemURL as URL in enumerator {
            if entries.count >= maxEntries {
                isTruncated = true
                break
            }
            let itemWin = normalizeWinPath(itemURL)
            let rel: String
            if itemWin.lowercased().hasPrefix(rootPrefix.lowercased()) {
                rel = String(itemWin.dropFirst(rootPrefix.count)).replacingOccurrences(of: "\\", with: "/")
            } else {
                rel = itemURL.lastPathComponent
            }

            var isDirObj: ObjCBool = false
            _ = fm.fileExists(atPath: itemWin, isDirectory: &isDirObj)
            let isDir = isDirObj.boolValue
            let sz: Int64
            if isDir {
                sz = 0
                dirCount += 1
            } else {
                let attrs = try? fm.attributesOfItem(atPath: itemWin)
                sz = (attrs?[.size] as? NSNumber)?.int64Value ?? 0
                totalBytes += sz
                fileCount += 1
            }

            entries.append(FolderEntry(
                id: rel,
                name: itemURL.lastPathComponent,
                relativePath: rel,
                fullPath: itemWin,
                isDirectory: isDir,
                fileSize: sz,
                formattedSize: isDir ? "--" : L10n.formatByteCount(sz)
            ))
        }

        entries.sort { lhs, rhs in
            if lhs.isDirectory != rhs.isDirectory {
                return lhs.isDirectory
            }
            return lhs.relativePath.localizedCaseInsensitiveCompare(rhs.relativePath) == .orderedAscending
        }

        return FolderListing(
            rootPath: rootWin,
            entries: entries,
            totalBytes: totalBytes,
            fileCount: fileCount,
            directoryCount: dirCount,
            isTruncated: isTruncated
        )
    }
}
