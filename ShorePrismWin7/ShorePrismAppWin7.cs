using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;
using System.Linq;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("ShorePrism (Windows 7 32-bit Edition)")]
[assembly: AssemblyProduct("ShorePrism")]
[assembly: AssemblyCompany("Markshore")]
[assembly: AssemblyVersion("2.4.2.0")]
[assembly: AssemblyFileVersion("2.4.2.0")]

namespace ShorePrismWin7
{
    internal sealed class TabSession
    {
        public FileMetaInfo Meta;
        public string ViewMode; // "Preview", "Source", "Hex"
        public TabPage Page;
    }

    internal sealed class MainForm : Form
    {
        private readonly Color _bgLight = Color.FromArgb(243, 243, 243);
        private readonly Color _cardLight = Color.White;
        private readonly Color _accent = Color.FromArgb(0, 103, 192);
        private readonly Color _border = Color.FromArgb(226, 226, 226);

        private readonly Panel _navRail;
        private readonly Button _navHomeBtn;
        private readonly Button _navViewerBtn;
        private readonly Button _navToolsBtn;
        private readonly Button _navSettingsBtn;

        private readonly Panel _contentHost;
        private readonly Panel _homePage;
        private readonly Panel _viewerPage;
        private readonly Panel _toolsPage;
        private readonly Panel _settingsPage;

        private readonly ToolStrip _cmdBar;
        private readonly ToolStripButton _btnOpenFile;
        private readonly ToolStripButton _btnOpenFolder;
        private readonly ToolStripButton _btnModePreview;
        private readonly ToolStripButton _btnModeSource;
        private readonly ToolStripButton _btnBackFromHex;
        private readonly ToolStripDropDownButton _btnMoreMenu;
        private readonly ToolStripMenuItem _miViewHex;
        private readonly ToolStripMenuItem _miPasteOpen;
        private readonly ToolStripMenuItem _miOpenPath;
        private readonly ToolStripButton _btnInspector;

        private readonly TabControl _tabControl;
        private readonly Panel _inspectorPanel;
        private readonly TextBox _inspectorBox;
        private readonly Label _statusLabel;

        private readonly Dictionary<TabPage, TabSession> _sessions = new Dictionary<TabPage, TabSession>();
        private readonly List<string> _recentFiles = new List<string>();
        private readonly ListBox _recentList;
        private bool _inspectorVisible = false;

        public MainForm(string[] startupFiles)
        {
            Text = "ShorePrism";
            Width = 1140;
            Height = 760;
            MinimumSize = new Size(860, 560);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = _bgLight;
            Font = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Regular);
            AllowDrop = true;
            KeyPreview = true;

            try
            {
                Icon ic = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                if (ic != null) Icon = ic;
            }
            catch { }

            // 1. Left Navigation Rail (Flat Single-Level)
            _navRail = new Panel();
            _navRail.Dock = DockStyle.Left;
            _navRail.Width = 168;
            _navRail.BackColor = Color.FromArgb(247, 247, 247);
            _navRail.Padding = new Padding(8, 12, 8, 12);

            Panel railBorder = new Panel();
            railBorder.Dock = DockStyle.Right;
            railBorder.Width = 1;
            railBorder.BackColor = _border;
            _navRail.Controls.Add(railBorder);

            Label brandLbl = new Label();
            brandLbl.Text = "ShorePrism";
            brandLbl.Font = new Font("Microsoft YaHei UI", 12f, FontStyle.Bold);
            brandLbl.ForeColor = Color.FromArgb(28, 28, 28);
            brandLbl.Location = new Point(14, 14);
            brandLbl.AutoSize = true;
            _navRail.Controls.Add(brandLbl);

            Label verLbl = new Label();
            verLbl.Text = "v" + Win7Engine.AppVersion + " · Win7/32位";
            verLbl.Font = new Font("Microsoft YaHei UI", 8f, FontStyle.Regular);
            verLbl.ForeColor = Color.FromArgb(110, 110, 110);
            verLbl.Location = new Point(15, 38);
            verLbl.AutoSize = true;
            _navRail.Controls.Add(verLbl);

            _navHomeBtn = MakeNavButton("  主页", 76);
            _navViewerBtn = MakeNavButton("  查看器", 118);
            _navToolsBtn = MakeNavButton("  工具箱", 160);
            _navSettingsBtn = MakeNavButton("  设置", 202);

            _navHomeBtn.Click += delegate { SwitchSection("Home"); };
            _navViewerBtn.Click += delegate { SwitchSection("Viewer"); };
            _navToolsBtn.Click += delegate { SwitchSection("Tools"); };
            _navSettingsBtn.Click += delegate { SwitchSection("Settings"); };

            _navRail.Controls.Add(_navHomeBtn);
            _navRail.Controls.Add(_navViewerBtn);
            _navRail.Controls.Add(_navToolsBtn);
            _navRail.Controls.Add(_navSettingsBtn);

            // 2. Status Strip
            StatusStrip statusStrip = new StatusStrip();
            statusStrip.BackColor = Color.White;
            statusStrip.SizingGrip = true;
            _statusLabel = new Label();
            ToolStripStatusLabel tsStatus = new ToolStripStatusLabel("就绪 · 拖入任意文件或按 Ctrl+O 打开");
            tsStatus.Spring = true;
            tsStatus.TextAlign = ContentAlignment.MiddleLeft;
            statusStrip.Items.Add(tsStatus);
            _statusLabel.TextChanged += delegate { tsStatus.Text = _statusLabel.Text; };

            // 3. Content Host
            _contentHost = new Panel();
            _contentHost.Dock = DockStyle.Fill;
            _contentHost.BackColor = _bgLight;

            // --- Home Page ---
            _homePage = BuildHomePage(out _recentList);
            _homePage.Dock = DockStyle.Fill;

            // --- Viewer Page ---
            _viewerPage = new Panel();
            _viewerPage.Dock = DockStyle.Fill;
            _viewerPage.Visible = false;

            _cmdBar = new ToolStrip();
            _cmdBar.GripStyle = ToolStripGripStyle.Hidden;
            _cmdBar.BackColor = Color.White;
            _cmdBar.Padding = new Padding(6, 4, 6, 4);
            _cmdBar.Renderer = new ToolStripProfessionalRenderer();

            _btnOpenFile = new ToolStripButton("打开文件");
            _btnOpenFile.Click += delegate { PromptOpenFiles(); };
            _btnOpenFolder = new ToolStripButton("打开文件夹");
            _btnOpenFolder.Click += delegate { PromptOpenFolder(); };

            _btnModePreview = new ToolStripButton("预览");
            _btnModePreview.Click += delegate { SwitchActiveTabMode("Preview"); };
            _btnModeSource = new ToolStripButton("源码");
            _btnModeSource.Click += delegate { SwitchActiveTabMode("Source"); };
            _btnBackFromHex = new ToolStripButton("← 返回预览");
            _btnBackFromHex.ForeColor = _accent;
            _btnBackFromHex.Font = new Font("Microsoft YaHei UI", 9f, FontStyle.Bold);
            _btnBackFromHex.Click += delegate { SwitchActiveTabMode("Preview"); };

            _btnMoreMenu = new ToolStripDropDownButton("更多");
            _miViewHex = new ToolStripMenuItem("以十六进制查看 (Ctrl+3)");
            _miViewHex.Click += delegate { SwitchActiveTabMode("Hex"); };
            _miPasteOpen = new ToolStripMenuItem("打开剪贴板内容 (Ctrl+V)");
            _miPasteOpen.Click += delegate { OpenFromClipboard(); };
            _miOpenPath = new ToolStripMenuItem("按路径打开 (Ctrl+L)");
            _miOpenPath.Click += delegate { PromptOpenByPath(); };
            _btnMoreMenu.DropDownItems.Add(_miViewHex);
            _btnMoreMenu.DropDownItems.Add(new ToolStripSeparator());
            _btnMoreMenu.DropDownItems.Add(_miPasteOpen);
            _btnMoreMenu.DropDownItems.Add(_miOpenPath);

            _btnInspector = new ToolStripButton("文件信息");
            _btnInspector.Alignment = ToolStripItemAlignment.Right;
            _btnInspector.Click += delegate { ToggleInspector(); };

            _cmdBar.Items.Add(_btnOpenFile);
            _cmdBar.Items.Add(_btnOpenFolder);
            _cmdBar.Items.Add(new ToolStripSeparator());
            _cmdBar.Items.Add(_btnModePreview);
            _cmdBar.Items.Add(_btnModeSource);
            _cmdBar.Items.Add(_btnBackFromHex);
            _cmdBar.Items.Add(_btnMoreMenu);
            _cmdBar.Items.Add(_btnInspector);

            _inspectorPanel = new Panel();
            _inspectorPanel.Dock = DockStyle.Right;
            _inspectorPanel.Width = 280;
            _inspectorPanel.BackColor = Color.White;
            _inspectorPanel.Padding = new Padding(12);
            _inspectorPanel.Visible = false;

            Label inspHdr = new Label();
            inspHdr.Text = "文件属性与校验";
            inspHdr.Font = new Font("Microsoft YaHei UI", 10f, FontStyle.Bold);
            inspHdr.Dock = DockStyle.Top;
            inspHdr.Height = 28;
            _inspectorBox = new TextBox();
            _inspectorBox.Multiline = true;
            _inspectorBox.ReadOnly = true;
            _inspectorBox.BorderStyle = BorderStyle.None;
            _inspectorBox.BackColor = Color.White;
            _inspectorBox.Font = new Font("Consolas", 9f);
            _inspectorBox.Dock = DockStyle.Fill;
            _inspectorBox.ScrollBars = ScrollBars.Vertical;
            _inspectorPanel.Controls.Add(_inspectorBox);
            _inspectorPanel.Controls.Add(inspHdr);

            _tabControl = new TabControl();
            _tabControl.Dock = DockStyle.Fill;
            _tabControl.Padding = new Point(12, 4);
            _tabControl.SelectedIndexChanged += delegate { RefreshContextBar(); };
            _tabControl.MouseUp += OnTabMouseUp;

            _viewerPage.Controls.Add(_tabControl);
            _viewerPage.Controls.Add(_inspectorPanel);
            _viewerPage.Controls.Add(_cmdBar);

            // --- Tools Page ---
            _toolsPage = BuildToolsPage();
            _toolsPage.Dock = DockStyle.Fill;
            _toolsPage.Visible = false;

            // --- Settings Page ---
            _settingsPage = BuildSettingsPage();
            _settingsPage.Dock = DockStyle.Fill;
            _settingsPage.Visible = false;

            _contentHost.Controls.Add(_homePage);
            _contentHost.Controls.Add(_viewerPage);
            _contentHost.Controls.Add(_toolsPage);
            _contentHost.Controls.Add(_settingsPage);

            Controls.Add(_contentHost);
            Controls.Add(_navRail);
            Controls.Add(statusStrip);

            DragEnter += delegate(object s, DragEventArgs e)
            {
                if (e.Data.GetDataPresent(DataFormats.FileDrop)) e.Effect = DragDropEffects.Copy;
            };
            DragDrop += delegate(object s, DragEventArgs e)
            {
                string[] files = e.Data.GetData(DataFormats.FileDrop) as string[];
                if (files != null)
                {
                    foreach (string f in files) OpenPath(f);
                }
            };
            KeyDown += OnFormKeyDown;

            SwitchSection("Home");

            if (startupFiles != null && startupFiles.Length > 0)
            {
                Shown += delegate
                {
                    foreach (string f in startupFiles)
                    {
                        if (!string.IsNullOrEmpty(f) && (File.Exists(f) || Directory.Exists(f))) OpenPath(f);
                    }
                };
            }
        }

        private Button MakeNavButton(string text, int y)
        {
            Button b = new Button();
            b.Text = text;
            b.TextAlign = ContentAlignment.MiddleLeft;
            b.FlatStyle = FlatStyle.Flat;
            b.FlatAppearance.BorderSize = 0;
            b.Bounds = new Rectangle(8, y, 150, 36);
            b.Cursor = Cursors.Hand;
            b.Font = new Font("Microsoft YaHei UI", 9.5f, FontStyle.Regular);
            return b;
        }

        private void SwitchSection(string sec)
        {
            _homePage.Visible = sec == "Home";
            _viewerPage.Visible = sec == "Viewer";
            _toolsPage.Visible = sec == "Tools";
            _settingsPage.Visible = sec == "Settings";

            HighlightNav(_navHomeBtn, sec == "Home");
            HighlightNav(_navViewerBtn, sec == "Viewer");
            HighlightNav(_navToolsBtn, sec == "Tools");
            HighlightNav(_navSettingsBtn, sec == "Settings");
            if (sec == "Viewer") RefreshContextBar();
        }

        private void HighlightNav(Button b, bool active)
        {
            b.BackColor = active ? Color.FromArgb(230, 240, 250) : Color.Transparent;
            b.ForeColor = active ? _accent : Color.FromArgb(38, 38, 38);
            b.Font = new Font("Microsoft YaHei UI", 9.5f, active ? FontStyle.Bold : FontStyle.Regular);
        }

        private void OnFormKeyDown(object sender, KeyEventArgs e)
        {
            if (e.Control && !e.Shift && e.KeyCode == Keys.O) { e.SuppressKeyPress = true; PromptOpenFiles(); }
            else if (e.Control && e.Shift && e.KeyCode == Keys.O) { e.SuppressKeyPress = true; PromptOpenFolder(); }
            else if (e.Control && e.KeyCode == Keys.L) { e.SuppressKeyPress = true; PromptOpenByPath(); }
            else if (e.Control && e.KeyCode == Keys.W) { e.SuppressKeyPress = true; CloseCurrentTab(); }
            else if (e.Control && e.KeyCode == Keys.D1) { e.SuppressKeyPress = true; SwitchActiveTabMode("Preview"); }
            else if (e.Control && e.KeyCode == Keys.D2) { e.SuppressKeyPress = true; SwitchActiveTabMode("Source"); }
            else if (e.Control && e.KeyCode == Keys.D3) { e.SuppressKeyPress = true; SwitchActiveTabMode("Hex"); }
            else if (e.Control && e.Alt && e.KeyCode == Keys.I) { e.SuppressKeyPress = true; ToggleInspector(); }
            else if (e.Control && e.KeyCode == Keys.V && !(ActiveControl is TextBoxBase))
            {
                e.SuppressKeyPress = true;
                OpenFromClipboard();
            }
        }

        // MARK: Home Page

        private Panel BuildHomePage(out ListBox recentBox)
        {
            Panel p = new Panel();
            p.Padding = new Padding(32, 26, 32, 26);
            p.AutoScroll = true;

            Label h1 = new Label();
            h1.Text = "打开或拖入文件开始查看";
            h1.Font = new Font("Microsoft YaHei UI", 16f, FontStyle.Bold);
            h1.ForeColor = Color.FromArgb(24, 24, 24);
            h1.Location = new Point(32, 24);
            h1.AutoSize = true;
            p.Controls.Add(h1);

            Label sub = new Label();
            sub.Text = "支持 PDF、Word/Excel/PPT、Markdown、CSV/JSON、图片、字体、ZIP 压缩包、证书与十六进制，全部在本地离线处理。";
            sub.ForeColor = Color.FromArgb(95, 95, 95);
            sub.Location = new Point(34, 58);
            sub.AutoSize = true;
            p.Controls.Add(sub);

            FlowLayoutPanel actionRow = new FlowLayoutPanel();
            actionRow.Location = new Point(32, 92);
            actionRow.Size = new Size(760, 46);
            actionRow.WrapContents = false;

            Button bFile = MakeAccentBtn("打开文件 (Ctrl+O)", 150);
            bFile.Click += delegate { PromptOpenFiles(); };
            Button bDir = MakeFlatBtn("打开文件夹", 116);
            bDir.Click += delegate { PromptOpenFolder(); };
            Button bPaste = MakeFlatBtn("粘贴剪贴板 (Ctrl+V)", 158);
            bPaste.Click += delegate { OpenFromClipboard(); };
            Button bPdfTbl = MakeFlatBtn("PDF 转 Excel 表格", 148);
            bPdfTbl.Click += delegate { SwitchSection("Tools"); };
            Button bDiff = MakeFlatBtn("双文件对比", 112);
            bDiff.Click += delegate { SwitchSection("Tools"); };

            actionRow.Controls.Add(bFile);
            actionRow.Controls.Add(bDir);
            actionRow.Controls.Add(bPaste);
            actionRow.Controls.Add(bPdfTbl);
            actionRow.Controls.Add(bDiff);
            p.Controls.Add(actionRow);

            Panel recCard = new Panel();
            recCard.BackColor = _cardLight;
            recCard.BorderStyle = BorderStyle.FixedSingle;
            recCard.Location = new Point(32, 152);
            recCard.Size = new Size(760, 290);
            recCard.Anchor = AnchorStyles.Top | AnchorStyles.Left | AnchorStyles.Right;

            Label recTitle = new Label();
            recTitle.Text = "最近打开（双击重新打开）";
            recTitle.Font = new Font("Microsoft YaHei UI", 10f, FontStyle.Bold);
            recTitle.Location = new Point(14, 12);
            recTitle.AutoSize = true;
            recCard.Controls.Add(recTitle);

            recentBox = new ListBox();
            recentBox.BorderStyle = BorderStyle.None;
            recentBox.Location = new Point(14, 40);
            recentBox.Size = new Size(730, 236);
            recentBox.Anchor = AnchorStyles.Top | AnchorStyles.Bottom | AnchorStyles.Left | AnchorStyles.Right;
            recentBox.ItemHeight = 24;
            recentBox.DoubleClick += delegate
            {
                string sel = _recentList.SelectedItem as string;
                if (!string.IsNullOrEmpty(sel)) OpenPath(sel);
            };
            recCard.Controls.Add(recentBox);
            p.Controls.Add(recCard);

            return p;
        }

        private Button MakeAccentBtn(string text, int w)
        {
            Button b = new Button();
            b.Text = text;
            b.Width = w;
            b.Height = 34;
            b.FlatStyle = FlatStyle.Flat;
            b.FlatAppearance.BorderSize = 0;
            b.BackColor = _accent;
            b.ForeColor = Color.White;
            b.Font = new Font("Microsoft YaHei UI", 9f, FontStyle.Bold);
            b.Margin = new Padding(0, 0, 10, 0);
            b.Cursor = Cursors.Hand;
            return b;
        }

        private Button MakeFlatBtn(string text, int w)
        {
            Button b = new Button();
            b.Text = text;
            b.Width = w;
            b.Height = 34;
            b.FlatStyle = FlatStyle.Flat;
            b.FlatAppearance.BorderColor = _border;
            b.BackColor = Color.White;
            b.ForeColor = Color.FromArgb(30, 30, 30);
            b.Margin = new Padding(0, 0, 10, 0);
            b.Cursor = Cursors.Hand;
            return b;
        }

        // MARK: Open / Clipboard / Tabs

        private void PromptOpenFiles()
        {
            using (OpenFileDialog ofd = new OpenFileDialog())
            {
                ofd.Multiselect = true;
                ofd.Filter = "所有文件 (*.*)|*.*|PDF 文档 (*.pdf)|*.pdf|表格与文档 (*.xlsx;*.csv;*.docx;*.md;*.pptx)|*.xlsx;*.csv;*.docx;*.md;*.pptx|图像 (*.png;*.jpg;*.bmp;*.gif;*.tif)|*.png;*.jpg;*.bmp;*.gif;*.tif|归档 (*.zip;*.tar;*.gz)|*.zip;*.tar;*.gz";
                if (ofd.ShowDialog(this) == DialogResult.OK)
                {
                    foreach (string f in ofd.FileNames) OpenPath(f);
                }
            }
        }

        private void PromptOpenFolder()
        {
            using (FolderBrowserDialog fbd = new FolderBrowserDialog())
            {
                fbd.Description = "选择要浏览的本地文件夹";
                if (fbd.ShowDialog(this) == DialogResult.OK && !string.IsNullOrEmpty(fbd.SelectedPath))
                {
                    OpenPath(fbd.SelectedPath);
                }
            }
        }

        private void PromptOpenByPath()
        {
            Form dlg = new Form();
            dlg.Text = "按路径打开";
            dlg.FormBorderStyle = FormBorderStyle.FixedDialog;
            dlg.StartPosition = FormStartPosition.CenterParent;
            dlg.ClientSize = new Size(460, 120);
            dlg.MaximizeBox = false;
            dlg.MinimizeBox = false;
            TextBox tb = new TextBox();
            tb.Bounds = new Rectangle(16, 20, 428, 26);
            Button ok = MakeAccentBtn("打开", 90);
            ok.Location = new Point(256, 68);
            ok.DialogResult = DialogResult.OK;
            Button cancel = MakeFlatBtn("取消", 90);
            cancel.Location = new Point(354, 68);
            cancel.DialogResult = DialogResult.Cancel;
            dlg.Controls.AddRange(new Control[] { tb, ok, cancel });
            dlg.AcceptButton = ok;
            if (dlg.ShowDialog(this) == DialogResult.OK)
            {
                string raw = (tb.Text ?? "").Trim().Trim('"');
                if (File.Exists(raw) || Directory.Exists(raw)) OpenPath(raw);
                else MessageBox.Show(this, "找不到该路径：" + raw, "提示", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
        }

        private void OpenFromClipboard()
        {
            try
            {
                if (Clipboard.ContainsFileDropList())
                {
                    foreach (string f in Clipboard.GetFileDropList()) OpenPath(f);
                    return;
                }
                string tmpDir = Path.Combine(Path.GetTempPath(), "ShorePrismClipboard");
                Directory.CreateDirectory(tmpDir);
                if (Clipboard.ContainsImage())
                {
                    using (Image img = Clipboard.GetImage())
                    {
                        string outPng = Path.Combine(tmpDir, "clip_" + DateTime.Now.ToString("HHmmss") + ".png");
                        img.Save(outPng, ImageFormat.Png);
                        OpenPath(outPng);
                        return;
                    }
                }
                if (Clipboard.ContainsText())
                {
                    string txt = Clipboard.GetText();
                    if (!string.IsNullOrEmpty(txt))
                    {
                        string trim = txt.Trim();
                        if ((File.Exists(trim.Trim('"')) || Directory.Exists(trim.Trim('"'))) && trim.IndexOf('\n') < 0)
                        {
                            OpenPath(trim.Trim('"'));
                            return;
                        }
                        string ext = ".txt";
                        if ((trim.StartsWith("{") && trim.EndsWith("}")) || (trim.StartsWith("[") && trim.EndsWith("]"))) ext = ".json";
                        else if (trim.StartsWith("# ")) ext = ".md";
                        else if (trim.Contains(",") && trim.Contains("\n")) ext = ".csv";
                        string outTxt = Path.Combine(tmpDir, "clip_" + DateTime.Now.ToString("HHmmss") + ext);
                        File.WriteAllText(outTxt, txt, new UTF8Encoding(false));
                        OpenPath(outTxt);
                    }
                }
            }
            catch (Exception ex)
            {
                MessageBox.Show(this, "无法读取剪贴板：" + ex.Message, "提示", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
        }

        public void OpenPath(string path)
        {
            if (string.IsNullOrEmpty(path) || (!File.Exists(path) && !Directory.Exists(path))) return;

            foreach (KeyValuePair<TabPage, TabSession> kv in _sessions)
            {
                if (string.Equals(kv.Value.Meta.Path, path, StringComparison.OrdinalIgnoreCase))
                {
                    _tabControl.SelectedTab = kv.Key;
                    SwitchSection("Viewer");
                    return;
                }
            }

            FileMetaInfo meta = Win7Engine.Inspect(path);
            TabPage tp = new TabPage(meta.Name + "  ×");
            tp.BackColor = Color.White;

            TabSession sess = new TabSession();
            sess.Meta = meta;
            sess.Page = tp;
            sess.ViewMode = meta.Kind == FileKind.BinaryHex ? "Hex" : "Preview";
            _sessions[tp] = sess;

            RenderSession(sess);
            _tabControl.TabPages.Add(tp);
            _tabControl.SelectedTab = tp;

            if (!_recentFiles.Contains(path))
            {
                _recentFiles.Insert(0, path);
                if (_recentFiles.Count > 25) _recentFiles.RemoveAt(_recentFiles.Count - 1);
                _recentList.Items.Clear();
                foreach (string r in _recentFiles) _recentList.Items.Add(r);
            }

            SwitchSection("Viewer");
            RefreshContextBar();
        }

        private void OnTabMouseUp(object sender, MouseEventArgs e)
        {
            if (e.Button == MouseButtons.Middle)
            {
                CloseCurrentTab();
                return;
            }
            if (e.Button == MouseButtons.Left && _tabControl.SelectedTab != null)
            {
                Rectangle rect = _tabControl.GetTabRect(_tabControl.SelectedIndex);
                if (e.X >= rect.Right - 22 && e.X <= rect.Right)
                {
                    CloseCurrentTab();
                }
            }
        }

        private void CloseCurrentTab()
        {
            TabPage tp = _tabControl.SelectedTab;
            if (tp == null) return;
            _sessions.Remove(tp);
            _tabControl.TabPages.Remove(tp);
            tp.Dispose();
            if (_tabControl.TabPages.Count == 0)
            {
                Text = "ShorePrism";
                SwitchSection("Home");
            }
            else RefreshContextBar();
        }

        private void SwitchActiveTabMode(string mode)
        {
            TabPage tp = _tabControl.SelectedTab;
            if (tp == null || !_sessions.ContainsKey(tp)) return;
            TabSession s = _sessions[tp];
            if (mode == "Hex" && s.Meta.IsDirectory) return;
            if (mode == "Source" && !s.Meta.SupportsSourceMode && !s.Meta.SupportsPackageMode) return;
            s.ViewMode = mode;
            RenderSession(s);
            RefreshContextBar();
        }

        private void RefreshContextBar()
        {
            TabPage tp = _tabControl.SelectedTab;
            if (tp == null || !_sessions.ContainsKey(tp))
            {
                Text = "ShorePrism";
                _btnModePreview.Visible = false;
                _btnModeSource.Visible = false;
                _btnBackFromHex.Visible = false;
                _miViewHex.Visible = false;
                return;
            }

            TabSession s = _sessions[tp];
            Text = s.Meta.Name + " — ShorePrism";
            _statusLabel.Text = string.Format("{0} · {1} · {2}", s.Meta.KindLabel, Win7Engine.FormatBytes(s.Meta.Size), s.Meta.Path);

            bool hasDual = s.Meta.SupportsSourceMode || s.Meta.SupportsPackageMode;
            _btnModePreview.Visible = hasDual;
            _btnModeSource.Visible = hasDual;
            _btnModeSource.Text = s.Meta.SupportsPackageMode ? "包结构" : "源码";
            _btnModePreview.Checked = s.ViewMode == "Preview";
            _btnModeSource.Checked = s.ViewMode == "Source";

            bool canHex = !s.Meta.IsDirectory && s.Meta.Kind != FileKind.BinaryHex;
            _miViewHex.Visible = canHex && s.ViewMode != "Hex";
            _btnBackFromHex.Visible = canHex && s.ViewMode == "Hex";

            if (_inspectorVisible) UpdateInspectorAsync(s.Meta);
        }

        private void ToggleInspector()
        {
            _inspectorVisible = !_inspectorVisible;
            _inspectorPanel.Visible = _inspectorVisible;
            _btnInspector.Checked = _inspectorVisible;
            TabPage tp = _tabControl.SelectedTab;
            if (_inspectorVisible && tp != null && _sessions.ContainsKey(tp))
            {
                UpdateInspectorAsync(_sessions[tp].Meta);
            }
        }

        private void UpdateInspectorAsync(FileMetaInfo meta)
        {
            StringBuilder sb = new StringBuilder();
            sb.AppendLine("文件名: " + meta.Name);
            sb.AppendLine("识别类型: " + meta.KindLabel);
            sb.AppendLine("大小: " + Win7Engine.FormatBytes(meta.Size) + " (" + meta.Size + " B)");
            sb.AppendLine("修改时间: " + meta.LastWriteTime.ToString("yyyy-MM-dd HH:mm:ss"));
            sb.AppendLine("MIME: " + meta.MimeType);
            sb.AppendLine("魔数头 (16B):\r\n" + meta.MagicHex);
            sb.AppendLine("\r\nSHA-256: 正在计算...");
            _inspectorBox.Text = sb.ToString();

            if (meta.IsDirectory) return;
            string p = meta.Path;
            ThreadPool.QueueUserWorkItem(delegate
            {
                string sha = "";
                try { sha = Win7Engine.ComputeHashHex(p, "SHA-256"); } catch { sha = "无法计算"; }
                try
                {
                    BeginInvoke((MethodInvoker)delegate
                    {
                        if (_inspectorBox.Text.Contains(meta.Name))
                        {
                            _inspectorBox.Text = _inspectorBox.Text.Replace("正在计算...", "\r\n" + sha);
                        }
                    });
                }
                catch { }
            });
        }

        // MARK: Native View Renderers

        private void RenderSession(TabSession sess)
        {
            sess.Page.SuspendLayout();
            sess.Page.Controls.Clear();
            try
            {
                Control view;
                if (sess.ViewMode == "Hex")
                {
                    view = BuildHexView(sess.Meta);
                }
                else if (sess.ViewMode == "Source")
                {
                    view = sess.Meta.SupportsPackageMode ? BuildArchiveTreeView(sess.Meta.Path) : BuildCodeTextView(sess.Meta.Path, false);
                }
                else
                {
                    switch (sess.Meta.Kind)
                    {
                        case FileKind.Pdf: view = BuildPdfView(sess.Meta.Path); break;
                        case FileKind.Image: view = BuildImageView(sess.Meta.Path); break;
                        case FileKind.Table:
                            string enc; bool tr;
                            string txt = Win7Engine.ReadTextSmart(sess.Meta.Path, 4 * 1024 * 1024, out enc, out tr);
                            view = BuildTableWorkbench(new List<TableSheet> { Win7Engine.ParseDelimited(txt, null) }, sess.Meta.Name);
                            break;
                        case FileKind.Spreadsheet:
                            view = BuildTableWorkbench(Win7Engine.ParseXlsxWorkbook(sess.Meta.Path), sess.Meta.Name);
                            break;
                        case FileKind.WordDoc: view = BuildDocumentTextView(Win7Engine.ParseDocxOrOdtText(sess.Meta.Path), sess.Meta.Name); break;
                        case FileKind.Presentation: view = BuildDocumentTextView(Win7Engine.ParsePptxOrOdpText(sess.Meta.Path), sess.Meta.Name); break;
                        case FileKind.Epub: view = BuildDocumentTextView(Win7Engine.ParseEpubText(sess.Meta.Path), sess.Meta.Name); break;
                        case FileKind.Rtf: view = BuildRtfView(sess.Meta.Path); break;
                        case FileKind.Markdown: view = BuildMarkdownView(sess.Meta.Path); break;
                        case FileKind.CertOrJwt: view = BuildDocumentTextView(Win7Engine.InspectCertOrJwt(sess.Meta.Path), sess.Meta.Name); break;
                        case FileKind.Font: view = BuildFontView(sess.Meta.Path); break;
                        case FileKind.Archive: view = BuildArchiveTreeView(sess.Meta.Path); break;
                        case FileKind.Folder: view = BuildFolderTreeView(sess.Meta.Path); break;
                        case FileKind.Vault: view = BuildVaultView(sess.Meta.Path); break;
                        case FileKind.BinaryHex: view = BuildHexView(sess.Meta); break;
                        default: view = BuildCodeTextView(sess.Meta.Path, sess.Meta.Kind == FileKind.Diff); break;
                    }
                }
                view.Dock = DockStyle.Fill;
                sess.Page.Controls.Add(view);
            }
            catch (Exception ex)
            {
                Label err = new Label();
                err.Text = "无法加载该文件：" + ex.Message;
                err.ForeColor = Color.Firebrick;
                err.Padding = new Padding(20);
                err.Dock = DockStyle.Fill;
                sess.Page.Controls.Add(err);
            }
            finally
            {
                sess.Page.ResumeLayout();
            }
        }

        private Control BuildPdfView(string pdfPath)
        {
            Panel root = new Panel();
            string engine;
            List<PdfPageContent> pages = Win7Engine.ExtractPdfPages(pdfPath, out engine);

            ToolStrip bar = new ToolStrip();
            bar.GripStyle = ToolStripGripStyle.Hidden;
            bar.BackColor = Color.FromArgb(248, 249, 250);

            ToolStripLabel infoLbl = new ToolStripLabel(string.Format("共 {0} 页 · {1}", pages.Count, engine));
            ToolStripTextBox searchBox = new ToolStripTextBox();
            searchBox.Width = 170;
            searchBox.ToolTipText = "全文搜索关键字...";
            ToolStripButton findBtn = new ToolStripButton("查找");

            ToolStripDropDownButton convBtn = new ToolStripDropDownButton("转换与导出");
            convBtn.ForeColor = _accent;
            ToolStripMenuItem miXlsxMerged = new ToolStripMenuItem("转为 Excel (.xlsx 合并表格 + 质量检测)");
            ToolStripMenuItem miXlsxMulti = new ToolStripMenuItem("转为 Excel (.xlsx 按页分工作表 + 质量检测)");
            ToolStripMenuItem miCsv = new ToolStripMenuItem("转为 CSV 表格 (+ 质量检测)");
            ToolStripMenuItem miDocx = new ToolStripMenuItem("转为 Word 文档 (.docx)");
            ToolStripMenuItem miMd = new ToolStripMenuItem("转为 Markdown (.md)");
            convBtn.DropDownItems.AddRange(new ToolStripItem[] { miXlsxMerged, miXlsxMulti, miCsv, new ToolStripSeparator(), miDocx, miMd });

            bar.Items.Add(infoLbl);
            bar.Items.Add(new ToolStripSeparator());
            bar.Items.Add(searchBox);
            bar.Items.Add(findBtn);
            bar.Items.Add(new ToolStripSeparator());
            bar.Items.Add(convBtn);

            SplitContainer split = new SplitContainer();
            split.Dock = DockStyle.Fill;
            split.SplitterDistance = 170;

            ListBox pageList = new ListBox();
            pageList.Dock = DockStyle.Fill;
            pageList.BorderStyle = BorderStyle.None;
            for (int i = 0; i < pages.Count; i++) pageList.Items.Add("第 " + pages[i].PageNumber + " 页");

            RichTextBox rtb = new RichTextBox();
            rtb.Dock = DockStyle.Fill;
            rtb.ReadOnly = true;
            rtb.BorderStyle = BorderStyle.None;
            rtb.Font = new Font("Microsoft YaHei UI", 10.5f);
            rtb.BackColor = Color.White;
            rtb.Padding = new Padding(16);

            pageList.SelectedIndexChanged += delegate
            {
                int idx = pageList.SelectedIndex;
                if (idx >= 0 && idx < pages.Count)
                {
                    rtb.Text = string.Format("═══ 第 {0} / {1} 页 ═══\r\n\r\n{2}", pages[idx].PageNumber, pages.Count, pages[idx].Text);
                }
            };
            if (pages.Count > 0) pageList.SelectedIndex = 0;

            findBtn.Click += delegate
            {
                string q = (searchBox.Text ?? "").Trim();
                if (string.IsNullOrEmpty(q)) return;
                int start = Math.Max(0, pageList.SelectedIndex);
                for (int step = 0; step < pages.Count; step++)
                {
                    int idx = (start + step) % pages.Count;
                    int pos = pages[idx].Text.IndexOf(q, StringComparison.OrdinalIgnoreCase);
                    if (pos >= 0)
                    {
                        pageList.SelectedIndex = idx;
                        int rPos = rtb.Text.IndexOf(q, StringComparison.OrdinalIgnoreCase);
                        if (rPos >= 0) { rtb.Select(rPos, q.Length); rtb.ScrollToCaret(); rtb.Focus(); }
                        return;
                    }
                }
                MessageBox.Show(this, "全文未找到匹配项：" + q, "查找", MessageBoxButtons.OK, MessageBoxIcon.Information);
            };

            Action<bool, bool> runPdfTableExport = delegate(bool multiSheet, bool isCsv)
            {
                using (SaveFileDialog sfd = new SaveFileDialog())
                {
                    sfd.FileName = Path.GetFileNameWithoutExtension(pdfPath) + (isCsv ? ".csv" : ".xlsx");
                    sfd.Filter = isCsv ? "CSV 表格 (*.csv)|*.csv" : "Excel 工作簿 (*.xlsx)|*.xlsx";
                    if (sfd.ShowDialog(this) == DialogResult.OK)
                    {
                        List<TableSheet> sheets;
                        PdfAuditReport rep = Win7Engine.ConvertPdfToExcelOrCsv(pdfPath, sfd.FileName, multiSheet, out sheets);
                        ShowPdfAuditDialog(rep, sfd.FileName);
                    }
                }
            };
            miXlsxMerged.Click += delegate { runPdfTableExport(false, false); };
            miXlsxMulti.Click += delegate { runPdfTableExport(true, false); };
            miCsv.Click += delegate { runPdfTableExport(false, true); };
            miDocx.Click += delegate
            {
                using (SaveFileDialog sfd = new SaveFileDialog())
                {
                    sfd.FileName = Path.GetFileNameWithoutExtension(pdfPath) + ".docx";
                    sfd.Filter = "Word 文档 (*.docx)|*.docx";
                    if (sfd.ShowDialog(this) == DialogResult.OK)
                    {
                        List<string> paras = new List<string>();
                        foreach (PdfPageContent p in pages)
                        {
                            paras.Add("── 第 " + p.PageNumber + " 页 ──");
                            foreach (string line in p.Text.Split('\n')) if (!string.IsNullOrWhiteSpace(line)) paras.Add(line.Trim());
                        }
                        Win7Engine.WriteDocx(sfd.FileName, Path.GetFileNameWithoutExtension(pdfPath), paras);
                        MessageBox.Show(this, "已导出 Word：" + sfd.FileName, "导出完成", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    }
                }
            };
            miMd.Click += delegate
            {
                using (SaveFileDialog sfd = new SaveFileDialog())
                {
                    sfd.FileName = Path.GetFileNameWithoutExtension(pdfPath) + ".md";
                    sfd.Filter = "Markdown (*.md)|*.md";
                    if (sfd.ShowDialog(this) == DialogResult.OK)
                    {
                        StringBuilder md = new StringBuilder();
                        foreach (PdfPageContent p in pages)
                        {
                            md.AppendFormat("## 第 {0} 页\r\n\r\n{1}\r\n\r\n", p.PageNumber, p.Text);
                        }
                        File.WriteAllText(sfd.FileName, md.ToString(), new UTF8Encoding(false));
                        MessageBox.Show(this, "已导出 Markdown：" + sfd.FileName, "导出完成", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    }
                }
            };

            split.Panel1.Controls.Add(pageList);
            split.Panel2.Controls.Add(rtb);
            root.Controls.Add(split);
            root.Controls.Add(bar);
            return root;
        }

        private void ShowPdfAuditDialog(PdfAuditReport rep, string savedPath)
        {
            StringBuilder sb = new StringBuilder();
            sb.AppendLine("导出文件：" + savedPath);
            sb.AppendLine("解析引擎：" + rep.EngineUsed);
            sb.AppendLine("综合质量结论：" + rep.OverallGrade);
            sb.AppendLine("\r\n═══ 四维质量自检报告 ═══");
            foreach (string f in rep.Findings) sb.AppendLine("• " + f);

            DialogResult dr = MessageBox.Show(
                this,
                sb.ToString() + "\r\n\r\n是否立即在 ShorePrism 中打开生成的表格核对？",
                "PDF 转表格质量检测报告",
                MessageBoxButtons.YesNo,
                MessageBoxIcon.Information);
            if (dr == DialogResult.Yes) OpenPath(savedPath);
        }

        private Control BuildTableWorkbench(List<TableSheet> sheets, string baseName)
        {
            if (sheets == null || sheets.Count == 0)
            {
                Label empty = new Label();
                empty.Text = "空表格或未检测到有效数据行。";
                empty.Padding = new Padding(20);
                return empty;
            }

            Panel root = new Panel();
            int activeIdx = 0;

            ToolStrip bar = new ToolStrip();
            bar.GripStyle = ToolStripGripStyle.Hidden;
            bar.BackColor = Color.FromArgb(248, 249, 250);

            ToolStripComboBox sheetPicker = new ToolStripComboBox();
            sheetPicker.DropDownStyle = ComboBoxStyle.DropDownList;
            foreach (TableSheet s in sheets) sheetPicker.Items.Add(s.Name);
            sheetPicker.SelectedIndex = 0;
            sheetPicker.Visible = sheets.Count > 1;

            ToolStripTextBox filterBox = new ToolStripTextBox();
            filterBox.Width = 170;
            filterBox.ToolTipText = "筛选行内容...";

            ToolStripLabel statLbl = new ToolStripLabel();
            ToolStripDropDownButton expBtn = new ToolStripDropDownButton("导出表格");
            expBtn.ForeColor = _accent;
            ToolStripMenuItem miXlsx = new ToolStripMenuItem("导出 Excel (.xlsx)");
            ToolStripMenuItem miCsv = new ToolStripMenuItem("导出 CSV (.csv UTF-8 BOM)");
            ToolStripMenuItem miSql = new ToolStripMenuItem("导出 SQL INSERT (.sql)");
            ToolStripMenuItem miMd = new ToolStripMenuItem("导出 Markdown 表格 (.md)");
            expBtn.DropDownItems.AddRange(new ToolStripItem[] { miXlsx, miCsv, miSql, miMd });

            bar.Items.Add(sheetPicker);
            bar.Items.Add(filterBox);
            bar.Items.Add(expBtn);
            bar.Items.Add(new ToolStripSeparator());
            bar.Items.Add(statLbl);

            DataGridView grid = new DataGridView();
            grid.Dock = DockStyle.Fill;
            grid.ReadOnly = true;
            grid.AllowUserToAddRows = false;
            grid.AllowUserToDeleteRows = false;
            grid.BackgroundColor = Color.White;
            grid.BorderStyle = BorderStyle.None;
            grid.AutoSizeColumnsMode = DataGridViewAutoSizeColumnsMode.DisplayedCells;
            grid.AlternatingRowsDefaultCellStyle.BackColor = Color.FromArgb(249, 250, 252);

            Action bindGrid = delegate
            {
                TableSheet sh = sheets[activeIdx];
                string kw = (filterBox.Text ?? "").Trim();
                grid.Columns.Clear();
                grid.Rows.Clear();
                int cols = Math.Max(sh.Headers.Count, sh.Rows.Count > 0 ? sh.Rows.Max(delegate(List<string> r) { return r.Count; }) : 0);
                for (int c = 0; c < cols; c++)
                {
                    string h = c < sh.Headers.Count && !string.IsNullOrWhiteSpace(sh.Headers[c]) ? sh.Headers[c] : ("列 " + (c + 1));
                    grid.Columns.Add("c" + c, h);
                }
                int shown = 0;
                foreach (List<string> r in sh.Rows)
                {
                    if (!string.IsNullOrEmpty(kw) && !r.Any(delegate(string cell) { return cell != null && cell.IndexOf(kw, StringComparison.OrdinalIgnoreCase) >= 0; }))
                        continue;
                    object[] vals = new object[cols];
                    for (int c = 0; c < cols; c++) vals[c] = c < r.Count ? r[c] : "";
                    grid.Rows.Add(vals);
                    shown++;
                    if (shown >= 5000) break;
                }
                statLbl.Text = string.Format("{0} 行 × {1} 列", shown, cols);
            };

            sheetPicker.SelectedIndexChanged += delegate { activeIdx = sheetPicker.SelectedIndex; bindGrid(); };
            filterBox.TextChanged += delegate { bindGrid(); };
            bindGrid();

            miXlsx.Click += delegate
            {
                using (SaveFileDialog sfd = new SaveFileDialog())
                {
                    sfd.FileName = Path.GetFileNameWithoutExtension(baseName) + ".xlsx";
                    sfd.Filter = "Excel (*.xlsx)|*.xlsx";
                    if (sfd.ShowDialog(this) == DialogResult.OK)
                    {
                        Win7Engine.WriteMultiSheetXlsx(sfd.FileName, sheets);
                        MessageBox.Show(this, "已导出 Excel：" + sfd.FileName, "完成", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    }
                }
            };
            miCsv.Click += delegate
            {
                using (SaveFileDialog sfd = new SaveFileDialog())
                {
                    sfd.FileName = Path.GetFileNameWithoutExtension(baseName) + ".csv";
                    sfd.Filter = "CSV (*.csv)|*.csv";
                    if (sfd.ShowDialog(this) == DialogResult.OK)
                    {
                        Win7Engine.WriteCsv(sfd.FileName, sheets[activeIdx]);
                        MessageBox.Show(this, "已导出 CSV：" + sfd.FileName, "完成", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    }
                }
            };
            miSql.Click += delegate
            {
                using (SaveFileDialog sfd = new SaveFileDialog())
                {
                    sfd.FileName = Path.GetFileNameWithoutExtension(baseName) + ".sql";
                    sfd.Filter = "SQL (*.sql)|*.sql";
                    if (sfd.ShowDialog(this) == DialogResult.OK)
                    {
                        TableSheet sh = sheets[activeIdx];
                        StringBuilder sql = new StringBuilder();
                        string tbl = Regex.Replace(Path.GetFileNameWithoutExtension(baseName), @"[^A-Za-z0-9_]", "_");
                        string colList = string.Join(", ", sh.Headers.Select(delegate(string h) { return "\"" + (h ?? "col").Replace("\"", "\"\"") + "\""; }).ToArray());
                        foreach (List<string> r in sh.Rows)
                        {
                            string vList = string.Join(", ", r.Select(delegate(string v) { return "'" + (v ?? "").Replace("'", "''") + "'"; }).ToArray());
                            sql.AppendFormat("INSERT INTO \"{0}\" ({1}) VALUES ({2});\r\n", tbl, colList, vList);
                        }
                        File.WriteAllText(sfd.FileName, sql.ToString(), new UTF8Encoding(false));
                        MessageBox.Show(this, "已导出 SQL：" + sfd.FileName, "完成", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    }
                }
            };
            miMd.Click += delegate
            {
                using (SaveFileDialog sfd = new SaveFileDialog())
                {
                    sfd.FileName = Path.GetFileNameWithoutExtension(baseName) + ".md";
                    sfd.Filter = "Markdown (*.md)|*.md";
                    if (sfd.ShowDialog(this) == DialogResult.OK)
                    {
                        TableSheet sh = sheets[activeIdx];
                        StringBuilder md = new StringBuilder();
                        md.AppendLine("| " + string.Join(" | ", sh.Headers.ToArray()) + " |");
                        md.AppendLine("| " + string.Join(" | ", sh.Headers.Select(delegate(string h) { return "---"; }).ToArray()) + " |");
                        foreach (List<string> r in sh.Rows) md.AppendLine("| " + string.Join(" | ", r.ToArray()) + " |");
                        File.WriteAllText(sfd.FileName, md.ToString(), new UTF8Encoding(false));
                        MessageBox.Show(this, "已导出 Markdown：" + sfd.FileName, "完成", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    }
                }
            };

            root.Controls.Add(grid);
            root.Controls.Add(bar);
            return root;
        }

        private Control BuildImageView(string imgPath)
        {
            Panel root = new Panel();
            Image origImg = Image.FromFile(imgPath);
            float zoom = 1.0f;

            ToolStrip bar = new ToolStrip();
            bar.GripStyle = ToolStripGripStyle.Hidden;
            bar.BackColor = Color.FromArgb(248, 249, 250);

            ToolStripLabel dimLbl = new ToolStripLabel(string.Format("{0} × {1} px", origImg.Width, origImg.Height));
            ToolStripButton btnZoomIn = new ToolStripButton("放大");
            ToolStripButton btnZoomOut = new ToolStripButton("缩小");
            ToolStripButton btnReset = new ToolStripButton("100%");
            ToolStripButton btnRot = new ToolStripButton("旋转 90°");
            ToolStripButton btnBg = new ToolStripButton("切换底色");
            ToolStripButton btnCopy = new ToolStripButton("复制图片");
            ToolStripDropDownButton btnSaveAs = new ToolStripDropDownButton("另存为");
            btnSaveAs.ForeColor = _accent;

            Panel scroll = new Panel();
            scroll.Dock = DockStyle.Fill;
            scroll.AutoScroll = true;
            scroll.BackColor = Color.FromArgb(240, 240, 240);

            PictureBox pb = new PictureBox();
            pb.SizeMode = PictureBoxSizeMode.Zoom;
            pb.Image = origImg;
            pb.Size = origImg.Size;
            scroll.Controls.Add(pb);

            Action applyZoom = delegate
            {
                pb.Size = new Size(Math.Max(24, (int)(pb.Image.Width * zoom)), Math.Max(24, (int)(pb.Image.Height * zoom)));
                dimLbl.Text = string.Format("{0} × {1} px ({2}%)", pb.Image.Width, pb.Image.Height, (int)(zoom * 100));
            };

            btnZoomIn.Click += delegate { zoom = Math.Min(6.0f, zoom * 1.25f); applyZoom(); };
            btnZoomOut.Click += delegate { zoom = Math.Max(0.1f, zoom / 1.25f); applyZoom(); };
            btnReset.Click += delegate { zoom = 1.0f; applyZoom(); };
            btnRot.Click += delegate { pb.Image.RotateFlip(RotateFlipType.Rotate90FlipNone); pb.Invalidate(); applyZoom(); };
            int bgMode = 0;
            btnBg.Click += delegate
            {
                bgMode = (bgMode + 1) % 3;
                scroll.BackColor = bgMode == 0 ? Color.FromArgb(240, 240, 240) : (bgMode == 1 ? Color.White : Color.FromArgb(30, 30, 30));
            };
            btnCopy.Click += delegate { Clipboard.SetImage(pb.Image); _statusLabel.Text = "已复制图像到剪贴板"; };

            foreach (string fmt in new string[] { "PNG", "JPEG", "BMP", "TIFF", "单页 PDF" })
            {
                string fCopy = fmt;
                ToolStripMenuItem mi = new ToolStripMenuItem("保存为 " + fCopy);
                mi.Click += delegate
                {
                    using (SaveFileDialog sfd = new SaveFileDialog())
                    {
                        string ext = fCopy == "单页 PDF" ? ".pdf" : ("." + fCopy.ToLowerInvariant().Replace("jpeg", "jpg"));
                        sfd.FileName = Path.GetFileNameWithoutExtension(imgPath) + ext;
                        sfd.Filter = fCopy + " (*" + ext + ")|*" + ext;
                        if (sfd.ShowDialog(this) == DialogResult.OK)
                        {
                            if (fCopy == "单页 PDF") Win7Engine.WriteImagesToPdf(new string[] { imgPath }, sfd.FileName);
                            else if (fCopy == "PNG") pb.Image.Save(sfd.FileName, ImageFormat.Png);
                            else if (fCopy == "JPEG") pb.Image.Save(sfd.FileName, ImageFormat.Jpeg);
                            else if (fCopy == "BMP") pb.Image.Save(sfd.FileName, ImageFormat.Bmp);
                            else pb.Image.Save(sfd.FileName, ImageFormat.Tiff);
                            MessageBox.Show(this, "已保存：" + sfd.FileName, "完成", MessageBoxButtons.OK, MessageBoxIcon.Information);
                        }
                    }
                };
                btnSaveAs.DropDownItems.Add(mi);
            }

            bar.Items.AddRange(new ToolStripItem[] { dimLbl, new ToolStripSeparator(), btnZoomIn, btnZoomOut, btnReset, btnRot, btnBg, btnCopy, new ToolStripSeparator(), btnSaveAs });
            root.Controls.Add(scroll);
            root.Controls.Add(bar);
            return root;
        }

        private Control BuildMarkdownView(string path)
        {
            string enc; bool tr;
            string raw = Win7Engine.ReadTextSmart(path, 2 * 1024 * 1024, out enc, out tr);
            Panel root = new Panel();
            ToolStrip bar = new ToolStrip();
            bar.GripStyle = ToolStripGripStyle.Hidden;
            bar.BackColor = Color.FromArgb(248, 249, 250);
            ToolStripButton expDocx = new ToolStripButton("导出为 Word (.docx)");
            expDocx.ForeColor = _accent;
            expDocx.Click += delegate
            {
                using (SaveFileDialog sfd = new SaveFileDialog())
                {
                    sfd.FileName = Path.GetFileNameWithoutExtension(path) + ".docx";
                    sfd.Filter = "Word (*.docx)|*.docx";
                    if (sfd.ShowDialog(this) == DialogResult.OK)
                    {
                        Win7Engine.WriteDocx(sfd.FileName, Path.GetFileNameWithoutExtension(path), raw.Split('\n'));
                        MessageBox.Show(this, "已导出 Word：" + sfd.FileName, "完成", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    }
                }
            };
            bar.Items.Add(new ToolStripLabel("Markdown 原生排版 · " + enc));
            bar.Items.Add(new ToolStripSeparator());
            bar.Items.Add(expDocx);

            RichTextBox rtb = new RichTextBox();
            rtb.Dock = DockStyle.Fill;
            rtb.ReadOnly = true;
            rtb.BorderStyle = BorderStyle.None;
            rtb.BackColor = Color.White;
            rtb.Font = new Font("Microsoft YaHei UI", 10f);

            foreach (string rawLine in raw.Replace("\r\n", "\n").Split('\n'))
            {
                string l = rawLine;
                if (l.StartsWith("# "))
                {
                    rtb.SelectionFont = new Font("Microsoft YaHei UI", 16f, FontStyle.Bold);
                    rtb.AppendText(l.Substring(2) + "\r\n");
                }
                else if (l.StartsWith("## "))
                {
                    rtb.SelectionFont = new Font("Microsoft YaHei UI", 13f, FontStyle.Bold);
                    rtb.AppendText(l.Substring(3) + "\r\n");
                }
                else if (l.StartsWith("### "))
                {
                    rtb.SelectionFont = new Font("Microsoft YaHei UI", 11f, FontStyle.Bold);
                    rtb.AppendText(l.Substring(4) + "\r\n");
                }
                else
                {
                    rtb.SelectionFont = new Font("Microsoft YaHei UI", 10f, FontStyle.Regular);
                    rtb.AppendText(l + "\r\n");
                }
            }
            rtb.SelectionStart = 0;

            root.Controls.Add(rtb);
            root.Controls.Add(bar);
            return root;
        }

        private Control BuildRtfView(string path)
        {
            RichTextBox rtb = new RichTextBox();
            rtb.ReadOnly = true;
            rtb.BorderStyle = BorderStyle.None;
            rtb.LoadFile(path, RichTextBoxStreamType.RichText);
            return rtb;
        }

        private Control BuildDocumentTextView(string text, string title)
        {
            RichTextBox rtb = new RichTextBox();
            rtb.ReadOnly = true;
            rtb.BorderStyle = BorderStyle.None;
            rtb.BackColor = Color.White;
            rtb.Font = new Font("Microsoft YaHei UI", 10.5f);
            rtb.Text = text ?? "";
            return rtb;
        }

        private Control BuildCodeTextView(string path, bool colorDiff)
        {
            string enc; bool tr;
            string text = Win7Engine.ReadTextSmart(path, 2 * 1024 * 1024, out enc, out tr);
            Panel root = new Panel();

            ToolStrip bar = new ToolStrip();
            bar.GripStyle = ToolStripGripStyle.Hidden;
            bar.BackColor = Color.FromArgb(248, 249, 250);
            ToolStripTextBox findBox = new ToolStripTextBox();
            findBox.Width = 180;
            ToolStripButton findBtn = new ToolStripButton("查找下一处");
            ToolStripButton copyBtn = new ToolStripButton("复制全文");
            bar.Items.Add(new ToolStripLabel("编码: " + enc + (tr ? " (已截断前 2 MB)" : "")));
            bar.Items.Add(new ToolStripSeparator());
            bar.Items.Add(findBox);
            bar.Items.Add(findBtn);
            bar.Items.Add(copyBtn);

            RichTextBox rtb = new RichTextBox();
            rtb.Dock = DockStyle.Fill;
            rtb.ReadOnly = true;
            rtb.BorderStyle = BorderStyle.None;
            rtb.Font = new Font("Consolas", 10f);
            rtb.WordWrap = false;
            rtb.BackColor = Color.White;

            if (colorDiff)
            {
                foreach (string line in text.Replace("\r\n", "\n").Split('\n'))
                {
                    if (line.StartsWith("+") && !line.StartsWith("+++")) rtb.SelectionColor = Color.FromArgb(16, 124, 16);
                    else if (line.StartsWith("-") && !line.StartsWith("---")) rtb.SelectionColor = Color.FromArgb(196, 43, 28);
                    else if (line.StartsWith("@@")) rtb.SelectionColor = _accent;
                    else rtb.SelectionColor = Color.FromArgb(36, 36, 36);
                    rtb.AppendText(line + "\r\n");
                }
            }
            else
            {
                rtb.Text = text;
            }

            int lastPos = 0;
            findBtn.Click += delegate
            {
                string q = findBox.Text ?? "";
                if (string.IsNullOrEmpty(q)) return;
                int pos = rtb.Text.IndexOf(q, lastPos, StringComparison.OrdinalIgnoreCase);
                if (pos < 0) pos = rtb.Text.IndexOf(q, 0, StringComparison.OrdinalIgnoreCase);
                if (pos >= 0) { rtb.Select(pos, q.Length); rtb.ScrollToCaret(); rtb.Focus(); lastPos = pos + q.Length; }
            };
            copyBtn.Click += delegate { if (!string.IsNullOrEmpty(rtb.Text)) Clipboard.SetText(rtb.Text); };

            root.Controls.Add(rtb);
            root.Controls.Add(bar);
            return root;
        }

        private Control BuildFontView(string fontPath)
        {
            Panel root = new Panel();
            root.AutoScroll = true;
            root.Padding = new Padding(24);
            root.BackColor = Color.White;

            PrivateFontCollection pfc = new PrivateFontCollection();
            pfc.AddFontFile(fontPath);
            FontFamily fam = pfc.Families[0];

            int y = 20;
            Label hdr = new Label();
            hdr.Text = "字体家族：" + fam.Name;
            hdr.Font = new Font("Microsoft YaHei UI", 13f, FontStyle.Bold);
            hdr.Location = new Point(24, y);
            hdr.AutoSize = true;
            root.Controls.Add(hdr);
            y += 38;

            string sample = "天地玄黄 宇宙洪荒 · The quick brown fox jumps over the lazy dog 0123456789";
            foreach (float sz in new float[] { 12f, 16f, 22f, 30f, 40f })
            {
                Label l = new Label();
                l.Text = sz + "pt  " + sample;
                l.Font = new Font(fam, sz, FontStyle.Regular);
                l.Location = new Point(24, y);
                l.AutoSize = true;
                root.Controls.Add(l);
                y += (int)(sz * 1.9f) + 12;
            }
            return root;
        }

        private Control BuildArchiveTreeView(string archivePath)
        {
            Panel root = new Panel();
            List<ArchiveItem> items = Win7Engine.ListZip(archivePath);

            ToolStrip bar = new ToolStrip();
            bar.GripStyle = ToolStripGripStyle.Hidden;
            bar.BackColor = Color.FromArgb(248, 249, 250);
            ToolStripLabel cntLbl = new ToolStripLabel("共 " + items.Count + " 项（双击条目直接预览）");
            ToolStripButton btnExtractSel = new ToolStripButton("提取选中文件…");
            ToolStripButton btnExtractAll = new ToolStripButton("全部解压（智能去套娃）…");
            btnExtractAll.ForeColor = _accent;
            bar.Items.AddRange(new ToolStripItem[] { cntLbl, new ToolStripSeparator(), btnExtractSel, btnExtractAll });

            TreeView tv = new TreeView();
            tv.Dock = DockStyle.Fill;
            tv.BorderStyle = BorderStyle.None;
            Dictionary<string, TreeNode> dirNodes = new Dictionary<string, TreeNode>(StringComparer.OrdinalIgnoreCase);

            foreach (ArchiveItem it in items)
            {
                string[] parts = it.Path.Trim('/').Split('/');
                TreeNodeCollection cur = tv.Nodes;
                string acc = "";
                for (int i = 0; i < parts.Length; i++)
                {
                    string seg = parts[i];
                    if (string.IsNullOrEmpty(seg)) continue;
                    acc = string.IsNullOrEmpty(acc) ? seg : (acc + "/" + seg);
                    bool isLeafFile = (i == parts.Length - 1) && !it.IsDirectory;
                    if (isLeafFile)
                    {
                        TreeNode fn = new TreeNode(seg + "  (" + Win7Engine.FormatBytes(it.UncompressedSize) + ")");
                        fn.Tag = it;
                        cur.Add(fn);
                    }
                    else
                    {
                        if (!dirNodes.ContainsKey(acc))
                        {
                            TreeNode dn = new TreeNode("📁 " + seg);
                            dirNodes[acc] = dn;
                            cur.Add(dn);
                        }
                        cur = dirNodes[acc].Nodes;
                    }
                }
            }
            if (tv.Nodes.Count <= 8) tv.ExpandAll();

            tv.NodeMouseDoubleClick += delegate(object s, TreeNodeMouseClickEventArgs e)
            {
                ArchiveItem it = e.Node != null ? e.Node.Tag as ArchiveItem : null;
                if (it == null || it.IsDirectory) return;
                byte[] data = Win7Engine.ExtractZipEntry(archivePath, it);
                string tmpDir = Path.Combine(Path.GetTempPath(), "ShorePrismExtract");
                Directory.CreateDirectory(tmpDir);
                string outF = Path.Combine(tmpDir, Path.GetFileName(it.Path));
                File.WriteAllBytes(outF, data);
                OpenPath(outF);
            };

            btnExtractSel.Click += delegate
            {
                ArchiveItem it = tv.SelectedNode != null ? tv.SelectedNode.Tag as ArchiveItem : null;
                if (it == null || it.IsDirectory)
                {
                    MessageBox.Show(this, "请先在目录树中选中一个文件条目。", "提示", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    return;
                }
                using (SaveFileDialog sfd = new SaveFileDialog())
                {
                    sfd.FileName = Path.GetFileName(it.Path);
                    if (sfd.ShowDialog(this) == DialogResult.OK)
                    {
                        File.WriteAllBytes(sfd.FileName, Win7Engine.ExtractZipEntry(archivePath, it));
                        MessageBox.Show(this, "已提取保存：" + sfd.FileName, "完成", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    }
                }
            };

            btnExtractAll.Click += delegate
            {
                using (FolderBrowserDialog fbd = new FolderBrowserDialog())
                {
                    fbd.Description = "选择解压目标文件夹";
                    if (fbd.ShowDialog(this) == DialogResult.OK && !string.IsNullOrEmpty(fbd.SelectedPath))
                    {
                        int n = Win7Engine.ExtractZipAll(archivePath, fbd.SelectedPath, true);
                        MessageBox.Show(this, "已成功解压 " + n + " 个文件到：\r\n" + fbd.SelectedPath, "解压完成", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    }
                }
            };

            root.Controls.Add(tv);
            root.Controls.Add(bar);
            return root;
        }

        private Control BuildFolderTreeView(string folderPath)
        {
            TreeView tv = new TreeView();
            tv.BorderStyle = BorderStyle.None;
            TreeNode rootNode = new TreeNode("📁 " + folderPath);
            tv.Nodes.Add(rootNode);
            PopulateDirNode(rootNode, folderPath, 0);
            rootNode.Expand();

            tv.NodeMouseDoubleClick += delegate(object s, TreeNodeMouseClickEventArgs e)
            {
                string f = e.Node != null ? e.Node.Tag as string : null;
                if (!string.IsNullOrEmpty(f) && File.Exists(f)) OpenPath(f);
            };
            return tv;
        }

        private static void PopulateDirNode(TreeNode parent, string dir, int depth)
        {
            if (depth > 3) return;
            try
            {
                foreach (string d in Directory.GetDirectories(dir).Take(200))
                {
                    TreeNode dn = new TreeNode("📁 " + Path.GetFileName(d));
                    parent.Nodes.Add(dn);
                    PopulateDirNode(dn, d, depth + 1);
                }
                foreach (string f in Directory.GetFiles(dir).Take(400))
                {
                    FileInfo fi = new FileInfo(f);
                    TreeNode fn = new TreeNode(Path.GetFileName(f) + "  (" + Win7Engine.FormatBytes(fi.Length) + ")");
                    fn.Tag = f;
                    parent.Nodes.Add(fn);
                }
            }
            catch { }
        }

        private Control BuildHexView(FileMetaInfo meta)
        {
            Panel root = new Panel();
            long pageRow = 0;
            const int pageSize = 128;

            ToolStrip bar = new ToolStrip();
            bar.GripStyle = ToolStripGripStyle.Hidden;
            bar.BackColor = Color.FromArgb(248, 249, 250);
            ToolStripButton prevBtn = new ToolStripButton("◀ 上一页");
            ToolStripButton nextBtn = new ToolStripButton("下一页 ▶");
            ToolStripButton peBtn = new ToolStripButton("PE 区段头分析");
            ToolStripLabel posLbl = new ToolStripLabel();
            bar.Items.AddRange(new ToolStripItem[] { prevBtn, nextBtn, new ToolStripSeparator(), peBtn, new ToolStripSeparator(), posLbl });

            TextBox hexBox = new TextBox();
            hexBox.Dock = DockStyle.Fill;
            hexBox.Multiline = true;
            hexBox.ReadOnly = true;
            hexBox.BorderStyle = BorderStyle.None;
            hexBox.Font = new Font("Consolas", 9.5f);
            hexBox.ScrollBars = ScrollBars.Both;
            hexBox.WordWrap = false;
            hexBox.BackColor = Color.White;

            Action loadPage = delegate
            {
                long totalSz;
                hexBox.Text = Win7Engine.RenderHexPage(meta.Path, pageRow, pageSize, out totalSz);
                posLbl.Text = string.Format("偏移 0x{0:X} / 总计 {1}", pageRow * 16L, Win7Engine.FormatBytes(totalSz));
            };
            prevBtn.Click += delegate { if (pageRow >= pageSize) { pageRow -= pageSize; loadPage(); } };
            nextBtn.Click += delegate { if ((pageRow + pageSize) * 16L < meta.Size) { pageRow += pageSize; loadPage(); } };
            peBtn.Click += delegate { hexBox.Text = Win7Engine.AnalyzePeHeader(meta.Path); };
            loadPage();

            root.Controls.Add(hexBox);
            root.Controls.Add(bar);
            return root;
        }

        private Control BuildVaultView(string vaultPath)
        {
            Panel p = new Panel();
            p.Padding = new Padding(28);
            Label l = new Label();
            l.Text = "加密保险库 (.spvault)：" + Path.GetFileName(vaultPath);
            l.Font = new Font("Microsoft YaHei UI", 12f, FontStyle.Bold);
            l.Location = new Point(28, 28);
            l.AutoSize = true;

            TextBox pw = new TextBox();
            pw.UseSystemPasswordChar = true;
            pw.Bounds = new Rectangle(28, 68, 280, 26);

            Button btn = MakeAccentBtn("解密并打开", 120);
            btn.Location = new Point(318, 65);
            btn.Click += delegate
            {
                try
                {
                    string outDir = Path.Combine(Path.GetTempPath(), "ShorePrismVaultDec");
                    string file = Win7Engine.DecryptVaultFile(vaultPath, outDir, pw.Text);
                    OpenPath(file);
                }
                catch (Exception ex)
                {
                    MessageBox.Show(this, ex.Message, "解密失败", MessageBoxButtons.OK, MessageBoxIcon.Error);
                }
            };

            p.Controls.AddRange(new Control[] { l, pw, btn });
            return p;
        }

        // MARK: Offline Desktop Toolbox Page

        private Panel BuildToolsPage()
        {
            Panel root = new Panel();
            root.Padding = new Padding(24);
            root.AutoScroll = true;

            Label h1 = new Label();
            h1.Text = "本地离线工具箱";
            h1.Font = new Font("Microsoft YaHei UI", 15f, FontStyle.Bold);
            h1.Location = new Point(24, 18);
            h1.AutoSize = true;
            root.Controls.Add(h1);

            int y = 58;
            // Card 1: PDF Tools
            Panel c1 = MakeToolCard("1. PDF 离线转换（转 Excel / CSV / Word / 图片合成 PDF）", 24, y, 780, 86);
            Button bPdfXls = MakeAccentBtn("PDF 转 Excel (含自检)", 170);
            bPdfXls.Location = new Point(14, 38);
            bPdfXls.Click += delegate
            {
                using (OpenFileDialog ofd = new OpenFileDialog())
                {
                    ofd.Filter = "PDF 文件 (*.pdf)|*.pdf";
                    if (ofd.ShowDialog(this) == DialogResult.OK)
                    {
                        using (SaveFileDialog sfd = new SaveFileDialog())
                        {
                            sfd.FileName = Path.GetFileNameWithoutExtension(ofd.FileName) + ".xlsx";
                            sfd.Filter = "Excel (*.xlsx)|*.xlsx|CSV (*.csv)|*.csv";
                            if (sfd.ShowDialog(this) == DialogResult.OK)
                            {
                                List<TableSheet> sh;
                                PdfAuditReport rep = Win7Engine.ConvertPdfToExcelOrCsv(ofd.FileName, sfd.FileName, false, out sh);
                                ShowPdfAuditDialog(rep, sfd.FileName);
                            }
                        }
                    }
                }
            };
            Button bImgPdf = MakeFlatBtn("多张图片合成 PDF", 150);
            bImgPdf.Location = new Point(194, 38);
            bImgPdf.Click += delegate
            {
                using (OpenFileDialog ofd = new OpenFileDialog())
                {
                    ofd.Multiselect = true;
                    ofd.Filter = "图像 (*.png;*.jpg;*.jpeg;*.bmp)|*.png;*.jpg;*.jpeg;*.bmp";
                    if (ofd.ShowDialog(this) == DialogResult.OK && ofd.FileNames.Length > 0)
                    {
                        using (SaveFileDialog sfd = new SaveFileDialog())
                        {
                            sfd.FileName = "merged_images.pdf";
                            sfd.Filter = "PDF (*.pdf)|*.pdf";
                            if (sfd.ShowDialog(this) == DialogResult.OK)
                            {
                                Win7Engine.WriteImagesToPdf(ofd.FileNames, sfd.FileName);
                                MessageBox.Show(this, "已合成 PDF：" + sfd.FileName, "完成", MessageBoxButtons.OK, MessageBoxIcon.Information);
                            }
                        }
                    }
                }
            };
            c1.Controls.AddRange(new Control[] { bPdfXls, bImgPdf });
            root.Controls.Add(c1);
            y += 98;

            // Card 2: Archive & Encoding
            Panel c2 = MakeToolCard("2. 压缩打包、智能解压与中文编码转换（GB18030 ↔ UTF-8）", 24, y, 780, 86);
            Button bPack = MakeFlatBtn("打包文件为 ZIP", 136);
            bPack.Location = new Point(14, 38);
            bPack.Click += delegate
            {
                using (OpenFileDialog ofd = new OpenFileDialog())
                {
                    ofd.Multiselect = true;
                    if (ofd.ShowDialog(this) == DialogResult.OK && ofd.FileNames.Length > 0)
                    {
                        using (SaveFileDialog sfd = new SaveFileDialog())
                        {
                            sfd.FileName = "archive.zip";
                            sfd.Filter = "ZIP (*.zip)|*.zip";
                            if (sfd.ShowDialog(this) == DialogResult.OK)
                            {
                                List<KeyValuePair<string, byte[]>> list = new List<KeyValuePair<string, byte[]>>();
                                foreach (string f in ofd.FileNames) list.Add(new KeyValuePair<string, byte[]>(Path.GetFileName(f), File.ReadAllBytes(f)));
                                Win7Engine.CreateZipFromEntries(sfd.FileName, list);
                                MessageBox.Show(this, "已打包 ZIP：" + sfd.FileName, "完成", MessageBoxButtons.OK, MessageBoxIcon.Information);
                            }
                        }
                    }
                }
            };
            Button bUnzip = MakeFlatBtn("解压 ZIP (去套娃)", 148);
            bUnzip.Location = new Point(160, 38);
            bUnzip.Click += delegate
            {
                using (OpenFileDialog ofd = new OpenFileDialog())
                {
                    ofd.Filter = "ZIP (*.zip)|*.zip";
                    if (ofd.ShowDialog(this) == DialogResult.OK)
                    {
                        using (FolderBrowserDialog fbd = new FolderBrowserDialog())
                        {
                            if (fbd.ShowDialog(this) == DialogResult.OK)
                            {
                                int cnt = Win7Engine.ExtractZipAll(ofd.FileName, fbd.SelectedPath, true);
                                MessageBox.Show(this, "已解压 " + cnt + " 个文件。", "完成", MessageBoxButtons.OK, MessageBoxIcon.Information);
                            }
                        }
                    }
                }
            };
            Button bUtf8 = MakeFlatBtn("文本转 UTF-8 保存", 148);
            bUtf8.Location = new Point(318, 38);
            bUtf8.Click += delegate
            {
                using (OpenFileDialog ofd = new OpenFileDialog())
                {
                    if (ofd.ShowDialog(this) == DialogResult.OK)
                    {
                        string enc; bool tr;
                        string t = Win7Engine.ReadTextSmart(ofd.FileName, 32 * 1024 * 1024, out enc, out tr);
                        using (SaveFileDialog sfd = new SaveFileDialog())
                        {
                            sfd.FileName = Path.GetFileNameWithoutExtension(ofd.FileName) + "_utf8" + Path.GetExtension(ofd.FileName);
                            if (sfd.ShowDialog(this) == DialogResult.OK)
                            {
                                File.WriteAllText(sfd.FileName, t, new UTF8Encoding(false));
                                MessageBox.Show(this, "已由 " + enc + " 转为 UTF-8 保存。", "完成", MessageBoxButtons.OK, MessageBoxIcon.Information);
                            }
                        }
                    }
                }
            };
            c2.Controls.AddRange(new Control[] { bPack, bUnzip, bUtf8 });
            root.Controls.Add(c2);
            y += 98;

            // Card 3: Hash & Expected Checksum Verification
            Panel c3 = MakeToolCard("3. 哈希计算与预期值实时核验（SHA-256 / SHA-512 / MD5）", 24, y, 780, 124);
            TextBox hashOut = new TextBox();
            hashOut.ReadOnly = true;
            hashOut.Font = new Font("Consolas", 9f);
            hashOut.Bounds = new Rectangle(154, 41, 610, 24);
            TextBox expHash = new TextBox();
            expHash.Font = new Font("Consolas", 9f);
            expHash.Bounds = new Rectangle(154, 78, 460, 24);
            Label matchLbl = new Label();
            matchLbl.Text = "粘贴预期哈希自动比对";
            matchLbl.Location = new Point(622, 81);
            matchLbl.AutoSize = true;

            Button bHash = MakeFlatBtn("选择文件计算", 130);
            bHash.Location = new Point(14, 38);
            bHash.Click += delegate
            {
                using (OpenFileDialog ofd = new OpenFileDialog())
                {
                    if (ofd.ShowDialog(this) == DialogResult.OK)
                    {
                        hashOut.Text = Win7Engine.ComputeHashHex(ofd.FileName, "SHA-256");
                    }
                }
            };
            Action checkHash = delegate
            {
                string a = (hashOut.Text ?? "").Trim().ToLowerInvariant();
                string b = (expHash.Text ?? "").Trim().ToLowerInvariant();
                if (string.IsNullOrEmpty(a) || string.IsNullOrEmpty(b)) { matchLbl.Text = "粘贴预期哈希自动比对"; matchLbl.ForeColor = Color.Gray; return; }
                if (a == b) { matchLbl.Text = "✓ 校验完全一致"; matchLbl.ForeColor = Color.ForestGreen; }
                else { matchLbl.Text = "✗ 哈希值不匹配"; matchLbl.ForeColor = Color.Firebrick; }
            };
            hashOut.TextChanged += delegate { checkHash(); };
            expHash.TextChanged += delegate { checkHash(); };
            c3.Controls.AddRange(new Control[] { bHash, hashOut, expHash, matchLbl });
            root.Controls.Add(c3);
            y += 136;

            // Card 4: Encryption Vault & Two-File Diff
            Panel c4 = MakeToolCard("4. 文件加密保险库 (.spvault) 与双文件逐行对比 (Diff)", 24, y, 780, 86);
            Button bEnc = MakeFlatBtn("AES-256 加密文件", 150);
            bEnc.Location = new Point(14, 38);
            bEnc.Click += delegate
            {
                using (OpenFileDialog ofd = new OpenFileDialog())
                {
                    if (ofd.ShowDialog(this) == DialogResult.OK)
                    {
                        string pw = PromptPassword("设置加密口令");
                        if (string.IsNullOrEmpty(pw)) return;
                        using (SaveFileDialog sfd = new SaveFileDialog())
                        {
                            sfd.FileName = Path.GetFileName(ofd.FileName) + ".spvault";
                            sfd.Filter = "ShorePrism Vault (*.spvault)|*.spvault";
                            if (sfd.ShowDialog(this) == DialogResult.OK)
                            {
                                Win7Engine.EncryptVaultFile(ofd.FileName, sfd.FileName, pw);
                                MessageBox.Show(this, "加密成功：" + sfd.FileName, "完成", MessageBoxButtons.OK, MessageBoxIcon.Information);
                            }
                        }
                    }
                }
            };
            Button bDiff = MakeFlatBtn("选择两份文件对比 Diff", 174);
            bDiff.Location = new Point(174, 38);
            bDiff.Click += delegate
            {
                using (OpenFileDialog o1 = new OpenFileDialog())
                using (OpenFileDialog o2 = new OpenFileDialog())
                {
                    o1.Title = "选择文件 A（旧版本）";
                    o2.Title = "选择文件 B（新版本）";
                    if (o1.ShowDialog(this) == DialogResult.OK && o2.ShowDialog(this) == DialogResult.OK)
                    {
                        string e1, e2; bool t1, t2;
                        List<DiffLine> diff = Win7Engine.ComputeLineDiff(
                            Win7Engine.ReadTextSmart(o1.FileName, 2 * 1024 * 1024, out e1, out t1),
                            Win7Engine.ReadTextSmart(o2.FileName, 2 * 1024 * 1024, out e2, out t2));
                        StringBuilder sb = new StringBuilder();
                        sb.AppendLine("--- " + o1.FileName);
                        sb.AppendLine("+++ " + o2.FileName);
                        foreach (DiffLine dl in diff) sb.AppendLine(dl.Kind + dl.Text);
                        string tmpDiff = Path.Combine(Path.GetTempPath(), "diff_" + DateTime.Now.ToString("HHmmss") + ".diff");
                        File.WriteAllText(tmpDiff, sb.ToString(), new UTF8Encoding(false));
                        OpenPath(tmpDiff);
                    }
                }
            };
            c4.Controls.AddRange(new Control[] { bEnc, bDiff });
            root.Controls.Add(c4);

            return root;
        }

        private Panel MakeToolCard(string title, int x, int y, int w, int h)
        {
            Panel p = new Panel();
            p.BackColor = Color.White;
            p.BorderStyle = BorderStyle.FixedSingle;
            p.Bounds = new Rectangle(x, y, w, h);
            Label l = new Label();
            l.Text = title;
            l.Font = new Font("Microsoft YaHei UI", 10f, FontStyle.Bold);
            l.Location = new Point(14, 10);
            l.AutoSize = true;
            p.Controls.Add(l);
            return p;
        }

        private string PromptPassword(string title)
        {
            Form d = new Form();
            d.Text = title;
            d.FormBorderStyle = FormBorderStyle.FixedDialog;
            d.StartPosition = FormStartPosition.CenterParent;
            d.ClientSize = new Size(340, 110);
            d.MaximizeBox = false; d.MinimizeBox = false;
            TextBox tb = new TextBox();
            tb.UseSystemPasswordChar = true;
            tb.Bounds = new Rectangle(16, 18, 308, 26);
            Button ok = MakeAccentBtn("确定", 86);
            ok.Location = new Point(144, 62);
            ok.DialogResult = DialogResult.OK;
            Button cancel = MakeFlatBtn("取消", 86);
            cancel.Location = new Point(238, 62);
            cancel.DialogResult = DialogResult.Cancel;
            d.Controls.AddRange(new Control[] { tb, ok, cancel });
            d.AcceptButton = ok;
            return d.ShowDialog(this) == DialogResult.OK ? tb.Text : "";
        }

        // MARK: Settings & Update Check Page

        private Panel BuildSettingsPage()
        {
            Panel root = new Panel();
            root.Padding = new Padding(28);

            Label h1 = new Label();
            h1.Text = "设置与版本";
            h1.Font = new Font("Microsoft YaHei UI", 15f, FontStyle.Bold);
            h1.Location = new Point(28, 22);
            h1.AutoSize = true;
            root.Controls.Add(h1);

            Panel card = MakeToolCard("版本与更新", 28, 68, 680, 130);
            Label info = new Label();
            info.Text = "当前版本：ShorePrism v" + Win7Engine.AppVersion + "（Windows 7 / 32位 x86 兼容版）\r\n所有文件解析与转换均在本地离线执行，不上传任何文件内容。";
            info.Location = new Point(14, 38);
            info.AutoSize = true;
            Label updRes = new Label();
            updRes.Location = new Point(140, 86);
            updRes.AutoSize = true;
            updRes.ForeColor = Color.FromArgb(90, 90, 90);

            Button chkBtn = MakeAccentBtn("检查更新", 112);
            chkBtn.Location = new Point(14, 80);
            chkBtn.Click += delegate
            {
                updRes.Text = "正在连接 GitHub Releases...";
                ThreadPool.QueueUserWorkItem(delegate
                {
                    string msg;
                    try
                    {
                        using (WebClient wc = new WebClient())
                        {
                            wc.Headers.Add("User-Agent", "ShorePrism-Win7/" + Win7Engine.AppVersion);
                            string json = wc.DownloadString("https://api.github.com/repos/" + Win7Engine.UpdateRepo + "/releases/latest");
                            Match m = Regex.Match(json, "\"tag_name\"\\s*:\\s*\"([^\"]+)\"");
                            string tag = m.Success ? m.Groups[1].Value.TrimStart('v', 'V') : Win7Engine.AppVersion;
                            if (tag != Win7Engine.AppVersion)
                                msg = "发现新版本 v" + tag + "，请前往 GitHub Releases 下载 ShorePrism-Setup-Win7-x86.exe";
                            else
                                msg = "已是最新版本 (v" + Win7Engine.AppVersion + ")";
                        }
                    }
                    catch (Exception ex) { msg = "检查失败：" + ex.Message; }
                    BeginInvoke((MethodInvoker)delegate { updRes.Text = msg; });
                });
            };
            card.Controls.AddRange(new Control[] { info, chkBtn, updRes });
            root.Controls.Add(card);

            return root;
        }
    }

    internal static class Win7AppProgram
    {
        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        [STAThread]
        private static void Main(string[] args)
        {
            try { SetProcessDPIAware(); } catch { }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new MainForm(args));
        }
    }
}
