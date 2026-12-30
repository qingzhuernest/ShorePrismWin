/* ==========================================================================
   Preview · js/studios.js
   Interactive Studio Modals (PQC/.mvenc, Archive Queue, Batch Image, Diff, URL/Cam, Cmd+K)
   ========================================================================== */
(() => {
'use strict';
const VP = window.VP = window.VP || {};
const {
  $, I18N, Prog, S, closeMenus, copyTxt, decodeText, dlBlob, dlText, esc, fmtSize, isImeEvent,
  openAsText, openAsZip, openFind, renderBinaryDiff, renderTwoFileDiff, renderWebShortcut, setAction,
  setHeader, stemOf, switchToTab, switchUniversalViewMode, tickUI, toOwnBuf, toast, toggleFocusMode, trUi
} = VP;
const handleFiles = (...a) => VP.handleFiles?.(...a);
const isLikelyText = (...a) => VP.isLikelyText?.(...a);
const openFile = (...a) => VP.openFile?.(...a);

let hashReqSeq=0;
$('hashBtn').onclick=async()=>{
  if(!S.file){toast('请先打开一个文件');return}
  const reqId=++hashReqSeq,file=S.file;
  $('hashModal').classList.add('open');
  $('hashOut').textContent='正在读取文件头并计算校验和...';$('hashCmp').value='';$('hashRes').textContent='';
  let hexHead='';
  try{
    const h32=new Uint8Array(S.buf?S.buf.slice(0,32):await file.slice(0,32).arrayBuffer());
    hexHead=Array.from(h32,b=>b.toString(16).padStart(2,'0').toUpperCase()).join(' ');
  }catch{}
  const mtimeStr=file.lastModified?new Date(file.lastModified).toLocaleString():'—';
  const metaHtml=`<div><b>文件：</b>${esc(file.name)} · ${fmtSize(file.size)} (${file.size.toLocaleString()} B)</div><div style="color:var(--fg3);font-size:11.5px;margin-top:2px">修改时间：${esc(mtimeStr)} · MIME：${esc(file.type||'自动探测')}</div>${hexHead?`<div class="hex-head"><b>魔数头 (前 32B)：</b>${hexHead}</div>`:''}`;
  const bindCmp=(s256,s1='')=>{
    $('hashCmp').oninput=e=>{
      const v=e.target.value.trim().toLowerCase();
      if(!v){$('hashRes').textContent='';return}
      const ok=v===s256||(s1&&v===s1);
      $('hashRes').innerHTML=ok?'<span style="color:var(--ok);font-weight:600">✓ 校验通过：哈希完全一致</span>':'<span style="color:var(--err);font-weight:600">✗ 哈希值不一致</span>';
    };
    const cpBtn=$('hashCopy256');
    if(cpBtn)cpBtn.onclick=()=>copyTxt(s256,'已复制 SHA-256');
  };
  try{
    const useStreaming=(!crypto?.subtle)||(!S.buf&&file.size>64*1024*1024);
    if(useStreaming&&window.ProEngines?.hashFileStreaming){
      $('hashOut').innerHTML=metaHtml+`<div id="wHashSt" style="margin-top:8px;color:var(--accent)">正在后台流式计算 SHA-256 (0%)...</div>`;
      const s256=await window.ProEngines.hashFileStreaming(file,pct=>{if(reqId!==hashReqSeq)return;const el=$('wHashSt');if(el)el.textContent=`正在后台流式计算 SHA-256 (${pct}%)...`});
      if(reqId!==hashReqSeq)return;
      $('hashOut').innerHTML=metaHtml+`<div style="margin-top:8px;display:flex;align-items:center;justify-content:space-between;gap:8px"><b>SHA-256 (流式引擎)：</b><button class="btn sm sub" id="hashCopy256">复制</button></div><div style="margin-top:3px">${s256}</div>`;
      bindCmp(s256);
      return;
    }
    const ab=S.buf||await file.arrayBuffer();
    if(reqId!==hashReqSeq)return;
    const toHex=b=>[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('');
    const [h256,h1]=await Promise.all([crypto.subtle.digest('SHA-256',ab),crypto.subtle.digest('SHA-1',ab)]);
    if(reqId!==hashReqSeq)return;
    const s256=toHex(h256),s1=toHex(h1);
    $('hashOut').innerHTML=metaHtml+`<div style="margin-top:8px;display:flex;align-items:center;justify-content:space-between;gap:8px"><b>SHA-256：</b><button class="btn sm sub" id="hashCopy256">复制</button></div><div style="margin-top:3px">${s256}</div><div style="margin-top:6px"><b>SHA-1：</b><br>${s1}</div>`;
    bindCmp(s256,s1);
  }catch(e){if(reqId===hashReqSeq)$('hashOut').textContent='计算失败：'+e.message}
};
$('encGo').onclick=async()=>{
    const pwd=$('encPwd').value;if(!pwd){toast('请输入加密口令');return}
    if(S.file&&S.file.size>128*1024*1024){toast('文件超过 128 MB，请改用「抗量子加密」分块流式加密以防内存溢出');return}
    Prog.show('正在进行 AES-256-GCM 加密...',-1);await tickUI();
    try{
      const raw=new Uint8Array(await S.file.arrayBuffer());
      const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
      const km=await crypto.subtle.importKey('raw',new TextEncoder().encode(pwd),'PBKDF2',false,['deriveKey']);
      const key=await crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:100000,hash:'SHA-256'},km,{name:'AES-GCM',length:256},false,['encrypt']);
      const nameBytes=new TextEncoder().encode(S.file.name);
      const plain=new Uint8Array(2+nameBytes.length+raw.length);
      new DataView(plain.buffer).setUint16(0,nameBytes.length,false);
      plain.set(nameBytes,2);plain.set(raw,2+nameBytes.length);
      const ct=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},key,plain));
      const hdr=new TextEncoder().encode('MDVENC01');
      const out=new Uint8Array(8+16+12+ct.length);
      out.set(hdr,0);out.set(salt,8);out.set(iv,24);out.set(ct,36);
      dlBlob(new Blob([out],{type:'application/octet-stream'}),S.file.name+'.enc');
      $('hashModal').classList.remove('open');
    }catch(e){toast('加密失败：'+(e?.message||''))}finally{Prog.hide()}
  };
  $('b64Go').onclick=async()=>{
    if(S.file.size>10*1024*1024){toast('文件超过 10 MB，不建议直接复制 Base64');return}
    const r=new FileReader();
    r.onload=()=>copyTxt(String(r.result||''),'已复制 Base64 DataURL');
    r.readAsDataURL(S.file);
  };

/* Smart Paste (Button + Silent ⌘V) */
function sniffTextExt(txt){
  const t=txt.trim();
  if(/^https?:\/\/[^\s]+$/i.test(t))return'url';
  if(/^MIME-Version:/im.test(t)&&/Content-Type:\s*multipart\/related/i.test(t))return'mhtml';
  if(/^[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*$/.test(t))return'jwt';
  if(/^-----BEGIN [A-Z0-9 ]+-----/.test(t))return'pem';
  if(/^BEGIN:VCALENDAR/i.test(t))return'ics';
  if(/^BEGIN:VCARD/i.test(t))return'vcf';
  if(/^\{\\rtf/i.test(t))return'rtf';
  if((t.startsWith('{')||t.startsWith('['))&&(()=>{try{JSON.parse(t);return true}catch{return false}})())return'json';
  if(/^diff --git |^---\s.+\n\+\+\+\s/m.test(t))return'diff';
  if(/^<svg[\s>]/i.test(t))return'svg';
  if(/^<!doctype\s+html|^<html[\s>]/i.test(t))return'html';
  if(/^<\?xml\b|^<[a-zA-Z][\w:-]*[\s>]/.test(t)&&/<\/[a-zA-Z][\w:-]*>\s*$/.test(t))return'xml';
  if(/^From:\s.+\n(?:To|Subject|Date):/im.test(t))return'eml';
  const ls=t.split(/\r?\n/).filter(Boolean);
  if(ls.length>=2&&ls.slice(0,5).every(l=>l.includes('\t'))&&ls[0].split('\t').length>=2)return'tsv';
  if(ls.length>=2&&ls.slice(0,5).every(l=>l.includes(','))&&ls[0].split(',').length>=2&&!/^#{1,4}\s/.test(t))return'csv';
  if(/(^#{1,4}\s|\$\$|```|\[[^\]]+\]\([^)]+\))/m.test(t))return'md';
  return'txt';
}
/* Native Browser Screen & Audio Recorder */
if(!navigator.mediaDevices||typeof MediaRecorder==='undefined')$('recWrap')?.classList.add('hidden');
$('eRec')?.addEventListener('click',e=>{e.stopPropagation();const on=$('recMenu').classList.contains('open');closeMenus();if(!on)$('recMenu').classList.add('open')});
async function startCapture(kind){
  closeMenus();
  try{
    const stream=kind==='screen'
      ?await navigator.mediaDevices.getDisplayMedia({video:{frameRate:30},audio:true})
      :await navigator.mediaDevices.getUserMedia({audio:true});
    const mimes=kind==='screen'
      ?['video/mp4;codecs=avc1.42E01E,mp4a.40.2','video/mp4','video/webm;codecs=vp9,opus','video/webm;codecs=vp8,opus','video/webm']
      :['audio/webm;codecs=opus','audio/mp4','audio/webm','audio/ogg'];
    const mime=mimes.find(m=>MediaRecorder.isTypeSupported(m))||'';
    const ext=mime.includes('mp4')?(kind==='screen'?'mp4':'m4a'):mime.includes('ogg')?'ogg':'webm';
    const chunks=[],rec=new MediaRecorder(stream,mime?{mimeType:mime}:{});
    const t0=Date.now();let iv=0,done=false;
    const stopAll=()=>{
      if(done)return;done=true;clearInterval(iv);
      try{if(rec.state!=='inactive')rec.stop()}catch{}
      stream.getTracks().forEach(t=>t.stop());
    };
    S.tasks.push(stopAll);
    rec.ondataavailable=e=>{if(e.data&&e.data.size>0)chunks.push(e.data)};
    rec.onstop=()=>{
      clearInterval(iv);stream.getTracks().forEach(t=>t.stop());
      if(!chunks.length){$('homeBtn').click();return}
      const blob=new Blob(chunks,{type:mime||(kind==='screen'?'video/webm':'audio/webm')});
      const ts=new Date().toTimeString().slice(0,8).replace(/:/g,'');
      openFile(new File([blob],`${kind==='screen'?'录屏':'录音'}_${ts}.${ext}`,{type:blob.type}));
    };
    stream.getTracks()[0].onended=stopAll;
    setHeader(kind==='screen'?'正在录屏...':'正在录音...',false);
    $('view').innerHTML=`<div class="card" style="text-align:center;padding:42px 24px"><div style="font-size:28px;font-weight:600;font-variant-numeric:tabular-nums;margin-bottom:16px" id="recTm">00:00</div><button class="btn pri" id="recStop">停止并进入编辑</button></div>`;
    $('recStop').onclick=stopAll;
    setAction('停止录制',[{name:'停止',fn:stopAll}]);
    iv=setInterval(()=>{const sec=Math.floor((Date.now()-t0)/1000),el=$('recTm');if(el)el.textContent=String(Math.floor(sec/60)).padStart(2,'0')+':'+String(sec%60).padStart(2,'0')},250);
    rec.start(250);
  }catch(err){if(err?.name!=='AbortError'&&err?.name!=='NotAllowedError')toast('当前浏览器不支持此录制方式')}
}
if($('recScr'))$('recScr').onclick=()=>startCapture('screen');
if($('recAud'))$('recAud').onclick=()=>startCapture('audio');

$('ePaste').onclick=async()=>{
  try{
    if(navigator.clipboard?.read){
      const items=await navigator.clipboard.read();
      for(const it of items){
        const imgType=it.types.find(t=>t.startsWith('image/'));
        if(imgType){const b=await it.getType(imgType);openFile(new File([b],'剪贴板图片.'+imgType.split('/')[1],{type:imgType}));return}
      }
    }
    const txt=await navigator.clipboard?.readText?.();
    if(txt&&txt.trim()){const ext=sniffTextExt(txt);openFile(new File([txt],'剪贴板.'+ext,{type:'text/plain'}));return}
  }catch{}
  $('pasteModal').classList.add('open');$('pasteTxt').focus();
};
$('pasteGo').onclick=()=>{
  const txt=$('pasteTxt').value;if(!txt.trim())return;
  $('pasteModal').classList.remove('open');$('pasteTxt').value='';
  openFile(new File([txt],'粘贴内容.'+sniffTextExt(txt),{type:'text/plain'}));
};
document.addEventListener('paste',e=>{
  if(e.target?.matches?.('input,textarea,[contenteditable]'))return;
  const cd=e.clipboardData;if(!cd)return;
  const fs=[...(cd.files||[])];
  if(fs.length){e.preventDefault();handleFiles(fs);return}
  const txt=cd.getData('text/plain');
  if(txt&&txt.trim()){e.preventDefault();openFile(new File([txt],'剪贴板.'+sniffTextExt(txt),{type:'text/plain'}))}
});


/* ==================== 14. NEW OPEN METHODS: URL / CAMERA / NEW BLANK DOC ==================== */
let _activeUrlAbort=null;
async function openFromUrl(rawUrl){
  const url=(rawUrl||'').trim();
  if(!/^https?:\/\//i.test(url)){$('urlErr').textContent='请输入以 http:// 或 https:// 开头的完整链接';return}
  $('urlErr').textContent='';
  if(_activeUrlAbort){try{_activeUrlAbort.abort()}catch{}}
  const ac=new AbortController();
  _activeUrlAbort=ac;
  Prog.show('正在连接远程文件...',-1,()=>ac.abort());
  try{
    const res=await fetch(url,{signal:ac.signal});
    if(!res.ok)throw new Error(`HTTP ${res.status} ${res.statusText}`);
    const total=+(res.headers.get('content-length')||0);
    const ct=(res.headers.get('content-type')||'').split(';')[0].trim();
    let blob;
    if(res.body&&typeof res.body.getReader==='function'){
      const reader=res.body.getReader(),chunks=[];
      let loaded=0,lastPct=-1;
      while(true){
        const {done,value}=await reader.read();
        if(done)break;
        chunks.push(value);
        loaded+=value.byteLength;
        if(total>0){
          const pct=Math.min(99,Math.round((loaded/total)*100));
          if(pct!==lastPct){lastPct=pct;Prog.update(`正在下载 ${fmtSize(loaded)} / ${fmtSize(total)} (${pct}%)...`,pct)}
        }else{
          Prog.update(`正在下载 ${fmtSize(loaded)}...`,-1);
        }
      }
      blob=new Blob(chunks,{type:ct||''});
    }else{
      blob=await res.blob();
    }
    const u=new URL(url);
    let fname=decodeURIComponent((u.pathname.split('/').pop()||'').trim())||'remote_file';
    if(!fname.includes('.')){
      const map={'application/pdf':'pdf','image/png':'png','image/jpeg':'jpg','image/webp':'webp','text/markdown':'md','text/plain':'txt','application/json':'json','text/csv':'csv','text/html':'html'};
      if(map[ct])fname+='.'+map[ct];
    }
    const f=new File([blob],fname,{type:blob.type||ct||''});
    Prog.hide();
    $('urlModal')?.classList.remove('open');
    openFile(f,null,fname);
  }catch(err){
    Prog.hide();
    if(err?.name==='AbortError'){toast('已取消远程下载');return}
    const msg=err?.message||'请求失败';
    if(/failed to fetch|cors|networkerror|load failed/i.test(msg)){
      $('urlModal')?.classList.remove('open');
      let host='网页链接';try{host=new URL(url).hostname||host}catch{}
      setHeader(host,false);
      renderWebShortcut(`[InternetShortcut]\nURL=${url}`,'url',host+'.url');
      toast('目标站点限制跨域直读，已切换网页直达与沙盒预览模式');
      return;
    }
    if($('urlErr'))$('urlErr').textContent='获取失败：'+msg+'（若目标站点禁止浏览器跨域 CORS，请先下载到本地再拖入）';
    else toast('远程链接打开失败：'+msg);
  }finally{
    if(_activeUrlAbort===ac)_activeUrlAbort=null;
  }
}
$('eUrl')?.addEventListener('click',()=>{closeMenus();$('urlErr').textContent='';$('urlModal').classList.add('open');$('urlIn').focus()});
$('urlGo')?.addEventListener('click',()=>openFromUrl($('urlIn').value));
$('urlIn')?.addEventListener('keydown',e=>{if(isImeEvent(e))return;if(e.key==='Enter')openFromUrl($('urlIn').value)});

/* New Blank Document */
$('eNew')?.addEventListener('click',e=>{e.stopPropagation();const on=$('newMenu').classList.contains('open');closeMenus();if(!on)$('newMenu').classList.add('open')});
document.querySelectorAll('#newMenu [data-new]').forEach(btn=>btn.onclick=()=>{
  closeMenus();
  const kind=btn.dataset.new;
  const presets={
    md:{name:'新建笔记.md',body:'# 未命名文档\n\n在此开始编写 Markdown，右侧实时同步预览，支持数学公式 $E=mc^2$ 与导出 PDF / Word。\n'},
    txt:{name:'新建文档.txt',body:''},
    csv:{name:'新建表格.csv',body:'项目,数值,备注\n示例A,120,正常\n示例B,260,完成\n'},
    js:{name:'新建脚本.js',body:'// 在此编写代码\nconsole.log("Hello");\n'}
  };
  const p=presets[kind]||presets.txt;
  const f=new File([p.body],p.name,{type:'text/plain;charset=utf-8'});
  openFile(f,new TextEncoder().encode(p.body).buffer,p.name).then(()=>{
    requestAnimationFrame(()=>{
      if(kind==='md'){
        const splitBtn=[...document.querySelectorAll('#barCenter .seg button')].find(b=>b.textContent.trim()==='双栏');
        if(splitBtn)splitBtn.click();
        $('mdEdTa')?.focus();
      }else if(kind==='txt'||kind==='js'){
        $('cEdit')?.click();
        $('cEdTa')?.focus();
      }
    });
  });
});

/* Camera Photo Capture */
let camStream=null,camFacing='environment';
function stopCam(){if(camStream){camStream.getTracks().forEach(t=>t.stop());camStream=null}if($('camVid'))$('camVid').srcObject=null}
async function openCam(){
  closeMenus();stopCam();
  $('camErr').textContent='';$('camModal').classList.add('open');
  try{
    camStream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:camFacing},width:{ideal:1920},height:{ideal:1080}},audio:false});
    $('camVid').srcObject=camStream;
  }catch(e){
    $('camErr').textContent='无法启动摄像头：'+(e?.message||'请检查浏览器相机权限');
  }
}
$('recCam')?.addEventListener('click',openCam);
$('camCloseBtn')?.addEventListener('click',stopCam);
$('camModal')?.addEventListener('click',e=>{if(e.target===$('camModal'))stopCam()});
$('camFlip')?.addEventListener('click',()=>{camFacing=camFacing==='environment'?'user':'environment';openCam()});
$('camSnap')?.addEventListener('click',()=>{
  const v=$('camVid');if(!v||!v.videoWidth){toast('摄像头画面尚未就绪');return}
  const cv=document.createElement('canvas');cv.width=v.videoWidth;cv.height=v.videoHeight;
  cv.getContext('2d').drawImage(v,0,0);
  cv.toBlob(blob=>{
    stopCam();$('camModal').classList.remove('open');
    if(!blob)return;
    const ts=new Date().toISOString().replace(/[:.T]/g,'-').slice(0,19);
    const f=new File([blob],`拍照_${ts}.png`,{type:'image/png'});
    openFile(f);
  },'image/png');
});

/* Auto-open ?url=... query parameter on load */
(()=>{
  const qUrl=new URLSearchParams(location.search).get('url');
  if(qUrl&&/^https?:\/\//i.test(qUrl))setTimeout(()=>openFromUrl(qUrl),150);
})();



/* Quick Codec & QR Generator inside #hashModal */
$('cUrlEnc')?.addEventListener('click',()=>{const el=$('codecIn');if(el.value){el.value=encodeURIComponent(el.value);copyTxt(el.value,'已 URL 编码并复制')}});
$('cUrlDec')?.addEventListener('click',()=>{const el=$('codecIn');if(el.value){try{el.value=decodeURIComponent(el.value);copyTxt(el.value,'已 URL 解码并复制')}catch{toast('URL 解码失败')}}});
$('cB64Enc')?.addEventListener('click',()=>{const el=$('codecIn');if(el.value){const bytes=new TextEncoder().encode(el.value);let bin='';bytes.forEach(b=>bin+=String.fromCharCode(b));el.value=btoa(bin);copyTxt(el.value,'已 Base64 编码并复制')}});
$('cB64Dec')?.addEventListener('click',()=>{const el=$('codecIn');if(el.value){try{const bin=atob(el.value.trim()),bytes=Uint8Array.from(bin,c=>c.charCodeAt(0));el.value=new TextDecoder().decode(bytes);copyTxt(el.value,'已 Base64 解码并复制')}catch{toast('Base64 解码失败')}}});
$('cQrGen')?.addEventListener('click',async()=>{
  const v=($('codecIn')?.value||'').trim()||location.href;
  if(!window.ProEngines?.generateQrDataUrl){toast('二维码引擎未就绪');return}
  try{
    const url=await window.ProEngines.generateQrDataUrl(v,Prog);
    $('qrOut').innerHTML=`<img src="${url}" width="180" height="180" alt="QR"><button class="btn sm sub" id="qrDlBtn">下载二维码 PNG</button>`;
    $('qrDlBtn').onclick=()=>{const a=document.createElement('a');a.href=url;a.download='qrcode.png';a.click()};
  }catch(e){Prog.hide();toast('生成二维码失败：'+(e?.message||''))}
});



/* Two-File Diff Workbench Modal */
let _diffSlotA=null,_diffSlotB=null;
function ensureDiffModal(){
  let m=$('diffModal');if(m)return m;
  m=document.createElement('div');m.id='diffModal';m.className='modal-bg';
  m.innerHTML=`<div class="modal studio-modal" style="max-width:740px;width:94vw">
    <div class="modal-hd"><span>双文件 / 文本差异对比 (Diff)</span><button class="btn sm" id="diffClose">关闭</button></div>
    <div class="diff-pick-grid">
      <div class="diff-slot" id="diffDropA">
        <div class="diff-slot-hd"><b>原文件 A（旧）</b><div class="vbar-g"><button class="btn sm sub" id="diffPickA">选文件</button><button class="btn sm sub" id="diffCurA" title="载入当前打开的文件">用当前</button></div></div>
        <div class="diff-slot-info" id="diffInfoA">点击「选文件」或拖入文件，也可直接在下方粘贴文本</div>
        <textarea id="diffTaA" class="diff-ta" placeholder="或直接在此粘贴/输入左侧文本..."></textarea>
        <input type="file" id="diffInA" class="hidden">
      </div>
      <div class="diff-slot" id="diffDropB">
        <div class="diff-slot-hd"><b>新文件 B（新）</b><div class="vbar-g"><button class="btn sm sub" id="diffPickB">选文件</button><button class="btn sm sub" id="diffCurB" title="载入当前打开的文件">用当前</button></div></div>
        <div class="diff-slot-info" id="diffInfoB">点击「选文件」或拖入文件，也可直接在下方粘贴文本</div>
        <textarea id="diffTaB" class="diff-ta" placeholder="或直接在此粘贴/输入右侧文本..."></textarea>
        <input type="file" id="diffInB" class="hidden">
      </div>
    </div>
    <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-top:14px">
      <div class="vbar-g">
        <button class="btn sm sub" id="diffMultiBtn">一次多选 2 个文件</button>
        <button class="btn sm sub" id="diffSwapModal">交换 A ↔ B</button>
        <button class="btn sm sub" id="diffClearModal">清空</button>
        <input type="file" id="diffInMulti" multiple class="hidden">
      </div>
      <button class="btn pri" id="diffRunBtn">开始对比</button>
    </div>
  </div>`;
  document.body.appendChild(m);
  const close=()=>m.classList.remove('open');
  $('diffClose').onclick=close;
  m.addEventListener('click',e=>{if(e.target===m)close()});

  const setSlot=async(side,file)=>{
    if(!file)return;
    const buf=await file.arrayBuffer();
    const u8=new Uint8Array(buf);
    const isTxt=isLikelyText(u8);
    const obj={name:file.name,u8,isTxt,text:isTxt?decodeText(u8):''};
    if(side==='A'){_diffSlotA=obj;$('diffInfoA').innerHTML=`<b>${esc(file.name)}</b> · ${fmtSize(file.size)}${isTxt?'':' · 二进制'}`;$('diffTaA').value=isTxt?obj.text.slice(0,50000):'[二进制文件，将自动使用 SHA-256 与字节偏移比对]';$('diffTaA').readOnly=!isTxt}
    else{_diffSlotB=obj;$('diffInfoB').innerHTML=`<b>${esc(file.name)}</b> · ${fmtSize(file.size)}${isTxt?'':' · 二进制'}`;$('diffTaB').value=isTxt?obj.text.slice(0,50000):'[二进制文件，将自动使用 SHA-256 与字节偏移比对]';$('diffTaB').readOnly=!isTxt}
  };
  const bindSlot=(side)=>{
    const drop=$('diffDrop'+side),inp=$('diffIn'+side),pick=$('diffPick'+side),cur=$('diffCur'+side),ta=$('diffTa'+side);
    pick.onclick=()=>inp.click();
    inp.onchange=async()=>{const f=inp.files?.[0];inp.value='';if(f)await setSlot(side,f)};
    cur.onclick=async()=>{if(!S.file){toast('当前没有打开的文件');return}await setSlot(side,S.file)};
    ta.oninput=()=>{if(side==='A'){_diffSlotA=null;$('diffInfoA').textContent='手动输入文本 A'}else{_diffSlotB=null;$('diffInfoB').textContent='手动输入文本 B'}};
    drop.ondragover=e=>{e.preventDefault();drop.classList.add('drag')};
    drop.ondragleave=()=>drop.classList.remove('drag');
    drop.ondrop=async e=>{e.preventDefault();drop.classList.remove('drag');const f=e.dataTransfer?.files?.[0];if(f)await setSlot(side,f)};
  };
  bindSlot('A');bindSlot('B');

  $('diffMultiBtn').onclick=()=>$('diffInMulti').click();
  $('diffInMulti').onchange=async()=>{
    const fs=[...($('diffInMulti').files||[])];$('diffInMulti').value='';
    if(fs.length<2){toast('请在文件框中按住 ⌘/Ctrl 选择 2 个文件，或分别点左右「选文件」');return}
    await setSlot('A',fs[0]);await setSlot('B',fs[1]);
  };
  $('diffSwapModal').onclick=()=>{
    const tmp=_diffSlotA;_diffSlotA=_diffSlotB;_diffSlotB=tmp;
    const tA=$('diffTaA').value,iA=$('diffInfoA').innerHTML,rA=$('diffTaA').readOnly;
    $('diffTaA').value=$('diffTaB').value;$('diffInfoA').innerHTML=$('diffInfoB').innerHTML;$('diffTaA').readOnly=$('diffTaB').readOnly;
    $('diffTaB').value=tA;$('diffInfoB').innerHTML=iA;$('diffTaB').readOnly=rA;
  };
  $('diffClearModal').onclick=()=>{
    _diffSlotA=_diffSlotB=null;
    $('diffTaA').value='';$('diffTaB').value='';$('diffTaA').readOnly=false;$('diffTaB').readOnly=false;
    $('diffInfoA').textContent='点击「选文件」或拖入文件，也可直接在下方粘贴文本';
    $('diffInfoB').textContent='点击「选文件」或拖入文件，也可直接在下方粘贴文本';
  };
  $('diffRunBtn').onclick=async()=>{
    const hasA=_diffSlotA||$('diffTaA').value.length>0;
    const hasB=_diffSlotB||$('diffTaB').value.length>0;
    if(!hasA||!hasB){toast('请先为左侧 A 和右侧 B 各自选择文件或粘贴文本');return}
    close();
    if((_diffSlotA&&!_diffSlotA.isTxt)||(_diffSlotB&&!_diffSlotB.isTxt)){
      const u1=_diffSlotA?_diffSlotA.u8:new TextEncoder().encode($('diffTaA').value);
      const u2=_diffSlotB?_diffSlotB.u8:new TextEncoder().encode($('diffTaB').value);
      await renderBinaryDiff(_diffSlotA?.name||'文本 A',u1,_diffSlotB?.name||'文本 B',u2);
      return;
    }
    const n1=_diffSlotA?.name||'文本 A',t1=_diffSlotA?_diffSlotA.text:$('diffTaA').value;
    const n2=_diffSlotB?.name||'文本 B',t2=_diffSlotB?_diffSlotB.text:$('diffTaB').value;
    await renderTwoFileDiff(n1,t1,n2,t2);
  };
  return m;
}
function syncDiffModalLang(){
  const m=$('diffModal');if(!m)return;
  const en=document.documentElement.lang==='en';
  const q=s=>m.querySelector(s);
  if(q('.modal-hd span'))q('.modal-hd span').textContent=en?'Two-File & Text Diff':'双文件 / 文本差异对比 (Diff)';
  if($('diffClose'))$('diffClose').textContent=en?'Close':'关闭';
  const bs=m.querySelectorAll('.diff-slot-hd b');
  if(bs[0])bs[0].textContent=en?'Original A (Old)':'原文件 A（旧）';
  if(bs[1])bs[1].textContent=en?'Modified B (New)':'新文件 B（新）';
  if($('diffPickA'))$('diffPickA').textContent=en?'Choose':'选文件';
  if($('diffPickB'))$('diffPickB').textContent=en?'Choose':'选文件';
  if($('diffCurA'))$('diffCurA').textContent=en?'Current':'用当前';
  if($('diffCurB'))$('diffCurB').textContent=en?'Current':'用当前';
  if(!_diffSlotA&&$('diffInfoA'))$('diffInfoA').textContent=en?'Choose or drop a file, or paste text below':'点击「选文件」或拖入文件，也可直接在下方粘贴文本';
  if(!_diffSlotB&&$('diffInfoB'))$('diffInfoB').textContent=en?'Choose or drop a file, or paste text below':'点击「选文件」或拖入文件，也可直接在下方粘贴文本';
  if($('diffTaA'))$('diffTaA').placeholder=en?'Or paste / type left text here...':'或直接在此粘贴/输入左侧文本...';
  if($('diffTaB'))$('diffTaB').placeholder=en?'Or paste / type right text here...':'或直接在此粘贴/输入右侧文本...';
  if($('diffMultiBtn'))$('diffMultiBtn').textContent=en?'Pick 2 Files Together':'一次多选 2 个文件';
  if($('diffSwapModal'))$('diffSwapModal').textContent=en?'Swap A ↔ B':'交换 A ↔ B';
  if($('diffClearModal'))$('diffClearModal').textContent=en?'Clear':'清空';
  if($('diffRunBtn'))$('diffRunBtn').textContent=en?'Compare':'开始对比';
}
function pickTwoFilesForDiff(){
  closeMenus();
  const m=ensureDiffModal();
  syncDiffModalLang();
  m.classList.add('open');
}
$('newDiff')?.addEventListener('click',pickTwoFilesForDiff);


/* Global Command Palette (⌘K) */
let cmdIdx=0,cmdFiltered=[];
function getCmdItems(){
  const list=[
    {label:'打开本地文件',kbd:(/Mac|iPhone|iPad/i.test(navigator.platform||'')?'⌘':'Ctrl+')+'O',fn:()=>$('fileIn').click()},
    {label:'打开本地文件夹',kbd:'',fn:()=>$('dirIn').click()},
    {label:'双文件差异对比 (Diff)',kbd:'Diff',fn:pickTwoFilesForDiff},
    {label:'从远程 URL 链接打开',kbd:'URL',fn:()=>$('eUrl').click()},
    {label:'新建 Markdown 笔记',kbd:'.md',fn:()=>document.querySelector('#newMenu [data-new="md"]')?.click()},
    {label:'新建空白表格 (CSV)',kbd:'.csv',fn:()=>document.querySelector('#newMenu [data-new="csv"]')?.click()},
    {label:'新建代码片段',kbd:'.js',fn:()=>document.querySelector('#newMenu [data-new="js"]')?.click()},
    {label:'摄像头拍照（支持 OCR / 扫码）',kbd:'Cam',fn:openCam},
    {label:'录制屏幕',kbd:'Rec',fn:()=>startCapture('screen')},
    {label:'录制声音',kbd:'Rec',fn:()=>startCapture('audio')},
    {label:'抗量子加密 (ML-KEM / X-Wing)',kbd:'PQC',fn:()=>openPqModal('gen')},
    {label:'抗量子数字签名 / 验签 (ML-DSA)',kbd:'Sign',fn:()=>openPqModal('sign')},
    {label:'多任务压缩与打包工作台',kbd:'Zip/Tar',fn:()=>$('archModal').classList.add('open')},
    {label:'批量图片转换流水线 (WebP / JPG / 限体积)',kbd:'Batch',fn:()=>$('batchModal').classList.add('open')},
    {label:'切换专注阅读模式',kbd:'Focus',fn:()=>toggleFocusMode()},
    {label:'页内查找高亮',kbd:(/Mac|iPhone|iPad/i.test(navigator.platform||'')?'⌘':'Ctrl+')+'F',fn:()=>{if(S.file)openFind();else toast('请先打开文件')}},
    {label:'切换原生渲染预览视图',kbd:(/Mac|iPhone|iPad/i.test(navigator.platform||'')?'⌘':'Ctrl+')+'1',fn:()=>switchUniversalViewMode('render')},
    {label:'切换源码或包结构检视',kbd:(/Mac|iPhone|iPad/i.test(navigator.platform||'')?'⌘':'Ctrl+')+'2',fn:()=>switchUniversalViewMode('source')},
    {label:'以 Hex 十六进制检视当前文件',kbd:(/Mac|iPhone|iPad/i.test(navigator.platform||'')?'⌘':'Ctrl+')+'3',fn:()=>switchUniversalViewMode('hex')},
    {label:'ShorePrism 抗量子保险箱 (.mvenc)',kbd:'MVENC',fn:()=>openPqModal('mvenc')},
    {label:'强制作为 ZIP 解包当前文件',kbd:'ZIP',fn:openAsZip},
    {label:'强制以纯文本查看当前文件',kbd:'TXT',fn:openAsText},
    {label:'安全哈希 / AES 加密 / 编解码 / 二维码',kbd:'Tool',fn:()=>$('hashBtn')?.click()},
    {label:'切换亮色主题',kbd:'Theme',fn:()=>document.querySelector('#themeSeg [data-t="light"]')?.click()},
    {label:'切换纸张护眼主题',kbd:'Theme',fn:()=>document.querySelector('#themeSeg [data-t="paper"]')?.click()},
    {label:'切换暗色主题',kbd:'Theme',fn:()=>document.querySelector('#themeSeg [data-t="dark"]')?.click()},
    {label:'返回主页',kbd:'Home',fn:()=>$('homeBtn').click()}
  ];
  if(Array.isArray(S.tabs)&&S.tabs.length){
    S.tabs.forEach((t,i)=>list.unshift({label:`切换标签：${t.dirty?'● ':''}${t.file?.name||t.path||'未命名'}`,kbd:`Alt+${i+1}`,fn:()=>switchToTab(i)}));
  }
  return list;
}
function renderCmdList(q=''){
  const kw=q.trim().toLowerCase();
  const isEn=document.documentElement.lang==='en';
  const kbdZh={'Diff':'对比','Cam':'拍照','Rec':'录制','PQC':'抗量子','Sign':'签名','Zip/Tar':'打包','Batch':'批处理','Focus':'专注','MVENC':'保险箱','Tool':'工具','Theme':'主题','Home':'首页','Tab':'标签'};
  cmdFiltered=getCmdItems().map(it=>{
    const dispLabel=isEn?(trUi(it.label)||it.label):it.label.replace(' (Diff)','');
    const dispKbd=(!isEn&&kbdZh[it.kbd])?kbdZh[it.kbd]:it.kbd;
    return {...it, dispLabel, dispKbd};
  }).filter(it=>!kw||it.label.toLowerCase().includes(kw)||it.dispLabel.toLowerCase().includes(kw)||it.kbd.toLowerCase().includes(kw)||it.dispKbd.toLowerCase().includes(kw));
  cmdIdx=0;
  const box=$('cmdList');if(!box)return;
  box.innerHTML=cmdFiltered.length
    ?cmdFiltered.map((it,i)=>`<button class="cmd-item${i===0?' act':''}" data-ci="${i}"><span>${esc(it.dispLabel)}</span>${it.dispKbd?`<span class="cmd-kbd">${esc(it.dispKbd)}</span>`:''}</button>`).join('')
    :`<div style="padding:14px;text-align:center;color:var(--fg3);font-size:13px">${isEn?'No matching commands':'无匹配命令'}</div>`;
  if(!box._cmdDelegated){
    box._cmdDelegated=true;
    box.addEventListener('click',e=>{
      const b=e.target.closest('[data-ci]');if(!b)return;
      const it=cmdFiltered[+b.dataset.ci];
      $('cmdModal').classList.remove('open');
      if(it)it.fn();
    });
  }
}
function openCmdPalette(){
  closeMenus();
  $('cmdModal').classList.add('open');
  $('cmdIn').value='';
  renderCmdList('');
  setTimeout(()=>$('cmdIn').focus(),20);
}
$('aaCmd')?.addEventListener('click',openCmdPalette);
$('cmdIn')?.addEventListener('input',e=>renderCmdList(e.target.value));
$('cmdIn')?.addEventListener('keydown',e=>{
  if(isImeEvent(e)||!cmdFiltered.length)return;
  if(e.key==='ArrowDown'){e.preventDefault();cmdIdx=(cmdIdx+1)%cmdFiltered.length}
  else if(e.key==='ArrowUp'){e.preventDefault();cmdIdx=(cmdIdx-1+cmdFiltered.length)%cmdFiltered.length}
  else if(e.key==='Enter'){e.preventDefault();const it=cmdFiltered[cmdIdx];$('cmdModal').classList.remove('open');if(it)it.fn();return}
  else return;
  $('cmdList').querySelectorAll('.cmd-item').forEach((el,i)=>el.classList.toggle('act',i===cmdIdx));
  $('cmdList').querySelector('.cmd-item.act')?.scrollIntoView({block:'nearest'});
});



let pqEncSelectedFile=null,pqDecSelectedFile=null;
function setPqTab(tab){
  $('pqTabs')?.querySelectorAll('button').forEach(b=>b.classList.toggle('on',b.dataset.pqtab===tab));
  $('pqPaneGen')?.classList.toggle('hidden',tab!=='gen');
  $('pqPaneEnc')?.classList.toggle('hidden',tab!=='enc');
  $('pqPaneDec')?.classList.toggle('hidden',tab!=='dec');
  $('pqPaneSign')?.classList.toggle('hidden',tab!=='sign');
  $('pqPaneMvenc')?.classList.toggle('hidden',tab!=='mvenc');
}
function openPqModal(tab='gen'){
  if(S.file){
    if(/\.mvenc$/i.test(S.file.name)){mvTargetFiles=[S.file];if(typeof paintMvBenchUi==='function')paintMvBenchUi();if(tab==='gen')tab='mvenc'}
    else if(/\.pqenc$/i.test(S.file.name)){pqDecSelectedFile=S.file;if($('pqDecFileName'))$('pqDecFileName').textContent=`${S.file.name} (${fmtSize(S.file.size)})`}
    else{
      pqEncSelectedFile=S.file;if($('pqEncFileName'))$('pqEncFileName').textContent=`${S.file.name} (${fmtSize(S.file.size)})`;
      if(!mvTargetFiles.length){mvTargetFiles=[S.file];if(typeof paintMvBenchUi==='function')paintMvBenchUi()}
    }
  }
  setPqTab(tab);
  $('pqModal')?.classList.add('open');
}
$('pqTabs')?.querySelectorAll('button').forEach(b=>b.onclick=()=>setPqTab(b.dataset.pqtab));
$('pqGenBtn').onclick=async()=>{
  if(!window.ProEngines?.generatePqKeypair){toast('抗量子引擎未就绪');return}
  try{
    const kp=await window.ProEngines.generatePqKeypair($('pqAlgoSel').value,Prog);
    const kPwd=$('pqKeyPwd')?.value||'';
    $('pqGenPub').value=kp.publicKeyPem;
    $('pqGenSec').value=kPwd&&window.ProEngines?.protectPqKeyPem?await window.ProEngines.protectPqKeyPem(kp.secretKeyPem,kPwd):kp.secretKeyPem;
    toast(`已生成 ${kp.label} 密钥对（公钥 ${kp.publicKeyBytes}B · 私钥 ${kp.secretKeyBytes}B）`);
  }catch(e){Prog.hide();toast('密钥生成失败：'+(e?.message||''))}
};
$('pqCopyPub').onclick=()=>{if($('pqGenPub').value)copyTxt($('pqGenPub').value,'已复制抗量子公钥');else toast('请先生成密钥对')};
$('pqCopySec').onclick=()=>{if($('pqGenSec').value)copyTxt($('pqGenSec').value,'已复制抗量子私钥（请妥善保管）');else toast('请先生成密钥对')};
$('pqDlPub').onclick=()=>{if($('pqGenPub').value)dlText($('pqGenPub').value,`${$('pqAlgoSel').value}_public.pqpub`);else toast('请先生成密钥对')};
$('pqDlSec').onclick=()=>{if($('pqGenSec').value)dlText($('pqGenSec').value,`${$('pqAlgoSel').value}_secret.pqkey`);else toast('请先生成密钥对')};
$('pqUseKeys').onclick=()=>{
  if(!$('pqGenPub').value){toast('请先生成密钥对');return}
  $('pqEncPubIn').value=$('pqGenPub').value;
  $('pqDecSecIn').value=$('pqGenSec').value;
  setPqTab('enc');
  toast('已自动填入加密公钥与解密私钥');
};
$('pqPickEncFile').onclick=()=>$('pqEncFileIn').click();
$('pqEncFileIn').onchange=e=>{
  const f=e.target.files?.[0];e.target.value='';
  if(f){pqEncSelectedFile=f;$('pqEncFileName').textContent=`${f.name} (${fmtSize(f.size)})`}
};
$('pqUseCurEnc').onclick=()=>{
  if(!S.file){toast('当前没有已打开的文件');return}
  pqEncSelectedFile=S.file;$('pqEncFileName').textContent=`${S.file.name} (${fmtSize(S.file.size)})`;
};
$('pqImportPubBtn').onclick=()=>$('pqImportPubIn').click();
$('pqImportPubIn').onchange=async e=>{const f=e.target.files?.[0];e.target.value='';if(f)$('pqEncPubIn').value=await f.text()};
if(typeof window.showSaveFilePicker==='function'&&$('pqDoEncDiskBtn'))$('pqDoEncDiskBtn').classList.remove('hidden');
const runPqModalEnc=async toDisk=>{
  if(!pqEncSelectedFile){toast('请先选择要加密的文件');return}
  const pub=$('pqEncPubIn').value.trim();
  if(!pub){toast('请先粘贴或导入接收方抗量子公钥');return}
  let writable=null;
  if(toDisk){
    try{const h=await window.showSaveFilePicker({suggestedName:pqEncSelectedFile.name+'.pqenc'});writable=await h.createWritable()}catch{return}
  }
  try{
    const res=await window.ProEngines.pqEncryptFile(pqEncSelectedFile,pub,Prog,writable);
    if(res.directSaved)toast(`已使用 ${res.algoLabel} 分块流式加密并直存磁盘`);
    else{dlBlob(res.blob,res.filename);toast(`已使用 ${res.algoLabel} 加密并导出 ${res.filename}`)}
  }catch(e){Prog.hide();toast('抗量子加密失败：'+(e?.message||''))}
};
$('pqDoEncBtn').onclick=()=>runPqModalEnc(false);
if($('pqDoEncDiskBtn'))$('pqDoEncDiskBtn').onclick=()=>runPqModalEnc(true);
$('pqPickDecFile').onclick=()=>$('pqDecFileIn').click();
$('pqDecFileIn').onchange=e=>{
  const f=e.target.files?.[0];e.target.value='';
  if(f){pqDecSelectedFile=f;$('pqDecFileName').textContent=`${f.name} (${fmtSize(f.size)})`}
};
$('pqUseCurDec').onclick=()=>{
  if(!S.file){toast('当前没有已打开的文件');return}
  pqDecSelectedFile=S.file;$('pqDecFileName').textContent=`${S.file.name} (${fmtSize(S.file.size)})`;
};
$('pqImportSecBtn').onclick=()=>$('pqImportSecIn').click();
$('pqImportSecIn').onchange=async e=>{const f=e.target.files?.[0];e.target.value='';if(f)$('pqDecSecIn').value=await f.text()};
$('pqDoDecBtn').onclick=async()=>{
  if(!pqDecSelectedFile){toast('请先选择 .pqenc 文件');return}
  const sec=$('pqDecSecIn').value.trim();
  if(!sec){toast('请先粘贴或导入你的抗量子私钥');return}
  try{
    const res=await window.ProEngines.pqDecryptFile(pqDecSelectedFile,sec,Prog);
    $('pqModal').classList.remove('open');
    toast(`抗量子解密成功（${res.algoLabel}），正在打开 ${res.name}`);
    const outFile=res.blob?new File([res.blob],res.name,{type:res.type||'application/octet-stream'}):new File([res.bytes],res.name,{type:res.type||'application/octet-stream'});
    openFile(outFile,res.bytes?toOwnBuf(res.bytes):null,'',false);
  }catch(e){Prog.hide();toast('抗量子解密失败：'+(e?.message||''))}
};

// Multi-Platform Multi-Task Archive & Compression Queue
const isMobileDevice=/Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
const archState={
  staged:[],
  tasks:[],
  running:0,
  maxConc:isMobileDevice?1:Math.min(2,Math.max(1,Math.floor((navigator.hardwareConcurrency||4)/2))),
  nextId:1
};
if($('archConcSel'))$('archConcSel').value=String(archState.maxConc);
if($('archPlatformBadge'))$('archPlatformBadge').textContent=isMobileDevice?'移动端防溢模式':'桌面端多任务并行';
$('archConcSel').onchange=e=>{archState.maxConc=Math.max(1,Math.min(3,+e.target.value||1));pumpArchQueue()};
$('archFmtSel').onchange=e=>{$('archLvlSel').style.display=e.target.value==='zip-deflate'?'':'none'};

function updateStagedUi(){
  const n=archState.staged.length;
  if(!n){$('archStagedInfo').textContent='尚未添加文件（可多次点击叠加文件或文件夹）';return}
  const sz=archState.staged.reduce((s,f)=>s+(f.size||0),0);
  $('archStagedInfo').textContent=`已选 ${n} 个文件 · 总计 ${fmtSize(sz)}（${archState.staged.slice(0,3).map(f=>f.name).join('、')}${n>3?' 等':''}）`;
  if($('archDirectChk')&&sz>=200*1024*1024)$('archDirectChk').checked=true;
  if(!$('archOutName').value.trim()){
    const first=archState.staged[0];
    const relRoot=first.webkitRelativePath?first.webkitRelativePath.split('/')[0]:stemOf(first.name);
    $('archOutName').value=n===1?stemOf(first.name):(relRoot||'archive');
  }
}
$('archAddFilesBtn').onclick=()=>$('archFilesIn').click();
$('archAddDirBtn').onclick=()=>$('archDirIn').click();
$('archFilesIn').onchange=e=>{if(e.target.files?.length){archState.staged.push(...e.target.files);updateStagedUi()}e.target.value=''};
$('archDirIn').onchange=e=>{if(e.target.files?.length){archState.staged.push(...e.target.files);updateStagedUi()}e.target.value=''};
$('archAddCurBtn').onclick=()=>{if(!S.file){toast('当前没有已打开的文件');return}archState.staged.push(S.file);updateStagedUi()};
$('archClearStagedBtn').onclick=()=>{archState.staged=[];$('archOutName').value='';updateStagedUi()};

const ARCH_FMT_LABEL={'zip-deflate':'ZIP 压缩','zip-store':'ZIP 不压缩打包','tar':'TAR 不压缩归档','tar.gz':'TAR.GZ 压缩','gz':'GZIP 单文件'};
function renderArchQueue(){
  const box=$('archQueueList');if(!box)return;
  if(!archState.tasks.length){
    box.innerHTML='<div style="text-align:center;padding:18px;font-size:12.5px;color:var(--fg3)">暂无压缩/打包任务 · 在上方选好文件即可连续添加多个任务同时处理</div>';
    return;
  }
  box.innerHTML=archState.tasks.map(t=>{
    const stCls=t.status==='done'?'ok':t.status==='running'?'run':t.status==='error'?'err':'';
    const stTxt=t.status==='done'?'已完成':t.status==='running'?`处理中 ${t.pct}%`:t.status==='error'?'失败':'排队中';
    const ratioTxt=t.result?(t.format==='zip-store'||t.format==='tar'?'仅存储无损':(t.result.ratio>=0?`节省 ${t.result.ratio.toFixed(1)}%`:`+${Math.abs(t.result.ratio).toFixed(1)}%`)):'';
    const metaTxt=t.status==='done'&&t.result?`${fmtSize(t.result.inputBytes)} → ${fmtSize(t.result.outputBytes)} · ${ratioTxt}`:t.status==='error'?esc(t.error||'处理失败'):`${t.files.length} 个文件 · ${fmtSize(t.inputBytes)}`;
    return `<div class="arch-task" data-tid="${t.id}">
      <div class="arch-task-top">
        <span class="arch-task-name">${esc(t.result?.filename||t.name)}</span>
        <div style="display:flex;align-items:center;gap:6px">
          <span class="arch-pill">${esc(ARCH_FMT_LABEL[t.format]||t.format)}</span>
          <span class="arch-pill ${stCls}">${stTxt}</span>
        </div>
      </div>
      <div class="arch-bar"><i style="width:${t.pct}%"></i></div>
      <div class="arch-meta">
        <span>${metaTxt}</span>
        <div style="display:flex;gap:6px">
          ${t.status==='done'&&t.result?(t.result.directSaved?'<span class="arch-pill ok">已直写磁盘</span>':`<button class="btn sm pri" data-adl="${t.id}">下载</button><button class="btn sm sub" data-aopen="${t.id}">预览</button>`):''}
          ${t.status!=='running'?`<button class="btn sm sub" data-arm="${t.id}">移除</button>`:''}
        </div>
      </div>
    </div>`;
  }).join('');
  box.querySelectorAll('[data-adl]').forEach(b=>b.onclick=()=>{const t=archState.tasks.find(x=>x.id===+b.dataset.adl);if(t?.result)dlBlob(t.result.blob,t.result.filename)});
  box.querySelectorAll('[data-aopen]').forEach(b=>b.onclick=async()=>{
    const t=archState.tasks.find(x=>x.id===+b.dataset.aopen);
    if(t?.result){$('archModal').classList.remove('open');const f=new File([t.result.blob],t.result.filename,{type:t.result.blob.type});const pre=t.result.blob.size<=25*1024*1024?await t.result.blob.arrayBuffer():null;openFile(f,pre,'',false)}
  });
  box.querySelectorAll('[data-arm]').forEach(b=>b.onclick=()=>{archState.tasks=archState.tasks.filter(x=>x.id!==+b.dataset.arm);renderArchQueue()});
}

function pumpArchQueue(){
  while(archState.running<archState.maxConc){
    const next=archState.tasks.find(t=>t.status==='queued');
    if(!next)break;
    next.status='running';archState.running++;renderArchQueue();
    (async()=>{
      try{
        const res=await window.ProEngines.createArchiveBlob(next.files,{format:next.format,level:next.level,name:next.name,filterJunk:next.filterJunk,writableStream:next.writableStream},pct=>{
          next.pct=pct;
          const card=$('archQueueList')?.querySelector(`[data-tid="${next.id}"]`);
          if(card){
            const bar=card.querySelector('.arch-bar i');if(bar)bar.style.width=pct+'%';
            const pill=card.querySelector('.arch-pill.run');if(pill)pill.textContent=`处理中 ${pct}%`;
          }
        });
        next.result=res;next.pct=100;next.status='done';
      }catch(err){
        next.status='error';next.error=err?.message||'打包失败';
      }finally{
        archState.running--;renderArchQueue();pumpArchQueue();
      }
    })();
  }
}

if(typeof window.showSaveFilePicker==='function'&&$('archDirectWrap'))$('archDirectWrap').classList.remove('hidden');
$('archEnqueueBtn').onclick=async()=>{
  if(!archState.staged.length){toast('请先选择文件或文件夹');return}
  if(!window.ProEngines?.createArchiveBlob){toast('打包引擎未就绪');return}
  const fmt=$('archFmtSel').value;
  if(fmt==='gz'&&archState.staged.length>1){toast('GZIP 仅支持单文件，多文件请选 TAR.GZ 或 ZIP');return}
  const files=archState.staged.slice();
  const filterJunk=$('archCleanJunkChk')?!!$('archCleanJunkChk').checked:true;
  const inputBytes=files.reduce((s,f)=>s+(f.size||0),0);
  const name=($('archOutName').value||'').trim()||`archive_${archState.nextId}`;
  let writableStream=null;
  if($('archDirectChk')?.checked&&typeof window.showSaveFilePicker==='function'){
    const extMap={'zip-deflate':'.zip','zip-store':'.zip','tar':'.tar','tar.gz':'.tar.gz','gz':'.gz'};
    const sug=name.endsWith(extMap[fmt])?name:(fmt==='gz'?files[0].name+'.gz':name+extMap[fmt]);
    try{const h=await window.showSaveFilePicker({suggestedName:sug});writableStream=await h.createWritable()}catch{return}
  }
  archState.tasks.unshift({id:archState.nextId++,name,format:fmt,level:+$('archLvlSel').value||6,filterJunk,files,inputBytes,writableStream,pct:0,status:'queued',result:null,error:''});
  archState.staged=[];$('archOutName').value='';updateStagedUi();
  renderArchQueue();pumpArchQueue();
};
$('archClearDoneBtn').onclick=()=>{archState.tasks=archState.tasks.filter(t=>t.status==='running'||t.status==='queued');renderArchQueue()};

// Wire Top Bar Pills & Home Bento Cards
if($('topGuideBtn'))$('topGuideBtn').onclick=()=>$('guideModal')?.classList.add('open');
if($('guideOpenFile'))$('guideOpenFile').onclick=()=>{$('guideModal')?.classList.remove('open');$('fileIn')?.click()};
if($('topCmdBtn'))$('topCmdBtn').onclick=()=>openCmdPalette();
if($('qPdfBtn'))$('qPdfBtn').onclick=()=>$('pdfQuickIn')?.click();
if($('pdfQuickIn'))$('pdfQuickIn').onchange=e=>{const f=e.target.files?.[0];e.target.value='';if(f)openFile(f)};
if($('qImgBtn'))$('qImgBtn').onclick=()=>$('batchModal')?.classList.add('open');
if($('qPqBtn'))$('qPqBtn').onclick=()=>openPqModal('gen');
if($('qArchBtn'))$('qArchBtn').onclick=()=>$('archModal').classList.add('open');
if($('topKbd')&&!/Mac|iPhone|iPad/i.test(navigator.platform||''))$('topKbd').textContent='Ctrl+K';

/* ==================== 20. V6.0 ML-DSA SIGNATURES, BATCH CONVERT, ARCHIVE DROP & BILINGUAL I18N ==================== */
let pqSignTargetFile=null;
$('pqSignGenBtn').onclick=async()=>{
  if(!window.ProEngines?.generatePqSignKeypair){toast('签名引擎未就绪');return}
  try{
    const kp=await window.ProEngines.generatePqSignKeypair($('pqSignAlgoSel').value,$('pqSignPwd')?.value||'',Prog);
    $('pqSignPub').value=kp.publicKeyPem;$('pqSignSec').value=kp.secretKeyPem;
    toast(`已生成 ${kp.label} 签名密钥对`);
  }catch(e){Prog.hide();toast('签名密钥生成失败：'+(e?.message||''))}
};
$('pqSignCopyPub').onclick=()=>{if($('pqSignPub').value)copyTxt($('pqSignPub').value,'已复制签名公钥')};
$('pqSignCopySec').onclick=()=>{if($('pqSignSec').value)copyTxt($('pqSignSec').value,'已复制签名私钥')};
$('pqSignDlPub').onclick=()=>{if($('pqSignPub').value)dlText($('pqSignPub').value,$('pqSignAlgoSel').value+'_sign.pqsignpub')};
$('pqSignDlSec').onclick=()=>{if($('pqSignSec').value)dlText($('pqSignSec').value,$('pqSignAlgoSel').value+'_sign.pqsignkey')};
$('pqSignImpPub').onclick=()=>$('pqSignImpPubIn').click();
$('pqSignImpPubIn').onchange=async e=>{const f=e.target.files?.[0];e.target.value='';if(f)$('pqSignPub').value=await f.text()};
$('pqSignImpSec').onclick=()=>$('pqSignImpSecIn').click();
$('pqSignImpSecIn').onchange=async e=>{const f=e.target.files?.[0];e.target.value='';if(f)$('pqSignSec').value=await f.text()};
$('pqSignPickFile').onclick=()=>$('pqSignFileIn').click();
$('pqSignFileIn').onchange=e=>{const f=e.target.files?.[0];e.target.value='';if(f){pqSignTargetFile=f;$('pqSignFileName').textContent=`${f.name} (${fmtSize(f.size)})`}};
$('pqSignUseCur').onclick=()=>{if(!S.file){toast('当前没有打开的文件');return}pqSignTargetFile=S.file;$('pqSignFileName').textContent=`${S.file.name} (${fmtSize(S.file.size)})`};
$('pqDoSignBtn').onclick=async()=>{
  const f=pqSignTargetFile||S.file;if(!f){toast('请先选择目标文件');return}
  const sec=$('pqSignSec').value.trim();if(!sec){toast('请先生成或导入签名私钥');return}
  try{
    const res=await window.ProEngines.pqSignFile(f,sec,Prog);
    dlText(res.json,res.filename,'application/json');
    $('pqVerifyOut').innerHTML=`<span style="color:var(--ok);font-weight:600">✓ 已生成 ${esc(res.label)} 签名并导出 ${esc(res.filename)}</span><br><span style="font-family:var(--mono);font-size:11px;color:var(--fg2)">SHA-256: ${res.sha256}</span>`;
  }catch(e){Prog.hide();toast('签名失败：'+(e?.message||''))}
};
$('pqDoVerifyBtn').onclick=()=>$('pqVerifySigIn').click();
$('pqVerifySigIn').onchange=async e=>{
  const sigFile=e.target.files?.[0];e.target.value='';if(!sigFile)return;
  const f=pqSignTargetFile||S.file;if(!f){toast('请先选择待验证的目标文件');return}
  const pub=$('pqSignPub').value.trim();if(!pub){toast('请先粘贴或导入签名公钥 (.pqsignpub)');return}
  try{
    const res=await window.ProEngines.pqVerifyFile(f,await sigFile.text(),pub,Prog);
    $('pqVerifyOut').innerHTML=res.valid
      ?`<span style="color:var(--ok);font-weight:600">✓ 抗量子验签通过 (${esc(res.label)}) · 文件未被修改，签名与该公钥匹配</span><br><span style="font-size:11.5px;color:var(--fg2)">签署时间：${esc(res.signedAt||'')} · SHA-256 匹配</span>`
      :`<span style="color:var(--err);font-weight:600">✗ 验签失败：${res.hashMatch?'签名无效或公钥不匹配':'文件已被篡改（SHA-256 不一致）'}</span>`;
  }catch(err){Prog.hide();$('pqVerifyOut').innerHTML=`<span style="color:var(--err)">✗ ${esc(err?.message||'验签失败')}</span>`}
};

// Drag-and-drop directly onto #archModal
const archBox=$('archModal')?.querySelector('.modal');
if(archBox){
  archBox.addEventListener('dragover',e=>{e.preventDefault();e.stopPropagation();archBox.classList.add('arch-drop-active')});
  archBox.addEventListener('dragleave',()=>archBox.classList.remove('arch-drop-active'));
  archBox.addEventListener('drop',e=>{
    e.preventDefault();e.stopPropagation();archBox.classList.remove('arch-drop-active');
    const fs=[...(e.dataTransfer?.files||[])];
    if(fs.length){archState.staged.push(...fs);updateStagedUi();toast(`已拖入 ${fs.length} 个文件到打包队列`)}
  });
}

// Batch Image Converter (#batchModal)
let batchFiles=[];
if($('aaBatch'))$('aaBatch').onclick=()=>{closeMenus();$('batchModal').classList.add('open')};
if(typeof window.showDirectoryPicker==='function'&&$('batchRunDirBtn'))$('batchRunDirBtn').classList.remove('hidden');
$('batchPickBtn').onclick=()=>$('batchFilesIn').click();
$('batchFilesIn').onchange=e=>{
  batchFiles=[...(e.target.files||[])];e.target.value='';
  const tot=batchFiles.reduce((s,f)=>s+f.size,0);
  $('batchInfo').textContent=batchFiles.length?`已选 ${batchFiles.length} 张图片 · 共 ${fmtSize(tot)}`:'尚未选择图片';
};
const runBatchImgs=async toDir=>{
  if(!batchFiles.length){toast('请先选择图片');return}
  let saveDir=null;
  if(toDir){try{saveDir=await window.showDirectoryPicker({mode:'readwrite'})}catch{return}}
  $('batchProgTxt').textContent='正在初始化批量转换...';
  try{
    const res=await window.ProEngines.batchConvertImages(batchFiles,{
      mime:$('batchFmt').value,
      maxWidth:+$('batchMaxW').value||0,
      maxKb:+$('batchMaxKb').value||0,
      saveDir
    },(done,tot,fn)=>{$('batchProgTxt').textContent=`正在转换 ${done} / ${tot}：${fn}`});
    if(res.directSaved){$('batchProgTxt').textContent=`✓ 已将 ${res.count} 张图片直接保存到目标文件夹`;toast(`批量转换完成：${res.count} 张`)}
    else{dlBlob(res.blob,res.filename);$('batchProgTxt').textContent=`✓ 已转换 ${res.count} 张并导出 ${res.filename}`;toast(`批量转换完成：${res.filename}`)}
  }catch(err){$('batchProgTxt').textContent='✗ '+(err?.message||'转换失败')}
};
$('batchRunZipBtn').onclick=()=>runBatchImgs(false);
if($('batchRunDirBtn'))$('batchRunDirBtn').onclick=()=>runBatchImgs(true);


let mvTargetFiles=[],mvKeyFiles=[];
function paintMvBenchUi(){
  if($('mvFilesInfo')){
    if(!mvTargetFiles.length)$('mvFilesInfo').textContent='未选择文件';
    else{
      const sz=mvTargetFiles.reduce((s,f)=>s+(f.size||0),0);
      $('mvFilesInfo').textContent=mvTargetFiles.length===1?`${mvTargetFiles[0].name} (${fmtSize(sz)})`:`已选 ${mvTargetFiles.length} 个文件 · 共 ${fmtSize(sz)} (将自动打包)`;
    }
  }
  if($('mvKfInfo'))$('mvKfInfo').textContent=mvKeyFiles.length?`已添加 ${mvKeyFiles.length} 个密钥文件（顺序无关）`:'未添加密钥文件';
  if($('mvKfList')){
    $('mvKfList').innerHTML=mvKeyFiles.map((f,i)=>`<span class="kf-chip">${esc(f.name)} (${fmtSize(f.size)})<button type="button" data-krm="${i}">×</button></span>`).join('');
    $('mvKfList').querySelectorAll('[data-krm]').forEach(b=>b.onclick=()=>{mvKeyFiles.splice(+b.dataset.krm,1);paintMvBenchUi()});
  }
}
if($('mvPickFiles'))$('mvPickFiles').onclick=()=>$('mvFilesIn').click();
if($('mvFilesIn'))$('mvFilesIn').onchange=e=>{if(e.target.files?.length){mvTargetFiles=Array.from(e.target.files);paintMvBenchUi()}e.target.value=''};
if($('mvUseCur'))$('mvUseCur').onclick=()=>{if(!S.file){toast('当前没有已打开的文件');return}mvTargetFiles=[S.file];paintMvBenchUi()};
if($('mvAddKfBtn'))$('mvAddKfBtn').onclick=()=>$('mvKfIn').click();
if($('mvClearKfBtn'))$('mvClearKfBtn').onclick=()=>{mvKeyFiles=[];paintMvBenchUi()};
if($('mvKfIn'))$('mvKfIn').onchange=e=>{if(e.target.files?.length){mvKeyFiles.push(...e.target.files);paintMvBenchUi()}e.target.value=''};
if($('mvDoEncBtn'))$('mvDoEncBtn').onclick=async()=>{
  if(!mvTargetFiles.length){toast('请先选择待加密的文件');return}
  try{
    const res=await window.ProEngines.mvencEncrypt(mvTargetFiles,{
      passphrase:$('mvPassIn')?.value||'',
      keyfiles:mvKeyFiles,
      suiteId:+($('mvSuiteSel')?.value||0),
      Prog
    });
    dlBlob(res.blob,res.filename);
    toast(`已使用 ${res.suiteBadge} 加密并导出 ${res.filename}`);
  }catch(e){Prog.hide();toast('加密失败：'+(e?.message||''))}
};
if($('mvDoDecBtn'))$('mvDoDecBtn').onclick=async()=>{
  const f=mvTargetFiles[0]||(S.file&&/\.mvenc$/i.test(S.file.name)?S.file:null);
  if(!f){toast('请先选择一个 .mvenc 容器文件');return}
  try{
    const res=await window.ProEngines.mvencDecrypt(f,{
      passphrase:$('mvPassIn')?.value||'',
      keyfiles:mvKeyFiles,
      Prog
    });
    $('pqModal')?.classList.remove('open');
    toast(`解密成功 (${res.suiteBadge})，正在打开 ${res.name}`);
    openFile(new File([res.blob],res.name,{type:res.isBundleArchive?'application/zip':'application/octet-stream'}),null,res.name,false);
  }catch(e){Prog.hide();toast('解密失败：'+(e?.message||''))}
};

function openKbdModal(){
  closeMenus();
  const isEn=document.documentElement.lang==='en';
  const isMac=/Mac|iPhone|iPad|iPod/i.test(navigator.platform||navigator.userAgent||'');
  const M=isMac?'⌘':'Ctrl+';
  const A=isMac?'⌥':'Alt+';
  if($('kbdModalTitle')){$('kbdModalTitle').dataset.zhOrig='快捷键速查';$('kbdModalTitle').textContent=isEn?'Keyboard Shortcuts':'快捷键速查';}
  const rows=isEn?[
    ['Preview / Source / Hex',M+'1 / '+M+'2 / '+M+'3'],['Command Palette',M+'K'],['Open File',M+'O'],['Find in Page',M+'F'],
    ['Save Edits',M+'S'],['Undo Edit',M+'Z'],['Switch Tab 1–9',A+'1..9'],['Prev / Next File',A+'← / →'],
    ['Prev / Next Image','← / →'],['File Hash & Inspector','Status bar'],['Focus Mode / Close','Esc'],['Shortcuts Cheatsheet','?']
  ]:[
    ['预览 / 源码结构 / Hex',M+'1 / '+M+'2 / '+M+'3'],['全局命令面板',M+'K'],['打开本地文件',M+'O'],['页内查找',M+'F'],
    ['保存当前编辑',M+'S'],['撤销编辑',M+'Z'],['切换第 1–9 个标签',A+'1..9'],['上 / 下一个文件',A+'← / →'],
    ['上 / 下一张图片','← / →'],['文件校验与魔数头','底部状态栏'],['退出专注 / 关闭弹窗','Esc'],['快捷键速查','?']
  ];
  const grid=$('kbdGrid');
  if(grid)grid.innerHTML=rows.map(([l,k])=>`<div class="kbd-row"><span>${esc(l)}</span><span class="kbd-chip">${esc(k)}</span></div>`).join('');
  $('kbdModal')?.classList.add('open');
}
$('aaKbd')?.addEventListener('click',openKbdModal);
$('sbKbd')?.addEventListener('click',openKbdModal);


Object.assign(VP, {
  sniffTextExt, startCapture, openFromUrl, stopCam, openCam, ensureDiffModal, syncDiffModalLang,
  pickTwoFilesForDiff, getCmdItems, renderCmdList, openCmdPalette, setPqTab, openPqModal, updateStagedUi,
  renderArchQueue, pumpArchQueue, paintMvBenchUi, openKbdModal, runPqModalEnc, isMobileDevice,
  archState, ARCH_FMT_LABEL, archBox, runBatchImgs
});
})();
