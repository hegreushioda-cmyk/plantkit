(() => {
  const D=()=>globalThis.PlantDiscovery, S=PlantSubscriptions, C=PlantCalendar, Core=PlantNewsCore;
  const bookmarkKey='plantkit:news:bookmarks:v1';
  const categories=S.categories, directions=S.directions;
  const groups=[
    [1,/nitrogenase|nitrogen.fixation|diazotroph|固氮/i],
    [2,/nodulat|rhizobi|arbuscular mycorrhiz|根瘤|菌根/i],
    [3,/signal|kinase|receptor|immun|气孔|信号|受体/i],
    [4,/peptide|\b(?:scoop|ctnip|screw)\d*\b|小肽/i],
    [5,/structur|cryo.em|crystall|结构|冷冻电镜/i],
    [6,/cataly|enzyme|transferase|synthase|phosphatase|酶/i],
    [7,/alphafold|machine learning|deep learning|artificial intelligence|protein language model|AI.guided|人工智能/i]
  ];
  const computationalMethods=/\b(?:molecular dynamics simulations?|computation[- ]driven|3D (?:imaging|reconstruction)|computational modeling)\b/i;
  const textOf=item=>[item.title,item.en,item.summary,item.source,item.code,item.url,item.record?.authorString,
    item.record?.abstractText,...(item.directions||[]),...(item.identities||[]).flatMap(p=>[p.name,p.institution,p.orcid])].filter(Boolean).join(' ');
  function inferDirections(text){
    const matches=groups.filter(([,pattern])=>pattern.test(text)).map(([i])=>directions[i]);
    return matches.length?matches:[directions[0]];
  }
  const dayPattern=/^\d{4}-\d{2}-\d{2}$/;
  const sourceLabel=({kind,source=''})=>['paper','cluster'].includes(kind)?
    source.split(' : ')[0].replace(/\s+\([^()]*,[^()]*\)\s*$/,'').trim():source;
  function publicationDay(record,day,today){
    if(dayPattern.test(day)&&day<=today){
      if(record.dateKind==='在线发表'||record.dateKind==='首次收录')return {date:day,dateKind:record.dateKind};
      if(!record.firstPublicationDate&&!record.publishedDate&&!record.electronicPublicationDate&&record.firstIndexDate===day){
        return {date:day,dateKind:'首次收录'};
      }
    }
    const issued=record.firstPublicationDate||record.publishedDate||day;
    if(issued<=today&&day<=today)return {date:day};
    for(const [date,dateKind] of [[record.electronicPublicationDate,'在线发表'],[record.firstIndexDate,'首次收录']]){
      if(dayPattern.test(date)&&date<=today)return {date,dateKind};
    }
    return {date:day};
  }
  const methodLabel=method=>({'EM':'冷冻电镜','ELECTRON MICROSCOPY':'冷冻电镜','X-RAY':'X 射线衍射',
    'X-RAY DIFFRACTION':'X 射线衍射','SOLUTION NMR':'溶液核磁共振'})[method]||method;
  const publicationTypes=row=>[row.type,row.publicationType,row.articleType,row.status,...[row.types||row.pubTypeList?.pubType||[],row.flags||[]].flat()].filter(Boolean);
  const frontMatter=/^(?:(?:issue[ -]information|journal[ -]issue|masthead|table[ -]of[ -]contents|cover[ -]image|front[ -]matter)\b|期刊目录|卷期信息)/i;
  const isFrontMatter=row=>[row.originalTitle||row.title,...publicationTypes(row)].some(value=>frontMatter.test(String(value||'').trim()));
  const correction=/\b(?:(?:author|publisher)[’'s\s-]*correction|corrigendum|erratum)\b/i;
  const isCorrection=row=>correction.test(row.originalTitle||row.title)||publicationTypes(row).some(value=>correction.test(value));
  function paperStatus(row){
    const flags=D().typesOf({...row,types:publicationTypes(row)});
    if(flags.includes('撤稿'))return '撤稿';
    if(flags.includes('关注声明'))return '关注声明';
    if(flags.includes('更正')||flags.includes('期刊更正')||isCorrection(row))return '期刊更正';
    if(flags.includes('预印本'))return '预印本';
    if(flags.includes('评论')||flags.includes('编辑评论'))return '编辑评论';
    if(flags.includes('正式发表'))return '正式发表';
    return '发表状态待核对';
  }
  function rollingPaper(row){
    const flags=[...(row.flags||[]),row.status].filter(Boolean);
    const indexedOnly=row.firstIndexDate&&!row.firstPublicationDate&&!row.publishedDate&&!row.electronicPublicationDate;
    const fallback=row.dateKind==='首次收录'||indexedOnly?undefined:row.date;
    return {...row,title:row.originalTitle||row.title,source:row.status==='预印本'?'PPR':row.source,
      firstPublicationDate:row.firstPublicationDate||row.publishedDate||fallback,
      journalTitle:row.source,flags,oaUrl:row.url};
  }
  const labIdentity={name:'Shutong Xu',orcid:'0000-0002-9894-1735',institution:'华中农业大学'};
  const orcidKey=value=>String(value||'').trim().replace(/^https?:\/\/orcid\.org\//i,'');
  function paperIdentities(record,...lists){
    const identities=[...new Map(lists.flat().filter(Boolean).map(person=>
      [[person.name,orcidKey(person.orcid),person.institution].join('|'),person])).values()];
    if(D().isLab(record)&&!identities.some(person=>orcidKey(person.orcid)===labIdentity.orcid))identities.push({...labIdentity});
    return identities;
  }
  const firstInstitution=identities=>identities.find(person=>person.institution?.trim())?.institution.trim();
  function structure(entry,paper,extra={}){
    const code=entry.pdbId||entry.code, predicted=entry.evidence==='pred';
    const status=predicted?'预测模型':paper?.status==='正式发表'||entry.status==='实验结构'?'实验结构':'待发表结构';
    return {...extra,id:(predicted?'model:':'pdb:')+code,kind:'structure',category:'蛋白结构',
      code,title:extra.title||paper?.title||entry.title||code,source:predicted?'AlphaFold DB':'RCSB PDB',
      evidence:predicted?'pred':'exp',status,date:entry.releaseDate||entry.date,modelDate:entry.modelDate,
      method:predicted?'AlphaFold':methodLabel(entry.method),resolution:predicted?undefined:entry.resolution,
      species:entry.species||paper?.record?.organisms?.join('、'),uniprot:entry.uniprot,doi:paper?.record?.doi||entry.doi,
      paper:entry.paper||paper?.id,directions:extra.directions||paper?.directions||[directions[5]],
      url:predicted?entry.url:'https://www.rcsb.org/structure/'+code,
      preview:predicted?entry.url:'https://www.rcsb.org/3d-view/'+code,
      image:predicted?null:/^[1-9][a-z0-9]{3}$/i.test(code)?
        'https://www.ebi.ac.uk/pdbe/static/entry/'+code.toLowerCase()+'_assembly_1_chain_front_image-800x800.png':
        'https://cdn.rcsb.org/images/structures/pdb/'+code.toLowerCase()+'_assembly-1.jpeg'};
  }
  function build(rows,snapshot,editorial,getDigest=()=>null,today=C.dayAt(Date.now())){
    const papers=new Map(), structures=new Map(), papersByPmid=new Map(), aliases=new Map();
    const rollingAnalyses=new Map();
    const sourceNames=new Map((snapshot.sources||[]).filter(source=>source.id).map(source=>[source.id,source.name]));
    const collectedRow=item=>{
      if(item.kind!=='paper')return isCorrection(item)?{...item,status:'期刊更正'}:item;
      const record=rollingPaper(item);
      return {...item,status:paperStatus(record),firstPublicationDate:record.firstPublicationDate,...publicationDay(record,item.date,today)};
    };
    const keepRow=item=>!isFrontMatter(item);
    const collected=(snapshot.items||[]).filter(keepRow).map(item=>({...collectedRow(item),
      sourceNames:(item.sourceIds||[]).map(id=>sourceNames.get(id)).filter(Boolean)}));
    const collectedIds=new Set(collected.map(item=>item.id));
    for(const item of editorial.items||[]){
      if(item.kind!=='paper'||!keepRow(item)||!item.url||!dayPattern.test(item.date)||collectedIds.has(item.id))continue;
      collected.push({...collectedRow(item),title:item.originalTitle||item.title,summary:undefined,sourceNames:[]});
    }
    const attachSources=(record,item)=>{
      aliases.set(item.id,record);
      record.sourceNames=[...new Set([...(record.sourceNames||[]),...item.sourceNames])];
      record.priority=Math.max(record.priority||0,item.priority||0);
    };
    const curated=new Map((snapshot.papers||[]).map(row=>[D().identity(row),row]));
    for(const original of [...rows,...curated.values()]){
      const key=D().identity(original);
      if(papers.has(key))continue;
      const meta=editorial.papers?.[key]||{}, curatedRecord=curated.get(key);
      const record={...curatedRecord,...original};
      if(isFrontMatter(record))continue;
      const digest=getDigest(original), id='paper:'+key, url=record.doi?'https://doi.org/'+record.doi:
        record.pmid?'https://pubmed.ncbi.nlm.nih.gov/'+record.pmid+'/':record.oaUrl;
      const dates=publicationDay(record,meta.date||D().dateOf(record),today), status=paperStatus(record);
      const identities=paperIdentities(record,meta.identities||[],original.identities||[],curatedRecord?.identities||[]);
      const paper={
        id,kind:'paper',category:'科研进展',record,digest,url,...dates,status,title:meta.title||digest?.titleZh||record.title,
        source:record.journalTitle||(status==='预印本'?'预印本平台':'原始记录'), en:record.title,
        summary:meta.summary||digest?.keyFindings||digest?.oneLiner,
        why:meta.why||digest?.whyWatch,identities,
        affiliation:meta.affiliation?.trim()||record.affiliation?.trim()||firstInstitution(identities)||(D().isLab(record)?labIdentity.institution:undefined),
        directions:meta.directions||inferDirections(record.title+' '+(record.abstractText||'')),
        analysis:meta.summary?{mode:'curated'}:digest&&{mode:'b',analysisScope:digest.analysisScope}
      };
      if(dayPattern.test(paper.date)&&url&&status!=='撤稿'&&!(record.source==='PDB'&&!record.pmid&&!record.doi)){
        papers.set(key,paper);
        if(record.pmid)papersByPmid.set(record.pmid,paper);
      }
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
    for(const item of collected){
      if(item.kind==='paper'){
        const record=rollingPaper(item);
        if(item.status==='撤稿')continue;
        const existing=papers.get(item.doi)||papersByPmid.get(item.pmid);
        if(existing){
          attachSources(existing,item);
          if(item.mode==='b'||item.analysis?.mode==='b')rollingAnalyses.set(existing.id,item);
          existing.identities=paperIdentities(existing.record,existing.identities,item.identities||[]);
          existing.affiliation||=item.affiliation?.trim()||firstInstitution(existing.identities);
          for(const field of ['authorString','abstractText','affiliation']){
            if(!existing.record[field]?.trim()&&record[field]?.trim())existing.record[field]=record[field];
          }
          if(!existing.record.notice&&record.notice)existing.record.notice=record.notice;
          if(D().typesOf(record).includes('原文有更正'))existing.record.flags=[...new Set([...(existing.record.flags||[]),'原文有更正'])];
          if(item.status==='期刊更正')existing.status=item.status;
          existing.related=[...(existing.related||[]),...(item.related||[])];
          if(item.directions?.length)existing.directions=[...new Set([...existing.directions,...item.directions])];
          if(!existing.analysis&&item.summary)existing.sourceSummary??=item.summary;
          continue;
        }
        const identities=paperIdentities(record,item.identities||[]);
        const summary=item.mode==='b'||item.analysis?.mode==='b'?item.summary:undefined;
        papers.set(D().identity(record),{...item,record,en:record.title,summary,sourceSummary:item.summary,
          identities,affiliation:item.affiliation?.trim()||firstInstitution(identities)||(D().isLab(record)?labIdentity.institution:undefined),
          directions:item.directions?.length?item.directions:inferDirections(item.title+' '+(item.summary||''))});
        if(item.pmid)papersByPmid.set(item.pmid,papers.get(D().identity(record)));
      }
      if(item.kind==='structure'){
        const existing=structures.get(item.code);
        if(existing)attachSources(existing,item);
        else structures.set(item.code,structure(item,papers.get(item.doi),item));
      }
    }
    const events=(snapshot.events||[]).map(event=>({...event,kind:'calendar',category:'学术机会',status:event.type,date:C.displayDay(event),event,
      identities:[{institution:event.institution||event.source}]}));
    const tools=(snapshot.tools||[]).map(item=>({...item,kind:'tool',category:'AI 科研',directions:[directions[7]],
      analysis:{mode:'curated'}}));
    const stories=(snapshot.stories||[]).map(item=>({...item,kind:'news',analysis:{mode:'curated'}}));
    const hrefKey=url=>url.replace(/\/$/,'');
    const toolKey=item=>item.tool?.toLowerCase()+'|'+String(item.version||'').replace(/^v/i,'');
    for(const item of collected){
      if(item.kind==='tool'){
        const curatedTool=tools.find(tool=>toolKey(tool)===toolKey(item));
        if(curatedTool){
          attachSources(curatedTool,item);
          if(item.summary)curatedTool.sourceSummary=item.summary;
          curatedTool.url=item.url;
          curatedTool.publishedAt=item.publishedAt;
        }else tools.push(item);
      }
      if(item.kind==='news'){
        const curatedStory=stories.find(story=>hrefKey(story.url)===hrefKey(item.url));
        if(curatedStory)attachSources(curatedStory,item);
        else stories.push(item);
      }
      if(item.kind==='calendar'&&!events.some(event=>event.status===item.status&&event.event.start===item.event.start&&
        hrefKey(event.url)===hrefKey(item.url))){
        const event={...item.event,id:item.id,type:item.status,title:item.title,url:item.url,source:item.source,summary:item.summary};
        events.push({...item,event});
      }
    }
    const catalogItems=[...stories,...tools,...events,...structures.values(),...papers.values()];
    const byId=new Map(catalogItems.map(item=>[item.id,item]));
    const byUrl=new Map(catalogItems.map(item=>[item.kind+'|'+Core.canonicalUrl(item.url),item]));
    const reference=ref=>byId.get(ref)||aliases.get(ref)||papers.get(ref)||papersByPmid.get(ref)||structures.get(ref);
    const resolved=row=>{
      const local=aliases.get(row.id)||byId.get(row.id)||
        (row.kind==='paper'&&(papers.get(row.doi)||papersByPmid.get(row.pmid)))||
        (row.kind==='structure'&&structures.get(row.code))||
        byUrl.get(row.kind+'|'+Core.canonicalUrl(row.url))||reference(row.id);
      return local&&(!row.kind||row.kind===local.kind)&&(!row.status||row.status===local.status)?local:null;
    };
    const agentRecords=new Map((editorial.records||[]).filter(keepRow).map(row=>[row.id,collectedRow(row)]));
    const editionPapers=new Map([...agentRecords.values()].filter(row=>row.kind==='paper').flatMap(row=>
      [row.doi,row.pmid&&'pmid:'+row.pmid].filter(Boolean).map(key=>[key,row])));
    const editionStructures=new Map([...agentRecords.values()].filter(row=>row.kind==='structure').map(row=>[row.code,row]));
    const recordEntry=row=>resolved(row)||(row.url&&{...row,external:true});
    const entry=ref=>{
      const row=agentRecords.get(ref);
      return row?recordEntry(row):reference(ref);
    };
    const distinct=list=>[...new Map(list.filter(Boolean).map(item=>[item.id,item])).values()];
    const externalLinks=new Map();
    for(const row of agentRecords.values()){
      const item=resolved(row);
      if(!item)continue;
      const links=distinct((row.related||[]).map(entry)).filter(link=>link.id!==item.id&&link.status!==item.status);
      if(!links.length)continue;
      item.related=[...(item.related||[]),...links.filter(link=>!link.external).map(link=>link.id)];
      externalLinks.set(item.id,distinct([...(externalLinks.get(item.id)||[]),...links.filter(link=>link.external)]));
    }
    for(const linked of Core.linkVersions(catalogItems)){
      const item=byId.get(linked.id);
      if(item)item.versionLinks=distinct([...linked.versionLinks,...(externalLinks.get(item.id)||[])]);
    }
    const editionDigests=(editorial.items||[]).filter(keepRow).map(collectedRow);
    const dailyDigests=new Map(editionDigests.flatMap(digest=>{
      const item=resolved(digest);
      return item?[[item.id,digest]]:[];
    }));
    for(const item of catalogItems){
      const digest=dailyDigests.get(item.id);
      const modeB=digest?.mode==='b'?digest:rollingAnalyses.get(item.id)||
        (item.analysis?.mode==='b'||item.mode==='b'?item:null);
      if(item.kind==='paper'&&digest){
        for(const field of ['abstractText','authorString','affiliation']){
          if(!item.record[field]?.trim()&&digest[field]?.trim())item.record[field]=digest[field];
        }
        item.affiliation||=item.record.affiliation?.trim();
      }
      if(item.kind==='calendar'||(item.analysis&&!modeB))continue;
      const analysis=modeB?.analysis||(modeB===item?{mode:'b',analysisScope:item.analysisScope}:modeB)||
        digest||Core.buildModeADigest(item);
      item.analysis=analysis;
      item.sourceSummary??=item.summary;
      item.summary=analysis.summary||modeB?.summary||item.summary;
      item.why=analysis.why||modeB?.why||item.why;
      if((digest||modeB)&&item.kind==='paper')item.title=modeB?.analysis?.title||modeB?.title||digest?.title||item.title;
    }
    const clusters=(editorial.clusters||[]).flatMap(spec=>{
      const paperLinks=distinct((spec.papers||[]).map(ref=>papers.get(ref)||
        (editionPapers.has(ref)?recordEntry(editionPapers.get(ref)):entry(ref)))).filter(item=>item.kind==='paper');
      const structureLinks=distinct((spec.structures||[]).map(ref=>structures.get(ref)||
        (editionStructures.has(ref)?recordEntry(editionStructures.get(ref)):entry(ref)))).filter(item=>item.kind==='structure');
      const storyLinks=distinct([...(spec.stories||[]),...(!spec.curated?spec.recordIds||[]:[])].map(entry))
        .filter(item=>item.kind==='news');
      const members=distinct([...paperLinks,...structureLinks,...storyLinks]);
      const lead=members.find(item=>item===reference(spec.lead)||item.doi===spec.lead||item.code===spec.lead)||members[0];
      if(!lead)return [];
      const plate=structureLinks.find(item=>!item.external&&editorial.projections?.[item.code]?.length);
      return [{...spec,kind:'cluster',category:'专题',status:lead.status,date:spec.date||lead.date||lead.modelDate,
        source:lead.source,url:lead.url,lead,papers:paperLinks,structures:structureLinks,stories:storyLinks,
        plate,related:spec.related||[],identityText:paperLinks.map(textOf).join(' '),analysis:spec}];
    });
    const items=new Map();
    for(const item of [...clusters,...catalogItems]){
      // Multiple deadlines can share a call for abstracts. Their event IDs stay distinct.
      if(!items.has(item.id)){
        item.search=textOf(item)+' '+(item.identityText||'');
        items.set(item.id,item);
      }
    }
    const editionItems=new Map();
    const selectedIds=new Set([...(editorial.briefing?.itemIds||[]),
      ...(editorial.briefing?.sections||[]).flatMap(section=>section.itemIds||[])]);
    const digestById=new Map(editionDigests.map(digest=>[digest.id,digest]));
    for(const id of selectedIds){
      const digest=digestById.get(id);
      const item=digest&&resolved(digest)||entry(id)||digest&&recordEntry(digest);
      if(!item)continue;
      editionItems.set(id,digest?{...item,title:digest.title||item.title,summary:digest.summary||item.summary,
        why:digest.why||item.why,explore:digest.explore,analysis:digest}:item);
    }
    return {items,editionItems,papers:[...papers.values()],structures:[...structures.values()],clusters,events,tools,stories};
  }
  let previous, model, modelDay;
  async function loadEdition(){
    if(!newsData.packed||typeof DecompressionStream==='undefined')return;
    try{
      const bytes=Uint8Array.from(atob(newsData.packed),char=>char.charCodeAt(0));
      const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
      const {items,records}=await new Response(stream).json();
      newsData.snapshot.items=items;
      newsData.digests.records=records;
      previous=undefined;
    }catch(error){
      console.warn('无法读取内嵌滚动资讯，已保留基础快照。',error);
    }
  }
  function catalog(){
    const rows=frontier.getAllRows(),today=C.dayAt(Date.now());
    if(previous!==rows||modelDay!==today){
      model=build(rows,newsData.snapshot,newsData.digests,frontier.digest,today);
      previous=rows;
      modelDay=today;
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
      const reason=S.matchEntity(entity,item.identities||[],{text:item.search||textOf(item),directions:item.directions});
      return reason?[{entity,reason}]:[];
    });
  }
  function recommend(items,{direction='',limit=5,explore=true,now=Date.now()}={}){
    const prefs=S.preferences(), factors=S.normalizedWeights(prefs.weights);
    const local=S.deriveLocalSignals();
    const journals=new Set(prefs.journals.map(S.journalKey));
    const localJournals=new Map(local.journals.map(({label,count})=>[S.journalKey(label),count]));
    const localDirections=new Map(local.directions.map(({label,count})=>[label,count]));
    const scored=items.filter(item=>!direction||item.directions?.includes(direction)).map(item=>{
      const itemDirections=item.directions||[], value=item.search||textOf(item);
      const hit=itemDirections.filter(d=>prefs.directions.includes(d));
      const relatedMethod=!hit.length&&prefs.directions.includes(directions[7])&&
        computationalMethods.test([item.en,item.record?.abstractText].join(' '));
      const followed=peerMatches(item);
      const affiliation=prefs.school&&S.matchEntity({kind:'institution',name:prefs.school},item.identities||[]);
      const keywords=prefs.keywords.filter(word=>S.matches(value,word));
      const source=S.journalKey(sourceLabel(item)), journal=journals.has(source);
      const localDirection=Math.max(0,...itemDirections.map(d=>localDirections.get(d)||0));
      const localWord=local.keywords.find(({label})=>S.matches(value,label));
      const localInterest=Math.max(localJournals.get(source)||0,localWord?.count||0);
      const age=Math.max(0,(now-Date.parse(item.date))/86400000);
      const quality=({'正式发表':1,'数据库公告':1,'软件更新':1,'机构新闻':1,'编辑评论':.85,'预印本':.5,
        '发表状态待核对':.25,'预测模型':.55})[item.status]??.8;
      const followsScore=followed.length?1:affiliation?0.5:0;
      const directionScore=hit.length?(prefs.directions.includes(itemDirections[0])?0.9:0.1)+
        0.1*hit.length/itemDirections.length:relatedMethod?0.8:Math.min(.25,localDirection/12);
      const signals=[directionScore,
        Math.min(1,(keywords.length+Number(journal))/2+Math.min(.25,localInterest/12)),followsScore,
        Number.isFinite(age)?Math.exp(-age/120):0,prefs.categories.includes(item.category)?quality:quality*.35];
      const score=signals.reduce((sum,value,i)=>sum+value*factors[i],0);
      return {item,score,reason:[...keywords,...hit.slice(0,2),relatedMethod&&'相关计算方法',...followed.map(x=>x.entity.name),
        journal&&'关注期刊 '+sourceLabel(item),localWord&&'本机阅读线索 '+localWord.label].filter(Boolean).join(' · ')};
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
    '预测模型':'is-predicted','期刊更正':'is-unverified','发表状态待核对':'is-unverified'})[status]||'';
  const titleKey=title=>String(title||'').normalize('NFKC').replace(/\s+/g,' ').trim().toLowerCase();
  const englishTitle=item=>titleKey(item.en)&&!titleKey(item.title).includes(titleKey(item.en))?item.en:'';
  function correctionNotice(item){
    const record=item.record||item;
    const reference=record.notice||record.commentCorrectionList?.commentCorrection?.find(row=>/erratum in|correction in/i.test(row.type))?.id;
    if(!reference&&!D().typesOf(record).includes('原文有更正'))return null;
    const ref=String(reference||'').trim();
    const doi=D().validDoi(ref);
    const url=/^\d+$/.test(ref)?'https://pubmed.ncbi.nlm.nih.gov/'+ref+'/':
      doi?'https://doi.org/'+doi:
      /^https:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/\d+\/?$/i.test(ref)?ref:
      item.versionLinks?.find(link=>link.status==='期刊更正')?.url;
    return {url};
  }
  function dateLabel(item){
    if(item.event)return C.period(item.event);
    if(!item.date)return item.modelDate?'模型生成 '+item.modelDate:'';
    return [item.dateKind,item.date].filter(Boolean).join(' ');
  }
  function meta(item){
    const date=dateLabel(item), notice=correctionNotice(item);
    const fields=[`<b class="mp-meta-source" title="${esc(item.source)}">${esc(sourceLabel(item))}</b>`,
      date&&`<span${item.publishedAt?' title="'+esc(item.publishedAt)+'"':''}>${esc(date)}</span>`,
      item.status&&`<span class="mp-status-text ${statusClass(item.status)}">${esc(item.status)}</span>`,
      notice&&'<span class="mp-status-text is-unverified">原文有更正</span>',
      notice?.url&&out(notice.url,'核对更正通知')];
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
      ${paths.map((path,i)=>`<polyline points="${esc(projectionPoints(path))}" fill="none" stroke="${colors[i%colors.length]}" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>`).join('')}</svg>`:
      `<span class="mp-structure-fallback mp-structure-unavailable">${icon('box')}<span>离线暂无坐标预览</span></span>`;
    return `<span class="mp-plate-media">${svg}${item.image&&validURL(item.image)?
      `<img src="${esc(item.image)}" alt="${esc(item.code)} PDBe / RCSB PDB 生物组装体" loading="lazy" decoding="async" referrerpolicy="no-referrer">`:''}</span>`;
  }
  function projectionPoints(path){
    if(!path.startsWith('~'))return path;
    const bytes=atob(path.slice(1)), points=[];
    for(let i=0;i<bytes.length;i+=2)points.push(bytes.charCodeAt(i)+','+bytes.charCodeAt(i+1));
    return points.join(' ');
  }
  function structureActions(item){
    const pdb=item.evidence==='exp'?`<a class="mp-text-action" href="#structure?q=${encodeURIComponent(item.code)}" data-pdb="${esc(item.code)}">站内速查</a>`:'';
    const protein=item.uniprot?`<a class="mp-text-action" href="#protein?q=${encodeURIComponent(item.uniprot)}" data-uniprot="${esc(item.uniprot)}">蛋白速查</a>`:'';
    return out(item.preview,'三维预览')+pdb+protein;
  }
  const guide=item=>item.manual?`<a class="mp-text-action" href="#manual/${esc(item.manual)}" data-guide="${esc(item.manual)}">${icon('book')}站内手册</a>`:'';
  function linked(cluster,limit=Infinity){
    const links=(label,list)=>list.length?`<div class="mp-cluster-row"><span class="mp-cluster-kind">${label}</span>
      <div class="mp-cluster-items">${list.slice(0,limit).map(item=>{
        const cls=item.code?'mp-cluster-item mp-cluster-pdb':'mp-cluster-item', title=item.code||item.title||item.source;
        return item.external?out(item.url,title,cls):button(title,'detail',item.id,cls);
      }).join('')}${list.length>limit?button('查看全部 '+list.length+' 条','detail',cluster.id,'mp-cluster-item'):''}</div></div>`:'';
    return `<div class="mp-cluster-links">${links('关联论文',cluster.papers)}${links('关联结构',cluster.structures)}${links('关联报道',cluster.stories)}
      ${cluster.related.length?`<div class="mp-cluster-row"><span class="mp-cluster-kind">延伸阅读</span><div class="mp-cluster-items">${cluster.related.map(item=>button(item.title,'detail','paper:'+item.doi,'mp-cluster-item')).join('')}</div></div>`:''}</div>`;
  }
  function interpretation(item){
    const modes={curated:'人工核验',a:'Mode A · 规则与原文证据',A:'Mode A · 规则与原文证据',b:'Mode B · 模型解读'};
    const analysis=item.analysis;
    if(!analysis)return '';
    const evidence=analysis.evidence?.[0];
    const scope=analysis.analysisScope||(evidence?.field==='structure'?'基于结构条目':
      evidence?.field?.endsWith('abstractText')||evidence?.field?.endsWith('abstract')?'基于摘要':'');
    const fields=[modes[analysis.mode],scope,analysis.model].filter(Boolean);
    return `<p class="mp-interpretation"><strong>解读来源</strong> ${esc(fields.join(' · '))}</p>
      ${analysis.verification?.length?`<p>${esc(analysis.verification.join(' · '))}</p>`:''}
      ${analysis.url&&analysis.url!==item.url?out(analysis.url,'解读所据来源'):''}`;
  }
  function versionChain(item){
    const links=item.versionLinks?.filter(link=>link.url)||[];
    if(!links.length)return '';
    return `<section class="mp-dossier-section mp-version-chain"><h4>跨版本关联</h4>
      <p>可沿以下公开记录核对版本与证据对应关系。</p>
      <ul>${links.map(link=>{
        const label=[link.status,link.code||catalog().items.get(link.id)?.code||link.source,link.date].filter(Boolean).join(' · ');
        return '<li>'+out(link.url,label)+'</li>';
      }).join('')}</ul></section>`;
  }
  function dossier(item){
    if(!item)return;
    const paper=item.paper&&catalog().items.get(item.paper);
    const extra=item.kind==='cluster'&&item.papers?linked(item):
      item.kind==='structure'?`<div class="mp-struct-plate">${plate(item)}</div><p>${esc([item.species,item.method,item.resolution&&item.resolution+' Å'].filter(Boolean).join(' · '))}</p>
        <div class="mp-action-links">${structureActions(item)}${paper?button(paper.title,'detail',paper.id):''}</div>`:
      item.event?`<p>${esc(C.period(item.event))} · ${esc(item.event.zone)} · ${esc(C.countdown(item.event))}</p>`:'';
    const original=out(item.url,item.event?'主办方公告':item.kind==='structure'?'原始条目':'原始来源','mp-action-outline');
    const en=englishTitle(item);
    show('来源与详情',`<div class="mp-dossier">${meta(item)}<h3 class="mp-dossier-title">${esc(item.title)}</h3>
      ${en?`<p class="mp-dossier-en">${esc(en)}</p>`:''}
      ${item.summary?`<div class="mp-dossier-section"><h4>${item.kind==='tool'?'更新内容':'速览'}</h4><p>${esc(item.summary)}</p></div>`:''}
      ${item.sourceSummary?`<div class="mp-dossier-section"><h4>来源快照</h4><p>${esc(item.sourceSummary)}</p></div>`:''}
      ${item.why||item.impact?`<div class="mp-dossier-callout"><strong>${item.impact?'实际影响':'为什么值得关注'}</strong><p>${esc(item.why||item.impact)}</p></div>`:''}
      ${extra}${versionChain(item)}<div class="mp-provenance-box">${interpretation(item)}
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
    const collected=(newsData.snapshot.sources||[]).map(source=>source.id?source:
      {...source,state:source.state||'verified',checkedAt:source.checkedAt||source.checked});
    const auto=new Set(collected.map(source=>source.name));
    return [...collected,...Object.entries(snapshot.states||{}).flatMap(([key,state])=>{
      const name=sourceNames[key]||key;
      return auto.has(name)?[]:[{name,...state,checkedAt:state.at}];
    })];
  }
  const stateLabel=state=>({ok:'采集正常',partial:'部分可用',failed:'采集失败',stale:'历史快照回退',verified:'已核对快照'})[state]||state;
  const checkedDay=value=>value&&dayPattern.test(value)?value:value&&Number.isFinite(Date.parse(value))?C.dayAt(Date.parse(value)):'—';
  function rollingCount(){
    const {items=[],totalRollingCount=items.length,embeddedRollingCount=items.length}=newsData.snapshot;
    return `本页离线收录 ${embeddedRollingCount} / ${totalRollingCount} 条滚动资讯`;
  }
  function health(){
    show('数据源状态',`<div class="mp-health-wrap">
      <p>${esc(rollingCount())}</p>
      <table class="mp-health-table"><thead><tr><th>来源</th><th>状态</th><th>收录</th><th>扫描</th><th>最近检查</th><th>最近成功</th></tr></thead>
      <tbody>${sourceRows().map(s=>`<tr><th>${s.url?out(s.url,s.name):esc(s.name)}</th><td>${esc(stateLabel(s.state))}${s.error?' · '+esc(s.error):''}</td>
        <td>${esc(s.count??'—')}</td><td>${esc(s.examined??'—')}</td><td>${checkedDay(s.checkedAt)}</td><td>${checkedDay(s.lastSuccessAt)}</td></tr>`).join('')}</tbody></table></div>`,true);
  }
  const summary=item=>item.summary?'<p class="mp-stream-summary">'+esc(item.summary)+'</p>':'';
  function streamItem(item){
    const title=button(item.title,'detail',item.id,'mp-stream-title');
    const en=englishTitle(item);
    return `<article class="mp-stream-item"><div>${meta(item)}${title}${en?`<p class="mp-read-en">${esc(en)}</p>`:''}${summary(item)}</div>${pin(item,'mp-icon-btn',false)}</article>`;
  }
  function mount(root,state){
    state.q??='';state.category??='';state.direction??='';state.topic??='';state.source??='';state.limit??=24;
    const {items,clusters}=catalog();
    const browsable=[...items.values()].flatMap(item=>item.sourceNames?.length?
      item.sourceNames.map(name=>[name,name]):['tool','news','calendar'].includes(item.kind)?[[item.source,item.source]]:[]);
    const choices=[['category','资讯分类',categories],['direction','研究方向',directions],
      ['topic','专题归档',clusters.map(item=>[item.id,item.title])],
      ['source','来源浏览',[...new Map(browsable)].sort(([a],[b])=>a.localeCompare(b,'zh-CN'))]];
    const healthRows=sourceRows();
    const healthCounts=['ok','partial','stale','failed'].map(state=>{
      const count=healthRows.filter(source=>source.state===state).length;
      return count?stateLabel(state)+' '+count:'';
    }).filter(Boolean).join(' · ');
    root.innerHTML=`<header class="mp-masthead"><div class="mp-mast-left"><h1 class="mp-mast-title">科研资讯</h1></div>
      <button type="button" class="mp-action-outline" data-mp-health>${icon('pulse')}数据源状态</button></header>
      <div class="mp-news-layout"><aside class="mp-news-rail">
        ${choices.map(([key,label,values])=>`<section class="mp-rail-block"><h3>${label}</h3><div class="mp-rail-nav">
          ${[['','全部'],...values].map(value=>{
            const [id,title]=Array.isArray(value)?value:[value,value];
            return `<button type="button" class="mp-rail-btn" data-filter="${key}" data-value="${esc(id)}">${esc(title)}</button>`;
          }).join('')}</div></section>`).join('')}
        <section class="mp-rail-block"><h3>来源健康</h3>
          <details><summary>${esc(healthCounts||'查看来源')}</summary>
          <ul class="mp-source-status">${healthRows.map(s=>`<li title="${esc(s.error||checkedDay(s.checkedAt))}">${esc(s.name)} <small>${esc(stateLabel(s.state))}</small></li>`).join('')}</ul></details>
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
        if(item.kind==='paper'&&item.date>today)return 4;
        if(!item.event)return 1;
        if(C.expired(item.event,now))return 3;
        if(state.category==='学术机会'||item.date>=today&&item.date<=lastWeek)return 0;
        return 2;
      }
      const topic=items.get(state.topic);
      const ids=topic&&new Set([topic.id,...[...topic.papers,...topic.structures,...topic.stories].map(x=>x.id)]);
      const result=[...items.values()].filter(item=>
        (!state.q||hits(item,state.q))&&(!state.category||item.category===state.category)&&
        (!state.direction||item.directions?.includes(state.direction))&&
        (!state.source||item.source===state.source||item.sourceNames?.includes(state.source))&&(!ids||ids.has(item.id)))
        .sort((a,b)=>{
          const section=order(a);
          const aDate=a.date||a.modelDate||'', bDate=b.date||b.modelDate||'';
          return section-order(b)||(section===0||section===2?aDate.localeCompare(bDate):bDate.localeCompare(aDate))||
            a.id.localeCompare(b.id);
        });
      for(const button of $$('[data-filter]',root))button.setAttribute('aria-pressed',state[button.dataset.filter]===button.dataset.value);
      $('.mp-stream-count',root).textContent='共 '+result.length+' 条 · '+rollingCount();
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
  globalThis.PlantNews={build,loadEdition,catalog,get,savedItems,recommend,peerMatches,hits,sourceRows,sourceLabel,health,dossier,mount,search,renderSearch,renderSaved,
    button,out,route,tabs,meta,dateLabel,correctionNotice,englishTitle,pin,syncPins,plate,structureActions,guide,linked,
    toggleBookmark,bookmarked:id=>bookmarks.has(id),savedCount:()=>bookmarks.size};
})();
