(() => {
  const N=PlantNews,C=PlantCalendar,S=PlantSubscriptions;
  const wireTabs=['全部','科研进展','同行动态','AI 科研','学术机会'];
  const directions=[['','全部方向'],...S.directions];
  const structures=[['all','全部'],['exp','实验结构'],['pred','预测模型']];
  const divider='<div class="mp-vrule" aria-hidden="true"></div>';
  const today=()=>C.dayAt(Date.now());
  const byDate=(a,b)=>(b.date||b.modelDate||'').localeCompare(a.date||a.modelDate||'')||a.id.localeCompare(b.id);
  const section=(title,glyph,actions='')=>`<header class="mp-section-head"><h2 class="mp-section-title">${icon(glyph)}${title}</h2>${actions}</header>`;
  const detail=(label,item,cls)=>N.button(label,'detail',item.id,cls);
  const read=item=>N.button('精读','read',item.id,'mp-text-action','book');
  const msg=label=>'<p class="mp-empty">'+label+'</p>';
  const urgent=value=>/今日|剩 [1-3] 天/.test(value);
  const hasMeeting=item=>frontier.getCompareSelection().some(r=>PlantDiscovery.identity(r)===PlantDiscovery.identity(item.record));
  function headline(item){
    const model=N.catalog();
    const tabs=model.clusters.map(cluster=>`<button type="button" class="mp-cluster-num" data-mp-cluster="${esc(cluster.id)}"
      aria-pressed="${item.id===cluster.id}" title="${esc(cluster.title)}">${esc(cluster.short)}</button>`).join('');
    return `<div class="mp-lead-bar"><span class="mp-lead-tag">${icon('layers')}今日头条</span>
      <div class="mp-cluster-switcher" role="group" aria-label="切换头条专题">${tabs}</div></div>
      <article class="mp-lead-card">
        <figure class="mp-lead-media">
          <button type="button" class="mp-lead-figure-btn" data-mp-detail="${esc(item.plate.id)}" aria-label="查看 ${esc(item.plate.code)} 结构">
            ${N.plate(item.plate)}
          </button>
          <figcaption class="mp-lead-figcap"><code>${esc(item.plate.code)}</code>
            RCSB PDB 组装体 · 离线视图为 Cα 骨架投影</figcaption>
        </figure>
        <div class="mp-lead-body">${N.meta(item)}
          <h2 class="mp-lead-title">${detail(item.title,item,'mp-lead-title-link')}</h2>
          <p class="mp-lead-summary">${esc(item.summary)}</p>
          <p class="mp-why-watch"><strong>为什么值得关注</strong> ${esc(item.why)}</p>
          ${N.linked(item)}
          <div class="mp-lead-foot"><div class="mp-action-links">
            ${N.out(item.url,'阅读原文','mp-action-solid')}${detail('专题详情',item,'mp-text-action')}${read(item.lead)}
          </div>${N.pin(item)}</div>
        </div>
      </article>`;
  }
  function wireItems(model,category,now=Date.now()){
    const papers=model.papers.filter(item=>item.digest||item.why).filter(item=>item.date<=C.dayAt(now));
    const research=[...model.clusters,...papers].sort(byDate);
    const peers=model.stories.filter(item=>item.category==='同行动态').sort(byDate);
    const tools=[...model.tools].sort(byDate);
    const upcoming=C.upcoming(model.events.map(item=>item.event),'all',()=>false,now);
    const calendar=[...upcoming.map(event=>model.events.find(item=>item.id===event.id)),
      ...model.stories.filter(item=>item.category==='学术机会')];
    const pools=[research,peers,tools,calendar];
    if(category!=='全部')return (pools[wireTabs.indexOf(category)-1]||[]).slice(0,8);
    const leadIds=new Set(model.clusters.map(item=>item.lead.id));
    const mix=[research.filter(item=>!leadIds.has(item.id)),peers,tools,calendar];
    return [0,1].flatMap(index=>mix.map(pool=>pool[index]).filter(Boolean)).slice(0,8);
  }
  const wireItem=item=>`<article class="mp-wire-item">
    <div class="mp-wire-meta"><span class="mp-cat-dot ${({'同行动态':'is-peer','AI 科研':'is-ai','学术机会':'is-opp'})[item.category]||''}"></span>
      <span class="mp-wire-cat">${esc(item.source)}</span><time class="mp-wire-date">${esc(item.date)}</time></div>
    ${detail(item.title,item,'mp-wire-title')}${N.pin(item,'mp-wire-save',false)}</article>`;
  function recommended(direction='',limit=5,cutoff=today()){
    const model=N.catalog();
    const pool=model.papers.filter(item=>item.date<=cutoff&&item.summary&&item.why&&
      ['正式发表','预印本'].includes(item.status)&&(!direction||item.directions.includes(direction)));
    const attributed=pool.filter(item=>item.affiliation&&item.record.authorString);
    return N.recommend(attributed.length>=limit?attributed:pool,{direction,limit,now:Date.parse(cutoff+'T15:59:59Z')});
  }
  function readRow({item,reason,explore},index){
    const related=N.catalog().structures.find(plate=>plate.paper===item.id&&plate.evidence==='exp');
    const inMeeting=hasMeeting(item);
    return `<article class="mp-read-item">
      <div class="mp-read-rank"><span class="mp-read-num">${String(index+1).padStart(2,'0')}</span>
        <span class="mp-read-kind ${item.status==='预印本'?'is-preprint':''}">${esc(item.status)}</span></div>
      <div class="mp-read-main">${N.meta(item)}
        <h3 class="mp-read-zh">${detail(item.title,item,'mp-read-title-btn')}</h3>
        ${item.en!==item.title?`<p class="mp-read-en">${esc(item.en)}</p>`:''}
        <p class="mp-read-authors">${esc([item.record.authorString,item.affiliation||'作者机构见原文'].filter(Boolean).join(' · '))}</p>
        <p class="mp-direction-label">${esc(item.directions.join(' · '))}</p>
        <div class="mp-read-grid"><div class="mp-read-col"><strong>核心发现</strong><p>${esc(item.summary)}</p></div>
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
    const matching=[...model.stories,...model.papers,...model.events].sort(byDate).flatMap(item=>
      N.peerMatches(item).filter(match=>!selected||S.entityKey(match.entity)===selected).slice(0,1).map(match=>({item,...match})));
    return matching.slice(0,6).map(({item,entity,reason})=>`<article class="mp-peer-item">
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
      <div class="mp-tool-points"><div><strong>更新内容</strong> ${esc(item.summary)}</div>
        <div class="is-impact"><strong>实际影响</strong> ${esc(item.impact)}</div></div>
      <div class="mp-tool-foot"><time>${esc(item.date)}</time>${N.out(item.url,'官方发布')}${N.guide(item)}</div>
    </article>`;
  }
  let portalRoot, portalState;
  function mountPortal(root,state){
    portalRoot=root;portalState=state;
    const model=N.catalog();
    const date=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'full'}).format(Date.now());
    const pending=N.sourceRows().some(s=>s.state==='partial'||s.state==='failed');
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
    const {clusters}=N.catalog();
    const item=clusters.find(x=>x.id===portalState.cluster)||
      N.recommend(clusters,{direction:portalState.focus,limit:1,explore:false})[0]?.item||clusters[0];
    $('.mp-lead',portalRoot).innerHTML=item?headline(item):msg('当前快照没有可用专题。');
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
      '<div class="mp-reads-list">'+(list.map(readRow).join('')||msg('该方向暂未收录带解读的论文。'))+'</div>';
    syncMeeting();
  }
  function updatePeers(){
    const following=S.following(), selected=portalState.peer||'';
    const entries=following.map(entity=>[S.entityKey(entity),entity.name]);
    $('#mpPeers',portalRoot).innerHTML=section('同行课题组追踪','people',N.route('subscriptions','关注管理','mp-more-link','arrow'))+
      N.tabs([['','全部'],...entries],selected,'peer')+
      '<p class="mp-peer-note">'+icon('info')+'身份匹配优先使用 ORCID，并核对姓名与机构。'+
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
  function mountEdition(root,state){
    const model=N.catalog(), available=[today(),newsData.snapshot.checked,...model.papers.filter(item=>item.digest&&item.date<=today())
      .sort(byDate).slice(0,20).map(x=>x.date)];
    const dates=[...new Set(available.filter(date=>date<=today()))].sort().reverse().slice(0,9);
    const date=dates.includes(state.editionDate)?state.editionDate:dates[0];
    const expanded=state.editionMode==='detail';
    const cluster=[...model.clusters].sort(byDate).find(item=>item.date<=date);
    const reads=recommended('',expanded?5:3,date);
    const events=C.upcoming(model.events.map(item=>item.event),'all',()=>false,Date.parse(date+'T04:00:00Z')).slice(0,3)
      .map(event=>model.items.get(event.id));
    const tools=[...model.tools].sort(byDate).filter(item=>item.date<=date).slice(0,expanded?4:2);
    const block=(title,items)=>items.length?`<section class="mp-edition-block"><h2>${title}</h2><ul>${items.map(item=>
      `<li>${detail(item.title,item,'mp-text-action')}${N.meta(item)}
        ${expanded&&item.summary?`<p>${esc(item.summary)}</p>`:''}</li>`).join('')}</ul></section>`:'';
    root.innerHTML=`<article class="mp-edition-paper">
      <header class="mp-edition-header"><a href="#portal" data-page="portal" class="mp-more-link">${icon('arrow')}返回首页</a>
        <h1 class="mp-mast-title">${icon('sun')}科研早报</h1><time datetime="${date}">${date} · 北京时间</time></header>
      <div class="mp-edition-controls">
        <label>刊期 <select class="field" id="mpEditionDate">${dates.map(d=>`<option ${d===date?'selected':''}>${d}</option>`).join('')}</select></label>
        ${N.tabs([['quick','一分钟晨读'],['detail','展开解读']],expanded?'detail':'quick','edition-mode')}
        ${N.button('导出早报 .md','edition-export',date,'mp-action-outline','download')}
      </div>
      <div class="mp-edition-summary-box">${cluster?`<h2>${detail(cluster.title,cluster,'mp-stream-title')}</h2><p>${esc(cluster.summary)}</p>`:
        '<p>该刊期暂无已核对的头条专题。</p>'}
        <small>根据公开快照编排 · 记录日期与来源随条目列出</small></div>
      ${block('荐读论文',reads.map(x=>x.item))}${block('近期学术机会',events)}${block('工具动态',tools)}
    </article>`;
    $('#mpEditionDate',root).onchange=event=>{state.editionDate=event.target.value;mountEdition(root,state);$('#mpEditionDate',root).focus();};
    root.onclick=event=>{
      const mode=event.target.closest('[data-mp-edition-mode]');
      if(mode){
        state.editionMode=mode.dataset.mpEditionMode;mountEdition(root,state);
        $$('[data-mp-edition-mode]',root).find(button=>button.dataset.mpEditionMode===state.editionMode)?.focus();
      }
      if(event.target.closest('[data-mp-edition-export]')){
        const line=item=>`- [${item.title}](${item.url}) · ${item.source} · ${item.event?C.period(item.event):item.date} · ${item.status}`;
        const md=[`# 植研集科研早报 · ${date}`,cluster&&`## ${cluster.title}\n\n${cluster.summary}\n\n${line(cluster)}`,
          ...[['荐读论文',reads.map(x=>x.item)],['近期学术机会',events],['工具动态',tools]].map(([heading,items])=>
            items.length?'## '+heading+'\n\n'+items.map(line).join('\n'):'')].filter(Boolean).join('\n\n')+'\n';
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
