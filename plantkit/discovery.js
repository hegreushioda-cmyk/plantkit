// Shared by the static site and Node. No user data or credentials enter the public collectors.
(()=>{
'use strict';
const DAY=86400000, zone=8*3600000;
const dateKey=(ms=Date.now())=>new Date(ms+zone).toISOString().slice(0,10);
const ordinal=s=>Date.parse(s+'T00:00:00+08:00');
const shift=(s,delta)=>dateKey(ordinal(s)+delta*DAY);
const iso=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}/.test(s)&&Number.isFinite(ordinal(s.slice(0,10)))&&dateKey(ordinal(s.slice(0,10)))===s.slice(0,10)?s.slice(0,10):'';
const partsDate=v=>v?.['date-parts']?.[0]?.length===3?iso(v['date-parts'][0].map(n=>String(n).padStart(2,'0')).join('-')):'';
const dayDiff=(a,b)=>Math.round((ordinal(a)-ordinal(b))/DAY);
const unique=xs=>[...new Set(xs.filter(Boolean))];
const doi=s=>String(s||'').trim().replace(/^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)/i,'').toLowerCase();
const validDoi=s=>/^10\.\d{4,9}\/[^\s<>"?#]+$/i.test(doi(s))?doi(s):'';
function plain(value){
  const ents={amp:'&',lt:'<',gt:'>',nbsp:' ',quot:'"',apos:"'"};
  return String(value||'').replace(/&(amp|lt|gt|nbsp|quot|apos);/g,(_,k)=>ents[k])
    .replace(/&#(\d{1,6});/g,(_,n)=>String.fromCodePoint(+n))
    .replace(/<\/?(?:jats:)?(?:p|title|br|sec|abstract|div)\b[^>]*>/gi,' ')
    .replace(/<\/?[a-zA-Z][^>]*>/g,'').replace(/\s+/g,' ').trim();
}
const identity=r=>doi(r.doi)||(r.pmid?'pmid:'+r.pmid:r.source+':'+r.id);
const titleKey=t=>plain(t).toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]/gu,'');
const byline=r=>r.authorString||r.authorList?.author?.map(x=>x.fullName||x.lastName).join(', ')||'';
const issue=r=>r.journalTitle||r.journalInfo?.journal?.title||'';
const areas=['生物固氮','胞外信号感知与传递','酶的结构与作用机制'];
const anchors=[
 {area:0,doi:'10.1093/plcell/koag161',pmid:'42262896',label:'NSP1–NSP2 与豆科结瘤',theme:'根瘤发育的信号与转录调控'},
 {area:1,doi:'10.1038/s41477-026-02377-7',pmid:'42754653',label:'SCREW 小肽的识别',theme:'植物小肽信号和受体识别'},
 {area:1,doi:'10.1038/s41477-024-01836-3',pmid:'39511418',label:'MIK2–BAK1 与 SCOOP 识别',theme:'受体与共受体复合物的形成'},
 {area:2,doi:'10.1038/s41467-022-35234-0',pmid:'36456586',label:'SPINDLY 的底物特异性',theme:'酶的结构与底物识别'}
];
const labExtraDois=['10.7554/elife.97196'];
const labQuery='(AUTHORID:"0000-0002-9894-1735" OR '+unique([...anchors.map(a=>a.doi),...labExtraDois]).map(d=>'DOI:"'+d+'"').join(' OR ')+') AND AFF:"Huazhong Agricultural University"';
const seedLabels=Object.fromEntries([
  ...anchors.map(a=>[a.doi,a.label]),
  ['10.1038/s41467-026-75068-8','水稻 DELLA 周转重编程 (Nat Commun 2026)'],
  ['10.7554/elife.97196','NopT 靶向结瘤因子受体 (eLife 2025)'],
  ['10.7554/elife.97196.4','NopT 靶向结瘤因子受体 (eLife 2025)']
]);
const queries=[
 '((TITLE_ABS:nodulation OR TITLE_ABS:"root nodule" OR TITLE_ABS:"symbiotic nitrogen fixation" OR TITLE_ABS:symbiosome*) AND (TITLE_ABS:legume* OR TITLE_ABS:rhizobi* OR TITLE_ABS:Medicago OR TITLE_ABS:soybean OR TITLE_ABS:Lotus))',
 '(((TITLE_ABS:receptor* OR TITLE_ABS:co-receptor* OR TITLE_ABS:BAK1 OR TITLE_ABS:SERK*) AND (TITLE_ABS:peptide* OR TITLE_ABS:ligand* OR TITLE_ABS:"receptor kinase" OR TITLE_ABS:"receptor-like kinase") AND (TITLE_ABS:Arabidopsis OR TITLE_ABS:"plant immunity" OR TITLE_ABS:"plant development" OR TITLE_ABS:"plant receptor" OR TITLE_ABS:"plant peptide" OR TITLE_ABS:"ethylene receptor" OR TITLE_ABS:phytosulfokine OR TITLE_ABS:FERONIA)) OR (TITLE_ABS:netrin AND TITLE_ABS:DCC))',
 '(((TITLE_ABS:enzyme* OR TITLE_ABS:glycosyltransferase* OR TITLE_ABS:synthase*) AND (TITLE_ABS:structur* OR TITLE_ABS:"cryo-EM") AND (TITLE_ABS:cataly* OR TITLE_ABS:"substrate recognition" OR TITLE_ABS:"active site") AND (TITLE_ABS:plant OR TITLE_ABS:plants OR TITLE_ABS:Arabidopsis OR TITLE_ABS:chloroplast)) OR (TITLE_ABS:SPINDLY AND TITLE_ABS:fucosyltransferase))'
];
const allQuery='('+queries.join(' OR ')+')';
const sourceNames={epmc:'Europe PMC',med:'PubMed',bio:'bioRxiv',cross:'Crossref',oa:'OpenAlex',pdb:'RCSB PDB',cite:'引用追踪',sem:'语义推荐',ppr_ext:'拓展预印本',cross_sec:'补充专刊',lab:'课题组署名'};
const browserSourceOrder=['epmc','bio','cross','oa','pdb','lab'];
const ciSourceOrder=['epmc','med','bio','cross','oa','pdb','cite','sem','ppr_ext','cross_sec','lab'];
const expansionLabels={citation_forward:'引用课题组论文',biblio_coupling:'与课题组共享核心参考文献',semantic_rec:'语义相近推荐'};
const expansionReasonFrom=channels=>unique(channels||[]).map(c=>expansionLabels[c]).filter(Boolean).join(' · ');
const defaultOriginFor=source=>source==='pdb'?'pdb':(source==='cite'||source==='sem')?'citation':(source==='bio'||source==='ppr_ext')?'preprint':(source==='cross'||source==='cross_sec')?'journal':'keyword';
const normPdbId=s=>{const id=String(s||'').trim().toUpperCase();return /^(?:[1-9][A-Z0-9]{3}|PDB_[A-Z0-9]{8})$/.test(id)?id:''};
const normPdbMethod=s=>{
  const m=String(s||'').toUpperCase();
  if(/ELECTRON|^EM$/.test(m))return 'EM';
  if(/X-?RAY/.test(m))return 'X-RAY';
  if(/NMR/.test(m))return 'NMR';
  return 'OTHER';
};
function normPdbEntries(list){
  if(!Array.isArray(list)||!list.length)return [];
  const byId=new Map();
  for(const e of list){
    const pdbId=normPdbId(e?.pdbId||e?.id||e);
    if(!pdbId)continue;
    const method=normPdbMethod(e?.method);
    const resolution=Number.isFinite(e?.resolution)?Number(e.resolution):undefined;
    const releaseDate=iso(e?.releaseDate)||undefined;
    const title=e?.title?plain(e.title):undefined;
    const uniprotIds=unique((e?.uniprotIds||[]).map(u=>String(u||'').trim().toUpperCase()).filter(u=>/^[A-Z0-9]{6,10}$/.test(u))).slice(0,6);
    const prev=byId.get(pdbId);
    if(!prev){
      const clean={pdbId,method};
      if(resolution!==undefined)clean.resolution=resolution;
      if(releaseDate)clean.releaseDate=releaseDate;
      if(title)clean.title=title;
      if(uniprotIds.length)clean.uniprotIds=uniprotIds;
      byId.set(pdbId,clean);
    }else{
      if(prev.method==='OTHER'&&method!=='OTHER')prev.method=method;
      if(prev.resolution===undefined&&resolution!==undefined)prev.resolution=resolution;
      if(!prev.releaseDate&&releaseDate)prev.releaseDate=releaseDate;
      if(!prev.title&&title)prev.title=title;
      const mergedUni=unique([...(prev.uniprotIds||[]),...uniprotIds]).slice(0,6);
      if(mergedUni.length)prev.uniprotIds=mergedUni;
    }
  }
  return [...byId.values()].sort((a,b)=>(b.releaseDate||'').localeCompare(a.releaseDate||'')||((a.resolution??99)-(b.resolution??99))||a.pdbId.localeCompare(b.pdbId));
}
function typesOf(r){
  const t=Array.isArray(r.types)?r.types:[r.pubTypeList?.pubType||[]].flat();
  const desc=t.join(' '),title=plain(r.title),flags=[];
  const corrections=r.commentCorrectionList?.commentCorrection||[];
  if(r.is_retracted||/retracted publication|retraction|withdrawn|preprint-withdrawal|preprint-removal/i.test(desc)||/^(?:retraction|retracted|withdrawn)\b/i.test(title)||corrections.some(c=>/retraction in/i.test(c.type)))flags.push('撤稿');
  if(/erratum|correction|corrigendum/i.test(desc)||/^(?:(?:author|publisher)[’'s ]*)?(correction|erratum|corrigendum)(?:\b|:)/i.test(title))flags.push('更正');
  if(corrections.some(c=>/erratum in|correction in/i.test(c.type)))flags.push('原文有更正');
  if(/expression of concern/i.test(desc+' '+title)||corrections.some(c=>/expression of concern/i.test(c.type)))flags.push('关注声明');
  if(r.source==='PPR'||/preprint|posted-content/i.test(desc))flags.push('预印本');
  else if(!flags.includes('更正')&&!flags.includes('撤稿')&&(/article|review|editorial|research|letter|commentary/i.test(desc)||issue(r)&&r.source==='MED'))flags.push('正式发表');
  if(/\breview\b|meta-analysis/i.test(desc)||/\b(?:systematic review|a review|meta-analysis|a mini-review)\b/i.test(title))flags.push('综述');
  if(/\b(?:editorial|news|commentary|letter to the editor)\b/i.test(desc))flags.push('评论');
  return unique([...flags,...(r.flags||[])]);
}
function norm(r,source){
  const id=validDoi(r.doi),pmid=String(r.pmid||'').match(/^\d{4,10}$/)?.[0];
  const pdbEntries=normPdbEntries(r.pdbEntries);
  const expansionChannels=unique(r.expansionChannels||[]).filter(c=>Object.hasOwn(expansionLabels,c));
  const seedMatches=unique((r.seedMatches||[]).map(s=>typeof s==='string'?validDoi(s)||String(s).trim():validDoi(s?.seedDoi)||String(s?.seedId||'').trim()));
  const rawOrigins=Array.isArray(r.discoveryOrigins)?r.discoveryOrigins:(r.discoveryOrigin?[r.discoveryOrigin]:[]);
  const discoveryOrigins=unique(rawOrigins.filter(o=>['keyword','journal','preprint','citation','pdb'].includes(o)));
  const discoveryOrigin=r.discoveryOrigin&&['keyword','journal','preprint','citation','pdb'].includes(r.discoveryOrigin)?r.discoveryOrigin:(discoveryOrigins[0]||undefined);
  const clean={source:r.source,id:String(r.id||pmid||id||pdbEntries[0]?.pdbId||''),doi:id,pmid,pmcid:r.pmcid,
    title:plain(r.title),abstractText:plain(r.abstractText),authorString:plain(byline(r)),journalTitle:plain(issue(r)),
    pubYear:String(r.pubYear||r.firstPublicationDate?.slice(0,4)||''),firstPublicationDate:iso(r.firstPublicationDate),
    electronicPublicationDate:iso(r.electronicPublicationDate),firstIndexDate:iso(r.firstIndexDate),
    oaUrl:r.oaUrl,isOpenAccess:r.isOpenAccess,citedByCount:r.citedByCount,flags:typesOf(r),sources:r.lab?[source,'lab']:[source],pubmedEntryDate:iso(r.pubmedEntryDate),
    related:unique((r.related||[]).map(validDoi)).filter(d=>d!==id),version:r.version,lab:!!r.lab,
    publishedDate:iso(r.publishedDate),revisionDate:iso(r.revisionDate),dateSource:r.dateSource||source,
    notice:r.notice,matched:r.matched,preprintServer:r.preprintServer,
    discoveryOrigin,discoveryOrigins,expansionChannels,
    expansionReason:r.expansionReason||expansionReasonFrom(expansionChannels)||undefined,
    seedMatches,pdbEntries,tbp:!!r.tbp,
    fulltextAvailable:!!r.fulltextAvailable,
    figureCount:Number.isInteger(r.figureCount)&&r.figureCount>0?r.figureCount:undefined,
    tableCount:Number.isInteger(r.tableCount)&&r.tableCount>0?r.tableCount:undefined,
    pdbCategory:r.pdbCategory?plain(r.pdbCategory):undefined,
    organisms:unique((r.organisms||[]).map(o=>plain(o))).slice(0,4)};
  if(!clean.title||!(clean.id||clean.pmid||clean.doi))return null;
  for(const k of Object.keys(clean))if(clean[k]==null||clean[k]===''||clean[k]===false||k!=='flags'&&Array.isArray(clean[k])&&!clean[k].length)delete clean[k];
  return clean;
}
function epmcRow(r,lab=false){
  const rel=r.commentCorrectionList?.commentCorrection||[];
  return norm({...r,lab,notice:rel.find(c=>/erratum in|retraction in|correction in/i.test(c.type))?.id,
    related:rel.filter(c=>/preprint of|has preprint|published version/i.test(c.type)).map(c=>c.doi)},'epmc');
}
function bioRow(r){
  // Later bioRxiv versions have a posting date, not necessarily a known first posting.
  const v=Number(r.version)||1;
  return norm({source:'PPR',id:r.doi,doi:r.doi,version:v,title:r.title,abstractText:r.abstract,authorString:r.authors,
    journalTitle:'bioRxiv',types:['preprint'],preprintServer:'bioRxiv',isOpenAccess:'Y',pubYear:r.date?.slice(0,4),
    firstPublicationDate:v===1?r.date:'',revisionDate:v>1?r.date:'',related:[r.published]},'bio');
}
function crossRow(r){
  const online=partsDate(r['published-online']),print=partsDate(r['published-print']);
  const related=['has-preprint','is-preprint-of'].flatMap(k=>(r.relation?.[k]||[]).map(v=>v.id));
  const types=[r.type,...(r['update-to']||[]).map(v=>v.type)];
  return norm({source:'CROSSREF',id:r.DOI,doi:r.DOI,title:r.title?.[0],abstractText:r.abstract,types,related,
    authorString:r.author?.map(a=>[a.family,a.given].filter(Boolean).join(' ')||a.name).join(', '),
    journalTitle:r['container-title']?.[0],electronicPublicationDate:online,
    firstPublicationDate:[online,print].filter(Boolean).sort()[0],publishedDate:partsDate(r.published)},'cross');
}
function oaRow(r){
  if(!['article','review','preprint'].includes(r.type)||/^10\.5281\/zenodo\./i.test(doi(r.doi)))return null;
  const words=[];
  for(const [word,positions] of Object.entries(r.abstract_inverted_index||{})){
    for(const n of positions)if(Number.isInteger(n)&&n>=0&&n<15000)words[n]=word;
  }
  const src=r.primary_location?.source,pre=r.type==='preprint'||src?.display_name?.toLowerCase()==='biorxiv';
  return norm({source:pre?'PPR':'OA',id:r.id?.split('/').pop(),doi:r.doi,pmcid:r.ids?.pmcid?.match(/PMC[0-9]+/i)?.[0],pmid:r.ids?.pmid?.match(/(\d+)\/?$/)?.[1],
    title:r.title,types:[pre?'preprint':r.type],abstractText:words.join(' '),is_retracted:r.is_retracted,
    authorString:r.authorships?.map(a=>a.author?.display_name).filter(Boolean).join(', '),journalTitle:src?.display_name,
    oaUrl:/^https:\/\/[^?#@\s]+$/i.test(r.open_access?.oa_url)?r.open_access.oa_url:undefined,
    publishedDate:r.publication_date,pubYear:r.publication_date?.slice(0,4),isOpenAccess:r.open_access?.is_oa?'Y':r.open_access?.is_oa===false?'N':undefined},'oa');
}
function dateOf(r,field='published'){
  if(field==='online')return r.electronicPublicationDate||'';
  if(field==='entered')return r.pubmedEntryDate||'';
  if(field==='indexed')return r.firstIndexDate||'';
  if(field==='updated')return r.revisionDate||r.firstPublicationDate||r.publishedDate||r.electronicPublicationDate||'';
  return r.firstPublicationDate||r.publishedDate||r.electronicPublicationDate||'';
}
const entryUnavailable=(field,med,rows)=>field==='entered'&&med?.state==='failed'&&!rows.some(r=>dateOf(r,'entered'));
function ageMatch(r,field,range,now=Date.now()){
  const date=dateOf(r,field);
  if(!date||date>dateKey(now))return false;
  if(range.hours===24){
    // Day precision cannot establish exact hours. Keep both overlapping calendar days.
    return ordinal(date)+DAY>now-DAY&&ordinal(date)<=now;
  }
  return date>=range.from&&date<=range.to;
}
function dateLabel(r){
  return r.firstPublicationDate?'首发':r.publishedDate?'发表':r.electronicPublicationDate?'在线':r.revisionDate?'版本更新':'日期待核';
}
function combine(a,b){
  const aLit=a.source!=='PDB',bLit=b.source!=='PDB';
  const isEnrich=x=>x.sources.length>0&&x.sources.every(s=>s==='pdb'||s==='cite'||s==='sem');
  const aEn=isEnrich(a),bEn=isEnrich(b);
  const newer=aLit!==bLit?aLit:aEn!==bEn?!aEn:a.version&&b.version&&a.version!==b.version?a.version>b.version:a.sources.includes('epmc')&&!b.sources.includes('epmc');
  const primary=newer?a:b,other=newer?b:a;
  const keepPrimaryDate=aEn!==bEn;
  const origins=unique([...(a.discoveryOrigins||(a.discoveryOrigin?[a.discoveryOrigin]:[])),...(b.discoveryOrigins||(b.discoveryOrigin?[b.discoveryOrigin]:[]))]);
  const channels=unique([...(a.expansionChannels||[]),...(b.expansionChannels||[])]);
  const seeds=unique([...(a.seedMatches||[]),...(b.seedMatches||[])]);
  const pdbs=normPdbEntries([...(a.pdbEntries||[]),...(b.pdbEntries||[])]);
  const orgs=unique([...(a.organisms||[]),...(b.organisms||[])]).slice(0,4);
  const result={...other,...primary,sources:unique([...a.sources,...b.sources]),flags:unique([...a.flags,...b.flags]),
    related:unique([...(a.related||[]),...(b.related||[])]),lab:a.lab||b.lab};
  if(!primary.abstractText&&other.abstractText)result.abstractText=other.abstractText;
  if(!primary.authorString&&other.authorString)result.authorString=other.authorString;
  if(!primary.journalTitle&&other.journalTitle)result.journalTitle=other.journalTitle;
  if(!primary.oaUrl&&other.oaUrl)result.oaUrl=other.oaUrl;
  if(!primary.pmid&&other.pmid&&!keepPrimaryDate)result.pmid=other.pmid;
  if(!primary.pmcid&&other.pmcid)result.pmcid=other.pmcid;
  if(a.isOpenAccess==='Y'||b.isOpenAccess==='Y')result.isOpenAccess='Y';
  for(const k of ['firstPublicationDate','firstIndexDate','electronicPublicationDate']){
    result[k]=keepPrimaryDate?(primary[k]||other[k]||''):([a[k],b[k]].filter(Boolean).sort()[0]||'');
  }
  if(a.version||b.version)result.version=Math.max(a.version||0,b.version||0);
  if(a.revisionDate||b.revisionDate)result.revisionDate=[a.revisionDate,b.revisionDate].filter(Boolean).sort().pop();
  if(origins.length){result.discoveryOrigins=origins;result.discoveryOrigin=primary.discoveryOrigin||origins[0];}
  if(channels.length){result.expansionChannels=channels;result.expansionReason=expansionReasonFrom(channels)||primary.expansionReason||other.expansionReason;}
  if(seeds.length)result.seedMatches=seeds;
  if(pdbs.length)result.pdbEntries=pdbs;
  if(orgs.length)result.organisms=orgs;
  if(primary.pdbCategory||other.pdbCategory)result.pdbCategory=primary.pdbCategory||other.pdbCategory;
  if(a.tbp||b.tbp){
    if(validDoi(result.doi)||result.flags.includes('正式发表')){delete result.tbp;result.flags=result.flags.filter(f=>f!=='待发表');}
    else result.tbp=true;
  }
  if(a.fulltextAvailable||b.fulltextAvailable)result.fulltextAvailable=true;
  const figMax=Math.max(a.figureCount||0,b.figureCount||0);
  if(figMax>0)result.figureCount=figMax;
  const tabMax=Math.max(a.tableCount||0,b.tableCount||0);
  if(tabMax>0)result.tableCount=tabMax;
  if(result.abstractText)delete result.matched;
  if(result.flags.includes('预印本'))result.flags=result.flags.filter(f=>f!=='正式发表');
  if(aLit||bLit)result.flags=result.flags.filter(f=>f!=='待发表');
  return result;
}
function merge(rows){
  const keys=new Map(),titles=new Map(),out=new Set();
  for(const row of rows.filter(Boolean)){
    const r={flags:[],sources:[],...row};
    const ids=[r.doi&&'doi:'+doi(r.doi),r.pmid&&'pmid:'+r.pmid,r.pmcid&&'pmc:'+r.pmcid,r.source&&r.id&&r.source+':'+r.id].filter(Boolean);
    const tk=titleKey(r.title);
    delete r.inferredRelated;
    const matches=unique(ids.map(k=>keys.get(k))).filter(t=>
      !(validDoi(t.doi)&&validDoi(r.doi)&&doi(t.doi)!==doi(r.doi))&&
      !(t.flags.includes('预印本')&&r.flags.includes('正式发表')||r.flags.includes('预印本')&&t.flags.includes('正式发表')));
    // An identifier-only bridge cannot collapse two separately identified versions.
    if(unique(matches.map(t=>validDoi(t.doi))).length>1||
      matches.some(t=>t.flags.includes('预印本'))&&matches.some(t=>t.flags.includes('正式发表')))matches.splice(1);
    let same=matches[0];
    if(!same&&tk.length>=30){
      const t=titles.get(tk);
      const tbpPair=t&&(!t.doi||!r.doi)&&((t.source==='PDB'&&t.tbp)||(r.source==='PDB'&&r.tbp));
      if(tbpPair&&!t.flags.includes('预印本')&&!r.flags.includes('预印本'))same=t;
      else if(t&&tk.length>=40&&(!t.doi||!r.doi)&&(!t.pmid||!r.pmid)&&t.flags.includes('预印本')===r.flags.includes('预印本')&&t.pubYear===r.pubYear&&
        t.authorString&&r.authorString&&t.authorString.split(/[\s,;]/)[0].toLowerCase()===r.authorString.split(/[\s,;]/)[0].toLowerCase())same=t;
    }
    if(same&&!matches.length)matches.push(same);
    const item=matches.reduce((item,prev)=>combine(prev,item),r);
    if(same){
      matches.forEach(prev=>out.delete(prev));
      for(const map of [keys,titles])for(const [k,v] of map)if(matches.includes(v))map.set(k,item);
    }
    ids.forEach(k=>keys.set(k,item));titles.set(tk,item);out.add(item);
  }
  for(const item of out)for(const rel of item.related||[]){
    const target=keys.get('doi:'+rel);
    if(target&&target!==item&&item.doi)target.related=unique([...(target.related||[]),item.doi]);
  }
  return inferVersions([...out]);
}

function inferVersions(rows){
  const candidates=rows.filter(r=>validDoi(r.doi)&&!r.related?.length&&
    !r.flags.some(f=>['更正','撤稿','关注声明'].includes(f))).map(r=>{
    const author=(r.authorString||'').split(/[,;]/)[0].trim().toLowerCase().split(/\s+/);
    return {r,title:titleKey(r.title),words:new Set(plain(r.title).normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)),
      surname:r.source==='OA'||r.sources[0]==='oa'&&r.source==='PPR'?author.at(-1):author[0]};
  });
  const published=candidates.filter(v=>v.r.flags.includes('正式发表'));
  for(const a of candidates.filter(v=>v.r.flags.includes('预印本')))for(const b of published){
    if(doi(a.r.doi)===doi(b.r.doi))continue;
    if(a.title!==b.title||a.title.length<35){
      if(a.title===b.title||!a.surname||a.surname!==b.surname||Math.min(a.words.size,b.words.size)<8)continue;
      const common=[...a.words].filter(w=>b.words.has(w)).length;
      if(common/(a.words.size+b.words.size-common)<0.88)continue;
    }
    for(const [x,y] of [[a,b],[b,a]])(x.r.inferredRelated??=[]).push(doi(y.r.doi));
  }
  return rows;
}

// Independent evidence groups, not a probability of scientific importance.
const facets=[
 [
   ['根瘤共生',/\b(?:root[- ]nodul\w*|nodulation|nodules?|symbiosomes?|infection threads?|rhizobi(?:a|um|al)|nod factors?)\b/i],
   ['固氮过程',/\b(?:(?:symbiotic|biological|symbiosis of) nitrogen fixation|nitrogen[- ]fixing|nitrogenase|nitrogen fixation|N2 fixation|SNF)\b/i],
   ['豆科植物',/\b(?:legumes?|leguminous|medicago|lotus japonicus|soybean|glycine max|chickpea|cicer|pea|alfalfa|phaseolus)\b/i],
   ['结瘤与调控',/\b(?:NSP[12]|nodulin\w*|NIN|Nod factor\w*|NFR[15]|SYMRK|symbiotic signal\w*|nodule development|autoregulation of nodulation|transcription(?:al)?(?: factor)?\w*|signall?ing|nod gene\w*|bacteroid\w*|symbiosome\w*)\b/i]
 ],
 [
   ['受体与共受体',/\b(?:receptors?|co-?receptor\w*|receptor-like kinase\w*|LRR-RLK\w*|RLKs?|PRRs?|BAK1|SERK\d*|FERONIA|MIK2|FLS2|PXY|PSKR1?|EFR|DCC)\b/i],
   ['配体与小肽',/\b(?:ligand\w*|peptides?|CLE\d+|SCOOP\w*|SCREW\w*|flg22|phytosulfokine\w*|RALF\w*|netrin\w*|elicitor\w*)\b/i],
   ['植物信号',/\b(?:Arabidopsis|plant (?:immunity|immune|development|growth|peptide|receptor|cell|signall?ing|hormone\w*)|ethylene receptor|stomata\w*|Nicotiana|rice|wheat|Triticum|root growth|leucine-rich repeat|vascular cambium|phytosulfokine\w*|FERONIA)\b/i],
   ['识别与复合物',/\b(?:binding|recogni[sz]\w*|perception|complex (?:assembly|formation)|co-?receptor\w*|ectodomain\w*|phosphorylat\w*|interacts? with|conformational)\b/i]
 ],
 [
   ['酶与修饰',/\b(?:enzymes?|glycosyltransferase\w*|transferase\w*|fucosyltransferase\w*|synthases?|glycosylation|glycosylates?|hydrolases?|cyclases?|dehydrogenase\w*|kinases?|SPINDLY|fucosylation|UGT\w+)\b/i],
   ['结构证据',/\b(?:cryo[- ]?EM|cryo[- ]electron|crystal structure\w*|structural basis|structural insights?|three-dimensional structure|active[- ]site\w*|substrate[- ]binding|binding pocket\w*|structure[- ]function|protein structure|conformational|structural mechanism|catalytic site|structure-guided|crystallograph\w*|structures? of)\b/i],
   ['催化与特异性',/\b(?:cataly\w+|substrate\w*|specificity|selectivity|enzyme kinetics|enzymatic activity|fucosylation|glycosylation|biochemical characterization)\b/i],
   ['植物体系',/\b(?:plants?|Arabidopsis|rice|crop\w*|soybean|legume\w*|chloroplast\w*|Nicotiana|photosynthe\w*|maize|SPINDLY|Oryza|plastid\w*|tomato|Atractylodes|terpene\w*)\b/i]
 ]
];
const profileTerms=[/\b(?:NSP[12]|Nod factor\w*|root nodul\w*|nodulation|nodule development|symbiosome\w*|symbiotic nitrogen fixation)\b/i,
  /\b(?:SCREW\w*|SCOOP\w*|MIK2|BAK1|SERK\d*|FLS2|RALF\w*|phytosulfokine\w*|receptor[- ]like kinase\w*|plant peptide\w*)\b/i,
  /\b(?:SPINDLY|fucosyltransferase\w*|O-fucosylation|glycosyltransferase\w*|substrate (?:specificity|recognition)|active site\w*)\b/i];
const nonBotanicalPlantRe=/\b(?:wastewater|water|sewage|treatment|power|manufacturing|industrial|pilot|processing|chemical|nuclear|coal|gas|assembly|production|thermal|biogas|composting|desalination)\s+(?:treatment\s+)?plants?\b|\b(?:unrelated to|independent of|distinct from|absent in|not (?:related to|involved in|from)|non-)\s*plants?\b/gi;
const negatedClauseRe=/\bwithout\s+(?:discussing|examining|addressing|evaluating|studying|covering)\s+[^.;,]{1,60}/gi;
const nonPlantCollocationRe=/\b(?:white|brown|cooked|steamed)?\s*rice\s+(?:consumption|intake|diet|diets|meal|meals)\b|\bdietary\s+rice\b|\bpea[- ]sized\b|\bnon-legumes?\b|\b(?:bone|titanium|orthopae?dic|dental|implant|pedicle|surgical|spinal|fracture|femur)\s+(?:\w+\s+){0,2}screws?\b|\bscrew\s+(?:fixation|constructs?|implants?)\b/gi;
const strongSymbiosisRe=/\b(?:root[- ]nodul\w*|nodulation|symbiosom\w*|rhizobi\w*|sinorhizobi\w*|bradyrhizobi\w*|mesorhizobi\w*|nod factors?|legumes?|leguminous|medicago|lotus japonicus|soybean|glycine max|chickpea|cicer|alfalfa|phaseolus|pisum|nsp[12]|nfr[15]|symrk|nitrogenase|nitrogen[- ]fixing|(?:symbiotic|biological) nitrogen fixation|bacteroid\b|infection threads?)\b/i;
const strongBotanicalRe=/\b(?:Arabidopsis|Oryza|rice|wheat|Triticum|maize|Zea mays|soybean|Glycine max|Medicago|Lotus japonicus|legumes?|leguminous|chickpea|Cicer|alfalfa|Phaseolus|Nicotiana|tomato|Solanum|barley|Hordeum|sorghum|cotton|Gossypium|Brassica|chloroplast\w*|plastid\w*|photosynthe\w*|stomata\w*|rhizobi\w*|sinorhizobi\w*|bradyrhizobi\w*|symbiosome\w*|nodulation|root[- ]nodul\w*|in planta|host plant|plant (?:immunity|immune|development|growth|peptide|receptor|cell|signall?ing|hormone\w*|enzyme\w*|proteome|cell wall)|phytocytokine\w*|phytosulfokine\w*|RALF\w*|SCOOP\w*|MIK2|FERONIA|FLS2|PXY|PSKR1?|SERK\d*|receptor[- ]like kinase\w*|LRR-RLK\w*|SPINDLY|O-fucosylation)\b/i;
const medicalNoduleRe=/\b(?:pulmonary|lung|thyroid|hepatic|liver|lymph|renal|breast|prostate|rheumatoid|cutaneous|subcutaneous)\s+nodules?(?:\s+development)?\b|\bnodule\s+in\s+the\s+(?:left|right)?\s*(?:thyroid|lung|liver)\b|\b(?:skilled nursing facility|papillary carcinoma|cirrhosis|liver nodules?)\b/i;
const nonTargetOrgTitleRe=/\b(?:human|patients?|clinical|mammalian|mouse|mice|murine|rats?|cancer|carcinoma|tumor|tumour|diabetes|cirrhosis|bacterial|Streptomyces|porcine|orthopae?dic)\b/i;
const hardwareCtxRe=/\b(?:orthopae?dic|bone\s+screw|pedicle\s+screw|dental\s+implant|spinal\s+fixation|femur)\b/i;
const industrialPlantCtxRe=/\b(?:wastewater|sewage|treatment\s+plant|power\s+plant|manufacturing\s+plant|chemical\s+plant)\b/i;
const dietaryMedicalCtxRe=/\b(?:type 2 diabetes|insulin|glucagon|human cohort|prospective human|clinical records|skilled nursing facility)\b/i;
const softwareResourceTitleRe=/\b(?:web[- ]?(?:server|database|portal)|(?:python|r)\s+package|command[- ]?line\s+(?:tool|toolkit|package)|benchmark(?:ing)?\s+(?:dataset|suite)|docking\s+workflow|database\s+and\s+(?:python|r)\s+package)\b|:\s*(?:a|an)\s+(?:\w+\s+){0,2}(?:software|database|package|toolkit|workflow|web[- ]?server)\b/i;
const softwareResourceNoiseRe=/\b(?:(?:python|r)\s+package|command[- ]?line\s+(?:tool|toolkit|package)|benchmark(?:ing)?\s+(?:dataset|suite)|docking\s+workflow|drug\s+docking|screening\s+benchmarks?)\b/i;
const maskNoise=s=>s.replace(nonBotanicalPlantRe,' ').replace(negatedClauseRe,' ').replace(nonPlantCollocationRe,' ');
function signals(row){
  if(!row.abstractText&&row.matched?.length)return row.matched;
  const rawTitle=plain(row.title),rawAbstract=plain(row.abstractText),rawText=rawTitle+' '+rawAbstract;
  const title=maskNoise(rawTitle),abstract=maskNoise(rawAbstract),text=title+' '+abstract;
  const hasSymbiosis=strongSymbiosisRe.test(text);
  const hasBotanical=strongBotanicalRe.test(text);
  const isSoftwareTitle=softwareResourceTitleRe.test(rawTitle);
  const isToolNoise=isSoftwareTitle&&softwareResourceNoiseRe.test(rawTitle);
  const isMedicalNodule=!hasSymbiosis&&medicalNoduleRe.test(rawText);
  const isNonPlantTitle=nonTargetOrgTitleRe.test(rawTitle)&&!hasBotanical;
  const isHardware=!hasBotanical&&hardwareCtxRe.test(rawText);
  const isIndustrialPlant=!hasBotanical&&industrialPlantCtxRe.test(rawText);
  const isDietaryMedical=!hasBotanical&&dietaryMedicalCtxRe.test(rawText);
  return facets.map((list,i)=>{
    const netrin=i===1&&/\bnetrin\w*\b/i.test(text)&&/\bDCC\b/i.test(text);
    const hasTopicCtx=i===0?hasSymbiosis:hasBotanical;
    if((i===0&&isMedicalNodule)||(i===1&&!netrin&&(isNonPlantTitle||isDietaryMedical||isHardware))||(i===2&&(isNonPlantTitle||isIndustrialPlant))){
      return {area:i,matches:[],direct:'',level:0,coreTitle:false};
    }
    const matches=list.map(([label,re],n)=>{
      const headline=title.match(re),m=headline||abstract.match(re);
      return m?{n,label,term:m[0],where:headline?'题名':'摘要'}:null;
    }).filter(Boolean);
    const hit=n=>matches.some(m=>m.n===n);
    const direct=text.match(profileTerms[i])?.[0]||'';
    const main=[hit(0)&&(hit(1)||hit(2)||hit(3))||(hit(1)&&hit(2)&&hit(3)),hit(0)&&(hit(2)||netrin)&&(hit(1)||hit(3)||direct),hit(0)&&hit(3)&&(hit(1)||hit(2))][i];
    const coreTitle=matches.some(m=>m.where==='题名'&&m.n!==[2,2,3][i]);
    const focused=[hit(0)&&hit(3)&&!!direct,hit(0)&&hit(1)&&hit(3),hit(0)&&hit(1)&&hit(2)][i];
    // Plant-derived substrates alone do not establish a plant enzyme study.
    const otherOrganism=i===2&&/\b(?:fungal|insects?|Spodoptera)\b/i.test(rawTitle)&&
      !/\b(?:Arabidopsis|chloroplast|plant enzyme|plant-derived enzyme|plant immunity|plant receptor)\b/i.test(text);
    if(isSoftwareTitle&&(isToolNoise||!hasTopicCtx||!main||!focused||!coreTitle||otherOrganism)){
      return {area:i,matches:[],direct:'',level:0,coreTitle:false};
    }
    const strong=!otherOrganism&&main&&focused&&(coreTitle||profileTerms[i].test(title));
    const level=strong?3:main?(otherOrganism?1:2):(direct&&coreTitle||matches.length>=2&&coreTitle?1:0);
    return {area:i,matches,direct,level,coreTitle};
  }).sort((a,b)=>b.level-a.level||Number(b.coreTitle)-Number(a.coreTitle)||b.matches.length-a.matches.length);
}
function assess(row){
  const flags=typesOf(row),groups=signals(row),g=groups[0];
  const caution=flags.find(f=>['更正','撤稿','关注声明','原文有更正'].includes(f));
  let level=g.level;
  const known=anchors.find(a=>a.doi===doi(row.doi)||a.pmid===row.pmid);
  if(known)level=3;
  const area=known?.area??g.area;
  const anchor=known||anchors[area===0?0:area===2?3:/BAK1|SERK|SCOOP|MIK2|co-?receptor/i.test([row.title,g.direct,...g.matches.map(m=>m.term)].join(' '))?2:1];
  const priority=caution?'先核对记录':level===3&&!flags.includes('评论')?'值得精读':level>=2?'优先速览':level===1?'拓展阅读':'待判断';
  const relevant=level>0?area:-1;
  const examples=g.matches.slice().sort((a,b)=>Number(b.where==='题名')-Number(a.where==='题名'));
  const reason=caution?'记录标为'+caution+'，请先核对出版方说明。':known?'徐曙彤课题组代表论文，可用作同方向的比较基准。':
    level>=2?'涉及'+examples.slice(0,3).map(m=>m.label).join('、')+'，可对照'+anchor.label+'。':
    level===1?'出现相邻主题线索，需核对具体研究对象。':'现有题录不足以判断与三个方向的关联。';
  return {level,area:relevant,groups,flags,anchor:level>=2?anchor:null,priority,reason,caution,
    grade:['线索不足','相邻','相关','高相关'][level],evidence:examples,known:!!known};
}
function tokens(row){
  return unique((String(row.title||'')+' '+String(row.abstractText||'').slice(0,3000)).toLowerCase().match(/[a-z][a-z0-9-]{2,}/g)||[])
    .filter(w=>!/^(?:the|and|for|are|from|this|that|which|with|our|using|study|between|these|that|was|its|were|has|have|through|show|found|not|can|results|new|their|role|molecular|plants?|protein|development|regulation|activity|analysis|response|involved|into|but|may|under|more|also|provide|research|important|based|here|different|how|mechanism|been|used|could|two|such|understanding|than|both|identified)$/i.test(w));
}
const isLab=r=>!!r.lab||anchors.some(a=>a.doi===doi(r.doi)||a.pmid===r.pmid)||labExtraDois.includes(doi(r.doi));
const sourceOrder=ciSourceOrder;
const parameters=obj=>new URLSearchParams(Object.entries(obj).filter(([,v])=>v!=null)).toString();
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function request(url,signal,raw=false,opts={}){
  const ncbi=url.startsWith('https://eutils.ncbi.nlm.nih.gov/');
  const fast=!!opts.fast;
  const attempts=opts.attempts||(ncbi?(fast?1:3):2);
  const timeout=opts.timeout||(ncbi?(fast?8000:15000):fast?12000:24000);
  let failure;
  for(let n=0;n<attempts;n++){
    signal?.throwIfAborted();
    const abort=new AbortController(),end=()=>abort.abort();
    signal?.addEventListener('abort',end,{once:true});
    const timer=setTimeout(end,ncbi&&!fast?timeout+n*5000:timeout);
    try{
      const init={signal:abort.signal,referrerPolicy:'no-referrer'};
      if(opts.method)init.method=opts.method;
      if(opts.headers)init.headers=opts.headers;
      if(opts.body)init.body=opts.body;
      const res=await fetch(url,init);
      if(res.status===204&&opts.allow204)return null;
      if(res.ok)return raw?await res.text():await res.json();
      failure=new Error('HTTP '+res.status);
      if(res.status<500&&res.status!==429&&res.status!==408)break;
    }catch(e){failure=Error(abort.signal.aborted?'请求超时':e.cause?.code==='ECONNRESET'?'连接被重置':'连接失败或响应异常')}
    finally{clearTimeout(timer);signal?.removeEventListener('abort',end)}
    if(n+1<attempts)await wait((fast?700:1200)*2**n);
  }
  throw failure||new Error('未返回数据');
}
const crossTiers={
  A:'2055-0278 1040-4651 1674-2052 2590-3462 0032-0889 0028-646X 0960-7412 1467-7644 0022-0957 0032-0781'.split(' '),
  B:'0028-0836 0036-8075 0092-8674 2041-1723 1545-9993 2375-2548 0027-8424 0960-9822 2050-084X 2399-3642'.split(' ')
};
function crossParams(tier,{start,end},page){
  const filter=['from-online-pub-date:'+start,'until-online-pub-date:'+end,'type:journal-article',...crossTiers[tier].map(s=>'issn:'+s)].join(',');
  const select='DOI,title,container-title,published-online,published-print,published,abstract,author,relation,type,update-to';
  return {filter,select,rows:100,offset:page*100,order:'desc',...(tier==='A'?{sort:'published-online'}:
    {sort:'relevance','query.bibliographic':'plant Arabidopsis legume nodulation rhizobium receptor peptide enzyme structure'})};
}
async function epmc(get,push,dates,limit,lab){
  const period=`[${dates.start} TO ${dates.end}]`;
  const query=lab?labQuery:allQuery+' AND (FIRST_PDATE:'+period+' OR FIRST_IDATE:'+period+' OR E_PDATE:'+period+')';
  let cursor='*',seen=0;
  for(let p=0;p<(lab?1:limit);p++){
    const data=await get('https://www.ebi.ac.uk/europepmc/webservices/rest/search?'+parameters({query,format:'json',resultType:'core',pageSize:lab?40:80,sort:'FIRST_PDATE_D desc',cursorMark:cursor}));
    const rows=data.resultList?.result;
    if(!Array.isArray(rows))throw Error('文献接口响应格式异常');
    push(rows.map(r=>epmcRow(r,lab)));seen+=rows.length;
    if(!rows.length||seen>=data.hitCount||!data.nextCursorMark||data.nextCursorMark===cursor)return true;
    cursor=data.nextCursorMark;
  }
  return false;
}
async function bio(get,push,{start,end},limit){
  let cursor=0;
  for(let i=0;i<limit;i++){
    if(i)await wait(420);
    const data=await get(`https://api.biorxiv.org/details/biorxiv/${start}/${end}/${cursor}/json?category=plant_biology`);
    const info=data.messages?.[0]||{};
    if(!Array.isArray(data.collection)||info.status!=='ok')throw Error('bioRxiv 返回异常');
    push(data.collection.map(bioRow));cursor+=data.collection.length;
    if(!data.collection.length||cursor>=Number(info.total))return true;
  }
  return false;
}
async function cross(get,push,dates,limit,full=true){
  // Independent offsets and budgets. Browser refresh keeps Tier A single-page for <20s latency.
  const pending=new Set(full?['A','B']:['A']);
  const maxPages=full?limit:1;
  let failure,requests=0;
  for(let p=0;p<maxPages&&pending.size;p++){
    for(const tier of pending){
      if(tier==='B'&&p>=2)continue;
      if(requests++)await wait(1250);
      try{
        const data=await get('https://api.crossref.org/works?'+parameters(crossParams(tier,dates,p)));
        const rows=data.message?.items;
        if(!Array.isArray(rows))throw Error('Crossref 返回异常');
        push(rows.map(crossRow),tier);
        if(rows.length<100||(p+1)*100>=data.message['total-results'])pending.delete(tier);
      }catch(e){
        if(e.name==='AbortError'||e.message==='HTTP 429')throw e;
        pending.delete(tier);failure=e;
      }
    }
  }
  if(failure)throw failure;
  return !pending.size;
}
async function openalex(get,push,{start,end},limit){
  const terms='"symbiotic nitrogen fixation" OR "root nodulation" OR "plant peptide" OR "receptor-like kinase" OR "O-fucosyltransferase" OR "plant enzyme" OR "plant glycosyltransferase"';
  const filter=`from_publication_date:${start},to_publication_date:${end},title_and_abstract.search:${terms}`;
  const select='id,doi,title,publication_date,primary_location,authorships,abstract_inverted_index,type,is_retracted,ids,open_access';
  for(let page=1;page<=limit;page++){
    if(page>1)await wait(1050);
    const data=await get('https://api.openalex.org/works?'+parameters({filter,per_page:80,page,sort:'publication_date:desc',select}));
    if(!Array.isArray(data.results))throw Error('OpenAlex 返回异常');
    push(data.results.map(oaRow));
    if(data.results.length<80||page*80>=data.meta.count)return true;
  }
  return false;
}

function parseMedline(t){
  return t.trim().split(/\r?\n\s*\r?\n(?=PMID-)/).map(raw=>{
    const t=raw.replace(/\r?\n {6}/g,' ');
    const get=k=>[...t.matchAll(new RegExp('^'+k+'\\s*-\\s*(.+)$','gm'))].map(m=>m[1].trim());
    const pmid=get('PMID')[0];
    if(!pmid)return null;
    const date=get('DEP')[0]?.replace(/^(\d{4})(\d{2})(\d{2})$/,'$1-$2-$3');
    const entered=get('EDAT')[0]?.slice(0,10).replaceAll('/','-');
    const doiValue=[...get('LID'),...get('AID')].find(x=>x.endsWith('[doi]'))?.split(' ')[0];
    const dp=get('DP')[0]||'';
    const printed=/^\d{4} [A-Za-z]{3} \d{1,2}$/.test(dp)&&Number.isFinite(Date.parse(dp+' UTC'))?new Date(dp+' UTC').toISOString().slice(0,10):'';
    const r=norm({source:'MED',publishedDate:printed,id:pmid,pmid,doi:doiValue,title:get('TI')[0],authorString:get('AU').join(', '),journalTitle:get('JT')[0],pubYear:get('DP')[0]?.slice(0,4),abstractText:get('AB').join(' '),
      electronicPublicationDate:date,types:get('PT'),flags:[get('RIN').length?'撤稿':'',get('EIN').length?'原文有更正':'',get('ECI').length?'关注声明':''].filter(Boolean)},'med');
    if(r&&iso(entered))r.pubmedEntryDate=iso(entered);
    return r;
  }).filter(Boolean);
}
async function pubmed(get,push,{start,end},limit){
  const base='https://eutils.ncbi.nlm.nih.gov/entrez/eutils/';
  const term='((("nodulation"[tiab] OR "root nodule"[tiab]) AND (legume*[tiab] OR rhizobi*[tiab] OR soybean[tiab])) OR ((Arabidopsis[tiab] OR plant[tiab]) AND (receptor*[tiab] OR SERK[tiab]) AND (peptide*[tiab] OR ligand*[tiab])) OR (glycosyltransferase[tiab] AND (plant[tiab] OR Arabidopsis[tiab])))';
  const opts={db:'pubmed',tool:'PlantKit',retmode:'json',retmax:Math.min(500,limit*80),term,datetype:'edat',mindate:start.replaceAll('-','/'),maxdate:end.replaceAll('-','/')};
  const data=await get(base+'esearch.fcgi?'+parameters(opts));
  const ids=data.esearchresult?.idlist;
  if(!Array.isArray(ids))throw Error('PubMed 未返回标识符');
  let received=0;
  for(let i=0;i<ids.length;i+=40){
    await wait(500);
    const records=await get(base+'efetch.fcgi?'+parameters({db:'pubmed',tool:'PlantKit',id:ids.slice(i,i+40).join(','),rettype:'medline',retmode:'text'}),true);
    const rows=parseMedline(records);if(!rows.length)throw Error('PubMed 题录不可用');push(rows);received+=rows.length;
  }
  return received===ids.length&&Number(data.esearchresult.count)<=ids.length;
}
// Browser-safe RCSB PDB collector (shared normalization/classification with pipeline/sources/pdb.mjs)
const pdbMisannotatedTaxids=new Set([203745]);
const pdbNoiseRe=/\b(photosystem|PSII|PSI-LHCI|PSI-PSII|LHCII|LHCI|light[- ]harvesting|70S ribosome|80S ribosome|ribosomal subunit|mitoribosome|chloroplast ribosome|plastid ribosome|nucleosome|allergen|Bet v 1)\b/i;
const pdbNodSymRe=/\b(nodul\w*|nitrogenase|nif[A-Z]\d?|nod[- ]?factor|nod[A-Z]|symbios\w*|leghemoglobin|bacteroid|symbiotic|NSP[12]|SYMRK|NFR[15]|LysM|CHIP13|Lotus japonicus.{0,60}chito)\b/i;
const pdbReceptorSignalRe=/\b(receptors?|co-?receptors?|resistosome\w*|RLK|LRR[- ]?RLK|PRR|kinase\w*|MPK\d+|HT1|BAK1|SERK\d*|MIK2|HSL3|NUT|RDA2|FLS2|FERONIA|Rysto|SCOOP\w*|SCREW\w*|CTNIP\w*|RALF\w*|phytosulfokine|peptide\s+(?:ligand|hormone|receptor|signal)\w*|ectodomain\w*|signal(?:ing|ling)\s+(?:complex|transduction|pathway|cascade|domain)|phytochrome|cryptochrome|phototropin|ion\s+channel|Mg2?\+?\s*channel|channel\s+gating|transporter|AMT1|NPF\d|MRS2|NAC domain|SOG1|auxin|abscisic|gibberellin|jasmon\w*|salicyl\w*|brassinosteroid|strigolactone)\b/i;
const pdbEnzymeCatRe=/\b(enzyme\w*|glycosyltransferase\w*|galactosyltransferase\w*|fucosyltransferase\w*|transferase\w*|synthase\w*|synthetase\w*|dehydrogenase\w*|reductase\w*|oxidase\w*|carboxylase\w*|hydrolase\w*|lyase\w*|isomerase\w*|mutase\w*|cyclase\w*|peptidase\w*|protease\w*|phosphatase\w*|esterase\w*|peroxidase\w*|oxygenas\w*|P450|CPR1|ACCO\d*|PEPC|Rubisco|SPINDLY|GALT1|TPS\d+|TKS|polyketide)\b/i;
const pdbGqlQuery=`query ($ids: [String!]!) { entries(entry_ids: $ids) { rcsb_id struct { title } struct_keywords { pdbx_keywords text } rcsb_accession_info { initial_release_date } exptl { method } rcsb_entry_info { resolution_combined experimental_method polymer_entity_count_protein } rcsb_primary_citation { title pdbx_database_id_DOI pdbx_database_id_PubMed journal_abbrev year } rcsb_entry_container_identifiers { assembly_ids pubmed_id } polymer_entities { rcsb_polymer_entity { pdbx_description } entity_poly { rcsb_entity_polymer_type } rcsb_entity_source_organism { ncbi_scientific_name ncbi_taxonomy_id } uniprots { rcsb_id rcsb_uniprot_container_identifiers { uniprot_id } } } } }`;
function pdbDateRange(start,end){
  return {type:'terminal',service:'text',parameters:{attribute:'rcsb_accession_info.initial_release_date',operator:'range',value:{from:start+'T00:00:00Z',to:end+'T23:59:59Z',include_lower:true,include_upper:true}}};
}
function pdbClassifyEntry(raw,origin='plant'){
  const pdbId=normPdbId(raw?.rcsb_id);
  if(!pdbId)return null;
  const citation=raw.rcsb_primary_citation||{};
  const d=validDoi(citation.pdbx_database_id_DOI);
  const pmid=String(citation.pdbx_database_id_PubMed||raw.rcsb_entry_container_identifiers?.pubmed_id||'').match(/^\d{4,10}$/)?.[0]||'';
  const journal=plain(citation.journal_abbrev||'');
  const tbp=!d&&(/to be published/i.test(journal)||!journal);
  const releaseDate=iso(raw.rcsb_accession_info?.initial_release_date?.slice(0,10)||'');
  const methodRaw=raw.exptl?.map(x=>x.method).join(' / ')||raw.rcsb_entry_info?.experimental_method||'';
  const method=normPdbMethod(methodRaw);
  const resolution=Number.isFinite(raw.rcsb_entry_info?.resolution_combined?.[0])?raw.rcsb_entry_info.resolution_combined[0]:undefined;
  const proteinEntities=[],allOrgs=[],proteinOrgs=[],uniprotIds=[];
  for(const pe of raw.polymer_entities||[]){
    const isProtein=/protein|polypeptide/i.test(pe.entity_poly?.rcsb_entity_polymer_type||'');
    const desc=pe.rcsb_polymer_entity?.pdbx_description||'';
    for(const o of pe.rcsb_entity_source_organism||[]){
      if(o.ncbi_scientific_name)allOrgs.push({name:o.ncbi_scientific_name,taxid:o.ncbi_taxonomy_id});
      if(isProtein&&o.ncbi_scientific_name)proteinOrgs.push({name:o.ncbi_scientific_name,taxid:o.ncbi_taxonomy_id});
    }
    if(isProtein){
      if(desc)proteinEntities.push(desc);
      for(const u of pe.uniprots||[]){
        const acc=u.rcsb_uniprot_container_identifiers?.uniprot_id||u.rcsb_id;
        if(acc)uniprotIds.push(acc);
      }
    }
  }
  const misannotated=origin==='plant'&&allOrgs.some(o=>pdbMisannotatedTaxids.has(o.taxid))&&!proteinOrgs.some(o=>pdbMisannotatedTaxids.has(o.taxid));
  const title=plain(raw.struct?.title||'');
  const citTitle=plain(citation.title||'');
  const headText=title+' '+citTitle;
  const fullText=headText+' '+unique(proteinEntities).slice(0,6).join(' ')+' '+unique(proteinOrgs.map(o=>o.name)).join(' ');
  let category='其他植物新结构',relevant=false;
  if(misannotated){category='物种误标排除';relevant=false;}
  else if(pdbNoiseRe.test(headText)){category='噪声/非目标';relevant=false;}
  else if(origin==='symbiosis'||pdbNodSymRe.test(fullText)){category='固氮与结瘤相关';relevant=true;}
  else if(pdbEnzymeCatRe.test(headText)&&!/\b(?:receptors?|co-?receptors?|resistosome\w*|BAK1|SERK\d*|MIK2|HSL3|FLS2|FERONIA|RDA2)\b/i.test(headText)&&/\b(?:ACC oxidase|isoprene synthase|synthase|dehydrogenase|reductase|transferase|carboxylase|peptidase|protease|hydrolase|polyketide|P450|CPR1|\w*GALT\d*)\b/i.test(headText)){category='植物酶与催化结构';relevant=true;}
  else if(pdbReceptorSignalRe.test(headText)){category='植物受体与信号复合物';relevant=true;}
  else if(pdbEnzymeCatRe.test(headText)){category='植物酶与催化结构';relevant=true;}
  return {pdbId,origin,releaseDate,title:citTitle||title,structTitle:title,method,resolution,
    organisms:unique(proteinOrgs.map(o=>o.name)).slice(0,4),
    uniprotIds:unique(uniprotIds).slice(0,6),
    doi:d,pmid,journal,year:citation.year?String(citation.year):releaseDate.slice(0,4),tbp,category,relevant};
}
function pdbGroupRows(entries){
  const map=new Map();
  for(const e of entries){
    if(!e||e.category==='物种误标排除'||!e.relevant)continue;
    const key=e.doi?'doi:'+e.doi:'tbp:'+e.releaseDate+':'+titleKey(e.title).slice(0,60);
    if(!map.has(key)){
      map.set(key,{...e,pdbEntries:[{pdbId:e.pdbId,method:e.method,...(e.resolution!==undefined?{resolution:e.resolution}:{}),...(e.releaseDate?{releaseDate:e.releaseDate}:{}),...(e.uniprotIds.length?{uniprotIds:e.uniprotIds}:{})}]});
    }else{
      const g=map.get(key);
      if(e.releaseDate>g.releaseDate)g.releaseDate=e.releaseDate;
      g.organisms=unique([...g.organisms,...e.organisms]).slice(0,4);
      g.pdbEntries.push({pdbId:e.pdbId,method:e.method,...(e.resolution!==undefined?{resolution:e.resolution}:{}),...(e.releaseDate?{releaseDate:e.releaseDate}:{}),...(e.uniprotIds.length?{uniprotIds:e.uniprotIds}:{})});
      if(e.resolution!==undefined&&(g.resolution===undefined||e.resolution<g.resolution)){g.resolution=e.resolution;g.pdbId=e.pdbId;}
    }
  }
  return [...map.values()].map(g=>{
    const isPre=/^10\.(?:1101|64898|21203|20944)\//i.test(g.doi)||/biorxiv|research square|preprints\.org|medrxiv/i.test(g.journal);
    return norm({
      source:'PDB',id:g.pdbId,doi:g.doi,pmid:g.pmid,
      title:g.title,journalTitle:g.tbp?'RCSB PDB · 待发表':g.journal,
      pubYear:g.year||g.releaseDate.slice(0,4),firstPublicationDate:g.releaseDate,
      types:isPre?['preprint']:g.tbp?[]:['article'],
      flags:g.tbp?['待发表']:[],
      discoveryOrigin:'pdb',discoveryOrigins:['pdb'],
      pdbEntries:g.pdbEntries,tbp:g.tbp,
      pdbCategory:g.category,organisms:g.organisms,
      dateSource:'pdb'
    },'pdb');
  }).filter(Boolean).sort((a,b)=>(b.firstPublicationDate||'').localeCompare(a.firstPublicationDate||''));
}
async function pdbCollect(get,push,{start,end},limit,full=true){
  const post=(url,body)=>get(url,false,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),allow204:true});
  const plantQ={query:{type:'group',logical_operator:'and',nodes:[{type:'terminal',service:'text',parameters:{attribute:'rcsb_entity_source_organism.taxonomy_lineage.id',operator:'exact_match',value:'33090'}},pdbDateRange(start,end)]},return_type:'entry',request_options:{paginate:{start:0,rows:full?1000:250},sort:[{sort_by:'rcsb_accession_info.initial_release_date',direction:'desc'}]}};
  const symQ={query:{type:'group',logical_operator:'and',nodes:[pdbDateRange(start,end),{type:'terminal',service:'full_text',parameters:{value:'nitrogenase OR nodulation OR "nod factor" OR symbiosome OR leghemoglobin OR bacteroid OR "root nodule" OR nodulin'}}]},return_type:'entry',request_options:{paginate:{start:0,rows:200},sort:[{sort_by:'rcsb_accession_info.initial_release_date',direction:'desc'}]}};
  const [plantRes,symRes]=await Promise.all([
    post('https://search.rcsb.org/rcsbsearch/v2/query',plantQ),
    full?post('https://search.rcsb.org/rcsbsearch/v2/query',symQ):Promise.resolve(null)
  ]);
  const plantIds=(plantRes?.result_set||[]).map(x=>x.identifier);
  const symIds=(symRes?.result_set||[]).map(x=>x.identifier);
  const plantSet=new Set(plantIds);
  const allIds=unique([...plantIds,...symIds]);
  if(!allIds.length){push([]);return true;}
  const rawEntries=[];
  for(let i=0;i<allIds.length;i+=100){
    const gql=await post('https://data.rcsb.org/graphql',{query:pdbGqlQuery,variables:{ids:allIds.slice(i,i+100)}});
    if(gql?.errors?.length)throw Error('RCSB GraphQL 响应异常');
    rawEntries.push(...(gql?.data?.entries||[]));
  }
  const classified=rawEntries.map(raw=>pdbClassifyEntry(raw,plantSet.has(raw.rcsb_id)?'plant':'symbiosis')).filter(Boolean);
  push(pdbGroupRows(classified));
  return true;
}
const sources={epmc:(g,p,d,l)=>epmc(g,p,d,l,false),lab:(g,p,d,l)=>epmc(g,p,d,l,true),med:pubmed,bio,cross,oa:openalex,pdb:pdbCollect};
async function collect({start,end=dateKey(),profile='browser',ids,signal,full=false,getOpenAlex,onChunk=()=>{},onStatus=()=>{}}={}){
  start=start||shift(end,-6);
  if(!iso(start)||!iso(end)||end<start)throw Error('请核对日期区间');
  const activeIds=ids||(profile==='ci'?ciSourceOrder:browserSourceOrder).filter(id=>sources[id]);
  const all=[],states={};
  const get=(url,raw,opts)=>request(url,signal,raw,{fast:!full,...opts});
  const tasks=[...activeIds];
  async function run(){
    for(;tasks.length;){
      const id=tasks.shift();signal?.throwIfAborted();
      if(!sources[id])continue;
      let count=0,examined=0;
      const tiers={};
      const push=(rows,tier)=>{
        signal?.throwIfAborted();
        examined+=rows.length;
        const good=rows.filter(Boolean).filter(r=>{
          if(id==='lab'||id==='epmc'||id==='med'||id==='pdb')return true;
          if(tier==='B'&&!/\b(?:plants?|Arabidopsis|legumes?|rhizobi\w*|nodulation|soybean|Medicago|chloroplast\w*|rice|maize|tomato|Nicotiana|photosynth\w*|stomata\w*|Oryza|SPINDLY)\b/i.test(r.title+' '+(r.abstractText||'')))return false;
          const g=signals(r);
          return g[0].level>0;
        });
        if(tier){
          const t=tiers[tier]??={count:0,examined:0};
          t.count+=good.length;t.examined+=rows.length;
        }
        all.push(...good);count+=good.length;
        onChunk(id,good);
      };
      const limit=id==='lab'?1:id==='bio'?(full?55:10):id==='oa'?(full?6:3):(full?16:5);
      try{
        const load=id==='oa'&&getOpenAlex?url=>getOpenAlex(url,{signal}):get;
        const complete=await sources[id](load,push,{start,end},limit,full);
        states[id]={state:complete?'ok':'partial',count,examined};
      }catch(e){
        if(signal?.aborted)throw e;
        states[id]={state:examined?'partial':'failed',count,examined,error:/^(HTTP \d+|请求超时|连接被重置|PubMed [^:]+|RCSB [^:]+)$/.test(e.message)?e.message:'连接失败或响应异常'};
      }
      if(id==='cross')states[id].tiers=tiers;
      states[id].at=new Date().toISOString();onStatus(id,states[id]);
    }
  }
  await Promise.all(Array.from({length:Math.min(4,activeIds.length)},run));
  return {start,end,updatedAt:new Date().toISOString(),states,rows:merge(all)};
}
async function backfill(rows,get=request,getOpenAlex=get){
  const missing=rows.filter(r=>!r.abstractText?.trim()&&validDoi(r.doi)&&!/[|"\\]/.test(r.doi));
  const stats={requested:missing.length,abstracts:0,failed:0};
  for(let i=0;i<missing.length;i+=25){
    if(i)await wait(1200);
    const batch=missing.slice(i,i+25);
    for(const ep of [true,false]){
      const targets=new Map(batch.filter(r=>!r.abstractText?.trim()||!r.oaUrl||!r.pmid||!r.pmcid).map(r=>[doi(r.doi),r]));
      if(!targets.size)break;
      const ids=[...targets.keys()];
      const url=ep?'https://www.ebi.ac.uk/europepmc/webservices/rest/search?'+parameters({
        query:ids.map(d=>'DOI:"'+d+'"').join(' OR '),format:'json',resultType:'core',pageSize:50}):
        'https://api.openalex.org/works?'+parameters({filter:'doi:'+ids.join('|'),per_page:25,
          select:'id,doi,title,type,ids,open_access,abstract_inverted_index,is_retracted'});
      try{
        const data=await (ep?get:getOpenAlex)(url);
        for(const hit of ep?data.resultList.result:data.results){
          const r=targets.get(validDoi(hit.doi));
          if(!r)continue;
          const extra=ep?epmcRow(hit):oaRow(hit);
          if(!extra)continue;
          if(!r.abstractText?.trim()&&extra.abstractText){
            r.abstractText=extra.abstractText;delete r.matched;stats.abstracts++;
          }
          for(const k of ['pmid','pmcid','oaUrl','isOpenAccess'])if(!r[k]&&extra[k])r[k]=extra[k];
          if(extra.isOpenAccess==='Y')r.isOpenAccess='Y';
          r.flags=unique([...(r.flags||[]),...extra.flags.filter(f=>!['正式发表','预印本'].includes(f))]);
          if(extra.related)r.related=unique([...(r.related||[]),...extra.related]);
          if(extra.notice&&!r.notice)r.notice=extra.notice;
          r.sources=unique([...(r.sources||[]),...extra.sources]);
        }
      }catch{stats.failed++}
    }
  }
  return stats;
}
function snapshotRow(row,protectedIds){
  const out={...row};
  if(!out.matched?.length)delete out.matched;
  const id=identity(out);
  const keepFull=out.lab||isLab(out)||protectedIds?.has(id)||assess(out).level>=3;
  // Never truncate abstractText of digested, L3, or lab records (preserves digest hash invariant).
  if(!keepFull&&out.abstractText&&out.abstractText.length>2200){
    out.abstractText=out.abstractText.slice(0,2200).replace(/\s+\S*$/,'')+'…';
  }
  return out;
}
const api={entryUnavailable,crossTiers,crossParams,backfill,DAY,dateKey,shift,ordinal,dayDiff,iso,plain,unique,doi,validDoi,identity,titleKey,byline,issue,areas,anchors,labExtraDois,seedLabels,labQuery,queries,allQuery,sourceNames,sourceOrder,browserSourceOrder,ciSourceOrder,expansionLabels,expansionReasonFrom,defaultOriginFor,normPdbId,normPdbMethod,normPdbEntries,pdbClassifyEntry,pdbGroupRows,typesOf,norm,epmcRow,bioRow,crossRow,oaRow,parseMedline,dateOf,dateLabel,ageMatch,merge,signals,assess,tokens,isLab,collect,snapshotRow};
globalThis.PlantDiscovery=api;
})();
