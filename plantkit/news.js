(() => {
  const D=()=>globalThis.PlantDiscovery, S=PlantSubscriptions, C=PlantCalendar;
  const bookmarkKey='plantkit:news:bookmarks:v1';
  const categories=S.categories, directions=S.directions;
  const groups=[
    [1,/nitrogenase|nitrogen.fixation|diazotroph|固氮/i],
    [2,/nodulat|rhizobi|arbuscular mycorrhiz|根瘤|菌根/i],
    [3,/signal|kinase|receptor|immun|气孔|信号|受体/i],
    [4,/peptide|\b(?:scoop|ctnip|screw)\d*\b|小肽/i],
    [5,/structur|cryo.em|crystall|结构|冷冻电镜/i],
    [6,/cataly|enzyme|transferase|synthase|phosphatase|酶/i],
    [7,/alphafold|machine learning|deep learning|AI.guided|人工智能/i]
  ];
  const textOf=item=>[item.title,item.en,item.summary,item.source,item.code,item.url,item.record?.authorString,
    item.record?.abstractText,...(item.directions||[]),...(item.identities||[]).flatMap(p=>[p.name,p.institution,p.orcid])].filter(Boolean).join(' ');
  function inferDirections(text){
    const matches=groups.filter(([,pattern])=>pattern.test(text)).map(([i])=>directions[i]);
    return matches.length?matches:[directions[0]];
  }
  const dayPattern=/^\d{4}-\d{2}-\d{2}$/;
  const methodLabel=method=>({'EM':'冷冻电镜','ELECTRON MICROSCOPY':'冷冻电镜','X-RAY':'X 射线衍射',
    'X-RAY DIFFRACTION':'X 射线衍射','SOLUTION NMR':'溶液核磁共振'})[method]||method;
  function paperStatus(row){
    const flags=D().typesOf(row);
    if(flags.includes('撤稿'))return '撤稿';
    if(flags.includes('关注声明'))return '关注声明';
    if(flags.includes('预印本'))return '预印本';
    if(flags.includes('更正'))return '期刊更正';
    if(flags.includes('评论'))return '编辑评论';
    if(flags.includes('正式发表'))return '正式发表';
    return '发表状态待核对';
  }
  function structure(entry,paper,extra={}){
    const code=entry.pdbId||entry.code, predicted=entry.evidence==='pred';
    const status=predicted?'预测模型':paper?.status==='正式发表'?'实验结构':'待发表结构';
    return {...extra,id:(predicted?'model:':'pdb:')+code,kind:'structure',category:'蛋白结构',
      code,title:extra.title||paper?.title||entry.title||code,source:predicted?'AlphaFold DB':'RCSB PDB',
      evidence:predicted?'pred':'exp',status,date:entry.releaseDate||entry.date,modelDate:entry.modelDate,
      method:predicted?'AlphaFold':methodLabel(entry.method),resolution:predicted?undefined:entry.resolution,
      species:entry.species||paper?.record?.organisms?.join('、'),uniprot:entry.uniprot,doi:paper?.record?.doi,
      paper:entry.paper||paper?.id,directions:extra.directions||paper?.directions||[directions[5]],
      url:predicted?entry.url:'https://www.rcsb.org/structure/'+code,
      preview:predicted?entry.url:'https://www.rcsb.org/3d-view/'+code,
      image:predicted?null:'https://cdn.rcsb.org/images/structures/pdb/'+
        (/^pdb_/i.test(code)?code.toLowerCase():'pdb_0000'+code.toLowerCase())+'_assembly-1.jpeg'};
  }
  function build(rows,snapshot,editorial,getDigest=()=>null){
    const papers=new Map(), structures=new Map();
    const curated=new Map((snapshot.papers||[]).map(row=>[D().identity(row),row]));
    for(const original of [...rows,...curated.values()]){
      const key=D().identity(original);
      if(papers.has(key))continue;
      const meta=editorial.papers?.[key]||{}, record={...curated.get(key),...original};
      const digest=getDigest(original), id='paper:'+key, url=record.doi?'https://doi.org/'+record.doi:
        record.pmid?'https://pubmed.ncbi.nlm.nih.gov/'+record.pmid+'/':record.oaUrl;
      const date=meta.date||D().dateOf(record), status=paperStatus(record);
      const paper={
        id,kind:'paper',category:'科研进展',record,digest,url,date,status,title:meta.title||digest?.titleZh||record.title,
        source:record.journalTitle||(status==='预印本'?'预印本平台':'原始记录'), en:record.title,
        summary:meta.summary||digest?.keyFindings||digest?.oneLiner||record.abstractText,
        why:meta.why||digest?.whyWatch, identities:meta.identities||[], affiliation:meta.affiliation||record.affiliation,
        directions:meta.directions||inferDirections(record.title+' '+(record.abstractText||''))
      };
      if(dayPattern.test(date)&&url&&status!=='撤稿'&&!(record.source==='PDB'&&!record.pmid&&!record.doi))papers.set(key,paper);
      for(const entry of (record.pdbEntries||[])){
        if(!dayPattern.test(entry.releaseDate))continue;
        const label=editorial.structures?.[entry.pdbId]||editorial.structures?.[record.pdbEntries[0].pdbId];
        const item=structure(entry,paper,label);
        if(!papers.has(key))item.paper=undefined;
        structures.set(item.code,item);
      }
    }
    for(const entry of snapshot.structures||[]){
      const item=structure(entry,papers.get(entry.doi),{title:entry.title,...editorial.structures?.[entry.pdbId||entry.code]});
      if(!dayPattern.test(item.date||item.modelDate))continue;
      structures.set(item.code,item);
    }
    const clusters=(editorial.clusters||[]).flatMap(spec=>{
      const linked=spec.papers.map(doi=>papers.get(doi)).filter(Boolean);
      const plates=spec.structures.map(code=>structures.get(code)).filter(Boolean);
      const lead=papers.get(spec.lead)||linked[0];
      if(!lead||!plates.length)return [];
      return [{...spec,kind:'cluster',category:'专题',status:lead.status,date:lead.date,
        source:lead.source,url:lead.url,lead,papers:linked,structures:plates,
        plate:plates[0],related:spec.related||[],identityText:linked.map(textOf).join(' ')}];
    });
    const events=(snapshot.events||[]).map(event=>({...event,kind:'calendar',category:'学术机会',status:event.type,date:C.displayDay(event),event,
      identities:[{institution:event.institution||event.source}]}));
    const tools=(snapshot.tools||[]).map(item=>({...item,kind:'tool',category:'AI 科研',directions:[directions[7]]}));
    const stories=(snapshot.stories||[]).map(item=>({...item,kind:'news'}));
    const items=new Map();
    for(const item of [...clusters,...stories,...tools,...events,...structures.values(),...papers.values()]){
      // Multiple deadlines can share a call for abstracts. Their event IDs stay distinct.
      if(!items.has(item.id))items.set(item.id,{...item,search:textOf(item)+' '+(item.identityText||'')});
    }
    return {items,papers:[...papers.values()],structures:[...structures.values()],clusters,events,tools,stories};
  }
  let previous, model;
  function catalog(){
    const rows=frontier.getAllRows();
    if(previous!==rows){
      model=build(rows,newsData.snapshot,newsData.digests,frontier.digest);
      previous=rows;
    }
    return model;
  }
  function loadBookmarks(){
    try{
      const value=JSON.parse(localStorage.getItem(bookmarkKey));
      if(Array.isArray(value))return new Map(value.flatMap(entry=>{
        if(typeof entry==='string')return [[entry,null]];
        if(entry&&typeof entry.id==='string'&&typeof entry.title==='string'&&typeof entry.url==='string'&&
          ['structure','news','calendar','cluster','tool'].includes(entry.kind))return [[entry.id,entry]];
        return [];
      }));
    }catch{}
    return new Map();
  }
  let bookmarks=loadBookmarks(), canStore=true;
  const canBookmark=item=>item.kind!=='paper';
  const get=id=>catalog().items.get(id)||bookmarks.get(id);
  const savedItems=()=>[...bookmarks.keys()].reverse().map(get).filter(Boolean);
  function bookmarkRecord(item){
    const {id,kind,category,title,source,status,date,modelDate,summary,why,url,event,code,evidence,method,resolution,
      species,uniprot,image,preview,paper,impact,manual}=item;
    return {id,kind,category,title,source,status,date,modelDate,summary,why,url,event,code,evidence,method,resolution,
      species,uniprot,image,preview,paper,impact,manual};
  }
  function toggleBookmark(id){
    const item=get(id);
    if(!item||!canBookmark(item))return;
    if(canStore)bookmarks=loadBookmarks();
    if(bookmarks.has(id))bookmarks.delete(id);
    else bookmarks.set(id,bookmarkRecord(item));
    try{localStorage.setItem(bookmarkKey,JSON.stringify([...bookmarks].map(([id,item])=>item||id)));canStore=true;}
    catch{canStore=false;toast('浏览器未允许保存，当前收藏仅在本页有效');}
    dispatchEvent(new Event('plantkit:news:bookmarks'));
  }
  if(typeof window!=='undefined')window.addEventListener('storage',event=>{
    if(event.key!==bookmarkKey&&event.key!==null)return;
    bookmarks=loadBookmarks();
    dispatchEvent(new Event('plantkit:news:bookmarks'));
  });
  function hits(item,query){
    const value=item.search||textOf(item), normalized=value.normalize('NFKC').toLowerCase();
    const tokens=query.normalize('NFKC').toLowerCase().trim().split(/\s+/).filter(Boolean);
    return tokens.every(token=>S.aliases.some(group=>group.some(alias=>alias.toLowerCase()===token))?
      S.matches(value,token):normalized.includes(token));
  }
  function peerMatches(item){
    return S.following().flatMap(entity=>{
      const reason=S.matchEntity(entity,item.identities||[]);
      return reason?[{entity,reason}]:[];
    });
  }
  function recommend(items,{direction='',limit=5,explore=true,now=Date.now()}={}){
    const prefs=S.preferences(), factors=S.normalizedWeights(prefs.weights);
    const scored=items.filter(item=>!direction||item.directions?.includes(direction)).map(item=>{
      const hit=item.directions?.filter(d=>prefs.directions.includes(d))||[];
      const followed=peerMatches(item);
      const affiliation=prefs.school&&S.matchEntity({kind:'institution',name:prefs.school},item.identities||[]);
      const keywords=prefs.keywords.filter(word=>S.matches(item.search||textOf(item),word));
      const journal=prefs.journals.some(source=>source.toLowerCase()===item.source?.toLowerCase());
      const age=Math.max(0,(now-Date.parse(item.date))/86400000);
      const quality=({'正式发表':1,'数据库公告':1,'软件更新':1,'机构新闻':1,'编辑评论':.85,'预印本':.5,
        '发表状态待核对':.25,'预测模型':.55})[item.status]??.8;
      const followsScore=followed.length?1:affiliation?0.5:0;
      const signals=[hit.length?1:0,Math.min(1,(keywords.length+Number(journal))/2),followsScore,
        Number.isFinite(age)?Math.exp(-age/120):0,prefs.categories.includes(item.category)?quality:quality*.35];
      const score=signals.reduce((sum,value,i)=>sum+value*factors[i],0);
      return {item,score,reason:[...keywords, ...hit.slice(0,2), ...followed.map(x=>x.entity.name)].join(' · ')};
    }).sort((a,b)=>b.score-a.score||(b.item.date||'').localeCompare(a.item.date||'')||a.item.id.localeCompare(b.item.id));
    const chosen=scored.slice(0,limit);
    if(explore&&!direction&&chosen.length>=4){
      const topDirections=new Set(chosen.slice(0,-1).map(x=>x.item.directions?.[0]));
      const candidate=scored.slice(limit-1).find(x=>x.item.directions?.length&&!topDirections.has(x.item.directions[0])&&
        (x.item.status==='正式发表'||x.item.kind!=='paper'));
      if(candidate)chosen[limit-1]={...candidate,explore:true};
    }
    return chosen;
  }
  const button=(label,action,value,cls='mp-text-action',glyph='')=>
    `<button type="button" class="${cls}" data-mp-${action}="${esc(value)}">${glyph?icon(glyph):''}${esc(label)}</button>`;
  const out=(url,label,cls='mp-text-action')=>url&&validURL(url)?
    `<a class="${cls}" target="_blank" rel="noopener noreferrer" href="${esc(url)}">${esc(label)}${icon('external')}</a>`:'';
  const route=(hash,label,cls='mp-text-action',glyph='')=>
    `<a class="${cls}" href="#${esc(hash)}" data-page="${esc(hash)}">${glyph?icon(glyph):''}${esc(label)}</a>`;
  function tabs(options,selected,action,cls=''){
    return `<div class="mp-tabs ${cls}" role="group">${options.map(value=>{
      const [id,label]=Array.isArray(value)?value:[value,value];
      return `<button class="mp-tab" type="button" data-mp-${action}="${esc(id)}" aria-pressed="${selected===id}">${esc(label)}</button>`;
    }).join('')}</div>`;
  }
  const statusClass=status=>({'正式发表':'is-published','预印本':'is-preprint','待发表结构':'is-structure','实验结构':'is-structure',
    '预测模型':'is-predicted','发表状态待核对':'is-unverified'})[status]||'';
  function meta(item){
    const date=item.event?C.period(item.event):item.date||item.modelDate;
    const fields=[`<b class="mp-meta-source">${esc(item.source)}</b>`,
      date&&`<span>${esc(item.modelDate&&!item.date?'模型生成 '+date:date)}</span>`,
      item.status&&`<span class="mp-status-text ${statusClass(item.status)}">${esc(item.status)}</span>`];
    return '<div class="mp-meta-line">'+fields.filter(Boolean).join('<span aria-hidden="true" class="mp-meta-sep">·</span>')+'</div>';
  }
  function pin(item,cls='mp-text-action',label=true){
    const selected=item.kind==='paper'?readingList.has(item.record):bookmarks.has(item.id);
    const name=selected?'取消收藏':'收藏';
    return `<button type="button" class="${cls}" data-mp-pin="${esc(item.id)}" data-mp-pin-label="${label}"
      aria-pressed="${selected}" aria-label="${name} ${esc(item.title)}" title="${name}">${icon('bookmark')}${label?`<span>${name}</span>`:''}</button>`;
  }
  function syncPins(){
    for(const control of $$('[data-mp-pin]')){
      const item=get(control.dataset.mpPin);
      if(!item)continue;
      const active=item.kind==='paper'?readingList.has(item.record):bookmarks.has(item.id);
      const name=active?'取消收藏':'收藏';
      control.setAttribute('aria-pressed',active);
      control.setAttribute('aria-label',name+' '+item.title);
      control.title=name;
      if(control.dataset.mpPinLabel==='true')control.lastElementChild.textContent=name;
    }
  }
  function plate(item){
    const paths=newsData.digests.projections?.[item.code]||[];
    const actual=paths.length>0;
    const colors=item.evidence==='pred'?['#6a5098','#9f82bb']:['#218168','#50769e','#bf7940','#756495'];
    const svg=actual?`<svg class="mp-structure-fallback" viewBox="0 0 240 180" role="img" aria-label="${esc(item.code)} Cα 骨架投影">
      ${paths.map((points,i)=>`<polyline points="${esc(points)}" fill="none" stroke="${colors[i%colors.length]}" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>`).join('')}</svg>`:
      `<span class="mp-structure-fallback mp-structure-unavailable">${icon('box')}<span>离线暂无坐标预览</span></span>`;
    return `<span class="mp-plate-media">${svg}${item.image&&validURL(item.image)?
      `<img src="${esc(item.image)}" alt="${esc(item.code)} RCSB 生物组装体" loading="lazy" decoding="async" referrerpolicy="no-referrer">`:''}</span>`;
  }
  function structureActions(item){
    const pdb=item.evidence==='exp'?`<a class="mp-text-action" href="#structure?q=${encodeURIComponent(item.code)}" data-pdb="${esc(item.code)}">站内速查</a>`:'';
    const protein=item.uniprot?`<a class="mp-text-action" href="#protein?q=${encodeURIComponent(item.uniprot)}" data-uniprot="${esc(item.uniprot)}">蛋白速查</a>`:'';
    return out(item.preview,'三维预览')+pdb+protein;
  }
  const guide=item=>item.manual?`<a class="mp-text-action" href="#manual/${esc(item.manual)}" data-guide="${esc(item.manual)}">${icon('book')}站内手册</a>`:'';
  function linked(cluster){
    const links=(label,list,kind)=>`<div class="mp-cluster-row"><span class="mp-cluster-kind">${label}</span>
      <div class="mp-cluster-items">${list.map(item=>button(item.code||item.title,kind,item.id,item.code?'mp-cluster-item mp-cluster-pdb':'mp-cluster-item')).join('')}</div></div>`;
    return `<div class="mp-cluster-links">${links('关联论文',cluster.papers,'detail')}${links('关联结构',cluster.structures,'detail')}
      ${cluster.related.length?`<div class="mp-cluster-row"><span class="mp-cluster-kind">延伸阅读</span><div class="mp-cluster-items">${cluster.related.map(item=>button(item.title,'detail','paper:'+item.doi,'mp-cluster-item')).join('')}</div></div>`:''}</div>`;
  }
  function dossier(item){
    if(!item)return;
    const paper=item.paper&&catalog().items.get(item.paper);
    const extra=item.kind==='cluster'&&item.papers?linked(item):
      item.kind==='structure'?`<div class="mp-struct-plate">${plate(item)}</div><p>${esc([item.species,item.method,item.resolution&&item.resolution+' Å'].filter(Boolean).join(' · '))}</p>
        <div class="mp-action-links">${structureActions(item)}${paper?button(paper.title,'detail',paper.id):''}</div>`:
      item.event?`<p>${esc(C.period(item.event))} · ${esc(item.event.zone)} · ${esc(C.countdown(item.event))}</p>`:'';
    const original=out(item.url,item.event?'主办方公告':item.kind==='structure'?'原始条目':'原始来源','mp-action-outline');
    show('来源与详情',`<div class="mp-dossier">${meta(item)}<h3 class="mp-dossier-title">${esc(item.title)}</h3>
      ${item.en&&item.en!==item.title?`<p class="mp-dossier-en">${esc(item.en)}</p>`:''}
      ${item.summary?`<div class="mp-dossier-section"><h4>${item.kind==='tool'?'更新内容':item.kind==='paper'?'核心内容':'要点'}</h4><p>${esc(item.summary)}</p></div>`:''}
      ${item.why||item.impact?`<div class="mp-dossier-callout"><strong>${item.impact?'实际影响':'为什么值得关注'}</strong><p>${esc(item.why||item.impact)}</p></div>`:''}
      ${extra}<div class="mp-provenance-box">
        ${item.affiliation?`<p>${esc(item.affiliation)}</p>`:''}
        <div class="mp-action-links">${original}${pin(item)}${guide(item)}
        ${item.kind==='paper'?button('精读','read',item.id,'mp-text-action','book'):''}
        ${item.event?button('下载 .ics','ics',item.id,'mp-text-action','download'):''}</div>
      </div></div>`,true);
  }
  const sourceNames={med:'PubMed',epmc:'Europe PMC',cross:'Crossref',lab:'课题组论文',oa:'OpenAlex',bio:'bioRxiv',
    pdb:'RCSB PDB',cite:'引文扩展',sem:'Semantic Scholar',cross_sec:'Crossref 扩展',ppr_ext:'预印本扩展'};
  function sourceRows(){
    const snapshot=frontier.getSnapshot();
    return [...Object.entries(snapshot.states).map(([key,state])=>({
      name:sourceNames[key]||key,...state
    })),...(newsData.snapshot.sources||[]).map(s=>({...s,state:'verified',at:s.checked}))];
  }
  const stateLabel=state=>({ok:'已收录',partial:'部分可用',failed:'采集失败',verified:'已核对快照'})[state]||state;
  function health(){
    show('数据源状态',`<p>状态对应最近一次收录或人工核对时间。</p><div class="mp-health-wrap">
      <table class="mp-health-table"><thead><tr><th>来源</th><th>状态</th><th>记录</th><th>核对时间</th></tr></thead>
      <tbody>${sourceRows().map(s=>`<tr><th>${s.url?out(s.url,s.name):esc(s.name)}</th><td>${esc(stateLabel(s.state))}${s.error?' · '+esc(s.error):''}</td>
        <td>${esc(s.count??'—')}</td><td>${esc(s.at?.slice(0,10)||'—')}</td></tr>`).join('')}</tbody></table></div>`,true);
  }
  const summary=item=>item.summary?'<p class="mp-stream-summary">'+esc(item.summary)+'</p>':'';
  function streamItem(item){
    const title=button(item.title,'detail',item.id,'mp-stream-title');
    return `<article class="mp-stream-item"><div>${meta(item)}${title}${summary(item)}</div>${pin(item,'mp-icon-btn',false)}</article>`;
  }
  function mount(root,state){
    state.q??='';state.category??='';state.direction??='';state.topic??='';state.source??='';state.limit??=24;
    const {items,clusters}=catalog();
    const choices=[['category','资讯分类',categories],['direction','研究方向',directions],
      ['topic','专题归档',clusters.map(item=>[item.id,item.title])],
      ['source','来源浏览',[...new Set([...items.values()].filter(x=>x.kind==='tool'||x.kind==='news'||x.kind==='calendar').map(x=>x.source))].sort()]];
    root.innerHTML=`<header class="mp-masthead"><div class="mp-mast-left"><h1 class="mp-mast-title">科研资讯</h1></div>
      <button type="button" class="mp-action-outline" data-mp-health>${icon('pulse')}数据源状态</button></header>
      <div class="mp-news-layout"><aside class="mp-news-rail">
        ${choices.map(([key,label,values])=>`<section class="mp-rail-block"><h3>${label}</h3><div class="mp-rail-nav">
          ${[['','全部'],...values].map(value=>{
            const [id,title]=Array.isArray(value)?value:[value,value];
            return `<button type="button" class="mp-rail-btn" data-filter="${key}" data-value="${esc(id)}">${esc(title)}</button>`;
          }).join('')}</div></section>`).join('')}
        <section class="mp-rail-block"><h3>来源健康</h3>
          <ul class="mp-source-status">${sourceRows().slice(0,8).map(s=>`<li>${esc(s.name)} <small>${esc(stateLabel(s.state))}</small></li>`).join('')}</ul>
          ${button('查看完整状态','health','sources','mp-more-link','pulse')}</section>
      </aside><section aria-label="资讯流"><form class="mp-news-searchbar">
        ${icon('search')}<input aria-label="检索资讯" placeholder="输入标题、DOI、PDB 或关键词" maxlength="380" value="${esc(state.q)}">
        <button type="button" class="mp-text-action" id="mpClearNews">清除检索</button></form>
        <div class="mp-stream-count" role="status"></div><div class="mp-stream"></div>
        <button type="button" class="mp-action-outline mp-stream-more">显示更多</button>
      </section></div>`;
    const form=$('.mp-news-searchbar',root),input=$('input',form),more=$('.mp-stream-more',root);
    function update(){
      const now=Date.now();
      const today=C.dayAt(now);
      const lastWeek=C.dayAt(now+7*86400000);
      function order(item){
        if(!item.event)return 1;
        if(C.expired(item.event,now))return 3;
        if(state.category==='学术机会'||item.date>=today&&item.date<=lastWeek)return 0;
        return 2;
      }
      const topic=items.get(state.topic);
      const ids=topic&&new Set([topic.id,...topic.papers.map(x=>x.id),...topic.structures.map(x=>x.id)]);
      const result=[...items.values()].filter(item=>
        (!state.q||hits(item,state.q))&&(!state.category||item.category===state.category)&&
        (!state.direction||item.directions?.includes(state.direction))&&(!state.source||item.source===state.source)&&(!ids||ids.has(item.id)))
        .sort((a,b)=>{
          const section=order(a);
          const aDate=a.date||a.modelDate||'', bDate=b.date||b.modelDate||'';
          return section-order(b)||(section===0||section===2?aDate.localeCompare(bDate):bDate.localeCompare(aDate))||
            a.id.localeCompare(b.id);
        });
      for(const button of $$('[data-filter]',root))button.setAttribute('aria-pressed',state[button.dataset.filter]===button.dataset.value);
      $('.mp-stream-count',root).textContent='共 '+result.length+' 条';
      $('.mp-stream',root).innerHTML=result.slice(0,state.limit).map(streamItem).join('')||'<p class="mp-empty">没有符合当前条件的资讯。</p>';
      more.hidden=result.length<=state.limit;
    }
    root.onclick=event=>{
      const control=event.target.closest('[data-filter]');
      if(control){state[control.dataset.filter]=control.dataset.value;state.limit=24;update();}
    };
    more.onclick=()=>{state.limit+=24;update();};
    form.onsubmit=event=>{event.preventDefault();update();};
    input.oninput=()=>{state.q=input.value.trim();state.limit=24;update();};
    $('#mpClearNews',root).onclick=()=>{input.value='';input.oninput();input.focus();};
    update();
  }
  function renderSaved(root,active){
    let box=$('.mp-saved-extra',root);
    if(!box){
      box=document.createElement('section');box.className='mp-saved-extra';
      const body=$('.lit-body',root);
      if(!body)return;
      body.before(box);
    }
    const list=savedItems();
    box.hidden=!active||!list.length;
    if(!box.hidden)box.innerHTML='<h2>收藏的门户条目</h2>'+list.map(streamItem).join('');
  }
  function search(query){
    const model=catalog();
    const isHit=item=>hits(item,query);
    const source=[['专题与资讯',[...model.clusters,...model.stories]],['论文与速读',model.papers],['蛋白结构',model.structures],
      ['学术日历',model.events],['工具动态',model.tools]];
    return source.map(([group,items])=>[group,items.filter(isHit).sort((a,b)=>
      Number(b.title.toLowerCase().includes(query.toLowerCase()))-Number(a.title.toLowerCase().includes(query.toLowerCase()))||
      (b.date||'').localeCompare(a.date||'')).slice(0,3)]).filter(([,items])=>items.length);
  }
  function renderSearch(pop,query){
    pop.hidden=!query;
    if(!query){pop.replaceChildren();return;}
    const groups=search(query);
    pop.innerHTML=groups.map(([group,items])=>`<section class="mp-search-group"><h4>${group}</h4>${items.map(item=>
      `<button class="mp-search-hit" type="button" data-mp-${item.kind==='paper'?'read':'detail'}="${esc(item.id)}">
        <span>${esc(item.title)}</span><small>${esc(item.code||item.date||'')}</small></button>`).join('')}</section>`).join('')+
      (groups.length?'':'<p class="mp-empty">本地快照中没有匹配条目。</p>')+
      `<div class="mp-action-links mp-search-group">${button('检索全部资讯','search','news','mp-text-action','search')}
        ${button('检索文献','search','papers','mp-text-action','book')}</div>`;
  }
  globalThis.PlantNews={build,catalog,get,savedItems,recommend,peerMatches,hits,sourceRows,health,dossier,mount,search,renderSearch,renderSaved,
    button,out,route,tabs,meta,pin,syncPins,plate,structureActions,guide,linked,
    toggleBookmark,bookmarked:id=>bookmarks.has(id),savedCount:()=>bookmarks.size};
})();
