using System.Runtime.InteropServices;
using System.Text.Json;

namespace ShorePrismApp.Services;

/// <summary>
/// P/Invoke interop bridge to the native ARM64 Swift core DLL (MarkViewWinCore.dll).
/// </summary>
public static class SwiftCoreBridge
{
    private const string DllName = "MarkViewWinCore.dll";

    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNameCaseInsensitive = true
    };

    static SwiftCoreBridge()
    {
        // Append Swift runtime DLL directory as a fallback only if not already bundled app-locally (e.g. dev builds).
        try
        {
            if (File.Exists(System.IO.Path.Combine(AppContext.BaseDirectory, "swiftCore.dll")))
                return;
            if (RuntimeInformation.ProcessArchitecture != RuntimeInformation.OSArchitecture)
                return;

            var localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            var runtimesRoot = System.IO.Path.Combine(localApp, "Programs", "Swift", "Runtimes");
            if (Directory.Exists(runtimesRoot))
            {
                var extraPaths = new List<string>();
                foreach (var verDir in Directory.GetDirectories(runtimesRoot).OrderByDescending(d => d))
                {
                    var binDir = System.IO.Path.Combine(verDir, "usr", "bin");
                    if (Directory.Exists(binDir))
                    {
                        extraPaths.Add(binDir);
                    }
                }
                if (extraPaths.Count > 0)
                {
                    var currentPath = Environment.GetEnvironmentVariable("PATH") ?? string.Empty;
                    Environment.SetEnvironmentVariable("PATH", currentPath + ";" + string.Join(";", extraPaths));
                }
            }
        }
        catch
        {
            // Fallback to existing system/user PATH
        }
    }

    // MARK: Native C ABI declarations

    [DllImport(DllName, CallingConvention = CallingConvention.Cdecl)]
    private static extern void mv_free_string(IntPtr ptr);

    [DllImport(DllName, CallingConvention = CallingConvention.Cdecl)]
    private static extern IntPtr mv_core_version();

    [DllImport(DllName, CallingConvention = CallingConvention.Cdecl)]
    private static extern void mv_set_language([MarshalAs(UnmanagedType.LPUTF8Str)] string code);

    [DllImport(DllName, CallingConvention = CallingConvention.Cdecl)]
    private static extern IntPtr mv_inspect_file([MarshalAs(UnmanagedType.LPUTF8Str)] string path);

    [DllImport(DllName, CallingConvention = CallingConvention.Cdecl)]
    private static extern IntPtr mv_hex_rows([MarshalAs(UnmanagedType.LPUTF8Str)] string path, long startRow, int rowCount);

    [DllImport(DllName, CallingConvention = CallingConvention.Cdecl)]
    private static extern IntPtr mv_hex_search([MarshalAs(UnmanagedType.LPUTF8Str)] string path, [MarshalAs(UnmanagedType.LPUTF8Str)] string query, long startOffset);

    [DllImport(DllName, CallingConvention = CallingConvention.Cdecl)]
    private static extern IntPtr mv_hex_strings([MarshalAs(UnmanagedType.LPUTF8Str)] string path, int minLength, int maxResults);

    [DllImport(DllName, CallingConvention = CallingConvention.Cdecl)]
    private static extern IntPtr mv_binary_analyze([MarshalAs(UnmanagedType.LPUTF8Str)] string path);

    [DllImport(DllName, CallingConvention = CallingConvention.Cdecl)]
    private static extern IntPtr mv_binary_disasm([MarshalAs(UnmanagedType.LPUTF8Str)] string path, long startOffset, ulong baseVirtualAddress, [MarshalAs(UnmanagedType.LPUTF8Str)] string arch, int maxInstructions);

    [DllImport(DllName, CallingConvention = CallingConvention.Cdecl)]
    private static extern IntPtr mv_binary_data_inspector([MarshalAs(UnmanagedType.LPUTF8Str)] string path, long offset);

    [DllImport(DllName, CallingConvention = CallingConvention.Cdecl)]
    private static extern IntPtr mv_archive_list([MarshalAs(UnmanagedType.LPUTF8Str)] string path);

    [DllImport(DllName, CallingConvention = CallingConvention.Cdecl)]
    private static extern IntPtr mv_archive_extract_to_temp([MarshalAs(UnmanagedType.LPUTF8Str)] string archivePath, [MarshalAs(UnmanagedType.LPUTF8Str)] string entryPath);

    [DllImport(DllName, CallingConvention = CallingConvention.Cdecl)]
    private static extern IntPtr mv_folder_list([MarshalAs(UnmanagedType.LPUTF8Str)] string path, int maxEntries);

    [DllImport(DllName, CallingConvention = CallingConvention.Cdecl)]
    private static extern IntPtr mv_read_text_preview([MarshalAs(UnmanagedType.LPUTF8Str)] string path, int maxBytes);

    [DllImport(DllName, CallingConvention = CallingConvention.Cdecl)]
    private static extern IntPtr mv_parse_csv([MarshalAs(UnmanagedType.LPUTF8Str)] string path, int maxRows);

    [DllImport(DllName, CallingConvention = CallingConvention.Cdecl)]
    private static extern IntPtr mv_parse_office([MarshalAs(UnmanagedType.LPUTF8Str)] string path);

    [DllImport(DllName, CallingConvention = CallingConvention.Cdecl)]
    private static extern IntPtr mv_parse_epub([MarshalAs(UnmanagedType.LPUTF8Str)] string path);

    [DllImport(DllName, CallingConvention = CallingConvention.Cdecl)]
    private static extern IntPtr mv_parse_email([MarshalAs(UnmanagedType.LPUTF8Str)] string path);

    [DllImport(DllName, CallingConvention = CallingConvention.Cdecl)]
    private static extern IntPtr mv_parse_notebook([MarshalAs(UnmanagedType.LPUTF8Str)] string path);

    [DllImport(DllName, CallingConvention = CallingConvention.Cdecl)]
    private static extern IntPtr mv_parse_svg([MarshalAs(UnmanagedType.LPUTF8Str)] string path);

    [DllImport(DllName, CallingConvention = CallingConvention.Cdecl)]
    private static extern IntPtr mv_file_sha3_256([MarshalAs(UnmanagedType.LPUTF8Str)] string path);

    private static string ConsumeString(IntPtr ptr)
    {
        if (ptr == IntPtr.Zero) return string.Empty;
        try
        {
            return Marshal.PtrToStringUTF8(ptr) ?? string.Empty;
        }
        finally
        {
            mv_free_string(ptr);
        }
    }

    private static T? Deserialize<T>(string json) where T : class
    {
        if (string.IsNullOrWhiteSpace(json)) return null;
        try
        {
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.ValueKind == JsonValueKind.Object &&
                doc.RootElement.TryGetProperty("error", out _))
            {
                return null;
            }
            return JsonSerializer.Deserialize<T>(json, JsonOpts);
        }
        catch
        {
            return null;
        }
    }

    public static string GetCoreVersion() => ConsumeString(mv_core_version());
    public static void SetLanguage(string code) => mv_set_language(code);

    public static FileInspectionResult? InspectFile(string path) =>
        Deserialize<FileInspectionResult>(ConsumeString(mv_inspect_file(path)));

    public static HexPagePayload? GetHexRows(string path, long startRow, int rowCount = 128) =>
        Deserialize<HexPagePayload>(ConsumeString(mv_hex_rows(path, startRow, rowCount)));

    public static HexSearchPayload? SearchHex(string path, string query, long startOffset = 0) =>
        Deserialize<HexSearchPayload>(ConsumeString(mv_hex_search(path, query, startOffset)));

    public static List<ExtractedStringEntry> ExtractStrings(string path, int minLength = 5, int maxResults = 600) =>
        Deserialize<List<ExtractedStringEntry>>(ConsumeString(mv_hex_strings(path, minLength, maxResults))) ?? [];

    public static BinaryStructureInfo? AnalyzeBinary(string path) =>
        Deserialize<BinaryStructureInfo>(ConsumeString(mv_binary_analyze(path)));

    public static List<DisassemblyLine> Disassemble(string path, long startOffset, ulong baseVA, string arch = "arm64", int maxInstructions = 200) =>
        Deserialize<List<DisassemblyLine>>(ConsumeString(mv_binary_disasm(path, startOffset, baseVA, arch, maxInstructions))) ?? [];

    public static DataInspectorResult? InspectBytes(string path, long offset) =>
        Deserialize<DataInspectorResult>(ConsumeString(mv_binary_data_inspector(path, offset)));

    public static ArchiveListing? ListArchive(string path) =>
        Deserialize<ArchiveListing>(ConsumeString(mv_archive_list(path)));

    public static ExtractedFilePayload? ExtractArchiveEntryToTemp(string archivePath, string entryPath) =>
        Deserialize<ExtractedFilePayload>(ConsumeString(mv_archive_extract_to_temp(archivePath, entryPath)));

    public static FolderListing? ListFolder(string path, int maxEntries = 5000) =>
        Deserialize<FolderListing>(ConsumeString(mv_folder_list(path, maxEntries)));

    public static TextPreviewPayload? ReadTextPreview(string path, int maxBytes = 1024 * 1024) =>
        Deserialize<TextPreviewPayload>(ConsumeString(mv_read_text_preview(path, maxBytes)));

    public static CsvTable? ParseCsv(string path, int maxRows = 1500) =>
        Deserialize<CsvTable>(ConsumeString(mv_parse_csv(path, maxRows)));

    public static OfficeInspectionBundle? ParseOffice(string path) =>
        Deserialize<OfficeInspectionBundle>(ConsumeString(mv_parse_office(path)));

    public static EpubBook? ParseEpub(string path) =>
        Deserialize<EpubBook>(ConsumeString(mv_parse_epub(path)));

    public static ParsedEmail? ParseEmail(string path) =>
        Deserialize<ParsedEmail>(ConsumeString(mv_parse_email(path)));

    public static ParsedNotebook? ParseNotebook(string path) =>
        Deserialize<ParsedNotebook>(ConsumeString(mv_parse_notebook(path)));

    public static SvgDocumentInfo? ParseSvg(string path) =>
        Deserialize<SvgDocumentInfo>(ConsumeString(mv_parse_svg(path)));

    public static string ComputeFileSha3_256(string path) =>
        ConsumeString(mv_file_sha3_256(path));
}
