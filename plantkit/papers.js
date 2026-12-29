const lab='https://team.hzau.edu.cn/Xulab/zh_CN/';
const topics=[
  {name:'生物固氮',detail:'豆科植物、根瘤共生与信号调控',url:lab+'yjfx/293963/content/3353.htm',
   query:'((TITLE_ABS:"symbiotic nitrogen fixation" OR TITLE_ABS:"biological nitrogen fixation" OR TITLE_ABS:nodulation OR TITLE_ABS:"root nodule") AND (TITLE_ABS:legume* OR TITLE_ABS:rhizobi* OR TITLE_ABS:Medicago OR TITLE_ABS:soybean) AND (TITLE_ABS:signal* OR TITLE_ABS:regulat* OR TITLE_ABS:protein* OR TITLE_ABS:gene* OR TITLE_ABS:transcription* OR TITLE_ABS:"Nod factor"))',
   sample:{title:'Structural basis of NSP1-NSP2 heterodimerization and its regulatory mechanism in legume nodulation.',doi:'10.1093/plcell/koag161',pmid:'42262896',journalTitle:'Plant Cell',pubYear:'2026',authorString:'Wan L, He C, Xue C, Chen H, Mao X, Peng Y, Lian X, Wang X, Xu S.'}},
  {name:'胞外信号感知与传递',detail:'膜受体、小肽与配体识别',url:lab+'yjfx/293963/content/3354.htm',
   query:'((((TITLE_ABS:receptor* AND (TITLE_ABS:ligand* OR TITLE_ABS:peptide* OR TITLE_ABS:SERK*)) OR TITLE_ABS:BAK1) AND (TITLE_ABS:Arabidopsis OR TITLE_ABS:"plant immunity" OR TITLE_ABS:"plant development" OR TITLE_ABS:"receptor-like kinase" OR TITLE_ABS:"plant receptor" OR TITLE_ABS:"plant peptide" OR TITLE_ABS:"ethylene receptor" OR TITLE_ABS:phytosulfokine OR TITLE_ABS:FERONIA)) OR (TITLE_ABS:netrin AND TITLE_ABS:DCC))',
   sample:{title:'Disulfide-bond-driven neck-ring-like conformation mediates SCREW recognition in plant immunity.',doi:'10.1038/s41477-026-02377-7',pmid:'42754653',journalTitle:'Nat Plants',pubYear:'2026',authorString:'Wang Z, Wan L, Tang S, Wang X, Yang Y, Wu H, Zhang S, Yu X, Xu S.'}},
  {name:'酶的结构与作用机制',detail:'酶的催化机制、底物识别与 SPINDLY',url:lab+'yjfx/293963/content/3355.htm',
   query:'((TITLE_ABS:enzyme* AND TITLE_ABS:structur* AND (TITLE_ABS:cataly* OR TITLE_ABS:"substrate recognition") AND (TITLE_ABS:plant OR TITLE_ABS:plants OR TITLE_ABS:Arabidopsis)) OR (TITLE_ABS:SPINDLY AND TITLE_ABS:fucosyltransferase))',
   sample:{title:'Structural insights into mechanism and specificity of the plant protein O-fucosyltransferase SPINDLY.',doi:'10.1038/s41467-022-35234-0',pmid:'36456586',journalTitle:'Nat Commun',pubYear:'2022',authorString:'Zhu L, Wei X, Cong J, Zou J, Wan L, Xu S.'}}
];
const labFilter=PlantDiscovery.labQuery;
const europe='https://europepmc.org/';
const encode=encodeURIComponent;
const allDirections='('+topics.map(t=>t.query).join(' OR ')+')';
function publicationRange(days,indexed=false){
  const today=new Date(),start=new Date(today);
  if(days)start.setDate(today.getDate()-days+1);
  const iso=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  return (indexed?'FIRST_IDATE':'FIRST_PDATE')+':['+(days?iso(start):'1500-01-01')+' TO '+iso(today)+']';
}
function preprint(r){return r.flags?.includes('预印本')||r.source==='PPR'||r.pubTypeList?.pubType?.some(t=>/^preprint$/i.test(t))}
// Europe PMC may include inline journal markup, sometimes entity-encoded.
function plainText(text){
  const decode={lt:'<',gt:'>',amp:'&',quot:'"',apos:"'",nbsp:' '};
  return (text||'').replace(/&(lt|gt|amp|quot|apos|nbsp);/g,(_,k)=>decode[k])
    .replace(/<\/?(?:p|h[1-6]|br)\b[^>]*>/gi,'\n').replace(/<\/?[a-zA-Z][^>]*>/g,'').trim();
}
function paperURL(r){
  if(!r.pmid&&!r.doi&&r.source==='PDB'&&PlantDiscovery.normPdbId(r.id))return 'https://www.rcsb.org/structure/'+PlantDiscovery.normPdbId(r.id);
  return r.pmid?'https://pubmed.ncbi.nlm.nih.gov/'+encode(r.pmid)+'/':r.doi?'https://doi.org/'+encodeURI(r.doi):europe+'article/'+encode(r.source)+'/'+encode(r.id);
}
function asReference(r){
  return [r.authorString,r.title,r.journalTitle||r.journalInfo?.journal?.title,r.pubYear,r.doi?'https://doi.org/'+r.doi:paperURL(r)].filter(Boolean).join(' ');
}
// Map only complete known keywords and leave Europe PMC expressions intact.
const plantTerms=new Map([
  ['拟南芥','Arabidopsis thaliana'],['水稻','Oryza sativa'],['大豆','Glycine max'],
  ['豆科','legume'],['根瘤','root nodule'],['结瘤','nodulation'],['共生固氮','symbiotic nitrogen fixation'],
  ['植物免疫','plant immunity'],['小肽','peptide'],['配体','ligand'],['受体','receptor'],
  ['信号转导','signal transduction'],['蛋白质结构','protein structure'],['蛋白结构','protein structure'],
  ['蛋白质复合物','protein complex'],['底物识别','substrate recognition'],['酶催化','enzyme catalysis']
]);
function queryFor(text){
  const s=text.trim().replace(/^(doi\s*:\s*|https?:\/\/(?:dx\.)?doi\.org\/)/i,'')
    .replace(/^https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)\/?(?:[?#].*)?$/i,'$1')
    .replace(/^https?:\/\/(?:pmc\.ncbi\.nlm\.nih\.gov|europepmc\.org)\/articles\/(PMC\d+)\/?(?:[?#].*)?$/i,'$1');
  if(/^10\.\d{4,9}\/[^"]+$/i.test(s))return 'DOI:"'+s+'"';
  if(/^(?:PMID\s*:?\s*)?\d{5,9}$/i.test(s))return '(SRC:MED AND EXT_ID:'+s.match(/\d+$/)[0]+')';
  if(/^(?:PMCID\s*:?\s*)?PMC\d+$/i.test(s))return s.match(/PMC\d+$/i)[0].toUpperCase();
  const match=topics.find(t=>t.name===s);
  const expanded=/[:"()]/.test(s)?s:s.split(/\s+/).map(w=>plantTerms.has(w)?'"'+plantTerms.get(w)+'"':w).join(' ');
  return match?match.query:s?'('+expanded+')':'';
}

function exportRIS(results){
  const line=(key,s)=>s?key+'  - '+String(s).replace(/[\r\n]+/g,' ')+'\r\n':'';
  const text=results.map(r=>{
    const authors=r.authorList?.author?.map(a=>[a.lastName,a.firstName].filter(Boolean).join(', ')||a.collectiveName||a.fullName)
      ||(r.authorString||'').replace(/\.$/,'').split(/,\s+/).map(s=>s.replace(/\s([A-Z]+)$/u,', $1'));
    return 'TY  - JOUR\r\n'+line('TI',r.title)+authors.map(a=>line('AU',a)).join('')+
      line('JO',r.journalInfo?.journal?.title||r.journalTitle)+line('PY',r.pubYear)+
      line('VL',r.journalInfo?.volume||r.journalVolume)+line('IS',r.journalInfo?.issue||r.issue)+
      line('DO',r.doi)+line('AN',r.pmid)+line('UR',paperURL(r))+'ER  - \r\n';
  }).join('\r\n');
  const a=document.createElement('a');
  a.download='PlantKit-'+results.length+'.ris';
  a.href=URL.createObjectURL(new Blob([text],{type:'application/x-research-info-systems;charset=utf-8'}));
  document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href),5000);
}

(()=>{
  const storageKey='plantkit:papers:v1';
  const endpoint='https://www.ebi.ac.uk/europepmc/webservices/rest/search?';
  const titleOf=r=>r.journalInfo?.journal?.title||r.journalTitle||'';
  const recordId=r=>String(r.doi||r.pmid||r.pmcid||(r.id?`${r.source}/${r.id}`:r.title)||'').toLowerCase();
  const same=(r,v)=>{
    if(v&&typeof v==='object'){
      return recordId(r)===recordId(v)||!!(r.pmid&&String(r.pmid)===String(v.pmid));
    }
    const key=String(v||'').toLowerCase();
    return !!key&&[recordId(r),r.id,r.pmid,r.pmcid].some(i=>i&&String(i).toLowerCase()===key);
  };
  const states={unread:'待读',reading:'在读',done:'已读'};
  function splitTags(raw){
    return [...new Set((Array.isArray(raw)?raw:String(raw||'').split(/[,，、；;]+/)).filter(t=>typeof t==='string').map(t=>t.trim()).filter(Boolean))];
  }
  function annotation(v){
    if(typeof v!=='string')throw Error('invalid annotation');
    return v;
  }
  function validateRecord(r){
    if(!r||typeof r.title!=='string'||!r.title.trim()||!(r.doi||r.pmid||(r.id&&r.source)))throw Error('invalid bibliography');
    const out=compact(r);
    for(const key of ['id','source','doi','pmid','pmcid','authorString','abstractText','journalTitle','firstPublicationDate','journalVolume','issue','pubYear','citedByCount']){
      if(out[key]!=null&&!['string','number'].includes(typeof out[key]))throw Error('invalid field');
    }
    if(out.authorList?.author?.some(a=>Object.values(a).some(s=>s!=null&&typeof s!=='string')))throw Error('invalid author');
    if(r.status!=null&&!Object.hasOwn(states,r.status))throw Error('invalid status');
    if(r.tags!=null&&(!Array.isArray(r.tags)||r.tags.some(t=>typeof t!=='string')))throw Error('invalid tags');
    if(r.reader!=null&&(Array.isArray(r.reader)||typeof r.reader!=='object'))throw Error('invalid reader');
    if(r.evidence!=null&&!Array.isArray(r.evidence))throw Error('invalid evidence');
    return {...out,savedAt:Number(r.savedAt)||Date.now(),note:annotation(r.note??''),tags:splitTags(r.tags),
      status:r.status||'unread',reader:{question:annotation(r.reader?.question??''),conclusion:annotation(r.reader?.conclusion??''),questions:annotation(r.reader?.questions??'')},
      evidence:(r.evidence||[]).map(v=>{
        if(!v||typeof v!=='object'||Array.isArray(v))throw Error('invalid evidence');
        return {quote:annotation(v.quote??''),loc:annotation(v.loc??''),comment:annotation(v.comment??'')};
      })};
  }
  function readLocal(){
    try{
      const list=JSON.parse(localStorage.getItem(storageKey)||'[]');
      if(Array.isArray(list))return list.map(validateRecord);
    }catch{}
    return [];
  }
  // Keep bibliographic fields only. Do not store API responses or query histories.
  function compact(r){
    const copy={};
    for(const k of ['source','id','pmid','pmcid','doi','title','authorString','pubYear','citedByCount','firstPublicationDate','abstractText','isOpenAccess']){
      if(r[k]!=null)copy[k]=r[k];
    }
    copy.journalTitle=titleOf(r);
    copy.journalVolume=r.journalInfo?.volume||r.journalVolume;
    copy.issue=r.journalInfo?.issue||r.issue;
    if(r.authorList?.author?.length)copy.authorList={author:r.authorList.author.map(
      ({lastName,firstName,fullName,collectiveName})=>({lastName,firstName,fullName,collectiveName}))};
    return copy;
  }
  let shelf=readLocal();
  const readRecord=r=>shelf.find(i=>same(i,r));
  function notify(){window.dispatchEvent(new Event('readingchange'))}
  function commit(list){
    shelf=list;
    let stored=true;
    try{localStorage.setItem(storageKey,JSON.stringify(shelf));}
    catch{stored=false;}
    notify();
    if(!stored)toast('存储不足，请在关闭页面前导出备份。');
    return stored;
  }
  window.addEventListener('storage',e=>{
    if(!e.key||e.key===storageKey){shelf=readLocal();notify()}
  });
  window.readingList={
    all:()=>shelf.slice(),get:readRecord,has:r=>!!readRecord(r),
    collect(records){
      const fresh=[];
      for(const r of records){
        if(!readRecord(r)&&!fresh.some(row=>same(row,r)))
          fresh.push(validateRecord({...compact(r),status:'unread'}));
      }
      if(!fresh.length){toast('所选论文都已收藏');return}
      if(commit([...fresh,...shelf]))toast(`已加入待读 · ${fresh.length} 篇`);
    },
    toggle(r){
      const found=readRecord(r);
      if(found){
        if((found.note||found.evidence?.length||Object.values(found.reader||{}).some(Boolean)||found.tags?.length)&&
          !confirm('移除这篇文献也会删除标签和阅读备注。确定移除吗？'))return true;
        if(commit(shelf.filter(item=>item!==found)))toast('已移出我的文献');
        return false;
      }
      if(!r?.title)return false;
      if(window.readingList.upsert(r,{}))toast('已收藏到我的文献');
      return true;
    },
    saveNote(r,note){return window.readingList.upsert(r,{note})},
    upsert(r,changes={}){
      const old=readRecord(r);
      const data={...compact(r),...old,...changes,savedAt:old?.savedAt||Date.now()};
      if(r.abstractText)data.abstractText=r.abstractText;
      if(changes.reader)data.reader={...old?.reader,...changes.reader};
      const row=validateRecord(data);
      return commit(old?shelf.map(item=>item===old?row:item):[row,...shelf]);
    }
  };
  function backup(){
    const body=JSON.stringify({type:'PlantKit.reading',version:1,records:shelf});
    const a=document.createElement('a');
    a.download='PlantKit-文献与备注-'+new Date().toISOString().slice(0,10)+'.json';
    a.href=URL.createObjectURL(new Blob([body],{type:'application/json'}));
    document.body.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(a.href),5000);
  }
  async function restore(file){
    if(file.size>15*1024*1024)throw Error('too large');
    const data=JSON.parse(await file.text());
    if(data?.type!=='PlantKit.reading'||data.version!==1||!Array.isArray(data.records))throw Error('invalid backup');
    const records=data.records.map(validateRecord);
    const ids=new Set(shelf.map(recordId)),pmids=new Set(shelf.map(t=>String(t.pmid)).filter(t=>t!=='undefined'));
    const added=records.filter(r=>{
      if(ids.has(recordId(r))||(r.pmid&&pmids.has(String(r.pmid))))return false;
      ids.add(recordId(r));if(r.pmid)pmids.add(String(r.pmid));return true;
    });
    if(added.length){
      if(!commit([...added,...shelf]))return;
    }
    toast(`导入 ${added.length} 篇，保留本机重复项 ${records.length-added.length} 篇`);
  }
  function localText(r){
    return [r.title,r.authorString,titleOf(r),r.pubYear,r.doi,r.pmid,r.note,...(r.tags||[]),
      ...Object.values(r.reader||{}),...(r.evidence||[]).flatMap(e=>Object.values(e))].join(' ').normalize('NFKC').toLowerCase();
  }
  const clean=r=>({...r,title:plainText(r.title)||'无题名',abstractText:plainText(r.abstractText)});
  const sampleIndex=r=>Number.isInteger(r.area)&&topics[r.area]?r.area:topics.findIndex(t=>same(t.sample,r));
  async function fetchPapers(args,signal){
    for(let attempt=0;attempt<3;attempt++){
      try{
        const res=await fetch(endpoint+args,{signal});
        if(res.ok)return await res.json();
        if(res.status<500)break;
      }catch(error){if(signal.aborted||attempt===2)throw error}
      if(attempt<2)await new Promise(resolve=>setTimeout(resolve,900*(attempt+1)));
    }
    throw Error('Could not load Europe PMC results');
  }

  window.loadNewPapers=async()=>{
    const args=new URLSearchParams({query:allDirections+' AND '+publicationRange(30),sort:'FIRST_PDATE_D desc',format:'json',resultType:'core',pageSize:4});
    const data=await fetchPapers(args,AbortSignal.timeout(30000));
    return data.resultList.result.map(row=>compact(clean(row)));
  };
  window.mountLiterature=function(container,{q='',topic=-1,scope=false,saved=false,shared='',sort:initialSort='date'}={}){
    const root=document.createElement('section');
    root.className='literature';
    root.setAttribute('aria-label','文献检索和收藏');
    root.innerHTML=`
      <div class="lit-tabs" role="group" aria-label="文献视图">
        <button data-lit="search">${icon('search')}文献检索</button>
        <button data-lit="saved">${icon('bookmark')}我的文献 <span class="lit-count"></span></button>
      </div>
      <div class="lit-body">
        <aside class="lit-side">
          <section class="lit-directions">
            <h3>研究方向</h3>
            <div class="lit-topics">
              <button data-topic="-1">全部方向</button>
              ${topics.map((t,i)=>`<button data-topic="${i}"><span class="lit-dot lit-d${i}"></span>${esc(t.name)}</button>`).join('')}
            </div>
            <select class="field lit-mobile-topics" aria-label="研究方向">
              <option value="-1">全部方向</option>
              ${topics.map((t,i)=>`<option value="${i}">${esc(t.name)}</option>`).join('')}
            </select>
            <button type="button" class="soft lit-toggle" aria-expanded="false" aria-controls="litOptions">更多筛选</button>
          </section>
          <div class="lit-options" id="litOptions">
            <label class="lit-range"><span>发表时间</span>
              <select id="years" class="field" aria-label="发表时间">
                <option value="">不限时间</option><option value="d7">近 7 天</option><option value="d30">近 30 天</option><option value="d90">近 90 天</option><option value="1">今年</option><option value="3">近 3 年</option><option value="5">近 5 年</option><option value="10">近 10 年</option><option value="custom">自定义年份</option>
              </select>
            </label>
            <form class="lit-custom" hidden>
              <input class="field" type="number" min="1500" max="2100" required aria-label="起始年份">
              <span>至</span>
              <input class="field" type="number" min="1500" max="2100" required aria-label="结束年份">
              <button type="submit" class="soft">应用年份</button>
            </form>
            <label class="lit-kind">文献类型<select class="field" aria-label="文献类型">
              <option value="">全部类型</option><option value="Review">综述</option><option value="Journal Article">期刊论文</option><option value="Preprint">预印本</option>
            </select></label>
            <label class="lit-state-filter">阅读状态<select class="field" aria-label="阅读状态"><option value="">全部状态</option>
              ${Object.entries(states).map(([v,name])=>`<option value="${v}">${name}</option>`).join('')}
            </select></label>
            <label class="lit-tag-filter">标签<select class="field" aria-label="标签"></select></label>
            <label class="lit-open"><input type="checkbox">仅开放获取</label>
            <label class="lit-filter"><input id="byLab" type="checkbox">仅徐曙彤课题组</label>
            <form class="lit-refine">
              <label>期刊<input type="text" maxlength="135" class="field" id="litJournal" placeholder="如 Nature Plants" list="journalIdeas" autocomplete="off"></label>
              <datalist id="journalIdeas"><option>Nature Plants</option><option>The Plant Cell</option><option>Nature Communications</option><option>Molecular Plant</option><option>Plant Physiology</option><option>New Phytologist</option><option>The Plant Journal</option></datalist>
              <details class="lit-advanced"><summary>更多筛选条件</summary>
                <label>作者<input class="field" maxlength="80" id="litAuthor" type="text" placeholder="如 Shutong Xu"></label>
                <label>被引次数至少<input class="field" id="litCites" type="number" placeholder="不限" min="0" max="9999999"></label>
                <label>排除词<input class="field" id="litExclude" type="text" maxlength="120" placeholder="多个词用逗号分隔"></label>
                <label><input type="checkbox" id="litClean">排除更正和撤稿记录</label>
              </details>
              <button class="soft" type="submit">应用筛选</button>
            </form>
            <label class="lit-noted"><input type="checkbox">仅有备注</label>
          </div>
          <div class="lit-backup">
            <button class="link lit-backup-out">${icon('download')}备份文献与备注</button>
            <button class="link lit-backup-in">导入备份</button>
            <input type="file" accept=".json,application/json" aria-label="选择文献备份" hidden>
            <p class="lit-warning" role="alert"></p>
          </div>
          <p class="lit-info"></p>
        </aside>
        <div class="lit-main">
          <form id="papersForm" class="lit-search" role="search">
            ${icon('search')}
            <input id="paperQuery" type="search" aria-label="文献关键词" maxlength="450" spellcheck="false" autocomplete="off">
            <button class="primary" type="submit">检索</button>
          </form>
          <div class="lit-recent" role="group" aria-label="追踪新论文">
            <strong>追踪新文</strong>
            <button type="button" data-interval="d7">近 7 天</button>
            <button type="button" data-interval="d30">近 30 天</button>
            <button type="button" data-interval="d90">近 90 天</button>
            <button type="button" id="preprints">仅预印本</button>
            <button type="button" id="byIndex" title="按 Europe PMC 首次收录时间查找，包括较早发表的论文">最近收录</button>
          </div>
          <div class="lit-presets">
            <select class="field" aria-label="已保存的筛选" id="litPresets"><option value="">已保存的筛选</option></select>
            <button type="button" class="link" id="savePreset">${icon('plus')}保存筛选</button>
            <button type="button" class="link" id="removePreset" hidden>删除</button>
            <button type="button" class="link" id="sharePreset">${icon('copy')}复制筛选链接</button>
            <div class="lit-publishers" aria-label="直接访问出版平台">
              <span>首发直达</span>
              ${external('https://www.nature.com/nplants/research-articles','Nature Plants')}
              ${external('https://academic.oup.com/plcell/advance-articles','The Plant Cell')}
              ${external('https://www.biorxiv.org/collection/plant-biology','bioRxiv')}
            </div>
            <textarea class="field" id="shareURL" hidden readonly aria-label="手动复制筛选链接" rows="2"></textarea>
          </div>
          <div id="litChips"></div>
          <div class="lit-controls">
            <h2 id="paperStatus" role="status"></h2>
            <select id="sort" class="field" aria-label="结果排序">
              <option value="relevance">相关度优先</option><option value="date">最新发表</option><option value="indexed">最近收录</option><option value="cited">引用最多</option>
            </select>
            <button type="button" class="link lit-reset">清空筛选</button>
          </div>
          <details class="lit-expression" hidden>
            <summary>查看检索式</summary>
            <textarea class="field" aria-label="Europe PMC 检索式" rows="3" readonly></textarea>
            <button class="link" type="button">${icon('copy')}复制检索式</button>
          </details>
          <div class="lit-results">
            <div class="lit-batch">
              <label><input class="lit-all" type="checkbox"><span>全选</span></label>
              <div class="lit-batch-actions">
                <button class="link" id="litCompare" type="button" hidden>多篇对比</button>
                <button class="link" id="litMeeting" type="button" hidden>组会提纲 (.md)</button>
                <button class="link" id="litBib" type="button" hidden>${icon('download')}导出 BibTeX</button>
                <button class="link" id="litNotesMd" type="button" hidden>${icon('download')}导出笔记 (.md)</button>
                <button class="link" id="litCollect" type="button" hidden>${icon('bookmark')}加入待读</button>
                <button id="export" type="button" class="link">${icon('download')}<span>导出 RIS</span></button>
              </div>
            </div>
            <div class="lit-list"></div>
          </div>
          <div class="lit-bottom"></div>
        </div>
      </div>`;
    container.replaceChildren(root);
    const one=s=>root.querySelector(s);
    const many=s=>[...root.querySelectorAll(s)];
    const input=one('#paperQuery'),years=one('#years'),sort=one('#sort'),byLab=one('#byLab');
    const noted=one('.lit-noted input'),list=one('.lit-list'),batch=one('.lit-batch'),allBox=one('.lit-all');
    const status=one('#paperStatus'),more=one('.lit-bottom'),exportBtn=one('#export');
    const expression=one('.lit-expression'),expressionText=one('.lit-expression textarea');
    one('.lit-expression button').onclick=async()=>{
      try{await navigator.clipboard.writeText(expressionText.value);toast('已复制检索式')}
      catch{expressionText.select();toast('请手动复制选中的检索式')}
    };
    const openOnly=one('.lit-open input'),type=one('.lit-kind select'),state=one('.lit-state-filter select'),tag=one('.lit-tag-filter select');
    const [startYear,endYear]=many('.lit-custom input'),now=new Date().getFullYear();
    const selection=new Set();
    const journal=one('#litJournal'),author=one('#litAuthor'),minimum=one('#litCites'),exclude=one('#litExclude'),cleanOnly=one('#litClean');
    const advanced=one('.lit-advanced'),refine=one('.lit-refine'),chips=one('#litChips');
    const toggleOptions=one('.lit-toggle');
    function expandOptions(expand){
      toggleOptions.setAttribute('aria-expanded',String(expand));
      toggleOptions.textContent=expand?'收起筛选':'更多筛选';
    }
    toggleOptions.onclick=()=>expandOptions(toggleOptions.getAttribute('aria-expanded')!=='true');
    one('.lit-options').addEventListener('invalid',()=>expandOptions(true),true);
    const presets=one('#litPresets'),deletePreset=one('#removePreset');
    let items=[],cursor='*',controller,activeQuery='',disposed=false;
    const abstractLoads=new Set();
    let mode=saved?'saved':'search';
    let direction=Number.isInteger(topic)&&topics[topic]?topic:-1;
    const keyword=String(q||'').trim();
    const initialTopic=topics.findIndex(t=>t.name===keyword);
    if(initialTopic!==-1&&!saved)direction=initialTopic;
    const draft={
      search:{text:saved||initialTopic!==-1?'':keyword,years:scope||keyword?'':'d30',sort:['cited','date'].includes(initialSort)?initialSort:'relevance',scope:!!scope},
      saved:{text:saved?keyword:'',years:'',sort:'relevance',noted:false}
    };
    function updateTags(){
      const value=tag.value;
      const all=[...new Set(shelf.flatMap(r=>r.tags||[]))].sort((a,b)=>a.localeCompare(b,'zh'));
      if(tag.dataset.keys===JSON.stringify(all))return;
      tag.dataset.keys=JSON.stringify(all);
      tag.innerHTML='<option value="">全部标签</option>'+all.map(s=>`<option value="${esc(s)}">${esc(s)}</option>`).join('');
      if(all.includes(value))tag.value=value;
    }
    function updateForm(){
      const savedMode=mode==='saved';
      many('[data-lit]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.lit===mode));
      one('.lit-count').textContent=shelf.length;
      one('.lit-directions').hidden=savedMode;
      for(const part of many('.lit-filter,.lit-kind,.lit-open,.lit-refine,.lit-presets,.lit-recent'))part.hidden=savedMode;
      many('[data-interval]').forEach(b=>b.setAttribute('aria-pressed',years.value===b.dataset.interval));
      one('#preprints').setAttribute('aria-pressed',type.value==='Preprint');
      const indexed=!savedMode&&sort.value==='indexed';
      one('#byIndex').setAttribute('aria-pressed',indexed);
      one('.lit-range span').textContent=indexed?'收录时间':'发表时间';
      years.setAttribute('aria-label',one('.lit-range span').textContent);
      sort.querySelector('[value=indexed]').hidden=savedMode;
      for(const o of years.options)if(o.value.startsWith('d'))o.hidden=savedMode;
      chips.hidden=savedMode;
      for(const part of many('.lit-noted,.lit-state-filter,.lit-tag-filter,.lit-backup'))part.hidden=!savedMode;
      one('.lit-custom').hidden=years.value!=='custom';
      one('.lit-backup-out').disabled=!shelf.length;
      updateTags();
      one('.lit-mobile-topics').value=String(direction);
      many('[data-topic]').forEach(b=>b.setAttribute('aria-pressed',+b.dataset.topic===direction));
      input.placeholder=savedMode?'搜索标题、作者、标签或备注':'关键词、题名、DOI 或 PMID';
      one('.lit-search button').textContent=savedMode?'筛选':'检索';
      sort.options[0].textContent=savedMode?'最近收藏':'相关度优先';
      let info=savedMode?'文献、标签和阅读备注仅保存在本机。导入备份时保留本机重复项。RIS 只含题录。':
        '按 Europe PMC 首次发表日期追踪新文，数据库收录可能有延迟。'+external(lab+'index.htm','课题组主页');
      if(!savedMode&&byLab.checked)info=`以 ${external('https://orcid.org/0000-0002-9894-1735','作者 ORCID')} 和已核对的 DOI 匹配华农署名论文，可能有遗漏。`;
      if(indexed)info='当前按 Europe PMC 首次收录时间筛选，可能含早前已发表的论文。'+(byLab.checked?info:'');
      const t=topics[direction];
      one('.lit-info').innerHTML=(!savedMode&&t?external(t.url,t.name)+'<br>'+esc(t.detail)+'。<br><br>':'')+info;
    }
    function changeMode(next){
      if(next!==mode)draft[mode]={text:input.value,years:years.value,sort:sort.value,scope:byLab.checked,noted:noted.checked,from:startYear.value,to:endYear.value};
      mode=next;
      const state=draft[mode];
      input.value=state.text;
      years.value=state.years;
      startYear.value=state.from||now-4;endYear.value=state.to||now;
      sort.value=state.sort;
      byLab.checked=!!state.scope;
      noted.checked=!!state.noted;
      updateForm();
    }
    function bookmarkHTML(r){
      const marked=!!readRecord(r);
      return `<button class="lit-mark" aria-pressed="${marked}" title="${marked?'取消收藏':'收藏文献'}" aria-label="${marked?'取消收藏':'收藏'} ${esc(r.title)}">${icon('bookmark')}</button>`;
    }
    function badges(saved){
      return saved?`<span class="lit-state">${states[saved.status]||states.unread}</span>${(saved.tags||[]).map(s=>`<span>${esc(s)}</span>`).join('')}`:'';
    }
    function entry(r,i){
      const pub=frontier.lookup(r);
      const digest=pub&&frontier.digest(pub);
      const index=sampleIndex(r),note=readRecord(r)?.note||'';
      const category=index>-1?`<span class="lit-topic"><span class="lit-dot lit-d${index}"></span>${topics[index].name}</span>`:'';
      const meta=[titleOf(r),r.citedByCount!=null?'被引 '+r.citedByCount+' 次':''].filter(Boolean);
      const published=r.firstPublicationDate||r.pubYear;
      const indexed=sort.value==='indexed'&&r.firstIndexDate;
      const dates=[indexed?esc(indexed)+' 收录':'',published?esc(published)+(indexed?' 首发':''):''].filter(Boolean).join(' · ');
      const doiLink=r.doi?external('https://doi.org/'+encodeURI(r.doi),'DOI '+r.doi,'lit-doi'):'';
      const links=[
        r.pmid?external(paperURL(r),'PubMed'):(!r.doi?external(paperURL(r),'原始记录'):''),
        r.pmcid?external(europe+'articles/'+encode(r.pmcid),r.isOpenAccess==='Y'?'开放全文':'查看全文'):''
      ].join('');
      return `<article class="lit-paper" data-paper="${i}">
        <input type="checkbox" class="lit-choose" aria-label="选择 ${esc(r.title)}">
        <div class="lit-title">
          <div class="lit-meta">${dates?`<time title="${indexed?'首次收录及发表日期':'首次发表日期'}">${dates}</time>`:''}${preprint(r)?'<span class="lit-preprint">预印本</span>':''}${category}${esc(meta.join(' · '))}${r.isOpenAccess==='Y'?'<span class="lit-oa">开放获取</span>':''}${digest?'<span class="lit-oa">AI 中文速读</span>':''}</div>
          <h3><button class="lit-source">${esc(digest?.titleZh||r.caption||r.title)}</button></h3>
          ${digest||r.caption?`<div class="lit-caption">${esc(r.title)}</div>`:''}
        </div>
        ${bookmarkHTML(r)}
        <div class="lit-detail">
          ${r.authorString?`<div class="lit-author" title="${esc(r.authorString)}">${esc(r.authorString)}</div>`:''}
          ${doiLink}
          <div class="lit-badges">${badges(readRecord(r))}</div>
          <div class="lit-actions">
            <button class="lit-read">${icon('file')}速览</button>
            ${r.abstractText||r.pmid?`<button class="lit-abstract-btn" aria-expanded="false">摘要 <span></span></button>`:''}
            <button class="copy-ref">${icon('copy')}复制引用</button>
            <button class="lit-note-btn" aria-expanded="false"><span>${note?'编辑备注':'标签与备注'}</span></button>
            ${links}
          </div>
          <div class="lit-abstract" hidden></div>
          <div class="lit-note" hidden>
            <div class="lit-classify">
              <select class="field" aria-label="设定阅读状态">${Object.entries(states).map(([v,t])=>`<option value="${v}">${t}</option>`).join('')}</select>
              <input class="field" maxlength="300" aria-label="文献标签" placeholder="添加标签，用逗号分隔">
            </div>
            <textarea class="field" placeholder="记录关键结论、图号或待确认的问题…" maxlength="6000" rows="3" aria-label="读书备注"></textarea>
            <div class="lit-note-footer"><span role="status">${note?'已保存在本机':'保存备注会同时收藏这篇论文。'}</span>
            <button class="soft lit-save">保存</button></div>
          </div>
          <div class="lit-quote" hidden></div>
        </div>
      </article>`;
    }
    function updateBatch(){
      batch.hidden=!items.length;
      const count=selection.size;
      one('#litCollect').hidden=!count||mode==='saved';
      one('#litCompare').hidden=count<2||count>6;
      one('#litMeeting').hidden=!count;
      one('#litBib').hidden=!count&&!(mode==='saved'&&items.length);
      one('#litNotesMd').hidden=!(mode==='saved'&&items.length);
      allBox.checked=!!items.length&&count===items.length;
      allBox.indeterminate=!!count&&count!==items.length;
      one('.lit-batch label span').textContent=count?`已选 ${count} / ${items.length} 篇`:`全选已显示的 ${items.length} 篇`;
      one('#export span').textContent=count?`导出 ${count} 篇 RIS`:'导出已显示的 RIS';
    }
    function render(rows,append=false){
      if(!append){selection.clear();items=[];list.replaceChildren()}
      const start=items.length;
      items.push(...rows);
      list.insertAdjacentHTML('beforeend',rows.map((r,i)=>entry(r,start+i)).join(''));
      updateBatch();
    }
    function refresh(){
      if(disposed)return;
      one('.lit-count').textContent=shelf.length;
      one('.lit-backup-out').disabled=!shelf.length;
      updateTags();
      if(mode==='saved'){
        const matches=savedMatches();
        if(matches.length!==items.length||matches.some((r,i)=>!same(r,items[i]))){localResults();return}
        items=matches;
      }
      for(const el of many('.lit-paper')){
        const r=items[+el.dataset.paper],saved=readRecord(r);
        const current=el.querySelector('.lit-mark');
        if(!!saved!== (current.getAttribute('aria-pressed')==='true')){
          const focused=current===document.activeElement;
          current.outerHTML=bookmarkHTML(r);
          if(focused)el.querySelector('.lit-mark').focus({preventScroll:true});
        }
        el.querySelector('.lit-note-btn span').textContent=saved?.note?'编辑备注':'标签与备注';
        el.querySelector('.lit-badges').innerHTML=badges(saved);
        if(!el.querySelector('.lit-note').hidden&&!el.querySelector('textarea').dataset.dirty)fillNote(el,saved);
      }
    }
    window.addEventListener('readingchange',refresh);
    function cancel(){
      if(controller){controller.abort();controller=null}
      for(const c of abstractLoads)c.abort();
      abstractLoads.clear();
    }
    function clearResults(){cancel();render([]);more.replaceChildren();expression.hidden=true}
    function empty(message,button,action){
      more.innerHTML=`<div class="lit-message"><p>${esc(message)}</p><button class="soft">${esc(button)}</button></div>`;
      more.querySelector('button').onclick=action;
    }
    function range(){
      return years.value==='custom'?[+startYear.value,+endYear.value]:years.value?[now-Number(years.value)+1,now]:[0,0];
    }
    function filtered(rows){
      const [min,max]=range();
      const result=rows.filter(r=>!min||(Number(r.pubYear)>=min&&Number(r.pubYear)<=max));
      if(sort.value==='date')result.sort((a,b)=>String(b.firstPublicationDate||b.pubYear).localeCompare(String(a.firstPublicationDate||a.pubYear)));
      if(sort.value==='cited')result.sort((a,b)=>(b.citedByCount||0)-(a.citedByCount||0));
      return result;
    }
    function savedMatches(){
      const terms=input.value.trim().normalize('NFKC').toLowerCase().split(/\s+/);
      return filtered(shelf.filter(r=>(!state.value||r.status===state.value)&&(!tag.value||r.tags?.includes(tag.value))
        &&(!noted.checked||r.note||r.evidence?.length||Object.values(r.reader||{}).some(Boolean))
        &&terms.every(x=>localText(r).includes(x))));
    }
    function localResults(){
      clearResults();
      const matches=savedMatches();
      status.textContent=`收藏文献 · ${matches.length} 篇`;
      render(matches);
      if(!shelf.length)empty('收藏论文后，可以在这里查看、写备注和导出题录。','去检索',()=>switchView('search'));
      else if(!matches.length)empty('没有符合筛选条件的收藏文献。','清除筛选',reset);
    }
    function compose(){
      const parts=[topics[direction]?.query,queryFor(input.value),byLab.checked?labFilter:''].filter(Boolean);
      const quote=s=>'"'+s.replace(/["\\]/g,' ').trim()+'"';
      if(journal.value.trim()){
        const titles=[...new Set(splitTags(journal.value).flatMap(v=>[v,v.replace(/\./g,'')]))];
        if(titles.length)parts.push('('+titles.map(t=>'JOURNAL:'+quote(t)).join(' OR ')+')');
      }
      if(author.value.trim())parts.push('AUTH:'+quote(author.value));
      if(!parts.length)parts.push(allDirections);
      if(type.value)parts.push(type.value==='Preprint'?'SRC:PPR':`PUB_TYPE:"${type.value}"`);
      if(openOnly.checked)parts.push('OPEN_ACCESS:Y');
      const [min,max]=range();
      const indexed=sort.value==='indexed';
      if(years.value.startsWith('d'))parts.push(publicationRange(Number(years.value.slice(1)),indexed));
      else if(indexed&&min)parts.push(`FIRST_IDATE:[${min}-01-01 TO ${max}-12-31]`);
      else if(min)parts.push(`PUB_YEAR:[${min} TO ${max}]`);
      else if(sort.value==='date'&&!/^(?:DOI:|\(SRC:MED AND EXT_ID:|PMC\d+)/.test(parts[0]))parts.push(publicationRange());
      if(+minimum.value>0)parts.push(`CITED:[${+minimum.value} TO *]`);
      const omit=splitTags(exclude.value).map(w=>'TITLE_ABS:'+quote(plantTerms.get(w)||w));
      if(cleanOnly.checked)omit.push(...['Published Erratum','Retracted Publication','Retraction of Publication','Correction','preprint-withdrawal','preprint-removal'].map(v=>'PUB_TYPE:'+quote(v)));
      if(omit.length)parts.push('NOT ('+omit.join(' OR ')+')');
      return parts.join(' AND ');
    }
    const configKey='plantkit:filters:v1';
    let options=[];
    try{
      const source=JSON.parse(localStorage.getItem(configKey)||'[]');
      if(Array.isArray(source))options=source.filter(x=>x&&typeof x.label==='string'&&x.values&&typeof x.values==='object');
    }catch{}
    const fields={text:input,year:years,order:sort,kind:type,journal,author,minimum,exclude,byLab,openOnly,cleanOnly};
    const shareBox=one('#shareURL');
    let applied='';
    function currentConfig(){
      const values={direction};
      for(const [key,el] of Object.entries(fields))values[key]=el.type==='checkbox'?el.checked:el.value.trim();
      if(years.value==='custom'){values.from=startYear.value;values.to=endYear.value}
      return values;
    }
    function refreshPresets(){
      shareBox.hidden=true;
      const current=JSON.stringify(currentConfig());
      const i=options.findIndex(o=>JSON.stringify(o.values)===current);
      presets.innerHTML='<option value="">已保存的筛选'+(options.length?' ('+options.length+')':'')+'</option>'+
        options.map((o,i)=>`<option value="${i}">${esc(o.label)}</option>`).join('');
      presets.value=i<0?'':String(i);deletePreset.hidden=i<0;
      presets.disabled=!options.length;
      one('#savePreset').hidden=i>=0;
    }
    function persistFilters(){
      try{localStorage.setItem(configKey,JSON.stringify(options));return true}
      catch{toast('此浏览器暂时无法保存筛选');return false}
    }
    function validFilters(){
      if(!refine.reportValidity())return false;
      if(years.value!=='custom')return true;
      endYear.setCustomValidity(+startYear.value>+endYear.value?'结束年份应不早于起始年份。':'');
      return one('.lit-custom').reportValidity();
    }
    one('#sharePreset').onclick=async()=>{
      if(!validFilters())return;
      const values=currentConfig(),params=new URLSearchParams();
      if(applied!==JSON.stringify(values))search();
      for(const [key,value] of Object.entries(values)){
        if(value===''||value===false||value===-1||(key==='order'&&value==='date'))continue;
        params.set(key,value===true?'1':String(value));
      }
      const base=location.protocol==='https:'?location.href.split('#')[0]:'https://plantkit-lab-desk.prettycrane131073.chatgpt.site/';
      const href=base+'#papers?'+(params.size?params:'order=date');
      try{await navigator.clipboard.writeText(href);toast('已复制筛选链接，不含收藏和备注')}
      catch{shareBox.hidden=false;shareBox.value=href;shareBox.select();toast('请手动复制选中的链接')}
    };
    one('#savePreset').onclick=()=>{
      if(!validFilters())return;
      const values=currentConfig();
      const label=[topics[direction]?.name,input.value.trim(),journal.value.trim(),author.value.trim(),
        byLab.checked?'徐曙彤课题组':'',years.value?(years.value==='custom'?startYear.value+'–'+endYear.value:years.selectedOptions[0].textContent):'',
        type.value?type.selectedOptions[0].textContent:'',openOnly.checked?'开放获取':'',+minimum.value?'被引 ≥ '+minimum.value:'',
        exclude.value?'排除 '+exclude.value:'',cleanOnly.checked?'过滤更正和撤稿':'',sort.selectedOptions[0].textContent
      ].filter(Boolean).join(' · ');
      options.unshift({label,values});
      if(persistFilters())toast('已保存到当前浏览器，可在下拉列表中复用');
      refreshPresets();if(applied!==JSON.stringify(values))search();
    };
    presets.onchange=()=>{
      if(!presets.value){refreshPresets();return}
      applyConfig(options[+presets.value].values);
    };
    function applyConfig(conf){
      direction=[0,1,2].includes(conf.direction)?conf.direction:-1;
      for(const [key,field] of Object.entries(fields)){
        if(field.type==='checkbox')field.checked=conf[key]===true;
        else if(field.tagName==='SELECT')field.value=[...field.options].some(o=>o.value===conf[key])?conf[key]:(key==='order'?'date':'');
        else field.value=typeof conf[key]==='string'?conf[key].slice(0,field.maxLength>0?field.maxLength:7):'';
      }
      startYear.value=/^\d{4}$/.test(conf.from)?conf.from:now-4;endYear.value=/^\d{4}$/.test(conf.to)?conf.to:now;
      advanced.open=!!(author.value||minimum.value||exclude.value||cleanOnly.checked);
      search();
    }
    deletePreset.onclick=()=>{
      if(presets.value==='')return;
      options.splice(+presets.value,1);if(persistFilters())toast('已移除这组筛选，当前结果已保留');
      refreshPresets();
    };
    function drawChips(){
      const pills=[];
      function add(label,clear){pills.push({label,clear})}
      if(direction>=0)add(topics[direction].name,()=>direction=-1);
      if(sort.value==='indexed')add('按首次收录日期',()=>sort.value='date');
      if(years.value)add(years.value==='custom'?startYear.value+'–'+endYear.value:years.selectedOptions[0].textContent,()=>years.value='');
      if(type.value)add(type.selectedOptions[0].textContent,()=>type.value='');
      if(openOnly.checked)add('开放获取',()=>openOnly.checked=false);
      if(byLab.checked)add('徐曙彤课题组',()=>byLab.checked=false);
      if(journal.value.trim())add(journal.value,()=>journal.value='');
      if(author.value.trim())add('作者 '+author.value,()=>author.value='');
      if(+minimum.value)add('被引 ≥ '+minimum.value,()=>minimum.value='');
      if(exclude.value.trim())add('排除 '+exclude.value,()=>exclude.value='');
      if(cleanOnly.checked)add('过滤更正及撤稿',()=>cleanOnly.checked=false);
      const fallback=!input.value.trim()&&direction===-1&&!byLab.checked&&!journal.value.trim()&&!author.value.trim();
      chips.innerHTML=(fallback?'<span>检索三个研究方向</span>':'')+pills.map(({label},i)=>
        `<button type="button" aria-label="移除筛选 ${esc(label)}" data-chip="${i}">${esc(label)}${icon('x')}</button>`).join('');
      chips.onclick=e=>{const b=e.target.closest('[data-chip]');if(b){pills[+b.dataset.chip].clear();search()}};
    }
    async function search(next=false){
      updateForm();
      if(mode==='search'&&!next){
        if(!validFilters())return;
        const snapshot=JSON.stringify(currentConfig());
        if(applied!==snapshot&&location.hash.startsWith('#papers?')&&!restoring)history.replaceState(history.state,'','#papers');
        applied=snapshot;
        drawChips();refreshPresets();
      }
      if(years.value==='custom'){
        endYear.setCustomValidity(+startYear.value>+endYear.value?'结束年份应不早于起始年份。':'');
        if(!one('.lit-custom').reportValidity())return;
      }
      if(mode==='saved'){localResults();return}
      if(!next){
        activeQuery=compose();
        clearResults();cursor='*';
        expressionText.value=activeQuery;
        expression.hidden=false;
        one('.lit-expression summary').textContent=/[\u3400-\u9fff]/.test(input.value)&&!/[一-龥]/.test(activeQuery)?'已转换为英文关键词 · 查看检索式':'查看检索式';
      }
      const args=new URLSearchParams({query:activeQuery,format:'json',resultType:'core',pageSize:10,cursorMark:cursor});
      if(sort.value!=='relevance')args.set('sort',({date:'FIRST_PDATE_D',indexed:'FIRST_IDATE_D',cited:'CITED'})[sort.value]+' desc');
      const link=external(europe+'search?query='+encode(activeQuery),'在 Europe PMC 中查看');
      status.textContent=next?'正在加载更多…':'正在检索 Europe PMC…';
      more.innerHTML='<div class="lit-loading" aria-hidden="true"></div>';
      const local=controller=new AbortController();
      const timeout=setTimeout(()=>local.abort(),35000);
      try{
        const data=await fetchPapers(args,local.signal);
        if(local!==controller||disposed)return;
        const records=data.resultList?.result;
        if(!Array.isArray(records)||!Number.isFinite(+data.hitCount))throw Error('format');
        const seen=new Set(items.map(recordId));
        const added=records.map(clean).filter(r=>{
          const key=recordId(r);
          if(!key||seen.has(key))return false;
          seen.add(key);return true;
        });
        render(added,next);
        const count=Number(data.hitCount);
        status.textContent=`检索结果 · ${count.toLocaleString()} 篇`;
        const nextPage=data.nextCursorMark;
        const canLoad=nextPage&&cursor!==nextPage&&count>items.length&&records.length;
        cursor=nextPage;
        more.innerHTML=`${canLoad?'<button class="ghost" id="load">加载更多</button>':''} ${link}`;
        if(!items.length){
          if(years.value.startsWith('d')){
            const wider={d7:'d30',d30:'d90',d90:''}[years.value];
            empty('这段时间内没有匹配的论文。可以放宽时间，保留其他筛选条件。',wider?'扩大至近 '+wider.slice(1)+' 天':'取消时间限制',()=>{years.value=wider;search()});
          }else empty('没有匹配的论文。试试英文关键词，或移除年份、课题组等限制。','清除筛选',reset);
        }
        if(one('#load'))one('#load').onclick=()=>search(true);
      }catch{
        if(controller!==local||disposed)return;
        status.textContent=next?'未能继续加载':'实时检索暂不可用';
        more.innerHTML=`<div class="lit-message"><p>${next?'已保留之前的结果。':'请检查网络，或在 Europe PMC 继续检索。'}</p><button class="soft" id="retry">重试</button> ${link}</div>`;
        one('#retry').onclick=()=>search(next);
      }finally{clearTimeout(timeout);if(local===controller)controller=null}
    }
    async function abstract(r,panel){
      if(r.abstractText){panel.textContent=r.abstractText;return}
      if(panel.dataset.waiting||!r.pmid)return;
      panel.textContent='正在获取摘要…';panel.dataset.waiting='1';
      const c=new AbortController();
      abstractLoads.add(c);
      const timeout=setTimeout(()=>c.abort(),15000);
      try{
        const args=new URLSearchParams({query:queryFor('PMID:'+r.pmid),format:'json',resultType:'core',pageSize:1});
        const res=await fetch(endpoint+args,{signal:c.signal});
        if(!res.ok)throw Error();
        const found=(await res.json()).resultList?.result?.[0];
        if(!panel.isConnected||disposed)return;
        if(found&&String(found.pmid)===String(r.pmid))r.abstractText=plainText(found.abstractText);
        panel.textContent=r.abstractText||'该记录未提供摘要，可通过 DOI 查看原文。';
      }catch{panel.textContent='未获取到摘要。可以重新展开，或在 PubMed 查看。'}
      finally{clearTimeout(timeout);abstractLoads.delete(c);delete panel.dataset.waiting}
    }
    // Retain the search and all expanded papers when opening the reading list.
    let searchCache=null;
    function switchView(view){
      if(view===mode)return;
      if(mode==='search'&&!controller){
        searchCache={rows:items.slice(),selected:[...selection],list:[...list.childNodes],more:[...more.childNodes],status:status.textContent,withQuery:!expression.hidden};
      }
      changeMode(view);
      if(view==='search'&&searchCache){
        clearResults();
        items=searchCache.rows;searchCache.selected.forEach(i=>selection.add(i));
        list.replaceChildren(...searchCache.list);more.replaceChildren(...searchCache.more);
        status.textContent=searchCache.status;expression.hidden=!searchCache.withQuery;searchCache=null;
        updateBatch();refresh();
      }else search();
      window.literatureTab?.(view==='saved');
    }
    const switchTab=savedView=>switchView(savedView?'saved':'search');
    window.changeLiteratureTab=switchTab;
    function reset(){
      input.value='';years.value='';sort.value=mode==='search'?'date':'relevance';
      if(mode==='saved'){noted.checked=false;state.value='';tag.value=''}
      else{direction=-1;byLab.checked=false;type.value='';openOnly.checked=false;refine.reset();advanced.open=false}
      startYear.value=now-4;endYear.value=now;endYear.setCustomValidity('');
      search();
    }
    function selectDirection(i){direction=i===direction?-1:i;search()}
    many('[data-lit]').forEach(b=>b.onclick=()=>switchView(b.dataset.lit));
    many('[data-topic]').forEach(b=>b.onclick=()=>selectDirection(+b.dataset.topic));
    one('.lit-mobile-topics').onchange=e=>selectDirection(+e.target.value);
    for(const b of many('[data-interval]'))b.onclick=()=>{
      years.value=years.value===b.dataset.interval?'':b.dataset.interval;
      if(sort.value!=='indexed')sort.value='date';search();
    };
    one('#preprints').onclick=()=>{type.value=type.value==='Preprint'?'':'Preprint';if(sort.value!=='indexed')sort.value='date';search()};
    one('#byIndex').onclick=()=>{sort.value=sort.value==='indexed'?'date':'indexed';search()};
    for(const control of [byLab,sort,noted,type,openOnly,state,tag])control.onchange=()=>search();
    years.onchange=()=>{
      updateForm();
      if(years.value==='custom'){refreshPresets();startYear.focus();return}
      search();
    };
    startYear.oninput=endYear.oninput=()=>{endYear.setCustomValidity('');refreshPresets()};
    refine.oninput=refreshPresets;
    one('.lit-custom').onsubmit=e=>{e.preventDefault();search()};
    one('.lit-backup-out').onclick=backup;
    const fileInput=one('.lit-backup input');
    one('.lit-backup-in').onclick=()=>fileInput.click();
    fileInput.onchange=async()=>{
      const f=fileInput.files[0];fileInput.value='';
      if(!f)return;
      one('.lit-warning').textContent='';
      try{await restore(f)}
      catch{one('.lit-warning').textContent='导入未完成，请选择植研集导出的 JSON 备份（15 MB 以内）。'}
    };
    one('.lit-reset').onclick=reset;
    refine.onsubmit=e=>{e.preventDefault();expandOptions(false);search()};
    one('#litCollect').onclick=()=>{
      readingList.collect(items.filter((r,i)=>selection.has(i)));
      selection.clear();many('.lit-choose').forEach(b=>b.checked=false);updateBatch();
    };
    one('#litCompare').onclick=()=>frontier.openCompare(items.filter((_,i)=>selection.has(i)));
    one('#litMeeting').onclick=()=>{
      const rows=items.filter((_,i)=>selection.has(i));
      frontier.downloadText(`PlantKit-组会提纲-${PlantDiscovery.dateKey()}.md`,PlantStudio.exportGroupMeetingMarkdown(rows,frontier.getValidDigestsMap(rows),readingList.all(),{date:PlantDiscovery.dateKey()}),'text/markdown;charset=utf-8');
      toast('已导出组会提纲');
    };
    one('#litBib').onclick=()=>{
      const rows=selection.size?items.filter((_,i)=>selection.has(i)):items;
      frontier.downloadText(`PlantKit-${rows.length}.bib`,PlantStudio.exportBibTeX(rows),'application/x-bibtex;charset=utf-8');
      toast('已导出 BibTeX');
    };
    one('#litNotesMd').onclick=()=>{
      const rows=selection.size?items.filter((_,i)=>selection.has(i)):items;
      frontier.downloadText(`PlantKit-笔记-${PlantDiscovery.dateKey()}.md`,PlantStudio.exportNotesMarkdown(rows,frontier.getValidDigestsMap(rows),readingList.all()),'text/markdown;charset=utf-8');
      toast('已导出笔记 Markdown');
    };
    one('#papersForm').onsubmit=e=>{
      e.preventDefault();
      const exact=topics.findIndex(t=>t.name===input.value.trim());
      if(mode==='search'&&exact>=0){direction=exact;input.value=''}
      if(mode==='search'&&years.value==='d30'&&/^(?:DOI:|\(SRC:MED AND EXT_ID:|PMC\d+)/.test(queryFor(input.value))){
        years.value='';toast('已取消近 30 天限制，按文献编号查找');
      }
      search();
    };
    input.oninput=()=>{
      if(mode==='saved'){localResults();return}
      refreshPresets();drawChips();
      applied='';
      clearResults();
      status.textContent='按 Enter 或点击检索';
    };
    allBox.onchange=()=>{
      selection.clear();
      many('.lit-choose').forEach((box,i)=>{
        box.checked=allBox.checked;
        if(box.checked)selection.add(i);
      });
      updateBatch();
    };
    exportBtn.onclick=()=>exportRIS(selection.size?items.filter((_,i)=>selection.has(i)):items);
    list.onchange=e=>{
      if(!e.target.matches('.lit-choose'))return;
      const i=+e.target.closest('.lit-paper').dataset.paper;
      if(e.target.checked)selection.add(i);else selection.delete(i);
      updateBatch();
    };
    list.onkeydown=e=>{
      if(e.target.matches('.lit-note textarea')&&(e.ctrlKey||e.metaKey)&&e.key==='Enter'){
        e.preventDefault();e.target.closest('.lit-note').querySelector('.lit-save').click();
      }
    };
    function fillNote(el,row){
      const field=el.querySelector('.lit-note textarea');
      field.value=row?.note||'';
      el.querySelector('.lit-classify input').value=(row?.tags||[]).join('，');
      el.querySelector('.lit-classify select').value=row?.status||'unread';
    }
    list.onclick=async e=>{
      const b=e.target.closest('button');
      if(!b)return;
      const el=b.closest('.lit-paper');
      const r=items[+el.dataset.paper];
      const sub=s=>el.querySelector(s);
      if(b.matches('.lit-source,.lit-read')){
        window.openReader(readRecord(r)?{...r,...readRecord(r)}:r);
      }else if(b.matches('.lit-mark')){
        const was=readRecord(r);
        if(!window.readingList.toggle(r)&&was&&el.isConnected){
          sub('.lit-note').hidden=true;
          sub('.lit-note-btn').setAttribute('aria-expanded','false');
          sub('textarea').value='';
        }
      }else if(b.matches('.lit-abstract-btn')){
        const panel=sub('.lit-abstract');
        panel.hidden=!panel.hidden;
        b.setAttribute('aria-expanded',String(!panel.hidden));
        if(!panel.hidden)abstract(r,panel);
      }else if(b.matches('.copy-ref')){
        const quote=asReference(r);
        try{await navigator.clipboard.writeText(quote);toast('已复制引用')}
        catch{
          const panel=sub('.lit-quote');panel.hidden=false;
          panel.innerHTML='<textarea class="field" rows="3" aria-label="手动复制引用" readonly></textarea>';
          panel.firstChild.value=quote;panel.firstChild.select();
          toast('请手动复制选中的引用');
        }
      }else if(b.matches('.lit-note-btn')){
        const panel=sub('.lit-note');
        panel.hidden=!panel.hidden;
        b.setAttribute('aria-expanded',String(!panel.hidden));
        if(!panel.hidden){
          const field=panel.querySelector('textarea');
          if(!field.dataset.dirty)fillNote(el,readRecord(r));
          panel.oninput=()=>{field.dataset.dirty='1';sub('.lit-note-footer span').textContent='尚未保存'};
          field.focus();
        }
      }else if(b.matches('.lit-save')){
        const field=sub('.lit-note textarea');
        const text=field.value.trim();
        const tags=splitTags(sub('.lit-classify input').value);
        const ok=window.readingList.upsert(r,{note:text,tags,status:sub('.lit-classify select').value});
        sub('.lit-note-footer span').textContent=ok?'已保存在本机':'本次会话有效';
        delete field.dataset.dirty;
      }
    };
    let restoring=true;
    changeMode(mode);refreshPresets();drawChips();
    if(shared&&!saved){
      const params=new URLSearchParams(shared);
      const conf={direction:params.has('direction')?Number(params.get('direction')):-1,from:params.get('from'),to:params.get('to')};
      for(const [key,el] of Object.entries(fields)){
        if(params.has(key))conf[key]=el.type==='checkbox'?params.get(key)==='1':params.get(key);
      }
      applyConfig(conf);
    }else search();
    restoring=false;
    return ()=>{
      if(window.changeLiteratureTab===switchTab)delete window.changeLiteratureTab;
      disposed=true;cancel();window.removeEventListener('readingchange',refresh);root.remove();
    };
  };
})();
