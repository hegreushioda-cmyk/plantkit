// Shared by the static site and Node. Local-only helpers: zero external deps, zero upload, zero fabrication.
(()=>{
'use strict';

const getD=()=>globalThis.PlantDiscovery||null;
const defaultEsc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const stripMdCell=s=>String(s??'').replace(/\r?\n+/g,' ').replace(/\|/g,'\\|').trim();
const cleanText=s=>String(s??'').replace(/\s+/g,' ').trim();
const idOf=r=>{
  if(!r)return '';
  const D=getD();
  if(D?.identity)return D.identity(r);
  const d=String(r.doi||'').trim().replace(/^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)/i,'').toLowerCase();
  return d||(r.pmid?'pmid:'+r.pmid:`${r.source||'REC'}:${r.id||r.title||''}`);
};
const doiOf=r=>{
  const D=getD();
  const raw=String(r?.doi||'');
  return D?.doi?D.doi(raw):raw.trim().replace(/^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)/i,'').toLowerCase();
};
const validDoiOf=r=>{
  const d=doiOf(r);
  const D=getD();
  if(D?.validDoi)return D.validDoi(d);
  return /^10\.\d{4,9}\/[^\s<>"?#]+$/i.test(d)?d:'';
};
const dateOf=(r,field='published')=>{
  const D=getD();
  if(D?.dateOf)return D.dateOf(r,field);
  return r?.firstPublicationDate||r?.publishedDate||r?.electronicPublicationDate||'';
};
const typesOf=r=>{
  const D=getD();
  if(D?.typesOf)return D.typesOf(r);
  return Array.isArray(r?.flags)?r.flags:[];
};
const isLab=r=>{
  const D=getD();
  return D?.isLab?D.isLab(r):!!r?.lab;
};
const assessOf=r=>{
  const D=getD();
  if(D?.assess)return D.assess(r);
  return {level:r?.level??0,area:-1,flags:typesOf(r),priority:'待判断',grade:'线索不足',reason:'',evidence:[],known:false};
};
const areasList=()=>getD()?.areas||['生物固氮','胞外信号感知与传递','酶的结构与作用机制'];
const sourceLabel=key=>{
  const D=getD();
  return D?.sourceNames?.[key]||key;
};
const isFulltextDigest=d=>!!d&&(d.analysisScope==='基于全文'||d.promptVersion==='xu-fulltext-1');
const scopeOf=d=>!d?'仅题录':isFulltextDigest(d)?'基于全文':'基于摘要';
const isPreprint=r=>{
  const flags=typesOf(r);
  if(flags.includes('预印本'))return true;
  if(r?.source==='PPR')return true;
  const d=doiOf(r);
  if(/^10\.(?:1101|64898|21203|20944)\//i.test(d))return true;
  return /\b(?:biorxiv|medrxiv|research square|preprints\.org|ssrn)\b/i.test(String(r?.preprintServer||r?.journalTitle||''));
};

function lookupDigest(digestsMap,row){
  if(!digestsMap||!row)return null;
  const id=idOf(row);
  const d=doiOf(row);
  const pmid=row.pmid?'pmid:'+row.pmid:'';
  const keys=[id,d,pmid].filter(Boolean);
  if(digestsMap instanceof Map){
    for(const k of keys){if(digestsMap.has(k))return digestsMap.get(k)||null;}
    return null;
  }
  if(typeof digestsMap==='object'){
    for(const k of keys){if(Object.hasOwn(digestsMap,k)&&digestsMap[k])return digestsMap[k];}
  }
  return null;
}

function sameRecord(a,b){
  if(!a||!b)return false;
  const ida=idOf(a),idb=idOf(b);
  if(ida&&idb&&ida===idb)return true;
  const da=doiOf(a),db=doiOf(b);
  if(da&&db&&da===db)return true;
  if(a.pmid&&b.pmid&&String(a.pmid)===String(b.pmid))return true;
  if(a.pmcid&&b.pmcid&&String(a.pmcid).toUpperCase()===String(b.pmcid).toUpperCase())return true;
  return false;
}

function lookupReading(readingMap,row){
  if(!readingMap||!row)return null;
  if(readingMap instanceof Map){
    const id=idOf(row),d=doiOf(row),pmid=row.pmid?'pmid:'+row.pmid:'';
    for(const k of [id,d,pmid].filter(Boolean)){
      if(readingMap.has(k))return readingMap.get(k)||null;
    }
    return null;
  }
  if(Array.isArray(readingMap)){
    return readingMap.find(item=>sameRecord(item,row))||null;
  }
  if(typeof readingMap==='object'){
    const id=idOf(row),d=doiOf(row),pmid=row.pmid?'pmid:'+row.pmid:'';
    for(const k of [id,d,pmid].filter(Boolean)){
      if(Object.hasOwn(readingMap,k)&&readingMap[k])return readingMap[k];
    }
  }
  return null;
}

const fmtMethod=m=>m==='X-RAY'?'X-ray':(m&&m!=='OTHER'?m:'');
const fmtResolution=n=>Number.isFinite(n)?Number(n).toFixed(2).replace(/(\.\d)0$/,'$1')+' Å':'';
function formatPdbList(row,max=6){
  const list=Array.isArray(row?.pdbEntries)?row.pdbEntries:[];
  if(!list.length)return '';
  const shown=list.slice(0,max).map(p=>{
    const spec=[fmtMethod(p.method),fmtResolution(p.resolution)].filter(Boolean).join(' ');
    return spec?`${p.pdbId} (${spec})`:p.pdbId;
  });
  return list.length>max?`${shown.join(', ')} 等 ${list.length} 个`:shown.join(', ');
}
function urlOf(row){
  const d=validDoiOf(row);
  if(d)return 'https://doi.org/'+d;
  if(row?.pmid&&/^\d+$/.test(String(row.pmid)))return 'https://pubmed.ncbi.nlm.nih.gov/'+row.pmid+'/';
  if(row?.pmcid&&/^PMC\d+$/i.test(String(row.pmcid)))return 'https://europepmc.org/article/PMC/'+String(row.pmcid).toUpperCase().replace(/^PMC/,'');
  if(row?.pdbEntries?.[0]?.pdbId)return 'https://www.rcsb.org/structure/'+row.pdbEntries[0].pdbId;
  return typeof row?.oaUrl==='string'&&/^https:\/\//i.test(row.oaUrl)?row.oaUrl:'';
}

// ---------------------------------------------------------------------------
// 1. Daily AI Progress & Research Pulse
// ---------------------------------------------------------------------------
const PRIORITY_RANK={'值得精读':3,'优先速览':2,'拓展阅读':1,'待判断':0,'先核对记录':-1};

function summarizeSourceProgress(states,keys){
  const srcObj=states&&typeof states==='object'?states:{};
  const order=Array.isArray(keys)&&keys.length?keys:Object.keys(srcObj);
  let ok=0,partial=0,failed=0,running=0,pending=0;
  const items=order.map(key=>{
    const st=srcObj[key]||{state:'pending'};
    const state=['ok','partial','failed','running','pending'].includes(st.state)?st.state:'pending';
    if(state==='ok')ok++;
    else if(state==='partial')partial++;
    else if(state==='failed')failed++;
    else if(state==='running')running++;
    else pending++;
    return {
      key,
      label:sourceLabel(key),
      state,
      count:Number.isFinite(st.count)?st.count:0,
      examined:Number.isFinite(st.examined)?st.examined:0,
      error:st.error?String(st.error):'',
      at:st.at?String(st.at):''
    };
  });
  const total=items.length;
  const doneCount=ok+partial+failed;
  const percent=total?Math.round((doneCount/total)*100):0;
  return {total,ok,partial,failed,running,pending,doneCount,percent,items};
}

function buildDailyProgress(rows,digestsMap,{windowLabel='近 7 天',states=null,sourceKeys=null,updatedAt='',maxHighlights=5}={}){
  const list=Array.isArray(rows)?rows.filter(Boolean):[];
  const areas=areasList();
  const areaBuckets=new Map(areas.map(a=>[a,{area:a,total:0,digested:0,fulltextDigested:0,abstractDigested:0,pending:0,coveragePct:0}]));
  let totalRelevant=0,digestedCount=0,fulltextDigestedCount=0,abstractDigestedCount=0;
  let pdbCount=0,preprintCount=0,labCount=0,fulltextReadyCount=0;
  const highlightCandidates=[];

  for(const r of list){
    const g=assessOf(r);
    const lab=isLab(r);
    if(!(g.level>0||lab))continue;
    totalRelevant++;
    const d=lookupDigest(digestsMap,r);
    const areaName=(d?.area&&areaBuckets.has(d.area))?d.area:(areas[g.area]||'');
    const bucket=areaName?areaBuckets.get(areaName):null;
    if(bucket)bucket.total++;

    const hasPdb=Array.isArray(r.pdbEntries)&&r.pdbEntries.length>0;
    if(hasPdb)pdbCount++;
    if(isPreprint(r))preprintCount++;
    if(lab)labCount++;
    if(r.pmcid&&r.fulltextAvailable)fulltextReadyCount++;

    if(d){
      digestedCount++;
      const ft=isFulltextDigest(d);
      if(ft)fulltextDigestedCount++;
      else abstractDigestedCount++;
      if(bucket){
        bucket.digested++;
        if(ft)bucket.fulltextDigested++;
      }
      highlightCandidates.push({
        id:idOf(r),
        titleZh:cleanText(d.titleZh||r.title),
        title:cleanText(r.title),
        oneLiner:cleanText(d.oneLiner||''),
        area:areaName||d.area||'方向待核',
        date:dateOf(r,'updated')||dateOf(r)||'',
        priority:d.priority||g.priority||'优先速览',
        analysisScope:scopeOf(d),
        hasPdb
      });
    }
  }

  const byArea=areas.map(a=>{
    const b=areaBuckets.get(a);
    b.abstractDigested=b.digested-b.fulltextDigested;
    b.pending=Math.max(0,b.total-b.digested);
    b.coveragePct=b.total?Math.round((b.digested/b.total)*100):0;
    return b;
  });

  const cap=Math.max(0,Math.min(5,Number.isInteger(maxHighlights)?maxHighlights:5));
  const highlights=highlightCandidates
    .sort((a,b)=>{
      const pa=PRIORITY_RANK[a.priority]??0,pb=PRIORITY_RANK[b.priority]??0;
      if(pb!==pa)return pb-pa;
      const fa=a.analysisScope==='基于全文'?1:0,fb=b.analysisScope==='基于全文'?1:0;
      if(fb!==fa)return fb-fa;
      if(Number(b.hasPdb)!==Number(a.hasPdb))return Number(b.hasPdb)-Number(a.hasPdb);
      return b.date.localeCompare(a.date)||a.id.localeCompare(b.id);
    })
    .slice(0,cap);

  const pendingCount=Math.max(0,totalRelevant-digestedCount);
  const coveragePct=totalRelevant?Math.round((digestedCount/totalRelevant)*100):0;

  return {
    windowLabel:cleanText(windowLabel||'近 7 天'),
    updatedAt:updatedAt?String(updatedAt):'',
    totalRows:list.length,
    totalRelevant,
    digestedCount,
    fulltextDigestedCount,
    abstractDigestedCount,
    pendingCount,
    coveragePct,
    byArea,
    pdbCount,
    preprintCount,
    labCount,
    fulltextReadyCount,
    highlights,
    sourceProgress:summarizeSourceProgress(states,sourceKeys)
  };
}

function renderRefreshProgressHTML(states,keys,esc=defaultEsc){
  const sp=summarizeSourceProgress(states,keys);
  const stateLabel={ok:'完成',partial:'部分',failed:'失败',running:'抓取中',pending:'等待'};
  const pills=sp.items.map(item=>{
    const meta=item.state==='ok'||item.state==='partial'?` ${item.count} 条`:item.state==='failed'&&item.error?` · ${item.error}`:'';
    return `<span class="studio-src-pill is-${esc(item.state)}" title="${esc(item.label)}${esc(meta)}"><i aria-hidden="true"></i>${esc(item.label)} ${esc(stateLabel[item.state]||item.state)}${item.state==='ok'||item.state==='partial'?` (${esc(item.count)})`:''}</span>`;
  }).join('');
  return `<div class="studio-refresh-progress" role="status" aria-live="polite" data-done="${esc(sp.doneCount)}" data-total="${esc(sp.total)}">`+
    `<div class="studio-refresh-head"><span>数据源进度 ${esc(sp.doneCount)} / ${esc(sp.total)} (${esc(sp.percent)}%)</span>`+
    `<span class="studio-refresh-counts">成功 ${esc(sp.ok)}${sp.partial?` · 部分 ${esc(sp.partial)}`:''}${sp.failed?` · 失败 ${esc(sp.failed)}`:''}${sp.running?` · 进行中 ${esc(sp.running)}`:''}</span></div>`+
    `<div class="studio-progress-track"><div class="studio-progress-fill" style="width:${esc(sp.percent)}%"></div></div>`+
    `<div class="studio-src-list">${pills}</div></div>`;
}

function renderProgressStripHTML(progress,esc=defaultEsc){
  const p=progress||buildDailyProgress([],{});
  const pct=Math.max(0,Math.min(100,Number(p.coveragePct)||0));
  const areaRows=(p.byArea||[]).map(b=>{
    const bpct=Math.max(0,Math.min(100,Number(b.coveragePct)||0));
    return `<div class="studio-area-stat"><span class="studio-area-name">${esc(b.area)}</span>`+
      `<div class="studio-progress-track is-mini"><div class="studio-progress-fill" style="width:${esc(bpct)}%"></div></div>`+
      `<span class="studio-area-num">${esc(b.digested)}/${esc(b.total)} (${esc(bpct)}%)</span></div>`;
  }).join('');
  const hiRows=(p.highlights||[]).length
    ?p.highlights.map(h=>`<button type="button" class="studio-highlight" data-paper-id="${esc(h.id)}">`+
        `<div class="studio-highlight-meta"><em class="studio-tag is-scope">${esc(h.analysisScope)}</em>`+
        `<em class="studio-tag">${esc(h.area)}</em>`+
        `${h.hasPdb?'<em class="studio-tag is-pdb">PDB</em>':''}`+
        `<span class="studio-highlight-date">${esc(h.date)}</span></div>`+
        `<strong class="studio-highlight-title">${esc(h.titleZh||h.title)}</strong>`+
        `${h.oneLiner?`<p class="studio-highlight-line">${esc(h.oneLiner)}</p>`:''}`+
      `</button>`).join('')
    :`<p class="studio-pulse-empty">当前窗口暂无已验证的 AI 解读亮点；刷新或运行分析后自动汇总真实结果。</p>`;
  const srcNote=p.sourceProgress?.total
    ?`数据源：成功 ${esc(p.sourceProgress.ok)}/${esc(p.sourceProgress.total)}${p.sourceProgress.partial?` · 部分 ${esc(p.sourceProgress.partial)}`:''}${p.sourceProgress.failed?` · 失败 ${esc(p.sourceProgress.failed)}`:''}`
    :'';
  return `<section class="studio-progress" aria-label="每日 AI 解读进度与研究脉搏" data-window="${esc(p.windowLabel)}">`+
    `<details class="studio-pulse">`+
      `<summary class="studio-progress-bar">`+
        `<div class="studio-progress-main">`+
          `<span class="studio-progress-label">${esc(p.windowLabel)} AI 解读</span>`+
          `<strong class="studio-progress-ratio">${esc(p.digestedCount)} / ${esc(p.totalRelevant)} 篇 · ${esc(pct)}%</strong>`+
          `<span class="studio-progress-track" aria-hidden="true"><span class="studio-progress-fill" style="width:${esc(pct)}%"></span></span>`+
        `</div>`+
        `<div class="studio-progress-pills">`+
          `<span class="studio-pill">全文 ${esc(p.fulltextDigestedCount)}</span>`+
          `<span class="studio-pill">摘要 ${esc(p.abstractDigestedCount)}</span>`+
          `<span class="studio-pill">待解读 ${esc(p.pendingCount)}</span>`+
          `<span class="studio-pill is-pdb">PDB ${esc(p.pdbCount)}</span>`+
          `<span class="studio-pill">预印本 ${esc(p.preprintCount)}</span>`+
          `<span class="studio-pill">课题组 ${esc(p.labCount)}</span>`+
          `<span class="studio-pulse-toggle">研究脉搏 · ${esc((p.highlights||[]).length)} 条</span>`+
        `</div>`+
      `</summary>`+
      `<div class="studio-pulse-body">`+
        `<div class="studio-area-grid">${areaRows}</div>`+
        `<div class="studio-highlight-list">${hiRows}</div>`+
        `<div class="studio-pulse-foot">`+
          `<span>仅汇总当前窗口内真实抓取与校验通过的解读条目${srcNote?` · ${srcNote}`:''}</span>`+
          `${p.updatedAt?`<span>更新 ${esc(String(p.updatedAt).slice(0,16).replace('T',' '))}</span>`:''}`+
        `</div>`+
      `</div>`+
    `</details>`+
  `</section>`;
}

// ---------------------------------------------------------------------------
// 2. Local PDF Split-Pane Controller & Structured Figure Evidence Helpers
// ---------------------------------------------------------------------------
function normalizeFigToken(raw){
  const s=cleanText(raw);
  if(!s)return '';
  if(/^(?:fig\.?|figure)\s*([a-z0-9][a-z0-9.\-]*)$/i.test(s)){
    return 'Fig. '+s.replace(/^(?:fig\.?|figure)\s*/i,'');
  }
  if(/^\d+[a-z]?$/i.test(s)||/^S\d+[a-z]?$/i.test(s))return 'Fig. '+s;
  return s;
}

function normalizePageToken(raw){
  if(raw==null)return '';
  const s=cleanText(raw);
  if(!s)return '';
  const stripped=s.replace(/^(?:pp?\.?|page)\s*/i,'').trim();
  return stripped?'p.'+stripped:'';
}

function formatLoc({fig='',page=''}={}){
  const parts=[normalizeFigToken(fig),normalizePageToken(page)].filter(Boolean);
  return parts.join(' · ');
}

function parseLoc(loc){
  const s=cleanText(loc);
  if(!s)return {fig:'',page:''};
  const segs=s.split(/\s*[·|,;]\s*/).map(cleanText).filter(Boolean);
  let fig='',page='';
  for(const seg of segs){
    if(!page&&/^(?:pp?\.?|page)\s*\d+/i.test(seg)){
      page=seg.replace(/^(?:pp?\.?|page)\s*/i,'').trim();
    }else if(!fig){
      fig=normalizeFigToken(seg);
    }else if(!page){
      page=seg;
    }else{
      fig=`${fig} · ${seg}`;
    }
  }
  if(!fig&&!page)return {fig:'',page:''};
  return {fig,page};
}

function normalizeEvidenceEntry(input={}){
  const src=input&&typeof input==='object'&&!Array.isArray(input)?input:{};
  const asStr=v=>{
    if(v==null)return '';
    if(typeof v==='string'||typeof v==='number')return String(v).trim();
    throw Error('证据字段必须为文本');
  };
  const quote=asStr(src.quote);
  const comment=asStr(src.comment);
  const fig=asStr(src.fig);
  const page=asStr(src.page);
  const loc=(fig||page)?formatLoc({fig,page}):cleanText(asStr(src.loc));
  return {quote,loc,comment};
}

function createLocalPdfController({maxBytes=100*1024*1024,urlApi=globalThis.URL}={}){
  let active=null;
  const revoke=entry=>{
    if(!entry?.url)return;
    try{urlApi?.revokeObjectURL?.(entry.url);}catch{}
  };
  return {
    open(file){
      if(!file||typeof file!=='object')throw Error('请选择有效的本地 PDF 文件');
      const name=cleanText(file.name||'document.pdf');
      const mime=String(file.type||'').toLowerCase();
      const hasPdfExt=/\.pdf$/i.test(name);
      const isPdfMime=mime==='application/pdf';
      const isGenericMime=!mime||mime==='application/octet-stream';
      if(!isPdfMime&&!(isGenericMime&&hasPdfExt)){
        throw Error('仅支持本地 PDF 文件（.pdf）');
      }
      const size=Number(file.size);
      if(!Number.isFinite(size)||size<=0)throw Error('PDF 文件为空或大小无效');
      if(size>maxBytes){
        const mb=Math.round(maxBytes/(1024*1024));
        throw Error(`PDF 文件超过上限（${mb} MB）`);
      }
      if(!urlApi||typeof urlApi.createObjectURL!=='function'){
        throw Error('当前环境不支持本地 PDF 预览');
      }
      const url=urlApi.createObjectURL(file);
      const prev=active;
      active={url,name,size};
      if(prev)revoke(prev);
      return {...active};
    },
    close(){
      if(!active)return false;
      const prev=active;
      active=null;
      revoke(prev);
      return true;
    },
    current(){
      return active?{...active}:null;
    }
  };
}

// ---------------------------------------------------------------------------
// 3. Multi-Paper Comparison Matrix
// ---------------------------------------------------------------------------
const MATRIX_FIELDS=[
  ['titlePair','标题（中/英）'],
  ['journalDate','期刊与日期'],
  ['area','研究方向'],
  ['analysisScope','分析范围'],
  ['keyFindings','核心发现'],
  ['methods','主要方法'],
  ['structures','实验结构'],
  ['potentialNovelty','潜在贡献'],
  ['limitations','研究局限'],
  ['evidenceText','个人图号证据']
];

function formatEvidenceList(reading){
  const list=Array.isArray(reading?.evidence)?reading.evidence:[];
  const clean=list.map(v=>{
    try{return normalizeEvidenceEntry(v);}catch{return null;}
  }).filter(e=>e&&(e.quote||e.loc||e.comment));
  return clean;
}

function buildComparisonItem(r,digestsMap,readingMap){
  const g=assessOf(r);
  const d=lookupDigest(digestsMap,r);
  const rd=lookupReading(readingMap,r);
  const areas=areasList();
  const title=cleanText(r.title||'未命名文献');
  const titleZh=cleanText(d?.titleZh||'');
  const journal=cleanText(r.journalTitle||r.preprintServer||'未知来源');
  const date=dateOf(r,'updated')||dateOf(r)||cleanText(r.pubYear||'日期待核');
  const evidence=formatEvidenceList(rd);
  const evidenceText=evidence.length
    ?evidence.map(e=>[e.loc?`[${e.loc}]`:'',e.quote?`“${e.quote}”`:'',e.comment].filter(Boolean).join(' ')).join('；')
    :'—';
  const structures=formatPdbList(r)||'—';
  return {
    id:idOf(r),
    title,
    titleZh,
    titlePair:titleZh?`${titleZh} / ${title}`:title,
    journalDate:`${journal} · ${date}`,
    area:d?.area||areas[g.area]||'方向待核',
    analysisScope:scopeOf(d),
    keyFindings:cleanText(d?.keyFindings||d?.oneLiner||(r.abstractText?'未生成 AI 解读（请核对摘要/原文）':'仅题录，暂无摘要')),
    methods:cleanText(d?.methods||'—'),
    structures,
    potentialNovelty:cleanText(d?.potentialNovelty||'—'),
    limitations:cleanText(d?.limitations||(d?'—':'仅题录或尚未进行 AI 解读，需核对原文')),
    evidence,
    evidenceText,
    hasDigest:!!d,
    doi:validDoiOf(r),
    url:urlOf(r),
    priority:d?.priority||g.priority||'待判断',
    reader:rd?.reader||{question:'',conclusion:'',questions:''},
    background:cleanText(d?.background||''),
    problemSolved:cleanText(d?.problemSolved||''),
    note:cleanText(rd?.note||''),
    isPreprint:isPreprint(r)
  };
}

function buildComparison(records,digestsMap,readingMap){
  if(!Array.isArray(records)||records.length<2)throw Error('请选择 2–6 篇文献进行对比');
  if(records.length>6)throw Error('一次最多对比 6 篇文献');
  const items=records.map(r=>buildComparisonItem(r,digestsMap,readingMap));
  const rows=MATRIX_FIELDS.map(([key,label])=>({
    key,
    label,
    values:items.map(item=>item[key])
  }));
  return {
    count:items.length,
    items,
    rows,
    disclaimer:'基于摘要或仅题录的条目引用前请核对原文与图表。'
  };
}

function renderComparisonHTML(matrix,esc=defaultEsc){
  if(!matrix?.items?.length||!matrix?.rows?.length){
    return `<div class="studio-compare-empty">请先选择 2–6 篇文献生成对比矩阵。</div>`;
  }
  const headCells=matrix.items.map((item,i)=>
    `<th scope="col" data-paper-id="${esc(item.id)}"><span class="studio-col-idx">#${esc(i+1)}</span> ${esc(item.titleZh||item.title)}</th>`
  ).join('');
  const bodyRows=matrix.rows.map(row=>{
    const cells=matrix.items.map(item=>{
      if(row.key==='titlePair'){
        return `<td><strong>${esc(item.titleZh||item.title)}</strong>${item.titleZh?`<div class="studio-sub-title">${esc(item.title)}</div>`:''}</td>`;
      }
      if(row.key==='analysisScope'){
        const cls=item.analysisScope==='基于全文'?'is-fulltext':item.analysisScope==='基于摘要'?'is-abstract':'is-meta';
        return `<td><span class="studio-tag ${cls}">${esc(item.analysisScope)}</span></td>`;
      }
      if(row.key==='evidenceText'){
        if(!item.evidence.length)return `<td class="is-muted">—</td>`;
        const lis=item.evidence.map(e=>`<li>${e.loc?`<b>${esc(e.loc)}</b> `:''}${e.quote?`<q>${esc(e.quote)}</q>`:''}${e.comment?` <span>${esc(e.comment)}</span>`:''}</li>`).join('');
        return `<td><ul class="studio-evidence-list">${lis}</ul></td>`;
      }
      const val=item[row.key];
      return `<td${val==='—'?' class="is-muted"':''}>${esc(val)}</td>`;
    }).join('');
    return `<tr><th scope="row">${esc(row.label)}</th>${cells}</tr>`;
  }).join('');
  return `<div class="studio-compare-wrap"><table class="studio-compare">`+
    `<thead><tr><th scope="col">对比维度</th>${headCells}</tr></thead>`+
    `<tbody>${bodyRows}</tbody></table>`+
    `<p class="studio-compare-note">${esc(matrix.disclaimer||'基于摘要或仅题录的条目引用前请核对原文与图表。')}</p></div>`;
}

// ---------------------------------------------------------------------------
// 4. Exporters (Group-Meeting Outline, BibTeX, Notes Markdown)
// ---------------------------------------------------------------------------
function exportGroupMeetingMarkdown(records,digestsMap,readingMap,{title='组会文献汇报提纲',date=''}={}){
  const list=Array.isArray(records)?records.filter(Boolean):[];
  const items=list.map(r=>buildComparisonItem(r,digestsMap,readingMap));
  const runDate=cleanText(date)||new Date().toISOString().slice(0,10);
  const fullCnt=items.filter(x=>x.analysisScope==='基于全文').length;
  const absCnt=items.filter(x=>x.analysisScope==='基于摘要').length;
  const metaCnt=items.length-fullCnt-absCnt;
  const pdbCnt=items.filter(x=>x.structures!=='—').length;
  const preCnt=items.filter(x=>x.isPreprint).length;
  const areaCounts=new Map();
  for(const x of items)areaCounts.set(x.area,(areaCounts.get(x.area)||0)+1);
  const areaSummary=[...areaCounts.entries()].map(([a,n])=>`${a} ${n} 篇`).join('、')||'暂无';

  const lines=[
    `# ${cleanText(title||'组会文献汇报提纲')}`,
    '',
    `> 生成日期：${runDate} ｜ 文献数量：${items.length} 篇 ｜ 全文解读 ${fullCnt} · 摘要解读 ${absCnt} · 仅题录 ${metaCnt}`,
    '',
    '## 一、总体概览',
    `- **方向分布**：${areaSummary}`,
    `- **类型统计**：实验结构（PDB）关联 ${pdbCnt} 篇，预印本 ${preCnt} 篇`,
    `- **汇报建议**：优先对照每篇的“分析范围”与“个人图号证据”，现场讨论可聚焦各篇局限与下一步实验衔接。`,
    '',
    '## 二、逐篇汇报要点'
  ];

  items.forEach((item,idx)=>{
    lines.push('');
    lines.push(`### ${idx+1}. ${item.titleZh||item.title}`);
    if(item.titleZh)lines.push(`- **英文标题**：${item.title}`);
    lines.push(`- **期刊与日期**：${item.journalDate}`);
    lines.push(`- **研究方向**：${item.area} ｜ **分析范围**：${item.analysisScope}`);
    lines.push(`- **背景**：${item.background||'待补充'}`);
    lines.push(`- **问题**：${item.problemSolved||item.reader?.question||'待补充'}`);
    lines.push(`- **方法**：${item.methods==='—'?'待补充':item.methods}`);
    lines.push(`- **结论**：${item.keyFindings}`);
    lines.push(`- **实验结构**：${item.structures}`);
    if(item.evidence.length){
      lines.push(`- **个人图号证据**：`);
      for(const e of item.evidence){
        lines.push(`  - ${[e.loc?`**${e.loc}**`:'',e.quote?`“${e.quote}”`:'',e.comment].filter(Boolean).join(' ')}`);
      }
    }else{
      lines.push(`- **个人图号证据**：暂无记录`);
    }
    if(item.reader?.questions)lines.push(`- **待讨论疑问**：${cleanText(item.reader.questions)}`);
    if(item.doi)lines.push(`- **DOI**：${item.doi}（${item.url}）`);
    else if(item.url)lines.push(`- **链接**：${item.url}`);
  });

  if(items.length>=1){
    lines.push('');
    lines.push('## 三、跨论文对比表');
    lines.push('');
    const cols=items.slice(0,6);
    lines.push(`| 对比维度 | ${cols.map((c,i)=>`#${i+1} ${stripMdCell(c.titleZh||c.title).slice(0,28)}`).join(' | ')} |`);
    lines.push(`| --- | ${cols.map(()=>'---').join(' | ')} |`);
    for(const [key,label] of MATRIX_FIELDS){
      if(key==='titlePair')continue;
      lines.push(`| ${label} | ${cols.map(c=>stripMdCell(c[key])).join(' | ')} |`);
    }
    if(items.length>6){
      lines.push('');
      lines.push(`> 注：对比表仅展示前 6 篇（共 ${items.length} 篇）。`);
    }
  }

  lines.push('');
  lines.push('## 四、来源与局限说明');
  lines.push('- 基于摘要的条目引用前请核对原文与图表。');
  lines.push('- 仅题录条目尚未完成 AI 解读或原文核验，汇报前请结合 PDF / 出版方页面确认实验细节与更正/撤稿状态。');
  lines.push('');
  return lines.join('\n');
}

function escapeBibTeX(value){
  return String(value??'').replace(/\s+/g,' ').trim().replace(/[\\&%_$#{}~^]/g,ch=>({
    '\\':'\\textbackslash{}',
    '&':'\\&',
    '%':'\\%',
    '_':'\\_',
    '$':'\\$',
    '#':'\\#',
    '{':'\\{',
    '}':'\\}',
    '~':'\\textasciitilde{}',
    '^':'\\textasciicircum{}'
  }[ch]));
}

const STOP_WORDS=new Set(['a','an','the','of','in','on','to','for','with','by','and','or','from','as','at','is','are','via','into','new','novel','study']);
function asciiSlug(s){
  return String(s||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'');
}
function firstAuthorSurname(r){
  if(r?.authorList?.author?.[0]?.lastName)return asciiSlug(r.authorList.author[0].lastName);
  const raw=cleanText(r?.authorString||'');
  if(!raw)return 'paper';
  const first=raw.split(/[,;]/)[0].trim();
  const parts=first.split(/\s+/);
  // Europe PMC / PubMed often uses "Surname AB" while OpenAlex uses "First Last".
  const isInitials=/^[A-Z]{1,4}\.?$/.test(parts.at(-1)||'');
  const picked=isInitials?parts[0]:(r?.source==='OA'?parts.at(-1):parts[0]);
  return asciiSlug(picked)||'paper';
}
function firstTitleWord(r){
  const words=cleanText(r?.title||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().match(/[a-z0-9]+/g)||[];
  return words.find(w=>w.length>=3&&!STOP_WORDS.has(w))||words[0]||'item';
}
function formatBibAuthors(r){
  if(r?.authorList?.author?.length){
    return r.authorList.author.map(a=>{
      const name=[a.lastName,a.firstName].filter(Boolean).join(', ')||a.collectiveName||a.fullName||'';
      return escapeBibTeX(name);
    }).filter(Boolean).join(' and ');
  }
  const raw=cleanText(r?.authorString||'').replace(/\.$/,'');
  if(!raw)return '';
  return raw.split(/,\s+/).map(s=>escapeBibTeX(s.trim())).filter(Boolean).join(' and ');
}

function exportBibTeX(records){
  const list=Array.isArray(records)?records.filter(Boolean):[];
  const usedKeys=new Map();
  const entries=list.map(r=>{
    const pre=isPreprint(r);
    const type=pre?'misc':'article';
    const year=String(r.pubYear||dateOf(r).slice(0,4)||'').match(/\d{4}/)?.[0]||'';
    const base=`${firstAuthorSurname(r)}${year||'nd'}${firstTitleWord(r)}`;
    const count=usedKeys.get(base)||0;
    usedKeys.set(base,count+1);
    const key=count===0?base:`${base}${String.fromCharCode(97+Math.min(count,25))}${count>25?count:''}`;
    const fields=[];
    const add=(k,v,raw=false)=>{
      const val=raw?String(v??'').replace(/[{}]/g,'').replace(/\s+/g,' ').trim():escapeBibTeX(v);
      if(val)fields.push(`  ${k} = {${val}}`);
    };
    add('title',r.title);
    const authors=formatBibAuthors(r);
    if(authors)fields.push(`  author = {${authors}}`);
    if(pre){
      add('howpublished',r.preprintServer||r.journalTitle||'Preprint');
      if(r.version)add('note',`Preprint v${r.version}`);
      else add('note','Preprint');
    }else{
      add('journal',r.journalTitle||r.journalInfo?.journal?.title);
      add('volume',r.journalVolume||r.journalInfo?.volume,true);
      add('number',r.issue||r.journalInfo?.issue,true);
    }
    if(year)fields.push(`  year = {${year}}`);
    const d=validDoiOf(r);
    if(d)add('doi',d,true);
    const u=urlOf(r);
    if(u)add('url',u,true);
    if(r.pmid)add('pmid',String(r.pmid),true);
    return `@${type}{${key},\n${fields.join(',\n')}\n}`;
  });
  return entries.join('\n\n')+(entries.length?'\n':'');
}

function exportNotesMarkdown(records,digestsMap,readingMap){
  const list=Array.isArray(records)?records.filter(Boolean):[];
  const sections=list.map(r=>{
    const item=buildComparisonItem(r,digestsMap,readingMap);
    const rd=lookupReading(readingMap,r);
    const tags=Array.isArray(rd?.tags)?rd.tags.filter(Boolean):[];
    const statusMap={unread:'待读',reading:'在读',done:'已读'};
    const statusLabel=rd?.status?statusMap[rd.status]||rd.status:'未收藏';
    const lines=[
      `# ${item.titleZh||item.title}`,
      '',
      `- **英文标题**：${item.title}`,
      `- **期刊与日期**：${item.journalDate}`,
      `- **研究方向**：${item.area}`,
      `- **阅读状态**：${statusLabel}${tags.length?` ｜ **标签**：${tags.map(t=>`#${t}`).join(' ')}`:''}`,
      `- **分析范围**：${item.analysisScope}`,
      item.doi?`- **DOI**：[${item.doi}](${item.url})`:(item.url?`- **链接**：${item.url}`:''),
      item.structures!=='—'?`- **实验结构**：${item.structures}`:'',
      ''
    ].filter((l,i,arr)=>!(l===''&&arr[i-1]===''));

    if(item.hasDigest){
      lines.push('## AI 速读/精读');
      lines.push(`- **核心发现**：${item.keyFindings}`);
      if(item.background)lines.push(`- **背景**：${item.background}`);
      if(item.problemSolved)lines.push(`- **研究问题**：${item.problemSolved}`);
      lines.push(`- **主要方法**：${item.methods}`);
      lines.push(`- **潜在贡献**：${item.potentialNovelty}`);
      lines.push(`- **研究局限**：${item.limitations}`);
      lines.push('');
    }
    const rdr=item.reader||{};
    if(rdr.question||rdr.conclusion||rdr.questions||item.note){
      lines.push('## 个人阅读笔记');
      if(rdr.question)lines.push(`- **核心问题**：${cleanText(rdr.question)}`);
      if(rdr.conclusion)lines.push(`- **我的结论**：${cleanText(rdr.conclusion)}`);
      if(rdr.questions)lines.push(`- **疑问**：${cleanText(rdr.questions)}`);
      if(item.note)lines.push(`- **备注**：${item.note}`);
      lines.push('');
    }
    if(item.evidence.length){
      lines.push('## 图号与页面证据');
      lines.push('| 位置 | 原文摘录 | 批注 |');
      lines.push('| --- | --- | --- |');
      for(const e of item.evidence){
        lines.push(`| ${stripMdCell(e.loc||'—')} | ${stripMdCell(e.quote||'—')} | ${stripMdCell(e.comment||'—')} |`);
      }
      lines.push('');
    }
    if(item.analysisScope!=='基于全文'){
      lines.push('> 提示：本条基于摘要或仅题录，引用前请核对原文与图表。');
      lines.push('');
    }
    return lines.join('\n').trim();
  });
  return sections.join('\n\n---\n\n')+(sections.length?'\n':'');
}

const api={
  buildDailyProgress,
  renderProgressStripHTML,
  renderRefreshProgressHTML,
  formatLoc,
  parseLoc,
  normalizeEvidenceEntry,
  createLocalPdfController,
  buildComparison,
  renderComparisonHTML,
  exportGroupMeetingMarkdown,
  exportBibTeX,
  exportNotesMarkdown,
  escapeBibTeX
};
globalThis.PlantStudio=api;
})();
