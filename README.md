# ShorePrism for Windows (v2.4.1)

面向 Windows 11 / 10 的本地全格式文件查看与离线工具箱，采用 **WinUI 3 (Fluent 2 / Windows App SDK 1.8)** 界面层 + **Swift 6.4 原生动态库 (`MarkViewWinCore.dll`)** 双引擎架构，提供双击直装的 **`ShorePrism-Setup-x64.exe`（64 位）、`ShorePrism-Setup-x86.exe`（32 位）与 `ShorePrism-Setup-arm64.exe` 单文件图形安装程序**（内置系统级 `LZMS` 固实压缩与 `SHA-256` 校验，无需目标电脑预先安装任何运行库）。

所有文件解析、PDF 转换、表格处理、数据库查询、压缩解压、哈希校验与流式加密均在本地离线完成，不上传任何文件内容。

---

## 架构概览

```text
ShorePrismWin/
├── MarkViewWinCore/                 # Swift 6.4 原生解析内核 (编译为 MarkViewWinCore.dll)
│   ├── Package.swift
│   └── Sources/
│       ├── MarkViewWinCore/
│       │   ├── MappedFile.swift            # Win32 CreateFileMappingW / MapViewOfFile 零拷贝内存映射
│       │   ├── FileSniffer.swift           # 魔数头 + 扩展名 + 文本编码三层格式识别与原生路由
│       │   ├── PureSwiftInflate.swift      # 零外部依赖 RFC-1951 / 1952 DEFLATE & GZIP 解压
│       │   ├── ArchiveInspector.swift      # ZIP/ZIP64 (含 GB18030 中文文件名)、TAR、GZIP、7z、RAR 免解压索引
│       │   ├── OfficeInspector.swift       # DOCX/XLSX/PPTX 与 ODT/ODS/ODP 原生解析
│       │   ├── EPUBInspector.swift         # EPUB OPF/NCX 章节目录提取
│       │   ├── EmailInspector.swift        # EML RFC-822 / RFC-2047 邮件与附件头解析
│       │   ├── NotebookInspector.swift     # Jupyter Notebook (.ipynb) 单元格与输出解析
│       │   ├── StructuredDataParser.swift  # CSV / TSV / JSONL 流式表格解析
│       │   ├── SVGDocumentParser.swift     # SVG 视图框、节点统计与安全脚本扫描
│       │   ├── HexEngine.swift             # 大文件分页十六进制 + 数据类型检查器
│       │   ├── BinaryDisassembler.swift    # PE / ELF / Mach-O / WASM 区段分析与 ARM64 / x86_64 反汇编
│       │   ├── PostQuantumPrimitives.swift # NIST FIPS 202 Keccak-1600 / SHA3-256 与 Threefish-1024
│       │   ├── WinFolderScanner.swift      # 本地目录树快速扫描
│       │   └── CBridge.swift               # 21 个 @_cdecl C ABI 导出接口供 C# P/Invoke 调用
│       └── MarkViewWinBench/               # 14 项内核基准与正确性自检套件
├── ShorePrismApp/                   # WinUI 3 (.NET 10) Fluent 2 桌面应用
│   ├── MainWindow.xaml(.cs)         # 官方 TitleBar + 单层扁平 NavigationView + 上下文感知 CommandBar
│   ├── Services/
│   │   ├── SwiftCoreBridge.cs              # MarkViewWinCore.dll C ABI P/Invoke 封装
│   │   ├── DesktopDocumentEngine.cs        # PDF 转 Excel(含四维自检+OCR抽样)/Word/MD/图片、无损合并拆分、LCS Diff
│   │   ├── DesktopCryptoVault.cs           # .spvault (PBKDF2-SHA512 + 密钥文件 + AES-256-GCM 1MB 流式分块加解密)
│   │   ├── AutoUpdateService.cs            # GitHub Releases 架构自适应更新检查、SHA-256 完整性校验与原地热更新重启
│   │   ├── NativeFileDialog.cs             # Win32 IFileOpenDialog COM 原生文件/目录选择器（兼容标准与管理员权限）
│   │   └── RecentFilesService.cs           # 本地最近打开记录
│   ├── Views/                       # 纯 WinUI 3 原生视图层（无旧版 Pivot，无硬编码颜色）
│   │   ├── PdfNativeView.cs                # Windows.Data.Pdf 阅读、书签目录/缩略图、Ctrl+F 全文搜索、离线 OCR
│   │   ├── PdfAuditDialog.cs               # PDF 转表格四维质量检测报告 + OCR 抽样核验 + 纯 OCR 重转
│   │   ├── NativeTableView.cs              # 交互式表格（筛选、数值感知排序、列统计、导出 Excel/CSV/JSON/MD/SQL）
│   │   ├── MarkdownNativeView.cs           # 纯 WinUI 3 原生 Markdown 阅读器（代码块复制、内嵌交互表格、导出 Word）
│   │   ├── SqliteNativeView.cs             # SQLite 3 数据表/视图浏览与只读 SQL 控制台
│   │   ├── FontNativeView.cs               # TrueType / OpenType (name/maxp) 原生字体标本瀑布预览
│   │   ├── ImageMediaNativeView.cs         # 原生图像工作台（缩放、90°旋转、画布底色、离线 OCR、转格式/PDF）与音视频
│   │   ├── ArchiveAndFolderView.cs         # 原生 TreeView 层级目录树、免解压点击预览与单文件提取保存
│   │   ├── SourceAndStructuredView.cs      # 带行号源码、JSON 折叠树、彩色 Diff、字幕表、X.509 证书/JWT、RTF、Office/EPUB
│   │   ├── VaultNativeView.cs              # .spvault 在线解密与 .mvenc 容器头检查
│   │   ├── HexAndDisasmView.cs             # SelectorBar 十六进制 / 反汇编 / 区段结构 / 字符串提取
│   │   ├── ToolsView.cs                    # 桌面工具箱（PDF 转换合并拆分、压缩解压、图片表格编码转换、保险库、哈希比对、双文件对比）
│   │   └── WebSandboxView.cs               # 按需加载、关闭即销毁的离线 WebView2 兜底引擎
│   └── Resources/WebSandbox/        # 内置离线兜底静态资源
├── installer/                       # Windows 原生图形化单文件安装向导与卸载程序
│   ├── ShorePrismSetup.cs                  # LZMS 固实自解压图形化安装/静默热升级程序
│   └── ShorePrismUninstall.cs              # 系统「已安装的应用」标准卸载程序 (Uninstall.exe)
├── build.ps1                        # 一键编译并运行 ARM64 / x64 Swift 内核测试与裁剪发布
└── package-portable.ps1             # 一键裁剪打包，输出 Setup 单文件安装器与绿色便携包
```

---

## 核心功能

1. **全格式纯原生查看（日常格式零 WebView2 进程驻留）**
   - **PDF 文档**：目录书签（TOC）与缩略图侧栏、密码解锁、`Ctrl+F` 全文搜索跳转、缩放与 90° 旋转、单页离线 OCR。
   - **办公与电子书**：`.docx` / `.odt`、`.xlsx` / `.ods`（多 Sheet `SelectorBar` + 交互表格）、`.pptx` / `.odp`、`.rtf`、`.epub`、`.eml`、Markdown（`.md`）。
   - **表格与数据库**：CSV / TSV / JSONL 与 **SQLite 3**（表结构 DDL、只读 SQL 控制台、一键导出 `.xlsx` / `.csv` / `.json` / `.md` / `.sql`）。
   - **开发、配置与安全格式**：带行号源码（`Ctrl+F` 上下匹配跳转）、JSON 折叠树与格式化、`.diff`/`.patch` 彩色补丁、`.srt`/`.vtt`/`.lrc` 字幕表、`.pem`/`.crt`/`.cer` 数字证书与 `.jwt` 令牌解析、`.svg` DOM 检查器、`.ipynb` 笔记本。
   - **图像、音视频与字体**：图片缩放/旋转/底色切换/一键离线 OCR/另存为 PNG·JPEG·BMP·TIFF·PDF；原生 `MediaPlayerElement` 音视频播放；`.ttf`/`.otf`/`.ttc` 字体标本预览。
   - **归档与二进制分析**：ZIP/ZIP64、TAR/GZ、7z、RAR 原生 `TreeView` 免解压预览与单文件提取；`mmap` 分页 Hex、数据类型检查器、PE/ELF/Mach-O/WASM 区段与 ARM64/x86_64 反汇编。
2. **原生桌面工具箱**
   - **PDF 转换与处理**：双引擎 **PDF 转 Excel (`.xlsx` 合并或按页分表) / CSV**（文字层精确坐标优先 + 扫描件自动 Windows 离线 OCR 回退，完成后弹出**四维质量自检报告**并支持**一键 OCR 抽样核验**）、PDF 转 Word (`.docx`) / Markdown / PNG / JPEG、**多份 PDF 与图片混合无损合并**、**按页码无损拆分 / 移除密码**、**150 DPI 压缩瘦身**。
   - **压缩与解压**：创建标准 UTF-8 ZIP；解压常见归档并支持智能消除双层同名套娃目录。
   - **图片、表格与文本编码转换**：批量图片格式互转、CSV/TSV/JSONL 转 Excel、文本编码互转（UTF-8 / UTF-8 BOM / GB18030 / UTF-16LE）、JSON 格式化。
   - **加密保险库 (`.spvault`)**：PBKDF2-SHA512（200,000 轮）+ 可选任意密钥文件 + AES-256-GCM 1 MB 流式分块加密与解密。
   - **哈希校验与双文件对比**：SHA-256 / SHA3-256 / MD5 计算、一键复制与**粘贴预期哈希自动比对**；本地 LCS **双文件逐行差异对比**与 `.diff` 导出。
3. **快捷体验**
   - **`Ctrl+V` 剪贴板直开**：直接粘贴截图、资源管理器复制的文件/目录、JSON/CSV/Markdown/代码文本并在对应原生视图中打开。
   - **严格上下文按钮显隐**：遵循 `microsoft-ui-xaml` WinUI 3 规范，当前场景不适用的按钮一律自动隐藏。

---

## 本地编译与打包

### 环境要求
- Windows 11（ARM64 或 x64）
- Visual Studio 2022 Build Tools（含 `VC.Tools.ARM64`、`VC.Tools.x86.x64`、`Windows 11 SDK 10.0.26100`）
- Swift 6.4 Toolchain for Windows
- .NET 10 SDK

### 一键编译与自检
```powershell
# 同时编译 ARM64 与 x64（含 Swift 内核 14 项基准自检）
.\build.ps1 -Arch All

# 仅编译单一架构
.\build.ps1 -Arch x64
.\build.ps1 -Arch ARM64
```

### 一键生成单文件安装程序与便携包
```powershell
.\package-portable.ps1 -Arch All
```
输出产物位于 `dist\`：
- `dist\ShorePrism-Setup-x64.exe`（Windows x64 64 位单文件图形安装程序）
- `dist\ShorePrism-Setup-x86.exe`（Windows x86 32 位单文件图形安装程序）
- `dist\ShorePrism-Setup-arm64.exe`（Windows ARM64 原生单文件图形安装程序）
- `dist\ShorePrism-win-x64-portable.zip` / `ShorePrism-win-x86-portable.zip` / `ShorePrism-win-arm64-portable.zip`（免安装绿色便携包）
