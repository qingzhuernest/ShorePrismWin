using System.Buffers.Binary;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace ShorePrismApp.Services;

public sealed record VaultHeaderSummary(
    string Format,
    bool HasPassphrase,
    bool HasKeyfiles,
    int KeyfileCount,
    bool IsFolderBundle,
    int Pbkdf2Rounds,
    long FileSize
);

public sealed record VaultMetadata(string OriginalName, long OriginalSize, bool IsFolderBundle, long CreatedUnix);

/// <summary>
/// Native streaming file & folder encryption vault (PBKDF2-SHA512 + optional arbitrary keyfiles + AES-256-GCM 1MB chunks).
/// Supports Chinese/English passphrases, any file(s) as keyfile, flat RAM streaming, and folder auto-zip/unzip.
/// </summary>
public static class DesktopCryptoVault
{
    private static readonly byte[] Magic = Encoding.ASCII.GetBytes("SPVAULT1");
    private const int HeaderSize = 64;
    private const int ChunkSize = 1024 * 1024; // 1 MB streaming chunks
    private const int DefaultRounds = 200_000;
    private const ushort FlagPassphrase = 1 << 0;
    private const ushort FlagKeyfiles = 1 << 1;
    private const ushort FlagFolderBundle = 1 << 2;

    public static VaultHeaderSummary? InspectHeader(string path)
    {
        if (!File.Exists(path)) return null;
        var fi = new FileInfo(path);
        if (fi.Length < HeaderSize) return null;

        using var fs = File.OpenRead(path);
        var hdr = new byte[HeaderSize];
        if (fs.Read(hdr, 0, HeaderSize) < HeaderSize) return null;

        if (hdr.AsSpan(0, 8).SequenceEqual(Magic))
        {
            ushort flags = BinaryPrimitives.ReadUInt16LittleEndian(hdr.AsSpan(10, 2));
            int keyfileCount = BinaryPrimitives.ReadInt32LittleEndian(hdr.AsSpan(12, 4));
            int rounds = BinaryPrimitives.ReadInt32LittleEndian(hdr.AsSpan(16, 4));
            return new VaultHeaderSummary(
                "ShorePrism Vault (.spvault · AES-256-GCM + PBKDF2-SHA512)",
                (flags & FlagPassphrase) != 0,
                (flags & FlagKeyfiles) != 0,
                keyfileCount,
                (flags & FlagFolderBundle) != 0,
                rounds,
                fi.Length
            );
        }

        if (Encoding.ASCII.GetString(hdr, 0, 6) == "MVENC2")
        {
            ushort flags = BinaryPrimitives.ReadUInt16LittleEndian(hdr.AsSpan(10, 2));
            int keyfileCount = BinaryPrimitives.ReadInt32LittleEndian(hdr.AsSpan(12, 4));
            int rounds = BinaryPrimitives.ReadInt32LittleEndian(hdr.AsSpan(20, 4));
            return new VaultHeaderSummary(
                "ShorePrism macOS Vault (.mvenc · ML-KEM-1024)",
                (flags & 0x0001) != 0,
                (flags & 0x0002) != 0,
                keyfileCount,
                (flags & 0x0004) != 0,
                rounds,
                fi.Length
            );
        }

        return null;
    }

    public static async Task<string> EncryptAsync(
        string inputPath,
        string outputVaultPath,
        string passphrase,
        IReadOnlyList<string> keyfilePaths,
        IProgress<string>? progress = null)
    {
        if (string.IsNullOrEmpty(passphrase) && keyfilePaths.Count == 0)
            throw new InvalidOperationException(L.S("请至少输入密码或选择一个密钥文件。", "Please enter a passphrase or select at least one keyfile."));

        bool isFolder = Directory.Exists(inputPath);
        if (!isFolder && !File.Exists(inputPath))
            throw new FileNotFoundException(L.S("源文件不存在", "Source file not found"), inputPath);

        return await Task.Run(() =>
        {
            string payloadPath = inputPath;
            string? tempZip = null;
            string originalName = Path.GetFileName(inputPath.TrimEnd('\\', '/'));

            try
            {
                if (isFolder)
                {
                    progress?.Report(L.S("正在打包文件夹...", "Packing folder..."));
                    tempZip = Path.Combine(Path.GetTempPath(), $"spvault_{Guid.NewGuid():N}.zip");
                    ZipFile.CreateFromDirectory(inputPath, tempZip, CompressionLevel.Optimal, includeBaseDirectory: true, Encoding.UTF8);
                    payloadPath = tempZip;
                }

                long origSize = new FileInfo(payloadPath).Length;
                progress?.Report(L.S("正在派生加密密钥...", "Deriving encryption key..."));
                var salt = RandomNumberGenerator.GetBytes(32);
                var baseNonce = RandomNumberGenerator.GetBytes(8);
                var key = DeriveMasterKey(passphrase, keyfilePaths, salt, DefaultRounds);

                ushort flags = 0;
                if (!string.IsNullOrEmpty(passphrase)) flags |= FlagPassphrase;
                if (keyfilePaths.Count > 0) flags |= FlagKeyfiles;
                if (isFolder) flags |= FlagFolderBundle;

                var hdr = new byte[HeaderSize];
                Magic.CopyTo(hdr, 0);
                BinaryPrimitives.WriteUInt16LittleEndian(hdr.AsSpan(8, 2), 1);
                BinaryPrimitives.WriteUInt16LittleEndian(hdr.AsSpan(10, 2), flags);
                BinaryPrimitives.WriteInt32LittleEndian(hdr.AsSpan(12, 4), keyfilePaths.Count);
                BinaryPrimitives.WriteInt32LittleEndian(hdr.AsSpan(16, 4), DefaultRounds);
                salt.CopyTo(hdr, 20);       // bytes 20..51
                baseNonce.CopyTo(hdr, 52);  // bytes 52..59

                var metaJson = JsonSerializer.SerializeToUtf8Bytes(new VaultMetadata(originalName, origSize, isFolder, DateTimeOffset.UtcNow.ToUnixTimeSeconds()));

                if (File.Exists(outputVaultPath)) File.Delete(outputVaultPath);
                using var outFs = File.Create(outputVaultPath);
                outFs.Write(hdr, 0, HeaderSize);

                using var aes = new AesGcm(key, 16);

                // Chunk 0: encrypted metadata
                var metaCipher = new byte[metaJson.Length];
                var metaTag = new byte[16];
                aes.Encrypt(BuildChunkNonce(baseNonce, 0), metaJson, metaCipher, metaTag, hdr);
                var metaLenBuf = new byte[4];
                BinaryPrimitives.WriteInt32LittleEndian(metaLenBuf, metaCipher.Length);
                outFs.Write(metaLenBuf);
                outFs.Write(metaCipher);
                outFs.Write(metaTag);

                // Streaming 1 MB payload chunks
                using var inFs = File.OpenRead(payloadPath);
                var plainBuf = new byte[ChunkSize];
                var cipherBuf = new byte[ChunkSize];
                var tag = new byte[16];
                uint chunkIdx = 1;
                long processed = 0;

                while (true)
                {
                    int read = inFs.Read(plainBuf, 0, ChunkSize);
                    if (read == 0) break;

                    var pSpan = plainBuf.AsSpan(0, read);
                    var cSpan = cipherBuf.AsSpan(0, read);
                    aes.Encrypt(BuildChunkNonce(baseNonce, chunkIdx), pSpan, cSpan, tag);

                    var lenBuf = new byte[4];
                    BinaryPrimitives.WriteInt32LittleEndian(lenBuf, read);
                    outFs.Write(lenBuf);
                    outFs.Write(cipherBuf, 0, read);
                    outFs.Write(tag, 0, 16);

                    processed += read;
                    chunkIdx++;
                    int pct = origSize > 0 ? (int)(processed * 100 / origSize) : 100;
                    progress?.Report(L.S($"正在加密 ({pct}%)...", $"Encrypting ({pct}%)..."));
                }

                CryptographicOperations.ZeroMemory(key);
                return outputVaultPath;
            }
            finally
            {
                if (tempZip is not null && File.Exists(tempZip))
                {
                    try { File.Delete(tempZip); } catch { }
                }
            }
        });
    }

    public static async Task<string> DecryptAsync(
        string vaultPath,
        string outputDir,
        string passphrase,
        IReadOnlyList<string> keyfilePaths,
        IProgress<string>? progress = null)
    {
        if (string.IsNullOrEmpty(passphrase) && keyfilePaths.Count == 0)
            throw new InvalidOperationException(L.S("请输入密码或选择密钥文件。", "Please enter a passphrase or select a keyfile."));

        Directory.CreateDirectory(outputDir);

        return await Task.Run(() =>
        {
            using var inFs = File.OpenRead(vaultPath);
            var hdr = new byte[HeaderSize];
            if (inFs.Read(hdr, 0, HeaderSize) < HeaderSize || !hdr.AsSpan(0, 8).SequenceEqual(Magic))
                throw new InvalidDataException(L.S("不是有效的 .spvault 加密容器。", "Not a valid .spvault container."));

            int rounds = BinaryPrimitives.ReadInt32LittleEndian(hdr.AsSpan(16, 4));
            var salt = hdr.AsSpan(20, 32).ToArray();
            var baseNonce = hdr.AsSpan(52, 8).ToArray();

            progress?.Report(L.S("正在验证密钥...", "Verifying key..."));
            var key = DeriveMasterKey(passphrase, keyfilePaths, salt, rounds);
            using var aes = new AesGcm(key, 16);

            // Decrypt metadata chunk 0
            var lenBuf = new byte[4];
            if (inFs.Read(lenBuf, 0, 4) < 4) throw new InvalidDataException(L.S("容器元数据损坏。", "Vault metadata is corrupted."));
            int metaLen = BinaryPrimitives.ReadInt32LittleEndian(lenBuf);
            if (metaLen <= 0 || metaLen > 1024 * 1024) throw new InvalidDataException(L.S("容器元数据长度异常。", "Invalid vault metadata length."));

            var metaCipher = ReadExact(inFs, metaLen);
            var metaTag = ReadExact(inFs, 16);
            var metaPlain = new byte[metaLen];
            try
            {
                aes.Decrypt(BuildChunkNonce(baseNonce, 0), metaCipher, metaTag, metaPlain, hdr);
            }
            catch (CryptographicException)
            {
                throw new CryptographicException(L.S("解密失败：密码错误、密钥文件不匹配或文件已被篡改。", "Decryption failed: wrong passphrase, mismatched keyfile, or tampered vault."));
            }

            var meta = JsonSerializer.Deserialize<VaultMetadata>(metaPlain)
                ?? throw new InvalidDataException(L.S("无法解析容器元数据。", "Could not parse vault metadata."));

            string safeName = Path.GetFileName(meta.OriginalName);
            if (string.IsNullOrWhiteSpace(safeName)) safeName = "decrypted.bin";

            string writeTarget = meta.IsFolderBundle
                ? Path.Combine(Path.GetTempPath(), $"spvault_dec_{Guid.NewGuid():N}.zip")
                : Path.Combine(outputDir, safeName);

            try
            {
                using (var outFs = File.Create(writeTarget))
                {
                    uint chunkIdx = 1;
                    long totalBytes = inFs.Length;
                    while (inFs.Position < totalBytes)
                    {
                        if (inFs.Read(lenBuf, 0, 4) < 4) break;
                        int cLen = BinaryPrimitives.ReadInt32LittleEndian(lenBuf);
                        if (cLen < 0 || cLen > ChunkSize * 2) throw new InvalidDataException(L.S("密文分块损坏。", "Encrypted chunk is corrupted."));

                        var cData = ReadExact(inFs, cLen);
                        var tag = ReadExact(inFs, 16);
                        var pData = new byte[cLen];
                        aes.Decrypt(BuildChunkNonce(baseNonce, chunkIdx), cData, tag, pData);
                        outFs.Write(pData, 0, cLen);
                        chunkIdx++;
                        int pct = totalBytes > 0 ? (int)(inFs.Position * 100 / totalBytes) : 100;
                        progress?.Report(L.S($"正在解密 ({pct}%)...", $"Decrypting ({pct}%)..."));
                    }
                }

                CryptographicOperations.ZeroMemory(key);

                if (meta.IsFolderBundle)
                {
                    progress?.Report(L.S("正在还原文件夹...", "Restoring folder..."));
                    var targetDir = Path.Combine(outputDir, safeName);
                    ZipFile.ExtractToDirectory(writeTarget, outputDir, Encoding.UTF8, overwriteFiles: true);
                    return Directory.Exists(targetDir) ? targetDir : outputDir;
                }

                return writeTarget;
            }
            finally
            {
                if (meta.IsFolderBundle && File.Exists(writeTarget))
                {
                    try { File.Delete(writeTarget); } catch { }
                }
            }
        });
    }

    private static byte[] DeriveMasterKey(string passphrase, IReadOnlyList<string> keyfiles, byte[] salt, int rounds)
    {
        using var material = new MemoryStream();
        if (!string.IsNullOrEmpty(passphrase))
        {
            var pwBytes = Encoding.UTF8.GetBytes(passphrase);
            material.Write(pwBytes);
        }
        foreach (var kf in keyfiles)
        {
            if (File.Exists(kf))
            {
                using var fs = File.OpenRead(kf);
                var hash = SHA512.HashData(fs);
                material.Write(hash);
            }
        }
        return Rfc2898DeriveBytes.Pbkdf2(material.ToArray(), salt, Math.Clamp(rounds, 10_000, 1_000_000), HashAlgorithmName.SHA512, 32);
    }

    private static byte[] BuildChunkNonce(byte[] baseNonce8, uint chunkIndex)
    {
        var nonce = new byte[12];
        baseNonce8.CopyTo(nonce, 0);
        BinaryPrimitives.WriteUInt32LittleEndian(nonce.AsSpan(8, 4), chunkIndex);
        return nonce;
    }

    private static byte[] ReadExact(Stream s, int count)
    {
        var buf = new byte[count];
        int off = 0;
        while (off < count)
        {
            int r = s.Read(buf, off, count - off);
            if (r == 0) throw new EndOfStreamException(L.S("文件意外截断。", "Unexpected end of file."));
            off += r;
        }
        return buf;
    }
}
