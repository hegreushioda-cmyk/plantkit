
const labPapers=[
  {...topics[1].sample,caption:'拟南芥免疫受体如何识别 SCREW 小肽',area:1,journalTitle:'Nature Plants'},
  {...topics[0].sample,caption:'NSP1 与 NSP2 如何共同调控豆科植物结瘤',area:0,journalTitle:'The Plant Cell'},
  {...topics[2].sample,caption:'SPINDLY 的结构与底物识别机制',pmcid:'PMC9715652',isOpenAccess:'Y',area:2,journalTitle:'Nature Communications'},
  {title:'Mechanistic study of SCOOPs recognition by MIK2–BAK1 complex reveals the role of N-glycans in plant ligand–receptor–coreceptor complex formation.',
   authorString:'Wu H, Wan L, Liu Z, Jian Y, Zhang C, Mao X, Wang Z, Wang Q, Hu Y, Xiong L, Xia Z, Xue J, Li S, He P, Shan L, Xu S.',journalTitle:'Nature Plants',pubYear:'2024',doi:'10.1038/s41477-024-01836-3',pmid:'39511418',pmcid:'PMC11649560',isOpenAccess:'Y',area:1,caption:'MIK2–BAK1 如何识别 SCOOP 小肽'}
];
const deskMode={page:'home',feed:'latest',lookup:null,library:null,reader:null};
const sessionPages=new Map(), readers=new Map(), pageScroll=new Map();
const pageID=key=>({saved:'papers',structure:'protein'})[key]||key;
const paperKey=r=>String(r.pmid||r.doi||r.id||r.title);
let lastRecords=[];
const recordsKey='plantkit:read:v1';
try{
  lastRecords=JSON.parse(localStorage.getItem(recordsKey)||'[]').slice(0,8)
    .filter(r=>r&&typeof r.title==='string'&&(r.doi||r.pmid||r.id));
}catch{}
function remember(r){
  const pick=['title','pmid','pmcid','doi','pubYear','firstPublicationDate','authorString','journalTitle','id','source','isOpenAccess'];
  const row=Object.fromEntries(pick.map(k=>[k,r[k]]));
  row.journalTitle ||=r.journalInfo?.journal?.title;
  lastRecords=[row,...lastRecords.filter(v=>paperKey(v)!==paperKey(r))].slice(0,8);
  try{localStorage.setItem(recordsKey,JSON.stringify(lastRecords))}catch{}
}
function clearReadingHistory(){
  lastRecords=[];try{localStorage.removeItem(recordsKey)}catch{}
  drawFeed();
}
function paperRow(r,index,mode){
  const lib=readingList.get(r);
  const open=r.isOpenAccess==='Y',note=lib?.reader?.conclusion||lib?.note||lib?.evidence?.[0]?.comment||lib?.reader?.question||lib?.reader?.questions||lib?.evidence?.[0]?.quote;
  return `<article class="entry">
   <div class="entry-meta">
    <b>${esc(r.journalTitle||(preprint(r)?'Europe PMC':'学术文献'))}</b><span>${esc(r.firstPublicationDate||r.pubYear||'')}</span>
    ${preprint(r)?'<em class="lit-preprint">预印本</em>':''}
    ${open?'<em>开放获取</em>':''}
    ${lib?`<span>${({unread:'待读',reading:'在读',done:'已读'})[lib.status]}</span>`:''}
   </div>
   <button class="entry-title" data-read="${index}" data-group="${mode}">${esc(r.caption||r.title)}</button>
   <p>${esc((mode==='notes'&&note)||(r.caption?r.title:r.authorString))}</p>
   <button class="pin" data-pin="${index}" data-group="${mode}" aria-pressed="${!!lib}" title="${lib?'从我的文献移除':'加入我的文献'}" aria-label="${lib?'取消收藏':'收藏'} ${esc(r.title)}">${icon('bookmark')}</button>
   </article>`;
}
const lists={};
function drawFeed(){frontier.draw()}
function libraryUpdate(){
  const saved=readingList.all();
  $('#savedNum').textContent=saved.length;
  $('#savedNum').hidden=!saved.length;
  const rows=saved.filter(r=>r.note||r.evidence?.length||Object.values(r.reader||{}).some(Boolean));
  lists.notes=rows;
  const notesExport=$('#notesExportMd');
  if(notesExport)notesExport.hidden=!rows.length;
  $('#notesFeed').innerHTML=rows.map((r,i)=>paperRow(r,i,'notes')).join('')||
    '<div class="nothing">在论文速览里写下结论、图号或疑问，就能在这里按文献回顾。<button class="link" data-page="papers">去读文献</button></div>';
  const active=saved.filter(r=>r.status==='reading');
  lists.resume=active.length?active.slice(0,3):[labPapers[2]];
  $('#readingDesk').innerHTML=`<h3>${active.length?'继续阅读':'试读开放论文'}</h3>${lists.resume.map((r,i)=>`<button data-read="${i}" data-group="resume">${icon('book')}<span>${esc(r.caption||r.title)}</span></button>`).join('')}`;
  for(const pin of $$('#featured .pin')){
    const r=lists.featured[pin.dataset.pin],saved=readingList.has(r);
    pin.setAttribute('aria-pressed',saved);
    pin.setAttribute('aria-label',(saved?'取消收藏 ':'收藏 ')+r.title);
  }
}
window.addEventListener('readingchange',libraryUpdate);
const shortcuts=[
  ['uniprot','蛋白查询','protein'],['structure','结构速查','structure'],
  ['pubmed','PubMed'],['pdb','PDB'],['tair','TAIR'],['molstar','Mol*']
];
$('#shortcuts').innerHTML=shortcuts.map(([id,name,route])=>{
  const body=`<i class="mark">${toolMarks[id]}</i><span>${name}</span>`;
  return route?`<button data-page="${route}">${body}</button>`:
  `<a href="${find(id).url}" target="_blank" data-out="${id}" rel="noopener noreferrer" title="新标签页打开 ${name}">${body}</a>`;
}).join('');
$('#blank').onclick=()=>$('#template').click();
$('#notesExportMd').onclick=()=>{
  const rows=lists.notes||[];
  if(!rows.length)return;
  frontier.downloadText(`PlantKit-笔记-${PlantDiscovery.dateKey()}.md`,PlantStudio.exportNotesMarkdown(rows,frontier.getValidDigestsMap(rows),readingList.all()),'text/markdown;charset=utf-8');
  toast('已导出文献笔记');
};
$('#scopeLab').onchange=()=>{$('#corpus').value=$('#scopeLab').checked?'lab':'all'};
$('#corpus').onchange=()=>{$('#scopeLab').checked=$('#corpus').value==='lab'};
function runLiterature(options){
  navigate('papers',{...options,run:true});
}
$('#mainSearch').onsubmit=e=>{
  e.preventDefault();const q=$('#keywords').value.trim(),scope=$('#scopeLab').checked;
  navigate('papers',{q,scope,run:!!(q||scope)});
};
$('#moreLab').onclick=()=>deskMode.feed==='history'?navigate('saved'):runLiterature({scope:deskMode.feed==='lab',sort:'date'});
window.plantSearch=(kind,q='')=>{
  if(kind==='paper')runLiterature({q});
  else navigate(kind,{q,run:!!q});
};
const searchEndpoints=[
  ['PubMed','https://pubmed.ncbi.nlm.nih.gov/?term='],
  ['UniProt','https://www.uniprot.org/uniprotkb?query='],
  ['NCBI Gene','https://www.ncbi.nlm.nih.gov/gene/?term=']
];
$('#relay').innerHTML=`<div class="targetbar">
 <span>跨库检索</span><input id="cross" placeholder="输入基因名或关键词，如 BAK1" aria-label="跨库查询的关键词" maxlength="250">
 <div class="row" id="engines"></div>
</div>`;
function renderTargets(){
  const q=$('#cross').value.trim();
  $('#engines').innerHTML=`<button class="link" data-engine="paper">站内文献</button><button class="link" data-engine="protein">站内蛋白</button>`+
    searchEndpoints.map(([label,url])=>`<a target="_blank" class="link" rel="noopener noreferrer" href="${esc(q?url+encodeURIComponent(q):new URL(url).origin+new URL(url).pathname)}">${label}${icon('windows')}</a>`).join('');
}
$('#cross').oninput=renderTargets;
$('#toggleRelay').onclick=()=>{
  const box=$('#relay');
  box.hidden=!box.hidden;
  $('#toggleRelay').setAttribute('aria-expanded',String(!box.hidden));
  if(!box.hidden)$('#cross').focus();
};
$('#cross').onkeydown=e=>{if(e.key==='Enter')plantSearch('paper',e.target.value.trim())};
renderTargets();
function markNavigation(page){
  const selected=({structure:'protein',manual:'tools'})[page]||page;
  $$('.site-head button[data-page]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.page===selected));
}
const names={home:'植物分子文献与研究工具',papers:'文献检索',saved:'我的文献',tools:'工具库',manual:'工具手册',notes:'研究笔记',structure:'结构速查',protein:'蛋白与结构',reader:'论文速览'};
const pageHashes={papers:'#papers',home:'#home',saved:'#saved',tools:'#tools',manual:'#manual',notes:'#notes',structure:'#structure',protein:'#protein',reader:'#read'};
const guideView=PlantManual.mount($('#manualPage'),{embedded:true});
function openGuide(key){
  const fromTools=deskMode.page==='tools';
  const prior=activeState && sessionPages.get(activeState.id);
  const origin=fromTools?{top:window.scrollY,focus:key}:deskMode.page==='manual'?prior?.origin:null;
  if(fromTools&&prior)prior.focus=key;
  navigate('manual',{guide:PlantManual.validKey(key),origin});
}
let activeState,serial=0;
if('scrollRestoration' in history)history.scrollRestoration='manual';
function showPage(state,restore=false){
  const {page,id}=state, opts=sessionPages.get(id)||{};
  if(deskMode.page==='manual'&&page!=='manual')guideView.leave();
  if(deskMode.page==='reader'){
    deskMode.reader?.();deskMode.reader=null;$('#readerPage').replaceChildren();
  }
  activeState=state;deskMode.page=page;
  for(const node of $$('.pane'))node.hidden=node.id!==pageID(page)+'Page';
  markNavigation(page);
  document.title=names[page]+' · 植研集 PlantKit';
  $('#count').hidden=page!=='tools';
  $('#footCopy').hidden=page==='tools';
  if(page==='home')drawFeed();else clearInspector();
  if(page==='papers'||page==='saved'){
    if(!deskMode.library||(!restore&&opts.run)||(restore&&opts.run&&deskMode.libraryId!==id)){
      deskMode.library?.();$('#papersPage').replaceChildren();
      deskMode.library=window.mountLiterature($('#papersPage'),{...opts,saved:page==='saved'})||(()=>{});
      deskMode.libraryId=id;
    }else {
      window.changeLiteratureTab?.(page==='saved');
      if(page==='papers')deskMode.libraryId=id;
    }
  }
  if(page==='tools'){render()}
  if(page==='manual')guideView.show(opts.guide||'');
  if(page==='notes'&&!$('#notebook').childElementCount)window.openNotes($('#notebook'));
  if(['structure','protein'].includes(page)&&(!deskMode.lookup||deskMode.lookupPage!==page||opts.run&&deskMode.lookupId!==id)){
    deskMode.lookup?.();$('#proteinPage').replaceChildren();
    deskMode.lookup=window.mountLookup($('#proteinPage'),{...opts,mode:page})||(()=>{});
    deskMode.lookupId=id;deskMode.lookupPage=page;
  }
  if(page==='reader'){
    const rec=readers.get(id);
    if(rec)deskMode.reader=window.mountReader($('#readerPage'),rec,()=>history.back());
  }
  const top=restore?pageScroll.get(id)||0:opts.top||0;
  if(page==='tools'&&opts.focus!==undefined){
    const target=$$('[data-guide]',$('#toolsPage')).find(b=>b.dataset.guide===opts.focus);
    target?.focus({preventScroll:true});
  }
  window.scrollTo(0,top);
  requestAnimationFrame(()=>{if(activeState===state)window.scrollTo(0,top)});
}
function snapshot(){if(activeState)pageScroll.set(activeState.id,window.scrollY)}
function navigate(page,opts={},replace=false){
  if(!Object.hasOwn(names,page))return;
  snapshot();
  const state={id:++serial,page};
  sessionPages.set(state.id,opts);
  if(opts.record)readers.set(state.id,opts.record);
  const op=replace?'replaceState':'pushState';
  // Fragments work both on the hosted site and when the file is opened directly.
  const suffix=opts.guide?'/'+opts.guide:opts.record?.pmid?'='+encodeURIComponent(opts.record.pmid):opts.shared?'?'+opts.shared:'';
  history[op](state,'',pageHashes[page]+suffix);
  showPage(state);
}
window.literatureTab=saved=>{
  const current=saved?'saved':'papers';
  if(!activeState||!['papers','saved'].includes(deskMode.page)||deskMode.page===current)return;
  deskMode.page=activeState.page=current;
  history.replaceState(activeState,'',pageHashes[current]);markNavigation(current);
  document.title=names[current]+' · 植研集 PlantKit';
};
window.openReader=record=>{remember(record);navigate('reader',{record})};
window.addEventListener('popstate',e=>{
  snapshot();
  if(e.state&&sessionPages.has(e.state.id))showPage(e.state,true);
  else fromURL();
});
function fromURL(){
  const hash=location.hash.slice(1),pmid=hash.match(/^read=(\d{5,9})$/)?.[1];
  if(!hash&&document.body.dataset.start==='tools'){navigate('tools',{},true);return}
  if(hash.startsWith('manual/')){navigate('manual',{guide:PlantManual.validKey(hash.slice(7))},true);return}
  if(hash.startsWith('papers?')){navigate('papers',{shared:hash.slice(7),run:true},true);return}
  if(pmid){
    const target=frontier.lookup({pmid})||labPapers.find(r=>r.pmid===pmid)||readingList.all().find(r=>r.pmid===pmid);
    if(target){navigate('home',{},true);openReader(target);}
    else navigate('papers',{q:pmid,run:true},true);
  }else navigate(Object.hasOwn(names,hash)&&hash!=='reader'?hash:'home',{},true);
}
const wide=matchMedia('(min-width:1120px)'),phone=matchMedia('(max-width:767px)');
let selectedKey,inspected,disposeInspector;
const inspector=$('#homeInspector');
function clearInspector(){
  disposeInspector?.();
  disposeInspector=inspected=null;
  inspector.replaceChildren();
}
function syncInspector(reset=false){
  if(reset)selectedKey=null;
  if(!wide.matches||deskMode.page!=='home'){
    clearInspector();
    $('#featured .is-active')?.classList.remove('is-active');
    $('#featured [aria-current=true]')?.removeAttribute('aria-current');
    return;
  }
  const index=Math.max(0,lists.featured.findIndex(r=>paperKey(r)===selectedKey));
  const r=lists.featured[index];
  $$('#featured .entry').forEach((el,i)=>{
    el.classList.toggle('is-active',i===index);
    $('.entry-title',el).setAttribute('aria-current',i===index);
  });
  if(inspected===r&&r)return;
  clearInspector();
  inspector.scrollTop=0;
  if(!r){
    inspector.innerHTML='<div class="nothing">当前列表为空，切换板块或调整日期后可在此速览论文。</div>';
    return;
  }
  inspected=r;
  selectedKey=paperKey(r);
  disposeInspector=mountReader(inspector,r,null,true);
}
window.inspectPaper=r=>{
  if(!r)return;
  if(!wide.matches||deskMode.page!=='home')return openReader(r);
  selectedKey=paperKey(r);
  frontier.markSeen(frontier.lookup(r)||r);
  remember(r);
  clearInspector();
  inspector.scrollTop=0;
  inspected=r;
  $$('#featured .entry').forEach(el=>{
    const hit=paperKey(lists.featured[+$('.entry-title',el)?.dataset.read]||{})===selectedKey;
    el.classList.toggle('is-active',hit);
    $('.entry-title',el)?.setAttribute('aria-current',hit);
  });
  disposeInspector=mountReader(inspector,r,null,true);
};
function selectPaper(index,keyboard=false){
  const r=lists.featured[index];
  if(!r)return;
  if(!wide.matches)return openReader(r);
  selectedKey=paperKey(r);
  frontier.markSeen(frontier.lookup(r)||r);
  remember(r);
  const card=$$('#featured .entry')[index];
  $('.new-paper',card)?.remove();
  frontier.visitStatus();
  syncInspector();
  if(keyboard){
    if(document.activeElement.closest('#featured .entry-title'))$('.entry-title',card).focus({preventScroll:true});
    card.scrollIntoView({block:'nearest'});
  }
}
const fullHint=$('#keywords').placeholder;
function sizeDrawer(){
  $('#keywords').placeholder=phone.matches?'关键词、DOI 或 PMID':fullHint;
  $('#railDrawer').open=!phone.matches;
  $('#channels').setAttribute('aria-orientation',phone.matches?'horizontal':'vertical');
}
sizeDrawer();
phone.addEventListener('change',sizeDrawer);
wide.addEventListener('change',()=>syncInspector());
$('#featured').addEventListener('click',e=>{
  if(e.target.closest('a,button,input,label')||getSelection().toString())return;
  const title=e.target.closest('.entry')?.querySelector('.entry-title');
  if(title)selectPaper(+title.dataset.read);
});
document.addEventListener('click',e=>{
  const b=e.target.closest('a,button');
  if(!b)return;
  const d=b.dataset;
  if(d.guide!==undefined){
    if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||e.button!==0)return;
    e.preventDefault();openGuide(d.guide);return;
  }
  if(d.guideBack!==undefined){
    e.preventDefault();
    navigate('tools',sessionPages.get(activeState.id)?.origin||{});
    return;
  }
  if(d.guideUse){
    visit(d.guideUse);
    if(!b.href)navigate(d.guideUse==='paper'?'papers':d.guideUse);
    return;
  }
  if(d.page){e.preventDefault();navigate(d.page)}
  if(d.pdb){e.preventDefault();e.stopPropagation();plantSearch('structure',d.pdb);return}
  if(d.uniprot){e.preventDefault();e.stopPropagation();plantSearch('protein',d.uniprot);return}
  if(d.area)runLiterature({topic:Number(d.area),scope:$('#scopeLab').checked});
  if(d.search)runLiterature({q:d.search,scope:$('#scopeLab').checked});
  if(d.engine)plantSearch(d.engine,$('#cross').value.trim());
  if(d.feed)frontier.select(d.feed)
  if(d.out)visit(d.out);
  if(d.group&&lists[d.group]){
    if(d.read!==undefined){if(d.group==='featured')selectPaper(+d.read);else openReader(lists[d.group][+d.read])}
    if(d.pin!==undefined)readingList.toggle(lists[d.group][+d.pin]);
  }
});
document.addEventListener('keydown',e=>{
  if(dialog.open||e.ctrlKey||e.altKey||e.metaKey||e.isComposing||e.target.closest('input,select,textarea,dialog,[contenteditable]')||deskMode.page!=='home')return;
  if(e.key==='/'){e.preventDefault();$('#keywords').focus();return}
  const step={j:1,ArrowDown:1,k:-1,ArrowUp:-1}[e.key];
  if(!step||!wide.matches||!inspected)return;
  e.preventDefault();
  selectPaper(lists.featured.indexOf(inspected)+step,true);
});
render();libraryUpdate();fromURL();
