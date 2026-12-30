/* ==========================================================================
   Preview · js/core.js
   Core Runtime, State S, Browser Compat, Tabs, Dialogs, Theme & Shell Chrome
   ========================================================================== */
(() => {
'use strict';
const VP = window.VP = window.VP || {};
const ensureViewLocalizer = (...a) => VP.ensureViewLocalizer?.(...a);
const openFile = (...a) => VP.openFile?.(...a);
const renderMediaBoard = (...a) => VP.renderMediaBoard?.(...a);
const renderPdfBoard = (...a) => VP.renderPdfBoard?.(...a);
const renderPhotoBoard = (...a) => VP.renderPhotoBoard?.(...a);
const switchUniversalViewMode = (...a) => VP.switchUniversalViewMode?.(...a);
const trUi = (...a) => VP.trUi?.(...a);

const $=id=>document.getElementById(id),
  esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),
  fmtSize=b=>b<1024?b+' B':b<1048576?(b/1024).toFixed(1)+' KB':(b/1048576).toFixed(2)+' MB',
  extOf=n=>(n.includes('.')?n.split('.').pop():'').toLowerCase(),
  stemOf=n=>n.replace(/\.[^.]+$/,''),
  isImgName=n=>/\.(png|jpe?g|jfif|pjpeg|pjp|webp|gif|bmp|avif|ico|cur|heic|heif|psd|svg|svgz|tiff?|jxl)$/i.test(n);

const S={file:null,path:'',buf:null,urls:[],obs:[],tasks:[],dirFiles:[],sideMode:'',stack:[],speakText:'',speaking:false,tabs:[],activeTab:-1,openSeq:0,dirty:false,viewMode:'render'};
const isAudFile=f=>f.type.startsWith('audio/')||/\.(mp3|wav|ogg|m4a|flac|aac|opus|aif|aiff|caf|weba|amr|wma)$/i.test(f.name);
const isVidFile=f=>f.type.startsWith('video/')||/\.(mp4|webm|mov|m4v|ogv|mkv|3gp|3g2|ts|m2ts|avi)$/i.test(f.name);
const isRawName=n=>/\.(dng|cr2|cr3|nef|arw|orf|rw2|raf|pef|srw)$/i.test(n);
function tabDotCls(name){
  const e=extOf(name);
  if(/^(mvenc|pqenc|pqpub|pqkey|pqsig|pqsignpub|pqsignkey|enc)$/.test(e))return'pqc';
  if(/^(zip|tar|gz|tgz|bz2|xz|7z|rar|zst|deb|rpm|dmg|iso|cab|apk|ipa|jar|war|vsix|nupkg|whl|cbz)$/.test(e))return'arch';
  if(/^(mp4|webm|mov|mkv|avi|mp3|wav|flac|ogg|m4a|png|jpe?g|webp|gif|svg|avif|heic|psd|tiff?)$/.test(e))return'media';
  if(/^(csv|tsv|xlsx?|parquet|sqlite3?|db|json|jsonl|xml|plist|yaml|yml|toml|safetensors|npy|npz)$/.test(e))return'data';
  if(/^(js|ts|tsx|jsx|py|rs|go|java|kt|swift|c|cpp|h|hpp|cs|rb|php|sh|sql|html|css|scss|vue|svelte)$/.test(e))return'code';
  if(/^(md|markdown|txt|pdf|docx?|pptx?|epub|rtf|odt|tex|fb2)$/.test(e))return'doc';
  return'';
}
function setDocDirty(isDirty,draftText=null){
  S.dirty=!!isDirty;
  const cur=S.tabs[S.activeTab];
  if(cur){
    cur.dirty=S.dirty;
    if(draftText!==null)cur.draftText=draftText;
    else if(!S.dirty)cur.draftText=null;
  }
  const fnEl=$('fname');
  if(fnEl&&S.file){
    const base=fnEl.textContent.replace(/^●\s+/,'');
    fnEl.textContent=(S.dirty?'● ':'')+base;
  }
  renderTabBar();
}
function commitDocSave(newText,filename,mime='text/plain;charset=utf-8'){
  const nf=new File([newText],filename,{type:mime});
  const nb=new TextEncoder().encode(newText).buffer;
  S.file=nf;S.buf=nb;
  const cur=S.tabs[S.activeTab];
  if(cur){cur.file=nf;cur.dirty=false;cur.draftText=null}
  setDocDirty(false,null);
  dlBlob(new Blob([newText],{type:mime}),filename);
}
window.addEventListener('beforeunload',e=>{
  if(S.dirty||S.tabs.some(t=>t.dirty)){e.preventDefault();e.returnValue=''}
});
function syncBackBtn(){
  const b=$('backBtn');if(!b)return;
  if(!S.stack.length){b.classList.add('hidden');return}
  b.classList.remove('hidden');
  const en=document.documentElement.lang==='en';
  const top=S.stack[S.stack.length-1];
  const pName=top?.board?(en?'Gallery':'图集'):(top?.file?.name||(en?'Back':'上级'));
  const short=pName.length>18?pName.slice(0,16)+'…':pName;
  b.textContent=`← ${en?'Back':'返回'} ${short}`;
  b.title=`${en?'Back to':'返回'} ${pName}`;
}
function trimTabBufCache(){
  let total=0,kept=0;
  const ranked=S.tabs.filter(t=>t&&t.cachedBuf).sort((a,b)=>(b._lastUse||0)-(a._lastUse||0));
  for(const t of ranked){
    const sz=t.cachedBuf.byteLength||0;
    if(kept>=4||total+sz>32*1024*1024){t.cachedBuf=null}
    else{total+=sz;kept++}
  }
}
function switchToTab(idx){
  if(idx<0||idx>=S.tabs.length||idx===S.activeTab)return;
  const cur=S.tabs[S.activeTab];
  if(cur){
    cur.scroll=window.scrollY;cur.stack=S.stack.slice();cur._lastUse=Date.now();
    if(!cur.dirty&&S.buf&&S.buf.byteLength<=16*1024*1024)cur.cachedBuf=S.buf;
    trimTabBufCache();
  }
  S.activeTab=idx;
  renderTabBar();
  const t=S.tabs[idx];
  t._lastUse=Date.now();
  S.stack=(t.stack||[]).slice();
  const targetFile=(t.draftText!==null&&t.draftText!==undefined)
    ?new File([t.draftText],t.file.name,{type:t.file.type||'text/plain;charset=utf-8'})
    :t.file;
  const targetBuf=(t.draftText!==null&&t.draftText!==undefined)
    ?new TextEncoder().encode(t.draftText).buffer
    :(t.cachedBuf||null);
  openFile(targetFile,targetBuf,t.path,true,true).then(()=>{
    if(t.dirty)setDocDirty(true,t.draftText);
    window.scrollTo(0,t.scroll||0);
  });
}
function renderTabBar(){
  const bar=$('tabBar');if(!bar)return;
  if(S.tabs.length<2){bar.classList.add('hidden');bar.innerHTML='';updateStatusBar?.();return}
  bar.classList.remove('hidden');
  bar.innerHTML=S.tabs.map((t,i)=>`<div class="tab${i===S.activeTab?' on':''}${t.dirty?' dirty':''}" data-ti="${i}" title="${esc(t.path||t.file.name)}${t.dirty?' (有未保存修改)':''} (Alt+${i+1})"><span class="tab-dot ${tabDotCls(t.file.name)}"></span><span class="tab-n">${esc(t.file.name)}</span><button class="tab-x" data-tx="${i}" aria-label="关闭标签">×</button></div>`).join('')+'<button class="btn sm sub" id="tabAdd" style="height:24px;padding:0 8px" title="打开新标签">+</button>';
  const closeTabAt=async idx=>{
    const tgt=S.tabs[idx];
    if(tgt?.dirty){
      const ok=await askModalConfirm(`「${tgt.file.name}」有未保存的编辑内容，确定放弃修改并关闭标签吗？`,'放弃修改并关闭','放弃修改');
      if(!ok)return;
    }
    if(S.tabs[idx])S.tabs[idx].cachedBuf=null;S.tabs.splice(idx,1);
    if(!S.tabs.length){S.dirty=false;S.activeTab=-1;resetToHome();return}
    if(idx<S.activeTab){S.activeTab--;renderTabBar()}
    else if(idx===S.activeTab){
      S.activeTab=-1;
      const nextIdx=Math.min(idx,S.tabs.length-1);
      switchToTab(nextIdx);
    }else renderTabBar();
  };
  bar.querySelectorAll('[data-ti]').forEach(el=>{
    el.onclick=e=>{
      if(e.target.dataset.tx!==undefined)return;
      switchToTab(+el.dataset.ti);
    };
    el.onauxclick=e=>{if(e.button===1){e.preventDefault();closeTabAt(+el.dataset.ti)}};
  });
  bar.querySelectorAll('[data-tx]').forEach(btn=>btn.onclick=e=>{e.stopPropagation();closeTabAt(+btn.dataset.tx)});
  if($('tabAdd'))$('tabAdd').onclick=()=>$('fileIn').click();
  if(!bar._wheelBound){bar._wheelBound=true;bar.addEventListener('wheel',e=>{const{dx,dy}=normWheelPx(e);if(Math.abs(dy)>Math.abs(dx)){bar.scrollLeft+=dy;e.preventDefault()}},{passive:false})}
  updateStatusBar?.();
}
function registerTab(file,relPath){
  if(!file)return;
  if(S.tabs[S.activeTab]){S.tabs[S.activeTab].scroll=window.scrollY;S.tabs[S.activeTab].stack=S.stack.slice()}
  const exist=S.tabs.findIndex(t=>t.file===file||(t.file.name===file.name&&t.file.size===file.size&&t.file.lastModified===file.lastModified&&!t.dirty));
  if(exist>=0){S.activeTab=exist;S.stack=[];S.tabs[exist].stack=[]}
  else{S.tabs.push({file,path:relPath||file.name,scroll:0,stack:[],dirty:false,draftText:null});if(S.tabs.length>15){const firstClean=S.tabs.findIndex(t=>!t.dirty);S.tabs.splice(firstClean>=0?firstClean:0,1)}S.activeTab=S.tabs.length-1}
  renderTabBar();
}
function extractRawPreviewJpeg(u8){
  let best=null;
  for(let i=0;i<u8.length-10;i++){
    if(u8[i]===0xFF&&u8[i+1]===0xD8&&u8[i+2]===0xFF&&(u8[i+3]>=0xC0&&u8[i+3]<=0xFE)){
      let j=i+2,end=-1;
      while(j<u8.length-1){if(u8[j]===0xFF&&u8[j+1]===0xD9){end=j+2;break}j++}
      if(end>i+8192&&(!best||end-i>best.length)){best=u8.subarray(i,end);i=end}
    }
  }
  return best;
}
if(!('webkitdirectory' in $('dirIn')))$('eDir').classList.add('hidden');
let toastT;
function toast(m){const t=$('toast');t.textContent=trUi(m)||m;t.classList.add('show');clearTimeout(toastT);toastT=setTimeout(()=>t.classList.remove('show'),2400)}
const _appYieldQ=[];
let _appYieldPort=null;
if(typeof MessageChannel!=='undefined'){
  const mc=new MessageChannel();
  mc.port1.onmessage=()=>{const fn=_appYieldQ.shift();if(fn)fn()};
  _appYieldPort=mc.port2;
}
function fastYield(){
  if(typeof scheduler!=='undefined'&&typeof scheduler.yield==='function')return scheduler.yield();
  if(_appYieldPort)return new Promise(r=>{_appYieldQ.push(r);_appYieldPort.postMessage(0)});
  return new Promise(r=>setTimeout(r,0));
}
const tickUI=()=>document.visibilityState==='visible'
  ?new Promise(r=>requestAnimationFrame(()=>fastYield().then(r)))
  :fastYield();
const Prog={
  canceled:false,
  show(msg,pct=-1,onCancel=null){
    this.canceled=false;$('progMsg').textContent=trUi(msg)||msg;
    $('progPct').textContent=pct>=0?Math.round(pct)+'%':'';
    $('progFill').classList.toggle('ind',pct<0);
    if(pct>=0)$('progFill').style.width=Math.max(0,Math.min(100,pct))+'%';
    const c=$('progCancel');c.classList.toggle('hidden',!onCancel);
    c.onclick=onCancel?()=>{this.canceled=true;onCancel();this.update('正在取消...',pct)}:null;
    $('prog').classList.add('show');
  },
  update(msg,pct=-1){
    if(msg!=null)$('progMsg').textContent=trUi(msg)||msg;
    if(pct>=0){$('progFill').classList.remove('ind');$('progFill').style.width=Math.max(0,Math.min(100,pct))+'%';$('progPct').textContent=Math.round(pct)+'%'}
    else{$('progFill').classList.add('ind');$('progPct').textContent=''}
  },
  hide(){$('prog').classList.remove('show');$('progCancel').onclick=null}
};
function copyTxt(t,msg){
  const isEn=document.documentElement.lang==='en';
  const okMsg=msg||(isEn?'Copied':'已复制'),errMsg=isEn?'Copy failed':'复制失败';
  const fb=()=>{try{const ta=document.createElement('textarea');ta.value=String(t);ta.setAttribute('readonly','');ta.style.cssText='position:fixed;left:-9999px;top:0;opacity:0';document.body.appendChild(ta);ta.select();ta.setSelectionRange(0,ta.value.length);const ok=document.execCommand('copy');document.body.removeChild(ta);toast(ok?okMsg:errMsg)}catch{toast(errMsg)}};
  if(navigator.clipboard?.writeText){navigator.clipboard.writeText(t).then(()=>toast(okMsg)).catch(fb)}else{fb()}
}
function mkUrl(blob){const u=URL.createObjectURL(blob);S.urls.push(u);return u}
function clearUrls(){stopSpeak();window.ProEngines?.cancelAllWorkerJobs?.();S.tasks.forEach(fn=>{try{fn()}catch{}});S.tasks=[];S.urls.forEach(u=>URL.revokeObjectURL(u));S.urls=[];S.obs.forEach(o=>o.disconnect());S.obs=[];clearFindMarks?.()}
function observeResize(el,fn){if(!el||typeof ResizeObserver==='undefined')return;const ro=new ResizeObserver(()=>fn());ro.observe(el);S.obs.push(ro)}
function toOwnBuf(u8){return(u8.byteOffset===0&&u8.byteLength===u8.buffer.byteLength)?u8.buffer:u8.slice().buffer}
function safeHref(u){const s=String(u||'').trim();if(/^(https?:|mailto:|#)/i.test(s))return s;return/^[a-z][a-z0-9+.-]*:/i.test(s)?'#':s}
function isImeEvent(e){return !!(e&&(e.isComposing||e.keyCode===229))}
function injectMailCsp(html,allowRemote=false){
  const csp=allowRemote
    ?"default-src 'none'; img-src https: http: data: blob: cid:; style-src 'unsafe-inline' data:; font-src data:;"
    :"default-src 'none'; img-src data: blob: cid:; style-src 'unsafe-inline' data:; font-src data:;";
  const meta=`<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}">`;
  const s=String(html||'');
  return /<head\b[^>]*>/i.test(s)?s.replace(/<head\b[^>]*>/i,m=>m+meta):meta+s;
}
const BROWSER_ENG=(()=>{
  const ua=navigator.userAgent||'';
  const isIOS=/iPhone|iPad|iPod/i.test(ua)||(/Mac/i.test(navigator.platform||'')&&navigator.maxTouchPoints>1);
  const isGecko=/Firefox\//i.test(ua)&&!/Seamonkey/i.test(ua);
  const isWebKit=/AppleWebKit/i.test(ua)&&!/Chrome|Chromium|CriOS|Edg|OPR/i.test(ua);
  const isInApp=/MicroMessenger|QQ\/|DingTalk|Feishu|Lark|Weibo/i.test(ua);
  const maxArea=isIOS?16500000:isWebKit?66000000:isGecko?110000000:134000000;
  const maxSide=isIOS?8192:isWebKit?16384:32760;
  return{isIOS,isGecko,isWebKit,isInApp,maxArea,maxSide};
})();
function clampCanvasDims(w,h){
  let cw=Math.max(1,Math.round(w)),ch=Math.max(1,Math.round(h));
  if(cw>BROWSER_ENG.maxSide||ch>BROWSER_ENG.maxSide){
    const r=Math.min(BROWSER_ENG.maxSide/cw,BROWSER_ENG.maxSide/ch);
    cw=Math.max(1,Math.floor(cw*r));ch=Math.max(1,Math.floor(ch*r));
  }
  const area=cw*ch;
  if(area>BROWSER_ENG.maxArea){
    const r=Math.sqrt(BROWSER_ENG.maxArea/area)*0.995;
    cw=Math.max(1,Math.floor(cw*r));ch=Math.max(1,Math.floor(ch*r));
  }
  return[cw,ch];
}
function normWheelPx(e){
  // Firefox reports DOM_DELTA_LINE (1) or DOM_DELTA_PAGE (2); Blink/WebKit report DOM_DELTA_PIXEL (0)
  const mult=e.deltaMode===1?28:e.deltaMode===2?320:1;
  return{dx:(e.deltaX||0)*mult,dy:(e.deltaY||0)*mult};
}
function ensureTypedBlob(fileOrBlob,expectedMime){
  if(!fileOrBlob||!expectedMime||fileOrBlob.type===expectedMime)return fileOrBlob;
  // Zero-copy Blob slice view stamps exact Content-Type so Firefox & Safari iframes/media players never reject untyped magic-sniffed files
  return fileOrBlob.slice(0,fileOrBlob.size,expectedMime);
}
const MEDIA_MIME_MAP={mp4:'video/mp4',m4v:'video/mp4',mov:'video/quicktime',webm:'video/webm',ogv:'video/ogg',mkv:'video/x-matroska',avi:'video/x-msvideo',ts:'video/mp2t',mp3:'audio/mpeg',m4a:'audio/mp4',aac:'audio/aac',wav:'audio/wav',flac:'audio/flac',ogg:'audio/ogg',oga:'audio/ogg',opus:'audio/ogg;codecs=opus',aif:'audio/aiff',aiff:'audio/aiff'};
function inferMediaBlob(file,kind){
  if(!file)return file;
  if(file.type&&file.type!=='application/octet-stream')return file;
  const ext=extOf(file.name||'');
  const mime=MEDIA_MIME_MAP[ext]||(kind==='video'?'video/mp4':'audio/mpeg');
  return ensureTypedBlob(file,mime);
}
let _hasCvFilter=null;
function supportsCanvas2dFilter(){
  if(_hasCvFilter!==null)return _hasCvFilter;
  try{
    const c=document.createElement('canvas');c.width=c.height=1;
    const x=c.getContext('2d');
    if(!x||typeof x.filter!=='string'){_hasCvFilter=false;return false}
    x.fillStyle='#ffffff';x.filter='invert(100%)';x.fillRect(0,0,1,1);
    const px=x.getImageData(0,0,1,1).data;
    _hasCvFilter=px[0]<50; // True only if engine actually executed ctx.filter (false on Safari/WebKit where filter is inert!)
  }catch{_hasCvFilter=false}
  return _hasCvFilter;
}
function applyPixelFiltersFallback(ctx,w,h,adj){
  // WebKit / Safari SIMD-friendly TypedArray pixel-shader fallback when ctx.filter is unsupported
  if(!ctx||w<=0||h<=0)return;
  const imgData=ctx.getImageData(0,0,w,h),d=imgData.data;
  const br=(adj.br??100)/100,co=(adj.co??100)/100,sa=adj.gr?0:((adj.sa??100)/100),inv=!!adj.inv;
  const rad=((adj.hu||0)*Math.PI)/180,cosH=Math.cos(rad),sinH=Math.sin(rad);
  // Precompute combined saturation + hue-rotation 3x3 matrix (W3C Filter Effects spec weights)
  const lumR=0.213,lumG=0.715,lumB=0.072;
  const h00=lumR+cosH*(1-lumR)+sinH*(-lumR),h01=lumG+cosH*(-lumG)+sinH*(-lumG),h02=lumB+cosH*(-lumB)+sinH*(1-lumB);
  const h10=lumR+cosH*(-lumR)+sinH*(0.143),h11=lumG+cosH*(1-lumG)+sinH*(0.140),h12=lumB+cosH*(-lumB)+sinH*(-0.283);
  const h20=lumR+cosH*(-lumR)+sinH*(-(1-lumR)),h21=lumG+cosH*(-lumG)+sinH*(lumG),h22=lumB+cosH*(1-lumB)+sinH*(lumB);
  const s00=lumR*(1-sa)+sa,s01=lumG*(1-sa),s02=lumB*(1-sa);
  const s10=lumR*(1-sa),s11=lumG*(1-sa)+sa,s12=lumB*(1-sa);
  const s20=lumR*(1-sa),s21=lumG*(1-sa),s22=lumB*(1-sa)+sa;
  const m00=h00*s00+h01*s10+h02*s20,m01=h00*s01+h01*s11+h02*s21,m02=h00*s02+h01*s12+h02*s22;
  const m10=h10*s00+h11*s10+h12*s20,m11=h10*s01+h11*s11+h12*s21,m12=h10*s02+h11*s12+h12*s22;
  const m20=h20*s00+h21*s10+h22*s20,m21=h20*s01+h21*s11+h22*s21,m22=h20*s02+h21*s12+h22*s22;
  const cOff=128*(1-co);
  for(let i=0;i<d.length;i+=4){
    let r=d[i]*br,g=d[i+1]*br,b=d[i+2]*br;
    r=r*co+cOff;g=g*co+cOff;b=b*co+cOff;
    const nr=m00*r+m01*g+m02*b,ng=m10*r+m11*g+m12*b,nb=m20*r+m21*g+m22*b;
    r=nr<0?0:nr>255?255:nr;g=ng<0?0:ng>255?255:ng;b=nb<0?0:nb>255?255:nb;
    if(inv){r=255-r;g=255-g;b=255-b}
    d[i]=r;d[i+1]=g;d[i+2]=b;
  }
  ctx.putImageData(imgData,0,0);
}
function dlBlob(blob,name){
  // In-App WebViews (WeChat / QQ / DingTalk / Feishu) block <a download>; invoke OS Share Sheet when supported
  if(BROWSER_ENG.isInApp&&navigator.canShare){
    try{
      const f=new File([blob],name,{type:blob.type||'application/octet-stream'});
      if(navigator.canShare({files:[f]})){navigator.share({files:[f],title:name}).catch(()=>{});return}
    }catch{}
  }
  const u=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=u;a.download=name;a.rel='noopener';a.style.display='none';
  document.body.appendChild(a);
  a.click();
  requestAnimationFrame(()=>a.remove());
  // Keep Blob URL alive for 60s so iOS/macOS Safari user confirmation sheets never fail with WebKitBlobResource error 1
  setTimeout(()=>URL.revokeObjectURL(u),60000);
  const isEn=document.documentElement.lang==='en';
  toast((isEn?'Saved ':'已保存 ')+name);
}
function dlText(txt,name,mime='text/plain;charset=utf-8'){dlBlob(new Blob([txt],{type:mime}),name)}
function wrapExportHtml(title,bodyHtml){
  return`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${esc(title)}</title><style>body{max-width:760px;margin:40px auto;padding:0 20px;font:16px/1.75 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei UI",sans-serif;color:#18191c}pre{background:#f4f5f7;padding:14px;border-radius:8px;overflow:auto}table{width:100%;border-collapse:collapse}th,td{border-bottom:1px solid #e5e7eb;padding:7px 10px;text-align:left}blockquote{margin:1em 0;padding:.2em 1em;border-left:3px solid #d1d5db;color:#555}img{max-width:100%}.card{padding:16px;border:1px solid #e5e7eb;border-radius:12px;margin-bottom:12px}.cp{display:none}</style></head><body>${bodyHtml}</body></html>`;
}
function exportCanvasPng(id,filename){
  const cv=$(id);if(!cv){toast('请先切换到图形视图');return}
  cv.toBlob(b=>{if(b)dlBlob(b,filename);else toast('导出图片失败')},'image/png');
}
let _cachedAppCss=null;
async function getAppCssText(){
  if(_cachedAppCss!==null)return _cachedAppCss;
  let css=[...document.querySelectorAll('style')].map(st=>st.textContent).join('\n');
  try{const r=await fetch('./styles.css');if(r.ok)css+='\n'+(await r.text())}catch{}
  _cachedAppCss=css.replace(/]]>/g,'');
  return _cachedAppCss;
}
function printHtml(title,bodyHtml){
  const old=$('_printFrame');if(old)old.remove();
  const fr=document.createElement('iframe');
  fr.id='_printFrame';
  fr.style.cssText='position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  document.body.appendChild(fr);
  const doc=fr.contentDocument||fr.contentWindow?.document;
  if(!doc){print();return}
  doc.open();
  doc.write(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${esc(title||'文档打印')}</title><style>
    @page{margin:16mm 14mm}
    body{margin:0;font:14.5px/1.72 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei UI",sans-serif;color:#111827;background:#fff}
    h1,h2,h3,h4{color:#0f172a;page-break-after:avoid;margin:1.1em 0 .45em}
    p{margin:.55em 0}
    pre,code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12.5px}
    pre{background:#f4f5f7;padding:12px 14px;border-radius:8px;white-space:pre-wrap;word-break:break-word;border:1px solid #e5e7eb}
    table{width:100%;border-collapse:collapse;margin:12px 0;font-size:12.5px}
    th,td{border:1px solid #d1d5db;padding:6px 9px;text-align:left;vertical-align:top;word-break:break-word}
    th{background:#f8fafc;font-weight:600}
    blockquote{margin:.9em 0;padding:.2em 1em;border-left:3px solid #94a3b8;color:#475569}
    img,svg{max-width:100%;height:auto;page-break-inside:avoid}
    .cp,.vbar,.panel,button{display:none!important}
  </style></head><body>${bodyHtml||''}</body></html>`);
  doc.close();
  const trigger=async()=>{
    try{
      const imgs=[...doc.images];
      if(imgs.length)await Promise.all(imgs.map(im=>im.complete?Promise.resolve():new Promise(r=>{im.onload=im.onerror=r;setTimeout(r,1500)})));
      fr.contentWindow.focus();
      fr.contentWindow.print();
    }catch{print()}
    setTimeout(()=>{fr.remove()},30000);
  };
  setTimeout(trigger,80);
}
async function exportViewAsPng(targetOrFilename,maybeFilename){
  const isElem=targetOrFilename&&typeof targetOrFilename==='object'&&targetOrFilename.nodeType===1;
  const root=isElem?targetOrFilename:$('view');
  const filename=String(isElem?(maybeFilename||'export.png'):(targetOrFilename||'export.png'));
  if(!root)return;
  toast('正在生成图片...');
  const bg=getComputedStyle(document.body).backgroundColor||'#ffffff';
  const fg=getComputedStyle(document.body).color||'#16181d';
  const w=Math.min(1400,Math.max(480,Math.ceil(root.scrollWidth||root.clientWidth||760)));
  const h=Math.min(12000,Math.max(160,Math.ceil(root.scrollHeight||root.clientHeight||600)));
  const scale=h>6000?1:Math.min(2,window.devicePixelRatio||2);
  try{
    const clone=root.cloneNode(true);
    clone.querySelectorAll('.cp,.vbar,.panel,.ppt-nav,button[data-cp]').forEach(el=>el.remove());
    for(const im of [...clone.querySelectorAll('img')]){
      if(!im.src||im.src.startsWith('data:'))continue;
      try{
        const bl=await(await fetch(im.src)).blob();
        const du=await new Promise((res,rej)=>{const fr=new FileReader();fr.onload=()=>res(fr.result);fr.onerror=rej;fr.readAsDataURL(bl)});
        im.setAttribute('src',du);
      }catch{}
    }
    const styles=await getAppCssText();
    const pad=isElem?16:32,tw=w+pad*2,th=h+pad*2,fs=getComputedStyle(document.documentElement).getPropertyValue('--fs')||'16px';
    const xhtml=new XMLSerializer().serializeToString(clone);
    const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${tw}" height="${th}"><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml" data-theme="${esc(document.documentElement.dataset.theme||'')}" style="background:${bg};color:${fg};padding:${pad}px;width:${tw}px;min-height:${th}px;box-sizing:border-box;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei UI',sans-serif;font-size:${fs};line-height:1.72"><style><![CDATA[${styles}]]></style>${xhtml}</div></foreignObject></svg>`;
    const img=new Image();img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);await img.decode();
    const [cwSafe,chSafe]=clampCanvasDims(tw*scale,th*scale),effSc=cwSafe/Math.max(1,tw);
    const cv=document.createElement('canvas');cv.width=cwSafe;cv.height=chSafe;
    const ctx=cv.getContext('2d');ctx.fillStyle=bg;ctx.fillRect(0,0,cv.width,cv.height);ctx.scale(effSc,effSc);ctx.drawImage(img,0,0,tw,th);
    const blob=await canvasBlob(cv,'image/png');freeCv(cv);
    if(blob&&blob.size>0){dlBlob(blob,filename);return}
  }catch{}
  const pad=36,cw=840,maxW=cw-pad*2,font='16px -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif';
  const tmp=document.createElement('canvas').getContext('2d');tmp.font=font;
  const lines=[],raw=(root.innerText||'').replace(/\r\n?/g,'\n').split('\n');
  for(const para of raw){
    if(!para.trim()){lines.push('');continue}
    let cur='';
    for(const ch of para){if(tmp.measureText(cur+ch).width>maxW&&cur){lines.push(cur);cur=ch}else cur+=ch}
    if(cur)lines.push(cur);
  }
  const lh=26,ch=Math.min(14000,Math.max(240,pad*2+lines.length*lh));
  const [fwSafe,fhSafe]=clampCanvasDims(cw*2,ch*2);
  const cv=document.createElement('canvas');cv.width=fwSafe;cv.height=fhSafe;
  const ctx=cv.getContext('2d');ctx.scale(fwSafe/cw,fhSafe/ch);ctx.fillStyle=bg;ctx.fillRect(0,0,cw,ch);
  ctx.fillStyle=fg;ctx.font=font;ctx.textBaseline='top';
  lines.forEach((l,i)=>{const y=pad+i*lh;if(y+lh<=ch-pad/2)ctx.fillText(l,pad,y)});
  const blob=await canvasBlob(cv,'image/png');freeCv(cv);
  if(blob)dlBlob(blob,filename);else toast('导出图片失败');
}
/* Automatic Multi-Encoding Decoder (Zero UI Dropdown) */
function decodeText(u8,forceEnc=''){
  if(forceEnc){
    S.enc=forceEnc;
    try{return new TextDecoder(forceEnc).decode(u8).replace(/^\uFEFF/,'')}catch{}
  }
  if(u8.length>=2&&u8[0]===0xFF&&u8[1]===0xFE){S.enc='utf-16le';return new TextDecoder('utf-16le').decode(u8).replace(/^\uFEFF/,'')}
  if(u8.length>=2&&u8[0]===0xFE&&u8[1]===0xFF){S.enc='utf-16be';return new TextDecoder('utf-16be').decode(u8).replace(/^\uFEFF/,'')}
  try{const t=new TextDecoder('utf-8',{fatal:true}).decode(u8).replace(/^\uFEFF/,'');S.enc='utf-8';return t}catch{}
  const sample=Math.min(u8.length,512);let zEven=0,zOdd=0;
  for(let i=0;i<sample;i++){if(u8[i]===0)(i%2?zOdd++:zEven++)}
  if(sample>8&&zOdd>sample*.25&&zEven<sample*.05){S.enc='utf-16le';return new TextDecoder('utf-16le').decode(u8)}
  if(sample>8&&zEven>sample*.25&&zOdd<sample*.05){S.enc='utf-16be';return new TextDecoder('utf-16be').decode(u8)}
  for(const enc of ['gb18030','shift_jis','big5','euc-kr','windows-1252']){
    try{const t=new TextDecoder(enc).decode(u8);S.enc=enc;return t}catch{}
  }
  S.enc='utf-8';
  return new TextDecoder().decode(u8);
}

/* Natural Read-Aloud (Offline SpeechSynthesis) */
function stopSpeak(){
  try{if('speechSynthesis' in window)speechSynthesis.cancel()}catch{}
  S.speaking=false;$('speakBtn').classList.remove('on');$('speakBtn').textContent=document.documentElement.lang==='en'?'Read':'朗读';
}
function enableSpeak(text){
  const clean=String(text||'').replace(/\s+/g,' ').trim();
  S.speakText=clean;
  const canSpeak='speechSynthesis' in window&&typeof SpeechSynthesisUtterance!=='undefined';
  $('speakBtn').classList.toggle('hidden',!canSpeak||clean.length<20);
}
$('speakBtn').onclick=()=>{
  if(!('speechSynthesis' in window)||typeof SpeechSynthesisUtterance==='undefined'||!S.speakText)return;
  if(S.speaking){stopSpeak();return}
  try{
    speechSynthesis.cancel();
    const u=new SpeechSynthesisUtterance(S.speakText.slice(0,15000));
    u.lang=/[\u4e00-\u9fa5]/.test(S.speakText)?'zh-CN':'en-US';
    u.onend=u.onerror=()=>stopSpeak();
    S.speaking=true;$('speakBtn').classList.add('on');$('speakBtn').textContent=document.documentElement.lang==='en'?'Stop':'停止';
    speechSynthesis.speak(u);
  }catch{stopSpeak();toast(document.documentElement.lang==='en'?'Speech synthesis unavailable':'当前浏览器不支持语音朗读')}
};

/* Top Bar Unified Controls: Center 2-State Capsule + Right Contextual Action */
function isElemFullscreen(el){
  const fsEl=document.fullscreenElement||document.webkitFullscreenElement;
  return fsEl===el||el?.classList.contains('pseudo-fs');
}
function exitAnyFullscreen(){
  const pfs=document.querySelector('.pseudo-fs');
  if(pfs){pfs.classList.remove('pseudo-fs');document.querySelector('.pseudo-fs-exit')?.remove();window.dispatchEvent(new Event('resize'));return true}
  if(document.fullscreenElement)document.exitFullscreen?.().catch(()=>{});
  else if(document.webkitFullscreenElement)document.webkitExitFullscreen?.();
  return false;
}
function toggleFullscreenCompat(el,onStateChange){
  if(!el)return;
  if(isElemFullscreen(el)){exitAnyFullscreen();onStateChange?.(false);return}
  const enterPseudo=()=>{
    el.classList.add('pseudo-fs');
    document.querySelector('.pseudo-fs-exit')?.remove();
    const xb=document.createElement('button');
    xb.className='btn sm pri pseudo-fs-exit';
    xb.textContent='退出全屏';
    xb.onclick=e=>{e.stopPropagation();exitAnyFullscreen();onStateChange?.(false)};
    document.body.appendChild(xb);
    onStateChange?.(true);
  };
  const req=el.requestFullscreen||el.webkitRequestFullscreen;
  if(req){
    try{
      const p=req.call(el);
      if(p&&typeof p.catch==='function')p.then(()=>onStateChange?.(true)).catch(enterPseudo);
      else onStateChange?.(true);
    }catch{enterPseudo()}
  }else enterPseudo();
}

function setCenterToggle(items,activeIdx,onChange){
  ensureViewLocalizer();
  const el=$('barCenter'),bar=document.querySelector('header.bar');
  if(!items||items.length<2){el.innerHTML='';bar?.classList.remove('has-center');return}
  bar?.classList.add('has-center');
  el.innerHTML=`<div class="seg">${items.map((lb,i)=>`<button class="${i===activeIdx?'on':''}" data-mi="${i}" data-zh-orig="${esc(lb)}">${esc(trUi(lb))}</button>`).join('')}</div>`;
  el.querySelectorAll('button').forEach(b=>b.onclick=()=>{
    const idx=+b.dataset.mi;
    el.querySelectorAll('button').forEach((x,i)=>x.classList.toggle('on',i===idx));
    onChange(idx);
  });
}
function setAction(label,actions){
  const wrap=$('actWrap'),btn=$('actBtn'),menu=$('actMenu');
  if(!label||!actions||!actions.length){wrap.classList.add('hidden');return}
  wrap.classList.remove('hidden');
  ensureViewLocalizer();
  if(actions.length===1){
    btn.dataset.zhOrig=label;
    btn.textContent=trUi(label);
    btn.onclick=()=>{closeMenus();actions[0].fn()};
    menu.innerHTML='';
  }else{
    btn.dataset.zhOrig=label+' ▾';
    btn.textContent=trUi(label+' ▾');
    menu.innerHTML=actions.map((a,i)=>`<button class="mi" data-ai="${i}"><span data-zh-orig="${esc(a.name)}">${esc(trUi(a.name))}</span>${a.sub?`<small>${esc(a.sub)}</small>`:''}</button>`).join('');
    menu.querySelectorAll('[data-ai]').forEach(b=>b.onclick=()=>{closeMenus();actions[+b.dataset.ai]?.fn()});
    btn.onclick=e=>{e.stopPropagation();const on=menu.classList.contains('open');closeMenus();if(!on)menu.classList.add('open')};
  }
}

/* Pure-JS ZIP / DOCX / PDF Builders */
const CRC_TBL=(()=>{const t=new Uint32Array(256);for(let i=0;i<256;i++){let c=i;for(let k=0;k<8;k++)c=c&1?(0xEDB88320^(c>>>1)):(c>>>1);t[i]=c}return t})();
function crc32(u8){let c=0xFFFFFFFF;for(let i=0;i<u8.length;i++)c=CRC_TBL[(c^u8[i])&0xFF]^(c>>>8);return(c^0xFFFFFFFF)>>>0}
function buildZip(entries){
  const enc=new TextEncoder(),parts=[],cds=[];let off=0;
  for(const e of entries){
    const nb=enc.encode(e.name),db=e.data instanceof Uint8Array?e.data:enc.encode(e.data),crc=crc32(db);
    const lh=new Uint8Array(30+nb.length),lv=new DataView(lh.buffer);
    lv.setUint32(0,0x04034b50,true);lv.setUint16(4,20,true);lv.setUint16(6,0x0800,true);lv.setUint32(14,crc,true);lv.setUint32(18,db.length,true);lv.setUint32(22,db.length,true);lv.setUint16(26,nb.length,true);
    lh.set(nb,30);parts.push(lh,db);
    const cd=new Uint8Array(46+nb.length),cv=new DataView(cd.buffer);
    cv.setUint32(0,0x02014b50,true);cv.setUint16(4,20,true);cv.setUint16(6,20,true);cv.setUint16(8,0x0800,true);cv.setUint32(16,crc,true);cv.setUint32(20,db.length,true);cv.setUint32(24,db.length,true);cv.setUint16(28,nb.length,true);cv.setUint32(42,off,true);
    cd.set(nb,46);cds.push(cd);off+=lh.length+db.length;
  }
  const cdSize=cds.reduce((a,b)=>a+b.length,0),eocd=new Uint8Array(22),ev=new DataView(eocd.buffer);
  ev.setUint32(0,0x06054b50,true);ev.setUint16(8,entries.length,true);ev.setUint16(10,entries.length,true);ev.setUint32(12,cdSize,true);ev.setUint32(16,off,true);
  return new Blob([...parts,...cds,eocd],{type:'application/zip'});
}
const xmlEsc=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
function buildDocx(lines){
  const body=lines.map(l=>{
    const hm=l.match(/^(#{1,3})\s+(.+)/);
    if(hm){const sz=[32,26,22][hm[1].length-1];return`<w:p><w:r><w:rPr><w:b/><w:sz w:val="${sz}"/></w:rPr><w:t xml:space="preserve">${xmlEsc(hm[2])}</w:t></w:r></w:p>`}
    return`<w:p><w:r><w:t xml:space="preserve">${xmlEsc(l)}</w:t></w:r></w:p>`;
  }).join('');
  const docXml=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr/></w:body></w:document>`;
  const ctXml=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`;
  const relsXml=`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
  return new Blob([buildZip([{name:'[Content_Types].xml',data:ctXml},{name:'_rels/.rels',data:relsXml},{name:'word/document.xml',data:docXml}])],{type:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'});
}
function buildImagesPdf(items){
  const enc=new TextEncoder(),hdr=new Uint8Array([0x25,0x50,0x44,0x46,0x2D,0x31,0x2E,0x34,0x0A,0x25,0xE2,0xE3,0xCF,0xD3,0x0A]),chunks=[hdr],offs=[0];
  let pos=hdr.length;
  const push=s=>{const b=typeof s==='string'?enc.encode(s):s;chunks.push(b);pos+=b.length};
  const addObj=(id,fn)=>{offs[id]=pos;push(`${id} 0 obj\n`);fn();push('\nendobj\n')};
  const pageIds=[],objs=[];let nextId=3;
  for(const it of items){
    const imgId=nextId++,contId=nextId++,pgId=nextId++;pageIds.push(pgId);
    const maxW=595,sc=it.w>maxW?maxW/it.w:1,pw=+(it.w*sc).toFixed(2),ph=+(it.h*sc).toFixed(2);
    objs.push({imgId,contId,pgId,pw,ph,w:it.w,h:it.h,jpg:it.jpg});
  }
  addObj(1,()=>push('<< /Type /Catalog /Pages 2 0 R >>'));
  addObj(2,()=>push(`<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds.map(i=>i+' 0 R').join(' ')}] >>`));
  for(const o of objs){
    addObj(o.imgId,()=>{push(`<< /Type /XObject /Subtype /Image /Width ${o.w} /Height ${o.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${o.jpg.length} >>\nstream\n`);push(o.jpg);push('\nendstream')});
    const stream=`q ${o.pw} 0 0 ${o.ph} 0 0 cm /Im0 Do Q`;
    addObj(o.contId,()=>push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`));
    addObj(o.pgId,()=>push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${o.pw} ${o.ph}] /Resources << /XObject << /Im0 ${o.imgId} 0 R >> >> /Contents ${o.contId} 0 R >>`));
  }
  const xrefPos=pos;
  push(`xref\n0 ${nextId}\n0000000000 65535 f \n`);
  for(let i=1;i<nextId;i++)push(String(offs[i]).padStart(10,'0')+' 00000 n \n');
  push(`trailer\n<< /Size ${nextId} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`);
  return new Blob(chunks,{type:'application/pdf'});
}
function freeCv(c){if(c&&c.tagName==='CANVAS'){c.width=0;c.height=0}}
async function decodePsdToCanvas(u8){
  const dv=new DataView(u8.buffer,u8.byteOffset,u8.byteLength);
  if(u8.length<30||dv.getUint32(0)!==0x38425053||dv.getUint16(4)!==1)return null;
  const ch=dv.getUint16(12),h=dv.getUint32(14),w=dv.getUint32(18),depth=dv.getUint16(22),mode=dv.getUint16(24);
  if(!w||!h||w>16384||h>16384||(depth!==8&&depth!==16)||(mode!==1&&mode!==3&&mode!==4))return null;
  let p=26;
  for(let k=0;k<3;k++){if(p+4>u8.length)return null;p+=4+dv.getUint32(p)}
  if(p+2>u8.length)return null;
  const comp=dv.getUint16(p);p+=2;
  const bps=depth===16?2:1,rowBytes=w*bps,useCh=Math.min(ch,mode===4?4:mode===1?2:4);
  const planes=Array.from({length:useCh},()=>new Uint8Array(w*h));
  if(comp===0){
    for(let c=0;c<useCh;c++){const pl=planes[c];for(let i=0;i<w*h;i++){pl[i]=u8[p];p+=bps}}
  }else if(comp===1){
    const rowLens=[];for(let i=0;i<ch*h;i++){rowLens.push(dv.getUint16(p));p+=2}
    let rIdx=0;
    for(let c=0;c<ch;c++){
      const pl=c<useCh?planes[c]:null;
      for(let y=0;y<h;y++){
        const end=p+rowLens[rIdx++];
        if(!pl){p=end;continue}
        let x=0;const row=new Uint8Array(rowBytes);
        while(p<end&&x<rowBytes){
          let n=u8[p++];if(n>127)n-=256;
          if(n>=0){const cnt=n+1;for(let k=0;k<cnt&&p<end&&x<rowBytes;k++)row[x++]=u8[p++]}
          else if(n!==-128){const cnt=-n+1,v=u8[p++];for(let k=0;k<cnt&&x<rowBytes;k++)row[x++]=v}
        }
        p=end;const off=y*w;
        for(let i=0;i<w;i++)pl[off+i]=row[i*bps];
      }
    }
  }else return null;
  const cv=document.createElement('canvas');cv.width=w;cv.height=h;
  const ctx=cv.getContext('2d'),img=ctx.createImageData(w,h),d=img.data;
  for(let i=0,n=w*h;i<n;i++){
    const o=i*4;
    if(mode===1){const g=planes[0][i];d[o]=g;d[o+1]=g;d[o+2]=g;d[o+3]=useCh>1?planes[1][i]:255}
    else if(mode===4){const c=planes[0][i]/255,m=planes[1][i]/255,y=planes[2][i]/255,k=planes[3][i]/255;d[o]=Math.round(255*c*k);d[o+1]=Math.round(255*m*k);d[o+2]=Math.round(255*y*k);d[o+3]=255}
    else{d[o]=planes[0][i];d[o+1]=planes[1][i];d[o+2]=planes[2][i];d[o+3]=useCh>3?planes[3][i]:255}
  }
  ctx.putImageData(img,0,0);
  return cv;
}
async function convertImageFile(file,mime='image/jpeg',q=.9,maxW=0,wmText=''){
  const ext=extOf(file.name);
  let src=null,sw=0,sh=0,ownedCv=null,u='';
  try{
    if(ext==='psd'){
      const u8=new Uint8Array(await file.arrayBuffer());
      ownedCv=await decodePsdToCanvas(u8);
      if(!ownedCv)throw new Error('PSD 解码失败');
      src=ownedCv;sw=ownedCv.width;sh=ownedCv.height;
    }else{
      u=URL.createObjectURL(file);
      const im=new Image();im.src=u;
      try{await im.decode()}catch{
        if(/^(heic|heif)$/i.test(ext)&&window.ProEngines){
          const decBlob=await window.ProEngines.decodeHeicBlob(file,'image/png',1,Prog);
          URL.revokeObjectURL(u);u=URL.createObjectURL(decBlob);im.src=u;await im.decode();
        }else if(/^(heic|heif)$/i.test(ext)){throw new Error('HEIC_UNSUPPORTED')}
        else throw new Error('图片解码失败');
      }
      src=im;sw=im.naturalWidth;sh=im.naturalHeight;
    }
    let w=sw,h=sh;
    if(maxW>0&&w>maxW){h=Math.max(1,Math.round(h*maxW/w));w=maxW}
    const c=document.createElement('canvas');c.width=w;c.height=h;
    const ctx=c.getContext('2d');
    if(mime==='image/jpeg'){ctx.fillStyle='#ffffff';ctx.fillRect(0,0,w,h)}
    const st=stepDownSource(src,sw,sh,w,h);
    ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
    ctx.drawImage(st.src,0,0,w,h);
    if(st.src!==src)freeCv(st.src);
    if(wmText){
      ctx.save();ctx.globalAlpha=.35;ctx.fillStyle='#ffffff';ctx.strokeStyle='rgba(0,0,0,.35)';
      const fs=Math.max(16,Math.round(Math.min(w,h)*0.042));ctx.font=`600 ${fs}px -apple-system,sans-serif`;ctx.lineWidth=Math.max(1,fs/14);
      ctx.textAlign='right';ctx.textBaseline='bottom';
      ctx.strokeText(wmText,w-fs*0.6,h-fs*0.5);ctx.fillText(wmText,w-fs*0.6,h-fs*0.5);ctx.restore();
    }
    const blob=await new Promise(r=>c.toBlob(r,mime,mime==='image/png'?undefined:q));
    freeCv(c);
    if(!blob)throw new Error('编码失败');
    return{w,h,blob,bytes:new Uint8Array(await blob.arrayBuffer())};
  }finally{
    if(ownedCv)freeCv(ownedCv);
    if(u)URL.revokeObjectURL(u);
  }
}
async function imgFileToJpgBytes(file,q=.9,maxW=0){
  const r=await convertImageFile(file,'image/jpeg',q,maxW);
  return{w:r.w,h:r.h,jpg:r.bytes};
}

/* Theme (Auto System Follow / Light / Paper / Dark) & Font Size */
const _darkMq=typeof matchMedia==='function'?matchMedia('(prefers-color-scheme:dark)'):null;
function applyResolvedTheme(mode){
  const eff=mode==='auto'?(_darkMq?.matches?'dark':'light'):mode;
  document.documentElement.dataset.theme=eff==='light'?'':eff;
  const mt=$('metaTheme');
  if(mt)mt.setAttribute('content',eff==='dark'?'#0e1015':eff==='paper'?'#f5f1e7':'#f7f8fa');
}
function setTheme(t){
  const mode=['auto','light','paper','dark'].includes(t)?t:'auto';
  S.themeMode=mode;
  localStorage.setItem('v_theme',mode);
  applyResolvedTheme(mode);
  $('themeSeg')?.querySelectorAll('button').forEach(b=>b.classList.toggle('on',b.dataset.t===mode));
}
_darkMq?.addEventListener?.('change',()=>{if((S.themeMode||'auto')==='auto')applyResolvedTheme('auto')});
function setFs(n){n=Math.max(13,Math.min(22,n));document.documentElement.style.setProperty('--fs',n+'px');localStorage.setItem('v_fs',n)}
setTheme(localStorage.getItem('v_theme')||'auto');
setFs(+(localStorage.getItem('v_fs')||16));

/* Header Events */
function closeMenus(){$('aaMenu').classList.remove('open');$('actMenu').classList.remove('open');$('recMenu')?.classList.remove('open');$('newMenu')?.classList.remove('open')}
$('openBtn').onclick=$('eOpen').onclick=()=>{closeMenus();$('fileIn').click()};
$('eDir').onclick=()=>{closeMenus();$('dirIn').click()};
$('aaBtn').onclick=e=>{e.stopPropagation();const on=$('aaMenu').classList.contains('open');closeMenus();if(!on)$('aaMenu').classList.add('open')};
document.addEventListener('click',e=>{if(!e.target.closest('.menu-wrap'))closeMenus()});
$('themeSeg').onclick=e=>{if(e.target.dataset.t)setTheme(e.target.dataset.t)};
$('fsDec').onclick=()=>setFs(parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--fs'))-1);
$('fsInc').onclick=()=>setFs(parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--fs'))+1);
$('fsRst').onclick=()=>setFs(16);
$('backBtn').onclick=async()=>{
  if(S.dirty){
    const ok=await askModalConfirm(`「${S.file?.name||'当前文档'}」有未保存的编辑内容，确定放弃并返回上级吗？`,'放弃修改','放弃并返回');
    if(!ok)return;
    setDocDirty(false,null);
  }
  const prev=S.stack.pop();
  if(S.tabs[S.activeTab])S.tabs[S.activeTab].stack=S.stack.slice();
  syncBackBtn();
  if(prev?.board){S.openSeq++;renderPhotoBoard(prev.board)}
  else if(prev)openFile(prev.file,prev.buf,prev.path,true,true);
};
$('goHomeBtn').onclick=()=>$('homeBtn').click();

function resetToHome(){
  S.openSeq++;S.dirty=false;Prog.hide();
  clearUrls();S.file=null;S.path='';S.buf=null;S.stack=[];
  $('view').innerHTML='';$('empty').classList.remove('hidden');
  const L=(VP.I18N?.[localStorage.getItem('viewer_lang')||'zh'])||VP.I18N?.zh||{};
  $('fname').textContent=L.title||'预览';document.title=L.docTitle||document.title;
  $('barCenter').innerHTML='';document.querySelector('header.bar')?.classList.remove('has-center');$('actWrap').classList.add('hidden');$('speakBtn').classList.add('hidden');
  $('openBtn').classList.add('hidden');$('backBtn').classList.add('hidden');$('goHomeBtn').classList.add('hidden');$('hashBtn').classList.add('hidden');
  document.body.classList.remove('has-file');
  S.tabs=[];S.activeTab=-1;renderTabBar();closeFind();renderRecents();
  $('page').classList.remove('wide');if(!S.dirFiles.length)hideSide();
  updateStatusBar?.();
}
$('homeBtn').onclick=async()=>{
  const dirtyTabs=S.tabs.filter(t=>t.dirty);
  if(S.dirty||dirtyTabs.length){
    const label=dirtyTabs.length>1?`${dirtyTabs.length} 个标签页`:`「${(dirtyTabs[0]?.file||S.file)?.name||'当前文档'}」`;
    const ok=await askModalConfirm(`${label}有未保存的编辑内容，返回主页将清空当前工作区，确定继续吗？`,'返回主页','放弃修改');
    if(!ok)return;
  }
  resetToHome();
};
function setSideOpen(open){$('side').classList.toggle('show',open);$('sideBg').classList.toggle('show',open&&innerWidth<=760)}
$('sideBtn').onclick=()=>setSideOpen(!$('side').classList.contains('show'));
$('sideClose').onclick=$('sideBg').onclick=()=>setSideOpen(false);
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>b.closest('.modal-bg').classList.remove('open'));
document.querySelectorAll('.modal-bg').forEach(m=>m.onclick=e=>{if(e.target===m)m.classList.remove('open')});

let _scrollRaf=0;
addEventListener('scroll',()=>{
  if(_scrollRaf)return;
  _scrollRaf=requestAnimationFrame(()=>{
    _scrollRaf=0;
    const h=document.documentElement.scrollHeight-window.innerHeight;
    const rp=$('readProg'),tb=$('topBtn'),sp=$('sbProg');
    const pct=h>240?Math.min(100,Math.max(0,(window.scrollY/h)*100)):0;
    if(rp){if(S.file&&$('empty')?.classList.contains('hidden')&&h>240){rp.classList.add('show');rp.style.width=pct.toFixed(1)+'%'}else{rp.classList.remove('show');rp.style.width='0%'}}
    if(tb)tb.classList.toggle('show',window.scrollY>360);
    if(sp&&S.file){
      const tabInfo=S.tabs.length>1?`Tab ${S.activeTab+1}/${S.tabs.length}`:'';
      const pctInfo=h>240?`${Math.round(pct)}%`:'';
      sp.textContent=[tabInfo,pctInfo].filter(Boolean).join(' · ');
    }
  });
},{passive:true});
$('topBtn').onclick=()=>window.scrollTo({top:0,behavior:'smooth'});
$('view').addEventListener('dblclick',e=>{
  const td=e.target.closest('.tbl-wrap td, .tbl-wrap th');
  if(td){const t=td.textContent.trim();if(t)copyTxt(t,'已复制单元格')}
});


/* Sidebar */
function showSide(title,filterable){$('sideTitle').textContent=title;$('sideFilter').classList.toggle('hidden',!filterable);$('sideBtn').classList.remove('hidden');setSideOpen(innerWidth>760)}
function hideSide(){setSideOpen(false);$('sideBtn').classList.add('hidden');$('sideList').innerHTML='';S.sideMode=''}
function loadDirList(list){
  S.dirFiles=list.sort((a,b)=>a.path.localeCompare(b.path,'zh-CN'));
  S.sideMode='dir';showSide(`文件 (${list.length})`,true);$('sideFilter').value='';renderDirTree('');
  if(S.dirFiles.length)openFile(S.dirFiles[0].file,null,S.dirFiles[0].path);
}
function renderDirTree(q){
  const el=$('sideList');el.innerHTML='';const ql=q.trim().toLowerCase(),dirs=new Set();
  if(!ql){
    const imgs=S.dirFiles.filter(it=>it.file.type.startsWith('image/')||isImgName(it.file.name)).map(it=>it.file);
    const pdfs=S.dirFiles.filter(it=>extOf(it.file.name)==='pdf'||it.file.type==='application/pdf').map(it=>it.file);
    if(imgs.length>=2){const b=document.createElement('div');b.className='sitem';b.style.cssText='font-weight:600;color:var(--accent)';b.textContent=`批量转换图片 (${imgs.length})`;b.onclick=()=>renderPhotoBoard(imgs);el.appendChild(b)}
    if(pdfs.length>=2){const b=document.createElement('div');b.className='sitem';b.style.cssText='font-weight:600;color:var(--accent)';b.textContent=`批量合并 PDF (${pdfs.length})`;b.onclick=()=>renderPdfBoard(pdfs);el.appendChild(b)}
    const auds=S.dirFiles.filter(it=>isAudFile(it.file)).map(it=>it.file);
    const vids=S.dirFiles.filter(it=>isVidFile(it.file)).map(it=>it.file);
    if(auds.length>=2){const b=document.createElement('div');b.className='sitem';b.style.cssText='font-weight:600;color:var(--accent)';b.textContent=`批量转码音频 (${auds.length})`;b.onclick=()=>renderMediaBoard(auds,'audio');el.appendChild(b)}
    if(vids.length>=2){const b=document.createElement('div');b.className='sitem';b.style.cssText='font-weight:600;color:var(--accent)';b.textContent=`批量转码视频 (${vids.length})`;b.onclick=()=>renderMediaBoard(vids,'video');el.appendChild(b)}
    if(S.dirFiles.length>=2){const b=document.createElement('div');b.className='sitem';b.style.cssText='font-weight:600;color:var(--fg2)';b.textContent=`打包全部为 ZIP (${S.dirFiles.length})`;b.onclick=async()=>{Prog.show('正在打包全部文件...',0,()=>{});try{const ents=[];for(let i=0;i<S.dirFiles.length;i++){if(Prog.canceled)break;Prog.update(`打包 ${i+1}/${S.dirFiles.length} · ${S.dirFiles[i].path}`,(i/S.dirFiles.length)*95);await tickUI();ents.push({name:S.dirFiles[i].path,data:new Uint8Array(await S.dirFiles[i].file.arrayBuffer())})}if(!Prog.canceled&&ents.length)dlBlob(buildZip(ents),`打包_${ents.length}个文件.zip`)}finally{Prog.hide()}};el.appendChild(b)}
  }
  for(const it of S.dirFiles){
    if(ql&&!it.path.toLowerCase().includes(ql))continue;
    const parts=it.path.split('/');
    if(parts.length>1){const d=parts.slice(0,-1).join('/');if(!dirs.has(d)){dirs.add(d);const h=document.createElement('div');h.className='sitem dir';h.textContent=d;el.appendChild(h)}}
    const a=document.createElement('div');a.className='sitem'+(S.file===it.file?' on':'');
    a.style.paddingLeft=(parts.length>1?18:8)+'px';a.textContent=parts[parts.length-1];a.title=it.path;
    a.onclick=()=>{openFile(it.file,null,it.path);el.querySelectorAll('.sitem').forEach(x=>x.classList.remove('on'));a.classList.add('on');if(innerWidth<=760)setSideOpen(false)};
    el.appendChild(a);
  }
}
$('sideFilter').oninput=e=>{if(S.sideMode==='dir')renderDirTree(e.target.value)};


function setHeader(name,wide){
  $('empty').classList.add('hidden');
  document.body.classList.add('has-file');
  $('openBtn').classList.remove('hidden');
  $('goHomeBtn').classList.remove('hidden');
  $('hashBtn').classList.toggle('hidden',!S.file);
  $('fname').textContent=document.documentElement.lang==='en'?String(name).replace(/ \(受密码保护\)$/, ' (Password Protected)').replace(/ \(已加密\)$/, ' (Encrypted)').replace(/ \(RAW 预览\)$/, ' (RAW Preview)').replace(/ \(二进制\)$/, ' (Binary)').replace(/ \(共(\d+)页 · 第1页\)$/, ' ($1 pages · Page 1)'):name;
  $('barCenter').innerHTML='';document.querySelector('header.bar')?.classList.remove('has-center');
  $('actWrap').classList.add('hidden');
  $('speakBtn').classList.add('hidden');
  $('page').classList.toggle('wide',!!wide);
  $('view').innerHTML='';
  updateStatusBar?.();
}

/* Main Router (Magic-First + Extension) */
function mountTocSidebar(toc){
  if(!toc||toc.length<2||S.sideMode==='dir')return;
  S.sideMode='toc';showSide('目录',false);
  $('sideList').innerHTML=toc.map((h,idx)=>`<a class="sitem${idx===0?' act':''}" data-toc-id="${esc(h.id)}" style="padding-left:${(Math.min(4,Math.max(1,h.lv))-1)*12+8}px" href="#${esc(h.id)}">${esc(h.txt)}</a>`).join('');
  const links=[...$('sideList').querySelectorAll('a[data-toc-id]')];
  links.forEach(a=>a.onclick=e=>{
    e.preventDefault();
    const tgt=document.getElementById(a.dataset.tocId);
    if(tgt)tgt.scrollIntoView({behavior:'smooth',block:'start'});
    links.forEach(x=>x.classList.toggle('act',x===a));
    if(innerWidth<=760)setSideOpen(false);
  });
  let raf=0;
  const onScroll=()=>{
    if(raf||S.sideMode!=='toc')return;
    raf=requestAnimationFrame(()=>{
      raf=0;
      let bestId=toc[0]?.id;
      for(const h of toc){
        const el=document.getElementById(h.id);
        if(el&&el.getBoundingClientRect().top<=110)bestId=h.id;
      }
      if(bestId)links.forEach(a=>a.classList.toggle('act',a.dataset.tocId===bestId));
    });
  };
  window.addEventListener('scroll',onScroll,{passive:true});
  S.tasks.push(()=>window.removeEventListener('scroll',onScroll));
}


function stepDownSource(img,sw,sh,dw,dh){
  if(!sw||!sh||(dw>=sw*.5&&dh>=sh*.5))return{src:img,w:sw,h:sh};
  let cur=img,cw=sw,ch=sh;
  while(cw*.5>dw&&ch*.5>dh&&cw>64&&ch>64){
    const nw=Math.max(1,Math.round(cw*.5)),nh=Math.max(1,Math.round(ch*.5)),c=document.createElement('canvas');
    c.width=nw;c.height=nh;const x=c.getContext('2d');x.imageSmoothingEnabled=true;x.imageSmoothingQuality='high';
    x.drawImage(cur,0,0,nw,nh);if(cur!==img)freeCv(cur);cur=c;cw=nw;ch=nh;
  }
  return{src:cur,w:cw,h:ch};
}
const canvasBlob=(c,mime,q)=>new Promise(r=>c.toBlob(r,mime,q));


/* In-Page Find & Highlight (⌘F / Ctrl+F) */
let findHits=[],findIdx=-1,findUsePaintApi=false;
const _supportsCssHighlight=()=>typeof CSS!=='undefined'&&!!CSS.highlights&&typeof Highlight!=='undefined';
function clearFindMarks(){
  if(_supportsCssHighlight()){
    CSS.highlights.delete('find-hit');
    CSS.highlights.delete('find-cur');
  }
  if(!findUsePaintApi){
    $('view')?.querySelectorAll('mark.fhit').forEach(m=>{const p=m.parentNode;if(p){p.replaceChild(document.createTextNode(m.textContent),m);p.normalize()}});
  }
  findHits=[];findIdx=-1;findUsePaintApi=false;
  if($('findCnt'))$('findCnt').textContent='0/0';
}
function runFind(q){
  clearFindMarks();
  const term=(q||'').trim();if(!term||!$('view'))return;
  const ql=term.toLowerCase(),tLen=term.length;
  const walker=document.createTreeWalker($('view'),NodeFilter.SHOW_TEXT,{acceptNode(n){
    if(!n.nodeValue||!n.nodeValue.trim())return NodeFilter.FILTER_REJECT;
    const p=n.parentElement;if(!p||/^(SCRIPT|STYLE|TEXTAREA|INPUT|SELECT|OPTION|BUTTON)$/i.test(p.tagName))return NodeFilter.FILTER_REJECT;
    return n.nodeValue.toLowerCase().includes(ql)?NodeFilter.FILTER_ACCEPT:NodeFilter.FILTER_SKIP;
  }});
  if(_supportsCssHighlight()){
    try{
    findUsePaintApi=true;
    let nd;
    while((nd=walker.nextNode())&&findHits.length<2500){
      const low=nd.nodeValue.toLowerCase();
      let pos=0,hit;
      while((hit=low.indexOf(ql,pos))>=0){
        const rng=document.createRange();
        rng.setStart(nd,hit);
        rng.setEnd(nd,hit+tLen);
        findHits.push(rng);
        pos=hit+tLen;
        if(findHits.length>=2500)break;
      }
    }
    if(findHits.length){
      CSS.highlights.set('find-hit',new Highlight(...findHits));
      findIdx=0;jumpFind(0);
    }else if($('findCnt'))$('findCnt').textContent='0/0';
    return;
    }catch{findHits=[];findUsePaintApi=false}
  }
  // Fallback for legacy engines without CSS Custom Highlight API
  const nodes=[];let nd;while((nd=walker.nextNode())&&nodes.length<1200)nodes.push(nd);
  for(const n of nodes){
    const txt=n.nodeValue,low=txt.toLowerCase();
    const frag=document.createDocumentFragment();let pos=0,hit;
    while((hit=low.indexOf(ql,pos))>=0){
      if(hit>pos)frag.appendChild(document.createTextNode(txt.slice(pos,hit)));
      const mk=document.createElement('mark');mk.className='fhit';mk.textContent=txt.slice(hit,hit+tLen);
      frag.appendChild(mk);findHits.push(mk);pos=hit+tLen;
      if(findHits.length>=1500)break;
    }
    if(pos<txt.length)frag.appendChild(document.createTextNode(txt.slice(pos)));
    n.parentNode?.replaceChild(frag,n);
    if(findHits.length>=1500)break;
  }
  if(findHits.length){findIdx=0;jumpFind(0)}
  else if($('findCnt'))$('findCnt').textContent='0/0';
}
function jumpFind(delta){
  if(!findHits.length)return;
  if(findUsePaintApi){
    findIdx=(findIdx+delta+findHits.length)%findHits.length;
    const rng=findHits[findIdx];
    CSS.highlights.set('find-cur',new Highlight(rng));
    const rect=rng.getBoundingClientRect();
    if(rect&&(rect.top<72||rect.bottom>window.innerHeight-40)){
      const scroller=rng.startContainer?.parentElement?.closest('.vl-wrap,.vt-wrap,.md-split-pv,.pdf-canvas-stage');
      if(scroller){
        const sRect=scroller.getBoundingClientRect();
        scroller.scrollBy({top:rect.top-sRect.top-scroller.clientHeight/2,behavior:'smooth'});
      }else{
        window.scrollBy({top:rect.top-window.innerHeight/2,behavior:'smooth'});
      }
    }
    if($('findCnt'))$('findCnt').textContent=`${findIdx+1}/${findHits.length}`;
    return;
  }
  if(findHits[findIdx])findHits[findIdx].classList.remove('cur');
  findIdx=(findIdx+delta+findHits.length)%findHits.length;
  const cur=findHits[findIdx];cur.classList.add('cur');
  cur.scrollIntoView({behavior:'smooth',block:'center'});
  if($('findCnt'))$('findCnt').textContent=`${findIdx+1}/${findHits.length}`;
}
function openFind(){$('findBar').classList.add('open');$('findIn').focus();$('findIn').select()}
function closeFind(){$('findBar').classList.remove('open');clearFindMarks()}
let _findTimer=0,_findLastQ='';
$('findIn').oninput=e=>{
  const v=e.target.value;
  clearTimeout(_findTimer);
  if(!v.trim()){_findLastQ='';runFind('');return}
  _findTimer=setTimeout(()=>{_findLastQ=v;runFind(v)},140);
};
$('findIn').onkeydown=e=>{
  if(isImeEvent(e))return;
  if(e.key==='Enter'){
    e.preventDefault();
    const v=$('findIn').value;
    if(_findTimer||v!==_findLastQ){clearTimeout(_findTimer);_findTimer=0;_findLastQ=v;runFind(v);return}
    jumpFind(e.shiftKey?-1:1);
  }else if(e.key==='Escape'){clearTimeout(_findTimer);closeFind()}
};
$('findNext').onclick=()=>jumpFind(1);
$('findPrev').onclick=()=>jumpFind(-1);
$('findClose').onclick=closeFind;

/* Local Recent Files Cache (IndexedDB, <=8MB per file, max 8 items, home stays blank when empty) */
const RecDB={
  _dbP:null,
  open(){if(this._dbP)return this._dbP;this._dbP=new Promise((res,rej)=>{if(!window.indexedDB){this._dbP=null;rej();return}const r=indexedDB.open('viewer_recents_v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('files',{keyPath:'id'});r.onsuccess=()=>res(r.result);r.onerror=()=>{this._dbP=null;rej(r.error)}});return this._dbP},
  async save(file){
    if(!file||!file.size||file.size>8*1024*1024||/^剪贴板\./.test(file.name))return;
    try{
      const db=await this.open(),ab=await file.arrayBuffer();
      const tx=db.transaction('files','readwrite'),st=tx.objectStore('files');
      st.put({id:file.name+'_'+file.size,name:file.name,type:file.type||'',size:file.size,ts:Date.now(),data:ab});
      const meta=await new Promise(r=>{
        const out=[],q=st.openCursor();
        q.onsuccess=e=>{const c=e.target.result;if(c){out.push({id:c.primaryKey,ts:c.value?.ts||0});c.continue()}else r(out)};
        q.onerror=()=>r([]);
      });
      meta.sort((a,b)=>b.ts-a.ts).slice(8).forEach(old=>st.delete(old.id));
    }catch{}
  },
  async listMeta(){
    try{
      const db=await this.open();
      return await new Promise(r=>{
        const out=[],req=db.transaction('files','readonly').objectStore('files').openCursor();
        req.onsuccess=e=>{
          const cur=e.target.result;
          if(cur){const v=cur.value;out.push({id:v.id,name:v.name,type:v.type,size:v.size,ts:v.ts});cur.continue()}
          else r(out.sort((a,b)=>b.ts-a.ts));
        };
        req.onerror=()=>r([]);
      });
    }catch{return[]}
  },
  async get(id){
    try{
      const db=await this.open();
      return await new Promise(r=>{const q=db.transaction('files','readonly').objectStore('files').get(id);q.onsuccess=()=>r(q.result||null);q.onerror=()=>r(null)});
    }catch{return null}
  },
  async clear(){try{const db=await this.open();db.transaction('files','readwrite').objectStore('files').clear()}catch{}}
};
async function renderRecents(){
  const strip=$('recStrip');if(!strip)return;
  const items=await RecDB.listMeta();
  if(!items.length){strip.classList.add('hidden');strip.innerHTML='';return}
  strip.classList.remove('hidden');
  strip.innerHTML=`<div class="rec-hd"><span>最近打开</span><button class="btn sm sub" id="recClr" style="height:22px;padding:0 8px;font-size:11px">清空</button></div><div class="rec-list">${items.map((it,i)=>`<button class="rec-chip" data-ri="${i}" title="${esc(it.name)}"><span>${esc(it.name)}</span><small style="color:var(--fg3)">${fmtSize(it.size)}</small></button>`).join('')}</div>`;
  $('recClr').onclick=async()=>{await RecDB.clear();renderRecents()};
  strip.querySelectorAll('[data-ri]').forEach(b=>b.onclick=async()=>{
    const meta=items[+b.dataset.ri];if(!meta)return;
    const rec=await RecDB.get(meta.id);
    if(!rec||!rec.data){toast('缓存文件已失效');renderRecents();return}
    const f=new File([rec.data],rec.name,{type:rec.type});
    openFile(f,rec.data.slice(0),rec.name);
  });
}
(window.requestIdleCallback||(fn=>setTimeout(fn,120)))(()=>renderRecents());


/* Focus Reading Mode */
function toggleFocusMode(force){
  closeMenus();
  const on=typeof force==='boolean'?force:!document.body.classList.contains('focus-mode');
  document.body.classList.toggle('focus-mode',on);
}
$('aaFocus')?.addEventListener('click',()=>toggleFocusMode(true));
$('focusExitBtn')?.addEventListener('click',()=>toggleFocusMode(false));


function openUnifiedDialog({title,msg,placeholder='',defaultValue='',okText='确认',cancelText='取消',mode='password'}){
  return new Promise(resolve=>{
    const bg=$('pwdModal'),inp=$('pwdModalIn'),titleEl=$('pwdModalTitle'),msgEl=$('pwdModalMsg'),ok=$('pwdModalOk'),cancel=$('pwdModalCancel'),closeBtn=$('pwdModalClose');
    const isEn=document.documentElement.lang==='en';
    if(!bg||!inp){
      if(mode==='confirm')resolve(window.confirm(msg||'确定继续？'));
      else resolve(window.prompt(msg||'请输入：',defaultValue));
      return;
    }
    let done=false;
    const finish=val=>{
      if(done)return;done=true;
      bg.classList.remove('open');
      bg.removeEventListener('click',onBg);
      window.removeEventListener('keydown',onKey,true);
      inp.onkeydown=null;
      inp.value='';
      inp.style.display='';
      inp.type='password';
      resolve(val);
    };
    const onBg=e=>{if(e.target===bg)finish(mode==='confirm'?false:null)};
    const onKey=e=>{
      if(isImeEvent(e)||!bg.classList.contains('open'))return;
      if(e.key==='Escape'){e.stopPropagation();e.preventDefault();finish(mode==='confirm'?false:null)}
      else if(e.key==='Enter'&&mode==='confirm'){e.stopPropagation();e.preventDefault();finish(true)}
    };
    if(titleEl)titleEl.textContent=trUi(title)||(isEn?'Confirm':'提示');
    if(msgEl)msgEl.textContent=trUi(msg)||'';
    if(ok)ok.textContent=trUi(okText)||(isEn?'OK':'确认');
    if(cancel)cancel.textContent=trUi(cancelText)||(isEn?'Cancel':'取消');
    if(closeBtn)closeBtn.textContent=isEn?'Close':'关闭';
    if(mode==='confirm'){
      inp.style.display='none';
      ok.onclick=()=>finish(true);
      cancel.onclick=()=>finish(false);
      closeBtn.onclick=()=>finish(false);
    }else{
      inp.style.display='';
      inp.type=mode==='password'?'password':'text';
      inp.placeholder=trUi(placeholder)||'';
      inp.value=defaultValue||'';
      ok.onclick=()=>finish(inp.value);
      cancel.onclick=()=>finish(null);
      closeBtn.onclick=()=>finish(null);
      inp.onkeydown=e=>{if(isImeEvent(e))return;if(e.key==='Enter'){e.preventDefault();e.stopPropagation();finish(inp.value)}};
    }
    bg.addEventListener('click',onBg);
    window.addEventListener('keydown',onKey,true);
    bg.classList.add('open');
    setTimeout(()=>{if(mode==='confirm')ok?.focus();else{inp.focus();inp.select()}},20);
  });
}
window.askModalInput=askModalInput;
function askModalInput(opts={}){
  return openUnifiedDialog({
    title:opts.title||'输入',
    msg:opts.msg||'',
    placeholder:opts.placeholder||'',
    defaultValue:opts.defaultValue||'',
    okText:opts.okText||'确认',
    mode:opts.isPassword?'password':'text'
  });
}
function askModalConfirm(msg,title='确认操作',okText='确定'){
  return openUnifiedDialog({title,msg,okText,mode:'confirm'});
}
window._askPassphrase=msg=>openUnifiedDialog({
  title:document.documentElement.lang==='en'?'Enter Passphrase':'输入解锁口令',
  msg:msg||'请输入解锁口令：',
  placeholder:document.documentElement.lang==='en'?'Enter passphrase...':'输入口令...',
  okText:document.documentElement.lang==='en'?'Unlock':'确认解锁',
  mode:'password'
});

/* ==================== 22. v6.3 STATUS BAR, SHORTCUTS CHEATSHEET & TAB HOTKEYS ==================== */
/* ==================== 22. v6.3+ STATUS BAR, UNIVERSAL 3-MODE SWITCHER, BPLIST & MVENC ==================== */
function syncModeSegUi(){
  const seg=$('sbModeSeg');if(!seg)return;
  const en=document.documentElement.lang==='en';
  const cur=S.viewMode||'render';
  const labels=en?{render:'Preview',source:'Source',hex:'Hex'}:{render:'预览',source:'源码/结构',hex:'Hex'};
  seg.querySelectorAll('button[data-vmode]').forEach(b=>{
    const m=b.dataset.vmode;
    b.classList.toggle('on',m===cur);
    if(labels[m])b.textContent=labels[m];
  });
}
function updateStatusBar(){
  const sb=$('statusBar');if(!sb)return;
  if(!S.file){
    sb.classList.add('hidden');
    document.body.classList.remove('has-sb');
    const rp=$('readProg');if(rp){rp.classList.remove('show');rp.style.width='0%'}
    return;
  }
  sb.classList.remove('hidden');
  if($('sbFocus'))$('sbFocus').textContent=document.documentElement.lang==='en'?'Focus':'专注';
  syncModeSegUi();
  document.body.classList.add('has-sb');
  const ext=(extOf(S.file.name)||'FILE').toUpperCase();
  if($('sbType'))$('sbType').textContent=ext;
  const isEn=document.documentElement.lang==='en';
  if($('sbMeta')){
    $('sbMeta').innerHTML=`${esc(fmtSize(S.file.size))}${S.enc?' · '+esc(S.enc.toUpperCase()):''}${S.dirty?` · <span class="sb-dirty">${isEn?'Modified':'未保存修改'}</span>`:''}`;
    $('sbMeta').title=`${S.file.name} (${S.file.size.toLocaleString()} bytes)`;
  }
  if($('sbProg')){
    const tabInfo=S.tabs.length>1?`${isEn?'Tab':'标签'} ${S.activeTab+1}/${S.tabs.length}`:'';
    $('sbProg').textContent=tabInfo;
  }
}
$('sbHash')?.addEventListener('click',()=>$('hashBtn')?.click());
$('sbFocus')?.addEventListener('click',()=>$('aaFocus')?.click());
$('sbModeSeg')?.addEventListener('click',e=>{
  const btn=e.target.closest('button[data-vmode]');
  if(btn)switchUniversalViewMode(btn.dataset.vmode);
});


Object.assign(VP, {
  tabDotCls, setDocDirty, commitDocSave, syncBackBtn, trimTabBufCache, switchToTab, renderTabBar,
  registerTab, extractRawPreviewJpeg, toast, fastYield, copyTxt, mkUrl, clearUrls, observeResize,
  toOwnBuf, safeHref, isImeEvent, injectMailCsp, clampCanvasDims, normWheelPx, ensureTypedBlob,
  inferMediaBlob, supportsCanvas2dFilter, applyPixelFiltersFallback, dlBlob, dlText, wrapExportHtml,
  exportCanvasPng, getAppCssText, printHtml, exportViewAsPng, decodeText, stopSpeak, enableSpeak,
  isElemFullscreen, exitAnyFullscreen, toggleFullscreenCompat, setCenterToggle, setAction, crc32,
  buildZip, buildDocx, buildImagesPdf, freeCv, decodePsdToCanvas, convertImageFile, imgFileToJpgBytes,
  applyResolvedTheme, setTheme, setFs, closeMenus, resetToHome, setSideOpen, showSide, hideSide,
  loadDirList, renderDirTree, setHeader, mountTocSidebar, stepDownSource, clearFindMarks, runFind,
  jumpFind, openFind, closeFind, renderRecents, toggleFocusMode, openUnifiedDialog, askModalInput,
  askModalConfirm, syncModeSegUi, updateStatusBar, $, esc, fmtSize, extOf, stemOf, isImgName,
  S, isAudFile, isVidFile, isRawName, tickUI, Prog, BROWSER_ENG, MEDIA_MIME_MAP, CRC_TBL, xmlEsc,
  canvasBlob, RecDB
});
})();
