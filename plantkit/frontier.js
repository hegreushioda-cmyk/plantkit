// One public data set for the feed, library and reader. Personal annotations stay in readingList.
const frontier=(()=>{
  const D=PlantDiscovery,P=PlantPersonal,S=PlantStudio,{snapshot,digests}=discoveryData;
  const channels={latest:'今日前沿',week:'本周新发现',pre:'最新预印本',pdb:'最新蛋白结构',high:'高相关论文',read:'值得精读',focus:'我关注的研究方向',lab:'课题组最新成果',history:'最近阅读'};
  let data=snapshot,limit=8,busy=false,message='',status=data.states,refreshKeys=null,refreshStates=null,browserRefreshed=false;
  let profile=P.loadProfile(),showDismissed=false,lastRerank=null;
  const compareMap=new Map();
  const seenKey='plantkit:seen:v1';
  let previous,onlyNew=false,initialized=false;
  try{
    const value=JSON.parse(localStorage.getItem(seenKey));
    if(Array.isArray(value?.ids)&&Number.isFinite(Date.parse(value.lastVisit)))previous=value;
  }catch{}
  // Freeze the comparison during this visit. Reloading starts a new comparison.
  const seen=new Set(previous?.ids||snapshot.rows.map(D.identity));
  const baseline=new Set(seen);
  const isNew=r=>!seen.has(D.identity(r));
  function saveVisit(){
    for(const row of data.rows){
      const id=D.identity(row);
      baseline.delete(id);baseline.add(id);
    }
    try{localStorage.setItem(seenKey,JSON.stringify({lastVisit:new Date().toISOString(),ids:[...baseline].slice(-5000)}))}catch{}
  }
  function markSeen(r){
    const id=D.identity(r);
    seen.add(id);baseline.add(id);saveVisit();
  }
  $('#onlyNew').onclick=()=>{onlyNew=!onlyNew;reset()};
  $('#markSeen').onclick=()=>{
    data.rows.forEach(r=>seen.add(D.identity(r)));
    onlyNew=false;saveVisit();reset();
  };
  const originals=new Map(snapshot.rows.map(r=>[D.identity(r),r]));
  const lookup=r=>data.rows.find(x=>r.doi&&D.doi(r.doi)===x.doi)||
    data.rows.find(x=>r.pmid&&r.pmid===x.pmid&&(!x.doi||!r.doi))||
    (r.source==='PDB'&&!r.doi&&!r.pmid&&r.id?data.rows.find(x=>x.pdbEntries?.some(p=>p.pdbId===r.id)):undefined);
  function digest(r){
    const id=D.identity(r),d=digests[id],old=originals.get(id);
    return d&&old&&(d.promptVersion!=='xu-fulltext-1'||d.pmcid===r.pmcid)&&
      r.abstractText===old.abstractText&&r.pmid===old.pmid&&r.title===old.title&&r.revisionDate===old.revisionDate&&
      D.dateOf(r)===D.dateOf(old)&&D.typesOf(r).sort().join()===D.typesOf(old).sort().join()?d:null;
  }
  function getValidDigestsMap(rows=data.rows){
    const out={};
    for(const r of rows){const d=digest(r);if(d)out[D.identity(r)]=d;}
    return out;
  }
  const rowById=id=>data.rows.find(r=>D.identity(r)===id);
  function downloadText(filename,content,mime='text/plain;charset=utf-8'){
    const a=document.createElement('a');
    a.download=filename;
    a.href=URL.createObjectURL(new Blob([content],{type:mime}));
    document.body.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(a.href),5000);
  }
  function updateProfileUI(){
    const count=profile.seeds.length+Object.keys(profile.feedback).length;
    const badge=$('#profileCount');
    if(badge){badge.textContent=count;badge.hidden=!count;}
    const toggle=$('#togglePersonal');
    if(toggle)toggle.checked=profile.settings.enabled;
  }
  function saveProfileState(next,redraw=true){
    profile=next;
    P.saveProfile(localStorage,profile);
    updateProfileUI();
    window.dispatchEvent(new Event('profilechange'));
    if(redraw)draw();
  }
  function setFeedback(row,state){
    const next=P.setFeedback(profile,row,state);
    saveProfileState(next,true);
  }
  function toggleFeedback(row,state){
    const key=D.identity(row);
    const cur=profile.feedback[key]?.state||null;
    const next=cur===state?null:state;
    setFeedback(row,next);
    if(next==='like')toast('已标为感兴趣，将优化相似推荐');
    else if(next==='dismiss')toast('已标为不感兴趣，可随时恢复');
    else if(cur)toast('已撤销反馈');
  }
  function renderCompareBar(){
    const bar=$('#compareBar');
    if(!bar)return;
    const n=compareMap.size;
    bar.hidden=!n||deskMode.page!=='home';
    if(!n)return;
    bar.innerHTML=`<span class="compare-bar-info">已选 ${n} / 6 篇${n<2?'（再选 1 篇可对比）':''}</span>`+
      `<div class="compare-bar-actions">`+
        `<button type="button" class="cmp-go" id="barCompare" ${n<2?'disabled':''}>多篇对比</button>`+
        `<button type="button" class="cmp-alt" id="barMeeting">组会提纲 (.md)</button>`+
        `<button type="button" class="cmp-alt" id="barBib">导出 BibTeX</button>`+
        `<button type="button" class="cmp-clear" id="barClear">清空</button>`+
      `</div>`;
    $('#barCompare').onclick=()=>openCompare([...compareMap.values()]);
    $('#barMeeting').onclick=()=>{
      const rows=[...compareMap.values()];
      downloadText(`PlantKit-组会提纲-${D.dateKey()}.md`,S.exportGroupMeetingMarkdown(rows,getValidDigestsMap(rows),readingList.all(),{date:D.dateKey()}),'text/markdown;charset=utf-8');
      toast('已导出组会提纲');
    };
    $('#barBib').onclick=()=>{
      const rows=[...compareMap.values()];
      downloadText(`PlantKit-${rows.length}.bib`,S.exportBibTeX(rows),'application/x-bibtex;charset=utf-8');
      toast('已导出 BibTeX');
    };
    $('#barClear').onclick=()=>{compareMap.clear();$$('#featured [data-cmp]').forEach(el=>el.checked=false);renderCompareBar();};
  }
  function toggleCompare(row,checked){
    const id=D.identity(row);
    if(checked){
      if(!compareMap.has(id)&&compareMap.size>=6){
        toast('一次最多对比 6 篇文献');
        return false;
      }
      compareMap.set(id,row);
    }else compareMap.delete(id);
    renderCompareBar();
    return true;
  }
  function openCompare(rows){
    if(!Array.isArray(rows)||rows.length<2){toast('请至少选择 2 篇文献进行对比');return;}
    const list=rows.slice(0,6);
    const matrix=S.buildComparison(list,getValidDigestsMap(list),readingList.all());
    const toolbar=`<div class="studio-compare-toolbar"><span class="sub">共对比 ${matrix.count} 篇文献 · 含 AI 解读与个人图号证据</span>`+
      `<div class="row"><button type="button" class="soft" id="cmpDlMeeting">${icon('download')}组会提纲 (.md)</button>`+
      `<button type="button" class="ghost" id="cmpDlBib">${icon('download')}导出 BibTeX (.bib)</button></div></div>`;
    show('多篇文献对比矩阵',toolbar+S.renderComparisonHTML(matrix,esc),true);
    $('#cmpDlMeeting').onclick=()=>downloadText(`PlantKit-组会提纲-${D.dateKey()}.md`,S.exportGroupMeetingMarkdown(list,getValidDigestsMap(list),readingList.all(),{date:D.dateKey()}),'text/markdown;charset=utf-8');
    $('#cmpDlBib').onclick=()=>downloadText(`PlantKit-${list.length}.bib`,S.exportBibTeX(list),'application/x-bibtex;charset=utf-8');
  }
  function cardFootActions(r){
    const id=D.identity(r),fb=profile.feedback[id]?.state||'';
    return `<div class="card-foot-actions">`+
      `<label class="cmp-check" title="勾选加入多篇对比或组会提纲"><input type="checkbox" data-cmp="${esc(id)}" ${compareMap.has(id)?'checked':''}><span>对比</span></label>`+
      `<button type="button" class="fb-btn${fb==='like'?' is-on':''}" data-fb="like" data-fb-id="${esc(id)}" aria-pressed="${fb==='like'}" title="感兴趣">感兴趣</button>`+
      `<button type="button" class="fb-btn is-dismiss${fb==='dismiss'?' is-on':''}" data-fb="dismiss" data-fb-id="${esc(id)}" aria-pressed="${fb==='dismiss'}" title="不感兴趣">不感兴趣</button>`+
    `</div>`;
  }
  function personalMeta(r){
    const id=D.identity(r);
    const explored=!!lastRerank?.exploredIds?.has(id);
    const sc=lastRerank?.scores?.get(id);
    const showReason=sc&&(sc.feedback==='like'||sc.feedback==='dismiss'||sc.matchedSeeds?.length>0||(sc.boost>0&&!sc.reason.startsWith('未命中'))||sc.penalty>0);
    return {explored,reason:showReason?sc.reason:''};
  }
  function openProfile(){
    const drawModal=(msg='')=>{
      const counts={like:0,dismiss:0,later:0,done:0};
      const fbEntries=Object.entries(profile.feedback);
      for(const [,v] of fbEntries)if(Object.hasOwn(counts,v.state))counts[v.state]++;
      const stateZh={like:'感兴趣',dismiss:'不感兴趣',later:'稍后阅读',done:'已读'};
      const seedRows=profile.seeds.length
        ?profile.seeds.map(s=>`<div class="seed-item"><div class="seed-item-main">`+
            `<div class="seed-item-title"><span class="seed-origin">${esc(s.origin||'manual')}</span>${esc(s.title||s.doi||s.pmid||s.pmcid||s.id)}</div>`+
            `<div class="seed-item-meta">${[s.journal,s.pubYear,s.doi?'DOI '+s.doi:'',s.pmid?'PMID '+s.pmid:''].filter(Boolean).map(esc).join(' · ')||'仅标识符'}</div>`+
          `</div><button type="button" class="link" data-rm-seed="${esc(s.id)}">移除</button></div>`).join('')
        :'<div class="sub">尚未导入种子文献。粘贴 DOI / PMID / RIS / BibTeX 或上传 Zotero 导出文件，即可开启可解释个性化排序。</div>';
      const recentFb=fbEntries.sort((a,b)=>(b[1].at||'').localeCompare(a[1].at||'')).slice(0,12).map(([k,v])=>
        `<div class="profile-fb-item"><span><b>${esc(stateZh[v.state]||v.state)}</b> · ${esc(v.title||v.doi||k)}</span>`+
        `<button type="button" class="link" data-rm-fb="${esc(k)}">撤销</button></div>`).join('');
      const bareDoiCount=profile.seeds.filter(s=>s.doi&&(!s.title||!s.abstractText)).length;
      show('我的研究画像',`<div class="profile-modal">
        <div class="profile-summary">
          <span>种子文献 <b>${profile.seeds.length}</b> 篇 · 反馈 <b>${fbEntries.length}</b> 条 · 探索槽位 ~${Math.round((profile.settings.exploreRatio??0.2)*100)}%</span>
          <div class="profile-switches">
            <label><input type="checkbox" id="profEnabled" ${profile.settings.enabled?'checked':''}>启用个性化排序</label>
            <label><input type="checkbox" id="profHideDismiss" ${profile.settings.hideDismissed?'checked':''}>默认隐藏不感兴趣</label>
          </div>
        </div>
        <div class="profile-import">
          <label for="seedPaste"><b>导入种子文献</b>（支持 DOI、PMID、URL、Zotero .ris 或 .bib，仅存本机）</label>
          <textarea id="seedPaste" class="field" rows="3" placeholder="粘贴 DOI（如 10.1038/s41477-026-02377-7）、PMID、PubMed 链接，或直接粘贴 RIS / BibTeX 片段"></textarea>
          <div class="profile-import-actions">
            <button type="button" id="seedImportText" class="primary">导入文本</button>
            <button type="button" id="seedImportFile" class="soft">导入 .ris / .bib 文件</button>
            <input type="file" id="seedFileInput" accept=".ris,.bib,.bibtex,.txt" hidden>
            <button type="button" id="seedEnrich" class="ghost" ${bareDoiCount?'':'disabled'}>补全 DOI 元数据${bareDoiCount?` (${bareDoiCount})`:''}</button>
          </div>
          <div id="seedMsg" class="sub" role="status">${esc(msg||'所有画像数据仅存储在当前浏览器 plantkit:profile:v1 中。')}</div>
        </div>
        <div><h3>已导入种子 (${profile.seeds.length})</h3><div class="seed-list">${seedRows}</div></div>
        <div><h3>反馈记录 (${fbEntries.length})</h3>
          <div class="fb-summary-pills"><span>感兴趣 ${counts.like}</span><span>不感兴趣 ${counts.dismiss}</span><span>稍后阅读 ${counts.later}</span><span>已读 ${counts.done}</span></div>
          ${recentFb?`<div class="profile-fb-list" style="margin-top:8px">${recentFb}</div>`:''}
        </div>
        <div class="profile-actions">
          <button type="button" id="profClear" class="danger">清空画像</button>
          <div class="row">
            <button type="button" id="profExport" class="soft">${icon('download')}导出画像 JSON</button>
            <button type="button" id="profImportBtn" class="ghost">导入画像 JSON</button>
            <input type="file" id="profImportInput" accept=".json,application/json" hidden>
          </div>
        </div>
      </div>`,true);
      const parseAny=text=>{
        const s=String(text||'');
        if(/\bTY\s{1,2}-/.test(s))return P.parseRIS(s);
        if(/@[A-Za-z]+\s*[{(]/.test(s))return P.parseBibTeX(s);
        return P.parseIdentifiers(s);
      };
      $('#profEnabled').onchange=e=>saveProfileState({...profile,settings:{...profile.settings,enabled:e.target.checked}},true);
      $('#profHideDismiss').onchange=e=>{showDismissed=false;saveProfileState({...profile,settings:{...profile.settings,hideDismissed:e.target.checked}},true)};
      $('#seedImportText').onclick=()=>{
        const text=$('#seedPaste').value.trim();
        if(!text){$('#seedMsg').textContent='请先粘贴 DOI、PMID、URL、RIS 或 BibTeX 内容。';return;}
        const parsed=parseAny(text);
        if(!parsed.length){$('#seedMsg').textContent='未识别到有效文献记录或标识符。';return;}
        const res=P.addSeeds(profile,parsed);
        saveProfileState(res.profile,true);
        drawModal(`已导入 ${res.added} 篇种子，合并 ${res.merged} 篇，跳过 ${res.skipped} 篇。`);
      };
      $('#seedImportFile').onclick=()=>$('#seedFileInput').click();
      $('#seedFileInput').onchange=async e=>{
        const f=e.target.files?.[0];e.target.value='';
        if(!f)return;
        const text=await f.text();
        const parsed=/\.bib/i.test(f.name)?P.parseBibTeX(text):/\.ris$/i.test(f.name)?P.parseRIS(text):parseAny(text);
        if(!parsed.length){$('#seedMsg').textContent='文件中未识别到有效 RIS/BibTeX/DOI 记录。';return;}
        const res=P.addSeeds(profile,parsed);
        saveProfileState(res.profile,true);
        drawModal(`已从 ${f.name} 导入 ${res.added} 篇种子（合并 ${res.merged}，跳过 ${res.skipped}）。`);
      };
      $('#seedEnrich').onclick=async()=>{
        if(!navigator.onLine){$('#seedMsg').textContent='当前离线，无法联网补全 DOI 元数据。';return;}
        $('#seedEnrich').disabled=true;$('#seedMsg').textContent='正在通过 OpenAlex 补全 bare DOI 信息…';
        try{
          const out=await P.resolveSeedMetadata(profile.seeds);
          saveProfileState({...profile,seeds:out.seeds},true);
          drawModal(`已补全 ${out.resolved} 篇种子元数据${out.failed?`，${out.failed} 篇暂未返回`:''}。`);
        }catch{drawModal('联网补全失败，已保留原有种子数据。');}
      };
      $('#content').querySelectorAll('[data-rm-seed]').forEach(btn=>btn.onclick=()=>{
        saveProfileState(P.removeSeed(profile,btn.dataset.rmSeed),true);
        drawModal('已移除种子文献。');
      });
      $('#content').querySelectorAll('[data-rm-fb]').forEach(btn=>btn.onclick=()=>{
        const fb={...profile.feedback};delete fb[btn.dataset.rmFb];
        saveProfileState({...profile,feedback:fb},true);
        drawModal('已撤销该条反馈。');
      });
      $('#profExport').onclick=()=>downloadText(`PlantKit-画像-${D.dateKey()}.json`,P.exportProfileJSON(profile),'application/json;charset=utf-8');
      $('#profImportBtn').onclick=()=>$('#profImportInput').click();
      $('#profImportInput').onchange=async e=>{
        const f=e.target.files?.[0];e.target.value='';
        if(!f)return;
        try{
          const imported=P.importProfileJSON(await f.text());
          saveProfileState(imported,true);
          drawModal(`已恢复画像：${imported.seeds.length} 篇种子，${Object.keys(imported.feedback).length} 条反馈。`);
        }catch(err){$('#seedMsg').textContent=err?.message||'画像 JSON 解析失败。';}
      };
      $('#profClear').onclick=e=>{
        if(!e.currentTarget.dataset.sure){e.currentTarget.textContent='确认清空';e.currentTarget.dataset.sure='1';return;}
        showDismissed=false;
        saveProfileState(P.emptyProfile(),true);
        drawModal('已清空本机个人画像。');
      };
    };
    drawModal();
  }
  const cache=new WeakMap();
  function screen(r){
    if(cache.has(r))return cache.get(r);
    const g=D.assess(r),d=digest(r);
    const result={...g,d,priority:d?.priority||g.priority,grade:d?.relevanceGrade||g.grade,
      direction:d?.area||D.areas[g.area]||'方向待核',terms:g.evidence.map(m=>m.where+' · '+m.term).join(' / ')};
    cache.set(r,result);return result;
  }
  function dates(r){
    return [[r.firstPublicationDate?'首发':'发表',r.firstPublicationDate||r.publishedDate],['在线',r.electronicPublicationDate],
      ['收录',r.firstIndexDate],['PubMed 入库',r.pubmedEntryDate],['修订',r.revisionDate]].filter(v=>v[1]).map(v=>esc(v.join(' '))).join('　')||esc(r.pubYear||'日期待核');
  }
  const badges=g=>[...g.flags,g.priority,g.d?'AI 中文速读':'未生成 AI 速读'].map(f=>`<em class="${/撤稿|更正|关注声明|核对|预印本|待发表/.test(f)?'warning':f==='值得精读'?'priority':''}">${esc(f)}</em>`).join('');
  const fmtMethod=m=>m==='X-RAY'?'X-ray':m||'OTHER';
  const fmtResolution=n=>Number.isFinite(n)?n.toFixed(2).replace(/(\.\d)0$/,'$1')+' Å':'';
  const shortOrigin={citation_forward:'引用课题组论文',biblio_coupling:'共享核心参考文献',semantic_rec:'语义推荐'};
  function pdbSummary(r){
    const list=r.pdbEntries||[];
    if(!list.length)return null;
    const withRes=list.filter(p=>p.resolution!==undefined).sort((a,b)=>a.resolution-b.resolution);
    const withMethod=list.filter(p=>p.method&&p.method!=='OTHER');
    const top=withRes[0]||withMethod[0]||list[0];
    const spec=[top.method&&top.method!=='OTHER'?fmtMethod(top.method):'',fmtResolution(top.resolution)].filter(Boolean).join(' ');
    const latestDate=list.map(p=>p.releaseDate||'').filter(Boolean).sort().pop()||'';
    const uniprots=D.unique(list.flatMap(p=>p.uniprotIds||[])).slice(0,4);
    return {count:list.length,top,spec,latestDate,uniprots,list};
  }
  function v6Chips(r,compact=true){
    const out=[];
    if(r.expansionChannels?.length){
      const label=compact?r.expansionChannels.map(c=>shortOrigin[c]).filter(Boolean).join(' · '):(r.expansionReason||r.expansionChannels.map(c=>D.expansionLabels[c]).filter(Boolean).join(' · '));
      if(label)out.push(`<span class="v6-chip origin-chip">${esc(label)}</span>`);
    }
    const ps=pdbSummary(r);
    if(ps){
      const label=ps.spec?`含 ${ps.count} 个实验结构 · ${ps.spec} → 查看`:`含 ${ps.count} 个结构 → 查看`;
      out.push(`<button type="button" class="v6-chip pdb-chip" data-pdb="${esc(ps.top.pdbId)}">${esc(label)}</button>`);
    }
    const figureCount=digest(r)?.figureCount??r.figureCount;
    if(r.fulltextAvailable||figureCount){
      out.push(`<span class="v6-chip ft-chip">${figureCount?`含全文图注 (${esc(figureCount)} 图)`:'含全文'}</span>`);
    }
    return out.length?`<div class="v6-chips">${out.join('')}</div>`:'';
  }
  function structCard(r,i){
    const ps=pdbSummary(r),saved=!!readingList.get(r),pm=personalMeta(r);
    const methods=D.unique((ps?.list||[]).map(p=>p.method).filter(m=>m&&m!=='OTHER').map(fmtMethod)).join(' / ');
    const resText=fmtResolution(ps?.top?.resolution);
    const badge=[methods,resText].filter(Boolean).join(' ');
    const relDate=ps?.latestDate||D.dateOf(r);
    const pdbChips=(ps?.list||[]).slice(0,6).map(p=>`<button type="button" class="id-chip pdb-id" data-pdb="${esc(p.pdbId)}">${esc(p.pdbId)}</button>`).join('')+
      ((ps?.count||0)>6?`<span class="id-more">+${ps.count-6}</span>`:'');
    const uniChips=(ps?.uniprots||[]).map(u=>`<button type="button" class="id-chip uni-id" data-uniprot="${esc(u)}">${esc(u)}</button>`).join('');
    return `<article class="entry front-card struct-card">
      <div class="entry-meta">${isNew(r)?'<em class="new-paper">新增</em>':''}${r.pdbCategory?`<b>${esc(r.pdbCategory)}</b>`:''}${badge?`<em class="struct-method">${esc(badge)}</em>`:''}${r.tbp?'<em class="warning">待发表</em>':(r.doi?`<em>${esc(r.journalTitle||'已发表')}</em>`:'')}${ps?.count>1?`<span>${ps.count} 个结构</span>`:''}</div>
      <button class="entry-title" data-read="${i}" data-group="featured">${esc(r.title)}</button>
      <div class="front-date">${esc((r.organisms||[]).join(' · ')||'植物来源')} · 发布 ${esc(relDate||'日期待核')}${r.doi?' · '+external('https://doi.org/'+encodeURI(r.doi),'DOI ↗'):''}</div>
      <div class="struct-ids"><span class="id-label">PDB</span>${pdbChips}${uniChips?`<span class="id-label">UniProt</span>${uniChips}`:''}<a href="#manual/pymol" data-guide="pymol">分子绘图与教程 →</a></div>
      <div class="card-foot-bar"><div class="card-foot-left">${pm.explored?'<span class="v6-chip explore-chip">探索推荐</span>':''}</div>${cardFootActions(r)}</div>
      <button class="pin" data-group="featured" data-pin="${i}" aria-pressed="${saved}" aria-label="${saved?'取消收藏':'收藏'} ${esc(r.title)}">${icon('bookmark')}</button>
    </article>`;
  }
  function versions(r){
    const links=(r.related||[]).filter(D.validDoi).map(d=>external('https://doi.org/'+encodeURI(d),D.typesOf(r).includes('预印本')?'关联正式版 ↗':'关联预印本 ↗'));
    for(const d of (r.inferredRelated||[]).filter(D.validDoi)){
      links.push(external('https://doi.org/'+encodeURI(d),D.typesOf(r).includes('预印本')?'疑似关联正式版 ↗':'疑似关联预印本 ↗'));
    }
    if(/^\d+$/.test(r.notice))links.push(external('https://pubmed.ncbi.nlm.nih.gov/'+r.notice+'/','核对出版通知 ↗'));
    return links.join(' ');
  }
  // Index records can include the publisher's full subtitle after the journal name.
  const shortJournal=name=>String(name||'').split(' : ')[0];
  function card(r,i){
    const g=screen(r),d=g.d,saved=!!readingList.get(r),pm=personalMeta(r);
    const source=r.journalTitle||r.preprintServer||D.sourceNames[r.sources?.[0]]||r.source;
    const date=D.dateOf(r,$('#frontField').value)||r.pubYear;
    return `<article class="entry front-card area-${g.area}">
      <div class="entry-meta">${isNew(r)?'<em class="new-paper">新增</em>':''}<b title="${esc(source)}">${esc(shortJournal(source))}</b>
        <span>${esc(date)}</span><span class="direction-name">${esc(g.direction)}</span>
        ${g.flags.filter(f=>f!=='正式发表').map(f=>`<em class="warning">${esc(f)}</em>`).join('')}
      </div>
      <button class="entry-title" data-read="${i}" data-group="featured">${esc(d?.titleZh||r.title)}</button>
      ${d?'<div class="original">'+esc(r.title)+'</div>':''}
      <p class="finding">${esc(d?.oneLiner||g.reason)}</p>
      ${pm.reason?`<div class="personal-reason">${esc(pm.reason)}</div>`:''}
      <div class="card-foot-bar">
        <div class="card-foot-left">
          <span class="speed">${d?icon('spark')+'AI 中文速读':'规则筛选 · 未生成 AI 速读'}</span>
          ${g.priority==='值得精读'?'<span>值得精读</span>':''}
          ${pm.explored?'<span class="v6-chip explore-chip">探索推荐</span>':''}
          ${v6Chips(r,true)}
        </div>
        ${cardFootActions(r)}
      </div>
      <button class="pin" data-group="featured" data-pin="${i}" aria-pressed="${saved}" aria-label="${saved?'取消收藏':'收藏'} ${esc(r.title)}">${icon('bookmark')}</button>
    </article>`;
  }
  function panel(r,split=false){
    const g=screen(r),d=g.d;
    const line=(name,v)=>v?`<div><dt>${name}</dt><dd>${esc(v)}</dd></div>`:'';
    const fields={oneLiner:'核心发现',background:'研究背景',problemSolved:'研究问题',methods:'主要方法',keyFindings:'核心结论',potentialNovelty:'潜在贡献',...(d?.keyFigures?{keyFigures:'核心图注'}:{}),limitations:'研究局限',relevanceBasis:'相关依据',whyWatch:'关注理由',labConnection:'课题组关联'};
    const ps=pdbSummary(r);
    const seedInfo=(r.seedMatches||[]).map(s=>D.seedLabels[s]||s).filter(Boolean).join('；');
    const pdbBlock=ps?`<h3>实验结构证据 (${ps.count})</h3><div class="struct-ids reader-struct-ids">${ps.list.slice(0,12).map(p=>`<button type="button" class="id-chip pdb-id" data-pdb="${esc(p.pdbId)}">${esc(p.pdbId)}${Number.isFinite(p.resolution)?' · '+fmtResolution(p.resolution):''}</button>`).join('')}${ps.uniprots.length?`<span class="id-label">UniProt</span>${ps.uniprots.map(u=>`<button type="button" class="id-chip uni-id" data-uniprot="${esc(u)}">${esc(u)}</button>`).join('')}`:''}</div>`:'';
    const figureCount=d?.figureCount??r.figureCount;
    const ftBlock=r.fulltextAvailable||figureCount?`<div class="v6-chips reader-v6"><span class="v6-chip ft-chip">${figureCount?`含全文图注 (${esc(figureCount)} 图${r.tableCount?' · '+esc(r.tableCount)+' 表':''})`:'含 Europe PMC 全文'}</span></div>`:'';
    const provenance=`<div class="entry-meta">${badges(g)}</div><div class="front-date">${dates(r)} · ${esc((r.sources||[]).map(k=>D.sourceNames[k]||k).join(' / '))}</div>`;
    return `${split?'':provenance}
      ${v6Chips(r,false).includes('origin-chip')?`<div class="v6-chips reader-v6"><span class="v6-chip origin-chip">${esc(r.expansionReason||'')}${seedInfo?' · 关联种子：'+esc(seedInfo):''}</span></div>`:''}${ftBlock}${pdbBlock}
      <section class="digest"><h3>${d?icon("spark"):""}${d?'AI 中文速读 · '+esc(d.analysisScope||'基于摘要')+'分析':'规则筛选 · 未生成 AI 速读'}</h3>
      ${d?`${split?'':`<h4>${esc(d.titleZh)}</h4>`}<dl class="analysis">${Object.entries(fields).map(([k,label])=>line(label,d[k])).join('')}</dl>
      <small>${esc(d.model)} · ${stamp(d.analyzedAt)} · 引用前请核对原文</small>`:''}
      <h3>筛选依据</h3>${split?provenance:""}<dl>${line('研究方向',g.direction+' · '+g.grade+' · '+g.priority)}
      ${d?'':line('相关依据',g.reason)}${line('命中词',g.terms)}${line('时效',d?.timeliness||D.dateLabel(r)+' '+D.dateOf(r))}
      ${d?'':line('课题组关联',g.anchor?.theme)}</dl>
      ${g.anchor?external('https://doi.org/'+g.anchor.doi,'方向参照 · '+g.anchor.label):''}</section>`;
  }
  let focus=[0,1,2];
  const key='plantkit:focus:v1';
  try{const v=JSON.parse(localStorage.getItem(key));if(Array.isArray(v))focus=focus.filter(i=>v.includes(i))}catch{}
  const railIcons=['pulse','calendar','file','box','compass','book','star','lab'];
  const tabs=Object.entries(channels).slice(0,8).map(([id,label],i)=>
    `<button role="tab" data-feed="${id}"><span class="tab-label">${icon(railIcons[i])}${label}</span><span class="tab-count"></span></button>`);
  $('#channels').innerHTML=['前沿追踪','筛选与课题组'].map((title,i)=>
    `<div class="rail-group"><h2>${title}</h2>${tabs.slice(4*i,4*i+4).join('')}</div>`).join('');
  const briefingWrap=document.createElement('div');
  briefingWrap.className='briefing-entry-wrap';
  briefingWrap.innerHTML=`<button type="button" id="openBriefing" class="briefing-entry-btn" aria-haspopup="dialog">`+
    `<span class="tab-label">${icon('book')}专题周报</span>`+
    `<span class="briefing-entry-badge" id="briefingUnreadBadge" hidden></span>`+
  `</button>`;
  $('#channels').after(briefingWrap);
  function getBriefingContext(){
    return {
      snapshot,
      rows:data.rows,
      end:D.dateKey(),
      browserRefreshed,
      digest,
      shortJournal,
      downloadText,
      openDetail:r=>{if(typeof openReader==='function')openReader(r);},
      onUnreadChange:syncBriefingBadge,
      triggerEl:$('#openBriefing')
    };
  }
  function syncBriefingBadge(){
    const badge=$('#briefingUnreadBadge');
    if(!badge)return;
    let count=0;
    try{count=Number(globalThis.PlantBriefing?.unreadCount?.(getBriefingContext()))||0;}catch{count=0;}
    badge.textContent=count>0?String(count):'';
    badge.hidden=count<=0;
    badge.title=count>0?`近 7 天共 ${count} 项专题未读（同文跨方向分开计）`:'';
    $('#openBriefing')?.setAttribute('aria-label',count>0?`打开专题周报，${count} 项专题未读`:'打开专题周报');
  }
  $('#openBriefing').onclick=()=>{
    if(globalThis.PlantBriefing?.open)globalThis.PlantBriefing.open(getBriefingContext());
    else toast('专题周报模块未加载');
  };
  syncBriefingBadge();
  $('#frontFocus').innerHTML=D.areas.map((a,i)=>`<div class="area-${i}">
    <label><input type="checkbox" value="${i}" ${focus.includes(i)?'checked':''}><i></i>${esc(a)}</label>
    <button data-area="${i}" aria-label="检索${esc(a)}文献" title="检索${esc(a)}">${icon('search')}</button></div>`).join('');
  $('#frontFocus').onchange=()=>{
    focus=$$('#frontFocus input:checked').map(e=>+e.value);
    try{localStorage.setItem(key,JSON.stringify(focus))}catch{}
    select('focus');
  };
  const days=$('#windowDays'),field=$('#frontField'),from=$('#frontFrom'),to=$('#frontTo');
  from.value=data.start;to.value=data.end;
  const stamp=s=>new Date(s).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false,month:'2-digit',day:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'});
  function range(){
    const now=Date.now(),end=D.dateKey(now);
    return days.value==='custom'?{from:from.value,to:to.value}:
      {from:D.shift(end,days.value==='1'?-1:1-Number(days.value)),to:end,hours:days.value==='1'?24:undefined};
  }
  function reset(){limit=8;draw(true);if(deskMode.page==='home'&&innerWidth>=768)window.scrollTo(0,0)}
  function select(id){
    onlyNew=false;deskMode.feed=id;
    if(id==='week'){days.value='7';field.value='updated'}
    else if(id==='latest'){field.value='updated'}
    reset();
  }
  for(const e of [days,field,from,to])e.onchange=()=>{
    if(deskMode.feed==='week'&&days.value!=='7')deskMode.feed='latest';
    reset();
  };
  $('#openProfile').onclick=()=>openProfile();
  $('#togglePersonal').onchange=e=>{
    saveProfileState({...profile,settings:{...profile.settings,enabled:e.target.checked}},true);
  };
  window.addEventListener('storage',e=>{
    if(!e.key||e.key===P.STORAGE_KEY){profile=P.loadProfile();updateProfileUI();draw();}
    syncBriefingBadge();
  });
  $('#featured').addEventListener('click',e=>{
    const fb=e.target.closest('[data-fb]');
    if(fb){
      e.preventDefault();e.stopPropagation();
      const row=rowById(fb.dataset.fbId);
      if(row)toggleFeedback(row,fb.dataset.fb);
    }
  });
  $('#featured').addEventListener('change',e=>{
    const cmp=e.target.closest('[data-cmp]');
    if(!cmp)return;
    const row=rowById(cmp.dataset.cmp);
    if(!row)return;
    if(!toggleCompare(row,cmp.checked))cmp.checked=false;
  });
  $('#studioPulse').addEventListener('click',e=>{
    const btn=e.target.closest('.studio-highlight[data-paper-id]');
    if(!btn)return;
    const row=rowById(btn.dataset.paperId);
    if(!row)return;
    const idx=lists.featured.findIndex(x=>D.identity(x)===btn.dataset.paperId);
    if(idx>=0)selectPaper(idx);
    else if(wide.matches&&window.inspectPaper)window.inspectPaper(row);
    else openReader(row);
  });
  updateProfileUI();
  const descriptions={
    latest:'综合推荐：按相关性、AI 速读与最新日期精选',week:'近 7 天新发表或修订的相关论文',
    pre:'bioRxiv / Research Square / Preprints.org 最新预印本',pdb:'RCSB PDB 新释放植物蛋白结构（含待发表）',
    high:'高相关研究论文（按时间倒序）',read:'推荐优先精读的重点论文',focus:'按已勾选的研究方向筛选',
    lab:'华中农业大学徐曙彤课题组署名论文',history:'本机最近打开过的阅读记录',new:'上次访问后新增的论文',
    all:'当前时段内全部记录，含待核对条目'
  };
  function filterRows(id,window){
    const lab=id==='lab';
    const date=r=>D.dateOf(r,lab?'published':field.value);
    const recent=(a,b)=>date(b).localeCompare(date(a));
    return lab?data.rows.filter(D.isLab).sort(recent):!window.from||!window.to||window.from>window.to?[]:id==='pdb'?data.rows.filter(r=>{
      if(!r.pdbEntries?.length)return false;
      const latestPdbDate=r.pdbEntries.map(p=>p.releaseDate||'').filter(Boolean).sort().pop()||'';
      if(latestPdbDate)return D.ageMatch({firstPublicationDate:latestPdbDate},'published',window);
      return r.source==='PDB'&&D.ageMatch(r,'published',window);
    }).sort((a,b)=>{
      const da=(a.pdbEntries||[]).map(p=>p.releaseDate||'').filter(Boolean).sort().pop()||D.dateOf(a);
      const db=(b.pdbEntries||[]).map(p=>p.releaseDate||'').filter(Boolean).sort().pop()||D.dateOf(b);
      return db.localeCompare(da)||(b.pdbEntries?.length||0)-(a.pdbEntries?.length||0);
    }):data.rows.filter(r=>{
      if(r.source==='PDB'&&r.tbp&&id!=='all')return false;
      if(!D.ageMatch(r,field.value,window))return false;
      const g=screen(r);
      if(g.caution)return id==='all';
      switch(id){
        case 'high':return g.grade==='高相关';
        case 'pre':return g.level>=2&&g.flags.includes('预印本');
        case 'focus':return g.level>=2&&focus.includes(g.area);
        case 'read':return g.priority==='值得精读';
        case 'all':return true;
        default:return g.level>=2&&g.priority!=='先核对记录';
      }
    }).sort((a,b)=>{
      if(id!=='latest')return recent(a,b);
      const rank=r=>{const g=screen(r);return (g.d?2:0)+g.level};
      return rank(b)-rank(a)||recent(a,b);
    });
  }
  function visitStatus(){
    const fresh=data.rows.filter(isNew);
    // Keep the current batch mounted while reviewing it in split view.
    $('#visitBar').hidden=!onlyNew&&!fresh.length;
    $('#visitCount').textContent=(previous?'上次访问后新增 ':'本次刷新新增 ')+fresh.length+' 篇';
    $('#visitCount').title=previous?'上次访问 '+stamp(previous.lastVisit):'';
    $('#onlyNew').setAttribute('aria-pressed',onlyNew);
    $('#onlyNew').textContent=onlyNew?'返回全部':'仅看新增';
    $('#onlyNew').hidden=!fresh.length&&!onlyNew;
    $('#markSeen').hidden=!fresh.length;
    return fresh;
  }
  function draw(resetSelection=false){
    if(deskMode.page!=='home')return;
    if(onlyNew&&!data.rows.some(isNew))onlyNew=false;
    const fresh=visitStatus();
    const id=onlyNew?'new':deskMode.feed,lab=id==='lab',history=id==='history',allTime=lab||history||onlyNew;
    const window=range(),valid=window.from&&window.to&&window.from<=window.to;
    $$('[data-feed]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.feed===id));
    $('#feedHeading').textContent=channels[id]||(onlyNew?'新增论文':'全部记录');
    $('#customRange').hidden=days.value!=='custom'||allTime;
    days.hidden=allTime;
    field.hidden=allTime||id==='pdb';
    $('#refreshFront').hidden=history||onlyNew;
    $('#moreLab').textContent=history?'我的文献 →':'深度检索 →';
    const weekEnd=D.dateKey(Date.now());
    const week={from:D.shift(weekEnd,-6),to:weekEnd};
    let rows;
    for(const tab of $$('#channels button')){
      const feed=tab.dataset.feed,selected=feed===id;
      const matches=filterRows(feed,feed==='week'?week:window);
      if(selected)rows=matches;
      tab.setAttribute('aria-selected',selected);
      tab.querySelector('.tab-count').textContent=feed==='latest'?Math.min(8,matches.length):matches.length;
    }
    if(onlyNew)rows=fresh.sort((a,b)=>D.dateOf(b,'updated').localeCompare(D.dateOf(a,'updated')));
    else if(history)rows=lastRecords;
    else if(!rows)rows=filterRows(id,window);
    const unavailable=!allTime&&id!=='pdb'&&valid&&D.entryUnavailable(field.value,status.med,data.rows);
    const pulseEl=$('#studioPulse');
    if(pulseEl){
      pulseEl.hidden=history;
      if(!history){
        const wasOpen=!!pulseEl.querySelector('.studio-pulse')?.open;
        const winLabel=lab?'课题组全部':onlyNew?'本次新增':days.value==='custom'?(window.from+' 至 '+window.to):(days.selectedOptions[0]?.textContent||'近 7 天');
        const winRows=lab?data.rows.filter(D.isLab):onlyNew?fresh:(!valid||unavailable)?[]:data.rows.filter(r=>D.ageMatch(r,field.value,window));
        const prog=S.buildDailyProgress(winRows,getValidDigestsMap(winRows),{windowLabel:winLabel,states:status,sourceKeys:D.sourceOrder,updatedAt:data.updatedAt,maxHighlights:5});
        pulseEl.innerHTML=S.renderProgressStripHTML(prog,esc);
        if(wasOpen){const det=pulseEl.querySelector('.studio-pulse');if(det)det.open=true;}
      }
    }
    const personalFeeds=['latest','week','pre','high','read','focus'];
    let dismissedRows=[];
    if(personalFeeds.includes(id)&&!onlyNew&&!history){
      const allMatched=rows;
      const recentSort=(a,b)=>D.dateOf(b,field.value).localeCompare(D.dateOf(a,field.value));
      const defaultSort=id==='latest'?(a,b)=>{const rank=r=>{const g=screen(r);return (g.d?2:0)+g.level};return rank(b)-rank(a)||recentSort(a,b)}:recentSort;
      lastRerank=P.rerankFeed(allMatched,profile,{
        defaultSort,
        enabled:profile.settings.enabled,
        hideDismissed:profile.settings.hideDismissed&&!showDismissed,
        limit:showDismissed?Math.max(allMatched.length,limit):(id==='latest'?Math.max(limit,8):Math.max(allMatched.length,limit))
      });
      if(showDismissed&&profile.settings.enabled){
        dismissedRows=lastRerank.rows.filter(r=>profile.feedback[D.identity(r)]?.state==='dismiss');
        rows=lastRerank.rows;
      }else rows=lastRerank.rows;
    }else lastRerank=null;
    const notice=$('#personalNotice');
    if(notice){
      const hiddenN=lastRerank?.hiddenDismissedCount||0;
      const shownDismissedN=dismissedRows.length;
      if(hiddenN>0){
        notice.hidden=false;
        notice.innerHTML=`<span>已隐藏 ${hiddenN} 篇不感兴趣论文</span><button type="button" class="link" id="toggleShowDismissed">恢复显示</button>`;
        $('#toggleShowDismissed').onclick=()=>{showDismissed=true;draw();};
      }else if(shownDismissedN>0){
        notice.hidden=false;
        notice.innerHTML=`<span>当前已显示 ${shownDismissedN} 篇不感兴趣论文</span><button type="button" class="link" id="toggleShowDismissed">重新隐藏</button>`;
        $('#toggleShowDismissed').onclick=()=>{showDismissed=false;draw();};
      }else notice.hidden=true;
    }
    const refreshEl=$('#refreshProgress');
    if(refreshEl){
      refreshEl.hidden=!busy||!refreshKeys;
      if(busy&&refreshKeys)refreshEl.innerHTML=S.renderRefreshProgressHTML(refreshStates||{},refreshKeys,esc);
    }
    $('#channelDesc').textContent=descriptions[id]||'';
    const baseFeatured=rows.slice(0,limit);
    lists.featured=dismissedRows.length?D.unique([...baseFeatured,...dismissedRows]):baseFeatured;
    const count=data.rows.filter(digest).length;
    const bad=Object.values(status).filter(v=>v.state!=='ok').length;
    const summary='更新 '+stamp(data.updatedAt)+' · '+count+' 篇 AI 速读 · 来源状态'+(bad?'（'+Object.keys(status).filter(k=>status[k].state!=='ok').map(k=>D.sourceNames[k]+'受限').join('、')+'）':'');
    $('#sourceInfo summary').title=summary;
    $('#sourceInfo div').innerHTML='<strong>'+esc(summary)+'</strong>'+D.sourceOrder.map(k=>{
      const s=status[k];
      const detail=s?.tiers?Object.entries(s.tiers).map(([tier,t])=>
        ' · '+(tier==='A'?'专刊':'综合')+' '+t.count+'/'+t.examined).join(''):'';
      return `<div>${D.sourceNames[k]} · ${!s?'未查询':esc(({ok:'成功',partial:'部分返回',failed:'失败'})[s.state]+' '+s.count+'/'+s.examined+' '+(s.error||'')+' · '+stamp(s.at))}${esc(detail)}</div>`;
    }).join('')+'保留数 / 返回数，含跨库重复。北京时间。课题组按 ORCID 或代表作 DOI 与单位匹配，含合作论文。';
    const info=onlyNew?'全部来源和时段 · 含待核对条目':allTime?(lab?'课题组署名 · 不限日期':'仅在本机保存'):!valid?'请核对日期区间':[
      window.hours?'按日收录，含与近 24 小时重叠的两个自然日':window.from+' 至 '+window.to,
      window.from<data.start||window.to>data.end?'当前快照覆盖 '+data.start+' 至 '+data.end+'，可刷新补查':'',
      id==='latest'?'按研究相关性、摘要分析和日期推荐':id==='pdb'?'按结构发布日期排序':''].filter(Boolean).join(' · ');
    $('#frontStatus').textContent=message||(!valid&&!allTime?info:'');
    $('#sourceInfo div').insertAdjacentHTML('afterbegin','<p>'+esc(info)+'</p>');
    const canExpand30=!allTime&&['1','7'].includes(days.value);
    $('#featured').innerHTML=lists.featured.map((r,i)=>history?paperRow(r,i,'featured'):(id==='pdb'||(r.source==='PDB'&&r.tbp))?structCard(r,i):card(r,i)).join('')||
      (unavailable?'<div class="nothing">本次快照中 PubMed 直连'+(status.med.error==='连接被重置'?'被重置':'失败')+'，没有可用的入库日期。Europe PMC 仍收录 MEDLINE 记录。<br><button id="restoreUpdated" class="link">切回发表或修订</button></div>':
      '<div class="nothing">'+(history?'打开论文后可在此回顾。':id==='focus'&&!focus.length?'请勾选研究方向。':'当前范围暂无匹配记录。'+(canExpand30?'<br><button id="expandWindow30" class="link">扩大至近 30 天</button>':''))+'</div>');
    syncInspector(resetSelection);
    renderCompareBar();
    if(unavailable)$('#restoreUpdated').onclick=()=>{field.value='updated';reset()};
    if(!initialized){initialized=true;saveVisit()}
    const more=id!=='latest'&&rows.length>limit;
    if(!unavailable&&(more||!allTime))$('#featured').insertAdjacentHTML('beforeend',`<div class="front-end">${more?'<button class="link" id="moreFeed">继续显示 · 共 '+rows.length+' 篇</button>':''}
      ${canExpand30&&lists.featured.length?'<button class="link" id="expandWindow30">扩大至近 30 天</button>':''}
      ${!allTime&&id!=='all'?'<button class="link" id="allFeed">查看时段内全部记录 →</button>':''}
      ${id==='all'?'<span>全部记录 · '+rows.length+' 篇，含待核对条目</span>':''}</div>`);
    if($('#moreFeed'))$('#moreFeed').onclick=()=>{limit+=15;draw()};
    if($('#allFeed'))$('#allFeed').onclick=()=>{deskMode.feed='all';reset()};
    if($('#expandWindow30'))$('#expandWindow30').onclick=()=>{days.value='30';field.value='updated';if(deskMode.feed==='week')deskMode.feed='latest';reset()};
  }
  $('#refreshFront').onclick=async()=>{
    if(busy)return;
    if(!navigator.onLine){message='当前离线，继续使用已有快照。';draw();return}
    const lab=deskMode.feed==='lab',w=range();
    if(!lab&&(!w.from||!w.to||w.from>w.to||w.to>D.dateKey())){message='请填写有效的非未来日期。';draw();return}
    busy=true;$('#refreshFront').disabled=true;
    message='正在查询公开数据库，保留当前结果…';draw();
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),28000);
    const chunks=[],states={};
    const keys=lab?['lab']:D.browserSourceOrder;
    refreshKeys=keys;refreshStates=Object.fromEntries(keys.map(k=>[k,{state:'running'}]));
    draw();
    try{
      const next=await D.collect({start:w.from,end:w.to,profile:'browser',signal:controller.signal,ids:keys,
        onChunk:(id,rows)=>chunks.push(...rows),onStatus:(id,s)=>{states[id]=s;refreshStates[id]=s;status={...status,[id]:s};
          message='正在刷新 · 已完成 '+Object.keys(states).length+' / '+keys.length+' 个来源';draw()}
      }).catch(err=>{
        if(!controller.signal.aborted)throw err;
        const at=new Date().toISOString();
        for(const id of keys)if(!states[id]){
          const count=chunks.filter(r=>r.sources.includes(id)).length;
          states[id]={at,state:count?'partial':'failed',error:'请求超时',count,examined:'—'};
        }
        return {states,rows:D.merge(chunks),updatedAt:at};
      });
      status={...status,...next.states};
      if(!Object.entries(next.states).some(([k,s])=>(lab||k!=='lab')&&s.state!=='failed'))throw Error();
      data={...data,...(lab?{}:{start:w.from,end:w.to}),updatedAt:next.updatedAt,rows:D.merge([...data.rows,...next.rows])};
      browserRefreshed=true;
      saveVisit();
      syncBriefingBadge();
      message='本次刷新收到 '+next.rows.length+' 条去重记录，已合并快照。受限来源见下方。';
    }catch{message='刷新未完成，继续使用已有快照。'}
    finally{clearTimeout(timer);busy=false;refreshKeys=refreshStates=null;$('#refreshFront').disabled=false;draw()}
  };
  return {
    draw,shortJournal,markSeen,visitStatus,select,lookup,panel,versions,digest,
    getProfile:()=>profile,setFeedback,toggleFeedback,openProfile,
    getAllRows:()=>data.rows,getValidDigestsMap,openCompare,downloadText,
    renderCompareBar,toggleCompare,getCompareSelection:()=>[...compareMap.values()],
    getSnapshot:()=>snapshot,isBrowserRefreshed:()=>browserRefreshed,
    openBriefing:()=>globalThis.PlantBriefing?.open?.(getBriefingContext()),
    syncBriefingBadge
  };
})();
