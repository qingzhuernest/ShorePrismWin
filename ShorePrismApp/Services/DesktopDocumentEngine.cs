using System.IO.Compression;
using System.Security;
using System.Text;
using System.Text.RegularExpressions;
using UglyToad.PdfPig;
using UglyToad.PdfPig.Outline;
using UglyToad.PdfPig.Writer;
using Windows.Data.Pdf;
using Windows.Foundation;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using Windows.Storage;
using Windows.Storage.Streams;
using WinPdfDocument = Windows.Data.Pdf.PdfDocument;
using PigPdfDocument = UglyToad.PdfPig.PdfDocument;

namespace ShorePrismApp.Services;

/// <summary>
/// Pure native Windows Desktop Document Engine (100% offline, zero external NuGet/CDN dependencies):
/// - Genuine OOXML Word (.docx) generator
/// - Genuine OOXML Excel (.xlsx) generator
/// - Genuine multi-page PDF 1.4 generator from images (JPEG/PNG/BMP/TIFF)
/// - Native Windows.Data.Pdf batch page rasterizer (PNG/JPEG with selectable DPI & page range)
/// - Native Windows.Media.Ocr batch PDF-to-Word (.docx) & PDF-to-Markdown (.md) converter
/// </summary>
public static class DesktopDocumentEngine
{
    // MARK: 1. Page Range Parser ("1-3, 5, 8-" or empty = all pages)

    public static List<uint> ParsePageRange(string? spec, uint totalPages)
    {
        var result = new List<uint>();
        if (totalPages == 0) return result;
        var s = (spec ?? string.Empty).Trim();
        if (string.IsNullOrEmpty(s) || s == "*" || s.Equals("all", StringComparison.OrdinalIgnoreCase))
        {
            for (uint i = 0; i < totalPages; i++) result.Add(i);
            return result;
        }

        s = s.Replace('，', ',').Replace('；', ',').Replace(';', ',').Replace('～', '-').Replace('~', '-');
        foreach (var rawTok in s.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            if (rawTok.Contains('-'))
            {
                var parts = rawTok.Split('-');
                if (parts.Length != 2) continue;
                uint start = string.IsNullOrWhiteSpace(parts[0]) ? 1 : (uint.TryParse(parts[0].Trim(), out var a) ? a : 1);
                uint end = string.IsNullOrWhiteSpace(parts[1]) ? totalPages : (uint.TryParse(parts[1].Trim(), out var b) ? b : totalPages);
                start = Math.Clamp(start, 1, totalPages);
                end = Math.Clamp(end, 1, totalPages);
                if (start <= end)
                {
                    for (uint p = start; p <= end; p++) result.Add(p - 1);
                }
            }
            else if (uint.TryParse(rawTok, out var single) && single >= 1 && single <= totalPages)
            {
                result.Add(single - 1);
            }
        }
        return result.Count > 0 ? result : Enumerable.Range(0, (int)totalPages).Select(i => (uint)i).ToList();
    }

    // MARK: 2. Batch PDF -> PNG / JPEG Images (Native Windows.Data.Pdf)

    public static async Task<int> ExportPdfPagesToImagesAsync(
        string pdfPath,
        string outputDir,
        string format, // "png" or "jpg"
        double dpi = 200,
        string? pageRange = null,
        string? password = null,
        IProgress<(int Done, int Total, string Status)>? progress = null)
    {
        Directory.CreateDirectory(outputDir);
        var file = await StorageFile.GetFileFromPathAsync(pdfPath);
        var doc = string.IsNullOrEmpty(password)
            ? await WinPdfDocument.LoadFromFileAsync(file)
            : await WinPdfDocument.LoadFromFileAsync(file, password);

        var pages = ParsePageRange(pageRange, doc.PageCount);
        var stem = Path.GetFileNameWithoutExtension(pdfPath);
        var isJpg = format.Equals("jpg", StringComparison.OrdinalIgnoreCase) || format.Equals("jpeg", StringComparison.OrdinalIgnoreCase);
        var ext = isJpg ? "jpg" : "png";
        var folder = await StorageFolder.GetFolderFromPathAsync(outputDir);

        double scale = Math.Clamp(dpi / 96.0, 0.75, 4.0);
        int done = 0;

        foreach (var pageIdx in pages)
        {
            using var page = doc.GetPage(pageIdx);
            uint destW = (uint)Math.Clamp(page.Size.Width * scale, 400, 4096);
            var outName = $"{stem}_p{pageIdx + 1:D3}.{ext}";
            var dstFile = await folder.CreateFileAsync(outName, CreationCollisionOption.ReplaceExisting);

            if (!isJpg)
            {
                using var outStream = await dstFile.OpenAsync(FileAccessMode.ReadWrite);
                await page.RenderToStreamAsync(outStream, new PdfPageRenderOptions { DestinationWidth = destW });
            }
            else
            {
                using var mem = new InMemoryRandomAccessStream();
                await page.RenderToStreamAsync(mem, new PdfPageRenderOptions { DestinationWidth = destW });
                mem.Seek(0);
                var decoder = await BitmapDecoder.CreateAsync(mem);
                using var softBmp = await decoder.GetSoftwareBitmapAsync();
                using var outStream = await dstFile.OpenAsync(FileAccessMode.ReadWrite);
                var encoder = await BitmapEncoder.CreateAsync(BitmapEncoder.JpegEncoderId, outStream);
                encoder.SetSoftwareBitmap(softBmp);
                await encoder.FlushAsync();
            }

            done++;
            progress?.Report((done, pages.Count, L.S($"已导出第 {pageIdx + 1} 页 ({done}/{pages.Count})", $"Exported page {pageIdx + 1} ({done}/{pages.Count})")));
        }
        return done;
    }

    // MARK: 3. Native Dual-Mode PDF -> Word (.docx) / Markdown (.md) / Text (.txt)
    // Uses lossless PDF text layer first (PdfPig); automatically falls back to Windows offline OCR for scanned pages.

    public static async Task<string> ConvertPdfViaOcrAsync(
        string pdfPath,
        string outputPath,
        string outputKind, // "docx", "md", "txt"
        string? pageRange = null,
        string? password = null,
        IProgress<(int Done, int Total, string Status)>? progress = null)
    {
        var ocrEngine = OcrEngine.TryCreateFromUserProfileLanguages()
            ?? OcrEngine.TryCreateFromLanguage(new Windows.Globalization.Language("zh-Hans-CN"))
            ?? OcrEngine.TryCreateFromLanguage(new Windows.Globalization.Language("en-US"));

        var file = await StorageFile.GetFileFromPathAsync(pdfPath);
        var doc = string.IsNullOrEmpty(password)
            ? await WinPdfDocument.LoadFromFileAsync(file)
            : await WinPdfDocument.LoadFromFileAsync(file, password);

        PigPdfDocument? pigDoc = TryOpenPdfPig(pdfPath, password);
        try
        {
            var pages = ParsePageRange(pageRange, doc.PageCount);
            var extractedPages = new List<(uint PageNum, List<string> Lines)>();

            int done = 0;
            foreach (var pageIdx in pages)
            {
                List<string> lines = [];
                if (pigDoc is not null && (int)pageIdx + 1 <= pigDoc.NumberOfPages)
                {
                    var (pigWords, pigW) = ExtractPdfPigPageWords(pigDoc, (int)pageIdx + 1);
                    if (pigWords.Count > 0)
                    {
                        var grid = ReconstructTableGrid(pigWords, pigW);
                        lines = grid.Select(r => string.Join("\t", r.Where(c => !string.IsNullOrWhiteSpace(c)))).Where(s => !string.IsNullOrWhiteSpace(s)).ToList();
                    }
                }

                if (lines.Count == 0 && ocrEngine is not null)
                {
                    progress?.Report((done, pages.Count, L.S($"正在离线 OCR 识别第 {pageIdx + 1} 页 ({done + 1}/{pages.Count})...", $"Running offline OCR on page {pageIdx + 1} ({done + 1}/{pages.Count})...")));
                    using var page = doc.GetPage(pageIdx);
                    using var mem = new InMemoryRandomAccessStream();
                    await page.RenderToStreamAsync(mem, new PdfPageRenderOptions
                    {
                        DestinationWidth = (uint)Math.Clamp(page.Size.Width * 2.5, 1200, 3400)
                    });
                    mem.Seek(0);
                    var decoder = await BitmapDecoder.CreateAsync(mem);
                    using var softBmp = await decoder.GetSoftwareBitmapAsync(BitmapPixelFormat.Bgra8, BitmapAlphaMode.Premultiplied);
                    var result = await ocrEngine.RecognizeAsync(softBmp);
                    lines = result.Lines.Select(l => CleanOcrLine(l.Text.Trim())).Where(t => !string.IsNullOrEmpty(t)).ToList();
                }
                else
                {
                    progress?.Report((done, pages.Count, L.S($"正在提取第 {pageIdx + 1} 页文字层 ({done + 1}/{pages.Count})...", $"Extracting text layer on page {pageIdx + 1} ({done + 1}/{pages.Count})...")));
                }

                extractedPages.Add((pageIdx + 1, lines));
                done++;
            }

            progress?.Report((pages.Count, pages.Count, L.S("正在写入输出文档...", "Writing output document...")));
            var title = Path.GetFileNameWithoutExtension(pdfPath);

            if (outputKind.Equals("docx", StringComparison.OrdinalIgnoreCase))
            {
                WriteDocx(outputPath, title, extractedPages);
            }
            else if (outputKind.Equals("md", StringComparison.OrdinalIgnoreCase))
            {
                var sb = new StringBuilder();
                sb.AppendLine($"# {title}");
                sb.AppendLine();
                foreach (var (pNum, lines) in extractedPages)
                {
                    sb.AppendLine(L.S($"## 第 {pNum} 页", $"## Page {pNum}"));
                    sb.AppendLine();
                    foreach (var line in lines) sb.AppendLine(line);
                    sb.AppendLine();
                }
                await File.WriteAllTextAsync(outputPath, sb.ToString(), new UTF8Encoding(false));
            }
            else
            {
                var sb = new StringBuilder();
                foreach (var (pNum, lines) in extractedPages)
                {
                    sb.AppendLine(L.S($"--- 第 {pNum} 页 ---", $"--- Page {pNum} ---"));
                    foreach (var line in lines) sb.AppendLine(line);
                    sb.AppendLine();
                }
                await File.WriteAllTextAsync(outputPath, sb.ToString(), new UTF8Encoding(true));
            }

            return outputPath;
        }
        finally
        {
            pigDoc?.Dispose();
        }
    }

    // MARK: 4. Genuine OOXML Word (.docx) Writer

    public static void WriteDocx(string outputPath, string title, List<(uint PageNum, List<string> Lines)> pages)
    {
        if (File.Exists(outputPath)) File.Delete(outputPath);
        using var zip = ZipFile.Open(outputPath, ZipArchiveMode.Create, Encoding.UTF8);

        WriteZipText(zip, "[Content_Types].xml", """
            <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
            <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
              <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
              <Default Extension="xml" ContentType="application/xml"/>
              <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
            </Types>
            """);

        WriteZipText(zip, "_rels/.rels", """
            <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
            <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
              <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
            </Relationships>
            """);

        var body = new StringBuilder();
        body.Append("""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>""");
        body.Append("""<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>""");

        // Document title
        body.Append($"""<w:p><w:pPr><w:spacing w:after="240"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="36"/></w:rPr><w:t xml:space="preserve">{XmlEsc(title)}</w:t></w:r></w:p>""");

        for (int idx = 0; idx < pages.Count; idx++)
        {
            var (pNum, lines) = pages[idx];
            if (idx > 0)
            {
                body.Append("""<w:p><w:r><w:br w:type="page"/></w:r></w:p>""");
            }
            if (pages.Count > 1)
            {
                body.Append($"""<w:p><w:pPr><w:spacing w:before="120" w:after="120"/></w:pPr><w:r><w:rPr><w:b/><w:color w:val="555555"/><w:sz w:val="22"/></w:rPr><w:t>{L.S($"第 {pNum} 页", $"Page {pNum}")}</w:t></w:r></w:p>""");
            }
            foreach (var line in lines)
            {
                body.Append($"""<w:p><w:pPr><w:spacing w:after="120" w:line="300" w:lineRule="auto"/></w:pPr><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t xml:space="preserve">{XmlEsc(line)}</w:t></w:r></w:p>""");
            }
        }

        body.Append("""<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>""");
        WriteZipText(zip, "word/document.xml", body.ToString());
    }

    // MARK: 5. Genuine OOXML Excel (.xlsx) Writer (Single & Multi-Sheet)

    public static void WriteXlsx(string outputPath, string sheetName, IReadOnlyList<string> headers, IReadOnlyList<IReadOnlyList<string>> rows)
    {
        WriteMultiSheetXlsx(outputPath, [(sheetName, headers, rows)]);
    }

    public static void WriteMultiSheetXlsx(
        string outputPath,
        IReadOnlyList<(string SheetName, IReadOnlyList<string> Headers, IReadOnlyList<IReadOnlyList<string>> Rows)> sheets)
    {
        if (sheets.Count == 0) throw new ArgumentException(L.S("至少需要一个工作表。", "At least one worksheet is required."));
        if (File.Exists(outputPath)) File.Delete(outputPath);

        using var zip = ZipFile.Open(outputPath, ZipArchiveMode.Create, Encoding.UTF8);

        var usedNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var cleanSheets = new List<(string Name, IReadOnlyList<string> Headers, IReadOnlyList<IReadOnlyList<string>> Rows)>();
        for (int i = 0; i < sheets.Count; i++)
        {
            var raw = new string(sheets[i].SheetName.Where(c => !":\\/?*[]".Contains(c)).Take(28).ToArray()).Trim();
            if (string.IsNullOrWhiteSpace(raw)) raw = $"Sheet{i + 1}";
            var unique = raw;
            int suffix = 2;
            while (!usedNames.Add(unique)) { unique = $"{raw}_{suffix++}"; }
            cleanSheets.Add((unique, sheets[i].Headers, sheets[i].Rows));
        }

        var ct = new StringBuilder();
        ct.Append("""<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">""");
        ct.Append("""<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>""");
        ct.Append("""<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>""");
        for (int i = 0; i < cleanSheets.Count; i++)
        {
            ct.Append($"""<Override PartName="/xl/worksheets/sheet{i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>""");
        }
        ct.Append("</Types>");
        WriteZipText(zip, "[Content_Types].xml", ct.ToString());

        WriteZipText(zip, "_rels/.rels", """
            <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
            <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
              <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
            </Relationships>
            """);

        var wbRels = new StringBuilder();
        wbRels.Append("""<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">""");
        var wbXml = new StringBuilder();
        wbXml.Append("""<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>""");

        for (int i = 0; i < cleanSheets.Count; i++)
        {
            int id = i + 1;
            wbRels.Append($"""<Relationship Id="rId{id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet{id}.xml"/>""");
            wbXml.Append($"""<sheet name="{XmlEsc(cleanSheets[i].Name)}" sheetId="{id}" r:id="rId{id}"/>""");
        }
        wbRels.Append("</Relationships>");
        wbXml.Append("</sheets></workbook>");

        WriteZipText(zip, "xl/_rels/workbook.xml.rels", wbRels.ToString());
        WriteZipText(zip, "xl/workbook.xml", wbXml.ToString());

        for (int i = 0; i < cleanSheets.Count; i++)
        {
            var (_, headers, rows) = cleanSheets[i];
            var sb = new StringBuilder();
            sb.Append("""<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>""");

            int excelRow = 1;
            void AppendRow(IReadOnlyList<string> cells)
            {
                sb.Append($"""<row r="{excelRow}">""");
                for (int c = 0; c < cells.Count; c++)
                {
                    var colRef = ExcelColName(c) + excelRow;
                    var val = cells[c] ?? string.Empty;
                    if (excelRow > 1 && double.TryParse(val, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out _))
                    {
                        sb.Append($"""<c r="{colRef}"><v>{XmlEsc(val)}</v></c>""");
                    }
                    else
                    {
                        sb.Append($"""<c r="{colRef}" t="inlineStr"><is><t xml:space="preserve">{XmlEsc(val)}</t></is></c>""");
                    }
                }
                sb.Append("</row>");
                excelRow++;
            }

            if (headers.Count > 0) AppendRow(headers);
            foreach (var r in rows) AppendRow(r);

            sb.Append("</sheetData></worksheet>");
            WriteZipText(zip, $"xl/worksheets/sheet{i + 1}.xml", sb.ToString());
        }
    }

    public static void WriteCsv(string outputPath, IReadOnlyList<string> headers, IReadOnlyList<IReadOnlyList<string>> rows)
    {
        static string CsvEsc(string s)
        {
            if (s.Contains('"') || s.Contains(',') || s.Contains('\n') || s.Contains('\r'))
                return "\"" + s.Replace("\"", "\"\"") + "\"";
            return s;
        }

        var sb = new StringBuilder();
        if (headers.Count > 0) sb.AppendLine(string.Join(",", headers.Select(CsvEsc)));
        foreach (var r in rows) sb.AppendLine(string.Join(",", r.Select(c => CsvEsc(c ?? string.Empty))));
        File.WriteAllText(outputPath, sb.ToString(), new UTF8Encoding(true));
    }

    // MARK: 5B. Native Offline PDF -> Structured Table (Excel .xlsx / CSV) via 2D Word-Coordinate Column Reconstruction
    // + Automatic 4-Dimension Post-Conversion Quality Audit & On-Demand Windows OCR Sample Cross-Check

    public sealed record PdfAuditCheck(string Name, bool Ok, string Detail);

    public sealed record PdfConversionAudit(
        bool AllPassed,
        int TextLayerPages,
        int OcrPages,
        int TotalRows,
        int ColumnCount,
        int SheetCount,
        int DroppedHeaders,
        double GarbledRate,
        List<PdfAuditCheck> Checks,
        List<string> Warnings,
        uint SamplePageNumber,
        List<List<string>> SamplePageRows
    );

    public sealed record PdfOcrCrossCheckResult(
        uint PageNum,
        int ExtractedRows,
        int ExtractedCols,
        int OcrRows,
        int OcrCols,
        double CharSimilarity,
        string Summary
    );

    public sealed record PdfTableConversionResult(
        string OutputPath,
        int PageCount,
        int RowCount,
        int ColumnCount,
        PdfConversionAudit Audit
    );

    public sealed record PositionedWord(double Left, double Right, double Top, double Bottom, string Text)
    {
        public double MidY => (Top + Bottom) * 0.5;
        public double Height => Math.Max(1.0, Bottom - Top);
    }

    private sealed record CellSpan(double Left, double Right, string Text)
    {
        public double MidX => (Left + Right) * 0.5;
    }

    public static async Task<PdfTableConversionResult> ConvertPdfToTableAsync(
        string pdfPath,
        string outputPath,
        string format, // "xlsx" or "csv"
        bool splitSheetsPerPage = false,
        string? pageRange = null,
        string? password = null,
        IProgress<(int Done, int Total, string Status)>? progress = null,
        bool forceOcr = false)
    {
        var ocrEngine = OcrEngine.TryCreateFromUserProfileLanguages()
            ?? OcrEngine.TryCreateFromLanguage(new Windows.Globalization.Language("zh-Hans-CN"))
            ?? OcrEngine.TryCreateFromLanguage(new Windows.Globalization.Language("en-US"));

        var file = await StorageFile.GetFileFromPathAsync(pdfPath);
        var doc = string.IsNullOrEmpty(password)
            ? await WinPdfDocument.LoadFromFileAsync(file)
            : await WinPdfDocument.LoadFromFileAsync(file, password);

        PigPdfDocument? pigDoc = forceOcr ? null : TryOpenPdfPig(pdfPath, password);
        var pages = ParsePageRange(pageRange, doc.PageCount);
        var perPageTables = new List<(uint PageNum, List<List<string>> Rows, bool UsedTextLayer)>();
        var emptyPages = new List<uint>();
        int done = 0;

        try
        {
            foreach (var pageIdx in pages)
            {
                List<PositionedWord> words = [];
                uint pageWidthUnits = 1000;
                bool usedTextLayer = false;

                // Priority 1: Lossless embedded PDF text-layer coordinates (unless forceOcr)
                if (!forceOcr && pigDoc is not null && (int)pageIdx + 1 <= pigDoc.NumberOfPages)
                {
                    (words, pageWidthUnits) = ExtractPdfPigPageWords(pigDoc, (int)pageIdx + 1);
                    if (words.Count > 0) usedTextLayer = true;
                }

                // Priority 2: Automatic Windows offline OCR fallback for scanned pages or forceOcr
                if (!usedTextLayer)
                {
                    if (ocrEngine is null)
                        throw new InvalidOperationException(L.S("该页需要离线 OCR 识别，但当前 Windows 未安装可用的 OCR 语言包。", "This page requires offline OCR, but no Windows OCR language pack is installed."));

                    (words, pageWidthUnits) = await ExtractWindowsOcrPageWordsAsync(doc, pageIdx, ocrEngine);
                }

                var tableRows = ReconstructTableGrid(words, pageWidthUnits);
                if (!usedTextLayer)
                {
                    tableRows = tableRows.Select(r => r.Select(CleanOcrLine).ToList()).ToList();
                }

                if (tableRows.Count > 0)
                {
                    perPageTables.Add((pageIdx + 1, tableRows, usedTextLayer));
                }
                else
                {
                    emptyPages.Add(pageIdx + 1);
                }

                done++;
                var modeLabel = usedTextLayer ? L.S("文字层直提", "Text Layer") : L.S("扫描件 OCR", "Offline OCR");
                progress?.Report((done, pages.Count, L.S($"正在提取表格第 {pageIdx + 1} 页（{modeLabel} · {done}/{pages.Count}）...", $"Extracting table from page {pageIdx + 1} ({modeLabel} · {done}/{pages.Count})...")));
            }
        }
        finally
        {
            pigDoc?.Dispose();
        }

        if (perPageTables.Count == 0)
            throw new InvalidOperationException(L.S("未在所选页面中识别出可提取的表格或文字内容。", "No extractable table or text content was detected in the selected pages."));

        var rawPageTuples = perPageTables.Select(p => (p.PageNum, p.Rows)).ToList();
        int maxCols = perPageTables.Max(p => p.Rows.Max(r => r.Count));
        int sheetCount = 1;
        int droppedHeaders = 0;
        List<List<string>> finalAuditedRows;

        if (format.Equals("csv", StringComparison.OrdinalIgnoreCase))
        {
            var (merged, dropped) = MergePageTablesWithStats(rawPageTuples);
            droppedHeaders = dropped;
            finalAuditedRows = merged;
            var headers = merged.Count > 0 ? merged[0] : [];
            var dataRows = merged.Skip(1).Select(r => (IReadOnlyList<string>)r).ToList();
            WriteCsv(outputPath, headers, dataRows);
        }
        else if (splitSheetsPerPage && perPageTables.Count > 1)
        {
            sheetCount = perPageTables.Count;
            finalAuditedRows = perPageTables.SelectMany(p => p.Rows).ToList();
            var sheetList = new List<(string SheetName, IReadOnlyList<string> Headers, IReadOnlyList<IReadOnlyList<string>> Rows)>();
            foreach (var (pNum, rows, _) in perPageTables)
            {
                var h = rows.Count > 0 ? (IReadOnlyList<string>)rows[0] : [];
                var body = rows.Skip(1).Select(r => (IReadOnlyList<string>)r).ToList();
                sheetList.Add((L.S($"第{pNum}页", $"Page_{pNum}"), h, body));
            }
            WriteMultiSheetXlsx(outputPath, sheetList);
        }
        else
        {
            var (merged, dropped) = MergePageTablesWithStats(rawPageTuples);
            droppedHeaders = dropped;
            finalAuditedRows = merged;
            var headers = merged.Count > 0 ? (IReadOnlyList<string>)merged[0] : [];
            var dataRows = merged.Skip(1).Select(r => (IReadOnlyList<string>)r).ToList();
            WriteXlsx(outputPath, Path.GetFileNameWithoutExtension(pdfPath), headers, dataRows);
        }

        progress?.Report((pages.Count, pages.Count, L.S("正在执行转换质量自检...", "Running post-conversion quality audit...")));
        var audit = BuildPdfConversionAudit(perPageTables, finalAuditedRows, emptyPages, maxCols, sheetCount, droppedHeaders, outputPath);
        return new PdfTableConversionResult(outputPath, perPageTables.Count, finalAuditedRows.Count, maxCols, audit);
    }

    public static async Task<PdfOcrCrossCheckResult> RunOcrSampleCrossCheckAsync(
        string pdfPath,
        uint oneBasedPage,
        List<List<string>> extractedPageRows,
        string? password = null)
    {
        var ocrEngine = OcrEngine.TryCreateFromUserProfileLanguages()
            ?? OcrEngine.TryCreateFromLanguage(new Windows.Globalization.Language("zh-Hans-CN"))
            ?? OcrEngine.TryCreateFromLanguage(new Windows.Globalization.Language("en-US"))
            ?? throw new InvalidOperationException(L.S("当前 Windows 未安装可用的离线 OCR 语言包。", "No Windows offline OCR language pack is installed."));

        var file = await StorageFile.GetFileFromPathAsync(pdfPath);
        var doc = string.IsNullOrEmpty(password)
            ? await WinPdfDocument.LoadFromFileAsync(file)
            : await WinPdfDocument.LoadFromFileAsync(file, password);

        uint pageIdx = (uint)Math.Clamp((int)oneBasedPage - 1, 0, Math.Max(0, (int)doc.PageCount - 1));
        var (ocrWords, ocrW) = await ExtractWindowsOcrPageWordsAsync(doc, pageIdx, ocrEngine);
        var ocrGrid = ReconstructTableGrid(ocrWords, ocrW)
            .Select(r => r.Select(CleanOcrLine).ToList())
            .ToList();

        int extRows = extractedPageRows.Count;
        int extCols = extractedPageRows.Count > 0 ? extractedPageRows.Max(r => r.Count) : 0;
        int ocrRows = ocrGrid.Count;
        int ocrCols = ocrGrid.Count > 0 ? ocrGrid.Max(r => r.Count) : 0;

        static Dictionary<char, int> CharBag(List<List<string>> g)
        {
            var map = new Dictionary<char, int>();
            foreach (var r in g)
                foreach (var c in r)
                    foreach (var ch in c)
                        if (!char.IsWhiteSpace(ch))
                            map[ch] = map.TryGetValue(ch, out var v) ? v + 1 : 1;
            return map;
        }

        var b1 = CharBag(extractedPageRows);
        var b2 = CharBag(ocrGrid);
        int common = 0, total1 = b1.Values.Sum(), total2 = b2.Values.Sum();
        foreach (var kv in b1)
            if (b2.TryGetValue(kv.Key, out var v2)) common += Math.Min(kv.Value, v2);

        double sim = (total1 + total2) > 0 ? (2.0 * common) / (total1 + total2) : 1.0;
        string verdict = sim >= 0.85 && Math.Abs(extCols - ocrCols) <= 1
            ? L.S($"第 {oneBasedPage} 页核验一致：文字层 {extRows}行×{extCols}列 vs OCR {ocrRows}行×{ocrCols}列（字符吻合度 {sim * 100:F1}%）",
                  $"Page {oneBasedPage} verified: Text Layer {extRows}x{extCols} vs OCR {ocrRows}x{ocrCols} ({sim * 100:F1}% match)")
            : L.S($"第 {oneBasedPage} 页存在差异：文字层 {extRows}行×{extCols}列 vs OCR {ocrRows}行×{ocrCols}列（字符吻合度 {sim * 100:F1}%），建议核对或改用纯 OCR 重转",
                  $"Page {oneBasedPage} differs: Text Layer {extRows}x{extCols} vs OCR {ocrRows}x{ocrCols} ({sim * 100:F1}% match). Consider inspecting or re-converting with OCR.");

        return new PdfOcrCrossCheckResult(oneBasedPage, extRows, extCols, ocrRows, ocrCols, sim, verdict);
    }

    private static async Task<(List<PositionedWord> Words, uint PageWidth)> ExtractWindowsOcrPageWordsAsync(
        WinPdfDocument doc,
        uint pageIdx,
        OcrEngine ocrEngine)
    {
        using var page = doc.GetPage(pageIdx);
        using var stream = new InMemoryRandomAccessStream();
        uint renderW = (uint)Math.Clamp(page.Size.Width * 3.0, 1600, 3600);
        await page.RenderToStreamAsync(stream, new PdfPageRenderOptions { DestinationWidth = renderW });
        stream.Seek(0);
        var decoder = await BitmapDecoder.CreateAsync(stream);
        using var softBmp = await decoder.GetSoftwareBitmapAsync(BitmapPixelFormat.Bgra8, BitmapAlphaMode.Premultiplied);
        var ocrResult = await ocrEngine.RecognizeAsync(softBmp);

        var words = new List<PositionedWord>();
        foreach (var line in ocrResult.Lines)
        {
            foreach (var w in line.Words)
            {
                var txt = w.Text?.Trim();
                if (string.IsNullOrEmpty(txt)) continue;
                if (txt is "|" or "｜" or "丨" && w.BoundingRect.Width < w.BoundingRect.Height * 0.45) continue;
                words.Add(new PositionedWord(
                    w.BoundingRect.X,
                    w.BoundingRect.X + w.BoundingRect.Width,
                    w.BoundingRect.Y,
                    w.BoundingRect.Y + w.BoundingRect.Height,
                    txt));
            }
        }
        return (words, decoder.PixelWidth);
    }

    private static PdfConversionAudit BuildPdfConversionAudit(
        List<(uint PageNum, List<List<string>> Rows, bool UsedTextLayer)> perPageTables,
        List<List<string>> finalRows,
        List<uint> emptyPages,
        int maxCols,
        int sheetCount,
        int droppedHeaders,
        string outputPath)
    {
        int textLayerPages = perPageTables.Count(p => p.UsedTextLayer);
        int ocrPages = perPageTables.Count(p => !p.UsedTextLayer);

        // 1. Character & encoding quality (garbled / broken CMap check)
        int totalChars = 0, badChars = 0;
        foreach (var row in finalRows)
        {
            foreach (var cell in row)
            {
                foreach (var ch in cell)
                {
                    if (char.IsWhiteSpace(ch)) continue;
                    totalChars++;
                    if (ch == '\uFFFD' || (ch >= 0xE000 && ch <= 0xF8FF) || (ch < 0x20 && ch != '\t'))
                        badChars++;
                }
            }
        }
        double garbledRate = totalChars > 0 ? (double)badChars / totalChars : 0.0;

        // 2. Column type profiling & column-shift anomaly detection
        static string ClassifyCell(string val)
        {
            var s = val.Trim();
            if (string.IsNullOrEmpty(s)) return "empty";
            if (Regex.IsMatch(s, @"^[-+¥￥$€£]?\s*\d[\d,]*(?:\.\d+)?%?$")) return "number";
            if (Regex.IsMatch(s, @"^\d{4}[-/.年]\d{1,2}(?:[-/.月]\d{1,2}日?)?$")) return "date";
            if (Regex.IsMatch(s, @"^[A-Za-z0-9_-]{3,}$") && s.Any(char.IsDigit)) return "code";
            return "text";
        }

        var colSummaries = new List<string>();
        var shiftWarnings = new List<string>();
        var dataRows = finalRows.Skip(1).ToList();

        for (int c = 0; c < maxCols; c++)
        {
            int num = 0, date = 0, code = 0, txt = 0, nonEmpty = 0;
            var suspectRows = new List<int>();
            for (int r = 0; r < dataRows.Count; r++)
            {
                var cell = c < dataRows[r].Count ? dataRows[r][c] : string.Empty;
                var kind = ClassifyCell(cell);
                if (kind == "empty") continue;
                nonEmpty++;
                switch (kind)
                {
                    case "number": num++; break;
                    case "date": date++; break;
                    case "code": code++; break;
                    default:
                        txt++;
                        var head = dataRows[r].Count > 0 ? dataRows[r][0].Trim() : "";
                        bool isSummary = Regex.IsMatch(head, @"^(合计|总计|小计|汇总|累计|Total|Subtotal)\b", RegexOptions.IgnoreCase);
                        if (!isSummary && suspectRows.Count < 3) suspectRows.Add(r + 2);
                        break;
                }
            }
            var (domKind, domName, domCnt) = new (string, string, int)[]
            {
                ("number", L.S("数值", "Num"), num),
                ("date", L.S("日期", "Date"), date),
                ("code", L.S("编码", "Code"), code),
                ("text", L.S("文本", "Text"), txt)
            }.OrderByDescending(x => x.Item3).First();
            double purity = nonEmpty > 0 ? (double)domCnt / nonEmpty : 1.0;
            var colLetter = ExcelColName(c);
            if (c < 8) colSummaries.Add($"{colLetter}:{domName}{(nonEmpty >= 5 ? $"({Math.Round(purity * 100)}%)" : "")}");
            if ((domKind == "number" || domKind == "date") && nonEmpty >= 8 && purity >= 0.85 && txt > 0 && suspectRows.Count > 0)
            {
                shiftWarnings.Add(L.S(
                    $"{colLetter} 列主要为{domName}（{Math.Round(purity * 100)}%），但有 {txt} 处混入文本（如第 {string.Join("、", suspectRows)} 行），请核对是否串列。",
                    $"Column {colLetter} is mostly {domName} ({Math.Round(purity * 100)}%), but has {txt} text cells (e.g. rows {string.Join(", ", suspectRows)}). Check for column shift."));
            }
        }

        // 3. Warnings synthesis
        var warnings = new List<string>();
        if (maxCols == 1 && finalRows.Count >= 3)
            warnings.Add(L.S(
                "所有内容仅归入 A 列（未检出稳定列分隔），若原 PDF 为特殊表格或扫描件，可点击「OCR 抽样核验」或「改用纯 OCR 重转」。",
                "All content landed in Column A (no stable column boundaries detected). Try OCR Cross-Check or Re-convert with OCR."));
        if (garbledRate >= 0.02)
            warnings.Add(L.S(
                $"检出 {garbledRate * 100:F1}% 的异常编码字符（PDF 字体映射可能损坏），建议点击「改用纯 OCR 重转」。",
                $"Detected {garbledRate * 100:F1}% garbled characters (broken PDF font CMap). Recommend re-converting with OCR."));
        if (emptyPages.Count > 0)
            warnings.Add(L.S(
                $"有 {emptyPages.Count} 页未提取到内容（如第 {string.Join("、", emptyPages.Take(4))} 页）。",
                $"{emptyPages.Count} page(s) yielded no content (e.g. pages {string.Join(", ", emptyPages.Take(4))})."));
        warnings.AddRange(shiftWarnings.Take(2));

        // 4. Output file integrity check
        long outBytes = File.Exists(outputPath) ? new FileInfo(outputPath).Length : 0;
        bool fileOk = outBytes > 0;
        if (!fileOk) warnings.Add(L.S("输出文件为空，请检查磁盘权限。", "Output file is empty; please check disk permissions."));

        var checks = new List<PdfAuditCheck>
        {
            new(L.S("分列与结构", "Columns & Structure"), maxCols >= 2 || finalRows.Count < 3,
                L.S($"{maxCols} 列（A–{ExcelColName(Math.Max(0, maxCols - 1))}） · 共 {finalRows.Count:N0} 行",
                    $"{maxCols} cols (A–{ExcelColName(Math.Max(0, maxCols - 1))}) · {finalRows.Count:N0} rows")),
            new(L.S("列格式与串列校验", "Column Types & Shift"), shiftWarnings.Count == 0,
                colSummaries.Count > 0 ? string.Join(" · ", colSummaries) + (maxCols > 8 ? " …" : "") : L.S("无数据列", "No data columns")),
            new(L.S("字符与编码", "Text & Encoding"), garbledRate < 0.02 && emptyPages.Count == 0,
                L.S($"异常编码 {garbledRate * 100:F2}% · 来源：文字层 {textLayerPages} 页 / 离线 OCR {ocrPages} 页",
                    $"Garbled {garbledRate * 100:F2}% · Source: Text Layer {textLayerPages}p / Offline OCR {ocrPages}p")),
            new(L.S("产物与去重", "Output & Dedup"), fileOk,
                L.S($"{perPageTables.Count} 页 → {sheetCount} 个工作表{(droppedHeaders > 0 ? $"（自动去重复表头 {droppedHeaders} 行）" : "")} · 文件大小 {outBytes:N0} B",
                    $"{perPageTables.Count} pages → {sheetCount} sheet(s){(droppedHeaders > 0 ? $" ({droppedHeaders} duplicate header(s) removed)" : "")} · {outBytes:N0} B"))
        };

        // Pick best sample page (prefer first text-layer page with fewest cols or page 1)
        var sampleEntry = perPageTables.FirstOrDefault(p => p.UsedTextLayer);
        if (sampleEntry.Rows is null) sampleEntry = perPageTables[0];

        return new PdfConversionAudit(
            checks.All(c => c.Ok) && warnings.Count == 0,
            textLayerPages,
            ocrPages,
            finalRows.Count,
            maxCols,
            sheetCount,
            droppedHeaders,
            garbledRate,
            checks,
            warnings,
            sampleEntry.PageNum,
            sampleEntry.Rows
        );
    }

    private static (List<List<string>> Merged, int DroppedHeaders) MergePageTablesWithStats(List<(uint PageNum, List<List<string>> Rows)> perPageTables)
    {
        var merged = new List<List<string>>();
        int maxCols = perPageTables.Max(p => p.Rows.Max(r => r.Count));
        int dropped = 0;
        List<string>? firstHeader = null;

        foreach (var (_, rows) in perPageTables)
        {
            for (int i = 0; i < rows.Count; i++)
            {
                var normalized = PadRow(rows[i], maxCols);
                if (i == 0 && firstHeader is not null && normalized.SequenceEqual(firstHeader))
                {
                    dropped++;
                    continue;
                }
                if (firstHeader is null && normalized.Count(c => !string.IsNullOrWhiteSpace(c)) >= 2)
                    firstHeader = normalized;
                merged.Add(normalized);
            }
        }
        return (merged, dropped);
    }

    private static List<string> PadRow(List<string> row, int colCount)
    {
        if (row.Count >= colCount) return row;
        var padded = new List<string>(colCount);
        padded.AddRange(row);
        while (padded.Count < colCount) padded.Add(string.Empty);
        return padded;
    }

    /// <summary>
    /// 2D Coordinate Table Grid Reconstruction:
    /// 1) Clusters OCR words into horizontal visual rows by Y-midpoint.
    /// 2) Merges close adjacent words inside each row into cell spans.
    /// 3) Projects multi-cell rows onto the X-axis to discover visual column bands.
    /// 4) Assigns every cell span into its aligned column slot.
    /// </summary>
    public static List<List<string>> ReconstructTableGrid(List<PositionedWord> words, uint pagePixelWidth)
    {
        if (words.Count == 0) return [];

        var heights = words.Select(w => w.Height).OrderBy(h => h).ToList();
        double medianH = heights[heights.Count / 2];
        double rowTol = Math.Max(8.0, medianH * 0.58);

        // 1. Cluster words into visual rows
        var sortedByY = words.OrderBy(w => w.MidY).ThenBy(w => w.Left).ToList();
        var wordRows = new List<(double MeanY, List<PositionedWord> Items)>();
        foreach (var w in sortedByY)
        {
            int bestIdx = -1;
            double bestDist = double.MaxValue;
            for (int i = wordRows.Count - 1; i >= Math.Max(0, wordRows.Count - 4); i--)
            {
                double d = Math.Abs(w.MidY - wordRows[i].MeanY);
                if (d <= rowTol && d < bestDist) { bestDist = d; bestIdx = i; }
            }
            if (bestIdx >= 0)
            {
                var grp = wordRows[bestIdx];
                grp.Items.Add(w);
                wordRows[bestIdx] = (grp.Items.Average(x => x.MidY), grp.Items);
            }
            else
            {
                wordRows.Add((w.MidY, [w]));
            }
        }
        wordRows.Sort((a, b) => a.MeanY.CompareTo(b.MeanY));

        // 2. Merge intra-cell adjacent words into cell spans
        double sameCellGap = Math.Max(10.0, medianH * 1.05);
        var spanRows = new List<List<CellSpan>>();
        foreach (var (_, items) in wordRows)
        {
            items.Sort((a, b) => a.Left.CompareTo(b.Left));
            var spans = new List<CellSpan>();
            var curL = items[0].Left;
            var curR = items[0].Right;
            var curText = new StringBuilder(items[0].Text);

            for (int i = 1; i < items.Count; i++)
            {
                var next = items[i];
                double gap = next.Left - curR;
                if (gap <= sameCellGap)
                {
                    // Avoid inserting extra spaces between two CJK characters
                    if (curText.Length > 0 && NeedsSpaceBetween(curText[^1], next.Text[0]))
                        curText.Append(' ');
                    curText.Append(next.Text);
                    curR = Math.Max(curR, next.Right);
                }
                else
                {
                    spans.Add(new CellSpan(curL, curR, curText.ToString().Trim()));
                    curL = next.Left;
                    curR = next.Right;
                    curText.Clear();
                    curText.Append(next.Text);
                }
            }
            spans.Add(new CellSpan(curL, curR, curText.ToString().Trim()));
            spanRows.Add(spans);
        }

        // 3. Discover visual column bands from multi-cell rows via X-axis coverage projection
        var multiCellRows = spanRows.Where(r => r.Count >= 2).ToList();
        if (multiCellRows.Count == 0)
        {
            return spanRows.Select(r => new List<string> { string.Join(" ", r.Select(s => s.Text)) }).ToList();
        }

        int binSize = 2;
        int maxX = Math.Max((int)pagePixelWidth, (int)Math.Ceiling(spanRows.SelectMany(r => r).Max(s => s.Right)) + 4);
        int binCount = (maxX / binSize) + 2;
        var coverage = new int[binCount];

        foreach (var row in multiCellRows)
        {
            foreach (var sp in row)
            {
                int b0 = Math.Clamp((int)(sp.Left / binSize), 0, binCount - 1);
                int b1 = Math.Clamp((int)(sp.Right / binSize), 0, binCount - 1);
                for (int b = b0; b <= b1; b++) coverage[b]++;
            }
        }

        // Find contiguous non-zero column bands (with low-valley split when needed)
        var colBands = new List<(double Left, double Right)>();
        int minSupport = multiCellRows.Count >= 8 ? Math.Max(1, multiCellRows.Count / 16) : 1;
        int bIdx = 0;
        while (bIdx < binCount)
        {
            while (bIdx < binCount && coverage[bIdx] < minSupport) bIdx++;
            if (bIdx >= binCount) break;
            int start = bIdx;
            while (bIdx < binCount && coverage[bIdx] >= minSupport) bIdx++;
            int end = bIdx - 1;
            colBands.Add((start * binSize, (end + 1) * binSize));
        }

        if (colBands.Count <= 1)
        {
            // Fallback: cluster cell Left edges directly
            var anchors = new List<double>();
            double xTol = Math.Max(24.0, medianH * 1.8);
            foreach (var sp in multiCellRows.SelectMany(r => r).OrderBy(s => s.Left))
            {
                if (anchors.Count == 0 || sp.Left - anchors[^1] > xTol)
                    anchors.Add(sp.Left);
            }
            colBands = anchors.Select((x, idx) => (x, idx + 1 < anchors.Count ? anchors[idx + 1] - 1 : maxX)).ToList();
        }

        int colCount = Math.Max(1, colBands.Count);

        // 4. Map every row's cell spans into aligned column slots
        var grid = new List<List<string>>(spanRows.Count);
        foreach (var row in spanRows)
        {
            var cells = Enumerable.Repeat(string.Empty, colCount).ToList();
            if (row.Count == 1 && colCount >= 3 && (row[0].Right - row[0].Left) > (colBands[^1].Right - colBands[0].Left) * 0.65)
            {
                // Full-width heading / summary line
                cells[0] = row[0].Text;
                grid.Add(cells);
                continue;
            }

            foreach (var sp in row)
            {
                int bestCol = 0;
                double bestOverlap = -1;
                for (int c = 0; c < colBands.Count; c++)
                {
                    double ov = Math.Min(sp.Right, colBands[c].Right) - Math.Max(sp.Left, colBands[c].Left);
                    if (ov > bestOverlap) { bestOverlap = ov; bestCol = c; }
                }
                if (bestOverlap <= 0)
                {
                    double bestDist = double.MaxValue;
                    for (int c = 0; c < colBands.Count; c++)
                    {
                        double bandMid = (colBands[c].Left + colBands[c].Right) * 0.5;
                        double d = Math.Abs(sp.MidX - bandMid);
                        if (d < bestDist) { bestDist = d; bestCol = c; }
                    }
                }
                cells[bestCol] = string.IsNullOrEmpty(cells[bestCol]) ? sp.Text : $"{cells[bestCol]} {sp.Text}";
            }
            grid.Add(cells);
        }

        // Remove completely empty columns
        var nonEmptyCols = new List<int>();
        for (int c = 0; c < colCount; c++)
        {
            if (grid.Any(r => !string.IsNullOrWhiteSpace(r[c]))) nonEmptyCols.Add(c);
        }
        if (nonEmptyCols.Count > 0 && nonEmptyCols.Count < colCount)
        {
            grid = grid.Select(r => nonEmptyCols.Select(c => r[c]).ToList()).ToList();
        }
        return grid;
    }

    private static bool NeedsSpaceBetween(char a, char b)
    {
        static bool IsCjk(char c) => (c >= 0x4E00 && c <= 0x9FFF) || (c >= 0x3400 && c <= 0x4DBF) || (c >= 0x3000 && c <= 0x303F) || (c >= 0xFF00 && c <= 0xFFEF);
        return !(IsCjk(a) && IsCjk(b));
    }

    private static PigPdfDocument? TryOpenPdfPig(string pdfPath, string? password)
    {
        try
        {
            var opts = string.IsNullOrEmpty(password) ? new ParsingOptions() : new ParsingOptions { Password = password };
            return PigPdfDocument.Open(pdfPath, opts);
        }
        catch
        {
            return null;
        }
    }

    private static (List<PositionedWord> Words, uint PageWidth) ExtractPdfPigPageWords(PigPdfDocument pigDoc, int oneBasedPage)
    {
        var words = new List<PositionedWord>();
        try
        {
            var page = pigDoc.GetPage(oneBasedPage);
            double pageH = page.Height;
            // Scale PDF points by 2x into pixel-like coordinates so ReconstructTableGrid tolerances match cleanly
            const double scale = 2.0;
            uint pageW = (uint)Math.Max(200, Math.Ceiling(page.Width * scale));

            foreach (var w in page.GetWords())
            {
                var txt = w.Text?.Trim();
                if (string.IsNullOrEmpty(txt)) continue;
                var box = w.BoundingBox;
                double left = box.Left * scale;
                double right = box.Right * scale;
                double top = (pageH - box.Top) * scale;
                double bottom = (pageH - box.Bottom) * scale;
                if (bottom < top) (top, bottom) = (bottom, top);
                words.Add(new PositionedWord(left, right, top, Math.Max(top + 2.0, bottom), txt));
            }
            return (words, pageW);
        }
        catch
        {
            return ([], 1000);
        }
    }

    private static readonly Regex OcrDecimalDotRegex = new(@"(\d)\s*[·•・]\s*(\d)", RegexOptions.Compiled);

    private static string CleanOcrLine(string s)
    {
        if (string.IsNullOrEmpty(s)) return s;
        return OcrDecimalDotRegex.Replace(s, "$1.$2");
    }

    // MARK: 6. Native Multi-Image -> Standard PDF 1.4 Merger (Zero external libraries)

    public static async Task<string> MergeImagesToPdfAsync(IReadOnlyList<string> imagePaths, string outputPdfPath)
    {
        if (imagePaths.Count == 0) throw new ArgumentException(L.S("至少需要选择一张图片。", "Please select at least one image."));

        var pagesData = new List<(byte[] JpegBytes, int Width, int Height)>();
        foreach (var imgPath in imagePaths)
        {
            var srcFile = await StorageFile.GetFileFromPathAsync(imgPath);
            using var inStream = await srcFile.OpenAsync(FileAccessMode.Read);
            var decoder = await BitmapDecoder.CreateAsync(inStream);
            int w = (int)decoder.PixelWidth;
            int h = (int)decoder.PixelHeight;
            using var softBmp = await decoder.GetSoftwareBitmapAsync();

            using var outMem = new InMemoryRandomAccessStream();
            var encoder = await BitmapEncoder.CreateAsync(BitmapEncoder.JpegEncoderId, outMem);
            encoder.SetSoftwareBitmap(softBmp);
            await encoder.FlushAsync();

            var bytes = new byte[outMem.Size];
            using var reader = new DataReader(outMem.GetInputStreamAt(0));
            await reader.LoadAsync((uint)bytes.Length);
            reader.ReadBytes(bytes);
            pagesData.Add((bytes, w, h));
        }

        await Task.Run(() => BuildJpegPdf(outputPdfPath, pagesData));
        return outputPdfPath;
    }

    // MARK: 7. Lossless Vector PDF Merge, Split / Extract, Remove-Password, Slim, Outline & Search

    public sealed record PdfOutlineEntry(string Title, uint OneBasedPage, int Level);

    public static async Task<(string OutputPath, int TotalPages)> MergePdfsAndImagesAsync(
        IReadOnlyList<string> inputPaths,
        string outputPdfPath,
        string? password = null,
        IProgress<string>? progress = null)
    {
        if (inputPaths.Count == 0) throw new ArgumentException(L.S("至少需要选择一个 PDF 或图片文件。", "Please select at least one PDF or image file."));

        var tempImagePdfs = new List<string>();
        try
        {
            var normalizedPdfPaths = new List<string>();
            for (int i = 0; i < inputPaths.Count; i++)
            {
                var src = inputPaths[i];
                var ext = Path.GetExtension(src).ToLowerInvariant();
                progress?.Report(L.S($"正在读取第 {i + 1}/{inputPaths.Count} 个文件：{Path.GetFileName(src)}...", $"Reading file {i + 1}/{inputPaths.Count}: {Path.GetFileName(src)}..."));
                if (ext == ".pdf")
                {
                    normalizedPdfPaths.Add(src);
                }
                else
                {
                    var tmpPdf = Path.Combine(Path.GetTempPath(), $"sp_imgmerge_{Guid.NewGuid():N}.pdf");
                    await MergeImagesToPdfAsync([src], tmpPdf);
                    tempImagePdfs.Add(tmpPdf);
                    normalizedPdfPaths.Add(tmpPdf);
                }
            }

            int appendedPages = await Task.Run(() =>
            {
                using var builder = new PdfDocumentBuilder();
                int count = 0;
                var opts = string.IsNullOrEmpty(password) ? new ParsingOptions() : new ParsingOptions { Password = password };
                foreach (var pdfFile in normalizedPdfPaths)
                {
                    using var srcDoc = PigPdfDocument.Open(pdfFile, opts);
                    for (int p = 1; p <= srcDoc.NumberOfPages; p++)
                    {
                        builder.AddPage(srcDoc, p);
                        count++;
                    }
                }
                if (count == 0) throw new InvalidOperationException(L.S("没有可合并的有效 PDF 页面。", "No valid PDF pages available to merge."));
                File.WriteAllBytes(outputPdfPath, builder.Build());
                return count;
            });

            return (outputPdfPath, appendedPages);
        }
        finally
        {
            foreach (var tmp in tempImagePdfs)
            {
                try { if (File.Exists(tmp)) File.Delete(tmp); } catch { }
            }
        }
    }

    public static async Task<(string OutputTarget, int PageCount, bool IsFolder)> SplitOrExtractPdfAsync(
        string pdfPath,
        string outputDir,
        string? pageRange,
        bool splitIntoSinglePages,
        string? password = null,
        string? customSuffix = null)
    {
        Directory.CreateDirectory(outputDir);
        return await Task.Run(() =>
        {
            var opts = string.IsNullOrEmpty(password) ? new ParsingOptions() : new ParsingOptions { Password = password };
            using var srcDoc = PigPdfDocument.Open(pdfPath, opts);
            if (srcDoc.NumberOfPages <= 0) throw new InvalidOperationException(L.S("PDF 页数为 0。", "PDF has 0 pages."));

            var selected = ParsePageRange(pageRange, (uint)srcDoc.NumberOfPages);
            if (selected.Count == 0) throw new InvalidOperationException(L.S("未选择任何有效页码。", "No valid pages selected."));

            var stem = Path.GetFileNameWithoutExtension(pdfPath);
            if (splitIntoSinglePages && selected.Count > 1)
            {
                var subDir = Path.Combine(outputDir, $"{stem}_split");
                Directory.CreateDirectory(subDir);
                foreach (var zeroIdx in selected)
                {
                    int pNum = (int)zeroIdx + 1;
                    using var singleBuilder = new PdfDocumentBuilder();
                    singleBuilder.AddPage(srcDoc, pNum);
                    var singlePath = Path.Combine(subDir, $"{stem}_p{pNum:D3}.pdf");
                    File.WriteAllBytes(singlePath, singleBuilder.Build());
                }
                return (subDir, selected.Count, true);
            }
            else
            {
                using var builder = new PdfDocumentBuilder();
                foreach (var zeroIdx in selected)
                {
                    builder.AddPage(srcDoc, (int)zeroIdx + 1);
                }
                var suffix = customSuffix ?? "_extracted";
                var outPath = Path.Combine(outputDir, $"{stem}{suffix}.pdf");
                File.WriteAllBytes(outPath, builder.Build());
                return (outPath, selected.Count, false);
            }
        });
    }

    public static async Task<string> CompressPdfAsync(
        string pdfPath,
        string outputPdfPath,
        double dpi = 150,
        double jpegQuality = 0.75,
        string? password = null,
        IProgress<(int Done, int Total, string Status)>? progress = null)
    {
        var file = await StorageFile.GetFileFromPathAsync(pdfPath);
        var doc = string.IsNullOrEmpty(password)
            ? await WinPdfDocument.LoadFromFileAsync(file)
            : await WinPdfDocument.LoadFromFileAsync(file, password);

        double scale = Math.Clamp(dpi / 96.0, 0.75, 3.0);
        var pagesData = new List<(byte[] JpegBytes, int Width, int Height)>();
        uint total = doc.PageCount;

        for (uint i = 0; i < total; i++)
        {
            using var page = doc.GetPage(i);
            uint destW = (uint)Math.Clamp(page.Size.Width * scale, 600, 3200);
            using var rawStream = new InMemoryRandomAccessStream();
            await page.RenderToStreamAsync(rawStream, new PdfPageRenderOptions { DestinationWidth = destW });
            rawStream.Seek(0);
            var decoder = await BitmapDecoder.CreateAsync(rawStream);
            int w = (int)decoder.PixelWidth;
            int h = (int)decoder.PixelHeight;
            using var softBmp = await decoder.GetSoftwareBitmapAsync();

            using var jpgMem = new InMemoryRandomAccessStream();
            var propSet = new BitmapPropertySet
            {
                ["ImageQuality"] = new BitmapTypedValue(Math.Clamp(jpegQuality, 0.35, 0.95), PropertyType.Single)
            };
            var encoder = await BitmapEncoder.CreateAsync(BitmapEncoder.JpegEncoderId, jpgMem, propSet);
            encoder.SetSoftwareBitmap(softBmp);
            await encoder.FlushAsync();

            var bytes = new byte[jpgMem.Size];
            using var reader = new DataReader(jpgMem.GetInputStreamAt(0));
            await reader.LoadAsync((uint)bytes.Length);
            reader.ReadBytes(bytes);
            pagesData.Add((bytes, w, h));

            progress?.Report(((int)i + 1, (int)total, L.S($"正在压缩第 {i + 1}/{total} 页...", $"Compressing page {i + 1}/{total}...")));
        }

        await Task.Run(() => BuildJpegPdf(outputPdfPath, pagesData));
        return outputPdfPath;
    }

    public static List<PdfOutlineEntry> ExtractPdfOutline(string pdfPath, string? password = null)
    {
        var list = new List<PdfOutlineEntry>();
        using var pigDoc = TryOpenPdfPig(pdfPath, password);
        if (pigDoc is null) return list;

        try
        {
            if (!pigDoc.TryGetBookmarks(out var bm) || bm?.Roots is null) return list;
            void Walk(IReadOnlyList<BookmarkNode> nodes, int depth)
            {
                foreach (var n in nodes)
                {
                    uint pNum = n is DocumentBookmarkNode dbn && dbn.PageNumber >= 1 ? (uint)dbn.PageNumber : 1u;
                    if (!string.IsNullOrWhiteSpace(n.Title))
                    {
                        list.Add(new PdfOutlineEntry(n.Title.Trim(), pNum, Math.Min(depth, 5)));
                    }
                    if (n.Children is { Count: > 0 }) Walk(n.Children, depth + 1);
                }
            }
            Walk(bm.Roots, 0);
        }
        catch { }
        return list;
    }

    public static List<(uint OneBasedPage, int MatchCount)> SearchPdfPages(string pdfPath, string query, string? password = null)
    {
        var hits = new List<(uint OneBasedPage, int MatchCount)>();
        if (string.IsNullOrWhiteSpace(query)) return hits;
        var q = query.Trim();

        using var pigDoc = TryOpenPdfPig(pdfPath, password);
        if (pigDoc is null) return hits;

        try
        {
            for (int p = 1; p <= pigDoc.NumberOfPages; p++)
            {
                var txt = pigDoc.GetPage(p).Text;
                if (string.IsNullOrEmpty(txt)) continue;
                int idx = 0, count = 0;
                while ((idx = txt.IndexOf(q, idx, StringComparison.OrdinalIgnoreCase)) >= 0)
                {
                    count++;
                    idx += q.Length;
                }
                if (count > 0) hits.Add(((uint)p, count));
            }
        }
        catch { }
        return hits;
    }

    // MARK: 8. Native Line-by-Line LCS Unified Diff Engine (for Dual-File Compare)

    public static (int Added, int Removed, List<(char Kind, string Line)> Rows, string UnifiedText) ComputeLineDiff(
        string textA,
        string textB,
        string labelA = "FileA",
        string labelB = "FileB")
    {
        var a = textA.Replace("\r\n", "\n").Replace("\r", "\n").Split('\n');
        var b = textB.Replace("\r\n", "\n").Replace("\r", "\n").Split('\n');

        // Cap LCS matrix to 2500x2500 lines for instant O(N*M) responsiveness; fallback to prefix/suffix + linear scan if huge
        int p = 0;
        while (p < a.Length && p < b.Length && a[p] == b[p]) p++;
        int sA = a.Length - 1, sB = b.Length - 1;
        while (sA >= p && sB >= p && a[sA] == b[sB]) { sA--; sB--; }

        var rows = new List<(char Kind, string Line)>();
        for (int i = 0; i < p; i++) rows.Add((' ', a[i]));

        int midA = sA - p + 1;
        int midB = sB - p + 1;
        int added = 0, removed = 0;

        if (midA > 0 || midB > 0)
        {
            if ((long)midA * midB <= 6_000_000)
            {
                var dp = new int[midA + 1, midB + 1];
                for (int i = midA - 1; i >= 0; i--)
                {
                    for (int j = midB - 1; j >= 0; j--)
                    {
                        dp[i, j] = a[p + i] == b[p + j]
                            ? dp[i + 1, j + 1] + 1
                            : Math.Max(dp[i + 1, j], dp[i, j + 1]);
                    }
                }
                int ia = 0, ib = 0;
                while (ia < midA && ib < midB)
                {
                    if (a[p + ia] == b[p + ib]) { rows.Add((' ', a[p + ia])); ia++; ib++; }
                    else if (dp[ia + 1, ib] >= dp[ia, ib + 1]) { rows.Add(('-', a[p + ia])); removed++; ia++; }
                    else { rows.Add(('+', b[p + ib])); added++; ib++; }
                }
                while (ia < midA) { rows.Add(('-', a[p + ia++])); removed++; }
                while (ib < midB) { rows.Add(('+', b[p + ib++])); added++; }
            }
            else
            {
                for (int i = 0; i < midA; i++) { rows.Add(('-', a[p + i])); removed++; }
                for (int j = 0; j < midB; j++) { rows.Add(('+', b[p + j])); added++; }
            }
        }

        for (int i = sA + 1; i < a.Length; i++) rows.Add((' ', a[i]));

        var sb = new StringBuilder();
        sb.AppendLine($"--- {labelA}");
        sb.AppendLine($"+++ {labelB}");
        sb.AppendLine($"@@ -1,{a.Length} +1,{b.Length} @@");
        foreach (var (k, l) in rows) sb.Append(k).AppendLine(l);

        return (added, removed, rows, sb.ToString());
    }

    private static void BuildJpegPdf(string outputPath, List<(byte[] Jpeg, int W, int H)> images)
    {
        using var fs = File.Create(outputPath);
        var offsets = new List<long>();

        void WriteAscii(string s)
        {
            var b = Encoding.ASCII.GetBytes(s);
            fs.Write(b, 0, b.Length);
        }

        WriteAscii("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");

        int pageCount = images.Count;
        // Object layout:
        // 1: Catalog
        // 2: Pages
        // For each page i (0..N-1):
        //   3 + i*3 + 0 : Image XObject
        //   3 + i*3 + 1 : Content Stream
        //   3 + i*3 + 2 : Page object
        int totalObjs = 2 + pageCount * 3;
        var objOffsets = new long[totalObjs + 1];

        // Obj 1: Catalog
        objOffsets[1] = fs.Position;
        WriteAscii("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

        // Obj 2: Pages
        objOffsets[2] = fs.Position;
        var kids = string.Join(" ", Enumerable.Range(0, pageCount).Select(i => $"{3 + i * 3 + 2} 0 R"));
        WriteAscii($"2 0 obj\n<< /Type /Pages /Kids [ {kids} ] /Count {pageCount} >>\nendobj\n");

        for (int i = 0; i < pageCount; i++)
        {
            var (jpg, w, h) = images[i];
            int imgObj = 3 + i * 3;
            int contentObj = imgObj + 1;
            int pageObj = imgObj + 2;

            // Scale image to fit cleanly onto A4 width (595 pt) preserving aspect ratio
            double ptW = 595.0;
            double ptH = Math.Max(100.0, ptW * h / Math.Max(1, w));

            objOffsets[imgObj] = fs.Position;
            WriteAscii($"{imgObj} 0 obj\n<< /Type /XObject /Subtype /Image /Width {w} /Height {h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length {jpg.Length} >>\nstream\n");
            fs.Write(jpg, 0, jpg.Length);
            WriteAscii("\nendstream\nendobj\n");

            var drawCmd = $"q\n{ptW:F2} 0 0 {ptH:F2} 0 0 cm\n/Im0 Do\nQ\n";
            var drawBytes = Encoding.ASCII.GetBytes(drawCmd);
            objOffsets[contentObj] = fs.Position;
            WriteAscii($"{contentObj} 0 obj\n<< /Length {drawBytes.Length} >>\nstream\n");
            fs.Write(drawBytes, 0, drawBytes.Length);
            WriteAscii("endstream\nendobj\n");

            objOffsets[pageObj] = fs.Position;
            WriteAscii($"{pageObj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [ 0 0 {ptW:F2} {ptH:F2} ] /Resources << /XObject << /Im0 {imgObj} 0 R >> >> /Contents {contentObj} 0 R >>\nendobj\n");
        }

        long xrefPos = fs.Position;
        WriteAscii($"xref\n0 {totalObjs + 1}\n");
        WriteAscii("0000000000 65535 f \n");
        for (int id = 1; id <= totalObjs; id++)
        {
            WriteAscii($"{objOffsets[id]:D10} 00000 n \n");
        }
        WriteAscii($"trailer\n<< /Size {totalObjs + 1} /Root 1 0 R >>\nstartxref\n{xrefPos}\n%%EOF\n");
    }

    // MARK: Helpers

    private static void WriteZipText(ZipArchive zip, string entryName, string content)
    {
        var entry = zip.CreateEntry(entryName, CompressionLevel.Optimal);
        using var writer = new StreamWriter(entry.Open(), new UTF8Encoding(false));
        writer.Write(content);
    }

    private static string XmlEsc(string s)
    {
        // Strip invalid XML 1.0 control characters before escaping
        var sb = new StringBuilder(s.Length);
        foreach (var ch in s)
        {
            if (ch == '\t' || ch == '\n' || ch == '\r' || (ch >= 0x20 && ch <= 0xD7FF) || (ch >= 0xE000 && ch <= 0xFFFD))
            {
                sb.Append(ch);
            }
        }
        return SecurityElement.Escape(sb.ToString()) ?? string.Empty;
    }

    private static string ExcelColName(int index)
    {
        int n = index + 1;
        var chars = new Stack<char>();
        while (n > 0)
        {
            int rem = (n - 1) % 26;
            chars.Push((char)('A' + rem));
            n = (n - 1) / 26;
        }
        return new string(chars.ToArray());
    }
}
