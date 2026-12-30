/* ==========================================================================
   Preview · js/viewers-data.js
   Virtual Tables, Charts, SQLite, Geo, Mail, Network & Scientific Data Viewers
   ========================================================================== */
(() => {
'use strict';
const VP = window.VP = window.VP || {};
const {
  $, Prog, S, copyTxt, decMimeWord, decQP, decodeText, dlBlob, dlText, esc, exportCanvasPng,
  exportViewAsPng, fmtIcsDate, fmtSize, hiCode, hiCodeCached, injectMailCsp, isImeEvent, mountVirtualLines,
  observeResize, renderCode, renderHtml, renderJson, renderLargeText, setAction, setCenterToggle,
  stemOf, toCsvStr, toOwnBuf, toast, unfold, updateStatusBar
} = VP;
const openFile = (...a) => VP.openFile?.(...a);
const renderHex = (...a) => VP.renderHex?.(...a);
const renderUnknownBinary = (...a) => VP.renderUnknownBinary?.(...a);

/* ==================== 5. TABLE + COLUMN STATS + CHART ==================== */
function parseCsv(txt,sep){
  const rows=[];let row=[],cur='',q=false;
  for(let i=0;i<txt.length;i++){
    const c=txt[i];
    if(q){if(c==='"'&&txt[i+1]==='"'){cur+='"';i++}else if(c==='"')q=false;else cur+=c}
    else{if(c==='"')q=true;else if(c===sep){row.push(cur);cur=''}else if(c==='\n'||c==='\r'){if(c==='\r'&&txt[i+1]==='\n')i++;row.push(cur);if(row.some(x=>x!==''))rows.push(row);row=[];cur=''}else cur+=c}
  }
  if(cur||row.length){row.push(cur);rows.push(row)}
  return rows;
}
function drawChart(cv,head,body,xCol,yCol,kind){
  const dpr=devicePixelRatio||1,w=cv.clientWidth||700,h=cv.clientHeight||400;
  cv.width=w*dpr;cv.height=h*dpr;const ctx=cv.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);
  const dk=document.documentElement.dataset.theme==='dark',fg=dk?'#9ca3b0':'#5c616d',grid=dk?'rgba(255,255,255,.08)':'rgba(0,0,0,.07)',acc=dk?'#60a5fa':'#2563eb';
  ctx.clearRect(0,0,w,h);
  const pts=body.slice(0,500).map((r,idx)=>({x:r[xCol]??String(idx+1),y:parseFloat(r[yCol])})).filter(p=>Number.isFinite(p.y));
  if(!pts.length){ctx.fillStyle=fg;ctx.font='13px sans-serif';ctx.fillText('该列无有效数值',24,40);return}
  const pad={l:58,r:24,t:24,b:44},pw=w-pad.l-pad.r,ph=h-pad.t-pad.b;
  let mn=Math.min(...pts.map(p=>p.y)),mx=Math.max(...pts.map(p=>p.y));
  if(kind==='bar'&&mn>0)mn=0;if(mn===mx){mn-=1;mx+=1}
  const mapY=v=>pad.t+ph-(v-mn)/(mx-mn)*ph;
  ctx.strokeStyle=grid;ctx.lineWidth=1;ctx.fillStyle=fg;ctx.font='11px ui-monospace,monospace';ctx.textAlign='right';
  for(let k=0;k<=4;k++){const v=mn+(mx-mn)*(k/4),y=mapY(v);ctx.beginPath();ctx.moveTo(pad.l,y);ctx.lineTo(w-pad.r,y);ctx.stroke();ctx.fillText(Math.abs(v)>=1000?v.toFixed(0):+v.toFixed(2),pad.l-8,y+4)}
  const n=pts.length;
  if(kind==='bar'){const bw=Math.max(2,Math.min(36,(pw/n)*.72));ctx.fillStyle=acc;pts.forEach((p,i)=>{const x=pad.l+(i+.5)*(pw/n)-bw/2,y=mapY(p.y),y0=mapY(Math.max(mn,0));ctx.fillRect(x,Math.min(y,y0),bw,Math.max(1,Math.abs(y0-y)))})}
  else if(kind==='line'){ctx.strokeStyle=acc;ctx.lineWidth=2;ctx.beginPath();pts.forEach((p,i)=>{const x=pad.l+(n===1?pw/2:i/(n-1)*pw),y=mapY(p.y);i===0?ctx.moveTo(x,y):ctx.lineTo(x,y)});ctx.stroke()}
  else{ctx.fillStyle=acc;pts.forEach((p,i)=>{const x=pad.l+(n===1?pw/2:i/(n-1)*pw),y=mapY(p.y);ctx.beginPath();ctx.arc(x,y,3.5,0,Math.PI*2);ctx.fill()})}
  ctx.fillStyle=fg;ctx.textAlign='center';
  const step=Math.max(1,Math.ceil(n/8));
  for(let i=0;i<n;i+=step){const x=kind==='bar'?pad.l+(i+.5)*(pw/n):pad.l+(n===1?pw/2:i/(n-1)*pw);ctx.fillText(String(pts[i].x).slice(0,12),x,h-16)}
}
function renderTableData(head,body,name,extraHtml=''){
  const numCols=head.map((_,i)=>i).filter(i=>body.slice(0,50).some(r=>r[i]!==''&&Number.isFinite(parseFloat(r[i]))));
  setAction('保存',[
    {name:'存为 Excel',sub:'.xlsx',fn:async()=>{if(!window.ProEngines?.exportRowsToXlsx){toast('Excel 导出引擎未就绪');return}try{const b=await window.ProEngines.exportRowsToXlsx([head,...body],stemOf(name).slice(0,28)||'Sheet1',Prog);Prog.hide();dlBlob(b,stemOf(name)+'.xlsx')}catch(e){Prog.hide();toast('导出失败：'+e.message)}}},
    {name:'存为 CSV',fn:()=>dlText('\uFEFF'+toCsvStr([head,...body]),stemOf(name)+'.csv','text/csv;charset=utf-8')},
    {name:'存为 JSON',fn:()=>dlText(JSON.stringify(body.map(r=>Object.fromEntries(head.map((h,i)=>[h||`列${i+1}`,r[i]??'']))),null,2),stemOf(name)+'.json','application/json')},
    {name:'存为 Markdown 表格',sub:'.md',fn:()=>{const escM=s=>String(s??'').replace(/\|/g,'\\|').replace(/\n/g,' ');const md=['| '+head.map(escM).join(' | ')+' |','| '+head.map(()=>'---').join(' | ')+' |',...body.map(r=>'| '+head.map((_,i)=>escM(r[i]??'')).join(' | ')+' |')].join('\n');dlText(md,stemOf(name)+'.md')}},
    {name:'导出 SQL INSERT',sub:'.sql',fn:()=>{const tbl=stemOf(name).replace(/[^a-zA-Z0-9_]/g,'_')||'data_table';const cols=head.map((h,i)=>'`'+(h||`col_${i+1}`).replace(/`/g,'')+'`').join(', ');const sql=body.map(r=>`INSERT INTO \`${tbl}\` (${cols}) VALUES (${head.map((_,i)=>{const v=r[i]??'';return v===''?'NULL':Number.isFinite(+v)&&String(+v)===String(v).trim()?v:`'${String(v).replace(/'/g,"''")}'`}).join(', ')});`).join('\n');dlText(sql,stemOf(name)+'.sql')}},
    {name:'存为 PDF / 打印',fn:()=>print()},
    {name:'导出为图片',sub:'.png',fn:()=>mode===1?exportCanvasPng('chCv',stemOf(name)+'_图表.png'):exportViewAsPng(stemOf(name)+'.png')}
  ]);
  let mode=0,q='',sc=-1,sd=1,selCol=numCols[0]??-1,xCol=0,yCol=numCols[0]??0,ckind='line',rowLim=500,qt=0;
  const drawTable=()=>{
    let list=q?body.filter(r=>r.some(c=>(c||'').toLowerCase().includes(q))):body.slice();
    if(sc>=0)list.sort((a,b)=>{const av=a[sc]||'',bv=b[sc]||'',na=+av,nb=+bv;return(!isNaN(na)&&!isNaN(nb)&&av!==''&&bv!=='')?(na-nb)*sd:av.localeCompare(bv,'zh-CN')*sd});
    let statHtml='';
    if(selCol>=0){
      const colVals=list.map(r=>r[selCol]).filter(v=>v!==undefined&&String(v).trim()!=='');
      const nums=colVals.map(Number).filter(Number.isFinite);
      if(nums.length){
        const sum=nums.reduce((a,b)=>a+b,0),avg=sum/nums.length,mn=Math.min(...nums),mx=Math.max(...nums);
        statHtml=`<div class="stat-bar"><span>列「<b>${esc(head[selCol]||`列${selCol+1}`)}</b>」</span><span>计数 <b>${colVals.length}</b></span><span>求和 <b>${+sum.toFixed(2)}</b></span><span>均值 <b>${+avg.toFixed(2)}</b></span><span>最小 <b>${+mn.toFixed(2)}</b></span><span>最大 <b>${+mx.toFixed(2)}</b></span></div>`;
      }else statHtml=`<div class="stat-bar"><span>列「<b>${esc(head[selCol]||`列${selCol+1}`)}</b>」</span><span>非空 <b>${colVals.length}</b></span><span>去重 <b>${new Set(colVals).size}</b></span></div>`;
    }
    const useVirt=list.length>300;
    $('tCnt').textContent=`${list.length.toLocaleString()} 行 · ${head.length} 列${useVirt?' · 虚拟滚动':''}`;
    if(!useVirt){
      $('tBody').innerHTML=`<div class="tbl-wrap"><table class="tbl" id="ctbl"><thead><tr>${head.map((h,i)=>`<th class="sort${selCol===i?' sel':''}" data-i="${i}">${esc(h)}${sc===i?(sd>0?' ↑':' ↓'):''}</th>`).join('')}</tr></thead><tbody>${list.map(r=>`<tr>${head.map((_,i)=>`<td>${esc(r[i]||'')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>${statHtml}`;
    }else{
      const ROW_H=36,OVERSCAN=15,colSpan=Math.max(1,head.length);
      $('tBody').innerHTML=`<div class="tbl-wrap vt-wrap" id="vtScroll"><table class="tbl" id="ctbl"><thead><tr>${head.map((h,i)=>`<th class="sort${selCol===i?' sel':''}" data-i="${i}">${esc(h)}${sc===i?(sd>0?' ↑':' ↓'):''}</th>`).join('')}</tr></thead><tbody id="vtBody"></tbody></table></div>${statHtml}`;
      const scroller=$('vtScroll'),tb=$('vtBody');let raf=0;
      const paintVirt=()=>{
        raf=0;
        const st=scroller.scrollTop,vh=scroller.clientHeight||520;
        const start=Math.max(0,Math.floor(st/ROW_H)-OVERSCAN);
        const end=Math.min(list.length,Math.ceil((st+vh)/ROW_H)+OVERSCAN);
        const topH=start*ROW_H,botH=(list.length-end)*ROW_H;
        const rowsHtml=list.slice(start,end).map(r=>`<tr>${head.map((_,i)=>`<td>${esc(r[i]||'')}</td>`).join('')}</tr>`).join('');
        tb.innerHTML=(topH?`<tr style="height:${topH}px"><td colspan="${colSpan}" style="padding:0;border:0"></td></tr>`:'')+rowsHtml+(botH?`<tr style="height:${botH}px"><td colspan="${colSpan}" style="padding:0;border:0"></td></tr>`:'');
      };
      scroller.onscroll=()=>{if(!raf)raf=requestAnimationFrame(paintVirt)};
      paintVirt();
    }
    $('ctbl').querySelectorAll('th.sort').forEach(th=>th.onclick=()=>{const i=+th.dataset.i;selCol=i;sd=sc===i?-sd:1;sc=i;drawTable()});
  };
  const draw=()=>{
    if(mode===0){
      $('view').innerHTML=`<div class="vbar"><div class="vbar-g"><span id="tCnt"></span>${extraHtml}</div><div class="vbar-g"><input type="search" id="cq" value="${esc(q)}" placeholder="搜索..."></div></div><div id="tBody"></div>`;
      $('cq').oninput=e=>{clearTimeout(qt);const val=e.target.value.trim().toLowerCase();qt=setTimeout(()=>{q=val;rowLim=500;drawTable()},120)};
      drawTable();
    }else{
      $('view').innerHTML=`<div class="vbar"><div class="vbar-g"><span>X 轴</span><select id="cx">${head.map((h,i)=>`<option value="${i}" ${i===xCol?'selected':''}>${esc(h||`列${i+1}`)}</option>`).join('')}</select><span>Y 轴</span><select id="cy">${numCols.map(i=>`<option value="${i}" ${i===yCol?'selected':''}>${esc(head[i]||`列${i+1}`)}</option>`).join('')}</select><select id="ck"><option value="line" ${ckind==='line'?'selected':''}>折线</option><option value="bar" ${ckind==='bar'?'selected':''}>柱状</option><option value="scatter" ${ckind==='scatter'?'selected':''}>散点</option></select></div></div><canvas class="chart-cv" id="chCv"></canvas>`;
      const redraw=()=>drawChart($('chCv'),head,body,xCol,yCol,ckind);
      $('cx').onchange=e=>{xCol=+e.target.value;redraw()};$('cy').onchange=e=>{yCol=+e.target.value;redraw()};$('ck').onchange=e=>{ckind=e.target.value;redraw()};
      observeResize($('chCv'),redraw);redraw();
    }
  };
  if(numCols.length)setCenterToggle(['表格','图表'],0,idx=>{mode=idx;draw()});
  draw();
}
function detectCsvSep(txt){
  const sample=String(txt||'').replace(/\r\n?/g,'\n').split('\n').filter(l=>l.trim()).slice(0,15);
  if(!sample.length)return ',';
  const cands=[',',';','\t','|'];
  let best=',',bestScore=-1;
  for(const sep of cands){
    const counts=sample.map(line=>{
      let q=false,cnt=0;
      for(let i=0;i<line.length;i++){
        const ch=line[i];
        if(ch==='"'){if(q&&line[i+1]==='"')i++;else q=!q}
        else if(!q&&ch===sep)cnt++;
      }
      return cnt;
    });
    const minC=Math.min(...counts),maxC=Math.max(...counts),avg=counts.reduce((a,b)=>a+b,0)/counts.length;
    if(avg<=0)continue;
    const consistent=minC>0&&maxC-minC<=Math.max(1,Math.floor(avg*0.25));
    const score=(consistent?1000:0)+avg*10-(maxC-minC)*5;
    if(score>bestScore){bestScore=score;best=sep}
  }
  return best;
}
function renderCsv(txt,sep,name){
  let curSep=sep==='auto'?detectCsvSep(txt):(sep||',');
  const drawWithSep=s=>{
    curSep=s;
    const rows=parseCsv(txt,curSep);
    if(!rows.length){$('view').innerHTML='<div class="card-note">空表格</div>';return}
    const maxCols=Math.max(1,...rows.slice(0,100).map(r=>r.length));
    const head=Array.from({length:maxCols},(_,i)=>rows[0][i]||'');
    const body=rows.slice(1);
    const sepSel=`<select id="csvSepSel" class="enc-sel" title="分隔符"><option value=","${curSep===','?' selected':''}>逗号 (,)</option><option value=";"${curSep===';'?' selected':''}>分号 (;)</option><option value="tab"${curSep==='\t'?' selected':''}>制表符 (Tab)</option><option value="|"${curSep==='|'?' selected':''}>竖线 (|)</option></select>`;
    renderTableData(head,body,name,sepSel);
    if($('csvSepSel'))$('csvSepSel').onchange=e=>drawWithSep(e.target.value==='tab'?'\t':e.target.value);
  };
  drawWithSep(curSep);
}
async function renderCsvStreamingFile(file,sep,name,openId=S.openSeq){
  let curSep=sep||'auto';
  const loadWithSep=async s=>{
    curSep=s;
    Prog.show(`正在后台 Worker 流式解析表格 (${fmtSize(file.size)})...`,0);
    try{
      const res=await window.ProEngines.parseCsvStreaming(file,curSep,100000,pct=>Prog.update(`正在后台流式解析表格 (${pct}%)...`,pct));
      Prog.hide();
      if(openId!==S.openSeq)return;
      if(res.encoding)S.enc=res.encoding;
      updateStatusBar?.();
      if(!res.head.length&&!res.rows.length){$('view').innerHTML='<div class="card-note">空表格</div>';return}
      const actSep=res.sep||',';
      const truncNote=res.truncated?`<span style="color:var(--warn);font-size:11.5px">前 100,000 / 共 ${res.totalRows.toLocaleString()} 行</span>`:'';
      const sepSel=`<select id="csvSepSel" class="enc-sel" title="分隔符"><option value=","${actSep===','?' selected':''}>逗号 (,)</option><option value=";"${actSep===';'?' selected':''}>分号 (;)</option><option value="tab"${actSep==='\t'?' selected':''}>制表符 (Tab)</option><option value="|"${actSep==='|'?' selected':''}>竖线 (|)</option></select>${truncNote}`;
      renderTableData(res.head,res.rows,name,sepSel);
      if($('csvSepSel'))$('csvSepSel').onchange=e=>loadWithSep(e.target.value==='tab'?'\t':e.target.value);
    }catch(err){
      Prog.hide();
      if(err?.message==='CANCELED'||openId!==S.openSeq)return;
      renderLargeText(file);
    }
  };
  await loadWithSep(curSep);
}

/* ==================== 6. GEO / XML / CONFIG / ICS / VCF / EML ==================== */
function haversine(a,b){const R=6371,rad=Math.PI/180,dLat=(b[1]-a[1])*rad,dLon=(b[0]-a[0])*rad;return 2*R*Math.asin(Math.sqrt(Math.sin(dLat/2)**2+Math.cos(a[1]*rad)*Math.cos(b[1]*rad)*Math.sin(dLon/2)**2))}
function renderGeo(txt,ext,name){
  const lines=[],polys=[],pts=[],eles=[];
  if(ext==='geojson'){
    try{const walk=o=>{if(!o)return;if(o.type==='FeatureCollection')o.features?.forEach(walk);else if(o.type==='Feature')walk(o.geometry);else if(o.type==='Point')pts.push(o.coordinates);else if(o.type==='MultiPoint')o.coordinates?.forEach(p=>pts.push(p));else if(o.type==='LineString')lines.push(o.coordinates);else if(o.type==='MultiLineString')o.coordinates?.forEach(l=>lines.push(l));else if(o.type==='Polygon')o.coordinates?.[0]&&polys.push(o.coordinates[0]);else if(o.type==='MultiPolygon')o.coordinates?.forEach(p=>p[0]&&polys.push(p[0]));else if(o.type==='GeometryCollection')o.geometries?.forEach(walk)};walk(JSON.parse(txt))}catch{renderCode(txt,'json');return}
  }else if(ext==='gpx'){
    const doc=new DOMParser().parseFromString(txt,'application/xml'),trk=[];
    [...doc.querySelectorAll('trkpt,rtept')].forEach(el=>{const lon=+el.getAttribute('lon'),lat=+el.getAttribute('lat'),ele=el.querySelector('ele')?.textContent;if(Number.isFinite(lon)&&Number.isFinite(lat)){trk.push([lon,lat]);if(ele!=null&&Number.isFinite(+ele))eles.push(+ele)}});
    if(trk.length)lines.push(trk);
    [...doc.querySelectorAll('wpt')].forEach(el=>{const lon=+el.getAttribute('lon'),lat=+el.getAttribute('lat');if(Number.isFinite(lon)&&Number.isFinite(lat))pts.push([lon,lat])});
  }else{
    const doc=new DOMParser().parseFromString(txt,'application/xml');
    [...doc.getElementsByTagName('coordinates')].forEach(el=>{const arr=el.textContent.trim().split(/\s+/).map(s=>s.split(',').map(Number)).filter(p=>p.length>=2&&Number.isFinite(p[0]));if(arr.length===1)pts.push(arr[0]);else if(arr.length>1){lines.push(arr);arr.forEach(p=>{if(Number.isFinite(p[2])&&p[2]!==0)eles.push(p[2])})}});
  }
  const all=[...pts,...lines.flat(),...polys.flat()];if(!all.length){renderXml(txt);return}
  let dist=0;lines.forEach(l=>{for(let i=1;i<l.length;i++)dist+=haversine(l[i-1],l[i])});
  const show=idx=>{
    if(idx===1){$('view').innerHTML=`<div class="code-box">${txt.split('\n').slice(0,1000).map((l,i)=>`<div class="cl"><span class="cl-n">${i+1}</span><span class="cl-t">${esc(l)}</span></div>`).join('')}</div>`;return}
    $('view').innerHTML=`${dist>0?`<div class="vbar"><div class="vbar-g"><span>总里程 ${dist.toFixed(2)} km</span></div></div>`:''}<canvas class="cv-box" id="geoCv"></canvas>`;
    const cv=$('geoCv'),ctx=cv.getContext('2d');
    let mnX=Infinity,mxX=-Infinity,mnY=Infinity,mxY=-Infinity;
    for(const p of all){if(p[0]<mnX)mnX=p[0];if(p[0]>mxX)mxX=p[0];if(p[1]<mnY)mnY=p[1];if(p[1]>mxY)mxY=p[1]}
    const cosL=Math.cos(((mnY+mxY)/2)*Math.PI/180)||1;let panX=0,panY=0,zm=1,drag=false,lx=0,ly=0;
    const paint=()=>{
      const dpr=devicePixelRatio||1,w=cv.clientWidth,h=cv.clientHeight;if(!w||!h)return;
      if(cv.width!==w*dpr||cv.height!==h*dpr){cv.width=w*dpr;cv.height=h*dpr}
      ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
      const sc=Math.min((w-64)/Math.max((mxX-mnX)*cosL,1e-5),(h-64)/Math.max(mxY-mnY,1e-5))*zm,cx=(mnX+mxX)/2,cy=(mnY+mxY)/2;
      const P=([lon,lat])=>[w/2+panX+(lon-cx)*cosL*sc,h/2+panY-(lat-cy)*sc];
      const dk=document.documentElement.dataset.theme==='dark';
      ctx.fillStyle=dk?'rgba(96,165,250,.18)':'rgba(37,99,235,.14)';ctx.strokeStyle=dk?'#60a5fa':'#2563eb';ctx.lineWidth=1.8;
      for(const poly of polys){ctx.beginPath();poly.forEach((p,i)=>{const[x,y]=P(p);i?ctx.lineTo(x,y):ctx.moveTo(x,y)});ctx.closePath();ctx.fill();ctx.stroke()}
      for(const ln of lines){ctx.beginPath();ln.forEach((p,i)=>{const[x,y]=P(p);i?ctx.lineTo(x,y):ctx.moveTo(x,y)});ctx.stroke()}
      ctx.fillStyle=dk?'#f87171':'#dc2626';for(const pt of pts){const[x,y]=P(pt);ctx.beginPath();ctx.arc(x,y,4,0,Math.PI*2);ctx.fill()}
    };
    cv.onpointerdown=e=>{drag=true;lx=e.clientX;ly=e.clientY;cv.setPointerCapture(e.pointerId)};
    cv.onpointermove=e=>{if(!drag)return;panX+=e.clientX-lx;panY+=e.clientY-ly;lx=e.clientX;ly=e.clientY;paint()};
    cv.onpointerup=()=>drag=false;cv.onwheel=e=>{e.preventDefault();zm=Math.max(.3,Math.min(20,zm*(e.deltaY>0?.9:1.1)));paint()};
    observeResize(cv,paint);paint();
  };
  setAction('保存',[{name:'导出轨迹图',sub:'.png',fn:()=>exportCanvasPng('geoCv',stemOf(name)+'.png')},{name:'存为 PDF / 打印',fn:()=>print()}]);
  setCenterToggle(['轨迹','源码'],0,show);show(0);
}
function renderXml(txt){
  const doc=new DOMParser().parseFromString(txt,'application/xml'),err=doc.querySelector('parsererror');
  const xnode=(el,d)=>{
    const attrs=[...el.attributes].map(a=>` <span class="tb">${esc(a.name)}</span>=<span class="ts">"${esc(a.value)}"</span>`).join(''),kids=[...el.children];
    if(!kids.length)return`<div class="trow">&lt;<span class="tk">${esc(el.tagName)}</span>${attrs}&gt;${esc(el.textContent.trim())}&lt;/<span class="tk">${esc(el.tagName)}</span>&gt;</div>`;
    return`<details ${d<2?'open':''}><summary>&lt;<span class="tk">${esc(el.tagName)}</span>${attrs}&gt; <span class="tu">(${kids.length})</span></summary>${kids.map(k=>xnode(k,d+1)).join('')}</details>`;
  };
  const show=idx=>{$('view').innerHTML=idx===0&&!err?`<div class="tree">${xnode(doc.documentElement,0)}</div>`:`<div class="code-box">${txt.split('\n').map((l,i)=>`<div class="cl"><span class="cl-n">${i+1}</span><span class="cl-t">${esc(l)}</span></div>`).join('')}</div>`};
  setCenterToggle(['结构','源码'],err?1:0,show);show(err?1:0);
}
function renderConfig(txt,ext){
  const rows=[];let sec='';
  txt.replace(/\r\n?/g,'\n').split('\n').forEach(raw=>{
    const l=raw.trim();if(!l||l.startsWith('#')||l.startsWith(';'))return;
    const sm=l.match(/^\[([^\]]+)\]$/);if(sm){sec=sm[1];return}
    const m=/^(ya?ml)$/.test(ext)?l.match(/^([^:#]+?)\s*:\s*(.*)$/):l.match(/^([^=]+?)\s*=\s*(.*)$/);
    if(m)rows.push([sec,m[1].trim(),m[2].trim()]);
  });
  const show=idx=>{$('view').innerHTML=idx===0&&rows.length?`<div class="tbl-wrap"><table class="tbl"><thead><tr><th>分组</th><th>键</th><th>值</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${esc(r[0]||'—')}</td><td><code>${esc(r[1])}</code></td><td>${esc(r[2])}</td></tr>`).join('')}</tbody></table></div>`:`<div class="code-box">${txt.split('\n').map((l,i)=>`<div class="cl"><span class="cl-n">${i+1}</span><span class="cl-t">${hiCode(l,ext)}</span></div>`).join('')}</div>`};
  setCenterToggle(['表格','源码'],rows.length?0:1,show);show(rows.length?0:1);
}

function renderIcs(txt){
  const evs=[];let cur=null;
  unfold(txt).split('\n').forEach(l=>{if(l==='BEGIN:VEVENT')cur={};else if(l==='END:VEVENT'&&cur){evs.push(cur);cur=null}else if(cur){const i=l.indexOf(':');if(i>0)cur[l.slice(0,i).split(';')[0]]=l.slice(i+1).replace(/\\n/g,'\n').replace(/\\,/g,',')}});
  $('view').innerHTML=evs.map(e=>`<div class="card"><div class="card-hd"><span>${esc(e.SUMMARY||'未命名日程')}</span><span class="badge">${esc(fmtIcsDate(e.DTSTART||''))}</span></div><div class="kv-grid">${e.DTEND?`<div><b>结束</b>${esc(fmtIcsDate(e.DTEND))}</div>`:''}${e.LOCATION?`<div><b>地点</b>${esc(e.LOCATION)}</div>`:''}</div>${e.DESCRIPTION?`<p style="margin:10px 0 0;font-size:13px;color:var(--fg2);white-space:pre-wrap">${esc(e.DESCRIPTION)}</p>`:''}</div>`).join('')||'<div class="card-note">未识别到日程</div>';
}
function renderVcf(txt){
  const cards=[];let cur=null;
  unfold(txt).split('\n').forEach(l=>{if(/^BEGIN:VCARD/i.test(l))cur={tel:[],email:[],other:[]};else if(/^END:VCARD/i.test(l)&&cur){cards.push(cur);cur=null}else if(cur){const i=l.indexOf(':');if(i<0)return;const k=l.slice(0,i).split(';')[0].toUpperCase(),v=l.slice(i+1).trim();if(k==='FN')cur.fn=v;else if(k==='ORG')cur.org=v.replace(/;/g,' ');else if(k==='TITLE')cur.title=v;else if(k==='TEL')cur.tel.push(v);else if(k==='EMAIL')cur.email.push(v);else if(k==='URL'||k==='NOTE'||k==='ADR')cur.other.push([k,v.replace(/;/g,' ')])}});
  $('view').innerHTML=cards.map(c=>`<div class="card"><div class="card-hd"><span>${esc(c.fn||'联系人')}</span>${c.org?`<span class="badge">${esc(c.org)}</span>`:''}</div><div class="kv-grid">${c.title?`<div><b>职位</b>${esc(c.title)}</div>`:''}${c.tel.map(t=>`<div><b>电话</b>${esc(t)}</div>`).join('')}${c.email.map(e=>`<div><b>邮箱</b>${esc(e)}</div>`).join('')}${c.other.map(([k,v])=>`<div><b>${esc(k)}</b>${esc(v)}</div>`).join('')}</div></div>`).join('')||'<div class="card-note">未识别到名片</div>';
}

function renderEml(txt){
  const norm=txt.replace(/\r\n/g,'\n'),sp=norm.indexOf('\n\n'),hRaw=sp>0?norm.slice(0,sp):norm,bRaw=sp>0?norm.slice(sp+2):'';
  const hdr={};unfold(hRaw).split('\n').forEach(l=>{const i=l.indexOf(':');if(i>0)hdr[l.slice(0,i).toLowerCase()]=decMimeWord(l.slice(i+1).trim())});
  let htmlBody='',textBody='',atts=[];
  const parsePart=(ph,pb,depth=0)=>{
    if(depth>6)return;
    const pH={};unfold(ph).split('\n').forEach(l=>{const i=l.indexOf(':');if(i>0)pH[l.slice(0,i).toLowerCase()]=decMimeWord(l.slice(i+1).trim())});
    const pctRaw=pH['content-type']||'text/plain',pct=pctRaw.toLowerCase(),enc=(pH['content-transfer-encoding']||'').toLowerCase(),pbm=pctRaw.match(/boundary="?([^";\s]+)"?/i);
    if(pct.includes('multipart/')&&pbm){pb.split('--'+pbm[1]).slice(1).forEach(seg=>{if(seg.startsWith('--'))return;const i=seg.indexOf('\n\n');if(i>0)parsePart(seg.slice(0,i).trim(),seg.slice(i+2).trim(),depth+1)});return}
    const cs=(pctRaw.match(/charset="?([^";\s]+)"?/i)?.[1]||'utf-8').trim(),disp=pH['content-disposition']||'';
    const fnm=(disp.match(/filename\*?="?([^";\n]+)"?/i)||pctRaw.match(/name="?([^";\n]+)"?/i))?.[1];
    if(fnm||disp.toLowerCase().includes('attachment')){
      let bytes;if(enc==='base64'){try{bytes=Uint8Array.from(atob(pb.replace(/\s+/g,'')),c=>c.charCodeAt(0))}catch{bytes=new TextEncoder().encode(pb)}}else bytes=new TextEncoder().encode(enc==='quoted-printable'?decQP(pb,cs):pb);
      atts.push({name:decMimeWord(fnm||'attachment.bin'),bytes});return;
    }
    const decB64=()=>{try{const u=Uint8Array.from(atob(pb.replace(/\s+/g,'')),c=>c.charCodeAt(0));try{return new TextDecoder(cs).decode(u)}catch{return new TextDecoder('utf-8').decode(u)}}catch{return pb}};
    let body=enc==='base64'?decB64():enc==='quoted-printable'?decQP(pb,cs):pb;
    if(pct.includes('text/html')&&!htmlBody)htmlBody=body;else if(pct.includes('text/plain')&&!textBody)textBody=body;
  };
  parsePart(hRaw,bRaw,0);
  $('view').innerHTML=`<div class="card"><div class="card-hd"><span>${esc(hdr.subject||'（无主题）')}</span></div><div class="kv-grid">${hdr.from?`<div><b>发件人</b>${esc(hdr.from)}</div>`:''}${hdr.to?`<div><b>收件人</b>${esc(hdr.to)}</div>`:''}${hdr.date?`<div><b>日期</b>${esc(hdr.date)}</div>`:''}</div>${atts.length?`<div style="margin-top:12px;display:flex;flex-wrap:wrap;gap:6px">${atts.map((a,i)=>`<button class="btn sm sub" data-att="${i}">📎 ${esc(a.name)}</button>`).join('')}</div>`:''}</div><div id="emlBody"></div>`;
  $('view').querySelectorAll('[data-att]').forEach(b=>b.onclick=()=>{const a=atts[+b.dataset.att];S.stack.push({file:S.file,buf:S.buf,path:S.path});openFile(new File([a.bytes],a.name),toOwnBuf(a.bytes),a.name,true)});
  if(htmlBody){
    let allowRemote=false;
    const mountMail=()=>{
      const box=$('emlBody');if(!box)return;
      box.innerHTML=`<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 8px;padding:7px 11px;border:1px solid var(--border);border-radius:8px;background:var(--bg2);font-size:12px;color:var(--fg2)"><span>${allowRemote?'已允许加载远程图片（注意隐私风险）':'已默认拦截远程图片与追踪像素，保护隐私'}</span><button class="btn sm sub" id="emlRemoteBtn">${allowRemote?'重新拦截远程图片':'显示远程图片'}</button></div>`;
      const fr=document.createElement('iframe');fr.className='pdf-box';fr.sandbox='';fr.srcdoc=injectMailCsp(htmlBody,allowRemote);
      box.appendChild(fr);
      const rb=$('emlRemoteBtn');if(rb)rb.onclick=()=>{allowRemote=!allowRemote;mountMail()};
    };
    mountMail();
  }
  else $('emlBody').innerHTML=`<div class="code-box" style="padding:14px;white-space:pre-wrap">${esc(textBody||bRaw)}</div>`;
}

/* ==================== 7. JWT / PEM / NPY / SQLITE ==================== */
function b64u(s){s=s.replace(/-/g,'+').replace(/_/g,'/');while(s.length%4)s+='=';return new TextDecoder().decode(Uint8Array.from(atob(s),c=>c.charCodeAt(0)))}
function renderJwt(txt){
  const parts=txt.trim().split('.');let hd,pl;try{hd=JSON.parse(b64u(parts[0]));pl=JSON.parse(b64u(parts[1]))}catch{renderCode(txt,'txt');return}
  const exp=pl.exp,ts=v=>typeof v==='number'?new Date(v*1000).toLocaleString('zh-CN'):'';
  setAction('复制 Payload',[{name:'复制',fn:()=>copyTxt(JSON.stringify(pl,null,2))}]);
  $('view').innerHTML=`<div class="kv-grid" style="margin-top:0;margin-bottom:14px">${hd.alg?`<div><b>算法</b>${esc(hd.alg)}</div>`:''}${pl.iss?`<div><b>签发者</b>${esc(pl.iss)}</div>`:''}${pl.exp?`<div><b>过期时间</b>${esc(ts(pl.exp))} ${exp<Date.now()/1000?'（已过期）':'（有效）'}</div>`:''}</div><div class="card"><div class="card-hd"><span>Payload</span></div><div class="code-box" style="padding:10px 14px;white-space:pre">${hiCode(JSON.stringify(pl,null,2),'json')}</div></div>`;
}
function parseDer(u8,off=0,end=u8.length,depth=0){
  const nodes=[];let p=off;if(depth>16)return nodes;
  while(p+2<=end){const tag=u8[p++];let len=u8[p++];if(len&0x80){const n=len&0x7f;if(n===0||n>4||p+n>end)break;len=0;for(let i=0;i<n;i++)len=(len*256)+u8[p++]}if(len<0||p+len>end)break;const val=u8.subarray(p,p+len);nodes.push({tag,val,kids:(tag&0x20)?parseDer(u8,p,p+len,depth+1):null});p+=len}
  return nodes;
}
function decOid(v){const out=[Math.floor(v[0]/40),v[0]%40];let cur=0;for(let i=1;i<v.length;i++){cur=(cur<<7)|(v[i]&0x7f);if(!(v[i]&0x80)){out.push(cur);cur=0}}return out.join('.')}
async function renderPem(txt){
  const m=txt.match(/-----BEGIN ([A-Z0-9 ]+)-----([\s\S]+?)-----END \1-----/);if(!m){renderCode(txt,'pem');return}
  let der;try{der=Uint8Array.from(atob(m[2].replace(/\s+/g,'')),c=>c.charCodeAt(0))}catch{renderCode(txt,'pem');return}
  const info={'类型':m[1]};
  if(m[1]==='CERTIFICATE'){
    try{
      const tbs=parseDer(der)[0].kids[0].kids,idx=tbs[0].tag===0xa0?1:0,OID={'2.5.4.3':'CN','2.5.4.10':'O','2.5.4.11':'OU','2.5.4.6':'C'};
      const readName=n=>(n.kids||[]).map(set=>{const seq=set.kids?.[0]?.kids;if(!seq||seq.length<2)return'';const k=OID[decOid(seq[0].val)];return k?`${k}=${new TextDecoder().decode(seq[1].val)}`:''}).filter(Boolean).join(', ');
      const readTime=n=>{const s=new TextDecoder().decode(n.val);const y=n.tag===0x17?(+s.slice(0,2)>=50?'19':'20')+s.slice(0,2):s.slice(0,4),o=n.tag===0x17?2:4;return new Date(`${y}-${s.slice(o,o+2)}-${s.slice(o+2,o+4)}T${s.slice(o+4,o+6)}:${s.slice(o+6,o+8)}:${s.slice(o+8,o+10)}Z`)};
      info['颁发者']=readName(tbs[idx+2]);info['主题']=readName(tbs[idx+4]);
      const t1=readTime(tbs[idx+3].kids[0]),t2=readTime(tbs[idx+3].kids[1]);
      info['生效时间']=t1.toLocaleString('zh-CN');info['过期时间']=t2.toLocaleString('zh-CN')+(t2<new Date()?'（已过期）':'（有效）');
    }catch{}
  }
  $('view').innerHTML=`<div class="kv-grid" style="margin-top:0;margin-bottom:14px">${Object.entries(info).map(([k,v])=>`<div><b>${esc(k)}</b>${esc(v)}</div>`).join('')}</div><div class="code-box" style="padding:12px 14px;white-space:pre-wrap;word-break:break-all">${esc(txt.trim())}</div>`;
}
function renderNpy(u8,name){
  if(u8.length<10||u8[0]!==0x93){renderUnknownBinary(u8,name);return}
  const dv=new DataView(u8.buffer,u8.byteOffset,u8.byteLength),maj=u8[6],hlen=maj===1?dv.getUint16(8,true):dv.getUint32(8,true),off=(maj===1?10:12)+hlen;
  const hdr=new TextDecoder().decode(u8.subarray(maj===1?10:12,off));
  const descr=(hdr.match(/'descr'\s*:\s*'([^']+)'/)||[])[1]||'',shape=((hdr.match(/'shape'\s*:\s*\(([^)]*)\)/)||[])[1]||'').split(',').map(x=>x.trim()).filter(Boolean).map(Number);
  const le=descr[0]!=='>',t=descr.slice(1),total=shape.length?shape.reduce((a,b)=>a*b,1):1,maxRead=Math.min(total,200000);
  const step={f4:4,f8:8,i1:1,u1:1,b1:1,i2:2,u2:2,i4:4,u4:4,i8:8,u8:8}[t]||0;
  if(!step){$('view').innerHTML=`<div class="card-note">暂不支持类型 ${esc(descr)}</div>`;return}
  const vals=new Float64Array(maxRead);let readN=0;
  for(let i=0;i<maxRead;i++){const p=off+i*step;if(p+step>u8.length)break;vals[i]=t==='f4'?dv.getFloat32(p,le):t==='f8'?dv.getFloat64(p,le):t==='i1'?dv.getInt8(p):t==='u1'||t==='b1'?dv.getUint8(p):t==='i2'?dv.getInt16(p,le):t==='u2'?dv.getUint16(p,le):t==='i4'?dv.getInt32(p,le):t==='u4'?dv.getUint32(p,le):t==='i8'?Number(dv.getBigInt64(p,le)):Number(dv.getBigUint64(p,le));readN++}
  let mn=Infinity,mx=-Infinity,sum=0,fin=0;for(let i=0;i<readN;i++){const v=vals[i];if(!Number.isFinite(v))continue;if(v<mn)mn=v;if(v>mx)mx=v;sum+=v;fin++}
  if(!fin){mn=0;mx=0}const mean=fin?sum/fin:0;let sq=0;for(let i=0;i<readN;i++)if(Number.isFinite(vals[i]))sq+=(vals[i]-mean)**2;const std=fin?Math.sqrt(sq/fin):0;
  setAction('存为 CSV',[{name:'CSV',fn:()=>{const cols=shape.length>=2?shape[1]:1,rows=[];for(let i=0;i<Math.min(readN,5000);i+=cols)rows.push([...vals.subarray(i,i+cols)]);dlText(toCsvStr(rows),stemOf(name)+'.csv','text/csv')}}]);
  let extra=shape.length===2&&shape[0]<=512&&shape[1]<=512?`<div class="card"><div class="card-hd"><span>矩阵热力图 (${shape[0]} × ${shape[1]})</span></div><canvas id="npyCv" style="max-width:100%;height:auto;image-rendering:pixelated;border-radius:6px;border:1px solid var(--border)"></canvas></div>`:'';
  $('view').innerHTML=`<div class="kv-grid" style="margin-top:0;margin-bottom:14px"><div><b>维度 / 类型</b>(${shape.join(', ')}) · ${esc(descr)}</div><div><b>元素总数</b>${total.toLocaleString()}</div><div><b>范围</b>${+mn.toFixed(4)} ~ ${+mx.toFixed(4)}</div><div><b>均值 ± 标准差</b>${+mean.toFixed(4)} ± ${+std.toFixed(4)}</div></div>${extra}<div class="card"><div class="code-box" style="padding:10px 14px;white-space:pre-wrap">${esc([...vals.subarray(0,200)].map(v=>Number.isInteger(v)?v:+v.toFixed(4)).join(', '))}</div></div>`;
  if($('npyCv')){const cv=$('npyCv'),H=shape[0],W=shape[1];cv.width=W;cv.height=H;cv.style.width=Math.min(480,Math.max(160,W*4))+'px';const ctx=cv.getContext('2d'),img=ctx.createImageData(W,H),sp=mx-mn||1;for(let i=0;i<W*H;i++){const n=Math.max(0,Math.min(255,Math.round((vals[i]-mn)/sp*255)));img.data[i*4]=n;img.data[i*4+1]=Math.round(n*.85);img.data[i*4+2]=255-Math.round(n*.6);img.data[i*4+3]=255}ctx.putImageData(img,0,0)}
}
function renderSqlite(u8,name,initTab=0){
  if(!u8||u8.length<100||!window.ProEngines?.openSqliteDatabase){renderUnknownBinary(u8,name);return}
  let db;
  try{db=window.ProEngines.openSqliteDatabase(u8)}catch(err){
    toast('SQLite 解析失败：'+(err?.message||''));
    renderHex(S.file,u8);
    return;
  }
  const tables=db.tables||[];
  const allNav=[...tables.map(t=>({name:t.name,isSys:false})),{name:'sqlite_master',isSys:true}];
  let curTab=(initTab===0&&!tables.length)?2:initTab;
  let curTable=tables[0]?.name||'sqlite_master';
  let page=0,rowFilter='';
  const PAGE_SZ=150;
  let sqlText=tables[0]?`SELECT * FROM "${tables[0].name.replace(/"/g,'""')}" LIMIT 100;`:'SELECT type, name, tbl_name, rootpage FROM sqlite_master;';
  let lastRes=null,lastErr='',lastMs=0;
  const countCache=new Map();
  const getCount=tname=>{
    if(countCache.has(tname))return countCache.get(tname);
    try{const r=db.readTable(tname);countCache.set(tname,r.rows.length);return r.rows.length}catch{return 0}
  };
  const fmtSqlCell=v=>{
    if(v===null||v===undefined)return '<span style="color:var(--fg3);font-style:italic">NULL</span>';
    if(typeof v==='string'&&v.startsWith('<BLOB '))return `<code style="font-size:11.5px;color:var(--accent)">${esc(v)}</code>`;
    if(typeof v==='number')return `<span style="font-variant-numeric:tabular-nums">${esc(v)}</span>`;
    const s=String(v);
    if(s.length>220)return `<span title="${esc(s.slice(0,1000))}">${esc(s.slice(0,220))}…</span>`;
    return esc(s);
  };
  const exportTableCsv=tname=>{
    try{
      const t=db.readTable(tname);
      dlText('\uFEFF'+toCsvStr([t.columns,...t.rows]),`${stemOf(name)}_${tname}.csv`,'text/csv;charset=utf-8');
    }catch(e){toast('导出失败：'+(e?.message||''))}
  };
  const copyAllDdl=()=>{
    const ddl=(db.schemas||[]).map(s=>s.sql).filter(Boolean).join(';\n\n');
    if(ddl)copyTxt(ddl+';','已复制全部建表 DDL');
    else toast('该数据库未包含 DDL 语句');
  };
  const syncSqlActions=()=>{
    const acts=[
      {name:'导出当前表 CSV',sub:'.csv',fn:()=>exportTableCsv(curTable)},
      {name:'复制建表 SQL',fn:copyAllDdl}
    ];
    if(lastRes?.columns?.length){
      acts.splice(1,0,{name:'导出查询结果 CSV',sub:'.csv',fn:()=>dlText('\uFEFF'+toCsvStr([lastRes.columns,...lastRes.values]),`${stemOf(name)}_query.csv`,'text/csv;charset=utf-8')});
    }
    setAction('导出',acts);
  };
  const runSqlNow=qStr=>{
    sqlText=qStr;
    const t0=performance.now();
    try{
      const resArr=db.executeQuery(qStr);
      lastRes=resArr?.[0]||{columns:[],values:[]};
      lastErr='';
      lastMs=+(performance.now()-t0).toFixed(1);
    }catch(e){
      lastRes=null;
      lastErr=e?.message||'SQL 执行错误';
      lastMs=+(performance.now()-t0).toFixed(1);
    }
    syncSqlActions();
  };

  const draw=()=>{
    syncSqlActions();
    if(curTab===0){
      let tData;
      try{tData=db.readTable(curTable)}catch(e){tData={columns:['error'],columnMeta:[{name:'error',type:'TEXT'}],rows:[[e?.message||'读取失败']]}}
      const ql=rowFilter.trim().toLowerCase();
      const filtered=ql?tData.rows.filter(r=>r.some(v=>v!==null&&v!==undefined&&String(v).toLowerCase().includes(ql))):tData.rows;
      const totalPages=Math.max(1,Math.ceil(filtered.length/PAGE_SZ));
      if(page>=totalPages)page=totalPages-1;
      if(page<0)page=0;
      const slice=filtered.slice(page*PAGE_SZ,(page+1)*PAGE_SZ);
      $('view').innerHTML=`
        <div class="sql-layout">
          <aside class="sql-nav">
            <div style="font-size:11px;font-weight:600;color:var(--fg3);padding:4px 8px 6px;letter-spacing:.03em">数据表 (${tables.length})</div>
            ${allNav.map(t=>`<button type="button" class="sql-tbtn${t.name===curTable?' on':''}" data-stbl="${esc(t.name)}"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(t.name)}</span><small>${getCount(t.name)}</small></button>`).join('')}
          </aside>
          <div>
            <div class="vbar" style="margin-bottom:8px">
              <div class="vbar-g">
                <b>${esc(curTable)}</b>
                <span style="font-size:12px;color:var(--fg3)">${filtered.length.toLocaleString()} 行 · ${tData.columns.length} 列</span>
                <input type="text" id="sqlRowQ" value="${esc(rowFilter)}" placeholder="筛选当前表记录..." style="width:170px;height:28px;font-size:12px">
              </div>
              <div class="vbar-g">
                <button class="btn sm sub" id="sqlPrevPg" ${page<=0?'disabled':''}>上一页</button>
                <span style="font-size:12px;color:var(--fg2);font-variant-numeric:tabular-nums">${page+1} / ${totalPages}</span>
                <button class="btn sm sub" id="sqlNextPg" ${page+1>=totalPages?'disabled':''}>下一页</button>
                <button class="btn sm sub" id="sqlToQuery">SQL 查询</button>
                <button class="btn sm sub" id="sqlExpTbl">导出 CSV</button>
              </div>
            </div>
            <div class="tbl-wrap">
              <table class="tbl">
                <thead><tr>${(tData.columnMeta||tData.columns.map(c=>({name:c,type:''}))).map(cm=>`<th><div>${esc(cm.name)}</div>${cm.type||cm.pk?`<small style="font-weight:400;color:var(--fg3);font-family:var(--mono);font-size:10.5px">${esc(cm.type||'')}${cm.pk?' · PK':''}</small>`:''}</th>`).join('')}</tr></thead>
                <tbody>${slice.length?slice.map(r=>`<tr>${tData.columns.map((_,ci)=>`<td>${fmtSqlCell(r[ci])}</td>`).join('')}</tr>`).join(''):`<tr><td colspan="${Math.max(1,tData.columns.length)}" style="text-align:center;color:var(--fg3);padding:24px">表中暂无记录</td></tr>`}</tbody>
              </table>
            </div>
          </div>
        </div>`;
      $('view').querySelectorAll('[data-stbl]').forEach(b=>b.onclick=()=>{curTable=b.dataset.stbl;page=0;draw()});
      if($('sqlPrevPg'))$('sqlPrevPg').onclick=()=>{if(page>0){page--;draw()}};
      if($('sqlNextPg'))$('sqlNextPg').onclick=()=>{if(page+1<totalPages){page++;draw()}};
      if($('sqlExpTbl'))$('sqlExpTbl').onclick=()=>exportTableCsv(curTable);
      if($('sqlToQuery'))$('sqlToQuery').onclick=()=>{
        sqlText=`SELECT * FROM "${curTable.replace(/"/g,'""')}" LIMIT 100;`;
        lastRes=null;curTab=1;
        setCenterToggle(['数据浏览','SQL 查询','表结构 DDL'],1,i=>{curTab=i;draw()});
        draw();
      };
      if($('sqlRowQ')){
        $('sqlRowQ').oninput=e=>{
          rowFilter=e.target.value||'';page=0;
          const pos=e.target.selectionStart;
          draw();
          const ni=$('sqlRowQ');if(ni){ni.focus();try{ni.setSelectionRange(pos,pos)}catch{}}
        };
      }
      return;
    }
    if(curTab===1){
      if(!lastRes&&!lastErr)runSqlNow(sqlText);
      const cols=lastRes?.columns||[],vals=lastRes?.values||[];
      $('view').innerHTML=`
        <div class="card" style="padding:12px 14px;margin-bottom:12px">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;flex-wrap:wrap">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
              <span style="font-size:12.5px;font-weight:600">只读 SQL 查询器</span>
              ${tables.slice(0,5).map(t=>`<button type="button" class="btn sm sub" data-sqlt="${esc(t.name)}">${esc(t.name)}</button>`).join('')}
              <button type="button" class="btn sm sub" id="sqlPresetMaster">sqlite_master</button>
            </div>
            <span style="font-size:11.5px;color:var(--fg3)">支持 SELECT / JOIN / WHERE / GROUP BY / ORDER BY / LIMIT / PRAGMA (⌘Enter 执行)</span>
          </div>
          <textarea class="sql-editor" id="sqlEd" spellcheck="false" placeholder="输入 SELECT / PRAGMA 只读查询...">${esc(sqlText)}</textarea>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:8px;flex-wrap:wrap">
            <div style="font-size:12px;color:${lastErr?'var(--err)':'var(--fg2)'}">${lastErr?esc('错误：'+lastErr):lastRes?`返回 ${vals.length.toLocaleString()} 行 · ${cols.length} 列 · 耗时 ${lastMs} ms`:'准备就绪'}</div>
            <div style="display:flex;gap:6px">
              ${vals.length?`<button class="btn sm sub" id="sqlDlCsv">导出查询结果 CSV</button>`:''}
              <button class="btn sm pri" id="sqlRunBtn">执行查询</button>
            </div>
          </div>
        </div>
        ${cols.length?`<div class="tbl-wrap"><table class="tbl"><thead><tr>${cols.map(c=>`<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${vals.slice(0,1500).map(r=>`<tr>${cols.map((_,ci)=>`<td>${fmtSqlCell(r[ci])}</td>`).join('')}</tr>`).join('')}${vals.length>1500?`<tr><td colspan="${cols.length}" style="text-align:center;color:var(--fg3);padding:12px">已显示前 1,500 行（共 ${vals.length.toLocaleString()} 行，可导出 CSV 查看完整结果）</td></tr>`:''}</tbody></table></div>`:''}`;
      $('sqlRunBtn').onclick=()=>{runSqlNow($('sqlEd').value);draw()};
      $('sqlEd').onkeydown=e=>{if(!isImeEvent(e)&&(e.metaKey||e.ctrlKey)&&e.key==='Enter'){e.preventDefault();runSqlNow($('sqlEd').value);draw()}};
      $('view').querySelectorAll('[data-sqlt]').forEach(b=>b.onclick=()=>{
        const tn=b.dataset.sqlt;
        runSqlNow(`SELECT * FROM "${tn.replace(/"/g,'""')}" LIMIT 100;`);
        draw();
      });
      if($('sqlPresetMaster'))$('sqlPresetMaster').onclick=()=>{runSqlNow('SELECT type, name, tbl_name, rootpage FROM sqlite_master;');draw()};
      if($('sqlDlCsv'))$('sqlDlCsv').onclick=()=>dlText('\uFEFF'+toCsvStr([cols,...vals]),`${stemOf(name)}_query.csv`,'text/csv;charset=utf-8');
      return;
    }
    const m=db.meta||{};
    const verStr=m.sqliteVersion?`${Math.floor(m.sqliteVersion/1000000)}.${Math.floor((m.sqliteVersion%1000000)/1000)}.${m.sqliteVersion%1000}`:'3.x';
    $('view').innerHTML=`
      <div class="kv-grid" style="margin-top:0;margin-bottom:14px">
        <div><b>页大小 / 可用</b>${m.pageSize||0} B / ${m.usableSize||0} B</div>
        <div><b>总页数 / 空闲页</b>${(m.pageCount||0).toLocaleString()} / ${m.freelistCount||0}</div>
        <div><b>文本编码</b>${esc(m.encoding||'UTF-8')}</div>
        <div><b>写入引擎版本</b>SQLite ${esc(verStr)} (user_version=${m.userVersion||0})</div>
      </div>
      ${(db.schemas||[]).length?db.schemas.map(s=>`<div class="card"><div class="card-hd"><span>${esc(s.name)}${s.tblName&&s.tblName!==s.name?` <small style="color:var(--fg3)">→ ${esc(s.tblName)}</small>`:''}</span><span class="badge">${esc(s.type)} · root #${s.rootpage}</span></div>${s.sql?`<div class="code-box" style="padding:10px 14px;white-space:pre-wrap">${hiCode(s.sql,'sql')}</div>`:''}</div>`).join(''):'<div class="card-note">该数据库未包含表结构</div>'}`;
  };
  setCenterToggle(['数据浏览','SQL 查询','表结构 DDL'],curTab,idx=>{curTab=idx;draw()});
  draw();
}


function renderHar(txt,name){
  let har;try{har=JSON.parse(txt)}catch{renderCode(txt,'json');return}
  const ents=har?.log?.entries;
  if(!Array.isArray(ents)||!ents.length){renderJson(txt,false,name);return}
  const headers=['方法','状态','域名与路径','类型','大小','耗时 (ms)'];
  const rows=ents.map(e=>{
    const u=e.request?.url||'';
    let short=u;try{const p=new URL(u);short=p.host+p.pathname}catch{}
    return[
      e.request?.method||'',
      String(e.response?.status||''),
      short,
      (e.response?.content?.mimeType||'').split(';')[0],
      fmtSize(Math.max(0,e.response?.content?.size||e.response?.bodySize||0)),
      String(Math.round(e.time||0))
    ];
  });
  renderTableData(headers,rows,name,`<span>HAR 网络抓包 · 共 ${ents.length} 条请求</span>`);
}


/* Pure-JS Bencode Parser & BitTorrent (.torrent) Viewer + Magnet SHA-1 */
async function renderTorrent(u8,name){
  let pos=0,infoStart=-1,infoEnd=-1;
  const td=new TextDecoder();
  const parse=()=>{
    const ch=u8[pos];
    if(ch===0x69){pos++;let e=pos;while(e<u8.length&&u8[e]!==0x65)e++;const n=Number(td.decode(u8.subarray(pos,e)));pos=e+1;return n}
    if(ch===0x6C){pos++;const arr=[];while(pos<u8.length&&u8[pos]!==0x65)arr.push(parse());pos++;return arr}
    if(ch===0x64){
      pos++;const obj={};
      while(pos<u8.length&&u8[pos]!==0x65){
        const kBytes=parse();const k=td.decode(kBytes);
        const vs=pos;const v=parse();
        if(k==='info'&&infoStart<0){infoStart=vs;infoEnd=pos}
        obj[k]=v;
      }
      pos++;return obj;
    }
    let col=pos;while(col<u8.length&&u8[col]!==0x3A)col++;
    const len=parseInt(td.decode(u8.subarray(pos,col)),10);
    pos=col+1;const bytes=u8.subarray(pos,pos+len);pos+=len;
    return bytes;
  };
  let meta;
  try{meta=parse()}catch{renderHex(S.file,u8);return}
  const s=v=>v instanceof Uint8Array?td.decode(v):String(v??'');
  const info=meta.info||{};
  const tName=s(info['name.utf-8']||info.name||stemOf(name));
  const files=Array.isArray(info.files)
    ?info.files.map(f=>({path:(f['path.utf-8']||f.path||[]).map(s).join('/'),size:Number(f.length||0)}))
    :[{path:tName,size:Number(info.length||0)}];
  const totalSize=files.reduce((a,b)=>a+b.size,0);
  let magnet='';
  if(infoStart>=0&&infoEnd>infoStart&&crypto?.subtle){
    const h=await crypto.subtle.digest('SHA-1',u8.slice(infoStart,infoEnd));
    const hex=[...new Uint8Array(h)].map(x=>x.toString(16).padStart(2,'0')).join('');
    magnet=`magnet:?xt=urn:btih:${hex}&dn=${encodeURIComponent(tName)}`;
  }
  const trackers=[];
  if(meta.announce)trackers.push(s(meta.announce));
  if(Array.isArray(meta['announce-list']))meta['announce-list'].forEach(g=>Array.isArray(g)&&g.forEach(t=>{const u=s(t);if(u&&!trackers.includes(u))trackers.push(u)}));
  const cDate=meta['creation date']?new Date(meta['creation date']*1000).toLocaleString('zh-CN'):'未知';
  setAction('保存',[
    ...(magnet?[{name:'复制磁力链接 (Magnet)',fn:()=>copyTxt(magnet,'已复制 Magnet 磁力链接')}]:[]),
    {name:'导出文件列表 (.txt)',fn:()=>dlText(files.map(f=>`${f.path}\t${fmtSize(f.size)}`).join('\n'),stemOf(name)+'_文件列表.txt')}
  ]);
  $('view').innerHTML=`<div class="vbar"><div class="vbar-g"><span>BitTorrent 种子 · ${esc(tName)}</span></div><div class="vbar-g">${magnet?'<button class="btn sm pri" id="torMag">复制磁力链接</button>':''}</div></div>
  <div class="tor-meta">
    <div class="tor-kv"><b>总大小</b>${fmtSize(totalSize)}</div>
    <div class="tor-kv"><b>文件数量</b>${files.length} 个</div>
    <div class="tor-kv"><b>创建时间</b>${esc(cDate)}</div>
    <div class="tor-kv"><b>Tracker 数</b>${trackers.length} 个</div>
  </div>
  <div class="tbl-wrap"><table class="tbl"><thead><tr><th>文件相对路径</th><th style="width:110px">大小</th></tr></thead><tbody>${files.slice(0,2000).map(f=>`<tr><td>${esc(f.path)}</td><td>${fmtSize(f.size)}</td></tr>`).join('')}</tbody></table></div>`;
  if($('torMag'))$('torMag').onclick=()=>copyTxt(magnet,'已复制 Magnet 磁力链接');
}


/* ==================== 18. V4.0 FORMATS: PARQUET / SAFETENSORS / PCAP / FB2 / DEB ==================== */
async function renderParquet(file,u8,name){
  if(!window.ProEngines?.readParquetFile){toast('Parquet 引擎未就绪，已切换底层检视');renderHex(file,u8);return}
  try{
    const res=await window.ProEngines.readParquetFile(file,Prog,3000);
    const note=`<div class="vbar"><div class="vbar-g"><span>Apache Parquet 列式数据 · ${res.headers.length} 列 · 共 ${res.totalRows.toLocaleString()} 行（当前显示 ${res.rows.length.toLocaleString()} 行）</span></div></div>`;
    renderTableData(res.headers,res.rows,name,note);
  }catch(err){
    Prog.hide();
    toast('Parquet 解析失败：'+(err?.message||''));
    renderHex(file,u8);
  }
}

function renderSafetensors(u8,name){
  try{
    if(u8.length<16)throw new Error('文件过短');
    const dv=new DataView(u8.buffer,u8.byteOffset,u8.byteLength);
    const lo=dv.getUint32(0,true),hi=dv.getUint32(4,true);
    const hLen=hi*4294967296+lo;
    if(!hLen||8+hLen>u8.length||hLen>64*1024*1024)throw new Error('SafeTensors 头部长度异常');
    const hdr=JSON.parse(new TextDecoder('utf-8').decode(u8.subarray(8,8+hLen)));
    const meta=hdr.__metadata__||null;
    const rows=[];let totalParams=0;const dtypeCounts={};
    for(const [k,v] of Object.entries(hdr)){
      if(k==='__metadata__'||!v||typeof v!=='object')continue;
      const shape=Array.isArray(v.shape)?v.shape:[];
      const params=shape.length?shape.reduce((a,b)=>a*b,1):1;
      totalParams+=params;
      const dt=String(v.dtype||'?');
      dtypeCounts[dt]=(dtypeCounts[dt]||0)+1;
      const offs=Array.isArray(v.data_offsets)?v.data_offsets:[0,0];
      const bytes=Math.max(0,(offs[1]||0)-(offs[0]||0));
      rows.push([k,dt,'['+shape.join(', ')+']',params.toLocaleString(),fmtSize(bytes),`${offs[0]}..${offs[1]}`]);
    }
    const fmtParams=n=>n>=1e9?(n/1e9).toFixed(2)+'B':n>=1e6?(n/1e6).toFixed(2)+'M':n>=1e3?(n/1e3).toFixed(1)+'K':String(n);
    const dtSummary=Object.entries(dtypeCounts).map(([k,v])=>`${k}:${v}`).join(' · ');
    const metaHtml=meta?`<div class="card" style="padding:12px 14px;margin-bottom:12px;font-size:12.5px"><b>模型元数据 (__metadata__)：</b><div style="margin-top:6px;display:flex;flex-wrap:wrap;gap:6px 14px;color:var(--fg2)">${Object.entries(meta).map(([k,v])=>`<span><b>${esc(k)}:</b> ${esc(String(v).slice(0,120))}</span>`).join('')}</div></div>`:'';
    const note=`<div class="vbar"><div class="vbar-g"><span>SafeTensors 权重 · ${rows.length} 个张量 · 总参数约 ${fmtParams(totalParams)} (${dtSummary||'—'})</span></div></div>${metaHtml}`;
    renderTableData(['张量名称','数据类型','张量形状','参数量','字节大小','偏移区间'],rows,name,note);
  }catch(err){
    toast('SafeTensors 解析失败：'+(err?.message||''));
    renderHex(S.file,u8);
  }
}

function renderPcap(u8,name){
  try{
    const dv=new DataView(u8.buffer,u8.byteOffset,u8.byteLength);
    const m=dv.getUint32(0,false);
    const rows=[];let maxPkts=5000;
    const fmtIp4=(b,o)=>`${b[o]}.${b[o+1]}.${b[o+2]}.${b[o+3]}`;
    const fmtIp6=(b,o)=>{const g=[];for(let i=0;i<16;i+=2)g.push(((b[o+i]<<8)|b[o+i+1]).toString(16));return g.join(':')};
    const decodePkt=(pkt,linkType,tsStr,origLen)=>{
      let off=0,ethType=0;
      if(linkType===1&&pkt.length>=14){ethType=(pkt[12]<<8)|pkt[13];off=14;if(ethType===0x8100&&pkt.length>=18){ethType=(pkt[16]<<8)|pkt[17];off=18}}
      else if(linkType===113&&pkt.length>=16){ethType=(pkt[14]<<8)|pkt[15];off=16}
      else if(linkType===101||linkType===12){ethType=(pkt[0]>>4)===6?0x86DD:0x0800;off=0}
      else if(linkType===0&&pkt.length>=4){const fam=pkt[0]|(pkt[1]<<8);ethType=fam===2?0x0800:(fam===24||fam===28||fam===30)?0x86DD:0;off=4}
      let proto='RAW',src='—',dst='—',info=`LinkType ${linkType}`;
      if(ethType===0x0806&&pkt.length>=off+28){
        proto='ARP';const op=(pkt[off+6]<<8)|pkt[off+7];
        src=fmtIp4(pkt,off+14);dst=fmtIp4(pkt,off+24);
        info=op===1?`Who has ${dst}? Tell ${src}`:`${src} is at MAC`;
      }else if(ethType===0x0800&&pkt.length>=off+20){
        const ihl=(pkt[off]&0x0F)*4,pNum=pkt[off+9];
        src=fmtIp4(pkt,off+12);dst=fmtIp4(pkt,off+16);
        const l4=off+ihl;
        if(pNum===6&&pkt.length>=l4+20){
          proto='TCP';
          const sp=(pkt[l4]<<8)|pkt[l4+1],dp=(pkt[l4+2]<<8)|pkt[l4+3],fl=pkt[l4+13];
          const doff=((pkt[l4+12]>>4)&0x0F)*4,payOff=l4+doff;
          src+=`:${sp}`;dst+=`:${dp}`;
          const fs=[];if(fl&2)fs.push('SYN');if(fl&16)fs.push('ACK');if(fl&8)fs.push('PSH');if(fl&1)fs.push('FIN');if(fl&4)fs.push('RST');
          info=`[${fs.join(',')||'TCP'}]`;
          if(pkt.length>payOff){
            const headTxt=new TextDecoder('latin1').decode(pkt.subarray(payOff,Math.min(pkt.length,payOff+64)));
            if(/^(GET|POST|PUT|DELETE|HEAD|OPTIONS|HTTP\/)/.test(headTxt)){proto='HTTP';info=headTxt.split(/\r?\n/)[0].slice(0,80)}
            else if(pkt[payOff]===0x16&&pkt[payOff+1]===0x03){proto='TLS';info='TLS Handshake'}
          }
        }else if(pNum===17&&pkt.length>=l4+8){
          proto='UDP';
          const sp=(pkt[l4]<<8)|pkt[l4+1],dp=(pkt[l4+2]<<8)|pkt[l4+3];
          src+=`:${sp}`;dst+=`:${dp}`;
          if(sp===53||dp===53){proto='DNS';info=dp===53?'DNS Query':'DNS Response'}
          else if(sp===443||dp===443){proto='QUIC';info='UDP/443 QUIC'}
          else info=`Len=${Math.max(0,pkt.length-l4-8)}`;
        }else if(pNum===1&&pkt.length>=l4+4){
          proto='ICMP';info=`Type=${pkt[l4]} Code=${pkt[l4+1]}`;
        }else{proto=`IPv4(${pNum})`;info=`TTL=${pkt[off+8]}`}
      }else if(ethType===0x86DD&&pkt.length>=off+40){
        proto='IPv6';src=fmtIp6(pkt,off+8);dst=fmtIp6(pkt,off+24);
        const nh=pkt[off+6],l4=off+40;
        if((nh===6||nh===17)&&pkt.length>=l4+4){
          proto=nh===6?'TCPv6':'UDPv6';
          const sp=(pkt[l4]<<8)|pkt[l4+1],dp=(pkt[l4+2]<<8)|pkt[l4+3];
          src=`[${src}]:${sp}`;dst=`[${dst}]:${dp}`;info=`Port ${sp} → ${dp}`;
        }else if(nh===58){proto='ICMPv6';info=pkt.length>l4?`Type=${pkt[l4]}`:''}
      }
      rows.push([String(rows.length+1),tsStr,proto,src,dst,String(origLen),info]);
    };

    if(m===0x0A0D0D0A){
      // PCAPNG
      let p=0,le=true,linkType=1;
      while(p+12<=u8.length&&rows.length<maxPkts){
        const bType=dv.getUint32(p,le),bLen=dv.getUint32(p+4,le);
        if(bType===0x0A0D0D0A){
          const bom=dv.getUint32(p+8,false);
          le=(bom===0x4D3C2B1A);
          const realLen=dv.getUint32(p+4,le);
          p+=Math.max(12,realLen);continue;
        }
        if(bLen<12||p+bLen>u8.length)break;
        if(bType===0x00000001&&bLen>=20){linkType=dv.getUint16(p+8,le)}
        else if(bType===0x00000006&&bLen>=32){
          const capLen=dv.getUint32(p+20,le),origLen=dv.getUint32(p+24,le);
          const tHi=dv.getUint32(p+12,le),tLo=dv.getUint32(p+16,le);
          const us=tHi*4294967296+tLo;
          const tsStr=us>1e12?new Date(us/1000).toISOString().slice(11,23):`${(us/1e6).toFixed(4)}s`;
          if(p+28+capLen<=p+bLen)decodePkt(u8.subarray(p+28,p+28+capLen),linkType,tsStr,origLen);
        }else if(bType===0x00000003&&bLen>=16){
          const origLen=dv.getUint32(p+8,le);
          decodePkt(u8.subarray(p+12,Math.min(p+bLen-4,p+12+origLen)),linkType,'—',origLen);
        }
        p+=bLen;
      }
    }else{
      // Classic PCAP
      const le=(m===0xD4C3B2A1||m===0x4D3C2B1A);
      const ns=(m===0xA1B23C4D||m===0x4D3C2B1A);
      const linkType=dv.getUint32(20,le);
      let p=24,t0=null;
      while(p+16<=u8.length&&rows.length<maxPkts){
        const tsSec=dv.getUint32(p,le),tsSub=dv.getUint32(p+4,le);
        const inclLen=dv.getUint32(p+8,le),origLen=dv.getUint32(p+12,le);
        p+=16;if(p+inclLen>u8.length)break;
        const t=tsSec+tsSub/(ns?1e9:1e6);if(t0===null)t0=t;
        const tsStr=`+${(t-t0).toFixed(4)}s`;
        decodePkt(u8.subarray(p,p+inclLen),linkType,tsStr,origLen);
        p+=inclLen;
      }
    }
    if(!rows.length)throw new Error('未解析到数据包');
    const note=`<div class="vbar"><div class="vbar-g"><span>网络抓包 (${m===0x0A0D0D0A?'PCAPNG':'PCAP'}) · 已解析 ${rows.length} 个数据包</span></div></div>`;
    renderTableData(['#','时间','协议','源地址','目标地址','长度','摘要'],rows,name,note);
  }catch(err){
    toast('抓包解析失败：'+(err?.message||''));
    renderHex(S.file,u8);
  }
}


/* ==================== 19. V5.0 POST-QUANTUM STUDIO & MULTI-TASK ARCHIVE QUEUE ==================== */
async function renderSafetensorsFile(file,name){
  try{
    if(file.size<16)throw new Error('文件过短');
    const lenBuf=await file.slice(0,8).arrayBuffer();
    const dv=new DataView(lenBuf);
    const hLen=dv.getUint32(4,true)*4294967296+dv.getUint32(0,true);
    if(!hLen||8+hLen>file.size||hLen>64*1024*1024)throw new Error('SafeTensors 头部长度异常');
    const headChunk=new Uint8Array(await file.slice(0,8+hLen).arrayBuffer());
    renderSafetensors(headChunk,name);
  }catch(err){
    toast('SafeTensors 头部读取失败：'+(err?.message||''));
    renderHex(file);
  }
}


/* ==================== 23. ZERO-DEPENDENCY APPLE BINARY PLIST (bplist00) DECODER ==================== */
function parseBinaryPlist(u8){
  if(!u8||u8.length<40)throw new Error('bplist 文件过短');
  const magic=new TextDecoder('ascii').decode(u8.subarray(0,8));
  if(!magic.startsWith('bplist0'))throw new Error('非 bplist00 格式');
  const dv=new DataView(u8.buffer,u8.byteOffset,u8.byteLength);
  const tr=u8.length-32;
  const offSize=u8[tr+6],refSize=u8[tr+7];
  const readUInt=(pos,n)=>{
    let v=0;
    for(let i=0;i<n;i++)v=v*256+(u8[pos+i]||0);
    return v;
  };
  const numObjs=readUInt(tr+8,8),topObj=readUInt(tr+16,8),offTblPos=readUInt(tr+24,8);
  if(offSize<1||offSize>8||refSize<1||refSize>8||offTblPos>=tr||numObjs>500000){
    throw new Error('bplist 尾部索引表越界');
  }
  const offsets=new Array(numObjs);
  for(let i=0;i<numObjs;i++){
    const p=offTblPos+i*offSize;
    if(p+offSize>tr)throw new Error('bplist 偏移表截断');
    offsets[i]=readUInt(p,offSize);
  }
  const readLen=(pos,lowNibble)=>{
    if(lowNibble!==0x0F)return[lowNibble,pos];
    const intTag=u8[pos];
    const byteCnt=1<<(intTag&0x0F);
    return[readUInt(pos+1,byteCnt),pos+1+byteCnt];
  };
  const APPLE_EPOCH_MS=Date.UTC(2001,0,1,0,0,0);
  const u16be=new TextDecoder('utf-16be');
  const utf8=new TextDecoder('utf-8');
  const visiting=new Set();

  function parseObj(idx){
    if(idx<0||idx>=numObjs)return null;
    if(visiting.has(idx))return '[Circular]';
    const pos=offsets[idx];
    if(pos<8||pos>=tr)return null;
    const marker=u8[pos],hi=marker&0xF0,lo=marker&0x0F;
    if(hi===0x00){
      if(lo===0x08)return false;
      if(lo===0x09)return true;
      return null;
    }
    if(hi===0x10){
      const n=1<<lo;
      if(n===1)return u8[pos+1];
      if(n===2)return dv.getUint16(pos+1,false);
      if(n===4)return dv.getUint32(pos+1,false);
      if(n===8){
        const bi=dv.getBigInt64(pos+1,false);
        return(bi>=-9007199254740991n&&bi<=9007199254740991n)?Number(bi):bi.toString();
      }
      return readUInt(pos+1,Math.min(8,n));
    }
    if(hi===0x20){
      const n=1<<lo;
      if(n===4)return dv.getFloat32(pos+1,false);
      if(n===8)return dv.getFloat64(pos+1,false);
      return 0;
    }
    if(hi===0x30){
      const sec=dv.getFloat64(pos+1,false);
      const dt=new Date(APPLE_EPOCH_MS+sec*1000);
      return{__plistType:'date',iso:isNaN(dt.getTime())?String(sec):dt.toISOString()};
    }
    if(hi===0x40){
      const[len,p1]=readLen(pos+1,lo);
      const raw=u8.subarray(p1,Math.min(u8.length,p1+len));
      let bin='';for(let i=0;i<raw.length;i+=0x8000)bin+=String.fromCharCode.apply(null,raw.subarray(i,i+0x8000));
      return{__plistType:'data',byteLength:raw.length,base64:btoa(bin),raw};
    }
    if(hi===0x50){
      const[len,p1]=readLen(pos+1,lo);
      return new TextDecoder('latin1').decode(u8.subarray(p1,Math.min(u8.length,p1+len)));
    }
    if(hi===0x60){
      const[charLen,p1]=readLen(pos+1,lo);
      return u16be.decode(u8.subarray(p1,Math.min(u8.length,p1+charLen*2)));
    }
    if(hi===0x70){
      const[len,p1]=readLen(pos+1,lo);
      return utf8.decode(u8.subarray(p1,Math.min(u8.length,p1+len)));
    }
    if(hi===0x80){
      return{CF$UID:readUInt(pos+1,lo+1)};
    }
    if(hi===0xA0||hi===0xC0){
      visiting.add(idx);
      const[cnt,p1]=readLen(pos+1,lo);
      const arr=[];
      for(let i=0;i<cnt&&p1+(i+1)*refSize<=u8.length;i++){
        arr.push(parseObj(readUInt(p1+i*refSize,refSize)));
      }
      visiting.delete(idx);
      return arr;
    }
    if(hi===0xD0){
      visiting.add(idx);
      const[cnt,p1]=readLen(pos+1,lo);
      const kStart=p1,vStart=p1+cnt*refSize,obj={};
      for(let i=0;i<cnt&&vStart+(i+1)*refSize<=u8.length;i++){
        const k=parseObj(readUInt(kStart+i*refSize,refSize));
        const v=parseObj(readUInt(vStart+i*refSize,refSize));
        obj[String(k??`key_${i}`)]=v;
      }
      visiting.delete(idx);
      return obj;
    }
    return null;
  }
  return{root:parseObj(topObj),numObjects:numObjs,offSize,refSize};
}

function bplistToCleanJson(v){
  if(v===null||v===undefined||typeof v!=='object')return v;
  if(v.__plistType==='date')return v.iso;
  if(v.__plistType==='data')return `<DATA ${v.byteLength}B: ${v.base64.slice(0,64)}${v.base64.length>64?'...':''}>`;
  if(Array.isArray(v))return v.map(bplistToCleanJson);
  const o={};for(const[k,val]of Object.entries(v))o[k]=bplistToCleanJson(val);
  return o;
}

function bplistToXml(root){
  const xe=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  const ser=(v,ind)=>{
    const pad='  '.repeat(ind);
    if(v===null||v===undefined)return `${pad}<string></string>`;
    if(typeof v==='boolean')return `${pad}<${v?'true':'false'}/>`;
    if(typeof v==='number')return Number.isInteger(v)?`${pad}<integer>${v}</integer>`:`${pad}<real>${v}</real>`;
    if(typeof v==='string')return `${pad}<string>${xe(v)}</string>`;
    if(v.__plistType==='date')return `${pad}<date>${xe(v.iso)}</date>`;
    if(v.__plistType==='data'){
      const wrapped=(v.base64.match(/.{1,68}/g)||['']).map(l=>`${pad}  ${l}`).join('\n');
      return `${pad}<data>\n${wrapped}\n${pad}</data>`;
    }
    if(Array.isArray(v)){
      if(!v.length)return `${pad}<array/>`;
      return `${pad}<array>\n${v.map(x=>ser(x,ind+1)).join('\n')}\n${pad}</array>`;
    }
    const keys=Object.keys(v);
    if(!keys.length)return `${pad}<dict/>`;
    return `${pad}<dict>\n${keys.map(k=>`${pad}  <key>${xe(k)}</key>\n${ser(v[k],ind+1)}`).join('\n')}\n${pad}</dict>`;
  };
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n${ser(root,0)}\n</plist>`;
}

function renderBplist(u8,name,initTab=0){
  let parsed;
  try{parsed=parseBinaryPlist(u8)}catch(err){toast('二进制 Plist 解析失败：'+(err?.message||''));renderHex(S.file,u8);return}
  const xmlStr=bplistToXml(parsed.root);
  const cleanJson=bplistToCleanJson(parsed.root);
  const jsonStr=JSON.stringify(cleanJson,null,2);
  const mainResData=parsed.root?.WebMainResource?.WebResourceData;
  const webHtml=(mainResData?.__plistType==='data'&&mainResData.raw)?decodeText(mainResData.raw):'';

  const acts=[
    {name:'导出 XML .plist',sub:'.plist',fn:()=>dlText(xmlStr,stemOf(name)+'.plist','application/xml')},
    {name:'导出为 JSON',sub:'.json',fn:()=>dlText(jsonStr,stemOf(name)+'.json','application/json')},
    {name:'复制 XML 源码',fn:()=>copyTxt(xmlStr,'已复制 XML Plist')}
  ];
  if(webHtml)acts.unshift({name:'渲染 WebArchive 网页内容',fn:()=>renderHtml(webHtml,name)});
  setAction('导出',acts);

  const draw=tab=>{
    if(tab===1){
      $('view').innerHTML=`<div class="vbar"><div class="vbar-g"><span>Apple Binary Plist (bplist00 → XML) · 共 ${parsed.numObjects} 个对象</span></div><div class="vbar-g"><button class="btn sm sub" id="bpCpXml">复制 XML</button></div></div><div id="bpXmlHost"></div>`;
      const ls=xmlStr.split('\n');
      mountVirtualLines($('bpXmlHost'),ls.length,i=>`<div class="cl"><span class="cl-n">${i+1}</span><span class="cl-t">${hiCodeCached(ls[i],'xml')}</span></div>`,22);
      if($('bpCpXml'))$('bpCpXml').onclick=()=>copyTxt(xmlStr,'已复制 XML Plist');
      return;
    }
    renderJson(jsonStr,false,name);
    // Re-attach bplist toggle & actions because renderJson sets its own bar
    setAction('导出',acts);
    setCenterToggle(['结构树','XML 源码'],0,i=>draw(i));
  };
  setCenterToggle(['结构树','XML 源码'],initTab,i=>draw(i));
  draw(initTab);
}


Object.assign(VP, {
  parseCsv, drawChart, renderTableData, detectCsvSep, renderCsv, renderCsvStreamingFile, haversine,
  renderGeo, renderXml, renderConfig, renderIcs, renderVcf, renderEml, b64u, renderJwt, parseDer,
  decOid, renderPem, renderNpy, renderSqlite, renderHar, renderTorrent, renderParquet, renderSafetensors,
  renderPcap, renderSafetensorsFile, parseBinaryPlist, bplistToCleanJson, bplistToXml, renderBplist
});
})();
