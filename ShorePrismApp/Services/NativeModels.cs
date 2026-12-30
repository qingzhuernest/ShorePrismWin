using System.Text.Json.Serialization;

namespace ShorePrismApp.Services;

public sealed record ErrorEnvelope(
    [property: JsonPropertyName("error")] string? Error
);

public sealed record FileInspectionResult(
    [property: JsonPropertyName("path")] string Path,
    [property: JsonPropertyName("fileName")] string FileName,
    [property: JsonPropertyName("fileExtension")] string FileExtension,
    [property: JsonPropertyName("fileSize")] long FileSize,
    [property: JsonPropertyName("formattedSize")] string FormattedSize,
    [property: JsonPropertyName("detectedFormatName")] string DetectedFormatName,
    [property: JsonPropertyName("mimeType")] string MimeType,
    [property: JsonPropertyName("magicSummary")] string MagicSummary,
    [property: JsonPropertyName("recommendedRoute")] string RecommendedRoute,
    [property: JsonPropertyName("availableRoutes")] List<string> AvailableRoutes,
    [property: JsonPropertyName("isBinary")] bool IsBinary,
    [property: JsonPropertyName("isDirectoryPackage")] bool IsDirectoryPackage,
    [property: JsonPropertyName("isZipContainer")] bool IsZipContainer
);

public sealed record HexRow(
    [property: JsonPropertyName("id")] long Id,
    [property: JsonPropertyName("offsetHex")] string OffsetHex,
    [property: JsonPropertyName("bytes")] List<byte> Bytes,
    [property: JsonPropertyName("hexColumns")] string HexColumns,
    [property: JsonPropertyName("asciiColumn")] string AsciiColumn
);

public sealed record HexPagePayload(
    [property: JsonPropertyName("fileSize")] long FileSize,
    [property: JsonPropertyName("totalRows")] long TotalRows,
    [property: JsonPropertyName("startRow")] long StartRow,
    [property: JsonPropertyName("rows")] List<HexRow> Rows
);

public sealed record HexSearchPayload(
    [property: JsonPropertyName("found")] bool Found,
    [property: JsonPropertyName("offset")] long Offset
);

public sealed record ExtractedStringEntry(
    [property: JsonPropertyName("id")] long Id,
    [property: JsonPropertyName("offsetHex")] string OffsetHex,
    [property: JsonPropertyName("text")] string Text
);

public sealed record KeyValueField(
    [property: JsonPropertyName("key")] string Key,
    [property: JsonPropertyName("value")] string Value
);

public sealed record BinarySectionInfo(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("segmentName")] string SegmentName,
    [property: JsonPropertyName("sectionName")] string SectionName,
    [property: JsonPropertyName("fileOffset")] long FileOffset,
    [property: JsonPropertyName("size")] long Size,
    [property: JsonPropertyName("virtualAddress")] ulong VirtualAddress,
    [property: JsonPropertyName("isExecutable")] bool IsExecutable
)
{
    public string DisplayName => string.IsNullOrEmpty(SegmentName) ? SectionName : $"{SegmentName},{SectionName}";
    public string OffsetHex => $"0x{FileOffset:X}";
    public string VirtualAddrHex => $"0x{VirtualAddress:X}";
    public string FlagsBadge => IsExecutable ? "EXEC" : "DATA";
}

public sealed record BinaryStructureInfo(
    [property: JsonPropertyName("formatName")] string FormatName,
    [property: JsonPropertyName("architecture")] string Architecture,
    [property: JsonPropertyName("fileType")] string FileType,
    [property: JsonPropertyName("endianness")] string Endianness,
    [property: JsonPropertyName("suggestedArch")] string SuggestedArch,
    [property: JsonPropertyName("codeSectionOffset")] long CodeSectionOffset,
    [property: JsonPropertyName("codeSectionSize")] long CodeSectionSize,
    [property: JsonPropertyName("codeVirtualAddress")] ulong CodeVirtualAddress,
    [property: JsonPropertyName("entropy")] double Entropy,
    [property: JsonPropertyName("entropyAssessment")] string EntropyAssessment,
    [property: JsonPropertyName("sections")] List<BinarySectionInfo> Sections,
    [property: JsonPropertyName("summaryFields")] List<KeyValueField> SummaryFields
);

public sealed record DisassemblyLine(
    [property: JsonPropertyName("id")] long Id,
    [property: JsonPropertyName("addressHex")] string AddressHex,
    [property: JsonPropertyName("bytesHex")] string BytesHex,
    [property: JsonPropertyName("mnemonic")] string Mnemonic,
    [property: JsonPropertyName("operands")] string Operands,
    [property: JsonPropertyName("comment")] string Comment,
    [property: JsonPropertyName("isBranch")] bool IsBranch
);

public sealed record DataInspectorResult(
    [property: JsonPropertyName("offset")] long Offset,
    [property: JsonPropertyName("byteCount")] int ByteCount,
    [property: JsonPropertyName("binaryBits")] string BinaryBits,
    [property: JsonPropertyName("int8Val")] string Int8Val,
    [property: JsonPropertyName("uint8Val")] string UInt8Val,
    [property: JsonPropertyName("int16LE")] string Int16LE,
    [property: JsonPropertyName("uint16LE")] string UInt16LE,
    [property: JsonPropertyName("int16BE")] string Int16BE,
    [property: JsonPropertyName("int32LE")] string Int32LE,
    [property: JsonPropertyName("uint32LE")] string UInt32LE,
    [property: JsonPropertyName("int32BE")] string Int32BE,
    [property: JsonPropertyName("int64LE")] string Int64LE,
    [property: JsonPropertyName("uint64LE")] string UInt64LE,
    [property: JsonPropertyName("float32LE")] string Float32LE,
    [property: JsonPropertyName("float64LE")] string Float64LE,
    [property: JsonPropertyName("utf8Preview")] string Utf8Preview,
    [property: JsonPropertyName("utf16LEPreview")] string Utf16LEPreview,
    [property: JsonPropertyName("unixTimestamp")] string? UnixTimestamp,
    [property: JsonPropertyName("arm64Instruction")] string Arm64Instruction,
    [property: JsonPropertyName("x86Instruction")] string X86Instruction
);

public sealed record ArchiveEntry(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("path")] string Path,
    [property: JsonPropertyName("isDirectory")] bool IsDirectory,
    [property: JsonPropertyName("compressedSize")] long CompressedSize,
    [property: JsonPropertyName("uncompressedSize")] long UncompressedSize,
    [property: JsonPropertyName("compressionMethod")] ushort CompressionMethod,
    [property: JsonPropertyName("dataOffset")] long DataOffset
)
{
    public string SizeDisplay => IsDirectory ? "<DIR>" : FormatBytes(UncompressedSize);
    public string IconGlyph => IsDirectory ? "\uE8B7" : "\uE8A5";

    private static string FormatBytes(long b)
    {
        if (b < 1024) return $"{b} B";
        if (b < 1024 * 1024) return $"{b / 1024.0:F1} KB";
        if (b < 1024L * 1024 * 1024) return $"{b / (1024.0 * 1024):F2} MB";
        return $"{b / (1024.0 * 1024 * 1024):F2} GB";
    }
}

public sealed record ArchiveListing(
    [property: JsonPropertyName("format")] string Format,
    [property: JsonPropertyName("entries")] List<ArchiveEntry> Entries,
    [property: JsonPropertyName("totalUncompressedBytes")] long TotalUncompressedBytes
);

public sealed record ExtractedFilePayload(
    [property: JsonPropertyName("tempPath")] string TempPath,
    [property: JsonPropertyName("byteCount")] int ByteCount
);

public sealed record FolderEntry(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("relativePath")] string RelativePath,
    [property: JsonPropertyName("fullPath")] string FullPath,
    [property: JsonPropertyName("isDirectory")] bool IsDirectory,
    [property: JsonPropertyName("fileSize")] long FileSize,
    [property: JsonPropertyName("formattedSize")] string FormattedSize
)
{
    public string IconGlyph => IsDirectory ? "\uE8B7" : "\uE8A5";
}

public sealed record FolderListing(
    [property: JsonPropertyName("rootPath")] string RootPath,
    [property: JsonPropertyName("entries")] List<FolderEntry> Entries,
    [property: JsonPropertyName("totalBytes")] long TotalBytes,
    [property: JsonPropertyName("fileCount")] int FileCount,
    [property: JsonPropertyName("directoryCount")] int DirectoryCount,
    [property: JsonPropertyName("isTruncated")] bool IsTruncated
);

public sealed record TextPreviewPayload(
    [property: JsonPropertyName("text")] string Text,
    [property: JsonPropertyName("encoding")] string Encoding,
    [property: JsonPropertyName("totalBytes")] long TotalBytes,
    [property: JsonPropertyName("isTruncated")] bool IsTruncated,
    [property: JsonPropertyName("lineCount")] int LineCount
);

public sealed record CsvTable(
    [property: JsonPropertyName("headers")] List<string> Headers,
    [property: JsonPropertyName("rows")] List<List<string>> Rows
);

public sealed record OfficeDocBlock(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("kind")] string Kind,
    [property: JsonPropertyName("level")] int Level,
    [property: JsonPropertyName("text")] string Text,
    [property: JsonPropertyName("isListItem")] bool IsListItem,
    [property: JsonPropertyName("rows")] List<List<string>>? Rows
);

public sealed record DocxDocument(
    [property: JsonPropertyName("blocks")] List<OfficeDocBlock> Blocks,
    [property: JsonPropertyName("wordCount")] int WordCount
);

public sealed record XlsxSheet(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("rows")] List<List<string>> Rows,
    [property: JsonPropertyName("columnCount")] int ColumnCount
);

public sealed record XlsxWorkbook(
    [property: JsonPropertyName("sheets")] List<XlsxSheet> Sheets
);

public sealed record PptxSlide(
    [property: JsonPropertyName("id")] int Id,
    [property: JsonPropertyName("index")] int Index,
    [property: JsonPropertyName("title")] string Title,
    [property: JsonPropertyName("bullets")] List<string> Bullets,
    [property: JsonPropertyName("notes")] string Notes
);

public sealed record PptxPresentation(
    [property: JsonPropertyName("slides")] List<PptxSlide> Slides
);

public sealed record OfficeInspectionBundle(
    [property: JsonPropertyName("kind")] string Kind,
    [property: JsonPropertyName("document")] DocxDocument? Document,
    [property: JsonPropertyName("workbook")] XlsxWorkbook? Workbook,
    [property: JsonPropertyName("presentation")] PptxPresentation? Presentation
);

public sealed record EpubChapter(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("index")] int Index,
    [property: JsonPropertyName("title")] string Title,
    [property: JsonPropertyName("href")] string Href,
    [property: JsonPropertyName("plainText")] string PlainText
);

public sealed record EpubBook(
    [property: JsonPropertyName("title")] string Title,
    [property: JsonPropertyName("author")] string Author,
    [property: JsonPropertyName("language")] string Language,
    [property: JsonPropertyName("chapters")] List<EpubChapter> Chapters
);

public sealed record EmailHeaderField(
    [property: JsonPropertyName("key")] string Key,
    [property: JsonPropertyName("value")] string Value
);

public sealed record EmailAttachmentSummary(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("filename")] string Filename,
    [property: JsonPropertyName("mimeType")] string MimeType,
    [property: JsonPropertyName("sizeBytes")] int SizeBytes
);

public sealed record ParsedEmail(
    [property: JsonPropertyName("subject")] string Subject,
    [property: JsonPropertyName("from")] string From,
    [property: JsonPropertyName("to")] string To,
    [property: JsonPropertyName("cc")] string Cc,
    [property: JsonPropertyName("date")] string Date,
    [property: JsonPropertyName("plainBody")] string PlainBody,
    [property: JsonPropertyName("htmlBody")] string? HtmlBody,
    [property: JsonPropertyName("attachments")] List<EmailAttachmentSummary> Attachments,
    [property: JsonPropertyName("rawHeaders")] List<EmailHeaderField> RawHeaders
);

public sealed record NotebookOutputItem(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("kind")] string Kind,
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("text")] string Text,
    [property: JsonPropertyName("mimeType")] string? MimeType,
    [property: JsonPropertyName("base64Data")] string? Base64Data
);

public sealed record NotebookCell(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("cellType")] string CellType,
    [property: JsonPropertyName("executionCount")] int? ExecutionCount,
    [property: JsonPropertyName("source")] string Source,
    [property: JsonPropertyName("outputs")] List<NotebookOutputItem> Outputs
);

public sealed record ParsedNotebook(
    [property: JsonPropertyName("kernelName")] string KernelName,
    [property: JsonPropertyName("language")] string Language,
    [property: JsonPropertyName("cells")] List<NotebookCell> Cells
);

public sealed record SvgNodeSummary(
    [property: JsonPropertyName("id")] string Id,
    [property: JsonPropertyName("tagName")] string TagName,
    [property: JsonPropertyName("elementID")] string? ElementId,
    [property: JsonPropertyName("depth")] int Depth,
    [property: JsonPropertyName("summary")] string Summary
);

public sealed record SvgDocumentInfo(
    [property: JsonPropertyName("width")] string? Width,
    [property: JsonPropertyName("height")] string? Height,
    [property: JsonPropertyName("viewBox")] string? ViewBox,
    [property: JsonPropertyName("aspectRatio")] double? AspectRatio,
    [property: JsonPropertyName("elementCount")] int ElementCount,
    [property: JsonPropertyName("pathCount")] int PathCount,
    [property: JsonPropertyName("groupCount")] int GroupCount,
    [property: JsonPropertyName("hasScripts")] bool HasScripts,
    [property: JsonPropertyName("hasExternalRefs")] bool HasExternalRefs,
    [property: JsonPropertyName("outlineNodes")] List<SvgNodeSummary> OutlineNodes,
    [property: JsonPropertyName("parseError")] string? ParseError
);
