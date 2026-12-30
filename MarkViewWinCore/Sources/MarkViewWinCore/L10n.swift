import Foundation
#if os(Windows)
import WinSDK
#endif

public enum AppLanguage: String, CaseIterable, Identifiable, Sendable {
    case system
    case zhHans
    case en

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .system: return L10n.s("跟随系统", "Follow System")
        case .zhHans: return "简体中文"
        case .en: return "English"
        }
    }
}

/// Bilingual localization helper (auto-follows Windows system language by default, with live override).
public enum L10n {
    private static let lock = NSLock()
    private static var _overrideLanguage: AppLanguage = .system

    public static var currentLanguage: AppLanguage {
        get { lock.withLock { _overrideLanguage } }
        set { lock.withLock { _overrideLanguage = newValue } }
    }

    public static var isChinese: Bool {
        switch currentLanguage {
        case .zhHans:
            return true
        case .en:
            return false
        case .system:
            #if os(Windows)
            var buf = [WCHAR](repeating: 0, count: 85)
            let len = GetUserDefaultLocaleName(&buf, Int32(buf.count))
            if len > 0 {
                let locale = String(decodingCString: buf, as: UTF16.self).lowercased()
                return locale.hasPrefix("zh")
            }
            #endif
            let preferred = Locale.preferredLanguages.first?.lowercased() ?? "en"
            return preferred.hasPrefix("zh")
        }
    }

    public static func s(_ zh: String, _ en: String) -> String {
        isChinese ? zh : en
    }

    public static func formatByteCount(_ bytes: Int64) -> String {
        if bytes < 1024 { return "\(bytes) B" }
        let units = ["KB", "MB", "GB", "TB"]
        var value = Double(bytes) / 1024.0
        var idx = 0
        while value >= 1024.0 && idx < units.count - 1 {
            value /= 1024.0
            idx += 1
        }
        if value >= 100 {
            return String(format: "%.0f %@", value, units[idx])
        } else if value >= 10 {
            return String(format: "%.1f %@", value, units[idx])
        } else {
            return String(format: "%.2f %@", value, units[idx])
        }
    }
}
