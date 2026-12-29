// PlantKit weekly topic briefing UI. Consumes PlantTopics & PlantDiscovery; never fabricates metrics or mutates snapshot.
(()=>{
'use strict';

const WELCOME_KEY='plantkit:briefing:welcomed:v1';
const defaultEsc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const getD=()=>globalThis.PlantDiscovery||null;
const getT=()=>globalThis.PlantTopics||null;

const stamp=s=>{
  if(!s)return '未知时间';
  const ms=Date.parse(s);
  if(!Number.isFinite(ms))return String(s);
  return new Date(ms).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
};

const safeText=(v,fallback='')=>typeof v==='string'?v.trim()||fallback:(v==null?fallback:String(v));
const finiteNum=v=>typeof v==='number'&&Number.isFinite(v)?v:null;

function safeHttpUrl(raw){
  if(typeof raw!=='string')return '';
  const s=raw.trim();
  if(!s)return '';
  try{
    const u=new URL(s);
    if((u.protocol!=='https:'&&u.protocol!=='http:')||u.username||u.password)return '';
    return u.href;
  }catch{return '';}
}

function safePaperUrl(row){
  if(!row||typeof row!=='object')return '';
  const D=getD();
  const doi=D?.validDoi?D.validDoi(row.doi):(/^10\.\d{4,9}\/[^\s<>"?#]+$/i.test(String(row.doi||'').trim())?String(row.doi).trim():'');
  if(doi)return safeHttpUrl('https://doi.org/'+encodeURI(doi));
  if(/^\d{4,10}$/.test(String(row.pmid||'')))return safeHttpUrl('https://pubmed.ncbi.nlm.nih.gov/'+String(row.pmid)+'/');
  if(/^PMC\d+$/i.test(String(row.pmcid||'')))return safeHttpUrl('https://europepmc.org/articles/'+String(row.pmcid).toUpperCase());
  if(row.source==='PDB'&&D?.normPdbId?.(row.id))return safeHttpUrl('https://www.rcsb.org/structure/'+D.normPdbId(row.id));
  if(row.oaUrl)return safeHttpUrl(row.oaUrl);
  return '';
}

function rowId(row){
  const D=getD();
  if(D?.identity)return D.identity(row);
  return String(row?.doi||row?.pmid||row?.id||row?.title||'');
}

function levelLabel(level){
  const lv=finiteNum(level);
  if(lv===3)return '高相关';
  if(lv===2)return '相关';
  if(lv===1)return '相邻';
  return lv!==null?`分级 ${lv}`:'';
}

function whereLabel(where){
  const key=String(where||'').trim().toLowerCase();
  return ({title:'题名',abstract:'摘要',journal:'期刊',keyword:'关键词',keywords:'关键词'})[key]||safeText(where,'命中');
}

function areasList(){
  const D=getD();
  return Array.isArray(D?.areas)&&D.areas.length?D.areas:['生物固氮','胞外信号感知与传递','酶的结构与作用机制'];
}

function sanitizeErrorLabel(raw,bucket){
  const s=String(raw??'').trim();
  if(!s)return bucket==='failed'?'查询失败':'';
  const http=s.match(/^HTTP\s*([345]\d{2})$/i);
  if(http)return 'HTTP '+http[1];
  const allowed=new Map([
    ['连接被重置','连接被重置'],
    ['请求超时','请求超时'],
    ['连接失败或响应异常','连接失败或响应异常'],
    ['查询失败','查询失败'],
    ['网络异常','网络异常'],
    ['限流','请求受限']
  ]);
  if(allowed.has(s))return allowed.get(s);
  if(/^(?:timeout|etimedout|aborterror)$/i.test(s))return '请求超时';
  if(/^(?:econnreset|socket hang up)$/i.test(s))return '连接被重置';
  if(/^rate[- ]?limit$/i.test(s))return '请求受限';
  if(/^PubMed\b/i.test(s))return 'PubMed 响应异常';
  if(/^RCSB\b/i.test(s))return 'RCSB 响应异常';
  return '上游异常';
}

function sourceName(key){
  const D=getD();
  return D?.sourceNames?.[key]||key;
}

function normalizeGroups(rawGroups){
  const areas=areasList();
  const byArea=new Map();
  if(Array.isArray(rawGroups)){
    for(const g of rawGroups){
      if(!g||typeof g!=='object'||!Number.isInteger(g.area))continue;
      byArea.set(g.area,Array.isArray(g.items)?g.items.filter(it=>it&&it.row):[]);
    }
  }
  return areas.map((_,area)=>({area,items:byArea.get(area)||[]}));
}

function buildOverlapMap(groups){
  const areasById=new Map();
  for(const g of groups){
    for(const it of g.items){
      const id=rowId(it.row);
      if(!id)continue;
      if(!areasById.has(id))areasById.set(id,[]);
      const list=areasById.get(id);
      if(!list.includes(g.area))list.push(g.area);
    }
  }
  return areasById;
}

function summarizeUpdate(snapshot,currentRowCount,browserRefreshed=false){
  const snap=snapshot&&typeof snapshot==='object'?snapshot:{};
  const snapRows=Array.isArray(snap.rows)?snap.rows:[];
  const raw=snap.runReport;
  let report;
  if(raw&&typeof raw==='object'&&raw.version===1){
    if(raw.baseline===true){
      report={
        mode:'diff',
        baseline:true,
        added:finiteNum(raw.added),
        removed:finiteNum(raw.removed),
        fulltextAdded:finiteNum(raw.fulltextAdded),
        total:finiteNum(raw.total)??snapRows.length
      };
    }else if(raw.baseline===false){
      report={
        mode:'baseline',
        baseline:false,
        added:null,
        removed:null,
        fulltextAdded:null,
        total:finiteNum(raw.total)??snapRows.length
      };
    }else{
      report={mode:'missing',baseline:false,added:null,removed:null,fulltextAdded:null,total:snapRows.length};
    }
  }else{
    report={mode:'missing',baseline:false,added:null,removed:null,fulltextAdded:null,total:snapRows.length};
  }

  const states=snap.states&&typeof snap.states==='object'?snap.states:{};
  const D=getD();
  const orderedKeys=[];
  const seen=new Set();
  for(const k of [...(D?.sourceOrder||[]),...Object.keys(states)]){
    if(!seen.has(k)&&Object.hasOwn(states,k)){seen.add(k);orderedKeys.push(k);}
  }
  const sources=orderedKeys.map(key=>{
    const s=states[key]||{};
    const state=s.state;
    const count=finiteNum(s.count);
    const examined=s.examined===undefined||s.examined===null?'—':String(s.examined);
    let bucket='unknown',label='待核';
    if(state==='failed'){bucket='failed';label='失败';}
    else if(state==='partial'){bucket='partial';label='部分返回';}
    else if(state==='ok'&&count===0){bucket='empty';label='成功但无保留结果';}
    else if(state==='ok'){bucket='ok';label='成功';}
    return {
      key,
      name:sourceName(key),
      state:safeText(state,'unknown'),
      bucket,
      label,
      count,
      examined,
      error:sanitizeErrorLabel(s.error,bucket),
      at:safeText(s.at,'')
    };
  });
  const counts={failed:0,partial:0,empty:0,ok:0,unknown:0};
  for(const s of sources)counts[s.bucket]++;
  return {
    updatedAt:safeText(snap.updatedAt,''),
    start:safeText(snap.start,''),
    end:safeText(snap.end,''),
    snapshotTotal:snapRows.length,
    browserRefreshed:!!browserRefreshed||(typeof currentRowCount==='number'&&currentRowCount!==snapRows.length),
    report,
    sources,
    counts
  };
}

function getLevelDistribution(items){
  const map=new Map();
  for(const it of items){
    const lv=finiteNum(it?.level);
    if(lv===null)continue;
    map.set(lv,(map.get(lv)||0)+1);
  }
  return [...map.entries()].sort((a,b)=>b[0]-a[0]).map(([level,count])=>({level,count}));
}

function computeWeekData(ctx){
  const D=getD(),T=getT();
  const today=D?.dateKey?D.dateKey():new Date().toISOString().slice(0,10);
  // Always compute the rolling 7-day window from today unless an explicit valid date is supplied; never silently fall back to snapshot.end.
  const end=(typeof ctx?.end==='string'&&(D?.iso?D.iso(ctx.end):/^\d{4}-\d{2}-\d{2}$/.test(ctx.end)))?ctx.end:today;
  const start=D?.shift?D.shift(end,-6):end;
  const rows=Array.isArray(ctx?.rows)?ctx.rows:(Array.isArray(ctx?.snapshot?.rows)?ctx.snapshot.rows:[]);
  if(!T||typeof T.week!=='function'){
    return {available:false,start,end,groups:normalizeGroups([]),overlap:new Map(),rows};
  }
  const groups=normalizeGroups(T.week(rows,end));
  return {available:true,start,end,groups,overlap:buildOverlapMap(groups),rows};
}

let cachedTracker=null;
let cachedTrackerOk=false;
let cachedTrackerFactory=null;
let storageListenerBound=false;

function invalidateTracker(){
  cachedTracker=null;
  cachedTrackerOk=false;
  cachedTrackerFactory=null;
}

function ensureStorageListener(){
  if(storageListenerBound||typeof window==='undefined'||typeof window.addEventListener!=='function')return;
  storageListenerBound=true;
  window.addEventListener('storage',e=>{
    const key=getT()?.STORAGE_KEY||'plantkit:topics:read:v1';
    if(!e||e.key===null||e.key===undefined||e.key===key){
      invalidateTracker();
      if(ui.dialog?.open){
        const tr=getTrackerSafe();
        ui.tracker=tr.tracker;
        ui.trackerOk=tr.available;
        renderDialog(true);
      }
    }
  });
}

function getTrackerSafe(){
  ensureStorageListener();
  const T=getT();
  const factory=T&&typeof T.createTracker==='function'?T.createTracker:null;
  if(cachedTracker&&cachedTrackerFactory===factory){
    return {tracker:cachedTracker,available:cachedTrackerOk};
  }
  if(factory){
    try{
      const tr=factory.call(T);
      if(tr&&typeof tr.isRead==='function'&&typeof tr.markRead==='function'&&typeof tr.markAll==='function'){
        cachedTracker=tr;
        cachedTrackerOk=true;
        cachedTrackerFactory=factory;
        return {tracker:tr,available:true};
      }
    }catch{}
  }
  cachedTracker={isRead:()=>false,markRead:()=>{},markAll:()=>{}};
  cachedTrackerOk=false;
  cachedTrackerFactory=factory;
  return {tracker:cachedTracker,available:false};
}

function unreadCount(ctx){
  const {available,groups}=computeWeekData(ctx);
  if(!available)return 0;
  const {tracker,available:trOk}=getTrackerSafe();
  if(!trOk)return 0;
  let total=0;
  for(const g of groups){
    for(const it of g.items){
      try{if(!tracker.isRead(g.area,it.row))total++;}catch{}
    }
  }
  return total;
}

// Persistent UI state across opens within the session.
const ui={
  activeArea:0,
  onlyUnread:false,
  levelFilter:null,
  selectedIds:new Set(),
  lastCtx:null,
  weekData:null,
  tracker:null,
  trackerOk:false,
  dialog:null,
  opener:null,
  feedback:'',
  updateOpen:null,
  srcDetailsOpen:false
};

function defaultUpdateOpen(){
  if(typeof matchMedia==='function'){
    try{return matchMedia('(min-width: 768px)').matches;}catch{}
  }
  return true;
}

function isFocusable(el){
  return !!(el&&el.isConnected&&!el.disabled&&typeof el.focus==='function'&&el.offsetParent!==null);
}

function captureFocusTarget(dlg){
  const ae=document.activeElement;
  if(!ae||!dlg.contains(ae))return null;
  if(ae.id)return {type:'id',value:ae.id};
  if(ae.dataset?.bArea!==undefined)return {type:'area',value:String(ae.dataset.bArea)};
  if(ae.dataset?.bLevel!==undefined)return {type:'level',value:String(ae.dataset.bLevel)};
  if(ae.dataset?.bExt!==undefined)return {type:'ext',id:String(ae.dataset.bExt),area:String(ae.dataset.bItemArea)};
  if(ae.dataset?.bDetail!==undefined)return {type:'detail',id:String(ae.dataset.bDetail),area:String(ae.dataset.bItemArea)};
  if(ae.dataset?.bSelect!==undefined)return {type:'select',value:String(ae.dataset.bSelect)};
  if(ae.matches?.('.briefing-update-details > summary'))return {type:'selector',value:'.briefing-update-details > summary'};
  if(ae.matches?.('.briefing-src-details > summary'))return {type:'selector',value:'.briefing-src-details > summary'};
  return null;
}

function resolveFocusTarget(dlg,target){
  if(!target)return null;
  if(typeof target==='string')return dlg.querySelector(target);
  if(target.type==='id')return dlg.querySelector('#'+(globalThis.CSS?.escape?CSS.escape(target.value):target.value.replace(/[^a-zA-Z0-9_-]/g,'\\$&')));
  if(target.type==='area')return [...dlg.querySelectorAll('[data-b-area]')].find(el=>el.dataset.bArea===target.value)||null;
  if(target.type==='level')return [...dlg.querySelectorAll('[data-b-level]')].find(el=>el.dataset.bLevel===target.value)||null;
  if(target.type==='ext')return [...dlg.querySelectorAll('a[data-b-ext]')].find(el=>el.dataset.bExt===target.id&&el.dataset.bItemArea===target.area)||null;
  if(target.type==='detail')return [...dlg.querySelectorAll('button[data-b-detail]')].find(el=>el.dataset.bDetail===target.id&&el.dataset.bItemArea===target.area)||null;
  if(target.type==='select')return [...dlg.querySelectorAll('input[data-b-select]')].find(el=>el.dataset.bSelect===target.value)||null;
  if(target.type==='selector')return dlg.querySelector(target.value);
  return null;
}

function restoreFocus(dlg,candidates){
  const fallbacks=[
    {type:'id',value:'bToggleUnread'},
    {type:'area',value:String(ui.activeArea)},
    {type:'id',value:'briefingClose'}
  ];
  for(const cand of [...candidates,...fallbacks]){
    const el=resolveFocusTarget(dlg,cand);
    if(isFocusable(el)){
      el.focus({preventScroll:true});
      return el;
    }
  }
  return null;
}

function isWelcomed(){
  try{return localStorage.getItem(WELCOME_KEY)==='1';}catch{return true;}
}
function setWelcomed(){
  try{localStorage.setItem(WELCOME_KEY,'1');}catch{}
}

function fallbackDownload(filename,content,mime='text/markdown;charset=utf-8'){
  const a=document.createElement('a');
  a.download=filename;
  a.href=URL.createObjectURL(new Blob([content],{type:mime}));
  document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href),5000);
}

function iconMarkup(name){
  if(typeof globalThis.icon==='function'){
    try{return globalThis.icon(name);}catch{}
  }
  const map={
    x:'<path d="M6 6l12 12M6 18 18 6"/>',
    download:'<path d="M12 3v12M7 10l5 5 5-5M4 15v4c0 1 .9 2 2 2h12a2 2 0 0 0 2-2v-4"/>',
    check:'<path d="m4 12 5 5L20 6"/>'
  };
  return `<svg class="ico" aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${map[name]||''}</svg>`;
}

function announce(msg){
  ui.feedback=msg||'';
  if(!ui.dialog)return;
  const el=ui.dialog.querySelector('#briefingStatusMsg');
  if(el)el.textContent=ui.feedback;
}

function isReadItem(area,row){
  if(!ui.trackerOk)return false;
  try{return !!ui.tracker.isRead(area,row);}catch{return false;}
}

function markItemRead(area,row){
  if(!ui.trackerOk)return;
  try{ui.tracker.markRead(area,row);}catch{}
  ui.lastCtx?.onUnreadChange?.();
}

function markAreaAllRead(area,items){
  if(!ui.trackerOk||!items.length)return;
  try{ui.tracker.markAll(area,items.map(it=>it.row));}catch{}
  ui.lastCtx?.onUnreadChange?.();
}

function ensureDialog(){
  if(ui.dialog&&ui.dialog.isConnected)return ui.dialog;
  const dlg=document.createElement('dialog');
  dlg.id='briefingDialog';
  dlg.className='briefing-dialog';
  dlg.setAttribute('aria-labelledby','briefingHeading');
  dlg.setAttribute('aria-modal','true');
  dlg.innerHTML=`<div class="briefing-shell">
    <header class="briefing-head">
      <div class="briefing-head-title">
        <h2 id="briefingHeading">专题周报</h2>
        <span id="briefingRange" class="briefing-range"></span>
      </div>
      <button type="button" id="briefingClose" class="briefing-close" aria-label="关闭专题周报">${iconMarkup('x')}</button>
    </header>
    <div id="briefingBody" class="briefing-body"></div>
    <footer id="briefingFoot" class="briefing-foot"></footer>
  </div>`;
  document.body.append(dlg);
  dlg.querySelector('#briefingClose').onclick=()=>dlg.close();
  dlg.addEventListener('click',e=>{if(e.target===dlg)dlg.close();});
  dlg.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&dlg.open){
      e.preventDefault();
      e.stopPropagation();
      dlg.close();
    }
  });
  dlg.addEventListener('close',()=>{
    const back=ui.opener;
    ui.opener=null;
    if(back&&back.isConnected&&typeof back.focus==='function'&&(!document.activeElement||document.activeElement===document.body||dlg.contains(document.activeElement))){
      back.focus({preventScroll:true});
    }
  });
  bindDialogEvents(dlg);
  ui.dialog=dlg;
  return dlg;
}

function bindDialogEvents(dlg){
  dlg.addEventListener('toggle',e=>{
    const t=e.target;
    if(t?.classList?.contains('briefing-update-details'))ui.updateOpen=!!t.open;
    else if(t?.classList?.contains('briefing-src-details'))ui.srcDetailsOpen=!!t.open;
  },true);

  dlg.addEventListener('click',e=>{
    const tab=e.target.closest('[data-b-area]');
    if(tab){
      const next=Number(tab.dataset.bArea);
      if(Number.isInteger(next)&&next!==ui.activeArea){
        ui.activeArea=next;
        ui.levelFilter=null;
        announce('');
        renderDialog(false,{type:'area',value:String(next)});
      }
      return;
    }
    const lvBtn=e.target.closest('[data-b-level]');
    if(lvBtn){
      const lv=Number(lvBtn.dataset.bLevel);
      ui.levelFilter=ui.levelFilter===lv?null:lv;
      renderDialog(false,{type:'level',value:String(lv)});
      return;
    }
    if(e.target.closest('#bWelcomeDismiss')){
      setWelcomed();
      renderDialog(true,[{type:'area',value:String(ui.activeArea)},{type:'id',value:'bToggleUnread'}]);
      return;
    }
    if(e.target.closest('#bToggleUnread')){
      ui.onlyUnread=!ui.onlyUnread;
      renderDialog(true,{type:'id',value:'bToggleUnread'});
      return;
    }
    if(e.target.closest('#bShowAll')){
      ui.onlyUnread=false;
      renderDialog(true,{type:'id',value:'bToggleUnread'});
      return;
    }
    if(e.target.closest('[data-b-action="clear-level"]')){
      ui.levelFilter=null;
      renderDialog(true,{type:'id',value:'bToggleUnread'});
      return;
    }
    if(e.target.closest('#bMarkAreaRead')){
      const group=ui.weekData?.groups?.find(g=>g.area===ui.activeArea);
      if(group&&group.items.length){
        markAreaAllRead(ui.activeArea,group.items);
        announce(`已将「${areasList()[ui.activeArea]||''}」全部标为已读`);
        renderDialog(true,[{type:'id',value:'bToggleUnread'},{type:'area',value:String(ui.activeArea)}]);
      }
      return;
    }
    const detailBtn=e.target.closest('[data-b-detail]');
    if(detailBtn){
      const area=Number(detailBtn.dataset.bItemArea);
      const id=detailBtn.dataset.bDetail;
      const item=findItem(area,id);
      if(!item)return;
      markItemRead(area,item.row);
      ui.opener=null;
      dlg.close();
      if(typeof ui.lastCtx?.openDetail==='function')ui.lastCtx.openDetail(item.row);
      else if(typeof globalThis.openReader==='function')globalThis.openReader(item.row);
      return;
    }
    const extLink=e.target.closest('a[data-b-ext]');
    if(extLink){
      const area=Number(extLink.dataset.bItemArea);
      const id=extLink.dataset.bExt;
      const item=findItem(area,id);
      if(item){
        markItemRead(area,item.row);
        setTimeout(()=>{
          if(dlg.open)renderDialog(true,[{type:'ext',id,area:String(area)},{type:'id',value:'bToggleUnread'}]);
        },0);
      }
      return;
    }
    if(e.target.closest('#bClearSel')){
      ui.selectedIds.clear();
      announce('已清空跨专题选择');
      renderDialog(true,[{type:'id',value:'bExportAll'},{type:'area',value:String(ui.activeArea)}]);
      return;
    }
    if(e.target.closest('#bExportSelected')){
      exportMarkdown(true);
      return;
    }
    if(e.target.closest('#bExportAll')){
      exportMarkdown(false);
      return;
    }
  });

  dlg.addEventListener('change',e=>{
    const cb=e.target.closest('input[data-b-select]');
    if(!cb)return;
    const id=cb.dataset.bSelect;
    if(cb.checked)ui.selectedIds.add(id);
    else ui.selectedIds.delete(id);
    announce(ui.selectedIds.size?`已选 ${ui.selectedIds.size} 篇（跨专题按唯一论文计）`:'');
    renderFooter();
    // Sync duplicate checkboxes when the same row is checked/unchecked.
    dlg.querySelectorAll('input[data-b-select]').forEach(el=>{
      if(el.dataset.bSelect===id)el.checked=cb.checked;
    });
  });

  dlg.addEventListener('keydown',e=>{
    const tab=e.target.closest('[data-b-area][role="tab"]');
    if(!tab)return;
    const areas=areasList();
    const cur=Number(tab.dataset.bArea);
    let target=null;
    if(e.key==='ArrowRight')target=(cur+1)%areas.length;
    else if(e.key==='ArrowLeft')target=(cur-1+areas.length)%areas.length;
    else if(e.key==='Home')target=0;
    else if(e.key==='End')target=areas.length-1;
    if(target===null)return;
    e.preventDefault();
    ui.activeArea=target;
    ui.levelFilter=null;
    renderDialog(false,{type:'area',value:String(target)});
  });
}

function findItem(area,id){
  const g=ui.weekData?.groups?.find(x=>x.area===area);
  return g?.items.find(it=>rowId(it.row)===id)||null;
}

function exportMarkdown(selectedOnly){
  const T=getT();
  const data=ui.weekData;
  if(!data?.available||!T||typeof T.markdown!=='function'){
    announce('当前无法导出 Markdown，请稍后重试。');
    return;
  }
  const groups=selectedOnly
    ?data.groups.map(g=>({area:g.area,items:g.items.filter(it=>ui.selectedIds.has(rowId(it.row)))})).filter(g=>g.items.length>0)
    :data.groups;
  const count=new Set(groups.flatMap(g=>g.items.map(it=>rowId(it.row)))).size;
  if(!count){
    announce(selectedOnly?'请先勾选至少 1 篇论文再导出。':'本周暂无可导出的专题论文。');
    return;
  }
  let md='';
  try{
    md=String(T.markdown(groups,data.end)??'');
  }catch{
    announce('导出组会 Markdown 失败，请检查专题数据。');
    return;
  }
  if(!md.trim()){
    announce('生成内容为空，已取消导出。');
    return;
  }
  const filename=selectedOnly
    ?`PlantKit-专题周报-已选${count}篇-${data.end}.md`
    :`PlantKit-专题周报-${data.end}.md`;
  const dl=typeof ui.lastCtx?.downloadText==='function'?ui.lastCtx.downloadText:fallbackDownload;
  dl(filename,md,'text/markdown;charset=utf-8');
  const msg=selectedOnly?`已导出选中 ${count} 篇的组会 Markdown`:`已导出本周 ${count} 篇专题周报 Markdown`;
  announce(msg);
  if(typeof globalThis.toast==='function')globalThis.toast(msg);
}

function renderUpdateHTML(summary,esc,weekData){
  const {report,sources,counts,updatedAt,start,end,snapshotTotal,browserRefreshed}=summary;
  const stale=!!(end&&weekData?.end&&end<weekData.end);
  const outOfWindow=!!(end&&weekData?.start&&end<weekData.start);
  const shortTime=updatedAt?stamp(updatedAt).replace(/^\d{4}\//,''):'未知时间';

  let kpi='';
  let briefTag='';
  if(report.mode==='diff'){
    const fmt=v=>v===null?'未知':`+${v}`;
    briefTag=report.added!==null?`新增 ${fmt(report.added)}`:'有更新对比';
    kpi=`<div class="briefing-kpis">
      <span class="briefing-kpi is-added">较上次新增 <b>${esc(fmt(report.added))}</b> 条</span>
      <span class="briefing-kpi is-ft">补充全文标记 <b>${esc(fmt(report.fulltextAdded))}</b> 条</span>
      ${report.removed!==null?`<span class="briefing-kpi">移出 <b>${esc(report.removed)}</b> 条</span>`:''}
      <span class="briefing-kpi">快照共 <b>${esc(report.total)}</b> 条</span>
    </div>`;
  }else if(report.mode==='baseline'){
    briefTag='首次基线';
    kpi=`<div class="briefing-update-note">首次基线快照（暂无上一版对比），当前共 <b>${esc(report.total)}</b> 条；较上次新增与补充全文标记暂不可计。</div>`;
  }else{
    briefTag='无对比报告';
    kpi=`<div class="briefing-update-note">当前快照未附带自动更新对比报告（兼容旧快照，共 <b>${esc(snapshotTotal)}</b> 条），无法计算较上次的新增与全文补全条数。</div>`;
  }

  const issueChips=[];
  if(counts.failed)issueChips.push(`<span class="briefing-sum-pill is-failed">${counts.failed} 失败</span>`);
  if(counts.partial)issueChips.push(`<span class="briefing-sum-pill is-partial">${counts.partial} 部分</span>`);
  if(counts.empty)issueChips.push(`<span class="briefing-sum-pill is-empty">${counts.empty} 无保留</span>`);
  if(!issueChips.length&&sources.length)issueChips.push(`<span class="briefing-sum-pill is-ok">来源正常</span>`);
  if(stale)issueChips.push(`<span class="briefing-sum-pill is-stale">${outOfWindow?'快照已过期':'快照截至'} ${esc(end)}</span>`);

  const issuePills=sources.filter(s=>s.bucket==='failed'||s.bucket==='partial'||s.bucket==='empty'||s.bucket==='unknown').map(s=>{
    const meta=s.bucket==='failed'?(s.error||'查询失败'):(s.count!==null?`${s.count}/${s.examined}`:'—')+(s.error?' · '+s.error:'');
    return `<span class="briefing-src-pill is-${esc(s.bucket)}"><i></i>${esc(s.name)}：${esc(s.label)}（${esc(meta)}）</span>`;
  }).join('');

  const detailRows=sources.map(s=>`<div class="briefing-src-row is-${esc(s.bucket)}">`+
    `<span class="briefing-src-name">${esc(s.name)}</span>`+
    `<span class="briefing-src-state">${esc(s.label)}</span>`+
    `<span class="briefing-src-num">${s.count!==null?esc(s.count)+' / '+esc(s.examined):'—'}</span>`+
    `<span class="briefing-src-err">${esc(s.error||'')}</span>`+
  `</div>`).join('');

  const statusLine=`失败 ${counts.failed} · 部分 ${counts.partial} · 成功无保留 ${counts.empty} · 成功 ${counts.ok}`;
  const coverNote=start&&end?` · 覆盖 ${start} 至 ${end}`:'';
  const staleNote=stale?`<div class="briefing-update-note is-stale">${outOfWindow?`当前快照仅覆盖至 <b>${esc(end)}</b>，早于近 7 天窗口（${esc(weekData.start)} 至 ${esc(weekData.end)}）。`:`当前快照截至 <b>${esc(end)}</b>，早于今日 ${esc(weekData.end)}；周报仍按今日近 7 天口径统计。`}</div>`:'';
  const refreshNote=browserRefreshed?'；当前列表另含手动刷新合并记录':'';
  const isOpen=ui.updateOpen===null?defaultUpdateOpen():!!ui.updateOpen;

  return `<details class="briefing-update briefing-update-details"${isOpen?' open':''} aria-label="最近一次自动更新摘要">
    <summary class="briefing-update-summary">
      <span class="briefing-update-sum-main">
        <strong>自动更新</strong>
        <span class="briefing-update-sum-time">${esc(shortTime)}</span>
        <span class="briefing-sum-brief">${esc(briefTag)}</span>
        ${issueChips.join('')}
      </span>
      <span class="briefing-update-toggle" aria-hidden="true">详情</span>
    </summary>
    <div class="briefing-update-body">
      <div class="briefing-update-head">
        <span>快照时间 ${esc(stamp(updatedAt))}${esc(coverNote)}</span>
      </div>
      ${staleNote}
      ${kpi}
      <div class="briefing-src-summary">
        <span class="briefing-src-counts">来源状态（${esc(statusLine)}）</span>
        ${issuePills?`<div class="briefing-src-pills">${issuePills}</div>`:''}
      </div>
      ${sources.length?`<details class="briefing-src-details"${ui.srcDetailsOpen?' open':''}>
        <summary>查看全部来源明细（${sources.length}）</summary>
        <div class="briefing-src-table">${detailRows}</div>
        <div class="briefing-src-hint">保留数 / 返回数，含跨库重复；“成功但无保留结果”不同于失败或部分返回。</div>
      </details>`:''}
      <p class="briefing-update-foot">统计取自自动更新快照，不含浏览器手动刷新${esc(refreshNote)}。</p>
    </div>
  </details>`;
}

function renderArticleHTML(item,area,overlap,esc){
  const D=getD();
  const r=item.row;
  const id=rowId(r);
  const digest=typeof ui.lastCtx?.digest==='function'?ui.lastCtx.digest(r):null;
  const title=digest?.titleZh||safeText(r.title,'未命名文献');
  const origTitle=digest?.titleZh?safeText(r.title,''):'';
  const source=typeof ui.lastCtx?.shortJournal==='function'
    ?ui.lastCtx.shortJournal(r.journalTitle||r.preprintServer||D?.sourceNames?.[r.sources?.[0]]||r.source||'')
    :safeText(r.journalTitle||r.preprintServer||r.source,'');
  const date=D?.dateOf?(D.dateOf(r,'updated')||D.dateOf(r)||safeText(r.pubYear,'')):safeText(r.firstPublicationDate||r.revisionDate||r.pubYear,'');
  const read=isReadItem(area,r);
  const checked=ui.selectedIds.has(id);
  const lv=finiteNum(item.level);
  const evList=Array.isArray(item.evidence)?item.evidence.filter(e=>e&&(e.term||e.where)):[];
  const url=safePaperUrl(r);
  const flags=D?.typesOf?D.typesOf(r).filter(f=>/撤稿|更正|关注声明|预印本|待发表/.test(f)):[];
  const areas=areasList();
  const otherAreas=(overlap.get(id)||[]).filter(a=>a!==area).map(a=>areas[a]).filter(Boolean);

  return `<article class="briefing-item area-${esc(area)}${read?' is-read':' is-unread'}">
    <div class="briefing-item-top">
      <label class="briefing-check" title="加入跨专题组会 Markdown 导出">
        <input type="checkbox" data-b-select="${esc(id)}" aria-label="选择导出：${esc(title)}" ${checked?'checked':''}>
      </label>
      <span class="briefing-read-dot" title="${read?'本专题已读':'本专题未读'}">${read?'已读':'未读'}</span>
      ${lv!==null?`<span class="briefing-lv${lv===3?' is-l3':''}" title="按题名与摘要关键词自动匹配分级，不代表科研质量">${esc(levelLabel(lv))}</span>`:''}
      ${source?`<b class="briefing-source" title="${esc(r.journalTitle||source)}">${esc(source)}</b>`:''}
      ${date?`<span class="briefing-date">${esc(date)}</span>`:''}
      ${flags.map(f=>`<em class="briefing-flag">${esc(f)}</em>`).join('')}
      ${otherAreas.length?`<span class="briefing-cross" title="同篇论文也出现在其他专题，已读状态各自独立">亦见：${esc(otherAreas.join('、'))}</span>`:''}
    </div>
    <button type="button" class="briefing-title" data-b-detail="${esc(id)}" data-b-item-area="${esc(area)}">${esc(title)}</button>
    ${origTitle?`<div class="briefing-orig">${esc(origTitle)}</div>`:''}
    <div class="briefing-item-actions">
      ${evList.length?`<details class="briefing-ev">
        <summary>命中依据（${evList.length}）</summary>
        <ul class="briefing-ev-list">${evList.map(ev=>`<li><span class="briefing-ev-where">${esc(whereLabel(ev.where))}</span><span class="briefing-ev-term">${esc(safeText(ev.term,''))}</span></li>`).join('')}</ul>
      </details>`:`<span class="briefing-ev-empty">暂无命中依据明细</span>`}
      <div class="briefing-item-links">
        <button type="button" class="link briefing-action-link" data-b-detail="${esc(id)}" data-b-item-area="${esc(area)}">站内详情</button>
        ${url?`<a class="link briefing-action-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer" data-b-ext="${esc(id)}" data-b-item-area="${esc(area)}">原文 ↗</a>`:''}
      </div>
    </div>
  </article>`;
}

function renderFooter(){
  if(!ui.dialog)return;
  const foot=ui.dialog.querySelector('#briefingFoot');
  const esc=typeof globalThis.esc==='function'?globalThis.esc:defaultEsc;
  const n=ui.selectedIds.size;
  const data=ui.weekData;
  const allUnique=data?new Set(data.groups.flatMap(g=>g.items.map(it=>rowId(it.row)))).size:0;
  const canExport=!!(data?.available&&typeof getT()?.markdown==='function');
  let multiSelected=0;
  if(data&&n){
    for(const id of ui.selectedIds){
      if((data.overlap.get(id)||[]).length>1)multiSelected++;
    }
  }
  foot.innerHTML=`<div class="briefing-foot-left">
      <span class="briefing-sel-count">跨专题已选 <b>${n}</b> 篇${multiSelected?`（${multiSelected} 篇跨方向）`:''}</span>
      <button type="button" class="link" id="bClearSel" ${n?'':'disabled'}>清空选择</button>
      <span id="briefingStatusMsg" class="briefing-status-msg" role="status" aria-live="polite">${esc(ui.feedback)}</span>
    </div>
    <div class="briefing-foot-actions">
      <button type="button" class="ghost briefing-btn" id="bExportAll" ${canExport&&allUnique?'':'disabled'}>${iconMarkup('download')}导出本周全部 (.md)</button>
      <button type="button" class="primary briefing-btn" id="bExportSelected" ${canExport&&n?'':'disabled'}>${iconMarkup('download')}导出选中 (.md)${n?` (${n})`:''}</button>
    </div>`;
}

function renderDialog(preserveScroll=false,focusTarget=null){
  const dlg=ui.dialog;
  if(!dlg)return;
  const body=dlg.querySelector('#briefingBody');
  const prevScroll=preserveScroll?body.scrollTop:0;
  const prevFocus=captureFocusTarget(dlg);
  const esc=typeof globalThis.esc==='function'?globalThis.esc:defaultEsc;
  const ctx=ui.lastCtx||{};
  const data=ui.weekData;
  const areas=areasList();
  if(!areas[ui.activeArea])ui.activeArea=0;

  const rangeEl=dlg.querySelector('#briefingRange');
  const snap=ctx.snapshot||{};
  const snapCoverWarn=snap.end&&data.end&&snap.end<data.end?` · 快照截至 ${snap.end}`:'';
  rangeEl.textContent=`近 7 天发表/修订 · ${data.start} 至 ${data.end}${snapCoverWarn}`;

  const updateSummary=summarizeUpdate(snap,data.rows.length,!!ctx.browserRefreshed);
  const updateHTML=renderUpdateHTML(updateSummary,esc,data);

  if(!data.available){
    body.innerHTML=`${updateHTML}<div class="briefing-empty"><h3>专题周报暂不可用</h3><p>周报数据尚未加载完成，请刷新页面或使用完整构建版本打开。</p></div>`;
    renderFooter();
    if(dlg.open)restoreFocus(dlg,[...(Array.isArray(focusTarget)?focusTarget:focusTarget?[focusTarget]:[]),prevFocus]);
    return;
  }

  const totalAll=data.groups.reduce((s,g)=>s+g.items.length,0);
  const tabsHTML=data.groups.map(g=>{
    const total=g.items.length;
    const unread=g.items.filter(it=>!isReadItem(g.area,it.row)).length;
    const selected=g.area===ui.activeArea;
    return `<button type="button" role="tab" class="briefing-tab area-${esc(g.area)}" data-b-area="${esc(g.area)}" aria-selected="${selected}" tabindex="${selected?0:-1}">
      <i class="briefing-dot" aria-hidden="true"></i>
      <span class="briefing-tab-name">${esc(areas[g.area]||'方向 '+g.area)}</span>
      <span class="briefing-tab-counts">
        <em class="briefing-unread${unread?'':' is-zero'}">${unread?`${unread} 未读`:'0 未读'}</em>
        <span class="briefing-total">/ ${total}</span>
      </span>
    </button>`;
  }).join('');

  const activeGroup=data.groups.find(g=>g.area===ui.activeArea)||{area:ui.activeArea,items:[]};
  const activeUnread=activeGroup.items.filter(it=>!isReadItem(ui.activeArea,it.row)).length;
  const dist=getLevelDistribution(activeGroup.items);
  const maxDist=Math.max(1,...dist.map(d=>d.count));
  const distHTML=dist.length
    ?dist.map(d=>{
      const pct=Math.round((d.count/maxDist)*100);
      const on=ui.levelFilter===d.level;
      const lb=levelLabel(d.level);
      return `<button type="button" class="briefing-bar${on?' is-on':''}" data-b-level="${esc(d.level)}" aria-pressed="${on}" aria-label="筛选${esc(lb)}，共 ${esc(d.count)} 篇">
        <span class="briefing-bar-label">${esc(lb)}</span>
        <span class="briefing-bar-track"><span class="briefing-bar-fill" style="width:${pct}%"></span></span>
        <span class="briefing-bar-count">${esc(d.count)}</span>
      </button>`;
    }).join('')
    :`<div class="briefing-dist-empty">当前方向暂无分布数据</div>`;

  let shown=activeGroup.items;
  if(ui.onlyUnread)shown=shown.filter(it=>!isReadItem(ui.activeArea,it.row));
  if(ui.levelFilter!==null)shown=shown.filter(it=>it.level===ui.levelFilter);

  const welcomeHTML=!isWelcomed()?`<div class="briefing-welcome">
    <span><strong>首次使用：</strong>点击题名进站内详情或点“原文”跳转出版商，仅将当前方向标为已读；记录保存在当前浏览器。</span>
    <button type="button" class="link" id="bWelcomeDismiss">知道了</button>
  </div>`:'';

  let listHTML='';
  if(!totalAll){
    listHTML=`<div class="briefing-empty">
      <h3>近 7 天暂无命中专题的论文</h3>
      <p>当前窗口内暂无高相关或相关记录。${snap.start&&snap.end?`快照覆盖 ${esc(snap.start)} 至 ${esc(snap.end)}，`:''}可在主工作台扩大时间范围或查看上方来源状态。</p>
    </div>`;
  }else if(!activeGroup.items.length){
    listHTML=`<div class="briefing-empty">
      <h3>「${esc(areas[ui.activeArea]||'')}」近 7 天暂无命中</h3>
      <p>当前专题下暂无高相关或相关记录，可切换其他方向查看。</p>
    </div>`;
  }else if(!shown.length){
    if(ui.levelFilter!==null&&ui.onlyUnread){
      listHTML=`<div class="briefing-empty"><h3>当前筛选下暂无未读论文</h3><p><button type="button" class="link" id="bShowAll">取消只看未读</button> · <button type="button" class="link" data-b-action="clear-level">清除分级筛选</button></p></div>`;
    }else if(ui.onlyUnread){
      listHTML=`<div class="briefing-empty"><h3>本方向已全部标为已读</h3><p><button type="button" class="link" id="bShowAll">显示本方向全部 ${activeGroup.items.length} 篇</button></p></div>`;
    }else{
      listHTML=`<div class="briefing-empty"><h3>该分级下暂无记录</h3><p><button type="button" class="link" data-b-action="clear-level">清除分级筛选</button></p></div>`;
    }
  }else{
    listHTML=`<div class="briefing-list">${shown.map(it=>renderArticleHTML(it,ui.activeArea,data.overlap,esc)).join('')}</div>`;
  }

  body.innerHTML=`
    ${updateHTML}
    ${welcomeHTML}
    <p class="briefing-overlap-hint">同文可能跨方向出现，已读状态按方向独立计算。</p>
    <div class="briefing-controls">
      <div class="briefing-tabs" role="tablist" aria-label="切换研究方向">${tabsHTML}</div>
      <div class="briefing-dist" aria-label="匹配分级分布">
        <div class="briefing-dist-head">
          <span>匹配分级分布</span>
          <small>关键词自动分级，非科研质量</small>
        </div>
        <div class="briefing-bars">${distHTML}</div>
      </div>
    </div>
    <div class="briefing-toolbar">
      <div class="briefing-toolbar-left">
        <button type="button" class="briefing-toggle${ui.onlyUnread?' is-on':''}" id="bToggleUnread" aria-pressed="${ui.onlyUnread}">只看未读</button>
        ${ui.levelFilter!==null?`<button type="button" class="briefing-filter-chip" data-b-action="clear-level" aria-label="清除分级筛选：${esc(levelLabel(ui.levelFilter))}">${esc(levelLabel(ui.levelFilter))} ×</button>`:''}
        <span class="briefing-showing">显示 ${shown.length} / ${activeGroup.items.length} 篇</span>
      </div>
      <button type="button" class="link briefing-mark-all" id="bMarkAreaRead" ${ui.trackerOk&&activeUnread?'':'disabled'}>${iconMarkup('check')}本方向全部已读${activeUnread?` (${activeUnread})`:''}</button>
    </div>
    ${!ui.trackerOk?`<div class="briefing-update-note" style="margin-bottom:8px">阅读状态暂无法保存，仍可正常浏览与导出。</div>`:''}
    ${listHTML}`;

  renderFooter();
  if(preserveScroll)body.scrollTop=prevScroll;
  if(dlg.open){
    const preferred=Array.isArray(focusTarget)?focusTarget:(focusTarget?[focusTarget]:[]);
    restoreFocus(dlg,[...preferred,prevFocus]);
  }
}

function open(ctx={}){
  ui.lastCtx=ctx;
  ui.opener=ctx.triggerEl||document.activeElement;
  ui.weekData=computeWeekData(ctx);
  ui.updateOpen=defaultUpdateOpen();
  ui.srcDetailsOpen=false;
  const tr=getTrackerSafe();
  ui.tracker=tr.tracker;
  ui.trackerOk=tr.available;
  // Prune any selected IDs that are no longer in the current 7-day window.
  const validIds=new Set(ui.weekData.groups.flatMap(g=>g.items.map(it=>rowId(it.row))));
  for(const id of [...ui.selectedIds])if(!validIds.has(id))ui.selectedIds.delete(id);
  ui.feedback='';

  const dlg=ensureDialog();
  renderDialog(false);
  if(!dlg.open)dlg.showModal();
  dlg.querySelector('#briefingBody').scrollTop=0;
  restoreFocus(dlg,[{type:'area',value:String(ui.activeArea)}]);
}

globalThis.PlantBriefing={
  open,
  unreadCount,
  summarizeUpdate,
  sanitizeErrorLabel,
  getLevelDistribution,
  safeHttpUrl,
  safePaperUrl,
  whereLabel,
  levelLabel
};
})();
