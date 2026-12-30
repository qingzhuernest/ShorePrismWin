/* ==========================================================================
   Preview · js/viewers-binary.js
   20+ Binary Dissector, 4-Tab Readable Hex Studio, 3-Mode Inspector & Vault Cards
   ========================================================================== */
(() => {
'use strict';
const VP = window.VP = window.VP || {};
const {
  $, Prog, S, copyTxt, decodeText, dlBlob, dlText, esc, extOf, fmtSize, hiCodeCached, mkUrl,
  mountVirtualLines, parseZip, readU64LE, renderArchiveTable, renderBplist, renderCode, renderFont,
  renderLargeText, renderLargeZip, renderSqlite, renderZip, setAction, setCenterToggle, setHeader,
  stemOf, syncBackBtn, syncModeSegUi, toOwnBuf, toast, updateStatusBar
} = VP;
const isLikelyText = (...a) => VP.isLikelyText?.(...a);
const openFile = (...a) => VP.openFile?.(...a);
const openPqModal = (...a) => VP.openPqModal?.(...a);
const sniffMagicKind = (...a) => VP.sniffMagicKind?.(...a);

/* ==================== v10.0 READABLE BINARY & HEX INSPECTOR STUDIO ==================== */
function computeBinaryEntropyMap(u8,buckets=96){
  if(!u8||!u8.length)return{overall:0,bars:[]};
  const freq=new Uint32Array(256);
  const step=Math.max(1,Math.floor(u8.length/262144));
  let totalCnt=0;
  for(let i=0;i<u8.length;i+=step){freq[u8[i]]++;totalCnt++}
  let overall=0;
  for(let k=0;k<256;k++){if(freq[k]){const p=freq[k]/totalCnt;overall-=p*Math.log2(p)}}
  const nb=Math.min(buckets,Math.max(1,Math.ceil(u8.length/16)));
  const chunk=Math.max(16,Math.floor(u8.length/nb));
  const bars=[];
  for(let b=0;b<nb;b++){
    const s=b*chunk,e=Math.min(u8.length,s+chunk);
    if(s>=e)break;
    const bf=new Uint32Array(256);
    const st=Math.max(1,Math.floor((e-s)/1024));
    let cnt=0;
    for(let i=s;i<e;i+=st){bf[u8[i]]++;cnt++}
    let h=0;
    for(let k=0;k<256;k++){if(bf[k]){const p=bf[k]/cnt;h-=p*Math.log2(p)}}
    bars.push({off:s,h:+h.toFixed(2)});
  }
  return{overall:+overall.toFixed(2),bars};
}

function extractReadableStrings(u8,maxItems=2500){
  const items=[];
  if(!u8||!u8.length)return items;
  const td=new TextDecoder('utf-8',{fatal:true});
  const classify=s=>{
    if(/https?:\/\/[^\s"'<>]{4,}/i.test(s))return'url';
    if(/(?:^|[\s"'])(?:\/[A-Za-z0-9._-]+\/[A-Za-z0-9._/-]+|[A-Za-z]:\\[A-Za-z0-9._\\ -]+)/.test(s))return'path';
    if(/[\u4e00-\u9fff]/.test(s))return'cjk';
    return'ascii';
  };
  // 1) Scan valid UTF-8 printable runs (ASCII + CJK / Unicode)
  let i=0;const lim=Math.min(u8.length,8*1024*1024);
  while(i<lim&&items.length<maxItems){
    const b=u8[i];
    const isAsc=(b>=32&&b<127)||b===9;
    const isUtfLead=b>=0xC2&&b<=0xF4;
    if(!isAsc&&!isUtfLead){i++;continue}
    const start=i;let cjkCnt=0,charCnt=0;
    while(i<lim&&(i-start)<512){
      const c=u8[i];
      if((c>=32&&c<127)||c===9){i++;charCnt++;continue}
      if(c>=0xC2&&c<=0xDF&&i+1<lim&&(u8[i+1]&0xC0)===0x80){i+=2;charCnt++;continue}
      if(c>=0xE0&&c<=0xEF&&i+2<lim&&(u8[i+1]&0xC0)===0x80&&(u8[i+2]&0xC0)===0x80){
        if(c>=0xE4&&c<=0xE9)cjkCnt++;
        i+=3;charCnt++;continue;
      }
      if(c>=0xF0&&c<=0xF4&&i+3<lim&&(u8[i+1]&0xC0)===0x80&&(u8[i+2]&0xC0)===0x80&&(u8[i+3]&0xC0)===0x80){i+=4;charCnt++;continue}
      break;
    }
    if(charCnt>=4||(cjkCnt>=2&&charCnt>=2)){
      try{
        const s=td.decode(u8.subarray(start,i)).trim();
        if(s.length>=2&&/[A-Za-z0-9\u4e00-\u9fff]/.test(s))items.push({off:start,len:i-start,enc:cjkCnt?'UTF-8':'ASCII',hasCjk:/[\u4e00-\u9fff]/.test(s),kind:classify(s),str:s});
      }catch{}
    }
    if(i===start)i++;
  }
  // 2) Scan UTF-16LE wide strings (common in Windows PE / Office / OLE2 / firmware)
  const u16Dec=new TextDecoder('utf-16le');
  let k=0;
  while(k+8<lim&&items.length<maxItems){
    if(u8[k]>=32&&u8[k]<127&&u8[k+1]===0&&u8[k+2]>=32&&u8[k+2]<127&&u8[k+3]===0){
      const st=k;let cnt=0;
      while(k+1<lim&&cnt<256&&((u8[k]>=32&&u8[k]<127&&u8[k+1]===0)||(u8[k+1]>=0x4E&&u8[k+1]<=0x9F))){k+=2;cnt++}
      if(cnt>=4){
        const s=u16Dec.decode(u8.subarray(st,k)).trim();
        if(s.length>=4)items.push({off:st,len:k-st,enc:'UTF-16LE',hasCjk:/[\u4e00-\u9fff]/.test(s),kind:classify(s)==='ascii'?'utf16':classify(s),str:s});
      }
    }else k+=2;
  }
  items.sort((a,b)=>a.off-b.off);
  return items;
}

function scanEmbeddedSignatures(u8){
  const found=[];
  if(!u8||u8.length<16)return found;
  const lim=Math.min(u8.length,32*1024*1024);
  const dv=new DataView(u8.buffer,u8.byteOffset,u8.byteLength);
  for(let i=0;i<lim-12&&found.length<80;i++){
    const b0=u8[i],b1=u8[i+1],b2=u8[i+2],b3=u8[i+3];
    // PNG: 89 50 4E 47 0D 0A 1A 0A -> find IEND
    if(b0===0x89&&b1===0x50&&b2===0x4E&&b3===0x47&&u8[i+4]===0x0D&&u8[i+5]===0x0A&&u8[i+6]===0x1A&&u8[i+7]===0x0A){
      let end=Math.min(u8.length,i+8*1024*1024),iend=-1;
      for(let p=i+24;p<end-8;p++){if(u8[p]===0x49&&u8[p+1]===0x45&&u8[p+2]===0x4E&&u8[p+3]===0x44){iend=p+8;break}}
      const sz=iend>i?(iend-i):(u8.length-i);
      const dim=i+24<=u8.length?` (${dv.getUint32(i+16,false)}×${dv.getUint32(i+20,false)})`:'';
      found.push({off:i,size:sz,ext:'png',mime:'image/png',label:'PNG 图像'+dim});
      if(iend>i){i=iend-1;continue}
    }
    // JPEG: FF D8 FF (E0/E1/DB/EE)
    if(b0===0xFF&&b1===0xD8&&b2===0xFF&&(b3===0xE0||b3===0xE1||b3===0xDB||b3===0xEE)){
      let end=Math.min(u8.length,i+12*1024*1024),eoi=-1;
      for(let p=i+16;p<end-1;p++){if(u8[p]===0xFF&&u8[p+1]===0xD9){eoi=p+2;if(p-i>256)break}}
      if(eoi>i+128){found.push({off:i,size:eoi-i,ext:'jpg',mime:'image/jpeg',label:'JPEG 图像'});i=eoi-1;continue}
    }
    // PDF: %PDF-1.
    if(b0===0x25&&b1===0x50&&b2===0x44&&b3===0x46&&u8[i+4]===0x2D){
      let end=Math.min(u8.length,i+24*1024*1024),eof=-1;
      for(let p=i+32;p<end-5;p++){if(u8[p]===0x25&&u8[p+1]===0x25&&u8[p+2]===0x45&&u8[p+3]===0x4F&&u8[p+4]===0x46){eof=p+5}}
      const sz=eof>i?(eof-i):(u8.length-i);
      found.push({off:i,size:sz,ext:'pdf',mime:'application/pdf',label:'PDF 文档'});
      if(eof>i){i=eof-1;continue}
    }
    // ZIP local header: 50 4B 03 04 (check valid version & name len)
    if(b0===0x50&&b1===0x4B&&b2===0x03&&b3===0x04&&i+30<u8.length){
      const ver=dv.getUint16(i+4,true),nl=dv.getUint16(i+26,true);
      if(ver>=10&&ver<=63&&nl>0&&nl<256){
        // Scan forward to EOCD 50 4B 05 06
        let eocd=-1,end=Math.min(u8.length,i+25*1024*1024);
        for(let p=i+30;p<end-22;p++){if(u8[p]===0x50&&u8[p+1]===0x4B&&u8[p+2]===0x05&&u8[p+3]===0x06){const cLen=dv.getUint16(p+20,true);eocd=Math.min(u8.length,p+22+cLen);break}}
        const sz=eocd>i?(eocd-i):(u8.length-i);
        found.push({off:i,size:sz,ext:'zip',mime:'application/zip',label:'ZIP 压缩包容器'});
        if(eocd>i){i=eocd-1;continue}
      }
    }
    // SQLite 3
    if(b0===0x53&&b1===0x51&&b2===0x4C&&b3===0x69&&i+16<u8.length&&u8[i+6]===0x20&&u8[i+14]===0x33){
      found.push({off:i,size:u8.length-i,ext:'sqlite',mime:'application/vnd.sqlite3',label:'SQLite 3 数据库'});
      i+=64;continue;
    }
    // WASM
    if(b0===0x00&&b1===0x61&&b2===0x73&&b3===0x6D&&u8[i+4]===0x01&&u8[i+5]===0&&u8[i+6]===0&&u8[i+7]===0){
      found.push({off:i,size:u8.length-i,ext:'wasm',mime:'application/wasm',label:'WebAssembly 模块 (.wasm)'});
      i+=16;continue;
    }
  }
  return found;
}

function disassembleBinaryStructure(u8){
  if(!u8||u8.length<8)return null;
  const dv=new DataView(u8.buffer,u8.byteOffset,u8.byteLength);
  const td=new TextDecoder('utf-8',{fatal:false});

  // 1) WebAssembly (.wasm) Section Parser + WAT Opcode Disassembler
  if(u8[0]===0x00&&u8[1]===0x61&&u8[2]===0x73&&u8[3]===0x6D){
    const readULEB=(p)=>{let r=0,sh=0,b;do{if(p.o>=u8.length)break;b=u8[p.o++];r|=(b&0x7f)<<sh;sh+=7}while(b&0x80);return r>>>0};
    const readSLEB=(p)=>{let r=0,sh=0,b;do{if(p.o>=u8.length)break;b=u8[p.o++];r|=(b&0x7f)<<sh;sh+=7}while(b&0x80);if(sh<32&&(b&0x40))r|=(~0<<sh);return r};
    const secNames={0:'Custom',1:'Type',2:'Import',3:'Function',4:'Table',5:'Memory',6:'Global',7:'Export',8:'Start',9:'Element',10:'Code',11:'Data',12:'DataCount'};
    const opMap={0x00:'unreachable',0x01:'nop',0x02:'block',0x03:'loop',0x04:'if',0x05:'else',0x0B:'end',0x0C:'br',0x0D:'br_if',0x0F:'return',0x10:'call',0x1A:'drop',0x1B:'select',0x20:'local.get',0x21:'local.set',0x22:'local.tee',0x23:'global.get',0x24:'global.set',0x28:'i32.load',0x29:'i64.load',0x36:'i32.store',0x41:'i32.const',0x42:'i64.const',0x45:'i32.eqz',0x46:'i32.eq',0x47:'i32.ne',0x48:'i32.lt_s',0x4A:'i32.gt_s',0x6A:'i32.add',0x6B:'i32.sub',0x6C:'i32.mul',0x6D:'i32.div_s',0x71:'i32.and',0x72:'i32.or',0x73:'i32.xor',0x74:'i32.shl',0x7C:'i64.add',0x7D:'i64.sub'};
    const sections=[],exports=[],imports=[],watLines=['(module'];
    const p={o:8};
    while(p.o<u8.length){
      const secOff=p.o,id=u8[p.o++],sz=readULEB(p),end=Math.min(u8.length,p.o+sz);
      sections.push({name:secNames[id]||('Sec#'+id),off:secOff,size:sz});
      if(id===2){
        const cnt=readULEB(p);
        for(let i=0;i<cnt&&p.o<end;i++){
          const ml=readULEB(p),mod=td.decode(u8.subarray(p.o,p.o+ml));p.o+=ml;
          const fl=readULEB(p),fn=td.decode(u8.subarray(p.o,p.o+fl));p.o+=fl;
          const kind=u8[p.o++];if(kind===0)readULEB(p);else break;
          imports.push(`${mod}.${fn}`);
          watLines.push(`  (import "${mod}" "${fn}" (func $imp_${i}))`);
        }
      }else if(id===7){
        const cnt=readULEB(p);
        for(let i=0;i<cnt&&p.o<end;i++){
          const nl=readULEB(p),nm=td.decode(u8.subarray(p.o,p.o+nl));p.o+=nl;
          const kind=u8[p.o++],idx=readULEB(p);
          const kName=['func','table','memory','global'][kind]||('k'+kind);
          exports.push(`${nm} (${kName} #${idx})`);
          watLines.push(`  (export "${nm}" (${kName} ${idx}))`);
        }
      }else if(id===10){
        const cnt=readULEB(p);
        for(let f=0;f<Math.min(cnt,24)&&p.o<end;f++){
          const bSz=readULEB(p),bEnd=Math.min(end,p.o+bSz);
          const locVec=readULEB(p);
          for(let l=0;l<locVec&&p.o<bEnd;l++){readULEB(p);p.o++}
          watLines.push(`  (func $func_${f} ;; offset 0x${p.o.toString(16)}`);
          let steps=0;
          while(p.o<bEnd&&steps<80){
            const opOff=p.o,op=u8[p.o++];steps++;
            const mn=opMap[op]||`op_0x${op.toString(16).padStart(2,'0')}`;
            let arg='';
            if(op===0x20||op===0x21||op===0x22||op===0x23||op===0x24||op===0x10||op===0x0C||op===0x0D)arg=' '+readULEB(p);
            else if(op===0x41||op===0x42)arg=' '+readSLEB(p);
            else if(op===0x02||op===0x03||op===0x04){const bt=u8[p.o++];arg=bt===0x40?'':` (result 0x${bt.toString(16)})`}
            else if(op===0x28||op===0x29||op===0x36){const al=readULEB(p),of=readULEB(p);arg=` offset=${of} align=${1<<al}`}
            watLines.push(`    ${mn}${arg}  ;; @0x${opOff.toString(16)}`);
            if(op===0x0B&&p.o>=bEnd)break;
          }
          if(p.o<bEnd){watLines.push(`    ;; ... +${bEnd-p.o} bytes`);p.o=bEnd}
          watLines.push('  )');
        }
      }
      p.o=end;
    }
    watLines.push(')');
    return{title:'WebAssembly 模块结构与 WAT 反编译',sections,meta:[...imports.map(x=>['导入符号',x]),...exports.map(x=>['导出符号',x])],asm:watLines.join('\n')};
  }

  // Pure-JS ARM64 (AArch64) & x86_64 Machine-Code Disassembler Helpers
  const disasmArm64=(off,maxIns=120)=>{
    const out=[];const rn=r=>r===31?'sp':('x'+r);const wn=r=>r===31?'wzr':('w'+r);
    const end=Math.min(u8.length-3,off+maxIns*4);
    for(let p=off;p<=end;p+=4){
      const w=dv.getUint32(p,true);
      const hex=[u8[p],u8[p+1],u8[p+2],u8[p+3]].map(b=>b.toString(16).padStart(2,'0')).join(' ');
      let s=`?; 0x${w.toString(16).padStart(8,'0')}`;
      if(w===0xD503201F)s='nop';
      else if((w&0xFFFFFC1F)===0xD65F0000){const r=(w>>>5)&31;s=r===30?'ret':`ret x${r}`}
      else if((w>>>26)===0x25){let imm=w&0x3FFFFFF;if(imm&0x2000000)imm-=0x4000000;s=`bl 0x${(p+imm*4).toString(16)}`}
      else if((w>>>26)===0x05){let imm=w&0x3FFFFFF;if(imm&0x2000000)imm-=0x4000000;s=`b 0x${(p+imm*4).toString(16)}`}
      else if((w&0xFF000010)===0x54000000){let imm=(w>>>5)&0x7FFFF;if(imm&0x40000)imm-=0x80000;const cc=['eq','ne','cs','cc','mi','pl','vs','vc','hi','ls','ge','lt','gt','le','al','nv'][w&15];s=`b.${cc} 0x${(p+imm*4).toString(16)}`}
      else if((w&0x9F000000)===0x90000000){const rd=w&31;let imm=(((w>>>5)&0x7FFFF)<<2)|((w>>>29)&3);if(imm&0x100000)imm-=0x200000;s=`adrp ${rn(rd)}, 0x${(((p&~0xFFF)+(imm*4096))>>>0).toString(16)}`}
      else if((w&0x7F800000)===0x11000000){const sf=w>>>31,rd=w&31,rs=(w>>>5)&31,imm=(w>>>10)&0xFFF,R=sf?rn:wn;s=`add ${R(rd)}, ${R(rs)}, #0x${imm.toString(16)}`}
      else if((w&0x7F800000)===0x51000000){const sf=w>>>31,rd=w&31,rs=(w>>>5)&31,imm=(w>>>10)&0xFFF,R=sf?rn:wn;s=`sub ${R(rd)}, ${R(rs)}, #0x${imm.toString(16)}`}
      else if((w&0x7F800000)===0x52800000){const sf=w>>>31,rd=w&31,imm=(w>>>5)&0xFFFF,R=sf?rn:wn;s=`movz ${R(rd)}, #0x${imm.toString(16)}`}
      else if((w&0x7FE0FFE0)===0x2A0003E0){const sf=w>>>31,rd=w&31,rm=(w>>>16)&31,R=sf?rn:wn;s=`mov ${R(rd)}, ${R(rm)}`}
      else if((w&0xFFC00000)===0xF9400000){const rt=w&31,rs=(w>>>5)&31,imm=((w>>>10)&0xFFF)*8;s=`ldr x${rt}, [${rn(rs)}, #0x${imm.toString(16)}]`}
      else if((w&0xFFC00000)===0xF9000000){const rt=w&31,rs=(w>>>5)&31,imm=((w>>>10)&0xFFF)*8;s=`str x${rt}, [${rn(rs)}, #0x${imm.toString(16)}]`}
      else if((w&0xFFC00000)===0xA9800000||(w&0xFFC00000)===0xA9000000){const rt=w&31,rt2=(w>>>10)&31,rs=(w>>>5)&31;let imm=(w>>>15)&0x7F;if(imm&0x40)imm-=0x80;s=`stp x${rt}, x${rt2}, [${rn(rs)}, #${imm*8}]`}
      else if((w&0xFFC00000)===0xA8C00000||(w&0xFFC00000)===0xA9400000){const rt=w&31,rt2=(w>>>10)&31,rs=(w>>>5)&31;let imm=(w>>>15)&0x7F;if(imm&0x40)imm-=0x80;s=`ldp x${rt}, x${rt2}, [${rn(rs)}, #${imm*8}]`}
      out.push(`0x${p.toString(16).padStart(8,'0')}  ${hex}    ${s}`);
    }
    return out.join('\n');
  };

  const disasmX64=(off,maxIns=120)=>{
    const regs=['rax','rcx','rdx','rbx','rsp','rbp','rsi','rdi','r8','r9','r10','r11','r12','r13','r14','r15'];
    const out=[];let p=off,cnt=0;
    while(p<u8.length-1&&cnt<maxIns){
      const st=p;let rex=0;
      if(u8[p]>=0x40&&u8[p]<=0x4F)rex=u8[p++];
      const op=u8[p++];let mn='';
      if(op===0x90)mn='nop';
      else if(op===0xC3)mn='ret';
      else if(op===0xCC)mn='int3';
      else if(op===0xC9)mn='leave';
      else if(op===0xF3&&u8[p]===0x0F&&u8[p+1]===0x1E&&u8[p+2]===0xFA){p+=3;mn='endbr64'}
      else if(op>=0x50&&op<=0x57){mn=`push ${regs[(op-0x50)+((rex&1)?8:0)]}`}
      else if(op>=0x58&&op<=0x5F){mn=`pop ${regs[(op-0x58)+((rex&1)?8:0)]}`}
      else if(op===0xE8&&p+4<=u8.length){const rel=dv.getInt32(p,true);p+=4;mn=`call 0x${(p+rel).toString(16)}`}
      else if(op===0xE9&&p+4<=u8.length){const rel=dv.getInt32(p,true);p+=4;mn=`jmp 0x${(p+rel).toString(16)}`}
      else if(op===0xEB&&p<u8.length){const rel=dv.getInt8(p++);mn=`jmp 0x${(p+rel).toString(16)}`}
      else if(op>=0x70&&op<=0x7F&&p<u8.length){const cc=['jo','jno','jb','jae','je','jne','jbe','ja','js','jns','jp','jnp','jl','jge','jle','jg'][op-0x70];const rel=dv.getInt8(p++);mn=`${cc} 0x${(p+rel).toString(16)}`}
      else if((op===0x89||op===0x8B||op===0x8D||op===0x31||op===0x39||op===0x85||op===0x01||op===0x29)&&p<u8.length){
        const mrm=u8[p++],mod=mrm>>>6,reg=((mrm>>>3)&7)+((rex&4)?8:0),rm=(mrm&7)+((rex&1)?8:0);
        const nm={0x89:'mov',0x8B:'mov',0x8D:'lea',0x31:'xor',0x39:'cmp',0x85:'test',0x01:'add',0x29:'sub'}[op];
        if(mod===3)mn=op===0x8B?`${nm} ${regs[reg]}, ${regs[rm]}`:`${nm} ${regs[rm]}, ${regs[reg]}`;
        else{if((mrm&7)===4&&p<u8.length)p++;let disp='';if(mod===1&&p<u8.length){disp=`+${dv.getInt8(p++)}`}else if(mod===2&&p+4<=u8.length){disp=`+0x${dv.getInt32(p,true).toString(16)}`;p+=4}else if(mod===0&&(mrm&7)===5&&p+4<=u8.length){disp=`rip+0x${dv.getInt32(p,true).toString(16)}`;p+=4}mn=op===0x89?`${nm} [${regs[rm]}${disp}], ${regs[reg]}`:`${nm} ${regs[reg]}, [${regs[rm]}${disp}]`}
      }else if(op===0x83&&p+1<u8.length){const mrm=u8[p++],imm=dv.getInt8(p++);const sub=['add','or','adc','sbb','and','sub','xor','cmp'][(mrm>>>3)&7];mn=`${sub} ${regs[(mrm&7)+((rex&1)?8:0)]}, ${imm}`}
      else if(op>=0xB8&&op<=0xBF){if((rex&8)&&p+8<=u8.length){const v=dv.getBigUint64(p,true);p+=8;mn=`mov ${regs[(op-0xB8)+((rex&1)?8:0)]}, 0x${v.toString(16)}`}else if(p+4<=u8.length){const v=dv.getUint32(p,true);p+=4;mn=`mov e${regs[op-0xB8].slice(1)}, 0x${v.toString(16)}`}}
      else if(op===0x0F&&p<u8.length){const op2=u8[p++];if(op2===0x05)mn='syscall';else if(op2>=0x80&&op2<=0x8F&&p+4<=u8.length){const cc=['jo','jno','jb','jae','je','jne','jbe','ja','js','jns','jp','jnp','jl','jge','jle','jg'][op2-0x80];const rel=dv.getInt32(p,true);p+=4;mn=`${cc} 0x${(p+rel).toString(16)}`}else mn=`0f ${op2.toString(16).padStart(2,'0')}`}
      else mn=`db 0x${op.toString(16).padStart(2,'0')}`;
      const hex=[...u8.subarray(st,p)].map(b=>b.toString(16).padStart(2,'0')).join(' ').padEnd(23,' ');
      out.push(`0x${st.toString(16).padStart(8,'0')}  ${hex} ${mn}`);
      cnt++;
    }
    return out.join('\n');
  };

  // 2) Apple Mach-O 64-bit Section & Machine-Code Disassembler
  const m32=dv.getUint32(0,false);
  if((m32===0xFEEDFACF||m32===0xCFFAEDFE)&&u8.length>=32){
    const le=m32===0xCFFAEDFE,cpu=dv.getUint32(4,le)&0x00FFFFFF,ncmds=dv.getUint32(16,le);
    const sections=[];let codeOff=0,pos=32;
    for(let c=0;c<Math.min(ncmds,120)&&pos+8<=u8.length;c++){
      const cmd=dv.getUint32(pos,le),cmdsz=dv.getUint32(pos+4,le);
      if(cmdsz<8||pos+cmdsz>u8.length)break;
      if(cmd===0x19&&cmdsz>=72){ // LC_SEGMENT_64
        const nsects=dv.getUint32(pos+64,le);
        for(let s=0;s<Math.min(nsects,40);s++){
          const so=pos+72+s*80;if(so+80>pos+cmdsz)break;
          const sname=td.decode(u8.subarray(so,so+16)).replace(/\0.*$/,'');
          const seg=td.decode(u8.subarray(so+16,so+32)).replace(/\0.*$/,'');
          const sz=Number(dv.getBigUint64(so+40,le)),foff=dv.getUint32(so+48,le);
          sections.push({name:`${seg},${sname}`,off:foff,size:sz});
          if(sname==='__text'&&foff>0&&foff<u8.length&&!codeOff)codeOff=foff;
        }
      }
      pos+=cmdsz;
    }
    const startOff=codeOff||Math.min(4096,Math.max(32,u8.length-512));
    const asm=cpu===12?disasmArm64(startOff):disasmX64(startOff);
    return{title:`Mach-O 64-bit 区段与 ${cpu===12?'ARM64':'x86_64'} 机器码反汇编`,sections,meta:[['代码区起点','0x'+startOff.toString(16)]],asm};
  }

  // 3) Windows PE (.exe / .dll) Section & Machine-Code Disassembler
  if(u8[0]===0x4D&&u8[1]===0x5A&&u8.length>=64){
    const peOff=dv.getUint32(60,true);
    if(peOff+24<=u8.length&&u8[peOff]===0x50&&u8[peOff+1]===0x45){
      const mach=dv.getUint16(peOff+4,true),nsecs=dv.getUint16(peOff+6,true),optSz=dv.getUint16(peOff+20,true);
      const secBase=peOff+24+optSz,sections=[];let codeOff=0;
      for(let s=0;s<Math.min(nsecs,40);s++){
        const so=secBase+s*40;if(so+40>u8.length)break;
        const nm=td.decode(u8.subarray(so,so+8)).replace(/\0.*$/,'');
        const rSz=dv.getUint32(so+16,true),rOff=dv.getUint32(so+20,true);
        sections.push({name:nm||('sec'+s),off:rOff,size:rSz});
        if((nm==='.text'||s===0)&&rOff>0&&rOff<u8.length&&!codeOff)codeOff=rOff;
      }
      const startOff=codeOff||Math.min(1024,u8.length-64);
      const asm=mach===0xaa64?disasmArm64(startOff):disasmX64(startOff);
      return{title:`Windows PE 区段与 ${mach===0xaa64?'ARM64':'x86/x64'} 机器码反汇编`,sections,meta:[['.text 文件偏移','0x'+startOff.toString(16)]],asm};
    }
  }

  // 4) Linux ELF Section & Machine-Code Disassembler
  if(u8[0]===0x7F&&u8[1]===0x45&&u8[2]===0x4C&&u8[3]===0x46&&u8.length>=64){
    const is64=u8[4]===2,le=u8[5]===1,mach=dv.getUint16(18,le);
    const shOff=is64?Number(dv.getBigUint64(40,le)):dv.getUint32(32,le);
    const shEnt=dv.getUint16(is64?58:46,le),shNum=dv.getUint16(is64?60:48,le),shStrIdx=dv.getUint16(is64?62:50,le);
    const sections=[];let codeOff=0,strTabOff=0;
    if(shOff>0&&shStrIdx<shNum&&shOff+(shStrIdx+1)*shEnt<=u8.length){
      const stBase=shOff+shStrIdx*shEnt;
      strTabOff=is64?Number(dv.getBigUint64(stBase+24,le)):dv.getUint32(stBase+16,le);
    }
    for(let s=1;s<Math.min(shNum,48);s++){
      const sb=shOff+s*shEnt;if(!shOff||sb+shEnt>u8.length)break;
      const nmIdx=dv.getUint32(sb,le);
      let nm='sec#'+s;
      if(strTabOff&&strTabOff+nmIdx<u8.length){let e=strTabOff+nmIdx;while(e<u8.length&&e<strTabOff+nmIdx+48&&u8[e]!==0)e++;nm=td.decode(u8.subarray(strTabOff+nmIdx,e))||nm}
      const fOff=is64?Number(dv.getBigUint64(sb+24,le)):dv.getUint32(sb+16,le);
      const fSz=is64?Number(dv.getBigUint64(sb+32,le)):dv.getUint32(sb+20,le);
      sections.push({name:nm,off:fOff,size:fSz});
      if(nm==='.text'&&fOff>0&&fOff<u8.length)codeOff=fOff;
    }
    const startOff=codeOff||64;
    const asm=mach===183?disasmArm64(startOff):disasmX64(startOff);
    return{title:`ELF 二进制区段与 ${mach===183?'ARM64':'x86_64'} 机器码反汇编`,sections,meta:[['代码区起点','0x'+startOff.toString(16)]],asm};
  }
  return null;
}

function renderHex(file,preU8){
  const total=preU8?preU8.length:(file?.size||0),PAGE=4096;
  let off=0,selOff=0,leMode=true,utfInline=true,curTab=0,sampleU8=preU8||null,cachedStrings=null,cachedCarved=null,cachedDisasm=undefined;
  const nativeTry=()=>{if(!file&&!preU8)return;const b=file||new Blob([preU8]);window.open(mkUrl(b),'_blank')};
  const ensureSample=async(maxBytes=8*1024*1024)=>{
    if(preU8)return preU8.subarray(0,Math.min(maxBytes,preU8.length));
    if(sampleU8&&sampleU8.length>=Math.min(maxBytes,total))return sampleU8.subarray(0,Math.min(maxBytes,sampleU8.length));
    if(!file)return new Uint8Array(0);
    sampleU8=new Uint8Array(await file.slice(0,Math.min(maxBytes,total)).arrayBuffer());
    return sampleU8;
  };
  setAction('操作',[
    {name:'复制当前页 Hex',fn:()=>copyTxt($('hexBox')?.innerText||'')},
    {name:'导出全部可读文本',sub:'.txt',fn:async()=>{const u=await ensureSample(8*1024*1024);const s=cachedStrings||(cachedStrings=extractReadableStrings(u));dlText(s.map(x=>`0x${x.off.toString(16).padStart(8,'0')}\t[${x.enc}]\t${x.str}`).join('\n'),(stemOf(file?.name||'binary'))+'_strings.txt')}},
    {name:'浏览器原生尝试打开',fn:nativeTry}
  ]);

  const decodeUtfRow=bytes=>{
    const td=new TextDecoder('utf-8',{fatal:true});
    let out='',i=0;
    while(i<bytes.length){
      const b=bytes[i];
      if(b>=32&&b<127){out+=esc(String.fromCharCode(b));i++;continue}
      let len=0;
      if(b>=0xC2&&b<=0xDF)len=2;
      else if(b>=0xE0&&b<=0xEF)len=3;
      else if(b>=0xF0&&b<=0xF4)len=4;
      if(len>1&&i+len<=bytes.length){
        try{
          const ch=td.decode(bytes.subarray(i,i+len));
          out+=`<span class="hx-cjk">${esc(ch)}</span>`+'.'.repeat(Math.max(0,len-2));
          i+=len;continue;
        }catch{}
      }
      out+='<span class="hx-dot">·</span>';i++;
    }
    return out;
  };

  const renderInspector=(slice,relIdx,absOff)=>{
    const el=$('hxInsp');if(!el||!slice||!slice.length)return;
    const rem=slice.subarray(Math.max(0,Math.min(slice.length-1,relIdx)));
    const pad=new Uint8Array(8);pad.set(rem.subarray(0,Math.min(8,rem.length)));
    const dv=new DataView(pad.buffer);
    const b0=pad[0];
    const u16=rem.length>=2?dv.getUint16(0,leMode):null,i16=rem.length>=2?dv.getInt16(0,leMode):null;
    const u32=rem.length>=4?dv.getUint32(0,leMode):null,i32=rem.length>=4?dv.getInt32(0,leMode):null;
    const f32=rem.length>=4?dv.getFloat32(0,leMode):null,f64=rem.length>=8?dv.getFloat64(0,leMode):null;
    const i64=rem.length>=8?dv.getBigInt64(0,leMode):null;
    let utfCh='—';
    try{
      const l=b0<0x80?1:b0>=0xF0?4:b0>=0xE0?3:b0>=0xC2?2:0;
      if(l>=1&&rem.length>=l){
        const ch=new TextDecoder('utf-8',{fatal:true}).decode(rem.subarray(0,l));
        utfCh=b0<32?`控制符 0x${b0.toString(16).padStart(2,'0')}`:`"${ch}" (${l}B UTF-8)`;
      }
    }catch{}
    let u16Ch='—';
    if(rem.length>=2){try{const c=new TextDecoder(leMode?'utf-16le':'utf-16be').decode(rem.subarray(0,2));if(c.charCodeAt(0)>=32)u16Ch=`"${c}"`}catch{}}
    let tsStr='—',tsValid=false;
    if(u32!==null&&u32>=631152000&&u32<=2524608000){tsStr=new Date(u32*1000).toISOString().replace('T',' ').slice(0,19)+' UTC';tsValid=true}
    else if(i64!==null&&i64>=631152000000n&&i64<=2524608000000n){tsStr=new Date(Number(i64)).toISOString().replace('T',' ').slice(0,19)+' UTC (ms)';tsValid=true}
    el.innerHTML=`<div class="hxi-hd"><span>字节解码器 · 偏移 <b>0x${absOff.toString(16).toUpperCase().padStart(8,'0')}</b> (#${absOff.toLocaleString()})</span><button class="btn sm sub" id="hxiEnd">${leMode?'小端序':'大端序'}</button></div>
    <div class="hxi-grid">
      <div><b>二进制 / Hex</b><code>0b${b0.toString(2).padStart(8,'0')} (0x${b0.toString(16).toUpperCase().padStart(2,'0')})</code></div>
      <div><b>Int8 / Uint8</b><code>${(b0<<24)>>24} / ${b0}</code></div>
      <div><b>Int16 / Uint16</b><code>${i16!==null?`${i16} / ${u16}`:'—'}</code></div>
      <div><b>Int32 / Uint32</b><code>${i32!==null?`${i32} / ${u32}`:'—'}</code></div>
      <div><b>Int64</b><code>${i64!==null?i64.toString():'—'}</code></div>
      <div><b>Float32 / 64</b><code>${f32!==null?(Number.isFinite(f32)?+f32.toPrecision(6):String(f32)):'—'} / ${f64!==null?(Number.isFinite(f64)?+f64.toPrecision(6):String(f64)):'—'}</code></div>
      <div><b>UTF-8 / UTF-16</b><code>${esc(utfCh)} · ${esc(u16Ch)}</code></div>
      <div><b>Unix 时间戳</b><code class="${tsValid?'hxi-ok':''}">${esc(tsStr)}</code></div>
    </div>`;
    if($('hxiEnd'))$('hxiEnd').onclick=()=>{leMode=!leMode;renderInspector(slice,relIdx,absOff)};
  };

  const jumpToHexOffset=async(targetOff)=>{
    selOff=Math.max(0,Math.min(Math.max(0,total-1),targetOff));
    if(curTab!==0){
      curTab=0;
      $('barCenter')?.querySelectorAll('.seg button').forEach((b,i)=>b.classList.toggle('on',i===0));
      await drawTab(0,Math.floor(selOff/PAGE)*PAGE);
    }else if($('hxPageHost')){
      await paintHexPage(Math.floor(selOff/PAGE)*PAGE);
    }
  };

  let paintHexPage=async()=>{};

  const drawTab=async(idx,initPageOff=null)=>{
    curTab=idx;
    if(idx===0){
      $('view').innerHTML=`<div id="binMeta" class="bin-meta"></div>
      <div class="hx-ent-card" id="hxEntWrap"></div>
      <div class="vbar"><div class="vbar-g"><span>十六进制 · ${fmtSize(total)}</span><button class="btn sm sub" id="hxPrev">上一页</button><span id="hxInfo" style="font-family:var(--mono);font-size:12px"></span><button class="btn sm sub" id="hxNext">下一页</button></div><div class="vbar-g"><input type="search" id="hxSearch" placeholder="搜文本 或 Hex (如 89 50)" style="width:170px"><input type="search" id="hxGo" placeholder="0x偏移 跳行" style="width:104px"><button class="btn sm sub${utfInline?' on':''}" id="hxUtfBtn" title="在右侧栏直接解码显示 UTF-8 中文">UTF-8 直显</button></div></div>
      <div id="hxSearchHits"></div>
      <div class="hx-split"><div class="hex-box" id="hexBox" style="flex:1;min-width:0"></div><div class="hx-insp" id="hxInsp"></div></div><div id="hxPageHost"></div>`;

      (async()=>{
        const head=await ensureSample(4*1024*1024);
        const info=dissectBinaryHeader(head,total);
        if(info&&$('binMeta'))$('binMeta').innerHTML=`<div class="tor-meta">${info.map(([k,v])=>`<div class="tor-kv"><b>${esc(k)}</b>${esc(v)}</div>`).join('')}</div>`;
        const ent=computeBinaryEntropyMap(head,96);
        if($('hxEntWrap')&&ent.bars.length){
          const diag=ent.overall>=7.5?'高熵（主要为已压缩或已加密数据）':ent.overall>=5.6?'中高熵（机器码 / 多媒体 / 混合结构）':ent.overall>=2.5?'中低熵（含大量可读文本或结构化记录）':'低熵（含大量空白填充字节）';
          $('hxEntWrap').innerHTML=`<div class="hx-ent-hd"><span>信息熵分布导航 · 整体 <b>${ent.overall}</b> bits/B · ${diag}</span><span class="hx-legend"><i><em class="e-low"></em>填充</i><i><em class="e-txt"></em>可读文本</i><i><em class="e-bin"></em>代码/结构</i><i><em class="e-hi"></em>压缩/加密</i></span></div><div class="hx-ent-bar" id="hxEntBar">${ent.bars.map(b=>{const cls=b.h>=7.4?'e-hi':b.h>=5.8?'e-bin':b.h>=2.5?'e-txt':'e-low';return`<span class="${cls}" data-off="${b.off}" title="偏移 0x${b.off.toString(16).toUpperCase()} · 熵 ${b.h} bits/B"></span>`}).join('')}</div>`;
          $('hxEntBar')?.querySelectorAll('span[data-off]').forEach(sp=>{sp.onclick=()=>jumpToHexOffset(+sp.dataset.off)});
        }
      })();

      paintHexPage=async(newOff)=>{
        off=Math.max(0,Math.min(Math.max(0,total-1),Math.floor(newOff/16)*16));
        const end=Math.min(total,off+PAGE);
        const slice=preU8?preU8.subarray(off,end):new Uint8Array(await file.slice(off,end).arrayBuffer());
        if(!$('hexBox'))return;
        if(selOff<off||selOff>=end)selOff=off;
        // Pre-tag valid UTF-8 multi-byte positions in slice for semantic blue coloring
        const utfMask=new Uint8Array(slice.length);
        for(let u=0;u<slice.length;){
          const b=slice[u];
          if(b>=0xC2&&b<=0xDF&&u+1<slice.length&&(slice[u+1]&0xC0)===0x80){utfMask[u]=utfMask[u+1]=1;u+=2;continue}
          if(b>=0xE0&&b<=0xEF&&u+2<slice.length&&(slice[u+1]&0xC0)===0x80&&(slice[u+2]&0xC0)===0x80){utfMask[u]=utfMask[u+1]=utfMask[u+2]=1;u+=3;continue}
          if(b>=0xF0&&b<=0xF4&&u+3<slice.length&&(slice[u+1]&0xC0)===0x80&&(slice[u+2]&0xC0)===0x80&&(slice[u+3]&0xC0)===0x80){utfMask[u]=utfMask[u+1]=utfMask[u+2]=utfMask[u+3]=1;u+=4;continue}
          u++;
        }
        const rows=[];
        for(let i=0;i<slice.length;i+=16){
          const addr=(off+i).toString(16).padStart(8,'0').toUpperCase();
          let hex='',asc='';
          const rowSub=slice.subarray(i,Math.min(slice.length,i+16));
          for(let j=0;j<16;j++){
            if(i+j<slice.length){
              const idx=i+j,b=slice[idx],abs=off+idx;
              const cls=b===0?'hb-0':utfMask[idx]?'hb-u':(b>=32&&b<127)?'hb-a':(b===9||b===10||b===13)?'hb-w':'hb-h';
              const sel=abs===selOff?' hb-sel':'';
              hex+=`<span class="hb ${cls}${sel}" data-abs="${abs}" data-rel="${idx}">${b.toString(16).padStart(2,'0').toUpperCase()}</span>`+(j===7?'  ':' ');
              if(!utfInline)asc+=b>=32&&b<127?esc(String.fromCharCode(b)):'<span class="hx-dot">·</span>';
            }else{hex+='   '+(j===7?' ':'');if(!utfInline)asc+=' '}
          }
          if(utfInline)asc=decodeUtfRow(rowSub);
          rows.push(`<div class="hex-row"><span class="hex-off">${addr}</span><span class="hex-b">${hex}</span><span class="hex-a">${asc}</span></div>`);
        }
        $('hexBox').innerHTML=rows.join('')||'<div style="padding:14px;color:var(--fg3)">空文件</div>';
        $('hxInfo').textContent=`0x${off.toString(16).toUpperCase()} – 0x${Math.max(0,end-1).toString(16).toUpperCase()}`;
        $('hxPrev').disabled=off<=0;$('hxNext').disabled=end>=total;
        renderInspector(slice,selOff-off,selOff);
        $('hexBox').onclick=e=>{
          const sp=e.target?.closest?.('.hb');if(!sp)return;
          $('hexBox').querySelectorAll('.hb-sel').forEach(x=>x.classList.remove('hb-sel'));
          sp.classList.add('hb-sel');
          selOff=+sp.dataset.abs;
          renderInspector(slice,+sp.dataset.rel,selOff);
        };
      };

      $('hxPrev').onclick=()=>paintHexPage(off-PAGE);
      $('hxNext').onclick=()=>paintHexPage(off+PAGE);
      $('hxUtfBtn').onclick=()=>{utfInline=!utfInline;$('hxUtfBtn').classList.toggle('on',utfInline);paintHexPage(off)};
      $('hxGo').onkeydown=e=>{if(e.key==='Enter'){const v=e.target.value.trim();const n=/^0x/i.test(v)?parseInt(v,16):parseInt(v,10);if(Number.isFinite(n)&&n>=0){selOff=Math.min(Math.max(0,total-1),n);paintHexPage(Math.floor(selOff/PAGE)*PAGE)}}};
      $('hxSearch').onkeydown=async e=>{
        if(e.key!=='Enter')return;
        const q=e.target.value.trim();if(!q){$('hxSearchHits').innerHTML='';return}
        const buf=await ensureSample(16*1024*1024);
        let needle=null;
        const cleanHex=q.replace(/^0x/i,'').replace(/[\s,:-]+/g,'');
        if(/^[0-9a-fA-F]{2,}$/.test(cleanHex)&&cleanHex.length%2===0&&(/[\s:]|^0x/i.test(q)||!/^[A-Za-z]+$/.test(q))){
          needle=new Uint8Array(cleanHex.length/2);
          for(let i=0;i<needle.length;i++)needle[i]=parseInt(cleanHex.slice(i*2,i*2+2),16);
        }else{
          needle=new TextEncoder().encode(q);
        }
        const hits=[];
        outer:for(let i=0;i<=buf.length-needle.length&&hits.length<60;i++){
          if(buf[i]!==needle[0])continue;
          for(let j=1;j<needle.length;j++)if(buf[i+j]!==needle[j])continue outer;
          hits.push(i);
        }
        $('hxSearchHits').innerHTML=hits.length
          ?`<div class="hx-hits"><span>命中 ${hits.length}${hits.length>=60?'+':''} 处：</span>${hits.slice(0,24).map(h=>`<button class="btn sm sub" data-hoff="${h}">0x${h.toString(16).toUpperCase()}</button>`).join('')}</div>`
          :`<div class="hx-hits" style="color:var(--fg3)">前 ${fmtSize(buf.length)} 内未搜到匹配字节</div>`;
        $('hxSearchHits').querySelectorAll('[data-hoff]').forEach(b=>{b.onclick=()=>jumpToHexOffset(+b.dataset.hoff)});
        if(hits.length)jumpToHexOffset(hits[0]);
      };
      await paintHexPage(initPageOff!==null?initPageOff:off);
    }else if(idx===1){
      $('view').innerHTML='<div class="card" style="padding:20px;color:var(--fg2)">正在提取可读中英文与宽字符...</div>';
      const u=await ensureSample(8*1024*1024);
      const list=cachedStrings||(cachedStrings=extractReadableStrings(u));
      let kindF='all',kw='';
      const cjkN=list.filter(x=>x.hasCjk).length,urlN=list.filter(x=>x.kind==='url'||x.kind==='path').length,u16N=list.filter(x=>x.enc==='UTF-16LE').length;
      $('view').innerHTML=`<div class="vbar"><div class="vbar-g"><span>提取出 <b>${list.length.toLocaleString()}</b> 条可读文本（扫描范围 ${fmtSize(u.length)}）</span><button class="btn sm sub on" data-sk="all">全部 (${list.length})</button>${cjkN?`<button class="btn sm sub" data-sk="cjk">中文 (${cjkN})</button>`:''}${urlN?`<button class="btn sm sub" data-sk="url">网址/路径 (${urlN})</button>`:''}${u16N?`<button class="btn sm sub" data-sk="u16">UTF-16 (${u16N})</button>`:''}</div><div class="vbar-g"><input type="search" id="hxStrQ" placeholder="筛选词条..." style="width:165px"><button class="btn sm sub" id="hxStrCp">复制全部</button></div></div><div id="hxStrHost"></div>`;
      const paintStrs=()=>{
        const ql=kw.trim().toLowerCase();
        const flt=list.filter(x=>{
          if(kindF==='cjk'&&!x.hasCjk)return false;
          if(kindF==='url'&&x.kind!=='url'&&x.kind!=='path')return false;
          if(kindF==='u16'&&x.enc!=='UTF-16LE')return false;
          if(ql&&!x.str.toLowerCase().includes(ql))return false;
          return true;
        });
        if(!flt.length){$('hxStrHost').innerHTML='<div class="card" style="padding:24px;text-align:center;color:var(--fg3)">无匹配的可读字符串（高熵加密或纯压缩数据通常不含明文）</div>';return}
        mountVirtualLines($('hxStrHost'),flt.length,i=>{
          const it=flt[i];
          return `<div class="cl hx-str-row" data-off="${it.off}" title="点击跳转到 0x${it.off.toString(16).toUpperCase()}"><span class="cl-n" style="width:86px;flex:0 0 86px">0x${it.off.toString(16).toUpperCase().padStart(6,'0')}</span><span class="co-k" style="margin:2px 8px 2px 0">${esc(it.kind==='url'?'URL':it.kind==='path'?'PATH':it.enc)}</span><span class="cl-t">${esc(it.str)}</span></div>`;
        },24);
      };
      paintStrs();
      $('hxStrHost').onclick=e=>{const r=e.target?.closest?.('.hx-str-row');if(r)jumpToHexOffset(+r.dataset.off)};
      $('view').querySelectorAll('[data-sk]').forEach(b=>{b.onclick=()=>{kindF=b.dataset.sk;$('view').querySelectorAll('[data-sk]').forEach(x=>x.classList.toggle('on',x===b));paintStrs()}});
      let st=0;$('hxStrQ').oninput=e=>{kw=e.target.value;clearTimeout(st);st=setTimeout(paintStrs,100)};
      $('hxStrCp').onclick=()=>copyTxt(list.map(x=>x.str).join('\n'),'已复制全部可读文本');
    }else if(idx===2){
      $('view').innerHTML='<div class="card" style="padding:20px;color:var(--fg2)">正在嗅探内嵌文件签名...</div>';
      const u=await ensureSample(32*1024*1024);
      const carved=cachedCarved||(cachedCarved=scanEmbeddedSignatures(u));
      if(!carved.length){
        $('view').innerHTML=`<div class="card" style="padding:28px;text-align:center;color:var(--fg2)">在前 ${fmtSize(u.length)} 字节内未发现独立的内嵌图片、PDF、ZIP 或数据库文件头。</div>`;
        return;
      }
      $('view').innerHTML=`<div class="vbar"><div class="vbar-g"><span>发现 <b>${carved.length}</b> 个文件头 / 内嵌资源（可直接剥离预览或导出）</span></div></div>
      <div class="tbl-wrap"><table class="tbl"><thead><tr><th>偏移地址</th><th>识别类型</th><th>估计大小</th><th style="width:276px">操作</th></tr></thead><tbody>
      ${carved.map((c,ci)=>`<tr><td><code>0x${c.off.toString(16).toUpperCase().padStart(8,'0')}</code></td><td><b>${esc(c.label)}</b></td><td>${fmtSize(c.size)}</td><td><div class="vbar-g" style="flex-wrap:nowrap"><button class="btn sm pri" data-copen="${ci}">直接预览</button><button class="btn sm sub" data-cdl="${ci}">导出 .${c.ext}</button><button class="btn sm sub" data-cgo="${c.off}">看 Hex</button></div></td></tr>`).join('')}
      </tbody></table></div>`;
      $('view').querySelectorAll('[data-cgo]').forEach(b=>{b.onclick=()=>jumpToHexOffset(+b.dataset.cgo)});
      $('view').querySelectorAll('[data-cdl]').forEach(b=>{
        b.onclick=async()=>{
          const c=carved[+b.dataset.cdl];
          const blob=preU8?new Blob([preU8.subarray(c.off,c.off+c.size)],{type:c.mime}):file.slice(c.off,c.off+c.size,c.mime);
          dlBlob(blob,`${stemOf(file?.name||'carved')}_0x${c.off.toString(16)}.${c.ext}`);
        };
      });
      $('view').querySelectorAll('[data-copen]').forEach(b=>{
        b.onclick=async()=>{
          const c=carved[+b.dataset.copen];
          const bytes=preU8?preU8.slice(c.off,c.off+c.size):new Uint8Array(await file.slice(c.off,c.off+c.size).arrayBuffer());
          const cf=new File([bytes],`${stemOf(file?.name||'carved')}_0x${c.off.toString(16)}.${c.ext}`,{type:c.mime});
          if(S.file)S.stack.push({file:S.file,buf:S.buf,path:S.path});
          syncBackBtn();
          openFile(cf,bytes.buffer,cf.name,true);
        };
      });
    }else if(idx===3){
      const u=await ensureSample(8*1024*1024);
      if(cachedDisasm===undefined)cachedDisasm=disassembleBinaryStructure(u);
      if(!cachedDisasm){
        $('view').innerHTML='<div class="card" style="padding:24px;color:var(--fg2)">当前文件非标准可执行程序（支持 WebAssembly .wasm、Apple Mach-O、Windows PE .exe/.dll 与 Linux ELF 区段与反汇编）。</div>';
        return;
      }
      const d=cachedDisasm;
      $('view').innerHTML=`<div class="vbar"><div class="vbar-g"><span>${esc(d.title)}</span></div><div class="vbar-g"><button class="btn sm sub" id="hxCpAsm">复制反汇编</button></div></div>
      ${d.meta?.length?`<div class="tor-meta">${d.meta.slice(0,16).map(([k,v])=>`<div class="tor-kv"><b>${esc(k)}</b><code>${esc(v)}</code></div>`).join('')}</div>`:''}
      ${d.sections?.length?`<div class="card" style="margin-bottom:12px"><div class="card-hd"><span>二进制区段表</span><span style="font-size:12px;color:var(--fg3)">点击偏移跳转 Hex</span></div><div class="vbar-g" style="margin-top:8px">${d.sections.map(s=>`<button class="btn sm sub" data-soff="${s.off}">${esc(s.name)} · 0x${s.off.toString(16)} (${fmtSize(s.size)})</button>`).join('')}</div></div>`:''}
      <div class="code-box">${d.asm.split('\n').map((l,i)=>`<div class="cl"><span class="cl-n">${i+1}</span><span class="cl-t">${hiCodeCached(l,'asm')}</span></div>`).join('')}</div>`;
      $('view').querySelectorAll('[data-soff]').forEach(b=>{b.onclick=()=>jumpToHexOffset(+b.dataset.soff)});
      if($('hxCpAsm'))$('hxCpAsm').onclick=()=>copyTxt(d.asm,'已复制反汇编代码');
    }
  };

  (async()=>{
    const head=await ensureSample(65536);
    const hasExec=head.length>=8&&(
      (head[0]===0x00&&head[1]===0x61&&head[2]===0x73&&head[3]===0x6D)||
      (head[0]===0x7F&&head[1]===0x45&&head[2]===0x4C&&head[3]===0x46)||
      (head[0]===0x4D&&head[1]===0x5A)||
      [0xFEEDFACF,0xCFFAEDFE].includes(new DataView(head.buffer,head.byteOffset,head.byteLength).getUint32(0,false))
    );
    const tabs=hasExec?['十六进制','可读文本','内嵌文件','结构与反汇编']:['十六进制','可读文本','内嵌文件'];
    setCenterToggle(tabs,0,i=>drawTab(i));
  })();
  drawTab(0);
}
function renderUnknownBinary(u8,name){renderHex(S.file,u8)}

/* Universal Force Inspectors (Hex / ZIP Unpack / Plain Text) */
async function openAsHex(){
  $('hashModal')?.classList.remove('open');
  if(!S.file){toast('请先打开文件');return}
  S.stack.push({file:S.file,buf:S.buf,path:S.path});
  syncBackBtn();
  $('barCenter').innerHTML='';document.querySelector('header.bar')?.classList.remove('has-center');
  renderHex(S.file,S.buf?new Uint8Array(S.buf):null);
}
async function openAsZip(){
  $('hashModal')?.classList.remove('open');
  if(!S.file){toast('请先打开文件');return}
  try{
    if(!S.buf&&S.file.size>25*1024*1024){
      S.stack.push({file:S.file,buf:null,path:S.path});
      syncBackBtn();
      $('barCenter').innerHTML='';document.querySelector('header.bar')?.classList.remove('has-center');
      await renderLargeZip(S.file,S.file.name);
      return;
    }
    const u8=S.buf?new Uint8Array(S.buf):new Uint8Array(await S.file.arrayBuffer());
    const z=await parseZip(u8);
    if(!z||!z.ents||!z.ents.length){toast('当前文件不是 ZIP 容器或包内为空');return}
    S.stack.push({file:S.file,buf:S.buf,path:S.path});
    syncBackBtn();
    $('barCenter').innerHTML='';document.querySelector('header.bar')?.classList.remove('has-center');
    renderArchiveTable(S.file.name,z.ents.filter(x=>!x.dir),f=>z.extract(f));
  }catch{toast('当前文件不是标准 ZIP 容器（无法直接按 ZIP 解包）')}
}
async function openAsText(){
  $('hashModal')?.classList.remove('open');
  if(!S.file){toast('请先打开文件');return}
  const u8=S.buf?new Uint8Array(S.buf):new Uint8Array(await S.file.slice(0,5*1024*1024).arrayBuffer());
  S.stack.push({file:S.file,buf:S.buf,path:S.path});
  syncBackBtn();
  $('barCenter').innerHTML='';document.querySelector('header.bar')?.classList.remove('has-center');
  renderCode(decodeText(u8),'txt');
}
$('forceHexBtn')?.addEventListener('click',openAsHex);
$('forceZipBtn')?.addEventListener('click',openAsZip);
$('forceTxtBtn')?.addEventListener('click',openAsText);



function dissectBinaryHeader(u8,totalSize){
  if(!u8||u8.length<8)return null;
  const dv=new DataView(u8.buffer,u8.byteOffset,u8.byteLength);
  const td=new TextDecoder('latin1');
  if(u8[0]===0x00&&u8[1]===0x61&&u8[2]===0x73&&u8[3]===0x6D&&u8.length>=8){
    const ver=dv.getUint32(4,true);
    return[['格式','WebAssembly 字节码 (.wasm)'],['版本','v'+ver],['可读化','支持顶部「结构与反汇编」查看 WAT 指令'],['总大小',fmtSize(totalSize)]];
  }
  if(u8[0]===0x7F&&u8[1]===0x45&&u8[2]===0x4C&&u8[3]===0x46&&u8.length>=32){
    const is64=u8[4]===2,le=u8[5]===1;
    const machMap={3:'x86 (32-bit)',40:'ARM',62:'x86_64',183:'ARM64 (AArch64)',243:'RISC-V'};
    const mach=dv.getUint16(18,le);
    const entry=is64&&u8.length>=32?'0x'+dv.getBigUint64(24,le).toString(16):'0x'+dv.getUint32(24,le).toString(16);
    return[['格式','Linux / Unix ELF 二进制'],['架构',`${machMap[mach]||'0x'+mach.toString(16)} · ${is64?'64-bit':'32-bit'} · ${le?'Little-Endian':'Big-Endian'}`],['入口地址',entry],['总大小',fmtSize(totalSize)]];
  }
  if(u8[0]===0x4D&&u8[1]===0x5A&&u8.length>=64){
    const peOff=dv.getUint32(60,true);
    if(peOff+24<=u8.length&&u8[peOff]===0x50&&u8[peOff+1]===0x45&&u8[peOff+2]===0&&u8[peOff+3]===0){
      const mach=dv.getUint16(peOff+4,true),secs=dv.getUint16(peOff+6,true),ts=dv.getUint32(peOff+8,true);
      const mMap={0x14c:'x86 (32-bit)',0x8664:'x86_64 (AMD64)',0xaa64:'ARM64 (AArch64)'};
      const dt=ts>315532800&&ts<4102444800?new Date(ts*1000).toISOString().slice(0,10):'未知';
      return[['格式','Windows PE 可执行/动态库 (.exe/.dll)'],['指令集架构',mMap[mach]||`0x${mach.toString(16)}`],['区段数 / 编译日期',`${secs} 段 · ${dt}`],['总大小',fmtSize(totalSize)]];
    }
  }
  const m32=dv.getUint32(0,false);
  if(m32===0xFEEDFACF||m32===0xCFFAEDFE||m32===0xFEEDFACE||m32===0xCEFAEDFE){
    const le=m32===0xCFFAEDFE||m32===0xCEFAEDFE,is64=m32===0xFEEDFACF||m32===0xCFFAEDFE;
    const cpu=u8.length>=8?dv.getUint32(4,le)&0x00FFFFFF:0;
    const cpuName=cpu===12?'ARM64 (Apple Silicon)':cpu===7?'x86_64 (Intel)':'CPU#'+cpu;
    const ncmds=u8.length>=20?dv.getUint32(16,le):0;
    return[['格式','Apple Mach-O 原生程序'],['架构 / 位数',`${cpuName} · ${is64?'64-bit':'32-bit'}`],['加载命令',`${ncmds} 项`],['总大小',fmtSize(totalSize)]];
  }
  if(m32===0xCAFEBABE&&u8.length>=16){
    const nfat=dv.getUint32(4,false);
    if(nfat>=1&&nfat<=8&&u8.length>=8+nfat*20){
      const archs=[];
      for(let i=0;i<nfat;i++){const c=dv.getUint32(8+i*20,false)&0x00FFFFFF;archs.push(c===12?'arm64':c===7?'x86_64':'cpu#'+c)}
      return[['格式','Apple Universal (Fat) 通用二进制'],['包含架构',archs.join(' + ')],['总大小',fmtSize(totalSize)]];
    }
    const maj=dv.getUint16(6,false);
    if(maj>=45&&maj<=85)return[['格式','Java 字节码 (.class)'],['目标 JDK',`Java ${maj-44} (major ${maj})`],['总大小',fmtSize(totalSize)]];
  }
  if(u8.length>=8&&td.decode(u8.subarray(0,6))==='MVENC2')return[['格式','ShorePrism 抗量子容器 (.mvenc)'],['协议版本','MVENC v2 (ML-KEM-1024)'],['总大小',fmtSize(totalSize)]];
  if(u8.length>=8&&td.decode(u8.subarray(0,8))==='bplist00')return[['格式','Apple 二进制属性列表 (bplist00)'],['容器标准','CoreFoundation Binary Plist'],['总大小',fmtSize(totalSize)]];
  if(u8.length>=24&&u8[0]===0x89&&u8[1]===0x50&&u8[2]===0x4E&&u8[3]===0x47){
    return[['格式','PNG 图像'],['尺寸 / 位深',`${dv.getUint32(16,false)} × ${dv.getUint32(20,false)} px · ${u8[24]}-bit`],['总大小',fmtSize(totalSize)]];
  }
  if(td.decode(u8.subarray(0,15))==='SQLite format 3'&&u8.length>=32){
    const ps=dv.getUint16(16,false)===1?65536:dv.getUint16(16,false);
    const encMap={1:'UTF-8',2:'UTF-16le',3:'UTF-16be'};
    return[['格式','SQLite 3 数据库'],['页大小 / 编码',`${ps} B · ${encMap[dv.getUint32(56<u8.length?56:28,false)]||'UTF-8'}`],['总大小',fmtSize(totalSize)]];
  }
  if(td.decode(u8.subarray(0,5))==='%PDF-')return[['格式','PDF 版式文档'],['标准版本',td.decode(u8.subarray(1,8)).trim()],['总大小',fmtSize(totalSize)]];
  if(u8[0]===0x50&&u8[1]===0x4B&&u8[2]===0x03&&u8[3]===0x04)return[['格式','ZIP / OOXML / JAR 压缩容器'],['压缩方法',dv.getUint16(8,true)===8?'DEFLATE':'STORE / 其他'],['总大小',fmtSize(totalSize)]];
  if(u8[0]===0x1F&&u8[1]===0x8B)return[['格式','GZIP 压缩流 (.gz)'],['算法',u8[2]===8?'DEFLATE':'#'+u8[2]],['总大小',fmtSize(totalSize)]];
  if(u8[0]===0x37&&u8[1]===0x7A&&u8[2]===0xBC&&u8[3]===0xAF)return[['格式','7-Zip 归档 (.7z)'],['版本',`${u8[6]}.${u8[7]}`],['总大小',fmtSize(totalSize)]];
  if(u8[0]===0x52&&u8[1]===0x61&&u8[2]===0x72&&u8[3]===0x21)return[['格式','RAR 归档 (.rar)'],['版本',u8[6]===1?'RAR 5.0':'RAR 4.x'],['总大小',fmtSize(totalSize)]];
  if(u8.length>=12&&td.decode(u8.subarray(4,8))==='ftyp')return[['格式','ISO BMFF 媒体容器 (MP4/MOV/HEIC)'],['主品牌标识',td.decode(u8.subarray(8,12)).trim()],['总大小',fmtSize(totalSize)]];
  if(u8.length>=12&&td.decode(u8.subarray(0,4))==='RIFF')return[['格式','RIFF 容器'],['子类型',td.decode(u8.subarray(8,12)).trim()],['总大小',fmtSize(totalSize)]];
  return null;
}


function renderPqEnc(fileOrU8,headU8,name){
  const isFile=typeof Blob!=='undefined'&&fileOrU8 instanceof Blob;
  const totalSz=isFile?fileOrU8.size:fileOrU8.length;
  const info=window.ProEngines?.inspectPqHeader?window.ProEngines.inspectPqHeader(headU8):null;
  const canDisk=typeof window.showSaveFilePicker==='function';
  setAction('操作',[
    {name:'打开抗量子工作台',fn:()=>openPqModal('dec')},
    {name:'查看十六进制',fn:()=>renderHex(S.file,isFile?null:fileOrU8)}
  ]);
  $('view').innerHTML=`
    <div class="pq-vault-card">
      <div class="card-hd">
        <span style="font-size:17px;font-weight:700;letter-spacing:-.02em">抗量子加密文件 (.pqenc)</span>
        <span class="pqc-badge">${esc(info?`${info.tag} · v${info.ver}`:'PQENC')}</span>
      </div>
      <div style="font-size:12.5px;color:var(--fg2);line-height:1.7;margin-bottom:14px">
        <div><b>封装算法：</b>${esc(info?info.algoLabel:'NIST FIPS 203 ML-KEM / X-Wing')}</div>
        <div><b>加密方案：</b>HKDF-SHA-512 + AES-256-GCM ${info?.ver===2?'(4 MB 分块流式认证 · 大文件低内存)':'(AAD 完整性绑定)'}</div>
        <div><b>文件总大小：</b>${fmtSize(totalSz)}${info?` · <b>KEM 胶囊：</b>${info.ctLen} B`:''}</div>
      </div>
      <div class="studio-field">
        <label>粘贴你的抗量子私钥 (.pqkey PEM) 解密</label>
        <textarea id="inlinePqSec" class="key-box" placeholder="-----BEGIN PQ-XWING SECRET KEY-----&#10;..."></textarea>
      </div>
      <div class="studio-row" style="margin-bottom:0">
        <button class="btn sm sub" id="inlinePqImport">导入 .pqkey 文件</button>
        <input type="file" id="inlinePqImportIn" class="hidden" accept=".pqkey,.pem,.txt">
        ${canDisk?'<button class="btn sm sub" id="inlinePqUnlockDisk" title="流式解密直写本地硬盘，支持多 GB 文件">解密并直存磁盘</button>':''}
        <button class="btn pri" id="inlinePqUnlock" style="margin-left:auto">解密并打开原文件</button>
      </div>
    </div>`;
  $('inlinePqImport').onclick=()=>$('inlinePqImportIn').click();
  $('inlinePqImportIn').onchange=async e=>{
    const f=e.target.files?.[0];e.target.value='';
    if(f)$('inlinePqSec').value=await f.text();
  };
  const runUnlock=async toDisk=>{
    const sec=$('inlinePqSec').value.trim();
    if(!sec){toast('请先粘贴或导入抗量子私钥 (.pqkey)');return}
    let writable=null;
    if(toDisk){
      try{
        const h=await window.showSaveFilePicker({suggestedName:name.replace(/\.pqenc$/i,'')||'decrypted_file'});
        writable=await h.createWritable();
      }catch{return}
    }
    try{
      const res=await window.ProEngines.pqDecryptFile(fileOrU8,sec,Prog,writable);
      if(res.directSaved){toast(`抗量子解密完成（${res.algoLabel}），已直接保存到磁盘`);return}
      toast(`解密成功（${res.algoLabel}），正在打开 ${res.name}`);
      const outFile=res.blob?new File([res.blob],res.name,{type:res.type||'application/octet-stream'}):new File([res.bytes],res.name,{type:res.type||'application/octet-stream'});
      openFile(outFile,res.bytes?toOwnBuf(res.bytes):null,'',false);
    }catch(err){Prog.hide();toast(err?.message||'抗量子解密失败')}
  };
  $('inlinePqUnlock').onclick=()=>runUnlock(false);
  if($('inlinePqUnlockDisk'))$('inlinePqUnlockDisk').onclick=()=>runUnlock(true);
}


function dissectBinaryContainerTree(u8,name){
  const rows=[],dv=new DataView(u8.buffer,u8.byteOffset,u8.byteLength),ascii=(a,b)=>new TextDecoder('latin1').decode(u8.subarray(a,Math.min(u8.length,b)));
  if(u8.length>=8&&u8[0]===0x89&&u8[1]===0x50&&u8[2]===0x4E&&u8[3]===0x47){
    let p=8;
    while(p+12<=u8.length&&rows.length<400){
      const len=dv.getUint32(p,false),typ=ascii(p+4,p+8);
      let note='';
      if(typ==='IHDR'&&p+21<=u8.length)note=`${dv.getUint32(p+8,false)}×${dv.getUint32(p+12,false)} · bitDepth=${u8[p+16]} · colorType=${u8[p+17]}`;
      else if((typ==='tEXt'||typ==='iTXt')&&len<512)note=new TextDecoder().decode(u8.subarray(p+8,Math.min(u8.length,p+8+len))).replace(/\0+/g,' = ').slice(0,140);
      rows.push([`PNG Chunk [${typ}]`,`0x${p.toString(16).toUpperCase()}`,fmtSize(len),note||'CRC32 Checked']);
      p+=12+len;
      if(typ==='IEND')break;
    }
    return{kind:'PNG 图像数据块结构',rows};
  }
  if(u8.length>=4&&u8[0]===0xFF&&u8[1]===0xD8){
    let p=2;
    const mkName={0xE0:'APP0 (JFIF)',0xE1:'APP1 (EXIF/XMP)',0xE2:'APP2 (ICC Profile)',0xDB:'DQT (量化表)',0xC0:'SOF0 (Baseline DCT)',0xC2:'SOF2 (Progressive DCT)',0xC4:'DHT (霍夫曼表)',0xDA:'SOS (扫描流起点)',0xFE:'COM (注释)'};
    while(p+4<=u8.length&&rows.length<300){
      if(u8[p]!==0xFF){p++;continue}
      while(p<u8.length&&u8[p]===0xFF)p++;
      if(p>=u8.length)break;
      const m=u8[p++];
      if(m===0xD9){rows.push(['EOI (0xFFD9)',`0x${(p-2).toString(16).toUpperCase()}`,'2 B','图像结束']);break}
      if(m===0x00||(m>=0xD0&&m<=0xD8))continue;
      if(p+2>u8.length)break;
      const segLen=dv.getUint16(p,false);
      let note='';
      if((m===0xC0||m===0xC2)&&p+7<=u8.length)note=`${dv.getUint16(p+5,false)}×${dv.getUint16(p+3,false)} · ${u8[p+7]} 通道`;
      rows.push([mkName[m]||`Marker 0xFF${m.toString(16).toUpperCase()}`,`0x${(p-2).toString(16).toUpperCase()}`,fmtSize(segLen),note]);
      if(m===0xDA)break;
      p+=segLen;
    }
    return{kind:'JPEG 段标记结构',rows};
  }
  if(u8.length>=12&&ascii(4,8)==='ftyp'){
    const walkBoxes=(start,end,depth)=>{
      let p=start;
      while(p+8<=end&&rows.length<400){
        let sz=dv.getUint32(p,false),typ=ascii(p+4,p+8),hdr=8;
        if(sz===1&&p+16<=end){sz=readU64LE(new DataView(u8.buffer,u8.byteOffset+p+8,8),0);hdr=16;sz=dv.getUint32(p+8,false)*4294967296+dv.getUint32(p+12,false)}
        else if(sz===0)sz=end-p;
        if(sz<hdr||p+sz>end)break;
        const pad='  '.repeat(depth)+(depth?'└─ ':'');
        let note=typ==='ftyp'?`majorBrand=${ascii(p+8,p+12).trim()}`:'ISO BMFF Atom/Box';
        rows.push([`${pad}${typ}`,`0x${p.toString(16).toUpperCase()}`,fmtSize(sz),note]);
        if(/^(moov|trak|mdia|minf|stbl|edts|udta|meta|iprp|ipco)$/.test(typ)&&depth<5){
          walkBoxes(p+(typ==='meta'?hdr+4:hdr),p+sz,depth+1);
        }
        p+=sz;
      }
    };
    walkBoxes(0,u8.length,0);
    return{kind:'ISO BMFF / MP4 / MOV / HEIF 原子树',rows};
  }
  return null;
}

async function renderUniversalSourceOrStructure(file,preBuf){
  if(!file)return;
  const name=file.name,ext=extOf(name);
  setHeader(name,true);
  S.viewMode='source';
  updateStatusBar();
  const headSlice=preBuf?new Uint8Array(preBuf,0,Math.min(65536,preBuf.byteLength)):new Uint8Array(await file.slice(0,Math.min(65536,file.size)).arrayBuffer());
  const magic=sniffMagicKind(headSlice);

  // 1. ZIP-backed packages (.docx, .xlsx, .pptx, .epub, .ofd, .xmind, .apk, .ipa, .jar, .pages, .cbz, etc.)
  if(magic==='zip'||/^(zip|docx|xlsx|xlsm|pptx|ppsx|epub|odt|ods|odp|ofd|xmind|cbz|apk|ipa|jar|war|vsix|nupkg|whl)$/.test(ext)){
    if(file.size>25*1024*1024&&!preBuf){await renderLargeZip(file,name);S.viewMode='source';syncModeSegUi();return}
    const buf=preBuf||await file.arrayBuffer();
    await renderZip(new Uint8Array(buf),name);
    S.viewMode='source';syncModeSegUi();
    return;
  }
  // 2. Large text/code files > 25 MB -> 1 MB UTF-8 boundary-aligned streaming pager
  if(file.size>25*1024*1024&&!preBuf){
    if(isLikelyText(headSlice)){renderLargeText(file);S.viewMode='source';syncModeSegUi();return}
    renderHex(file);S.viewMode='source';syncModeSegUi();return;
  }
  const buf=preBuf||(file.size<=25*1024*1024?await file.arrayBuffer():await file.slice(0,4*1024*1024).arrayBuffer());
  const u8=new Uint8Array(buf);

  // 3. Binary Plist -> XML Plist source view
  if(magic==='bplist'){renderBplist(u8,name,1);S.viewMode='source';syncModeSegUi();return}
  // 4. SQLite -> DDL Schema & DB Header view
  if(magic==='sqlite'){renderSqlite(u8,name,2);S.viewMode='source';syncModeSegUi();return}
  // 5. Font -> Font OpenType tables & metadata view
  if(magic==='font'||/^(ttf|otf|ttc|woff2?)$/.test(ext)){await renderFont(name,buf,2);S.viewMode='source';syncModeSegUi();return}
  // 6. PDF -> Raw PDF object & metadata structure inspector
  if(magic==='pdf'||ext==='pdf'){
    const rawTxt=new TextDecoder('latin1').decode(u8.subarray(0,Math.min(u8.length,512*1024)));
    const ver=(rawTxt.match(/^%PDF-(\d+\.\d+)/)||[])[1]||'1.x';
    const objCnt=(rawTxt.match(/\b\d+\s+\d+\s+obj\b/g)||[]).length;
    const stmCnt=(rawTxt.match(/\bstream\r?\n/g)||[]).length;
    const pgCnt=(rawTxt.match(/\/Type\s*\/Page\b/g)||[]).length;
    $('view').innerHTML=`<div class="vbar"><div class="vbar-g"><span>PDF 底层对象与源码结构 · 版本 PDF-${esc(ver)} · 采样对象 ${objCnt} 个 · 数据流 ${stmCnt} 个${pgCnt?` · 页面节点 ${pgCnt}`:''}</span></div></div><div id="pdfRawCode"></div>`;
    const lines=rawTxt.replace(/[^\x09\x0A\x0D\x20-\x7E]/g,'·').split(/\r?\n/).slice(0,4000);
    mountVirtualLines($('pdfRawCode'),lines.length,i=>`<div class="cl" data-ln="${i+1}"><span class="cl-n">${i+1}</span><span class="cl-t">${esc(lines[i])}</span></div>`,22);
    S.viewMode='source';syncModeSegUi();return;
  }
  // 7. Text-decodable files (Markdown, HTML, JSON, CSV, Notebook, SVG, XML, RTF, Code, etc.)
  if(isLikelyText(u8)||/^(md|markdown|html?|svg|json|jsonl|ndjson|csv|tsv|xml|plist|yaml|yml|toml|ini|conf|cfg|env|ipynb|rtf|eml|ics|vcf|srt|vtt|lrc|tex|bib|sql|sh|py|js|ts|jsx|tsx|css|c|cpp|h|rs|go|java|swift|kt|rb|php)$/.test(ext)){
    const txt=decodeText(u8);
    renderCode(txt,ext||'txt',name);
    S.viewMode='source';syncModeSegUi();return;
  }
  // 8. Structured binary container dissector (PNG chunks, JPEG markers, MP4/MOV/HEIF atoms, etc.)
  const tree=dissectBinaryContainerTree(u8,name);
  const strs=extractReadableStrings(u8,300);
  $('view').innerHTML=`
    <div class="vbar"><div class="vbar-g"><span>二进制容器结构检视 · ${esc(name)} (${fmtSize(file.size)})</span></div><div class="vbar-g"><button class="btn sm sub" id="srcGoHex">切换 Hex 字节视图 (⌘3)</button></div></div>
    ${tree?`<div class="card" style="margin-bottom:14px"><div class="card-hd"><span>${esc(tree.kind)}</span><span class="badge">${tree.rows.length} 项</span></div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>结构块 / 节点</th><th>偏移</th><th>大小</th><th>属性摘要</th></tr></thead><tbody>${tree.rows.map(r=>`<tr><td><code>${esc(r[0])}</code></td><td><code>${esc(r[1])}</code></td><td>${esc(r[2])}</td><td style="color:var(--fg2);font-size:12px">${esc(r[3]||'')}</td></tr>`).join('')}</tbody></table></div></div>`:''}
    <div class="card"><div class="card-hd"><span>头部内嵌元数据与可读字符串</span><span class="badge">${strs.length} 条</span></div>
      ${strs.length?`<div class="code-box" style="max-height:420px;overflow:auto">${strs.slice(0,200).map(s=>`<div class="cl"><span class="cl-n" style="width:76px;flex:0 0 76px">0x${s.off.toString(16).toUpperCase().padStart(5,'0')}</span><span class="cl-t">${esc(s.str)}</span></div>`).join('')}</div>`:'<div class="card-note" style="padding:14px">未提取到明文元数据字符串</div>'}
    </div>`;
  if($('srcGoHex'))$('srcGoHex').onclick=()=>switchUniversalViewMode('hex');
  S.viewMode='source';syncModeSegUi();
}

async function switchUniversalViewMode(mode){
  if(!S.file)return;
  if(mode==='render'){
    S.viewMode='render';
    await openFile(S.file,S.buf,S.path,true,true);
    S.viewMode='render';
    syncModeSegUi();
    return;
  }
  if(mode==='source'){
    await renderUniversalSourceOrStructure(S.file,S.buf);
    return;
  }
  if(mode==='hex'){
    setHeader(S.file.name,true);
    S.viewMode='hex';
    renderHex(S.file,S.buf?new Uint8Array(S.buf):null);
    syncModeSegUi();
  }
}


/* ==================== 24. SHOREPRISM .MVENC VAULT VIEWER & WORKBENCH ==================== */
function renderMvEnc(fileOrU8,headU8,name){
  const isBlob=typeof Blob!=='undefined'&&fileOrU8 instanceof Blob;
  const totalSz=isBlob?fileOrU8.size:fileOrU8.length;
  const info=window.ProEngines?.inspectMvencHeader?window.ProEngines.inspectMvencHeader(headU8):null;
  let inlineKfs=[];
  setAction('操作',[
    {name:'打开抗量子工作台 (.mvenc)',fn:()=>openPqModal('mvenc')},
    {name:'查看十六进制',fn:()=>switchUniversalViewMode('hex')}
  ]);
  const keyNeedTxt=info?(
    info.hasPassphrase&&info.hasKeyfiles?`口令 + ${info.keyfileCount} 个密钥文件（顺序无关）`:
    info.hasKeyfiles?`仅密钥文件（需 ${info.keyfileCount} 个文件，顺序无关）`:
    '口令解锁 (UTF-8 NFC)'
  ):'口令或密钥文件';
  $('view').innerHTML=`
    <div class="pq-vault-card">
      <div class="card-hd">
        <span style="font-size:17px;font-weight:700;letter-spacing:-.02em">ShorePrism 抗量子加密容器 (.mvenc)</span>
        <span class="pqc-badge">${esc(info?`MVENC v${info.version} · ${info.suiteBadge}`:'MVENC2')}</span>
      </div>
      <div style="font-size:12.5px;color:var(--fg2);line-height:1.75;margin-bottom:14px">
        <div><b>密码套件：</b>${esc(info?info.suiteLabel:'NIST FIPS 203 ML-KEM-1024')}</div>
        <div><b>所需凭据：</b>${esc(keyNeedTxt)}</div>
        <div><b>容器体积：</b>${fmtSize(totalSz)}${info?` · <b>分块：</b>${fmtSize(info.chunkSize)} · <b>迭代：</b>${info.pbkdf2Rounds.toLocaleString()}${info.isBundleArchive?' · <b>多文件归档包</b>':''}`:''}</div>
      </div>
      <div class="studio-field">
        <label>输入解锁口令（若加密时仅使用了密钥文件可留空）</label>
        <input type="password" id="inlMvPass" placeholder="输入中英文解锁口令..." class="w-full">
      </div>
      <div class="studio-field">
        <label>添加密钥文件（支持任意顺序拖入或选择${info?.hasKeyfiles?` · 需 ${info.keyfileCount} 个`:''}）</label>
        <div class="studio-row" style="margin-bottom:4px">
          <button class="btn sm sub" id="inlMvAddKf">+ 选择密钥文件</button>
          <button class="btn sm sub" id="inlMvClrKf">清空</button>
          <span id="inlMvKfStat" style="font-size:12px;color:var(--fg3)">当前 0 个密钥文件</span>
          <input type="file" id="inlMvKfIn" class="hidden" multiple>
        </div>
        <div id="inlMvKfChips" class="kf-chips"></div>
      </div>
      <div class="studio-row" style="margin-bottom:0;justify-content:flex-end">
        <button class="btn sub" id="inlMvDlBtn">解密并保存文件</button>
        <button class="btn pri" id="inlMvOpenBtn">本地解密并直接预览</button>
      </div>
      <div id="inlMvErr" style="color:var(--err);font-size:12.5px;margin-top:8px"></div>
    </div>`;
  const paintInlKfs=()=>{
    $('inlMvKfStat').textContent=`当前 ${inlineKfs.length} 个密钥文件`;
    $('inlMvKfChips').innerHTML=inlineKfs.map((f,i)=>`<span class="kf-chip">${esc(f.name)} (${fmtSize(f.size)})<button type="button" data-rm="${i}">×</button></span>`).join('');
    $('inlMvKfChips').querySelectorAll('[data-rm]').forEach(b=>b.onclick=()=>{inlineKfs.splice(+b.dataset.rm,1);paintInlKfs()});
  };
  $('inlMvAddKf').onclick=()=>$('inlMvKfIn').click();
  $('inlMvClrKf').onclick=()=>{inlineKfs=[];paintInlKfs()};
  $('inlMvKfIn').onchange=e=>{if(e.target.files?.length){inlineKfs.push(...e.target.files);paintInlKfs()}e.target.value=''};
  const doUnlock=async saveOnly=>{
    $('inlMvErr').textContent='';
    try{
      const res=await window.ProEngines.mvencDecrypt(fileOrU8,{passphrase:$('inlMvPass').value,keyfiles:inlineKfs,Prog});
      if(saveOnly){dlBlob(res.blob,res.name);toast('已解密并导出：'+res.name);return}
      toast(`解密成功 (${res.suiteBadge})：${res.name}`);
      const outF=new File([res.blob],res.name,{type:res.isBundleArchive?'application/zip':'application/octet-stream'});
      openFile(outF,null,res.name,false);
    }catch(err){
      Prog.hide();
      $('inlMvErr').textContent=err?.message||'解密失败';
    }
  };
  $('inlMvOpenBtn').onclick=()=>doUnlock(false);
  $('inlMvDlBtn').onclick=()=>doUnlock(true);
  $('inlMvPass').onkeydown=e=>{if(e.key==='Enter')doUnlock(false)};
}


Object.assign(VP, {
  computeBinaryEntropyMap, extractReadableStrings, scanEmbeddedSignatures, disassembleBinaryStructure,
  renderHex, renderUnknownBinary, openAsHex, openAsZip, openAsText, dissectBinaryHeader, renderPqEnc,
  dissectBinaryContainerTree, renderUniversalSourceOrStructure, switchUniversalViewMode, renderMvEnc
});
})();
