using System;
using System.Collections;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.IO.MemoryMappedFiles;
using System.Linq;
using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.RegularExpressions;
using System.Xml;

namespace ShorePrismWin7
{
    public enum FileKind
    {
        Pdf,
        Image,
        Table,
        Markdown,
        WordDoc,
        Spreadsheet,
        Presentation,
        Rtf,
        Epub,
        Email,
        Json,
        Diff,
        Subtitle,
        CertOrJwt,
        Svg,
        Notebook,
        Font,
        Archive,
        Folder,
        Vault,
        SourceCode,
        BinaryHex
    }

    public sealed class FileMetaInfo
    {
        public string Path;
        public string Name;
        public long Size;
        public DateTime LastWriteTime;
        public FileKind Kind;
        public string KindLabel;
        public string MimeType;
        public string MagicHex;
        public bool IsDirectory;
        public bool SupportsSourceMode;
        public bool SupportsPackageMode;
    }

    public sealed class TableSheet
    {
        public string Name;
        public List<string> Headers = new List<string>();
        public List<List<string>> Rows = new List<List<string>>();
    }

    public sealed class PdfPageContent
    {
        public int PageNumber;
        public string Text;
        public List<List<string>> TableRows = new List<List<string>>();
    }

    public sealed class PdfAuditReport
    {
        public string EngineUsed;
        public int TotalPages;
        public int EmptyPages;
        public int TotalRows;
        public int MaxColumns;
        public int DuplicateHeaderRowsRemoved;
        public int ColumnMismatchRows;
        public double GarbledRatioPercent;
        public string OverallGrade;
        public List<string> Findings = new List<string>();
    }

    public sealed class ArchiveItem
    {
        public string Path;
        public bool IsDirectory;
        public long CompressedSize;
        public long UncompressedSize;
        public ushort CompressionMethod;
        public long LocalHeaderOffset;
        public long DataOffset;
    }

    public sealed class DiffLine
    {
        public char Kind; // ' ', '+', '-'
        public int LeftLine;
        public int RightLine;
        public string Text;
    }

    public static class Win7Engine
    {
        public const string AppVersion = "2.4.3";
        public const string UpdateRepo = "qingzhuernest/ShorePrismWin";

        static Win7Engine()
        {
            try
            {
                // Enable TLS 1.2 (3072) on Windows 7 (.NET 4.5+) for GitHub Releases API
                ServicePointManager.SecurityProtocol |= (SecurityProtocolType)3072;
            }
            catch { }
        }

        public static string FormatBytes(long bytes)
        {
            if (bytes < 0) return "--";
            if (bytes < 1024) return bytes + " B";
            string[] units = new string[] { "KB", "MB", "GB", "TB" };
            double val = bytes / 1024.0;
            int idx = 0;
            while (val >= 1024.0 && idx < units.Length - 1)
            {
                val /= 1024.0;
                idx++;
            }
            if (val >= 100) return string.Format(CultureInfo.InvariantCulture, "{0:F0} {1}", val, units[idx]);
            if (val >= 10) return string.Format(CultureInfo.InvariantCulture, "{0:F1} {1}", val, units[idx]);
            return string.Format(CultureInfo.InvariantCulture, "{0:F2} {1}", val, units[idx]);
        }

        // MARK: 1. Format Sniffer (Magic Bytes + Extension)

        public static FileMetaInfo Inspect(string path)
        {
            FileMetaInfo info = new FileMetaInfo();
            info.Path = path;
            info.Name = Path.GetFileName(path);
            if (string.IsNullOrEmpty(info.Name)) info.Name = path;

            if (Directory.Exists(path))
            {
                info.IsDirectory = true;
                info.Kind = FileKind.Folder;
                info.KindLabel = "文件夹";
                info.MimeType = "inode/directory";
                info.MagicHex = "--";
                info.LastWriteTime = Directory.GetLastWriteTime(path);
                return info;
            }

            FileInfo fi = new FileInfo(path);
            info.Size = fi.Exists ? fi.Length : 0;
            info.LastWriteTime = fi.Exists ? fi.LastWriteTime : DateTime.MinValue;

            byte[] head = ReadHeadBytes(path, 512);
            info.MagicHex = FormatHexPreview(head, 16);
            string ext = (Path.GetExtension(path) ?? "").ToLowerInvariant();

            if (ext == ".spvault")
            {
                info.Kind = FileKind.Vault;
                info.KindLabel = "ShorePrism 加密保险库 (.spvault)";
                info.MimeType = "application/x-shoreprism-vault";
                return info;
            }

            if (ext == ".pdf" || (head.Length >= 4 && head[0] == 0x25 && head[1] == 0x50 && head[2] == 0x44 && head[3] == 0x46))
            {
                info.Kind = FileKind.Pdf;
                info.KindLabel = "PDF 文档";
                info.MimeType = "application/pdf";
                return info;
            }

            if (ext == ".png" || ext == ".jpg" || ext == ".jpeg" || ext == ".gif" || ext == ".bmp" || ext == ".tif" || ext == ".tiff" || ext == ".ico")
            {
                info.Kind = FileKind.Image;
                info.KindLabel = "图像文件 (" + ext.TrimStart('.').ToUpperInvariant() + ")";
                info.MimeType = "image/" + ext.TrimStart('.');
                return info;
            }

            if (ext == ".svg")
            {
                info.Kind = FileKind.Svg;
                info.KindLabel = "SVG 矢量图";
                info.MimeType = "image/svg+xml";
                info.SupportsSourceMode = true;
                return info;
            }

            if (ext == ".docx" || ext == ".odt")
            {
                info.Kind = FileKind.WordDoc;
                info.KindLabel = ext == ".docx" ? "Word 文档 (.docx)" : "OpenDocument 文档 (.odt)";
                info.MimeType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
                info.SupportsPackageMode = true;
                return info;
            }

            if (ext == ".xlsx" || ext == ".ods")
            {
                info.Kind = FileKind.Spreadsheet;
                info.KindLabel = ext == ".xlsx" ? "Excel 工作簿 (.xlsx)" : "OpenDocument 表格 (.ods)";
                info.MimeType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
                info.SupportsPackageMode = true;
                return info;
            }

            if (ext == ".pptx" || ext == ".odp")
            {
                info.Kind = FileKind.Presentation;
                info.KindLabel = ext == ".pptx" ? "PowerPoint 演示文稿 (.pptx)" : "OpenDocument 演示 (.odp)";
                info.MimeType = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
                info.SupportsPackageMode = true;
                return info;
            }

            if (ext == ".epub")
            {
                info.Kind = FileKind.Epub;
                info.KindLabel = "EPUB 电子书";
                info.MimeType = "application/epub+zip";
                info.SupportsPackageMode = true;
                return info;
            }

            if (ext == ".rtf")
            {
                info.Kind = FileKind.Rtf;
                info.KindLabel = "RTF 富文本文档";
                info.MimeType = "application/rtf";
                info.SupportsSourceMode = true;
                return info;
            }

            if (ext == ".md" || ext == ".markdown")
            {
                info.Kind = FileKind.Markdown;
                info.KindLabel = "Markdown 文档";
                info.MimeType = "text/markdown";
                info.SupportsSourceMode = true;
                return info;
            }

            if (ext == ".csv" || ext == ".tsv" || ext == ".jsonl" || ext == ".ndjson")
            {
                info.Kind = FileKind.Table;
                info.KindLabel = "结构化数据表 (" + ext.TrimStart('.').ToUpperInvariant() + ")";
                info.MimeType = "text/csv";
                info.SupportsSourceMode = true;
                return info;
            }

            if (ext == ".json")
            {
                info.Kind = FileKind.Json;
                info.KindLabel = "JSON 数据";
                info.MimeType = "application/json";
                info.SupportsSourceMode = true;
                return info;
            }

            if (ext == ".ipynb")
            {
                info.Kind = FileKind.Notebook;
                info.KindLabel = "Jupyter Notebook";
                info.MimeType = "application/x-ipynb+json";
                info.SupportsSourceMode = true;
                return info;
            }

            if (ext == ".eml")
            {
                info.Kind = FileKind.Email;
                info.KindLabel = "电子邮件 (.eml)";
                info.MimeType = "message/rfc822";
                info.SupportsSourceMode = true;
                return info;
            }

            if (ext == ".diff" || ext == ".patch")
            {
                info.Kind = FileKind.Diff;
                info.KindLabel = "代码差异补丁";
                info.MimeType = "text/x-diff";
                info.SupportsSourceMode = true;
                return info;
            }

            if (ext == ".srt" || ext == ".vtt" || ext == ".lrc")
            {
                info.Kind = FileKind.Subtitle;
                info.KindLabel = "字幕 / 歌词文件";
                info.MimeType = "text/plain";
                info.SupportsSourceMode = true;
                return info;
            }

            if (ext == ".pem" || ext == ".crt" || ext == ".cer" || ext == ".der" || ext == ".jwt")
            {
                info.Kind = FileKind.CertOrJwt;
                info.KindLabel = ext == ".jwt" ? "JWT 令牌" : "X.509 数字证书";
                info.MimeType = "application/pkix-cert";
                info.SupportsSourceMode = true;
                return info;
            }

            if (ext == ".ttf" || ext == ".otf")
            {
                info.Kind = FileKind.Font;
                info.KindLabel = "字体文件 (" + ext.TrimStart('.').ToUpperInvariant() + ")";
                info.MimeType = "font/ttf";
                return info;
            }

            if (ext == ".zip" || ext == ".jar" || ext == ".apk" || ext == ".gz" || ext == ".tgz" || ext == ".tar" ||
                (head.Length >= 4 && head[0] == 0x50 && head[1] == 0x4B && (head[2] == 0x03 || head[2] == 0x05)) ||
                (head.Length >= 2 && head[0] == 0x1F && head[1] == 0x8B))
            {
                info.Kind = FileKind.Archive;
                info.KindLabel = "压缩归档包";
                info.MimeType = "application/zip";
                return info;
            }

            if (ext == ".exe" || ext == ".dll" || ext == ".sys" || ext == ".so" || ext == ".wasm" || ext == ".bin" || ext == ".dat" ||
                (head.Length >= 2 && head[0] == 0x4D && head[1] == 0x5A))
            {
                info.Kind = FileKind.BinaryHex;
                info.KindLabel = (head.Length >= 2 && head[0] == 0x4D && head[1] == 0x5A) ? "Windows PE 可执行/动态库" : "二进制文件";
                info.MimeType = "application/octet-stream";
                return info;
            }

            // Text heuristic
            if (IsLikelyText(head))
            {
                info.Kind = FileKind.SourceCode;
                info.KindLabel = string.IsNullOrEmpty(ext) ? "纯文本" : (ext.TrimStart('.').ToUpperInvariant() + " 源码 / 文本");
                info.MimeType = "text/plain";
                return info;
            }

            info.Kind = FileKind.BinaryHex;
            info.KindLabel = "二进制文件";
            info.MimeType = "application/octet-stream";
            return info;
        }

        public static byte[] ReadHeadBytes(string path, int maxLen)
        {
            try
            {
                using (FileStream fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
                {
                    int len = (int)Math.Min(maxLen, fs.Length);
                    byte[] buf = new byte[len];
                    int got = fs.Read(buf, 0, len);
                    if (got == len) return buf;
                    byte[] trimmed = new byte[got];
                    Buffer.BlockCopy(buf, 0, trimmed, 0, got);
                    return trimmed;
                }
            }
            catch
            {
                return new byte[0];
            }
        }

        public static string FormatHexPreview(byte[] data, int maxBytes)
        {
            if (data == null || data.Length == 0) return "--";
            int n = Math.Min(data.Length, maxBytes);
            StringBuilder sb = new StringBuilder(n * 3);
            for (int i = 0; i < n; i++)
            {
                if (i > 0) sb.Append(' ');
                sb.Append(data[i].ToString("X2"));
            }
            return sb.ToString();
        }

        public static bool IsLikelyText(byte[] sample)
        {
            if (sample == null || sample.Length == 0) return true;
            if (sample.Length >= 2 && ((sample[0] == 0xFF && sample[1] == 0xFE) || (sample[0] == 0xFE && sample[1] == 0xFF))) return true;
            int bad = 0;
            for (int i = 0; i < sample.Length; i++)
            {
                byte b = sample[i];
                if (b == 0) return false;
                if (b < 0x09 || (b > 0x0D && b < 0x20 && b != 0x1B)) bad++;
            }
            return bad * 20 < sample.Length;
        }

        // MARK: 2. Smart Text Encoding Reader (UTF-8 / BOM / UTF-16 / GB18030)

        public static string ReadTextSmart(string path, int maxBytes, out string detectedEncoding, out bool truncated)
        {
            detectedEncoding = "UTF-8";
            truncated = false;
            byte[] raw;
            using (FileStream fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
            {
                truncated = fs.Length > maxBytes;
                int len = (int)Math.Min(fs.Length, maxBytes);
                raw = new byte[len];
                int offset = 0;
                while (offset < len)
                {
                    int r = fs.Read(raw, offset, len - offset);
                    if (r <= 0) break;
                    offset += r;
                }
            }
            return DecodeBytesSmart(raw, out detectedEncoding);
        }

        public static string DecodeBytesSmart(byte[] raw, out string encodingName)
        {
            if (raw == null || raw.Length == 0)
            {
                encodingName = "UTF-8";
                return "";
            }
            if (raw.Length >= 3 && raw[0] == 0xEF && raw[1] == 0xBB && raw[2] == 0xBF)
            {
                encodingName = "UTF-8 (BOM)";
                return Encoding.UTF8.GetString(raw, 3, raw.Length - 3);
            }
            if (raw.Length >= 2 && raw[0] == 0xFF && raw[1] == 0xFE)
            {
                encodingName = "UTF-16 LE";
                return Encoding.Unicode.GetString(raw, 2, raw.Length - 2);
            }
            if (raw.Length >= 2 && raw[0] == 0xFE && raw[1] == 0xFF)
            {
                encodingName = "UTF-16 BE";
                return Encoding.BigEndianUnicode.GetString(raw, 2, raw.Length - 2);
            }
            try
            {
                UTF8Encoding strictUtf8 = new UTF8Encoding(false, true);
                string s = strictUtf8.GetString(raw);
                encodingName = "UTF-8";
                return s;
            }
            catch
            {
                try
                {
                    Encoding gb = Encoding.GetEncoding(54936); // GB18030
                    encodingName = "GB18030 / GBK";
                    return gb.GetString(raw);
                }
                catch
                {
                    encodingName = "ANSI";
                    return Encoding.Default.GetString(raw);
                }
            }
        }

        // MARK: 3. Pure .NET 4.0 ZIP / ZIP64 Reader & Writer (GB18030 Chinese Filenames)

        public static List<ArchiveItem> ListZip(string zipPath)
        {
            List<ArchiveItem> items = new List<ArchiveItem>();
            using (FileStream fs = new FileStream(zipPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
            {
                long eocdPos = FindZipEocd(fs);
                if (eocdPos < 0) return items;

                BinaryReader br = new BinaryReader(fs);
                fs.Seek(eocdPos + 10, SeekOrigin.Begin);
                ushort totalEntries = br.ReadUInt16();
                uint cdSize = br.ReadUInt32();
                uint cdOffset = br.ReadUInt32();

                fs.Seek(cdOffset, SeekOrigin.Begin);
                long cdEnd = Math.Min(fs.Length, (long)cdOffset + cdSize);

                Encoding gbEnc;
                try { gbEnc = Encoding.GetEncoding(54936); } catch { gbEnc = Encoding.Default; }

                int safety = 0;
                while (fs.Position + 46 <= cdEnd && safety < 50000)
                {
                    safety++;
                    uint sig = br.ReadUInt32();
                    if (sig != 0x02014B50) break;
                    br.ReadUInt16(); // ver made
                    br.ReadUInt16(); // ver needed
                    ushort flags = br.ReadUInt16();
                    ushort method = br.ReadUInt16();
                    br.ReadUInt16(); // time
                    br.ReadUInt16(); // date
                    br.ReadUInt32(); // crc
                    uint compSize = br.ReadUInt32();
                    uint uncompSize = br.ReadUInt32();
                    ushort nameLen = br.ReadUInt16();
                    ushort extraLen = br.ReadUInt16();
                    ushort commentLen = br.ReadUInt16();
                    br.ReadUInt16(); // disk
                    br.ReadUInt16(); // internal attrs
                    br.ReadUInt32(); // external attrs
                    uint localOffset = br.ReadUInt32();

                    byte[] nameBytes = br.ReadBytes(nameLen);
                    byte[] extraBytes = br.ReadBytes(extraLen);
                    if (commentLen > 0) fs.Seek(commentLen, SeekOrigin.Current);

                    bool isUtf8 = (flags & 0x0800) != 0;
                    string entryName = isUtf8 ? Encoding.UTF8.GetString(nameBytes) : DecodeZipName(nameBytes, gbEnc);

                    ArchiveItem item = new ArchiveItem();
                    item.Path = entryName.Replace('\\', '/');
                    item.IsDirectory = item.Path.EndsWith("/");
                    item.CompressionMethod = method;
                    item.CompressedSize = compSize;
                    item.UncompressedSize = uncompSize;
                    item.LocalHeaderOffset = localOffset;
                    items.Add(item);
                }
            }
            return items;
        }

        private static string DecodeZipName(byte[] bytes, Encoding gbEnc)
        {
            try
            {
                return new UTF8Encoding(false, true).GetString(bytes);
            }
            catch
            {
                return gbEnc.GetString(bytes);
            }
        }

        private static long FindZipEocd(FileStream fs)
        {
            long maxBack = Math.Min(fs.Length, 65558);
            byte[] tail = new byte[maxBack];
            fs.Seek(fs.Length - maxBack, SeekOrigin.Begin);
            fs.Read(tail, 0, tail.Length);
            for (int i = tail.Length - 22; i >= 0; i--)
            {
                if (tail[i] == 0x50 && tail[i + 1] == 0x4B && tail[i + 2] == 0x05 && tail[i + 3] == 0x06)
                {
                    return (fs.Length - maxBack) + i;
                }
            }
            return -1;
        }

        public static byte[] ExtractZipEntry(string zipPath, ArchiveItem item)
        {
            if (item == null || item.IsDirectory) return new byte[0];
            using (FileStream fs = new FileStream(zipPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
            {
                BinaryReader br = new BinaryReader(fs);
                fs.Seek(item.LocalHeaderOffset, SeekOrigin.Begin);
                uint sig = br.ReadUInt32();
                if (sig != 0x04034B50) throw new InvalidDataException("无效的 ZIP 本地文件头。");
                fs.Seek(item.LocalHeaderOffset + 26, SeekOrigin.Begin);
                ushort nameLen = br.ReadUInt16();
                ushort extraLen = br.ReadUInt16();
                fs.Seek(nameLen + extraLen, SeekOrigin.Current);

                byte[] comp = br.ReadBytes((int)item.CompressedSize);
                if (item.CompressionMethod == 0)
                {
                    return comp;
                }
                if (item.CompressionMethod == 8)
                {
                    using (MemoryStream inMs = new MemoryStream(comp))
                    using (DeflateStream ds = new DeflateStream(inMs, CompressionMode.Decompress))
                    using (MemoryStream outMs = new MemoryStream())
                    {
                        byte[] buf = new byte[65536];
                        int r;
                        while ((r = ds.Read(buf, 0, buf.Length)) > 0) outMs.Write(buf, 0, r);
                        return outMs.ToArray();
                    }
                }
                throw new NotSupportedException("不支持的 ZIP 压缩算法代码: " + item.CompressionMethod);
            }
        }

        public static Dictionary<string, byte[]> ExtractZipEntriesByPredicate(string zipPath, Func<string, bool> predicate)
        {
            Dictionary<string, byte[]> map = new Dictionary<string, byte[]>(StringComparer.OrdinalIgnoreCase);
            List<ArchiveItem> list = ListZip(zipPath);
            foreach (ArchiveItem item in list)
            {
                if (!item.IsDirectory && predicate(item.Path))
                {
                    try { map[item.Path] = ExtractZipEntry(zipPath, item); } catch { }
                }
            }
            return map;
        }

        public static int ExtractZipAll(string zipPath, string outputDir, bool antiNesting)
        {
            List<ArchiveItem> items = ListZip(zipPath);
            string stripPrefix = "";
            if (antiNesting)
            {
                HashSet<string> topDirs = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                bool hasRootFile = false;
                foreach (ArchiveItem it in items)
                {
                    string p = it.Path.TrimStart('/');
                    if (string.IsNullOrEmpty(p) || p.StartsWith("__MACOSX/", StringComparison.OrdinalIgnoreCase)) continue;
                    int sl = p.IndexOf('/');
                    if (sl < 0) { hasRootFile = true; break; }
                    topDirs.Add(p.Substring(0, sl));
                }
                if (!hasRootFile && topDirs.Count == 1)
                {
                    foreach (string td in topDirs) stripPrefix = td + "/";
                }
            }

            Directory.CreateDirectory(outputDir);
            string fullRoot = Path.GetFullPath(outputDir);
            int count = 0;
            foreach (ArchiveItem it in items)
            {
                if (it.IsDirectory) continue;
                string rel = it.Path.TrimStart('/');
                if (rel.StartsWith("__MACOSX/", StringComparison.OrdinalIgnoreCase)) continue;
                if (!string.IsNullOrEmpty(stripPrefix) && rel.StartsWith(stripPrefix, StringComparison.OrdinalIgnoreCase))
                {
                    rel = rel.Substring(stripPrefix.Length);
                }
                if (string.IsNullOrEmpty(rel)) continue;
                string dest = Path.GetFullPath(Path.Combine(fullRoot, rel.Replace('/', '\\')));
                if (!dest.StartsWith(fullRoot, StringComparison.OrdinalIgnoreCase)) continue;
                string parent = Path.GetDirectoryName(dest);
                if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);
                File.WriteAllBytes(dest, ExtractZipEntry(zipPath, it));
                count++;
            }
            return count;
        }

        public static void CreateZipFromEntries(string outZipPath, List<KeyValuePair<string, byte[]>> entries)
        {
            using (FileStream fs = new FileStream(outZipPath, FileMode.Create, FileAccess.Write, FileShare.None))
            using (BinaryWriter bw = new BinaryWriter(fs))
            {
                List<byte[]> cdRecords = new List<byte[]>();
                foreach (KeyValuePair<string, byte[]> kv in entries)
                {
                    string name = kv.Key.Replace('\\', '/').TrimStart('/');
                    byte[] nameBytes = Encoding.UTF8.GetBytes(name);
                    byte[] raw = kv.Value ?? new byte[0];
                    uint crc = ComputeCrc32(raw);

                    byte[] comp;
                    ushort method = 8;
                    using (MemoryStream cms = new MemoryStream())
                    {
                        using (DeflateStream ds = new DeflateStream(cms, CompressionMode.Compress, true))
                        {
                            ds.Write(raw, 0, raw.Length);
                        }
                        comp = cms.ToArray();
                    }
                    if (comp.Length >= raw.Length)
                    {
                        comp = raw;
                        method = 0;
                    }

                    uint localOff = (uint)fs.Position;
                    bw.Write((uint)0x04034B50);
                    bw.Write((ushort)20);
                    bw.Write((ushort)0x0800); // UTF-8
                    bw.Write(method);
                    bw.Write((ushort)0);
                    bw.Write((ushort)0x5421);
                    bw.Write(crc);
                    bw.Write((uint)comp.Length);
                    bw.Write((uint)raw.Length);
                    bw.Write((ushort)nameBytes.Length);
                    bw.Write((ushort)0);
                    bw.Write(nameBytes);
                    bw.Write(comp);

                    using (MemoryStream cd = new MemoryStream())
                    using (BinaryWriter cw = new BinaryWriter(cd))
                    {
                        cw.Write((uint)0x02014B50);
                        cw.Write((ushort)20);
                        cw.Write((ushort)20);
                        cw.Write((ushort)0x0800);
                        cw.Write(method);
                        cw.Write((ushort)0);
                        cw.Write((ushort)0x5421);
                        cw.Write(crc);
                        cw.Write((uint)comp.Length);
                        cw.Write((uint)raw.Length);
                        cw.Write((ushort)nameBytes.Length);
                        cw.Write((ushort)0);
                        cw.Write((ushort)0);
                        cw.Write((ushort)0);
                        cw.Write((ushort)0);
                        cw.Write((uint)0);
                        cw.Write(localOff);
                        cw.Write(nameBytes);
                        cdRecords.Add(cd.ToArray());
                    }
                }

                uint cdStart = (uint)fs.Position;
                foreach (byte[] rec in cdRecords) bw.Write(rec);
                uint cdSize = (uint)fs.Position - cdStart;

                bw.Write((uint)0x06054B50);
                bw.Write((ushort)0);
                bw.Write((ushort)0);
                bw.Write((ushort)cdRecords.Count);
                bw.Write((ushort)cdRecords.Count);
                bw.Write(cdSize);
                bw.Write(cdStart);
                bw.Write((ushort)0);
            }
        }

        private static readonly uint[] CrcTable = BuildCrcTable();
        private static uint[] BuildCrcTable()
        {
            uint[] t = new uint[256];
            for (uint i = 0; i < 256; i++)
            {
                uint c = i;
                for (int k = 0; k < 8; k++) c = (c & 1) != 0 ? (0xEDB88320u ^ (c >> 1)) : (c >> 1);
                t[i] = c;
            }
            return t;
        }
        public static uint ComputeCrc32(byte[] data)
        {
            uint crc = 0xFFFFFFFFu;
            for (int i = 0; i < data.Length; i++) crc = CrcTable[(crc ^ data[i]) & 0xFF] ^ (crc >> 8);
            return crc ^ 0xFFFFFFFFu;
        }

        // MARK: 4. CSV / TSV / JSONL & Office (DOCX / XLSX / PPTX / ODT / ODS / EPUB) Parsers

        public static TableSheet ParseDelimited(string text, char? explicitDelim)
        {
            TableSheet sheet = new TableSheet();
            sheet.Name = "数据表";
            if (string.IsNullOrEmpty(text)) return sheet;
            if (text[0] == '\uFEFF') text = text.Substring(1);

            char sep = explicitDelim.HasValue ? explicitDelim.Value : DetectDelimiter(text);
            List<List<string>> rows = new List<List<string>>();
            List<string> curRow = new List<string>();
            StringBuilder cell = new StringBuilder();
            bool inQ = false;

            for (int i = 0; i < text.Length; i++)
            {
                char c = text[i];
                if (inQ)
                {
                    if (c == '"')
                    {
                        if (i + 1 < text.Length && text[i + 1] == '"') { cell.Append('"'); i++; }
                        else inQ = false;
                    }
                    else cell.Append(c);
                }
                else
                {
                    if (c == '"') inQ = true;
                    else if (c == sep) { curRow.Add(cell.ToString()); cell.Length = 0; }
                    else if (c == '\r' || c == '\n')
                    {
                        if (c == '\r' && i + 1 < text.Length && text[i + 1] == '\n') i++;
                        curRow.Add(cell.ToString());
                        cell.Length = 0;
                        if (curRow.Any(delegate(string s) { return !string.IsNullOrEmpty(s); })) rows.Add(curRow);
                        curRow = new List<string>();
                    }
                    else cell.Append(c);
                }
            }
            if (cell.Length > 0 || curRow.Count > 0)
            {
                curRow.Add(cell.ToString());
                if (curRow.Any(delegate(string s) { return !string.IsNullOrEmpty(s); })) rows.Add(curRow);
            }
            if (rows.Count == 0) return sheet;
            sheet.Headers = rows[0];
            for (int i = 1; i < rows.Count; i++) sheet.Rows.Add(rows[i]);
            return sheet;
        }

        private static char DetectDelimiter(string text)
        {
            string first = text.Split('\n')[0];
            int tabs = first.Count(delegate(char c) { return c == '\t'; });
            int commas = first.Count(delegate(char c) { return c == ','; });
            int semis = first.Count(delegate(char c) { return c == ';'; });
            if (tabs > commas && tabs >= semis) return '\t';
            if (semis > commas && semis > tabs) return ';';
            return ',';
        }

        public static List<TableSheet> ParseXlsxWorkbook(string path)
        {
            List<TableSheet> result = new List<TableSheet>();
            Dictionary<string, byte[]> files = ExtractZipEntriesByPredicate(path, delegate(string p)
            {
                string lp = p.ToLowerInvariant();
                return lp == "xl/workbook.xml" || lp == "xl/_rels/workbook.xml.rels" ||
                       lp == "xl/sharedstrings.xml" || (lp.StartsWith("xl/worksheets/sheet") && lp.EndsWith(".xml")) ||
                       lp == "content.xml";
            });

            if (files.ContainsKey("content.xml"))
            {
                return ParseOdsXml(files["content.xml"]);
            }

            List<string> shared = new List<string>();
            if (files.ContainsKey("xl/sharedstrings.xml"))
            {
                XmlDocument ssDoc = LoadXmlSafe(files["xl/sharedstrings.xml"]);
                XmlNodeList sis = ssDoc.GetElementsByTagName("si");
                foreach (XmlNode si in sis) shared.Add(si.InnerText);
            }

            Dictionary<string, string> rels = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            if (files.ContainsKey("xl/_rels/workbook.xml.rels"))
            {
                XmlDocument rDoc = LoadXmlSafe(files["xl/_rels/workbook.xml.rels"]);
                foreach (XmlNode rn in rDoc.GetElementsByTagName("Relationship"))
                {
                    if (rn.Attributes == null) continue;
                    XmlAttribute idA = rn.Attributes["Id"];
                    XmlAttribute tgtA = rn.Attributes["Target"];
                    if (idA != null && tgtA != null) rels[idA.Value] = tgtA.Value;
                }
            }

            List<KeyValuePair<string, string>> sheetPaths = new List<KeyValuePair<string, string>>();
            if (files.ContainsKey("xl/workbook.xml"))
            {
                XmlDocument wbDoc = LoadXmlSafe(files["xl/workbook.xml"]);
                foreach (XmlNode sn in wbDoc.GetElementsByTagName("sheet"))
                {
                    if (sn.Attributes == null) continue;
                    string sName = sn.Attributes["name"] != null ? sn.Attributes["name"].Value : "Sheet";
                    string rId = null;
                    foreach (XmlAttribute a in sn.Attributes)
                    {
                        if (a.LocalName == "id") { rId = a.Value; break; }
                    }
                    if (!string.IsNullOrEmpty(rId) && rels.ContainsKey(rId))
                    {
                        string t = rels[rId].TrimStart('/');
                        if (!t.StartsWith("xl/", StringComparison.OrdinalIgnoreCase)) t = "xl/" + t;
                        sheetPaths.Add(new KeyValuePair<string, string>(sName, t));
                    }
                }
            }
            if (sheetPaths.Count == 0)
            {
                int idx = 1;
                foreach (string k in files.Keys.Where(delegate(string k) { return k.ToLowerInvariant().StartsWith("xl/worksheets/sheet"); }).OrderBy(delegate(string k) { return k; }))
                {
                    sheetPaths.Add(new KeyValuePair<string, string>("Sheet " + idx++, k));
                }
            }

            foreach (KeyValuePair<string, string> sp in sheetPaths)
            {
                if (!files.ContainsKey(sp.Value)) continue;
                XmlDocument sDoc = LoadXmlSafe(files[sp.Value]);
                List<List<string>> grid = new List<List<string>>();
                int maxCol = 0;

                foreach (XmlNode rowNode in sDoc.GetElementsByTagName("row"))
                {
                    Dictionary<int, string> rowCells = new Dictionary<int, string>();
                    int colAuto = 0;
                    foreach (XmlNode cNode in rowNode.ChildNodes)
                    {
                        if (cNode.LocalName != "c") continue;
                        int colIdx = colAuto;
                        string cellRef = cNode.Attributes != null && cNode.Attributes["r"] != null ? cNode.Attributes["r"].Value : "";
                        if (!string.IsNullOrEmpty(cellRef)) colIdx = ParseExcelColIndex(cellRef);
                        colAuto = colIdx + 1;
                        if (colIdx + 1 > maxCol) maxCol = colIdx + 1;

                        string cellType = cNode.Attributes != null && cNode.Attributes["t"] != null ? cNode.Attributes["t"].Value : "";
                        string val = "";
                        foreach (XmlNode child in cNode.ChildNodes)
                        {
                            if (child.LocalName == "v" || child.LocalName == "is") val = child.InnerText;
                        }
                        if (cellType == "s")
                        {
                            int sIdx;
                            if (int.TryParse(val, out sIdx) && sIdx >= 0 && sIdx < shared.Count) val = shared[sIdx];
                        }
                        rowCells[colIdx] = val;
                    }
                    if (rowCells.Count > 0)
                    {
                        List<string> row = new List<string>(maxCol);
                        for (int c = 0; c < maxCol; c++) row.Add(rowCells.ContainsKey(c) ? rowCells[c] : "");
                        grid.Add(row);
                    }
                }

                TableSheet ts = new TableSheet();
                ts.Name = sp.Key;
                if (grid.Count > 0)
                {
                    ts.Headers = PadRow(grid[0], maxCol);
                    for (int r = 1; r < grid.Count; r++) ts.Rows.Add(PadRow(grid[r], maxCol));
                }
                result.Add(ts);
            }
            return result;
        }

        private static List<TableSheet> ParseOdsXml(byte[] xmlBytes)
        {
            List<TableSheet> list = new List<TableSheet>();
            XmlDocument doc = LoadXmlSafe(xmlBytes);
            foreach (XmlNode tbl in doc.GetElementsByTagName("table:table"))
            {
                TableSheet ts = new TableSheet();
                ts.Name = tbl.Attributes != null && tbl.Attributes["table:name"] != null ? tbl.Attributes["table:name"].Value : "Sheet";
                List<List<string>> grid = new List<List<string>>();
                foreach (XmlNode rn in tbl.ChildNodes)
                {
                    if (rn.LocalName != "table-row") continue;
                    List<string> row = new List<string>();
                    foreach (XmlNode cn in rn.ChildNodes)
                    {
                        if (cn.LocalName != "table-cell") continue;
                        int rep = 1;
                        if (cn.Attributes != null && cn.Attributes["table:number-columns-repeated"] != null)
                            int.TryParse(cn.Attributes["table:number-columns-repeated"].Value, out rep);
                        string txt = cn.InnerText.Trim();
                        if (rep > 50 && string.IsNullOrEmpty(txt)) break;
                        for (int k = 0; k < Math.Min(rep, 64); k++) row.Add(txt);
                    }
                    if (row.Any(delegate(string s) { return !string.IsNullOrEmpty(s); })) grid.Add(row);
                }
                if (grid.Count > 0)
                {
                    ts.Headers = grid[0];
                    for (int i = 1; i < grid.Count; i++) ts.Rows.Add(grid[i]);
                }
                list.Add(ts);
            }
            return list;
        }

        private static int ParseExcelColIndex(string cellRef)
        {
            int col = 0;
            for (int i = 0; i < cellRef.Length; i++)
            {
                char c = char.ToUpperInvariant(cellRef[i]);
                if (c < 'A' || c > 'Z') break;
                col = col * 26 + (c - 'A' + 1);
            }
            return Math.Max(0, col - 1);
        }

        private static List<string> PadRow(List<string> row, int cols)
        {
            List<string> padded = new List<string>(cols);
            for (int i = 0; i < cols; i++) padded.Add(i < row.Count ? (row[i] ?? "") : "");
            return padded;
        }

        public static string ParseDocxOrOdtText(string path)
        {
            Dictionary<string, byte[]> files = ExtractZipEntriesByPredicate(path, delegate(string p)
            {
                string lp = p.ToLowerInvariant();
                return lp == "word/document.xml" || lp == "content.xml";
            });
            StringBuilder sb = new StringBuilder();
            if (files.ContainsKey("word/document.xml"))
            {
                XmlDocument doc = LoadXmlSafe(files["word/document.xml"]);
                foreach (XmlNode p in doc.GetElementsByTagName("w:p"))
                {
                    string line = p.InnerText.Trim();
                    if (!string.IsNullOrEmpty(line)) sb.AppendLine(line).AppendLine();
                }
            }
            else if (files.ContainsKey("content.xml"))
            {
                XmlDocument doc = LoadXmlSafe(files["content.xml"]);
                foreach (XmlNode p in doc.GetElementsByTagName("text:p"))
                {
                    string line = p.InnerText.Trim();
                    if (!string.IsNullOrEmpty(line)) sb.AppendLine(line).AppendLine();
                }
            }
            return sb.ToString();
        }

        public static string ParsePptxOrOdpText(string path)
        {
            Dictionary<string, byte[]> files = ExtractZipEntriesByPredicate(path, delegate(string p)
            {
                string lp = p.ToLowerInvariant();
                return (lp.StartsWith("ppt/slides/slide") && lp.EndsWith(".xml")) || lp == "content.xml";
            });
            StringBuilder sb = new StringBuilder();
            if (files.ContainsKey("content.xml"))
            {
                XmlDocument doc = LoadXmlSafe(files["content.xml"]);
                int idx = 1;
                foreach (XmlNode page in doc.GetElementsByTagName("draw:page"))
                {
                    sb.AppendFormat("═══ 幻灯片 {0} ═══\r\n", idx++);
                    foreach (XmlNode p in page.SelectNodes(".//*[local-name()='p']"))
                    {
                        string t = p.InnerText.Trim();
                        if (!string.IsNullOrEmpty(t)) sb.AppendLine("  " + t);
                    }
                    sb.AppendLine();
                }
                return sb.ToString();
            }

            List<string> keys = files.Keys.OrderBy(delegate(string k)
            {
                Match m = Regex.Match(k, @"(\d+)");
                return m.Success ? int.Parse(m.Groups[1].Value) : 0;
            }).ToList();

            int slideNo = 1;
            foreach (string k in keys)
            {
                sb.AppendFormat("═══ 幻灯片 {0} ═══\r\n", slideNo++);
                XmlDocument doc = LoadXmlSafe(files[k]);
                foreach (XmlNode p in doc.GetElementsByTagName("a:p"))
                {
                    string t = p.InnerText.Trim();
                    if (!string.IsNullOrEmpty(t)) sb.AppendLine("  " + t);
                }
                sb.AppendLine();
            }
            return sb.ToString();
        }

        public static string ParseEpubText(string path)
        {
            Dictionary<string, byte[]> files = ExtractZipEntriesByPredicate(path, delegate(string p)
            {
                string lp = p.ToLowerInvariant();
                return lp.EndsWith(".xhtml") || lp.EndsWith(".html") || lp.EndsWith(".htm");
            });
            StringBuilder sb = new StringBuilder();
            int ch = 1;
            foreach (string k in files.Keys.OrderBy(delegate(string s) { return s; }))
            {
                string enc;
                string html = DecodeBytesSmart(files[k], out enc);
                string clean = StripHtml(html);
                if (!string.IsNullOrWhiteSpace(clean))
                {
                    sb.AppendFormat("── 章节 {0}: {1} ──\r\n{2}\r\n\r\n", ch++, Path.GetFileName(k), clean);
                }
                if (sb.Length > 800000) break;
            }
            return sb.ToString();
        }

        private static string StripHtml(string html)
        {
            string s = Regex.Replace(html, @"<(script|style)[^>]*>.*?</\1>", "", RegexOptions.IgnoreCase | RegexOptions.Singleline);
            s = Regex.Replace(s, @"</(p|div|h1|h2|h3|h4|li|br|tr)>", "\r\n", RegexOptions.IgnoreCase);
            s = Regex.Replace(s, @"<[^>]+>", "");
            s = s.Replace("&nbsp;", " ").Replace("&lt;", "<").Replace("&gt;", ">").Replace("&amp;", "&").Replace("&quot;", "\"");
            return Regex.Replace(s, @"(\r\n){3,}", "\r\n\r\n").Trim();
        }

        private static XmlDocument LoadXmlSafe(byte[] data)
        {
            XmlDocument doc = new XmlDocument();
            doc.XmlResolver = null;
            using (MemoryStream ms = new MemoryStream(data))
            {
                XmlReaderSettings st = new XmlReaderSettings();
                st.DtdProcessing = DtdProcessing.Ignore;
                st.XmlResolver = null;
                using (XmlReader xr = XmlReader.Create(ms, st))
                {
                    doc.Load(xr);
                }
            }
            return doc;
        }

        // MARK: 5. Dual-Engine PDF Reader & Table Extractor (PdfPig net462 Reflection + Pure .NET 4.0 Fallback)

        public static List<PdfPageContent> ExtractPdfPages(string pdfPath, out string engineName)
        {
            // Engine 1: Try bundled UglyToad.PdfPig.dll (works on Windows 7 SP1 with .NET 4.6.2 / 4.7.2 / 4.8)
            try
            {
                List<PdfPageContent> pigPages = TryExtractWithPdfPig(pdfPath);
                if (pigPages != null && pigPages.Count > 0)
                {
                    engineName = "PdfPig 无损文字层坐标引擎";
                    return pigPages;
                }
            }
            catch { }

            // Engine 2: Built-in Pure .NET 4.0 FlateDecode + BT/ET PDF Fallback (runs even on bare .NET 4.0!)
            engineName = "内置轻量 PDF 文字层解析引擎 (.NET 4.0 兼容)";
            return ExtractPdfFallbackNet40(pdfPath);
        }

        private static List<PdfPageContent> TryExtractWithPdfPig(string pdfPath)
        {
            string appDir = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
            string pigDll = Path.Combine(appDir, "UglyToad.PdfPig.dll");
            if (!File.Exists(pigDll)) return null;

            Assembly pigAsm = Assembly.LoadFrom(pigDll);
            Type pdfDocType = pigAsm.GetType("UglyToad.PdfPig.PdfDocument");
            if (pdfDocType == null) return null;

            MethodInfo openMethod = pdfDocType.GetMethod("Open", new Type[] { typeof(string) });
            if (openMethod == null) return null;

            List<PdfPageContent> pages = new List<PdfPageContent>();
            object docObj = openMethod.Invoke(null, new object[] { pdfPath });
            try
            {
                MethodInfo getPages = pdfDocType.GetMethod("GetPages");
                IEnumerable pageEnum = (IEnumerable)getPages.Invoke(docObj, null);
                int pNum = 0;
                foreach (object page in pageEnum)
                {
                    pNum++;
                    PdfPageContent pc = new PdfPageContent();
                    pc.PageNumber = pNum;

                    Type pType = page.GetType();
                    PropertyInfo textProp = pType.GetProperty("Text");
                    pc.Text = textProp != null ? ((string)textProp.GetValue(page, null) ?? "") : "";

                    // Extract positioned words for coordinate-based table reconstruction
                    MethodInfo getWords = pType.GetMethod("GetWords", Type.EmptyTypes);
                    if (getWords != null)
                    {
                        IEnumerable words = (IEnumerable)getWords.Invoke(page, null);
                        List<WordBox> boxes = new List<WordBox>();
                        foreach (object w in words)
                        {
                            Type wt = w.GetType();
                            string txt = (string)wt.GetProperty("Text").GetValue(w, null);
                            object bbox = wt.GetProperty("BoundingBox").GetValue(w, null);
                            Type bt = bbox.GetType();
                            double left = Convert.ToDouble(bt.GetProperty("Left").GetValue(bbox, null));
                            double bottom = Convert.ToDouble(bt.GetProperty("Bottom").GetValue(bbox, null));
                            double right = Convert.ToDouble(bt.GetProperty("Right").GetValue(bbox, null));
                            double top = Convert.ToDouble(bt.GetProperty("Top").GetValue(bbox, null));
                            boxes.Add(new WordBox { Text = txt, Left = left, Right = right, Bottom = bottom, Top = top });
                        }
                        pc.TableRows = ReconstructTableFromBoxes(boxes);
                        if (string.IsNullOrWhiteSpace(pc.Text) && pc.TableRows.Count > 0)
                        {
                            pc.Text = string.Join("\r\n", pc.TableRows.Select(delegate(List<string> r) { return string.Join("\t", r.ToArray()); }).ToArray());
                        }
                    }
                    pages.Add(pc);
                }
            }
            finally
            {
                IDisposable disp = docObj as IDisposable;
                if (disp != null) disp.Dispose();
            }
            return pages;
        }

        private sealed class WordBox
        {
            public string Text;
            public double Left, Right, Bottom, Top;
        }

        private static List<List<string>> ReconstructTableFromBoxes(List<WordBox> boxes)
        {
            List<List<string>> rows = new List<List<string>>();
            if (boxes == null || boxes.Count == 0) return rows;

            // Group words into horizontal lines by Y center (top-to-bottom in PDF coordinates = descending Bottom)
            boxes.Sort(delegate(WordBox a, WordBox b) { return b.Bottom.CompareTo(a.Bottom); });
            List<List<WordBox>> lines = new List<List<WordBox>>();
            foreach (WordBox wb in boxes)
            {
                double h = Math.Max(6.0, wb.Top - wb.Bottom);
                double tol = Math.Max(4.0, h * 0.55);
                List<WordBox> matched = null;
                foreach (List<WordBox> line in lines)
                {
                    if (Math.Abs(line[0].Bottom - wb.Bottom) <= tol)
                    {
                        matched = line;
                        break;
                    }
                }
                if (matched == null)
                {
                    matched = new List<WordBox>();
                    lines.Add(matched);
                }
                matched.Add(wb);
            }

            foreach (List<WordBox> line in lines)
            {
                line.Sort(delegate(WordBox a, WordBox b) { return a.Left.CompareTo(b.Left); });
                List<string> cells = new List<string>();
                StringBuilder cur = new StringBuilder();
                double prevRight = -1;
                double avgCharW = 6.0;

                foreach (WordBox w in line)
                {
                    if (prevRight >= 0)
                    {
                        double gap = w.Left - prevRight;
                        if (gap > Math.Max(11.0, avgCharW * 2.1))
                        {
                            cells.Add(cur.ToString().Trim());
                            cur.Length = 0;
                        }
                        else if (gap > 1.5 && cur.Length > 0)
                        {
                            cur.Append(' ');
                        }
                    }
                    cur.Append(w.Text);
                    prevRight = w.Right;
                    if (w.Text.Length > 0) avgCharW = Math.Max(4.0, Math.Min(14.0, (w.Right - w.Left) / w.Text.Length));
                }
                if (cur.Length > 0) cells.Add(cur.ToString().Trim());
                if (cells.Count > 0) rows.Add(cells);
            }
            return rows;
        }

        private static List<PdfPageContent> ExtractPdfFallbackNet40(string pdfPath)
        {
            byte[] raw = File.ReadAllBytes(pdfPath);
            string latin = Encoding.GetEncoding("ISO-8859-1").GetString(raw);
            List<PdfPageContent> pages = new List<PdfPageContent>();
            MatchCollection streams = Regex.Matches(latin, @"stream\r?\n(.*?)\r?\nendstream", RegexOptions.Singleline);
            int pNo = 0;
            foreach (Match sm in streams)
            {
                int start = sm.Groups[1].Index;
                int len = sm.Groups[1].Length;
                if (len < 6) continue;
                byte[] chunk = new byte[len];
                Buffer.BlockCopy(raw, start, chunk, 0, len);
                byte[] dec = TryZlibDecompress(chunk) ?? chunk;
                string content = Encoding.GetEncoding("ISO-8859-1").GetString(dec);
                if (!content.Contains("BT") || (!content.Contains("Tj") && !content.Contains("TJ"))) continue;

                StringBuilder pageSb = new StringBuilder();
                foreach (Match m in Regex.Matches(content, @"\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj"))
                {
                    pageSb.Append(UnescapePdfLiteral(m.Groups[1].Value)).Append(' ');
                }
                string txt = pageSb.ToString().Trim();
                if (!string.IsNullOrEmpty(txt))
                {
                    pNo++;
                    PdfPageContent pc = new PdfPageContent();
                    pc.PageNumber = pNo;
                    pc.Text = txt;
                    foreach (string line in txt.Split('\n'))
                    {
                        string t = line.Trim();
                        if (!string.IsNullOrEmpty(t)) pc.TableRows.Add(new List<string>(Regex.Split(t, @"\s{2,}|\t")));
                    }
                    pages.Add(pc);
                }
            }
            if (pages.Count == 0)
            {
                PdfPageContent empty = new PdfPageContent();
                empty.PageNumber = 1;
                empty.Text = "（该 PDF 为扫描图像版或使用高级字体编码，建议在 Windows 7 上升级 .NET Framework 4.8 或使用 Windows 11 版进行 OCR 识别。）";
                pages.Add(empty);
            }
            return pages;
        }

        private static byte[] TryZlibDecompress(byte[] data)
        {
            if (data.Length < 6 || data[0] != 0x78) return null;
            try
            {
                using (MemoryStream ms = new MemoryStream(data, 2, data.Length - 2))
                using (DeflateStream ds = new DeflateStream(ms, CompressionMode.Decompress))
                using (MemoryStream outMs = new MemoryStream())
                {
                    byte[] buf = new byte[16384];
                    int r;
                    while ((r = ds.Read(buf, 0, buf.Length)) > 0) outMs.Write(buf, 0, r);
                    return outMs.ToArray();
                }
            }
            catch { return null; }
        }

        private static string UnescapePdfLiteral(string s)
        {
            return s.Replace(@"\(", "(").Replace(@"\)", ")").Replace(@"\\", @"\").Replace(@"\n", "\n").Replace(@"\r", "\r").Replace(@"\t", "\t");
        }

        // MARK: 6. PDF -> Excel (.xlsx) / CSV / Word (.docx) / Markdown + 4-Dimension Quality Audit

        public static PdfAuditReport ConvertPdfToExcelOrCsv(string pdfPath, string outputPath, bool multiSheet, out List<TableSheet> outSheets)
        {
            string engine;
            List<PdfPageContent> pages = ExtractPdfPages(pdfPath, out engine);
            PdfAuditReport audit = new PdfAuditReport();
            audit.EngineUsed = engine;
            audit.TotalPages = pages.Count;

            outSheets = new List<TableSheet>();
            List<List<string>> mergedAll = new List<List<string>>();
            string firstHeaderSig = null;

            foreach (PdfPageContent p in pages)
            {
                if (p.TableRows.Count == 0 && string.IsNullOrWhiteSpace(p.Text))
                {
                    audit.EmptyPages++;
                    continue;
                }
                List<List<string>> pageRows = p.TableRows.Count > 0 ? p.TableRows :
                    p.Text.Split('\n').Where(delegate(string l) { return !string.IsNullOrWhiteSpace(l); })
                          .Select(delegate(string l) { return new List<string>(Regex.Split(l.Trim(), @"\s{2,}|\t")); }).ToList();

                if (multiSheet)
                {
                    TableSheet ts = new TableSheet();
                    ts.Name = "第" + p.PageNumber + "页";
                    if (pageRows.Count > 0)
                    {
                        ts.Headers = pageRows[0];
                        for (int i = 1; i < pageRows.Count; i++) ts.Rows.Add(pageRows[i]);
                    }
                    outSheets.Add(ts);
                }
                else
                {
                    for (int i = 0; i < pageRows.Count; i++)
                    {
                        string sig = string.Join("|", pageRows[i].ToArray()).Trim();
                        if (mergedAll.Count == 0)
                        {
                            firstHeaderSig = sig;
                            mergedAll.Add(pageRows[i]);
                        }
                        else if (i == 0 && !string.IsNullOrEmpty(firstHeaderSig) && sig == firstHeaderSig)
                        {
                            audit.DuplicateHeaderRowsRemoved++;
                        }
                        else
                        {
                            mergedAll.Add(pageRows[i]);
                        }
                    }
                }
            }

            if (!multiSheet)
            {
                TableSheet merged = new TableSheet();
                merged.Name = "PDF合并表格";
                if (mergedAll.Count > 0)
                {
                    merged.Headers = mergedAll[0];
                    for (int i = 1; i < mergedAll.Count; i++) merged.Rows.Add(mergedAll[i]);
                }
                outSheets.Add(merged);
            }

            // Compute 4-Dimension Quality Audit
            int maxCols = 0;
            int totalChars = 0;
            int badChars = 0;
            Dictionary<int, int> colCounts = new Dictionary<int, int>();

            foreach (TableSheet s in outSheets)
            {
                List<List<string>> every = new List<List<string>>();
                if (s.Headers.Count > 0) every.Add(s.Headers);
                every.AddRange(s.Rows);
                audit.TotalRows += every.Count;

                foreach (List<string> r in every)
                {
                    if (r.Count > maxCols) maxCols = r.Count;
                    colCounts[r.Count] = colCounts.ContainsKey(r.Count) ? colCounts[r.Count] + 1 : 1;
                    foreach (string cell in r)
                    {
                        if (string.IsNullOrEmpty(cell)) continue;
                        totalChars += cell.Length;
                        for (int k = 0; k < cell.Length; k++)
                        {
                            char c = cell[k];
                            if (c == '\uFFFD' || (c >= 0xE000 && c <= 0xF8FF)) badChars++;
                        }
                    }
                }
            }

            int modeCols = 1;
            int modeFreq = 0;
            foreach (KeyValuePair<int, int> kv in colCounts)
            {
                if (kv.Value > modeFreq) { modeFreq = kv.Value; modeCols = kv.Key; }
            }
            foreach (KeyValuePair<int, int> kv in colCounts)
            {
                if (kv.Key != modeCols) audit.ColumnMismatchRows += kv.Value;
            }

            audit.MaxColumns = maxCols;
            audit.GarbledRatioPercent = totalChars > 0 ? Math.Round(badChars * 100.0 / totalChars, 2) : 0.0;

            audit.Findings.Add(string.Format("1. 分列与结构：共 {0} 页（空白/纯图页 {1} 页），提取 {2} 行，最大 {3} 列，主列宽 {4} 列。",
                audit.TotalPages, audit.EmptyPages, audit.TotalRows, audit.MaxColumns, modeCols));
            audit.Findings.Add(string.Format("2. 列对齐核验：列数偏离主列宽的行共 {0} 行{1}。",
                audit.ColumnMismatchRows, audit.ColumnMismatchRows == 0 ? "（结构整齐）" : "（可能存在合并单元格或标题行）"));
            audit.Findings.Add(string.Format("3. 字符与编码健康度：乱码/私用区字符占比 {0:F2}%（{1}）。",
                audit.GarbledRatioPercent, audit.GarbledRatioPercent < 0.5 ? "正常" : "存在自定义字体映射风险"));
            audit.Findings.Add(string.Format("4. 跨页表头去重：已自动合并/剔除重复表头 {0} 行，输出 {1} 个工作表。",
                audit.DuplicateHeaderRowsRemoved, outSheets.Count));

            if (audit.TotalRows == 0 || audit.EmptyPages == audit.TotalPages)
                audit.OverallGrade = "需注意（疑似纯扫描图片 PDF）";
            else if (audit.GarbledRatioPercent > 1.0)
                audit.OverallGrade = "建议人工复核（存在字符映射异常）";
            else
                audit.OverallGrade = "通过（电子文字层无损提取）";

            if (outputPath.EndsWith(".csv", StringComparison.OrdinalIgnoreCase))
            {
                WriteCsv(outputPath, outSheets[0]);
            }
            else
            {
                WriteMultiSheetXlsx(outputPath, outSheets);
            }
            return audit;
        }

        // MARK: 7. OpenXML Writers (.xlsx / .docx / .csv / .sql / .md / Single-Page Image PDF)

        public static void WriteCsv(string outPath, TableSheet sheet)
        {
            StringBuilder sb = new StringBuilder();
            if (sheet.Headers.Count > 0) sb.AppendLine(JoinCsvRow(sheet.Headers));
            foreach (List<string> r in sheet.Rows) sb.AppendLine(JoinCsvRow(r));
            File.WriteAllText(outPath, sb.ToString(), new UTF8Encoding(true));
        }

        private static string JoinCsvRow(List<string> row)
        {
            return string.Join(",", row.Select(delegate(string s)
            {
                string v = s ?? "";
                if (v.IndexOfAny(new char[] { ',', '"', '\r', '\n' }) >= 0) return "\"" + v.Replace("\"", "\"\"") + "\"";
                return v;
            }).ToArray());
        }

        public static void WriteMultiSheetXlsx(string outPath, List<TableSheet> sheets)
        {
            if (sheets == null || sheets.Count == 0)
            {
                TableSheet def = new TableSheet();
                def.Name = "Sheet1";
                sheets = new List<TableSheet> { def };
            }

            List<KeyValuePair<string, byte[]>> entries = new List<KeyValuePair<string, byte[]>>();
            StringBuilder ct = new StringBuilder();
            ct.Append("<?xml version=\"1.0\" encoding=\"UTF-8\"?><Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">");
            ct.Append("<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>");
            ct.Append("<Default Extension=\"xml\" ContentType=\"application/xml\"/>");
            ct.Append("<Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/>");

            StringBuilder wb = new StringBuilder();
            wb.Append("<?xml version=\"1.0\" encoding=\"UTF-8\"?><workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><sheets>");

            StringBuilder wbRels = new StringBuilder();
            wbRels.Append("<?xml version=\"1.0\" encoding=\"UTF-8\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">");

            for (int i = 0; i < sheets.Count; i++)
            {
                int id = i + 1;
                string sName = SanitizeSheetName(sheets[i].Name, id);
                ct.AppendFormat("<Override PartName=\"/xl/worksheets/sheet{0}.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>", id);
                wb.AppendFormat("<sheet name=\"{0}\" sheetId=\"{1}\" r:id=\"rId{1}\"/>", XmlEsc(sName), id);
                wbRels.AppendFormat("<Relationship Id=\"rId{0}\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet{0}.xml\"/>", id);

                StringBuilder sx = new StringBuilder();
                sx.Append("<?xml version=\"1.0\" encoding=\"UTF-8\"?><worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><sheetData>");
                List<List<string>> allRows = new List<List<string>>();
                if (sheets[i].Headers.Count > 0) allRows.Add(sheets[i].Headers);
                allRows.AddRange(sheets[i].Rows);

                for (int r = 0; r < allRows.Count; r++)
                {
                    int rowNum = r + 1;
                    sx.AppendFormat("<row r=\"{0}\">", rowNum);
                    List<string> row = allRows[r];
                    for (int c = 0; c < row.Count; c++)
                    {
                        string val = row[c] ?? "";
                        string cRef = ExcelColName(c) + rowNum;
                        double num = 0;
                        if (r > 0 && !string.IsNullOrEmpty(val) && double.TryParse(val, NumberStyles.Float, CultureInfo.InvariantCulture, out num) &&
                            (!val.StartsWith("0") || val == "0"))
                        {
                            sx.AppendFormat(CultureInfo.InvariantCulture, "<c r=\"{0}\"><v>{1}</v></c>", cRef, num);
                        }
                        else
                        {
                            sx.AppendFormat("<c r=\"{0}\" t=\"inlineStr\"><is><t xml:space=\"preserve\">{1}</t></is></c>", cRef, XmlEsc(val));
                        }
                    }
                    sx.Append("</row>");
                }
                sx.Append("</sheetData></worksheet>");
                entries.Add(new KeyValuePair<string, byte[]>("xl/worksheets/sheet" + id + ".xml", Encoding.UTF8.GetBytes(sx.ToString())));
            }

            ct.Append("</Types>");
            wb.Append("</sheets></workbook>");
            wbRels.Append("</Relationships>");

            string rootRels = "<?xml version=\"1.0\" encoding=\"UTF-8\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/></Relationships>";
            entries.Insert(0, new KeyValuePair<string, byte[]>("[Content_Types].xml", Encoding.UTF8.GetBytes(ct.ToString())));
            entries.Insert(1, new KeyValuePair<string, byte[]>("_rels/.rels", Encoding.UTF8.GetBytes(rootRels)));
            entries.Insert(2, new KeyValuePair<string, byte[]>("xl/workbook.xml", Encoding.UTF8.GetBytes(wb.ToString())));
            entries.Insert(3, new KeyValuePair<string, byte[]>("xl/_rels/workbook.xml.rels", Encoding.UTF8.GetBytes(wbRels.ToString())));

            CreateZipFromEntries(outPath, entries);
        }

        public static void WriteDocx(string outPath, string title, IEnumerable<string> paragraphs)
        {
            StringBuilder body = new StringBuilder();
            body.Append("<?xml version=\"1.0\" encoding=\"UTF-8\"?><w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:body>");
            if (!string.IsNullOrEmpty(title))
            {
                body.AppendFormat("<w:p><w:r><w:rPr><w:b/><w:sz w:val=\"32\"/></w:rPr><w:t xml:space=\"preserve\">{0}</w:t></w:r></w:p>", XmlEsc(title));
            }
            foreach (string para in paragraphs)
            {
                body.AppendFormat("<w:p><w:r><w:t xml:space=\"preserve\">{0}</w:t></w:r></w:p>", XmlEsc(para ?? ""));
            }
            body.Append("</w:body></w:document>");

            string ct = "<?xml version=\"1.0\" encoding=\"UTF-8\"?><Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/></Types>";
            string rels = "<?xml version=\"1.0\" encoding=\"UTF-8\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"word/document.xml\"/></Relationships>";

            List<KeyValuePair<string, byte[]>> entries = new List<KeyValuePair<string, byte[]>>
            {
                new KeyValuePair<string, byte[]>("[Content_Types].xml", Encoding.UTF8.GetBytes(ct)),
                new KeyValuePair<string, byte[]>("_rels/.rels", Encoding.UTF8.GetBytes(rels)),
                new KeyValuePair<string, byte[]>("word/document.xml", Encoding.UTF8.GetBytes(body.ToString()))
            };
            CreateZipFromEntries(outPath, entries);
        }

        public static void WriteImagesToPdf(string[] imagePaths, string outPdfPath)
        {
            using (FileStream fs = new FileStream(outPdfPath, FileMode.Create, FileAccess.Write))
            {
                List<long> offsets = new List<long>();
                Action<string> writeAscii = delegate(string s)
                {
                    byte[] b = Encoding.ASCII.GetBytes(s);
                    fs.Write(b, 0, b.Length);
                };

                writeAscii("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
                // Obj 1 = Catalog, Obj 2 = Pages, then per image: Page, Image XObject, Content stream
                int pageCount = imagePaths.Length;
                List<int> pageObjIds = new List<int>();
                for (int i = 0; i < pageCount; i++) pageObjIds.Add(3 + i * 3);

                offsets.Add(fs.Position); // 1
                writeAscii("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

                offsets.Add(fs.Position); // 2
                writeAscii(string.Format("2 0 obj\n<< /Type /Pages /Kids [{0}] /Count {1} >>\nendobj\n",
                    string.Join(" ", pageObjIds.Select(delegate(int id) { return id + " 0 R"; }).ToArray()), pageCount));

                for (int i = 0; i < pageCount; i++)
                {
                    byte[] jpegBytes;
                    int w, h;
                    using (Image img = Image.FromFile(imagePaths[i]))
                    {
                        w = img.Width;
                        h = img.Height;
                        using (MemoryStream ms = new MemoryStream())
                        {
                            img.Save(ms, ImageFormat.Jpeg);
                            jpegBytes = ms.ToArray();
                        }
                    }

                    double ptW = 595.0;
                    double ptH = Math.Max(100.0, ptW * h / Math.Max(1, w));
                    int pId = 3 + i * 3;
                    int imgId = pId + 1;
                    int cId = pId + 2;

                    offsets.Add(fs.Position);
                    writeAscii(string.Format(CultureInfo.InvariantCulture,
                        "{0} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {1:F1} {2:F1}] /Resources << /XObject << /Im0 {3} 0 R >> >> /Contents {4} 0 R >>\nendobj\n",
                        pId, ptW, ptH, imgId, cId));

                    offsets.Add(fs.Position);
                    writeAscii(string.Format(
                        "{0} 0 obj\n<< /Type /XObject /Subtype /Image /Width {1} /Height {2} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length {3} >>\nstream\n",
                        imgId, w, h, jpegBytes.Length));
                    fs.Write(jpegBytes, 0, jpegBytes.Length);
                    writeAscii("\nendstream\nendobj\n");

                    string cmd = string.Format(CultureInfo.InvariantCulture, "q\n{0:F1} 0 0 {1:F1} 0 0 cm\n/Im0 Do\nQ\n", ptW, ptH);
                    offsets.Add(fs.Position);
                    writeAscii(string.Format("{0} 0 obj\n<< /Length {1} >>\nstream\n{2}endstream\nendobj\n", cId, cmd.Length, cmd));
                }

                long xrefPos = fs.Position;
                writeAscii(string.Format("xref\n0 {0}\n0000000000 65535 f \n", offsets.Count + 1));
                foreach (long off in offsets) writeAscii(string.Format("{0:D10} 00000 n \n", off));
                writeAscii(string.Format("trailer\n<< /Size {0} /Root 1 0 R >>\nstartxref\n{1}\n%%EOF\n", offsets.Count + 1, xrefPos));
            }
        }

        private static string ExcelColName(int col)
        {
            string name = "";
            int n = col + 1;
            while (n > 0)
            {
                int rem = (n - 1) % 26;
                name = (char)('A' + rem) + name;
                n = (n - 1) / 26;
            }
            return name;
        }

        private static string SanitizeSheetName(string name, int fallbackIdx)
        {
            string s = Regex.Replace(name ?? "", @"[\[\]\:\*\?\/\\]", "_").Trim();
            if (string.IsNullOrEmpty(s)) s = "Sheet" + fallbackIdx;
            return s.Length > 31 ? s.Substring(0, 31) : s;
        }

        private static string XmlEsc(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            StringBuilder sb = new StringBuilder(s.Length);
            for (int i = 0; i < s.Length; i++)
            {
                char c = s[i];
                if (c == '&') sb.Append("&amp;");
                else if (c == '<') sb.Append("&lt;");
                else if (c == '>') sb.Append("&gt;");
                else if (c == '"') sb.Append("&quot;");
                else if (c == '\'') sb.Append("&apos;");
                else if (c >= 0x20 || c == '\t' || c == '\r' || c == '\n') sb.Append(c);
            }
            return sb.ToString();
        }

        // MARK: 8. Memory-Mapped Hex Viewer & Windows PE Analyzer

        public static string RenderHexPage(string path, long startRow, int rowCount, out long fileSize)
        {
            FileInfo fi = new FileInfo(path);
            fileSize = fi.Exists ? fi.Length : 0;
            if (fileSize == 0) return "（空文件 · 0 B）";

            long startOff = Math.Max(0, startRow * 16L);
            if (startOff >= fileSize) return "";
            int toRead = (int)Math.Min(rowCount * 16L, fileSize - startOff);
            byte[] buf = new byte[toRead];

            using (FileStream fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
            {
                fs.Seek(startOff, SeekOrigin.Begin);
                int got = 0;
                while (got < toRead)
                {
                    int r = fs.Read(buf, got, toRead - got);
                    if (r <= 0) break;
                    got += r;
                }
            }

            StringBuilder sb = new StringBuilder(rowCount * 82);
            for (int i = 0; i < buf.Length; i += 16)
            {
                sb.AppendFormat("{0:X8}  ", startOff + i);
                for (int j = 0; j < 16; j++)
                {
                    if (j == 8) sb.Append(' ');
                    if (i + j < buf.Length) sb.AppendFormat("{0:X2} ", buf[i + j]);
                    else sb.Append("   ");
                }
                sb.Append(" |");
                for (int j = 0; j < 16 && i + j < buf.Length; j++)
                {
                    byte b = buf[i + j];
                    sb.Append(b >= 32 && b < 127 ? (char)b : '.');
                }
                sb.AppendLine("|");
            }
            return sb.ToString();
        }

        public static string AnalyzePeHeader(string path)
        {
            byte[] b = ReadHeadBytes(path, 4096);
            if (b.Length < 64 || b[0] != 0x4D || b[1] != 0x5A) return "非标准 Windows PE 文件。";
            int pe = BitConverter.ToInt32(b, 60);
            if (pe < 0 || pe + 24 > b.Length || b[pe] != 'P' || b[pe + 1] != 'E') return "DOS Stub 可执行文件（无 PE 扩展头）。";
            ushort mach = BitConverter.ToUInt16(b, pe + 4);
            ushort sections = BitConverter.ToUInt16(b, pe + 6);
            uint ts = BitConverter.ToUInt32(b, pe + 8);
            ushort optSize = BitConverter.ToUInt16(b, pe + 20);
            string arch = mach == 0x014C ? "x86 (32-bit)" : (mach == 0x8664 ? "x64 (64-bit)" : (mach == 0xAA64 ? "ARM64" : string.Format("0x{0:X4}", mach)));
            DateTime dt = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc).AddSeconds(ts).ToLocalTime();

            StringBuilder sb = new StringBuilder();
            sb.AppendFormat("目标架构: {0}\r\n区段数量: {1}\r\n编译时间戳: {2:yyyy-MM-dd HH:mm:ss}\r\n\r\n", arch, sections, dt);
            sb.AppendLine("区段名      虚拟地址(RVA)  虚拟大小      原始偏移      原始大小");
            sb.AppendLine("──────────────────────────────────────────────────────────────");

            int secOff = pe + 24 + optSize;
            for (int i = 0; i < sections && secOff + 40 <= b.Length; i++, secOff += 40)
            {
                string name = Encoding.ASCII.GetString(b, secOff, 8).TrimEnd('\0');
                uint vSize = BitConverter.ToUInt32(b, secOff + 8);
                uint vAddr = BitConverter.ToUInt32(b, secOff + 12);
                uint rSize = BitConverter.ToUInt32(b, secOff + 16);
                uint rOff = BitConverter.ToUInt32(b, secOff + 20);
                sb.AppendFormat("{0,-10}  0x{1:X8}     0x{2:X8}    0x{3:X8}    0x{4:X8}\r\n", name, vAddr, vSize, rOff, rSize);
            }
            return sb.ToString();
        }

        // MARK: 9. Security: Hashes, Certificate/JWT Inspector, AES-256-CBC+HMAC Vault & LCS Diff

        public static string ComputeHashHex(string path, string algoName)
        {
            using (HashAlgorithm ha = CreateHashAlgo(algoName))
            using (FileStream fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
            {
                byte[] h = ha.ComputeHash(fs);
                return BitConverter.ToString(h).Replace("-", "").ToLowerInvariant();
            }
        }

        private static HashAlgorithm CreateHashAlgo(string name)
        {
            switch ((name ?? "").ToUpperInvariant())
            {
                case "MD5": return MD5.Create();
                case "SHA1":
                case "SHA-1": return SHA1.Create();
                case "SHA512":
                case "SHA-512": return SHA512.Create();
                default: return SHA256.Create();
            }
        }

        public static string InspectCertOrJwt(string path)
        {
            string ext = (Path.GetExtension(path) ?? "").ToLowerInvariant();
            if (ext == ".jwt")
            {
                string raw = File.ReadAllText(path).Trim();
                string[] parts = raw.Split('.');
                StringBuilder sb = new StringBuilder();
                sb.AppendLine("═══ JWT 令牌解析 ═══");
                if (parts.Length >= 2)
                {
                    sb.AppendLine("\r\n[Header]");
                    sb.AppendLine(DecodeBase64Url(parts[0]));
                    sb.AppendLine("\r\n[Payload]");
                    sb.AppendLine(DecodeBase64Url(parts[1]));
                    sb.AppendLine("\r\n[Signature]");
                    sb.AppendLine(parts.Length > 2 ? parts[2] : "（无签名段）");
                }
                else sb.AppendLine("非标准三段式 JWT 格式。");
                return sb.ToString();
            }
            try
            {
                X509Certificate2 cert = new X509Certificate2(path);
                StringBuilder sb = new StringBuilder();
                sb.AppendLine("═══ X.509 数字证书信息 ═══");
                sb.AppendLine("主题 (Subject): " + cert.Subject);
                sb.AppendLine("颁发者 (Issuer): " + cert.Issuer);
                sb.AppendLine("序列号 (Serial): " + cert.SerialNumber);
                sb.AppendLine("生效时间: " + cert.NotBefore.ToString("yyyy-MM-dd HH:mm:ss"));
                sb.AppendLine("过期时间: " + cert.NotAfter.ToString("yyyy-MM-dd HH:mm:ss") + (DateTime.Now > cert.NotAfter ? "  [已过期]" : "  [有效]"));
                sb.AppendLine("签名算法: " + cert.SignatureAlgorithm.FriendlyName);
                sb.AppendLine("SHA-1 指纹: " + cert.Thumbprint);
                return sb.ToString();
            }
            catch (Exception ex)
            {
                string enc;
                bool trunc;
                return "无法以 X.509 解析证书（" + ex.Message + "），原文内容：\r\n\r\n" + ReadTextSmart(path, 65536, out enc, out trunc);
            }
        }

        private static string DecodeBase64Url(string s)
        {
            string b64 = s.Replace('-', '+').Replace('_', '/');
            while (b64.Length % 4 != 0) b64 += "=";
            try { return Encoding.UTF8.GetString(Convert.FromBase64String(b64)); }
            catch { return s; }
        }

        // Win7-compatible Authenticated Encryption Vault (.spvault: PBKDF2 + AES-256-CBC + HMAC-SHA256)
        private static readonly byte[] VaultMagic = Encoding.ASCII.GetBytes("SPVWIN71");

        public static void EncryptVaultFile(string inputPath, string outputPath, string password)
        {
            if (string.IsNullOrEmpty(password)) throw new ArgumentException("请输入加密口令。");
            byte[] salt = new byte[32];
            byte[] iv = new byte[16];
            using (RNGCryptoServiceProvider rng = new RNGCryptoServiceProvider())
            {
                rng.GetBytes(salt);
                rng.GetBytes(iv);
            }
            byte[] encKey, macKey;
            DeriveVaultKeys(password, salt, out encKey, out macKey);

            string origName = Path.GetFileName(inputPath);
            byte[] nameBytes = Encoding.UTF8.GetBytes(origName);
            byte[] plain = File.ReadAllBytes(inputPath);

            byte[] cipher;
            using (AesManaged aes = new AesManaged())
            {
                aes.KeySize = 256;
                aes.Mode = CipherMode.CBC;
                aes.Padding = PaddingMode.PKCS7;
                aes.Key = encKey;
                aes.IV = iv;
                using (MemoryStream ms = new MemoryStream())
                using (CryptoStream cs = new CryptoStream(ms, aes.CreateEncryptor(), CryptoStreamMode.Write))
                {
                    cs.Write(BitConverter.GetBytes(nameBytes.Length), 0, 4);
                    cs.Write(nameBytes, 0, nameBytes.Length);
                    cs.Write(plain, 0, plain.Length);
                    cs.FlushFinalBlock();
                    cipher = ms.ToArray();
                }
            }

            byte[] mac;
            using (HMACSHA256 hmac = new HMACSHA256(macKey))
            {
                using (MemoryStream ms = new MemoryStream())
                {
                    ms.Write(VaultMagic, 0, VaultMagic.Length);
                    ms.Write(salt, 0, salt.Length);
                    ms.Write(iv, 0, iv.Length);
                    ms.Write(cipher, 0, cipher.Length);
                    mac = hmac.ComputeHash(ms.ToArray());
                }
            }

            using (FileStream outFs = new FileStream(outputPath, FileMode.Create, FileAccess.Write))
            {
                outFs.Write(VaultMagic, 0, VaultMagic.Length);
                outFs.Write(salt, 0, salt.Length);
                outFs.Write(iv, 0, iv.Length);
                outFs.Write(mac, 0, mac.Length);
                outFs.Write(cipher, 0, cipher.Length);
            }
        }

        public static string DecryptVaultFile(string vaultPath, string outDir, string password)
        {
            byte[] all = File.ReadAllBytes(vaultPath);
            if (all.Length < 88) throw new InvalidDataException("无效的保险库文件。");
            for (int i = 0; i < 8; i++)
                if (all[i] != VaultMagic[i]) throw new InvalidDataException("该 .spvault 容器格式版本不匹配（此文件需由 Windows 11 版或对应加密版本解密）。");

            byte[] salt = new byte[32]; Buffer.BlockCopy(all, 8, salt, 0, 32);
            byte[] iv = new byte[16]; Buffer.BlockCopy(all, 40, iv, 0, 16);
            byte[] storedMac = new byte[32]; Buffer.BlockCopy(all, 56, storedMac, 0, 32);
            byte[] cipher = new byte[all.Length - 88]; Buffer.BlockCopy(all, 88, cipher, 0, cipher.Length);

            byte[] encKey, macKey;
            DeriveVaultKeys(password, salt, out encKey, out macKey);

            using (HMACSHA256 hmac = new HMACSHA256(macKey))
            using (MemoryStream ms = new MemoryStream())
            {
                ms.Write(VaultMagic, 0, 8);
                ms.Write(salt, 0, 32);
                ms.Write(iv, 0, 16);
                ms.Write(cipher, 0, cipher.Length);
                byte[] calcMac = hmac.ComputeHash(ms.ToArray());
                int diff = 0;
                for (int i = 0; i < 32; i++) diff |= (calcMac[i] ^ storedMac[i]);
                if (diff != 0) throw new CryptographicException("口令错误或文件已被篡改。");
            }

            byte[] plain;
            using (AesManaged aes = new AesManaged())
            {
                aes.KeySize = 256;
                aes.Mode = CipherMode.CBC;
                aes.Padding = PaddingMode.PKCS7;
                aes.Key = encKey;
                aes.IV = iv;
                using (MemoryStream ms = new MemoryStream(cipher))
                using (CryptoStream cs = new CryptoStream(ms, aes.CreateDecryptor(), CryptoStreamMode.Read))
                using (MemoryStream outMs = new MemoryStream())
                {
                    byte[] buf = new byte[65536];
                    int r;
                    while ((r = cs.Read(buf, 0, buf.Length)) > 0) outMs.Write(buf, 0, r);
                    plain = outMs.ToArray();
                }
            }

            int nameLen = BitConverter.ToInt32(plain, 0);
            string origName = Encoding.UTF8.GetString(plain, 4, nameLen);
            Directory.CreateDirectory(outDir);
            string outFile = Path.Combine(outDir, Path.GetFileName(origName));
            using (FileStream fs = new FileStream(outFile, FileMode.Create, FileAccess.Write))
            {
                fs.Write(plain, 4 + nameLen, plain.Length - 4 - nameLen);
            }
            return outFile;
        }

        private static void DeriveVaultKeys(string password, byte[] salt, out byte[] encKey, out byte[] macKey)
        {
            using (Rfc2898DeriveBytes kdf = new Rfc2898DeriveBytes(password, salt, 60000))
            {
                encKey = kdf.GetBytes(32);
                macKey = kdf.GetBytes(32);
            }
        }

        public static List<DiffLine> ComputeLineDiff(string leftText, string rightText)
        {
            string[] a = (leftText ?? "").Replace("\r\n", "\n").Split('\n');
            string[] b = (rightText ?? "").Replace("\r\n", "\n").Split('\n');
            int n = Math.Min(a.Length, 1500);
            int m = Math.Min(b.Length, 1500);

            int[,] dp = new int[n + 1, m + 1];
            for (int i = n - 1; i >= 0; i--)
            {
                for (int j = m - 1; j >= 0; j--)
                {
                    if (a[i] == b[j]) dp[i, j] = dp[i + 1, j + 1] + 1;
                    else dp[i, j] = Math.Max(dp[i + 1, j], dp[i, j + 1]);
                }
            }

            List<DiffLine> result = new List<DiffLine>();
            int x = 0, y = 0;
            while (x < n && y < m)
            {
                if (a[x] == b[y])
                {
                    result.Add(new DiffLine { Kind = ' ', LeftLine = x + 1, RightLine = y + 1, Text = a[x] });
                    x++; y++;
                }
                else if (dp[x + 1, y] >= dp[x, y + 1])
                {
                    result.Add(new DiffLine { Kind = '-', LeftLine = x + 1, RightLine = 0, Text = a[x] });
                    x++;
                }
                else
                {
                    result.Add(new DiffLine { Kind = '+', LeftLine = 0, RightLine = y + 1, Text = b[y] });
                    y++;
                }
            }
            while (x < n) { result.Add(new DiffLine { Kind = '-', LeftLine = x + 1, RightLine = 0, Text = a[x] }); x++; }
            while (y < m) { result.Add(new DiffLine { Kind = '+', LeftLine = 0, RightLine = y + 1, Text = b[y] }); y++; }
            return result;
        }
    }
}
