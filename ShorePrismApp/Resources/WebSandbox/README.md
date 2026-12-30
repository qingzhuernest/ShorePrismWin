# Preview · 本地文件预览、编辑与转换

在浏览器中本地预览、编辑和转换常见文件。无构建步骤，文件内容与口令不会上传到服务器。

- **在线地址**：[https://viewer-m11.pages.dev/](https://viewer-m11.pages.dev/)
- **运行形态**：零构建模块化纯静态网页，支持 `https://` / PWA 离线安装与本地 `file://` 直接运行

---

## 主要特性

- **纯本地处理**：文件解析、文档排版、PDF 校对与转换、音视频处理、图像批处理和加解密均在浏览器内存与 Web Worker 中完成。
- **按需加载与离线缓存**：PDF 渲染、FFmpeg、OCR、归档解包与抗量子密码组件在首次使用时按需加载，之后由 Service Worker 缓存供离线使用。
- **四态主题与双语界面**：支持 **自动（跟随系统）/ 亮色 / 纸张 / 暗色** 四种外观模式及 **中文 / English** 实时切换，默认保留系统首选字体（兼容移动端自定义衬线字体）。
- **大文件与流式管线**：`Blob.slice` 分块读取，支持 ZIP64 尾部目录秒开、Worker 流式 CSV 解析（至 512 MB）、长文本/代码虚拟滚动与大文件流式直写磁盘。
- **抗量子加密与可读二进制检视**：内置 NIST FIPS 203/204（`X-Wing`、`ML-KEM-768/1024`、`ML-DSA-65/87`）与 `.mvenc` 容器工作台，以及带香农熵缩略图、内联 UTF-8 中文、字符串提取、内嵌文件剥离与 WASM/ARM64/x86_64 反汇编的 4 标签 Hex 检视器。

---

## 格式支持

| 类别 | 支持扩展名 | 主要功能 |
| :--- | :--- | :--- |
| **PDF 文档** | `.pdf` | 原生 / PDF.js 画布双阅读模式、按坐标排版复原转 Word（含左右分栏自动+手动校对）、转 Excel / CSV / 图片、合并拆分、重排旋转、水印、AES-256 加解密与 OCR |
| **Office 与国产办公** | `.docx` `.doc` `.xlsx` `.xlsm` `.xlsb` `.xls` `.pptx` `.ppsx` `.ppt` `.pps` `.rtf` `.wps` `.et` `.dps` `.ofd` `.odt` `.ods` `.odp` `.pages` `.numbers` `.key` | 高保真排版渲染、目录联动、多工作表切换、加密 OLE2 检测、导出与打印 |
| **电子书与学术排版** | `.epub` `.mobi` `.azw` `.prc` `.fb2` `.cbz` `.md` `.tex` `.latex` `.rst` `.adoc` `.org` `.bib` `.xmind` `.mm` | 章节目录联动、Markdown 阅读 / 双栏 / 编辑 / 源码四模式与公式渲染、语音朗读、专注阅读 |
| **数据、数据库与科学格式** | `.csv` `.tsv` `.json` `.jsonl` `.xml` `.yaml` `.yml` `.toml` `.ini` `.env` `.har` `.geojson` `.gpx` `.kml` `.parquet` `.ipynb` `.sqlite` `.db` `.npy` `.safetensors` `.plist` | 流式 CSV 解析、虚拟滚动表格与统计图表、SQLite SQL 查询工作台、Apple `bplist00` 解码、Jupyter Notebook 渲染 |
| **代码、日志与差异对比** | `.js` `.ts` `.py` `.swift` `.rs` `.go` `.java` `.c` `.cpp` `.sql` `.sh` `.log` `.ans` `.diff` `.patch` `.srt` `.vtt` `.lrc` | 语法高亮、符号大纲、`:行号` 跳转、ANSI 颜色解析、双槽位文本与二进制对比（统一 / 左右并排） |
| **网页、邮件与证书** | `.html` `.htm` `.mhtml` `.url` `.webloc` `.eml` `.msg` `.ics` `.vcf` `.jwt` `.pem` `.crt` `.cer` | 独立无同源沙盒预览、DOM 与 SEO 资源检视、邮件远程图片默认拦截、JWT 与 X.509 证书解析 |
| **图像与设计文件** | `.png` `.jpg` `.webp` `.avif` `.gif` `.svg` `.svgz` `.bmp` `.ico` `.psd` `.heic` `.heif` `.tif` `.tiff` `.dng` `.cr2` `.nef` `.arw` `.raf` | 滤镜调色、裁剪 / 打码 / 旋转、GIF 逐帧提取、批量转 WebP / JPG（支持体积上限控制）、去背景与 OCR |
| **音视频、3D 与字体** | `.mp4` `.mov` `.webm` `.mkv` `.avi` `.mp3` `.m4a` `.wav` `.flac` `.ogg` `.opus` `.mid` `.midi` `.stl` `.obj` `.ply` `.glb` `.dxf` `.ttf` `.otf` `.woff` `.woff2` | 波形 / 频谱显示、音频剪辑导出、视频截帧 / FFmpeg 转码、3D 模型与 DXF 图纸预览、OpenType 字形网格 |
| **归档、抓包与加密容器** | `.zip` `.tar` `.tar.gz` `.tgz` `.gz` `.7z` `.rar` `.deb` `.apk` `.ipa` `.jar` `.vsix` `.whl` `.mvenc` `.pqenc` `.enc` `.pcap` `.pcapng` `.torrent` | ZIP64 浏览与包内直开、多任务打包队列、AES-256-GCM 与抗量子流式加解密、4 标签可读十六进制检视 |

---

## 目录结构

```text
viewer-pages/
├── index.html            # 页面外壳、顶栏/底栏、首页与工作室弹窗模板
├── styles.css            # 单源主题令牌、统一工作区工具栏与响应式样式
├── js/
│   ├── core.js           # 核心状态、浏览器兼容、标签页、统一对话框、四态主题、查找与最近记录
│   ├── i18n.js           # 中英双语字典与动态视图本地化
│   ├── viewers-text.js   # Markdown、代码大纲、JSON、学术文本、网页沙盒/DOM 与 Diff 渲染器
│   ├── viewers-data.js   # 表格/图表、SQLite、Parquet、SafeTensors、PCAP、bplist 等数据渲染器
│   ├── viewers-media.js  # 图像、PDF 校对与转换、音视频、字体、3D 与 CAD 渲染器
│   ├── viewers-office.js # ZIP64/TAR/7z/RAR 归档、现代与旧版 Office、OFD、iWork 与电子书渲染器
│   ├── viewers-binary.js # 二进制头部解剖、4 标签可读 Hex 工作台、全局三态检视与加密容器卡片
│   └── studios.js        # 抗量子/.mvenc、压缩队列、批量图片、双文件对比、URL/拍照与 ⌘K 命令面板
├── app.js                # 魔数识别、主格式路由、全局快捷键与 PWA 启动入口
├── pro-engines.js        # 按需加载的 WASM / ESM 外部引擎调度
├── worker-engine.js      # Web Worker（大文件搜索、流式 CSV、Myers Diff）
├── sw.js                 # Service Worker（应用外壳与外部引擎离线缓存）
├── manifest.webmanifest  # PWA 清单与系统文件类型关联
├── _headers              # Cloudflare Pages 安全与缓存响应头
├── README.md             # 项目说明（本文件）
├── USER_GUIDE.md         # 使用手册
└── ARCHITECTURE.md       # 架构说明
```

---

## 本地运行

无需安装依赖或构建打包，用任意静态服务器或直接打开即可：

```bash
cd viewer-pages
python3 -m http.server 8080
```

浏览器访问 `http://localhost:8080/`。部署至 Cloudflare Pages 时将本目录作为静态输出目录即可。

---

## 相关文档

- 使用方法：[使用手册 (USER_GUIDE.md)](./USER_GUIDE.md)
- 实现细节：[架构说明 (ARCHITECTURE.md)](./ARCHITECTURE.md)
