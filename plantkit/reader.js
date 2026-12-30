
// A quick record check for screening. Leave the retrieval list mounted behind it.
window.mountReader=function(container,record,back,split=false,{trackSeen=true}={}){
  const saved=readingList.get(record);
  const matched=frontier.lookup(record);
  const r={...saved,...record,...matched};
  if(!split&&trackSeen)frontier.markSeen(r);
  if(record.pubTypeList&&record.abstractText){
    r.abstractText=PlantDiscovery.plain(record.abstractText);
    r.flags=PlantDiscovery.unique([...(r.flags||[]),...PlantDiscovery.typesOf(record)]);
  }
  const pmc=/^PMC\d+$/i.test(r.pmcid||'')?r.pmcid:'';
  const journal=r.journalTitle||r.journalInfo?.journal?.title;
  const cite=[split?frontier.shortJournal(journal):journal,r.firstPublicationDate||r.pubYear,r.citedByCount!=null?'被引 '+r.citedByCount+' 次':''].filter(Boolean);
  const digest=frontier.digest(r);
  const meta=`<div class="entry-meta"><b title="${esc(journal)}">${esc(cite.join(' · '))}</b>${r.isOpenAccess==='Y'?'<em>开放获取</em>':''}</div>`;
  const links=`<div class="row">${r.doi?external('https://doi.org/'+encodeURI(r.doi),split?'DOI ↗':'DOI '+r.doi):''}
    ${r.pmid||!r.doi?external(paperURL(r),r.pmid?'PubMed':'原始记录'):''} ${frontier.versions(r)}
    ${pmc?external(europe+'articles/'+pmc,'查看全文'):r.oaUrl?external(r.oaUrl,'开放全文'):r.isOpenAccess==='Y'&&r.doi?external('https://doi.org/'+encodeURI(r.doi),'开放获取入口'):''}</div>`;
  const heading=split?`<div class="inspect-head">
    ${meta}<div class="inspect-actions">${links}
    <button class="ghost" id="jumpNote" title="写笔记" aria-label="写笔记">${icon("pen")}</button>
    <button class="ghost" id="inspectPin"></button>
    <button class="primary" id="openFullReader">${icon('expand')}全屏阅读</button></div></div>`:
    '<div class="section-title"><h1>论文速览</h1><button class="ghost" id="backResults">返回列表</button></div>';
  const excerpt='<div class="excerpt" role="status"></div>';
  const actionRow=`<div class="studio-action-row">
    <button type="button" class="fb-btn" data-rfb="like" aria-pressed="false">感兴趣</button>
    <button type="button" class="fb-btn is-dismiss" data-rfb="dismiss" aria-pressed="false">不感兴趣</button>
    <button type="button" class="studio-tool-btn" id="findSimilarBtn">${icon('search')}找相近研究</button>
    ${split?'':`<button type="button" class="studio-tool-btn" id="openPdfBtn">${icon('file')}打开本地 PDF</button><input type="file" id="pdfFileInput" accept=".pdf,application/pdf" hidden><button type="button" class="studio-tool-btn" id="readerBibBtn">${icon('download')}BibTeX</button><button type="button" class="studio-tool-btn" id="readerMdBtn">${icon('download')}笔记 .md</button>`}
  </div>
  ${split?'':'<div class="studio-pdf-msg" id="pdfMsg" role="alert" hidden></div>'}
  <div class="studio-similar" id="similarPanel" hidden></div>`;
  const evidenceBox=`<details class="studio-ev-box"${split?'':' open'}>
    <summary>图号与页码证据 (<span id="evCount">0</span>)</summary>
    <div class="studio-ev-form">
      <div class="studio-ev-row">
        <label>图号<input class="field" id="evFig" maxlength="60" placeholder="Fig. 2c"></label>
        <label>页码<input class="field" id="evPage" maxlength="30" placeholder="5"></label>
      </div>
      <label>原文摘录<textarea class="field" id="evQuote" rows="2" maxlength="1000" placeholder="摘录关键原句或数值"></textarea></label>
      <label>我的解读/疑问<input class="field" id="evComment" maxlength="600" placeholder="支持哪条结论或待验证点？"></label>
      <div class="row"><button type="button" class="soft" id="evAdd">${icon('plus')}添加证据</button><span class="sub" id="evMsg" role="status"></span></div>
    </div>
    <div class="studio-ev-list" id="evList"></div>
  </details>`;
  const articleHTML=`<article class="paper-preview">
     ${split?'':meta}
     <h2>${esc(split&&digest?digest.titleZh:r.title)}</h2>
     ${split&&digest?'<p class="english-title">'+esc(r.title)+'</p>':''}
     <p class="byline">${esc(r.authorString)}</p>
     ${split?'':links}
     ${actionRow}
     ${frontier.panel(r,split)}
     ${split?'<details class="abstract"><summary>英文原摘要</summary>'+excerpt+'</details>':'<h3>英文原摘要</h3>'+excerpt}
    </article>`;
  const formHTML=`<form class="decision">
     <h2>${split?'阅读与笔记':'加入阅读列表'}</h2>
     <label>阅读状态<select class="field" id="decisionState"><option value="unread">待读</option><option value="reading">在读</option><option value="done">已读</option></select></label>
     <label>标签<input class="field" id="decisionTags" maxlength="300" placeholder="用逗号分隔"></label>
     <label>筛选备注<textarea id="decisionNote" maxlength="6000" class="field" rows="${split?3:5}" placeholder="和研究问题有什么关系？值得细看哪张图？"></textarea></label>
     <button class="primary" id="saveDecision"></button>
     <div class="sub" id="decisionMsg" role="status">仅保存在当前浏览器。</div>
     ${evidenceBox}
    </form>`;
  container.innerHTML=`${heading}
   <div class="preview-columns" id="previewCols">
    ${split?articleHTML+formHTML:`<section class="studio-pdf-pane" id="pdfPane" hidden></section><div class="studio-reader-side">${articleHTML}${formHTML}</div>`}
   </div>`;
  const findNode=s=>$(s,container);
  const info=findNode('.excerpt'),form=findNode('.decision'),btn=findNode('#saveDecision'),message=findNode('#decisionMsg');
  const state=findNode('#decisionState'),tags=findNode('#decisionTags'),note=findNode('#decisionNote'),pin=findNode('#inspectPin');
  const evCount=findNode('#evCount'),evList=findNode('#evList'),evMsg=findNode('#evMsg');
  const pdfCtrl=split?null:PlantStudio.createLocalPdfController();
  const rKey=PlantDiscovery.identity(r);
  function syncProfile(){
    const fb=frontier.getProfile().feedback[rKey]?.state||'';
    container.querySelectorAll('[data-rfb]').forEach(b=>{
      const on=b.dataset.rfb===fb;
      b.classList.toggle('is-on',on);
      b.setAttribute('aria-pressed',on);
    });
  }
  syncProfile();
  window.addEventListener('profilechange',syncProfile);
  container.querySelectorAll('[data-rfb]').forEach(b=>b.onclick=()=>{
    frontier.toggleFeedback(r,b.dataset.rfb);
  });
  let simItems=[];
  const simBtn=findNode('#findSimilarBtn'),simPanel=findNode('#similarPanel');
  simBtn.onclick=async()=>{
    if(!simPanel.hidden&&simItems.length){simPanel.hidden=true;return;}
    simPanel.hidden=false;
    simPanel.innerHTML='<div class="studio-similar-head"><span>正在查找相近研究…</span></div>';
    try{
      const hits=await PlantPersonal.findSimilar(r,frontier.getAllRows(),{online:navigator.onLine,limit:6});
      if(disposed)return;
      simItems=hits;
      if(!hits.length){
        simPanel.innerHTML='<div class="studio-similar-head"><span>相近研究</span><button type="button" class="link" id="simClose">关闭</button></div><div class="sub">暂未找到足够匹配的研究（当前离线或关键词重叠较低）。</div>';
      }else{
        simPanel.innerHTML=`<div class="studio-similar-head"><span>相近研究 (${hits.length})</span><button type="button" class="link" id="simClose">关闭</button></div>`+
          `<div class="studio-similar-list">`+hits.map((h,i)=>`<div class="studio-similar-item">`+
            `<div class="studio-similar-item-top"><em class="studio-tag ${h.source==='openalex'?'is-abstract':'is-fulltext'}">${h.source==='openalex'?'OpenAlex':'本地'}</em>`+
            `<span>${esc(h.row.journalTitle||h.row.preprintServer||'')} ${esc(h.row.pubYear||h.row.firstPublicationDate||'')}</span>`+
            `${h.row.doi?external('https://doi.org/'+encodeURI(h.row.doi),'DOI ↗'):''}</div>`+
            `<button type="button" class="studio-similar-title" data-sim-idx="${i}">${esc(h.row.title||'未命名文献')}</button>`+
            `<div class="studio-similar-reason">${esc(h.reason)}</div></div>`).join('')+`</div>`;
      }
      findNode('#simClose').onclick=()=>{simPanel.hidden=true;};
      simPanel.querySelectorAll('[data-sim-idx]').forEach(el=>el.onclick=()=>{
        const target=simItems[+el.dataset.simIdx]?.row;
        if(!target)return;
        if(split&&window.inspectPaper)window.inspectPaper(target);
        else openReader(target);
      });
    }catch{
      if(!disposed)simPanel.innerHTML='<div class="studio-similar-head"><span>相近研究</span></div><div class="sub">查找失败，请稍后重试。</div>';
    }
  };
  if(!split){
    const pdfPane=findNode('#pdfPane'),pdfInput=findNode('#pdfFileInput'),pdfMsg=findNode('#pdfMsg'),cols=findNode('#previewCols');
    const closePdf=()=>{
      pdfCtrl.close();
      pdfPane.replaceChildren();
      pdfPane.hidden=true;
      cols.classList.remove('has-pdf');
      pdfMsg.hidden=true;
    };
    const showPdf=file=>{
      pdfMsg.hidden=true;
      try{
        const opened=pdfCtrl.open(file);
        const mb=(opened.size/(1024*1024)).toFixed(2);
        pdfPane.innerHTML=`<div class="studio-pdf-head"><span class="studio-pdf-name" title="${esc(opened.name)}">${esc(opened.name)} (${esc(mb)} MB)</span>`+
          `<div class="studio-pdf-head-actions"><button type="button" id="pdfReplace">更换</button><button type="button" id="pdfClose">关闭 PDF</button></div></div>`+
          `<object class="studio-pdf-frame" data="${esc(opened.url)}" type="application/pdf" title="本地 PDF 预览"><p class="studio-pdf-fallback">当前浏览器未内嵌 PDF 预览，请使用系统阅读器打开本地文件。文件未上传。</p></object>`;
        pdfPane.hidden=false;
        cols.classList.add('has-pdf');
        findNode('#pdfReplace').onclick=()=>pdfInput.click();
        findNode('#pdfClose').onclick=closePdf;
      }catch(err){
        pdfMsg.textContent=err?.message||'无法打开本地 PDF 文件。';
        pdfMsg.hidden=false;
      }
    };
    findNode('#openPdfBtn').onclick=()=>pdfInput.click();
    pdfInput.onchange=e=>{const f=e.target.files?.[0];e.target.value='';if(f)showPdf(f);};
    findNode('#readerBibBtn').onclick=()=>{
      frontier.downloadText(`PlantKit-${r.pmid||r.id||'paper'}.bib`,PlantStudio.exportBibTeX([r]),'application/x-bibtex;charset=utf-8');
      toast('已导出 BibTeX');
    };
    findNode('#readerMdBtn').onclick=()=>{
      const dm=frontier.getValidDigestsMap([r]);
      frontier.downloadText(`PlantKit-笔记-${r.pmid||r.id||'paper'}.md`,PlantStudio.exportNotesMarkdown([r],dm,readingList.all()),'text/markdown;charset=utf-8');
      toast('已导出 Markdown 笔记');
    };
  }
  function renderEvidence(item){
    const list=Array.isArray(item?.evidence)?item.evidence:[];
    evCount.textContent=list.length;
    if(!list.length){evList.innerHTML='<div class="sub">暂无图号证据记录。</div>';return;}
    evList.innerHTML=list.map((ev,i)=>`<div class="studio-ev-item">`+
      `<div class="studio-ev-item-head">${ev.loc?`<span class="studio-ev-loc">${esc(ev.loc)}</span>`:'<span class="sub">未标位置</span>'}`+
      `<button type="button" class="studio-ev-rm" data-ev-rm="${i}">删除</button></div>`+
      `${ev.quote?`<div class="studio-ev-quote">${esc(ev.quote)}</div>`:''}`+
      `${ev.comment?`<div class="studio-ev-comment">${esc(ev.comment)}</div>`:''}</div>`).join('');
    evList.querySelectorAll('[data-ev-rm]').forEach(b=>b.onclick=()=>{
      const cur=readingList.get(r)?.evidence||[];
      const next=cur.filter((_,idx)=>idx!==+b.dataset.evRm);
      readingList.upsert(r,{evidence:next});
      evMsg.textContent='已删除证据。';
    });
  }
  findNode('#evAdd').onclick=()=>{
    const fig=findNode('#evFig').value.trim(),page=findNode('#evPage').value.trim();
    const quote=findNode('#evQuote').value.trim(),comment=findNode('#evComment').value.trim();
    if(!fig&&!page&&!quote&&!comment){evMsg.textContent='请至少填写图号、页码、摘录或解读。';return;}
    const entry=PlantStudio.normalizeEvidenceEntry({fig,page,quote,comment});
    const cur=readingList.get(r)?.evidence||[];
    const ok=readingList.upsert(r,{evidence:[...cur,entry]});
    findNode('#evFig').value='';findNode('#evPage').value='';findNode('#evQuote').value='';findNode('#evComment').value='';
    evMsg.textContent=ok?'已保存图号证据。':'仅在本次会话有效。';
  };
  if(split){
    findNode('#openFullReader').onclick=()=>openReader(r);
    findNode('#jumpNote').onclick=()=>{form.scrollIntoView({block:"nearest"});note.focus({preventScroll:true})};
    pin.onclick=()=>readingList.toggle(r);
  }else findNode('#backResults').onclick=back;
  let dirty=false;
  function sync(){
    const item=readingList.get(r);
    if(pin){
      pin.setAttribute('aria-pressed',!!item);
      pin.innerHTML=icon('bookmark')+(item?'已收藏':'收藏');
    }
    btn.innerHTML=icon('check')+(item?'更新记录':'保存到我的文献');
    renderEvidence(item);
    if(dirty)return;
    state.value=item?.status||'unread';
    tags.value=item?.tags.join('，')||'';
    note.value=item?.note||'';
  }
  sync();
  window.addEventListener('readingchange',sync);
  form.onsubmit=e=>{
    e.preventDefault();
    dirty=false;
    const labels=[...new Set(tags.value.split(/[,，、;；]/).map(x=>x.trim()).filter(Boolean))];
    const ok=readingList.upsert(r,{tags:labels,status:state.value,note:note.value.trim()});
    message.textContent=ok?'已保存到我的文献。':'仅在本次会话有效，请导出备份。';
  };
  form.oninput=e=>{if(e.target.closest('.studio-ev-box'))return;dirty=true;message.textContent='有更改尚未保存。'};
  let disposed=false;
  const abort=new AbortController();
  async function load(){
    info.textContent='正在读取摘要…';
    const t=setTimeout(()=>abort.abort(),22000);
    try{
      const args=new URLSearchParams({query:queryFor('PMID:'+r.pmid),resultType:'core',format:'json',pageSize:1});
      const res=await fetch('https://www.ebi.ac.uk/europepmc/webservices/rest/search?'+args,{signal:abort.signal});
      if(!res.ok)throw Error();
      const hit=(await res.json()).resultList?.result?.[0];
      if(disposed)return;
      if(!hit||String(hit.pmid)!==String(r.pmid))throw Error();
      r.abstractText=plainText(hit.abstractText);
      info.textContent=r.abstractText||'暂无可用摘要，可通过上方原文入口核对。';
    }catch{if(!disposed)info.textContent='摘要暂时无法读取，请通过上方链接查看原文。'}
    finally{clearTimeout(t)}
  }
  if(r.abstractText)info.textContent=r.abstractText;
  else if(r.pmid)load();
  else if(r.source==='PDB')info.textContent='RCSB PDB 实验结构发布条目，暂无文献摘要。点击上方 PDB 编号可查看三维结构与实验信息。';
  else info.textContent='当前条目没有提供摘要。';
  return ()=>{disposed=true;abort.abort();pdfCtrl?.close();window.removeEventListener('readingchange',sync);window.removeEventListener('profilechange',syncProfile)};
};
