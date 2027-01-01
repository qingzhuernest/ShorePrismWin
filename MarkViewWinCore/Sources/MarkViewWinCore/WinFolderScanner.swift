import FoundationEssentials
#if os(Windows)
import WinSDK
#endif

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

/// Fast pure-Win32 recursive folder & package scanner (zero Foundation/ICU overhead).
public enum WinFolderScanner {
    public static func list(url: URL, maxEntries: Int = 5000, includeHidden: Bool = false) -> FolderListing {
        let rootWin = normalizeWinPath(url)
        var entries: [FolderEntry] = []
        var totalBytes: Int64 = 0
        var fileCount = 0
        var dirCount = 0
        var isTruncated = false

        #if os(Windows)
        func walk(dirWin: String, relPrefix: String) {
            if isTruncated { return }
            let searchPattern = (dirWin.hasSuffix("\\") ? dirWin : dirWin + "\\") + "*"
            var fd = WIN32_FIND_DATAW()
            let handle: HANDLE? = searchPattern.withCString(encodedAs: UTF16.self) {
                FindFirstFileW($0, &fd)
            }
            guard let h = handle, h != INVALID_HANDLE_VALUE else { return }
            defer { FindClose(h) }

            var subDirs: [(full: String, rel: String)] = []
            repeat {
                let name: String = withUnsafePointer(to: fd.cFileName) { ptr in
                    ptr.withMemoryRebound(to: WCHAR.self, capacity: Int(MAX_PATH)) { wptr in
                        String(decodingCString: wptr, as: UTF16.self)
                    }
                }
                if name == "." || name == ".." || name.isEmpty { continue }
                let attrs = fd.dwFileAttributes
                let isHidden = (attrs & DWORD(FILE_ATTRIBUTE_HIDDEN)) != 0 || name.hasPrefix(".")
                if !includeHidden && isHidden { continue }
                let isDir = (attrs & DWORD(FILE_ATTRIBUTE_DIRECTORY)) != 0
                let isReparse = (attrs & DWORD(FILE_ATTRIBUTE_REPARSE_POINT)) != 0

                if entries.count >= maxEntries {
                    isTruncated = true
                    break
                }

                let full = (dirWin.hasSuffix("\\") ? dirWin : dirWin + "\\") + name
                let rel = relPrefix.isEmpty ? name : "\(relPrefix)/\(name)"
                let sz: Int64 = isDir ? 0 : ((Int64(fd.nFileSizeHigh) << 32) | Int64(fd.nFileSizeLow))

                if isDir {
                    dirCount += 1
                    if !isReparse { subDirs.append((full, rel)) }
                } else {
                    fileCount += 1
                    totalBytes += sz
                }

                entries.append(FolderEntry(
                    id: rel,
                    name: name,
                    relativePath: rel,
                    fullPath: full,
                    isDirectory: isDir,
                    fileSize: sz,
                    formattedSize: isDir ? "--" : L10n.formatByteCount(sz)
                ))
            } while FindNextFileW(h, &fd)

            for sub in subDirs {
                if isTruncated { break }
                walk(dirWin: sub.full, relPrefix: sub.rel)
            }
        }
        walk(dirWin: rootWin, relPrefix: "")
        #endif

        entries.sort { lhs, rhs in
            if lhs.isDirectory != rhs.isDirectory {
                return lhs.isDirectory
            }
            return lhs.relativePath.lowercased() < rhs.relativePath.lowercased()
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
