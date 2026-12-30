/* ==========================================================================
   Preview · app.js
   Master Magic-Bytes Sniffer, Format Router, Global Shortcuts & PWA Entry
   ========================================================================== */
(() => {
'use strict';
const VP = window.VP = window.VP || {};
const {
  $, Prog, RecDB, S, applyResolvedTheme, clearUrls, closeFind, closeMenus, decodeText, exitAnyFullscreen,
  extOf, extractRawPreviewJpeg, fmtSize, gunzip, hideSide, isAudFile, isEncryptedOle2Office,
  isImeEvent, isImgName, isRawName, isVidFile, loadDirList, openCmdPalette, openFind, openKbdModal,
  parseBinaryPlist, registerTab, render3D, renderBibtex, renderBplist, renderCbz, renderCode,
  renderConfig, renderCsv, renderCsvStreamingFile, renderDeb, renderDxf, renderEml, renderEncryptedOfficeNotice,
  renderFb2, renderFont, renderGeo, renderGz, renderHar, renderHex, renderHtml, renderIcs, renderImage,
  renderIpynb, renderIwork, renderJson, renderJwt, renderLargeText, renderLargeZip, renderLatex,
  renderLegacyOffice, renderLog, renderMarkdown, renderMedia, renderMediaBoard, renderMermaid,
  renderMhtml, renderMidi, renderMindmap, renderMobi, renderMvEnc, renderNpy, renderOfd, renderOffice,
  renderParquet, renderPcap, renderPdfBoard, renderPem, renderPhotoBoard, renderPqEnc, renderProArchive,
  renderPsd, renderRtf, renderSafetensors, renderSafetensorsFile, renderSqlite, renderStructuredText,
  renderSubtitles, renderTar, renderTarGz, renderTorrent, renderTwoFileDiff, renderUnifiedDiff,
  renderVcf, renderWebShortcut, renderXml, renderZip, setHeader, stemOf, stopCam, switchToTab,
  switchUniversalViewMode, syncBackBtn, tickUI, toast, xmlEsc
} = VP;

document.addEventListener('keydown',e=>{
  if(isImeEvent(e))return;
  const inEdit=!!(e.target&&typeof e.target.matches==='function'&&e.target?.matches?.('input,textarea,[contenteditable]'));
  const mod=e.metaKey||e.ctrlKey;
  if(e.key==='Escape'){if(document.querySelector('.pseudo-fs')){exitAnyFullscreen();return}if(document.body.classList.contains('focus-mode')){document.body.classList.remove('focus-mode');return}closeMenus();stopCam();document.querySelectorAll('.modal-bg.open').forEach(m=>m.classList.remove('open'));if($('findBar')?.classList.contains('open'))closeFind();return}
  if(mod&&e.key.toLowerCase()==='k'){e.preventDefault();openCmdPalette();return}
  if(mod&&e.key.toLowerCase()==='f'&&S.file){e.preventDefault();openFind();return}
  if(mod&&e.key.toLowerCase()==='o'){e.preventDefault();$('fileIn').click();return}
  if(mod&&e.key.toLowerCase()==='s'){
    if($('cEdSave')){e.preventDefault();$('cEdSave').click();return}
    if($('mdSave')){e.preventDefault();$('mdSave').click();return}
  }
  if(mod&&e.key.toLowerCase()==='z'&&!inEdit&&$('eundo')&&!$('eundo').classList.contains('hidden')){e.preventDefault();$('eundo').click();return}
  if(e.altKey&&(e.key==='ArrowLeft'||e.key==='ArrowRight')&&S.dirFiles.length>1){
    const idx=S.dirFiles.findIndex(x=>x.file===S.file);
    if(idx>=0){
      e.preventDefault();
      const nx=(idx+(e.key==='ArrowRight'?1:-1)+S.dirFiles.length)%S.dirFiles.length;
      openFile(S.dirFiles[nx].file,null,S.dirFiles[nx].path);
      return;
    }
  }
  if(!inEdit&&!mod&&!e.altKey&&(e.key==='ArrowLeft'||e.key==='ArrowRight')&&$('ipanel')){
    const board=S.stack.length&&S.stack[S.stack.length-1]?.board;
    const pool=board||S.dirFiles.filter(x=>x.file.type.startsWith('image/')||isImgName(x.file.name)).map(x=>x.file);
    if(pool&&pool.length>1){
      const idx=pool.indexOf(S.file);
      if(idx>=0){e.preventDefault();const nx=(idx+(e.key==='ArrowRight'?1:-1)+pool.length)%pool.length;openFile(pool[nx],null,pool[nx].name,!!board);return}
    }
  }
  const med=$('med');
  if(med&&!inEdit&&!mod&&!e.altKey){
    if(e.key===' '){e.preventDefault();if(med.paused)med.play().catch(()=>{});else med.pause();return}
    if(e.key==='ArrowLeft'){e.preventDefault();med.currentTime=Math.max(0,med.currentTime-5);return}
    if(e.key==='ArrowRight'){e.preventDefault();med.currentTime=Math.min(med.duration||1e9,med.currentTime+5);return}
  }
});

/* Multi-File & Photo Board Router */
async function handleFiles(fs){
  if(!fs.length)return;
  if(fs.length===1){openFile(fs[0]);return}
  if(fs.every(f=>f.type.startsWith('image/')||isImgName(f.name))){renderPhotoBoard(fs);return}
  if(fs.every(f=>extOf(f.name)==='pdf'||f.type==='application/pdf')){renderPdfBoard(fs);return}
  if(fs.every(isAudFile)){renderMediaBoard(fs,'audio');return}
  if(fs.every(isVidFile)){renderMediaBoard(fs,'video');return}
  if(fs.length===2&&fs.every(f=>f.size<=8*1024*1024&&!f.type.startsWith('image/')&&!f.type.startsWith('video/')&&!f.type.startsWith('audio/'))){
    const [b1,b2]=await Promise.all([fs[0].arrayBuffer(),fs[1].arrayBuffer()]);
    const u1=new Uint8Array(b1),u2=new Uint8Array(b2);
    if(isLikelyText(u1)&&isLikelyText(u2)){await renderTwoFileDiff(fs[0].name,decodeText(u1),fs[1].name,decodeText(u2));return}
  }
  loadDirList(fs.map(f=>({path:f.name,file:f})));
}

$('fileIn').onchange=e=>{handleFiles([...e.target.files]);e.target.value=''};
$('dirIn').onchange=e=>{const fs=[...e.target.files].filter(f=>!/(^|\/)\.DS_Store$/i.test(f.webkitRelativePath||f.name)).map(f=>({path:f.webkitRelativePath||f.name,file:f}));if(!fs.length){e.target.value='';return}if(fs.length>1&&fs.every(x=>x.file.type.startsWith('image/')||isImgName(x.file.name))){renderPhotoBoard(fs.map(x=>x.file))}else if(fs.length>1&&fs.every(x=>extOf(x.file.name)==='pdf'||x.file.type==='application/pdf')){renderPdfBoard(fs.map(x=>x.file))}else{loadDirList(fs)}e.target.value=''};

/* Drag & Drop */
let dragC=0;
const isFileDrag=e=>Array.from(e.dataTransfer?.types||[]).includes('Files');
document.addEventListener('dragenter',e=>{if(!isFileDrag(e))return;e.preventDefault();dragC++;const ob=$('ov')?.querySelector('.ov-box');if(ob)ob.textContent=S.file?'松开以在新标签页打开':'松开以打开';$('ov').classList.add('show')});
document.addEventListener('dragover',e=>{if(!isFileDrag(e))return;e.preventDefault()});
document.addEventListener('dragleave',e=>{if(!isFileDrag(e))return;if(--dragC<=0){dragC=0;$('ov').classList.remove('show')}});
document.addEventListener('drop',async e=>{
  if(!isFileDrag(e))return;
  e.preventDefault();dragC=0;$('ov').classList.remove('show');
  const items=[...(e.dataTransfer.items||[])],entries=items.map(i=>i.webkitGetAsEntry?.()).filter(Boolean);
  if(entries.some(en=>en.isDirectory)){
    const out=[];Prog.show('正在扫描文件夹...',-1);
    async function walk(en,pre=''){
      if(en.isFile){const f=await new Promise(r=>en.file(r));out.push({path:pre+en.name,file:f});if(out.length%25===0){Prog.update(`正在扫描文件夹 · 已发现 ${out.length} 个文件...`,-1);await tickUI()}}
      else if(en.isDirectory){const rd=en.createReader();while(true){const b=await new Promise(r=>rd.readEntries(r));if(!b.length)break;for(const c of b)await walk(c,pre+en.name+'/')}}
    }
    try{for(const en of entries)await walk(en)}finally{Prog.hide()}
    const clean=out.filter(x=>!/(^|\/)\.DS_Store$/i.test(x.path));
    if(clean.length>1&&clean.every(x=>x.file.type.startsWith('image/')||isImgName(x.file.name)))renderPhotoBoard(clean.map(x=>x.file));
    else if(clean.length>1&&clean.every(x=>extOf(x.file.name)==='pdf'||x.file.type==='application/pdf'))renderPdfBoard(clean.map(x=>x.file));
    else if(clean.length)loadDirList(clean);
    return;
  }
  handleFiles([...e.dataTransfer.files]);
});


/* Magic Bytes Sniffer (Magic-First Routing) */
const _sniffTd=new TextDecoder('utf-8',{fatal:false});
function sniffMagicKind(u8){
  if(u8.length<4)return'';
  const h=n=>[...u8.slice(0,n)].map(x=>x.toString(16).padStart(2,'0')).join(''),s4=h(4);
  if(u8.length>=8&&u8[0]===0x4D&&u8[1]===0x56&&u8[2]===0x45&&u8[3]===0x4E&&u8[4]===0x43&&u8[5]===0x32)return'mvenc';
  if(u8.length>=8&&_sniffTd.decode(u8.subarray(0,8))==='bplist00')return'bplist';
  if(s4==='25504446')return'pdf';
  if(s4==='89504e47'||s4.startsWith('ffd8ff')||s4==='47494638')return'image';
  if(u8.length>=12&&_sniffTd.decode(u8.subarray(4,8))==='ftyp'&&/^(heic|heix|hevc|hevx|mif1|msf1|avif|avis)$/i.test(_sniffTd.decode(u8.subarray(8,12))))return'image';
  if(u8.length>=12&&s4==='52494646'&&_sniffTd.decode(u8.subarray(8,12))==='WEBP')return'image';
  if(s4.startsWith('424d')||s4==='00000100'||s4==='00000200'||s4==='49492a00'||s4==='4d4d002a'||s4.startsWith('ff0a')||(u8.length>=12&&h(12)==='0000000c4a584c200d0a870a'))return'image';
  if(s4==='504b0304')return'zip';
  if(s4.startsWith('1f8b'))return'gz';
  if(s4==='934e554d')return'npy';
  if(u8.length>=16&&_sniffTd.decode(u8.subarray(0,15))==='SQLite format 3')return'sqlite';
  if(s4==='774f4632'||s4==='774f4646'||s4==='00010000'||s4==='4f54544f'||s4==='74746366')return'font';
  if(s4==='38425053')return'psd';
  if(s4==='4d546864')return'midi';
  if(s4==='676c5446')return'glb';
  if(u8.length>=8&&h(8)==='d0cf11e0a1b11ae1')return'ole2';
  if(u8.length>=12&&_sniffTd.decode(u8.subarray(4,8))==='ftyp'){
    const br=_sniffTd.decode(u8.subarray(8,12));
    if(/^(M4A |M4B |M4P )/i.test(br))return'audio';
    if(/^(isom|iso2|mp41|mp42|M4V |qt  |3gp|avc1|hev1|dash)/i.test(br))return'video';
  }
  if(s4==='1a45dfa3')return'video';
  if(u8.length>=12&&s4==='52494646'){
    const sub=_sniffTd.decode(u8.subarray(8,12));
    if(sub==='WAVE')return'audio';
    if(sub==='AVI ')return'video';
  }
  if(s4==='664c6143'||s4==='4f676753'||s4.startsWith('494433')||(u8[0]===0xff&&(u8[1]&0xe0)===0xe0&&(u8[1]&0x18)!==0x08&&(u8[1]&0x06)!==0x00&&u8[1]!==0xfe&&u8[1]!==0xff&&(u8[2]&0xf0)!==0xf0&&(u8[2]&0x0c)!==0x0c))return'audio';
  return'';
}
function isLikelyText(u8){
  if(!u8||!u8.length)return true;
  if(u8.length>=2&&((u8[0]===0xFF&&u8[1]===0xFE)||(u8[0]===0xFE&&u8[1]===0xFF)))return true;
  const n=Math.min(u8.length,4096);let bad=0,zEven=0,zOdd=0;
  for(let i=0;i<n;i++){
    const b=u8[i];
    if(b===0){(i%2?zOdd++:zEven++);continue}
    if(b<9||(b>13&&b<32))bad++;
  }
  if(n>8&&((zOdd>n*0.25&&zEven<n*0.05)||(zEven>n*0.25&&zOdd<n*0.05)))return true;
  if(zEven+zOdd>0)return false;
  return bad/n<0.05;
}

async function openFile(file,preBuf,relPath='',keepStack=false,fromTab=false){
  if(!file)return;
  const openId=++S.openSeq;
  const isStale=()=>openId!==S.openSeq;
  if(!keepStack)S.stack=[];
  if($('findBar')?.classList.contains('open'))closeFind();
  // Drill-down (keepStack=true) stays inside the current tab; top-level open registers/focuses a tab
  if(!fromTab&&!keepStack){
    registerTab(file,relPath);
    const _f=file,_sched=window.requestIdleCallback||(fn=>setTimeout(fn,600));
    _sched(()=>RecDB.save(_f));
  }else if(keepStack&&S.tabs[S.activeTab]){
    S.tabs[S.activeTab].stack=S.stack.slice();
  }
  clearUrls();S.file=file;S.path=relPath||file.name;S.buf=preBuf||null;S.dirty=false;S.viewMode='render';
  syncBackBtn();
  const name=file.name,ext=extOf(name),type=file.type||'';
  if(S.sideMode==='toc')hideSide();
  const bigRead=!preBuf&&file.size>=3*1024*1024;
  try{
    if(ext==='pdf'||type==='application/pdf'){setHeader(name,true);VP.renderPdf(file,openId);return}
    if(type.startsWith('video/')||/^(mp4|webm|mov|m4v|ogv|mkv|3gp|3g2|ts|m2ts|avi)$/.test(ext)){setHeader(name,true);renderMedia(file,'video');return}
    if(type.startsWith('audio/')||/^(mp3|wav|ogg|m4a|flac|aac|opus|aif|aiff|caf|weba|amr|wma)$/.test(ext)){setHeader(name,false);renderMedia(file,'audio');return}

    if(bigRead){Prog.show(`正在读取 ${name} (${fmtSize(file.size)})...`,-1);await tickUI();if(isStale())return}
    const headBuf=preBuf?preBuf.slice(0,Math.min(65536,preBuf.byteLength)):await file.slice(0,Math.min(65536,file.size)).arrayBuffer();
    if(isStale())return;
    const headU8=new Uint8Array(headBuf),headMagic=sniffMagicKind(headU8);
    if(headMagic==='pdf'){if(bigRead)Prog.hide();setHeader(name,true);VP.renderPdf(file,openId);return}
    if(!preBuf&&headMagic==='video'){if(bigRead)Prog.hide();setHeader(name,true);renderMedia(file,'video');return}
    if(!preBuf&&headMagic==='audio'){if(bigRead)Prog.hide();setHeader(name,false);renderMedia(file,'audio');return}
    const isAnyImg=headMagic==='image'||headMagic==='psd'||type.startsWith('image/')||isImgName(name);
    if(!preBuf&&(ext==='mvenc'||headMagic==='mvenc')){if(bigRead)Prog.hide();setHeader(name,false);renderMvEnc(file,headU8,name);return}
    const isPqHead=headU8.length>=6&&headU8[0]===0x50&&headU8[1]===0x51&&headU8[2]===0x45&&headU8[3]===0x4E&&headU8[4]===0x43&&(headU8[5]===0x31||headU8[5]===0x32);
    if(!preBuf&&(ext==='pqenc'||isPqHead)){if(bigRead)Prog.hide();setHeader(name,false);renderPqEnc(file,headU8,name);return}
    if(!preBuf&&ext==='safetensors'){if(bigRead)Prog.hide();setHeader(name,true);await renderSafetensorsFile(file,name);return}
    if(!preBuf&&(ext==='parquet'||(headU8.length>=4&&headU8[0]===0x50&&headU8[1]===0x41&&headU8[2]===0x52&&headU8[3]===0x31))){if(bigRead)Prog.hide();setHeader(name,true);await renderParquet(file,null,name);return}
    if(!preBuf&&(ext==='csv'||ext==='tsv')&&file.size>=256*1024&&file.size<=512*1024*1024&&window.ProEngines?.parseCsvStreaming){if(bigRead)Prog.hide();setHeader(name,true);await renderCsvStreamingFile(file,ext==='tsv'?'\t':'auto',name,openId);return}

    if(!preBuf&&file.size>25*1024*1024&&headMagic==='image'&&!/^(tif|tiff|psd|heic|heif|svgz?)$/i.test(ext)){if(bigRead)Prog.hide();setHeader(name,true);renderImage(file,headU8,false);return}
    if(!preBuf&&file.size>25*1024*1024&&!isAnyImg&&headMagic!=='glb'&&!/^(stl|obj|ply|glb|psd)$/.test(ext)){
      if(bigRead)Prog.hide();
      if(headMagic==='zip'||/^(zip|apk|ipa|jar|war|vsix|nupkg|whl)$/.test(ext)){setHeader(name,true);await renderLargeZip(file,name);return}
      if(file.size<=512*1024*1024&&(/^(rar|7z|cab|iso|xz|bz2)$/.test(ext)||(headU8.length>6&&((headU8[0]===0x52&&headU8[1]===0x61&&headU8[2]===0x72&&headU8[3]===0x21)||(headU8[0]===0x37&&headU8[1]===0x7A&&headU8[2]===0xBC&&headU8[3]===0xAF))))){setHeader(name,true);await renderProArchive(file,null,name);return}
      if(isLikelyText(headU8)){setHeader(name,true);renderLargeText(file);return}
      setHeader(name,true);renderHex(file);return;
    }

    const buf=preBuf||await file.arrayBuffer();
    if(isStale())return;
    S.buf=buf.byteLength<=25*1024*1024?buf:null;
    const u8=new Uint8Array(buf),magic=headMagic||sniffMagicKind(u8);
    if(bigRead&&!isAnyImg)Prog.hide();

    if(ext==='svgz'){
      if(bigRead)Prog.hide();
      try{const rawSvg=await gunzip(u8,'gzip');if(isStale())return;const sf=new File([rawSvg],stemOf(name)+'.svg',{type:'image/svg+xml'});setHeader(name,true);renderImage(sf,rawSvg,true);return}catch{}
    }
    if((ext==='tif'||ext==='tiff'||(u8.length>4&&((u8[0]===0x49&&u8[1]===0x49&&u8[2]===0x2A&&u8[3]===0x00)||(u8[0]===0x4D&&u8[1]===0x4D&&u8[2]===0x00&&u8[3]===0x2A))))&&window.ProEngines?.decodeTiffToPngBlob){
      try{const r=await window.ProEngines.decodeTiffToPngBlob(u8,Prog);if(isStale())return;if(r?.blob){const tf=new File([r.blob],stemOf(name)+'.png',{type:'image/png'});setHeader(name+(r.pages>1?` (共${r.pages}页 · 第1页)`:''),true);renderImage(tf,new Uint8Array(await r.blob.arrayBuffer()),false);return}}catch{Prog.hide()}
    }
    if((magic==='image'||type.startsWith('image/')||/^(heic|heif|tiff?|jxl|webp|bmp|ico|cur|avif|jfif)$/.test(ext))&&ext!=='svg'&&ext!=='psd'){setHeader(name,true);renderImage(file,u8,false);return}
    if((u8.length>40&&new TextDecoder('latin1').decode(u8.subarray(0,8))==='MDVENC01')||ext==='enc'){
      setHeader(name+' (已加密)',false);
      $('view').innerHTML=`<div class="card" style="max-width:440px;margin:48px auto;padding:24px"><h3 style="margin:0 0 8px">AES-256-GCM 加密文件</h3><p style="font-size:13px;color:var(--fg2);margin:0 0 14px">输入正确口令即可在浏览器本地解密并预览原文件，口令不会上传任何服务器。</p><div style="display:flex;gap:8px"><input type="password" id="decPwd" placeholder="输入解密口令..." style="flex:1"><button class="btn pri" id="decGo">解密打开</button></div><div id="decErr" style="color:var(--err);font-size:12.5px;margin-top:8px"></div></div>`;
      const runDec=async()=>{
        const pwd=$('decPwd').value;if(!pwd)return;
        try{
          if(new TextDecoder('latin1').decode(u8.subarray(0,8))!=='MDVENC01')throw new Error('非本工具加密格式');
          const salt=u8.subarray(8,24),iv=u8.subarray(24,36),ct=u8.subarray(36);
          const km=await crypto.subtle.importKey('raw',new TextEncoder().encode(pwd),'PBKDF2',false,['deriveKey']);
          const key=await crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:100000,hash:'SHA-256'},km,{name:'AES-GCM',length:256},false,['decrypt']);
          const plain=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv},key,ct));
          const nLen=new DataView(plain.buffer).getUint16(0,false);
          const origName=new TextDecoder().decode(plain.subarray(2,2+nLen));
          const origBytes=plain.subarray(2+nLen);
          const decFile=new File([origBytes],origName,{type:''});
          toast('解密成功：'+origName);
          openFile(decFile,origBytes.slice().buffer,origName);
        }catch{$('decErr').textContent='解密失败：口令错误或文件已损坏'}
      };
      $('decGo').onclick=runDec;
      $('decPwd').onkeydown=e=>{if(e.key==='Enter')runDec()};
      $('decPwd').focus();
      return;
    }
    if(isRawName(name)){
      const jpg=extractRawPreviewJpeg(u8);
      if(jpg){const rf=new File([jpg],stemOf(name)+'_RAW预览.jpg',{type:'image/jpeg'});setHeader(name+' (RAW 预览)',true);renderImage(rf,jpg,false);return}
    }
    if(magic==='mvenc'||ext==='mvenc'){setHeader(name,false);renderMvEnc(u8,u8,name);return}
    if(magic==='bplist'){
      if(ext==='webloc'){
        try{const bp=parseBinaryPlist(u8);if(typeof bp.root?.URL==='string'){setHeader(name,false);renderWebShortcut(`<plist><dict><key>URL</key><string>${xmlEsc(bp.root.URL)}</string></dict></plist>`,'webloc',name);return}}catch{}
      }
      setHeader(name,true);renderBplist(u8,name);return;
    }
    if(magic==='psd'||ext==='psd'){setHeader(name,true);await renderPsd(u8,name);return}
    if(magic==='midi'||/^(mid|midi)$/.test(ext)){setHeader(name,true);renderMidi(u8,name);return}
    if(magic==='npy'||ext==='npy'){setHeader(name,true);renderNpy(u8,name);return}
    if(magic==='sqlite'||/^(sqlite3?|db)$/.test(ext)){setHeader(name,true);renderSqlite(u8,name);return}
    if(magic==='font'||/^(ttf|otf|ttc|woff2?)$/.test(ext)){setHeader(name,true);await renderFont(name,buf);return}
    if(/\.tar\.gz$|\.tgz$/i.test(name)){setHeader(name,true);await renderTarGz(u8,name);return}
    if(ext==='tar'){setHeader(name,true);renderTar(u8,name);return}
    // Check OLE2 magic BEFORE OOXML extension so password-encrypted .docx/.xlsx/.pptx & misnamed legacy files route cleanly!
    if(magic==='ole2'){
      if(isEncryptedOle2Office(u8)){setHeader(name+' (受密码保护)',false);renderEncryptedOfficeNotice(name,ext,u8);return}
      setHeader(name,true);await renderLegacyOffice(ext,u8,name);return;
    }
    if(/^(docx|xlsx|xlsm|xlsb|pptx|ppsx|epub|odt|ods|odp)$/.test(ext)){setHeader(name,true);await renderOffice(ext==='ppsx'?'pptx':ext,u8,name,openId);return}
    if(ext==='ofd'){setHeader(name,true);await renderOfd(u8,name);return}
    if(/^(pages|numbers|key)$/.test(ext)&&magic==='zip'){setHeader(name,true);await renderIwork(ext,u8,name);return}
    if(ext==='xmind'||ext==='mm'){setHeader(name,true);await renderMindmap(ext,u8,name);return}
    if(ext==='cbz'){setHeader(name,true);await renderCbz(u8,name);return}
    if(/^(rar|7z|cab|iso|xz|bz2)$/.test(ext)||(u8.length>6&&((u8[0]===0x52&&u8[1]===0x61&&u8[2]===0x72&&u8[3]===0x21)||(u8[0]===0x37&&u8[1]===0x7A&&u8[2]===0xBC&&u8[3]===0xAF)))){setHeader(name,true);await renderProArchive(file,u8,name);return}
    if(ext==='pqenc'||(u8.length>=6&&u8[0]===0x50&&u8[1]===0x51&&u8[2]===0x45&&u8[3]===0x4E&&u8[4]===0x43&&(u8[5]===0x31||u8[5]===0x32))){setHeader(name,false);renderPqEnc(u8,u8,name);return}
    if(ext==='parquet'||(u8.length>=8&&u8[0]===0x50&&u8[1]===0x41&&u8[2]===0x52&&u8[3]===0x31)){setHeader(name,true);await renderParquet(file,u8,name);return}
    if(ext==='safetensors'){setHeader(name,true);renderSafetensors(u8,name);return}
    if(ext==='pcap'||ext==='pcapng'||(u8.length>=4&&((u8[0]===0xD4&&u8[1]===0xC3&&u8[2]===0xB2&&u8[3]===0xA1)||(u8[0]===0xA1&&u8[1]===0xB2&&u8[2]===0xC3&&u8[3]===0xD4)||(u8[0]===0x4D&&u8[1]===0x3C&&u8[2]===0xB2&&u8[3]===0xA1)||(u8[0]===0xA1&&u8[1]===0xB2&&u8[2]===0x3C&&u8[3]===0x4D)||(u8[0]===0x0A&&u8[1]===0x0D&&u8[2]===0x0D&&u8[3]===0x0A)))){setHeader(name,true);renderPcap(u8,name);return}
    if(ext==='deb'||(u8.length>=8&&u8[0]===0x21&&u8[1]===0x3C&&u8[2]===0x61&&u8[3]===0x72&&u8[4]===0x63&&u8[5]===0x68&&u8[6]===0x3E&&u8[7]===0x0A)){setHeader(name,true);renderDeb(u8,name);return}
    if(/^(doc|xls|ppt|pps|wps|et|dps|msg|msi|vsd|pub)$/.test(ext)){setHeader(name,true);await renderLegacyOffice(ext,u8,name);return}
    if(ext==='torrent'){setHeader(name,true);await renderTorrent(u8,name);return}
    if(/^(mobi|azw|prc)$/.test(ext)||(u8.length>68&&new TextDecoder('latin1').decode(u8.subarray(60,68))==='BOOKMOBI')){setHeader(name,false);renderMobi(u8,name);return}
    if(magic==='zip'||/^(zip|apk|ipa|jar|war|vsix|crx|xpi|nupkg|whl)$/.test(ext)){setHeader(name,true);await renderZip(u8,name);return}
    if(magic==='gz'||ext==='gz'||ext==='gzip'){setHeader(name,true);await renderGz(u8,name);return}
    if(ext==='svg'){setHeader(name,true);renderImage(file,u8,true);return}
    if(magic==='glb'||/^(stl|obj|ply|glb)$/.test(ext)){setHeader(name,true);render3D(magic==='glb'?'glb':ext,u8,name);return}

    if(!isLikelyText(u8)){setHeader(name,true);renderHex(file,u8);return}
    const txt=decodeText(u8);
    if(/^\s*(?:<\?xml[\s\S]*?\?>\s*)?<svg[\s>]/i.test(txt.slice(0,512))){const sf=new File([u8],name,{type:'image/svg+xml'});setHeader(name,true);renderImage(sf,u8,true);return}

    if(ext==='url'||ext==='webloc'){setHeader(name,false);renderWebShortcut(txt,ext,name)}
    else if(ext==='rtf'||/^\{\\rtf/i.test(txt.trim())){setHeader(name,false);renderRtf(txt,name)}
    else if(ext==='ipynb'){setHeader(name,false);renderIpynb(txt,name)}
    else if(/^(md|markdown|mdown|mkd)$/.test(ext)){setHeader(name,false);renderMarkdown(txt,name)}
    else if(ext==='log'){setHeader(name,true);renderLog(txt,name)}
    else if(ext==='tex'||ext==='latex'){setHeader(name,false);renderLatex(txt,name)}
    else if(/^(rst|adoc|asciidoc|org)$/.test(ext)){setHeader(name,false);renderStructuredText(txt,ext,name)}
    else if(ext==='bib'||ext==='bibtex'){setHeader(name,false);renderBibtex(txt,name)}
    else if(ext==='har'){setHeader(name,true);renderHar(txt,name)}
    else if(ext==='mmd'||ext==='mermaid'){setHeader(name,true);renderMermaid(txt,name)}
    else if(ext==='dxf'){setHeader(name,true);renderDxf(txt,name)}
    else if(ext==='fb2'){setHeader(name,false);renderFb2(txt,name)}
    else if(ext==='geojson'||ext==='gpx'||ext==='kml'){setHeader(name,true);renderGeo(txt,ext,name)}
    else if(ext==='json'||ext==='jsonl'){setHeader(name,true);renderJson(txt,ext==='jsonl',name)}
    else if(ext==='csv'||ext==='tsv'){setHeader(name,true);renderCsv(txt,ext==='tsv'?'\t':'auto',name)}
    else if(/^(xml|rss|atom|plist|xsl|xsd)$/.test(ext)){setHeader(name,true);renderXml(txt)}
    else if(/^(ya?ml|toml|ini|conf|cfg|env|properties)$/.test(ext)||name.startsWith('.env')){setHeader(name,true);renderConfig(txt,ext)}
    else if(/^(srt|vtt|lrc)$/.test(ext)){setHeader(name,false);renderSubtitles(txt,ext,name)}
    else if(/^(diff|patch)$/.test(ext)){setHeader(name,true);renderUnifiedDiff(txt)}
    else if(/^(html?|xhtml)$/.test(ext)){setHeader(name,true);renderHtml(txt)}
    else if(ext==='ics'){setHeader(name,false);renderIcs(txt)}
    else if(ext==='vcf'){setHeader(name,false);renderVcf(txt)}
    else if(ext==='mht'||ext==='mhtml'){setHeader(name,true);renderMhtml(txt)}
    else if(ext==='eml'){setHeader(name,true);renderEml(txt,name)}
    else if(ext==='jwt'||/^[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*$/.test(txt.trim())){setHeader(name,false);renderJwt(txt)}
    else if(/^(pem|crt|cer|key|pub)$/.test(ext)||/^-----BEGIN [A-Z0-9 ]+-----/.test(txt.trim())){setHeader(name,false);await renderPem(txt)}
    else{setHeader(name,true);renderCode(txt,ext)}
  }catch(err){
    if(isStale())return;
    Prog.hide();
    toast('解析异常，已切换底层检视：'+(err?.message||'未知格式'));
    setHeader(name,true);
    renderHex(file,S.buf?new Uint8Array(S.buf):null);
  }
}


/* ==================== 17. CROSS-OS & MOBILE RUNTIME ADAPTATION (v3.1) ==================== */
(()=>{
  const ua=navigator.userAgent||'',plat=navigator.userAgentData?.platform||navigator.platform||ua;
  const isMac=/Mac|iPhone|iPad|iPod/i.test(plat);
  const isIOS=/iPhone|iPad|iPod/i.test(ua)||(/Mac/i.test(plat)&&navigator.maxTouchPoints>1);
  const isMobile=/Android|HarmonyOS|OpenHarmony|iPhone|iPad|iPod|Mobile/i.test(ua)||window.matchMedia('(pointer:coarse)').matches;
  const modKey=isMac?'⌘':'Ctrl+';
  document.documentElement.dataset.os=isIOS?'ios':isMac?'mac':/Win/i.test(ua)?'win':/Android/i.test(ua)?'android':'linux';

  // Adapt shortcut labels for Windows/Linux vs macOS
  if(!isMac){
    const aaCmdSub=$('aaCmd')?.querySelector('.sub');
    if(aaCmdSub)aaCmdSub.textContent='Ctrl+K';
    if($('cmdIn'))$('cmdIn').placeholder='输入命令、切换标签页、切换主题或搜索功能... (Ctrl+K)';
    if($('homeKbd'))$('homeKbd').textContent='Ctrl+K';
    document.querySelectorAll('.cmd-kbd').forEach(el=>{el.textContent=el.textContent.replace('⌘','Ctrl+')});
  }

  // Hide unsupported mobile-only APIs gracefully (mobile browsers do not support getDisplayMedia screen capture)
  if(isMobile&&(!navigator.mediaDevices||typeof navigator.mediaDevices.getDisplayMedia!=='function')){
    $('recScr')?.classList.add('hidden');
  }

  // Theme-color meta tag is synced directly by applyResolvedTheme() in js/core.js

  // iOS Safari PDF iframe fix: iOS Safari renders only page 1 in <iframe>, so upgrade to multi-page PDF.js canvas reader automatically on iOS!
  if(isIOS&&window.ProEngines&&typeof window.ProEngines.renderPdfThumbnails==='function'){
    const origRenderPdf=VP.renderPdf;
    VP.renderPdf=function(file,openId){
      origRenderPdf(file,openId);
      const ifr=$('view')?.querySelector('iframe.pdf-box');
      if(!ifr)return;
      const box=document.createElement('div');
      box.className='pdf-ios-wrap';
      box.innerHTML='<div class="card-note">正在为 iOS 渲染多页 PDF...</div>';
      ifr.replaceWith(box);
      window.ProEngines.renderPdfThumbnails(file,{scale:1.6,Prog}).then(pages=>{
        if(!pages||!pages.length){box.innerHTML='<div class="card-note">PDF 渲染为空，可点击右上角「新窗口打开」查看</div>';return}
        box.innerHTML=pages.map(p=>`<div class="pdf-ios-page"><img src="${p.url}" alt="第 ${p.origPage} 页" style="width:100%;display:block"></div>`).join('');
      }).catch(()=>{box.innerHTML='<div class="card-note">离线或加载受限，请点击右上角「新窗口打开 / 打印」查看完整 PDF</div>'});
    };
  }
})();



window.addEventListener('keydown',e=>{
  if(isImeEvent(e))return;
  const tag=(document.activeElement?.tagName||'').toLowerCase();
  const inEdit=tag==='input'||tag==='textarea'||document.activeElement?.isContentEditable;
  if(!inEdit&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&e.key==='?'){
    e.preventDefault();openKbdModal();return;
  }
  if((e.metaKey||e.ctrlKey)&&!e.altKey&&S.file&&/^[123]$/.test(e.key)){
    e.preventDefault();
    const m=e.key==='1'?'render':e.key==='2'?'source':'hex';
    switchUniversalViewMode(m);
    return;
  }
  if(e.altKey&&!e.metaKey&&!e.ctrlKey&&/^[1-9]$/.test(e.key)&&S.tabs.length>=+e.key){
    e.preventDefault();
    switchToTab(+e.key-1);
  }
});

if('serviceWorker' in navigator&&/^https?:$/.test(location.protocol)){navigator.serviceWorker.register('./sw.js').catch(()=>{})}
if('launchQueue' in window&&typeof launchQueue.setConsumer==='function'){
  launchQueue.setConsumer(async params=>{
    if(!params.files||!params.files.length)return;
    const fs=[];for(const h of params.files){try{fs.push(await h.getFile())}catch{}}
    if(fs.length)handleFiles(fs);
  });
}

Object.assign(VP, {
  handleFiles, sniffMagicKind, isLikelyText, openFile, isFileDrag
});
})();
