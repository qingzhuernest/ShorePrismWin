import Foundation
#if os(Windows)
import WinSDK
#elseif canImport(Darwin)
import Darwin
#endif

public enum MappedFileError: Error, LocalizedError {
    case openFailed(path: String, code: UInt32)
    case statFailed(path: String, code: UInt32)
    case notARegularFile(path: String)
    case mmapFailed(path: String, code: UInt32)

    public var errorDescription: String? {
        switch self {
        case let .openFailed(path, code):
            return "Failed to open \(path) (error \(code))"
        case let .statFailed(path, code):
            return "Failed to stat \(path) (error \(code))"
        case let .notARegularFile(path):
            return "Not a regular file: \(path)"
        case let .mmapFailed(path, code):
            return "Failed to map \(path) (error \(code))"
        }
    }
}

/// Normalizes a Swift file URL into a native Windows path (e.g. `C:\foo\bar`).
public func normalizeWinPath(_ url: URL) -> String {
    var p = url.path
    #if os(Windows)
    if p.hasPrefix("/") && p.count >= 3 {
        let chars = Array(p)
        if chars[2] == ":" {
            p.removeFirst()
        }
    }
    p = p.replacingOccurrences(of: "/", with: "\\")
    #endif
    return p
}

public func urlFromNativePath(_ path: String) -> URL {
    URL(fileURLWithPath: path)
}

/// Zero-copy read-only memory-mapped file reader (Win32 CreateFileMappingW / MapViewOfFile on Windows)
/// capable of safely opening multi-GB files as well as 0-byte empty files with constant physical RAM overhead.
public final class MappedFile: @unchecked Sendable {
    public let url: URL
    public let fileSize: Int64

    #if os(Windows)
    private let fileHandle: HANDLE?
    private let mappingHandle: HANDLE?
    private let baseAddress: UnsafeMutableRawPointer?
    private let mappedLimit: Int64
    #else
    private let fd: Int32
    private let baseAddress: UnsafeMutableRawPointer?
    private let mappedLength: Int
    #endif

    public init(url: URL) throws {
        self.url = url
        #if os(Windows)
        let winPath = normalizeWinPath(url)
        let attrs: DWORD = winPath.withCString(encodedAs: UTF16.self) { wptr in
            GetFileAttributesW(wptr)
        }
        if attrs == INVALID_FILE_ATTRIBUTES {
            throw MappedFileError.openFailed(path: winPath, code: UInt32(GetLastError()))
        }
        if (attrs & DWORD(FILE_ATTRIBUTE_DIRECTORY)) != 0 {
            throw MappedFileError.notARegularFile(path: winPath)
        }

        let hFile: HANDLE? = winPath.withCString(encodedAs: UTF16.self) { wptr in
            CreateFileW(
                wptr,
                DWORD(GENERIC_READ),
                DWORD(FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE),
                nil,
                DWORD(OPEN_EXISTING),
                DWORD(FILE_ATTRIBUTE_NORMAL),
                nil
            )
        }
        guard let validFile = hFile, validFile != INVALID_HANDLE_VALUE else {
            throw MappedFileError.openFailed(path: winPath, code: UInt32(GetLastError()))
        }

        var sizeLI = LARGE_INTEGER()
        guard GetFileSizeEx(validFile, &sizeLI) else {
            let err = UInt32(GetLastError())
            CloseHandle(validFile)
            throw MappedFileError.statFailed(path: winPath, code: err)
        }

        let sz = sizeLI.QuadPart
        self.fileHandle = validFile
        self.fileSize = sz

        if sz == 0 {
            self.mappingHandle = nil
            self.baseAddress = nil
            self.mappedLimit = 0
        } else {
            guard let hMap = CreateFileMappingW(validFile, nil, DWORD(PAGE_READONLY), 0, 0, nil) else {
                let err = UInt32(GetLastError())
                CloseHandle(validFile)
                throw MappedFileError.mmapFailed(path: winPath, code: err)
            }
            #if arch(i386)
            let maxView: Int64 = 512 * 1024 * 1024
            let bytesToMap: SIZE_T = sz > maxView ? SIZE_T(maxView) : 0
            let effectiveLimit: Int64 = sz > maxView ? maxView : sz
            #else
            let bytesToMap: SIZE_T = 0
            let effectiveLimit: Int64 = sz
            #endif
            guard let viewPtr = MapViewOfFile(hMap, DWORD(FILE_MAP_READ), 0, 0, bytesToMap) else {
                let err = UInt32(GetLastError())
                CloseHandle(hMap)
                CloseHandle(validFile)
                throw MappedFileError.mmapFailed(path: winPath, code: err)
            }
            self.mappingHandle = hMap
            self.baseAddress = viewPtr
            self.mappedLimit = effectiveLimit
        }
        #else
        let path = url.path
        let descriptor = open(path, O_RDONLY)
        guard descriptor >= 0 else {
            throw MappedFileError.openFailed(path: path, code: UInt32(bitPattern: errno))
        }
        var st = stat()
        guard fstat(descriptor, &st) == 0 else {
            let err = errno
            close(descriptor)
            throw MappedFileError.statFailed(path: path, code: UInt32(bitPattern: err))
        }
        guard (st.st_mode & S_IFMT) == S_IFREG else {
            close(descriptor)
            throw MappedFileError.notARegularFile(path: path)
        }
        self.fd = descriptor
        self.fileSize = Int64(st.st_size)
        if st.st_size == 0 {
            self.baseAddress = nil
            self.mappedLength = 0
        } else {
            let len = Int(st.st_size)
            let ptr = mmap(nil, len, PROT_READ, MAP_PRIVATE, descriptor, 0)
            if ptr == MAP_FAILED || ptr == nil {
                let err = errno
                close(descriptor)
                throw MappedFileError.mmapFailed(path: path, code: UInt32(bitPattern: err))
            }
            self.baseAddress = ptr
            self.mappedLength = len
        }
        #endif
    }

    deinit {
        #if os(Windows)
        if let ptr = baseAddress {
            UnmapViewOfFile(ptr)
        }
        if let hMap = mappingHandle {
            CloseHandle(hMap)
        }
        if let hFile = fileHandle, hFile != INVALID_HANDLE_VALUE {
            CloseHandle(hFile)
        }
        #else
        if let ptr = baseAddress, mappedLength > 0 {
            munmap(ptr, mappedLength)
        }
        if fd >= 0 {
            close(fd)
        }
        #endif
    }

    /// Reads a bounded slice without loading the full file into heap memory.
    public func readBytes(offset: Int64, length: Int) -> Data {
        #if os(Windows)
        let cap = mappedLimit
        #else
        let cap = fileSize
        #endif
        guard let base = baseAddress, cap > 0, offset >= 0, offset < cap, length > 0 else {
            return Data()
        }
        let available = Int(min(Int64(length), cap - offset))
        let start = base.advanced(by: Int(offset))
        return Data(bytes: start, count: available)
    }

    /// Calls a closure with an unsafe raw buffer slice (zero copy).
    public func withUnsafeBytes<R>(offset: Int64, length: Int, _ body: (UnsafeRawBufferPointer) throws -> R) rethrows -> R {
        #if os(Windows)
        let cap = mappedLimit
        #else
        let cap = fileSize
        #endif
        guard let base = baseAddress, cap > 0, offset >= 0, offset < cap, length > 0 else {
            return try body(UnsafeRawBufferPointer(start: nil, count: 0))
        }
        let available = Int(min(Int64(length), cap - offset))
        let start = base.advanced(by: Int(offset))
        return try body(UnsafeRawBufferPointer(start: start, count: available))
    }
}
