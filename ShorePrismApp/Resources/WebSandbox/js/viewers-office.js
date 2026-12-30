/* ==========================================================================
   Preview · js/viewers-office.js
   Pure-JS Archives (ZIP64/TAR/7z/RAR), Modern & Legacy Office, OFD, iWork & E-Books
   ========================================================================== */
(() => {
'use strict';
const VP = window.VP = window.VP || {};
const {
  $, Prog, S, askModalInput, buildDocx, copyTxt, crc32, decodeText, dlBlob, dlText, enableSpeak,
  esc, exportViewAsPng, extOf, fmtSize, injectMailCsp, mkUrl, mountTocSidebar, printHtml, renderCode,
  renderPdf, renderPhotoBoard, renderTableData, renderXml, safeHref, setAction, setCenterToggle,
  stemOf, stopSpeak, syncBackBtn, toCsvStr, toOwnBuf, toast, toggleFullscreenCompat, trUi, wrapExportHtml
} = VP;
const openFile = (...a) => VP.openFile?.(...a);
const renderHex = (...a) => VP.renderHex?.(...a);
const renderUnknownBinary = (...a) => VP.renderUnknownBinary?.(...a);

function isEncryptedOle2Office(u8){
  try{
    const streams=parseOle2Streams(u8);
    for(const k of streams.keys()){
      if(/^(EncryptedPackage|EncryptionInfo|StrongEncryptionDataSpace)$/i.test(k))return true;
    }
  }catch{}
  return false;
}

function renderEncryptedOfficeNotice(name,ext,u8){
  const kind=/^(xlsx|xlsm|xlsb|xls)$/i.test(ext)?'Excel 表格':/^(pptx|ppsx|ppt|pps)$/i.test(ext)?'PowerPoint 演示文稿':'Word 文档';
  setAction('底层检视',[{name:'查看十六进制结构',fn:()=>renderHex(S.file,u8)}]);
  $('view').innerHTML=`<div class="card" style="max-width:500px;margin:42px auto;padding:24px 26px"><h3 style="margin:0 0 8px;font-size:17px">🔒 受密码保护的 ${kind}</h3><p style="font-size:13.5px;color:var(--fg2);line-height:1.68;margin:0 0 14px">检测到 <b>${esc(name)}</b> 采用了 Microsoft Office 标准复合文档加密容器（<code>OLE2 EncryptedPackage</code>）。在未输入密码解密前，其内部 XML 与正文处于高强度加密状态。</p><div style="font-size:12.5px;color:var(--fg3);background:var(--bg2);padding:10px 12px;border-radius:8px;line-height:1.6">提示：可先在本地 Office / WPS 中另存为无密码副本后再拖入预览，或点击右上角查看底层十六进制容器头。</div></div>`;
}


/* ==================== 11. ZIP / TAR / GZ / OFFICE (WITH PPT IMAGES & EXCEL DATES) ==================== */
function inflateRawJs(src){
  // Pure-JS RFC-1951 DEFLATE decompressor (Fixed & Dynamic Huffman + Stored blocks)
  const FIXED_LIT=new Uint8Array(288);
  for(let i=0;i<=143;i++)FIXED_LIT[i]=8;for(let i=144;i<=255;i++)FIXED_LIT[i]=9;
  for(let i=256;i<=279;i++)FIXED_LIT[i]=7;for(let i=280;i<=287;i++)FIXED_LIT[i]=8;
  const FIXED_DST=new Uint8Array(32);FIXED_DST.fill(5);
  const LEN_BASE=[3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
  const LEN_EXTRA=[0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
  const DST_BASE=[1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577];
  const DST_EXTRA=[0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
  const CL_ORD=[16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];

  function buildTree(lengths){
    let maxBits=0;
    for(let i=0;i<lengths.length;i++)if(lengths[i]>maxBits)maxBits=lengths[i];
    if(maxBits===0)return{table:new Int32Array(2),maxBits:1};
    const count=new Int32Array(maxBits+1),nextCode=new Int32Array(maxBits+1);
    for(let i=0;i<lengths.length;i++)if(lengths[i])count[lengths[i]]++;
    let code=0;
    for(let bits=1;bits<=maxBits;bits++){code=(code+count[bits-1])<<1;nextCode[bits]=code}
    const size=1<<maxBits,table=new Int32Array(size);table.fill(-1);
    for(let sym=0;sym<lengths.length;sym++){
      const len=lengths[sym];if(!len)continue;
      const c=nextCode[len]++;
      let rev=0;for(let b=0;b<len;b++)rev=(rev<<1)|((c>>>b)&1);
      const step=1<<len,val=(sym<<5)|len;
      for(let idx=rev;idx<size;idx+=step)table[idx]=val;
    }
    return{table,maxBits};
  }

  let bitPos=0;
  const totalBits=src.length*8;
  const bits=n=>{
    if(n===0)return 0;
    let val=0,sh=0;
    while(sh<n){
      const byteIdx=bitPos>>>3;
      if(byteIdx>=src.length)throw new Error('DEFLATE 数据截断');
      const bitOff=bitPos&7,take=Math.min(n-sh,8-bitOff);
      val|=((src[byteIdx]>>>bitOff)&((1<<take)-1))<<sh;
      bitPos+=take;sh+=take;
    }
    return val;
  };
  const decodeSym=tree=>{
    const byteIdx=bitPos>>>3,bitOff=bitPos&7;
    const look=((src[byteIdx]||0)|((src[byteIdx+1]||0)<<8)|((src[byteIdx+2]||0)<<16))>>>bitOff;
    const entry=tree.table[look&((1<<tree.maxBits)-1)];
    if(entry<0)throw new Error('无效的 Huffman 编码');
    bitPos+=entry&31;
    return entry>>>5;
  };

  let out=new Uint8Array(Math.max(256,src.length*3)),outPos=0;
  const ensure=need=>{
    if(outPos+need<=out.length)return;
    let nlen=out.length*2;while(nlen<outPos+need)nlen*=2;
    const nb=new Uint8Array(nlen);nb.set(out.subarray(0,outPos));out=nb;
  };

  let bfinal=0;
  const fixedLitT=buildTree(FIXED_LIT),fixedDstT=buildTree(FIXED_DST);
  while(!bfinal&&bitPos<totalBits){
    bfinal=bits(1);
    const btype=bits(2);
    if(btype===0){
      bitPos=(bitPos+7)&~7;
      const bIdx=bitPos>>>3;
      if(bIdx+4>src.length)throw new Error('DEFLATE 存储块截断');
      const len=src[bIdx]|(src[bIdx+1]<<8);
      bitPos+=32;
      const dIdx=bitPos>>>3;
      if(dIdx+len>src.length)throw new Error('DEFLATE 存储块长度越界');
      ensure(len);out.set(src.subarray(dIdx,dIdx+len),outPos);outPos+=len;
      bitPos+=len*8;
    }else if(btype===1||btype===2){
      let litT=fixedLitT,dstT=fixedDstT;
      if(btype===2){
        const hlit=bits(5)+257,hdist=bits(5)+1,hclen=bits(4)+4;
        const clLens=new Uint8Array(19);
        for(let i=0;i<hclen;i++)clLens[CL_ORD[i]]=bits(3);
        const clT=buildTree(clLens);
        const allLens=new Uint8Array(hlit+hdist);
        let idx=0;
        while(idx<allLens.length){
          const sym=decodeSym(clT);
          if(sym<16)allLens[idx++]=sym;
          else if(sym===16){const rep=bits(2)+3,prev=idx>0?allLens[idx-1]:0;for(let k=0;k<rep;k++)allLens[idx++]=prev}
          else if(sym===17){idx+=bits(3)+3}
          else{idx+=bits(7)+11}
        }
        litT=buildTree(allLens.subarray(0,hlit));
        dstT=buildTree(allLens.subarray(hlit));
      }
      while(true){
        const sym=decodeSym(litT);
        if(sym===256)break;
        if(sym<256){ensure(1);out[outPos++]=sym}
        else{
          const li=sym-257;
          const length=LEN_BASE[li]+bits(LEN_EXTRA[li]);
          const dsym=decodeSym(dstT);
          const dist=DST_BASE[dsym]+bits(DST_EXTRA[dsym]);
          if(dist>outPos)throw new Error('DEFLATE 回溯距离越界');
          ensure(length);
          let srcOff=outPos-dist;
          for(let k=0;k<length;k++)out[outPos++]=out[srcOff++];
        }
      }
    }else throw new Error('无效的 DEFLATE 块类型');
  }
  return out.subarray(0,outPos);
}
function decompressPureJs(u8,fmt){
  if(fmt==='gzip'){
    if(u8.length<18||u8[0]!==0x1f||u8[1]!==0x8b)throw new Error('无效的 GZIP 头');
    const flg=u8[3];let p=10;
    if(flg&4){const xlen=u8[p]|(u8[p+1]<<8);p+=2+xlen}
    if(flg&8){while(p<u8.length&&u8[p]!==0)p++;p++}
    if(flg&16){while(p<u8.length&&u8[p]!==0)p++;p++}
    if(flg&2)p+=2;
    return inflateRawJs(u8.subarray(p,u8.length-8));
  }
  if(fmt==='deflate'){
    // Zlib RFC-1950 header (2 bytes + optional 4-byte dict + 4-byte Adler32 trailer)
    if(u8.length>=6&&(u8[0]&0x0f)===8&&(((u8[0]<<8)|u8[1])%31===0)){
      const fdict=(u8[1]&0x20)?4:0;
      return inflateRawJs(u8.subarray(2+fdict,u8.length-4));
    }
    return inflateRawJs(u8);
  }
  return inflateRawJs(u8);
}
async function gunzip(u8,fmt){
  if(typeof DecompressionStream==='function'){
    try{
      const ds=new DecompressionStream(fmt),w=ds.writable.getWriter();
      w.write(u8);w.close();
      return new Uint8Array(await new Response(ds.readable).arrayBuffer());
    }catch{}
  }
  return decompressPureJs(u8,fmt);
}
const _utf8StrictDec=new TextDecoder('utf-8',{fatal:true});
let _gbkFallbackDec=null;
try{_gbkFallbackDec=new TextDecoder('gb18030',{fatal:false})}catch{try{_gbkFallbackDec=new TextDecoder('gbk',{fatal:false})}catch{}}
function decodeArchiveBytesStr(raw,forceUtf8=false){
  if(!raw||!raw.length)return'';
  if(forceUtf8)return new TextDecoder('utf-8').decode(raw);
  try{return _utf8StrictDec.decode(raw)}catch{
    return _gbkFallbackDec?_gbkFallbackDec.decode(raw):new TextDecoder('utf-8').decode(raw);
  }
}
function decodeZipEntryName(buf,nameOff,nameLen,extraLen=0,flags=0){
  const endName=Math.min(buf.length,nameOff+nameLen);
  const rawName=buf.subarray(nameOff,endName);
  if(extraLen>=5&&endName+extraLen<=buf.length){
    const dv=new DataView(buf.buffer,buf.byteOffset,buf.byteLength);
    let ep=endName,eEnd=endName+extraLen;
    while(ep+4<=eEnd){
      const eid=dv.getUint16(ep,true),esz=dv.getUint16(ep+2,true);
      if(eid===0x7075&&esz>=5&&ep+4+esz<=eEnd&&buf[ep+4]===1){
        const expectedCrc=dv.getUint32(ep+5,true);
        if(crc32(rawName)===expectedCrc){
          const upath=new TextDecoder('utf-8').decode(buf.subarray(ep+9,ep+4+esz));
          if(upath)return upath.replace(/\\/g,'/');
        }
      }
      ep+=4+esz;
    }
  }
  return decodeArchiveBytesStr(rawName,(flags&0x0800)!==0).replace(/\\/g,'/');
}
function isArchiveJunkName(p){
  if(window.ProEngines?.isSystemJunkArchivePath)return window.ProEngines.isSystemJunkArchivePath(p);
  const s=String(p||'').replace(/\\/g,'/');
  return /(?:^|\/)(?:__MACOSX\/|\.DS_Store$|Thumbs\.db$|desktop\.ini$|\._[^/]+$)/i.test(s);
}
async function parseZip(u8){
  const dv=new DataView(u8.buffer,u8.byteOffset,u8.byteLength);let eocd=-1;
  for(let i=u8.length-22;i>=Math.max(0,u8.length-65558);i--)if(dv.getUint32(i,true)===0x06054b50){eocd=i;break}
  if(eocd<0)throw new Error('无效的压缩包');
  let cnt=dv.getUint16(eocd+10,true),cdSize=dv.getUint32(eocd+12,true),cdOff=dv.getUint32(eocd+16,true);
  if(cnt===0xFFFF||cdOff===0xFFFFFFFF||cdSize===0xFFFFFFFF){
    for(let i=eocd-20;i>=Math.max(0,eocd-128);i--){
      if(dv.getUint32(i,true)===0x07064b50){
        const z64Off=readU64LE(dv,i+8);
        if(Number.isSafeInteger(z64Off)&&z64Off+56<=u8.length&&dv.getUint32(z64Off,true)===0x06064b50){
          cnt=readU64LE(dv,z64Off+32);
          cdSize=readU64LE(dv,z64Off+40);
          cdOff=readU64LE(dv,z64Off+48);
        }
        break;
      }
    }
  }
  const ents=[];let p=cdOff;
  for(let i=0;i<cnt&&p+46<=u8.length;i++){
    if(dv.getUint32(p,true)!==0x02014b50)break;
    const flags=dv.getUint16(p+8,true),comp=dv.getUint16(p+10,true);
    let csize=dv.getUint32(p+20,true),usize=dv.getUint32(p+24,true);
    const nl=dv.getUint16(p+28,true),el=dv.getUint16(p+30,true),cl=dv.getUint16(p+32,true);
    let lh=dv.getUint32(p+42,true);
    const name=decodeZipEntryName(u8,p+46,nl,el,flags);
    if(el>0&&(usize===0xFFFFFFFF||csize===0xFFFFFFFF||lh===0xFFFFFFFF)){
      let ep=p+46+nl,eEnd=Math.min(u8.length,ep+el);
      while(ep+4<=eEnd){
        const eid=dv.getUint16(ep,true),esz=dv.getUint16(ep+2,true);
        if(eid===0x0001){
          let q=ep+4;
          if(usize===0xFFFFFFFF&&q+8<=ep+4+esz){usize=readU64LE(dv,q);q+=8}
          if(csize===0xFFFFFFFF&&q+8<=ep+4+esz){csize=readU64LE(dv,q);q+=8}
          if(lh===0xFFFFFFFF&&q+8<=ep+4+esz){lh=readU64LE(dv,q);q+=8}
          break;
        }
        ep+=4+esz;
      }
    }
    ents.push({name,flags,comp,csize,usize,lh,dir:name.endsWith('/')});
    p+=46+nl+el+cl;
  }
  async function extract(e){
    if((e.flags&1)||e.comp===99)throw new Error('ENCRYPTED_ZIP: 该条目受密码保护');
    if(e.lh+30>u8.length)throw new Error('文件损坏');
    const nl=dv.getUint16(e.lh+26,true),el=dv.getUint16(e.lh+28,true),st=e.lh+30+nl+el;
    if(st+e.csize>u8.length)throw new Error('文件截断');
    const raw=u8.subarray(st,st+e.csize);
    if(e.comp===0)return raw;
    if(e.comp===8)return await gunzip(raw,'deflate-raw');
    throw new Error('UNSUPPORTED_METHOD: 暂不支持此压缩方式 ('+e.comp+')');
  }
  return{ents,extract};
}
function parseTar(u8){
  const ents=[];let p=0,nextLongName='',paxPath='',globalPaxPath='';
  const str=(a,b)=>{
    let end=a;while(end<b&&end<u8.length&&u8[end]!==0)end++;
    return decodeArchiveBytesStr(u8.subarray(a,end)).trim();
  };
  const readTarSize=(a,b)=>{
    if(a<u8.length&&(u8[a]&0x80)){
      let v=0;for(let i=a+1;i<b&&i<u8.length;i++)v=v*256+u8[i];
      return v;
    }
    return parseInt(str(a,b),8)||0;
  };
  const parsePaxPath=bytes=>{
    const txt=new TextDecoder('utf-8').decode(bytes);
    let idx=0,found='';
    while(idx<txt.length){
      const sp=txt.indexOf(' ',idx);if(sp<0)break;
      const recLen=parseInt(txt.slice(idx,sp),10);
      if(!recLen||recLen<=0){const nl=txt.indexOf('\n',idx);if(nl<0)break;idx=nl+1;continue}
      const rec=txt.slice(sp+1,idx+recLen).replace(/\n$/,'');
      const eq=rec.indexOf('=');
      if(eq>0&&rec.slice(0,eq)==='path')found=rec.slice(eq+1);
      idx+=recLen;
    }
    return found;
  };
  while(p+512<=u8.length){
    let allZero=true;
    for(let k=0;k<512;k++){if(u8[p+k]!==0){allZero=false;break}}
    if(allZero){p+=512;continue}
    const name=str(p,p+100),pre=str(p+345,p+500),size=readTarSize(p+124,p+136),tf=u8[p+156];
    const dataStart=p+512,dataEnd=Math.min(u8.length,dataStart+size);
    const payload=u8.subarray(dataStart,dataEnd);
    if(tf===76){
      let end=payload.length;while(end>0&&payload[end-1]===0)end--;
      nextLongName=decodeArchiveBytesStr(payload.subarray(0,end)).trim();
    }else if(tf===120){
      const pp=parsePaxPath(payload);if(pp)paxPath=pp;
    }else if(tf===103){
      const gp=parsePaxPath(payload);if(gp)globalPaxPath=gp;
    }else if(tf===0||tf===48){
      const fullName=(paxPath||nextLongName||globalPaxPath||(pre?pre+'/'+name:name)).replace(/\\/g,'/');
      paxPath='';nextLongName='';
      if(fullName&&!fullName.endsWith('/'))ents.push({name:fullName,usize:size,data:payload});
    }else{
      paxPath='';nextLongName='';
    }
    p+=512+Math.ceil(size/512)*512;
  }
  return ents;
}
function renderArchiveTable(name,items,getBytes,onDelete=null){
  const junkCount=items.reduce((n,f)=>n+(isArchiveJunkName(f.name)?1:0),0);
  let hideJunk=junkCount>0&&junkCount<items.length,q='';
  $('view').innerHTML=`<div class="vbar" id="archFilterBar" style="margin-bottom:8px"><div class="vbar-g"><input type="text" id="archQIn" placeholder="筛选包内文件名..." style="width:210px;height:28px;font-size:12.5px"><span id="archStatTxt" style="font-size:12px;color:var(--fg3)"></span></div><div class="vbar-g">${junkCount>0?`<button class="btn sm sub${hideJunk?' on':''}" id="archJunkBtn"><span data-zh-orig="隐藏系统垃圾">${esc(trUi('隐藏系统垃圾'))}</span> (${junkCount})</button>`:''}</div></div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>文件</th><th style="width:108px">大小</th><th style="width:124px;white-space:nowrap"></th></tr></thead><tbody id="ztb"></tbody></table></div>`;
  const tb=$('ztb'),qIn=$('archQIn'),statEl=$('archStatTxt'),junkBtn=$('archJunkBtn');
  const delHtml=onDelete?`<button class="btn sm sub" data-zdel data-zh-orig="删" style="margin-left:4px">${esc(trUi('删'))}</button>`:'';
  const paintRows=()=>{
    const ql=q.trim().toLowerCase();
    const shown=[];let totalBytes=0;
    for(let idx=0;idx<items.length;idx++){
      const f=items[idx];
      if(hideJunk&&isArchiveJunkName(f.name))continue;
      if(ql&&!String(f.name||'').toLowerCase().includes(ql))continue;
      shown.push({f,idx});
      totalBytes+=Number(f.usize)||0;
    }
    if(statEl)statEl.textContent=`${shown.length}/${items.length} · ${fmtSize(totalBytes)}`;
    tb.innerHTML=shown.length?shown.map(({f,idx})=>`<tr data-zidx="${idx}" style="cursor:pointer"><td style="word-break:break-all">${esc(f.name)}</td><td style="white-space:nowrap">${fmtSize(f.usize||0)}</td><td style="white-space:nowrap"><button class="btn sm sub" data-dl>${esc(trUi('下载'))}</button>${delHtml}</td></tr>`).join(''):`<tr><td colspan="3" style="text-align:center;color:var(--fg3);padding:20px">${items.length?'无匹配文件':'压缩包为空'}</td></tr>`;
  };
  if(qIn)qIn.oninput=e=>{q=e.target.value||'';paintRows()};
  if(junkBtn)junkBtn.onclick=()=>{hideJunk=!hideJunk;junkBtn.classList.toggle('on',hideJunk);paintRows()};
  paintRows();
  tb.onclick=async e=>{
    const tr=e.target.closest('tr[data-zidx]');
    if(!tr)return;
    const idx=+tr.dataset.zidx,f=items[idx];
    if(!f)return;
    if(onDelete&&e.target.closest('[data-zdel]')){e.stopPropagation();onDelete(f,idx);return}
    if(e.target.closest('[data-dl]')){
      e.stopPropagation();
      try{dlBlob(new Blob([await getBytes(f)]),f.name.split('/').pop())}catch(err){toast(err.message)}
      return;
    }
    try{
      const data=await getBytes(f);
      S.stack.push({file:S.file,buf:S.buf,path:S.path});
      openFile(new File([data],f.name.split('/').pop()),toOwnBuf(data),f.name,true);
    }catch(err){toast(err.message)}
  };
}
async function renderZip(u8,name){
  try{
    const z=await parseZip(u8);
    let ents=z.ents.filter(x=>!x.dir);
    const addedFiles=[];
    const extractItem=async f=>{
      if(f._addedFile)return new Uint8Array(await f._addedFile.arrayBuffer());
      try{return await z.extract(f)}catch(err){
        if(window.ProEngines?.extractArchive&&/encrypt|加密|flag|unsupported|method/i.test(String(err?.message||''))){
          toast('检测到加密或特殊压缩方式，改用 libarchive 解压组件...');renderProArchive(S.file,u8,name);throw new Error('正在切换密码解锁');
        }
        throw err;
      }
    };
    const drawZip=()=>{
      const all=[...ents,...addedFiles];
      renderArchiveTable(name,all,extractItem,item=>{
        if(item._addedFile){const ai=addedFiles.indexOf(item);if(ai>=0)addedFiles.splice(ai,1)}
        else{const ei=ents.indexOf(item);if(ei>=0)ents.splice(ei,1)}
        drawZip();
      });
      const bar=document.createElement('div');bar.className='vbar';
      bar.innerHTML=`<div class="vbar-g"><span>ZIP 压缩包 · 共 ${all.length} 个文件${addedFiles.length?`（已新增 ${addedFiles.length}）`:''}</span></div><div class="vbar-g"><button class="btn sm sub" id="zipAddBtn">+ 添加文件</button><button class="btn sm pri" id="zipSaveBtn">导出修改后 ZIP</button><input type="file" id="zipAddIn" class="hidden" multiple></div>`;
      $('view').prepend(bar);
      $('zipAddBtn').onclick=()=>$('zipAddIn').click();
      $('zipAddIn').onchange=e=>{for(const f of(e.target.files||[]))addedFiles.push({name:f.name,usize:f.size,_addedFile:f});e.target.value='';drawZip()};
      $('zipSaveBtn').onclick=async()=>{
        if(!window.ProEngines?.createArchiveBlob){toast('打包引擎未就绪');return}
        Prog.show('正在重新打包修改后的 ZIP...',20);
        try{
          const outFiles=[];
          for(let i=0;i<all.length;i++){
            const bytes=await extractItem(all[i]);
            outFiles.push(new File([bytes],all[i].name));
            Prog.update(`正在读取条目 (${i+1}/${all.length})...`,Math.round(20+((i+1)/Math.max(1,all.length))*50));
          }
          const res=await window.ProEngines.createArchiveBlob(outFiles,{format:'zip-deflate',level:6,name:stemOf(name)+'_已修改'},pct=>Prog.update(`正在压缩 ZIP (${pct}%)...`,70+Math.round(pct*0.3)));
          Prog.hide();dlBlob(res.blob,res.filename);toast('已导出修改后的 ZIP');
        }catch(err){Prog.hide();toast('重新打包失败：'+(err?.message||''))}
      };
    };
    drawZip();
  }catch(e){
    if(window.ProEngines?.extractArchive){renderProArchive(S.file,u8,name);return}
    renderUnknownBinary(u8,name);
  }
}
function renderTar(u8,name){renderArchiveTable(name,parseTar(u8),async f=>f.data)}
async function renderTarGz(u8,name){try{renderTar(await gunzip(u8,'gzip'),name)}catch{renderUnknownBinary(u8,name)}}
async function renderGz(u8,name){try{const out=await gunzip(u8,'gzip');openFile(new File([out],name.replace(/\.gz(ip)?$/i,'')||'解压内容.txt'),toOwnBuf(out))}catch{renderUnknownBinary(u8,name)}}

function normZipPath(baseDir,target){
  if(!target)return'';
  const t=String(target).trim().split('#')[0].split('?')[0];
  if(/^(https?:|mailto:|data:|javascript:)/i.test(t))return'';
  const raw=t.startsWith('/')?t.slice(1):(baseDir+t);
  return raw.split('/').reduce((a,p)=>{if(p==='..')a.pop();else if(p&&p!=='.')a.push(p);return a},[]).join('/');
}
async function renderOffice(ext,u8,name,openId=S.openSeq){
  const isStale=()=>openId!==S.openSeq;
  let z;try{z=await parseZip(u8)}catch{renderUnknownBinary(u8,name);return}
  if(isStale())return;
  const findEnt=p=>{if(!p)return null;const low=p.toLowerCase();return z.ents.find(x=>x.name===p)||z.ents.find(x=>x.name.toLowerCase()===low)||null};
  const getText=async p=>{const f=findEnt(p);return f?new TextDecoder().decode(await z.extract(f)):''};
  let body='',docToc=[];

  if(ext==='docx'){
    const relsXml=await getText('word/_rels/document.xml.rels'),rels={},extRels={};
    if(relsXml){
      const rd=new DOMParser().parseFromString(relsXml,'application/xml');
      [...rd.getElementsByTagName('Relationship')].forEach(r=>{
        const id=r.getAttribute('Id'),tg=r.getAttribute('Target')||'';
        if(r.getAttribute('TargetMode')==='External')extRels[id]=tg;
        else rels[id]=tg;
      });
    }
    const imgCache={},imgUrl=async rid=>{
      const t=rels[rid];if(!t)return'';
      if(imgCache[rid])return imgCache[rid];
      const zp=normZipPath('word/',t);
      const f=findEnt(zp);
      if(!f)return'';
      const ex=extOf(f.name),mime=ex==='png'?'image/png':ex==='gif'?'image/gif':ex==='svg'?'image/svg+xml':ex==='webp'?'image/webp':'image/jpeg';
      return(imgCache[rid]=mkUrl(new Blob([await z.extract(f)],{type:mime})));
    };
    const doc=new DOMParser().parseFromString(await getText('word/document.xml'),'application/xml');
    if(isStale())return;
    const bEl=doc.getElementsByTagName('w:body')[0],parts=[];
    const fmtRunNode=r=>{
      let out='';
      for(const ch of [...r.children]){
        if(ch.tagName==='w:t')out+=esc(ch.textContent||'');
        else if(ch.tagName==='w:tab')out+='&emsp;';
        else if(ch.tagName==='w:br')out+='<br>';
      }
      if(!out)return'';
      const rpr=r.getElementsByTagName('w:rPr')[0];
      if(rpr){
        if(rpr.getElementsByTagName('w:b')[0])out=`<strong>${out}</strong>`;
        if(rpr.getElementsByTagName('w:i')[0])out=`<em>${out}</em>`;
        if(rpr.getElementsByTagName('w:u')[0])out=`<u>${out}</u>`;
        if(rpr.getElementsByTagName('w:strike')[0])out=`<del>${out}</del>`;
      }
      return out;
    };
    const fmtPara=pNode=>{
      let h='';
      for(const ch of [...pNode.children]){
        if(ch.tagName==='w:r')h+=fmtRunNode(ch);
        else if(ch.tagName==='w:hyperlink'){
          const rid=ch.getAttribute('r:id'),anc=ch.getAttribute('w:anchor');
          const inner=[...ch.getElementsByTagName('w:r')].map(fmtRunNode).join('');
          const href=rid&&extRels[rid]?safeHref(extRels[rid]):(anc?'#'+anc:'');
          h+=href&&inner?`<a href="${esc(href)}" ${href.startsWith('#')?'':'target="_blank" rel="noopener noreferrer"'}>${inner}</a>`:inner;
        }
      }
      return h||esc([...pNode.getElementsByTagName('w:t')].map(x=>x.textContent).join(''));
    };
    if(bEl)for(const node of [...bEl.children]){
      if(node.tagName==='w:p'){
        const st=node.getElementsByTagName('w:pStyle')[0]?.getAttribute('w:val')||'',htmlP=fmtPara(node);
        const numPr=node.getElementsByTagName('w:numPr')[0];
        if(htmlP.trim()){
          const hm=st.match(/^(?:Heading|标题)\s*(\d)/i)||(/^Title$/i.test(st)?[null,'1']:null);
          if(hm){
            const lv=Math.min(4,Math.max(1,+hm[1]));
            const plain=node.textContent.trim();
            const hid=`docx-h-${docToc.length}`;
            if(plain)docToc.push({lv,id:hid,txt:plain});
            parts.push(`<h${lv} id="${hid}">${htmlP}</h${lv}>`);
          }else if(numPr){
            parts.push(`<p style="padding-left:18px">• ${htmlP}</p>`);
          }else{
            parts.push(`<p>${htmlP}</p>`);
          }
        }
        for(const bl of [...node.getElementsByTagName('a:blip')]){const u=await imgUrl(bl.getAttribute('r:embed'));if(u)parts.push(`<p><img src="${u}" alt=""></p>`)}
      }else if(node.tagName==='w:tbl'){
        const trs=[...node.children].filter(c=>c.tagName==='w:tr');
        const trHtml=trs.map((tr,ri)=>{
          const tcs=[...tr.children].filter(c=>c.tagName==='w:tc');
          return '<tr>'+tcs.map(tc=>{
            const tcPr=tc.getElementsByTagName('w:tcPr')[0];
            if(tcPr?.getElementsByTagName('w:vMerge')[0]&&!tcPr.getElementsByTagName('w:vMerge')[0].getAttribute('w:val'))return'';
            const span=+(tcPr?.getElementsByTagName('w:gridSpan')[0]?.getAttribute('w:val')||1);
            const cellPs=[...tc.children].filter(c=>c.tagName==='w:p').map(p=>fmtPara(p)).filter(x=>x!=='');
            const inner=cellPs.join('<br>')||'';
            const tag=ri===0?'th':'td';
            return `<${tag}${span>1?` colspan="${span}"`:''}>${inner}</${tag}>`;
          }).join('')+'</tr>';
        }).join('');
        if(trHtml)parts.push(`<div class="tbl-wrap"><table class="tbl">${trHtml}</table></div>`);
      }
    }
    body=`<article class="md">${parts.join('')}</article>`;
  }else if(/^(xlsx|xlsm|xlsb|ods)$/.test(ext)){
    if(window.ProEngines&&typeof window.ProEngines.parseExcelWithSheetJS==='function'){
      const ok=await renderSheetJsWorkbook(u8,name,z,openId);
      if(ok||isStale())return;
    }
    if(ext!=='ods'){
      const ssXml=await getText('xl/sharedStrings.xml'),ss=[];
      if(ssXml){const d=new DOMParser().parseFromString(ssXml,'application/xml');[...d.getElementsByTagName('si')].forEach(s=>ss.push(s.textContent))}
      const stXml=await getText('xl/styles.xml'),dateStyles=new Set();
      if(stXml){const sd=new DOMParser().parseFromString(stXml,'application/xml'),xfs=sd.querySelector('cellXfs');if(xfs)[...xfs.getElementsByTagName('xf')].forEach((xf,i)=>{const id=+(xf.getAttribute('numFmtId')||0);if((id>=14&&id<=22)||(id>=45&&id<=47))dateStyles.add(i)})}
      const wbXml=await getText('xl/workbook.xml'),sNames=[];
      if(wbXml){const wd=new DOMParser().parseFromString(wbXml,'application/xml');[...wd.getElementsByTagName('sheet')].forEach(s=>sNames.push(s.getAttribute('name')||''))}
      const sheets=z.ents.filter(x=>/^xl\/worksheets\/sheet\d+\.xml$/.test(x.name)).sort((a,b)=>parseInt(a.name.match(/\d+/)[0])-parseInt(b.name.match(/\d+/)[0]));
      const colIdx=ref=>{const m=String(ref||'').match(/^[A-Z]+/i);if(!m)return-1;let n=0;for(const ch of m[0].toUpperCase())n=n*26+(ch.charCodeAt(0)-64);return n-1};
      const excelDate=n=>{const d=new Date(Math.round((n-25569)*86400*1000));return isNaN(d)?String(n):d.toISOString().slice(0,10)};
      const showSheet=async idx=>{
        const d=new DOMParser().parseFromString(new TextDecoder().decode(await z.extract(sheets[idx])),'application/xml');
        if(isStale())return;
        let maxC=0;
        const rows=[...d.getElementsByTagName('row')].slice(0,50000).map(r=>{
          const arr=[];
          [...r.getElementsByTagName('c')].forEach((c,k)=>{
            const ci=colIdx(c.getAttribute('r')),pos=ci>=0?ci:k,t=c.getAttribute('t'),sIdx=+(c.getAttribute('s')||-1),v=c.getElementsByTagName('v')[0]?.textContent||'';
            arr[pos]=t==='s'?(ss[+v]||''):t==='inlineStr'?c.textContent:(dateStyles.has(sIdx)&&v&&!isNaN(+v)?excelDate(+v):v);
            if(pos+1>maxC)maxC=pos+1;
          });
          return arr;
        });
        if(!rows.length){$('view').innerHTML='<div class="card-note">空工作表</div>';return}
        const norm=rows.map(r=>Array.from({length:maxC},(_,i)=>r[i]??''));
        const sSel=sheets.length>1?`<select id="xSheet">${sheets.map((_,i)=>`<option value="${i}" ${i===idx?'selected':''}>${esc(sNames[i]||`工作表 ${i+1}`)}</option>`).join('')}</select>`:'';
        renderTableData(norm[0],norm.slice(1),name,sSel);
        if($('xSheet'))$('xSheet').onchange=e=>showSheet(+e.target.value);
      };
      if(sheets.length){await showSheet(0);return}
    }
  }
  if(ext==='pptx'){
    const presXml=await getText('ppt/presentation.xml');
    let sldW=9144000,sldH=5143500;
    if(presXml){const pd=new DOMParser().parseFromString(presXml,'application/xml');const sz=pd.getElementsByTagName('p:sldSz')[0];if(sz){sldW=+(sz.getAttribute('cx')||sldW);sldH=+(sz.getAttribute('cy')||sldH)}}
    const ratio=(sldW/sldH).toFixed(4);
    const slides=z.ents.filter(x=>/^ppt\/slides\/slide\d+\.xml$/.test(x.name)).sort((a,b)=>parseInt(a.name.match(/\d+/)[0])-parseInt(b.name.match(/\d+/)[0]));
    const slideHtmls=[],plainTexts=[];
    const imgDataCache={};
    const loadImgUrl=async norm=>{
      if(!norm)return'';
      if(imgDataCache[norm])return imgDataCache[norm];
      const f=findEnt(norm);
      if(!f)return'';
      const ex=extOf(f.name),mime=ex==='png'?'image/png':ex==='gif'?'image/gif':ex==='svg'?'image/svg+xml':ex==='webp'?'image/webp':'image/jpeg';
      const u=mkUrl(new Blob([await z.extract(f)],{type:mime}));
      imgDataCache[norm]=u;return u;
    };
    for(let i=0;i<slides.length;i++){
      if(isStale())return;
      const sNum=slides[i].name.match(/\d+/)[0],relsXml=await getText(`ppt/slides/_rels/slide${sNum}.xml.rels`),rels={};
      if(relsXml){const rd=new DOMParser().parseFromString(relsXml,'application/xml');[...rd.getElementsByTagName('Relationship')].forEach(r=>rels[r.getAttribute('Id')]=r.getAttribute('Target'))}
      const d=new DOMParser().parseFromString(new TextDecoder().decode(await z.extract(slides[i])),'application/xml');
      let bgStyle='background:#ffffff;';
      const bgNode=d.getElementsByTagName('p:bg')[0];
      if(bgNode){
        const bgClr=bgNode.getElementsByTagName('a:srgbClr')[0]?.getAttribute('val');
        if(bgClr)bgStyle=`background:#${bgClr};`;
        const bgBlip=bgNode.getElementsByTagName('a:blip')[0]?.getAttribute('r:embed');
        if(bgBlip&&rels[bgBlip]){const u=await loadImgUrl(normZipPath('ppt/slides/',rels[bgBlip]));if(u)bgStyle+=`background-image:url(${u});background-size:cover;background-position:center;`}
      }
      const spTree=d.getElementsByTagName('p:spTree')[0];
      const els=[],slideTxt=[];
      const getBox=node=>{
        const xfrm=node.getElementsByTagName('a:xfrm')[0]||node.getElementsByTagName('p:xfrm')[0];
        if(!xfrm)return null;
        const off=xfrm.getElementsByTagName('a:off')[0],ex=xfrm.getElementsByTagName('a:ext')[0];
        if(!off||!ex)return null;
        const x=+(off.getAttribute('x')||0),y=+(off.getAttribute('y')||0),cx=+(ex.getAttribute('cx')||0),cy=+(ex.getAttribute('cy')||0);
        if(cx<=0||cy<=0)return null;
        return`left:${(x/sldW*100).toFixed(2)}%;top:${(y/sldH*100).toFixed(2)}%;width:${(cx/sldW*100).toFixed(2)}%;height:${(cy/sldH*100).toFixed(2)}%;`;
      };
      const walkNode=async node=>{
        for(const ch of [...node.children]){
          const tag=ch.tagName;
          if(tag==='p:grpSp'){await walkNode(ch);continue}
          if(tag==='p:pic'){
            const rid=ch.getElementsByTagName('a:blip')[0]?.getAttribute('r:embed');
            const box=getBox(ch);
            if(rid&&rels[rid]){
              const u=await loadImgUrl(normZipPath('ppt/slides/',rels[rid]));
              if(u)els.push(`<div class="ppt-el" style="${box||'left:5%;top:10%;width:90%;height:80%;'}"><img src="${u}" alt=""></div>`);
            }
          }else if(tag==='p:sp'){
            const box=getBox(ch);
            const spPr=ch.getElementsByTagName('p:spPr')[0];
            const fillClr=spPr?.getElementsByTagName('a:solidFill')[0]?.getElementsByTagName('a:srgbClr')[0]?.getAttribute('val');
            const paras=[...ch.getElementsByTagName('a:p')];
            const pHtml=[];
            for(const p of paras){
              const algn=p.getElementsByTagName('a:pPr')[0]?.getAttribute('algn');
              const ta=algn==='ctr'?'center':algn==='r'?'right':'left';
              const runs=[...p.getElementsByTagName('a:r')];
              let line='';
              for(const r of runs){
                const t=r.getElementsByTagName('a:t')[0]?.textContent||'';
                if(!t)continue;
                const rpr=r.getElementsByTagName('a:rPr')[0];
                const sz=rpr?.getAttribute('sz')?Math.max(10,Math.min(54,Math.round(+rpr.getAttribute('sz')/100*0.85))):0;
                const b=rpr?.getAttribute('b')==='1',it=rpr?.getAttribute('i')==='1';
                const clr=rpr?.getElementsByTagName('a:solidFill')[0]?.getElementsByTagName('a:srgbClr')[0]?.getAttribute('val');
                const st=[sz?`font-size:${sz}px`:'',b?'font-weight:700':'',it?'font-style:italic':'',clr?`color:#${clr}`:''].filter(Boolean).join(';');
                line+=st?`<span style="${st}">${esc(t)}</span>`:esc(t);
              }
              if(!line){const rawT=[...p.getElementsByTagName('a:t')].map(x=>x.textContent).join('');if(rawT)line=esc(rawT)}
              if(line){pHtml.push(`<p style="text-align:${ta}">${line}</p>`);slideTxt.push(p.textContent.trim())}
            }
            if(pHtml.length||fillClr){
              const bg=fillClr?`background:#${fillClr};padding:6px 10px;border-radius:4px;`:'padding:4px 6px;';
              els.push(`<div class="ppt-el" style="${box||'left:6%;top:10%;width:88%;height:auto;'}${bg}">${pHtml.join('')}</div>`);
            }
          }else if(tag==='p:graphicFrame'){
            const tbl=ch.getElementsByTagName('a:tbl')[0];
            if(tbl){
              const box=getBox(ch);
              const rows=[...tbl.getElementsByTagName('a:tr')].map((tr,ri)=>{
                const cells=[...tr.getElementsByTagName('a:tc')].map(tc=>{
                  if(tc.getAttribute('hMerge')==='1'||tc.getAttribute('vMerge')==='1')return'';
                  const cs=+(tc.getAttribute('gridSpan')||1),rs=+(tc.getAttribute('rowSpan')||1);
                  const ps=[...tc.getElementsByTagName('a:p')].map(p=>[...p.getElementsByTagName('a:t')].map(t=>t.textContent).join('')).filter(Boolean);
                  const txt=ps.join('\n')||[...tc.getElementsByTagName('a:t')].map(t=>t.textContent).join('');
                  if(txt)slideTxt.push(txt);
                  const tag=ri===0?'th':'td';
                  return `<${tag}${cs>1?` colspan="${cs}"`:''}${rs>1?` rowspan="${rs}"`:''}>${esc(txt).replace(/\n/g,'<br>')}</${tag}>`;
                }).join('');
                return `<tr>${cells}</tr>`;
              }).join('');
              if(rows)els.push(`<div class="ppt-el" style="${box||'left:6%;top:18%;width:88%;height:65%;'}overflow:auto"><table><tbody>${rows}</tbody></table></div>`);
            }
          }
        }
      };
      if(spTree)await walkNode(spTree);
      if(!els.length){
        const fallbackTx=[...d.getElementsByTagName('a:t')].map(t=>t.textContent).filter(Boolean);
        if(fallbackTx.length)els.push(`<div class="ppt-el" style="left:7%;top:12%;width:86%;height:76%;font-size:18px;overflow:auto">${fallbackTx.map(t=>`<p>${esc(t)}</p>`).join('')}</div>`);
      }
      plainTexts.push(`--- 第 ${i+1} 页 ---\n`+slideTxt.filter(Boolean).join('\n'));
      slideHtmls.push(`<div class="ppt-slide" style="aspect-ratio:${ratio};${bgStyle}">${els.join('')}<span class="ppt-num">${i+1} / ${slides.length}</span></div>`);
    }
    if(isStale())return;
    renderPptDeck(slideHtmls,plainTexts.join('\n\n'),name,z,u8);
    return;
  }else if(/^(odt|ods|odp)$/.test(ext)){
    const xml=await getText('content.xml');
    if(isStale())return;
    const doc=new DOMParser().parseFromString(xml,'application/xml');
    const out=[];
    if(ext==='ods'){
      const tables=[...doc.getElementsByTagNameNS('*','table')];
      tables.forEach((tb,ti)=>{
        const tname=tb.getAttribute('table:name')||`工作表 ${ti+1}`;
        const rows=[...tb.getElementsByTagNameNS('*','table-row')].slice(0,5000).map(r=>[...r.getElementsByTagNameNS('*','table-cell')].map(c=>c.textContent.trim()));
        const nonEmpty=rows.filter(r=>r.some(Boolean));
        if(nonEmpty.length){out.push(`<h3>${esc(tname)}</h3><div class="tbl-wrap"><table class="tbl"><tbody>${nonEmpty.map(r=>'<tr>'+r.map(v=>`<td>${esc(v)}</td>`).join('')+'</tr>').join('')}</tbody></table></div>`)}
      });
    }else{
      const textRoot=doc.getElementsByTagNameNS('*','text')[0]||doc.getElementsByTagNameNS('*','body')[0]||doc.documentElement;
      const walkOdf=el=>{
        for(const n of [...el.children]){
          const ln=n.localName;
          if(ln==='table'){
            const trs=[...n.getElementsByTagNameNS('*','table-row')].map((r,ri)=>{
              const tds=[...r.children].filter(c=>c.localName==='table-cell').map(c=>{
                const cs=+(c.getAttribute('table:number-columns-spanned')||1);
                const rs=+(c.getAttribute('table:number-rows-spanned')||1);
                const ps=[...c.getElementsByTagNameNS('*','p')].map(p=>p.textContent.trim()).filter(Boolean);
                const val=ps.join('\n')||c.textContent.trim();
                const tag=ri===0?'th':'td';
                return `<${tag}${cs>1?` colspan="${cs}"`:''}${rs>1?` rowspan="${rs}"`:''}>${esc(val).replace(/\n/g,'<br>')}</${tag}>`;
              }).join('');
              return tds?`<tr>${tds}</tr>`:'';
            }).filter(Boolean).join('');
            if(trs)out.push(`<div class="tbl-wrap"><table class="tbl">${trs}</table></div>`);
          }else if(ln==='h'){
            const t=n.textContent.trim();
            if(t){
              const lv=Math.min(4,Math.max(1,+(n.getAttribute('text:outline-level')||2)));
              const hid=`odf-h-${docToc.length}`;
              docToc.push({lv,id:hid,txt:t});
              out.push(`<h${lv} id="${hid}">${esc(t)}</h${lv}>`);
            }
          }else if(ln==='p'){
            const t=n.textContent.trim();if(t)out.push(`<p>${esc(t)}</p>`);
          }else if(ln==='list'){
            const lis=[...n.getElementsByTagNameNS('*','list-item')].map(li=>`<li>${esc(li.textContent.trim())}</li>`).join('');
            if(lis)out.push(`<ul>${lis}</ul>`);
          }else if(n.children.length){
            walkOdf(n);
          }
        }
      };
      walkOdf(textRoot);
    }
    body=`<article class="md">${out.join('')||'<p style="color:var(--fg3)">未能提取文本内容</p>'}</article>`;
  }else if(ext==='epub'){
    // Spine-ordered EPUB 2/3 parser with embedded images + sanitized semantic HTML + full chapter TOC
    let orderedEntries=[];
    try{
      const contXml=await getText('META-INF/container.xml');
      let opfPath='';
      if(contXml){
        const cd=new DOMParser().parseFromString(contXml,'application/xml');
        opfPath=cd.getElementsByTagName('rootfile')[0]?.getAttribute('full-path')||'';
      }
      if(!opfPath)opfPath=z.ents.find(x=>/\.opf$/i.test(x.name))?.name||'';
      if(opfPath){
        const opfDir=opfPath.includes('/')?opfPath.slice(0,opfPath.lastIndexOf('/')+1):'';
        const opfXml=await getText(opfPath);
        const od=new DOMParser().parseFromString(opfXml,'application/xml');
        const manifest=new Map();
        [...od.getElementsByTagName('item')].forEach(it=>{
          const id=it.getAttribute('id'),href=it.getAttribute('href');
          if(id&&href){try{manifest.set(id,normZipPath(opfDir,decodeURIComponent(href)))}catch{manifest.set(id,normZipPath(opfDir,href))}}
        });
        [...od.getElementsByTagName('itemref')].forEach(ir=>{
          const p=manifest.get(ir.getAttribute('idref'));
          const ent=findEnt(p);
          if(ent&&!orderedEntries.includes(ent))orderedEntries.push(ent);
        });
      }
    }catch{}
    if(!orderedEntries.length){
      orderedEntries=z.ents.filter(x=>/\.(x?html?|htm)$/i.test(x.name)&&!x.dir).sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true}));
    }
    const epubImgCache=new Map();
    const resolveEpubImg=async(baseDir,src)=>{
      const zp=normZipPath(baseDir,src);
      if(!zp)return'';
      if(epubImgCache.has(zp))return epubImgCache.get(zp);
      const ent=findEnt(zp);
      if(!ent)return'';
      const ex=extOf(ent.name),mime=ex==='png'?'image/png':ex==='gif'?'image/gif':ex==='svg'?'image/svg+xml':ex==='webp'?'image/webp':'image/jpeg';
      const u=mkUrl(new Blob([await z.extract(ent)],{type:mime}));
      epubImgCache.set(zp,u);
      return u;
    };
    const chBlocks=[];
    for(let ci=0;ci<orderedEntries.length;ci++){
      if(isStale())return;
      const ent=orderedEntries[ci];
      const chDir=ent.name.includes('/')?ent.name.slice(0,ent.name.lastIndexOf('/')+1):'';
      const rawHtml=new TextDecoder().decode(await z.extract(ent));
      const d=new DOMParser().parseFromString(rawHtml,'text/html');
      if(!d.body)continue;
      d.body.querySelectorAll('script,style,iframe,object,embed,form,link,meta,noscript').forEach(el=>el.remove());
      for(const im of [...d.body.querySelectorAll('img,image')]){
        const rawSrc=im.getAttribute('src')||im.getAttribute('xlink:href')||im.getAttribute('href')||'';
        const blobU=await resolveEpubImg(chDir,rawSrc);
        if(blobU){
          if(im.tagName.toLowerCase()==='image'){
            const repl=d.createElement('img');repl.setAttribute('src',blobU);im.replaceWith(repl);
          }else im.setAttribute('src',blobU);
        }else im.remove();
      }
      d.body.querySelectorAll('*').forEach(el=>{
        for(const attr of [...el.attributes]){
          const an=attr.name.toLowerCase();
          if(an.startsWith('on')||an==='style'||an==='class')el.removeAttribute(attr.name);
          else if(an==='href'){
            const hv=attr.value.trim();
            if(/^javascript:/i.test(hv))el.removeAttribute('href');
            else if(/^https?:/i.test(hv)){el.setAttribute('target','_blank');el.setAttribute('rel','noopener noreferrer')}
            else if(!hv.startsWith('#'))el.removeAttribute('href');
          }
        }
      });
      const textCheck=(d.body.textContent||'').trim();
      const hasImg=!!d.body.querySelector('img');
      if(!textCheck&&!hasImg)continue;
      const firstH=d.body.querySelector('h1,h2,h3');
      const chId=`epub-ch-${ci}`;
      const chTitle=(firstH?.textContent||'').trim().slice(0,60)||`第 ${docToc.length+1} 节`;
      docToc.push({lv:1,id:chId,txt:chTitle});
      chBlocks.push(`<section class="epub-ch" id="${chId}">${d.body.innerHTML}</section>`);
    }
    body=`<article class="md">${chBlocks.join('')||'<p style="color:var(--fg3)">未提取到章节正文</p>'}</article>`;
  }

  if(isStale())return;
  setAction('保存',[
    {name:'存为 PDF / 打印',fn:()=>printHtml(name,$('docxStage')?.innerHTML||body)},
    {name:'导出为图片',sub:'.png',fn:()=>exportViewAsPng($('docxStage')||$('view'),stemOf(name)+'.png')},
    {name:'存为网页',sub:'.html',fn:()=>dlText(wrapExportHtml(stemOf(name),$('docxStage')?.innerHTML||body),stemOf(name)+'.html','text/html;charset=utf-8')},
    {name:'存为纯文本',sub:'.txt',fn:()=>dlText($('view').innerText||'',stemOf(name)+'.txt')}
  ]);
  const show=idx=>{
    if(idx===0){
      const hasProDocx=ext==='docx'&&window.ProEngines&&typeof window.ProEngines.renderDocxHighFidelity==='function';
      $('view').innerHTML=(hasProDocx?'<div class="vbar"><div class="vbar-g"><span>Word 文档</span></div><div class="vbar-g"><button class="btn sm sub on" id="docxHiBtn">完整排版</button><button class="btn sm sub" id="docxLiteBtn">精简阅读</button></div></div>':'')+'<div id="docxStage">'+(body||'<div class="card-note">未提取到正文内容</div>')+'</div>';
      enableSpeak($('view').textContent);
      if(docToc.length>=2)mountTocSidebar(docToc);
      if(hasProDocx){
        const syncHiToc=()=>{
          const stage=$('docxStage');if(!stage)return;
          const hs=[...stage.querySelectorAll('h1,h2,h3,h4')];
          if(hs.length>=2){
            const hiToc=hs.map((h,i)=>{const id=h.id||`hi-docx-h-${i}`;h.id=id;return{lv:+h.tagName[1],id,txt:h.textContent.trim()}}).filter(x=>x.txt);
            if(hiToc.length>=2)mountTocSidebar(hiToc);
          }
        };
        const runHi=()=>{
          $('docxHiBtn')?.classList.add('on');$('docxLiteBtn')?.classList.remove('on');
          window.ProEngines.renderDocxHighFidelity(u8,$('docxStage'),Prog).then(()=>{
            if(isStale())return;
            enableSpeak($('docxStage')?.textContent||'');
            syncHiToc();
          }).catch(()=>{
            if(isStale())return;
            $('docxHiBtn')?.classList.remove('on');$('docxLiteBtn')?.classList.add('on');
            if($('docxStage'))$('docxStage').innerHTML=body||'<div class="card-note">未提取到正文内容</div>';
            if(docToc.length>=2)mountTocSidebar(docToc);
          });
        };
        $('docxHiBtn').onclick=runHi;
        $('docxLiteBtn').onclick=()=>{
          $('docxLiteBtn')?.classList.add('on');$('docxHiBtn')?.classList.remove('on');
          if($('docxStage'))$('docxStage').innerHTML=body||'<div class="card-note">未提取到正文内容</div>';
          enableSpeak($('docxStage')?.textContent||'');
          if(docToc.length>=2)mountTocSidebar(docToc);
        };
        runHi();
      }
    }else{
      stopSpeak();$('speakBtn').classList.add('hidden');
      renderArchiveTable(name,z.ents.filter(x=>!x.dir),f=>z.extract(f));
    }
  };
  setCenterToggle(['内容','文件'],0,show);show(0);
}

/* ==================== 12. PSD / MIDI / STREAMING LARGE TEXT / HEX INSPECTOR ==================== */
function renderPptDeck(slideHtmls,plainTxt,name,zipObj=null,rawU8=null){
  let cur=0,allMode=false;
  enableSpeak(plainTxt);
  const show=()=>{
    const wrap=$('pptWrap');if(!wrap)return;
    if(allMode){
      wrap.innerHTML=slideHtmls.join('');
    }else{
      wrap.innerHTML=slideHtmls[cur]||'<div class="ppt-slide" style="display:flex;align-items:center;justify-content:center;color:#888">空白幻灯片</div>';
    }
    if($('pptInfo'))$('pptInfo').textContent=`${cur+1} / ${slideHtmls.length}`;
    if($('pptPrev'))$('pptPrev').disabled=allMode||cur<=0;
    if($('pptNext'))$('pptNext').disabled=allMode||cur>=slideHtmls.length-1;
  };
  const onKey=e=>{
    if(allMode||!$('pptWrap'))return;
    if(e.key==='ArrowRight'||e.key==='PageDown'||e.key===' '){if(cur<slideHtmls.length-1){e.preventDefault();cur++;show()}}
    else if(e.key==='ArrowLeft'||e.key==='PageUp'){if(cur>0){e.preventDefault();cur--;show()}}
  };
  document.addEventListener('keydown',onKey);
  S.tasks.push(()=>document.removeEventListener('keydown',onKey));
  setAction('保存',[
    {name:'导出当前页 PNG',fn:()=>exportViewAsPng($('pptWrap').querySelector('.ppt-slide')||$('pptWrap'),`${stemOf(name)}_第${cur+1}页.png`)},
    {name:'存为 PDF / 打印',fn:()=>printHtml(name,`<style>.ppt-slide{page-break-after:always;border:1px solid #ddd;margin:0 auto 16px;position:relative;aspect-ratio:16/9;overflow:hidden}.ppt-el{position:absolute;box-sizing:border-box;overflow:hidden}.ppt-el img{width:100%;height:100%;object-fit:contain}</style>`+slideHtmls.join(''))},
    {name:'复制全部文字',fn:()=>copyTxt(plainTxt)}
  ]);
  const drawDeck=()=>{
    $('view').innerHTML=`<div class="ppt-nav"><div class="vbar-g"><button class="btn sm sub" id="pptPrev">← 上一页</button><span id="pptInfo" style="min-width:56px;text-align:center;font-variant-numeric:tabular-nums">1 / ${slideHtmls.length}</span><button class="btn sm sub" id="pptNext">下一页 →</button></div><div class="vbar-g"><button class="btn sm sub" id="pptMode">全部平铺</button><button class="btn sm pri" id="pptFs">全屏放映</button></div></div><div class="ppt-stage-wrap" id="pptWrap"></div>`;
    $('pptPrev').onclick=()=>{if(cur>0){cur--;show()}};
    $('pptNext').onclick=()=>{if(cur<slideHtmls.length-1){cur++;show()}};
    $('pptMode').onclick=()=>{allMode=!allMode;$('pptMode').classList.toggle('on',allMode);$('pptMode').textContent=allMode?'单页放映':'全部平铺';show()};
    $('pptFs').onclick=()=>toggleFullscreenCompat($('pptWrap'));
    show();
  };
  const hasHiPpt=!!(rawU8&&window.ProEngines&&typeof window.ProEngines.renderPptxHighFidelity==='function');
  const drawHiPpt=()=>{
    $('view').innerHTML='<div class="pptx-hi-wrap" id="pptxHiStage"><div class="card-note">正在加载 PPTX 渲染...</div></div>';
    window.ProEngines.renderPptxHighFidelity(rawU8,$('pptxHiStage'),Prog).catch(()=>{
      Prog.hide();drawDeck();
    });
  };
  if(hasHiPpt&&zipObj&&zipObj.ents){
    setCenterToggle(['幻灯片','放映','包内文件'],0,idx=>{
      if(idx===0){enableSpeak(plainTxt);drawHiPpt()}
      else if(idx===1){enableSpeak(plainTxt);drawDeck()}
      else{stopSpeak();$('speakBtn').classList.add('hidden');renderArchiveTable(name,zipObj.ents.filter(x=>!x.dir),f=>zipObj.extract(f))}
    });
    drawHiPpt();
  }else if(zipObj&&zipObj.ents){
    setCenterToggle(['幻灯片','包内文件'],0,idx=>{
      if(idx===0){enableSpeak(plainTxt);drawDeck()}
      else{stopSpeak();$('speakBtn').classList.add('hidden');renderArchiveTable(name,zipObj.ents.filter(x=>!x.dir),f=>zipObj.extract(f))}
    });
    drawDeck();
  }else{
    drawDeck();
  }
}

/* Legacy Microsoft Office 97-2003 (OLE2 / CFBF: .doc / .xls / .ppt / .pps) */
function parseOle2Streams(u8){
  const dv=new DataView(u8.buffer,u8.byteOffset,u8.byteLength);
  if(u8.length<512)return new Map();
  const secShift=dv.getUint16(30,true),secSize=1<<secShift;
  const miniShift=dv.getUint16(32,true),miniSize=1<<miniShift;
  const dirStart=dv.getInt32(48,true),miniCut=dv.getUint32(56,true);
  const miniFatStart=dv.getInt32(60,true),difatStart=dv.getInt32(68,true);
  const secOff=s=>(s+1)*secSize;
  const fatSectors=[];
  for(let i=0;i<109;i++){const s=dv.getInt32(76+i*4,true);if(s>=0)fatSectors.push(s)}
  let ds=difatStart,guard=0;
  while(ds>=0&&guard++<256&&secOff(ds)+secSize<=u8.length){
    const base=secOff(ds),cnt=secSize/4-1;
    for(let i=0;i<cnt;i++){const s=dv.getInt32(base+i*4,true);if(s>=0)fatSectors.push(s)}
    ds=dv.getInt32(base+cnt*4,true);
  }
  const fat=[];
  for(const fs of fatSectors){
    const base=secOff(fs);if(base+secSize>u8.length)continue;
    for(let i=0;i<secSize/4;i++)fat.push(dv.getInt32(base+i*4,true));
  }
  const readChain=(start,maxLen)=>{
    const chunks=[];let s=start,tot=0,g=0;
    while(s>=0&&s<fat.length&&g++<65536){
      const o=secOff(s);if(o+secSize>u8.length)break;
      const take=maxLen?Math.min(secSize,maxLen-tot):secSize;
      chunks.push(u8.subarray(o,o+take));tot+=take;if(maxLen&&tot>=maxLen)break;
      s=fat[s];
    }
    const res=new Uint8Array(tot);let p=0;for(const c of chunks){res.set(c,p);p+=c.length}return res;
  };
  const dirBytes=readChain(dirStart,0),ddv=new DataView(dirBytes.buffer,dirBytes.byteOffset,dirBytes.byteLength);
  let rootStart=-1,rootSize=0;const entries=[];
  for(let o=0;o+128<=dirBytes.length;o+=128){
    const nlen=ddv.getUint16(o+64,true),type=dirBytes[o+66];
    if(type===0||nlen<2||nlen>64)continue;
    const name=new TextDecoder('utf-16le').decode(dirBytes.subarray(o,o+nlen-2));
    const start=ddv.getInt32(o+116,true),size=ddv.getUint32(o+120,true);
    if(type===5){rootStart=start;rootSize=size}
    else if(type===2)entries.push({name,start,size});
  }
  const miniStream=rootStart>=0?readChain(rootStart,rootSize):new Uint8Array(0);
  const miniFatBytes=miniFatStart>=0?readChain(miniFatStart,0):new Uint8Array(0);
  const mfdv=new DataView(miniFatBytes.buffer,miniFatBytes.byteOffset,miniFatBytes.byteLength);
  const miniFat=[];for(let i=0;i+4<=miniFatBytes.length;i+=4)miniFat.push(mfdv.getInt32(i,true));
  const readMini=(start,size)=>{
    const res=new Uint8Array(size);let s=start,p=0,g=0;
    while(s>=0&&s<miniFat.length&&p<size&&g++<65536){
      const o=s*miniSize,take=Math.min(miniSize,size-p);
      if(o+take<=miniStream.length)res.set(miniStream.subarray(o,o+take),p);
      p+=take;s=miniFat[s];
    }
    return res;
  };
  const streams=new Map();
  for(const e of entries){
    if(!e.size)continue;
    streams.set(e.name,e.size<miniCut&&miniStream.length?readMini(e.start,e.size):readChain(e.start,e.size));
  }
  return streams;
}
function extractReadableRuns(u8){
  // Extract clean UTF-16LE and ASCII/GBK text paragraphs from legacy binary docs
  const paras=[],seen=new Set();
  const push=t=>{const c=t.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFD]/g,'').replace(/[ \t]+/g,' ').trim();if(c.length>=2&&/[\u4e00-\u9fffA-Za-z0-9]/.test(c)&&!seen.has(c)){seen.add(c);paras.push(c)}};
  // Scan UTF-16LE runs (Chinese + Unicode)
  let buf='';
  for(let i=0;i+1<u8.length;i+=2){
    const ch=u8[i]|(u8[i+1]<<8);
    if((ch>=0x4E00&&ch<=0x9FFF)||(ch>=0x3000&&ch<=0x303F)||(ch>=0xFF00&&ch<=0xFFEF)||(ch>=0x20&&ch<=0x7E)||ch===0x09||ch===0x0A||ch===0x0D){
      buf+=ch===0x0D?'\n':String.fromCharCode(ch);
    }else{
      if(buf.length>=4){buf.split('\n').forEach(push)}
      buf='';
    }
  }
  if(buf.length>=4)buf.split('\n').forEach(push);
  // If very little Unicode found, scan ASCII/Latin runs
  if(paras.join('').length<40){
    let ab='';
    for(let i=0;i<u8.length;i++){
      const b=u8[i];
      if((b>=0x20&&b<=0x7E)||b===0x09||b===0x0A||b===0x0D)ab+=b===0x0D?'\n':String.fromCharCode(b);
      else{if(ab.length>=6)ab.split('\n').forEach(push);ab=''}
    }
    if(ab.length>=6)ab.split('\n').forEach(push);
  }
  return paras.filter(p=>!/^(Root Entry|WordDocument|1Table|0Table|SummaryInformation|DocumentSummaryInformation|CompObj|Microsoft|Normal|Times New Roman|Arial|Calibri|宋体|黑体|微软雅黑)$/i.test(p));
}
async function renderLegacyOffice(ext,u8,name){
  const streams=parseOle2Streams(u8);
  const findStream=names=>{for(const k of streams.keys()){if(names.some(n=>k.toLowerCase()===n.toLowerCase()))return streams.get(k)}return null};
  const pptStream=findStream(['PowerPoint Document']);
  const xlsStream=findStream(['Workbook','Book']);
  const docStream=findStream(['WordDocument']);
  // Structured Outlook .msg email reader
  const msgSubj=findStream(['__substg1.0_0037001F','__substg1.0_0037001E']);
  if(ext==='msg'||msgSubj){
    const decProp=names=>{
      for(const k of streams.keys()){
        const kl=k.toLowerCase();
        for(const n of names){
          if(kl.endsWith(n.toLowerCase())){
            const b=streams.get(k);
            return kl.endsWith('001f')?new TextDecoder('utf-16le').decode(b).replace(/\0+$/,''):decodeText(b).replace(/\0+$/,'');
          }
        }
      }
      return '';
    };
    const subj=decProp(['0037001f','0037001e'])||stemOf(name);
    const from=decProp(['0c1a001f','0c1a001e','0042001f','0042001e']);
    const to=decProp(['0e04001f','0e04001e']);
    const cc=decProp(['0e03001f','0e03001e']);
    const bodyTxt=decProp(['1000001f','1000001e']);
    const bodyHtmlRaw=decProp(['1013001f','1013001e']);
    if(subj||bodyTxt||bodyHtmlRaw){
      const plain=bodyTxt||bodyHtmlRaw.replace(/<[^>]+>/g,' ');
      if(plain)enableSpeak(plain);
      const safeBody=bodyHtmlRaw?`<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 8px;padding:7px 11px;border:1px solid var(--border);border-radius:8px;background:var(--bg2);font-size:12px;color:var(--fg2)"><span id="msgRemoteHint">已默认拦截远程图片与追踪像素，保护隐私</span><button class="btn sm sub" id="msgRemoteBtn">显示远程图片</button></div><iframe id="msgHtmlFr" sandbox="" style="width:100%;min-height:60vh;border:1px solid var(--border);border-radius:10px;background:#fff" srcdoc="${esc(injectMailCsp(bodyHtmlRaw,false))}"></iframe>`:`<article class="prose">${bodyTxt.split(/\r?\n/).map(l=>`<p>${esc(l)}</p>`).join('')}</article>`;
      setAction('保存',[
        {name:'复制正文',fn:()=>copyTxt(plain)},
        {name:'存为 PDF / 打印',fn:()=>printHtml(subj,`<p><b>发件人：</b>${esc(from)}<br><b>收件人：</b>${esc(to)}</p><hr>${bodyHtmlRaw||esc(bodyTxt).replace(/\n/g,'<br>')}`)},
        {name:'导出 TXT',fn:()=>dlText(`主题: ${subj}\n发件人: ${from}\n收件人: ${to}\n\n${plain}`,stemOf(name)+'.txt')}
      ]);
      $('view').innerHTML=`<div class="card" style="padding:16px 18px;margin-bottom:14px"><h2 style="margin:0 0 8px;font-size:18px">${esc(subj)}</h2><div style="font-size:13px;color:var(--fg2);line-height:1.7">${from?`<div><b>发件人：</b>${esc(from)}</div>`:''}${to?`<div><b>收件人：</b>${esc(to)}</div>`:''}${cc?`<div><b>抄送：</b>${esc(cc)}</div>`:''}</div></div>${safeBody}`;
      if(bodyHtmlRaw){let _mr=false;const _mb=$('msgRemoteBtn');if(_mb)_mb.onclick=()=>{_mr=!_mr;const fr=$('msgHtmlFr');if(fr)fr.srcdoc=injectMailCsp(bodyHtmlRaw,_mr);_mb.textContent=_mr?'重新拦截远程图片':'显示远程图片';const h=$('msgRemoteHint');if(h)h.textContent=_mr?'已允许加载远程图片（注意隐私风险）':'已默认拦截远程图片与追踪像素，保护隐私'}};
      return;
    }
  }

  if(ext==='ppt'||ext==='pps'||pptStream){
    const raw=pptStream||u8,dv=new DataView(raw.buffer,raw.byteOffset,raw.byteLength);
    const slides=[[]];
    let p=0;
    while(p+8<=raw.length){
      const verInst=dv.getUint16(p,true),rType=dv.getUint16(p+2,true),rLen=dv.getUint32(p+4,true);
      const isContainer=(verInst&0x0F)===0x0F;
      if(rType===0x03EE&&slides[slides.length-1].length)slides.push([]);
      if(rType===0x0FA0&&p+8+rLen<=raw.length&&rLen<500000){
        const t=new TextDecoder('utf-16le').decode(raw.subarray(p+8,p+8+rLen)).replace(/\r/g,'\n').trim();
        if(t)slides[slides.length-1].push(t);
        p+=8+rLen;
      }else if(rType===0x0FA8&&p+8+rLen<=raw.length&&rLen<500000){
        const t=new TextDecoder('latin1').decode(raw.subarray(p+8,p+8+rLen)).replace(/\r/g,'\n').trim();
        if(t)slides[slides.length-1].push(t);
        p+=8+rLen;
      }else if(isContainer){p+=8}
      else{p+=8+(rLen<=raw.length-p-8?rLen:0);if(rLen===0&&!isContainer)p+=2}
    }
    const cleanSlides=slides.filter(s=>s.length);
    if(cleanSlides.length){
      const slideHtmls=cleanSlides.map((lines,i)=>{
        const title=lines[0]||'',rest=lines.slice(1);
        return`<div class="ppt-slide" style="background:#ffffff"><div class="ppt-el" style="left:7%;top:10%;width:86%;height:20%;font-size:24px;font-weight:700">${esc(title)}</div><div class="ppt-el" style="left:7%;top:32%;width:86%;height:60%;font-size:15px;overflow:auto">${rest.map(l=>`<p>${esc(l).replace(/\n/g,'<br>')}</p>`).join('')}</div><span class="ppt-num">${i+1} / ${cleanSlides.length}</span></div>`;
      });
      renderPptDeck(slideHtmls,cleanSlides.map((s,i)=>`--- 第 ${i+1} 页 ---\n`+s.join('\n')).join('\n\n'),name);
      return;
    }
  }

  if(ext==='xls'||ext==='et'||xlsStream){
    if(window.ProEngines&&typeof window.ProEngines.parseExcelWithSheetJS==='function'){
      const ok=await renderSheetJsWorkbook(u8,name);
      if(ok)return;
    }
    const raw=xlsStream||u8,dv=new DataView(raw.buffer,raw.byteOffset,raw.byteLength);
    const sst=[],rowsMap=new Map();
    let p=0;
    while(p+4<=raw.length){
      const rec=dv.getUint16(p,true),len=dv.getUint16(p+2,true);
      if(p+4+len>raw.length)break;
      const body=raw.subarray(p+4,p+4+len),bdv=new DataView(body.buffer,body.byteOffset,body.byteLength);
      if(rec===0x00FC&&len>=8){
        // SST Shared String Table (merge adjacent CONTINUE 0x003C records)
        const parts=[body];let np=p+4+len;
        while(np+4<=raw.length&&dv.getUint16(np,true)===0x003C){
          const clen=dv.getUint16(np+2,true);if(np+4+clen>raw.length)break;
          parts.push(raw.subarray(np+4,np+4+clen));np+=4+clen;
        }
        const tot=parts.reduce((a,b)=>a+b.length,0),all=new Uint8Array(tot);let o=0;for(const x of parts){all.set(x,o);o+=x.length}
        const adv=new DataView(all.buffer),cnt=Math.min(50000,adv.getUint32(4,true));let q=8;
        for(let i=0;i<cnt&&q+3<=all.length;i++){
          const cch=adv.getUint16(q,true),fl=all[q+2];q+=3;
          let rt=0,extSz=0;
          if(fl&8){if(q+2>all.length)break;rt=adv.getUint16(q,true);q+=2}
          if(fl&4){if(q+4>all.length)break;extSz=adv.getUint32(q,true);q+=4}
          const isU16=!!(fl&1),blen=cch*(isU16?2:1);
          if(q+blen>all.length)break;
          sst.push(isU16?new TextDecoder('utf-16le').decode(all.subarray(q,q+blen)):new TextDecoder('latin1').decode(all.subarray(q,q+blen)));
          q+=blen+rt*4+extSz;
        }
        p=np;continue;
      }else if(rec===0x00FD&&len>=10){
        const r=bdv.getUint16(0,true),c=bdv.getUint16(2,true),si=bdv.getUint32(6,true);
        if(!rowsMap.has(r))rowsMap.set(r,[]);rowsMap.get(r)[c]=sst[si]??'';
      }else if(rec===0x0203&&len>=14){
        const r=bdv.getUint16(0,true),c=bdv.getUint16(2,true),val=bdv.getFloat64(6,true);
        if(!rowsMap.has(r))rowsMap.set(r,[]);rowsMap.get(r)[c]=Number.isInteger(val)?String(val):val.toFixed(4).replace(/\.?0+$/,'');
      }else if(rec===0x027E&&len>=10){
        const r=bdv.getUint16(0,true),c=bdv.getUint16(2,true),rk=bdv.getUint32(6,true);
        let val=0;
        if(rk&2){val=rk>>2}else{const ab=new ArrayBuffer(8),av=new DataView(ab);av.setUint32(4,rk&0xFFFFFFFC,true);val=av.getFloat64(0,true)}
        if(rk&1)val/=100;
        if(!rowsMap.has(r))rowsMap.set(r,[]);rowsMap.get(r)[c]=Number.isInteger(val)?String(val):val.toFixed(4).replace(/\.?0+$/,'');
      }
      p+=4+len;
    }
    const rowKeys=[...rowsMap.keys()].sort((a,b)=>a-b).slice(0,5000);
    if(rowKeys.length||sst.length){
      const rows=rowKeys.length?rowKeys.map(r=>rowsMap.get(r)):sst.slice(0,2000).map(s=>[s]);
      const maxC=Math.min(50,Math.max(1,...rows.map(r=>r.length)));
      const tblHtml=`<table><tbody>${rows.map(r=>'<tr>'+Array.from({length:maxC},(_,c)=>`<td>${esc(r[c]??'')}</td>`).join('')+'</tr>').join('')}</tbody></table>`;
      setAction('保存',[
        {name:'导出 CSV',fn:()=>dlBlob(new Blob([toCsvStr(rows)],{type:'text/csv;charset=utf-8'}),stemOf(name)+'.csv')},
        {name:'存为 PDF / 打印',fn:()=>printHtml(name,tblHtml)},
        {name:'导出为图片 (.png)',fn:()=>exportViewAsPng($('view').querySelector('.tbl-wrap')||$('view'),stemOf(name)+'.png')}
      ]);
      $('view').innerHTML=`<div class="vbar"><div class="vbar-g"><span>旧版 Excel (.xls) · ${rows.length} 行 × ${maxC} 列</span></div><div class="vbar-g">${window.ProEngines?'<button class="btn sm sub" id="xlsProBtn">SheetJS 完整多表解析</button>':''}</div></div><div id="xlsStage"><div class="tbl-wrap">${tblHtml}</div></div>`;
      if($('xlsProBtn'))$('xlsProBtn').onclick=async()=>{
        try{
          const sheets=await window.ProEngines.parseExcelWithSheetJS(u8,Prog);Prog.hide();
          if(!sheets.length){toast('未发现工作表');return}
          let cur=0;
          const drawSheet=()=>{
            const sh=sheets[cur],mc=Math.min(60,Math.max(1,...sh.rows.map(r=>r.length)));
            const th=`<table><tbody>${sh.rows.map(r=>'<tr>'+Array.from({length:mc},(_,c)=>`<td>${esc(r[c]??'')}</td>`).join('')+'</tr>').join('')}</tbody></table>`;
            $('xlsStage').innerHTML=`<div class="vbar"><div class="vbar-g">${sheets.map((x,i)=>`<button class="btn sm sub${i===cur?' on':''}" data-sh="${i}">${esc(x.name)} (${x.rows.length})</button>`).join('')}</div><div class="vbar-g"><button class="btn sm pri" id="xlsToXlsx">转为 .xlsx</button></div></div><div class="tbl-wrap">${th}</div>`;
            $('xlsStage').querySelectorAll('[data-sh]').forEach(b=>b.onclick=()=>{cur=+b.dataset.sh;drawSheet()});
            $('xlsToXlsx').onclick=async()=>{const b=await window.ProEngines.exportRowsToXlsx(sh.rows,sh.name,Prog);Prog.hide();dlBlob(b,`${stemOf(name)}_${sh.name}.xlsx`)};
          };
          drawSheet();
        }catch(e){Prog.hide();toast('SheetJS 解析失败：'+e.message)}
      };
      return;
    }
  }

  const parseDocPieceTable=()=>{
    if(!docStream||docStream.length<512)return null;
    const wdv=new DataView(docStream.buffer,docStream.byteOffset,docStream.byteLength);
    if(wdv.getUint16(0,true)!==0xA5EC)return null; // Not Word 97-2003 FIB
    const flags=wdv.getUint16(10,true);
    const tblName=(flags&0x0200)?'1Table':'0Table';
    const tblStream=findStream([tblName,'1Table','0Table']);
    if(!tblStream||tblStream.length<16)return null;
    const fcClx=wdv.getUint32(0x01A2,true),lcbClx=wdv.getUint32(0x01A6,true);
    if(!lcbClx||fcClx+lcbClx>tblStream.length)return null;
    const clx=tblStream.subarray(fcClx,fcClx+lcbClx);
    let pos=0;
    while(pos<clx.length&&clx[pos]===0x01){
      if(pos+3>clx.length)return null;
      const cb=clx[pos+1]|(clx[pos+2]<<8);
      pos+=3+cb;
    }
    if(pos>=clx.length||clx[pos]!==0x02)return null;
    pos++;
    if(pos+4>clx.length)return null;
    const lcbPcd=new DataView(clx.buffer,clx.byteOffset+pos,4).getUint32(0,true);
    pos+=4;
    if(pos+lcbPcd>clx.length)return null;
    const n=Math.floor((lcbPcd-4)/12);
    if(n<=0||n>200000)return null;
    const pdv=new DataView(clx.buffer,clx.byteOffset+pos,lcbPcd);
    const u16Dec=new TextDecoder('utf-16le'),winDec=new TextDecoder('windows-1252');
    let rawText='';
    for(let i=0;i<n;i++){
      const cp0=pdv.getUint32(i*4,true),cp1=pdv.getUint32((i+1)*4,true);
      const len=cp1-cp0;if(len<=0||len>5000000)continue;
      const pcdOff=(n+1)*4+i*8;
      const fcRaw=pdv.getUint32(pcdOff+2,true);
      const isCompressed=!!(fcRaw&0x40000000);
      const fc=isCompressed?((fcRaw&0x3FFFFFFF)>>>1):(fcRaw&0x3FFFFFFF);
      const byteLen=isCompressed?len:len*2;
      if(fc+byteLen>docStream.length)continue;
      const slice=docStream.subarray(fc,fc+byteLen);
      rawText+=isCompressed?winDec.decode(slice):u16Dec.decode(slice);
    }
    // Truncate to main document text (ccpText at FIB offset 0x004C) if valid
    const ccpText=wdv.getUint32(0x004C,true);
    if(ccpText>0&&ccpText<=rawText.length)rawText=rawText.slice(0,ccpText);
    return rawText||null;
  };

  const docRawToHtml=raw=>{
    // Clean Word field codes: \x13 code \x14 display \x15
    let cleaned='',depth=0,inCode=false,codeBuf='',dispBuf='';
    for(let i=0;i<raw.length;i++){
      const ch=raw[i];
      if(ch==='\x13'){depth++;if(depth===1){inCode=true;codeBuf='';dispBuf=''}}
      else if(ch==='\x14'&&depth===1){inCode=false}
      else if(ch==='\x15'&&depth>0){
        depth--;
        if(depth===0){
          const hm=codeBuf.match(/HYPERLINK\s+"([^"]+)"/i);
          cleaned+=hm?`\uE010${hm[1]}\uE011${dispBuf||hm[1]}\uE012`:dispBuf;
          codeBuf='';dispBuf='';
        }
      }else if(depth>0){if(inCode)codeBuf+=ch;else dispBuf+=ch}
      else cleaned+=ch;
    }
    const fmtInline=s=>esc(s).replace(/\uE010([^\uE011]+)\uE011([^\uE012]*)\uE012/g,(_,u,t)=>`<a href="${u}" target="_blank" rel="noopener">${t}</a>`).replace(/\x0b/g,'<br>');
    // Reconstruct tables (\x07 = end of cell; \x07\x07 = end of row) and paragraphs (\r)
    const blocks=[],plainParts=[];
    let tblRows=[],curRow=[],curCell='',tblCount=0;
    const flushTbl=()=>{
      if(!tblRows.length)return;
      const maxC=Math.max(1,...tblRows.map(r=>r.length));
      const norm=tblRows.map(r=>Array.from({length:maxC},(_,i)=>r[i]??''));
      blocks.push(`<div class="tbl-wrap"><table class="tbl">${norm.map((r,ri)=>`<tr>${r.map(v=>ri===0?`<th>${fmtInline(v).replace(/\r/g,'<br>')}</th>`:`<td>${fmtInline(v).replace(/\r/g,'<br>')}</td>`).join('')}</tr>`).join('')}</table></div>`);
      plainParts.push(norm.map(r=>r.join('\t')).join('\n'));
      tblCount++;tblRows=[];
    };
    let i=0;
    while(i<cleaned.length){
      const ch=cleaned[i];
      if(ch==='\x07'){
        if(curCell===''&&curRow.length>0){
          // Second \x07 with empty cell = end of row
          tblRows.push(curRow);curRow=[];
        }else{
          curRow.push(curCell.replace(/^[\r\n]+|[\r\n]+$/g,'').trim());curCell='';
        }
      }else if(ch==='\r'||ch==='\x0c'){
        if(curRow.length>0){
          // Paragraph break inside a table cell
          curCell+='\r';
        }else{
          flushTbl();
          const line=curCell.replace(/[\x00-\x06\x08\x0E-\x1F]/g,'').trim();
          if(line){
            blocks.push(`<p>${fmtInline(line)}</p>`);
            plainParts.push(line.replace(/\uE010[^\uE011]+\uE011([^\uE012]*)\uE012/g,'$1'));
          }
          if(ch==='\x0c'&&blocks.length)blocks.push('<hr class="doc-hr">');
          curCell='';
        }
      }else if(ch>='\x20'||ch==='\t'||ch==='\x0b'||ch==='\uE010'||ch==='\uE011'||ch==='\uE012'){
        curCell+=ch;
      }
      i++;
    }
    if(curRow.length){if(curCell.trim())curRow.push(curCell.trim());tblRows.push(curRow);curCell=''}
    flushTbl();
    const tail=curCell.replace(/[\x00-\x06\x08\x0E-\x1F]/g,'').trim();
    if(tail){blocks.push(`<p>${fmtInline(tail)}</p>`);plainParts.push(tail)}
    return{html:blocks.join(''),plain:plainParts.join('\n\n'),paraCount:blocks.length,tblCount};
  };

  let docParsed=null;
  const rawDocStr=parseDocPieceTable();
  if(rawDocStr&&rawDocStr.trim().length>=2){
    const res=docRawToHtml(rawDocStr);
    if(res.html)docParsed=res;
  }
  const paras=docParsed?[]:extractReadableRuns(docStream||u8);
  const embImgs=extractEmbeddedImages(u8,24);
  if(docParsed||paras.length||embImgs.length){
    const fullTxt=docParsed?docParsed.plain:paras.join('\n\n');
    const bodyHtml=docParsed?docParsed.html:paras.map(p=>`<p>${esc(p)}</p>`).join('');
    const pCnt=docParsed?docParsed.paraCount:paras.length;
    const tCnt=docParsed?docParsed.tblCount:0;
    const imgUrls=embImgs.map(im=>({url:mkUrl(new Blob([im.bytes],{type:im.mime})),bytes:im.bytes,ext:im.ext,mime:im.mime}));
    const imgHtml=imgUrls.length?`<div class="ole-imgs">${imgUrls.map((im,i)=>`<img src="${im.url}" data-oleimg="${i}" title="点击单独预览/编辑">`).join('')}</div>`:'';
    if(fullTxt)enableSpeak(fullTxt);
    setAction('保存',[
      {name:'复制全文',fn:()=>copyTxt(fullTxt)},
      {name:'存为 PDF / 打印',fn:()=>printHtml(name,bodyHtml+imgHtml)},
      {name:'导出为图片 (.png)',fn:()=>exportViewAsPng($('view').querySelector('.prose')||$('view'),stemOf(name)+'.png')},
      {name:'导出 Word (.docx)',fn:()=>dlBlob(buildDocx(fullTxt.split('\n').filter(Boolean)),stemOf(name)+'.docx')},
      {name:'导出 TXT',fn:()=>dlBlob(new Blob([fullTxt],{type:'text/plain;charset=utf-8'}),stemOf(name)+'.txt')}
    ]);
    const label=ext==='wps'?'WPS 旧版文档':ext==='msg'?'Outlook 邮件 (.msg)':'旧版 Word 文档';
    const meta=`${pCnt} 块${tCnt?` · ${tCnt} 个表格`:''}${imgUrls.length?` · ${imgUrls.length} 张内嵌图`:''}`;
    const canHiDoc=!!(docStream&&ext!=='wps'&&ext!=='msg'&&window.ProEngines&&typeof window.ProEngines.renderDocHighFidelity==='function');
    const liteHtml=`<article class="prose">${bodyHtml}${imgHtml}</article>`;
    $('view').innerHTML=`<div class="vbar"><div class="vbar-g"><span>${label}（.${esc(ext||'ole2')} · ${meta}）</span></div><div class="vbar-g">${canHiDoc?'<button class="btn sm sub on" id="docHiBtn">完整排版</button><button class="btn sm sub" id="docLiteBtn">精简模式</button>':''}<button class="btn sm sub" id="oleHex">十六进制</button></div></div><div id="docStage">${liteHtml}</div>`;
    $('oleHex').onclick=()=>renderHex(S.file,u8);
    if(canHiDoc){
      const bindOleImgs=()=>$('view').querySelectorAll('[data-oleimg]').forEach(el=>el.onclick=()=>{
        const im=imgUrls[+el.dataset.oleimg];if(!im)return;
        S.stack.push({file:S.file,buf:S.buf,path:S.path});
        openFile(new File([im.bytes],`${stemOf(name)}_图${+el.dataset.oleimg+1}.${im.ext}`,{type:im.mime}),toOwnBuf(im.bytes),'',true);
      });
      const runHiDoc=()=>{
        $('docHiBtn')?.classList.add('on');$('docLiteBtn')?.classList.remove('on');
        window.ProEngines.renderDocHighFidelity(u8,$('docStage'),Prog).then(()=>{
          enableSpeak($('docStage')?.textContent||fullTxt);
        }).catch(()=>{
          Prog.hide();
          $('docHiBtn')?.classList.remove('on');$('docLiteBtn')?.classList.add('on');
          if($('docStage'))$('docStage').innerHTML=liteHtml;
          bindOleImgs();
        });
      };
      $('docHiBtn').onclick=runHiDoc;
      $('docLiteBtn').onclick=()=>{
        $('docLiteBtn')?.classList.add('on');$('docHiBtn')?.classList.remove('on');
        if($('docStage'))$('docStage').innerHTML=liteHtml;
        bindOleImgs();
      };
      runHiDoc();
    }
    $('view').querySelectorAll('[data-oleimg]').forEach(el=>el.onclick=()=>{
      const im=imgUrls[+el.dataset.oleimg];if(!im)return;
      S.stack.push({file:S.file,buf:S.buf,path:S.path});
      openFile(new File([im.bytes],`${stemOf(name)}_图${+el.dataset.oleimg+1}.${im.ext}`,{type:im.mime}),toOwnBuf(im.bytes),'',true);
    });
    return;
  }
  if(streams&&streams.size){
    const oleItems=[...streams.entries()].map(([k,v])=>({name:k,usize:v.length,data:v})).sort((a,b)=>a.name.localeCompare(b.name));
    renderArchiveTable(name,oleItems,async f=>f.data);
    const bar=document.createElement('div');
    bar.className='vbar';
    bar.innerHTML=`<div class="vbar-g"><span>OLE2 复合文档流浏览器（.${esc(ext||'ole2')} · ${oleItems.length} 个内部流）</span></div><div class="vbar-g"><button class="btn sm sub" id="oleRawHex">十六进制</button></div>`;
    $('view').prepend(bar);
    $('oleRawHex').onclick=()=>renderHex(S.file,u8);
    return;
  }
  renderHex(S.file,u8);
}


/* ==================== 13. EXTENDED OFFICE / MINDMAP / OFD / IWORK / CBZ / RAR+7Z ==================== */
async function renderSheetJsWorkbook(u8,name,zipObj=null,openId=S.openSeq){
  try{
    const sheets=await window.ProEngines.parseExcelWithSheetJS(u8,Prog);
    Prog.hide();
    if(openId!==S.openSeq)return true;
    if(!sheets||!sheets.length)return false;
    let cur=0;
    const drawSheet=()=>{
      const sh=sheets[cur];
      const rows=sh.rows||[];
      const maxC=Math.min(100,Math.max(1,...rows.slice(0,200).map(r=>r.length)));
      const norm=rows.map(r=>Array.from({length:maxC},(_,i)=>r[i]??''));
      const headers=norm.length?norm[0]:['(空工作表)'];
      const bodyRows=norm.length>1?norm.slice(1):[];
      const truncNote=sh.truncated?`<span style="color:var(--warn);font-size:11.5px" title="为保证流畅度已截取前 50,000 行">前 50,000 / 共 ${sh.totalRows.toLocaleString()} 行</span>`:'';
      const sSel=(sheets.length>1?`<select id="xSheet">${sheets.map((x,i)=>`<option value="${i}" ${i===cur?'selected':''}>${esc(x.name)} (${(x.totalRows??x.rows.length).toLocaleString()})</option>`).join('')}</select>`:'')+truncNote+(zipObj&&zipObj.ents?'<button class="btn sm sub" id="sheetZipBtn">包内文件</button>':'');
      renderTableData(headers,bodyRows,name,sSel);
      if($('xSheet'))$('xSheet').onchange=e=>{cur=+e.target.value;drawSheet()};
      if($('sheetZipBtn')&&zipObj)$('sheetZipBtn').onclick=()=>{
        S.stack.push({file:S.file,buf:S.buf,path:S.path});
        if(S.tabs[S.activeTab])S.tabs[S.activeTab].stack=S.stack.slice();
        syncBackBtn();
        $('barCenter').innerHTML='';document.querySelector('header.bar')?.classList.remove('has-center');
        renderArchiveTable(name,zipObj.ents.filter(x=>!x.dir),f=>zipObj.extract(f));
      };
    };
    drawSheet();
    return true;
  }catch{Prog.hide();return false}
}
function extractEmbeddedImages(u8,maxCount=24){
  const out=[];
  let i=0;
  while(i<u8.length-16&&out.length<maxCount){
    // PNG: 89 50 4E 47 0D 0A 1A 0A ... IEND AE 42 60 82
    if(u8[i]===0x89&&u8[i+1]===0x50&&u8[i+2]===0x4E&&u8[i+3]===0x47&&u8[i+4]===0x0D&&u8[i+5]===0x0A&&u8[i+6]===0x1A&&u8[i+7]===0x0A){
      let end=-1;
      for(let j=i+8;j<Math.min(u8.length-8,i+8*1024*1024);j++){
        if(u8[j]===0x49&&u8[j+1]===0x45&&u8[j+2]===0x4E&&u8[j+3]===0x44&&u8[j+4]===0xAE&&u8[j+5]===0x42&&u8[j+6]===0x60&&u8[j+7]===0x82){end=j+8;break}
      }
      if(end>i+2048){out.push({bytes:u8.slice(i,end),mime:'image/png',ext:'png'});i=end;continue}
    }
    // JPEG: FF D8 FF (E0|E1|E2|DB) ... FF D9
    if(u8[i]===0xFF&&u8[i+1]===0xD8&&u8[i+2]===0xFF&&(u8[i+3]===0xE0||u8[i+3]===0xE1||u8[i+3]===0xE2||u8[i+3]===0xDB)){
      let end=-1;
      for(let j=i+64;j<Math.min(u8.length-1,i+8*1024*1024);j++){
        if(u8[j]===0xFF&&u8[j+1]===0xD9){end=j+2;break}
      }
      if(end>i+2048){out.push({bytes:u8.slice(i,end),mime:'image/jpeg',ext:'jpg'});i=end;continue}
    }
    i++;
  }
  return out;
}

async function renderOfd(u8,name){
  let z;try{z=await parseZip(u8)}catch{renderUnknownBinary(u8,name);return}
  const pageFiles=z.ents.filter(e=>!e.dir&&/Pages\/.*Content\.xml$/i.test(e.name))
    .sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true}));
  const resImgs=z.ents.filter(e=>!e.dir&&/\.(png|jpe?g|webp|gif|bmp)$/i.test(e.name));
  const pages=[];
  for(const pf of pageFiles){
    const xml=new TextDecoder().decode(await z.extract(pf));
    const doc=new DOMParser().parseFromString(xml,'application/xml');
    const tcs=[...doc.getElementsByTagNameNS('*','TextCode')];
    const lines=[];let curY=null,curLine='';
    tcs.forEach(tc=>{
      const y=tc.getAttribute('Y')||tc.parentElement?.getAttribute('Boundary')?.split(/\s+/)[1]||'';
      const txt=tc.textContent||'';
      if(curY!==null&&y&&Math.abs(parseFloat(y)-parseFloat(curY))>2.2){
        if(curLine.trim())lines.push(curLine);curLine=txt;
      }else{curLine+=txt}
      if(y)curY=y;
    });
    if(curLine.trim())lines.push(curLine);
    pages.push(lines);
  }
  const imgUrls=[];
  for(const im of resImgs.slice(0,30)){
    const b=await z.extract(im),ext=extOf(im.name);
    imgUrls.push({name:im.name.split('/').pop(),url:mkUrl(new Blob([b],{type:'image/'+(ext==='jpg'?'jpeg':ext)})),bytes:b});
  }
  const fullText=pages.map((ls,i)=>`--- 第 ${i+1} 页 ---\n`+ls.join('\n')).join('\n\n');
  const html=(pages.length?pages.map((ls,i)=>`<div class="ofd-page"><div class="ofd-pg-hd">OFD 第 ${i+1} / ${pages.length} 页</div>${ls.length?ls.map(l=>`<p>${esc(l)}</p>`).join(''):'<p style="color:var(--fg3)">（此页无纯文本层，可能为印章/扫描图像）</p>'}</div>`).join(''):'<div class="card-note">未提取到 OFD 文本层</div>')
    +(imgUrls.length?`<div class="ofd-page"><div class="ofd-pg-hd">内嵌图像 / 印章资源（${imgUrls.length}）</div><div class="ole-imgs">${imgUrls.map((im,i)=>`<img src="${im.url}" data-ofdimg="${i}" title="${esc(im.name)}">`).join('')}</div></div>`:'');
  setAction('保存',[
    {name:'复制全文',fn:()=>copyTxt(fullText)},
    {name:'存为 PDF / 打印',fn:()=>printHtml(name,html)},
    {name:'导出为图片 (.png)',fn:()=>exportViewAsPng($('view'),stemOf(name)+'.png')},
    {name:'导出 TXT',fn:()=>dlText(fullText,stemOf(name)+'.txt')}
  ]);
  const show=idx=>{
    if(idx===0){
      $('view').innerHTML=html;
      if(fullText)enableSpeak(fullText);
      $('view').querySelectorAll('[data-ofdimg]').forEach(el=>el.onclick=()=>{
        const im=imgUrls[+el.dataset.ofdimg];if(!im)return;
        S.stack.push({file:S.file,buf:S.buf,path:S.path});
        openFile(new File([im.bytes],im.name,{type:'image/png'}),toOwnBuf(im.bytes),'',true);
      });
    }else{
      stopSpeak();$('speakBtn').classList.add('hidden');
      renderArchiveTable(name,z.ents.filter(x=>!x.dir),f=>z.extract(f));
    }
  };
  setCenterToggle(['内容','文件'],0,show);show(0);
}

async function renderIwork(ext,u8,name){
  let z;try{z=await parseZip(u8)}catch{renderUnknownBinary(u8,name);return}
  const pdfEnt=z.ents.find(e=>!e.dir&&/(?:^|\/)QuickLook\/Preview\.pdf$|(?:^|\/)preview\.pdf$/i.test(e.name));
  const imgEnt=z.ents.find(e=>!e.dir&&/(?:^|\/)(?:preview-web|preview|QuickLook\/Thumbnail)\.(?:jpe?g|png)$/i.test(e.name));
  if(pdfEnt){
    const pdfBytes=await z.extract(pdfEnt);
    toast(`已提取 Apple ${ext.toUpperCase()} 内置预览 PDF`);
    const pf=new File([pdfBytes],stemOf(name)+'_预览.pdf',{type:'application/pdf'});
    const showIwork=idx=>{
      if(idx===0)renderPdf(pf);
      else renderArchiveTable(name,z.ents.filter(x=>!x.dir),f=>z.extract(f));
    };
    setCenterToggle(['PDF 预览','包内文件'],0,showIwork);
    showIwork(0);
    return;
  }
  if(imgEnt){
    const imgBytes=await z.extract(imgEnt);
    const url=mkUrl(new Blob([imgBytes],{type:/\.png$/i.test(imgEnt.name)?'image/png':'image/jpeg'}));
    setAction('保存',[
      {name:'下载预览图',fn:()=>dlBlob(new Blob([imgBytes]),stemOf(name)+'_预览.jpg')},
      {name:'存为 PDF / 打印',fn:()=>printHtml(name,`<img src="${url}" style="max-width:100%">`)}
    ]);
    const show=idx=>{
      if(idx===0)$('view').innerHTML=`<div class="vbar"><div class="vbar-g"><span>Apple iWork (.${esc(ext)}) 内置预览</span></div></div><div style="text-align:center;padding:12px"><img src="${url}" style="max-width:100%;border-radius:8px;box-shadow:0 4px 20px rgba(0,0,0,.08)"></div>`;
      else renderArchiveTable(name,z.ents.filter(x=>!x.dir),f=>z.extract(f));
    };
    setCenterToggle(['预览','包内文件'],0,show);show(0);
    return;
  }
  toast(`此 .${ext} 未包含内置预览图，已展开包内文件`);
  renderArchiveTable(name,z.ents.filter(x=>!x.dir),f=>z.extract(f));
}

async function renderMindmap(ext,u8,name){
  const sheets=[];let xmindZip=null;
  if(ext==='xmind'){
    let z;try{z=await parseZip(u8);xmindZip=z}catch{renderUnknownBinary(u8,name);return}
    const cj=z.ents.find(e=>e.name==='content.json');
    const cx=z.ents.find(e=>e.name==='content.xml');
    if(cj){
      const arr=JSON.parse(new TextDecoder().decode(await z.extract(cj)));
      const mapTopic=t=>({title:t?.title||'(无标题)',children:(t?.children?.attached||[]).map(mapTopic)});
      (Array.isArray(arr)?arr:[arr]).forEach((sh,i)=>{if(sh?.rootTopic)sheets.push({title:sh.title||`画布 ${i+1}`,root:mapTopic(sh.rootTopic)})});
    }else if(cx){
      const doc=new DOMParser().parseFromString(new TextDecoder().decode(await z.extract(cx)),'application/xml');
      const mapXml=el=>{
        const titleEl=[...el.children].find(c=>c.localName==='title');
        const kidsEl=[...el.children].find(c=>c.localName==='children');
        const kids=[];
        if(kidsEl)[...kidsEl.children].forEach(ts=>{if(ts.localName==='topics')[...ts.children].forEach(tp=>{if(tp.localName==='topic')kids.push(mapXml(tp))})});
        return{title:titleEl?.textContent||'(无标题)',children:kids};
      };
      [...doc.getElementsByTagNameNS('*','sheet')].forEach((sh,i)=>{
        const rt=[...sh.children].find(c=>c.localName==='topic');
        const st=[...sh.children].find(c=>c.localName==='title')?.textContent||`画布 ${i+1}`;
        if(rt)sheets.push({title:st,root:mapXml(rt)});
      });
    }
  }else{
    const xml=decodeText(u8);
    const doc=new DOMParser().parseFromString(xml,'application/xml');
    const mapMm=el=>({title:el.getAttribute('TEXT')||'(无标题)',children:[...el.children].filter(c=>c.tagName==='node').map(mapMm)});
    const root=doc.querySelector('map > node')||doc.querySelector('node');
    if(root)sheets.push({title:stemOf(name),root:mapMm(root)});
  }
  if(!sheets.length){renderUnknownBinary(u8,name);return}
  let cur=0;
  const toMd=(node,depth=0)=>{
    const line=depth===0?`# ${node.title}`:`${'  '.repeat(depth-1)}- ${node.title}`;
    return [line,...(node.children||[]).map(c=>toMd(c,depth+1))].join('\n');
  };
  const renderNode=(node,isRoot=false)=>{
    const hasKids=node.children&&node.children.length>0;
    return`<div class="mm-node${isRoot?' mm-root':''}"><div class="mm-head" data-mmtog>${hasKids?'<span class="mm-tog">▾</span>':''}<span>${esc(node.title)}</span></div>${hasKids?`<div class="mm-kids">${node.children.map(c=>renderNode(c,false)).join('')}</div>`:''}</div>`;
  };
  const draw=()=>{
    const sh=sheets[cur],mdTxt=toMd(sh.root,0);
    setAction('保存',[
      {name:'导出 Markdown 大纲 (.md)',fn:()=>dlText(mdTxt,stemOf(name)+'.md')},
      {name:'复制大纲文本',fn:()=>copyTxt(mdTxt)},
      {name:'存为 PDF / 打印',fn:()=>printHtml(name,$('mmTree')?.outerHTML||'')},
      {name:'导出为图片 (.png)',fn:()=>exportViewAsPng($('mmTree')||$('view'),stemOf(name)+'.png')}
    ]);
    $('view').innerHTML=`<div class="vbar"><div class="vbar-g">${sheets.length>1?sheets.map((x,i)=>`<button class="btn sm sub${i===cur?' on':''}" data-mmsh="${i}">${esc(x.title)}</button>`).join(''):`<span>思维导图 · ${esc(sh.title)}</span>`}</div><div class="vbar-g"><button class="btn sm sub" id="mmExp">全部展开</button><button class="btn sm sub" id="mmCol">全部折叠</button></div></div><div class="mm-tree" id="mmTree">${renderNode(sh.root,true)}</div>`;
    $('view').querySelectorAll('[data-mmsh]').forEach(b=>b.onclick=()=>{cur=+b.dataset.mmsh;draw()});
    $('view').querySelectorAll('[data-mmtog]').forEach(h=>h.onclick=()=>{
      const k=h.nextElementSibling;if(!k)return;
      const c=k.classList.toggle('collapsed');
      const t=h.querySelector('.mm-tog');if(t)t.textContent=c?'▸':'▾';
    });
    $('mmExp').onclick=()=>{$('mmTree').querySelectorAll('.mm-kids').forEach(k=>k.classList.remove('collapsed'));$('mmTree').querySelectorAll('.mm-tog').forEach(t=>t.textContent='▾')};
    $('mmCol').onclick=()=>{$('mmTree').querySelectorAll('.mm-node:not(.mm-root) > .mm-kids').forEach(k=>k.classList.add('collapsed'));$('mmTree').querySelectorAll('.mm-node:not(.mm-root) > .mm-head .mm-tog').forEach(t=>t.textContent='▸')};
  };
  if(xmindZip&&xmindZip.ents){
    setCenterToggle(['思维导图','包内文件'],0,idx=>{
      if(idx===0)draw();
      else renderArchiveTable(name,xmindZip.ents.filter(x=>!x.dir),f=>xmindZip.extract(f));
    });
  }
  draw();
}

async function renderCbz(u8,name){
  let z;try{z=await parseZip(u8)}catch{renderUnknownBinary(u8,name);return}
  const imgs=z.ents.filter(e=>!e.dir&&/\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(e.name)&&!/^__MACOSX\//.test(e.name))
    .sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true}));
  if(!imgs.length){renderArchiveTable(name,z.ents.filter(x=>!x.dir),f=>z.extract(f));return}
  let widthPct=86;
  const urls=[];
  Prog.show(`正在展开漫画 ${imgs.length} 页...`,-1);
  for(const im of imgs){
    const b=await z.extract(im),ext=extOf(im.name);
    urls.push({name:im.name.split('/').pop(),url:mkUrl(new Blob([b],{type:'image/'+(ext==='jpg'?'jpeg':ext)})),bytes:b});
  }
  Prog.hide();
  setAction('保存',[
    {name:'转到批量图板（合并 PDF / 导出）',fn:()=>{const fs=urls.map(x=>new File([x.bytes],x.name,{type:'image/jpeg'}));renderPhotoBoard(fs)}},
    {name:'存为 PDF / 打印',fn:()=>print()}
  ]);
  const show=idx=>{
    if(idx===0){
      $('view').innerHTML=`<div class="vbar"><div class="vbar-g"><span>漫画阅读 · 共 ${urls.length} 页</span></div><div class="vbar-g"><span style="font-size:12px;color:var(--fg2)">宽度</span><input type="range" id="cbzW" min="40" max="100" value="${widthPct}" style="width:110px"></div></div><div class="cbz-wrap" id="cbzWrap">${urls.map((u,i)=>`<img src="${u.url}" loading="lazy" alt="第 ${i+1} 页" style="width:${widthPct}%">`).join('')}</div>`;
      $('cbzW').oninput=e=>{widthPct=+e.target.value;$('cbzWrap').querySelectorAll('img').forEach(img=>img.style.width=widthPct+'%')};
    }else{
      renderArchiveTable(name,z.ents.filter(x=>!x.dir),f=>z.extract(f));
    }
  };
  setCenterToggle(['连页阅读','包内文件'],0,show);show(0);
}

async function renderProArchive(file,u8,name){
  const loader=window.ProEngines?.openArchiveLazy||window.ProEngines?.extractArchive;
  if(typeof loader!=='function'){
    toast('当前环境未加载解压组件，已切换底层检视');renderHex(file,u8);return;
  }
  let pwd='';
  for(let attempt=0;attempt<4;attempt++){
    try{
      const items=await loader(file,Prog,pwd);
      Prog.hide();
      if(!items.length){$('view').innerHTML='<div class="card-note">压缩包为空或无可读文件</div>';return}
      renderArchiveTable(name,items,async f=>typeof f.extractBytes==='function'?await f.extractBytes():new Uint8Array(await f.file.arrayBuffer()));
      return;
    }catch(e){
      Prog.hide();
      const needPwd=!!(e?.needPassword||/pass|encrypt|密码/i.test(String(e?.message||'')));
      if(needPwd&&attempt<3){
        const p=await askModalInput({title:'加密压缩包',msg:attempt===0?'该压缩包已加密，请输入解压密码：':'密码不正确，请重新输入解压密码：',placeholder:'输入解压密码...',okText:'解锁解压',isPassword:true});
        if(p===null){toast('已取消输入密码，切换底层检视');renderHex(file,u8);return}
        pwd=p;
        continue;
      }
      toast(e?.message||'解压失败');
      renderHex(file,u8);
      return;
    }
  }
}


function renderMobi(u8,name){
  try{
    const dv=new DataView(u8.buffer,u8.byteOffset,u8.byteLength);
    const title=new TextDecoder('utf-8').decode(u8.subarray(0,32)).replace(/\0+$/,'').trim()||stemOf(name);
    const numRecs=dv.getUint16(76,false);
    const offs=[];
    for(let i=0;i<numRecs;i++)offs.push(dv.getUint32(78+i*8,false));
    offs.push(u8.length);
    const r0=u8.subarray(offs[0],offs[1]);
    const r0dv=new DataView(r0.buffer,r0.byteOffset,r0.byteLength);
    const comp=r0dv.getUint16(0,false),textRecs=Math.min(numRecs-1,r0dv.getUint16(8,false));
    const encCode=r0.length>=32?r0dv.getUint32(28,false):65001;
    const dec=new TextDecoder(encCode===1252?'windows-1252':'utf-8');
    const lz77=buf=>{
      const out=[];let i=0;
      while(i<buf.length){
        const c=buf[i++];
        if(c===0)out.push(0);
        else if(c<=8){for(let j=0;j<c&&i<buf.length;j++)out.push(buf[i++])}
        else if(c<=0x7F)out.push(c);
        else if(c>=0xC0){out.push(0x20,c^0x80)}
        else if(i<buf.length){
          const pair=(c<<8)|buf[i++],dist=(pair>>3)&0x7FF,len=(pair&7)+3;
          for(let j=0;j<len;j++){const idx=out.length-dist;out.push(idx>=0?out[idx]:0x20)}
        }
      }
      return new Uint8Array(out);
    };
    const chunks=[];
    for(let i=1;i<=textRecs&&i<offs.length-1;i++){
      const rec=u8.subarray(offs[i],offs[i+1]);
      chunks.push(comp===2?lz77(rec):rec);
    }
    const tot=chunks.reduce((a,b)=>a+b.length,0),all=new Uint8Array(tot);let p=0;
    for(const c of chunks){all.set(c,p);p+=c.length}
    const htmlStr=dec.decode(all);
    const doc=new DOMParser().parseFromString(htmlStr,'text/html');
    const plain=(doc.body?.textContent||'').replace(/\n{3,}/g,'\n\n').trim();
    if(!plain){renderHex(S.file,u8);return}
    enableSpeak(plain);
    const parasHtml=plain.split(/\n+/).slice(0,5000).map(l=>`<p>${esc(l)}</p>`).join('');
    setAction('保存',[
      {name:'存为 TXT 电子书',sub:'.txt',fn:()=>dlText(plain,stemOf(name)+'.txt')},
      {name:'存为 PDF / 打印',fn:()=>printHtml(title,parasHtml)},
      {name:'复制全文',fn:()=>copyTxt(plain)}
    ]);
    $('view').innerHTML=`<div class="vbar"><div class="vbar-g"><span>Kindle 电子书 · ${esc(title)} · ${plain.length.toLocaleString()} 字</span></div></div><article class="prose">${parasHtml}</article>`;
  }catch{renderHex(S.file,u8)}
}


function renderFb2(txt,name){
  try{
    const doc=new DOMParser().parseFromString(txt,'text/xml');
    if(doc.querySelector('parsererror'))throw new Error('XML 解析失败');
    const bins={};
    doc.querySelectorAll('binary').forEach(b=>{
      const id=b.getAttribute('id'),ct=b.getAttribute('content-type')||'image/jpeg';
      if(id)bins[id]=`data:${ct};base64,${(b.textContent||'').replace(/\s+/g,'')}`;
    });
    const title=doc.querySelector('title-info book-title')?.textContent?.trim()||stemOf(name);
    const author=[...doc.querySelectorAll('title-info author')].map(a=>[a.querySelector('first-name')?.textContent,a.querySelector('last-name')?.textContent].filter(Boolean).join(' ')).filter(Boolean).join(', ');
    const coverRef=doc.querySelector('title-info coverpage image')?.getAttribute('l:href')||doc.querySelector('title-info coverpage image')?.getAttribute('xlink:href')||'';
    const coverSrc=coverRef?bins[coverRef.replace(/^#/,'')]:'';
    const parts=[];const plainParts=[title];
    if(coverSrc)parts.push(`<p style="text-align:center"><img src="${coverSrc}" style="max-height:320px;border-radius:8px"></p>`);
    parts.push(`<h1>${esc(title)}</h1>${author?`<p style="color:var(--fg2)">${esc(author)}</p>`:''}`);
    const body=doc.querySelector('body');
    const walk=node=>{
      for(const ch of node.children){
        const tag=ch.localName;
        if(tag==='section'){walk(ch)}
        else if(tag==='title'){const t=ch.textContent.trim();if(t){parts.push(`<h2>${esc(t)}</h2>`);plainParts.push('\n'+t)}}
        else if(tag==='subtitle'){const t=ch.textContent.trim();if(t){parts.push(`<h3>${esc(t)}</h3>`);plainParts.push(t)}}
        else if(tag==='p'||tag==='v'){const t=ch.textContent.trim();if(t){parts.push(`<p>${esc(t)}</p>`);plainParts.push(t)}}
        else if(tag==='cite'||tag==='epigraph'||tag==='poem'||tag==='stanza'){walk(ch)}
        else if(tag==='image'){const ref=ch.getAttribute('l:href')||ch.getAttribute('xlink:href')||'';const src=bins[ref.replace(/^#/,'')];if(src)parts.push(`<p><img src="${src}" style="max-width:100%;border-radius:6px"></p>`)}
      }
    };
    if(body)walk(body);
    const plain=plainParts.join('\n\n'),html=parts.join('');
    enableSpeak(plain);
    setAction('保存',[
      {name:'复制全文',fn:()=>copyTxt(plain)},
      {name:'存为 PDF / 打印',fn:()=>printHtml(title,html)},
      {name:'导出 Word (.docx)',fn:()=>dlBlob(buildDocx(plain.split('\n').filter(Boolean)),stemOf(name)+'.docx')},
      {name:'导出 TXT',fn:()=>dlText(plain,stemOf(name)+'.txt')}
    ]);
    const show=idx=>{if(idx===0)$('view').innerHTML=`<article class="prose">${html}</article>`;else renderCode(txt,'xml')};
    setCenterToggle(['阅读','源码'],0,show);show(0);
  }catch(err){
    renderXml(txt);
  }
}

function renderDeb(u8,name){
  try{
    const dec=new TextDecoder('latin1');
    if(u8.length<8||dec.decode(u8.subarray(0,8))!=='!<arch>\n')throw new Error('无效 ar 头部');
    const items=[];let p=8;
    while(p+60<=u8.length){
      const fname=dec.decode(u8.subarray(p,p+16)).trim().replace(/\/$/,'');
      const sz=parseInt(dec.decode(u8.subarray(p+48,p+58)).trim(),10);
      if(!Number.isFinite(sz)||sz<0||p+60+sz>u8.length)break;
      const data=u8.subarray(p+60,p+60+sz);
      items.push({name:fname||`entry_${items.length}`,usize:sz,data});
      p+=60+sz+(sz%2);
    }
    if(!items.length)throw new Error('包内无条目');
    renderArchiveTable(name,items,async f=>f.data);
    const bar=document.createElement('div');
    bar.className='vbar';
    bar.innerHTML=`<div class="vbar-g"><span>Debian 软件包 (.deb / Unix ar) · ${items.length} 个成员（点击可继续钻取内部 tar 包）</span></div>`;
    $('view').prepend(bar);
  }catch(err){
    toast('DEB 解析失败：'+(err?.message||''));
    renderHex(S.file,u8);
  }
}


const readU64LE=(dv,o)=>typeof dv.getBigUint64==='function'?Number(dv.getBigUint64(o,true)):(dv.getUint32(o,true)+dv.getUint32(o+4,true)*0x100000000);
async function renderLargeZip(file,name){
  try{
    const tailLen=Math.min(file.size,65557);
    const tailStart=file.size-tailLen;
    const tail=new Uint8Array(await file.slice(tailStart,file.size).arrayBuffer());
    const tdv=new DataView(tail.buffer);
    let eocd=-1;
    for(let i=tail.length-22;i>=0;i--){
      if(tdv.getUint32(i,true)===0x06054b50){eocd=i;break}
    }
    if(eocd<0)throw new Error('未找到 ZIP 目录索引（文件可能已损坏）');
    let cdSize=tdv.getUint32(eocd+12,true),cdOff=tdv.getUint32(eocd+16,true);
    // Support > 4 GB ZIP64 archives via ZIP64 EOCD Locator (0x07064b50) + ZIP64 EOCD (0x06064b50)
    if(cdOff===0xFFFFFFFF||cdSize===0xFFFFFFFF){
      let locPos=-1;
      for(let i=eocd-20;i>=0;i--){
        if(tdv.getUint32(i,true)===0x07064b50){locPos=i;break}
      }
      if(locPos<0)throw new Error('ZIP64 定位器缺失，切换底层检视');
      const z64Off=readU64LE(tdv,locPos+8);
      if(!Number.isSafeInteger(z64Off)||z64Off+56>file.size)throw new Error('ZIP64 偏移越界');
      const z64=new Uint8Array(await file.slice(z64Off,z64Off+56).arrayBuffer());
      const zv=new DataView(z64.buffer);
      if(zv.getUint32(0,true)!==0x06064b50)throw new Error('ZIP64 目录头签名无效');
      cdSize=readU64LE(zv,40);
      cdOff=readU64LE(zv,48);
    }
    if(!Number.isSafeInteger(cdOff)||!Number.isSafeInteger(cdSize)||cdSize>128*1024*1024||cdOff+cdSize>file.size){
      throw new Error('ZIP 目录索引过大或越界，切换底层检视');
    }
    const cd=new Uint8Array(await file.slice(cdOff,cdOff+cdSize).arrayBuffer());
    const cdv=new DataView(cd.buffer);
    const ents=[];let p=0;
    while(p+46<=cd.length&&cdv.getUint32(p,true)===0x02014b50){
      const flags=cdv.getUint16(p+8,true),method=cdv.getUint16(p+10,true);
      let csize=cdv.getUint32(p+20,true),usize=cdv.getUint32(p+24,true);
      const nlen=cdv.getUint16(p+28,true),elen=cdv.getUint16(p+30,true),clen=cdv.getUint16(p+32,true);
      let lhoff=cdv.getUint32(p+42,true);
      const fn=decodeZipEntryName(cd,p+46,nlen,elen,flags);
      // Parse ZIP64 extra field (0x0001) when any 32-bit field is 0xFFFFFFFF
      if(elen>0&&(usize===0xFFFFFFFF||csize===0xFFFFFFFF||lhoff===0xFFFFFFFF)){
        let ep=p+46+nlen,eEnd=Math.min(cd.length,ep+elen);
        while(ep+4<=eEnd){
          const eid=cdv.getUint16(ep,true),esz=cdv.getUint16(ep+2,true);
          if(eid===0x0001){
            let q=ep+4;
            if(usize===0xFFFFFFFF&&q+8<=ep+4+esz){usize=readU64LE(cdv,q);q+=8}
            if(csize===0xFFFFFFFF&&q+8<=ep+4+esz){csize=readU64LE(cdv,q);q+=8}
            if(lhoff===0xFFFFFFFF&&q+8<=ep+4+esz){lhoff=readU64LE(cdv,q);q+=8}
            break;
          }
          ep+=4+esz;
        }
      }
      if(!fn.endsWith('/'))ents.push({name:fn,usize,csize,method,flags,lhoff});
      p+=46+nlen+elen+clen;
    }
    if(!ents.length)throw new Error('ZIP 包内无文件');
    const extractOne=async f=>{
      if(f.flags&1)throw new Error('该条目已加密，建议用小包模式解锁');
      if(f.usize>256*1024*1024)throw new Error(`该条目达 ${fmtSize(f.usize)}，为防浏览器内存溢出已拦截直接解压`);
      const lfh=new Uint8Array(await file.slice(f.lhoff,f.lhoff+30).arrayBuffer());
      const ldv=new DataView(lfh.buffer);
      const dataOff=f.lhoff+30+ldv.getUint16(26,true)+ldv.getUint16(28,true);
      const rawSlice=file.slice(dataOff,dataOff+f.csize);
      if(f.method===0)return new Uint8Array(await rawSlice.arrayBuffer());
      if(f.method===8){
        if(typeof DecompressionStream==='function'){
          try{const ds=new DecompressionStream('deflate-raw');return new Uint8Array(await new Response(rawSlice.stream().pipeThrough(ds)).arrayBuffer())}catch{}
        }
        return decompressPureJs(new Uint8Array(await rawSlice.arrayBuffer()),'deflate-raw');
      }
      throw new Error('不支持的 ZIP 压缩方式: '+f.method);
    };
    renderArchiveTable(name,ents,extractOne);
    const bar=document.createElement('div');
    bar.className='vbar';
    bar.innerHTML=`<div class="vbar-g"><span>大文件 ZIP 目录（按需读取） · ${fmtSize(file.size)} · 共 ${ents.length} 个文件（仅读取 ${fmtSize(cdSize)} 索引，点击按需解压单个文件）</span></div>`;
    $('view').prepend(bar);
  }catch(err){
    toast('大文件 ZIP 索引失败：'+(err?.message||''));
    renderHex(file);
  }
}


Object.assign(VP, {
  isEncryptedOle2Office, renderEncryptedOfficeNotice, inflateRawJs, decompressPureJs, gunzip,
  decodeArchiveBytesStr, decodeZipEntryName, isArchiveJunkName, parseZip, parseTar, renderArchiveTable,
  renderZip, renderTar, renderTarGz, renderGz, normZipPath, renderOffice, renderPptDeck, parseOle2Streams,
  extractReadableRuns, renderLegacyOffice, renderSheetJsWorkbook, extractEmbeddedImages, renderOfd,
  renderIwork, renderMindmap, renderCbz, renderProArchive, renderMobi, renderFb2, renderDeb,
  renderLargeZip, readU64LE
});
})();
