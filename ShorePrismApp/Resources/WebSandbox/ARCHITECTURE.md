# Preview · 架构说明 (Architecture)

本文档面向维护者，说明 **Preview** 的无构建模块化静态结构、文件识别与大文件处理、各浏览器的兼容处理、安全隔离方式，以及外部组件的加载与缓存。

---

## 1. 总体结构

本项目不需要构建、打包或后端服务，同时兼容 `https://`（Cloudflare Pages / PWA）与本地 `file://` 直接打开，由以下分层文件组成：

```text
[Browser Main Thread · window.VP Namespace]
  ├── index.html             # 语义化页面外壳、顶栏/底栏、首页与工作室弹窗模板（零内联杂乱样式）
  ├── styles.css             # 单源设计系统（自动/亮色/纸张/暗色主题令牌、统一 40px 工具栏、320px–2560px 响应式）
  ├── js/
  │   ├── core.js            # 全局状态 S、浏览器内核适配、标签页 LRU、统一对话框、主题/字号、页内查找、最近记录
  │   ├── i18n.js            # 单源中英双语字典与动态视图 DOM 翻译器（MutationObserver 防重入）
  │   ├── viewers-text.js    # Markdown + MathML 四态工作台、代码语法高亮/符号大纲/虚拟行、JSON、网页 DOM 检视、Diff
  │   ├── viewers-data.js    # 虚拟滚动表格 + 统计/图表、流式 CSV、SQLite 控制台、Parquet/SafeTensors/PCAP/bplist
  │   ├── viewers-media.js   # 图像交互工作台、照片面板、PDF 双引擎阅读与对照校对转 Word、音视频波形/转码、字体/3D/CAD
  │   ├── viewers-office.js  # 纯 JS ZIP64/TAR 解包、7z/RAR、现代与旧版 OLE2 Office、OFD、iWork、思维导图、电子书
  │   ├── viewers-binary.js  # 20+ 二进制头部解剖、4 标签可读 Hex 工作台（熵值图/CJK/字符串/文件剥离/反汇编）、加密容器卡片
  │   └── studios.js         # 抗量子与 .mvenc 工作台、多任务压缩队列、批量图片转换、双槽位对比、URL/拍照/录屏、⌘K 命令面板
  ├── app.js                 # 文件头魔数嗅探（sniffMagicKind）、主格式路由（openFile）、全局快捷键与 PWA 入口
  └── pro-engines.js         # 按需加载的外部组件 (PDF.js / SheetJS / FFmpeg / PQC / OCR / 归档 / SQLite)
          │
          ▼ (postMessage / Transferable ArrayBuffer)
[Dedicated Web Worker]
  └── worker-engine.js       # 后台流式搜索 (2 MB 跨块 carry)、流式 CSV 解析、Myers O(ND) Diff
          │
          ▼ (Fetch Interceptor)
[Service Worker]
  └── sw.js                  # CORE_CACHE (SWR + Navigation Preload) + CDN_CACHE + Range/206 旁路
```

### 设计约束
1. **无框架、无构建依赖**：采用原生 `<script defer>` 按序加载并挂载于单一命名空间 `window.VP`，既保持模块边界清晰，又避免 ES Module 在 `file://` 协议下的 CORS 限制。
2. **单源样式与排版尊重**：`styles.css` 统一所有视图工具栏（`.vbar` / `.panel`）为一致的 `40px` 单层容器与 `28px` 内嵌控件；`--sans` 字体栈保持 `system-ui` 首位，尊重用户在 Android / 桌面系统自定义的衬线或系统字体。
3. **外部组件按需加载**：首屏不加载第三方 WASM / JS 库；用户打开对应格式或使用对应转换能力时，才由 `pro-engines.js` 从多镜像 CDN 下载，并由 `sw.js` 缓存供离线使用。
4. **竞态与内存管理**：每次 `openFile()` 生成单调递增令牌 `S.openSeq`，所有异步回调、清理任务（`S.tasks`）、观察器（`S.obs`）与临时 Blob URL（`S.urls`）均在切换文件时统一释放。

---

## 2. 文件识别与大文件处理

### 2.1 先读文件头识别类型
`openFile()` 在读取完整文件前，先通过 `file.slice(0, 65536).arrayBuffer()` 读取前 64 KB 执行 `sniffMagicKind(headU8)`：
- **减少误判**：UTF-16 LE BOM（`FF FE`）优先识别为文本，避免被裸 MP3 同步帧特征（`FF E0`）劫持；OLE2 魔数（`D0 CF 11 E0`）在 OOXML 扩展名之前判定，从而识别加密的 `.docx/.xlsx/.pptx` 并路由至 `renderEncryptedOfficeNotice`。
- **无扩展名或来自压缩包的文件**：通过 `ensureTypedBlob(file, mime)` 与 `inferMediaBlob(file, kind)` 用 `file.slice(0, file.size, mime)` 补上 MIME 类型，使 Firefox 与 Safari 能内联显示 PDF 和播放音视频。

### 2.2 大文件的处理方式
| 文件特征 | 阈值 | 处理管线 |
| :--- | :--- | :--- |
| **CSV / TSV** | `256 KB – 512 MB` | `worker-engine.js` `op: 'parseCsv'` 分块 `{ stream: true }` 解码（自动 UTF-8 / GB18030 检测） + 虚拟滚动表 |
| **光栅图片** | `> 25 MB` | 不读取整个文件，直接用原 `File` 对象创建 Object URL 显示 |
| **ZIP / APK / JAR** | `> 25 MB` | `renderLargeZip` 仅 `slice` 文件尾部读取 EOCD + ZIP64 Locator（`0x07064b50`）与 ZIP64 EOCD（`0x06064b50`），单个条目解压上限 256 MB，避免内存溢出 |
| **纯文本 / 日志 / 代码** | `> 25 MB` | `renderLargeText` 分页 `slice` + UTF-8 多字节边界对齐 + `ltReqId` 竞态守卫 + `mountVirtualLines` 虚拟滚动（总高度上限 14,000,000 px） |
| **未知二进制** | `> 25 MB` | `renderHex` 按页读取并显示可读十六进制、熵值分布与数据检视器 |

---

## 3. 浏览器兼容处理

1. **Safari / WebKit（macOS & iOS / iPadOS）**：`clampCanvasDims` 控制画布像素上限（iOS `16.5 MP / 8192 px`，macOS `66 MP / 16384 px`）；`supportsCanvas2dFilter()` 自动检测并在不支持时回退像素级色彩矩阵；`createImageBitmap` 原生解码 HEIC；`dlBlob` 保留 Blob URL `60s`。
2. **Firefox / Gecko**：`normWheelPx(e)` 归一化滚轮与触控板捏合增量；`<a download>` 挂载 DOM 后触发点击。
3. **Chromium / Blink**：激活 Service Worker `navigationPreload`；支持 `OffscreenCanvas`、`showSaveFilePicker` 大文件流式直写磁盘与 PWA `launchQueue`。
4. **内置 WebView（微信 / 飞书 / 钉钉 / QQ）**：优先调用系统 `navigator.share` 面板导出文件，内置纯 JS DEFLATE 解压与 GZIP 压缩回退。

---

## 4. 安全隔离与交互细节

- **同源沙盒隔离**：`.html` 页内预览使用 `<iframe sandbox="allow-forms">`（绝不附加 `allow-same-origin`）；新窗口打开通过空白壳挂载沙盒 iframe 并置空 `w.opener = null`。
- **邮件远程图片拦截（CSP）**：`.eml` 与 `.msg` 默认注入严格 CSP 拦截远程追踪图片，用户手动开启后才放行。
- **输入法组字保护**：所有键盘快捷键监听器均先判定 `isImeEvent(e)`，避免中文输入法选词冲突。
- **四态主题与双语同步**：`Aa` 菜单支持 `自动（跟随系统） / 亮色 / 纸张 / 暗色` 实时切换，以及 `中文 / EN` 即时切换。

---

## 5. 维护与发版检查清单

1. **语法校验**：对 `js/*.js`、`app.js`、`pro-engines.js`、`worker-engine.js`、`sw.js` 执行 `node --check`。
2. **缓存步进**：修改静态资源后，同步递增 `index.html` 与 `sw.js` 中的版本号（当前 `v60` / `viewer-pro-v60`）。
3. **回归检查**：在桌面与移动端视口下确认首页、四态主题、中英文切换、各核心格式预览与弹窗零控制台报错、零横向溢出。
