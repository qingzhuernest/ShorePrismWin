using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("ShorePrism Setup (Windows 7 32-bit)")]
[assembly: AssemblyProduct("ShorePrism")]
[assembly: AssemblyCompany("Markshore")]
[assembly: AssemblyVersion("2.4.2.0")]
[assembly: AssemblyFileVersion("2.4.2.0")]

namespace ShorePrismWin7Installer
{
    internal sealed class EntryMeta
    {
        public string RelativePath;
        public long Length;
    }

    internal static class Win7PayloadInstaller
    {
        private const string TrailerMagic = "SPW7GZ24";
        private const string HeaderMagic = "SPW7PKG1";

        public static string GetDefaultDir(out bool isUpgrade)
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

            string dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Programs\ShorePrism");
            isUpgrade = File.Exists(Path.Combine(dir, "ShorePrism.exe"));
            return dir;
        }

        public static void Install(
            string selfExe,
            string installDir,
            bool deskLnk,
            bool startMenu,
            bool contextMenu,
            Action<int, string> progress)
        {
            if (progress != null) progress(5, "正在校验安装包完整性...");
            using (FileStream fs = new FileStream(selfExe, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                if (fs.Length < 64) throw new InvalidDataException("安装包不完整。");
                fs.Seek(-24, SeekOrigin.End);
                BinaryReader tr = new BinaryReader(fs, Encoding.UTF8);
                long payloadOff = tr.ReadInt64();
                long payloadLen = tr.ReadInt64();
                string tMagic = Encoding.ASCII.GetString(tr.ReadBytes(8));
                if (tMagic != TrailerMagic || payloadOff <= 0 || payloadLen <= 40 || payloadOff + payloadLen + 24 > fs.Length)
                    throw new InvalidDataException("安装包格式校验失败，请重新下载。");

                fs.Seek(payloadOff, SeekOrigin.Begin);
                BinaryReader br = new BinaryReader(fs, Encoding.UTF8);
                string hMagic = Encoding.ASCII.GetString(br.ReadBytes(8));
                if (hMagic != HeaderMagic) throw new InvalidDataException("安装包头部签名无效。");

                byte[] expectedHash = br.ReadBytes(32);
                int fileCount = br.ReadInt32();
                List<EntryMeta> files = new List<EntryMeta>(fileCount);
                long totalUncomp = 0;
                for (int i = 0; i < fileCount; i++)
                {
                    EntryMeta m = new EntryMeta();
                    m.RelativePath = br.ReadString();
                    m.Length = br.ReadInt64();
                    files.Add(m);
                    totalUncomp += m.Length;
                }

                long gzStart = fs.Position;
                long gzLen = (payloadOff + payloadLen) - gzStart;
                byte[] gzBytes = new byte[gzLen];
                int readTotal = 0;
                while (readTotal < gzLen)
                {
                    int r = fs.Read(gzBytes, readTotal, (int)gzLen - readTotal);
                    if (r <= 0) break;
                    readTotal += r;
                }

                using (SHA256 sha = SHA256.Create())
                {
                    byte[] actual = sha.ComputeHash(gzBytes);
                    for (int i = 0; i < 32; i++)
                        if (actual[i] != expectedHash[i]) throw new InvalidDataException("安装包 SHA-256 校验未通过。");
                }

                if (progress != null) progress(20, "正在停止旧实例并写入程序文件...");
                foreach (Process p in Process.GetProcessesByName("ShorePrism"))
                {
                    try { if (!p.HasExited) { p.CloseMainWindow(); if (!p.WaitForExit(1200)) p.Kill(); } } catch { }
                }
                Thread.Sleep(300);

                Directory.CreateDirectory(installDir);

                using (MemoryStream gzMs = new MemoryStream(gzBytes))
                using (GZipStream gz = new GZipStream(gzMs, CompressionMode.Decompress))
                {
                    byte[] buf = new byte[65536];
                    long writtenAll = 0;
                    for (int i = 0; i < files.Count; i++)
                    {
                        EntryMeta f = files[i];
                        string dest = Path.Combine(installDir, f.RelativePath.Replace('/', '\\'));
                        string parent = Path.GetDirectoryName(dest);
                        if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);
                        using (FileStream outFs = new FileStream(dest, FileMode.Create, FileAccess.Write, FileShare.None))
                        {
                            long rem = f.Length;
                            while (rem > 0)
                            {
                                int r = gz.Read(buf, 0, (int)Math.Min(buf.Length, rem));
                                if (r <= 0) throw new EndOfStreamException("解压数据流提前结束。");
                                outFs.Write(buf, 0, r);
                                rem -= r;
                                writtenAll += r;
                            }
                        }
                        if (progress != null && totalUncomp > 0)
                        {
                            int pct = 20 + (int)(writtenAll * 70L / totalUncomp);
                            progress(Math.Min(90, pct), "正在安装：" + Path.GetFileName(f.RelativePath));
                        }
                    }
                }

                if (progress != null) progress(94, "正在创建快捷方式与系统卸载项...");
                string appExe = Path.Combine(installDir, "ShorePrism.exe");
                string icoPath = Path.Combine(installDir, @"Assets\ShorePrism.ico");
                if (!File.Exists(icoPath)) icoPath = appExe;
                string uninstExe = Path.Combine(installDir, "Uninstall.exe");

                if (startMenu)
                {
                    string sm = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), @"Microsoft\Windows\Start Menu\Programs\ShorePrism.lnk");
                    CreateShortcut(sm, appExe, installDir, icoPath, "ShorePrism 本地全格式文件查看与离线工具箱");
                    using (RegistryKey uk = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\ShorePrism"))
                    {
                        if (uk != null)
                        {
                            uk.SetValue("DisplayName", "ShorePrism (32位兼容版)", RegistryValueKind.String);
                            uk.SetValue("DisplayVersion", "2.4.2", RegistryValueKind.String);
                            uk.SetValue("Publisher", "Markshore", RegistryValueKind.String);
                            uk.SetValue("DisplayIcon", icoPath, RegistryValueKind.String);
                            uk.SetValue("InstallLocation", installDir, RegistryValueKind.String);
                            uk.SetValue("UninstallString", "\"" + uninstExe + "\"", RegistryValueKind.String);
                            uk.SetValue("QuietUninstallString", "\"" + uninstExe + "\" /SILENT", RegistryValueKind.String);
                            uk.SetValue("EstimatedSize", (int)(totalUncomp / 1024L), RegistryValueKind.DWord);
                            uk.SetValue("NoModify", 1, RegistryValueKind.DWord);
                            uk.SetValue("NoRepair", 1, RegistryValueKind.DWord);
                        }
                    }
                    using (RegistryKey ak = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\App Paths\ShorePrism.exe"))
                    {
                        if (ak != null)
                        {
                            ak.SetValue("", appExe, RegistryValueKind.String);
                            ak.SetValue("Path", installDir, RegistryValueKind.String);
                        }
                    }
                }

                if (deskLnk)
                {
                    string dk = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "ShorePrism.lnk");
                    CreateShortcut(dk, appExe, installDir, icoPath, "ShorePrism 本地全格式文件查看与离线工具箱");
                }

                if (contextMenu)
                {
                    foreach (string vk in new string[] { @"Software\Classes\*\shell\ShorePrism", @"Software\Classes\Directory\shell\ShorePrism" })
                    {
                        using (RegistryKey rk = Registry.CurrentUser.CreateSubKey(vk))
                        {
                            if (rk != null) { rk.SetValue("", "用 ShorePrism 打开", RegistryValueKind.String); rk.SetValue("Icon", icoPath, RegistryValueKind.String); }
                        }
                        using (RegistryKey ck = Registry.CurrentUser.CreateSubKey(vk + @"\command"))
                        {
                            if (ck != null) ck.SetValue("", "\"" + appExe + "\" \"%1\"", RegistryValueKind.String);
                        }
                    }
                }

                if (progress != null) progress(100, "安装完成！");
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

    internal sealed class Win7SetupForm : Form
    {
        private readonly TextBox _dirBox;
        private readonly CheckBox _chkDesk;
        private readonly CheckBox _chkStart;
        private readonly CheckBox _chkCtx;
        private readonly CheckBox _chkLaunch;
        private readonly ProgressBar _bar;
        private readonly Label _status;
        private readonly Button _btnInstall;
        private readonly Button _btnCancel;
        private bool _busy;

        public Win7SetupForm()
        {
            bool isUpg;
            string defDir = Win7PayloadInstaller.GetDefaultDir(out isUpg);

            Text = "ShorePrism 安装向导（Windows 7 / 32位通用版）";
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(243, 243, 243);
            Font = new Font("Microsoft YaHei UI", 9.5f);
            ClientSize = new Size(520, 410);

            try { Icon ic = Icon.ExtractAssociatedIcon(Application.ExecutablePath); if (ic != null) Icon = ic; } catch { }

            Panel hdr = new Panel();
            hdr.BackColor = Color.White;
            hdr.Bounds = new Rectangle(0, 0, 520, 84);
            PictureBox pb = new PictureBox();
            pb.Bounds = new Rectangle(22, 18, 48, 48);
            pb.SizeMode = PictureBoxSizeMode.Zoom;
            if (Icon != null) pb.Image = Icon.ToBitmap();
            hdr.Controls.Add(pb);

            Label t1 = new Label();
            t1.Text = isUpg ? "升级 ShorePrism" : "安装 ShorePrism";
            t1.Font = new Font("Microsoft YaHei UI", 14f, FontStyle.Bold);
            t1.Location = new Point(84, 16);
            t1.AutoSize = true;
            hdr.Controls.Add(t1);

            Label t2 = new Label();
            t2.Text = "版本 2.4.2 · Windows 7 / 8 / 10 / 11 (32位与64位通用)";
            t2.ForeColor = Color.FromArgb(96, 96, 96);
            t2.Location = new Point(86, 48);
            t2.AutoSize = true;
            hdr.Controls.Add(t2);
            Controls.Add(hdr);

            Panel pDir = new Panel();
            pDir.BackColor = Color.White;
            pDir.BorderStyle = BorderStyle.FixedSingle;
            pDir.Bounds = new Rectangle(20, 98, 480, 76);
            Label lDir = new Label();
            lDir.Text = "安装位置";
            lDir.Font = new Font("Microsoft YaHei UI", 9f, FontStyle.Bold);
            lDir.Location = new Point(14, 10);
            lDir.AutoSize = true;
            _dirBox = new TextBox();
            _dirBox.Text = defDir;
            _dirBox.Bounds = new Rectangle(14, 36, 368, 26);
            Button btnBr = new Button();
            btnBr.Text = "浏览…";
            btnBr.Bounds = new Rectangle(390, 34, 76, 28);
            btnBr.Click += delegate
            {
                using (FolderBrowserDialog fbd = new FolderBrowserDialog())
                {
                    fbd.SelectedPath = _dirBox.Text;
                    if (fbd.ShowDialog(this) == DialogResult.OK)
                    {
                        string p = fbd.SelectedPath;
                        if (!p.EndsWith("ShorePrism", StringComparison.OrdinalIgnoreCase)) p = Path.Combine(p, "ShorePrism");
                        _dirBox.Text = p;
                    }
                }
            };
            pDir.Controls.AddRange(new Control[] { lDir, _dirBox, btnBr });
            Controls.Add(pDir);

            Panel pOpt = new Panel();
            pOpt.BackColor = Color.White;
            pOpt.BorderStyle = BorderStyle.FixedSingle;
            pOpt.Bounds = new Rectangle(20, 186, 480, 128);
            _chkDesk = MkChk("创建桌面快捷方式", 14, 12, true);
            _chkStart = MkChk("添加到「开始」菜单与控制面板「程序和功能」", 14, 40, true);
            _chkCtx = MkChk("添加文件与文件夹右键菜单「用 ShorePrism 打开」", 14, 68, true);
            _chkLaunch = MkChk("安装完成后立即启动 ShorePrism", 14, 96, true);
            pOpt.Controls.AddRange(new Control[] { _chkDesk, _chkStart, _chkCtx, _chkLaunch });
            Controls.Add(pOpt);

            _status = new Label();
            _status.Text = "准备就绪，点击「立即安装」开始（仅需约 1 秒）。";
            _status.ForeColor = Color.FromArgb(90, 90, 90);
            _status.Bounds = new Rectangle(22, 326, 476, 20);
            Controls.Add(_status);

            _bar = new ProgressBar();
            _bar.Bounds = new Rectangle(22, 348, 476, 8);
            Controls.Add(_bar);

            _btnInstall = new Button();
            _btnInstall.Text = isUpg ? "立即升级" : "立即安装";
            _btnInstall.FlatStyle = FlatStyle.Flat;
            _btnInstall.FlatAppearance.BorderSize = 0;
            _btnInstall.BackColor = Color.FromArgb(0, 103, 192);
            _btnInstall.ForeColor = Color.White;
            _btnInstall.Font = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Bold);
            _btnInstall.Bounds = new Rectangle(286, 366, 112, 32);
            _btnInstall.Click += OnInstall;
            Controls.Add(_btnInstall);

            _btnCancel = new Button();
            _btnCancel.Text = "取消";
            _btnCancel.Bounds = new Rectangle(406, 366, 94, 32);
            _btnCancel.Click += delegate { if (!_busy) Close(); };
            Controls.Add(_btnCancel);
            AcceptButton = _btnInstall;
        }

        private static CheckBox MkChk(string t, int x, int y, bool c)
        {
            CheckBox cb = new CheckBox();
            cb.Text = t;
            cb.Checked = c;
            cb.AutoSize = true;
            cb.Location = new Point(x, y);
            return cb;
        }

        private void OnInstall(object s, EventArgs e)
        {
            string dir = (_dirBox.Text ?? "").Trim();
            if (string.IsNullOrEmpty(dir)) return;
            _busy = true;
            _btnInstall.Enabled = false;
            _btnCancel.Enabled = false;

            bool d = _chkDesk.Checked, st = _chkStart.Checked, ctx = _chkCtx.Checked, run = _chkLaunch.Checked;
            string self = Application.ExecutablePath;

            Thread th = new Thread(delegate()
            {
                try
                {
                    Win7PayloadInstaller.Install(self, dir, d, st, ctx, delegate(int pct, string msg)
                    {
                        BeginInvoke((MethodInvoker)delegate { _bar.Value = Math.Max(0, Math.Min(100, pct)); _status.Text = msg; });
                    });
                    BeginInvoke((MethodInvoker)delegate
                    {
                        _busy = false;
                        if (run)
                        {
                            string appExe = Path.Combine(dir, "ShorePrism.exe");
                            if (File.Exists(appExe)) Process.Start(new ProcessStartInfo(appExe) { WorkingDirectory = dir, UseShellExecute = true });
                            Close();
                        }
                        else
                        {
                            MessageBox.Show(this, "ShorePrism 已安装到：\r\n" + dir, "安装完成", MessageBoxButtons.OK, MessageBoxIcon.Information);
                            Close();
                        }
                    });
                }
                catch (Exception ex)
                {
                    BeginInvoke((MethodInvoker)delegate
                    {
                        _busy = false;
                        _btnInstall.Enabled = true;
                        _btnCancel.Enabled = true;
                        MessageBox.Show(this, "安装失败：" + ex.Message, "错误", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    });
                }
            });
            th.IsBackground = true;
            th.Start();
        }
    }

    internal static class Win7SetupProgram
    {
        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        [STAThread]
        private static int Main(string[] args)
        {
            try { SetProcessDPIAware(); } catch { }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            bool silent = false;
            string customDir = null;
            foreach (string a in args)
            {
                if (string.Equals(a, "/SILENT", StringComparison.OrdinalIgnoreCase) || string.Equals(a, "/S", StringComparison.OrdinalIgnoreCase)) silent = true;
                else if (a.StartsWith("/DIR=", StringComparison.OrdinalIgnoreCase)) customDir = a.Substring(5).Trim('"');
            }

            if (silent)
            {
                try
                {
                    bool u;
                    string dir = !string.IsNullOrEmpty(customDir) ? customDir : Win7PayloadInstaller.GetDefaultDir(out u);
                    Win7PayloadInstaller.Install(Application.ExecutablePath, dir, false, true, true, null);
                    return 0;
                }
                catch { return 1; }
            }

            Application.Run(new Win7SetupForm());
            return 0;
        }
    }
}
