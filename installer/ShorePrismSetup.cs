using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("ShorePrism Setup")]
[assembly: AssemblyDescription("ShorePrism for Windows Installer")]
[assembly: AssemblyProduct("ShorePrism")]
[assembly: AssemblyCompany("Markshore")]
[assembly: AssemblyVersion("2.5.0.0")]
[assembly: AssemblyFileVersion("2.5.0.0")]

namespace ShorePrismInstaller
{
    internal sealed class FileEntryMeta
    {
        public string RelativePath;
        public long Length;
    }

    internal static class NativeInterop
    {
        public const uint COMPRESS_ALGORITHM_LZMS = 5;

        [DllImport("user32.dll")]
        public static extern bool SetProcessDPIAware();

        [DllImport("kernel32.dll")]
        public static extern IntPtr GetCurrentProcess();

        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern bool IsWow64Process2(IntPtr hProcess, out ushort processMachine, out ushort nativeMachine);

        [DllImport("shell32.dll")]
        public static extern void SHChangeNotify(int wEventId, uint uFlags, IntPtr dwItem1, IntPtr dwItem2);

        [DllImport("Cabinet.dll", SetLastError = true)]
        public static extern bool CreateDecompressor(uint algorithm, IntPtr allocRoutines, out IntPtr handle);

        [DllImport("Cabinet.dll", SetLastError = true)]
        public static extern bool Decompress(
            IntPtr handle,
            byte[] compressedData,
            UIntPtr compressedDataSize,
            byte[] uncompressedBuffer,
            UIntPtr uncompressedBufferSize,
            out UIntPtr uncompressedDataSize);

        [DllImport("Cabinet.dll", SetLastError = true)]
        public static extern bool CloseDecompressor(IntPtr handle);

        public static ushort GetNativeOsMachine()
        {
            try
            {
                ushort procMach;
                ushort nativeMach;
                if (IsWow64Process2(GetCurrentProcess(), out procMach, out nativeMach) && nativeMach != 0)
                {
                    return nativeMach;
                }
            }
            catch { }
            return IntPtr.Size == 8 ? (ushort)0x8664 : (ushort)0x014c;
        }
    }

    internal static class PayloadInstaller
    {
        private const string TrailerMagic = "SPSFX241";
        private const string HeaderMagic = "SPPKG241";

        public static string GetDefaultInstallDir(out bool isUpgrade)
        {
            isUpgrade = false;
            try
            {
                using (RegistryKey k = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\ShorePrism"))
                {
                    if (k != null)
                    {
                        string loc = k.GetValue("InstallLocation") as string;
                        if (!string.IsNullOrEmpty(loc))
                        {
                            isUpgrade = File.Exists(Path.Combine(loc, "ShorePrism.exe"));
                            return loc;
                        }
                    }
                }
            }
            catch { }

            string defDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                @"Programs\ShorePrism");
            isUpgrade = File.Exists(Path.Combine(defDir, "ShorePrism.exe"));
            return defDir;
        }

        public static void Install(
            string exePath,
            string installDir,
            bool createDesktopShortcut,
            bool createStartMenuAndAppEntry,
            bool registerContextMenu,
            int waitPid,
            Action<int, string> onProgress)
        {
            if (onProgress != null) onProgress(2, "正在校验安装包完整性...");

            using (FileStream fs = new FileStream(exePath, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                if (fs.Length < 64)
                    throw new InvalidDataException("安装包不完整或已损坏。");

                fs.Seek(-24, SeekOrigin.End);
                BinaryReader tr = new BinaryReader(fs, Encoding.UTF8);
                long payloadOffset = tr.ReadInt64();
                long payloadLength = tr.ReadInt64();
                string magic = Encoding.ASCII.GetString(tr.ReadBytes(8));
                if (magic != TrailerMagic || payloadOffset <= 0 || payloadLength <= 40 || payloadOffset + payloadLength + 24 > fs.Length)
                    throw new InvalidDataException("安装包格式校验失败，请重新下载完整安装程序。");

                fs.Seek(payloadOffset, SeekOrigin.Begin);
                BinaryReader br = new BinaryReader(fs, Encoding.UTF8);
                string hMagic = Encoding.ASCII.GetString(br.ReadBytes(8));
                if (hMagic != HeaderMagic)
                    throw new InvalidDataException("安装包头部签名无效。");

                byte[] expectedHash = br.ReadBytes(32);
                int fileCount = br.ReadInt32();
                if (fileCount <= 0 || fileCount > 10000)
                    throw new InvalidDataException("安装包文件清单异常。");

                List<FileEntryMeta> files = new List<FileEntryMeta>(fileCount);
                long totalUncompressedBytes = 0;
                for (int i = 0; i < fileCount; i++)
                {
                    FileEntryMeta m = new FileEntryMeta();
                    m.RelativePath = br.ReadString();
                    m.Length = br.ReadInt64();
                    files.Add(m);
                    totalUncompressedBytes += m.Length;
                }

                int chunkCount = br.ReadInt32();
                long chunksStartPos = fs.Position;
                long chunksByteLen = (payloadOffset + payloadLength) - chunksStartPos;
                if (chunkCount <= 0 || chunksByteLen <= 0)
                    throw new InvalidDataException("安装包压缩数据块异常。");

                // Verify SHA-256 over all compressed chunk bytes BEFORE touching existing installation
                using (SHA256 sha = SHA256.Create())
                {
                    byte[] buf = new byte[131072];
                    long rem = chunksByteLen;
                    while (rem > 0)
                    {
                        int toRead = (int)Math.Min(buf.Length, rem);
                        int r = fs.Read(buf, 0, toRead);
                        if (r <= 0) throw new EndOfStreamException("安装包数据不完整。");
                        sha.TransformBlock(buf, 0, r, null, 0);
                        rem -= r;
                    }
                    sha.TransformFinalBlock(new byte[0], 0, 0);
                    byte[] actualHash = sha.Hash;
                    for (int i = 0; i < 32; i++)
                    {
                        if (actualHash[i] != expectedHash[i])
                            throw new InvalidDataException("安装包 SHA-256 完整性校验失败，文件在传输中可能已损坏。");
                    }
                }

                // Wait for existing ShorePrism processes to close, then wipe stale old files so upgrades stay lean
                if (onProgress != null) onProgress(10, "正在清理旧版本并准备安装目录...");
                StopRunningInstances(waitPid);

                if (Directory.Exists(installDir))
                {
                    try
                    {
                        foreach (string oldFile in Directory.GetFiles(installDir))
                        {
                            try { File.Delete(oldFile); } catch { }
                        }
                        foreach (string oldDir in Directory.GetDirectories(installDir))
                        {
                            try { Directory.Delete(oldDir, true); } catch { }
                        }
                    }
                    catch { }
                }
                Directory.CreateDirectory(installDir);

                // Stream-decompress chunks and write files sequentially
                fs.Seek(chunksStartPos, SeekOrigin.Begin);

                int currentFileIdx = 0;
                long currentFileRemaining = files[0].Length;
                FileStream outStream = OpenTargetFile(installDir, files[0].RelativePath);
                long writtenTotal = 0;

                try
                {
                    for (int c = 0; c < chunkCount; c++)
                    {
                        int rawLen = br.ReadInt32();
                        int compLen = br.ReadInt32();
                        byte[] compBuf = br.ReadBytes(compLen);
                        if (compBuf.Length != compLen)
                            throw new EndOfStreamException("读取压缩数据块失败。");

                        byte[] rawBuf = new byte[rawLen];
                        IntPtr dec;
                        if (!NativeInterop.CreateDecompressor(NativeInterop.COMPRESS_ALGORITHM_LZMS, IntPtr.Zero, out dec))
                            throw new InvalidOperationException("初始化系统 LZMS 解压引擎失败 (错误码 " + Marshal.GetLastWin32Error() + ")。");

                        try
                        {
                            UIntPtr actualRaw;
                            if (!NativeInterop.Decompress(dec, compBuf, (UIntPtr)compLen, rawBuf, (UIntPtr)rawLen, out actualRaw) ||
                                (int)(ulong)actualRaw != rawLen)
                            {
                                throw new InvalidDataException("解压程序组件失败 (错误码 " + Marshal.GetLastWin32Error() + ")。");
                            }
                        }
                        finally
                        {
                            NativeInterop.CloseDecompressor(dec);
                        }

                        int offset = 0;
                        while (offset < rawLen && currentFileIdx < files.Count)
                        {
                            while (currentFileRemaining == 0)
                            {
                                outStream.Dispose();
                                outStream = null;
                                currentFileIdx++;
                                if (currentFileIdx >= files.Count) break;
                                currentFileRemaining = files[currentFileIdx].Length;
                                outStream = OpenTargetFile(installDir, files[currentFileIdx].RelativePath);
                            }
                            if (currentFileIdx >= files.Count) break;

                            int toWrite = (int)Math.Min(rawLen - offset, currentFileRemaining);
                            if (toWrite > 0)
                            {
                                outStream.Write(rawBuf, offset, toWrite);
                                offset += toWrite;
                                currentFileRemaining -= toWrite;
                                writtenTotal += toWrite;
                            }
                        }

                        if (onProgress != null && totalUncompressedBytes > 0)
                        {
                            int pct = 12 + (int)((writtenTotal * 78L) / totalUncompressedBytes);
                            onProgress(Math.Min(90, pct), string.Format("正在安装程序组件... ({0}%)", Math.Min(99, (int)(writtenTotal * 100L / totalUncompressedBytes))));
                        }
                    }

                    // Close any trailing 0-byte files
                    while (currentFileIdx < files.Count)
                    {
                        if (outStream != null) { outStream.Dispose(); outStream = null; }
                        currentFileIdx++;
                        if (currentFileIdx < files.Count)
                        {
                            using (FileStream zeroFs = OpenTargetFile(installDir, files[currentFileIdx].RelativePath)) { }
                        }
                    }
                }
                finally
                {
                    if (outStream != null) outStream.Dispose();
                }

                // Register shortcuts, Installed Apps entry, App Paths & Context Menu
                if (onProgress != null) onProgress(94, "正在配置系统快捷方式与组件注册...");
                string targetExe = Path.Combine(installDir, "ShorePrism.exe");
                string icoPath = Path.Combine(installDir, @"Assets\ShorePrism.ico");
                if (!File.Exists(icoPath)) icoPath = targetExe;
                string uninstallExe = Path.Combine(installDir, "Uninstall.exe");

                if (createStartMenuAndAppEntry)
                {
                    string startMenuLnk = Path.Combine(
                        Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
                        @"Microsoft\Windows\Start Menu\Programs\ShorePrism.lnk");
                    CreateShortcut(startMenuLnk, targetExe, installDir, icoPath, "ShorePrism 本地全格式文件查看与离线工具箱");

                    using (RegistryKey uk = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\ShorePrism"))
                    {
                        if (uk != null)
                        {
                            uk.SetValue("DisplayName", "ShorePrism", RegistryValueKind.String);
                            uk.SetValue("DisplayVersion", "2.5.0", RegistryValueKind.String);
                            uk.SetValue("Publisher", "Markshore", RegistryValueKind.String);
                            uk.SetValue("DisplayIcon", icoPath, RegistryValueKind.String);
                            uk.SetValue("InstallLocation", installDir, RegistryValueKind.String);
                            uk.SetValue("UninstallString", "\"" + uninstallExe + "\"", RegistryValueKind.String);
                            uk.SetValue("QuietUninstallString", "\"" + uninstallExe + "\" /SILENT", RegistryValueKind.String);
                            uk.SetValue("EstimatedSize", (int)(totalUncompressedBytes / 1024L), RegistryValueKind.DWord);
                            uk.SetValue("NoModify", 1, RegistryValueKind.DWord);
                            uk.SetValue("NoRepair", 1, RegistryValueKind.DWord);
                        }
                    }

                    using (RegistryKey ak = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\App Paths\ShorePrism.exe"))
                    {
                        if (ak != null)
                        {
                            ak.SetValue("", targetExe, RegistryValueKind.String);
                            ak.SetValue("Path", installDir, RegistryValueKind.String);
                        }
                    }
                }

                if (createDesktopShortcut)
                {
                    string deskLnk = Path.Combine(
                        Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
                        "ShorePrism.lnk");
                    CreateShortcut(deskLnk, targetExe, installDir, icoPath, "ShorePrism 本地全格式文件查看与离线工具箱");
                }

                if (registerContextMenu)
                {
                    string[] verbs = new string[]
                    {
                        @"Software\Classes\*\shell\ShorePrism",
                        @"Software\Classes\Directory\shell\ShorePrism"
                    };
                    foreach (string vk in verbs)
                    {
                        using (RegistryKey rk = Registry.CurrentUser.CreateSubKey(vk))
                        {
                            if (rk != null)
                            {
                                rk.SetValue("", "用 ShorePrism 打开", RegistryValueKind.String);
                                rk.SetValue("Icon", icoPath, RegistryValueKind.String);
                            }
                        }
                        using (RegistryKey ck = Registry.CurrentUser.CreateSubKey(vk + @"\command"))
                        {
                            if (ck != null)
                            {
                                ck.SetValue("", "\"" + targetExe + "\" \"%1\"", RegistryValueKind.String);
                            }
                        }
                    }

                    using (RegistryKey bg = Registry.CurrentUser.CreateSubKey(@"Software\Classes\Directory\Background\shell\ShorePrism"))
                    {
                        if (bg != null) { bg.SetValue("", "用 ShorePrism 打开此文件夹", RegistryValueKind.String); bg.SetValue("Icon", icoPath, RegistryValueKind.String); }
                    }
                    using (RegistryKey bgc = Registry.CurrentUser.CreateSubKey(@"Software\Classes\Directory\Background\shell\ShorePrism\command"))
                    {
                        if (bgc != null) bgc.SetValue("", "\"" + targetExe + "\" \"%V\"", RegistryValueKind.String);
                    }

                    // Register Applications\ShorePrism.exe & OpenWithProgids so ShorePrism appears directly in Win11 top-level "打开方式"
                    using (RegistryKey appK = Registry.CurrentUser.CreateSubKey(@"Software\Classes\Applications\ShorePrism.exe"))
                    {
                        if (appK != null) appK.SetValue("FriendlyAppName", "ShorePrism", RegistryValueKind.String);
                    }
                    using (RegistryKey appIco = Registry.CurrentUser.CreateSubKey(@"Software\Classes\Applications\ShorePrism.exe\DefaultIcon"))
                    {
                        if (appIco != null) appIco.SetValue("", icoPath, RegistryValueKind.String);
                    }
                    using (RegistryKey appCmd = Registry.CurrentUser.CreateSubKey(@"Software\Classes\Applications\ShorePrism.exe\shell\open\command"))
                    {
                        if (appCmd != null) appCmd.SetValue("", "\"" + targetExe + "\" \"%1\"", RegistryValueKind.String);
                    }
                    using (RegistryKey pid = Registry.CurrentUser.CreateSubKey(@"Software\Classes\ShorePrism.File"))
                    {
                        if (pid != null) pid.SetValue("", "ShorePrism 文档", RegistryValueKind.String);
                    }
                    using (RegistryKey pidIco = Registry.CurrentUser.CreateSubKey(@"Software\Classes\ShorePrism.File\DefaultIcon"))
                    {
                        if (pidIco != null) pidIco.SetValue("", icoPath, RegistryValueKind.String);
                    }
                    using (RegistryKey pidCmd = Registry.CurrentUser.CreateSubKey(@"Software\Classes\ShorePrism.File\shell\open\command"))
                    {
                        if (pidCmd != null) pidCmd.SetValue("", "\"" + targetExe + "\" \"%1\"", RegistryValueKind.String);
                    }
                    string[] exts = new string[] {
                        ".pdf",".md",".markdown",".txt",".log",".json",".jsonl",".csv",".tsv",".xml",".yaml",".yml",".toml",".ini",
                        ".docx",".xlsx",".pptx",".odt",".ods",".odp",".rtf",".epub",".eml",".ipynb",".svg",
                        ".png",".jpg",".jpeg",".webp",".gif",".bmp",".tif",".tiff",".ico",".zip",".tar",".gz",".7z",".rar",
                        ".sqlite",".sqlite3",".db",".ttf",".otf",".diff",".patch",".srt",".vtt",".lrc",".pem",".crt",".cer",".jwt",".spvault"
                    };
                    using (RegistryKey stK = Registry.CurrentUser.CreateSubKey(@"Software\Classes\Applications\ShorePrism.exe\SupportedTypes"))
                    {
                        foreach (string ex in exts)
                        {
                            if (stK != null) stK.SetValue(ex, "", RegistryValueKind.String);
                            using (RegistryKey owp = Registry.CurrentUser.CreateSubKey(@"Software\Classes\" + ex + @"\OpenWithProgids"))
                            {
                                if (owp != null) owp.SetValue("ShorePrism.File", "", RegistryValueKind.String);
                            }
                        }
                    }
                    try { NativeInterop.SHChangeNotify(0x08000000, 0, IntPtr.Zero, IntPtr.Zero); } catch { }
                }

                if (onProgress != null) onProgress(100, "ShorePrism 安装完成！");
            }
        }

        private static FileStream OpenTargetFile(string rootDir, string relPath)
        {
            string full = Path.Combine(rootDir, relPath.Replace('/', '\\'));
            string dir = Path.GetDirectoryName(full);
            if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir))
            {
                Directory.CreateDirectory(dir);
            }
            if (File.Exists(full))
            {
                try { File.SetAttributes(full, FileAttributes.Normal); } catch { }
            }
            return new FileStream(full, FileMode.Create, FileAccess.Write, FileShare.None);
        }

        private static void StopRunningInstances(int waitPid)
        {
            if (waitPid > 0)
            {
                try
                {
                    Process wp = Process.GetProcessById(waitPid);
                    wp.WaitForExit(15000);
                }
                catch { }
            }

            for (int attempt = 0; attempt < 3; attempt++)
            {
                Process[] procs = Process.GetProcessesByName("ShorePrism");
                if (procs.Length == 0) break;
                foreach (Process p in procs)
                {
                    try
                    {
                        if (!p.HasExited)
                        {
                            p.CloseMainWindow();
                            if (!p.WaitForExit(1500)) p.Kill();
                            p.WaitForExit(2000);
                        }
                    }
                    catch { }
                }
                Thread.Sleep(350);
            }
        }

        private static void CreateShortcut(string lnkPath, string targetPath, string workDir, string iconPath, string desc)
        {
            try
            {
                string dir = Path.GetDirectoryName(lnkPath);
                if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir)) Directory.CreateDirectory(dir);

                Type shellType = Type.GetTypeFromProgID("WScript.Shell");
                if (shellType == null) return;
                object shell = Activator.CreateInstance(shellType);
                object sc = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { lnkPath });
                Type scType = sc.GetType();
                scType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, sc, new object[] { targetPath });
                scType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, sc, new object[] { workDir });
                scType.InvokeMember("IconLocation", BindingFlags.SetProperty, null, sc, new object[] { iconPath });
                scType.InvokeMember("Description", BindingFlags.SetProperty, null, sc, new object[] { desc });
                scType.InvokeMember("Save", BindingFlags.InvokeMethod, null, sc, null);
            }
            catch { }
        }
    }

    internal sealed class SetupForm : Form
    {
        private readonly TextBox _dirBox;
        private readonly Button _browseBtn;
        private readonly CheckBox _chkDesktop;
        private readonly CheckBox _chkStartMenu;
        private readonly CheckBox _chkContextMenu;
        private readonly CheckBox _chkLaunch;
        private readonly ProgressBar _progressBar;
        private readonly Label _statusLabel;
        private readonly Button _installBtn;
        private readonly Button _cancelBtn;
        private bool _installing;

        public SetupForm()
        {
            bool isUpgrade;
            string defaultDir = PayloadInstaller.GetDefaultInstallDir(out isUpgrade);

            Text = "ShorePrism 安装向导";
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            MinimizeBox = true;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(243, 243, 243);
            Font = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Regular);
            ClientSize = new Size(520, 415);

            try
            {
                Icon selfIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                if (selfIcon != null) Icon = selfIcon;
            }
            catch { }

            // Header Panel
            Panel header = new Panel();
            header.BackColor = Color.White;
            header.Bounds = new Rectangle(0, 0, 520, 86);
            PictureBox logoBox = new PictureBox();
            logoBox.Bounds = new Rectangle(24, 19, 48, 48);
            logoBox.SizeMode = PictureBoxSizeMode.Zoom;
            if (Icon != null) logoBox.Image = Icon.ToBitmap();
            header.Controls.Add(logoBox);

            Label titleLbl = new Label();
            titleLbl.Text = isUpgrade ? "升级 ShorePrism" : "安装 ShorePrism";
            titleLbl.Font = new Font("Microsoft YaHei UI", 14f, FontStyle.Bold);
            titleLbl.ForeColor = Color.FromArgb(26, 26, 26);
            titleLbl.AutoSize = true;
            titleLbl.Location = new Point(86, 18);
            header.Controls.Add(titleLbl);

            string archLabel =
#if TARGET_ARM64
                "ARM64";
#elif TARGET_X86
                "x86 32位";
#else
                "x64";
#endif
            Label subLbl = new Label();
            subLbl.Text = string.Format("版本 2.5.0 ({0}) · 本地全格式文件查看与离线工具箱", archLabel);
            subLbl.Font = new Font("Microsoft YaHei UI", 9f, FontStyle.Regular);
            subLbl.ForeColor = Color.FromArgb(96, 96, 96);
            subLbl.AutoSize = true;
            subLbl.Location = new Point(88, 50);
            header.Controls.Add(subLbl);

            Panel divider = new Panel();
            divider.BackColor = Color.FromArgb(229, 229, 229);
            divider.Bounds = new Rectangle(0, 85, 520, 1);
            header.Controls.Add(divider);
            Controls.Add(header);

            // Install Directory Card
            Panel dirCard = CreateCard(20, 102, 480, 78);
            Label dirTitle = new Label();
            dirTitle.Text = isUpgrade ? "安装位置（已检测到现有版本，将直接覆盖升级）" : "安装位置";
            dirTitle.ForeColor = Color.FromArgb(50, 50, 50);
            dirTitle.Font = new Font("Microsoft YaHei UI", 9f, FontStyle.Bold);
            dirTitle.AutoSize = true;
            dirTitle.Location = new Point(14, 10);
            dirCard.Controls.Add(dirTitle);

            _dirBox = new TextBox();
            _dirBox.Text = defaultDir;
            _dirBox.Bounds = new Rectangle(14, 38, 368, 26);
            dirCard.Controls.Add(_dirBox);

            _browseBtn = new Button();
            _browseBtn.Text = "浏览…";
            _browseBtn.FlatStyle = FlatStyle.System;
            _browseBtn.Bounds = new Rectangle(390, 36, 76, 28);
            _browseBtn.Click += OnBrowseClick;
            dirCard.Controls.Add(_browseBtn);
            Controls.Add(dirCard);

            // Options Card
            Panel optCard = CreateCard(20, 192, 480, 128);
            _chkDesktop = CreateCheck("创建桌面快捷方式", 14, 12, true);
            _chkStartMenu = CreateCheck("添加到「开始」菜单与 Windows 已安装的应用", 14, 40, true);
            _chkContextMenu = CreateCheck("添加文件与文件夹右键菜单「用 ShorePrism 打开」", 14, 68, true);
            _chkLaunch = CreateCheck("安装完成后立即启动 ShorePrism", 14, 96, true);
            optCard.Controls.Add(_chkDesktop);
            optCard.Controls.Add(_chkStartMenu);
            optCard.Controls.Add(_chkContextMenu);
            optCard.Controls.Add(_chkLaunch);
            Controls.Add(optCard);

            // Progress Section
            _statusLabel = new Label();
            _statusLabel.Text = "准备就绪，点击「" + (isUpgrade ? "立即升级" : "立即安装") + "」开始。";
            _statusLabel.ForeColor = Color.FromArgb(90, 90, 90);
            _statusLabel.Font = new Font("Microsoft YaHei UI", 8.8f, FontStyle.Regular);
            _statusLabel.Bounds = new Rectangle(22, 330, 476, 20);
            Controls.Add(_statusLabel);

            _progressBar = new ProgressBar();
            _progressBar.Bounds = new Rectangle(22, 352, 476, 8);
            _progressBar.Minimum = 0;
            _progressBar.Maximum = 100;
            _progressBar.Value = 0;
            Controls.Add(_progressBar);

            // Action Buttons
            _installBtn = new Button();
            _installBtn.Text = isUpgrade ? "立即升级" : "立即安装";
            _installBtn.FlatStyle = FlatStyle.Flat;
            _installBtn.FlatAppearance.BorderSize = 0;
            _installBtn.BackColor = Color.FromArgb(0, 103, 192);
            _installBtn.ForeColor = Color.White;
            _installBtn.Font = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Bold);
            _installBtn.Bounds = new Rectangle(286, 372, 112, 32);
            _installBtn.Cursor = Cursors.Hand;
            _installBtn.Click += OnInstallClick;
            Controls.Add(_installBtn);

            _cancelBtn = new Button();
            _cancelBtn.Text = "取消";
            _cancelBtn.FlatStyle = FlatStyle.System;
            _cancelBtn.Bounds = new Rectangle(406, 372, 94, 32);
            _cancelBtn.Click += delegate { if (!_installing) Close(); };
            Controls.Add(_cancelBtn);

            AcceptButton = _installBtn;
        }

        private static Panel CreateCard(int x, int y, int w, int h)
        {
            Panel p = new Panel();
            p.Bounds = new Rectangle(x, y, w, h);
            p.BackColor = Color.White;
            p.BorderStyle = BorderStyle.FixedSingle;
            return p;
        }

        private static CheckBox CreateCheck(string text, int x, int y, bool isChecked)
        {
            CheckBox cb = new CheckBox();
            cb.Text = text;
            cb.Checked = isChecked;
            cb.AutoSize = true;
            cb.Location = new Point(x, y);
            cb.ForeColor = Color.FromArgb(32, 32, 32);
            return cb;
        }

        private void OnBrowseClick(object sender, EventArgs e)
        {
            using (FolderBrowserDialog fbd = new FolderBrowserDialog())
            {
                fbd.Description = "选择 ShorePrism 安装目录";
                fbd.SelectedPath = _dirBox.Text;
                if (fbd.ShowDialog(this) == DialogResult.OK && !string.IsNullOrEmpty(fbd.SelectedPath))
                {
                    string picked = fbd.SelectedPath;
                    if (!picked.EndsWith("ShorePrism", StringComparison.OrdinalIgnoreCase))
                    {
                        picked = Path.Combine(picked, "ShorePrism");
                    }
                    _dirBox.Text = picked;
                }
            }
        }

        private void OnInstallClick(object sender, EventArgs e)
        {
            string targetDir = (_dirBox.Text ?? "").Trim();
            if (string.IsNullOrEmpty(targetDir))
            {
                MessageBox.Show(this, "请选择有效的安装路径。", "ShorePrism 安装向导", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            _installing = true;
            _installBtn.Enabled = false;
            _cancelBtn.Enabled = false;
            _dirBox.Enabled = false;
            _browseBtn.Enabled = false;
            _chkDesktop.Enabled = false;
            _chkStartMenu.Enabled = false;
            _chkContextMenu.Enabled = false;
            _chkLaunch.Enabled = false;

            bool desk = _chkDesktop.Checked;
            bool start = _chkStartMenu.Checked;
            bool ctx = _chkContextMenu.Checked;
            bool launch = _chkLaunch.Checked;
            string selfExe = Application.ExecutablePath;

            Thread worker = new Thread(delegate()
            {
                try
                {
                    PayloadInstaller.Install(selfExe, targetDir, desk, start, ctx, 0, delegate(int pct, string msg)
                    {
                        BeginInvoke((MethodInvoker)delegate
                        {
                            _progressBar.Value = Math.Max(0, Math.Min(100, pct));
                            _statusLabel.Text = msg;
                        });
                    });

                    BeginInvoke((MethodInvoker)delegate
                    {
                        _installing = false;
                        if (launch)
                        {
                            try
                            {
                                string appExe = Path.Combine(targetDir, "ShorePrism.exe");
                                if (File.Exists(appExe))
                                {
                                    Process.Start(new ProcessStartInfo(appExe) { WorkingDirectory = targetDir, UseShellExecute = true });
                                }
                            }
                            catch { }
                            Close();
                        }
                        else
                        {
                            MessageBox.Show(this, "ShorePrism 已成功安装到：\r\n" + targetDir, "安装完成", MessageBoxButtons.OK, MessageBoxIcon.Information);
                            Close();
                        }
                    });
                }
                catch (Exception ex)
                {
                    BeginInvoke((MethodInvoker)delegate
                    {
                        _installing = false;
                        _installBtn.Enabled = true;
                        _cancelBtn.Enabled = true;
                        _dirBox.Enabled = true;
                        _browseBtn.Enabled = true;
                        _chkDesktop.Enabled = true;
                        _chkStartMenu.Enabled = true;
                        _chkContextMenu.Enabled = true;
                        _chkLaunch.Enabled = true;
                        _statusLabel.Text = "安装未完成：" + ex.Message;
                        MessageBox.Show(this, ex.Message, "安装失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    });
                }
            });
            worker.IsBackground = true;
            worker.Start();
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (_installing)
            {
                e.Cancel = true;
                return;
            }
            base.OnFormClosing(e);
        }
    }

    internal static class SetupProgram
    {
        [STAThread]
        private static int Main(string[] args)
        {
            try { NativeInterop.SetProcessDPIAware(); } catch { }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            bool silent = false;
            bool restart = false;
            string customDir = null;
            int waitPid = 0;

            foreach (string a in args)
            {
                if (string.Equals(a, "/SILENT", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(a, "/S", StringComparison.OrdinalIgnoreCase))
                {
                    silent = true;
                }
                else if (string.Equals(a, "/RESTART", StringComparison.OrdinalIgnoreCase))
                {
                    restart = true;
                }
                else if (a.StartsWith("/DIR=", StringComparison.OrdinalIgnoreCase))
                {
                    customDir = a.Substring(5).Trim('"');
                }
                else if (a.StartsWith("/WAITPID=", StringComparison.OrdinalIgnoreCase))
                {
                    int.TryParse(a.Substring(9), out waitPid);
                }
            }

            // Hardware architecture compatibility guard
            ushort osMach = NativeInterop.GetNativeOsMachine();
#if TARGET_ARM64
            if (osMach != 0xAA64)
            {
                if (!silent)
                {
                    MessageBox.Show(
                        "当前安装程序为 ARM64 版本，而您的电脑不是 ARM64 处理器。\r\n请运行对应的 x64 或 x86 (32位) 安装程序。",
                        "处理器架构不匹配",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Warning);
                }
                return 2;
            }
#elif TARGET_X86
            // 32-bit x86 runs natively on 32-bit x86 Windows and via WOW64 on 64-bit Windows
#else
            if (osMach == 0x014c)
            {
                if (!silent)
                {
                    MessageBox.Show(
                        "您的 Windows 系统为 32 位版本，无法运行 64 位程序。\r\n请运行 32 位安装程序 (ShorePrism-Setup-x86.exe)。",
                        "系统位数不匹配",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Warning);
                }
                return 2;
            }
            if (osMach == 0xAA64 && !silent)
            {
                DialogResult dr = MessageBox.Show(
                    "检测到您的电脑为 ARM64 处理器，建议运行原生 ARM64 安装包 (ShorePrism-Setup-arm64.exe) 以获得最佳性能。\r\n\r\n是否仍继续安装当前 x64 版本？",
                    "ShorePrism 安装提示",
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Question);
                if (dr != DialogResult.Yes) return 0;
            }
#endif

            if (silent)
            {
                try
                {
                    bool isUpg;
                    string targetDir = !string.IsNullOrEmpty(customDir)
                        ? customDir
                        : PayloadInstaller.GetDefaultInstallDir(out isUpg);

                    bool hasDeskLnk = File.Exists(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "ShorePrism.lnk"));
                    PayloadInstaller.Install(Application.ExecutablePath, targetDir, hasDeskLnk, true, true, waitPid, null);

                    if (restart)
                    {
                        string appExe = Path.Combine(targetDir, "ShorePrism.exe");
                        if (File.Exists(appExe))
                        {
                            Process.Start(new ProcessStartInfo(appExe) { WorkingDirectory = targetDir, UseShellExecute = true });
                        }
                    }
                    return 0;
                }
                catch
                {
                    return 1;
                }
            }

            Application.Run(new SetupForm());
            return 0;
        }
    }
}
