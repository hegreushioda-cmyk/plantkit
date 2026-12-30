(() => {
  const N=PlantNews,C=PlantCalendar,S=PlantSubscriptions;
  const wireTabs=['全部','科研进展','同行动态','AI 科研','学术机会'];
  const directions=[['','全部方向'],...S.directions.map(direction=>[direction,direction])];
  const structures=[['all','全部'],['exp','实验结构'],['pred','预测模型']];
  const divider='<div class="mp-vrule" aria-hidden="true"></div>';
  const today=()=>C.dayAt(Date.now());
  const ageDays=(date,cutoff)=>(Date.parse(cutoff)-Date.parse(date))/86400000;
  const within=(date,cutoff,days)=>date<=cutoff&&ageDays(date,cutoff)<=days;
  const displayedDate=item=>item.date||item.modelDate;
  const ownLabTab='ownLab';
  const byDate=(a,b)=>(b.date||b.modelDate||'').localeCompare(a.date||a.modelDate||'')||a.id.localeCompare(b.id);
  const section=(title,glyph,actions='')=>`<header class="mp-section-head"><h2 class="mp-section-title">${icon(glyph)}${title}</h2>${actions}</header>`;
  const detail=(label,item,cls)=>N.button(label,'detail',item.id,cls);
  const read=item=>N.button('精读','read',item.id,'mp-text-action','book');
  const msg=label=>'<p class="mp-empty">'+label+'</p>';
  const urgent=value=>/今日|剩 [1-3] 天/.test(value);
  const hasMeeting=item=>frontier.getCompareSelection().some(r=>PlantDiscovery.identity(r)===PlantDiscovery.identity(item.record));
  const clusterPlaceholder=/已收录\s*\d+\s*条来源记录[\s\S]*(?:共同)?结论待核实|^适合对照论文、来源记录与结构证据的对应关系/;
  const chinese=/[\u3400-\u9fff]/;
  const evidencePlaceholder=/(?:原始资料|公告)要点[（(]原文[）)]|来源仅提供题录|摘要未收录|^(?:研究结果与证据细节待核实|值得关注|便于追踪来源及后续更新)[。\s]*$/;
  const researchPaper=paper=>paper.kind==='paper'&&!['期刊更正','撤稿','关注声明'].includes(paper.status);
  function isCompleteLeadCluster(cluster){
    return cluster.papers.filter(researchPaper).length>=2&&cluster.structures.length>=1&&
      !!cluster.title?.trim()&&!/^关联研究/.test(cluster.title.trim())&&
      [cluster.summary,cluster.why].every(text=>text?.trim()&&!clusterPlaceholder.test(text));
  }
  function leadClusters(model,cutoff=today()){
    const ranked=model.clusters.filter(isCompleteLeadCluster).map(cluster=>{
      const evidence=[...cluster.papers.filter(researchPaper),...cluster.structures];
      const dates=[cluster.date,...[...cluster.papers,...cluster.structures,...cluster.stories].map(displayedDate)];
      return {cluster,freshDate:dates.filter(date=>date&&date<=cutoff).sort().at(-1),
        recentEvidence:evidence.some(item=>within(displayedDate(item),cutoff,14))};
    }).filter(entry=>entry.freshDate).sort((a,b)=>Number(b.recentEvidence)-Number(a.recentEvidence)||
      b.freshDate.localeCompare(a.freshDate)||a.cluster.id.localeCompare(b.cluster.id));
    return ranked.filter(entry=>within(entry.freshDate,cutoff,30)).slice(0,6)
      .map(({cluster,freshDate})=>({...cluster,freshDate}));
  }
  function isCompleteEssentialRead(paper){
    const title=paper.title?.trim()||'';
    const prefixed=title.match(/^(?:正式发表|预印本|发表状态待核对|编辑评论|期刊更正)\s*[·•]\s*[^｜|]+[｜|]\s*(.+)$/s);
    return paper.kind==='paper'&&['正式发表','预印本'].includes(paper.status)&&
      chinese.test(title)&&!(prefixed&&!chinese.test(prefixed[1]))&&!!N.englishTitle(paper)&&
      !!paper.record?.authorString?.trim()&&(paper.analysis?.mode==='b'||!!paper.affiliation?.trim())&&
      (paper.analysis?.mode==='curated'||paper.digest||paper.analysis?.mode==='b')&&
      [paper.summary,paper.why].every(text=>text?.trim()&&chinese.test(text)&&!evidencePlaceholder.test(text));
  }
  function headline(item,clusters){
    const tabs=clusters.map(cluster=>`<button type="button" class="mp-cluster-num" data-mp-cluster="${esc(cluster.id)}"
      aria-pressed="${item.id===cluster.id}" title="${esc(cluster.title)}">${esc(cluster.short)}</button>`).join('');
    const plate=item.plate||item.structures[0];
    return `<div class="mp-lead-bar"><span class="mp-lead-tag">${icon('layers')}今日头条</span>
      <div class="mp-cluster-switcher" role="group" aria-label="切换头条专题">${tabs}</div></div>
      <article class="mp-lead-card">
        <figure class="mp-lead-media">
          ${plate.external?N.out(plate.url,'查看 '+plate.code+' 结构'):
            `<button type="button" class="mp-lead-figure-btn" data-mp-detail="${esc(plate.id)}" aria-label="查看 ${esc(plate.code)} 结构">
              ${N.plate(plate)}</button>`}
          <figcaption class="mp-lead-figcap"><code>${esc(plate.code)}</code>
            ${item.plate?'PDBe / RCSB PDB 生物组装体 · 离线视图为 Cα 骨架投影':esc(plate.source)}</figcaption>
        </figure>
        <div class="mp-lead-body">${N.meta(item)}
          <h2 class="mp-lead-title">${detail(item.title,item,'mp-lead-title-link')}</h2>
          <p class="mp-lead-summary">${esc(item.summary)}</p>
          <p class="mp-why-watch"><strong>为什么值得关注</strong> ${esc(item.why)}</p>
          ${N.linked(item,4)}
          <div class="mp-lead-foot"><div class="mp-action-links">
            ${N.out(item.url,'阅读原文','mp-action-solid')}${detail('专题详情',item,'mp-text-action')}
            ${item.lead.kind==='paper'&&!item.lead.external?read(item.lead):''}
          </div>${N.pin(item)}</div>
        </div>
      </article>`;
  }
  function wireItems(model,category,now=Date.now()){
    const cutoff=C.dayAt(now);
    const {maxDailyAgeDays}=S.ownLab();
    const fresh=(items,order=byDate)=>{
      const ordered=items.filter(item=>within(item.date,cutoff,Math.max(maxDailyAgeDays,21))).sort(order);
      const primary=ordered.filter(item=>within(item.date,cutoff,maxDailyAgeDays));
      return primary.length>=8?primary:ordered;
    };
    const papers=model.papers.filter(researchPaper);
    const released=model.structures.filter(item=>item.evidence==='exp');
    const stories=model.stories.filter(item=>item.category==='科研进展');
    const researchPriority=item=>Number(item.kind==='structure'||item.analysis?.mode==='b'||
      item.analysis?.mode==='curated'||item.priority>=3);
    const research=fresh([...papers,...released,...stories],(a,b)=>b.date.localeCompare(a.date)||
      researchPriority(b)-researchPriority(a)||byDate(a,b));
    const peers=fresh(model.stories.filter(item=>item.category==='同行动态'));
    const tools=[...model.tools].sort(byDate);
    const upcoming=C.upcoming(model.events.map(item=>item.event),'all',()=>false,now);
    const calendar=[...upcoming.map(event=>model.events.find(item=>item.id===event.id)),
      ...model.stories.filter(item=>item.category==='学术机会')];
    const pools=[research,peers,tools,calendar];
    if(category!=='全部')return (pools[wireTabs.indexOf(category)-1]||[]).slice(0,8);
    const leadIds=new Set(leadClusters(model,cutoff).map(item=>item.lead.id));
    const mix=[research.filter(item=>!leadIds.has(item.id)),peers,tools,calendar];
    return [0,1].flatMap(index=>mix.map(pool=>pool[index]).filter(Boolean)).slice(0,8);
  }
  const wireItem=item=>`<article class="mp-wire-item">
    <div class="mp-wire-meta"><span class="mp-cat-dot ${({'同行动态':'is-peer','AI 科研':'is-ai','学术机会':'is-opp'})[item.category]||''}"></span>
    <span class="mp-wire-cat" title="${esc(item.source)}">${esc(N.sourceLabel(item))}</span><time class="mp-wire-date">${esc(item.date)}</time></div>
    ${detail(item.title,item,'mp-wire-title')}${N.pin(item,'mp-wire-save',false)}</article>`;
  function recommended(direction='',limit=5,cutoff=today()){
    const model=N.catalog();
    const {separateFromDaily,maxDailyAgeDays=14}=S.ownLab();
    const fallbackDays=Math.max(maxDailyAgeDays,21);
    const pool=model.papers.filter(item=>within(item.date,cutoff,30)&&
      (!direction||item.directions?.includes(direction))&&
      !(separateFromDaily&&ageDays(item.date,cutoff)>7&&S.matchOwnLab(item))&&isCompleteEssentialRead(item));
    const boundaries=[...new Set([maxDailyAgeDays,fallbackDays,30])];
    const options={direction,now:Date.parse(cutoff+'T15:59:59Z')};
    const chosen=[], taken=new Set();
    for(const days of boundaries){
      const tier=pool.filter(item=>within(item.date,cutoff,days)&&!taken.has(item.id));
      for(const entry of N.recommend(tier,{...options,limit:limit-chosen.length})){
        chosen.push(entry);
        taken.add(entry.item.id);
      }
      if(chosen.length>=limit)break;
    }
    return chosen;
  }
  function readRow({item,reason,explore},index){
    const related=N.catalog().structures.find(plate=>plate.paper===item.id&&plate.evidence==='exp');
    const inMeeting=hasMeeting(item);
    const en=N.englishTitle(item);
    return `<article class="mp-read-item">
      <div class="mp-read-rank"><span class="mp-read-num">${String(index+1).padStart(2,'0')}</span>
        <span class="mp-read-kind ${item.status==='预印本'?'is-preprint':''}">${esc(item.status)}</span></div>
      <div class="mp-read-main">${N.meta(item)}
        <h3 class="mp-read-zh">${detail(item.title,item,'mp-read-title-btn')}</h3>
        ${en?`<p class="mp-read-en">${esc(en)}</p>`:''}
        <p class="mp-read-authors">${esc([item.record.authorString,item.affiliation].filter(Boolean).join(' · '))}</p>
        <p class="mp-direction-label">${esc(item.directions.join(' · '))}</p>
        <div class="mp-read-grid"><div class="mp-read-col"><strong>速览</strong><p>${esc(item.summary)}</p></div>
          <div class="mp-read-col"><strong>推荐理由</strong><p>${esc(item.why)}</p>
            ${reason||explore?`<small>${esc(explore?'跨方向探索':reason)}</small>`:''}</div></div>
      </div>
      <div class="mp-read-aside">
        ${related?`<button type="button" class="mp-read-struct-thumb" data-mp-detail="${esc(related.id)}">
          ${N.plate(related)}<span>${esc(related.code)}</span></button>`:''}
        <div class="mp-read-actions">${N.out(item.url,item.record.doi?'DOI / 原文':'原文')}${read(item)}${N.pin(item)}
          <button type="button" class="mp-text-action" data-mp-meeting="${esc(item.id)}" aria-pressed="${inMeeting}">${icon('people')}<span>${inMeeting?'移出组会':'加入组会'}</span></button>
        </div>
      </div>
    </article>`;
  }
  function peers(selected){
    const model=N.catalog();
    const lab=S.ownLab();
    const buckets=new Map(S.following().map(entity=>[S.entityKey(entity),[]]));
    const own=[];
    for(const item of [...model.stories,...model.papers,...model.events,...model.structures,...model.tools].sort(byDate)){
      const reason=S.matchOwnLab(item)||S.matchOwnLab(model.items.get(item.paper));
      if(reason&&item.date<=today())own.push({item,entity:lab,reason});
      for(const match of N.peerMatches(item)){
        buckets.get(S.entityKey(match.entity))?.push({item,...match});
      }
    }
    const pools=selected?[buckets.get(selected)||[]]:[...buckets.values()];
    const verified=match=>Number(match?.reason.includes('ORCID')||false);
    for(const pool of pools)pool.sort((a,b)=>verified(b)-verified(a));
    pools.sort((a,b)=>verified(b[0])-verified(a[0]));
    const matching=[], used=new Set();
    while(selected!==ownLabTab&&matching.length<6&&pools.some(pool=>pool.length)){
      for(const pool of pools){
        while(pool.length&&used.has(pool[0].item.id))pool.shift();
        if(!pool.length)continue;
        const match=pool.shift();
        matching.push(match);
        used.add(match.item.id);
        if(matching.length===6)break;
      }
    }
    return (selected===ownLabTab?own:matching).map(({item,entity,reason})=>`<article class="mp-peer-item">
      <div class="mp-peer-top"><b class="mp-peer-entity">${esc(entity.name)}</b><span class="mp-verify-tag">${icon('check')}${esc(reason)}</span></div>
      ${detail(item.title,item,'mp-peer-title')}${N.meta(item)}
      ${item.summary?`<p class="mp-peer-desc">${esc(item.summary)}</p>`:''}
    </article>`).join('')||msg('快照内没有该关注对象的匹配记录。');
  }
  function calendarRow(item,now){
    const event=item.event, date=C.displayDay(event), countdown=C.countdown(event,now);
    const month=Number(date.slice(5,7)),day=Number(date.slice(8,10));
    return `<article class="mp-cal-item ${urgent(countdown)?'is-urgent':''}">
      <time class="mp-cal-leaf" datetime="${date}"><small>${month} 月</small><b>${day}</b></time>
      <div class="mp-cal-body">${detail(item.title,item,'mp-cal-title')}
        <p class="mp-cal-meta">${esc([item.source,event.type,event.zone].join(' · '))}</p>
        <p class="mp-cal-meta">${esc(C.period(event))}</p></div>
      <div class="mp-cal-right"><strong class="mp-countdown">${esc(countdown)}</strong><div class="mp-cal-tools">
        <button type="button" class="mp-icon-btn" data-mp-ics="${esc(item.id)}" title="下载 .ics" aria-label="下载 .ics">${icon('download')}</button>
        <a target="_blank" rel="noopener noreferrer" class="mp-icon-btn" href="${esc(item.url)}" title="原始公告" aria-label="原始公告">${icon('external')}</a>
        ${N.pin(item,'mp-icon-btn',false)}</div></div>
    </article>`;
  }
  function structureRow(item){
    const evidence=item.evidence==='pred'?'预测模型':'实验结构';
    const paper=item.paper&&N.catalog().items.get(item.paper);
    return `<article class="mp-struct-card">
      <div class="mp-struct-head"><code class="mp-struct-id">${esc(item.code)}</code><span class="mp-struct-evidence is-${item.evidence}">${evidence}</span></div>
      <button type="button" class="mp-struct-plate" data-mp-detail="${esc(item.id)}" aria-label="查看 ${esc(item.code)} 结构">${N.plate(item)}</button>
      ${detail(item.title,item,'mp-struct-name')}
      <p class="mp-struct-species">${esc(item.species||'物种见原始条目')}</p>
      <p class="mp-struct-spec">${esc([item.method,item.resolution&&item.resolution+' Å',item.date||'模型生成 '+item.modelDate].filter(Boolean).join(' · '))}</p>
      ${item.status==='待发表结构'?'<p class="mp-status-text is-structure">待发表结构</p>':''}
      <div class="mp-struct-foot">${N.structureActions(item)}${paper?detail('关联论文',paper,'mp-text-action'):''}${N.pin(item,'mp-icon-btn',false)}</div>
    </article>`;
  }
  function plates(model,filter){
    const all=[...model.structures].sort(byDate);
    const experimental=all.filter(item=>item.evidence==='exp');
    const predicted=all.filter(item=>item.evidence==='pred');
    if(filter==='pred')return predicted;
    if(filter==='exp')return experimental;
    return [...experimental.slice(0,predicted.length?3:4),...predicted.slice(0,1)];
  }
  function toolsRadar(item){
    return `<article class="mp-tool-item">
      <div class="mp-tool-head"><span class="mp-tool-brand"><i class="mp-tool-mark">${window.toolMarks[item.mark]||icon('lab')}</i>${esc(item.tool)}</span>
        <code class="mp-tool-ver">${esc(item.version)}</code></div>
      ${detail(item.title,item,'mp-tool-title')}
      <div class="mp-tool-points"><div><strong>更新内容</strong> ${esc(item.sourceSummary||item.summary)}</div>
        <div class="is-impact"><strong>实际影响</strong> ${esc(item.impact)}</div></div>
      <div class="mp-tool-foot"><time>${esc(item.date)}</time>${N.out(item.url,'官方发布')}${N.guide(item)}</div>
    </article>`;
  }
  let portalRoot, portalState;
  function mountPortal(root,state){
    portalRoot=root;portalState=state;
    const model=N.catalog();
    const date=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'full'}).format(Date.now());
    const pending=N.sourceRows().some(s=>['partial','failed','stale'].includes(s.state));
    const prefs=S.preferences();
    root.innerHTML=`<header class="mp-masthead">
      <div class="mp-mast-left"><span class="mp-mast-kicker">植研集</span><h1 class="mp-mast-title">植物科学科研门户</h1>
        <time class="mp-mast-date" datetime="${today()}">${date} · 北京时间</time>
        <span class="mp-mast-pulse"><b>${model.clusters.length}</b> 个专题 · <b>${recommended().length}</b> 篇荐读</span></div>
      <div class="mp-mast-right">
        <button class="mp-health-btn" type="button" data-mp-health><span class="mp-health-dot ${pending?'is-warn':''}"></span>数据源状态</button>
        <a class="mp-action-outline" id="openMorningRoute" href="#morning" data-page="morning">${icon('sun')}独立早报页</a>
        <a class="mp-action-outline" id="openPersonalize" href="#subscriptions" data-page="subscriptions">${icon('tune')}个性化设置</a>
      </div></header>
      <div class="mp-focus-strip"><div class="mp-focus-list"><span class="mp-focus-label">研究方向</span>
        ${directions.map(([id,label])=>`<button class="mp-focus-item" type="button" data-mp-focus="${esc(id)}"
          aria-pressed="${(state.focus||'')===id}">${esc(label)}</button>`).join('')}</div>
        ${prefs.school?`<span class="mp-persona-bar">${icon('people')}${esc(prefs.school)}</span>`:''}</div>
      <div class="mp-top-grid"><section class="mp-lead" aria-label="今日头条"></section>${divider}
        <section class="mp-wire"><header class="mp-wire-head"><h2 class="mp-section-title">${icon('radio')}科研快讯</h2>
          ${N.route('news','科研资讯','mp-more-link','arrow')}</header><div class="mp-wire-content"></div></section>
      </div>
      <section class="mp-section" id="mpReads"></section>
      <div class="mp-mid-grid"><section id="mpPeers"></section>${divider}<section id="mpCalendar"></section></div>
      <section class="mp-section" id="mpStructures"></section>
      <section class="mp-section" id="mpToolsRadar">${section('AI 科研与工具动态','spark')}
        <div class="mp-tools-grid">${[...model.tools].sort(byDate).map(toolsRadar).join('')}</div></section>`;
    updateLead();updateWire();updateReads();updatePeers();updateCalendar();updateStructures();
  }
  function updateLead(){
    const clusters=leadClusters(N.catalog());
    const item=clusters.find(x=>x.id===portalState.cluster)||
      (portalState.focus&&N.recommend(clusters,{direction:portalState.focus,limit:1,explore:false})[0]?.item)||clusters[0];
    $('.mp-lead',portalRoot).innerHTML=item?headline(item,clusters):msg('当前快照暂无证据完整的头条专题。');
  }
  function updateWire(){
    const selected=portalState.wire||'全部',items=wireItems(N.catalog(),selected);
    $('.mp-wire-content',portalRoot).innerHTML=N.tabs(wireTabs,selected,'wire','mp-wire-tabs')+
      '<div class="mp-wire-list">'+(items.map(wireItem).join('')||msg('当前快照暂无该类快讯。'))+'</div>';
  }
  function updateReads(){
    const {focus=''}=portalState, list=recommended(focus);
    $('#mpReads',portalRoot).innerHTML=section('今日荐读','book',
      '<button type="button" class="mp-action-outline" data-mp-meeting-export> '+icon('download')+'组会提纲 .md</button>')+
      N.tabs(directions,focus,'focus','mp-read-tabs')+
      '<div class="mp-reads-list">'+(list.map(readRow).join('')||msg('该方向暂未收录资料完整的双语荐读。'))+'</div>';
    syncMeeting();
  }
  function updatePeers(){
    const following=S.following(), lab=S.ownLab();
    const selected=portalState.peer===ownLabTab&&!lab.enabled?'':portalState.peer||'';
    const entries=following.map(entity=>[S.entityKey(entity),entity.name]);
    const labEntry=lab.enabled?[[ownLabTab,'本课题组 · '+lab.name]]:[];
    $('#mpPeers',portalRoot).innerHTML=section('本课题组与同行追踪','people',N.route('subscriptions','课题组设置','mp-more-link','arrow'))+
      N.tabs([...labEntry,['','全部'],...entries],selected,'peer')+
      '<p class="mp-peer-note">'+icon('info')+'身份匹配优先核对 ORCID、姓名和机构。方向和关键词按条目内容匹配。'+
      '</p><div class="mp-peer-list">'+peers(selected)+'</div>';
  }
  function updateCalendar(){
    const selected=portalState.calendar||'all',now=Date.now();
    const model=N.catalog(), byId=new Map(model.events.map(item=>[item.id,item]));
    if(selected==='saved'){
      for(const item of N.savedItems())if(item.event&&!byId.has(item.id))byId.set(item.id,item);
    }
    const items=C.upcoming([...byId.values()].map(item=>item.event),selected,N.bookmarked,now);
    const limit=portalState.calendarLimit||5;
    $('#mpCalendar',portalRoot).innerHTML=section('学术日历','calendar')+N.tabs(C.filters,selected,'calendar')+
      '<div class="mp-cal-list">'+(items.slice(0,limit).map(event=>calendarRow(byId.get(event.id),now)).join('')||msg('这个时段暂无未过期的学术机会。'))+
      '</div>'+(items.length>limit?N.button('显示更多日程','calendar-more','more','mp-more-link','arrow'):'');
  }
  function updateStructures(){
    const selected=portalState.structure||'all',items=plates(N.catalog(),selected);
    $('#mpStructures',portalRoot).innerHTML=section('蛋白结构速递','layers',N.tabs(structures,selected,'structure'))+
      '<div class="mp-struct-grid">'+(items.map(structureRow).join('')||msg('暂无该类结构。'))+'</div>';
  }
  function syncMeeting(){
    const model=N.catalog();
    for(const button of $$('[data-mp-meeting]')){
      const item=model.items.get(button.dataset.mpMeeting), added=item&&hasMeeting(item);
      button.setAttribute('aria-pressed',Boolean(added));button.lastElementChild.textContent=added?'移出组会':'加入组会';
    }
    const download=$('[data-mp-meeting-export]');
    if(download)download.disabled=!frontier.getCompareSelection().length;
  }
  function buildEditionView(state,now=Date.now()){
    const currentDay=C.dayAt(now);
    const model=N.catalog(), briefing=newsData.digests.briefing;
    const isExpired=item=>{
      const event=(item.kind==='calendar'&&model.items.get(item.id)?.event)||item.event;
      return event?C.expired(event,now):item.kind==='calendar'&&item.date<currentDay;
    };
    const hasBriefing=Array.isArray(briefing?.itemIds)||Array.isArray(briefing?.sections);
    const available=[currentDay,briefing?.date,newsData.snapshot.checked,...model.papers.filter(item=>item.digest&&item.date<=currentDay)
      .sort(byDate).slice(0,20).map(x=>x.date)];
    const recent=[...new Set(available.filter(date=>date<=currentDay))].sort().reverse().slice(0,9);
    const dates=briefing?.date<=currentDay&&!recent.includes(briefing.date)?[...recent,briefing.date]:recent;
    const date=dates.includes(state.editionDate)?state.editionDate:hasBriefing&&dates.includes(briefing.date)?briefing.date:dates[0];
    const expanded=state.editionMode==='detail';
    const current=hasBriefing&&briefing.date===date;
    const agent=current&&state.editionOrder!=='profile';
    const lead=agent?model.items.get(briefing.topicIds?.[0]):
      N.recommend(model.clusters.filter(item=>isCompleteLeadCluster(item)&&item.date<=date),{limit:1,explore:false,
        now:Date.parse(date+'T15:59:59Z')})[0]?.item;
    const cluster=lead&&!isExpired(lead)?lead:null;
    const title=agent&&briefing.title||'科研早报';
    const sections=agent?(briefing.sections||[]).filter(section=>Array.isArray(section.itemIds)):[];
    if(agent){
      const listed=new Set(sections.flatMap(section=>section.itemIds));
      const remaining=(briefing.itemIds||[]).filter(id=>!listed.has(id));
      if(remaining.length)sections.push({title:'重点阅读',itemIds:remaining});
    }
    const seen=new Set(), expired=new Set();
    const {separateFromDaily}=S.ownLab();
    const reading=(agent?sections.map(section=>{
      const explore=section.id==='explore'||/跨方向/.test(section.title||'');
      const entries=section.itemIds.map(id=>model.editionItems.get(id)).filter(Boolean)
        .map(item=>({item,explore:explore||item.explore}));
      return [explore?'跨方向探索':section.title||'重点阅读',entries];
    }):[['荐读论文',recommended('',expanded?5:3,date)]]).map(([heading,entries])=>[heading,entries.filter(({item})=>{
      if(isExpired(item)){
        expired.add(item.id);
        return false;
      }
      if(seen.has(item.id)||(separateFromDaily&&item.kind==='paper'&&ageDays(item.date,date)>7&&S.matchOwnLab(item)))return false;
      seen.add(item.id);
      return true;
    })]);
    const expiredHidden=expired.size;
    const activeEntries=reading.flatMap(([,entries])=>entries);
    const summary=agent&&(expiredHidden===0?briefing.summary:activeEntries.length?
      `本期选入 ${activeEntries.length} 条资讯（已自动隐藏 ${expiredHidden} 条已截止机会），其中 ${activeEntries.filter(entry=>entry.explore).length} 条为跨方向阅读。`:
      '本期选入条目均已截止或暂无可选条目。');
    const events=C.upcoming(model.events.map(item=>item.event),'all',()=>false,now)
      .map(event=>model.items.get(event.id)).filter(item=>item&&!isExpired(item)&&!seen.has(item.id)).slice(0,3);
    for(const item of events)seen.add(item.id);
    const tools=[...model.tools].sort(byDate).filter(item=>item.date<=date&&!seen.has(item.id)).slice(0,expanded?4:2);
    const blocks=[...reading,['近期学术机会',events.map(item=>({item}))],['工具动态',tools.map(item=>({item}))]];
    const explanations=item=>expanded?[item.summary,item.why&&'为什么值得关注 '+item.why].filter(Boolean):[];
    return {date,dates,current,agent,expanded,title,cluster,summary,blocks,explanations};
  }
  function mountEdition(root,state,view=buildEditionView(state)){
    const {date,dates,current,agent,expanded,title,cluster,summary,blocks,explanations}=view;
    const itemLink=(item,cls)=>item.external?N.out(item.url,item.title,cls):detail(item.title,item,cls);
    const block=([heading,entries])=>entries.length?`<section class="mp-edition-block"><h2>${esc(heading)}</h2><ul>${entries.map(({item,explore})=>
      `<li>${itemLink(item,'mp-text-action')}${explore&&heading!=='跨方向探索'?'<small>跨方向探索</small>':''}${N.meta(item)}
        ${explanations(item).map(text=>`<p>${esc(text)}</p>`).join('')}</li>`).join('')}</ul></section>`:'';
    root.innerHTML=`<article class="mp-edition-paper">
      <header class="mp-edition-header"><a href="#portal" data-page="portal" class="mp-more-link">${icon('arrow')}返回首页</a>
        <h1 class="mp-mast-title">${icon('sun')}${esc(title)}</h1><time datetime="${date}">${date} · 北京时间</time></header>
      <div class="mp-edition-controls">
        <label>刊期 <select class="field" id="mpEditionDate">${dates.map(d=>`<option ${d===date?'selected':''}>${d}</option>`).join('')}</select></label>
        ${current?N.tabs([['agent','当期选编'],['profile','按我的画像重排']],agent?'agent':'profile','edition-order'):''}
        ${N.tabs([['quick','一分钟晨读'],['detail','展开解读']],expanded?'detail':'quick','edition-mode')}
        ${N.button('导出早报 .md','edition-export',date,'mp-action-outline','download')}
      </div>
      <div class="mp-edition-summary-box">${summary?`<p>${esc(summary)}</p>`:''}
        ${cluster?`<h2>${itemLink(cluster,'mp-stream-title')}</h2><p>${esc(cluster.summary)}</p>`:
        '<p>该刊期暂无已核对的头条专题。</p>'}
        <small>${agent?'资讯 Agent 选编':'按我的画像重排'} · 记录日期与来源随条目列出</small></div>
      ${blocks.map(block).join('')}
    </article>`;
    $('#mpEditionDate',root).onchange=event=>{state.editionDate=event.target.value;mountEdition(root,state);$('#mpEditionDate',root).focus();};
    root.onclick=event=>{
      const control=event.target.closest('[data-mp-edition-mode],[data-mp-edition-order]');
      if(control){
        const {mpEditionMode,mpEditionOrder}=control.dataset;
        if(mpEditionMode)state.editionMode=mpEditionMode;
        if(mpEditionOrder)state.editionOrder=mpEditionOrder;
        mountEdition(root,state);
        const attribute=mpEditionMode?'mode':'order';
        $(`[data-mp-edition-${attribute}][aria-pressed=true]`,root)?.focus();
        return;
      }
      if(event.target.closest('[data-mp-edition-export]')){
        const freshView=buildEditionView(state,Date.now());
        mountEdition(root,state,freshView);
        $('[data-mp-edition-export]',root)?.focus();
        const {title,date,summary,cluster,blocks,explanations}=freshView;
        const link=item=>`[${item.title.replace(/[\\\[\]]/g,'\\$&')}](<${item.url}>)`;
        const line=({item,explore},heading)=>{
          const notice=N.correctionNotice(item);
          const fields=[N.sourceLabel(item),N.dateLabel(item),item.status,explore&&heading!=='跨方向探索'&&'跨方向探索',
            notice&&(notice.url?`原文有更正 · [核对更正通知](<${notice.url}>)`:'原文有更正')].filter(Boolean);
          return `- ${link(item)}${fields.length?' · '+fields.join(' · '):''}`+
            explanations(item).map(text=>'\n\n  '+text.replace(/\n/g,'\n  ')).join('');
        };
        const md=[`# ${title}`,`${date} · 北京时间`,summary,
          cluster?`## ${link(cluster)}\n\n${cluster.summary}`:'该刊期暂无已核对的头条专题。',
          ...blocks.map(([heading,entries])=>entries.length?'## '+heading+'\n\n'+entries.map(entry=>line(entry,heading)).join('\n'):'')]
          .filter(Boolean).join('\n\n')+'\n';
        frontier.downloadText('PlantKit-科研早报-'+date+'.md',md,'text/markdown;charset=utf-8');
      }
    };
  }
  function portalAction(control){
    if(!portalRoot?.contains(control))return;
    const d=control.dataset;
    const transitions=[
      ['mpCluster','cluster',updateLead],['mpWire','wire',updateWire],['mpPeer','peer',updatePeers],
      ['mpCalendar','calendar',updateCalendar],['mpStructure','structure',updateStructures]
    ];
    const focus=document.activeElement===control;
    for(const [attr,key,update] of transitions){
      if(d[attr]===undefined)continue;
      portalState[key]=d[attr];
      if(key==='calendar')portalState.calendarLimit=5;
      update();
      if(focus)$$('[aria-pressed=true]',portalRoot).find(el=>el.dataset[attr]===d[attr])?.focus();
      return;
    }
    if(d.mpFocus!==undefined){
      portalState.focus=d.mpFocus;portalState.cluster='';
      updateLead();updateReads();
      $$('[data-mp-focus]',portalRoot).forEach(el=>el.setAttribute('aria-pressed',el.dataset.mpFocus===portalState.focus));
      if(focus&&!document.contains(control))$$('#mpReads [data-mp-focus]').find(el=>el.dataset.mpFocus===d.mpFocus)?.focus();
    }
    if(d.mpCalendarMore!==undefined){
      portalState.calendarLimit=(portalState.calendarLimit||5)+8;updateCalendar();
      if(focus)($('[data-mp-calendar-more]',portalRoot)||$('#mpCalendar .mp-cal-item:last-child .mp-cal-title',portalRoot))?.focus();
    }
  }
  function refreshBookmarks(){
    if(portalRoot&&!portalRoot.hidden&&portalState.calendar==='saved')updateCalendar();
  }
  globalThis.PlantMorning={mountPortal,mountEdition,portalAction,syncMeeting,refreshBookmarks};
})();
