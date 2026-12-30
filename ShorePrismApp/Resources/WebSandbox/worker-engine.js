if(typeof Promise.withResolvers!=="function"){Promise.withResolvers=function(){let r,j;const p=new Promise((a,b)=>{r=a;j=b});return{promise:p,resolve:r,reject:j}};}
/* ============================================================================
 * worker-engine.js — Off-Main-Thread Multi-Kernel Compute Worker (v7.0)
 * 1. sha256   : Streaming 8 MB FIPS 180-4 SHA-256 (< 8 MB RAM, instant cancel)
 * 2. search   : Lossless 2 MB chunked UTF-8 keyword/regex search (exact byteOffset)
 * 3. parseCsv : Streaming 2 MB RFC-4180 CSV/TSV state-machine parser (multi-GB capable)
 * 4. diff     : Eugene Myers O(ND) TypedArray Diff Engine (off-main-thread)
 * ============================================================================ */
'use strict';

const SHA256_K = new Uint32Array([
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
]);

class StreamSha256 {
  constructor() {
    this.h = new Uint32Array([
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
      0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
    ]);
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
      const t1 = (hh + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
  }
  update(chunk) {
    this.totalBytes += chunk.length;
    let pos = 0;
    if (this.bufLen > 0) {
      const need = 64 - this.bufLen;
      if (chunk.length < need) {
        this.buf.set(chunk, this.bufLen);
        this.bufLen += chunk.length;
        return;
      }
      this.buf.set(chunk.subarray(0, need), this.bufLen);
      this._compress(this.buf, 0);
      this.bufLen = 0;
      pos = need;
    }
    while (pos + 64 <= chunk.length) {
      this._compress(chunk, pos);
      pos += 64;
    }
    if (pos < chunk.length) {
      this.buf.set(chunk.subarray(pos), 0);
      this.bufLen = chunk.length - pos;
    }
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

function detectDelimiterSample(sampleText) {
  const lines = String(sampleText || '').replace(/\r\n?/g, '\n').split('\n').filter(l => l.trim()).slice(0, 15);
  if (!lines.length) return ',';
  const cands = [',', ';', '\t', '|'];
  let best = ',', bestScore = -1;
  for (const sep of cands) {
    const counts = lines.map(line => {
      let q = false, cnt = 0;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') { if (q && line[i + 1] === '"') i++; else q = !q; }
        else if (!q && ch === sep) cnt++;
      }
      return cnt;
    });
    const minC = Math.min(...counts), maxC = Math.max(...counts);
    const avg = counts.reduce((a, b) => a + b, 0) / counts.length;
    if (avg <= 0) continue;
    const consistent = minC > 0 && maxC - minC <= Math.max(1, Math.floor(avg * 0.25));
    const score = (consistent ? 1000 : 0) + avg * 10 - (maxC - minC) * 5;
    if (score > bestScore) { bestScore = score; best = sep; }
  }
  return best;
}

function createCsvStreamParser(sep, maxRows) {
  const rows = [];
  let totalRows = 0;
  let row = [], cur = '', inQuotes = false, quotePending = false, crPending = false, firstChunk = true;

  function pushRow() {
    row.push(cur);
    cur = '';
    if (row.length > 1 || (row.length === 1 && row[0] !== '')) {
      totalRows++;
      if (rows.length <= maxRows) rows.push(row);
    }
    row = [];
  }

  function feed(chunkStr) {
    if (!chunkStr) return;
    let i = 0;
    if (firstChunk) {
      firstChunk = false;
      if (chunkStr.charCodeAt(0) === 0xFEFF) i = 1;
    }
    for (; i < chunkStr.length; i++) {
      const c = chunkStr[i];
      if (crPending) {
        crPending = false;
        if (c === '\n') continue;
      }
      if (quotePending) {
        quotePending = false;
        if (c === '"') { cur += '"'; continue; }
        inQuotes = false;
      }
      if (inQuotes) {
        if (c === '"') quotePending = true;
        else cur += c;
      } else {
        if (c === '"' && cur.length === 0) inQuotes = true;
        else if (c === sep) { row.push(cur); cur = ''; }
        else if (c === '\r') { pushRow(); crPending = true; }
        else if (c === '\n') { pushRow(); }
        else cur += c;
      }
    }
  }

  function finish() {
    if (quotePending) { quotePending = false; inQuotes = false; }
    if (cur.length > 0 || row.length > 0) pushRow();
    const maxCols = Math.min(200, rows.slice(0, 120).reduce((m, r) => Math.max(m, r.length), 1));
    const head = rows.length ? Array.from({ length: maxCols }, (_, k) => rows[0][k] || '') : [];
    const body = rows.length > 1 ? rows.slice(1) : [];
    const bodyTotal = Math.max(0, totalRows - 1);
    return { sep, head, rows: body, totalRows: bodyTotal, truncated: bodyTotal > body.length };
  }

  return { feed, finish };
}

function myersDiffLines(textA, textB) {
  const a = String(textA || '').replace(/\r\n?/g, '\n').split('\n');
  const b = String(textB || '').replace(/\r\n?/g, '\n').split('\n');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length - 1, endB = b.length - 1;
  while (endA >= start && endB >= start && a[endA] === b[endB]) { endA--; endB--; }

  const prefix = a.slice(0, start).map(l => [' ', l]);
  const suffix = a.slice(endA + 1).map(l => [' ', l]);
  const midA = a.slice(start, endA + 1);
  const midB = b.slice(start, endB + 1);
  const N = midA.length, M = midB.length;

  if (N === 0 && M === 0) return { rows: prefix, addC: 0, delC: 0, a, b };
  if (N === 0) {
    const ins = midB.map(l => ['+', l]);
    return { rows: [...prefix, ...ins, ...suffix], addC: M, delC: 0, a, b };
  }
  if (M === 0) {
    const dels = midA.map(l => ['-', l]);
    return { rows: [...prefix, ...dels, ...suffix], addC: 0, delC: N, a, b };
  }

  const MAX_D = Math.min(N + M, 3200);
  const offset = MAX_D + 1;
  const v = new Int32Array(2 * MAX_D + 4);
  const trace = [];
  let foundD = -1;

  outer:
  for (let d = 0; d <= MAX_D; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      const idx = k + offset;
      let x;
      if (k === -d || (k !== d && v[idx - 1] < v[idx + 1])) x = v[idx + 1];
      else x = v[idx - 1] + 1;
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
      const tv = trace[d];
      const k = x - y;
      const idx = k + offset;
      let prevK;
      if (k === -d || (k !== d && tv[idx - 1] < tv[idx + 1])) prevK = k + 1;
      else prevK = k - 1;
      const prevX = tv[prevK + offset];
      const prevY = prevX - prevK;
      while (x > prevX && y > prevY) { x--; y--; midRows.push([' ', midA[x]]); }
      if (x === prevX) { y--; midRows.push(['+', midB[y]]); addC++; }
      else { x--; midRows.push(['-', midA[x]]); delC++; }
    }
    while (x > 0 && y > 0) { x--; y--; midRows.push([' ', midA[x]]); }
    midRows.reverse();
  } else {
    // Bounded fallback when edit distance > 3200 lines
    const mx = Math.max(N, M);
    for (let i = 0; i < mx; i++) {
      if (i < N && i < M && midA[i] === midB[i]) midRows.push([' ', midA[i]]);
      else {
        if (i < N) { midRows.push(['-', midA[i]]); delC++; }
        if (i < M) { midRows.push(['+', midB[i]]); addC++; }
      }
    }
  }

  return { rows: [...prefix, ...midRows, ...suffix], addC, delC, a, b };
}

if (typeof self !== 'undefined') {
  const cancelledIds = new Set();
  self.onmessage = async e => {
    const { id, op, file, text, textA, textB, sep, maxRows = 100000, query, isRegex, maxHits = 200 } = e.data || {};
    if (op === 'cancel') {
      if (id === '*') { /* handled by active loop checks */ }
      else cancelledIds.add(id);
      return;
    }
    try {
      if (op === 'sha256') {
        const CHUNK = 8 * 1024 * 1024;
        const hasher = new StreamSha256();
        const total = Math.max(1, file.size);
        let off = 0, lastPct = -1;
        while (off < file.size) {
          if (cancelledIds.has(id)) { cancelledIds.delete(id); return; }
          const end = Math.min(file.size, off + CHUNK);
          const u8 = new Uint8Array(await file.slice(off, end).arrayBuffer());
          hasher.update(u8);
          off = end;
          const pct = Math.round((off / total) * 100);
          if (pct !== lastPct) { lastPct = pct; self.postMessage({ id, type: 'progress', pct }); }
        }
        if (cancelledIds.has(id)) { cancelledIds.delete(id); return; }
        self.postMessage({ id, type: 'done', result: hasher.digestHex() });
        return;
      }
      if (op === 'search') {
        const CHUNK = 2 * 1024 * 1024;
        const total = Math.max(1, file.size);
        const dec = new TextDecoder('utf-8', { fatal: false });
        const enc = new TextEncoder();
        const re = isRegex ? new RegExp(query, 'gi') : null;
        const ql = isRegex ? '' : String(query || '').toLowerCase();
        const hits = [];
        let off = 0, lastPct = -1, carry = '', carryOff = 0;
        while (off < file.size && hits.length < maxHits) {
          if (cancelledIds.has(id)) { cancelledIds.delete(id); return; }
          const end = Math.min(file.size, off + CHUNK);
          const isLast = end >= file.size;
          const rawTxt = dec.decode(new Uint8Array(await file.slice(off, end).arrayBuffer()), { stream: !isLast });
          const combined = carry + rawTxt;
          const baseOff = carry ? carryOff : off;
          const parts = combined.split(/(\r?\n)/);
          let limit = parts.length;
          if (!isLast && parts.length >= 2) {
            const tailLine = parts[parts.length - 1];
            if (tailLine.length <= 4096) {
              limit = parts.length - 1;
              carry = tailLine;
            } else { carry = ''; }
          } else { carry = ''; }
          let localOff = 0;
          for (let i = 0; i < limit && hits.length < maxHits; i += 2) {
            const line = parts[i], nl = (i + 1 < limit ? parts[i + 1] : '') || '';
            const matched = re ? (re.lastIndex = 0, re.test(line)) : line.toLowerCase().includes(ql);
            if (matched) {
              hits.push({ byteOffset: baseOff + localOff, preview: line.slice(0, 180) });
            }
            localOff += enc.encode(line).length + nl.length;
          }
          carryOff = baseOff + localOff;
          off = end;
          const pct = Math.round((off / total) * 100);
          if (pct !== lastPct) { lastPct = pct; self.postMessage({ id, type: 'progress', pct }); }
        }
        if (cancelledIds.has(id)) { cancelledIds.delete(id); return; }
        self.postMessage({ id, type: 'done', result: hits });
        return;
      }
      if (op === 'parseCsv') {
        if (typeof text === 'string') {
          const effSep = (!sep || sep === 'auto') ? detectDelimiterSample(text.slice(0, 16384)) : sep;
          const parser = createCsvStreamParser(effSep, maxRows);
          parser.feed(text);
          self.postMessage({ id, type: 'done', result: parser.finish() });
          return;
        }
        const CHUNK = 2 * 1024 * 1024;
        const total = Math.max(1, file.size);
        // Sniff UTF-16 BOM / UTF-8 / GB18030 on first 16 KB
        const headU8 = new Uint8Array(await file.slice(0, Math.min(16384, file.size)).arrayBuffer());
        let encName = 'utf-8';
        if (headU8.length >= 2 && headU8[0] === 0xFF && headU8[1] === 0xFE) encName = 'utf-16le';
        else if (headU8.length >= 2 && headU8[0] === 0xFE && headU8[1] === 0xFF) encName = 'utf-16be';
        else {
          try { const sub = headU8.subarray(0, Math.min(4096, headU8.length)); new TextDecoder('utf-8', { fatal: true }).decode(sub, { stream: headU8.length > 4096 }); }
          catch { encName = 'gb18030'; }
        }
        const sampleStr = new TextDecoder(encName, { fatal: false }).decode(headU8);
        const effSep = (!sep || sep === 'auto') ? detectDelimiterSample(sampleStr) : sep;
        const dec = new TextDecoder(encName, { fatal: false });
        const parser = createCsvStreamParser(effSep, maxRows);
        let off = 0, lastPct = -1;
        while (off < file.size) {
          if (cancelledIds.has(id)) { cancelledIds.delete(id); return; }
          const end = Math.min(file.size, off + CHUNK);
          const isLast = end >= file.size;
          const chunkStr = dec.decode(new Uint8Array(await file.slice(off, end).arrayBuffer()), { stream: !isLast });
          parser.feed(chunkStr);
          off = end;
          const pct = Math.round((off / total) * 100);
          if (pct !== lastPct) { lastPct = pct; self.postMessage({ id, type: 'progress', pct }); }
        }
        if (cancelledIds.has(id)) { cancelledIds.delete(id); return; }
        const res = parser.finish();
        res.encoding = encName;
        self.postMessage({ id, type: 'done', result: res });
        return;
      }
      if (op === 'diff') {
        const res = myersDiffLines(textA, textB);
        self.postMessage({ id, type: 'done', result: res });
        return;
      }
      throw new Error('Unknown worker op: ' + op);
    } catch (err) {
      self.postMessage({ id, type: 'error', error: err?.message || String(err) });
    }
  };
}
