using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("ShorePrism Uninstaller")]
[assembly: AssemblyProduct("ShorePrism")]
[assembly: AssemblyCompany("Markshore")]
[assembly: AssemblyVersion("2.4.2.0")]
[assembly: AssemblyFileVersion("2.4.2.0")]

namespace ShorePrismInstaller
{
    internal static class UninstallProgram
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
            foreach (string a in args)
            {
                if (string.Equals(a, "/SILENT", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(a, "/S", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(a, "-Uninstall", StringComparison.OrdinalIgnoreCase))
                {
                    silent = true;
                }
            }

            if (!silent)
            {
                DialogResult dr = MessageBox.Show(
                    "确定要从电脑中卸载 ShorePrism 吗？\r\n\r\n程序文件、桌面/开始菜单快捷方式以及右键菜单项将被移除。",
                    "卸载 ShorePrism",
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Question);
                if (dr != DialogResult.Yes)
                {
                    return 0;
                }
            }

            try
            {
                // 1. Terminate running ShorePrism instances
                Process[] running = Process.GetProcessesByName("ShorePrism");
                foreach (Process p in running)
                {
                    try
                    {
                        if (!p.HasExited)
                        {
                            p.CloseMainWindow();
                            if (!p.WaitForExit(1500)) p.Kill();
                        }
                    }
                    catch { }
                }
                Thread.Sleep(400);

                // 2. Remove shortcuts
                string[] shortcuts = new string[]
                {
                    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "ShorePrism.lnk"),
                    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), @"Microsoft\Windows\Start Menu\Programs\ShorePrism.lnk"),
                    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), @"Microsoft\Windows\Start Menu\Programs\ShorePrism.lnk")
                };
                foreach (string lnk in shortcuts)
                {
                    try { if (File.Exists(lnk)) File.Delete(lnk); } catch { }
                }

                // 3. Remove registry keys
                string[] regKeys = new string[]
                {
                    @"Software\Microsoft\Windows\CurrentVersion\Uninstall\ShorePrism",
                    @"Software\Microsoft\Windows\CurrentVersion\App Paths\ShorePrism.exe",
                    @"Software\Classes\*\shell\ShorePrism",
                    @"Software\Classes\Directory\shell\ShorePrism",
                    @"Software\Classes\Directory\Background\shell\ShorePrism",
                    @"Software\Classes\Applications\ShorePrism.exe",
                    @"Software\Classes\ShorePrism.File"
                };
                foreach (string rk in regKeys)
                {
                    try { Registry.CurrentUser.DeleteSubKeyTree(rk, false); } catch { }
                }

                // 4. Delete files in install directory ONLY if verified as a genuine ShorePrism directory
                string selfPath = Assembly.GetExecutingAssembly().Location;
                string installDir = Path.GetDirectoryName(selfPath);
                if (!string.IsNullOrEmpty(installDir) && Directory.Exists(installDir) &&
                    (File.Exists(Path.Combine(installDir, "ShorePrism.exe")) || File.Exists(Path.Combine(installDir, "ShorePrism.dll"))))
                {
                    foreach (string file in Directory.GetFiles(installDir, "*", SearchOption.AllDirectories))
                    {
                        if (string.Equals(file, selfPath, StringComparison.OrdinalIgnoreCase)) continue;
                        try
                        {
                            File.SetAttributes(file, FileAttributes.Normal);
                            File.Delete(file);
                        }
                        catch { }
                    }
                    foreach (string dir in Directory.GetDirectories(installDir))
                    {
                        try { Directory.Delete(dir, true); } catch { }
                    }

                    // Self-delete Uninstall.exe & folder after process exits
                    ProcessStartInfo psi = new ProcessStartInfo("cmd.exe")
                    {
                        Arguments = string.Format("/c ping 127.0.0.1 -n 2 > nul & del /f /q \"{0}\" & rmdir /s /q \"{1}\"", selfPath, installDir),
                        CreateNoWindow = true,
                        UseShellExecute = false,
                        WindowStyle = ProcessWindowStyle.Hidden
                    };
                    Process.Start(psi);
                }

                if (!silent)
                {
                    MessageBox.Show("ShorePrism 已成功卸载。", "卸载完成", MessageBoxButtons.OK, MessageBoxIcon.Information);
                }
                return 0;
            }
            catch (Exception ex)
            {
                if (!silent)
                {
                    MessageBox.Show("卸载过程中出现错误：" + ex.Message, "卸载 ShorePrism", MessageBoxButtons.OK, MessageBoxIcon.Error);
                }
                return 1;
            }
        }
    }
}
