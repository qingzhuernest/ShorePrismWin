/* ==========================================================================
   Preview · js/viewers-text.js
   Prose, Markdown + MathML, Academic, Code/Outline, Web DOM & Diff Viewers
   ========================================================================== */
(() => {
'use strict';
const VP = window.VP = window.VP || {};
const {
  $, Prog, S, buildDocx, clearUrls, commitDocSave, copyTxt, decodeText, dlBlob, dlText, enableSpeak,
  esc, exportViewAsPng, extOf, fmtSize, hideSide, mkUrl, mountTocSidebar, printHtml, safeHref,
  setAction, setCenterToggle, setDocDirty, setHeader, stemOf, stopSpeak, toast, wrapExportHtml
} = VP;
const openFile = (...a) => VP.openFile?.(...a);
const pickTwoFilesForDiff = (...a) => VP.pickTwoFilesForDiff?.(...a);

async function renderBinaryDiff(n1,u1,n2,u2){
  const openId=++S.openSeq;
  clearUrls();S.file=null;S.stack=[];if(S.sideMode==='toc')hideSide();
  setHeader(`${n1} ↔ ${n2} (二进制)`,true);
  const shaHex=async u=>{
    if(!crypto?.subtle)return '不可用';
    const h=await crypto.subtle.digest('SHA-256',u);
    return [...new Uint8Array(h)].map(x=>x.toString(16).padStart(2,'0')).join('');
  };
  const [h1,h2]=await Promise.all([shaHex(u1),shaHex(u2)]);
  if(openId!==S.openSeq)return;
  const minLen=Math.min(u1.length,u2.length);
  let firstDiff=-1;
  for(let i=0;i<minLen;i++){if(u1[i]!==u2[i]){firstDiff=i;break}}
  if(firstDiff<0&&u1.length!==u2.length)firstDiff=minLen;
  const same=firstDiff<0;
  const hexSlice=(u,off)=>{
    const s=Math.max(0,off-8),e=Math.min(u.length,s+32);
    return [...u.subarray(s,e)].map((b,idx)=>`<span class="${s+idx===off?'bdiff-hi':''}">${b.toString(16).padStart(2,'0')}</span>`).join(' ');
  };
  setAction('操作',[
    {name:'重新选择对比文件',fn:pickTwoFilesForDiff},
    {name:'复制比对报告',fn:()=>copyTxt(`File A: ${n1} (${u1.length} B, SHA-256: ${h1})\nFile B: ${n2} (${u2.length} B, SHA-256: ${h2})\nResult: ${same?'IDENTICAL':'DIFF at byte '+firstDiff}`)}
  ]);
  $('view').innerHTML=`<div class="vbar"><div class="vbar-g"><span>二进制文件对比 · ${same?'<b style="color:var(--ok)">✓ 完全一致</b>':`<b style="color:var(--err)">存在差异（首个差异字节: 0x${firstDiff.toString(16).toUpperCase()} / #${firstDiff.toLocaleString()}）</b>`}</span></div><div class="vbar-g"><button class="btn sm sub" id="bdRepick">重新选文件</button></div></div>
  <div class="card"><div class="meta-grid">
    <div class="meta-row"><span class="meta-k">文件 A</span><span class="meta-v"><b>${esc(n1)}</b> · ${fmtSize(u1.length)} (${u1.length.toLocaleString()} B)<br><code>SHA-256: ${h1}</code></span></div>
    <div class="meta-row"><span class="meta-k">文件 B</span><span class="meta-v"><b>${esc(n2)}</b> · ${fmtSize(u2.length)} (${u2.length.toLocaleString()} B)<br><code>SHA-256: ${h2}</code></span></div>
    <div class="meta-row"><span class="meta-k">大小差异</span><span class="meta-v">${u2.length-u1.length===0?'0 B（长度相同）':`${u2.length>u1.length?'+':''}${(u2.length-u1.length).toLocaleString()} B`}</span></div>
    ${same?'':`<div class="meta-row"><span class="meta-k">首个差异附近 (A)</span><span class="meta-v"><code>${hexSlice(u1,firstDiff)}</code></span></div><div class="meta-row"><span class="meta-k">首个差异附近 (B)</span><span class="meta-v"><code>${hexSlice(u2,firstDiff)}</code></span></div>`}
  </div></div>`;
  if($('bdRepick'))$('bdRepick').onclick=pickTwoFilesForDiff;
}

async function renderTwoFileDiff(n1,t1,n2,t2){
  const openId=++S.openSeq;
  clearUrls();S.file=null;S.stack=[];if(S.sideMode==='toc')hideSide();
  setHeader(`${n1} ↔ ${n2}`,true);
  let onlyChanges=false,ignoreWs=false,viewMode='unified';
  const compute=async()=>{
    const s1=ignoreWs?t1.replace(/[ \t]+$/gm,''):t1;
    const s2=ignoreWs?t2.replace(/[ \t]+$/gm,''):t2;
    let res=null;
    if(window.ProEngines?.computeMyersDiff){
      if(s1.length+s2.length>120000)Prog.show('正在后台执行 Myers O(ND) 差异分析...',-1);
      try{res=await window.ProEngines.computeMyersDiff(s1,s2)}catch{res=null}finally{Prog.hide()}
    }
    if(openId!==S.openSeq)return null;
    if(!res||!Array.isArray(res.rows)){
      const a=s1.replace(/\r\n?/g,'\n').split('\n'),b=s2.replace(/\r\n?/g,'\n').split('\n');
      const rows=[],mx=Math.max(a.length,b.length);let addC=0,delC=0;
      for(let i=0;i<mx;i++){if(a[i]===b[i])rows.push([' ',a[i]??'']);else{if(i<a.length){rows.push(['-',a[i]]);delC++}if(i<b.length){rows.push(['+',b[i]]);addC++}}}
      res={rows,addC,delC,a,b};
    }
    return res;
  };
  let curRes=await compute();
  if(!curRes||openId!==S.openSeq)return;

  const setExportActions=()=>{
    setAction('导出差异',[
      {name:'重新选择文件',fn:pickTwoFilesForDiff},
      {name:'交换 A ↔ B',fn:()=>renderTwoFileDiff(n2,t2,n1,t1)},
      {name:'复制 Unified Diff',fn:()=>copyTxt(curRes.rows.map(r=>r[0]+' '+r[1]).join('\n'))},
      {name:'保存 .diff 文件',sub:'.diff',fn:()=>dlText(curRes.rows.map(r=>r[0]+' '+r[1]).join('\n'),`${stemOf(n1)}_vs_${stemOf(n2)}.diff`)}
    ]);
  };
  setExportActions();

  const buildSidePairs=rows=>{
    const pairs=[];let i=0,lnA=1,lnB=1;
    while(i<rows.length){
      const r=rows[i];
      if(r[0]===' '){pairs.push({la:lnA++,ta:r[1],ca:'',lb:lnB++,tb:r[1],cb:''});i++}
      else{
        const dels=[],adds=[];
        while(i<rows.length&&rows[i][0]==='-'){dels.push({ln:lnA++,t:rows[i][1]});i++}
        while(i<rows.length&&rows[i][0]==='+'){adds.push({ln:lnB++,t:rows[i][1]});i++}
        const m=Math.max(dels.length,adds.length);
        for(let k=0;k<m;k++)pairs.push({
          la:dels[k]?dels[k].ln:'',ta:dels[k]?dels[k].t:'',ca:dels[k]?'d-del':'d-pad',
          lb:adds[k]?adds[k].ln:'',tb:adds[k]?adds[k].t:'',cb:adds[k]?'d-add':'d-pad'
        });
      }
    }
    return pairs;
  };

  const show=idx=>{
    const {rows,addC,delC,a,b}=curRes;
    if(idx===0){
      const same=addC===0&&delC===0;
      const dispRows=onlyChanges?rows.filter(r=>r[0]!==' '):rows;
      $('view').innerHTML=`<div class="vbar"><div class="vbar-g"><span>${same?'<b style="color:var(--ok)">✓ 两份文件内容完全一致</b>':`Myers 差异 · 新增 <b style="color:var(--ok)">+${addC.toLocaleString()}</b> 行 · 删除 <b style="color:var(--err)">−${delC.toLocaleString()}</b> 行`} · 共 ${rows.length.toLocaleString()} 行</span></div><div class="vbar-g"><button class="btn sm sub${viewMode==='unified'?' on':''}" id="dUni">统一视图</button><button class="btn sm sub${viewMode==='split'?' on':''}" id="dSpl">左右并排</button><button class="btn sm sub${onlyChanges?' on':''}" id="dOnly">仅看差异</button><button class="btn sm sub${ignoreWs?' on':''}" id="dWs">忽略行尾空白</button><button class="btn sm sub" id="dSwap">交换</button><button class="btn sm sub" id="dRepick">重选</button></div></div><div id="diffHost"></div>`;
      $('dUni').onclick=()=>{viewMode='unified';show(0)};
      $('dSpl').onclick=()=>{viewMode='split';show(0)};
      $('dOnly').onclick=()=>{onlyChanges=!onlyChanges;show(0)};
      $('dWs').onclick=async()=>{ignoreWs=!ignoreWs;curRes=await compute()||curRes;show(0)};
      $('dSwap').onclick=()=>renderTwoFileDiff(n2,t2,n1,t1);
      $('dRepick').onclick=pickTwoFilesForDiff;
      if(onlyChanges&&!dispRows.length){
        $('diffHost').innerHTML='<div class="card" style="text-align:center;padding:28px;color:var(--fg2)">两份文件没有差异行。</div>';
        return;
      }
      if(viewMode==='split'){
        const pairs=buildSidePairs(rows);
        const dp=onlyChanges?pairs.filter(p=>p.ca||p.cb):pairs;
        mountVirtualLines($('diffHost'),dp.length,i=>{
          const p=dp[i];
          return `<div class="diff-split-row"><div class="ds-cell ${p.ca}"><span class="cl-n">${p.la}</span><span class="cl-t">${esc(p.ta)}</span></div><div class="ds-cell ${p.cb}"><span class="cl-n">${p.lb}</span><span class="cl-t">${esc(p.tb)}</span></div></div>`;
        },22);
      }else{
        mountVirtualLines($('diffHost'),dispRows.length,i=>{
          const r=dispRows[i],cls=r[0]==='+'?'d-add':r[0]==='-'?'d-del':'';
          return`<div class="cl ${cls}"><span class="cl-n">${i+1}</span><span class="cl-t">${esc(r[0]+' '+r[1])}</span></div>`;
        },22);
      }
    }else{
      const arr=idx===1?a:b,ext=extOf(idx===1?n1:n2);
      $('view').innerHTML=`<div id="diffSrcHost"></div>`;
      mountVirtualLines($('diffSrcHost'),arr.length,i=>`<div class="cl"><span class="cl-n">${i+1}</span><span class="cl-t">${hiCodeCached(arr[i],ext)}</span></div>`,22);
    }
  };
  setCenterToggle(['差异',n1.slice(0,14),n2.slice(0,14)],0,show);show(0);
}

/* ==================== 1. MARKDOWN + MATHML ==================== */
const GREEK={alpha:'α',beta:'β',gamma:'γ',delta:'δ',epsilon:'ε',varepsilon:'ε',zeta:'ζ',eta:'η',theta:'θ',vartheta:'ϑ',iota:'ι',kappa:'κ',lambda:'λ',mu:'μ',nu:'ν',xi:'ξ',pi:'π',rho:'ρ',sigma:'σ',tau:'τ',upsilon:'υ',phi:'φ',varphi:'ϕ',chi:'χ',psi:'ψ',omega:'ω',Gamma:'Γ',Delta:'Δ',Theta:'Θ',Lambda:'Λ',Xi:'Ξ',Pi:'Π',Sigma:'Σ',Phi:'Φ',Psi:'Ψ',Omega:'Ω',infty:'∞',partial:'∂',nabla:'∇',pm:'±',mp:'∓',times:'×',div:'÷',cdot:'·',cdots:'⋯',ldots:'…',dots:'…',leq:'≤',le:'≤',geq:'≥',ge:'≥',neq:'≠',ne:'≠',approx:'≈',equiv:'≡',sim:'∼',propto:'∝',in:'∈',notin:'∉',subset:'⊂',subseteq:'⊆',supset:'⊃',supseteq:'⊇',cup:'∪',cap:'∩',emptyset:'∅',forall:'∀',exists:'∃',neg:'¬',land:'∧',lor:'∨',to:'→',rightarrow:'→',leftarrow:'←',leftrightarrow:'↔',Rightarrow:'⇒',Leftarrow:'⇐',Leftrightarrow:'⇔',mapsto:'↦',circ:'∘',deg:'°',angle:'∠',perp:'⊥',parallel:'∥',therefore:'∴',because:'∵',hbar:'ℏ',ell:'ℓ',quad:'\u2001',qquad:'\u2001\u2001',',':'\u2009',';':'\u2005','!':''};
const BIGOP={sum:'∑',prod:'∏',int:'∫',iint:'∬',iiint:'∭',oint:'∮',bigcup:'⋃',bigcap:'⋂',lim:'lim',max:'max',min:'min',sup:'sup',inf:'inf',sin:'sin',cos:'cos',tan:'tan',log:'log',ln:'ln',exp:'exp',det:'det',arg:'arg'};
const BB={R:'ℝ',N:'ℕ',Z:'ℤ',Q:'ℚ',C:'ℂ',E:'𝔼',P:'ℙ',F:'𝔽',H:'ℍ'};

function texToMml(src,display){
  let i=0,s=src.trim();
  const peek=()=>s[i]||'',eof=()=>i>=s.length,skip=()=>{while(!eof()&&/\s/.test(s[i]))i++};
  function readGrp(){
    skip();if(eof())return'';
    if(s[i]==='{'){let d=1,st=++i;while(!eof()&&d){if(s[i]==='\\')i+=2;else{if(s[i]==='{')d++;else if(s[i]==='}')d--;i++}}return s.slice(st,i-1)}
    if(s[i]==='\\'){const st=i++;if(/[a-zA-Z]/.test(peek()))while(/[a-zA-Z]/.test(peek()))i++;else i++;return s.slice(st,i)}
    return s[i++];
  }
  function parseSeq(stop){
    let out='';
    while(!eof()){
      skip();if(eof()||(stop&&s.startsWith(stop,i)))break;
      let atom=parseAtom();if(!atom)break;
      let sub=null,sup=null;
      for(let k=0;k<2;k++){skip();if(s[i]==='_'){i++;sub=texInner(readGrp())}else if(s[i]==='^'){i++;sup=texInner(readGrp())}}
      if(sub!==null&&sup!==null)out+=atom.big?`<munderover>${atom.m}${sub}${sup}</munderover>`:`<msubsup>${atom.m}${sub}${sup}</msubsup>`;
      else if(sub!==null)out+=atom.big?`<munder>${atom.m}${sub}</munder>`:`<msub>${atom.m}${sub}</msub>`;
      else if(sup!==null)out+=atom.big?`<mover>${atom.m}${sup}</mover>`:`<msup>${atom.m}${sup}</msup>`;
      else out+=atom.m;
    }
    return`<mrow>${out}</mrow>`;
  }
  function parseAtom(){
    const c=peek();if(!c)return null;
    if(c==='{'){return{m:texInner(readGrp())}}
    if(c==='}'){i++;return null}
    if(c==='\\'){
      i++;let cmd='';
      if(/[a-zA-Z]/.test(peek()))while(/[a-zA-Z]/.test(peek()))cmd+=s[i++];else cmd=s[i++]||'';
      if(cmd==='left'||cmd==='right'){skip();let d=s[i++];if(d==='\\'){let dc='';while(/[a-zA-Z]/.test(peek()))dc+=s[i++];d=dc==='{'?'{':dc==='}'?'}':GREEK[dc]||dc}return{m:d==='.'?'':`<mo stretchy="true">${esc(d)}</mo>`}}
      if(cmd==='frac'||cmd==='dfrac'||cmd==='tfrac'){const a=texInner(readGrp()),b=texInner(readGrp());return{m:`<mfrac>${a}${b}</mfrac>`}}
      if(cmd==='binom'){const a=texInner(readGrp()),b=texInner(readGrp());return{m:`<mrow><mo>(</mo><mfrac linethickness="0">${a}${b}</mfrac><mo>)</mo></mrow>`}}
      if(cmd==='sqrt'){skip();let idx='';if(peek()==='['){i++;let st=i;while(!eof()&&s[i]!==']')i++;idx=s.slice(st,i);i++}const b=texInner(readGrp());return{m:idx?`<mroot>${b}${texInner(idx)}</mroot>`:`<msqrt>${b}</msqrt>`}}
      if(cmd==='text'||cmd==='mathrm'||cmd==='operatorname')return{m:`<mtext>${esc(readGrp())}</mtext>`};
      if(cmd==='mathbf'||cmd==='boldsymbol')return{m:`<mi mathvariant="bold">${esc(readGrp())}</mi>`};
      if(cmd==='mathbb'){const g=readGrp();return{m:`<mi>${[...g].map(ch=>BB[ch]||ch).join('')}</mi>`}}
      if(cmd==='hat'||cmd==='bar'||cmd==='vec'||cmd==='tilde'||cmd==='dot'||cmd==='overline'){
        const acc={hat:'^',bar:'¯',vec:'→',tilde:'~',dot:'˙',overline:'¯'}[cmd];
        return{m:`<mover accent="true">${texInner(readGrp())}<mo>${acc}</mo></mover>`};
      }
      if(cmd==='begin'){
        const env=readGrp(),endTag=`\\end{${env}}`,st=i,ed=s.indexOf(endTag,i);
        const body=ed>=0?s.slice(st,ed):s.slice(st);i=ed>=0?ed+endTag.length:s.length;
        const rows=body.trim().split(/\\\\/).map(r=>`<mtr>${r.split('&').map(c=>`<mtd>${texInner(c)}</mtd>`).join('')}</mtr>`).join('');
        const br={pmatrix:['(',')'],bmatrix:['[',']'],Bmatrix:['{','}'],vmatrix:['|','|'],Vmatrix:['‖','‖'],cases:['{','']}[env];
        const tbl=`<mtable>${rows}</mtable>`;
        return{m:br?`<mrow><mo stretchy="true">${br[0]}</mo>${tbl}${br[1]?`<mo stretchy="true">${br[1]}</mo>`:''}</mrow>`:tbl};
      }
      if(BIGOP[cmd])return{m:`<mo>${BIGOP[cmd]}</mo>`,big:/^(sum|prod|lim|max|min|sup|inf|bigcup|bigcap)$/.test(cmd)};
      if(GREEK[cmd])return{m:/[α-ωΑ-Ω]/.test(GREEK[cmd])?`<mi>${GREEK[cmd]}</mi>`:`<mo>${GREEK[cmd]}</mo>`};
      if(cmd==='{'||cmd==='}'||cmd==='%'||cmd==='$'||cmd==='_')return{m:`<mo>${esc(cmd)}</mo>`};
      return{m:`<mi>${esc(cmd)}</mi>`};
    }
    if(/[0-9]/.test(c)){let n='';while(/[0-9.]/.test(peek()))n+=s[i++];return{m:`<mn>${n}</mn>`}}
    if(/[a-zA-Z]/.test(c))return{m:`<mi>${s[i++]}</mi>`};
    return{m:`<mo>${esc(s[i++])}</mo>`};
  }
  const texInner=t=>texToMml(t,false).replace(/^<math[^>]*>|<\/math>$/g,'');
  return`<math xmlns="http://www.w3.org/1998/Math/MathML" display="${display?'block':'inline'}">${parseSeq()}</math>`;
}
function resolveLocalAsset(src){
  if(!S.dirFiles.length||/^(https?:|data:|blob:|\/)/i.test(src))return src;
  const base=S.path.includes('/')?S.path.slice(0,S.path.lastIndexOf('/')+1):'';
  let dec=src;try{dec=decodeURIComponent(src)}catch{}
  const norm=(base+dec).split('/').reduce((a,p)=>{if(p==='..')a.pop();else if(p&&p!=='.')a.push(p);return a},[]).join('/');
  const hit=S.dirFiles.find(x=>x.path===norm||x.path.endsWith('/'+dec.replace(/^\.\//,'')));
  return hit?mkUrl(hit.file):src;
}
function slugHeading(txt,fallbackIdx){
  const slug=String(txt||'').trim().toLowerCase().replace(/[`*_~<>()[\]{}!?,.:;"']/g,'').replace(/\s+/g,'-');
  return slug?`h-${slug}-${fallbackIdx}`:`h${fallbackIdx}`;
}
function mdToHtml(md,toc){
  const blocks=[],mathB=[];let s=String(md||'').replace(/\r\n?/g,'\n');
  s=s.replace(/(```|~~~)([\w-]*)\n([\s\S]*?)\1/g,(_,fence,lang,code)=>{blocks.push(`<pre><button class="btn sm sub cp" data-cp="${esc(code)}">复制</button><code>${hiCode(code,lang)}</code></pre>`);return`\x00B${blocks.length-1}\x00`});
  s=s.replace(/\$\$([\s\S]+?)\$\$/g,(_,m)=>{mathB.push(`<div class="math-blk">${texToMml(m,true)}</div>`);return`\x00M${mathB.length-1}\x00`});
  const inl=t=>{
    const ic=[];
    t=t.replace(/`([^`]+)`/g,(_,c)=>{ic.push(`<code>${esc(c)}</code>`);return`\x01C${ic.length-1}\x01`});
    t=t.replace(/\$([^\$\n]+?)\$/g,(_,m)=>{ic.push(texToMml(m,false));return`\x01C${ic.length-1}\x01`});
    const unescUrl=u=>u.replace(/&amp;/g,'&');
    t=esc(t)
      .replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;((?:(?!&quot;).)*)&quot;)?\)/g,(_,a,u,ti)=>`<img alt="${a}" src="${esc(resolveLocalAsset(unescUrl(u)))}"${ti?` title="${ti}"`:''}>`)
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g,(_,label,u)=>{
        const href=safeHref(unescUrl(u));
        const isAnchor=href.startsWith('#');
        return isAnchor
          ?`<a href="${esc(href)}" data-md-anchor="${esc(href.slice(1))}">${label}</a>`
          :`<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
      })
      .replace(/\*\*\*([^*]+)\*\*\*/g,'<strong><em>$1</em></strong>')
      .replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>')
      .replace(/\*([^*]+)\*/g,'<em>$1</em>')
      .replace(/~~([^~]+)~~/g,'<del>$1</del>');
    return t.replace(/\x01C(\d+)\x01/g,(_,k)=>ic[k]);
  };
  const lines=s.split('\n'),out=[];
  for(let i=0;i<lines.length;i++){
    const L=lines[i];if(!L.trim())continue;
    if(/^\x00[BM]\d+\x00$/.test(L.trim())){out.push(L.trim());continue}
    const hm=L.match(/^(#{1,6})\s+(.+)/);
    if(hm){
      const lv=hm[1].length,cleanTxt=hm[2].replace(/\s+#+\s*$/,'').replace(/[`*_~]/g,'').trim();
      const idx=toc?toc.length:i,id=slugHeading(cleanTxt,idx);
      if(toc)toc.push({lv,id,txt:cleanTxt});
      out.push(`<h${lv} id="${esc(id)}" data-slug="${esc(cleanTxt.toLowerCase().replace(/\s+/g,'-'))}">${inl(hm[2].replace(/\s+#+\s*$/,''))}</h${lv}>`);
      continue;
    }
    if(/^(-{3,}|\*{3,}|_{3,})$/.test(L.trim())){out.push('<hr>');continue}
    if(/^>/.test(L)){const bq=[];while(i<lines.length&&/^>/.test(lines[i]))bq.push(lines[i++].replace(/^>\s?/,''));i--;out.push(`<blockquote>${bq.map(inl).join('<br>')}</blockquote>`);continue}
    if(L.includes('|')&&i+1<lines.length&&/^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i+1])){
      const splitR=r=>r.trim().replace(/^\||\|$/g,'').split('|').map(c=>c.trim());
      const hd=splitR(L);i+=2;const rows=[];while(i<lines.length&&lines[i].includes('|')&&lines[i].trim())rows.push(splitR(lines[i++]));i--;
      out.push(`<div class="tbl-wrap"><table class="tbl"><thead><tr>${hd.map(c=>`<th>${inl(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr>${hd.map((_,k)=>`<td>${inl(r[k]||'')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);continue;
    }
    if(/^\s*([-*+]|\d+\.)\s+/.test(L)){
      const ol=/^\s*\d+\./.test(L),items=[];
      while(i<lines.length&&/^\s*([-*+]|\d+\.)\s+/.test(lines[i])){let tx=lines[i++].replace(/^\s*([-*+]|\d+\.)\s+/,'');tx=tx.replace(/^\[([ xX])\]\s*/,(m,c)=>`<input type="checkbox" disabled ${c!==' '?'checked':''}> `);items.push(`<li>${inl(tx)}</li>`)}
      i--;out.push(ol?`<ol>${items.join('')}</ol>`:`<ul>${items.join('')}</ul>`);continue;
    }
    const p=[L];while(i+1<lines.length&&lines[i+1].trim()&&!/^(#{1,6}\s|>|\s*([-*+]|\d+\.)\s|\x00|---|\*\*\*)/.test(lines[i+1]))p.push(lines[++i]);
    out.push(`<p>${inl(p.join('<br>'))}</p>`);
  }
  return out.join('\n').replace(/\x00B(\d+)\x00/g,(_,k)=>blocks[k]).replace(/\x00M(\d+)\x00/g,(_,k)=>mathB[k]);
}
function hydrateMdContainer(root){
  if(!root)return;
  if(!root._mdDelegated){
    root._mdDelegated=true;
    root.addEventListener('click',e=>{
      const cp=e.target.closest('[data-cp]');
      if(cp&&root.contains(cp)){copyTxt(cp.dataset.cp);return}
      const anc=e.target.closest('a[data-md-anchor]');
      if(anc&&root.contains(anc)){
        e.preventDefault();
        const raw=decodeURIComponent(anc.dataset.mdAnchor||'').toLowerCase().trim();
        const hit=document.getElementById(raw)||[...root.querySelectorAll('h1,h2,h3,h4,h5,h6')].find(h=>h.dataset.slug===raw||h.textContent.trim().toLowerCase().replace(/\s+/g,'-')===raw);
        if(hit)hit.scrollIntoView({behavior:'smooth',block:'start'});
      }
    });
  }
  if(window.ProEngines?.renderMermaidSvg){
    const isDark=document.documentElement.dataset.theme==='dark';
    root.querySelectorAll('pre code').forEach(async cel=>{
      const raw=cel.textContent||'';
      const pre=cel.closest('pre');
      if(!pre)return;
      const isMmd=/\bmermaid\b/i.test(cel.className)||/^(?:graph |flowchart |sequenceDiagram|classDiagram|stateDiagram|erDiagram|gantt|pie|mindmap|timeline)\b/.test(raw.trim());
      if(!isMmd)return;
      try{const svg=await window.ProEngines.renderMermaidSvg(raw,isDark);const box=document.createElement('div');box.className='mmd-box';box.innerHTML=svg;pre.replaceWith(box)}catch{}
    });
  }
}
function bindMdEditorShortcuts(ta,onEdit,onSave){
  ta.onkeydown=e=>{
    const mod=e.metaKey||e.ctrlKey;
    if(e.key==='Tab'){
      e.preventDefault();
      const a=ta.selectionStart,b=ta.selectionEnd;
      ta.value=ta.value.slice(0,a)+'  '+ta.value.slice(b);
      ta.selectionStart=ta.selectionEnd=a+2;
      onEdit();
      return;
    }
    if(mod&&(e.key.toLowerCase()==='b'||e.key.toLowerCase()==='i')){
      e.preventDefault();
      const wrap=e.key.toLowerCase()==='b'?'**':'*';
      const a=ta.selectionStart,b=ta.selectionEnd,sel=ta.value.slice(a,b)||'文本';
      ta.value=ta.value.slice(0,a)+wrap+sel+wrap+ta.value.slice(b);
      ta.selectionStart=a+wrap.length;ta.selectionEnd=a+wrap.length+sel.length;
      onEdit();
      return;
    }
    if(mod&&e.key.toLowerCase()==='s'){
      e.preventDefault();onSave();
    }
  };
}
function renderMarkdown(initialMd,name){
  let md=initialMd;
  // Dynamic export closures always use latest edited `md`
  setAction('保存',[
    {name:'存为 Markdown',sub:'.md',fn:()=>commitDocSave(md,name||'document.md','text/markdown;charset=utf-8')},
    {name:'存为 PDF / 打印',fn:()=>printHtml(name,`<article class="md">${mdToHtml(md,[])}</article>`)},
    {name:'导出为图片',sub:'.png',fn:()=>exportViewAsPng($('mdPvBox')||$('view'),stemOf(name)+'.png')},
    {name:'存为 Word',sub:'.docx',fn:()=>dlBlob(buildDocx(md.replace(/\r\n?/g,'\n').split('\n').filter(l=>l.trim()!=='')),stemOf(name)+'.docx')},
    {name:'存为网页',sub:'.html',fn:()=>dlText(wrapExportHtml(stemOf(name),mdToHtml(md,[])),stemOf(name)+'.html','text/html;charset=utf-8')}
  ]);
  const refreshToc=()=>{
    const toc=[];mdToHtml(md,toc);
    if(toc.length>=2&&S.sideMode!=='dir')mountTocSidebar(toc);
    else if(S.sideMode==='toc'&&toc.length<2)hideSide();
    return toc;
  };
  let pvTimer=0;
  const show=idx=>{
    clearTimeout(pvTimer);
    $('page').classList.toggle('wide',idx===1||idx===3);
    if(idx===0){
      const toc=[],curHtml=mdToHtml(md,toc);
      $('view').innerHTML=`<article class="md" id="mdPvBox">${curHtml}</article>`;
      hydrateMdContainer($('mdPvBox'));
      enableSpeak($('view').textContent);
      if(toc.length>=2&&S.sideMode!=='dir')mountTocSidebar(toc);
    }else if(idx===1){
      // Split Live-Preview Mode (双栏)
      stopSpeak();$('speakBtn').classList.add('hidden');
      $('view').innerHTML=`<div class="vbar"><div class="vbar-g"><span>双栏实时编辑 · 支持 ⌘B 加粗 / ⌘I 斜体 / ⌘S 保存</span></div><div class="vbar-g"><span id="mdWordCnt" style="color:var(--fg3);font-size:12px"></span><button class="btn sm pri" id="mdSave">保存 .md</button></div></div><div class="md-split"><textarea id="mdEdTa" class="md-split-ed" spellcheck="false" placeholder="在此输入 Markdown..."></textarea><article class="md md-split-pv" id="mdPvBox"></article></div>`;
      const ta=$('mdEdTa'),pv=$('mdPvBox'),wc=$('mdWordCnt');
      ta.value=md;
      const syncPv=()=>{
        pv.innerHTML=mdToHtml(md,[]);
        hydrateMdContainer(pv);
        if(wc)wc.textContent=`${md.length.toLocaleString()} 字`;
      };
      syncPv();
      const onEdit=()=>{
        md=ta.value;
        setDocDirty(md!==initialMd,md);
        clearTimeout(pvTimer);
        pvTimer=setTimeout(syncPv,90);
      };
      ta.oninput=onEdit;
      ta.addEventListener('scroll',()=>{
        const maxTa=ta.scrollHeight-ta.clientHeight,maxPv=pv.scrollHeight-pv.clientHeight;
        if(maxTa>10&&maxPv>10)pv.scrollTop=(ta.scrollTop/maxTa)*maxPv;
      },{passive:true});
      const doSave=()=>{initialMd=md;commitDocSave(md,name||'document.md','text/markdown;charset=utf-8');refreshToc()};
      $('mdSave').onclick=doSave;
      bindMdEditorShortcuts(ta,onEdit,doSave);
    }else if(idx===2){
      // Full-Width Focus Editor Mode (编辑)
      stopSpeak();$('speakBtn').classList.add('hidden');
      $('view').innerHTML=`<div class="vbar"><div class="vbar-g"><span>专注编辑（切回「阅读」或「双栏」即时预览）</span></div><div class="vbar-g"><button class="btn sm pri" id="mdSave">保存 .md</button></div></div><textarea id="mdEdTa" class="md-split-ed" spellcheck="false"></textarea>`;
      const ta=$('mdEdTa');ta.value=md;
      const onEdit=()=>{md=ta.value;setDocDirty(md!==initialMd,md)};
      ta.oninput=onEdit;
      const doSave=()=>{initialMd=md;commitDocSave(md,name||'document.md','text/markdown;charset=utf-8');refreshToc()};
      $('mdSave').onclick=doSave;
      bindMdEditorShortcuts(ta,onEdit,doSave);
    }else{
      // Highlighted Source Mode (源码)
      stopSpeak();$('speakBtn').classList.add('hidden');
      $('view').innerHTML=`<div class="code-box softwrap">${md.replace(/\r\n?/g,'\n').split('\n').map((l,i)=>`<div class="cl"><span class="cl-n">${i+1}</span><span class="cl-t">${esc(l)}</span></div>`).join('')}</div>`;
    }
  };
  setCenterToggle(['阅读','双栏','编辑','源码'],0,show);show(0);
}

/* ==================== 2. RTF & WEB SHORTCUTS ==================== */
function renderRtf(raw,name){
  // Decode consecutive \'xx hex escapes using GB18030 (supports Chinese/CJK + ASCII cleanly)
  const gbDec=new TextDecoder('gb18030');
  let s=raw
    .replace(/\{\\\*\\[^}]+\}/g,'')
    .replace(/\{\\(?:fonttbl|colortbl|stylesheet|info|pict|object|header[lr]?|footer[lr]?)[^}]*(?:\{[^}]*\}[^}]*)*\}/gi,'')
    .replace(/(?:\\'[0-9a-f]{2})+/gi,m=>{
      const bytes=new Uint8Array(m.match(/[0-9a-f]{2}/gi).map(h=>parseInt(h,16)));
      return gbDec.decode(bytes);
    })
    .replace(/\\u(-?\d+)\??/g,(_,n)=>String.fromCharCode((+n+65536)%65536))
    .replace(/\\cell\b ?/gi,'\uE001')
    .replace(/\\row\b ?/gi,'\uE002')
    .replace(/\\par[d]?\b ?/gi,'\n')
    .replace(/\\line\b ?/gi,'\n')
    .replace(/\\tab\b ?/gi,'\t')
    .replace(/\\[a-z]+-?\d* ?/gi,'')
    .replace(/[{}]/g,'')
    .replace(/\r/g,'');

  // Reconstruct tables (\uE001 = cell, \uE002 = row) and normal paragraphs
  const blocks=[];let tblRows=[],curRow=[],curCell='';
  const flushTbl=()=>{
    if(!tblRows.length)return;
    const maxC=Math.max(1,...tblRows.map(r=>r.length));
    const norm=tblRows.map(r=>Array.from({length:maxC},(_,i)=>r[i]??''));
    blocks.push(`<div class="tbl-wrap"><table class="tbl">${norm.map((r,ri)=>`<tr>${r.map(v=>ri===0?`<th>${esc(v).replace(/\n/g,'<br>')}</th>`:`<td>${esc(v).replace(/\n/g,'<br>')}</td>`).join('')}</tr>`).join('')}</table></div>`);
    tblRows=[];
  };
  for(const ch of s){
    if(ch==='\uE001'){curRow.push(curCell.trim());curCell=''}
    else if(ch==='\uE002'){if(curCell.trim())curRow.push(curCell.trim());if(curRow.length)tblRows.push(curRow);curRow=[];curCell=''}
    else if(ch==='\n'&&curRow.length===0){
      if(curCell.trim()){flushTbl();blocks.push(`<p>${esc(curCell.trim())}</p>`);curCell=''}
    }else{curCell+=ch}
  }
  if(curRow.length){if(curCell.trim())curRow.push(curCell.trim());tblRows.push(curRow);curCell=''}
  flushTbl();
  if(curCell.trim()){
    curCell.trim().split(/\n{2,}|\n/).filter(p=>p.trim()).forEach(p=>blocks.push(`<p>${esc(p.trim())}</p>`));
  }
  const html=blocks.join('')||'<p style="color:var(--fg3)">未提取到内容</p>';
  const plain=s.replace(/\uE001/g,'\t').replace(/\uE002/g,'\n').replace(/\n{3,}/g,'\n\n').trim();
  enableSpeak(plain);
  setAction('保存',[
    {name:'存为 PDF / 打印',fn:()=>print()},
    {name:'导出为图片',sub:'.png',fn:()=>exportViewAsPng(stemOf(name)+'.png')},
    {name:'存为 Word',sub:'.docx',fn:()=>dlBlob(buildDocx(plain.split('\n').filter(Boolean)),stemOf(name)+'.docx')},
    {name:'存为纯文本',sub:'.txt',fn:()=>dlText(plain,stemOf(name)+'.txt')}
  ]);
  $('view').innerHTML=`<article class="md">${html}</article>`;
}
function renderWebShortcut(txt,ext,name){
  let url='';
  if(ext==='url'){url=(txt.match(/^URL\s*=\s*(.+)$/im)||[])[1]?.trim()||(/^https?:\/\/[^\s]+$/i.test(txt.trim())?txt.trim():'')}
  else{const doc=new DOMParser().parseFromString(txt,'application/xml');url=doc.querySelector('string')?.textContent?.trim()||''}
  const safe=safeHref(url);
  if(safe&&safe!=='#')setAction('新窗口打开',[{name:'打开',fn:()=>window.open(safe,'_blank','noopener,noreferrer')}]);
  $('view').innerHTML=`<div class="card"><div class="card-hd"><span>${esc(stemOf(name))}</span></div><p style="margin:6px 0 14px;color:var(--fg2);word-break:break-all">${esc(url||'未识别到网址')}</p>${safe&&safe!=='#'?`<div class="vbar-g"><a class="btn sm pri" href="${esc(safe)}" target="_blank" rel="noopener noreferrer">打开网页</a><button class="btn sm sub" id="uprev">页内预览</button><button class="btn sm sub" id="ucp">复制链接</button><button class="btn sm sub" id="upasteSrc" title="在浏览器按 ⌘⌥U / Ctrl+U 复制网页源码后，点击这里立即分析">粘贴源码分析</button></div>`:''}</div><div id="uframe"></div>`;
  if($('ucp'))$('ucp').onclick=()=>copyTxt(url);
  if($('upasteSrc'))$('upasteSrc').onclick=async()=>{
    try{
      const clip=await navigator.clipboard.readText();
      if(clip&&/<[a-z!/]/i.test(clip)){
        const f=new File([clip],stemOf(name)+'.html',{type:'text/html'});
        openFile(f,null,f.name);
        toast('已载入剪贴板网页源码');
        return;
      }
    }catch{}
    $('uframe').innerHTML=`<div class="card" style="margin-top:12px"><div class="card-hd"><span>粘贴网页源代码</span><span style="font-size:12px;color:var(--fg3)">在原网页按 ⌘⌥U / Ctrl+U 全选复制后粘贴</span></div><textarea id="wsSrcTa" placeholder="在此粘贴 <!DOCTYPE html>..." style="width:100%;min-height:180px;font-family:var(--mono);font-size:12.5px;padding:10px;border:1px solid var(--border);border-radius:10px;background:var(--bg);color:var(--fg)"></textarea><div style="display:flex;justify-content:flex-end;margin-top:8px"><button class="btn sm pri" id="wsSrcGo">进入源码与 DOM 分析</button></div></div>`;
    $('wsSrcGo').onclick=()=>{const v=$('wsSrcTa').value.trim();if(!v){toast('请先粘贴网页源代码');return}const f=new File([v],stemOf(name)+'.html',{type:'text/html'});openFile(f,null,f.name)};
    $('wsSrcTa').focus();
  };
  if($('uprev'))$('uprev').onclick=()=>{
    $('uframe').innerHTML='';const fr=document.createElement('iframe');fr.className='pdf-box';fr.sandbox='allow-scripts allow-same-origin allow-forms';fr.src=safe;$('uframe').appendChild(fr);
  };
}

/* ==================== 3. JUPYTER NOTEBOOK ==================== */
function renderIpynb(txt,name){
  let nb;try{nb=JSON.parse(txt)}catch{renderCode(txt,'json');return}
  const cells=nb.cells||[],lang=nb.metadata?.kernelspec?.language||'python';
  setAction('保存',[
    {name:'存为 PDF / 打印',fn:()=>print()},
    {name:'导出为图片',sub:'.png',fn:()=>exportViewAsPng(stemOf(name)+'.png')},
    {name:'存为 Markdown',sub:'.md',fn:()=>dlText(cells.map(c=>{const s=[].concat(c.source||[]).join('');return c.cell_type==='markdown'?s:`\`\`\`${lang}\n${s}\n\`\`\``}).join('\n\n'),stemOf(name)+'.md')},
    {name:'提取代码',sub:'.py',fn:()=>dlText(cells.filter(c=>c.cell_type==='code').map(c=>[].concat(c.source||[]).join('')).join('\n\n# %%\n'),stemOf(name)+'.py')}
  ]);
  let html='';
  for(const c of cells){
    const src=[].concat(c.source||[]).join('');
    if(c.cell_type==='markdown')html+=`<div class="nb-cell"><article class="md">${mdToHtml(src)}</article></div>`;
    else if(c.cell_type==='code'){
      const ec=c.execution_count!=null?`[${c.execution_count}]`:'[ ]';let outs='';
      for(const o of (c.outputs||[])){
        if(o.output_type==='stream')outs+=`<div class="nb-out"><pre>${esc([].concat(o.text||[]).join(''))}</pre></div>`;
        else if(o.output_type==='error')outs+=`<div class="nb-out" style="border-color:var(--err)"><pre style="color:var(--err)">${esc((o.ename||'')+': '+(o.evalue||''))}</pre></div>`;
        else if(o.data){
          if(o.data['image/png'])outs+=`<div class="nb-out"><img src="data:image/png;base64,${[].concat(o.data['image/png']).join('')}"></div>`;
          else if(o.data['image/jpeg'])outs+=`<div class="nb-out"><img src="data:image/jpeg;base64,${[].concat(o.data['image/jpeg']).join('')}"></div>`;
          else if(o.data['image/svg+xml'])outs+=`<div class="nb-out"><img src="${mkUrl(new Blob([[].concat(o.data['image/svg+xml']).join('')],{type:'image/svg+xml'}))}"></div>`;
          else if(o.data['text/plain'])outs+=`<div class="nb-out"><pre>${esc([].concat(o.data['text/plain']).join(''))}</pre></div>`;
        }
      }
      html+=`<div class="nb-cell"><div class="nb-in"><div class="nb-tag">${ec}</div><div class="nb-body"><article class="md"><pre style="margin:0"><button class="btn sm sub cp" data-cp="${esc(src)}">复制</button><code>${hiCode(src,lang)}</code></pre></article>${outs}</div></div></div>`;
    }
  }
  $('view').innerHTML=html;
  $('view').querySelectorAll('[data-cp]').forEach(b=>b.onclick=()=>copyTxt(b.dataset.cp));
}

/* ==================== 4. CODE & JSON ==================== */
function hiHtmlLine(code){
  if(code.length>3000)return esc(code);
  return esc(code).replace(/(&lt;!--[\s\S]*?--&gt;)|(&lt;\/?)([A-Za-z][A-Za-z0-9:-]*)([^&]*?&gt;)|(&quot;(?:\\.|[^&])*?&quot;|&#39;(?:\\.|[^&])*?&#39;)/g,(m,cm,lt,tag,rest,str)=>{
    if(cm)return `<span class="tok-c">${cm}</span>`;
    if(str)return `<span class="tok-s">${str}</span>`;
    if(tag){
      const r=rest.replace(/(\s+)([A-Za-z_:][A-Za-z0-9_.:-]*)(=)?/g,(am,sp,attr,eq)=>`${sp}<span class="tok-a">${attr}</span>${eq||''}`)
        .replace(/(&quot;[^&]*?&quot;|&#39;[^&]*?&#39;)/g,'<span class="tok-s">$1</span>');
      return `<span class="tok-p">${lt}</span><span class="tok-k">${tag}</span>${r}`;
    }
    return m;
  });
}
function hiCode(code,ext){
  if(code.length>2500&&!code.includes('\n'))return esc(code);
  if(/^(html?|xhtml|xml|svg|rss|atom|plist|xsl|xsd)$/i.test(ext||''))return hiHtmlLine(code);
  return esc(code).replace(/(\/\/[^\n]*|\/\*[\s\S]*?\*\/|#[^\n]*)|(&quot;(?:\\.|[^&])*?&quot;|&#39;(?:\\.|[^&])*?&#39;|`[^`]*`)|\b(function|const|let|var|return|if|else|for|while|do|switch|case|default|break|continue|class|extends|implements|interface|type|import|from|export|async|await|yield|new|this|self|super|static|public|private|protected|final|override|def|lambda|with|as|pass|raise|try|except|catch|finally|throw|true|false|null|undefined|None|True|False|struct|enum|protocol|actor|func|guard|defer|pub|fn|impl|trait|match|use|mod|package|go|chan|select|CREATE|TABLE|SELECT|FROM|WHERE|JOIN|ORDER|GROUP|INSERT|UPDATE|DELETE|LIMIT)\b|\b(\d+(?:\.\d+)?)\b/g,
    (m,c,str,kw,num)=>c?`<span class="tok-c">${c}</span>`:str?`<span class="tok-s">${str}</span>`:kw?`<span class="tok-k">${kw}</span>`:num?`<span class="tok-n">${num}</span>`:m);
}
function extractCodeSymbols(lines,ext){
  const syms=[];const e=(ext||'').toLowerCase();
  const maxLines=Math.min(lines.length,15000);
  for(let i=0;i<maxLines;i++){
    const l=lines[i];if(!l||l.length>260)continue;
    let m;
    if(/^(css|scss|less)$/.test(e)){
      if((m=l.match(/^\s*(@media[^{]+|@(?:keyframes|layer)\s+[^{]+|[.#][A-Za-z0-9_-][^{,;]{0,56})\s*\{/)))syms.push({kind:m[1].startsWith('@')?'@':'#',name:m[1].trim(),line:i+1});
    }else if(/^(html?|xhtml)$/.test(e)){
      if((m=l.match(/<(h[1-6]|section|header|main|footer|nav|article|script|style)\b[^>]*(?:id=["']([^"']+)["'])?[^>]*>/i)))syms.push({kind:m[1].toLowerCase(),name:m[2]?`${m[1].toLowerCase()}#${m[2]}`:`<${m[1].toLowerCase()}>`,line:i+1});
    }else{
      if((m=l.match(/^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?(?:public\s+|private\s+|internal\s+|final\s+|open\s+)?(class|struct|enum|protocol|actor|interface|trait|impl)\s+([A-Za-z_$][A-Za-z0-9_$]*)/)))syms.push({kind:m[1],name:m[2],line:i+1});
      else if((m=l.match(/^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:public\s+|private\s+|static\s+|pub\s+)?(?:function|def|func|fn)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*[<(]/)))syms.push({kind:'fn',name:m[1],line:i+1});
      else if((m=l.match(/^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][A-Za-z0-9_$]*)\s*=>/)))syms.push({kind:'fn',name:m[1],line:i+1});
      else if((m=l.match(/^\s*(?:export\s+)?type\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=/)))syms.push({kind:'type',name:m[1],line:i+1});
    }
    if(syms.length>=250)break;
  }
  return syms;
}
function beautifyHtml(src){
  const voidTags=/^(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/i;
  const tokens=src.replace(/>\s+</g,'><').split(/(<[^>]+>)/g).filter(t=>t.trim().length>0);
  let ind=0,out=[];
  for(const tok of tokens){
    if(/^<\//.test(tok)){ind=Math.max(0,ind-1);out.push('  '.repeat(ind)+tok.trim())}
    else if(/^<!|^<\?/.test(tok)){out.push('  '.repeat(ind)+tok.trim())}
    else if(/^<[^>]+\/>$/.test(tok)){out.push('  '.repeat(ind)+tok.trim())}
    else if(/^<([A-Za-z][A-Za-z0-9:-]*)/.test(tok)){
      const tag=tok.match(/^<([A-Za-z][A-Za-z0-9:-]*)/)[1];
      out.push('  '.repeat(ind)+tok.trim());
      if(!voidTags.test(tag)&&!/^(?:script|style)$/i.test(tag))ind++;
    }else{
      out.push('  '.repeat(ind)+tok.trim());
    }
  }
  return out.join('\n');
}
const _hiLru=new Map();
function hiCodeCached(line,ext){
  if(!line)return'';
  if(line.length>512)return hiCode(line,ext);
  const key=(ext||'')+'\x00'+line;
  const hit=_hiLru.get(key);
  if(hit!==undefined){_hiLru.delete(key);_hiLru.set(key,hit);return hit}
  const val=hiCode(line,ext);
  if(_hiLru.size>=4096)_hiLru.delete(_hiLru.keys().next().value);
  _hiLru.set(key,val);
  return val;
}
function mountVirtualLines(host,totalCount,renderRow,rowH=22,extraCls=''){
  if(!host)return;
  if(totalCount<=400){
    const html=[];
    for(let i=0;i<totalCount;i++)html.push(renderRow(i));
    host.innerHTML=`<div class="code-box ${extraCls}">${html.join('')}</div>`;
    return;
  }
  const MAX_PX=14000000; // Stay safely under Blink/WebKit 16M..33M px element height cap
  const rawTotalH=totalCount*rowH;
  const stageH=Math.min(MAX_PX,rawTotalH);
  host.innerHTML=`<div class="vl-wrap ${extraCls}"><div class="vl-stage" style="height:${stageH}px"><div class="vl-viewport"></div></div></div>`;
  const scroller=host.firstElementChild,vp=scroller.firstElementChild.firstElementChild;
  const OVERSCAN=22;
  let raf=0,lastStart=-1,lastEnd=-1;
  const paint=()=>{
    raf=0;
    const st=scroller.scrollTop,vh=scroller.clientHeight||560;
    const maxScroll=Math.max(1,stageH-vh);
    const virtualTop=rawTotalH>MAX_PX?(st/maxScroll)*Math.max(0,rawTotalH-vh):st;
    const start=Math.max(0,Math.floor(virtualTop/rowH)-OVERSCAN);
    const end=Math.min(totalCount,Math.ceil((virtualTop+vh)/rowH)+OVERSCAN);
    if(start===lastStart&&end===lastEnd)return;
    lastStart=start;lastEnd=end;
    const yOff=rawTotalH>MAX_PX?Math.max(0,st-(virtualTop-start*rowH)):start*rowH;
    vp.style.transform=`translate3d(0,${Math.round(yOff)}px,0)`;
    const buf=[];
    for(let i=start;i<end;i++)buf.push(renderRow(i));
    vp.innerHTML=buf.join('');
  };
  scroller.addEventListener('scroll',()=>{if(!raf)raf=requestAnimationFrame(paint)},{passive:true});
  paint();
}
function renderAnsiLine(s){
  const cmap={30:'#1e293b',31:'#dc2626',32:'#16a34a',33:'#ca8a04',34:'#2563eb',35:'#9333ea',36:'#0891b2',37:'#64748b',90:'#64748b',91:'#ef4444',92:'#22c55e',93:'#eab308',94:'#3b82f6',95:'#a855f7',96:'#06b6d4'};
  let out='',open=false,last=0;
  for(const m of s.matchAll(/\x1b\[([0-9;]*)m/g)){
    out+=esc(s.slice(last,m.index));last=m.index+m[0].length;
    const codes=(m[1]||'0').split(';').map(Number);
    if(codes.includes(0)){if(open){out+='</span>';open=false}}
    else{const c=codes.find(k=>cmap[k]);if(c){if(open)out+='</span>';out+=`<span style="color:${cmap[c]}">`;open=true}}
  }
  out+=esc(s.slice(last));if(open)out+='</span>';
  return out;
}
function renderCode(txt,ext){
  let curTxt=txt,baseTxt=txt,editing=false,filterQ='',outlineOpen=false;
  const lines=curTxt.replace(/\r\n?/g,'\n').split('\n'),isPlain=!ext||/^(txt|log|text|me|nfo|ans)$/.test(ext);
  const hasAnsi=/\x1b\[[0-9;]*m/.test(curTxt);
  const readMin=Math.max(1,Math.round(curTxt.length/450));
  const symbols=isPlain?[]:extractCodeSymbols(lines,ext);
  let softWrap=isPlain||lines.length<=800,showNum=!isPlain;
  if(isPlain)enableSpeak(curTxt);
  setAction('保存',[
    {name:'复制全文',fn:()=>copyTxt(curTxt)},
    {name:'转存为 UTF-8 文本',sub:'.txt',fn:()=>commitDocSave(curTxt,stemOf(S.path||'text')+'_utf8.txt')},
    {name:'存为 PDF / 打印',fn:()=>printHtml(S.path||'文本',`<pre style="white-space:pre-wrap;font-family:inherit;line-height:1.65">${esc(curTxt)}</pre>`)},
    {name:'保存文件',sub:'.'+(ext||'txt'),fn:()=>{baseTxt=curTxt;commitDocSave(curTxt,S.file?.name||('edited.'+(ext||'txt')))}}
  ]);
  const encOpts=['utf-8','gb18030','big5','shift_jis','euc-kr','utf-16le','utf-16be','windows-1252'];
  const encSelHtml=S.buf?`<select class="enc-sel" id="encSel" title="切换文本编码">${encOpts.map(e=>`<option value="${e}"${(S.enc||'utf-8')===e?' selected':''}>${e.toUpperCase()}</option>`).join('')}</select>`:'';
  const fmtLine=i=>`<div class="cl" data-ln="${i+1}"><span class="cl-n" title="点击复制本行">${i+1}</span><span class="cl-t">${hasAnsi?renderAnsiLine(lines[i]):isPlain?esc(lines[i]):hiCodeCached(lines[i],ext)}</span></div>`;

  $('view').innerHTML=`<div class="vbar"><div class="vbar-g"><span class="vbar-stat">${lines.length.toLocaleString()} 行 · ${curTxt.length.toLocaleString()} 字${isPlain?` · 约 ${readMin} 分钟`:''}</span>${encSelHtml}</div><div class="vbar-g"><input type="search" id="cSearch" placeholder="过滤代码 或 :行号" style="width:155px" title="输入关键词过滤匹配行，或输入 :120 回车跳行">${symbols.length?`<button class="btn sm sub" id="cOutBtn">大纲 (${symbols.length})</button>`:''}<button class="btn sm sub" id="cEdit">编辑</button><button class="btn sm sub${softWrap?' on':''}" id="cWrap">自动换行</button><button class="btn sm sub${showNum?' on':''}" id="cNum">行号</button></div></div><div class="code-shell"><div class="code-outline hidden" id="cOutline"></div><div id="cHost" style="min-width:0;flex:1"></div></div>`;

  const jumpToLine=ln=>{
    const target=Math.max(1,Math.min(lines.length,ln));
    const host=$('cHost');if(!host)return;
    const vw=host.querySelector('.vl-wrap, .vt-wrap');
    if(vw){const ratio=lines.length>0?(vw.scrollHeight/(lines.length*22)):1;vw.scrollTop=Math.max(0,(target-4)*22*Math.min(1,ratio||1));vw.dispatchEvent(new Event('scroll'));setTimeout(()=>{const row=vw.querySelector(`.cl[data-ln="${target}"]`);if(row){row.classList.add('cl-hi');setTimeout(()=>row.classList.remove('cl-hi'),1600)}},50);return}
    let row=host.querySelector(`.cl[data-ln="${target}"]`);
    if(!row&&target>2500){softWrap=false;$('cWrap')?.classList.remove('on');paintReadView();setTimeout(()=>jumpToLine(target),40);return}
    if(row){row.scrollIntoView({behavior:'smooth',block:'center'});row.classList.add('cl-hi');setTimeout(()=>row.classList.remove('cl-hi'),1600)}
  };

  if(symbols.length&&$('cOutline')){
    $('cOutline').innerHTML=`<div class="co-hd"><span>符号大纲 (${symbols.length})</span><input type="search" id="coFilt" placeholder="筛符号..." style="height:24px;width:96px;font-size:11.5px"></div><div class="co-list" id="coList"></div>`;
    const drawSyms=q=>{
      const ql=(q||'').trim().toLowerCase();
      const list=ql?symbols.filter(x=>x.name.toLowerCase().includes(ql)||x.kind.toLowerCase().includes(ql)):symbols;
      $('coList').innerHTML=list.map(x=>`<button class="co-item" data-ln="${x.line}"><span class="co-k">${esc(x.kind)}</span><span class="co-n">${esc(x.name)}</span><span class="co-l">:${x.line}</span></button>`).join('')||'<div style="padding:10px;font-size:12px;color:var(--fg3)">无匹配符号</div>';
      $('coList').querySelectorAll('.co-item').forEach(b=>{b.onclick=()=>jumpToLine(+b.dataset.ln)});
    };
    drawSyms('');
    $('coFilt').oninput=e=>drawSyms(e.target.value);
    $('cOutBtn').onclick=()=>{outlineOpen=!outlineOpen;$('cOutBtn').classList.toggle('on',outlineOpen);$('cOutline').classList.toggle('hidden',!outlineOpen)};
  }

  const paintReadView=()=>{
    const host=$('cHost');if(!host)return;
    const q=filterQ.trim();
    if(q&&!q.startsWith(':')){
      const ql=q.toLowerCase();const hits=[];
      for(let i=0;i<lines.length;i++){if(lines[i].toLowerCase().includes(ql)){hits.push(i);if(hits.length>=1000)break}}
      host.innerHTML=`<div class="code-box${softWrap?' softwrap':''}${showNum?'':' nonum'}" id="cbox"><div style="padding:6px 12px;font-size:12px;color:var(--fg2);border-bottom:1px solid var(--border)">匹配 ${hits.length}${hits.length>=1000?'+':''} 行（清空搜索恢复全文）</div>${hits.length?hits.map(i=>fmtLine(i)).join(''):'<div style="padding:20px;color:var(--fg3);text-align:center">未找到包含该关键词的代码行</div>'}</div>`;
      return;
    }
    if(!softWrap&&lines.length>400){
      mountVirtualLines(host,lines.length,fmtLine,22,showNum?'':'nonum');
    }else{
      const STEP=2500;let shown=Math.min(lines.length,STEP);
      const mk=(a,b)=>{const o=[];for(let i=a;i<b;i++)o.push(fmtLine(i));return o.join('')};
      host.innerHTML=`<div class="code-box${softWrap?' softwrap':''}${showNum?'':' nonum'}" id="cbox" style="${isPlain&&!hasAnsi?'font-family:var(--sans);font-size:14.5px;padding:10px 0':''}">${mk(0,shown)}</div><div id="cmore"></div>`;
      const syncMore=()=>{
        const rem=lines.length-shown;
        $('cmore').innerHTML=rem>0?`<div style="display:flex;justify-content:center;gap:8px;margin-top:12px"><button class="btn sm sub" id="cNext">继续加载（余 ${rem.toLocaleString()} 行，或关闭「自动换行」启用全量虚拟滚动）</button></div>`:'';
        if($('cNext'))$('cNext').onclick=()=>{const nx=Math.min(lines.length,shown+STEP);$('cbox').insertAdjacentHTML('beforeend',mk(shown,nx));shown=nx;syncMore()};
      };
      syncMore();
    }
  };

  $('cHost').addEventListener('click',e=>{
    const n=e.target?.closest?.('.cl-n');if(!n)return;
    const ln=+n.parentElement?.dataset?.ln;
    if(ln&&lines[ln-1]!==undefined){copyTxt(lines[ln-1]);toast(`已复制第 ${ln} 行`)}
  });
  let cSearchT=0;
  $('cSearch').oninput=e=>{
    filterQ=e.target.value;
    if(filterQ.trim().startsWith(':'))return;
    clearTimeout(cSearchT);cSearchT=setTimeout(()=>{if(!editing)paintReadView()},120);
  };
  $('cSearch').onkeydown=e=>{
    if(e.key==='Enter'){
      const v=$('cSearch').value.trim();
      if(/^:\d+$/.test(v)){e.preventDefault();const ln=+v.slice(1);if(filterQ){filterQ='';paintReadView()}jumpToLine(ln);toast(`已跳转到第 ${Math.min(lines.length,Math.max(1,ln))} 行`)}
    }
  };
  if($('encSel'))$('encSel').onchange=e=>{if(!S.buf)return;const nt=decodeText(new Uint8Array(S.buf),e.target.value);renderCode(nt,ext)};
  $('cWrap').onclick=()=>{if(editing)return;softWrap=!softWrap;$('cWrap').classList.toggle('on',softWrap);paintReadView()};
  $('cNum').onclick=()=>{if(editing)return;showNum=!showNum;$('cNum').classList.toggle('on',showNum);const b=$('cHost')?.firstElementChild;if(b)b.classList.toggle('nonum',!showNum)};
  $('cEdit').onclick=()=>{
    editing=!editing;$('cEdit').classList.toggle('on',editing);$('cEdit').textContent=editing?'完成预览':'编辑';
    if(editing){
      $('cHost').innerHTML=`<div class="code-box"><textarea id="cEdTa" spellcheck="false" style="width:100%;min-height:68dvh;border:none;outline:none;resize:vertical;padding:14px;background:transparent;color:var(--fg);font-family:${isPlain?'var(--sans)':'var(--mono)'};font-size:${isPlain?'14.5px':'13px'};line-height:1.65"></textarea><div style="display:flex;justify-content:flex-end;gap:8px;padding:8px 12px;border-top:1px solid var(--border)"><button class="btn sm pri" id="cEdSave">保存修改 (⌘S)</button></div></div>`;
      const ta=$('cEdTa');ta.value=curTxt;
      ta.oninput=()=>{curTxt=ta.value;setDocDirty(curTxt!==baseTxt,curTxt)};
      ta.onkeydown=e=>{if(e.key==='Tab'){e.preventDefault();const a=ta.selectionStart,b=ta.selectionEnd;ta.value=ta.value.slice(0,a)+'  '+ta.value.slice(b);ta.selectionStart=ta.selectionEnd=a+2;curTxt=ta.value;setDocDirty(curTxt!==baseTxt,curTxt)}};
      $('cEdSave').onclick=()=>{curTxt=ta.value;baseTxt=curTxt;commitDocSave(curTxt,S.file?.name||('edited.'+(ext||'txt')))};
      ta.focus();
    }else{
      const ta=$('cEdTa');if(ta)curTxt=ta.value;
      const wasDirty=S.dirty;
      renderCode(curTxt,ext);
      if(wasDirty)setDocDirty(true,curTxt);
    }
  };
  paintReadView();
}
const toCsvStr=rows=>rows.map(r=>r.map(v=>{const s=String(v??'');return/[",\n\r]/.test(s)?`"${s.replace(/"/g,'""')}"`:s}).join(',')).join('\n');
function renderJson(txt,isLines,name){
  let data;try{data=isLines?txt.trim().split('\n').filter(Boolean).map(l=>JSON.parse(l)):JSON.parse(txt)}catch{renderCode(txt,'json');return}
  const pretty=JSON.stringify(data,null,2);
  const isObjArr=Array.isArray(data)&&data.length&&data.every(x=>x&&typeof x==='object'&&!Array.isArray(x));
  const toYaml=(v,ind=0)=>{const pad='  '.repeat(ind);if(v===null||v===undefined)return'null';if(typeof v==='boolean'||typeof v==='number')return String(v);if(typeof v==='string')return /[\n:#{}\[\],&*!?|>'"%@`]/.test(v)||!v?JSON.stringify(v):v;if(Array.isArray(v))return v.length?v.map(x=>typeof x==='object'&&x!==null?`${pad}- \n${toYaml(x,ind+1)}`:`${pad}- ${toYaml(x,ind+1)}`).join('\n'):'[]';const ks=Object.keys(v);return ks.length?ks.map(k=>{const val=v[k];return typeof val==='object'&&val!==null?`${pad}${k}:\n${toYaml(val,ind+1)}`:`${pad}${k}: ${toYaml(val,ind+1)}`}).join('\n'):'{}'};
  const acts=[{name:'复制格式化内容',fn:()=>copyTxt(pretty)},{name:'存为 JSON',fn:()=>dlText(pretty,stemOf(name)+'.json','application/json')},{name:'转为 YAML',sub:'.yaml',fn:()=>dlText(toYaml(data),stemOf(name)+'.yaml','text/yaml')}];
  if(isObjArr)acts.push({name:'存为表格',sub:'.csv',fn:()=>{const ks=[...new Set(data.flatMap(o=>Object.keys(o)))];dlText('\uFEFF'+toCsvStr([ks,...data.map(o=>ks.map(k=>typeof o[k]==='object'&&o[k]!==null?JSON.stringify(o[k]):o[k]))]),stemOf(name)+'.csv','text/csv;charset=utf-8')}});
  setAction('保存',acts);
  let nodeBudget=6000;
  function node(k,v,d){
    if(nodeBudget<=0)return'';nodeBudget--;
    const key=k!==null?`<span class="tk">"${esc(k)}"</span>: `:'';
    if(v===null)return`<div class="trow">${key}<span class="tu">null</span></div>`;
    if(typeof v!=='object'){const cls=typeof v==='string'?'ts':typeof v==='number'?'tn':'tb',raw=typeof v==='string'&&v.length>400?JSON.stringify(v.slice(0,400)+'… ('+v.length+' 字)'):JSON.stringify(v);return`<div class="trow">${key}<span class="${cls}">${esc(raw)}</span></div>`}
    const arr=Array.isArray(v),ents=arr?v.map((x,i)=>[i,x]):Object.entries(v),lim=200,shown=ents.slice(0,lim),more=ents.length-shown.length;
    return`<details ${d<2?'open':''}><summary>${key}<span class="tu">${arr?`[${ents.length}]`:`{${ents.length}}`}</span></summary>${shown.map(([ck,cv])=>node(arr?null:ck,cv,d+1)).join('')}${more>0?`<div class="trow"><span class="tu">… 其余 ${more.toLocaleString()} 项已折叠（可切到「源码」查看）</span></div>`:''}</details>`;
  }
  const show=idx=>{
    if(idx===0){nodeBudget=6000;$('view').innerHTML=`<div class="tree">${node(null,data,0)}</div>`;return}
    const lines=pretty.split('\n');
    $('view').innerHTML='<div id="jHost"></div>';
    mountVirtualLines($('jHost'),lines.length,i=>`<div class="cl"><span class="cl-n">${i+1}</span><span class="cl-t">${hiCodeCached(lines[i],'json')}</span></div>`,22);
  };
  setCenterToggle(['树形','源码'],0,show);show(0);
}


const unfold=t=>t.replace(/\r\n?/g,'\n').replace(/\n[ \t]/g,'');
function fmtIcsDate(v){const m=v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?/);return!m?v:m[4]?`${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}${m[7]?' UTC':''}`:`${m[1]}-${m[2]}-${m[3]}`}

function decMimeWord(s){return s.replace(/=\?([^?]+)\?([BQ])\?([^?]+)\?=/gi,(_,cs,enc,d)=>{try{let bytes;if(enc.toUpperCase()==='B')bytes=Uint8Array.from(atob(d),c=>c.charCodeAt(0));else{const q=d.replace(/_/g,' '),arr=[];for(let i=0;i<q.length;i++){if(q[i]==='='&&/^[0-9a-f]{2}$/i.test(q.slice(i+1,i+3))){arr.push(parseInt(q.slice(i+1,i+3),16));i+=2}else arr.push(q.charCodeAt(i))}bytes=new Uint8Array(arr)}return new TextDecoder(cs).decode(bytes)}catch{return d}})}
function decQP(s,cs='utf-8'){const clean=s.replace(/=\r?\n/g,''),bytes=[];for(let i=0;i<clean.length;i++){if(clean[i]==='='&&/^[0-9A-F]{2}$/i.test(clean.slice(i+1,i+3))){bytes.push(parseInt(clean.slice(i+1,i+3),16));i+=2}else bytes.push(clean.charCodeAt(i)&0xFF)}try{return new TextDecoder(cs).decode(new Uint8Array(bytes))}catch{return new TextDecoder('utf-8').decode(new Uint8Array(bytes))}}

/* ==================== 8. SUBTITLES / DIFF / HTML ==================== */
function renderSubtitles(txt,ext,name){
  const toSec=t=>{
    const p=String(t||'').trim().replace(',','.').split(':').map(Number);
    if(p.length===3)return p[0]*3600+p[1]*60+p[2];
    if(p.length===2)return p[0]*60+p[1];
    return 0;
  };
  const fmtSrt=(s,sep=',')=>{
    const v=Math.max(0,s),h=Math.floor(v/3600),m=Math.floor((v%3600)/60),sec=Math.floor(v%60),ms=Math.round((v-Math.floor(v))*1000);
    return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(sec).padStart(2,'0')}${sep}${String(ms).padStart(3,'0')}`;
  };
  const fmtLrc=s=>{const v=Math.max(0,s),m=Math.floor(v/60),sec=(v%60).toFixed(2).padStart(5,'0');return `[${String(m).padStart(2,'0')}:${sec}]`};
  const items=[];
  if(ext==='lrc'){
    txt.split(/\r?\n/).forEach(l=>{const m=l.match(/^\[(\d+:\d+(?:\.\d+)?)\](.*)$/);if(m&&m[2].trim())items.push({s:toSec(m[1]),e:toSec(m[1])+3,tx:m[2].trim()})});
  }else{
    txt.replace(/^WEBVTT[^\n]*\n/,'').trim().split(/\r?\n\r?\n+/).forEach(b=>{
      const ls=b.split(/\r?\n/).filter(Boolean),ti=ls.findIndex(x=>x.includes('-->'));
      if(ti>=0){
        const [a,c]=ls[ti].split('-->');
        items.push({s:toSec(a),e:toSec((c||'').split(/\s+/)[1]||c||a),tx:ls.slice(ti+1).join(' ').replace(/<[^>]+>/g,'')});
      }
    });
  }
  let shift=0,q='';
  const plain=items.map(x=>x.tx).join('\n');enableSpeak(plain);
  const exportSrt=()=>items.map((x,i)=>`${i+1}\n${fmtSrt(x.s+shift,',')} --> ${fmtSrt(Math.max(x.s+0.5,x.e)+shift,',')}\n${x.tx}`).join('\n\n');
  const exportVtt=()=>'WEBVTT\n\n'+items.map(x=>`${fmtSrt(x.s+shift,'.')} --> ${fmtSrt(Math.max(x.s+0.5,x.e)+shift,'.')}\n${x.tx}`).join('\n\n');
  const exportLrc=()=>items.map(x=>`${fmtLrc(x.s+shift)}${x.tx}`).join('\n');
  setAction('保存',[
    {name:'导出为 SRT 字幕',sub:'.srt',fn:()=>dlText(exportSrt(),stemOf(name)+'.srt')},
    {name:'导出为 VTT 字幕',sub:'.vtt',fn:()=>dlText(exportVtt(),stemOf(name)+'.vtt')},
    {name:'导出为 LRC 歌词',sub:'.lrc',fn:()=>dlText(exportLrc(),stemOf(name)+'.lrc')},
    {name:'存为纯文本',sub:'.txt',fn:()=>dlText(plain,stemOf(name)+'.txt')},
    {name:'复制台词',fn:()=>copyTxt(plain)}
  ]);
  $('view').innerHTML=`<div class="vbar"><div class="vbar-g"><span>${items.length} 条字幕</span><span class="ctl-g"><span>时间轴偏移(秒)</span><input type="number" step="0.5" value="0" id="subShift" style="width:74px"></span></div><div class="vbar-g"><input type="search" id="sq" placeholder="搜索台词..."></div></div><div id="slist"></div>`;
  const draw=()=>{
    $('slist').innerHTML=items.filter(x=>!q||x.tx.toLowerCase().includes(q)).map(x=>`<div class="sub-row"><div class="sub-t">${esc(fmtSrt(x.s+shift,'.').slice(0,11))}</div><div>${esc(x.tx)}</div></div>`).join('');
  };
  $('sq').oninput=e=>{q=e.target.value.trim().toLowerCase();draw()};
  $('subShift').oninput=e=>{shift=parseFloat(e.target.value)||0;draw()};
  draw();
}
function renderUnifiedDiff(txt){
  $('view').innerHTML=`<div class="code-box">${txt.replace(/\r\n?/g,'\n').split('\n').map((l,i)=>{const cls=l.startsWith('@@')?'d-hunk':l.startsWith('+')&&!l.startsWith('+++')?'d-add':l.startsWith('-')&&!l.startsWith('---')?'d-del':'';return`<div class="cl ${cls}"><span class="cl-n">${i+1}</span><span class="cl-t">${esc(l)}</span></div>`}).join('')}</div>`;
}
function renderHtml(txt){
  let allowJs=false,vpW='100%',curSrc=txt,pretty=false,srcWrap=true,srcQ='',curTab=0;
  const openTab=()=>{
    const w=window.open('','_blank');
    if(!w){toast('浏览器拦截了新窗口，请允许弹窗后重试');return}
    try{
      w.opener=null;
      const d=w.document;
      d.open();
      d.write('<!doctype html><html><head><meta charset="utf-8"><title>'+esc(S.file?.name||'HTML 沙盒预览')+'</title><style>html,body,iframe{margin:0;padding:0;width:100%;height:100%;border:0;display:block;overflow:hidden;background:#fff}</style></head><body></body></html>');
      d.close();
      const fr=d.createElement('iframe');
      fr.sandbox=allowJs?'allow-scripts allow-forms allow-modals':'allow-forms';
      fr.srcdoc=curSrc;
      d.body.appendChild(fr);
    }catch{toast('新窗口沙盒初始化失败')}
  };
  setAction('新窗口打开',[
    {name:'新窗口打开',fn:openTab},
    {name:'切换脚本运行',fn:()=>{allowJs=!allowJs;if(curTab===0)show(0);toast(allowJs?'已允许页内脚本':'已切回安全沙盒')}},
    {name:'复制源码',fn:()=>copyTxt(curSrc)},
    {name:'导出 HTML 文件',sub:'.html',fn:()=>commitDocSave(curSrc,S.file?.name||'page.html')}
  ]);
  const buildDomTree=(node,depth=0,budget={n:0})=>{
    if(!node||budget.n>450||depth>10)return '';
    if(node.nodeType===3){const t=node.textContent.trim();if(!t)return '';budget.n++;return `<div class="dom-txt" style="padding-left:${depth*14+14}px">${esc(t.slice(0,120))}${t.length>120?'…':''}</div>`}
    if(node.nodeType!==1)return '';
    budget.n++;
    const tag=node.tagName.toLowerCase();
    const id=node.id?`<span class="tok-a">#${esc(node.id)}</span>`:'';
    const cls=typeof node.className==='string'&&node.className.trim()?`<span class="tok-s">.${esc(node.className.trim().split(/\s+/).slice(0,3).join('.'))}</span>`:'';
    const kids=[...node.childNodes].filter(c=>c.nodeType===1||(c.nodeType===3&&c.textContent.trim()));
    if(!kids.length)return `<div class="dom-leaf" style="padding-left:${depth*14+14}px">&lt;<span class="tok-k">${tag}</span>${id}${cls}&gt;</div>`;
    const open=depth<2?' open':'';
    return `<details class="dom-node"${open} style="margin-left:${depth?14:0}px"><summary>&lt;<span class="tok-k">${tag}</span>${id}${cls}&gt; <span class="dom-cnt">(${kids.length})</span></summary>${kids.map(c=>buildDomTree(c,depth+1,budget)).join('')}</details>`;
  };
  const show=idx=>{
    curTab=idx;
    if(idx===0){
      $('view').innerHTML=`<div class="vbar"><div class="vbar-g"><span>HTML 沙盒预览 · ${allowJs?'已允许脚本':'纯静态安全沙盒'}</span></div><div class="vbar-g"><button class="btn sm sub${vpW==='100%'?' on':''}" data-vp="100%">桌面</button><button class="btn sm sub${vpW==='768px'?' on':''}" data-vp="768px">平板</button><button class="btn sm sub${vpW==='390px'?' on':''}" data-vp="390px">手机</button><button class="btn sm sub${allowJs?' on':''}" id="hJs">脚本</button></div></div><div class="html-stage" id="hStage"></div>`;
      const fr=document.createElement('iframe');
      fr.className='pdf-box';
      fr.style.cssText=`width:${vpW};max-width:100%;margin:0 auto;display:block;transition:width .2s ease`;
      fr.sandbox=allowJs?'allow-scripts allow-forms allow-modals':'allow-forms';
      fr.srcdoc=curSrc;
      $('hStage').appendChild(fr);
      $('view').querySelectorAll('[data-vp]').forEach(b=>{b.onclick=()=>{vpW=b.dataset.vp;show(0)}});
      $('hJs').onclick=()=>{allowJs=!allowJs;show(0);toast(allowJs?'已允许页内脚本':'已切回安全沙盒')};
    }else if(idx===1){
      const lines=curSrc.replace(/\r\n?/g,'\n').split('\n');
      $('view').innerHTML=`<div class="vbar"><div class="vbar-g"><span>HTML 源代码 · ${lines.length.toLocaleString()} 行 · ${curSrc.length.toLocaleString()} 字符</span></div><div class="vbar-g"><input type="search" id="hSrcQ" value="${esc(srcQ)}" placeholder="过滤源码 或 :行号" style="width:155px"><button class="btn sm sub${pretty?' on':''}" id="hPretty">${pretty?'还原原始':'格式化'}</button><button class="btn sm sub${srcWrap?' on':''}" id="hWrap">自动换行</button><button class="btn sm sub" id="hCopy">复制</button></div></div><div id="hCodeHost"></div>`;
      const paintSrc=()=>{
        const host=$('hCodeHost');if(!host)return;
        const q=srcQ.trim();
        let idxList=[];
        if(q&&!q.startsWith(':')){
          const ql=q.toLowerCase();
          for(let i=0;i<lines.length;i++){if(lines[i].toLowerCase().includes(ql)){idxList.push(i);if(idxList.length>=1200)break}}
        }else{
          const lim=Math.min(lines.length,3000);
          for(let i=0;i<lim;i++)idxList.push(i);
        }
        host.innerHTML=`<div class="code-box${srcWrap?' softwrap':''}">${q&&!q.startsWith(':')?`<div style="padding:6px 12px;font-size:12px;color:var(--fg2);border-bottom:1px solid var(--border)">匹配 ${idxList.length} 行</div>`:''}${idxList.map(i=>`<div class="cl" data-ln="${i+1}"><span class="cl-n">${i+1}</span><span class="cl-t">${hiHtmlLine(lines[i])}</span></div>`).join('')||'<div style="padding:20px;color:var(--fg3);text-align:center">无匹配源码行</div>'}</div>`;
      };
      paintSrc();
      let t=0;
      $('hSrcQ').oninput=e=>{srcQ=e.target.value;if(srcQ.trim().startsWith(':'))return;clearTimeout(t);t=setTimeout(paintSrc,100)};
      $('hSrcQ').onkeydown=e=>{if(e.key==='Enter'&&/^:\d+$/.test($('hSrcQ').value.trim())){const ln=+$('hSrcQ').value.trim().slice(1);const row=$('hCodeHost')?.querySelector(`.cl[data-ln="${ln}"]`);if(row){row.scrollIntoView({behavior:'smooth',block:'center'});row.classList.add('cl-hi');setTimeout(()=>row.classList.remove('cl-hi'),1600)}}};
      $('hPretty').onclick=()=>{pretty=!pretty;curSrc=pretty?beautifyHtml(txt):txt;show(1)};
      $('hWrap').onclick=()=>{srcWrap=!srcWrap;$('hWrap').classList.toggle('on',srcWrap);paintSrc()};
      $('hCopy').onclick=()=>copyTxt(curSrc);
    }else{
      const doc=new DOMParser().parseFromString(txt,'text/html');
      const title=doc.title||'(无标题)';
      const metas=[...doc.querySelectorAll('meta')].map(m=>({k:m.getAttribute('name')||m.getAttribute('property')||m.getAttribute('http-equiv')||(m.getAttribute('charset')?'charset':''),v:m.getAttribute('content')||m.getAttribute('charset')||''})).filter(x=>x.k||x.v);
      const scripts=[...doc.querySelectorAll('script')].map(s=>s.getAttribute('src')||`(内联脚本 ${s.textContent.length} 字符)`);
      const styles=[...doc.querySelectorAll('link[rel~="stylesheet"],style')].map(s=>s.tagName==='LINK'?s.getAttribute('href'):`(内联样式 ${s.textContent.length} 字符)`);
      const imgs=[...doc.querySelectorAll('img')].map(im=>im.getAttribute('src')||'(无 src)');
      const links=[...doc.querySelectorAll('a[href]')].map(a=>({t:(a.textContent||'').trim().slice(0,50)||a.getAttribute('href'),h:a.getAttribute('href')}));
      const allNodes=doc.querySelectorAll('*').length;
      const listHtml=(arr,empty)=>arr.length?`<ul class="res-list">${arr.slice(0,120).map(x=>`<li><code>${esc(x)}</code></li>`).join('')}</ul>`:`<p class="res-empty">${empty}</p>`;
      $('view').innerHTML=`<div class="dom-insp">
        <div class="dom-kpis">
          <div class="dom-kpi"><span>DOM 节点</span><strong>${allNodes.toLocaleString()}</strong></div>
          <div class="dom-kpi"><span>脚本</span><strong>${scripts.length}</strong></div>
          <div class="dom-kpi"><span>样式</span><strong>${styles.length}</strong></div>
          <div class="dom-kpi"><span>图片</span><strong>${imgs.length}</strong></div>
          <div class="dom-kpi"><span>超链接</span><strong>${links.length}</strong></div>
        </div>
        <div class="card"><div class="card-hd"><span>页面元信息 (Meta / SEO)</span><span>${esc(title)}</span></div>
          ${metas.length?`<div class="meta-grid">${metas.slice(0,24).map(m=>`<div class="meta-row"><span class="meta-k">${esc(m.k)}</span><span class="meta-v">${esc(m.v)}</span></div>`).join('')}</div>`:'<p class="res-empty">未检测到 Meta 标签</p>'}
        </div>
        <div class="card"><div class="card-hd"><span>资源与外链清单</span><div class="vbar-g" id="resTabs"><button class="btn sm sub on" data-rt="sc">脚本 (${scripts.length})</button><button class="btn sm sub" data-rt="st">样式 (${styles.length})</button><button class="btn sm sub" data-rt="im">图片 (${imgs.length})</button><button class="btn sm sub" data-rt="lk">链接 (${links.length})</button></div></div><div id="resBody">${listHtml(scripts,'无脚本资源')}</div></div>
        <div class="card"><div class="card-hd"><span>DOM 结构树</span><span style="font-size:12px;color:var(--fg3)">点击节点展开/折叠</span></div><div class="dom-tree">${buildDomTree(doc.documentElement,0,{n:0})}</div></div>
      </div>`;
      $('resTabs').querySelectorAll('[data-rt]').forEach(b=>{
        b.onclick=()=>{
          $('resTabs').querySelectorAll('[data-rt]').forEach(x=>x.classList.toggle('on',x===b));
          const k=b.dataset.rt;
          $('resBody').innerHTML=k==='sc'?listHtml(scripts,'无脚本资源'):k==='st'?listHtml(styles,'无样式资源'):k==='im'?listHtml(imgs,'无图片资源'):links.length?`<ul class="res-list">${links.slice(0,120).map(l=>`<li><span>${esc(l.t)}</span> <code>${esc(l.h)}</code></li>`).join('')}</ul>`:'<p class="res-empty">无超链接</p>';
        };
      });
    }
  };
  setCenterToggle(['预览','源码','DOM & 资源'],0,show);show(0);
}
function renderMhtml(txt){
  const norm=txt.replace(/\r\n/g,'\n'),bm=norm.match(/boundary="?([^";\n\s]+)"?/i);
  if(!bm){renderHtml(txt);return}
  let mainHtml='';const map=new Map();
  norm.split('--'+bm[1]).slice(1).forEach(seg=>{
    if(seg.startsWith('--'))return;
    const sp=seg.indexOf('\n\n');if(sp<0)return;
    const hRaw=seg.slice(0,sp).trim(),bRaw=seg.slice(sp+2).trim(),h={};
    unfold(hRaw).split('\n').forEach(l=>{const i=l.indexOf(':');if(i>0)h[l.slice(0,i).toLowerCase()]=l.slice(i+1).trim()});
    const ct=(h['content-type']||'').split(';')[0].trim().toLowerCase(),enc=(h['content-transfer-encoding']||'').toLowerCase();
    const loc=(h['content-location']||'').trim(),cid=(h['content-id']||'').replace(/^<|>$/g,'').trim();
    if(ct==='text/html'&&!mainHtml){
      mainHtml=enc==='quoted-printable'?decQP(bRaw):enc==='base64'?new TextDecoder().decode(Uint8Array.from(atob(bRaw.replace(/\s+/g,'')),c=>c.charCodeAt(0))):bRaw;
    }else if(loc||cid){
      try{
        let u8;
        if(enc==='base64')u8=Uint8Array.from(atob(bRaw.replace(/\s+/g,'')),c=>c.charCodeAt(0));
        else u8=new TextEncoder().encode(enc==='quoted-printable'?decQP(bRaw):bRaw);
        const u=mkUrl(new Blob([u8],{type:ct||'application/octet-stream'}));
        if(loc)map.set(loc,u);if(cid)map.set('cid:'+cid,u);
      }catch{}
    }
  });
  let out=mainHtml||txt;
  map.forEach((u,k)=>{out=out.split(k).join(u)});
  renderHtml(out);
}


function renderLargeText(file){
  const CHUNK=1024*1024,pages=Math.max(1,Math.ceil(file.size/CHUNK));let pg=0,curTxt='';
  setAction('保存',[{name:'复制当前页',fn:()=>copyTxt(curTxt)}]);
  $('view').innerHTML=`<div class="vbar"><div class="vbar-g"><span>流式分页 (每页 1 MB) · ${fmtSize(file.size)}</span><button class="btn sm sub" id="ltPrev">上一页</button><span id="ltInfo"></span><button class="btn sm sub" id="ltNext">下一页</button><input type="number" id="ltJump" min="1" max="${pages}" placeholder="跳页" style="width:72px"></div><div class="vbar-g"><input type="search" id="ltQ" placeholder="页内筛选或全文件搜索..."><button class="btn sm pri" id="ltAllSearch" title="使用后台 Web Worker 检索整个大文件">全文件搜索</button></div></div><div id="ltHits"></div><div class="code-box softwrap" id="ltBox"></div>`;
  let ltReqId=0;
  const loadPage=async idx=>{
    const rid=++ltReqId;
    pg=Math.max(0,Math.min(pages-1,idx));
    const start=pg*CHUNK,end=Math.min(file.size,(pg+1)*CHUNK);
    let u8=new Uint8Array(await file.slice(start,end).arrayBuffer());
    if(rid!==ltReqId)return;
    // Align UTF-8 multi-byte boundaries across 1 MB pages so CJK/emoji never shatter into U+FFFD
    let sOff=0,eOff=u8.length;
    if(pg>0){while(sOff<Math.min(4,eOff)&&(u8[sOff]&0xC0)===0x80)sOff++}
    if(end<file.size&&eOff>sOff){
      let back=0;
      while(back<3&&eOff-1-back>sOff&&(u8[eOff-1-back]&0xC0)===0x80)back++;
      const lead=u8[eOff-1-back];
      const need=(lead>=0xF0)?4:(lead>=0xE0)?3:(lead>=0xC0)?2:1;
      if(back+1<need)eOff=eOff-1-back;
    }
    if(sOff>0||eOff<u8.length)u8=u8.subarray(sOff,eOff);
    curTxt=decodeText(u8);
    $('ltInfo').textContent=`${pg+1} / ${pages}`;$('ltPrev').disabled=pg===0;$('ltNext').disabled=pg===pages-1;
    drawLines($('ltQ').value.trim().toLowerCase());
  };
  const drawLines=q=>{
    const ls=curTxt.replace(/\r\n?/g,'\n').split('\n');
    const fil=q?ls.filter(l=>l.toLowerCase().includes(q)):ls;
    $('ltBox').innerHTML=fil.slice(0,3000).map((l,i)=>`<div class="cl"><span class="cl-n">${i+1}</span><span class="cl-t">${esc(l)}</span></div>`).join('');
  };
  $('ltPrev').onclick=()=>loadPage(pg-1);$('ltNext').onclick=()=>loadPage(pg+1);
  $('ltJump').onkeydown=e=>{if(e.key==='Enter'){const n=parseInt(e.target.value,10);if(Number.isFinite(n)&&n>=1)loadPage(n-1)}};
  $('ltQ').oninput=e=>drawLines(e.target.value.trim().toLowerCase());
  $('ltAllSearch').onclick=async()=>{
    const term=$('ltQ').value.trim();if(!term){toast('请先输入搜索关键词');return}
    if(!window.ProEngines?.searchLargeFile){toast('后台搜索 Worker 未就绪');return}
    Prog.show('正在后台 Worker 全文件检索...',0);
    try{
      const hits=await window.ProEngines.searchLargeFile(file,term,false,pct=>Prog.update(`正在后台全文件检索 (${pct}%)...`,pct));
      Prog.hide();
      if(!hits.length){$('ltHits').innerHTML='<div class="card-note" style="margin-bottom:10px">全文件未找到匹配项</div>';return}
      $('ltHits').innerHTML=`<div class="hit-list">${hits.map(h=>`<div class="hit-item" data-boff="${h.byteOffset}"><b>第 ${Math.floor(h.byteOffset/CHUNK)+1} 页</b><span>${esc(h.preview)}</span></div>`).join('')}</div>`;
      $('ltHits').querySelectorAll('[data-boff]').forEach(el=>el.onclick=()=>{loadPage(Math.floor(+el.dataset.boff/CHUNK))});
      toast(`后台检索完成：找到 ${hits.length}${hits.length>=200?'+':''} 处匹配`);
    }catch(err){Prog.hide();toast('检索失败：'+(err?.message||''))}
  };
  loadPage(0);
}


/* ==================== 15. EXTENDED TEXT FORMATS (LOG / LATEX / RST+ADOC+ORG / BIBTEX / HAR) & CODEC/QR ==================== */
function renderLog(txt,name){
  const rawLines=txt.replace(/\r\n?/g,'\n').split('\n');
  let lv='ALL',kw='',kwTimer=0;
  const encOpts=['utf-8','gb18030','big5','shift_jis','utf-16le','windows-1252'];
  const clsOf=l=>/\b(ERROR|FATAL|CRITICAL|EXCEPTION|FAIL)\b|\[ERR/i.test(l)?'err':/\b(WARN|WARNING)\b/i.test(l)?'warn':/\b(DEBUG|TRACE)\b/i.test(l)?'dbg':'info';
  const cnt={err:0,warn:0,info:0,dbg:0};
  const parsed=rawLines.map((l,i)=>{const c=clsOf(l);cnt[c]++;return{i:i+1,l,c}});
  const getFiltered=()=>parsed.filter(x=>(lv==='ALL'||x.c===lv)&&(!kw||x.l.toLowerCase().includes(kw)));
  setAction('保存',[
    {name:'导出当前筛选日志 (.log)',fn:()=>{const f=getFiltered().map(x=>x.l).join('\n');dlText(f,stemOf(name)+'_filtered.log')}},
    {name:'转存 UTF-8 (.txt)',fn:()=>dlText(txt,stemOf(name)+'_utf8.txt')},
    {name:'复制全文',fn:()=>copyTxt(txt)}
  ]);
  const draw=()=>{
    const list=getFiltered();
    const host=$('logHost');if(!host)return;
    if(!list.length){host.innerHTML='<div class="card-note">无匹配日志条目</div>';return}
    mountVirtualLines(host,list.length,idx=>{
      const x=list[idx];
      return`<div class="log-row log-${x.c}"><span class="log-ln">${x.i}</span><span>${esc(x.l)}</span></div>`;
    },24);
  };
  const encSelHtml=S.buf?`<select class="enc-sel" id="logEnc">${encOpts.map(e=>`<option value="${e}"${(S.enc||'utf-8')===e?' selected':''}>${e.toUpperCase()}</option>`).join('')}</select>`:'';
  $('view').innerHTML=`<div class="vbar"><div class="vbar-g" id="logLvBar"><button class="btn sm sub on" data-lv="ALL">全部 (${parsed.length.toLocaleString()})</button><button class="btn sm sub" data-lv="err">ERROR (${cnt.err.toLocaleString()})</button><button class="btn sm sub" data-lv="warn">WARN (${cnt.warn.toLocaleString()})</button><button class="btn sm sub" data-lv="info">INFO (${cnt.info.toLocaleString()})</button>${encSelHtml}</div><div class="vbar-g"><input type="search" id="logKw" placeholder="筛选日志关键词..." style="width:170px"></div></div><div id="logHost"></div>`;
  $('logLvBar').onclick=e=>{
    const b=e.target.closest('[data-lv]');if(!b)return;
    lv=b.dataset.lv;
    $('logLvBar').querySelectorAll('[data-lv]').forEach(x=>x.classList.toggle('on',x===b));
    draw();
  };
  $('logKw').oninput=e=>{clearTimeout(kwTimer);kwTimer=setTimeout(()=>{kw=e.target.value.trim().toLowerCase();draw()},110)};
  if($('logEnc'))$('logEnc').onchange=e=>{if(!S.buf)return;renderLog(decodeText(new Uint8Array(S.buf),e.target.value),name)};
  draw();
}

function renderInlineSourceBox(txt,ext){
  const lines=String(txt||'').replace(/\r\n?/g,'\n').split('\n');
  $('view').innerHTML='<div id="inSrcHost"></div>';
  mountVirtualLines($('inSrcHost'),lines.length,i=>`<div class="cl"><span class="cl-n">${i+1}</span><span class="cl-t">${hiCodeCached(lines[i],ext)}</span></div>`,22);
}
function renderLatex(txt,name){
  const bodyM=txt.match(/\\begin\{document\}([\s\S]*?)\\end\{document\}/);
  let body=bodyM?bodyM[1]:txt;
  const title=(txt.match(/\\title\{([^}]+)\}/)||[])[1]||'';
  const author=(txt.match(/\\author\{([^}]+)\}/)||[])[1]||'';
  body=body.replace(/(^|[^\\])%.*$/gm,'$1')
    .replace(/\\maketitle/g,'')
    .replace(/\\section\*?\{([^}]+)\}/g,'\n## $1\n')
    .replace(/\\subsection\*?\{([^}]+)\}/g,'\n### $1\n')
    .replace(/\\subsubsection\*?\{([^}]+)\}/g,'\n#### $1\n')
    .replace(/\\textbf\{([^}]+)\}/g,'**$1**')
    .replace(/\\textit\{([^}]+)\}/g,'*$1*')
    .replace(/\\emph\{([^}]+)\}/g,'*$1*')
    .replace(/\\texttt\{([^}]+)\}/g,'`$1`')
    .replace(/\\begin\{(?:itemize|enumerate)\}/g,'\n')
    .replace(/\\end\{(?:itemize|enumerate)\}/g,'\n')
    .replace(/\\item\s+/g,'- ')
    .replace(/\\begin\{(?:equation\*?|align\*?|gather\*?)\}([\s\S]*?)\\end\{(?:equation\*?|align\*?|gather\*?)\}/g,'\n$$\n$1\n$$\n');
  const md=(title?`# ${title}\n\n`:'')+(author?`> ${author}\n\n`:'')+body;
  const toc=[],rendered=`<article class="md" id="texPv">${mdToHtml(md,toc)}</article>`;
  setAction('保存',[
    {name:'存为 PDF / 打印',fn:()=>printHtml(name,rendered)},
    {name:'导出为图片',sub:'.png',fn:()=>exportViewAsPng($('texPv')||$('view'),stemOf(name)+'.png')},
    {name:'转为 Markdown',sub:'.md',fn:()=>dlText(md,stemOf(name)+'.md')},
    {name:'复制 LaTeX 源码',fn:()=>copyTxt(txt)}
  ]);
  const show=idx=>{
    $('page').classList.toggle('wide',idx===1);
    if(idx===0){$('view').innerHTML=rendered;hydrateMdContainer($('texPv'));enableSpeak($('view').textContent);if(toc.length>=2)mountTocSidebar(toc)}
    else{stopSpeak();$('speakBtn').classList.add('hidden');renderInlineSourceBox(txt,'tex')}
  };
  setCenterToggle(['阅读','源码'],0,show);show(0);
}

function renderStructuredText(txt,ext,name){
  const lines=txt.replace(/\r\n?/g,'\n').split('\n');
  const mdLines=[];
  for(let i=0;i<lines.length;i++){
    const l=lines[i],nx=lines[i+1]||'';
    if(ext==='org'){
      const m=l.match(/^(\*+)\s+(.*)/);
      if(m){mdLines.push('#'.repeat(Math.min(4,m[1].length))+' '+m[2]);continue}
    }else if(ext==='adoc'||ext==='asciidoc'){
      const m=l.match(/^(=+)\s+(.*)/);
      if(m){mdLines.push('#'.repeat(Math.min(4,m[1].length))+' '+m[2]);continue}
    }else if(ext==='rst'){
      if(l.trim()&&/^[=\-~^`+#*]{3,}$/.test(nx.trim())){
        const lvl=nx[0]==='='?1:nx[0]==='-'?2:3;
        mdLines.push('#'.repeat(lvl)+' '+l.trim());i++;continue;
      }
    }
    mdLines.push(l);
  }
  const md=mdLines.join('\n'),toc=[],rendered=`<article class="md" id="stPv">${mdToHtml(md,toc)}</article>`;
  setAction('保存',[
    {name:'存为 PDF / 打印',fn:()=>printHtml(name,rendered)},
    {name:'导出为图片',sub:'.png',fn:()=>exportViewAsPng($('stPv')||$('view'),stemOf(name)+'.png')},
    {name:'转为 Markdown',sub:'.md',fn:()=>dlText(md,stemOf(name)+'.md')},
    {name:'复制全文',fn:()=>copyTxt(txt)}
  ]);
  const show=idx=>{
    $('page').classList.toggle('wide',idx===1);
    if(idx===0){$('view').innerHTML=rendered;hydrateMdContainer($('stPv'));enableSpeak($('view').textContent);if(toc.length>=2)mountTocSidebar(toc)}
    else{stopSpeak();$('speakBtn').classList.add('hidden');renderInlineSourceBox(txt,ext)}
  };
  setCenterToggle(['阅读','源码'],0,show);show(0);
}

function renderBibtex(txt,name){
  const entries=[];
  const re=/@(\w+)\s*\{\s*([^,\s]+)\s*,([\s\S]*?)\n\}/g;
  let m;
  while((m=re.exec(txt))!==null){
    const fields={};
    for(const fm of m[3].matchAll(/(\w+)\s*=\s*(?:\{([\s\S]*?)\}|"([\s\S]*?)"|(\d+))/g)){
      fields[fm[1].toLowerCase()]=(fm[2]??fm[3]??fm[4]??'').replace(/\s+/g,' ').trim();
    }
    entries.push({type:m[1],key:m[2],f:fields});
  }
  if(!entries.length){renderCode(txt,'bib');return}
  const fmtGb=e=>`${e.f.author||'未知作者'}. ${e.f.title||e.key}[J]. ${e.f.journal||e.f.booktitle||e.f.publisher||''}${e.f.year?', '+e.f.year:''}.`;
  const fmtApa=e=>`${e.f.author||'Unknown'} (${e.f.year||'n.d.'}). ${e.f.title||e.key}. ${e.f.journal||e.f.booktitle||''}.`;
  const cards=entries.map((e,i)=>`<div class="bib-card"><div class="bib-t">${i+1}. ${esc(e.f.title||e.key)}</div><div class="bib-m">${esc(e.f.author||'')} ${e.f.year?`(${esc(e.f.year)})`:''} · <em>${esc(e.f.journal||e.f.booktitle||e.type)}</em> · <code>${esc(e.key)}</code></div><div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn sm sub" data-gb="${i}">复制 GB/T 7714</button><button class="btn sm sub" data-apa="${i}">复制 APA</button></div></div>`).join('');
  setAction('保存',[
    {name:'复制全部 GB/T 7714 引用',fn:()=>copyTxt(entries.map(fmtGb).join('\n'))},
    {name:'复制全部 APA 引用',fn:()=>copyTxt(entries.map(fmtApa).join('\n'))},
    {name:'存为 PDF / 打印',fn:()=>printHtml(name,cards)}
  ]);
  const show=idx=>{
    if(idx===0){
      $('view').innerHTML=`<div style="max-width:860px;margin:0 auto">${cards}</div>`;
      $('view').querySelectorAll('[data-gb]').forEach(b=>b.onclick=()=>copyTxt(fmtGb(entries[+b.dataset.gb]),'已复制 GB/T 7714 引用'));
      $('view').querySelectorAll('[data-apa]').forEach(b=>b.onclick=()=>copyTxt(fmtApa(entries[+b.dataset.apa]),'已复制 APA 引用'));
    }else renderCode(txt,'bib');
  };
  setCenterToggle(['文献卡片','源码'],0,show);show(0);
}


/* ==================== 16. v3.0 COMMAND PALETTE / FOCUS MODE / MERMAID / TORRENT / DIFF ==================== */
async function renderMermaid(txt,name){
  const isDark=document.documentElement.dataset.theme==='dark';
  let svgHtml='';
  if(window.ProEngines?.renderMermaidSvg){
    try{svgHtml=await window.ProEngines.renderMermaidSvg(txt,isDark,Prog)}
    catch(e){Prog.hide();toast('Mermaid 渲染失败：'+(e?.message||''))}
  }
  const dlPng=()=>{
    const svgEl=$('view').querySelector('.mmd-box svg');if(!svgEl)return;
    const s=new XMLSerializer().serializeToString(svgEl);
    const img=new Image(),u=URL.createObjectURL(new Blob([s],{type:'image/svg+xml;charset=utf-8'}));
    img.onload=()=>{
      const cv=document.createElement('canvas');cv.width=(img.naturalWidth||900)*2;cv.height=(img.naturalHeight||600)*2;
      const ctx=cv.getContext('2d');ctx.fillStyle=isDark?'#16181d':'#ffffff';ctx.fillRect(0,0,cv.width,cv.height);
      ctx.drawImage(img,0,0,cv.width,cv.height);URL.revokeObjectURL(u);
      cv.toBlob(b=>{if(b)dlBlob(b,stemOf(name)+'.png');cv.width=0;cv.height=0},'image/png');
    };
    img.src=u;
  };
  setAction('保存',[
    {name:'导出矢量 SVG',sub:'.svg',fn:()=>svgHtml?dlText(svgHtml,stemOf(name)+'.svg','image/svg+xml'):toast('暂无矢量图')},
    {name:'导出 PNG',sub:'.png',fn:dlPng},
    {name:'复制 Mermaid 源码',fn:()=>copyTxt(txt)}
  ]);
  const show=idx=>{
    if(idx===0)$('view').innerHTML=svgHtml?`<div class="mmd-box">${svgHtml}</div>`:'<div class="card-note">Mermaid 渲染未就绪，请切换「源码」查看</div>';
    else renderCode(txt,'mmd');
  };
  setCenterToggle(['矢量图表','源码'],0,show);show(0);
}


Object.assign(VP, {
  renderBinaryDiff, renderTwoFileDiff, texToMml, resolveLocalAsset, slugHeading, mdToHtml, hydrateMdContainer,
  bindMdEditorShortcuts, renderMarkdown, renderRtf, renderWebShortcut, renderIpynb, hiHtmlLine,
  hiCode, extractCodeSymbols, beautifyHtml, hiCodeCached, mountVirtualLines, renderAnsiLine,
  renderCode, renderJson, fmtIcsDate, decMimeWord, decQP, renderSubtitles, renderUnifiedDiff,
  renderHtml, renderMhtml, renderLargeText, renderLog, renderInlineSourceBox, renderLatex, renderStructuredText,
  renderBibtex, renderMermaid, GREEK, BIGOP, BB, toCsvStr, unfold
});
})();
