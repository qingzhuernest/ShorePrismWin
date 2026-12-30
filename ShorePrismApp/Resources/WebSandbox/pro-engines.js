/* Pro Engines v2 for Cloudflare Pages Deployment (Lazy-Loaded On Demand)
 * 1. PDF.js: Full-page vector PDF -> HD PNG/JPG (ZIP or Direct Folder) + page canvases for OCR
 * 2. heic2any: Cross-browser HEIC/HEIF decode (Chrome/Edge/Firefox/Windows)
 * 3. FFmpeg.wasm: Full-format Audio & Video Transcoder (MP3/M4A/FLAC/OGG/MP4/WebM/MOV/MKV/AVI/Stream-Copy)
 * 4. Pure-JS MediaInfo Inspector: Instant 0ms binary header codec/track inspection
 * 5. SheetJS: Full .xls/.xlsx/.ods multi-sheet parser & CSV/JSON -> .xlsx exporter
 * 6. docx-preview: High-fidelity Word (.docx) layout renderer
 * 7. Tesseract.js: 100% offline browser OCR (Chinese + English)
 * 8. AI + Adaptive Edge Background Removal -> Transparent PNG
 */
(function () {
  'use strict';

  // Browser-Engine Sub-Millisecond Task Scheduler (scheduler.yield + MessageChannel, exempt from 4ms setTimeout clamping)
  const _yieldWaiters = [];
  let _yieldPort = null;
  if (typeof MessageChannel !== 'undefined') {
    const mc = new MessageChannel();
    mc.port1.onmessage = () => { const fn = _yieldWaiters.shift(); if (fn) fn(); };
    _yieldPort = mc.port2;
  }

  // Multi-Browser Engine Capability Profile (Blink / WebKit / Gecko / Mobile WebViews)
  const ENGINE_PROFILE = (() => {
    const ua = typeof navigator !== 'undefined' ? (navigator.userAgent || '') : '';
    const isIOS = /iPhone|iPad|iPod/i.test(ua) || (typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform || '') && navigator.maxTouchPoints > 1);
    const isGecko = /Firefox\//i.test(ua) && !/Seamonkey/i.test(ua);
    const isWebKit = /AppleWebKit/i.test(ua) && !/Chrome|Chromium|CriOS|Edg|OPR/i.test(ua);
    // WebKit iOS enforces a strict 16,777,216 px (16.7 MP) canvas backing-store ceiling; Desktop Safari ~67 MP; Gecko ~110 MP; Blink ~134 MP
    const maxCanvasArea = isIOS ? 16500000 : isWebKit ? 66000000 : isGecko ? 110000000 : 134000000;
    const maxCanvasSide = isIOS ? 8192 : isWebKit ? 16384 : 32760;
    return { isIOS, isGecko, isWebKit, maxCanvasArea, maxCanvasSide };
  })();

  function clampCanvasDims(w, h) {
    let cw = Math.max(1, Math.round(w)), ch = Math.max(1, Math.round(h));
    const maxS = ENGINE_PROFILE.maxCanvasSide;
    if (cw > maxS || ch > maxS) {
      const r = Math.min(maxS / cw, maxS / ch);
      cw = Math.max(1, Math.floor(cw * r));
      ch = Math.max(1, Math.floor(ch * r));
    }
    const area = cw * ch;
    if (area > ENGINE_PROFILE.maxCanvasArea) {
      const r = Math.sqrt(ENGINE_PROFILE.maxCanvasArea / area) * 0.995;
      cw = Math.max(1, Math.floor(cw * r));
      ch = Math.max(1, Math.floor(ch * r));
    }
    return [cw, ch];
  }

  function fastYield() {
    if (typeof scheduler !== 'undefined' && typeof scheduler.yield === 'function') {
      return scheduler.yield();
    }
    if (_yieldPort) {
      return new Promise(r => { _yieldWaiters.push(r); _yieldPort.postMessage(0); });
    }
    return new Promise(r => setTimeout(r, 0));
  }

  const scriptCache = new Map();
  function buildMirrorUrls(url) {
    const list = [url];
    const mJs = url.match(/^https:\/\/cdn\.jsdelivr\.net\/npm\/([^/]+(?:\/[^/]+)?)\/(.+)$/);
    if (mJs && !url.endsWith('/+esm')) {
      list.push('https://unpkg.com/' + mJs[1] + '/' + mJs[2]);
    }
    const mEsmJs = url.match(/^https:\/\/cdn\.jsdelivr\.net\/npm\/(.+)\/\+esm$/);
    if (mEsmJs) {
      list.push('https://esm.sh/' + mEsmJs[1]);
    }
    const mEsmSh = url.match(/^https:\/\/esm\.sh\/(.+)$/);
    if (mEsmSh) {
      list.push('https://cdn.jsdelivr.net/npm/' + mEsmSh[1] + '/+esm');
    }
    return [...new Set(list)];
  }

  function loadSingleScript(url, timeoutMs = 15000) {
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        s.remove();
        rej(new Error('引擎加载超时：' + url));
      }, timeoutMs);
      s.src = url;
      s.async = true;
      s.crossOrigin = 'anonymous';
      s.onload = () => { if (!done) { done = true; clearTimeout(timer); res(); } };
      s.onerror = () => { if (!done) { done = true; clearTimeout(timer); s.remove(); rej(new Error('引擎加载失败：' + url)); } };
      document.head.appendChild(s);
    });
  }

  function loadScript(url, timeoutMs = 15000) {
    if (scriptCache.has(url)) return scriptCache.get(url);
    const urls = buildMirrorUrls(url);
    const p = (async () => {
      let lastErr;
      for (const u of urls) {
        try { await loadSingleScript(u, timeoutMs); return; }
        catch (e) { lastErr = e; }
      }
      scriptCache.delete(url);
      throw lastErr || new Error('引擎加载失败：' + url);
    })();
    scriptCache.set(url, p);
    return p;
  }

  async function fetchWithTimeout(url, timeoutMs = 15000) {
    const urls = buildMirrorUrls(url);
    let lastErr;
    for (const u of urls) {
      const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : 0;
      try {
        const r = await fetch(u, ctl ? { signal: ctl.signal } : undefined);
        if (timer) clearTimeout(timer);
        if (r.ok) return r;
        lastErr = new Error('下载失败 (' + r.status + '): ' + u);
      } catch (e) {
        if (timer) clearTimeout(timer);
        lastErr = e;
      }
    }
    throw lastErr || new Error('网络请求失败：' + url);
  }

  async function importEsm(url, extraFallbacks = [], timeoutMs = 15000) {
    const urls = [...new Set([...buildMirrorUrls(url), ...extraFallbacks])];
    let lastErr;
    for (const u of urls) {
      let timer = 0;
      try {
        const mod = await Promise.race([
          import(u),
          new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('ESM 模块加载超时：' + u)), timeoutMs); })
        ]);
        if (timer) clearTimeout(timer);
        return mod;
      } catch (e) {
        if (timer) clearTimeout(timer);
        lastErr = e;
      }
    }
    throw lastErr || new Error('模块加载失败：' + url);
  }

  async function toBlobURL(url, mime) {
    const r = await fetchWithTimeout(url);
    const buf = await r.arrayBuffer();
    return URL.createObjectURL(new Blob([buf], { type: mime }));
  }

  async function loadJSZip(Prog = null) {
    if (window.JSZip) return window.JSZip;
    if (Prog) Prog.show('首次加载 ZIP 压缩引擎...', -1);
    await loadScript('https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js');
    if (!window.JSZip) throw new Error('JSZip 加载失败');
    return window.JSZip;
  }

  async function askPassphrase(message) {
    if (typeof window._askPassphrase === 'function') {
      return await window._askPassphrase(message);
    }
    if (typeof window.askModalInput === 'function') return window.askModalInput({ title: '输入密码', msg: message, placeholder: '请输入密码...', okText: '确认', isPassword: true });
    return prompt(message);
  }

  // ==================== 1. PDF.js (Full-Page Vector PDF -> HD PNG/JPG & OCR) ====================
  let pdfjsPromise = null;
  const _needLegacyPdf = Boolean(globalThis.__VP_NEED_LEGACY_PDF) || typeof Promise.withResolvers !== 'function';
  if (typeof Promise.withResolvers !== 'function') {
    Promise.withResolvers = function () { let resolve, reject; const promise = new Promise((res, rej) => { resolve = res; reject = rej; }); return { promise, resolve, reject }; };
  }
  async function getPdfJs(Prog) {
    if (pdfjsPromise) return pdfjsPromise;
    pdfjsPromise = (async () => {
      if (Prog) Prog.show('首次加载 PDF 渲染组件...', -1);
      const loadBuild = async (legacy) => {
        const sub = legacy ? 'legacy/build' : 'build';
        const pdfjs = await importEsm(`https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/${sub}/pdf.min.mjs`);
        const workerBlobUrl = await toBlobURL(`https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/${sub}/pdf.worker.min.mjs`, 'text/javascript');
        pdfjs.GlobalWorkerOptions.workerSrc = workerBlobUrl;
        return pdfjs;
      };
      if (_needLegacyPdf) return await loadBuild(true);
      try { return await loadBuild(false); }
      catch { return await loadBuild(true); }
    })();
    try { return await pdfjsPromise; }
    catch (e) { pdfjsPromise = null; throw e; }
  }
  const loadPdfJs = getPdfJs;

  async function mountPdfCanvasViewer(file, container, opts = {}) {
    const { password = '', initialScale = 1.15, Prog = null, onPageChange = null } = opts;
    const pdfjs = await getPdfJs(Prog);
    const u8 = new Uint8Array(await file.arrayBuffer());
    let doc;
    try {
      doc = await pdfjs.getDocument({
        data: u8,
        password: password || undefined,
        cMapUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/cmaps/',
        cMapPacked: true,
        standardFontDataUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/standard_fonts/'
      }).promise;
    } catch (err) {
      if (Prog) Prog.hide();
      if (err && (err.name === 'PasswordException' || /password/i.test(String(err.message || '')))) {
        return { needPassword: true, code: err.code || 1 };
      }
      throw err;
    }
    if (Prog) Prog.hide();

    let destroyed = false, scale = initialScale;
    const total = doc.numPages;
    const firstPage = await doc.getPage(1);
    const baseVp = firstPage.getViewport({ scale: 1 });
    const slots = [];
    const renderedSet = new Set();
    const renderingMap = new Map();
    let io = null;

    function evictFarPages(centerPage) {
      if (renderedSet.size <= 10) return;
      for (const pNum of [...renderedSet]) {
        if (Math.abs(pNum - centerPage) > 8) {
          const slot = slots[pNum - 1];
          const cv = slot?.querySelector('canvas');
          if (cv) { cv.width = 0; cv.height = 0; cv.remove(); }
          renderedSet.delete(pNum);
        }
      }
    }

    async function renderSlot(pNum) {
      if (destroyed || renderedSet.has(pNum) || renderingMap.has(pNum)) return;
      const slot = slots[pNum - 1];
      if (!slot) return;
      const taskP = (async () => {
        try {
          const page = await doc.getPage(pNum);
          if (destroyed) return;
          const fitW = Math.max(280, (container.clientWidth || 800) - 28);
          const cssW = Math.min(fitW, Math.round(page.getViewport({ scale: 1 }).width * scale));
          const effScale = cssW / Math.max(1, page.getViewport({ scale: 1 }).width);
          const vp = page.getViewport({ scale: effScale });
          slot.style.width = Math.round(vp.width) + 'px';
          slot.style.height = Math.round(vp.height) + 'px';
          const dpr = Math.min(2.2, window.devicePixelRatio || 1.5);
          const rVp = page.getViewport({ scale: effScale * dpr });
          const [ safeW, safeH ] = clampCanvasDims(rVp.width, rVp.height);
          const cv = document.createElement('canvas');
          cv.width = safeW;
          cv.height = safeH;
          const ctx = cv.getContext('2d', { alpha: false });
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, cv.width, cv.height);
          const rt = page.render({ canvasContext: ctx, viewport: rVp });
          await rt.promise;
          if (destroyed) { cv.width = 0; cv.height = 0; return; }
          const old = slot.querySelector('canvas');
          if (old) { old.width = 0; old.height = 0; old.remove(); }
          slot.insertBefore(cv, slot.firstChild);
          renderedSet.add(pNum);
          evictFarPages(pNum);
        } catch {} finally {
          renderingMap.delete(pNum);
        }
      })();
      renderingMap.set(pNum, taskP);
      await taskP;
    }

    function buildSlots() {
      if (io) io.disconnect();
      renderedSet.clear();
      container.innerHTML = '';
      slots.length = 0;
      const fitW = Math.max(280, (container.clientWidth || 800) - 28);
      const defW = Math.min(fitW, Math.round(baseVp.width * scale));
      const defH = Math.round(defW * (baseVp.height / Math.max(1, baseVp.width)));
      const frag = document.createDocumentFragment();
      for (let i = 1; i <= total; i++) {
        const d = document.createElement('div');
        d.className = 'pdf-pg-slot';
        d.dataset.pg = String(i);
        d.style.width = defW + 'px';
        d.style.height = defH + 'px';
        d.innerHTML = `<span class="pdf-pg-badge">${i} / ${total}</span>`;
        slots.push(d);
        frag.appendChild(d);
      }
      container.appendChild(frag);
      io = new IntersectionObserver(entries => {
        for (const ent of entries) {
          if (ent.isIntersecting) {
            const pNum = +ent.target.dataset.pg;
            renderSlot(pNum);
            if (onPageChange) onPageChange(pNum, total);
          }
        }
      }, { root: container, rootMargin: '700px 0px' });
      slots.forEach(s => io.observe(s));
    }

    buildSlots();
    return {
      needPassword: false,
      numPages: total,
      setZoom(newScale) {
        scale = Math.max(0.6, Math.min(2.6, newScale));
        slots.forEach(s => { const c = s.querySelector('canvas'); if (c) { c.width = 0; c.height = 0; } });
        buildSlots();
      },
      jumpToPage(pNum) {
        const idx = Math.max(1, Math.min(total, pNum)) - 1;
        slots[idx]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      },
      destroy() {
        if (destroyed) return;
        destroyed = true;
        if (io) io.disconnect();
        slots.forEach(s => { const c = s.querySelector('canvas'); if (c) { c.width = 0; c.height = 0; } });
        try { doc.destroy(); } catch {}
      }
    };
  }

  async function renderPdfPagesToImages(file, opts) {
    const { format = 'image/png', quality = 0.92, scale = 2, rangeSpec = '', Prog, tickUI, parsePageRanges, buildZip, dlBlob, stemOf, saveDir = null } = opts;
    const ext = format === 'image/jpeg' ? 'jpg' : format === 'image/webp' ? 'webp' : 'png';
    const pdfjs = await getPdfJs(Prog);
    const u8 = new Uint8Array(await file.arrayBuffer());
    const doc = await pdfjs.getDocument({
      data: u8,
      cMapUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/standard_fonts/'
    }).promise;
    const total = doc.numPages;
    let pages = rangeSpec.trim() ? parsePageRanges(rangeSpec, total) : Array.from({ length: total }, (_, i) => i + 1);
    if (!pages.length) pages = Array.from({ length: total }, (_, i) => i + 1);

    const ents = [];
    let ok = 0;
    Prog.show(`准备渲染 ${pages.length} 页 PDF...`, 0, () => {});
    await tickUI();
    try {
      for (let i = 0; i < pages.length; i++) {
        if (Prog.canceled) break;
        const pNum = pages[i];
        Prog.update(`正在渲染第 ${pNum}/${total} 页 (${i + 1}/${pages.length})...`, (i / pages.length) * 95);
        await tickUI();
        const page = await doc.getPage(pNum);
        const rawVp = page.getViewport({ scale });
        const [ safeW, safeH ] = clampCanvasDims(rawVp.width, rawVp.height);
        const vp = safeW < Math.round(rawVp.width) ? page.getViewport({ scale: scale * (safeW / rawVp.width) }) : rawVp;
        const cv = document.createElement('canvas');
        cv.width = Math.round(vp.width);
        cv.height = Math.round(vp.height);
        const ctx = cv.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, cv.width, cv.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        const blob = await new Promise(r => cv.toBlob(r, format, format === 'image/png' ? undefined : quality));
        cv.width = 0; cv.height = 0;
        page.cleanup();
        if (blob) {
          const fname = `${stemOf(file.name)}_p${String(pNum).padStart(3, '0')}.${ext}`;
          if (saveDir) {
            const fh = await saveDir.getFileHandle(fname, { create: true });
            const ws = await fh.createWritable();
            await ws.write(blob);
            await ws.close();
          } else if (pages.length === 1) {
            dlBlob(blob, fname);
          } else {
            ents.push({ name: fname, data: new Uint8Array(await blob.arrayBuffer()) });
          }
          ok++;
        }
      }
      if (!Prog.canceled && !saveDir && pages.length > 1 && ents.length) {
        Prog.update('正在打包图片 ZIP...', 98);
        await tickUI();
        dlBlob(buildZip(ents), `${stemOf(file.name)}_${ext.toUpperCase()}_${ents.length}页.zip`);
      }
      return { ok, total: pages.length, canceled: Prog.canceled };
    } finally {
      doc.destroy();
      Prog.hide();
    }
  }

  // ==================== 2. heic2any (Universal Cross-Browser HEIC Decode) ====================
  async function decodeHeicBlob(file, toType = 'image/jpeg', quality = 0.92, Prog = null) {
    if (!window.heic2any) {
      if (Prog) Prog.update('首次加载 HEIC 解码引擎...', -1);
      await loadScript('https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js');
    }
    const res = await window.heic2any({ blob: file, toType, quality });
    return Array.isArray(res) ? res[0] : res;
  }

  // ==================== 3. FFmpeg.wasm (Pro Audio & Video Transcoder) ====================
  let ffmpegInst = null;
  let ffmpegLoading = null;
  async function getFFmpeg(Prog) {
    if (ffmpegInst) return ffmpegInst;
    if (ffmpegLoading) return ffmpegLoading;
    ffmpegLoading = (async () => {
      if (Prog) Prog.show('首次加载 FFmpeg 音视频组件（约 30 MB，之后会缓存）...', -1);
      await loadScript('https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@0.12.10/dist/umd/ffmpeg.js');
      const { FFmpeg } = window.FFmpegWASM;
      const ff = new FFmpeg();
      const base = 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/umd';
      const coreURL = await toBlobURL(`${base}/ffmpeg-core.js`, 'text/javascript');
      const wasmURL = await toBlobURL(`${base}/ffmpeg-core.wasm`, 'application/wasm');
      await ff.load({ coreURL, wasmURL });
      ffmpegInst = ff;
      return ff;
    })();
    try { return await ffmpegLoading; }
    catch (e) { ffmpegLoading = null; throw e; }
  }

  async function transcodeMedia(file, cfg, Prog) {
    if (file.size > 500 * 1024 * 1024) throw new Error('文件超过 500 MB，超出浏览器 WASM 内存上限，建议使用本机 FFmpeg');
    const ff = await getFFmpeg(Prog);
    const inExt = (file.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
    const inName = `in_${Date.now()}.${inExt}`;
    const outName = `out_${Date.now()}.${cfg.ext}`;
    const onProg = ({ progress }) => {
      if (typeof progress === 'number' && progress >= 0 && progress <= 1) {
        Prog.update(`FFmpeg 转码中 ${Math.round(progress * 100)}% · ${cfg.label}`, progress * 100);
      }
    };
    ff.on('progress', onProg);
    let aborted = false;
    Prog.show(`正在准备 ${cfg.label}...`, 0, () => {
      aborted = true;
      try { ff.terminate(); } catch {}
      ffmpegInst = null;
      ffmpegLoading = null;
    });
    try {
      await ff.writeFile(inName, new Uint8Array(await file.arrayBuffer()));
      const args = ['-i', inName];
      if (cfg.start > 0) args.push('-ss', String(cfg.start));
      if (cfg.duration > 0) args.push('-t', String(cfg.duration));
      args.push(...cfg.args, outName);
      const rc = await ff.exec(args);
      if (aborted) throw new Error('CANCELED');
      if (rc !== 0) throw new Error('FFmpeg 转码返回错误码 ' + rc);
      const data = await ff.readFile(outName);
      try { await ff.deleteFile(inName); await ff.deleteFile(outName); } catch {}
      return new Blob([data.buffer], { type: cfg.mime });
    } finally {
      if (!aborted) { try { await ff.deleteFile(inName); } catch {} try { await ff.deleteFile(outName); } catch {} }
      try { ff.off('progress', onProg); } catch {}
      Prog.hide();
    }
  }

  // ==================== 4. Pure-JS MediaInfo Inspector (0ms Binary Header Inspection) ====================
  async function inspectMedia(file) {
    const head = new Uint8Array(await file.slice(0, Math.min(file.size, 2 * 1024 * 1024)).arrayBuffer());
    const dv = new DataView(head.buffer);
    const dec = (a, b) => new TextDecoder('latin1').decode(head.subarray(a, b));
    const info = { 文件名: file.name, 文件大小: (file.size / 1048576).toFixed(2) + ' MB', MIME类型: file.type || '未知' };
    const sig4 = dec(0, 4);

    if (head.length >= 12 && dec(4, 8) === 'ftyp') {
      info.容器格式 = 'ISO BMFF (MP4 / MOV / M4A)';
      info.品牌标识 = dec(8, 12).trim();
      const codecs = new Set();
      const known = { avc1: 'H.264 / AVC', avc3: 'H.264 / AVC', hvc1: 'H.265 / HEVC', hev1: 'H.265 / HEVC', av01: 'AV1', vp09: 'VP9', mp4v: 'MPEG-4 Visual', mp4a: 'AAC Audio', alac: 'Apple Lossless (ALAC)', Opus: 'Opus Audio', 'ac-3': 'Dolby AC-3', 'ec-3': 'Dolby E-AC-3', apch: 'Apple ProRes 422 HQ', apcn: 'Apple ProRes 422', ap4h: 'Apple ProRes 4444' };
      const lat = dec(0, Math.min(head.length, 512 * 1024));
      for (const [fourcc, label] of Object.entries(known)) {
        if (lat.includes(fourcc)) codecs.add(`${label} (${fourcc})`);
      }
      if (codecs.size) info.检测到编码 = [...codecs].join(' · ');
    } else if (head.length >= 4 && head[0] === 0x1A && head[1] === 0x45 && head[2] === 0xDF && head[3] === 0xA3) {
      info.容器格式 = 'Matroska / WebM (EBML)';
      const lat = dec(0, Math.min(head.length, 256 * 1024));
      const codecs = [];
      for (const id of ['V_MPEG4/ISO/AVC', 'V_MPEGH/ISO/HEVC', 'V_VP9', 'V_VP8', 'V_AV1', 'A_OPUS', 'A_VORBIS', 'A_AAC', 'A_FLAC', 'A_AC3', 'A_DTS']) {
        if (lat.includes(id)) codecs.push(id);
      }
      if (codecs.length) info.检测到编码 = codecs.join(' · ');
    } else if (sig4 === 'RIFF' && head.length >= 44) {
      const sub = dec(8, 12);
      info.容器格式 = sub === 'WAVE' ? 'RIFF WAVE (WAV)' : sub === 'AVI ' ? 'RIFF AVI' : 'RIFF ' + sub;
      if (sub === 'WAVE') {
        const ch = dv.getUint16(22, true), sr = dv.getUint32(24, true), bits = dv.getUint16(34, true);
        info.音频参数 = `${sr} Hz · ${ch} 声道 · ${bits}-bit PCM`;
      }
    } else if (sig4 === 'fLaC' && head.length >= 42) {
      info.容器格式 = 'FLAC (无损音频)';
      const sr = (head[18] << 12) | (head[19] << 4) | (head[20] >> 4);
      const ch = ((head[20] >> 1) & 7) + 1;
      const bits = (((head[20] & 1) << 4) | (head[21] >> 4)) + 1;
      info.音频参数 = `${sr} Hz · ${ch} 声道 · ${bits}-bit`;
    } else if (sig4 === 'OggS') {
      info.容器格式 = 'Ogg 容器';
      const lat = dec(0, Math.min(head.length, 4096));
      if (lat.includes('OpusHead')) info.检测到编码 = 'Opus';
      else if (lat.includes('vorbis')) info.检测到编码 = 'Vorbis';
    } else if (sig4.startsWith('ID3') || (head[0] === 0xFF && (head[1] & 0xE0) === 0xE0)) {
      info.容器格式 = 'MP3 (MPEG Audio)';
      if (sig4.startsWith('ID3')) info.标签 = `ID3v2.${head[3]}`;
    } else if (sig4 === 'FORM' && dec(8, 12) === 'AIFF') {
      info.容器格式 = 'AIFF (无损音频)';
    }
    return info;
  }

  // ==================== 5. SheetJS (.xls / .xlsx / .ods Parse & Export) ====================
  async function ensureSheetJS(Prog) {
    if (!window.XLSX) {
      if (Prog) Prog.show('首次加载 SheetJS 电子表格引擎...', -1);
      await loadScript('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js');
    }
    return window.XLSX;
  }

  const loadSheetJS = ensureSheetJS;
  async function parseExcelWithSheetJS(u8, Prog) {
    const XLSX = await ensureSheetJS(Prog);
    const wb = XLSX.read(u8, { type: 'array', cellDates: true });
    const MAX_ROWS = 50000;
    return wb.SheetNames.map(name => {
      const all = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: '', raw: false });
      return {
        name,
        totalRows: all.length,
        truncated: all.length > MAX_ROWS,
        rows: all.length > MAX_ROWS ? all.slice(0, MAX_ROWS) : all
      };
    });
  }

  async function exportRowsToXlsx(rows, sheetName = 'Sheet1', Prog = null) {
    const XLSX = await ensureSheetJS(Prog);
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31) || 'Sheet1');
    const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    return new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }

  // ==================== 6. docx-preview (High-Fidelity Word Renderer) ====================
  async function renderDocxHighFidelity(u8, container, Prog) {
    if (Prog) Prog.show('加载 Word 排版组件...', -1);
    try {
      if (!window.JSZip) await loadScript('https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js');
      if (!window.docx) await loadScript('https://cdn.jsdelivr.net/npm/docx-preview@0.3.3/dist/docx-preview.min.js');
      container.innerHTML = '';
      await window.docx.renderAsync(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength), container, null, {
        inWrapper: true, ignoreWidth: false, ignoreHeight: false, breakPages: true, useBase64URL: true
      });
    } finally {
      if (Prog) Prog.hide();
    }
  }

  // ==================== 7. Tesseract.js (100% Local Offline OCR) ====================
  async function runOcr(imageSource, lang = 'chi_sim+eng', Prog = null) {
    if (Prog) Prog.show('首次加载离线 OCR 引擎（中英文）...', 5);
    if (!window.Tesseract) {
      await loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js');
    }
    const worker = await window.Tesseract.createWorker(lang, 1, {
      logger: m => {
        if (!Prog) return;
        if (m.status === 'recognizing text' && typeof m.progress === 'number') {
          Prog.update(`OCR 识别中 ${Math.round(m.progress * 100)}%...`, Math.round(m.progress * 100));
        } else if (m.status) {
          Prog.update(`OCR: ${m.status}...`, -1);
        }
      }
    });
    try {
      const { data } = await worker.recognize(imageSource);
      return (data.text || '').trim();
    } finally {
      await worker.terminate();
      if (Prog) Prog.hide();
    }
  }

  async function ocrPdfPages(file, opts) {
    const { rangeSpec = '', lang = 'chi_sim+eng', Prog, tickUI, parsePageRanges } = opts;
    const pdfjs = await getPdfJs(Prog);
    const u8 = new Uint8Array(await file.arrayBuffer());
    const doc = await pdfjs.getDocument({
      data: u8,
      cMapUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/cmaps/',
      cMapPacked: true
    }).promise;
    const total = doc.numPages;
    let pages = rangeSpec.trim() ? parsePageRanges(rangeSpec, total) : Array.from({ length: Math.min(total, 10) }, (_, i) => i + 1);
    if (!pages.length) pages = [1];

    if (!window.Tesseract) {
      Prog.show('首次加载离线 OCR 引擎...', -1);
      await loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js');
    }
    const worker = await window.Tesseract.createWorker(lang);
    const texts = [];
    Prog.show(`准备 OCR 识别 ${pages.length} 页...`, 0, () => {});
    try {
      for (let i = 0; i < pages.length; i++) {
        if (Prog.canceled) break;
        const pNum = pages[i];
        Prog.update(`OCR 识别第 ${pNum}/${total} 页 (${i + 1}/${pages.length})...`, (i / pages.length) * 100);
        await tickUI();
        const page = await doc.getPage(pNum);
        const vp = page.getViewport({ scale: 2 });
        const cv = document.createElement('canvas');
        cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
        const ctx = cv.getContext('2d');
        ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, cv.width, cv.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        const { data } = await worker.recognize(cv);
        cv.width = 0; cv.height = 0;
        page.cleanup();
        texts.push(`=== 第 ${pNum} 页 ===\n${(data.text || '').trim()}`);
      }
      return texts.join('\n\n');
    } finally {
      await worker.terminate();
      doc.destroy();
      Prog.hide();
    }
  }

  // ==================== 8. Smart Background Removal (AI + Adaptive Edge Flood-Fill Fallback) ====================
  function adaptiveFloodRemoveBg(srcCanvas, tol = 36) {
    const w = srcCanvas.width, h = srcCanvas.height;
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d');
    ctx.drawImage(srcCanvas, 0, 0);
    const img = ctx.getImageData(0, 0, w, h), d = img.data;
    // Sample 4 corners to estimate background color
    const corners = [0, (w - 1) * 4, (h - 1) * w * 4, ((h - 1) * w + (w - 1)) * 4];
    let br = 0, bg = 0, bb = 0;
    corners.forEach(o => { br += d[o]; bg += d[o + 1]; bb += d[o + 2]; });
    br /= 4; bg /= 4; bb /= 4;
    const vis = new Uint8Array(w * h);
    const q = new Int32Array(w * h);
    let head = 0, tail = 0;
    const push = idx => { if (!vis[idx]) { vis[idx] = 1; q[tail++] = idx; } };
    for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { push(y * w); push(y * w + (w - 1)); }
    const dist = o => Math.hypot(d[o] - br, d[o + 1] - bg, d[o + 2] - bb);
    while (head < tail) {
      const idx = q[head++], o = idx * 4, ds = dist(o);
      if (ds > tol * 1.45) continue;
      if (ds <= tol) d[o + 3] = 0;
      else d[o + 3] = Math.round(((ds - tol) / (tol * 0.45)) * d[o + 3]);
      const x = idx % w, y = (idx / w) | 0;
      if (x > 0) push(idx - 1);
      if (x + 1 < w) push(idx + 1);
      if (y > 0) push(idx - w);
      if (y + 1 < h) push(idx + w);
    }
    ctx.putImageData(img, 0, 0);
    return new Promise(r => cv.toBlob(b => { cv.width = 0; cv.height = 0; r(b); }, 'image/png'));
  }

  async function removeBackground(srcCanvas, Prog = null) {
    if (Prog) Prog.show('正在抠图（优先使用 AI 模型）...', -1);
    try {
      const pngBlob = await new Promise(r => srcCanvas.toBlob(r, 'image/png'));
      const mod = await Promise.race([
        importEsm('https://esm.sh/@imgly/background-removal@1.5.5'),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 12000))
      ]);
      const fn = mod.removeBackground || mod.default;
      if (typeof fn === 'function') {
        const res = await fn(pngBlob, {
          progress: (k, cur, tot) => {
            if (Prog && tot > 0) Prog.update(`AI 抠图 ${Math.round((cur / tot) * 100)}%...`, (cur / tot) * 100);
          }
        });
        if (res instanceof Blob) return { blob: res, mode: 'AI' };
      }
    } catch {}
    if (Prog) Prog.update('切换本地边缘自适应抠图...', 70);
    const fb = await adaptiveFloodRemoveBg(srcCanvas, 38);
    return { blob: fb, mode: 'Edge' };
  }


  /* ============================================================================
   * 8. ARCHIVE EXTRACTOR (.rar / .7z / .cab / .iso / .xz / .bz2 via libarchive.js WASM)
   * ============================================================================ */
  let archiveModPromise = null;
  async function loadLibArchive(Prog) {
    if (archiveModPromise) return archiveModPromise;
    if (Prog) Prog.show('首次加载解压组件 (libarchive.wasm)...', 20);
    archiveModPromise = (async () => {
      const mod = await importEsm('https://cdn.jsdelivr.net/npm/libarchive.js@2.0.2/dist/libarchive.js');
      const Archive = mod.Archive || mod.default?.Archive || mod.default;
      if (!Archive) throw new Error('libarchive.js 加载失败');
      const workerBlobUrl = await toBlobURL(
        'https://cdn.jsdelivr.net/npm/libarchive.js@2.0.2/dist/worker-bundle.js',
        'text/javascript'
      );
      Archive.init({ workerUrl: workerBlobUrl });
      return Archive;
    })().catch(e => { archiveModPromise = null; throw e; });
    return archiveModPromise;
  }

  async function openArchiveLazy(file, Prog = null, password = '') {
    const Archive = await loadLibArchive(Prog);
    if (Prog) Prog.update('正在读取归档目录头 (按需流式索引)...', 45);
    const archive = await Archive.open(file);
    if (password && typeof archive.usePassword === 'function') {
      await archive.usePassword(password);
    }
    let hasEncrypted = false;
    if (typeof archive.hasEncryptedData === 'function') {
      try { hasEncrypted = !!(await archive.hasEncryptedData()); } catch {}
    }
    if (hasEncrypted && !password) {
      const err = new Error('归档包含加密数据，需要输入解压密码');
      err.needPassword = true;
      throw err;
    }
    if (typeof archive.getFilesArray === 'function') {
      try {
        const arr = await archive.getFilesArray();
        if (Array.isArray(arr) && arr.length) {
          if (password && arr[0]?.file && typeof arr[0].file.extract === 'function') {
            let probe = arr[0];
            for (const x of arr) {
              if (x?.file && (x.file.size || 0) < (probe.file.size || Infinity)) probe = x;
            }
            if (probe?.file && (probe.file.size || 0) <= 16 * 1024 * 1024) {
              probe._prefetched = await probe.file.extract();
            }
          }
          const items = arr.map(ent => {
            const cf = ent.file;
            const rawPath = (ent.path ? ent.path.replace(/\/+$/, '') + '/' : '') + (cf?.name || '');
            const cleanPath = rawPath.replace(/^\/+/, '');
            return {
              name: cleanPath,
              usize: Number(cf?.size || 0),
              lazy: true,
              extractBytes: async () => {
                if (ent._cachedU8) return ent._cachedU8;
                const fObj = ent._prefetched || (await cf.extract());
                ent._prefetched = null;
                const u8 = new Uint8Array(await fObj.arrayBuffer());
                if (u8.byteLength <= 16 * 1024 * 1024) ent._cachedU8 = u8;
                return u8;
              }
            };
          }).filter(x => x.name && !x.name.endsWith('/'));
          if (Prog) Prog.update('目录索引完成', 100);
          return items;
        }
      } catch (e) {
        const msg = String(e?.message || e || '');
        if (/pass|encrypt|key|decrypt/i.test(msg) || hasEncrypted) {
          const err = new Error('归档目录或数据已加密，或口令错误：' + msg);
          err.needPassword = true;
          throw err;
        }
      }
    }
    return extractArchive(file, Prog, password);
  }

  async function extractArchive(file, Prog = null, password = '') {
    const Archive = await loadLibArchive(Prog);
    if (Prog) Prog.update('正在解压归档内容...', 55);
    const archive = await Archive.open(file);
    if (password && typeof archive.usePassword === 'function') {
      await archive.usePassword(password);
    }
    let obj;
    try {
      obj = await archive.extractFiles();
    } catch (e) {
      const msg = String(e?.message || e || '');
      const err = new Error('归档解压失败（可能已加密或口令错误）：' + msg);
      err.needPassword = /pass|encrypt|key|decrypt/i.test(msg) || !password;
      throw err;
    }
    const items = [];
    const walk = (node, prefix) => {
      if (!node || typeof node !== 'object') return;
      for (const [k, v] of Object.entries(node)) {
        const full = prefix ? `${prefix}/${k}` : k;
        if (v instanceof File || v instanceof Blob) {
          items.push({
            name: full,
            usize: v.size || 0,
            file: v,
            extractBytes: async () => new Uint8Array(await v.arrayBuffer())
          });
        } else if (v && typeof v === 'object') {
          walk(v, full);
        }
      }
    };
    walk(obj, '');
    if (Prog) Prog.update('解压完成', 100);
    return items;
  }


  /* ============================================================================
   * 9. COMPLETE PDF CONVERSION & MANIPULATION (pdf.js + pdf-lib + OOXML .docx)
   * ============================================================================ */
  let pdfLibPromise = null;
  async function loadPdfLib(Prog) {
    if (window.PDFLib) return window.PDFLib;
    if (pdfLibPromise) return pdfLibPromise;
    if (Prog) Prog.show('首次加载 PDF 编辑引擎 (pdf-lib)...', 20);
    pdfLibPromise = loadScript('https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js')
      .then(() => { if (!window.PDFLib) throw new Error('pdf-lib 加载失败'); return window.PDFLib; })
      .catch(e => { pdfLibPromise = null; throw e; });
    return pdfLibPromise;
  }

  async function openPdfJsDoc(data, password) {
    const pdfjs = await loadPdfJs(null);
    const params = {
      data,
      cMapUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/standard_fonts/'
    };
    if (password) params.password = password;
    try {
      return await pdfjs.getDocument(params).promise;
    } catch (err) {
      if (err && (err.name === 'PasswordException' || /password/i.test(err.message || ''))) {
        const e = new Error('该 PDF 受密码保护，请输入打开密码后重试');
        e.code = 'PDF_PASSWORD_REQUIRED';
        throw e;
      }
      throw err;
    }
  }

  function isRotatedWatermarkTransform(tr) {
    if (!tr || tr.length < 4) return false;
    if (Math.abs(tr[1]) > 0.08 || Math.abs(tr[2]) > 0.08) {
      const a1 = Math.abs(Math.atan2(tr[1], tr[0]) * 180 / Math.PI) % 90;
      if (a1 > 4 && a1 < 86) return true;
      const a2 = Math.abs(Math.atan2(tr[2], tr[3]) * 180 / Math.PI) % 90;
      if (a2 > 4 && a2 < 86) return true;
    }
    return false;
  }

  async function extractPdfStructuredText(file, { rangeSpec = '', Prog = null, parsePageRanges = null, password = '' } = {}) {
    await loadPdfJs(Prog);
    const isEn = typeof document !== 'undefined' && document.documentElement.lang === 'en';
    if (Prog) Prog.show(isEn ? 'Parsing PDF text & layout...' : '正在解析 PDF 文字与版面坐标...', 15);
    const data = new Uint8Array(await file.arrayBuffer());
    const doc = await openPdfJsDoc(data, password);
    const total = doc.numPages;
    const pages = (rangeSpec && rangeSpec.trim() && parsePageRanges)
      ? parsePageRanges(rangeSpec, total)
      : Array.from({ length: total }, (_, i) => i + 1);
    const rawPageItems = [];
    const allHeights = [];
    const sampledGrids = [];
    let lastUi = 0;
    for (let idx = 0; idx < pages.length; idx++) {
      if (Prog && Prog.canceled) break;
      const pno = pages[idx];
      const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
      if (idx === 0 || idx === pages.length - 1 || now - lastUi > 55) {
        lastUi = now;
        if (Prog) Prog.update(isEn ? `Parsing page ${idx + 1}/${pages.length}...` : `解析第 ${idx + 1}/${pages.length} 页版面与文字...`, 15 + ((idx + 1) / pages.length) * 78);
        await fastYield();
      }
      const page = await doc.getPage(pno);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent({ disableCombineTextItems: true });
      const ownGrids = (idx < 5 || pages.length <= 20) ? await extractPageVerticalGridLines(page) : [];
      if (ownGrids.length) sampledGrids.push(...ownGrids);
      const styles = tc.styles || {};
      const items = [];
      for (const it of tc.items) {
        if (!it || typeof it.str !== 'string' || !it.str.trim()) continue;
        const tr = it.transform || [12, 0, 0, 12, 0, 0];
        if (isRotatedWatermarkTransform(tr)) continue;
        const x = tr[4] || 0;
        const y = tr[5] || 0;
        const h = Math.max(6, Math.min(72, it.height || Math.hypot(tr[0], tr[1]) || Math.abs(tr[3]) || 11));
        const w = Math.max(0, it.width || (it.str.length * h * 0.52));
        const st = styles[it.fontName] || {};
        const fnStr = String(it.fontName || '') + ' ' + String(st.fontFamily || '');
        const bold = /bold|black|heavy|semibold|demi|medi/i.test(fnStr);
        const italic = /italic|oblique/i.test(fnStr);
        items.push({ x, y, w, h, str: it.str, bold, italic });
        if (allHeights.length < 12000) allHeights.push(h);
      }
      rawPageItems.push({ pno, width: vp.width || 595.28, height: vp.height || 841.89, items, ownGrids });
      try { page.cleanup(); } catch {}
    }

    sampledGrids.sort((a, b) => a - b);
    const gridClusters = [];
    for (const gx of sampledGrids) {
      const last = gridClusters[gridClusters.length - 1];
      if (last && Math.abs(gx - last.x) <= 3.2) { last.xs.push(gx); last.x = last.xs.reduce((a, b) => a + b, 0) / last.xs.length; }
      else gridClusters.push({ x: gx, xs: [gx] });
    }
    const sharedGridXs = gridClusters.filter(g => g.xs.length >= (rawPageItems.length >= 3 ? 2 : 1)).map(g => g.x);

    // Detect repeated oversized horizontal mid-page overlay watermarks across >= 3 pages
    const midWatermarks = new Set();
    if (rawPageItems.length >= 3 && allHeights.length >= 10) {
      allHeights.sort((a, b) => a - b);
      const medH = allHeights[allHeights.length >> 1] || 11;
      const wmCounts = new Map();
      for (const pg of rawPageItems) {
        const seenOnPage = new Set();
        for (const it of pg.items) {
          if (it.h < medH * 1.32) continue;
          if (it.y < pg.height * 0.12 || it.y > pg.height * 0.88) continue;
          const key = `${Math.round(it.x / 6)}:${Math.round(it.y / 6)}:${it.str.trim()}`;
          if (!seenOnPage.has(key)) {
            seenOnPage.add(key);
            wmCounts.set(key, (wmCounts.get(key) || 0) + 1);
          }
        }
      }
      const minHits = Math.max(3, Math.ceil(rawPageItems.length * 0.5));
      for (const [k, cnt] of wmCounts) if (cnt >= minHits) midWatermarks.add(k);
    }

    const out = [];
    for (const pg of rawPageItems) {
      const rowMap = [];
      for (const it of pg.items) {
        if (midWatermarks.size) {
          const key = `${Math.round(it.x / 6)}:${Math.round(it.y / 6)}:${it.str.trim()}`;
          if (midWatermarks.has(key)) continue;
        }
        let row = rowMap.find(r => Math.abs(r.y - it.y) < Math.max(2.8, Math.min(r.h, it.h) * 0.45));
        if (!row) { row = { y: it.y, h: it.h, cells: [] }; rowMap.push(row); }
        row.h = Math.max(row.h, it.h);
        row.cells.push(it);
      }
      rowMap.sort((a, b) => b.y - a.y);
      const pgGrids = pg.ownGrids?.length ? pg.ownGrids : sharedGridXs;
      const lines = [];
      const tableRows = [];
      for (const r of rowMap) {
        r.cells.sort((a, b) => a.x - b.x);
        const segs = [];
        let curSeg = null;
        let line = '', cols = [], curCol = '';
        let prevEnd = null, prevMid = null, prevFont = '';
        for (const c of r.cells) {
          const gap = prevEnd !== null ? (c.x - prevEnd) : 0;
          const mid = c.x + c.w * 0.5;
          const crossesGrid = prevMid !== null && pgGrids.length > 0 && pgGrids.some(gx => gx > Math.min(prevMid, mid) && gx < Math.max(prevMid, mid));
          if (!curSeg || crossesGrid || gap > Math.max(12, r.h * 1.25)) {
            curSeg = { x: c.x, endX: c.x + c.w, runs: [{ text: c.str, size: c.h, bold: c.bold, italic: c.italic }] };
            segs.push(curSeg);
            if (prevEnd !== null) {
              if (curCol.trim()) cols.push(curCol.trim());
              curCol = c.str;
              line += '  ' + c.str;
            } else {
              curCol = c.str;
              line = c.str;
            }
          } else {
            const needSp = gap > r.h * 0.24 && !curSeg.runs[curSeg.runs.length - 1].text.endsWith(' ') && !c.str.startsWith(' ');
            const txtAdd = (needSp ? ' ' : '') + c.str;
            const last = curSeg.runs[curSeg.runs.length - 1];
            if (last && last.bold === c.bold && last.italic === c.italic && Math.abs(last.size - c.h) < 0.8) {
              last.text += txtAdd;
            } else {
              curSeg.runs.push({ text: txtAdd, size: c.h, bold: c.bold, italic: c.italic });
            }
            curSeg.endX = Math.max(curSeg.endX, c.x + c.w);
            curCol += txtAdd;
            line += txtAdd;
          }
          prevEnd = Math.max(prevEnd ?? -1e9, c.x + c.w);
          prevMid = mid;
        }
        if (curCol.trim()) cols.push(curCol.trim());
        const clean = line.replace(/\s+$/g, '');
        if (clean.trim()) {
          const minX = segs[0].x;
          const maxX = segs[segs.length - 1].endX;
          lines.push({ text: clean, size: r.h, y: r.y, minX, maxX, segs });
          tableRows.push(cols.length ? cols : [clean.trim()]);
        }
      }
      out.push({ page: pg.pno, width: pg.width, height: pg.height, lines, tableRows });
    }
    try { await doc.destroy(); } catch {}
    if (Prog) Prog.hide();
    return out;
  }

  function xmlEsc(s) {
    return String(s ?? '')
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  async function buildScannedPdfDocx(file, { rangeSpec = '', Prog = null, parsePageRanges = null, buildZip, password = '' } = {}) {
    if (Prog) Prog.show('检测到纯扫描件，正在按页面图像生成 Word...', 10);
    const data = new Uint8Array(await file.arrayBuffer());
    const doc = await openPdfJsDoc(data, password);
    const total = doc.numPages;
    const pages = (rangeSpec && rangeSpec.trim() && parsePageRanges)
      ? parsePageRanges(rangeSpec, total)
      : Array.from({ length: total }, (_, i) => i + 1);
    const maxPages = Math.min(pages.length, 60);
    const mediaEntries = [];
    const relItems = ['<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'];
    const bodyParts = [];
    let firstW = 595.28, firstH = 841.89;

    for (let i = 0; i < maxPages; i++) {
      if (Prog && Prog.canceled) break;
      const pno = pages[i];
      if (Prog) Prog.update(`正在渲染第 ${pno}/${total} 页并嵌入 Word...`, 12 + ((i + 1) / maxPages) * 80);
      const page = await doc.getPage(pno);
      const vp1 = page.getViewport({ scale: 1 });
      if (i === 0) { firstW = vp1.width || 595.28; firstH = vp1.height || 841.89; }
      const scale = Math.min(2.0, Math.sqrt(4_500_000 / Math.max(1, vp1.width * vp1.height)));
      const vp = page.getViewport({ scale });
      const cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(vp.width));
      cv.height = Math.max(1, Math.round(vp.height));
      await page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
      const blob = await new Promise(res => cv.toBlob(res, 'image/jpeg', 0.88));
      cv.width = 0; cv.height = 0;
      const imgBytes = new Uint8Array(await blob.arrayBuffer());
      const rId = `rImg${i + 1}`;
      const fname = `media/page_${i + 1}.jpg`;
      mediaEntries.push({ name: `word/${fname}`, data: imgBytes });
      relItems.push(`<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${fname}"/>`);
      const cx = Math.round(vp1.width * 12700);
      const cy = Math.round(vp1.height * 12700);
      bodyParts.push(`<w:p><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${i + 1}" name="Page ${pno}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${i + 1}" name="page_${i + 1}.jpg"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`);
      if (i < maxPages - 1) bodyParts.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
    }
    try { await doc.destroy(); } catch {}
    if (Prog) Prog.hide();
    const pgW = Math.round(firstW * 20), pgH = Math.round(firstH * 20);
    const orient = pgW > pgH ? ' w:orient="landscape"' : '';
    const enc = new TextEncoder();
    const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
<w:body>${bodyParts.join('')}<w:sectPr><w:pgSz w:w="${pgW}" w:h="${pgH}"${orient}/><w:pgMar w:top="0" w:right="0" w:bottom="0" w:left="0"/></w:sectPr></w:body></w:document>`;
    const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
</w:styles>`;
    const ctXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Default Extension="jpg" ContentType="image/jpeg"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;
    const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;
    const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relItems.join('')}</Relationships>`;
    const zipBlob = buildZip([
      { name: '[Content_Types].xml', data: enc.encode(ctXml) },
      { name: '_rels/.rels', data: enc.encode(relsXml) },
      { name: 'word/_rels/document.xml.rels', data: enc.encode(docRelsXml) },
      { name: 'word/styles.xml', data: enc.encode(stylesXml) },
      { name: 'word/document.xml', data: enc.encode(docXml) },
      ...mediaEntries
    ]);
    return { blob: new Blob([zipBlob], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }), mode: 'scanned' };
  }

  function joinSmartText(a, b) {
    const t1 = String(a || '').replace(/\s+$/g, '');
    const t2 = String(b || '').replace(/^\s+/g, '');
    if (!t1) return t2;
    if (!t2) return t1;
    if (t1.endsWith('-') && /^[A-Za-z]/.test(t2)) return t1.slice(0, -1) + t2;
    const lastCh = t1[t1.length - 1], firstCh = t2[0];
    const isCjk = c => /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(c);
    if (isCjk(lastCh) && isCjk(firstCh)) return t1 + t2;
    return t1 + ' ' + t2;
  }

  function buildEditablePdfLayout(pages, { autoFix = true } = {}) {
    const stats = { mergedLines: 0, removedHeaders: 0, tablesDetected: 0, centeredDetected: 0 };
    if (!pages || !pages.length) return { pages: [], stats };

    // Detect repeating header/footer strings across pages when >= 2 pages
    const edgeCounts = new Map();
    if (autoFix && pages.length >= 2) {
      pages.forEach(pg => {
        const pH = pg.height || 841.89;
        const seen = new Set();
        pg.lines.forEach(ln => {
          const isEdge = ln.y > pH * 0.90 || ln.y < pH * 0.10;
          if (!isEdge) return;
          const norm = ln.text.replace(/\d+/g, '#').trim();
          if (norm.length <= 60 && !seen.has(norm)) {
            seen.add(norm);
            edgeCounts.set(norm, (edgeCounts.get(norm) || 0) + 1);
          }
        });
      });
    }

    const allLines = pages.flatMap(p => p.lines);
    const avgBodySize = allLines.length
      ? allLines.map(l => l.size).sort((a, b) => a - b)[Math.floor(allLines.length * 0.45)]
      : 11;
    const minLeftPt = allLines.length ? Math.max(24, Math.min(90, Math.min(...allLines.map(l => l.minX)) * 0.92)) : 56;
    const firstW = pages[0].width || 595.28;
    const maxRightPt = allLines.length ? Math.min(firstW - 24, Math.max(...allLines.map(l => l.maxX))) : (firstW - 56);
    const rightMarginPt = Math.max(24, Math.min(90, firstW - maxRightPt));
    const usableW = Math.max(200, firstW - minLeftPt - rightMarginPt);

    let uid = 1;
    const outPages = pages.map(pg => {
      const pW = pg.width || firstW, pH = pg.height || 841.89;
      const lines = pg.lines.filter(ln => {
        if (!autoFix) return true;
        const isEdge = ln.y > pH * 0.90 || ln.y < pH * 0.10;
        if (!isEdge) return true;
        const trimmed = ln.text.trim();
        if (/^(?:[-—–]\s*)?\d{1,4}(?:\s*[-—–])?$/.test(trimmed) || /^第\s*\d+\s*页(?:\s*[/／共]\s*\d+\s*页?)?$/.test(trimmed) || /^Page\s+\d+(?:\s+of\s+\d+)?$/i.test(trimmed)) {
          stats.removedHeaders++;
          return false;
        }
        const norm = trimmed.replace(/\d+/g, '#');
        if (pages.length >= 2 && (edgeCounts.get(norm) || 0) >= Math.max(2, Math.ceil(pages.length * 0.5))) {
          stats.removedHeaders++;
          return false;
        }
        return true;
      });

      const blocks = [];
      let i = 0;
      while (i < lines.length) {
        // Table detection: >= 2 consecutive rows with matching >= 2 segments
        if (lines[i].segs && lines[i].segs.length >= 2) {
          let j = i;
          const colCount = lines[i].segs.length;
          while (j < lines.length && lines[j].segs && lines[j].segs.length === colCount && (j === i || (lines[j - 1].y - lines[j].y) < lines[j - 1].size * 2.8)) {
            j++;
          }
          if (j - i >= 2 && colCount >= 2 && colCount <= 8) {
            const slice = lines.slice(i, j);
            const rows = slice.map(l => l.segs.map(s => s.runs.map(r => r.text).join('').trim()));
            const bx = Math.min(...slice.map(l => l.minX));
            const bMaxX = Math.max(...slice.map(l => l.maxX));
            const topY = Math.max(...slice.map(l => l.y + l.size));
            const botY = Math.min(...slice.map(l => l.y));
            stats.tablesDetected++;
            blocks.push({
              id: 'b' + (uid++),
              type: 'table',
              align: 'left',
              bold: false,
              italic: false,
              size: Math.round(slice[0].size * 10) / 10,
              indentPt: Math.max(0, Math.round(bx - minLeftPt)),
              text: rows.map(r => r.join(' | ')).join('\n'),
              rows,
              bbox: { x: bx, y: botY, w: Math.max(20, bMaxX - bx), h: Math.max(14, topY - botY) }
            });
            i = j;
            continue;
          }
        }

        const ln = lines[i];
        const firstRun = ln.segs?.[0]?.runs?.[0] || {};
        const bold = Boolean(firstRun.bold || (ln.segs && ln.segs.every(s => s.runs.every(r => r.bold))));
        const italic = Boolean(firstRun.italic);
        const centerX = (ln.minX + ln.maxX) / 2;
        const isCentered = (ln.segs?.length || 1) === 1 && Math.abs(centerX - pW / 2) < 18 && (ln.minX - minLeftPt) > 22 && (pW - rightMarginPt - ln.maxX) > 22;
        const isRight = !isCentered && (ln.segs?.length || 1) === 1 && (ln.minX - minLeftPt) > usableW * 0.45 && Math.abs((pW - rightMarginPt) - ln.maxX) < 22;
        if (isCentered) stats.centeredDetected++;
        const align = isCentered ? 'center' : isRight ? 'right' : 'left';
        let type = 'p';
        if (ln.size >= avgBodySize * 1.38 && ln.text.length < 90) type = 'h1';
        else if ((ln.size >= avgBodySize * 1.18 || (bold && isCentered)) && ln.text.length < 100) type = 'h2';

        const blk = {
          id: 'b' + (uid++),
          type,
          align,
          bold: bold || type === 'h1' || type === 'h2',
          italic,
          size: Math.round(ln.size * 10) / 10,
          indentPt: align === 'left' ? Math.max(0, Math.round(ln.minX - minLeftPt)) : 0,
          text: ln.text,
          segs: ln.segs,
          y: ln.y,
          bbox: { x: ln.minX, y: ln.y, w: Math.max(16, ln.maxX - ln.minX), h: Math.max(10, ln.size * 1.2) }
        };

        // Smart Paragraph Reflow: merge hard-wrapped body lines automatically
        const prev = blocks[blocks.length - 1];
        if (autoFix && prev && prev.type === 'p' && blk.type === 'p' && prev.align === 'left' && blk.align === 'left'
            && prev.bold === blk.bold && Math.abs(prev.size - blk.size) < 1.5
            && Math.abs(prev.indentPt - blk.indentPt) < 28
            && (prev.segs?.length || 1) === 1 && (blk.segs?.length || 1) === 1
            && !/^\s*(?:[-•·*▪▸]|\d+[.、)）]|[（(]\d+[)）])/.test(blk.text)) {
          const dy = (prev.y ?? 0) - ln.y;
          const prevEndRatio = ((prev.bbox.x + prev.bbox.w) - minLeftPt) / usableW;
          const endsHard = /[。！？.!?:：；;]$/.test(prev.text.trim());
          if (dy > 0 && dy < prev.size * 2.1 && prevEndRatio > 0.65 && !endsHard) {
            prev.text = joinSmartText(prev.text, blk.text);
            prev.y = ln.y;
            const top = Math.max(prev.bbox.y + prev.bbox.h, blk.bbox.y + blk.bbox.h);
            const bot = Math.min(prev.bbox.y, blk.bbox.y);
            const left = Math.min(prev.bbox.x, blk.bbox.x);
            const right = Math.max(prev.bbox.x + prev.bbox.w, blk.bbox.x + blk.bbox.w);
            prev.bbox = { x: left, y: bot, w: right - left, h: top - bot };
            stats.mergedLines++;
            i++;
            continue;
          }
        }
        blocks.push(blk);
        i++;
      }
      return { page: pg.page, width: pW, height: pH, minLeftPt, rightMarginPt, usableW, blocks };
    });

    return { pages: outPages, stats };
  }

  function buildDocxFromEditableLayout(layoutPages, buildZip) {
    const firstPg = layoutPages[0] || { width: 595.28, height: 841.89, minLeftPt: 56, rightMarginPt: 56, usableW: 483 };
    const ptW = firstPg.width || 595.28, ptH = firstPg.height || 841.89;
    const mL = Math.round((firstPg.minLeftPt || 56) * 20), mR = Math.round((firstPg.rightMarginPt || 56) * 20);
    const usableW = firstPg.usableW || Math.max(200, ptW - 112);

    const bodyParts = [];
    layoutPages.forEach((pg, pi) => {
      const blocks = (pg.blocks || []).filter(b => !b.removed);
      blocks.forEach(b => {
        if (b.type === 'table' && Array.isArray(b.rows) && b.rows.length) {
          const cols = Math.max(...b.rows.map(r => r.length), 1);
          const colW = Math.max(600, Math.round((usableW * 20) / cols));
          const gridXml = `<w:tblGrid>${Array.from({ length: cols }, () => `<w:gridCol w:w="${colW}"/>`).join('')}</w:tblGrid>`;
          const rowsXml = b.rows.map(r => {
            const cells = Array.from({ length: cols }, (_, ci) => {
              const txt = xmlEsc(r[ci] ?? '');
              return `<w:tc><w:tcPr><w:tcW w:w="${colW}" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:before="30" w:after="30"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="PingFang SC"/><w:sz w:val="${Math.max(14, Math.round((b.size || 10.5) * 2))}"/></w:rPr><w:t xml:space="preserve">${txt}</w:t></w:r></w:p></w:tc>`;
            }).join('');
            return `<w:tr>${cells}</w:tr>`;
          }).join('');
          bodyParts.push(`<w:tbl><w:tblPr><w:tblW w:w="${Math.round(usableW * 20)}" w:type="dxa"/><w:tblBorders><w:top w:val="single" w:sz="4" w:color="CBD5E1"/><w:bottom w:val="single" w:sz="4" w:color="CBD5E1"/><w:insideH w:val="single" w:sz="4" w:color="E2E8F0"/><w:left w:val="none"/><w:right w:val="none"/><w:insideV w:val="none"/></w:tblBorders></w:tblPr>${gridXml}${rowsXml}</w:tbl>`);
          return;
        }
        const szPt = b.type === 'h1' ? Math.max(16, b.size || 16) : b.type === 'h2' ? Math.max(13.5, b.size || 13.5) : (b.size || 11);
        const sz = Math.max(12, Math.min(96, Math.round(szPt * 2)));
        const pPr = [`<w:spacing w:before="${b.type === 'h1' ? 200 : b.type === 'h2' ? 140 : 60}" w:after="60" w:line="${Math.round(szPt * 24)}" w:lineRule="auto"/>`];
        if (b.align === 'center') pPr.push('<w:jc w:val="center"/>');
        else if (b.align === 'right') pPr.push('<w:jc w:val="right"/>');
        else if ((b.indentPt || 0) > 2) pPr.push(`<w:ind w:left="${Math.min(Math.round(usableW * 14), Math.round(b.indentPt * 20))}"/>`);
        const boldTag = (b.bold || b.type === 'h1' || b.type === 'h2') ? '<w:b/>' : '';
        const itTag = b.italic ? '<w:i/>' : '';
        if (!b.edited && Array.isArray(b.segs) && b.segs.length > 1) {
          const baseLeft = pg.minLeftPt || firstPg.minLeftPt || 56;
          const tabStops = b.segs.slice(1).map(s => `<w:tab w:val="left" w:pos="${Math.max(200, Math.round((s.x - baseLeft) * 20))}"/>`).join('');
          pPr.push(`<w:tabs>${tabStops}</w:tabs>`);
          const runsXml = b.segs.map((s, si) => {
            const segTxt = s.runs.map(r => r.text).join('');
            return (si > 0 ? '<w:r><w:tab/></w:r>' : '') + `<w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="PingFang SC"/>${boldTag}${itTag}<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr><w:t xml:space="preserve">${xmlEsc(segTxt)}</w:t></w:r>`;
          }).join('');
          bodyParts.push(`<w:p><w:pPr>${pPr.join('')}</w:pPr>${runsXml}</w:p>`);
        } else {
          bodyParts.push(`<w:p><w:pPr>${pPr.join('')}</w:pPr><w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="PingFang SC"/>${boldTag}${itTag}<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr><w:t xml:space="preserve">${xmlEsc(b.text)}</w:t></w:r></w:p>`);
        }
      });
      if (pi < layoutPages.length - 1) bodyParts.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
    });

    const pgW = Math.round(ptW * 20), pgH = Math.round(ptH * 20);
    const orient = pgW > pgH ? ' w:orient="landscape"' : '';
    const enc = new TextEncoder();
    const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:body>${bodyParts.join('')}<w:sectPr><w:pgSz w:w="${pgW}" w:h="${pgH}"${orient}/><w:pgMar w:top="1080" w:right="${mR}" w:bottom="1080" w:left="${mL}"/></w:sectPr></w:body></w:document>`;
    const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="PingFang SC"/><w:sz w:val="22"/></w:rPr></w:style>
</w:styles>`;
    const ctXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;
    const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;
    const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;
    const zipBlob = buildZip([
      { name: '[Content_Types].xml', data: enc.encode(ctXml) },
      { name: '_rels/.rels', data: enc.encode(relsXml) },
      { name: 'word/_rels/document.xml.rels', data: enc.encode(docRelsXml) },
      { name: 'word/styles.xml', data: enc.encode(stylesXml) },
      { name: 'word/document.xml', data: enc.encode(docXml) }
    ]);
    return new Blob([zipBlob], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  }

  async function renderSinglePdfPageToCanvas(file, pageNo, canvas, { password = '', maxWidth = 640 } = {}) {
    const data = new Uint8Array(await file.arrayBuffer());
    const doc = await openPdfJsDoc(data, password);
    const pno = Math.max(1, Math.min(doc.numPages, pageNo || 1));
    const page = await doc.getPage(pno);
    const vp1 = page.getViewport({ scale: 1 });
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssScale = Math.min(1.8, maxWidth / Math.max(1, vp1.width));
    const vp = page.getViewport({ scale: cssScale * dpr });
    canvas.width = Math.max(1, Math.round(vp.width));
    canvas.height = Math.max(1, Math.round(vp.height));
    canvas.style.width = Math.round(vp1.width * cssScale) + 'px';
    canvas.style.height = Math.round(vp1.height * cssScale) + 'px';
    await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
    try { await doc.destroy(); } catch {}
    return { page: pno, widthPt: vp1.width, heightPt: vp1.height, cssScale };
  }

  async function convertPdfToDocx(file, { rangeSpec = '', Prog = null, parsePageRanges = null, buildZip, password = '', autoFix = true } = {}) {
    const pages = await extractPdfStructuredText(file, { rangeSpec, Prog, parsePageRanges, password });
    const hasText = pages.some(p => p.lines.length > 0);
    if (!hasText) {
      const res = await buildScannedPdfDocx(file, { rangeSpec, Prog, parsePageRanges, buildZip, password });
      return {
        ...(typeof res === 'object' && res?.blob ? res : { blob: res, mode: 'scanned' }),
        report: {
          kind: 'docx', status: 'warn', mode: 'scanned',
          pages: pages.length, emptyPages: pages.map(p => p.page), samplePages: [pages[0]?.page || 1],
          checks: [{ name: '文字层检测', ok: false, detail: '未检出内嵌文字层，已按原版页面图像嵌入 Word（不可直接编辑文字，如需可编辑文字请先做 OCR）' }],
          warnings: ['该 PDF 为扫描图像页，生成的 Word 以页面图片形式保留版面。']
        }
      };
    }
    const { pages: layoutPages, stats } = buildEditablePdfLayout(pages, { autoFix });
    const blob = buildDocxFromEditableLayout(layoutPages, buildZip);
    const report = auditPdfDocxConversion(pages, layoutPages, stats);
    return { blob, mode: 'layout', stats, report };
  }

  function countGarbledChars(str) {
    let total = 0, bad = 0;
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      if (code <= 32 || code === 0x00A0 || code === 0x3000) continue;
      total++;
      if (code === 0xFFFD || (code >= 0xE000 && code <= 0xF8FF) || (code < 32 && code !== 9 && code !== 10 && code !== 13)) {
        bad++;
      }
    }
    return { total, bad };
  }

  function auditPdfDocxConversion(rawPages, layoutPages, stats) {
    let rawChars = 0, badChars = 0, outChars = 0;
    const emptyPages = [];
    for (const p of rawPages) {
      const txt = p.lines.map(l => l.text).join('\n');
      if (!p.lines.length) emptyPages.push(p.page);
      const g = countGarbledChars(txt);
      rawChars += g.total;
      badChars += g.bad;
    }
    for (const lp of layoutPages) {
      for (const b of lp.blocks) {
        if (b.removed) continue;
        const t = b.type === 'table' && b.rows ? b.rows.map(r => r.join('')).join('') : (b.text || '');
        outChars += countGarbledChars(t).total;
      }
    }
    const isEn = typeof document !== 'undefined' && document.documentElement.lang === 'en';
    const garbledRate = rawChars ? badChars / rawChars : 0;
    const retention = rawChars ? Math.min(1, outChars / Math.max(1, rawChars * 0.96)) : 1;
    const warnings = [];
    const checks = [
      {
        name: isEn ? 'Font & Encoding' : '字体编码检查',
        ok: garbledRate < 0.02,
        detail: garbledRate < 0.001
          ? (isEn ? `Clean (${rawChars.toLocaleString()} chars, 0 garbled)` : `正常（共 ${rawChars.toLocaleString()} 字，未见乱码字符）`)
          : (isEn ? `${badChars} abnormal glyphs (${(garbledRate * 100).toFixed(1)}%)` : `检出 ${badChars} 个异常编码字符（占比 ${(garbledRate * 100).toFixed(1)}%）`)
      },
      {
        name: isEn ? 'Text Completeness' : '文本完整度',
        ok: retention >= 0.88 && emptyPages.length === 0,
        detail: isEn
          ? `~${(Math.min(100, (outChars / Math.max(1, rawChars)) * 100)).toFixed(1)}% retained${emptyPages.length ? ` · ${emptyPages.length} page(s) without text` : ''}`
          : `保留率约 ${(Math.min(100, (outChars / Math.max(1, rawChars)) * 100)).toFixed(1)}%${emptyPages.length ? ` · ${emptyPages.length} 页无文字层` : ''}`
      },
      {
        name: isEn ? 'Layout Structure' : '版面结构识别',
        ok: true,
        detail: isEn
          ? `${stats?.tablesDetected || 0} table(s) · ${stats?.mergedLines || 0} merged line(s) · ${stats?.removedHeaders || 0} header/footer(s) stripped`
          : `识别表格 ${stats?.tablesDetected || 0} 处 · 合并断行 ${stats?.mergedLines || 0} 处 · 去掉重复页眉页码 ${stats?.removedHeaders || 0} 处`
      }
    ];
    if (garbledRate >= 0.02) warnings.push(isEn ? `Detected ${(garbledRate * 100).toFixed(1)}% abnormal font mappings; run "OCR Cross-Check" to verify.` : `检出 ${(garbledRate * 100).toFixed(1)}% 的字体映射异常字符（私用区/替换符），建议点击「OCR 抽样核验」确认文字是否正确。`);
    if (emptyPages.length) warnings.push(isEn ? `${emptyPages.length} page(s) contain no selectable text (e.g. page ${emptyPages.slice(0, 5).join(', ')}).` : `有 ${emptyPages.length} 页未提取到文字（如第 ${emptyPages.slice(0, 5).join('、')} 页），可能是空白页或扫描图片页。`);
    const samplePages = [];
    if (emptyPages.length) samplePages.push(emptyPages[0]);
    if (rawPages.length && !samplePages.includes(rawPages[0].page)) samplePages.push(rawPages[0].page);
    const chosenSamples = samplePages.slice(0, 2);
    const sampleSet = new Set(chosenSamples);
    const pageTextMap = {};
    for (const p of rawPages) {
      if (sampleSet.has(p.page)) pageTextMap[p.page] = p.lines.map(l => l.text).join('\n');
    }
    return {
      kind: 'docx',
      status: warnings.length ? 'warn' : 'ok',
      pages: rawPages.length,
      rawChars, outChars, garbledRate, emptyPages,
      samplePages: chosenSamples,
      pageTextMap,
      checks,
      warnings
    };
  }

  /* ---------- PDF → Excel: table column detection & conversion verification ----------
   * 1. Read every text item with its x / width, group items into rows by baseline y.
   *    Items that contain 2+ consecutive spaces are split, so rows emitted as one
   *    text run still yield separate cells.
   * 2. Extract vertical table border lines from PDF vector paths on sampled pages,
   *    and combine them with text-free vertical gutters (ignoring wide spanning titles/headers).
   * 3. Unify canonical column boundaries across multi-page tables so outlier/short pages
   *    keep identical A/B/C... column alignment, then run a 6-point format & OCR-ready audit.
   */
  function pdfCellValue(s) {
    const t = String(s ?? '').trim();
    if (!t) return '';
    const plain = /^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(t);
    const grouped = !plain && /^-?[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/.test(t);
    if (!plain && !grouped) return t;
    const n = Number(t.replace(/,/g, ''));
    if (!Number.isFinite(n) || Math.abs(n) >= 1e15) return t;
    const dec = (t.split('.')[1] || '').length;
    if (!grouped && !dec) return n;
    return { t: 'n', v: n, z: (grouped ? '#,##0' : '0') + (dec ? '.' + '0'.repeat(dec) : '') };
  }

  async function extractPageVerticalGridLines(page) {
    try {
      const opList = await page.getOperatorList();
      const fnArr = opList?.fnArray, argsArr = opList?.argsArray;
      if (!fnArr || !argsArr) return [];
      const mul = (m1, m2) => [
        m1[0] * m2[0] + m1[2] * m2[1],
        m1[1] * m2[0] + m1[3] * m2[1],
        m1[0] * m2[2] + m1[2] * m2[3],
        m1[1] * m2[2] + m1[3] * m2[3],
        m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
        m1[1] * m2[4] + m1[3] * m2[5] + m1[5]
      ];
      const pt = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
      let ctm = [1, 0, 0, 1, 0, 0];
      const stack = [];
      const segs = [];
      const rec = (x1, y1, x2, y2) => {
        if (Math.abs(x1 - x2) <= 1.6 && Math.abs(y1 - y2) >= 14) {
          segs.push({ x: (x1 + x2) * 0.5, y0: Math.min(y1, y2), y1: Math.max(y1, y2) });
        }
      };
      for (let i = 0; i < fnArr.length; i++) {
        const fn = fnArr[i], a = argsArr[i];
        if (fn === 10) stack.push(ctm.slice()); // OPS.save
        else if (fn === 11) ctm = stack.pop() || [1, 0, 0, 1, 0, 0]; // OPS.restore
        else if (fn === 12 && Array.isArray(a) && a.length >= 6) ctm = mul(ctm, a); // OPS.transform
        else if (fn === 91 && Array.isArray(a) && Array.isArray(a[0]) && a[1]) { // OPS.constructPath
          const ops = a[0], c = a[1];
          let p = 0, cx = 0, cy = 0, sx = 0, sy = 0;
          for (let j = 0; j < ops.length; j++) {
            const op = ops[j];
            if (op === 13) { [cx, cy] = pt(ctm, c[p++], c[p++]); sx = cx; sy = cy; }
            else if (op === 14) { const [nx, ny] = pt(ctm, c[p++], c[p++]); rec(cx, cy, nx, ny); cx = nx; cy = ny; }
            else if (op === 15) { p += 4; [cx, cy] = pt(ctm, c[p++], c[p++]); }
            else if (op === 16 || op === 17) { p += 2; [cx, cy] = pt(ctm, c[p++], c[p++]); }
            else if (op === 18) { rec(cx, cy, sx, sy); cx = sx; cy = sy; }
            else if (op === 19) {
              const rx = c[p++], ry = c[p++], rw = c[p++], rh = c[p++];
              const [x0, y0] = pt(ctm, rx, ry), [x1, y1] = pt(ctm, rx + rw, ry + rh);
              if (Math.abs(x1 - x0) <= 2.4) rec((x0 + x1) * 0.5, y0, (x0 + x1) * 0.5, y1);
              else { rec(x0, y0, x0, y1); rec(x1, y0, x1, y1); }
            }
          }
        }
      }
      if (!segs.length) return [];
      segs.sort((p, q) => p.x - q.x);
      const clusters = [];
      for (const sg of segs) {
        const last = clusters[clusters.length - 1];
        if (last && Math.abs(sg.x - last.meanX) <= 2.8) {
          last.xs.push(sg.x);
          last.meanX = last.xs.reduce((s, v) => s + v, 0) / last.xs.length;
          last.ivs.push([sg.y0, sg.y1]);
        } else {
          clusters.push({ meanX: sg.x, xs: [sg.x], ivs: [[sg.y0, sg.y1]] });
        }
      }
      const lines = [];
      for (const cl of clusters) {
        cl.ivs.sort((p, q) => p[0] - q[0]);
        let span = 0, a0 = cl.ivs[0][0], a1 = cl.ivs[0][1];
        for (let i = 1; i < cl.ivs.length; i++) {
          if (cl.ivs[i][0] <= a1 + 2) a1 = Math.max(a1, cl.ivs[i][1]);
          else { span += a1 - a0; a0 = cl.ivs[i][0]; a1 = cl.ivs[i][1]; }
        }
        span += a1 - a0;
        if (span >= 36) lines.push(cl.meanX);
      }
      return lines;
    } catch {
      return [];
    }
  }

  function findPdfColumnSeparators(rowList, gridLines = [], opts = {}) {
    let minX = Infinity, maxX = -Infinity;
    const hs = [];
    for (const r of rowList) {
      for (const c of r.chunks) {
        if (c.x < minX) minX = c.x;
        if (c.x + c.w > maxX) maxX = c.x + c.w;
      }
      hs.push(r.h);
    }
    if (!Number.isFinite(minX) || maxX - minX < 5) return [];
    hs.sort((a, b) => a - b);
    const medH = hs[hs.length >> 1] || 10;
    const span = maxX - minX;
    const considered = rowList.filter(r => !(r.chunks.length === 1 && r.chunks[0].w > span * 0.38));
    if (considered.length < 2) return [];
    const multiRowCount = considered.filter(r => r.chunks.length >= 2).length;
    const STEP = 0.5;
    const n = Math.ceil(span / STEP) + 2;
    const cov = new Uint32Array(n);
    for (const r of considered) {
      // Ignore wide spanning group-header chunks (> 42% of table width) when multi-column body rows exist
      const chunks = multiRowCount >= 3 ? r.chunks.filter(c => c.w <= span * 0.42) : r.chunks;
      if (!chunks.length) continue;
      const marks = chunks.map(c => [
        Math.max(0, Math.floor((c.x - minX) / STEP)),
        Math.min(n - 1, Math.ceil((c.x + c.w - minX) / STEP))
      ]).sort((p, q) => p[0] - q[0]);
      let ca = -1, cb = -2;
      for (const [a, b] of marks) {
        if (a <= cb + 1) { if (b > cb) cb = b; }
        else { if (ca >= 0) for (let i = ca; i <= cb; i++) cov[i]++; ca = a; cb = b; }
      }
      if (ca >= 0) for (let i = ca; i <= cb; i++) cov[i]++;
    }
    const nr = considered.length;
    const tol = opts.relaxed
      ? Math.max(1, Math.floor(nr * 0.18))
      : (nr >= 20 ? Math.floor(nr * 0.06) : (nr >= 8 ? 1 : 0));
    const minRun = (opts.relaxed ? Math.max(1.0, medH * 0.2) : Math.max(1.5, medH * 0.3)) / STEP;
    const validGrids = (gridLines || []).filter(gx => gx > minX + 3 && gx < maxX - 3).sort((a, b) => a - b);
    const seps = [];
    let runStart = -1;
    for (let i = 0; i < n; i++) {
      const empty = cov[i] <= tol;
      if (empty && runStart < 0) runStart = i;
      if ((!empty || i === n - 1) && runStart >= 0) {
        const runEnd = empty ? i : i - 1;
        if (runStart > 0 && runEnd < n - 1 && runEnd - runStart + 1 >= minRun) {
          const g0 = minX + runStart * STEP;
          const g1 = minX + runEnd * STEP;
          const hitGrid = validGrids.find(gx => gx >= g0 - 3 && gx <= g1 + 3);
          seps.push(hitGrid !== undefined ? hitGrid : (g0 + g1) * 0.5);
        }
        runStart = -1;
      }
    }
    // Cross-validate remaining drawn PDF vertical grid lines (e.g. under spanning group headers)
    if (validGrids.length) {
      const maxGridCov = Math.ceil(nr * 0.25);
      const minSideRows = Math.max(1, Math.min(2, Math.floor(nr * 0.25)));
      const countRowsInBand = (xLo, xHi) => {
        let hits = 0;
        for (const r of considered) {
          if (r.chunks.some(c => c.w <= span * 0.42 && (c.x + c.w * 0.5) > xLo && (c.x + c.w * 0.5) < xHi)) hits++;
        }
        return hits;
      };
      for (const gx of validGrids) {
        if (seps.some(s => Math.abs(s - gx) <= 5)) continue;
        const centerIdx = Math.round((gx - minX) / STEP);
        let localMin = Infinity;
        for (let d = -3; d <= 3; d++) {
          const idx = centerIdx + d;
          if (idx >= 0 && idx < n && cov[idx] < localMin) localMin = cov[idx];
        }
        if (localMin > maxGridCov) continue;
        let leftB = minX, rightB = maxX;
        for (const s of seps) {
          if (s < gx && s > leftB) leftB = s;
          if (s > gx && s < rightB) rightB = s;
        }
        if (countRowsInBand(leftB, gx) >= minSideRows && countRowsInBand(gx, rightB) >= minSideRows) {
          seps.push(gx);
          seps.sort((a, b) => a - b);
        }
      }
    }
    return seps;
  }

  function pdfRowToCells(row, seps) {
    const numCols = seps.length + 1;
    const cells = new Array(numCols).fill('');
    const lastEnd = new Array(numCols).fill(null);
    for (const c of row.chunks) {
      let k = 0;
      if (seps.length) {
        const cx0 = c.x, cx1 = c.x + Math.max(0.5, c.w), mid = (cx0 + cx1) * 0.5;
        let bestOverlap = -1;
        for (let idx = 0; idx < numCols; idx++) {
          const lo = idx === 0 ? -1e9 : seps[idx - 1];
          const hi = idx === seps.length ? 1e9 : seps[idx];
          const ov = Math.max(0, Math.min(cx1, hi) - Math.max(cx0, lo));
          if (ov > bestOverlap + 0.05 || (Math.abs(ov - bestOverlap) <= 0.05 && mid >= lo && mid <= hi)) {
            bestOverlap = ov;
            k = idx;
          }
        }
      }
      if (cells[k] && lastEnd[k] !== null) {
        const gap = c.x - lastEnd[k];
        cells[k] += (gap > row.h * 0.15 ? ' ' : '') + c.str;
      } else {
        cells[k] = c.str;
      }
      lastEnd[k] = Math.max(lastEnd[k] ?? -1e9, c.x + c.w);
    }
    let end = cells.length;
    while (end > 0 && !cells[end - 1]) end--;
    return cells.slice(0, end);
  }

  function countStraddlingChunks(rows, seps) {
    let total = 0, cut = 0;
    for (const r of rows) {
      if (r.chunks.length <= 1) continue;
      for (const c of r.chunks) {
        total++;
        if (seps.some(s => c.x < s - 2.2 && c.x + c.w > s + 2.2)) cut++;
      }
    }
    return total ? cut / total : 0;
  }

  function classifyCellFormat(val) {
    const t = String(val ?? '').trim();
    if (!t) return 'empty';
    if (/^[+-]?[$¥€£]?\s*(0|[1-9]\d{0,14}|[1-9]\d{0,2}(,\d{3})+)(\.\d+)?\s*%?$/.test(t)) return 'number';
    if (/^(\d{4}[-/.年]\d{1,2}([-/.月]\d{1,2}日?)?|\d{1,2}[-/]\d{1,2}[-/]\d{2,4})(\s+\d{1,2}:\d{2}(:\d{2})?)?$/.test(t)) return 'date';
    if (/^[A-Za-z0-9][A-Za-z0-9_./:-]{1,31}$/.test(t) && /\d/.test(t)) return 'code';
    return 'text';
  }

  function colIndexToLetter(idx) {
    let n = idx + 1, s = '';
    while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
    return s;
  }

  async function inspectSamplePagesVisually(doc, pageNumbers) {
    if (typeof document === 'undefined' || !pageNumbers.length) return [];
    const results = [];
    for (const pno of pageNumbers.slice(0, 2)) {
      try {
        const page = await doc.getPage(pno);
        const vp = page.getViewport({ scale: 0.75 });
        const cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(vp.width));
        cv.height = Math.max(1, Math.round(vp.height));
        const ctx = cv.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, cv.width, cv.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        const img = ctx.getImageData(0, 0, cv.width, cv.height).data;
        const w = cv.width, h = cv.height;
        let dark = 0;
        const colDark = new Uint32Array(w);
        for (let y = 0; y < h; y++) {
          const rowOff = y * w * 4;
          for (let x = 0; x < w; x++) {
            const o = rowOff + x * 4;
            if (img[o] < 210 || img[o + 1] < 210 || img[o + 2] < 210) {
              dark++;
              colDark[x]++;
            }
          }
        }
        // Count vertical dark rules (tall vertical border lines spanning >= 25% of page height)
        let vRules = 0, inRule = false;
        const ruleThresh = Math.max(24, Math.floor(h * 0.22));
        for (let x = 4; x < w - 4; x++) {
          if (colDark[x] >= ruleThresh) { if (!inRule) { vRules++; inRule = true; } }
          else if (colDark[x] < ruleThresh * 0.5) inRule = false;
        }
        cv.width = 0; cv.height = 0;
        try { page.cleanup(); } catch {}
        results.push({ page: pno, inkRatio: dark / Math.max(1, w * h), vRules });
      } catch {}
    }
    return results;
  }

  async function extractPdfTableRows(file, { rangeSpec = '', Prog = null, parsePageRanges = null, password = '' } = {}) {
    await loadPdfJs(Prog);
    const isEn = typeof document !== 'undefined' && document.documentElement.lang === 'en';
    if (Prog) Prog.show(isEn ? 'Reading PDF text & table grid...' : '正在读取 PDF 文字与表格坐标...', 5);
    const data = new Uint8Array(await file.arrayBuffer());
    const doc = await openPdfJsDoc(data, password);
    const total = doc.numPages;
    const pageNos = (rangeSpec && rangeSpec.trim() && parsePageRanges)
      ? parsePageRanges(rangeSpec, total)
      : Array.from({ length: total }, (_, i) => i + 1);
    const gridSampleIndices = [];
    if (pageNos.length <= 50) {
      pageNos.forEach((_, i) => gridSampleIndices.push(i));
    } else {
      for (let k = 0; k < 15; k++) gridSampleIndices.push(Math.min(pageNos.length - 1, Math.round((k * (pageNos.length - 1)) / 14)));
      if (!gridSampleIndices.includes(0)) gridSampleIndices.unshift(0);
      if (pageNos.length > 1 && !gridSampleIndices.includes(1)) gridSampleIndices.push(1);
    }
    const gridByIdx = new Map();
    const preSampleIndices = gridSampleIndices.slice(0, Math.min(5, gridSampleIndices.length));
    for (const sIdx of preSampleIndices) {
      try {
        const sp = await doc.getPage(pageNos[sIdx]);
        gridByIdx.set(sIdx, await extractPageVerticalGridLines(sp));
        try { sp.cleanup(); } catch {}
      } catch {}
    }
    const preGrids = [...gridByIdx.values()].flat().sort((a, b) => a - b);
    const guardGrids = [];
    for (const gx of preGrids) {
      const last = guardGrids[guardGrids.length - 1];
      if (last && Math.abs(gx - last.x) <= 3.2) { last.xs.push(gx); last.x = last.xs.reduce((a, b) => a + b, 0) / last.xs.length; }
      else guardGrids.push({ x: gx, xs: [gx] });
    }
    const earlyGridXs = guardGrids.filter(g => g.xs.length >= (preSampleIndices.length >= 3 ? 2 : 1)).map(g => g.x);
    const gridSampleSet = new Set(gridSampleIndices);

    const pages = [];
    let lastUi = 0;
    for (let idx = 0; idx < pageNos.length; idx++) {
      if (Prog && Prog.canceled) break;
      const pno = pageNos[idx];
      const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
      if (idx === 0 || idx === pageNos.length - 1 || now - lastUi > 55) {
        lastUi = now;
        if (Prog) Prog.update(isEn ? `Reading page ${idx + 1}/${pageNos.length}...` : `读取第 ${idx + 1}/${pageNos.length} 页...`, 5 + ((idx + 1) / pageNos.length) * 72);
        await fastYield();
      }
      const page = await doc.getPage(pno);
      const tc = await page.getTextContent({ disableCombineTextItems: true });
      const gridLines = gridByIdx.has(idx)
        ? gridByIdx.get(idx)
        : (gridSampleSet.has(idx) ? await extractPageVerticalGridLines(page) : []);
      const activeGrids = gridLines.length ? gridLines : earlyGridXs;
      const rows = [];
      let rawChars = 0, badChars = 0;
      let itemSeq = 0;
      for (const it of tc.items) {
        if (!it || typeof it.str !== 'string' || !it.str.trim()) continue;
        const tr = it.transform || [12, 0, 0, 12, 0, 0];
        if (isRotatedWatermarkTransform(tr)) continue;
        const g = countGarbledChars(it.str);
        rawChars += g.total; badChars += g.bad;
        const x = tr[4] || 0;
        const y = tr[5] || 0;
        const h = Math.max(4, Math.min(72, it.height || Math.hypot(tr[0], tr[1]) || Math.hypot(tr[2], tr[3]) || Math.abs(tr[3]) || 10));
        const w = Math.max(0.1, it.width || it.str.length * h * 0.5);
        let row = null;
        for (const r of rows) {
          if (Math.abs(r.y - y) < Math.max(2, Math.min(r.h, h) * 0.5)) { row = r; break; }
        }
        if (!row) { row = { y, h, chunks: [] }; rows.push(row); }
        row.h = Math.max(row.h, h);
        const str = it.str;
        const cw = w / Math.max(1, str.length);
        const iid = ++itemSeq;
        const re = /\S+(?:[ \u00a0]\S+)*/g;
        let m;
        while ((m = re.exec(str))) row.chunks.push({ x: x + m.index * cw, w: m[0].length * cw, str: m[0], iid });
      }
      rows.sort((a, b) => b.y - a.y);
      for (const r of rows) {
        r.chunks.sort((a, b) => a.x - b.x);
        const merged = [];
        for (const c of r.chunks) {
          const last = merged[merged.length - 1];
          if (last && c.x - (last.x + last.w) < Math.max(0.8, r.h * 0.12)) {
            // Never merge two distinct PDF text items whose midpoints lie on opposite sides of a vertical grid line
            const lastMid = last.x + last.w * 0.5, cMid = c.x + c.w * 0.5;
            const crossesGrid = last.iid !== c.iid && activeGrids.some(gx =>
              gx > Math.min(lastMid, cMid) && gx < Math.max(lastMid, cMid)
            );
            if (!crossesGrid) {
              last.str += c.str;
              last.w = Math.max(last.w, c.x + c.w - last.x);
              continue;
            }
          }
          merged.push({ x: c.x, w: c.w, str: c.str, iid: c.iid });
        }
        r.chunks = merged;
      }
      pages.push({ page: pno, rows, gridLines, rawChars, badChars });
      try { page.cleanup(); } catch {}
    }
    const emptyPages = pages.filter(p => !p.rows.length).map(p => p.page);
    const visTargets = [];
    if (emptyPages.length) visTargets.push(emptyPages[0]);
    if (pages.length && !visTargets.includes(pages[0].page)) visTargets.push(pages[0].page);
    const visualSamples = await inspectSamplePagesVisually(doc, visTargets);
    try { await doc.destroy(); } catch {}
    return { pages, visualSamples };
  }

  function buildVerifiedExcelFromPages(pages, { perPage = false, visualSamples = [], sourceMode = 'text', XLSX = null, format = 'xlsx' } = {}) {
    // Pool grid lines from sampled pages
    const allGridXs = pages.flatMap(p => p.gridLines || []).sort((a, b) => a - b);
    const pooledGrids = [];
    for (const gx of allGridXs) {
      const last = pooledGrids[pooledGrids.length - 1];
      if (last && Math.abs(gx - last.x) <= 3.2) { last.xs.push(gx); last.x = last.xs.reduce((a, b) => a + b, 0) / last.xs.length; }
      else pooledGrids.push({ x: gx, xs: [gx] });
    }
    const minGridVotes = pages.filter(p => p.gridLines?.length).length >= 3 ? 2 : 1;
    const sharedGridLines = pooledGrids.filter(g => g.xs.length >= minGridVotes).map(g => g.x);

    const sampledRows = pages.length > 120
      ? pages.filter((_, i) => i % Math.ceil(pages.length / 120) === 0).flatMap(p => p.rows)
      : pages.flatMap(p => p.rows);
    const globalSeps = findPdfColumnSeparators(sampledRows, sharedGridLines);

    const pageSeps = pages.map(p => {
      const grids = p.gridLines?.length ? p.gridLines : sharedGridLines;
      const own = p.rows.length >= 4 ? findPdfColumnSeparators(p.rows, grids) : [];
      return own.length ? own : globalSeps;
    });

    // Canonical column unification: lock outlier pages to the document's dominant column grid
    let autoAlignedPages = 0;
    const nonEmptyPages = pages.filter(p => p.rows.length > 0);
    if (nonEmptyPages.length >= 3) {
      const sepBuckets = new Map();
      pages.forEach((p, idx) => {
        if (!p.rows.length || !pageSeps[idx].length) return;
        const k = pageSeps[idx].length;
        if (!sepBuckets.has(k)) sepBuckets.set(k, []);
        sepBuckets.get(k).push(pageSeps[idx]);
      });
      let bestK = 0, bestList = [];
      for (const [k, list] of sepBuckets) {
        if (list.length > bestList.length) { bestK = k; bestList = list; }
      }
      if (bestK >= 1 && bestList.length >= Math.max(2, Math.floor(nonEmptyPages.length * 0.45))) {
        const canonical = [];
        let stable = true;
        for (let c = 0; c < bestK; c++) {
          const xs = bestList.map(s => s[c]).sort((a, b) => a - b);
          const med = xs[xs.length >> 1];
          const mad = xs.map(v => Math.abs(v - med)).sort((a, b) => a - b)[xs.length >> 1];
          if (mad > 14) { stable = false; break; }
          canonical.push(med);
        }
        if (stable) {
          const maxStraddle = sharedGridLines.length >= bestK ? 0.65 : 0.22;
          pages.forEach((p, idx) => {
            if (!p.rows.length || pageSeps[idx].length === bestK) return;
            if (countStraddlingChunks(p.rows, canonical) <= maxStraddle) {
              pageSeps[idx] = canonical;
              autoAlignedPages++;
            }
          });
        }
      }
    }

    let maxCols = 1;
    let autoRepairNote = '';
    let mergedWrappedRows = 0;
    let pageCells = pages.map((p, idx) => {
      const rawEntries = p.rows
        .map(r => ({ cells: pdfRowToCells(r, pageSeps[idx]), y: r.y, h: r.h }))
        .filter(e => e.cells.length);
      for (const e of rawEntries) if (e.cells.length > maxCols) maxCols = e.cells.length;
      return { page: p.page, cells: rawEntries.map(e => e.cells), _meta: rawEntries };
    });

    // Merge tight intra-cell multi-line wrapped continuation rows when >= 3 columns exist
    if (maxCols >= 3) {
      for (const pc of pageCells) {
        const entries = pc._meta;
        if (!entries || entries.length < 4) continue;
        const steps = [], hs = [];
        for (let i = 1; i < entries.length; i++) {
          const dy = entries[i - 1].y - entries[i].y;
          if (dy > 1 && dy < 120) steps.push(dy);
          hs.push(entries[i].h || 10);
        }
        if (steps.length < 3) continue;
        steps.sort((a, b) => a - b);
        hs.sort((a, b) => a - b);
        const medStep = steps[steps.length >> 1] || 18;
        const medH = hs[hs.length >> 1] || 10;
        const maxWrapGap = Math.min(medH * 1.5, medStep * 0.84);
        const merged = [entries[0]];
        for (let i = 1; i < entries.length; i++) {
          const cur = entries[i];
          const prev = merged[merged.length - 1];
          const dy = prev.y - cur.y;
          const prevFilled = prev.cells.filter(v => String(v ?? '').trim() !== '').length;
          const curNonEmptyIdx = [];
          cur.cells.forEach((v, ci) => { if (String(v ?? '').trim() !== '') curNonEmptyIdx.push(ci); });
          const isLastFooter = i === entries.length - 1 && curNonEmptyIdx.length === 1 && /\d/.test(cur.cells[curNonEmptyIdx[0]]);
          if (!isLastFooter && dy > 0 && dy <= maxWrapGap
              && prevFilled >= Math.min(3, maxCols)
              && curNonEmptyIdx.length >= 1 && curNonEmptyIdx.length <= Math.max(1, Math.floor(maxCols * 0.4))
              && curNonEmptyIdx.every(ci => String(prev.cells[ci] ?? '').trim() !== '')) {
            for (const ci of curNonEmptyIdx) {
              prev.cells[ci] = joinSmartText(prev.cells[ci], cur.cells[ci]);
            }
            prev.y = cur.y;
            mergedWrappedRows++;
          } else {
            merged.push(cur);
          }
        }
        pc.cells = merged.map(e => e.cells);
        delete pc._meta;
      }
    } else {
      for (const pc of pageCells) delete pc._meta;
    }

    // Self-check & auto-repair for single-column collapse
    if (maxCols === 1) {
      const relaxedSeps = findPdfColumnSeparators(sampledRows, sharedGridLines, { relaxed: true });
      if (relaxedSeps.length >= 1) {
        maxCols = 1;
        pageCells = pages.map(p => {
          const cells = p.rows.map(r => pdfRowToCells(r, relaxedSeps)).filter(c => c.length);
          for (const c of cells) if (c.length > maxCols) maxCols = c.length;
          return { page: p.page, cells };
        });
        if (maxCols > 1) autoRepairNote = `初检为单列，已放宽列间距阈值自动拆分为 ${maxCols} 列`;
      }
      if (maxCols === 1) {
        const flatLines = pageCells.flatMap(pc => pc.cells.map(c => String(c[0] || '')));
        for (const [label, rx] of [['制表符', /\t+/], ['竖线分隔符', /\s*[|｜]\s*/], ['多空格分隔', /(?:[ \u00a0]{2,}|\u3000+)/]]) {
          const counts = flatLines.map(s => s.split(rx).map(x => x.trim()).filter(Boolean).length);
          const multi = counts.filter(c => c >= 2);
          if (multi.length >= Math.max(2, Math.ceil(flatLines.length * 0.5))) {
            maxCols = 1;
            for (const pc of pageCells) {
              pc.cells = pc.cells.map(c => String(c[0] || '').split(rx).map(x => x.trim())).filter(r => r.some(Boolean));
              for (const r of pc.cells) if (r.length > maxCols) maxCols = r.length;
            }
            if (maxCols > 1) { autoRepairNote = `初检为单列，已按行内${label}自动拆分为 ${maxCols} 列`; break; }
          }
        }
      }
    }

    // Drop repeated page headers / footers and repeated table header rows (keep the first one)
    let droppedHeaders = 0, droppedFooters = 0, droppedChars = 0;
    if (!perPage && pageCells.length >= 3) {
      const threshold = Math.max(3, Math.ceil(pageCells.length * 0.5));
      const keyOf = (cells, i, n) => {
        const top = i < 3, bottom = i >= n - 2;
        if (!top && !bottom) return null;
        const nonEmpty = cells.filter(v => v !== '');
        if (nonEmpty.length <= 1) {
          const raw = String(nonEmpty[0] || '');
          if (/\d/.test(raw)) return { key: 's:' + raw.replace(/\d+/g, '#'), raw };
          return top ? { key: 't:' + raw, raw } : null;
        }
        return top ? { key: 'm:' + cells.join('\u0001'), raw: '' } : null;
      };
      const counts = new Map(), variants = new Map();
      for (const pc of pageCells) {
        const seen = new Set();
        const n = pc.cells.length;
        pc.cells.forEach((cells, i) => {
          const k = keyOf(cells, i, n);
          if (!k || seen.has(k.key)) return;
          seen.add(k.key);
          counts.set(k.key, (counts.get(k.key) || 0) + 1);
          let v = variants.get(k.key);
          if (!v) { v = new Set(); variants.set(k.key, v); }
          if (v.size < 3) v.add(k.raw);
        });
      }
      const repeated = new Set([...counts].filter(([, c]) => c >= threshold).map(([k]) => k));
      if (repeated.size) {
        const keptOnce = new Set();
        for (const pc of pageCells) {
          const n = pc.cells.length;
          pc.cells = pc.cells.filter((cells, i) => {
            const k = keyOf(cells, i, n);
            if (!k || !repeated.has(k.key)) return true;
            if (k.key.startsWith('s:') && variants.get(k.key).size > 1) {
              droppedFooters++;
              droppedChars += countGarbledChars(cells.join('')).total;
              return false;
            }
            if (i >= 3) return true;
            if (!keptOnce.has(k.key)) { keptOnce.add(k.key); return true; }
            droppedHeaders++;
            droppedChars += countGarbledChars(cells.join('')).total;
            return false;
          });
        }
      }
    }

    let totalRows = 0, sheetCount = 0;
    const allRows = [];
    for (const pc of pageCells) for (const c of pc.cells) allRows.push(c);

    let wb = null;
    if (format !== 'csv' && XLSX) {
      wb = XLSX.utils.book_new();
      const toAoa = rows => rows.map(r => r.map(pdfCellValue));
      const setWidths = (ws, rows) => {
        const widths = new Array(maxCols).fill(6);
        const sample = rows.length > 3000 ? rows.slice(0, 3000) : rows;
        for (const r of sample) r.forEach((v, i) => {
          const s = String(v ?? '');
          let len = 0;
          for (const ch of s) len += ch.charCodeAt(0) > 255 ? 2 : 1;
          if (len + 2 > widths[i]) widths[i] = Math.min(60, len + 2);
        });
        ws['!cols'] = widths.map(wch => ({ wch }));
      };
      if (perPage) {
        for (const pc of pageCells) {
          const aoa = pc.cells.length ? toAoa(pc.cells) : [['(空页)']];
          const ws = XLSX.utils.aoa_to_sheet(aoa);
          setWidths(ws, pc.cells);
          XLSX.utils.book_append_sheet(wb, ws, `第${pc.page}页`.slice(0, 31));
          totalRows += pc.cells.length; sheetCount++;
        }
      } else {
        totalRows = allRows.length;
        const LIMIT = 1000000;
        for (let s = 0; s < Math.max(1, allRows.length); s += LIMIT) {
          const raw = allRows.slice(s, s + LIMIT);
          const aoa = toAoa(raw);
          const ws = XLSX.utils.aoa_to_sheet(aoa.length ? aoa : [['']]);
          setWidths(ws, raw);
          sheetCount++;
          XLSX.utils.book_append_sheet(wb, ws, sheetCount === 1 ? 'Sheet1' : `Sheet${sheetCount}`);
        }
      }
    } else {
      totalRows = allRows.length;
      sheetCount = 1;
    }

    // ---------- 6-Point Automated Conversion Verification ----------
    let rawChars = 0, badChars = 0, keptChars = 0;
    const emptyPages = [];
    for (const p of pages) {
      rawChars += p.rawChars || 0;
      badChars += p.badChars || 0;
      if (!p.rows.length) emptyPages.push(p.page);
    }
    for (const r of allRows) {
      for (const cell of r) keptChars += countGarbledChars(String(cell ?? '')).total;
    }
    const garbledRate = rawChars ? badChars / rawChars : 0;
    const conservationRate = rawChars ? Math.min(1, (keptChars + droppedChars) / rawChars) : 1;

    // Column format & data-type consistency audit (skipping top/per-page header rows)
    const isEn = typeof document !== 'undefined' && document.documentElement.lang === 'en';
    const typeNames = isEn
      ? { number: 'Num', date: 'Date', code: 'Code', text: 'Text' }
      : { number: '数值', date: '日期', code: '编号', text: '文本' };
    const colProfiles = [];
    const shiftWarnings = [];
    const auditEntries = [];
    let globalRowNo = 0;
    for (let pIdx = 0; pIdx < pageCells.length; pIdx++) {
      const pc = pageCells[pIdx];
      for (let rIdx = 0; rIdx < pc.cells.length; rIdx++) {
        globalRowNo++;
        const row = pc.cells[rIdx];
        const nonEmptyCells = row.filter(v => String(v ?? '').trim() !== '');
        if (!nonEmptyCells.length) continue;
        if (nonEmptyCells.length === 1 && (rIdx < 3 || rIdx >= pc.cells.length - 2)) continue;
        const isTopCandidate = perPage ? rIdx < 3 : globalRowNo <= 4;
        if (isTopCandidate && nonEmptyCells.every(v => classifyCellFormat(v) === 'text')) continue;
        auditEntries.push({ row, label: perPage ? `P${pc.page}#${rIdx + 1}` : `${globalRowNo}` });
      }
    }
    const step = auditEntries.length > 6000 ? Math.floor(auditEntries.length / 4000) : 1;
    for (let c = 0; c < Math.min(maxCols, 32); c++) {
      const cnt = { number: 0, date: 0, code: 0, text: 0 };
      let nonEmpty = 0;
      const textRowsInTypedCol = [];
      for (let i = 0; i < auditEntries.length; i += step) {
        const { row, label } = auditEntries[i];
        const val = row?.[c] ?? '';
        const kind = classifyCellFormat(val);
        if (kind === 'empty') continue;
        const rowHead = String(row?.[0] ?? '').trim();
        const isSummary = /^(合计|总计|小计|汇总|本页合计|累计|Total|Subtotal)\b/i.test(rowHead);
        cnt[kind]++;
        nonEmpty++;
        if (kind === 'text' && !isSummary && textRowsInTypedCol.length < 5) textRowsInTypedCol.push(label);
      }
      let dom = 'text', domCnt = 0;
      for (const k of ['number', 'date', 'code', 'text']) {
        if (cnt[k] > domCnt) { dom = k; domCnt = cnt[k]; }
      }
      const purity = nonEmpty ? domCnt / nonEmpty : 1;
      const letter = colIndexToLetter(c);
      colProfiles.push({ col: letter, type: typeNames[dom], purity, nonEmpty });
      if ((dom === 'number' || dom === 'date') && nonEmpty >= 10 && purity >= 0.85 && cnt.text > 0) {
        shiftWarnings.push(`${letter} 列主要为${typeNames[dom]}（${Math.round(purity * 100)}%），但有 ${cnt.text * step} 处混入文本（如第 ${textRowsInTypedCol.slice(0, 3).join('、')} 行）`);
      }
    }

    let multiColRows = 0;
    for (let i = 0; i < auditEntries.length; i += step) {
      if (auditEntries[i].row.filter(v => String(v ?? '').trim() !== '').length >= Math.min(2, maxCols)) multiColRows++;
    }
    const sampledDataCount = Math.max(1, Math.ceil(auditEntries.length / step));
    const colFillConsistency = maxCols > 1 ? multiColRows / sampledDataCount : 1;

    const scannedEmptyPages = [];
    let visualGridCols = 0;
    for (const vs of visualSamples) {
      if (emptyPages.includes(vs.page) && vs.inkRatio > 0.006) scannedEmptyPages.push(vs.page);
      if (vs.vRules >= 3) visualGridCols = Math.max(visualGridCols, vs.vRules - 1);
    }

    const warnings = [];
    if (maxCols === 1 && allRows.length >= 3) {
      warnings.push('所有内容仍处于 A 列（未检出稳定列分隔空白或分隔符）；若原 PDF 为特殊排版或扫描图，可点击「OCR 抽样核验」。');
    }
    if (visualGridCols > maxCols && maxCols === 1) {
      warnings.push(`页面画面检出约 ${visualGridCols} 列竖向表格线，但文字层仅归入 1 列，建议用「OCR 抽样核验」检查。`);
    }
    if (garbledRate >= 0.02) {
      warnings.push(`检出 ${(garbledRate * 100).toFixed(1)}% 的异常编码字符（PDF 字体映射可能损坏），建议点击「OCR 抽样核验」或改用「OCR 转 Excel」。`);
    }
    if (scannedEmptyPages.length) {
      warnings.push(`第 ${scannedEmptyPages.slice(0, 4).join('、')} 页画面有图文墨迹但无内嵌文字层（扫描页），对应页未入表，可用「OCR 转 Excel」补转。`);
    } else if (emptyPages.length) {
      warnings.push(`有 ${emptyPages.length} 页未提取到文字（如第 ${emptyPages.slice(0, 4).join('、')} 页）。`);
    }
    if (conservationRate < 0.96) {
      warnings.push(`字符保留率为 ${(conservationRate * 100).toFixed(1)}%，部分边缘字符可能未入表，建议核对预览。`);
    }
    if (shiftWarnings.length) warnings.push(...shiftWarnings.slice(0, 2));

    const checks = [
      {
        name: isEn ? 'Columns & Grid' : '分列与结构',
        ok: maxCols >= 2 || allRows.length < 3,
        detail: isEn
          ? `${maxCols} cols (A–${colIndexToLetter(maxCols - 1)})${sharedGridLines.length ? ` · ${sharedGridLines.length} vector grid lines` : ''}${autoAlignedPages ? ` · ${autoAlignedPages} outlier page(s) aligned` : ''}${mergedWrappedRows ? ` · ${mergedWrappedRows} wrapped cell(s) merged` : ''}`
          : `${maxCols} 列（A–${colIndexToLetter(maxCols - 1)}）${sharedGridLines.length ? ` · 结合了 ${sharedGridLines.length} 条表格竖线` : ''}${autoAlignedPages ? ` · 自动对齐 ${autoAlignedPages} 页偏差页` : ''}${mergedWrappedRows ? ` · 合并折行单元格 ${mergedWrappedRows} 处` : ''}${autoRepairNote ? ` · ${autoRepairNote}` : ''}`
      },
      {
        name: isEn ? 'Column Types' : '列格式校验',
        ok: shiftWarnings.length === 0,
        detail: colProfiles.slice(0, 8).map(p => `${p.col}:${p.type}${p.nonEmpty >= 5 ? `(${Math.round(p.purity * 100)}%)` : ''}`).join(' · ') + (colProfiles.length > 8 ? ' …' : '')
      },
      {
        name: isEn ? 'Text & Encoding' : '字符与编码',
        ok: garbledRate < 0.02 && conservationRate >= 0.96 && !scannedEmptyPages.length,
        detail: isEn
          ? `${(conservationRate * 100).toFixed(1)}% preserved · ${(garbledRate * 100).toFixed(2)}% abnormal${sourceMode === 'ocr' ? ' (OCR)' : ''}`
          : `完整度 ${(conservationRate * 100).toFixed(1)}% · 异常编码 ${(garbledRate * 100).toFixed(2)}%${sourceMode === 'ocr' ? '（来源：OCR 识别）' : ''}`
      },
      {
        name: isEn ? 'Rows & Deduplication' : '工作表与去重',
        ok: true,
        detail: isEn
          ? `${pages.length} page(s) → ${totalRows.toLocaleString()} rows${droppedHeaders ? `, -${droppedHeaders} repeated headers` : ''}${droppedFooters ? `, -${droppedFooters} page footers` : ''}`
          : `${pages.length} 页 → ${sheetCount} 个工作表（共 ${totalRows.toLocaleString()} 行${droppedHeaders ? `，去重复表头 ${droppedHeaders} 行` : ''}${droppedFooters ? `，去页码 ${droppedFooters} 行` : ''}）`
      }
    ];

    // Pick best 1-2 pages for on-demand OCR cross-check
    const samplePages = [];
    if (scannedEmptyPages.length) samplePages.push(scannedEmptyPages[0]);
    const outlierPg = pages.find((p, i) => p.badChars > 0 || (p.rows.length > 0 && pageCells[i].cells.every(r => r.length <= 1) && maxCols > 1));
    if (outlierPg && !samplePages.includes(outlierPg.page)) samplePages.push(outlierPg.page);
    if (pages.length && !samplePages.includes(pages[0].page)) samplePages.push(pages[0].page);
    if (pages.length > 2) {
      const mid = pages[pages.length >> 1].page;
      if (!samplePages.includes(mid)) samplePages.push(mid);
    }

    const chosenSamples = samplePages.slice(0, 2);
    const sampleSet = new Set(chosenSamples);
    const pageTextMap = {};
    for (const pc of pageCells) {
      if (sampleSet.has(pc.page)) pageTextMap[pc.page] = pc.cells.map(r => r.join(' ')).join('\n');
    }

    const previewRows = allRows.slice(0, 5).map(r => {
      const row = new Array(Math.min(maxCols, 10)).fill('');
      for (let i = 0; i < row.length; i++) row[i] = String(r[i] ?? '').slice(0, 36);
      return row;
    });

    let blob;
    if (format === 'csv') {
      const csvEsc = v => {
        const s = String(v ?? '').replace(/\r?\n/g, ' ').trim();
        return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      };
      const parts = ['\uFEFF'];
      const CHUNK = 4000;
      for (let i = 0; i < allRows.length; i += CHUNK) {
        const lines = [];
        const end = Math.min(allRows.length, i + CHUNK);
        for (let rIdx = i; rIdx < end; rIdx++) {
          const r = allRows[rIdx];
          const padded = new Array(maxCols);
          for (let c = 0; c < maxCols; c++) padded[c] = csvEsc(r[c] ?? '');
          lines.push(padded.join(','));
        }
        parts.push(lines.join('\r\n') + '\r\n');
      }
      blob = new Blob(parts, { type: 'text/csv;charset=utf-8' });
    } else {
      const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array', compression: true });
      blob = new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    }
    const stats = { pages: pageCells.length, rows: totalRows, cols: maxCols, sheets: sheetCount, droppedHeaders, droppedFooters, autoAlignedPages, mergedWrappedRows };
    const report = {
      kind: format === 'csv' ? 'csv' : 'xlsx',
      sourceMode,
      status: warnings.length ? 'warn' : 'ok',
      stats,
      colProfiles,
      colFillConsistency,
      checks,
      warnings,
      previewRows,
      emptyPages,
      scannedEmptyPages,
      samplePages: chosenSamples,
      pageTextMap
    };
    return { blob, stats, report };
  }

  async function convertPdfToCsv(file, { rangeSpec = '', Prog = null, parsePageRanges = null, password = '' } = {}) {
    const isEn = typeof document !== 'undefined' && document.documentElement.lang === 'en';
    const { pages, visualSamples } = await extractPdfTableRows(file, { rangeSpec, Prog, parsePageRanges, password });
    if (!pages.some(p => p.rows.length)) {
      if (Prog) Prog.hide();
      const err = new Error(isEn
        ? 'No embedded text layer found (scanned PDF; please use OCR to Excel)'
        : '未检测到内嵌文字层（该 PDF 为纯扫描图片页，请使用「扫描件 OCR 转 Excel」）');
      err.code = 'PDF_SCANNED_NO_TEXT';
      err.pageCount = pages.length;
      throw err;
    }
    if (Prog) Prog.update(isEn ? 'Aligning columns & building CSV...' : '正在对齐跨页列边界并生成 CSV...', 88);
    await fastYield();
    const res = buildVerifiedExcelFromPages(pages, { perPage: false, visualSamples, sourceMode: 'text', format: 'csv' });
    if (Prog) Prog.hide();
    return res;
  }

  async function convertPdfToStructuredText(file, { asMarkdown = false, rangeSpec = '', Prog = null, parsePageRanges = null, password = '' } = {}) {
    const pages = await extractPdfStructuredText(file, { rangeSpec, Prog, parsePageRanges, password });
    if (!pages.some(p => p.lines.length)) return { text: '', stats: { pages: pages.length, tablesDetected: 0, mergedLines: 0, removedHeaders: 0 } };
    const { pages: layoutPages, stats } = buildEditablePdfLayout(pages, { autoFix: true });
    const mdEsc = s => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
    const parts = [];
    let activeTableHdrSig = '';

    for (const pg of layoutPages) {
      for (const b of (pg.blocks || [])) {
        if (b.removed) continue;
        if (b.type === 'table' && Array.isArray(b.rows) && b.rows.length) {
          const cols = Math.max(...b.rows.map(r => r.length), 1);
          const normRows = b.rows.map(r => Array.from({ length: cols }, (_, ci) => String(r[ci] ?? '').replace(/\r?\n/g, ' ').trim()));
          const hdrSig = cols + ':' + normRows[0].join('\t');
          const isContinuation = activeTableHdrSig && hdrSig === activeTableHdrSig;
          const rowsToEmit = isContinuation ? normRows.slice(1) : normRows;
          if (!rowsToEmit.length) continue;
          if (asMarkdown) {
            if (!isContinuation) {
              if (parts.length) parts.push('');
              parts.push('| ' + rowsToEmit[0].map(mdEsc).join(' | ') + ' |');
              parts.push('| ' + Array.from({ length: cols }, () => '---').join(' | ') + ' |');
              for (let r = 1; r < rowsToEmit.length; r++) {
                parts.push('| ' + rowsToEmit[r].map(mdEsc).join(' | ') + ' |');
              }
            } else {
              for (const r of rowsToEmit) {
                parts.push('| ' + r.map(mdEsc).join(' | ') + ' |');
              }
            }
          } else {
            if (!isContinuation && parts.length) parts.push('');
            for (const r of rowsToEmit) parts.push(r.join('\t'));
          }
          activeTableHdrSig = hdrSig;
          continue;
        }
        activeTableHdrSig = '';
        const txt = String(b.text || '').trim();
        if (!txt) continue;
        if (parts.length) parts.push('');
        if (asMarkdown) {
          if (b.type === 'h1') parts.push('# ' + txt);
          else if (b.type === 'h2') parts.push('## ' + txt);
          else parts.push(txt);
        } else {
          parts.push(txt);
        }
      }
    }
    return { text: parts.join('\n') + '\n', stats: { ...stats, pages: layoutPages.length } };
  }

  async function convertPdfToXlsx(file, { rangeSpec = '', Prog = null, parsePageRanges = null, password = '', perPage = false } = {}) {
    const { pages, visualSamples } = await extractPdfTableRows(file, { rangeSpec, Prog, parsePageRanges, password });
    if (!pages.some(p => p.rows.length)) {
      if (Prog) Prog.hide();
      const err = new Error('未检测到内嵌文字层（该 PDF 为纯扫描图片页，请点击「用 OCR 识别转 Excel」）');
      err.code = 'PDF_SCANNED_NO_TEXT';
      err.pageCount = pages.length;
      throw err;
    }
    if (Prog) Prog.update('正在识别表格列并执行内容自检...', 82);
    const XLSX = await loadSheetJS(Prog);
    if (Prog) Prog.update('正在生成 Excel 并核对格式...', 90);
    const res = buildVerifiedExcelFromPages(pages, { perPage, visualSamples, sourceMode: 'text', XLSX });
    if (Prog) Prog.hide();
    return res;
  }

  function extractOcrWordChunksFromResult(data, cv) {
    const words = [];
    if (Array.isArray(data?.words) && data.words.length) {
      for (const w of data.words) {
        const t = String(w?.text || '').trim();
        if (t && w.bbox) words.push({ x: w.bbox.x0, y: w.bbox.y0, w: Math.max(1, w.bbox.x1 - w.bbox.x0), h: Math.max(6, w.bbox.y1 - w.bbox.y0), str: t });
      }
    } else if (Array.isArray(data?.blocks)) {
      for (const blk of data.blocks) {
        for (const par of (blk.paragraphs || [])) {
          for (const ln of (par.lines || [])) {
            for (const w of (ln.words || [])) {
              const t = String(w?.text || '').trim();
              if (t && w.bbox) words.push({ x: w.bbox.x0, y: w.bbox.y0, w: Math.max(1, w.bbox.x1 - w.bbox.x0), h: Math.max(6, w.bbox.y1 - w.bbox.y0), str: t });
            }
          }
        }
      }
    }
    if (words.length) {
      const rows = [];
      for (const wd of words) {
        let row = null;
        for (const r of rows) {
          if (Math.abs(r.y - wd.y) < Math.max(4, Math.min(r.h, wd.h) * 0.55)) { row = r; break; }
        }
        if (!row) { row = { y: wd.y, h: wd.h, chunks: [] }; rows.push(row); }
        row.h = Math.max(row.h, wd.h);
        row.chunks.push({ x: wd.x, w: wd.w, str: wd.str });
      }
      rows.sort((a, b) => a.y - b.y); // image coordinates: y increases top-to-bottom
      for (const r of rows) {
        r.chunks.sort((a, b) => a.x - b.x);
        const merged = [];
        for (const c of r.chunks) {
          const last = merged[merged.length - 1];
          // Join adjacent CJK single-character boxes inside the same cell
          if (last && c.x - (last.x + last.w) < Math.max(3, r.h * 0.45)) {
            const cjk = /[\u4e00-\u9fff]/.test(last.str.slice(-1)) && /[\u4e00-\u9fff]/.test(c.str[0]);
            last.str += (cjk ? '' : ' ') + c.str;
            last.w = Math.max(last.w, c.x + c.w - last.x);
          } else merged.push({ ...c });
        }
        r.chunks = merged;
      }
      return rows;
    }
    // Fallback if Tesseract build only emitted plain text lines
    const lines = String(data?.text || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const pageW = cv?.width || 1000;
    return lines.map((ln, idx) => {
      const parts = ln.split(/\s{2,}|\t+/).filter(Boolean);
      const step = pageW / Math.max(1, parts.length);
      return {
        y: idx * 24,
        h: 16,
        chunks: parts.map((p, k) => ({ x: k * step + 10, w: Math.max(12, step * 0.65), str: p }))
      };
    });
  }

  function computeTextOverlapScore(a, b) {
    const clean = s => String(s || '').replace(/[\s\p{P}\p{S}]+/gu, '').toLowerCase();
    const sa = clean(a), sb = clean(b);
    if (!sa && !sb) return 1;
    if (!sa || !sb) return 0;
    const freq = new Map();
    for (const ch of sa) freq.set(ch, (freq.get(ch) || 0) + 1);
    let hit = 0;
    for (const ch of sb) {
      const c = freq.get(ch) || 0;
      if (c > 0) { hit++; freq.set(ch, c - 1); }
    }
    return (2 * hit) / (sa.length + sb.length);
  }

  async function verifyPdfConversionWithOcr(file, report, { lang = 'chi_sim+eng', password = '', Prog = null } = {}) {
    await loadPdfJs(Prog);
    if (!window.Tesseract) {
      if (Prog) Prog.show('首次加载 OCR 引擎进行抽样核验...', 10);
      await loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js');
    }
    const data = new Uint8Array(await file.arrayBuffer());
    const doc = await openPdfJsDoc(data, password);
    const targets = (report?.samplePages?.length ? report.samplePages : [1])
      .filter(p => p >= 1 && p <= doc.numPages)
      .slice(0, 2);
    const worker = await window.Tesseract.createWorker(lang);
    const pageResults = [];
    try {
      for (let i = 0; i < targets.length; i++) {
        if (Prog && Prog.canceled) break;
        const pno = targets[i];
        if (Prog) Prog.show(`正在对第 ${pno} 页执行 OCR 交叉比对 (${i + 1}/${targets.length})...`, Math.round(((i + 0.3) / targets.length) * 100));
        const page = await doc.getPage(pno);
        const vp = page.getViewport({ scale: 2 });
        const cv = document.createElement('canvas');
        cv.width = Math.round(vp.width);
        cv.height = Math.round(vp.height);
        const ctx = cv.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, cv.width, cv.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        const { data: ocrData } = await worker.recognize(cv, {}, { text: true, blocks: true });
        const ocrRows = extractOcrWordChunksFromResult(ocrData, cv);
        const ocrSeps = findPdfColumnSeparators(ocrRows);
        const ocrCols = ocrRows.length ? ocrSeps.length + 1 : 0;
        const ocrText = (ocrData?.text || '').trim();
        const pdfText = report?.pageTextMap?.[pno] || '';
        const matchScore = computeTextOverlapScore(pdfText, ocrText);
        cv.width = 0; cv.height = 0;
        try { page.cleanup(); } catch {}

        const expectedCols = report?.stats?.cols || 0;
        let note = '';
        let ok = true;
        if (!pdfText && ocrText.length >= 6) {
          ok = false;
          note = `OCR 识别出 ${ocrText.length} 字（约 ${Math.max(1, ocrCols)} 列），但原转写该页为空（属于扫描图片页）`;
        } else if (ocrText.length >= 10 && matchScore < 0.45) {
          ok = false;
          note = `文字重合度偏低（${Math.round(matchScore * 100)}%），原 PDF 内嵌字体编码可能异常，建议改用 OCR 转写`;
        } else if (report?.kind === 'xlsx' && expectedCols === 1 && ocrCols >= 2) {
          ok = false;
          note = `OCR 版面检出约 ${ocrCols} 列，而当前导出为 1 列，建议尝试「OCR 转 Excel」`;
        } else {
          note = `文字重合度 ${Math.round(matchScore * 100)}%${report?.kind === 'xlsx' ? ` · 导出 ${expectedCols} 列 / OCR 检出 ${Math.max(1, ocrCols)} 列` : ''}`;
        }
        pageResults.push({ page: pno, matchScore, ocrCols: Math.max(1, ocrCols), pdfCols: expectedCols, ok, note });
      }
      const overallOk = pageResults.every(r => r.ok);
      return {
        overallOk,
        pages: pageResults,
        summary: pageResults.map(r => `第 ${r.page} 页：${r.note}`).join('；')
      };
    } finally {
      await worker.terminate();
      try { await doc.destroy(); } catch {}
      if (Prog) Prog.hide();
    }
  }

  async function ocrPdfToXlsx(file, { rangeSpec = '', lang = 'chi_sim+eng', perPage = false, password = '', Prog = null, parsePageRanges = null } = {}) {
    await loadPdfJs(Prog);
    const data = new Uint8Array(await file.arrayBuffer());
    const doc = await openPdfJsDoc(data, password);
    const total = doc.numPages;
    const pageNos = (rangeSpec && rangeSpec.trim() && parsePageRanges)
      ? parsePageRanges(rangeSpec, total)
      : Array.from({ length: Math.min(total, 30) }, (_, i) => i + 1);
    if (!window.Tesseract) {
      if (Prog) Prog.show('首次加载离线 OCR 引擎...', 5);
      await loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js');
    }
    const worker = await window.Tesseract.createWorker(lang);
    const pages = [];
    if (Prog) Prog.show(`准备 OCR 识别表格（共 ${pageNos.length} 页）...`, 5, () => {});
    try {
      for (let i = 0; i < pageNos.length; i++) {
        if (Prog && Prog.canceled) break;
        const pno = pageNos[i];
        if (Prog) Prog.update(`OCR 识别表格第 ${pno}/${total} 页 (${i + 1}/${pageNos.length})...`, 5 + ((i + 1) / pageNos.length) * 80);
        const page = await doc.getPage(pno);
        const vp = page.getViewport({ scale: 2 });
        const cv = document.createElement('canvas');
        cv.width = Math.round(vp.width);
        cv.height = Math.round(vp.height);
        const ctx = cv.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, cv.width, cv.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        const { data: ocrData } = await worker.recognize(cv, {}, { text: true, blocks: true });
        const rows = extractOcrWordChunksFromResult(ocrData, cv);
        const g = countGarbledChars(ocrData?.text || '');
        cv.width = 0; cv.height = 0;
        try { page.cleanup(); } catch {}
        pages.push({ page: pno, rows, gridLines: [], rawChars: g.total, badChars: g.bad });
      }
      if (!pages.some(p => p.rows.length)) throw new Error('OCR 未识别到有效文字内容');
      const XLSX = await loadSheetJS(Prog);
      const res = buildVerifiedExcelFromPages(pages, { perPage, visualSamples: [], sourceMode: 'ocr', XLSX });
      if (total > pageNos.length && !(rangeSpec && rangeSpec.trim())) {
        res.report.warnings.unshift(`为避免长时间等待，默认仅 OCR 识别了前 ${pageNos.length} 页（共 ${total} 页）；如需转换其余页，请在上方「页码」栏填写范围（如 31-60）。`);
        res.report.status = 'warn';
      }
      return res;
    } finally {
      await worker.terminate();
      try { await doc.destroy(); } catch {}
      if (Prog) Prog.hide();
    }
  }

  async function splitPdfPro(file, rangeSpec, parsePageRanges, Prog = null) {
    const { PDFDocument } = await loadPdfLib(Prog);
    if (Prog) Prog.update('正在拆分 PDF 页面...', 55);
    const src = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
    const total = src.getPageCount();
    const nums = parsePageRanges(rangeSpec, total);
    if (!nums.length) throw new Error(`请输入有效页码（共 ${total} 页）`);
    const dst = await PDFDocument.create();
    const copied = await dst.copyPages(src, nums.map(n => n - 1));
    copied.forEach(p => dst.addPage(p));
    const bytes = await dst.save();
    if (Prog) Prog.hide();
    return { blob: new Blob([bytes], { type: 'application/pdf' }), count: nums.length };
  }

  async function mergePdfsPro(files, Prog = null) {
    const { PDFDocument } = await loadPdfLib(Prog);
    const dst = await PDFDocument.create();
    for (let i = 0; i < files.length; i++) {
      if (Prog && Prog.canceled) return null;
      if (Prog) Prog.update(`合并 PDF ${i + 1}/${files.length} · ${files[i].name}`, 15 + ((i + 1) / files.length) * 75);
      const src = await PDFDocument.load(await files[i].arrayBuffer(), { ignoreEncryption: true });
      const copied = await dst.copyPages(src, src.getPageIndices());
      copied.forEach(p => dst.addPage(p));
    }
    const bytes = await dst.save();
    if (Prog) Prog.hide();
    return new Blob([bytes], { type: 'application/pdf' });
  }

  async function rotatePdfPro(file, angle = 90, rangeSpec = '', parsePageRanges = null, Prog = null) {
    const { PDFDocument, degrees } = await loadPdfLib(Prog);
    if (Prog) Prog.update('正在旋转 PDF 页面...', 55);
    const doc = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
    const total = doc.getPageCount();
    const nums = (rangeSpec && rangeSpec.trim() && parsePageRanges)
      ? parsePageRanges(rangeSpec, total)
      : Array.from({ length: total }, (_, i) => i + 1);
    if (!nums.length) throw new Error(`请输入有效页码（共 ${total} 页）`);
    nums.forEach(n => {
      const p = doc.getPage(n - 1);
      p.setRotation(degrees((p.getRotation().angle + angle) % 360));
    });
    const bytes = await doc.save();
    if (Prog) Prog.hide();
    return new Blob([bytes], { type: 'application/pdf' });
  }

  async function deletePdfPagesPro(file, rangeSpec, parsePageRanges, Prog = null) {
    const { PDFDocument } = await loadPdfLib(Prog);
    if (Prog) Prog.update('正在删除指定页...', 55);
    const doc = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
    const total = doc.getPageCount();
    const delSet = new Set(parsePageRanges(rangeSpec, total));
    if (!delSet.size || delSet.size >= total) throw new Error(`请输入要删除的有效页码（不能删光全部 ${total} 页）`);
    const keep = [];
    for (let i = 1; i <= total; i++) if (!delSet.has(i)) keep.push(i - 1);
    const dst = await PDFDocument.create();
    const copied = await dst.copyPages(doc, keep);
    copied.forEach(p => dst.addPage(p));
    const bytes = await dst.save();
    if (Prog) Prog.hide();
    return { blob: new Blob([bytes], { type: 'application/pdf' }), kept: keep.length };
  }

  async function watermarkPdfPro(file, text, Prog = null) {
    const { PDFDocument } = await loadPdfLib(Prog);
    if (Prog) Prog.update('正在生成中文水印并写入 PDF...', 55);
    const cv = document.createElement('canvas');
    cv.width = 900; cv.height = 900;
    const ctx = cv.getContext('2d');
    ctx.translate(450, 450);
    ctx.rotate(-Math.PI / 6);
    ctx.font = '600 44px -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillStyle = 'rgba(100, 116, 139, 0.24)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let y = -360; y <= 360; y += 220) {
      for (let x = -360; x <= 360; x += 420) {
        ctx.fillText(text, x, y);
      }
    }
    const pngBytes = new Uint8Array(await new Promise(r => cv.toBlob(b => b.arrayBuffer().then(r), 'image/png')));
    cv.width = 0; cv.height = 0;
    const doc = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
    const wmImg = await doc.embedPng(pngBytes);
    doc.getPages().forEach(p => {
      const { width, height } = p.getSize();
      p.drawImage(wmImg, { x: 0, y: 0, width, height, opacity: 0.9 });
    });
    const bytes = await doc.save();
    if (Prog) Prog.hide();
    return new Blob([bytes], { type: 'application/pdf' });
  }

  /* ============================================================================
   * 10. QR CODE SCANNER & GENERATOR
   * ============================================================================ */
  let qrGenPromise = null, jsQrPromise = null;
  async function generateQrDataUrl(text, Prog = null) {
    if (!window.QRCode) {
      if (!qrGenPromise) {
        if (Prog) Prog.show('加载二维码生成引擎...', 40);
        qrGenPromise = loadScript('https://cdn.jsdelivr.net/npm/qrcode@1.5.1/build/qrcode.min.js')
          .catch(e => { qrGenPromise = null; throw e; });
      }
      await qrGenPromise;
      if (Prog) Prog.hide();
    }
    return window.QRCode.toDataURL(text, { width: 260, margin: 2 });
  }

  async function scanQrFromCanvas(canvas, Prog = null) {
    if ('BarcodeDetector' in window) {
      try {
        const det = new window.BarcodeDetector({ formats: ['qr_code', 'ean_13', 'code_128'] });
        const res = await det.detect(canvas);
        if (res && res.length && res[0].rawValue) return res[0].rawValue;
      } catch {}
    }
    if (!window.jsQR) {
      if (!jsQrPromise) {
        if (Prog) Prog.show('首次加载二维码识别引擎...', 40);
        jsQrPromise = loadScript('https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js')
          .catch(e => { jsQrPromise = null; throw e; });
      }
      await jsQrPromise;
      if (Prog) Prog.hide();
    }
    const ctx = canvas.getContext('2d');
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const hit = window.jsQR(img.data, img.width, img.height);
    return hit ? hit.data : '';
  }


  /* ============================================================================
   * 11. PDF COMPRESSION & VISUAL PAGE ORGANIZER (pdf.js + pdf-lib)
   * ============================================================================ */
  async function compressPdfPro(file, { quality = 0.72, scale = 1.35, Prog = null } = {}) {
    const pdfjs = await loadPdfJs(Prog);
    const { PDFDocument } = await loadPdfLib(Prog);
    if (Prog) Prog.show('正在压缩瘦身 PDF...', 5);
    const data = new Uint8Array(await file.arrayBuffer());
    const src = await pdfjs.getDocument({
      data,
      cMapUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/standard_fonts/'
    }).promise;
    const dst = await PDFDocument.create();
    const total = src.numPages;
    for (let i = 1; i <= total; i++) {
      if (Prog && Prog.canceled) { try { await src.destroy(); } catch {} return null; }
      if (Prog) Prog.update(`正在压缩第 ${i}/${total} 页...`, 5 + (i / total) * 88);
      const page = await src.getPage(i);
      const origVp = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale });
      const cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(vp.width));
      cv.height = Math.max(1, Math.round(vp.height));
      const ctx = cv.getContext('2d', { alpha: false });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, cv.width, cv.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      const jpgBytes = new Uint8Array(await new Promise(r => cv.toBlob(b => b.arrayBuffer().then(r), 'image/jpeg', quality)));
      cv.width = 0; cv.height = 0;
      const img = await dst.embedJpg(jpgBytes);
      const p = dst.addPage([origVp.width, origVp.height]);
      p.drawImage(img, { x: 0, y: 0, width: origVp.width, height: origVp.height });
    }
    try { await src.destroy(); } catch {}
    if (Prog) Prog.update('正在打包压缩 PDF...', 96);
    const bytes = await dst.save({ useObjectStreams: true });
    if (Prog) Prog.hide();
    return new Blob([bytes], { type: 'application/pdf' });
  }

  async function renderPdfThumbnails(file, { scale = 0.36, Prog = null } = {}) {
    const pdfjs = await loadPdfJs(Prog);
    if (Prog) Prog.show('正在生成 PDF 页面缩略图...', 10);
    const data = new Uint8Array(await file.arrayBuffer());
    const doc = await pdfjs.getDocument({
      data,
      cMapUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/standard_fonts/'
    }).promise;
    const total = doc.numPages;
    const thumbs = [];
    for (let i = 1; i <= total; i++) {
      if (Prog && Prog.canceled) break;
      if (Prog) Prog.update(`渲染缩略图 ${i}/${total}...`, 10 + (i / total) * 88);
      const page = await doc.getPage(i);
      const vp = page.getViewport({ scale });
      const cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(vp.width));
      cv.height = Math.max(1, Math.round(vp.height));
      const ctx = cv.getContext('2d', { alpha: false });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, cv.width, cv.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      const url = cv.toDataURL('image/jpeg', 0.78);
      cv.width = 0; cv.height = 0;
      thumbs.push({ pageIndex: i - 1, origPage: i, rotate: 0, url });
    }
    try { await doc.destroy(); } catch {}
    if (Prog) Prog.hide();
    return thumbs;
  }

  async function rebuildPdfFromPlan(file, plan, Prog = null) {
    if (!plan || !plan.length) throw new Error('至少需要保留 1 页');
    const { PDFDocument, degrees } = await loadPdfLib(Prog);
    if (Prog) Prog.show('正在按新顺序重建 PDF...', 45);
    const src = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
    const dst = await PDFDocument.create();
    const copied = await dst.copyPages(src, plan.map(it => it.pageIndex));
    copied.forEach((p, idx) => {
      const rot = plan[idx].rotate || 0;
      if (rot) p.setRotation(degrees((p.getRotation().angle + rot) % 360));
      dst.addPage(p);
    });
    const bytes = await dst.save({ useObjectStreams: true });
    if (Prog) Prog.hide();
    return new Blob([bytes], { type: 'application/pdf' });
  }

  /* ============================================================================
   * 12. MERMAID DIAGRAM RENDERER (Lazy ESM mermaid@11)
   * ============================================================================ */
  let mermaidModPromise = null;
  async function loadMermaid(Prog) {
    if (mermaidModPromise) return mermaidModPromise;
    if (Prog) Prog.show('首次加载 Mermaid 图表引擎...', 30);
    mermaidModPromise = importEsm('https://cdn.jsdelivr.net/npm/mermaid@11.4.1/dist/mermaid.esm.min.mjs', ['https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs'])
      .then(m => m.default || m)
      .catch(e => { mermaidModPromise = null; throw e; });
    return mermaidModPromise;
  }

  async function renderMermaidSvg(code, isDark = false, Prog = null) {
    const mermaid = await loadMermaid(Prog);
    mermaid.initialize({ startOnLoad: false, theme: isDark ? 'dark' : 'default', securityLevel: 'loose' });
    const id = 'mmd_' + Math.random().toString(36).slice(2, 9);
    const { svg } = await mermaid.render(id, code);
    if (Prog) Prog.hide();
    return svg;
  }


  /* ============================================================================
   * 13. HIGH-FIDELITY LEGACY .DOC RENDERER (@file-viewer/doc via esm.sh, browser fonts)
   * ============================================================================ */
  let docViewerModPromise = null;
  async function loadDocViewerMod(Prog) {
    if (docViewerModPromise) return docViewerModPromise;
    if (Prog) Prog.show('首次加载 Word (.doc) 排版组件...', 30);
    docViewerModPromise = importEsm('https://esm.sh/@file-viewer/doc@3.4.1')
      .catch(e => { docViewerModPromise = null; throw e; });
    return docViewerModPromise;
  }

  async function renderDocHighFidelity(u8, containerEl, Prog = null) {
    const mod = await loadDocViewerMod(Prog);
    if (Prog) Prog.update('正在渲染 .doc 完整版式与表格...', 70);
    containerEl.innerHTML = '';
    const wrapper = document.createElement('div');
    wrapper.className = 'doc-hi-paper';
    containerEl.appendChild(wrapper);
    const ab = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
    if (typeof mod.mountMsDoc === 'function') {
      await mod.mountMsDoc(wrapper, ab, { externalLinkPolicy: 'allow' });
    } else if (typeof mod.parseMsDocToHtml === 'function') {
      const res = await mod.parseMsDocToHtml(ab, { externalLinkPolicy: 'allow' });
      const html = typeof res === 'string' ? res : (res?.html || res?.bodyHtml || '');
      if (!html) throw new Error('未能生成 HTML');
      wrapper.innerHTML = html;
    } else {
      throw new Error('未找到可用的 .doc 渲染入口');
    }
    if (!wrapper.textContent.trim() && !wrapper.querySelector('img,table')) {
      throw new Error('文档内容为空');
    }
    if (Prog) Prog.hide();
    return true;
  }

  /* ============================================================================
   * 14. HIGH-FIDELITY .PPTX RENDERER (pptx-preview@1.0.7, browser fonts)
   * ============================================================================ */
  let pptxPreviewPromise = null;
  async function loadPptxPreview(Prog) {
    if (pptxPreviewPromise) return pptxPreviewPromise;
    if (Prog) Prog.show('首次加载 PPTX 渲染组件...', 30);
    pptxPreviewPromise = (async () => {
      try {
        const mod = await importEsm('https://esm.sh/pptx-preview@1.0.7');
        if (typeof mod.init === 'function') return mod.init;
        if (typeof mod.default?.init === 'function') return mod.default.init;
      } catch {}
      await loadScript('https://cdn.jsdelivr.net/npm/pptx-preview@1.0.7/dist/pptx-preview.umd.min.js');
      const g = window.pptxPreview || window.PptxPreview;
      if (g && typeof g.init === 'function') return g.init;
      throw new Error('pptx-preview 加载失败');
    })().catch(e => { pptxPreviewPromise = null; throw e; });
    return pptxPreviewPromise;
  }

  async function renderPptxHighFidelity(u8, containerEl, Prog = null) {
    const initFn = await loadPptxPreview(Prog);
    if (Prog) Prog.update('正在渲染 PPTX 幻灯片版式...', 70);
    containerEl.innerHTML = '';
    const w = Math.max(320, Math.min(960, (containerEl.clientWidth || 880) - 8));
    const h = Math.round(w * 9 / 16);
    const previewer = initFn(containerEl, { width: w, height: h });
    const ab = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
    await previewer.preview(ab);
    if (Prog) Prog.hide();
    return previewer;
  }

  /* ============================================================================
   * 15. CROSS-BROWSER TIFF DECODER (UTIF@3.1.0, ~30KB)
   * ============================================================================ */
  let utifPromise = null;
  async function decodeTiffToPngBlob(u8, Prog = null) {
    if (!window.UTIF) {
      if (!utifPromise) {
        if (Prog) Prog.show('加载 TIFF 图像解码器...', 35);
        utifPromise = loadScript('https://cdn.jsdelivr.net/npm/utif@3.1.0/UTIF.js')
          .catch(e => { utifPromise = null; throw e; });
      }
      await utifPromise;
    }
    const ab = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
    const ifds = window.UTIF.decode(ab);
    if (!ifds || !ifds.length) throw new Error('无效 TIFF 文件');
    window.UTIF.decodeImage(ab, ifds[0]);
    const rgba = window.UTIF.toRGBA8(ifds[0]);
    const cv = document.createElement('canvas');
    cv.width = ifds[0].width;
    cv.height = ifds[0].height;
    const ctx = cv.getContext('2d');
    const imgData = ctx.createImageData(cv.width, cv.height);
    imgData.data.set(rgba);
    ctx.putImageData(imgData, 0, 0);
    const blob = await new Promise(r => cv.toBlob(b => { cv.width = 0; cv.height = 0; r(b); }, 'image/png'));
    if (Prog) Prog.hide();
    return { blob, pages: ifds.length };
  }


  /* ============================================================================
   * 16. STANDARD PDF AES-256 ENCRYPTION & DECRYPTION (@cantoo/pdf-lib)
   * ============================================================================ */
  let cantooPdfPromise = null;
  async function loadCantooPdfLib(Prog) {
    if (cantooPdfPromise) return cantooPdfPromise;
    if (Prog) Prog.show('首次加载 PDF 加密/解密引擎 (@cantoo/pdf-lib)...', 25);
    cantooPdfPromise = importEsm('https://esm.sh/@cantoo/pdf-lib@2.4.1', ['https://esm.sh/@cantoo/pdf-lib'])
      .then(m => {
        if (!m || !m.PDFDocument) throw new Error('@cantoo/pdf-lib 加载失败');
        return m;
      })
      .catch(e => { cantooPdfPromise = null; throw e; });
    return cantooPdfPromise;
  }

  async function encryptPdfPro(file, userPassword, ownerPassword = '', Prog = null) {
    if (!userPassword) throw new Error('请输入打开密码');
    const { PDFDocument } = await loadCantooPdfLib(Prog);
    if (Prog) Prog.update('正在使用 AES-256 加密 PDF...', 60);
    const doc = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
    if (typeof doc.encrypt !== 'function') throw new Error('当前环境不支持 PDF 加密方法');
    await doc.encrypt({
      userPassword,
      ownerPassword: ownerPassword || userPassword,
      permissions: {
        printing: 'highResolution',
        modifying: false,
        copying: true,
        annotating: true,
        fillingForms: true,
        contentAccessibility: true,
        documentAssembly: false
      }
    });
    const bytes = await doc.save();
    if (Prog) Prog.hide();
    return new Blob([bytes], { type: 'application/pdf' });
  }

  async function decryptPdfPro(file, password, Prog = null) {
    const { PDFDocument } = await loadCantooPdfLib(Prog);
    if (Prog) Prog.update('正在验证密码并解除 PDF 加密...', 60);
    const doc = await PDFDocument.load(await file.arrayBuffer(), { password: password || '' });
    const bytes = await doc.save();
    if (Prog) Prog.hide();
    return new Blob([bytes], { type: 'application/pdf' });
  }

  /* ============================================================================
   * 17. APACHE PARQUET READER (hyparquet + hyparquet-compressors)
   * ============================================================================ */
  let parquetModPromise = null;
  async function loadHyParquet(Prog) {
    if (parquetModPromise) return parquetModPromise;
    if (Prog) Prog.show('首次加载 Apache Parquet 解析引擎...', 30);
    parquetModPromise = Promise.all([
      importEsm('https://cdn.jsdelivr.net/npm/hyparquet@1.11.0/+esm', ['https://cdn.jsdelivr.net/npm/hyparquet/+esm']),
      importEsm('https://cdn.jsdelivr.net/npm/hyparquet-compressors@1.1.1/+esm', ['https://cdn.jsdelivr.net/npm/hyparquet-compressors/+esm']).catch(() => null)
    ]).catch(e => { parquetModPromise = null; throw e; });
    return parquetModPromise;
  }

  async function readParquetFile(file, Prog = null, maxRows = 3000) {
    const [hp, compMod] = await loadHyParquet(Prog);
    if (Prog) Prog.update('正在按需流式读取 Parquet 页脚与前 ' + maxRows + ' 行...', 60);
    const asyncBuf = {
      byteLength: file.size,
      slice: (start, end) => file.slice(start, end).arrayBuffer()
    };
    let meta, rows = [];
    if (typeof hp.parquetMetadataAsync === 'function') {
      meta = await hp.parquetMetadataAsync(asyncBuf);
      await hp.parquetRead({
        file: asyncBuf,
        metadata: meta,
        compressors: compMod?.compressors,
        rowStart: 0,
        rowEnd: maxRows,
        onComplete: data => { rows = data || []; }
      });
    } else {
      const ab = await file.arrayBuffer();
      meta = hp.parquetMetadata(ab);
      await hp.parquetRead({
        file: ab,
        compressors: compMod?.compressors,
        rowStart: 0,
        rowEnd: maxRows,
        onComplete: data => { rows = data || []; }
      });
    }
    const cols = (meta.schema || []).filter(s => s.num_children === undefined).map(s => s.name);
    if (Prog) Prog.hide();
    const normRows = rows.map(r => (Array.isArray(r) ? r : cols.map(c => r[c])).map(v => {
      if (v === null || v === undefined) return '';
      if (typeof v === 'bigint') return v.toString();
      if (v instanceof Date) return v.toISOString().replace('T', ' ').slice(0, 19);
      if (typeof v === 'object') return JSON.stringify(v);
      return String(v);
    }));
    return { headers: cols.length ? cols : (normRows[0]?.map((_, i) => `Col_${i + 1}`) || []), rows: normRows, totalRows: Number(meta.num_rows || normRows.length) };
  }

  /* ============================================================================
   * 18. POST-QUANTUM CRYPTOGRAPHY (NIST FIPS 203 ML-KEM + X-WING HYBRID KEM)
   * ============================================================================ */
  const PQC_ALGOS = {
    xwing:       { id: 1, tag: 'PQ-XWING',       label: 'X-Wing 混合抗量子 (ML-KEM-768 + X25519)', mod: 'hybrid', fn: 'ml_kem768_x25519' },
    'ml-kem-768':{ id: 2, tag: 'PQ-MLKEM768',    label: 'ML-KEM-768 (NIST FIPS 203 · 3 级)',       mod: 'mlkem',  fn: 'ml_kem768' },
    'ml-kem-1024':{id: 3, tag: 'PQ-MLKEM1024',   label: 'ML-KEM-1024 (NIST FIPS 203 · 5 级)',      mod: 'mlkem',  fn: 'ml_kem1024' }
  };
  const PQC_BY_ID = Object.fromEntries(Object.values(PQC_ALGOS).map(a => [a.id, a]));
  const PQC_MAGIC = new Uint8Array([0x50, 0x51, 0x45, 0x4E, 0x43, 0x31]); // "PQENC1"
  const PQC_MAGIC2 = new Uint8Array([0x50, 0x51, 0x45, 0x4E, 0x43, 0x32]); // "PQENC2" (4MB chunked stream)
  const PQC_CHUNK_SIZE = 4 * 1024 * 1024;
  function deriveChunkIv(baseIv, idx) {
    const iv = new Uint8Array(baseIv);
    const dv = new DataView(iv.buffer);
    dv.setUint32(8, (dv.getUint32(8, false) ^ (idx >>> 0)) >>> 0, false);
    dv.setUint32(4, (dv.getUint32(4, false) ^ Math.floor(idx / 4294967296)) >>> 0, false);
    return iv;
  }

  let pqcModsPromise = null;
  async function loadNoblePqc(Prog) {
    if (pqcModsPromise) return pqcModsPromise;
    if (Prog) Prog.show('首次加载抗量子密码引擎 (@noble/post-quantum)...', 25);
    pqcModsPromise = Promise.all([
      importEsm('https://cdn.jsdelivr.net/npm/@noble/post-quantum@0.7.1/hybrid.js/+esm'),
      importEsm('https://cdn.jsdelivr.net/npm/@noble/post-quantum@0.7.1/ml-kem.js/+esm')
    ]).then(([hybrid, mlkem]) => ({ hybrid, mlkem }))
      .catch(e => { pqcModsPromise = null; throw e; });
    return pqcModsPromise;
  }

  function u8ToB64(u8) {
    let bin = '';
    const step = 0x8000;
    for (let i = 0; i < u8.length; i += step) {
      bin += String.fromCharCode.apply(null, u8.subarray(i, i + step));
    }
    return btoa(bin);
  }
  function b64ToU8(b64) {
    const clean = b64.replace(/\s+/g, '');
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function toPqPem(tag, kind, bytes) {
    const b64 = u8ToB64(bytes).replace(/.{1,64}/g, '$&\n').trim();
    return `-----BEGIN ${tag} ${kind}-----\n${b64}\n-----END ${tag} ${kind}-----`;
  }
  function parsePqPem(pemText, expectedKind) {
    const text = String(pemText || '').trim();
    if (!text) throw new Error('密钥不能为空');
    const m = text.match(/-----BEGIN\s+(PQ-[A-Z0-9]+)\s+(PUBLIC|SECRET)\s+KEY-----([\s\S]*?)-----END\s+\1\s+\2\s+KEY-----/);
    if (!m) throw new Error(`密钥格式无效，请粘贴完整的 -----BEGIN PQ-... ${expectedKind}----- 内容`);
    const [, tag, kind, body] = m;
    if (expectedKind && (kind + ' KEY') !== expectedKind) {
      throw new Error(`需要 ${expectedKind}，但粘贴的是 ${kind} KEY`);
    }
    const algo = Object.values(PQC_ALGOS).find(a => a.tag === tag);
    if (!algo) throw new Error(`未知抗量子算法标识：${tag}`);
    return { algo, bytes: b64ToU8(body) };
  }

  async function derivePqAesKey(sharedSecret, salt, algoId, usage) {
    const baseKey = await crypto.subtle.importKey('raw', sharedSecret, 'HKDF', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-512',
        salt,
        info: new TextEncoder().encode(`PQENC1|algo=${algoId}|AES-256-GCM`)
      },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      [usage]
    );
  }

  async function generatePqKeypair(algoKey = 'xwing', Prog = null) {
    const algo = PQC_ALGOS[algoKey] || PQC_ALGOS.xwing;
    const mods = await loadNoblePqc(Prog);
    if (Prog) Prog.update(`正在生成 ${algo.label} 密钥对...`, 70);
    const kem = mods[algo.mod][algo.fn];
    const { publicKey, secretKey } = kem.keygen();
    if (Prog) Prog.hide();
    return {
      algo: algoKey,
      algoId: algo.id,
      label: algo.label,
      publicKeyPem: toPqPem(algo.tag, 'PUBLIC KEY', publicKey),
      secretKeyPem: toPqPem(algo.tag, 'SECRET KEY', secretKey),
      publicKeyBytes: publicKey.length,
      secretKeyBytes: secretKey.length
    };
  }

  async function pqEncryptFile(file, publicKeyPem, Prog = null, writableStream = null) {
    const { algo, bytes: pubBytes } = parsePqPem(publicKeyPem, 'PUBLIC KEY');
    const mods = await loadNoblePqc(Prog);
    const useStream = !!writableStream || file.size > 16 * 1024 * 1024;
    if (Prog) Prog.update(`正在执行 ${algo.label} 密钥封装${useStream ? '（分块流式大文件模式）' : ''}...`, 15);
    const kem = mods[algo.mod][algo.fn];
    const { cipherText, sharedSecret } = kem.encapsulate(pubBytes);
    const salt = crypto.getRandomValues(new Uint8Array(32));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const aesKey = await derivePqAesKey(sharedSecret, salt, algo.id, 'encrypt');
    sharedSecret.fill(0);

    if (!useStream) {
      const headerLen = 6 + 1 + 2 + cipherText.length + 32 + 12;
      const header = new Uint8Array(headerLen);
      const hdv = new DataView(header.buffer);
      header.set(PQC_MAGIC, 0);
      header[6] = algo.id;
      hdv.setUint16(7, cipherText.length, false);
      header.set(cipherText, 9);
      header.set(salt, 9 + cipherText.length);
      header.set(iv, 9 + cipherText.length + 32);

      const raw = new Uint8Array(await file.arrayBuffer());
      const metaBytes = new TextEncoder().encode(JSON.stringify({ name: file.name, type: file.type || '' }));
      const plain = new Uint8Array(4 + metaBytes.length + raw.length);
      new DataView(plain.buffer).setUint32(0, metaBytes.length, false);
      plain.set(metaBytes, 4);
      plain.set(raw, 4 + metaBytes.length);

      const encBuf = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: header }, aesKey, plain));
      if (Prog) Prog.hide();
      return {
        blob: new Blob([header, encBuf], { type: 'application/octet-stream' }),
        filename: file.name + '.pqenc',
        algoLabel: algo.label,
        ctBytes: cipherText.length,
        streamed: false
      };
    }

    // PQENC2: 4MB chunked authenticated streaming encryption (low peak RAM for multi-GB files)
    const metaBytes = new TextEncoder().encode(JSON.stringify({ name: file.name, type: file.type || '', size: file.size }));
    const metaIv = deriveChunkIv(iv, 0);
    const encMeta = new Uint8Array(await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: metaIv, additionalData: new TextEncoder().encode(`PQENC2|meta|${algo.id}`) },
      aesKey,
      metaBytes
    ));
    const headerLen = 6 + 1 + 2 + cipherText.length + 32 + 12 + 4 + 4 + encMeta.length;
    const header = new Uint8Array(headerLen);
    const hdv = new DataView(header.buffer);
    let p = 0;
    header.set(PQC_MAGIC2, p); p += 6;
    header[p++] = algo.id;
    hdv.setUint16(p, cipherText.length, false); p += 2;
    header.set(cipherText, p); p += cipherText.length;
    header.set(salt, p); p += 32;
    header.set(iv, p); p += 12;
    hdv.setUint32(p, PQC_CHUNK_SIZE, false); p += 4;
    hdv.setUint32(p, encMeta.length, false); p += 4;
    header.set(encMeta, p);

    const parts = writableStream ? null : [header];
    const writeOut = async u8 => {
      if (writableStream) await writableStream.write(u8);
      else parts.push(u8);
    };
    try {
      if (writableStream) await writableStream.write(header);

    let offset = 0, chunkIdx = 1, outBytes = header.length;
    const total = Math.max(1, file.size);
    while (offset < file.size || (file.size === 0 && chunkIdx === 1)) {
      const end = Math.min(file.size, offset + PQC_CHUNK_SIZE);
      const isFinal = end >= file.size ? 1 : 0;
      const slice = new Uint8Array(await file.slice(offset, end).arrayBuffer());
      const cIv = deriveChunkIv(iv, chunkIdx);
      const aad = new TextEncoder().encode(`PQENC2|${algo.id}|${chunkIdx}|${isFinal}`);
      const cEnc = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: cIv, additionalData: aad }, aesKey, slice));
      const lenBuf = new Uint8Array(4);
      new DataView(lenBuf.buffer).setUint32(0, cEnc.length, false);
      await writeOut(lenBuf);
      await writeOut(cEnc);
      outBytes += 4 + cEnc.length;
      offset = end;
      chunkIdx++;
      if (Prog) Prog.update(`正在分块抗量子加密 (${Math.round((offset / total) * 100)}%)...`, Math.round(15 + (offset / total) * 80));
      if (file.size === 0) break;
    }
    if (writableStream) await writableStream.close();
      } catch (err) { if (writableStream) { try { await writableStream.abort(); } catch {} } throw err; }
    if (Prog) Prog.hide();
    return {
      blob: writableStream ? null : new Blob(parts, { type: 'application/octet-stream' }),
      directSaved: !!writableStream,
      filename: file.name + '.pqenc',
      algoLabel: algo.label,
      ctBytes: cipherText.length,
      outputBytes: outBytes,
      streamed: true
    };
  }

  function inspectPqHeader(u8) {
    if (!u8 || u8.length < 60) return null;
    let ver = 0;
    if (PQC_MAGIC.every((b, i) => u8[i] === b)) ver = 1;
    else if (PQC_MAGIC2.every((b, i) => u8[i] === b)) ver = 2;
    if (!ver) return null;
    const algoId = u8[6];
    const algo = PQC_BY_ID[algoId];
    if (!algo) return null;
    const ctLen = (u8[7] << 8) | u8[8];
    const baseHeaderLen = 9 + ctLen + 32 + 12;
    if (ver === 1) {
      return { ver: 1, algoId, algoLabel: algo.label, tag: algo.tag, ctLen, headerLen: baseHeaderLen, payloadLen: Math.max(0, u8.length - baseHeaderLen) };
    }
    if (u8.length < baseHeaderLen + 8) return null;
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const chunkSize = dv.getUint32(baseHeaderLen, false);
    const encMetaLen = dv.getUint32(baseHeaderLen + 4, false);
    const headerLen = baseHeaderLen + 8 + encMetaLen;
    return { ver: 2, algoId, algoLabel: algo.label, tag: algo.tag, ctLen, chunkSize, encMetaLen, headerLen, payloadLen: Math.max(0, u8.length - headerLen) };
  }

  async function pqDecryptFile(fileOrU8, secretKeyPem, Prog = null, writableStream = null) {
    const isFile = typeof Blob !== 'undefined' && fileOrU8 instanceof Blob;
    const headSlice = isFile
      ? new Uint8Array(await fileOrU8.slice(0, Math.min(fileOrU8.size, 8192)).arrayBuffer())
      : fileOrU8;
    const info = inspectPqHeader(headSlice);
    if (!info) throw new Error('不是有效的 PQENC1 / PQENC2 抗量子加密文件');
    const unlockedSec = await unlockPqKeyPem(secretKeyPem, () => askPassphrase('该抗量子私钥已设置口令保护，请输入解锁口令：'));
    const { algo, bytes: secBytes } = parsePqPem(unlockedSec, 'SECRET KEY');
    if (algo.id !== info.algoId) {
      throw new Error(`算法不匹配：密文使用 ${info.algoLabel}，但提供的私钥是 ${algo.label}`);
    }
    const mods = await loadNoblePqc(Prog);
    if (Prog) Prog.update(`正在执行 ${algo.label} 解封装与解密...`, 20);
    const kem = mods[algo.mod][algo.fn];
    const cipherText = headSlice.subarray(9, 9 + info.ctLen);
    const salt = headSlice.subarray(9 + info.ctLen, 9 + info.ctLen + 32);
    const iv = headSlice.subarray(9 + info.ctLen + 32, 9 + info.ctLen + 44);
    const sharedSecret = kem.decapsulate(cipherText, secBytes);
    const aesKey = await derivePqAesKey(sharedSecret, salt, algo.id, 'decrypt');
    sharedSecret.fill(0);

    if (info.ver === 1) {
      const full = isFile ? new Uint8Array(await fileOrU8.arrayBuffer()) : fileOrU8;
      const headerAad = full.subarray(0, info.headerLen);
      const encBody = full.subarray(info.headerLen);
      let plainBuf;
      try {
        plainBuf = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: headerAad }, aesKey, encBody));
      } catch {
        throw new Error('解密失败：私钥不匹配或密文完整性校验未通过');
      }
      const metaLen = new DataView(plainBuf.buffer, plainBuf.byteOffset, 4).getUint32(0, false);
      const meta = JSON.parse(new TextDecoder().decode(plainBuf.subarray(4, 4 + metaLen)));
      const fileBytes = plainBuf.slice(4 + metaLen);
      if (writableStream) {
        await writableStream.write(fileBytes);
        await writableStream.close();
      }
      if (Prog) Prog.hide();
      return { name: meta.name || 'decrypted_file', type: meta.type || 'application/octet-stream', bytes: writableStream ? null : fileBytes, directSaved: !!writableStream, algoLabel: algo.label };
    }

    // PQENC2 chunked streaming decrypt
    const fullHeader = isFile ? new Uint8Array(await fileOrU8.slice(0, info.headerLen).arrayBuffer()) : fileOrU8.subarray(0, info.headerLen);
    const encMeta = fullHeader.subarray(info.headerLen - info.encMetaLen, info.headerLen);
    let meta;
    try {
      const metaPlain = new Uint8Array(await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: deriveChunkIv(iv, 0), additionalData: new TextEncoder().encode(`PQENC2|meta|${algo.id}`) },
        aesKey,
        encMeta
      ));
      meta = JSON.parse(new TextDecoder().decode(metaPlain));
    } catch {
      throw new Error('解密失败：私钥不匹配或文件头已被篡改');
    }

    const totalSize = isFile ? fileOrU8.size : fileOrU8.length;
    const parts = writableStream ? null : [];
    let pos = info.headerLen, chunkIdx = 1;
    try {
    while (pos < totalSize) {
      if (pos + 4 > totalSize) throw new Error('密文块意外截断');
      const lenBytes = isFile ? new Uint8Array(await fileOrU8.slice(pos, pos + 4).arrayBuffer()) : fileOrU8.subarray(pos, pos + 4);
      const cLen = new DataView(lenBytes.buffer, lenBytes.byteOffset, 4).getUint32(0, false);
      pos += 4;
      if (pos + cLen > totalSize) throw new Error('密文块长度越界');
      const isFinal = (pos + cLen >= totalSize) ? 1 : 0;
      const cEnc = isFile ? new Uint8Array(await fileOrU8.slice(pos, pos + cLen).arrayBuffer()) : fileOrU8.subarray(pos, pos + cLen);
      pos += cLen;
      const cIv = deriveChunkIv(iv, chunkIdx);
      const aad = new TextEncoder().encode(`PQENC2|${algo.id}|${chunkIdx}|${isFinal}`);
      let cPlain;
      try {
        cPlain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: cIv, additionalData: aad }, aesKey, cEnc));
      } catch {
        throw new Error(`第 ${chunkIdx} 块解密校验失败：私钥不匹配或密文被篡改`);
      }
      if (writableStream) await writableStream.write(cPlain);
      else parts.push(cPlain);
      chunkIdx++;
      if (Prog) Prog.update(`正在分块抗量子解密 (${Math.round((pos / totalSize) * 100)}%)...`, Math.round(20 + (pos / totalSize) * 75));
    }
    if (writableStream) await writableStream.close();
      } catch (err) { if (writableStream) { try { await writableStream.abort(); } catch {} } throw err; }
    if (Prog) Prog.hide();
    const outBlob = writableStream ? null : new Blob(parts, { type: meta.type || 'application/octet-stream' });
    return {
      name: meta.name || 'decrypted_file',
      type: meta.type || 'application/octet-stream',
      blob: outBlob,
      bytes: (!writableStream && outBlob.size <= 32 * 1024 * 1024) ? new Uint8Array(await outBlob.arrayBuffer()) : null,
      directSaved: !!writableStream,
      algoLabel: algo.label
    };
  }
  const pqDecryptBytes = pqDecryptFile;

  /* ============================================================================
   * 19. STREAMING MULTI-FORMAT ARCHIVE ENGINE (MULTI-GB LOW-RAM + DIRECT-TO-DISK)
   * ============================================================================ */
  const CRC32_TBL = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c >>> 0;
    }
    return t;
  })();
  function crc32Update(crc, u8) {
    let c = crc ^ 0xFFFFFFFF;
    for (let i = 0; i < u8.length; i++) c = CRC32_TBL[(c ^ u8[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function makeTarHeaderBlock(nameBytes, size, typeFlag, mtime) {
    const enc = new TextEncoder();
    const hdr = new Uint8Array(512);
    const writeOct = (off, len, val) => {
      const s = Math.max(0, Math.floor(val)).toString(8).padStart(len - 1, '0');
      for (let i = 0; i < len - 1; i++) hdr[off + i] = s.charCodeAt(i);
      hdr[off + len - 1] = 0;
    };
    hdr.set(nameBytes.subarray(0, Math.min(99, nameBytes.length)), 0);
    writeOct(100, 8, 0o644);
    writeOct(108, 8, 0);
    writeOct(116, 8, 0);
    writeOct(124, 12, size);
    writeOct(136, 12, mtime);
    for (let i = 148; i < 156; i++) hdr[i] = 32;
    hdr[156] = typeFlag.charCodeAt(0);
    hdr.set(enc.encode('ustar\0'), 257);
    hdr.set(enc.encode('00'), 263);
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += hdr[i];
    writeOct(148, 7, sum);
    hdr[155] = 32;
    return hdr;
  }

  function createTarReadableStream(files, onProgress) {
    const enc = new TextEncoder();
    const totalIn = files.reduce((s, f) => s + (f.size || 0), 0) || 1;
    let doneIn = 0;
    return new ReadableStream({
      async start(controller) {
        try {
          for (const f of files) {
            const rel = ((f.webkitRelativePath && f.webkitRelativePath.trim()) ? f.webkitRelativePath : f.name).replace(/^\/+/, '');
            const mtime = Math.floor((f.lastModified || Date.now()) / 1000);
            const nameBytes = enc.encode(rel);
            const needPaxSize = f.size >= 0x200000000; // >= 8 GiB
            if (nameBytes.length > 99 || /[^\x20-\x7e]/.test(rel) || needPaxSize) {
              const makePaxRec = body => {
                const bodyBytes = enc.encode(body);
                let len = bodyBytes.length + 1;
                while (true) {
                  const next = bodyBytes.length + String(len).length;
                  if (next === len) break;
                  len = next;
                }
                return `${len}${body}`;
              };
              let paxStr = '';
              if (nameBytes.length > 99 || /[^\x20-\x7e]/.test(rel)) paxStr += makePaxRec(` path=${rel}\n`);
              if (needPaxSize) paxStr += makePaxRec(` size=${f.size}\n`);
              const paxData = enc.encode(paxStr);
              controller.enqueue(makeTarHeaderBlock(enc.encode(`PaxHeaders/${rel.slice(0, 60)}`), paxData.length, 'x', mtime));
              controller.enqueue(paxData);
              const paxPad = (512 - (paxData.length % 512)) % 512;
              if (paxPad) controller.enqueue(new Uint8Array(paxPad));
            }
            controller.enqueue(makeTarHeaderBlock(nameBytes, needPaxSize ? 0 : f.size, '0', mtime));
            const reader = f.stream().getReader();
            let written = 0;
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              controller.enqueue(value);
              written += value.byteLength;
              doneIn += value.byteLength;
              if (onProgress) onProgress(Math.min(96, Math.round((doneIn / totalIn) * 95)));
            }
            const pad = (512 - (written % 512)) % 512;
            if (pad) controller.enqueue(new Uint8Array(pad));
          }
          controller.enqueue(new Uint8Array(1024));
          controller.close();
        } catch (err) { controller.error(err); }
      }
    });
  }

  function createZipStoreReadableStream(files, onProgress) {
    const enc = new TextEncoder();
    const totalIn = files.reduce((s, f) => s + (f.size || 0), 0) || 1;
    let doneIn = 0;
    const MAX32 = 0xFFFFFFFF;
    return new ReadableStream({
      async start(controller) {
        try {
          const cds = [];
          let offset = 0;
          let usedZip64 = false;
          for (const f of files) {
            const rel = ((f.webkitRelativePath && f.webkitRelativePath.trim()) ? f.webkitRelativePath : f.name).replace(/^\/+/, '');
            const nameBytes = enc.encode(rel);
            const d = new Date(f.lastModified || Date.now());
            const dosTime = ((d.getHours() & 0x1F) << 11) | ((d.getMinutes() & 0x3F) << 5) | ((d.getSeconds() >> 1) & 0x1F);
            const dosDate = (((Math.max(1980, d.getFullYear()) - 1980) & 0x7F) << 9) | (((d.getMonth() + 1) & 0x0F) << 5) | (d.getDate() & 0x1F);
            const isFile64 = (f.size || 0) >= MAX32;
            const lfhExtraLen = isFile64 ? 20 : 0;
            const lfh = new Uint8Array(30 + nameBytes.length + lfhExtraLen);
            const ldv = new DataView(lfh.buffer);
            ldv.setUint32(0, 0x04034b50, true);
            ldv.setUint16(4, isFile64 ? 45 : 20, true);
            ldv.setUint16(6, 0x0808, true); // UTF-8 (bit 11) + Data Descriptor (bit 3)
            ldv.setUint16(8, 0, true); // STORE
            ldv.setUint16(10, dosTime, true);
            ldv.setUint16(12, dosDate, true);
            ldv.setUint16(26, nameBytes.length, true);
            ldv.setUint16(28, lfhExtraLen, true);
            lfh.set(nameBytes, 30);
            if (isFile64) {
              const exOff = 30 + nameBytes.length;
              ldv.setUint16(exOff, 0x0001, true);
              ldv.setUint16(exOff + 2, 16, true);
              ldv.setBigUint64(exOff + 4, 0n, true);
              ldv.setBigUint64(exOff + 12, 0n, true);
            }
            const localOff = offset;
            controller.enqueue(lfh);
            offset += lfh.length;

            let crc = 0, size = 0;
            const reader = f.stream().getReader();
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              crc = crc32Update(crc, value);
              size += value.byteLength;
              doneIn += value.byteLength;
              offset += value.byteLength;
              controller.enqueue(value);
              if (onProgress) onProgress(Math.min(96, Math.round((doneIn / totalIn) * 95)));
            }
            if (isFile64) {
              const dd = new Uint8Array(24);
              const ddv = new DataView(dd.buffer);
              ddv.setUint32(0, 0x08074b50, true);
              ddv.setUint32(4, crc >>> 0, true);
              ddv.setBigUint64(8, BigInt(size), true);
              ddv.setBigUint64(16, BigInt(size), true);
              controller.enqueue(dd);
              offset += 24;
            } else {
              const dd = new Uint8Array(16);
              const ddv = new DataView(dd.buffer);
              ddv.setUint32(0, 0x08074b50, true);
              ddv.setUint32(4, crc >>> 0, true);
              ddv.setUint32(8, size >>> 0, true);
              ddv.setUint32(12, size >>> 0, true);
              controller.enqueue(dd);
              offset += 16;
            }

            const needSize64 = size >= MAX32;
            const needOff64 = localOff >= MAX32;
            const needCd64 = needSize64 || needOff64;
            if (needCd64) usedZip64 = true;
            const cdExtraPayloadLen = (needSize64 ? 16 : 0) + (needOff64 ? 8 : 0);
            const cdExtraLen = needCd64 ? (4 + cdExtraPayloadLen) : 0;
            const cd = new Uint8Array(46 + nameBytes.length + cdExtraLen);
            const cdv = new DataView(cd.buffer);
            cdv.setUint32(0, 0x02014b50, true);
            cdv.setUint16(4, needCd64 ? 45 : 20, true);
            cdv.setUint16(6, needCd64 ? 45 : 20, true);
            cdv.setUint16(8, 0x0808, true);
            cdv.setUint16(10, 0, true);
            cdv.setUint16(12, dosTime, true);
            cdv.setUint16(14, dosDate, true);
            cdv.setUint32(16, crc >>> 0, true);
            cdv.setUint32(20, needSize64 ? MAX32 : (size >>> 0), true);
            cdv.setUint32(24, needSize64 ? MAX32 : (size >>> 0), true);
            cdv.setUint16(28, nameBytes.length, true);
            cdv.setUint16(30, cdExtraLen, true);
            cdv.setUint32(42, needOff64 ? MAX32 : (localOff >>> 0), true);
            cd.set(nameBytes, 46);
            if (needCd64) {
              let p = 46 + nameBytes.length;
              cdv.setUint16(p, 0x0001, true); p += 2;
              cdv.setUint16(p, cdExtraPayloadLen, true); p += 2;
              if (needSize64) {
                cdv.setBigUint64(p, BigInt(size), true); p += 8;
                cdv.setBigUint64(p, BigInt(size), true); p += 8;
              }
              if (needOff64) {
                cdv.setBigUint64(p, BigInt(localOff), true);
              }
            }
            cds.push(cd);
          }
          const cdOffset = offset;
          let cdSize = 0;
          for (const cd of cds) { controller.enqueue(cd); cdSize += cd.length; }
          const needEocd64 = usedZip64 || cdOffset >= MAX32 || cdSize >= MAX32 || cds.length >= 0xFFFF;
          if (needEocd64) {
            const z64Off = cdOffset + cdSize;
            const e64 = new Uint8Array(56);
            const e64v = new DataView(e64.buffer);
            e64v.setUint32(0, 0x06064b50, true);
            e64v.setBigUint64(4, 44n, true);
            e64v.setUint16(12, 45, true);
            e64v.setUint16(14, 45, true);
            e64v.setBigUint64(24, BigInt(cds.length), true);
            e64v.setBigUint64(32, BigInt(cds.length), true);
            e64v.setBigUint64(40, BigInt(cdSize), true);
            e64v.setBigUint64(48, BigInt(cdOffset), true);
            controller.enqueue(e64);

            const loc = new Uint8Array(20);
            const locv = new DataView(loc.buffer);
            locv.setUint32(0, 0x07064b50, true);
            locv.setBigUint64(8, BigInt(z64Off), true);
            locv.setUint32(16, 1, true);
            controller.enqueue(loc);
          }
          const eocd = new Uint8Array(22);
          const edv = new DataView(eocd.buffer);
          edv.setUint32(0, 0x06054b50, true);
          edv.setUint16(8, cds.length >= 0xFFFF ? 0xFFFF : cds.length, true);
          edv.setUint16(10, cds.length >= 0xFFFF ? 0xFFFF : cds.length, true);
          edv.setUint32(12, cdSize >= MAX32 ? MAX32 : (cdSize >>> 0), true);
          edv.setUint32(16, cdOffset >= MAX32 ? MAX32 : (cdOffset >>> 0), true);
          controller.enqueue(eocd);
          controller.close();
        } catch (err) { controller.error(err); }
      }
    });
  }

  function createPureJsGzipTransform() {
    // Standards-compliant RFC-1952 GZIP + RFC-1951 Stored-DEFLATE (BTYPE=00) stream fallback
    let crc = 0, total = 0, headerSent = false;
    return new TransformStream({
      start(controller) {
        headerSent = true;
        controller.enqueue(new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0, 0, 0, 0, 0x00, 0x03]));
      },
      transform(chunk, controller) {
        const u8 = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
        if (!u8.length) return;
        crc = crc32Update(crc, u8);
        total = (total + u8.length) >>> 0;
        let off = 0;
        while (off < u8.length) {
          const len = Math.min(65535, u8.length - off);
          const blk = new Uint8Array(5 + len);
          blk[0] = 0x00; // non-final stored block
          blk[1] = len & 0xff; blk[2] = (len >>> 8) & 0xff;
          const nlen = (~len) & 0xffff;
          blk[3] = nlen & 0xff; blk[4] = (nlen >>> 8) & 0xff;
          blk.set(u8.subarray(off, off + len), 5);
          controller.enqueue(blk);
          off += len;
        }
      },
      flush(controller) {
        if (!headerSent) controller.enqueue(new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0, 0, 0, 0, 0x00, 0x03]));
        const fin = new Uint8Array(13);
        fin[0] = 0x01; // BFINAL=1 empty stored block
        fin[1] = 0x00; fin[2] = 0x00; fin[3] = 0xff; fin[4] = 0xff;
        const dv = new DataView(fin.buffer);
        dv.setUint32(5, crc >>> 0, true);
        dv.setUint32(9, total >>> 0, true);
        controller.enqueue(fin);
      }
    });
  }
  function makeGzipTransform() {
    if (typeof CompressionStream === 'function') {
      try { return new CompressionStream('gzip'); } catch {}
    }
    return createPureJsGzipTransform();
  }

  async function consumeReadableStream(stream, mime, writableStream) {
    let outBytes = 0;
    if (writableStream) {
      const reader = stream.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          outBytes += value.byteLength;
          await writableStream.write(value);
        }
        await writableStream.close();
        return { blob: null, directSaved: true, outputBytes: outBytes };
      } catch (err) {
        try { await writableStream.abort(); } catch {}
        throw err;
      } finally { reader.releaseLock(); }
    }
    const parts = [];
    const reader = stream.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      outBytes += value.byteLength;
      parts.push(value);
    }
    return { blob: new Blob(parts, { type: mime }), directSaved: false, outputBytes: outBytes };
  }

  function isSystemJunkArchivePath(p) {
    const s = String(p || '').replace(/\\/g, '/');
    if (!s) return false;
    const parts = s.split('/').filter(Boolean);
    for (const seg of parts) {
      if (seg === '__MACOSX' || seg === '.DS_Store' || seg === 'Thumbs.db' || seg === 'desktop.ini' || seg.startsWith('._')) return true;
    }
    return false;
  }

  async function createArchiveBlob(files, opts = {}, onProgress = null) {
    let list = Array.from(files || []);
    if (opts.filterJunk) {
      list = list.filter(f => !isSystemJunkArchivePath((f.webkitRelativePath && f.webkitRelativePath.trim()) ? f.webkitRelativePath : f.name));
    }
    if (!list.length) throw new Error('请先添加至少一个有效文件（过滤系统垃圾后为空）');
    const format = opts.format || 'zip-deflate';
    const level = typeof opts.level === 'number' ? opts.level : (format === 'zip-store' ? 0 : 6);
    const writableStream = opts.writableStream || null;
    const baseName = (opts.name || (list.length === 1 ? list[0].name.replace(/\.[^.]+$/, '') : 'archive')).replace(/[\\/:*?"<>|]+/g, '_') || 'archive';
    const inputBytes = list.reduce((s, f) => s + (f.size || 0), 0);

    if (format === 'zip-store') {
      const stream = createZipStoreReadableStream(list, onProgress);
      const res = await consumeReadableStream(stream, 'application/zip', writableStream);
      if (onProgress) onProgress(100);
      return {
        ...res,
        filename: baseName.endsWith('.zip') ? baseName : baseName + '.zip',
        inputBytes,
        ratio: inputBytes ? ((1 - res.outputBytes / inputBytes) * 100) : 0
      };
    }

    if (format === 'tar' || format === 'tar.gz') {
      let stream = createTarReadableStream(list, onProgress);
      if (format === 'tar.gz') {
        stream = stream.pipeThrough(makeGzipTransform());
      }
      const res = await consumeReadableStream(stream, format === 'tar' ? 'application/x-tar' : 'application/gzip', writableStream);
      if (onProgress) onProgress(100);
      return {
        ...res,
        filename: format === 'tar' ? (baseName.endsWith('.tar') ? baseName : baseName + '.tar') : (/\.tar\.gz$|\.tgz$/i.test(baseName) ? baseName : baseName + '.tar.gz'),
        inputBytes,
        ratio: inputBytes ? ((1 - res.outputBytes / inputBytes) * 100) : 0
      };
    }

    if (format === 'gz') {
      const f = list[0];
      let doneIn = 0;
      const tot = Math.max(1, f.size);
      const meter = new TransformStream({
        transform(chunk, ctrl) {
          doneIn += chunk.byteLength;
          if (onProgress) onProgress(Math.min(96, Math.round((doneIn / tot) * 95)));
          ctrl.enqueue(chunk);
        }
      });
      const stream = f.stream().pipeThrough(meter).pipeThrough(makeGzipTransform());
      const res = await consumeReadableStream(stream, 'application/gzip', writableStream);
      if (onProgress) onProgress(100);
      return {
        ...res,
        filename: f.name.endsWith('.gz') ? f.name : f.name + '.gz',
        inputBytes: f.size,
        ratio: f.size ? ((1 - res.outputBytes / f.size) * 100) : 0
      };
    }

    // ZIP DEFLATE (JSZip; also supports writing directly to writableStream if provided)
    const JSZip = await loadJSZip(null);
    const zip = new JSZip();
    for (const f of list) {
      const rel = (f.webkitRelativePath && f.webkitRelativePath.trim()) ? f.webkitRelativePath : f.name;
      zip.file(rel, f, { date: new Date(f.lastModified || Date.now()) });
    }
    const blob = await zip.generateAsync(
      {
        type: 'blob',
        compression: 'DEFLATE',
        compressionOptions: { level: Math.max(1, Math.min(9, level || 6)) }
      },
      meta => { if (onProgress) onProgress(Math.round(meta.percent || 0)); }
    );
    if (writableStream) {
      await blob.stream().pipeTo(writableStream);
    }
    if (onProgress) onProgress(100);
    return {
      blob: writableStream ? null : blob,
      directSaved: !!writableStream,
      filename: baseName.endsWith('.zip') ? baseName : baseName + '.zip',
      inputBytes,
      outputBytes: blob.size,
      ratio: inputBytes ? ((1 - blob.size / inputBytes) * 100) : 0
    };
  }

  /* ============================================================================
   * 20. WEB WORKER BRIDGE (STREAMING SHA-256 & LARGE FILE SEARCH)
   * ============================================================================ */
  const FALLBACK_SHA256_K = new Uint32Array([
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
  ]);
  class FallbackStreamSha256 {
    constructor() {
      this.h = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
      this.buf = new Uint8Array(64);
      this.bufLen = 0;
      this.totalBytes = 0;
      this.w = new Uint32Array(64);
    }
    _compress(block, off) {
      const w = this.w, h = this.h;
      for (let i = 0; i < 16; i++) {
        const j = off + i * 4;
        w[i] = ((block[j] << 24) | (block[j + 1] << 16) | (block[j + 2] << 8) | block[j + 3]) >>> 0;
      }
      for (let i = 16; i < 64; i++) {
        const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
        const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      let a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
      for (let i = 0; i < 64; i++) {
        const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        const ch = (e & f) ^ ((~e) & g);
        const t1 = (hh + S1 + ch + FALLBACK_SHA256_K[i] + w[i]) >>> 0;
        const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        hh = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0; h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
      h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0; h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
    }
    update(chunk) {
      this.totalBytes += chunk.length;
      let pos = 0;
      if (this.bufLen > 0) {
        const need = 64 - this.bufLen;
        if (chunk.length < need) { this.buf.set(chunk, this.bufLen); this.bufLen += chunk.length; return; }
        this.buf.set(chunk.subarray(0, need), this.bufLen);
        this._compress(this.buf, 0);
        this.bufLen = 0;
        pos = need;
      }
      while (pos + 64 <= chunk.length) { this._compress(chunk, pos); pos += 64; }
      if (pos < chunk.length) { this.buf.set(chunk.subarray(pos), 0); this.bufLen = chunk.length - pos; }
    }
    digestHex() {
      const bitLenHi = Math.floor(this.totalBytes / 0x20000000);
      const bitLenLo = (this.totalBytes * 8) >>> 0;
      const pad = new Uint8Array(this.bufLen < 56 ? (64 - this.bufLen) : (128 - this.bufLen));
      pad[0] = 0x80;
      const dv = new DataView(pad.buffer);
      dv.setUint32(pad.length - 8, bitLenHi >>> 0, false);
      dv.setUint32(pad.length - 4, bitLenLo >>> 0, false);
      const savedTotal = this.totalBytes;
      this.update(pad);
      this.totalBytes = savedTotal;
      return Array.from(this.h, x => x.toString(16).padStart(8, '0')).join('');
    }
  }

  async function hashFileMainThread(file, onProgress) {
    const CHUNK = 4 * 1024 * 1024;
    const hasher = new FallbackStreamSha256();
    const total = Math.max(1, file.size);
    let off = 0, lastPct = -1;
    while (off < file.size) {
      const end = Math.min(file.size, off + CHUNK);
      const u8 = new Uint8Array(await file.slice(off, end).arrayBuffer());
      hasher.update(u8);
      off = end;
      const pct = Math.round((off / total) * 100);
      if (pct !== lastPct) { lastPct = pct; if (onProgress) onProgress(pct); }
      await fastYield();
    }
    return hasher.digestHex();
  }

  async function searchLargeFileMainThread(file, query, isRegex, onProgress, maxHits = 200) {
    const CHUNK = 2 * 1024 * 1024;
    const total = Math.max(1, file.size);
    const dec = new TextDecoder('utf-8', { fatal: false });
    const enc = new TextEncoder();
    const re = isRegex ? new RegExp(query, 'gi') : null;
    const ql = isRegex ? '' : String(query || '').toLowerCase();
    const hits = [];
    let off = 0, lastPct = -1;
    while (off < file.size && hits.length < maxHits) {
      const end = Math.min(file.size, off + CHUNK);
      const txt = dec.decode(new Uint8Array(await file.slice(off, end).arrayBuffer()));
      const parts = txt.split(/(\r?\n)/);
      let localOff = 0;
      for (let i = 0; i < parts.length && hits.length < maxHits; i += 2) {
        const line = parts[i], nl = parts[i + 1] || '';
        const matched = re ? (re.lastIndex = 0, re.test(line)) : line.toLowerCase().includes(ql);
        if (matched) hits.push({ byteOffset: off + localOff, preview: line.slice(0, 180) });
        localOff += enc.encode(line).length + nl.length;
      }
      off = end;
      const pct = Math.round((off / total) * 100);
      if (pct !== lastPct) { lastPct = pct; if (onProgress) onProgress(pct); }
      await fastYield();
    }
    return hits;
  }

  function parseCsvMainThread(text, sep, maxRows = 100000) {
    const str = String(text || '');
    let effSep = sep;
    if (!effSep || effSep === 'auto') {
      const lines = str.slice(0, 16384).replace(/\r\n?/g, '\n').split('\n').filter(l => l.trim()).slice(0, 15);
      const cands = [',', ';', '\t', '|'];
      let best = ',', bestScore = -1;
      for (const c of cands) {
        const counts = lines.map(line => {
          let q = false, cnt = 0;
          for (let i = 0; i < line.length; i++) {
            const ch = line[i];
            if (ch === '"') { if (q && line[i + 1] === '"') i++; else q = !q; }
            else if (!q && ch === c) cnt++;
          }
          return cnt;
        });
        if (!counts.length) continue;
        const minC = Math.min(...counts), maxC = Math.max(...counts), avg = counts.reduce((a, b) => a + b, 0) / counts.length;
        if (avg <= 0) continue;
        const score = ((minC > 0 && maxC - minC <= Math.max(1, Math.floor(avg * 0.25))) ? 1000 : 0) + avg * 10 - (maxC - minC) * 5;
        if (score > bestScore) { bestScore = score; best = c; }
      }
      effSep = best;
    }
    const rows = [];
    let totalRows = 0, row = [], cur = '', q = false;
    let i = str.charCodeAt(0) === 0xFEFF ? 1 : 0;
    for (; i < str.length; i++) {
      const c = str[i];
      if (q) {
        if (c === '"' && str[i + 1] === '"') { cur += '"'; i++; }
        else if (c === '"') q = false;
        else cur += c;
      } else {
        if (c === '"' && cur.length === 0) q = true;
        else if (c === effSep) { row.push(cur); cur = ''; }
        else if (c === '\n' || c === '\r') {
          if (c === '\r' && str[i + 1] === '\n') i++;
          row.push(cur); cur = '';
          if (row.length > 1 || (row.length === 1 && row[0] !== '')) {
            totalRows++;
            if (rows.length <= maxRows) rows.push(row);
          }
          row = [];
        } else cur += c;
      }
    }
    if (cur.length > 0 || row.length > 0) {
      row.push(cur);
      if (row.length > 1 || (row.length === 1 && row[0] !== '')) {
        totalRows++;
        if (rows.length <= maxRows) rows.push(row);
      }
    }
    const maxCols = Math.min(200, rows.slice(0, 120).reduce((m, r) => Math.max(m, r.length), 1));
    const head = rows.length ? Array.from({ length: maxCols }, (_, k) => rows[0][k] || '') : [];
    const body = rows.length > 1 ? rows.slice(1) : [];
    const bodyTotal = Math.max(0, totalRows - 1);
    return { sep: effSep, head, rows: body, totalRows: bodyTotal, truncated: bodyTotal > body.length };
  }

  function myersDiffMainThread(textA, textB) {
    const a = String(textA || '').replace(/\r\n?/g, '\n').split('\n');
    const b = String(textB || '').replace(/\r\n?/g, '\n').split('\n');
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start++;
    let endA = a.length - 1, endB = b.length - 1;
    while (endA >= start && endB >= start && a[endA] === b[endB]) { endA--; endB--; }
    const prefix = a.slice(0, start).map(l => [' ', l]);
    const suffix = a.slice(endA + 1).map(l => [' ', l]);
    const midA = a.slice(start, endA + 1), midB = b.slice(start, endB + 1);
    const N = midA.length, M = midB.length;
    if (N === 0 && M === 0) return { rows: prefix, addC: 0, delC: 0, a, b };
    if (N === 0) return { rows: [...prefix, ...midB.map(l => ['+', l]), ...suffix], addC: M, delC: 0, a, b };
    if (M === 0) return { rows: [...prefix, ...midA.map(l => ['-', l]), ...suffix], addC: 0, delC: N, a, b };
    const MAX_D = Math.min(N + M, 2400), offset = MAX_D + 1;
    const v = new Int32Array(2 * MAX_D + 4), trace = [];
    let foundD = -1;
    outer:
    for (let d = 0; d <= MAX_D; d++) {
      trace.push(v.slice());
      for (let k = -d; k <= d; k += 2) {
        const idx = k + offset;
        let x = (k === -d || (k !== d && v[idx - 1] < v[idx + 1])) ? v[idx + 1] : (v[idx - 1] + 1);
        let y = x - k;
        while (x < N && y < M && midA[x] === midB[y]) { x++; y++; }
        v[idx] = x;
        if (x >= N && y >= M) { foundD = d; break outer; }
      }
    }
    const midRows = [];
    let addC = 0, delC = 0;
    if (foundD >= 0) {
      let x = N, y = M;
      for (let d = foundD; d > 0; d--) {
        const tv = trace[d], k = x - y, idx = k + offset;
        const prevK = (k === -d || (k !== d && tv[idx - 1] < tv[idx + 1])) ? (k + 1) : (k - 1);
        const prevX = tv[prevK + offset], prevY = prevX - prevK;
        while (x > prevX && y > prevY) { x--; y--; midRows.push([' ', midA[x]]); }
        if (x === prevX) { y--; midRows.push(['+', midB[y]]); addC++; }
        else { x--; midRows.push(['-', midA[x]]); delC++; }
      }
      while (x > 0 && y > 0) { x--; y--; midRows.push([' ', midA[x]]); }
      midRows.reverse();
    } else {
      const mx = Math.max(N, M);
      for (let i = 0; i < mx; i++) {
        if (i < N && i < M && midA[i] === midB[i]) midRows.push([' ', midA[i]]);
        else { if (i < N) { midRows.push(['-', midA[i]]); delC++; } if (i < M) { midRows.push(['+', midB[i]]); addC++; } }
      }
    }
    return { rows: [...prefix, ...midRows, ...suffix], addC, delC, a, b };
  }

  let workerInst = null, workerSeq = 1, workerUnavailable = false;
  const workerPending = new Map();
  function getComputeWorker() {
    if (workerUnavailable || typeof Worker === 'undefined') return null;
    if (workerInst) return workerInst;
    try {
      workerInst = new Worker('./worker-engine.js');
    } catch {
      workerUnavailable = true;
      return null;
    }
    workerInst.onmessage = e => {
      const { id, type, pct, result, hex, hits, error } = e.data || {};
      const job = workerPending.get(id);
      if (!job) return;
      if (type === 'progress') { if (job.onProgress) job.onProgress(pct); return; }
      workerPending.delete(id);
      if (type === 'done') job.resolve(result !== undefined ? result : (hex !== undefined ? hex : hits));
      else job.reject(new Error(error || 'Worker 任务失败'));
    };
    workerInst.onerror = err => {
      workerUnavailable = true;
      const pending = [...workerPending.values()];
      workerPending.clear();
      workerInst = null;
      for (const j of pending) {
        if (j.fallback) Promise.resolve().then(j.fallback).then(j.resolve, j.reject);
        else j.reject(new Error(err?.message || 'Worker 异常'));
      }
    };
    return workerInst;
  }

  function cancelAllWorkerJobs() {
    if (!workerPending.size) return;
    for (const [id, job] of workerPending) {
      try { workerInst?.postMessage({ id, op: 'cancel' }); } catch {}
      job.reject(new Error('CANCELED'));
    }
    workerPending.clear();
  }

  function runWorkerJob(op, payload, onProgress, fallbackFn) {
    const w = getComputeWorker();
    if (!w) return Promise.resolve().then(fallbackFn);
    return new Promise((resolve, reject) => {
      try {
        const id = workerSeq++;
        workerPending.set(id, { resolve, reject, onProgress, fallback: fallbackFn });
        w.postMessage({ id, op, ...payload });
      } catch {
        workerUnavailable = true;
        Promise.resolve().then(fallbackFn).then(resolve, reject);
      }
    });
  }

  function hashFileStreaming(file, onProgress = null) {
    return runWorkerJob('sha256', { file }, onProgress, () => hashFileMainThread(file, onProgress));
  }

  function searchLargeFile(file, query, isRegex = false, onProgress = null) {
    return runWorkerJob('search', { file, query, isRegex, maxHits: 200 }, onProgress, () => searchLargeFileMainThread(file, query, isRegex, onProgress, 200));
  }

  function parseCsvStreaming(fileOrText, sep = 'auto', maxRows = 100000, onProgress = null) {
    const isStr = typeof fileOrText === 'string';
    const payload = isStr ? { text: fileOrText, sep, maxRows } : { file: fileOrText, sep, maxRows };
    return runWorkerJob('parseCsv', payload, onProgress, async () => {
      const txt = isStr ? fileOrText : new TextDecoder('utf-8', { fatal: false }).decode(new Uint8Array(await fileOrText.slice(0, Math.min(fileOrText.size, 32 * 1024 * 1024)).arrayBuffer()));
      return parseCsvMainThread(txt, sep, maxRows);
    });
  }

  function computeMyersDiff(textA, textB) {
    return runWorkerJob('diff', { textA, textB }, null, () => myersDiffMainThread(textA, textB));
  }

  /* ============================================================================
   * 21. NIST FIPS 204 ML-DSA DIGITAL SIGNATURES & PASSPHRASE KEY PROTECTION
   * ============================================================================ */
  const PQC_SIGN_ALGOS = {
    'ml-dsa-65': { tag: 'PQ-MLDSA65', label: 'ML-DSA-65 (NIST FIPS 204 · 3 级)', fn: 'ml_dsa65' },
    'ml-dsa-87': { tag: 'PQ-MLDSA87', label: 'ML-DSA-87 (NIST FIPS 204 · 5 级)', fn: 'ml_dsa87' }
  };
  let pqcDsaPromise = null;
  async function loadNobleDsa(Prog) {
    if (pqcDsaPromise) return pqcDsaPromise;
    if (Prog) Prog.show('首次加载抗量子数字签名引擎 (ML-DSA FIPS 204)...', 25);
    pqcDsaPromise = importEsm('https://cdn.jsdelivr.net/npm/@noble/post-quantum@0.7.1/ml-dsa.js/+esm')
      .catch(e => { pqcDsaPromise = null; throw e; });
    return pqcDsaPromise;
  }

  async function protectPqKeyPem(plainPem, passphrase) {
    if (!passphrase) return plainPem;
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const km = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 200000, hash: 'SHA-512' }, km, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plainPem)));
    const packed = new Uint8Array(28 + ct.length);
    packed.set(salt, 0); packed.set(iv, 16); packed.set(ct, 28);
    const b64 = u8ToB64(packed).replace(/.{1,64}/g, '$&\n').trim();
    return `-----BEGIN ENCRYPTED PQ SECRET KEY-----\n${b64}\n-----END ENCRYPTED PQ SECRET KEY-----`;
  }

  async function unlockPqKeyPem(pemText, getPassphraseFn) {
    const txt = String(pemText || '').trim();
    const m = txt.match(/-----BEGIN ENCRYPTED PQ SECRET KEY-----([\s\S]*?)-----END ENCRYPTED PQ SECRET KEY-----/);
    if (!m) return txt;
    const pwd = typeof getPassphraseFn === 'function' ? await getPassphraseFn() : String(getPassphraseFn || '');
    if (!pwd) throw new Error('该私钥已设置口令保护，请输入解锁口令');
    const packed = b64ToU8(m[1]);
    if (packed.length < 44) throw new Error('加密私钥格式损坏');
    const salt = packed.subarray(0, 16), iv = packed.subarray(16, 28), ct = packed.subarray(28);
    const km = await crypto.subtle.importKey('raw', new TextEncoder().encode(pwd), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 200000, hash: 'SHA-512' }, km, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    try {
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
      return new TextDecoder().decode(plain);
    } catch {
      throw new Error('私钥口令错误或私钥已损坏');
    }
  }

  async function generatePqSignKeypair(algoKey = 'ml-dsa-65', passphrase = '', Prog = null) {
    const algo = PQC_SIGN_ALGOS[algoKey] || PQC_SIGN_ALGOS['ml-dsa-65'];
    const mod = await loadNobleDsa(Prog);
    if (Prog) Prog.update(`正在生成 ${algo.label} 签名密钥对...`, 65);
    const { publicKey, secretKey } = mod[algo.fn].keygen();
    const pubPem = toPqPem(algo.tag, 'PUBLIC KEY', publicKey);
    let secPem = toPqPem(algo.tag, 'SECRET KEY', secretKey);
    if (passphrase) secPem = await protectPqKeyPem(secPem, passphrase);
    if (Prog) Prog.hide();
    return { algo: algoKey, label: algo.label, publicKeyPem: pubPem, secretKeyPem: secPem, publicKeyBytes: publicKey.length, secretKeyBytes: secretKey.length };
  }

  function parsePqSignPem(pemText, expectedKind) {
    const m = String(pemText || '').trim().match(/-----BEGIN\s+(PQ-MLDSA(?:65|87))\s+(PUBLIC|SECRET)\s+KEY-----([\s\S]*?)-----END\s+\1\s+\2\s+KEY-----/);
    if (!m) throw new Error(`签名密钥格式无效，需要 ${expectedKind}`);
    const [, tag, kind, body] = m;
    if (expectedKind && (kind + ' KEY') !== expectedKind) throw new Error(`需要 ${expectedKind}，但提供了 ${kind} KEY`);
    const algo = Object.values(PQC_SIGN_ALGOS).find(a => a.tag === tag);
    if (!algo) throw new Error('不支持的签名算法：' + tag);
    return { algo, bytes: b64ToU8(body) };
  }

  function buildPqSigCanonicalMessage(algoTag, sha256Hex, fileName, fileSize, signedAt) {
    return new TextEncoder().encode(`PQSIG2|${algoTag}|${String(sha256Hex).toLowerCase()}|${fileName}|${fileSize}|${signedAt}`);
  }

  async function pqSignFile(file, secretKeyPem, Prog = null) {
    const unlocked = await unlockPqKeyPem(secretKeyPem, () => askPassphrase('该签名私钥已加密，请输入私钥解锁口令：'));
    const { algo, bytes: secBytes } = parsePqSignPem(unlocked, 'SECRET KEY');
    const mod = await loadNobleDsa(Prog);
    if (Prog) Prog.show('正在后台流式计算文件 SHA-256 摘要...', 20);
    const hex = await hashFileStreaming(file, pct => { if (Prog) Prog.update(`正在计算文件摘要 (${pct}%)...`, Math.round(20 + pct * 0.6)); });
    if (Prog) Prog.update(`正在使用 ${algo.label} 生成抗量子签名...`, 88);
    const signedAt = new Date().toISOString();
    const msgBytes = buildPqSigCanonicalMessage(algo.tag, hex, file.name, file.size, signedAt);
    const sig = mod[algo.fn].sign(secBytes, msgBytes);
    if (Prog) Prog.hide();
    const payload = {
      format: 'PQSIG2',
      algorithm: algo.tag,
      label: algo.label,
      fileName: file.name,
      fileSize: file.size,
      sha256: hex.toLowerCase(),
      signedAt,
      signature: u8ToB64(sig)
    };
    return {
      json: JSON.stringify(payload, null, 2),
      filename: file.name + '.pqsig',
      sha256: hex,
      label: algo.label
    };
  }

  async function pqVerifyFile(file, sigJsonText, publicKeyPem, Prog = null) {
    const obj = JSON.parse(String(sigJsonText || '').trim());
    if ((obj.format !== 'PQSIG1' && obj.format !== 'PQSIG2') || !obj.signature || !obj.sha256) throw new Error('无效的 .pqsig 签名文件');
    const { algo, bytes: pubBytes } = parsePqSignPem(publicKeyPem, 'PUBLIC KEY');
    if (obj.algorithm && obj.algorithm !== algo.tag) throw new Error(`算法不匹配：签名使用 ${obj.algorithm}，公钥为 ${algo.tag}`);
    const mod = await loadNobleDsa(Prog);
    if (Prog) Prog.show('正在后台流式校验文件 SHA-256 摘要...', 20);
    const hex = await hashFileStreaming(file, pct => { if (Prog) Prog.update(`正在校验文件摘要 (${pct}%)...`, Math.round(20 + pct * 0.65)); });
    if (Prog) Prog.update('正在验证抗量子数字签名...', 92);
    const hashMatch = hex.toLowerCase() === String(obj.sha256).toLowerCase();
    const sigBytes = b64ToU8(obj.signature);
    let sigValid = false;
    if (hashMatch) {
      if (obj.format === 'PQSIG2') {
        const msgBytes = buildPqSigCanonicalMessage(algo.tag, obj.sha256, obj.fileName ?? '', obj.fileSize ?? 0, obj.signedAt ?? '');
        sigValid = !!mod[algo.fn].verify(pubBytes, msgBytes, sigBytes);
      } else {
        const digestBytes = new Uint8Array(hex.match(/../g).map(h => parseInt(h, 16)));
        sigValid = !!mod[algo.fn].verify(pubBytes, digestBytes, sigBytes);
      }
    }
    if (Prog) Prog.hide();
    return { valid: sigValid, hashMatch, sha256: hex, expectedSha256: obj.sha256, label: algo.label, signedAt: obj.signedAt, fileName: obj.fileName };
  }

  /* ============================================================================
   * 22. BATCH IMAGE CONVERSION PIPELINE (WebP / JPG / PNG + TARGET KB + ZIP/FOLDER)
   * ============================================================================ */
  async function batchConvertImages(files, opts = {}, onProgress = null) {
    const list = Array.from(files || []);
    if (!list.length) throw new Error('请先选择图片');
    const mime = opts.mime || 'image/webp';
    const ext = mime === 'image/jpeg' ? 'jpg' : mime === 'image/png' ? 'png' : 'webp';
    const baseQ = Math.max(0.1, Math.min(1, opts.quality || 0.85));
    const maxW = opts.maxWidth || 0;
    const maxKb = opts.maxKb || 0;
    const saveDir = opts.saveDir || null;
    const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
    const concurrency = Math.min(list.length, isMobile ? 2 : Math.min(4, Math.max(2, (navigator.hardwareConcurrency || 4) >> 1)));

    // Pre-assign unique output filenames deterministically
    const seenNames = new Map();
    const outNames = list.map(f => {
      const stem = f.name.replace(/\.[^.]+$/, '');
      const base = `${stem}.${ext}`;
      const n = seenNames.get(base) || 0;
      seenNames.set(base, n + 1);
      return n ? `${stem}_${n}.${ext}` : base;
    });

    const outputs = new Array(list.length);
    let nextIdx = 0, completed = 0;

    async function convertOne(i) {
      let srcFile = list[i], bmp = null;
      if (/\.heic$|\.heif$/i.test(srcFile.name)) {
        // Probe Apple WebKit / OS native hardware HEIC decoder first (0 KB WASM download, ~8ms hardware decode on Safari/iOS/macOS)
        try { bmp = await createImageBitmap(srcFile); } catch { bmp = null; }
        if (!bmp) {
          try { srcFile = await decodeHeicBlob(srcFile, 'image/png', 0.95, null); } catch {}
        }
      }
      if (!bmp) bmp = await createImageBitmap(srcFile);
      let w = bmp.width, h = bmp.height;
      if (maxW > 0 && w > maxW) { h = Math.max(1, Math.round(h * (maxW / w))); w = maxW; }
      [w, h] = clampCanvasDims(w, h);
      const useOffscreen = typeof OffscreenCanvas !== 'undefined' && typeof OffscreenCanvas.prototype.convertToBlob === 'function';
      const cv = useOffscreen ? new OffscreenCanvas(w, h) : document.createElement('canvas');
      let blob;
      try {
        if (!useOffscreen) { cv.width = w; cv.height = h; }
        const ctx = cv.getContext('2d');
        if (mime === 'image/jpeg') { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h); }
        ctx.drawImage(bmp, 0, 0, w, h);
        bmp.close?.();

        const toBlob = q => useOffscreen
          ? cv.convertToBlob({ type: mime, quality: q })
          : new Promise(r => cv.toBlob(b => r(b), mime, q));
        blob = await toBlob(baseQ);
        if (maxKb > 0 && mime !== 'image/png' && blob && blob.size > maxKb * 1024) {
          let lo = 0.12, hi = baseQ, best = blob;
          for (let step = 0; step < 6; step++) {
            const mid = (lo + hi) / 2;
            const b = await toBlob(mid);
            if (b && b.size <= maxKb * 1024) { best = b; lo = mid; } else { hi = mid; }
          }
          blob = best;
        }
      } finally {
        cv.width = 0; cv.height = 0;
      }
      const outName = outNames[i];
      if (saveDir) {
        const fh = await saveDir.getFileHandle(outName, { create: true });
        const ws = await fh.createWritable();
        await ws.write(blob);
        await ws.close();
      } else {
        outputs[i] = new File([blob], outName, { type: mime });
      }
      completed++;
      if (onProgress) onProgress(completed, list.length, outName);
    }

    const workers = Array.from({ length: concurrency }, async () => {
      while (true) {
        const i = nextIdx++;
        if (i >= list.length) break;
        await convertOne(i);
      }
    });
    await Promise.all(workers);

    if (saveDir) return { directSaved: true, count: list.length };
    if (outputs.length === 1) return { blob: outputs[0], filename: outputs[0].name, count: 1 };
    const zipRes = await createArchiveBlob(outputs, { format: 'zip-store', name: `批量转换_${ext}_${outputs.length}张` });
    return { blob: zipRes.blob, filename: zipRes.filename, count: outputs.length };
  }

  /* ============================================================================
   * 23. ZERO-DEPENDENCY PURE-JS SQLITE 3 B-TREE & READ-ONLY SQL QUERY ENGINE
   * ============================================================================ */
  function splitTopLevelSql(str, sep = ',') {
    const out = [];
    let cur = '', depth = 0, q = '';
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (q) {
        cur += ch;
        if (ch === q) {
          if (str[i + 1] === q) { cur += str[++i]; }
          else q = '';
        } else if (q === '[' && ch === ']') q = '';
        continue;
      }
      if (ch === "'" || ch === '"' || ch === '`' || ch === '[') { q = ch; cur += ch; continue; }
      if (ch === '(') { depth++; cur += ch; continue; }
      if (ch === ')') { if (depth > 0) depth--; cur += ch; continue; }
      if (depth === 0 && ch === sep) { if (cur.trim()) out.push(cur.trim()); cur = ''; continue; }
      cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }

  function unquoteSqlIdent(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith('`') && s.endsWith('`')) || (s.startsWith("'") && s.endsWith("'"))) {
      return s.slice(1, -1).replace(/""/g, '"').replace(/''/g, "'");
    }
    if (s.startsWith('[') && s.endsWith(']')) return s.slice(1, -1);
    return s;
  }

  function parseCreateTableColumns(sql) {
    const s = String(sql || '').trim();
    const openIdx = s.indexOf('(');
    const closeIdx = s.lastIndexOf(')');
    if (openIdx < 0 || closeIdx <= openIdx) return { columns: [], ipkIndex: -1, withoutRowid: false };
    const withoutRowid = /\)\s*WITHOUT\s+ROWID\b/i.test(s.slice(closeIdx));
    const body = s.slice(openIdx + 1, closeIdx);
    const parts = splitTopLevelSql(body, ',');
    const columns = [];
    let ipkIndex = -1;
    for (const part of parts) {
      const clean = part.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '').trim();
      if (!clean) continue;
      if (/^(PRIMARY\s+KEY|FOREIGN\s+KEY|UNIQUE|CHECK|CONSTRAINT)\b/i.test(clean)) {
        const pkMatch = clean.match(/^PRIMARY\s+KEY\s*\(([^)]+)\)/i);
        if (pkMatch) {
          const pkCols = splitTopLevelSql(pkMatch[1], ',').map(x => unquoteSqlIdent(x.split(/\s+/)[0]).toLowerCase());
          if (pkCols.length === 1) {
            const idx = columns.findIndex(c => c.name.toLowerCase() === pkCols[0]);
            if (idx >= 0) {
              columns[idx].pk = true;
              if (/^INTEGER$/i.test(columns[idx].type) && !withoutRowid) ipkIndex = idx;
            }
          } else {
            for (const pkc of pkCols) {
              const idx = columns.findIndex(c => c.name.toLowerCase() === pkc);
              if (idx >= 0) columns[idx].pk = true;
            }
          }
        }
        continue;
      }
      let name = '', rest = '';
      if (/^["'`\[]/.test(clean)) {
        const q = clean[0] === '[' ? ']' : clean[0];
        let end = 1;
        while (end < clean.length) {
          if (clean[end] === q) {
            if (q !== ']' && clean[end + 1] === q) { end += 2; continue; }
            break;
          }
          end++;
        }
        name = unquoteSqlIdent(clean.slice(0, end + 1));
        rest = clean.slice(end + 1).trim();
      } else {
        const m = clean.match(/^([^\s,()]+)([\s\S]*)$/);
        if (!m) continue;
        name = unquoteSqlIdent(m[1]);
        rest = (m[2] || '').trim();
      }
      if (!name) continue;
      const typePart = rest.split(/\b(?:CONSTRAINT|PRIMARY|NOT|NULL|UNIQUE|CHECK|DEFAULT|COLLATE|REFERENCES|GENERATED|AS|AUTOINCREMENT)\b/i)[0].trim();
      const typeMatch = typePart.match(/^([A-Za-z0-9_]+(?:\s+[A-Za-z0-9_]+)*?(?:\s*\([^)]*\))?)/);
      const colType = typeMatch ? typeMatch[1].trim() : '';
      const isPk = /\bPRIMARY\s+KEY\b/i.test(rest);
      if (isPk && /^INTEGER$/i.test(colType) && !/\bDESC\b/i.test(rest) && !withoutRowid) {
        ipkIndex = columns.length;
      }
      columns.push({
        cid: columns.length,
        name,
        type: colType || 'ANY',
        notNull: /\bNOT\s+NULL\b/i.test(rest),
        pk: isPk
      });
    }
    return { columns, ipkIndex, withoutRowid };
  }

  function openSqliteDatabase(u8Input) {
    const u8 = u8Input instanceof Uint8Array ? u8Input : new Uint8Array(u8Input);
    if (u8.length < 100) throw new Error('文件小于 100 字节，非有效 SQLite 3 数据库');
    const magic = new TextDecoder('ascii').decode(u8.subarray(0, 15));
    if (magic !== 'SQLite format 3') throw new Error('文件头不是 SQLite format 3');
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let ps = dv.getUint16(16, false);
    if (ps === 1) ps = 65536;
    if (ps < 512) throw new Error('SQLite 页大小异常');
    const reserved = u8[20] || 0;
    const U = Math.max(512, ps - reserved);
    const X_LEAF = U - 35;
    const M_COMMON = (((U - 12) * 32 / 255) | 0) - 23;
    const X_INDEX = (((U - 12) * 64 / 255) | 0) - 23;
    const encCode = dv.getUint32(56, false);
    const encName = { 1: 'utf-8', 2: 'utf-16le', 3: 'utf-16be' }[encCode] || 'utf-8';
    const txtDec = new TextDecoder(encName);
    const dbMeta = {
      pageSize: ps,
      usableSize: U,
      pageCount: dv.getUint32(28, false) || Math.floor(u8.length / ps),
      freelistCount: dv.getUint32(36, false),
      schemaCookie: dv.getUint32(40, false),
      schemaFormat: dv.getUint32(44, false),
      encoding: encName.toUpperCase(),
      userVersion: dv.getUint32(60, false),
      applicationId: dv.getUint32(68, false),
      sqliteVersion: dv.getUint32(96, false)
    };

    function readVarint(buf, p) {
      let v = 0n;
      for (let i = 0; i < 9 && p < buf.length; i++) {
        const b = buf[p++];
        if (i === 8) {
          v = (v << 8n) | BigInt(b);
          const signed = BigInt.asIntN(64, v);
          const num = (signed >= -9007199254740991n && signed <= 9007199254740991n) ? Number(signed) : signed;
          return [num, p];
        }
        v = (v << 7n) | BigInt(b & 0x7f);
        if ((b & 0x80) === 0) {
          const num = v <= 9007199254740991n ? Number(v) : v;
          return [num, p];
        }
      }
      return [Number(v), p];
    }

    function extractPayload(payLenNum, pStart, maxLocal) {
      const payLen = Number(payLenNum);
      if (!Number.isFinite(payLen) || payLen <= 0 || payLen > 16 * 1024 * 1024 || pStart >= u8.length) return null;
      let local = payLen;
      if (payLen > maxLocal) {
        const K = M_COMMON + ((payLen - M_COMMON) % (U - 4));
        local = K <= maxLocal ? K : M_COMMON;
      }
      if (local >= payLen) {
        return u8.subarray(pStart, Math.min(u8.length, pStart + payLen));
      }
      const rec = new Uint8Array(payLen);
      let off = Math.min(local, u8.length - pStart);
      rec.set(u8.subarray(pStart, pStart + off), 0);
      let ov = (pStart + local + 4 <= u8.length) ? dv.getUint32(pStart + local, false) : 0;
      const ovSeen = new Set();
      while (ov > 0 && off < payLen && !ovSeen.has(ov) && ovSeen.size < 4096) {
        ovSeen.add(ov);
        const ob = (ov - 1) * ps;
        if (ob < 0 || ob + 4 > u8.length) break;
        const nx = dv.getUint32(ob, false);
        const tk = Math.min(U - 4, payLen - off, u8.length - (ob + 4));
        if (tk > 0) {
          rec.set(u8.subarray(ob + 4, ob + 4 + tk), off);
          off += tk;
        }
        ov = nx;
      }
      return rec;
    }

    function decodeRecord(rec) {
      if (!rec || !rec.length) return [];
      const [hlRaw, p0] = readVarint(rec, 0);
      const hdrEnd = Math.min(Number(hlRaw), rec.length);
      const stypes = [];
      let q = p0;
      while (q < hdrEnd) {
        const [stRaw, nq] = readVarint(rec, q);
        if (nq <= q) break;
        stypes.push(Number(stRaw));
        q = nq;
      }
      const rdv = new DataView(rec.buffer, rec.byteOffset, rec.byteLength);
      let d = hdrEnd;
      const cols = [];
      for (const st of stypes) {
        if (st === 0) { cols.push(null); }
        else if (st === 1) { cols.push(d + 1 <= rec.length ? rdv.getInt8(d) : null); d += 1; }
        else if (st === 2) { cols.push(d + 2 <= rec.length ? rdv.getInt16(d, false) : null); d += 2; }
        else if (st === 3) {
          if (d + 3 <= rec.length) {
            const v = ((rec[d] << 24) >> 8) | (rec[d + 1] << 8) | rec[d + 2];
            cols.push(v);
          } else cols.push(null);
          d += 3;
        }
        else if (st === 4) { cols.push(d + 4 <= rec.length ? rdv.getInt32(d, false) : null); d += 4; }
        else if (st === 5) {
          if (d + 6 <= rec.length) {
            const hi = rdv.getInt16(d, false);
            const lo = rdv.getUint32(d + 2, false);
            cols.push(hi * 4294967296 + lo);
          } else cols.push(null);
          d += 6;
        }
        else if (st === 6) {
          if (d + 8 <= rec.length) {
            const bi = rdv.getBigInt64(d, false);
            cols.push((bi >= -9007199254740991n && bi <= 9007199254740991n) ? Number(bi) : bi.toString());
          } else cols.push(null);
          d += 8;
        }
        else if (st === 7) { cols.push(d + 8 <= rec.length ? rdv.getFloat64(d, false) : null); d += 8; }
        else if (st === 8) { cols.push(0); }
        else if (st === 9) { cols.push(1); }
        else if (st >= 13 && (st & 1) === 1) {
          const len = (st - 13) >> 1;
          cols.push(txtDec.decode(rec.subarray(d, Math.min(rec.length, d + len))));
          d += len;
        }
        else if (st >= 12 && (st & 1) === 0) {
          const len = (st - 12) >> 1;
          const sub = rec.subarray(d, Math.min(rec.length, d + Math.min(len, 16)));
          const hex = Array.from(sub).map(b => b.toString(16).padStart(2, '0')).join('');
          cols.push(`<BLOB ${len}B${len ? ': 0x' + hex + (len > 16 ? '…' : '') : ''}>`);
          d += len;
        } else {
          cols.push(null);
        }
      }
      return cols;
    }

    function scanBTree(rootPage, maxRows = 100000) {
      const rows = [];
      const seen = new Set();
      function walk(pgNo) {
        if (pgNo < 1 || seen.has(pgNo) || rows.length >= maxRows || seen.size > 65536) return;
        seen.add(pgNo);
        const base = (pgNo - 1) * ps;
        const ho = pgNo === 1 ? 100 : 0;
        if (base < 0 || base + ho + 8 > u8.length) return;
        const ptype = u8[base + ho];
        const cells = dv.getUint16(base + ho + 3, false);
        if (ptype === 0x05) {
          if (base + ho + 12 > u8.length) return;
          const ptrOff = base + ho + 12;
          for (let i = 0; i < cells && rows.length < maxRows; i++) {
            if (ptrOff + i * 2 + 2 > u8.length) break;
            const cp = base + dv.getUint16(ptrOff + i * 2, false);
            if (cp + 4 <= u8.length) walk(dv.getUint32(cp, false));
          }
          walk(dv.getUint32(base + ho + 8, false));
        } else if (ptype === 0x0D) {
          const ptrOff = base + ho + 8;
          for (let i = 0; i < cells && rows.length < maxRows; i++) {
            if (ptrOff + i * 2 + 2 > u8.length) break;
            const cp = base + dv.getUint16(ptrOff + i * 2, false);
            const [payLen, p1] = readVarint(u8, cp);
            const [rowid, p2] = readVarint(u8, p1);
            const rec = extractPayload(payLen, p2, X_LEAF);
            if (rec) rows.push({ rowid, values: decodeRecord(rec) });
          }
        } else if (ptype === 0x02) {
          if (base + ho + 12 > u8.length) return;
          const ptrOff = base + ho + 12;
          for (let i = 0; i < cells && rows.length < maxRows; i++) {
            if (ptrOff + i * 2 + 2 > u8.length) break;
            const cp = base + dv.getUint16(ptrOff + i * 2, false);
            if (cp + 4 > u8.length) continue;
            walk(dv.getUint32(cp, false));
            const [payLen, p1] = readVarint(u8, cp + 4);
            const rec = extractPayload(payLen, p1, X_INDEX);
            if (rec) rows.push({ rowid: rows.length + 1, values: decodeRecord(rec) });
          }
          walk(dv.getUint32(base + ho + 8, false));
        } else if (ptype === 0x0A) {
          const ptrOff = base + ho + 8;
          for (let i = 0; i < cells && rows.length < maxRows; i++) {
            if (ptrOff + i * 2 + 2 > u8.length) break;
            const cp = base + dv.getUint16(ptrOff + i * 2, false);
            const [payLen, p1] = readVarint(u8, cp);
            const rec = extractPayload(payLen, p1, X_INDEX);
            if (rec) rows.push({ rowid: rows.length + 1, values: decodeRecord(rec) });
          }
        }
      }
      walk(rootPage);
      return rows;
    }

    const masterRaw = scanBTree(1, 10000);
    const schemas = [];
    for (const r of masterRaw) {
      const c = r.values;
      if (c[0] && c[1]) {
        const type = String(c[0]);
        const name = String(c[1]);
        const tblName = String(c[2] || c[1]);
        const rootpage = Number(c[3] || 0);
        const sql = c[4] != null ? String(c[4]) : '';
        const parsed = type === 'table' ? parseCreateTableColumns(sql) : { columns: [], ipkIndex: -1, withoutRowid: false };
        schemas.push({ type, name, tblName, rootpage, sql, ...parsed });
      }
    }
    const tables = schemas.filter(s => s.type === 'table' && s.rootpage > 0);
    const rowCache = new Map();

    function readTable(tableName, maxRows = 50000) {
      const low = String(tableName || '').toLowerCase();
      if (low === 'sqlite_master' || low === 'sqlite_schema') {
        const cols = ['type', 'name', 'tbl_name', 'rootpage', 'sql'];
        const rows = schemas.map(s => [s.type, s.name, s.tblName, s.rootpage, s.sql]);
        return { columns: cols, columnMeta: cols.map((n, i) => ({ cid: i, name: n, type: 'TEXT', notNull: false, pk: false })), rows };
      }
      const tbl = tables.find(t => t.name.toLowerCase() === low);
      if (!tbl) throw new Error(`未找到数据表：${tableName}`);
      const cacheKey = `${tbl.name}|${maxRows}`;
      if (rowCache.has(cacheKey)) return rowCache.get(cacheKey);
      const rawRows = scanBTree(tbl.rootpage, maxRows);
      let colMeta = tbl.columns.slice();
      if (!colMeta.length) {
        const maxCols = rawRows.reduce((m, r) => Math.max(m, r.values.length), 0);
        colMeta = Array.from({ length: maxCols || 1 }, (_, i) => ({ cid: i, name: `col_${i + 1}`, type: 'ANY', notNull: false, pk: false }));
      }
      const colCount = colMeta.length;
      const normRows = rawRows.map(r => {
        const arr = new Array(colCount);
        for (let i = 0; i < colCount; i++) {
          let v = i < r.values.length ? r.values[i] : null;
          if (i === tbl.ipkIndex && v === null) v = typeof r.rowid === 'bigint' ? r.rowid.toString() : r.rowid;
          arr[i] = v;
        }
        arr._rowid = typeof r.rowid === 'bigint' ? r.rowid.toString() : r.rowid;
        return arr;
      });
      const res = { columns: colMeta.map(c => c.name), columnMeta: colMeta, rows: normRows, schema: tbl };
      rowCache.set(cacheKey, res);
      return res;
    }

    function evalSqlExpr(exprStr, rowObj) {
      const e = String(exprStr || '').trim();
      if (!e || /^NULL$/i.test(e)) return null;
      if (/^TRUE$/i.test(e)) return 1;
      if (/^FALSE$/i.test(e)) return 0;
      if (e.startsWith("'") && e.endsWith("'")) return e.slice(1, -1).replace(/''/g, "'");
      if (/^[+-]?\d+(?:\.\d+)?$/.test(e)) return Number(e);
      const fnMatch = e.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*\(([\s\S]*)\)$/);
      if (fnMatch) {
        const fn = fnMatch[1].toUpperCase();
        const args = splitTopLevelSql(fnMatch[2], ',').map(a => evalSqlExpr(a, rowObj));
        if (fn === 'LOWER') return args[0] == null ? null : String(args[0]).toLowerCase();
        if (fn === 'UPPER') return args[0] == null ? null : String(args[0]).toUpperCase();
        if (fn === 'LENGTH') return args[0] == null ? null : String(args[0]).length;
        if (fn === 'ABS') return args[0] == null ? null : Math.abs(Number(args[0]));
        if (fn === 'ROUND') return args[0] == null ? null : Number(Number(args[0]).toFixed(Number(args[1] || 0)));
        if (fn === 'COALESCE' || fn === 'IFNULL') { for (const a of args) if (a !== null && a !== undefined) return a; return null; }
        if (fn === 'SUBSTR' || fn === 'SUBSTRING') {
          if (args[0] == null) return null;
          const s = String(args[0]), st = Math.max(0, (Number(args[1]) || 1) - 1);
          return args[2] != null ? s.slice(st, st + Number(args[2])) : s.slice(st);
        }
      }
      const key = unquoteSqlIdent(e).toLowerCase();
      if (key in rowObj) return rowObj[key];
      const dot = key.indexOf('.');
      if (dot > 0) {
        const shortK = unquoteSqlIdent(key.slice(dot + 1)).toLowerCase();
        if (shortK in rowObj) return rowObj[shortK];
      }
      return undefined;
    }

    function evalWhere(condStr, rowObj) {
      let s = String(condStr || '').trim();
      if (!s) return true;
      while (s.startsWith('(') && s.endsWith(')')) {
        let d = 0, ok = true;
        for (let i = 0; i < s.length - 1; i++) {
          if (s[i] === '(') d++; else if (s[i] === ')') d--;
          if (d === 0) { ok = false; break; }
        }
        if (ok) s = s.slice(1, -1).trim(); else break;
      }
      const splitLogic = (txt, kw) => {
        const res = [];
        let d = 0, q = '', last = 0;
        const re = new RegExp(`\\b${kw}\\b`, 'ig');
        for (let i = 0; i < txt.length; i++) {
          const c = txt[i];
          if (q) { if (c === q) q = ''; continue; }
          if (c === "'" || c === '"' || c === '`') { q = c; continue; }
          if (c === '(') { d++; continue; }
          if (c === ')') { d = Math.max(0, d - 1); continue; }
          if (d === 0) {
            re.lastIndex = i;
            const m = re.exec(txt);
            if (m && m.index === i && (i === 0 || /[\s)]/.test(txt[i - 1])) && /[\s(]/.test(txt[i + kw.length] || ' ')) {
              if (kw === 'AND' && /\bBETWEEN\s+[^()]+$/i.test(txt.slice(last, i))) continue;
              res.push(txt.slice(last, i).trim());
              last = i + kw.length;
              i = last - 1;
            }
          }
        }
        if (res.length) { res.push(txt.slice(last).trim()); return res; }
        return null;
      };
      const ors = splitLogic(s, 'OR');
      if (ors) return ors.some(p => evalWhere(p, rowObj));
      const ands = splitLogic(s, 'AND');
      if (ands) return ands.every(p => evalWhere(p, rowObj));
      if (/^NOT\s+/i.test(s)) return !evalWhere(s.replace(/^NOT\s+/i, ''), rowObj);

      let m = s.match(/^([\s\S]+?)\s+IS\s+(NOT\s+)?NULL$/i);
      if (m) {
        const v = evalSqlExpr(m[1], rowObj);
        return m[2] ? (v !== null && v !== undefined) : (v === null || v === undefined);
      }
      m = s.match(/^([\s\S]+?)\s+(NOT\s+)?BETWEEN\s+([\s\S]+?)\s+AND\s+([\s\S]+)$/i);
      if (m) {
        const v = evalSqlExpr(m[1], rowObj), a = evalSqlExpr(m[3], rowObj), b = evalSqlExpr(m[4], rowObj);
        if (v == null) return false;
        const hit = v >= a && v <= b;
        return m[2] ? !hit : hit;
      }
      m = s.match(/^([\s\S]+?)\s+(NOT\s+)?IN\s*\(([\s\S]+)\)$/i);
      if (m) {
        const v = evalSqlExpr(m[1], rowObj);
        const set = splitTopLevelSql(m[3], ',').map(x => evalSqlExpr(x, rowObj));
        const hit = set.some(x => String(x) === String(v));
        return m[2] ? !hit : hit;
      }
      m = s.match(/^([\s\S]+?)\s+(NOT\s+)?LIKE\s+([\s\S]+)$/i);
      if (m) {
        const v = evalSqlExpr(m[1], rowObj), pat = evalSqlExpr(m[3], rowObj);
        if (v == null || pat == null) return false;
        const rx = new RegExp('^' + String(pat).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '[\\s\\S]*').replace(/_/g, '.') + '$', 'i');
        const hit = rx.test(String(v));
        return m[2] ? !hit : hit;
      }
      m = s.match(/^([\s\S]+?)\s*(!=|<>|<=|>=|=|<|>)\s*([\s\S]+)$/);
      if (m) {
        const l = evalSqlExpr(m[1], rowObj), op = m[2], r = evalSqlExpr(m[3], rowObj);
        if (l == null || r == null) return false;
        const ln = Number(l), rn = Number(r);
        const bothNum = typeof l === 'number' || typeof r === 'number' || (!isNaN(ln) && !isNaN(rn) && String(l).trim() !== '' && String(r).trim() !== '');
        const a = bothNum ? ln : String(l), b = bothNum ? rn : String(r);
        if (op === '=') return a == b;
        if (op === '!=' || op === '<>') return a != b;
        if (op === '<') return a < b;
        if (op === '<=') return a <= b;
        if (op === '>') return a > b;
        if (op === '>=') return a >= b;
      }
      return !!evalSqlExpr(s, rowObj);
    }

    function executeQuery(sqlText) {
      const q = String(sqlText || '').trim().replace(/;+\s*$/, '').trim();
      if (!q) throw new Error('请输入 SQL 查询语句');
      if (/^\s*(DROP|DELETE|UPDATE|INSERT|ALTER|CREATE|REPLACE|VACUUM|ATTACH|DETACH)\b/i.test(q)) {
        throw new Error('当前为只读安全检视模式，仅允许 SELECT / PRAGMA 查询');
      }
      const pragmaInfo = q.match(/^PRAGMA\s+table_info\s*\(\s*([^)]+)\s*\)$/i);
      if (pragmaInfo) {
        const t = readTable(unquoteSqlIdent(pragmaInfo[1]), 1);
        return [{
          columns: ['cid', 'name', 'type', 'notnull', 'pk'],
          values: t.columnMeta.map(c => [c.cid, c.name, c.type, c.notNull ? 1 : 0, c.pk ? 1 : 0])
        }];
      }
      if (/^PRAGMA\s+table_list$/i.test(q)) {
        return [{
          columns: ['type', 'name', 'rootpage', 'ncol', 'without_rowid'],
          values: tables.map(t => [t.type, t.name, t.rootpage, t.columns.length, t.withoutRowid ? 1 : 0])
        }];
      }
      const selMatch = q.match(/^SELECT\s+(DISTINCT\s+)?([\s\S]+?)\s+FROM\s+([\s\S]+)$/i);
      if (!selMatch) throw new Error('支持标准 SELECT ... FROM ... [JOIN] [WHERE] [GROUP BY] [ORDER BY] [LIMIT] 或 PRAGMA table_info(...)');
      const isDistinct = !!selMatch[1];
      const selectListRaw = selMatch[2].trim();
      let tail = selMatch[3].trim();

      let limit = null, offset = 0;
      const limM = tail.match(/\s+LIMIT\s+(\d+)(?:\s*(?:OFFSET\s+|,\s*)(\d+))?\s*$/i);
      if (limM) {
        if (/,/.test(limM[0])) { offset = Number(limM[1]); limit = Number(limM[2]); }
        else { limit = Number(limM[1]); offset = limM[2] ? Number(limM[2]) : 0; }
        tail = tail.slice(0, limM.index).trim();
      }
      let orderClause = '';
      const ordM = tail.match(/\s+ORDER\s+BY\s+([\s\S]+)$/i);
      if (ordM) { orderClause = ordM[1].trim(); tail = tail.slice(0, ordM.index).trim(); }
      let havingClause = '';
      const havM = tail.match(/\s+HAVING\s+([\s\S]+)$/i);
      if (havM) { havingClause = havM[1].trim(); tail = tail.slice(0, havM.index).trim(); }
      let groupClause = '';
      const grpM = tail.match(/\s+GROUP\s+BY\s+([\s\S]+)$/i);
      if (grpM) { groupClause = grpM[1].trim(); tail = tail.slice(0, grpM.index).trim(); }
      let whereClause = '';
      const whrM = tail.match(/\s+WHERE\s+([\s\S]+)$/i);
      if (whrM) { whereClause = whrM[1].trim(); tail = tail.slice(0, whrM.index).trim(); }

      const joinM = tail.match(/^([^\s]+)(?:\s+(?:AS\s+)?(?!(?:LEFT|INNER|JOIN)\b)([^\s]+))?(?:\s+(LEFT\s+)?(?:OUTER\s+|INNER\s+)?JOIN\s+([^\s]+)(?:\s+(?:AS\s+)?(?!(?:ON)\b)([^\s]+))?\s+ON\s+([\s\S]+))?$/i);
      if (!joinM) throw new Error('无法解析 FROM 子句：' + tail);
      const tbl1Name = unquoteSqlIdent(joinM[1]);
      const tbl1Alias = unquoteSqlIdent(joinM[2] || tbl1Name).toLowerCase();
      const t1 = readTable(tbl1Name, 100000);

      let recordObjs = t1.rows.map(r => {
        const o = { rowid: r._rowid, [tbl1Alias + '.rowid']: r._rowid };
        t1.columns.forEach((c, idx) => {
          const cl = c.toLowerCase();
          o[cl] = r[idx];
          o[tbl1Alias + '.' + cl] = r[idx];
        });
        o._orderedCols = t1.columns.slice();
        o._orderedVals = Array.from(r);
        return o;
      });

      if (joinM[4]) {
        const isLeft = !!joinM[3];
        const tbl2Name = unquoteSqlIdent(joinM[4]);
        const tbl2Alias = unquoteSqlIdent(joinM[5] || tbl2Name).toLowerCase();
        const onCond = joinM[6].trim();
        const t2 = readTable(tbl2Name, 50000);
        const joined = [];
        for (const r1 of recordObjs) {
          let matched = false;
          for (const r2 of t2.rows) {
            const merged = Object.assign({}, r1);
            t2.columns.forEach((c, idx) => {
              const cl = c.toLowerCase();
              if (!(cl in merged)) merged[cl] = r2[idx];
              merged[tbl2Alias + '.' + cl] = r2[idx];
            });
            merged._orderedCols = r1._orderedCols.concat(t2.columns.map(c => tbl1Name === tbl2Name ? `${tbl2Alias}.${c}` : c));
            merged._orderedVals = r1._orderedVals.concat(Array.from(r2));
            if (evalWhere(onCond, merged)) {
              joined.push(merged);
              matched = true;
            }
          }
          if (!matched && isLeft) {
            const merged = Object.assign({}, r1);
            t2.columns.forEach(c => { merged[tbl2Alias + '.' + c.toLowerCase()] = null; });
            merged._orderedCols = r1._orderedCols.concat(t2.columns);
            merged._orderedVals = r1._orderedVals.concat(new Array(t2.columns.length).fill(null));
            joined.push(merged);
          }
        }
        recordObjs = joined;
      }

      if (whereClause) {
        recordObjs = recordObjs.filter(r => evalWhere(whereClause, r));
      }

      const selItems = splitTopLevelSql(selectListRaw, ',').map(item => {
        const asM = item.match(/^([\s\S]+?)\s+AS\s+(["'`\[]?[^"'`\]]+["'`\]]?)$/i);
        const expr = asM ? asM[1].trim() : item.trim();
        const alias = asM ? unquoteSqlIdent(asM[2]) : unquoteSqlIdent(expr);
        const aggM = expr.match(/^(COUNT|SUM|AVG|MIN|MAX)\s*\(\s*(DISTINCT\s+)?([\s\S]+)\s*\)$/i);
        return { raw: item, expr, alias, agg: aggM ? { fn: aggM[1].toUpperCase(), distinct: !!aggM[2], arg: aggM[3].trim() } : null };
      });

      const hasAgg = selItems.some(x => x.agg) || !!groupClause;
      let outColumns = [];
      let outRows = [];
      let outRowMaps = [];

      if (hasAgg) {
        const grpExprs = groupClause ? splitTopLevelSql(groupClause, ',') : [];
        const groups = new Map();
        if (!recordObjs.length && !grpExprs.length) {
          groups.set('__all__', []);
        } else {
          for (const r of recordObjs) {
            const key = grpExprs.length ? JSON.stringify(grpExprs.map(g => evalSqlExpr(g, r))) : '__all__';
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(r);
          }
        }
        outColumns = selItems.map(x => x.alias);
        for (const [, grpRows] of groups) {
          const sample = grpRows[0] || {};
          const rowMap = Object.assign({}, sample);
          const vals = selItems.map(it => {
            if (!it.agg) return grpRows.length ? evalSqlExpr(it.expr, sample) : null;
            const { fn, distinct, arg } = it.agg;
            if (fn === 'COUNT' && arg === '*') return grpRows.length;
            let vs = grpRows.map(r => evalSqlExpr(arg, r)).filter(v => v !== null && v !== undefined);
            if (distinct) vs = Array.from(new Set(vs.map(String)));
            if (fn === 'COUNT') return vs.length;
            if (!vs.length) return null;
            if (fn === 'SUM') return vs.reduce((s, v) => s + (Number(v) || 0), 0);
            if (fn === 'AVG') return vs.reduce((s, v) => s + (Number(v) || 0), 0) / vs.length;
            if (fn === 'MIN') return vs.reduce((m, v) => (v < m ? v : m), vs[0]);
            if (fn === 'MAX') return vs.reduce((m, v) => (v > m ? v : m), vs[0]);
            return null;
          });
          outColumns.forEach((c, idx) => { rowMap[c.toLowerCase()] = vals[idx]; });
          if (havingClause && !evalWhere(havingClause, rowMap)) continue;
          outRows.push(vals);
          outRowMaps.push(rowMap);
        }
      } else if (selItems.length === 1 && selItems[0].expr === '*') {
        outColumns = recordObjs[0]?._orderedCols || t1.columns.slice();
        outRows = recordObjs.map(r => r._orderedVals.slice());
        outRowMaps = recordObjs;
      } else {
        const expanded = [];
        const baseCols = recordObjs[0]?._orderedCols || t1.columns;
        for (const it of selItems) {
          if (it.expr === '*') baseCols.forEach((c, idx) => expanded.push({ alias: c, pickIdx: idx }));
          else expanded.push(it);
        }
        outColumns = expanded.map(x => x.alias);
        for (const r of recordObjs) {
          const rowMap = Object.assign({}, r);
          const vals = expanded.map(x => x.pickIdx !== undefined ? r._orderedVals[x.pickIdx] : evalSqlExpr(x.expr, r));
          outColumns.forEach((c, idx) => { rowMap[c.toLowerCase()] = vals[idx]; });
          outRows.push(vals);
          outRowMaps.push(rowMap);
        }
      }

      if (orderClause) {
        const specs = splitTopLevelSql(orderClause, ',').map(sp => {
          const m = sp.trim().match(/^([\s\S]+?)(?:\s+(ASC|DESC))?$/i);
          return { expr: m[1].trim(), desc: /^DESC$/i.test(m[2] || '') };
        });
        const idxs = outRows.map((_, i) => i);
        idxs.sort((ia, ib) => {
          for (const sp of specs) {
            const colPos = /^\d+$/.test(sp.expr) ? (Number(sp.expr) - 1) : -1;
            const va = colPos >= 0 ? outRows[ia][colPos] : evalSqlExpr(sp.expr, outRowMaps[ia]);
            const vb = colPos >= 0 ? outRows[ib][colPos] : evalSqlExpr(sp.expr, outRowMaps[ib]);
            if (va === vb) continue;
            if (va == null) return sp.desc ? 1 : -1;
            if (vb == null) return sp.desc ? -1 : 1;
            const na = Number(va), nb = Number(vb);
            const cmp = (!isNaN(na) && !isNaN(nb)) ? (na - nb) : String(va).localeCompare(String(vb));
            if (cmp !== 0) return sp.desc ? -cmp : cmp;
          }
          return 0;
        });
        outRows = idxs.map(i => outRows[i]);
      }

      if (isDistinct) {
        const seenRows = new Set();
        outRows = outRows.filter(r => {
          const k = JSON.stringify(r);
          if (seenRows.has(k)) return false;
          seenRows.add(k);
          return true;
        });
      }

      if (offset > 0 || limit !== null) {
        outRows = outRows.slice(offset, limit !== null ? offset + limit : undefined);
      }
      return [{ columns: outColumns, values: outRows }];
    }

    return {
      meta: dbMeta,
      schemas,
      tables,
      readTable,
      executeQuery
    };
  }

  /* ============================================================================
   * 24. SHOREPRISM .MVENC (MVENC2\0\0) CROSS-PLATFORM POST-QUANTUM VAULT ENGINE
   *     Bit-for-bit compatible with MarkView / ShorePrism CryptoVaultEngine.swift
   *     Suites 0..3: ML-KEM-1024 + AES-256-GCM / Keccak-1600 / Threefish-1024 / RawXOR
   * ============================================================================ */
  const MVENC_MAGIC = new Uint8Array([0x4D, 0x56, 0x45, 0x4E, 0x43, 0x32, 0x00, 0x00]);
  const MVENC_HEADER_SIZE = 72;
  const MVENC_KEM_CT_SIZE = 1568;
  const MVENC_CHUNK_SIZE = 1048576;
  const MVENC_DEFAULT_ROUNDS = 200000;
  const MVENC_SUITES = {
    0: { id: 0, tagSize: 16, badge: 'ML-KEM-1024 · AES-256-GCM', label: 'ML-KEM-1024 + PBKDF2-SHA512 + AES-256-GCM' },
    1: { id: 1, tagSize: 32, badge: 'ML-KEM-1024 · Keccak-1600', label: 'ML-KEM-1024 + Keccak-1600 / SHAKE-256 Duplex' },
    2: { id: 2, tagSize: 32, badge: 'ML-KEM-1024 · Threefish-1024', label: 'ML-KEM-1024 + Threefish-1024 (80 轮 ARX)' },
    3: { id: 3, tagSize: 16, badge: 'XOR + ML-KEM-1024', label: '密钥文件字节异或 + ML-KEM-1024 + AES-256-GCM' }
  };

  const M64 = 0xFFFFFFFFFFFFFFFFn;
  const rotl64 = (x, n) => (n === 0n ? x : (((x << n) & M64) | (x >> (64n - n))));

  const KECCAK_RC = [
    0x0000000000000001n, 0x0000000000008082n, 0x800000000000808An, 0x8000000080008000n,
    0x000000000000808Bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
    0x000000000000008An, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000An,
    0x000000008000808Bn, 0x800000000000008Bn, 0x8000000000008089n, 0x8000000000008003n,
    0x8000000000008002n, 0x8000000000000080n, 0x000000000000800An, 0x800000008000000An,
    0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n
  ];
  const KECCAK_ROT = [
    0n,  1n, 62n, 28n, 27n,
    36n, 44n,  6n, 55n, 20n,
    3n, 10n, 43n, 25n, 39n,
    41n, 45n, 15n, 21n,  8n,
    18n,  2n, 61n, 56n, 14n
  ];

  class KeccakSponge {
    constructor(rate = 136) {
      this.rate = rate;
      this.state = new BigUint64Array(25);
      this.offset = 0;
      this.isSqueezing = false;
      this._c = new BigUint64Array(5);
      this._b = new BigUint64Array(25);
    }
    _f1600() {
      const st = this.state, c = this._c, b = this._b;
      for (let round = 0; round < 24; round++) {
        for (let x = 0; x < 5; x++) {
          c[x] = st[x] ^ st[x + 5] ^ st[x + 10] ^ st[x + 15] ^ st[x + 20];
        }
        for (let x = 0; x < 5; x++) {
          const d = c[(x + 4) % 5] ^ rotl64(c[(x + 1) % 5], 1n);
          st[x] ^= d; st[x + 5] ^= d; st[x + 10] ^= d; st[x + 15] ^= d; st[x + 20] ^= d;
        }
        for (let y = 0; y < 5; y++) {
          for (let x = 0; x < 5; x++) {
            const idx = x + 5 * y;
            b[y + 5 * ((2 * x + 3 * y) % 5)] = rotl64(st[idx], KECCAK_ROT[idx]);
          }
        }
        for (let y = 0; y < 5; y++) {
          const row = 5 * y;
          const b0 = b[row], b1 = b[row + 1], b2 = b[row + 2], b3 = b[row + 3], b4 = b[row + 4];
          st[row]     = b0 ^ ((~b1 & M64) & b2);
          st[row + 1] = b1 ^ ((~b2 & M64) & b3);
          st[row + 2] = b2 ^ ((~b3 & M64) & b4);
          st[row + 3] = b3 ^ ((~b4 & M64) & b0);
          st[row + 4] = b4 ^ ((~b0 & M64) & b1);
        }
        st[0] ^= KECCAK_RC[round];
      }
    }
    absorb(u8) {
      const n = u8.length, rate = this.rate, st = this.state;
      let i = 0;
      while (i < n) {
        if (this.offset === 0 && (n - i) >= rate) {
          const lanes = rate >> 3;
          for (let l = 0; l < lanes; l++) {
            const base = i + (l << 3);
            const w = BigInt(u8[base])
              | (BigInt(u8[base + 1]) << 8n)
              | (BigInt(u8[base + 2]) << 16n)
              | (BigInt(u8[base + 3]) << 24n)
              | (BigInt(u8[base + 4]) << 32n)
              | (BigInt(u8[base + 5]) << 40n)
              | (BigInt(u8[base + 6]) << 48n)
              | (BigInt(u8[base + 7]) << 56n);
            st[l] ^= w;
          }
          this._f1600();
          i += rate;
        } else {
          const take = Math.min(rate - this.offset, n - i);
          for (let k = 0; k < take; k++) {
            const pos = this.offset + k;
            st[pos >> 3] ^= BigInt(u8[i + k]) << BigInt((pos & 7) << 3);
          }
          this.offset += take;
          i += take;
          if (this.offset === rate) {
            this._f1600();
            this.offset = 0;
          }
        }
      }
    }
    async absorbBlob(blob) {
      const CH = 262144;
      for (let off = 0; off < blob.size; off += CH) {
        const slice = new Uint8Array(await blob.slice(off, Math.min(blob.size, off + CH)).arrayBuffer());
        this.absorb(slice);
      }
    }
    finalize(domainSep = 0x1F) {
      if (this.isSqueezing) return;
      this.state[this.offset >> 3] ^= BigInt(domainSep) << BigInt((this.offset & 7) << 3);
      const last = this.rate - 1;
      this.state[last >> 3] ^= 0x80n << BigInt((last & 7) << 3);
      this._f1600();
      this.offset = 0;
      this.isSqueezing = true;
    }
    squeeze(count) {
      if (!this.isSqueezing) this.finalize(0x1F);
      const out = new Uint8Array(count);
      let prod = 0;
      while (prod < count) {
        if (this.offset === this.rate) {
          this._f1600();
          this.offset = 0;
        }
        const avail = Math.min(this.rate - this.offset, count - prod);
        for (let k = 0; k < avail; k++) {
          const pos = this.offset + k;
          out[prod + k] = Number((this.state[pos >> 3] >> BigInt((pos & 7) << 3)) & 0xFFn);
        }
        this.offset += avail;
        prod += avail;
      }
      return out;
    }
    xorWithKeystream(input) {
      if (!this.isSqueezing) this.finalize(0x1F);
      const out = new Uint8Array(input);
      const n = out.length, rate = this.rate, st = this.state;
      let idx = 0;
      while (idx < n) {
        if (this.offset === rate) {
          this._f1600();
          this.offset = 0;
        }
        const avail = Math.min(rate - this.offset, n - idx);
        for (let k = 0; k < avail; k++) {
          const pos = this.offset + k;
          out[idx + k] ^= Number((st[pos >> 3] >> BigInt((pos & 7) << 3)) & 0xFFn);
        }
        this.offset += avail;
        idx += avail;
      }
      return out;
    }
    static keyedMAC(key, nonce, aad, ciphertext) {
      const s = new KeccakSponge(136);
      s.absorb(new TextEncoder().encode('MVENC-KECCAK-MAC-256'));
      const lens = new Uint8Array(32);
      const dv = new DataView(lens.buffer);
      dv.setBigUint64(0, BigInt(key.length), true);
      dv.setBigUint64(8, BigInt(nonce.length), true);
      dv.setBigUint64(16, BigInt(aad.length), true);
      dv.setBigUint64(24, BigInt(ciphertext.length), true);
      s.absorb(lens);
      s.absorb(key);
      s.absorb(nonce);
      s.absorb(aad);
      s.absorb(ciphertext);
      s.finalize(0x1F);
      return s.squeeze(32);
    }
  }

  const TF1024_C240 = 0x1BD11BDAA9FC1A22n;
  const TF1024_ROT = [
    [24n, 13n,  8n, 47n,  8n, 17n, 22n, 37n],
    [38n, 19n, 10n, 55n, 49n, 18n, 23n, 52n],
    [33n,  4n, 51n, 13n, 34n, 41n, 59n, 17n],
    [ 5n, 20n, 48n, 41n, 47n, 28n, 16n, 25n],
    [41n,  9n, 37n, 31n, 12n, 47n, 44n, 30n],
    [16n, 34n, 56n, 51n,  4n, 53n, 42n, 41n],
    [31n, 44n, 47n, 46n, 19n, 42n, 44n, 25n],
    [ 9n, 48n, 35n, 52n, 23n, 31n, 37n, 20n]
  ];

  class Threefish1024 {
    constructor(key128) {
      this.kw = new BigUint64Array(17);
      let parity = TF1024_C240;
      const dv = new DataView(key128.buffer, key128.byteOffset, key128.byteLength);
      for (let i = 0; i < 16; i++) {
        const w = dv.getBigUint64(i * 8, true);
        this.kw[i] = w;
        parity ^= w;
      }
      this.kw[16] = parity;
    }
    encryptBlock(block16, tweak0, tweak1) {
      const kw = this.kw;
      let v0 = block16[0], v1 = block16[1], v2 = block16[2], v3 = block16[3];
      let v4 = block16[4], v5 = block16[5], v6 = block16[6], v7 = block16[7];
      let v8 = block16[8], v9 = block16[9], v10 = block16[10], v11 = block16[11];
      let v12 = block16[12], v13 = block16[13], v14 = block16[14], v15 = block16[15];
      const tw0 = tweak0 & M64, tw1 = tweak1 & M64, tw2 = tw0 ^ tw1;
      const inject = s => {
        v0 = (v0 + kw[(s + 0) % 17]) & M64; v1 = (v1 + kw[(s + 1) % 17]) & M64;
        v2 = (v2 + kw[(s + 2) % 17]) & M64; v3 = (v3 + kw[(s + 3) % 17]) & M64;
        v4 = (v4 + kw[(s + 4) % 17]) & M64; v5 = (v5 + kw[(s + 5) % 17]) & M64;
        v6 = (v6 + kw[(s + 6) % 17]) & M64; v7 = (v7 + kw[(s + 7) % 17]) & M64;
        v8 = (v8 + kw[(s + 8) % 17]) & M64; v9 = (v9 + kw[(s + 9) % 17]) & M64;
        v10 = (v10 + kw[(s + 10) % 17]) & M64; v11 = (v11 + kw[(s + 11) % 17]) & M64;
        v12 = (v12 + kw[(s + 12) % 17]) & M64;
        const tA = (s % 3 === 0) ? tw0 : ((s % 3 === 1) ? tw1 : tw2);
        const tB = ((s + 1) % 3 === 0) ? tw0 : (((s + 1) % 3 === 1) ? tw1 : tw2);
        v13 = (v13 + kw[(s + 13) % 17] + tA) & M64;
        v14 = (v14 + kw[(s + 14) % 17] + tB) & M64;
        v15 = (v15 + kw[(s + 15) % 17] + BigInt(s)) & M64;
      };
      for (let d = 0; d < 80; d++) {
        if ((d & 3) === 0) inject(d >> 2);
        const r = TF1024_ROT[d & 7];
        v0 = (v0 + v1) & M64; v1 = rotl64(v1, r[0]) ^ v0;
        v2 = (v2 + v3) & M64; v3 = rotl64(v3, r[1]) ^ v2;
        v4 = (v4 + v5) & M64; v5 = rotl64(v5, r[2]) ^ v4;
        v6 = (v6 + v7) & M64; v7 = rotl64(v7, r[3]) ^ v6;
        v8 = (v8 + v9) & M64; v9 = rotl64(v9, r[4]) ^ v8;
        v10 = (v10 + v11) & M64; v11 = rotl64(v11, r[5]) ^ v10;
        v12 = (v12 + v13) & M64; v13 = rotl64(v13, r[6]) ^ v12;
        v14 = (v14 + v15) & M64; v15 = rotl64(v15, r[7]) ^ v14;
        const p0 = v0, p1 = v9, p2 = v2, p3 = v13;
        const p4 = v6, p5 = v11, p6 = v4, p7 = v15;
        const p8 = v10, p9 = v7, p10 = v12, p11 = v3;
        const p12 = v14, p13 = v5, p14 = v8, p15 = v1;
        v0 = p0; v1 = p1; v2 = p2; v3 = p3;
        v4 = p4; v5 = p5; v6 = p6; v7 = p7;
        v8 = p8; v9 = p9; v10 = p10; v11 = p11;
        v12 = p12; v13 = p13; v14 = p14; v15 = p15;
      }
      inject(20);
      return [v0, v1, v2, v3, v4, v5, v6, v7, v8, v9, v10, v11, v12, v13, v14, v15];
    }
    ctrProcess(data, noncePrefix8, chunkCounter) {
      const out = new Uint8Array(data);
      const ndv = new DataView(noncePrefix8.buffer, noncePrefix8.byteOffset, 8);
      const nonceLo = ndv.getBigUint64(0, true);
      const tweak0 = nonceLo;
      const tweak1 = BigInt(chunkCounter >>> 0) | 0x5446313000000000n;
      const counterBlock = new BigUint64Array(16);
      counterBlock[0] = nonceLo;
      counterBlock[1] = BigInt(chunkCounter >>> 0);
      let offset = 0, blockIdx = 0n;
      const total = out.length;
      while (offset < total) {
        counterBlock[2] = blockIdx;
        const ks = this.encryptBlock(counterBlock, tweak0, tweak1);
        const take = Math.min(128, total - offset);
        for (let b = 0; b < take; b++) {
          out[offset + b] ^= Number((ks[b >> 3] >> BigInt((b & 7) << 3)) & 0xFFn);
        }
        offset += take;
        blockIdx = (blockIdx + 1n) & M64;
      }
      return out;
    }
  }

  function lexCmpU8(a, b) {
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] - b[i];
    return a.length - b.length;
  }
  function constTimeEq(a, b) {
    if (a.length !== b.length) return false;
    let d = 0;
    for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
    return d === 0;
  }

  async function canonicalOrderKeyfileBlobs(files) {
    const list = Array.from(files || []).filter(Boolean);
    if (list.length <= 1) return list;
    const metas = await Promise.all(list.map(async (f, idx) => {
      const sz = f.size || 0;
      const head = new Uint8Array(await f.slice(0, Math.min(64, sz)).arrayBuffer());
      const tail = sz > 64 ? new Uint8Array(await f.slice(sz - 64, sz).arrayBuffer()) : head;
      return { f, sz, head, tail, name: f.name || String(idx) };
    }));
    metas.sort((a, b) => {
      if (a.sz !== b.sz) return a.sz - b.sz;
      const hc = lexCmpU8(a.head, b.head);
      if (hc !== 0) return hc;
      const tc = lexCmpU8(a.tail, b.tail);
      if (tc !== 0) return tc;
      return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0);
    });
    return metas.map(m => m.f);
  }

  class RawKeyfileBlobMixer {
    constructor(sources) { this.sources = sources; this.cur = 0; }
    static async create(orderedBlobs, salt) {
      const sdv = new DataView(salt.buffer, salt.byteOffset, 8);
      const seed = sdv.getBigUint64(0, true);
      const sources = [];
      for (let i = 0; i < orderedBlobs.length; i++) {
        const b = orderedBlobs[i];
        if (!b || !b.size) continue;
        const sz = BigInt(b.size);
        const start = Number(((seed + ((BigInt(i) * 0x9E3779B97F4A7C15n) & M64)) & M64) % sz);
        sources.push({ blob: b, size: b.size, pos: start });
      }
      return new RawKeyfileBlobMixer(sources);
    }
    async mix(u8) {
      if (!this.sources.length || !u8.length) return u8;
      const out = new Uint8Array(u8);
      let written = 0;
      while (written < out.length) {
        const src = this.sources[this.cur];
        const avail = Math.min(out.length - written, src.size - src.pos);
        if (avail <= 0) {
          src.pos = 0;
          this.cur = (this.cur + 1) % this.sources.length;
          continue;
        }
        const kBytes = new Uint8Array(await src.blob.slice(src.pos, src.pos + avail).arrayBuffer());
        if (!kBytes.length) {
          src.pos = 0;
          this.cur = (this.cur + 1) % this.sources.length;
          continue;
        }
        for (let i = 0; i < kBytes.length; i++) out[written + i] ^= kBytes[i];
        written += kBytes.length;
        src.pos += kBytes.length;
        if (src.pos >= src.size) {
          src.pos = 0;
          this.cur = (this.cur + 1) % this.sources.length;
        }
      }
      return out;
    }
  }

  async function buildMvencSha512Ikm(normPass, keyfiles) {
    const enc = new TextEncoder();
    const prefix = enc.encode('MVENC-PQ-V2-IKM');
    const passBytes = enc.encode(normPass);
    const digests = [];
    for (const kf of keyfiles) {
      const buf = await kf.arrayBuffer();
      digests.push(new Uint8Array(await crypto.subtle.digest('SHA-512', buf)));
    }
    digests.sort(lexCmpU8);
    const total = prefix.length + 4 + passBytes.length + 4 + digests.length * 64;
    const ikm = new Uint8Array(total);
    const dv = new DataView(ikm.buffer);
    let p = 0;
    ikm.set(prefix, p); p += prefix.length;
    dv.setUint32(p, passBytes.length, true); p += 4;
    ikm.set(passBytes, p); p += passBytes.length;
    dv.setUint32(p, digests.length, true); p += 4;
    for (const d of digests) { ikm.set(d, p); p += 64; }
    return ikm;
  }

  async function deriveShoreArchivePassword(passphrase = '', keyfiles = []) {
    const normPass = String(passphrase || '').normalize('NFC');
    const kfs = Array.from(keyfiles || []).filter(Boolean);
    if (!normPass && !kfs.length) throw new Error('请至少输入口令或添加一个密钥文件');
    const ikm = await buildMvencSha512Ikm(normPass, kfs);
    const baseKey = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({
      name: 'HKDF',
      hash: 'SHA-512',
      salt: new TextEncoder().encode('ShorePrism.PQ.ArchiveKey.v2'),
      info: new TextEncoder().encode('zip-7z-utf8-nfc-sha512-keyfile')
    }, baseKey, 256);
    return u8ToB64(new Uint8Array(bits)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  async function deriveMvencSeed64(suiteId, normPass, orderedKeyfiles, salt, rounds) {
    if (suiteId === 0 || suiteId === 3) {
      const ikm = await buildMvencSha512Ikm(normPass, orderedKeyfiles);
      const baseKey = await crypto.subtle.importKey('raw', ikm, 'PBKDF2', false, ['deriveBits']);
      const bits = await crypto.subtle.deriveBits({
        name: 'PBKDF2',
        hash: 'SHA-512',
        salt,
        iterations: rounds >>> 0
      }, baseKey, 512);
      return new Uint8Array(bits);
    }
    const enc = new TextEncoder();
    const sponge = new KeccakSponge(136);
    sponge.absorb(enc.encode('MVENC-PQ-KECCAK1600-DIRECT-V2'));
    sponge.absorb(salt);
    const passBytes = enc.encode(normPass);
    const u32 = new Uint8Array(4);
    new DataView(u32.buffer).setUint32(0, passBytes.length, true);
    sponge.absorb(u32);
    sponge.absorb(passBytes);
    new DataView(u32.buffer).setUint32(0, orderedKeyfiles.length, true);
    sponge.absorb(u32);
    const u64 = new Uint8Array(8);
    for (const kf of orderedKeyfiles) {
      new DataView(u64.buffer).setBigUint64(0, BigInt(kf.size || 0), true);
      sponge.absorb(u64);
      await sponge.absorbBlob(kf);
    }
    sponge.finalize(0x1F);
    let state64 = sponge.squeeze(64);
    const stretchIters = Math.max(1000, Math.floor((rounds >>> 0) / 25));
    for (let i = 0; i < stretchIters; i++) {
      const iter = new KeccakSponge(136);
      iter.absorb(state64);
      iter.absorb(salt);
      new DataView(u32.buffer).setUint32(0, i >>> 0, true);
      iter.absorb(u32);
      iter.finalize(0x1F);
      state64 = iter.squeeze(64);
    }
    return state64;
  }

  async function deriveMvencSchedule(suiteId, sharedSecret, pqSeed64, salt, usage) {
    const combined = new Uint8Array(sharedSecret.length + pqSeed64.length);
    combined.set(sharedSecret, 0);
    combined.set(pqSeed64, sharedSecret.length);
    if (suiteId === 0 || suiteId === 3) {
      const baseKey = await crypto.subtle.importKey('raw', combined, 'HKDF', false, ['deriveKey']);
      const aesKey = await crypto.subtle.deriveKey({
        name: 'HKDF',
        hash: 'SHA-512',
        salt,
        info: new TextEncoder().encode('ShorePrism.PQ.MVENC2.AES256GCM')
      }, baseKey, { name: 'AES-GCM', length: 256 }, false, [usage]);
      return { aesKey };
    }
    if (suiteId === 1) {
      const s = new KeccakSponge(136);
      s.absorb(new TextEncoder().encode('ShorePrism.PQ.MVENC2.KECCAK1600.DUPLEX'));
      s.absorb(salt);
      s.absorb(combined);
      s.finalize(0x1F);
      return { spongeEncKey: s.squeeze(64), spongeMacKey: s.squeeze(64) };
    }
    const s = new KeccakSponge(136);
    s.absorb(new TextEncoder().encode('ShorePrism.PQ.MVENC2.THREEFISH1024'));
    s.absorb(salt);
    s.absorb(combined);
    s.finalize(0x1F);
    return { threefish: new Threefish1024(s.squeeze(128)), spongeMacKey: s.squeeze(64) };
  }

  function makeMvencNonce(noncePrefix, counter) {
    const n = new Uint8Array(12);
    n.set(noncePrefix.subarray(0, 8), 0);
    new DataView(n.buffer).setUint32(8, counter >>> 0, true);
    return n;
  }
  function makeMvencChunkAad(counter, isFinal) {
    const aad = new Uint8Array(5);
    new DataView(aad.buffer).setUint32(0, counter >>> 0, true);
    aad[4] = isFinal ? 1 : 0;
    return aad;
  }

  async function sealMvencBlock(plain, suiteId, schedule, noncePrefix, counter, aad) {
    const nonce = makeMvencNonce(noncePrefix, counter);
    if (suiteId === 0 || suiteId === 3) {
      return new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: aad }, schedule.aesKey, plain));
    }
    let ct;
    if (suiteId === 1) {
      const st = new KeccakSponge(136);
      st.absorb(new TextEncoder().encode('MVENC-KECCAK-STREAM-V2'));
      st.absorb(schedule.spongeEncKey);
      st.absorb(nonce);
      st.finalize(0x1F);
      ct = st.xorWithKeystream(plain);
    } else {
      ct = schedule.threefish.ctrProcess(plain, noncePrefix, counter);
    }
    const tag = KeccakSponge.keyedMAC(schedule.spongeMacKey, nonce, aad, ct);
    const out = new Uint8Array(ct.length + tag.length);
    out.set(ct, 0); out.set(tag, ct.length);
    return out;
  }

  async function openMvencBlock(sealed, suiteId, schedule, noncePrefix, counter, aad) {
    const tagLen = MVENC_SUITES[suiteId].tagSize;
    if (sealed.length < tagLen) throw new Error('密文块长度不足');
    const nonce = makeMvencNonce(noncePrefix, counter);
    if (suiteId === 0 || suiteId === 3) {
      return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce, additionalData: aad }, schedule.aesKey, sealed));
    }
    const ct = sealed.subarray(0, sealed.length - tagLen);
    const tag = sealed.subarray(sealed.length - tagLen);
    const expTag = KeccakSponge.keyedMAC(schedule.spongeMacKey, nonce, aad, ct);
    if (!constTimeEq(expTag, tag)) throw new Error('MAC 认证失败');
    if (suiteId === 1) {
      const st = new KeccakSponge(136);
      st.absorb(new TextEncoder().encode('MVENC-KECCAK-STREAM-V2'));
      st.absorb(schedule.spongeEncKey);
      st.absorb(nonce);
      st.finalize(0x1F);
      return st.xorWithKeystream(ct);
    }
    return schedule.threefish.ctrProcess(ct, noncePrefix, counter);
  }

  function inspectMvencHeader(u8) {
    if (!u8 || u8.length < MVENC_HEADER_SIZE) return null;
    for (let i = 0; i < 8; i++) if (u8[i] !== MVENC_MAGIC[i]) return null;
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const version = dv.getUint16(8, true);
    const flags = dv.getUint16(10, true);
    const suiteId = (flags & 0x00F0) >> 4;
    const suite = MVENC_SUITES[suiteId] || { id: suiteId, tagSize: 16, badge: `Suite #${suiteId}`, label: `Unknown Suite #${suiteId}` };
    return {
      version,
      flags,
      hasPassphrase: (flags & 0x0001) !== 0,
      hasKeyfiles: (flags & 0x0002) !== 0,
      isBundleArchive: (flags & 0x0004) !== 0,
      isMLKEM1024: (flags & 0x0008) !== 0,
      suiteId,
      suiteBadge: suite.badge,
      suiteLabel: suite.label,
      tagSize: suite.tagSize,
      keyfileCount: dv.getUint32(12, true),
      chunkSize: dv.getUint32(16, true),
      pbkdf2Rounds: dv.getUint32(20, true),
      salt: u8.slice(24, 56),
      noncePrefix: u8.slice(56, 64),
      kemCtLen: dv.getUint32(64, true),
      sealedMetaLen: dv.getUint32(68, true)
    };
  }

  async function mvencEncrypt(files, { passphrase = '', keyfiles = [], suiteId = 0, rounds = MVENC_DEFAULT_ROUNDS, Prog = null, writableStream = null } = {}) {
    const inList = Array.from(files || []).filter(Boolean);
    if (!inList.length) throw new Error('请先选择需要加密的文件');
    const normPass = String(passphrase || '').normalize('NFC');
    const orderedKfs = await canonicalOrderKeyfileBlobs(keyfiles);
    if (!normPass && !orderedKfs.length) throw new Error('请至少输入口令或添加一个任意文件作为密钥文件');
    const suite = MVENC_SUITES[suiteId] || MVENC_SUITES[0];
    if (suite.id === 3 && !orderedKfs.length) throw new Error('「密钥文件字节异或」套件至少需要添加 1 个密钥文件');

    let payloadBlob, originalName, isBundleArchive = false;
    if (inList.length === 1) {
      payloadBlob = inList[0];
      originalName = inList[0].name || 'encrypted_file';
    } else {
      if (Prog) Prog.show('正在打包多个文件为内部归档...', 8);
      const packed = await createArchiveBlob(inList, { format: 'zip-deflate', level: 5, filterJunk: true, name: 'EncryptedBundle' });
      payloadBlob = packed.blob;
      originalName = 'EncryptedBundle';
      isBundleArchive = true;
    }

    const mods = await loadNoblePqc(Prog);
    if (Prog) Prog.update(`正在执行 ${suite.badge} 密钥派生与 ML-KEM-1024 封装...`, 20);
    const salt = crypto.getRandomValues(new Uint8Array(32));
    const noncePrefix = crypto.getRandomValues(new Uint8Array(8));
    const pqSeed64 = await deriveMvencSeed64(suite.id, normPass, orderedKfs, salt, rounds);
    const kem = mods.mlkem.ml_kem1024;
    const { publicKey } = kem.keygen(pqSeed64);
    const { cipherText: kemCt, sharedSecret } = kem.encapsulate(publicKey);
    const schedule = await deriveMvencSchedule(suite.id, sharedSecret, pqSeed64, salt, 'encrypt');
    sharedSecret.fill(0);

    const metaPlain = new TextEncoder().encode(JSON.stringify({
      originalName,
      originalSize: payloadBlob.size,
      isBundleArchive,
      createdAt: Date.now() / 1000
    }));
    let flags = 0x0008 | ((suite.id << 4) & 0x00F0);
    if (normPass) flags |= 0x0001;
    if (orderedKfs.length) flags |= 0x0002;
    if (isBundleArchive) flags |= 0x0004;

    const sealedMetaLen = metaPlain.length + suite.tagSize;
    const fixedHeader = new Uint8Array(MVENC_HEADER_SIZE);
    const hdv = new DataView(fixedHeader.buffer);
    fixedHeader.set(MVENC_MAGIC, 0);
    hdv.setUint16(8, 2, true);
    hdv.setUint16(10, flags, true);
    hdv.setUint32(12, orderedKfs.length, true);
    hdv.setUint32(16, MVENC_CHUNK_SIZE, true);
    hdv.setUint32(20, rounds >>> 0, true);
    fixedHeader.set(salt, 24);
    fixedHeader.set(noncePrefix, 56);
    hdv.setUint32(64, kemCt.length, true);
    hdv.setUint32(68, sealedMetaLen >>> 0, true);

    const authHeader = new Uint8Array(MVENC_HEADER_SIZE + kemCt.length);
    authHeader.set(fixedHeader, 0);
    authHeader.set(kemCt, MVENC_HEADER_SIZE);
    const metaBlock = await sealMvencBlock(metaPlain, suite.id, schedule, noncePrefix, 0, authHeader);

    const mixer = (suite.id === 3 && orderedKfs.length) ? await RawKeyfileBlobMixer.create(orderedKfs, salt) : null;
    const outParts = writableStream ? null : [authHeader, metaBlock];
    if (writableStream) {
      await writableStream.write(authHeader);
      await writableStream.write(metaBlock);
    }

    const totalBytes = payloadBlob.size;
    let processed = 0, counter = 1, wroteFinal = false;
    while (!wroteFinal) {
      const end = Math.min(totalBytes, processed + MVENC_CHUNK_SIZE);
      let chunk = new Uint8Array(await payloadBlob.slice(processed, end).arrayBuffer());
      processed += chunk.length;
      const isFinal = (processed >= totalBytes) || chunk.length === 0;
      if (isFinal) wroteFinal = true;
      if (mixer && chunk.length) chunk = await mixer.mix(chunk);
      const block = await sealMvencBlock(chunk, suite.id, schedule, noncePrefix, counter, makeMvencChunkAad(counter, isFinal));
      const lenBuf = new Uint8Array(4);
      new DataView(lenBuf.buffer).setUint32(0, block.length >>> 0, true);
      if (writableStream) {
        await writableStream.write(lenBuf);
        await writableStream.write(block);
      } else {
        outParts.push(lenBuf, block);
      }
      counter++;
      if (Prog && totalBytes > 0) {
        Prog.update(`正在流式加密分块 (${Math.min(99, Math.round((processed / totalBytes) * 100))}%)...`, 25 + Math.round((processed / totalBytes) * 73));
      }
    }
    if (writableStream) await writableStream.close();
    if (Prog) Prog.hide();
    const outName = (isBundleArchive ? 'EncryptedBundle' : originalName) + '.mvenc';
    return {
      blob: writableStream ? null : new Blob(outParts, { type: 'application/octet-stream' }),
      directSaved: !!writableStream,
      filename: outName,
      suiteBadge: suite.badge,
      suiteLabel: suite.label,
      isBundleArchive
    };
  }

  async function mvencDecrypt(fileOrU8, { passphrase = '', keyfiles = [], Prog = null } = {}) {
    const isBlob = typeof Blob !== 'undefined' && fileOrU8 instanceof Blob;
    const totalSize = isBlob ? fileOrU8.size : fileOrU8.length;
    const readSlice = async (s, e) => isBlob ? new Uint8Array(await fileOrU8.slice(s, e).arrayBuffer()) : fileOrU8.subarray(s, e);
    if (totalSize < MVENC_HEADER_SIZE + MVENC_KEM_CT_SIZE) throw new Error('文件体积过小，不是有效的 .mvenc 容器');
    const fixedHeader = await readSlice(0, MVENC_HEADER_SIZE);
    const info = inspectMvencHeader(fixedHeader);
    if (!info) throw new Error('文件不是有效的 ShorePrism (.mvenc) 抗量子加密容器');
    if (info.version !== 2) throw new Error(`不支持的 .mvenc 版本：v${info.version}`);
    if (!MVENC_SUITES[info.suiteId]) throw new Error(`未知加密套件编号：#${info.suiteId}`);

    const normPass = String(passphrase || '').normalize('NFC');
    const orderedKfs = await canonicalOrderKeyfileBlobs(keyfiles);
    if (!normPass && !orderedKfs.length) throw new Error('请输入解锁口令或添加对应的密钥文件');
    if (info.hasKeyfiles && orderedKfs.length !== info.keyfileCount) {
      throw new Error(`该容器需要 ${info.keyfileCount} 个密钥文件，当前已提供 ${orderedKfs.length} 个`);
    }

    const mods = await loadNoblePqc(Prog);
    if (Prog) Prog.update(`正在验证 ${info.suiteBadge} 密钥与解封装...`, 20);
    const pqSeed64 = await deriveMvencSeed64(info.suiteId, normPass, orderedKfs, info.salt, info.pbkdf2Rounds);
    const kem = mods.mlkem.ml_kem1024;
    const { secretKey } = kem.keygen(pqSeed64);
    const authEnd = MVENC_HEADER_SIZE + info.kemCtLen;
    const authHeader = await readSlice(0, authEnd);
    const kemCt = authHeader.subarray(MVENC_HEADER_SIZE, authEnd);
    const sharedSecret = kem.decapsulate(kemCt, secretKey);
    const schedule = await deriveMvencSchedule(info.suiteId, sharedSecret, pqSeed64, info.salt, 'decrypt');
    sharedSecret.fill(0);

    const metaEnd = authEnd + info.sealedMetaLen;
    if (metaEnd > totalSize) throw new Error('.mvenc 元数据块截断');
    const sealedMeta = await readSlice(authEnd, metaEnd);
    let meta;
    try {
      const metaPlain = await openMvencBlock(sealedMeta, info.suiteId, schedule, info.noncePrefix, 0, authHeader);
      meta = JSON.parse(new TextDecoder().decode(metaPlain));
    } catch {
      throw new Error('解密失败：口令错误、密钥文件不匹配，或容器头部已被篡改');
    }

    const mixer = (info.suiteId === 3 && orderedKfs.length) ? await RawKeyfileBlobMixer.create(orderedKfs, info.salt) : null;
    const chunks = [];
    let pos = metaEnd, counter = 1, reachedFinal = false, outBytes = 0;
    while (!reachedFinal) {
      if (pos + 4 > totalSize) throw new Error('密文分块不完整（可能被截断）');
      const lenArr = await readSlice(pos, pos + 4); pos += 4;
      const blkLen = new DataView(lenArr.buffer, lenArr.byteOffset, 4).getUint32(0, true);
      if (blkLen < info.tagSize || blkLen > 64 * 1024 * 1024 || pos + blkLen > totalSize) {
        throw new Error('密文分块长度异常或文件损坏');
      }
      const block = await readSlice(pos, pos + blkLen); pos += blkLen;
      let plain = null;
      try {
        plain = await openMvencBlock(block, info.suiteId, schedule, info.noncePrefix, counter, makeMvencChunkAad(counter, false));
      } catch {
        try {
          plain = await openMvencBlock(block, info.suiteId, schedule, info.noncePrefix, counter, makeMvencChunkAad(counter, true));
          reachedFinal = true;
        } catch {
          throw new Error(`第 ${counter} 分块认证失败：密文已被篡改`);
        }
      }
      if (mixer && plain.length) plain = await mixer.mix(plain);
      if (plain.length) { chunks.push(plain); outBytes += plain.length; }
      counter++;
      if (Prog && meta.originalSize > 0) {
        Prog.update(`正在流式解密 (${Math.min(99, Math.round((outBytes / meta.originalSize) * 100))}%)...`, 28 + Math.round((outBytes / meta.originalSize) * 70));
      }
    }
    if (Prog) Prog.hide();
    const origName = meta.isBundleArchive
      ? ((meta.originalName || 'EncryptedBundle').replace(/\.zip$/i, '') + '.zip')
      : (meta.originalName || 'decrypted_file');
    const blob = new Blob(chunks, { type: meta.isBundleArchive ? 'application/zip' : 'application/octet-stream' });
    return {
      blob,
      name: origName,
      originalName: meta.originalName,
      originalSize: outBytes,
      isBundleArchive: !!meta.isBundleArchive,
      suiteBadge: info.suiteBadge,
      suiteLabel: info.suiteLabel
    };
  }

  window.ProEngines = {
    version: '8.0',
    clampCanvasDims,
    fastYield,
    cancelAllWorkerJobs,
    parseCsvStreaming,
    computeMyersDiff,
    mountPdfCanvasViewer,
    renderPdfPagesToImages,
    decodeHeicBlob,
    transcodeMedia,
    inspectMedia,
    parseExcelWithSheetJS,
    exportRowsToXlsx,
    renderDocxHighFidelity,
    runOcr,
    ocrPdfPages,
    removeBackground,
    extractArchive,
    extractPdfStructuredText,
    buildEditablePdfLayout,
    buildDocxFromEditableLayout,
    renderSinglePdfPageToCanvas,
    convertPdfToDocx,
    convertPdfToXlsx,
    convertPdfToCsv,
    convertPdfToStructuredText,
    verifyPdfConversionWithOcr,
    ocrPdfToXlsx,
    splitPdfPro,
    mergePdfsPro,
    rotatePdfPro,
    deletePdfPagesPro,
    watermarkPdfPro,
    generateQrDataUrl,
    scanQrFromCanvas,
    compressPdfPro,
    renderPdfThumbnails,
    rebuildPdfFromPlan,
    renderMermaidSvg,
    renderDocHighFidelity,
    renderPptxHighFidelity,
    decodeTiffToPngBlob,
    encryptPdfPro,
    decryptPdfPro,
    readParquetFile,
    generatePqKeypair,
    pqEncryptFile,
    pqDecryptBytes,
    pqDecryptFile,
    inspectPqHeader,
    createArchiveBlob,
    openArchiveLazy,
    isSystemJunkArchivePath,
    hashFileStreaming,
    searchLargeFile,
    protectPqKeyPem,
    unlockPqKeyPem,
    generatePqSignKeypair,
    pqSignFile,
    pqVerifyFile,
    batchConvertImages,
    openSqliteDatabase,
    inspectMvencHeader,
    mvencEncrypt,
    mvencDecrypt,
    deriveShoreArchivePassword,
    KeccakSponge,
    Threefish1024
  };
})();
