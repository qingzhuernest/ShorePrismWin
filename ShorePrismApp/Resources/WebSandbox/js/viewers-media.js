/* ==========================================================================
   Preview · js/viewers-media.js
   Direct-Manipulation Image, Photo Board, PDF Studio, Audio/Video, Font, 3D & CAD
   ========================================================================== */
(() => {
'use strict';
const VP = window.VP = window.VP || {};
const {
  $, Prog, S, applyPixelFiltersFallback, askModalInput, buildImagesPdf, buildZip, canvasBlob,
  clampCanvasDims, clearUrls, convertImageFile, copyTxt, decodePsdToCanvas, decodeText, dlBlob,
  dlText, ensureTypedBlob, esc, exitAnyFullscreen, exportCanvasPng, extOf, fmtSize, freeCv, imgFileToJpgBytes,
  inferMediaBlob, isElemFullscreen, isImgName, localizeDynamicDom, mkUrl, normWheelPx, observeResize,
  printHtml, renderCode, safeHref, setAction, setCenterToggle, setHeader, stemOf, stepDownSource,
  supportsCanvas2dFilter, tickUI, toast, toggleFullscreenCompat
} = VP;
const decodeArchiveBytesStr = (...a) => VP.decodeArchiveBytesStr?.(...a);
const decompressPureJs = (...a) => VP.decompressPureJs?.(...a);
const openFile = (...a) => VP.openFile?.(...a);
const renderHex = (...a) => VP.renderHex?.(...a);
const renderUnknownBinary = (...a) => VP.renderUnknownBinary?.(...a);

/* Photo Board (Batch Import / Format Convert HEIC·PSD·PNG·WebP -> JPG/PNG/WebP/PDF/ZIP) */
function renderPhotoBoard(files){
  clearUrls();S.file=null;S.stack=[];
  let list=[...files],qVal=90,maxW=0,outFmt='image/jpeg',wmText='',renderSeq=0;
  const fmtExt=m=>m==='image/png'?'png':m==='image/webp'?'webp':'jpg';
  const urls=new Map();
  const urlFor=f=>{if(!urls.has(f))urls.set(f,mkUrl(f));return urls.get(f)};
  const syncTitle=()=>{$('fname').textContent=`批量图片 (${list.length} 张)`};
  setHeader(`批量图片 (${list.length} 张)`,true);
  const runBatch=async(mode)=>{
    if(!list.length)return;
    let dirHandle=null;
    if(mode==='dir'){
      if(typeof window.showDirectoryPicker!=='function'){toast('当前浏览器不支持直接写入文件夹，请使用「批量导出 ZIP」');return}
      try{dirHandle=await window.showDirectoryPicker({mode:'readwrite'})}catch{return}
    }
    const ext=fmtExt(outFmt);let ok=0,heicFail=0,otherFail=0;
    const ents=[],pdfItems=[];
    Prog.show(`准备处理 ${list.length} 张图片...`,0,()=>{});
    await tickUI();
    try{
      for(let i=0;i<list.length;i++){
        if(Prog.canceled)break;
        const f=list[i];
        Prog.update(`正在转换 ${i+1}/${list.length} · ${f.name}`,(i/list.length)*100);
        await tickUI();
        try{
          if(mode==='pdf'){
            pdfItems.push(await imgFileToJpgBytes(f,qVal/100,maxW));
          }else{
            const r=await convertImageFile(f,outFmt,qVal/100,maxW,wmText);
            const outName=`${stemOf(f.name)}.${ext}`;
            if(mode==='dir'&&dirHandle){const fh=await dirHandle.getFileHandle(outName,{create:true});const ws=await fh.createWritable();await ws.write(r.blob);await ws.close()}
            else if(mode==='each')dlBlob(r.blob,outName);
            else ents.push({name:`${String(i+1).padStart(2,'0')}_${outName}`,data:r.bytes});
          }
          ok++;
        }catch(err){
          if(err&&err.message==='HEIC_UNSUPPORTED')heicFail++;else otherFail++;
        }
        Prog.update(`已完成 ${i+1}/${list.length} · ${f.name}`,((i+1)/list.length)*100);
      }
      if(!Prog.canceled){
        if(mode==='pdf'&&pdfItems.length){Prog.update('正在合成 PDF...',99);await tickUI();dlBlob(buildImagesPdf(pdfItems),`图片合集_${pdfItems.length}页.pdf`)}
        if(mode==='zip'&&ents.length){Prog.update('正在打包 ZIP...',99);await tickUI();dlBlob(buildZip(ents),`批量转换_${ext.toUpperCase()}_${ents.length}张.zip`)}
      }
    }finally{Prog.hide()}
    if(Prog.canceled)toast(`已取消（已完成 ${ok}/${list.length} 张）`);
    else if(heicFail)toast(`完成 ${ok} 张，跳过 ${heicFail} 张 HEIC（请用 Safari 打开以原生解码 HEIC）`);
    else if(otherFail)toast(`完成 ${ok} 张，跳过 ${otherFail} 张无法解码的文件`);
    else if(mode==='dir')toast(`已直接保存 ${ok} 张 ${ext.toUpperCase()} 到目标文件夹`);
    else if(mode==='each')toast(`已批量导出 ${ok} 张 ${ext.toUpperCase()}`);
  };
  const doLong=async()=>{
    if(!list.length)return;
    const cvs=[];let tw=0,heicFail=0;
    Prog.show(`正在读取图片 (0/${list.length})...`,0,()=>{});
    await tickUI();
    try{
      for(let i=0;i<list.length;i++){
        if(Prog.canceled)break;
        const f=list[i];
        Prog.update(`正在读取 ${i+1}/${list.length} · ${f.name}`,(i/list.length)*85);
        await tickUI();
        try{
          const r=await convertImageFile(f,'image/png',1,0);
          const u=URL.createObjectURL(r.blob),im=new Image();im.src=u;await im.decode();URL.revokeObjectURL(u);
          cvs.push(im);if(im.naturalWidth>tw)tw=im.naturalWidth;
        }catch(err){if(err&&err.message==='HEIC_UNSUPPORTED')heicFail++}
      }
      if(Prog.canceled){toast('已取消拼接');return}
      if(!cvs.length){toast(heicFail?'当前浏览器不支持原生解码 HEIC，请用 Safari 打开':'没有可拼接的图片');return}
      Prog.update('正在合成长图...',92);await tickUI();
      const targetW=Math.min(4096,maxW>0?Math.min(tw,maxW):tw);
      const heights=cvs.map(im=>Math.max(1,Math.round(im.naturalHeight*(targetW/im.naturalWidth))));
      const rawH=heights.reduce((a,b)=>a+b,0),sc=rawH>16384?16384/rawH:1;
      const cw=Math.max(1,Math.round(targetW*sc)),ch=Math.max(1,Math.round(rawH*sc));
      const c=document.createElement('canvas');c.width=cw;c.height=ch;
      const ctx=c.getContext('2d');if(outFmt==='image/jpeg'){ctx.fillStyle='#ffffff';ctx.fillRect(0,0,cw,ch)}
      ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
      let y=0;
      cvs.forEach((im,i)=>{const h=Math.max(1,Math.round(heights[i]*sc));ctx.drawImage(im,0,y,cw,h);y+=h});
      const b=await canvasBlob(c,outFmt,outFmt==='image/png'?undefined:qVal/100);
      freeCv(c);
      if(b)dlBlob(b,`长图_${cvs.length}张.${fmtExt(outFmt)}`);
    }finally{Prog.hide()}
  };
  setAction('批量保存',[
    {name:'批量转换导出 (ZIP)',fn:()=>runBatch('zip')},
    {name:'逐个转换下载全部',fn:()=>runBatch('each')},
    {name:'合并为 PDF',fn:()=>runBatch('pdf')},
    {name:'拼成长图',fn:doLong}
  ]);
  async function draw(){
    const seq=++renderSeq;
    syncTitle();
    $('view').innerHTML=`<div class="panel"><div class="vbar-g"><span class="ctl-g"><span>格式</span><select id="pbfmt"><option value="image/jpeg"${outFmt==='image/jpeg'?' selected':''}>JPEG (.jpg)</option><option value="image/png"${outFmt==='image/png'?' selected':''}>PNG (.png)</option><option value="image/webp"${outFmt==='image/webp'?' selected':''}>WebP (.webp)</option></select></span><span class="psep"></span><span class="ctl-g" id="pbqWrap" style="${outFmt==='image/png'?'opacity:.45':''}"><span>清晰度</span><input type="range" id="pbq" min="1" max="100" value="${qVal}"${outFmt==='image/png'?' disabled':''}><span id="pbqv" class="ctl-val">${qVal}%</span></span><span class="psep"></span><span class="ctl-g"><span>最大宽</span><input type="number" id="pbw" min="1" max="16384" value="${maxW||''}" placeholder="原尺寸" style="width:72px"><span>px</span></span><span class="psep"></span><span class="ctl-g"><span>水印</span><input type="search" id="pbwm" value="${esc(wmText)}" placeholder="可选文字" style="width:96px"></span><span class="psep"></span><button class="btn sm sub" id="pbAdd">+ 添加</button></div><div class="vbar-g"><button class="btn sm sub" id="pbLong">拼长图</button><button class="btn sm sub" id="pbPdf">合并 PDF</button>${typeof window.showDirectoryPicker==='function'?'<button class="btn sm sub" id="pbDir">直存文件夹</button>':''}<button class="btn sm pri" id="pbZip">批量导出 ZIP</button></div></div><div class="photo-grid" id="pgrid"></div>`;
    paintRange($('pbq'));
    $('pbfmt').onchange=e=>{outFmt=e.target.value;const isPng=outFmt==='image/png';$('pbq').disabled=isPng;$('pbqWrap').style.opacity=isPng?'.45':'1'};
    $('pbq').oninput=e=>{qVal=+e.target.value;$('pbqv').textContent=qVal+'%';paintRange(e.target)};
    $('pbw').oninput=e=>{maxW=Math.max(0,+e.target.value||0)};
    $('pbwm').oninput=e=>{wmText=e.target.value.trim()};
    $('pbPdf').onclick=()=>runBatch('pdf');$('pbZip').onclick=()=>runBatch('zip');$('pbLong').onclick=doLong;if($('pbDir'))$('pbDir').onclick=()=>runBatch('dir');
    $('pbAdd').onclick=()=>{
      const inp=document.createElement('input');inp.type='file';inp.accept='image/*,.heic,.heif,.psd,.svg,.tif,.tiff,.jxl';inp.multiple=true;
      inp.onchange=()=>{const add=[...inp.files].filter(f=>f.type.startsWith('image/')||isImgName(f.name));if(add.length){list.push(...add);draw()}};
      inp.click();
    };
    const g=$('pgrid');let dragIdx=-1;
    const showP=list.length>=12;
    if(showP)Prog.show(`正在载入 ${list.length} 张图片...`,0);
    const BATCH=16;
    try{
      for(let i=0;i<list.length;i++){
        if(seq!==renderSeq)return;
        const f=list[i],ext=extOf(f.name);
        const card=document.createElement('div');card.className='photo-card';card.draggable=true;
        card.innerHTML=`<span class="photo-idx">${i+1}</span><button class="photo-del" title="移除">×</button><img loading="lazy" decoding="async" src="${ext==='psd'?'':urlFor(f)}" alt=""><div class="photo-cap"><span>${esc(f.name)}</span><span>${fmtSize(f.size)}</span></div>`;
        const imEl=card.querySelector('img');
        if(ext==='psd'){
          f.arrayBuffer().then(b=>decodePsdToCanvas(new Uint8Array(b))).then(cv=>{
            if(cv){cv.toBlob(bl=>{if(bl)imEl.src=mkUrl(bl);freeCv(cv)},'image/jpeg',.75)}
          }).catch(()=>{});
        }else if(/^(heic|heif)$/i.test(ext)){
          imEl.onerror=()=>{imEl.style.display='none';const ph=document.createElement('div');ph.style.cssText='height:140px;display:flex;align-items:center;justify-content:center;font-size:12px;color:var(--fg3);text-align:center;padding:8px';ph.textContent='HEIC · 需 Safari 原生解码';card.insertBefore(ph,card.querySelector('.photo-cap'))};
        }
        card.querySelector('.photo-del').onclick=e=>{e.stopPropagation();list.splice(i,1);if(!list.length)$('homeBtn').click();else draw()};
        card.ondragstart=()=>{dragIdx=i;card.classList.add('drag')};
        card.ondragend=()=>card.classList.remove('drag');
        card.ondragover=e=>e.preventDefault();
        card.ondrop=e=>{e.preventDefault();if(dragIdx<0||dragIdx===i)return;const[m]=list.splice(dragIdx,1);list.splice(i,0,m);draw()};
        card.onclick=()=>{S.stack.push({board:list});openFile(f,null,f.name,true)};
        g.appendChild(card);
        if(showP&&((i+1)%BATCH===0||i===list.length-1)){
          Prog.update(`正在载入图片 ${i+1}/${list.length}`,((i+1)/list.length)*100);
          await tickUI();
        }
      }
    }finally{if(showP&&seq===renderSeq)Prog.hide()}
  }
  draw();
}


/* ==================== 9. DIRECT-MANIPULATION IMAGE + QR + EXIF ==================== */
function readExif(u8){
  const dv=new DataView(u8.buffer,u8.byteOffset,u8.byteLength);if(dv.byteLength<12||dv.getUint16(0)!==0xFFD8)return null;
  let off=2;
  while(off+4<dv.byteLength){
    const mk=dv.getUint16(off);off+=2;
    if(mk===0xFFE1){
      const segLen=dv.getUint16(off);off+=2;if(segLen<8||off+6>dv.byteLength)return null;
      if(dv.getUint32(off)!==0x45786966){off+=segLen-2;continue}
      const t0=off+6,le=dv.getUint16(t0)===0x4949,g16=p=>dv.getUint16(p,le),g32=p=>dv.getUint32(p,le);
      const str=(p,n)=>new TextDecoder().decode(u8.subarray(p,Math.min(u8.length,p+n))).replace(/\0+$/,'').trim();
      const rat=p=>{const a=g32(p),b=g32(p+4);return b?+(a/b).toFixed(4):0};
      const tags={0x010F:'品牌',0x0110:'型号',0x0132:'时间',0x829A:'快门',0x829D:'光圈',0x8827:'ISO',0x920A:'焦距'};
      const out={};
      const readIfd=(ioff,d=0)=>{
        if(d>2||t0+ioff+2>dv.byteLength)return;const cnt=g16(t0+ioff);
        for(let i=0;i<cnt;i++){
          const e=t0+ioff+2+i*12;if(e+12>dv.byteLength)break;
          const tag=g16(e),typ=g16(e+2),num=g32(e+4),voff=e+8;
          if(tag===0x8769){readIfd(g32(voff),d+1);continue}
          if(!tags[tag])continue;
          if(typ===2){const p=num>4?t0+g32(voff):voff;if(p>=0&&p<u8.length)out[tags[tag]]=str(p,num)}
          else if(typ===3)out[tags[tag]]=g16(voff);
          else if(typ===5){const p=t0+g32(voff);if(p+8<=dv.byteLength){const r=rat(p);out[tags[tag]]=tag===0x829A?(r<1&&r>0?`1/${Math.round(1/r)}s`:r+'s'):tag===0x829D?`f/${r}`:tag===0x920A?`${r}mm`:r}}
        }
      };
      try{readIfd(g32(t0+4),0)}catch{}
      return Object.keys(out).length?out:null;
    }else if((mk&0xFF00)!==0xFF00)break;
    else{const sl=dv.getUint16(off);if(sl<2)break;off+=sl}
  }
  return null;
}
function drawFitted(ctx,src,sw,sh,dw,dh,fit,bg){
  ctx.clearRect(0,0,dw,dh);
  if(bg){ctx.fillStyle=bg;ctx.fillRect(0,0,dw,dh)}
  ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
  if(fit==='stretch'||!sw||!sh){ctx.drawImage(src,0,0,dw,dh);return}
  if(fit==='contain'){
    const sc=Math.min(dw/sw,dh/sh),rw=sw*sc,rh=sh*sc;
    ctx.drawImage(src,(dw-rw)/2,(dh-rh)/2,rw,rh);
  }else{
    const sc=Math.max(dw/sw,dh/sh),cw=dw/sc,ch=dh/sc;
    ctx.drawImage(src,(sw-cw)/2,(sh-ch)/2,cw,ch,0,0,dw,dh);
  }
}

function paintRange(el){
  if(!el)return;
  const mn=+el.min||0,mx=+el.max||100,v=+el.value;
  el.style.setProperty('--p',Math.max(0,Math.min(100,(v-mn)/(mx-mn||1)*100)).toFixed(2)+'%');
}

function encodeWav(ab){
  const ch=Math.min(2,ab.numberOfChannels),sr=ab.sampleRate,len=ab.length,dataSize=len*ch*2;
  const buf=new ArrayBuffer(44+dataSize),dv=new DataView(buf);
  const ws=(o,s)=>{for(let i=0;i<s.length;i++)dv.setUint8(o+i,s.charCodeAt(i))};
  ws(0,'RIFF');dv.setUint32(4,36+dataSize,true);ws(8,'WAVE');ws(12,'fmt ');
  dv.setUint32(16,16,true);dv.setUint16(20,1,true);dv.setUint16(22,ch,true);
  dv.setUint32(24,sr,true);dv.setUint32(28,sr*ch*2,true);dv.setUint16(32,ch*2,true);dv.setUint16(34,16,true);
  ws(36,'data');dv.setUint32(40,dataSize,true);
  const chans=[];for(let c=0;c<ch;c++)chans.push(ab.getChannelData(c));
  let off=44;
  for(let i=0;i<len;i++)for(let c=0;c<ch;c++){
    const s=Math.max(-1,Math.min(1,chans[c][i]));
    dv.setInt16(off,s<0?s*0x8000:s*0x7FFF,true);off+=2;
  }
  return new Blob([buf],{type:'audio/wav'});
}
async function renderAudioSegment(ab,st,ed,gainVal,targetSr,rate=1,opts={}){
  const start=Math.max(0,Math.min(ab.duration-.05,st||0));
  const end=Math.min(ab.duration,Math.max(start+.05,ed||ab.duration));
  const r=Math.max(.25,Math.min(4,+rate||1));
  const dur=end-start,outDur=dur/r,sr=targetSr||ab.sampleRate,ch=Math.min(2,ab.numberOfChannels);
  const OAC=window.OfflineAudioContext||window.webkitOfflineAudioContext;
  const oac=new OAC(ch,Math.max(1,Math.ceil(outDur*sr)),sr);
  const src=oac.createBufferSource();src.buffer=ab;src.playbackRate.value=r;
  const g=oac.createGain();g.gain.value=gainVal;
  if(opts.fade&&outDur>0.4){
    const fd=Math.min(1.5,outDur*0.25);
    g.gain.setValueAtTime(0.0001,0);g.gain.linearRampToValueAtTime(gainVal,fd);
    g.gain.setValueAtTime(gainVal,Math.max(fd,outDur-fd));g.gain.linearRampToValueAtTime(0.0001,outDur);
  }
  src.connect(g);g.connect(oac.destination);
  src.start(0,start,dur);
  const out=await new Promise((res,rej)=>{
    let settled=false;
    oac.oncomplete=ev=>{if(!settled){settled=true;res(ev.renderedBuffer)}};
    try{const p=oac.startRendering();if(p&&typeof p.then==='function')p.then(b=>{if(!settled){settled=true;res(b)}},rej)}catch(err){rej(err)}
  });
  if(opts.rev){for(let c=0;c<out.numberOfChannels;c++)out.getChannelData(c).reverse()}
  if(opts.norm){
    let pk=0;
    for(let c=0;c<out.numberOfChannels;c++){const d=out.getChannelData(c);for(let i=0;i<d.length;i++){const a=Math.abs(d[i]);if(a>pk)pk=a}}
    if(pk>0.001){const sc=0.944/pk;for(let c=0;c<out.numberOfChannels;c++){const d=out.getChannelData(c);for(let i=0;i<d.length;i++)d[i]=Math.max(-1,Math.min(1,d[i]*sc))}}
  }
  return out;
}

function renderImage(file,u8,isSvg){
  const openId=S.openSeq,url=mkUrl(file),exif=!isSvg?readExif(u8):null;
  let nw=0,nh=0,zm=1,px=0,py=0,drag=false,lx=0,ly=0,panelOpen=false,colorOpen=false,locked=true,rot=0,flipX=false,tool='',cropRect=null,mosaics=[],hist=[],srcImg=null,prevUrl='',cacheKey='',cacheBlob=null,cacheW=0,cacheH=0;
  const adj={br:100,co:100,sa:100,hu:0,bl:0,gr:false,inv:false};
  const filterStr=()=>{const p=[];if(adj.br!==100)p.push(`brightness(${adj.br}%)`);if(adj.co!==100)p.push(`contrast(${adj.co}%)`);if(adj.sa!==100)p.push(`saturate(${adj.sa}%)`);if(adj.hu)p.push(`hue-rotate(${adj.hu}deg)`);if(adj.bl)p.push(`blur(${adj.bl}px)`);if(adj.gr)p.push('grayscale(100%)');if(adj.inv)p.push('invert(100%)');return p.length?p.join(' '):'none'};
  const isGif=!isSvg&&(extOf(file.name)==='gif'||file.type==='image/gif')&&typeof ImageDecoder!=='undefined';
  const dropPrev=()=>{if(prevUrl){URL.revokeObjectURL(prevUrl);prevUrl=''}};
  S.tasks.push(dropPrev);
  const fullSize=()=>rot%180?[nh,nw]:[nw,nh];
  const effSize=()=>{const[fw,fh]=fullSize();return cropRect?[Math.max(1,Math.round(fw*cropRect.w)),Math.max(1,Math.round(fh*cropRect.h))]:[fw,fh]};
  const drawView=mode=>{
    if(isSvg&&mode===1){$('view').innerHTML=`<div class="code-box">${decodeText(u8).split('\n').map((l,i)=>`<div class="cl"><span class="cl-n">${i+1}</span><span class="cl-t">${esc(l)}</span></div>`).join('')}</div>`;return}
    $('view').innerHTML=`<div class="panel" id="iQuickBar"><div class="vbar-g"><button class="btn sm sub" id="iqRot">旋转</button><button class="btn sm sub" id="iqCrop">裁切</button><button class="btn sm sub" id="iqOcr">OCR 识字</button><button class="btn sm sub${panelOpen?' on':''}" id="iqAdv">调整尺寸 / 格式压缩 ▾</button></div><div class="vbar-g"><button class="btn sm sub" id="iqCopy">复制</button><button class="btn sm pri" id="iqDl">导出</button></div></div><div class="panel${panelOpen?'':' hidden'}" id="ipanel" style="margin-top:-6px"><div class="vbar-g"><span class="ctl-g"><span>尺寸</span><input type="range" id="escale" min="1" max="400" value="100"><input type="number" id="ew" min="1" max="16384" title="宽度"><span>×</span><input type="number" id="eh" min="1" max="16384" title="高度"><button class="btn sm sub on" id="elock">锁定比例</button><select id="efit" class="hidden"><option value="cover">裁切填满</option><option value="contain">完整留边</option><option value="stretch">拉伸铺满</option></select></span><span class="psep"></span><span class="ctl-g"><button class="btn sm sub" id="ecrop">裁切</button><button class="btn sm sub" id="emosaic">打码</button><button class="btn sm sub hidden" id="eundo">撤销</button><button class="btn sm sub" id="erot">旋转</button><button class="btn sm sub" id="eocr">OCR 识字</button><button class="btn sm sub" id="ebg">去背景</button><button class="btn sm sub" id="eexif" title="导出无 EXIF 定位隐私的纯净图片">清 EXIF</button><button class="btn sm sub" id="eflip">镜像</button><button class="btn sm sub" id="ecolor">调色</button>${isGif?'<button class="btn sm sub" id="egif">拆帧</button>':''}${'EyeDropper' in window?'<button class="btn sm sub" id="epick">取色</button>':''}<button class="btn sm sub" id="erst">还原</button></span><span class="psep"></span><span class="ctl-g"><select id="cfmt"><option value="image/webp">WebP</option><option value="image/jpeg">JPG</option><option value="image/png">PNG</option><option value="application/pdf">PDF</option></select><span>清晰度</span><input type="range" id="cqlt" min="1" max="100" value="90"><span id="eqv" class="ctl-val">90%</span></span><span class="psep"></span><span class="ctl-g"><span>限制 ≤</span><input type="number" id="ekb" min="1" max="102400" placeholder="不限" style="width:64px"><span>KB</span><span id="eest"></span></span></div><div class="vbar-g"><button class="btn sm sub" id="icp">复制</button><button class="btn sm pri" id="cdl">导出</button></div></div><div class="panel hidden" id="icolor"><div class="vbar-g"><span class="ctl-g"><span>亮度</span><input type="range" id="cbr" min="0" max="200" value="100"><span id="cbrv" class="ctl-val">100%</span></span><span class="ctl-g"><span>对比</span><input type="range" id="cco" min="0" max="200" value="100"><span id="ccov" class="ctl-val">100%</span></span><span class="ctl-g"><span>饱和</span><input type="range" id="csa" min="0" max="200" value="100"><span id="csav" class="ctl-val">100%</span></span><span class="ctl-g"><span>色相</span><input type="range" id="chu" min="-180" max="180" value="0"><span id="chuv" class="ctl-val">0°</span></span><span class="ctl-g"><span>模糊</span><input type="range" id="cbl" min="0" max="20" step="0.5" value="0"><span id="cblv" class="ctl-val">0</span></span><button class="btn sm sub" id="cgr">黑白</button><button class="btn sm sub" id="cinv">反色</button></div><div class="vbar-g"><canvas class="hist-cv" id="ihist" width="128" height="28" title="RGB 直方图"></canvas></div></div><div class="stage img-stage" id="istg"><img id="iimg" src="${url}"><div class="img-sel" id="isel"></div><button class="zoom-pill" id="zpill">100%</button>${document.fullscreenEnabled?'<button class="zoom-pill" id="ifs" style="right:68px">全屏</button>':''}</div><div id="qrSlot"></div><div id="gifSlot"></div>${exif?`<div class="kv-grid">${Object.entries(exif).map(([k,v])=>`<div><b>${esc(k)}</b>${esc(v)}</div>`).join('')}</div>`:''}`;
    const img=$('iimg'),stg=$('istg'),zpill=$('zpill'),isel=$('isel');
    paintRange($('escale'));paintRange($('cqlt'));
    const apply=()=>{img.style.transform=`translate(${px}px,${py}px) scale(${zm})`;zpill.textContent=Math.round(zm*100)+'%'};
    const setTool=t=>{tool=(tool===t?'':t);$('ecrop').classList.toggle('on',tool==='crop');$('emosaic').classList.toggle('on',tool==='mosaic');stg.classList.toggle('tool',!!tool);if(tool)toast(tool==='crop'?'在图片上拖框即可裁切':'在图片上拖框即可打码')};
    const syncUndo=()=>{$('eundo')?.classList.toggle('hidden',!hist.length)};
    const pushHist=()=>{hist.push({crop:cropRect?{...cropRect}:null,mosaics:mosaics.map(m=>({...m}))});if(hist.length>20)hist.shift();syncUndo()};
    syncUndo();
    stg.onwheel=e=>{e.preventDefault();const{dy}=normWheelPx(e);const factor=Math.exp(-Math.max(-180,Math.min(180,dy))*(e.ctrlKey?0.006:0.0018));zm=Math.max(.12,Math.min(12,zm*factor));apply()};
    let sx=0,sy=0,boxOn=false;
    stg.onpointerdown=e=>{
      if(e.target.closest('.zoom-pill'))return;
      if(tool){
        const r=stg.getBoundingClientRect();sx=e.clientX-r.left;sy=e.clientY-r.top;boxOn=true;
        isel.style.display='block';isel.style.left=sx+'px';isel.style.top=sy+'px';isel.style.width='0px';isel.style.height='0px';
        stg.setPointerCapture(e.pointerId);return;
      }
      drag=true;lx=e.clientX;ly=e.clientY;stg.setPointerCapture(e.pointerId);
    };
    stg.onpointermove=e=>{
      if(boxOn){
        const r=stg.getBoundingClientRect(),cx=e.clientX-r.left,cy=e.clientY-r.top;
        isel.style.left=Math.min(sx,cx)+'px';isel.style.top=Math.min(sy,cy)+'px';
        isel.style.width=Math.abs(cx-sx)+'px';isel.style.height=Math.abs(cy-sy)+'px';return;
      }
      if(!drag)return;px+=e.clientX-lx;py+=e.clientY-ly;lx=e.clientX;ly=e.clientY;apply();
    };
    stg.onpointerup=e=>{
      if(boxOn){
        boxOn=false;isel.style.display='none';
        const sr=stg.getBoundingClientRect(),ir=img.getBoundingClientRect();
        const x1=Math.max(ir.left,Math.min(sr.left+sx,e.clientX)),x2=Math.min(ir.right,Math.max(sr.left+sx,e.clientX));
        const y1=Math.max(ir.top,Math.min(sr.top+sy,e.clientY)),y2=Math.min(ir.bottom,Math.max(sr.top+sy,e.clientY));
        if(x2-x1>6&&y2-y1>6&&ir.width>0&&ir.height>0){
          const rx=(x1-ir.left)/ir.width,ry=(y1-ir.top)/ir.height,rw=(x2-x1)/ir.width,rh=(y2-y1)/ir.height;
          if(tool==='crop'){
            pushHist();
            const cur=cropRect||{x:0,y:0,w:1,h:1};
            cropRect={x:cur.x+rx*cur.w,y:cur.y+ry*cur.h,w:rw*cur.w,h:rh*cur.h};
            const[ew0,eh0]=effSize();$('ew').value=ew0;$('eh').value=eh0;$('escale').value=100;
            setTool('');est(true);
          }else if(tool==='mosaic'){
            pushHist();
            const cur=cropRect||{x:0,y:0,w:1,h:1};
            mosaics.push({x:cur.x+rx*cur.w,y:cur.y+ry*cur.h,w:rw*cur.w,h:rh*cur.h});
            est(true);
          }
        }
        return;
      }
      drag=false;
    };
    zpill.onclick=()=>{zm=1;px=0;py=0;apply()};
    if($('ifs')){const syncFs=()=>{if($('ifs'))$('ifs').textContent=isElemFullscreen(stg)?'退出全屏':'全屏'};$('ifs').onclick=()=>toggleFullscreenCompat(stg,syncFs);document.addEventListener('fullscreenchange',syncFs);document.addEventListener('webkitfullscreenchange',syncFs);S.tasks.push(()=>{exitAnyFullscreen();document.removeEventListener('fullscreenchange',syncFs);document.removeEventListener('webkitfullscreenchange',syncFs)})}
    if($('epick'))$('epick').onclick=async()=>{try{const r=await new EyeDropper().open();if(r?.sRGBHex)copyTxt(r.sRGBHex,'已复制颜色 '+r.sRGBHex)}catch{}};
    const getOriented=()=>{
      const baseImg=srcImg||img,[fw,fh]=fullSize();
      if(!rot&&!flipX&&!cropRect&&!mosaics.length)return{src:baseImg,w:fw,h:fh};
      const oc=document.createElement('canvas');oc.width=fw;oc.height=fh;
      const ox=oc.getContext('2d');ox.save();ox.translate(fw/2,fh/2);if(rot)ox.rotate(rot*Math.PI/180);if(flipX)ox.scale(-1,1);
      ox.drawImage(baseImg,-nw/2,-nh/2,nw,nh);ox.restore();
      if(mosaics.length){
        const blk=Math.max(8,Math.round(Math.min(fw,fh)/65));
        for(const m of mosaics){
          const mx=Math.max(0,Math.floor(m.x*fw)),my=Math.max(0,Math.floor(m.y*fh)),mw=Math.max(1,Math.ceil(m.w*fw)),mh=Math.max(1,Math.ceil(m.h*fh));
          const sw=Math.max(1,Math.round(mw/blk)),sh=Math.max(1,Math.round(mh/blk)),tc=document.createElement('canvas');tc.width=sw;tc.height=sh;
          tc.getContext('2d').drawImage(oc,mx,my,mw,mh,0,0,sw,sh);
          ox.save();ox.imageSmoothingEnabled=false;ox.drawImage(tc,0,0,sw,sh,mx,my,mw,mh);ox.restore();freeCv(tc);
        }
      }
      if(!cropRect)return{src:oc,w:fw,h:fh};
      const cx=Math.max(0,Math.round(cropRect.x*fw)),cy=Math.max(0,Math.round(cropRect.y*fh)),cw=Math.max(1,Math.min(fw-cx,Math.round(cropRect.w*fw))),ch=Math.max(1,Math.min(fh-cy,Math.round(cropRect.h*fh)));
      const cc=document.createElement('canvas');cc.width=cw;cc.height=ch;
      cc.getContext('2d').drawImage(oc,cx,cy,cw,ch,0,0,cw,ch);freeCv(oc);
      return{src:cc,w:cw,h:ch};
    };
    const mkCanvas=(scale=1)=>{
      const[ew0,eh0]=effSize();
      const [w,h]=clampCanvasDims((+$('ew').value||ew0)*scale,(+$('eh').value||eh0)*scale),mime=$('cfmt').value;
      const c=document.createElement('canvas');c.width=w;c.height=h;
      const bg=(mime==='image/jpeg'||mime==='application/pdf')?'#ffffff':'',fit=locked?'stretch':$('efit').value;
      const ori=getOriented(),st=stepDownSource(ori.src,ori.w,ori.h,w,h),ctx=c.getContext('2d'),flt=filterStr();
      const useNativeFlt=flt!=='none'&&supportsCanvas2dFilter();
      if(useNativeFlt)ctx.filter=flt;
      drawFitted(ctx,st.src,st.w,st.h,w,h,fit,bg);
      if(useNativeFlt)ctx.filter='none';
      else if(flt!=='none')applyPixelFiltersFallback(ctx,w,h,adj);
      if(st.src!==ori.src)freeCv(st.src);if(ori.src!==(srcImg||img))freeCv(ori.src);
      return{c,w,h,mime};
    };
    let estT,previewSeq=0;S.tasks.push(()=>{clearTimeout(estT);previewSeq++});
    const origMeta=()=>`${nw}×${nh} · ${fmtSize(file.size)}`;
    const syncFmtUi=()=>{
      const isPng=$('cfmt').value==='image/png',hasCap=+$('ekb').value>0;
      $('cqlt').disabled=isPng||hasCap;
      $('eqv').textContent=hasCap?'自动':isPng?'无损':$('cqlt').value+'%';
      $('eflip').classList.toggle('on',flipX);
      paintRange($('escale'));paintRange($('cqlt'));
    };
    const getKey=()=>`${$('ew').value}x${$('eh').value}|${locked?1:0}|${$('efit').value}|${$('cfmt').value}|${$('cqlt').value}|${rot}|${flipX?1:0}|${JSON.stringify(cropRect)}|${mosaics.length}|${filterStr()}`;
    const drawHist=cvSrc=>{
      const hc=$('ihist');if(!hc||!colorOpen)return;
      const s0=document.createElement('canvas');s0.width=128;s0.height=72;
      const sx0=s0.getContext('2d');sx0.drawImage(cvSrc,0,0,128,72);
      const d=sx0.getImageData(0,0,128,72).data;freeCv(s0);
      const rH=new Uint32Array(64),gH=new Uint32Array(64),bH=new Uint32Array(64);
      for(let i=0;i<d.length;i+=4){rH[d[i]>>2]++;gH[d[i+1]>>2]++;bH[d[i+2]>>2]++}
      const mx=Math.max(1,...rH,...gH,...bH),ctx=hc.getContext('2d');ctx.clearRect(0,0,128,28);
      const plot=(arr,col)=>{ctx.fillStyle=col;for(let i=0;i<64;i++){const bh=Math.round(arr[i]/mx*26);ctx.fillRect(i*2,28-bh,2,bh)}};
      plot(rH,'rgba(239,68,68,.55)');plot(gH,'rgba(34,197,94,.55)');plot(bH,'rgba(59,130,246,.55)');
    };
    const est=(livePreview=true)=>{
      syncFmtUi();if(!nw||!srcImg)return;
      if(+$('ekb').value>0){cacheKey='';cacheBlob=null;$('eest').textContent=`${origMeta()} → ≤ ${+$('ekb').value} KB`;return}
      const seq=++previewSeq,key=getKey(),wEst=+$('ew').value||nw,hEst=+$('eh').value||nh;
      clearTimeout(estT);estT=setTimeout(async()=>{
        if(!$('ew')||!$('eh')||!$('cfmt')||!$('cqlt')||!$('eest'))return;
        const{c,w,h,mime}=mkCanvas();if(w*h>268435456){freeCv(c);if($('eest'))$('eest').textContent='尺寸过大';return}
        drawHist(c);
        const m=mime==='application/pdf'?'image/jpeg':mime,b=await canvasBlob(c,m,+$('cqlt').value/100);
        freeCv(c);
        if(seq!==previewSeq||!$('eest'))return;
        if(b){cacheKey=key;cacheBlob=b;cacheW=w;cacheH=h}else{cacheKey='';cacheBlob=null}
        $('eest').textContent=b?`${origMeta()} → 约 ${fmtSize(b.size)}`:'超出画布上限';
        if(livePreview&&b&&img.isConnected){dropPrev();prevUrl=URL.createObjectURL(b);img.src=prevUrl}
      },wEst*hEst>4e6?260:120);
    };
    const loader=new Image();
    if(file.size>=3*1024*1024)Prog.show(`正在解码大图 ${file.name} (${fmtSize(file.size)})...`,-1);
    img.onerror=async()=>{
      if(openId!==S.openSeq||S.viewMode!=='render')return;
      const ex=extOf(file.name);
      if(/^(heic|heif)$/i.test(ex)&&window.ProEngines&&!loader._heicTried){
        loader._heicTried=true;
        Prog.show('正在解码 HEIC...',-1);await tickUI();
        try{
          const b=await window.ProEngines.decodeHeicBlob(file,'image/png',1,Prog);
          const u2=mkUrl(b);img.src=u2;loader.src=u2;return;
        }catch{}finally{Prog.hide()}
      }
      Prog.hide();
      const tip=/^(heic|heif)$/i.test(ex)?'当前浏览器不支持原生解码 HEIC/HEIF，且离线解码失败，请用 Safari 打开。':`当前浏览器无法直接解码此图像格式 (.${ex||'img'})，可切换底层十六进制检视。`;
      $('view').innerHTML=`<div style="padding:48px 20px;text-align:center;color:var(--fg3)"><p>${esc(tip)}</p><button class="btn sm sub" id="imgHexBtn" style="margin-top:12px">查看十六进制</button></div>`;
      const hb=$('imgHexBtn');if(hb)hb.onclick=()=>renderHex(file,u8);
    };
    loader.onload=async()=>{
      if(openId!==S.openSeq||S.viewMode!=='render')return;Prog.hide();
      srcImg=loader;nw=loader.naturalWidth||1024;nh=loader.naturalHeight||1024;
      $('ew').value=nw;$('eh').value=nh;$('escale').value=100;paintRange($('escale'));
      est(false);
      if(!isSvg&&'BarcodeDetector' in window){
        try{
          const det=new BarcodeDetector({formats:['qr_code']}),res=await det.detect(loader);
          if(res.length&&res[0].rawValue){
            const val=res[0].rawValue,isUrl=/^https?:\/\//i.test(val);
            $('qrSlot').innerHTML=`<div class="qr-bar"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">识别到二维码：${esc(val)}</span><div class="vbar-g">${isUrl?`<a class="btn sm pri" href="${esc(safeHref(val))}" target="_blank" rel="noopener noreferrer">打开</a>`:''}<button class="btn sm sub" id="qrcp">复制</button></div></div>`;
            $('qrcp').onclick=()=>copyTxt(val);
          }
        }catch{}
      }
    };
    loader.src=url;
    $('ecrop').onclick=()=>setTool('crop');
    $('emosaic').onclick=()=>setTool('mosaic');
    $('eundo').onclick=()=>{const prev=hist.pop();if(!prev)return;cropRect=prev.crop;mosaics=prev.mosaics;syncUndo();const[ew0,eh0]=effSize();$('ew').value=ew0;$('eh').value=eh0;$('escale').value=100;est(true)};
    $('escale').oninput=()=>{
      const[ew0,eh0]=effSize();if(!ew0||!eh0)return;
      const pct=Math.max(1,Math.min(400,+$('escale').value||100))/100;
      $('ew').value=Math.max(1,Math.min(16384,Math.round(ew0*pct)));
      $('eh').value=Math.max(1,Math.min(16384,Math.round(eh0*pct)));
      est(true);
    };
    $('erot').onclick=()=>{rot=(rot+90)%360;cropRect=null;mosaics=[];hist=[];syncUndo();const[ew0,eh0]=effSize();$('ew').value=ew0;$('eh').value=eh0;$('escale').value=100;est(true)};
    if($('eocr'))$('eocr').onclick=async()=>{
      if(!window.ProEngines){toast('OCR 引擎未就绪');return}
      try{
        const[ow,oh]=effSize(),os=Math.min(1,2048/Math.max(1,ow,oh)),cv=mkCanvas(os);
        const text=await window.ProEngines.runOcr(cv,'chi_sim+eng',Prog);
        freeCv(cv);
        let box=$('ocrBox');
        if(!box){box=document.createElement('div');box.id='ocrBox';box.className='ocr-box';$('view').appendChild(box)}
        box.innerHTML=`<div style="display:flex;align-items:center;justify-content:space-between;gap:8px"><b>OCR 识别结果</b><div class="vbar-g"><button class="btn sm sub" id="ocrCp">复制</button><button class="btn sm sub" id="ocrDl">下载 TXT</button></div></div><pre>${esc(text||'未识别到文字')}</pre>`;
        $('ocrCp').onclick=()=>copyTxt(text);
        $('ocrDl').onclick=()=>dlBlob(new Blob([text],{type:'text/plain;charset=utf-8'}),stemOf(file.name)+'_OCR.txt');
        box.scrollIntoView({behavior:'smooth',block:'nearest'});
      }catch(err){Prog.hide();toast('OCR 识别失败：'+(err?.message||''))}
    };
    if($('ebg'))$('ebg').onclick=async()=>{
      if(!window.ProEngines){toast('抠图引擎未就绪');return}
      try{
        const[bw,bh]=effSize(),bs=Math.min(1,1600/Math.max(1,bw,bh)),cv=mkCanvas(bs);
        const {blob,mode}=await window.ProEngines.removeBackground(cv,Prog);
        freeCv(cv);Prog.hide();
        if(blob){dlBlob(blob,stemOf(file.name)+'_透明去背.png');toast(mode==='AI'?'AI 抠图完成':'边缘自适应抠图完成')}
      }catch(err){Prog.hide();toast('去背景失败：'+(err?.message||''))}
    };
    if($('eexif'))$('eexif').onclick=async()=>{
      const cv=mkCanvas(1);
      const b=await canvasBlob(cv,'image/jpeg',.94);freeCv(cv);
      if(b){dlBlob(b,stemOf(file.name)+'_无EXIF.jpg');toast('已清除 GPS/相机 EXIF 隐私并导出')}
    };
    $('eflip').onclick=()=>{flipX=!flipX;est(true)};
    $('ecolor').onclick=()=>{colorOpen=!colorOpen;$('icolor').classList.toggle('hidden',!colorOpen);$('ecolor').classList.toggle('on',colorOpen);['cbr','cco','csa','chu','cbl'].forEach(id=>paintRange($(id)));if(colorOpen&&srcImg){const{c}=mkCanvas(.25);drawHist(c);freeCv(c)}};
    const bindAdj=(id,key,suf)=>{$(id).oninput=e=>{adj[key]=+e.target.value;$(id+'v').textContent=e.target.value+suf;paintRange(e.target);est(true)}};
    bindAdj('cbr','br','%');bindAdj('cco','co','%');bindAdj('csa','sa','%');bindAdj('chu','hu','°');bindAdj('cbl','bl','');
    $('cgr').onclick=()=>{adj.gr=!adj.gr;$('cgr').classList.toggle('on',adj.gr);est(true)};
    $('cinv').onclick=()=>{adj.inv=!adj.inv;$('cinv').classList.toggle('on',adj.inv);est(true)};
    if($('egif'))$('egif').onclick=async()=>{
      const slot=$('gifSlot');
      if(slot.innerHTML){slot.innerHTML='';$('egif').classList.remove('on');return}
      $('egif').disabled=true;$('egif').textContent='拆帧中...';
      try{
        const dec=new ImageDecoder({data:file.stream(),type:'image/gif'});await dec.tracks.ready;
        const cnt=Math.min(200,dec.tracks.selectedTrack?.frameCount||1);
        const frames=[];
        for(let i=0;i<cnt;i++){
          const{image}=await dec.decode({frameIndex:i});
          const fc=document.createElement('canvas');fc.width=image.displayWidth;fc.height=image.displayHeight;
          fc.getContext('2d').drawImage(image,0,0);
          const durMs=Math.round((image.duration||100000)/1000);
          image.close();
          const b=await canvasBlob(fc,'image/png');freeCv(fc);
          if(b)frames.push({blob:b,url:mkUrl(b),durMs});
        }
        dec.close();
        $('egif').classList.add('on');
        slot.innerHTML=`<div class="card" style="margin-top:12px"><div class="card-hd"><span>GIF 共 ${frames.length} 帧</span><button class="btn sm pri" id="gifZip">打包全部帧 (ZIP)</button></div><div class="gif-grid" id="gifGrid">${frames.map((f,i)=>`<div class="gif-card" data-gf="${i}" title="点击下载此帧"><img src="${f.url}"><div class="gif-cap"><span>#${i+1}</span><span>${f.durMs}ms</span></div></div>`).join('')}</div></div>`;
        slot.querySelectorAll('[data-gf]').forEach(el=>el.onclick=()=>{const i=+el.dataset.gf;dlBlob(frames[i].blob,`${stemOf(file.name)}_帧${String(i+1).padStart(3,'0')}.png`)});
        $('gifZip').onclick=async()=>{toast('正在打包...');const ents=[];for(let i=0;i<frames.length;i++)ents.push({name:`frame_${String(i+1).padStart(3,'0')}.png`,data:new Uint8Array(await frames[i].blob.arrayBuffer())});dlBlob(buildZip(ents),`${stemOf(file.name)}_${frames.length}帧.zip`)};
      }catch{toast('当前浏览器不支持 GIF 拆帧或文件非动图')}
      finally{$('egif').disabled=false;$('egif').textContent='拆帧'}
    };
    $('erst').onclick=()=>{
      rot=0;flipX=false;cropRect=null;mosaics=[];hist=[];syncUndo();cacheKey='';cacheBlob=null;Object.assign(adj,{br:100,co:100,sa:100,hu:0,bl:0,gr:false,inv:false});$('cbr').value=100;$('cbrv').textContent='100%';$('cco').value=100;$('ccov').textContent='100%';$('csa').value=100;$('csav').textContent='100%';$('chu').value=0;$('chuv').textContent='0°';$('cbl').value=0;$('cblv').textContent='0';$('cgr').classList.remove('on');$('cinv').classList.remove('on');['cbr','cco','csa','chu','cbl'].forEach(id=>paintRange($(id)));setTool('');locked=true;zm=1;px=0;py=0;apply();
      $('elock').classList.add('on');$('elock').textContent='锁定比例';$('efit').classList.add('hidden');
      $('ew').value=nw;$('eh').value=nh;$('escale').value=100;$('cqlt').value=90;$('ekb').value='';
      dropPrev();img.src=url;est(false);toast('已还原');
    };
    $('elock').onclick=()=>{const[ew0,eh0]=effSize();locked=!locked;$('elock').classList.toggle('on',locked);$('elock').textContent=locked?'锁定比例':'自由尺寸';$('efit').classList.toggle('hidden',locked);if(locked&&ew0&&eh0)$('eh').value=Math.max(1,Math.round((+$('ew').value||ew0)*eh0/ew0));est(true)};
    $('ew').oninput=()=>{const[ew0,eh0]=effSize();if(locked&&ew0)$('eh').value=Math.max(1,Math.round(+$('ew').value*eh0/ew0));if(ew0)$('escale').value=Math.max(1,Math.min(400,Math.round((+$('ew').value||ew0)/ew0*100)));est(true)};
    $('eh').oninput=()=>{const[ew0,eh0]=effSize();if(locked&&eh0)$('ew').value=Math.max(1,Math.round(+$('eh').value*ew0/eh0));if(eh0)$('escale').value=Math.max(1,Math.min(400,Math.round((+$('eh').value||eh0)/eh0*100)));est(true)};
    $('efit').onchange=()=>est(true);$('cfmt').onchange=()=>est(true);$('cqlt').oninput=()=>est(true);$('ekb').oninput=()=>est(false);
    if($('iqRot'))$('iqRot').onclick=()=>$('erot')?.click();
    if($('iqCrop'))$('iqCrop').onclick=()=>{if(!panelOpen){panelOpen=true;$('ipanel')?.classList.remove('hidden');$('iqAdv')?.classList.add('on')}$('ecrop')?.click()};
    if($('iqOcr'))$('iqOcr').onclick=()=>$('eocr')?.click();
    if($('iqAdv'))$('iqAdv').onclick=()=>{panelOpen=!panelOpen;$('ipanel')?.classList.toggle('hidden',!panelOpen);$('iqAdv')?.classList.toggle('on',panelOpen)};
    if($('iqCopy'))$('iqCopy').onclick=()=>$('icp')?.click();
    if($('iqDl'))$('iqDl').onclick=()=>$('cdl')?.click();
    $('icp').onclick=async()=>{
      if(!navigator.clipboard?.write||typeof ClipboardItem==='undefined'){toast('当前浏览器不支持复制图片');return}
      const{c}=mkCanvas(1),b=await canvasBlob(c,'image/png');freeCv(c);
      if(b)navigator.clipboard.write([new ClipboardItem({'image/png':b})]).then(()=>toast('已复制图片')).catch(()=>toast('复制失败'));
    };
    $('cdl').onclick=async()=>{
      const mime=$('cfmt').value,encMime=mime==='application/pdf'?'image/jpeg':mime,capBytes=(+$('ekb').value||0)*1024,key=getKey();
      if(!capBytes&&cacheBlob&&cacheKey===key){
        if(mime==='application/pdf')dlBlob(buildImagesPdf([{w:cacheW,h:cacheH,jpg:new Uint8Array(await cacheBlob.arrayBuffer())}]),stemOf(file.name)+'.pdf');
        else dlBlob(cacheBlob,`${stemOf(file.name)}_${cacheW}x${cacheH}.${mime.split('/')[1].replace('jpeg','jpg')}`);
        return;
      }
      const base=mkCanvas(1);
      if(base.w*base.h>268435456){freeCv(base.c);toast('像素面积超出浏览器画布上限，请调小宽高');return}
      $('cdl').disabled=true;$('cdl').textContent='处理中...';
      try{
        let outBlob=null,outW=base.w,outH=base.h;
        if(!capBytes){
          outBlob=await canvasBlob(base.c,encMime,+$('cqlt').value/100);
        }else{
          if(encMime!=='image/png'){
            let lo=.01,hi=1,best=null;
            for(let i=0;i<8;i++){const mid=(lo+hi)/2,b=await canvasBlob(base.c,encMime,mid);if(b&&b.size<=capBytes){best=b;lo=mid}else hi=mid}
            if(best)outBlob=best;
          }else{const b0=await canvasBlob(base.c,encMime);if(b0&&b0.size<=capBytes)outBlob=b0}
          if(!outBlob){
            let lo=.02,hi=1,best=null,bw=outW,bh=outH;
            for(let i=0;i<7;i++){const mid=(lo+hi)/2,sub=mkCanvas(mid),b=await canvasBlob(sub.c,encMime,encMime==='image/png'?undefined:.65);freeCv(sub.c);if(b&&b.size<=capBytes){best=b;bw=sub.w;bh=sub.h;lo=mid}else hi=mid}
            if(best){outBlob=best;outW=bw;outH=bh}
            else{const fb=mkCanvas(.02);outBlob=await canvasBlob(fb.c,encMime,.05);outW=fb.w;outH=fb.h;freeCv(fb.c)}
          }
        }
        if(!outBlob){toast('导出失败，请调小尺寸');return}
        if(mime==='application/pdf')dlBlob(buildImagesPdf([{w:outW,h:outH,jpg:new Uint8Array(await outBlob.arrayBuffer())}]),stemOf(file.name)+'.pdf');
        else dlBlob(outBlob,`${stemOf(file.name)}_${outW}x${outH}.${mime.split('/')[1].replace('jpeg','jpg')}`);
      }finally{freeCv(base.c);$('cdl').disabled=false;$('cdl').textContent='导出'}
    };
  };
  if(isSvg)setCenterToggle(['图像','源码'],0,drawView);
  setAction('编辑 / 压缩',[{name:'展开 / 收起参数面板',fn:()=>{panelOpen=!panelOpen;$('ipanel')?.classList.toggle('hidden',!panelOpen);$('iqAdv')?.classList.toggle('on',panelOpen)}}]);
  drawView(0);
}

/* ==================== 10. PDF / MEDIA (VIDEO & AUDIO STUDIO) / FONT / 3D ==================== */
function parseClassicPdf(u8){
  const txt=new TextDecoder('latin1').decode(u8);
  if(/\/Encrypt\b/.test(txt))throw new Error('暂不支持加密 PDF 的结构拆分/合并');
  if(/\/Type\s*\/ObjStm\b/.test(txt))throw new Error('该 PDF 使用了压缩对象流(PDF 1.5+)，建议通过打印面板另存页码');
  const objs=new Map(),re=/(\d+)\s+0\s+obj\b([\s\S]*?)\bendobj\b/g;let m;
  while((m=re.exec(txt)))objs.set(+m[1],{raw:m[2],start:m.index,end:re.lastIndex});
  if(!objs.size)throw new Error('未能解析该 PDF 对象结构');
  const rootM=txt.match(/\/Root\s+(\d+)\s+0\s+R/);if(!rootM)throw new Error('缺少 PDF 根节点');
  const pages=[];
  const walkPages=id=>{
    const o=objs.get(id);if(!o)return;
    const kidsM=o.raw.match(/\/Kids\s*\[([\s\S]*?)\]/);
    if(kidsM){let km;const kr=/(\d+)\s+0\s+R/g;while((km=kr.exec(kidsM[1])))walkPages(+km[1])}
    else if(/\/Type\s*\/Page\b/.test(o.raw))pages.push(id);
  };
  const rootObj=objs.get(+rootM[1]),pagesM=rootObj?.raw.match(/\/Pages\s+(\d+)\s+0\s+R/);
  if(pagesM)walkPages(+pagesM[1]);
  if(!pages.length)throw new Error('未识别到 PDF 页面列表');
  return{u8,txt,objs,pages};
}
function assemblePdfFromPages(pageSpecs){
  const enc=new TextEncoder(),hdr=new Uint8Array([0x25,0x50,0x44,0x46,0x2D,0x31,0x2E,0x34,0x0A,0x25,0xE2,0xE3,0xCF,0xD3,0x0A]);
  const chunks=[hdr],offs=[0];let pos=hdr.length,nextId=3;
  const push=x=>{const b=typeof x==='string'?enc.encode(x):x;chunks.push(b);pos+=b.length};
  const addObj=(id,bytes)=>{offs[id]=pos;push(`${id} 0 obj\n`);push(bytes);push('\nendobj\n')};
  const outPageIds=[],bodyJobs=[];
  for(const sp of pageSpecs){
    const doc=sp.doc,map=new Map(),queue=[sp.pageId];
    while(queue.length){
      const oid=queue.shift();if(map.has(oid))continue;
      const o=doc.objs.get(oid);if(!o)continue;
      const nid=nextId++;map.set(oid,nid);
      let rm;const rr=/(\d+)\s+0\s+R/g;
      while((rm=rr.exec(o.raw))){const ref=+rm[1];if(!map.has(ref)&&doc.objs.has(ref)&&!new RegExp('/Parent\\s+'+ref+'\\s+0\\s+R').test(o.raw))queue.push(ref)}
    }
    outPageIds.push(map.get(sp.pageId));
    for(const[oid,nid] of map){
      const o=doc.objs.get(oid),stIdx=o.raw.indexOf('stream');
      if(stIdx>=0){
        const dictPart=o.raw.slice(0,stIdx).replace(/\/Parent\s+\d+\s+0\s+R/g,'/Parent 2 0 R').replace(/(\d+)\s+0\s+R/g,(_,r)=>map.has(+r)?`${map.get(+r)} 0 R`:`${r} 0 R`);
        const rawStart=doc.txt.indexOf('stream',o.start),rawEnd=doc.txt.indexOf('endobj',rawStart);
        const tailBytes=doc.u8.subarray(rawStart,rawEnd);
        const dictBytes=enc.encode(dictPart);
        const combined=new Uint8Array(dictBytes.length+tailBytes.length);combined.set(dictBytes,0);combined.set(tailBytes,dictBytes.length);
        bodyJobs.push([nid,combined]);
      }else{
        const rewritten=o.raw.replace(/\/Parent\s+\d+\s+0\s+R/g,'/Parent 2 0 R').replace(/(\d+)\s+0\s+R/g,(_,r)=>map.has(+r)?`${map.get(+r)} 0 R`:`${r} 0 R`);
        bodyJobs.push([nid,enc.encode(rewritten.trim())]);
      }
    }
  }
  addObj(1,enc.encode('<< /Type /Catalog /Pages 2 0 R >>'));
  addObj(2,enc.encode(`<< /Type /Pages /Count ${outPageIds.length} /Kids [${outPageIds.map(i=>i+' 0 R').join(' ')}] >>`));
  for(const[id,bytes] of bodyJobs)addObj(id,bytes);
  const xrefPos=pos;
  push(`xref\n0 ${nextId}\n0000000000 65535 f \n`);
  for(let i=1;i<nextId;i++)push(String(offs[i]).padStart(10,'0')+' 00000 n \n');
  push(`trailer\n<< /Size ${nextId} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`);
  return new Blob(chunks,{type:'application/pdf'});
}
function parsePageRanges(spec,maxP){
  const out=[],seen=new Set();
  if(!maxP||maxP<1)return out;
  for(const part of String(spec||'').split(/[,，\s]+/).filter(Boolean)){
    const m=part.match(/^(\d+)(?:-(\d+))?$/);if(!m)continue;
    const r1=+m[1],r2=m[2]!==undefined?+m[2]:r1;
    if(r1<1&&r2<1)continue;
    if(r1>maxP&&r2>maxP)continue;
    const a=Math.max(1,Math.min(maxP,Math.min(r1,r2)));
    const b=Math.max(1,Math.min(maxP,Math.max(r1,r2)));
    for(let i=a;i<=b;i++){if(!seen.has(i)){seen.add(i);out.push(i)}}
  }
  return out;
}
function renderMediaBoard(files,kind){
  clearUrls();S.file=null;S.stack=[];
  let list=[...files];
  const isAud=kind==='audio';
  const fmts=isAud?[
    {label:'MP3 192k (FFmpeg)',ext:'mp3',mime:'audio/mpeg',kind:'ff',args:['-c:a','libmp3lame','-b:a','192k']},
    {label:'MP3 320k (FFmpeg)',ext:'mp3',mime:'audio/mpeg',kind:'ff',args:['-c:a','libmp3lame','-b:a','320k']},
    {label:'M4A AAC (FFmpeg)',ext:'m4a',mime:'audio/mp4',kind:'ff',args:['-c:a','aac','-b:a','192k']},
    {label:'FLAC 无损 (FFmpeg)',ext:'flac',mime:'audio/flac',kind:'ff',args:['-c:a','flac']},
    {label:'WAV 无损',ext:'wav',mime:'audio/wav',kind:'wav'},
    {label:'OGG Vorbis (FFmpeg)',ext:'ogg',mime:'audio/ogg',kind:'ff',args:['-c:a','libvorbis','-q:a','5']}
  ]:[
    {label:'MP4 换封装，不重新编码 (FFmpeg)',ext:'mp4',mime:'video/mp4',kind:'ff',args:['-c','copy','-movflags','+faststart']},
    {label:'MP4 H.264 (FFmpeg)',ext:'mp4',mime:'video/mp4',kind:'ff',args:['-c:v','libx264','-preset','veryfast','-crf','23','-c:a','aac','-b:a','160k']},
    {label:'WebM VP9 (FFmpeg)',ext:'webm',mime:'video/webm',kind:'ff',args:['-c:v','libvpx-vp9','-crf','32','-b:v','0','-c:a','libopus']},
    {label:'MOV (FFmpeg)',ext:'mov',mime:'video/quicktime',kind:'ff',args:['-c:v','libx264','-preset','veryfast','-crf','23','-c:a','aac']},
    {label:'批量提取 MP3 音频 (FFmpeg)',ext:'mp3',mime:'audio/mpeg',kind:'ff',args:['-vn','-c:a','libmp3lame','-b:a','192k']}
  ];
  let selIdx=0;
  setHeader(`批量${isAud?'音频':'视频'} (${list.length} 个)`,true);
  const runQueue=async(mode)=>{
    if(!list.length)return;
    const fmt=fmts[selIdx];
    let dirHandle=null;
    if(mode==='dir'){
      if(typeof window.showDirectoryPicker!=='function'){toast('当前浏览器不支持直存文件夹');return}
      try{dirHandle=await window.showDirectoryPicker({mode:'readwrite'})}catch{return}
    }
    const ents=[];let ok=0;
    for(let i=0;i<list.length;i++){
      if(Prog.canceled)break;
      const f=list[i];
      try{
        let blob=null;
        if(fmt.kind==='wav'){
          Prog.show(`正在解码转换 ${i+1}/${list.length} · ${f.name}`,(i/list.length)*100,()=>{});await tickUI();
          const AC=window.AudioContext||window.webkitAudioContext,ac=new AC();
          const ab=await ac.decodeAudioData(await f.arrayBuffer());ac.close();
          blob=encodeWav(ab);
        }else if(window.ProEngines){
          blob=await window.ProEngines.transcodeMedia(f,{label:`[${i+1}/${list.length}] ${fmt.label}`,ext:fmt.ext,mime:fmt.mime,args:fmt.args,start:0,duration:0},Prog);
        }
        if(blob){
          const outName=`${stemOf(f.name)}.${fmt.ext}`;
          if(mode==='dir'&&dirHandle){const fh=await dirHandle.getFileHandle(outName,{create:true});const ws=await fh.createWritable();await ws.write(blob);await ws.close()}
          else if(mode==='each')dlBlob(blob,outName);
          else ents.push({name:`${String(i+1).padStart(2,'0')}_${outName}`,data:new Uint8Array(await blob.arrayBuffer())});
          ok++;
        }
      }catch(err){if(err?.message==='CANCELED')break}
    }
    Prog.hide();
    if(mode==='zip'&&ents.length)dlBlob(buildZip(ents),`批量${isAud?'音频':'视频'}_${fmt.ext.toUpperCase()}_${ents.length}个.zip`);
    toast(`批量转码完成：成功 ${ok}/${list.length} 个`);
  };
  setAction('批量导出',[
    {name:'批量转换导出 (ZIP)',fn:()=>runQueue('zip')},
    {name:'逐个转换下载全部',fn:()=>runQueue('each')},
    ...(typeof window.showDirectoryPicker==='function'?[{name:'直存本地文件夹',fn:()=>runQueue('dir')}]:[])
  ]);
  function draw(){
    $('fname').textContent=`批量${isAud?'音频':'视频'} (${list.length} 个)`;
    $('view').innerHTML=`<div class="panel"><div class="vbar-g"><span class="ctl-g"><span>目标格式</span><select id="mbFmt">${fmts.map((f,i)=>`<option value="${i}"${i===selIdx?' selected':''}>${f.label}</option>`).join('')}</select></span><span class="psep"></span><button class="btn sm sub" id="mbAdd">+ 添加${isAud?'音频':'视频'}</button></div><div class="vbar-g">${typeof window.showDirectoryPicker==='function'?'<button class="btn sm sub" id="mbDir">直存文件夹</button>':''}<button class="btn sm pri" id="mbZip">批量转换 ZIP</button></div></div><div id="mbList"></div>`;
    $('mbFmt').onchange=e=>{selIdx=+e.target.value};
    $('mbZip').onclick=()=>runQueue('zip');
    if($('mbDir'))$('mbDir').onclick=()=>runQueue('dir');
    $('mbAdd').onclick=()=>{
      const inp=document.createElement('input');inp.type='file';inp.accept=isAud?'audio/*':'video/*';inp.multiple=true;
      inp.onchange=()=>{const add=[...inp.files];if(add.length){list.push(...add);draw()}};inp.click();
    };
    const box=$('mbList');
    list.forEach((f,i)=>{
      const row=document.createElement('div');row.className='card';row.style.cssText='display:flex;align-items:center;justify-content:space-between;padding:10px 14px;margin-bottom:8px;cursor:pointer';
      row.innerHTML=`<div style="display:flex;align-items:center;gap:10px;min-width:0"><span style="color:var(--fg3);font-variant-numeric:tabular-nums">${i+1}.</span><span style="font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(f.name)}</span><span style="color:var(--fg3);font-size:12px;flex-shrink:0">${fmtSize(f.size)}</span></div><button class="btn sm sub" data-rm="${i}">移除</button>`;
      row.querySelector('[data-rm]').onclick=e=>{e.stopPropagation();list.splice(i,1);if(!list.length)$('homeBtn').click();else draw()};
      row.onclick=()=>openFile(f,null,f.name,true);
      box.appendChild(row);
    });
  }
  draw();
}
function renderPdfBoard(files){
  clearUrls();S.file=null;S.stack=[];
  let list=[...files];
  setHeader(`${list.length} 个 PDF`,true);
  const doMerge=async()=>{
    if(!list.length)return;
    Prog.show(`正在合并 ${list.length} 份 PDF...`,0,()=>{});
    await tickUI();
    try{
      if(window.ProEngines&&typeof window.ProEngines.mergePdfsPro==='function'){
        const blob=await window.ProEngines.mergePdfsPro(list,Prog);
        if(blob){dlBlob(blob,`合并_${list.length}份.pdf`);toast(`已无损合并 ${list.length} 份 PDF`);return}
      }
      const specs=[];
      for(let i=0;i<list.length;i++){
        if(Prog.canceled)break;
        Prog.update(`正在解析 PDF ${i+1}/${list.length} · ${list[i].name}`,(i/list.length)*85);
        await tickUI();
        const doc=parseClassicPdf(new Uint8Array(await list[i].arrayBuffer()));
        doc.pages.forEach(pid=>specs.push({doc,pageId:pid}));
      }
      if(!Prog.canceled&&specs.length){
        Prog.update('正在写入合并 PDF...',95);await tickUI();
        dlBlob(assemblePdfFromPages(specs),`合并_${list.length}份.pdf`);
      }else if(Prog.canceled){toast('已取消合并')}
    }catch(err){toast(err.message||'合并失败')}
    finally{Prog.hide()}
  };
  setAction('保存',[{name:'合并为单个 PDF',fn:doMerge}]);
  function draw(){
    $('fname').textContent=`${list.length} 个 PDF`;
    $('view').innerHTML=`<div class="panel"><div class="vbar-g"><span>拖拽卡片调整合并顺序</span><button class="btn sm sub" id="pdfAdd">+ 添加 PDF</button></div><div class="vbar-g"><button class="btn sm pri" id="pdfMerge">合并为单个 PDF</button></div></div><div id="pdfList"></div>`;
    $('pdfMerge').onclick=doMerge;
    $('pdfAdd').onclick=()=>{const inp=document.createElement('input');inp.type='file';inp.accept='.pdf,application/pdf';inp.multiple=true;inp.onchange=()=>{if(inp.files.length){list.push(...inp.files);draw()}};inp.click()};
    const box=$('pdfList');let dragIdx=-1;
    list.forEach((f,i)=>{
      const card=document.createElement('div');card.className='card';card.draggable=true;card.style.cursor='grab';
      card.innerHTML=`<div class="card-hd" style="margin:0"><span>${i+1}. ${esc(f.name)}</span><div class="vbar-g"><span class="badge">${fmtSize(f.size)}</span><button class="btn sm sub" data-open>预览</button><button class="btn sm sub" data-del>移除</button></div></div>`;
      card.querySelector('[data-open]').onclick=()=>{S.stack.push({board:null,file:f});openFile(f,null,f.name,true)};
      card.querySelector('[data-del]').onclick=()=>{list.splice(i,1);if(!list.length)$('homeBtn').click();else draw()};
      card.ondragstart=()=>dragIdx=i;card.ondragover=e=>e.preventDefault();
      card.ondrop=e=>{e.preventDefault();if(dragIdx<0||dragIdx===i)return;const[m]=list.splice(dragIdx,1);list.splice(i,0,m);draw()};
      box.appendChild(card);
    });
  }
  draw();
}
async function extractPdfImages(u8){
  const imgs=[];
  for(let i=0;i<u8.length-10;i++){
    if(u8[i]===0xFF&&u8[i+1]===0xD8&&u8[i+2]===0xFF&&(u8[i+3]>=0xC0&&u8[i+3]<=0xFE)){
      let j=i+2,foundEnd=-1;
      while(j<u8.length-1){
        if(u8[j]===0xFF&&u8[j+1]===0xD9){foundEnd=j+2;break}
        j++;
      }
      if(foundEnd>i+512&&foundEnd-i<30*1024*1024){
        imgs.push(u8.subarray(i,foundEnd));
        i=foundEnd;
      }
    }
  }
  return imgs;
}
async function extractPdfText(u8){
  const lat=new TextDecoder('latin1').decode(u8);
  const out=[];
  const decodePdfStr=raw=>{
    if(raw.startsWith('<')&&raw.endsWith('>')){
      const hex=raw.slice(1,-1).replace(/\s+/g,'');
      const b=new Uint8Array(Math.floor(hex.length/2));
      for(let i=0;i<b.length;i++)b[i]=parseInt(hex.slice(i*2,i*2+2),16)||0;
      if(b.length>=2&&b[0]===0xFE&&b[1]===0xFF)return new TextDecoder('utf-16be').decode(b.subarray(2));
      return new TextDecoder('utf-8',{fatal:false}).decode(b);
    }
    return raw.replace(/\\([nrtbf()\\]|[0-7]{1,3})/g,(_,e)=>e==='n'?'\n':e==='r'?'\r':e==='t'?'\t':/^[0-7]+$/.test(e)?String.fromCharCode(parseInt(e,8)):e);
  };
  const scanOps=str=>{
    const pieces=[];
    const re=/\((?:\\.|[^\\()])*\)\s*Tj|\[((?:[^\[\]]|\((?:\\.|[^\\()])*\))*)\]\s*TJ|<([0-9A-Fa-f\s]+)>\s*Tj/g;
    let m;
    while((m=re.exec(str))){
      if(m[0].endsWith('TJ')&&m[1]){
        const inner=m[1].match(/\((?:\\.|[^\\()])*\)|<[0-9A-Fa-f\s]+>/g)||[];
        pieces.push(inner.map(x=>x.startsWith('(')?decodePdfStr(x.slice(1,-1)):decodePdfStr(x)).join(''));
      }else if(m[2]){
        pieces.push(decodePdfStr('<'+m[2]+'>'));
      }else{
        const s0=m[0].replace(/\)\s*Tj$/,'').slice(1);
        pieces.push(decodePdfStr(s0));
      }
    }
    const t=pieces.join(' ').replace(/[ \t]+/g,' ').trim();
    if(t&&/[\u4e00-\u9fffA-Za-z0-9]/.test(t))out.push(t);
  };
  const stRe=/stream\r?\n/g;let sm;
  while((sm=stRe.exec(lat))){
    const sStart=sm.index+sm[0].length,sEnd=lat.indexOf('endstream',sStart);
    if(sEnd<0)break;
    const hdr=lat.slice(Math.max(0,sm.index-300),sm.index);
    const rawBytes=u8.subarray(sStart,sEnd);
    if(/\/DCTDecode|\/JPXDecode|\/CCITTFaxDecode/.test(hdr))continue;
    if(/\/FlateDecode/.test(hdr)&&typeof DecompressionStream!=='undefined'){
      try{
        const inf=new Uint8Array(await new Response(new Blob([rawBytes]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
        scanOps(new TextDecoder('latin1').decode(inf));
      }catch{}
    }else if(rawBytes.length<2*1024*1024){
      scanOps(lat.slice(sStart,sEnd));
    }
    stRe.lastIndex=sEnd+9;
  }
  return out.join('\n\n');
}
async function detectPdfEncrypted(file){
  try{
    const tailLen=Math.min(file.size,65536);
    const [hBuf,tBuf]=await Promise.all([
      file.slice(0,Math.min(file.size,32768)).arrayBuffer(),
      file.size>32768?file.slice(file.size-tailLen,file.size).arrayBuffer():Promise.resolve(new ArrayBuffer(0))
    ]);
    const dec=new TextDecoder('latin1');
    const sample=dec.decode(new Uint8Array(hBuf))+'\n'+dec.decode(new Uint8Array(tBuf));
    return /\/Encrypt\b/.test(sample);
  }catch{return false}
}
function renderPdf(file,openId=S.openSeq){
  const url=mkUrl(ensureTypedBlob(file,'application/pdf'));
  const isMobilePdf=/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent||'')||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
  let pdfMode=1,canvasViewer=null,curZoom=1.15;
  const destroyCanvasViewer=()=>{if(canvasViewer){try{canvasViewer.destroy()}catch{}canvasViewer=null}};
  S.tasks.push(destroyCanvasViewer);
  const getRange=()=>$('pdfRng')?.value||'';

  const doExtractImgs=async()=>{
    Prog.show('正在扫描 PDF 内嵌图片...',-1);await tickUI();
    try{
      const u8=new Uint8Array(await file.arrayBuffer());
      const imgs=await extractPdfImages(u8);
      if(!imgs.length){toast('未发现可直接提取的内嵌 JPG 图片（可能是纯矢量/文字 PDF）');return}
      const ents=imgs.map((b,i)=>({name:`${stemOf(file.name)}_图${String(i+1).padStart(2,'0')}.jpg`,data:b}));
      dlBlob(buildZip(ents),`${stemOf(file.name)}_内嵌图片_${imgs.length}张.zip`);
    }finally{Prog.hide()}
  };
  const doExtractTxt=async(asMd=false)=>{
    const isEn=document.documentElement.lang==='en';
    try{
      if(window.ProEngines?.convertPdfToStructuredText){
        const res=await runPdfWithPwd(pwd=>window.ProEngines.convertPdfToStructuredText(file,{asMarkdown:asMd,rangeSpec:getRange(),Prog,parsePageRanges,password:pwd}));
        if(res?.text?.trim()){
          dlBlob(new Blob([res.text],{type:asMd?'text/markdown;charset=utf-8':'text/plain;charset=utf-8'}),stemOf(file.name)+(asMd?'.md':'.txt'));
          const st=res.stats||{};
          toast(isEn
            ?`Exported ${asMd?'Markdown':'Plain Text'} (${st.pages||0} pages${st.tablesDetected?`, ${st.tablesDetected} tables`:''})`
            :`已导出 ${asMd?'Markdown':'纯文本'}（${st.pages||0} 页${st.tablesDetected?` · 识别表格 ${st.tablesDetected} 处`:''}${st.removedHeaders?` · 去页眉页码 ${st.removedHeaders} 处`:''}）`);
          return;
        }
      }
      Prog.show(isEn?'Extracting PDF text...':'正在提取 PDF 文本...',-1);await tickUI();
      const u8=new Uint8Array(await file.arrayBuffer());
      const txt=await extractPdfText(u8);
      if(!txt.trim()){toast(isEn?'No embedded text found (for scanned PDFs please use OCR)':'未能提取到明文文本（如为扫描件请使用「OCR 识字」）');return}
      dlBlob(new Blob([txt],{type:'text/plain;charset=utf-8'}),stemOf(file.name)+(asMd?'.md':'.txt'));
    }catch(err){if(!/已取消|cancel/i.test(err?.message||''))toast((isEn?'Extraction failed: ':'提取失败：')+(err?.message||''))}
    finally{Prog.hide()}
  };
  const runPdfWithPwd=async(fn)=>{
    try{return await fn('')}
    catch(err){
      Prog.hide();
      if(err?.code==='PDF_PASSWORD_REQUIRED'||/password|密码/i.test(err?.message||'')){
        const pwd=await askModalInput({title:'PDF 受密码保护',msg:'请输入该 PDF 的打开密码以继续转换：',placeholder:'输入密码...',okText:'确认并继续',isPassword:true});
        if(!pwd)throw new Error('已取消（需要 PDF 打开密码）');
        return await fn(pwd);
      }
      throw err;
    }
  };
  const renderPdfConversionReport=(report)=>{
    const slot=$('pdfCheckSlot');
    if(!slot||!report)return;
    const isWarn=report.status==='warn';
    const isEn=document.documentElement.lang==='en';
    const st=report.stats||{};
    const colLetters=n=>Array.from({length:n},(_,i)=>{let x=i+1,s='';while(x>0){const m=(x-1)%26;s=String.fromCharCode(65+m)+s;x=Math.floor((x-1)/26)}return s});
    const pvRows=Array.isArray(report.previewRows)?report.previewRows:[];
    const pvCols=pvRows.reduce((m,r)=>Math.max(m,r.length),0);
    const hdrs=colLetters(pvCols);
    const canOcrXlsx=isWarn&&(report.kind==='xlsx'||report.kind==='csv')&&report.sourceMode!=='ocr'&&typeof window.ProEngines?.ocrPdfToXlsx==='function';
    const fmtName=report.kind==='csv'?'CSV':report.kind==='xlsx'?'Excel':'Word';
    let summaryTxt='';
    if(isWarn&&Array.isArray(report.warnings)&&report.warnings.length){
      summaryTxt=report.warnings[0];
    }else if(report.kind==='csv'||report.kind==='xlsx'){
      summaryTxt=isEn
        ?`Exported ${fmtName} · ${(st.rows||0).toLocaleString()} rows × ${st.cols||pvCols||1} cols`
        :`已导出 ${fmtName} · ${(st.rows||0).toLocaleString()} 行 × ${st.cols||pvCols||1} 列`;
    }else{
      summaryTxt=isEn
        ?`Exported Word · ${report.pages||st.pages||1} page(s)`
        :`已导出 Word · ${report.pages||st.pages||1} 页`;
    }
    slot.innerHTML=`<div class="pdf-done-strip ${isWarn?'is-warn':'is-ok'}">
      <div class="pdf-done-main">
        <span class="pdf-done-ic">${isWarn?'!':'✓'}</span>
        <span class="pdf-done-txt" title="${esc(summaryTxt)}">${esc(summaryTxt)}</span>
      </div>
      <div class="pdf-done-acts">
        ${pvRows.length&&pvCols?`<button class="btn sm sub" id="pdfPvToggle">${isEn?'Preview':'预览'}</button>`:''}
        ${canOcrXlsx?`<button class="btn sm pri" id="pdfChkOcrXlsx">${isEn?'OCR to Excel':'OCR 转 Excel'}</button>`:''}
        <button class="btn sm" id="pdfChkClose" aria-label="${isEn?'Close':'关闭'}">×</button>
      </div>
    </div>
    ${pvRows.length&&pvCols?`<div class="pdf-check-tbl-wrap hidden" id="pdfPvBox" style="margin:-4px 0 10px"><table class="pdf-check-tbl"><thead><tr><th>#</th>${hdrs.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${pvRows.map((r,ri)=>`<tr><td class="rn">${ri+1}</td>${hdrs.map((_,ci)=>`<td>${esc(r[ci]??'')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`:''}`;
    if($('pdfChkClose'))$('pdfChkClose').onclick=()=>{slot.innerHTML=''};
    if($('pdfChkOcrXlsx'))$('pdfChkOcrXlsx').onclick=()=>doOcrToXlsx(false);
    if($('pdfPvToggle')&&$('pdfPvBox'))$('pdfPvToggle').onclick=()=>{
      const hidden=$('pdfPvBox').classList.toggle('hidden');
      $('pdfPvToggle').classList.toggle('on',!hidden);
    };
  };
  const doOcrToXlsx=async(perPage=false)=>{
    if(!window.ProEngines?.ocrPdfToXlsx){toast('OCR 表格引擎未就绪');return}
    try{
      const res=await runPdfWithPwd(pwd=>window.ProEngines.ocrPdfToXlsx(file,{rangeSpec:getRange(),lang:'chi_sim+eng',perPage,password:pwd,Prog,parsePageRanges}));
      const blob=res?.blob||res,st=res?.stats;
      dlBlob(blob,stemOf(file.name)+'_OCR.xlsx');
      if(res?.report)renderPdfConversionReport(res.report);
      else if(st)toast(`已导出 Excel（${st.rows} 行）`);
    }catch(err){Prog.hide();toast(err?.message||'OCR 转 Excel 失败')}
  };
  const doToDocx=async()=>{
    const isEn=document.documentElement.lang==='en';
    if(!window.ProEngines?.convertPdfToDocx){toast(isEn?'Word engine not ready':'Word 转换引擎未就绪');return}
    try{
      const res=await runPdfWithPwd(pwd=>window.ProEngines.convertPdfToDocx(file,{rangeSpec:getRange(),Prog,parsePageRanges,buildZip,password:pwd}));
      const blob=res?.blob||res;
      dlBlob(blob,stemOf(file.name)+'.docx');
      if(res?.report)renderPdfConversionReport(res.report);
    }catch(err){Prog.hide();toast(err?.message||(isEn?'Word export failed':'转 Word 失败'))}
  };
  const doToXlsx=async(perPage=false)=>{
    const isEn=document.documentElement.lang==='en';
    if(!window.ProEngines?.convertPdfToXlsx){toast(isEn?'Excel engine not ready':'Excel 转换引擎未就绪');return}
    try{
      const res=await runPdfWithPwd(pwd=>window.ProEngines.convertPdfToXlsx(file,{rangeSpec:getRange(),Prog,parsePageRanges,password:pwd,perPage}));
      const blob=res?.blob||res;
      dlBlob(blob,stemOf(file.name)+'.xlsx');
      if(res?.report)renderPdfConversionReport(res.report);
    }catch(err){
      Prog.hide();
      if(err?.code==='PDF_SCANNED_NO_TEXT'){
        renderPdfConversionReport({
          kind:'xlsx',sourceMode:'text',status:'warn',samplePages:[],
          warnings:[isEn?'No embedded text layer (scanned PDF). Click "OCR to Excel".':'该 PDF 为无文字层扫描件，可点击右侧「OCR 转 Excel」。']
        });
      }
      toast(err?.message||(isEn?'Excel export failed':'转 Excel 失败'));
    }
  };

  const openPdfProofreadStudio=async()=>{
    if(!window.ProEngines?.extractPdfStructuredText||!window.ProEngines?.buildEditablePdfLayout){toast('排版校对引擎未就绪');return}
    let rawPages,usedPwd='';
    try{
      rawPages=await runPdfWithPwd(pwd=>{usedPwd=pwd;return window.ProEngines.extractPdfStructuredText(file,{rangeSpec:getRange(),Prog,parsePageRanges,password:pwd})});
    }catch(err){Prog.hide();toast(err?.message||'解析 PDF 失败');return}
    if(!rawPages?.length||!rawPages.some(p=>p.lines.length)){
      toast('检测到纯扫描件（无内嵌文字层），可直接点「转 Word」生成以页面图像嵌入的 Word，或先点「OCR」识字');
      return;
    }
    let autoFixOn=true;
    let built=window.ProEngines.buildEditablePdfLayout(rawPages,{autoFix:true});
    let layoutPages=built.pages,stats=built.stats,curIdx=0,activeId='';

    const exportMd=()=>{
      const md=layoutPages.map(pg=>pg.blocks.filter(b=>!b.removed).map(b=>{
        if(b.type==='h1')return '# '+b.text;
        if(b.type==='h2')return '## '+b.text;
        if(b.type==='table'&&b.rows?.length){
          const head='| '+b.rows[0].join(' | ')+' |';
          const sep='| '+b.rows[0].map(()=>'---').join(' | ')+' |';
          const body=b.rows.slice(1).map(r=>'| '+r.join(' | ')+' |').join('\n');
          return [head,sep,body].filter(Boolean).join('\n');
        }
        return b.text;
      }).join('\n\n')).join('\n\n---\n\n');
      dlBlob(new Blob([md],{type:'text/markdown;charset=utf-8'}),stemOf(file.name)+'_校对版.md');
      toast('已导出校对版 Markdown (.md)');
    };

    const drawStudio=async()=>{
      const pg=layoutPages[curIdx];
      const host=$('pdfStageHost');if(!host)return;
      destroyCanvasViewer();
      host.innerHTML=`<div class="pdf-proof-wrap">
        <div class="pdf-proof-bar">
          <div class="vbar-g">
            <span class="proof-badge">${autoFixOn?`自动校正：合并 ${stats.mergedLines} 处断行 · 去 ${stats.removedHeaders} 处页码页眉 · ${stats.tablesDetected} 表格 · ${stats.centeredDetected} 居中`:'原始逐行模式（未自动合并）'}</span>
          </div>
          <div class="vbar-g">
            <button class="btn sm sub" id="ppPrev"${curIdx<=0?' disabled':''}>◀ 上页</button>
            <span style="font-family:var(--mono);font-size:12px">第 ${pg.page} 页 (${curIdx+1}/${layoutPages.length})</span>
            <button class="btn sm sub" id="ppNext"${curIdx>=layoutPages.length-1?' disabled':''}>下页 ▶</button>
            <button class="btn sm sub${autoFixOn?' on':''}" id="ppAuto">自动校正</button>
            <button class="btn sm sub" id="ppRaw">↩ 原始拆行</button>
            <button class="btn sm pri" id="ppExpDocx">导出 Word</button>
            <button class="btn sm sub" id="ppExpMd">导出 MD</button>
            <button class="btn sm sub" id="ppExit">返回 PDF</button>
          </div>
        </div>
        <div class="pdf-proof-shell">
          <div class="pdf-proof-left">
            <div class="proof-pane-hd">原版 PDF（点击右侧任意块自动框选原版位置）</div>
            <div class="pdf-cv-box" id="ppCvBox"><canvas id="ppCanvas"></canvas><div class="pdf-hl-box hidden" id="ppHlBox"></div></div>
          </div>
          <div class="pdf-proof-right">
            <div class="proof-pane-hd">复原排版校对区（可直接改字、调对齐/标题、合并断行或删多余页码）</div>
            <div class="pb-list" id="ppList"></div>
          </div>
        </div>
      </div>`;

      let pageGeom={widthPt:pg.width||595.28,heightPt:pg.height||841.89,cssScale:1};
      try{
        const boxW=Math.max(320,Math.min(620,($('ppCvBox')?.clientWidth||520)-16));
        pageGeom=await window.ProEngines.renderSinglePdfPageToCanvas(file,pg.page,$('ppCanvas'),{password:usedPwd,maxWidth:boxW});
      }catch{}

      const highlightBbox=bbox=>{
        const hl=$('ppHlBox');if(!hl||!bbox)return;
        const sc=pageGeom.cssScale||1;
        const topPx=Math.max(0,(pageGeom.heightPt-(bbox.y+bbox.h))*sc);
        hl.style.left=Math.max(0,bbox.x*sc)+'px';
        hl.style.top=topPx+'px';
        hl.style.width=Math.max(18,bbox.w*sc)+'px';
        hl.style.height=Math.max(14,bbox.h*sc)+'px';
        hl.classList.remove('hidden');
      };

      const paintBlocks=()=>{
        const list=$('ppList');if(!list)return;
        const vis=pg.blocks.filter(b=>!b.removed);
        list.innerHTML=vis.map((b,bi)=>{
          const isAct=b.id===activeId;
          const bodyHtml=b.type==='table'&&Array.isArray(b.rows)
            ?`<div class="pb-tbl-wrap"><table class="pb-tbl">${b.rows.map((r,ri)=>`<tr>${r.map((c,ci)=>`<td contenteditable="true" data-r="${ri}" data-c="${ci}">${esc(c)}</td>`).join('')}</tr>`).join('')}</table></div>`
            :`<textarea class="pb-ta" rows="${Math.min(8,Math.max(1,Math.ceil((b.text.length||1)/36)))}" style="text-align:${b.align};font-weight:${b.bold?'700':'400'};font-size:${b.type==='h1'?'16px':b.type==='h2'?'14px':'13px'}">${esc(b.text)}</textarea>`;
          return `<div class="pb-card${isAct?' on':''}" data-bid="${b.id}">
            <div class="pb-tools">
              <span class="pb-tag">${b.type==='table'?'表格':b.type==='h1'?'一级标题':b.type==='h2'?'二级标题':'正文'} · ${b.size}pt</span>
              <div class="vbar-g">
                ${b.type!=='table'?`<button class="btn sm sub${b.align==='left'?' on':''}" data-act="al-left" title="左对齐">左</button><button class="btn sm sub${b.align==='center'?' on':''}" data-act="al-center" title="居中">中</button><button class="btn sm sub${b.align==='right'?' on':''}" data-act="al-right" title="右对齐">右</button><button class="btn sm sub${b.type==='h1'?' on':''}" data-act="t-h1">H1</button><button class="btn sm sub${b.type==='h2'?' on':''}" data-act="t-h2">H2</button><button class="btn sm sub${b.bold?' on':''}" data-act="bold">B</button>${bi<vis.length-1&&vis[bi+1].type!=='table'?'<button class="btn sm sub" data-act="merge" title="合并下一行">合并↓</button>':''}`:''}
                <button class="btn sm sub" data-act="del" title="删除此块">×</button>
              </div>
            </div>
            ${bodyHtml}
          </div>`;
        }).join('')||'<div class="card" style="text-align:center;color:var(--fg3)">本页所有块均已移除</div>';

        list.querySelectorAll('.pb-card').forEach(card=>{
          const bid=card.dataset.bid;
          const blk=pg.blocks.find(x=>x.id===bid);if(!blk)return;
          const focusCard=()=>{activeId=bid;list.querySelectorAll('.pb-card').forEach(c=>c.classList.toggle('on',c===card));highlightBbox(blk.bbox)};
          card.addEventListener('mousedown',focusCard);
          const ta=card.querySelector('.pb-ta');
          if(ta){ta.onfocus=focusCard;ta.oninput=()=>{blk.text=ta.value;blk.edited=true}}
          card.querySelectorAll('td[contenteditable]').forEach(td=>{
            td.onfocus=focusCard;
            td.oninput=()=>{const r=+td.dataset.r,c=+td.dataset.c;if(blk.rows?.[r])blk.rows[r][c]=td.textContent||''};
          });
          card.querySelectorAll('[data-act]').forEach(btn=>{
            btn.onclick=e=>{
              e.stopPropagation();
              const a=btn.dataset.act;
              if(a==='al-left')blk.align='left';
              else if(a==='al-center')blk.align='center';
              else if(a==='al-right')blk.align='right';
              else if(a==='t-h1'){blk.type=blk.type==='h1'?'p':'h1';if(blk.type==='h1')blk.bold=true}
              else if(a==='t-h2'){blk.type=blk.type==='h2'?'p':'h2';if(blk.type==='h2')blk.bold=true}
              else if(a==='bold')blk.bold=!blk.bold;
              else if(a==='del')blk.removed=true;
              else if(a==='merge'){
                const idx=pg.blocks.indexOf(blk);
                let nx=-1;for(let k=idx+1;k<pg.blocks.length;k++){if(!pg.blocks[k].removed&&pg.blocks[k].type!=='table'){nx=k;break}}
                if(nx>=0){blk.text=(blk.text.trim()+' '+pg.blocks[nx].text.trim()).trim();blk.edited=true;pg.blocks[nx].removed=true}
              }
              paintBlocks();
              if(!blk.removed)highlightBbox(blk.bbox);
            };
          });
        });
      };
      paintBlocks();

      $('ppPrev').onclick=()=>{if(curIdx>0){curIdx--;drawStudio()}};
      $('ppNext').onclick=()=>{if(curIdx<layoutPages.length-1){curIdx++;drawStudio()}};
      $('ppAuto').onclick=()=>{autoFixOn=true;built=window.ProEngines.buildEditablePdfLayout(rawPages,{autoFix:true});layoutPages=built.pages;stats=built.stats;drawStudio();toast('已重新执行自动排版校正')};
      $('ppRaw').onclick=()=>{autoFixOn=false;built=window.ProEngines.buildEditablePdfLayout(rawPages,{autoFix:false});layoutPages=built.pages;stats=built.stats;drawStudio();toast('已切换为原始逐行拆解')};
      $('ppExpDocx').onclick=()=>{
        const blob=window.ProEngines.buildDocxFromEditableLayout(layoutPages,buildZip);
        dlBlob(blob,stemOf(file.name)+'_排版校对版.docx');
        toast('已按当前校对结果导出 Word (.docx)');
      };
      $('ppExpMd').onclick=exportMd;
      $('ppExit').onclick=()=>mountStage(usedPwd);
    };
    await drawStudio();
  };

  const doSplit=async()=>{
    let rng=getRange().trim();
    if(!rng){
      const inp=await askModalInput({title:'按页拆分 PDF',msg:'请输入要提取的页码或范围（例如 1-3, 5）：',placeholder:'1-3, 5',defaultValue:'1',okText:'拆分导出',isPassword:false});
      if(!inp||!inp.trim())return;
      rng=inp.trim();if($('pdfRng'))$('pdfRng').value=rng;
    }
    try{
      if(window.ProEngines?.splitPdfPro){
        const r=await window.ProEngines.splitPdfPro(file,rng,parsePageRanges,Prog);
        dlBlob(r.blob,`${stemOf(file.name)}_提取${r.count}页.pdf`);toast(`已拆出 ${r.count} 页`);return;
      }
      const doc=parseClassicPdf(new Uint8Array(await file.arrayBuffer()));
      const nums=parsePageRanges(rng,doc.pages.length);
      if(!nums.length){toast(`请输入有效页码（共 ${doc.pages.length} 页）`);return}
      dlBlob(assemblePdfFromPages(nums.map(n=>({doc,pageId:doc.pages[n-1]}))),`${stemOf(file.name)}_提取${nums.length}页.pdf`);
    }catch(err){Prog.hide();toast(err?.message||'拆分失败')}
  };
  const doRotate=async()=>{
    if(!window.ProEngines?.rotatePdfPro){toast('PDF 旋转引擎未就绪');return}
    try{
      const b=await window.ProEngines.rotatePdfPro(file,90,getRange(),parsePageRanges,Prog);
      dlBlob(b,stemOf(file.name)+'_旋转90度.pdf');toast('已顺时针旋转 90° 并导出');
    }catch(err){Prog.hide();toast(err?.message||'旋转失败')}
  };
  const doDeletePages=async()=>{
    if(!getRange().trim()){toast('请先在页码框输入要删除的页码（如 2,4-5）');$('pdfRng')?.focus();return}
    if(!window.ProEngines?.deletePdfPagesPro){toast('PDF 编辑引擎未就绪');return}
    try{
      const r=await window.ProEngines.deletePdfPagesPro(file,getRange(),parsePageRanges,Prog);
      dlBlob(r.blob,`${stemOf(file.name)}_剩余${r.kept}页.pdf`);toast(`已删除指定页，保留 ${r.kept} 页`);
    }catch(err){Prog.hide();toast(err?.message||'删页失败')}
  };
  const doWatermark=async()=>{
    const txt=await askModalInput({title:'添加 PDF 水印',msg:'输入 PDF 水印文字（支持中英文）：',placeholder:'仅供内部审阅',defaultValue:'仅供内部审阅',okText:'添加并导出',isPassword:false});
    if(!txt||!txt.trim())return;
    if(!window.ProEngines?.watermarkPdfPro){toast('PDF 水印引擎未就绪');return}
    try{
      const b=await window.ProEngines.watermarkPdfPro(file,txt.trim(),Prog);
      dlBlob(b,stemOf(file.name)+'_水印.pdf');toast('已添加水印并导出 PDF');
    }catch(err){Prog.hide();toast(err?.message||'添加水印失败')}
  };
  const doEncryptPdf=async()=>{
    if(!window.ProEngines?.encryptPdfPro){toast('PDF 加密引擎未就绪');return}
    const pwd=await askModalInput({title:'加密 PDF (AES-256)',msg:'设置 PDF 打开密码（兼容所有标准 PDF 阅读器）：',placeholder:'输入密码...',okText:'加密导出',isPassword:true});
    if(!pwd)return;
    try{
      const b=await window.ProEngines.encryptPdfPro(file,pwd,pwd,Prog);
      dlBlob(b,stemOf(file.name)+'_加密.pdf');
      toast('已使用标准 AES-256 加密并导出 PDF');
    }catch(err){Prog.hide();toast('PDF 加密失败：'+(err?.message||''))}
  };
  const doDecryptPdf=async()=>{
    if(!window.ProEngines?.decryptPdfPro){toast('PDF 解密引擎未就绪');return}
    const pwd=await askModalInput({title:'解密 PDF',msg:'输入 PDF 打开密码（若仅移除打印/编辑权限锁可直接点确认）：',placeholder:'输入密码（可留空）...',okText:'解锁并打开',isPassword:true});
    if(pwd===null)return;
    try{
      const b=await window.ProEngines.decryptPdfPro(file,pwd,Prog);
      const outName=stemOf(file.name)+'_已解密.pdf';
      dlBlob(b,outName);
      toast('PDF 已解除密码保护，正在打开无密码版本');
      const nf=new File([b],outName,{type:'application/pdf'});
      openFile(nf,b.size<=25*1024*1024?await b.arrayBuffer():null,'',false);
    }catch(err){Prog.hide();toast('PDF 解密失败：'+(err?.message||'密码错误或不支持该加密算法'))}
  };
  const doCompress=async()=>{
    if(!window.ProEngines?.compressPdfPro){toast('PDF 压缩引擎未就绪');return}
    try{
      const b=await window.ProEngines.compressPdfPro(file,{quality:0.72,scale:1.35,Prog});
      if(b){dlBlob(b,stemOf(file.name)+'_压缩.pdf');toast(`压缩完成：${fmtSize(file.size)} → ${fmtSize(b.size)}`)}
    }catch(err){Prog.hide();toast('PDF 压缩失败：'+(err?.message||''))}
  };
  const doOcr=async()=>{
    if(!window.ProEngines){toast('OCR 引擎未就绪');return}
    try{
      const txt=await window.ProEngines.ocrPdfPages(file,{rangeSpec:getRange(),lang:'chi_sim+eng',Prog,tickUI,parsePageRanges});
      if(txt.trim()){dlBlob(new Blob([txt],{type:'text/plain;charset=utf-8'}),stemOf(file.name)+'_OCR.txt');toast('OCR 识字完成')}
      else toast('未识别到文字');
    }catch(err){Prog.hide();toast('PDF OCR 失败：'+(err?.message||''))}
  };
  const doJoin=()=>{
    const inp=document.createElement('input');inp.type='file';inp.accept='.pdf,application/pdf';inp.multiple=true;
    inp.onchange=()=>{if(inp.files.length)renderPdfBoard([file,...inp.files])};
    inp.click();
  };
  const doRenderPages=async(mime)=>{
    if(!window.ProEngines){toast('PDF 整页转图引擎未就绪');return}
    const sc=+($('pdfDpi')?.value||2);
    try{
      const r=await window.ProEngines.renderPdfPagesToImages(file,{format:mime,scale:sc,rangeSpec:getRange(),Prog,tickUI,parsePageRanges,buildZip,dlBlob,stemOf});
      if(r.canceled)toast(`已取消（完成 ${r.ok}/${r.total} 页）`);
      else toast(`已导出 ${r.ok} 页${mime==='image/jpeg'?' JPG':' PNG'}`);
    }catch(err){Prog.hide();toast('PDF 转图失败：'+(err?.message||'请检查网络'))}
  };
  const openOrganizer=async()=>{
    if(!window.ProEngines?.renderPdfThumbnails){toast('页面重排引擎未就绪');return}
    try{
      destroyCanvasViewer();
      let plan=await window.ProEngines.renderPdfThumbnails(file,{scale:0.36,Prog});
      if(!plan.length)return;
      const drawOrg=()=>{
        $('view').innerHTML=`<div class="panel"><div class="vbar-g"><span>拖拽页面调整顺序 · 共 ${plan.length} 页</span><button class="btn sm sub" id="orgBack">返回阅读</button></div><div class="vbar-g"><button class="btn sm pri" id="orgExport">导出新 PDF</button></div></div><div class="pdf-grid" id="pdfGrid"></div>`;
        $('orgBack').onclick=()=>renderPdf(file,openId);
        $('orgExport').onclick=async()=>{
          try{const b=await window.ProEngines.rebuildPdfFromPlan(file,plan,Prog);dlBlob(b,stemOf(file.name)+'_重排.pdf');toast(`已导出 ${plan.length} 页新 PDF`)}
          catch(e){Prog.hide();toast(e?.message||'导出失败')}
        };
        const g=$('pdfGrid');let dragIdx=-1;
        plan.forEach((it,i)=>{
          const c=document.createElement('div');c.className='pdf-card';c.draggable=true;
          c.innerHTML=`<img src="${it.url}" style="transform:rotate(${it.rotate}deg)"><div class="pdf-card-ft"><span>P${it.origPage}</span><span style="display:flex;gap:3px"><button class="btn sm sub" data-mv="-1" title="前移"${i===0?' disabled':''}>←</button><button class="btn sm sub" data-mv="1" title="后移"${i===plan.length-1?' disabled':''}>→</button><button class="btn sm sub" data-rot title="旋转 90°">↻</button><button class="btn sm sub" data-del title="删除此页">✕</button></span></div>`;
          c.querySelectorAll('[data-mv]').forEach(mb=>mb.onclick=e=>{e.stopPropagation();const ni=i+(+mb.dataset.mv);if(ni<0||ni>=plan.length)return;const[mv]=plan.splice(i,1);plan.splice(ni,0,mv);drawOrg()});
          c.querySelector('[data-rot]').onclick=e=>{e.stopPropagation();it.rotate=(it.rotate+90)%360;drawOrg()};
          c.querySelector('[data-del]').onclick=e=>{e.stopPropagation();if(plan.length<=1){toast('至少保留 1 页');return}plan.splice(i,1);drawOrg()};
          c.ondragstart=()=>{dragIdx=i;c.style.opacity='.45'};
          c.ondragend=()=>c.style.opacity='1';
          c.ondragover=e=>e.preventDefault();
          c.ondrop=e=>{e.preventDefault();if(dragIdx<0||dragIdx===i)return;const[mv]=plan.splice(dragIdx,1);plan.splice(i,0,mv);dragIdx=-1;drawOrg()};
          g.appendChild(c);
        });
      };
      drawOrg();
    }catch(err){Prog.hide();toast('加载页面缩略图失败：'+(err?.message||''))}
  };

  const doToCsv=async()=>{
    const isEn=document.documentElement.lang==='en';
    if(!window.ProEngines?.convertPdfToCsv){toast(isEn?'CSV engine not ready':'CSV 导出组件未就绪');return}
    try{
      const res=await runPdfWithPwd(pwd=>window.ProEngines.convertPdfToCsv(file,{rangeSpec:getRange(),Prog,parsePageRanges,password:pwd}));
      const blob=res?.blob||res;
      dlBlob(blob,stemOf(file.name)+'.csv');
      if(res?.report)renderPdfConversionReport(res.report);
    }catch(err){
      Prog.hide();
      if(err?.code==='PDF_SCANNED_NO_TEXT'){
        renderPdfConversionReport({
          kind:'csv',sourceMode:'text',status:'warn',samplePages:[],
          warnings:[isEn?'No embedded text layer (scanned PDF). Click "OCR to Excel".':'该 PDF 为无文字层扫描件，可点击右侧「OCR 转 Excel」。']
        });
      }
      if(!/已取消|cancel/i.test(err?.message||''))toast((isEn?'CSV export failed: ':'导出 CSV 失败：')+(err?.message||''))}
    finally{Prog.hide()}
  };
  setAction('转换 / 保存',[
    {name:'导出为 CSV 表格',sub:'.csv',fn:doToCsv},
    {name:'转为 Excel 表格',sub:'.xlsx',fn:()=>doToXlsx(false)},
    {name:'转为 Excel（每页一个工作表）',sub:'.xlsx',fn:()=>doToXlsx(true)},
    {name:'提取纯文本',sub:'.txt',fn:()=>doExtractTxt(false)},
    {name:'转为 Markdown',sub:'.md',fn:()=>doExtractTxt(true)},
    {name:'自动转 Word',sub:'.docx',fn:doToDocx},
    {name:'对照校对并转 Word（自动+手动）',sub:'校对',fn:openPdfProofreadStudio},
    {name:'整页转 PNG',sub:'.zip',fn:()=>doRenderPages('image/png')},
    ...(typeof window.showDirectoryPicker==='function'?[{name:'转 PNG 直存文件夹',fn:async()=>{try{const d=await window.showDirectoryPicker({mode:'readwrite'});const sc=+($('pdfDpi')?.value||2);const r=await window.ProEngines.renderPdfPagesToImages(file,{format:'image/png',scale:sc,rangeSpec:getRange(),Prog,tickUI,parsePageRanges,buildZip,dlBlob,stemOf,saveDir:d});toast(`已直接保存 ${r.ok} 页 PNG 到目标文件夹`)}catch{}}}]:[]),
    {name:'整页转 JPG',sub:'.zip',fn:()=>doRenderPages('image/jpeg')},
    {name:'扫描件 OCR 识字',sub:'.txt',fn:doOcr},
    {name:'扫描件 OCR 转 Excel',sub:'.xlsx',fn:()=>doOcrToXlsx(false)},
    {name:'提取内嵌图片',sub:'.zip',fn:doExtractImgs},
    {name:'合并其他 PDF',fn:doJoin},
    {name:'按页拆分 PDF',fn:doSplit},
    {name:'旋转页面 90°',fn:doRotate},
    {name:'删除指定页',fn:doDeletePages},
    {name:'添加文字水印',fn:doWatermark},
    {name:'加密 PDF (AES-256 密码)',fn:doEncryptPdf},
    {name:'解密 PDF (去除密码)',fn:doDecryptPdf},
    {name:'压缩瘦身 PDF',fn:doCompress},
    {name:'缩略图拖拽重排 / 删页',fn:openOrganizer},
    {name:'新窗口打开 / 打印',fn:()=>window.open(url,'_blank')}
  ]);

  const mountStage=async(pwd='')=>{
    destroyCanvasViewer();
    const host=$('pdfStageHost');if(!host)return;
    if(pdfMode===0){
      if($('pdfCanvasCtl'))$('pdfCanvasCtl').classList.add('hidden');
      host.innerHTML=`<iframe class="pdf-box" src="${url}"></iframe>`;
      return;
    }
    if(!window.ProEngines?.mountPdfCanvasViewer){
      host.innerHTML=`<iframe class="pdf-box" src="${url}"></iframe>`;
      return;
    }
    if($('pdfCanvasCtl'))$('pdfCanvasCtl').classList.remove('hidden');
    host.innerHTML=`<div class="pdf-canvas-stage" id="pdfCvStage"><div style="padding:36px;color:var(--fg3);font-size:13px">${document.documentElement.lang==='en'?'Loading vector PDF pages...':'正在加载矢量画布页面...'}</div></div>`;
    try{
      const res=await window.ProEngines.mountPdfCanvasViewer(file,$('pdfCvStage'),{
        password:pwd,
        initialScale:curZoom,
        Prog,
        onPageChange:(p,tot)=>{const el=$('pdfPgStat');if(el)el.textContent=`${p} / ${tot}`}
      });
      if(openId!==S.openSeq){res?.destroy?.();return}
      if(res?.needPassword){
        const inPwd=await askModalInput({
          title:'PDF 受密码保护',
          msg:res.code===2?'密码不正确，请重新输入 PDF 打开密码：':'该 PDF 需要密码才能阅读，请输入打开密码：',
          placeholder:'输入 PDF 打开密码...',
          okText:'解锁阅读',
          isPassword:true
        });
        if(inPwd!==null)await mountStage(inPwd);
        else host.innerHTML=`<div class="card" style="max-width:440px;margin:28px auto;padding:22px;text-align:center"><p style="margin:0 0 12px;font-size:13.5px;color:var(--fg2)">该 PDF 已加密，输入密码后即可在本地阅读或导出无密码副本。</p><button class="btn pri" id="pdfRetryPwd">输入密码阅读</button></div>`;
        if($('pdfRetryPwd'))$('pdfRetryPwd').onclick=()=>mountStage('');
        return;
      }
      canvasViewer=res;
      if($('pdfPgStat'))$('pdfPgStat').textContent=`1 / ${res.numPages}`;
    }catch(err){
      Prog.hide();
      if($('pdfCvStage'))$('pdfCvStage').innerHTML=`<div style="padding:28px;color:var(--fg2)">画布渲染异常（${esc(err?.message||'')}），已回退标准视图</div>`;
      setTimeout(()=>{if(openId===S.openSeq&&host)host.innerHTML=`<iframe class="pdf-box" src="${url}"></iframe>`},600);
    }
  };

  $('view').innerHTML=`<div id="pdfEncSlot"></div><div id="pdfCheckSlot"></div><div class="panel pdf-toolbar" id="pdfPanel"><div class="vbar-g"><span class="ctl-g hidden" id="pdfCanvasCtl"><button class="btn sm sub" id="pdfZmOut" title="缩小">−</button><span id="pdfPgStat" style="font-family:var(--mono);font-size:11.5px;min-width:48px;text-align:center">—</span><button class="btn sm sub" id="pdfZmIn" title="放大">+</button></span><span class="ctl-g"><span class="pdf-hide-md">页码</span><input type="search" id="pdfRng" placeholder="全部 或 1-3,5" style="width:110px"></span></div><div class="vbar-g"><span class="ctl-g"><button class="btn sm sub pdf-hide-sm" id="pdf2Csv">导出 CSV</button><button class="btn sm sub pdf-hide-md" id="pdf2Txt">提取纯文本</button><button class="btn sm sub pdf-hide-md" id="pdf2Xlsx">转 Excel</button><button class="btn sm pri pdf-hide-sm" id="pdf2Docx">转 Word</button><button class="btn sm sub" id="pdfToolsBtn">页面工具 ▾</button></span></div></div><div class="panel hidden" id="pdfToolsRow" style="margin-top:-6px"><div class="vbar-g"><span class="pdf-hide-md" style="font-size:12px;color:var(--fg3)">页面与安全：</span><button class="btn sm sub" id="pdfOrg">缩略图重排 / 删页</button><button class="btn sm sub" id="pdfSplit">按页拆分</button><button class="btn sm sub" id="pdfJoin">+ 合并 PDF</button><button class="btn sm sub" id="pdfRot">旋转 90°</button><button class="btn sm sub" id="pdfWm">加水印</button><button class="btn sm sub" id="pdfEnc">AES 加密</button><button class="btn sm sub" id="pdfDec">去除密码</button><span class="psep"></span><button class="btn sm sub" id="pdfProof">对照校对</button><button class="btn sm sub" id="pdfOcr">OCR 识字</button><select id="pdfDpi" title="转图清晰度"><option value="1.5">1.5x</option><option value="2" selected>2x</option><option value="3">3x</option></select><button class="btn sm sub" id="pdf2Png">转 PNG</button></div></div><div id="pdfStageHost"></div>`;
  if($('pdfToolsBtn'))$('pdfToolsBtn').onclick=()=>{const r=$('pdfToolsRow'),on=r.classList.toggle('hidden');$('pdfToolsBtn').classList.toggle('on',!on)};
  $('pdfSplit').onclick=doSplit;
  $('pdfRot').onclick=doRotate;
  $('pdfWm').onclick=doWatermark;
  $('pdfJoin').onclick=doJoin;
  $('pdfEnc').onclick=doEncryptPdf;
  $('pdfDec').onclick=doDecryptPdf;
  $('pdfOrg').onclick=openOrganizer;
  $('pdf2Png').onclick=()=>doRenderPages('image/png');
  if($('pdf2Csv'))$('pdf2Csv').onclick=doToCsv;
  if($('pdf2Txt'))$('pdf2Txt').onclick=()=>doExtractTxt(false);
  if($('pdf2Xlsx'))$('pdf2Xlsx').onclick=()=>doToXlsx(false);
  if($('pdfProof'))$('pdfProof').onclick=openPdfProofreadStudio;
  $('pdf2Docx').onclick=doToDocx;
  $('pdfOcr').onclick=doOcr;
  $('pdfZmOut').onclick=()=>{if(canvasViewer){curZoom=Math.max(0.65,+(curZoom-0.2).toFixed(2));canvasViewer.setZoom(curZoom)}};
  $('pdfZmIn').onclick=()=>{if(canvasViewer){curZoom=Math.min(2.4,+(curZoom+0.2).toFixed(2));canvasViewer.setZoom(curZoom)}};

  let isPdfEncFlag=false;
  const syncEncNotice=()=>{
    const slot=$('pdfEncSlot');if(!slot)return;
    if(!isPdfEncFlag||pdfMode===1){slot.innerHTML='';return}
    slot.innerHTML=`<div class="pdf-done-strip"><div class="pdf-done-main"><span class="pdf-done-ic">🔒</span><span class="pdf-done-txt" title="PDF 含加密权限，可切换画布或解密">PDF 含加密权限</span></div><div class="pdf-done-acts"><button class="btn sm sub" id="pdfBannerDec">解密</button><button class="btn sm sub" id="pdfBannerCv">画布</button><button class="btn sm" id="pdfBannerClose" aria-label="关闭">×</button></div></div>`;
    if($('pdfBannerDec'))$('pdfBannerDec').onclick=doDecryptPdf;
    if($('pdfBannerCv'))$('pdfBannerCv').onclick=()=>{pdfMode=1;setCenterToggle(['标准阅读','画布阅读'],1,idx=>{pdfMode=idx;syncEncNotice();mountStage()});syncEncNotice();mountStage()};
    if($('pdfBannerClose'))$('pdfBannerClose').onclick=()=>{isPdfEncFlag=false;slot.innerHTML=''};
    if(typeof localizeDynamicDom==='function')localizeDynamicDom();
  };
  setCenterToggle(['标准阅读','画布阅读'],pdfMode,idx=>{pdfMode=idx;syncEncNotice();mountStage()});
  if(typeof localizeDynamicDom==='function')localizeDynamicDom();
  mountStage();

  detectPdfEncrypted(file).then(isEnc=>{
    if(!isEnc||openId!==S.openSeq)return;
    isPdfEncFlag=true;
    syncEncNotice();
  });
}
function getVideoFormats(){
  const out=[];
  if(typeof MediaRecorder!=='undefined'&&HTMLCanvasElement.prototype.captureStream){
    const tryAdd=(label,ext,list)=>{for(const m of list)if(MediaRecorder.isTypeSupported(m)){out.push({label,ext,mime:m,kind:'rec'});return}};
    tryAdd('MP4 (H.264)','mp4',['video/mp4;codecs=avc1.42E01E,mp4a.40.2','video/mp4;codecs=avc1,mp4a.40.2','video/mp4;codecs=h264,aac','video/mp4;codecs=avc1.42E01E','video/mp4']);
    tryAdd('WebM (VP9)','webm',['video/webm;codecs=vp9,opus','video/webm;codecs=vp9']);
    tryAdd('WebM (VP8)','webm',['video/webm;codecs=vp8,opus','video/webm;codecs=vp8','video/webm']);
    tryAdd('AV1 (WebM)','webm',['video/webm;codecs=av01,opus','video/webm;codecs=av01']);
    tryAdd('MKV (H.264)','mkv',['video/x-matroska;codecs=avc1,opus','video/x-matroska;codecs=avc1']);
  }
  out.push({label:'GIF 动图 (.gif)',ext:'gif',mime:'image/gif',kind:'gif'});
  out.push({label:'帧序列图片包 (.zip)',ext:'zip',mime:'application/zip',kind:'frames'});
  if(window.ProEngines){
    out.push({label:'MP4 换封装，不重新编码 (FFmpeg)',ext:'mp4',mime:'video/mp4',kind:'ff',args:['-c','copy','-movflags','+faststart']});
    out.push({label:'MP4 H.264 (FFmpeg)',ext:'mp4',mime:'video/mp4',kind:'ff',args:['-c:v','libx264','-preset','veryfast','-crf','23','-c:a','aac','-b:a','160k']});
    out.push({label:'WebM VP9 (FFmpeg)',ext:'webm',mime:'video/webm',kind:'ff',args:['-c:v','libvpx-vp9','-crf','32','-b:v','0','-c:a','libopus']});
    out.push({label:'MOV (FFmpeg)',ext:'mov',mime:'video/quicktime',kind:'ff',args:['-c:v','libx264','-preset','veryfast','-crf','23','-c:a','aac']});
    out.push({label:'MKV (FFmpeg)',ext:'mkv',mime:'video/x-matroska',kind:'ff',args:['-c','copy']});
    out.push({label:'AVI (FFmpeg)',ext:'avi',mime:'video/x-msvideo',kind:'ff',args:['-c:v','mpeg4','-q:v','5','-c:a','libmp3lame','-b:a','192k']});
    out.push({label:'仅提取 MP3 音频 (FFmpeg)',ext:'mp3',mime:'audio/mpeg',kind:'ff',args:['-vn','-c:a','libmp3lame','-b:a','192k']});
  }
  return out;
}
function getAudioFormats(){
  const out=[
    {label:'WAV (无损)',ext:'wav',mime:'audio/wav',kind:'wav'},
    {label:'AIFF (无损)',ext:'aiff',mime:'audio/aiff',kind:'aiff'}
  ];
  if(typeof MediaRecorder!=='undefined'){
    const tryAdd=(label,ext,list)=>{for(const m of list)if(MediaRecorder.isTypeSupported(m)){out.push({label,ext,mime:m,kind:'rec'});return}};
    tryAdd('M4A (AAC)','m4a',['audio/mp4;codecs=mp4a.40.2','audio/mp4']);
    tryAdd('WebM (Opus)','webm',['audio/webm;codecs=opus','audio/webm']);
    tryAdd('OGG (Opus)','ogg',['audio/ogg;codecs=opus','audio/ogg']);
  }
  if(window.ProEngines){
    out.push({label:'MP3 192k (FFmpeg)',ext:'mp3',mime:'audio/mpeg',kind:'ff',args:['-c:a','libmp3lame','-b:a','192k']});
    out.push({label:'MP3 320k (FFmpeg)',ext:'mp3',mime:'audio/mpeg',kind:'ff',args:['-c:a','libmp3lame','-b:a','320k']});
    out.push({label:'M4A AAC (FFmpeg)',ext:'m4a',mime:'audio/mp4',kind:'ff',args:['-c:a','aac','-b:a','192k']});
    out.push({label:'FLAC 无损 (FFmpeg)',ext:'flac',mime:'audio/flac',kind:'ff',args:['-c:a','flac']});
    out.push({label:'OGG Vorbis (FFmpeg)',ext:'ogg',mime:'audio/ogg',kind:'ff',args:['-c:a','libvorbis','-q:a','5']});
  }
  return out;
}
function encodeAiff(ab){
  const nCh=ab.numberOfChannels,len=ab.length,sr=ab.sampleRate,dataBytes=len*nCh*2;
  const buf=new ArrayBuffer(54+dataBytes),v=new DataView(buf);
  const w4=(o,str)=>{for(let i=0;i<4;i++)v.setUint8(o+i,str.charCodeAt(i))};
  w4(0,'FORM');v.setUint32(4,46+dataBytes,false);w4(8,'AIFF');
  w4(12,'COMM');v.setUint32(16,18,false);v.setInt16(20,nCh,false);v.setUint32(22,len,false);v.setInt16(26,16,false);
  // 80-bit IEEE 754 extended float for sample rate
  const exp=Math.floor(Math.log2(sr)),mant=Math.round((sr/Math.pow(2,exp))*2147483648);
  v.setUint16(28,16383+exp,false);v.setUint32(30,mant>>>0,false);v.setUint32(34,0,false);
  w4(38,'SSND');v.setUint32(42,dataBytes+8,false);v.setUint32(46,0,false);v.setUint32(50,0,false);
  let p=54;
  for(let i=0;i<len;i++)for(let c=0;c<nCh;c++){const x=Math.max(-1,Math.min(1,ab.getChannelData(c)[i]));v.setInt16(p,x<0?x*32768:x*32767,false);p+=2}
  return new Blob([buf],{type:'audio/aiff'});
}
async function encodeAudioViaRecorder(ab,mime){
  const AC=window.AudioContext||window.webkitAudioContext,ac=new AC({sampleRate:ab.sampleRate});
  const dest=ac.createMediaStreamDestination(),src=ac.createBufferSource();
  src.buffer=ab;src.connect(dest);
  const rec=new MediaRecorder(dest.stream,{mimeType:mime,audioBitsPerSecond:192000});
  const chunks=[];rec.ondataavailable=e=>{if(e.data&&e.data.size>0)chunks.push(e.data)};
  const dur=ab.duration;
  return new Promise((res,rej)=>{
    let iv=0,done=false;
    const fin=canceled=>{
      if(done)return;done=true;clearInterval(iv);
      try{src.stop()}catch{}try{if(rec.state!=='inactive')rec.stop()}catch{}
      ac.close().catch(()=>{});
      if(canceled)rej(new Error('CANCELED'));
    };
    Prog.show(`正在编码音频 (${dur.toFixed(1)}s)...`,0,()=>fin(true));
    rec.onstop=()=>{clearInterval(iv);ac.close().catch(()=>{});if(!done){done=true;res(new Blob(chunks,{type:mime}))}};
    rec.onerror=e=>{fin(false);rej(e.error||new Error('编码失败'))};
    const t0=performance.now();
    iv=setInterval(()=>{const p=Math.min(99,((performance.now()-t0)/1000)/Math.max(.1,dur)*100);Prog.update(`正在编码音频 ${Math.round(p)}%`,p)},120);
    rec.start(200);src.start();
    src.onended=()=>{setTimeout(()=>{try{if(rec.state!=='inactive')rec.stop()}catch{}},120)};
  });
}
function encodeGif(frames,w,h,delayCs=10){
  // Pure-JS 6x6x6 web-safe palette + LZW GIF89a encoder
  const pal=new Uint8Array(256*3);let pi=0;
  for(let r=0;r<6;r++)for(let g=0;g<6;g++)for(let b=0;b<6;b++){pal[pi++]=r*51;pal[pi++]=g*51;pal[pi++]=b*51}
  for(let k=0;k<40;k++){const v=Math.round(k*255/39);pal[pi++]=v;pal[pi++]=v;pal[pi++]=v}
  const out=[0x47,0x49,0x46,0x38,0x39,0x61,w&255,(w>>8)&255,h&255,(h>>8)&255,0xF7,0,0];
  for(let i=0;i<pal.length;i++)out.push(pal[i]);
  out.push(0x21,0xFF,11,0x4E,0x45,0x54,0x53,0x43,0x41,0x50,0x45,0x32,0x2E,0x30,3,1,0,0,0);
  const lzw=idx=>{
    const minCode=8,clear=256,eoi=257,bytes=[];
    let codeSize=minCode+1,nextCode=eoi+1,dict=new Map(),bitBuf=0,bitCnt=0;
    const emit=c=>{bitBuf|=c<<bitCnt;bitCnt+=codeSize;while(bitCnt>=8){bytes.push(bitBuf&255);bitBuf>>=8;bitCnt-=8}};
    emit(clear);
    let prefix=idx[0];
    for(let i=1;i<idx.length;i++){
      const k=idx[i],key=(prefix<<8)|k,hit=dict.get(key);
      if(hit!==undefined){prefix=hit}
      else{
        emit(prefix);
        if(nextCode<4096){dict.set(key,nextCode++);if(nextCode>(1<<codeSize)&&codeSize<12)codeSize++}
        else{emit(clear);dict=new Map();codeSize=minCode+1;nextCode=eoi+1}
        prefix=k;
      }
    }
    emit(prefix);emit(eoi);if(bitCnt>0)bytes.push(bitBuf&255);
    return bytes;
  };
  for(const rgba of frames){
    const idx=new Uint8Array(w*h);
    for(let i=0,j=0;i<idx.length;i++,j+=4){
      const r=Math.round(rgba[j]/51),g=Math.round(rgba[j+1]/51),b=Math.round(rgba[j+2]/51);
      idx[i]=r*36+g*6+b;
    }
    out.push(0x21,0xF9,4,0,delayCs&255,(delayCs>>8)&255,0,0);
    out.push(0x2C,0,0,0,0,w&255,(w>>8)&255,h&255,(h>>8)&255,0,8);
    const comp=lzw(idx);
    for(let i=0;i<comp.length;i+=255){const n=Math.min(255,comp.length-i);out.push(n);for(let k=0;k<n;k++)out.push(comp[i+k])}
    out.push(0);
  }
  out.push(0x3B);
  return new Blob([new Uint8Array(out)],{type:'image/gif'});
}
function renderMedia(file,kind){
  const url=mkUrl(inferMediaBlob(file,kind)),canAC=!!(window.AudioContext||window.webkitAudioContext),canWave=kind==='audio'&&canAC&&file.size<=50*1024*1024,vfmts=kind==='video'?getVideoFormats():[],canPip=!!(document.pictureInPictureEnabled||(typeof HTMLVideoElement!=='undefined'&&HTMLVideoElement.prototype.webkitSetPresentationMode));
  const panelHtml=kind==='video'
    ?`<div class="panel hidden" id="vpanel"><div class="vbar-g"><span class="ctl-g"><select id="vpre"><option value="orig">原尺寸</option><option value="2160">4K</option><option value="1080">1080p</option><option value="720">720p</option><option value="480">480p</option><option value="360">360p</option><option value="custom">自定义</option></select><input type="range" id="vscale" min="1" max="200" value="100" title="尺寸比例"><input type="number" id="vw" min="16" max="7680" step="2" title="宽度"><span>×</span><input type="number" id="vh" min="16" max="7680" step="2" title="高度"><button class="btn sm sub on" id="vlock">锁定比例</button><select id="vfit" class="hidden"><option value="contain">留黑边</option><option value="cover">裁切填满</option><option value="stretch">拉伸铺满</option></select></span><span class="psep"></span><span class="ctl-g"><span>码率</span><input type="range" id="vbpsr" min="0" max="100" value="55" title="码率滑块"><input type="number" id="vbps" min="0.1" max="80" step="0.1" value="4.0" style="width:58px"><span>Mbps</span><span>≈</span><input type="number" id="vmb" min="0.1" max="4096" step="0.5" title="目标体积(MB)" style="width:62px"><span>MB</span><select id="vfps"><option value="24">24 fps</option><option value="30" selected>30 fps</option><option value="60">60 fps</option></select>${vfmts.length?`<select id="vfmt">${vfmts.map((f,i)=>`<option value="${i}">${f.label}</option>`).join('')}</select>`:''}<button class="btn sm sub" id="vmute">保留声音</button></span><span class="psep"></span><span class="ctl-g"><span>片段</span><input type="number" id="vst" min="0" step="0.1" value="0" style="width:56px"><button class="btn sm sub" id="vsetS">设起点</button><span>~</span><input type="number" id="ved" min="0.1" step="0.1" style="width:56px"><button class="btn sm sub" id="vsetE">设终点</button></span></div><div class="vbar-g">${canPip?'<button class="btn sm sub" id="vpip">画中画</button>':''}<button class="btn sm sub" id="vsnap">截当前帧</button><button class="btn sm sub" id="vcs">4×4 预览图</button><button class="btn sm sub" id="vsub">+ 字幕</button><button class="btn sm sub" id="vrot">旋转</button>${canAC?'<button class="btn sm sub" id="vaud">提取音频</button>':''}${vfmts.length?'<button class="btn sm pri" id="vgo">导出视频</button>':''}</div></div>`
    :(canAC?`<div class="panel hidden" id="apanel"><div class="vbar-g"><span class="ctl-g"><span>片段</span><input type="number" id="ast" min="0" step="0.1" value="0" style="width:58px"><button class="btn sm sub" id="asetS">设起点</button><span>~</span><input type="number" id="aed" min="0.1" step="0.1" style="width:58px"><button class="btn sm sub" id="asetE">设终点</button></span><span class="psep"></span><span class="ctl-g"><span>音量</span><input type="range" id="avol" min="0" max="200" value="100"><span id="avolv" class="ctl-val">100%</span></span><span class="psep"></span><span class="ctl-g"><span>倍速</span><input type="range" id="aspd" min="25" max="400" value="100"><span id="aspdv" class="ctl-val">1.0x</span></span><span class="psep"></span><span class="ctl-g"><span>采样率</span><select id="asr"><option value="0">原采样率</option><option value="48000">48 kHz</option><option value="44100">44.1 kHz</option><option value="22050">22 kHz</option><option value="16000">16 kHz</option></select></span><span class="psep"></span><span class="ctl-g"><span>格式</span><select id="afmt">${getAudioFormats().map((f,i)=>`<option value="${i}">${f.label}</option>`).join('')}</select></span></div><div class="vbar-g"><button class="btn sm sub" id="afade">淡入淡出</button><button class="btn sm sub" id="anorm">归一化</button><button class="btn sm sub" id="arev">倒放</button><button class="btn sm pri" id="ago">导出音频</button></div></div>`:'');
  $('view').innerHTML=`${panelHtml}<div class="vbar"><div class="vbar-g"><div class="seg">${[.75,1,1.25,1.5,2].map(r=>`<button class="${r===1?'on':''}" data-r="${r}">${r}x</button>`).join('')}</div><span id="vmeta"></span></div><div class="vbar-g"><button class="btn sm sub" id="mInfoBtn">编码详情</button></div></div><div class="card hidden" id="mInfoBox" style="margin-bottom:12px;padding:12px 14px;font-size:12.5px"></div>${canWave?'<canvas class="wave-cv" id="wavCv"></canvas><canvas class="spec-cv" id="specCv"></canvas>':''}<div class="stage" style="min-height:${kind==='audio'?96:340}px"><${kind} id="med" controls playsinline webkit-playsinline preload="metadata" src="${url}" style="max-width:100%;max-height:72vh;max-height:72dvh;width:${kind==='audio'?'100%':'auto'}"></${kind}></div>`;
  const m=$('med');
  const savedVol=parseFloat(localStorage.getItem('v_vol'));
  if(Number.isFinite(savedVol)&&savedVol>=0&&savedVol<=1)m.volume=savedVol;
  const savedRate=parseFloat(localStorage.getItem('v_rate'));
  if(Number.isFinite(savedRate)&&savedRate>=0.5&&savedRate<=2){
    m.playbackRate=savedRate;
    $('view').querySelectorAll('[data-r]').forEach(x=>x.classList.toggle('on',+x.dataset.r===savedRate));
  }
  m.addEventListener('volumechange',()=>{try{localStorage.setItem('v_vol',String(m.volume))}catch{}});
  m.addEventListener('ratechange',()=>{try{localStorage.setItem('v_rate',String(m.playbackRate))}catch{}});
  if($('mInfoBtn'))$('mInfoBtn').onclick=async()=>{
    const box=$('mInfoBox');if(!box)return;
    if(!box.classList.contains('hidden')){box.classList.add('hidden');return}
    const info=window.ProEngines?await window.ProEngines.inspectMedia(file):{文件名:file.name,大小:fmtSize(file.size),MIME:file.type||'未知'};
    box.innerHTML=Object.entries(info).map(([k,v])=>`<div style="display:flex;gap:12px;padding:3px 0;border-bottom:1px solid var(--border)"><span style="color:var(--fg3);min-width:88px">${esc(k)}</span><span style="word-break:break-all">${esc(v)}</span></div>`).join('');
    box.classList.remove('hidden');
  };
  $('view').querySelectorAll('[data-r]').forEach(b=>b.onclick=()=>{m.playbackRate=+b.dataset.r;$('view').querySelectorAll('[data-r]').forEach(x=>x.classList.toggle('on',x===b))});
  if(kind==='video'){
    const snapFn=()=>{if(!m.videoWidth||!m.videoHeight){toast('请等待视频加载完成');return}const[cw,ch]=clampCanvasDims(m.videoWidth,m.videoHeight);const c=document.createElement('canvas');c.width=cw;c.height=ch;c.getContext('2d').drawImage(m,0,0,cw,ch);c.toBlob(b=>{freeCv(c);if(b)dlBlob(b,stemOf(file.name)+'_帧.png')},'image/png')};
    let panelOpen=false,locked=true,muteOut=false,sw=0,sh=0,dur=0,userBps=false,cancelJob=null;
    const even=n=>Math.max(16,Math.min(7680,Math.round(n/2)*2));
    const bpsFromSlide=v=>+(0.1*Math.pow(800,Math.max(0,Math.min(100,v))/100)).toFixed(v<35?2:1);
    const slideFromBps=b=>Math.round(Math.log(Math.max(.1,Math.min(80,b))/0.1)/Math.log(800)*100);
    const syncBpsSlider=()=>{$('vbpsr').value=slideFromBps(+$('vbps').value||1);paintRange($('vbpsr'))};
    const syncScaleSlider=()=>{if(sw){$('vscale').value=Math.max(1,Math.min(200,Math.round((+$('vw').value||sw)/sw*100)));paintRange($('vscale'))}};
    const curDur=()=>Math.max(.2,(+$('ved').value||dur)-(+$('vst').value||0));
    const syncMbFromBps=()=>{if(dur>0)$('vmb').value=+(((+$('vbps').value||1)+(muteOut?0:.128))*curDur()/8).toFixed(1);syncBpsSlider()};
    const syncBpsFromMb=()=>{if(dur>0){userBps=true;$('vbps').value=+Math.max(.1,Math.min(80,(+$('vmb').value||1)*8/curDur()-(muteOut?0:.128))).toFixed(2);syncBpsSlider()}};
    const autoSuggestBps=(w,h)=>{if(userBps)return;const px=w*h;$('vbps').value=px>=3840*2000?16:px>=1920*1000?5:px>=1280*700?2.5:px>=854*460?1.2:.7;syncMbFromBps()};
    paintRange($('vscale'));paintRange($('vbpsr'));
    m.onloadedmetadata=()=>{
      sw=m.videoWidth||1280;sh=m.videoHeight||720;dur=Number.isFinite(m.duration)?m.duration:0;
      $('vw').value=even(sw);$('vh').value=even(sh);if(dur>0)$('ved').value=+dur.toFixed(1);
      $('vmeta').textContent=`${sw} × ${sh}`+(dur?` · ${dur.toFixed(1)}s`:'')+` · ${fmtSize(file.size)}`;
      syncScaleSlider();autoSuggestBps(sw,sh);syncMbFromBps();
    };
    $('vsnap').onclick=snapFn;
    if($('vcs'))$('vcs').onclick=async()=>{
      if(!sw||!sh||!dur){toast('请等待视频加载完成');return}
      const cols=4,rows=4,total=16,tw=320,th=Math.max(120,Math.round(tw*(sh/sw))),hdrH=52;
      const cv=document.createElement('canvas');cv.width=cols*tw+20;cv.height=hdrH+rows*th+20;
      const ctx=cv.getContext('2d');ctx.fillStyle='#111114';ctx.fillRect(0,0,cv.width,cv.height);
      ctx.fillStyle='#ffffff';ctx.font='600 16px -apple-system,sans-serif';
      ctx.fillText(`${file.name}  ·  ${sw}×${sh}  ·  ${dur.toFixed(1)}s  ·  ${fmtSize(file.size)}`,14,32);
      const tv=document.createElement('video');tv.src=url;tv.muted=true;tv.playsInline=true;tv.preload='auto';
      Prog.show('正在生成 4×4 缩略图预览表...',0,()=>{});await tickUI();
      try{
        await new Promise((res,rej)=>{tv.onloadedmetadata=res;tv.onerror=()=>rej(new Error('解码失败'))});
        for(let i=0;i<total;i++){
          if(Prog.canceled)break;
          const t=dur*(i+0.5)/total;
          tv.currentTime=t;
          await new Promise(res=>{const fn=()=>{tv.removeEventListener('seeked',fn);res()};tv.addEventListener('seeked',fn);setTimeout(res,500)});
          const c=i%cols,r=(i/cols)|0,x=10+c*tw,y=hdrH+r*th;
          ctx.drawImage(tv,x+2,y+2,tw-4,th-4);
          ctx.fillStyle='rgba(0,0,0,.62)';ctx.fillRect(x+6,y+th-24,62,18);
          ctx.fillStyle='#fff';ctx.font='12px monospace';
          const mm=String((t/60)|0).padStart(2,'0'),ss=String((t%60)|0).padStart(2,'0');
          ctx.fillText(`${mm}:${ss}`,x+12,y+th-11);
          Prog.update(`抓取缩略图 ${i+1}/16`,((i+1)/total)*95);await tickUI();
        }
        if(!Prog.canceled){const b=await canvasBlob(cv,'image/png');if(b)dlBlob(b,stemOf(file.name)+'_4x4预览表.png')}
      }catch(err){toast(err.message||'生成失败')}
      finally{tv.removeAttribute('src');tv.load();freeCv(cv);Prog.hide()}
    };
    let vRot=0;
    if($('vrot'))$('vrot').onclick=()=>{vRot=(vRot+90)%360;m.style.transform=vRot?`rotate(${vRot}deg)`:'';toast(`已旋转 ${vRot}°`)};
    if($('vsub'))$('vsub').onclick=()=>{
      const inp=document.createElement('input');inp.type='file';inp.accept='.srt,.vtt';
      inp.onchange=async()=>{
        const sf=inp.files[0];if(!sf)return;
        let txt=decodeText(new Uint8Array(await sf.arrayBuffer())).replace(/\r\n?/g,'\n');
        if(!/^WEBVTT/i.test(txt.trim()))txt='WEBVTT\n\n'+txt.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g,'$1.$2');
        m.querySelectorAll('track').forEach(t=>t.remove());
        const tr=document.createElement('track');tr.kind='subtitles';tr.label=sf.name;tr.default=true;tr.src=mkUrl(new Blob([txt],{type:'text/vtt;charset=utf-8'}));
        m.appendChild(tr);toast('已挂载字幕：'+sf.name);
      };
      inp.click();
    };
    if($('vpip'))$('vpip').onclick=()=>{if(document.pictureInPictureElement){document.exitPictureInPicture().catch(()=>{})}else if(m.requestPictureInPicture){m.requestPictureInPicture().catch(()=>toast('画中画不可用'))}else if(m.webkitSupportsPresentationMode?.('picture-in-picture')){m.webkitSetPresentationMode(m.webkitPresentationMode==='picture-in-picture'?'inline':'picture-in-picture')}else{toast('画中画不可用')}};
    $('vmute').onclick=()=>{muteOut=!muteOut;$('vmute').classList.toggle('on',muteOut);$('vmute').textContent=muteOut?'静音导出':'保留声音';syncMbFromBps()};
    $('vsetS').onclick=()=>{$('vst').value=+m.currentTime.toFixed(1);syncMbFromBps()};
    $('vsetE').onclick=()=>{$('ved').value=+Math.max((+$('vst').value||0)+.2,m.currentTime).toFixed(1);syncMbFromBps()};
    if($('vaud'))$('vaud').onclick=async()=>{
      $('vaud').disabled=true;$('vaud').textContent='提取中...';
      try{
        const AC=window.AudioContext||window.webkitAudioContext,ac=new AC();
        const ab=await ac.decodeAudioData(await file.arrayBuffer());ac.close();
        const seg=await renderAudioSegment(ab,+$('vst').value||0,+$('ved').value||ab.duration,1,0);
        dlBlob(encodeWav(seg),stemOf(file.name)+'_音频.wav');
      }catch{toast('该视频没有可解码的音轨')}
      finally{$('vaud').disabled=false;$('vaud').textContent='提取音频'}
    };
    $('vpre').onchange=()=>{
      const v=$('vpre').value;if(!sw||!sh||v==='custom')return;
      if(v==='orig'){$('vw').value=even(sw);$('vh').value=even(sh)}
      else{const target=+v,short=Math.min(sw,sh),sc=Math.min(1,target/short);$('vw').value=even(sw*sc);$('vh').value=even(sh*sc)}
      if(!locked){locked=true;$('vlock').classList.add('on');$('vlock').textContent='锁定比例';$('vfit').classList.add('hidden')}
      syncScaleSlider();autoSuggestBps(+$('vw').value,+$('vh').value);
    };
    $('vscale').oninput=()=>{paintRange($('vscale'));if(!sw||!sh)return;const pct=(+$('vscale').value||100)/100;$('vpre').value=pct===1?'orig':'custom';$('vw').value=even(sw*pct);$('vh').value=even(sh*pct);autoSuggestBps(+$('vw').value,+$('vh').value)};
    $('vlock').onclick=()=>{locked=!locked;$('vlock').classList.toggle('on',locked);$('vlock').textContent=locked?'锁定比例':'自由尺寸';$('vfit').classList.toggle('hidden',locked);if(locked&&sw&&sh)$('vh').value=even((+$('vw').value||sw)*sh/sw)};
    $('vw').oninput=()=>{$('vpre').value='custom';if(locked&&sw)$('vh').value=even(+$('vw').value*sh/sw);syncScaleSlider();autoSuggestBps(+$('vw').value,+$('vh').value)};
    $('vh').oninput=()=>{$('vpre').value='custom';if(locked&&sh)$('vw').value=even(+$('vh').value*sw/sh);syncScaleSlider();autoSuggestBps(+$('vw').value,+$('vh').value)};
    $('vbpsr').oninput=()=>{userBps=true;paintRange($('vbpsr'));$('vbps').value=bpsFromSlide(+$('vbpsr').value);if(dur>0)$('vmb').value=+(((+$('vbps').value||1)+(muteOut?0:.128))*curDur()/8).toFixed(1)};
    $('vbps').oninput=()=>{userBps=true;syncMbFromBps()};
    $('vmb').oninput=syncBpsFromMb;$('vst').oninput=syncMbFromBps;$('ved').oninput=syncMbFromBps;
    if($('vgo'))$('vgo').onclick=async()=>{
      if(cancelJob){cancelJob(true);return}
      if(!sw||!sh){toast('请等待视频加载完成');return}
      const outW=even(+$('vw').value||sw),outH=even(+$('vh').value||sh),fps=+$('vfps').value||30;
      const vbps=Math.max(100000,Math.round((+$('vbps').value||2.5)*1e6));
      const st=Math.max(0,+$('vst').value||0),ed=dur>0?Math.min(dur,Math.max(st+.2,+$('ved').value||dur)):1e9;
      const fmt=vfmts[$('vfmt')?+$('vfmt').value:0],fit=locked?'stretch':$('vfit').value;
      const btn=$('vgo');m.pause();
      if(fmt.kind==='ff'&&window.ProEngines){
        try{
          const clipDur=ed<1e8?Math.max(.2,ed-st):0;
          const extra=[...fmt.args];
          if(muteOut&&!extra.includes('-vn'))extra.push('-an');
          const b=await window.ProEngines.transcodeMedia(file,{label:fmt.label,ext:fmt.ext,mime:fmt.mime,args:extra,start:st,duration:clipDur},Prog);
          dlBlob(b,`${stemOf(file.name)}.${fmt.ext}`);
        }catch(err){if(err?.message!=='CANCELED')toast('转码失败：'+(err?.message||'请重试'));else toast('已取消转码')}
        return;
      }
      if(fmt.kind==='gif'||fmt.kind==='frames'){
        const stepFps=fmt.kind==='gif'?Math.min(12,Math.max(4,Math.round(fps/3))):Math.min(10,Math.max(1,Math.round(fps/5)));
        const clipLen=Math.max(.2,Math.min(fmt.kind==='gif'?15:60,(ed<1e8?ed:dur)-st));
        const totalF=Math.max(2,Math.min(150,Math.round(clipLen*stepFps)));
        const gw=fmt.kind==='gif'?Math.min(640,outW):outW,gh=Math.max(16,Math.round(outH*(gw/outW)));
        const tv2=document.createElement('video');tv2.src=url;tv2.muted=true;tv2.playsInline=true;tv2.preload='auto';
        const cv2=document.createElement('canvas');cv2.width=gw;cv2.height=gh;const ctx2=cv2.getContext('2d');
        Prog.show(`准备${fmt.kind==='gif'?'生成 GIF':'抽取视频帧'} (${totalF} 帧)...`,0,()=>{});
        await tickUI();
        try{
          await new Promise((res,rej)=>{tv2.onloadedmetadata=res;tv2.onerror=()=>rej(new Error('视频解码失败'))});
          const frames=[],ents=[];
          for(let i=0;i<totalF;i++){
            if(Prog.canceled)break;
            tv2.currentTime=st+(clipLen*i/Math.max(1,totalF-1));
            await new Promise(res=>{const fn=()=>{tv2.removeEventListener('seeked',fn);res()};tv2.addEventListener('seeked',fn);setTimeout(res,500)});
            drawFitted(ctx2,tv2,sw,sh,gw,gh,fit,'#000000');
            if(fmt.kind==='gif'){frames.push(ctx2.getImageData(0,0,gw,gh).data)}
            else{const bl=await canvasBlob(cv2,'image/jpeg',.9);if(bl)ents.push({name:`frame_${String(i+1).padStart(4,'0')}.jpg`,data:new Uint8Array(await bl.arrayBuffer())})}
            Prog.update(`已抽取 ${i+1}/${totalF} 帧`,((i+1)/totalF)*90);
            await tickUI();
          }
          if(!Prog.canceled){
            Prog.update(fmt.kind==='gif'?'正在编码 GIF...':'正在打包 ZIP...',96);await tickUI();
            if(fmt.kind==='gif'&&frames.length)dlBlob(encodeGif(frames,gw,gh,Math.max(4,Math.round(100/stepFps))),`${stemOf(file.name)}.gif`);
            else if(ents.length)dlBlob(buildZip(ents),`${stemOf(file.name)}_帧序列_${ents.length}张.zip`);
          }else toast('已取消导出');
        }catch(err){toast(err.message||'导出失败')}
        finally{tv2.removeAttribute('src');tv2.load();freeCv(cv2);Prog.hide()}
        return;
      }
      const tv=document.createElement('video');tv.src=url;tv.playsInline=true;tv.preload='auto';tv.muted=muteOut;
      const cv=document.createElement('canvas');cv.width=outW;cv.height=outH;const ctx=cv.getContext('2d');
      let ac=null,rec=null,timer=0,wUrl='',wk=null,stopped=false,aborted=false;
      const cleanup=(abort=false)=>{
        if(stopped)return;stopped=true;aborted=abort;clearInterval(timer);
        if(wk){try{wk.terminate()}catch{}wk=null}
        if(wUrl){URL.revokeObjectURL(wUrl);wUrl=''}
        try{if(rec&&rec.state!=='inactive')rec.stop()}catch{}
        try{tv.pause();tv.removeAttribute('src');tv.load()}catch{}
        try{ac?.close()}catch{}
        freeCv(cv);
        btn.textContent='导出视频';cancelJob=null;
      };
      cancelJob=cleanup;S.tasks.push(()=>cleanup(true));
      btn.textContent='准备中...';
      try{
        await new Promise((res,rej)=>{tv.onloadedmetadata=res;tv.onerror=()=>rej(new Error('视频解码失败'))});
        tv.currentTime=st;
        await new Promise(res=>{const fn=()=>{tv.removeEventListener('seeked',fn);res()};tv.addEventListener('seeked',fn);setTimeout(res,600)});
        drawFitted(ctx,tv,sw,sh,outW,outH,fit,'#000000');
        const stream=cv.captureStream(fps);
        if(!muteOut){
          try{
            ac=new(window.AudioContext||window.webkitAudioContext)();await ac.resume();
            const sn=ac.createMediaElementSource(tv),dn=ac.createMediaStreamDestination();
            sn.connect(dn);dn.stream.getAudioTracks().forEach(t=>stream.addTrack(t));
          }catch{}
        }
        const chunks=[];
        rec=new MediaRecorder(stream,{mimeType:fmt.mime,videoBitsPerSecond:vbps,audioBitsPerSecond:128000});
        rec.ondataavailable=e=>{if(e.data&&e.data.size>0)chunks.push(e.data)};
        rec.onstop=()=>{
          stream.getTracks().forEach(t=>t.stop());
          if(!aborted&&chunks.length){
            const blob=new Blob(chunks,{type:fmt.mime});
            dlBlob(blob,`${stemOf(file.name)}_${outW}x${outH}_${(+$('vbps').value||2.5)}Mbps.${fmt.ext}`);
          }else if(aborted)toast('已取消导出');
        };
        const paintFrame=()=>{
          if(stopped)return;
          drawFitted(ctx,tv,sw,sh,outW,outH,fit,'#000000');
          if(dur>0){const pct=Math.min(99,Math.max(0,Math.round((tv.currentTime-st)/Math.max(.2,ed-st)*100)));btn.textContent=`取消 (${pct}%)`}
          if(tv.ended||tv.currentTime>=ed)cleanup(false);
        };
        if('requestVideoFrameCallback' in tv){const step=()=>{if(stopped)return;paintFrame();if(!stopped)tv.requestVideoFrameCallback(step)};tv.requestVideoFrameCallback(step)}
        const tickMs=Math.max(15,Math.round(1000/fps));
        try{wUrl=URL.createObjectURL(new Blob([`setInterval(()=>postMessage(0),${tickMs})`],{type:'text/javascript'}));wk=new Worker(wUrl);wk.onmessage=paintFrame}
        catch{timer=setInterval(paintFrame,tickMs)}
        tv.onended=()=>cleanup(false);
        rec.start(250);await tv.play();btn.textContent='取消 (0%)';
      }catch(err){cleanup(true);toast('浏览器编码器不支持当前尺寸或格式')}
    };
    setAction('调整参数',[{name:'调整',fn:()=>{panelOpen=!panelOpen;$('vpanel')?.classList.toggle('hidden',!panelOpen)}}]);
  }else{
    let panelOpen=false,decodedAb=null;
    if($('avol')){paintRange($('avol'));$('avol').oninput=e=>{paintRange(e.target);$('avolv').textContent=e.target.value+'%'}}
    if($('aspd')){paintRange($('aspd'));$('aspd').oninput=e=>{paintRange(e.target);$('aspdv').textContent=(+e.target.value/100).toFixed(2).replace(/\.00$/,'.0')+'x'}}
    m.onloadedmetadata=()=>{
      const dur=Number.isFinite(m.duration)?m.duration:0;
      if($('aed')&&dur>0)$('aed').value=+dur.toFixed(1);
      $('vmeta').textContent=(dur?`${dur.toFixed(1)}s · `:'')+fmtSize(file.size);
    };
    if($('asetS'))$('asetS').onclick=()=>{$('ast').value=+m.currentTime.toFixed(1)};
    ['afade','anorm','arev'].forEach(id=>{if($(id))$(id).onclick=()=>$(id).classList.toggle('on')});
    if($('asetE'))$('asetE').onclick=()=>{$('aed').value=+Math.max((+$('ast').value||0)+.1,m.currentTime).toFixed(1)};
    if($('ago'))$('ago').onclick=async()=>{
      const afmts=getAudioFormats(),af=afmts[$('afmt')?+$('afmt').value:0]||afmts[0];
      $('ago').disabled=true;$('ago').textContent='处理中...';
      try{
        if(!decodedAb){Prog.show('正在解码音频...',-1);await tickUI();const AC=window.AudioContext||window.webkitAudioContext,ac=new AC();decodedAb=await ac.decodeAudioData(await file.arrayBuffer());ac.close();Prog.hide()}
        const seg=await renderAudioSegment(decodedAb,+$('ast').value||0,+$('aed').value||decodedAb.duration,(+$('avol').value||100)/100,+$('asr').value||0,(+$('aspd')?.value||100)/100,{fade:$('afade')?.classList.contains('on'),norm:$('anorm')?.classList.contains('on'),rev:$('arev')?.classList.contains('on')});
        if(af.kind==='ff'&&window.ProEngines){
          const stA=+$('ast').value||0,edA=+$('aed').value||0,durA=edA>stA?edA-stA:0;
          const extra=[...af.args],srA=+$('asr').value||0,volA=(+$('avol').value||100)/100,spdA=(+$('aspd')?.value||100)/100;
          if(srA)extra.push('-ar',String(srA));
          const afs=[];if(volA!==1)afs.push(`volume=${volA.toFixed(2)}`);if(spdA!==1&&spdA>=0.5&&spdA<=2)afs.push(`atempo=${spdA.toFixed(2)}`);
          if(afs.length)extra.push('-af',afs.join(','));
          const b=await window.ProEngines.transcodeMedia(file,{label:af.label,ext:af.ext,mime:af.mime,args:extra,start:stA,duration:durA},Prog);
          dlBlob(b,`${stemOf(file.name)}.${af.ext}`);
        }else if(af.kind==='wav')dlBlob(encodeWav(seg),stemOf(file.name)+'.wav');
        else if(af.kind==='aiff')dlBlob(encodeAiff(seg),stemOf(file.name)+'.aiff');
        else{const b=await encodeAudioViaRecorder(seg,af.mime);dlBlob(b,`${stemOf(file.name)}.${af.ext}`)}
      }catch(err){if(err?.message!=='CANCELED')toast(err?.message||'音频处理失败');else toast('已取消导出')}
      finally{Prog.hide();$('ago').disabled=false;$('ago').textContent='导出音频'}
    };
    if(canAC)setAction('调整参数',[{name:'调整',fn:()=>{panelOpen=!panelOpen;$('apanel')?.classList.toggle('hidden',!panelOpen)}}]);
    if(canWave&&$('specCv')){
      let specAc=null,an=null,raf=0;
      const scv=$('specCv'),sctx=scv.getContext('2d');
      const startSpec=()=>{
        if(specAc)return;
        try{
          const AC=window.AudioContext||window.webkitAudioContext;specAc=new AC();
          const src=specAc.createMediaElementSource(m);an=specAc.createAnalyser();an.fftSize=128;
          src.connect(an);an.connect(specAc.destination);
          const bins=new Uint8Array(an.frequencyBinCount),td=new Uint8Array(an.fftSize);
          const loop=()=>{
            if(!$('specCv')){cancelAnimationFrame(raf);return}
            raf=requestAnimationFrame(loop);
            const w=scv.clientWidth||600,h=scv.clientHeight||74;
            if(scv.width!==w)scv.width=w;if(scv.height!==h)scv.height=h;
            an.getByteFrequencyData(bins);an.getByteTimeDomainData(td);
            let peak=0;for(let i=0;i<td.length;i++){const v=Math.abs((td[i]-128)/128);if(v>peak)peak=v}
            const db=peak>0.0001?(20*Math.log10(peak)).toFixed(1):'-∞';
            sctx.clearRect(0,0,w,h);
            const bw=Math.max(2,(w-20)/bins.length-2);
            sctx.fillStyle='#0071e3';
            for(let i=0;i<bins.length;i++){const bh=(bins[i]/255)*(h-18);sctx.fillRect(10+i*(bw+2),h-6-bh,bw,bh)}
            sctx.fillStyle='rgba(128,128,128,.85)';sctx.font='11px monospace';
            sctx.fillText(`实时 FFT 频谱 · Peak ${db} dBFS`,10,14);
          };
          loop();
        }catch{}
      };
      m.addEventListener('play',()=>{startSpec();specAc?.resume?.()});
      S.tasks.push(()=>{cancelAnimationFrame(raf);specAc?.close?.()});
    }
    if(canWave){
      const cv=$('wavCv');
      (async()=>{
        try{
          const AC=window.AudioContext||window.webkitAudioContext,ac=new AC(),ab=await ac.decodeAudioData(await file.arrayBuffer());ac.close();
          decodedAb=ab;
          const ch=ab.getChannelData(0),bars=150,step=Math.max(1,Math.floor(ch.length/bars)),peaks=[];
          for(let i=0;i<bars;i++){let mx=0;for(let j=0;j<step;j++){const v=Math.abs(ch[i*step+j]);if(v>mx)mx=v}peaks.push(mx)}
          const drawW=()=>{
            const dpr=devicePixelRatio||1,w=cv.clientWidth||600,h=cv.clientHeight||104;if(!w||!h)return;
            if(cv.width!==w*dpr||cv.height!==h*dpr){cv.width=w*dpr;cv.height=h*dpr}
            const ctx=cv.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
            const prog=m.duration?m.currentTime/m.duration:0,dk=document.documentElement.dataset.theme==='dark',bw=w/bars;
            peaks.forEach((p,i)=>{const bh=Math.max(4,p*(h-18));ctx.fillStyle=(i/bars<=prog)?(dk?'#60a5fa':'#2563eb'):(dk?'rgba(255,255,255,.18)':'rgba(0,0,0,.15)');ctx.fillRect(i*bw+1,(h-bh)/2,Math.max(1.5,bw-2),bh)});
          };
          m.ontimeupdate=drawW;cv.onclick=e=>{if(m.duration){const r=cv.getBoundingClientRect();m.currentTime=(e.clientX-r.left)/r.width*m.duration;drawW()}};
          observeResize(cv,drawW);drawW();
        }catch{cv.classList.add('hidden')}
      })();
    }
  }
}
const SFNT_TAG_DESC={
  cmap:'字符码位到字形索引映射',
  head:'全局字体头与度量基准',
  hhea:'水平排版度量表',
  hmtx:'水平字宽与左轴承表',
  maxp:'字形总数与内存剖析',
  name:'字体家族、版权与命名表',
  'OS/2':'跨平台字重、字宽与度量集',
  post:'PostScript 名称与斜体参数',
  glyf:'TrueType 二次贝塞尔轮廓',
  loca:'轮廓数据偏移索引',
  'CFF ':'PostScript Type 2 三次曲线轮廓',
  CFF2:'OpenType 可变字体 CFF2 轮廓',
  fvar:'可变字体轴定义表',
  STAT:'样式属性表',
  GPOS:'高级字距与锚点定位表',
  GSUB:'连字与上下文替换表',
  GDEF:'字形分类定义表',
  COLR:'多层彩色矢量字形表',
  CPAL:'彩色字体调色板',
  SVG :'内嵌 SVG 彩色字形表',
  sbix:'Apple 位图彩色表情字形表',
  CBDT:'彩色位图字形数据表'
};
const UNICODE_BLOCKS=[
  [0x0020,0x007F,'Basic Latin (ASCII)'],
  [0x00A0,0x00FF,'Latin-1 Supplement'],
  [0x0100,0x024F,'Latin Extended'],
  [0x0370,0x03FF,'Greek & Coptic'],
  [0x0400,0x04FF,'Cyrillic'],
  [0x2000,0x206F,'常用标点'],
  [0x2190,0x21FF,'箭头符号'],
  [0x2200,0x22FF,'数学运算符'],
  [0x2460,0x24FF,'带圈数字字母'],
  [0x2500,0x25FF,'制表符与几何图形'],
  [0x2600,0x27BF,'符号与装饰符'],
  [0x3000,0x303F,'CJK 符号与标点'],
  [0x3040,0x30FF,'日文假名'],
  [0x4E00,0x9FFF,'CJK 中日韩统一表意文字'],
  [0xAC00,0xD7AF,'韩文音节'],
  [0xE000,0xF8FF,'私用区图标'],
  [0xFF00,0xFFEF,'全角字符与半角形式'],
  [0x1F300,0x1FAFF,'彩色表情与象形符号']
];
function parseFontBinaryMeta(u8){
  const out={format:'Unknown',tables:[],names:{},metrics:{},codepoints:[],ttcCount:0};
  if(!u8||u8.length<16)return out;
  const dv=new DataView(u8.buffer,u8.byteOffset,u8.byteLength);
  const ascii=(o,n)=>new TextDecoder('latin1').decode(u8.subarray(o,Math.min(u8.length,o+n)));
  const sig=dv.getUint32(0,false);
  let dirOff=0,isWoff1=false;
  if(sig===0x774F4632){out.format='WOFF2 (Web Open Font Format 2.0)';return out}
  if(sig===0x774F4646&&u8.length>=44){
    isWoff1=true;
    const flav=dv.getUint32(4,false);
    out.format=flav===0x4F54544F?'WOFF (OpenType CFF)':'WOFF (TrueType)';
    const numT=dv.getUint16(12,false);
    for(let i=0;i<numT&&44+(i+1)*20<=u8.length;i++){
      const b=44+i*20;
      out.tables.push({tag:ascii(b,4),offset:dv.getUint32(b+4,false),compLen:dv.getUint32(b+8,false),length:dv.getUint32(b+12,false),checksum:dv.getUint32(b+16,false)});
    }
  }else{
    if(sig===0x74746366&&u8.length>=16){
      out.ttcCount=dv.getUint32(8,false);
      dirOff=dv.getUint32(12,false);
      out.format=`TrueType Collection (TTC · ${out.ttcCount} 款合集)`;
    }else if(sig===0x4F54544F)out.format='OpenType (CFF / PostScript)';
    else if(sig===0x00010000||sig===0x74727565)out.format='TrueType (TTF)';
    else return out;
    if(dirOff+12>u8.length)return out;
    const numT=dv.getUint16(dirOff+4,false);
    for(let i=0;i<numT&&dirOff+12+(i+1)*16<=u8.length;i++){
      const b=dirOff+12+i*16;
      const len=dv.getUint32(b+12,false);
      out.tables.push({tag:ascii(b,4),checksum:dv.getUint32(b+4,false),offset:dv.getUint32(b+8,false),compLen:len,length:len});
    }
  }
  const getTableBytes=tag=>{
    const t=out.tables.find(x=>x.tag===tag);
    if(!t||t.offset+t.compLen>u8.length)return null;
    const raw=u8.subarray(t.offset,t.offset+t.compLen);
    if(isWoff1&&t.compLen<t.length){
      try{return decompressPureJs(raw,'deflate')}catch{return null}
    }
    return raw;
  };
  const head=getTableBytes('head');
  if(head&&head.length>=54){
    const hv=new DataView(head.buffer,head.byteOffset,head.byteLength);
    out.metrics.unitsPerEm=hv.getUint16(18,false);
    out.metrics.bbox=[hv.getInt16(36,false),hv.getInt16(38,false),hv.getInt16(40,false),hv.getInt16(42,false)];
  }
  const maxp=getTableBytes('maxp');
  if(maxp&&maxp.length>=6){
    const mv=new DataView(maxp.buffer,maxp.byteOffset,maxp.byteLength);
    out.metrics.numGlyphs=mv.getUint16(4,false);
  }
  const hhea=getTableBytes('hhea');
  if(hhea&&hhea.length>=10){
    const hv=new DataView(hhea.buffer,hhea.byteOffset,hhea.byteLength);
    out.metrics.ascender=hv.getInt16(4,false);
    out.metrics.descender=hv.getInt16(6,false);
    out.metrics.lineGap=hv.getInt16(8,false);
  }
  const os2=getTableBytes('OS/2');
  if(os2&&os2.length>=64){
    const ov=new DataView(os2.buffer,os2.byteOffset,os2.byteLength);
    out.metrics.weightClass=ov.getUint16(4,false);
    out.metrics.widthClass=ov.getUint16(6,false);
    out.metrics.vendor=new TextDecoder('latin1').decode(os2.subarray(58,62)).trim();
  }
  const nm=getTableBytes('name');
  if(nm&&nm.length>=6){
    const nv=new DataView(nm.buffer,nm.byteOffset,nm.byteLength);
    const cnt=nv.getUint16(2,false),strOff=nv.getUint16(4,false);
    const u16be=new TextDecoder('utf-16be');
    const idKey={0:'copyright',1:'family',2:'subfamily',4:'fullName',5:'version',6:'postscript',8:'manufacturer',9:'designer',11:'url',13:'license'};
    for(let i=0;i<cnt&&6+(i+1)*12<=nm.length;i++){
      const b=6+i*12,pid=nv.getUint16(b,false),nid=nv.getUint16(b+6,false),len=nv.getUint16(b+8,false),off=strOff+nv.getUint16(b+10,false);
      const key=idKey[nid];
      if(!key||off+len>nm.length||len===0)continue;
      const slice=nm.subarray(off,off+len);
      let val='';
      if(pid===0||pid===3)val=u16be.decode(slice).replace(/\0/g,'').trim();
      else if(pid===1&&!out.names[key])val=decodeArchiveBytesStr(slice).replace(/\0/g,'').trim();
      if(val&&(pid===3||!out.names[key]))out.names[key]=val;
    }
  }
  const cmap=getTableBytes('cmap');
  if(cmap&&cmap.length>=8){
    const cv=new DataView(cmap.buffer,cmap.byteOffset,cmap.byteLength);
    const numSub=cv.getUint16(2,false);
    let bestOff=0,bestFmt=0,bestScore=-1;
    for(let i=0;i<numSub&&4+(i+1)*8<=cmap.length;i++){
      const b=4+i*8,pid=cv.getUint16(b,false),eid=cv.getUint16(b+2,false),subOff=cv.getUint32(b+4,false);
      if(subOff+4>cmap.length)continue;
      const fmt=cv.getUint16(subOff,false);
      let sc=-1;
      if(fmt===12&&(pid===3||pid===0))sc=100+(pid===3&&eid===10?10:0);
      else if(fmt===4&&(pid===3||pid===0))sc=60+(pid===3&&eid===1?10:0);
      else if(fmt===6||fmt===0)sc=10;
      if(sc>bestScore){bestScore=sc;bestOff=subOff;bestFmt=fmt}
    }
    const cps=[];
    const MAX_CPS=65536;
    if(bestFmt===12&&bestOff+16<=cmap.length){
      const nGroups=cv.getUint32(bestOff+12,false);
      for(let g=0;g<nGroups&&bestOff+16+(g+1)*12<=cmap.length&&cps.length<MAX_CPS;g++){
        const gb=bestOff+16+g*12,sCp=cv.getUint32(gb,false),eCp=cv.getUint32(gb+4,false),sGid=cv.getUint32(gb+8,false);
        for(let cp=Math.max(0x20,sCp);cp<=eCp&&cp<=0x10FFFF&&cps.length<MAX_CPS;cp++){
          if(cp===0xFFFF||(cp>=0xD800&&cp<=0xDFFF))continue;
          const gid=sGid+(cp-sCp);
          if(gid>0)cps.push(cp);
        }
      }
    }else if(bestFmt===4&&bestOff+16<=cmap.length){
      const segCnt=cv.getUint16(bestOff+6,false)>>1;
      const endBase=bestOff+14,startBase=endBase+segCnt*2+2,deltaBase=startBase+segCnt*2,rangeBase=deltaBase+segCnt*2;
      if(rangeBase+segCnt*2<=cmap.length){
        for(let s=0;s<segCnt&&cps.length<MAX_CPS;s++){
          const eCp=cv.getUint16(endBase+s*2,false),sCp=cv.getUint16(startBase+s*2,false);
          if(sCp===0xFFFF)break;
          const delta=cv.getInt16(deltaBase+s*2,false),rOff=cv.getUint16(rangeBase+s*2,false);
          for(let cp=Math.max(0x20,sCp);cp<=eCp&&cps.length<MAX_CPS;cp++){
            if(cp>=0xD800&&cp<=0xDFFF)continue;
            let gid=0;
            if(rOff===0)gid=(cp+delta)&0xFFFF;
            else{
              const gAddr=rangeBase+s*2+rOff+(cp-sCp)*2;
              if(gAddr+2<=cmap.length){
                gid=cv.getUint16(gAddr,false);
                if(gid!==0)gid=(gid+delta)&0xFFFF;
              }
            }
            if(gid>0)cps.push(cp);
          }
        }
      }
    }
    out.codepoints=cps;
  }
  return out;
}
async function renderFont(name,buf,initTab=0){
  const u8=new Uint8Array(buf);
  const meta=parseFontBinaryMeta(u8);
  const fam='VFont_'+Date.now();
  let fontLoaded=false;
  try{const ff=new FontFace(fam,buf);await ff.load();document.fonts.add(ff);fontLoaded=true}catch{}
  if(!fontLoaded&&!meta.tables.length){renderUnknownBinary(u8,name);return}

  // Fallback printable Unicode set for WOFF2 where Brotli stream isn't raw SFNT
  const cps=meta.codepoints.length?meta.codepoints:(()=>{
    const arr=[];
    for(let c=0x21;c<=0x7E;c++)arr.push(c);
    for(let c=0xA1;c<=0xFF;c++)arr.push(c);
    for(const ch of '天地玄黄宇宙洪荒日月盈昃辰宿列张寒来暑往秋收冬藏0123456789，。！？；：「」【】')arr.push(ch.codePointAt(0));
    return[...new Set(arr)].sort((a,b)=>a-b);
  })();
  const availBlocks=UNICODE_BLOCKS.map(([lo,hi,lb],bi)=>{
    let cnt=0;
    for(let i=0;i<cps.length;i++){const c=cps[i];if(c>hi)break;if(c>=lo)cnt++}
    return{lo,hi,lb,bi,cnt};
  }).filter(b=>b.cnt>0);

  let curTab=fontLoaded?initTab:2;
  let sampleTxt='天地玄黄 宇宙洪荒 日月盈昃 辰宿列张\nThe quick brown fox jumps over the lazy dog. 0123456789 !@#$%&*()';
  let fSize=36,selCp=cps.includes(0x41)?0x41:(cps[0]||0x41),blkIdx=-1,glyphQ='',gPage=0;
  const G_PAGE_SZ=240;

  setAction('导出',[
    {name:'复制字体元数据 JSON',fn:()=>copyTxt(JSON.stringify({file:name,format:meta.format,names:meta.names,metrics:meta.metrics,mappedChars:meta.codepoints.length,tables:meta.tables.map(t=>({tag:t.tag,length:t.length}))},null,2),'已复制字体元数据')}
  ]);

  const fmtUHex=cp=>'U+'+cp.toString(16).toUpperCase().padStart(cp>0xFFFF?5:4,'0');
  const utf8HexOf=cp=>[...new TextEncoder().encode(String.fromCodePoint(cp))].map(b=>b.toString(16).toUpperCase().padStart(2,'0')).join(' ');

  const draw=()=>{
    if(curTab===0){
      const sizes=[14,18,24,36,52];
      $('view').innerHTML=`
        <div class="vbar">
          <div class="vbar-g">
            <span style="font-weight:600">${esc(meta.names.fullName||meta.names.family||stemOf(name))}</span>
            <span style="font-size:12px;color:var(--fg3)">${esc(meta.format)}${meta.codepoints.length?` · 收录 ${meta.codepoints.length.toLocaleString()} 字符`:''}</span>
          </div>
          <div class="vbar-g">
            <span class="ctl-g"><span>字号</span><input type="range" id="fsr" min="10" max="160" value="${fSize}" style="width:128px"><span class="ctl-val"><b id="fsv">${fSize}</b>px</span></span>
          </div>
        </div>
        <textarea class="font-in" id="fin" style="font-family:'${fam}',sans-serif;font-size:${fSize}px;min-height:132px;margin-bottom:14px">${esc(sampleTxt)}</textarea>
        <div class="card" style="padding:14px 18px">
          <div style="font-size:11.5px;font-weight:600;color:var(--fg3);margin-bottom:10px">多字号排版瀑布流</div>
          ${sizes.map(sz=>`<div style="padding:8px 0;border-bottom:1px solid var(--border)"><div style="font:11px/1 var(--mono);color:var(--fg3);margin-bottom:4px">${sz}px</div><div class="wf-line" style="font-family:'${fam}',sans-serif;font-size:${sz}px;line-height:1.38;word-break:break-word">${esc(sampleTxt.split('\n')[0]||sampleTxt)}</div></div>`).join('')}
        </div>`;
      paintRange($('fsr'));
      $('fsr').oninput=e=>{fSize=+e.target.value;paintRange(e.target);$('fsv').textContent=fSize;$('fin').style.fontSize=fSize+'px'};
      $('fin').oninput=e=>{
        sampleTxt=e.target.value;
        const firstLine=sampleTxt.split('\n')[0]||sampleTxt;
        $('view').querySelectorAll('.wf-line').forEach(el=>el.textContent=firstLine);
      };
      return;
    }
    if(curTab===1){
      const qRaw=glyphQ.trim();
      let filtered=cps;
      if(blkIdx>=0){
        const blk=availBlocks.find(b=>b.bi===blkIdx);
        if(blk)filtered=filtered.filter(c=>c>=blk.lo&&c<=blk.hi);
      }
      if(qRaw){
        const hexM=qRaw.match(/^(?:U\+?|0x)([0-9a-fA-F]{1,6})$/i)||(/^[0-9a-fA-F]{4,6}$/.test(qRaw)?[null,qRaw]:null);
        if(hexM){
          const targetCp=parseInt(hexM[1],16);
          const hexPrefix=hexM[1].toUpperCase();
          filtered=filtered.filter(c=>c===targetCp||c.toString(16).toUpperCase().padStart(4,'0').includes(hexPrefix));
        }else{
          const qCps=new Set([...qRaw].map(ch=>ch.codePointAt(0)));
          filtered=filtered.filter(c=>qCps.has(c)||c.toString(16).toUpperCase().includes(qRaw.toUpperCase()));
        }
      }
      const totalPages=Math.max(1,Math.ceil(filtered.length/G_PAGE_SZ));
      if(gPage>=totalPages)gPage=totalPages-1;
      if(gPage<0)gPage=0;
      const slice=filtered.slice(gPage*G_PAGE_SZ,(gPage+1)*G_PAGE_SZ);
      if(!filtered.includes(selCp)&&slice.length)selCp=slice[0];
      const selCh=String.fromCodePoint(selCp);

      $('view').innerHTML=`
        <div class="glyph-detail" id="glyphInspector">
          <div class="glyph-big" id="gBigCh" style="font-family:'${fam}',sans-serif">${esc(selCh)}</div>
          <div style="flex:1;min-width:200px">
            <div style="font-size:15px;font-weight:700;font-family:var(--mono)" id="gCodeHex">${fmtUHex(selCp)}</div>
            <div style="font-size:12px;color:var(--fg2);margin-top:4px;font-family:var(--mono)" id="gCodeSub">十进制: ${selCp} · UTF-8: ${utf8HexOf(selCp)} · HTML: &amp;#x${selCp.toString(16).toUpperCase()};</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button class="btn sm sub" id="gCpChar">复制字符</button>
            <button class="btn sm sub" id="gCpHex">复制码位</button>
          </div>
        </div>
        <div class="vbar">
          <div class="vbar-g">
            <select id="gBlkSel" style="height:28px;font-size:12px;max-width:220px">
              <option value="-1">全部区块 (${cps.length.toLocaleString()})</option>
              ${availBlocks.map(b=>`<option value="${b.bi}" ${b.bi===blkIdx?'selected':''}>${esc(b.lb)} (${b.cnt})</option>`).join('')}
            </select>
            <input type="text" id="gSearchIn" value="${esc(glyphQ)}" placeholder="搜索 U+码位 或 字符..." style="width:175px;height:28px;font-size:12px">
            <span style="font-size:12px;color:var(--fg3)">${filtered.length.toLocaleString()} 字形${!meta.codepoints.length?' (WOFF2 常用预览集)':''}</span>
          </div>
          <div class="vbar-g">
            <button class="btn sm sub" id="gPrevPg" ${gPage<=0?'disabled':''}>上一页</button>
            <span style="font-size:12px;color:var(--fg2);font-variant-numeric:tabular-nums">${gPage+1} / ${totalPages}</span>
            <button class="btn sm sub" id="gNextPg" ${gPage+1>=totalPages?'disabled':''}>下一页</button>
          </div>
        </div>
        <div class="glyph-grid" id="glyphGridHost">
          ${slice.map(cp=>{const ch=String.fromCodePoint(cp);return`<div class="glyph-cell${cp===selCp?' on':''}" data-cp="${cp}" title="点击检视 · 双击复制 ${fmtUHex(cp)}"><div class="glyph-ch" style="font-family:'${fam}',sans-serif">${esc(ch)}</div><div class="glyph-cp">${fmtUHex(cp)}</div></div>`}).join('')}
        </div>`;
      const paintSel=cp=>{
        selCp=cp;
        const ch=String.fromCodePoint(cp);
        if($('gBigCh'))$('gBigCh').textContent=ch;
        if($('gCodeHex'))$('gCodeHex').textContent=fmtUHex(cp);
        if($('gCodeSub'))$('gCodeSub').innerHTML=`十进制: ${cp} · UTF-8: ${utf8HexOf(cp)} · HTML: &amp;#x${cp.toString(16).toUpperCase()};`;
        $('glyphGridHost')?.querySelectorAll('.glyph-cell.on').forEach(x=>x.classList.remove('on'));
        $('glyphGridHost')?.querySelector(`.glyph-cell[data-cp="${cp}"]`)?.classList.add('on');
      };
      $('glyphGridHost').onclick=e=>{const cell=e.target.closest('.glyph-cell[data-cp]');if(cell)paintSel(+cell.dataset.cp)};
      $('glyphGridHost').ondblclick=e=>{const cell=e.target.closest('.glyph-cell[data-cp]');if(cell){const cp=+cell.dataset.cp;copyTxt(String.fromCodePoint(cp),`已复制字符 ${String.fromCodePoint(cp)} (${fmtUHex(cp)})`)}};
      $('gCpChar').onclick=()=>copyTxt(String.fromCodePoint(selCp),`已复制字符 ${String.fromCodePoint(selCp)}`);
      $('gCpHex').onclick=()=>copyTxt(fmtUHex(selCp),`已复制码位 ${fmtUHex(selCp)}`);
      $('gBlkSel').onchange=e=>{blkIdx=+e.target.value;gPage=0;draw()};
      $('gPrevPg').onclick=()=>{if(gPage>0){gPage--;draw()}};
      $('gNextPg').onclick=()=>{if(gPage+1<totalPages){gPage++;draw()}};
      $('gSearchIn').oninput=e=>{
        glyphQ=e.target.value||'';gPage=0;
        const pos=e.target.selectionStart;
        draw();
        const ni=$('gSearchIn');if(ni){ni.focus();try{ni.setSelectionRange(pos,pos)}catch{}}
      };
      return;
    }
    const nmRows=[
      ['字体全称',meta.names.fullName],
      ['字体家族',meta.names.family],
      ['字重样式',meta.names.subfamily],
      ['PostScript 名称',meta.names.postscript],
      ['版本号',meta.names.version],
      ['制造商 / 厂商',meta.names.manufacturer||meta.metrics.vendor],
      ['设计师',meta.names.designer],
      ['版权声明',meta.names.copyright],
      ['授权许可',meta.names.license]
    ].filter(r=>r[1]);
    $('view').innerHTML=`
      <div class="kv-grid" style="margin-top:0;margin-bottom:14px">
        <div><b>封装格式</b>${esc(meta.format)}</div>
        <div><b>字形总数 / Unicode 映射</b>${meta.metrics.numGlyphs!=null?meta.metrics.numGlyphs.toLocaleString():'—'} / ${meta.codepoints.length?meta.codepoints.length.toLocaleString():'—'}</div>
        <div><b>字形单位 / 字重</b>${meta.metrics.unitsPerEm||'—'}${meta.metrics.weightClass?` · Weight ${meta.metrics.weightClass}`:''}</div>
        <div><b>上伸部 / 下伸部</b>${meta.metrics.ascender!=null?`${meta.metrics.ascender} / ${meta.metrics.descender}`:'—'}</div>
      </div>
      ${nmRows.length?`<div class="card" style="margin-bottom:14px"><div class="card-hd"><span>字体命名与版权元数据 (name 表)</span><span class="badge">${nmRows.length} 项</span></div><div class="tbl-wrap"><table class="tbl"><thead><tr><th style="width:190px">字段</th><th>内容</th></tr></thead><tbody>${nmRows.map(([k,v])=>`<tr><td><b>${esc(k)}</b></td><td style="word-break:break-word">${esc(v)}</td></tr>`).join('')}</tbody></table></div></div>`:''}
      ${meta.tables.length?`<div class="card"><div class="card-hd"><span>OpenType / SFNT 内部数据表目录</span><span class="badge">${meta.tables.length} 张表</span></div><div class="tbl-wrap"><table class="tbl"><thead><tr><th style="width:90px">Tag</th><th style="width:120px">偏移量</th><th style="width:110px">原始大小</th><th style="width:120px">校验和</th><th>功能说明</th></tr></thead><tbody>${meta.tables.map(t=>`<tr><td><code><b>${esc(t.tag)}</b></code></td><td><code>0x${t.offset.toString(16).toUpperCase()}</code></td><td>${fmtSize(t.length)}</td><td><code>0x${(t.checksum>>>0).toString(16).toUpperCase().padStart(8,'0')}</code></td><td style="color:var(--fg2);font-size:12.5px">${esc(SFNT_TAG_DESC[t.tag]||'OpenType 扩展数据表')}</td></tr>`).join('')}</tbody></table></div></div>`:'<div class="card-note">WOFF2 采用 Brotli 整体流压缩，浏览器已原生解码渲染字形</div>'}`;
  };
  setCenterToggle(['排版瀑布','字形网格','字体表信息'],curTab,idx=>{curTab=idx;draw()});
  draw();
}
function parseGlb(u8){
  const tris=[],dv=new DataView(u8.buffer,u8.byteOffset,u8.byteLength);
  if(u8.length<20||dv.getUint32(0,true)!==0x46546C67)return{tris,pts:[]};
  let p=12,json=null,bin=null;
  while(p+8<=u8.length){
    const len=dv.getUint32(p,true),typ=dv.getUint32(p+4,true);p+=8;
    if(typ===0x4E4F534A)json=JSON.parse(new TextDecoder().decode(u8.subarray(p,p+len)));
    else if(typ===0x004E4942)bin=u8.subarray(p,p+len);
    p+=len;
  }
  if(!json||!bin||!json.meshes)return{tris,pts:[]};
  const bdv=new DataView(bin.buffer,bin.byteOffset,bin.byteLength);
  const readAcc=idx=>{
    const ac=json.accessors?.[idx],bv=json.bufferViews?.[ac?.bufferView];if(!ac||!bv)return null;
    const off=(bv.byteOffset||0)+(ac.byteOffset||0),cnt=ac.count,ct=ac.componentType,nComp={SCALAR:1,VEC2:2,VEC3:3,VEC4:4}[ac.type]||1;
    const cSz=ct===5126||ct===5125?4:ct===5123||ct===5122?2:1,stride=bv.byteStride||(nComp*cSz);
    const out=[];
    for(let i=0;i<cnt;i++){
      const o=off+i*stride;
      if(nComp===1)out.push(ct===5125?bdv.getUint32(o,true):ct===5123?bdv.getUint16(o,true):bin[o]);
      else out.push([bdv.getFloat32(o,true),bdv.getFloat32(o+4,true),bdv.getFloat32(o+8,true)]);
    }
    return out;
  };
  for(const mesh of json.meshes){
    for(const pr of (mesh.primitives||[])){
      const pos=readAcc(pr.attributes?.POSITION);if(!pos)continue;
      const idx=pr.indices!=null?readAcc(pr.indices):null;
      if(idx){for(let i=0;i+2<idx.length&&tris.length<400000;i+=3){const a=pos[idx[i]],b=pos[idx[i+1]],c=pos[idx[i+2]];if(a&&b&&c)tris.push([a,b,c])}}
      else{for(let i=0;i+2<pos.length&&tris.length<400000;i+=3)tris.push([pos[i],pos[i+1],pos[i+2]])}
    }
  }
  return{tris,pts:[]};
}
function parse3D(ext,u8){
  if(ext==='glb')return parseGlb(u8);
  const tris=[],pts=[];
  if(ext==='obj'){
    const vs=[],lines=new TextDecoder().decode(u8).split(/\r?\n/);
    for(const l of lines){const p=l.trim().split(/\s+/);if(p[0]==='v'&&p.length>=4)vs.push([+p[1],+p[2],+p[3]]);else if(p[0]==='f'&&p.length>=4){const idx=p.slice(1).map(x=>parseInt(x.split('/')[0],10)-1);for(let i=1;i+1<idx.length;i++)if(vs[idx[0]]&&vs[idx[i]]&&vs[idx[i+1]])tris.push([vs[idx[0]],vs[idx[i]],vs[idx[i+1]]])}}
    if(!tris.length)pts.push(...vs);
  }else if(ext==='ply'){
    const lines=new TextDecoder().decode(u8).split(/\r?\n/);let vc=0,fc=0,i=0;
    while(i<lines.length){const l=lines[i++].trim();if(l.startsWith('element vertex'))vc=+l.split(/\s+/)[2]||0;else if(l.startsWith('element face'))fc=+l.split(/\s+/)[2]||0;else if(l==='end_header')break}
    const vs=[];for(let k=0;k<vc&&i<lines.length;k++){const p=lines[i++].trim().split(/\s+/).map(Number);if(p.length>=3&&Number.isFinite(p[0]))vs.push([p[0],p[1],p[2]])}
    for(let k=0;k<fc&&i<lines.length;k++){const p=lines[i++].trim().split(/\s+/).map(Number),n=p[0];for(let j=1;j+1<n;j++)if(vs[p[1]]&&vs[p[1+j]]&&vs[p[2+j]])tris.push([vs[p[1]],vs[p[1+j]],vs[p[2+j]]])}
    if(!tris.length)pts.push(...vs);
  }else{
    const dv=new DataView(u8.buffer,u8.byteOffset,u8.byteLength),n=u8.length>=84?dv.getUint32(80,true):0;
    if(84+n*50===u8.length&&n>0)for(let i=0;i<n;i++){const o=84+i*50+12;tris.push([[dv.getFloat32(o,true),dv.getFloat32(o+4,true),dv.getFloat32(o+8,true)],[dv.getFloat32(o+12,true),dv.getFloat32(o+16,true),dv.getFloat32(o+20,true)],[dv.getFloat32(o+24,true),dv.getFloat32(o+28,true),dv.getFloat32(o+32,true)]])}
    else{const re=/vertex\s+([\deE.+-]+)\s+([\deE.+-]+)\s+([\deE.+-]+)/g,txt=new TextDecoder().decode(u8),v=[];let m;while((m=re.exec(txt)))v.push([+m[1],+m[2],+m[3]]);for(let i=0;i+2<v.length;i+=3)tris.push([v[i],v[i+1],v[i+2]])}
  }
  return{tris,pts};
}
function render3D(ext,u8,name='model'){
  const{tris,pts}=parse3D(ext,u8),allV=tris.length?tris.flat():pts;
  if(!allV.length){renderHex(S.file,u8);return}
  let mx=[1e9,1e9,1e9],Mx=[-1e9,-1e9,-1e9];for(const v of allV)for(let k=0;k<3;k++){if(v[k]<mx[k])mx[k]=v[k];if(v[k]>Mx[k])Mx[k]=v[k]}
  const cx=(mx[0]+Mx[0])/2,cy=(mx[1]+Mx[1])/2,cz=(mx[2]+Mx[2])/2,sc=2/Math.max(Mx[0]-mx[0],Mx[1]-mx[1],Mx[2]-mx[2],1e-5);
  $('view').innerHTML=`<div class="vbar"><div class="vbar-g"><span>${tris.length?tris.length.toLocaleString()+' 三角面':pts.length.toLocaleString()+' 顶点'}</span><span id="glTag"></span></div></div><canvas class="c3d" id="c3d"></canvas>`;
  const cv=$('c3d');let rx=-.45,ry=.6,zm=1,wire=false,drag=false,lx=0,ly=0;
  const gl=tris.length?cv.getContext('webgl2',{preserveDrawingBuffer:true,antialias:true}):null;
  let draw;
  if(gl){
    $('glTag').textContent='· WebGL2 硬件加速';
    const posArr=new Float32Array(tris.length*9),wireArr=new Float32Array(tris.length*18);
    for(let i=0;i<tris.length;i++){
      const t=tris[i],a=[(t[0][0]-cx)*sc,(t[0][1]-cy)*sc,(t[0][2]-cz)*sc],b=[(t[1][0]-cx)*sc,(t[1][1]-cy)*sc,(t[1][2]-cz)*sc],c=[(t[2][0]-cx)*sc,(t[2][1]-cy)*sc,(t[2][2]-cz)*sc];
      posArr.set(a,i*9);posArr.set(b,i*9+3);posArr.set(c,i*9+6);
      wireArr.set(a,i*18);wireArr.set(b,i*18+3);wireArr.set(b,i*18+6);wireArr.set(c,i*18+9);wireArr.set(c,i*18+12);wireArr.set(a,i*18+15);
    }
    const mkS=(tp,src)=>{const sh=gl.createShader(tp);gl.shaderSource(sh,src);gl.compileShader(sh);return sh};
    const prg=gl.createProgram();
    gl.attachShader(prg,mkS(gl.VERTEX_SHADER,`#version 300 es
      in vec3 p;uniform mat3 r;uniform vec2 asp;uniform float z;out vec3 v;
      void main(){vec3 q=r*p;v=q;gl_Position=vec4(q.x*z*asp.x,q.y*z*asp.y,q.z*0.35,1.0);}`));
    gl.attachShader(prg,mkS(gl.FRAGMENT_SHADER,`#version 300 es
      precision highp float;in vec3 v;uniform int w;uniform int dk;out vec4 o;
      void main(){
        if(w==1){o=dk==1?vec4(.38,.65,.98,.7):vec4(.15,.39,.92,.65);return;}
        vec3 n=normalize(cross(dFdx(v),dFdy(v)));
        float lit=max(.18,abs(dot(n,normalize(vec3(.3,.45,.85)))));
        float base=dk==1?.18:.32;vec3 col=vec3(base+lit*.62,base+lit*.64,min(1.,base+lit*.70));
        o=vec4(col,1.0);
      }`));
    gl.linkProgram(prg);gl.useProgram(prg);
    const locP=gl.getAttribLocation(prg,'p'),uR=gl.getUniformLocation(prg,'r'),uA=gl.getUniformLocation(prg,'asp'),uZ=gl.getUniformLocation(prg,'z'),uW=gl.getUniformLocation(prg,'w'),uD=gl.getUniformLocation(prg,'dk');
    const bTri=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,bTri);gl.bufferData(gl.ARRAY_BUFFER,posArr,gl.STATIC_DRAW);
    const bWir=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,bWir);gl.bufferData(gl.ARRAY_BUFFER,wireArr,gl.STATIC_DRAW);
    gl.enable(gl.DEPTH_TEST);gl.enableVertexAttribArray(locP);
    draw=()=>{
      const dpr=devicePixelRatio||1,w=cv.clientWidth,h=cv.clientHeight;if(!w||!h)return;
      if(cv.width!==w*dpr||cv.height!==h*dpr){cv.width=w*dpr;cv.height=h*dpr}
      gl.viewport(0,0,cv.width,cv.height);
      const dk=document.documentElement.dataset.theme==='dark'?1:0;
      gl.clearColor(dk?.09:.965,dk?.10:.97,dk?.125:.976,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      const ca=Math.cos(rx),sa=Math.sin(rx),cb=Math.cos(ry),sb=Math.sin(ry);
      gl.uniformMatrix3fv(uR,false,[cb,sa*sb,-ca*sb,0,ca,sa,sb,-sa*cb,ca*cb]);
      const asp=w>h?[h/w,1]:[1,w/h];gl.uniform2f(uA,asp[0]*.68,asp[1]*.68);
      gl.uniform1f(uZ,zm);gl.uniform1i(uW,wire?1:0);gl.uniform1i(uD,dk);
      gl.bindBuffer(gl.ARRAY_BUFFER,wire?bWir:bTri);gl.vertexAttribPointer(locP,3,gl.FLOAT,false,0,0);
      gl.drawArrays(wire?gl.LINES:gl.TRIANGLES,0,wire?tris.length*6:tris.length*3);
    };
  }else{
    const ctx=cv.getContext('2d'),normT=tris.slice(0,25000).map(t=>t.map(v=>[(v[0]-cx)*sc,(v[1]-cy)*sc,(v[2]-cz)*sc])),normP=pts.slice(0,30000).map(v=>[(v[0]-cx)*sc,(v[1]-cy)*sc,(v[2]-cz)*sc]);
    draw=()=>{
      const dpr=devicePixelRatio||1,w=cv.clientWidth,h=cv.clientHeight;if(!w||!h)return;
      if(cv.width!==w*dpr||cv.height!==h*dpr){cv.width=w*dpr;cv.height=h*dpr}
      ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
      const ca=Math.cos(rx),sa=Math.sin(rx),cb=Math.cos(ry),sb=Math.sin(ry),f=Math.min(w,h)*.34*zm,dk=document.documentElement.dataset.theme==='dark';
      const rot=([x,y,z])=>{const x1=x*cb+z*sb,z1=-x*sb+z*cb;return[x1,y*ca-z1*sa,y*sa+z1*ca]};
      if(normT.length){
        const list=[];for(const t of normT){const a=rot(t[0]),b=rot(t[1]),c=rot(t[2]),ux=b[0]-a[0],uy=b[1]-a[1],uz=b[2]-a[2],vx=c[0]-a[0],vy=c[1]-a[1],vz=c[2]-a[2];let nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx,nl=Math.hypot(nx,ny,nz)||1;list.push({a,b,c,z:(a[2]+b[2]+c[2])/3,lit:Math.max(.18,Math.abs((nx*.3+ny*.4+nz*.85)/nl))})}
        list.sort((p,q)=>p.z-q.z);
        for(const p of list){const P=v=>[w/2+v[0]*f,h/2-v[1]*f],A=P(p.a),B=P(p.b),C=P(p.c);ctx.beginPath();ctx.moveTo(A[0],A[1]);ctx.lineTo(B[0],B[1]);ctx.lineTo(C[0],C[1]);ctx.closePath();if(wire){ctx.strokeStyle=dk?'rgba(96,165,250,.55)':'rgba(37,99,235,.55)';ctx.lineWidth=.7;ctx.stroke()}else{const g=Math.round((dk?45:80)+p.lit*155);ctx.fillStyle=`rgb(${g},${g+6},${Math.min(255,g+18)})`;ctx.fill()}}
      }else{ctx.fillStyle=dk?'#60a5fa':'#2563eb';for(const pt of normP){const p=rot(pt);ctx.fillRect(w/2+p[0]*f,h/2-p[1]*f,2,2)}}
    };
  }
  setAction('保存',[{name:'导出当前视图',sub:'.png',fn:()=>exportCanvasPng('c3d',stemOf(name)+'.png')}]);
  if(tris.length)setCenterToggle(['实体','线框'],0,idx=>{wire=idx===1;draw()});
  cv.onpointerdown=e=>{drag=true;lx=e.clientX;ly=e.clientY;cv.setPointerCapture(e.pointerId)};
  cv.onpointermove=e=>{if(!drag)return;ry+=(e.clientX-lx)*.008;rx+=(e.clientY-ly)*.008;lx=e.clientX;ly=e.clientY;draw()};
  cv.onpointerup=()=>drag=false;cv.onwheel=e=>{e.preventDefault();zm=Math.max(.3,Math.min(5,zm*(e.deltaY>0?.92:1.08)));draw()};
  observeResize(cv,draw);draw();
}


async function renderPsd(u8,name){
  Prog.show(`正在解码 PSD · ${name} (${fmtSize(u8.length)})...`,-1);
  await tickUI();
  let cv=null;
  try{cv=await decodePsdToCanvas(u8)}catch{}
  if(!cv){Prog.hide();renderHex(S.file,u8);return}
  const blob=await canvasBlob(cv,'image/png');
  freeCv(cv);
  Prog.hide();
  if(!blob){renderHex(S.file,u8);return}
  const pf=new File([blob],stemOf(name)+'.png',{type:'image/png'});
  renderImage(pf,new Uint8Array(await blob.arrayBuffer()),false);
}
function parseMidi(u8){
  if(!u8||u8.length<14)return null;
  const dv=new DataView(u8.buffer,u8.byteOffset,u8.byteLength);
  if(dv.getUint32(0,false)!==0x4D546864)return null; // MThd
  const hdrLen=dv.getUint32(4,false),ntrks=dv.getUint16(10,false),div=dv.getUint16(12,false);
  if(div&0x8000||div===0)return null;
  const tpq=div;
  let pos=8+hdrLen;
  const tempos=[{tick:0,usPerBeat:500000}],rawNotes=[];
  for(let t=0;t<ntrks&&pos+8<=u8.length;t++){
    const id=dv.getUint32(pos,false),tlen=dv.getUint32(pos+4,false);
    pos+=8;
    const end=Math.min(u8.length,pos+tlen);
    if(id!==0x4D54726B){pos=end;continue}
    let p=pos,tick=0,runSt=0;
    const open=new Map();
    const readVar=()=>{let v=0,b=0,cnt=0;do{if(p>=end)break;b=u8[p++];v=(v<<7)|(b&0x7F);cnt++}while((b&0x80)&&cnt<5);return v};
    while(p<end){
      tick+=readVar();
      if(p>=end)break;
      let st=u8[p];
      if(st<0x80){if(!runSt)break;st=runSt}else{p++;if(st<0xF0)runSt=st}
      const hi=st&0xF0,ch=st&0x0F;
      if(hi===0x90||hi===0x80){
        const note=u8[p++]??0,vel=u8[p++]??0;
        const key=(ch<<8)|note;
        if(hi===0x90&&vel>0){open.set(key,{tick,vel:vel/127})}
        else{
          const stObj=open.get(key);
          if(stObj){rawNotes.push({ch,note,vel:stObj.vel,sTick:stObj.tick,eTick:Math.max(stObj.tick+1,tick)});open.delete(key)}
        }
      }else if(hi===0xA0||hi===0xB0||hi===0xE0){p+=2}
      else if(hi===0xC0||hi===0xD0){p+=1}
      else if(st===0xFF){
        const metaType=u8[p++]??0,mlen=readVar();
        if(metaType===0x51&&mlen===3&&p+3<=end){
          tempos.push({tick,usPerBeat:(u8[p]<<16)|(u8[p+1]<<8)|u8[p+2]});
        }
        p+=mlen;
      }else if(st===0xF0||st===0xF7){const slen=readVar();p+=slen}
    }
    pos=end;
  }
  if(!rawNotes.length)return null;
  tempos.sort((a,b)=>a.tick-b.tick);
  const segs=[];let accSec=0;
  for(let i=0;i<tempos.length;i++){
    if(i>0)accSec+=((tempos[i].tick-tempos[i-1].tick)/tpq)*(tempos[i-1].usPerBeat/1e6);
    segs.push({tick:tempos[i].tick,sec:accSec,usPerBeat:tempos[i].usPerBeat});
  }
  const tickToSec=tk=>{
    let s=segs[0];
    for(let i=1;i<segs.length;i++){if(segs[i].tick<=tk)s=segs[i];else break}
    return s.sec+((tk-s.tick)/tpq)*(s.usPerBeat/1e6);
  };
  let maxEnd=0;
  const notes=rawNotes.map(n=>{
    const start=tickToSec(n.sTick),end=tickToSec(n.eTick),dur=Math.max(0.03,end-start);
    if(start+dur>maxEnd)maxEnd=start+dur;
    return{ch:n.ch,note:n.note,vel:n.vel,start,dur};
  }).sort((a,b)=>a.start-b.start);
  return{notes,dur:maxEnd};
}
function renderMidi(u8,name){
  const mid=parseMidi(u8);if(!mid||!mid.notes.length){renderHex(S.file,u8);return}
  const{notes,dur}=mid,minN=Math.min(...notes.map(n=>n.note)),maxN=Math.max(...notes.map(n=>n.note));
  let ac=null,playing=false,t0=0,raf=0;
  const stop=()=>{playing=false;cancelAnimationFrame(raf);if(ac){try{ac.close()}catch{}ac=null}if($('mplay'))$('mplay').textContent='播放'};
  S.tasks.push(stop);
  const scheduleNotes=(ctx,dest,offset=0)=>{
    const base=ctx.currentTime+.05;
    for(const n of notes.slice(0,4000)){
      if(n.ch===9)continue;
      const st=base+n.start-offset;if(st+n.dur<base)continue;
      const osc=ctx.createOscillator(),g=ctx.createGain();
      osc.type='triangle';osc.frequency.value=440*Math.pow(2,(n.note-69)/12);
      const peak=Math.min(.14,n.vel*.12);
      g.gain.setValueAtTime(.0001,Math.max(base,st));
      g.gain.linearRampToValueAtTime(peak,Math.max(base,st)+.015);
      g.gain.exponentialRampToValueAtTime(.0001,Math.max(base+.02,st+n.dur+.06));
      osc.connect(g);g.connect(dest);osc.start(Math.max(base,st));osc.stop(Math.max(base+.03,st+n.dur+.08));
    }
  };
  const doWav=async()=>{
    toast('正在合成 WAV...');
    const sr=44100,oac=new OfflineAudioContext(2,Math.max(1,Math.ceil((dur+.5)*sr)),sr);
    scheduleNotes(oac,oac.destination,0);
    dlBlob(encodeWav(await oac.startRendering()),stemOf(name)+'.wav');
  };
  setAction('保存',[{name:'导出音频',sub:'.wav',fn:doWav},{name:'导出钢琴卷帘',sub:'.png',fn:()=>exportCanvasPng('midiCv',stemOf(name)+'.png')}]);
  $('view').innerHTML=`<div class="vbar"><div class="vbar-g"><button class="btn sm pri" id="mplay">播放</button><span>${notes.length.toLocaleString()} 个音符 · ${dur.toFixed(1)}s</span></div></div><canvas class="cv-box" id="midiCv" style="height:340px;cursor:default"></canvas>`;
  const cv=$('midiCv');
  const paint=(cur=0)=>{
    const dpr=devicePixelRatio||1,w=cv.clientWidth||700,h=cv.clientHeight||340;if(!w||!h)return;
    if(cv.width!==w*dpr||cv.height!==h*dpr){cv.width=w*dpr;cv.height=h*dpr}
    const ctx=cv.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
    const dk=document.documentElement.dataset.theme==='dark',span=Math.max(12,maxN-minN+2),rowH=(h-24)/span;
    for(const n of notes){
      const x=12+(n.start/Math.max(.1,dur))*(w-24),nw=Math.max(2,(n.dur/Math.max(.1,dur))*(w-24)),y=h-12-(n.note-minN+1)*rowH;
      ctx.fillStyle=(cur>=n.start&&cur<=n.start+n.dur)?(dk?'#4ade80':'#16a34a'):(dk?'#60a5fa':'#2563eb');
      ctx.fillRect(x,y,nw,Math.max(2,rowH-1));
    }
    if(cur>0){const px=12+(cur/Math.max(.1,dur))*(w-24);ctx.strokeStyle=dk?'#f87171':'#dc2626';ctx.lineWidth=1.5;ctx.beginPath();ctx.moveTo(px,0);ctx.lineTo(px,h);ctx.stroke()}
  };
  $('mplay').onclick=()=>{
    if(playing){stop();paint(0);return}
    const AC=window.AudioContext||window.webkitAudioContext;ac=new AC();if(ac.state==='suspended')ac.resume().catch(()=>{});
    playing=true;t0=ac.currentTime;$('mplay').textContent='停止';
    scheduleNotes(ac,ac.destination,0);
    const tick=()=>{if(!playing)return;const c=ac.currentTime-t0;paint(c);if(c>=dur+.2){stop();paint(0)}else raf=requestAnimationFrame(tick)};
    raf=requestAnimationFrame(tick);
  };
  observeResize(cv,()=>paint(0));paint(0);
}


/* ==================== 18. v3.5 MAX-COMPATIBILITY: DXF / MOBI / BINARY HEADER DISSECTOR ==================== */
function renderDxf(txt,name){
  const lines=txt.replace(/\r\n?/g,'\n').split('\n');
  const ents=[];
  let inEnts=false,cur=null;
  for(let i=0;i+1<lines.length;i+=2){
    const code=lines[i].trim(),val=lines[i+1].trim();
    if(code==='2'&&val==='ENTITIES'){inEnts=true;continue}
    if(code==='0'&&val==='ENDSEC'){if(cur)ents.push(cur);cur=null;inEnts=false;continue}
    if(!inEnts)continue;
    if(code==='0'){if(cur)ents.push(cur);cur={type:val,pts:[]}}
    else if(cur){
      if(code==='10')cur.x1=parseFloat(val);
      else if(code==='20'){cur.y1=parseFloat(val);if(cur.type==='LWPOLYLINE')cur.pts.push([cur.x1,cur.y1])}
      else if(code==='11')cur.x2=parseFloat(val);
      else if(code==='21')cur.y2=parseFloat(val);
      else if(code==='40')cur.r=parseFloat(val);
      else if(code==='50')cur.a1=parseFloat(val);
      else if(code==='51')cur.a2=parseFloat(val);
      else if(code==='1')cur.text=val;
    }
  }
  if(cur)ents.push(cur);
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
  const upd=(x,y)=>{if(!Number.isFinite(x)||!Number.isFinite(y))return;if(x<minX)minX=x;if(x>maxX)maxX=x;if(y<minY)minY=y;if(y>maxY)maxY=y};
  const svgEls=[];
  ents.forEach(e=>{
    if(e.type==='LINE'&&Number.isFinite(e.x1)&&Number.isFinite(e.x2)){
      upd(e.x1,-e.y1);upd(e.x2,-e.y2);
      svgEls.push(`<line x1="${e.x1}" y1="${-e.y1}" x2="${e.x2}" y2="${-e.y2}"/>`);
    }else if(e.type==='CIRCLE'&&Number.isFinite(e.x1)&&Number.isFinite(e.r)){
      upd(e.x1-e.r,-e.y1-e.r);upd(e.x1+e.r,-e.y1+e.r);
      svgEls.push(`<circle cx="${e.x1}" cy="${-e.y1}" r="${e.r}"/>`);
    }else if(e.type==='LWPOLYLINE'&&e.pts.length>1){
      const d=e.pts.map(([x,y],i)=>{upd(x,-y);return `${i?'L':'M'}${x},${-y}`}).join(' ');
      svgEls.push(`<path d="${d}"/>`);
    }else if(e.type==='ARC'&&Number.isFinite(e.x1)&&Number.isFinite(e.r)){
      const r=e.r,a1=(e.a1||0)*Math.PI/180,a2=(e.a2||360)*Math.PI/180;
      const x1=e.x1+r*Math.cos(a1),y1=-(e.y1+r*Math.sin(a1));
      const x2=e.x1+r*Math.cos(a2),y2=-(e.y1+r*Math.sin(a2));
      const lg=((a2-a1+2*Math.PI)%(2*Math.PI))>Math.PI?1:0;
      upd(x1,y1);upd(x2,y2);
      svgEls.push(`<path d="M${x1},${y1} A${r},${r} 0 ${lg} 0 ${x2},${y2}"/>`);
    }
  });
  if(!svgEls.length){renderCode(txt,'dxf');return}
  const w=Math.max(1,maxX-minX),h=Math.max(1,maxY-minY),pad=Math.max(w,h)*0.06,sw=Math.max(w,h)/500;
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX-pad} ${minY-pad} ${w+pad*2} ${h+pad*2}" fill="none" stroke="currentColor" stroke-width="${sw}"><g>${svgEls.join('')}</g></svg>`;
  setAction('保存',[
    {name:'导出矢量 SVG',sub:'.svg',fn:()=>dlText(svg,stemOf(name)+'.svg','image/svg+xml')},
    {name:'存为 PDF / 打印',fn:()=>printHtml(name,svg)}
  ]);
  const show=idx=>{
    if(idx===0)$('view').innerHTML=`<div class="vbar"><div class="vbar-g"><span>CAD 图纸 (.dxf) · ${svgEls.length} 个几何图元</span></div></div><div class="dxf-box">${svg}</div>`;
    else renderCode(txt,'dxf');
  };
  setCenterToggle(['CAD 蓝图','源码'],0,show);show(0);
}


Object.assign(VP, {
  renderPhotoBoard, readExif, drawFitted, paintRange, encodeWav, renderAudioSegment, renderImage,
  parseClassicPdf, assemblePdfFromPages, parsePageRanges, renderMediaBoard, renderPdfBoard, extractPdfImages,
  extractPdfText, detectPdfEncrypted, renderPdf, getVideoFormats, getAudioFormats, encodeAiff,
  encodeAudioViaRecorder, encodeGif, renderMedia, parseFontBinaryMeta, renderFont, parseGlb,
  parse3D, render3D, renderPsd, parseMidi, renderMidi, renderDxf, SFNT_TAG_DESC, UNICODE_BLOCKS
});
})();
