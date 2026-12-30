const $ = (s,root=document) => root.querySelector(s);
const $$ = (s,root=document) => [...root.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const symbols = {
  sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/>',
  radio:'<circle cx="12" cy="12" r="2"/><path d="M8 8a6 6 0 0 0 0 8m8-8a6 6 0 0 1 0 8M5 5a10 10 0 0 0 0 14m14-14a10 10 0 0 1 0 14"/>',
  people:'<circle cx="9" cy="8" r="3"/><path d="M3 21v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3m1-16a3 3 0 0 1 0 6m1 3a4 4 0 0 1 4 4v3"/>',
  tune:'<path d="M4 7h7m4 0h5M4 17h3m4 0h9"/><circle cx="13" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  arrow:'<path d="M4 12h15m-6-6 6 6-6 6"/>',
  external:'<path d="M13 4h7v7m0-7-9 9m-2-8H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-4"/>',
  layers:'<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/>',
  refresh:'<path d="M3 10a9 9 0 0 1 15-5l3 3m0-6v6h-6M21 14a9 9 0 0 1-15 5l-3-3m0 6v-6h6"/>',
  expand:'<path d="M9 4H4v5M15 4h5v5M4 15v5h5m11-5v5h-5"/>',
  calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18M8 15h4"/>',
  pulse:'<path d="M2 12h5l3-9 4 18 3-9h5"/>',
  lab:'<path d="M8 3h8m-6 0v7L4 19q-1 2 1 2h14q2 0 1-2l-6-9V3M7 15h10"/>',
  spark:'<path d="M10 3Q10 12 2 13q8 1 8 9 1-8 9-9-8-1-9-10ZM19 2v6m-3-3h6"/>',
  bookmark:'<path d="M6 4.8C6 3.7 6.8 3 8 3h8c1.2 0 2 .7 2 1.8V21l-6-4-6 4Z"/>',
  check:'<path d="m4 12 5 5L20 6"/>',
  copy:'<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M15 5v-1c0-1-.7-2-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2"/>',
  download:'<path d="M12 3v12M7 10l5 5 5-5M4 15v4c0 1 .9 2 2 2h12a2 2 0 0 0 2-2v-4"/>',
  windows:'<rect x="3" y="6" width="15" height="14" rx="2"/><path d="M7 3h12a2 2 0 0 1 2 2v11M3 10h15"/>',
  pen:'<path d="M16 4l4 4M4 16 17 3a2 2 0 0 1 3 0l1 1c.9.9.9 2.1 0 3L8 20l-5 1Z"/>',
  compass:'<circle cx="12" cy="12" r="9.5"/><path d="m16.5 7.5-2.9 6.1-6.1 2.9 2.9-6.1Z"/>',
  star:'<path d="m12 2.6 3 6.1 6.8 1-4.9 4.8 1.15 6.8L12 18l-6.05 3.3 1.15-6.8-4.9-4.8 6.8-1Z"/>',
  clock:'<circle cx="12" cy="12" r="9.5"/><path d="M12 6v6l4 2.5"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  x:'<path d="M6 6l12 12M6 18 18 6"/>',
  search:'<circle cx="10.5" cy="10.5" r="7.5"/><path d="m16 16 5 5"/>',
  grid:'<rect x="3" y="3" width="7" height="7" rx="1.4"/><rect x="14" y="3" width="7" height="7" rx="1.4"/><rect x="3" y="14" width="7" height="7" rx="1.4"/><rect x="14" y="14" width="7" height="7" rx="1.4"/>',
  list:'<path d="M8 5h13M8 12h13M8 19h13M3 5h.5M3 12h.5M3 19h.5"/>',
  gh:'<path fill="currentColor" stroke="none" d="M12 1.3a11 11 0 0 0-3.48 21.43c.55.1.75-.24.75-.53v-2.04c-3.06.66-3.7-1.3-3.7-1.3-.5-1.27-1.23-1.61-1.23-1.61-1-.68.08-.67.08-.67 1.11.08 1.69 1.14 1.69 1.14.98 1.68 2.57 1.2 3.2.91.1-.72.38-1.2.7-1.48-2.44-.28-5.01-1.22-5.01-5.44 0-1.2.43-2.19 1.13-2.96-.11-.28-.49-1.4.11-2.91 0 0 .93-.3 3.03 1.13a10.55 10.55 0 0 1 5.51 0c2.11-1.43 3.03-1.13 3.03-1.13.61 1.52.23 2.63.11 2.91.71.77 1.13 1.76 1.13 2.96 0 4.23-2.58 5.16-5.03 5.43.4.34.75 1.01.75 2.04v3.02c0 .3.2.64.76.53A11 11 0 0 0 12 1.3Z"/>',
  file:'<path d="M12 21H5a1.5 1.5 0 0 1-1.5-1.5v-15A1.5 1.5 0 0 1 5 3h9l4 4v3M13 3v5h5M7.5 8h2M7.5 12h3"/><circle cx="16" cy="16" r="4"/><path d="m19 19 3 3"/>',
  box:'<path d="m12 2 9 5v10l-9 5-9-5V7ZM3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5"/>',
  book:'<path d="M3 3.5c3-.8 6-.6 9 1.5 3-2.1 6-2.3 9-1.5v16c-3-.8-6-.6-9 1.5-3-2.1-6-2.3-9-1.5ZM12 5v16"/>',
  info:'<circle cx="12" cy="12" r="9"/><path d="M12 16v-5m0-3v-.3"/>',
  globe:'<circle cx="12" cy="12" r="9.5"/><ellipse cx="12" cy="12" rx="4" ry="9.5"/><path d="M3 12h18"/>'
};
function icon(id){
  return `<svg class="ico" aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${symbols[id]}</svg>`;
}
$$('[data-icon]').forEach(i=>i.innerHTML=icon(i.dataset.icon));
const external = (url,label,cls='link')=>`<a target="_blank" rel="noopener noreferrer" class="${cls}" href="${esc(url)}">${esc(label)}</a>`;
const dialog=$('dialog'),content=$('#content'),query=$('#query'),grid=$('.tools');
const localKey='plantkit:v1';
let timer,tab='all',category=0,code=false,view='grid',stars=[],recent=[],mine=[],onLeave;
function toast(s){
  const t=$('#toast');
  clearTimeout(timer);
  t.textContent=s;t.hidden=false;
  timer=setTimeout(()=>t.hidden=true,2200);
}
function validURL(s){
  try {const u=new URL(s);return /^https?:$/.test(u.protocol)&&!u.username&&!u.password;}catch{return false}
}
try{
  const saved=JSON.parse(localStorage.getItem(localKey)) || {};
  const ids=a=>Array.isArray(a)?a.filter(x=>typeof x==='string'):[];
  stars=ids(saved.stars);recent=ids(saved.recent).slice(0,16);
  if(saved.view==='list')view='list';
  if(Array.isArray(saved.mine))mine=saved.mine.filter(t=>t&&/^mine-\d+$/.test(t.id)&&validURL(t.url)&&Number.isInteger(t.cat)&&categories[t.cat]&&typeof t.name==='string')
    .map(({id,name,desc,cat,url})=>({id,name,desc,cat,url,custom:true}));
}catch{}
function save(){
  try{localStorage.setItem(localKey,JSON.stringify({stars,recent,mine,view}));}
  catch{toast('浏览器未允许保存，当前更改仅在本页有效');}
}
function show(title,html='',wide=false){
  if(onLeave)onLeave();
  onLeave=null;
  $('#heading').textContent=title;
  content.innerHTML=html;
  dialog.classList.toggle('wide',wide);
  if(!dialog.open)dialog.showModal();
  dialog.scrollTop=0;
  $('input:not([type=checkbox]):not([hidden])',content)?.focus();
}
$('#dismiss').onclick=()=>dialog.close();
dialog.addEventListener('click',e=>{if(e.target===dialog)dialog.close()});
dialog.addEventListener('close',()=>{onLeave?.();onLeave=null;content.replaceChildren();});
const all=()=>[...mine,...PlantManual.catalog];
const find=id=>all().find(t=>t.id===id);
$('.filters').innerHTML=categories.map((c,i)=>`<button data-cat="${i}">${c}</button>`).join('');
function item(t,lesson){
  const starred=stars.includes(t.id);
  const title=esc(t.name),id=t.id;
  const label=starred?'取消收藏':'收藏';
  const repoLabel=t.repo?`${t.part} · ${t.repo}`:'';
  const type=(!t.url?'站内使用':['zotero','pymol'].includes(id)?'需安装':t.custom?'自定义':'');
  const chapter=PlantManual.chapter(id);
  if(chapter&&!t.custom){
    const topic=lesson?.index?lesson:null;
    const key=topic?.key||id;
    const number=topic?'第 '+topic.no+' 节':'第 '+chapter.no+' 章';
    const sub=topic?'':chapter.more?.length?`<span>含 ${chapter.more.length} 节专题</span>`:'';
    const direct=t.url
      ? `<a class="guide-direct" href="${esc(t.url)}" data-link="${id}" target="_blank" rel="noopener noreferrer" aria-label="前往 ${title} 官网">${chapter.kind==='桌面软件'?'下载页':'官网'}${icon('windows')}</a>`
      : `<button type="button" class="guide-direct" data-go="${id}" aria-label="使用${title}">直接使用</button>`;
    return `<article class="card guided cat${t.cat}" data-tool="${id}">
      <div class="card-top"><span class="mark">${window.toolMarks[id]}</span>
        <div class="tool-caption"><span>${number} · ${esc(chapter.kind)}</span><h2>${title}</h2></div></div>
      <p>${esc(topic?.title||chapter.title)}</p>
      ${PlantManual.screens.thumbnail(key)}
      <div class="card-foot">
        <a href="#manual/${key}" class="open guide-read" data-guide="${key}" aria-label="看图解教程 · ${title} · ${number}">${icon('book')}看图解${sub}</a>
        ${direct}
        ${t.repo?`<a class="gh" href="https://github.com/${t.repo}" title="${repoLabel}" aria-label="${title} 的 GitHub 仓库，${repoLabel}" rel="noopener noreferrer" target="_blank">${icon('gh')}</a>`:''}
      </div>
      <button class="star" data-star="${id}" title="${label}" aria-label="${label} ${title}" aria-pressed="${starred}">${icon('star')}</button>
    </article>`;
  }
  return `<article class="card cat${t.cat}">
    <div class="card-top"><span class="mark${t.custom?' generic':''}">${t.custom?icon('globe'):window.toolMarks[id]}</span>
     <h2>${t.url?`<a class="open" data-link="${id}" href="${esc(t.url)}" target="_blank" rel="noopener noreferrer" title="在新标签页打开 ${title}">${title}${icon('windows')}</a>`:`<button class="open" data-go="${id}">${title}</button>`}</h2>
    </div>
    <p>${esc(t.desc)}</p>
    <div class="card-foot"><span class="tag">${categories[t.cat]}</span>
      ${type?`<span class="type">${type}</span>`:''}
      ${t.repo?`<a class="gh" href="https://github.com/${t.repo}" title="${repoLabel}" aria-label="${title} 的 GitHub 仓库，${repoLabel}" rel="noopener noreferrer" target="_blank">${icon('gh')}${['pdb','uniprot','afdb'].includes(id)?t.part+' · ':''}GitHub</a>`:''}
      ${t.custom?`<button class="edit" data-edit="${id}">编辑</button>`:''}
    </div>
    <button class="star" data-star="${id}" title="${label}" aria-label="${label} ${title}" aria-pressed="${starred}">${icon('star')}</button></article>`;
}
const normalize=s=>s.normalize('NFKC').toLowerCase().replace(/[·\-_.\s]/g,'');
function render(){
  const q=query.value.trim(),terms=q.split(/\s+/).map(normalize);
  let list=tab==='all'?all():(tab==='star'?stars:recent).map(find).filter(Boolean);
  const base=list.length;
  const lessons=new Map();
  if(q){
    for(const p of PlantManual.search(q,{cards:true})){
      if(!lessons.has(p.ch.id))lessons.set(p.ch.id,p);
    }
  }
  list=list.filter(t=>(!category||t.cat===category)&&(!code||t.repo)&&(lessons.has(t.id)||terms.every(word=>
    normalize([t.name,t.desc,t.keywords,categories[t.cat],t.repo,t.part,t.repo?'github':'',t.url?'':'站内工具'].join(' ')).includes(word))));
  if(q&&tab==='all'){
    const order=new Map([...lessons.keys()].map((id,i)=>[id,i]));
    list.sort((a,b)=>(order.get(a.id)??order.size)-(order.get(b.id)??order.size));
  }
  $$('#toolsPage [data-tab]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.tab===tab));
  $$('#toolsPage [data-cat]').forEach(b=>b.setAttribute('aria-pressed',+b.dataset.cat===category));
  $$('#toolsPage [data-view]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.view===view));
  $('#onlyCode').setAttribute('aria-pressed',code);
  $('#erase').hidden=!query.value;$('#discover kbd').hidden=!!query.value;
  grid.className='tools '+view;
  grid.innerHTML=list.map(t=>item(t,lessons.get(t.id))).join('');
  const empty=$('#empty');
  empty.hidden=!!list.length;
  const filtered=q||category||code;
  $('#resultBar').hidden=!filtered||!list.length;
  $('#resultBar span').textContent=`找到 ${list.length} 个工具${code?'，均附 GitHub 链接':''}`;
  $('#count').textContent=`${list.length} 个工具 · ${list.filter(t=>t.repo).length} 个 GitHub 项目`;
  $('#status').textContent=`共 ${list.length} 个工具`;
  if(!list.length){
    const kind=!base&&tab!=='all'?tab:'none';
    const [glyph,title,desc,button]={
      star:['star','还没有收藏','点击工具卡片右上角的星标，即可在这里找到它。','浏览工具'],
      recent:['clock','还没有使用记录','打开过的工具会显示在这里，最多保留 16 个。','浏览工具'],
      none:['search','没找到匹配的工具','可以换个关键词、重置筛选，或直接检索文献。','重置筛选']
    }[kind];
    $('i',empty).innerHTML=icon(glyph);$('h2',empty).textContent=title;$('p',empty).textContent=desc;
    $('div',empty).innerHTML=`<button class="soft" id="emptyReset">${button}</button> ${q?'<button class="primary" data-go="paper">检索文献</button>':''}`;
    $('#emptyReset').onclick=()=>reset(kind==='none'?tab:'all');
  }
}
function reset(next='all'){tab=next;code=false;category=0;query.value='';render();}
function visit(id){recent=[id,...recent.filter(x=>x!==id)].slice(0,16);save();}
function go(id){
  visit(id);
  if(id==='notes')navigate('notes');
  if(id==='structure'||id==='protein')navigate(id);
  if(id==='paper'){
    const keyword=query.value.trim();
    if(!grid.childElementCount&&keyword)window.plantSearch('paper',keyword);
    else navigate('papers');
  }
  if(tab==='recent')render();
}
function edit(t){
  show(t?'编辑工具':'添加工具',`<form class="editor">
    <label>工具名称<input name="title" class="field" maxlength="42" required value="${esc(t?.name)}" placeholder="例如，实验室数据库"></label>
    <label>工具网址<input name="url" class="field" maxlength="1500" type="url" required value="${esc(t?.url)}" placeholder="https://"></label>
    <label>所属分类<select class="field" name="cat">${categories.slice(1).map((x,i)=>`<option value="${i+1}"${(t?.cat||category)===i+1?' selected':''}>${x}</option>`).join('')}</select></label>
    <label>简短说明（选填）<input name="desc" class="field" maxlength="90" value="${esc(t?.desc)}"></label>
    <p class="sub">仅保存在当前浏览器，可随时编辑或移除。</p><p class="warn" role="alert"></p>
    <div class="row end">${t?'<button type="button" class="danger">移除</button>':''}<button type="button" class="ghost">取消</button><button class="primary" type="submit">${t?'保存':'添加工具'}</button></div></form>`);
  $('.editor .ghost').onclick=()=>dialog.close();
  if(t)$('.editor .danger').onclick=e=>{
    if(!e.currentTarget.dataset.sure){e.currentTarget.textContent='确认移除';e.currentTarget.dataset.sure='1';return;}
    mine=mine.filter(x=>x.id!==t.id);stars=stars.filter(id=>id!==t.id);recent=recent.filter(id=>id!==t.id);
    dialog.close();render();toast('已移除工具');save();
  };
  $('.editor').onsubmit=e=>{
    e.preventDefault();
    const data=new FormData(e.target);
    const name=data.get('title').trim(),url=data.get('url').trim();
    if(!name||!validURL(url)){$('.editor .warn').textContent='请填写名称和有效的 http 或 https 网址。';return;}
    const obj={name,url,cat:Number(data.get('cat')),desc:data.get('desc').trim()||new URL(url).hostname,custom:true,id:t?.id||'mine-'+Date.now()};
    if(t)mine=mine.map(x=>x.id===t.id?obj:x);else mine.unshift(obj);
    dialog.close();reset();window.scrollTo(0,0);toast(t?'更改已保存':'已添加到工具导航');save();
  };
}
$('#add').onclick=()=>edit();
$('#reset').onclick=()=>reset(tab);

$('#onlyCode').onclick=()=>{code=!code;render()};
query.oninput=render;
$('#erase').onclick=()=>{query.value='';render();query.focus()};
$('#discover').onsubmit=e=>{
  e.preventDefault();
  if(!grid.childElementCount&&query.value.trim())go('paper');
  else if(grid.childElementCount===1)$('.open',grid).click();
  else $('.open',grid)?.focus();
};
document.addEventListener('keydown',e=>{
  if(dialog.open||e.metaKey||e.ctrlKey||e.altKey||$('#toolsPage').hidden||e.target.matches('input,textarea,select')&&e.target!==query)return;
  if(e.key==='/'&&e.target!==query){e.preventDefault();query.focus()}
  if(e.key==='Escape'&&e.target===query){query.value='';render();query.blur()}
});
document.addEventListener('click',e=>{
  const b=e.target.closest('#toolsPage a,#toolsPage button');
  if(!b)return;
  const d=b.dataset;
  if(d.tab)reset(d.tab);
  if(d.cat){category=+d.cat;render()}
  if(d.view){view=d.view;render();save()}
  if(d.link){visit(d.link);if(tab==='recent')setTimeout(render,0)}
  if(d.go)go(d.go);
  if(d.edit)edit(find(d.edit));
  if(d.star){
    const had=stars.includes(d.star);
    stars=had?stars.filter(id=>id!==d.star):[d.star,...stars];
    const focused=document.activeElement===b;
    render();
    if(focused)$(`[data-star="${d.star}"]`)?.focus({preventScroll:true});
    toast(had?'已取消收藏':'已加入我的收藏');save();
  }
});
$('#about').onclick=()=>show('使用说明与来源',`
  <p>从研究方向或关键词开始，组合年份、期刊、作者等条件。保存筛选后可以复用。勾选论文后可批量加入待读，或导出 RIS，在 Zotero 中打开。</p>
  <h3>数据来源</h3>
  <p>方向参考 ${external(lab+'index.htm','华中农业大学徐曙彤课题组')} 的公开介绍。检索词由植研集独立整理。按作者标识和已核对的 DOI 筛选华农署名论文，可能包含合作研究或有遗漏。</p>
  <div class="row">${topics.map(t=>external(t.url,t.name)).join('')}</div>
  <h3>检索与阅读</h3>
  <p>首页汇集 Europe PMC、PubMed、bioRxiv、Crossref、OpenAlex。速读仅基于所示摘要，规则匹配可能误收或漏收。深度检索来自 ${external('https://europepmc.org/','Europe PMC')}，速览显示可用摘要与原文入口。蛋白和结构数据来自 UniProt 与 RCSB PDB。第三方网站会在新标签页打开，GitHub 链接可能只对应部分组件。</p>
  <h3>本地数据</h3>
  <p>文献收藏、标签、筛选和笔记保存在本浏览器。清理网站数据或更换设备前请从「我的文献」备份文献与备注。备份不含筛选方案。Excel 不会上传。检索时对应数据库会收到检索词或文献编号。</p>
  <div class="row end"><button id="clearHistory" class="ghost">清空最近使用和阅读记录</button></div>`);
dialog.addEventListener('click',e=>{
  if(e.target.id==='clearHistory'){recent=[];clearReadingHistory();dialog.close();render();toast('已清空最近记录');save()}
});
